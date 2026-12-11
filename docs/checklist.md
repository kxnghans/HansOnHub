# HansOnHub: Execution & Context Tracker

Canonical gap analysis and proposed mitigations live in [project review and open gaps](review.md); system boundaries live in [architecture](architecture.md); product requirements and pricing live in [PRD](PRD.md).

## Summary of All Completed Milestones

- **Local runtime, security core, and full test suite (Windows verified)**: Shipped `hansonhub` CLI, loopback `DaemonServer`, `bun:sqlite` store, default-deny exact-origin `PolicyEvaluator`, detached Chromium reattachment, CDP opener tracking (`HH-09`), `InteractionPacer` (`HH-10`), SPA `needs_reauth` + `SSO_REDIRECT_NEEDS_REAUTH` hints (`HH-14`), profile/reset disk cleanup (`HH-01`), focus-safe Guest Console (`HH-05`), optional `approvalWebhookUrl`, and opt-in `allowedHosts` for private Tailscale Serve (`HH-16`). Verified with 152 unit tests (2,059 assertions), real-Chromium E2E suite, `eslint`, `tsc --noEmit`, `dist/hansonhub.exe`, and `npm pack --dry-run`.
- **Multi-tenant Cloudflare relay, Supabase control plane, and universal OAuth 2.1 (`HH-02`, `HH-03`, `HH-04`, `HH-06`, `HH-07`, `HH-11` through `HH-15`)**: Deployed custom domains `https://hansonhub.dev` (Pages) and `https://relay.hansonhub.dev` (zero-retention Cloudflare Workers + Durable Objects relay with tier-aware fair-use quotas), applied Supabase `0001` and `0002` hardening migrations live to `hansonhub-qa` and `hansonhub-prod` (0 Security Advisor ERRORs), shipped `0003_oauth_and_remote_grants.sql`, `hansonhub login` browser pairing, bidirectional `CloudSyncCoordinator` sync, `@hansonhub/cli@0.1.0-beta.1` on npm, and cross-OS CI/release workflows ([ci.yml](../.github/workflows/ci.yml), [release.yml](../.github/workflows/release.yml)).
- **Public website visual redesign and 3D Winged-H portal (PRs #20 through #31)**: Delivered hybrid glass-neu Light/Dark design tokens, Three.js 3D Winged-H globe portal (`src/site-3d/winged-portal-scene.ts` -> `site/js/vendor/vault-3d.js`), slim frosted-glass browser cards, rising approval orbs, recommended search, waitlist CTAs, Hosted Beta Console (`#console`), and strict CSP on `https://hansonhub.dev`, verified across Dark/Light Playwright QA and bumped `package.json` to `0.1.0-beta.2`.
- **Live cross-machine Executor + Relay + Tailscale verification**: Linked persistent `HansOnHub Node` (`kobby-pc` -> `tools.hansonhub.node.*`) and non-expiring full-admin `Tailscale` OAuth (`tools.tailscale.*`) in Executor, enabled Tailscale HTTPS/Serve, and verified all core paths live: zero-hint blind remote agent discovery from a second machine, authenticated Google Drive read and Hacker News browse over `relay.hansonhub.dev`, same-account `ORIGIN_NOT_ALLOWED` isolation (`mail.google.com`, `github.com`), single-use write approval + replay block (`APPROVAL_CONSUMED` -> `APPROVAL_INVALID`), instant local kill switch (`hansonhub deny`), `needs_reauth` / cross-origin redirect blocking, and zero-relay private HTTPS MCP directly over Tailscale Serve (`https://laptop-e7mqckk3.tailbeb795.ts.net:8443/mcp`).

---

## Active Roadmap: To-Do Items

### Phase 1: Beta Polish, Friction Removal & Daily Dogfooding

Slam-dunk fixes from live cross-machine testing plus 14-day daily dogfooding (details in [review.md](review.md#open-gaps-pain-points-and-proposed-mitigations)):

- [ ] Replace the `#oauth` fragment in RFC 8414 `authorization_endpoint` ([relay/src/oauth.ts](../relay/src/oauth.ts)) with a fragment-free route (`https://hansonhub.dev/oauth`) and verify 1-click OAuth import in Executor `apps.importCustom`, Claude, and Cursor.
- [ ] Upgrade `hansonhub doctor --fix`, `status`, and both consoles to probe `relayUrl/health`, auto-migrate legacy `workers.dev` URLs to `https://relay.hansonhub.dev`, and warn when `relaySecret` is active without `cloudAccessToken`.
- [ ] Source `DAEMON_VERSION` in [daemon.ts](../src/server/daemon.ts) from `package.json` and verify [0003_oauth_and_remote_grants.sql](../supabase/migrations/0003_oauth_and_remote_grants.sql) migration tracking on live QA and Prod.
- [ ] Add `hansonhub token rotate <client-id>` (CLI + Guest Console) to rotate bearer token hashes without dropping existing origin policies.
- [ ] Add opt-in per-profile `autoLaunch` so authorized remote MCP `navigate` calls wake a stopped Chromium profile instead of returning `BROWSER_UNAVAILABLE`.
- [ ] Improve `interact` selector error diagnostics (distinguish hidden, timed-out, or ambiguous selectors from generic `INTERNAL_ERROR`) and harden SPA settle / blocked-auth-shell `needs_reauth` detection in [page-ops.ts](../src/browser/page-ops.ts).
- [ ] Implement **All / Some / None** client scopes (`None` default, `Some` cherry-pick, `All non-protected` read-only + **Protected** lock flag on sensitive profiles), **Locked vs. Open Browsing** profile modes, curated SPA companion-origin presets, and an actionable console grant hint when `list_profiles` is empty across Local Guest Console onboarding and remote OAuth consent.
- [ ] Dogfood HansOnHub daily for 14 days (across both hosted relay and private Tailscale Serve) and log setup and recovery friction.
- [ ] Test opt-in 1Password (`op`) and Bitwarden (`bw`) CLI handoff (locked vaults, user presence) for non-CAPTCHA TOTP portals while keeping headed human sign-in primary.

### Phase 1.5: Release Packaging, Account Entitlements & Hardware Verification

- [ ] Link npm Trusted Publishing OIDC on `npmjs.com/package/@hansonhub/cli/access` (`kxnghans/HansOnHub`, [release.yml](../.github/workflows/release.yml)) and cut the tagged `v0.1.0-beta.2` GitHub binary + npm release from `main`.
- [ ] Author and apply Supabase migration `0004` adding server-managed account entitlements on `operator_accounts` (`plan_tier`, `access_cohort` for `developer` / `beta_tester` / `public`, `hosted_relay_enabled`, and daily/monthly relay budget caps alongside `NodeRelayDO` per-minute limits).
- [ ] Clean up Cloudflare account descriptions in Executor to remove keyword search noise.
- [ ] Benchmark live relay peak Worker memory, multi-client admission capacity, 20 to 100ms latency overhead, and reconnect latency across a Cloudflare Worker restart.
- [ ] Verify clean installs, browser discovery, OS keychain prompts, and stale-lock cleanup on physical macOS, Linux, and fresh Windows hardware (beyond CI).

### Phase 2: Public Core, Self-Hosted Power Features & Pro Connect

Target: weeks 5 to 10 and 50+ weekly active nodes.

- [ ] Add per-origin cookie/storage clearing via CDP (`Storage.clearDataForOrigin`) and design/build `unmanaged` external Chrome profile/CDP attachment (`hansonhub profile attach`, unlink-safe on delete).
- [ ] Evaluate and ship an approval-gated `request_access` MCP tool plus remote write-approval push/elicitation channels (MCP Elicitation, Discord, Telegram, PWA push) and disclosed 1-toggle opt-out PostHog telemetry (zero URLs, zero PII).
- [ ] Publish the Hybrid Always-On VPS setup guide (headed Chromium under Xvfb routing through a home Apple TV or Raspberry Pi Tailscale Exit Node).
- [ ] Interview 10 to 15 multi-machine or VPS builders on willingness to pay and setup time versus DIY setups; measure time-to-first-read against the 1-minute target.
- [ ] Record a 60-second split-screen demo against a controlled test portal showing 1-URL MCP setup, an approved read, a blocked origin, and expired-session recovery.
- [ ] Execute the $0 GTM rollout (build-in-public clips, T3 Code/Executor/Claude Code/OpenBot communities, Show HN, Reddit, official Executor catalog entry, comparison SEO guides).
- [ ] Enable Stripe billing for Pro Connect ($15/month) synced to `operator_accounts` entitlements once managed routing, cloud sync, and approvals run reliably.

### Phase 3: Always-On Reliability & Cloud Evaluation

Target: months 3 to 5 and $3k to $5k monthly recurring revenue.

- [ ] Add an active idle RSS watchdog auto-restart (250 MB / sub-100ms restart target without dropping detached Chromium), proactive session-health heartbeats, and community auth/allowlist recipes.
- [ ] Evaluate hosted browser unit economics and resolve [hosted profile custody](review.md#release-packaging-cross-os-hardware-executor-hygiene-and-hosted-custody) before launching Always-On Cloud ($29/month).
- [ ] Evaluate authenticated local browser control (replacing the unauthenticated loopback CDP port) before supporting shared multi-user hosts.
- [ ] Test whether monitoring and approvals need an Expo/React Native mobile app beyond the responsive hosted web console.

### Phase 4: Teams and Scale

Target: month 6 or later.

- [ ] Confirm team demand before building SSO, per-employee vaults and service-account ownership boundaries, org policies, and 1-click offboarding.
- [ ] Evaluate an optional Go (`tsnet`) or Rust security sidecar only if enterprise scale or measured runtime profiling warrants it.
- [ ] Revisit fundraising vs. bootstrapping when at least two signals hold: 1,500+ GitHub stars with organic contributions, 100+ weekly active nodes, and $3k to $5k+ monthly recurring revenue.

---

## Current delivery status

| Area | Verified state | Open boundary |
| --- | --- | --- |
| Local daemon, CLI & Guest Console | Windows source, compiled binary, 152 unit tests, and E2E suite passing; opt-in `allowedHosts` shipped (`HH-16`). | Physical macOS/Linux/fresh-Windows checks; `token rotate`, per-profile `autoLaunch`, and All/Some/None UX. |
| Hosted Cloudflare Relay & OAuth 2.1 | Live on `https://relay.hansonhub.dev`; verified cross-machine via Executor and blind remote agent. | Remove `#oauth` fragment from `authorization_endpoint`; live load/failover benchmarks; monthly budget caps. |
| Private Tailscale Self-Hosted | Live-verified over private Tailscale Serve HTTPS (`allowedHosts`) with zero Cloudflare relay. | 14-day dogfooding; VPS + Exit Node guide. |
| Executor Integration | Persistent `HansOnHub Node` (`tools.hansonhub.node.*`) and full-admin `Tailscale` (`tools.tailscale.*`) live. | 1-click OAuth `apps.importCustom` (blocked by `#oauth` fragment); Cloudflare description cleanup. |
| Supabase Control Plane | `0001` and `0002` hardened live on QA/Prod (0 Security Advisor ERRORs); `nodes.relay_tier` write-protected. | Confirm `0003` live parity; add `0004` account-level `plan_tier`, `access_cohort`, and relay caps. |
| Public Site & Packaging | `https://hansonhub.dev` live with 3D portal and `#console`; `@hansonhub/cli@0.1.0-beta.1` live on npm. | Link npm Trusted Publishing OIDC and tag `v0.1.0-beta.2` GitHub binary release. |
