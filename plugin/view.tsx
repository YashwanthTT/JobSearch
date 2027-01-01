// The Jobs Factory panel: a calm list of ranked paid internships, an inspect-on-click detail, Scrape (server-side, no
// chat tokens) and Apply (hands the job to the chat's agent, which opens the Browser panel and applies).

import type { Context } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { ErrorLine, type Owned, useAction, useHeld } from "@earendil-works/pi-roam/v1/web";
import type { SidePartProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Jobs } from "./contract.ts";
import styles from "./jobs.module.css";

const NONE = [] as const;
const PAGE = 40;

type Tab = "shortlist" | "paid" | "applied";

interface JobSummary {
	readonly id: string;
	readonly rank: number | null;
	readonly score: number | null;
	readonly title: string;
	readonly company: string;
	readonly location: string;
	readonly work_mode: string;
	readonly compensation: string;
	readonly stipend_monthly: number | null;
	readonly category: string;
	readonly source: string;
	readonly posted_date: string;
	readonly status: string;
	readonly is_new: boolean;
	readonly apply_url: string;
	readonly source_url: string;
}

interface RefreshInfo {
	readonly ok?: boolean;
	readonly at?: string;
	readonly duration_ms?: number;
	readonly fetched?: number;
	readonly inserted?: number;
	readonly updated?: number;
	readonly total?: number;
	readonly shortlisted?: number;
	readonly error?: string;
	readonly browser_pending?: string[];
}

interface Snapshot {
	readonly generated_at: string;
	readonly min_stipend_monthly: number;
	readonly stats: {
		readonly total: number;
		readonly shown: number;
		readonly shortlisted: number;
		readonly paid: number;
		readonly new_today: number;
		readonly prepared: number;
		readonly applied: number;
		readonly closed?: number;
	};
	readonly last_refresh: RefreshInfo | null;
	readonly jobs: JobSummary[];
}

interface JobDetail {
	readonly id: string;
	readonly title: string;
	readonly company: string;
	readonly location: string;
	readonly work_mode: string;
	readonly eligibility: string;
	readonly batch: string;
	readonly experience_level: string;
	readonly compensation: string;
	readonly stipend_monthly: number | null;
	readonly posted_date: string;
	readonly deadline: string;
	readonly source: string;
	readonly status: string;
	readonly score: number | null;
	readonly skills: unknown[];
	readonly description: string;
	readonly application: {
		readonly status: string;
		readonly applied_at: string | null;
		readonly confirmation: string | null;
		readonly notes: string | null;
	} | null;
}

interface JobsCalls extends Owned {
	data(args: Record<string, never>, ctx: Context): Promise<string>;
	job(args: { readonly id: string }, ctx: Context): Promise<string>;
	prepare(args: { readonly id: string }, ctx: Context): Promise<string>;
	apply(args: { readonly id: string; readonly conversation?: ConversationKey }, ctx: Context): Promise<string>;
	scrape(args: Record<string, never>, ctx: Context): Promise<string>;
	status(args: Record<string, never>, ctx: Context): Promise<string>;
}

const inr = new Intl.NumberFormat("en-IN");

function statusLabel(status: string): string {
	if (status === "applied") return "Applied";
	if (status === "prepared") return "Prepared";
	if (status === "shortlisted") return "Shortlisted";
	return "New";
}

function timeAgo(iso: string | undefined): string {
	if (!iso) return "";
	const then = Date.parse(iso);
	if (!Number.isFinite(then)) return "";
	const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
	if (seconds < 60) return "just now";
	const minutes = Math.round(seconds / 60);
	if (minutes < 60) return `${minutes}m ago`;
	const hours = Math.round(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	const days = Math.round(hours / 24);
	return `${days}d ago`;
}

export function JobsView({ session, conversation }: SidePartProps<undefined>) {
	const hold = useHeld(Jobs, { session }, NONE);
	if (hold.kind === "loading") {
		return (
			<div className={styles.pane} data-jobs-pane="">
				<div className={styles.loading}>Loading jobs…</div>
			</div>
		);
	}
	if (hold.kind === "unavailable") {
		return (
			<div className={styles.pane} data-jobs-pane="">
				<div className={styles.loading}>Jobs Factory is not available in this chat.</div>
			</div>
		);
	}
	if (hold.kind === "failed") {
		return (
			<div className={styles.pane} data-jobs-pane="">
				<div className={styles.loading}>
					<ErrorLine text={hold.error} />
				</div>
			</div>
		);
	}
	return <JobsScreen jobs={hold.held.plain} conversation={conversation} />;
}

function JobsScreen({
	jobs,
	conversation,
}: {
	readonly jobs: JobsCalls;
	readonly conversation: SidePartProps<undefined>["conversation"];
}) {
	const action = useAction(jobs);

	const [snap, setSnap] = useState<Snapshot | null>(null);
	const [error, setError] = useState<string | undefined>();
	const [running, setRunning] = useState(false);
	const [scrapeNote, setScrapeNote] = useState<string | undefined>();
	const [tab, setTab] = useState<Tab>("shortlist");
	const [query, setQuery] = useState("");
	const [limit, setLimit] = useState(PAGE);
	const [openId, setOpenId] = useState<string | null>(null);
	const [details, setDetails] = useState<Record<string, JobDetail>>({});
	const [detailError, setDetailError] = useState<Record<string, string>>({});
	const [loadingId, setLoadingId] = useState<string | null>(null);
	const [applyingId, setApplyingId] = useState<string | null>(null);
	const [sent, setSent] = useState<Record<string, boolean>>({});

	const load = useCallback(async () => {
		const res = await action.overlap((ctx) => jobs.data({}, ctx));
		if (res.kind === "done") {
			try {
				setSnap(JSON.parse(res.value) as Snapshot);
				setError(undefined);
			} catch {
				setError("Could not read the jobs data.");
			}
		} else if (res.kind === "failed") {
			setError(res.error);
		}
	}, [action, jobs]);

	useEffect(() => {
		void load();
	}, [load]);

	useEffect(() => {
		const onFocus = () => void load();
		const onVisible = () => {
			if (document.visibilityState === "visible") void load();
		};
		window.addEventListener("focus", onFocus);
		document.addEventListener("visibilitychange", onVisible);
		return () => {
			window.removeEventListener("focus", onFocus);
			document.removeEventListener("visibilitychange", onVisible);
		};
	}, [load]);

	useEffect(() => {
		let alive = true;
		void (async () => {
			const res = await action.overlap((ctx) => jobs.status({}, ctx));
			if (!alive || res.kind !== "done") return;
			try {
				const st = JSON.parse(res.value) as { running: boolean };
				if (st.running) {
					setRunning(true);
					setScrapeNote("Scraping…");
				}
			} catch {
				// ignore
			}
		})();
		return () => {
			alive = false;
		};
	}, [action, jobs]);

	useEffect(() => {
		if (!running) return;
		let cancelled = false;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const poll = async () => {
			const res = await action.overlap((ctx) => jobs.status({}, ctx));
			if (cancelled) return;
			if (res.kind === "done") {
				try {
					const st = JSON.parse(res.value) as { running: boolean; last: RefreshInfo | null };
					if (!st.running) {
						setRunning(false);
						if (st.last) {
							setScrapeNote(
								st.last.ok === false
									? `Scrape failed: ${st.last.error ?? "unknown error"}`
									: `${inr.format(st.last.fetched ?? 0)} fetched · ${inr.format(st.last.inserted ?? 0)} new · ${inr.format(st.last.shortlisted ?? 0)} shortlisted`,
							);
						}
						await load();
						return;
					}
				} catch {
					// keep polling
				}
			}
			timer = setTimeout(poll, 1500);
		};
		timer = setTimeout(poll, 900);
		return () => {
			cancelled = true;
			if (timer) clearTimeout(timer);
		};
	}, [running, action, jobs, load]);

	const onScrape = async () => {
		if (running) return;
		setError(undefined);
		setScrapeNote("Scraping…");
		setRunning(true);
		const res = await action.overlap((ctx) => jobs.scrape({}, ctx));
		if (res.kind === "failed") {
			setRunning(false);
			setScrapeNote(undefined);
			setError(res.error);
		}
	};

	const toggle = async (id: string) => {
		if (openId === id) {
			setOpenId(null);
			return;
		}
		setOpenId(id);
		if (details[id]) return;
		setLoadingId(id);
		const res = await action.overlap((ctx) => jobs.job({ id }, ctx));
		setLoadingId((cur) => (cur === id ? null : cur));
		if (res.kind === "done") {
			try {
				const d = JSON.parse(res.value) as JobDetail;
				setDetails((all) => ({ ...all, [id]: d }));
				setDetailError((all) => ({ ...all, [id]: "" }));
			} catch {
				setDetailError((all) => ({ ...all, [id]: "Could not read the job details." }));
			}
		} else if (res.kind === "failed") {
			setDetailError((all) => ({ ...all, [id]: res.error }));
		}
	};

	const apply = async (job: JobSummary) => {
		setError(undefined);
		setApplyingId(job.id);
		// Server builds the packet, then sends the job to this chat's agent as the person (the Browser panel opens
		// when the agent uses a browser tool).
		const res = await action.overlap((ctx) => jobs.apply({ id: job.id, conversation }, ctx));
		setApplyingId(null);
		if (res.kind === "failed") setError(res.error);
		else if (res.kind === "done") {
			setSent((all) => ({ ...all, [job.id]: true }));
			void load();
		}
	};

	const all = snap?.jobs ?? [];
	const minStipend = snap?.min_stipend_monthly ?? 20000;
	const counts = useMemo(() => {
		const shortlist = all.filter((j) => j.rank != null || j.status === "shortlisted").length;
		const paid = all.filter(
			(j) => j.category === "internship" && j.stipend_monthly != null && j.stipend_monthly >= minStipend,
		).length;
		const applied = all.filter((j) => j.status === "applied" || j.status === "prepared").length;
		return { shortlist, paid, applied };
	}, [all, minStipend]);

	const visible = useMemo(() => {
		const needle = query.trim().toLowerCase();
		return all.filter((j) => {
			if (tab === "shortlist" && !(j.rank != null || j.status === "shortlisted")) return false;
			if (
				tab === "paid" &&
				!(j.category === "internship" && j.stipend_monthly != null && j.stipend_monthly >= minStipend)
			)
				return false;
			if (tab === "applied" && !(j.status === "applied" || j.status === "prepared")) return false;
			if (!needle) return true;
			return `${j.title} ${j.company} ${j.location} ${j.compensation} ${j.source}`.toLowerCase().includes(needle);
		});
	}, [all, tab, query, minStipend]);

	const shown = visible.slice(0, limit);
	const refresh = snap?.last_refresh ?? null;

	const pickTab = (next: Tab) => {
		setTab(next);
		setLimit(PAGE);
	};

	return (
		<div className={styles.pane} data-jobs-pane="">
			<div className={styles.header}>
				<div className={styles.headText}>
					<div className={styles.title}>Jobs Factory</div>
					<div className={styles.subtitle}>
						{snap
							? `${inr.format(snap.stats.shortlisted)} shortlisted · ${inr.format(snap.stats.paid)} paid ≥ ₹20k · ${inr.format(snap.stats.new_today)} new today`
							: "Loading…"}
					</div>
				</div>
				<button
					className={styles.scrapeBtn}
					data-jobs-scrape=""
					disabled={running}
					onClick={() => void onScrape()}
					type="button"
				>
					{running ? <span className={styles.spinner} /> : null}
					{running ? "Scraping…" : "Scrape"}
				</button>
			</div>

			{refresh ? (
				<div className={styles.refreshLine} data-jobs-refresh="">
					Last scrape {timeAgo(refresh.at)}
					{typeof refresh.fetched === "number" ? ` · ${inr.format(refresh.fetched)} fetched` : ""}
					{typeof refresh.inserted === "number" && refresh.inserted > 0
						? ` · ${inr.format(refresh.inserted)} new`
						: ""}
					{refresh.browser_pending && refresh.browser_pending.length > 0
						? ` · browser sources in /scrape: ${refresh.browser_pending.join(", ")}`
						: ""}
				</div>
			) : (
				<div className={styles.refreshLine}>No scrape yet — press Scrape.</div>
			)}
			{scrapeNote && !running ? <div className={styles.scrapeNote}>{scrapeNote}</div> : null}
			{error ? (
				<div className={styles.errorLine}>
					<ErrorLine text={error} />
				</div>
			) : null}

			<div className={styles.controls}>
				<input
					aria-label="Search jobs"
					className={styles.search}
					data-jobs-search=""
					onChange={(event) => {
						setQuery(event.target.value);
						setLimit(PAGE);
					}}
					placeholder="Search title, company, location…"
					type="search"
					value={query}
				/>
				<div className={styles.tabs} role="tablist">
					{(
						[
							["shortlist", "Shortlisted", counts.shortlist],
							["paid", "Paid", counts.paid],
							["applied", "Applied", counts.applied],
						] as [Tab, string, number][]
					).map(([id, label, count]) => (
						<button
							aria-selected={tab === id}
							className={`${styles.tab} ${tab === id ? styles.tabActive : ""}`}
							data-jobs-tab={id}
							key={id}
							onClick={() => pickTab(id)}
							role="tab"
							type="button"
						>
							{label} <span className={styles.tabCount}>{inr.format(count)}</span>
						</button>
					))}
				</div>
			</div>

			<div className={styles.list}>
				{snap === null && !error ? <div className={styles.loading}>Loading jobs…</div> : null}
				{snap !== null && shown.length === 0 ? (
					<div className={styles.empty}>
						{query.trim() ? "No jobs match your search." : "Nothing here yet — press Scrape."}
					</div>
				) : null}
				{shown.map((job) => {
					const open = openId === job.id;
					const detail = details[job.id];
					const busy = applyingId === job.id;
					return (
						<article
							className={styles.card}
							data-jobs-job={job.id}
							data-open={open ? "" : undefined}
							key={job.id}
						>
							<button
								aria-expanded={open}
								className={styles.cardButton}
								data-jobs-open=""
								onClick={() => void toggle(job.id)}
								type="button"
							>
								<div className={styles.cardTop}>
									<span className={job.rank != null ? styles.rank : styles.rankMuted}>
										{job.rank != null ? `#${job.rank}` : "·"}
									</span>
									<span className={styles.jobTitle}>{job.title}</span>
									{job.score != null ? <span className={styles.score}>{Math.round(job.score)}</span> : null}
								</div>
								<div className={styles.metaRow}>
									<span className={styles.company}>{job.company || "Unknown company"}</span>
									{job.location ? <span className={styles.dot} /> : null}
									{job.location ? (
										<span>
											{job.location}
											{job.work_mode ? ` · ${job.work_mode}` : ""}
										</span>
									) : null}
								</div>
								<div className={styles.chips}>
									{job.compensation ? (
										<span className={`${styles.chip} ${styles.chipPay}`}>{job.compensation}</span>
									) : null}
									{job.is_new ? <span className={`${styles.chip} ${styles.chipNew}`}>New</span> : null}
									<span
										className={`${styles.chip} ${job.status === "applied" ? styles.chipApplied : job.status === "prepared" ? styles.chipPrepared : styles.chipPlain}`}
									>
										{statusLabel(job.status)}
									</span>
									<span className={`${styles.chip} ${styles.chipSource}`}>{job.source}</span>
								</div>
							</button>
							{open ? (
								<div className={styles.details}>
									{loadingId === job.id && !detail ? (
										<div className={styles.muted}>Loading details…</div>
									) : null}
									{detailError[job.id] ? <ErrorLine text={detailError[job.id]} /> : null}
									{detail ? <DetailBody d={detail} /> : null}
									<div className={styles.actions}>
										<button
											className={styles.applyBtn}
											data-jobs-apply={job.id}
											disabled={busy || job.status === "applied"}
											onClick={() => void apply(job)}
											type="button"
										>
											{job.status === "applied"
												? "Applied ✓"
												: busy
													? "Opening…"
													: sent[job.id]
														? "Apply again"
														: job.status === "prepared"
															? "Continue apply"
															: "Apply"}
										</button>
										{job.apply_url ? (
											<a className={styles.link} href={job.apply_url} rel="noreferrer" target="_blank">
												Open link ↗
											</a>
										) : null}
									</div>
									{sent[job.id] ? (
										<div className={styles.hint}>
											Handed to Pi — the Browser panel opens this job in its own new tab and the agent starts
											applying. If the site asks for a login, OTP or email verification, finish it in the
											Browser panel or reply here.
										</div>
									) : null}
								</div>
							) : null}
						</article>
					);
				})}
				{shown.length < visible.length ? (
					<button className={styles.moreBtn} onClick={() => setLimit((n) => n + PAGE)} type="button">
						Show {Math.min(PAGE, visible.length - shown.length)} more
					</button>
				) : null}
				{snap !== null ? (
					<div className={styles.footer}>
						{inr.format(snap.stats.total)} jobs stored · {inr.format(snap.stats.prepared)} prepared ·{" "}
						{inr.format(snap.stats.applied)} applied
						{(snap.stats.closed ?? 0) > 0 ? ` · ${inr.format(snap.stats.closed ?? 0)} closed hidden` : ""}
					</div>
				) : null}
			</div>
		</div>
	);
}

function DetailBody({ d }: { readonly d: JobDetail }) {
	const description = (d.description ?? "").trim();
	return (
		<div className={styles.detailBody}>
			{description ? (
				<p className={styles.description}>{description}</p>
			) : (
				<div className={styles.muted}>No description captured.</div>
			)}
			{d.skills.length > 0 ? (
				<div className={styles.skills}>
					{d.skills.slice(0, 12).map((skill) => (
						<span className={styles.skill} key={String(skill)}>
							{String(skill)}
						</span>
					))}
				</div>
			) : null}
			<dl className={styles.facts}>
				{d.eligibility ? (
					<>
						<dt>Eligibility</dt>
						<dd>{d.eligibility}</dd>
					</>
				) : null}
				{d.batch ? (
					<>
						<dt>Batch</dt>
						<dd>{d.batch}</dd>
					</>
				) : null}
				{d.experience_level ? (
					<>
						<dt>Experience</dt>
						<dd>{d.experience_level}</dd>
					</>
				) : null}
				{d.posted_date ? (
					<>
						<dt>Posted</dt>
						<dd>{d.posted_date}</dd>
					</>
				) : null}
				{d.deadline ? (
					<>
						<dt>Deadline</dt>
						<dd>{d.deadline}</dd>
					</>
				) : null}
				{d.score != null ? (
					<>
						<dt>Score</dt>
						<dd>{d.score}</dd>
					</>
				) : null}
				{d.application?.applied_at ? (
					<>
						<dt>Applied</dt>
						<dd>{d.application.applied_at.slice(0, 10)}</dd>
					</>
				) : null}
				{d.application?.confirmation ? (
					<>
						<dt>Confirmation</dt>
						<dd>{d.application.confirmation}</dd>
					</>
				) : null}
				{d.application?.notes ? (
					<>
						<dt>Notes</dt>
						<dd>{d.application.notes}</dd>
					</>
				) : null}
			</dl>
		</div>
	);
}
