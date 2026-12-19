# Device-local custom vault providers

Custom providers are **host configuration**, not a hosted integration. In beta.15 an operator can register a fixed CLI or local stdio MCP broker in `$HANSONHUB_HOME/credential-providers.json` on the browser device. No connected agent can register or change the executable, arguments, broker tool, secret reference, or destination through MCP. This file can select code to run as the daemon user; only a trusted operator should be able to write it. Restrict filesystem permissions and never put secret values or tokens in the file.

## Existing provider contract

| Boundary | Behavior |
| --- | --- |
| Registration | Define an operator-chosen name under `providers`. Use `kind: "cli"` with an absolute executable and static `args`, or `kind: "mcp"` with an absolute executable, stdio transport, fixed `tool`, and fixed `input`. No shell or arbitrary remote MCP URL is part of the contract. Use `$key` as a complete argument or input value, not shell interpolation. |
| Scope | Bind a login or an insertion to a profile and HTTPS origin; the login uses `heuristic`, `form`, or the supported legacy Google flow. A provider can be disabled by controls. Required destination authorization is still evaluated at runtime; a supported first-party identity provider retains its own exact origin. |
| Listing | Build descriptors from validated local mappings and optional strictly validated CLI output, not from arbitrary custom-broker output. `list_vault_accounts` returns only allowlisted metadata: `account_handle`, `vault`, `label`, `username`, `origin`, `kind`, plus `scope` or `requires_confirmation` when applicable. Keep labels and usernames free of secrets. Handles are identifiers, not grants. |
| Resolution | The daemon resolves the selected handle only in the applicable binding and calls the configured provider locally. `valuePath` selects the expected response value; add `checks` for a wrapped success flag and an exact reference match. Invalid mappings and ambiguous handles fail closed. Never return the raw broker response over MCP or Relay. |
| Recovery | Use the existing authorization, consent, and manual takeover flows. A successful local lookup alone does not prove that the browser signed in or that it signed in as the intended account. |

See [the local configuration example](architecture.md#browser-selection-and-local-sign-in) and the implementation in [credential-provider.ts](../src/browser/credential-provider.ts).

## Local CLI plugin methods

An operator-registered CLI adapter can provide all three operations with fixed argument templates:
- **health()**: optional <code>healthArgs</code>; print exactly one JSON object with <code>status</code> equal to <code>verified</code>, <code>locked</code>, or <code>disconnected</code>. No credentials, account identifiers, or prompts. Omit this hook if health depends on user interaction.
- **listDescriptors(origin)**: optional <code>listArgs</code>; return only validated non-secret metadata for the requested origin. Listings are not authorization to resolve or insert a secret.
- **resolve(handle)**: use the existing bound-reference <code>args</code>, <code>valuePath</code>, and optional response checks. Resolution stays device-local.

The local daemon polls at most four configured CLI health hooks each minute, with subprocess timeouts and output bounds. The built-in Bitwarden adapter uses its documented, non-interactive status command. Other built-in providers without a safe implemented health probe report unverified rather than claiming to be authenticated. Providers should never prompt, unlock, or fetch a credential for a health check. Only categorical results surface in the authenticated local status UI. The hosted Portal cannot execute these hooks or read their output.

## Not provided by this release

- **Browser password managers:** No Chrome Password Manager provider or blind browser autofill adapter. Do not expose browser password, extensions, or security settings pages as a workaround. Use the operator's normal browser UI during takeover.
- **Infisical:** The implemented connectors are device-local CLI and the local daemon HTTPS API. Guest Console can copy configured key names and bind a key verified in a scoped Infisical CLI folder to an exact HTTPS origin on a non-protected profile. The local operator route saves only a reference, grants no site permission, and keeps destination confirmation mandatory at use. Hosted origin binding remains separate work; Direct API credentials are configured only on the device. No hosted credential custody is needed for the existing CLI path.
- **Custom provider management:** The local CLI/stdio mapping contract exists; the hosted Portal does not install a provider or write its config. A typed local registration UI, support for any named vendor beyond its verified local adapter, and secret redaction validation for each supported entry point remain separate acceptance items.
- **Multi-account:** Concurrent work can use distinct approved browser tabs. Tabs on the same Chromium profile still share browser storage; independent authenticated sessions require distinct profiles or site-supported account selection.
