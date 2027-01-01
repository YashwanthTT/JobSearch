import { fetchJson, sleep } from "../lib/http";
import { clean, htmlToText } from "../lib/text";
import type { RawJob } from "../lib/types";

/** Remotive public API (JSON) — remote jobs worldwide; queried with a few search terms. */
export async function scrapeRemotive(source: any): Promise<RawJob[]> {
	const endpointTemplate: string = source.endpoint ?? "https://remotive.com/api/remote-jobs?search={query}";
	const queries: string[] = source.queries ?? ["intern", "junior software", "software engineer", "data analyst", "machine learning"];
	const rateLimitMs = Number(source.rate_limit_ms ?? 300);
	const seen = new Set<string>();
	const out: RawJob[] = [];

	for (const query of queries) {
		const url = endpointTemplate.replace("{query}", encodeURIComponent(query));
		try {
			const data = await fetchJson<any>(url, { timeoutMs: 30_000 });
			const items: any[] = data?.jobs ?? [];
			for (const item of items) {
				const id = String(item.id ?? "");
				if (!id || seen.has(id)) continue;
				seen.add(id);
				const title = clean(item.title);
				if (!title) continue;
				const isInternship = /\b(intern|internship|trainee|apprentice)\b/i.test(title);
				out.push({
					source: "remotive",
					source_id: id,
					source_url: clean(item.url) || null,
					apply_url: clean(item.url) || null,
					company: clean(item.company_name) || null,
					title,
					category: isInternship ? "internship" : "job",
					employment_type: clean(item.job_type) || (isInternship ? "Internship" : null),
					location: clean(item.candidate_required_location) || "Remote",
					work_mode: "Remote",
					skills: Array.isArray(item.tags) ? item.tags.map((t: any) => clean(t)).filter(Boolean) : [],
					compensation: clean(item.salary) || null,
					posted_date: clean(item.publication_date) || null,
					description: htmlToText(item.description || "").slice(0, 6000),
					raw: { ...item, description: undefined },
				});
			}
		} catch (err) {
			console.error(`  [remotive] "${query}": ${err instanceof Error ? err.message : String(err)}`);
		}
		await sleep(rateLimitMs);
	}
	return out;
}
