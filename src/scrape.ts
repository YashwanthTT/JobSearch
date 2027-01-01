import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { scrapeApplynest } from "./connectors/applynest";
import { scrapeAts } from "./connectors/ats";
import { scrapeInternshala } from "./connectors/internshala";
import { scrapeNaukri } from "./connectors/naukri";
import { scrapeUnstop } from "./connectors/unstop";
import { loadSourcesConfig } from "./lib/config";
import { ensureDataDirs, finishRun, openDb, startRun, upsertJobs } from "./lib/db";
import { EXPORT_DIR, RAW_DIR } from "./lib/paths";
import type { RawJob, RunStats } from "./lib/types";

const CONNECTORS: Record<string, (source: any) => Promise<RawJob[]>> = {
	applynest: scrapeApplynest,
	ats: scrapeAts,
	internshala: scrapeInternshala,
	unstop: scrapeUnstop,
	naukri: scrapeNaukri,
};

export interface ScrapeOptions {
	sources?: string[];
	skipBrowser?: boolean;
}

export interface ScrapeResult {
	stamp: string;
	rawDir: string;
	stats: RunStats[];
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

export async function runScrape(opts: ScrapeOptions = {}): Promise<ScrapeResult> {
	ensureDataDirs();
	const cfg = loadSourcesConfig();
	let selected = (cfg.sources as any[]).filter((s) => s.enabled && CONNECTORS[s.connector]);
	if (opts.sources?.length) selected = selected.filter((s) => matchesSelector(s, opts.sources!));
	if (opts.skipBrowser) selected = selected.filter((s) => s.connector !== "naukri");

	const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
	const rawDir = path.join(RAW_DIR, stamp);
	mkdirSync(rawDir, { recursive: true });
	const db = openDb();

	const tasks = selected.map(async (sourceCfg): Promise<RunStats> => {
		const runId = startRun(db, sourceCfg.id);
		const started = Date.now();
		try {
			const jobs = await CONNECTORS[sourceCfg.connector](sourceCfg);
			if (jobs.length) {
				writeFileSync(
					path.join(rawDir, `${sourceCfg.id}.jsonl`),
					jobs.map((j) => JSON.stringify(j.raw ?? j)).join("\n") + "\n",
				);
			}
			const { inserted, updated } = upsertJobs(db, jobs);
			const stats: RunStats = {
				source: sourceCfg.id,
				status: "ok",
				fetched: jobs.length,
				inserted,
				updated,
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
				error: message,
				duration_ms: Date.now() - started,
			};
			finishRun(db, runId, stats);
			return stats;
		}
	});

	const stats = await Promise.all(tasks);
	stats.sort((a, b) => a.source.localeCompare(b.source));

	mkdirSync(EXPORT_DIR, { recursive: true });
	writeFileSync(
		path.join(EXPORT_DIR, "last-scrape.json"),
		JSON.stringify({ generated_at: new Date().toISOString(), raw_dir: rawDir, stats }, null, 2),
	);

	return { stamp, rawDir, stats };
}

export function printScrapeSummary(result: ScrapeResult): void {
	console.log("\nScrape summary");
	console.log("─".repeat(74));
	console.log(
		`${"source".padEnd(22)} ${"status".padEnd(8)} ${"fetched".padStart(7)} ${"new".padStart(6)} ${"updated".padStart(7)} ${"ms".padStart(7)}`,
	);
	for (const s of result.stats) {
		console.log(
			`${s.source.padEnd(22)} ${s.status.padEnd(8)} ${String(s.fetched).padStart(7)} ${String(s.inserted).padStart(6)} ${String(s.updated).padStart(7)} ${String(s.duration_ms ?? 0).padStart(7)}`,
		);
		if (s.error) console.log(`  ! ${s.error}`);
	}
	console.log(`\nRaw data: ${result.rawDir}`);
	console.log("Next: bun src/cli.ts rank");
}
