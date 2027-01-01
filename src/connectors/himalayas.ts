import { fetchJson } from "../lib/http";
import { clean, htmlToText } from "../lib/text";
import type { RawJob } from "../lib/types";

function formatComp(job: any): string | null {
	const min = Number(job.minSalary ?? 0);
	const max = Number(job.maxSalary ?? 0);
	if (!min && !max) return null;
	const currency = clean(job.currency) || "USD";
	const period = clean(job.salaryPeriod).toLowerCase();
	if (/hour|day|week/.test(period)) return null;
	const suffix = /year|annual/.test(period) ? "/year" : "/month";
	const lo = min ? min.toLocaleString("en-US") : "";
	const hi = max ? max.toLocaleString("en-US") : "";
	return `${currency} ${lo && hi && lo !== hi ? `${lo} - ${hi}` : lo || hi} ${suffix}`;
}

/** Himalayas public remote-jobs API (keyless; 20 jobs/request; attribution via source URL). */
export async function scrapeHimalayas(source: any): Promise<RawJob[]> {
	const url: string = source.endpoint ?? "https://himalayas.app/jobs/api?limit=20";
	const data = await fetchJson<any>(url, { timeoutMs: 30_000 });
	const items: any[] = data?.jobs ?? [];
	const out: RawJob[] = [];
	for (const job of items) {
		const title = clean(job.title);
		if (!title) continue;
		const guid = clean(job.guid);
		const apply = clean(job.applicationLink) || guid;
		const published = Number(job.pubDate ?? 0);
		const locs = Array.isArray(job.locationRestrictions) ? job.locationRestrictions.map((x: any) => clean(x)) : [];
		const isInternship = /\b(intern|internship|trainee|apprentice)\b/i.test(title);
		out.push({
			source: "himalayas",
			source_id: guid || null,
			source_url: guid || apply || null,
			apply_url: apply || guid || null,
			company: clean(job.companyName) || null,
			title,
			category: isInternship ? "internship" : "job",
			employment_type: clean(job.employmentType) || null,
			experience_level: Array.isArray(job.seniority) ? job.seniority.map((x: any) => clean(x)).join(", ") : null,
			location: locs.filter(Boolean).join(", ") || "Remote",
			work_mode: "Remote",
			skills: Array.isArray(job.categories) ? job.categories.map((x: any) => clean(x)).filter(Boolean) : [],
			compensation: formatComp(job),
			posted_date: published > 0 ? new Date(published * 1000).toISOString() : null,
			deadline: clean(job.expiryDate) || null,
			description: htmlToText(job.description || job.excerpt || "").slice(0, 6000),
			raw: job,
		});
	}
	return out;
}
