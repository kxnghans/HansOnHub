# Architecture

HansOnHub implements the Phase 1 local node runtime (`src/`) and the opt-in Phase 2 Supabase control-plane foundation ([0001_control_plane.sql](../supabase/migrations/0001_control_plane.sql) and `src/cloud/`). Guest mode runs offline by default with zero outbound cloud calls unless `HANSON_SUPABASE_URL` and `HANSON_SUPABASE_ANON_KEY` are configured. Remote relay routing, the signed-in web dashboard UI, and billing remain planned in the [delivery checklist](checklist.md).

## Local node (implemented)

```mermaid
flowchart LR
    Operator(["Operator<br/>Browser & Terminal"]) --> CLI(["hanson CLI<br/>src/cli/index.ts"])
    Operator --> Dashboard(["Guest Dashboard UI<br/>src/dashboard/"])
    CLI --> Loopback{{"Loopback Host & CSRF Gate<br/>src/server/http.ts"}}
    Dashboard --> Loopback
    Client(["MCP Client<br/>HTTP or Stdio"]) --> McpGate{{"Bearer Auth & Policy Gate<br/>src/server/mcp-http.ts"}}
    McpGate --> Tools(["6 Lean MCP Tools<br/>src/server/mcp-tools.ts"])
    Loopback --> AdminAPI(["Admin REST API<br/>src/server/admin-api.ts"])
    AdminAPI --> Store[("Local SQLite Store<br/>src/core/store.ts")]
    Tools --> Policy{{"Default-Deny Policy Engine<br/>src/core/policy.ts"}}
    Policy --> Store
    Tools --> Runtime[["Browser Runtime & Op Queue<br/>src/browser/runtime.ts"]]
    Runtime --> Interceptor{{"CDP Fetch & WS Interceptor<br/>src/browser/interceptor.ts"}}
    Interceptor --> Chromium(["Detached Chromium<br/>src/browser/launcher.ts"])
    Chromium --> Profile[("Dedicated Browser Profile<br/>profiles/<id>/")]
    Chromium --> Site["Approved Website"]
    Operator --> Chromium
```

### Runtime boundaries and modules

- `src/contracts/`: UI-independent domain types, Zod boundary schemas (`schemas.ts`, `cloud.ts`), canonical origin normalizers for HTTP/HTTPS and WebSocket URLs, path traversal guards (`paths.ts`), and MCP onboarding snippet generation (`onboarding.ts`).
- `src/core/`: `bun:sqlite` WAL database (`db.ts`, `store.ts`) holding profiles, SHA-256 hashed client bearer tokens, canonical origin grants, single-use write approvals, minimal audit logs, and telemetry settings (default `false`). `policy.ts` enforces default-deny exact origin matching across navigations, network requests, WebSocket upgrades, and interactions. `redaction.ts` strips secrets, cookies, credentials, and URL query strings from errors and diagnostics.
- `src/browser/`: Finds Playwright Chromium, Chrome, or Edge (`discovery.ts`) and launches Chromium detached with a dedicated `--user-data-dir` and loopback `--remote-debugging-port` saved in `<profileId>.runtime.json` (`launcher.ts`). Connecting through `playwright-core` `connectOverCDP` lets daemon restarts detach and reattach to the same Chromium process without dropping authenticated cookies. `tab-manager.ts` isolates each `(profileId, clientId)` into an owned tab and serializes concurrent tab operations. `interceptor.ts` enforces live policy via CDP `Fetch.enable`, Playwright `context.route`, `page.routeWebSocket`, Service Worker bypass, a non-configurable init script that blocks `Worker`, `SharedWorker`, and `ServiceWorker` registration across redirects and iframes, per-page CDP Fetch response filtering for download headers (leaving operator manual downloads intact), and fail-closed `rel="noopener"` popup attribution that arms popup guards before releasing the popup's first request. Releasing a profile or closing an agent tab closes its agent pages and popups before dropping their guards. `page-ops.ts` bounds page text, accessibility snapshots, and screenshots, detects `needs_reauth` states, authorizes interactions against the target element's own frame, and gates writes on single-use operator approvals.
- `src/server/` and `src/dashboard/`: `Bun.serve` binds to loopback (`127.0.0.1` by default) and validates `Host`, exact `Origin`, and `Sec-Fetch-Site` headers against DNS rebinding and cross-port CSRF. The server exposes Streamable HTTP MCP at `/mcp` (alongside stdio via `hanson mcp --client <id>`), Admin REST routes at `/api/*`, and an offline, zero-CDN Guest Dashboard at `/` with strict CSP and an `HttpOnly; SameSite=Strict` session cookie carrying a per-daemon secret rather than the persistent admin token. Dashboard assets load from disk during development and compile into the standalone binary via Bun text imports.
- `src/cloud/`: Opt-in configuration inspector (`config.ts`), outbound data-boundary firewall (`sanitizer.ts`), and native-fetch Supabase PostgREST client (`sync.ts`). Makes zero network calls in Guest Mode.
- `src/cli/` and `src/bootstrap.ts`: `hanson up` starts the loopback daemon, creates a default guest profile and initial client when absent, and prints the dashboard bootstrap URL and MCP config snippets. `hanson cloud status [--json] [--check]` reports Guest vs Connected status without exposing keys. `hanson doctor --json` checks Bun/SQLite, local browsers, loopback port conflicts, stale daemon or browser lock files (`--fix-stale`), MCP config state, and `cloud_sync` config validity without making outbound network calls or leaking tokens, cookies, or page content.

## Connected control plane (foundation implemented, daemon sync and relay planned)

```mermaid
flowchart LR
    CLI(["hanson cloud status --check<br/>src/cli/commands.ts"]) --> SyncClient[["Opt-In PostgREST Client<br/>src/cloud/sync.ts"]]
    Daemon(["Local Bun Daemon<br/>Guest Mode Default"]) -.-> Sanitizer{{"Outbound Boundary Firewall<br/>src/cloud/sanitizer.ts"}}
    Sanitizer -.-> SyncClient
    SyncClient --> RLS{{"Supabase Auth &<br/>Forced RLS Policies"}}
    RLS --> DB[("Supabase Postgres<br/>6 Control-Plane Tables")]
    DB --> PrivacyRPC[["Privacy Export &<br/>Purge RPCs"]]
    RemoteClient(["Remote MCP Client<br/>Planned"]) -.-> Relay(["Cloudflare Workers &<br/>Durable Objects (Planned)"])
    Relay -.-> Daemon
    Operator(["Operator"]) -.-> WebUI(["Hosted Web Dashboard<br/>Planned"])
    WebUI -.-> RLS
    WebUI -.-> Relay
```

The control-plane schema, sanitizer, and PostgREST client are built behind an opt-in configuration boundary documented in [.env.example](../.env.example). Today `hanson cloud status --check` invokes the client for endpoint reachability probes, while automatic daemon background sync remains planned:

- [0001_control_plane.sql](../supabase/migrations/0001_control_plane.sql) defines 6 tables (`operator_accounts`, `nodes`, `node_profiles`, `node_policies`, `approval_requests`, `audit_events`), enables and forces Row-Level Security on all 6 tables with qualified cross-table ownership checks on writes, sets explicit least-privilege grants (excluding `nodes.pairing_token_hash` from `authenticated` `SELECT` and revoking `anon` access), enforces strict canonical-origin `CHECK` constraints, preserves policy expiry (`expires_at`) and audit deduplication (`node_id, local_event_id`), enforces monotonic revocation and approval state transition triggers, provisions `operator_accounts` via `handle_new_auth_user()`, and exposes `SECURITY INVOKER` privacy RPCs (`export_operator_privacy_data()` and `purge_operator_control_data()`).
- `src/cloud/` (`SupabaseControlPlaneClient` and `sanitizeControlPlaneSnapshot()`) stays inactive in Guest Mode with zero outbound requests. When `HANSON_SUPABASE_URL` and a publishable or legacy `anon`-role `HANSON_SUPABASE_ANON_KEY` are set (secret and `service_role` keys are rejected), the client enforces end-to-end request timeouts across headers and body reads, `redirect: "error"`, redacted error messages, pairing-issued `nodeId` binding, and a whitelist sanitizer that strips URL paths, query strings, fragments, unkeyed action hashes, raw selectors, and unwhitelisted fields before pushing metadata snapshots or pulling unexpired, timestamped approval decisions.

The Cloudflare Workers and Durable Objects remote MCP relay, node pairing flow, signed-in hosted web dashboard UI, approval notifications, and billing remain planned. Once built, the relay will forward authorized MCP traffic over WebSocket connections while the local daemon stays the enforcement point for profile, origin, and write policies. Hosted browser custody remains deferred until the open questions in [review.md](review.md#hosted-profile-custody) are resolved.

## Data and permissions

| Boundary | Data and access |
| --- | --- |
| Browser host (`HANSON_HOME`) | Chromium keeps session cookies and storage inside `profiles/<id>/`. Local SQLite (`hanson.db`) holds profiles, hashed bearer tokens, origin policies, write approvals, settings, and minimal audit logs. Deleting a profile removes its on-disk profile directory. |
| Agent client (`/mcp` and stdio) | Authenticated via Bearer token (HTTP) or active client ID (stdio), re-checked on every tool call. Limited to 6 tools (`list_profiles`, `session_status`, `navigate`, `read_page`, `screenshot`, `interact`). Page text carries an untrusted-content marker; raw CDP and admin config stay outside the agent surface. |
| Audit and diagnostics | Audit rows store only timestamps, IDs, action names, canonical origins (scheme, host, port), decisions, and reason codes. Full URLs, query parameters, cookies, tokens, passwords, and page bodies are excluded. |
| Connected control plane (opt-in) | Enforced by [0001_control_plane.sql](../supabase/migrations/0001_control_plane.sql) and `src/cloud/sanitizer.ts`. Stores operator account metadata, paired node and profile health metadata, canonical origin policies, bounded redacted approval requests, and minimal audit rows only. Cookies, session tokens, vault credentials, pairing token hashes (excluded from privacy exports), full URLs, page payloads, screenshots, and private form inputs never leave the local host. Guest Mode makes zero outbound cloud calls by default. |

## Stack status

| Area | Choice and current status |
| --- | --- |
| Local runtime and CLI | TypeScript on Bun (`bun:sqlite`, `Bun.serve`, `bun build --compile`). Verified from source and as a compiled Windows executable (`dist/hanson.exe`). |
| Browser engine | Dedicated Chromium via `playwright-core` `connectOverCDP` plus CDP `Fetch.enable` and `routeWebSocket`. Verified on Windows with Playwright Chromium. |
| MCP transport | Official `@modelcontextprotocol/sdk` (`WebStandardStreamableHTTPServerTransport` at `/mcp` and `StdioServerTransport` via `hanson mcp`). Verified with the SDK client. |
| Local guest dashboard | Static HTML, CSS, and vanilla ES module JS served offline over loopback with strict CSP and zero external CDN calls. |
| Control-plane database and sync | Supabase Postgres ([0001_control_plane.sql](../supabase/migrations/0001_control_plane.sql)) with forced RLS, canonical origin `CHECK` constraints, and privacy RPCs; opt-in native-fetch adapter in `src/cloud/` plus `hanson cloud status` and `doctor` `cloud_sync`. Guest Mode stays offline by default. |
| Public site | Static HTML, CSS, zero-`innerHTML` vanilla JS, and local hero artwork in `site/`, deployed to Cloudflare Pages at `https://hansonhub.pages.dev` with strict CSP and zero external CDN calls. |
| Relay, hosted UI, and billing | Planned for Phase 2+ (Cloudflare Workers and Durable Objects relay, signed-in hosted web dashboard UI, Stripe billing, optional opt-in telemetry). Local `telemetryEnabled` defaults to `false`. |
