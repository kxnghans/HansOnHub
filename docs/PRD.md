# HansOnHub product requirements

## Users and problem

HansOnHub ("Hands-off browser sessions for AI agents") is built for developers who run AI agents across a local workstation and remote hosts and need safe access to logged-in websites that have no usable API.

In the personal AI stack, 1Password and Bitwarden hold dead credentials (not live sessions past Cloudflare, passkeys, OAuth popups, or device checks), Executor connects apps with APIs and MCPs, and Tailscale connects machines. Half of daily work still lives behind browser logins such as billing portals, vendor dashboards, X, LinkedIn, and internal admin panels. DIY Chrome CDP + Tailscale + Playwright MCP setups break on port babysitting, machine reboots, all-or-nothing cookie exposure, and 2 AM expired sessions.

HansOnHub gives any MCP client (Claude, Codex, Gemini, T3 Code, Executor, or VPS bots) one unified endpoint backed by dedicated signed-in Chromium profiles and exact-origin grants, without ever giving the agent passwords or raw cookies. The workload targets individuals and small teams running 1 to 5 concurrent personal or work sessions on a local node (target capacity, not yet benchmarked), not a 500-bot scraping farm.

## Core experience

- Move from a local source checkout or release package to an approved MCP read with no HansOnHub account (target: under 1 minute, not yet benchmarked), including a planned copyable "Let Your Agent Set It Up" prompt powered by `hansonhub init --auto`. See [Gate 1 onboarding](checklist.md#gate-1-complete-onboarding-and-release-packaging).
- Keep the MCP surface razor-thin (6 tools) to protect agent prompt caching and context economy; put setup, configuration, and `hansonhub doctor` triage in the `hansonhub` CLI and local Guest Console.
- Sign in inside a dedicated Chromium profile and choose which exact origins each MCP client can read or change.
- Keep browser sign-in alive across daemon restarts and report `needs_reauth` clearly when a site expires the session.
- Prioritize headed human sign-in plus `needs_reauth` alerts over headless password replay, because CAPTCHAs, hCaptcha, and passkeys block automated login flows. Password-manager CLI recipes (`op` for 1Password and `bw` for Bitwarden) are strictly opt-in for non-CAPTCHA TOTP portals and require vault-lock and user-presence testing before automation. See [runtime and policy](review.md#runtime-and-policy).
- Support read-only grants, per-write single-use approvals (with planned delivery over MCP Elicitation and Discord, Telegram, or PWA push), and explicitly enabled unattended writes by exact canonical origin.
- Isolate each client in its own browser tab, with planned proactive session-health checks and human-paced rate limits for scheduled tasks.
- Let operators inspect, export, and delete stored data from **Data & Privacy**. See [data and permissions](architecture.md#data-and-permissions).

## Where sessions run

| Mode | Intent | Trade-off |
| --- | --- | --- |
| Local node (Windows alpha verified) | Free browser on the operator's computer using their real residential IP ($0 proxy cost), with private network access when configured. | Remote agents lose access when the host sleeps or goes offline; macOS, Linux, and fresh Windows installs remain unverified. |
| Hybrid Always-On VPS (hypothesis) | Persistent headed Chromium (Xvfb) on a user-managed VPS routing through a home Apple TV or Raspberry Pi Tailscale Exit Node. | Depends on the VPS and home network; assumes $0 proxy cost while the laptop sleeps. |
| Always-On Cloud (hypothesis) | Hosted headed browser container with one dedicated static ISP IP ($29/month hypothesis). | Requires custody, isolation, deletion, and unit-economics review before launch. |

## Competitive landscape and moats

- **Local Chrome MCPs** (Playwright MCP, Chrome DevTools MCP, Agent360 Browser MCP, BrowserSkill): Developer plumbing with all-or-nothing cookie access and no multi-node routing or recovery workflow.
- **Multi-profile managers** (amux, bpm): Local workstation helpers rather than always-on cross-device or VPS session routers.
- **Cloud browsers** (Steel, Browserbase, Kernel): Metered browser hours and proxy bandwidth aimed at cloud automation; a free local-first daemon cuts directly against their usage model.

HansOnHub competes on four moats:

1. **Vendor neutrality**: Works across Claude, Codex, Gemini, T3 Code, and Executor without locking sessions to one model vendor.
2. **Operational reliability and `hansonhub doctor`**: Solves real-world failure modes (stale lockfiles, daemon reattachment, redirect-proof allowlists, companion origins, exit-node routing).
3. **Radical trust and transparency**: MIT open-source core, zero cloud storage of cookies or passwords, and a live **Data & Privacy** inspection UI.
4. **Community auth and policy recipes**: Shared origin allowlist templates, read/write action rules, and opt-in TOTP portal recipes.

## Targets versus measured benchmarks

All current onboarding, concurrency, and runtime efficiency figures (1-minute local setup, 1 to 5 concurrent sessions, 250 MB idle daemon RSS watchdog, sub-100ms daemon restart, and 20 to 100ms relay latency overhead) are unmeasured product targets. Collect runtime and relay measurements before publishing claims or sizing production tiers. See [runtime and policy](review.md#runtime-and-policy).

## Business and pricing hypotheses

Company arc: build, dogfood, and launch the MIT open-core on a $0 MVP budget, grow bootstrapped MRR through Pro Connect and Always-On Cloud, and consider YC or Seed funding only after proving traction. Brand name is **HansOnHub** (target domain: `HansOn.Hub`, keeping the `o` in `HansOnHub`, with registrar fallback check before public launch; CLI: `hansonhub`). Planned Phase 2 billing uses Stripe and planned opt-out CLI telemetry uses PostHog (disclosed, 1-toggle opt-out, zero URLs and zero PII). Validate paid remote access only after paired-node routing and approvals work reliably.

| Tier | Price hypothesis | Scope |
| --- | --- | --- |
| Free / MIT core | Free | Local and self-hosted daemon, MCP tools, guest mode, origin policies, opt-in `op`/`bw` recipes, `hansonhub doctor`, and Tailscale/LAN mode. |
| Pro Connect | $15/month | Managed multi-tenant Cloudflare relay, hosted cross-node console, write-action push approvals, hybrid exit-node guide, and proposed 30-day audit history. |
| Always-On Cloud | $29/month | 1-click hosted headed Chromium container with one dedicated static ISP IP. |
| Team Governance | $25/seat/month | SSO, per-employee vaults (employees keep their own vendor SaaS seats), shared service-account profiles, org policies, and 1-click offboarding. |

See [Phase 4 delivery gates](checklist.md#phase-4-teams-and-scale) for expansion criteria.
