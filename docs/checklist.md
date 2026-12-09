# Delivery checklist

Phase targets and commercial thresholds come from the [product requirements](PRD.md). Open technical assumptions and evidence gaps are tracked in [open questions](review.md).

## Summary of All Completed Milestones

- Repository and blueprint baseline: Initialized the MIT-licensed repository with product requirements, architecture boundaries, linting rules, and delivery phases.
- Phase 1 local runtime, SQLite store, browser isolation, MCP surface, and Guest Dashboard (Windows verified):
  - Implemented the TypeScript/Bun daemon, CLI (`hanson up|start|status|stop|profile|token|allow|deny|policies|approvals|mcp|doctor`), `bun:sqlite` control store, SHA-256 client token auth, default-deny origin policy engine, and single-use write approvals.
  - Built the detached Chromium launcher (`playwright-core` `connectOverCDP`) with per-client tab isolation and request, redirect, iframe, popup, WebSocket, and Worker origin enforcement.
  - Added `@modelcontextprotocol/sdk` Streamable HTTP (`/mcp`) and stdio (`hanson mcp`) transports exposing 6 lean tools alongside an offline, loopback-only Guest Dashboard UI (Profiles, Clients and Policies, Pending Approvals, and Data and Privacy with JSON export and telemetry opt-out).
  - Verified end to end against a controlled two-origin local test site (`tests/e2e/mvp.test.ts`): operator sign-in, approved MCP read and screenshot, zero-hit Site B denial across direct loads, redirects, iframes, popups, WebSockets, and Workers, write approval and replay denial, tab isolation, daemon restart reattachment to the same Chromium PID, expired session detection (`needs_reauth`), and secret-free `hanson doctor --json` diagnostics.
  - Verified the Windows standalone build (`bun run build:exe`, producing `dist/hanson.exe`) for `--version` and `doctor --json` on the development host.
- Phase 2 Supabase control-plane foundation and public website:
  - Authored [0001_control_plane.sql](../supabase/migrations/0001_control_plane.sql) (6 control-plane tables, forced RLS with cross-table ownership checks, canonical origin `CHECK` constraints, `handle_new_auth_user()` trigger, and `SECURITY INVOKER` `export_operator_privacy_data()` / `purge_operator_control_data()` RPCs) and applied it to both `hansonhub-qa` and `hansonhub-prod`.
  - Implemented the opt-in sanitized sync adapter (`src/contracts/cloud.ts`, `src/cloud/`), [.env.example](../.env.example), `hanson cloud status [--json] [--check]`, and the secret-free `cloud_sync` check in `hanson doctor` while keeping Guest Mode 100% offline by default.
  - Verified with 17 cloud unit tests (`tests/unit/cloud/`), full unit and E2E test runs, lint, typecheck, and `dist/hanson.exe cloud status --json`.
  - Packaged the static public website in [site/](../site/index.html) (7 public views, Signal Room / Permission Atlas / Session Lab directions, strict CSP via `site/_headers`, zero external CDN assets) and deployed it to Cloudflare Pages at `https://hansonhub.pages.dev`.

---

## Active Roadmap: To-Do Items

### Phase 1: Remaining Local MVP and Dogfood Checks

- [ ] Connect Executor against an explicitly authorized local test profile once manual client configuration is verified end to end.
- [ ] Verify compiled standalone executables and browser discovery on clean macOS, Linux, and fresh Windows hosts, and confirm npm distribution (`npx hanson up`) before public release. See [runtime and distribution](review.md#runtime-and-distribution).
- [ ] Validate local password-manager assistance (1Password/Bitwarden) and operator handoff flows before automating session repair.
- [ ] Validate private Tailscale access and complete 14 days of daily personal dogfooding, logging setup friction and recovery gaps.

### Phase 2: Public Core and Pro Connect

Blueprint target is weeks 5 to 10, aiming for 50+ weekly active nodes.

- [ ] Interview 10 to 15 multi-machine or VPS builders to test willingness to pay and compare setup time against DIY browser MCP configurations.
- [ ] Publish the MIT core release packages and copyable agent onboarding prompt after local dogfooding finishes (public landing site is live at `https://hansonhub.pages.dev`). Measure onboarding time against the one-minute target.
- [ ] Build the signed-in hosted web dashboard UI, managed relay (Cloudflare Workers and Durable Objects), paired node sync orchestration against Supabase, approval notifications, hybrid hosting guide, and disclosed telemetry controls under the [data boundary](architecture.md#data-and-permissions).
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
