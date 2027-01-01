#!/usr/bin/env bun
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { prepareApplication, recordApplication } from "./apply";
import { listBrowsers, ensureBrowserPane, navigateTab, currentTabInfo } from "./lib/browser";
import { loadCompanies, loadProfile, loadScoring, loadSourcesConfig } from "./lib/config";
import { openDb } from "./lib/db";
import { ENV_FILE } from "./lib/env";
import { CONFIG_DIR, DATA_DIR, ROOT } from "./lib/paths";
import { writeJobsHtml } from "./html";
import { credentialStatus, loginSite, SITE_LOGINS } from "./login";
import { printRankSummary, rankJobs } from "./rank";
import { printScrapeSummary, runScrape } from "./scrape";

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

  bun src/cli.ts scrape [--source applynest,ats_greenhouse,internshala,unstop,naukri] [--no-browser]
      Scrape enabled job sources, save raw JSONL to data/raw/<timestamp>/ and upsert into data/jobs.db.

  bun src/cli.ts rank [--top 10]
      Score & rank paid internships (> ₹20,000/month) against config/profile.json + resume/master.json.
      Writes data/exports/ranked.md and data/exports/ranked.json.

  bun src/cli.ts apply <rank|id|url>
      Open the right-side terminal-browser pane on the apply URL (or any link you give),
      build the application packet (jd.txt + tailored resume.pdf), mark prepared, and print
      browser key/tab + instructions.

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
	printScrapeSummary(result);
}

function cmdRank(args: ParsedArgs): void {
	const output = rankJobs();
	const top = Number(flagString(args.flags.top) ?? 10);
	printRankSummary(output, Number.isFinite(top) ? top : 10);
}

async function cmdApply(args: ParsedArgs): Promise<void> {
	const selector = args.positional[0];
	if (!selector) {
		console.error("Usage: bun src/cli.ts apply <rank|id|url>");
		process.exit(1);
	}
	const result = await prepareApplication(selector);
	console.log(`\nPrepared application: ${result.job.title} — ${result.job.company ?? "?"}`);
	console.log(`Browser pane : key=${result.browser.key} tab=${result.browser.tab} (created=${result.browser.created})`);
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
	lines.push("| Normalized + deduped jobs | `data/jobs.db` (SQLite table `jobs`, unique `dedupe_key`) |");
	lines.push("| Run log | `data/jobs.db` (table `runs`) + `data/exports/last-scrape.json` |");
	lines.push("| Ranked shortlist | `data/exports/ranked.json`, `data/exports/ranked.md` |");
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
		checks.push(["database", existsSync(path.join(DATA_DIR, "jobs.db")), `${jobCount} jobs stored`]);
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
