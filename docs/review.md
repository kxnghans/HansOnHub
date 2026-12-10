# HansOnHub project review and open gaps

Verified fixes (`HH-01` through `HH-05`), open technical gaps, hardening items, and unresolved product questions across the HansOnHub CLI (`hansonhub`), local daemon, browser runtime, Cloudflare relay, Supabase control plane, Guest Console, Executor bridge, and preview site. Actionable tasks live in [delivery checklist](checklist.md).

## Resolved findings

No P0 defects were confirmed. Five P1 and P2 findings from the initial review are fixed in source and covered by automated tests or live checks.

### HH-01 Profile deletion and Guest Reset disk cleanup

`removeProfileUserDataDirSafe` in [admin-api.ts](../src/server/admin-api.ts) throws `HansonError("INTERNAL_ERROR", ...)` on path escapes or `fs.rmSync` failures instead of swallowing errors. `DELETE /api/profiles/:id` and `POST /api/privacy/reset` confirm Chromium shutdown, remove profile directories before deleting SQLite records, and serialize against concurrent profile launches via `ProfileLifecycleGate`. Verified in [admin-api.test.ts](../tests/unit/server/admin-api.test.ts) with injected file-lock failures, retries, and launch/delete races.

### HH-02 Relay admission cap and upload deadline

[relay/src/index.ts](../relay/src/index.ts) requires a syntactic `Authorization: Bearer` header before acquiring a Durable Object slot (keeping token validation on the local daemon) and supports optional `RELAY_ALLOWED_NODE_ID` pinning. `NodeRelayDO` in [node-relay-do.ts](../relay/src/node-relay-do.ts) enforces `MAX_IN_FLIGHT_FORWARDS = 4` per node before reading request bodies (`429 RELAY_BUSY`, `Retry-After: 1`), releases slots in `finally`, and pairs with `readBoundedBodyBytes` in [protocol.ts](../relay/src/protocol.ts) (`408 REQUEST_TIMEOUT`). `NodeRelayClient` enforces an independent 4-request local dispatch cap. Verified in [protocol-and-worker.test.ts](../tests/unit/relay/protocol-and-worker.test.ts).

### HH-03 Buffered relay GET contract

[relay/src/index.ts](../relay/src/index.ts), [relay/src/protocol.ts](../relay/src/protocol.ts), [relay/src/node-relay-do.ts](../relay/src/node-relay-do.ts), and [src/contracts/relay.ts](../src/contracts/relay.ts) narrow buffered relay MCP forwarding to `POST` and `DELETE`, returning a prompt `405` (`METHOD_NOT_ALLOWED`, `Allow: POST, DELETE`, `Cache-Control: no-store`) on `GET` at the Worker edge. Direct local `GET /mcp` SSE remains enabled (`200 text/event-stream`) with immediate header flush in [mcp-http.ts](../src/server/mcp-http.ts). Verified in unit tests, [mvp.test.ts](../tests/e2e/mvp.test.ts), and a live probe against `https://hansonhub-relay.hansoncreation.workers.dev/nodes/test-probe/mcp`.

### HH-04 Relay heartbeat timeout and automatic reconnect

[relay-client.ts](../src/cloud/relay-client.ts) tracks `pendingPingTs` across ping intervals. When a ping goes unanswered, the client detaches the stalled socket, clears timers, transitions to `disconnected` (`"Relay heartbeat timed out"`), schedules reconnect, closes the old socket with code `4000`, and ignores events from superseded sockets. Verified in [relay-client.test.ts](../tests/unit/relay/relay-client.test.ts).

### HH-05 Approval refresh keyboard focus preservation

[app.js](../src/dashboard/app.js) tags approval receipt buttons with `data-decision` (`"approve"` or `"deny"`) and preserves keyboard focus on the same request's decision button only when the selected approval ID is unchanged. If the approval disappears or changes status, focus moves to the surviving queue row or `#approval-status-filter` instead of another request's action button. Verified live in Playwright Chromium against the running daemon and Guest Console.

## Open gaps and questions

### Control-plane and SQL hardening

- **No migration history table**: `0001_control_plane.sql` was applied directly to `hansonhub-qa` and `hansonhub-prod` without a tracked `supabase_migrations` history table. Both projects currently hold 0 users, 0 rows, no Edge Functions, and no Realtime subscriptions.
- **Broad future default privileges**: Existing tables and functions have explicit revokes, but broad `ALTER DEFAULT PRIVILEGES` grants on future tables and functions in `public` have not been revoked yet.
- **RLS policies scoped `TO public`**: All RLS policies in [0001_control_plane.sql](../supabase/migrations/0001_control_plane.sql) omit `TO authenticated` (defaulting to `TO public`) and rely solely on table grants to block `anon`.
- **Audit immutability conflict and dead policy**: `audit_events` currently grants `DELETE` to authenticated owners for privacy purge and cascades, which conflicts with tamper-evident audit claims. The migration also defines an `audit_events_update_own` policy even though `UPDATE` is never granted on `audit_events`.
- **Missing server-side pairing lifecycle**: No Postgres RPC or Supabase Edge Function exists yet for issuing, expiring, or rotating node pairing tokens.
- **Shallow health check**: `controlPlane*Health` and `hansonhub cloud status --check` only prove Supabase Auth gateway HTTP 401 reachability; they do not verify database connectivity, RLS enforcement, pairing, or authenticated writes.

### Remote pairing and Executor integration

- **No permanently linked Executor node**: No persistent `HansOnHub Node` is linked in Executor (`tools.hansonhub`), so `tools.hansonhub.node.*` tools are absent until an operator completes live pairing.
- **Incomplete setup walkthrough**: `nodeSetupGuide` hardcodes a Windows-only quickstart (`./dist/hansonhub.exe up`) that breaks on macOS and Linux, and lacks a complete clone, relay configuration, pairing, and Executor link walkthrough.
- **Executor search noise**: Cloudflare account descriptions inside Executor introduce keyword search noise during tool discovery.
- **Unverified live relay contract**: Beyond unit tests and the single `405` probe, live verification of production relay headers, status codes, `503` offline node responses, peak memory, admission limits, and reconnect latency across a Cloudflare Worker restart is still pending.
- **Single-operator relay auth**: The live relay (`hansonhub-relay.hansoncreation.workers.dev`) relies on a single shared `RELAY_AUTH_SECRET` plus optional `RELAY_ALLOWED_NODE_ID` pinning; multi-tenant per-node authentication is not built yet.

### Public site, packaging, and cold-start

- **Zero GitHub releases or tags**: `kxnghans/HansOnHub` has 0 tags and 0 GitHub Releases, while older docs and `site/` referenced `v0.1.0`.
- **Stale preview site copy**: The live preview site (`hansonhub.pages.dev`) still lists the Cloudflare relay as planned on its roadmap and omits relay retention guarantees and companion-origin behavior on its Security page.
- **JS-only public site rendering**: [site/index.html](../site/index.html) leaves `<main>` empty until `site/app.js` runs, breaking no-JS browsers and plain HTML crawlers.
- **Snippet and CLI naming mismatch**: [package.json](../package.json) registers only the `hansonhub` bin (not `hansonhub`), [commands.ts](../src/cli/commands.ts) and [doctor.ts](../src/cli/doctor.ts) still print `"HansOnHub"` in a few messages, and generated MCP snippets in [onboarding.ts](../src/contracts/onboarding.ts) plus copy on `site/` assume `hansonhub` on PATH and display `<YOUR_HANSONHUB_TOKEN>` / `<YOUR_CLIENT_ID>` placeholders without explaining how to mint or look them up from a source checkout.
- **Platform verification and cold-start friction**: Only Windows (source and `dist/hansonhub.exe`) has been verified. macOS, Linux, WSL, containers, and fresh Windows hosts are unverified, and Linux cold-start friction when no Chrome or Chromium binary is installed is unhandled.
- **Missing packaging and operator ergonomics**: `hansonhub init --auto`, full `hansonhub doctor --fix` (beyond `--fix-stale`), `hansonhub config` with OS Keychain secret storage, `hansonhub pair` / live daemon wiring for [sync.ts](../src/cloud/sync.ts), `hansonhub service install` (LaunchAgent, systemd, Task Scheduler), `hansonhub update`, the copyable "Let Your Agent Set It Up" site prompt, and npm distribution (`npx hansonhub up`) are not built yet.

### Runtime and policy

See [runtime boundaries](architecture.md#runtime-boundaries) for current enforcement behavior.

- **Operator tab attribution**: While an agent tab is open, unattributed new tabs in that profile close, including tabs the operator opens manually. CDP opener tracking is needed to distinguish operator tabs from `noopener` popups.
- **Worker-dependent sites**: `Worker`, `SharedWorker`, and `ServiceWorker` registration is currently blocked in agent tabs; real worker-heavy sites need testing before adding worker-target interception.
- **GET side effects**: Read-only grants block MCP clicks and typing, not browser-initiated GET or POST calls to allowed origins. Per-path limits for sites that mutate state on GET remain an open policy question.
- **Companion grants on complex portals**: Companion grants need testing against third-party CDNs, OAuth/SSO providers, and payment iframes before adding broader presets.
- **Write approval boundaries**: Under an `allow` policy, deciding which destructive writes should still force live approval, plus mid-flight action cancellation, remains open.
- **Unauthenticated loopback CDP port**: Detached Chromium opens an unauthenticated loopback debugging port so HansOnHub can reattach across daemon restarts. Authenticated local browser control must be evaluated before supporting shared multi-user hosts.
- **Unmeasured performance targets**: Idle daemon RSS, peak relay memory under concurrent load, live Worker reconnect latency, relay overhead, and time-to-first-read targets are not measured yet.
- **Limits of headless auto-reauth**: CAPTCHA, hCaptcha, and passkey gates block headless password replay via 1Password (`op`) or Bitwarden (`bw`) CLI. Opt-in TOTP recipes still need locked-vault and user-presence handoff testing.

### Hosted profile custody

Before storing signed-in profiles on hosted infrastructure, verify tenant isolation, disk encryption, deletion guarantees, backup rules, relay rate limits, and telemetry headers before launching Pro Connect or Always-On Cloud.

### Market and launch assumptions

- Compare setup time and daily use against Playwright MCP, Chrome DevTools MCP, Steel, Browserbase, and Kernel during Phase 2 interviews.
- Test willingness to pay separately from open-source adoption before committing to hosted capacity or static IP costs. See [Phase 2](checklist.md#phase-2-public-core-and-pro-connect).
- Confirm domain availability and TLD rules for `HansOn.Hub` (with fallback `hansonhub.*` options if `.hub` is not an active public TLD), npm package naming (`hansonhub` with `hansonhub` bin), and distribution licensing before public launch.
