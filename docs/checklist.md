# HansOnHub: Execution & Context Tracker

Canonical gap analysis and proposed mitigations live in [project review and open gaps](review.md); current implemented boundaries live in [architecture](architecture.md); full target-state product requirements, scope guardrails, and pricing live in [PRD](PRD.md). Commercial site, Control Portal, Supabase schema (`0001` through `0009`), Stripe billing, and **HansOn Cloud** / **HansOn Teams** work live in private `kxnghans/hansonhub-cloud/docs/checklist.md`.

## Summary of All Completed Milestones

- **Local runtime, SSRF guardrails, tiered permissions, and browser hardening (`HH-01`, `HH-05`, `HH-09`, `HH-10`, `HH-14`, `HH-16`, `HH-17`, `HH-19` through `HH-22`)**: Shipped `hansonhub` CLI, loopback `DaemonServer` (`DAEMON_VERSION` from `package.json`), v2 `bun:sqlite` store with idempotent migrations, default SSRF hard-blocking (`SSRF_BLOCKED` + opt-in `HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1`), tiered `Auto`/`Ask`/`Block` per-domain and per-action rules with `password_change`/`account_delete` hard-blocks and non-escalation invariant, `None`/`Some`/`All non-protected` client scopes, `Protected` lock and `Locked`/`Open Browsing` profile modes, curated SPA companion presets, empty `list_profiles` grant hint, `token rotate`, `pause [--resume]` global kill switch (`NODES_PAUSED`), 1-command BYO tunnel wrappers (`up --tunnel tailscale|cloudflared|ngrok` and `--public-url`), `doctor --fix` and `status` `/health` probing with legacy `workers.dev` migration and cloud sync-gap warnings, opt-in per-profile `autoLaunch`, upfront `ELEMENT_NOT_INTERACTABLE`/`SELECTOR_AMBIGUOUS` diagnostics, SPA settle retry and blocked-auth shell `needs_reauth` detection, CDP `Storage.clearDataForOrigin` (`profile clear-cookies`), unlink-safe unmanaged Chrome attach (`profile attach`), sandboxed local staging (`HANSONHUB_HOME/staging/` with `upload_file`, header-stage size rejection, and `capture_download` SHA-256 receipts), native JS dialogs, waits, and policy-scoped popups. Verified with 165 unit tests (2,257 assertions across 34 files) in `HansOnHub`, 19 tests (337 assertions across 4 files) in `hansonhub-cloud`, 2 real-Chromium E2E tests (243 assertions), strict TypeScript checks, `dist/hansonhub.exe`, and `npm pack --dry-run`.
- **Multi-tenant Cloudflare relay, Supabase `0001` through `0007` wire contracts, and npm OIDC release (`HH-02` through `HH-04`, `HH-06`, `HH-07`, `HH-11` through `HH-15`, `HH-18`, `HH-25` through `HH-30`)**: Deployed custom domains `https://hansonhub.dev` and `https://relay.hansonhub.dev` (zero-retention SQLite Durable Objects relay with WebSocket Hibernation); live-verified `/health` baseline latency (`24ms` min, `35ms` p50, `48ms` p90, `57ms` p95, `364ms` cold max), RFC 8414 fragment-free `https://hansonhub.dev/oauth`, and HTTP `200` SPA fallback; shipped revocable node-secret `sync_paired_node` surviving browser token expiry and daemon restart (`HH-26`), independent local vs. hosted pause flags (`HH-27`), idempotent `reserve_relay_usage` / `release_rejected_relay_usage` accounting (`HH-28`), local per-action block preservation on hosted edits (`HH-29`), version-pinned `npx` MCP onboarding (`HH-25`), and shared release preflight + clean-install checks (`HH-30`); linked npm Trusted Publishing OIDC and shipped `@hansonhub/cli@0.1.0-beta.2` on npm with Sigstore provenance plus cross-OS GitHub Release binaries and `SHA256SUMS.txt`.
- **Open-core 2-repo split, canonical agent skill, and launch guides (`HH-08`, `HH-23`, `HH-24`)**: Established the clean MIT (`kxnghans/HansOnHub`) vs. commercial (`kxnghans/hansonhub-cloud`) repository split with zero-raw-color ESLint enforcement across both repos, shipped [skills/hansonhub/SKILL.md](../skills/hansonhub/SKILL.md) for `npx skills add kxnghans/HansOnHub`, and published [Hybrid Always-On VPS + Tailscale Exit Node](../guides/hybrid-vps-tailscale.md) and [T3 Code setup](../guides/t3-code-setup.md) guides in `guides/`.
- **Pre-launch policy cascade, unified React Guest Console, token auto-refresh, watchdog, telemetry guardrails, and relay CI (`HH-31` + Dec 13 CEO Blueprint)**: Shipped SQLite schema v3 5-level deny-wins policy cascade ([policy-cascade.ts](../src/contracts/policy-cascade.ts)) + prompt-injection-safe `request_policy_change` MCP tool & Admin API, `HH-31` paginated snapshot sync ([sanitizer.ts](../src/cloud/sanitizer.ts), [sync.ts](../src/cloud/sync.ts)), sliding-window 30-day pairing-secret rotation (`< 7 days` left in [coordinator.ts](../src/cloud/coordinator.ts)), rotating OAuth 2.1 `refresh_token` grants with replay family revocation ([relay/src/oauth.ts](../relay/src/oauth.ts)), 250 MB idle RSS watchdog ([watchdog.ts](../src/server/watchdog.ts)), canonical privacy-first PostHog telemetry contract ([telemetry.ts](../src/contracts/telemetry.ts)) with ESLint guardrails and zero outbound calls in Guest Mode, `.github/workflows/deploy-relay.yml`, and the shared MIT Vite + React + TypeScript + Radix Control Portal ([portal/](../portal/)) embedded into [src/dashboard/](../src/dashboard/) with the Dec 13 Winged-H Globe mark and verified via automated unit tests (`175/175` pass across 36 files) and cross-viewport visual browser QA.
- **Live cross-machine Executor + Relay + Tailscale verification**: Linked persistent `HansOnHub Node` (`kobby-pc` -> `tools.hansonhub.node.*`) and full-admin `Tailscale` OAuth (`tools.tailscale.*`) in Executor, enabled Tailscale HTTPS/Serve, and verified blind remote discovery, authenticated Google Drive read, Hacker News browse, same-account `ORIGIN_NOT_ALLOWED` isolation, single-use write approval + replay block, instant local kill switch, `needs_reauth` / cross-origin redirect blocking, and zero-relay private HTTPS MCP directly over Tailscale Serve.

---

## Active Roadmap: To-Do Items

### Phase 0: Core Correctness, Policy Cascade, and Unified Console

All Phase 0 code deliverables completed and verified locally (`175/175` unit tests, lint, typecheck, CLI + `.exe` build, and cross-viewport visual browser QA):

- [x] **HH-31 (Incremental snapshot sync)**: Replaced fixed prefix truncation in [coordinator.ts](../src/cloud/coordinator.ts), [sanitizer.ts](../src/cloud/sanitizer.ts), and [sync.ts](../src/cloud/sync.ts) with bounded multi-page snapshot syncing (`buildPaginatedCloudSnapshots` / `pushPaginatedMetadataSnapshots`) verified past 100/500/200 caps.
- [x] **5-level deny-wins policy cascade + `request_policy_change`**: Shipped SQLite schema v3 hierarchical `Global/Org -> Node -> Profile -> Domain/Origin -> Action` policy evaluation ([policy-cascade.ts](../src/contracts/policy-cascade.ts), [policy.ts](../src/core/policy.ts)) plus prompt-injection-safe `request_policy_change` MCP tool & Admin API requiring out-of-band human confirmation.
- [x] **Unified Vite + React + TS Guest Console + Dec 13 brand update**: Built shared MIT Vite + React + TypeScript + Radix portal in [portal/](../portal/), embedded into [src/dashboard/](../src/dashboard/) and `dist/hansonhub.exe` with the Dec 13 Winged-H Globe SVG/favicon, live Connected ping, 1-click MCP client config copy, Radix keyboard focus, and live audit/privacy views.
- [x] **250 MB idle RSS watchdog & v1.1 token auto-refresh & telemetry guardrails**: Shipped [watchdog.ts](../src/server/watchdog.ts), sliding-window pairing-secret rotation (`< 7 days` left), rotating OAuth 2.1 `refresh_token` grants ([relay/src/oauth.ts](../relay/src/oauth.ts)), and [telemetry.ts](../src/contracts/telemetry.ts) + ESLint PostHog bans.

### Phase 1: Pre-Launch Blockers (OAuth, Relay Deploy, and Benchmarks)

Finish live external client verification, relay deployment, and remaining load/failover measurements:

- [x] Add dedicated GitHub Action workflow ([deploy-relay.yml](../.github/workflows/deploy-relay.yml)) for automated `hansonhub-relay` deploys and verify `wrangler deploy --dry-run`.
- [x] Configure `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` GitHub Actions secrets on `kxnghans/HansOnHub` and deploy the updated `refresh_token` relay live to `https://relay.hansonhub.dev` (verified `/.well-known/oauth-authorization-server` advertises `["authorization_code","refresh_token"]` and `/health` returns `{"ok":true}`).
- [ ] Verify live 1-click OAuth import + silent `refresh_token` rotation against `https://relay.hansonhub.dev/mcp` in Executor (`apps.importCustom`), Claude (Custom Connector), and Cursor (consent screen, zero initial origin grants, and 1-click remote revoke).
- [ ] Verify live WebSocket Hibernation behavior on `NodeRelayDO` and complete the remaining live `https://relay.hansonhub.dev` benchmarks (6 parallel Free calls verifying 4 succeed and 2 return `429 RELAY_BUSY`, failover reconnect time across `wrangler deploy`, and peak Worker memory), recording measured numbers in [review.md](review.md#auth-live-oauth-verification-relay-deploy-and-benchmarks). (Executor Cloudflare account description cleanup completed.)

### Phase 1.5: Hardware Validation, Daily Dogfooding, and Builder Onboarding

Validate real-world hardware and daily ergonomics and run early builder onboarding tests:

- [ ] Dogfood HansOnHub daily for 14 days across both `https://relay.hansonhub.dev` and private Tailscale Serve, logging friction and testing opt-in 1Password (`op`) and Bitwarden (`bw`) CLI handoffs (locked vaults, user presence) on non-CAPTCHA TOTP portals while verifying headed human sign-in for CAPTCHA/passkey portals.
- [ ] Run clean hardware installs (`npx @hansonhub/cli@beta init --auto` and tagged binary) + `hansonhub doctor --fix` on physical macOS (Chrome discovery, Keychain/Touch ID prompts, `LaunchAgent` Aqua session, stale lock cleanup), Linux desktop/headless (`systemd --user`, `secret-tool`, missing-Chrome recovery), and a fresh Windows host beyond CI.
- [ ] Run 10 to 15 live onboarding sessions with multi-machine/VPS builders, measuring time-to-first-read against the 1-minute target and recording pricing and workflow feedback.

### Phase 2: Public Launch ($0 GTM) and Post-Launch Fast-Follows

Target: 50+ weekly active nodes on a $0 GTM rollout with zero CLI telemetry at v1 launch:

- [ ] **Launch assets and 4-wave $0 GTM**: Film the v1-accurate 60-second live split-screen demo video (without Phase 3 silent 1Password auto-heal claims), submit the official Executor catalog entry, and run the 4-wave rollout (X build-in-public + Dec 13 9x16 launch ad, T3 Code/Executor/Claude Code/OpenBot Discords, Show HN, Reddit/dev SEO).
- [ ] **Fast-follow (BYO cloud upload adapters)**: Add direct host-to-cloud upload adapters (Google Drive, iCloud, S3) on top of `HANSONHUB_HOME/staging/` so `capture_download` pushes heavy `.mp4`/PDF/CSV files directly from the local machine and returns a compact `fileId`/storage handle over the relay.
- [ ] **Fast-follow (Interactive approval push channels)**: Add interactive push approval channels (MCP Elicitation, Discord, Telegram, PWA push) alongside existing `approvalWebhookUrl`.
- [ ] **Fast-follow (Platform wrappers)**: Publish thin marketplace plugin wrappers (`.mcpb`, Claude Code, Antigravity, Cursor, Gemini CLI) post-launch on top of [skills/hansonhub/SKILL.md](../skills/hansonhub/SKILL.md). Keep CLI telemetry at zero for v1 launch (defer opt-out PostHog until funnel data is needed).

### Phase 3: Always-On Reliability and Local Security Hardening

Target: months 3 to 5 (commercial **HansOn Cloud** $29/mo and Vault Flight hero mini-game live in private `kxnghans/hansonhub-cloud/docs/checklist.md`):

- [ ] Add proactive session-health heartbeats (`Healthy` / `Expiring` / `Needs Auth` with silent opt-in `op`/`bw` self-heal) and community auth/allowlist recipes.
- [ ] Evaluate authenticated local browser control (replacing the unauthenticated loopback CDP port) before supporting shared multi-user hosts.

### Phase 4: Scale and Fundraising Triggers

Target: month 6 or later (commercial **HansOn Teams** $25/seat/mo lives in private `kxnghans/hansonhub-cloud/docs/checklist.md`):

- [ ] Evaluate an optional Go (`tsnet`) or Rust security sidecar only if enterprise scale or measured runtime profiling warrants it.
- [ ] Revisit fundraising vs. bootstrapping when at least two CEO triggers hold: 1,500+ GitHub stars with organic external PRs/issues, 100+ weekly active nodes, and $3k to $5k+ monthly recurring revenue.

---

## Current delivery status

| Area | Verified state | Open boundary |
| --- | --- | --- |
| Local daemon, CLI & Guest Console | Windows source, compiled binary (`dist/hansonhub.exe`), 175 unit tests across 36 files, and E2E suite (2 pass, 243 assertions) passing; `HH-31` paginated sync, 5-level deny-wins policy cascade + `request_policy_change`, unified Vite + React + TS + Radix Guest Console with Dec 13 Winged-H Globe mark, 250 MB idle RSS watchdog, sliding-window pairing-secret rotation, default `SSRF_BLOCKED`, independent local/hosted pause, `up --tunnel`, and `doctor --fix` shipped. | Physical macOS/Linux/fresh-Windows hardware checks; 14-day dogfooding; authenticated local CDP control. |
| Browser runtime & Data Plane | 6 MCP tools, exact-origin CDP guard, opener tracking (`HH-09`), `InteractionPacer` (`HH-10`), opt-in `autoLaunch`, upfront selector diagnostics, SPA settle retry and blocked-auth `needs_reauth`, CDP `Storage.clearDataForOrigin`, unlink-safe `profile attach`, sandboxed `staging/` (`upload_file`, header-checked `capture_download` SHA-256 receipts), dialogs, waits, and scoped popups shipped. | Post-launch BYO cloud upload adapters (Google Drive, iCloud, S3); interactive push approval channels; worker-heavy sites and mutating GET guards. |
| Hosted Cloudflare Relay & OAuth 2.1 | Live on `https://relay.hansonhub.dev` (deployed with rotating OAuth 2.1 `refresh_token` support, `/health` p50 `35ms`, p95 `57ms`, GitHub Actions `deploy-relay.yml` secrets configured); SQLite `NodeRelayDO` with WebSocket Hibernation; RFC 8414 fragment-free `https://hansonhub.dev/oauth`; idempotent `reserve_relay_usage` / `release_rejected_relay_usage` and `503 NODES_PAUSED` verified in unit tests. | Live 1-click OAuth import + silent refresh tests in Executor, Claude, and Cursor; live WebSocket Hibernation check; `429 RELAY_BUSY` saturation, failover reconnect, and Worker memory benchmarks. |
| Private BYO Tunnels | Live-verified over private Tailscale Serve HTTPS (`allowedHosts`) with zero Cloudflare relay; 1-command `hansonhub up --tunnel tailscale\|cloudflared\|ngrok` and `--public-url` plus [Hybrid VPS + Tailscale guide](../guides/hybrid-vps-tailscale.md) shipped. | 14-day dogfooding across local and hybrid VPS setups. |
| Executor Integration | Persistent `HansOnHub Node` (`tools.hansonhub.node.*`), full-admin `Tailscale` (`tools.tailscale.*`), and updated Cloudflare account description live. | Live 1-click OAuth `apps.importCustom` verification; official Executor catalog submission. |
| Packaging, Guides & GTM | `@hansonhub/cli@0.1.0-beta.2` published on npm via OIDC + GitHub Releases (`SHA256SUMS.txt`); canonical [SKILL.md](../skills/hansonhub/SKILL.md), [Hybrid VPS](../guides/hybrid-vps-tailscale.md), and [T3 Code](../guides/t3-code-setup.md) guides shipped. | 60s v1 split-screen demo video, 4-wave $0 GTM rollout, and post-launch thin marketplace wrappers (commercial site, brand refresh, and Stripe billing tracked in `hansonhub-cloud`). |
