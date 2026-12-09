# Delivery checklist

Open technical assumptions and evidence gaps are tracked in [open questions](review.md).

## Verified milestones

- **Phase 1 local runtime (Windows)**:
  - Windows source passed the real-Chromium [local E2E suite](../tests/e2e/mvp.test.ts), covering sign-in, approved MCP reads and screenshots, zero-hit out-of-scope denial across loads, redirects, iframes, popups, WebSockets, and workers, single-use write approvals and replay denial, tab isolation, daemon restart reattachment, `needs_reauth` detection, and secret-free `hanson doctor --json`.
  - Built `dist/hanson.exe` (`bun run build:exe`) and verified `--version`, `doctor --json`, and `cloud status --json` on Windows.
- **Phase 2 control-plane foundation and public site**:
  - Implemented the [Supabase schema and status/probe client](architecture.md#supabase-control-plane), applied `0001_control_plane.sql` to `hansonhub-qa` and `hansonhub-prod`, and verified with [cloud unit tests](../tests/unit/cloud/) while keeping Guest Mode offline.
  - Built the static [public site](../site/index.html) with strict CSP and deployed it to Cloudflare Pages (`https://hansonhub.pages.dev`).

## Remaining work

### Phase 1: Local verification

- [ ] Test Executor with an authorized local profile.
- [ ] Verify clean macOS, Linux, and fresh Windows installs, browser discovery, and npm distribution. See [runtime and distribution](review.md#runtime-and-distribution).
- [ ] Test password-manager handoff (1Password/Bitwarden) before automating sign-in recovery.
- [ ] Test private Tailscale access and log setup and recovery gaps during 14 days of daily use.

### Phase 2: Public Core and Pro Connect

Target: weeks 5 to 10 and 50+ weekly active nodes.

- [ ] Interview 10 to 15 multi-machine or VPS builders on willingness to pay and setup time versus DIY browser MCP setups.
- [ ] Publish MIT release packages and the onboarding prompt after daily-use testing. Measure time to first read against one minute.
- [ ] Build the hosted web console, Cloudflare Workers + Durable Objects relay, paired-node sync, approval notifications, hybrid hosting guide, and disclosed telemetry controls under the [data boundary](architecture.md#data-and-permissions).
- [ ] Record a 60-second demo against a controlled test portal showing MCP setup, an approved read, a blocked origin, and expired-session recovery.
- [ ] Recruit design partners in T3 Code, Executor, Claude Code, and OpenBot communities, then launch on Show HN, X, and Reddit.
- [ ] Enable Pro Connect billing only after managed routing and approvals run reliably.

### Phase 3: Always-On and Reliability

Target: months 3 to 5 and $3k to $5k monthly recurring revenue.

- [ ] Evaluate hosted browser unit economics and resolve [hosted profile custody](review.md#hosted-profile-custody).
- [ ] Add proactive session-health polling, service installers (LaunchAgent, systemd, Task Scheduler), an updater, per-site pacing, and contributed recipes.
- [ ] Test whether monitoring and approvals need an Expo/React Native mobile app beyond the responsive web console.

### Phase 4: Teams and Scale

Target: month 6 or later.

- [ ] Confirm team demand before building SSO, employee and service-account ownership boundaries, org policies, and offboarding.
- [ ] Revisit fundraising vs bootstrapping when at least two signals hold: 1,500+ GitHub stars with organic contributions, 100+ weekly active nodes, and $3k to $5k+ monthly recurring revenue.
