# HansOnHub architecture

HansOnHub runs the `hansonhub` CLI (`@hansonhub/cli`), local Guest Console, and detached Chromium on the operator's host. An opt-in zero-retention Cloudflare Workers relay (`relay/`) connects remote Streamable HTTP MCP clients to paired local browsers via per-node routes or a universal per-user OAuth 2.1 + PKCE `/mcp` endpoint (live at `https://relay.hansonhub.dev`, advertising fragment-free `https://hansonhub.dev/oauth` with rotating `refresh_token` grants). The relay runs on SQLite-backed Durable Objects (`NodeRelayDO`) with Cloudflare WebSocket Hibernation, enforces tier-aware burst, concurrency, and payload limits plus Supabase-backed monthly relay call budgets (`reserve_relay_usage` / `release_rejected_relay_usage`) and global pause checks (`503 NODES_PAUSED`); canonical tier quotas live in [PRD](PRD.md#product-family-and-relay-quotas). This public MIT repository (`kxnghans/HansOnHub`) owns the local runtime, CLI, MCP server, shared Vite + React + Radix Control Portal source (`portal/`, embedded into `src/dashboard/`), user guides, agent skill, and zero-retention relay Worker. The hosted website (`https://hansonhub.dev`), hosted Control Portal (`/portal/`), multi-tenant Supabase control-plane schema (through `0022`), Stripe billing and `/api/t` telemetry Pages Functions, and commercial cloud services live in private `kxnghans/hansonhub-cloud`. Remaining rollout and verification gates live in the [delivery checklist](checklist.md).

## Why own the runtime

HansOnHub never extracts or teleports cookies out of a user's browser. Universal cookie teleportation hits four hard walls:

1. **Safari sandbox**: Apple blocks reading or injecting `HttpOnly` auth cookies and does not expose CDP.
2. **Hardware-bound cookies (DBSC)**: Modern Chromium builds and major sites bind session cookies to the device TPM or Secure Enclave.
3. **Engine and IP fingerprinting**: Moving a session from one browser engine and home IP to a cloud Linux Chromium datacenter IP triggers immediate logouts or security locks.
4. **2FA-bypass liability**: Extracted live session cookies bypass 2FA entirely if leaked.

Instead, Chromium keeps its own encrypted profile directory on disk while HansOnHub routes lightweight JSON MCP commands (kilobytes of DOM or accessibility text, with zero Remote Desktop video streaming) into the running browser. Nodes never merge or sync live Chromium profile folders across machines; each workstation or VPS registers independently under `nodes` and `node_profiles` in Supabase.

**Stack choice (TypeScript + Bun for v1)**: Chromium itself consumes 500 MB to 1.2 GB of RAM, so shaving 30 MB off the daemon in Rust or Go is premature optimization. TypeScript + Bun gives native `playwright-core`, raw CDP `Fetch.requestPaused` interception, and one language across the daemon, MCP server, Cloudflare Workers relay, and web UI. Go (`tsnet`) or a small Rust security sidecar remains an optional Phase 4 revisit only if enterprise scale demands it.

## Local runtime

```mermaid
flowchart LR
    Operator(["Operator<br/>Browser & Terminal"]) --> CLI(["hansonhub CLI<br/>src/cli/"])
    Dashboard --> Controls["Scoped settings and grant restores"]
    Controls -->|Expected revision| State[("Device controls")]
    Dashboard --> ReviewSite["Review current profiles and clients"]
    ReviewSite -->|Explicit origin per connection| SiteGrants[("Site policies")]
    Operator --> Dashboard(["React Guest Console<br/>portal/ -> src/dashboard/"])
    CLI --> ConfigStore[("config.json & Keychain<br/>src/core/config-store.ts")]
    CLI --> Loopback{{"Loopback, Host & CSRF<br/>src/server/http.ts"}}
    Dashboard --> Loopback
    HttpClient(["HTTP MCP Client"]) --> Loopback
    Loopback --> McpHttp{{"Bearer & Relay OAuth<br/>src/server/mcp-http.ts"}}
    StdioClient(["Stdio MCP Client"]) --> McpStdio{{"Active Client Gate<br/>src/server/mcp-stdio.ts"}}
    McpHttp --> Tools(["MCP Tools<br/>src/server/mcp-tools.ts"])
    McpStdio --> Tools
    Tools --> Review{{"Trusted host with form support?"}}
    Review -->|Yes| Form["Native MCP permission form"]
    Form -->|Explicit decision| Store
    Review -->|No| Pending["Pending proposal and portal link"]
    Form -->|Cancelled or unavailable| Pending
    Pending --> Dashboard
    Policy -->|Missing HTTPS grant| Link["Review one connection and site"]
    Link --> Dashboard
    Tools -->|Blocked page dependency| AssetReview["Review background assets by device, profile and client"]
    AssetReview --> Dashboard
    Dashboard -->|Operator saves| Batch["Recheck access and insert atomically"]
    Batch --> Store
    Loopback --> AdminAPI(["Admin REST API<br/>src/server/admin-api.ts"])
    AdminAPI --> Store[("SQLite Store v3<br/>hansonhub.db")]
    Tools --> Policy{{"SSRF & Opt-Out Policy<br/>src/core/policy.ts"}}
    Policy --> Store
    DaemonWatchdog[["250 MB RSS Watchdog<br/>src/server/watchdog.ts"]] -. Guards idle RAM .-> Loopback
    Tools --> Runtime[["Browser Runtime & Pacer<br/>src/browser/"]]
    Runtime --> Jobs[["Async capture<br/>src/browser/download-jobs.ts"]]
    Tools -. Authorized poll .-> Jobs
    Jobs --> Staging
    Runtime --> Staging[("Sandboxed Staging<br/>HANSONHUB_HOME/staging")]
    Runtime --> Interceptor{{"CDP Network & Popup Guard<br/>src/browser/interceptor.ts"}}
    Interceptor --> Chromium(["Detached Chromium<br/>src/browser/launcher.ts"])
    Chromium --> Profile[("Browser Profile<br/>HANSONHUB_HOME/profiles")]
    Chromium --> Site["Approved Website"]
    Operator --> Chromium
```

The daemon applies cloud decisions before the authoritative policy snapshot. It then uploads each proposal queue independently. Rejected rows stay visible locally with their original decision status. Quarantine excludes them from subsequent uploads. Relay outages change presence to offline while control sync continues every ten seconds.

### Runtime boundaries

- **Contracts (`src/contracts/`)**: Validate external inputs with Zod ([schemas.ts](../src/contracts/schemas.ts), [controls.ts](../src/contracts/controls.ts), [resolve-controls.ts](../src/contracts/resolve-controls.ts), [site-policy.ts](../src/contracts/site-policy.ts)) using the unified `Global -> Device -> Profile -> Site / Client` inheritance model, opt-out defaults (`strictMode: false`, `Read`/`Write` On, `Files`/`Submit & delete` Off), 3-state `runInBackground` (`off | auto | on`) and `keepAwake` (`off | running | always`), optional local `vaults` descriptors, and canonical `Allow / Ask / Block` site policy decisions, normalize HTTP/HTTPS and WebSocket origins with default SSRF hard-blocking (`SSRF_BLOCKED` across `localhost`, `127.0.0.1`, `[::1]`, `0.0.0.0`, RFC 1918 private ranges, link-local ranges, ULA IPv6, and IPv4-mapped IPv6, with explicit opt-in `HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1` reserved for local dev and tests), validate loopback external CDP URLs (`parseLoopbackCdpUrl`), guard profile and staging paths ([paths.ts](../src/contracts/paths.ts): `getStagingRootDir`, `getProfileStagingDir`), preserve legacy cascade compatibility ([policy-cascade.ts](../src/contracts/policy-cascade.ts)), define the privacy-first telemetry allowlist and forbidden-key sanitizer ([telemetry.ts](../src/contracts/telemetry.ts)), keep an empty compatibility stub for retired companion presets ([presets.ts](../src/contracts/presets.ts)), validate framed relay messages ([relay.ts](../src/contracts/relay.ts)), and generate runtime-aware MCP onboarding snippets ([onboarding.ts](../src/contracts/onboarding.ts), including version-pinned `npx` commands for one-shot installs).
- **Core (`src/core/`)**: `bun:sqlite` WAL store ([db.ts](../src/core/db.ts), [store.ts](../src/core/store.ts), [controls.ts](../src/core/controls.ts), [recovery.ts](../src/core/recovery.ts)) runs idempotent migrations (`policy_cascade_rules`, `policy_change_requests`, `controls`, `recovery`, `workflows`, and `write_approvals` CHECK upgrades). It persists profiles (`isProtected`, `mode` as `locked` or `open_browsing`, `autoLaunch`, `stagingEnabled`, `unmanaged` and external `cdpUrl`), Hub-to-Node-to-Profile inherited controls (`autoLaunch`, `headlessMode`, `groupSubdomains`, `stagingEnabled`, `awake`, per-client `advanced`, scoped `grants`, and resource-specific `companions`), durable profile pause and in-flight write recovery state (`UNKNOWN_OUTCOME` protection across crashes and dropped relay sockets), remembered destination-scoped workflows, SHA-256 client token hashes (`rotateClientToken` updates hashes in place without dropping policies), client scopes (`none`, `some`, `all_non_protected`), default-deny external OAuth client rows (`ensureExternalClient`, never reactivating revoked clients), 4-tier `ControlState` inheritance (`Global -> Device -> Profile -> Site / Client`) plus per-domain/per-action `actionRules` and global defaults, prompt-injection-safe `policy_change_requests`, separate local and hosted pause flags (either stops MCP work), single-use approvals, minimal audit rows, and local telemetry opt-in (default `false`, zero CLI telemetry at v1 launch). [policy.ts](../src/core/policy.ts) enforces `SSRF_BLOCKED`, locked higher-level `block` precedence, hard-blocked `password_change` and `account_delete` actions, resource-only companion grants, the non-escalation invariant (agents cannot self-upgrade `Ask` to `Auto` or bypass `Block`), `Protected` profile locks, `open_browsing` read-only mode, and client scopes. [config-store.ts](../src/core/config-store.ts) persists non-secret settings (`paceMinIntervalMs`, `approvalWebhookUrl`, `allowedHosts`, relay/cloud config) in `HANSONHUB_HOME/config.json` and stores `relaySecret` and optional manual `cloudAccessToken` in the OS keychain (`macos_keychain`, `windows_dpapi`, `linux_secret_tool`, or `file_0600_fallback`) with zero keychain prompts in Guest Mode.
- **MCP surface ([mcp-tools.ts](../src/server/mcp-tools.ts))**: Exposes a 3-tier daemon-enforced toolset on both `tools/list` and `tools/call` (with `tools/list_changed` notifications on control updates): 6 always-on Core tools (`list_profiles`, `session_status`, `navigate`, `read_page`, `screenshot`, `interact`) with Core `takeoverUrl` handoff links, per-profile opt-in Files (`read_staged_file` plus `upload_file` and `capture_download` interactions), and per-client opt-in Advanced (`node_diagnostics`, `request_policy_change`; `request_setting_change` is removed). Disabled capabilities return `FEATURE_DISABLED` with a direct Hub link and revoke pending downloads immediately. Each call checks the active client, profile visibility, recovery pause/pending state, and local and cloud pause flags. With operator opt-in, `request_policy_change` can add an exact HTTPS site within a client+profile time and count grant, capped at 24 hours. Existing grants, revocations, and inherited `Block` rules prevent automatic grants. Agent provenance caps writes at `Ask` even under an `Allow` default. Other proposals require operator review. [Inline review](../src/server/policy-elicitation.ts) trusts an operator-launched stdio host. For direct HTTP, list only trusted chat host client IDs in the daemon's `HANSONHUB_TRUSTED_ELICITATION_CLIENTS` environment variable, separated by commas. Anyone holding a listed bearer can answer on the operator's behalf. The store checks scope, protection, pause state, and 4-tier `ControlState` inheritance again when applying the decision. Relay sessions and unavailable forms return a portal link. The portal resolves the link against the signed-in snapshot and removes the focus parameter.
- **Browser ([runtime.ts](../src/browser/runtime.ts), [launcher.ts](../src/browser/launcher.ts), [interceptor.ts](../src/browser/interceptor.ts), [staging.ts](../src/browser/staging.ts), [delivery.ts](../src/browser/delivery.ts), [element-refs.ts](../src/browser/element-refs.ts), [local-login.ts](../src/browser/local-login.ts), [pacing.ts](../src/browser/pacing.ts), [page-ops.ts](../src/browser/page-ops.ts), [tab-manager.ts](../src/browser/tab-manager.ts))**: Launches detached Chromium with per-profile `--user-data-dir` and loopback `--remote-debugging-port` for restart reattachment via `connectOverCDP`, supports inherited `autoLaunch` and `headlessMode` (Run in background), attaches and detaches (`detachProfile`) unmanaged external loopback Chrome profiles without deleting their directories, pins each profile to both `browserKind` and exact `executablePath`, shuts Chromium down gracefully (CDP `Browser.close` + 2s POSIX `SIGTERM` grace before `SIGKILL`), keeps rolling `signed_in` origins warm while idle ([session-keepalive.ts](../src/browser/session-keepalive.ts)), runs zero-tap local multi-vault autofill ([credential-provider.ts](../src/browser/credential-provider.ts), [local-login.ts](../src/browser/local-login.ts) supporting 1Password, Bitwarden, Infisical, KeePassXC, and custom local CLI/MCP providers) on `sign_in_wall`, and coordinates both desktop and **Remote Interactive Takeover** ([takeover-session.ts](../src/browser/takeover-session.ts) via CDP `Page.startScreencast` + remote `click`/`move`/`scroll`/`type`/`key` forwarding over `/api/profiles/:id/takeover/*` and Relay `POST /nodes/:nodeId/takeover` with `https://hansonhub.dev` CORS), and clears single-origin cookies and site storage via CDP `Storage.clearDataForOrigin` (`clearOriginStorage`). Each `(profileId, clientId)` runs in an isolated, serialized tab, and `read_page` emits short-lived document-bound `@e1` element references ([element-refs.ts](../src/browser/element-refs.ts)) alongside structured page failure classifications (`ready`, `blocked_companion`, `sign_in_wall`, `empty_dom`).
  - **CDP opener tracking and scoped popups**: Browser-level CDP target discovery (`Target.setDiscoverTargets` with `Target.getTargets()` fallback) tracks owned agent tab and popup IDs, traces DOM and CDP `openerId`/`openerFrameId` chains plus `Referer` fallback, keeps user-initiated manual tabs open in `operatorPages`, and supports policy-scoped legitimate popups (`popupIndex`) behind a `maxRedirects: 0` pre-page popup guard so unapproved popups (including `rel="noopener"`) and redirects remain blocked fail-closed.
  - **Sandboxed Files and verified handoff ([staging.ts](../src/browser/staging.ts), [delivery.ts](../src/browser/delivery.ts))**: Disabled by default per profile (`stagingEnabled`). When enabled, `upload_file` validates canonical paths inside `HANSONHUB_HOME/staging/` with traversal and symlink checks, and `capture_download` rejects over-limit downloads at CDP response headers, streams HTTP attachments directly into staging with byte limits and SHA-256 receipts, and supports verified handoff to approved user-owned destinations (`drive`, `icloud`, `s3`). [Download jobs](../src/browser/download-jobs.ts) retain opaque status handles for five minutes after completion and cancel pending transfers immediately when revoked. Polling through `read_staged_file` checks the original client, profile and current origin access. The [interceptor](../src/browser/interceptor.ts) retires the attachment navigation without leaving the page. A second capture requires a new authorized click. Agent downloads outside an active `capture_download` window remain cancelled fail-closed without affecting operator tabs.
  - **Pacing, diagnostics, dialogs, and SPA auth settle**: `InteractionPacer` serializes allowed `interact` writes per `(profileId, origin)` (`350ms` default via `HANSONHUB_PACE_MS` or `config.json`, `0` disables) while skipping denied and `APPROVAL_REQUIRED` paths. [page-ops.ts](../src/browser/page-ops.ts) validates selector visibility and uniqueness upfront (`ELEMENT_NOT_INTERACTABLE`, `SELECTOR_AMBIGUOUS`) before consuming single-use approvals, arms and queues native JS dialogs (`alert`, `confirm`, `prompt`) via [tab-manager.ts](../src/browser/tab-manager.ts), handles explicit `wait` conditions, retries SPA settle checks across `Execution context was destroyed` navigations, detects blocked-auth empty SPA shells as `needs_reauth`, and returns `SSO_REDIRECT_NEEDS_REAUTH` with a re-auth hint on fail-closed SSO redirects.
- **Server, watchdog, and unified local Guest Console (`src/server/`, `portal/`, `src/dashboard/`)**: `DAEMON_VERSION` is sourced from `package.json` ([daemon.ts](../src/server/daemon.ts)), and [watchdog.ts](../src/server/watchdog.ts) monitors idle RSS against the 250 MB ceiling without dropping detached Chromium. `Bun.serve` binds strictly to `127.0.0.1` (`assertLoopbackHost` in [http.ts](../src/server/http.ts)) and validates `Host` (loopback only by default, plus exact opt-in hostnames configured via `allowedHosts` / `HANSONHUB_ALLOWED_HOSTS`), exact `Origin`, and `Sec-Fetch-Site`. [admin-api.ts](../src/server/admin-api.ts) exposes `POST /api/clients/:id/rotate`, `POST /api/pause` (plus `paused` on `GET /api/status`), `PATCH /api/profiles/:id`, `POST /api/clients/:id/scope`, `POST /api/profiles/attach` (unlink-safe `DELETE /api/profiles/:id` and Guest Reset preserve unmanaged `userDataDir`), `POST /api/profiles/:id/clear-cookies`, `GET /api/companion-presets`, `POST /api/policies/apply-preset`, `GET`/`PATCH /api/policies/defaults`, `/api/policy-cascade`, `/api/policy-proposals`, and `/api/privacy/{summary,audit,settings,export,reset}`. Profile deletion and Guest Reset serialize against concurrent launches via `ProfileLifecycleGate` and remove managed disk directories before deleting SQLite records. [mcp-http.ts](../src/server/mcp-http.ts) honors `X-HansonHub-OAuth-Client-Id` and `X-HansonHub-OAuth-Client-Name` strictly on authenticated `NodeRelayClient` frames (`trustedRelayOAuth: true`). [approval-webhook.ts](../src/server/approval-webhook.ts) dispatches optional secret-free `approval_required` JSON POST alerts (HTTPS or loopback HTTP, 3s timeout, `redirect: "error"`). The shared MIT Vite + React + TypeScript + Radix portal ([portal/](../portal/)) compiles directly into [src/dashboard/](../src/dashboard/) (embedded in `dist/hansonhub.exe`) under strict CSP with an `HttpOnly; SameSite=Strict` session cookie and the Dec 13 Winged-H Globe mark.
- **CLI (`src/cli/`, `src/bootstrap.ts`)**: Provides `init --auto`, `up` (with 1-command Custom tunnel wrappers `--tunnel tailscale|cloudflared|ngrok` and `--public-url` in [tunnel.ts](../src/cli/tunnel.ts) that auto-register `allowedHosts`), `start`, `status` (including RSS memory, pause state, `/health` probe, and sync-gap warnings), `stop`, `pause [--resume]`, `doctor --fix` (Chromium discovery, stale lock cleanup, `/health` probe, legacy `workers.dev` auto-migration, sync-gap warnings, MCP JSON repair, keychain and `op`/`bw` checks), `token create|list|rotate|revoke`, `profile create|list|launch|stop|status|delete|attach|clear-cookies`, `config list|get|set|unset`, `login` ([login.ts](../src/cli/login.ts)), `pair`, `service install|uninstall|status [--dry-run]`, `update [--check]`, `blocked`, `cloud status`, and `relay status`.
- **Hosted site and Control Portal (`kxnghans/hansonhub-cloud`, private)**: The marketing site (`https://hansonhub.dev`), hosted Control Portal (`/portal/` plus legacy `/signin`, `/oauth`, `/console`), Stripe billing and `/api/t` telemetry Pages Functions (`functions/api/*`), Three.js portal assets, and Supabase migrations (through `0022`) live in private `kxnghans/hansonhub-cloud`. This MIT repo interacts with it strictly over documented HTTP/JSON endpoints (`https://hansonhub.dev` and `https://relay.hansonhub.dev`).

## Remote relay and Supabase control plane

```mermaid
flowchart LR
    RemoteClient(["Remote MCP Client<br/>OAuth 2.1 or Per-Node"]) --> RelayWorker(["Cloudflare Worker<br/>relay/src/index.ts<br/>relay/src/oauth.ts"])
    RelayWorker --> VerifyRPC[["Supabase Auth & Usage<br/>verify_node_relay_token<br/>verify_oauth_access_token<br/>reserve & release usage"]]
    VerifyRPC --> DB[("Supabase Postgres<br/>0001 to 0022 Schema")]
    RelayWorker --> RelayDO[["NodeRelayDO Bridge<br/>SQLite DO & Hibernation<br/>relay/src/node-relay-do.ts"]]
    RelayDO --> RelayClient[["NodeRelayClient<br/>src/cloud/relay-client.ts"]]
    RelayClient --> Queue[["Bounded FIFO<br/>2.5 second wait"]]
    Queue --> Daemon(["Local Daemon<br/>src/server/daemon.ts"])
    CLI(["hansonhub login / pair<br/>src/cli/"]) --> PairRPC[["Pairing RPC<br/>issue_node_pairing_token"]]
    PairRPC --> DB
    Daemon --> Coordinator[["CloudSyncCoordinator<br/>src/cloud/coordinator.ts"]]
    RelayClient -. Presence changes .-> Coordinator
    Coordinator --> Controls[("SQLite controls and upload quarantine")]
    Coordinator --> Sanitizer{{"Paginated Allowlist<br/>src/cloud/sanitizer.ts"}}
    Sanitizer --> NodeSync[["Paired Node Sync<br/>sync_paired_node<br/>+ Sliding Secret Rotation"]]
    NodeSync --> DB
    Sanitizer -. Manual operator token .-> RLS{{"Supabase Auth &<br/>Forced RLS (authenticated)"}}
    RLS --> DB
    DB --> PortalRPC[["Portal Control RPCs<br/>Pause, Controls, Proposals<br/>Telemetry, Export & Purge"]]
    Operator(["Operator"]) --> WebUI(["Unified Control Portal<br/>/portal/ & /oauth"])
    WebUI --> RLS
    WebUI --> CLI
```

Both the relay and Supabase control-plane settings are opt-in via `hansonhub login`, `hansonhub pair`, `hansonhub config`, or [.env.example](../.env.example). Guest mode sends zero outbound requests and triggers zero keychain prompts.

- **Multi-tenant zero-retention relay and universal MCP OAuth 2.1 ([relay/src/index.ts](../relay/src/index.ts), [relay/src/oauth.ts](../relay/src/oauth.ts), [relay/src/node-relay-do.ts](../relay/src/node-relay-do.ts), [relay/src/protocol.ts](../relay/src/protocol.ts), [relay-client.ts](../src/cloud/relay-client.ts))**: Live on its production custom domain `https://relay.hansonhub.dev` (per [relay/wrangler.toml](../relay/wrangler.toml); the legacy `workers.dev` route is inactive). When `HANSONHUB_RELAY_URL`, `HANSONHUB_RELAY_NODE_ID` (or `HANSONHUB_CLOUD_NODE_ID`), and `HANSONHUB_RELAY_SECRET` (from OS keychain or env) are configured, `DaemonServer` opens an outbound WebSocket to `/nodes/:nodeId/connect` with `X-HansonHub-Relay-Secret` and monitors heartbeat pongs so stalled tunnels reconnect automatically.
  - **Per-node auth**: The Worker hashes the presented `X-HansonHub-Relay-Secret` with SHA-256 and verifies it against Supabase `verify_node_relay_token` (bounded 60s TTL, 500-entry isolate cache for positive matches only, failing closed on errors), with optional single-secret `RELAY_AUTH_SECRET` fallback for local or self-hosted deployments.
  - **Universal per-user MCP OAuth 2.1 + PKCE**: Serves RFC 9728 protected resource metadata (`/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`), RFC 8414 authorization server metadata (`/.well-known/oauth-authorization-server` advertising fragment-free `https://hansonhub.dev/oauth` and `["authorization_code","refresh_token"]`), RFC 7591 dynamic client registration (`/oauth/register`), PKCE S256 token exchange plus rotating `refresh_token` grants with replay family revocation (`/oauth/token`), and the universal `/mcp` endpoint (`POST` and `DELETE`, returning `401` with a `WWW-Authenticate` challenge pointing to `resource_metadata` when unauthenticated). On `/mcp`, the Worker hashes the presented OAuth Bearer token with SHA-256, verifies it via Supabase `verify_oauth_access_token` (60s bounded positive cache, failing closed on errors), strips any untrusted external headers, attaches Supabase-verified `X-HansonHub-OAuth-Client-Id`, `X-HansonHub-OAuth-Client-Name`, and internal tier headers, and routes directly to the bound node's `NodeRelayDO`. On the daemon side, `ensureExternalClient()` auto-provisions default-deny OAuth client records with zero initial origin grants and never reactivates revoked clients.
  - **Capped Free Relay, idempotent usage reservations, and global pause**: Before forwarding into `NodeRelayDO`, [relay/src/index.ts](../relay/src/index.ts) calls Supabase `reserve_relay_usage`, returning `503 NODES_PAUSED` when the operator paused their nodes and `429 RELAY_MONTHLY_CAP_EXCEEDED` (with `Retry-After` and local connection guidance) when the Free monthly call cap (`RELAY_FREE_MONTHLY_CALL_CAP`) is exhausted. Rejected downstream calls release their reservation once via `release_rejected_relay_usage` so bad credentials, offline nodes, or `429 RELAY_BUSY` do not burn monthly quota. `NodeRelayDO` runs on SQLite Durable Objects (`new_sqlite_classes`) with `acceptWebSocket` / `serializeAttachment` hibernation and enforces per-node burst, concurrency, timeout, and payload ceilings (`RELAY_FREE_MAX_BODY_BYTES` on `free`, `RELAY_MAX_BODY_BYTES` on paid tiers; exact numbers in [PRD](PRD.md#product-family-and-relay-quotas)).
  - **Zero-retention control-plane framing**: Remote MCP callers send buffered Streamable HTTP `POST` and `DELETE` requests to universal `/mcp` (OAuth Bearer) or `/nodes/:nodeId/mcp` (local client Bearer); standalone `GET` requests return a prompt `405` (`Allow: POST, DELETE`) at the Worker edge while direct local `GET /mcp` SSE remains available. Excess concurrency returns `429 RELAY_BUSY` (`Retry-After: 1`) and stalled uploads return `408 REQUEST_TIMEOUT` before forwarding allowlisted headers with `Cache-Control: no-store`. The relay writes zero cookies, tokens, or payloads to Durable Object storage, KV, D1, or logs; browser uploads and downloads stage locally in `HANSONHUB_HOME/staging/` rather than transiting Cloudflare Workers. The local daemon remains the sole enforcement point for origin grants, tab isolation, and write approvals.
- **Supabase control-plane contract (schema managed in `kxnghans/hansonhub-cloud`)**: Migrations `0001` through `0012` expose a narrow forced-RLS HTTP/JSON boundary consumed by this repo:
  - **Paired node sync & PostgREST tables ([sync.ts](../src/cloud/sync.ts))**: Paired daemons sync via `sync_paired_node` using the 30-day revocable pairing secret (`relaySecret`), auto-rotating via `POST/rotate_pairing_secret` when fewer than 7 days remain while active and unrevoked (persisted back to OS Keychain); manual operator tokens remain supported over PostgREST tables (`operator_accounts`, `nodes`, `node_profiles`, `node_clients`, `node_policies`, `policy_cascade_rules`, `policy_change_requests`, `approval_requests`, `audit_events`, and `node_blocked_origins`).
  - **Relay Worker `service_role` RPCs ([relay/src/index.ts](../relay/src/index.ts), [relay/src/oauth.ts](../relay/src/oauth.ts))**: `verify_node_relay_token`, `reserve_relay_usage`, `release_rejected_relay_usage`, `register_oauth_client`, `exchange_oauth_code`, `issue_oauth_refresh_token`, `rotate_oauth_refresh_token`, and `verify_oauth_access_token`. Self-hosters who do not use Supabase can run `relay/` standalone with single-secret `RELAY_AUTH_SECRET` and optional `RELAY_ALLOWED_NODE_ID`.
- **Daemon cloud sync (`CloudSyncCoordinator` in [coordinator.ts](../src/cloud/coordinator.ts), [sync.ts](../src/cloud/sync.ts), [config.ts](../src/cloud/config.ts), [sanitizer.ts](../src/cloud/sanitizer.ts))**: Opt-in background coordinator wired into `DaemonServer` (30s default interval; inert with zero timers and zero network calls unless Supabase URL, anon key, paired `nodeId`, and a hosted pairing token or manual operator token are configured). Pushes bounded multi-page allowlist-sanitized node, profile, client scope, policy, proposal, blocked companion origin, approval, and audit snapshots (`buildPaginatedCloudSnapshots` / `pushPaginatedMetadataSnapshots`); rotates expiring pairing secrets under `< 7 days` left; reconciles remote approval/proposal decisions, 4-tier `ControlState` inheritance, and remote `nodes_paused` state (`pullAccountPauseState`, persisted separately from local pause); pulls bidirectional cloud-managed origin grants and revocations (`source='cloud'`) while honoring local client revocations and preserving local per-action rules; and exposes `detectCloudSyncGap` diagnostics for missing credentials or rejected pairings. Hosted browser custody remains deferred; see [cross-OS hardware and hosted custody](review.md#cross-os-hardware-and-hosted-custody).

## Browser selection and local sign-in

```mermaid
flowchart LR
  Owner([Device owner]) --> Config[Local provider mapping]
  Config --> Check{Exact profile and login target?}
  Check -->|No| Stop([Manual sign-in])
  Check -->|Yes| Broker[Device credential provider]
  Broker -->|Reference only| Vault[(CLI or stdio MCP)]
  Vault -->|In memory| Form[Operator tab]
  Form --> Match{Account verified?}
  Match -->|Yes| Resume([Resume profile])
  Match -->|Challenge or mismatch| Stop
```

The first successful launch pins the browser family in local SQLite. A missing pin permits a Playwright Chromium fallback without replacing the preference. Explicit browser paths are device-local. An attached profile uses a loopback endpoint or a directory selected from Local State. Profiles sharing a Chromium data root cannot run simultaneously. Disconnecting an external profile preserves its data.

The [credential provider](../src/browser/credential-provider.ts) reads `credential-providers.json` in the local HansOnHub home. Treat this file like executable configuration. Only the device owner should be able to write it. Use an absolute path to an authenticated CLI or stdio MCP server. Supply a reference in the login binding and use `$key` as a complete argument or tool input value. Result paths select fields and array positions. A `$json` step decodes a JSON string. Configure success and key checks for wrapped tools. Never put passwords, tokens or login URLs containing secrets in the file.

For example, an operator with an unlocked desktop 1Password CLI could use this mapping with a dedicated locked profile. Replace the executable path and account reference on the device.

```json
{
  "providers": {
    "desktop": {
      "kind": "cli",
      "executable": "/usr/local/bin/op",
      "args": ["read", "$key"],
      "valuePath": []
    }
  },
  "logins": [{
    "flow": "google",
    "profile": "work",
    "username": "operator@example.org",
    "provider": "desktop",
    "passwordKey": "op://Work/Google/password"
  }]
}
```

For a stdio MCP provider, use `kind` of `mcp`, set the tool name and input, and select the value within the MCP response. For a tool returning a structured key and password, include a check that the returned key equals `$key` and select the password with `["structuredContent","password"]`. The broker never exposes a generic credential-reading action to a connected client. The local CLI command `hansonhub profile sign-in work` pauses the managed profile. After a human challenge, `--finish` checks the account without submitting a password. Generic form bindings support local autofill with manual submission. The existing single-site pilot remains compatible.

The [companion catalog](../src/contracts/presets.ts) binds allowed background resource types to the exact parent grant version on this device. A challenge preset is informational. Only the operator can complete it. SQLite retains up to 200 blocked origin summaries for 24 hours from their last observation. Tracker details stay in memory. Guest Console and doctor report only counts of console and network failures during open agent tabs.

## Data and permissions

| Boundary | Data and access |
| --- | --- |
| Browser host (`HANSONHUB_HOME`) | Chromium keeps cookies and site storage in `profiles/<id>/` (unmanaged attached profiles stay at their external path and are preserved on delete/reset). Opt-in Files downloads and uploads stay inside `staging/`. Local SQLite (`hansonhub.db`) holds profile metadata, SHA-256 token hashes, client scopes, tiered `actionRules`, separate local and hosted pause flags, default-deny external OAuth rows, single-use approvals, settings, and minimal audit rows. `config.json` stores non-secret config; OS keychain holds `relaySecret` and optional manual `cloudAccessToken`. |
| Agent client (`/mcp` and stdio) | Local HTTP uses a bearer token (`hsn_...`); stdio uses an active client ID; universal relay `/mcp` uses a relay-verified OAuth 2.1 Bearer token mapped to a default-deny local OAuth client. Every call to the tiered tools in [mcp-tools.ts](../src/server/mcp-tools.ts) (6 Core + opt-in Files and Advanced) checks capability gating, `NODES_PAUSED`, profile recovery state, `SSRF_BLOCKED`, client scope, and 4-tier `ControlState` inheritance (`Global -> Device -> Profile -> Site / Client`). Page text carries an untrusted-content notice, and agents have no raw CDP or admin access. |
| Opt-in Cloudflare Workers relay (`relay/`) | Transient in-memory WebSocket bridge for buffered Streamable HTTP MCP traffic (`POST`, `DELETE`) with `Cache-Control: no-store`, per-node SHA-256 token verification, OAuth 2.1 + PKCE token verification on universal `/mcp`, pre-DO monthly usage reservation/refund and pause checks (`429 RELAY_MONTHLY_CAP_EXCEEDED`, `503 NODES_PAUSED`), and tier-aware quotas (`512 KiB` Free / `1 MiB` Paid payload cap). Writes zero cookies, tokens, or payloads to Durable Object storage, KV, D1, or logs; all origin grants, tab isolation, staging, and write approvals run on the local daemon. |
| Audit, diagnostics, and approval webhook | Stores or dispatches timestamps, IDs, action names, canonical origins (`scheme`, `host`, `port`), decisions, and reason codes (plus redacted target summaries for optional `approvalWebhookUrl` alerts). Excludes full URLs, query strings, cookies, tokens, passwords, and page bodies. |
| Optional Supabase control plane | Stores account entitlements, Stripe customer/subscription references, waitlist signups (`waitlist_signups`, zero direct public reads), monthly relay usage counters and reservation receipts, global `nodes_paused`, node metadata (`relay_tier`, hashed pairing token digests), hashed OAuth 2.1 codes and access tokens (never exposing `token_hash` to `authenticated`), canonical origin grants (`source='local'|'cloud'`), synced blocked companion origins (`node_blocked_origins`), bounded redacted approvals, and append-only minimal audit rows only. Cookies, session tokens, vault credentials, staged files, full URLs, page payloads, screenshots, and private form inputs stay outside the sync boundary. Privacy exports exclude `pairing_token_hash` and `token_hash`. |

## Break-Glass Desktop Access (Tailscale / RDP)

If remote interactive takeover is unavailable (for example, the relay is offline, an OS keychain prompt or hardware security key requires direct desktop input, or a site blocks headless sign-in), connect directly to the host machine over your private Tailscale mesh using native RDP (Windows), Screen Sharing (macOS), or SSH/VNC (Linux). Finish the login or unlock prompt in the local Chrome window for the paused profile, then select **I've signed in** in the Control Portal (or run `hansonhub doctor --fix`) to resume agent access without exposing local daemon ports to the public internet.
