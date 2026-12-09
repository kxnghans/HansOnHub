# Open questions

## Policy and approval

- Which request types can the node reliably control across redirects, popups, frames, background requests, and reconnects? Test deny-by-default behavior with controlled fixtures. Define explicit origin-matching rules and permitted dependencies before exposing real profiles.
- Which interactions can the first release honestly classify as read-only? A click can have side effects regardless of its label or HTTP method. Validate identity, origin, action scope, and approval expiry before enabling any consequential write. Decide which actions require a human decision even in an unattended policy.
- Decide how local clients are identified, how connected nodes are paired and revoked, and what happens to in-flight work if a grant changes. Test that separate agents cannot act on each other's tabs or replay an approval.

## Runtime and distribution

- Measure idle memory, reconnect time, and relay latency before using performance claims in public copy. The blueprint estimates 20–100 ms relay overhead and proposes supervision above 250 MB idle daemon RSS with a sub-100 ms restart. These are unverified, and process restart time differs from successful reattachment with a usable browser.
- Verify dedicated profile startup and reattachment on the development host, then expand the support matrix across macOS, Windows, Linux, WSL, and containers where needed. Check browser discovery, stale locks, concurrent startup, clean install, and upgrade paths. Validate the preferred MCP SDK package, major version, and client transport against actual dependencies at implementation time.
- Test the distinction between a standalone Bun executable and an installed browser. Confirm packaging, package name, target binaries, service permissions, and local dashboard startup before publishing an install command. Platform service candidates are LaunchAgent, systemd user services, and Windows Task Scheduler.
- Decide which session recovery can run with explicit site authorization and local operator controls. Verify locked-vault behavior, user presence requirements, and safe diagnostics before advertising unattended recovery. Respect site-imposed identity and user-interaction requirements.

## Hosted profile custody

The blueprint promises that the cloud control plane never stores session material and also proposes managed, persistent cloud browsers. A managed browser can store an authenticated profile on its host, which changes what the service must tell operators. Decide how profile custody, tenancy, encryption, deletion, and any backups work before committing to this tier or making a blanket cloud privacy claim. Separately document relay transit, retention, and authorized access.

## Market and launch assumptions

- Validate setup time and sustained use against local browser MCPs such as Playwright MCP, Agent360, BrowserSkill, and Chrome DevTools MCP. Also compare with local profile managers such as amux and bpm and hosted offerings such as Steel, Browserbase, and Kernel. The blueprint's market characterizations are hypotheses.
- Test paid demand separately from open-source attention. Executor, T3 Code, or a browser MCP project could move into this space. Validate which capabilities users would choose HansOn for before investing in hosted infrastructure. [Delivery gates](checklist.md#phase-2--public-core-and-pro-connect)
- Confirm the current registrar quote, naming availability, distribution and licensing plan, and managed hosting cost before launch commitments. The blueprint cites $2–$5/month as a wholesale static-IP estimate. The full cost includes the browser host and service overhead.
