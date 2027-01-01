import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadScoring } from "./lib/config";
import { getMeta, nowIso, openDb, setMeta } from "./lib/db";
import { EXPORT_DIR } from "./lib/paths";
import type { RankOutput, RankedEntry } from "./rank";

export interface DigestResult {
	generated_at: string;
	last_digest_at: string | null;
	totals: { total: number; shortlisted: number; skipped: number };
	new_count: number;
	resurfaced_count: number;
	active_shortlisted: number;
	dropped_count: number;
	new_entries: RankedEntry[];
	mark_seen: boolean;
}

interface SeenRow {
	job_id: string;
	seen_at: string;
	score: number | null;
}

/** Compute the delta between the current shortlist and jobs already shown in a previous digest. */
export function buildDigest(
	output: RankOutput,
	db = openDb(),
	opts: { markSeen?: boolean; resurfaceGain?: number } = {},
): DigestResult {
	const scoring = loadScoring();
	const resurfaceGain = Number(opts.resurfaceGain ?? scoring.digest?.resurface_on_score_gain ?? 8);
	const markSeen = opts.markSeen !== false;
	const lastDigestAt = getMeta(db, "last_digest_at");

	const seenRows = db.query<SeenRow, []>("SELECT job_id, seen_at, score FROM digest_seen").all();
	const seen = new Map<string, SeenRow>();
	for (const r of seenRows) seen.set(r.job_id, r);

	const currentIds = new Set(output.shortlist.map((e) => e.id));
	const unseen = output.shortlist.filter((e) => !seen.has(e.id));
	const resurfaced = output.shortlist.filter((e) => {
		const row = seen.get(e.id);
		if (!row || row.score == null) return false;
		return e.score - Number(row.score) >= resurfaceGain;
	});
	// Deduplicate while keeping shortlist order.
	const newIdSet = new Set<string>([...unseen, ...resurfaced].map((e) => e.id));
	const newEntries = output.shortlist.filter((e) => newIdSet.has(e.id));

	// Only count jobs that were active in the previous digest and just dropped out.
	let dropped = 0;
	for (const row of seenRows) if (row.score != null && !currentIds.has(row.job_id)) dropped++;

	const now = nowIso();
	if (markSeen) {
		const insert = db.query(
			`INSERT INTO digest_seen (job_id, seen_at, score) VALUES (?, ?, ?)
			 ON CONFLICT(job_id) DO UPDATE SET seen_at = excluded.seen_at, score = excluded.score`,
		);
		// Only clear the "unseen" flag for currently shortlisted jobs; keep history for dropped ones
		// so a job that comes back is not re-reported as brand new unless its score jumps.
		const tx = db.transaction(() => {
			for (const e of output.shortlist) insert.run(e.id, now, e.score);
			for (const row of seenRows) {
				if (!currentIds.has(row.job_id)) {
					// Keep row but flag score as null so staleness history is preserved without resurfacing noise.
					db.query("UPDATE digest_seen SET score = NULL WHERE job_id = ?").run(row.job_id);
				}
			}
			setMeta(db, "last_digest_at", now);
		});
		tx();
	}

	const digest: DigestResult = {
		generated_at: now,
		last_digest_at: lastDigestAt,
		totals: {
			total: output.stats.total,
			shortlisted: output.stats.shortlisted,
			skipped: output.stats.skipped,
		},
		new_count: newEntries.length,
		resurfaced_count: resurfaced.length,
		active_shortlisted: output.shortlist.length,
		dropped_count: dropped,
		new_entries: newEntries,
		mark_seen: markSeen,
	};

	mkdirSync(EXPORT_DIR, { recursive: true });
	writeFileSync(path.join(EXPORT_DIR, "digest.json"), JSON.stringify(digest, null, 2));
	writeFileSync(path.join(EXPORT_DIR, "digest.md"), renderDigestMarkdown(digest));
	return digest;
}

export function loadRankedFile(): RankOutput | null {
	const file = path.join(EXPORT_DIR, "ranked.json");
	if (!existsSync(file)) return null;
	try {
		return JSON.parse(readFileSync(file, "utf8")) as RankOutput;
	} catch {
		return null;
	}
}

export function entryLine(e: RankedEntry): string {
	const loc = e.location ? e.location.split("|")[0].trim().slice(0, 36) : e.work_mode ?? "loc n/a";
	const comp = e.compensation ? ` · ${e.compensation.slice(0, 32)}` : "";
	const tag = e.rank != null ? `#${e.rank}` : "#?";
	return `${tag} [${e.score.toFixed(1)}] ${e.title} — ${e.company ?? "?"} · ${loc}${comp} · id=${e.id}`;
}

export function renderDigestMarkdown(d: DigestResult, limit?: number): string {
	const max = limit ?? Number(loadScoring().digest?.max_items ?? 10);
	const lines: string[] = [];
	const when = new Date(d.generated_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
	lines.push(`# Job digest — ${when} IST`);
	lines.push("");
	lines.push(
		`${d.totals.total} stored · ${d.totals.shortlisted} shortlisted · **${d.new_count} new**` +
			(d.resurfaced_count ? ` · ${d.resurfaced_count} resurfaced` : "") +
			(d.dropped_count ? ` · ${d.dropped_count} dropped` : ""),
	);
	lines.push("");
	if (!d.new_entries.length) {
		lines.push("_No new shortlisted jobs since the last digest._");
		lines.push("");
		lines.push("Full shortlist: `data/exports/ranked.md` · `bun src/cli.ts rank --all`");
		return lines.join("\n");
	}
	lines.push("## New shortlisted jobs");
	lines.push("");
	for (const e of d.new_entries.slice(0, max)) {
		lines.push(`- **${entryLine(e)}**`);
		if (e.matched_skills.length) lines.push(`  - skills: ${e.matched_skills.join(", ")}`);
		if (e.reasons.length) lines.push(`  - why: ${e.reasons.slice(0, 3).join(" · ")}`);
		if (e.gaps.length) lines.push(`  - gaps: ${e.gaps.slice(0, 2).join(" · ")}`);
		lines.push(`  - apply: ${e.apply_url ?? e.source_url ?? "n/a"}`);
	}
	if (d.new_entries.length > max) {
		lines.push(`- …and ${d.new_entries.length - max} more in data/exports/digest.json`);
	}
	lines.push("");
	lines.push("Apply with `/apply <rank|id|url>` · full list: `bun src/cli.ts rank --all`");
	return lines.join("\n");
}

/** Token-light summary: prints nothing but the delta (one line when nothing is new). */
export function printDigest(d: DigestResult, opts: { limit?: number; json?: boolean; quiet?: boolean } = {}): void {
	if (opts.json) {
		console.log(JSON.stringify(d, null, 2));
		return;
	}
	const max = opts.limit ?? Number(loadScoring().digest?.max_items ?? 10);
	if (opts.quiet && !d.new_entries.length) return;
	const head =
		`Digest: ${d.totals.total} stored · ${d.totals.shortlisted} shortlisted · ` +
		`${d.new_count} new` +
		(d.resurfaced_count ? ` · ${d.resurfaced_count} resurfaced` : "") +
		(d.dropped_count ? ` · ${d.dropped_count} dropped` : "");
	if (!d.new_entries.length) {
		console.log(head + " — nothing new since last digest.");
		return;
	}
	console.log(head);
	for (const e of d.new_entries.slice(0, max)) {
		console.log(`  ${entryLine(e)}`);
	}
	if (d.new_entries.length > max) {
		console.log(`  …and ${d.new_entries.length - max} more (data/exports/digest.md)`);
	}
	console.log("Apply: bun src/cli.ts apply <rank|id>");
}
