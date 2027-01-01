import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { DATA_DIR, DB_PATH, EXPORT_DIR } from "./paths";
import { canonicalUrl, clean, companyCore, titleCore, uniqueStrings } from "./text";
import type { JobRow, RawJob, RunStats } from "./types";

/** Bump when a data migration is added; migrations run once on openDb(). */
const SCHEMA_VERSION = 4;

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
		CREATE TABLE IF NOT EXISTS meta (
			key TEXT PRIMARY KEY,
			value TEXT
		);
		CREATE TABLE IF NOT EXISTS digest_seen (
			job_id TEXT PRIMARY KEY,
			seen_at TEXT NOT NULL,
			score REAL
		);
	`);
	addColumnIfMissing(db, "applications", "browser_key", "TEXT");
	addColumnIfMissing(db, "applications", "browser_tab", "INTEGER");
	addColumnIfMissing(db, "applications", "browser_pane", "TEXT");
	addColumnIfMissing(db, "runs", "duration_ms", "INTEGER");
	addColumnIfMissing(db, "jobs", "content_hash", "TEXT");
	db.exec("CREATE INDEX IF NOT EXISTS idx_jobs_content_hash ON jobs(content_hash);");
	db.exec("CREATE INDEX IF NOT EXISTS idx_jobs_apply_url ON jobs(apply_url);");
	runMigrations(db);
	return db;
}

function addColumnIfMissing(db: Database, table: string, column: string, type: string): void {
	const cols = db.query<{ name: string }, []>(`PRAGMA table_info(${table})`).all();
	if (cols.some((c) => c.name === column)) return;
	db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
}

export function getMeta(db: Database, key: string): string | null {
	const row = db.query<{ value: string }, [string]>("SELECT value FROM meta WHERE key = ?").get(key);
	return row?.value ?? null;
}

export function setMeta(db: Database, key: string, value: string): void {
	db.query("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(
		key,
		value,
	);
}

export const nowIso = () => new Date().toISOString();

function runMigrations(db: Database): void {
	const current = Number(getMeta(db, "schema_version") ?? 0);
	if (current >= SCHEMA_VERSION) return;
	if (current < 2) {
		const merged = mergeDuplicateJobs(db);
		setMeta(db, "dedupe_merged_v2", String(merged));
		seedDigestSeen(db);
	}
	if (current < 3) {
		// Rewrite every row's dedupe_key to the canonical company::title form (city-free).
		mergeDuplicateJobs(db);
		rekeyAllJobs(db);
	}
	if (current < 4) {
		normalizeStoredUrls(db);
		backfillContentHashes(db);
	}
	setMeta(db, "schema_version", String(SCHEMA_VERSION));
}

/** Store canonical URLs (tracking params stripped, trailing slash removed) for reliable URL dedupe. */
export function normalizeStoredUrls(db: Database): number {
	const rows = db
		.query<{ id: string; apply_url: string | null; source_url: string | null }, []>(
			"SELECT id, apply_url, source_url FROM jobs",
		)
		.all();
	let changed = 0;
	const tx = db.transaction(() => {
		for (const r of rows) {
			const apply = r.apply_url ? canonicalUrl(r.apply_url) || r.apply_url : r.apply_url;
			const src = r.source_url ? canonicalUrl(r.source_url) || r.source_url : r.source_url;
			if (apply !== r.apply_url || src !== r.source_url) {
				db.query("UPDATE jobs SET apply_url = ?, source_url = ? WHERE id = ?").run(apply, src, r.id);
				changed++;
			}
		}
	});
	tx();
	return changed;
}

/** Hash normalized long descriptions so duplicate postings with different titles still collide. */
export function contentHash(description: string | null | undefined): string | null {
	const norm = clean(description).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
	if (norm.length < 300) return null;
	return new Bun.CryptoHasher("sha1").update(norm).digest("hex");
}

function backfillContentHashes(db: Database): number {
	const rows = db.query<{ id: string; description: string | null }, []>("SELECT id, description FROM jobs").all();
	let changed = 0;
	const tx = db.transaction(() => {
		for (const r of rows) {
			const hash = contentHash(r.description);
			if (hash) {
				db.query("UPDATE jobs SET content_hash = ? WHERE id = ?").run(hash, r.id);
				changed++;
			}
		}
	});
	tx();
	return changed;
}

/** Seed digest_seen with the current shortlist so the first delta digest is quiet, not a flood. */
function seedDigestSeen(db: Database): void {
	const count = Number((db.query("SELECT COUNT(*) AS n FROM digest_seen").get() as any)?.n ?? 0);
	if (count > 0) return;
	const rankedFile = path.join(EXPORT_DIR, "ranked.json");
	if (!existsSync(rankedFile)) return;
	try {
		const ranked = JSON.parse(readFileSync(rankedFile, "utf8"));
		const insert = db.query("INSERT OR IGNORE INTO digest_seen (job_id, seen_at, score) VALUES (?, ?, ?)");
		const now = nowIso();
		const tx = db.transaction((entries: any[]) => {
			for (const e of entries) {
				if (e?.id) insert.run(String(e.id), now, e.score != null ? Number(e.score) : null);
			}
		});
		tx(Array.isArray(ranked?.shortlist) ? ranked.shortlist : []);
		if (Array.isArray(ranked?.shortlist) && ranked.shortlist.length) {
			setMeta(db, "digest_seeded_at", now);
		}
	} catch {
		// seeding is best-effort
	}
}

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

function inferCategory(raw: RawJob): string {
	const explicit = clean(raw.category).toLowerCase();
	if (explicit === "internship" || explicit === "intern" || explicit === "jobs/internship") return "internship";
	if (explicit === "job" || explicit === "full-time" || explicit === "fulltime") return "job";
	if (/\b(intern|internship|trainee|apprentice)\b/i.test(raw.title)) return "internship";
	return "job";
}

/**
 * Dedupe key = canonical company + canonical title (NO city).
 * The same opening posted in Bengaluru, Hyderabad and "Remote" is one opening:
 * locations are merged on the row instead of creating duplicate jobs.
 */
function dedupeKeyFor(raw: RawJob): string {
	return `${companyCore(raw.company)}::${titleCore(raw.title)}`;
}

function mergeLocations(a: string | null | undefined, b: string | null | undefined): string | null {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const part of `${a ?? ""}|${b ?? ""}`.split(/\s*\|\s*|\s*;\s*/)) {
		const loc = clean(part);
		if (!loc) continue;
		const k = loc.toLowerCase();
		if (seen.has(k)) continue;
		seen.add(k);
		out.push(loc);
		if (out.length >= 6) break;
	}
	return out.length ? out.join(" | ") : null;
}

function mergeWorkMode(a: string | null | undefined, b: string | null | undefined): string | null {
	const x = clean(a);
	const y = clean(b);
	if (/remote/i.test(x) || /remote/i.test(y)) return "Remote";
	if (/hybrid/i.test(x) || /hybrid/i.test(y)) return "Hybrid";
	return x || y || null;
}

const STATUS_RANK: Record<string, number> = { closed: 0, stale: 1, new: 2, shortlisted: 3, prepared: 4, applied: 5 };

/** Merge duplicate job rows created by the old city-in-key dedupe (runs once via migration). */
export function mergeDuplicateJobs(db: Database): number {
	const rows = db.query<JobRow, []>("SELECT * FROM jobs").all();
	const groups = new Map<string, JobRow[]>();
	for (const row of rows) {
		const key = `${companyCore(row.company)}::${titleCore(row.title)}`;
		const list = groups.get(key);
		if (list) list.push(row);
		else groups.set(key, [row]);
	}

	const appCount = db.query<{ n: number }, [string]>("SELECT COUNT(*) AS n FROM applications WHERE job_id = ?");
	let merged = 0;
	const tx = db.transaction(() => {
		for (const [key, group] of groups) {
			if (group.length < 2) continue;
			// Winner: one with an application, then strongest status, then richest record.
			const scored = group.map((row) => ({
				row,
				apps: Number(appCount.get(row.id)?.n ?? 0),
				rank: STATUS_RANK[row.status] ?? 0,
			}));
			scored.sort(
				(a, b) =>
					b.apps - a.apps ||
					b.rank - a.rank ||
					(SOURCE_PRIORITY[b.row.source] ?? 1) - (SOURCE_PRIORITY[a.row.source] ?? 1) ||
					(b.row.description?.length ?? 0) - (a.row.description?.length ?? 0) ||
					String(b.row.last_seen).localeCompare(String(a.row.last_seen)),
			);
			const winner = scored[0].row;
			const losers = scored.slice(1).map((s) => s.row);

			let sources: SourceRef[] = [];
			let skills: string[] = [];
			let location: string | null = winner.location;
			let workMode: string | null = winner.work_mode;
			let description = winner.description ?? "";
			let firstSeen = winner.first_seen;
			let lastSeen = winner.last_seen;
			let status = winner.status;
			const all = [winner, ...losers];
			for (const row of all) {
				try {
					for (const s of JSON.parse(row.sources_json || "[]") as SourceRef[]) {
						if (!sources.some((x) => x.source === s.source && (x.source_id ?? null) === (s.source_id ?? null))) sources.push(s);
					}
				} catch {
					/* ignore */
				}
				try {
					skills = uniqueStrings([...skills, ...(JSON.parse(row.skills_json || "[]") as string[])]);
				} catch {
					/* ignore */
				}
				if (row !== winner) {
					location = mergeLocations(location, row.location);
					workMode = mergeWorkMode(workMode, row.work_mode);
					if ((row.description?.length ?? 0) > description.length) description = row.description ?? "";
					if (row.first_seen < firstSeen) firstSeen = row.first_seen;
					if (row.last_seen > lastSeen) lastSeen = row.last_seen;
					if ((STATUS_RANK[row.status] ?? 0) > (STATUS_RANK[status] ?? 0)) status = row.status;
				}
			}

			const now = nowIso();
			for (const loser of losers) {
				db.query("UPDATE applications SET job_id = ?, updated_at = ? WHERE job_id = ?").run(winner.id, now, loser.id);
				db.query("UPDATE events SET job_id = ? WHERE job_id = ?").run(winner.id, loser.id);
				db.query("DELETE FROM jobs WHERE id = ?").run(loser.id);
				merged++;
			}
			db.query(
				`UPDATE jobs SET dedupe_key = ?, sources_json = ?, skills_json = ?, location = ?, work_mode = ?,
					description = ?, first_seen = ?, last_seen = ?, status = ?, updated_at = ? WHERE id = ?`,
			).run(
				key,
				JSON.stringify(sources),
				JSON.stringify(skills),
				location,
				workMode,
				description || null,
				firstSeen,
				lastSeen,
				status,
				now,
				winner.id,
			);
		}
	});
	tx();
	return merged;
}

/** Rewrite all dedupe_key values to the canonical company::title form. */
export function rekeyAllJobs(db: Database): number {
	const rows = db.query<{ id: string; company: string | null; title: string }, []>(
		"SELECT id, company, title FROM jobs",
	).all();
	const tx = db.transaction(() => {
		for (const r of rows) db.query("UPDATE jobs SET dedupe_key = ? WHERE id = ?").run(`__rekey__:${r.id}`, r.id);
		for (const r of rows) {
			const key = `${companyCore(r.company)}::${titleCore(r.title)}`;
			db.query("UPDATE jobs SET dedupe_key = ? WHERE id = ?").run(key, r.id);
		}
	});
	tx();
	return rows.length;
}

/**
 * Mark jobs not seen for `days` as stale so old listings stop surfacing.
 * Pass `source` to only age out jobs from that source (so a headless `--no-browser` run
 * never stales browser-only sources such as Naukri).
 */
export function markStaleJobs(db: Database, days: number, source?: string): number {
	const cutoff = new Date(Date.now() - days * 86_400_000).toISOString();
	if (source) {
		const res = db
			.query("UPDATE jobs SET status = 'stale', updated_at = ? WHERE status = 'new' AND source = ? AND last_seen < ?")
			.run(nowIso(), source, cutoff);
		return Number(res.changes ?? 0);
	}
	const res = db
		.query("UPDATE jobs SET status = 'stale', updated_at = ? WHERE status = 'new' AND last_seen < ?")
		.run(nowIso(), cutoff);
	return Number(res.changes ?? 0);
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
	unchanged: number;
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
	let unchanged = 0;

	const findByKey = db.query<JobRow, [string]>("SELECT * FROM jobs WHERE dedupe_key = ?");
	const findByUrl = db.query<JobRow, [string, string]>(
		"SELECT * FROM jobs WHERE (apply_url = ? OR source_url = ?) ORDER BY last_seen DESC LIMIT 1",
	);
	const findBySourceId = db.query<JobRow, [string, string]>(
		"SELECT * FROM jobs WHERE source = ? AND source_id = ? LIMIT 1",
	);
	const findByHash = db.query<JobRow, [string]>("SELECT * FROM jobs WHERE content_hash = ? LIMIT 1");
	const insertStmt = db.query(`
		INSERT INTO jobs (
			id, dedupe_key, source, sources_json, source_id, source_url, apply_url, company, company_domain,
			ats, ats_slug, title, category, employment_type, experience_level, batch, eligibility,
			location, work_mode, skills_json, compensation, posted_date, deadline, description, content_hash,
			raw_json, first_seen, last_seen, status, created_at, updated_at
		) VALUES (
			?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?
		)
	`);
	const updateStmt = db.query(`
		UPDATE jobs SET
			sources_json = ?, source_url = ?, apply_url = ?, company = ?, company_domain = ?, ats = ?, ats_slug = ?,
			title = ?, category = ?, employment_type = ?, experience_level = ?, batch = ?, eligibility = ?,
			location = ?, work_mode = ?, skills_json = ?, compensation = ?, posted_date = ?, deadline = ?,
			description = ?, content_hash = ?, raw_json = ?, last_seen = ?, updated_at = ?
		WHERE id = ?
	`);

	const runAll = db.transaction((items: RawJob[]) => {
		for (const raw of items) {
			const title = clean(raw.title);
			if (!title) continue;
			const source = clean(raw.source) || "unknown";
			const workMode = inferWorkMode(raw);
			const dedupeKey = dedupeKeyFor(raw);

			const company = clean(raw.company) || null;
			const sourceId = clean(raw.source_id) || null;
			const sourceUrl = canonicalUrl(raw.source_url) || null;
			const applyUrl = canonicalUrl(raw.apply_url) || null;
			const skills = toSkills(raw);
			const description = raw.description ? String(raw.description) : "";
			const rawJson = raw.raw !== undefined ? JSON.stringify(raw.raw) : null;
			const hash = contentHash(description);

			// Match by canonical company+title first, then by the same apply URL at the same company,
			// same source+listing id, or the same normalized description hash at the same company.
			let existing = findByKey.get(dedupeKey);
			// Same source + same listing id: catches a job whose title was edited after it was stored.
			if (!existing && sourceId) existing = findBySourceId.get(source, sourceId) ?? null;
			if (!existing) {
				for (const u of [applyUrl, sourceUrl]) {
					if (!u) continue;
					const hit = findByUrl.get(u, u);
					if (hit && companyCore(hit.company) === companyCore(raw.company)) {
						existing = hit;
						break;
					}
				}
			}
			if (!existing && hash) {
				const hit = findByHash.get(hash);
				if (hit && companyCore(hit.company) === companyCore(raw.company)) existing = hit;
			}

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
					hash,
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
			const mergedDescription =
				description.length > (existing.description?.length ?? 0) ? description : existing.description;
			const mergedLocation = mergeLocations(existing.location, clean(raw.location) || null);
			const mergedWorkMode = mergeWorkMode(existing.work_mode, workMode || null);
			// A previously stale job that reappears is live again (never override applied/prepared).
			const mergedStatus = existing.status === "stale" ? "new" : existing.status;

			const next = {
				sources_json: JSON.stringify(sources),
				source_url: mergedSourceUrl ?? null,
				apply_url: mergedApplyUrl ?? null,
				company: existing.company || company,
				company_domain: existing.company_domain || clean(raw.company_domain) || null,
				ats: existing.ats || clean(raw.ats) || null,
				ats_slug: existing.ats_slug || clean(raw.ats_slug) || null,
				title: existing.title || title,
				category: existing.category || inferCategory(raw),
				employment_type: existing.employment_type || clean(raw.employment_type) || null,
				experience_level: existing.experience_level || clean(raw.experience_level) || null,
				batch: existing.batch || clean(raw.batch) || null,
				eligibility: existing.eligibility || clean(raw.eligibility) || null,
				location: mergedLocation,
				work_mode: mergedWorkMode,
				skills_json: JSON.stringify(mergedSkills),
				compensation: existing.compensation || clean(raw.compensation) || null,
				posted_date: existing.posted_date || clean(raw.posted_date) || null,
				deadline: existing.deadline || clean(raw.deadline) || null,
				description: mergedDescription ?? null,
				content_hash: mergedDescription ? contentHash(mergedDescription) : null,
				raw_json: rawJson ?? existing.raw_json,
				status: mergedStatus,
			};

			const changed =
				next.sources_json !== existing.sources_json ||
				next.source_url !== existing.source_url ||
				next.apply_url !== existing.apply_url ||
				next.company !== existing.company ||
				next.company_domain !== existing.company_domain ||
				next.ats !== existing.ats ||
				next.ats_slug !== existing.ats_slug ||
				next.title !== existing.title ||
				next.category !== existing.category ||
				next.employment_type !== existing.employment_type ||
				next.experience_level !== existing.experience_level ||
				next.batch !== existing.batch ||
				next.eligibility !== existing.eligibility ||
				next.location !== existing.location ||
				next.work_mode !== existing.work_mode ||
				next.skills_json !== existing.skills_json ||
				next.compensation !== existing.compensation ||
				next.posted_date !== existing.posted_date ||
				next.deadline !== existing.deadline ||
				next.description !== existing.description ||
				next.content_hash !== (existing as any).content_hash ||
				next.status !== existing.status;

			if (!changed) {
				// Touch last_seen only: job is live in this scrape but nothing about it changed.
				db.query("UPDATE jobs SET last_seen = ? WHERE id = ?").run(now, existing.id);
				unchanged++;
				continue;
			}

			updateStmt.run(
				next.sources_json,
				next.source_url,
				next.apply_url,
				next.company,
				next.company_domain,
				next.ats,
				next.ats_slug,
				next.title,
				next.category,
				next.employment_type,
				next.experience_level,
				next.batch,
				next.eligibility,
				next.location,
				next.work_mode,
				next.skills_json,
				next.compensation,
				next.posted_date,
				next.deadline,
				next.description,
				next.content_hash,
				next.raw_json,
				now,
				now,
				existing.id,
			);
			if (next.status !== existing.status) {
				db.query("UPDATE jobs SET status = ? WHERE id = ?").run(next.status, existing.id);
			}
			updated++;
		}
	});

	runAll(raws);
	return { inserted, updated, unchanged };
}

export function startRun(db: Database, source: string): number {
	const res = db
		.query("INSERT INTO runs (source, started_at, status) VALUES (?, ?, 'running')")
		.run(source, nowIso());
	return Number(res.lastInsertRowid);
}

export function finishRun(db: Database, runId: number, stats: RunStats): void {
	db.query(
		"UPDATE runs SET finished_at = ?, status = ?, fetched = ?, inserted = ?, updated = ?, error = ?, duration_ms = ? WHERE id = ?",
	).run(
		nowIso(),
		stats.status,
		stats.fetched,
		stats.inserted,
		stats.updated,
		stats.error ?? null,
		stats.duration_ms ?? null,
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

/** Like allJobs but omits the large raw_json blob — used by ranking for speed/memory. */
export function allJobsForRanking(db: Database): JobRow[] {
	return db
		.query<JobRow, []>(
			`SELECT id, dedupe_key, source, sources_json, source_id, source_url, apply_url, company, company_domain,
				ats, ats_slug, title, category, employment_type, experience_level, batch, eligibility, location, work_mode,
				skills_json, compensation, posted_date, deadline, description, '' AS raw_json, first_seen, last_seen,
				score, score_breakdown, verdict, reasons_json, gaps_json, status, ranked_at, created_at, updated_at
			 FROM jobs ORDER BY first_seen DESC`,
		)
		.all();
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
	if (byUrl) return byUrl;
	const canon = canonicalUrl(s);
	if (canon && canon !== s) {
		const byCanon = db
			.query<JobRow, [string, string]>(
				"SELECT * FROM jobs WHERE source_url = ? OR apply_url = ? ORDER BY last_seen DESC LIMIT 1",
			)
			.get(canon, canon);
		if (byCanon) return byCanon;
	}
	return null;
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
	browser_key?: string | null;
	browser_tab?: number | null;
	browser_pane?: string | null;
}

export function upsertApplication(db: Database, input: ApplicationInput): number {
	const existing = db
		.query<{ id: number }, [string]>("SELECT id FROM applications WHERE job_id = ? ORDER BY id DESC LIMIT 1")
		.get(input.job_id);
	const now = nowIso();
	if (existing) {
		db.query(
			`UPDATE applications SET status = ?, applied_at = coalesce(?, applied_at), resume_variant = coalesce(?, resume_variant),
				confirmation = coalesce(?, confirmation), url = coalesce(?, url), notes = coalesce(?, notes),
				browser_key = coalesce(?, browser_key), browser_tab = coalesce(?, browser_tab), browser_pane = coalesce(?, browser_pane),
				updated_at = ?
			 WHERE id = ?`,
		).run(
			input.status,
			input.applied_at ?? null,
			input.resume_variant ?? null,
			input.confirmation ?? null,
			input.url ?? null,
			input.notes ?? null,
			input.browser_key ?? null,
			input.browser_tab ?? null,
			input.browser_pane ?? null,
			now,
			existing.id,
		);
		return existing.id;
	}
	const res = db
		.query(
			`INSERT INTO applications (job_id, status, applied_at, resume_variant, cover_note, answers_json, confirmation, url, notes,
				browser_key, browser_tab, browser_pane, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
			input.browser_key ?? null,
			input.browser_tab ?? null,
			input.browser_pane ?? null,
			now,
			now,
		);
	return Number(res.lastInsertRowid);
}

export function ensureDataDirs(): void {
	mkdirSync(DATA_DIR, { recursive: true });
}
