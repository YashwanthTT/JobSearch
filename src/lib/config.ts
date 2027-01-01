import { readFileSync } from "node:fs";
import path from "node:path";
import { CONFIG_DIR, RESUME_DIR } from "./paths";

export function loadJson<T = any>(file: string): T {
	return JSON.parse(readFileSync(file, "utf8")) as T;
}

export const loadProfile = () => loadJson(path.join(CONFIG_DIR, "profile.json"));
export const loadSourcesConfig = () => loadJson(path.join(CONFIG_DIR, "sources.json"));
export const loadCompanies = (): any[] => loadJson(path.join(CONFIG_DIR, "companies.json")).companies ?? [];
export const loadScoring = () => loadJson(path.join(CONFIG_DIR, "scoring.json"));
export const loadAllowlist = () => loadJson(path.join(CONFIG_DIR, "allowlist.json"));
export const loadMasterResume = () => loadJson(path.join(RESUME_DIR, "master.json"));
