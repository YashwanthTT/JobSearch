export async function mapLimit<T, R>(
	items: T[],
	limit: number,
	fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
	const results: R[] = new Array(items.length);
	let next = 0;
	const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
		while (true) {
			const index = next++;
			if (index >= items.length) return;
			results[index] = await fn(items[index], index);
		}
	});
	await Promise.all(workers);
	return results;
}

export function detectAtsFromUrl(url: string | null | undefined): { ats: string; slug: string } | null {
	if (!url) return null;
	try {
		const host = new URL(url).hostname.toLowerCase();
		if (host.endsWith("myworkdayjobs.com")) {
			const slug = host.split(".")[0] ?? "";
			return { ats: "workday", slug };
		}
		if (host.includes("greenhouse.io")) {
			const m = url.match(/greenhouse\.io\/(?:embed\/job_app\?for=)?([^/?#]+)/i);
			return { ats: "greenhouse", slug: m?.[1] ?? "" };
		}
		if (host.includes("lever.co")) {
			const parts = url.split("/").filter(Boolean);
			return { ats: "lever", slug: parts[3] ?? "" };
		}
		if (host.includes("ashbyhq.com")) {
			const parts = url.split("/").filter(Boolean);
			return { ats: "ashby", slug: parts[3] ?? "" };
		}
		if (host.includes("smartrecruiters.com")) {
			const parts = url.split("/").filter(Boolean);
			return { ats: "smartrecruiters", slug: parts[3] ?? "" };
		}
		if (host.includes("workable.com")) {
			const m = url.match(/workable\.com\/([^/?#]+)/i);
			return { ats: "workable", slug: m?.[1] ?? "" };
		}
		if (host.includes("recruitee.com")) {
			const m = url.match(/recruitee\.com\/o\/([^/?#]+)/i);
			return { ats: "recruitee", slug: m?.[1] ?? "" };
		}
	} catch {
		return null;
	}
	return null;
}
