import { fetchText, sleep } from "../lib/http";
import { clean, htmlToText, uniqueStrings } from "../lib/text";
import { mapLimit } from "../lib/util";
import type { RawJob } from "../lib/types";

function firstMatch(text: string, re: RegExp): string {
	const m = text.match(re);
	return m ? htmlToText(m[1]) : "";
}

function allMatches(text: string, re: RegExp): string[] {
	const out: string[] = [];
	for (const m of text.matchAll(re)) out.push(htmlToText(m[1]));
	return out.filter(Boolean);
}

function parseCards(html: string, pageUrl: string): RawJob[] {
	const starts: number[] = [];
	const marker = /<div[^>]*class="[^"]*container-fluid individual_internship[^"]*"/g;
	for (const m of html.matchAll(marker)) starts.push(m.index ?? 0);

	const jobs: RawJob[] = [];
	for (let i = 0; i < starts.length; i++) {
		const segment = html.slice(starts[i], starts[i + 1] ?? Math.min(html.length, starts[i] + 20_000));

		const id =
			segment.match(/internshipId="(\d+)"/)?.[1] ??
			segment.match(/id="individual_internship_(\d+)"/)?.[1] ??
			"";
		const href = segment.match(/data-href=['"]([^'"]+)['"]/)?.[1] ?? segment.match(/id="job_title"[^>]*href="([^"]+)"/)?.[1] ?? "";
		const title = firstMatch(segment, /class="job-title-href"[^>]*>([\s\S]*?)<\/a>/);
		if (!title) continue;
		const company =
			firstMatch(segment, /<p[^>]*class="company-name"[^>]*>([\s\S]*?)<\/p>/) ||
			firstMatch(segment, /class="company-name"[^>]*>([\s\S]*?)<\/p>/);
		const locationsBlock = segment.match(/class="row-1-item locations"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? "";
		let locations = allMatches(locationsBlock, /<a[^>]*>([\s\S]*?)<\/a>/g);
		if (!locations.length) locations = allMatches(locationsBlock, /<span[^>]*>([\s\S]*?)<\/span>/g);
		const location = uniqueStrings(locations).join(", ");
		const stipend = firstMatch(segment, /class=['"]stipend['"][^>]*>([\s\S]*?)<\/span>/);
		const duration = segment.match(/>\s*(\d+\s*Months?)\s*</)?.[1] ?? "";
		const about = firstMatch(segment, /class="about_job"[\s\S]*?<div class="text">([\s\S]*?)<\/div>/);
		const skills = uniqueStrings(allMatches(segment, /class=['"]job_skill['"][^>]*>([\s\S]*?)<\/div>/g));
		const categoryName = firstMatch(segment, /class="category_name"[^>]*>([\s\S]*?)<\/div>/);
		const url = href ? (href.startsWith("http") ? href : `https://internshala.com${href}`) : pageUrl;
		const workMode = /work from home|remote|wfh/i.test(location) ? "Remote" : "";

		const description = [about, skills.length ? `Skills: ${skills.join(", ")}` : "", categoryName ? `Category: ${categoryName}` : ""]
			.filter(Boolean)
			.join("\n");

		jobs.push({
			source: "internshala",
			source_id: id || null,
			source_url: url,
			apply_url: url,
			company: company || null,
			title,
			category: "internship",
			employment_type: "Internship",
			experience_level: "Fresher / Intern",
			location: location || null,
			work_mode: workMode || null,
			skills,
			compensation: stipend || null,
			posted_date: null,
			description: [description, duration ? `Duration: ${duration}` : ""].filter(Boolean).join("\n"),
			raw: {
				id,
				title,
				company,
				url,
				location,
				stipend,
				duration,
				about,
				skills,
				categoryName,
				page: pageUrl,
			},
		});
	}
	return jobs;
}

/** Internshala category pages: server-rendered HTML, cards parsed into structured records. */
export async function scrapeInternshala(source: any): Promise<RawJob[]> {
	const urls: string[] = source.category_urls ?? [];
	const rateLimitMs = Number(source.rate_limit_ms ?? 500);
	const out: RawJob[] = [];
	// 3 concurrent category fetches with a small delay; much faster than 17 sequential pages.
	await mapLimit(urls, 3, async (url) => {
		try {
			const html = await fetchText(url, { timeoutMs: 35_000 });
			out.push(...parseCards(html, url));
		} catch (err) {
			console.error(`  [internshala] ${url}: ${err instanceof Error ? err.message : String(err)}`);
		}
		await sleep(Math.min(rateLimitMs, 300));
	});
	return out;
}
