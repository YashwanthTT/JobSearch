import {
	browserPageInfo,
	ensureBrowserPane,
	evalJson,
	markBrowserDone,
	navigateTab,
	waitForSelector,
	type BrowserSession,
} from "../lib/browser";
import { sleep } from "../lib/http";
import { clean, uniqueStrings } from "../lib/text";
import type { RawJob } from "../lib/types";

const EXTRACT_JS = `
JSON.stringify(Array.from(document.querySelectorAll('div.job_seen_beacon')).map(card => {
  const txt = (sel) => {
    const el = card.querySelector(sel);
    return el ? (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim() : '';
  };
  const a = card.querySelector('a.jcs-JobTitle, h2 a, .jobTitle a');
  const jk = a ? (a.getAttribute('data-jk') || (a.id || '').replace(/^job_/, '')) : '';
  return {
    jk: jk || '',
    title: a ? ((a.getAttribute('title') || a.textContent || '').replace(/\\s+/g, ' ').trim()) : '',
    url: a ? a.href : '',
    company: txt('[data-testid="company-name"]') || txt('.companyName'),
    location: txt('[data-testid="text-location"]') || txt('.companyLocation'),
    salary: txt('[data-testid="attribute_snippet_testid"]') || txt('.salary-snippet-container'),
    snippet: (card.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 700)
  };
}))
`;

function blockedReason(title: string, url: string, body: string): string | null {
	const hay = `${title} ${url} ${body}`.toLowerCase();
	if (/captcha|are you a robot|verify you are human|access denied|attention required|just a moment|cloudflare/.test(hay)) return "captcha / bot check";
	if (/\/login|\/signin|sign in to continue/.test(hay)) return "login wall";
	return null;
}

function mapIndeedCard(card: any): RawJob | null {
	const title = clean(card.title);
	if (!title) return null;
	const jk = clean(card.jk);
	const url = jk ? `https://in.indeed.com/viewjob?jk=${jk}` : clean(card.url);
	const location = clean(card.location);
	const company = clean(card.company);
	const isInternship = /\b(intern|internship|trainee|apprentice)\b/i.test(title);
	const descriptionParts = [clean(card.snippet), clean(card.salary) ? `Salary: ${clean(card.salary)}` : ""].filter(Boolean);
	return {
		source: "indeed",
		source_id: jk || null,
		source_url: url || null,
		apply_url: url || null,
		company: company || null,
		title,
		category: isInternship ? "internship" : "job",
		employment_type: isInternship ? "Internship" : null,
		location: location || null,
		work_mode: /remote|work from home|wfh/i.test(location) ? "Remote" : null,
		skills: [],
		compensation: clean(card.salary) || null,
		posted_date: null,
		description: descriptionParts.join("\n"),
		raw: card,
	};
}

/** Indeed India search pages via the right-side terminal-browser pane (DOM extraction). */
export async function scrapeIndeed(source: any): Promise<RawJob[]> {
	const queries: string[] = source.queries ?? [];
	const location: string = source.location ?? "Bengaluru, Karnataka";
	const maxPages = Number(source.max_pages ?? 2);
	const waitMs = Number(source.wait_ms ?? 2500);
	const session = await ensureBrowserPane("https://in.indeed.com/");
	let tabId = session.tabId;
	const out: RawJob[] = [];

	try {
		for (const query of queries) {
			for (let page = 1; page <= maxPages; page++) {
				const start = (page - 1) * 10;
				const url =
					`https://in.indeed.com/jobs?q=${encodeURIComponent(query)}&l=${encodeURIComponent(location)}` +
					(page > 1 ? `&start=${start}` : "");
				try {
					tabId = await navigateTab(session.browserKey, tabId, url);
				} catch (err) {
					console.error(`  [indeed] navigation failed for "${query}" page ${page}: ${err instanceof Error ? err.message : String(err)}`);
					break;
				}
				const count = await waitForSelector(session.browserKey, tabId, "div.job_seen_beacon", waitMs);
				const info = browserPageInfo(session.browserKey, tabId);
				const blocked = blockedReason(info.title, info.url, info.body);
				if (blocked) throw new Error(`Indeed stopped: ${blocked} detected (${info.url || url})`);
				if (!count) break;

				const cards = evalJson<any[]>(session.browserKey, tabId, EXTRACT_JS);
				if (!Array.isArray(cards) || !cards.length) break;
				for (const card of cards) {
					const mapped = mapIndeedCard(card);
					if (mapped) out.push(mapped);
				}
				if (page < maxPages) await sleep(1200);
			}
		}
	} finally {
		markBrowserDone(session.browserKey);
	}
	return out;
}
