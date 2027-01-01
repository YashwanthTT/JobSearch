import {
	browserPageInfo,
	ensureBrowserPane,
	evalJson,
	markBrowserDone,
	navigateTab,
	waitForSelector,
} from "../lib/browser";
import { sleep } from "../lib/http";
import { clean } from "../lib/text";
import type { RawJob } from "../lib/types";

const EXTRACT_JS = `
JSON.stringify(Array.from(document.querySelectorAll('.cardContainer')).map(card => {
  const tex = (el) => el ? (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim() : '';
  const details = Array.from(card.querySelectorAll('.details')).map(tex).filter(Boolean);
  const locEl = card.querySelector('.details.location');
  const loc = tex(locEl);
  const exp = details.find((d) => d !== loc) || '';
  const ext = Array.from(card.querySelectorAll('a'))
    .map(a => a.href)
    .find(h => /^https?:/i.test(h) && !/foundit\\.in/i.test(h)) || '';
  return {
    id: card.id || '',
    title: tex(card.querySelector('.jobTitle, #jobCardTitle')),
    company: tex(card.querySelector('.companyName')),
    location: loc,
    experience: exp,
    posted: tex(card.querySelector('.timeText')),
    url: ext,
    text: tex(card).slice(0, 600)
  };
}))
`;

function blockedReason(title: string, url: string, body: string): string | null {
	const hay = `${title} ${url} ${body}`.toLowerCase();
	if (/captcha|are you a robot|verify you are human|access denied|just a moment|cloudflare/.test(hay)) return "captcha / bot check";
	if (/\/login|\/signin|sign in to continue/.test(hay) && !/srp\/results/.test(url)) return "login wall";
	return null;
}

function mapCard(card: any, query: string, location: string): RawJob | null {
	const title = clean(card.title);
	if (!title) return null;
	const company = clean(card.company);
	const loc = clean(card.location);
	const exp = clean(card.experience);
	const posted = clean(card.posted);
	const isInternship = /\b(intern|internship|trainee|apprentice)\b/i.test(title);
	const applyUrl = clean(card.url) || `https://www.foundit.in/srp/results?query=${encodeURIComponent(query)}&locations=${encodeURIComponent(location)}`;
	const descriptionParts = [
		clean(card.text),
		exp ? `Experience: ${exp}` : "",
		posted ? `Posted: ${posted}` : "",
	].filter(Boolean);
	return {
		source: "foundit",
		source_id: clean(card.id) || null,
		source_url: applyUrl,
		apply_url: applyUrl,
		company: company || null,
		title,
		category: isInternship ? "internship" : "job",
		employment_type: isInternship ? "Internship" : null,
		experience_level: exp || null,
		location: loc || null,
		work_mode: /remote|work from home|wfh/i.test(loc) ? "Remote" : null,
		skills: [],
		compensation: null,
		posted_date: posted || null,
		description: descriptionParts.join("\n"),
		raw: card,
	};
}

/** Foundit India (ex-Monster) search results via the right-side terminal-browser pane (DOM extraction). */
export async function scrapeFoundit(source: any): Promise<RawJob[]> {
	const queries: string[] = source.queries ?? [];
	const location: string = source.location ?? "Bengaluru";
	const maxPages = Number(source.max_pages ?? 1);
	const waitMs = Number(source.wait_ms ?? 2500);
	const session = await ensureBrowserPane("https://www.foundit.in/");
	let tabId = session.tabId;
	const out: RawJob[] = [];

	try {
		for (const query of queries) {
			for (let page = 1; page <= maxPages; page++) {
				const url =
					`https://www.foundit.in/srp/results?query=${encodeURIComponent(query)}&locations=${encodeURIComponent(location)}` +
					(page > 1 ? `&start=${(page - 1) * 12}` : "");
				try {
					tabId = await navigateTab(session.browserKey, tabId, url);
				} catch (err) {
					console.error(`  [foundit] navigation failed for "${query}" page ${page}: ${err instanceof Error ? err.message : String(err)}`);
					break;
				}
				const count = await waitForSelector(session.browserKey, tabId, ".cardContainer", waitMs);
				const info = browserPageInfo(session.browserKey, tabId);
				const blocked = blockedReason(info.title, info.url, info.body);
				if (blocked) throw new Error(`Foundit stopped: ${blocked} detected (${info.url || url})`);
				if (!count) break;

				const cards = evalJson<any[]>(session.browserKey, tabId, EXTRACT_JS);
				if (!Array.isArray(cards) || !cards.length) break;
				for (const card of cards) {
					const mapped = mapCard(card, query, location);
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
