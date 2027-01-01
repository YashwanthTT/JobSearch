---
description: Scrape job sites (ApplyNest, Internshala, Unstop, Naukri, Indeed, Foundit, YC, Instahyre, Startup Jobs, company ATS boards) into the local job database using HTTP + the Pi Roam Browser panel on the right
argument-hint: "[source ids to limit, or --no-browser]"
---
Read `.pi/skills/jobs-scrape/SKILL.md` and follow it. Work only inside `/Users/yashwanth/Developer/Portfolio/Jobs`.

User arguments: `$@`

1. Run `bun src/cli.ts scrape` from the Jobs root (pass `--source <ids>` if the user named HTTP source ids; `--no-browser` skips the browser half).
2. For browser-rendered sources (naukri, indeed, foundit, yc, instahyre, startupjobs, linkedin) that are pending — or that the user named — follow the skill's code-mode snippet: `bun src/cli.ts browser-plan` → drive the **Pi Roam Browser panel** with `forktheseguys__browser__tools__*` → write `.state/captured/<source>.json` → `bun src/cli.ts ingest --source <id> --file <path>`.
3. Show the combined summary (source, status, fetched, new, updated, ms), any errors, and the raw data directories.
4. If a browser source stops on a captcha or login wall, report the exact page/URL and ask the user to resolve it in the Browser panel on the right, then re-run that source.
5. Do not run ranking automatically. End by pointing to `/rank`.
