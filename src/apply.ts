import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
	allBrowserTabs,
	currentTabInfo,
	ensureBrowserPane,
	evalJson,
	labelTab,
	navigateTab,
	openBrowserPaneForJob,
	openTabInBrowser,
} from "./lib/browser";
import { openDb, findJobBySelector, nowIso, recordEvent, upsertApplication, upsertJobs } from "./lib/db";
import { sleep } from "./lib/http";
import { APPLY_TABS_PATH, EXPORT_DIR, ROOT, STATE_DIR } from "./lib/paths";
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

export type ApplyBrowserMode = "tab" | "pane" | "reuse";

export interface ApplyTabRecord {
	job_id: string;
	company: string | null;
	title: string;
	url: string;
	browser_key: string;
	tab_id: number;
	pane_block?: string | null;
	mode: ApplyBrowserMode;
	created_at: string;
	updated_at: string;
}

/** Registry of the browser tab/pane dedicated to each job application (.state/apply-tabs.json). */
export function readApplyTabs(): Record<string, ApplyTabRecord> {
	if (!existsSync(APPLY_TABS_PATH)) return {};
	try {
		return JSON.parse(readFileSync(APPLY_TABS_PATH, "utf8")) as Record<string, ApplyTabRecord>;
	} catch {
		return {};
	}
}

export function writeApplyTabs(tabs: Record<string, ApplyTabRecord>): void {
	mkdirSync(STATE_DIR, { recursive: true });
	writeFileSync(APPLY_TABS_PATH, JSON.stringify(tabs, null, 2));
}

function registerApplyTab(record: ApplyTabRecord): void {
	const tabs = readApplyTabs();
	tabs[record.job_id] = record;
	writeApplyTabs(tabs);
}

/** Is the recorded browser tab still present in the live browser? */
function liveTabFor(record: ApplyTabRecord | undefined): ApplyTabRecord | null {
	if (!record) return null;
	const live = allBrowserTabs().find((b) => b.key === record.browser_key);
	if (!live) return null;
	return live.tabs.some((t) => t.id === record.tab_id) ? record : null;
}

export function applyTabLabel(job: { company?: string | null; title: string }): string {
	const co = clean(job.company) || "Unknown";
	return `Apply · ${co} — ${clean(job.title).slice(0, 48)}`;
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
	browser: { key: string; tab: number; created: boolean; mode: ApplyBrowserMode; reused: boolean; label: string };
	page: { url: string; title: string };
	packet_dir: string;
	resume_pdf: string | null;
	jd_file: string;
	next: string;
}

export async function prepareApplication(
	selector: string,
	opts: { mode?: ApplyBrowserMode } = {},
): Promise<PreparedApply> {
	const db = openDb();
	const job = resolveJob(db, selector);
	if (!job) {
		throw new Error(
			`No job found for selector "${selector}". Try a rank number from data/exports/ranked.json (e.g. /apply 3), a job id, or a full URL.`,
		);
	}
	const url = job.apply_url || job.source_url;
	if (!url) throw new Error(`Job ${job.id} has no apply_url/source_url.`);

	// 1. Open (or reuse) THIS job's own browser tab/pane, so every application stays visible.
	const mode: ApplyBrowserMode = opts.mode ?? "tab";
	const label = applyTabLabel(job);
	const registry = readApplyTabs();
	const recorded = registry[job.id];
	const liveRecord = liveTabFor(recorded);
	let browserKey: string;
	let tabId: number;
	let created = false;
	let reused = false;
	let paneBlock: string | null = recorded?.pane_block ?? null;
	let finalMode = mode;

	if (mode === "reuse") {
		const session = await ensureBrowserPane(url);
		browserKey = session.browserKey;
		tabId = session.tabId;
		if (!session.created) tabId = await navigateTab(browserKey, tabId, url);
		created = session.created;
		finalMode = "reuse";
	} else if (liveRecord && liveRecord.mode !== "reuse") {
		// Same job re-opened: focus its existing tab instead of creating another.
		browserKey = liveRecord.browser_key;
		tabId = await navigateTab(browserKey, liveRecord.tab_id, url);
		paneBlock = liveRecord.pane_block ?? null;
		finalMode = liveRecord.mode;
		reused = true;
	} else if (mode === "pane") {
		const pane = await openBrowserPaneForJob(url, label);
		browserKey = pane.browserKey;
		tabId = pane.tabId;
		paneBlock = pane.blockId ?? null;
		created = true;
		finalMode = "pane";
	} else {
		// Default: one new tab per job inside the right-side browser pane.
		const session = await ensureBrowserPane("about:blank");
		browserKey = session.browserKey;
		if (session.created) {
			tabId = await navigateTab(browserKey, session.tabId, url);
			created = true;
		} else {
			tabId = await openTabInBrowser(browserKey, url);
			created = true;
		}
		finalMode = "tab";
	}

	const nowStamp = nowIso();
	registerApplyTab({
		job_id: job.id,
		company: job.company,
		title: job.title,
		url,
		browser_key: browserKey,
		tab_id: tabId,
		pane_block: paneBlock,
		mode: finalMode,
		created_at: recorded?.created_at ?? nowStamp,
		updated_at: nowStamp,
	});
	upsertApplication(db, {
		job_id: job.id,
		status: "prepared",
		url,
		browser_key: browserKey,
		browser_tab: tabId,
		browser_pane: paneBlock,
	});

	await sleep(1200);
	await waitForPageReady(browserKey, tabId);
	const page = currentTabInfo(browserKey, tabId) ?? { url, title: "" };
	labelTab(browserKey, tabId, label);

	// For a link the user pasted (or a job with no stored description), read the visible page text as the JD.
	let pageText = "";
	try {
		pageText = String(
			evalJson<string>(browserKey, tabId, "JSON.stringify((document.body.innerText||'').slice(0, 12000))"),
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
		browser: { key: browserKey, tab: tabId, created, mode: finalMode, reused, label },
		page,
		packet_dir: packetDir,
		resume_pdf: resumePdf,
		jd_file: jdPath,
		next:
			`Use terminal-browser action --browser ${browserKey} --tab ${tabId} -- snapshot to inspect the page. ` +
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
