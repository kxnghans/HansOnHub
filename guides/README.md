# HansOnHub user guide

HansOnHub is a self-hosted beta, available as `@hansonhub/cli@beta` on npm and as prereleases on GitHub. It is verified locally on Windows from npm, source, and the compiled binary (`dist/hansonhub.exe`), with CI checks on Ubuntu, macOS, and Windows and a tag-triggered release workflow ([release.yml](../.github/workflows/release.yml)). Physical macOS, Linux, and fresh Windows hardware checks remain open. Start with the [quick start](../README.md#quick-start) or check [delivery status](../docs/checklist.md).

The commands below use `hansonhub ...` (installed via `npm install -g @hansonhub/cli@beta`). You can also run `npx @hansonhub/cli@beta ...` without installing globally, substitute `bun run cli -- ...` from a source checkout, or substitute `.\dist\hansonhub.exe ...` if you built the Windows executable (`bun run build:exe`).

## Connect a client

Guest mode runs locally on your computer with no HansOnHub account, zero outbound network calls, and zero keychain prompts:

1. Run `hansonhub init --auto` (or `hansonhub up`) to start the daemon at `127.0.0.1:4321`, provision the `default` profile and local MCP client, and open the printed Guest Console link (`http://127.0.0.1:4321/?token=...`, which sets a local `HttpOnly` session cookie).
2. Launch your dedicated Chromium profile and sign in to the website directly in Chromium, or attach an existing local Chrome profile via `hansonhub profile attach <id> --cdp http://127.0.0.1:9222` (or `--user-data-dir <path>`).
3. Grant your MCP client access to that exact site origin in the Guest Console or with `hansonhub allow <client> <profile> <origin>` (choose `--interact approve` for single-use write approvals, or configure tiered `Auto`, `Ask`, and `Block` per-action rules and client scopes in the Guest Console).
4. Use the detected Claude Code, Cursor, or Codex MCP config from `hansonhub init --auto`, or paste the printed Streamable HTTP or stdio snippet into your AI assistant. To teach agents HansOnHub's setup, policy gates, and 6 MCP tools automatically, install the bundled [agent skill](../skills/hansonhub/SKILL.md) (`npx skills add kxnghans/HansOnHub`).

Run `hansonhub doctor --fix` any time to check Chromium discovery (with OS-specific install commands if missing), clear stale profile locks, probe `relayUrl/health`, migrate legacy `workers.dev` relay URLs to `https://relay.hansonhub.dev`, warn on cloud sync gaps (such as a manual `relaySecret` setup without a sync credential), check OS keychain and optional `op`/`bw` CLI availability, and repair broken MCP client JSON entries without touching unrelated servers.

### Client IDs, bearer tokens, and rotation

- The first time `hansonhub up` or `hansonhub init --auto` creates the default MCP client, it prints both the client ID and the one-time `hsn_` bearer token inside the Streamable HTTP snippet.
- HansOnHub stores only a SHA-256 hash of each bearer token in `hansonhub.db`. Later runs print `<YOUR_HANSONHUB_TOKEN>` instead of the secret alongside exact recovery commands.
- To create another client and print a fresh one-time `hsn_` bearer token, run `hansonhub token create <name>` or use **Clients & Policies** in the Guest Console.
- To replace a lost or expiring bearer token without losing existing origin policies or audit history, run `hansonhub token rotate <client-id>` or click **Rotate token** in the Guest Console.
- To look up an existing client ID for stdio (`hansonhub mcp --client <client-id>`), run `hansonhub token list`.

### Permissions, profiles, pacing, and staging

- **Tiered permissions and non-escalation**: The local Guest Console owns global action defaults, per-action `Auto`/`Ask`/`Block` overrides, and client scopes (`None` default, `Some`, and `All non-protected`), paired with a `Protected` lock flag on sensitive profiles and `Locked` (default) vs. allowlisted `Open Browsing` profile modes. The Control Portal controls base origin grants (`read_allowed` and origin write policy) and global pause. Password/2FA changes and account deletions stay hard-blocked (`Block`), and agents can never self-upgrade `Ask` to `Auto` or bypass `Block`.
- **Global pause kill switch**: Run `hansonhub pause` (and `hansonhub pause --resume` to resume) or toggle **Pause All Nodes** in the Guest Console or Control Portal top bar to block all MCP tool traffic immediately (`NODES_PAUSED`).
- **Daemon restarts, `autoLaunch`, and re-authentication**: Stopping the daemon keeps detached Chromium sessions open while closing agent tabs. Enable per-profile `autoLaunch` in the console so authorized remote `navigate` calls wake a stopped Chromium profile automatically. If a site signs you out (including HTTP 200 single-page apps with login shells or blocked auth fetches), `navigate` and `session_status` report `needs_reauth`. If an allowed site redirects to an ungranted SSO or third-party login origin, HansOnHub stays fail-closed (`ORIGIN_NOT_ALLOWED`) and returns `reasonCode: "SSO_REDIRECT_NEEDS_REAUTH"` with `authStatus: "needs_reauth"` and a re-auth hint.
- **Unmanaged profiles and per-origin cookie clearing**: `hansonhub profile attach <id> --cdp <url>` (or `--user-data-dir <path>`) registers an unmanaged local profile whose directory is preserved on `profile delete` or reset. Run `hansonhub profile clear-cookies <id> <origin>` to wipe one origin's cookies and site storage via CDP (`Storage.clearDataForOrigin`) without disturbing other logged-in sites.
- **Manual operator tabs and scoped popups**: CDP opener tracking distinguishes tabs you open manually in Chromium from agent-spawned popups (including `rel="noopener"`), keeping your browsing tabs open while unapproved agent popups remain blocked fail-closed. Legitimate policy-scoped popups, native JS dialogs (`alert`, `confirm`, `prompt`), and explicit waits run through `interact`.
- **Sandboxed local staging**: Disabled by default per profile. When enabled in the console (`stagingEnabled`), `upload_file` and `capture_download` operate strictly inside `HANSONHUB_HOME/staging/` with path-traversal and symlink guards so heavy files never transit the relay. Downloads outside an active `capture_download` call remain cancelled fail-closed.
- **Gentle anti-ban pacing**: Allowed `interact` writes on the same `(profileId, origin)` are paced by default (`350ms` minimum interval, configurable via `HANSONHUB_PACE_MS` or `hansonhub config set paceMinIntervalMs <ms>`, set `0` to disable). Denied and approval-pending writes are never delayed.
- **Blocked companion origins and presets**: When an approved SPA fetches data from a separate API or companion origin, HansOnHub blocks it by default and lists it under **Clients & Policies > Blocked companion origins**, in `hansonhub blocked`, and (when cloud sync is enabled) inside the Control Portal (`https://hansonhub.dev/console`). Apply curated companion presets (Google Drive, Outlook/M365, GitHub, Notion) or click **Allow read-only** to let the browser reach companion origins while keeping MCP writes denied.

### Config, BYO tunnels, background service, and updates

- **Local config and OS keychain**: Use `hansonhub config list|get|set|unset` to store non-secret settings (`relayUrl`, `relayNodeId`, `supabaseUrl`, `supabaseAnonKey`, `cloudNodeId`, `cloudEnv`, `paceMinIntervalMs`, `approvalWebhookUrl`, `allowedHosts`) in `HANSONHUB_HOME/config.json` and secrets (`relaySecret`, the 30-day revocable node secret, plus optional `cloudAccessToken` for manual setup) in your OS keychain (macOS Keychain, Windows DPAPI, Linux `secret-tool`, or a `0600` file fallback). Secret keys print presence status only.
- **1-command BYO tunnels (zero-relay remote MCP)**: Run `hansonhub up --tunnel tailscale`, `--tunnel cloudflared`, `--tunnel ngrok`, or `--public-url https://<host>` to register the tunnel hostname in `allowedHosts` automatically and print the live remote MCP URL while keeping `Bun.serve` bound strictly to `127.0.0.1`.
- **Optional approval alert webhook**: Set `approvalWebhookUrl` (HTTPS required, or loopback HTTP for local testing) via `hansonhub config set approvalWebhookUrl <url>` to receive a secret-free `approval_required` JSON POST notification whenever an agent triggers a write approval (3-second timeout, redirects disabled, never blocks MCP calls or leaks tokens, cookies, or page bodies).
- **OS background service**: Run `hansonhub service install --dry-run` to preview the generated user-level service definition (macOS `LaunchAgent` in the Aqua GUI session, Linux `systemd --user`, or Windows Task Scheduler logon task), then run `hansonhub service install`, `status`, or `uninstall`. See [Background daemon setup](background-daemon.md) for recovery and login boundaries.
- **Update checks**: Run `hansonhub update --check` to compare your local version against npm and GitHub Releases and print exact upgrade commands.

### Optional remote relay, CLI login, and universal MCP OAuth

To connect a remote MCP client (such as Hosted Executor, Claude, Cursor, or Codex) to your local browser:

1. Run `hansonhub login` (with optional `--node-id`, `--console-url`, `--no-open`, or `--timeout-ms`). This starts a temporary loopback callback server with a single-use `state` nonce, opens the Control Portal (`https://hansonhub.dev/console?cli_port=...` via standalone `/signin`), pairs your node once you sign in, saves non-secret node/relay/Supabase settings to `config.json`, and stores a 30-day revocable node secret (`relaySecret`) in your OS keychain for relay and cloud sync instead of an operator session. For headless or manual operator-token setup without a browser, `hansonhub pair` and `cloudAccessToken` remain supported.
2. Start the daemon with `hansonhub start` or `hansonhub up`. The daemon opens an outbound WebSocket to `/nodes/:nodeId/connect` with `X-HansonHub-Relay-Secret` and runs the optional background `CloudSyncCoordinator` to sync sanitized node status and blocked companion origins, reconcile remote write approvals and global pause state, and pull remote origin grants (`source='cloud'`) created in the Control Portal.
3. Add the universal MCP OAuth 2.1 endpoint `https://relay.hansonhub.dev/mcp` to your OAuth-capable MCP client. Complete sign-in and pick your node in the fragment-free consent view (`https://hansonhub.dev/oauth`). Newly authorized OAuth clients start with default-deny local access on your node until you grant exact origins locally or remotely from the Control Portal, and you can revoke any OAuth client in 1 click.
4. Check tunnel health, sync status, and your remote MCP URL with `hansonhub relay status`, `hansonhub cloud status --check`, and `hansonhub status`.

You can also override relay or Supabase values via `HANSONHUB_*` environment variables in [.env.example](../.env.example).

## Who sees your data

- **SSRF and read-only boundaries**: Non-web schemes (`file://`, `chrome://`) and loopback or private/link-local LAN origins are hard-blocked (`SSRF_BLOCKED`) by default (exact blocked ranges in [architecture](../docs/architecture.md#runtime-boundaries); `HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1` is reserved for local dev and tests). Read-only access blocks MCP clicks, typing, and form submits, not browser-initiated network requests to allowed origins, so grant read access only to sites and companion origins you trust.
- **Local storage and single-user workstation scope**: Cookies and site storage stay in the local profile under `HANSONHUB_HOME` (default `%LOCALAPPDATA%\HansOnHub` on Windows, `~/Library/Application Support/HansOnHub` on macOS, `~/.local/share/hansonhub` on Linux), and metadata lives in `hansonhub.db`. Detached Chromium opens an unauthenticated loopback debugging port so HansOnHub can reattach after daemon restarts, and other local processes or OS users on the same machine can reach that port. Use HansOnHub only on a single-user workstation.
- **Assistant visibility**: Your MCP client receives only bounded page text, an optional accessibility snapshot, a viewport screenshot, or a local staging receipt from granted origins.
- **Inspection and reset**: Use **Data & Privacy** in the Guest Console (or inside the Control Portal for cloud control-plane data) to inspect, export as JSON, or delete stored data. See [data and permissions](../docs/architecture.md#data-and-permissions).

## Additional guides

- [Extensible local vault bridge (CLI, Direct API, custom CLI, MCP)](../docs/vault-bridge.md)
- [Hybrid Always-On VPS + Tailscale Exit Node](hybrid-vps-tailscale.md)
- [Remote client setup: Cursor, Claude Code, T3 Code, and Executor](remote-client-setup.md)
- [T3 Code local setup](t3-code-setup.md)

## Share a workflow

Describe the site task you want your assistant to check and where manual steps slow you down. Use a fictional example and keep account details out of your report: [Open a GitHub issue](https://github.com/kxnghans/HansOnHub/issues/new).

[Back to HansOnHub](../README.md)
