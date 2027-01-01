import {
	type BrowserCapture,
	type BrowserConnector,
	type BrowserStep,
	pageCards,
	throwIfBlocked,
} from "../lib/browser";
import { clean, slugify, uniqueStrings } from "../lib/text";
import type { RawJob } from "../lib/types";

const EXTRACT_JS = `
JSON.stringify(Array.from(document.querySelectorAll('.srp-jobtuple-wrapper')).map(card => {
  const txt = (sel) => {
    const el = card.querySelector(sel);
    return el ? (el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim() : '';
  };
  const a = card.querySelector('a.title');
  const locWrap = card.querySelector('.loc-wrap');
  const locations = locWrap
    ? Array.from(locWrap.querySelectorAll('span, a')).map(e => (e.innerText || e.textContent || '').trim()).filter(Boolean)
    : [];
  return {
    jobId: card.getAttribute('data-job-id') || '',
    title: a ? (a.getAttribute('title') || a.textContent || '').trim() : '',
    url: a ? a.href : '',
    company: txt('.comp-name'),
    experience: txt('.exp-wrap'),
    salary: txt('.sal-wrap'),
    locationRaw: txt('.loc-wrap'),
    locations,
    posted: txt('.job-post-day'),
    tags: Array.from(card.querySelectorAll('.tag-li')).map(e => (e.textContent || '').trim()).filter(Boolean),
    snippet: (card.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 600)
  };
}))
`;

function mapCard(card: any): RawJob | null {
	const title = clean(card.title);
	if (!title) return null;
	let company = clean(card.company);
	try {
		company = decodeURIComponent(company);
	} catch {
		// keep as-is
	}
	const locations = uniqueStrings(card.locations ?? []);
	const location = locations.join(", ") || clean(card.locationRaw) || "";
	const isInternship = /\b(intern|internship|trainee|apprentice)\b/i.test(title) || /intern/i.test(String(card.url ?? ""));
	const exp = clean(card.experience);
	const expLooksLikeDuration = /duration|month|week|starts in|no fixed/i.test(exp);
	const descriptionParts = [
		clean(card.snippet),
		exp ? `${isInternship && expLooksLikeDuration ? "Duration" : "Experience"}: ${exp}` : "",
		card.tags?.length ? `Tags: ${card.tags.join(", ")}` : "",
	].filter(Boolean);
	return {
		source: "naukri",
		source_id: clean(card.jobId) || null,
		source_url: clean(card.url) || null,
		apply_url: clean(card.url) || null,
		company: company || null,
		title,
		category: isInternship ? "internship" : "job",
		employment_type: isInternship ? "Internship" : null,
		experience_level: exp && !expLooksLikeDuration ? exp : null,
		location: location || null,
		work_mode: /remote|work from home|wfh/i.test(location) ? "Remote" : null,
		skills: uniqueStrings(card.tags ?? []),
		compensation: clean(card.salary) || null,
		posted_date: clean(card.posted) || null,
		description: descriptionParts.join("\n"),
		raw: card,
	};
}

/**
 * Naukri search pages, rendered in the Pi Roam Browser widget (DOM extraction).
 * Naukri's internal JSON API requires recaptcha (406), so we read the rendered cards.
 */
export const naukriBrowser: BrowserConnector = {
	plan(source): BrowserStep[] {
		const queries: string[] = source.queries ?? [];
		const maxPages = Number(source.max_pages ?? 2);
		const waitMs = Number(source.wait_ms ?? 2000);
		const steps: BrowserStep[] = [];
		for (const query of queries) {
			const slug = `${slugify(query)}-jobs`;
			for (let page = 1; page <= maxPages; page++) {
				const url =
					page === 1
						? `https://www.naukri.com/${slug}?k=${encodeURIComponent(query)}`
						: `https://www.naukri.com/${slug}-${page}?k=${encodeURIComponent(query)}`;
				steps.push({
					url,
					wait_for: ".srp-jobtuple-wrapper",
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
			throwIfBlocked("Naukri", page);
			for (const card of pageCards(page)) {
				const mapped = mapCard(card);
				if (mapped) out.push(mapped);
			}
		}
		return out;
	},
};

export const EXTRACT_NAUKRI_JS = EXTRACT_JS;
