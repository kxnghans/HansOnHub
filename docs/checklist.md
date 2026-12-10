# HansOnHub delivery checklist

See [project review and open gaps](review.md) for verified fixes and technical gap details.

## Summary of all completed milestones

- **Windows local alpha verified**: The local runtime passed the real-Chromium [E2E suite](../tests/e2e/mvp.test.ts) on Windows (sign-in, scoped MCP reads, screenshots, single-use write approvals, tab isolation, daemon reattachment, SPA sign-in recovery, direct local `GET /mcp` SSE, and official MCP SDK `POST`/`DELETE` forwarding over the relay). Both the source checkout and compiled Windows binary (`dist/hansonhub.exe`) plus live Guest Console companion grants were exercised. macOS, Linux, and fresh Windows installs remain unverified, and the remote cloud beta is not ready for external testers.
- **Local cleanup and accessibility fixes (`HH-01`, `HH-05`)**: Profile deletion and Guest Reset stop Chromium, remove profile directories before SQLite deletion, and serialize concurrent launches ([HH-01](review.md#hh-01-profile-deletion-and-guest-reset-disk-cleanup)). Approval polling preserves keyboard focus safely without shifting focus onto another request's action button ([HH-05](review.md#hh-05-approval-refresh-keyboard-focus-preservation)).
- **Single-operator relay and preview site live (`HH-02`, `HH-03`, `HH-04`)**: The zero-retention Cloudflare Workers relay (`hansonhub-relay.hansoncreation.workers.dev`) and preview site (`hansonhub.pages.dev`) deployed, and a live Hosted Executor Cloud call reached local Chromium through the relay and Windows binary. Relay admission caps and upload deadlines ([HH-02](review.md#hh-02-relay-admission-cap-and-upload-deadline)), prompt `405` on standalone relay `GET` ([HH-03](review.md#hh-03-buffered-relay-get-contract)), and heartbeat timeout reconnects ([HH-04](review.md#hh-04-relay-heartbeat-timeout-and-automatic-reconnect)) landed and passed automated tests.
- **Supabase control-plane schema provisioned**: The 6-table forced-RLS schema in [0001_control_plane.sql](../supabase/migrations/0001_control_plane.sql) was applied to `hansonhub-qa` and `hansonhub-prod` while Guest Mode stayed offline. Neither database holds users, rows, Edge Functions, Realtime wiring, or live daemon sync yet.

---

## Active roadmap

### Gate 1: Complete onboarding and release packaging

- [ ] Cut the first tagged GitHub release on `kxnghans/HansOnHub` and verify the exact clone-to-first-read flow from a clean checkout.
- [ ] Align CLI and brand naming across code and docs: register `"hansonhub"` alongside `"hanson"` in [package.json](../package.json), clean leftover `"HansOnHub"` strings in [commands.ts](../src/cli/commands.ts) and [doctor.ts](../src/cli/doctor.ts), and align `bun run cli -- ...` vs `hansonhub` plus inline token/client-ID instructions across [onboarding.ts](../src/contracts/onboarding.ts), docs, and `site/` (keeping the Windows-only local alpha notice upfront until other OSes pass).
- [ ] Update `site/` (`hansonhub.pages.dev`) with pre-rendered static HTML fallback, copyable "Let Your Agent Set It Up" prompt, accurate relay roadmap status, and Security page docs covering relay retention and companion-origin grants. See [public site, packaging, and cold-start](review.md#public-site-packaging-and-cold-start).
- [ ] Build `hansonhub init --auto`, `hansonhub doctor --fix` (expanding beyond `--fix-stale` to repair missing Chrome/Brave/Edge binaries, zombie processes, dead tunnels/tokens, locked `op`/`bw` sessions, and misconfigured Claude Code, Cursor, Codex, T3 Code, and Executor MCP entries), `hansonhub config` with OS Keychain secret storage, and clear Linux no-Chrome cold-start guidance.
- [ ] Verify clean macOS, Linux, and fresh Windows installs, browser discovery, stale-lock cleanup, and npm package publishing (`npx hansonhub up` / `hansonhub up`).

### Gate 2: End-to-end remote node pairing and Executor bridge

- [ ] Build server-side node pairing token issuance, expiry, and rotation (Postgres RPC or Supabase Edge Function).
- [ ] Replace the single-operator shared `RELAY_AUTH_SECRET` bridge with per-node relay authentication backed by paired node credentials.
- [ ] Update `nodeSetupGuide` (replace the Windows-only `./dist/hansonhub.exe up` quickstart with cross-platform clone, relay, pairing, and link steps) and link a persistent `HansOnHub Node` in Executor (`tools.hansonhub`) so `tools.hansonhub.node.*` tools stay available.
- [ ] Clean up Cloudflare account descriptions in Executor to remove keyword search noise.
- [ ] Verify live relay headers, status codes, `503` offline responses, peak memory, per-node admission capacity, and reconnect latency across a live Cloudflare Worker restart. See [remote pairing and Executor integration](review.md#remote-pairing-and-executor-integration).

### Gate 3: Control-plane wiring and SQL hardening

- [ ] Establish tracked `supabase_migrations` history in QA (`hansonhub-qa`) and Prod (`hansonhub-prod`).
- [ ] Harden Postgres defaults and policies: add `ALTER DEFAULT PRIVILEGES` revokes for future tables and functions, scope RLS policies explicitly `TO authenticated`, drop the dead `audit_events_update_own` policy, and resolve tamper-evident audit vs owner-delete purge semantics. See [control-plane and SQL hardening](review.md#control-plane-and-sql-hardening).
- [ ] Wire real authenticated daemon and Supabase sync, the hosted React/PWA approval console with push/elicitation channels (MCP Elicitation, Discord, Telegram, PWA push), and disclosed 1-toggle opt-out PostHog telemetry (zero URLs, zero PII) under [data and permissions](architecture.md#data-and-permissions).
- [ ] Upgrade control-plane health checks beyond Auth gateway HTTP 401 reachability to verify real database, RLS, pairing, and write paths.

### Phase 1: Daily dogfooding

- [ ] Dogfood HansOnHub daily for 14 days (including private Tailscale access) and log setup and recovery friction.
- [ ] Add CDP opener tracking so manually opened operator tabs stay open while an agent tab is active. See [runtime and policy](review.md#runtime-and-policy).
- [ ] Test opt-in 1Password (`op`) and Bitwarden (`bw`) CLI handoff (locked vaults, user presence) for non-CAPTCHA TOTP portals while keeping headed human sign-in and `needs_reauth` alerts primary.

### Phase 2: Public Core and Pro Connect

Target: weeks 5 to 10 and 50+ weekly active nodes.

- [ ] Register the HansOnHub brand domain (`HansOn.Hub`, keeping the `o` in `HansOnHub`, or registrar fallback if `.hub` is unavailable), point DNS to Cloudflare, and wire public site and relay endpoints.
- [ ] Publish the Hybrid Always-On VPS setup guide (headed Chromium under Xvfb routing through a home Apple TV or Raspberry Pi Tailscale Exit Node).
- [ ] Interview 10 to 15 multi-machine or VPS builders on willingness to pay and setup time versus DIY browser MCP setups; measure time to first read against the 1-minute target.
- [ ] Record a 60-second split-screen demo against a controlled test portal showing 1-URL MCP setup, an approved read, a blocked origin, and expired-session recovery.
- [ ] Execute the $0 GTM rollout: build-in-public clips on X and design partners in T3 Code, Executor, Claude Code, and OpenBot Discords; Show HN, X, `r/ClaudeAI`, `r/selfhosted`, and `r/typescript` launch; official HansOnHub Executor catalog entry, Claude Code / gstack skill, and T3 Code guide; and comparison SEO guides ("HansOnHub vs. Playwright MCP", "Always-on VPS browser agents without proxy fees").
- [ ] Enable Stripe billing for Pro Connect ($15/month) only after managed routing, paired-node sync, and approvals run reliably.

### Phase 3: Always-On and Reliability

Target: months 3 to 5 and $3k to $5k monthly recurring revenue.

- [ ] Evaluate hosted browser unit economics and resolve [hosted profile custody](review.md#hosted-profile-custody).
- [ ] Add `hansonhub service install` (macOS `LaunchAgent` preserving GUI/Touch ID, Linux `systemd --user`, Windows Task Scheduler) with an idle RSS watchdog (250 MB / sub-100ms restart target), proactive session-health heartbeats, `hansonhub update`, human-paced per-site rate limits (avoiding LinkedIn/X/bank bans), and community auth and allowlist recipes.
- [ ] Evaluate authenticated local browser control (replacing the unauthenticated loopback CDP port) before supporting shared multi-user hosts.
- [ ] Test whether monitoring and approvals need an Expo/React Native mobile app beyond the responsive hosted web console.

### Phase 4: Teams and Scale

Target: month 6 or later.

- [ ] Confirm team demand before building SSO, per-employee vaults and service-account ownership boundaries, org policies, and 1-click offboarding.
- [ ] Evaluate an optional Go (`tsnet`) or Rust security sidecar only if enterprise scale or measured runtime profiling warrants it.
- [ ] Revisit fundraising vs bootstrapping when at least two signals hold: 1,500+ GitHub stars with organic contributions, 100+ weekly active nodes, and $3k to $5k+ monthly recurring revenue.
