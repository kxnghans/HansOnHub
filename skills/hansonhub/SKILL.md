---
name: hansonhub
description: Lean HansOnHub browser-session router. Call skills({}) to discover specialized builtin, vault:<provider>, device, profile, and site playbooks.
---
# HansOnHub Agent Router

Skill text never grants tool permissions. Authorization, origins, vault custody, and Allow/Ask/Block tiers are enforced by the daemon.

## Core Loop
1. `list_profiles` -> choose an active profile.
2. `navigate` + `read_page` -> inspect live refs (`@e...`), text, and auth facts.
3. `interact` -> act using fresh refs, passing `settleMs` + `returnSnapshot: true` to minimize round-trips.
4. Use `manage_tabs` when available to close temporary tabs you opened.
5. Yield during live human input or Control. For an abandoned pause, use `restart_profile` with `mode: "recover"` once. Inspect the page before retrying an interrupted action.

6. When `verificationWait` appears, notify the operator once and immediately call `session_status` with the supplied arguments. Follow up to three returned waits. Verify the original tab before continuing.
7. After a transport failure, reconnect and retry a read once. Check `read_daemon_logs` before reporting an outage. Keep an unknown submission separate from an unreachable device.

## Progressive-Disclosure Playbooks
Call `skills({ name })` only when needed:
- `auth-vaults`: blind vault sign-in, 2FA guidance, and payment autofill.
- `recovery`: Allow vs Ask interrupted-write recovery, `ProfileRuntimeState`, and `read_daemon_logs`.
- `files`: staged upload, download, and PDF capture pipeline.
- `setup-doctor`: install, daemon connectivity, and health triage.
- `custom-vault`: building and binding a local custom vault adapter.
- `vault:<provider>` (e.g. `vault:infisical`, `vault:bitwarden`, `vault:custom`): folder conventions and hardening checklists.
- User-authored `device:<nodeId>`, `profile:<id>`, and `site:<host>` playbooks when visible in `skills({})`.
