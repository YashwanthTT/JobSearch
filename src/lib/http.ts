export const USER_AGENT =
	"Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface FetchOptions {
	timeoutMs?: number;
	retries?: number;
	headers?: Record<string, string>;
	accept?: string;
}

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
			if (res.status === 429 || res.status === 503) {
				if (attempt < retries) {
					await sleep(1500 * (attempt + 1));
					continue;
				}
			}
			if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText} for ${url}`);
			return await res.text();
		} catch (err) {
			lastError = err;
			if (attempt < retries) await sleep(500 * (attempt + 1));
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
