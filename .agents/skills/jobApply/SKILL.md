---
name: job-apply
description: Apply to the exact job link (or links/ranked job) the user gives, end-to-end through the right-side terminal-browser — opens the page, builds a tailored resume packet from the page JD, fills and submits the application, clicks Continue with Google when a login wall appears (user is already logged in; Gmail verification detail comes from the user-opened Gmail), and records it. Use when asked to apply to a job link, fill a job application, or apply to multiple links (via subagents).
---

# Job Apply skill

Apply to **the exact link(s) the user gives** through the **terminal-browser pane on the right side of this Rex pane**. The user gives a link → apply to exactly that link. Never write outside the `Jobs/` root (except browser-managed state).

**Browser usage:** the browser is used **fully** here — opening the job page in its own tab/pane, inspecting/filling every field, uploading the tailored resume, submitting, verifying confirmation, and keeping the tab open as a visual record.

## Multiple links

- If the user sends **multiple links**, apply to each one independently — one subagent per link — using the **subagent plugin** (the user will add this plugin later). Run them in parallel, each subagent following this skill for exactly one link, then collect and report each result.
- If the subagent plugin is not available yet, process the links sequentially, **one application at a time**, using this skill. If the user wants all of them applied without further confirmation, still stop for login/captcha/OTP/assessment on any link.
- If the user gives one link, do just that one.

## Step 1 — Prepare (opens browser + builds packet)

```bash
bun src/cli.ts apply <link-or-rank-or-job-id>      # opens THIS job in its own labeled browser tab
bun src/cli.ts apply <target> --pane               # optional: a separate browser pane/window for this job
bun src/cli.ts tabs                                # list every application's tab/pane + status + liveness
# Usually the user gives a link:
#   bun src/cli.ts apply "https://company.com/careers/job/123"
# Or a job id / rank from the shortlist:
#   bun src/cli.ts apply 3
#   bun src/cli.ts apply ae5821ef72bb
```

This prints human text plus a `---JSON---` block. Keep from the JSON:

- `job.id`, `job.title`, `job.company`, `job.apply_url`
- `browser.key`, `browser.tab`, `browser.mode`, `browser.reused`, `browser.label` (terminal-browser selectors)
- `packet_dir`, `resume_pdf`, `jd_file`

**Per-job browser isolation:** every job gets its **own tab** (default) inside the right-side browser pane, titled `Apply · <Company> — <Role>` so the user can see which tab is which. Re-running `apply` for the same job reuses that job's existing tab (never opens a duplicate). Other jobs' tabs are never navigated away. With `--pane` the job gets its own dedicated browser pane/split instead. The mapping is stored in `.state/apply-tabs.json` + `applications.browser_*` and shown by `bun src/cli.ts tabs`. `--reuse` restores the old single-tab behaviour.

What it does: opens the URL in the job's own tab/pane; for a bare link it records the job and reads the page's visible text as the job description; creates `data/exports/applications/<job-id>/` with `jd.txt`, a job-tailored `resume.pdf` (via `resume/tailor.ts`), and `context.json`; marks it `prepared`.

If no browser pane exists, it creates one on the right with `rex split --split=right ... terminal-browser open <url>`.

## Step 2 — Inspect the page

```bash
terminal-browser action --browser <KEY> --tab <TAB> -- snapshot
```

- **Login / SSO (user is already logged in):** do not stop and do not ask for credentials. If a login or "Sign in" prompt appears, click **"Continue with Google"** (or the equivalent Google/SSO button), pick the user's Google account if asked, and wait for the redirect, then `snapshot` again. The terminal-browser session persists across applications, so the user only logs in once per site (Naukri, Indeed, LinkedIn, Wellfound, etc.). Never ask for passwords in chat and never read `.env` into the conversation.
  - Optional helper: `bun src/cli.ts login <naukri|linkedin|unstop|internshala>` exists, but the default is the already-logged-in session + **Continue with Google**.
- **Gmail verification (OTP / magic link / confirmation mail) — guardrail:** the user opens Gmail themselves in their browser/window. Read **only** the specific verification code or link needed from that open Gmail tab (or use the code the user gives you), then enter it and continue. Never log in to Gmail yourself, never browse unrelated emails, and never ask for the Gmail password. If the Gmail tab is not open yet, ask the user to open Gmail and share/point to just that verification detail.
- **Captcha / account password / 2FA security challenge:** if it cannot be cleared by the Continue-with-Google flow, stop and ask the user to complete it in the pane. Never bypass or automate it.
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
2. Submit (`click` Submit/Apply). The user explicitly invoked this apply for this job, so submitting this application is authorized. Login is handled by clicking **Continue with Google**; email verification via the Gmail guardrail above. Still stop for captcha / account-password / 2FA challenge / payment / assessment.
3. Wait ~2s; confirm success ("Application submitted", "Thank you", confirmation URL/email). Fix validation errors once; otherwise stop and report.
4. Record:
   ```bash
   bun src/cli.ts record <job-id> --confirmation "<confirmation text or URL>" --notes "<next steps>"
   ```
5. `terminal-browser action done` (clears the agent indicator); report company, role, confirmation, follow-ups, packet path. Do **not** close the browser pane or the job's tab/pane — the user keeps each application's tab open as a visual tracker. Use `bun src/cli.ts tabs` to remind them where each application lives.

## Guardrails

- One application per invoked link/job. Never batch-submit jobs the user did not ask for.
- Always use the `browser.key` / `browser.tab` returned by `apply` for that job; never reuse another job's tab for a different application.
- The user is **already logged in** on job sites; if an SSO wall appears, click **Continue with Google**. Never ask for passwords in chat; do not read `.env`.
- Gmail guardrail: the user opens Gmail and provides the verification detail (or lets you read it from the open Gmail tab). Use only that specific code/link; never browse other emails or log in to Gmail.
- `.env` credentials (optional fallback only): only via `bun src/cli.ts login <site>`; known domains only (naukri.com, linkedin.com, unstop.com, internshala.com); never print/log/share them; never send them anywhere else.
- Stop conditions: captcha that Continue-with-Google cannot clear, account password/2FA challenge, assessment/coding test, payment, custom essay needing judgment, ambiguous required questions, duplicate-application warnings, account/credit-card fields.
- Never enter false info or fake documents; never modify `config/allowlist.json` or enable auto-submit without the user asking.
- Record every submission via `bun src/cli.ts record` (updates `jobs.status` to `applied` and `applications`).
