import {
	type BrowserCapture,
	type BrowserConnector,
	type BrowserStep,
	pageCards,
	throwIfBlocked,
} from "../lib/browser";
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

function mapInstahyreCard(card: any, seen: Set<string>): RawJob | null {
	const title = clean(card.title);
	const jobUrl = clean(card.url);
	if (!title || !jobUrl || seen.has(jobUrl)) return null;
	seen.add(jobUrl);
	const location = clean(card.locations);
	const keywords = Array.isArray(card.keywords) ? uniqueStrings(card.keywords) : [];
	const isInternship = /\bintern/i.test(title);
	const isRemote = /remote|work from home|wfh|anywhere/i.test(location);
	return {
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
	};
}

/** Instahyre — startup jobs (structured data from the page's Angular scope, Pi Roam Browser widget). */
export const instahyreBrowser: BrowserConnector = {
	plan(source): BrowserStep[] {
		const baseUrl: string = source.url ?? "https://www.instahyre.com/search-jobs/";
		const maxPages = Number(source.max_pages ?? 2);
		const waitMs = Number(source.wait_ms ?? 3000);
		const steps: BrowserStep[] = [];
		for (let page = 1; page <= maxPages; page++) {
			const url = page === 1 ? baseUrl : `https://www.instahyre.com/search-jobs/?page=${page}`;
			steps.push({
				url,
				wait_for: ".employer-block",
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
			throwIfBlocked("Instahyre", page);
			for (const card of pageCards(page)) {
				const mapped = mapInstahyreCard(card, seen);
				if (mapped) out.push(mapped);
			}
		}
		return out;
	},
};

export const EXTRACT_INSTAHTRE_JS = EXTRACT_JS;
