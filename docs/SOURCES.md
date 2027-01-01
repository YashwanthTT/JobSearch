# Job sources — websites and how we fetch them

_Generated from `config/sources.json` by `bun src/cli.ts sources --write-doc`. This is the single record of every site the factory reads._

## Storage

| What | Where |
|---|---|
| Raw scraped payloads (one JSON per line) | `data/raw/<timestamp>/<source>.jsonl` |
| Normalized + deduped jobs | `data/jobs.db` (SQLite table `jobs`, unique `dedupe_key`) |
| Run log | `data/jobs.db` (table `runs`) + `data/exports/last-scrape.json` |
| Ranked shortlist | `data/exports/ranked.json`, `data/exports/ranked.md` |
| Applications + tailored resumes | `data/jobs.db` (`applications`) + `data/exports/applications/<job-id>/` |

## Sources

| Source | Enabled | Method | Where we fetch | Auth | Notes |
|---|---|---|---|---|---|
| **ApplyNest Opportunities Hub** (`applynest`) | ✅ | public_json_api | `https://api.applynest.in/api/public/opportunities?limit=50&page={page}` | no | Public JSON API used by the ApplyNest site (no auth). 360 live listings on 2027-01-01; apply_url points to company ATS (Workday, careers.*). |
| **Company boards on Greenhouse** (`ats_greenhouse`) | ✅ | public_ats_json_api | `https://boards-api.greenhouse.io/v1/boards/{slug}/jobs` | no | Direct company career-site boards (Greenhouse). Companies listed in config/companies.json. No key, no browser. |
| **Company boards on Lever** (`ats_lever`) | ✅ | public_ats_json_api | `https://api.lever.co/v0/postings/{slug}?mode=json` | no | Direct company career-site boards (Lever). |
| **Company boards on Ashby** (`ats_ashby`) | ✅ | public_ats_json_api | `https://api.ashbyhq.com/posting-api/job-board/{slug}` | no | Direct company career-site boards (Ashby). |
| **Company boards on SmartRecruiters** (`ats_smartrecruiters`) | ✅ | public_ats_json_api | `https://api.smartrecruiters.com/v1/companies/{slug}/postings?limit=100` | no | Direct company career-site boards (SmartRecruiters). |
| **Company boards on Workable** (`ats_workable`) | — | public_ats_json_api | `https://apply.workable.com/api/v1/widget/accounts/{slug}?details=true` | no | Supported by the ATS connector; no verified Indian tech boards found yet. Add companies to config/companies.json to enable. |
| **Internshala** (`internshala`) | ✅ | html_scrape | `12 category pages` | no | Server-rendered HTML; cards parsed from div.individual_internship (title, company, location, stipend, duration, skills, about). Page also embeds schema.org ItemList JSON-LD. No login needed. |
| **Unstop** (`unstop`) | ✅ | public_json_api | `https://unstop.com/api/public/opportunity/search-result?opportunity=internships&per_page=50&page={page}` | no | Public search API (same one unstop.com uses). Server ignores search/keyword params, returns 10,000 internships; we fetch recent pages and keep tech-keyword matches. Device-level filters (eligible degrees) available in each item. |
| **Naukri** (`naukri`) | ✅ | browser_dom_via_terminal_browser | `https://www.naukri.com/` | no | Search pages open in the right-side terminal-browser pane (rex split + terminal-browser). Cards extracted with DOM eval (.srp-jobtuple-wrapper: title, company, location, experience, salary, posted). Internal jobapi/v3 returns 406 recaptcha, so browser is required; no login needed for search. Stop on captcha/login wall. Full JD fetched at /apply time. |
| **LinkedIn Jobs** (`linkedin`) | — | browser_dom_via_terminal_browser | `https://www.linkedin.com/jobs/` | yes | Auth wall; planned later through a logged-in browser pane at human pace. Disabled. |
| **Wellfound (AngelList Talent)** (`wellfound`) | — | browser_dom_via_terminal_browser | `https://wellfound.com/jobs` | yes | Cloudflare + login; planned later. Disabled. |
| **Y Combinator Work at a Startup** (`ycombinator`) | — | browser_dom_via_terminal_browser | `https://www.workatastartup.com/jobs` | yes | Login required; planned later. Disabled. |
| **Company career sites on Workday / SuccessFactors / Oracle** (`company_workday`) | — | browser_or_http_per_company | `https://www.workday.com/` | no | ApplyNest apply_urls frequently point to *.wdN.myworkdayjobs.com (Visa, NTT Data, Arete, ...). Stored on each job and opened in the browser pane during /apply. Per-company Workday adapters are a later phase. |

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
- Raw payloads are saved before normalization; dedupe merges cross-source duplicates but keeps every source reference in `sources_json`.
- LinkedIn / Wellfound / YC / Workday per-company are registered as disabled (Tier 2) until a browser-session phase enables them.
