import { fetchJson, sleep } from "../lib/http";
import { clean, htmlToText, uniqueStrings } from "../lib/text";
import type { RawJob } from "../lib/types";

const TECH_RE =
	/software|developer|engineer|programming|python|java|javascript|typescript|react|node|web|frontend|front-end|backend|back-end|full[\s-]?stack|android|ios|flutter|data\b|analytics|machine learning|\bai\b|\bml\b|genai|\bllm\b|cloud|devops|cyber|security|\bqa\b|testing|computer|\bit\b|technology|blockchain|embedded|firmware|sde\b|swe\b/i;

function formatCompensation(jd: any): string {
	if (!jd) return "";
	if (jd.paid_unpaid === "unpaid") return "Unpaid";
	if (jd.not_disclosed) return "Not disclosed";
	const min = jd.min_salary;
	const max = jd.max_salary;
	const period = jd.pay_in === "monthly" ? "/month" : jd.pay_in === "yearly" ? "/year" : "";
	if (min != null && max != null && min !== max) return `₹${min}–${max}${period}`;
	if (min != null) return `₹${min}${period}`;
	if (max != null) return `₹${max}${period}`;
	return "";
}

function mapItem(item: any): RawJob | null {
	const title = clean(item.title);
	if (!title) return null;
	const org = clean(item.organisation?.name);
	const skills = uniqueStrings((item.required_skills ?? []).map((s: any) => s?.skill_name ?? s?.skill ?? ""));
	const workfunctions = (item.workfunction ?? []).map((w: any) => clean(w?.name)).join(" ");
	const haystack = `${title} ${skills.join(" ")} ${workfunctions}`;
	if (!TECH_RE.test(haystack)) return null;

	const jd = item.jobDetail ?? {};
	const locs = (item.locations ?? [])
		.map((l: any) => [l.city, l.state, l.country].map((x) => clean(x)).filter(Boolean).join(", "))
		.filter(Boolean);
	const address = clean(item.address_with_country_logo?.address);
	const location = uniqueStrings([...locs, address]).join(" | ");
	const type = clean(jd.type).toLowerCase();
	const workMode =
		type === "wfh"
			? "Remote"
			: type === "hybrid"
				? "Hybrid"
				: type === "in_office"
					? "On-site"
					: item.region === "online"
						? "Remote"
						: "";
	const filters = (item.filters ?? []).filter((f: any) => f?.type === "eligible").map((f: any) => clean(f.name));
	const deadline = clean(item.regnRequirements?.end_regn_dt) || null;
	const url = clean(item.seo_url) || `https://unstop.com/${clean(item.public_url)}`;
	const expParts = [jd.min_experience, jd.max_experience].filter((x) => x != null);
	const descriptionParts = [
		htmlToText(typeof item.details === "string" ? item.details : ""),
		skills.length ? `Skills: ${skills.join(", ")}` : "",
		filters.length ? `Eligible: ${filters.join(", ")}` : "",
	];
	return {
		source: "unstop",
		source_id: String(item.id ?? item.short_id ?? ""),
		source_url: url,
		apply_url: url,
		company: org || null,
		title,
		category: "internship",
		employment_type: item.subtype === "internships" ? "Internship" : clean(item.subtype) || null,
		experience_level: expParts.length ? `${expParts.join("-")} years` : null,
		batch: filters.join(", ") || null,
		eligibility: filters.join(", ") || null,
		location: location || (workMode === "Remote" ? "Remote" : null),
		work_mode: workMode || null,
		skills,
		compensation: formatCompensation(jd) || null,
		posted_date: clean(item.approved_date) || clean(item.updated_at) || null,
		deadline,
		description: descriptionParts.filter(Boolean).join("\n"),
		raw: item,
	};
}

/** Unstop public opportunities API. Server ignores keyword search, so we take recent pages and keep tech matches. */
export async function scrapeUnstop(source: any): Promise<RawJob[]> {
	const endpoint: string = source.endpoint;
	const maxPages = Number(source.max_pages ?? 10);
	const rateLimitMs = Number(source.rate_limit_ms ?? 400);
	const out: RawJob[] = [];
	let lastPage = maxPages;

	for (let page = 1; page <= Math.min(maxPages, lastPage); page++) {
		const url = endpoint.replace("{page}", String(page));
		const data = await fetchJson<any>(url, { timeoutMs: 35_000 });
		const inner = data?.data ?? {};
		lastPage = Number(inner.last_page ?? maxPages);
		const items: any[] = inner.data ?? [];
		if (!items.length) break;
		for (const item of items) {
			const mapped = mapItem(item);
			if (mapped) out.push(mapped);
		}
		if (page < Math.min(maxPages, lastPage)) await sleep(rateLimitMs);
	}
	return out;
}
