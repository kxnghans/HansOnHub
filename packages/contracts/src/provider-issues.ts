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
