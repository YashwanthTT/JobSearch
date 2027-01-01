// Builds the page-side autofill helper the agent runs in the Browser panel:
//   bun src/cli.ts autofill-script
// prints an async IIFE that fills every recognisable field from config/profile.json + resume/master.json, fires
// React-friendly input/change events, never submits, and answers JSON:
//   { filled, fileInputs, required_unfilled, unknown_selects }
// The agent reads the JSON summary, uploads the resume into the file field, fills only what is left, and asks the
// person for anything that needs judgment.

import { loadMasterResume, loadProfile } from "./lib/config";

interface AutofillData {
	name: string;
	first: string;
	last: string;
	email: string;
	phone: string;
	location: string;
	linkedin: string;
	github: string;
	institution: string;
	degree: string;
	startYear: string;
	gradYear: string;
	cgpa: string;
	currentCompany: string;
	currentTitle: string;
	availability: string;
	skills: string;
}

function buildData(): AutofillData {
	const profile = loadProfile();
	const master = loadMasterResume();
	const name = String(profile.name ?? master?.basics?.name ?? "").trim();
	const parts = name.split(/\s+/);
	const education = profile.education ?? {};
	const links: { label?: string; url?: string }[] = master?.basics?.links ?? [];
	const findLink = (re: RegExp) =>
		String(links.find((link) => re.test(String(link.url ?? link.label ?? "")))?.url ?? "");
	const skills: string[] = [];
	for (const group of master?.skills ?? []) {
		for (const item of group?.items ?? []) {
			const skill = String(item).replace(/\s*\(.*\)\s*/, "").trim();
			if (skill) skills.push(skill);
		}
	}
	const experience = master?.experience?.[0] ?? {};
	return {
		name,
		first: parts[0] ?? "",
		last: parts.slice(1).join(" "),
		email: String(profile.email ?? master?.basics?.email ?? ""),
		phone: String(profile.phone ?? master?.basics?.phone ?? ""),
		location: String(profile.location ?? master?.basics?.location ?? ""),
		linkedin: String(profile.linkedin ?? findLink(/linkedin/i)),
		github: String(profile.github ?? findLink(/github/i)),
		institution: String(education.institution ?? master?.education?.[0]?.institution ?? ""),
		degree: String(education.degree ?? master?.education?.[0]?.degree ?? ""),
		startYear: String(education.start_year ?? ""),
		gradYear: String(education.grad_year ?? ""),
		cgpa: String(education.cgpa ?? "").replace(/\/.*$/, ""),
		currentCompany: String(experience.organization ?? ""),
		currentTitle: String(experience.title ?? ""),
		availability: String(profile.availability ?? ""),
		skills: [...new Set(skills)].join(", "),
	};
}

const PAGE_HELPER = String.raw`
(async () => {
  const DATA = __DATA__;
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const visible = (el) => {
    if (!el || el.disabled || el.readOnly) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
    const rect = el.getClientRects();
    return rect.length > 0;
  };
  const labelOf = (el) => {
    const bits = [];
    if (el.labels && el.labels.length) for (const l of el.labels) bits.push(l.innerText || "");
    if (el.getAttribute("aria-label")) bits.push(el.getAttribute("aria-label"));
    if (el.getAttribute("aria-labelledby")) {
      for (const id of el.getAttribute("aria-labelledby").split(/\s+/)) {
        const n = document.getElementById(id);
        if (n) bits.push(n.innerText || "");
      }
    }
    if (el.placeholder) bits.push(el.placeholder);
    const fieldset = el.closest("fieldset");
    if (fieldset && fieldset.querySelector("legend")) bits.push(fieldset.querySelector("legend").innerText || "");
    const wrap = el.closest("label, [class*='field'], [class*='form-group'], [class*='question'], [data-automation-id*='formField'], div");
    if (wrap) {
      const text = clean(wrap.innerText || "");
      if (text && text.length <= 160) bits.push(text);
      else {
        const lab = wrap.querySelector("label, legend, .label, [class*='label']");
        if (lab) bits.push(lab.innerText || "");
      }
    }
    return clean([...new Set(bits.filter(Boolean))].join(" | ")).slice(0, 220);
  };
  const keyOf = (el) => {
    const label = labelOf(el);
    const hay = norm([label, el.name, el.id, el.placeholder, el.getAttribute("autocomplete"), el.getAttribute("data-automation-id")].join(" "));
    return { label, hay };
  };
  const looksHoneypot = (el) => /honeypot|hp_|^hp$|website_url_captcha/i.test([el.name, el.id, el.className].join(" "));
  const valueFor = (hay) => {
    const has = (...words) => words.every((w) => hay.includes(w));
    if (/email/.test(hay)) return DATA.email;
    if (/phone|mobile|contact number|telephone/.test(hay)) return DATA.phone;
    if (/first name|given name|fname|forename/.test(hay)) return DATA.first;
    if (/last name|surname|family name|lname/.test(hay)) return DATA.last;
    if (/linkedin/.test(hay)) return DATA.linkedin;
    if (/github/.test(hay)) return DATA.github;
    if (/portfolio|personal website|website url|portfolio url/.test(hay)) return DATA.github;
    if (has("college", "name") || /university|institution|college name|school name/.test(hay)) return DATA.institution;
    if (/degree|qualification|field of study|major|discipline/.test(hay)) return DATA.degree;
    if (/graduat.*year|year.*graduat|passing year|passout|batch|completion year|end year/.test(hay)) return DATA.gradYear;
    if (/start year|from year/.test(hay)) return DATA.startYear;
    if (/cgpa|gpa|percentage|marks/.test(hay)) return DATA.cgpa;
    if (/current company|current employer|present company|organization name/.test(hay)) return DATA.currentCompany;
    if (/current title|current role|job title|designation/.test(hay)) return DATA.currentTitle;
    if (/availability|available from|joining|start date|when can you start/.test(hay)) return DATA.availability;
    if (/skills|technologies|tech stack/.test(hay)) return DATA.skills;
    if (/location|city|current address/.test(hay) && !/country|state|pin|zip|postal/.test(hay)) return DATA.location;
    if (/full name|your name|candidate name|legal name/.test(hay) || hay === "name" || hay === "name required") return DATA.name;
    return "";
  };
  const setValue = (el, value) => {
    const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
  };
  const setSelect = (el, wanted) => {
    const want = norm(wanted);
    if (!want) return false;
    const options = Array.from(el.options || []);
    let match = options.find((o) => norm(o.value) === want || norm(o.textContent) === want);
    if (!match && want.length > 2) match = options.find((o) => { const t = norm(o.value + " " + o.textContent); return t.includes(want) || want.includes(norm(o.value)); });
    if (!match && /year/.test(want)) {
      const y = (wanted.match(/\d{4}/) || [])[0];
      if (y) match = options.find((o) => (o.textContent || "").includes(y) || o.value === y);
    }
    if (!match) return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    if (setter) setter.call(el, match.value); else el.value = match.value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.dispatchEvent(new Event("blur", { bubbles: true }));
    return true;
  };
  const filled = [];
  const fileInputs = [];
  const requiredUnfilled = [];
  const unknownSelects = [];
  const all = Array.from(document.querySelectorAll("input, textarea, select"));
  for (const el of all) {
    if (!visible(el)) continue;
    if (looksHoneypot(el)) continue;
    const type = (el.getAttribute("type") || el.tagName.toLowerCase()).toLowerCase();
    if (el.tagName === "INPUT" && type === "file") {
      const { label } = keyOf(el);
      const sel = el.id ? "#" + CSS.escape(el.id) : el.name ? "input[name=" + JSON.stringify(el.name) + "]" : "input[type=file]";
      fileInputs.push({ selector: sel, label: label.slice(0, 80), multiple: Boolean(el.multiple), accept: el.accept || "" });
      continue;
    }
    if (el.tagName === "INPUT" && ["hidden", "submit", "button", "reset", "image", "password", "radio", "checkbox"].includes(type)) continue;
    const { label, hay } = keyOf(el);
    const current = clean(el.value);
    const required = Boolean(el.required || el.getAttribute("aria-required") === "true");
    if (el.tagName === "SELECT") {
      if (current) continue;
      const wanted = valueFor(hay);
      const chosen = wanted ? setSelect(el, wanted) : false;
      if (chosen) filled.push({ label: label.slice(0, 70), value: clean(el.value).slice(0, 60) });
      else if (required || /select|choose|country|year|degree|gender|category|source|hear/.test(hay)) {
        const opts = Array.from(el.options || []).filter((o) => o.value && !/^\s*$/.test(o.textContent || "")).slice(0, 8).map((o) => clean(o.textContent).slice(0, 40));
        unknownSelects.push({ label: label.slice(0, 90), name: el.name || el.id || "", required, options: opts, selector: el.id ? "#" + CSS.escape(el.id) : el.name ? "select[name=" + JSON.stringify(el.name) + "]" : "select" });
      }
      continue;
    }
    if (current) continue;
    const wanted = valueFor(hay);
    if (wanted) {
      setValue(el, wanted);
      filled.push({ label: label.slice(0, 70), value: wanted.slice(0, 60) });
    }
  }
  for (const el of all) {
    if (!visible(el)) continue;
    if (looksHoneypot(el)) continue;
    const type = (el.getAttribute("type") || el.tagName.toLowerCase()).toLowerCase();
    if (el.tagName === "INPUT" && ["hidden", "submit", "button", "reset", "image", "password", "radio", "checkbox", "file"].includes(type)) continue;
    const required = Boolean(el.required || el.getAttribute("aria-required") === "true");
    if (!required || clean(el.value)) continue;
    const { label } = keyOf(el);
    requiredUnfilled.push({
      tag: el.tagName.toLowerCase(), type,
      label: label.slice(0, 120),
      name: el.name || "",
      id: el.id || "",
      selector: el.id ? "#" + CSS.escape(el.id) : el.name ? el.tagName.toLowerCase() + "[name=" + JSON.stringify(el.name) + "]" : "",
    });
  }
  return JSON.stringify({
    url: location.href, title: document.title,
    filled: filled.slice(0, 40),
    fileInputs: fileInputs.slice(0, 8),
    required_unfilled: requiredUnfilled.slice(0, 20),
    unknown_selects: unknownSelects.slice(0, 12),
  });
})()
`;

/** The page-side script with this person's profile and resume baked in. */
export function autofillScript(): string {
	return PAGE_HELPER.replace("__DATA__", JSON.stringify(buildData()));
}
