# Jobs Automation Factory

Local-first job discovery → ranking → tailored resume → browser-assisted application → tracker.
Built for **Yashwanth T** — 3rd-year / 6th-sem B.Tech CSE (CMR University, 2024–2028, CGPA 8.36), targeting **paid internships (stipend above ₹20,000/month)** in **Bengaluru + remote/WFH** roles (SWE/SDE, AI/ML, data, cloud/DevOps, security/QA and other tech roles open to CS students).

Everything lives inside this `Jobs/` folder. No global installs, no dependencies (Bun built-ins only), no data leaves your machine except the requests to the job sites themselves.

---

## Quickstart

```bash
cd /Users/yashwanth/Developer/Portfolio/Jobs

bun src/cli.ts doctor      # sanity check: config, DB, resume, browser pane
bun src/cli.ts scrape      # scrape all enabled sites (saves raw + SQLite)
bun src/cli.ts rank        # paid internships ≥ ₹20k → data/exports/ranked.md
bun src/cli.ts apply "<job-link>"   # open link in right-side browser, build packet, apply
bun src/cli.ts login naukri        # log in using Jobs/.env credentials (no secret printing)
```

Or in Pi (project trust required), use the three slash commands:

| Command | What it does |
|---|---|
| **`/scrape`** `[source ids / --no-browser]` | Runs `jobs-scrape` skill: fetches ApplyNest, Internshala, Unstop, Naukri, and company ATS boards → `data/raw/` + `data/jobs.db` |
| **`/rank`** `[top N]` | Runs `jobs-rank` skill: scores every stored job, keeps **only paid internships with stipend > ₹20,000/month**, filters eligibility/location/freshness, writes the digest |
| **`/apply`** `<job-url\|rank\|job-id>` | Runs `jobs-apply` skill: opens the given link in the terminal-browser pane on the **right side**, tailors the resume from the page JD, fills and submits the form, records the application |

The matching skills live in `.pi/skills/jobs-scrape/`, `.pi/skills/jobs-rank/`, `.pi/skills/jobs-apply/` (also available as `/skill:jobs-scrape`, etc.).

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
| LinkedIn / Wellfound / YC / Workday | Registered as disabled Tier-2 (login/Cloudflare); ApplyNest apply URLs to Workday are opened by `/apply` | — |

**Where data is saved**

| What | Path |
|---|---|
| Raw scraped payloads | `data/raw/<timestamp>/<source>.jsonl` |
| Normalized, deduped jobs | `data/jobs.db` → table `jobs` |
| Scrape run log | `data/jobs.db` → table `runs`; `data/exports/last-scrape.json` |
| Ranked shortlist + digest | `data/exports/ranked.json`, `data/exports/ranked.md` |
| Application packets | `data/exports/applications/<job-id>/` (`jd.txt`, tailored `resume.pdf`, `resume.json`, `context.json`) |
| Applications / events | `data/jobs.db` → tables `applications`, `events` |

Cross-source duplicates are merged with `dedupe_key = company::title::city`; every source reference is kept in `sources_json`.

---

## How ranking works

`bun src/cli.ts rank` first applies the **paid internship filter** (`config/scoring.json` → `internship_filter`), then scores the rest 0–100 using `config/scoring.json` + `config/profile.json` + skills from `resume/master.json`:

**Hard filter — only paid internships above ₹20,000/month:**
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

Outputs: `data/exports/ranked.md` (top 30 full entries) and `data/exports/ranked.json` (`shortlist[]` with `rank`, `id`, `score`, `stipend_monthly`, reasons, gaps).

---

## How `/apply` works

1. `bun src/cli.ts apply <url|rank|job-id>` resolves the job (a bare link becomes a manual job record), ensures the **right-side terminal-browser pane** exists (`rex split --split=right ... terminal-browser open <url>`) and navigates it to the link.
2. For a link, the page's visible text is read as the job description; creates `data/exports/applications/<job-id>/` with:
   - `jd.txt` — job description text
   - `resume.json` + `resume.pdf` — resume variant tailored to that JD (`resume/tailor.ts`, keyword re-rank only, no invented content)
   - `context.json` — job + browser key/tab + packet paths
3. The agent (following `.pi/skills/jobs-apply/SKILL.md`) drives the page with:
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

When a job page requires login, run:

```bash
bun src/cli.ts login naukri     # or linkedin | unstop | internshala
```

Guardrails enforced in code (see comments in `.env` and `src/login.ts`):
- `.env` is git-ignored and should stay `chmod 600`; secrets are never printed, logged, stored in the DB, or shown in chat/prompts.
- Credentials may only be sent to the four known job-portal domains. No arbitrary URLs.
- The password is passed via stdin (never process arguments); the transient browser auth profile is deleted right after the login attempt.
- Captcha / OTP / 2FA / security checks are never bypassed — the login stops and asks you to finish that step in the browser pane.

**Guardrails:** captcha/login/OTP are never bypassed or automated; no fabricated answers; no batch auto-submit without `config/allowlist.json`; every step logged in `events`.

---

## Resume workspace (`resume/`)

| File | Purpose |
|---|---|
| `Yashwanth_T_Resume.pdf` | Original resume PDF (reference) |
| `master.json` | **Editable source of truth** (contact, education, Igris Lab internship, skills, projects, CodeFury award) |
| `resume.typ` | ATS-friendly Typst template (single page, US Letter) |
| `build.ts` | `bun build.ts` → rebuilds `resume.pdf` from `master.json` |
| `tailor.ts` | JD keyword re-rank → `variants/<slug>.json` + `.pdf` (or packet dir via `/apply`) |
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
| `config/allowlist.json` | Companies/ATS allowed for automated pipeline auto-submit (currently `dry_run`, empty — manual `/apply` works regardless) |

---

## Project layout

```
Jobs/
├── README.md                    this file
├── .env / .env.example          login credentials (git-ignored, chmod 600) + guardrail comments
├── package.json                 bun scripts (scrape, rank, apply, record, login, doctor, sources)
├── config/                      profile, sources, companies, scoring, allowlist
├── docs/SOURCES.md              generated source registry (websites + methods)
├── resume/                      master resume + Typst template + tailor/build scripts
├── src/
│   ├── cli.ts                   entrypoint (scrape | rank | apply | record | login | browser-open | sources | doctor)
│   ├── scrape.ts                parallel scrape orchestrator
│   ├── rank.ts                  scoring engine + paid-internship filter + digest
│   ├── apply.ts                 browser open + JD fetch + application packet + record
│   ├── login.ts                 .env-based login helper (known domains, no secret printing)
│   ├── connectors/              applynest, ats (greenhouse/lever/ashby/smartrecruiters/workable), internshala, unstop, naukri
│   └── lib/                     db, browser (terminal-browser + rex right split), http, text, skills, stipend, env, config
├── ops/browser-pane.sh          ensure right-side browser pane directly from shell
├── .pi/skills/                  jobs-scrape, jobs-rank, jobs-apply (skills)
├── .pi/prompts/                 /scrape, /rank, /apply (slash commands)
├── data/                        raw payloads, jobs.db, exports (gitignored)
└── .state/browser.json          dedicated browser pane id + key (gitignored)
```

## Notes / limits

- Scraping all enabled sources takes ~25 s without browser, ~35 s more for Naukri's 6 queries × 2 pages; be polite, don't loop it continuously.
- Naukri job cards don't include full descriptions; the full JD is loaded in the browser at `/apply` time (and the tailored resume is built from what's stored — you can paste a fuller JD and re-run `resume/tailor.ts` if needed).
- `data/jobs.db` is ~100 MB after a full scrape of 9.5k jobs (raw JSON stored for every listing). Safe to delete and rebuild with `/scrape` + `/rank`.
- Disabled sources: LinkedIn, Wellfound, YC, Workday per-company adapters.
