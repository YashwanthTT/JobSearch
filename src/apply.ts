import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { currentTabInfo, ensureBrowserPane, evalJson, navigateTab } from "./lib/browser";import { openDb, findJobBySelector, nowIso, recordEvent, upsertApplication, upsertJobs } from "./lib/db";
import { sleep } from "./lib/http";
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

async function waitForPageReady(browserKey: string, tabId: number, timeoutMs = 10_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		try {
			const ready = evalJson<string>(browserKey, tabId, "document.readyState");
			if (ready === "complete") return;
		} catch {
			// page still navigating
		}
		await sleep(500);
	}
}

function packetDirFor(jobId: string): string {
	return path.join(EXPORT_DIR, "applications", jobId);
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

export interface PreparedApply {
	ok: boolean;
	job: {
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
	};
	browser: { key: string; tab: number; created: boolean };
	page: { url: string; title: string };
	packet_dir: string;
	resume_pdf: string | null;
	jd_file: string;
	next: string;
}

export async function prepareApplication(selector: string): Promise<PreparedApply> {
	const db = openDb();
	const job = resolveJob(db, selector);
	if (!job) {
		throw new Error(
			`No job found for selector "${selector}". Try a rank number from data/exports/ranked.json (e.g. /apply 3), a job id, or a full URL.`,
		);
	}
	const url = job.apply_url || job.source_url;
	if (!url) throw new Error(`Job ${job.id} has no apply_url/source_url.`);

	// 1. Ensure the right-side browser pane and open the application page.
	const session = await ensureBrowserPane(url);
	let tabId = session.tabId;
	if (!session.created) tabId = await navigateTab(session.browserKey, tabId, url);
	await sleep(1200);
	await waitForPageReady(session.browserKey, tabId);
	const page = currentTabInfo(session.browserKey, tabId) ?? { url, title: "" };

	// For a link the user pasted (or a job with no stored description), read the visible page text as the JD.
	let pageText = "";
	try {
		pageText = String(
			evalJson<string>(session.browserKey, tabId, "JSON.stringify((document.body.innerText||'').slice(0, 12000))"),
		).trim();
	} catch {
		pageText = "";
	}
	const looksLikeLoginWall = pageText.length < 700 && /login|sign in|log in|signin/i.test(`${page.title} ${pageText}`);
	const storedDesc = (job.description ?? "").trim();
	const usePageText =
		!looksLikeLoginWall && pageText.length > 200 && (job.source === "manual" || storedDesc.length < 200);
	const jdBody = usePageText ? pageText : storedDesc;

	// For a bare link, improve the record with the page title/company.
	let jobTitle = job.title;
	let jobCompany = job.company;
	if (job.source === "manual") {
		const pageTitle = clean(page.title)
			.replace(/\s*[|\-–—]\s*(careers?|jobs?|hiring|apply|join us|talent).*$/i, "")
			.trim();
		if (pageTitle && !/^(recruit\d*|job board|careers?|home)$/i.test(pageTitle)) jobTitle = pageTitle.slice(0, 120);
		if (!jobCompany || jobCompany.includes(".") || jobCompany === "Manual posting") jobCompany = pageTitle || jobCompany;
		db.query("UPDATE jobs SET title = ?, company = ?, description = ?, updated_at = ? WHERE id = ?").run(
			jobTitle,
			jobCompany,
			(jdBody || storedDesc).slice(0, 20_000),
			nowIso(),
			job.id,
		);
	}

	// 2. Build the application packet: JD text + tailored resume.
	const packetDir = packetDirFor(job.id);
	mkdirSync(packetDir, { recursive: true });
	const jdPath = path.join(packetDir, "jd.txt");
	writeFileSync(jdPath, jdText(job, jdBody || undefined, jobTitle, jobCompany ?? undefined));

	const tailor = runResumeTailor({ ...job, title: jobTitle, company: jobCompany }, packetDir, jdPath);
	const resumePdf = tailor.ok && existsSync(tailor.pdf) ? tailor.pdf : null;

	const now = nowIso();
	db.query("UPDATE jobs SET status = CASE WHEN status IN ('new','shortlisted') THEN 'prepared' ELSE status END, updated_at = ? WHERE id = ?").run(
		now,
		job.id,
	);
	upsertApplication(db, {
		job_id: job.id,
		status: "prepared",
		resume_variant: resumePdf,
		url,
	});
	recordEvent(db, "apply_prepared", job.id, { url, resume: resumePdf, packet: packetDir });

	const prepared: PreparedApply = {
		ok: true,
		job: {
			id: job.id,
			title: jobTitle,
			company: jobCompany,
			category: job.category,
			location: job.location,
			work_mode: job.work_mode,
			compensation: job.compensation,
			source: job.source,
			apply_url: job.apply_url,
			source_url: job.source_url,
			status: "prepared",
		},
		browser: { key: session.browserKey, tab: tabId, created: session.created },
		page,
		packet_dir: packetDir,
		resume_pdf: resumePdf,
		jd_file: jdPath,
		next:
			`Use terminal-browser action --browser ${session.browserKey} --tab ${tabId} -- snapshot to inspect the page. ` +
			`Fill using config/profile.json + resume/master.json, upload ${resumePdf ?? "resume/resume.pdf"}, submit, then run: ` +
			`bun src/cli.ts record ${job.id} --confirmation "<confirmation text or url>"`,
	};

	writeFileSync(path.join(packetDir, "context.json"), JSON.stringify(prepared, null, 2));
	return prepared;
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
