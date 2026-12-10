# HansOnHub project review and open gaps

Verified fixes (`HH-01` through `HH-10`), open technical gaps, hardening items, and unresolved product questions across the HansOnHub CLI (`hansonhub`), local daemon, browser runtime, Cloudflare relay, Supabase control plane, Guest Console, Executor bridge, and public site. Actionable tasks live in [delivery checklist](checklist.md).

## Resolved findings

No P0 defects were confirmed. Ten findings and beta readiness gaps are now implemented in source and covered by automated unit and real-Chromium tests.

### HH-01 Profile deletion and Guest Reset disk cleanup

`removeProfileUserDataDirSafe` in [admin-api.ts](../src/server/admin-api.ts) throws `HansonError("INTERNAL_ERROR", ...)` on path escapes or `fs.rmSync` failures instead of swallowing errors. `DELETE /api/profiles/:id` and `POST /api/privacy/reset` confirm Chromium shutdown, remove profile directories before deleting SQLite records, and serialize against concurrent profile launches via `ProfileLifecycleGate`. Verified in [admin-api.test.ts](../tests/unit/server/admin-api.test.ts) with injected file-lock failures, retries, and launch/delete races.

### HH-02 Relay admission cap and upload deadline

[relay/src/index.ts](../relay/src/index.ts) requires a syntactic `Authorization: Bearer` header before acquiring a Durable Object slot (keeping token validation on the local daemon) and supports optional `RELAY_ALLOWED_NODE_ID` pinning. `NodeRelayDO` in [node-relay-do.ts](../relay/src/node-relay-do.ts) enforces per-tier in-flight admission caps (4 on Free Beta Relay, 8 on Pro/Cloud/Team) before reading request bodies (`429 RELAY_BUSY`, `Retry-After: 1`), releases slots in `finally`, and pairs with `readBoundedBodyBytes` in [protocol.ts](../relay/src/protocol.ts) (`408 REQUEST_TIMEOUT`). `NodeRelayClient` enforces an independent local dispatch cap. Verified in [protocol-and-worker.test.ts](../tests/unit/relay/protocol-and-worker.test.ts) and [auth-and-quotas.test.ts](../tests/unit/relay/auth-and-quotas.test.ts).

### HH-03 Buffered relay GET contract

[relay/src/index.ts](../relay/src/index.ts), [relay/src/protocol.ts](../relay/src/protocol.ts), [relay/src/node-relay-do.ts](../relay/src/node-relay-do.ts), and [src/contracts/relay.ts](../src/contracts/relay.ts) narrow buffered relay MCP forwarding to `POST` and `DELETE`, returning a prompt `405` (`METHOD_NOT_ALLOWED`, `Allow: POST, DELETE`, `Cache-Control: no-store`) on `GET` at the Worker edge. Direct local `GET /mcp` SSE remains enabled (`200 text/event-stream`) with immediate header flush in [mcp-http.ts](../src/server/mcp-http.ts). Verified in unit tests, [mvp.test.ts](../tests/e2e/mvp.test.ts), and live probes.

### HH-04 Relay heartbeat timeout and automatic reconnect

[relay-client.ts](../src/cloud/relay-client.ts) tracks `pendingPingTs` across ping intervals. When a ping goes unanswered, the client detaches the stalled socket, clears timers, transitions to `disconnected` (`"Relay heartbeat timed out"`), schedules reconnect, closes the old socket with code `4000`, and ignores events from superseded sockets. Verified in [relay-client.test.ts](../tests/unit/relay/relay-client.test.ts).

### HH-05 Approval refresh keyboard focus preservation

[app.js](../src/dashboard/app.js) tags approval receipt buttons with `data-decision` (`"approve"` or `"deny"`) and preserves keyboard focus on the same request's decision button only when the selected approval ID is unchanged. If the approval disappears or changes status, focus moves to the surviving queue row or `#approval-status-filter` instead of another request's action button. Verified live in Playwright Chromium against the running daemon and Guest Console.

### HH-06 Multi-tenant per-node relay auth and fair-use quotas

[relay/src/index.ts](../relay/src/index.ts), [relay/src/node-relay-do.ts](../relay/src/node-relay-do.ts), [relay/src/protocol.ts](../relay/src/protocol.ts), and [relay/wrangler.toml](../relay/wrangler.toml) (`compatibility_flags = ["fetch_redirect_error"]`) verify per-node `X-HansonHub-Relay-Secret` tokens via SHA-256 against Supabase `verify_node_relay_token` (with a bounded 60s TTL, 500-entry positive-only isolate cache and fail-closed error handling, plus optional single-secret fallback for local dev) and enforce tier-aware in-memory fair-use quotas (Free Beta Relay: 60 req/min, 4 concurrent, 8 MiB; Pro/Cloud/Team: 240 req/min, 8 concurrent, 16 MiB). Verified in [auth-and-quotas.test.ts](../tests/unit/relay/auth-and-quotas.test.ts) and via live probes against `https://hansonhub-relay.hansoncreation.workers.dev` (`200 /health`, `405` + `Allow: POST, DELETE` + `Cache-Control: no-store`, `401` missing Bearer, `503 NODE_OFFLINE`, and `401` invalid relay secret confirming the live Supabase Prod `verify_node_relay_token` roundtrip).

### HH-07 Supabase 0002 hardening, pairing RPCs, and opt-in daemon sync

[0002_beta_hardening_and_pairing.sql](../supabase/migrations/0002_beta_hardening_and_pairing.sql) revokes `ALTER DEFAULT PRIVILEGES` for future objects in `public`, scopes every RLS policy strictly `TO authenticated`, drops the dead `audit_events_update_own` policy, makes `audit_events` append-only over PostgREST while upgrading `purge_operator_control_data()` to `SECURITY DEFINER` scoped to `auth.uid()`, and adds `issue_node_pairing_token`, `rotate_node_pairing_token`, `verify_node_relay_token` (`service_role` only), and `check_control_plane_health`. Applied live to both `hansonhub-qa` and `hansonhub-prod` with `supabase_migrations.schema_migrations` tracking `0001` and `0002` and 0 Security Advisor ERRORs (3 expected `WARN` advisories on the intentionally `auth.uid()`-scoped `SECURITY DEFINER` RPCs). [coordinator.ts](../src/cloud/coordinator.ts) wires opt-in `CloudSyncCoordinator` into `DaemonServer` with zero timers or network calls in Guest Mode. Verified in [coordinator.test.ts](../tests/unit/cloud/coordinator.test.ts), [beta-commands.test.ts](../tests/unit/cli/beta-commands.test.ts), and live SQL privilege checks on QA and Prod.

### HH-08 Brand alignment, static site fallback, Beta Console, and CLI ergonomics

Standardized brand, CLI (`hansonhub`), `HANSONHUB_*` env vars, `X-HansonHub-Relay-Secret`, and `hansonhub.db` across the repository. Shipped `hansonhub init --auto`, `hansonhub doctor --fix`, `hansonhub config` with OS Keychain adapters, `hansonhub pair`, `hansonhub service install|uninstall|status [--dry-run]`, `hansonhub update [--check]`, runtime-aware MCP snippets in [onboarding.ts](../src/contracts/onboarding.ts), pre-rendered static HTML fallback plus the Hosted Beta Console in [site/index.html](../site/index.html) and [site/app.js](../site/app.js), and cross-OS CI in [ci.yml](../.github/workflows/ci.yml). Deployed live to `https://hansonhub.pages.dev` (5,678 bytes pre-rendered static HTML, strict CSP + `connect-src`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, and wired public `sb_publishable_*` keys for Beta Console `#console`) and updated the live Executor app (`tools.hansonhub`) with cross-platform `nodeSetupGuide` and `relayHealth` (all 5 tools passing). Verified in [beta-commands.test.ts](../tests/unit/cli/beta-commands.test.ts), `dist/hansonhub.exe` checks, `npm pack --dry-run`, and live HTTP probes.

### HH-09 CDP opener tracking for manual operator tabs

[interceptor.ts](../src/browser/interceptor.ts) adds browser-level CDP target discovery (`Target.setDiscoverTargets` with `Target.getTargets()` fallback and graceful mock fallback) to trace DOM and CDP `openerId`/`openerFrameId` chains plus `Referer` fallback, promoting genuinely user-initiated manual tabs to `operatorPages` while preserving fail-closed blocking on agent popups including `rel="noopener"` and `rel="noopener noreferrer"`. Verified in real Chromium in [opener-and-pacing.test.ts](../tests/unit/browser/opener-and-pacing.test.ts).

### HH-10 Gentle anti-ban interaction pacing

[pacing.ts](../src/browser/pacing.ts) and [runtime.ts](../src/browser/runtime.ts) add per-`(profileId, origin)` serialized write pacing (`InteractionPacer`, `350ms` default via `HANSONHUB_PACE_MS` or `config.json`, `0` disables) before allowed or validly approved `interact()` calls only, skipping denied and `APPROVAL_REQUIRED` paths and clearing state on `stopProfileBrowser`. Verified in [opener-and-pacing.test.ts](../tests/unit/browser/opener-and-pacing.test.ts).

## Open gaps and questions

### Release publication and cross-OS hardware verification

- **No public npm package or tagged GitHub release yet**: `npm pack --dry-run` produces a clean 54-file tarball (`hansonhub@0.1.0`), and Windows source plus `dist/hansonhub.exe` are verified, but `kxnghans/HansOnHub` still needs its first tagged GitHub release and public npm publication (`npx hansonhub up`).
- **Real macOS, Linux, and fresh Windows hardware checks**: GitHub Actions CI covers Ubuntu, macOS, and Windows ([ci.yml](../.github/workflows/ci.yml)), but physical macOS GUI/Touch ID `LaunchAgent` + Keychain prompts, desktop Linux `systemd --user` + `secret-tool` + no-Chrome cold-start, WSL, containers, and fresh Windows hosts still need hands-on verification.

### Remote pairing, live control plane, and Executor integration

- **Persistent Executor node and account cleanup**: Live Supabase QA/Prod `0002` migrations, Cloudflare Workers relay, Cloudflare Pages site, and the updated Executor app (`tools.hansonhub`, all 5 tools passing) are deployed and verified, while linking a persistent `HansOnHub Node` in Executor (`tools.hansonhub.node.*`) and removing keyword search noise from Cloudflare account descriptions in Executor remain open.
- **Unmeasured live relay load and failover**: Measure peak Worker memory, per-node admission capacity under real multi-client load, and reconnect latency across a live Cloudflare Worker restart. Also persist verified `relayTier` on the hibernated WebSocket attachment (`serializeAttachment`/`deserializeAttachment`) in [node-relay-do.ts](../relay/src/node-relay-do.ts) so Pro/Cloud/Team nodes retain higher tier limits after Durable Object hibernation wakeups instead of falling back to `free`.
- **Push and elicitation approval channels**: Remote approval reconciliation works over Supabase polling (`CloudSyncCoordinator`), while MCP Elicitation, Discord, Telegram, and PWA push notifications remain unbuilt.

### Runtime and policy

See [runtime boundaries](architecture.md#runtime-boundaries) for current enforcement behavior.

- **Unauthenticated loopback CDP port**: Detached Chromium opens an unauthenticated loopback debugging port so HansOnHub can reattach across daemon restarts. Authenticated local browser control must be evaluated before supporting shared multi-user hosts.
- **Worker-dependent sites**: `Worker`, `SharedWorker`, and `ServiceWorker` registration is currently blocked in agent tabs; real worker-heavy sites need testing before adding worker-target interception.
- **GET side effects**: Read-only grants block MCP clicks and typing, not browser-initiated GET or POST calls to allowed origins. Per-path limits for sites that mutate state on GET remain an open policy question.
- **Companion grants on complex portals**: Companion grants need testing against third-party CDNs, OAuth/SSO providers, and payment iframes before adding broader presets.
- **Write approval boundaries**: Under an `allow` policy, deciding which destructive writes should still force live approval, plus mid-flight action cancellation, remains open.
- **Fast cold-start client-side redirect edge case**: In [page-ops.ts](../src/browser/page-ops.ts), if an HTTP 200 page triggers a blind client-side navigation (`window.location.assign`) while `detectPageAuthStatus` or `mayHydrate` is evaluating during cold Chromium startup, the swallowed `Execution context was destroyed` error can skip the post-settle `latestMainFrameStatus` refresh. Hardening `navigatePage` to retry settle detection when a main-frame navigation is observed mid-check is a clean follow-up.
- **Unmeasured performance targets**: Time-to-first-read (1-minute target), idle daemon RSS watchdog auto-restart (250 MB / sub-100ms target), peak relay memory under concurrent load, and relay latency overhead (20 to 100ms target) are not measured yet.
- **Limits of headless auto-reauth**: CAPTCHA, hCaptcha, and passkey gates block headless password replay via 1Password (`op`) or Bitwarden (`bw`) CLI. Opt-in TOTP recipes still need locked-vault and user-presence handoff testing.

### Hosted profile custody

Before storing signed-in profiles on hosted infrastructure, verify tenant isolation, disk encryption, deletion guarantees, backup rules, relay rate limits, and telemetry headers before launching Always-On Cloud ($29/month).

### Market and launch assumptions

- Compare setup time and daily use against Playwright MCP, Chrome DevTools MCP, Steel, Browserbase, and Kernel during Phase 2 interviews.
- Test willingness to pay separately from open-source adoption before committing to hosted capacity or static IP costs. See [Phase 2](checklist.md#phase-2-public-core-and-pro-connect).
- Confirm domain availability and TLD rules for `HansOn.Hub` (with fallback `hansonhub.*` options if `.hub` is not an active public TLD) and distribution licensing before public launch.
