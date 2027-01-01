# Jobs Automation Factory

Local-first job discovery → ranking → tailored resume → browser-assisted application → tracker.
Built for **Yashwanth T** — 3rd-year / 6th-sem B.Tech CSE (CMR University, 2024–2028, CGPA 8.36), targeting **paid internships (stipend above ₹20,000/month)** in **Bengaluru + remote/WFH** roles (SWE/SDE, AI/ML, data, cloud/DevOps, security/QA and other tech roles open to CS students).

Everything lives inside this `Jobs/` folder. No global installs, no dependencies (Bun built-ins only), no data leaves your machine except the requests to the job sites themselves.

---

## Quickstart

```bash
cd /Users/yashwanth/Developer/Portfolio/Jobs

bun src/cli.ts doctor      # sanity check: config, DB, resume, browser pane
bun src/cli.ts daily       # daily run: scrape → dedupe → rank → ONLY new shortlisted jobs (delta)
bun src/cli.ts scrape      # scrape all enabled sites (dedupe, stale aging; compact output)
bun src/cli.ts rank        # paid internships ≥ ₹20k — default prints only NEW since last digest
bun src/cli.ts rank --all  # full shortlist top list (when you want to browse)
bun src/cli.ts digest      # re-print delta without re-ranking
bun src/cli.ts tabs        # list each application's dedicated browser tab + status
bun src/cli.ts dedupe      # re-run duplicate-opening merge (company + normalized title)
bun src/cli.ts cleanup --vacuum   # prune old raw dumps, fix interrupted runs, optimize DB (add --prune-non-internships to drop unused non-intern rows)
bun src/cli.ts schedule --time 08:00 --install   # macOS launchd daily job (no-browser, quiet)
bun src/cli.ts dashboard   # rebuild + open data/exports/jobs.html (all-jobs viewer)
bun src/cli.ts apply "<job-link>"   # opens a NEW labeled tab for this job, builds packet, applies
bun src/cli.ts apply <id> --pane    # optional: dedicated browser pane per job
bun src/cli.ts login naukri        # log in using Jobs/.env credentials (no secret printing)
```

Or in Pi (project trust required), use the two slash commands:

| Command | What it does |
|---|---|
| **`/jobSearch`** `[--no-browser] [--top N] [--source ...]` | `jobSearch` skill: HTTP-first job fetch + dedupe + rank paid internships; prints **only newly shortlisted jobs** (delta digest). Nothing new = a single line. |
| **`/jobApply`** `<job-url\|job-url...\|rank\|job-id>` | `jobApply` skill: applies to the exact link(s) the user gives in the right-side browser — opens each job in its **own labeled tab**, tailors the resume from the page JD, fills, submits, and records. Multiple links → one subagent per link (when the subagent plugin is available). |

The two skills live in `.agents/skills/jobSearch/` and `.agents/skills/jobApply/` (project-level, usable by any coding agent; `.pi/skills` is a symlink so Pi sees the same two skills).

---

## Sources (websites + how data is fetched)

Full registry: **`config/sources.json`** · readable doc: **`docs/SOURCES.md`** (`bun src/cli.ts sources --write-doc` regenerates it).

| Site | Fetch method | Enabled |
|---|---|---|
| ApplyNest (`applynest.in`) | Public JSON API `api.applynest.in/api/public/opportunities` — full listings with company apply URLs | ✅ |
| Company ATS boards — Greenhouse / Lever / Ashby / SmartRecruiters | Public JSON endpoints, ~55 verified companies (Meesho, CRED, Paytm, Groww, Swiggy, Freshworks, Stripe, Databricks, Cloudflare, MongoDB, OpenAI, …) in `config/companies.json` | ✅ |
| Internshala | 12 category pages, server-rendered HTML cards parsed | ✅ |
| Unstop | Public search API (internships), recent pages, tech-filtered | ✅ |
| Naukri | Rendered in the right-side **terminal-browser** pane, DOM extraction of search cards (internal API needs recaptcha → never called) | ✅ |
| **Indeed India** (`in.indeed.com`) | Browser pane DOM extraction of search results (`div.job_seen_beacon`), 5 intern/tech queries × 2 pages, Bengaluru | ✅ |
| **Foundit India** (`foundit.in`, ex-Monster) | Browser pane DOM extraction (client-rendered results, `.cardContainer`) — company apply links captured | ✅ |
| **Freshersworld** | Server-rendered HTML job cards — internship category + IT/software + latest jobs | ✅ |
| **RemoteOK** | Public JSON API (`remoteok.com/api`) — latest remote jobs worldwide | ✅ |
| **Remotive** | Public JSON API single request (`remotive.com/api/remote-jobs?limit=100`) — respects Remotive's 2 req/min limit | ✅ |
| **Jobicy** | Public JSON API (`jobicy.com/api/v2/remote-jobs?count=100`) — keyless remote jobs (last 7 days) | ✅ |
| **Himalayas** | Public JSON API (`himalayas.app/jobs/api?limit=20`) — keyless remote jobs, 20/request | ✅ |
| **Y Combinator — Work at a Startup** | Browser pane DOM extraction of YC startup job cards (`/jobs/<id>`: company, title, Internship/Full-time, location, salary) | ✅ |
| **Wellfound** (ex-AngelList) | Public role pages over HTTP — embedded Apollo JSON (`__NEXT_DATA__`), company names from StartupResult refs | ✅ |
| **Instahyre** | Browser pane, structured data from page Angular scope — Indian startup jobs | ✅ |
| **Startup Jobs** (`startup.jobs/internships`) | Browser pane DOM extraction of internship cards, 3 pages | ✅ |
| **LinkedIn Jobs** | Browser connector implemented; log in manually in the right-side pane, then enable in `config/sources.json` | — |
| Wellfound login search / Workday career sites | Registered as disabled Tier-2; ApplyNest apply URLs to Workday are opened by `jobApply` | — |

**Where data is saved**

| What | Path |
|---|---|
| Raw scraped payloads | `data/raw/<timestamp>/<source>.jsonl` (auto-pruned to `storage.raw_retention_days` + `max_raw_runs`) |
| Normalized, deduped jobs | `data/jobs.db` → table `jobs` |
| Scrape run log | `data/jobs.db` → table `runs`; `data/exports/last-scrape.json` |
| Ranked shortlist (full) | `data/exports/ranked.json`, `data/exports/ranked.md` |
| Daily delta digest + seen state | `data/exports/digest.json`, `data/exports/digest.md`, `data/exports/last-daily.json`, DB `digest_seen` |
| Application browser tabs | `.state/apply-tabs.json` + `applications.browser_key/browser_tab/browser_pane` (`bun src/cli.ts tabs`) |
| All-jobs HTML viewer | `data/exports/jobs.html` (auto-regenerated after scrape/rank; open with `bun src/cli.ts dashboard`) |
| Application packets | `data/exports/applications/<job-id>/` (`jd.txt`, tailored `resume.pdf`, `resume.json`, `context.json`) |
| Applications / events | `data/jobs.db` → tables `applications`, `events` |

Duplicates are merged with canonical **`dedupe_key = company::title`** (company legal suffixes and title location/intern/remote tags normalized; **city is not part of the key**). One opening posted in Bengaluru, Hyderabad and Remote becomes one row whose `location` is `Bengaluru | Hyderabad | Remote`. Same-company submissions sharing the same apply URL also merge. Every source reference is kept in `sources_json`. Jobs not seen in any scrape for 14 days (`config/scoring.json → staleness.stale_after_days`) become `stale` and drop out of ranking/digest until they reappear.

---

## How ranking works

`bun src/cli.ts rank` first applies the **paid internship filter** (`config/scoring.json` → `internship_filter`), then scores the rest 0–100 using `config/scoring.json` + `config/profile.json` + skills from `resume/master.json`:

**Scope:** all SWE/tech tracks — SWE/SDE, AI/ML, data, cloud/DevOps/platform, cybersecurity, QA/testing, mobile, web/frontend/backend/full-stack, embedded and other tech roles (search queries and role keywords cover each track).

**Hard filter — only paid internships above ₹20,000/month (do not relax unless asked):**
- Full-time jobs are skipped (`not an internship`).
- Stipend is parsed from `compensation` (`₹25,000 /month`, `25k - 35k /month`, ranges → max, `LPA` → /12, Indian commas):
  `Unpaid` → skipped · `Not disclosed`/missing → skipped (cannot verify >₹20k) · below ₹20,000 → skipped.

**Scoring weights:**

- **role (30)** — tech role keywords; rejects non-tech titles (sales, HR, content, ops, …)
- **skills (30)** — overlap with resume skills (Python, TypeScript, React, Node, AWS, Docker, Kubernetes, Terraform, PostgreSQL, Redis, LLM APIs, AI agents, …)
- **seniority (15)** — skips Senior/Staff/Principal/Manager/Architect; rejects >2 years experience; rewards intern/fresher/trainee/graduate/junior
- **location (15)** — full for Bengaluru/Bangalore (any mode) and pure remote/WFH; skips onsite outside Bengaluru; penalizes "remote" pinned to non-India cities
- **freshness (5)** — recent postings score higher; deadline-passed jobs are skipped
- **source (5)** — company ATS boards > ApplyNest > Internshala / Unstop / Naukri

Other hard skips: senior/manager title, non-tech title, batch years excluding 2027/2028, >2 years experience, onsite outside Bengaluru, deadline passed. Shortlist threshold default **55**.

**Fraud / quality guard (`fraud_filter` in `config/scoring.json`):**
- Hard-skips listings whose title/description/compensation matches scam signals (registration/security/training/joining/processing fee, deposit, "pay for training", guaranteed job/placement, no interview required, WhatsApp/Telegram-only contact, data-entry/typing WFH, easy money…).
- Startup boards must name the company (`company not identified (unverified listing)` otherwise).
- Trusted startup boards get a confidence boost & reason: **YC Work at a Startup** (1.0), **Wellfound** (0.9), **Instahyre** (0.85), **Startup Jobs** (0.8); jobs whose apply link is a company ATS/careers page get a `Company ATS/careers link` reason.
- Approximate FX conversion: USD ×85, EUR ×90, GBP ×105 so global remote internships (YC/Wellfound) compare against the ₹20k/month floor.

Outputs: `data/exports/ranked.md` (top 30 full entries) and `data/exports/ranked.json` (`shortlist[]` with `rank`, `id`, `score`, `stipend_monthly`, reasons, gaps).

## Viewing all jobs (HTML dashboard)

Every scrape and rank rebuilds a self-contained HTML viewer: **`data/exports/jobs.html`** (no server or internet needed — all ~10k jobs embedded).

```bash
bun src/cli.ts dashboard           # regenerate + open in the right-side terminal-browser pane
bun src/cli.ts dashboard --no-open # regenerate the file only
```

What it gives you:
- Header stats: total jobs, shortlisted, paid internships ≥ ₹20k, prepared, applied.
- Search across title, company, location, skills and description.
- One-click views: **All** · **Shortlisted** · **Paid internships** · **Applied / prepared**.
- Filters: source, type (internship/job), location bucket (Bengaluru / Remote-WFH / Other), sort (score, rank, stipend, newest, company, title), load-more pagination (60 at a time).
- Each card: rank/score/status badges, location + work mode, stipend, matched skills, ranking reasons + gaps, description expander, direct apply link, source link, and the job id for `jobApply`.
- You can also open `data/exports/jobs.html` directly in Chrome/Safari.

---

## How `jobApply` works

1. `bun src/cli.ts apply <url|rank|job-id>` resolves the job (a bare link becomes a manual job record), ensures the **right-side terminal-browser pane** exists (`rex split --split=right ... terminal-browser open <url>`), and opens the job in **its own labeled tab** (`Apply · Company — Role`). Each application keeps its own tab; re-running the same job reuses its tab, and other jobs' tabs are never navigated away. Use `--pane` to give a job its own browser pane/split instead, or `bun src/cli.ts tabs` to list all application tabs with liveness/status.
2. For a link, the page's visible text is read as the job description; creates `data/exports/applications/<job-id>/` with:
   - `jd.txt` — job description text
   - `resume.json` + `resume.pdf` — resume variant tailored to that JD (`resume/tailor.ts`, keyword re-rank only, no invented content)
   - `context.json` — job + browser key/tab + packet paths
3. The agent (following `.agents/skills/jobApply/SKILL.md`) drives the page with:
   `terminal-browser action --browser <KEY> --tab <TAB> -- snapshot | fill | click | select | upload | eval | ...`
   using the real profile (`config/profile.json`, `resume/master.json`) and uploading the tailored `resume.pdf`.
4. Stops and asks you on: captcha, OTP/2FA, assessments/payments, ambiguous fields, or substantive custom essays.
5. After submit + verification, records the application:
   `bun src/cli.ts record <job-id> --confirmation "<text or url>" --notes "..."` → DB status `applied`.

### Login credentials (`.env`)

Fill `Jobs/.env` with your Gmail + password (and optional per-site overrides):

```
JOB_EMAIL=you@gmail.com
JOB_PASSWORD=your-app-password
```

You are already logged in on job sites (the terminal-browser session persists across `jobApply` runs on Naukri, Indeed, LinkedIn, Wellfound, etc.). When a login/SSO prompt still appears, the `jobApply` skill simply clicks **"Continue with Google"** and continues.

**Gmail guardrail:** if a site sends an email verification code or link, the user opens Gmail themselves; the agent reads only that specific verification detail from the open Gmail tab (or uses the code the user provides). It never logs in to Gmail, never browses unrelated emails, and never asks for passwords.

Optional helper (uses the `.env` entries):

```bash
bun src/cli.ts login naukri     # or linkedin | unstop | internshala
```

Guardrails enforced in code (see comments in `.env` and `src/login.ts`):
- `.env` is git-ignored and should stay `chmod 600`; secrets are never printed, logged, stored in the DB, or shown in chat/prompts.
- Credentials may only be sent to the four known job-portal domains. No arbitrary URLs.
- The password is passed via stdin (never process arguments); the transient browser auth profile is deleted right after the login attempt.
- Captcha / OTP / 2FA / security checks are never bypassed — the login stops and asks you to finish that step in the browser pane.

**Guardrails:** login uses the existing session / **Continue with Google** click; Gmail verification detail comes only from the user-opened Gmail; captcha and account-password/2FA challenges are never bypassed or automated; no fabricated answers; no batch auto-submit without `config/allowlist.json`; every step logged in `events`.

---

## Resume workspace (`resume/`)

| File | Purpose |
|---|---|
| `Yashwanth_T_Resume.pdf` | Original resume PDF (reference) |
| `master.json` | **Editable source of truth** (contact, education, Igris Lab internship, skills, projects, CodeFury award) |
| `resume.typ` | ATS-friendly Typst template (single page, US Letter) |
| `build.ts` | `bun build.ts` → rebuilds `resume.pdf` from `master.json` |
| `tailor.ts` | JD keyword re-rank → `variants/<slug>.json` + `.pdf` (or packet dir via `jobApply`) |
| `variants/` | Manual per-job variants; `README.md` documents usage |

Update `master.json` whenever your resume changes; ranking skills and all future applications pick it up automatically.

---

## Config

| File | What it controls |
|---|---|
| `config/profile.json` | Identity, education, availability, target locations (Bengaluru + remote anywhere) |
| `config/sources.json` | Website registry: enabled sources, endpoints, queries, rate limits, notes |
| `config/companies.json` | 55 verified company ATS boards (greenhouse/lever/ashby/smartrecruiters slugs) |
| `config/scoring.json` | Ranking weights, **paid-internship filter (only internships, ≥ ₹20,000/month)**, role keywords, exclusions, location rules, source confidence, threshold |
| `config/allowlist.json` | Companies/ATS allowed for automated pipeline auto-submit (currently `dry_run`, empty — manual `jobApply` works regardless) |

---

## Project layout

```
Jobs/
├── README.md                    this file
├── .env / .env.example          login credentials (git-ignored, chmod 600) + guardrail comments
├── package.json                 bun scripts (daily, scrape, rank, digest, dedupe, tabs, schedule, apply, record, login, dashboard, doctor, sources)
├── config/                      profile, sources, companies, scoring, allowlist
├── docs/SOURCES.md              generated source registry (websites + methods)
├── resume/                      master resume + Typst template + tailor/build scripts
├── src/
│   ├── cli.ts                   entrypoint (daily | scrape | rank | digest | dedupe | tabs | schedule | apply | record | login | dashboard | browser-open | sources | doctor)
│   ├── scrape.ts                parallel HTTP scrape + sequential browser sources + stale aging
│   ├── rank.ts                  scoring engine + paid-internship filter
│   ├── digest.ts                delta digest (only unseen shortlisted jobs) + digest.md/json
│   ├── schedule.ts              ops/daily.sh + macOS launchd daily job
│   ├── html.ts                  generates data/exports/jobs.html (all-jobs dashboard)
│   ├── apply.ts                 per-job browser tab/pane + JD fetch + application packet + record
│   ├── login.ts                 optional .env-based login helper (manual login in pane is default)
│   ├── connectors/              applynest, ats, internshala, unstop, naukri, indeed, foundit, freshersworld, remoteok, remotive, yc, wellfound, instahyre, startupjobs, linkedin
│   └── lib/                     db, browser (terminal-browser + rex right split), http, text, skills, stipend, env, config
├── ops/browser-pane.sh          ensure right-side browser pane directly from shell
├── ops/daily.sh                 generated headless daily runner (schedule)
├── .agents/skills/              jobSearch (fetch + rank), jobApply (apply) — shared across coding agents
├── .pi/skills -> ../.agents/skills   symlink so Pi loads the same two skills
├── .pi/prompts/                 /jobSearch, /jobApply (slash commands)
├── data/                        raw payloads, jobs.db, exports (gitignored)
└── .state/browser.json          dedicated browser pane id + key (gitignored)
```

## Notes / limits

- Scraping all enabled sources: HTTP sources run in parallel (~25 s), then browser sources (Naukri, Indeed, Foundit, YC, Instahyre, Startup Jobs) run sequentially in the right-side browser pane (~2–3 min total). Be polite, don't loop it continuously.
- **Daily automation (token-light):** `bun src/cli.ts daily` scrapes, dedupes, ranks and prints only shortlisted jobs not shown in a previous digest — repeated runs show a single `0 new` line (or nothing with `--quiet`). Install a headless daily LaunchAgent with `bun src/cli.ts schedule --time 08:00 --install` (runs `daily --no-browser --quiet`, log `data/exports/daily.log`). Browser sources still run when you invoke `bun src/cli.ts daily` inside Rex.
- **Internship-only ingestion & cleanup**: `scoring.ingest.only_internships` (default true) filters non-internships at fetch time; `config/sources.json` queries cover all SWE tracks (AI/ML, data, cloud/DevOps/SRE, cybersecurity, QA, mobile, web/full-stack). `cleanup --vacuum` prunes raw dumps and optimizes SQLite; `--prune-non-internships` removes untouched full-time rows while keeping applied/prepared/closed jobs.
- **Health check**: `bun src/cli.ts doctor` verifies config, resume, `.env` mode, DB integrity (`PRAGMA quick_check`), duplicate keys, interrupted runs and browser pane.
- Naukri/Indeed cards don't include full descriptions; the full JD is loaded in the browser at `jobApply` time (and the tailored resume is built from what's stored — you can paste a fuller JD and re-run `resume/tailor.ts` if needed).
- `data/jobs.db` is ~100 MB after a full scrape of 9.5k jobs (raw JSON stored for every listing). Safe to delete and rebuild with `bun src/cli.ts scrape` + `rank`.
- Disabled sources: LinkedIn (log in manually in the pane, then enable), Workday per-company adapters, Workable boards.
