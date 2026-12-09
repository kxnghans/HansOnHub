# Product requirements

## Users and problem

Start with developers running agents from more than one environment, especially people who use a workstation alongside a cloud agent or VPS. Their password managers keep credentials, their MCP gateways connect to APIs, and their private networks connect machines. They still need a reliable way to use a website that has no adequate API and requires an authenticated browser session.

HansOn provides a single browser MCP entry point for clients such as Codex, Claude, Gemini, T3 Code, and Executor. The same dedicated session can serve approved work across clients while the operator chooses which sites and actions are available. The agent acts through the session without receiving the user's sign-in credentials. The initial workload is personal or small-team work, with roughly one to five concurrent sessions as a sizing assumption.

## Core experience

- Start a local guest session without creating an account or supplying a credit card. The product goal is a short onboarding flow from install to a verified first MCP read. The blueprint calls for a local dashboard, a loopback endpoint, and an npm entry point. See the [first milestone](checklist.md#phase-1--local-mvp-and-dogfood).
- Sign in to a selected site in a dedicated browser profile and explicitly authorize the scope. An agent should be able to see the profiles available to it, check session health, read an approved page, and request interaction within policy. Setup, administration, and diagnostics belong in the CLI or dashboard.
- Keep the browser session available across daemon restarts. When authorization expires, return a clear status and resume after the operator restores it. The blueprint proposes local password-manager assistance through 1Password or Bitwarden. Passkeys, push MFA, and challenges that require user interaction surface to the operator.
- Give the user domain-level policies for read access, approval for writes, and explicitly enabled unattended access for permitted actions. Show enough context to approve or deny a consequential action. Later delivery can reach the web or mobile dashboard, MCP clients with elicitation support, or opted-in notification channels.
- Keep agents' work isolated when they share a node. A tab belongs to its assigned agent, and queued operations should preserve that ownership. Proactive session health should tell the operator which profiles need to be restored before a scheduled task runs.
- Let users see which account, node, policy, and audit metadata the service holds in the Data & Privacy view. Include telemetry controls, JSON export, and account deletion. See the [data boundary](architecture.md#data-and-permissions).

## Where sessions run

| Mode | Product intent | Availability trade-off |
| --- | --- | --- |
| Local node | A free browser on the user's Mac or PC, with private network access when configured. | Remote agents lose access when the host sleeps or goes offline. |
| Hybrid always-on | A user-managed VPS runs the browser. An existing home Tailscale exit node, such as an Apple TV or Raspberry Pi, is an optional routing choice for approved workflows. | Depends on the VPS and any home infrastructure the operator uses. The blueprint assumes no separate proxy bill. |
| Managed always-on | HansOn runs a dedicated browser instance with a stable network identity. | Managed profile custody, isolation, outbound network policy, and operating costs require review before launch. |

## Business and positioning

Build and dogfood a bootstrapped open core on a zero-spend MVP budget. The proposed public brand is **HansOn**, with “Built by HansOn” as the founder-led signature. The blueprint lists `hanson.sh` and `gethanson.dev` as domain candidates and records `hanson.dev` as taken at the time of its Dynadot check. Domain status and renewal cost must be checked before purchase.

| Proposed tier | Price hypothesis | Included value |
| --- | --- | --- |
| Free / MIT core | Free | Local and self-hosted daemon, lean MCP tools, guest mode, domain policy, local sign-in recovery, diagnostics, and private-network access. |
| Pro Connect | $15/month | Managed relay, one dashboard across nodes, approval notifications, hybrid routing support, and a proposed 30-day audit history. |
| Always-On Cloud | $29/month | Hosted headed browser and one dedicated static ISP IP. |
| Team Governance | $25/seat/month | SSO, per-employee vaults, authorized service-account profiles, organization policies, and offboarding. Employees retain the SaaS seats their vendors require. |

The competitive premise is that browser MCPs provide automation primitives, profile managers organize local sessions, and hosted browser providers sell managed capacity. HansOn aims to differentiate through vendor-neutral routing, reliable local session recovery, a usable diagnostic CLI, visible data handling, and community-maintained policy and sign-in recipes. The [launch and fundraising gates](checklist.md#phase-4--teams-and-scale) track which evidence would support an expansion.
