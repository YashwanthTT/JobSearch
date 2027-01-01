#!/usr/bin/env bun
/**
 * Build resume PDFs from JSON data using Typst.
 *
 *   bun build.ts                              # master.json -> resume.pdf
 *   bun build.ts --data variants/x.json       # variants/x.json -> variants/x.pdf
 *   bun build.ts --data variants/x.json --out /tmp/x.pdf
 */
import { existsSync, mkdirSync, copyFileSync, rmSync } from "node:fs";
import path from "node:path";

const DIR = import.meta.dir;

export function compileResume(dataPath: string, outPath: string): string {
	const absData = path.resolve(dataPath);
	if (!existsSync(absData)) throw new Error(`Resume data not found: ${absData}`);
	const absOut = path.resolve(outPath);
	mkdirSync(path.dirname(absOut), { recursive: true });

	// Typst's json() resolves paths relative to the compile root (this directory),
	// so data outside the resume folder is staged inside .cache first.
	let inputArg = path.relative(DIR, absData);
	let staged: string | null = null;
	if (inputArg.startsWith("..") || path.isAbsolute(inputArg)) {
		const cacheDir = path.join(DIR, ".cache");
		mkdirSync(cacheDir, { recursive: true });
		staged = path.join(cacheDir, `resume-${process.pid}-${Date.now()}.json`);
		copyFileSync(absData, staged);
		inputArg = path.relative(DIR, staged);
	}

	const proc = Bun.spawnSync(
		["typst", "compile", "resume.typ", absOut, "--input", `data=${inputArg}`],
		{ cwd: DIR, stdout: "pipe", stderr: "pipe" },
	);
	if (staged) rmSync(staged, { force: true });
	if (proc.exitCode !== 0) {
		throw new Error(`typst compile failed:\n${proc.stderr.toString()}`);
	}
	return absOut;
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	let data = path.join(DIR, "master.json");
	let out: string | undefined;

	for (let i = 0; i < args.length; i++) {
		const arg = args[i];
		if (arg === "--data" || arg === "-d") data = args[++i];
		else if (arg === "--out" || arg === "-o") out = args[++i];
		else if (arg === "--help" || arg === "-h") {
			console.log(
				[
					"Usage: bun build.ts [--data <json>] [--out <pdf>]",
					"",
					"  --data, -d   Resume JSON (default: master.json)",
					"  --out, -o    Output PDF (default: resume.pdf for master.json, else <data>.pdf)",
				].join("\n"),
			);
			process.exit(0);
		} else {
			console.error(`Unknown argument: ${arg}`);
			process.exit(1);
		}
	}
	if (!data || !out) {
		if (!data) data = path.join(DIR, "master.json");
		if (!out) {
			out =
				path.resolve(data) === path.join(DIR, "master.json")
					? path.join(DIR, "resume.pdf")
					: data.replace(/\.json$/i, ".pdf");
		}
	}

	try {
		const built = compileResume(data, out);
		console.log(`built ${path.relative(process.cwd(), built) || built}`);
	} catch (err) {
		console.error(String(err instanceof Error ? err.message : err));
		process.exit(1);
	}
}
