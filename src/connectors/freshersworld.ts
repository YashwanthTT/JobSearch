import { fetchText, sleep } from "../lib/http";
import { clean, htmlToText } from "../lib/text";
import { mapLimit } from "../lib/util";
import type { RawJob } from "../lib/types";

function firstMatch(seg: string, re: RegExp): string {
	const m = seg.match(re);
	return m ? htmlToText(m[1]) : "";
}

function parseFreshersworldCard(seg: string, categoryUrl: string): RawJob | null {
	const jobId = seg.match(/job_id="(\d+)"/)?.[1] ?? "";
	const url = seg.match(/job_display_url="([^"]+)"/)?.[1] ?? "";
	const title = firstMatch(seg, /class="wrap-title[^"]*"[^>]*>([\s\S]*?)<span class="title_less/);
	const company = firstMatch(seg, /<h3[^>]*class="[^"]*company-name[^"]*"[^>]*>([\s\S]*?)<\/h3>/);
	if (!title) return null;
	const location = firstMatch(seg, /class="job-location[^"]*"[^>]*>[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/);
	const experience = firstMatch(seg, /class="experience[^"]*"[^>]*>([\s\S]*?)<\/span>/);
	const posted = firstMatch(seg, /class="ago-text"[^>]*>([\s\S]*?)<\/span>/);

	// The salary/stipend and the education qualification both use ".qualifications" spans.
	const quals: string[] = [];
	for (const m of seg.matchAll(/class="qualifications[^"]*"[^>]*>([\s\S]*?)<\/span>/g)) {
		const t = htmlToText(m[1]);
		if (t) quals.push(t);
	}
	const compensation =
		quals.find((q) => /month|year|annum|lpa|lakh|₹|rs\.?|inr|unpaid|not disclosed|stipend|salary/i.test(q)) ??
		quals.find((q) => /\d/.test(q)) ??
		"";
	const education = quals.find((q) => /\bBTech|BE|B\.?Tech|MCA|BCA|BSc|B\.?Sc|ME|MTech|MS|MBA|Any\b|Graduate|Diploma/i.test(q)) ?? "";

	const cardText = htmlToText(seg).slice(0, 1200);
	const isInternship = /internship/i.test(categoryUrl) || /\b(intern|internship)\b/i.test(title);
	const description = [
		clean(cardText),
		education ? `Education: ${education}` : "",
	].filter(Boolean).join("\n");

	return {
		source: "freshersworld",
		source_id: jobId || url || null,
		source_url: url || null,
		apply_url: url || null,
		company: company || null,
		title,
		category: isInternship ? "internship" : "job",
		employment_type: isInternship ? "Internship" : "Full-time",
		experience_level: experience || null,
		location: location || null,
		work_mode: /work from home|wfh|remote/i.test(location) ? "Remote" : null,
		skills: [],
		compensation: compensation || null,
		posted_date: posted || null,
		description,
		raw: {
			jobId,
			title,
			company,
			location,
			experience,
			compensation,
			education,
			posted,
			url,
			categoryUrl,
		},
	};
}

function parsePage(html: string, categoryUrl: string): RawJob[] {
	const starts: number[] = [];
	const marker = /<div[^>]*class="[^"]*\bjob-container\b[^"]*"/g;
	for (const m of html.matchAll(marker)) starts.push(m.index ?? 0);
	const out: RawJob[] = [];
	for (let i = 0; i < starts.length; i++) {
		const seg = html.slice(starts[i], starts[i + 1] ?? starts[i] + 25_000);
		const job = parseFreshersworldCard(seg, categoryUrl);
		if (job) out.push(job);
	}
	return out;
}

/** Freshersworld category pages — server-rendered HTML cards. */
export async function scrapeFreshersworld(source: any): Promise<RawJob[]> {
	const urls: string[] = source.category_urls ?? [];
	const rateLimitMs = Number(source.rate_limit_ms ?? 500);
	const out: RawJob[] = [];
	await mapLimit(urls, 3, async (url) => {
		try {
			const html = await fetchText(url, { timeoutMs: 35_000 });
			out.push(...parsePage(html, url));
		} catch (err) {
			console.error(`  [freshersworld] ${url}: ${err instanceof Error ? err.message : String(err)}`);
		}
		await sleep(Math.min(rateLimitMs, 300));
	});
	return out;
}
