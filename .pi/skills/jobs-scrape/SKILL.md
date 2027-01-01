---
name: jobs-scrape
description: Scrape job sites (ApplyNest, Internshala, Unstop, company ATS boards, and browser-rendered Naukri/Indeed/Foundit/YC/Instahyre/Startup Jobs) into the local job database. Uses HTTP for API/HTML sources and the Pi Roam Browser panel on the right of the chat (forktheseguys__browser__tools__*) for rendered sources. Use when asked to scrape/fetch/refresh jobs, run /scrape, or add/repair a job source.
---

# Jobs Scrape skill

Run everything from the Jobs project root (`/Users/yashwanth/Developer/Portfolio/Jobs`). Never write outside this root.

## Two halves

1. **HTTP sources — CLI, no browser**: ApplyNest, company ATS boards (Greenhouse/Lever/Ashby/SmartRecruiters), Internshala, Unstop, Freshersworld, RemoteOK, Remotive, Wellfound.
2. **Browser-rendered sources — Pi Roam Browser widget** (the panel on the right side of the chat, plugin `forktheseguys.browser`): Naukri, Indeed India, Foundit, Y Combinator, Instahyre, Startup Jobs, LinkedIn (disabled by default). The **agent** drives the panel with `forktheseguys__browser__tools__*` tools; the CLI gives the plan and ingests the captured cards.

The project no longer uses `terminal-browser` or `rex split`. The Browser panel opens beside the chat automatically when a browser tool is used; it only opens `http(s)` addresses.

## Commands

```bash
bun src/cli.ts scrape                      # all enabled HTTP sources (browser sources listed as pending)
bun src/cli.ts scrape --source applynest   # one source (repeatable / comma separated)
bun src/cli.ts browser-plan --source naukri,startupjobs   # JSON: URLs + wait selector + extraction JS
bun src/cli.ts ingest --source naukri --file .state/captured/naukri.json   # store captured cards
bun src/cli.ts doctor                      # check config/DB/resume/.env
bun src/cli.ts sources --write-doc         # regenerate docs/SOURCES.md
```

## Step 1 — HTTP sources

Run `bun src/cli.ts scrape` (or with the `--source` ids the user gave, if any of them are HTTP sources). It runs the HTTP connectors, upserts into `data/jobs.db`, writes `data/raw/<timestamp>/<source>.jsonl`, logs the runs, and prints the summary table plus the pending browser sources. (For the normal daily flow the Jobs Factory panel in the side area runs `bun src/cli.ts widget-refresh` on its own — scrape + rank, no chat output.)

## Step 2 — Browser sources through the Browser panel

For the pending browser sources (or the browser ids the user named), run this in **code mode** — edit `SOURCES` to the ids you want:

```js
// Browser-source scrape through the Pi Roam Browser panel (code mode).
const SOURCES = ["startupjobs"]; // naukri, indeed, foundit, yc, instahyre, startupjobs, linkedin
const root = "/Users/yashwanth/Developer/Portfolio/Jobs";
const planOut = await tools.bash({ command: `cd ${root} && bun src/cli.ts browser-plan --source ${SOURCES.join(",")}` });
const plan = JSON.parse(planOut.output);
const B = (name, args) => tools[`forktheseguys__browser__tools__${name}`](args);
const BLOCKED = /captcha|are you a robot|verify you are human|access denied|attention required|just a moment|cloudflare|bot check/i;
const LOGIN = /\/login|\/nlogin|\/signin|sign in to continue|login to continue|authwall/i;
for (const src of plan.sources) {
  const pages = [];
  for (const step of src.steps) {
    await B("navigate", { url: step.url });
    const sel = step.wait_for ? JSON.stringify(step.wait_for) : "null";
    const wait = Number(step.wait_ms ?? 2500);
    const script = `(async () => {
      const sel = ${sel};
      const deadline = Date.now() + ${wait + 2000};
      const read = () => { try { return (${step.extract_js}); } catch (e) { return "[]"; } };
      let cards = [];
      for (;;) {
        try {
          if (!sel || document.querySelectorAll(sel).length) cards = JSON.parse(read() || "[]");
        } catch (e) { cards = []; }
        if (cards && cards.length) break;
        if (Date.now() > deadline) break;
        await new Promise(r => setTimeout(r, 400));
      }
      return JSON.stringify({
        url: location.href, title: document.title,
        body: (document.body ? document.body.innerText : "").slice(0, 400),
        cards: Array.isArray(cards) ? cards : [],
      });
    })()`;
    const page = JSON.parse(await B("evaluate", { script }));
    const hay = `${page.title} ${page.url} ${page.body}`;
    const blocked = BLOCKED.test(hay) ? "captcha / bot check" : LOGIN.test(page.url) ? "login wall" : null;
    pages.push({ url: page.url || step.url, title: page.title, blocked, cards: page.cards, meta: step.meta || {} });
    if (blocked) break;
    await tools.bash({ command: "sleep 1" }); // politeness delay between pages
  }
  const file = `${root}/.state/captured/${src.id}.json`;
  await tools.write({ path: file, content: JSON.stringify({ source: src.id, captured_at: new Date().toISOString(), pages }, null, 2) });
  if (pages.some((p) => p.blocked)) {
    text(`${src.id}: stopped on ${pages.find((p) => p.blocked).blocked} at ${pages.find((p) => p.blocked).url}`);
    break;
  }
  const out = await tools.bash({ command: `cd ${root} && bun src/cli.ts ingest --source ${src.id} --file .state/captured/${src.id}.json` });
  text(out.output);
}
```

Notes:
- `browser-plan` returns each step's `url`, `wait_for`, `wait_ms`, `extract_js` and `meta` (copy `step.meta` into the captured page — Foundit needs query/location from it).
- The panel is visible on the right while this runs; each `navigate` shows the real page.
- If a page is a **captcha / bot check / login wall**, the snippet stops and does not ingest. Report the exact page/URL and ask the user to resolve it in the **Browser panel on the right** (sign in there — the session persists per project; never bypass or automate a captcha/login). Then re-run that source.
- Browser captures land in `.state/captured/<source>.json`; `ingest` writes `data/raw/<timestamp>/<source>.jsonl` and upserts into `data/jobs.db`.
- If a browser source has zero steps or all pages return zero cards, report that plainly; do not invent jobs.

## Step 3 — Report

Show the summary for HTTP sources and each ingest (source, fetched, new, updated, raw dir). Mention any browser source stopped on a login/captcha wall. Suggest `/rank` next.

## Sources (registry: `config/sources.json`, human doc: `docs/SOURCES.md`)

| Source id | Method | Connector |
|---|---|---|
| `applynest` | Public JSON API `api.applynest.in/api/public/opportunities` | `src/connectors/applynest.ts` |
| `ats_greenhouse` `ats_lever` `ats_ashby` `ats_smartrecruiters` | Company ATS boards JSON (`config/companies.json`, ~55 companies) | `src/connectors/ats.ts` |
| `internshala` | 12 category pages, server-rendered HTML cards | `src/connectors/internshala.ts` |
| `unstop` | Public API `unstop.com/api/public/opportunity/search-result` | `src/connectors/unstop.ts` |
| `freshersworld` | Server-rendered HTML cards | `src/connectors/freshersworld.ts` |
| `remoteok` `remotive` | Public JSON APIs | `src/connectors/remoteok.ts`, `remotive.ts` |
| `wellfound` | Role pages over HTTP (embedded Apollo JSON) | `src/connectors/wellfound.ts` |
| `naukri` | **Browser panel** → DOM `.srp-jobtuple-wrapper` cards (internal API needs recaptcha → never called) | `src/connectors/naukri.ts` |
| `indeed` | **Browser panel** → DOM `div.job_seen_beacon` (5 queries × 2 pages, Bengaluru) | `src/connectors/indeed.ts` |
| `foundit` | **Browser panel** → DOM `.cardContainer` (client-rendered) | `src/connectors/foundit.ts` |
| `yc` | **Browser panel** → DOM `a[href^="/jobs/"]` cards on workatastartup.com | `src/connectors/yc.ts` |
| `instahyre` | **Browser panel** → Angular scope data from `.employer-block` | `src/connectors/instahyre.ts` |
| `startupjobs` | **Browser panel** → DOM `[data-post-id]` cards (3 pages) | `src/connectors/startupjobs.ts` |
| `linkedin` | **Browser panel** connector, disabled by default (auth wall) — user signs in in the panel, then enable in `config/sources.json` | `src/connectors/linkedin.ts` |

## Where data is saved

- **Raw payloads**: `data/raw/<timestamp>/<source>.jsonl`
- **Normalized + deduped jobs**: SQLite `data/jobs.db` table `jobs` (`dedupe_key = company::title::city`)
- **Run log**: `data/jobs.db` table `runs` + `data/exports/last-scrape.json`
- **Browser captures**: `.state/captured/<source>.json`
- **Applications**: `data/exports/applications/<job-id>/`

## Adding / repairing a source

1. Add/edit entry in `config/sources.json` (id, method, endpoint/category_urls/queries, `enabled`, rate limit, notes).
2. HTTP connectors go in `src/scrape.ts` `CONNECTORS`; browser connectors go in `src/connectors/<name>.ts` as `{ plan(source), parse(source, capture) }` and are registered in `src/browser-sources.ts`.
3. Add companies to `config/companies.json` for ATS boards.
4. Test: `bun src/cli.ts scrape --source <id>` (HTTP) or `browser-plan` + the code-mode snippet (browser); verify counts, then `bun src/cli.ts sources --write-doc`.
5. Never scrape authenticated sites without the user's explicit go-ahead; respect rate limits; never bypass captcha/login.
