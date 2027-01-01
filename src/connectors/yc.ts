import {
	browserPageInfo,
	ensureBrowserPane,
	evalJson,
	markBrowserDone,
	navigateTab,
	waitForSelector,
} from "../lib/browser";
import { sleep } from "../lib/http";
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

/** Y Combinator — Work at a Startup job listings via the right-side terminal-browser pane. */
export async function scrapeYc(source: any): Promise<RawJob[]> {
	const urls: string[] = source.urls ?? ["https://www.workatastartup.com/jobs"];
	const waitMs = Number(source.wait_ms ?? 2500);
	const session = await ensureBrowserPane("https://www.workatastartup.com/jobs");
	let tabId = session.tabId;
	const out: RawJob[] = [];
	const seen = new Set<string>();

	try {
		for (const url of urls) {
			try {
				tabId = await navigateTab(session.browserKey, tabId, url);
			} catch (err) {
				console.error(`  [yc] navigation failed for ${url}: ${err instanceof Error ? err.message : String(err)}`);
				continue;
			}
			await waitForSelector(session.browserKey, tabId, 'a[href^="/jobs/"]', waitMs);
			const info = browserPageInfo(session.browserKey, tabId);
			if (/captcha|just a moment|access denied|cloudflare/i.test(`${info.title} ${info.body}`)) {
				throw new Error(`Y Combinator stopped: bot check detected (${info.url || url})`);
			}
			const cards = evalJson<any[]>(session.browserKey, tabId, EXTRACT_JS);
			if (!Array.isArray(cards) || !cards.length) continue;
			for (const card of cards) {
				const mapped = mapYcCard(card);
				if (mapped && !seen.has(mapped.source_url ?? "")) {
					seen.add(mapped.source_url ?? "");
					out.push(mapped);
				}
			}
			await sleep(1200);
		}
	} finally {
		markBrowserDone(session.browserKey);
	}
	return out;
}
