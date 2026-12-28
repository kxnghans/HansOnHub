import { vaultState, type VaultState } from "@hansonhub/contracts/provider-issues";
import type { VaultProviderEntry } from "../../../src/contracts/controls";
import type { PortalDetectedVault, PortalNode } from "../types";

const states = {
  ready: ["Connected", "Manage"],
  disabled: ["Access off", "Manage"],
  missing: ["Not installed", "Set up"],
  installed: ["Installed", "Set up"],
  locked: ["Locked", "Unlock"],
  signed_out: ["Signed out", "Sign in"],
  project: ["Signed in", "Choose project"],
  unverified: ["Not verified", "Verify"],
  unavailable: ["Unavailable", "Check"],
  runtime_error: ["CLI unavailable", "Check"],
  needs_setup: ["Needs setup", "Set up"],
  offline: ["Offline", "Details"],
  unknown: ["Not checked", "Details"],
  saved: ["Configured", "Details"],
} as const;

function present(state: keyof typeof states, id?: string) {
  const [badge, action] = states[state];
  const connected = state === "ready";
  return { state, connected, badge, action: state === "locked" && id === "infisical" ? "Review access" : action };
}

export function vaultPresentation(verifiedDevice: boolean, enabled: boolean, provider?: PortalDetectedVault) {
  if (!verifiedDevice) return present("unknown");
  if (!enabled) return present("disabled");
  if (!provider) return present("unknown");
  return present(vaultState(provider, enabled), provider.id);
}

export function deviceVault(node: PortalNode, id: string) {
  if (node.status !== "online") return present("offline");
  const live = node.vaultStates?.find(row => row.id === id);
  if (live) return present(live.state, id);
  const issue = node.issues?.find(row => row.id === id);
  if (issue) {
    const reasons: Record<typeof issue.reason, VaultState> = {
      runtime_error: "runtime_error", unauthenticated: "signed_out", locked: "locked", disconnected: "unavailable",
    };
    return present(reasons[issue.reason], id);
  }
  // Earlier daemons only sync configuration. It cannot prove access right now.
  const saved = node.vaults?.find(row => row.id === id);
  return present(saved?.configured ? "saved" : "unknown");
}

export function hostedVault(nodes: PortalNode[], id: string) {
  const results = nodes.map(node => deviceVault(node, id));
  if (!results.length) return present("unknown");
  if (results.every(row => row.state === results[0]!.state)) return results[0]!;
  const count = results.filter(row => row.connected).length;
  return { state: "mixed", connected: count > 0, badge: count ? `${count} of ${results.length} connected` : "Varies by device", action: "Manage" };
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
