import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { DATA_DIR, DB_PATH } from "./paths";
import { clean, slugify, titleCore, uniqueStrings } from "./text";
import type { JobRow, RawJob, RunStats } from "./types";

const SOURCE_PRIORITY: Record<string, number> = {
	greenhouse: 4,
	lever: 4,
	ashby: 4,
	smartrecruiters: 4,
	workable: 4,
	recruitee: 4,
	applynest: 3,
	internshala: 2,
	unstop: 2,
	naukri: 2,
	manual: 1,
};

export function openDb(dbPath = DB_PATH): Database {
	mkdirSync(path.dirname(dbPath), { recursive: true });
	const db = new Database(dbPath, { create: true });
	db.exec("PRAGMA journal_mode = WAL;");
	db.exec("PRAGMA busy_timeout = 5000;");
	db.exec(`
		CREATE TABLE IF NOT EXISTS jobs (
			id TEXT PRIMARY KEY,
			dedupe_key TEXT NOT NULL UNIQUE,
			source TEXT NOT NULL,
			sources_json TEXT NOT NULL DEFAULT '[]',
			source_id TEXT,
			source_url TEXT,
			apply_url TEXT,
			company TEXT,
			company_domain TEXT,
			ats TEXT,
			ats_slug TEXT,
			title TEXT NOT NULL,
			category TEXT,
			employment_type TEXT,
			experience_level TEXT,
			batch TEXT,
			eligibility TEXT,
			location TEXT,
			work_mode TEXT,
			skills_json TEXT NOT NULL DEFAULT '[]',
			compensation TEXT,
			posted_date TEXT,
			deadline TEXT,
			description TEXT,
			raw_json TEXT,
			first_seen TEXT NOT NULL,
			last_seen TEXT NOT NULL,
			score REAL,
			score_breakdown TEXT,
			verdict TEXT,
			reasons_json TEXT,
			gaps_json TEXT,
			status TEXT NOT NULL DEFAULT 'new',
			ranked_at TEXT,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);
		CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
		CREATE INDEX IF NOT EXISTS idx_jobs_verdict ON jobs(verdict);
		CREATE TABLE IF NOT EXISTS runs (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			source TEXT NOT NULL,
			started_at TEXT NOT NULL,
			finished_at TEXT,
			status TEXT,
			fetched INTEGER DEFAULT 0,
			inserted INTEGER DEFAULT 0,
			updated INTEGER DEFAULT 0,
			error TEXT
		);
		CREATE TABLE IF NOT EXISTS applications (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			job_id TEXT NOT NULL,
			status TEXT NOT NULL DEFAULT 'prepared',
			applied_at TEXT,
			resume_variant TEXT,
			cover_note TEXT,
			answers_json TEXT,
			confirmation TEXT,
			url TEXT,
			notes TEXT,
			created_at TEXT NOT NULL,
			updated_at TEXT NOT NULL
		);
		CREATE INDEX IF NOT EXISTS idx_applications_job ON applications(job_id);
		CREATE TABLE IF NOT EXISTS events (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			ts TEXT NOT NULL,
			type TEXT NOT NULL,
			job_id TEXT,
			data_json TEXT
		);
	`);
	return db;
}

export const nowIso = () => new Date().toISOString();

export function inferWorkMode(raw: RawJob): string {
	const explicit = clean(raw.work_mode);
	if (/remote|wfh|work[\s-]?from[\s-]?home|anywhere|virtual|online|distributed/i.test(explicit)) return "Remote";
	if (/hybrid/i.test(explicit)) return "Hybrid";
	if (/on[\s-]?site|in[\s-]?office|office/i.test(explicit)) return "On-site";
	const hay = `${clean(raw.location)} ${clean(raw.title)}`;
	if (/remote|wfh|work[\s-]?from[\s-]?home|anywhere|virtual|distributed/i.test(hay)) return "Remote";
	if (/hybrid/i.test(hay)) return "Hybrid";
	if (/on[\s-]?site|in[\s-]?office/i.test(hay)) return "On-site";
	return explicit || "";
}

function cityKey(location: string, workMode: string): string {
	const l = location.toLowerCase();
	if (/bengaluru|bangalore|bengalooru/.test(l)) return "bengaluru";
	if (/remote|wfh|work from home|work-from-home|anywhere|online|virtual/.test(l) || workMode === "Remote")
		return "remote";
	const first = l.split(/[,\/|]/)[0]?.trim();
	return first ? slugify(first) : "unknown";
}

function inferCategory(raw: RawJob): string {
	const explicit = clean(raw.category).toLowerCase();
	if (explicit === "internship" || explicit === "intern" || explicit === "jobs/internship") return "internship";
	if (explicit === "job" || explicit === "full-time" || explicit === "fulltime") return "job";
	if (/\b(intern|internship|trainee|apprentice)\b/i.test(raw.title)) return "internship";
	return "job";
}

function dedupeKeyFor(raw: RawJob, workMode: string): string {
	const company = slugify(raw.company || "unknown") || "unknown";
	const title = titleCore(raw.title);
	const city = cityKey(clean(raw.location), workMode);
	return `${company}::${title}::${city}`;
}

function jobIdFor(key: string): string {
	return new Bun.CryptoHasher("sha1").update(key).digest("hex").slice(0, 12);
}

function toSkills(raw: RawJob): string[] {
	if (Array.isArray(raw.skills)) return uniqueStrings(raw.skills);
	if (typeof raw.skills === "string") {
		return uniqueStrings(raw.skills.split(/[,;\n|]/).map((s) => s.replace(/^[-•\s]+/, "")));
	}
	return [];
}

interface UpsertResult {
	inserted: number;
	updated: number;
}

interface SourceRef {
	source: string;
	source_id?: string | null;
	url?: string | null;
}

export function upsertJobs(db: Database, raws: RawJob[]): UpsertResult {
	const now = nowIso();
	let inserted = 0;
	let updated = 0;

	const findByKey = db.query<JobRow, [string]>("SELECT * FROM jobs WHERE dedupe_key = ?");
	const insertStmt = db.query(`
		INSERT INTO jobs (
			id, dedupe_key, source, sources_json, source_id, source_url, apply_url, company, company_domain,
			ats, ats_slug, title, category, employment_type, experience_level, batch, eligibility,
			location, work_mode, skills_json, compensation, posted_date, deadline, description,
			raw_json, first_seen, last_seen, status, created_at, updated_at
		) VALUES (
			?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?
		)
	`);
	const updateStmt = db.query(`
		UPDATE jobs SET
			sources_json = ?, source_url = ?, apply_url = ?, company = ?, company_domain = ?, ats = ?, ats_slug = ?,
			title = ?, category = ?, employment_type = ?, experience_level = ?, batch = ?, eligibility = ?,
			location = ?, work_mode = ?, skills_json = ?, compensation = ?, posted_date = ?, deadline = ?,
			description = ?, raw_json = ?, last_seen = ?, updated_at = ?
		WHERE id = ?
	`);

	const runAll = db.transaction((items: RawJob[]) => {
		for (const raw of items) {
			const title = clean(raw.title);
			if (!title) continue;
			const source = clean(raw.source) || "unknown";
			const workMode = inferWorkMode(raw);
			const dedupeKey = dedupeKeyFor(raw, workMode);
			const existing = findByKey.get(dedupeKey);

			const company = clean(raw.company) || null;
			const sourceId = clean(raw.source_id) || null;
			const sourceUrl = clean(raw.source_url) || null;
			const applyUrl = clean(raw.apply_url) || null;
			const skills = toSkills(raw);
			const description = raw.description ? String(raw.description) : "";
			const rawJson = raw.raw !== undefined ? JSON.stringify(raw.raw) : null;

			if (!existing) {
				const id = jobIdFor(dedupeKey);
				const sources: SourceRef[] = [{ source, source_id: sourceId, url: sourceUrl }];
				insertStmt.run(
					id,
					dedupeKey,
					source,
					JSON.stringify(sources),
					sourceId,
					sourceUrl,
					applyUrl ?? sourceUrl,
					company,
					clean(raw.company_domain) || null,
					clean(raw.ats) || null,
					clean(raw.ats_slug) || null,
					title,
					inferCategory(raw),
					clean(raw.employment_type) || null,
					clean(raw.experience_level) || null,
					clean(raw.batch) || null,
					clean(raw.eligibility) || null,
					clean(raw.location) || null,
					workMode || null,
					JSON.stringify(skills),
					clean(raw.compensation) || null,
					clean(raw.posted_date) || null,
					clean(raw.deadline) || null,
					description,
					rawJson,
					now,
					now,
					now,
					now,
				);
				inserted++;
				continue;
			}

			// Merge into existing row.
			let sources: SourceRef[] = [];
			try {
				sources = JSON.parse(existing.sources_json || "[]");
			} catch {
				sources = [];
			}
			if (!sources.some((s) => s.source === source && (s.source_id ?? null) === sourceId)) {
				sources.push({ source, source_id: sourceId, url: sourceUrl });
			}

			const existingSkills: string[] = (() => {
				try {
					return JSON.parse(existing.skills_json || "[]");
				} catch {
					return [];
				}
			})();
			const mergedSkills = uniqueStrings([...existingSkills, ...skills]);

			const existingPriority = SOURCE_PRIORITY[existing.source] ?? 1;
			const newPriority = SOURCE_PRIORITY[source] ?? 1;
			const preferNewUrl = newPriority > existingPriority;

			const mergedApplyUrl = preferNewUrl ? (applyUrl ?? existing.apply_url) : (existing.apply_url ?? applyUrl);
			const mergedSourceUrl = preferNewUrl ? (sourceUrl ?? existing.source_url) : (existing.source_url ?? sourceUrl);
			const mergedSource = preferNewUrl ? source : existing.source;
			const mergedDescription =
				description.length > (existing.description?.length ?? 0) ? description : existing.description;

			updateStmt.run(
				JSON.stringify(sources),
				mergedSourceUrl ?? null,
				mergedApplyUrl ?? null,
				existing.company || company,
				existing.company_domain || clean(raw.company_domain) || null,
				existing.ats || clean(raw.ats) || null,
				existing.ats_slug || clean(raw.ats_slug) || null,
				existing.title || title,
				existing.category || inferCategory(raw),
				existing.employment_type || clean(raw.employment_type) || null,
				existing.experience_level || clean(raw.experience_level) || null,
				existing.batch || clean(raw.batch) || null,
				existing.eligibility || clean(raw.eligibility) || null,
				existing.location || clean(raw.location) || null,
				workMode || existing.work_mode || null,
				JSON.stringify(mergedSkills),
				existing.compensation || clean(raw.compensation) || null,
				existing.posted_date || clean(raw.posted_date) || null,
				existing.deadline || clean(raw.deadline) || null,
				mergedDescription ?? null,
				rawJson ?? existing.raw_json,
				now,
				now,
				existing.id,
			);
			updated++;
		}
	});

	runAll(raws);
	return { inserted, updated };
}

export function startRun(db: Database, source: string): number {
	const res = db
		.query("INSERT INTO runs (source, started_at, status) VALUES (?, ?, 'running')")
		.run(source, nowIso());
	return Number(res.lastInsertRowid);
}

export function finishRun(db: Database, runId: number, stats: RunStats): void {
	db.query(
		"UPDATE runs SET finished_at = ?, status = ?, fetched = ?, inserted = ?, updated = ?, error = ? WHERE id = ?",
	).run(
		nowIso(),
		stats.status,
		stats.fetched,
		stats.inserted,
		stats.updated,
		stats.error ?? null,
		runId,
	);
}

export function recordEvent(db: Database, type: string, jobId: string | null, data: unknown): void {
	db.query("INSERT INTO events (ts, type, job_id, data_json) VALUES (?, ?, ?, ?)").run(
		nowIso(),
		type,
		jobId,
		JSON.stringify(data ?? null),
	);
}

export function allJobs(db: Database): JobRow[] {
	return db.query<JobRow, []>("SELECT * FROM jobs ORDER BY first_seen DESC").all();
}

export function findJobBySelector(db: Database, selector: string): JobRow | null {
	const s = selector.trim();
	const byId = db.query<JobRow, [string]>("SELECT * FROM jobs WHERE id = ? OR id LIKE ? ORDER BY first_seen DESC LIMIT 1");
	const row = byId.get(s, `${s}%`);
	if (row) return row;
	const byUrl = db
		.query<JobRow, [string, string]>(
			"SELECT * FROM jobs WHERE source_url = ? OR apply_url = ? ORDER BY last_seen DESC LIMIT 1",
		)
		.get(s, s);
	return byUrl ?? null;
}

export interface ApplicationInput {
	job_id: string;
	status: string;
	resume_variant?: string | null;
	cover_note?: string | null;
	confirmation?: string | null;
	url?: string | null;
	notes?: string | null;
	applied_at?: string | null;
}

export function upsertApplication(db: Database, input: ApplicationInput): number {
	const existing = db
		.query<{ id: number }, [string]>("SELECT id FROM applications WHERE job_id = ? ORDER BY id DESC LIMIT 1")
		.get(input.job_id);
	const now = nowIso();
	if (existing) {
		db.query(
			`UPDATE applications SET status = ?, applied_at = coalesce(?, applied_at), resume_variant = coalesce(?, resume_variant),
				confirmation = coalesce(?, confirmation), url = coalesce(?, url), notes = coalesce(?, notes), updated_at = ?
			 WHERE id = ?`,
		).run(
			input.status,
			input.applied_at ?? null,
			input.resume_variant ?? null,
			input.confirmation ?? null,
			input.url ?? null,
			input.notes ?? null,
			now,
			existing.id,
		);
		return existing.id;
	}
	const res = db
		.query(
			`INSERT INTO applications (job_id, status, applied_at, resume_variant, cover_note, answers_json, confirmation, url, notes, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
		)
		.run(
			input.job_id,
			input.status,
			input.applied_at ?? null,
			input.resume_variant ?? null,
			input.cover_note ?? null,
			input.confirmation ?? null,
			input.url ?? null,
			input.notes ?? null,
			now,
			now,
		);
	return Number(res.lastInsertRowid);
}

export function ensureDataDirs(): void {
	mkdirSync(DATA_DIR, { recursive: true });
}
