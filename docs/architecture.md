# HansOnHub architecture

HansOnHub runs the `hansonhub` CLI, local Guest Console, and detached Chromium on the operator's host. An opt-in zero-retention Cloudflare Workers relay (`relay/`) tunnels remote Streamable HTTP MCP traffic to a single local daemon, and an optional Supabase control-plane schema (`supabase/`) sits behind environment settings. Preview deployments run on Cloudflare Pages (`hansonhub.pages.dev`), Cloudflare Workers (`hansonhub-relay.hansoncreation.workers.dev`), Supabase (`hansonhub-qa`, `hansonhub-prod`), and Executor (`tools.hansonhub`). Multi-tenant node pairing, authenticated daemon sync, and the hosted console remain tracked in the [delivery checklist](checklist.md).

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
    Operator(["Operator<br/>Browser & Terminal"]) --> CLI(["hanson CLI<br/>src/cli/index.ts"])
    Operator --> Dashboard(["Guest Console<br/>src/dashboard/"])
    CLI --> Loopback{{"Loopback & CSRF Gate<br/>src/server/http.ts"}}
    Dashboard --> Loopback
    HttpClient(["HTTP MCP Client"]) --> Loopback
    Loopback --> McpHttp{{"Bearer Auth Gate<br/>src/server/mcp-http.ts"}}
    StdioClient(["Stdio MCP Client"]) --> McpStdio{{"Active Client Gate<br/>src/server/mcp-stdio.ts"}}
    McpHttp --> Tools(["MCP Tools (6)<br/>src/server/mcp-tools.ts"])
    McpStdio --> Tools
    Loopback --> AdminAPI(["Admin REST API<br/>src/server/admin-api.ts"])
    AdminAPI --> Store[("SQLite Store<br/>src/core/store.ts")]
    Tools --> Policy{{"Default-Deny Policy<br/>src/core/policy.ts"}}
    Policy --> Store
    Tools --> Runtime[["Browser Runtime & Queue<br/>src/browser/runtime.ts"]]
    Runtime --> Interceptor{{"CDP Network Guard<br/>src/browser/interceptor.ts"}}
    Interceptor --> Chromium(["Detached Chromium<br/>src/browser/launcher.ts"])
    Chromium --> Profile[("Browser Profile<br/>HANSONHUB_HOME/profiles")]
    Chromium --> Site["Approved Website"]
    Operator --> Chromium
```

### Runtime boundaries

- **Contracts (`src/contracts/`)**: Validate external inputs with Zod, normalize HTTP/HTTPS and WebSocket origins, validate opt-in relay config and framed WebSocket messages ([relay.ts](../src/contracts/relay.ts)), guard file paths against traversal, and generate MCP onboarding snippets ([onboarding.ts](../src/contracts/onboarding.ts)).
- **Core (`src/core/`)**: `bun:sqlite` WAL store holds profiles, SHA-256 client token hashes, origin grants, single-use approvals, minimal audit rows, and local telemetry settings (default `false`). Default-deny policy checks every tool call and network request; redaction strips secrets and query strings from errors and diagnostics.
- **MCP surface ([mcp-tools.ts](../src/server/mcp-tools.ts))**: Uses stable `@modelcontextprotocol/sdk` to expose 6 lean tools (`list_profiles`, `session_status`, `navigate`, `read_page`, `screenshot`, `interact`), re-checking active client state and origin grants on every call.
- **Browser ([interceptor.ts](../src/browser/interceptor.ts), [page-ops.ts](../src/browser/page-ops.ts), [tab-manager.ts](../src/browser/tab-manager.ts))**: Launches detached Chromium with a per-profile `--user-data-dir` and loopback `--remote-debugging-port` so daemon restarts reattach via `playwright-core` `connectOverCDP` without dropping sign-in cookies. Each `(profileId, clientId)` runs in an isolated, serialized tab. Guards enforce exact canonical origins across direct loads, redirects, iframes, popups (with fail-closed `rel="noopener"` attribution that arms guards before releasing the first request), and WebSockets; block `Worker`, `SharedWorker`, and `ServiceWorker` registration; cancel agent downloads without affecting operator tabs; authorize interactions against the target element's frame; record bounded blocked companion origins (`BlockedOriginTracker`) with rate-limited canonical audits; settle HTTP 200 SPA shells after navigation so client-side login redirects report `needs_reauth`; and close agent pages and popups before dropping guards on release.
- **Server and local Guest Console (`src/server/`, `src/dashboard/`)**: `Bun.serve` binds to `127.0.0.1` and validates `Host`, exact `Origin`, and `Sec-Fetch-Site`. Profile deletion and Guest Reset serialize against concurrent profile launches (`ProfileLifecycleGate`) and remove disk directories before deleting SQLite records so locked directories fail cleanly and remain retryable. Direct local `GET /mcp` SSE streams flush headers immediately. The local Guest Console intentionally stays zero-dependency vanilla HTML, CSS, and JS so it runs offline under strict CSP, embeds directly into `dist/hansonhub.exe` via Bun text imports, uses a per-daemon `HttpOnly; SameSite=Strict` session cookie, preserves keyboard focus across approval refresh polling, shows an Overview relay status row, and exposes 1-click read-only grants for blocked companion origins via `/api/blocked-origins`. React/PWA is reserved for the planned Phase 2 hosted multi-node console.
- **CLI (`src/cli/`, `src/bootstrap.ts`)**: Starts the local daemon (with optional `--relay-url` and `--node-id` overrides reading `HANSONHUB_RELAY_SECRET` strictly from the environment), lists or clears blocked companion origins (`blocked`), checks local relay status (`relay status`), runs secret-free `doctor` checks (including `relay` and `cloud_sync`), and inspects `cloud status`. OS service supervision (`hansonhub service install` for `LaunchAgent`, `systemd --user`, and Windows Task Scheduler) and an idle daemon RSS watchdog (target: restart past 250 MB idle RSS in under 100ms without dropping detached Chromium sessions; unmeasured target) remain planned for Phase 3.
- **Preview public site ([site/index.html](../site/index.html))**: Intentionally stays zero-dependency static HTML, CSS, vanilla JS without `innerHTML`, and local artwork deployed to Cloudflare Pages (`https://hansonhub.pages.dev`) under strict CSP ([site/_headers](../site/_headers)). Currently `<main>` still renders via client-side JS and needs pre-rendered static HTML fallback; see [public site, packaging, and cold-start](review.md#public-site-packaging-and-cold-start).

## Remote relay and Supabase control plane

```mermaid
flowchart LR
    RemoteClient(["Remote MCP Client<br/>Hosted Executor"]) --> RelayWorker(["Cloudflare Worker<br/>relay/src/index.ts"])
    RelayWorker --> RelayDO[["NodeRelayDO Bridge<br/>relay/src/node-relay-do.ts"]]
    RelayDO --> RelayClient[["NodeRelayClient<br/>src/cloud/relay-client.ts"]]
    RelayClient --> Daemon(["Local Daemon<br/>src/server/daemon.ts"])
    CLI(["hansonhub cloud status<br/>src/cli/commands.ts"]) --> SyncClient[["Reachability Probe<br/>src/cloud/sync.ts"]]
    Daemon -.-> Sanitizer{{"Outbound Allowlist<br/>src/cloud/sanitizer.ts"}}
    Sanitizer -.-> SyncClient
    SyncClient --> RLS{{"Supabase Auth &<br/>Forced RLS Policies"}}
    RLS --> DB[("Supabase Postgres<br/>6 Control-Plane Tables")]
    DB --> PrivacyRPC[["Privacy Export &<br/>Purge RPCs"]]
    Operator(["Operator"]) -.-> WebUI(["Hosted Console (Planned)<br/>React / PWA"])
    WebUI -.-> RLS
    WebUI -.-> RelayWorker
```

Both the relay and Supabase control-plane settings are opt-in via [.env.example](../.env.example). Guest mode sends zero outbound requests.

- **Current zero-retention relay ([relay/src/index.ts](../relay/src/index.ts), [relay/src/node-relay-do.ts](../relay/src/node-relay-do.ts), [relay-client.ts](../src/cloud/relay-client.ts))**: Live at `https://hansonhub-relay.hansoncreation.workers.dev` as a single-operator bridge secured by a shared `RELAY_AUTH_SECRET` plus optional `RELAY_ALLOWED_NODE_ID` pinning. When `HANSONHUB_RELAY_URL`, `HANSONHUB_RELAY_NODE_ID` (or `HANSONHUB_CLOUD_NODE_ID`), and `HANSONHUB_RELAY_SECRET` are set, `DaemonServer` opens an outbound WebSocket to `/nodes/:nodeId/connect` with `X-HansonHub-Relay-Secret` and monitors heartbeat pongs so stalled tunnels reconnect automatically. Remote MCP callers send buffered Streamable HTTP `POST` and `DELETE` requests to `https://<relay>/nodes/:nodeId/mcp` with a client Bearer token; standalone `GET` requests return a prompt `405` (`Allow: POST, DELETE`) at the Worker edge while direct local `GET /mcp` SSE remains available. Before reading a request body, `NodeRelayDO` enforces a 4-request per-node admission cap (`429 RELAY_BUSY`, `Retry-After: 1`) and an upload-read deadline (`408 REQUEST_TIMEOUT`), then forwards allowlisted headers and bounded payloads (8 MiB max) across the socket to local `McpHttpHandler`, returning responses with `Cache-Control: no-store`. The relay writes zero cookies, tokens, or payloads to Durable Object storage, KV, D1, or logs; the local daemon remains the sole enforcement point for bearer auth, origin grants, tab isolation, and write approvals. Multi-tenant per-node pairing and per-node relay auth are still unbuilt.
- **Current Supabase projects (`hansonhub-qa`, `hansonhub-prod`) and schema ([0001_control_plane.sql](../supabase/migrations/0001_control_plane.sql))**: Both projects hold the 6-table forced-RLS schema with cross-table ownership checks, `nodes.pairing_token_hash` excluded from `authenticated` `SELECT`, `anon` grants revoked on existing tables, and `SECURITY INVOKER` privacy export and purge RPCs. Both projects currently have 0 users, 0 rows, no Edge Functions, no Realtime subscriptions, and no tracked `supabase_migrations` history table. Neither daemon sync nor server-side pairing is wired yet, and `hansonhub cloud status --check` only proves Auth gateway HTTP 401 reachability. See [control-plane and SQL hardening](review.md#control-plane-and-sql-hardening) for open schema and privilege gaps.
- **Client scaffolding (`src/cloud/`)**: Accepts publishable or legacy `anon` keys, rejects secret/`service_role` keys and HTTP redirects, enforces end-to-end timeouts, binds pairing-issued `nodeId` values, checks approval freshness, and strips sensitive or unrecognized fields through an outbound allowlist. Hosted browser custody remains deferred; see [hosted profile custody](review.md#hosted-profile-custody).

## Data and permissions

| Boundary | Data and access |
| --- | --- |
| Browser host (`HANSONHUB_HOME`) | Chromium keeps cookies and site storage in `profiles/<id>/`. Local SQLite (`hansonhub.db`) holds profile metadata, SHA-256 token hashes, origin grants, single-use approvals, settings, and minimal audit rows. Profile deletion and Guest Reset remove disk directories before deleting SQLite records. |
| Agent client (`/mcp` and stdio) | HTTP uses a bearer token (`hsn_...`); stdio uses an active client ID. Every call to the 6 tools in [mcp-tools.ts](../src/server/mcp-tools.ts) re-checks access. Page text carries an untrusted-content notice, and agents have no raw CDP or admin access. |
| Opt-in Cloudflare Workers relay (`relay/`) | Transient in-memory WebSocket bridge for buffered Streamable HTTP MCP traffic (`POST`, `DELETE`) with `Cache-Control: no-store`. Writes zero cookies, tokens, or payloads to Durable Object storage, KV, D1, or logs; all auth and policy checks run on the local daemon. |
| Audit and diagnostics | Stores timestamps, IDs, action names, canonical origins (`scheme`, `host`, `port`), decisions, and reason codes. Excludes full URLs, query strings, cookies, tokens, passwords, and page bodies. |
| Optional Supabase control plane | Designed to store account and node metadata, canonical origin grants, bounded redacted approvals, and minimal audit rows only. Cookies, session tokens, vault credentials, full URLs, page payloads, screenshots, and private form inputs stay outside the sync boundary. Privacy exports exclude `pairing_token_hash`. Not yet wired to live daemon sync. |
