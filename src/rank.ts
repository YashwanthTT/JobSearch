import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadMasterResume, loadProfile, loadScoring } from "./lib/config";
import { allJobsForRanking, openDb } from "./lib/db";
import { EXPORT_DIR } from "./lib/paths";
import { writeJobsHtml } from "./html";
import { buildSkillTerms, matchSkills, type SkillTerm } from "./lib/skills";
import { clean, daysSince, escapeRegex, parseDateMs } from "./lib/text";
import { parseMonthlyStipend } from "./lib/stipend";
import type { JobRow } from "./lib/types";

interface RankContext {
	profile: any;
	scoring: any;
	terms: SkillTerm[];
	now: number;
	rolePos: string[];
	roleWeak: string[];
	roleExclude: string[];
	seniorSkip: string[];
	seniorFriendly: string[];
}

export interface RankResult {
	id: string;
	rank?: number;
	score: number;
	verdict: "shortlisted" | "skip";
	breakdown: Record<string, number>;
	reasons: string[];
	gaps: string[];
	matched_skills: string[];
	hard_skip?: string;
}

function hasKeyword(textLower: string, keyword: string): boolean {
	const k = keyword.trim().toLowerCase();
	if (!k) return false;
	const escaped = escapeRegex(k);
	const lead = `(^|[^a-z0-9])`;
	const tail = k.length <= 3 ? `(?=$|[^a-z0-9])` : "";
	return new RegExp(`${lead}${escaped}${tail}`).test(textLower);
}

function countKeywordHits(textLower: string, keywords: string[]): string[] {
	return keywords.filter((k) => hasKeyword(textLower, k));
}

function parseMinYears(exp: string): number | null {
	const s = clean(exp).toLowerCase();
	if (!s) return null;
	const range = s.match(/(\d+)\s*(?:-|to)\s*(\d+)\s*(?:years?|yrs?)/);
	if (range) return Number(range[1]);
	const plus = s.match(/(\d+)\s*\+?\s*(?:years?|yrs?)/);
	if (plus) return Number(plus[1]);
	if (/fresher|intern|trainee|entry/.test(s)) return 0;
	return null;
}

function buildContext(): RankContext {
	const profile = loadProfile();
	const scoring = loadScoring();
	return {
		profile,
		scoring,
		terms: buildSkillTerms(loadMasterResume()),
		now: Date.now(),
		rolePos: scoring.role?.positive_keywords ?? [],
		roleWeak: scoring.role?.weak_keywords ?? [],
		roleExclude: scoring.role?.exclude_title_keywords ?? [],
		seniorSkip: scoring.seniority?.skip_title_keywords ?? [],
		seniorFriendly: scoring.seniority?.friendly_title_keywords ?? [],
	};
}

function scoreJob(job: JobRow, ctx: RankContext): RankResult {
	const { profile, scoring, now } = ctx;
	const weights: Record<string, number> = scoring.weights ?? {};
	const totalWeight = Object.values(weights).reduce((a, b) => a + b, 0) || 100;
	const threshold = Number(scoring.shortlist_threshold ?? 55);

	const title = clean(job.title);
	const titleLower = title.toLowerCase();
	const jobSkills: string[] = (() => {
		try {
			return JSON.parse(job.skills_json || "[]");
		} catch {
			return [];
		}
	})();
	const description = job.description ?? "";
	const hardSkips: string[] = [];
	const reasons: string[] = [];
	const gaps: string[] = [];

	if (job.status === "stale" || job.status === "closed") {
		hardSkips.push("no longer listed (stale/closed)");
	}

	// ---- Fraud / unverified-listing guard ----
	const fraud = scoring.fraud_filter ?? {};
	if (fraud.enabled !== false) {
		const fraudHay = `${title} ${description} ${job.compensation ?? ""}`.toLowerCase();
		for (const pattern of fraud.patterns ?? []) {
			try {
				if (new RegExp(pattern, "i").test(fraudHay)) {
					hardSkips.push("suspicious posting (fee/deposit/contact-only scam signal)");
					break;
				}
			} catch {
				// ignore bad regex
			}
		}
	}
	const companyRequiredSources: string[] = fraud.require_company_for_sources ?? [];
	if (companyRequiredSources.includes(job.source) && !clean(job.company)) {
		hardSkips.push("company not identified (unverified listing)");
	}

	// ---- Paid internship filter (only paid internships above the stipend floor) ----
	const internCfg = scoring.internship_filter ?? {};
	const onlyInternships = internCfg.only_internships !== false;
	const minStipend = Number(internCfg.min_stipend_monthly ?? 20000);
	const requireStipend = internCfg.require_verified_stipend !== false;
	const stipendMonthly = parseMonthlyStipend(job.compensation);
	if (onlyInternships) {
		if (job.category !== "internship") {
			hardSkips.push("not an internship");
		} else if (stipendMonthly == null) {
			if (requireStipend) hardSkips.push("stipend not stated (cannot verify > ₹20k)");
			else gaps.push("stipend not stated");
		} else if (stipendMonthly <= 0) {
			hardSkips.push("unpaid internship");
		} else if (stipendMonthly < minStipend) {
			hardSkips.push(`stipend ₹${stipendMonthly.toLocaleString("en-IN")}/month below ₹${minStipend.toLocaleString("en-IN")}`);
		} else {
			reasons.push(`Paid internship: ${clean(job.compensation) || `₹${stipendMonthly.toLocaleString("en-IN")}/month`}`);
		}
	}

	// ---- Seniority / title filters ----
	const seniorHit = countKeywordHits(titleLower, ctx.seniorSkip);
	if (seniorHit.length) hardSkips.push(`senior/manager title (${seniorHit[0]})`);

	const excludeHit = countKeywordHits(titleLower, ctx.roleExclude);
	if (excludeHit.length) hardSkips.push(`non-tech title (${excludeHit[0]})`);

	// ---- Role relevance ----
	const titlePosHits = countKeywordHits(titleLower, ctx.rolePos);
	const titleStrongHits = titlePosHits.filter((k) => !ctx.roleWeak.includes(k));
	let roleFactor = 0;
	if (titleStrongHits.length >= 2) roleFactor = 1;
	else if (titleStrongHits.length === 1) roleFactor = 0.8;
	else if (titlePosHits.length >= 1) roleFactor = 0.45;

	if (roleFactor === 0 && !excludeHit.length) {
		const combinedLower = `${titleLower} ${(jobSkills ?? []).join(" ").toLowerCase()} ${description.slice(0, 2500).toLowerCase()}`;
		const combinedHits = countKeywordHits(combinedLower, ctx.rolePos);
		if (combinedHits.length) roleFactor = 0.35;
		else hardSkips.push("not a tech role");
	}

	// ---- Eligibility: batch year ----
	const batchText = [job.batch, job.eligibility].filter(Boolean).join(" ");
	const years = [...batchText.matchAll(/\b(20[2-3]\d)\b/g)].map((m) => Number(m[1]));
	const gradYear = Number(profile.education?.grad_year ?? 2028);
	if (years.length && !years.some((y) => y === gradYear || y === gradYear - 1)) {
		hardSkips.push(`batch ${[...new Set(years)].join("/")} not eligible`);
	} else if (years.length) {
		reasons.push(`Batch ${[...new Set(years)].join("/")} OK`);
	}

	// ---- Eligibility: experience ----
	const minYears = parseMinYears(`${job.experience_level ?? ""}`);
	const maxYears = Number(scoring.seniority?.max_years ?? 2);
	let seniorityFactor = 1;
	if (minYears != null && minYears > maxYears) {
		hardSkips.push(`needs ${minYears}+ years experience`);
		seniorityFactor = 0;
	} else if (minYears != null && minYears >= 2) {
		seniorityFactor = 0.65;
	} else {
		const friendlyHits = countKeywordHits(titleLower, ctx.seniorFriendly);
		if (friendlyHits.length || minYears === 0) seniorityFactor = 1;
		else seniorityFactor = 0.8;
	}

	// ---- Location / work mode ----
	const locText = `${clean(job.location)} ${clean(job.work_mode)}`.toLowerCase();
	const preferred = (profile.locations?.preferred ?? ["Bengaluru", "Bangalore"]).some((k: string) =>
		locText.includes(String(k).toLowerCase()),
	);
	const remoteKeywords = profile.locations?.remote_keywords ?? [
		"remote",
		"wfh",
		"work from home",
		"anywhere",
		"online",
		"virtual",
	];
	const locGeneric = !locText.trim() || /^(india|multiple|any india|anywhere in india|pan india)$/i.test(clean(job.location));
	const isRemote =
		/remote|wfh|work from home|work-from-home|anywhere|online|virtual|distributed/.test(locText) ||
		clean(job.work_mode).toLowerCase() === "remote";
	let locationFactor = 0;
	if (preferred) {
		locationFactor = 1;
		reasons.push(`Bengaluru${job.work_mode ? ` · ${job.work_mode}` : ""}`);
	} else if (isRemote && remoteKeywords.length) {
		// A purely remote role scores full marks; a "Remote" role pinned to US/UK cities is probably region-restricted.
		const cityText = locText
			.replace(/remote|wfh|work from home|work-from-home|anywhere|online|virtual|distributed|hybrid|on[\s-]?site|in[\s-]?office|india|worldwide|global|international/g, " ")
			.replace(/[^a-z]+/g, " ")
			.trim();
		if (cityText) {
			locationFactor = 0.55;
			reasons.push("Remote (check region)");
			gaps.push("remote role lists non-India locations — may be region-restricted");
		} else {
			locationFactor = 1;
			reasons.push("Remote / WFH");
		}
	} else if (locGeneric) {
		locationFactor = Number(scoring.location?.unknown_score ?? 0.5);
		gaps.push("location not specified");
	} else if (scoring.location?.hard_skip_outside !== false) {
		hardSkips.push(`onsite outside Bengaluru (${clean(job.location)})`);
	} else {
		locationFactor = 0.15;
		gaps.push("outside preferred location");
	}

	// ---- Skills ----
	const matchedSkills = matchSkills(ctx.terms, [title, jobSkills.join(" "), description]);
	const skillCount = matchedSkills.length;
	const skillFactor = skillCount >= 5 ? 1 : skillCount === 4 ? 0.85 : skillCount === 3 ? 0.7 : skillCount === 2 ? 0.5 : skillCount === 1 ? 0.3 : 0;
	if (skillCount) {
		reasons.push(`Skills: ${matchedSkills.slice(0, 5).join(", ")}${skillCount > 5 ? ` +${skillCount - 5}` : ""}`);
	} else {
		gaps.push("no resume skill matched");
	}

	// ---- Freshness / deadline ----
	const deadlineMs = parseDateMs(job.deadline, now);
	if (deadlineMs != null && deadlineMs < now - 86_400_000) {
		hardSkips.push(`deadline passed (${clean(job.deadline).slice(0, 10)})`);
	}
	const ageDays = daysSince(job.posted_date, now);
	const freshnessCfg = scoring.freshness ?? { full_days: 7, zero_days: 60 };
	let freshnessFactor = 0.6;
	if (ageDays == null) {
		gaps.push("posting date unknown");
	} else if (ageDays <= Number(freshnessCfg.full_days ?? 7)) {
		freshnessFactor = 1;
		reasons.push(`Fresh (${Math.round(ageDays)}d ago)`);
	} else if (ageDays <= 21) {
		freshnessFactor = 0.85;
		reasons.push(`Recent (${Math.round(ageDays)}d ago)`);
	} else if (ageDays <= 45) {
		freshnessFactor = 0.65;
	} else if (ageDays <= Number(freshnessCfg.zero_days ?? 60)) {
		freshnessFactor = 0.45;
	} else {
		freshnessFactor = 0.2;
		gaps.push(`older posting (${Math.round(ageDays)}d)`);
	}

	// ---- Source confidence ----
	const sourceFactor = Number(scoring.source_confidence?.[job.source] ?? 0.5);
	const isAtsSource = ["greenhouse", "lever", "ashby", "smartrecruiters", "workable", "recruitee"].includes(job.source);
	const sourceLabels: Record<string, string> = scoring.source_labels ?? {};
	if (isAtsSource) reasons.push(`Company board (${job.source})`);
	else if (sourceLabels[job.source]) reasons.push(`Verified startup board: ${sourceLabels[job.source]}`);
	else reasons.push(`Source: ${job.source}`);
	if (/myworkdayjobs\.com|greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com|recruitee\.com|oraclecloud\.com|eightfold\.ai|recruit41\.com|careerpuck\.com/i.test(job.apply_url ?? "")) {
		reasons.push("Company ATS/careers link");
	}

	if (job.category === "internship") reasons.push("Internship");
	else if (job.category === "job") reasons.push("Full-time / entry-level");

	const factors: Record<string, number> = {
		role: roleFactor,
		skills: skillFactor,
		seniority: seniorityFactor,
		location: locationFactor,
		freshness: freshnessFactor,
		source: sourceFactor,
	};
	let weightedSum = 0;
	const breakdown: Record<string, number> = {};
	for (const [k, w] of Object.entries(weights)) {
		const f = factors[k] ?? 0;
		weightedSum += f * Number(w);
		breakdown[k] = Number((f * Number(w)).toFixed(2));
	}
	const score = Number(((weightedSum / totalWeight) * 100).toFixed(1));
	breakdown.total = score;

	const hardSkip = hardSkips[0];
	const verdict: "shortlisted" | "skip" = !hardSkip && score >= threshold ? "shortlisted" : "skip";

	return {
		id: job.id,
		score,
		verdict,
		breakdown,
		reasons,
		gaps,
		matched_skills: matchedSkills,
		hard_skip: hardSkip,
	};
}

export interface RankedEntry {
	rank?: number;
	id: string;
	score: number;
	verdict: string;
	title: string;
	company: string | null;
	location: string | null;
	work_mode: string | null;
	category: string | null;
	compensation: string | null;
	source: string;
	apply_url: string | null;
	source_url: string | null;
	posted_date: string | null;
	deadline: string | null;
	stipend_monthly: number | null;
	matched_skills: string[];
	reasons: string[];
	gaps: string[];
	hard_skip?: string;
}

export interface RankOutput {
	generated_at: string;
	threshold: number;
	filters: {
		only_internships: boolean;
		min_stipend_monthly: number;
		require_verified_stipend: boolean;
	};
	stats: {
		total: number;
		shortlisted: number;
		skipped: number;
		by_source: Record<string, { total: number; shortlisted: number }>;
	};
	shortlist: RankedEntry[];
	skipped_sample: RankedEntry[];
}

export function rankJobs(): RankOutput {
	const db = openDb();
	const ctx = buildContext();
	const jobs = allJobsForRanking(db);
	const threshold = Number(ctx.scoring.shortlist_threshold ?? 55);
	const now = new Date().toISOString();

	const results: { job: JobRow; result: RankResult }[] = [];
	const update = db.query(
		"UPDATE jobs SET score = ?, score_breakdown = ?, verdict = ?, reasons_json = ?, gaps_json = ?, ranked_at = ? WHERE id = ?",
	);
	const tx = db.transaction(() => {
		for (const job of jobs) {
			const result = scoreJob(job, ctx);
			update.run(
				result.score,
				JSON.stringify(result.breakdown),
				result.verdict,
				JSON.stringify(result.reasons),
				JSON.stringify(result.gaps),
				now,
				job.id,
			);
			results.push({ job, result });
		}
	});
	tx();

	const toEntry = (job: JobRow, result: RankResult): RankedEntry => ({
		id: job.id,
		score: result.score,
		verdict: result.verdict,
		title: job.title,
		company: job.company,
		location: job.location,
		work_mode: job.work_mode,
		category: job.category,
		compensation: job.compensation,
		source: job.source,
		apply_url: job.apply_url ?? job.source_url,
		source_url: job.source_url,
		posted_date: job.posted_date,
		deadline: job.deadline,
		stipend_monthly: parseMonthlyStipend(job.compensation),
		matched_skills: result.matched_skills,
		reasons: result.reasons,
		gaps: result.gaps,
		hard_skip: result.hard_skip,
	});

	const sorted = [...results].sort((a, b) => b.result.score - a.result.score);
	const bySource: Record<string, { total: number; shortlisted: number }> = {};
	const shortlist: RankedEntry[] = [];
	const skipped: RankedEntry[] = [];

	for (const { job, result } of sorted) {
		bySource[job.source] ??= { total: 0, shortlisted: 0 };
		bySource[job.source].total++;
		const entry = toEntry(job, result);
		if (result.verdict === "shortlisted") {
			bySource[job.source].shortlisted++;
			entry.rank = shortlist.length + 1;
			shortlist.push(entry);
		} else {
			skipped.push(entry);
		}
	}

	const internCfg = ctx.scoring.internship_filter ?? {};
	const output: RankOutput = {
		generated_at: now,
		threshold,
		filters: {
			only_internships: internCfg.only_internships !== false,
			min_stipend_monthly: Number(internCfg.min_stipend_monthly ?? 20000),
			require_verified_stipend: internCfg.require_verified_stipend !== false,
		},
		stats: {
			total: jobs.length,
			shortlisted: shortlist.length,
			skipped: skipped.length,
			by_source: bySource,
		},
		shortlist,
		skipped_sample: skipped.slice(0, 50),
	};

	mkdirSync(EXPORT_DIR, { recursive: true });
	// Skip rewriting the large ranked files + 7MB HTML dashboard when nothing changed.
	const signature = (o: RankOutput): string =>
		JSON.stringify({
			threshold: o.threshold,
			filters: o.filters,
			stats: { total: o.stats.total, shortlisted: o.stats.shortlisted, skipped: o.stats.skipped },
			shortlist: o.shortlist.map((e) => [e.id, e.rank, e.score, e.verdict]),
		});
	let unchanged = false;
	const prevFile = path.join(EXPORT_DIR, "ranked.json");
	if (existsSync(prevFile)) {
		try {
			const prev = JSON.parse(readFileSync(prevFile, "utf8")) as RankOutput;
			unchanged = signature(prev) === signature(output);
		} catch {
			unchanged = false;
		}
	}
	if (!unchanged) {
		writeFileSync(prevFile, JSON.stringify(output, null, 2));
		writeFileSync(path.join(EXPORT_DIR, "ranked.md"), renderRankMarkdown(output, ctx.profile));
		try {
			writeJobsHtml();
		} catch {
			// HTML dashboard is best-effort
		}
	}
	return output;
}

function renderRankMarkdown(output: RankOutput, profile: any, topN = 30): string {
	const lines: string[] = [];
	const when = new Date(output.generated_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" });
	lines.push(`# Ranked job digest — ${when} IST`);
	lines.push("");
	lines.push(
		`**Profile:** ${profile.name} · B.Tech CSE (${profile.education?.start_year}–${profile.education?.grad_year}) · ` +
			`${profile.locations?.preferred?.join(" / ")} + remote/WFH`,
	);
	lines.push(
		`**Filter:** ${output.filters.only_internships ? `paid internships only${output.filters.require_verified_stipend ? ", stipend verified" : ""} ≥ ₹${output.filters.min_stipend_monthly.toLocaleString("en-IN")}/month` : "all job types"}`,
	);
	lines.push(
		`**${output.stats.total}** scraped · **${output.stats.shortlisted}** shortlisted (score ≥ ${output.threshold}) · ${output.stats.skipped} skipped`,
	);
	lines.push("");

	// Top skip reason counts
	const skipReasons = new Map<string, number>();
	for (const e of output.skipped_sample) {
		const reason = e.hard_skip ?? "score below threshold";
		const key = reason.replace(/\(.*\)/, "").trim();
		skipReasons.set(key, (skipReasons.get(key) ?? 0) + 1);
	}

	lines.push("## Shortlist");
	lines.push("");
	if (!output.shortlist.length) {
		lines.push("_No jobs crossed the threshold. Check scoring.json or run scrape again._");
	} else {
		for (const e of output.shortlist.slice(0, topN)) {
			const loc = [e.location, e.work_mode].filter(Boolean).join(" · ") || "location n/a";
			const comp = e.compensation ? ` · ${e.compensation}` : "";
			lines.push(`### ${e.rank}. [${e.score}] ${e.title} — ${e.company ?? "Unknown company"}`);
			lines.push(`- **Where:** ${loc} · **Type:** ${e.category ?? "n/a"}${comp}`);
			lines.push(`- **Source:** ${e.source} · **Apply:** ${e.apply_url ?? e.source_url ?? "n/a"}`);
			if (e.matched_skills.length) lines.push(`- **Skills matched:** ${e.matched_skills.join(", ")}`);
			lines.push(`- **Why:** ${e.reasons.join(" · ")}`);
			if (e.gaps.length) lines.push(`- **Gaps:** ${e.gaps.join(" · ")}`);
			lines.push(`- **ID:** \`${e.id}\` · \`bun src/cli.ts apply ${e.rank}\` or \`/apply ${e.rank}\``);
			lines.push("");
		}
		if (output.shortlist.length > topN) {
			lines.push(`_…and ${output.shortlist.length - topN} more in data/exports/ranked.json_`);
			lines.push("");
		}
	}

	lines.push("## Stats by source");
	lines.push("");
	lines.push("| Source | Scraped | Shortlisted |");
	lines.push("|---|---:|---:|");
	const sources = Object.entries(output.stats.by_source).sort((a, b) => b[1].total - a[1].total);
	for (const [src, s] of sources) lines.push(`| ${src} | ${s.total} | ${s.shortlisted} |`);
	lines.push("");

	if (skipReasons.size) {
		lines.push("## Top skip reasons");
		lines.push("");
		for (const [reason, count] of [...skipReasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8)) {
			lines.push(`- ${reason}: ${count}`);
		}
	}
	lines.push("");
	lines.push("_Re-run any time: `bun src/cli.ts rank`._");
	return lines.join("\n");
}

export function printRankSummary(output: RankOutput, limit = 10): void {
	console.log(`\nRanked ${output.stats.total} jobs · shortlisted ${output.stats.shortlisted} (threshold ${output.threshold}) · skipped ${output.stats.skipped}`);
	console.log("─".repeat(90));
	for (const e of output.shortlist.slice(0, limit)) {
		const loc = [e.location, e.work_mode].filter(Boolean).join(", ") || "loc n/a";
		console.log(
			`${String(e.rank).padStart(3)}. [${e.score.toFixed(1).padStart(5)}] ${e.title.slice(0, 48).padEnd(48)} ${String(e.company ?? "").slice(0, 24).padEnd(24)} ${loc.slice(0, 30)}`,
		);
		console.log(`     id=${e.id}  source=${e.source}  ${e.apply_url ?? e.source_url ?? ""}`);
	}
	console.log("\nFiles: data/exports/ranked.md · data/exports/ranked.json");
	console.log("Apply to a ranked job: bun src/cli.ts apply <rank|id>");
}
