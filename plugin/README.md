# Jobs Factory

A panel beside the Pi Roam chat for the [Jobs Automation Factory](../README.md) in this folder's parent:

- **Scrape** runs `bun src/cli.ts widget-refresh` on the server (HTTP job sources + rank), keeps the data fresh daily, and never prints job lists into the chat.
- **Shortlisted / Paid / Applied** tabs show the ranked paid internships from `data/jobs.db` — deduped across days and sources.
- Click a job to see its details (description, skills, eligibility, batch, posted date, application result).
- **Apply** hands that job to the chat's agent, which opens the Browser panel (right side of the chat) and follows `../.pi/skills/jobs-apply/SKILL.md`; it asks you in chat whenever a site needs a login, OTP, email verification or an unclear field.

Open it from the right-side panel's **+** menu → **Jobs** (it stays in the pane).

The plugin reads the project root from `JOBS_FACTORY_ROOT` (defaults to `/Users/yashwanth/Developer/Portfolio/Jobs`) and calls its CLI (`widget-data`, `widget-job`, `widget-refresh`) with Bun.
