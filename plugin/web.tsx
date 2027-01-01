// The plugin on the page: the Jobs Factory panel as a view of a chat's side area (right of the chat, in its "+" menu).

import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { JobsIcon } from "./icons.tsx";
import { messages } from "./messages.ts";
import { JobsPane } from "./own.web.ts";
import { JobsView } from "./view.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	self.contribute(SessionParts, [
		{
			...sidePart({
				token: JobsPane,
				title: messages.message("title"),
				icon: JobsIcon,
				component: JobsView,
				keepMounted: true,
			}),
		},
	]);
});
