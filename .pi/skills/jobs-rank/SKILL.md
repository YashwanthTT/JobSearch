---
name: jobs-rank
description: Rank scraped PAID internships (stipend above ₹20,000/month) for Yashwanth (3rd-year/6th-sem B.Tech CSE, 2028 grad) by fit, eligibility, location (Bengaluru or remote/WFH) and freshness. Use when asked to rank/score/shortlist jobs, show the daily digest, or run /rank.
---

# Jobs Rank skill

Run from the Jobs project root (`/Users/yashwanth/Developer/Portfolio/Jobs`).

## Command

```bash
bun src/cli.ts rank --top 15
```

Writes and updates:

- `data/exports/ranked.md` — readable digest (top 30 full entries)
- `data/exports/ranked.json` — `shortlist[]` (ordered; `#N` rank used by `/apply N`) + `skipped_sample[]` + stats + `filters`
- `data/exports/jobs.html` — all-jobs HTML viewer (search/filters/apply links), opened with `bun src/cli.ts dashboard`
- DB `jobs.score`, `jobs.verdict` (`shortlisted` / `skip`), `jobs.reasons_json`, `jobs.gaps_json`, `jobs.ranked_at`

## After running

Read `data/exports/ranked.md` and present the top matches concisely: rank, score, title — company, location/mode, **stipend/compensation**, matched skills, apply link, and the id/rank. Give 8–12 entries unless asked for more. Summarize counts (total scraped, shortlisted, skipped) and the top skip reasons. Tell the user they can run `/apply <rank>` or `/apply <url>`.

## Hard filter first: only PAID internships above ₹20,000/month

Configured in `config/scoring.json` → `internship_filter`:

```json
"internship_filter": {
  "only_internships": true,
  "min_stipend_monthly": 20000,
  "require_verified_stipend": true
}
```

A job is skipped unless ALL are true:

1. `category === "internship"` (full-time jobs are skipped: `not an internship`).
2. Stipend text (`compensation`) parses to a monthly INR amount:
   - handles `₹25,000 /month`, `25k - 35k /month`, `₹15,000 - 20,000 /month` (range → uses the maximum), `1.5 LPA` (annual → /12), Indian commas, etc. (`src/lib/stipend.ts`).
   - `Unpaid` → skipped (`unpaid internship`).
   - `Not disclosed` / empty / unparseable → skipped (`stipend not stated (cannot verify > ₹20k)`).
3. Monthly stipend ≥ **₹20,000** (otherwise skipped: `stipend ₹X/month below ₹20,000`).

Passing jobs get a reason line like `Paid internship: 25k - 35k / month`.

## Scoring (`config/scoring.json`)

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

Tune only with the user's agreement:
- `config/scoring.json` — weights, keywords, threshold, `internship_filter`, source confidence
- `config/profile.json` — preferred locations, remote rules, grad year
- Skills come from `resume/master.json` (edit resume there → re-rank picks it up)

## Notes

- Do not invent or alter job data during ranking; the deterministic script is the source of truth.
- If a stipend looks mis-parsed, inspect the job's `compensation` in `data/jobs.db` / `data/exports/ranked.json`; adjust `src/lib/stipend.ts` only if a real pattern is missed.
- If 0 jobs are shortlisted, run `/scrape` first or check the skip reasons (`stipend not stated`, `stipend below`, `not an internship`).
