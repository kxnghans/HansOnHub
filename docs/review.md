# HansOnHub project review and open gaps

Verified fixes (`HH-01` through `HH-16`), open technical gaps, live-tested friction points, and proposed mitigations across the HansOnHub CLI (`hansonhub`), local daemon, browser runtime, Cloudflare relay, Supabase control plane, Guest Console, Executor bridge, Tailscale self-hosting, and public site. Actionable tasks live in [delivery checklist](checklist.md).

## Resolved findings

No P0 defects were confirmed. Sixteen findings and beta readiness items are implemented in source and covered by automated unit tests, real-Chromium E2E tests, and live cross-machine verification.

### HH-01 Profile deletion and Guest Reset disk cleanup

`removeProfileUserDataDirSafe` in [admin-api.ts](../src/server/admin-api.ts) throws `HansonError("INTERNAL_ERROR", ...)` on path escapes or `fs.rmSync` failures instead of swallowing errors. `DELETE /api/profiles/:id` and `POST /api/privacy/reset` confirm Chromium shutdown, remove profile directories before deleting SQLite records, and serialize against concurrent profile launches via `ProfileLifecycleGate`. Verified in [admin-api.test.ts](../tests/unit/server/admin-api.test.ts).

### HH-02 Relay admission cap and upload deadline

[relay/src/index.ts](../relay/src/index.ts) requires a syntactic `Authorization: Bearer` header before acquiring a Durable Object slot (keeping token validation on the local daemon) and supports optional `RELAY_ALLOWED_NODE_ID` pinning. `NodeRelayDO` in [node-relay-do.ts](../relay/src/node-relay-do.ts) enforces per-tier in-flight admission caps (4 on Free Beta Relay, 8 on Pro/Cloud/Team) before reading request bodies (`429 RELAY_BUSY`, `Retry-After: 1`), releases slots in `finally`, and pairs with `readBoundedBodyBytes` in [protocol.ts](../relay/src/protocol.ts) (`408 REQUEST_TIMEOUT`). `NodeRelayClient` enforces an independent local dispatch cap. Verified in [protocol-and-worker.test.ts](../tests/unit/relay/protocol-and-worker.test.ts) and [auth-and-quotas.test.ts](../tests/unit/relay/auth-and-quotas.test.ts).

### HH-03 Buffered relay GET contract

[relay/src/index.ts](../relay/src/index.ts), [relay/src/protocol.ts](../relay/src/protocol.ts), [relay/src/node-relay-do.ts](../relay/src/node-relay-do.ts), and [src/contracts/relay.ts](../src/contracts/relay.ts) narrow buffered relay MCP forwarding to `POST` and `DELETE`, returning a prompt `405` (`METHOD_NOT_ALLOWED`, `Allow: POST, DELETE`, `Cache-Control: no-store`) on `GET` at the Worker edge. Direct local `GET /mcp` SSE remains enabled (`200 text/event-stream`) with immediate header flush in [mcp-http.ts](../src/server/mcp-http.ts). Verified in unit tests, [mvp.test.ts](../tests/e2e/mvp.test.ts), and live probes.

### HH-04 Relay heartbeat timeout and automatic reconnect

[relay-client.ts](../src/cloud/relay-client.ts) tracks `pendingPingTs` across ping intervals. When a ping goes unanswered, the client detaches the stalled socket, clears timers, transitions to `disconnected` (`"Relay heartbeat timed out"`), schedules reconnect, closes the old socket with code `4000`, and ignores events from superseded sockets. Verified in [relay-client.test.ts](../tests/unit/relay/relay-client.test.ts).

### HH-05 Approval refresh keyboard focus preservation

[app.js](../src/dashboard/app.js) tags approval receipt buttons with `data-decision` (`"approve"` or `"deny"`) and preserves keyboard focus on the same request's decision button only when the selected approval ID is unchanged. If the approval disappears or changes status, focus moves to the surviving queue row or `#approval-status-filter`. Verified live in Playwright Chromium against the running daemon and Guest Console.

### HH-06 Multi-tenant per-node relay auth and fair-use quotas

[relay/src/index.ts](../relay/src/index.ts), [relay/src/node-relay-do.ts](../relay/src/node-relay-do.ts), [relay/src/protocol.ts](../relay/src/protocol.ts), and [relay/wrangler.toml](../relay/wrangler.toml) (`compatibility_flags = ["fetch_redirect_error"]`, custom domain `relay.hansonhub.dev`) verify per-node `X-HansonHub-Relay-Secret` tokens via SHA-256 against Supabase `verify_node_relay_token` (bounded 60s TTL, 500-entry positive-only isolate cache, fail-closed errors, plus optional single-secret fallback for local dev) and enforce tier-aware in-memory fair-use quotas (Free: 60 req/min, 4 concurrent, 8 MiB; Pro/Cloud/Team: 240 req/min, 8 concurrent, 16 MiB). Verified in [auth-and-quotas.test.ts](../tests/unit/relay/auth-and-quotas.test.ts) and live cross-machine calls against `https://relay.hansonhub.dev`.

### HH-07 Supabase 0002 hardening, pairing RPCs, and opt-in daemon sync

[0002_beta_hardening_and_pairing.sql](../supabase/migrations/0002_beta_hardening_and_pairing.sql) revokes `ALTER DEFAULT PRIVILEGES` in `public`, scopes every RLS policy strictly `TO authenticated`, protects `nodes.relay_tier` from `authenticated` `INSERT`/`UPDATE`, makes `audit_events` append-only over PostgREST while upgrading `purge_operator_control_data()` to `SECURITY DEFINER` scoped to `auth.uid()`, and adds `issue_node_pairing_token`, `rotate_node_pairing_token`, `verify_node_relay_token` (`service_role` only), and `check_control_plane_health`. Applied live to `hansonhub-qa` and `hansonhub-prod` with 0 Security Advisor ERRORs. [coordinator.ts](../src/cloud/coordinator.ts) wires opt-in `CloudSyncCoordinator` into `DaemonServer` with zero timers or network calls in Guest Mode.

### HH-08 Brand alignment, static site, Hosted Beta Console, and CLI ergonomics

Standardized brand, CLI (`hansonhub`), `HANSONHUB_*` env vars, `X-HansonHub-Relay-Secret`, and `hansonhub.db`. Shipped `hansonhub init --auto`, `hansonhub doctor --fix`, `hansonhub config` with OS Keychain adapters, `hansonhub pair`, `hansonhub service install|uninstall|status [--dry-run]`, `hansonhub update [--check]`, runtime-aware MCP snippets in [onboarding.ts](../src/contracts/onboarding.ts), the modular public site + Three.js Winged-H 3D portal ([site/index.html](../site/index.html), [src/site-3d/winged-portal-scene.ts](../src/site-3d/winged-portal-scene.ts)) deployed live to `https://hansonhub.dev`, cross-OS CI ([ci.yml](../.github/workflows/ci.yml)), and the live Executor app (`tools.hansonhub` + `tools.hansonhub.node.*`).

### HH-09 CDP opener tracking for manual operator tabs

[interceptor.ts](../src/browser/interceptor.ts) adds browser-level CDP target discovery (`Target.setDiscoverTargets` with `Target.getTargets()` fallback) to trace DOM and CDP `openerId`/`openerFrameId` chains plus `Referer` fallback, keeping user-initiated manual tabs open while blocking agent popups including `rel="noopener"`. Verified in [opener-and-pacing.test.ts](../tests/unit/browser/opener-and-pacing.test.ts).

### HH-10 Gentle anti-ban interaction pacing

[pacing.ts](../src/browser/pacing.ts) and [runtime.ts](../src/browser/runtime.ts) add per-`(profileId, origin)` serialized write pacing (`InteractionPacer`, `350ms` default via `HANSONHUB_PACE_MS` or `config.json`, `0` disables) before allowed or validly approved `interact()` calls only, skipping denied and `APPROVAL_REQUIRED` paths. Verified in [opener-and-pacing.test.ts](../tests/unit/browser/opener-and-pacing.test.ts).

### HH-11 Universal per-user MCP OAuth 2.1 + PKCE relay and local zero-trust enforcement

[0003_oauth_and_remote_grants.sql](../supabase/migrations/0003_oauth_and_remote_grants.sql), [relay/src/oauth.ts](../relay/src/oauth.ts), [relay/src/index.ts](../relay/src/index.ts), [relay/src/node-relay-do.ts](../relay/src/node-relay-do.ts), [site/js/console/views.js](../site/js/console/views.js), [mcp-http.ts](../src/server/mcp-http.ts), and [store.ts](../src/core/store.ts) deliver universal per-user MCP OAuth 2.1 + PKCE at `https://relay.hansonhub.dev/mcp` (discovery, `/oauth/register`, `/oauth/token`, consent UI, and 1-click revoke). The Worker verifies SHA-256 OAuth token digests against `verify_oauth_access_token`, strips untrusted external headers, persists `relayTier` across Durable Object hibernation, and attaches verified OAuth headers only inside relay frames. The local daemon ignores OAuth headers on direct loopback HTTP, provisions external OAuth clients with zero initial origin grants, and never reactivates locally revoked clients.

### HH-12 One-command browser pairing (`hansonhub login`)

[login.ts](../src/cli/login.ts), [site/_headers](../site/_headers), and [site/js/console/state.js](../site/js/console/state.js) deliver 1-command browser pairing (`hansonhub login`) over an ephemeral `127.0.0.1` callback server with a single-use `state` nonce, persisting non-secret settings to `config.json` and `relaySecret`/`cloudAccessToken` to the OS keychain. Verified in [login.test.ts](../tests/unit/cli/login.test.ts).

### HH-13 Bidirectional remote origin grants and synced blocked companion origins

[0003_oauth_and_remote_grants.sql](../supabase/migrations/0003_oauth_and_remote_grants.sql), [sanitizer.ts](../src/cloud/sanitizer.ts), [sync.ts](../src/cloud/sync.ts), [coordinator.ts](../src/cloud/coordinator.ts), and [site/js/console/views.js](../site/js/console/views.js) add `node_policies.source` (`local` or `cloud`), `node_blocked_origins`, and updated privacy exports. `CloudSyncCoordinator` pushes blocked companion origins and pulls remote cloud grants and revocations while honoring local client revocations. Verified in [remote-policy-and-blocked-sync.test.ts](../tests/unit/cloud/remote-policy-and-blocked-sync.test.ts).

### HH-14 Optional approval webhook, SSO redirect hints, and release workflow

[approval-webhook.ts](../src/server/approval-webhook.ts) and [config-store.ts](../src/core/config-store.ts) add optional secret-free `approvalWebhookUrl` alerts (HTTPS or loopback HTTP, 3s timeout, `redirect: "error"`, non-blocking). [page-ops.ts](../src/browser/page-ops.ts) enriches blocked redirects targeting known SSO providers or auth paths with `reasonCode: "SSO_REDIRECT_NEEDS_REAUTH"`, `authStatus: "needs_reauth"`, and an operator re-auth hint while staying fail-closed (`ORIGIN_NOT_ALLOWED`). [release.yml](../.github/workflows/release.yml) adds tag-triggered (`v*`) cross-OS binaries, `SHA256SUMS.txt`, and npm OIDC Trusted Publishing.

### HH-15 `@hansonhub/cli` npm packaging, `hansonhub.dev` domains, and cross-OS browser CI hardening

Published `@hansonhub/cli@0.1.0-beta.1` publicly to npm with `bin/hansonhub.cjs` and a slim `--packages external` `dist/cli.js` bundle (`121.8 kB`). Wired custom Cloudflare domains `https://hansonhub.dev` (Pages) and `https://relay.hansonhub.dev` (Workers Relay). Hardened [interceptor.ts](../src/browser/interceptor.ts) (`Target.getTargets()` fast-path) and [page-ops.ts](../src/browser/page-ops.ts) (`getLastBlockedDocument()` checks).

### HH-16 Opt-in `allowedHosts` for private Tailscale Serve HTTPS proxying

[config-store.ts](../src/core/config-store.ts), [http.ts](../src/server/http.ts), and [daemon.ts](../src/server/daemon.ts) add opt-in `allowedHosts` (`config.json` / `HANSONHUB_ALLOWED_HOSTS`, strict bare RFC hostname validation with no wildcards, schemes, or paths) while keeping `Bun.serve` bound strictly to `127.0.0.1` and preserving strict loopback-only `Host` rejection when unset. Verified in [daemon-security.test.ts](../tests/unit/server/daemon-security.test.ts) and live end-to-end against `https://laptop-e7mqckk3.tailbeb795.ts.net:8443/mcp` (authenticated Google Drive read and `ORIGIN_NOT_ALLOWED` block over private Tailscale HTTPS with zero Cloudflare relay).

---

## Open gaps, pain points, and proposed mitigations

Each item is tagged **[Slam dunk]** (clear, low-risk fix ready to build) or **[Needs investigation]** (requires design, measurement, or policy confirmation before building).

### OAuth, relay, and cloud sync reliability

- **OAuth `authorization_endpoint` `#oauth` fragment breaks strict OAuth 2.1 clients [Slam dunk]**: [relay/src/oauth.ts](../relay/src/oauth.ts) advertises `authorization_endpoint: "https://hansonhub.dev/#oauth"`. Strict RFC 6749 Section 3.1 clients (verified live with Executor `apps.importCustom`, HTTP 422) reject URI fragments in authorization endpoints, forcing manual per-node URL + `hsn_` token pasting. **Mitigation:** Serve a fragment-free route (such as `https://hansonhub.dev/oauth` via Cloudflare Pages rewrite/route) that renders or hands off to the consent view, update `OAUTH_AUTHORIZATION_ENDPOINT`, and re-verify 1-click import in Executor, Claude, and Cursor.
- **Stale legacy `workers.dev` `relayUrl` fails silently [Slam dunk]**: Existing local configs pointing at `hansonhub-relay.hansoncreation.workers.dev` fail with Cloudflare error 1042 after custom domain cutover (`relay.hansonhub.dev`). **Mitigation:** Have `hansonhub doctor --fix` probe `relayUrl/health`, auto-migrate known legacy `workers.dev` URLs to `https://relay.hansonhub.dev`, and surface a repair banner in the local Guest Console.
- **Half-configured cloud sync (`relaySecret` without `cloudAccessToken`) [Slam dunk]**: A node can have an active relay WebSocket tunnel while missing `cloudAccessToken` in the OS keychain, so remote MCP works but remote `#console` origin grants never sync down locally. **Mitigation:** Show an explicit sync-gap warning in `hansonhub status`, `doctor`, and both consoles with a direct `hansonhub login` remediation hint.
- **Daemon version constant drift and Supabase `0003` live parity [Slam dunk]**: [daemon.ts](../src/server/daemon.ts) hardcodes `DAEMON_VERSION = "0.1.0"` while `package.json` is `0.1.0-beta.2`, and live QA/Prod `schema_migrations` tracking for [0003_oauth_and_remote_grants.sql](../supabase/migrations/0003_oauth_and_remote_grants.sql) needs explicit verification alongside `0001`/`0002`. **Mitigation:** Read daemon version from `package.json` and run a parity check on QA/Prod migrations before cutting `v0.1.0-beta.2`.
- **Unmeasured live relay load and failover [Needs investigation]**: Measure peak Worker memory, per-node admission capacity under concurrent load, 20 to 100ms relay latency overhead, and reconnect latency across a live Cloudflare Worker restart.

### Account entitlements, cohorts, and Cloudflare cost protection

- **Account-level entitlements, access cohorts, and monthly relay budgets [Slam dunk schema / Needs investigation thresholds]**: `nodes.relay_tier` (`free`, `pro`, `cloud`, `team`) is already column-protected from `authenticated` writes in [0002_beta_hardening_and_pairing.sql](../supabase/migrations/0002_beta_hardening_and_pairing.sql), but `operator_accounts` has no account-level `plan_tier`, `access_cohort` (`developer`, `beta_tester`, `public`), `hosted_relay_enabled` flag, or daily/monthly request budget cap beyond `NodeRelayDO`'s in-memory per-minute burst limit. **Mitigation:** Add migration `0004` with server-managed entitlement columns on `operator_accounts` (ready for Stripe webhook sync) and decide the free-tier monthly relay request cap vs. Pro-only hosted relay policy before public launch so runaway free loops cannot inflate Cloudflare Workers/DO bills.

### Permission UX, session lifecycle, and blind-agent ergonomics

- **All / Some / None client scopes + Protected profile lock [Slam dunk]**: New OAuth and bearer clients start empty (`[]`), forcing separate console trips for every origin. **Mitigation:** Keep default-deny `None` as the starting state, add a 3-option scope selector (**None**, **Some** cherry-pick, **All non-protected** read-only with writes still `approve`) plus a **Protected** flag on sensitive profiles (banking, primary email), and place that selector directly inside first-run Local Guest Console onboarding and the remote OAuth consent screen.
- **Locked vs. Open Browsing profile modes [Slam dunk]**: Requiring manual `hansonhub allow` per domain is essential for signed-in portals but painful for general web research. **Mitigation:** Keep **Locked** (exact-origin allowlist) as the default for authenticated profiles, and add an opt-in **Open Browsing** profile mode (wildcard read-only `*`, writes denied or approval-gated) meant for non-sensitive browsing profiles.
- **Curated SPA companion-origin presets [Slam dunk]**: Live testing on Google Drive generated 12 blocked companion origins (`ssl.gstatic.com`, `drivefrontend-pa.clients6.google.com`, `lh3.google.com`, etc.), and `outlook.live.com` failed with HTTP 500 when its boot JS CDN was blocked. **Mitigation:** Add 1-click curated companion bundles for common portals alongside the existing 1-click blocked-origin allowlist in both consoles.
- **`hansonhub token rotate <client-id>` [Slam dunk]**: Losing a one-time `hsn_` token currently forces creating a new client ID and re-granting every origin policy. **Mitigation:** Add `token rotate` (CLI + Guest Console) to replace the SHA-256 token hash in place while preserving existing policies and audit continuity.
- **Opt-in per-profile auto-launch on authorized `navigate` [Slam dunk]**: Live testing after an idle/restart gap returned `BROWSER_UNAVAILABLE` because detached Chromium was not running. **Mitigation:** Add an opt-in `autoLaunch` boolean per profile so authorized remote MCP `navigate` calls wake the saved Chromium profile automatically instead of failing when the operator is away.
- **Empty `list_profiles` dead end and approval-gated `request_access` [Slam dunk hint / Needs investigation 7th tool]**: When a newly connected client has zero grants, `list_profiles` returns `[]` with no next step. **Mitigation:** Return a direct grant-console hint on empty `list_profiles` immediately, and evaluate an approval-gated `request_access` MCP tool (reusing the existing approval queue + webhook) so blind agents can request a new origin or profile without bypassing default-deny.
- **Attach unmanaged external Chrome profile / CDP and per-origin cookie clear [Slam dunk cookie clear / Needs investigation external CDP]**: Today [admin-api.ts](../src/server/admin-api.ts) only manages profiles inside `HANSONHUB_HOME/profiles/<id>`. **Mitigation:** Add CDP-based per-origin cookie/storage clearing (`Storage.clearDataForOrigin`) from the console/CLI, and design an `unmanaged` attach mode (`hansonhub profile attach <id> --cdp <url>` or `--user-data-dir <path>`) where `profile delete` unlinks cleanly without deleting the user's Chrome directory and respects Chrome's single-process `userDataDir` lock. (Do not attempt Chrome profile merging; keep separate profiles under one daemon.)
- **Push and elicitation approval channels [Needs investigation]**: Remote approval reconciliation works via Supabase polling and optional `approvalWebhookUrl` alerts; evaluate MCP Elicitation, Discord, Telegram, and PWA push notifications for faster interactive approvals.

### Browser runtime, policy edge cases, and security boundaries

- **Generic `interact` failure on hidden or duplicate selectors [Slam dunk]**: Live testing on Wikipedia `#searchInput` (collapsed behind a link at that viewport width) returned generic `INTERNAL_ERROR: Browser interaction failed` after a 5s Playwright timeout, while still consuming the single-use approval. **Mitigation:** Classify Playwright selector timeouts, hidden elements, and strict-mode multi-matches into an actionable non-500 error (`ELEMENT_NOT_INTERACTABLE` / `SELECTOR_AMBIGUOUS`) and consider whether failed pre-action selector resolution should preserve or clearly explain approval consumption.
- **SPA auth shells returning HTTP 200 when auth companion fetches are blocked [Needs investigation]**: Live testing on `console.tailscale.com/admin/machines` returned HTTP 200 `authenticated` because the SPA shell loaded while its blocked auth fetch prevented redirect, and [page-ops.ts](../src/browser/page-ops.ts) also has a fast cold-start client-side redirect race (`Execution context was destroyed`). **Mitigation:** Retry settle detection when a main-frame navigation occurs mid-check and inspect empty/blocked-auth SPA shells more accurately before reporting `authenticated`.
- **Unauthenticated loopback CDP port [Needs investigation]**: Detached Chromium opens an unauthenticated loopback debugging port so HansOnHub can reattach across daemon restarts. Evaluate authenticated local browser control before supporting shared multi-user hosts.
- **Worker-dependent sites, GET side effects, complex portals, and destructive writes [Needs investigation]**: Test worker-heavy sites (currently blocked in agent tabs), evaluate per-path guards for mutating GET routes, test companion grants on OAuth/payment iframes, and define which destructive writes should force live approval even under an `allow` policy.
- **Limits of headless auto-reauth and unmeasured targets [Needs investigation]**: CAPTCHA, hCaptcha, and passkeys block headless password replay via `op`/`bw` CLI (locked-vault and user-presence TOTP testing remains open). Benchmark 1-minute time-to-first-read, 250 MB idle RSS watchdog / sub-100ms restart, and 1 to 5 concurrent session targets before publishing claims.

### Release packaging, cross-OS hardware, Executor hygiene, and hosted custody

- **GitHub tagged binary release and npm OIDC binding [Slam dunk]**: Link `kxnghans/HansOnHub` (`release.yml`) under npm Trusted Publishing on `npmjs.com` and cut the first tagged GitHub release (`v0.1.0-beta.2`) from `main`.
- **Executor Cloudflare account description noise [Slam dunk]**: Clean up Cloudflare account descriptions in Executor so searching `hansonhub` does not surface unrelated Cloudflare API tools.
- **Real macOS, Linux, and fresh Windows hardware checks [Needs investigation]**: Verify physical macOS GUI/Touch ID `LaunchAgent` + Keychain prompts, desktop Linux `systemd --user` + `secret-tool` + no-Chrome cold-start, WSL, containers, and fresh Windows hosts beyond GitHub Actions CI.
- **Hosted profile custody and market validation [Needs investigation]**: Verify tenant isolation, disk encryption, deletion guarantees, backup rules, and unit economics before launching Always-On Cloud ($29/month). Compare setup time and willingness to pay against Playwright MCP, Chrome DevTools MCP, Steel, Browserbase, and Kernel during Phase 2 interviews.
