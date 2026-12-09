# Open questions

This file separates what local and control-plane tests have already proved from technical, operational, and market questions that still need real-world evidence.

## Policy and approval

Verified in Phase 1 and the control-plane foundation: default-deny exact canonical origin matching (`scheme + host + port`) holds across direct navigations, HTTP 302 redirects, synchronous JS redirects, iframes, popups (including fail-closed `rel="noopener"` attribution when multiple clients share a tab origin), and WebSocket upgrades against controlled local fixtures (`tests/e2e/mvp.test.ts`). Agent tabs and popups block `Worker`, `SharedWorker`, and `ServiceWorker` registration via a non-configurable init script across redirects and iframes, and cancel agent downloads per page via CDP Fetch response checks plus download events without affecting operator tabs. Interactions authorize against the target element's own frame. Write approvals bind atomically to `(clientId, profileId, origin, actionType, targetHash)`, expire automatically, and reject replay. Revoking a grant or client denies its pending approvals and blocks mid-session HTTP and stdio tool calls. For optional cloud sync, [0001_control_plane.sql](../supabase/migrations/0001_control_plane.sql) and `src/cloud/sanitizer.ts` enforce canonical origin checks, forced RLS with cross-table ownership verification, bounded redacted summaries, and exclusion of `pairing_token_hash` from privacy exports.

Open items:

- Sites that depend on web workers (some editors and chat widgets) do not run in agent tabs. Decide whether to add worker-target interception before allowing workers in agent tabs.
- While an agent tab is open, the coordinator closes unattributed new tabs in that profile, including tabs the operator opens by hand. Operators sign in from tabs opened before the agent attaches. Telling operator tabs apart from `noopener` agent popups requires CDP opener tracking.
- Read-only grants block clicks and typing, though a page load or GET link can still trigger server-side changes on sites that mutate state on navigation. Decide whether read-only grants need per-path limits.
- Real-world portals often depend on third-party static asset CDNs, OAuth/SSO identity providers, or payment iframes. Define explicit opt-in subresource or identity-provider allowlist patterns before broad production use without weakening default-deny rules.
- Decide which consequential actions should always require live human confirmation even when an unattended `allow` policy is active, and define remote node pairing, token rotation, and mid-flight cancellation rules for Phase 2 connected nodes.

## Runtime and distribution

Verified so far: detached Chromium startup (`--user-data-dir` plus loopback `--remote-debugging-port`) and `playwright-core` `connectOverCDP` reattachment keep `HttpOnly` session cookies alive across daemon restarts on Windows 11 with Bun `1.4.5` and `@modelcontextprotocol/sdk@1.32.2` (Streamable HTTP and stdio). Both `bun run build` and `bun run build:exe` (`dist/hanson.exe`) build cleanly on Windows, and `hanson cloud status --json` and `doctor` `cloud_sync` verify Guest Mode offline defaults without leaking key material.

Open items:

- Measure idle daemon RSS, reconnect latency, and relay overhead under multi-session workloads before publishing performance numbers.
- The detached browser's loopback CDP port has no authentication, which allows the daemon to reattach after a restart. Any local process that can reach `127.0.0.1` (including other OS users on a shared machine) can drive that profile without a HansOn token. Evaluate a pipe or brokered transport that survives daemon restarts before supporting shared hosts.
- Verify browser discovery, stale-lock cleanup, standalone binaries, and clean installs across macOS, Linux, WSL, containers, and fresh Windows hosts. Confirm package naming, npm wrapper behavior (`npx hanson up`), and OS service supervision (LaunchAgent, systemd user units, Windows Task Scheduler).
- Test local password-manager integrations (1Password, Bitwarden) for locked-vault behavior, user-presence prompts, and safe operator handoff before automating sign-in recovery.
- Verify live authenticated sync end to end once the hosted web dashboard and Cloudflare relay are built.

## Hosted profile custody

The Supabase control-plane schema ([0001_control_plane.sql](../supabase/migrations/0001_control_plane.sql)) and outbound sanitizer (`src/cloud/sanitizer.ts`) keep session cookies, tokens, vault credentials, full URLs, and page payloads out of cloud metadata storage. A managed cloud browser tier would store an authenticated profile on remote infrastructure, which requires clear tenancy isolation, disk encryption, deletion guarantees, and backup rules before accepting real sessions. Relay transit handling and zero-retention rules for Cloudflare Workers and Durable Objects must also be documented and verified before launching Pro Connect or Always-On Cloud.

## Market and launch assumptions

- Validate setup time and sustained daily usage against existing local browser MCP tools (Playwright MCP, Chrome DevTools MCP) and hosted browser providers (Steel, Browserbase, Kernel) during Phase 2 interviews.
- Test willingness to pay separately from open-source adoption before committing to hosted infrastructure or static-IP carrier overhead. See [Phase 2 delivery gates](checklist.md#phase-2-public-core-and-pro-connect).
- Confirm registrar pricing, domain availability (`hanson.sh`, `gethanson.dev`), and distribution licensing before public launch.
