# Changelog

## [0.4.0]

- Apply now goes through the plugin server (`apply` method): it builds the packet, then sends the job to this chat as the person with `SessionControl.send`, so the agent starts even when the page-side chat sender is unavailable. The button is no longer disabled when the chat sender is missing; errors show in the panel.
- The Apply hand-off opens the job in a new Browser tab (one tab per job) and shows the Browser panel so the person can type in anything the agent cannot fill.

## [0.3.0]

- Apply builds the resume packet on the server before handing the job to the chat agent (fewer chat tokens).
- Closed/removed jobs are hidden from the panel (status closed, counted in the footer as "closed hidden").
- Panel refreshes when the Pi window regains focus.

## [0.2.0]

- Jobs Factory panel beside the chat: ranked paid internships, search and tabs (Shortlisted / Paid / Applied).
- Click a job for its details; Apply sends the job to the chat's agent, which opens the Browser panel and starts applying.
- Scrape runs the Jobs CLI on the server (HTTP sources + rank), with a short cache and a daily refresh — no chat tokens.
- Daily refresh runs when the last refresh is older than 20 hours.

## [0.1.0]

- Scaffold.
