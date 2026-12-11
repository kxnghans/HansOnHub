# HansOnHub: Execution & Context Tracker

Canonical gap analysis and proposed mitigations live in [project review and open gaps](review.md); current implemented boundaries live in [architecture](architecture.md); full target-state product requirements, scope guardrails, and pricing live in [PRD](PRD.md).

## Summary of All Completed Milestones

- **Local runtime, security core, and full test suite (Windows verified)**: Shipped `hansonhub` CLI, loopback `DaemonServer`, `bun:sqlite` store, default-deny exact-origin `PolicyEvaluator`, detached Chromium reattachment, CDP opener tracking (`HH-09`), `InteractionPacer` (`HH-10`), SPA `needs_reauth` + `SSO_REDIRECT_NEEDS_REAUTH` hints (`HH-14`), profile/reset disk cleanup (`HH-01`), focus-safe Guest Console (`HH-05`), optional `approvalWebhookUrl`, and opt-in `allowedHosts` for private Tailscale Serve (`HH-16`). Verified with 152 unit tests (2,059 assertions), real-Chromium E2E suite, `eslint`, `tsc --noEmit`, `dist/hansonhub.exe`, and `npm pack --dry-run`.
- **Multi-tenant Cloudflare relay, Supabase control plane, and universal OAuth 2.1 (`HH-02`, `HH-03`, `HH-04`, `HH-06`, `HH-07`, `HH-11` through `HH-15`)**: Deployed custom domains `https://hansonhub.dev` (Pages) and `https://relay.hansonhub.dev` (zero-retention Cloudflare Workers + Durable Objects relay with tier-aware fair-use quotas), applied Supabase `0001` and `0002` hardening migrations live to `hansonhub-qa` and `hansonhub-prod` (0 Security Advisor ERRORs), shipped `0003_oauth_and_remote_grants.sql`, `hansonhub login` browser pairing, bidirectional `CloudSyncCoordinator` sync, `@hansonhub/cli@0.1.0-beta.1` on npm, and cross-OS CI/release workflows ([ci.yml](../.github/workflows/ci.yml), [release.yml](../.github/workflows/release.yml)).
- **Public website visual redesign and 3D Winged-H portal (PRs #20 through #31)**: Delivered hybrid glass-neu Light/Dark design tokens, Three.js 3D Winged-H globe portal (`src/site-3d/winged-portal-scene.ts` -> `site/js/vendor/vault-3d.js`), slim frosted-glass browser cards, rising approval orbs, recommended search, waitlist CTAs, Hosted Beta Console (`#console`), and strict CSP on `https://hansonhub.dev`, verified across Dark/Light Playwright QA and bumped `package.json` to `0.1.0-beta.2`.
- **Live cross-machine Executor + Relay + Tailscale verification**: Linked persistent `HansOnHub Node` (`kobby-pc` -> `tools.hansonhub.node.*`) and non-expiring full-admin `Tailscale` OAuth (`tools.tailscale.*`) in Executor, enabled Tailscale HTTPS/Serve, and verified all core paths live: zero-hint blind remote agent discovery from a second machine, authenticated Google Drive read and Hacker News browse over `relay.hansonhub.dev`, same-account `ORIGIN_NOT_ALLOWED` isolation (`mail.google.com`, `github.com`), single-use write approval + replay block (`APPROVAL_CONSUMED` -> `APPROVAL_INVALID`), instant local kill switch (`hansonhub deny`), `needs_reauth` / cross-origin redirect blocking, and zero-relay private HTTPS MCP directly over Tailscale Serve (`https://laptop-e7mqckk3.tailbeb795.ts.net:8443/mcp`).

---

## Active Roadmap: To-Do Items

### Phase 1: Core Reliability, SSRF Guardrails & Tiered Permissions

Target: immediate (weeks 1 to 2). Clear every live-tested friction point, lock down default SSRF boundaries, and upgrade policy enforcement so humans configure rules once and agents run cleanly inside safe bounds (details in [review.md](review.md#open-gaps-pain-points-and-proposed-mitigations)):

- [ ] Replace the `#oauth` fragment in RFC 8414 `authorization_endpoint` ([relay/src/oauth.ts](../relay/src/oauth.ts)) with a fragment-free route (`https://hansonhub.dev/oauth`) and verify 1-click OAuth import in Executor `apps.importCustom`, Claude, and Cursor.
- [ ] Upgrade `hansonhub doctor --fix`, `status`, and both consoles to probe `relayUrl/health`, auto-migrate legacy `workers.dev` URLs to `https://relay.hansonhub.dev`, and warn when `relaySecret` is active without `cloudAccessToken`.
- [ ] Source `DAEMON_VERSION` in [daemon.ts](../src/server/daemon.ts) from `package.json`, verify [0003_oauth_and_remote_grants.sql](../supabase/migrations/0003_oauth_and_remote_grants.sql) migration tracking on live QA and Prod, and add `hansonhub token rotate <client-id>` (CLI + Guest Console) without dropping existing origin policies.
- [ ] Enforce default SSRF hard-blocking in [schemas.ts](../src/contracts/schemas.ts) and [policy.ts](../src/core/policy.ts) for `localhost`, `127.0.0.1`, `[::1]`, and private/link-local LAN IPs (`192.168.x`, `10.x`, `172.16.0.0/12`, `169.254.x`) alongside existing `file://` and `chrome://` scheme blocks, keeping explicit loopback opt-in strictly for local dev/E2E fixtures.
- [ ] Implement unified tiered permissions: global default plus per-domain and per-action **Auto / Ask / Block** overrides (keeping password/2FA changes and account deletions `Block`, and enforcing the non-escalation invariant so agents can never self-upgrade `Ask` to `Auto`), **All / Some / None** client scopes + **Protected** profile lock, **Locked vs. Open Browsing** profile modes, curated SPA companion-origin presets, and an actionable console grant hint when `list_profiles` is empty across onboarding and OAuth consent.
- [ ] Add opt-in per-profile `autoLaunch` so authorized remote MCP `navigate` calls wake a stopped Chromium profile instead of returning `BROWSER_UNAVAILABLE`, improve `interact` selector error diagnostics (`ELEMENT_NOT_INTERACTABLE` / `SELECTOR_AMBIGUOUS`), and harden SPA settle / blocked-auth-shell `needs_reauth` detection in [page-ops.ts](../src/browser/page-ops.ts).
- [ ] Dogfood HansOnHub daily for 14 days (across both hosted relay and private Tailscale Serve) and test opt-in 1Password (`op`) and Bitwarden (`bw`) CLI handoff (locked vaults, user presence) for non-CAPTCHA TOTP portals while keeping headed human sign-in primary.

### Phase 1.5: Release Packaging, Capped Free Relay, BYO Tunnels & Hardware Verification

Target: weeks 2 to 4. Ship `v0.1.0-beta.2`, protect Cloudflare unit economics with a capped Free Relay that preserves the 30-second remote magic moment, ship 1-command BYO tunnels, and validate on physical macOS/Linux/Windows hardware:

- [ ] Link npm Trusted Publishing OIDC on `npmjs.com/package/@hansonhub/cli/access` (`kxnghans/HansOnHub`, [release.yml](../.github/workflows/release.yml)) and cut the tagged `v0.1.0-beta.2` GitHub binary + npm release from `main`.
- [ ] Author and apply Supabase migration `0004` adding server-managed account entitlements on `operator_accounts` (`plan_tier`, `access_cohort` for `developer` / `beta_tester` / `public`, `hosted_relay_enabled`, active node/profile limits, and daily/monthly relay call caps).
- [ ] Enforce capped Free Relay guardrails across `NodeRelayDO` and Supabase (starter targets: `1` active node, `1` to `2` profiles, `500` to `1,000` relay calls/month, `30` to `60` req/min burst, `1` to `2 MB` Free control-plane payload cap, `30s` timeout) so Day 1 remote access stays free without runaway Cloudflare costs.
- [ ] Ship 1-command BYO tunnel wrappers (`hansonhub up --tunnel tailscale | cloudflared | ngrok` and `--public-url`) building on `allowedHosts` so self-hosted users have zero lock-in.
- [ ] Clean up Cloudflare account descriptions in Executor to remove keyword search noise, benchmark live relay peak Worker memory, multi-client admission capacity, 20 to 100ms latency overhead, and Worker-restart reconnect latency.
- [ ] Verify clean installs, browser discovery, OS keychain prompts, and stale-lock cleanup on physical macOS, Linux, and fresh Windows hardware (beyond CI).

### Phase 2: Data-Plane Staging, Human Control Portal & Public Launch

Target: weeks 5 to 10 and 50+ weekly active nodes. Unlock real-world browser workflows without breaking zero relay data custody, upgrade `hansonhub.dev` into the 5-pillar Control Portal, and launch publicly on $0 GTM:

- [ ] Extend browser runtime primitives while keeping the MCP tool surface lean: add native JS dialog (`alert`/`confirm`/`prompt`) handling, explicit wait primitives, policy-scoped legitimate tabs/popups, CDP per-origin cookie/storage clearing (`Storage.clearDataForOrigin`), and `unmanaged` external Chrome profile/CDP attachment (`hansonhub profile attach`, unlink-safe on delete).
- [ ] Build opt-in per-profile sandboxed local staging (`HANSONHUB_HOME/staging/`, disabled by default, strict path containment) paired with BYO cloud storage (**Google Drive, iCloud, S3**) so heavy files never transit `relay.hansonhub.dev`:
  - Support sandboxed file uploads (attaching locally staged user files to browser file pickers via ~1 KB relay commands, `Ask`-gated on sensitive portals).
  - Support `capture_download` (intercepting browser `.mp4`/PDF/CSV downloads locally and optionally uploading straight from the host to Google Drive, iCloud, or S3, returning only the storage handle/`fileId` over the relay for workflows such as autonomous `mediagen` capture).
- [ ] Evolve `hansonhub.dev` (`#console` and `#pricing`) into the 5-pillar Human Control Portal with Executor-style visual transparency and clean **"Get HansOn Relay"** CTAs: (1) Connected Sites & Profiles visual grid (`Connected` / `Needs Login` / `Paused` + 1-click pause/revoke), (2) Nodes & Tunnels transport badges (`HansOn Relay`, `Local`, `Tailscale`, `Cloudflare Tunnel`, `ngrok`) + copyable BYO tunnel commands, (3) AI Clients & Tokens cards + top-bar **Pause All Nodes** global kill switch, (4) Live Activity & Approvals real-time metadata feed, and (5) Usage & Billing live relay meter (`used / cap`).
- [ ] Evaluate and ship an approval-gated `request_access` MCP tool (strictly unable to self-upgrade policy), remote write-approval push/elicitation channels (MCP Elicitation, Discord, Telegram, PWA push), and disclosed 1-toggle opt-out PostHog telemetry (zero URLs, zero PII).
- [ ] Publish the Hybrid Always-On VPS setup guide (headed Chromium under Xvfb routing through a home Apple TV or Raspberry Pi Tailscale Exit Node), interview 10 to 15 multi-machine/VPS builders (measuring time-to-first-read against the 1-minute target), record the 60-second split-screen demo, execute the 4-wave $0 GTM rollout (X build-in-public, T3 Code/Executor/Claude Code/OpenBot Discords, Show HN, Reddit, official Executor catalog entry, comparison SEO guides), and enable Stripe billing for **HansOn Relay** ($15/month) synced to `operator_accounts`.

### Phase 3: Always-On Reliability & Cloud Evaluation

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
| Local daemon, CLI & Guest Console | Windows source, compiled binary, 152 unit tests, and E2E suite passing; opt-in `allowedHosts` shipped (`HH-16`). | Physical macOS/Linux/fresh-Windows checks; default SSRF IP block; `Auto`/`Ask`/`Block` per-action policy; `token rotate`; per-profile `autoLaunch`; 1-command `--tunnel` wrappers. |
| Browser runtime & Data Plane | 6 MCP tools, exact-origin CDP `Fetch` guard, opener tracking (`HH-09`), `InteractionPacer` (`HH-10`), SPA `needs_reauth` hints (`HH-14`); downloads/popups fail-closed. | Sandboxed `staging/` uploads and `capture_download` + BYO storage handoff; native dialogs, waits, and scoped legitimate tabs/popups; selector error taxonomy; CDP cookie clear. |
| Hosted Cloudflare Relay & OAuth 2.1 | Live on `https://relay.hansonhub.dev`; verified cross-machine via Executor and blind remote agent; `30s` timeout and in-memory burst caps active. | Fragment-free `/oauth` endpoint; monthly Free Relay call cap + tighter Free payload cap; live load/failover benchmarks. |
| Private Tailscale Self-Hosted | Live-verified over private Tailscale Serve HTTPS (`allowedHosts`) with zero Cloudflare relay. | 1-command `hansonhub up --tunnel tailscale|cloudflared|ngrok`; 14-day dogfooding; Hybrid VPS + Exit Node guide. |
| Executor Integration | Persistent `HansOnHub Node` (`tools.hansonhub.node.*`) and full-admin `Tailscale` (`tools.tailscale.*`) live. | 1-click OAuth `apps.importCustom` (blocked by `#oauth` fragment); Cloudflare description cleanup; official Executor catalog listing. |
| Supabase Control Plane | `0001` and `0002` hardened live on QA/Prod (0 Security Advisor ERRORs); `nodes.relay_tier` write-protected. | Confirm `0003` live parity; add `0004` account-level `plan_tier`, `access_cohort`, node/profile limits, and monthly relay call caps. |
| Public Site, Control Portal & Packaging | `https://hansonhub.dev` live with 3D portal and form-first `#console`; `@hansonhub/cli@0.1.0-beta.1` live on npm. | 5-pillar visual Control Portal + **Pause All Nodes** kill switch + **"Get HansOn Relay"** CTAs; link npm Trusted Publishing OIDC and tag `v0.1.0-beta.2`. |
