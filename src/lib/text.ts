export function clean(value: unknown): string {
	return String(value ?? "")
		.replace(/\s+/g, " ")
		.trim();
}

const ENTITY_MAP: Record<string, string> = {
	amp: "&",
	lt: "<",
	gt: ">",
	quot: '"',
	apos: "'",
	nbsp: " ",
	ndash: "–",
	mdash: "—",
	rsquo: "’",
	lsquo: "‘",
	ldquo: "“",
	rdquo: "”",
	hellip: "…",
	commas: ",",
};

export function decodeEntities(input: string): string {
	return input
		.replace(/&#x([0-9a-f]+);/gi, (_, hex) => safeFromCodePoint(parseInt(hex, 16)))
		.replace(/&#(\d+);/g, (_, dec) => safeFromCodePoint(parseInt(dec, 10)))
		.replace(/&([a-z][a-z0-9]+);/gi, (m, name) => ENTITY_MAP[name.toLowerCase()] ?? m);
}

function safeFromCodePoint(code: number): string {
	try {
		return String.fromCodePoint(code);
	} catch {
		return "";
	}
}

export function stripHtml(input: unknown): string {
	return String(input ?? "")
		.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, " ")
		.replace(/<\/(p|div|li|h[1-6]|tr|br)>/gi, " ")
		.replace(/<br\s*\/?>/gi, " ")
		.replace(/<[^>]+>/g, " ");
}

export function htmlToText(input: unknown): string {
	return clean(decodeEntities(stripHtml(input)));
}

export function slugify(input: unknown): string {
	return String(input ?? "")
		.toLowerCase()
		.normalize("NFKD")
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

const TITLE_SUFFIXES =
	/-(intern|internship|summer-intern|summer-internship|fresher|trainee|graduate-trainee|graduate-engineer-trainee|apprentice)$/g;

export function titleCore(title: unknown): string {
	let s = slugify(title);
	s = s.replace(TITLE_SUFFIXES, "");
	return s || "role";
}

export function escapeRegex(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Count whole-token-ish occurrences of a term in lowercase text. */
export function countTerm(textLower: string, term: string): number {
	const t = term.toLowerCase().trim();
	if (!t) return 0;
	const re = new RegExp(`(^|[^a-z0-9+#])${escapeRegex(t)}(?=$|[^a-z0-9+#])`, "g");
	return textLower.match(re)?.length ?? 0;
}

export function parseDateMs(input: unknown, now = Date.now()): number | null {
	const s = clean(input);
	if (!s) return null;
	const direct = Date.parse(s);
	if (!Number.isNaN(direct)) return direct;

	const ago = s.match(/(\d+)\s*(min|minute|hour|hr|day|week|month)s?(?:\+)?\s*ago/i);
	if (ago) {
		const n = Number(ago[1]);
		const unit = ago[2].toLowerCase();
		const mult: Record<string, number> = {
			min: 60_000,
			minute: 60_000,
			hour: 3_600_000,
			hr: 3_600_000,
			day: 86_400_000,
			week: 604_800_000,
			month: 2_592_000_000,
		};
		return now - n * (mult[unit] ?? 86_400_000);
	}
	if (/\b(just now|today|few seconds ago|moments ago)\b/i.test(s)) return now;
	if (/\byesterday\b/i.test(s)) return now - 86_400_000;

	// "Starts in 1-3 months" is not a posting date.
	return null;
}

export function daysSince(input: unknown, now = Date.now()): number | null {
	const ms = parseDateMs(input, now);
	if (ms == null) return null;
	return Math.max(0, (now - ms) / 86_400_000);
}

export function uniqueStrings(values: unknown[]): string[] {
	const out: string[] = [];
	const seen = new Set<string>();
	for (const v of values) {
		const s = clean(v);
		if (!s) continue;
		const k = s.toLowerCase();
		if (seen.has(k)) continue;
		seen.add(k);
		out.push(s);
	}
	return out;
}

export function toArray(value: unknown): any[] {
	if (Array.isArray(value)) return value;
	if (value == null || value === "") return [];
	return [value];
}

export function firstString(...values: unknown[]): string {
	for (const v of values) {
		if (typeof v === "string" && v.trim()) return clean(v);
		if (typeof v === "number") return String(v);
	}
	return "";
}
