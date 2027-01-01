import {
	type BrowserCapture,
	type BrowserConnector,
	type BrowserStep,
	pageCards,
	throwIfBlocked,
} from "../lib/browser";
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

function mapLinkedinCard(card: any): RawJob | null {
	const title = clean(card.title);
	if (!title) return null;
	const isInternship = /\b(intern|internship|trainee|apprentice)\b/i.test(title);
	return {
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
	};
}

/**
 * LinkedIn Jobs — browser connector. Disabled by default in config/sources.json because LinkedIn
 * shows an auth wall for guests: log in manually once in the Pi Roam Browser panel (sign-ins
 * persist per project), then enable it.
 */
export const linkedinBrowser: BrowserConnector = {
	plan(source): BrowserStep[] {
		const queries: string[] = source.queries ?? ["software engineer intern"];
		const location: string = source.location ?? "Bengaluru, Karnataka, India";
		const maxPages = Number(source.max_pages ?? 1);
		const waitMs = Number(source.wait_ms ?? 3500);
		const steps: BrowserStep[] = [];
		for (const query of queries) {
			for (let page = 1; page <= maxPages; page++) {
				const url =
					`https://www.linkedin.com/jobs/search?keywords=${encodeURIComponent(query)}&location=${encodeURIComponent(location)}` +
					(page > 1 ? `&start=${(page - 1) * 25}` : "");
				steps.push({
					url,
					wait_for: "li.jobs-search-results__list-item, li.scaffold-layout__list-item, div.base-card",
					wait_ms: waitMs,
					extract_js: EXTRACT_JS,
					meta: { query, page },
				});
			}
		}
		return steps;
	},
	parse(_source, capture: BrowserCapture): RawJob[] {
		const out: RawJob[] = [];
		for (const page of capture.pages) {
			throwIfBlocked("LinkedIn", page);
			for (const card of pageCards(page)) {
				const mapped = mapLinkedinCard(card);
				if (mapped) out.push(mapped);
			}
		}
		return out;
	},
};

export const EXTRACT_LINKEDIN_JS = EXTRACT_JS;
