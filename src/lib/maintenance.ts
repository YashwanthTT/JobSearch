import { Database } from "bun:sqlite";
import { existsSync, readdirSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { DB_PATH, RAW_DIR } from "./paths";

export function dirSizeBytes(dir: string): number {
	if (!existsSync(dir)) return 0;
	let total = 0;
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const p = path.join(dir, entry.name);
		try {
			if (entry.isDirectory()) total += dirSizeBytes(p);
			else total += statSync(p).size;
		} catch {
			// ignore races
		}
	}
	return total;
}

function stampMs(name: string): number | null {
	const m = name.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})$/);
	if (!m) return null;
	return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
}

export interface RawPruneResult {
	removed: string[];
	kept: number;
	freed_bytes: number;
}

/** Delete old data/raw/<timestamp>/ directories, always keeping the newest `keepLatest` runs. */
export function pruneRawDirs(
	retentionDays: number,
	keepLatest = 3,
	maxRuns = 10,
	dryRun = false,
): RawPruneResult {
	const removed: string[] = [];
	let freed = 0;
	if (!existsSync(RAW_DIR)) return { removed, kept: 0, freed_bytes: 0 };
	const dirs = readdirSync(RAW_DIR, { withFileTypes: true })
		.filter((e) => e.isDirectory())
		.map((e) => {
			const p = path.join(RAW_DIR, e.name);
			const ms = stampMs(e.name) ?? statSync(p).mtimeMs;
			return { name: e.name, path: p, ms };
		})
		.sort((a, b) => b.ms - a.ms);
	const cutoff = Date.now() - retentionDays * 86_400_000;
	let kept = 0;
	dirs.forEach((d, index) => {
		if (index < keepLatest || (d.ms >= cutoff && index < maxRuns)) {
			kept++;
			return;
		}
		freed += dirSizeBytes(d.path);
		removed.push(d.name);
		if (!dryRun) {
			try {
				rmSync(d.path, { recursive: true, force: true });
			} catch {
				// ignore
			}
		}
	});
	return { removed, kept, freed_bytes: freed };
}

/** Mark stale 'running' rows left behind by an aborted/killed scrape as 'interrupted'. */
export function markInterruptedRuns(db: Database): number {
	const res = db
		.query("UPDATE runs SET status = 'interrupted', finished_at = ? WHERE status = 'running'")
		.run(new Date().toISOString());
	return Number(res.changes ?? 0);
}

/**
 * Delete stored non-internship jobs that were never applied/prepared — keeps the DB focused on
 * internships (the ranking filter) and dramatically speeds up ranking/dashboard generation.
 */
export function pruneNonInternships(db: Database, dryRun = false): { matched: number; deleted: number } {
	const where = `category IS NOT 'internship' AND status NOT IN ('prepared','applied','closed')
		AND id NOT IN (SELECT DISTINCT job_id FROM applications)`;
	const matched = Number((db.query(`SELECT COUNT(*) AS n FROM jobs WHERE ${where}`).get() as any)?.n ?? 0);
	if (dryRun || matched === 0) return { matched, deleted: 0 };
	const res = db.query(`DELETE FROM jobs WHERE ${where}`).run();
	// Drop digest_seen rows that no longer have a job.
	db.query("DELETE FROM digest_seen WHERE job_id NOT IN (SELECT id FROM jobs)").run();
	return { matched, deleted: Number(res.changes ?? 0) };
}

export interface CleanupOptions {
	rawRetentionDays?: number;
	keepLatestRaw?: number;
	maxRawRuns?: number;
	vacuum?: boolean;
	pruneNonInternships?: boolean;
	dryRun?: boolean;
}

export interface CleanupReport {
	interrupted_runs: number;
	raw: RawPruneResult;
	pruned_jobs: { matched: number; deleted: number };
	db_size_before: number;
	db_size_after: number;
	raw_size_after: number;
	vacuumed: boolean;
}

export function cleanupData(db: Database, opts: CleanupOptions = {}): CleanupReport {
	const dryRun = Boolean(opts.dryRun);
	const before = existsSync(DB_PATH) ? statSync(DB_PATH).size : 0;
	const interrupted = dryRun ? 0 : markInterruptedRuns(db);
	const raw = pruneRawDirs(
		opts.rawRetentionDays ?? 14,
		opts.keepLatestRaw ?? 3,
		opts.maxRawRuns ?? 10,
		dryRun,
	);
	const pruned = opts.pruneNonInternships ? pruneNonInternships(db, dryRun) : { matched: 0, deleted: 0 };
	let vacuumed = false;
	if (!dryRun) {
		db.exec("PRAGMA optimize;");
		if (opts.vacuum) {
			db.exec("VACUUM;");
			vacuumed = true;
		}
	}
	const after = existsSync(DB_PATH) ? statSync(DB_PATH).size : 0;
	return {
		interrupted_runs: interrupted,
		raw,
		pruned_jobs: pruned,
		db_size_before: before,
		db_size_after: after,
		raw_size_after: dirSizeBytes(RAW_DIR),
		vacuumed,
	};
}
