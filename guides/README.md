# HansOnHub user guide

HansOnHub is a self-hosted beta (`@hansonhub/cli`, `0.1.0-beta.2` on `main`, `0.1.0-beta.1` live on npm) verified locally on Windows from npm, source, and the compiled binary (`dist/hansonhub.exe`), with CI verification across Ubuntu, macOS, and Windows and a tag-triggered cross-OS binary + npm OIDC release workflow ([release.yml](../.github/workflows/release.yml)). Real macOS/Linux hardware checks and the first tagged GitHub binary release remain open. Start with the [quick start](../README.md#quick-start) or check [delivery status](../docs/checklist.md).

The commands below use `hansonhub ...` (installed via `npm install -g @hansonhub/cli`). You can also run `npx @hansonhub/cli ...` without installing globally, substitute `bun run cli -- ...` from a source checkout, or substitute `.\dist\hansonhub.exe ...` if you built the Windows executable (`bun run build:exe`).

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

- **Daemon restarts and re-authentication**: Stopping the daemon keeps your detached Chromium session open while closing agent tabs. If a site signs you out (including HTTP 200 single-page apps that render a login screen or redirect after load), `navigate` and `session_status` report `needs_reauth`. If an allowed site redirects to an ungranted SSO or third-party login origin (such as Google, Microsoft, Apple, Okta, Auth0, or an auth path), HansOnHub stays fail-closed (`ORIGIN_NOT_ALLOWED`) and returns `reasonCode: "SSO_REDIRECT_NEEDS_REAUTH"` with `authStatus: "needs_reauth"` and a direct re-auth hint. Reopen the same profile in Chromium, sign back in manually, and retry.
- **Manual operator tabs**: CDP opener tracking distinguishes tabs you open manually in Chromium from agent-spawned popups (including `rel="noopener"` popups), so your own browsing tabs stay open while agent popups remain blocked fail-closed.
- **Gentle anti-ban pacing**: Allowed `interact` writes on the same `(profileId, origin)` are paced by default (`350ms` minimum interval, configurable via `HANSONHUB_PACE_MS` or `hansonhub config set paceMinIntervalMs <ms>`, set `0` to disable) to avoid rapid-fire automation bursts on sites like LinkedIn, X, and banks. Denied and approval-pending writes are never delayed.
- **Blocked companion origins**: When an approved SPA fetches data from a separate API or companion origin, HansOnHub blocks that origin by default and lists it under **Clients & Policies > Blocked companion origins**, in `hansonhub blocked`, and (when cloud sync is enabled) inside the Hosted Beta Console (`#console`). Click **Allow read-only** locally or remotely to let the browser reach that companion origin while keeping MCP write interactions (clicks, typing, and form submits) denied.

### Config, background service, and updates

- **Local config and OS keychain**: Use `hansonhub config list|get|set|unset` to store non-secret settings (`relayUrl`, `relayNodeId`, `supabaseUrl`, `supabaseAnonKey`, `cloudNodeId`, `cloudEnv`, `paceMinIntervalMs`, `approvalWebhookUrl`, `allowedHosts`) in `HANSONHUB_HOME/config.json` and secrets (`relaySecret`, `cloudAccessToken`) in your OS keychain (macOS Keychain, Windows DPAPI, Linux `secret-tool`, or a `0600` file fallback). Secret keys print presence status only.
- **Private Tailscale Serve access (zero-relay remote MCP)**: To reach your local daemon over your private Tailscale tailnet without using the hosted Cloudflare relay, allowlist your Tailscale MagicDNS hostname (`hansonhub config set allowedHosts <machine>.<tailnet>.ts.net`), restart the daemon, and run `tailscale serve --bg --https=8443 http://127.0.0.1:4321`. The daemon stays bound strictly to `127.0.0.1` while accepting exact-match requests proxied over `https://<machine>.<tailnet>.ts.net:8443/mcp`.
- **Optional approval alert webhook**: Set `approvalWebhookUrl` (HTTPS required, or loopback HTTP for local testing) via `hansonhub config set approvalWebhookUrl <url>` to receive a secret-free `approval_required` JSON POST notification whenever an agent triggers a write approval (3-second timeout, redirects disabled, never blocks MCP calls or leaks tokens, cookies, or page bodies).
- **OS background service**: Run `hansonhub service install --dry-run` to preview the generated user-level service definition (macOS `LaunchAgent` in the Aqua GUI session, Linux `systemd --user`, or Windows Task Scheduler logon task), then run `hansonhub service install`, `status`, or `uninstall`.
- **Update checks**: Run `hansonhub update --check` to compare your local version against npm and GitHub Releases and print exact upgrade commands.

### Opt-in remote relay, CLI login, and universal MCP OAuth

To connect a remote MCP client (such as Hosted Executor, Claude, Cursor, or Codex) to your local browser:

1. Run `hansonhub login` (with optional `--node-id`, `--console-url`, `--no-open`, or `--timeout-ms`). This starts a temporary loopback callback server with a single-use `state` nonce, opens the Hosted Beta Console (`https://hansonhub.dev/#console?cli_port=...`), pairs your node once you sign in, saves non-secret node/relay/Supabase settings to `config.json`, and stores `relaySecret` and `cloudAccessToken` in your OS keychain. For headless or token-only pairing without a browser, `hansonhub pair` remains available.
2. Start the daemon with `hansonhub start` or `hansonhub up`. The daemon opens an outbound WebSocket to `/nodes/:nodeId/connect` with `X-HansonHub-Relay-Secret` and runs the opt-in background `CloudSyncCoordinator` to sync sanitized node status and blocked companion origins, reconcile remote write approvals, and pull remote origin grants (`source='cloud'`) created in the Hosted Beta Console.
3. Add the universal MCP OAuth 2.1 endpoint `https://relay.hansonhub.dev/mcp` to your OAuth-capable MCP client. Complete sign-in and pick your node in the Hosted Beta Console `#oauth` consent view. Newly authorized OAuth clients start with default-deny local access on your node until you grant exact origins locally or remotely from `#console`, and you can revoke any OAuth client in 1 click from `#console`.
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
