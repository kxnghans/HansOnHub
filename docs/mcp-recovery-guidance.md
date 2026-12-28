# MCP recovery guidance

## Start with the connected scope

Discover the current catalog (`tools/list` when exposed), then list visible profiles and read an allowed page. A healthy, authorized read can proceed without fresh setup, sign-in, or approval.

For a low-risk exploratory target on an already loaded page, start with `interact.timeoutMs` of 250–1000 ms. On timeout, refresh with `read_page` and inspect the current state before deciding whether to act again. Use a longer bounded wait for a known slow transition. `settleMs` is a separate post-action delay. Never replay an uncertain write.

## Review a live session

In Workspace, select a globe under Notifications to watch that browser. The row stays visible when notifications collapse, shows a site favicon for the active agent tab or open popup when available, and flashes a brief glint on activity while respecting reduced motion. Sessions under Take Over show a hand indicator so another viewer does not interrupt the operator. To resume one specific sign-in tab or OAuth popup, use the handoff card (`?focus=takeover:["<node>","<profile>","<handoffId>"]`) instead.

The profile badge shows the live process mode when the device reports it. Each browser profile runs in one mode. To keep a window visible alongside background work, use two profiles with separate browser data. In each profile’s controls, set **Run in background** to **Off** for headed or **On** for headless. **Auto** allows a visible fallback. A preference change does not restart an open browser.

If another session prevents a restart, review `details.blockingTabs` and share `portalUrl` with the operator. The link selects the matching profile without taking control. An approval links to its own card. Never close another session to change modes.

Control-plane checks (`manage_tabs(action: "list")`, `session_status`, `list_profiles`, `read_daemon_logs`, `restart_profile`) run on an isolated Relay lane with bounded per-call deadlines well below 30 s, and `manage_tabs(action: "list")` reads tab state without waiting behind an active browser action or hung unowned page probe. Newly spawned OAuth/SSO popups register an exact popup `takeover_handoff` card and emit a tab-specific `takeoverUrl` automatically.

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
