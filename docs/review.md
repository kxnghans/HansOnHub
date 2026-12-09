# Open questions

This file tracks technical, operational, and market questions that still require real-world evidence, separating what Phase 1 tests already proved from what remains open.

## Policy and approval

- **Verified in Phase 1**: Default-deny exact canonical origin matching (`scheme + host + port`) holds across direct navigations, HTTP 302 redirects, synchronous JS redirects, iframes, popups (including fail-closed `rel="noopener"` attribution when multiple clients share a tab origin), and WebSocket upgrades against controlled local fixtures (`tests/e2e/mvp.test.ts`). Agent tabs and popups disable `Worker`, `SharedWorker`, and `ServiceWorker` registration via a non-configurable init script across redirects and iframes (so worker fetch and worker WebSocket escape attempts fail before starting) and block agent downloads per-page via CDP Fetch response checks plus download-event cancellation without affecting operator tabs. Interactions are authorized against the origin of the target element's own frame. Write approvals bind atomically to `(clientId, profileId, origin, actionType, targetHash)`, expire automatically, and reject single-use replay. Revoking a grant or a client denies its outstanding approvals; revoking a client also blocks mid-session HTTP and stdio tool calls.
- **Still open**: Sites that need workers (some editors and chat widgets) do not run in agent tabs. Decide whether to support them with worker-target interception before allowing workers in agent tabs.
- **Still open**: While an agent tab is open, the coordinator closes unattributed new tabs in that profile, including tabs the operator opens by hand. Operators sign in from tabs that existed before the agent attached. Telling operator tabs apart from `noopener` agent popups needs CDP opener tracking.
- **Still open**: Read-only grants stop agent clicks and typing, not side effects a site runs on page load or on GET links. Decide whether read-only grants need per-path limits.
- **Still open**: Real-world portals frequently depend on third-party static asset CDNs, OAuth/SSO identity providers, or payment iframes. Define explicit opt-in subresource or identity-provider allowlist patterns before encouraging broad production use without relaxing default-deny guarantees.
- **Still open**: Decide which consequential actions should always require live human confirmation even when an unattended `allow` policy is enabled, and define remote node pairing and mid-flight cancellation semantics for Phase 2 connected nodes.

## Runtime and distribution

- **Verified in Phase 1**: Detached Chromium startup (`--user-data-dir` + loopback `--remote-debugging-port`) and `playwright-core` `connectOverCDP` reattachment preserve `HttpOnly` session cookies across daemon restarts on Windows 11 with Bun `1.4.5` and `@modelcontextprotocol/sdk@1.32.2` (Streamable HTTP and stdio). Both `bun run build` and `bun run build:exe` (`dist/hanson.exe`) build cleanly on Windows.
- **Still open**: Measure idle daemon RSS, reconnect latency, and relay overhead under multi-session workloads before publishing performance numbers.
- **Still open**: The detached browser's loopback CDP port has no authentication, which is what lets the daemon reattach after a restart. Any process on the host that can reach `127.0.0.1` (including other OS users on a shared machine) can drive that profile without a HansOn token. Evaluate a pipe or brokered transport that survives daemon restarts before supporting shared hosts.
- **Still open**: Verify browser discovery, stale-lock cleanup, standalone binaries, and clean installs across macOS, Linux, WSL, containers, and fresh Windows hosts. Confirm package naming, npm wrapper behavior (`npx hanson up`), and OS service supervision (LaunchAgent, systemd user units, Windows Task Scheduler).
- **Still open**: Test local password-manager integrations (1Password, Bitwarden) for locked-vault behavior, user-presence prompts, and safe operator handoff before automating sign-in recovery.

## Hosted profile custody

The product plan keeps session material out of the cloud control plane while also considering a managed cloud browser tier. A hosted browser stores an authenticated profile on remote infrastructure, which requires clear tenancy isolation, disk encryption, deletion guarantees, and backup rules before accepting real sessions. Relay transit handling and zero-retention rules must also be documented and verified before launching Pro Connect or Always-On Cloud.

## Market and launch assumptions

- Validate setup time and sustained daily usage against existing local browser MCP tools (Playwright MCP, Chrome DevTools MCP) and hosted browser providers (Steel, Browserbase, Kernel) during Phase 2 interviews.
- Test willingness to pay separately from open-source adoption before committing to hosted infrastructure or static-IP carrier overhead. See [Phase 2 delivery gates](checklist.md#phase-2-public-core-and-pro-connect).
- Confirm registrar pricing, domain availability (`hanson.sh`, `gethanson.dev`), and distribution licensing before public launch.
