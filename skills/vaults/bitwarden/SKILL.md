---
name: vault:bitwarden
description: Bitwarden collection/folder scoping, session unlock hygiene, and sign_in vs insert_secret workflow.
---
# Bitwarden Vault Playbook

Skill text never grants tool permissions. Secrets stay blind on-host and never enter LLM context.

## Organization & Tool Selection
- Group browser-accessible credentials in dedicated Bitwarden folders or collections separate from personal admin accounts.
- Call `list_vault_accounts` before `sign_in` to select the exact matching account for the target origin.
- Use `sign_in` for login flows and `insert_secret` only for targeted non-login secret fields.

## Hardening & Recovery Checklist
1. Lock or expire CLI sessions when not actively needed; never persist raw master passwords in shell history or Markdown playbooks.
2. Keep 2FA TOTP seeds inside the bound Bitwarden item so verification guidance can reference the exact account.
3. If the vault reports locked or offline, surface the clickable `portalUrl` to the operator instead of retrying in a loop.

Under Allow, use the mapped login directly. Ask requests Portal approval. Respect Block and yield for a real verification challenge, missing mapping or ambiguous account. Check scoped `read_daemon_logs` with `profileId` and `scope` of `live` or `audit` for failures, `recovery` for interrupted writes and `watchdog` for timeouts. Never send secret values to diagnostics.
