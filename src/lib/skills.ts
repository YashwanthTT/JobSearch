import { countTerm } from "./text";

/** Skill alias map: canonical skill key -> extra ways job posts write it. */
export const SKILL_ALIASES: Record<string, string[]> = {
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
	postgresql: ["postgresql", "postgres"],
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
	stagehand: ["stagehand", "browser automation"],
};

export interface SkillTerm {
	name: string;
	key: string;
	aliases: string[];
}

/** Build the searchable skill list from resume/master.json (skills + project tech). */
export function buildSkillTerms(master: any): SkillTerm[] {
	const byKey = new Map<string, SkillTerm>();

	const add = (rawDisplay: string) => {
		const display = rawDisplay.trim();
		if (!display) return;
		const lower = display.toLowerCase();
		const key = lower.replace(/\s*\(.*\)\s*$/, "").trim();
		if (!key) return;
		const aliases = new Set<string>([key, lower]);
		for (const a of SKILL_ALIASES[key] ?? []) aliases.add(a.toLowerCase());
		const paren = lower.match(/\(([^)]+)\)/);
		if (paren) {
			for (const part of paren[1].split(",")) {
				const p = part.trim();
				if (p) aliases.add(p);
			}
		}
		const existing = byKey.get(key);
		if (existing) {
			for (const a of aliases) if (!existing.aliases.includes(a)) existing.aliases.push(a);
		} else {
			byKey.set(key, { name: display, key, aliases: [...aliases] });
		}
	};

	for (const category of master.skills ?? []) {
		for (const item of category.items ?? []) add(String(item));
	}
	for (const project of master.projects ?? []) {
		for (const tech of project.tech ?? []) add(String(tech));
	}
	return [...byKey.values()];
}

export function matchSkills(terms: SkillTerm[], texts: string[]): string[] {
	const haystack = texts.join(" \n ").toLowerCase();
	const matched: string[] = [];
	for (const term of terms) {
		if (term.aliases.some((alias) => countTerm(haystack, alias) > 0)) matched.push(term.name);
	}
	return matched;
}

export function countTermHits(terms: SkillTerm[], texts: string[]): { name: string; hits: number }[] {
	const haystack = texts.join(" \n ").toLowerCase();
	const out: { name: string; hits: number }[] = [];
	for (const term of terms) {
		let hits = 0;
		for (const alias of term.aliases) hits += countTerm(haystack, alias);
		if (hits > 0) out.push({ name: term.name, hits });
	}
	return out.sort((a, b) => b.hits - a.hits);
}
