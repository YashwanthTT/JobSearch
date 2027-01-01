#!/usr/bin/env bun
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { prepareApplication, readApplyTabs, recordApplication, type ApplyBrowserMode } from "./apply";
import { listBrowsers, allBrowserTabs, ensureBrowserPane, navigateTab, currentTabInfo } from "./lib/browser";
import { loadCompanies, loadProfile, loadScoring, loadSourcesConfig } from "./lib/config";
import { getMeta, mergeDuplicateJobs, openDb } from "./lib/db";
import { cleanupData } from "./lib/maintenance";
import { ENV_FILE } from "./lib/env";
import { CONFIG_DIR, DATA_DIR, EXPORT_DIR, ROOT } from "./lib/paths";
import { writeJobsHtml } from "./html";
import { credentialStatus, loginSite, SITE_LOGINS } from "./login";
import { buildDigest, loadRankedFile, printDigest } from "./digest";
import { printRankSummary, rankJobs } from "./rank";
import { printScrapeSummary, runScrape } from "./scrape";
import { installSchedule, scheduleStatus, uninstallSchedule, writeDailyScript } from "./schedule";

interface ParsedArgs {
	positional: string[];
	flags: Record<string, string | boolean | string[]>;
}

function parseArgs(argv: string[]): ParsedArgs {
	const positional: string[] = [];
	const flags: Record<string, string | boolean | string[]> = {};
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg.startsWith("--")) {
			const eq = arg.indexOf("=");
			let key = arg.slice(2, eq === -1 ? undefined : eq);
			let value: string | boolean;
			if (eq !== -1) value = arg.slice(eq + 1);
			else if (argv[i + 1] && !argv[i + 1].startsWith("--")) value = argv[++i];
			else value = true;
			const existing = flags[key];
			if (existing === undefined) flags[key] = value;
			else if (Array.isArray(existing)) existing.push(String(value));
			else flags[key] = [String(existing), String(value)];
		} else {
			positional.push(arg);
		}
	}
	return { positional, flags };
}

function flagList(value: string | boolean | string[] | undefined): string[] {
	if (value === undefined || value === true) return [];
	const values = Array.isArray(value) ? value : [value];
	return values.flatMap((v) => String(v).split(",")).map((s) => s.trim()).filter(Boolean);
}

function flagString(value: string | boolean | string[] | undefined): string | undefined {
	if (value === undefined || value === true) return undefined;
	return Array.isArray(value) ? value[value.length - 1] : value;
}

function usage(): void {
	console.log(`jobs factory CLI — run from ${ROOT}

  bun src/cli.ts daily [--no-browser] [--source ...] [--top 10] [--quiet] [--json]
      One-shot automation: scrape → rank → print ONLY new shortlisted jobs (delta digest).
      Nothing new = a single line (or zero output with --quiet), so daily runs cost ~0 tokens.

  bun src/cli.ts scrape [--source applynest,ats_greenhouse,internshala,unstop,naukri] [--no-browser] [--verbose]
      Scrape enabled job sources, dedupe into data/jobs.db (no duplicate openings), age out stale ones.

  bun src/cli.ts rank [--top 10] [--all] [--peek] [--json]
      Score & rank paid internships (> ₹20,000/month). Default prints ONLY jobs new since
      the last digest; --all prints the full top list. Writes data/exports/ranked.* + digest.*

  bun src/cli.ts digest [--top 10] [--peek] [--json]
      Print the delta digest from the last ranking without re-ranking (marks items as seen).

  bun src/cli.ts apply <rank|id|url> [--pane] [--reuse]
      Opens THIS job in its own labeled browser tab (or its own browser pane with --pane) so
      every application stays visible and identifiable; builds the packet and prints key/tab.

  bun src/cli.ts tabs [--json]
      List every application's dedicated browser tab/pane with status and liveness.

  bun src/cli.ts dedupe
      Re-run the duplicate-opening merge (company + normalized title; locations merged).

  bun src/cli.ts cleanup [--days 14] [--vacuum] [--prune-non-internships] [--dry-run] [--json]
      Clean the system: mark interrupted runs, prune old data/raw dumps, optionally drop
      non-internship jobs (keeps applied/prepared/closed), optimize/vacuum the SQLite DB.

  bun src/cli.ts schedule [--install|--uninstall|--status] [--time 08:00]
      Generate ops/daily.sh + install a macOS launchd daily job for 'daily --no-browser'.

  bun src/cli.ts dashboard [--no-open]
      Generate data/exports/jobs.html (all jobs viewer with search/filters) and open it in the
      right-side terminal-browser pane unless --no-open is passed.

  bun src/cli.ts login <naukri|linkedin|unstop|internshala|url>
      Log in to a supported job portal using credentials from Jobs/.env. Never prints secrets;
      known domains only; stops on captcha/OTP; deletes the transient browser auth profile.

  bun src/cli.ts record <rank|id> [--confirmation "..."] [--notes "..."] [--status applied]
      Mark the application as submitted and store the confirmation.

  bun src/cli.ts browser-open [url]
      Ensure the right-side terminal-browser pane exists and open/print its browser key + tab.

  bun src/cli.ts sources [--write-doc]
      Show the source registry (websites + fetch methods); --write-doc regenerates docs/SOURCES.md.

  bun src/cli.ts doctor
      Validate config, DB, resume files and browser pane.
`);
}

async function cmdScrape(args: ParsedArgs): Promise<void> {
	const sources = flagList(args.flags.source);
	const skipBrowser = Boolean(args.flags["no-browser"]);
	const result = await runScrape({ sources, skipBrowser });
	if (args.flags.json) {
		console.log(JSON.stringify(result, null, 2));
		return;
	}
	printScrapeSummary(result, { verbose: Boolean(args.flags.verbose) });
}

function cmdRank(args: ParsedArgs): void {
	const output = rankJobs();
	const top = Number(flagString(args.flags.top) ?? 10);
	const limit = Number.isFinite(top) ? top : 10;
	if (args.flags.all) {
		if (args.flags.json) console.log(JSON.stringify(output, null, 2));
		else printRankSummary(output, limit);
		buildDigest(output, undefined, { markSeen: true });
		return;
	}
	const digest = buildDigest(output, undefined, { markSeen: !args.flags.peek });
	printDigest(digest, { limit, json: Boolean(args.flags.json) });
}

function cmdDigest(args: ParsedArgs): void {
	const output = loadRankedFile();
	if (!output) {
		console.error("No data/exports/ranked.json yet — run `bun src/cli.ts rank` first.");
		process.exit(1);
	}
	const top = Number(flagString(args.flags.top) ?? 10);
	const digest = buildDigest(output, undefined, { markSeen: !args.flags.peek });
	printDigest(digest, { limit: Number.isFinite(top) ? top : 10, json: Boolean(args.flags.json) });
}

async function cmdDaily(args: ParsedArgs): Promise<void> {
	const sources = flagList(args.flags.source);
	const skipBrowser = Boolean(args.flags["no-browser"]);
	const quiet = Boolean(args.flags.quiet);
	const asJson = Boolean(args.flags.json);
	const top = Number(flagString(args.flags.top) ?? 10);
	const scrape = await runScrape({ sources, skipBrowser });
	const output = rankJobs();
	const digest = buildDigest(output, undefined, { markSeen: true });
	const totals = scrape.totals ?? { fetched: 0, inserted: 0, updated: 0, unchanged: 0 };
	const failures = scrape.stats.filter((s) => s.status !== "ok");

	if (asJson) {
		console.log(
			JSON.stringify(
				{
					at: new Date().toISOString(),
					scrape: { totals, stale_marked: scrape.stale_marked, failed: failures },
					digest,
				},
				null,
				2,
			),
		);
	} else {
		if (!quiet || totals.inserted > 0 || totals.updated > 0 || failures.length > 0) {
			const ok = scrape.stats.length - failures.length;
			console.log(
				`Scrape: ${ok}/${scrape.stats.length} sources · new ${totals.inserted} · changed ${totals.updated}` +
					(scrape.stale_marked ? ` · stale ${scrape.stale_marked}` : "") +
					(failures.length ? ` · failed ${failures.length}` : ""),
			);
			for (const f of failures) console.log(`  ! ${f.source}: ${f.error}`);
		}
		printDigest(digest, { limit: Number.isFinite(top) ? top : 10, quiet });
	}

	mkdirSync(EXPORT_DIR, { recursive: true });
	writeFileSync(
		path.join(EXPORT_DIR, "last-daily.json"),
		JSON.stringify(
			{
				at: new Date().toISOString(),
				scrape: totals,
				digest: {
					new: digest.new_count,
					shortlisted: digest.totals.shortlisted,
					total: digest.totals.total,
					dropped: digest.dropped_count,
				},
			},
			null,
			2,
		),
	);
}

function cmdTabs(args: ParsedArgs): void {
	const db = openDb();
	const registered = readApplyTabs();
	const live = new Map<string, Set<number>>();
	for (const b of allBrowserTabs()) live.set(b.key, new Set(b.tabs.map((t) => t.id)));
	const rows = Object.values(registered)
		.sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
		.map((rec) => {
			const job = db.query("SELECT status FROM jobs WHERE id = ?").get(rec.job_id) as { status?: string } | null;
			const app = db
				.query("SELECT status, confirmation FROM applications WHERE job_id = ? ORDER BY id DESC LIMIT 1")
				.get(rec.job_id) as { status?: string; confirmation?: string | null } | null;
			return {
				...rec,
				application_status: app?.status ?? job?.status ?? "prepared",
				confirmation: app?.confirmation ?? null,
				alive: live.get(rec.browser_key)?.has(rec.tab_id) ?? false,
			};
		});
	if (args.flags.json) {
		console.log(JSON.stringify(rows, null, 2));
		return;
	}
	if (!rows.length) {
		console.log("No application tabs yet. Run `bun src/cli.ts apply <rank|id|url>` — each job opens in its own labeled tab.");
		return;
	}
	console.log(`Application browser tabs (${rows.length})`);
	for (const r of rows) {
		const mark = r.alive ? "●" : "○";
		const pane = r.pane_block ? ` pane=${r.pane_block}` : "";
		console.log(
			`${mark} [${r.application_status}] ${r.company ?? "?"} — ${r.title.slice(0, 52)}\n   browser=${r.browser_key} tab=${r.tab_id}${pane} · ${r.url}`,
		);
	}
}

function cmdDedupe(): void {
	const db = openDb();
	const mergedNow = mergeDuplicateJobs(db);
	const total = Number((db.query("SELECT COUNT(*) AS n FROM jobs").get() as any)?.n ?? 0);
	const migrated = getMeta(db, "dedupe_merged_v2") ?? "0";
	console.log(`Dedupe: ${total} unique openings stored · merged this pass ${mergedNow} · merged in migration ${migrated}`);
}

function cmdCleanup(args: ParsedArgs): void {
	const db = openDb();
	const scoring = loadScoring();
	const daysRaw = Number(flagString(args.flags.days) ?? scoring.storage?.raw_retention_days ?? 14);
	const keepRaw = Number(flagString(args.flags["keep-latest"]) ?? scoring.storage?.keep_latest_raw_runs ?? 3);
	const maxRaw = Number(flagString(args.flags["max-runs"]) ?? scoring.storage?.max_raw_runs ?? 10);
	const report = cleanupData(db, {
		rawRetentionDays: Number.isFinite(daysRaw) ? daysRaw : 14,
		keepLatestRaw: Number.isFinite(keepRaw) ? keepRaw : 3,
		maxRawRuns: Number.isFinite(maxRaw) ? maxRaw : 10,
		vacuum: Boolean(args.flags.vacuum),
		pruneNonInternships: Boolean(args.flags["prune-non-internships"]),
		dryRun: Boolean(args.flags["dry-run"]),
	});
	if (args.flags.json) {
		console.log(JSON.stringify(report, null, 2));
		return;
	}
	const mb = (n: number) => `${(n / 1_048_576).toFixed(1)} MB`;
	console.log(`Cleanup${args.flags["dry-run"] ? " (dry run)" : ""}`);
	console.log("─".repeat(64));
	console.log(`interrupted runs fixed : ${report.interrupted_runs}`);
	console.log(`raw dirs pruned        : ${report.raw.removed.length} (kept ${report.raw.kept}, freed ${mb(report.raw.freed_bytes)})`);
	if (args.flags["prune-non-internships"]) {
		console.log(`non-internship jobs    : matched ${report.pruned_jobs.matched}, deleted ${report.pruned_jobs.deleted}`);
	}
	console.log(`database size          : ${mb(report.db_size_before)} → ${mb(report.db_size_after)}${report.vacuumed ? " (vacuumed)" : ""}`);
	console.log(`raw data size          : ${mb(report.raw_size_after)}`);
}

async function cmdApply(args: ParsedArgs): Promise<void> {
	const selector = args.positional[0];
	if (!selector) {
		console.error("Usage: bun src/cli.ts apply <rank|id|url> [--pane] [--reuse]");
		process.exit(1);
	}
	const mode: ApplyBrowserMode = args.flags.pane ? "pane" : args.flags.reuse ? "reuse" : "tab";
	const result = await prepareApplication(selector, { mode });
	console.log(`\nPrepared application: ${result.job.title} — ${result.job.company ?? "?"}`);
	console.log(
		`Browser ${result.browser.mode === "pane" ? "pane" : "tab"} : key=${result.browser.key} tab=${result.browser.tab} (${result.browser.reused ? "reused" : "new"}) · ${result.browser.label}`,
	);
	console.log(`Page         : ${result.page.title || "(no title)"}\n               ${result.page.url}`);
	console.log(`Packet       : ${result.packet_dir}`);
	console.log(`Resume PDF   : ${result.resume_pdf ?? "(tailor failed — using master resume)"}`);
	console.log(`\nNext: ${result.next}`);
	console.log("\n---JSON---");
	console.log(JSON.stringify(result, null, 2));
}

function cmdRecord(args: ParsedArgs): void {
	const selector = args.positional[0];
	if (!selector) {
		console.error("Usage: bun src/cli.ts record <rank|id> --confirmation \"...\" [--notes \"...\"]");
		process.exit(1);
	}
	const result = recordApplication(selector, {
		confirmation: flagString(args.flags.confirmation),
		notes: flagString(args.flags.notes),
		url: flagString(args.flags.url),
		status: flagString(args.flags.status) ?? "applied",
	});
	console.log(JSON.stringify(result, null, 2));
}

async function cmdBrowserOpen(args: ParsedArgs): Promise<void> {
	const url = args.positional[0];
	const session = await ensureBrowserPane(url || "about:blank");
	let tabId = session.tabId;
	if (!session.created && url) tabId = await navigateTab(session.browserKey, tabId, url);
	const page = currentTabInfo(session.browserKey, tabId);
	console.log(
		JSON.stringify(
			{
				browser: { key: session.browserKey, tab: tabId, created: session.created },
				block_id: session.blockId,
				page,
			},
			null,
			2,
		),
	);
}

function sourceDocMarkdown(): string {
	const cfg = loadSourcesConfig();
	const companies = loadCompanies();
	const byAts: Record<string, number> = {};
	for (const c of companies) byAts[c.ats] = (byAts[c.ats] ?? 0) + 1;

	const lines: string[] = [];
	lines.push("# Job sources — websites and how we fetch them");
	lines.push("");
	lines.push(
		"_Generated from `config/sources.json` by `bun src/cli.ts sources --write-doc`. This is the single record of every site the factory reads._",
	);
	lines.push("");
	lines.push("## Storage");
	lines.push("");
	lines.push("| What | Where |");
	lines.push("|---|---|");
	lines.push("| Raw scraped payloads (one JSON per line) | `data/raw/<timestamp>/<source>.jsonl` |");
	lines.push("| Normalized + deduped jobs | `data/jobs.db` (SQLite table `jobs`, unique `dedupe_key = company::title`, locations merged) |");
	lines.push("| Run log | `data/jobs.db` (table `runs`) + `data/exports/last-scrape.json` |");
	lines.push("| Daily delta + state | `data/exports/digest.md`, `data/exports/digest.json`, `data/exports/last-daily.json`, DB `digest_seen` |");
	lines.push("| Ranked shortlist (full) | `data/exports/ranked.json`, `data/exports/ranked.md` |");
	lines.push("| Applications + tailored resumes | `data/jobs.db` (`applications`) + `data/exports/applications/<job-id>/` |");
	lines.push("");
	lines.push("## Sources");
	lines.push("");
	lines.push("| Source | Enabled | Method | Where we fetch | Auth | Notes |");
	lines.push("|---|---|---|---|---|---|");
	for (const s of cfg.sources) {
		const where = s.endpoint ?? (s.category_urls ? `${s.category_urls.length} category pages` : s.home);
		const method = s.ats_endpoint ?? s.method ?? "";
		lines.push(
			`| **${s.name}** (\`${s.id}\`) | ${s.enabled ? "✅" : "—"} | ${s.method} | \`${where}\` | ${s.auth_required ? "yes" : "no"} | ${s.notes ?? ""} |`,
		);
	}
	lines.push("");
	lines.push("## Company boards (config/companies.json)");
	lines.push("");
	lines.push("| ATS | Verified companies | Endpoint template |");
	lines.push("|---|---:|---|");
	for (const [ats, count] of Object.entries(byAts).sort((a, b) => b[1] - a[1])) {
		const src = cfg.sources.find((s: any) => s.ats === ats);
		lines.push(`| ${ats} | ${count} | \`${src?.endpoint ?? ""}\` |`);
	}
	lines.push("");
	lines.push("## Fetch + guardrail rules");
	lines.push("");
	lines.push("- Public JSON/HTML endpoints first; company ATS boards polled directly (no browser).");
	lines.push("- Naukri uses the visible right-side `terminal-browser` pane and DOM extraction; the internal `/jobapi/v3/search` returns 406 recaptcha, so it is never called.");
	lines.push("- No captcha bypass, no login automation; captcha/login wall stops the source and is reported.");
 	lines.push("- Politeness delays between requests (per-source `rate_limit_ms`), global parallelism capped for board fetches (4 workers).");
	lines.push("- Raw payloads are saved before normalization; dedupe is by canonical `company::title` (no city) plus same-company apply URL, merging locations and keeping every source reference in `sources_json`. Jobs unseen for 14 days become `stale` and leave the digest.");
	lines.push("- Daily automation: `bun src/cli.ts daily` scrapes, ranks and prints ONLY shortlisted jobs not shown in a previous digest (delta); schedule with `bun src/cli.ts schedule --install`.");
	lines.push("- LinkedIn / Wellfound / YC / Workday per-company are registered as disabled (Tier 2) until a browser-session phase enables them.");
	lines.push("");
	return lines.join("\n");
}

async function cmdLogin(args: ParsedArgs): Promise<void> {
	const target = args.positional[0];
	if (!target) {
		console.error(`Usage: bun src/cli.ts login <${Object.keys(SITE_LOGINS).join("|")}|url>`);
		process.exit(1);
	}
	const result = await loginSite(target);
	console.log(JSON.stringify(result, null, 2));
	if (!result.ok) process.exitCode = 2;
}

async function cmdDashboard(args: ParsedArgs): Promise<void> {
	const res = writeJobsHtml();
	console.log(`HTML dashboard: ${res.file}`);
	console.log(`Jobs: ${res.total} · shortlisted: ${res.shortlisted} · paid internships: ${res.paid}`);
	if (args.flags["no-open"]) return;
	const url = `file://${path.resolve(res.file)}`;
	const session = await ensureBrowserPane(url);
	let tabId = session.tabId;
	if (!session.created) tabId = await navigateTab(session.browserKey, tabId, url);
	console.log(
		JSON.stringify(
			{
				browser: { key: session.browserKey, tab: tabId },
				page: currentTabInfo(session.browserKey, tabId),
			},
			null,
			2,
		),
	);
}

async function cmdSchedule(args: ParsedArgs): Promise<void> {
	if (args.flags.uninstall) {
		console.log(JSON.stringify(await uninstallSchedule(), null, 2));
		return;
	}
	if (args.flags.install) {
		const time = flagString(args.flags.time) ?? "08:00";
		const res = await installSchedule(time);
		console.log(JSON.stringify({ installed: res.ok, ...res }, null, 2));
		if (res.ok) {
			console.log(
				`\nDaily job installed: ${res.time} → ${res.script} (runs \`daily --no-browser --quiet\`, log: ${res.log}).`,
			);
			console.log("Browser sources (Naukri/Indeed/YC/...) still run when you invoke `bun src/cli.ts daily` inside Rex.");
		}
		return;
	}
	if (!args.flags.status) writeDailyScript();
	const status = scheduleStatus();
	console.log(JSON.stringify(status, null, 2));
	if (!args.flags.status) {
		console.log("\nUsage: bun src/cli.ts schedule [--install|--uninstall|--status] [--time 08:00]");
	}
}

function cmdSources(args: ParsedArgs): void {
	const cfg = loadSourcesConfig();
	const companies = loadCompanies();
	console.log("\nSource registry (config/sources.json)\n" + "─".repeat(110));
	for (const s of cfg.sources as any[]) {
		const where = s.endpoint ?? (s.category_urls ? `${s.category_urls.length} category pages` : s.home);
		console.log(`${s.enabled ? "ON " : "off"}  ${String(s.id).padEnd(20)} ${String(s.method).padEnd(34)} ${where}`);
		if (s.ats) console.log(`      companies: ${companies.filter((c) => c.ats === s.ats).length}`);
	}
	console.log(`\nCompanies in config/companies.json: ${companies.length}`);
	if (args.flags["write-doc"]) {
		const docPath = path.join(ROOT, "docs", "SOURCES.md");
		writeFileSync(docPath, sourceDocMarkdown());
		console.log(`Wrote ${docPath}`);
	}
}

function cmdDoctor(): void {
	const checks: [string, boolean, string][] = [];
	const need = ["config/profile.json", "config/sources.json", "config/companies.json", "config/scoring.json", "config/allowlist.json", "resume/master.json", "resume/resume.typ", "resume/resume.pdf"];
	for (const rel of need) checks.push([rel, existsSync(path.join(ROOT, rel)), "file exists"]);

	const profile = loadProfile();
	const scoring = loadScoring();
	const cfg = loadSourcesConfig();
	const companies = loadCompanies();
	checks.push(["profile grad year", Number(profile.education?.grad_year) > 0, `grad ${profile.education?.grad_year}`]);
	checks.push(["enabled sources", (cfg.sources as any[]).some((s) => s.enabled), `${(cfg.sources as any[]).filter((s) => s.enabled).length} enabled`]);
	checks.push(["companies", companies.length > 0, `${companies.length} companies`]);
	checks.push(["scoring threshold", scoring.shortlist_threshold != null, `threshold ${scoring.shortlist_threshold}`]);
	const internCfg = scoring.internship_filter ?? {};
	checks.push([
		"ranking filter",
		internCfg.only_internships !== false,
		`only internships · stipend ≥ ₹${Number(internCfg.min_stipend_monthly ?? 20000).toLocaleString("en-IN")}/month`,
	]);

	// .env guardrails: exists, not world-readable, credentials configured (never print values)
	if (existsSync(ENV_FILE)) {
		const mode = statSync(ENV_FILE).mode & 0o777;
		checks.push([".env", mode === 0o600, `exists · mode ${mode.toString(8)}${mode === 0o600 ? "" : " (recommend chmod 600 .env)"}`]);
		const status = credentialStatus();
		const summary = Object.entries(status)
			.map(([site, s]) => `${site}:${s.ready ? "✓" : "—"}`)
			.join(" ");
		checks.push(["login creds", Object.values(status).some((s) => s.ready), summary || "none"]);
	} else {
		checks.push(["env file", false, ".env missing (create with JOB_EMAIL/JOB_PASSWORD)"]);
	}

	let jobCount = 0;
	try {
		const db = openDb();
		jobCount = Number((db.query("SELECT COUNT(*) AS n FROM jobs").get() as any)?.n ?? 0);
		const integrity = String((db.query("PRAGMA quick_check").get() as any)?.quick_check ?? "unknown");
		const dupKeys = Number(
			((db.query("SELECT COUNT(*) - COUNT(DISTINCT dedupe_key) AS n FROM jobs").get() as any)?.n ?? 0),
		);
		const running = Number((db.query("SELECT COUNT(*) AS n FROM runs WHERE status = 'running'").get() as any)?.n ?? 0);
		const dbSize = existsSync(path.join(DATA_DIR, "jobs.db")) ? statSync(path.join(DATA_DIR, "jobs.db")).size : 0;
		checks.push(["database", existsSync(path.join(DATA_DIR, "jobs.db")), `${jobCount} jobs stored · ${(dbSize / 1_048_576).toFixed(1)} MB`]);
		checks.push(["db integrity", integrity === "ok", integrity]);
		checks.push(["duplicate keys", dupKeys === 0, dupKeys === 0 ? "0 duplicates" : `${dupKeys} duplicate dedupe keys`]);
		checks.push(["interrupted runs", running === 0, running === 0 ? "none pending" : `${running} running (run cleanup)`]);
	} catch (err) {
		checks.push(["database", false, err instanceof Error ? err.message : String(err)]);
	}

	const browsers = listBrowsers();
	checks.push(["browser pane", browsers.browsers.length > 0, browsers.browsers.map((b) => b.key).join(", ") || "none (run browser-open)"]);

	console.log("\nDoctor\n" + "─".repeat(80));
	for (const [name, ok, detail] of checks) console.log(`${ok ? "✓" : "✗"} ${name.padEnd(22)} ${detail}`);
	if (!checks.every(([, ok]) => ok)) process.exitCode = 1;
}

async function main(): Promise<void> {
	const argv = process.argv.slice(2);
	const command = argv[0];
	const args = parseArgs(argv.slice(1));

	switch (command) {
		case "scrape":
			await cmdScrape(args);
			break;
		case "rank":
			cmdRank(args);
			break;
		case "daily":
			await cmdDaily(args);
			break;
		case "digest":
			cmdDigest(args);
			break;
		case "tabs":
			cmdTabs(args);
			break;
		case "dedupe":
			cmdDedupe();
			break;
		case "cleanup":
			cmdCleanup(args);
			break;
		case "schedule":
			await cmdSchedule(args);
			break;
		case "apply":
			await cmdApply(args);
			break;
		case "login":
			await cmdLogin(args);
			break;
		case "dashboard":
			await cmdDashboard(args);
			break;
		case "record":
			cmdRecord(args);
			break;
		case "browser-open":
			await cmdBrowserOpen(args);
			break;
		case "sources":
			cmdSources(args);
			break;
		case "doctor":
			cmdDoctor();
			break;
		case "help":
		case "--help":
		case "-h":
		case undefined:
			usage();
			break;
		default:
			console.error(`Unknown command: ${command}\n`);
			usage();
			process.exit(1);
	}
}

main().catch((err) => {
	console.error(err instanceof Error ? err.message : String(err));
	process.exit(1);
});
