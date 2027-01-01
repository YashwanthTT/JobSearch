import { describe, expect, test } from "bun:test";
import { contentHash } from "../src/lib/db";
import { parseMonthlyStipend } from "../src/lib/stipend";
import { canonicalUrl, companyCore, titleCore } from "../src/lib/text";
import { isInternshipJob } from "../src/scrape";

describe("normalization & dedupe helpers", () => {
	test("titleCore strips intern/remote/location variants", () => {
		expect(titleCore("Software Engineer Intern (Remote)")).toBe("software-engineer");
		expect(titleCore("Software Engineer Internship - WFH")).toBe("software-engineer");
		expect(titleCore("  Data Science Intern [Bengaluru] ")).toBe("data-science");
		expect(titleCore("Backend Developer - Summer 2027")).toBe("backend-developer");
	});

	test("companyCore strips legal suffixes", () => {
		expect(companyCore("Acme Technologies Pvt Ltd")).toBe("acme-technologies");
		expect(companyCore("Acme Technologies Private Limited")).toBe("acme-technologies");
		expect(companyCore("Acme Inc.")).toBe("acme");
	});

	test("canonicalUrl strips trackers and trailing slashes", () => {
		expect(canonicalUrl("https://Boards.Greenhouse.io/acme/jobs/123/?utm_source=x&gh_src=y#top")).toBe(
			"https://boards.greenhouse.io/acme/jobs/123",
		);
		expect(canonicalUrl("https://example.com/job/1?gh_jid=42")).toBe("https://example.com/job/1?gh_jid=42");
	});

	test("contentHash only for long descriptions", () => {
		expect(contentHash("short text")).toBeNull();
		const long = "We are hiring a software engineering intern. ".repeat(20);
		expect(contentHash(long)).toBe(contentHash(long));
		expect(contentHash(long)).not.toBe(contentHash(long + " extra"));
	});
});

describe("internship / stipend filters", () => {
	test("isInternshipJob accepts intern/trainee titles and explicit category", () => {
		expect(isInternshipJob({ source: "x", title: "Software Engineer Intern", category: "job" })).toBe(true);
		expect(isInternshipJob({ source: "x", title: "Graduate Engineer Trainee" })).toBe(true);
		expect(isInternshipJob({ source: "x", title: "Data Analyst", category: "internship" })).toBe(true);
		expect(isInternshipJob({ source: "x", title: "Senior Software Engineer", category: "job" })).toBe(false);
	});

	test("parseMonthlyStipend handles INR ranges, LPA, USD and unpaid", () => {
		expect(parseMonthlyStipend("₹25,000 /month")).toBe(25000);
		expect(parseMonthlyStipend("25k - 35k / month")).toBe(35000);
		expect(parseMonthlyStipend("1.5 LPA")).toBe(12500);
		expect(parseMonthlyStipend("Unpaid")).toBe(0);
		expect(parseMonthlyStipend("Not disclosed")).toBeNull();
		// USD 60,000/year ≈ 425,000/month INR after /12 and FX.
		expect(parseMonthlyStipend("USD 60000 /year")).toBe(425000);
	});
});
