---
description: Apply to the job link/rank/id the user gives, using the right-side terminal-browser pane (tailored resume, fill form, submit, record)
argument-hint: "<job-url|rank|job-id>"
---
Read `.pi/skills/jobs-apply/SKILL.md` and follow it exactly. Work only inside `/Users/yashwanth/Developer/Portfolio/Jobs` (apart from the terminal-browser pane).

Target: `$@`

1. If no target was given, ask the user for the job link (or show the top shortlist from `data/exports/ranked.md` and let them pick a rank). The common case is a link the user pasted — use that exact link.
2. Run `bun src/cli.ts apply <target>` from the Jobs root. This opens the page in the terminal-browser pane on the right side, reads the page JD for a link, creates `data/exports/applications/<job-id>/` with a tailored `resume.pdf` and `jd.txt`, and prints JSON with `job`, `browser.key`, `browser.tab`, `packet_dir`, `resume_pdf`.
3. Drive the browser only with `terminal-browser action --browser <KEY> --tab <TAB> -- <command>`:
   - `snapshot` to inspect; `fill`, `click`, `select`, `check`, `upload`, `press`, `wait`, `eval`, `get url` as needed.
   - Fill truthful values from `config/profile.json` and `resume/master.json`; upload the packet's `resume_pdf`.
   - Login needed → ask the user to log in directly in the browser pane on the right (they handle credentials there; never ask for passwords in chat or read/echo `.env`). The session persists across applications. If OTP/captcha/security check appears, stop and ask the user to finish it in the pane. (Optional helper: `bun src/cli.ts login <site>` uses `Jobs/.env`.)
   - Stop and ask the user on ambiguous required fields or substantive custom essay questions; never invent answers.
4. Review the filled form, submit, wait for and verify the confirmation page/text.
5. Record: `bun src/cli.ts record <job-id> --confirmation "<confirmation text or url>" --notes "<follow-up notes>"`.
6. Run `terminal-browser action done` and report: company, role, confirmation, next steps (OA/email), and packet path.

Never fabricate experience or answers. Never close the browser pane.
