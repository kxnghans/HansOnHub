# HansOnHub: Execution & Context Tracker

Canonical gap analysis and proposed mitigations live in [project review and open gaps](review.md); current implemented boundaries live in [architecture](architecture.md); full target-state product requirements, scope guardrails, and pricing live in [PRD](PRD.md).

## Summary of All Completed Milestones

- **Local runtime, SSRF guardrails, tiered permissions, and browser hardening (`HH-01`, `HH-05`, `HH-09`, `HH-10`, `HH-14`, `HH-16`, `HH-17`, `HH-19` through `HH-22`)**: Shipped `hansonhub` CLI, loopback `DaemonServer` (`DAEMON_VERSION` from `package.json`), v2 `bun:sqlite` store with idempotent migrations, default SSRF hard-blocking (`SSRF_BLOCKED` + opt-in `HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1`), tiered `Auto`/`Ask`/`Block` per-domain and per-action rules with `password_change`/`account_delete` hard-blocks and non-escalation invariant, `None`/`Some`/`All non-protected` client scopes, `Protected` lock and `Locked`/`Open Browsing` profile modes, curated SPA companion presets, empty `list_profiles` grant hint, `token rotate`, `pause [--resume]` global kill switch (`NODES_PAUSED`), 1-command BYO tunnel wrappers (`up --tunnel tailscale|cloudflared|ngrok` and `--public-url`), `doctor --fix` and `status` `/health` probing with legacy `workers.dev` migration and cloud sync-gap warnings, opt-in per-profile `autoLaunch`, upfront `ELEMENT_NOT_INTERACTABLE`/`SELECTOR_AMBIGUOUS` diagnostics, SPA settle retry and blocked-auth shell `needs_reauth` detection, CDP `Storage.clearDataForOrigin` (`profile clear-cookies`), unlink-safe unmanaged Chrome attach (`profile attach`), sandboxed local staging (`HANSONHUB_HOME/staging/` with `upload_file` and `capture_download` SHA-256 receipts), native JS dialogs, waits, and policy-scoped popups. Verified with 169 unit tests (2,420 assertions across 35 files), 2 real-Chromium E2E tests (243 assertions), strict TypeScript checks, `dist/hansonhub.exe`, and `npm pack --dry-run`.
- **Multi-tenant Cloudflare relay, Supabase `0001` through `0004`, and capped Free Relay (`HH-02`, `HH-03`, `HH-04`, `HH-06`, `HH-07`, `HH-11` through `HH-15`, `HH-18`)**: Deployed custom domains `https://hansonhub.dev` (Pages) and `https://relay.hansonhub.dev` (zero-retention Cloudflare Workers + Durable Objects relay), switched RFC 8414 `authorization_endpoint` to fragment-free `https://hansonhub.dev/oauth`, applied Supabase `0001`, `0002`, `0003`, and `0004_entitlements_and_relay_caps.sql` live to `hansonhub-qa` and `hansonhub-prod` (0 Security Advisor ERRORs) with column-protected `operator_accounts` entitlements, `set_operator_nodes_paused`, and `record_and_check_relay_usage`, enforced capped Free Relay limits (`2 MiB` payload, `1,000` calls/month returning `429 RELAY_MONTHLY_CAP_EXCEEDED`, `503 NODES_PAUSED`, `60 req/min`, `4` concurrent, `30s` timeout), wired `CloudSyncCoordinator` bidirectional grants and remote pause sync, published `@hansonhub/cli@0.1.0-beta.1` on npm, and verified `wrangler deploy --dry-run` plus cross-OS CI and release workflows ([ci.yml](../.github/workflows/ci.yml), [release.yml](../.github/workflows/release.yml)).
- **Production website, standalone `/signin`, 5-pillar Control Portal, and token/asset enforcement (`HH-08`, `HH-23`, `HH-24`)**: Shipped production site copy with standalone `/signin` and the lazy-loaded 5-pillar Control Portal (**Sites & Profiles**, **Nodes & Tunnels**, **AI Clients**, **Activity & Approvals**, **Usage & Billing** with live relay meter, **Get HansOn Relay** CTA, and top-bar **Pause All Nodes** kill switch), deployed public `site-assets` WebP/SVG buckets on QA and Prod Supabase Storage (all 6 URLs verified HTTP 200), lazy-loaded `site/js/vendor/vault-3d.js` strictly on `#home` with polite GPU pausing, relied on Cloudflare Pages' native SPA fallback (no `404.html` or `_redirects` `/index.html` rules that trigger `308` redirects) alongside explicit `Cache-Control` headers, removed dead `.signal-scene` code and 6.78 MB of unused PNGs, and enforced zero raw colors or hardcoded remote asset URLs via [eslint.config.mjs](../eslint.config.mjs) (`bun run lint`: 0 errors, 0 warnings) and [scripts/check-css-tokens.mjs](../scripts/check-css-tokens.mjs) (0 violations across 6 CSS files).
- **Live cross-machine Executor + Relay + Tailscale verification**: Linked persistent `HansOnHub Node` (`kobby-pc` -> `tools.hansonhub.node.*`) and non-expiring full-admin `Tailscale` OAuth (`tools.tailscale.*`) in Executor, enabled Tailscale HTTPS/Serve, and verified blind remote discovery, authenticated Google Drive read, Hacker News browse, same-account `ORIGIN_NOT_ALLOWED` isolation, single-use write approval + replay block, instant local kill switch, `needs_reauth` / cross-origin redirect blocking, and zero-relay private HTTPS MCP directly over Tailscale Serve.

---

## Active Roadmap: To-Do Items

### Phase 1: Live Auth Verification and Daily Dogfooding

Complete external auth setup, verify deployed OAuth endpoints end-to-end, and dogfood across local relay and Tailscale workflows (details in [review.md](review.md#open-gaps-pain-points-and-proposed-mitigations)):

- [ ] Deploy the updated Cloudflare Worker (`relay/`) and Pages (`site/`) builds, then verify 1-click OAuth import against fragment-free `https://hansonhub.dev/oauth` in Executor `apps.importCustom`, Claude, and Cursor.
- [ ] Create a Google Cloud Web Application OAuth 2.0 Client ID/Secret with both Supabase callback URLs (`https://apunsfabsndizoedcbuv.supabase.co/auth/v1/callback` and `https://mlsvewqfkhqfktwiaebn.supabase.co/auth/v1/callback`) and enable Google Sign-In (`external_google_enabled: true`) on QA and Prod Supabase Auth.
- [ ] Dogfood HansOnHub daily for 14 days (across both hosted relay and private Tailscale Serve) and test opt-in 1Password (`op`) and Bitwarden (`bw`) CLI handoff (locked vaults, user presence) for non-CAPTCHA TOTP portals while keeping headed human sign-in primary.

### Phase 1.5: Release Packaging, Live Benchmarks, and Physical Hardware

Ship `v0.1.0-beta.2`, collect live relay measurements, and validate beyond CI on physical hardware:

- [ ] Link npm Trusted Publishing OIDC on `npmjs.com/package/@hansonhub/cli/access` (`kxnghans/HansOnHub`, [release.yml](../.github/workflows/release.yml)) and cut the tagged `v0.1.0-beta.2` GitHub binary and npm release from `main`.
- [ ] Clean up Cloudflare account descriptions in Executor to remove keyword search noise, and benchmark live relay peak Worker memory, multi-client admission capacity, 20 to 100ms latency overhead, and Worker-restart reconnect latency.
- [ ] Verify clean installs, browser discovery, OS keychain prompts, and stale-lock cleanup on physical macOS, Linux, and fresh Windows hardware (beyond CI).

### Phase 2: BYO Cloud Upload Adapters, Approval Channels, Billing, and Public Launch

Target: 50+ weekly active nodes and $0 GTM public launch:

- [ ] Build direct host-to-BYO-cloud upload adapters (Google Drive, iCloud, S3) on top of local `HANSONHUB_HOME/staging/` so `capture_download` can optionally push heavy `.mp4`/PDF/CSV files straight from the operator's machine and return only a compact storage handle (`fileId` / receipt) over the relay.
- [ ] Evaluate and ship an approval-gated `request_access` MCP tool (strictly unable to self-upgrade policy), remote write-approval push/elicitation channels (MCP Elicitation, Discord, Telegram, PWA push), and disclosed 1-toggle opt-out PostHog CLI telemetry (zero URLs, zero PII).
- [ ] Design and build a limited free-roam educational mini-game inside the existing 3D Winged-H hero world (post-launch; design brainstorm deferred, nothing implemented yet). Visitors explore connected AI clients (`Claude`, `Executor`, `Cursor`), browser sessions, and the local policy and approval gate (`127.0.0.1`) hands-on to learn how HansOnHub works. The entry point is a subtle game controller icon anchored near the hero globe stage.
- [ ] Publish the Hybrid Always-On VPS setup guide (headed Chromium under Xvfb routing through a home Apple TV or Raspberry Pi Tailscale Exit Node), interview 10 to 15 multi-machine/VPS builders (measuring time-to-first-read against the 1-minute target), record the 60-second split-screen demo, execute the 4-wave $0 GTM rollout (X build-in-public, T3 Code/Executor/Claude Code/OpenBot Discords, Show HN, Reddit, official Executor catalog entry, comparison SEO guides), and enable Stripe billing for **HansOn Relay** ($15/month) synced to `operator_accounts`.

### Phase 3: Always-On Reliability and Cloud Evaluation

Target: months 3 to 5 and $3k to $5k monthly recurring revenue:

- [ ] Add an active idle RSS watchdog auto-restart (250 MB / sub-100ms restart target without dropping detached Chromium), proactive session-health heartbeats (`Healthy` / `Expiring` / `Needs Auth` with silent opt-in `op`/`bw` self-heal), and community auth/allowlist recipes.
- [ ] Establish the commercial/closed-source repository boundary for hosted cloud orchestration and Stripe billing, evaluate hosted browser unit economics, and resolve [hosted profile custody](review.md#release-packaging-cross-os-hardware-executor-hygiene-and-hosted-custody) before launching Always-On Cloud ($29/month, headed Chromium + 1 dedicated Static ISP IP).
- [ ] Evaluate authenticated local browser control (replacing the unauthenticated loopback CDP port) before supporting shared multi-user hosts, and test whether monitoring and approvals need an Expo/React Native mobile app beyond the responsive web portal.

### Phase 4: Teams and Scale

Target: month 6 or later:

- [ ] Confirm team demand before building Team Governance ($25/seat/month: SSO/SAML, per-employee vaults keeping individual SaaS seats, shared service-account profiles, org-wide policies, compliance audit retention, and 1-click offboarding).
- [ ] Evaluate an optional Go (`tsnet`) or Rust security sidecar only if enterprise scale or measured runtime profiling warrants it.
- [ ] Revisit fundraising vs. bootstrapping when at least two CEO triggers hold: 1,500+ GitHub stars with organic external PRs/issues, 100+ weekly active nodes, and $3k to $5k+ monthly recurring revenue.

---

## Current delivery status

| Area | Verified state | Open boundary |
| --- | --- | --- |
| Local daemon, CLI & Guest Console | Windows source, compiled binary (`dist/hansonhub.exe`, `0.1.0-beta.2`), 169 unit tests (2,420 assertions), and E2E suite (2 pass, 243 assertions) passing; default `SSRF_BLOCKED`, tiered `Auto`/`Ask`/`Block` policies, client scopes, `Protected`/`Open Browsing` modes, `token rotate`, `pause [--resume]`, `up --tunnel`, `doctor --fix` `/health` + sync-gap checks shipped. | Physical macOS/Linux/fresh-Windows hardware checks; 14-day dogfooding; `op`/`bw` vault testing; idle RSS watchdog; authenticated local CDP control. |
| Browser runtime & Data Plane | 6 MCP tools, exact-origin CDP guard, opener tracking (`HH-09`), `InteractionPacer` (`HH-10`), opt-in `autoLaunch`, upfront selector diagnostics, SPA settle retry and blocked-auth `needs_reauth`, CDP `Storage.clearDataForOrigin`, unlink-safe `profile attach`, sandboxed `staging/` (`upload_file`, `capture_download` SHA-256 receipts), dialogs, waits, and scoped popups shipped. | Direct host-to-BYO-cloud upload adapters (Google Drive, iCloud, S3); approval-gated `request_access` evaluation; worker-heavy sites and mutating GET guards. |
| Hosted Cloudflare Relay & OAuth 2.1 | Live on `https://relay.hansonhub.dev`; fragment-free `https://hansonhub.dev/oauth` implemented, capped Free Relay (`2 MiB`, `1,000` calls/mo via `record_and_check_relay_usage`), and `503 NODES_PAUSED` verified in unit tests and `wrangler deploy --dry-run`. | Deploy updated Worker + Pages and verify live 1-click OAuth import in Executor/Claude/Cursor; live relay load and failover benchmarks. |
| Private BYO Tunnels | Live-verified over private Tailscale Serve HTTPS (`allowedHosts`) with zero Cloudflare relay; 1-command `hansonhub up --tunnel tailscale\|cloudflared\|ngrok` and `--public-url` shipped. | 14-day dogfooding; Hybrid Always-On VPS + Exit Node guide. |
| Executor Integration | Persistent `HansOnHub Node` (`tools.hansonhub.node.*`) and full-admin `Tailscale` (`tools.tailscale.*`) live. | Live 1-click OAuth `apps.importCustom` re-test after deploy; Cloudflare description cleanup; official Executor catalog listing. |
| Supabase Control Plane | `0001`, `0002`, `0003`, and `0004_entitlements_and_relay_caps.sql` applied live on QA and Prod (0 Security Advisor ERRORs); column-protected entitlements, `set_operator_nodes_paused`, `record_and_check_relay_usage`, and public `site-assets` WebP/SVG buckets live. | Google Cloud Web OAuth Client ID/Secret to enable Google Sign-In (`external_google_enabled: true`); Stripe webhook sync to `operator_accounts`. |
| Public Site, Control Portal & Packaging | Production standalone `/signin`, lazy-loaded 5-pillar Control Portal + **Pause All Nodes** + **Get HansOn Relay** CTAs, lazy-loaded 3D portal, and zero-raw-color ESLint + CSS token checks passing; `@hansonhub/cli@0.1.0-beta.1` live on npm (`0.1.0-beta.2` packed cleanly). | Deploy updated `site/` to Cloudflare Pages; link npm Trusted Publishing OIDC and tag `v0.1.0-beta.2`; PostHog opt-out telemetry and GTM launch. |
