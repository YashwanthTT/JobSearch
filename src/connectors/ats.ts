import { loadCompanies } from "../lib/config";
import { fetchJson, sleep } from "../lib/http";
import { clean, htmlToText } from "../lib/text";
import type { RawJob } from "../lib/types";
import { mapLimit } from "../lib/util";

function joinParts(parts: unknown[]): string {
	return parts
		.map((p) => clean(p))
		.filter(Boolean)
		.filter((v, i, arr) => arr.indexOf(v) === i)
		.join(", ");
}

function parseLeverLists(lists: any): string {
	if (!Array.isArray(lists)) return "";
	const chunks: string[] = [];
	for (const list of lists) {
		if (list?.text) chunks.push(String(list.text));
		if (list?.content) chunks.push(htmlToText(list.content));
	}
	return chunks.join(" ");
}

export async function scrapeAts(source: any): Promise<RawJob[]> {
	const ats: string = source.ats;
	const companies = loadCompanies().filter((c) => c.ats === ats);
	if (!companies.length) return [];
	const rateLimitMs = Number(source.rate_limit_ms ?? 150);
	const out: RawJob[] = [];

	await mapLimit(companies, 4, async (company) => {
		try {
			const records = await fetchCompany(ats, company, source);
			out.push(...records);
		} catch (err) {
			// One broken/slow board must never kill the whole scrape.
			console.error(`  [${ats}] ${company.slug}: ${err instanceof Error ? err.message : String(err)}`);
		}
		await sleep(rateLimitMs);
	});
	return out;
}

async function fetchCompany(ats: string, company: any, source: any): Promise<RawJob[]> {
	const slug = company.slug;
	const name = company.name;
	const base: { source: string; company: string; ats: string; ats_slug: string; source_id?: string } = {
		source: ats,
		company: name,
		ats,
		ats_slug: slug,
	};

	if (ats === "greenhouse") {
		const url = source.endpoint.replace("{slug}", slug);
		const data = await fetchJson<any>(url, { timeoutMs: 40_000 });
		const jobs: any[] = data?.jobs ?? [];
		return jobs.map((job) => {
			const location =
				clean(job.location?.name) ||
				joinParts((job.offices ?? []).map((o: any) => o?.name ?? o?.location)) ||
				null;
			const posted = clean(job.updated_at) || clean(job.first_published) || null;
			return {
				...base,
				source_id: String(job.id),
				source_url: job.absolute_url ?? null,
				apply_url: job.absolute_url ?? null,
				title: clean(job.title),
				location,
				posted_date: posted,
				description: htmlToText(job.content),
				raw: job,
			};
		});
	}

	if (ats === "lever") {
		const url = source.endpoint.replace("{slug}", slug);
		const data = await fetchJson<any>(url, { timeoutMs: 40_000 });
		const jobs: any[] = Array.isArray(data) ? data : [];
		return jobs.map((job) => {
			const cats = job.categories ?? {};
			const location = joinParts([...(cats.allLocations ?? []), cats.location]) || null;
			const posted = job.createdAt ? new Date(Number(job.createdAt)).toISOString() : null;
			const desc = [clean(job.descriptionPlain), parseLeverLists(job.lists), clean(job.additionalPlain)]
				.filter(Boolean)
				.join(" ");
			return {
				...base,
				source_id: String(job.id),
				source_url: job.hostedUrl ?? null,
				apply_url: job.applyUrl ?? job.hostedUrl ?? null,
				title: clean(job.text),
				employment_type: clean(cats.commitment) || null,
				work_mode: clean(job.workplaceType) || null,
				location,
				posted_date: posted,
				description: desc,
				raw: job,
			};
		});
	}

	if (ats === "ashby") {
		const url = source.endpoint.replace("{slug}", slug);
		const data = await fetchJson<any>(url, { timeoutMs: 40_000 });
		const jobs: any[] = data?.jobs ?? [];
		return jobs.map((job) => {
			const secondary = (job.secondaryLocations ?? []).map((l: any) => l?.location ?? l?.name ?? l);
			const location = joinParts([job.location, ...secondary]) || null;
			return {
				...base,
				source_id: String(job.id),
				source_url: job.jobUrl ?? job.applyUrl ?? null,
				apply_url: job.applyUrl ?? job.jobUrl ?? null,
				title: clean(job.title),
				employment_type: clean(job.employmentType) || null,
				work_mode: job.isRemote ? "Remote" : clean(job.workplaceType) || null,
				location,
				posted_date: clean(job.publishedAt) || null,
				description: htmlToText(job.descriptionHtml || job.descriptionPlain || ""),
				raw: job,
			};
		});
	}

	if (ats === "smartrecruiters") {
		const listUrl = source.endpoint.replace("{slug}", slug);
		const data = await fetchJson<any>(listUrl, { timeoutMs: 40_000 });
		const postings: any[] = data?.content ?? [];
		const techRe =
			/software|engineer|developer|programmer|data|analytics|\bai\b|\bml\b|machine learning|cloud|devops|\bsre\b|platform|security|qa\b|quality|test|mobile|android|ios|frontend|front end|backend|back end|full[\s-]?stack|web|intern|graduate|trainee|technology|computer/i;
		const withDetails = postings.filter((p) => {
			const loc = `${p?.location?.fullLocation ?? ""} ${p?.location?.city ?? ""} ${p?.location?.country ?? ""}`.toLowerCase();
			const india = /india|\bin\b|bengaluru|bangalore|hyderabad|pune|chennai|mumbai|gurugram|noida|remote/.test(loc) || p?.location?.remote;
			return india && techRe.test(clean(p?.name));
		});
		const detailById = new Map<string, any>();
		await mapLimit(withDetails.slice(0, 60), 4, async (posting: any) => {
			try {
				const detail = await fetchJson<any>(
					`https://api.smartrecruiters.com/v1/companies/${slug}/postings/${posting.id}`,
					{ timeoutMs: 25_000 },
				);
				detailById.set(String(posting.id), detail);
			} catch {
				// detail is optional
			}
		});

		return postings.map((posting: any) => {
			const detail = detailById.get(String(posting.id));
			const sections = detail?.jobAd?.sections ?? {};
			const description = htmlToText(
				[sections.companyDescription, sections.jobDescription, sections.qualifications, sections.additionalInformation]
					.filter(Boolean)
					.join(" "),
			);
			const loc = posting.location ?? {};
			const location = clean(loc.fullLocation) || joinParts([loc.city, loc.region, loc.country === "in" ? "India" : loc.country]) || null;
			const workMode = loc.remote ? "Remote" : loc.hybrid ? "Hybrid" : clean(posting.workplaceType) || "";
			return {
				...base,
				source_id: String(posting.id),
				source_url: clean(detail?.postingUrl) || `https://jobs.smartrecruiters.com/${slug}/${posting.id}`,
				apply_url: clean(detail?.applyUrl) || clean(detail?.postingUrl) || `https://jobs.smartrecruiters.com/${slug}/${posting.id}`,
				title: clean(posting.name),
				employment_type: clean(posting.typeOfEmployment?.label) || null,
				experience_level: clean(posting.experienceLevel?.label) || null,
				work_mode: workMode || null,
				location,
				posted_date: clean(posting.releasedDate) || null,
				description,
				raw: detail ?? posting,
			};
		});
	}

	if (ats === "workable") {
		const url = source.endpoint.replace("{slug}", slug);
		const data = await fetchJson<any>(url, { timeoutMs: 40_000 });
		const jobs: any[] = data?.jobs ?? [];
		return jobs.map((job) => {
			const loc = job.location ?? {};
			const location = joinParts([loc.city, loc.region, loc.country]) || null;
			return {
				...base,
				source_id: clean(job.shortcode) || clean(job.id) || null,
				source_url: clean(job.url) || clean(job.application_url) || null,
				apply_url: clean(job.application_url) || clean(job.url) || null,
				title: clean(job.title),
				employment_type: clean(job.employment_type) || null,
				work_mode: job.telecommuting ? "Remote" : clean(job.workplace) || null,
				location,
				posted_date: clean(job.published_on) || null,
				description: htmlToText(job.description || ""),
				raw: job,
			};
		});
	}

	return [];
}
