# HansOnHub project review and open gaps

Verified fixes (`HH-01` through `HH-30`), open technical gaps, brand alignment gaps, and proposed mitigations across the HansOnHub CLI (`hansonhub`), local daemon, browser runtime, Cloudflare relay, Supabase control plane, Guest Console, Executor bridge, and BYO tunnels. Actionable tasks live in [delivery checklist](checklist.md).

## Sibling project audit

Reviewed `feat/portal-polish-alignment` at `e29f0c0` with `hansonhub-cloud` at `ef563dc`. This report owns the daemon, relay client, and shared portal source findings. The sibling report covers the hosted database, billing, and site. The snippets below are proposed edits.

### P1

#### HH-32 · Pairing rotation leaves the running relay on the old credential

The coordinator replaces its sync credential and the daemon callback persists it to the keychain. The already-running relay client keeps the credential captured at construction and uses it for its next WebSocket handshake. After the control plane replaces the pairing hash and the worker's brief cache clears, a socket drop can leave remote MCP offline while metadata sync stays healthy. This predates the feature branch. [Coordinator](../src/cloud/coordinator.ts#L263) · [Daemon callback](../src/server/daemon.ts#L323) · [Handshake](../src/cloud/relay-client.ts#L303) · [Worker verification](../relay/src/index.ts#L217)

Carry the replacement into the active relay client, update its redaction context, and reconnect with the replacement after checking persistence. Couple this to a recoverable server rotation so a lost response or a failed keychain write cannot strand the node. Verify a reconnect after rotation and repeat with a lost response or failed persistence.

```diff
  onSecretRotated: async (newSecret) => {
    // Persist through the platform keychain.
+   this.relayClient?.replacePairingSecret(newSecret);
  },
```

#### HH-33 · Hosted portal drops sessions and accepts stale refresh results

The React adapter stores a refresh token but clears the session on the first `401`. Its request handler uses mutable environment state after awaiting a response, so a delayed response from a retired environment can clear the active session. The app also commits snapshots in completion order. The older console implements single-flight refresh and guards against retired sessions. The hosted bundle is built from the React adapter, so the legacy tests miss this path. [React request handler](../portal/src/adapters/cloud.ts#L237) · [Environment switch](../portal/src/adapters/cloud.ts#L307) · [Snapshot refresh](../portal/src/App.tsx#L320)

Capture an immutable environment and session generation before each request. Retry once with a single shared refresh for that generation, and invalidate all pending work on sign-out or environment switch. Guard snapshot and error commits with a request sequence. Port the legacy concurrent-refresh and retired-response cases to the React adapter and app.

```diff
- const next = await adapter.loadSnapshot();
- setSnapshot(next);
+ const request = ++refreshRequest.current;
+ const next = await adapter.loadSnapshot();
+ if (request === refreshRequest.current) setSnapshot(next);
```

#### HH-34 · Hosted approval can report a save after a lost race

The PATCH filters pending, unexpired rows, but the adapter never checks whether it changed one. If another operator decides the request first or the request expires during the update, the portal may announce a save and send decision telemetry. [Approval PATCH](../portal/src/adapters/cloud.ts#L910) · [Success handling](../portal/src/App.tsx#L707)

Request a narrow representation and validate the returned ID and status before emitting telemetry or success. Refresh the row on conflict and exercise both an expired approval and a competing decision through the React adapter.

```diff
- await this.supa(
+ const rows = await this.supa<Array<{ id: string; status: string }>>(
    // Keep the pending and expiry predicates, and add &select=id,status.
    {
      method: "PATCH",
+     headers: { Prefer: "return=representation" },
      body: JSON.stringify({ status: decision, decided_at: nowIso }),
    }
  );
+ if (rows?.length !== 1 || rows[0]?.id !== approvalId || rows[0]?.status !== decision) {
+   throw new Error("This approval is no longer pending.");
+ }
  emitPortalEvent("portal_approval_decided", { decision });
```

#### HH-35 · Editing a local policy can drop its action rules and expiry

The reviewed site editor sends a base-tier change through the generic grant endpoint. The request omits the existing action rules and expiry, and the upsert replaces both with defaults. Editing a resolved action-specific proposal also takes the base-tier path. This can extend a time-limited grant and remove restrictions on individual actions. [Reviewed site and proposal handlers](../portal/src/App.tsx#L509) · [Local adapter](../portal/src/adapters/local.ts#L216) · [Policy upsert](../src/core/store.ts#L850)

Use a partial edit of the active policy, preserving both fields when omitted and requiring an explicit re-grant to clear expiry. Show the action category on proposal rows and keep resolved scoped rows read-only until a category-aware editor is available. Verify that changing the base tier preserves existing category rules and the expiry timestamp.

```diff
- await adapter.grantOrigin({ ...target, interactMode });
+ await adapter.updatePolicyTier({ ...target, interactMode });
```

#### HH-36 · The RSS watchdog exits successfully and leaves the node offline

The watchdog invokes regular shutdown. The foreground child exits with code zero, which neither triggers installed Windows and Linux restart-on-failure policies nor relaunches the unsupervised background child. In an isolated CLI run with reported RSS set to 300 MiB, health returned HTTP 200 before the watchdog fired, then the process exited successfully and health became unreachable. [Daemon watchdog](../src/server/daemon.ts#L363) · [Foreground exit](../src/cli/commands.ts#L321) · [Service definitions](../src/cli/service.ts#L184)

Pass a distinct recycle reason through the shutdown path. Restart the standalone daemon after it releases its port, and make service mode signal a restart to the supervisor. Test both paths with an injected RSS reading and confirm that an operator stop exits normally.

```diff
- await this.onRequestStopHook({ stopBrowsers: false });
+ await this.onRequestStopHook({ stopBrowsers: false, reason: "watchdog" });
```

#### HH-37 · The Windows login launcher corrupts non-ASCII paths

The installer embeds the executable and home paths in VBS, then writes it as UTF-8 without a BOM. In a Windows Script Host probe of the generated launcher, a non-ASCII home basename decoded to different characters. The same launcher preserved the path when encoded as UTF-16LE with a BOM. [Launcher generation](../src/cli/service.ts#L149) · [Installer](../src/cli/service.ts#L263)

Reuse the service definition encoder for the VBS bytes. Verify the emitted file with a Unicode home and executable path under Windows Script Host.

```diff
- fs.writeFileSync(plan.launcherPath, plan.launcherContent, { encoding: "utf8", mode: 0o600 });
+ fs.writeFileSync(plan.launcherPath, encodeServiceDefinition({
+   platform: "win32",
+   content: plan.launcherContent,
+ }), { mode: 0o600 });
```

### P2

#### HH-38 · Always-on nodes retain request history past 14 days

The only pruning call runs at daemon start. Read paths mark requests expired, but a daemon that stays up never deletes aging history and can keep publishing it to the hosted control plane. Run the existing transaction periodically on an unreferenced timer, release the timer on shutdown, and exclude past-retention rows before upload. Verify the age boundary with a fixed clock and a node that runs across the cutoff. [Daemon startup](../src/server/daemon.ts#L229) · [SQLite sweep](../src/core/store.ts#L1966) · [Snapshot upload](../src/cloud/coordinator.ts#L453)

#### HH-39 · Pending hides the last decision before confirmation

Optimistic state removes the last proposal from the pending count before the write completes. Automatic tab selection then switches to Reviewed, hiding the saving, saved, and clear-resolved controls. Freeze automatic selection after the operator acts or while resolved items remain visible. Test a delayed save and failed save on the last visible item. [Pending count](../portal/src/App.tsx#L363) · [Automatic tab selection](../portal/src/App.tsx#L426) · [Pending panel](../portal/src/views/WorkspaceView.tsx#L961)

#### HH-40 · Windows E2E teardown can fail on a transient file lock

The full suite returned `EBUSY` while removing the SPA/relay test's temporary home. The same test passed in isolation. Teardown waits a fixed 200 ms before removing the directory and suppresses daemon shutdown errors. Report shutdown failures, wait for the test-owned browser to exit, and retry transient Windows removal errors within a short bound. Git blame traces the cleanup to `707d5a7`. [Teardown](../tests/e2e/mvp.test.ts#L941)

### P3

#### HH-41 · Keyboard search does not keep the active result visible

Arrow keys update an index without exposing the active option or scrolling it into view. Selecting a result scrolls the destination without focusing it. Use combobox semantics with an active option ID, scroll that option into view, and focus the destination or restore focus to the trigger on dismissal. Verify with keyboard navigation and a screen reader. [Search key handling](../portal/src/components/PortalSearchModal.tsx#L360) · [Result options](../portal/src/components/PortalSearchModal.tsx#L494) · [Destination scroll](../portal/src/views/WorkspaceView.tsx#L249)

### Verification

Lint, root/portal/relay typechecks, CLI build, and both portal builds passed. The generated local and hosted portal files matched the checked-in assets. The first full test run returned 179 passed and one Windows teardown failure. The affected test passed in isolation and the second full run passed all 180 tests.

Executor reached the linked node, reported an active relay and recent metadata sync, and returned `browser_stopped` for its visible profile. Fresh provider consent and authenticated browser use remain open.

## Resolved findings

### HH-01 through HH-24 (MVP core, relay, OAuth 2.1, staging, and 2-repo split)

- **Profile cleanup, relay admission, buffered GET, heartbeat reconnect, and approval focus (`HH-01` through `HH-05`)**: Serialized profile deletion and Guest Reset disk cleanup (`ProfileLifecycleGate`), pre-body-read Bearer and DO admission caps (`429 RELAY_BUSY`, `408 REQUEST_TIMEOUT`), prompt `405` on buffered relay `GET`, unanswered ping heartbeat timeout reconnect (`4000`), and Guest Console approval keyboard focus preservation.
- **Multi-tenant relay, Supabase hardening, brand alignment, opener tracking, and pacing (`HH-06` through `HH-10`)**: Per-node SHA-256 relay verification via Supabase (`60s` positive isolate cache), forced RLS and pairing RPCs (`0002`), `hansonhub` CLI ergonomics (`init --auto`, `doctor --fix`, `config`, `pair`, `service install`, `update`), CDP target opener tracking preserving manual operator tabs (`HH-09`), and `InteractionPacer` (`350ms` default write pacing, `HH-10`).
- **Universal OAuth 2.1, `login`, bidirectional grants, webhooks, npm packaging, and Tailscale `allowedHosts` (`HH-11` through `HH-16`)**: Universal `/mcp` OAuth 2.1 + PKCE advertising fragment-free `https://hansonhub.dev/oauth`, loopback `hansonhub login`, synced blocked companion origins and remote cloud grants (`0003`), secret-free `approvalWebhookUrl`, `SSO_REDIRECT_NEEDS_REAUTH` hints, `@hansonhub/cli` npm packaging + `v0.1.0-beta.2` GitHub Releases with npm OIDC Trusted Publishing and `SHA256SUMS.txt`, and opt-in `allowedHosts` for private Tailscale Serve HTTPS proxying.
- **SSRF hard-blocking, capped Free Relay, tiered policies, BYO tunnels, browser hardening, staging, and 2-repo split (`HH-17` through `HH-24`)**: Default `SSRF_BLOCKED` on loopback/private ranges, `DAEMON_VERSION` from `package.json`, Supabase `0004` entitlements and monthly relay caps (`429 RELAY_MONTHLY_CAP_EXCEEDED`, `503 NODES_PAUSED`), SQLite v2 tiered `Auto`/`Ask`/`Block` rules with hard-blocked `password_change`/`account_delete`, client scopes, `Protected`/`Open Browsing` profile modes, curated SPA companion presets, `token rotate`, `pause [--resume]`, 1-command `up --tunnel`, opt-in `autoLaunch`, upfront selector diagnostics, CDP `Storage.clearDataForOrigin`, unlink-safe `profile attach`, sandboxed `HANSONHUB_HOME/staging/` (`upload_file`, `capture_download` with header-stage size rejection and SHA-256 receipts), native JS dialogs, waits, scoped popups, zero-raw-color ESLint enforcement, and the clean split into private `kxnghans/hansonhub-cloud`.

### HH-25 through HH-30 (QA candidate hardening)

- **Version-pinned `npx` MCP onboarding and release preflight (`HH-25`, `HH-30`)**: [onboarding.ts](../src/contracts/onboarding.ts) generates durable version-pinned `npx` MCP invocations for one-shot installs, and [release.yml](../.github/workflows/release.yml) runs shared tag/version verification and clean-directory tarball install checks before both GitHub Release and npm publication.
- **Revocable node-secret sync and independent local vs. hosted pause (`HH-26`, `HH-27`)**: Hosted daemon sync runs through `sync_paired_node` with the 30-day revocable pairing secret (`relaySecret`), surviving browser access-token expiry and daemon restarts. Local pause and hosted account pause persist independently so hosted resume never clears a local emergency pause.
- **Idempotent relay usage refunds and per-action policy preservation (`HH-28`, `HH-29`)**: [relay/src/index.ts](../relay/src/index.ts) pairs `reserve_relay_usage` with `release_rejected_relay_usage` so bad credentials, offline nodes, and `RELAY_BUSY` leave monthly quota intact. Partial cloud policy updates in [coordinator.ts](../src/cloud/coordinator.ts) and [store.ts](../src/core/store.ts) preserve existing local per-action rules.
- **HH-31, 5-level cascade, unified React Guest Console, token auto-refresh, idle watchdog, telemetry guardrails, and live relay deploy**: Closed `HH-31` with bounded multi-page snapshot sync (`buildPaginatedCloudSnapshots` / `pushPaginatedMetadataSnapshots`), shipped SQLite v3 5-level deny-wins policy cascade + prompt-injection-safe `request_policy_change` MCP tool & Admin API, embedded the shared MIT Vite + React + TypeScript + Radix portal ([portal/](../portal/)) with the Dec 13 Winged-H Globe mark into [src/dashboard/](../src/dashboard/), added sliding-window pairing-secret rotation (`< 7 days` left) and rotating OAuth 2.1 `refresh_token` grants with replay family revocation, shipped the 250 MB idle RSS watchdog ([watchdog.ts](../src/server/watchdog.ts)), added canonical [telemetry.ts](../src/contracts/telemetry.ts) + ESLint PostHog bans, configured `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` GitHub Actions secrets for [.github/workflows/deploy-relay.yml](../.github/workflows/deploy-relay.yml), deployed `hansonhub-relay` live to `https://relay.hansonhub.dev` (confirmed `grant_types_supported: ["authorization_code","refresh_token"]` and `/health` OK), and cleaned up the Executor Cloudflare account description. Verified with `175/175` unit tests (`eslint`, `tsc`, `dist/cli.js`, `dist/hansonhub.exe`) and cross-viewport visual browser QA.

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
