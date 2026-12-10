# HansOnHub project review

Project review covering the CLI, local daemon, policy and browser runtime, SQLite store, Cloudflare relay, Supabase control plane, Guest Console, and public site on `feat/spa-companions-and-cf-relay`.

## Resolved findings

No P0 defects were confirmed. All five P1 and P2 findings from the initial branch review are fixed in source and covered by automated tests or live checks.

### P1

#### HH-01 Profile deletion and Guest Reset disk cleanup (Resolved)

Previously, `DELETE /api/profiles/:id` dropped the SQLite row before removing the Chromium directory, and `removeProfileUserDataDirSafe` swallowed filesystem errors. A locked directory could leave signed-in browser data on disk while reporting success.

- `removeProfileUserDataDirSafe` in [admin-api.ts](../src/server/admin-api.ts) now throws `HansonError("INTERNAL_ERROR", ...)` on path escapes or `fs.rmSync` failures.
- `DELETE /api/profiles/:id` confirms browser shutdown (failing with `500` if Chromium cannot be confirmed stopped) and removes `profile.userDataDir` before deleting the SQLite row. `POST /api/privacy/reset` snapshots all profiles, confirms all profile browsers are stopped, and removes every profile directory before calling `store.resetGuestData()`.
- `ProfileLifecycleGate` in [admin-api.ts](../src/server/admin-api.ts) serializes per-profile create, launch, stop, and delete operations against one another and against global Guest Reset so a concurrent launch cannot recreate files during removal.
- Verified by unit tests in [admin-api.test.ts](../tests/unit/server/admin-api.test.ts) covering injected file-lock failures with retry on both `DELETE` and Guest Reset plus concurrent launch/delete races.

#### HH-02 Relay admission cap and upload deadline (Resolved)

Previously, `NodeRelayDO` buffered and base64-encoded every incoming request body before registering it in its pending map, leaving concurrent uploads and in-flight work uncapped.

- `relay/src/index.ts` requires a syntactic `Authorization: Bearer` header on `/nodes/:nodeId/mcp` before acquiring a DO slot (keeping token validation strictly on the local daemon) and supports optional `RELAY_ALLOWED_NODE_ID` pinning on `/connect` and `/status`. `NodeRelayDO` in [node-relay-do.ts](../relay/src/node-relay-do.ts) enforces `MAX_IN_FLIGHT_FORWARDS = 4` per node before reading the HTTP request body (`429 RELAY_BUSY`, `Retry-After: 1`), acknowledges peer WebSocket close frames in `webSocketClose`, and always releases slots in `finally`. `NodeRelayClient` in [relay-client.ts](../src/cloud/relay-client.ts) enforces an independent 4-request local dispatch cap.
- `readBoundedBodyBytes` in [protocol.ts](../relay/src/protocol.ts) enforces a bounded upload-read timeout (`408 REQUEST_TIMEOUT`) so stalled uploads cannot pin an admission slot. Bearer validation remains on the local daemon.
- Verified by unit tests in [protocol-and-worker.test.ts](../tests/unit/relay/protocol-and-worker.test.ts) confirming `429` before stream pull on the 5th concurrent request and immediate slot recovery after completion, timeout (`504`), disconnect (`502`), and stalled upload (`408`). Tuning the production concurrency cap from live workload measurements remains open in [Phase 2](checklist.md#phase-2-public-core-and-pro-connect).

### P2

#### HH-03 Buffered relay GET contract (Resolved)

Previously, forwarding `GET /nodes/:nodeId/mcp` through the buffered relay opened a standalone MCP SSE stream that never closed, causing a `504` timeout at the Durable Object and leaving the stream attached locally.

- [relay/src/index.ts](../relay/src/index.ts), [relay/src/protocol.ts](../relay/src/protocol.ts), [relay/src/node-relay-do.ts](../relay/src/node-relay-do.ts), and [src/contracts/relay.ts](../src/contracts/relay.ts) narrow the buffered relay MCP contract to `POST` and `DELETE`. `GET` and other methods return a prompt `405` (`METHOD_NOT_ALLOWED`, `Allow: POST, DELETE`, `Cache-Control: no-store`) at the Worker edge.
- Direct local `GET /mcp` SSE remains enabled (`200 text/event-stream`), with an immediate SSE comment flush in [mcp-http.ts](../src/server/mcp-http.ts) so `Bun.serve` delivers headers without waiting for idle timeout.
- Verified in [protocol-and-worker.test.ts](../tests/unit/relay/protocol-and-worker.test.ts), [contracts.test.ts](../tests/unit/relay/contracts.test.ts), [mvp.test.ts](../tests/e2e/mvp.test.ts) (official MCP SDK `POST` + `DELETE` over relay plus direct local `GET /mcp` SSE `200`), and live against the deployed Worker (`https://hansonhub-relay.hansoncreation.workers.dev/nodes/test-probe/mcp` returning `405` with `Allow: POST, DELETE`).

#### HH-04 Relay heartbeat timeout and automatic reconnect (Resolved)

Previously, `NodeRelayClient` sent periodic pings without tracking unanswered pongs, leaving a silently stalled WebSocket reported as connected.

- [relay-client.ts](../src/cloud/relay-client.ts) tracks `pendingPingTs`, clears it on matching `pong`, and when the next ping interval arrives with an unanswered ping, detaches the socket, clears timers, transitions to `disconnected` (`"Relay heartbeat timed out"`), schedules reconnect, and closes the stalled socket with code `4000`. Events from superseded sockets are ignored.
- Verified in [relay-client.test.ts](../tests/unit/relay/relay-client.test.ts) against a local silent WebSocket server that drops pings on the first connection and recovers on the replacement connection. Measuring reconnect latency across a live Cloudflare Worker restart remains open in [Phase 2](checklist.md#phase-2-public-core-and-pro-connect).

#### HH-05 Approval refresh keyboard focus preservation (Resolved)

Previously, background polling in the Approvals view replaced queue and receipt DOM nodes without restoring keyboard focus, dropping focus when a poll completed.

- [app.js](../src/dashboard/app.js) tags approval receipt action buttons with `data-decision` (`"approve"` or `"deny"`) and preserves focus on the same request's decision button only when the selected approval ID is unchanged. If the approval disappears or changes status, focus moves safely to the surviving queue row or `#approval-status-filter` and never lands on another request's Approve or Deny button.
- Verified live in Playwright Chromium against the real daemon and Guest Console across all three real poll-refresh cases: unchanged approvals keep focus on the same `Approve once` button, removing the selected approval while another remains moves focus to the queue button instead of the other request's decision button, and clearing all approvals moves focus to `#approval-status-filter`.

## Open questions

### Policy and approval

See [runtime boundaries](architecture.md#runtime-boundaries) for current enforcement behavior.

- Test worker-dependent sites before adding worker-target interception or allowing workers in agent tabs.
- While an agent tab is open, unattributed new tabs in that profile close, including tabs the operator opens manually. Sign in before the agent attaches until CDP opener tracking distinguishes operator tabs from `noopener` popups.
- Decide whether read-only grants need per-path limits for sites that change data on GET requests.
- Test companion grants on portals that rely on third-party CDNs, OAuth or SSO providers, or payment iframes before adding broader presets.
- Decide which writes always require live approval under an `allow` policy. Define remote node pairing, token rotation, and mid-flight cancellation.

### Runtime and distribution

- Measure idle daemon memory, peak relay memory under concurrent traffic, reconnect latency across a live Worker restart, and relay overhead before publishing performance numbers or finalizing the per-node admission limit.
- Evaluate authenticated local browser control that survives daemon restarts before supporting shared hosts. Detached Chromium currently listens on an unauthenticated loopback debugging port.
- Verify browser discovery, stale-lock cleanup, standalone binaries, clean installs, and service supervision across macOS, Linux, WSL, containers, and fresh Windows hosts. Confirm package naming and whether npm distribution can support `npx hanson up`.
- Test locked vaults, user-presence prompts, and operator handoff in 1Password and Bitwarden.
- Verify authenticated Supabase sync end to end once node pairing and daemon sync orchestration are built.

### Hosted profile custody

Before storing signed-in profiles on hosted infrastructure, verify tenant isolation, disk encryption, deletion guarantees, and backup rules. Verify relay rate limits and telemetry headers before launching Pro Connect or Always-On Cloud.

### Market and launch assumptions

- Compare setup time and daily use against Playwright MCP, Chrome DevTools MCP, Steel, Browserbase, and Kernel during Phase 2 interviews.
- Test willingness to pay separately from open-source adoption before committing to hosted capacity or static IP costs. See [Phase 2](checklist.md#phase-2-public-core-and-pro-connect).
- Confirm registrar pricing, availability for `hanson.sh` and `gethanson.dev`, and distribution licensing before public launch.
