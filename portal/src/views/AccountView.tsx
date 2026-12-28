import { providerActions } from "@hansonhub/contracts/provider-issues";
import { Badge, Button, Card, Input } from "@hansonhub/ui";
import { PageHeading } from "../components/PageHeading";
import { BitwardenSetup } from "../components/BitwardenSetup";
import { VaultRemoteSetup } from "../components/VaultRemoteSetup";
import { CommandSetupActions } from "../components/CommandSetupActions";
import { InfisicalApiForm } from "../components/InfisicalApiForm";
import { LocalProfiles } from "../components/LocalProfiles";
import { VaultBindingForm } from "../components/VaultBindingForm";
import { useRestoreAction } from "../components/useRestoreAction";
import { useEffect, useState } from "react";
import { LAUNCH_COMMAND } from "../data/catalog";
import type {
  PortalAccountInfo,
  PortalClient,
  PortalMode,
  PortalNode,
  PortalStatusSummary,
  PortalVaultKeySummary,
} from "../types";
import { PortalIcon, VaultIdentityIcon } from "../components/Icons";

import { ImportPasswordsModal } from "../components/ImportPasswordsModal";
import { VAULT_PROVIDER_RECOMMENDATIONS } from "../data/vault-import";
import { ByoTunnelPanel } from "../components/Modals";
import type { Navigate, PortalProfile, PortalAdapter } from "../types";
import { Connections } from "../components/Connections";
import { PlanLockup } from "../components/PlanLockup";
import { setVaultAccess, vaultPresentation } from "../utils/vault-presentation";
import { getActiveHubClients } from "../utils/workspace";

interface AccountViewProps {
  vaultProvider?: string;
  vaultDevice?: string;
  refresh: () => Promise<void>;
  adapter: PortalAdapter;
  profiles: PortalProfile[];
  navigate: Navigate;
  mode: PortalMode;
  account: PortalAccountInfo;
  status: PortalStatusSummary;
  nodes: PortalNode[];
  clients: PortalClient[];
  busy: boolean;
  onSaveProfile?: (input: { displayName: string; username: string }) => Promise<void>;
  onUpdatePassword?: (newPassword: string) => Promise<void>;
  onRevokeClient: (clientId: string, nodeId?: string) => Promise<void>;
  onOpenConnectClient: () => void;
  onOpenSetupWizard?: () => void;
  onCopy: (text: string, label: string) => void;
  onSignOut?: () => Promise<void>;
}

import type { PaymentProviderEntry, VaultProviderEntry } from "../../../src/contracts/controls";
import type { ControlState, PortalDetectedPayment } from "../types";

type VaultCapability = "passwords" | "secrets" | "payments";

const VAULT_CAPABILITY_META: Record<
  VaultCapability,
  { icon: "lock" | "key" | "dollarSign"; label: string; title: string }
> = {
  passwords: { icon: "lock", label: "Passwords", title: "Passwords & logins" },
  secrets: { icon: "key", label: "Secrets", title: "Secret keys & tokens" },
  payments: { icon: "dollarSign", label: "Payments", title: "Payment cards & wallets" },
};

interface LocalVaultEntry {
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

interface LocalPaymentEntry {
  id: string;
  kind: PaymentProviderEntry["kind"];
  name: string;
  subtitle: string;
  enabled: boolean;
  custom?: boolean;
}

const DEFAULT_VAULTS: ReadonlyArray<LocalVaultEntry> = [
  { id: "bitwarden", kind: "bitwarden", name: "Bitwarden", subtitle: VAULT_PROVIDER_RECOMMENDATIONS.bitwarden!.bestFor, capabilities: ["passwords", "secrets", "payments"], enabled: true },
  { id: "infisical", kind: "infisical", name: "Infisical", subtitle: VAULT_PROVIDER_RECOMMENDATIONS.infisical!.bestFor, capabilities: ["passwords", "secrets"], enabled: true },
  { id: "1password", kind: "1password", name: "1Password", subtitle: VAULT_PROVIDER_RECOMMENDATIONS["1password"]!.bestFor, capabilities: ["passwords", "secrets", "payments"], enabled: true },
  { id: "keepassxc", kind: "keepassxc", name: "KeePassXC", subtitle: VAULT_PROVIDER_RECOMMENDATIONS.keepassxc!.bestFor, capabilities: ["passwords", "secrets"], enabled: true },
  { id: "stripe_link", kind: "stripe_link", name: "Stripe Link", subtitle: VAULT_PROVIDER_RECOMMENDATIONS.stripe_link!.bestFor, capabilities: ["payments"], enabled: true, paymentOnly: true },
];

const DEFAULT_PAYMENTS: ReadonlyArray<LocalPaymentEntry> = [
  { id: "bitwarden", kind: "bitwarden", name: "Bitwarden", subtitle: "Local Type 3 cards (Bitwarden Free)", enabled: true },
  { id: "1password", kind: "1password", name: "1Password", subtitle: "Credit Card items via op CLI", enabled: true },
  { id: "stripe_link", kind: "stripe_link", name: "Stripe Link", subtitle: "Built-in wallet handoff", enabled: true },
];

function VaultCapabilityIcons({
  capabilities,
  paymentsDisabled = false,
}: {
  capabilities: readonly VaultCapability[];
  paymentsDisabled?: boolean;
}) {
  return (
    <span className="vault-cap-row" aria-label={`Supports ${capabilities.map((c) => VAULT_CAPABILITY_META[c].label.toLowerCase()).join(", ")}`}>
      {capabilities.map((cap) => {
        const meta = VAULT_CAPABILITY_META[cap];
        const inactive = cap === "payments" && paymentsDisabled;
        return (
          <span
            key={cap}
            className={inactive ? "vault-cap-pill is-inactive" : "vault-cap-pill"}
            title={inactive ? `${meta.title} (disabled)` : meta.title}
            aria-label={inactive ? `${meta.title} disabled` : meta.title}
          >
            <PortalIcon name={meta.icon} size={11} />
          </span>
        );
      })}
    </span>
  );
}

function mergePaymentsFromControls(saved?: PaymentProviderEntry[]): LocalPaymentEntry[] {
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

function setPaymentAccess(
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

function paymentStatusBadge(
  entry: LocalPaymentEntry,
  detected?: PortalDetectedPayment,
): { label: string; tone: "is-good" | "is-warn" | "is-muted" } {
  if (!entry.enabled) {
    return { label: "Disabled", tone: "is-muted" };
  }
  if (entry.id === "stripe_link") {
    return { label: "Ready", tone: "is-good" };
  }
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

function mergeVaultsFromControls(saved?: VaultProviderEntry[]): LocalVaultEntry[] {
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

export function AccountView({
  vaultProvider, vaultDevice,
  refresh,
  adapter,
  profiles,
  navigate,
  mode,
  account,
  status,
  nodes,
  clients,
  busy,
  onSaveProfile,
  onUpdatePassword,
  onRevokeClient,
  onOpenConnectClient,
  onOpenSetupWizard,
  onCopy,
  onSignOut,
}: AccountViewProps) {
  const [displayName, setDisplayName] = useState(account.displayName);
  const [username, setUsername] = useState(account.username);
  const [savingProfile, setSavingProfile] = useState(false);

  const [passwordOpen, setPasswordOpen] = useState(false);
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [savingPassword, setSavingPassword] = useState(false);
  const [vaults, setVaults] = useState<LocalVaultEntry[]>([...DEFAULT_VAULTS]);
  const [payments, setPayments] = useState<LocalPaymentEntry[]>([...DEFAULT_PAYMENTS]);
  const [controlStates, setControlStates] = useState<Record<string, ControlState>>({});
  const [vaultError, setVaultError] = useState("");
  const [paymentError, setPaymentError] = useState("");
  const [savingVaults, setSavingVaults] = useState(false);
  const [savingPayments, setSavingPayments] = useState(false);
  const [vaultKeys, setVaultKeys] = useState<PortalVaultKeySummary[]>([]);
  const [vaultKeysLoaded, setVaultKeysLoaded] = useState(false);
  const [openVault, setOpenVault] = useState<string | null>(() => {
    if (mode !== "local") return null;
    const setup = new URLSearchParams(window.location.search).get("vaultSetup");
    if (setup === "infisical-direct") return "infisical";
    return DEFAULT_VAULTS.some(({ id }) => id === setup) ? setup : null;
  });
  useEffect(() => {
    if (mode !== "local") return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("vaultSetup")) return;
    url.searchParams.delete("vaultSetup");
    window.history.replaceState(window.history.state, "", url);
    const id = window.requestAnimationFrame(() => {
      const section = document.getElementById("vaults");
      section?.scrollIntoView({ block: "start" });
      section?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(id);
  }, [mode]);
  const focusedDevice = nodes.find(node => node.id === vaultDevice);
  const focusedNodeId = focusedDevice?.id;
  const onlineDevices = nodes.filter(node => node.status === "online");
  const localConsole = mode === "local" && typeof window !== "undefined" &&
    window.location.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  const focusedIssue = focusedDevice?.issues?.find(issue => issue.id === vaultProvider);
  useEffect(() => {
    if (!vaultProvider || !focusedNodeId) return;
    setOpenVault(vaultProvider);
    const frame = requestAnimationFrame(() => {
      const panel = document.getElementById("vault-detail-" + vaultProvider) ?? document.getElementById("vaults");
      panel?.scrollIntoView({ block: "center" });
      panel?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [vaultProvider, focusedNodeId]);
  const [verifyingVault, setVerifyingVault] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importTargetVaultId, setImportTargetVaultId] = useState<string>("bitwarden");
  const actions = useRestoreAction(adapter, nodes);

  const openImportPasswords = (vaultId = "bitwarden") => {
    setImportTargetVaultId(vaultId);
    setImportModalOpen(true);
  };

  const customDetectedVaults = (status.detectedVaults ?? []).filter((entry) => entry.custom);
  const customPaymentHealth = status.detectedPayments?.find((entry) => entry.id === "custom");

  const loadVaultKeys = (force = false) => {
    if ((!force && vaultKeysLoaded) || !adapter.listVaultKeys || mode !== "local") return;
    setVaultKeysLoaded(true);
    void adapter.listVaultKeys().then((rows) => setVaultKeys(rows)).catch(() => {});
  };

  // Device-side provider verification is only reported by the local adapter.
  // Do not apply unverified provider changes to every hosted device.
  const localNodeId = mode === "local" && nodes.length === 1 ? nodes[0]?.id : undefined;
  useEffect(() => {
    let active = true;
    setControlStates({});
    if (!localNodeId || !adapter.readControls) return;
    void adapter.readControls(localNodeId).then((current) => {
      if (!active || !current) return;
      setControlStates({ [localNodeId]: current });
      setVaults(mergeVaultsFromControls(current.controls.vaults));
      setPayments(mergePaymentsFromControls(current.controls.payments));
    }).catch(() => {
      if (active) setVaultError("Could not verify device settings.");
    });
    return () => { active = false; };
  }, [localNodeId, adapter]);

  const changeVaultAccess = async (id: string, enabled: boolean) => {
    if (!localNodeId || !adapter.readControls || !adapter.saveControls) return;
    setVaultError("");
    setSavingVaults(true);
    try {
      const current = await adapter.readControls(localNodeId);
      if (!current) throw new Error("Device settings unavailable");
      const selected = mergeVaultsFromControls(current.controls.vaults).find((entry) => entry.id === id);
      if (!selected || selected.kind === "stripe_link") throw new Error("Provider not found");
      const next = setVaultAccess(
        current.controls.vaults,
        { id: selected.id, kind: selected.kind, label: selected.name.slice(0, 80) },
        enabled,
      );
      await adapter.saveControls(localNodeId, {
        ...current,
        controls: { ...current.controls, vaults: next },
      });
      const confirmed = await adapter.readControls(localNodeId);
      if (!confirmed || confirmed.controls.vaults?.find((entry) => entry.id === id)?.enabled !== enabled) {
        throw new Error("Change not confirmed");
      }
      actions.rememberControls(localNodeId, confirmed);
      setControlStates({ [localNodeId]: confirmed });
      setVaults(mergeVaultsFromControls(confirmed.controls.vaults));
    } catch {
      setVaultError("Couldn't confirm the vault change. Check device settings before retrying.");
    } finally {
      setSavingVaults(false);
    }
  };

  const changePaymentAccess = async (id: string, enabled: boolean) => {
    if (!localNodeId || !adapter.readControls || !adapter.saveControls) return;
    setPaymentError("");
    setSavingPayments(true);
    try {
      const current = await adapter.readControls(localNodeId);
      if (!current) throw new Error("Device settings unavailable");
      const selected = mergePaymentsFromControls(current.controls.payments).find(
        (entry) => entry.id === id,
      );
      if (!selected) throw new Error("Payment provider not found");
      const next = setPaymentAccess(
        current.controls.payments,
        { id: selected.id, kind: selected.kind, label: selected.name.slice(0, 80) },
        enabled,
      );
      await adapter.saveControls(localNodeId, {
        ...current,
        controls: { ...current.controls, payments: next },
      });
      const confirmed = await adapter.readControls(localNodeId);
      if (
        !confirmed ||
        confirmed.controls.payments?.find((entry) => entry.id === id)?.enabled !== enabled
      ) {
        throw new Error("Change not confirmed");
      }
      actions.rememberControls(localNodeId, confirmed);
      setControlStates({ [localNodeId]: confirmed });
      setPayments(mergePaymentsFromControls(confirmed.controls.payments));
    } catch {
      setPaymentError("Couldn't confirm the payment bridge change. Check device settings before retrying.");
    } finally {
      setSavingPayments(false);
    }
  };

  const verifyVault = async () => {
    setVaultError("");
    setVerifyingVault(true);
    try {
      await adapter.verifyVaultHealth?.();
      await refresh();
    } catch {
      setVaultError("Couldn't verify the vault. Check the device and try again.");
    } finally {
      setVerifyingVault(false);
    }
  };

  useEffect(() => {
    setDisplayName(account.displayName);
    setUsername(account.username);
  }, [account.displayName, account.username]);

  const activeClients = getActiveHubClients(clients);
  const workspaceHandle = username.trim().replace(/^@+/, "") || account.email?.split("@")[0] || "personal";

  const handleSaveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onSaveProfile) {
      return;
    }
    setSavingProfile(true);
    try {
      await onSaveProfile({
        displayName: displayName.trim(),
        username: username.trim().replace(/^@+/, ""),
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setPasswordError(null);
    if (newPassword.length < 8) {
      setPasswordError("Use at least 8 characters for your password.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordError("Passwords do not match.");
      return;
    }
    if (!onUpdatePassword) {
      return;
    }
    setSavingPassword(true);
    try {
      await onUpdatePassword(newPassword);
      setNewPassword("");
      setConfirmPassword("");
      setPasswordOpen(false);
    } catch (err) {
      setPasswordError(err instanceof Error ? err.message : "Could not update password");
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="page-stack">
      <PageHeading title="Account &amp; Devices">
        {onOpenSetupWizard && (
          <Button variant="secondary" size="sm" onClick={onOpenSetupWizard}>
            <PortalIcon name="sliders" size={14} />
            <span>Quick setup</span>
          </Button>
        )}
      </PageHeading>

      <section>
        <Card heroGrid className="info-card gap-3.5 min-w-0">
          <div className="line-row">
            <div>
              <h2 className="card-title">Personal Info</h2>
              <PlanLockup status={status} onUpgrade={() => navigate("billing", "relay")} />
            </div>
            <span className="avatar-neutral">
              {(displayName || workspaceHandle)
                .split(/\s+/)
                .map((n) => n[0])
                .join("")
                .slice(0, 2)
                .toUpperCase()}
            </span>
          </div>
          <form className="form-stack" onSubmit={handleSaveProfile}>
            <div className="field-row-2">
              <label className="field-group">
                <span className="field-label">Display name</span>
                <Input
                  value={displayName}
                  placeholder="Your name"
                  onChange={(e) => setDisplayName(e.target.value)}
                />
              </label>

              <label className="field-group">
                <span className="field-label">Username</span>
                <div className="prefix-input-wrap">
                  <span className="prefix-glyph" aria-hidden="true">
                    @
                  </span>
                  <Input
                    className="mono pl-[26px]"
                    value={username}
                    placeholder="username"
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>
              </label>
            </div>

            {account.email && (
              <div className="field-group">
                <span className="field-label">Email address</span>
                <div className="readonly-well">
                  <span>{account.email || "Unknown"}</span>
                </div>
              </div>
            )}

            <div className="form-actions">
              <Button
                type="submit"
                variant="primary"
                disabled={busy || savingProfile || !onSaveProfile}
              >
                {savingProfile ? "Saving..." : "Save changes"}
              </Button>
            </div>
          </form>
          {mode === "cloud" && account.id && (
            <details className="account-support-details">
              <summary>Support details</summary>
              <div className="readonly-well">
                <code className="mono-truncate" aria-label="Account ID">{account.id}</code>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => onCopy(account.id ?? "", "Account ID")}
                >
                  <PortalIcon name="copy" size={14} />
                  <span>Copy</span>
                </Button>
              </div>
            </details>
          )}

        </Card>
      </section>

      {mode === "cloud" && (
        <Card className="gap-3.5 min-w-0">
            <div className="card-head-inline">
              <div>
                <h2 className="card-title">Sign-in &amp; Password</h2>
              </div>
              <PortalIcon name="key" size={18} className="muted-icon" />
            </div>

            <div className="provider-list">
              <div className="provider-row">
                <div className="provider-label">
                  <span className="icon-bay" aria-hidden="true">
                    <PortalIcon name="google" size={16} />
                  </span>
                  <span>Google</span>
                </div>
                <Badge tone={account.providers.includes("google") ? "good" : "neutral"} className="border-0">
                  {account.providers.includes("google") ? "Connected" : "OAuth sign-in"}
                </Badge>
              </div>

              <div className="provider-row">
                <div className="provider-label">
                  <span className="icon-bay" aria-hidden="true">
                    <PortalIcon name="github" size={16} />
                  </span>
                  <span>GitHub</span>
                </div>
                <Badge tone={account.providers.includes("github") ? "good" : "neutral"} className="border-0">
                  {account.providers.includes("github") ? "Connected" : "OAuth sign-in"}
                </Badge>
              </div>

              <div className="provider-row provider-row-password">
                <div className="provider-label">
                  <span className="icon-bay" aria-hidden="true">
                    <PortalIcon name="lock" size={16} />
                  </span>
                  <span>Password</span>
                  {account.hasPassword && (
                    <Badge tone="good" className="border-0">Enabled</Badge>
                  )}
                </div>
                {!passwordOpen && (
                  <Button variant="secondary" size="sm" onClick={() => setPasswordOpen(true)}>
                    {account.hasPassword ? "Change password" : "Set a password"}
                  </Button>
                )}
              </div>
            </div>
            {passwordOpen && (
              <form className="password-box" onSubmit={handlePasswordSubmit}>
                {passwordError && <div className="inline-alert is-danger">{passwordError}</div>}
                <label className="field-group">
                  <span className="field-label">New password</span>
                  <Input
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </label>
                <label className="field-group">
                  <span className="field-label">Confirm new password</span>
                  <Input
                    type="password"
                    autoComplete="new-password"
                    minLength={8}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </label>
                <div className="row-actions">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setPasswordOpen(false);
                      setPasswordError(null);
                    }}
                  >
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" size="sm" disabled={savingPassword}>
                    {savingPassword ? "Updating..." : "Update password"}
                  </Button>
                </div>
              </form>
            )}
            {onSignOut && (
              <div className="session-footer-line">
                <button type="button" className="link-action" disabled={busy} onClick={onSignOut}>Sign out</button>
              </div>
            )}
        </Card>
      )}
      <section className="panel-card" id="vaults" tabIndex={-1}>
        <div className="card-head-inline vault-section-head">
          <div>
            <h2 className="card-title">Vaults</h2>
            <p className="card-sub">Vaults connect per device. Signing in with Google doesn’t connect Google Password Manager.</p>
          </div>
          <button
            type="button"
            className="btn-secondary btn-sm vault-import-trigger"
            onClick={() => openImportPasswords()}
          >
            <PortalIcon name="download" size={14} />
            <span>Import logins</span>
          </button>
        </div>
        <div className="vault-legend" aria-label="Supported vault item types">
          {(["passwords", "secrets", "payments"] as const).map((cap) => {
            const meta = VAULT_CAPABILITY_META[cap];
            return (
              <span key={cap} className="vault-cap-chip">
                <PortalIcon name={meta.icon} size={11} />
                <span>{meta.label}</span>
              </span>
            );
          })}
        </div>
        {(vaultError || paymentError) && (
          <p className="inline-notice is-danger" role="alert">
            {vaultError || paymentError}
          </p>
        )}
        <div className="vault-list" role="list">
          {vaults.map((vault) => {
            const paymentEntry = payments.find((entry) => entry.id === vault.id);
            const detectedPayment = status.detectedPayments?.find((entry) => entry.id === vault.id);
            const paymentBadge = paymentEntry ? paymentStatusBadge(paymentEntry, detectedPayment) : null;
            const detailId = "vault-detail-" + vault.id;

            if (vault.paymentOnly && paymentEntry && paymentBadge) {
              return (
                <div key={vault.id} role="listitem">
                  <div className="vault-row">
                    <div className="vault-identity">
                      <span className="icon-bay" aria-hidden="true"><VaultIdentityIcon vaultId={vault.id} decorative /></span>
                      <div className="vault-copy">
                        <div className="vault-title-line">
                          <strong>{vault.name}</strong>
                          <VaultCapabilityIcons
                            capabilities={vault.capabilities}
                            paymentsDisabled={!paymentEntry.enabled}
                          />
                        </div>
                        <small>{vault.subtitle}</small>
                      </div>
                    </div>
                    <div className="vault-actions">
                      <span className={`badge ${paymentBadge.tone}`}>{paymentBadge.label}</span>
                      <button
                        type="button"
                        className="btn-secondary btn-sm"
                        aria-expanded={openVault === vault.id}
                        aria-controls={detailId}
                        aria-label={`Manage ${vault.name}`}
                        onClick={() => setOpenVault(openVault === vault.id ? null : vault.id)}
                      >Manage</button>
                    </div>
                  </div>
                  <div id={detailId} tabIndex={-1} hidden={openVault !== vault.id} className={openVault === vault.id ? "vault-detail-panel" : undefined}>
                  {focusedIssue?.id === vault.id && <p role="status" className="inline-notice is-warn">
                    {focusedDevice?.name} · {providerActions[focusedIssue.reason]}
                  </p>}
                    <div className="vault-custom-form vault-copy">
                      <ol className="vault-setup-steps">
                        <li>Uses your browser&apos;s built-in saved wallet handoff on checkout pages.</li>
                        <li>Governed by your <strong>Payments</strong> control (Block / Ask / Allow) and never clicks Pay.</li>
                      </ol>
                      {mode === "local" && localNodeId && (
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn-secondary btn-sm"
                            aria-label={`${paymentEntry.enabled ? "Disable" : "Enable"} ${vault.name}`}
                            disabled={busy || savingPayments}
                            onClick={() => void changePaymentAccess(paymentEntry.id, !paymentEntry.enabled)}
                          >
                            {paymentEntry.enabled ? "Disable" : "Enable"}
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            }

            const targetDevice = mode === "cloud" && vaultProvider === vault.id ? focusedDevice : undefined;
            const detectedEntry = (targetDevice ? targetDevice.vaults : status.detectedVaults)?.find(entry => entry.id === vault.id);
            const deviceVerified = Boolean(localNodeId && controlStates[localNodeId]);
            const { ready, connected, action: localAction, badge } = vaultPresentation(
              deviceVerified,
              vault.enabled,
              detectedEntry,
              vault.explicitlyEnabled === true,
            );
            const recMeta = VAULT_PROVIDER_RECOMMENDATIONS[vault.id];
            const cloudReady = !deviceVerified && detectedEntry?.state === "ready";
            const bitwarden = deviceVerified && vault.enabled && vault.id === "bitwarden";
            const signIn = bitwarden && detectedEntry?.diagnostic === "unauthenticated";
            const locked = bitwarden && detectedEntry?.state === "locked";
            const action = cloudReady ? "Manage" : signIn ? "Sign in to" : locked ? "Unlock" : localAction;
            const cloudBadge =
              !deviceVerified && detectedEntry
                ? detectedEntry.state === "ready"
                  ? { label: typeof detectedEntry.mappedCount === "number" && detectedEntry.mappedCount > 0 ? `Ready (${detectedEntry.mappedCount})` : "Ready", good: true }
                  : detectedEntry.state === "locked"
                    ? { label: "Locked", good: false }
                    : detectedEntry.configured
                      ? { label: "Needs setup", good: false }
                      : null
                : null;
            const displayBadge = targetDevice && targetDevice.status !== "online" ? { label: "Offline", good: false }
              : signIn ? { label: "Signed out", good: false } : locked ? { label: "Locked", good: false }
              : focusedIssue?.id === vault.id
              ? { label: "Needs attention", good: false } : badge ? { label: badge, good: connected } : cloudBadge;
            const cardCountSuffix =
              paymentEntry?.enabled &&
              detectedPayment?.state === "ready" &&
              typeof detectedPayment.cardCount === "number" &&
              detectedPayment.cardCount > 0
                ? ` · ${detectedPayment.cardCount} ${detectedPayment.cardCount === 1 ? "card" : "cards"}`
                : "";
            const canImportApple = Boolean(recMeta?.supportsAppleImport || vault.custom);

            return (
              <div key={vault.id} role="listitem">
                <div className="vault-row">
                  <div className="vault-identity">
                    <span className="icon-bay" aria-hidden="true">
                      {vault.custom
                        ? <PortalIcon name="terminal" size={16} />
                        : <VaultIdentityIcon vaultId={vault.id} decorative />}
                    </span>
                    <div className="vault-copy">
                      <div className="vault-title-line">
                        <strong>{vault.name}</strong>
                        {recMeta?.featured && (
                          <span className="vault-star-badge" title="Popular choice for website logins & cards" aria-label="Popular choice">
                            <PortalIcon name="star" size={10} />
                          </span>
                        )}
                        <VaultCapabilityIcons
                          capabilities={vault.capabilities}
                          paymentsDisabled={paymentEntry ? !paymentEntry.enabled : false}
                        />
                      </div>
                      <small>{vault.subtitle}{cardCountSuffix}</small>
                    </div>
                  </div>
                  <div className="vault-actions">
                    {displayBadge && (
                      <span className={displayBadge.good ? "badge is-good" : "badge is-warn"}>
                        {displayBadge.label}
                      </span>
                    )}
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      aria-expanded={openVault === vault.id}
                      aria-controls={detailId}
                      aria-label={action + " " + vault.name}
                      onClick={() => {
                        const nextOpen = openVault === vault.id ? null : vault.id;
                        setOpenVault(nextOpen);
                        if (nextOpen === "infisical") loadVaultKeys(true);
                      }}
                    >{signIn ? "Sign in" : action}</button>
                  </div>
                </div>
                <div id={detailId} tabIndex={-1} hidden={openVault !== vault.id} className={openVault === vault.id ? "vault-detail-panel" : undefined}>
                  {focusedIssue?.id === vault.id && <p role="status" className="inline-notice is-warn">
                    {focusedDevice?.name} · {providerActions[focusedIssue.reason]}
                  </p>}
                  <div className="vault-custom-form vault-copy">
                    {mode === "cloud" ? <>
                      {nodes.map(node => {
                        const state = node.vaults?.find(entry => entry.id === vault.id)?.state;
                        const issue = node.issues?.find(entry => entry.id === vault.id);
                        return <small key={node.id}>{node.name} · {node.status !== "online" ? "Offline"
                          : issue ? providerActions[issue.reason] : state === "ready" ? "Ready"
                          : state === "locked" ? "Locked" : state === "not_installed" ? "Not installed"
                          : state === "needs_setup" ? "Needs setup" : "Not checked"}</small>;
                      })}
                      {vault.id === "bitwarden" || vault.id === "infisical" ? <>
                        <small>On the browser device, open <strong>Guest Console → Account &amp; Devices → Vaults</strong>.
                          {vault.id === "bitwarden" ? " Sign in there first. You can unlock a signed-in CLI here." : " Choose the local CLI or connect the Direct API here."}</small>
                        {openVault === vault.id && onlineDevices.length > 0 && (!targetDevice || targetDevice.status === "online") &&
                          <VaultRemoteSetup key={JSON.stringify([vaultDevice, vault.id])} clients={activeClients}
                            adapter={adapter} devices={onlineDevices} profiles={profiles} onComplete={refresh}
                            targetProvider={vault.id} targetNode={vaultProvider === vault.id ? vaultDevice : undefined} />}
                      </> : <small>Install and unlock {vault.name} on the browser device, then verify in Guest Console → Vaults.</small>}
                    </> : !deviceVerified ? <small>Reconnect the local daemon to manage vaults.</small>
                      : !vault.enabled ? <small>Enable access to use this vault on this device.</small>
                      : ready ? <small>{vault.name} is verified on this device.</small>
                      : bitwarden && adapter.connectBitwarden ? localConsole ? (
                        openVault === vault.id && <BitwardenSetup key={JSON.stringify([detectedEntry?.configured, signIn, locked])}
                          provider={detectedEntry} connect={input => adapter.connectBitwarden!(input)} refresh={refresh} />
                      ) : <small>Open the Guest Console on localhost to sign in or unlock Bitwarden.</small>
                      : vault.id === "infisical" ? <small>Run <code>infisical login</code> on this device, then choose a project and environment below. Or use Direct API.</small>
                      : <small>{detectedEntry?.setupHint || `Unlock ${vault.name} on this device, then select Verify now.`}</small>}
                    <div className="row-actions vault-detail-actions">
                      {canImportApple && (connected || cloudReady) && (
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => openImportPasswords(vault.id)}
                        >
                          <PortalIcon name="download" size={14} />
                          <span>Import logins</span>
                        </button>
                      )}
                      {mode === "local" && deviceVerified && vault.enabled && (
                        <button type="button" className="btn-secondary btn-sm" disabled={busy || verifyingVault} onClick={() => void verifyVault()}>
                          {verifyingVault ? "Checking…" : "Verify now"}
                        </button>
                      )}
                      {mode === "local" && deviceVerified && (!vault.enabled || ready || vault.explicitlyEnabled || detectedEntry?.configured) && (
                        <button type="button" className="btn-secondary btn-sm" disabled={busy || savingVaults} onClick={() => void changeVaultAccess(vault.id, !vault.enabled)}>
                          {vault.enabled ? "Disconnect access" : "Enable local access"}
                        </button>
                      )}
                    </div>
                    {(connected || cloudReady) && vault.id !== "infisical" && (recMeta?.bindCommand || vault.custom) && (
                      <div className="vault-bind-hint">
                        <span className="field-label">Bind &amp; sign in (first login)</span>
                        <div className="readonly-well">
                          <code className="mono-truncate">
                            {recMeta?.bindCommand || `hansonhub vault bind --vault ${vault.id} --origin https://example.com --key "Item Name" --kind login`}
                          </code>
                          <button
                            type="button"
                            className="btn-ghost btn-sm"
                            onClick={() =>
                              onCopy(
                                recMeta?.bindCommand || `hansonhub vault bind --vault ${vault.id} --origin https://example.com --key "Item Name" --kind login`,
                                `${vault.name} bind command`,
                              )
                            }
                          >
                            <PortalIcon name="copy" size={13} />
                            <span>Copy</span>
                          </button>
                        </div>
                      </div>
                    )}
                    {paymentEntry && paymentBadge && (
                      <div className="vault-sub-row">
                        <div className="vault-copy">
                          <strong>Card fills</strong>
                          <small>Follows Payments control (Block / Ask / Allow) · never clicks Pay</small>
                        </div>
                        <div className="vault-actions">
                          <span className={`badge ${paymentBadge.tone}`}>{paymentBadge.label}</span>
                          {mode === "local" && localNodeId && (
                            <button
                              type="button"
                              className="btn-secondary btn-sm"
                              aria-label={`${paymentEntry.enabled ? "Disable" : "Enable"} ${vault.name} card fills`}
                              disabled={busy || savingPayments}
                              onClick={() => void changePaymentAccess(paymentEntry.id, !paymentEntry.enabled)}
                            >
                              {paymentEntry.enabled ? "Disable" : "Enable"}
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                    {mode === "local" && deviceVerified && vault.enabled && openVault === vault.id && vault.id === "infisical" && adapter.configureInfisicalApi && (
                      <InfisicalApiForm
                        configure={(input) => adapter.configureInfisicalApi!(input)}
                        configureCli={adapter.configureInfisicalCli}
                        onConfigured={() => {
                          void verifyVault();
                          loadVaultKeys(true);
                        }}
                      />
                    )}
                    {mode === "local" && connected && vault.id === "infisical" && localNodeId && adapter.bindVaultKey && (
                      <VaultBindingForm
                        keys={vaultKeys}
                        profiles={profiles.filter((profile) => profile.nodeId === localNodeId)}
                        bind={(input) => adapter.bindVaultKey!(input)}
                        onBound={() => loadVaultKeys(true)}
                      />
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        {mode === "local" && <VaultRemoteSetup clients={activeClients} adapter={adapter} devices={nodes} profiles={profiles} />}
        <details
          className="vault-custom-disclosure"
          onToggle={(e) => {
            if (e.currentTarget.open) loadVaultKeys(true);
          }}
        >
          <summary className="vault-row">
            <span className="vault-identity">
              <span className="icon-bay" aria-hidden="true"><PortalIcon name="terminal" size={16} /></span>
              <span className="vault-copy">
                <span className="vault-title-line">
                  <strong>Custom vault</strong>
                  <VaultCapabilityIcons capabilities={["passwords", "secrets", "payments"]} />
                </span>
                <small>
                  {customDetectedVaults.length > 0
                    ? `${customDetectedVaults.map((v) => v.label).join(", ")} configured`
                    : "CLI or local MCP"}
                </small>
              </span>
            </span>
            <div className="vault-actions">
              {customDetectedVaults.length > 0 && (
                <span className={customDetectedVaults.some((v) => v.state === "ready") ? "badge is-good" : "badge is-warn"}>
                  {customDetectedVaults.some((v) => v.state === "ready")
                    ? `Ready (${customDetectedVaults.reduce((sum, v) => sum + (v.mappedCount ?? 0), 0)})`
                    : "Needs setup"}
                </span>
              )}
              <PortalIcon name="chevronDown" className="disclosure-caret" />
            </div>
          </summary>
          {customPaymentHealth && (
            <div className="vault-sub-row">
              <div className="vault-copy"><strong>Custom card fills</strong></div>
              <span className={customPaymentHealth.state === "ready" ? "badge is-good" : "badge is-warn"}>
                {customPaymentHealth.state === "ready" && customPaymentHealth.cardCount !== undefined
                  ? `Configured (${customPaymentHealth.cardCount} ${customPaymentHealth.cardCount === 1 ? "card" : "cards"})`
                  : "Needs setup"}
              </span>
            </div>
          )}
          {mode === "local" && localNodeId && payments.filter((entry) => entry.custom).map((entry) => (
            <div key={entry.id} className="vault-sub-row">
              <div className="vault-copy">
                <strong>{entry.name}</strong>
                <small>{entry.subtitle}</small>
              </div>
              <button
                type="button"
                className="btn-secondary btn-sm"
                aria-label={`${entry.enabled ? "Disable" : "Enable"} ${entry.name} card fills`}
                disabled={busy || savingPayments}
                onClick={() => void changePaymentAccess(entry.id, !entry.enabled)}
              >
                {entry.enabled ? "Disable" : "Enable"}
              </button>
            </div>
          ))}
          {customDetectedVaults.length > 0 && (
            <div className="vault-list" role="list">
              {customDetectedVaults.map((cv) => (
                <div key={cv.id} className="vault-row" role="listitem">
                  <div className="vault-identity">
                    <span className="icon-bay" aria-hidden="true"><PortalIcon name="terminal" size={14} /></span>
                    <div className="vault-copy">
                      <strong>{cv.label}</strong>
                      <small>Local credential broker</small>
                    </div>
                  </div>
                  <span className={cv.state === "ready" ? "badge is-good" : "badge is-warn"}>
                    {cv.state === "ready" ? `Ready (${cv.mappedCount ?? 0})` : "Needs setup"}
                  </span>
                </div>
              ))}
            </div>
          )}
          {vaultKeys.length > 0 && (
            <div className="vault-keys-list">
              <p className="field-label">Scoped vault key names (values never leave host)</p>
              {vaultKeys.map((item) => (
                <div key={`${item.vault}:${item.key}`} className="line-row readonly-well">
                  <code className="mono-truncate">
                    {item.key}
                    {item.folder ? ` (${item.folder})` : ""}
                  </code>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => onCopy(item.key, `Vault key ${item.key}`)}
                  >
                    <PortalIcon name="copy" size={14} /> Copy key
                  </button>
                </div>
              ))}
            </div>
          )}
          <p className="card-sub">
            Custom CLI or local MCP bridges (logins, secrets, or virtual cards) are configured on the device.
            The Portal cannot register executables or credentials. Never paste passwords, tokens, or card numbers here.
          </p>
        </details>
      </section>

      <section className="panel-card" id="devices" tabIndex={-1}>
        <div className="line-row">
          <h2 className="card-title">Devices</h2>
          {onOpenSetupWizard && (
            <button type="button" className="btn-secondary btn-sm" onClick={onOpenSetupWizard}>
              <PortalIcon name="plus" size={14} /> Pair device
            </button>
          )}
        </div>
        <Connections
          {...{ actions, nodes, profiles, navigate, busy, onRevokeClient }}
          clients={activeClients}
          paused={status.paused}
          update={status.update}
        />
        {adapter.discoverProfiles && <LocalProfiles {...{adapter, profiles, refresh}} />}
        {!nodes.length && (
          <div className="cmd-well">
            <code>{LAUNCH_COMMAND}</code>
            <CommandSetupActions command={LAUNCH_COMMAND} label="HansOnHub launch"
              action="Help me pair the intended device with HansOnHub." onCopy={onCopy} />
          </div>
        )}
      </section>
      <section className="panel-card" id="clients" tabIndex={-1}>
        <div className="line-row">
          <h2 className="card-title">Clients</h2>
          <button type="button" className="btn-secondary btn-sm" onClick={onOpenConnectClient}>
            <PortalIcon name="plus" size={14} /> Connect client
          </button>
        </div>
        <div className="line-row readonly-well">
          <code className="mono-truncate">{status.endpoint}</code>
          <button
            type="button"
            className="btn-ghost btn-sm"
            onClick={() => onCopy(status.endpoint, "MCP endpoint")}
            aria-label="Copy MCP endpoint"
          >
            <PortalIcon name="copy" size={14} /> Copy
          </button>
        </div>
        {activeClients.length === 0 && <p className="card-sub">No clients connected yet.</p>}
        <Connections
          clientSection
          {...{ actions, nodes, profiles, navigate, busy, onRevokeClient }}
          clients={activeClients}
          paused={status.paused}
        />
      </section>
      <ByoTunnelPanel onCopy={onCopy} />
      <ImportPasswordsModal
        open={importModalOpen}
        mode={mode}
        initialVaultId={importTargetVaultId}
        customVaults={customDetectedVaults.map((cv) => ({ id: cv.id, name: cv.label }))}
        verifying={verifyingVault}
        onVerifyVault={() => verifyVault()}
        onCopy={onCopy}
        onClose={() => setImportModalOpen(false)}
      />
    </div>
  );
}
