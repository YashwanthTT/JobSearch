import { envValue } from "./lib/env";

export interface SiteLogin {
	key: string;
	loginUrl: string;
	domains: string[];
	envPrefix: string;
}

/** Only these job portals are recognised login targets. Credentials are never sent anywhere automatically. */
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
				.join(", ")}).`,
	);
}

export interface LoginResult {
	ok: boolean;
	site: string;
	login_url: string;
	credentials_ready: boolean;
	requires_manual_step: boolean;
	message: string;
}

/**
 * The Browser widget keeps its own sign-ins per project (in Pi's data folder), so logins are done
 * by the person inside the Browser panel on the right. This helper only names the right URL and
 * says whether Jobs/.env has credentials as a reminder — it never opens a browser, types a password
 * or prints a secret. Captcha / OTP / 2FA are never bypassed.
 */
export async function loginSite(input: string): Promise<LoginResult> {
	const site = resolveSite(input);
	const creds = getCredentials(site.key);
	const ready = Boolean(creds.email && creds.password);
	return {
		ok: false,
		site: site.key,
		login_url: site.loginUrl,
		credentials_ready: ready,
		requires_manual_step: true,
		message:
			`Open ${site.loginUrl} in the Pi Roam Browser panel on the right and sign in there (the Browser session persists per project). ` +
			(ready
				? `Jobs/.env has credentials for ${site.key} if you need them — never paste them into chat.`
				: `Jobs/.env has no credentials for ${site.key}; sign in with your own account in the panel.`) +
			` Never share passwords with the agent; complete captcha/OTP yourself in the panel.`,
	};
}
