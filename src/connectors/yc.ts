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
JSON.stringify(Array.from(document.querySelectorAll('a[href]'))
  .filter(a => /^\\/jobs\\/\\d+$/.test(a.getAttribute('href') || ''))
  .map(a => {
    const ps = Array.from(a.querySelectorAll('p')).map(p => (p.innerText || '').replace(/\\s+/g, ' ').trim());
    const h = a.querySelector('h3');
    return {
      href: a.getAttribute('href') || '',
      company: ps[0] || '',
      tagline: ps[1] || '',
      title: h ? (h.innerText || '').replace(/\\s+/g, ' ').trim() : '',
      meta: ps.slice(2).join(' | '),
      cardText: (a.innerText || '').replace(/\\s+/g, ' ').trim().slice(0, 500)
    };
  }))
`;

function mapYcCard(card: any): RawJob | null {
	const title = clean(card.title);
	if (!title) return null;
	const href = clean(card.href);
	if (!href) return null;
	const meta = clean(card.meta);
	const tokens = meta
		.split(/[·•|]/)
		.map((t) => t.trim())
		.filter(Boolean);
	const type = tokens[0] ?? "";
	const rest = tokens.slice(1);
	const salaryTokens: string[] = [];
	const locationTokens: string[] = [];
	for (const t of rest) {
		if (/\$|₹|€|£|\b(monthly|month|year|annum|lpa|salary)\b/i.test(t)) salaryTokens.push(t);
		else locationTokens.push(t);
	}
	const location = uniqueStrings(locationTokens).join(", ");
	const compensation = salaryTokens.join(" ");
	const isInternship = /\bintern/i.test(`${type} ${title}`);
	const metaLower = `${meta} ${location}`.toLowerCase();
	const workMode = /\bremote\b/.test(metaLower) ? "Remote" : /\bhybrid\b/.test(metaLower) ? "Hybrid" : /\bon-?site\b/.test(metaLower) ? "On-site" : null;
	const url = `https://www.workatastartup.com${href}`;
	const description = [meta, clean(card.tagline)].filter(Boolean).join("\n");
	return {
		source: "yc",
		source_id: href.replace(/^\/jobs\//, ""),
		source_url: url,
		apply_url: url,
		company: clean(card.company) || null,
		title,
		category: isInternship ? "internship" : "job",
		employment_type: type || (isInternship ? "Internship" : null),
		location: location || null,
		work_mode: workMode,
		skills: [],
		compensation: compensation || null,
		posted_date: null,
		description,
		raw: card,
	};
}

/** Y Combinator — Work at a Startup job listings, rendered in the Pi Roam Browser widget. */
export const ycBrowser: BrowserConnector = {
	plan(source): BrowserStep[] {
		const urls: string[] = source.urls ?? ["https://www.workatastartup.com/jobs"];
		const waitMs = Number(source.wait_ms ?? 2500);
		return urls.map((url) => ({
			url,
			wait_for: 'a[href^="/jobs/"]',
			wait_ms: waitMs,
			extract_js: EXTRACT_JS,
		}));
	},
	parse(_source, capture: BrowserCapture): RawJob[] {
		const out: RawJob[] = [];
		const seen = new Set<string>();
		for (const page of capture.pages) {
			throwIfBlocked("Y Combinator", page);
			for (const card of pageCards(page)) {
				const mapped = mapYcCard(card);
				if (mapped && !seen.has(mapped.source_url ?? "")) {
					seen.add(mapped.source_url ?? "");
					out.push(mapped);
				}
			}
		}
		return out;
	},
};

export const EXTRACT_YC_JS = EXTRACT_JS;
