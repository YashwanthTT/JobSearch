---
description: Search/fetch jobs (HTTP-first), dedupe, rank paid internships, and show only new shortlisted jobs (delta digest)
argument-hint: "[--no-browser] [--top N] [--quiet] [--json] [--source ...]"
---
Read `.agents/skills/jobSearch/SKILL.md` and follow it. Work only inside `/Users/yashwanth/Developer/Portfolio/Jobs`.

User arguments: `$@`

1. Run from the Jobs root:
   ```bash
   bun src/cli.ts daily <arguments>
   ```
   - Pass through any user flags (`--no-browser`, `--top N`, `--quiet`, `--json`, `--source ...`).
   - This fetches all enabled sources (HTTP first; browser pane only for browser-required sources), dedupes, ranks, and prints **only shortlisted jobs not shown in a previous digest**.
2. Relay the output **exactly as-is**.
   - If it says `0 new — nothing new since last digest`, reply only: "No new shortlisted jobs today." (plus any scrape errors). Do not read `ranked.md`, do not list old jobs, do not call extra tools.
   - If there are new entries, list only those entries (rank, score, title — company, location, comp, id). Mention the user can apply with the `jobApply` skill.
   - If any source failed, report the `! source: error` lines; for captcha/login walls tell the user to fix it in the right-side browser pane and re-run `bun src/cli.ts scrape --source <id>`.
3. Do not open the dashboard or the full ranked list unless the user asks. Full details remain in `data/exports/ranked.md` / `data/exports/digest.md`.
4. Scheduling: `bun src/cli.ts schedule --time 08:00 --install` runs `daily --no-browser --quiet` via macOS launchd (log `data/exports/daily.log`).
