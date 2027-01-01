import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { ROOT } from "./paths";

export const ENV_FILE = path.join(ROOT, ".env");

let loaded = false;

/** Load Jobs/.env into process.env without overwriting already-set non-empty values. Never logs values. */
export function loadEnvFile(): void {
	if (loaded) return;
	loaded = true;
	if (!existsSync(ENV_FILE)) return;
	try {
		const text = readFileSync(ENV_FILE, "utf8");
		for (const rawLine of text.split(/\r?\n/)) {
			const line = rawLine.trim();
			if (!line || line.startsWith("#")) continue;
			const eq = line.indexOf("=");
			if (eq <= 0) continue;
			const key = line.slice(0, eq).trim();
			let value = line.slice(eq + 1).trim();
			if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
				value = value.slice(1, -1);
			}
			if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
			const existing = process.env[key];
			if (existing === undefined || existing === "") process.env[key] = value;
		}
	} catch {
		// Never surface file contents in errors.
	}
}

/** Read a single env var (trimmed). Never log the return value if the key is a secret. */
export function envValue(key: string): string {
	loadEnvFile();
	return String(process.env[key] ?? "").trim();
}
