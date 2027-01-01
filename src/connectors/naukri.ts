import {
	ensureBrowserPane,
	evalJson,
	markBrowserDone,
	navigateTab,
	type BrowserSession,
} from "../lib/browser";
import { sleep } from "../lib/http";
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

function isBlockedPage(title: string, url: string, bodySnippet: string): string | null {
	const hay = `${title} ${url} ${bodySnippet}`.toLowerCase();
	if (/captcha|are you a robot|verify you are human|access denied|attention required/.test(hay)) return "captcha";
	if (/\/login|\/nlogin|sign in to continue|login to continue/.test(hay)) return "login wall";
	return null;
}

async function waitForCards(session: BrowserSession, timeoutMs: number): Promise<number> {
	const deadline = Date.now() + timeoutMs;
	let count = 0;
	while (Date.now() < deadline) {
		try {
			count = Number(
				evalJson<number>(session.browserKey, session.tabId, "document.querySelectorAll('.srp-jobtuple-wrapper').length"),
			);
			if (count > 0) return count;
		} catch {
			// page might be mid-navigation
		}
		await sleep(700);
	}
	return count;
}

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
 * Naukri search pages, driven through the right-side terminal-browser pane.
 * Naukri's internal JSON API requires recaptcha (406), so we use the rendered DOM.
 * Stops immediately on a captcha or login wall; never tries to bypass.
 */
export async function scrapeNaukri(source: any): Promise<RawJob[]> {
	const queries: string[] = source.queries ?? [];
	const maxPages = Number(source.max_pages ?? 2);
	const waitMs = Number(source.wait_ms ?? 2000);
	const session = await ensureBrowserPane("https://www.naukri.com/");
	let tabId = session.tabId;
	const out: RawJob[] = [];

	try {
		for (const query of queries) {
			const slug = `${slugify(query)}-jobs`;
			for (let page = 1; page <= maxPages; page++) {
				const url =
					page === 1
						? `https://www.naukri.com/${slug}?k=${encodeURIComponent(query)}`
						: `https://www.naukri.com/${slug}-${page}?k=${encodeURIComponent(query)}`;
				try {
					tabId = await navigateTab(session.browserKey, tabId, url);
				} catch (err) {
					console.error(`  [naukri] navigation failed for "${query}" page ${page}: ${err instanceof Error ? err.message : String(err)}`);
					break;
				}
				const count = await waitForCards({ ...session, tabId }, waitMs);
				const info = evalJson<any>(
					session.browserKey,
					tabId,
					"JSON.stringify({title:document.title,url:location.href,body:(document.body.innerText||'').slice(0,500)})",
				);
				const blocked = isBlockedPage(String(info?.title ?? ""), String(info?.url ?? ""), String(info?.body ?? ""));
				if (blocked) throw new Error(`Naukri stopped: ${blocked} detected on ${info?.url ?? url}`);
				if (!count) break;

				const cards = evalJson<any[]>(session.browserKey, tabId, EXTRACT_JS);
				if (!Array.isArray(cards) || !cards.length) break;
				for (const card of cards) {
					const mapped = mapCard(card);
					if (mapped) out.push(mapped);
				}
				if (page < maxPages) await sleep(1200);
			}
		}
	} finally {
		markBrowserDone(session.browserKey);
	}
	return out;
}
