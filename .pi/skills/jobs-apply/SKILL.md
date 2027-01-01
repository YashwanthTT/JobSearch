---
name: jobs-apply
description: Apply to the exact job link (or ranked job) the user gives through the right-side terminal-browser pane — opens the page, builds a tailored resume packet from the page JD, fills and submits the application, logs in via .env credentials when needed, and records it. Use when asked to apply, run /apply, or fill a job application.
---

# Jobs Apply skill

Apply to **one job at a time** through the **terminal-browser pane on the right side of this Rex pane**. The user says "apply to this link" → apply to exactly that link. Never write outside the `Jobs/` root (except browser-managed state).

## Step 1 — Prepare (opens browser + builds packet)

```bash
bun src/cli.ts apply <link-or-rank-or-job-id>
# Usually the user gives a link:
#   bun src/cli.ts apply "https://company.com/careers/job/123"
# Or from /rank:
#   bun src/cli.ts apply 3          (rank number from data/exports/ranked.json shortlist)
#   bun src/cli.ts apply ae5821ef72bb
```

This prints human text plus a `---JSON---` block. Keep from the JSON:

- `job.id`, `job.title`, `job.company`, `job.apply_url`
- `browser.key`, `browser.tab` (terminal-browser selectors)
- `packet_dir`, `resume_pdf`, `jd_file`

What it does: opens the URL in the dedicated right-side browser tab; for a bare link it records the job and reads the page's visible text as the job description; creates `data/exports/applications/<job-id>/` with `jd.txt`, a job-tailored `resume.pdf` (via `resume/tailor.ts`), and `context.json`; marks it `prepared`.

If no browser pane exists, it creates one on the right with `rex split --split=right ... terminal-browser open <url>`.

## Step 2 — Inspect the page

```bash
terminal-browser action --browser <KEY> --tab <TAB> -- snapshot
```

- If **login** is required: ask the user to log in directly in the browser pane on the right (they type their own credentials there — never ask for passwords in chat, never read `.env` into the conversation). Wait until they confirm or until the login wall disappears (re-check with `get url` / `eval "document.body.innerText"`), then `snapshot` again. The terminal-browser session persists across `/apply` runs, so the user only logs in once per site (Naukri, Indeed, LinkedIn, Wellfound, etc.).
  - Optional helper: `bun src/cli.ts login <naukri|linkedin|unstop|internshala>` can automate the login from `Jobs/.env`; never print those values. Manual login in the pane is the default when `.env` is not filled.
- If **captcha / OTP / 2FA / security check**: stop and ask the user to complete it in the pane. Never bypass or automate it.
- If loading: `terminal-browser action --browser <KEY> --tab <TAB> -- wait 2000` then re-snapshot.

## Step 3 — Fill the form

Use only truthful data from `config/profile.json` and `resume/master.json`:
name Yashwanth T · email tyashwanth991@gmail.com · phone +91 63614 82404 · Bengaluru, India · LinkedIn https://linkedin.com/in/Yashwantht · GitHub https://github.com/YashwanthTT · CMR University, B.Tech CSE 2024–2028, CGPA 8.36/10 · Full Stack Developer Intern at Igris Lab Jun–Aug 2026 · skills (Python, TypeScript, JavaScript, Go, React, Node, Express, REST APIs, AWS, Docker, Kubernetes, Terraform, CI/CD, PostgreSQL, MongoDB, Redis, LLM APIs, AI agents, …) · projects · availability: Summer 2027 internships.

Useful commands (prefix always: `terminal-browser action --browser <KEY> --tab <TAB> --`):

```bash
snapshot                        # accessibility tree with [ref=e12]
click @e12                      # click ref or CSS selector
fill @e12 "text"                # replace field content
type @e12 "text"                # type into field
select @e12 "Option text"       # dropdown
check @e12                      # checkbox
upload "input[type=file]" "/abs/path/resume.pdf"   # use packet resume_pdf
press Enter
eval "document.body.innerText"  # inspect if snapshot is unclear
get url                         # current URL
```

Rules:

- Upload the packet's **`resume_pdf`** (tailored per job), not the master.
- Expected stipend → "As per company standards" unless the user gave a preference. "How did you hear about us?" → truthful (the link/board you used).
- **Never invent** experience, degrees, addresses or commitments. For substantive essay questions, write a short honest answer grounded in the resume or ask the user.
- If a required field is ambiguous/unfillable truthfully, stop and ask the user with the exact field label.

## Step 4 — Review, submit, verify, record

1. Final `snapshot`: required fields filled, correct resume attached, no validation errors.
2. Submit (`click` Submit/Apply). The user explicitly invoked `/apply` for this job, so submitting this application is authorized. Still stop for login/captcha/OTP/payment/assessment.
3. Wait ~2s; confirm success ("Application submitted", "Thank you", confirmation URL/email). Fix validation errors once; otherwise stop and report.
4. Record:
   ```bash
   bun src/cli.ts record <job-id> --confirmation "<confirmation text or URL>" --notes "<next steps>"
   ```
5. `terminal-browser action done` (clears the agent indicator); report company, role, confirmation, follow-ups, packet path. Do **not** close the browser pane.

## Guardrails

- One application per invoked link/job. Never batch-submit jobs the user did not ask for in `/apply`.
- `.env` credentials (optional): only via `bun src/cli.ts login <site>`; known domains only (naukri.com, linkedin.com, unstop.com, internshala.com); never print/log/share them; never send them anywhere else.
- The user logs in manually in the right-side browser pane on job sites; the session persists. Never ask for passwords in chat.
- Stop conditions: captcha, OTP/2FA, login wall that `login` cannot finish, assessment/coding test, payment, custom essay needing judgment, ambiguous required questions, duplicate-application warnings, account/credit-card fields.
- Never enter false info or fake documents; never modify `config/allowlist.json` or enable auto-submit without the user asking.
- Record every submission via `bun src/cli.ts record` (updates `jobs.status` to `applied` and `applications`).
