---
description: Rank scraped PAID internships (stipend ≥ ₹20,000/month) against Yashwanth's profile and show the shortlist
argument-hint: "[top N]"
---
Read `.pi/skills/jobs-rank/SKILL.md` and follow it. Work only inside `/Users/yashwanth/Developer/Portfolio/Jobs`.

User arguments: `$@`

1. Run `bun src/cli.ts rank --top <N>` where `<N>` is the user's number if they gave one (default 12).
2. Read `data/exports/ranked.md` and reply with a concise ranked list of top **paid internships (stipend > ₹20,000/month, Bengaluru or remote)**:
   - rank number, score, title — company, location/work mode, stipend, matched skills, apply link, and job id/rank.
   - 8–12 entries unless the user asked for more.
3. Add a short stats line (total ranked, shortlisted, skipped, top skip reasons incl. unpaid/low/no-stipend internships) and note the files are `data/exports/ranked.md` and `data/exports/ranked.json`.
4. To browse and apply, the user opens the **Jobs** panel in the right-side "+" menu (local.jobs-factory plugin): ranked list, details, Scrape and Apply buttons, no chat tokens.
5. End with: "Apply with `/apply <url>` (or `/apply <rank>` / `/apply <job-id>`)."
