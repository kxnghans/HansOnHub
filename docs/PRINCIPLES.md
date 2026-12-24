<!-- AGENT NOTE: Do not modify this file during automated or agentic passes unless explicitly requested by the user. -->

# HansOnHub Product Principles

HansOnHub connects remote AI agents to real, signed-in browser sessions running on machines you control. These principles guide every product, UX, and architecture decision in the project.

## 1. Built for the remote operator
Assume the operator is away from the host machine—on a phone, a laptop on the road, or triggering an agent from a cloud workspace. Every core workflow (starting a browser, clearing a sign-in wall, approving a sensitive action, or taking over a tab) must work remotely without requiring physical access to the desktop.

## 2. Useful by default, strict on demand
An agent acts because the user asked it to, and modern AI models already enforce baseline safety. Governance should protect high-stakes boundaries without burying everyday work in approval popups or arbitrary dead-end blocks.

- **Default to Ask, not hard blocks:** If a normal browser can do it and the user has not explicitly placed a Block, HansOnHub should guide or ask rather than dead-ending.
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
- Local password managers (1Password, Bitwarden, Infisical, KeePassXC) run strictly on the host machine—passwords are never passed through an LLM prompt or stored in the cloud.

## 5. Recover automatically; interrupt only when a human is needed
When a session expires, the node should resolve it quietly before bothering the operator:

1. **Zero-tap local autofill:** If the host has a mapped local vault entry for the site, authenticate locally and resume the task automatically.
2. **Interactive remote takeover:** Only escalate to the user when human presence is genuinely required—such as 2FA, CAPTCHAs, or an unmapped sign-in—and provide a live interactive view so it can be resolved from anywhere.

## 6. Stay invisible until visibility is required
Background execution (`--headless=new`) should be the quiet default, not a rigid trap. Under `Auto` visibility, a profile runs headlessly for routine work, steps up to a visible window only when a site demands a real browser surface to clear sign-in or anti-bot checks, and returns cleanly to the background once idle.

## 7. Treat browser sessions as durable state
Signed-in sessions are the core asset. HansOnHub protects them by pinning each profile to a consistent browser engine, shutting Chromium down gracefully so storage flushes cleanly to disk, persisting agent tab ownership across daemon restarts so active work is never orphaned, and quietly refreshing active signed-in origins while idle so rolling sessions stay warm.

## 8. Solve root causes across the whole ecosystem
Never ship a one-off band-aid for a single site, vault app, device, or environment. Design every architectural, UX, and bug-fix decision for multiple operators, operating systems, browser engines, web apps, and vaults from first principles—and propagate each decision cleanly across shared contracts, policy evaluation, daemon runtime, relay, cloud schema, Portal UI, and documentation in lockstep.
