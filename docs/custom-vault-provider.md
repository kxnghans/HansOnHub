# Device-local custom vault providers

Custom providers are **host configuration**, not a hosted integration. In beta.15 an operator can register a fixed CLI or local stdio MCP broker in `$HANSONHUB_HOME/credential-providers.json` on the browser device. No connected agent can register or change the executable, arguments, broker tool, secret reference, or destination through MCP. This file can select code to run as the daemon user; only a trusted operator should be able to write it. Restrict filesystem permissions and never put secret values or tokens in the file.

## Existing provider contract

| Boundary | Behavior |
| --- | --- |
| Registration | Define an operator-chosen name under `providers`. Use `kind: "cli"` with an absolute executable and static `args`, or `kind: "mcp"` with an absolute executable, stdio transport, fixed `tool`, and fixed `input`. No shell or arbitrary remote MCP URL is part of the contract. Use `$key` as a complete argument or input value, not shell interpolation. |
| Scope | Bind a login or an insertion to a profile and HTTPS origin; the login uses `heuristic`, `form`, or the supported legacy Google flow. A provider can be disabled by controls. Required destination authorization is still evaluated at runtime; a supported first-party identity provider retains its own exact origin. |
| Listing | Build descriptors from validated local mappings, not from arbitrary custom-broker output. `list_vault_accounts` returns only allowlisted metadata: `account_handle`, `vault`, `label`, `username`, `origin`, `kind`, plus `scope` or `requires_confirmation` when applicable. Keep labels and usernames free of secrets. Handles are identifiers, not grants. |
| Resolution | The daemon resolves the selected handle only in the applicable binding and calls the configured provider locally. `valuePath` selects the expected response value; add `checks` for a wrapped success flag and an exact reference match. Invalid mappings and ambiguous handles fail closed. Never return the raw broker response over MCP or Relay. |
| Recovery | Use the existing authorization, consent, and manual takeover flows. A successful local lookup alone does not prove that the browser signed in or that it signed in as the intended account. |

See [the local configuration example](architecture.md#browser-selection-and-local-sign-in) and the implementation in [credential-provider.ts](../src/browser/credential-provider.ts).

## Not provided by this release

- **Browser password managers:** No Chrome Password Manager provider or blind browser autofill adapter. Do not expose browser password, extensions, or security settings pages as a workaround. Use the operator's normal browser UI during takeover.
- **Infisical:** The implemented connector is device-local CLI. Guest Console can copy configured key names and bind a key verified in a scoped Infisical CLI folder to an exact HTTPS origin on a non-protected profile. The local operator route saves only a reference, grants no site permission, and keeps destination confirmation mandatory at use. Hosted origin binding and a native daemon HTTPS API provider with OS-keychain-backed auth are separate work. No hosted credential custody is needed for the existing CLI path.
- **Custom provider management:** The local CLI/stdio mapping contract exists; the hosted Portal does not install a provider or write its config. A typed local registration UI, support for any named vendor beyond its verified local adapter, and secret redaction validation for each supported entry point remain separate acceptance items.
- **Multi-account:** The daemon executes multiple explicitly approved accounts sequentially on one client tab. There is no parallel isolated-tab/profile execution and no promise of independent authenticated sessions for each account. Parallel work needs explicit per-target consent, isolation, and per-account verification before it can be advertised.
