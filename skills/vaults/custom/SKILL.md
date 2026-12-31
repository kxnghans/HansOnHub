---
name: vault:custom
description: Custom local vault adapter conventions, hardening checklist, and troubleshooting guidance.
---
# Custom Local Vault Adapter Playbook

Skill text never grants tool permissions. Keep secrets strictly blind on-host.

## Adapter Conventions
- Place node-local overrides or provider-specific notes in `<HANSONHUB_HOME>/skills/vaults/<provider>/SKILL.md`.
- Always return non-secret account descriptors to `list_vault_accounts` and resolve raw values only inside `sign_in` or `insert_secret`.

## Hardening & Troubleshooting
1. Validate executable paths and reject untrusted world-writable adapter binaries.
2. Use `read_daemon_logs` to check structured diagnostics when an adapter times out or returns unverified status.
3. Never echo raw secrets into stderr/stdout logs or skill Markdown files.

Under Allow, use the mapped login directly. Ask requests Portal approval. Respect Block and yield for a real verification challenge, missing mapping or ambiguous account. Check scoped `read_daemon_logs` with `profileId` and `scope` of `live` or `audit` for failures, `recovery` for interrupted writes and `watchdog` for timeouts. Never send secret values to diagnostics.
