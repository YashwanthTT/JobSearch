---
description: Apply to the job link/rank/id the user gives through the Pi Roam Browser panel on the right (tailored resume, fill form, submit, record)
argument-hint: "<job-url|rank|job-id>"
---
Read `.pi/skills/jobs-apply/SKILL.md` and follow it exactly. Work only inside `/Users/yashwanth/Developer/Portfolio/Jobs`.

Target: `$@`

1. If no target was given, ask the user for the job link (or show the top shortlist from `data/exports/ranked.md` and let them pick a rank). The common case is a link the user pasted — use that exact link.
2. `bun src/cli.ts resolve <target>` → get `job` and `url`.
3. Open `url` in a **new tab** of the **Pi Roam Browser panel** with `forktheseguys__browser__tools__new({ url })` (one tab per job; never reuse or close other tabs). If the page is closed/removed, run `bun src/cli.ts close <job-id> --reason "..."` and stop. If it is a login wall or captcha, stop and ask the user to handle it in the Browser panel on the right, then continue.
4. If the Jobs panel already built the packet, use it; otherwise save the page snapshot to `.state/apply-page.json` and run `bun src/cli.ts apply <target> --page-file .state/apply-page.json` → tailored `resume.pdf`, `jd.txt`, and JSON with `job`, `packet_dir`, `resume_rel_path`.
5. Run the page autofill helper in code mode (`bun src/cli.ts autofill-script` → `forktheseguys__browser__tools__evaluate`) and read its JSON summary; upload the packet's `resume_rel_path` into the resume file field; then fill only the remaining required fields with `fill` / `type` / `key` / `click` / `select`, re-running autofill on each new form step.
   - Truthful data from `config/profile.json` and `resume/master.json` only; never invent answers.
   - Sign in manually in the Browser panel when needed (session persists per project); `bun src/cli.ts login <site>` only prints the URL/status.
   - Stop and ask the user on captcha/OTP, ambiguous required fields, or substantive essay questions.
6. Review, submit, verify the confirmation page/text.
7. Run `bun src/cli.ts record <job-id> --confirmation "<confirmation text or url>" --notes "<follow-ups>"`.
8. Report: company, role, confirmation, next steps (OA/email), and the packet path. Leave the Browser panel open.
