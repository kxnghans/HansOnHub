# Product requirements

## Users and problem

HansOnHub is for developers who run agents across a workstation and a remote environment, and need to work with websites that require browser sign-in and lack a usable API.

Multiple MCP clients can share a dedicated signed-in browser profile under separate origin grants, without handing sign-in credentials to the agent. The initial workload targets individuals and small teams running one to five concurrent sessions.

## Core experience

- Get from a local install to an approved MCP read without a HansOnHub account. See [local verification](checklist.md#phase-1-local-verification).
- Sign in inside a dedicated browser profile and choose which origins a client can read or change. Administration and diagnostics stay in the CLI and Guest Console.
- Keep sign-in alive across daemon restarts and report clearly when a site requires re-authentication.
- Support read-only grants, per-write approvals, and explicitly enabled unattended writes by exact origin.
- Isolate each client in its own tab, with planned proactive sign-in checks for scheduled tasks.
- Let operators inspect, export, and delete stored data from **Data & Privacy**. See the [data boundary](architecture.md#data-and-permissions).

## Where sessions run

| Mode | Intent | Trade-off |
| --- | --- | --- |
| Local node (Windows verified) | Free browser on the operator's computer, with private network access when configured. | Remote agents lose access when the host sleeps or goes offline. |
| Hybrid VPS (hypothesis) | A user-managed VPS runs the browser, with optional home Tailscale exit routing. | Depends on the VPS and home network; assumes no separate proxy bill. |
| Managed browser (hypothesis) | Hosted headed browser with a stable network identity. | Requires custody, isolation, deletion, and unit-economics review before launch. |

## Business and pricing hypotheses

Dogfood the MIT core on a zero-spend MVP budget. Validate paid remote access only after managed routing and approvals work reliably.

| Tier | Price hypothesis | Scope |
| --- | --- | --- |
| Free / MIT core | Free | Local and self-hosted daemon, MCP tools, guest mode, origin policies, and diagnostics. |
| Pro Connect | $15/month | Managed relay, cross-node dashboard, approval notifications, and proposed 30-day audit history. |
| Always-On Cloud | $29/month | Hosted headed browser with one dedicated static ISP IP. |
| Team Governance | $25/seat/month | SSO, per-employee and service-account profiles, org policies, and offboarding (employees keep vendor SaaS seats). |

See [Phase 4 delivery gates](checklist.md#phase-4-teams-and-scale) for expansion criteria.
