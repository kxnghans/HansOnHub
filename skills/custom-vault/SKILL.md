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
