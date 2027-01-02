<!-- AGENT NOTE: Do not modify this file during automated or agentic passes unless explicitly requested by the user. -->

# HansOnHub Product Principles

HansOnHub connects remote AI agents to real, signed-in browser sessions running on machines you control. These principles guide every product, UX, and architecture decision in the project.

## 1. Built for the remote operator
Assume the operator is away from the host machine—on a phone, a laptop on the road, or triggering an agent from a cloud workspace. Every core workflow (starting a browser, clearing a sign-in wall, approving a sensitive action, or taking over a tab) must work remotely without requiring physical access to the desktop.

## 2. Useful by default, strict on demand
An agent acts because the user asked it to, and modern AI models already enforce baseline safety. Governance should protect high-stakes boundaries without burying everyday work in approval popups or arbitrary dead-end blocks.

- **Default to Ask, not hard blocks:** If a normal browser can do it and the user has not explicitly placed a Block, HansOnHub should guide or ask rather than dead-ending.
- **Hub Controls are authoritative (One Control = One Path):** `Block`, `Ask`, and `Allow` mean exactly what they say across the entire inheritance hierarchy (`Global → Device → Profile → Site / Client`) and across every enforcement surface (shared contracts, both policy engines, daemon runtime, MCP tool catalog, Relay, and Portal UI).
  - Never ship a dead toggle, a shadow legacy flag (`stagingEnabled` / `autoLaunch`) that silently overrides a canonical Hub Control, or an unpublished restriction that defeats an operator's `Allow` setting.
  - Arbitrary page JavaScript (`evaluate`) requires explicit Advanced client enrollment. Show this requirement in the Portal and explain it on denial. Enrollment still respects Write, site rules and sensitive-field protections.
  - Protected profiles require explicit profile opt-in for Files and auto-launch. Site and client rules can narrow these permissions. Temporary approvals can satisfy Ask while Files is enabled and must expire on time.
  - Never stamp default `false` / `block` overrides onto lower scopes (profiles or devices) during migration or sync—**missing means inherit**; only explicit operator overrides live on lower scopes.
  - When the operator sets `Files`, `Submit & delete`, `Secrets & sign-in`, `Payments`, or `Add sites` to `Allow` / `On`, HansOnHub must execute (or propose, for `securityConfig: ask`) without hidden extra confirmation walls—while keeping invariant security boundaries intact.
- **Opt-out by default:** Sites are accessible unless explicitly denied or caught by built-in guardrails.
- **Sensible defaults:** `Read` and `Write` start **On**; `Files` and `Submit & delete` start **Off**. Once `Files` is allowed, local transfers up to **5 GiB** run automatically, while larger files request Portal approval (with no artificial ceiling beyond local free disk reserve).
- **Two tiers of friction:** Reserve **Portal approval notifications** for high-stakes or resource-heavy boundaries (`Submit & delete`, transfers above the auto-allow file threshold, `Protected` profiles, `Strict Mode`). Use **conversational agent guidance** (confirming with the user in chat without Portal popup red tape) for low-stakes housekeeping like closing idle unowned tabs on unprotected profiles.
- **Strict Mode (Site opt-in):** Full per-domain allowlisting is always one toggle away for locked-down environments.

## 3. One inheritance model, zero plumbing noise
Every control lives in one place and inherits cleanly downward:

`Global → Device → Profile → Site / Client`

Lower scopes inherit parent defaults automatically and can override any individual control (for example, turning `Write` off for a single client or site to make it read-only). Internal browser mechanics—like third-party subresources and asset domains—are handled automatically and never pushed onto the user.

## 4. Sessions and secrets stay on your machine
HansOnHub is **node-first**. Your browser profiles, cookies, and local vault integrations stay on your own always-on hardware (or your dedicated cloud node) rather than being copied across devices.

- Hosted relays route MCP tool calls, never raw credentials.
- Local password managers and secret vaults (1Password, Bitwarden, Infisical CLI or Direct API, KeePassXC, and custom bridges) execute strictly on the host machine—both domain-bound logins and user-identified non-domain-bound keys/notes/cards are injected locally without raw values ever entering an LLM prompt or cloud database.

## 5. Self-heal automatically; interrupt only when a human is needed
The product should just work. Outside of explicit operator permissions (`Block`, `Ask`, `Protected`, global `NODES_PAUSED`) and real safety boundaries, operational friction must self-heal automatically—never forcing the operator back to their computer to clean up stale locks or pauses:

1. **Self-healing daemon & MCP unblocking:** Idle-expired or closed remote Take Over sessions (with no unresolved interrupted write), orphaned startup pauses, stale Chromium lockfiles, wedged CDP targets, expired handoffs, and transient sign-in circuit-breaker state must clear automatically or be directly recoverable by the MCP agent through permission-governed self-healing tools (`restart_profile(mode: "recover")`, `clear_takeover_handoff`, `manage_tabs`, live vault re-probing)—while strictly respecting every explicit Hub Control, active human Take Over session, and interrupted-write (`pending !== null`) recovery guard.
2. **Zero-tap local autofill:** If the host has a mapped local vault entry for the site and Hub Controls allow it, authenticate locally and resume the task automatically.
3. **Interactive remote takeover:** Escalate to the operator only when human presence or an explicit permission decision is genuinely required—such as 2FA, CAPTCHAs, passkeys, unmapped sign-ins, or high-stakes approvals—and provide a live interactive view so it can be resolved from anywhere.

## 6. Stay invisible until visibility is required
Background execution (`--headless=new`) should be the quiet default, not a rigid trap. Under `Auto` visibility, a profile runs headlessly for routine work, steps up to a visible window only when a site demands a real browser surface to clear sign-in or anti-bot checks, and returns cleanly to the background once idle.

## 7. Treat browser sessions as durable state
Signed-in sessions are the core asset. HansOnHub protects them by pinning each profile to a consistent browser engine, shutting Chromium down gracefully so storage flushes cleanly to disk, persisting agent tab ownership across daemon restarts so active work is never orphaned, and quietly refreshing active signed-in origins while idle so rolling sessions stay warm.

## 8. Solve root causes across the whole ecosystem
Never ship a one-off band-aid for a single site, vault app, device, or environment. Design every architectural, UX, and bug-fix decision for multiple operators, operating systems, browser engines, web apps, and vaults from first principles—and propagate each decision cleanly across shared contracts, policy evaluation, daemon runtime, relay, cloud schema, Portal UI, and documentation in lockstep.

## 9. Enforce security boundaries; let agents drive judgment
Hard runtime blocks belong strictly on real security, privacy, and destructive boundaries—exact HTTPS origin binding, zero-leak vault custody, `Block`/`Ask`/`Allow` Hub Controls, `Protected` profile locks, SSRF prevention, `password_change`/`account_delete` hard-blocks, single-use approvals, and bounded anti-runaway safety caps.

- **Permission-backed blocks only:** Every runtime denial MUST trace directly to either (a) an explicit operator Hub Control (`Block` / `Ask` / `Protected`), or (b) one of the invariant security boundaries above. Never block normal browser workflows (client-generated `blob:`/`data:` downloads, non-card UI iframes, `sr-only` checkboxes, own-tab management, or non-sensitive startup pages) with broad keyword regexes, private browser internals, or single-vendor allowlists when the user's permission is `Allow`.
- **Enforce by CI contract, not memory:** Every Hub Control and every policy-engine parity rule is verified end-to-end by automated contract tests (`tests/unit/permissions-contract-audit.test.ts`). Adding or modifying any control requires proving inheritance, enforcement, Portal persistence, and non-blocking behavior under `Allow` in CI before merge.
- **Observe, don’t second-guess:** The daemon reports factual browser state (observed stage, explicit provider errors, attempt counts) rather than declaring heuristic failures or locking an agent out after a single sign-in attempt when a site moves to 2FA, SSO, or a multi-step flow.
- **Guide with anti-prompt-injection framing:** Pair factual tool observations with trusted agent guidance clearly separated from untrusted page content, screenshots, DOM labels, and filenames—reminding the agent to inspect the live tab, pause before retrying when an outcome is unclear, continue verification without resubmitting credentials, and never repeat an explicit rejection or rate limit.
- **Agent judgment over brittle heuristics:** When a step is ambiguous or conversational (choosing a verification method, deciding whether sign-in succeeded, picking an account handle), let the agent reason from live observations and ask the operator when needed instead of dead-ending behind arbitrary client-side blocks.

## 10. Respect official interfaces, partner ecosystems, and terms of service
Build integrations on documented, sanctioned APIs, CLIs, protocols, and user-authorized workflows—never on undocumented backdoors, reverse-engineered private endpoints, credential scraping, or brittle workarounds that violate a platform's or partner's terms of service.

- **Sanctioned integrations first:** When connecting to password managers, identity providers, cloud services, or third-party tools, use official CLIs, public SDKs, standard protocols (OAuth 2.1, PKCE, RFC 8628, CDP/Playwright), or explicit partner-approved integration paths.
- **Respect site and service boundaries:** Never circumvent CAPTCHAs, anti-bot challenges, device attestation, or platform access controls. When a site requires human verification or an official API/partner path, escalate cleanly to the operator or use the official API instead of attempting to bypass it.
- **Partner-ready architecture:** Design integrations so they can mature into official partner relationships without rewrites, keeping user consent, attribution, auditability, and least-privilege access clear at every boundary.

## 11. Catch up every release surface in lockstep
A release is not complete when one repository merges or one package publishes—every surface in the target channel (prerelease/beta or production) must catch up together and verify cleanly against the same contract before sign-off.

- **Canonical release surfaces (beta and production):**
  1. **Control Portal:** Hosted static bundle, runtime configuration, and verified channel artifact pin.
  2. **Marketing, docs, and releases site:** Public routes, release links, install commands, and channel metadata.
  3. **Relay and edge APIs:** Deployed worker bundles, wire-protocol negotiation, and channel-isolated billing/auth configuration.
  4. **CLI and native platform packages:** Published channel dist-tag, cross-OS standalone binaries, and signed release checksums/channel metadata.
  5. **Connected managed device daemons:** Eligible managed installations on that channel updated cleanly via signed, idle-safe updates with rollback verification.
  6. **Control-plane database and migrations:** Schema migrations applied, verified against role/RLS policy checks, and triaged against security advisors.
- **Strict lane isolation:** Development, prerelease/beta, and production lanes remain strictly isolated—never cross-deploy artifacts, billing modes, credentials, or migrations across lanes, and never assume local developer tooling or single-host state represents fleet-wide release completion.

## 12. Verify through real user and agent behavior
Green mocked unit tests are not proof that an interactive product works. Verify changes the way operators and agents actually experience them.

- **Right test at the right layer:** Use fast unit and contract tests for pure logic, schemas, cryptography, and permission invariants; use real-browser, real-input, real-protocol E2E tests for every interactive workflow (Watch/Control streaming, pointer/drag/scroll/keyboard ergonomics, local & custom vaults, blind payment fills, CLI commands, and Portal notifications).
- **Inspect real visual and motion evidence:** Review rendered screenshots across viewports and states—and measure actual FPS, latency, bandwidth, and host resource footprint on streaming paths—before calling UX or performance ready.
- **Turn live findings into permanent regression suites:** Every bug caught through real-behavior testing must graduate into an automated E2E regression test rather than staying a one-off manual check.
