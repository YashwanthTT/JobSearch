import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { browserConnector, BROWSER_CONNECTORS } from "./browser-sources";
import { scrapeApplynest } from "./connectors/applynest";
import { scrapeAts } from "./connectors/ats";
import { scrapeFreshersworld } from "./connectors/freshersworld";
import { scrapeInternshala } from "./connectors/internshala";
import { scrapeRemotive } from "./connectors/remotive";
import { scrapeRemoteOk } from "./connectors/remoteok";
import { scrapeUnstop } from "./connectors/unstop";
import { scrapeWellfound } from "./connectors/wellfound";
import { type BrowserStep, normalizeCapture as normalize } from "./lib/browser";
import { loadSourcesConfig } from "./lib/config";
import { ensureDataDirs, finishRun, openDb, startRun, upsertJobs } from "./lib/db";
import { EXPORT_DIR, RAW_DIR } from "./lib/paths";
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
};

/** Sources fetched by the CLI over HTTP(S). Browser sources live in BROWSER_CONNECTORS (agent-driven). */
export const HTTP_CONNECTORS = CONNECTORS;
export { BROWSER_CONNECTORS };

export interface ScrapeOptions {
	sources?: string[];
	skipBrowser?: boolean;
}

export interface ScrapeResult {
	stamp: string;
	rawDir: string;
	stats: RunStats[];
	/** Selected browser-rendered sources that were not fetched (the agent drives them via the Browser widget). */
	browserPending: string[];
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

function stampNow(): string {
	return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function persistJobs(
	db: ReturnType<typeof openDb>,
	rawDir: string,
	sourceCfg: any,
	jobs: RawJob[],
): void {
	if (jobs.length) {
		const file = path.join(rawDir, `${sourceCfg.id}.jsonl`);
		writeFileSync(file, jobs.map((j) => JSON.stringify(j.raw ?? j)).join("\n") + "\n");
	}
}

export async function runScrape(opts: ScrapeOptions = {}): Promise<ScrapeResult> {
	ensureDataDirs();
	const cfg = loadSourcesConfig();
	let selected = (cfg.sources as any[]).filter((s) => s.enabled && (CONNECTORS[s.connector] || BROWSER_CONNECTORS[s.connector]));
	if (opts.sources?.length) selected = selected.filter((s) => matchesSelector(s, opts.sources!));
	const httpSources = selected.filter((s) => CONNECTORS[s.connector]);
	const browserSources = opts.skipBrowser ? [] : selected.filter((s) => BROWSER_CONNECTORS[s.connector]);

	const rawDir = path.join(RAW_DIR, stampNow());
	mkdirSync(rawDir, { recursive: true });
	const db = openDb();

	async function runOne(sourceCfg: any): Promise<RunStats> {
		const runId = startRun(db, sourceCfg.id);
		const started = Date.now();
		try {
			const jobs = await CONNECTORS[sourceCfg.connector](sourceCfg);
			persistJobs(db, rawDir, sourceCfg, jobs);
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

	const stats = (await Promise.all(httpSources.map(runOne))).sort((a, b) => a.source.localeCompare(b.source));

	mkdirSync(EXPORT_DIR, { recursive: true });
	writeFileSync(
		path.join(EXPORT_DIR, "last-scrape.json"),
		JSON.stringify(
			{
				generated_at: new Date().toISOString(),
				raw_dir: rawDir,
				stats,
				browser_pending: browserSources.map((s) => s.id),
			},
			null,
			2,
		),
	);
	return { stamp: "", rawDir, stats, browserPending: browserSources.map((s) => s.id) };
}

export function printScrapeSummary(result: ScrapeResult): void {
	console.log("\nScrape summary (HTTP sources)");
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
	if (result.browserPending.length) {
		console.log(`\nBrowser sources waiting for the Browser widget: ${result.browserPending.join(", ")}`);
		console.log("Run the jobs-scrape skill to collect them with the Browser tools, then `bun src/cli.ts ingest`.");
	}
	console.log(`\nRaw data: ${result.rawDir}`);
	console.log("Next: bun src/cli.ts rank");
}

export interface BrowserPlanSource {
	id: string;
	name: string;
	connector: string;
	steps: BrowserStep[];
}

/** The pages the agent should visit for each selected browser source (URLs, waits, extraction JS). */
export function browserPlan(selectors?: string[]): { sources: BrowserPlanSource[] } {
	const cfg = loadSourcesConfig();
	let selected = (cfg.sources as any[]).filter(
		(s) => s.enabled && BROWSER_CONNECTORS[s.connector] && (s.id ? true : false),
	);
	if (selectors?.length) {
		selected = selected.filter((s) => matchesSelector(s, selectors!));
	}
	const sources = selected.map((s) => {
		const connector = browserConnector(s.connector)!;
		return { id: s.id, name: s.name, connector: s.connector, steps: connector.plan(s) };
	});
	return { sources };
}

export interface IngestResult {
	stats: RunStats;
	raw_dir: string;
	jobs: number;
}

/**
 * Ingest a browser capture file collected by the agent through the Pi Roam Browser widget.
 * `capture` is the parsed JSON ({ pages: [...] } or an array of pages).
 */
export function ingestBrowserCapture(sourceId: string, capture: unknown): IngestResult {
	ensureDataDirs();
	const cfg = loadSourcesConfig();
	const sourceCfg = (cfg.sources as any[]).find((s) => s.id === sourceId || s.connector === sourceId);
	if (!sourceCfg) throw new Error(`Unknown source "${sourceId}". See config/sources.json.`);
	const connector = BROWSER_CONNECTORS[sourceCfg.connector];
	if (!connector) {
		throw new Error(`Source "${sourceCfg.id}" is not a browser source (connector ${sourceCfg.connector}).`);
	}

	const normalized = normalize(capture);
	const db = openDb();
	const runId = startRun(db, sourceCfg.id);
	const started = Date.now();
	try {
		const jobs = connector.parse(sourceCfg, normalized);
		const rawDir = path.join(RAW_DIR, stampNow());
		mkdirSync(rawDir, { recursive: true });
		persistJobs(db, rawDir, sourceCfg, jobs);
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
		return { stats, raw_dir: rawDir, jobs: jobs.length };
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
		throw new Error(message);
	}
}

export function readCaptureFile(file: string): unknown {
	const abs = path.isAbsolute(file) ? file : path.resolve(process.cwd(), file);
	if (!existsSync(abs)) throw new Error(`Capture file not found: ${abs}`);
	try {
		return JSON.parse(readFileSync(abs, "utf8"));
	} catch (err) {
		throw new Error(`Capture file is not valid JSON (${abs}): ${err instanceof Error ? err.message : String(err)}`);
	}
}
