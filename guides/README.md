# HansOnHub user guide

HansOnHub is a self-hosted beta verified locally on Windows from source and the compiled binary (`dist/hansonhub.exe`), with CI verification across Ubuntu, macOS, and Windows. Public npm publication, tagged GitHub releases, and real macOS/Linux hardware checks remain open. Start with the [quick start](../README.md#quick-start) or check [delivery status](../docs/checklist.md).

The commands below use `hansonhub ...`. From a source checkout, substitute `bun run cli -- ...`. If you built the Windows executable (`bun run build:exe`), substitute `.\dist\hansonhub.exe ...`. Once published to npm, run `npx hansonhub ...`.

## Connect a client

Guest mode runs locally on your computer with no HansOnHub account, zero outbound network calls, and zero keychain prompts:

1. Run `hansonhub init --auto` (or `hansonhub up`) to start the daemon at `127.0.0.1:4321`, provision the `default` profile and local MCP client, and open the printed Guest Console link (`http://127.0.0.1:4321/?token=...`, which sets a local `HttpOnly` session cookie).
2. Launch your dedicated Chromium profile and sign in to the website directly in Chromium.
3. Grant your MCP client read access to that exact site origin in the Guest Console or with `hansonhub allow <client> <profile> <origin>` (choose `--interact approve` if the client needs single-use write approvals).
4. Use the detected Claude Code, Cursor, or Codex MCP config from `hansonhub init --auto`, or paste the printed Streamable HTTP or stdio snippet into your AI assistant.

Run `hansonhub doctor --fix` any time to check Chromium discovery (with OS-specific install commands if missing), clear stale profile locks, check OS keychain and optional `op`/`bw` CLI availability, and safely repair broken MCP client JSON entries without touching unrelated servers.

### Where client IDs and bearer tokens come from

- The first time `hansonhub up` or `hansonhub init --auto` creates the default MCP client, it prints both the client ID and the one-time `hsn_` bearer token directly inside the Streamable HTTP snippet.
- HansOnHub stores only a SHA-256 hash of each bearer token in `hansonhub.db`. Later runs print `<YOUR_HANSONHUB_TOKEN>` instead of the secret alongside exact recovery commands.
- To create another client and print a fresh one-time `hsn_` bearer token, run `hansonhub token create <name>` or use **Clients & Policies** in the Guest Console.
- To look up an existing client ID for stdio (`hansonhub mcp --client <client-id>`), run `hansonhub token list`.

### Session restarts, manual tabs, pacing, and companion origins

- **Daemon restarts and re-authentication**: Stopping the daemon keeps your detached Chromium session open while closing agent tabs. If a site signs you out (including HTTP 200 single-page apps that render a login screen or redirect after load), `navigate` and `session_status` report `needs_reauth`. Reopen the same profile in Chromium, sign back in manually, and retry.
- **Manual operator tabs**: CDP opener tracking distinguishes tabs you open manually in Chromium from agent-spawned popups (including `rel="noopener"` popups), so your own browsing tabs stay open while agent popups remain blocked fail-closed.
- **Gentle anti-ban pacing**: Allowed `interact` writes on the same `(profileId, origin)` are paced by default (`350ms` minimum interval, configurable via `HANSONHUB_PACE_MS` or `hansonhub config set paceMinIntervalMs <ms>`, set `0` to disable) to avoid rapid-fire automation bursts on sites like LinkedIn, X, and banks. Denied and approval-pending writes are never delayed.
- **Blocked companion origins**: When an approved SPA fetches data from a separate API or companion origin, HansOnHub blocks that origin by default and lists it under **Clients & Policies > Blocked companion origins** and in `hansonhub blocked`. Click **Allow read-only** to let the browser reach that companion origin while keeping MCP write interactions (clicks, typing, and form submits) denied.

### Config, background service, and updates

- **Local config and OS keychain**: Use `hansonhub config list|get|set|unset` to store non-secret settings (`relayUrl`, `relayNodeId`, `supabaseUrl`, `supabaseAnonKey`, `cloudNodeId`, `cloudEnv`, `paceMinIntervalMs`) in `HANSONHUB_HOME/config.json` and secrets (`relaySecret`, `cloudAccessToken`) in your OS keychain (macOS Keychain, Windows DPAPI, Linux `secret-tool`, or a `0600` file fallback). Secret keys print presence status only.
- **OS background service**: Run `hansonhub service install --dry-run` to preview the generated user-level service definition (macOS `LaunchAgent` in the Aqua GUI session, Linux `systemd --user`, or Windows Task Scheduler logon task), then run `hansonhub service install`, `status`, or `uninstall`.
- **Update checks**: Run `hansonhub update --check` to compare your local version against npm and GitHub Releases and print exact upgrade commands.

### Opt-in remote relay and node pairing

To connect a remote MCP client (such as Hosted Executor or a VPS agent) to your local browser:

1. Sign in via the Hosted Beta Console (`https://hansonhub.pages.dev/#console`) or provide a Supabase operator access token (`HANSONHUB_ACCESS_TOKEN` or `hansonhub config set cloudAccessToken <token>`).
2. Run `hansonhub pair` (with optional `--node-id`, `--name`, `--relay-url`, `--supabase-url`, `--anon-key`, `--ttl-hours`). This calls Supabase `issue_node_pairing_token`, writes non-secret node and relay metadata to `config.json`, stores the one-time `hsn_node_` pairing token in your OS keychain (`relaySecret`), and prints only a masked token prefix.
3. Start the daemon with `hansonhub start` or `hansonhub up`. The daemon opens an outbound WebSocket to `/nodes/:nodeId/connect` with `X-HansonHub-Relay-Secret`, and when Supabase credentials plus an access token are configured, runs the opt-in background `CloudSyncCoordinator` to sync sanitized status and reconcile cloud write approvals.
4. Check tunnel health and your remote MCP URL with `hansonhub relay status` and `hansonhub cloud status --check`.

You can also override relay or Supabase values via `HANSONHUB_*` environment variables in [.env.example](../.env.example).

## Who sees your data

- **Read-only scope**: Read-only access blocks MCP clicks, typing, and form submits, not browser-initiated network requests to allowed origins. Loading a page can still run site scripts or send GET/POST API calls against granted origins, so grant read access only to sites and companion origins you trust with that behavior.
- **Local storage and single-user workstation scope**: Cookies and site storage stay in the local profile under `HANSONHUB_HOME` (default `%LOCALAPPDATA%\HansOnHub` on Windows, `~/Library/Application Support/HansOnHub` on macOS, `~/.local/share/hansonhub` on Linux), and metadata lives in `hansonhub.db`. Detached Chromium opens an unauthenticated loopback debugging port so HansOnHub can reattach after daemon restarts, and other local processes or OS users on the same machine can reach that port. Use HansOnHub only on a single-user workstation.
- **Assistant visibility**: Your MCP client receives only bounded page text, an optional accessibility snapshot, or a viewport screenshot from granted origins.
- **Inspection and reset**: Use **Data & Privacy** in the Guest Console (or the Hosted Beta Console for cloud control-plane data) to inspect, export as JSON, or delete stored data. See [data and permissions](../docs/architecture.md#data-and-permissions).

## Share a workflow

Describe the site task you want your assistant to check and where manual steps slow you down. Use a fictional example and keep account details out of your report: [Open a GitHub issue](https://github.com/kxnghans/HansOnHub/issues/new).

[Back to HansOnHub](../README.md)
