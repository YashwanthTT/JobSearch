import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { BROWSER_STATE_PATH, STATE_DIR } from "./paths";
import { sleep } from "./http";

export interface BrowserTab {
	id: number;
	url: string;
	title: string;
	active?: boolean;
	targetId?: string;
}

export interface BrowserInfo {
	key: string;
	pid?: number;
	pane?: { tab?: string; pane?: string };
	inCurrentTab?: boolean;
	tabs: BrowserTab[];
}

interface LsOutput {
	self?: { tab?: string; pane?: string };
	browsers: BrowserInfo[];
}

interface BrowserState {
	block_id?: string;
	browser_key?: string;
	updated_at?: string;
}

function runSync(cmd: string[], cwd?: string): { ok: boolean; stdout: string; stderr: string } {
	const proc = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe", cwd });
	return {
		ok: proc.exitCode === 0,
		stdout: proc.stdout.toString(),
		stderr: proc.stderr.toString(),
	};
}

export function readBrowserState(): BrowserState {
	if (!existsSync(BROWSER_STATE_PATH)) return {};
	try {
		return JSON.parse(readFileSync(BROWSER_STATE_PATH, "utf8"));
	} catch {
		return {};
	}
}

function writeBrowserState(state: BrowserState): void {
	mkdirSync(STATE_DIR, { recursive: true });
	writeFileSync(BROWSER_STATE_PATH, JSON.stringify({ ...state, updated_at: new Date().toISOString() }, null, 2));
}

export function listBrowsers(): LsOutput {
	const proc = runSync(["terminal-browser", "ls", "--json"]);
	if (!proc.ok) return { browsers: [] };
	try {
		const parsed = JSON.parse(proc.stdout);
		return { self: parsed.self, browsers: parsed.browsers ?? [] };
	} catch {
		return { browsers: [] };
	}
}

function activeTab(browser: BrowserInfo): BrowserTab | null {
	if (!browser.tabs?.length) return null;
	return browser.tabs.find((t) => t.active) ?? browser.tabs[0];
}

/** Find the browser that lives in our dedicated right-side pane (or adopt an existing one in this tab). */
export function findSessionBrowser(): { browser: BrowserInfo; tab: BrowserTab } | null {
	const state = readBrowserState();
	const { self, browsers } = listBrowsers();

	if (state.block_id) {
		const match = browsers.find((b) => b.pane?.pane === state.block_id);
		if (match) {
			const tab = activeTab(match);
			if (tab) return { browser: match, tab };
		}
	}

	// Adopt a browser already open in this window (not our shell pane).
	const tabId = self?.tab;
	const paneId = self?.pane;
	if (tabId) {
		const candidate = browsers.find(
			(b) => b.pane?.tab === tabId && b.pane?.pane && b.pane.pane !== paneId && b.tabs?.length,
		);
		if (candidate) {
			writeBrowserState({ block_id: candidate.pane?.pane, browser_key: candidate.key });
			const tab = activeTab(candidate);
			if (tab) return { browser: candidate, tab };
		}
	}
	return null;
}

export interface BrowserSession {
	browserKey: string;
	tabId: number;
	tabUrl: string;
	blockId?: string;
	created: boolean;
}

export async function ensureBrowserPane(initialUrl = "about:blank"): Promise<BrowserSession> {
	const existing = findSessionBrowser();
	if (existing) {
		return {
			browserKey: existing.browser.key,
			tabId: existing.tab.id,
			tabUrl: existing.tab.url,
			blockId: existing.browser.pane?.pane,
			created: false,
		};
	}

	const session = process.env.REX_SESSION;
	const block = process.env.REX_BLOCK;
	if (!session || !block) {
		throw new Error("No browser pane found and REX_SESSION/REX_BLOCK are not set (not inside a Rex terminal).");
	}

	const proc = runSync([
		"rex",
		"split",
		"-s",
		session,
		"-b",
		block,
		"--split=right",
		"--ratio",
		"50",
		"--label",
		"browser",
		"--focus=false",
		"--json",
		"--",
		"terminal-browser",
		"open",
		initialUrl,
	]);
	if (!proc.ok) throw new Error(`Failed to open browser pane: ${proc.stderr || proc.stdout}`);
	let blockId: string | undefined;
	try {
		blockId = JSON.parse(proc.stdout).block_ids?.[0];
	} catch {
		// fall through to polling
	}
	if (blockId) writeBrowserState({ block_id: blockId });

	// Wait for the terminal-browser instance to register.
	for (let i = 0; i < 40; i++) {
		await sleep(500);
		const { browsers } = listBrowsers();
		const match = browsers.find((b) => (blockId ? b.pane?.pane === blockId : b.tabs?.length));
		if (match) {
			const tab = activeTab(match);
			if (tab) {
				writeBrowserState({ block_id: match.pane?.pane, browser_key: match.key });
				return {
					browserKey: match.key,
					tabId: tab.id,
					tabUrl: tab.url,
					blockId: match.pane?.pane,
					created: true,
				};
			}
		}
	}
	throw new Error("Browser pane was created but no terminal-browser instance appeared within 20s.");
}

export interface ActionOutput {
	ok: boolean;
	stdout: string;
	stderr: string;
}

export function browserAction(browserKey: string, tabId: number, args: string[]): ActionOutput {
	const proc = runSync(["terminal-browser", "action", "--browser", browserKey, "--tab", String(tabId), "--", ...args]);
	return { ok: proc.ok, stdout: proc.stdout.trim(), stderr: proc.stderr.trim() };
}

export function evalRaw(browserKey: string, tabId: number, js: string): string {
	const res = browserAction(browserKey, tabId, ["eval", js]);
	if (!res.ok) throw new Error(res.stderr || res.stdout || "eval failed");
	return res.stdout;
}

export function evalJson<T = any>(browserKey: string, tabId: number, js: string): T {
	const raw = evalRaw(browserKey, tabId, js);
	return parsePossiblyDoubleEncoded(raw) as T;
}

function parsePossiblyDoubleEncoded(raw: string): unknown {
	const trimmed = raw.trim();
	try {
		const first = JSON.parse(trimmed);
		if (typeof first === "string") {
			try {
				return JSON.parse(first);
			} catch {
				return first;
			}
		}
		return first;
	} catch {
		return trimmed;
	}
}

export function currentTabInfo(browserKey: string, tabId: number): { url: string; title: string } | null {
	const info = evalJson<{ url?: string; title?: string }>(
		browserKey,
		tabId,
		"JSON.stringify({url: location.href, title: document.title})",
	);
	if (info && typeof info === "object") return { url: String(info.url ?? ""), title: String(info.title ?? "") };
	return null;
}

/** Navigate the tab in-place; falls back to opening a new tab if goto is unsupported. */
export async function navigateTab(browserKey: string, tabId: number, url: string): Promise<number> {
	const goto = browserAction(browserKey, tabId, ["goto", url]);
	if (goto.ok) return tabId;
	const open = browserAction(browserKey, tabId, ["open", url]);
	if (!open.ok) throw new Error(`Navigation failed: ${goto.stderr || open.stderr || open.stdout}`);
	// `open` may create a new tab; find the active tab for this browser.
	await sleep(500);
	const { browsers } = listBrowsers();
	const browser = browsers.find((b) => b.key === browserKey);
	if (browser) {
		const tab = activeTab(browser);
		if (tab) return tab.id;
	}
	return tabId;
}

export async function waitForSelector(
	browserKey: string,
	tabId: number,
	selector: string,
	timeoutMs = 15_000,
): Promise<number> {
	const deadline = Date.now() + timeoutMs;
	let count = 0;
	while (Date.now() < deadline) {
		try {
			count = Number(
				evalJson<number>(
					browserKey,
					tabId,
					`JSON.stringify(document.querySelectorAll(${JSON.stringify(selector)}).length)`,
				),
			);
			if (count > 0) return count;
		} catch {
			// page may still be navigating
		}
		await sleep(700);
	}
	return count;
}

export interface PageSnapshotInfo {
	url: string;
	title: string;
	body: string;
}

export function browserPageInfo(browserKey: string, tabId: number): PageSnapshotInfo {
	try {
		const info = evalJson<any>(
			browserKey,
			tabId,
			"JSON.stringify({url:location.href,title:document.title,body:(document.body.innerText||'').slice(0,600)})",
		);
		if (info && typeof info === "object") {
			return { url: String(info.url ?? ""), title: String(info.title ?? ""), body: String(info.body ?? "") };
		}
	} catch {
		// ignore
	}
	return { url: "", title: "", body: "" };
}

export function markBrowserDone(browserKey: string): void {
	runSync(["terminal-browser", "action", "done"]);
}
