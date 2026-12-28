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

const VAULT_EXCEPTION_STATES = new Set<string>([
  "disabled",
  "locked",
  "signed_out",
  "runtime_error",
  "unavailable",
]);

export function isVaultException(state: string): boolean {
  return VAULT_EXCEPTION_STATES.has(state);
}

function present(state: keyof typeof states, id?: string) {
  const [badge, action] = states[state];
  const connected = state === "ready";
  return {
    state,
    connected,
    exception: isVaultException(state),
    badge,
    action: state === "locked" && id === "infisical" ? "Review access" : action,
  };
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
  const activeNodes = nodes.filter(node => node.status !== "revoked");
  const results = activeNodes.map(node => ({ node, view: deviceVault(node, id) }));
  if (!results.length) return present("unknown");
  if (results.every(row => row.view.state === results[0]!.view.state)) return results[0]!.view;
  const count = results.filter(row => row.view.connected).length;
  const onlineFaults = results.filter(row => row.node.status === "online" && row.view.exception);
  if (onlineFaults.length > 0) {
    return {
      state: "mixed",
      connected: count > 0,
      exception: true,
      badge: count ? `${count} of ${activeNodes.length} connected` : (onlineFaults.length === 1 ? onlineFaults[0]!.view.badge : "Needs attention"),
      action: "Manage",
    };
  }
  return {
    state: "mixed",
    connected: count > 0,
    exception: false,
    badge: count ? `${count} of ${activeNodes.length} connected` : "Varies by device",
    action: "Manage",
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
