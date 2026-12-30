# HansOnHub user guide

This guide covers setting up your local device, connecting AI clients, configuring policies and password vaults, and keeping sessions private. For a quick overview, see the [README](../README.md).

Commands below use `hansonhub ...` (installed via `npm install -g @hansonhub/cli`). You can also prefix commands with `npx @hansonhub/cli ...` (`@hansonhub/cli@beta` for Beta), run `bun run cli -- ...` from source, or run `.\dist\hansonhub.exe ...` from a compiled Windows binary (`bun run build:exe`).

## Local setup (Guest Mode)

Follow the [three-step quick start](../README.md#quick-start) on the device that runs Chromium. Guest Mode uses no HansOnHub account, hosted Relay, or control-plane sync. Installation, site visits, and operator-enabled services can use the network.

- Use the detected Claude Code, Cursor, or Codex entry, or paste the printed HTTP or stdio snippet into a compatible local client.
- Open the CLI-reported Control Portal URL (or click **Continue as guest** on the hosted Portal sign-in screen to point directly at `http://127.0.0.1:4321` or your Tailscale/tunnel console URL) to review devices, profiles, vaults, site policies, and client access without a cloud account. The first-run URL carries a token that establishes a local `HttpOnly` session cookie. Treat it as private.
- Track additional off-the-grid computers (Tailscale, custom tunnel, or local loopback peers) persistently from **Account & Devices → Devices → + Add device** or via `hansonhub peer add "Office PC" --url https://office-pc.tailnet.ts.net --token-stdin` (pipe the peer's admin token over stdin so it stays out of shell history and process lists, storing it in your OS keychain to show live vaults, profile counts, and client counts alongside this machine; offline peers stay listed with their last-seen metadata). Name this device with `hansonhub config set nodeName "Mac Studio"`.
- A public first read needs no site login. For signed-in browsing, launch the dedicated Chromium profile and sign in yourself, or configure a supported vault as described below.
- Install the [agent skill](../skills/hansonhub/SKILL.md) with `npx skills add kxnghans/HansOnHub` to teach agents discovery, sign-in, and approval handoffs.

Run `hansonhub doctor --fix` to verify Chromium discovery, clear stale locks, check configured relay and cloud sync, inspect keychain and vault CLI availability, and repair HansOnHub MCP config entries.

### CLI reference

Use `hansonhub up` for startup with printed client snippets, and `hansonhub status` to check the daemon. The default port is `4321`; override it with `--port <n>` or `HANSONHUB_PORT=<n>` and use the reported endpoint. To build from source, use Bun 1.2 or later, run `bun install`, then `bun run cli -- init --auto`. On Windows, `bun run build:exe` also produces `dist/hansonhub.exe`.

## Client IDs, bearer tokens, and rotation

- On first run, `hansonhub up` or `hansonhub init --auto` prints the default client ID and a one-time `hsn_` bearer token.
- HansOnHub stores only a SHA-256 hash of each bearer token in `hansonhub.db`. Later runs print `<YOUR_HANSONHUB_TOKEN>` with recovery commands instead of repeating the secret.
- Run `hansonhub token create <name>` (or use the Control Portal) to mint a new client and token.
- Run `hansonhub token rotate <client-id>` to replace a lost or expiring token without losing existing policies or audit history.
- Run `hansonhub token list` to inspect existing client IDs for stdio (`hansonhub mcp --client <client-id>`).

## Policies, profiles, vaults, and staging

The node resolves Global → Device → Profile → Site / Client controls. Review the effective setting and its source in the Control Portal. Unset values inherit. When Site and Client settings conflict on a security or capability control, the stricter setting wins. A protected profile is closed to agents. Site actions use **Allow**, **Ask**, or **Block**.

| Action | Default or boundary | Operator control |
| --- | --- | --- |
| Read and write | Read and Write start on by default. Internal browser pages, password/2FA changes, and account deletions are always blocked. | Turn on Strict Mode for per-origin allowlisting. Review companion origins if an app needs a separate API host. Use `hansonhub allow <client> <profile> <origin>` for an explicit grant. |
| Submit & delete and files | Both start off. Once **Files** is turned on, local transfers up to **5 GiB** run automatically while larger transfers request Portal approval. | Review each action separately. `upload_file`, `capture_download`, and `read_staged_file` stay under `HANSONHUB_HOME/staging/` with traversal and symlink guards. Large files stay on the node. |
| Sign-in and payments | Sign in directly in Chromium, or use a bound local vault under **Secrets & sign-in** (default **Ask**). Blind card fills follow **Payments** (default **Ask**) and never click Pay. | [Configure and bind a vault](../docs/vault-bridge.md). For 2FA, CAPTCHAs, or passkeys, use Takeover in the Control Portal and recheck the active account after handback. |
| Browser lifecycle | **Run in background** defaults to **Auto** (headless for routine work, visible only when needed). Clients use isolated tabs; service/signal restarts (`SIGTERM`) preserve open agent tabs for seamless reattach while explicit `hansonhub stop` closes agent tabs and keeps detached Chromium open. | Set **Auto-launch browser** (`Block` / `Ask` / `Allow`) if permitted navigation should wake a stopped profile. Use `hansonhub profile attach <id> --name <name> --cdp <url>` (or `--user-data-dir <path>`) for unmanaged profiles, which reset preserves. Use `hansonhub profile clear-cookies <id> --origin <origin>` for per-site cleanup. |
| Actions and pause | Writes are paced at 350 ms per profile and origin. | Set `HANSONHUB_PACE_MS` or `hansonhub config set paceMinIntervalMs <ms>` (0 disables pacing). Use `hansonhub pause` and `hansonhub pause --resume` locally, or **Pause all devices** for paired fleet access. A paused node returns `NODES_PAUSED`. |

## Configuration, BYO tunnels, and background service

- **Local config and OS keychain:** Use `hansonhub config list|get|set|unset` to manage non-secret settings (including `nodeName`, `allowedHosts`, and `paceMinIntervalMs`) in `HANSONHUB_HOME/config.json`, and `hansonhub peer list|add|remove` to manage off-the-grid Tailscale, tunnel, or LAN peer devices. Secrets (such as the 30-day revocable pairing token or optional peer admin tokens) live in your OS keychain (macOS Keychain, Windows DPAPI, Linux `secret-tool`, or a `0600` fallback file).
- **Custom tunnels:** Run `hansonhub up --tunnel tailscale`, `--tunnel cloudflared`, `--tunnel ngrok`, or `--public-url https://<host>` to allowlist the tunnel hostname automatically while keeping the daemon bound to `127.0.0.1`. Limit ingress to intended clients with a private network or authenticated gateway and retain Hub bearer authentication.
- **Approval alert webhook:** Run `hansonhub config set approvalWebhookUrl <https-url>` to receive a secret-free JSON POST whenever an agent waits on approval (3-second timeout, no cookies, tokens, or page bodies).
- **Background service:** Preview your OS service definition with `hansonhub service install --dry-run`, then install with `hansonhub service install`. See [Background daemon setup](background-daemon.md) for OS-specific login and recovery details.
- **Updates:** Run `hansonhub update --check` to compare versions. The idle update setting sends notifications only. Use the explicit `hansonhub update` command for a supported signed install, or follow the [service reinstall guidance](background-daemon.md) for staged npm services.

## Remote access via HansOn Relay (OAuth 2.1)

Use the [remote client guide](remote-client-setup.md) for device pairing, client consent, verification, and revocation. Inspect the connection with `hansonhub relay status`, `hansonhub cloud status --check`, and `hansonhub status`. Environment overrides are listed in [.env.example](../.env.example).

## Who sees your data

Relay forwards permitted traffic without storing browser payloads. Paired control-plane sync persists limited account, device, policy, usage, billing, and approval metadata. Local audit history stays on the node. AI clients and their providers may retain permitted results under their own policies. See [data and permissions](../docs/architecture.md#data-and-permissions).

- **SSRF and read-only boundaries:** Non-web schemes (`file://`, `chrome://`) and loopback or private LAN origins are hard-blocked (`SSRF_BLOCKED`) by default (exact blocked ranges in [architecture](../docs/architecture.md#runtime-boundaries)). Read-only policies block MCP clicks, typing, and form submits, so grant access only to origins you trust.
- **Local storage and single-user scope:** Cookies and site storage stay under `HANSONHUB_HOME` (`%LOCALAPPDATA%\HansOnHub` on Windows, `~/Library/Application Support/HansOnHub` on macOS, `~/.local/share/hansonhub` on Linux), and metadata lives in `hansonhub.db`. Detached Chromium exposes a loopback debugging port so the daemon can reattach after restarts, so run HansOnHub on a single-user device.
- **Client visibility:** Connected MCP clients receive only bounded page text, accessibility snapshots, viewport screenshots, or local staging receipts from allowed origins. They never receive raw cookies or vault passwords.
- **Inspect, export, or delete:** Open **Data & Privacy** in the local or hosted Control Portal to inspect stored metadata, export JSON or CSV, toggle telemetry, or wipe cloud control-plane data.

## Additional guides

- [Connect a remote AI client](remote-client-setup.md)
- [Background daemon setup](background-daemon.md)
- [Hybrid VPS + Tailscale Exit Node](hybrid-vps-tailscale.md)
- [Extensible local vault bridge](../docs/vault-bridge.md)

## Share feedback or a workflow

If a site or client workflow slows you down, open an issue with a fictional example and keep account details out of your report: [Open a GitHub issue](https://github.com/kxnghans/HansOnHub/issues/new).

[Back to HansOnHub](../README.md)
