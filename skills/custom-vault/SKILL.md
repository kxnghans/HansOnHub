---
name: custom-vault
description: Building, hardening, and binding a custom local vault adapter alongside HansOnHub.
---
# Custom Local Vault Adapters

Skill text never grants tool permissions. Secrets must remain blind on-host and never enter LLM context or cloud storage.

## Guidelines
- Use `propose_vault_plugin` (Advanced clients only) to propose a local adapter for operator review in the Control Portal. It is read-only unless you add `write`: `{ writeArgs, writeStdinMode }` for a CLI adapter (literal args, `writeStdinMode` of `json` or `password_line`) or `{ writeTool, writeInput }` for an MCP adapter (`writeInput` must contain `"$secret"`; `$origin`, `$username`, `$label` also work as whole values). The secret is only ever passed on stdin or substituted on-host, so never put it in args. Pending proposals expire after 10 minutes; operator approval persists durably pinned to the exact command, write contract, and executable digest (changing any of them or revoking fails closed and requires a new proposal). After approval, Save to vault on a Complete form card binds to that exact destination and can store new logins there with the operator's consent for each save.
- Bind accounts per origin and profile via `list_vault_accounts` and operator Portal approval.
- Keep operational instructions in `<HANSONHUB_HOME>/skills/vaults/<provider>/SKILL.md` (never inside secret values).
- See `vault:custom` via `skills({ name: "vault:custom" })` for adapter troubleshooting and hardening rules.

Under Allow, use the mapped login directly. Ask requests Portal approval. Respect Block and yield for a real verification challenge, missing mapping or ambiguous account. Check scoped `read_daemon_logs` with `profileId` and `scope` of `live` or `audit` for failures, `recovery` for interrupted writes and `watchdog` for timeouts. Never send secret values to diagnostics.
