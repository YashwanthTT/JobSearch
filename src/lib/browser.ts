// Browser capture layer for the Pi Roam Browser widget (plugin `forktheseguys.browser`).
//
// The widget browser lives on the right side of Pi Roam and is driven by the session's agent
// through the `forktheseguys__browser__tools__*` tools (navigate, evaluate, click, fill, upload, ...).
// Bun scripts never spawn a browser and never talk to a terminal browser. Instead each browser
// source is a pure pair:
//
//   plan(sourceCfg)            -> the URLs the agent should visit, each with the extraction JS
//   parse(sourceCfg, capture)  -> RawJob[] from the JSON the agent collected
//
// The agent collects a capture file (usually under `.state/captured/<source>.json`):
//   { "source": "naukri", "pages": [{ "url": "...", "title": "...", "blocked": null, "cards": [...] }] }
// and hands it to `bun src/cli.ts ingest --source <id> --file <path>`.

import type { RawJob } from "./types";

export interface BrowserStep {
	/** Page to open in the Browser widget. */
	url: string;
	/** CSS selector to wait for before extracting (optional; page readyState otherwise). */
	wait_for?: string;
	/** How long the agent should wait at most for the page/cards (ms). */
	wait_ms?: number;
	/** JS expression that returns the page's cards as a JSON-serializable array (or a JSON string). */
	extract_js: string;
	/** Free-form fields a connector needs to map a captured page back to its query/page. */
	meta?: Record<string, unknown>;
}

export interface CapturedPage {
	url?: string;
	title?: string;
	/** Non-null when the page showed a captcha/bot check/login wall; the connector stops on it. */
	blocked?: string | null;
	cards?: unknown[];
	meta?: Record<string, unknown>;
}

export interface BrowserCapture {
	source?: string;
	captured_at?: string;
	pages: CapturedPage[];
}

export interface BrowserConnector {
	/** The pages to visit for this source (in order). */
	plan(source: any): BrowserStep[];
	/** Turn the captured pages into normalized RawJobs. */
	parse(source: any, capture: BrowserCapture): RawJob[];
}

/** Accept either { pages: [...] } or a bare array of captured pages. */
export function normalizeCapture(input: unknown): BrowserCapture {
	if (Array.isArray(input)) return { pages: input as CapturedPage[] };
	if (input && typeof input === "object") {
		const obj = input as Record<string, unknown>;
		if (Array.isArray(obj.pages)) {
			return {
				source: typeof obj.source === "string" ? obj.source : undefined,
				captured_at: typeof obj.captured_at === "string" ? obj.captured_at : undefined,
				pages: obj.pages as CapturedPage[],
			};
		}
	}
	throw new Error("Capture file must be a JSON array of pages or an object with a \"pages\" array.");
}

/** Unwrap the JSON string/array a connector's extract_js produced. */
export function pageCards(page: CapturedPage): any[] {
	const cards = page.cards;
	if (Array.isArray(cards)) return cards;
	if (typeof cards === "string") {
		try {
			const parsed = JSON.parse(cards);
			if (Array.isArray(parsed)) return parsed;
		} catch {
			// fall through
		}
	}
	return [];
}

/** Blocked-page labels shared by the browser sources. The agent fills `page.blocked` with one of these. */
export const BLOCKED_RE = /captcha|are you a robot|verify you are human|access denied|attention required|just a moment|cloudflare|bot check/i;
export const LOGIN_WALL_RE = /\/login|\/nlogin|\/signin|sign in to continue|login to continue|authwall/i;

/** Reason a page should stop the source, or null when it looks usable. */
export function detectBlocked(title: string, url: string, bodySnippet = ""): string | null {
	const hay = `${title} ${url} ${bodySnippet}`.toLowerCase();
	if (BLOCKED_RE.test(hay)) return "captcha / bot check";
	if (LOGIN_WALL_RE.test(`${url}`.toLowerCase())) return "login wall";
	return null;
}

/** Throw a clear error if any captured page was marked blocked (captcha / bot check / login wall). */
export function throwIfBlocked(sourceName: string, page: CapturedPage, fallbackUrl?: string): void {
	const reason = (page.blocked ?? "").trim();
	if (!reason) return;
	const where = page.url || fallbackUrl || "";
	throw new Error(`${sourceName} stopped: ${reason} detected${where ? ` (${where})` : ""}`);
}
