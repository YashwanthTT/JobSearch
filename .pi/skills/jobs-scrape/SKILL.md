---
name: jobs-scrape
description: Scrape job sites (ApplyNest, Internshala, Unstop, Naukri, company ATS boards on Greenhouse/Lever/Ashby/SmartRecruiters) into the local job database. Use when asked to scrape/fetch/refresh jobs, run /scrape, or add/repair a job source.
---

# Jobs Scrape skill

Run everything from the Jobs project root (`/Users/yashwanth/Developer/Portfolio/Jobs`). Never write outside this root.

## Command

```bash
bun src/cli.ts scrape                      # all enabled sources (HTTP + Naukri browser)
bun src/cli.ts scrape --no-browser         # skip Naukri (fast, ~25s)
bun src/cli.ts scrape --source applynest   # one source (repeatable / comma separated)
bun src/cli.ts scrape --source naukri      # browser-only source
bun src/cli.ts doctor                      # check config/DB/browser
bun src/cli.ts sources --write-doc         # regenerate docs/SOURCES.md from config/sources.json
```

After scraping, always tell the user the summary table (source, fetched, new, updated) and the raw data directory. Suggest `/rank` next.

## What gets scraped (registry: `config/sources.json`, human doc: `docs/SOURCES.md`)

| Source id | Method | Connector |
|---|---|---|
| `applynest` | Public JSON API `api.applynest.in/api/public/opportunities` — every listing, ~360 | `src/connectors/applynest.ts` |
| `ats_greenhouse` | Company ATS boards JSON `boards-api.greenhouse.io/v1/boards/{slug}/jobs` (~26 companies) | `src/connectors/ats.ts` |
| `ats_lever` | `api.lever.co/v0/postings/{slug}?mode=json` (Meesho, CRED, Paytm, FamPay) | `src/connectors/ats.ts` |
| `ats_ashby` | `api.ashbyhq.com/posting-api/job-board/{slug}` (~22 companies) | `src/connectors/ats.ts` |
| `ats_smartrecruiters` | `api.smartrecruiters.com/v1/companies/{slug}/postings` (Swiggy, Freshworks, Unacademy) | `src/connectors/ats.ts` |
| `internshala` | 12 category pages, server-rendered HTML cards | `src/connectors/internshala.ts` |
| `unstop` | Public API `unstop.com/api/public/opportunity/search-result?opportunity=internships` — recent pages, tech-filtered | `src/connectors/unstop.ts` |
| `naukri` | Right-side `terminal-browser` pane → DOM extraction of `.srp-jobtuple-wrapper` search cards | `src/connectors/naukri.ts` |

Disabled/planned (documented in `config/sources.json`): LinkedIn, Wellfound, YC, company Workday career sites.

## Where data is saved

- **Raw payloads**: `data/raw/<timestamp>/<source>.jsonl` (one JSON per line, full raw records).
- **Normalized + deduped jobs**: SQLite `data/jobs.db` table `jobs` (unique `dedupe_key = company::title::city`; cross-source duplicates merge and keep `sources_json`).
- **Run log**: DB table `runs` and `data/exports/last-scrape.json`.
- **Ranked output** (after `/rank`): `data/exports/ranked.json` + `data/exports/ranked.md`.
- **Applications**: `data/exports/applications/<job-id>/` + DB table `applications`.

## Naukri / terminal-browser rules

- Naukri's internal `/jobapi/v3/search` returns HTTP 406 `recaptcha required` — never call it. The connector uses the visible browser pane in the terminal.
- The dedicated browser pane lives **on the right side of the current Rex shell pane**, created/reused by `src/lib/browser.ts` (`rex split --split=right ... terminal-browser open`) and recorded in `.state/browser.json`.
- Other HTTP sources run in parallel; browser actions are serialized in that one pane.
- **Never** bypass a captcha/login wall. If the connector throws `Naukri stopped: captcha/login wall`, report it and tell the user to complete the login/captcha in the right pane, then re-run `bun src/cli.ts scrape --source naukri`.
- Do not close the browser pane (`terminal-browser action close` closes the browser — avoid). Use `terminal-browser action done` only when finished.

## Adding / repairing a source

1. Add/edit entry in `config/sources.json` (id, method, endpoint/category_urls/queries, `enabled`, rate limit, notes).
2. Implement/update connector in `src/connectors/<name>.ts`, register it in `CONNECTOR` map in `src/scrape.ts`.
3. Add companies to `config/companies.json` for ATS boards (`name`, `ats`, `slug`, `priority`).
4. Run `bun src/cli.ts scrape --source <id>` and verify counts; then `bun src/cli.ts sources --write-doc`.
5. Never scrape authenticated sites without the user's explicit go-ahead; respect rate limits.
