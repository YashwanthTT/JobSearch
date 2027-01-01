export const USER_AGENT =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface FetchOptions {
	timeoutMs?: number;
	retries?: number;
	headers?: Record<string, string>;
	accept?: string;
}

const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);

function retryAfterMs(res: Response): number | null {
	const raw = res.headers.get("retry-after");
	if (!raw) return null;
	const seconds = Number(raw);
	if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 10_000);
	const date = Date.parse(raw);
	if (!Number.isNaN(date)) return Math.min(Math.max(0, date - Date.now()), 10_000);
	return null;
}

/** HTTP GET with smart retries: retries only network errors / timeouts / 408 / 429 / 5xx, never 4xx. */
export async function fetchText(url: string, opts: FetchOptions = {}): Promise<string> {
	const { timeoutMs = 30_000, retries = 2, headers = {}, accept = "text/html,application/json,*/*" } = opts;
	let lastError: unknown;
	for (let attempt = 0; attempt <= retries; attempt++) {
		try {
			const res = await fetch(url, {
				headers: { "User-Agent": USER_AGENT, Accept: accept, ...headers },
				redirect: "follow",
				signal: AbortSignal.timeout(timeoutMs),
			});
			if (!res.ok) {
				const err = new Error(`HTTP ${res.status} ${res.statusText} for ${url}`);
				if (RETRYABLE_STATUS.has(res.status) && attempt < retries) {
					const wait = retryAfterMs(res) ?? 600 * 2 ** attempt + Math.random() * 250;
					lastError = err;
					await sleep(wait);
					continue;
				}
				throw err;
			}
			return await res.text();
		} catch (err) {
			lastError = err;
			// Do not retry deterministic 4xx responses (404/403/401/etc).
			if (err instanceof Error && /^HTTP 4\d\d/.test(err.message) && !/^HTTP 408|^HTTP 429/.test(err.message)) {
				throw err;
			}
			if (attempt < retries) await sleep(400 * 2 ** attempt + Math.random() * 200);
		}
	}
	throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function fetchJson<T = any>(url: string, opts: FetchOptions = {}): Promise<T> {
	const text = await fetchText(url, { ...opts, accept: "application/json, */*" });
	try {
		return JSON.parse(text) as T;
	} catch {
		throw new Error(`Invalid JSON from ${url}: ${text.slice(0, 160)}`);
	}
}
