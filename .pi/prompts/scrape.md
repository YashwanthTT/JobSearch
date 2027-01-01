---
description: Scrape job sites (ApplyNest, Internshala, Unstop, Naukri, company ATS boards) into the local job database
argument-hint: "[source ids to limit, or --no-browser]"
---
Read `.pi/skills/jobs-scrape/SKILL.md` and follow it. Work only inside `/Users/yashwanth/Developer/Portfolio/Jobs`.

User arguments: `$@`

1. From the Jobs root, run `bun src/cli.ts scrape`:
   - If the arguments above name source ids (applynest, internshala, unstop, naukri, indeed, foundit, freshersworld, remoteok, remotive, yc, wellfound, instahyre, startupjobs, ats_greenhouse, ats_lever, ats_ashby, ats_smartrecruiters), pass each as `--source <id>` (comma-separated is fine).
   - If the arguments include flags like `--no-browser`, pass them through.
   - If there are no arguments, scrape all enabled sources (includes Naukri via the right-side terminal-browser pane).
2. Show the printed scrape summary table (source, status, fetched, new, updated, ms), any source errors, and the raw data directory.
3. If Naukri stops on a captcha or login wall, report the exact message and tell the user to resolve it in the browser pane on the right, then re-run `bun src/cli.ts scrape --source naukri`.
4. Do not run ranking automatically. End by pointing to `/rank`.
