---
name: jobs-apply
description: Apply to the exact job link (or ranked job) the user gives, or the job whose Apply button was clicked in the Jobs Factory panel, through the Pi Roam Browser panel (forktheseguys__browser__tools__*): one new Browser tab per job, a server-built resume packet, the page autofill script, then only the fields that need judgment — asking the person for login/OTP/email verification. Use when asked to apply, run /apply, or fill a job application.
---

# Jobs Apply skill

Apply to **one job at a time** through the **Pi Roam Browser panel on the right side of the chat** (plugin `forktheseguys.browser`, tools `forktheseguys__browser__tools__*`). The user says "apply to this link" → apply to exactly that link. Never write outside the `Jobs/` root.

No `terminal-browser`, no `rex`. Keep token use small: use the server-built packet, the autofill script and one code-mode call per step; do not paste page HTML or long listings into chat.

## Step 1 — Resolve and check the job

```bash
bun src/cli.ts resolve "<url-or-rank-or-id>"
```

Prints JSON: `{ ok, url, job: { id, title, company, status, ... }, has_description, packet_dir }`.

- If `job.status === "closed"` → it was already marked closed/removed. Stop: tell the user it's closed and pick another job.
- A bare URL becomes a manual job record.
- When the Apply button in the Jobs Factory panel sent you here, the packet is normally **already built** by the panel (`data/exports/applications/<job-id>/resume.pdf` exists) — skip straight to opening the page.

## Step 2 — Open a NEW Browser tab for this job

**One Browser tab per job** so the user can see each application separately in the Browser panel. Always `new`; never reuse or close other tabs.

```js
// code mode — replace URL with the resolved apply URL
const URL = "https://...";
const B = (name, args) => tools[`forktheseguys__browser__tools__${name}`](args);
await B("new", { url: URL });
const page = JSON.parse(await B("evaluate", { script: `(async () => {
  const deadline = Date.now() + 15000;
  while (document.readyState !== "complete" && Date.now() < deadline) await new Promise(r => setTimeout(r, 250));
  await new Promise(r => setTimeout(r, 2000));
  return JSON.stringify({ url: location.href, title: document.title, text: (document.body ? document.body.innerText : "").slice(0, 4000) });
})()` }));
text(page.title + " — " + page.url + " — " + page.text.length + " chars");
```

Decide from `page.url`, `page.title` and the start of `page.text`:

- **Closed / removed posting** — the page says the job doesn't exist / is no longer available / position closed / not found, or returns a 404. Do:
  ```bash
  bun src/cli.ts close <job-id> --reason "posting removed / page not found"
  ```
  Then stop and tell the user it was removed and hidden from the Jobs panel. This is not a failure to retry.
- **Login needed** — stop and ask the user to sign in directly in the **Browser panel on the right** (they type credentials there; never ask for passwords in chat, never read `.env` into the conversation). Wait for them to confirm / hand back, then re-read the page. Browser sign-ins persist per project.
- **Captcha / OTP / 2FA / security check** — stop and ask the user to complete it in the panel. Never bypass or automate it.
- **Normal application page** — continue.

## Step 3 — The resume packet

- If the panel already built it (message says "Packet is ready", or `data/exports/applications/<job-id>/resume.pdf` exists), just note `resume_rel_path = data/exports/applications/<job-id>/resume.pdf`.
- Otherwise, read the page snapshot into `.state/apply-page.json` (`{ url, title, text }` from the page evaluate above) and run:
  ```bash
  bun src/cli.ts apply "<url-or-rank-or-id>" --page-file .state/apply-page.json
  ```
  It returns `job`, `page`, `packet_dir`, `resume_pdf`, `resume_rel_path`, `jd_file`.

## Step 4 — Autofill the form, then fill only what is left

Run the page-side autofill helper in **code mode** (it fills every recognisable field from `config/profile.json` + `resume/master.json`; the script is passed straight to `evaluate`, so the profile data never enters chat):

```js
const root = "/Users/yashwanth/Developer/Portfolio/Jobs";
const script = (await tools.bash({ command: `cd ${root} && bun src/cli.ts autofill-script` })).output;
const summary = JSON.parse(await tools.forktheseguys__browser__tools__evaluate({ script }));
text(JSON.stringify(summary, null, 2));
```

It answers:
- `filled` — what it filled (name, email, phone, location, LinkedIn, GitHub, college, degree, grad/start year, CGPA, current role, skills, …)
- `fileInputs` — selectors/labels of file fields (upload the resume there)
- `required_unfilled` — required fields still empty (selector/name/id/label/type)
- `unknown_selects` — dropdowns it could not answer from the profile (label, required, first options, selector)

Next:
1. **Upload the resume** into the resume/CV file field with the Browser `upload` tool using the packet's **project-relative** path:
   `forktheseguys__browser__tools__upload({ selector: "<from fileInputs>", path: "data/exports/applications/<job-id>/resume.pdf" })`.
2. Fill remaining `required_unfilled` fields truthfully with `fill` / `click` (radio) / `key` / `select` from the summary; re-run the autofill script or a small `evaluate` after multi-step forms (Next / Continue) — each new step may add fields.
3. Answer `unknown_selects` only when the answer is clear (e.g. graduation year 2028, degree B.Tech); otherwise ask the user.
4. Use only truthful data: name Yashwanth T · email tyashwanth991@gmail.com · phone +91 63614 82404 · Bengaluru, India · LinkedIn https://linkedin.com/in/Yashwantht · GitHub https://github.com/YashwanthTT · CMR University, B.Tech in Computer Science & Engineering 2024–2028, CGPA 8.36/10 · Full Stack Developer Intern at Igris Lab Jun–Aug 2026 · availability: Summer 2027 internships; full-time from 2028.
5. Stop and ask the user (in chat) when you need: login, OTP, email verification, a captcha/security check, a substantive essay, an ambiguous required question, payment/assessment, or a field you truly cannot answer.

Useful Browser tools: `read` (accessibility tree), `evaluate` (inspect/fill by JS), `screenshot` (image), `fill`, `type`, `key`, `click`, `scroll`, `upload`, `tabs`, `select`, `diagnostics`.

## Step 5 — Review, submit, verify, record

1. Re-read the page / screenshot: required fields filled, correct resume attached, no validation errors.
2. Submit (click Submit/Apply). The user invoked `/apply` or pressed **Apply** in the Jobs panel for this job, so submitting this application is authorized. Still stop for login/captcha/OTP/payment/assessment.
3. Wait in-page and verify success ("Application submitted", "Thank you", confirmation URL/email). Fix validation errors once; otherwise stop and report.
4. Record:
   ```bash
   bun src/cli.ts record <job-id> --confirmation "<confirmation text or URL>" --notes "<next steps>"
   ```
5. Report briefly: company, role, confirmation, follow-ups, packet path. Leave the job's Browser tab open (one tab per job); do not close the panel or other tabs.

## Guardrails

- One application per invoked link/job. Never batch-submit jobs the user did not ask for.
- Sign-ins happen in the Browser panel (persistent per project). `.env` is only an optional credential reminder; never print/log/share secrets, never send them anywhere else, never paste credentials into chat.
- Stop conditions: captcha, OTP/2FA, login wall the user cannot finish, assessment/coding test, payment, custom essay needing judgment, ambiguous required questions, duplicate-application warnings, account/credit-card fields.
- Never enter false info or fake documents; never modify `config/allowlist.json` or enable auto-submit without the user asking.
- A closed/removed posting is marked with `bun src/cli.ts close <id> --reason "..."` so it disappears from the Jobs panel; record every actual submission via `bun src/cli.ts record`.
