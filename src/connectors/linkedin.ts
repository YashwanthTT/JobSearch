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
JSON.stringify(Array.from(document.querySelectorAll('li.jobs-search-results__list-item, li.scaffold-layout__list-item, div.base-card')).map(li => {
  const tex = (el) => el ? (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim() : '';
  const a = li.querySelector('a.job-card-container__link, a.base-card__full-link, a[href*="/jobs/view/"]');
  const href = a ? a.href.split('?')[0] : '';
  return {
    title: tex(li.querySelector('.job-card-list__title, .base-search-card__title, strong')) || (a ? tex(a) : ''),
    company: tex(li.querySelector('.job-card-container__primary-description, .base-search-card__subtitle, .artdeco-entity-lockup__subtitle')),
    location: tex(li.querySelector('.job-card-container__metadata-item, .job-search-card__location, .artdeco-entity-lockup__caption')),
    url: href,
    snippet: tex(li).slice(0, 500)
  };
}))
`;

/**
 * LinkedIn Jobs — browser connector. Requires a logged-in session created with
 * `bun src/cli.ts login linkedin` (credentials from Jobs/.env). Disabled by default
 * in config/sources.json because LinkedIn shows an auth wall for guests.
 */
export async function scrapeLinkedin(source: any): Promise<RawJob[]> {
	const queries: string[] = source.queries ?? ["software engineer intern"];
	const location: string = source.location ?? "Bengaluru, Karnataka, India";
	const maxPages = Number(source.max_pages ?? 1);
	const waitMs = Number(source.wait_ms ?? 3500);
	const session = await ensureBrowserPane("https://www.linkedin.com/jobs/");
	let tabId = session.tabId;
	const out: RawJob[] = [];

	try {
		for (const query of queries) {
			for (let page = 1; page <= maxPages; page++) {
				const url =
					`https://www.linkedin.com/jobs/search?keywords=${encodeURIComponent(query)}&location=${encodeURIComponent(location)}` +
					(page > 1 ? `&start=${(page - 1) * 25}` : "");
				tabId = await navigateTab(session.browserKey, tabId, url);
				await sleep(1500);
				const info = browserPageInfo(session.browserKey, tabId);
				if (/authwall|\/login|\/signup|sign in/i.test(`${info.url} ${info.title}`)) {
					throw new Error(
						"LinkedIn login required: fill Jobs/.env and run `bun src/cli.ts login linkedin`, then retry (or keep linkedin disabled in config/sources.json).",
					);
				}
				const count = await waitForSelector(
					session.browserKey,
					tabId,
					"li.jobs-search-results__list-item, li.scaffold-layout__list-item, div.base-card",
					waitMs,
				);
				if (!count) break;
				const cards = evalJson<any[]>(session.browserKey, tabId, EXTRACT_JS);
				if (!Array.isArray(cards) || !cards.length) break;
				for (const card of cards) {
					const title = clean(card.title);
					if (!title) continue;
					const isInternship = /\b(intern|internship|trainee|apprentice)\b/i.test(title);
					out.push({
						source: "linkedin",
						source_id: clean(card.url).split("/").filter(Boolean).pop()?.split("?")[0] ?? null,
						source_url: clean(card.url) || null,
						apply_url: clean(card.url) || null,
						company: clean(card.company) || null,
						title,
						category: isInternship ? "internship" : "job",
						employment_type: isInternship ? "Internship" : null,
						location: clean(card.location) || null,
						work_mode: /remote/i.test(card.location ?? "") ? "Remote" : null,
						skills: [],
						description: clean(card.snippet),
						raw: card,
					});
				}
				if (page < maxPages) await sleep(1500);
			}
		}
	} finally {
		markBrowserDone(session.browserKey);
	}
	return out;
}
