import type { PaymentProviderEntry, VaultProviderEntry } from "../../../../src/contracts/controls";
import { VAULT_PROVIDER_RECOMMENDATIONS } from "../../data/vault-import";
import type { PortalDetectedPayment } from "../../types";

export type VaultCapability = "passwords" | "secrets" | "payments";

export const VAULT_CAPABILITY_META: Record<
  VaultCapability,
  { icon: "lock" | "key" | "dollarSign"; label: string; title: string }
> = {
  passwords: { icon: "lock", label: "Passwords", title: "Passwords & logins" },
  secrets: { icon: "key", label: "Secrets", title: "Secret keys & tokens" },
  payments: { icon: "dollarSign", label: "Payments", title: "Payment cards & wallets" },
};

export interface LocalVaultEntry {
  id: string;
  kind: VaultProviderEntry["kind"] | "stripe_link";
  name: string;
  subtitle: string;
  capabilities: readonly VaultCapability[];
  enabled: boolean;
  explicitlyEnabled?: boolean;
  paymentOnly?: boolean;
  custom?: boolean;
}

export interface LocalPaymentEntry {
  id: string;
  kind: PaymentProviderEntry["kind"];
  name: string;
  subtitle: string;
  enabled: boolean;
  custom?: boolean;
}

export const DEFAULT_VAULTS: ReadonlyArray<LocalVaultEntry> = [
  { id: "bitwarden", kind: "bitwarden", name: "Bitwarden", subtitle: VAULT_PROVIDER_RECOMMENDATIONS.bitwarden!.bestFor, capabilities: ["passwords", "secrets", "payments"], enabled: true },
  { id: "infisical", kind: "infisical", name: "Infisical", subtitle: VAULT_PROVIDER_RECOMMENDATIONS.infisical!.bestFor, capabilities: ["passwords", "secrets"], enabled: true },
  { id: "1password", kind: "1password", name: "1Password", subtitle: VAULT_PROVIDER_RECOMMENDATIONS["1password"]!.bestFor, capabilities: ["passwords", "secrets", "payments"], enabled: true },
  { id: "keepassxc", kind: "keepassxc", name: "KeePassXC", subtitle: VAULT_PROVIDER_RECOMMENDATIONS.keepassxc!.bestFor, capabilities: ["passwords", "secrets"], enabled: true },
  { id: "stripe_link", kind: "stripe_link", name: "Stripe Link", subtitle: VAULT_PROVIDER_RECOMMENDATIONS.stripe_link!.bestFor, capabilities: ["payments"], enabled: true, paymentOnly: true },
];

export const DEFAULT_PAYMENTS: ReadonlyArray<LocalPaymentEntry> = [
  { id: "bitwarden", kind: "bitwarden", name: "Bitwarden", subtitle: "Local Type 3 cards (Bitwarden Free)", enabled: true },
  { id: "1password", kind: "1password", name: "1Password", subtitle: "Credit Card items via op CLI", enabled: true },
  { id: "stripe_link", kind: "stripe_link", name: "Stripe Link", subtitle: "Built-in wallet handoff", enabled: true },
];

export function mergePaymentsFromControls(saved?: PaymentProviderEntry[]): LocalPaymentEntry[] {
  if (!saved || saved.length === 0) return [...DEFAULT_PAYMENTS];
  const byId = new Map(saved.map((entry) => [entry.id, entry]));
  const merged: LocalPaymentEntry[] = DEFAULT_PAYMENTS.map((def) => {
    const match = byId.get(def.id);
    return match ? { ...def, enabled: match.enabled } : def;
  });
  for (const entry of saved) {
    if (!DEFAULT_PAYMENTS.some((def) => def.id === entry.id)) {
      merged.push({
        id: entry.id,
        kind: entry.kind,
        name: entry.label || entry.id,
        subtitle: entry.kind === "mcp" ? "Local MCP payment bridge" : "Custom CLI payment bridge",
        enabled: entry.enabled,
        custom: true,
      });
    }
  }
  return merged;
}

export function setPaymentAccess(
  existing: readonly PaymentProviderEntry[] | undefined,
  selected: Omit<PaymentProviderEntry, "enabled">,
  enabled: boolean,
): PaymentProviderEntry[] {
  const rows = existing ?? [];
  if (rows.some((row) => row.id === selected.id)) {
    return rows.map((row) => (row.id === selected.id ? { ...row, enabled } : row));
  }
  return [...rows, { ...selected, enabled }];
}

export function paymentStatusBadge(
  entry: LocalPaymentEntry,
  detected?: PortalDetectedPayment,
): { label: string; tone: "is-good" | "is-warn" | "is-muted" } {
  if (!entry.enabled) {
    return { label: "Disabled", tone: "is-muted" };
  }
  if (!detected) return { label: "Not checked", tone: "is-muted" };
  if (detected?.state === "ready") {
    const label =
      typeof detected.cardCount === "number"
        ? `Ready (${detected.cardCount} ${detected.cardCount === 1 ? "card" : "cards"})`
        : "Ready";
    return { label, tone: "is-good" };
  }
  if (detected?.state === "locked") {
    return { label: "Locked", tone: "is-warn" };
  }
  return { label: "Needs setup", tone: "is-warn" };
}

export function formatCustomVaultName(raw: string): string {
  const clean = raw.trim();
  if (!clean) return "Custom Vault";
  if (clean.includes(" ")) return clean;
  return clean
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      if (lower === "aws") return "AWS";
      if (lower === "gcp") return "GCP";
      if (lower === "cli") return "CLI";
      if (lower === "mcp") return "MCP";
      if (lower === "api") return "API";
      if (lower === "hashicorp") return "HashiCorp";
      return part[0]!.toUpperCase() + part.slice(1);
    })
    .join(" ");
}

export function mergeVaultsFromControls(saved?: VaultProviderEntry[]): LocalVaultEntry[] {
  if (!saved || saved.length === 0) return [...DEFAULT_VAULTS];
  const byId = new Map(saved.map((entry) => [entry.id, entry]));
  const merged: LocalVaultEntry[] = DEFAULT_VAULTS.map((def) => {
    if (def.paymentOnly) return def;
    const match = byId.get(def.id);
    return match ? { ...def, enabled: match.enabled, explicitlyEnabled: match.enabled } : def;
  });
  for (const entry of saved) {
    if (!DEFAULT_VAULTS.some((def) => def.id === entry.id)) {
      merged.push({
        id: entry.id,
        kind: entry.kind,
        name: entry.label || entry.id,
        subtitle: entry.kind === "mcp" ? "Local MCP vault" : "Custom CLI vault",
        capabilities: ["passwords", "secrets"],
        enabled: entry.enabled,
        explicitlyEnabled: entry.enabled,
        custom: true,
      });
    }
  }
  return merged;
}
