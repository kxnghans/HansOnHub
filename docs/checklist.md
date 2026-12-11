# HansOnHub delivery checklist

See [project review and open gaps](review.md) for verified fixes and technical gap details.

## Summary of all completed milestones

- **Windows local runtime and full suite verified**: The local runtime passed the full unit and real-Chromium [E2E suite](../tests/e2e/mvp.test.ts) on Windows (152 tests across 32 files, 2,291 assertions, 0 failures: sign-in, scoped MCP reads, screenshots, single-use write approvals, tab isolation, daemon reattachment, SPA sign-in recovery, fail-closed `SSO_REDIRECT_NEEDS_REAUTH` hints, direct local `GET /mcp` SSE, CDP opener tracking, `InteractionPacer`, `hansonhub login`, trusted relay OAuth client zero-trust handling, bidirectional remote policy and blocked-origin sync, optional approval webhook, and official MCP SDK `POST`/`DELETE` forwarding over the relay). Both the source checkout and compiled Windows binary (`dist/hansonhub.exe`) plus `npm pack --dry-run` manifest verification succeeded.
- **Brand, CLI, and onboarding ergonomics complete**: Standardized naming strictly to **HansOnHub**, `hansonhub`, `HANSONHUB_*`, `X-HansonHub-Relay-Secret`, and `hansonhub.db`. Shipped `hansonhub init --auto`, `hansonhub doctor --fix`, `hansonhub config` (with OS Keychain adapters and optional `approvalWebhookUrl`), `hansonhub login` (1-command browser pairing), `hansonhub pair`, `hansonhub service install|uninstall|status [--dry-run]`, `hansonhub update [--check]`, `status` RSS memory reporting, runtime-aware onboarding snippets, and a tag-triggered cross-OS binary release workflow ([release.yml](../.github/workflows/release.yml)).
- **Local cleanup, accessibility, opener tracking, and pacing (`HH-01`, `HH-05`, `HH-09`, `HH-10`)**: Profile deletion and Guest Reset stop Chromium, remove profile directories before SQLite deletion, and serialize concurrent launches ([HH-01](review.md#hh-01-profile-deletion-and-guest-reset-disk-cleanup)). Approval polling preserves keyboard focus safely ([HH-05](review.md#hh-05-approval-refresh-keyboard-focus-preservation)). Browser-level CDP opener tracking preserves manually opened operator tabs while blocking `rel="noopener"` agent popups ([HH-09](review.md#hh-09-cdp-opener-tracking-for-manual-operator-tabs)), and `InteractionPacer` adds free gentle anti-ban write pacing ([HH-10](review.md#hh-10-gentle-anti-ban-interaction-pacing)).
- **Multi-tenant zero-retention relay, live Pages site, and Executor app (`HH-02`, `HH-03`, `HH-04`, `HH-06`, `HH-08`)**: Deployed the multi-tenant Cloudflare Workers relay (`https://hansonhub-relay.hansoncreation.workers.dev`, with `compatibility_flags = ["fetch_redirect_error"]` persisted in [wrangler.toml](../relay/wrangler.toml) and Durable Object hibernation `relayTier` attachment persistence) with per-node SHA-256 verification against Supabase `verify_node_relay_token`, tier-aware fair-use quotas (60 req/min / 4 concurrent / 8 MiB Free Beta Relay; 240 req/min / 8 concurrent / 16 MiB Pro/Cloud/Team), admission caps, upload deadlines, prompt `405` on standalone `GET`, and heartbeat timeout reconnects; verified via live probes (`200 /health`, `405` + `Allow: POST, DELETE` + `Cache-Control: no-store`, `401` missing Bearer, `503 NODE_OFFLINE`, `401` invalid relay secret). Deployed the Cloudflare Pages site (`https://hansonhub.pages.dev`) with pre-rendered static HTML, strict CSP + `connect-src`, wired public `sb_publishable_*` keys for the Hosted Beta Console (`#console`), "Let Your Agent Set It Up" prompt, pricing/quota tiers, and updated Security docs. Updated the live Executor app (`tools.hansonhub`) with cross-platform `nodeSetupGuide` and `relayHealth` (all 5 tools passing).
- **Supabase `0002` hardening, live QA/Prod migrations, and opt-in daemon sync (`HH-07`)**: Authored and applied [0002_beta_hardening_and_pairing.sql](../supabase/migrations/0002_beta_hardening_and_pairing.sql) to both live `hansonhub-qa` and `hansonhub-prod` with `supabase_migrations.schema_migrations` tracking `0001` and `0002` and 0 Security Advisor ERRORs (default-privilege revokes, `TO authenticated` RLS policies, append-only `audit_events` + `SECURITY DEFINER` purge RPC, per-node pairing/rotation/verification RPCs, and `check_control_plane_health`). Wired opt-in `CloudSyncCoordinator` into `DaemonServer` (zero network calls in Guest Mode) and added a cross-OS GitHub Actions CI matrix ([ci.yml](../.github/workflows/ci.yml)).
- **Universal per-user MCP OAuth 2.1, CLI browser pairing, and bidirectional remote grants (`HH-11` through `HH-14`)**: Implemented [0003_oauth_and_remote_grants.sql](../supabase/migrations/0003_oauth_and_remote_grants.sql) (`oauth_clients`, `oauth_authorization_codes`, `oauth_access_tokens` with non-secret column grant, `node_blocked_origins`, `node_policies.source`, and OAuth RPCs), universal `/mcp` OAuth 2.1 + PKCE discovery/registration/token exchange in [relay/src/oauth.ts](../relay/src/oauth.ts) and [relay/src/index.ts](../relay/src/index.ts), Hosted Beta Console `#oauth` consent view, 1-click OAuth revoke, remote origin grants, and 1-click remote **Allow read-only** for synced blocked companion origins in [site/js/console/views.js](../site/js/console/views.js), 1-command `hansonhub login` browser pairing ([login.ts](../src/cli/login.ts)), local default-deny zero-trust enforcement for OAuth clients ([mcp-http.ts](../src/server/mcp-http.ts)), optional secret-free `approvalWebhookUrl` ([approval-webhook.ts](../src/server/approval-webhook.ts)), and fail-closed `SSO_REDIRECT_NEEDS_REAUTH` operator hints ([page-ops.ts](../src/browser/page-ops.ts)).

---

## Active roadmap

### Phase 0: Website visual refinement and UX polish

- [x] Capture baseline screenshots and collages in `dev-assets/hansonhub` (16 baseline captures in `screenshots/baseline/` and 2 collages in `collages/` via OpenCode `deepseek-v4.1-flash-free`, 0 console errors).
- [x] Complete research synthesis (`frontend-design`, Scrollcraft, `hansoncreations` token/icon/search patterns, visual inspirations, and modular `site/` architecture).
- [x] Run baseline design audit with GPT-6.2 Sol (high thinking) using the baseline captures and reference inspirations.
- [x] Implement global design token system, Light/Dark mode (toggle, persistence, system preference), and centralized icon registry in `site/` (`tokens.css`, `base.css`, `icons.js`, `theme.js`, `dom.js`; 0 lint errors).
- [x] Implement recommended search (blank-state curated recommendations, live filtering, and keyboard navigation) in `site/` (`search-index.js`, `search-ui.js`, `search.css`; 0 lint errors).
- [x] Deliver visual-first redesign, text de-densification, and Scrollcraft motion polish across `site/` while preserving `#console`, `#oauth`, and strict CSP (modular ES modules + CSS stylesheets, legacy `site/app.js` retired; `bun run lint` 0 errors).
- [x] Capture post-refinement screenshots and collages in `dev-assets/hansonhub` (25 dark/light/interactive/mobile captures in `screenshots/refined/`, 3 refined collages + `dynamic-web-inspiration-collage.png` in `collages/`).
- [x] Run post-refinement GPT-6.2 Sol review and complete the final polish pass (8.5/10 audit; all 6 polish items plus header fit resolved and verified in live Playwright checks).
- [x] Verify refinement changes per [linting and tests](lint.md) (`bun run lint`, `bun run typecheck`, `bunx tsc -p relay/tsconfig.json --noEmit`, `bun run test:unit`, `bun test`) plus light/dark browser QA (all 5 checks, 152 tests / 2,291 assertions, and 10-route post-polish Playwright QA passed with 0 errors and 0px mobile overflow).
- [x] Deliver Wave 2 `Design.md` polish and finalized brand identity: hybrid glassmorphic-primary / neumorphic-tactile system, polite-GPU WebGL2 ambient caustic shader (`site/js/ambient-shader.js`), Goal Gradient `#docs` progress strip, two-zone architectural footer, local privacy-preserving browser/client/domain brand marks, and finalized dual-polarity Winged-H Globe logo (`site/artwork/logo.svg`, `site/js/icons.js`, `dev-assets/hansonhub/brand/`; verified across all repo gates and Dark/Light Playwright QA).
- [x] Run `updategit` to sync branch, docs, and tracker, then create and refresh Draft PR #20 via `mr-creator` (`feat/site-visual-refinement` -> `feat/per-user-oauth-and-remote-sync`).

### Gate 1: Complete onboarding and release packaging

- [ ] Cut the first tagged GitHub release (`v0.1.0-beta.1`) on `kxnghans/HansOnHub`, publish `hansonhub` publicly to npm (`npx hansonhub up`), and verify the exact clone-to-first-read flow from a clean checkout.
- [ ] Verify clean installs, browser discovery, OS keychain prompts, and stale-lock cleanup on real macOS, Linux, and fresh Windows hardware (beyond CI).

### Gate 2: End-to-end remote node pairing and Executor bridge

- [ ] Link a persistent `HansOnHub Node` in Executor (`tools.hansonhub`) so `tools.hansonhub.node.*` tools stay available.
- [ ] Clean up Cloudflare account descriptions in Executor to remove keyword search noise.
- [ ] Benchmark live relay peak memory, per-node admission capacity, and reconnect latency across a live Cloudflare Worker restart. See [remote pairing, live control plane, and Executor integration](review.md#remote-pairing-live-control-plane-and-executor-integration).

### Gate 3: Control-plane wiring and SQL hardening

- [ ] Add remote write-approval push and elicitation channels beyond the optional webhook (MCP Elicitation, Discord, Telegram, PWA push) and disclosed 1-toggle opt-out PostHog telemetry (zero URLs, zero PII) under [data and permissions](architecture.md#data-and-permissions).

### Phase 1: Daily dogfooding

- [ ] Dogfood HansOnHub daily for 14 days (including private Tailscale access) and log setup and recovery friction.
- [ ] Test opt-in 1Password (`op`) and Bitwarden (`bw`) CLI handoff (locked vaults, user presence) for non-CAPTCHA TOTP portals while keeping headed human sign-in and `needs_reauth` alerts primary.

### Phase 2: Public Core and Pro Connect

Target: weeks 5 to 10 and 50+ weekly active nodes.

- [ ] Register the HansOnHub brand domain (`HansOn.Hub`, keeping the `o` in `HansOnHub`, or registrar fallback if `.hub` is unavailable), point DNS to Cloudflare, and wire public site and relay endpoints.
- [ ] Publish the Hybrid Always-On VPS setup guide (headed Chromium under Xvfb routing through a home Apple TV or Raspberry Pi Tailscale Exit Node).
- [ ] Interview 10 to 15 multi-machine or VPS builders on willingness to pay and setup time versus DIY browser MCP setups; measure time to first read against the 1-minute target.
- [ ] Record a 60-second split-screen demo against a controlled test portal showing 1-URL MCP setup, an approved read, a blocked origin, and expired-session recovery.
- [ ] Execute the $0 GTM rollout: build-in-public clips on X and design partners in T3 Code, Executor, Claude Code, and OpenBot Discords; Show HN, X, `r/ClaudeAI`, `r/selfhosted`, and `r/typescript` launch; official HansOnHub Executor catalog entry, Claude Code / gstack skill, and T3 Code guide; and comparison SEO guides ("HansOnHub vs. Playwright MCP", "Always-on VPS browser agents without proxy fees").
- [ ] Enable Stripe billing for Pro Connect ($15/month) only after managed routing, paired-node sync, and approvals run reliably.

### Phase 3: Always-On and Reliability

Target: months 3 to 5 and $3k to $5k monthly recurring revenue.

- [ ] Add an active idle RSS watchdog auto-restart (250 MB / sub-100ms restart target without dropping detached Chromium sessions), proactive session-health heartbeats, and community auth and allowlist recipes.
- [ ] Evaluate hosted browser unit economics and resolve [hosted profile custody](review.md#hosted-profile-custody) before launching Always-On Cloud ($29/month).
- [ ] Evaluate authenticated local browser control (replacing the unauthenticated loopback CDP port) before supporting shared multi-user hosts.
- [ ] Test whether monitoring and approvals need an Expo/React Native mobile app beyond the responsive hosted web console.

### Phase 4: Teams and Scale

Target: month 6 or later.

- [ ] Confirm team demand before building SSO, per-employee vaults and service-account ownership boundaries, org policies, and 1-click offboarding.
- [ ] Evaluate an optional Go (`tsnet`) or Rust security sidecar only if enterprise scale or measured runtime profiling warrants it.
- [ ] Revisit fundraising vs bootstrapping when at least two signals hold: 1,500+ GitHub stars with organic contributions, 100+ weekly active nodes, and $3k to $5k+ monthly recurring revenue.
