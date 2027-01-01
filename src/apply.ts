import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { openDb, findJobBySelector, nowIso, recordEvent, upsertApplication, upsertJobs } from "./lib/db";
import { EXPORT_DIR, ROOT } from "./lib/paths";
import { clean } from "./lib/text";
import type { JobRow } from "./lib/types";

interface RankedFile {
	shortlist: { rank?: number; id: string }[];
}

function loadRanked(): RankedFile | null {
	const file = path.join(EXPORT_DIR, "ranked.json");
	if (!existsSync(file)) return null;
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return null;
	}
}

export function resolveJob(db: ReturnType<typeof openDb>, selector: string): JobRow | null {
	const s = selector.trim();
	if (!s) return null;

	// Rank selector: "3" or "#3" (1-based index into data/exports/ranked.json shortlist).
	const rankMatch = s.match(/^#?(\d{1,4})$/);
	if (rankMatch) {
		const ranked = loadRanked();
		const entry = ranked?.shortlist?.[Number(rankMatch[1]) - 1];
		if (entry) {
			const row = db.query<JobRow, [string]>("SELECT * FROM jobs WHERE id = ?").get(entry.id);
			if (row) return row;
		}
	}

	const direct = findJobBySelector(db, s);
	if (direct) return direct;

	// Ad-hoc URL: insert a manual record so it can flow through /apply.
	if (/^https?:\/\//i.test(s)) {
		let host = "";
		try {
			host = new URL(s).hostname.replace(/^www\./, "");
		} catch {
			// ignore
		}
		upsertJobs(db, [
			{
				source: "manual",
				source_id: s,
				source_url: s,
				apply_url: s,
				company: host || "Manual posting",
				title: `Manual application — ${host || s}`,
				category: "job",
				raw: { url: s, added_manually: true },
			},
		]);
		return findJobBySelector(db, s);
	}
	return null;
}

function packetDirFor(jobId: string): string {
	return path.join(EXPORT_DIR, "applications", jobId);
}

export interface PageInfo {
	url: string;
	title: string;
	text: string;
}

/** Read the page snapshot the agent saved from the Browser widget: { url, title, text } (text also accepted as body). */
export function readPageFile(file: string): PageInfo {
	const abs = path.isAbsolute(file) ? file : path.resolve(process.cwd(), file);
	if (!existsSync(abs)) throw new Error(`Page snapshot file not found: ${abs}`);
	let parsed: any;
	try {
		parsed = JSON.parse(readFileSync(abs, "utf8"));
	} catch (err) {
		throw new Error(`Page snapshot is not valid JSON (${abs}): ${err instanceof Error ? err.message : String(err)}`);
	}
	return {
		url: String(parsed?.url ?? ""),
		title: String(parsed?.title ?? ""),
		text: String(parsed?.text ?? parsed?.body ?? ""),
	};
}

function jdText(job: JobRow, bodyOverride?: string, titleOverride?: string, companyOverride?: string): string {
	const lines = [
		`Title: ${titleOverride ?? job.title}`,
		`Company: ${companyOverride ?? job.company ?? ""}`,
		`Location: ${job.location ?? ""}${job.work_mode ? ` (${job.work_mode})` : ""}`,
		`Category: ${job.category ?? ""}`,
		`Compensation: ${job.compensation ?? ""}`,
		`Eligibility: ${job.eligibility ?? ""}`,
		`Batch: ${job.batch ?? ""}`,
		`Experience: ${job.experience_level ?? ""}`,
		`Skills field: ${job.skills_json ?? ""}`,
		`Deadline: ${job.deadline ?? ""}`,
		`Apply URL: ${job.apply_url ?? job.source_url ?? ""}`,
		"",
		"--- Job description ---",
		"",
		(bodyOverride ?? job.description?.trim()) || "(No description captured — use the apply page text.)",
	];
	return lines.join("\n") + "\n";
}

function runResumeTailor(job: JobRow, packetDir: string, jdPath: string): { ok: boolean; pdf: string; error?: string } {
	const tailorScript = path.join(ROOT, "resume", "tailor.ts");
	const pdf = path.join(packetDir, "resume.pdf");
	const proc = Bun.spawnSync(
		[
			"bun",
			tailorScript,
			"--jd",
			jdPath,
			"--slug",
			"resume",
			"--out-dir",
			packetDir,
			"--company",
			clean(job.company) || "",
			"--role",
			clean(job.title),
		],
		{ stdout: "pipe", stderr: "pipe", cwd: ROOT },
	);
	if (proc.exitCode !== 0) {
		return { ok: false, pdf, error: proc.stderr.toString() || proc.stdout.toString() };
	}
	return { ok: true, pdf };
}

export interface JobSummary {
	id: string;
	title: string;
	company: string | null;
	category: string | null;
	location: string | null;
	work_mode: string | null;
	compensation: string | null;
	source: string;
	apply_url: string | null;
	source_url: string | null;
	status: string;
}

export interface ResolvedTarget {
	ok: boolean;
	url: string;
	job: JobSummary;
	has_description: boolean;
	packet_dir: string;
}

function summarize(job: JobRow, overrides: Partial<{ title: string; company: string | null }> = {}): JobSummary {
	return {
		id: job.id,
		title: overrides.title ?? job.title,
		company: overrides.company !== undefined ? overrides.company : job.company,
		category: job.category,
		location: job.location,
		work_mode: job.work_mode,
		compensation: job.compensation,
		source: job.source,
		apply_url: job.apply_url,
		source_url: job.source_url,
		status: job.status,
	};
}

/** Resolve a rank / job id / URL to the job record and the URL to open in the Browser widget. */
export function resolveTarget(selector: string): ResolvedTarget {
	const db = openDb();
	const job = resolveJob(db, selector);
	if (!job) {
		throw new Error(
			`No job found for selector "${selector}". Try a rank number from data/exports/ranked.json (e.g. /apply 3), a job id, or a full URL.`,
		);
	}
	const url = job.apply_url || job.source_url;
	if (!url) throw new Error(`Job ${job.id} has no apply_url/source_url.`);
	return {
		ok: true,
		url,
		job: summarize(job),
		has_description: (job.description ?? "").trim().length >= 200,
		packet_dir: packetDirFor(job.id),
	};
}

export interface PreparedApply {
	ok: boolean;
	job: JobSummary;
	page: { url: string; title: string };
	packet_dir: string;
	resume_pdf: string | null;
	resume_rel_path: string;
	jd_file: string;
	next: string;
}

/**
 * Build the application packet for a job: JD text + job-tailored resume PDF.
 * The agent opens the job URL in the Browser widget, saves the page snapshot
 * ({ url, title, text }) and passes it with --page-file.
 */
export async function prepareApplication(selector: string, opts: { pageFile?: string } = {}): Promise<PreparedApply> {
	const db = openDb();
	const job = resolveJob(db, selector);
	if (!job) {
		throw new Error(
			`No job found for selector "${selector}". Try a rank number from data/exports/ranked.json (e.g. /apply 3), a job id, or a full URL.`,
		);
	}
	if (job.status === "closed") {
		throw new Error(
			`Job ${job.id} (${job.title}) is marked closed/removed. It is hidden from the Jobs panel; apply to another job.`,
		);
	}
	const url = job.apply_url || job.source_url;
	if (!url) throw new Error(`Job ${job.id} has no apply_url/source_url.`);

	const snapshot = opts.pageFile ? readPageFile(opts.pageFile) : null;
	const pageUrl = snapshot?.url || url;
	const pageTitle = snapshot?.title || "";
	const pageText = (snapshot?.text || "").slice(0, 12000).trim();

	const looksLikeLoginWall =
		pageText.length < 700 && /login|sign in|log in|signin/i.test(`${pageTitle} ${pageText}`);
	if (looksLikeLoginWall) {
		throw new Error(
			`The page at ${pageUrl} looks like a login wall. Ask the user to sign in in the Browser panel on the right, wait for them to hand back, then re-read the page.`,
		);
	}

	const storedDesc = (job.description ?? "").trim();
	const usePageText = pageText.length > 200 && (job.source === "manual" || storedDesc.length < 200);
	const jdBody = usePageText ? pageText : storedDesc;

	// For a bare link, improve the record with the page title/company.
	let jobTitle = job.title;
	let jobCompany = job.company;
	if (job.source === "manual" && pageTitle) {
		const pageHeading = clean(pageTitle)
			.replace(/\s*[|\-–—]\s*(careers?|jobs?|hiring|apply|join us|talent).*$/i, "")
			.trim();
		if (pageHeading && !/^(recruit\d*|job board|careers?|home)$/i.test(pageHeading)) {
			jobTitle = pageHeading.slice(0, 120);
			if (!jobCompany || jobCompany.includes(".") || jobCompany === "Manual posting") jobCompany = pageHeading;
		}
		db.query("UPDATE jobs SET title = ?, company = ?, description = ?, updated_at = ? WHERE id = ?").run(
			jobTitle,
			jobCompany,
			(jdBody || storedDesc).slice(0, 20_000),
			nowIso(),
			job.id,
		);
	}

	// Build the application packet: JD text + tailored resume.
	const packetDir = packetDirFor(job.id);
	mkdirSync(packetDir, { recursive: true });
	const jdPath = path.join(packetDir, "jd.txt");
	writeFileSync(jdPath, jdText({ ...job, title: jobTitle, company: jobCompany }, jdBody || undefined, jobTitle, jobCompany ?? undefined));

	const tailor = runResumeTailor({ ...job, title: jobTitle, company: jobCompany }, packetDir, jdPath);
	const resumePdf = tailor.ok && existsSync(tailor.pdf) ? tailor.pdf : null;
	const resumePath = resumePdf ?? path.join(ROOT, "resume", "resume.pdf");
	const resumeRel = path.relative(ROOT, resumePath);

	const now = nowIso();
	db.query(
		"UPDATE jobs SET status = CASE WHEN status IN ('new','shortlisted') THEN 'prepared' ELSE status END, updated_at = ? WHERE id = ?",
	).run(now, job.id);
	upsertApplication(db, {
		job_id: job.id,
		status: "prepared",
		resume_variant: resumePdf,
		url,
	});
	recordEvent(db, "apply_prepared", job.id, { url, resume: resumePdf, packet: packetDir });

	const prepared: PreparedApply = {
		ok: true,
		job: { ...summarize(job, { title: jobTitle, company: jobCompany }), status: "prepared" },
		page: { url: pageUrl, title: pageTitle },
		packet_dir: packetDir,
		resume_pdf: resumePdf,
		resume_rel_path: resumeRel,
		jd_file: jdPath,
		next:
			`The job page is open in the Pi Roam Browser panel on the right. Inspect it with the Browser tools ` +
			`(read / evaluate / screenshot), fill truthful values from config/profile.json + resume/master.json, upload ` +
			`"${resumeRel}" (project-relative) in the resume field, review, submit, verify the confirmation, then run: ` +
			`bun src/cli.ts record ${job.id} --confirmation "<confirmation text or url>"`,
	};

	writeFileSync(path.join(packetDir, "context.json"), JSON.stringify(prepared, null, 2));
	return prepared;
}

/** Mark a job closed/removed (page 404, posting removed): hidden from the Jobs panel and skipped by ranking. */
export function closeJob(selector: string, reason?: string): Record<string, unknown> {
	const db = openDb();
	const job = resolveJob(db, selector);
	if (!job) throw new Error(`No job found for selector "${selector}".`);
	const now = nowIso();
	db.query("UPDATE jobs SET status = 'closed', updated_at = ? WHERE id = ?").run(now, job.id);
	recordEvent(db, "job_closed", job.id, { reason: reason ?? null });
	return {
		ok: true,
		job_id: job.id,
		title: job.title,
		company: job.company,
		status: "closed",
		reason: reason ?? null,
		closed_at: now,
	};
}

export interface RecordOptions {
	confirmation?: string;
	notes?: string;
	url?: string;
	status?: string;
}

export function recordApplication(selector: string, opts: RecordOptions = {}): Record<string, unknown> {
	const db = openDb();
	const job = resolveJob(db, selector);
	if (!job) throw new Error(`No job found for selector "${selector}".`);
	const now = nowIso();
	const status = opts.status || "applied";
	db.query("UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?").run(status, now, job.id);
	const appId = upsertApplication(db, {
		job_id: job.id,
		status,
		applied_at: now,
		url: opts.url ?? job.apply_url ?? job.source_url,
		confirmation: opts.confirmation ?? null,
		notes: opts.notes ?? null,
		resume_variant: path.join(packetDirFor(job.id), "resume.pdf"),
	});
	recordEvent(db, `application_${status}`, job.id, {
		confirmation: opts.confirmation ?? null,
		notes: opts.notes ?? null,
	});
	return {
		ok: true,
		application_id: appId,
		job_id: job.id,
		title: job.title,
		company: job.company,
		status,
		applied_at: now,
		confirmation: opts.confirmation ?? null,
	};
}
