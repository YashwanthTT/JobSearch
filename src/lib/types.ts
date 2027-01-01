export interface RawJob {
	source: string;
	source_id?: string | null;
	source_url?: string | null;
	apply_url?: string | null;
	company?: string | null;
	company_domain?: string | null;
	ats?: string | null;
	ats_slug?: string | null;
	title: string;
	category?: string | null;
	employment_type?: string | null;
	experience_level?: string | null;
	batch?: string | null;
	eligibility?: string | null;
	location?: string | null;
	work_mode?: string | null;
	skills?: string[] | null;
	compensation?: string | null;
	posted_date?: string | null;
	deadline?: string | null;
	description?: string | null;
	raw?: unknown;
}

export interface JobRow {
	id: string;
	dedupe_key: string;
	source: string;
	sources_json: string;
	source_id: string | null;
	source_url: string | null;
	apply_url: string | null;
	company: string | null;
	company_domain: string | null;
	ats: string | null;
	ats_slug: string | null;
	title: string;
	category: string | null;
	employment_type: string | null;
	experience_level: string | null;
	batch: string | null;
	eligibility: string | null;
	location: string | null;
	work_mode: string | null;
	skills_json: string;
	compensation: string | null;
	posted_date: string | null;
	deadline: string | null;
	description: string | null;
	content_hash?: string | null;
	raw_json: string | null;
	first_seen: string;
	last_seen: string;
	score: number | null;
	score_breakdown: string | null;
	verdict: string | null;
	reasons_json: string | null;
	gaps_json: string | null;
	status: string;
	ranked_at: string | null;
	created_at: string;
	updated_at: string;
}

export interface RunStats {
	source: string;
	status: "ok" | "error" | "skipped";
	fetched: number;
	inserted: number;
	updated: number;
	unchanged?: number;
	filtered?: number;
	stale?: number;
	error?: string;
	duration_ms?: number;
}
