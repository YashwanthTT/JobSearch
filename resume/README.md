# Resume workspace

Single source of truth for Yashwanth's resume. Everything lives inside the `Jobs/` root.

| File | Purpose |
|---|---|
| `Yashwanth_T_Resume.pdf` | Original resume PDF (kept untouched as reference). |
| `master.json` | **Editable master data** — contact, education, experience, skills, projects, achievements. Update this file when anything changes. |
| `resume.typ` | Typst template that renders any resume JSON (ATS-friendly, single page, US Letter). |
| `resume.pdf` | Master resume built from `master.json`. |
| `build.ts` | Builds `master.json` → PDF (or any variant JSON → PDF). |
| `tailor.ts` | Creates a job-specific variant (re-ranked skills/projects/bullets + optional summary) and compiles it to PDF. |
| `variants/` | Per-job tailored resumes (`<slug>.json` + `<slug>.pdf`). Generated; safe to delete/regenerate. |

## Update the master resume

Edit `master.json`, then:

```bash
cd /Users/yashwanth/Developer/Portfolio/Jobs/resume
bun build.ts          # writes resume.pdf
```

Keep it to one page; check the built PDF before sharing.

## Custom resume for a job application

```bash
# put the job description text in a file, e.g. /tmp/jd.txt
bun tailor.ts \
  --jd /tmp/jd.txt \
  --slug acme-swe-intern \
  --company "Acme" \
  --role "Software Engineer Intern" \
  --max-projects 3 \
  --summary "Pre-final year B.Tech CSE student (CGPA 8.36) with hands-on backend and AI-agent experience across Python, TypeScript, AWS and Kubernetes."
```

Outputs:

- `variants/acme-swe-intern.json` — the tailored variant (full snapshot, `master.json` untouched)
- `variants/acme-swe-intern.pdf` — compiled ATS-friendly resume

Options: `--summary-file <file>`, `--out-dir <dir>` (e.g. the job's application packet folder),
`--no-compile`.

### What `tailor.ts` does

- Ranks **skills** within each category and orders categories by JD keyword relevance. Keeps all
  skills (no content removed).
- Ranks **projects** by tech + JD keyword overlap; keeps the top N with `--max-projects`.
- Re-ranks **bullets** in projects and experience so the most relevant are first.
- Optionally prepends a **Summary** section (usually written by the `resume-tailor` subagent).
- **Never invents content** — it only reorders your real data. Review the PDF before applying.

The Jobs factory (`resume-tailor` agent, Phase 4) calls this script per shortlisted job and copies
`variants/<slug>.pdf` into `../data/exports/applications/<job-id>/resume.pdf`.

## Requirements

- `bun` and `typst` on PATH (both installed).
