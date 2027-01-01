---
name: job-search
description: Search and fetch job openings (ApplyNest, Internshala, Unstop, Naukri, Indeed, Foundit, Freshersworld, RemoteOK, Remotive, Jobicy, Himalayas, YC, Wellfound, Instahyre, Startup Jobs, company ATS boards) into the local deduped job database and rank PAID internships (stipend above ₹20,000/month) for Yashwanth (3rd-year/6th-sem B.Tech CSE, 2028 grad) by fit, eligibility, location (Bengaluru or remote/WFH) and freshness, showing only newly shortlisted jobs (delta digest). Use when asked to find/search/scrape/fetch/refresh jobs, rank/score/shortlist jobs, show the daily digest, add/repair a source, or run job search.
---

# Job Search skill (fetch + dedupe + rank + digest)

Run everything from the Jobs project root (`/Users/yashwanth/Developer/Portfolio/Jobs`). Never write outside this root.

## Browser policy (important)

- **Do not open the browser to search/fetch jobs when HTTP works.** All HTTP/API sources (ApplyNest, Internshala, Unstop, company ATS boards, Freshersworld, RemoteOK, Remotive, Jobicy, Himalayas, Wellfound) must be fetched over plain HTTP — never launch `terminal-browser` for them.
- Use the right-side `terminal-browser` pane **only** for sources that cannot be fetched over HTTP (Naukri, Indeed, Foundit, YC, Instahyre, Startup Jobs, LinkedIn) or when the user explicitly asks for an interactive browser search.
- The browser is used **fully for applying** — see the separate `jobApply` skill (`.agents/skills/jobApply/SKILL.md`).
- Never bypass captcha/login walls; stop and report.

## Scope guardrail — all SWE/tech tracks, internships only, paid ≥ ₹20,000/month

- **All SWE/tech roles**: cover SWE/SDE and every sub-domain — AI/ML, Data/Data Science, Cloud/DevOps/Platform/SRE, Cybersecurity/InfoSec/AppSec, QA/Testing/SDET, Mobile (Android/iOS/Flutter), Web/Frontend/Backend/Full-stack, Embedded/IoT, and other software/tech roles. No single track should be omitted.
- **Internships only**: only listings with `category === "internship"` are shortlisted; full-time jobs are always skipped (`not an internship`).
- **Paid only, ≥ ₹20,000/month**: only paid internships whose stipend parses to ≥ ₹20,000/month are shortlisted; unpaid and "stipend not stated" postings are skipped.
- These three rules live in `config/scoring.json` → `internship_filter`. **Never change `only_internships`, `min_stipend_monthly`, or `require_verified_stipend` unless the user explicitly asks.**

## Commands

```bash
bun src/cli.ts daily                       # PREFERRED: fetch → dedupe → rank → delta digest (only new shortlisted jobs)
bun src/cli.ts daily --no-browser --quiet  # headless/cron mode: HTTP-only, zero output when nothing changed
bun src/cli.ts scrape                      # all enabled sources (HTTP + browser-required sources)
bun src/cli.ts scrape --no-browser         # HTTP sources only (fast, ~25s; no browser opened)
bun src/cli.ts scrape --source applynest   # one source (repeatable / comma separated)
bun src/cli.ts scrape --source naukri      # browser-only source (uses right-side browser pane)
bun src/cli.ts scrape --verbose            # per-source table (default is one compact line + only sources with new/errors)
bun src/cli.ts rank                        # DEFAULT: delta digest — prints ONLY jobs newly shortlisted since last digest
bun src/cli.ts rank --top 15               # limit number of new entries printed
bun src/cli.ts rank --all --top 15         # full shortlist top list (only when the user explicitly asks)
bun src/cli.ts rank --peek                 # show delta without marking those jobs as seen
bun src/cli.ts digest                      # reprint delta from the last ranking without re-ranking
bun src/cli.ts dedupe                      # re-run duplicate-opening merge
bun src/cli.ts cleanup --vacuum            # prune old raw dumps, fix interrupted runs, optimize DB
bun src/cli.ts cleanup --prune-non-internships --vacuum  # drop non-internship rows (keeps applied/prepared/closed)
bun src/cli.ts doctor                      # check config/DB/integrity/browser
bun src/cli.ts sources --write-doc         # regenerate docs/SOURCES.md from config/sources.json
```

For a normal "search jobs" request use `bun src/cli.ts daily` (or `daily --no-browser` when the user does not want a browser opened); it fetches, dedupes, ranks and prints only new shortlisted jobs. Use the individual `scrape` / `rank` commands only when the user asks for just one half.

## Output rules (token-light — important)

- Default `scrape` output is one totals line `Scrape: N/M sources ok · fetched · new · changed · unchanged · stale` plus rows only for sources with new/changed jobs or errors. Pass `--verbose` only if the user asks for the full per-source table.
- Default `rank` / `daily` output is a delta digest (one line when nothing is new):

  ```
  Digest: 9513 stored · 134 shortlisted · 0 new — nothing new since last digest.
  ```

  Each new entry line has rank, score, title — company, location, compensation and job id. Seen jobs are tracked in DB table `digest_seen`, so repeated runs **never re-send the same shortlist**.
- After `daily` / `rank`:
  - If it says `0 new — nothing new since last digest`, reply with just that sentence (plus any source errors). Do **not** read `data/exports/ranked.md`, do **not** repeat earlier jobs, do **not** call extra tools.
  - If there are new entries, relay only those entries concisely (rank, score, title — company, location/mode, **stipend/compensation**, id). Mention the user can apply with the `jobApply` skill.
  - Use `--all` only when the user asks for the full current shortlist; otherwise full details stay in `data/exports/ranked.md` / `ranked.json`. `data/exports/digest.md` is small and has reasons/gaps/skills for new entries.
- After `scrape`: report the compact summary line, any source errors, and raw data dir; suggest `daily` or `rank`. Never dump the whole job database or repeat previously shown results.
- If a browser-required source stops on a captcha/login wall, report the exact message and tell the user to resolve it in the browser pane on the right, then re-run `bun src/cli.ts scrape --source <id>`.

## No duplicate openings across days

- Dedupe key is canonical **`company::title`** (legal suffixes stripped, title lowercased/normalized, intern/remote/location tags stripped) — **not** city-specific. The same opening posted in Bengaluru, Hyderabad and Remote merges into ONE row whose `location` lists all locations (`A | B | C`).
- Extra matches: same apply URL at the same company, and same `source + source_id` (catches title edits / cross-board variations).
- Existing DB duplicates were merged by migration (`bun src/cli.ts dedupe` re-runs the merge safely).
- Jobs not seen in scrapes for `staleness.stale_after_days` (default 14, `config/scoring.json`) are marked `stale` and skipped in ranking; if they reappear they become `new` again. Aging is per-source, so a headless `--no-browser` run never stales browser-only sources.
- `upsertJobs` reports `inserted` (new), `updated` (meaningful change only) and `unchanged` (seen again, nothing changed) — a daily repeat scrape is mostly `unchanged`.
- Matching signals: canonical company+title key, same `source+source_id`, same canonical apply URL at the same company (tracking params stripped), and same normalized description hash at the same company (long descriptions only).
- **Internship-only ingestion**: `scoring.ingest.only_internships` (default true) filters non-internships at fetch time (raw `filtered` count in scrape stats) so the DB stays small and ranking fast. Toggle only if the user asks to store full-time roles too.

## What gets scraped (registry: `config/sources.json`, human doc: `docs/SOURCES.md`)

| Source id | Method | Connector |
|---|---|---|
| `applynest` | Public JSON API `api.applynest.in/api/public/opportunities` — every listing, ~360 (HTTP, no browser) | `src/connectors/applynest.ts` |
| `ats_greenhouse` | Company ATS boards JSON `boards-api.greenhouse.io/v1/boards/{slug}/jobs` (~26 companies, HTTP) | `src/connectors/ats.ts` |
| `ats_lever` | `api.lever.co/v0/postings/{slug}?mode=json` (Meesho, CRED, Paytm, FamPay, HTTP) | `src/connectors/ats.ts` |
| `ats_ashby` | `api.ashbyhq.com/posting-api/job-board/{slug}` (~22 companies, HTTP) | `src/connectors/ats.ts` |
| `ats_smartrecruiters` | `api.smartrecruiters.com/v1/companies/{slug}/postings` (Swiggy, Freshworks, Unacademy, HTTP) | `src/connectors/ats.ts` |
| `internshala` | 12 category pages, server-rendered HTML cards (HTTP) | `src/connectors/internshala.ts` |
| `unstop` | Public API `unstop.com/api/public/opportunity/search-result?opportunity=internships` — recent pages, tech-filtered (HTTP) | `src/connectors/unstop.ts` |
| `freshersworld` | Server-rendered HTML cards (internship/IT/latest, HTTP) | `src/connectors/freshersworld.ts` |
| `remoteok` | Public JSON API (`remoteok.com/api`, HTTP) | `src/connectors/remoteok.ts` |
| `remotive` | Public JSON API single request (`remotive.com/api/remote-jobs?limit=100`, HTTP; Remotive blocks >2 req/min) | `src/connectors/remotive.ts` |
| `jobicy` | Public JSON API (`jobicy.com/api/v2/remote-jobs?count=100`, HTTP, keyless, last 7 days) | `src/connectors/jobicy.ts` |
| `himalayas` | Public JSON API (`himalayas.app/jobs/api?limit=20`, HTTP, keyless, 24h cache) | `src/connectors/himalayas.ts` |
| `wellfound` | Public role pages over HTTP — embedded Apollo JSON (`__NEXT_DATA__`) | `src/connectors/wellfound.ts` |
| `naukri` | **Browser-required**: right-side `terminal-browser` pane → DOM extraction of `.srp-jobtuple-wrapper` cards | `src/connectors/naukri.ts` |
| `indeed` | **Browser-required**: Indeed India DOM extraction of `div.job_seen_beacon` (5 queries × 2 pages, Bengaluru) | `src/connectors/indeed.ts` |
| `foundit` | **Browser-required**: client-rendered results, `.cardContainer` | `src/connectors/foundit.ts` |
| `yc` | **Browser-required**: YC Work at a Startup cards (`a[href^='/jobs/']`) | `src/connectors/yc.ts` |
| `instahyre` | **Browser-required**: page Angular scope data | `src/connectors/instahyre.ts` |
| `startupjobs` | **Browser-required**: startup.jobs internship cards (`[data-post-id]`, 3 pages) | `src/connectors/startupjobs.ts` |
| `linkedin` | Browser connector implemented but disabled (auth wall); log in manually then enable in `config/sources.json` | `src/connectors/linkedin.ts` |

Disabled/planned (documented in `config/sources.json`): Workable boards, Workday per-company adapters.

## Where data is saved

- **Raw payloads**: `data/raw/<timestamp>/<source>.jsonl` (one JSON per line). Auto-pruned: newer than `storage.raw_retention_days` (14) and at most `storage.max_raw_runs` (10) runs, newest 3 always kept.
- **Normalized + deduped jobs**: SQLite `data/jobs.db` table `jobs` (unique `dedupe_key = company::title`; locations and cross-source duplicates merge and keep `sources_json`).
- **Run log**: DB table `runs` and `data/exports/last-scrape.json`.
- **Daily delta**: `data/exports/digest.md` / `digest.json` + `data/exports/last-daily.json` (DB `digest_seen` tracks what was already shown).
- **Ranked output** (full): `data/exports/ranked.json` (shortlist, stats, filters) + `data/exports/ranked.md` (top 30) — read only when asked.
- **All-jobs HTML viewer**: `data/exports/jobs.html` (auto-regenerated when jobs change; open with `bun src/cli.ts dashboard`).
- **Applications**: handled by the `jobApply` skill — `data/exports/applications/<job-id>/` + DB table `applications` + `.state/apply-tabs.json`.

## Browser-required sources / terminal-browser rules

- Only browser-required sources (the ones marked **Browser-required** above) use the visible browser pane; do not open a browser for HTTP sources.
- Naukri's internal `/jobapi/v3/search` returns HTTP 406 `recaptcha required` — never call it. The connector uses the visible browser pane.
- The dedicated browser pane lives **on the right side of the current Rex shell pane**, created/reused by `src/lib/browser.ts` (`rex split --split=right ... terminal-browser open`) and recorded in `.state/browser.json`.
- HTTP sources run in parallel; browser-required sources share the single pane and run sequentially after them.
- If login is needed, the user logs in manually in the right-side browser pane; the session persists (also for `jobApply`). `.env` + `bun src/cli.ts login` is optional.
- **Never** bypass a captcha/login wall. If a connector throws `Naukri stopped: captcha/login wall`, report it and tell the user to complete the login/captcha in the right pane, then re-run `bun src/cli.ts scrape --source naukri`.
- Do not close the browser pane (`terminal-browser action close` closes the browser — avoid). Use `terminal-browser action done` only when finished.

## Adding / repairing a source

1. Add/edit entry in `config/sources.json` (id, method, endpoint/category_urls/queries, `enabled`, rate limit, notes).
2. Prefer a public HTTP/JSON/HTML endpoint; only implement a browser connector when HTTP is blocked (403/authwall).
3. Implement/update connector in `src/connectors/<name>.ts`, register it in the `CONNECTORS` map in `src/scrape.ts`.
4. Add companies to `config/companies.json` for ATS boards (`name`, `ats`, `slug`, `priority`).
5. Run `bun src/cli.ts scrape --source <id>` and verify counts; then `bun src/cli.ts sources --write-doc`.
6. Never scrape authenticated sites without the user's explicit go-ahead; respect rate limits.

## Ranking: hard filter first — only PAID internships above ₹20,000/month

Configured in `config/scoring.json` → `internship_filter`:

```json
"internship_filter": {
  "only_internships": true,
  "min_stipend_monthly": 20000,
  "require_verified_stipend": true
}
```

A job is skipped unless ALL are true:

1. `category === "internship"` (full-time jobs are skipped: `not an internship`), and the job is not `stale`/`closed`.
2. Stipend text (`compensation`) parses to a monthly INR amount:
   - handles `₹25,000 /month`, `25k - 35k /month`, `₹15,000 - 20,000 /month` (range → uses the maximum), `1.5 LPA` (annual → /12), Indian commas, etc. (`src/lib/stipend.ts`).
   - `Unpaid` → skipped (`unpaid internship`).
   - `Not disclosed` / empty / unparseable → skipped (`stipend not stated (cannot verify > ₹20k)`).
3. Monthly stipend ≥ **₹20,000** (otherwise skipped: `stipend ₹X/month below ₹20,000`).

Passing jobs get a reason line like `Paid internship: 25k - 35k / month`.

### Scoring (`config/scoring.json`)

Weighted 0–100 from profile in `config/profile.json` + `resume/master.json`:

| Factor | Weight | What it checks |
|---|---|---|
| role | 30 | Title/skills/description match tech role keywords (SWE, AI/ML, data, cloud, DevOps, security, QA, mobile, tech support…); excludes non-tech titles |
| skills | 30 | Overlap with resume skills (Python, TypeScript, React, Node, AWS, Docker, K8s, Terraform, PostgreSQL, Redis, LLM APIs, AI agents, …) |
| seniority | 15 | Skips Senior/Staff/Principal/Manager/Architect titles; rejects >2 years experience; rewards intern/fresher/trainee/graduate/junior |
| location | 15 | Full for Bengaluru/Bangalore (any mode) and pure Remote/WFH; skips onsite roles outside Bengaluru; penalizes "remote" pinned to non-India cities |
| freshness | 5 | ≤7 days full, decays to 60 days; unknown date neutral |
| source | 5 | Company ATS boards > ApplyNest > Internshala/Unstop/Naukri |

Other hard skips: senior/manager title, non-tech title, batch years excluding 2027/2028, >2 years experience, onsite outside Bengaluru, deadline passed, **suspicious/fraud postings** (fee/deposit/WhatsApp-Telegram-only signals via `fraud_filter` in `config/scoring.json`), and startup-board listings without a company name. Trusted startup boards (YC, Wellfound, Instahyre, Startup Jobs) get a confidence boost and a `Verified startup board` reason; company ATS apply links get a `Company ATS/careers link` reason. Shortlist threshold: `shortlist_threshold` (55).

Ranking writes/updates:

- `data/exports/ranked.md` / `ranked.json` — full shortlist + stats + filters
- `data/exports/digest.md` / `digest.json` — delta (new shortlisted jobs only)
- `data/exports/jobs.html` — all-jobs viewer
- DB `jobs.score`, `jobs.verdict` (`shortlisted` / `skip`), `jobs.reasons_json`, `jobs.gaps_json`, `jobs.ranked_at`

Tune only with the user's agreement:
- `config/scoring.json` — weights, keywords, threshold, `internship_filter`, `staleness`, `digest`, source confidence
- `config/profile.json` — preferred locations, remote rules, grad year
- Skills come from `resume/master.json` (edit resume there → re-rank picks it up)

### Ranking notes

- Do not invent or alter job data during ranking; the deterministic script is the source of truth.
- If a stipend looks mis-parsed, inspect the job's `compensation` in `data/jobs.db` / `data/exports/ranked.json`; adjust `src/lib/stipend.ts` only if a real pattern is missed.
- If 0 jobs are shortlisted, run `bun src/cli.ts scrape --no-browser` first or check skip reasons (`stipend not stated`, `stipend below`, `not an internship`, `no longer listed (stale/closed)`).

## Automation (daily, token-light)

- One command: `bun src/cli.ts daily [--no-browser] [--quiet] [--top N]` → fetch all enabled sources, dedupe, rank, and print **only** shortlisted jobs not seen in any previous digest. Nothing new prints a single line (or nothing with `--quiet`). Full shortlist stays in `data/exports/ranked.md`.
- Schedule: `bun src/cli.ts schedule --time 08:00 --install` writes `ops/daily.sh` and installs a macOS LaunchAgent that runs `daily --no-browser --quiet` (HTTP sources only; browser sources need an active Rex browser pane). `--status` / `--uninstall` manage it.
- When invoked from cron/launchd the log is `data/exports/daily.log`; `data/exports/last-daily.json` holds the latest counts.
- **Health & cleanup**: `bun src/cli.ts doctor` checks DB integrity, duplicate keys, interrupted runs, .env, config; `bun src/cli.ts cleanup [--days N] [--vacuum] [--prune-non-internships] [--dry-run] [--json]` prunes raw dumps, marks crashed runs `interrupted`, optionally drops untouched non-internship rows, optimizes/vacuums SQLite.
- **Speed**: HTTP sources run in parallel; browser sources run sequentially (sync browser actions would otherwise starve HTTP) each in its own persisted tab (`.state/scrape-tabs.json`); browser pages use one eval per page instead of polling spawns; ATS boards use `mapLimit`; ranking omits `raw_json` and skips rewriting ranked files/HTML when the shortlist is unchanged.
