# HansOnHub user guide

This guide covers setting up your local device, connecting AI clients, configuring policies and password vaults, and keeping sessions private. For a quick overview, see the [README](../README.md).

Commands below use `hansonhub ...` (installed via `npm install -g @hansonhub/cli@beta`). You can also prefix commands with `npx @hansonhub/cli@beta ...`, run `bun run cli -- ...` from a source checkout, or run `.\dist\hansonhub.exe ...` from a compiled Windows binary (`bun run build:exe`).

## Local setup (Guest Mode)

Guest mode runs locally on your device with no HansOnHub account, zero outbound network calls, and zero OS keychain prompts:

1. Run `hansonhub init --auto` (or `hansonhub up`) to start the daemon at `127.0.0.1:4321`, create the `default` browser profile and an MCP client, and print the local Control Portal link (`http://127.0.0.1:4321/?token=...`, which sets a local `HttpOnly` session cookie).
2. Launch your dedicated Chromium profile and sign in to your sites directly, or attach an existing Chrome profile with `hansonhub profile attach <id> --name "Work" --cdp http://127.0.0.1:9222` (or `--user-data-dir <path>`).
3. Review permissions in the local Control Portal (`http://127.0.0.1:4321`) or run `hansonhub allow <client> <profile> <origin>` for explicit origin overrides.
4. Use the Claude Code, Cursor, or Codex config detected by `init --auto`, or paste the printed Streamable HTTP or stdio snippet into any MCP client. Install the bundled [agent skill](../skills/hansonhub/SKILL.md) with `npx skills add kxnghans/HansOnHub` so agents understand HansOnHub's tools, vault flow, and approval handoffs.

Run `hansonhub doctor --fix` any time to verify Chromium discovery, clear stale profile locks, check relay and cloud sync health, inspect OS keychain and vault CLI availability, and repair broken MCP client JSON entries without touching unrelated servers.

## Client IDs, bearer tokens, and rotation

- On first run, `hansonhub up` or `hansonhub init --auto` prints the default client ID and a one-time `hsn_` bearer token.
- HansOnHub stores only a SHA-256 hash of each bearer token in `hansonhub.db`. Later runs print `<YOUR_HANSONHUB_TOKEN>` with recovery commands instead of repeating the secret.
- Run `hansonhub token create <name>` (or use the Control Portal) to mint a new client and token.
- Run `hansonhub token rotate <client-id>` to replace a lost or expiring token without losing existing policies or audit history.
- Run `hansonhub token list` to inspect existing client IDs for stdio (`hansonhub mcp --client <client-id>`).

## Policies, profiles, vaults, and staging

HansOnHub evaluates controls cleanly downward through one inheritance model: `Global > Device > Profile > Site / Client`.

- **Default policy and Strict Mode:** By default, blocklist mode starts with `Read` and `Write` on while `Files` and `Submit & delete` stay off, and third-party page assets load automatically. Turn on **Strict Mode** in the Control Portal any time to enforce per-origin allowlisting (with 1-click companion origin review when an SPA fetches from a separate API host). Password/2FA changes and account deletions stay hard-blocked, and agents can never upgrade `Ask` to `Auto` or bypass `Block`.
- **Global pause:** Run `hansonhub pause` (`hansonhub pause --resume` to resume) or toggle **Pause All Devices** in the Control Portal to stop all MCP traffic immediately (`NODES_PAUSED`).
- **Session recovery, vaults, and Remote Takeover:** Stopping the daemon keeps detached Chromium sessions alive while closing agent tabs. Turn on `autoLaunch` so remote `navigate` calls wake a stopped browser profile automatically. When a session expires (`needs_reauth` or `SSO_REDIRECT_NEEDS_REAUTH`), HansOnHub can authenticate locally through a bound password vault (1Password, Bitwarden, Infisical, KeePassXC, or a custom local CLI/MCP bridge) using blind injection so passwords never enter model context. When 2FA, a passkey, or a CAPTCHA requires a human, HansOnHub escalates to **Remote Takeover** so you can finish sign-in live in the Control Portal.
- **Unmanaged profiles and cookie clearing:** `hansonhub profile attach <id> --name <name> --cdp <url>` (or `--user-data-dir <path>`) registers an unmanaged profile whose directory is never deleted on reset. Run `hansonhub profile clear-cookies <id> --origin <origin>` to wipe one origin's storage via CDP without affecting other signed-in sites.
- **Isolated tabs and gentle pacing:** Each client runs in its own isolated tab, while tabs you open manually stay untouched. Allowed write actions on the same `(profileId, origin)` are paced at `350ms` by default (`HANSONHUB_PACE_MS` or `hansonhub config set paceMinIntervalMs <ms>`; set `0` to disable).
- **Sandboxed local file staging:** Off by default per profile. When enabled (`stagingEnabled`), `upload_file`, `capture_download`, and `read_staged_file` stay strictly inside `HANSONHUB_HOME/staging/` with path-traversal and symlink guards so large files never cross the relay.

## Configuration, BYO tunnels, and background service

- **Local config and OS keychain:** Use `hansonhub config list|get|set|unset` to manage non-secret settings in `HANSONHUB_HOME/config.json`. Secrets (such as the 30-day revocable pairing token) live in your OS keychain (macOS Keychain, Windows DPAPI, Linux `secret-tool`, or a `0600` fallback file).
- **BYO tunnels (zero hosted relay):** Run `hansonhub up --tunnel tailscale`, `--tunnel cloudflared`, `--tunnel ngrok`, or `--public-url https://<host>` to allowlist the tunnel hostname automatically while keeping the daemon bound to `127.0.0.1`.
- **Approval alert webhook:** Run `hansonhub config set approvalWebhookUrl <https-url>` to receive a secret-free JSON POST whenever an agent waits on approval (3-second timeout, no cookies, tokens, or page bodies).
- **Background service:** Preview your OS service definition with `hansonhub service install --dry-run`, then install with `hansonhub service install`. See [Background daemon setup](background-daemon.md) for OS-specific login and recovery details.
- **Updates:** Run `hansonhub update --check` to compare your installed CLI version against npm and GitHub Releases.

## Remote access via HansOn Relay (OAuth 2.1)

To connect remote MCP clients (Claude Code, T3 Code, Cursor, Codex, Executor, or a cloud agent) to your local browser sessions:

1. Run `hansonhub login` on the device running Chromium. This starts RFC 8628 device pairing in the [Control Portal](https://hansonhub.dev/portal/pair) (or loopback callback), saves non-secret settings to `config.json`, and stores a 30-day revocable node token in your OS keychain (auto-rotated when fewer than 7 days remain). For headless setups, `hansonhub pair` also works.
2. Start the daemon with `hansonhub up`. It opens an outbound WebSocket to `relay.hansonhub.dev` and syncs sanitized device status, policies, and approvals with the Control Portal.
3. Add `https://relay.hansonhub.dev/mcp` to any OAuth 2.1 MCP client, sign in on `https://hansonhub.dev/portal/oauth`, and pick your device. You can revoke any client in one click from **Account & Devices**.
4. Check status any time with `hansonhub relay status`, `hansonhub cloud status --check`, and `hansonhub status`.

You can also set relay or environment overrides through `HANSONHUB_*` variables in [.env.example](../.env.example).

## Who sees your data

- **SSRF and read-only boundaries:** Non-web schemes (`file://`, `chrome://`) and loopback or private LAN origins are hard-blocked (`SSRF_BLOCKED`) by default (exact blocked ranges in [architecture](../docs/architecture.md#runtime-boundaries)). Read-only policies block MCP clicks, typing, and form submits, so grant access only to origins you trust.
- **Local storage and single-user scope:** Cookies and site storage stay under `HANSONHUB_HOME` (`%LOCALAPPDATA%\HansOnHub` on Windows, `~/Library/Application Support/HansOnHub` on macOS, `~/.local/share/hansonhub` on Linux), and metadata lives in `hansonhub.db`. Detached Chromium exposes a loopback debugging port so the daemon can reattach after restarts, so run HansOnHub on a single-user device.
- **Client visibility:** Connected MCP clients receive only bounded page text, accessibility snapshots, viewport screenshots, or local staging receipts from allowed origins. They never receive raw cookies or vault passwords.
- **Inspect, export, or delete:** Open **Data & Privacy** in the local or hosted Control Portal to inspect stored metadata, export JSON or CSV, toggle telemetry, or wipe cloud control-plane data.

## Additional guides

- [Connect a remote AI client](remote-client-setup.md)
- [T3 Code setup](t3-code-setup.md)
- [Background daemon setup](background-daemon.md)
- [Hybrid VPS + Tailscale Exit Node](hybrid-vps-tailscale.md)
- [Extensible local vault bridge](../docs/vault-bridge.md)

## Share feedback or a workflow

If a site or client workflow slows you down, open an issue with a fictional example and keep account details out of your report: [Open a GitHub issue](https://github.com/kxnghans/HansOnHub/issues/new).

[Back to HansOnHub](../README.md)
