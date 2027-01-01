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

/** Foundit India (ex-Monster) search results, rendered in the Pi Roam Browser widget. */
export const founditBrowser: BrowserConnector = {
	plan(source): BrowserStep[] {
		const queries: string[] = source.queries ?? [];
		const location: string = source.location ?? "Bengaluru";
		const maxPages = Number(source.max_pages ?? 1);
		const waitMs = Number(source.wait_ms ?? 2500);
		const steps: BrowserStep[] = [];
		for (const query of queries) {
			for (let page = 1; page <= maxPages; page++) {
				const url =
					`https://www.foundit.in/srp/results?query=${encodeURIComponent(query)}&locations=${encodeURIComponent(location)}` +
					(page > 1 ? `&start=${(page - 1) * 12}` : "");
				steps.push({
					url,
					wait_for: ".cardContainer",
					wait_ms: waitMs,
					extract_js: EXTRACT_JS,
					meta: { query, page, location },
				});
			}
		}
		return steps;
	},
	parse(source, capture: BrowserCapture): RawJob[] {
		const out: RawJob[] = [];
		const fallbackLocation: string = source.location ?? "Bengaluru";
		for (const page of capture.pages) {
			throwIfBlocked("Foundit", page);
			const query = String(page.meta?.query ?? "");
			const location = String(page.meta?.location ?? fallbackLocation);
			for (const card of pageCards(page)) {
				const mapped = mapCard(card, query, location);
				if (mapped) out.push(mapped);
			}
		}
		return out;
	},
};

export const EXTRACT_FOUNDIT_JS = EXTRACT_JS;
