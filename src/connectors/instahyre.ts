import {
	browserPageInfo,
	acquireScrapeTab,
	evalJson,
	markBrowserDone,
	navigateTab,
	waitForSelector,
} from "../lib/browser";
import { sleep } from "../lib/http";
import { clean, uniqueStrings } from "../lib/text";
import type { RawJob } from "../lib/types";

const EXTRACT_JS = `
JSON.stringify(Array.from(document.querySelectorAll('.employer-block')).map(el => {
  try {
    const scope = window.angular && window.angular.element(el).scope();
    const opp = scope && scope.opp;
    if (!opp) return null;
    const emp = opp.employer || {};
    const job = opp.job || {};
    return {
      company: emp.company_name || '',
      tagline: emp.company_tagline || '',
      founded: emp.company_founded || null,
      employees: emp.employee_count || null,
      title: job.candidate_title || job.title || '',
      locations: job.locations || '',
      keywords: job.keywords || [],
      url: job.public_url || '',
      id: job.id != null ? String(job.id) : '',
      text: (el.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 500)
    };
  } catch (e) { return null; }
}).filter(Boolean))
`;

/** Instahyre — startup jobs (structured data from the page's Angular scope, right-side browser pane). */
export async function scrapeInstahyre(source: any): Promise<RawJob[]> {
	const baseUrl: string = source.url ?? "https://www.instahyre.com/search-jobs/";
	const maxPages = Number(source.max_pages ?? 2);
	const waitMs = Number(source.wait_ms ?? 3000);
	const session = await acquireScrapeTab("instahyre", "about:blank");
	let tabId = session.tabId;
	const out: RawJob[] = [];
	const seen = new Set<string>();

	try {
		for (let page = 1; page <= maxPages; page++) {
			const url = page === 1 ? baseUrl : `https://www.instahyre.com/search-jobs/?page=${page}`;
			try {
				tabId = await navigateTab(session.browserKey, tabId, url);
			} catch (err) {
				console.error(`  [instahyre] navigation failed page ${page}: ${err instanceof Error ? err.message : String(err)}`);
				break;
			}
			const count = await waitForSelector(session.browserKey, tabId, ".employer-block", waitMs);
			const info = browserPageInfo(session.browserKey, tabId);
			if (/captcha|just a moment|access denied|cloudflare/i.test(`${info.title} ${info.body}`)) {
				throw new Error(`Instahyre stopped: bot check detected (${info.url || url})`);
			}
			if (!count) break;
			const cards = evalJson<any[]>(session.browserKey, tabId, EXTRACT_JS);
			if (!Array.isArray(cards) || !cards.length) break;
			let fresh = 0;
			for (const card of cards) {
				const title = clean(card.title);
				const jobUrl = clean(card.url);
				if (!title || !jobUrl || seen.has(jobUrl)) continue;
				seen.add(jobUrl);
				fresh++;
				const location = clean(card.locations);
				const keywords = Array.isArray(card.keywords) ? uniqueStrings(card.keywords) : [];
				const isInternship = /\bintern/i.test(title);
				const isRemote = /remote|work from home|wfh|anywhere/i.test(location);
				out.push({
					source: "instahyre",
					source_id: clean(card.id) || null,
					source_url: jobUrl,
					apply_url: jobUrl,
					company: clean(card.company) || null,
					title,
					category: isInternship ? "internship" : "job",
					employment_type: isInternship ? "Internship" : null,
					location: location || null,
					work_mode: isRemote ? "Remote" : null,
					skills: keywords,
					compensation: null,
					description: [
						clean(card.tagline),
						keywords.length ? `Keywords: ${keywords.join(", ")}` : "",
						card.founded ? `Founded: ${card.founded}` : "",
					]
						.filter(Boolean)
						.join("\n"),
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
