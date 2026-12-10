# HansOnHub architecture

HansOnHub runs the `hansonhub` CLI, local Guest Console, and detached Chromium on the operator's host. An opt-in zero-retention Cloudflare Workers relay (`relay/`) tunnels remote Streamable HTTP MCP traffic to paired local nodes using per-node authentication and tier-aware fair-use quotas, and an optional Supabase control plane (`supabase/`) stores sanitized node metadata, policies, approvals, and append-only audit events behind forced RLS. Deployments run on Cloudflare Pages (`hansonhub.pages.dev`, including the Hosted Beta Console), Cloudflare Workers (`hansonhub-relay.hansoncreation.workers.dev`), Supabase (`hansonhub-qa`, `hansonhub-prod`), and Executor (`tools.hansonhub`). Remaining rollout and verification gates live in the [delivery checklist](checklist.md).

## Why own the runtime

HansOnHub never extracts or teleports cookies out of a user's browser. Universal cookie teleportation hits four hard walls:

1. **Safari sandbox**: Apple blocks reading or injecting `HttpOnly` auth cookies and does not expose CDP.
2. **Hardware-bound cookies (DBSC)**: Modern Chromium builds and major sites bind session cookies to the device TPM or Secure Enclave.
3. **Engine and IP fingerprinting**: Moving a session from one browser engine and home IP to a cloud Linux Chromium datacenter IP triggers immediate logouts or security locks.
4. **2FA-bypass liability**: Extracted live session cookies bypass 2FA entirely if leaked.

Instead, Chromium keeps its own encrypted profile directory on disk while HansOnHub routes lightweight JSON MCP commands (kilobytes of DOM or accessibility text, with zero Remote Desktop video streaming) into the running browser.

**Stack choice (TypeScript + Bun for v1)**: Chromium itself consumes 500 MB to 1.2 GB of RAM, so shaving 30 MB off the daemon in Rust or Go is premature optimization. TypeScript + Bun gives native `playwright-core`, raw CDP `Fetch.requestPaused` interception, and one language across the daemon, MCP server, Cloudflare Workers relay, and web UI. Go (`tsnet`) or a small Rust security sidecar remains an optional Phase 4 revisit only if enterprise scale demands it.

## Local runtime

```mermaid
flowchart LR
    Operator(["Operator<br/>Browser & Terminal"]) --> CLI(["hansonhub CLI<br/>src/cli/index.ts"])
    Operator --> Dashboard(["Guest Console<br/>src/dashboard/"])
    CLI --> ConfigStore[("config.json & OS Keychain<br/>src/core/config-store.ts")]
    CLI --> Loopback{{"Loopback & CSRF Gate<br/>src/server/http.ts"}}
    Dashboard --> Loopback
    HttpClient(["HTTP MCP Client"]) --> Loopback
    Loopback --> McpHttp{{"Bearer Auth Gate<br/>src/server/mcp-http.ts"}}
    StdioClient(["Stdio MCP Client"]) --> McpStdio{{"Active Client Gate<br/>src/server/mcp-stdio.ts"}}
    McpHttp --> Tools(["MCP Tools (6)<br/>src/server/mcp-tools.ts"])
    McpStdio --> Tools
    Loopback --> AdminAPI(["Admin REST API<br/>src/server/admin-api.ts"])
    AdminAPI --> Store[("SQLite Store<br/>hansonhub.db")]
    Tools --> Policy{{"Default-Deny Policy<br/>src/core/policy.ts"}}
    Policy --> Store
    Tools --> Runtime[["Browser Runtime & Pacer<br/>src/browser/runtime.ts"]]
    Runtime --> Interceptor{{"CDP Network & Opener Guard<br/>src/browser/interceptor.ts"}}
    Interceptor --> Chromium(["Detached Chromium<br/>src/browser/launcher.ts"])
    Chromium --> Profile[("Browser Profile<br/>HANSONHUB_HOME/profiles")]
    Chromium --> Site["Approved Website"]
    Operator --> Chromium
```

### Runtime boundaries

- **Contracts (`src/contracts/`)**: Validate external inputs with Zod, normalize HTTP/HTTPS and WebSocket origins, validate opt-in relay config and framed WebSocket messages ([relay.ts](../src/contracts/relay.ts)), guard file paths against traversal, and generate runtime-aware MCP onboarding snippets ([onboarding.ts](../src/contracts/onboarding.ts)) via `resolveCliInvocation()` (`source_checkout`, `compiled_binary`, `installed_cli`) with inline token and client-ID guidance.
- **Core (`src/core/`)**: `bun:sqlite` WAL store (`hansonhub.db`) holds profiles, SHA-256 client token hashes, origin grants, single-use approvals, minimal audit rows, and local telemetry settings (default `false`). Default-deny policy checks every tool call and network request; redaction strips secrets and query strings from errors and diagnostics. [config-store.ts](../src/core/config-store.ts) persists non-secret settings in `HANSONHUB_HOME/config.json` and stores `relaySecret` and `cloudAccessToken` in the OS keychain (`macos_keychain`, `windows_dpapi`, `linux_secret_tool`, or `file_0600_fallback`), merging values into runtime env via `mergeConfigIntoEnv()` with zero keychain prompts in Guest Mode.
- **MCP surface ([mcp-tools.ts](../src/server/mcp-tools.ts))**: Uses stable `@modelcontextprotocol/sdk` to expose 6 lean tools (`list_profiles`, `session_status`, `navigate`, `read_page`, `screenshot`, `interact`), re-checking active client state and origin grants on every call.
- **Browser ([interceptor.ts](../src/browser/interceptor.ts), [pacing.ts](../src/browser/pacing.ts), [page-ops.ts](../src/browser/page-ops.ts), [tab-manager.ts](../src/browser/tab-manager.ts))**: Launches detached Chromium with a per-profile `--user-data-dir` and loopback `--remote-debugging-port` so daemon restarts reattach via `playwright-core` `connectOverCDP` without dropping sign-in cookies. Each `(profileId, clientId)` runs in an isolated, serialized tab.
  - **CDP opener tracking**: Browser-level CDP target discovery (`browser.newBrowserCDPSession()` -> `Target.setDiscoverTargets` with `Target.getTargets()` fallback and graceful mock fallback) tracks owned agent tab and popup `targetId`/`mainFrameId`, traces DOM and CDP `openerId`/`openerFrameId` chains plus `Referer` fallback, and promotes genuinely user-initiated manual tabs to `operatorPages` so operator tabs stay open while agent popups (including `rel="noopener"` and `rel="noopener noreferrer"`) remain blocked fail-closed.
  - **Interaction pacing (`InteractionPacer`)**: Per-`(profileId, origin)` serialized write limiter (`350ms` default via `HANSONHUB_PACE_MS` or `config.json` `paceMinIntervalMs`, `0` disables) applied only before allowed or validly approved `interact()` writes. Denied and `APPROVAL_REQUIRED` paths skip pacing without consuming single-use approvals, and pacer state clears on `stopProfileBrowser` and profile disconnect.
  - **Network and DOM isolation**: Guards enforce exact canonical origins across direct loads, redirects, iframes, popups, and WebSockets; block `Worker`, `SharedWorker`, and `ServiceWorker` registration; cancel agent downloads without affecting operator tabs; authorize interactions against the target element's frame; record bounded blocked companion origins (`BlockedOriginTracker`) with rate-limited canonical audits; settle HTTP 200 SPA shells after navigation so client-side login redirects report `needs_reauth`; and close agent pages and popups before dropping guards on release.
- **Server and local Guest Console (`src/server/`, `src/dashboard/`)**: `Bun.serve` binds to `127.0.0.1` and validates `Host`, exact `Origin`, and `Sec-Fetch-Site`. `/api/status` exposes live daemon `rssBytes`. Profile deletion and Guest Reset serialize against concurrent profile launches (`ProfileLifecycleGate`) and remove disk directories before deleting SQLite records so locked directories fail cleanly and remain retryable. Direct local `GET /mcp` SSE streams flush headers immediately. The local Guest Console intentionally stays zero-dependency vanilla HTML, CSS, and JS so it runs offline under strict CSP, embeds directly into `dist/hansonhub.exe` via Bun text imports, uses a per-daemon `HttpOnly; SameSite=Strict` session cookie, preserves keyboard focus across approval refresh polling, shows an Overview relay status row, and exposes 1-click read-only grants for blocked companion origins via `/api/blocked-origins`.
- **CLI (`src/cli/`, `src/bootstrap.ts`)**: Provides `hansonhub init --auto` (daemon/profile/client setup, optional origin grant, Claude Code/Cursor/Codex config detection and writing), `hansonhub up`, `start`, `status` (including formatted RSS memory), `stop`, `doctor --fix` (OS-specific browser install commands, stale lock cleanup, MCP client JSON repair, keychain and `op`/`bw` checks, cloud and relay checks), `config list|get|set|unset`, `pair`, `service install|uninstall|status [--dry-run]` (macOS `LaunchAgent` Aqua GUI session, Linux `systemd --user` with 250 MB memory limit, Windows Task Scheduler), `update [--check]`, `blocked`, `cloud status`, and `relay status`.
- **Public site and Hosted Beta Console ([site/index.html](../site/index.html), [site/app.js](../site/app.js))**: Zero-dependency static HTML, CSS, and vanilla JS without `innerHTML`, deployed to Cloudflare Pages (`https://hansonhub.pages.dev`) under strict CSP ([site/_headers](../site/_headers)). `<main>` includes pre-rendered static HTML fallback (readable without JavaScript), the copyable "Let Your Agent Set It Up" prompt, Security documentation for relay zero-retention and companion-origin grants, pricing and fair-use relay quotas, and an interactive Hosted Beta Console (`#console`) wired to Supabase Auth and RLS.

## Remote relay and Supabase control plane

```mermaid
flowchart LR
    RemoteClient(["Remote MCP Client<br/>Hosted Executor"]) --> RelayWorker(["Cloudflare Worker<br/>relay/src/index.ts"])
    RelayWorker --> VerifyRPC[["verify_node_relay_token<br/>60s Positive Cache"]]
    VerifyRPC --> DB[("Supabase Postgres<br/>0001 + 0002 Schema")]
    RelayWorker --> RelayDO[["NodeRelayDO Bridge & Quotas<br/>relay/src/node-relay-do.ts"]]
    RelayDO --> RelayClient[["NodeRelayClient<br/>src/cloud/relay-client.ts"]]
    RelayClient --> Daemon(["Local Daemon<br/>src/server/daemon.ts"])
    CLI(["hansonhub pair<br/>src/cli/pair.ts"]) --> PairRPC[["issue_node_pairing_token<br/>Supabase RPC"]]
    PairRPC --> DB
    Daemon --> Coordinator[["CloudSyncCoordinator<br/>src/cloud/coordinator.ts"]]
    Coordinator --> Sanitizer{{"Outbound Allowlist<br/>src/cloud/sanitizer.ts"}}
    Sanitizer --> RLS{{"Supabase Auth &<br/>Forced RLS (TO authenticated)"}}
    RLS --> DB
    DB --> PrivacyRPC[["Export & SECURITY DEFINER<br/>Purge RPCs"]]
    Operator(["Operator"]) --> WebUI(["Hosted Beta Console<br/>site/#console"])
    WebUI --> RLS
```

Both the relay and Supabase control-plane settings are opt-in via `hansonhub config` / `hansonhub pair` or [.env.example](../.env.example). Guest mode sends zero outbound requests and triggers zero keychain prompts.

- **Multi-tenant zero-retention relay ([relay/src/index.ts](../relay/src/index.ts), [relay/src/node-relay-do.ts](../relay/src/node-relay-do.ts), [relay/src/protocol.ts](../relay/src/protocol.ts), [relay-client.ts](../src/cloud/relay-client.ts))**: Live at `https://hansonhub-relay.hansoncreation.workers.dev`. When `HANSONHUB_RELAY_URL`, `HANSONHUB_RELAY_NODE_ID` (or `HANSONHUB_CLOUD_NODE_ID`), and `HANSONHUB_RELAY_SECRET` (from OS keychain or env) are configured, `DaemonServer` opens an outbound WebSocket to `/nodes/:nodeId/connect` with `X-HansonHub-Relay-Secret` and monitors heartbeat pongs so stalled tunnels reconnect automatically.
  - **Per-node auth**: The Worker hashes the presented `X-HansonHub-Relay-Secret` with SHA-256 and verifies it against Supabase `verify_node_relay_token` (using a bounded 60s TTL, 500-entry isolate cache for positive matches only, failing closed on errors), with optional single-secret `RELAY_AUTH_SECRET` fallback for local or self-hosted deployments.
  - **Tier-aware fair-use quotas**: `NodeRelayDO` enforces in-memory per-node quotas passed from the verified tier: Free Beta Relay (`free`) allows 60 req/min, 4 concurrent in-flight forwards, and 8 MiB max payload; `pro`, `cloud`, and `team` allow 240 req/min, 8 concurrent in-flight forwards, and 16 MiB max payload.
  - **Zero-retention framing**: Remote MCP callers send buffered Streamable HTTP `POST` and `DELETE` requests to `https://<relay>/nodes/:nodeId/mcp` with a client Bearer token; standalone `GET` requests return a prompt `405` (`Allow: POST, DELETE`) at the Worker edge while direct local `GET /mcp` SSE remains available. Excess concurrency returns `429 RELAY_BUSY` (`Retry-After: 1`) and stalled uploads return `408 REQUEST_TIMEOUT` before forwarding allowlisted headers across the socket with `Cache-Control: no-store`. The relay writes zero cookies, tokens, or payloads to Durable Object storage, KV, D1, or logs; the local daemon remains the sole enforcement point for bearer auth, origin grants, tab isolation, and write approvals.
- **Supabase control plane ([0001_control_plane.sql](../supabase/migrations/0001_control_plane.sql), [0002_beta_hardening_and_pairing.sql](../supabase/migrations/0002_beta_hardening_and_pairing.sql))**:
  - `0001_control_plane.sql` provisions the 6 forced-RLS tables (`operator_accounts`, `nodes`, `node_profiles`, `node_policies`, `approval_requests`, `audit_events`) with cross-table ownership checks and `nodes.pairing_token_hash` excluded from `authenticated` `SELECT`.
  - `0002_beta_hardening_and_pairing.sql` revokes `ALTER DEFAULT PRIVILEGES` for future objects in `public`, re-scopes every RLS policy strictly `TO authenticated`, drops the dead `audit_events_update_own` policy, revokes direct `DELETE` on `audit_events` from `authenticated` so audit rows remain append-only over PostgREST while `purge_operator_control_data()` runs as `SECURITY DEFINER` strictly scoped to `auth.uid()`, extends `nodes` with `pairing_token_expires_at`, `pairing_token_rotated_at`, and `relay_tier`, and adds `issue_node_pairing_token`, `rotate_node_pairing_token`, `verify_node_relay_token` (constant-time SHA-256 comparison executable strictly by `service_role`), `check_control_plane_health`, and updated `export_operator_privacy_data`.
- **Daemon cloud sync (`CloudSyncCoordinator` in [coordinator.ts](../src/cloud/coordinator.ts), [sync.ts](../src/cloud/sync.ts), [sanitizer.ts](../src/cloud/sanitizer.ts))**: Opt-in background coordinator wired into `DaemonServer` (30s default interval; strictly inert with zero timers and zero network calls unless Supabase URL, anon key, paired `nodeId`, and `HANSONHUB_ACCESS_TOKEN` are all configured). Pushes allowlist-sanitized node, profile, policy, approval, and audit snapshots and reconciles remote cloud approval decisions into local SQLite, stopping cleanly on `daemon.stop()`. Accepts publishable or legacy `anon` keys, rejects secret/`service_role` keys and HTTP redirects, and strips sensitive fields before egress. Hosted browser custody remains deferred; see [hosted profile custody](review.md#hosted-profile-custody).

## Data and permissions

| Boundary | Data and access |
| --- | --- |
| Browser host (`HANSONHUB_HOME`) | Chromium keeps cookies and site storage in `profiles/<id>/`. Local SQLite (`hansonhub.db`) holds profile metadata, SHA-256 token hashes, origin grants, single-use approvals, settings, and minimal audit rows. `config.json` stores non-secret CLI/cloud config; OS keychain holds `relaySecret` and `cloudAccessToken`. Profile deletion and Guest Reset remove disk directories before deleting SQLite records. |
| Agent client (`/mcp` and stdio) | HTTP uses a bearer token (`hsn_...`); stdio uses an active client ID. Every call to the 6 tools in [mcp-tools.ts](../src/server/mcp-tools.ts) re-checks access. Page text carries an untrusted-content notice, and agents have no raw CDP or admin access. |
| Opt-in Cloudflare Workers relay (`relay/`) | Transient in-memory WebSocket bridge for buffered Streamable HTTP MCP traffic (`POST`, `DELETE`) with `Cache-Control: no-store`, per-node SHA-256 token verification, and tier-aware fair-use quotas. Writes zero cookies, tokens, or payloads to Durable Object storage, KV, D1, or logs; all bearer auth and policy checks run on the local daemon. |
| Audit and diagnostics | Stores timestamps, IDs, action names, canonical origins (`scheme`, `host`, `port`), decisions, and reason codes. Excludes full URLs, query strings, cookies, tokens, passwords, and page bodies. |
| Optional Supabase control plane | Stores account and node metadata (including `relay_tier` and hashed pairing token digests), canonical origin grants, bounded redacted approvals, and append-only minimal audit rows only. Cookies, session tokens, vault credentials, full URLs, page payloads, screenshots, and private form inputs stay outside the sync boundary. Privacy exports exclude `pairing_token_hash`. |
