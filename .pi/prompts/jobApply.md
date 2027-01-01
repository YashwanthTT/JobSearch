---
description: Apply to the exact job link(s) the user gives through the right-side terminal-browser (tailored resume, fill, submit, record)
argument-hint: "<job-url|job-url...|rank|job-id>"
---
Read `.agents/skills/jobApply/SKILL.md` and follow it exactly. Work only inside `/Users/yashwanth/Developer/Portfolio/Jobs` (apart from the terminal-browser pane).

Target(s): `$@`

1. If no target was given, ask the user for the job link (or show the shortlist and let them pick).
2. For **one link**: run `bun src/cli.ts apply <target>` — this opens the job in its own labeled tab, reads the page JD, builds `data/exports/applications/<job-id>/` with tailored `resume.pdf` + `jd.txt`, and prints JSON with `job`, `browser.key`, `browser.tab`, `browser.label`, `packet_dir`, `resume_pdf`.
3. For **multiple links**: use the subagent plugin (when available) to run one `jobApply` subagent per link in parallel; each subagent follows this skill for exactly one link. If the plugin is not available yet, apply one link at a time sequentially.
4. Drive the browser only with `terminal-browser action --browser <KEY> --tab <TAB> -- <command>` using the exact key/tab returned for that job:
   - `snapshot` to inspect; `fill`, `click`, `select`, `check`, `upload`, `press`, `wait`, `eval`, `get url` as needed.
   - Fill truthful values from `config/profile.json` and `resume/master.json`; upload the packet's `resume_pdf`.
   - Login/SSO prompt → the user is already logged in: click **"Continue with Google"** and continue (never ask for passwords or read `.env`).
   - Gmail verification/OTP → the user opens Gmail; read only the specific verification code/link from that open Gmail tab (or use the code the user gives you). Never log in to Gmail yourself or browse other emails.
   - Captcha / account password / 2FA challenge that Continue with Google cannot clear → stop and ask the user to finish it in the pane.
   - Stop and ask the user on ambiguous required fields or substantive custom essay questions; never invent answers.
   - Guardrail: apply only to the exact link(s) given; use the job's own browser tab; keep the tab/pane open; never submit other jobs.
5. Review the filled form, submit, wait for and verify the confirmation page/text.
6. Record: `bun src/cli.ts record <job-id> --confirmation "<confirmation text or URL>" --notes "<follow-up notes>"`.
7. Run `terminal-browser action done` and report: company, role, confirmation, next steps (OA/email), packet path, and which browser tab holds the application. Keep the tab and browser pane open — never close them.

Never fabricate experience or answers. One application per invoked link/job.
