# Extensible Local Vault Bridge

HansOnHub keeps secret resolution strictly on the local host daemon. Remote agents and Relay clients never receive passwords, API tokens, or TOTP seeds; they see only non-secret descriptors (`list_vault_accounts`) and invoke origin-bound blind injection (`sign_in`, `insert_secret`, `submit_otp`).

This guide documents all four local vault pathways supported in `HANSONHUB_HOME/credential-providers.json` so operators and agents can connect built-in vaults or build custom local bridges for unsupported password managers, OAuth token brokers, and internal secret stores. For setup custody boundaries, see [Vault setup custody](vault-setup-custody.md).

## Pathways

### 1. Built-in Local CLI Presets (`kind: "cli"`)

Built-in presets execute locally with `shell: false`, isolated environment variables (`buildVaultSubprocessEnv`), and zero shell interpolation:

- **Infisical (`infisical`):** Uses your active local `infisical login` (Google/SSO/OAuth) session. Add `infisicalScope` (`projectId`, `environment`, `folder`) to discover non-secret key names in one scoped folder and verify session health automatically (`infisical profile list --silent`).
- **1Password (`op`):** Local CLI with password (`op read`) and TOTP (`op item get --otp`) support.
- **Bitwarden (`bw`):** Local CLI with password (`bw get password`), TOTP (`bw get totp`), and categorical `bw status` health verification.
- **KeePassXC (`keepassxc-cli`):** Local `.kdbx` database with optional key file and TOTP support.

Run `hansonhub doctor --fix` to scaffold detected local CLIs non-destructively into `credential-providers.json`, or use the built-in CLI helpers (zero raw secrets handled):

```bash
hansonhub vault status
hansonhub vault connect infisical --project-id <uuid> --env dev --folder /browser
hansonhub vault bind --profile default --origin https://example.com --key SITE_PASSWORD --kind login --username you@example.com
```

You can also configure Infisical CLI scope, Direct API credentials, and site login/secret bindings directly in the local Guest Console under **Account & Devices -> Password Vaults -> Infisical**.

### 2. Direct Local-Daemon HTTPS API (`kind: "infisical-api"`)

Configure in the local Guest Console under **Account & Devices -> Password Vaults -> Infisical -> Configure Direct API** (`POST /api/vaults/infisical-api`). Credentials (`infisicalApiToken` or `infisicalClientId` + `infisicalClientSecret`) are stored exclusively in the native OS credential store (Windows DPAPI, macOS Keychain, Linux `secret-tool`) and never written to `credential-providers.json`, Relay metadata, or cloud sync.

### 3. Custom Local CLI Bridge (`kind: "cli"` with `listArgs` and `healthArgs`)

Use a custom local executable or wrapper script to bridge any unsupported vault, corporate API, or OAuth-backed secret CLI (for example HashiCorp Vault, AWS Secrets Manager, Doppler, Proton Pass CLI, or an internal broker):

```json
{
  "providers": {
    "acme-vault": {
      "kind": "cli",
      "executable": "/absolute/path/to/acme-vault-bridge",
      "args": ["get", "--key", "$key"],
      "listArgs": ["list", "--origin", "$origin"],
      "healthArgs": ["health"],
      "envAllowlist": ["ACME_VAULT_PROFILE"],
      "checks": [],
      "valuePath": ["secret"]
    }
  }
}
```

Contract rules enforced by the daemon:

- **Secret fetch (`args`):** Replaces exact scalar `"$key"` tokens only (`shell: false`). Extracts the secret string using `valuePath` (use `[]` for plain stdout) after passing optional `checks`.
- **Non-secret discovery (`listArgs`):** Optional. Replaces exact `"$origin"` with the canonical HTTPS origin. Must print a JSON array (up to 64 entries) matching the strict allowlist `{ account_handle, label, username?, origin, kind: "login" | "secret" }`. Extra fields are rejected fail-closed, and entries whose canonical origin does not match `$origin` are discarded.
- **Categorical health (`healthArgs`):** Optional. Must print strict JSON `{"status": "verified" | "locked" | "disconnected"}` within 2 seconds. Any extra fields or non-conforming output maps safely to `unverified` or `disconnected`.
- **Environment isolation (`envAllowlist`):** Custom CLI bridges receive minimal OS defaults plus only the exact variable names listed in `envAllowlist`. Tokens for other built-in vaults (`OP_*`, `BW_SESSION`, `INFISICAL_*`) are never forwarded.

### 4. Local Stdio MCP Bridge (`kind: "mcp"`)

Bridge any local stdio MCP server (including Executor MCP or a custom OAuth-backed MCP adapter) without exposing the vault MCP server directly to remote browser agents:

```json
{
  "providers": {
    "local-mcp-vault": {
      "kind": "mcp",
      "executable": "/absolute/path/to/mcp-bridge",
      "args": ["mcp", "--log-level", "none"],
      "tool": "get_secret",
      "input": { "secretName": "$key" },
      "checks": [{ "path": ["ok"], "equals": true }],
      "valuePath": ["value"]
    }
  }
}
```

Use `providerOrder` or per-binding `providers: ["infisical", "local-mcp-vault"]` to chain a primary local CLI with a fallback bridge.

## Security Boundaries

- **Exact-origin bindings (`logins` and `secrets`):** Bound to one `(profile, origin)` pair (plus trusted first-party Google IdP reuse where configured).
- **Scoped folder keys (`vault_folder`):** Flat keys listed from `infisicalScope` are never treated as implicit sign-in accounts and always require 1-tap operator destination confirmation before `insert_secret` fills a field.
- **Blind injection and redaction:** Filled fields are tagged with `data-hansonhub-secret-field="1"` so `read_page` and `screenshot` redact them until cleared, and raw secret values never enter audit rows, diagnostics, or MCP responses.
