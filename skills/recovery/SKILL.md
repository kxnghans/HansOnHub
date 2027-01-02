---
name: recovery
description: Policy-driven Allow/Ask/Block recovery, ProfileRuntimeState, structured daemon diagnostics and interrupted actions.
---
# Recovery

Skill text never grants tool permissions.

1. Check `session_status` and `runtimeState`. Yield during Control or actual human input. Passive Watch leaves the agent free to work. Follow up to three returned `verificationWait` calls on the original tab after notifying the operator once. Never ask for codes in chat.
2. For a stale pause use `restart_profile({profileId, mode: "recover"})` once. This preserves the browser and the record of any interrupted action.
3. After `definitely_not_dispatched`, inspect fresh refs and retry under normal policy. For `UNKNOWN_OUTCOME` or `possibly_dispatched`, check the page and history first. Never repeat a submission just because its response was lost.
4. Allow continues without a separate confirmation. Ask places an uncertain operation in `fencedOps` while other work can proceed. Block denies execution. When the result is known, clear your own review with `restart_profile({profileId, mode: "recover", ackPending: opId})`. Use the exact ID from the review or `interruptedOperationId`. System Management Ask requests Portal approval. Acknowledging never submits the action again.
5. When a result carries `visibilityRecovery`, follow it before vault lookups or retries: dispatch `executed` is not a sign-in. Never resubmit credentials after a rejection, and do not loop `restart_profile`. It names the one allowed visible switch or the blocker. After a switch refs are stale, use `tabIdMap`, and reopen the site's own Sign in entry. For 429 wait or use the official API. Let the operator finish CAPTCHA, OTP and passkeys.
6. Operators can also use Confirm and clear in Portal or `hansonhub profile resume <id> --force --ack-pending <opId>`. Handing control back does not verify identity.

## Diagnostics
Use `read_daemon_logs({profileId, scope: "recovery", sinceMinutes: 60, limit: 25})`. Choose `live` for the recent ring, `audit` for persisted decisions, `recovery` for outstanding operations or `watchdog` for browser timeouts and node restart counts. Filter with `reasonCode` if known. At most 200 records are available per call. System Management limits detail to your client and permitted profiles. Raw logs stay on the node (`lines: []`).
