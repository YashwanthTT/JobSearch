import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { loadScoring } from "./lib/config";
import { allJobs, openDb } from "./lib/db";
import { EXPORT_DIR } from "./lib/paths";
import { parseMonthlyStipend } from "./lib/stipend";
import { clean, parseDateMs } from "./lib/text";

function countBy<T>(items: T[], key: (item: T) => string): Record<string, number> {
	const out: Record<string, number> = {};
	for (const item of items) {
		const k = key(item);
		out[k] = (out[k] ?? 0) + 1;
	}
	return out;
}

export interface HtmlResult {
	file: string;
	total: number;
	shortlisted: number;
	paid: number;
}

/** Generate a self-contained HTML dashboard of every stored job at data/exports/jobs.html. */
export function writeJobsHtml(): HtmlResult {
	const db = openDb();
	const jobs = allJobs(db);
	const scoring = loadScoring();
	const internCfg = scoring.internship_filter ?? {};
	const minStipend = Number(internCfg.min_stipend_monthly ?? 20000);

	let ranked: any = null;
	const rankedFile = path.join(EXPORT_DIR, "ranked.json");
	if (existsSync(rankedFile)) {
		try {
			ranked = JSON.parse(readFileSync(rankedFile, "utf8"));
		} catch {
			ranked = null;
		}
	}
	const rankById = new Map<string, { rank: number; matched: string[] }>();
	for (const e of ranked?.shortlist ?? []) {
		rankById.set(e.id, { rank: Number(e.rank), matched: Array.isArray(e.matched_skills) ? e.matched_skills : [] });
	}

	const items = jobs.map((job) => {
		let skills: string[] = [];
		let reasons: string[] = [];
		let gaps: string[] = [];
		try {
			skills = JSON.parse(job.skills_json || "[]");
		} catch {
			skills = [];
		}
		try {
			reasons = JSON.parse(job.reasons_json || "[]");
		} catch {
			reasons = [];
		}
		try {
			gaps = JSON.parse(job.gaps_json || "[]");
		} catch {
			gaps = [];
		}
		const info = rankById.get(job.id);
		const stipend = job.category === "internship" ? parseMonthlyStipend(job.compensation) : null;
		return {
			id: job.id,
			rank: info?.rank ?? null,
			score: job.score != null ? Math.round(Number(job.score) * 10) / 10 : null,
			title: job.title,
			company: job.company ?? "",
			location: job.location ?? "",
			mode: job.work_mode ?? "",
			cat: job.category ?? "",
			comp: job.compensation ?? "",
			stipend,
			source: job.source,
			verdict: job.verdict ?? "",
			apply: job.apply_url ?? job.source_url ?? "",
			sourceUrl: job.source_url ?? "",
			posted: job.posted_date ?? "",
			deadline: job.deadline ?? "",
			postedTs: parseDateMs(job.posted_date) ?? null,
			status: job.status ?? "new",
			skills: skills.slice(0, 10),
			matched: info?.matched?.slice(0, 10) ?? [],
			reasons: reasons.slice(0, 6),
			gaps: gaps.slice(0, 3),
			desc: clean(job.description ?? "").slice(0, 260),
		};
	});

	// Default order: shortlisted first (by rank), then everything else by score.
	items.sort((a, b) => {
		const ar = a.rank ?? 1e9;
		const br = b.rank ?? 1e9;
		if (ar !== br) return ar - br;
		return (b.score ?? -1) - (a.score ?? -1);
	});

	const stats = {
		total: items.length,
		shortlisted: items.filter((i) => i.rank != null).length,
		paid: items.filter((i) => i.cat === "internship" && i.stipend != null && i.stipend >= minStipend).length,
		prepared: items.filter((i) => i.status === "prepared").length,
		applied: items.filter((i) => i.status === "applied").length,
		minStipend,
		sources: countBy(items, (i) => i.source),
		categories: countBy(items, (i) => i.cat || "unknown"),
		generatedAt: new Date().toISOString(),
	};

	const payload = JSON.stringify({ stats, jobs: items })
		.replace(/</g, "\\u003c")
		.replace(/\u2028/g, "\\u2028")
		.replace(/\u2029/g, "\\u2029");

	const html = HTML_HEAD + payload + HTML_TAIL;
	mkdirSync(EXPORT_DIR, { recursive: true });
	const file = path.join(EXPORT_DIR, "jobs.html");
	writeFileSync(file, html);
	return { file, total: stats.total, shortlisted: stats.shortlisted, paid: stats.paid };
}

const HTML_HEAD = String.raw`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Jobs Factory — All Jobs</title>
<style>
  :root {
    --bg: #f4f6fb; --card: #ffffff; --ink: #101828; --muted: #667085; --line: #e4e7ec;
    --brand: #4f46e5; --brand-soft: #eef2ff; --green: #067647; --green-soft: #ecfdf3;
    --amber: #b54708; --amber-soft: #fffaeb; --red: #b42318; --red-soft: #fef3f2;
    --blue-soft: #eff8ff; --blue: #175cd3; --radius: 14px;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: var(--bg); color: var(--ink); line-height: 1.45; }
  a { color: var(--brand); text-decoration: none; }
  a:hover { text-decoration: underline; }
  header.hero { padding: 28px 20px 14px; max-width: 1180px; margin: 0 auto; }
  .hero h1 { margin: 0 0 4px; font-size: 26px; letter-spacing: -0.02em; }
  .hero p.sub { margin: 0 0 14px; color: var(--muted); font-size: 14px; }
  .stats { display: flex; flex-wrap: wrap; gap: 10px; }
  .stat { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 10px 14px; min-width: 120px; }
  .stat .n { font-size: 20px; font-weight: 700; line-height: 1.1; }
  .stat .l { font-size: 12px; color: var(--muted); margin-top: 2px; }
  .stat.hl .n { color: var(--brand); }
  .stat.green .n { color: var(--green); }
  .toolbar { position: sticky; top: 0; z-index: 20; background: rgba(244,246,251,0.94); backdrop-filter: blur(10px); border-bottom: 1px solid var(--line); padding: 12px 20px; }
  .toolbar-inner { max-width: 1180px; margin: 0 auto; display: flex; flex-direction: column; gap: 10px; }
  .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  #f-search { flex: 1 1 260px; min-width: 220px; padding: 10px 12px; border: 1px solid var(--line); border-radius: 10px; font-size: 14px; background: var(--card); }
  select { padding: 9px 10px; border: 1px solid var(--line); border-radius: 10px; background: var(--card); font-size: 13px; color: var(--ink); }
  .chip { border: 1px solid var(--line); background: var(--card); color: var(--ink); padding: 8px 12px; border-radius: 999px; font-size: 13px; cursor: pointer; font-weight: 600; }
  .chip:hover { border-color: #c7d2fe; }
  .chip.active { background: var(--brand); border-color: var(--brand); color: #fff; }
  .chip small { font-weight: 500; opacity: .8; margin-left: 4px; }
  #count { margin-left: auto; font-size: 13px; color: var(--muted); }
  main { max-width: 1180px; margin: 0 auto; padding: 16px 20px 40px; }
  .list { display: flex; flex-direction: column; gap: 12px; }
  .job { background: var(--card); border: 1px solid var(--line); border-radius: var(--radius); padding: 16px 18px; box-shadow: 0 1px 2px rgba(16,24,40,.03); }
  .job.short { border-left: 4px solid var(--brand); }
  .job-top { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 8px; }
  .badge { display: inline-block; padding: 3px 9px; border-radius: 999px; font-size: 11.5px; font-weight: 700; background: #f2f4f7; color: #344054; }
  .badge.rank { background: var(--brand); color: #fff; }
  .badge.score { background: var(--brand-soft); color: var(--brand); }
  .badge.short { background: var(--green-soft); color: var(--green); }
  .badge.cat.internship { background: var(--green-soft); color: var(--green); }
  .badge.cat.job { background: var(--blue-soft); color: var(--blue); }
  .badge.src { background: #f2f4f7; color: #475467; font-weight: 600; }
  .badge.applied { background: var(--green); color: #fff; }
  .badge.prep { background: var(--amber-soft); color: var(--amber); }
  .job h2 { margin: 0; font-size: 17px; line-height: 1.3; }
  .job h2 a { color: var(--ink); }
  .job h2 a:hover { color: var(--brand); }
  .company { font-size: 14px; font-weight: 600; color: #344054; margin-top: 2px; }
  .meta { display: flex; flex-wrap: wrap; gap: 6px 14px; margin-top: 8px; font-size: 13px; color: var(--muted); }
  .meta b { color: #344054; font-weight: 600; }
  .skills { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .skill { font-size: 11.5px; background: var(--brand-soft); color: #3730a3; border-radius: 6px; padding: 3px 7px; font-weight: 600; }
  .why { margin-top: 8px; font-size: 12.5px; color: var(--muted); }
  .why .gap { color: var(--amber); }
  .job-actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-top: 12px; font-size: 13px; }
  .btn { display: inline-block; padding: 7px 11px; border-radius: 9px; border: 1px solid var(--line); background: #fff; color: var(--ink); font-weight: 600; cursor: pointer; font-size: 12.5px; }
  .btn:hover { border-color: #c7d2fe; text-decoration: none; }
  .btn.primary { background: var(--brand); border-color: var(--brand); color: #fff; }
  .btn.primary:hover { opacity: .92; }
  .jobid { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11.5px; color: var(--muted); background: #f8fafc; padding: 3px 6px; border-radius: 6px; }
  details.desc { margin-top: 8px; font-size: 12.5px; color: var(--muted); }
  details.desc summary { cursor: pointer; color: #475467; }
  details.desc p { margin: 6px 0 0; }
  #more { margin: 18px auto 0; display: block; padding: 10px 18px; border-radius: 10px; border: 1px solid var(--line); background: var(--card); cursor: pointer; font-weight: 600; }
  #more:hover { border-color: #c7d2fe; }
  .empty { text-align: center; padding: 50px 20px; color: var(--muted); }
  footer { max-width: 1180px; margin: 0 auto; padding: 0 20px 30px; color: var(--muted); font-size: 12px; }
</style>
</head>
<body>
<header class="hero">
  <h1>Jobs Factory</h1>
  <p class="sub">All scraped jobs for Yashwanth T · paid internships ≥ ₹<span id="minstip">20000</span>/month · Bengaluru + Remote/WFH · apply through the right-side browser pane with <code>/apply &lt;url&gt;</code></p>
  <div class="stats" id="stats"></div>
</header>

<div class="toolbar">
  <div class="toolbar-inner">
    <div class="row">
      <input id="f-search" type="search" placeholder="Search title, company, location, skills, description…" autocomplete="off" />
      <button class="chip active" data-view="all">All</button>
      <button class="chip" data-view="shortlist">Shortlisted</button>
      <button class="chip" data-view="paid">Paid internships</button>
      <button class="chip" data-view="applied">Applied / prepared</button>
    </div>
    <div class="row">
      <select id="f-source"><option value="">All sources</option></select>
      <select id="f-cat">
        <option value="">All types</option>
        <option value="internship">Internship</option>
        <option value="job">Full-time / job</option>
      </select>
      <select id="f-loc">
        <option value="">All locations</option>
        <option value="bengaluru">Bengaluru</option>
        <option value="remote">Remote / WFH</option>
        <option value="other">Other / unspecified</option>
      </select>
      <select id="f-sort">
        <option value="score">Sort: score (high → low)</option>
        <option value="rank">Sort: shortlist rank</option>
        <option value="stipend">Sort: stipend (high → low)</option>
        <option value="newest">Sort: newest first</option>
        <option value="company">Sort: company A–Z</option>
        <option value="title">Sort: title A–Z</option>
      </select>
      <span id="count"></span>
    </div>
  </div>
</div>

<main>
  <div id="list" class="list"></div>
  <button id="more" style="display:none"></button>
</main>
<footer id="foot"></footer>

<script id="jobs-data" type="application/json">`;

const HTML_TAIL = String.raw`</script>
<script>
(function () {
  var DATA = JSON.parse(document.getElementById('jobs-data').textContent);
  var jobs = DATA.jobs;
  var stats = DATA.stats;
  var PAGE = 60;
  var state = { q: '', view: 'all', source: '', cat: '', loc: '', sort: 'score', limit: PAGE };

  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function fmtNum(n) { return Number(n).toLocaleString('en-IN'); }
  function safeUrl(u) { return /^https?:\/\//i.test(String(u || '')) ? String(u) : ''; }

  // Header stats
  var st = [
    { n: stats.total, l: 'total jobs', cls: '' },
    { n: stats.shortlisted, l: 'shortlisted (paid internships)', cls: 'hl' },
    { n: stats.paid, l: 'paid internships ≥ ₹' + fmtNum(stats.minStipend) + '/mo', cls: 'green' },
    { n: stats.prepared, l: 'prepared', cls: '' },
    { n: stats.applied, l: 'applied', cls: '' }
  ];
  $('stats').innerHTML = st.map(function (x) {
    return '<div class="stat ' + x.cls + '"><div class="n">' + fmtNum(x.n) + '</div><div class="l">' + esc(x.l) + '</div></div>';
  }).join('');
  $('minstip').textContent = fmtNum(stats.minStipend);
  $('foot').innerHTML = 'Generated ' + esc(new Date(stats.generatedAt).toLocaleString()) + ' · ' + esc(stats.total) + ' jobs in data/jobs.db · files: data/exports/jobs.html, data/exports/ranked.md, data/exports/ranked.json · To apply, use <code>/apply &lt;url&gt;</code> or <code>/apply &lt;rank&gt;</code> in Pi.';

  // Source filter options
  var srcCounts = stats.sources || {};
  Object.keys(srcCounts).sort(function (a, b) { return srcCounts[b] - srcCounts[a]; }).forEach(function (s) {
    var o = document.createElement('option');
    o.value = s;
    o.textContent = s + ' (' + fmtNum(srcCounts[s]) + ')';
    $('f-source').appendChild(o);
  });

  // View chip counts
  var viewCounts = {
    all: jobs.length,
    shortlist: jobs.filter(function (j) { return j.rank != null; }).length,
    paid: jobs.filter(function (j) { return j.cat === 'internship' && j.stipend != null && j.stipend >= stats.minStipend; }).length,
    applied: jobs.filter(function (j) { return j.status === 'applied' || j.status === 'prepared'; }).length
  };
  document.querySelectorAll('.chip[data-view]').forEach(function (btn) {
    var v = btn.getAttribute('data-view');
    btn.innerHTML = btn.textContent + '<small>' + fmtNum(viewCounts[v] || 0) + '</small>';
  });

  function matchLoc(j, v) {
    var hay = (j.location + ' ' + j.mode).toLowerCase();
    var isBlr = /bengaluru|bangalore|bengalooru/.test(hay);
    var isRem = j.mode === 'Remote' || /remote|wfh|work from home|work-from-home|anywhere/.test(hay);
    if (v === 'bengaluru') return isBlr;
    if (v === 'remote') return isRem && !isBlr;
    if (v === 'other') return !isBlr && !isRem;
    return true;
  }

  function filtered() {
    var q = state.q.trim().toLowerCase();
    var arr = jobs.filter(function (j) {
      if (state.view === 'shortlist' && j.rank == null) return false;
      if (state.view === 'paid' && !(j.cat === 'internship' && j.stipend != null && j.stipend >= stats.minStipend)) return false;
      if (state.view === 'applied' && j.status !== 'applied' && j.status !== 'prepared') return false;
      if (state.source && j.source !== state.source) return false;
      if (state.cat && j.cat !== state.cat) return false;
      if (state.loc && !matchLoc(j, state.loc)) return false;
      if (q) {
        var hay = (j.title + ' ' + j.company + ' ' + j.location + ' ' + j.mode + ' ' + j.comp + ' ' +
          (j.skills || []).join(' ') + ' ' + (j.matched || []).join(' ') + ' ' + j.desc + ' ' + j.source).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    var s = state.sort;
    arr.sort(function (a, b) {
      if (s === 'score') { return (b.score == null ? -1 : b.score) - (a.score == null ? -1 : a.score); }
      if (s === 'rank') { return (a.rank == null ? 1e9 : a.rank) - (b.rank == null ? 1e9 : b.rank) || (b.score || 0) - (a.score || 0); }
      if (s === 'stipend') { return (b.stipend == null ? -1 : b.stipend) - (a.stipend == null ? -1 : a.stipend); }
      if (s === 'newest') { return (b.postedTs || 0) - (a.postedTs || 0); }
      if (s === 'company') { return String(a.company).localeCompare(String(b.company)); }
      if (s === 'title') { return String(a.title).localeCompare(String(b.title)); }
      return 0;
    });
    return arr;
  }

  function cardHtml(j) {
    var badges = '';
    if (j.rank != null) badges += '<span class="badge rank">#' + j.rank + '</span>';
    if (j.score != null) badges += '<span class="badge score">score ' + Number(j.score).toFixed(1) + '</span>';
    if (j.cat) badges += '<span class="badge cat ' + esc(j.cat) + '">' + esc(j.cat) + '</span>';
    if (j.rank != null) badges += '<span class="badge short">shortlisted</span>';
    if (j.status === 'applied') badges += '<span class="badge applied">applied</span>';
    else if (j.status === 'prepared') badges += '<span class="badge prep">prepared</span>';
    badges += '<span class="badge src">' + esc(j.source) + '</span>';

    var loc = [j.location, j.mode].filter(Boolean).join(' · ') || 'Location n/a';
    var comp = j.comp || (j.stipend != null ? '₹' + fmtNum(j.stipend) + '/month (est.)' : 'Stipend n/a');
    var applyUrl = safeUrl(j.apply);
    var sourceUrl = safeUrl(j.sourceUrl);

    var titleHtml = applyUrl
      ? '<a href="' + esc(applyUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(j.title) + '</a>'
      : esc(j.title);

    var skills = (j.matched && j.matched.length ? j.matched : j.skills) || [];
    var skillsHtml = skills.slice(0, 12).map(function (s) { return '<span class="skill">' + esc(s) + '</span>'; }).join('');

    var why = (j.reasons || []).slice(0, 5).join(' · ');
    var gaps = (j.gaps || []).slice(0, 2).join(' · ');
    var whyHtml = '';
    if (why) whyHtml += '<div class="why">' + esc(why) + '</div>';
    if (gaps) whyHtml += '<div class="why"><span class="gap">Gaps: ' + esc(gaps) + '</span></div>';

    var actions = '';
    if (applyUrl) actions += '<a class="btn primary" href="' + esc(applyUrl) + '" target="_blank" rel="noopener noreferrer">Open apply link ↗</a>';
    if (sourceUrl && sourceUrl !== applyUrl) actions += '<a class="btn" href="' + esc(sourceUrl) + '" target="_blank" rel="noopener noreferrer">Source page ↗</a>';
    actions += '<span class="jobid" title="job id for /apply">' + esc(j.id) + '</span>';

    var posted = j.posted ? '<span>Posted: <b>' + esc(j.posted) + '</b></span>' : '';
    var deadline = j.deadline ? '<span>Deadline: <b>' + esc(j.deadline) + '</b></span>' : '';
    var desc = j.desc ? '<details class="desc"><summary>Description</summary><p>' + esc(j.desc) + '</p></details>' : '';

    return '<article class="job' + (j.rank != null ? ' short' : '') + '">' +
      '<div class="job-top">' + badges + '</div>' +
      '<h2>' + titleHtml + '</h2>' +
      '<div class="company">' + esc(j.company || 'Unknown company') + '</div>' +
      '<div class="meta"><span>📍 ' + esc(loc) + '</span><span>💰 <b>' + esc(comp) + '</b></span>' + posted + deadline + '</div>' +
      (skillsHtml ? '<div class="skills">' + skillsHtml + '</div>' : '') +
      whyHtml +
      '<div class="job-actions">' + actions + '</div>' +
      desc +
      '</article>';
  }

  var current = [];
  function render(reset) {
    var list = $('list');
    if (reset) {
      list.innerHTML = '';
      state.limit = PAGE;
    }
    var total = current.length;
    var slice = current.slice(reset ? 0 : state.limit - PAGE, state.limit);
    // When appending, state.limit was already incremented by load-more handler.
    if (reset) {
      list.innerHTML = current.slice(0, state.limit).map(cardHtml).join('');
    } else {
      list.insertAdjacentHTML('beforeend', current.slice(state.limit - PAGE, state.limit).map(cardHtml).join(''));
    }
    $('count').textContent = total === 0 ? 'No matches' : 'Showing ' + Math.min(state.limit, total) + ' of ' + fmtNum(total);
    if (total === 0) {
      list.innerHTML = '<div class="empty">No jobs match these filters.<br>Try clearing the search or switching the view.</div>';
    }
    var more = $('more');
    if (state.limit < total) {
      more.style.display = 'block';
      more.textContent = 'Load more (' + fmtNum(total - state.limit) + ' remaining)';
    } else {
      more.style.display = 'none';
    }
  }

  function applyFilters() {
    current = filtered();
    render(true);
  }

  $('f-search').addEventListener('input', function (e) { state.q = e.target.value; applyFilters(); });
  $('f-source').addEventListener('change', function (e) { state.source = e.target.value; applyFilters(); });
  $('f-cat').addEventListener('change', function (e) { state.cat = e.target.value; applyFilters(); });
  $('f-loc').addEventListener('change', function (e) { state.loc = e.target.value; applyFilters(); });
  $('f-sort').addEventListener('change', function (e) { state.sort = e.target.value; applyFilters(); });
  document.querySelectorAll('.chip[data-view]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.chip[data-view]').forEach(function (b) { b.classList.remove('active'); });
      btn.classList.add('active');
      state.view = btn.getAttribute('data-view');
      applyFilters();
    });
  });
  $('more').addEventListener('click', function () {
    state.limit += PAGE;
    render(false);
  });

  applyFilters();
})();
</script>
</body>
</html>
`;
