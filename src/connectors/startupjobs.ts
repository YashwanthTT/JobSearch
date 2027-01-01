import {
	browserPageInfo,
	acquireScrapeTab,
	evalJson,
	markBrowserDone,
	navigateTab,
	waitForSelector,
} from "../lib/browser";
import { sleep } from "../lib/http";
import { clean } from "../lib/text";
import type { RawJob } from "../lib/types";

const EXTRACT_JS = `
JSON.stringify(Array.from(document.querySelectorAll('[data-post-id]')).map(card => {
  const tex = (el) => el ? (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim() : '';
  const titleEl = card.querySelector('[data-post-template-target="title"]');
  const compEl = card.querySelector('[data-post-template-target="companyName"]');
  const locEl = card.querySelector('[data-post-template-target="location"]');
  const links = Array.from(card.querySelectorAll('a[href]')).map(a => a.getAttribute('href') || '');
  const jobLink = links.find(h => /^\\/[a-z0-9-]+-\\d+$/.test(h)) || '';
  return {
    id: card.getAttribute('data-post-id') || '',
    title: tex(titleEl),
    company: tex(compEl),
    location: tex(locEl),
    url: jobLink,
    text: tex(card).slice(0, 600)
  };
}))
`;

function postedFromText(text: string): string | null {
	const m = text.match(/\b(Today|Yesterday|\d+\s+(?:minute|hour|day|week|month)s?\s+ago|A week ago|Just now)\b/i);
	return m ? m[1] : null;
}

/** startup.jobs — internship listings (browser DOM extraction, right-side terminal-browser pane). */
export async function scrapeStartupJobs(source: any): Promise<RawJob[]> {
	const baseUrl: string = source.url ?? "https://startup.jobs/internships";
	const maxPages = Number(source.max_pages ?? 3);
	const waitMs = Number(source.wait_ms ?? 2500);
	const session = await acquireScrapeTab("startupjobs", "about:blank");
	let tabId = session.tabId;
	const out: RawJob[] = [];
	const seen = new Set<string>();

	try {
		for (let page = 1; page <= maxPages; page++) {
			const url =
				page === 1 ? baseUrl : `https://startup.jobs/internships?c=internship&page=${page}`;
			try {
				tabId = await navigateTab(session.browserKey, tabId, url);
			} catch (err) {
				console.error(`  [startupjobs] navigation failed page ${page}: ${err instanceof Error ? err.message : String(err)}`);
				break;
			}
			const count = await waitForSelector(session.browserKey, tabId, "[data-post-id]", waitMs);
			const info = browserPageInfo(session.browserKey, tabId);
			if (/captcha|just a moment|access denied|cloudflare/i.test(`${info.title} ${info.body}`)) {
				throw new Error(`startup.jobs stopped: bot check detected (${info.url || url})`);
			}
			if (!count) break;
			const cards = evalJson<any[]>(session.browserKey, tabId, EXTRACT_JS);
			if (!Array.isArray(cards) || !cards.length) break;
			let fresh = 0;
			for (const card of cards) {
				const title = clean(card.title);
				const urlPath = clean(card.url);
				if (!title || !urlPath || seen.has(urlPath)) continue;
				seen.add(urlPath);
				fresh++;
				const location = clean(card.location);
				const text = clean(card.text);
				const isRemote = /remote|work from home|wfh/i.test(`${location} ${text}`);
				out.push({
					source: "startupjobs",
					source_id: clean(card.id) || null,
					source_url: `https://startup.jobs${urlPath}`,
					apply_url: `https://startup.jobs${urlPath}`,
					company: clean(card.company) || null,
					title,
					category: "internship",
					employment_type: "Internship",
					location: location || null,
					work_mode: isRemote ? "Remote" : null,
					skills: [],
					compensation: null,
					posted_date: postedFromText(text),
					description: text,
					raw: card,
				});
			}
			if (!fresh) break;
			if (page < maxPages) await sleep(500);
		}
	} finally {
		markBrowserDone(session.browserKey);
	}
	return out;
}
