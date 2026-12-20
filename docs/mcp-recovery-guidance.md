# MCP recovery guidance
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
restart. After `UNKNOWN_OUTCOME`, reconcile using `read_page` and bounded
`read_daemon_logs`; do not replay an uncertain write.
