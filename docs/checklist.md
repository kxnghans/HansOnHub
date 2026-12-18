# HansOnHub: Execution & Context Tracker

Canonical gap analysis and proposed mitigations live in [project review and open gaps](review.md); current implemented boundaries live in [architecture](architecture.md); full target-state product requirements, scope guardrails, and pricing live in [PRD](PRD.md). Commercial site, Control Portal, Supabase schema (`0001` through `0021`), Stripe billing, and **HansOn Cloud** / **HansOn Teams** work live in private `kxnghans/hansonhub-cloud/docs/checklist.md`.

## Release verification on December 17

- [x] Verify parent-scoped resource presets, revoked parent denial, browser pins, local profile directory validation and blocked-origin expiry in the release tests.
- [x] Check the idle RSS watchdog in the automated tests. Verify the 250 MB threshold, idle transition and restart behavior.
- [ ] Retest signed-in Yahoo Mail, Photos and Gemini. The installed build reached a blocked login, a marketing page and a guest session respectively.
- [ ] Test two freshly paired clients and real offline recovery. Verify LaunchAgent and systemd user services on physical machines.
- [ ] Verify live vault sign-in and human handoff. CLI and MCP fixtures are separate from live provider verification.
- [ ] Establish official release signing and unattended verification before enabling updates. Preserve the default-off state until the installer is verified.

## Summary of All Completed Milestones

- The four Control Portal tabs and eleven active flows passed responsive checks with synthetic data from 320px through 1440px. Guest and hosted bundles passed smoke checks. Scoped device and client restores were verified by reading back their saved revisions.

- beta.10 inherited controls, revision conflicts, scoped export approval, verified local handoff, resource-only access, stale references and SQLite recovery after a lost response passed local regression checks. Guest Portal settings persisted across reload at mobile, tablet and desktop sizes.

- beta.10 local MCP tier checks, cached Advanced denial and bounded site grants passed the server tests. Browser recovery and element references passed the initial regression suite.

- **Local runtime, SSRF guardrails, tiered permissions, and browser hardening (`HH-01`, `HH-05`, `HH-09`, `HH-10`, `HH-14`, `HH-16`, `HH-17`, `HH-19` through `HH-22`)**: Shipped `hansonhub` CLI, loopback `DaemonServer` (`DAEMON_VERSION` from `package.json`), v2 `bun:sqlite` store with idempotent migrations, default SSRF hard-blocking (`SSRF_BLOCKED` + opt-in `HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1`), tiered `Auto`/`Ask`/`Block` per-domain and per-action rules with `password_change`/`account_delete` hard-blocks and non-escalation invariant, `None`/`Some`/`All non-protected` client scopes, `Protected` lock and `Locked`/`Open Browsing` profile modes, curated SPA companion presets, empty `list_profiles` grant hint, `token rotate`, `pause [--resume]` global kill switch (`NODES_PAUSED`), 1-command Custom tunnel wrappers (`up --tunnel tailscale|cloudflared|ngrok` and `--public-url`), `doctor --fix` and `status` `/health` probing with legacy `workers.dev` migration and cloud sync-gap warnings, opt-in per-profile `autoLaunch`, upfront `ELEMENT_NOT_INTERACTABLE`/`SELECTOR_AMBIGUOUS` diagnostics, SPA settle retry and blocked-auth shell `needs_reauth` detection, CDP `Storage.clearDataForOrigin` (`profile clear-cookies`), unlink-safe unmanaged Chrome attach (`profile attach`), sandboxed Files (`HANSONHUB_HOME/staging/` with `upload_file`, header-stage size rejection, and `capture_download` SHA-256 receipts), native JS dialogs, waits, and policy-scoped popups. Verified with 165 unit tests (2,257 assertions across 34 files) in `HansOnHub`, 19 tests (337 assertions across 4 files) in `hansonhub-cloud`, 2 real-Chromium E2E tests (243 assertions), strict TypeScript checks, `dist/hansonhub.exe`, and `npm pack --dry-run`.
- **Multi-tenant Cloudflare relay, Supabase `0001` through `0007` wire contracts, and npm OIDC release (`HH-02` through `HH-04`, `HH-06`, `HH-07`, `HH-11` through `HH-15`, `HH-18`, `HH-25` through `HH-30`)**: Deployed custom domains `https://hansonhub.dev` and `https://relay.hansonhub.dev` (zero-retention SQLite Durable Objects relay with WebSocket Hibernation); live-verified `/health` baseline latency (`24ms` min, `35ms` p50, `48ms` p90, `57ms` p95, `364ms` cold max), RFC 8414 fragment-free `https://hansonhub.dev/oauth`, and HTTP `200` SPA fallback; shipped revocable node-secret `sync_paired_node` surviving browser token expiry and daemon restart (`HH-26`), independent local vs. hosted pause flags (`HH-27`), idempotent `reserve_relay_usage` / `release_rejected_relay_usage` accounting (`HH-28`), local per-action block preservation on hosted edits (`HH-29`), version-pinned `npx` MCP onboarding (`HH-25`), and shared release preflight + clean-install checks (`HH-30`); linked npm Trusted Publishing OIDC and shipped `@hansonhub/cli@0.1.0-beta.12` on npm with Sigstore provenance plus cross-OS GitHub Release binaries and `SHA256SUMS.txt`.
- **Open-core 2-repo split, canonical agent skill, and launch guides (`HH-08`, `HH-23`, `HH-24`)**: Established the clean MIT (`kxnghans/HansOnHub`) vs. commercial (`kxnghans/hansonhub-cloud`) repository split with zero-raw-color ESLint enforcement across both repos, shipped [skills/hansonhub/SKILL.md](../skills/hansonhub/SKILL.md) for `npx skills add kxnghans/HansOnHub`, and published [Hybrid Always-On VPS + Tailscale Exit Node](../guides/hybrid-vps-tailscale.md) and [T3 Code setup](../guides/t3-code-setup.md) guides in `guides/`.
- **Pre-launch policy cascade, unified React Guest Console, token auto-refresh, watchdog, telemetry guardrails, and live relay deploy (`HH-31` + Dec 13 CEO Blueprint)**: Shipped SQLite schema v3 4-tier control inheritance (`Global -> Device -> Profile -> Site / Client`) with opt-out defaults and legacy cascade compatibility ([policy-cascade.ts](../src/contracts/policy-cascade.ts)) + prompt-injection-safe `request_policy_change` MCP tool & Admin API, `HH-31` bounded multi-page snapshot sync ([sanitizer.ts](../src/cloud/sanitizer.ts), [sync.ts](../src/cloud/sync.ts)), sliding-window 30-day pairing-secret rotation (`< 7 days` left in [coordinator.ts](../src/cloud/coordinator.ts)), rotating OAuth 2.1 `refresh_token` grants with replay family revocation ([relay/src/oauth.ts](../relay/src/oauth.ts)), 250 MB idle RSS watchdog ([watchdog.ts](../src/server/watchdog.ts)), canonical privacy-first telemetry contract ([telemetry.ts](../src/contracts/telemetry.ts)) with ESLint bans and zero outbound calls in Guest Mode, `.github/workflows/deploy-relay.yml` + GitHub Actions secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`), live `hansonhub-relay` deployment (`https://relay.hansonhub.dev`, verified `["authorization_code","refresh_token"]` and `/health` OK), Executor Cloudflare account description cleanup, and the shared MIT Vite + React + TypeScript + Radix Control Portal ([portal/](../portal/)) embedded into [src/dashboard/](../src/dashboard/) with the Dec 13 Winged-H Globe mark. Verified with `175/175` unit tests across 36 files and cross-viewport visual browser QA.
- **Live cross-machine Executor + Relay + Tailscale verification**: Linked persistent `HansOnHub Node` (`kobby-pc` -> `tools.hansonhub.node.*`) and full-admin `Tailscale` OAuth (`tools.tailscale.*`) in Executor, enabled Tailscale HTTPS/Serve, and verified blind remote discovery, authenticated Google Drive read, Hacker News browse, same-account `ORIGIN_NOT_ALLOWED` isolation, single-use write approval + replay block, instant local kill switch, `needs_reauth` / cross-origin redirect blocking, and zero-relay private HTTPS MCP directly over Tailscale Serve.
- **Control Portal polish, copy parity, CI typecheck, and strict test-suite consolidation**: Strengthened Portal sign-in input borders (`--input-border`), removed the duplicate sign-in card logo, moved the PROD/QA environment switch into the Burger Drawer, aligned all Portal copy to 9 MCP tools and generic input placeholders, added `portal/` install + typecheck to `.github/workflows/ci.yml`, and trimmed/consolidated redundant micro-test files (`38` -> `32` files, ~30% faster runtime) while keeping full security, RLS, OAuth, and browser-runtime coverage.
- **Unified Control Portal Workspace, cross-platform `KeepAwakeController`, silent Windows background service, and `HH-32` through `HH-41` audit hardening (`v0.1.0-beta.4`)**: Merged `Profiles` and `Policies` into [WorkspaceView.tsx](../portal/src/views/WorkspaceView.tsx) with node-owned profile cards, inline `Auto-launch` / `Files` / `Keep awake` controls, `Pending | Reviewed` filter with `Pending` default pill collapsing on selection + deferred removal, unified `.hh-search` combobox with focus management (`HH-41`), friendly error mapping, single-flight token refresh + generation guards (`HH-33`), approval race checks (`HH-34`), and dual-consent telemetry (`HC-14`); added [keep-awake.ts](../src/core/keep-awake.ts), silent UTF-16LE BOM `wscript.exe` Windows launcher (`HH-37`), background-by-default `hansonhub start`, live relay secret rotation (`HH-32`), partial local policy tier updates preserving action rules & expiry (`HH-35`), RSS watchdog supervisor exit `75` / standalone respawn (`HH-36`), periodic 14-day pruning & upload cutoff (`HH-38`), bidirectional monotonic `node_clients` sync (`HC-15`), hardened Windows E2E teardown (`HH-40`), and verified `197/197` unit tests + `2/2` E2E tests.

- **Opt-out hub controls, remote takeover, and Stitch parity v2 (beta.12 candidate, PR #74 + quick wins)**: Typecheck, lint, unit, and E2E suites pass on `qa`. The portal drops the cascade-rule and client scope-mode controls, restores pure black (`#000000`/`#080808`/`#111115`) and crisp white (`#ffffff`/`#fafafa`) surfaces in `portal/src/tokens.css` (stripping the duplicate slate override in `portal/src/styles.css` while keeping `#68ebd0` teal and Stitch semantic tones), adds the per-client `Write` override, Local Password Vault section with live host `Detected` / `Not installed` status from `/api/status`, and an `Update available` badge next to `Version` driven by the idle-only auto-updater (`HANSONHUB_AUTO_UPDATE=1` for opt-in background `npm i -g @hansonhub/cli@latest`). Strict Mode outranks the legacy `all_non_protected` client scope, local zero-tap autofill supports 2-step login walls (email -> Next -> password) plus local CLI vault TOTP codes (`op --otp`, `bw get totp`), remote takeover returns fresh post-input frames with clean expiry/disconnect handling, `hansonhub doctor --port <n>` is documented, and Tailscale/RDP break-glass desktop access is documented in [architecture.md](architecture.md#break-glass-desktop-access-tailscale--rdp).

---

## Active Roadmap: To-Do Items

### Phase 0.1: beta.10

- [x] Exercise missing-site review links, local batch rollback and recovery origin handling.
- [x] Check resource-only Stripe sign-in rendering, top-level site isolation and background review focus on mobile and desktop.
- [ ] Verify the signed-in Notion document and Stripe test workspace through the paired client after Google authentication.
- [ ] Verify hosted profile protection and device transport metadata with a paired account.

- [ ] Live cross-client takeover, crash reconciliation and relay disconnect verification.
- [ ] Scoped workflows, file handoff and local vault pilot.
- [ ] Tier enforcement, inherited controls, companion review and first-task onboarding.
- [ ] Live gates: fresh OAuth refresh, authenticated refs, expired-login takeover, media export, Workday stop, interrupted write, revocation across clients, file delivery and vault autofill.

### Phase 0.2: beta.12 candidate (opt-out controls and remote takeover)

- [x] Merge HansOnHub PR #74/#75/#76 and hansonhub-cloud PR #55/#56/#57 into `qa` after CI, publish `0.1.0-beta.12`, and move the local daemon off `beta.10`/`beta.11`.
- [ ] Replace takeover frame polling (1.5s, fresh frame on demand, plus a refresh after each input) with a push stream only if the lag proves unusable on a phone.
- [x] Add TOTP fetching from local CLI vault providers (`op --otp`, `bw get totp`) and 2-step login autofill (email -> Next -> password) in `local-login.ts`.
- [ ] Remove the remaining backend cascade-rule plumbing (`policy_cascade_rules`, sync and admin API) once the retired Locked-guardrail behavior is covered by Strict Mode and Protected profiles.
- [ ] Compare the portal against exported Stitch screenshots (the exports were unavailable) and re-check the mobile Hub controls at 390px.
- [ ] Support Yahoo's two-step, cross-origin sign-in in the local vault autofill (the current form binding needs username and password in one same-origin form), and clear the paused `waiting_for_login` state when a zero-tap attempt fails. A live run on a throwaway profile ended paused with no inbox read.
- [ ] Confirm the signed-in Yahoo Mail, Google Photos and Gemini gates on `beta.11` or later.

### Phase 1: Pre-Launch Blockers (Live OAuth Verification and Relay Benchmarks)

Finish live external client verification and remaining load/failover measurements:

- [ ] **HH-32** Verify active relay recovery after a disconnect, a lost pairing rotation response, and a failed keychain save. [Verification](review.md#verification-and-prior-findings)
- [ ] **HH-42 and HH-43** Keep proposal decisions scoped and preserve individual rules and expiry during grouped edits and atomic scope changes. Verify exact and overlapping wildcard matching in both adapters. [Decision review](review.md#hh-42--proposal-decisions-change-permissions-and-settings-outside-the-request) · [Grouped edit review](review.md#hh-43--grouped-policy-edits-overwrite-individual-client-rules)
- [ ] **HH-44 and HH-45** Make staged reads work under stdio and Free Relay, enforce capture ownership, and bind approved uploads to the same normalized file list used by execution. [Read review](review.md#hh-44--staged-reads-differ-across-transports-and-lack-capture-ownership) · [Upload review](review.md#hh-45--upload-approval-and-execution-use-different-file-inputs)
- [ ] **HH-46** Force a current-generation refresh after identity changes. Cover sign-in and the authenticated QA/production switch while an older snapshot is pending. [Review](review.md#hh-46--portal-identity-changes-can-skip-their-first-refresh)
- [ ] Verify live 1-click OAuth import + silent `refresh_token` rotation against `https://relay.hansonhub.dev/mcp` in Executor (`apps.importCustom`), Claude (Custom Connector), and Cursor (consent screen, zero initial origin grants, and 1-click remote revoke).
- [ ] Verify live WebSocket Hibernation behavior on `NodeRelayDO` and complete the remaining live `https://relay.hansonhub.dev` benchmarks (6 parallel Free calls verifying 4 succeed and 2 return `429 RELAY_BUSY`, failover reconnect time across `wrangler deploy`, and peak Worker memory), recording measured numbers in [review.md](review.md#auth-live-oauth-verification-relay-deploy-and-benchmarks).

### Phase 1.5: Hardware Validation, Daily Dogfooding, and Builder Onboarding

Validate real-world hardware and daily ergonomics and run early builder onboarding tests:

- [ ] **HH-36, HH-37, and HH-47** Verify ordinary stop and watchdog recycle with actual OS services, preserving Chromium for reattach. Verify Windows scheduled login with Unicode paths on a clean host. [Service review](review.md#hh-47--service-manager-behavior-differs-from-cli-stop-semantics)
- [ ] **HH-48** Reproduce and diagnose repeated Chromium download size rejection in full-suite runs across supported platforms. Keep the existing Windows teardown coverage. [Review](review.md#hh-48--chromium-download-size-rejection-timed-out-in-the-full-suite)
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

- [ ] **HH-38** Verify one retention cutoff across a long-running daemon and the hosted heartbeat. [Prior remedy](review.md#verification-and-prior-findings)
- [ ] **HH-49 and HH-50** Limit hosted live polling to changing data and keep blocked search destinations visible after focus moves to them. [Polling review](review.md#hh-49--portal-polling-reloads-the-full-account-bundle) · [Search review](review.md#hh-50--a-blocked-search-result-loses-focus-when-its-highlight-ends)
- [x] Ship idle session keep-alive (`src/browser/session-keepalive.ts`), multi-vault local autofill presets (`1Password`, `Bitwarden`, `Infisical`, `KeePassXC`), opt-out default controls (`strictMode: false`, 4-tier inheritance, canonical `Allow / Ask / Block` glossary), and Remote Interactive Takeover (CDP screencast + Relay `POST /nodes/:nodeId/takeover`).
- [ ] Add community auth/allowlist recipes and proactive expiry UI indicators.
- [ ] Evaluate authenticated local browser control (replacing the unauthenticated loopback CDP port) before supporting shared multi-user hosts.

### Phase 4: Scale and Fundraising Triggers

Target: month 6 or later (commercial **HansOn Teams** $25/seat/mo lives in private `kxnghans/hansonhub-cloud/docs/checklist.md`):

- [ ] Evaluate an optional Go (`tsnet`) or Rust security sidecar only if enterprise scale or measured runtime profiling warrants it.
- [ ] Revisit fundraising vs. bootstrapping when at least two CEO triggers hold: 1,500+ GitHub stars with organic external PRs/issues, 100+ weekly active nodes, and $3k to $5k+ monthly recurring revenue.

---

## Current delivery status

| Area | Verified state | Open boundary |
| --- | --- | --- |
| Local daemon, CLI & Guest Console | Windows source, compiled binary (`dist/hansonhub.exe`), unit & E2E suites passing; `HH-31` paginated sync, 4-tier `ControlState` inheritance (`Global -> Device -> Profile -> Site / Client`) + bidirectional `policy_change_requests` cloud sync, non-elevated Windows Task Scheduler `<UserId>` service registration, `/api/setting-proposals`, unified Vite + React + TS + Radix Guest Console with Dec 13 Winged-H Globe mark, 250 MB idle RSS watchdog, sliding-window pairing-secret rotation, default `SSRF_BLOCKED`, independent local/hosted pause, `up --tunnel`, and `doctor --fix` shipped. | Physical macOS/Linux/fresh-Windows hardware checks; 14-day dogfooding; authenticated local CDP control. |
| Browser runtime & Data Plane | 9 MCP tools (including `request_policy_change`, `request_setting_change`, read-only `node_diagnostics` advisor, and `readOnlyHint` annotations), exact-origin CDP guard, opener tracking (`HH-09`), `InteractionPacer` (`HH-10`), opt-in `autoLaunch`, upfront selector diagnostics, SPA settle retry and blocked-auth `needs_reauth`, CDP `Storage.clearDataForOrigin`, unlink-safe `profile attach`, sandboxed `staging/` (`upload_file`, header-checked `capture_download` SHA-256 receipts), dialogs, waits, and scoped popups shipped. | Post-launch BYO cloud upload adapters (Google Drive, iCloud, S3); interactive push approval channels; worker-heavy sites and mutating GET guards. |
| Hosted Cloudflare Relay & OAuth 2.1 | Live on `https://relay.hansonhub.dev` (deployed with rotating OAuth 2.1 `refresh_token` support, `/health` p50 `35ms`, p95 `57ms`, GitHub Actions `deploy-relay.yml` secrets configured); SQLite `NodeRelayDO` with WebSocket Hibernation; RFC 8414 fragment-free `https://hansonhub.dev/oauth`; idempotent `reserve_relay_usage` / `release_rejected_relay_usage` and `503 NODES_PAUSED` verified in unit tests. | Live 1-click OAuth import + silent refresh tests in Executor, Claude, and Cursor; live WebSocket Hibernation check; `429 RELAY_BUSY` saturation, failover reconnect, and Worker memory benchmarks. |
| Private Custom Tunnels | Live-verified over private Tailscale Serve HTTPS (`allowedHosts`) with zero Cloudflare relay; 1-command `hansonhub up --tunnel tailscale\|cloudflared\|ngrok` and `--public-url` plus [Hybrid VPS + Tailscale guide](../guides/hybrid-vps-tailscale.md) shipped. | 14-day dogfooding across local and hybrid VPS setups. |
| Executor Integration | Persistent `HansOnHub Node` (`tools.hansonhub.node.*`) and `HansOnHub (Google / OAuth 2.1)` (`oauthNode`), full-admin `Tailscale` (`tools.tailscale.*`), and updated Cloudflare account description live. | Live 1-click OAuth `apps.importCustom` verification; official Executor catalog submission. |
| Packaging, Guides & GTM | `@hansonhub/cli@0.1.0-beta.12` live on npm (OIDC provenance) and GitHub Releases (`SHA256SUMS.txt`); canonical [SKILL.md](../skills/hansonhub/SKILL.md), [Hybrid VPS](../guides/hybrid-vps-tailscale.md), and [T3 Code](../guides/t3-code-setup.md) guides shipped. | 60s v1 split-screen demo video, 4-wave $0 GTM rollout, and post-launch thin marketplace wrappers (commercial site, brand refresh, and Stripe billing tracked in `hansonhub-cloud`). |
