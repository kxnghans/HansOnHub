# Open questions

## Policy and approval

See [runtime boundaries](architecture.md#runtime-boundaries) for current enforcement behavior.

- Test worker-dependent sites (editors, chat widgets) before adding worker-target interception or allowing workers in agent tabs.
- While an agent tab is open, unattributed new tabs in that profile close, including tabs the operator opens manually. Sign in before the agent attaches until CDP opener tracking distinguishes operator tabs from `noopener` popups.
- Decide whether read-only grants need per-path limits for sites that change data on GET requests.
- Blocked companion origins from multi-origin SPAs now surface in the Guest Console and `hanson blocked` for 1-click read-only grants. Test real portals that rely on third-party asset CDNs, OAuth/SSO identity providers, or payment iframes before adding broader allowlist presets without weakening default-deny.
- Decide which writes always require live approval even under an `allow` policy, and define remote node pairing, token rotation, and mid-flight cancellation rules.

## Runtime and distribution

- Measure idle daemon memory, reconnect latency, and relay overhead under multi-session workloads before publishing performance numbers.
- Evaluate authenticated local browser control that survives daemon restarts before supporting shared hosts (detached Chromium currently listens on an unauthenticated loopback debugging port).
- Verify browser discovery, stale-lock cleanup, standalone binaries, clean installs, and service supervision across macOS, Linux, WSL, containers, and fresh Windows hosts. Confirm package naming and whether npm distribution can support `npx hanson up`.
- Test locked vaults, user-presence prompts, and safe operator handoff in 1Password and Bitwarden.
- Verify authenticated Supabase sync end to end once node pairing and daemon sync orchestration are built (the zero-retention Cloudflare Workers relay is already verified end to end).

## Hosted profile custody

Before storing signed-in profiles on hosted infrastructure, verify tenant isolation, disk encryption, deletion guarantees, and backup rules. The zero-retention Cloudflare Workers and Durable Objects relay handles transient MCP framing without persistence; audit its production rate limits and telemetry headers before launching Pro Connect or Always-On Cloud.

## Market and launch assumptions

- Compare setup time and daily use against local browser MCP tools (Playwright MCP, Chrome DevTools MCP) and hosted browser services (Steel, Browserbase, Kernel) during Phase 2 interviews.
- Test willingness to pay separately from open-source adoption before committing to hosted capacity or static IP costs. See [Phase 2](checklist.md#phase-2-public-core-and-pro-connect).
- Confirm registrar pricing, availability for candidate domains (`hanson.sh`, `gethanson.dev`), and distribution licensing before public launch.
