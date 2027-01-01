/**
 * Parse a compensation string into an estimated maximum monthly stipend in INR.
 * Returns:
 *   0    -> explicitly unpaid
 *   null -> unknown / not disclosed / not parseable
 *   >0   -> monthly INR amount (max of range, annual amounts divided by 12)
 */
export function parseMonthlyStipend(input: unknown): number | null {
	const raw = String(input ?? "").trim();
	if (!raw) return null;
	const s = raw.toLowerCase().replace(/,/g, "");

	if (/unpaid|no\s+stipend|without\s+stipend|not\s+paid/.test(s)) return 0;
	if (/not\s+disclosed|undisclosed|confidential|negotiable|as\s+per|depends/.test(s)) return null;
	// Lump-sum / one-time payments are not a monthly stipend we can compare to the floor.
	if (/lump\s*sum|one[\s-]?time|project\s+based|per\s+project/.test(s)) return null;
	// Duration-only strings, e.g. "Duration: 4 Months" or "4 months".
	if (/^duration/i.test(raw) || /^\s*\d+\s*months?\s*$/i.test(raw)) return null;

	const annual = /(\/\s*(year|yr|annum)|per\s+(year|annum)|\bp\.?a\.?\b|lpa\b|per\s+annum)/.test(s);
	const isUsd = /\$|\busd\b|us\$/i.test(raw);
	const isEur = /€|\beur\b/i.test(raw);
	const isGbp = /£|\bgbp\b/i.test(raw);

	const nums: number[] = [];
	const re = /(\d+(?:\.\d+)?)\s*(k|lpa|lakhs?|lacs?|l|cr|crores?)?(?![a-z])/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(s))) {
		let value = parseFloat(m[1]);
		if (!Number.isFinite(value)) continue;
		const suffix = (m[2] ?? "").toLowerCase();
		if (suffix === "k") value *= 1000;
		else if (
			suffix === "l" ||
			suffix === "lpa" ||
			suffix.startsWith("lakh") ||
			suffix.startsWith("lac")
		)
			value *= 100_000;
		else if (suffix === "cr" || suffix.startsWith("crore")) value *= 10_000_000;
		// Skip small bare counts such as "1-3 months" or "2 yrs".
		if (value < 50 && !suffix) continue;
		nums.push(value);
	}
	if (!nums.length) return null;

	let max = Math.max(...nums);
	if (annual) max = max / 12;
	// Approximate FX so global internships (e.g. YC/Wellfound USD amounts) compare to the INR floor.
	if (isUsd) max *= 85;
	else if (isEur) max *= 90;
	else if (isGbp) max *= 105;
	return Math.round(max);
}
