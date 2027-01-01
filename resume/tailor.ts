#!/usr/bin/env bun
/**
 * Tailor the master resume for a specific job description (deterministic, keyword-based).
 *
 * It does NOT invent content. It re-ranks your real skills, projects, and bullets so the
 * most JD-relevant ones appear first, optionally keeps the top N projects, and can include
 * a summary (usually written by the LLM resume-tailor agent). The result is a variant JSON
 * plus a compiled PDF, leaving master.json untouched.
 *
 * Usage:
 *   bun tailor.ts --jd /path/to/jd.txt --slug acme-sde-intern \
 *     [--company "Acme"] [--role "SDE Intern"] [--max-projects 3] \
 *     [--summary "2-line summary"] [--summary-file file.txt] \
 *     [--out-dir variants] [--no-compile]
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import path from "node:path";
import { compileResume } from "./build.ts";

const DIR = import.meta.dir;

const ALIASES: Record<string, string[]> = {
	python: ["python"],
	typescript: ["typescript", "ts"],
	javascript: ["javascript", "js"],
	go: ["golang", "go"],
	sql: ["sql", "mysql", "postgres", "sqlite"],
	"react.js": ["react", "reactjs", "react.js"],
	"node.js": ["node.js", "nodejs", "node"],
	"express.js": ["express", "expressjs", "express.js"],
	"rest apis": ["rest api", "restful", "rest", "api", "apis"],
	"tailwind css": ["tailwind", "tailwindcss"],
	html5: ["html", "html5"],
	css3: ["css", "css3"],
	openui: ["openui"],
	aws: ["aws", "amazon web services", "ec2", "s3", "vpc", "iam"],
	docker: ["docker", "container", "containers", "containerized"],
	kubernetes: ["kubernetes", "k8s"],
	terraform: ["terraform", "iac", "infrastructure as code"],
	"github actions": ["github actions", "ci/cd", "cicd", "ci cd", "pipeline"],
	"ci/cd": ["ci/cd", "cicd", "ci cd", "continuous integration", "continuous delivery"],
	linux: ["linux", "unix"],
	postgresql: ["postgresql", "postgres", "postgres sql"],
	mongodb: ["mongodb", "mongo"],
	redis: ["redis", "queue", "queues", "caching"],
	"llm apis": ["llm", "llms", "openai", "anthropic", "gemini", "gpt", "generative ai", "genai"],
	"ai agents": ["ai agent", "ai agents", "agent", "agents", "agentic"],
	"agentic workflows": ["agentic", "workflow", "workflows", "multi-step"],
	"prompt engineering": ["prompt", "prompting", "prompt engineering"],
	"machine learning": ["machine learning", "ml", "deep learning", "neural"],
	"http/https": ["http", "https"],
	dns: ["dns"],
	"tcp/ip": ["tcp", "tcp/ip", "ip"],
	"load balancing": ["load balanc", "load balancer"],
	git: ["git"],
	github: ["github"],
	postman: ["postman"],
	browserbase: ["browserbase", "cloud browser"],
	stagehand: ["stagehand", "browser automation", "browser"],
	llms: ["llm", "llms"],
};

const STOPWORDS = new Set(
	`the a an and or of to in for with on by from as at is are was were be been being we you your our
	this that these those will would can could should may might must do does did done have has had not
	but if then than then there here their they them it its who which what when where how all any more
	most other such only own same so too very just also within role team teams work working build building
	built develop developed developer developers design designed implement implemented experience years
	year strong etc across into about using use used new including include includes skills ability able
	student students internship intern interns engineer engineering software looking join help support
	company companies job position candidate candidates application apply requirements responsibilities
	required preferred plus good great excellent knowledge understanding familiar familiarity
	opportunity opportunities growth learning`.split(/\s+/),
);

function countOccurrences(text: string, term: string): number {
	const escaped = term.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	if (!escaped) return 0;
	const re = new RegExp(`(^|[^a-z0-9+#])${escaped}(?=$|[^a-z0-9+#])`, "gi");
	return text.match(re)?.length ?? 0;
}

function skillScore(item: string, jdLower: string): number {
	const base = item.toLowerCase();
	const key = base.replace(/\s*\(.*\)\s*$/, "").trim();
	const terms = new Set<string>();
	const add = (t: string) => {
		const v = t.toLowerCase().trim();
		if (v) terms.add(v);
	};
	add(key);
	add(base);
	for (const alias of ALIASES[key] ?? []) add(alias);
	const paren = base.match(/\(([^)]+)\)/);
	if (paren) paren[1].split(",").forEach((x) => add(x));
	let score = 0;
	for (const term of terms) score += countOccurrences(jdLower, term);
	return score;
}

function jdTokenFreq(jdLower: string): Map<string, number> {
	const freq = new Map<string, number>();
	const tokens = jdLower.match(/[a-z][a-z0-9+#.-]{1,}/g) ?? [];
	for (const raw of tokens) {
		const token = raw.replace(/[.]+$/, "");
		if (token.length < 2 || STOPWORDS.has(token)) continue;
		freq.set(token, (freq.get(token) ?? 0) + 1);
	}
	return freq;
}

function textRelevance(text: string, freq: Map<string, number>): number {
	const lower = text.toLowerCase();
	const tokens = new Set(lower.match(/[a-z][a-z0-9+#.-]{1,}/g) ?? []);
	let score = 0;
	for (const t of tokens) {
		const f = freq.get(t);
		if (f) score += 1 + Math.log(1 + f);
	}
	return score;
}

function stableSortByScore<T>(items: T[], score: (item: T) => number): T[] {
	return items
		.map((item, index) => ({ item, index, s: score(item) }))
		.sort((a, b) => b.s - a.s || a.index - b.index)
		.map((x) => x.item);
}

function deepClone<T>(value: T): T {
	return JSON.parse(JSON.stringify(value));
}

type Args = {
	jd: string;
	slug: string;
	company?: string;
	role?: string;
	maxProjects?: number;
	summary?: string;
	summaryFile?: string;
	outDir: string;
	noCompile: boolean;
};

function parseArgs(argv: string[]): Args {
	const args: Args = { jd: "", slug: "", outDir: path.join(DIR, "variants"), noCompile: false };
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		const next = () => argv[++i];
		if (a === "--jd") args.jd = next();
		else if (a === "--slug") args.slug = next();
		else if (a === "--company") args.company = next();
		else if (a === "--role") args.role = next();
		else if (a === "--max-projects") args.maxProjects = Number(next());
		else if (a === "--summary") args.summary = next();
		else if (a === "--summary-file") args.summaryFile = next();
		else if (a === "--out-dir") args.outDir = next();
		else if (a === "--no-compile") args.noCompile = true;
		else if (a === "--help" || a === "-h") {
			console.log(
				[
					"Usage: bun tailor.ts --jd <jd.txt> --slug <slug> [options]",
					"",
					"  --jd <file>            Job description text file (required)",
					"  --slug <slug>          Variant name, e.g. acme-sde-intern (required for predictable names)",
					"  --company <name>       Company name for variant metadata",
					"  --role <title>         Role title for variant metadata",
					"  --max-projects <n>     Keep only the top N most relevant projects",
					"  --summary <text>       Optional summary line for the tailored resume",
					"  --summary-file <file>  Read summary from a file",
					"  --out-dir <dir>        Where to write <slug>.json / <slug>.pdf (default: variants/)",
					"  --no-compile           Skip PDF compilation",
				].join("\n"),
			);
			process.exit(0);
		} else {
			throw new Error(`Unknown argument: ${a}`);
		}
	}
	if (!args.jd) throw new Error("--jd is required");
	if (!args.slug) args.slug = `variant-${Date.now()}`;
	return args;
}

function main() {
	const args = parseArgs(process.argv.slice(2));
	if (!existsSync(args.jd)) throw new Error(`JD file not found: ${args.jd}`);
	const jd = readFileSync(args.jd, "utf8");
	const jdLower = jd.toLowerCase();
	const master = JSON.parse(readFileSync(path.join(DIR, "master.json"), "utf8"));

	const variant = deepClone(master);
	const freq = jdTokenFreq(jdLower);
	const skillRelevance = new Map<string, number>();

	// Skills: rank items within each category and rank categories, keeping all content.
	variant.skills = (variant.skills ?? [])
		.map((cat: any) => {
			const items = stableSortByScore<string>(cat.items, (item) => {
				const s = skillScore(item, jdLower);
				skillRelevance.set(`${cat.category}::${item}`, s);
				return s;
			});
			const total = items.reduce((sum, item) => sum + (skillRelevance.get(`${cat.category}::${item}`) ?? 0), 0);
			return { ...cat, items, _relevance: total };
		})
		.sort((a: any, b: any) => b._relevance - a._relevance)
		.map(({ _relevance, ...cat }: any) => cat);

	// Projects: rank by tech skill hits + JD token overlap; rank bullets within each project.
	variant.projects = (variant.projects ?? [])
		.map((project: any) => {
			const techScore = (project.tech ?? []).reduce(
				(sum: number, t: string) => sum + skillScore(t, jdLower) * 3,
				0,
			);
			const projectText = [project.name, ...(project.tech ?? []), ...(project.bullets ?? [])].join(" ");
			const score = techScore + textRelevance(projectText, freq);
			const bullets = stableSortByScore<string>(project.bullets ?? [], (b) =>
				textRelevance(b, freq) + skillScore(b, jdLower) * 0.5,
			);
			return { ...project, bullets, _score: score };
		})
		.sort((a: any, b: any) => b._score - a._score)
		.map(({ _score, ...project }: any) => project);
	if (args.maxProjects && args.maxProjects > 0) {
		variant.projects = variant.projects.slice(0, args.maxProjects);
	}

	// Experience: rank bullets per role.
	variant.experience = (variant.experience ?? []).map((exp: any) => ({
		...exp,
		bullets: stableSortByScore<string>(exp.bullets ?? [], (b) =>
			textRelevance(b, freq) + skillScore(b, jdLower) * 0.5,
		),
	}));

	// Optional summary.
	let summary = args.summary;
	if (!summary && args.summaryFile) summary = readFileSync(args.summaryFile, "utf8").trim();
	if (summary) variant.summary = summary;

	variant.meta = {
		...(variant.meta ?? {}),
		variant: {
			slug: args.slug,
			company: args.company ?? null,
			role: args.role ?? null,
			jd_file: path.resolve(args.jd),
			jd_sha256: createHash("sha256").update(jd).digest("hex"),
			generated_at: new Date().toISOString(),
			method: "keyword-rerank-v1",
			projects_kept: variant.projects?.length ?? 0,
		},
	};

	const outDir = path.resolve(args.outDir);
	mkdirSync(outDir, { recursive: true });
	const jsonOut = path.join(outDir, `${args.slug}.json`);
	writeFileSync(jsonOut, JSON.stringify(variant, null, 2) + "\n");

	console.log(`variant  ${jsonOut}`);
	if (!args.noCompile) {
		const pdfOut = path.join(outDir, `${args.slug}.pdf`);
		compileResume(jsonOut, pdfOut);
		console.log(`pdf      ${pdfOut}`);
	}

	// Concise explanation of what moved to the top.
	const topProjects = (variant.projects ?? []).slice(0, 3).map((p: any) => p.name);
	const topSkills = (variant.skills ?? []).slice(0, 3).map((s: any) => s.category);
	console.log(`top projects: ${topProjects.join(" | ")}`);
	console.log(`top skill groups: ${topSkills.join(" | ")}`);
}

if (import.meta.main) {
	try {
		main();
	} catch (err) {
		console.error(err instanceof Error ? err.message : String(err));
		process.exit(1);
	}
}
