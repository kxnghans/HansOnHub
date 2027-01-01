/** Shared, non-secret recovery signals. Never send command output or account identifiers. */
export const providerLabels = {
  bitwarden: "Bitwarden", "1password": "1Password", infisical: "Infisical",
  keepassxc: "KeePassXC", stripe_link: "Stripe Link", custom: "Custom payment bridge",
};
export const providerActions = {
  runtime_error: "Check the installed CLI and service PATH.",
  locked: "Unlock the vault on this device.",
  unauthenticated: "Sign in again on this device.",
  disconnected: "Check the connection and reconnect.",
};
export type ProviderIssue = { id: keyof typeof providerLabels; reason: keyof typeof providerActions };

type Health = { id: string; configured?: boolean; state?: string; verification?: string; diagnostic?: string };
type Access = readonly { id: string; enabled: boolean }[];
export function providerIssues(vaults: readonly Health[], controls?: Access, payments: readonly Health[] = [], paymentControls?: Access): ProviderIssue[] {
  const issues = new Map<string, ProviderIssue>();
  const enabled = (entries: readonly Health[], rules?: Access) =>
    entries.filter(entry => !rules?.some(control => control.id.toLowerCase() === entry.id && !control.enabled));
  for (const entry of [...enabled(vaults, controls), ...enabled(payments, paymentControls)]) {
    if (entry.id === NO_VAULT_SELECTION) continue;
    if (!entry.configured || entry.verification === "unverified" || !Object.hasOwn(providerLabels, entry.id)) continue;
    const reason = entry.diagnostic === "runtime_error" || entry.diagnostic === "unauthenticated" ? entry.diagnostic
      : entry.verification === "locked" || entry.state === "locked" ? "locked"
      : entry.verification === "disconnected" ? "disconnected" : undefined;
    if (reason && (!issues.has(entry.id) || reason === "runtime_error")) {
      issues.set(entry.id, { id: entry.id as ProviderIssue["id"], reason });
    }
  }
  return [...issues.values()];
}

/** Only these categories and preset IDs may leave the device on the live operator feed. */
export const vaultStates = [
  "ready", "disabled", "missing", "installed", "locked", "signed_out", "project",
  "unverified", "unavailable", "runtime_error", "needs_setup",
] as const;
export type VaultState = typeof vaultStates[number];
export const vaultIds = ["bitwarden", "infisical", "1password", "keepassxc"] as const;
export type LiveVault = { id: typeof vaultIds[number]; state: VaultState };

/** First-class non-error selection when an operator chooses to use no password vault. */
export const NO_VAULT_SELECTION = "none" as const;
export const VAULT_SELECTIONS = [NO_VAULT_SELECTION, ...vaultIds] as const;
export type VaultSelection = (typeof VAULT_SELECTIONS)[number];

export function isNoVaultSelection(value: unknown): value is typeof NO_VAULT_SELECTION {
  return value === NO_VAULT_SELECTION;
}

export function vaultState(row: Health, enabled: boolean): VaultState {
  if (!enabled) return "disabled";
  if (row.state === "not_installed") return "missing";
  if (row.verification === "unverified" && row.configured) return "unverified";
  if (row.diagnostic === "runtime_error") return "runtime_error";
  if (row.diagnostic === "unauthenticated") return "signed_out";
  if (row.verification === "locked" || row.state === "locked") return "locked";
  if (row.verification === "disconnected") return "unavailable";
  if (row.id === "infisical" && !row.configured && row.verification === "verified") return "project";
  if (row.configured === false) return "installed";
  if (row.verification !== "verified") return "unverified";
  return row.state === "ready" && row.configured ? "ready" : "needs_setup";
}

export function liveVaultStates(rows: readonly Health[], controls?: Access): LiveVault[] {
  return vaultIds.flatMap(id => {
    const row = rows.find(entry => entry.id === id);
    const enabled = !controls?.some(rule => rule.id.toLowerCase() === id && !rule.enabled);
    return row ? [{ id, state: vaultState(row, enabled) }] : [];
  });
}
