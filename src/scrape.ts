import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { scrapeApplynest } from "./connectors/applynest";
import { scrapeAts } from "./connectors/ats";
import { scrapeFoundit } from "./connectors/foundit";
import { scrapeFreshersworld } from "./connectors/freshersworld";
import { scrapeIndeed } from "./connectors/indeed";
import { scrapeInstahyre } from "./connectors/instahyre";
import { scrapeInternshala } from "./connectors/internshala";
import { scrapeLinkedin } from "./connectors/linkedin";
import { scrapeNaukri } from "./connectors/naukri";
import { scrapeRemotive } from "./connectors/remotive";
import { scrapeRemoteOk } from "./connectors/remoteok";
import { scrapeStartupJobs } from "./connectors/startupjobs";
import { scrapeUnstop } from "./connectors/unstop";
import { scrapeWellfound } from "./connectors/wellfound";
import { scrapeYc } from "./connectors/yc";
import { loadSourcesConfig } from "./lib/config";
import { ensureDataDirs, finishRun, openDb, startRun, upsertJobs } from "./lib/db";
import { EXPORT_DIR, RAW_DIR } from "./lib/paths";
import { writeJobsHtml } from "./html";
import type { RawJob, RunStats } from "./lib/types";

const CONNECTORS: Record<string, (source: any) => Promise<RawJob[]>> = {
	applynest: scrapeApplynest,
	ats: scrapeAts,
	internshala: scrapeInternshala,
	unstop: scrapeUnstop,
	freshersworld: scrapeFreshersworld,
	remoteok: scrapeRemoteOk,
	remotive: scrapeRemotive,
	wellfound: scrapeWellfound,
	// These share the single right-side terminal-browser pane, so they run one after another.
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
	if (opts.skipBrowser) selected = selected.filter((s) => !BROWSER_CONNECTORS.has(s.connector));

	const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
	const rawDir = path.join(RAW_DIR, stamp);
	mkdirSync(rawDir, { recursive: true });
	const db = openDb();

	async function runOne(sourceCfg: any): Promise<RunStats> {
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
	}

	// HTTP connectors in parallel; browser connectors serialized (one shared browser pane).
	const httpSources = selected.filter((s) => !BROWSER_CONNECTORS.has(s.connector));
	const browserSources = selected.filter((s) => BROWSER_CONNECTORS.has(s.connector));

	const httpStats = await Promise.all(httpSources.map(runOne));
	const browserStats: RunStats[] = [];
	for (const sourceCfg of browserSources) {
		browserStats.push(await runOne(sourceCfg));
	}

	const stats = [...httpStats, ...browserStats].sort((a, b) => a.source.localeCompare(b.source));

	mkdirSync(EXPORT_DIR, { recursive: true });
	writeFileSync(
		path.join(EXPORT_DIR, "last-scrape.json"),
		JSON.stringify({ generated_at: new Date().toISOString(), raw_dir: rawDir, stats }, null, 2),
	);
	try {
		writeJobsHtml();
	} catch {
		// dashboard regeneration is best-effort
	}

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
