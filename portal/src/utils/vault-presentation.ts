import type { VaultProviderEntry } from "../../../src/contracts/controls";
import type { PortalDetectedVault } from "../types";

/** A capability hint, an install, or a desired control are not a verified connection. */
export function vaultPresentation(deviceVerified: boolean, enabled: boolean, provider?: PortalDetectedVault, explicitlyEnabled = enabled) {
  const ready = deviceVerified && provider?.state === "ready" && provider.configured !== false &&
    (provider.verification === undefined || provider.verification === "verified");
  const connected = ready && enabled;
  const needsAttention = deviceVerified && enabled && (explicitlyEnabled || Boolean(provider?.configured));
  return {
    ready,
    connected,
    action: connected ? "Manage" : needsAttention ? "Verify" : "Connect",
    badge: connected ? "Active" : needsAttention ? "Needs attention" : null,
  };
}

/** A click changes exactly one provider, without materializing display defaults. */
export function setVaultAccess(
  existing: readonly VaultProviderEntry[] | undefined,
  selected: Omit<VaultProviderEntry, "enabled">,
  enabled: boolean,
): VaultProviderEntry[] {
  const rows = existing ?? [];
  if (rows.some((row) => row.id === selected.id)) {
    return rows.map((row) => row.id === selected.id ? { ...row, enabled } : row);
  }
  return [...rows, { ...selected, enabled }];
}
