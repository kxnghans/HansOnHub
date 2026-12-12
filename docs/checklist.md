# HansOnHub: Execution & Context Tracker

Canonical gap analysis and proposed mitigations live in [project review and open gaps](review.md); current implemented boundaries live in [architecture](architecture.md); full target-state product requirements, scope guardrails, and pricing live in [PRD](PRD.md).

## Summary of All Completed Milestones

- **Local runtime, SSRF guardrails, tiered permissions, and browser hardening (`HH-01`, `HH-05`, `HH-09`, `HH-10`, `HH-14`, `HH-16`, `HH-17`, `HH-19` through `HH-22`)**: Shipped `hansonhub` CLI, loopback `DaemonServer` (`DAEMON_VERSION` from `package.json`), v2 `bun:sqlite` store with idempotent migrations, default SSRF hard-blocking (`SSRF_BLOCKED` + opt-in `HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1`), tiered `Auto`/`Ask`/`Block` per-domain and per-action rules with `password_change`/`account_delete` hard-blocks and non-escalation invariant, `None`/`Some`/`All non-protected` client scopes, `Protected` lock and `Locked`/`Open Browsing` profile modes, curated SPA companion presets, empty `list_profiles` grant hint, `token rotate`, `pause [--resume]` global kill switch (`NODES_PAUSED`), 1-command BYO tunnel wrappers (`up --tunnel tailscale|cloudflared|ngrok` and `--public-url`), `doctor --fix` and `status` `/health` probing with legacy `workers.dev` migration and cloud sync-gap warnings, opt-in per-profile `autoLaunch`, upfront `ELEMENT_NOT_INTERACTABLE`/`SELECTOR_AMBIGUOUS` diagnostics, SPA settle retry and blocked-auth shell `needs_reauth` detection, CDP `Storage.clearDataForOrigin` (`profile clear-cookies`), unlink-safe unmanaged Chrome attach (`profile attach`), sandboxed local staging (`HANSONHUB_HOME/staging/` with `upload_file` and `capture_download` SHA-256 receipts), native JS dialogs, waits, and policy-scoped popups. Verified with 163 unit tests (2,182 assertions across 34 files) in `HansOnHub`, 6 schema tests (239 assertions) in `hansonhub-cloud`, 2 real-Chromium E2E tests (243 assertions), strict TypeScript checks, `dist/hansonhub.exe`, and `npm pack --dry-run`.
- **Multi-tenant Cloudflare relay, Supabase `0001` through `0004`, and capped Free Relay (`HH-02`, `HH-03`, `HH-04`, `HH-06`, `HH-07`, `HH-11` through `HH-15`, `HH-18`)**: Deployed custom domains `https://hansonhub.dev` (Pages) and `https://relay.hansonhub.dev` (zero-retention Cloudflare Workers + Durable Objects relay); live-verified `https://relay.hansonhub.dev/health` (`200`), RFC 8414 `authorization_endpoint` advertising fragment-free `https://hansonhub.dev/oauth`, and HTTP `200` on `https://hansonhub.dev/oauth` via Pages native SPA fallback; applied Supabase `0001` through `0004_entitlements_and_relay_caps.sql` live to `hansonhub-qa` and `hansonhub-prod` (0 Security Advisor ERRORs) with column-protected `operator_accounts` entitlements, `set_operator_nodes_paused`, and `record_and_check_relay_usage`; enforced capped Free Relay limits (`429 RELAY_MONTHLY_CAP_EXCEEDED`, `503 NODES_PAUSED`, tier burst/concurrency/payload caps in [PRD](PRD.md#packaging-ctas-and-relay-quotas)); wired `CloudSyncCoordinator` bidirectional grants and remote pause sync; published `@hansonhub/cli@0.1.0-beta.1` on npm (`0.1.0-beta.2` ready on `main`); and verified `wrangler deploy --dry-run` plus cross-OS CI and release workflows ([ci.yml](../.github/workflows/ci.yml), [release.yml](../.github/workflows/release.yml)).
- **Production website, open-core 2-repo split, canonical agent skill, and token/asset enforcement (`HH-08`, `HH-23`, `HH-24`)**: Established the clean 2-repo open-core boundary (`kxnghans/HansOnHub` public MIT core + zero-retention `relay/` Worker vs. `kxnghans/hansonhub-cloud` private commercial repo housing `site/`, `src/site-3d/`, `supabase/`, CSS token audit, schema tests, and commercial cloud/billing roadmap) with clean git history on both repos, shipped the canonical agent skill ([skills/hansonhub/SKILL.md](../skills/hansonhub/SKILL.md)) for `npx skills add kxnghans/HansOnHub`, and verified zero-raw-color ESLint/CSS enforcement across both repositories.
- **Live cross-machine Executor + Relay + Tailscale verification**: Linked persistent `HansOnHub Node` (`kobby-pc` -> `tools.hansonhub.node.*`) and non-expiring full-admin `Tailscale` OAuth (`tools.tailscale.*`) in Executor, enabled Tailscale HTTPS/Serve, and verified blind remote discovery, authenticated Google Drive read, Hacker News browse, same-account `ORIGIN_NOT_ALLOWED` isolation, single-use write approval + replay block, instant local kill switch, `needs_reauth` / cross-origin redirect blocking, and zero-relay private HTTPS MCP directly over Tailscale Serve.

---

## Active Roadmap: To-Do Items

### Phase 0: QA candidate correctness

- [x] HH-25 and HH-30. Installed the packed CLI in a clean Windows directory and initialized MCP offline with the generated pinned npx command. Both release jobs depend on the version and clean install check. [Release findings](review.md#qa-candidate-source-review)
- [x] HH-26 and HH-27. Hosted sync survives browser token expiry and daemon restart. Hosted resume preserves local pause. Pairing expiration still requires login. [Pairing and pause findings](review.md#p1)
- [x] HH-28 and HH-29. Tested refunds for rejected calls and preservation of local per-action blocks on hosted edits. [Relay and policy findings](review.md#p1)
- [ ] HH-31. Sync metadata past each snapshot limit and verify late rows appear in the portal. [Snapshot finding](review.md#p2)

### Phase 1: Pre-Launch Blockers (Deploy, Auth, Release & Benchmarks)

Finish live plumbing, external auth, npm/GitHub release automation, and baseline relay measurements (details in [review.md](review.md#open-gaps-pain-points-and-proposed-mitigations)):

- [ ] Verify live 1-click OAuth import against `https://relay.hansonhub.dev/mcp` in Executor (`apps.importCustom`), Claude (Custom Connector), and Cursor (consent screen, zero initial origin grants, and remote revoke) once `hansonhub-cloud` deploys the updated `site/`.
- [ ] Link npm Trusted Publishing OIDC on `npmjs.com/package/@hansonhub/cli/access` (`kxnghans/HansOnHub`, [release.yml](../.github/workflows/release.yml)), tag `v0.1.0-beta.2` on `main`, and verify cross-OS GitHub Release binaries, `SHA256SUMS.txt`, and npm publish cleanly without manual tokens.
- [ ] Clean up Cloudflare account descriptions in Executor to remove `hansonhub` search noise, then benchmark live `https://relay.hansonhub.dev` (30-call latency delta vs. direct Tailscale Serve targeting `20-100ms`, 6 parallel Free calls verifying 4 succeed and 5-6 return `429 RELAY_BUSY`, failover reconnect time across `wrangler deploy`, and Worker memory) and record measured numbers in [review.md](review.md).

*(Hosted site deployment, Google OAuth Web Client setup, and Stripe billing are tracked in private `kxnghans/hansonhub-cloud/docs/checklist.md`.)*

### Phase 1.5: Hardware Validation, Daily Dogfooding & Builder Onboarding

Validate real-world hardware and daily ergonomics and run early builder onboarding tests:

- [ ] Dogfood HansOnHub daily for 14 days across both `https://relay.hansonhub.dev` and private Tailscale Serve, logging friction and testing opt-in 1Password (`op`) and Bitwarden (`bw`) CLI handoffs (locked vaults, user presence) on non-CAPTCHA TOTP portals while verifying headed human sign-in for CAPTCHA/passkey portals.
- [ ] Run clean hardware installs (`npx @hansonhub/cli@beta init --auto` and tagged binary) on physical macOS (Chrome discovery, Keychain/Touch ID prompts, `LaunchAgent`, stale lock cleanup), Linux desktop/headless (`systemd --user`, `secret-tool`, missing-Chrome recovery), and a fresh Windows host beyond CI.
- [ ] Run 10 to 15 live onboarding sessions with multi-machine/VPS builders, measuring time-to-first-read against the 1-minute target and recording pricing and workflow feedback.

### Phase 2: Public Launch ($0 GTM) & Post-Launch Fast-Follows

Target: 50+ weekly active nodes on a $0 GTM rollout. Keep launch day tight and ship fast-follows cleanly after launch:

- [ ] **Launch assets & 4-wave $0 GTM**: Publish the Hybrid Always-On VPS + Tailscale Exit Node guide (headed Chromium under Xvfb routing through a home Apple TV or Raspberry Pi) and T3 Code setup guide in `guides/`, record the 60-second live split-screen demo, submit the official Executor catalog entry, and run the 4-wave rollout (X build-in-public, T3 Code/Executor/Claude Code/OpenBot Discords, Show HN, Reddit/SEO).
- [ ] **Fast-follow (BYO cloud upload adapters)**: Add direct host-to-cloud upload adapters (Google Drive, iCloud, S3) on top of `HANSONHUB_HOME/staging/` so `capture_download` can push heavy `.mp4`/PDF/CSV files directly from the local machine and return a compact `fileId`/storage handle over the relay.
- [ ] **Fast-follow (Access requests & push channels)**: Evaluate and ship an approval-gated `request_access` MCP tool (strictly unable to self-upgrade policy) plus interactive approval channels (MCP Elicitation, Discord, Telegram, PWA push) alongside existing `approvalWebhookUrl`.
- [ ] **Fast-follow (Platform wrappers & opt-out CLI telemetry)**: Publish thin platform plugin wrappers (`.mcpb`, Claude Code, Antigravity, Cursor, Gemini CLI) in Week 1 post-launch on top of [skills/hansonhub/SKILL.md](../skills/hansonhub/SKILL.md), and optionally add disclosed 1-toggle opt-out PostHog CLI telemetry (zero URLs, zero PII) before Show HN to measure weekly active nodes.

### Phase 3: Always-On Reliability & Local Security Hardening

Target: months 3 to 5 (commercial Always-On Cloud $29/mo and Vault Flight hero mini-game are tracked in private `kxnghans/hansonhub-cloud/docs/checklist.md`):

- [ ] Add an active idle RSS watchdog auto-restart (250 MB / sub-100ms target without dropping detached Chromium), proactive session-health heartbeats (`Healthy` / `Expiring` / `Needs Auth` with silent opt-in `op`/`bw` self-heal), and community auth/allowlist recipes.
- [ ] Evaluate authenticated local browser control (replacing the unauthenticated loopback CDP port) before supporting shared multi-user hosts.

### Phase 4: Teams and Scale

Target: month 6 or later (commercial **Team Governance** at `$25/seat/month` is tracked in private `kxnghans/hansonhub-cloud/docs/checklist.md`):

- [ ] Evaluate an optional Go (`tsnet`) or Rust security sidecar only if enterprise scale or measured runtime profiling warrants it.
- [ ] Revisit fundraising vs. bootstrapping when at least two CEO triggers hold: 1,500+ GitHub stars with organic external PRs/issues, 100+ weekly active nodes, and $3k to $5k+ monthly recurring revenue.

---

## Current delivery status

| Area | Verified state | Open boundary |
| --- | --- | --- |
| Local daemon, CLI & Guest Console | Windows source, compiled binary (`dist/hansonhub.exe`, `0.1.0-beta.2`), 163 unit tests (2,182 assertions), and E2E suite (2 pass, 243 assertions) passing; default `SSRF_BLOCKED`, tiered `Auto`/`Ask`/`Block` policies, client scopes, `Protected`/`Open Browsing` modes, `token rotate`, `pause [--resume]`, `up --tunnel`, `doctor --fix` `/health` + sync-gap checks shipped. | Physical macOS/Linux/fresh-Windows hardware checks; 14-day dogfooding; `op`/`bw` vault testing; idle RSS watchdog; authenticated local CDP control. |
| Browser runtime & Data Plane | 6 MCP tools, exact-origin CDP guard, opener tracking (`HH-09`), `InteractionPacer` (`HH-10`), opt-in `autoLaunch`, upfront selector diagnostics, SPA settle retry and blocked-auth `needs_reauth`, CDP `Storage.clearDataForOrigin`, unlink-safe `profile attach`, sandboxed `staging/` (`upload_file`, `capture_download` SHA-256 receipts), dialogs, waits, and scoped popups shipped. | Post-launch BYO cloud upload adapters (Google Drive, iCloud, S3); `request_access` evaluation; worker-heavy sites and mutating GET guards. |
| Hosted Cloudflare Relay & OAuth 2.1 | Live on `https://relay.hansonhub.dev` (`/health` `200`); RFC 8414 metadata already advertises fragment-free `https://hansonhub.dev/oauth` (live HTTP `200`); capped Free Relay (`record_and_check_relay_usage`) and `503 NODES_PAUSED` verified in unit tests and `wrangler deploy --dry-run`. | Live 1-click OAuth import tests in Executor, Claude, and Cursor; live relay latency, `429 RELAY_BUSY` cap, failover reconnect, and Worker memory benchmarks. |
| Private BYO Tunnels | Live-verified over private Tailscale Serve HTTPS (`allowedHosts`) with zero Cloudflare relay; 1-command `hansonhub up --tunnel tailscale\|cloudflared\|ngrok` and `--public-url` shipped. | 14-day dogfooding; Hybrid Always-On VPS + Tailscale Exit Node guide. |
| Executor Integration | Persistent `HansOnHub Node` (`tools.hansonhub.node.*`) and full-admin `Tailscale` (`tools.tailscale.*`) live. | Live 1-click OAuth `apps.importCustom` verification; Cloudflare account description cleanup; official Executor catalog listing. |
| Supabase Control Plane | `0001` through `0004_entitlements_and_relay_caps.sql` applied live on QA and Prod (0 Security Advisor ERRORs); column-protected entitlements, `set_operator_nodes_paused`, `record_and_check_relay_usage`, and public `site-assets` WebP/SVG buckets live. | Schema, Google OAuth Web Client setup, and Stripe webhook sync are tracked in private `kxnghans/hansonhub-cloud/docs/checklist.md`. |
| Public Site, Control Portal & Packaging | Site, 3D portal, and Supabase migrations moved to private `kxnghans/hansonhub-cloud` (`6/6` schema tests + CSS audit passing); canonical [SKILL.md](../skills/hansonhub/SKILL.md) shipped; `@hansonhub/cli@0.1.0-beta.1` live on npm (`0.1.0-beta.2` ready on `main`). | Link npm Trusted Publishing OIDC and tag `v0.1.0-beta.2`; launch guides (Hybrid VPS, T3 Code), 60s demo, and 4-wave $0 GTM (hosted site/Stripe tracked in `hansonhub-cloud`). |
