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
- Keep the MCP surface razor-thin (currently 6 tools) to protect agent prompt caching and context economy; put setup, configuration (`hansonhub config` with OS Keychain), background supervision (`hansonhub service install`), 1-command browser pairing (`hansonhub login`), headless pairing (`hansonhub pair`), planned 1-command BYO tunnels (`hansonhub up --tunnel tailscale | cloudflared | ngrok` or `--public-url`), update checks (`hansonhub update`), and `hansonhub doctor --fix` triage in the `hansonhub` CLI and web console.
- Offer one universal per-user MCP OAuth 2.1 + PKCE endpoint (`https://relay.hansonhub.dev/mcp`) so any OAuth-capable MCP client (Executor, Claude, Cursor, Codex) connects through a single URL and operator consent with 1-click revocation, while newly authorized OAuth clients start default-deny on the local node until origins are granted.
- Keep browser sign-in alive across daemon restarts and report `needs_reauth` honestly when a site expires the session (including HTTP 200 SPA shells and fail-closed `SSO_REDIRECT_NEEDS_REAUTH` hints on ungranted SSO redirects). Do not promise permanent login on medical or banking portals; detect expiry via `session_status` and alert the user cleanly.
- Prioritize headed human sign-in plus `needs_reauth` alerts over headless password replay, because CAPTCHAs, hCaptcha, and passkeys block automated login flows. Password-manager CLI recipes (`op` for 1Password and `bw` for Bitwarden) are strictly opt-in for non-CAPTCHA TOTP portals and require vault-lock and user-presence testing before automation. See [runtime and policy](review.md#browser-runtime-policy-edge-cases-and-security-boundaries).
- Isolate each client in its own browser tab, preserve manually opened operator tabs via CDP opener tracking, and protect operator accounts with gentle anti-ban interaction pacing (`350ms` default per `(profileId, origin)` free in MIT core). Proactive session-health heartbeats (`Healthy` / `Expiring` / `Needs Auth`) are planned for Phase 3.
- Let operators inspect, export, and delete stored metadata from **Data & Privacy** locally and in the hosted console. See [data and permissions](architecture.md#data-and-permissions).

## Permissions, safety, and browser utility (target state)

### Tiered permissions and non-escalation

Today's local daemon enforces exact-origin `readAllowed` plus `interactMode` (`deny`, `approve`, `allow`), with single-use write approvals and optional secret-free `approvalWebhookUrl` alerts. Target-state policy extends this into a unified model so humans configure policy once and agents run without nagging inside safe bounds:

- **Three permission modes (global default + per-domain and per-action overrides)**:
  - **Auto (Always Allow)**: Runs hands-off with zero popups for low-risk workflows (such as unattended reads or media downloads on `labs.google` or `gemini.google.com`).
  - **Ask (1-Tap Approval)**: Pauses for human confirmation on sensitive portals or actions (such as file uploads, form submits, or payments on `mychart.org` or banking sites), with planned delivery over MCP Elicitation, Discord, Telegram, and PWA push alongside console and webhook channels.
  - **Block (Hard Deny)**: Blocked regardless of agent request (password or 2FA changes, account deletions, and unapproved domains).
- **Non-escalation invariant**: Humans own policy in `hansonhub.dev` or the local Guest Console. Agents run freely inside `Auto` rules across any connected MCP client and can never self-upgrade `Ask` to `Auto` or bypass `Block`.
- **Client scopes and profile modes**: Add three client scopes (**None** default, **Some** cherry-pick, and **All non-protected** read-only paired with a **Protected** lock flag on sensitive profiles), **Locked** (default) vs. **Open Browsing** (opt-in non-sensitive read-only `*`) profile modes, and curated SPA companion-origin presets during both first-run onboarding and OAuth consent.
- **SSRF protection**: Hard-block `file://`, `chrome://` (already enforced), plus `localhost`, `127.0.0.1`, `[::1]`, and private/link-local LAN IPs (`192.168.x`, `10.x`, `172.16.0.0/12`, `169.254.x`) by default, with explicit loopback opt-in reserved for local development and tests.

### Control plane vs. data plane (uploads, downloads, and real-world actions)

To cover everyday web workflows without breaking zero data custody on the relay:

- **Control-plane relay only**: `relay.hansonhub.dev` passes small signed JSON commands and receipts (~1 to 2 KB control plane plus bounded screenshots). Heavy files never transit Cloudflare Workers.
- **Sandboxed local staging + BYO cloud storage (planned Phase 2)**: Opt-in per profile (disabled by default) and strictly confined to one local staging directory (`HANSONHUB_HOME/staging/`). Pairs directly with the user's own **Google Drive, iCloud, or S3** so cookies, medical records, and media stay on the user's device and own cloud storage:
  - **Sandboxed file uploads**: User drops a document (such as a medical PDF while traveling) into their synced iCloud or Drive folder; the remote agent sends a ~1 KB command over the relay; the local node attaches the staged file to the browser file chooser (gated by `Ask` approval on sensitive portals).
  - **Download capture (`capture_download`)**: Intercepts browser downloads (such as `.mp4` outputs from Google Flow, Gemini, or Vids in autonomous `mediagen` pipelines, or portal PDFs/CSVs) locally into staging and optionally uploads directly from the user's machine to their Google Drive, iCloud, or S3, returning only a compact storage handle (`fileId` or local staging receipt) over the relay.
- **Real-world browser primitives (planned Phase 2)**: Extend agent actions beyond basic clicks/typing to cover native JS dialogs (`alert`, `confirm`, `prompt`), explicit wait primitives, and policy-scoped legitimate tabs/popups while keeping unapproved popups blocked fail-closed and keeping the MCP tool surface lean.

### Human Control Portal (`hansonhub.dev`)

Evolve the Hosted Beta Console (`#console`) into a five-part visual control portal with zero vendor lock-in:

1. **Connected Sites & Profiles**: Visual app grid grouped by browser profile (*Personal*, *Work*) showing live status (`Connected`, `Needs Login`, `Paused`) with 1-click pause and revoke.
2. **Nodes & Tunnels**: Each paired machine with its active transport badge (**HansOn Relay**, **Local**, **Tailscale**, **Cloudflare Tunnel**, **ngrok**) and 1-click copyable BYO tunnel commands right beside HansOn Relay.
3. **AI Clients & Tokens**: Visual connection cards (Executor, Claude, Cursor, Codex, Gemini), scoped `hsn_` token management, and a top-bar **Pause All Nodes** global kill switch.
4. **Live Activity & Approvals**: Real-time metadata audit feed and pending `APPROVAL_REQUIRED` cards.
5. **Usage & Billing**: Live relay call meter (`used / cap`), active node count, and a transparent switch between Free (Local / BYO tunnels) and **Get HansOn Relay**.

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
2. **Operational reliability and `hansonhub doctor --fix`**: Solves real-world failure modes (missing browsers, stale lockfiles, broken MCP client JSON, daemon reattachment, redirect-proof allowlists, companion origins, exit-node routing).
3. **Radical trust and transparency**: MIT open-source core, zero cloud storage of cookies, passwords, or files, zero-retention relay transit, and live **Data & Privacy** inspection UIs.
4. **Community auth and policy recipes**: Shared origin allowlist templates, read/write action rules, and opt-in TOTP portal recipes.

## Targets versus measured benchmarks

All current onboarding, concurrency, and runtime efficiency figures (1-minute local setup, 1 to 5 concurrent sessions, 250 MB idle daemon RSS watchdog, sub-100ms daemon restart, and 20 to 100ms relay latency overhead) are unmeasured product targets. Collect runtime and relay measurements before publishing claims or sizing production tiers. See [runtime and policy](review.md#browser-runtime-policy-edge-cases-and-security-boundaries).

## Open-core licensing, monetization, and fair-use relay strategy

Company arc: build, dogfood, and launch the MIT open-core on a $0 MVP budget, grow bootstrapped MRR through paid relay and Always-On Cloud tiers, and consider YC or Seed funding only after proving traction. Brand name is **HansOnHub**, live at `https://hansonhub.dev` (public site and Hosted Beta Console) and `https://relay.hansonhub.dev` (zero-retention Cloudflare Workers relay), with npm package `@hansonhub/cli` (`hansonhub`).

### Licensing boundary

- **MIT (public repository)**: Local/VPS daemon, CLI, MCP tools, local Guest Console, and zero-retention relay reference code. Maximizes developer trust and clears corporate legal review with zero friction.
- **Commercial / closed-source (separate hosted cloud and enterprise module)**: Multi-tenant hosted web console, Stripe billing, Always-On Cloud container and Static ISP IP orchestration, and Team Governance (SSO/SAML, org-wide policies, compliance audit retention, 1-click offboarding).
- **Enforcement philosophy**: Architectural separation via hosted infrastructure and commercial Team terms. Never police indie or hobbyist teams self-hosting the MIT core.

### Packaging, CTAs, and relay quotas

Core safety and reliability features are never paywalled: local execution, BYO tunnels (Tailscale, Cloudflare Tunnel, ngrok, custom public URL), exact origin allowlists, CDP opener tracking, and gentle anti-ban interaction pacing (`InteractionPacer`, `350ms` default) stay free forever in the MIT core.

User-facing upgrade buttons use the clean CTA **"Get HansOn Relay"** rather than tiered marketing labels, while backend entitlements track internal plan tiers (`free`, `relay` / `pro`, `cloud`, `team`, `enterprise`) and access cohorts (`developer`, `beta_tester`, `public`) on `operator_accounts` alongside Stripe billing and disclosed 1-toggle opt-out PostHog CLI telemetry (zero URLs, zero PII).

To preserve the 30-second zero-config remote "aha" moment from any phone or cloud AI without exposing Cloudflare Workers to runaway free-tier costs, the Free tier keeps a **capped HansOn Relay** allowance instead of paywalling the relay completely on Day 1. Target starter guardrails tighten the current beta relay limits (`60 req/min`, `4` concurrent, `8 MiB` max payload, `30s` timeout, no monthly cap) by adding monthly call caps, node/profile limits, and a tighter control-plane payload ceiling on Free before public launch. Validate paid remote access only after paired-node routing and approvals run reliably in daily dogfooding.

| Tier | Price | Relay fair-use quota | Scope |
| --- | --- | --- | --- |
| Free / MIT Core | $0 | Current beta: 60 req/min, 4 concurrent, 8 MiB payload, 30s timeout. Target launch guardrails: 1 active node, 1 to 2 profiles, 500 to 1,000 relay calls/month, 30 to 60 req/min burst, 1 to 2 MB max payload, 30s timeout. | Unlimited local daemon (`127.0.0.1:4321/mcp`), 1-command BYO tunnels (`tailscale`, `cloudflared`, `ngrok`, `--public-url`), MCP tools, Guest Mode, origin policies, gentle anti-ban pacing, opt-in `op`/`bw` recipes, `hansonhub init --auto`, `hansonhub doctor --fix`, `hansonhub config`, `hansonhub login`, `hansonhub service install`, `hansonhub update`, universal MCP OAuth 2.1, and capped HansOn Relay. |
| HansOn Relay (Pro Connect) | $15/month | 240 req/min, 8 concurrent in-flight, 16 MiB max payload (higher/unlimited monthly relay volume) | Multi-node and multi-profile managed Cloudflare relay, hosted cross-node Control Portal (remote origin grants, synced blocked companion origins, OAuth client revocation, live usage meter), remote write-action approvals, hybrid exit-node guide, and proposed 30-day audit history. |
| Always-On Cloud | $29/month (hypothesis) | 240 req/min, 8 concurrent in-flight, 16 MiB max payload | 1-click hosted headed Chromium container with 1 dedicated static ISP IP (not live yet; Phase 3). |
| Team Governance | $25/seat/month (hypothesis) | 240 req/min, 8 concurrent in-flight, 16 MiB max payload | SSO/SAML, per-employee vaults (employees keep their own paid vendor SaaS seats), shared service-account profiles, org policies, compliance retention, and 1-click offboarding (Phase 4). |

See [Phase 4 delivery gates](checklist.md#phase-4-teams-and-scale) for expansion criteria.
