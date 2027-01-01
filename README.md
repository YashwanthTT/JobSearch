# Jobs Automation Factory

Local-first job discovery → ranking → tailored resume → browser-assisted application → tracker.
Built for **Yashwanth T** — 3rd-year / 6th-sem B.Tech CSE (CMR University, 2024–2028, CGPA 8.36), targeting **paid internships (stipend above ₹20,000/month)** in **Bengaluru + remote/WFH** roles (SWE/SDE, AI/ML, data, cloud/DevOps, security/QA and other tech roles open to CS students).

Everything lives inside this `Jobs/` folder. No global installs, no dependencies (Bun built-ins only), no data leaves your machine except the requests to the job sites themselves.

---

## Quickstart

```bash
cd /Users/yashwanth/Developer/Portfolio/Jobs

bun src/cli.ts doctor      # sanity check: config, DB, resume, .env, browser capture state
bun src/cli.ts scrape          # scrape all enabled HTTP sources (saves raw + SQLite); browser sources pending
bun src/cli.ts rank            # paid internships ≥ ₹20k → data/exports/ranked.md
bun src/cli.ts widget-refresh  # scrape + rank in one go (what the Jobs panel does daily, no chat output)

```

The job workflow runs in Pi (project trust required) through three slash commands:

| Command | What it does |
|---|---|
| **`/scrape`** `[source ids]` | Runs `jobs-scrape` skill: HTTP sources via CLI (ApplyNest, Internshala, Unstop, ATS boards, …) and browser-rendered sources (Naukri, Indeed, Foundit, YC, Instahyre, Startup Jobs) through the **Pi Roam Browser panel on the right** → `data/raw/` + `data/jobs.db` |
| **`/rank`** `[top N]` | Runs `jobs-rank` skill: scores every stored job, keeps **only paid internships with stipend > ₹20,000/month**, filters eligibility/location/freshness, writes the digest |
| **`/apply`** `<job-url\|rank\|job-id>` | Runs `jobs-apply` skill: resolves the job, opens the page in the **Pi Roam Browser panel**, tailors the resume from the page JD, fills and submits the form, records the application |

The matching skills live in `.pi/skills/jobs-scrape/`, `.pi/skills/jobs-rank/`, `.pi/skills/jobs-apply/` (also available as `/skill:jobs-scrape`, etc.).

### The browser: Pi Roam Browser panel (plugin `forktheseguys.browser`)

The project uses the **Browser plugin installed in Pi Roam** — the browser window on the **right side of the chat**. The agent controls it with the `forktheseguys__browser__tools__*` tools (`new`, `navigate`, `evaluate`, `click`, `fill`, `upload`, `screenshot`, `read`, …). It is a real Chromium with:

- **tabs per chat and sign-ins per project** (persist across `/scrape` and `/apply` runs — log in once per site in the panel),
- only `http(s)` addresses (local pages need a dev server),
- a person/agent handoff: if you click or type in the panel, the agent waits until you **Hand back to Pi**.

The project no longer uses `terminal-browser` or `rex split`. Bun scripts never spawn a browser: they emit **plans** (`browser-plan`) and **ingest captures** (`ingest`) while the agent drives the panel.

---

## Sources (websites + how data is fetched)

Full registry: **`config/sources.json`** · readable doc: **`docs/SOURCES.md`** (`bun src/cli.ts sources --write-doc` regenerates it).

| Site | Fetch method | Enabled |
|---|---|---|
| ApplyNest (`applynest.in`) | Public JSON API `api.applynest.in/api/public/opportunities` | ✅ |
| Company ATS boards — Greenhouse / Lever / Ashby / SmartRecruiters | Public JSON endpoints, ~55 verified companies (Meesho, CRED, Paytm, Groww, Swiggy, Freshworks, Stripe, Databricks, Cloudflare, MongoDB, OpenAI, …) in `config/companies.json` | ✅ |
| Internshala | 12 category pages, server-rendered HTML cards parsed | ✅ |
| Unstop | Public search API (internships), recent pages, tech-filtered | ✅ |
| Freshersworld | Server-rendered HTML job cards — internship + IT/software + latest | ✅ |
| RemoteOK | Public JSON API (`remoteok.com/api`) | ✅ |
| Remotive | Public JSON API (`remotive.com/api/remote-jobs?search=…`) | ✅ |
| Wellfound (ex-AngelList) | Public role pages over HTTP (embedded Apollo JSON) | ✅ |
| Naukri | **Browser panel** → DOM extraction of `.srp-jobtuple-wrapper` cards (internal API needs recaptcha → never called) | ✅ |
| Indeed India (`in.indeed.com`) | **Browser panel** → DOM extraction of `div.job_seen_beacon`, 5 intern/tech queries × 2 pages, Bengaluru | ✅ |
| Foundit India (`foundit.in`) | **Browser panel** → DOM extraction of `.cardContainer` (client-rendered) | ✅ |
| Y Combinator — Work at a Startup | **Browser panel** → DOM extraction of YC cards (`/jobs/<id>`) | ✅ |
| Instahyre | **Browser panel** → structured data from Angular scope on `.employer-block` | ✅ |
| Startup Jobs (`startup.jobs/internships`) | **Browser panel** → DOM extraction of `[data-post-id]` cards, 3 pages | ✅ |
| LinkedIn Jobs | **Browser panel** connector implemented; sign in manually once in the panel, then enable in `config/sources.json` | — |
| Wellfound login search / Workday career sites | Registered as disabled Tier-2; ApplyNest apply URLs to Workday are opened by `/apply` | — |

**Where data is saved**

| What | Path |
|---|---|
| Raw scraped payloads | `data/raw/<timestamp>/<source>.jsonl` |
| Normalized, deduped jobs | `data/jobs.db` → table `jobs` |
| Scrape run log | `data/jobs.db` → table `runs`; `data/exports/last-scrape.json` |
| Browser captures (agent-collected) | `.state/captured/<source>.json` |
| Ranked shortlist + digest | `data/exports/ranked.json`, `data/exports/ranked.md` |
| Jobs Factory panel | the **Jobs** side panel of the `local.jobs-factory` plugin (reads `data/jobs.db` via `bun src/cli.ts widget-data`) |
| Application packets | `data/exports/applications/<job-id>/` (`jd.txt`, tailored `resume.pdf`, `resume.json`, `context.json`) |
| Applications / events | `data/jobs.db` → tables `applications`, `events` |

Cross-source duplicates are merged with `dedupe_key = company::title::city`; every source reference is kept in `sources_json`.

---

## How browser scraping works

1. `bun src/cli.ts scrape` runs every enabled HTTP source and lists the browser-rendered sources still pending.
2. For each browser source the agent asks for the plan:

   ```bash
   bun src/cli.ts browser-plan --source naukri,startupjobs
   ```

   The JSON gives every step: `url`, optional `wait_for` selector, `wait_ms`, the `extract_js` expression that pulls the cards, and `meta` (query/page/etc).
3. In **code mode**, the agent loops over the steps: `forktheseguys__browser__tools__navigate({ url })` opens the page in the Browser panel on the right, an in-page `evaluate` waits for the cards and runs `extract_js`, and the collected pages are written to `.state/captured/<source>.json` as
   `{ source, captured_at, pages: [{ url, title, blocked, cards, meta }] }`.
   The full snippet lives in `.pi/skills/jobs-scrape/SKILL.md`.
4. `bun src/cli.ts ingest --source naukri --file .state/captured/naukri.json` runs the connector's pure `parse(source, capture)`, writes `data/raw/<timestamp>/<source>.jsonl`, upserts into `data/jobs.db`, and logs the run.

If a page shows a **captcha, bot check or login wall**, the capture marks it `blocked` and the skill stops that source — never bypassed. Resolve it manually in the Browser panel (sign in there; the session persists), then re-run that source.

Each browser connector is a pure pair in `src/connectors/<name>.ts`:

```ts
export const naukriBrowser: BrowserConnector = {
  plan(source) { /* → [{ url, wait_for, wait_ms, extract_js, meta }] */ },
  parse(source, capture) { /* → RawJob[] from captured cards */ },
};
```

registered in `src/browser-sources.ts`.

---

## How ranking works

`bun src/cli.ts rank` first applies the **paid internship filter** (`config/scoring.json` → `internship_filter`), then scores the rest 0–100 using `config/scoring.json` + `config/profile.json` + skills from `resume/master.json`:

**Hard filter — only paid internships above ₹20,000/month:**
- Full-time jobs are skipped (`not an internship`).
- Stipend is parsed from `compensation` (`₹25,000 /month`, `25k - 35k /month`, ranges → max, `LPA` → /12, Indian commas): `Unpaid` → skipped · `Not disclosed`/missing → skipped (cannot verify >₹20k) · below ₹20,000 → skipped.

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

## Jobs Factory panel (plugin `local.jobs-factory`)

The job UI is the **Jobs** panel beside the chat: plugin `plugin/` in this folder (installed into Pi from `~/Developer/Portfolio/Jobs/plugin`), shown in the right-side area **+** menu → **Jobs**.

- **Scrape** — the panel server runs `bun src/cli.ts widget-refresh` (all HTTP sources + rank, ~30 s). Job lists never go through the chat, so it costs no agent tokens. A daily timer refreshes when the last refresh is older than 20 hours.
- **No duplicate openings** — every listing is deduped in `data/jobs.db` by `company::title::city`; a daily scrape mostly `updated` rows and only `inserted` genuinely new openings.
- **Shortlisted / Paid / Applied** tabs + search: the ranked paid internships (≥ ₹20,000/month), newest marked **New**.
- **Click a job** — expands its details: description, skills, eligibility, batch, experience, posted/deadline, score, application confirmation.
- **Apply** — sends that job to the chat agent, which opens the **Browser panel** on the right and follows `.pi/skills/jobs-apply/SKILL.md` (packet → fill → submit). The agent asks in chat whenever a site needs a login, OTP, email verification or an unclear field; you handle those in the Browser panel or reply in chat.

All jobs are in `data/jobs.db`; the old generated `jobs.html` dashboard was removed.

---

## How `/apply` works

1. `bun src/cli.ts resolve <url|rank|job-id>` resolves the job (a bare link becomes a manual job record) and prints the apply `url` + job JSON.
2. The agent opens that `url` in the **Pi Roam Browser panel** (`forktheseguys__browser__tools__new({ url })`), waits for the page, and saves `.state/apply-page.json` (`{ url, title, text }`). A login wall / captcha stops here and asks you to handle it in the panel.
3. `bun src/cli.ts apply <url|rank|job-id> --page-file .state/apply-page.json` builds the application packet in `data/exports/applications/<job-id>/`:
   - `jd.txt` — page text (or stored description) as the job description
   - `resume.json` + `resume.pdf` — resume variant tailored to that JD (`resume/tailor.ts`, keyword re-rank only, no invented content)
   - `context.json` — job + packet paths + next steps
4. The agent (`.pi/skills/jobs-apply/SKILL.md`) drives the page with the Browser tools:
   `read` (accessibility tree) / `evaluate` (inspect fields, errors) / `screenshot`, then
   `fill({ selector, text })`, `type`, `key`, `click`, and `upload({ selector, path })` with the packet's `resume_rel_path` (project-relative `data/exports/applications/<id>/resume.pdf`).
5. Stops and asks you on: captcha, OTP/2FA, assessments/payments, ambiguous fields, or substantive custom essays.
6. After submit + verification, records the application:
   `bun src/cli.ts record <job-id> --confirmation "<text or url>" --notes "..."` → DB status `applied`.

### Signing in

The Browser panel keeps its **own sign-ins per project** (in Pi's data directory, `forktheseguys.browser/`), separate from your main browser. When a job site needs a login, just **sign in there yourself** — the agent waits while you're in control, then you press **Hand back to Pi**. The session persists across `/scrape` and `/apply` runs for Naukri, Indeed, LinkedIn, Wellfound, etc.

`.env` is optional and only a reminder/record for you; the CLI never types credentials into a page. `bun src/cli.ts login <naukri|linkedin|unstop|internshala>` prints the right login URL and whether `.env` has entries, without ever printing secrets:

```
JOB_EMAIL=you@gmail.com
JOB_PASSWORD=your-app-password
```

Guardrails:
- `.env` is git-ignored and should stay `chmod 600`; secrets are never printed, logged, stored in the DB, or shown in chat/prompts.
- Known job-portal domains only (`SITE_LOGINS` in `src/login.ts`); no arbitrary URLs.
- Captcha / OTP / 2FA / security checks are never bypassed — the agent stops and asks you to finish that step in the Browser panel.
- Never paste passwords into the chat or ask the agent to read `.env` into the conversation.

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
├── .env / .env.example          optional login reminder (git-ignored, chmod 600) + guardrail comments
├── package.json                 bun scripts (scrape, browser-plan, ingest, rank, resolve, apply, record, login, widget:*, doctor, sources)
├── config/                      profile, sources, companies, scoring, allowlist
├── docs/SOURCES.md              generated source registry (websites + methods)
├── resume/                      master resume + Typst template + tailor/build scripts
├── src/
│   ├── cli.ts                   entrypoint (scrape | browser-plan | ingest | rank | resolve | apply | record | login | widget-* | sources | doctor)
│   ├── widget.ts                data for the Jobs Factory panel (snapshot, job detail, refresh)
│   ├── scrape.ts                parallel HTTP scrape + browser plan + capture ingest
│   ├── browser-sources.ts       registry of browser-rendered connectors (plan + parse)
│   ├── rank.ts                  scoring engine + paid-internship filter + digest
│   ├── apply.ts                 resolve + page snapshot + application packet + record
│   ├── login.ts                 login URL/credential-status helper (sign-in happens in the Browser panel)
│   ├── connectors/              applynest, ats, internshala, unstop, freshersworld, remoteok, remotive, wellfound (HTTP)
│   │                            + naukri, indeed, foundit, yc, instahyre, startupjobs, linkedin (Browser widget plan/parse)
│   └── lib/                     db, browser (capture protocol + blocked-page helpers), http, text, skills, stipend, env, config, paths
├── .pi/skills/                  jobs-scrape, jobs-rank, jobs-apply (skills, incl. the Browser-panel scrape snippet)
├── plugin/                      Pi Roam plugin local.jobs-factory — the Jobs Factory side panel (server.ts, view.tsx, jobs.module.css)
├── .pi/prompts/                 /scrape, /rank, /apply (slash commands)
├── data/                        raw payloads, jobs.db, exports (gitignored)
└── .state/captured/             browser capture files the agent collected (gitignored)
```

## Notes / limits

- `bun src/cli.ts scrape` runs HTTP sources in parallel (~25 s). Browser sources (Naukri, Indeed, Foundit, YC, Instahyre, Startup Jobs) are collected one page at a time by the agent in the Browser panel (~2–3 min total) and ingested per source. Be polite, don't loop it continuously.
- Naukri/Indeed cards don't include full descriptions; the full JD is loaded in the Browser panel at `/apply` time (and the tailored resume is built from what's stored — you can paste a fuller JD and re-run `resume/tailor.ts` if needed).
- The Browser panel refuses captcha/login bypass and handoff while you're using it: if you take over the page, press **Hand back to Pi** so the agent can continue.
- The Browser panel closes after 30 minutes idle and drops its tabs; sign-ins are kept, so the next tool call reopens it.
- `data/jobs.db` is ~100 MB after a full scrape of 9.5k jobs (raw JSON stored for every listing). Safe to delete and rebuild with `/scrape` + `/rank`.
- Disabled sources: LinkedIn (sign in in the panel, then enable), Workday per-company adapters, Workable boards.
