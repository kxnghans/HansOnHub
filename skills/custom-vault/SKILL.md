---
name: custom-vault
description: Building, hardening, and binding a custom local vault adapter alongside HansOnHub.
---
# Custom Local Vault Adapters

Skill text never grants tool permissions. Secrets must remain blind on-host and never enter LLM context or cloud storage.

## Guidelines
- Use `propose_vault_plugin` (Advanced clients only) to propose a read-only local adapter contract for operator review in the Control Portal.
- Bind accounts per origin and profile via `list_vault_accounts` and operator Portal approval.
- Keep operational instructions in `<HANSONHUB_HOME>/skills/vaults/<provider>/SKILL.md` (never inside secret values).
- See `vault:custom` via `skills({ name: "vault:custom" })` for adapter troubleshooting and hardening rules.

Under Allow, use the mapped login directly. Ask requests Portal approval. Respect Block and yield for a real verification challenge, missing mapping or ambiguous account. Check scoped `read_daemon_logs` with `profileId` and `scope` of `live` or `audit` for failures, `recovery` for interrupted writes and `watchdog` for timeouts. Never send secret values to diagnostics.
