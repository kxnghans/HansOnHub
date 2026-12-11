# HansOnHub product requirements

## Users and problem

HansOnHub ("Hands-off browser sessions for AI agents") is built for developers who run AI agents across a local workstation and remote hosts and need safe access to logged-in websites that have no usable API.

In the personal AI stack, 1Password and Bitwarden hold dead credentials (not live sessions past Cloudflare, passkeys, OAuth popups, or device checks), Executor connects apps with APIs and MCPs, and Tailscale connects machines. Half of daily work still lives behind browser logins such as billing portals, vendor dashboards, X, LinkedIn, and internal admin panels. DIY Chrome CDP + Tailscale + Playwright MCP setups break on port babysitting, machine reboots, all-or-nothing cookie exposure, and 2 AM expired sessions.

HansOnHub gives any MCP client (Claude, Codex, Gemini, T3 Code, Executor, or VPS bots) one unified endpoint backed by dedicated signed-in Chromium profiles and exact-origin grants, without ever giving the agent passwords or raw cookies. The workload targets individuals and small teams running 1 to 5 concurrent personal or work sessions on a local node (target capacity, not yet benchmarked), not a 500-bot scraping farm.

## Core experience

- Move from a source checkout, binary, or published npm package (`npx @hansonhub/cli init --auto`) to an approved MCP read with no HansOnHub account (target: under 1 minute, not yet benchmarked), including the copyable "Let Your Agent Set It Up" prompt on `hansonhub.dev` powered by `hansonhub init --auto`.
- Keep the MCP surface razor-thin (6 tools) to protect agent prompt caching and context economy; put setup, configuration (`hansonhub config` with OS Keychain), background supervision (`hansonhub service install`), 1-command browser pairing (`hansonhub login`) and headless pairing (`hansonhub pair`), update checks (`hansonhub update`), and `hansonhub doctor --fix` triage in the `hansonhub` CLI and local Guest Console.
- Offer one universal per-user MCP OAuth 2.1 + PKCE endpoint (`https://relay.hansonhub.dev/mcp`) so any OAuth-capable MCP client (Executor, Claude, Cursor, Codex) connects through a single URL and operator consent (`#oauth`) with 1-click revocation, while newly authorized OAuth clients still start default-deny on the user's local node until exact origins are granted.
- Sign in inside a dedicated Chromium profile and choose which exact origins each MCP client can read or change, either locally in the Guest Console (`http://127.0.0.1:4321/`) or remotely via bidirectional `source='cloud'` origin grants and synced blocked companion origins in the Hosted Beta Console (`https://hansonhub.dev/#console`). Planned permission UX adds three client scopes (`None` default, `Some` cherry-pick, and `All non-protected` read-only with a `Protected` lock on sensitive profiles), `Locked` vs. `Open Browsing` profile modes, curated SPA companion presets, and scope selection inside both first-run onboarding and OAuth consent.
- Keep browser sign-in alive across daemon restarts and report `needs_reauth` clearly when a site expires the session (including HTTP 200 SPA shells and fail-closed `SSO_REDIRECT_NEEDS_REAUTH` hints when a site redirects to an ungranted SSO or login origin).
- Prioritize headed human sign-in plus `needs_reauth` alerts over headless password replay, because CAPTCHAs, hCaptcha, and passkeys block automated login flows. Password-manager CLI recipes (`op` for 1Password and `bw` for Bitwarden) are strictly opt-in for non-CAPTCHA TOTP portals and require vault-lock and user-presence testing before automation. See [runtime and policy](review.md#runtime-and-policy).
- Support read-only grants, per-write single-use approvals (with local Guest Console, Hosted Beta Console reconciliation via `CloudSyncCoordinator`, optional secret-free `approvalWebhookUrl` alerts, and planned delivery over MCP Elicitation, Discord, Telegram, and PWA push), and explicitly enabled unattended writes by exact canonical origin.
- Isolate each client in its own browser tab, keep manually opened operator tabs open via CDP opener tracking, and protect operator accounts with gentle anti-ban interaction pacing (`350ms` default per `(profileId, origin)` free in MIT core). Proactive session-health heartbeats remain planned for Phase 3.
- Let operators inspect, export, and delete stored data from **Data & Privacy** locally and in the Hosted Beta Console. See [data and permissions](architecture.md#data-and-permissions).

## Where sessions run

| Mode | Intent | Trade-off |
| --- | --- | --- |
| Local node (Windows verified; macOS/Linux CI-tested) | Free browser on the operator's computer using their real residential IP ($0 proxy cost), with private network access when configured. | Remote agents lose access when the host sleeps or goes offline; real macOS, Linux, and fresh Windows hardware checks remain open. |
| Hybrid Always-On VPS (hypothesis) | Persistent headed Chromium (Xvfb) on a user-managed VPS routing through a home Apple TV or Raspberry Pi Tailscale Exit Node. | Depends on the VPS and home network; assumes $0 proxy cost while the laptop sleeps. |
| Always-On Cloud (hypothesis) | Hosted headed browser container with one dedicated static ISP IP ($29/month hypothesis). | Not live yet; requires custody, isolation, deletion, and unit-economics review before launch. |

## Competitive landscape and moats

- **Local Chrome MCPs** (Playwright MCP, Chrome DevTools MCP, Agent360 Browser MCP, BrowserSkill): Developer plumbing with all-or-nothing cookie access and no multi-node routing or recovery workflow.
- **Multi-profile managers** (amux, bpm): Local workstation helpers rather than always-on cross-device or VPS session routers.
- **Cloud browsers** (Steel, Browserbase, Kernel): Metered browser hours and proxy bandwidth aimed at cloud automation; a free local-first daemon cuts directly against their usage model.

HansOnHub competes on four moats:

1. **Vendor neutrality**: Works across Claude, Codex, Gemini, T3 Code, and Executor without locking sessions to one model vendor.
2. **Operational reliability and `hansonhub doctor --fix`**: Solves real-world failure modes (missing browsers, stale lockfiles, broken MCP client JSON, daemon reattachment, redirect-proof allowlists, companion origins, exit-node routing).
3. **Radical trust and transparency**: MIT open-source core, zero cloud storage of cookies or passwords, zero-retention relay transit, and live **Data & Privacy** inspection UIs.
4. **Community auth and policy recipes**: Shared origin allowlist templates, read/write action rules, and opt-in TOTP portal recipes.

## Targets versus measured benchmarks

All current onboarding, concurrency, and runtime efficiency figures (1-minute local setup, 1 to 5 concurrent sessions, 250 MB idle daemon RSS watchdog, sub-100ms daemon restart, and 20 to 100ms relay latency overhead) are unmeasured product targets. Collect runtime and relay measurements before publishing claims or sizing production tiers. See [runtime and policy](review.md#runtime-and-policy).

## Monetization and fair-use relay quota strategy

Company arc: build, dogfood, and launch the MIT open-core on a $0 MVP budget, grow bootstrapped MRR through Pro Connect and Always-On Cloud, and consider YC or Seed funding only after proving traction. Brand name is **HansOnHub**, live at `https://hansonhub.dev` (public site and Hosted Beta Console) and `https://relay.hansonhub.dev` (zero-retention Cloudflare Workers relay), with npm package `@hansonhub/cli` (`hansonhub`).

Core safety and reliability features are never paywalled: local execution, Tailscale/LAN access (including direct `allowedHosts` Tailscale Serve proxying), exact origin allowlists, CDP opener tracking, and gentle anti-ban interaction pacing (`InteractionPacer`, default `350ms` per `(profileId, origin)`) stay free forever in the MIT core. Paid tiers monetize managed multi-tenant infrastructure, higher fair-use relay quotas, cross-node hosted operations, and future hosted browser compute. Planned Phase 1.5/2 control-plane updates add server-managed account cohorts (`developer`, `beta_tester`, `public`), account-level `plan_tier`, `hosted_relay_enabled`, and daily/monthly relay budget caps on `operator_accounts` alongside Stripe billing and disclosed 1-toggle opt-out PostHog CLI telemetry (zero URLs and zero PII). Validate paid remote access only after paired-node routing and approvals run reliably in daily dogfooding.

| Tier | Price | Relay fair-use quota | Scope |
| --- | --- | --- | --- |
| Free / MIT Core | $0 | Free Beta Relay: 60 req/min, 4 concurrent in-flight, 8 MiB max payload (per paired node) | Unlimited local and self-hosted daemon, 6 MCP tools, guest mode, origin policies, gentle anti-ban pacing free in MIT core, opt-in `op`/`bw` recipes, `hansonhub init --auto`, `hansonhub doctor --fix`, `hansonhub config`, `hansonhub login`, `hansonhub service install`, `hansonhub update`, Tailscale/LAN mode, universal MCP OAuth 2.1, and fair-use Free Beta Relay. |
| Pro Connect | $15/month | 240 req/min, 8 concurrent in-flight, 16 MiB max payload (per paired node) | Multi-node managed Cloudflare relay, hosted cross-node Beta Console (remote origin grants, synced blocked companion origins, OAuth client revocation), remote write-action approvals, hybrid exit-node guide, and proposed 30-day audit history. |
| Always-On Cloud | $29/month (hypothesis) | 240 req/min, 8 concurrent in-flight, 16 MiB max payload | 1-click hosted headed Chromium container with 1 dedicated static ISP IP (not live yet; Phase 3). |
| Team Governance | $25/seat/month (hypothesis) | 240 req/min, 8 concurrent in-flight, 16 MiB max payload | SSO, per-employee vaults (employees keep their own vendor SaaS seats), shared service-account profiles, org policies, and 1-click offboarding (Phase 4). |

See [Phase 4 delivery gates](checklist.md#phase-4-teams-and-scale) for expansion criteria.
