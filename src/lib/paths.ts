import path from "node:path";

export const ROOT = path.resolve(import.meta.dir, "../..");
export const CONFIG_DIR = path.join(ROOT, "config");
export const DATA_DIR = path.join(ROOT, "data");
export const RAW_DIR = path.join(DATA_DIR, "raw");
export const EXPORT_DIR = path.join(DATA_DIR, "exports");
export const STATE_DIR = path.join(ROOT, ".state");
export const CAPTURE_DIR = path.join(STATE_DIR, "captured");
export const DB_PATH = path.join(DATA_DIR, "jobs.db");
export const RESUME_DIR = path.join(ROOT, "resume");
