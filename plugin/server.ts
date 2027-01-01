// The Jobs Factory on the server: runs the Jobs project's Bun CLI (widget-data / widget-job / widget-refresh / apply)
// and keeps the panel's small state (a scrape under way, its last result, a short cache). Nothing here is printed into
// a chat by itself: the panel reads JSON straight from these methods, so a daily scrape costs no tokens.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { allow, contribute, defineFacet, deny, invalid, isChordError } from "@earendil-works/pi-roam/v1";
import { callerOfPrincipal, givesTo, ServerRuntime } from "@earendil-works/pi-roam/v1/server";
import { SessionControl } from "@earendil-works/pi-roam/v1/sessions";
import { Jobs } from "./contract.ts";
import { jobsFactoryPlugin } from "./plugin.ts";

/** The Jobs project on this computer. */
const JOBS_ROOT = process.env.JOBS_FACTORY_ROOT || "/Users/yashwanth/Developer/Portfolio/Jobs";
const BUN_CANDIDATES = [
	process.env.JOBS_FACTORY_BUN,
	"/Users/yashwanth/.bun/bin/bun",
	"/opt/homebrew/bin/bun",
	"/usr/local/bin/bun",
].filter((value): value is string => Boolean(value));
const BUN = BUN_CANDIDATES.find((candidate) => existsSync(candidate)) ?? "bun";

const CACHE_MS = 2000;
const SCRAPE_TIMEOUT_MS = 6 * 60 * 1000;
const REFRESH_STALE_MS = 20 * 60 * 60 * 1000;
const CHECK_EVERY_MS = 10 * 60 * 1000;

interface ScrapeResult {
	ok: boolean;
	at?: string;
	duration_ms?: number;
	fetched?: number;
	inserted?: number;
	updated?: number;
	total?: number;
	shortlisted?: number;
	error?: string;
}

interface RuntimeState {
	cache?: { at: number; json: string };
	running?: { startedAt: number; promise: Promise<void> };
	last?: ScrapeResult;
}

interface Packet {
	ok: true;
	id: string;
	title: string;
	company: string;
	apply_url: string;
	packet_dir: string;
	resume_rel_path: string;
}

const state: RuntimeState = {};

function runBun(args: string[], timeoutMs: number): Promise<string> {
	return new Promise((resolve, reject) => {
		const child = spawn(BUN, args, {
			cwd: JOBS_ROOT,
			env: { ...process.env, NO_COLOR: "1", FORCE_COLOR: "0" },
			stdio: ["ignore", "pipe", "pipe"],
		});
		let out = "";
		let err = "";
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			reject(new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s: bun ${args.join(" ")}`));
		}, timeoutMs);
		child.stdout.on("data", (chunk) => {
			out += String(chunk);
		});
		child.stderr.on("data", (chunk) => {
			err += String(chunk);
		});
		child.on("error", (error) => {
			clearTimeout(timer);
			reject(error);
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			if (code === 0) resolve(out);
			else reject(new Error((err.trim() || out.trim() || `bun ${args.join(" ")} exit ${code}`).slice(0, 600)));
		});
	});
}

function lastJsonLine(text: string): unknown {
	const lines = text
		.trim()
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
	for (let i = lines.length - 1; i >= 0; i--) {
		try {
			return JSON.parse(lines[i]!);
		} catch {
			// keep looking
		}
	}
	return undefined;
}

async function scrapeNow(): Promise<void> {
	if (state.running) return state.running.promise;
	const startedAt = Date.now();
	const promise = (async () => {
		try {
			const out = await runBun(["src/cli.ts", "widget-refresh"], SCRAPE_TIMEOUT_MS);
			const parsed = (lastJsonLine(out) ?? {}) as Record<string, unknown>;
			state.last = {
				ok: Boolean(parsed.ok ?? false),
				at: String(parsed.at ?? new Date().toISOString()),
				duration_ms: Number(parsed.duration_ms ?? Date.now() - startedAt),
				fetched: Number(parsed.fetched ?? 0),
				inserted: Number(parsed.inserted ?? 0),
				updated: Number(parsed.updated ?? 0),
				total: Number(parsed.total ?? 0),
				shortlisted: Number(parsed.shortlisted ?? 0),
			};
		} catch (error) {
			state.last = {
				ok: false,
				at: new Date().toISOString(),
				duration_ms: Date.now() - startedAt,
				error: error instanceof Error ? error.message : String(error),
			};
		} finally {
			state.cache = undefined;
			state.running = undefined;
		}
	})();
	state.running = { startedAt, promise };
	return promise;
}

function statusJson(): string {
	return JSON.stringify({
		running: state.running !== undefined,
		started_at: state.running?.startedAt ?? null,
		last: state.last ?? null,
	});
}

async function refreshIsStale(): Promise<boolean> {
	try {
		const text = await readFile(path.join(JOBS_ROOT, ".state", "last-refresh.json"), "utf8");
		const parsed = JSON.parse(text);
		const at = Date.parse(String(parsed?.at ?? ""));
		if (!Number.isFinite(at)) return true;
		const age = Date.now() - at;
		if (parsed?.ok === false) return age > 2 * 60 * 60 * 1000;
		return age > REFRESH_STALE_MS;
	} catch {
		return true;
	}
}

async function dailyTick(): Promise<void> {
	if (state.running) return;
	try {
		if (await refreshIsStale()) await scrapeNow();
	} catch {
		// a failed daily refresh stays in state.last for the panel to show
	}
}

function reasonOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** Build the application packet for a job (`bun src/cli.ts apply <id>`) and answer its compact JSON. */
async function buildPacket(id: string): Promise<Packet> {
	const out = await runBun(["src/cli.ts", "apply", id], 120_000);
	const marker = out.lastIndexOf("---JSON---");
	const parsed = (marker === -1 ? lastJsonLine(out) : lastJsonLine(out.slice(marker + 10))) as
		| Record<string, unknown>
		| undefined;
	if (!parsed || parsed.ok !== true) throw new Error("apply did not return a packet");
	const job = (parsed.job ?? {}) as Record<string, unknown>;
	state.cache = undefined;
	return {
		ok: true,
		id: String(job.id ?? id),
		title: String(job.title ?? ""),
		company: String(job.company ?? ""),
		apply_url: String(job.apply_url ?? job.source_url ?? ""),
		packet_dir: String(parsed.packet_dir ?? ""),
		resume_rel_path: String(parsed.resume_rel_path ?? ""),
	};
}

/** The words the Apply button sends to the chat's agent. Kept short: the skill holds the long version. */
function applyMessage(packet: Packet): string {
	const resume = packet.resume_rel_path || `data/exports/applications/${packet.id}/resume.pdf`;
	return [
		`Apply to job ${packet.id} — ${packet.title}${packet.company ? ` at ${packet.company}` : ""}.`,
		`URL: ${packet.apply_url}`,
		`Packet ready: ${resume}`,
		`Open it in a NEW Browser tab (one tab per job; show the Browser panel), follow .pi/skills/jobs-apply/SKILL.md: run the autofill script, upload the resume, fill only what is left truthfully, and ask me only when you need me (login, OTP, email verification, unclear field). If the page is closed/removed, run bun src/cli.ts close ${packet.id} --reason "posting removed" and stop.`,
	].join("\n");
}

export default defineFacet((host) => {
	const present = allow({});
	const absent = deny("Jobs Factory: access denied");

	contribute(host, jobsFactoryPlugin.id("runtime"), (self) => {
		self.open(
			async () => {
				const timer = setInterval(() => void dailyTick(), CHECK_EVERY_MS);
				const first = setTimeout(() => void dailyTick(), 20_000);
				timer.unref?.();
				first.unref?.();
				return { timer, first };
			},
			async ({ timer, first }) => {
				clearInterval(timer);
				clearTimeout(first);
			},
		);
	});

	host.serve(
		Jobs,
		({ session }, principal, _admitted, self) => ({
			data: async () => {
				const now = Date.now();
				if (state.cache && now - state.cache.at < CACHE_MS) return state.cache.json;
				try {
					const out = await runBun(["src/cli.ts", "widget-data"], 30_000);
					const json = out.trim();
					state.cache = { at: now, json };
					return json;
				} catch (error) {
					if (isChordError(error)) throw error;
					throw invalid("args", `Jobs Factory: ${reasonOf(error)}`);
				}
			},
			job: async ({ id }) => {
				try {
					return (await runBun(["src/cli.ts", "widget-job", id], 30_000)).trim();
				} catch (error) {
					if (isChordError(error)) throw error;
					throw invalid("args", `Jobs Factory: ${reasonOf(error)}`);
				}
			},
			prepare: async ({ id }) => {
				try {
					return JSON.stringify(await buildPacket(id));
				} catch (error) {
					if (isChordError(error)) throw error;
					throw invalid("args", `Jobs Factory: ${reasonOf(error)}`);
				}
			},
			apply: async ({ id, conversation }, ctx) => {
				try {
					const packet = await buildPacket(id);
					const author =
						principal.kind === "person"
							? { kind: "person" as const, person: principal.person, name: principal.name }
							: { kind: "plugin" as const, plugin: jobsFactoryPlugin.name, name: "Jobs Factory" };
					const runtimeHost = self.registry(ServerRuntime).value.host;
					await runtimeHost.root(async (root) => {
						const control = await root.get(SessionControl, { session });
						await control.send(
							{
								...(conversation === undefined ? {} : { conversation }),
								text: applyMessage(packet),
								author,
								requestId: `jobs-factory:apply:${id}:${Date.now()}`,
								whenBusy: "steer",
							},
							root,
						);
					}, ctx);
					return JSON.stringify({ ...packet, sent: true });
				} catch (error) {
					if (isChordError(error)) throw error;
					throw invalid("args", `Jobs Factory: ${reasonOf(error)}`);
				}
			},
			scrape: async () => {
				if (state.running === undefined) void scrapeNow();
				return statusJson();
			},
			status: async () => statusJson(),
		}),
		{
			admit: ({ session }, principal, self) => {
				const answers = givesTo(self, session, callerOfPrincipal(principal));
				return self.derive([answers], ([given]) => (Object.hasOwn(given, session) ? present : absent));
			},
		},
	);
});
