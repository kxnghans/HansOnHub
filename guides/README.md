# HansOnHub user guide

HansOnHub is a local alpha verified on Windows from source and compiled binary (`dist/hansonhub.exe`), with no tagged GitHub releases or npm package yet. Start with the [quick start](../README.md#quick-start) or check [delivery status](../docs/checklist.md).

The commands below run from a source checkout with `bun run cli -- ...`. If you built the Windows executable (`bun run build:exe`), substitute `.\dist\hansonhub.exe ...`.

## Connect a client

Guest mode runs locally on your computer with no HansOnHub account and makes zero outbound network calls:

1. Start the daemon with `bun run cli -- up` and open the printed Guest Console link (`http://127.0.0.1:4321/?token=...`, which sets a local `HttpOnly` session cookie).
2. Launch a dedicated browser profile (`default` is created automatically) and sign in to the website directly in Chromium.
3. Grant your MCP client read access to that exact site origin in the Guest Console (or choose **Require approval** if the client needs to write).
4. Copy the Streamable HTTP or stdio config into your AI assistant.

### Where client IDs and bearer tokens come from

- The first time `bun run cli -- up` creates the default MCP client, it prints both the client ID and the one-time `hsn_` bearer token directly inside the Streamable HTTP snippet.
- HansOnHub stores only a SHA-256 hash of each bearer token. Later runs of `bun run cli -- up` print `<YOUR_HANSONHUB_TOKEN>` instead of the secret.
- To create another client and print a fresh one-time `hsn_` bearer token, run `bun run cli -- token create <name>` or use **Clients & Policies** in the Guest Console.
- To look up an existing client ID for stdio (`bun run cli -- mcp --client <client-id>`), run `bun run cli -- token list`.

### Session restarts, re-authentication, and companion origins

A daemon restart keeps your detached Chromium session open and closes the assistant's tabs. If a site signs you out (including client-side single-page apps that return HTTP 200 before rendering a login screen), `navigate` and `session_status` report `needs_reauth`. Reopen the same profile in Chromium, sign back in manually, and retry.

When an approved SPA fetches data from a separate API or companion origin, HansOnHub blocks that origin by default and lists it under **Clients & Policies > Blocked companion origins** and in `bun run cli -- blocked`. Click **Allow read-only** to let the browser reach that companion origin while keeping MCP write interactions (clicks, typing, and form submits) denied.

### Opt-in remote relay (operator preview)

Remote multi-tenant pairing is not ready for external testers yet. The current Cloudflare Workers relay (`relay/`) is a single-operator bridge secured by a shared secret. To point your own local node at a deployed relay, set `HANSONHUB_RELAY_URL`, `HANSONHUB_RELAY_NODE_ID` (or `HANSONHUB_CLOUD_NODE_ID`), and `HANSONHUB_RELAY_SECRET` from [.env.example](../.env.example), then run `bun run cli -- start` (or pass `--relay-url` and `--node-id`; the secret is read from the environment only). Check tunnel health with `bun run cli -- relay status`.

## Who sees your data

- **Read-only scope**: Read-only access blocks MCP clicks, typing, and form submits, not browser-initiated network requests to allowed origins. Loading a page can still run site scripts or send GET/POST API calls against granted origins, so grant read access only to sites and companion origins you trust with that behavior.
- **Local storage and single-user workstation scope**: Cookies and site storage stay in the local profile under `HANSONHUB_HOME` (default `%LOCALAPPDATA%\HansOnHub`). Detached Chromium opens an unauthenticated loopback debugging port so HansOnHub can reattach after daemon restarts, and other local processes or OS users on the same machine can reach that port. Use HansOnHub only on a single-user workstation.
- **Assistant visibility**: Your MCP client can receive bounded page text, an optional accessibility snapshot, or a screenshot from granted origins only.
- **Inspection and reset**: Use **Data & Privacy** in the Guest Console to inspect, export as JSON, or reset local guest data. See [data and permissions](../docs/architecture.md#data-and-permissions).

## Share a workflow

Describe the site task you want your assistant to check and where manual steps slow you down. Use a fictional example and keep account details out of your report: [Open a GitHub issue](https://github.com/kxnghans/HansOnHub/issues/new).

[Back to HansOnHub](../README.md)
