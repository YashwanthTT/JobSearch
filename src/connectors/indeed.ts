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

/** Indeed India search pages, rendered in the Pi Roam Browser widget (DOM extraction). */
export const indeedBrowser: BrowserConnector = {
	plan(source): BrowserStep[] {
		const queries: string[] = source.queries ?? [];
		const location: string = source.location ?? "Bengaluru, Karnataka";
		const maxPages = Number(source.max_pages ?? 2);
		const waitMs = Number(source.wait_ms ?? 2500);
		const steps: BrowserStep[] = [];
		for (const query of queries) {
			for (let page = 1; page <= maxPages; page++) {
				const start = (page - 1) * 10;
				const url =
					`https://in.indeed.com/jobs?q=${encodeURIComponent(query)}&l=${encodeURIComponent(location)}` +
					(page > 1 ? `&start=${start}` : "");
				steps.push({
					url,
					wait_for: "div.job_seen_beacon",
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
			throwIfBlocked("Indeed", page);
			for (const card of pageCards(page)) {
				const mapped = mapIndeedCard(card);
				if (mapped) out.push(mapped);
			}
		}
		return out;
	},
};

export const EXTRACT_INDEED_JS = EXTRACT_JS;
