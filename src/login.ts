import { currentTabInfo, ensureBrowserPane, evalJson, navigateTab } from "./lib/browser";
import { envValue } from "./lib/env";
import { sleep } from "./lib/http";

export interface SiteLogin {
	key: string;
	loginUrl: string;
	domains: string[];
	envPrefix: string;
}

/** Only these job portals may receive credentials from .env. No arbitrary URLs. */
export const SITE_LOGINS: Record<string, SiteLogin> = {
	naukri: {
		key: "naukri",
		loginUrl: "https://www.naukri.com/nlogin/login",
		domains: ["naukri.com"],
		envPrefix: "NAUKRI",
	},
	linkedin: {
		key: "linkedin",
		loginUrl: "https://www.linkedin.com/login",
		domains: ["linkedin.com"],
		envPrefix: "LINKEDIN",
	},
	unstop: {
		key: "unstop",
		loginUrl: "https://unstop.com/login",
		domains: ["unstop.com"],
		envPrefix: "UNSTOP",
	},
	internshala: {
		key: "internshala",
		loginUrl: "https://internshala.com/login/user",
		domains: ["internshala.com"],
		envPrefix: "INTERNSHALA",
	},
};

export interface Credentials {
	email: string;
	password: string;
	from: "site" | "fallback" | "missing";
}

export function getCredentials(siteKey: string): Credentials {
	const site = SITE_LOGINS[siteKey];
	if (!site) throw new Error(`Unknown login site: ${siteKey}`);
	const siteEmail = envValue(`${site.envPrefix}_EMAIL`);
	const sitePassword = envValue(`${site.envPrefix}_PASSWORD`);
	const globalEmail = envValue("JOB_EMAIL");
	const globalPassword = envValue("JOB_PASSWORD");
	const email = siteEmail || globalEmail;
	const password = sitePassword || globalPassword;
	const from = siteEmail || sitePassword ? "site" : globalEmail || globalPassword ? "fallback" : "missing";
	return { email, password, from };
}

export interface CredentialStatus {
	ready: boolean;
	email_set: boolean;
	password_set: boolean;
	source: "site" | "fallback" | "none";
}

/** Non-secret status for doctor / CLI output. */
export function credentialStatus(): Record<string, CredentialStatus> {
	const out: Record<string, CredentialStatus> = {};
	for (const key of Object.keys(SITE_LOGINS)) {
		const c = getCredentials(key);
		out[key] = {
			ready: Boolean(c.email && c.password),
			email_set: Boolean(c.email),
			password_set: Boolean(c.password),
			source: c.email || c.password ? (c.from === "site" ? "site" : "fallback") : "none",
		};
	}
	return out;
}

function sanitize(text: string, secrets: string[]): string {
	let out = text;
	for (const secret of secrets) {
		if (secret && secret.length >= 3) out = out.split(secret).join("***");
	}
	return out;
}

function resolveSite(input: string): SiteLogin {
	const key = input.trim().toLowerCase();
	if (SITE_LOGINS[key]) return SITE_LOGINS[key];
	try {
		const host = new URL(input).hostname.toLowerCase();
		const site = Object.values(SITE_LOGINS).find((s) =>
			s.domains.some((d) => host === d || host.endsWith(`.${d}`)),
		);
		if (site) return site;
	} catch {
		// not a URL
	}
	throw new Error(
		`Unsupported login target "${input}". Allowed: ${Object.keys(SITE_LOGINS).join(", ")} ` +
			`(or a URL on ${Object.values(SITE_LOGINS)
				.flatMap((s) => s.domains)
				.join(", ")}). Credentials are never sent to any other domain.`,
	);
}

export interface LoginResult {
	ok: boolean;
	site: string;
	login_url: string;
	page: { url: string; title: string } | null;
	challenge_detected: boolean;
	requires_manual_step: boolean;
	message: string;
	output?: string;
}

/**
 * Log in to a supported job portal using credentials from Jobs/.env.
 * Guardrails: known domains only; password via stdin (never argv); no secret logging;
 * transient browser auth profile deleted right after the attempt; stops on captcha/OTP.
 */
export async function loginSite(input: string): Promise<LoginResult> {
	const site = resolveSite(input);
	const creds = getCredentials(site.key);
	if (!creds.email || !creds.password) {
		throw new Error(
			`Missing credentials for ${site.key}. Add them to Jobs/.env ` +
				`(JOB_EMAIL/JOB_PASSWORD or ${site.envPrefix}_EMAIL/${site.envPrefix}_PASSWORD). ` +
				`Values are never printed or logged.`,
		);
	}

	const session = await ensureBrowserPane(site.loginUrl);
	let tabId = session.tabId;
	if (!session.created) tabId = await navigateTab(session.browserKey, tabId, site.loginUrl);
	await sleep(1500);

	const profile = `jobsfactory-${site.key}`;
	const base = ["terminal-browser", "action", "--browser", session.browserKey, "--tab", String(tabId), "--"];

	// 1) Save the credential into a transient browser auth profile (password via stdin).
	const save = Bun.spawnSync(
		[...base, "auth", "save", profile, "--url", site.loginUrl, "--username", creds.email, "--password-stdin"],
		{ stdin: Buffer.from(`${creds.password}\n`), stdout: "pipe", stderr: "pipe" },
	);

	try {
		if (save.exitCode !== 0) {
			const detail = sanitize(`${save.stderr.toString()} ${save.stdout.toString()}`.trim(), [creds.password, creds.email]);
			throw new Error(`Could not prepare login for ${site.key}: ${detail.slice(0, 300) || "unknown error"}`);
		}

		// 2) Let agent-browser fill + submit the login form.
		const login = Bun.spawnSync([...base, "auth", "login", profile], { stdout: "pipe", stderr: "pipe" });
		const loginOutput = sanitize(
			`${login.stdout.toString()}\n${login.stderr.toString()}`.trim(),
			[creds.password, creds.email],
		);
		await sleep(2000);

		const page = currentTabInfo(session.browserKey, tabId);
		let bodySnippet = "";
		try {
			bodySnippet = String(
				evalJson<string>(session.browserKey, tabId, "JSON.stringify((document.body.innerText||'').slice(0,800))"),
			);
		} catch {
			// ignore
		}
		const challenge = /captcha|enter the otp|one[\s-]?time password|verification code|two[\s-]?factor|verify (it'?s|your)|unusual activity|security check|enter the code|authenticator/i.test(
			bodySnippet,
		);
		const pageText = `${page?.url ?? ""} ${page?.title ?? ""}`.toLowerCase();
		const stillLogin = /(\/login|\/nlogin|signin|sign in|log in)/.test(pageText) && !/logout|sign out/.test(pageText);
		const ok = !challenge && login.exitCode === 0 && !stillLogin;

		return {
			ok,
			site: site.key,
			login_url: site.loginUrl,
			page,
			challenge_detected: challenge,
			requires_manual_step: challenge || !ok,
			message: challenge
				? `Security check / OTP detected for ${site.key}. Complete it manually in the browser pane on the right, then continue with /apply.`
				: ok
					? `Logged in to ${site.key}.`
					: `Login for ${site.key} did not clearly complete. Check the browser pane on the right — finish it manually if needed (the session will persist).`,
			output: loginOutput.slice(0, 500),
		};
	} finally {
		// 3) Remove the transient vault copy; .env remains the single source of truth.
		Bun.spawnSync([...base, "auth", "delete", profile], { stdout: "pipe", stderr: "pipe" });
	}
}
