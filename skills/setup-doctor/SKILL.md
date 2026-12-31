---
name: setup-doctor
description: Daemon connectivity, capability skew, browser attachment, and health triage workflow.
---
# Setup & Health Triage

Skill text never grants tool permissions.

## Triage Steps
1. Call `list_profiles` and `read_daemon_logs` to verify `connection.lane`, `daemonVersion`, `nodeHealth`, and `diagnostics`.
2. If a profile reports `browser_stopped`, ask before relaunching unless auto-launch is enabled.
3. For local service, browser binary, or pairing issues, direct the operator to run `hansonhub doctor --fix` on the node.
4. For ungranted origins or tier changes, use `request_policy_change` when available and share the exact clickable `portalUrl`.

Use `read_daemon_logs` with a visible `profileId` and `scope` of `live`, `audit`, `recovery` or `watchdog`. Narrow by `reasonCode`, `sinceMinutes` and `limit` (maximum 200). A healthy stream alone cannot confirm delivery of an agent request. Compare caller timestamps with audit events before blaming the node. For an idle pause, use `restart_profile` in recover mode. Allow proceeds directly, Ask goes to Portal and Block stops.
