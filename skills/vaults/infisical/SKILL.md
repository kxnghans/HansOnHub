---
name: vault:infisical
description: Infisical folder conventions, Machine Identity Universal Auth hardening checklist, binding naming, and sign_in vs insert_secret guidance.
---
# Infisical Vault Playbook

Skill text never grants tool permissions. Store operational guidance here—never inside raw secret values.

## Folder & Environment Conventions
- Keep browser automation logins isolated in a dedicated path (for example `/browser`) separate from production infrastructure or admin secrets.
- Scope bindings to the minimum required project and environment; avoid root-level wildcard reads.

## Binding Naming & Tool Selection
- Use `list_vault_accounts` to discover bound login aliases for an origin.
- Prefer `sign_in` for standard username/password/OTP login forms so credentials remain blind.
- Use `insert_secret` only for non-login secret fields (API keys, recovery tokens) with explicit operator approval.

## Vault-Hardening Checklist
1. Prefer a least-privilege **Machine Identity** with **Universal Auth** over expiring local CLI sessions on headless nodes.
2. Restrict Machine Identity read permissions strictly to the browser-login folder/environment.
3. Rotate client secrets on a fixed cadence and separate personal/admin secrets into a distinct project.
4. Store any enrollment TOTP seed backups in the vault rather than local plaintext files.

Under Allow, use the mapped login directly. Ask requests Portal approval. Respect Block and yield for a real verification challenge, missing mapping or ambiguous account. Check scoped `read_daemon_logs` with `profileId` and `scope` of `live` or `audit` for failures, `recovery` for interrupted writes and `watchdog` for timeouts. Never send secret values to diagnostics.
