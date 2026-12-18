# HansOnHub project review and open gaps

Verified fixes (`HH-01` through `HH-30`), open technical gaps, brand alignment gaps, and proposed mitigations across the HansOnHub CLI (`hansonhub`), local daemon, browser runtime, Cloudflare relay, Supabase control plane, Guest Console, Executor bridge, and Custom tunnels. Actionable tasks live in [delivery checklist](checklist.md).

## December 15 sibling audit (Resolved in `v0.1.0-beta.6`)

Reviewed the `feat/hub-global-controls-and-icons` working copy at `b9bdfe1` alongside the cloud working copy at `9930123`. All P1/P2/P3 items below (`HH-42` through `HH-50`, plus the second-pass refinement findings from GPT-6.3 Astra Medium) are resolved in `v0.1.0-beta.6`:

- **HH-42**: Kept site and setting proposal decisions strictly scoped to the requesting client/profile/machine with no silent cross-client fan-out or implicit Hub-wide bulk updates.
- **HH-43**: Switched capability edits to per-client delta patching (`capabilityPatch`), ordered wildcard matching by specificity ahead of recency, added universal 2-letter ccTLD second-level public-suffix protection (`*.co.za`, `*.gov.gh`, etc.), and implemented transactional scope conversion (`convertPolicyScope` + `POST /api/policies/convert-scope` + `convert_node_policy_scope` RPC) preserving `expiresAt` and `actionRules`.
- **HH-44**: Threaded `resolveHansonHome()` into `mcp-stdio.ts`, lowered `MAX_STAGED_CHUNK_BYTES` to `160 KiB` (relay-safe), retained provenance for every existing staged file on disk, failed closed on unowned files for MCP clients, and enforced active origin read authorization (`canReadOrigin`) on listing and chunk reads.
- **HH-45**: Unified upload path normalization (`normalizeUploadStagingPaths`), rejecting conflicting forms and binding the exact structured file list for both approval hashing and execution.
- **HH-46**: Added `resetIdentityUiState()` and forced refreshes on sign-in and QA/Production environment switches so superseded in-flight loads never stall the first render.
- **HH-47**: Aligned macOS `launchd` (`KeepAlive.SuccessfulExit = false`) and Linux `systemd` (`KillMode=process`) templates with clean CLI stop and detached Chromium reattach.
- **HH-48**: Download size rejection coverage verified across unit and Chromium suites; tracked alongside browser CI stability.
- **HH-49**: Added 60-second slow-resource caching (`slowCache`) in `CloudSupabaseAdapter` and raised the background poll interval to 10 seconds.
- **HH-50**: Latched `blockedOpen` disclosure state on search reveal so highlight expiry never closes the section or drops focus.

### Detailed audit log (historical reference)

### P1

#### HH-42 · Proposal decisions change permissions and settings outside the request

The shared portal commits a site decision for the requesting client, then writes the chosen tier for other clients. Its setting handler commits a profile or machine decision and follows it with a Hub-wide update. A failure in the second write leaves the first decision committed while the UI reports a failed save. Keep each decision within its requested scope and make any broader change a separate, explicit operation. Regression coverage should include another client on the same site, another profile, and another machine. [Site decision](../portal/src/App.tsx#L817) · [Setting decision](../portal/src/App.tsx#L876) · [Guest bulk change](../portal/src/adapters/local.ts#L351)

```diff
  await adapter.decideSettingProposal(proposal.id, decision);
- if (decision === "approved") {
-   if (proposal.setting === "autoLaunch") {
-     await adapter.setHubControls({ autoLaunch: proposal.requestedValue });
-   } else if (proposal.setting === "stagingEnabled") {
-     await adapter.setHubControls({ fileStaging: proposal.requestedValue });
-   } else if (proposal.setting === "keepAwake") {
-     await adapter.setHubControls({ keepAwake: proposal.requestedValue });
-   }
- }
```

#### HH-43 · Grouped policy edits overwrite individual client rules

Reviewed rows combine multiple clients' modes and capability rules. The capability editor writes the combined mode and rules to each client, so a scoped edit can change another client's base mode and exceptions. Domain conversion reuses that combined grant, drops expiry, and commits the replacement and source revocations separately. Wildcard lookups also sort overlapping matches by modification time, so editing a broader rule can change which restriction applies. Patch each policy's selected fields, preserve expiry, convert scopes transactionally, and resolve wildcards by documented specificity. [Row aggregation](../portal/src/utils/workspace.ts#L172) · [Capability save and scope conversion](../portal/src/App.tsx#L704) · [Wildcard lookup](../src/core/store.ts#L839)

```diff
- interactMode: row.interactMode,
- actionRules: payload.actionRules,
+ interactMode: matched.interactMode,
+ actionRules: applyCapabilityPatch(matched.actionRules, changedCategories),
```

#### HH-44 · Staged reads differ across transports and lack capture ownership

A real stdio MCP call with a staged fixture returned `INTERNAL_ERROR` because the stdio constructor has no staging home. The maximum raw chunk also fills the Free Relay response budget in base64 before MCP adds JSON framing. The read tool authorizes profile visibility, while staged captures carry no client or origin provenance for applying a narrower read decision. Thread the existing home into stdio, size chunks for the serialized transport envelope, and authorize listing and reads against stored provenance. Exercise the same fixture through stdio, HTTP, and Free Relay. [Stdio constructor](../src/server/mcp-stdio.ts#L11) · [Read tool](../src/server/mcp-tools.ts#L1118) · [Capture storage](../src/browser/staging.ts#L194) · [Chunk size](../src/browser/staging.ts#L350) · [Relay response cap](../relay/src/node-relay-do.ts#L471)

#### HH-45 · Upload approval and execution use different file inputs

Approval hashing and execution use different precedence for legacy and multi-file upload arguments. An approval therefore may bind a different input from the ordered file list used by execution. Normalize upload arguments once, reject conflicting forms, and use the same structured file list for authorization and execution. Cover single-file and multi-file approvals and preserve legacy callers that send one valid form. [Approval binding](../src/browser/page-ops.ts#L1313) · [File selection](../src/browser/page-ops.ts#L1661)

#### HH-46 · Portal identity changes can skip their first refresh

Sign-in and the authenticated environment switch use a refresh that returns early if a load is already in flight. The adapter correctly retires the older response, but that can leave the portal displaying the previous environment or staying on sign-in with no automatic polling. Invalidate the old generation on identity change, start a forced load, and reset stale identity-specific UI state. Cover sign-in and QA/production switching with a delayed preceding load. [Refresh guard](../portal/src/App.tsx#L382) · [Sign-in](../portal/src/App.tsx#L589) · [Environment switch](../portal/src/App.tsx#L1136)

### P2

#### HH-47 · Service-manager behavior differs from CLI stop semantics

The macOS agent uses unconditional `KeepAlive`, so it can restart after a successful operator stop. The Linux unit leaves systemd's default control-group shutdown behavior in effect. Chromium is detached by the launcher but remains in the service group, so stopping the unit can terminate browsers that the daemon expects to reattach. Align launchd's restart condition with the watchdog exit and give managed browsers an explicit lifetime outside the daemon unit. Verify installed stop and recycle on macOS and Linux. [Service templates](../src/cli/service.ts#L117) · [Chromium launcher](../src/browser/launcher.ts#L559) · [Apple launchd](https://developer.apple.com/library/archive/documentation/MacOSX/Conceptual/BPSystemStartup/Chapters/CreatingLaunchdJobs.html) · [systemd KillMode](https://www.freedesktop.org/software/systemd/man/latest/systemd.kill.html)

#### HH-48 · Chromium download size rejection timed out in the full suite

The full Windows suite observed a timeout waiting for a download where the test expected `DOWNLOAD_TOO_LARGE`. The same file passed in isolation. The failing path waits for the response-stage CDP interceptor or native download notification. Instrument those outcomes and confirm repeated small and oversized captures under each CI browser before tuning timeouts. This differs from the prior teardown lock. [Size assertion](../tests/unit/browser/hardening-and-staging.test.ts#L451) · [Response-stage capture](../src/browser/interceptor.ts#L995)

#### HH-49 · Portal polling reloads the full account bundle

A visible signed-in tab can refresh every five seconds. One hosted snapshot requests auth settings, account and machine state, policies, request lists, analytics, and a retention sweep before optional fallback requests. This can reach about 250 requests per minute per tab. Give requests and node status their own polling path, refresh slower resources on demand, and bound and cancel superseded loads. [Poll schedule](../portal/src/App.tsx#L417) · [Hosted snapshot](../portal/src/adapters/cloud.ts#L679)

### P3

#### HH-50 · A blocked search result loses focus when its highlight ends

Selecting a blocked result opens its disclosure via a transient highlight. Clearing that highlight closes the disclosure and can hide the focused result. Keep the disclosure open after keyboard navigation until the user closes it. [Highlight timer](../portal/src/App.tsx#L543) · [Blocked disclosure](../portal/src/components/ProfilePolicies.tsx#L752)

### Verification and prior findings

Lint, root, portal and relay type checks, CLI bundle, standalone Windows executable, npm pack manifest, and Wrangler dry run passed. Fresh Guest and hosted builds matched all six portal files. Both real Chromium E2E tests passed. The first full suite passed 209 of 210 tests after the download timeout. The affected file passed in isolation, and the second full run passed all 210 tests.

The direct policy PATCH, adapter refresh and approval checks, Pending tab behavior, and combobox improvements from the first audit are present. HH-42, HH-43, HH-46, and HH-50 cover distinct paths introduced or exposed by the current UI. Windows Script Host preserved both Unicode fixture paths and forwarded the watchdog exit code. The original Windows SPA teardown ran successfully in this pass.

Executor confirmed the existing beta.5 connection and live relay synchronization. It had zero visible profiles for that client, so authenticated site use, fresh OAuth consent, and full hardware onboarding remain open. Recovery after a lost pairing rotation response or keychain failure also remains open in the [rollout checklist](checklist.md#phase-1-pre-launch-blockers-live-oauth-verification-and-relay-benchmarks).

## Sibling project audit (Resolved in `v0.1.0-beta.4`)

The beta.4 changes below addressed the original reports `HH-32` through `HH-41`. Follow-up findings and remaining verification are in the [December 15 audit](#december-15-sibling-audit).

- **HH-32 (Live relay credential rotation)**: Added `NodeRelayClient.replacePairingSecret` with cumulative redaction and reconnect, called from `DaemonServer` `onSecretRotated` only after keychain persistence succeeds, with scrubbed error auditing on persistence failure.
- **HH-33 (Portal single-flight refresh & generation guards)**: Added `StaleSessionError`, monotonic `sessionGeneration` in [cloud.ts](../portal/src/adapters/cloud.ts), single-flight `refreshSessionOnce` retry on `401`, and `refreshSeqRef` commit guards in [App.tsx](../portal/src/App.tsx).
- **HH-34 (Approval race verification)**: `decideApproval` now sends `&select=id,status` + `Prefer: return=representation`, validates single-row ID/status before emitting telemetry, and triggers a refresh on conflict.
- **HH-35 (Preserve local action rules & expiry)**: Added `SqliteStateStore.updatePolicyTier` + `PATCH /api/policies/:id` preserving existing `actionRules` and `expiresAt`, wired `adapter.updatePolicyTier` into reviewed site edits, displayed `Action: <category>` on scoped proposals, and locked resolved scoped proposal edits.
- **HH-36 (RSS watchdog recycle)**: Propagated `reason: "watchdog"` through daemon shutdown; `HANSONHUB_SERVICE=1` exits with code `75` for OS supervisor restarts while standalone mode respawns cleanly after releasing the port.
- **HH-37 (Windows VBS Unicode launcher)**: Encodes `HansOnHubDaemon.vbs` with UTF-16LE BOM via `encodeServiceDefinition` so non-ASCII paths round-trip cleanly under Windows Script Host.
- **HH-38 (Periodic 14-day history pruning & upload cutoff)**: Scheduled an `.unref()` periodic `pruneExpiredRequests(14)` timer in `DaemonServer` (cleared on stop) and filtered terminal records older than 14 days from cloud upload snapshots.
- **HH-39 (Freeze Pending auto-switch)**: Operator decisions freeze automatic tab switching (`userTouchedTabRef.current = true`), and Pending stays open while resolved rows remain visible.
- **HH-40 (Windows E2E teardown hardening)**: Surfacing daemon stop failures, waiting for test-owned Chromium processes, and retrying transient Windows `EBUSY`/`EPERM`/`ENOTEMPTY` directory removals in [mvp.test.ts](../tests/e2e/mvp.test.ts).
- **HH-41 (Search combobox & focus management)**: Added `role="combobox"`, `aria-activedescendant`, active option `scrollIntoView`, mobile trigger focus restoration in [PortalSearchModal.tsx](../portal/src/components/PortalSearchModal.tsx), and destination focus in [WorkspaceView.tsx](../portal/src/views/WorkspaceView.tsx).

## Resolved findings

### HH-01 through HH-24 (MVP core, relay, OAuth 2.1, staging, and 2-repo split)

- **Profile cleanup, relay admission, buffered GET, heartbeat reconnect, and approval focus (`HH-01` through `HH-05`)**: Serialized profile deletion and Guest Reset disk cleanup (`ProfileLifecycleGate`), pre-body-read Bearer and DO admission caps (`429 RELAY_BUSY`, `408 REQUEST_TIMEOUT`), prompt `405` on buffered relay `GET`, unanswered ping heartbeat timeout reconnect (`4000`), and Guest Console approval keyboard focus preservation.
- **Multi-tenant relay, Supabase hardening, brand alignment, opener tracking, and pacing (`HH-06` through `HH-10`)**: Per-node SHA-256 relay verification via Supabase (`60s` positive isolate cache), forced RLS and pairing RPCs (`0002`), `hansonhub` CLI ergonomics (`init --auto`, `doctor --fix`, `config`, `pair`, `service install`, `update`), CDP target opener tracking preserving manual operator tabs (`HH-09`), and `InteractionPacer` (`350ms` default write pacing, `HH-10`).
- **Universal OAuth 2.1, `login`, bidirectional grants, webhooks, npm packaging, and Tailscale `allowedHosts` (`HH-11` through `HH-16`)**: Universal `/mcp` OAuth 2.1 + PKCE advertising fragment-free `https://hansonhub.dev/oauth`, loopback `hansonhub login`, synced blocked companion origins and remote cloud grants (`0003`), secret-free `approvalWebhookUrl`, `SSO_REDIRECT_NEEDS_REAUTH` hints, `@hansonhub/cli` npm packaging + `v0.1.0-beta.2` GitHub Releases with npm OIDC Trusted Publishing and `SHA256SUMS.txt`, and opt-in `allowedHosts` for private Tailscale Serve HTTPS proxying.
- **SSRF hard-blocking, capped Free Relay, tiered policies, Custom tunnels, browser hardening, staging, and 2-repo split (`HH-17` through `HH-24`)**: Default `SSRF_BLOCKED` on loopback/private ranges, `DAEMON_VERSION` from `package.json`, Supabase `0004` entitlements and monthly relay caps (`429 RELAY_MONTHLY_CAP_EXCEEDED`, `503 NODES_PAUSED`), SQLite v2 tiered `Auto`/`Ask`/`Block` rules with hard-blocked `password_change`/`account_delete`, client scopes, `Protected`/`Open Browsing` profile modes, curated SPA companion presets, `token rotate`, `pause [--resume]`, 1-command `up --tunnel`, opt-in `autoLaunch`, upfront selector diagnostics, CDP `Storage.clearDataForOrigin`, unlink-safe `profile attach`, sandboxed `HANSONHUB_HOME/staging/` (`upload_file`, `capture_download` with header-stage size rejection and SHA-256 receipts), native JS dialogs, waits, scoped popups, zero-raw-color ESLint enforcement, and the clean split into private `kxnghans/hansonhub-cloud`.

### HH-25 through HH-30 (QA candidate hardening)

- **Version-pinned `npx` MCP onboarding and release preflight (`HH-25`, `HH-30`)**: [onboarding.ts](../src/contracts/onboarding.ts) generates durable version-pinned `npx` MCP invocations for one-shot installs, and [release.yml](../.github/workflows/release.yml) runs shared tag/version verification and clean-directory tarball install checks before both GitHub Release and npm publication.
- **Revocable node-secret sync and independent local vs. hosted pause (`HH-26`, `HH-27`)**: Hosted daemon sync runs through `sync_paired_node` with the 30-day revocable pairing secret (`relaySecret`), surviving browser access-token expiry and daemon restarts. Local pause and hosted account pause persist independently so hosted resume never clears a local emergency pause.
- **Idempotent relay usage refunds and per-action policy preservation (`HH-28`, `HH-29`)**: [relay/src/index.ts](../relay/src/index.ts) pairs `reserve_relay_usage` with `release_rejected_relay_usage` so bad credentials, offline nodes, and `RELAY_BUSY` leave monthly quota intact. Partial cloud policy updates in [coordinator.ts](../src/cloud/coordinator.ts) and [store.ts](../src/core/store.ts) preserve existing local per-action rules.
- **HH-31, 5-level cascade, unified React Guest Console, token auto-refresh, idle watchdog, telemetry guardrails, and live relay deploy**: Closed `HH-31` with bounded multi-page snapshot sync (`buildPaginatedCloudSnapshots` / `pushPaginatedMetadataSnapshots`), shipped SQLite v3 4-tier control inheritance (with legacy cascade compatibility) + prompt-injection-safe `request_policy_change` MCP tool & Admin API, embedded the shared MIT Vite + React + TypeScript + Radix portal ([portal/](../portal/)) with the Dec 13 Winged-H Globe mark into [src/dashboard/](../src/dashboard/), added sliding-window pairing-secret rotation (`< 7 days` left) and rotating OAuth 2.1 `refresh_token` grants with replay family revocation, shipped the 250 MB idle RSS watchdog ([watchdog.ts](../src/server/watchdog.ts)), added canonical [telemetry.ts](../src/contracts/telemetry.ts) + ESLint PostHog bans, configured `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` GitHub Actions secrets for [.github/workflows/deploy-relay.yml](../.github/workflows/deploy-relay.yml), deployed `hansonhub-relay` live to `https://relay.hansonhub.dev` (confirmed `grant_types_supported: ["authorization_code","refresh_token"]` and `/health` OK), and cleaned up the Executor Cloudflare account description. Verified with `175/175` unit tests (`eslint`, `tsc`, `dist/cli.js`, `dist/hansonhub.exe`) and cross-viewport visual browser QA.

---

## Open gaps, pain points, and proposed mitigations

Each item is tagged **[Slam dunk]** (clear, low-risk work ready to execute) or **[Needs investigation]** (requires credentials, design, measurement, or hardware verification).

### Auth, live OAuth verification, relay deploy, and benchmarks

- **Live 1-click OAuth import and refresh verification [Needs investigation]**: `https://hansonhub.dev` and `https://relay.hansonhub.dev` (now advertising `authorization_code` + `refresh_token`) are live, and Google + GitHub OAuth + Resend SMTP are enabled in Supabase Auth. Log end-to-end 1-click OAuth import, silent refresh, and remote revoke tests in Executor (`apps.importCustom`), Claude (Custom Connector), and Cursor.
- **Live WebSocket Hibernation and relay load/failover benchmarks [Needs investigation]**: `NodeRelayDO` uses SQLite Durable Objects (`new_sqlite_classes`) and `acceptWebSocket`/`serializeAttachment` hibernation in [node-relay-do.ts](../relay/src/node-relay-do.ts). Confirm live hibernation behavior, peak Worker memory, 6-call `429 RELAY_BUSY` concurrency saturation (4 succeed, 2 return `429`), and live deploy failover reconnect timing.

### Data-plane cloud adapters, approval channels, and ecosystem wrappers

- **BYO cloud upload adapters for Google Drive, iCloud, and S3 [Needs investigation]**: Local sandboxed staging (`upload_file`, `capture_download` with header size checks and SHA-256 receipts) is shipped (`HH-22`), while direct host-to-cloud upload adapters returning a compact `fileId`/storage handle over the relay remain open as a Phase 2 fast-follow.
- **Interactive approval channels and platform wrappers [Needs investigation]**: Remote approval polling plus `approvalWebhookUrl` are live, and the canonical agent skill ([skills/hansonhub/SKILL.md](../skills/hansonhub/SKILL.md)) is shipped. Interactive push channels (MCP Elicitation, Discord, Telegram, PWA push) and thin post-launch marketplace plugin wrappers (`.mcpb`, Claude Code, Antigravity, Cursor, Gemini CLI) remain open.
- **Zero CLI telemetry in v1 [Decision locked]**: CLI telemetry remains off/absent at v1 launch for maximum Show HN trust; opt-out PostHog is deferred until post-launch funnel data is needed.

### Browser runtime, policy edge cases, and security boundaries

- **14-day dogfooding and opt-in `op`/`bw` vault testing [Needs investigation]**: Daily 14-day dogfooding across both hosted relay and private Tailscale Serve, plus locked-vault and user-presence TOTP testing for opt-in 1Password (`op`) and Bitwarden (`bw`) CLI handoff, remain open. CAPTCHA, hCaptcha, and passkeys still require headed human sign-in.
- **Unauthenticated loopback CDP port [Needs investigation]**: Detached Chromium opens an unauthenticated loopback debugging port so HansOnHub can reattach across daemon restarts. Evaluate authenticated local browser control before supporting shared multi-user hosts.
- **Worker-dependent sites, GET side effects, complex portals, and destructive writes [Needs investigation]**: Test worker-heavy sites (currently blocked in agent tabs), evaluate per-path guards for mutating GET routes, test companion grants on OAuth/payment iframes, and refine which destructive writes force live approval even under relaxed rules.
- **Unmeasured runtime targets [Needs investigation]**: Benchmark 1-minute time-to-first-read and 1 to 5 concurrent session targets before publishing claims.

### Cross-OS hardware and hosted custody

- **Real macOS, Linux, and fresh Windows hardware checks [Needs investigation]**: Verify physical macOS GUI/Touch ID `LaunchAgent` + Keychain prompts, desktop Linux `systemd --user` + `secret-tool` + no-Chrome cold-start, WSL, containers, and fresh Windows hosts beyond GitHub Actions CI.
- **Phase 3 reliability and Phase 4 scale [Needs investigation]**: Ship proactive session-health heartbeats (`Healthy`/`Expiring`/`Needs Auth`) and community auth/allowlist recipes in Phase 3; defer any optional Go (`tsnet`) or Rust security sidecar until enterprise demand or runtime profiling requires it. Commercial **HansOn Cloud** ($29/mo) and **HansOn Teams** ($25/seat/mo) custody, isolation, and billing live in private `kxnghans/hansonhub-cloud`.
