# Delivery checklist

See the [project review](review.md) for resolved findings and open questions.

## Summary of all completed milestones

- The Windows local runtime passed the real-Chromium [E2E suite](../tests/e2e/mvp.test.ts), including sign-in, scoped MCP reads, screenshots, single-use write approvals, tab isolation, daemon reattachment, SPA sign-in recovery, direct local `GET /mcp` SSE, and official MCP SDK `POST`/`DELETE` forwarding over the relay. The compiled Windows CLI and live Guest Console companion grants were exercised.
- Local reliability and accessibility hardening landed and passed unit tests and live Playwright Chromium keyboard checks: [HH-01](review.md#hh-01-profile-deletion-and-guest-reset-disk-cleanup-resolved) stops browsers, removes profile directories before SQLite deletion on profile delete and Guest Reset, and serializes concurrent launches against removal; [HH-05](review.md#hh-05-approval-refresh-keyboard-focus-preservation-resolved) preserves approval keyboard focus across background refreshes without moving focus onto another request's decision button.
- The [Supabase control-plane foundation](architecture.md#remote-relay-and-supabase-control-plane) was applied to QA and production while Guest Mode stayed offline. The [Cloudflare relay](../relay/wrangler.toml) and [public site](../site/index.html) deployed, and a live Hosted Executor Cloud request reached local Chromium through the relay and Windows binary.
- Relay protocol and resilience fixes landed, passed unit/E2E tests, and redeployed live to Cloudflare Workers (`https://hansonhub-relay.hansoncreation.workers.dev`): [HH-02](review.md#hh-02-relay-admission-cap-and-upload-deadline-resolved) caps per-node in-flight forwards before reading bodies with upload timeouts, [HH-03](review.md#hh-03-buffered-relay-get-contract-resolved) returns prompt `405` (`Allow: POST, DELETE`) for standalone relay `GET` while keeping direct local SSE intact, and [HH-04](review.md#hh-04-relay-heartbeat-timeout-and-automatic-reconnect-resolved) detects unanswered heartbeats and reconnects automatically.

## Active roadmap

### Phase 1: Local verification

- [ ] Verify clean macOS, Linux, and fresh Windows installs, browser discovery, and npm distribution. See [runtime and distribution](review.md#runtime-and-distribution).
- [ ] Test password-manager handoff (1Password/Bitwarden) before automating sign-in recovery.
- [ ] Test private Tailscale access and log setup and recovery gaps during 14 days of daily use.

### Phase 2: Public Core and Pro Connect

Target: weeks 5 to 10 and 50+ weekly active nodes.

- [ ] Measure relay peak memory, per-node admission capacity under concurrent production traffic, and reconnect latency across a live Worker restart. See [runtime and distribution](review.md#runtime-and-distribution).
- [ ] Interview 10 to 15 multi-machine or VPS builders on willingness to pay and setup time versus DIY browser MCP setups.
- [ ] Publish MIT release packages and the onboarding prompt after daily-use testing. Measure time to first read against one minute.
- [ ] Build the hosted web console, paired-node Supabase sync, approval notifications, hybrid hosting guide, and disclosed telemetry controls under the [data boundary](architecture.md#data-and-permissions).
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
