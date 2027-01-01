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

function mapStartupJobCard(card: any, seen: Set<string>): RawJob | null {
	const title = clean(card.title);
	const urlPath = clean(card.url);
	if (!title || !urlPath || seen.has(urlPath)) return null;
	seen.add(urlPath);
	const location = clean(card.location);
	const text = clean(card.text);
	const isRemote = /remote|work from home|wfh/i.test(`${location} ${text}`);
	return {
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
	};
}

/** startup.jobs — internship listings (DOM extraction, Pi Roam Browser widget). */
export const startupjobsBrowser: BrowserConnector = {
	plan(source): BrowserStep[] {
		const baseUrl: string = source.url ?? "https://startup.jobs/internships";
		const maxPages = Number(source.max_pages ?? 3);
		const waitMs = Number(source.wait_ms ?? 2500);
		const steps: BrowserStep[] = [];
		for (let page = 1; page <= maxPages; page++) {
			const url = page === 1 ? baseUrl : `https://startup.jobs/internships?c=internship&page=${page}`;
			steps.push({
				url,
				wait_for: "[data-post-id]",
				wait_ms: waitMs,
				extract_js: EXTRACT_JS,
				meta: { page },
			});
		}
		return steps;
	},
	parse(_source, capture: BrowserCapture): RawJob[] {
		const out: RawJob[] = [];
		const seen = new Set<string>();
		for (const page of capture.pages) {
			throwIfBlocked("startup.jobs", page);
			for (const card of pageCards(page)) {
				const mapped = mapStartupJobCard(card, seen);
				if (mapped) out.push(mapped);
			}
		}
		return out;
	},
};

export const EXTRACT_STARTUPJOBS_JS = EXTRACT_JS;
