import { fetchJson, sleep } from "../lib/http";
import { clean, htmlToText, toArray, uniqueStrings } from "../lib/text";
import type { RawJob } from "../lib/types";
import { detectAtsFromUrl } from "../lib/util";

interface ApplyNestItem {
	id?: string | number;
	slug?: string;
	title?: string;
	company_name?: string;
	company_domain?: string;
	category?: string;
	employment_type?: string;
	experience_level?: string;
	batch?: string;
	eligibility?: string;
	location?: string | string[];
	work_mode?: string;
	skills?: string[] | string;
	stipend_or_salary?: string;
	posted_date?: string;
	created_at?: string;
	application_deadline?: string;
	full_description?: string;
	short_description?: string;
	apply_url?: string;
	source_url?: string;
}

function asLocation(value: ApplyNestItem["location"]): string {
	if (Array.isArray(value)) return value.map((v) => clean(v)).filter(Boolean).join(", ");
	return clean(value);
}

function asSkills(value: ApplyNestItem["skills"]): string[] {
	if (Array.isArray(value)) return uniqueStrings(value);
	if (typeof value === "string") return uniqueStrings(value.split(/[,;|]/));
	return [];
}

/** ApplyNest public opportunities API. Saves every listing; no auth, no browser. */
export async function scrapeApplynest(source: any): Promise<RawJob[]> {
	const endpointTemplate: string = source.endpoint;
	const maxPages: number = Number(source.max_pages ?? 50);
	const rateLimitMs: number = Number(source.rate_limit_ms ?? 250);
	const out: RawJob[] = [];

	for (let page = 1; page <= maxPages; page++) {
		const url = endpointTemplate.replace("{page}", String(page));
		const data = await fetchJson<any>(url);
		const items: ApplyNestItem[] = data?.opportunities ?? [];
		const total = Number(data?.total ?? items.length);

		for (const item of items) {
			const title = clean(item.title);
			if (!title) continue;
			const applyUrl = clean(item.apply_url) || clean(item.source_url) || null;
			const atsInfo = detectAtsFromUrl(applyUrl);
			const slug = clean(item.slug);
			const location = asLocation(item.location);
			out.push({
				source: "applynest",
				source_id: item.id != null ? String(item.id) : slug || null,
				source_url: slug ? `https://applynest.in/opportunities/${slug}` : applyUrl,
				apply_url: applyUrl,
				company: clean(item.company_name) || null,
				company_domain: clean(item.company_domain) || null,
				ats: atsInfo?.ats ?? null,
				ats_slug: atsInfo?.slug || null,
				title,
				category: clean(item.category) || null,
				employment_type: clean(item.employment_type) || null,
				experience_level: clean(item.experience_level) || null,
				batch: clean(item.batch) || null,
				eligibility: clean(item.eligibility) || null,
				location: location || null,
				work_mode: clean(item.work_mode) || null,
				skills: asSkills(item.skills),
				compensation: clean(item.stipend_or_salary) || null,
				posted_date: clean(item.posted_date) || clean(item.created_at) || null,
				deadline: clean(item.application_deadline) || null,
				description: htmlToText(item.full_description || item.short_description || ""),
				raw: item,
			});
		}

		if (items.length === 0) break;
		if (total && page * items.length >= total) break;
		if (page < maxPages) await sleep(rateLimitMs);
	}
	return out;
}
