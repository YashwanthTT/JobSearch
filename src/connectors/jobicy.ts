import { fetchJson } from "../lib/http";
import { clean, htmlToText } from "../lib/text";
import type { RawJob } from "../lib/types";

function formatComp(job: any): string | null {
	const min = Number(job.salaryMin ?? 0);
	const max = Number(job.salaryMax ?? 0);
	if (!min && !max) return null;
	const currency = clean(job.salaryCurrency) || "USD";
	const period = clean(job.salaryPeriod).toLowerCase();
	if (/hour|day|week/.test(period)) return null; // don't mis-parse hourly as monthly
	const suffix = /year|annual/.test(period) ? "/year" : "/month";
	const lo = min ? min.toLocaleString("en-US") : "";
	const hi = max ? max.toLocaleString("en-US") : "";
	return `${currency} ${lo && hi && lo !== hi ? `${lo} - ${hi}` : lo || hi} ${suffix}`;
}

/** Jobicy public remote-jobs API (keyless; last 7 days; attribution via source URL). */
export async function scrapeJobicy(source: any): Promise<RawJob[]> {
	const url: string = source.endpoint ?? "https://jobicy.com/api/v2/remote-jobs?count=100";
	const data = await fetchJson<any>(url, { timeoutMs: 30_000 });
	const items: any[] = data?.jobs ?? [];
	const out: RawJob[] = [];
	for (const job of items) {
		const title = clean(job.jobTitle);
		if (!title) continue;
		const id = String(job.id ?? job.jobSlug ?? "");
		const link = clean(job.url) || null;
		const isInternship = /\b(intern|internship|trainee|apprentice)\b/i.test(title);
		out.push({
			source: "jobicy",
			source_id: id || null,
			source_url: link,
			apply_url: link,
			company: clean(job.companyName) || null,
			title,
			category: isInternship ? "internship" : "job",
			employment_type: Array.isArray(job.jobType) ? job.jobType.map((t: any) => clean(t)).join(", ") : null,
			experience_level: clean(job.jobLevel) || null,
			location: clean(job.jobGeo) || "Remote",
			work_mode: "Remote",
			skills: Array.isArray(job.jobIndustry) ? job.jobIndustry.map((t: any) => clean(t)).filter(Boolean) : [],
			compensation: formatComp(job),
			posted_date: clean(job.pubDate) || null,
			deadline: clean(job.expiryDate) || null,
			description: htmlToText(job.jobDescription || job.jobExcerpt || "").slice(0, 6000),
			raw: job,
		});
	}
	return out;
}
