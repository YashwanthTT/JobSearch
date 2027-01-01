import { fetchText, sleep } from "../lib/http";
import { clean, uniqueStrings } from "../lib/text";
import { mapLimit } from "../lib/util";
import type { RawJob } from "../lib/types";

/**
 * Wellfound (ex-AngelList Talent) role pages. Public role pages are server-rendered with an
 * embedded Apollo JSON state (__NEXT_DATA__), so we can parse them over plain HTTP (no login).
 * Company names come from StartupResult.highlightedJobListings refs.
 */
export async function scrapeWellfound(source: any): Promise<RawJob[]> {
	const roles: string[] = source.role_pages ?? [
		"software-engineer",
		"full-stack-engineer",
		"full-stack-developer",
		"backend-engineer",
		"frontend-engineer",
		"data-scientist",
		"machine-learning-engineer",
		"ai-engineer",
	];
	const maxPages = Number(source.max_pages ?? 2);
	const rateLimitMs = Number(source.rate_limit_ms ?? 500);
	const seen = new Set<string>();
	const out: RawJob[] = [];

	// Fetch role pages in parallel (3 at a time) — 14 roles × 2 pages was ~10s sequentially.
	await mapLimit(roles, 3, async (role) => {
		for (let page = 1; page <= maxPages; page++) {
			const url = `https://wellfound.com/role/r/${role}${page > 1 ? `?page=${page}` : ""}`;
			let html = "";
			try {
				html = await fetchText(url, { timeoutMs: 30_000 });
			} catch (err) {
				console.error(`  [wellfound] ${url}: ${err instanceof Error ? err.message : String(err)}`);
				break;
			}
			const m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
			if (!m) break;
			let data: any;
			try {
				data = JSON.parse(m[1])?.props?.pageProps?.apolloState?.data;
			} catch {
				data = null;
			}
			if (!data || typeof data !== "object") break;

			// Map job ref -> startup name via StartupResult.highlightedJobListings.
			const companyByJobRef = new Map<string, string>();
			for (const [key, value] of Object.entries<any>(data)) {
				if (!key.startsWith("StartupResult:")) continue;
				const name = clean(value?.name);
				if (!name) continue;
				for (const ref of value?.highlightedJobListings ?? []) {
					const refKey = clean(ref?.__ref);
					if (refKey && !companyByJobRef.has(refKey)) companyByJobRef.set(refKey, name);
				}
			}

			const jobs = Object.entries<any>(data).filter(([key]) => key.startsWith("JobListingSearchResult:"));
			if (!jobs.length) break;

			for (const [key, job] of jobs) {
				const id = String(job.id ?? "");
				if (!id || seen.has(id)) continue;
				const title = clean(job.title);
				if (!title) continue;
				seen.add(id);
				const liveStart = Number(job.liveStartAt ?? 0);
				const locationNames = uniqueStrings(Array.isArray(job.locationNames) ? job.locationNames : []);
				const isInternship = /intern/i.test(`${job.jobType ?? ""} ${title}`);
				out.push({
					source: "wellfound",
					source_id: id,
					source_url: `https://wellfound.com/jobs/${id}-${clean(job.slug)}`,
					apply_url: `https://wellfound.com/jobs/${id}-${clean(job.slug)}`,
					company: companyByJobRef.get(key) ?? null,
					title,
					category: isInternship ? "internship" : "job",
					employment_type: clean(job.jobType) || (isInternship ? "Internship" : null),
					experience_level: job.yearsExperienceMin != null ? `${job.yearsExperienceMin}+ years` : null,
					location: locationNames.join(", ") || null,
					work_mode: job.remote ? "Remote" : null,
					skills: [],
					compensation: clean(job.compensation) || null,
					posted_date: liveStart > 0 ? new Date(liveStart * 1000).toISOString() : null,
					description: [
						`${clean(job.jobType) || "role"} position via Wellfound`,
						clean(job.primaryRoleTitle) ? `Role: ${clean(job.primaryRoleTitle)}` : "",
						job.yearsExperienceMin != null ? `Experience: ${job.yearsExperienceMin}+ years` : "",
					]
						.filter(Boolean)
						.join("\n"),
					raw: { ...job, company_name: companyByJobRef.get(key) ?? null, role_page: role },
				});
			}
			if (page < maxPages) await sleep(Math.min(rateLimitMs, 250));
		}
		await sleep(Math.min(rateLimitMs, 300));
	});
	return out;
}
