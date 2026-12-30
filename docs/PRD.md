# HansOnHub product requirements

## Build and product maturity

The `0.1.0` source package and pinned Portal artifact identify the Stable release build (`@beta` tracks pre-release builds on `beta.hansonhub.dev`). npm distribution, signing, and physical acceptance have separate [release gates](launch-release-handoff.md). The hosted Control Portal manages paired nodes and HansOn Relay connects to browsers on those nodes. HansOn Cloud and HansOn Teams remain waitlist offerings. Billing test-mode evidence and live onboarding have separate acceptance criteria.

## Users and problem

HansOnHub ("Hands-off, policy-scoped browser sessions for AI agents") is built for developers running AI agents across local workstations and remote hosts who need safe access to logged-in websites that have no usable API.

In the personal AI stack, 1Password, Bitwarden, and Infisical hold static credentials and secrets (not live sessions past Cloudflare, passkeys, OAuth popups, or device checks), Tailscale connects devices, API gateways route APIs, and coding clients like Claude Code, T3 Code, Cursor, and Codex do the reasoning. Half of daily work still lives behind browser logins such as billing portals, vendor dashboards, medical portals, X, LinkedIn, and internal admin panels. DIY Chrome CDP + Tailscale + Playwright MCP setups break on port babysitting, Caddy reverse-proxy stalls, machine reboots, all-or-nothing cookie exposure, and 2 AM expired sessions.

HansOnHub gives any MCP client (Claude Code, T3 Code, Cursor, Codex, Gemini, Executor, or custom agents) one unified endpoint backed by dedicated signed-in Chromium profiles and policy-scoped grants, without handing the agent passwords or raw cookies. It targets individuals and small teams running 1 to 5 concurrent personal or work sessions on a local device (target capacity, not yet benchmarked).

## Scope guardrails

Four boundaries keep the product focused and trustworthy:

1. **Never build a secret vault**: Passwords, API keys, and `.env` files stay in 1Password, Bitwarden, or Infisical. HansOnHub stores only local Chromium profiles, origin policies, and scoped `hsn_` bearer token hashes.
2. **Keep the relay dumb and zero-retention**: `relay.hansonhub.dev` is a walkie-talkie for small signed JSON commands and receipts, never a competing API gateway or bulk file pipe. Heavy files (`.mp4` videos, medical PDFs, large downloads) never stream through Cloudflare Workers.
3. **Skip disposable scraping farms**: Browserbase and Steel target industrial headless scraping. HansOnHub focuses on trusted, already-signed-in human sessions where origin scoping and approval gates matter most.
4. **No NAS or general file-mover creep**: HansOnHub owns live browser sessions and browser upload/download handoff only. Bulk file syncing and NAS-to-NAS transfers stay in `rclone`, `rsync`, or Syncthing.

## Core experience

- Move from a source checkout, binary, or published npm package (`npx @hansonhub/cli init --auto`) to an approved MCP read with no HansOnHub account (target: under 1 minute, not yet benchmarked), including the copyable "Let Your Agent Set It Up" prompt on `hansonhub.dev`.
- Keep the MCP surface razor-thin and tiered (always-on Core tools, per-profile allowlisted Files via `read_staged_file` / file interactions, and per-client allowlisted Advanced via `node_diagnostics` and `request_policy_change`) to protect agent prompt caching and context economy; put setup, configuration (`hansonhub config` with OS Keychain), token rotation (`hansonhub token rotate`), global pause (`hansonhub pause`), profile attach and cookie clearing (`hansonhub profile attach`, `hansonhub profile clear-cookies`), background supervision (`hansonhub service install`), 1-command browser pairing (`hansonhub login`), headless pairing (`hansonhub pair`), 1-command Custom tunnels (`hansonhub up --tunnel tailscale | cloudflared | ngrok` or `--public-url`), update checks (`hansonhub update`), and `hansonhub doctor --fix` triage in the `hansonhub` CLI and Control Portal.
- Ship zero CLI telemetry at v1 launch for maximum developer trust (deferring opt-out PostHog until funnel data is needed), paired with live **Data & Privacy** inspection, JSON export, and 1-click wipe.
- Provide one universal per-user MCP OAuth 2.1 + PKCE endpoint (`https://relay.hansonhub.dev/mcp`, advertising `https://hansonhub.dev/portal/oauth` with rotating `refresh_token` grants) so any OAuth-capable MCP client (Claude Code, T3 Code, Cursor, Codex, Executor, or custom clients) connects through a single URL and operator consent with 1-click revocation.
- Keep browser sign-in alive across daemon restarts (with allowlisted per-profile `autoLaunch`) and report `needs_reauth` honestly when a site expires the session (including HTTP 200 SPA shells, blocked-auth empty shells, and fail-closed `SSO_REDIRECT_NEEDS_REAUTH` hints on ungranted SSO redirects). Do not promise permanent login on medical or banking portals; detect expiry via `session_status` and alert the user cleanly.
- Recover expired sessions automatically first via bundled local vault providers (`1Password` `op`, `Bitwarden` `bw`, `Infisical` `infisical`, `KeePassXC` `keepassxc-cli`, or custom local CLI/MCP providers in `src/browser/credential-provider.ts`) on `sign_in_wall` without exposing secrets to LLMs or relays; escalate to **Remote Interactive Takeover** (CDP screencast + remote input over local Admin API or Relay `POST /nodes/:nodeId/takeover`) only when 2FA, CAPTCHAs, or an unmapped sign-in genuinely requires a human. See [runtime and policy](review.md#browser-runtime-policy-edge-cases-and-security-boundaries).
- Isolate each client in its own browser tab, preserve manually opened operator tabs via CDP opener tracking, protect operator accounts with gentle anti-ban interaction pacing (`350ms` default per `(profileId, origin)` free in MIT core), and guard daemon memory with an active 250 MB idle RSS watchdog (`src/server/watchdog.ts`). Proactive session-health heartbeats (`Healthy` / `Expiring` / `Needs Auth`) remain planned for Phase 3.
- Let operators inspect, export, and delete stored metadata from **Data & Privacy** locally and in the Control Portal. See [data and permissions](architecture.md#data-and-permissions).

## Permissions, safety, and browser utility

### Blocklist defaults, 4-tier inheritance, and canonical glossary

The local daemon enforces the policy model across both the local and hosted Control Portal:

- **Three permission modes (global default plus per-domain and per-action overrides)**:
  - **Auto (Always Allow)**: Runs hands-off with no popups for low-risk workflows (such as unattended reads or media downloads on `labs.google` or `gemini.google.com`).
  - **Ask (1-Tap Approval)**: Pauses for human confirmation on sensitive portals or actions (such as file uploads, form submits, or payments on `mychart.org` or banking sites), handled via the local or hosted Control Portal and optional `approvalWebhookUrl`. Trusted MCP clients with form support can also receive permission proposal review forms. Discord, Telegram, and PWA push remain planned.
  - **Block (Hard Deny)**: Blocked regardless of agent request (password or 2FA changes, account deletions, and unapproved domains).
- **Unified 4-tier control inheritance (`src/contracts/controls.ts`, `src/contracts/resolve-controls.ts`, `src/contracts/site-policy.ts`)**: Evaluates `Global -> Device -> Profile -> Site / Client` with blocklist defaults (`strictMode: false`, `Read` and `Write` **On**, `Files` and `Submit & delete` **Off**, `Allow agents to add sites` **On**) and one-toggle **Strict Mode** (`strictMode: true`) for per-domain allowlisting. Runtime controls use `Off / Auto / On` (`runInBackground`, default `Auto` with `--headless=new`) and `Off / While running / Always` (`keepAwake`, default `While running`); site policy rules use canonical `Allow / Ask / Block` (with backward-compatible legacy alias mapping). Internal non-tracker subresources are auto-allowed in blocklist mode without surfacing companion noise. See [Product principles](PRINCIPLES.md).
- **Prompt-injection-safe agent proposals (shipped)**: Agents may inspect policies and submit `request_policy_change` proposals when asked by the user, but can never silently modify allowlists or self-upgrade `Ask` to `Auto`. Every proposal requires out-of-band 1-tap human confirmation in `hansonhub.dev/portal/` or the local Control Portal.
- **Client access and profile modes**: Clients inherit the 4-tier controls and can override any permission (for example `Write` off for one client to make it read-only) alongside per-client **Core** / **Advanced** tool tiers. A **Protected** lock flag keeps sensitive profiles closed to every agent, **Locked** (default) vs. **Open Browsing** (allowlisted non-sensitive read-only `*`) profile modes remain, and the portal no longer exposes a per-client scope dropdown or companion review cards: third-party page assets load automatically in the default blocklist mode and fall back to exact-host companion grants only under Strict Mode.
- **SSRF protection**: Hard-blocks non-web schemes (`file://`, `chrome://`) plus loopback and private/link-local/ULA network ranges (`SSRF_BLOCKED`) by default, with explicit `HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1` allowlist reserved for local development and tests. See exact blocked ranges in [architecture](architecture.md#runtime-boundaries).

### Control plane vs. data plane (uploads, downloads, and real-world actions)

The hosted management plane persists limited metadata. Relay forwards permitted MCP traffic transiently. The node enforces file access and controls custody:

- **Control-plane relay only**: `relay.hansonhub.dev` bridges cloud AI clients to browsers running on your own machines by forwarding permitted MCP commands, bounded page results, and receipts (`512 KiB` Free / `1 MiB` Paid control-plane ceiling). Cookies stay local and heavy files never transit Cloudflare Workers.
- **Sandboxed Files + verified storage handoff**: Allowlisted per profile (`stagingEnabled`, disabled by default) and strictly confined to `HANSONHUB_HOME/staging/` with path-traversal and symlink guards:
  - **Sandboxed file uploads (`upload_file`)**: Local node attaches a staged file to the browser file chooser on a ~1 KB relay command (gated by `Ask` approval on sensitive portals).
  - **Download capture (`capture_download`)**: Intercepts browser downloads (such as `.mp4` outputs from Google Flow, Gemini, or Vids, or portal PDFs/CSVs) locally into staging with streaming SHA-256 receipts, async jobs, immediate cancellation on revoke, and verified local handoff to approved user-owned storage (**Drive, iCloud, S3**).
- **Real-world browser primitives**: `interact` covers clicks, typing, form submits, native JS dialogs (`alert`, `confirm`, `prompt`), explicit waits, document-bound `@e1` element references, and policy-scoped legitimate popups (`popupIndex`) while unapproved popups stay blocked fail-closed and the core MCP tool surface stays lean.

### Human Control Portal (`hansonhub.dev/portal/`) and unified console

The shared MIT **Vite + React + TypeScript + Radix** portal (`portal/`) builds into both the hosted Control Portal (`https://hansonhub.dev/portal/`, packaged via `dist/portal-cloud/` with Email, Google, and GitHub OAuth + Resend SMTP) and `@hansonhub/cli`'s embedded local Control Portal (`src/dashboard/` at `127.0.0.1:4321`) for hosted/local parity:

1. **Sites & Profiles**: Connected sites grouped by browser profile (*Personal*, *Work*) with live status, 1-click pause/revoke, and policy management.
2. **Devices & Tunnels**: Paired devices with active transport badges (**HansOn Relay**, **Local**, **Tailscale**, **Cloudflare Tunnel**, **ngrok**) and 1-click copyable custom tunnel commands beside HansOn Relay.
3. **AI Clients**: Client connection cards (Claude Code, T3 Code, Cursor, Codex, Executor, Gemini), OAuth revocation, and the top-bar **Pause All Devices** global kill switch.
4. **Activity & Approvals**: Metadata audit feed, policy toggles, and pending `APPROVAL_REQUIRED` / `request_policy_change` cards.
5. **Usage & Billing**: Live relay call meter (`used / cap`), active node count, Custom tunnel links, and Stripe Checkout / Billing Portal controls for **HansOn Relay**. Access grants, subscription status, and public offers are separate. The Portal does not quote a customer-specific recurring charge from catalog pricing, or offer a new Relay checkout for a current entitlement or unresolved billing state.

## Where sessions run

Every pricing card and hosting comparison distinguishes where Chromium executes:

| Mode | Where Chrome runs | Intent | Trade-off |
| --- | --- | --- | --- |
| **HansOnHub** (Free Local Node) | Your Machine | Free browser on the operator's computer using their real residential IP ($0 proxy cost), reachable locally, via 1-command Custom tunnels, or via capped HansOn Relay. | Remote agents lose access when the host sleeps; physical macOS, Linux, and fresh Windows hardware checks remain open. |
| **Hybrid Always-On VPS** (Guide shipped) | Your VPS + Home Exit Node | Persistent headed Chromium (`Xvfb`) on a user-managed VPS routing through a home Apple TV or Raspberry Pi Tailscale Exit Node ([hybrid-vps-tailscale.md](../guides/hybrid-vps-tailscale.md)). | Depends on the VPS and home network; Tailscale Exit Nodes intentionally fail closed if offline so datacenter IPs never leak. |
| **HansOn Cloud** ($29/mo Phase 3 Waitlist) | Hosted 24/7 by HansOnHub | On-demand headed Chromium container (Fly.io Machines or Hetzner + Docker) with 1 dedicated Static ISP IP and temporary live browser view for 1-time 2FA sign-in. | Waitlist-gated (build at 5 to 10 signups); requires abuse/KYC, tenant isolation, encrypted profile custody, deletion guarantees, and unit-economics validation before launch. |

## Competitors, positioning, and survival boundaries

Never pitch HansOnHub as "another Browser MCP." Position it as the policy-scoped session gateway between cloud/local AI agents and real logged-in websites:

- **vs. Password & Secret Managers (1Password, Bitwarden, Infisical)**: They hold static secrets; HansOnHub holds live authenticated browser sessions and policy guardrails, partnering with `op`/`bw` for local re-auth.
- **vs. Official Dev/QA MCPs (Playwright MCP, Chrome DevTools MCP)**: Built for local QA and debugging with high tool/token footprints, default-on telemetry (Chrome DevTools MCP v1.15.0), no remote relay, and no out-of-band human write approvals.
- **vs. Local Extension MCPs (`@agent360/browser-mcp`, Hronaut)**: Local-only and tied to one desktop browser; HansOnHub bridges cloud AI to local or multi-node browsers with unified governance.
- **vs. Cloud Scraping Farms (Browserbase, Steel, Kernel)**: Metered browser hours and proxy GBs aimed at disposable headless scraping; HansOnHub is local-first ($0 compute) for trusted human sessions.
- **vs. Network Meshes (Tailscale)**: Layer-3 VPN pipe; cloud AIs are not on a user's tailnet and raw CDP over Tailscale is all-or-nothing. Tailscale plugs into HansOnHub as a BYO transport or Home Exit Node.

Three above-the-fold messaging pillars anchor site and launch copy:

1. **Zero all-or-nothing cookie risk**: Origin and action guardrails (`Auto` / `Ask` / `Block`) with 1-tap human approvals.
2. **Lean tiered MCP tools, zero CLI telemetry**: No 41-tool context bloat, zero default-on CLI tracking at v1 launch, cookieless IP-discarded `/api/t` web analytics with 1-click opt-out, and full **Data & Privacy** transparency.
3. **Your real IP, reachable from anywhere**: No Caddy reverse proxies, no 5-container homelab stacks, and no Cloudflare 403s. Start free on your own machine (**HansOnHub**), bridge it in 1 click (**HansOn Relay**), or let us host it 24/7 with a dedicated ISP IP (**HansOn Cloud**).

Four architectural defenses mitigate survival risks: redirect-proof CDP allowlists + out-of-band approvals against prompt injection; residential IPs, dedicated Static ISP IPs, and human-paced rate limits against anti-bot escalation; vendor neutrality + lean tiered MCP tool surface + `doctor --fix` against platform absorption; and strict zero-custody architecture positioned exclusively for authorized personal and team access to owned accounts.

## Targets versus measured benchmarks

Live relay `/health` baseline latency (`24ms` min, `35ms` p50, `48ms` p90, `57ms` p95, `364ms` cold max) is measured and within the `20-100ms` target. Remaining onboarding, concurrency, and runtime figures (1-minute local setup, 1 to 5 concurrent sessions, 250 MB idle daemon RSS watchdog, sub-100ms daemon restart, `429 RELAY_BUSY` saturation, failover reconnect time, and Worker memory) are unmeasured product targets. Collect measurements before publishing claims or sizing production tiers. See [runtime and policy](review.md#browser-runtime-policy-edge-cases-and-security-boundaries).

## Open-core licensing, monetization, and launch economics

Modeled launch economics: build, dogfood, and launch publicly for **$0/mo fixed cost** as MIT open-core on Cloudflare Free (unlimited static Workers Static Assets + SQLite Durable Objects with WebSocket Hibernation) + Supabase Free + Stripe, then self-fund production upgrades from the first two subscribers (**Subscriber #1 ($15 MRR)** funds Cloudflare Workers Paid at $5/mo; **Subscriber #2 ($30 MRR)** funds Supabase Pro at $25/mo). Brand name is **HansOnHub**, live at `https://hansonhub.dev` and `https://relay.hansonhub.dev`, with npm package `@hansonhub/cli` (npm distribution and artifact proof are tracked in the release handoff).

### Licensing boundary

- **MIT (`kxnghans/HansOnHub`, public repository)**: Local/VPS daemon, CLI (`@hansonhub/cli`), MCP tools, shared Control Portal source (`portal/`), canonical agent skill, user guides, and zero-retention relay Worker (`relay/`).
- **Commercial / closed-source (`kxnghans/hansonhub-cloud`, private repository)**: Marketing site (`hansonhub.dev`, Astro 5 SSG on Cloudflare Workers Static Assets), hosted multi-tenant Control Portal (`/portal/`), Supabase control-plane schema (`0001` through `0039`), Stripe billing and `/api/t` telemetry endpoints, and planned **HansOn Cloud** and **HansOn Teams** services.
- **Enforcement philosophy**: Architectural separation via hosted infrastructure and commercial Team terms. Never police indie or hobbyist teams self-hosting the MIT core.

### Product family and relay quotas

Core safety and reliability features are never paywalled: local execution, 1-command Custom tunnels (Tailscale, Cloudflare Tunnel, ngrok, custom public URL), exact origin allowlists, SSRF hard-blocking, tiered permissions, CDP opener tracking, and gentle anti-ban interaction pacing (`InteractionPacer`, `350ms` default) stay in the MIT core.

Two-word product names carry explicit **"Where Chrome runs"** badges and zero "Pro" tier clutter. In `hansonhub-cloud`, Stripe Checkout, Billing Portal, and webhook sync (`functions/api/billing/*`, migration `0009`) plus waitlist capture (`join_waitlist`, migration `0008`) are live-verified in Stripe test/sandbox mode at $0 spend; Production switches to live Stripe keys once live business onboarding completes. **HansOn Cloud** and **HansOn Teams** remain waitlist-gated.

| Tier | Where Chrome runs | Price | Relay fair-use quota | Scope |
| --- | --- | --- | --- | --- |
| **HansOnHub** (Free / MIT Core) | Your Machine | $0 | Capped Free Relay: 1 active node, 2 profiles/node, 3,000 calls/month, 60 req/min burst, 4 concurrent, 512 KiB max payload, 30s timeout. | Local daemon (`127.0.0.1:4321/mcp`) and 1-command Custom tunnels (`tailscale`, `cloudflared`, `ngrok`, `--public-url`) with no hosted relay cap, Core + allowlisted Files/Advanced MCP tools, Guest Mode, SSRF hard-blocking, 4-tier control inheritance + `request_policy_change`, allowlisted Files, gentle anti-ban pacing, 250 MB idle RSS watchdog, `hansonhub init --auto`, `doctor --fix`, `config`, `token rotate`, `pause`, `login`, `service install`, `update`, universal MCP OAuth 2.1 (`refresh_token`), and starter capped HansOn Relay. |
| **HansOn Relay** | Your Machine + Managed Bridge | $15/month | 240 req/min, 8 concurrent in-flight, 1 MiB max payload, 10 nodes, 20 profiles/node (higher/unlimited monthly relay quota). | Managed zero-config WebSocket relay (`relay.hansonhub.dev`), synced multi-node Control Portal, remote write approvals, and 30-day metadata audit history (~90%+ gross margin; never hosts Chrome). Checkout, webhook, and Billing Portal verified in test mode; pending live Stripe key swap. |
| **HansOn Cloud** | Hosted 24/7 by HansOnHub | $29/month (Phase 3 Waitlist) | 240 req/min, 8 concurrent in-flight, 1 MiB max payload (plus metered proxy bandwidth & disk allowances) | On-demand 24/7 headed Chromium container + 1 dedicated Static ISP IP (no local laptop or home Exit Node required; temporary live browser view for 1-time 2FA). Build triggered at 5 to 10 waitlist signups. |
| **HansOn Teams** | Your Machines or HansOn Cloud | $25/seat/month (Phase 4 Waitlist) | 240 req/min, 8 concurrent in-flight, 1 MiB max payload | Native Supabase Enterprise SAML 2.0 SSO (defer WorkOS SCIM until enterprise contract demand), per-employee vaults keeping individual SaaS seats, shared service-account profiles, org-wide 5-level policies, compliance retention, and 1-click offboarding. |

See [Phase 4 delivery gates](checklist.md#phase-4-scale-and-fundraising-triggers) for expansion and YC/Seed criteria.
