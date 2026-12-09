# Delivery checklist

Phase targets and commercial thresholds come from the [product requirements](PRD.md). Open technical assumptions and evidence gaps are tracked in [open questions](review.md).

## Summary of All Completed Milestones

- **Repository and blueprint baseline**: Initialized the MIT-licensed repository and captured product requirements, architecture, and delivery phases.
- **Phase 1 local runtime, SQLite store, and MCP surface (Windows verified)**:
  - Implemented the TypeScript/Bun daemon, CLI (`hanson up|start|status|stop|profile|token|allow|deny|policies|approvals|mcp|doctor`), `bun:sqlite` control store, SHA-256 client token auth, default-deny origin policy engine, and single-use write approvals.
  - Built the detached Chromium launcher (`playwright-core` `connectOverCDP`) with per-client tab isolation and request, redirect, iframe, popup, WebSocket, and Worker origin enforcement.
  - Added `@modelcontextprotocol/sdk` Streamable HTTP (`/mcp`) and stdio (`hanson mcp`) transports exposing 6 lean tools plus an offline, loopback-only Guest Dashboard UI with Profiles, Clients and Policies, Pending Approvals, and Data and Privacy (JSON export and telemetry opt-out).
  - Verified end-to-end against a controlled two-origin local test site (`tests/e2e/mvp.test.ts`): operator browser sign-in, approved MCP read and screenshot, zero-hit Site B denial (direct, HTTP 302, JS redirect, iframe, popup, WebSocket, Worker), write approval and replay denial, tab isolation, daemon restart reattachment to the same Chromium PID, expired session detection (`needs_reauth`), and secret-free `hanson doctor --json` diagnostics.
  - Verified the Windows standalone build (`bun run build:exe` -> `dist/hanson.exe`) for `--version` and `doctor --json` on the development host.

## Active Roadmap: To-Do Items

### Phase 1: Remaining Local MVP and Dogfood Checks

- [ ] Connect Executor against an explicitly authorized local test profile once manual client configuration is verified end to end.
- [ ] Verify compiled standalone executables and browser discovery on clean macOS, Linux, and fresh Windows hosts, and confirm npm distribution (`npx hanson up`) before public release. See [runtime and distribution](review.md#runtime-and-distribution).
- [ ] Validate local password-manager assistance (1Password/Bitwarden) and operator handoff flows before automating session repair.
- [ ] Validate private Tailscale access and complete 14 days of daily personal dogfooding, logging setup friction and recovery gaps.

### Phase 2: Public Core and Pro Connect

Blueprint target is weeks 5 to 10, aiming for 50+ weekly active nodes.

- [ ] Interview 10 to 15 multi-machine or VPS builders to test willingness to pay and compare setup time against DIY browser MCP configurations.
- [ ] Publish the MIT core, landing page, and copyable agent onboarding prompt after local dogfooding finishes. Measure onboarding time against the one-minute target.
- [ ] Add the signed-in web dashboard, managed relay (Cloudflare Workers and Durable Objects), approval notifications, hybrid hosting guide, and disclosed telemetry controls under the [data boundary](architecture.md#data-and-permissions).
- [ ] Record a 60-second demo using a controlled test portal showing MCP setup, an approved read, a blocked out-of-scope origin, and expired-session recovery.
- [ ] Recruit design partners in the T3 Code, Executor, Claude Code, and OpenBot communities, then launch on Show HN, X, and relevant Reddit communities.
- [ ] Validate the Pro Connect tier and enable billing only after managed routing and approvals run reliably.

### Phase 3: Always-On and Reliability

Blueprint target is months 3 to 5, aiming for $3k to $5k monthly recurring revenue.

- [ ] Evaluate managed headed-browser unit economics and resolve [hosted profile custody](review.md#hosted-profile-custody) before storing real user sessions on hosted infrastructure.
- [ ] Add proactive background session-health polling, platform service installers (LaunchAgent, systemd user services, Windows Task Scheduler), an updater, per-site pacing, and contributed policy/sign-in recipes.
- [ ] Validate whether monitoring and approvals need an Expo/React Native iOS and Android companion beyond the responsive web dashboard.

### Phase 4: Teams and Scale

Blueprint target is month 6 or later.

- [ ] Validate team demand, then add SSO, employee and service-account ownership boundaries, organization policies, and offboarding.
- [ ] Revisit fundraising vs bootstrapping once at least two signals hold: 1,500+ GitHub stars with organic contributions, 100+ weekly active nodes, and $3k to $5k+ monthly recurring revenue.
