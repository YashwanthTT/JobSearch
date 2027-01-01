#!/usr/bin/env bun
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { closeJob, prepareApplication, recordApplication, resolveTarget } from "./apply";
import { autofillScript } from "./autofill";
import { loadCompanies, loadProfile, loadScoring, loadSourcesConfig } from "./lib/config";
import { openDb } from "./lib/db";
import { ENV_FILE } from "./lib/env";
import { DATA_DIR, EXPORT_DIR, ROOT, STATE_DIR } from "./lib/paths";
import { credentialStatus, loginSite, SITE_LOGINS } from "./login";
import { printRankSummary, rankJobs } from "./rank";
import { browserPlan, ingestBrowserCapture, printScrapeSummary, readCaptureFile, runScrape } from "./scrape";
import { widgetJobDetail, widgetRefresh, widgetSnapshot } from "./widget";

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

  bun src/cli.ts scrape [--source applynest,ats_greenhouse,internshala,unstop] [--no-browser]
      Scrape enabled HTTP(S) job sources, save raw JSONL to data/raw/<timestamp>/ and upsert into data/jobs.db.
      Browser-rendered sources (naukri, indeed, foundit, yc, instahyre, startupjobs, linkedin) are left for the
      Pi Roam Browser widget: the agent runs the jobs-scrape skill, then feeds the capture to 'ingest'.

  bun src/cli.ts browser-plan [--source id]
      Print JSON: the pages the agent should open in the Pi Roam Browser panel for the selected browser sources,
      with the CSS selector to wait for and the JS expression that extracts the cards.

  bun src/cli.ts ingest --source <id> --file <capture.json>
      Ingest a capture collected through the Pi Roam Browser widget ({ pages: [{ url, title, blocked, cards, meta }] })
      into data/raw/<timestamp>/<source>.jsonl + data/jobs.db.

  bun src/cli.ts rank [--top 10]
      Score & rank paid internships (> ₹20,000/month) against config/profile.json + resume/master.json.
      Writes data/exports/ranked.md and data/exports/ranked.json.

  bun src/cli.ts resolve <rank|id|url>
      Resolve a job to its record and the URL to open in the Pi Roam Browser panel (JSON).

  bun src/cli.ts apply <rank|id|url> [--page-file <page.json>]
      Build the application packet (jd.txt + tailored resume.pdf) for the job. Pass the page snapshot the agent
      read from the Browser widget ({ url, title, text }) with --page-file so the JD and title come from the page.

  bun src/cli.ts widget-data | widget-job <id> | widget-refresh | autofill-script
      JSON for the Jobs Factory plugin panel: compact ranked jobs, one job's full details, or an HTTP scrape + rank.

  bun src/cli.ts login <naukri|linkedin|unstop|internshala|url>
      Print the login URL and whether Jobs/.env has credentials (never prints secrets). Sign in inside the
      Pi Roam Browser panel on the right — its session persists per project.

  bun src/cli.ts record <rank|id> [--confirmation "..."] [--notes "..."] [--status applied]
      Mark the application as submitted and store the confirmation.

  bun src/cli.ts close <rank|id|url> [--reason "..."]
      Mark a job closed/removed (page 404, posting taken down): hidden from the Jobs panel and skipped by ranking.

  bun src/cli.ts autofill-script
      Print the page-side autofill script (profile + resume baked in) to evaluate in the Browser panel.

  bun src/cli.ts sources [--write-doc]
      Show the source registry (websites + fetch methods); --write-doc regenerates docs/SOURCES.md.

  bun src/cli.ts doctor
      Validate config, DB, resume files, .env guardrails and browser capture state.
`);
}

async function cmdScrape(args: ParsedArgs): Promise<void> {
	const sources = flagList(args.flags.source);
	const skipBrowser = Boolean(args.flags["no-browser"]);
	const result = await runScrape({ sources, skipBrowser });
	printScrapeSummary(result);
}

async function cmdBrowserPlan(args: ParsedArgs): Promise<void> {
	const sources = flagList(args.flags.source);
	console.log(JSON.stringify(browserPlan(sources.length ? sources : undefined), null, 2));
}

async function cmdIngest(args: ParsedArgs): Promise<void> {
	const source = flagString(args.flags.source) ?? args.positional[0];
	const file = flagString(args.flags.file) ?? args.positional[1];
	if (!source || !file) {
		console.error("Usage: bun src/cli.ts ingest --source <id> --file <capture.json>");
		process.exit(1);
	}
	const capture = readCaptureFile(file);
	const result = ingestBrowserCapture(source, capture);
	console.log("\nIngest summary");
	console.log("─".repeat(74));
	console.log(
		`${"source".padEnd(22)} ${"status".padEnd(8)} ${"fetched".padStart(7)} ${"new".padStart(6)} ${"updated".padStart(7)} ${"ms".padStart(7)}`,
	);
	const s = result.stats;
	console.log(
		`${s.source.padEnd(22)} ${s.status.padEnd(8)} ${String(s.fetched).padStart(7)} ${String(s.inserted).padStart(6)} ${String(s.updated).padStart(7)} ${String(s.duration_ms ?? 0).padStart(7)}`,
	);
	console.log(`\nRaw data: ${result.raw_dir}`);
	console.log("Next: bun src/cli.ts rank");
}

function cmdRank(args: ParsedArgs): void {
	const output = rankJobs();
	const top = Number(flagString(args.flags.top) ?? 10);
	printRankSummary(output, Number.isFinite(top) ? top : 10);
}

async function cmdResolve(args: ParsedArgs): Promise<void> {
	const selector = args.positional[0];
	if (!selector) {
		console.error("Usage: bun src/cli.ts resolve <rank|id|url>");
		process.exit(1);
	}
	console.log(JSON.stringify(resolveTarget(selector), null, 2));
}

async function cmdApply(args: ParsedArgs): Promise<void> {
	const selector = args.positional[0];
	if (!selector) {
		console.error("Usage: bun src/cli.ts apply <rank|id|url> [--page-file <page.json>]");
		process.exit(1);
	}
	const pageFile = flagString(args.flags["page-file"]);
	const result = await prepareApplication(selector, { pageFile });
	console.log(`\nPrepared application: ${result.job.title} — ${result.job.company ?? "?"}`);
	console.log(`Page         : ${result.page.title || "(no title)"}\n               ${result.page.url}`);
	console.log(`Packet       : ${result.packet_dir}`);
	console.log(`Resume PDF   : ${result.resume_pdf ?? "(tailor failed — using master resume)"}`);
	console.log(`Resume upload: ${result.resume_rel_path} (project-relative, for the Browser tool 'upload')`);
	console.log(`\nNext: ${result.next}`);
	console.log("\n---JSON---");
	console.log(JSON.stringify(result, null, 2));
}

async function cmdWidgetData(): Promise<void> {
	console.log(JSON.stringify(widgetSnapshot()));
}

async function cmdWidgetJob(args: ParsedArgs): Promise<void> {
	const id = args.positional[0];
	if (!id) {
		console.error("Usage: bun src/cli.ts widget-job <job-id>");
		process.exit(1);
	}
	console.log(JSON.stringify(widgetJobDetail(id)));
}

async function cmdWidgetRefresh(): Promise<void> {
	const summary = await widgetRefresh();
	console.log(JSON.stringify(summary));
}

function cmdClose(args: ParsedArgs): void {
	const selector = args.positional[0];
	if (!selector) {
		console.error(`Usage: bun src/cli.ts close <rank|id|url> [--reason "..."]`);
		process.exit(1);
	}
	const result = closeJob(selector, flagString(args.flags.reason));
	console.log(JSON.stringify(result, null, 2));
}

function cmdAutofillScript(): void {
	console.log(autofillScript());
}

function cmdRecord(args: ParsedArgs): void {
	const selector = args.positional[0];
	if (!selector) {
		console.error(`Usage: bun src/cli.ts record <rank|id> --confirmation "..." [--notes "..."]`);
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
	lines.push("| Normalized + deduped jobs | `data/jobs.db` (SQLite table `jobs`, unique `dedupe_key`) |");
	lines.push("| Run log | `data/jobs.db` (table `runs`) + `data/exports/last-scrape.json` |");
	lines.push("| Browser captures (agent-collected) | `.state/captured/<source>.json` |");
	lines.push("| Ranked shortlist | `data/exports/ranked.json`, `data/exports/ranked.md` |");
	lines.push("| Applications + tailored resumes | `data/jobs.db` (`applications`) + `data/exports/applications/<job-id>/` |");
	lines.push("");
	lines.push("## Sources");
	lines.push("");
	lines.push("| Source | Enabled | Method | Where we fetch | Auth | Notes |");
	lines.push("|---|---|---|---|---|---|");
	for (const s of cfg.sources) {
		const where = s.endpoint ?? (s.category_urls ? `${s.category_urls.length} category pages` : s.home);
		lines.push(
			`| **${s.name}** (${s.id}) | ${s.enabled ? "✅" : "—"} | ${s.method} | \`${where}\` | ${s.auth_required ? "yes" : "no"} | ${s.notes ?? ""} |`,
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
	lines.push("- Browser-rendered sources (Naukri, Indeed, Foundit, YC, Instahyre, Startup Jobs, LinkedIn) are visited by the agent through the Pi Roam Browser widget (`forktheseguys__browser__tools__*`, the panel on the right of the chat); `bun src/cli.ts browser-plan` prints the URLs + extraction JS and `bun src/cli.ts ingest` stores the capture.");
	lines.push("- No captcha bypass, no login automation; a captcha/login wall stops the source and is reported. Sign in manually in the Browser panel; its session persists per project.");
	lines.push("- Politeness delays between requests (per-source `rate_limit_ms`), global parallelism capped for board fetches (4 workers).");
	lines.push("- Raw payloads are saved before normalization; dedupe merges cross-source duplicates but keeps every source reference in `sources_json`.");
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
		checks.push(["login creds", Object.values(status).some((s) => s.ready), summary || "none (manual sign-in in Browser panel works)"]);
	} else {
		checks.push(["env file", false, ".env missing (optional — manual sign-in in Browser panel works)"]);
	}

	let jobCount = 0;
	try {
		const db = openDb();
		jobCount = Number((db.query("SELECT COUNT(*) AS n FROM jobs").get() as any)?.n ?? 0);
		checks.push(["database", existsSync(path.join(DATA_DIR, "jobs.db")), `${jobCount} jobs stored`]);
	} catch (err) {
		checks.push(["database", false, err instanceof Error ? err.message : String(err)]);
	}

	const capturedDir = path.join(STATE_DIR, "captured");
	checks.push([
		"browser widget",
		true,
		`Pi Roam Browser panel (forktheseguys.browser): drive with forktheseguys__browser__tools__*; captures in ${existsSync(capturedDir) ? ".state/captured" : ".state/captured (made on first ingest)"}`,
	]);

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
		case "browser-plan":
			await cmdBrowserPlan(args);
			break;
		case "ingest":
			await cmdIngest(args);
			break;
		case "rank":
			cmdRank(args);
			break;
		case "resolve":
			await cmdResolve(args);
			break;
		case "apply":
			await cmdApply(args);
			break;
		case "login":
			await cmdLogin(args);
			break;

		case "close":
			cmdClose(args);
			break;
		case "autofill-script":
			cmdAutofillScript();
			break;
		case "record":
			cmdRecord(args);
			break;
		case "widget-data":
			await cmdWidgetData();
			break;
		case "widget-job":
			await cmdWidgetJob(args);
			break;
		case "widget-refresh":
			await cmdWidgetRefresh();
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
