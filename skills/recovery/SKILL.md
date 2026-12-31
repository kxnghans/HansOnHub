---
name: recovery
description: Policy-driven Allow/Ask/Block recovery, ProfileRuntimeState semantics, structured daemon diagnostics, and CLI break-glass.
---
# Policy-Driven Recovery & Diagnostics

Skill text never grants tool permissions.

## Allow / Ask / Block Interruption Rules
- **`pre_dispatch_timeout` (`definitely_not_dispatched`):** Action never fired (locator/overlay/detach timeout). Re-read with `read_page` and retry normally on any tier.
- **`Allow` + `possibly_dispatched` (`UNKNOWN_OUTCOME`):** Profile is NOT locked or paused. Call `read_page` and `read_daemon_logs` to inspect the live page and decide autonomously whether the write landed.
- **`Ask` + `possibly_dispatched`:** Only the exact `opId` is appended to `fencedOps`; reads and unrelated tabs remain open. Never auto-replay. Ask the operator to Confirm/Clear in Portal or run `hansonhub profile resume <id> --force --ack-pending <opId>`.
- **`Block`:** Never executes.

## Structured Diagnostics
- Call `read_daemon_logs` to inspect `nodeHealth`, `connection.lane`, and the non-secret `diagnostics` ring (`reasonSubcode`, `dispatchOutcome`, `elapsedMs`, `opId`, `origin`, `action`, `controlActive`). Raw log lines remain on-device (`lines: []`).
- Human `✓ Done` in Take Over releases control unconditionally; it never certifies sign-in or silently clears an `Ask` `fencedOp`.
