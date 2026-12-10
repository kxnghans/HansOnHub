# Architecture

HansOnHub runs the CLI, Guest Console, and detached Chromium on the local host. An opt-in zero-retention Cloudflare Workers relay tunnels remote Streamable HTTP MCP traffic to the local daemon, and the optional Supabase control-plane foundation sits behind environment settings. Automated paired-node sync and the hosted web console remain tracked in the [delivery checklist](checklist.md).

## Local runtime

```mermaid
flowchart LR
    Operator(["Operator<br/>Browser & Terminal"]) --> CLI(["hanson CLI<br/>src/cli/index.ts"])
    Operator --> Dashboard(["Guest Console<br/>src/dashboard/"])
    CLI --> Loopback{{"Loopback Host & CSRF Gate<br/>src/server/http.ts"}}
    Dashboard --> Loopback
    HttpClient(["HTTP MCP Client"]) --> Loopback
    Loopback --> McpHttp{{"Bearer Auth Gate<br/>src/server/mcp-http.ts"}}
    StdioClient(["Stdio MCP Client"]) --> McpStdio{{"Active Client Gate<br/>src/server/mcp-stdio.ts"}}
    McpHttp --> Tools(["MCP Tools<br/>src/server/mcp-tools.ts"])
    McpStdio --> Tools
    Loopback --> AdminAPI(["Admin REST API<br/>src/server/admin-api.ts"])
    AdminAPI --> Store[("SQLite Store<br/>src/core/store.ts")]
    Tools --> Policy{{"Default-Deny Policy<br/>src/core/policy.ts"}}
    Policy --> Store
    Tools --> Runtime[["Browser Runtime & Queue<br/>src/browser/runtime.ts"]]
    Runtime --> Interceptor{{"CDP Fetch & WS Guard<br/>src/browser/interceptor.ts"}}
    Interceptor --> Chromium(["Detached Chromium<br/>src/browser/launcher.ts"])
    Chromium --> Profile[("Browser Profile<br/>profiles/<id>/")]
    Chromium --> Site["Approved Website"]
    Operator --> Chromium
```

### Runtime boundaries

- **Contracts (`src/contracts/`)**: Validate external inputs with Zod, normalize HTTP/HTTPS and WebSocket origins, validate opt-in relay config and framed WebSocket messages ([relay.ts](../src/contracts/relay.ts)), guard file paths against traversal, and generate MCP onboarding snippets.
- **Core (`src/core/`)**: `bun:sqlite` WAL store holds profiles, SHA-256 client token hashes, origin grants, single-use approvals, minimal audit rows, and local telemetry settings (default `false`). Default-deny policy checks every tool call and network request; redaction strips secrets and query strings from errors and diagnostics.
- **Browser ([interceptor.ts](../src/browser/interceptor.ts), [page-ops.ts](../src/browser/page-ops.ts), [tab-manager.ts](../src/browser/tab-manager.ts))**: Launches detached Chromium with a per-profile `--user-data-dir` and loopback `--remote-debugging-port` so daemon restarts reattach via `playwright-core` `connectOverCDP` without dropping sign-in cookies. Each `(profileId, clientId)` runs in an isolated, serialized tab. Guards enforce exact canonical origins across direct loads, redirects, iframes, popups (with fail-closed `rel="noopener"` attribution that arms guards before releasing the first request), and WebSockets; block `Worker`, `SharedWorker`, and `ServiceWorker` registration; cancel agent downloads without affecting operator tabs; authorize interactions against the target element's frame; record bounded blocked companion origins (`BlockedOriginTracker`) with rate-limited canonical audits; settle HTTP 200 SPA shells after navigation so client-side login redirects report `needs_reauth`; and close agent pages and popups before dropping guards on release.
- **Server & console (`src/server/`, `src/dashboard/`)**: `Bun.serve` binds to `127.0.0.1` and validates `Host`, exact `Origin`, and `Sec-Fetch-Site`. Profile deletion and Guest Reset serialize against concurrent profile launches (`ProfileLifecycleGate`) and remove disk directories before deleting SQLite records so locked directories fail cleanly and remain retryable. Direct local `GET /mcp` SSE streams flush headers immediately while the Guest Console runs offline with strict CSP, same-origin assets (embedded into the compiled binary via Bun text imports), a per-daemon `HttpOnly; SameSite=Strict` session cookie, keyboard-focus-safe approval refresh polling, an Overview runtime relay status row, and a **Blocked companion origins** panel with 1-click read-only grants via `/api/blocked-origins`.
- **CLI (`src/cli/`, `src/bootstrap.ts`)**: Starts the local daemon (with optional `--relay-url` and `--node-id` overrides reading `HANSON_RELAY_SECRET` strictly from env), lists or clears blocked companion origins (`hanson blocked`), checks local relay status (`hanson relay status`), runs secret-free `doctor` checks (including `relay` and `cloud_sync`), and exposes `cloud status` configuration inspection.
- **Public site ([site/index.html](../site/index.html))**: Static HTML, CSS, zero-`innerHTML` vanilla JS, and local artwork deployed to Cloudflare Pages (`https://hansonhub.pages.dev`) under strict CSP ([site/_headers](../site/_headers)).

## Remote relay and Supabase control plane

```mermaid
flowchart LR
    RemoteClient(["Remote MCP Client<br/>Hosted Executor"]) --> RelayWorker(["Cloudflare Worker<br/>relay/src/index.ts"])
    RelayWorker --> RelayDO[["NodeRelayDO<br/>relay/src/node-relay-do.ts"]]
    RelayDO --> RelayClient[["NodeRelayClient<br/>src/cloud/relay-client.ts"]]
    RelayClient --> Daemon(["Local Daemon<br/>src/server/daemon.ts"])
    CLI(["hanson cloud status --check<br/>src/cli/commands.ts"]) --> SyncClient[["Reachability Check<br/>src/cloud/sync.ts"]]
    Daemon -.-> Sanitizer{{"Outbound Metadata Allowlist<br/>src/cloud/sanitizer.ts"}}
    Sanitizer -.-> SyncClient
    SyncClient --> RLS{{"Supabase Auth &<br/>Forced RLS Policies"}}
    RLS --> DB[("Supabase Postgres<br/>6 Control-Plane Tables")]
    DB --> PrivacyRPC[["Privacy Export &<br/>Purge RPCs"]]
    Operator(["Operator"]) -.-> WebUI(["Hosted Web Console<br/>Planned"])
    WebUI -.-> RLS
    WebUI -.-> RelayWorker
```

Both the relay and Supabase control-plane settings are opt-in via [.env.example](../.env.example). Guest mode sends zero outbound requests. With valid Supabase settings, `hanson cloud status` reports configuration and `--check` probes reachability; automatic daemon sync is planned.

- **Zero-retention relay ([relay/src/index.ts](../relay/src/index.ts), [relay/src/node-relay-do.ts](../relay/src/node-relay-do.ts), [relay-client.ts](../src/cloud/relay-client.ts))**: When `HANSON_RELAY_URL`, `HANSON_RELAY_NODE_ID` (or `HANSON_CLOUD_NODE_ID`), and `HANSON_RELAY_SECRET` are set, `DaemonServer` opens an outbound WebSocket to `/nodes/:nodeId/connect` authenticated with `X-Hanson-Relay-Secret` and monitors heartbeat pongs so stalled tunnels reconnect automatically. Remote MCP callers send Streamable HTTP `POST` and `DELETE` requests to `https://<relay>/nodes/:nodeId/mcp` with a client Bearer token; standalone `GET` requests return a prompt `405` (`Allow: POST, DELETE`) at the Worker edge while direct local `GET /mcp` SSE stays available. Before reading or buffering an incoming request body, `NodeRelayDO` enforces a per-node concurrency cap (4 in-flight forwards, returning `429 RELAY_BUSY` with `Retry-After: 1` when full) and an upload-read deadline (`408 REQUEST_TIMEOUT`), then frames allowlisted headers and bounded payloads (8 MiB max) across the socket into the local `McpHttpHandler`, returning responses with `Cache-Control: no-store`. The relay stores zero cookies, tokens, or payloads in Durable Object storage, KV, D1, or logs; the local daemon remains the sole enforcement point for bearer auth, origin grants, tab isolation, and write approvals.
- **Schema ([0001_control_plane.sql](../supabase/migrations/0001_control_plane.sql))**: Defines 6 tables with forced row-level security and cross-table ownership checks, hides `nodes.pairing_token_hash` from `authenticated` `SELECT`, revokes `anon` access, and provides `SECURITY INVOKER` privacy export and purge RPCs. Constraints and triggers enforce canonical origins, policy expiry, monotonic revocation and approval transitions, and audit deduplication.
- **Client (`src/cloud/`)**: Accepts publishable or legacy `anon` keys, rejects secret/`service_role` keys and HTTP redirects, enforces end-to-end timeouts, binds pairing-issued `nodeId` values, checks approval freshness, and strips sensitive or unrecognized fields through an outbound allowlist. Hosted browser custody remains deferred; see [hosted profile custody](review.md#hosted-profile-custody).

## Data and permissions

| Boundary | Data and access |
| --- | --- |
| Browser host (`HANSON_HOME`) | Chromium keeps cookies and site storage in `profiles/<id>/`. Local SQLite (`hanson.db`) holds profile metadata, SHA-256 token hashes, origin grants, single-use approvals, settings, and minimal audit rows. Profile deletion and Guest Reset remove disk directories before deleting SQLite records. |
| Agent client (`/mcp` and stdio) | HTTP uses a bearer token; stdio uses an active client ID. Every call to the 6 tools in [mcp-tools.ts](../src/server/mcp-tools.ts) re-checks access. Page text carries an untrusted-content notice, and agents have no raw CDP or admin access. |
| Opt-in Cloudflare Workers relay (`relay/`) | Transient in-memory WebSocket bridge for buffered Streamable HTTP MCP requests (`POST`, `DELETE`; prompt `405` on `GET`) with a 4-request per-node admission cap before body reads, upload/response timeouts, strict header allowlists, 8 MiB payload bounds, and `Cache-Control: no-store`. Zero persistence in Durable Object storage, KV, D1, or logs; all auth and policy checks run on the local daemon. |
| Audit and diagnostics | Stores timestamps, IDs, action names, canonical origins (`scheme`, `host`, `port`), decisions, and reason codes. Excludes full URLs, query strings, cookies, tokens, passwords, and page bodies. |
| Optional Supabase control plane | Designed to store account and node metadata, canonical origin grants, bounded redacted approvals, and minimal audit rows only. Cookies, session tokens, vault credentials, full URLs, page payloads, screenshots, and private form inputs stay outside the sync boundary. Privacy exports exclude `pairing_token_hash`. |
