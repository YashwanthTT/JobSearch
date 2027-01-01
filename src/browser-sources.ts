import { founditBrowser } from "./connectors/foundit";
import { indeedBrowser } from "./connectors/indeed";
import { instahyreBrowser } from "./connectors/instahyre";
import { linkedinBrowser } from "./connectors/linkedin";
import { naukriBrowser } from "./connectors/naukri";
import { startupjobsBrowser } from "./connectors/startupjobs";
import { ycBrowser } from "./connectors/yc";
import type { BrowserConnector } from "./lib/browser";

/** Browser-rendered sources: the agent drives the Pi Roam Browser widget and the CLI ingests the capture. */
export const BROWSER_CONNECTORS: Record<string, BrowserConnector> = {
	naukri: naukriBrowser,
	indeed: indeedBrowser,
	foundit: founditBrowser,
	yc: ycBrowser,
	instahyre: instahyreBrowser,
	startupjobs: startupjobsBrowser,
	linkedin: linkedinBrowser,
};

export function browserConnector(id: string): BrowserConnector | undefined {
	return BROWSER_CONNECTORS[id];
}
