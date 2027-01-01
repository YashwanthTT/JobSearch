// The plugin's one name of the page alone: the token of the Jobs Factory panel beside a session.

import { plugin } from "@earendil-works/pi-roam/v1/web";

/** The Jobs Factory panel as a view of a session's side area (right of the chat). */
export const JobsPane = plugin("local.jobs-factory").sidePart<undefined>("pane");
