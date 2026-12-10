# HansOnHub user guide

Start with the [Windows quick start](../README.md#quick-start) or check [release status](../docs/checklist.md) and [GitHub Releases](https://github.com/kxnghans/HansOnHub/releases).

## Connect a client

Guest mode runs on your computer with no HansOnHub account:

1. Start the daemon with `bun run cli -- up` and open the printed Guest Console link.
2. Launch a dedicated browser profile and sign in to the website directly in Chromium.
3. Grant your MCP client read access to that exact site origin (or choose **Require approval** if the client needs to write).
4. Copy the Streamable HTTP or stdio config into your AI assistant.

A daemon restart keeps your detached Chromium session open and closes the assistant's tabs. If a site signs you out (including client-side single-page apps that return HTTP 200 before rendering a login screen), `navigate` and `session_status` report `needs_reauth`; reopen the same profile, sign back in, and retry.

When an approved SPA fetches data from a separate API or companion origin, HansOnHub blocks that origin by default and lists it under **Clients & Policies > Blocked companion origins** (and in `hanson blocked`). Click **Allow read-only** to allow the browser to reach that companion origin while keeping MCP write interactions (clicks, typing, and form submits) denied.

To reach your local node from a remote MCP host (such as Hosted Executor Cloud), opt in to the zero-retention Cloudflare Workers relay by setting `HANSON_RELAY_URL`, `HANSON_RELAY_NODE_ID` (or `HANSON_CLOUD_NODE_ID`), and `HANSON_RELAY_SECRET` from [.env.example](../.env.example), then run `hanson start` (or pass `--relay-url` and `--node-id`; the secret is read from the environment only). Check tunnel health with `hanson relay status`.

Read-only access blocks MCP clicks and typing, not browser-initiated network requests to allowed origins. Loading a page can still trigger site scripts or GET/POST API requests against granted origins, so grant read access only to sites and companion origins you trust with that behavior. For network and frame isolation rules, see the [data boundary](../docs/architecture.md#data-and-permissions).

## Who sees your data

- Cookies and site storage stay in the local profile under `HANSON_HOME` (default `%LOCALAPPDATA%\HansOnHub`). Use a single-user workstation: detached Chromium opens an unauthenticated loopback debugging port so HansOnHub can reattach after restarts, and other local processes or OS users on the machine can reach it.
- Your assistant can receive bounded page text, an accessibility snapshot, or a screenshot from granted origins.
- Use **Data & Privacy** in the Guest Console to inspect, export as JSON, or reset local guest data. See the [data boundary](../docs/architecture.md#data-and-permissions).

## Share a workflow

Describe the site task you want your assistant to check and where manual steps slow you down. Use a fictional example and keep account details out of your report: [Open a GitHub issue](https://github.com/kxnghans/HansOnHub/issues/new).

[Back to HansOnHub](../README.md)
