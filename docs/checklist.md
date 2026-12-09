# Delivery checklist

The phase estimates and commercial thresholds come from the [product blueprint](PRD.md). The implementation order starts with the local runtime. [Open questions](review.md) hold the evidence needed to make larger commitments.

## Phase 1 — Local MVP and dogfood

Blueprint target is weeks 1–4 on a zero-spend budget.

- [x] Initialize the local repository and capture the blueprint as product requirements, architecture, and a delivery plan.
- [ ] Build a TypeScript/Bun CLI and daemon that starts a dedicated Chromium profile on the development machine. Keep the local endpoint and browser control scoped to that machine.
- [ ] Prove one end-to-end, read-only flow against a controlled test site. A user signs in, grants one origin to one client, and the client reads through MCP. Verify denial for a second origin, including when a permitted page tries to navigate there. Verify that a daemon restart can reattach to the authorized browser session.
- [ ] Add local SQLite and expand to the small MCP surface under the [data and permissions rules](architecture.md#data-and-permissions). Validate the SDK and client transport. Connect Executor against an explicitly authorized test profile once the local checks pass.
- [ ] Package the Apple, Windows, and Linux targets as they are verified. The blueprint proposes `npx hanson up` for guest onboarding and `127.0.0.1:4321/mcp` as a candidate endpoint. Verify the compiled executable on a clean target host with a supported browser before promising standalone distribution. See [runtime and distribution](review.md#runtime-and-distribution).
- [ ] Add basic `hanson doctor` and JSON output. Start with browser detection, port conflicts, stale browser state, and MCP config checks. Validate local session recovery, operator handoff, and the proposed password-manager integration before automating repair.
- [ ] Validate the private Tailscale access path and complete 14 days of daily personal use. Record where setup stalls or workflows need manual repair.

## Phase 2 — Public core and Pro Connect

Blueprint target is weeks 5–10, with a goal of 50+ weekly active nodes.

- [ ] Interview 10–15 multi-machine or VPS builders. Test willingness to pay and compare time to first safe read with the typical DIY browser MCP setup.
- [ ] Publish the MIT core, landing page, and copyable agent onboarding prompt after the local flow works. The proposed auto-init detects supported Chrome-family browsers, common agent clients, and available vault tools. Show configuration changes, ask the user to approve site access explicitly, and verify a first read. Treat the blueprint's roughly one-minute onboarding goal as a measured target.
- [ ] Add the signed-in dashboard, Data & Privacy view, managed relay, read/write policies, and approval notifications. Publish the hybrid hosting guide and add disclosed telemetry controls. Check that the service respects the [data boundary](architecture.md#data-and-permissions).
- [ ] Record a 60-second demo with a controlled account or test portal. Show MCP setup, an approved read, a blocked out-of-scope origin, and recovery from a deliberately expired session. Avoid exposing account data or presenting a planned capability as shipped.
- [ ] Recruit design partners in the T3 Code, Executor, Claude Code, and OpenBot communities. Follow with Show HN, X, and relevant Reddit communities. Candidate follow-ups include an Executor catalog integration, Claude Code or gstack setup guidance, a T3 Code guide, and comparison pages for browser MCP and self-hosted VPS workflows.
- [ ] Validate the proposed Pro Connect tier and start billing only once the managed route and approval flow work reliably.

## Phase 3 — Always-on and reliability

Blueprint target is months 3–5, with a goal of $3k–$5k in monthly recurring revenue.

- [ ] Evaluate the managed headed-browser tier and its per-node costs. Resolve [hosted profile custody](review.md#hosted-profile-custody) before accepting real sessions.
- [ ] Add proactive session-health checks, per-agent tab isolation, platform service installers, an updater, and contributed policy and sign-in recipes. Expand doctor coverage for known platform and connectivity failures. Define per-agent and per-site pacing appropriate for permitted workflows.
- [ ] Validate whether monitoring and approvals need an iOS and Android companion. Use the responsive dashboard while that need is being tested.

## Phase 4 — Teams and scale

Blueprint target is month 6 or later.

- [ ] Validate team demand, then add SSO, employee and service-account ownership boundaries, organization policy, and offboarding.
- [ ] Consider YC or seed funding when at least two blueprint signals hold. The signals are 1,500+ GitHub stars with organic contributions, 100+ weekly active nodes, and $3k–$5k+ monthly recurring revenue. Continue bootstrapping if the team favors that path.
