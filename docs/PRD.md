# HansOnHub product requirements

## Users and problem

HansOnHub ("Hands-off browser sessions for AI agents") is built for developers who run AI agents across a local workstation and remote hosts and need safe access to logged-in websites that have no usable API.

In the personal AI stack, 1Password, Bitwarden, and Infisical hold static credentials and secrets (not live sessions past Cloudflare, passkeys, OAuth popups, or device checks), Executor routes APIs and MCPs, Tailscale connects machines, and T3 Code, Claude Code, Cursor, and Codex do the reasoning. Half of daily work still lives behind browser logins such as billing portals, vendor dashboards, medical portals, X, LinkedIn, and internal admin panels. DIY Chrome CDP + Tailscale + Playwright MCP setups break on port babysitting, machine reboots, all-or-nothing cookie exposure, and 2 AM expired sessions.

HansOnHub gives any MCP client (Claude, Codex, Gemini, T3 Code, Executor, OpenBot, or VPS bots) one unified endpoint backed by dedicated signed-in Chromium profiles and exact-origin grants, without ever giving the agent passwords or raw cookies. The workload targets individuals and small teams running 1 to 5 concurrent personal or work sessions on a local node (target capacity, not yet benchmarked), not a 500-bot scraping farm.

## Scope guardrails

Four boundaries keep the product focused and trustworthy:

1. **Never build a secret vault**: Passwords, API keys, and `.env` files stay in 1Password, Bitwarden, or Infisical. HansOnHub stores only local Chromium profiles, origin policies, and scoped `hsn_` bearer token hashes.
2. **Keep the relay dumb and zero-retention**: `relay.hansonhub.dev` is a walkie-talkie for small signed JSON commands and receipts, never a competing API gateway or bulk file pipe. Heavy files (`.mp4` videos, medical PDFs, large downloads) never stream through Cloudflare Workers.
3. **Skip disposable scraping farms**: Browserbase and Steel target industrial headless scraping. HansOnHub focuses on trusted, already-signed-in human sessions where origin scoping and approval gates matter most.
4. **No NAS or general file-mover creep**: HansOnHub owns live browser sessions and browser upload/download handoff only. Bulk file syncing and NAS-to-NAS transfers stay in `rclone`, `rsync`, or Syncthing.

## Core experience

- Move from a source checkout, binary, or published npm package (`npx @hansonhub/cli init --auto`) to an approved MCP read with no HansOnHub account (target: under 1 minute, not yet benchmarked), including the copyable "Let Your Agent Set It Up" prompt on `hansonhub.dev` powered by `hansonhub init --auto`.
- Keep the MCP surface razor-thin (6 tools) to protect agent prompt caching and context economy; put setup, configuration (`hansonhub config` with OS Keychain), token rotation (`hansonhub token rotate`), global pause (`hansonhub pause`), profile attach and cookie clearing (`hansonhub profile attach`, `hansonhub profile clear-cookies`), background supervision (`hansonhub service install`), 1-command browser pairing (`hansonhub login`), headless pairing (`hansonhub pair`), 1-command BYO tunnels (`hansonhub up --tunnel tailscale | cloudflared | ngrok` or `--public-url`), update checks (`hansonhub update`), and `hansonhub doctor --fix` triage in the `hansonhub` CLI and Control Portal.
- Offer one universal per-user MCP OAuth 2.1 + PKCE endpoint (`https://relay.hansonhub.dev/mcp`, advertising fragment-free `https://hansonhub.dev/oauth`) so any OAuth-capable MCP client (Executor, Claude, Cursor, Codex) connects through a single URL and operator consent with 1-click revocation, while newly authorized OAuth clients start default-deny on the local node until origins are granted.
- Keep browser sign-in alive across daemon restarts (with opt-in per-profile `autoLaunch`) and report `needs_reauth` honestly when a site expires the session (including HTTP 200 SPA shells, blocked-auth empty shells, and fail-closed `SSO_REDIRECT_NEEDS_REAUTH` hints on ungranted SSO redirects). Do not promise permanent login on medical or banking portals; detect expiry via `session_status` and alert the user cleanly.
- Prioritize headed human sign-in plus `needs_reauth` alerts over headless password replay, because CAPTCHAs, hCaptcha, and passkeys block automated login flows. Password-manager CLI recipes (`op` for 1Password and `bw` for Bitwarden) are strictly opt-in for non-CAPTCHA TOTP portals and require vault-lock and user-presence testing before automation. See [runtime and policy](review.md#browser-runtime-policy-edge-cases-and-security-boundaries).
- Isolate each client in its own browser tab, preserve manually opened operator tabs via CDP opener tracking, and protect operator accounts with gentle anti-ban interaction pacing (`350ms` default per `(profileId, origin)` free in MIT core). Proactive session-health heartbeats (`Healthy` / `Expiring` / `Needs Auth`) are planned for Phase 3.
- Let operators inspect, export, and delete stored metadata from **Data & Privacy** locally and in the Control Portal. See [data and permissions](architecture.md#data-and-permissions).

## Permissions, safety, and browser utility

### Tiered permissions and non-escalation

The local daemon and Control Portal enforce a unified policy model so humans configure rules once and agents run without nagging inside safe bounds:

- **Three permission modes (global default plus per-domain and per-action overrides)**:
  - **Auto (Always Allow)**: Runs hands-off with zero popups for low-risk workflows (such as unattended reads or media downloads on `labs.google` or `gemini.google.com`).
  - **Ask (1-Tap Approval)**: Pauses for human confirmation on sensitive portals or actions (such as file uploads, form submits, or payments on `mychart.org` or banking sites), handled via the Guest Console, Control Portal, and optional `approvalWebhookUrl` today, with MCP Elicitation, Discord, Telegram, and PWA push planned.
  - **Block (Hard Deny)**: Blocked regardless of agent request (password or 2FA changes, account deletions, and unapproved domains).
- **Non-escalation invariant**: Humans own policy in `hansonhub.dev` or the local Guest Console. Agents run freely inside `Auto` rules across any connected MCP client and can never self-upgrade `Ask` to `Auto` or bypass `Block`.
- **Client scopes and profile modes**: Three client scopes (**None** default, **Some** cherry-pick, and **All non-protected** read-only paired with a **Protected** lock flag on sensitive profiles), **Locked** (default) vs. **Open Browsing** (opt-in non-sensitive read-only `*`) profile modes, and curated SPA companion-origin presets (Google Drive, Outlook/M365, GitHub, Notion).
- **SSRF protection**: Hard-blocks non-web schemes (`file://`, `chrome://`) plus loopback and private/link-local/ULA network ranges (`SSRF_BLOCKED`) by default, with explicit `HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1` opt-in reserved for local development and tests. See exact blocked ranges in [architecture](architecture.md#runtime-boundaries).

### Control plane vs. data plane (uploads, downloads, and real-world actions)

To cover everyday web workflows without breaking zero data custody on the relay:

- **Control-plane relay only**: `relay.hansonhub.dev` bridges cloud AI clients to browsers running on your own machines by passing small signed JSON commands and receipts (`2 MiB` Free control-plane ceiling). Cookies stay local and heavy files never transit Cloudflare Workers.
- **Sandboxed local staging + planned BYO cloud storage adapters**: Opt-in per profile (`stagingEnabled`, disabled by default) and strictly confined to `HANSONHUB_HOME/staging/` with path-traversal and symlink guards:
  - **Sandboxed file uploads (`upload_file`)**: Local node attaches a staged file to the browser file chooser on a ~1 KB relay command (gated by `Ask` approval on sensitive portals).
  - **Download capture (`capture_download`)**: Intercepts browser downloads (such as `.mp4` outputs from Google Flow, Gemini, or Vids, or portal PDFs/CSVs) locally into staging with streaming SHA-256 receipts. Direct host-to-BYO-cloud upload adapters (**Google Drive, iCloud, S3**) returning compact storage handles (`fileId` / receipt) remain planned in Phase 2.
- **Real-world browser primitives**: `interact` covers clicks, typing, form submits, native JS dialogs (`alert`, `confirm`, `prompt`), explicit waits, and policy-scoped legitimate popups (`popupIndex`) while unapproved popups stay blocked fail-closed and the MCP tool surface stays at 6 tools.

### Human Control Portal (`hansonhub.dev`)

Standalone `/signin` and the 5-pillar Control Portal (`/console` and `#console`) provide zero-lock-in management across paired nodes:

1. **Sites & Profiles**: Connected sites grouped by profile (*Personal*, *Work*) with live status, 1-click pause/revoke, and per-action `Auto`/`Ask`/`Block` policy toggles.
2. **Nodes & Tunnels**: Paired machines with active transport badges (**HansOn Relay**, **Local**, **Tailscale**, **Cloudflare Tunnel**, **ngrok**) and 1-click copyable BYO tunnel commands beside HansOn Relay.
3. **AI Clients**: Client connection cards (Executor, Claude, Cursor, Codex, Gemini), scope selectors (`None` / `Some` / `All non-protected`), OAuth revocation, and the top-bar **Pause All Nodes** global kill switch.
4. **Activity & Approvals**: Metadata audit feed and pending `APPROVAL_REQUIRED` cards.
5. **Usage & Billing**: Live relay call meter (`used / cap`), active node limits, and a transparent switch between Free (Local / BYO tunnels / Capped Free Relay) and **Get HansOn Relay**.

## Where sessions run

| Mode | Intent | Trade-off |
| --- | --- | --- |
| Local node (Windows verified; macOS/Linux CI-tested) | Free browser on the operator's computer using their real residential IP ($0 proxy cost), reachable locally, via 1-command BYO tunnels, or via HansOn Relay. | Remote agents lose access when the host sleeps or goes offline; real macOS, Linux, and fresh Windows hardware checks remain open. |
| Hybrid Always-On VPS (hypothesis) | Persistent headed Chromium (Xvfb) on a user-managed VPS routing through a home Apple TV or Raspberry Pi Tailscale Exit Node. | Depends on the VPS and home network; assumes $0 proxy cost while the laptop sleeps. |
| Always-On Cloud (hypothesis) | Hosted headed browser container with one dedicated static ISP IP ($29/month hypothesis). | Not live yet; requires custody, isolation, deletion, and unit-economics review before launch. |

## Competitive landscape and moats

- **Local Chrome MCPs** (Playwright MCP, Chrome DevTools MCP, Agent360 Browser MCP, BrowserSkill): Developer plumbing with all-or-nothing cookie access and no multi-node routing or recovery workflow.
- **Multi-profile managers** (amux, bpm): Local workstation helpers rather than always-on cross-device or VPS session routers.
- **Cloud browsers** (Steel, Browserbase, Kernel): Metered browser hours and proxy bandwidth aimed at cloud automation; a free local-first daemon cuts directly against their usage model.

HansOnHub competes on four moats:

1. **Vendor neutrality**: Works across Claude, Codex, Gemini, T3 Code, OpenBot, and Executor without locking sessions to one model vendor.
2. **Operational reliability and `hansonhub doctor --fix`**: Solves real-world failure modes (missing browsers, stale lockfiles, broken MCP client JSON, legacy relay URLs, sync gaps, daemon reattachment, redirect-proof allowlists, companion origins, exit-node routing).
3. **Radical trust and transparency**: MIT open-source core, zero cloud storage of cookies, passwords, or files, zero-retention relay transit, and live **Data & Privacy** inspection UIs.
4. **Community auth and policy recipes**: Shared origin allowlist templates, read/write action rules, and opt-in TOTP portal recipes.

## Targets versus measured benchmarks

All current onboarding, concurrency, and runtime efficiency figures (1-minute local setup, 1 to 5 concurrent sessions, 250 MB idle daemon RSS watchdog, sub-100ms daemon restart, and 20 to 100ms relay latency overhead) are unmeasured product targets. Collect runtime and relay measurements before publishing claims or sizing production tiers. See [runtime and policy](review.md#browser-runtime-policy-edge-cases-and-security-boundaries).

## Open-core licensing, monetization, and fair-use relay strategy

Company arc: build, dogfood, and launch the MIT open-core on a $0 MVP budget, grow bootstrapped MRR through paid relay and Always-On Cloud tiers, and consider YC or Seed funding only after proving traction. Brand name is **HansOnHub**, live at `https://hansonhub.dev` (public site, standalone `/signin`, and 5-pillar Control Portal) and `https://relay.hansonhub.dev` (zero-retention Cloudflare Workers relay), with npm package `@hansonhub/cli` (`hansonhub`).

### Licensing boundary

- **MIT (`kxnghans/HansOnHub`, public repository)**: Local/VPS daemon, CLI (`@hansonhub/cli`), MCP tools, local Guest Console, and zero-retention relay Worker (`relay/`). Maximizes developer trust and clears corporate legal review with zero friction.
- **Commercial / closed-source (`kxnghans/hansonhub-cloud`, private repository)**: Marketing site (`hansonhub.dev`), hosted multi-tenant Control Portal, Supabase control-plane schema, Stripe billing, Always-On Cloud container and Static ISP IP orchestration, and Team Governance (SSO/SAML, org-wide policies, compliance audit retention, 1-click offboarding).
- **Enforcement philosophy**: Architectural separation via hosted infrastructure and commercial Team terms. Never police indie or hobbyist teams self-hosting the MIT core.

### Packaging, CTAs, and relay quotas

Core safety and reliability features are never paywalled: local execution, 1-command BYO tunnels (Tailscale, Cloudflare Tunnel, ngrok, custom public URL), exact origin allowlists, SSRF hard-blocking, tiered permissions, CDP opener tracking, and gentle anti-ban interaction pacing (`InteractionPacer`, `350ms` default) stay free forever in the MIT core.

User-facing upgrade buttons use the clean CTA **"Get HansOn Relay"**, while backend entitlements on `operator_accounts` (Supabase migration `0004`) track internal plan tiers (`free`, `relay`, `pro`, `cloud`, `team`, `enterprise`) and access cohorts (`developer`, `beta_tester`, `public`) ready for Stripe billing and planned disclosed 1-toggle opt-out PostHog CLI telemetry (zero URLs, zero PII).

To keep zero-config remote onboarding effortless without exposing Cloudflare Workers to runaway free-tier costs, the Free tier includes a starter **capped HansOn Relay** allowance enforced across Supabase (`record_and_check_relay_usage`) and `NodeRelayDO`. **HansOn Relay ($15/month)** scales that hosted remote bridge to multi-machine local browsers with zero tunnel setup (your browsers and cookies still live on your own machines), while **Always-On Cloud ($29/month, Phase 3)** will add cloud-hosted 24/7 Chromium containers with dedicated static ISP IPs.

| Tier | Price | Relay fair-use quota | Scope |
| --- | --- | --- | --- |
| Free / MIT Core | $0 | Capped Free Relay: 1 active node, 2 profiles/node, 1,000 calls/month, 60 req/min burst, 4 concurrent, 2 MiB max payload, 30s timeout. | Unlimited local daemon (`127.0.0.1:4321/mcp`), 1-command BYO tunnels (`tailscale`, `cloudflared`, `ngrok`, `--public-url`), 6 MCP tools, Guest Mode, SSRF hard-blocking, tiered policies, local staging, gentle anti-ban pacing, opt-in `op`/`bw` recipes, `hansonhub init --auto`, `doctor --fix`, `config`, `token rotate`, `pause`, `login`, `service install`, `update`, universal MCP OAuth 2.1, and starter capped HansOn Relay. |
| HansOn Relay | $15/month (Stripe billing pending) | 240 req/min, 8 concurrent in-flight, 16 MiB max payload (higher/unlimited monthly relay volume) | Hosted remote relay bridge connecting cloud AI clients (Claude, Executor, Cursor, Codex) to browsers running on your own machines via one OAuth URL. No tunnels to configure, zero payload retention, cookies stay local. Includes multi-node/multi-profile routing, hosted cross-node Control Portal (remote origin grants, synced blocked companion origins, OAuth revocation, live usage meter), remote write approvals, hybrid exit-node guide, and proposed 30-day audit history. |
| Always-On Cloud | $29/month (waitlist / Phase 3) | 240 req/min, 8 concurrent in-flight, 16 MiB max payload | Cloud-hosted 24/7 headed Chromium container with 1 dedicated static ISP IP so sessions stay online when your laptop sleeps (not live yet; Phase 3). |
| Team Governance | $25/seat/month (Phase 4) | 240 req/min, 8 concurrent in-flight, 16 MiB max payload | SSO/SAML, per-employee vaults (employees keep their own paid vendor SaaS seats), shared service-account profiles, org policies, compliance retention, and 1-click offboarding (Phase 4). |

See [Phase 4 delivery gates](checklist.md#phase-4-teams-and-scale) for expansion criteria.
