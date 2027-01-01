// The Jobs Factory panel's remote: compact ranked data, one job's details, and starting a scrape.
// Data only: every facet imports it.

import { method, obj, opt, Server, SessionId, str } from "@earendil-works/pi-roam/v1";
import { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { jobsFactoryPlugin } from "./plugin.ts";

/** A session's Jobs Factory panel: scraped/ranked jobs, live for its owners' pages. */
export const Jobs = jobsFactoryPlugin.remote("jobs", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: {
		/** JSON snapshot (widgetSnapshot): stats, last refresh and the ranked/paid job list. */
		data: method(obj({}), str()),
		/** JSON detail of one job (widgetJobDetail). */
		job: method(obj({ id: str() }), str()),
		/** Builds the tailored application packet for a job (bun src/cli.ts apply <id>) and answers its paths JSON. */
		prepare: method(obj({ id: str() }), str()),
		/**
		 * Builds the packet and sends the job to this session's agent as the person (the Apply button): the agent opens
		 * a new Browser tab and starts applying. Answers the packet JSON.
		 */
		apply: method(obj({ id: str(), conversation: opt(ConversationKey) }), str()),
		/** Starts an HTTP scrape + rank in the background and answers the status JSON. */
		scrape: method(obj({}), str()),
		/** Status JSON: { running, started_at, last }. */
		status: method(obj({}), str()),
	},
});
