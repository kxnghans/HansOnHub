# HansOnHub project review and open gaps

Verified fixes (`HH-01` through `HH-24`), open technical gaps, and proposed mitigations across the HansOnHub CLI (`hansonhub`), local daemon, browser runtime, Cloudflare relay, Supabase control plane, Guest Console, Executor bridge, BYO tunnels, and public site. Actionable tasks live in [delivery checklist](checklist.md).

## Resolved findings

No P0 defects were confirmed. Twenty-four findings and readiness items are implemented in source and verified by automated checks (`bun run test:unit`: 169 pass, 0 fail, 2,420 assertions across 35 files; `bun run test:e2e`: 2 pass, 0 fail, 243 assertions; `bun run lint`: 0 errors, 0 warnings; `bun scripts/check-css-tokens.mjs`: 0 raw-color violations across 6 CSS files; `tsc --noEmit` on root and `relay/`; `wrangler deploy --dry-run`; and live QA/Prod Supabase checks).

### HH-01 Profile deletion and Guest Reset disk cleanup

`removeProfileUserDataDirSafe` in [admin-api.ts](../src/server/admin-api.ts) throws `HansonError("INTERNAL_ERROR", ...)` on path escapes or `fs.rmSync` failures instead of swallowing errors. `DELETE /api/profiles/:id` and `POST /api/privacy/reset` confirm Chromium shutdown, remove managed profile directories before deleting SQLite records, and serialize against concurrent profile launches via `ProfileLifecycleGate`. Verified in [admin-api.test.ts](../tests/unit/server/admin-api.test.ts).

### HH-02 Relay admission cap and upload deadline

[relay/src/index.ts](../relay/src/index.ts) requires a syntactic `Authorization: Bearer` header before acquiring a Durable Object slot (keeping token validation on the local daemon) and supports optional `RELAY_ALLOWED_NODE_ID` pinning. `NodeRelayDO` in [node-relay-do.ts](../relay/src/node-relay-do.ts) enforces per-tier in-flight admission caps (4 on Free Relay, 8 on Relay/Pro/Cloud/Team/Enterprise) before reading request bodies (`429 RELAY_BUSY`, `Retry-After: 1`), releases slots in `finally`, and pairs with `readBoundedBodyBytes` in [protocol.ts](../relay/src/protocol.ts) (`408 REQUEST_TIMEOUT`). `NodeRelayClient` enforces an independent local dispatch cap. Verified in [protocol-and-worker.test.ts](../tests/unit/relay/protocol-and-worker.test.ts) and [auth-and-quotas.test.ts](../tests/unit/relay/auth-and-quotas.test.ts).

### HH-03 Buffered relay GET contract

[relay/src/index.ts](../relay/src/index.ts), [relay/src/protocol.ts](../relay/src/protocol.ts), [relay/src/node-relay-do.ts](../relay/src/node-relay-do.ts), and [src/contracts/relay.ts](../src/contracts/relay.ts) narrow buffered relay MCP forwarding to `POST` and `DELETE`, returning a prompt `405` (`METHOD_NOT_ALLOWED`, `Allow: POST, DELETE`, `Cache-Control: no-store`) on `GET` at the Worker edge. Direct local `GET /mcp` SSE remains enabled (`200 text/event-stream`) with immediate header flush in [mcp-http.ts](../src/server/mcp-http.ts). Verified in unit tests, [mvp.test.ts](../tests/e2e/mvp.test.ts), and live probes.

### HH-04 Relay heartbeat timeout and automatic reconnect

[relay-client.ts](../src/cloud/relay-client.ts) tracks `pendingPingTs` across ping intervals. When a ping goes unanswered, the client detaches the stalled socket, clears timers, transitions to `disconnected` (`"Relay heartbeat timed out"`), schedules reconnect, closes the old socket with code `4000`, and ignores events from superseded sockets. Verified in [relay-client.test.ts](../tests/unit/relay/relay-client.test.ts).

### HH-05 Approval refresh keyboard focus preservation

[app.js](../src/dashboard/app.js) tags approval receipt buttons with `data-decision` (`"approve"` or `"deny"`) and preserves keyboard focus on the same request's decision button only when the selected approval ID is unchanged. If the approval disappears or changes status, focus moves to the surviving queue row or `#approval-status-filter`. Verified live in Playwright Chromium against the running daemon and Guest Console.

### HH-06 Multi-tenant per-node relay auth and fair-use quotas

[relay/src/index.ts](../relay/src/index.ts), [relay/src/node-relay-do.ts](../relay/src/node-relay-do.ts), [relay/src/protocol.ts](../relay/src/protocol.ts), and [relay/wrangler.toml](../relay/wrangler.toml) (`compatibility_flags = ["fetch_redirect_error"]`, custom domain `relay.hansonhub.dev`) verify per-node `X-HansonHub-Relay-Secret` tokens via SHA-256 against Supabase `verify_node_relay_token` (bounded 60s TTL, 500-entry positive-only isolate cache, fail-closed errors, plus optional single-secret fallback for local dev) and enforce tier-aware in-memory fair-use quotas. Verified in [auth-and-quotas.test.ts](../tests/unit/relay/auth-and-quotas.test.ts) and live cross-machine calls against `https://relay.hansonhub.dev`.

### HH-07 Supabase 0002 hardening, pairing RPCs, and opt-in daemon sync

[0002_beta_hardening_and_pairing.sql](../supabase/migrations/0002_beta_hardening_and_pairing.sql) revokes `ALTER DEFAULT PRIVILEGES` in `public`, scopes every RLS policy strictly `TO authenticated`, protects `nodes.relay_tier` from `authenticated` `INSERT`/`UPDATE`, makes `audit_events` append-only over PostgREST while upgrading `purge_operator_control_data()` to `SECURITY DEFINER` scoped to `auth.uid()`, and adds `issue_node_pairing_token`, `rotate_node_pairing_token`, `verify_node_relay_token` (`service_role` only), and `check_control_plane_health`. Applied live to `hansonhub-qa` and `hansonhub-prod` with 0 Security Advisor ERRORs. [coordinator.ts](../src/cloud/coordinator.ts) wires opt-in `CloudSyncCoordinator` into `DaemonServer` with zero timers or network calls in Guest Mode.

### HH-08 Brand alignment, static site, Control Portal foundation, and CLI ergonomics

Standardized brand, CLI (`hansonhub`), `HANSONHUB_*` env vars, `X-HansonHub-Relay-Secret`, and `hansonhub.db`. Shipped `hansonhub init --auto`, `hansonhub doctor --fix`, `hansonhub config` with OS Keychain adapters, `hansonhub pair`, `hansonhub service install|uninstall|status [--dry-run]`, `hansonhub update [--check]`, runtime-aware MCP snippets in [onboarding.ts](../src/contracts/onboarding.ts), the modular public site and Three.js Winged-H 3D portal ([site/index.html](../site/index.html), [src/site-3d/winged-portal-scene.ts](../src/site-3d/winged-portal-scene.ts)) deployed live to `https://hansonhub.dev`, cross-OS CI ([ci.yml](../.github/workflows/ci.yml)), and the live Executor app (`tools.hansonhub` + `tools.hansonhub.node.*`).

### HH-09 CDP opener tracking for manual operator tabs

[interceptor.ts](../src/browser/interceptor.ts) adds browser-level CDP target discovery (`Target.setDiscoverTargets` with `Target.getTargets()` fallback) to trace DOM and CDP `openerId`/`openerFrameId` chains plus `Referer` fallback, keeping user-initiated manual tabs open while blocking unapproved agent popups including `rel="noopener"`. Verified in [opener-and-pacing.test.ts](../tests/unit/browser/opener-and-pacing.test.ts).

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

Published `@hansonhub/cli@0.1.0-beta.1` publicly to npm with `bin/hansonhub.cjs` and a slim `--packages external` `dist/cli.js` bundle (`121.8 kB` on `0.1.0-beta.1`; `0.1.0-beta.2` packs 5 files at `145.1 kB` compressed). Wired custom Cloudflare domains `https://hansonhub.dev` (Pages) and `https://relay.hansonhub.dev` (Workers Relay). Hardened [interceptor.ts](../src/browser/interceptor.ts) (`Target.getTargets()` fast-path) and [page-ops.ts](../src/browser/page-ops.ts) (`getLastBlockedDocument()` checks).

### HH-16 Opt-in `allowedHosts` for private Tailscale Serve HTTPS proxying

[config-store.ts](../src/core/config-store.ts), [http.ts](../src/server/http.ts), and [daemon.ts](../src/server/daemon.ts) add opt-in `allowedHosts` (`config.json` / `HANSONHUB_ALLOWED_HOSTS`, strict bare RFC hostname validation with no wildcards, schemes, or paths) while keeping `Bun.serve` bound strictly to `127.0.0.1` and preserving strict loopback-only `Host` rejection when unset. Verified in [daemon-security.test.ts](../tests/unit/server/daemon-security.test.ts) and live end-to-end against `https://laptop-e7mqckk3.tailbeb795.ts.net:8443/mcp`.

### HH-17 Default SSRF hard-blocking and daemon version alignment

[schemas.ts](../src/contracts/schemas.ts) and [policy.ts](../src/core/policy.ts) hard-block loopback (`localhost`, `127.0.0.1`, `[::1]`), `0.0.0.0`, RFC 1918 private networks, link-local ranges, ULA IPv6, and IPv4-mapped IPv6 origins with `SSRF_BLOCKED` by default, reserving explicit `HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1` opt-in for local dev and E2E tests. [daemon.ts](../src/server/daemon.ts) and [mcp-tools.ts](../src/server/mcp-tools.ts) source `DAEMON_VERSION` and the MCP server version directly from [package.json](../package.json). Verified in [policy.test.ts](../tests/unit/core/policy.test.ts) and [mvp.test.ts](../tests/e2e/mvp.test.ts).

### HH-18 Fragment-free OAuth endpoint, Supabase 0004 entitlements, and capped Free Relay

[relay/src/oauth.ts](../relay/src/oauth.ts) advertises fragment-free `https://hansonhub.dev/oauth` backed by Cloudflare Pages' native SPA fallback (no `404.html` and no `_redirects` `/index.html` rules, avoiding Pretty URLs `308` redirects). [0004_entitlements_and_relay_caps.sql](../supabase/migrations/0004_entitlements_and_relay_caps.sql) is applied live to both `hansonhub-qa` (`mlsvewqfkhqfktwiaebn`) and `hansonhub-prod` (`apunsfabsndizoedcbuv`) with 0 Security Advisor ERRORs, adding column-protected entitlement, cohort, monthly budget, and pause columns on `operator_accounts`, `set_operator_nodes_paused(boolean)` (`SECURITY DEFINER`, `authenticated`), `record_and_check_relay_usage(text)` (`SECURITY DEFINER`, `service_role` only, UTC month rollover), and updated `export_operator_privacy_data()`. [relay/src/protocol.ts](../relay/src/protocol.ts) and [relay/src/index.ts](../relay/src/index.ts) enforce `2 MiB` Free payload caps (`RELAY_FREE_MAX_BODY_BYTES`), `1,000` calls/month (`429 RELAY_MONTHLY_CAP_EXCEEDED` with `Retry-After` and `"Get HansOn Relay"` hint), and `503 NODES_PAUSED`, plus `relay` and `enterprise` tier limits. Verified in [oauth-and-discovery.test.ts](../tests/unit/relay/oauth-and-discovery.test.ts), [auth-and-quotas.test.ts](../tests/unit/relay/auth-and-quotas.test.ts), and [migration.test.ts](../tests/unit/cloud/migration.test.ts).

### HH-19 Tiered Auto/Ask/Block policies, client scopes, profile modes, and curated SPA presets

[presets.ts](../src/contracts/presets.ts), [db.ts](../src/core/db.ts), [store.ts](../src/core/store.ts), [policy.ts](../src/core/policy.ts), [admin-api.ts](../src/server/admin-api.ts), and [mcp-tools.ts](../src/server/mcp-tools.ts) add the v2 SQLite schema with idempotent migrations, global defaults plus per-domain and per-action `auto`/`ask`/`block` overrides, hard-blocked `password_change` and `account_delete`, the non-escalation invariant, `none`/`some`/`all_non_protected` client scopes, `Protected` profile locks, `locked` vs. `open_browsing` profile modes, curated SPA companion presets (Google Drive, Outlook/M365, GitHub, Notion), and an actionable console/CLI grant hint when `list_profiles` returns empty. Verified in [tiered-policy-and-migrations.test.ts](../tests/unit/core/tiered-policy-and-migrations.test.ts) and [phase1-and-2-endpoints.test.ts](../tests/unit/server/phase1-and-2-endpoints.test.ts).

### HH-20 CLI reliability, token rotation, 1-command BYO tunnels, and global pause sync

[tunnel.ts](../src/cli/tunnel.ts), [args.ts](../src/cli/args.ts), [doctor.ts](../src/cli/doctor.ts), [commands.ts](../src/cli/commands.ts), [config.ts](../src/cloud/config.ts), [sync.ts](../src/cloud/sync.ts), [coordinator.ts](../src/cloud/coordinator.ts), and [admin-api.ts](../src/server/admin-api.ts) ship `token rotate` (`POST /api/clients/:id/rotate`), `up --tunnel tailscale|cloudflared|ngrok` and `--public-url` (auto-registering `allowedHosts`), `pause [--resume]` (`POST /api/pause` + `pullAccountPauseState` remote reconciliation + `NODES_PAUSED` enforcement), `doctor --fix` and `status` `/health` probing with legacy `workers.dev` migration, and `detectCloudSyncGap` warnings when `relaySecret` is active without `cloudAccessToken`. Verified in [doctor.test.ts](../tests/unit/cli/doctor.test.ts), [reliability-and-tunnels.test.ts](../tests/unit/cli/reliability-and-tunnels.test.ts), and [coordinator.test.ts](../tests/unit/cloud/coordinator.test.ts).

### HH-21 Browser hardening: opt-in `autoLaunch`, upfront selector diagnostics, SPA settle retries, and CDP storage clear

[runtime.ts](../src/browser/runtime.ts), [launcher.ts](../src/browser/launcher.ts), [page-ops.ts](../src/browser/page-ops.ts), and [admin-api.ts](../src/server/admin-api.ts) add opt-in per-profile `autoLaunch` on authorized `navigate`, upfront `ELEMENT_NOT_INTERACTABLE` and `SELECTOR_AMBIGUOUS` diagnostics without burning single-use approvals, `Execution context was destroyed` settle retry, blocked-auth empty SPA shell `needs_reauth` detection, CDP `Storage.clearDataForOrigin` (`profile clear-cookies` / `POST /api/profiles/:id/clear-cookies`), and loopback unmanaged external Chrome attach/detach (`profile attach` / `POST /api/profiles/attach`, unlink-safe on delete and Guest Reset). Verified in [hardening-and-staging.test.ts](../tests/unit/browser/hardening-and-staging.test.ts).

### HH-22 Sandboxed local staging (`upload_file`, `capture_download`), dialogs, waits, and scoped popups

[staging.ts](../src/browser/staging.ts), [paths.ts](../src/contracts/paths.ts), [interceptor.ts](../src/browser/interceptor.ts), [tab-manager.ts](../src/browser/tab-manager.ts), [page-ops.ts](../src/browser/page-ops.ts), and [mcp-tools.ts](../src/server/mcp-tools.ts) add opt-in per-profile `HANSONHUB_HOME/staging/` with traversal and symlink guards for `upload_file` and bounded `capture_download` with streaming SHA-256 receipts (downloads outside a scoped capture window stay cancelled fail-closed), native JS dialog arming/queuing, `wait` primitives, and policy-scoped popup tracking (`popupIndex`) behind a `maxRedirects: 0` pre-page popup guard. Verified in [hardening-and-staging.test.ts](../tests/unit/browser/hardening-and-staging.test.ts).

### HH-23 Production Control Portal, standalone `/signin`, Supabase `site-assets` WebP buckets, and 3D/motion polish

[site/index.html](../site/index.html), [site/_headers](../site/_headers), [site/js/main.js](../site/js/main.js), [site/js/console/views.js](../site/js/console/views.js), [site/js/assets.js](../site/js/assets.js), [site/js/motion.js](../site/js/motion.js), [src/site-3d/winged-portal-scene.ts](../src/site-3d/winged-portal-scene.ts), [src/site-3d/tokens-bridge.ts](../src/site-3d/tokens-bridge.ts), and [src/dashboard/app.js](../src/dashboard/app.js) ship production framing with standalone `/signin` and the lazy-loaded 5-pillar Control Portal (**Sites & Profiles**, **Nodes & Tunnels**, **AI Clients**, **Activity & Approvals**, **Usage & Billing** with live relay meter, **Get HansOn Relay** CTA, and top-bar **Pause All Nodes** kill switch), serve brand WebP/SVG assets from public `site-assets` buckets on QA and Prod Supabase Storage (all 6 URLs verified HTTP 200), lazy-load `site/js/vendor/vault-3d.js` strictly on `#home` with polite GPU pausing, and remove dead `.signal-scene` code and 6.78 MB of unused PNG artwork.

### HH-24 Global CSS token audit and UI ESLint enforcement

[scripts/check-css-tokens.mjs](../scripts/check-css-tokens.mjs), [eslint.config.mjs](../eslint.config.mjs), and [site/css/tokens.css](../site/css/tokens.css) enforce zero raw hex, `rgb()`/`rgba()`, `hsl()`/`hsla()`, named color literals, and hardcoded remote asset URLs outside exempted token, theme, icon, and asset modules. Verified across the full repo (`bun run lint`: 0 errors, 0 warnings; `bun scripts/check-css-tokens.mjs`: 6 CSS files checked, 0 violations; `bun run test:unit`: 169 pass, 0 fail, 2,420 assertions; `bun run test:e2e`: 2 pass, 0 fail, 243 assertions).

---

## Open gaps, pain points, and proposed mitigations

Each item is tagged **[Slam dunk]** (clear, low-risk work ready to execute) or **[Needs investigation]** (requires credentials, design, measurement, or hardware verification).

### Auth, live OAuth verification, and relay benchmarks

- **Google OAuth Web Client ID/Secret in Google Cloud Console [Slam dunk / External credential]**: QA and Prod Supabase Auth have `site_url: https://hansonhub.dev`, loopback/production redirect allowlists, and `external_email_enabled: true`, while `external_google_enabled` remains `false` because no HansOnHub Web OAuth 2.0 Client ID/Secret exists in Google Cloud Console yet. **Mitigation:** Create a Google Cloud Web Application OAuth client authorizing `https://apunsfabsndizoedcbuv.supabase.co/auth/v1/callback` and `https://mlsvewqfkhqfktwiaebn.supabase.co/auth/v1/callback`, store credentials securely, and enable Google Sign-In in QA and Prod Supabase Auth.
- **Live 1-click OAuth import verification after deploy [Slam dunk]**: Fragment-free `https://hansonhub.dev/oauth` (served with HTTP `200` via Cloudflare Pages' native SPA fallback) is implemented and unit-tested (`HH-18`), but live 1-click import in Executor `apps.importCustom`, Claude, and Cursor still needs end-to-end verification once the updated Worker (`relay/`) and Pages (`site/`) deploy.
- **Unmeasured live relay load and failover [Needs investigation]**: Measure peak Worker memory, per-node admission capacity under concurrent load, 20 to 100ms relay latency overhead, and reconnect latency across a live Cloudflare Worker restart.

### Data-plane cloud adapters, approval channels, billing, and telemetry

- **BYO cloud upload adapters for Google Drive, iCloud, and S3 [Needs investigation]**: Local sandboxed staging (`upload_file`, `capture_download` with streaming SHA-256 receipts) is shipped (`HH-22`), while direct host-to-cloud upload adapters (pushing captured files straight from `HANSONHUB_HOME/staging/` to user-owned Google Drive, iCloud, or S3 and returning a compact `fileId`/storage handle) remain open.
- **Approval-gated `request_access` tool and push/elicitation channels [Needs investigation]**: Empty `list_profiles` now prints a console/CLI grant hint (`HH-19`), and remote approval polling plus `approvalWebhookUrl` are live. Evaluating an approval-gated `request_access` MCP tool (strictly unable to self-upgrade policy) and interactive push channels (MCP Elicitation, Discord, Telegram, PWA push) remains open.
- **Stripe billing and opt-out PostHog CLI telemetry [Needs investigation]**: `operator_accounts` has server-managed entitlement and quota columns (`HH-18`), and the Control Portal renders live usage and **Get HansOn Relay** CTAs (`HH-23`), while live Stripe webhook sync ($15/month **HansOn Relay**) and disclosed 1-toggle opt-out PostHog telemetry (zero URLs, zero PII) remain open.

### Browser runtime, policy edge cases, and security boundaries

- **14-day dogfooding and opt-in `op`/`bw` vault testing [Needs investigation]**: Daily 14-day dogfooding across both hosted relay and private Tailscale Serve, plus locked-vault and user-presence TOTP testing for opt-in 1Password (`op`) and Bitwarden (`bw`) CLI handoff, remain open. CAPTCHA, hCaptcha, and passkeys still require headed human sign-in.
- **Unauthenticated loopback CDP port [Needs investigation]**: Detached Chromium opens an unauthenticated loopback debugging port so HansOnHub can reattach across daemon restarts. Evaluate authenticated local browser control before supporting shared multi-user hosts.
- **Worker-dependent sites, GET side effects, complex portals, and destructive writes [Needs investigation]**: Test worker-heavy sites (currently blocked in agent tabs), evaluate per-path guards for mutating GET routes, test companion grants on OAuth/payment iframes, and refine which destructive writes force live approval even under relaxed rules.
- **Unmeasured runtime targets [Needs investigation]**: Benchmark 1-minute time-to-first-read, 250 MB idle RSS watchdog / sub-100ms restart, and 1 to 5 concurrent session targets before publishing claims.

### Release packaging, cross-OS hardware, Executor hygiene, and hosted custody

- **GitHub tagged binary release and npm OIDC binding [Slam dunk]**: Link `kxnghans/HansOnHub` (`release.yml`) under npm Trusted Publishing on `npmjs.com` and cut the first tagged GitHub release (`v0.1.0-beta.2`) from `main`.
- **Executor Cloudflare account description noise [Slam dunk]**: Clean up Cloudflare account descriptions in Executor so searching `hansonhub` does not surface unrelated Cloudflare API tools.
- **Real macOS, Linux, and fresh Windows hardware checks [Needs investigation]**: Verify physical macOS GUI/Touch ID `LaunchAgent` + Keychain prompts, desktop Linux `systemd --user` + `secret-tool` + no-Chrome cold-start, WSL, containers, and fresh Windows hosts beyond GitHub Actions CI.
- **Hosted profile custody, Phase 3 reliability, and Phase 4 scale [Needs investigation]**: Build the idle RSS watchdog and proactive session-health heartbeats (`Healthy`/`Expiring`/`Needs Auth`), verify tenant isolation, disk encryption, deletion guarantees, backup rules, and unit economics before launching Always-On Cloud ($29/month), compare setup time and willingness to pay against Playwright MCP, Chrome DevTools MCP, Steel, Browserbase, and Kernel, and defer Team Governance ($25/seat/month) and any optional Go (`tsnet`) or Rust sidecar until demand or profiling requires them.
