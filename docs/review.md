# HansOnHub project review and open gaps

Verified fixes (`HH-01` through `HH-30`), open technical gaps, brand alignment gaps, and proposed mitigations across the HansOnHub CLI (`hansonhub`), local daemon, browser runtime, Cloudflare relay, Supabase control plane, Guest Console, Executor bridge, and BYO tunnels. Actionable tasks live in [delivery checklist](checklist.md).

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
- **HH-31, 5-level cascade, unified React Guest Console, token auto-refresh, idle watchdog, telemetry guardrails, and relay CI**: Closed `HH-31` with bounded multi-page snapshot sync (`buildPaginatedCloudSnapshots` / `pushPaginatedMetadataSnapshots`), shipped SQLite v3 5-level deny-wins policy cascade + prompt-injection-safe `request_policy_change` MCP tool & Admin API, embedded the shared MIT Vite + React + TypeScript + Radix portal ([portal/](../portal/)) with the Dec 13 Winged-H Globe mark into [src/dashboard/](../src/dashboard/), added sliding-window pairing-secret rotation (`< 7 days` left) and rotating OAuth 2.1 `refresh_token` grants with replay family revocation, shipped the 250 MB idle RSS watchdog ([watchdog.ts](../src/server/watchdog.ts)), added canonical [telemetry.ts](../src/contracts/telemetry.ts) + ESLint PostHog bans, and added [.github/workflows/deploy-relay.yml](../.github/workflows/deploy-relay.yml). Verified with `175/175` unit tests (`eslint`, `tsc`, `dist/cli.js`, `dist/hansonhub.exe`, `wrangler deploy --dry-run`) and cross-viewport visual browser QA.

---

## Open gaps, pain points, and proposed mitigations

Each item is tagged **[Slam dunk]** (clear, low-risk work ready to execute) or **[Needs investigation]** (requires credentials, design, measurement, or hardware verification).

### Auth, live OAuth verification, relay deploy, and benchmarks

- **Live 1-click OAuth import and refresh verification [Needs investigation]**: `https://hansonhub.dev` and `https://relay.hansonhub.dev` are deployed, and Google + GitHub OAuth + Resend SMTP are enabled in Supabase Auth. Deploy the updated `refresh_token` relay via [deploy-relay.yml](../.github/workflows/deploy-relay.yml) and log end-to-end 1-click OAuth import, silent refresh, and remote revoke tests in Executor (`apps.importCustom`), Claude (Custom Connector), and Cursor.
- **Live WebSocket Hibernation and relay load/failover benchmarks [Needs investigation]**: `NodeRelayDO` uses SQLite Durable Objects (`new_sqlite_classes`) and `acceptWebSocket`/`serializeAttachment` hibernation in [node-relay-do.ts](../relay/src/node-relay-do.ts). Confirm live hibernation behavior, peak Worker memory, 6-call `429 RELAY_BUSY` concurrency saturation (4 succeed, 2 return `429`), and live deploy failover reconnect timing.

### Data-plane cloud adapters, approval channels, and ecosystem wrappers

- **BYO cloud upload adapters for Google Drive, iCloud, and S3 [Needs investigation]**: Local sandboxed staging (`upload_file`, `capture_download` with header size checks and SHA-256 receipts) is shipped (`HH-22`), while direct host-to-cloud upload adapters returning a compact `fileId`/storage handle over the relay remain open as a Phase 2 fast-follow.
- **Interactive approval channels and platform wrappers [Needs investigation]**: Remote approval polling plus `approvalWebhookUrl` are live, and the canonical agent skill ([skills/hansonhub/SKILL.md](../skills/hansonhub/SKILL.md)) is shipped. Interactive push channels (MCP Elicitation, Discord, Telegram, PWA push) and thin post-launch marketplace plugin wrappers (`.mcpb`, Claude Code, Antigravity, Cursor, Gemini CLI) remain open.
- **Zero CLI telemetry in v1 [Decision locked]**: CLI telemetry remains off/absent at v1 launch for maximum Show HN trust; opt-out PostHog is deferred until post-launch funnel data is needed.

### Browser runtime, policy edge cases, and security boundaries

- **14-day dogfooding and opt-in `op`/`bw` vault testing [Needs investigation]**: Daily 14-day dogfooding across both hosted relay and private Tailscale Serve, plus locked-vault and user-presence TOTP testing for opt-in 1Password (`op`) and Bitwarden (`bw`) CLI handoff, remain open. CAPTCHA, hCaptcha, and passkeys still require headed human sign-in.
- **250 MB idle RSS watchdog [Slam dunk]**: Add an active idle RSS watchdog auto-restart (targeting <100ms restart without dropping detached Chromium) before general launch.
- **Unauthenticated loopback CDP port [Needs investigation]**: Detached Chromium opens an unauthenticated loopback debugging port so HansOnHub can reattach across daemon restarts. Evaluate authenticated local browser control before supporting shared multi-user hosts.
- **Worker-dependent sites, GET side effects, complex portals, and destructive writes [Needs investigation]**: Test worker-heavy sites (currently blocked in agent tabs), evaluate per-path guards for mutating GET routes, test companion grants on OAuth/payment iframes, and refine which destructive writes force live approval even under relaxed rules.
- **Unmeasured runtime targets [Needs investigation]**: Benchmark 1-minute time-to-first-read and 1 to 5 concurrent session targets before publishing claims.

### Cross-OS hardware, Executor hygiene, and hosted custody

- **Executor Cloudflare account description noise [Slam dunk]**: Clean up Cloudflare account descriptions in Executor so searching `hansonhub` does not surface unrelated Cloudflare API tools.
- **Real macOS, Linux, and fresh Windows hardware checks [Needs investigation]**: Verify physical macOS GUI/Touch ID `LaunchAgent` + Keychain prompts, desktop Linux `systemd --user` + `secret-tool` + no-Chrome cold-start, WSL, containers, and fresh Windows hosts beyond GitHub Actions CI.
- **Phase 3 reliability and Phase 4 scale [Needs investigation]**: Ship proactive session-health heartbeats (`Healthy`/`Expiring`/`Needs Auth`) and community auth/allowlist recipes in Phase 3; defer any optional Go (`tsnet`) or Rust security sidecar until enterprise demand or runtime profiling requires it. Commercial **HansOn Cloud** ($29/mo) and **HansOn Teams** ($25/seat/mo) custody, isolation, and billing live in private `kxnghans/hansonhub-cloud`.
