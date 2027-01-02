# MCP recovery guidance

## Start with the connected scope

Discover the current catalog (`tools/list` when exposed), then list visible profiles and read an allowed page. A healthy, authorized read can proceed without fresh setup, sign-in, or approval.

For a low-risk exploratory target on an already loaded page, start with `interact.timeoutMs` of 250–1000 ms. On timeout, refresh with `read_page` and inspect the current state before deciding whether to act again. Use a longer bounded wait for a known slow transition. `settleMs` is a separate post-action delay. Never replay an uncertain write.

## Follow verification without another chat reply

For OTP, phone approval and QR challenges, notify the operator once. Call `session_status` immediately with `verificationWait.arguments` and follow each returned wait. The node waits 5, 10 and 15 seconds at most, waking earlier on a challenge change. Each wait runs outside the browser queue. Ordinary status calls stay immediate. Repeated observations share the original challenge budget. A host that ends its turn must resume it itself.

Verify the same tab with `read_page` before continuing. A redirect, submitted code or dismissed card alone cannot confirm sign-in or transaction success. When the host loses a tool response, try a fresh read and check `read_daemon_logs` on the same device. Report only errors actually returned. A healthy stream and an unavailable tool connection can coexist.

## Review a live session

In Workspace, select a globe under Notifications to watch that browser. The active-sessions row collapses smoothly when no sessions are running and stays visible while at least one session is active, showing a site favicon for the active tab or open popup and a brief glint on activity while respecting reduced motion. Sessions under Take Over show a hand indicator so another viewer does not interrupt the operator. To resume one specific sign-in tab or OAuth popup, use the handoff card (`?focus=takeover:["<node>","<profile>","<handoffId>"]`) instead.

Watch leaves the agent running. Taking control pauses the profile until you hand it back. If an interrupted write needs review, check the result on the original site and tap **Resume** in the same viewer. This releases control without repeating the action.

While a person controls the browser, wait for handback. For a stale pause use `restart_profile(mode: "recover")` once. System management follows Allow, Ask or Block. Inspect the current page before repeating any interrupted action. Reviewing a write never restarts the browser or ends someone else’s active viewer.

The profile badge shows the live process mode when the device reports it. Each browser profile runs in one mode. To keep a window visible alongside background work, use two profiles with separate browser data. In each profile’s controls, set **Run in background** to **Off** for headed or **On** for headless. **Auto** allows a visible fallback. A preference change does not restart an open browser.

### Visibility recovery

`navigate`, `read_page`, `interact` with `returnSnapshot`, `sign_in` and `session_status` return a bounded `visibilityRecovery` when the destination shows a browser rejection, human verification, rate limit (429), OTP, native passkey stage or account mismatch. It is separate from dispatch status (`executed` / `ALLOWED`) and lists the current mode, the resolved Run in background setting, the exact tab, whether a single visible switch is eligible or used, and one next action or typed blocker. Guidance leads with it.

Under **Auto**, a browser-compatibility rejection or human-verification page promotes only the affected managed profile once per site (5 minute cooldown), honoring On/Off, Ask/Block, Protected profiles, no display, other clients and tabs, live popups, pending writes, downloads and Control. Otherwise the result names the blocker and hands off to the operator. After a switch, element refs are invalid, `tabIdMap` maps old to new tab ids, and a single-use IdP or OAuth URL is never replayed: reopen the site's own Sign in entry. Hub never retries credentials after a rejection, solves CAPTCHAs, or changes browser fingerprints. Rate limits point to waiting or the official API. A visible profile stays visible during a passkey, OTP or unresolved handoff and steps down once idle.

If another session prevents a restart, review `details.blockingTabs` and share `portalUrl` with the operator. The link selects the matching profile without taking control. An approval links to its own card. Never close another session to change modes.

For a timeout or missing feature, inspect `connection` in `list_profiles` or `read_daemon_logs`. Compare `daemonVersion`, `relayHost`, and `negotiatedRelayCapabilities`. Use the paired `portalOrigin` (`hansonhub.dev` for production or `beta.hansonhub.dev` for Beta). A legacy relay can use JSON when it does not confirm binary support. A healthy endpoint confirms reachability only. Reproduce on a matched lane before attributing a regression.

Live `session_status` probes have separate capacity from control requests and browser operations. If `manage_tabs(action: "list")` works while a specific `dom_probe` times out, inspect the opener’s `tabId` and `popupIndex` with `read_page` or share its exact `takeoverUrl`. Preserve the original popup and avoid refreshing a standalone provider tab.

The badge counts requests that need action. Watching a session adds nothing to that count. A warning means the live feed is incomplete. For a locked, unconfigured, or disconnected provider, share the device-specific `portalUrl` from `list_vault_accounts`, `session_status` or `sign_in` (`session_status` reports effective `vaultAccess` only for an authorized origin). Only the operator should enter a setup code or password. See [vault recovery](vault-bridge.md#vault-setup-custody).

## Recover by response

`initialize.instructions` gives the agent a short escalation playbook. The first `list_profiles`
response includes node capability booleans. These describe runtime support, not site access,
provider availability for a specific login, or authorization to take over a tab.

When an allowed `navigate` or `read_page` reports `needs_reauth`, the daemon returns up to
three steps and a bounded `vaultHint`. Provider names are fixed categories derived from the
daemon's verified health snapshot. Login presence refers to explicit bindings at the currently
authorized origin, not a claim that a mapped provider is unlocked. The folder count is a
one-minute cache of the last explicit scoped lookup in this client session; zero means no scoped
keys were surfaced recently, not an inventory of the vault. Building the hint performs no
provider subprocess, network call, or retrieval of secret values.

`sign_in` can report enum values for visible alternative controls. They are untrusted cues from
the site, not a guarantee of an available password flow or permission to click. Operator
consent and origin checks remain in force. CAPTCHA and native passkey prompts go to the operator;
OTP, in-page QR, and push use the Portal challenge when available. Raw QR links and push
numbers do not appear in the MCP auth response. Never ask the operator to paste codes in chat.

`BLOCKED_BY_OVERLAY` points to a fresh `read_page` ref for a clearly harmless dismissal.
`TAB_OWNERSHIP_VIOLATION` points to caller-owned tabs and the separately guarded sole-holder
restart.

Relay can retry a transient quota check once before forwarding a request. If it returns
`RELAY_QUOTA_UNAVAILABLE` with both `dispatched: false` and `retryable: true`, wait for
`Retry-After` and retry only that request once. If still unavailable, keep the last confirmed
checkpoint and inspect connectivity through an available authorized connection.
For `UNKNOWN_OUTCOME` or a missing dispatch receipt, reconcile with `read_page` and
`read_daemon_logs` before deciding whether any further action is needed. Never replay
a batch or an uncertain write automatically.

## Beta.2 recovery and diagnostics

The daemon builds one `ProfileRuntimeState` snapshot per profile. The revision survives restarts. SQLite migration 0010 imports earlier journals into `profile_runtime_state` and `profile_ops` transactionally. The second table holds in-flight writes and outstanding Ask reviews. The Cloud snapshot uses schema version 1 and accepts updates with a newer revision. Older nodes can omit this field.

- **Allow** continues after an interruption. Inspect the result of a possibly dispatched write before retrying. A pre-dispatch timeout leaves no review.
- **Ask** keeps each uncertain write under its own `opId`. Reads and unrelated work remain available. **Block** denies execution.
- **Recovery** uses `restart_profile({profileId, mode: "recover"})` to release an abandoned pause without relaunching the browser. After verifying an outcome, add `ackPending` with the exact ID to acknowledge your own interrupted operation. System Management controls this action. Ask creates an approval in Portal. Operators can also use Confirm and clear or `hansonhub profile resume <id> --force --ack-pending <opId>`.
- **Verification** may return `verificationWait`. Notify the operator once, then call `session_status` with the supplied arguments up to three times. Each wait can end early. Check the original tab after verification. The host must keep the agent running to make those calls.
- **Watch** shares one passive stream across devices. Take over control moves the input lock and returns the previous controller to Watch. Handback releases the lock without certifying identity.
- **Diagnostics** use `read_daemon_logs` with a visible `profileId`. Select `live` for recent events, `audit` for decisions, `recovery` for outstanding operations or `watchdog` for browser timeouts and the node restart count. Filter events with `reasonCode`, `sinceMinutes` and `limit` (maximum 200). The live ring holds 50 events. Raw logs stay on the node and `lines` is always empty.
- **Screenshots** report geometry mismatches for inspection. Evidence mode still requires verified geometry.

The proposed Complete form handoff is deferred. No form-input tool is advertised.
