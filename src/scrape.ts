import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { scrapeApplynest } from "./connectors/applynest";
import { scrapeAts } from "./connectors/ats";
import { scrapeFoundit } from "./connectors/foundit";
import { scrapeFreshersworld } from "./connectors/freshersworld";
import { scrapeHimalayas } from "./connectors/himalayas";
import { scrapeIndeed } from "./connectors/indeed";
import { scrapeInstahyre } from "./connectors/instahyre";
import { scrapeInternshala } from "./connectors/internshala";
import { scrapeJobicy } from "./connectors/jobicy";
import { scrapeLinkedin } from "./connectors/linkedin";
import { scrapeNaukri } from "./connectors/naukri";
import { scrapeRemotive } from "./connectors/remotive";
import { scrapeRemoteOk } from "./connectors/remoteok";
import { scrapeStartupJobs } from "./connectors/startupjobs";
import { scrapeUnstop } from "./connectors/unstop";
import { scrapeWellfound } from "./connectors/wellfound";
import { scrapeYc } from "./connectors/yc";
import { loadScoring, loadSourcesConfig } from "./lib/config";
import { ensureDataDirs, finishRun, markStaleJobs, openDb, startRun, upsertJobs } from "./lib/db";
import { pruneRawDirs } from "./lib/maintenance";
import { markInterruptedRuns } from "./lib/maintenance";
import { EXPORT_DIR, RAW_DIR } from "./lib/paths";
import { clean } from "./lib/text";

import type { RawJob, RunStats } from "./lib/types";
import { writeJobsHtml } from "./html";

const CONNECTORS: Record<string, (source: any) => Promise<RawJob[]>> = {
	applynest: scrapeApplynest,
	ats: scrapeAts,
	internshala: scrapeInternshala,
	unstop: scrapeUnstop,
	freshersworld: scrapeFreshersworld,
	remoteok: scrapeRemoteOk,
	remotive: scrapeRemotive,
	jobicy: scrapeJobicy,
	himalayas: scrapeHimalayas,
	wellfound: scrapeWellfound,
	naukri: scrapeNaukri,
	indeed: scrapeIndeed,
	foundit: scrapeFoundit,
	yc: scrapeYc,
	instahyre: scrapeInstahyre,
	startupjobs: scrapeStartupJobs,
	linkedin: scrapeLinkedin,
};

const BROWSER_CONNECTORS = new Set(["naukri", "indeed", "foundit", "yc", "instahyre", "startupjobs", "linkedin"]);

export interface ScrapeOptions {
	sources?: string[];
	skipBrowser?: boolean;
}

export interface ScrapeResult {
	stamp: string;
	rawDir: string;
	stats: RunStats[];
	stale_marked?: number;
	totals?: { fetched: number; inserted: number; updated: number; unchanged: number; filtered: number };
}

function matchesSelector(source: any, selectors: string[]): boolean {
	return selectors.some(
		(sel) =>
			sel === source.id ||
			sel === source.connector ||
			(source.ats && sel === source.ats) ||
			(sel === "all" && true),
	);
}

/** Internship-only ingestion filter (config: scoring.ingest.only_internships). */
export function isInternshipJob(raw: RawJob): boolean {
	const cat = clean(raw.category).toLowerCase();
	if (cat === "internship" || cat === "intern") return true;
	const hay = `${clean(raw.title)} ${clean(raw.employment_type)}`;
	return /\b(intern|interns|internship|internships|trainee|apprentice|graduate\s+(?:trainee|engineer)|summer\s+(?:intern|analyst))\b/i.test(
		hay,
	);
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeout = new Promise<never>((_, reject) => {
		timer = setTimeout(() => reject(new Error(`${label} timed out after ${Math.round(ms / 1000)}s`)), ms);
	});
	return Promise.race([promise, timeout]).finally(() => {
		if (timer) clearTimeout(timer);
	});
}

export async function runScrape(opts: ScrapeOptions = {}): Promise<ScrapeResult> {
	ensureDataDirs();
	const scoring = loadScoring();
	const cfg = loadSourcesConfig();
	let selected = (cfg.sources as any[]).filter((s) => s.enabled && CONNECTORS[s.connector]);
	if (opts.sources?.length) selected = selected.filter((s) => matchesSelector(s, opts.sources!));
	if (opts.skipBrowser) selected = selected.filter((s) => !BROWSER_CONNECTORS.has(s.connector));

	const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
	const rawDir = path.join(RAW_DIR, stamp);
	mkdirSync(rawDir, { recursive: true });
	const db = openDb();
	markInterruptedRuns(db);
	const staleDays = Number(scoring.staleness?.stale_after_days ?? 14);
	const ingestOnlyInternships = scoring.ingest?.only_internships !== false;

	async function runOne(sourceCfg: any): Promise<RunStats> {
		const runId = startRun(db, sourceCfg.id);
		const started = Date.now();
		const isBrowser = BROWSER_CONNECTORS.has(sourceCfg.connector);
		const timeoutMs = Number(sourceCfg.timeout_ms ?? (isBrowser ? 300_000 : 120_000));
		try {
			const allJobs = await withTimeout(CONNECTORS[sourceCfg.connector](sourceCfg), timeoutMs, sourceCfg.id);
			const jobs = ingestOnlyInternships ? allJobs.filter(isInternshipJob) : allJobs;
			const filtered = allJobs.length - jobs.length;
			if (jobs.length) {
				writeFileSync(
					path.join(rawDir, `${sourceCfg.id}.jsonl`),
					jobs.map((j) => JSON.stringify(j.raw ?? j)).join("\n") + "\n",
				);
			}
			const { inserted, updated, unchanged } = upsertJobs(db, jobs);
			// Age out only this source's listings, so partial / headless runs never stale other sources.
			const stale = markStaleJobs(db, staleDays, sourceCfg.id);
			const stats: RunStats = {
				source: sourceCfg.id,
				status: "ok",
				fetched: allJobs.length,
				filtered,
				inserted,
				updated,
				unchanged,
				stale,
				duration_ms: Date.now() - started,
			};
			finishRun(db, runId, stats);
			return stats;
		} catch (err) {
			const message = err instanceof Error ? err.message : String(err);
			const stats: RunStats = {
				source: sourceCfg.id,
				status: "error",
				fetched: 0,
				inserted: 0,
				updated: 0,
				unchanged: 0,
				error: message,
				duration_ms: Date.now() - started,
			};
			finishRun(db, runId, stats);
			return stats;
		}
	}

	// HTTP connectors run in parallel. Browser connectors must run sequentially in this process:
	// terminal-browser actions use spawnSync, so running them alongside HTTP would block the
	// event loop and starve/timeout the HTTP fetches. Each browser source still keeps its own
	// persisted tab (acquireScrapeTab), so repeat runs are faster and tabs don't pile up.
	const httpSources = selected.filter((s) => !BROWSER_CONNECTORS.has(s.connector));
	const browserSources = selected.filter((s) => BROWSER_CONNECTORS.has(s.connector));

	const httpStats = await Promise.all(httpSources.map(runOne));
	const browserStats: RunStats[] = [];
	for (const sourceCfg of browserSources) browserStats.push(await runOne(sourceCfg));

	const stats = [...httpStats, ...browserStats].sort((a, b) => a.source.localeCompare(b.source));

	const staleMarked = stats.reduce((a, s) => a + (s.stale ?? 0), 0);
	const totals = {
		fetched: stats.reduce((a, s) => a + s.fetched, 0),
		inserted: stats.reduce((a, s) => a + s.inserted, 0),
		updated: stats.reduce((a, s) => a + s.updated, 0),
		unchanged: stats.reduce((a, s) => a + (s.unchanged ?? 0), 0),
		filtered: stats.reduce((a, s) => a + (s.filtered ?? 0), 0),
	};

	// Auto-prune old raw dumps (keeps disk usage bounded; newest runs always kept).
	try {
		pruneRawDirs(
			Number(scoring.storage?.raw_retention_days ?? 14),
			Number(scoring.storage?.keep_latest_raw_runs ?? 3),
			Number(scoring.storage?.max_raw_runs ?? 10),
		);
	} catch {
		// pruning is best-effort
	}

	mkdirSync(EXPORT_DIR, { recursive: true });
	writeFileSync(
		path.join(EXPORT_DIR, "last-scrape.json"),
		JSON.stringify(
			{ generated_at: new Date().toISOString(), raw_dir: rawDir, stats, totals, stale_marked: staleMarked },
			null,
			2,
		),
	);
	// Only rebuild the (large) HTML dashboard when something actually changed.
	if (totals.inserted > 0 || totals.updated > 0 || staleMarked > 0) {
		try {
			writeJobsHtml();
		} catch {
			// dashboard regeneration is best-effort
		}
	}

	return { stamp, rawDir, stats, stale_marked: staleMarked, totals };
}

export function printScrapeSummary(result: ScrapeResult, opts: { verbose?: boolean } = {}): void {
	const stats = result.stats;
	const ok = stats.filter((s) => s.status === "ok").length;
	const t = result.totals ?? {
		fetched: stats.reduce((a, s) => a + s.fetched, 0),
		inserted: stats.reduce((a, s) => a + s.inserted, 0),
		updated: stats.reduce((a, s) => a + s.updated, 0),
		unchanged: stats.reduce((a, s) => a + (s.unchanged ?? 0), 0),
		filtered: stats.reduce((a, s) => a + (s.filtered ?? 0), 0),
	};
	console.log(
		`\nScrape: ${ok}/${stats.length} sources ok · fetched ${t.fetched} · new ${t.inserted} · changed ${t.updated} · unchanged ${t.unchanged}` +
			(t.filtered ? ` · filtered ${t.filtered}` : "") +
			(result.stale_marked ? ` · stale ${result.stale_marked}` : ""),
	);
	const interesting = stats.filter((s) => s.status !== "ok" || s.inserted > 0 || s.updated > 0);
	const rows = opts.verbose ? stats : interesting;
	if (rows.length) {
		console.log("─".repeat(74));
		console.log(
			`${"source".padEnd(22)} ${"status".padEnd(8)} ${"fetched".padStart(7)} ${"new".padStart(6)} ${"changed".padStart(7)} ${"ms".padStart(7)}`,
		);
		for (const s of rows) {
			console.log(
				`${s.source.padEnd(22)} ${s.status.padEnd(8)} ${String(s.fetched).padStart(7)} ${String(s.inserted).padStart(6)} ${String(s.updated).padStart(7)} ${String(s.duration_ms ?? 0).padStart(7)}`,
			);
			if (s.error) console.log(`  ! ${s.error}`);
		}
	}
	console.log(`Raw data: ${result.rawDir}${rows.length ? "" : " (pass --verbose for the per-source table)"}`);
}
