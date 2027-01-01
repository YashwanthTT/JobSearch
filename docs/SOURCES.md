# Job sources — websites and how we fetch them

_Generated from `config/sources.json` by `bun src/cli.ts sources --write-doc`. This is the single record of every site the factory reads._

## Storage

| What | Where |
|---|---|
| Raw scraped payloads (one JSON per line) | `data/raw/<timestamp>/<source>.jsonl` |
| Normalized + deduped jobs | `data/jobs.db` (SQLite table `jobs`, unique `dedupe_key = company::title`, locations merged) |
| Run log | `data/jobs.db` (table `runs`) + `data/exports/last-scrape.json` |
| Daily delta + state | `data/exports/digest.md`, `data/exports/digest.json`, `data/exports/last-daily.json`, DB `digest_seen` |
| Ranked shortlist (full) | `data/exports/ranked.json`, `data/exports/ranked.md` |
| Applications + tailored resumes | `data/jobs.db` (`applications`) + `data/exports/applications/<job-id>/` |

## Sources

| Source | Enabled | Method | Where we fetch | Auth | Notes |
|---|---|---|---|---|---|
| **ApplyNest Opportunities Hub** (`applynest`) | ✅ | public_json_api | `https://api.applynest.in/api/public/opportunities?limit=50&page={page}` | no | Public JSON API used by the ApplyNest site (no auth). 360 live listings on 2027-01-01; apply_url points to company ATS (Workday, careers.*). |
| **Company boards on Greenhouse** (`ats_greenhouse`) | ✅ | public_ats_json_api | `https://boards-api.greenhouse.io/v1/boards/{slug}/jobs` | no | Direct company career-site boards (Greenhouse). Companies listed in config/companies.json. No key, no browser. |
| **Company boards on Lever** (`ats_lever`) | ✅ | public_ats_json_api | `https://api.lever.co/v0/postings/{slug}?mode=json` | no | Direct company career-site boards (Lever). |
| **Company boards on Ashby** (`ats_ashby`) | ✅ | public_ats_json_api | `https://api.ashbyhq.com/posting-api/job-board/{slug}` | no | Direct company career-site boards (Ashby). |
| **Company boards on SmartRecruiters** (`ats_smartrecruiters`) | ✅ | public_ats_json_api | `https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100` | no | Direct company career-site boards (SmartRecruiters). |
| **Internshala** (`internshala`) | ✅ | html_scrape | `17 category pages` | no | Server-rendered HTML; cards parsed from div.individual_internship (title, company, location, stipend, duration, skills, about). Page also embeds schema.org ItemList JSON-LD. No login needed. |
| **Indeed India** (`indeed`) | ✅ | browser_dom_via_terminal_browser | `https://in.indeed.com/jobs` | no | Indeed India search pages rendered in the right-side terminal-browser pane; cards extracted via DOM (div.job_seen_beacon: jk, title, company, location, salary, snippet). Plain HTTP gets 403 bot check, so browser is used. Browser sources run sequentially. Stops on captcha/login wall. |
| **Wellfound (ex-AngelList Talent)** (`wellfound`) | ✅ | public_nextjs_json | `https://wellfound.com/jobs` | no | Public role pages (e.g. /role/r/software-engineer?page=2) embed an Apollo JSON state (__NEXT_DATA__) parsed over HTTP; job type/title/remote/location/compensation extracted, company names mapped from StartupResult refs. Startup-vetted listings; login-gated search not used. |
| **Naukri** (`naukri`) | ✅ | browser_dom_via_terminal_browser | `https://www.naukri.com/` | no | Search pages open in the right-side terminal-browser pane (rex split + terminal-browser). Cards extracted with DOM eval (.srp-jobtuple-wrapper: title, company, location, experience, salary, posted). Internal jobapi/v3 returns 406 recaptcha, so browser is required; no login needed for search. Stop on captcha/login wall. Full JD fetched at /apply time. |

## Company boards (config/companies.json)

| ATS | Verified companies | Endpoint template |
|---|---:|---|
| greenhouse | 26 | `https://boards-api.greenhouse.io/v1/boards/{slug}/jobs` |
| ashby | 22 | `https://api.ashbyhq.com/posting-api/job-board/{slug}` |
| lever | 4 | `https://api.lever.co/v0/postings/{slug}?mode=json` |
| smartrecruiters | 3 | `https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100` |

## Fetch + guardrail rules

- Public JSON/HTML endpoints first; company ATS boards polled directly (no browser).
- Naukri uses the visible right-side `terminal-browser` pane and DOM extraction; the internal `/jobapi/v3/search` returns 406 recaptcha, so it is never called.
- No captcha bypass, no login automation; captcha/login wall stops the source and is reported.
- Politeness delays between requests (per-source `rate_limit_ms`), global parallelism capped for board fetches (4 workers).
- Raw payloads are saved before normalization; dedupe is by canonical `company::title` (no city) plus same-company apply URL, merging locations and keeping every source reference in `sources_json`. Jobs unseen for 14 days become `stale` and leave the digest.
- Daily automation: `bun src/cli.ts daily` scrapes, ranks and prints ONLY shortlisted jobs not shown in a previous digest (delta); schedule with `bun src/cli.ts schedule --install`.
- LinkedIn / Wellfound / YC / Workday per-company are registered as disabled (Tier 2) until a browser-session phase enables them.
