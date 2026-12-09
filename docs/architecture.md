# Architecture

The repository is at the documentation stage. There are no application entry points, manifests, database schemas, or deployed services to diagram. The components below are design targets for the [delivery checklist](checklist.md).

## Local node

```mermaid
flowchart LR
    Operator(["Operator"]) --> CLI(["hanson CLI"])
    CLI --> Host(["Bun daemon"])
    Client(["MCP client"]) --> MCP(["Local MCP endpoint"])
    MCP --> Policy{{"Client and profile<br/>policy checks"}}
    Policy --> Host
    Host --> DB[("Local SQLite")]
    Host --> Browser(["Dedicated Chromium<br/>via Playwright"])
    Browser --> Profile[("Browser profile<br/>on host disk")]
    Browser --> Site["Authorized website"]
    Operator --> Browser
```

The TypeScript/Bun daemon owns browser lifecycle, policy checks, and local configuration. Chromium owns its persistent profile. Starting the browser independently lets the daemon reconnect after a restart. The blueprint proposes platform service supervision for later releases. The browser continues running during a daemon restart only if both process lifetime and profile reattachment hold on the target OS. See [runtime and distribution checks](review.md#runtime-and-distribution).

The blueprint picks Chromium with `playwright-core` for page and accessibility operations and CDP request interception as a candidate for network policy enforcement. Keep browser control confined to the node. Safari profile import and movement of sessions across browsers or hosts are outside the supported runtime design. Browser storage access, device-bound sessions, and changes in browser environment can all affect portability.

Keep the MCP interface to profile discovery, navigation, bounded page reads and screenshots, interaction, and auth status. The blueprint proposes stdio and Streamable HTTP via the official MCP SDK. The first slice can prove one local transport. Put start, onboarding, allowlist editing, diagnostics, service management, configuration, and updates in the CLI or dashboard. Machine-readable diagnostics should describe the failure without printing secrets or page content.

## Connected control plane

```mermaid
flowchart LR
    Client(["Remote MCP client"]) --> Relay(["Cloudflare Workers<br/>and Durable Objects"])
    Relay --> NodeAuth{{"Paired node<br/>and client identity"}}
    NodeAuth --> Daemon(["Bun daemon<br/>on browser host"])
    Daemon --> Browser(["Dedicated Chromium"])
    User(["Operator"]) --> Dashboard(["Web dashboard / PWA"])
    Dashboard --> Auth{{"Supabase Auth<br/>and authorization"}}
    Auth --> DB[("Supabase Postgres<br/>control metadata")]
    Dashboard --> Relay
```

Remote routing comes after a local workflow works. The proposed relay forwards authorized MCP traffic over hibernatable WebSocket connections. Supabase Auth and Postgres hold the control plane, with GitHub, Google, and passkey sign-in as candidates. The daemon still enforces node, profile, and action policy. A hosted browser introduces an independent profile-custody decision. See [hosted profile custody](review.md#hosted-profile-custody).

## Data and permissions

| Boundary | Data and access |
| --- | --- |
| Browser host | Chromium keeps session material in its dedicated profile. Local SQLite holds node configuration and policy. Use OS-backed secret storage where needed, with restricted filesystem permissions. |
| Agent client | Authorized tools return only requested, policy-scoped page data. Treat page text as untrusted input. Keep raw browser control and config administration outside the agent interface. |
| Connected control plane | Persist account, device/profile metadata, scoped policy, and minimal audit records. Cookies, session tokens, vault credentials, page payloads, screenshots, and private form inputs stay out of cloud control-plane storage, logs, and telemetry. |
| Relay | Route authorized requests in transit. Treat page payloads passing through the relay as sensitive and prevent durable retention. Keep node pairing, grants, revocation, and approval decisions attributable to the requesting client. |

Restrict local HTTP to loopback and require a trustworthy client identity before exposing session capabilities. Enforce scope at the node for navigations and relevant browser requests, including redirects, embedded content, and popups. Bind a write approval to the client, profile, target, and specific action. If the policy cannot establish that an action is allowed, deny it or ask for operator review. The [policy questions](review.md#policy-and-approval) cover what the implementation must prove before making broader enforcement claims.

## Stack decisions

| Area | Proposed choice and reason |
| --- | --- |
| Local executable | TypeScript and Bun first. Sharing a language with the planned web and relay reduces handoffs, and the browser integration motivates Playwright over a new Go or Rust CDP layer. Prove the runtime from source, then test Bun's standalone build on target systems. [Bun executable docs](https://bun.sh/docs/compiler/executables) |
| Local persistence and browser | `bun:sqlite` for local control data and a separate, browser-managed Chromium profile for session persistence. Test browser discovery, restart, and supported OS behavior before expanding distribution. |
| Public landing page | Recommend Next.js and Tailwind as a static export on Cloudflare Pages for public product copy, the demo, and onboarding. This is a proposal from the current discussion. The blueprint suggests TanStack Start or Astro + React. Revisit the authenticated dashboard hosting when it needs server features. [Cloudflare Pages static Next.js guide](https://developers.cloudflare.com/pages/framework-guides/nextjs/deploy-a-static-nextjs-site/) |
| Web dashboard | Start with a responsive dashboard that can become a PWA. Distinguish local guest setup from the later signed-in, cross-node control plane. |
| Native mobile | Expo / React Native is a candidate for a later iOS and Android companion for session health and approvals. Validate the need against the responsive dashboard before creating an app. Native phones would act as controllers in this design. [Expo project docs](https://docs.expo.dev/get-started/create-a-project/) |
| Relay and cloud data | Cloudflare Workers and Durable Objects for the relay. Supabase for identity and metadata. Evaluate relay costs, audit storage, and isolation during the connected milestone. |
| Billing and telemetry | Stripe is the candidate for paid tiers. PostHog is the candidate for disclosed telemetry with an opt-out control. Keep URLs, page content, and personal identifiers out of analytics events. |

Add a workspace and Turborepo when multiple maintained packages need shared tasks. Keep TypeScript contracts independent of any UI when the daemon and a second client need them. The blueprint reserves Go with `tsnet` or a small Rust sidecar for later needs demonstrated by networking, performance, or isolation measurements.
