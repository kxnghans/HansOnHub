# Architecture

HansOnHub currently ships the Phase 1 local node runtime implemented in TypeScript on Bun (`src/`). Remote control-plane components remain design targets for later milestones in the [delivery checklist](checklist.md).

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

- **Contracts (`src/contracts/`)**: UI-independent domain types, Zod boundary schemas, canonical origin normalizers (HTTP/HTTPS and WebSocket), path traversal guards (`paths.ts`), and shared MCP onboarding snippet generation (`onboarding.ts`).
- **Core persistence and policy (`src/core/`)**: `bun:sqlite` WAL database (`db.ts`, `store.ts`) storing profiles, SHA-256 hashed client bearer tokens, canonical origin grants, single-use write approvals, minimal audit logs, and telemetry settings (default `false`). `policy.ts` enforces default-deny exact origin matching across navigations, network requests, WebSocket upgrades, and interactions. `redaction.ts` strips secrets, cookies, credentials, and URL query strings from errors and diagnostics.
- **Detached browser runtime (`src/browser/`)**: Discovers Playwright Chromium, Chrome, or Edge (`discovery.ts`) and launches Chromium detached with a dedicated `--user-data-dir` and loopback `--remote-debugging-port` persisted to `<profileId>.runtime.json` (`launcher.ts`). Connecting via `playwright-core` `connectOverCDP` lets daemon restarts detach and reattach to the same Chromium process without dropping authenticated cookies. `tab-manager.ts` isolates each `(profileId, clientId)` into an owned tab and serializes concurrent tab operations. `interceptor.ts` enforces live policy via CDP `Fetch.enable`, Playwright `context.route`, `page.routeWebSocket`, Service Worker bypass, a non-configurable init script that blocks `Worker`, `SharedWorker`, and `ServiceWorker` registration across redirects and iframes, per-page CDP Fetch response filtering for download headers (without blocking operator manual downloads), and fail-closed `rel="noopener"` popup attribution (arming popup guards before releasing the popup's first request). Releasing a profile (or closing an agent tab) closes its agent pages and popups before dropping their guards. `page-ops.ts` bounds page text, accessibility snapshots, and screenshots, detects `needs_reauth` states, authorizes interactions against the target element's own frame, and gates writes on single-use operator approvals.
- **Local server and guest dashboard (`src/server/`, `src/dashboard/`)**: `Bun.serve` binds strictly to loopback (`127.0.0.1` by default) and validates `Host`, exact `Origin`, and `Sec-Fetch-Site` headers against DNS rebinding and cross-port CSRF. Exposes Streamable HTTP MCP at `/mcp` (plus stdio via `hanson mcp --client <id>`), Admin REST routes at `/api/*`, and an offline, zero-CDN Guest Dashboard at `/` with strict CSP and an `HttpOnly; SameSite=Strict` session cookie that holds a per-daemon secret, never the persistent admin token. Dashboard assets are read from disk during development and embedded via Bun text imports for compiled executables.
- **CLI and diagnostics (`src/cli/`, `src/bootstrap.ts`)**: `hanson up` starts the loopback daemon, creates a default guest profile and initial client when absent, and prints the dashboard bootstrap URL and MCP config snippets. `hanson doctor --json` checks Bun/SQLite, local browsers, loopback port conflicts, stale daemon or browser lock files (`--fix-stale`), and MCP config state without leaking tokens, cookies, or page content.

## Connected control plane (planned)

```mermaid
flowchart LR
    Client(["Remote MCP Client"]) --> Relay(["Cloudflare Workers<br/>and Durable Objects"])
    Relay --> NodeAuth{{"Paired Node &<br/>Client Identity"}}
    NodeAuth --> Daemon(["Local Bun Daemon"])
    Daemon --> Browser(["Dedicated Chromium"])
    User(["Operator"]) --> Dashboard(["Web Dashboard / PWA"])
    Dashboard --> Auth{{"Supabase Auth<br/>and Authorization"}}
    Auth --> DB[("Supabase Postgres<br/>Control Metadata")]
    Dashboard --> Relay
```

Remote routing comes after local dogfooding proves daily reliability. The planned relay forwards authorized MCP traffic over WebSocket connections while the local daemon remains the enforcement point for profile, origin, and write policies. Hosted browser custody stays deferred until the open questions in [review.md](review.md#hosted-profile-custody) are resolved.

## Data and permissions

| Boundary | Data and access |
| --- | --- |
| Browser host (`HANSON_HOME`) | Chromium keeps session cookies and storage inside `profiles/<id>/`. Local SQLite (`hanson.db`) holds profiles, hashed bearer tokens, origin policies, write approvals, settings, and minimal audit logs. Deleting a profile removes its on-disk profile directory. |
| Agent client (`/mcp` and stdio) | Authenticated via Bearer token (HTTP) or active client ID (stdio), re-checked on every tool call. Limited to 6 tools (`list_profiles`, `session_status`, `navigate`, `read_page`, `screenshot`, `interact`). Page text carries an untrusted-content marker; raw CDP and admin config stay outside the agent surface. |
| Audit and diagnostics | Audit rows store only timestamps, IDs, action names, canonical origins (scheme, host, port), decisions, and reason codes. Full URLs, query parameters, cookies, tokens, passwords, and page bodies are excluded. |
| Connected control plane (planned) | Will store account, device/profile metadata, scoped policies, and minimal audit records only. Cookies, session tokens, vault credentials, page payloads, screenshots, and private form inputs stay out of cloud storage and telemetry. |

## Stack status

| Area | Choice and current status |
| --- | --- |
| Local runtime and CLI | TypeScript on Bun (`bun:sqlite`, `Bun.serve`, `bun build --compile`). Verified from source and as a compiled Windows executable (`dist/hanson.exe`). |
| Browser engine | Dedicated Chromium via `playwright-core` `connectOverCDP` plus CDP `Fetch.enable` and `routeWebSocket`. Verified on Windows with Playwright Chromium. |
| MCP transport | Official `@modelcontextprotocol/sdk` (`WebStandardStreamableHTTPServerTransport` at `/mcp` and `StdioServerTransport` via `hanson mcp`). Verified with the SDK client. |
| Local guest dashboard | Static HTML, CSS, and vanilla ES module JS served offline over loopback with strict CSP and zero external CDN calls. |
| Public site, relay, and billing | Planned for Phase 2+ (Cloudflare Pages/Workers, Supabase, Stripe, optional PostHog with opt-out). Local `telemetryEnabled` defaults to `false` with zero outbound network telemetry in Phase 1. |
