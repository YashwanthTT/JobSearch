// Data for the Jobs Factory plugin panel (plugin/): compact ranked snapshots, job details and a daily refresh.
// The panel never asks the agent to print job lists (no chat tokens); its server calls these CLI commands.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadScoring } from "./lib/config";
import { openDb } from "./lib/db";
import { EXPORT_DIR, STATE_DIR } from "./lib/paths";
import { parseMonthlyStipend } from "./lib/stipend";
import { rankJobs } from "./rank";
import { runScrape } from "./scrape";

const REFRESH_FILE = path.join(STATE_DIR, "last-refresh.json");

function parseArray(text: string | null | undefined): any[] {
	if (!text) return [];
	try {
		const parsed = JSON.parse(text);
		return Array.isArray(parsed) ? parsed : [];
	} catch {
		return [];
	}
}

function parseObject(text: string | null | undefined): Record<string, unknown> | null {
	if (!text) return null;
	try {
		const parsed = JSON.parse(text);
		return parsed && typeof parsed === "object" ? parsed : null;
	} catch {
		return null;
	}
}

interface RankedShortlist {
	generated_at?: string;
	shortlist?: { id: string; rank?: number }[];
}

function rankMap(): Map<string, number> {
	const file = path.join(EXPORT_DIR, "ranked.json");
	if (!existsSync(file)) return new Map();
	try {
		const data = JSON.parse(readFileSync(file, "utf8")) as RankedShortlist;
		const map = new Map<string, number>();
		for (const entry of data.shortlist ?? []) {
			if (entry?.id && typeof entry.rank === "number") map.set(entry.id, entry.rank);
		}
		return map;
	} catch {
		return new Map();
	}
}

function startOfToday(): number {
	const d = new Date();
	d.setHours(0, 0, 0, 0);
	return d.getTime();
}

function lastRefresh(): unknown {
	if (!existsSync(REFRESH_FILE)) return null;
	try {
		return JSON.parse(readFileSync(REFRESH_FILE, "utf8"));
	} catch {
		return null;
	}
}

export interface WidgetJobSummary {
	id: string;
	rank: number | null;
	score: number | null;
	title: string;
	company: string;
	location: string;
	work_mode: string;
	compensation: string;
	stipend_monthly: number | null;
	category: string;
	source: string;
	posted_date: string;
	status: string;
	is_new: boolean;
	apply_url: string;
	source_url: string;
}

export function widgetSnapshot(): unknown {
	const db = openDb();
	const scoring = loadScoring();
	const minStipend = Number(scoring.internship_filter?.min_stipend_monthly ?? 20000);
	const ranks = rankMap();
	const today = startOfToday();

	const rows = db
		.query<Record<string, any>, []>(
			`SELECT id, title, company, location, work_mode, compensation, category, source, posted_date, status,
				score, verdict, first_seen, apply_url, source_url
			FROM jobs
			WHERE status <> 'closed' AND (category = 'internship' OR verdict = 'shortlisted' OR status IN ('prepared', 'applied'))`,
		)
		.all();

	const jobs: WidgetJobSummary[] = [];
	for (const row of rows) {
		const status = String(row.status ?? "new");
		const stipend = parseMonthlyStipend(row.compensation ?? "");
		const shortlisted = row.verdict === "shortlisted";
		const paid = String(row.category ?? "") === "internship" && stipend != null && stipend >= minStipend;
		const active = status === "prepared" || status === "applied";
		if (!shortlisted && !paid && !active) continue;
		jobs.push({
			id: String(row.id),
			rank: ranks.get(String(row.id)) ?? null,
			score: row.score == null ? null : Math.round(Number(row.score) * 10) / 10,
			title: String(row.title ?? ""),
			company: String(row.company ?? ""),
			location: String(row.location ?? ""),
			work_mode: String(row.work_mode ?? ""),
			compensation: String(row.compensation ?? ""),
			stipend_monthly: stipend,
			category: String(row.category ?? ""),
			source: String(row.source ?? ""),
			posted_date: String(row.posted_date ?? ""),
			status,
			is_new: Date.parse(String(row.first_seen ?? "")) >= today,
			apply_url: String(row.apply_url ?? row.source_url ?? ""),
			source_url: String(row.source_url ?? ""),
		});
	}

	jobs.sort((a, b) => {
		const ar = a.rank ?? Number.MAX_SAFE_INTEGER;
		const br = b.rank ?? Number.MAX_SAFE_INTEGER;
		if (ar !== br) return ar - br;
		return (b.score ?? -1) - (a.score ?? -1);
	});

	const total = Number((db.query("SELECT COUNT(*) AS n FROM jobs").get() as any)?.n ?? 0);
	const newToday = jobs.filter((job) => job.is_new).length;
	const counts = db
		.query<{ status: string; n: number }, []>("SELECT status, COUNT(*) AS n FROM jobs GROUP BY status")
		.all();
	const byStatus: Record<string, number> = {};
	for (const c of counts) byStatus[String(c.status)] = Number(c.n);

	return {
		generated_at: new Date().toISOString(),
		min_stipend_monthly: minStipend,
		stats: {
			total,
			shown: jobs.length,
			shortlisted: jobs.filter((j) => j.rank != null || j.status === "shortlisted").length,
			paid: jobs.filter((j) => j.category === "internship" && j.stipend_monthly != null && j.stipend_monthly >= minStipend).length,
			new_today: newToday,
			prepared: byStatus.prepared ?? 0,
			applied: byStatus.applied ?? 0,
			closed: byStatus.closed ?? 0,
		},
		last_refresh: lastRefresh(),
		jobs,
	};
}

export function widgetJobDetail(id: string): unknown {
	const db = openDb();
	const row = db.query<Record<string, any>, [string]>("SELECT * FROM jobs WHERE id = ?").get(id);
	if (!row) throw new Error(`No job with id ${id}`);
	const application = db
		.query<Record<string, any>, [string]>(
			"SELECT status, applied_at, confirmation, notes, url, resume_variant, updated_at FROM applications WHERE job_id = ? ORDER BY id DESC LIMIT 1",
		)
		.get(id);
	return {
		id: String(row.id),
		title: String(row.title ?? ""),
		company: String(row.company ?? ""),
		company_domain: String(row.company_domain ?? ""),
		location: String(row.location ?? ""),
		work_mode: String(row.work_mode ?? ""),
		category: String(row.category ?? ""),
		employment_type: String(row.employment_type ?? ""),
		experience_level: String(row.experience_level ?? ""),
		batch: String(row.batch ?? ""),
		eligibility: String(row.eligibility ?? ""),
		compensation: String(row.compensation ?? ""),
		stipend_monthly: parseMonthlyStipend(row.compensation ?? ""),
		posted_date: String(row.posted_date ?? ""),
		deadline: String(row.deadline ?? ""),
		source: String(row.source ?? ""),
		ats: String(row.ats ?? ""),
		status: String(row.status ?? "new"),
		score: row.score == null ? null : Math.round(Number(row.score) * 10) / 10,
		score_breakdown: parseObject(row.score_breakdown),
		verdict: String(row.verdict ?? ""),
		reasons: parseArray(row.reasons_json),
		gaps: parseArray(row.gaps_json),
		skills: parseArray(row.skills_json),
		description: String(row.description ?? ""),
		apply_url: String(row.apply_url ?? row.source_url ?? ""),
		source_url: String(row.source_url ?? ""),
		first_seen: String(row.first_seen ?? ""),
		last_seen: String(row.last_seen ?? ""),
		application: application
			? {
					status: String(application.status ?? ""),
					applied_at: application.applied_at ? String(application.applied_at) : null,
					confirmation: application.confirmation ? String(application.confirmation) : null,
					notes: application.notes ? String(application.notes) : null,
					url: application.url ? String(application.url) : null,
					resume_variant: application.resume_variant ? String(application.resume_variant) : null,
				}
			: null,
	};
}

export interface RefreshSummary {
	ok: boolean;
	at: string;
	duration_ms: number;
	fetched: number;
	inserted: number;
	updated: number;
	total: number;
	shortlisted: number;
	sources: { source: string; status: string; fetched: number; inserted: number; updated: number; error?: string }[];
	browser_pending: string[];
}

/** HTTP scrape + rank, one go: what the panel's Scrape button and the daily timer call. */
export async function widgetRefresh(): Promise<RefreshSummary> {
	const started = Date.now();
	const scrape = await runScrape({ skipBrowser: false });
	const ranked = rankJobs();
	const summary: RefreshSummary = {
		ok: scrape.stats.every((s) => s.status !== "error"),
		at: new Date().toISOString(),
		duration_ms: Date.now() - started,
		fetched: scrape.stats.reduce((n, s) => n + (s.fetched ?? 0), 0),
		inserted: scrape.stats.reduce((n, s) => n + (s.inserted ?? 0), 0),
		updated: scrape.stats.reduce((n, s) => n + (s.updated ?? 0), 0),
		total: ranked.stats.total,
		shortlisted: ranked.stats.shortlisted,
		sources: scrape.stats.map((s) => ({
			source: s.source,
			status: s.status,
			fetched: s.fetched,
			inserted: s.inserted,
			updated: s.updated,
			...(s.error ? { error: s.error } : {}),
		})),
		browser_pending: scrape.browserPending,
	};
	mkdirSync(STATE_DIR, { recursive: true });
	writeFileSync(REFRESH_FILE, JSON.stringify(summary, null, 2));
	return summary;
}
