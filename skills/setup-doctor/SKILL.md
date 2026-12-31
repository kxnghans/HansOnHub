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
