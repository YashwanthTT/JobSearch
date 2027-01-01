import { fetchJson } from "../lib/http";
import { clean, htmlToText } from "../lib/text";
import type { RawJob } from "../lib/types";

function formatSalary(item: any): string {
	const min = Number(item.salary_min ?? 0);
	const max = Number(item.salary_max ?? 0);
	if (!min && !max) return "";
	const fmt = (n: number) => (n >= 1000 ? `$${Math.round(n / 1000)}k` : `$${n}`);
	if (min && max && min !== max) return `${fmt(min)} - ${fmt(max)} / year`;
	return `${fmt(min || max)} / year`;
}

/** RemoteOK public API (JSON) — remote roles worldwide. */
export async function scrapeRemoteOk(source: any): Promise<RawJob[]> {
	const data = await fetchJson<any>(source.endpoint ?? "https://remoteok.com/api", { timeoutMs: 30_000 });
	const items: any[] = Array.isArray(data) ? data : [];
	const out: RawJob[] = [];
	for (const item of items) {
		if (!item || item.legal || !item.position) continue;
		const title = clean(item.position);
		if (!title) continue;
		const isInternship = /\b(intern|internship|trainee|apprentice)\b/i.test(title);
		const url = clean(item.url) || clean(item.apply_url) || null;
		out.push({
			source: "remoteok",
			source_id: item.id != null ? String(item.id) : clean(item.slug) || null,
			source_url: url,
			apply_url: clean(item.apply_url) || url,
			company: clean(item.company) || null,
			title,
			category: isInternship ? "internship" : "job",
			employment_type: isInternship ? "Internship" : null,
			location: clean(item.location) || "Remote",
			work_mode: "Remote",
			skills: Array.isArray(item.tags) ? item.tags.map((t: any) => clean(t)).filter(Boolean) : [],
			compensation: formatSalary(item) || null,
			posted_date: clean(item.date) || (item.epoch ? new Date(Number(item.epoch) * 1000).toISOString() : null),
			description: htmlToText(item.description || "").slice(0, 6000),
			raw: item,
		});
	}
	return out;
}
