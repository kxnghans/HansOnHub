# Launch handoff: distribution, proof and release

This is a preflight, not approval to publish or a sign-off on live device tests. Owner-managed deployment lanes and their environments are outside this checklist.

## Executor catalog: listing draft

**Name:** HansOnHub
**One line:** Give your AI client policy-scoped access to signed-in browser sessions on your own device.
**Starts here:** [Install the CLI and connect a client](../guides/remote-client-setup.md). The user needs a running paired node for remote access, grants site access in the Control Portal, and can revoke each client. No hosted browser, unattended sign-in, or live tool refresh claim.

Before publishing:

1. Confirm the public package name against the actual Executor Cloud organization slug. `@hansoncreationz.executor.community/hansonhub` is the proposal, not a verified listing or an approved custom namespace.
2. Select the exact reviewed public app commit. Review every included file for private URLs, customer/device names, sample exports, credentials, config dumps or private media. The published commit's source files and listing metadata become public; private account records, live data and private Git history do not. See [Executor’s publishing documentation](https://executor.sh/docs/apps/publish).
3. Import or install in a clean account. Verify first-run pairing, OAuth, default-deny site access, a scoped harmless read, and client revocation. Check that the entry and any screenshots show the current product rather than beta-only ops.
4. Have the Cloud app owner/admin review the public preview and approve publishing only after verification. Read back the actual public listing URL and pinned install commit afterward. Until then, use the private import path from the operator guide.

## Stable release: proof to collect

- Compare the intended release's GitHub tag, package version, release artifacts and npm tarball. After an authorized publication, check the intended stable and beta tags using `npm view @hansonhub/cli dist-tags --json`. Confirm a clean machine installs the advertised version with the exact README/trailer command. Don't infer `latest` from a GitHub prerelease. Keep launch text and v14 end card aligned before announcing.
- Record physical OS and device QA outside CI, including role/scoping, OAuth revocation, protected profiles, phone handback and failure behavior. Record the target client version, result, and build commit without exposing session identifiers.
- Verify the public homepage on desktop and phone with reduced motion plus a WebGL-unsupported fallback; compare the hero/gradient to the approved reference without changing semantic tokens. Confirm the hosted-browser CTA goes to a waitlist, not a claim that provisioning is live.
- Record owner-readiness for live Stripe onboarding and an authenticated PostHog connection separately from QA fixtures. Do not imply payments are active or telemetry is connected on the basis of CI, billing copy, or a prior test account.

## Release acceptance scenarios

Record the commit, Portal build, CLI version, client/version, environment, and outcome for each row. Start with an isolated QA node/home and a clean Portal session. Confirm both the Portal and node are on the QA Relay before recording a pass. Bringing a Stable-paired device online does not change its lane.

| Scenario | Passing evidence |
| --- | --- |
| Yahoo, Photos, Gemini | Yahoo: read a real inbox without the machine-specific host override; remove it only after the retest passes. Photos: Files Off clearly refuses staging, Files On stages one selected image. Gemini: complete a read or another approved signed-in task, not just open the site. |
| Two clients and catalog refresh | Pair a fresh second client, verify a public exact-origin read, then change one capability. Confirm the client re-lists (or document manual refresh if push isn't supported). Revoke it and verify its next cached call fails. |
| Recovery and unknown outcomes | Expire a demo login, get a current phone takeover frame after input, and verify handback. A protected profile remains blocked. After an interrupted write, inspect the site and resolve the pending outcome; `UNKNOWN_OUTCOME` is not approval to retry. |
| Billing and privacy | On test accounts, verify cancellation without a mandatory survey, optional pause/expiry dates, exports, reset boundary and analytics opt-out. Never confirm a real paid change as a test. |
| Service lifecycle and memory | On each OS, exercise first sign-in, terminal-close survival, idle recycle, clean stop and browser reattachment. Capture memory and watchdog logs locally over the observed multi-hour window. Test leaves existing Stable pairing intact. |

A source check, synthetic test or green CI can support these gates but cannot substitute for the matching live behavior.

## 60-second demo shot list

| Time | Show | Claim only after proof |
| --- | --- | --- |
| 0–10 s | Clean installation on a demo device; no repo checkout | Exact public install command and version |
| 10–25 s | Pair one device, connect a fresh client, consent | Existing device keeps the browser session |
| 25–40 s | Grant one exact origin; agent reads a safe test page | Only the selected site/profile/client has access |
| 40–52 s | Live approval or takeover, then human handback | Requests stop for operator control where configured |
| 52–60 s | Revoke the test client; its next call is denied; end card | Revocation works on the captured client and build |

Use demo accounts, crop or mask email, device names, pairing URLs, vaults, and tokens. Keep uncut evidence near the edited clip with tested version, date and platform. For X, Reddit, or HN, link that proof and one working quick start; do not announce stable, public Executor listing, hosted Chrome, or production billing before the matching gates are verified.
