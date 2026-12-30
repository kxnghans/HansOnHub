import { providerActions } from "@hansonhub/contracts/provider-issues";
import { StatusDot } from "../components/StatusDot";
import { OtherPortalLink } from "../components/OtherPortalLink";
import { Button, Card, Input, Select } from "@hansonhub/ui";
import { PageHeading } from "../components/PageHeading";
import { BitwardenSetup } from "../components/BitwardenSetup";
import { VaultConnectOptions } from "../components/VaultConnectOptions";
import { CommandSetupActions } from "../components/CommandSetupActions";
import { InfisicalApiForm } from "../components/InfisicalApiForm";
import { LocalProfiles } from "../components/LocalProfiles";
import { VaultBindingForm } from "../components/VaultBindingForm";
import { useRestoreAction } from "../components/useRestoreAction";
import { lazy, Suspense, useEffect, useState, type ComponentProps } from "react";
import { loginCommand } from "../data/catalog";
import type {
  CloudEnvKey,
  PortalAccountInfo,
  PortalClient,
  PortalMode,
  PortalNode,
  PortalStatusSummary,
  PortalVaultKeySummary,
} from "../types";
import { PortalIcon, OsIdentityIcon, VaultIdentityIcon } from "../components/Icons";
import { deviceStatus } from "../utils/access";

import { VAULT_PROVIDER_RECOMMENDATIONS } from "../data/vault-import";
import { ByoTunnelPanel, PortalModal } from "../components/Modals";
import type { Navigate, PortalProfile, PortalAdapter } from "../types";
import { Connections } from "../components/Connections";
import { PlanLockup } from "../components/PlanLockup";
import { deviceVault, hostedVault, setVaultAccess, vaultPresentation } from "../utils/vault-presentation";
import { isLoopbackHostname } from "../utils/runtime-config";
import { getActiveHubClients } from "../utils/workspace";

// Remote setup pulls in the full vault schemas and JWE implementation. Keep both
// behind the vault disclosure in cloud builds. Guest builds inline dynamic imports.
const LazyVaultRemoteSetup = lazy(() =>
  import("../components/VaultRemoteSetup")
    .then(({ VaultRemoteSetup }) => ({ default: VaultRemoteSetup }))
    .catch(() => ({ default: () => <small role="alert">Device setup couldn’t load. Reload the Portal to try again.</small> }))
);
const ImportPasswordsModal = lazy(() =>
  import("../components/ImportPasswordsModal")
    .then(({ ImportPasswordsModal }) => ({ default: ImportPasswordsModal }))
    .catch(() => ({
      default: ({ onClose }: { onClose: () => void }) => (
        <PortalModal open title="Import logins" icon="download" onClose={onClose}>
          <div className="modal-body" role="alert">The import guide couldn’t load. Reload the Portal to try again.</div>
        </PortalModal>
      ),
    }))
);

function VaultRemoteSetup(props: ComponentProps<typeof LazyVaultRemoteSetup>) {
  if (!props.adapter.createVaultSetupTicket && !props.adapter.sendVaultSetupEnvelope) return null;
  return (
    <Suspense fallback={<small role="status">Loading device setup…</small>}>
      <LazyVaultRemoteSetup {...props} />
    </Suspense>
  );
}

interface AccountViewProps {
  vaultProvider?: string;
  vaultDevice?: string;
  refresh: () => Promise<void>;
  adapter: PortalAdapter;
  profiles: PortalProfile[];
  navigate: Navigate;
  mode: PortalMode;
  env?: CloudEnvKey;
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

function formatCustomVaultName(raw: string): string {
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
  env = "prod",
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
  const [addCustomVaultOpen, setAddCustomVaultOpen] = useState(false);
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
    window.location.protocol === "http:" && isLoopbackHostname(window.location.hostname);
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
  const [peerFormOpen, setPeerFormOpen] = useState(false);
  const [peerName, setPeerName] = useState("");
  const [peerUrl, setPeerUrl] = useState("");
  const [peerTransport, setPeerTransport] = useState<"tailscale" | "tunnel" | "lan">("tailscale");
  const [peerAdminToken, setPeerAdminToken] = useState("");
  const [peerError, setPeerError] = useState<string | null>(null);
  const [savingPeer, setSavingPeer] = useState(false);
  const [reorderingDevices, setReorderingDevices] = useState(false);
  const [draftNodeOrder, setDraftNodeOrder] = useState<string[]>([]);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [dragOverNodeId, setDragOverNodeId] = useState<string | null>(null);
  const [savingNodeOrder, setSavingNodeOrder] = useState(false);
  const [orderError, setOrderError] = useState<string | null>(null);
  const actions = useRestoreAction(adapter, nodes);
  const peerNodes = nodes.filter((node) => node.isPeer);
  const localNode = nodes.find((node) => node.id === "local-node") ?? nodes.find((node) => !node.isPeer);

  const canReorderDevices = nodes.length >= 2 && Boolean(adapter.setNodePriorities);

  const startReorderingDevices = () => {
    setOrderError(null);
    setDraftNodeOrder(nodes.map((node) => node.id));
    setDraggingNodeId(null);
    setDragOverNodeId(null);
    setReorderingDevices(true);
  };

  const cancelReorderingDevices = () => {
    setReorderingDevices(false);
    setDraggingNodeId(null);
    setDragOverNodeId(null);
    setOrderError(null);
  };

  const moveDraftNode = (nodeId: string, delta: -1 | 1) => {
    setDraftNodeOrder((prev) => {
      const idx = prev.indexOf(nodeId);
      const target = idx + delta;
      if (idx < 0 || target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved!);
      return next;
    });
  };

  const dropDraftNode = (sourceId: string, targetId: string) => {
    if (!sourceId || sourceId === targetId) return;
    setDraftNodeOrder((prev) => {
      const from = prev.indexOf(sourceId);
      const to = prev.indexOf(targetId);
      if (from < 0 || to < 0 || from === to) return prev;
      const next = [...prev];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved!);
      return next;
    });
  };

  const saveDeviceOrder = async () => {
    if (!adapter.setNodePriorities) return;
    setOrderError(null);
    setSavingNodeOrder(true);
    try {
      await adapter.setNodePriorities(draftNodeOrder);
      await refresh();
      setReorderingDevices(false);
      setDraggingNodeId(null);
      setDragOverNodeId(null);
    } catch (err) {
      setOrderError(err instanceof Error ? err.message : "Could not save device priority order.");
    } finally {
      setSavingNodeOrder(false);
    }
  };

  const draftOrderedNodes = reorderingDevices
    ? draftNodeOrder
        .map((id) => nodes.find((node) => node.id === id))
        .filter((node): node is PortalNode => Boolean(node))
        .concat(nodes.filter((node) => !draftNodeOrder.includes(node.id)))
    : nodes;

  const openImportPasswords = (vaultId = "bitwarden") => {
    setImportTargetVaultId(vaultId);
    setImportModalOpen(true);
  };

  const customDetectedVaults = (status.detectedVaults ?? []).filter((entry) => entry.custom);
  const customState = (row: typeof customDetectedVaults[number]) =>
    mode === "cloud"
      ? hostedVault(nodes, row.id)
      : vaultPresentation(
          Boolean(localNodeId && controlStates[localNodeId]),
          !vaults.some((v) => v.id === row.id && !v.enabled),
          row,
        );
  const customPaymentHealth = status.detectedPayments?.find((entry) => entry.id === "custom");

  const loadVaultKeys = (force = false) => {
    if ((!force && vaultKeysLoaded) || !adapter.listVaultKeys || mode !== "local") return;
    setVaultKeysLoaded(true);
    void adapter.listVaultKeys().then((rows) => setVaultKeys(rows)).catch(() => {});
  };

  // Device-side provider verification is only reported for the local node.
  // Keep local vault/payment edits scoped to local-node even when off-the-grid peers are tracked.
  const localNodeId = mode === "local" ? localNode?.id : undefined;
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

  const handleSavePeer = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!adapter.addLocalPeer) return;
    setPeerError(null);
    const trimmedName = peerName.trim();
    const trimmedUrl = peerUrl.trim();
    if (!trimmedName || !trimmedUrl) {
      setPeerError("Enter both a device name and a local, Tailscale, or tunnel URL.");
      return;
    }
    setSavingPeer(true);
    try {
      await adapter.addLocalPeer({
        name: trimmedName,
        url: trimmedUrl,
        transport: peerTransport,
        ...(peerAdminToken.trim() ? { adminToken: peerAdminToken.trim() } : {}),
      });
      setPeerName("");
      setPeerUrl("");
      setPeerAdminToken("");
      setPeerFormOpen(false);
      await refresh();
    } catch (err) {
      setPeerError(err instanceof Error ? err.message : "Could not save peer device.");
    } finally {
      setSavingPeer(false);
    }
  };

  const handleRemovePeer = adapter.removeLocalPeer
    ? async (peerId: string) => {
        setPeerError(null);
        try {
          await adapter.removeLocalPeer?.(peerId);
          await refresh();
        } catch (err) {
          setPeerError(err instanceof Error ? err.message : "Could not remove peer device.");
        }
      }
    : undefined;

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
                disabled={
                  busy ||
                  savingProfile ||
                  !onSaveProfile ||
                  (displayName.trim() === account.displayName &&
                    username.trim().replace(/^@+/, "") === account.username)
                }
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
                <StatusDot active={account.providers.includes("google")}
                  label={account.providers.includes("google") ? "Google connected" : "Google not linked"} />
              </div>

              <div className="provider-row">
                <div className="provider-label">
                  <span className="icon-bay" aria-hidden="true">
                    <PortalIcon name="github" size={16} />
                  </span>
                  <span>GitHub</span>
                </div>
                <StatusDot active={account.providers.includes("github")}
                  label={account.providers.includes("github") ? "GitHub connected" : "GitHub not linked"} />
              </div>

              <div className="provider-row provider-row-password">
                <div className="provider-label">
                  <span className="icon-bay" aria-hidden="true">
                    <PortalIcon name="lock" size={16} />
                  </span>
                  <span>Password</span>
                  {account.hasPassword && (
                    <StatusDot active label="Password enabled" />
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
                <button type="button" className="link-action is-danger" disabled={busy} onClick={onSignOut}>Sign out</button>
              </div>
            )}
        </Card>
      )}
      <section className="panel-card" id="vaults" tabIndex={-1}>
        <div className="card-head-inline vault-section-head">
          <div>
            <h2 className="card-title">Vaults</h2>
            <p className="card-sub">{mode === "cloud" && !nodes.length
              ? <>Pair a device with {env === "qa" ? "Beta" : "Stable"} to check its vaults. <OtherPortalLink env={env} /></>
              : "Vaults connect per device. Google sign-in doesn’t connect Google Password Manager."}</p>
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
        {nodes.some(node => node.liveStatusUnavailable) && (
          <p className="card-sub" role="status">Some vault checks are delayed. Retrying…</p>
        )}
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
                      <StatusDot active={paymentBadge.tone === "is-good"} label={paymentBadge.label}
                        exception={paymentBadge.label === "Locked" || paymentBadge.label === "Disabled"} />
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
                      {paymentBadge.label === "Not checked" && (
                        <small>
                          {mode === "cloud" && !nodes.length
                            ? "Pair a device to check saved card status."
                            : "Checks automatically when a paired device is online."}
                        </small>
                      )}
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
            const { state, connected, exception, action, badge } = mode === "cloud"
              ? hostedVault(targetDevice ? [targetDevice] : nodes, vault.id)
              : vaultPresentation(deviceVerified, vault.enabled, detectedEntry);
            const recMeta = VAULT_PROVIDER_RECOMMENDATIONS[vault.id];
            const bitwarden = vault.id === "bitwarden";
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
                        <VaultCapabilityIcons
                          capabilities={vault.capabilities}
                          paymentsDisabled={paymentEntry ? !paymentEntry.enabled : false}
                        />
                      </div>
                      <small>{vault.subtitle}{cardCountSuffix}</small>
                    </div>
                  </div>
                  <div className="vault-actions">
                    <StatusDot active={connected} label={badge}
                      exception={exception} />
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      aria-expanded={openVault === vault.id}
                      aria-controls={detailId}
                      aria-label={action + (action === "Sign in" ? " to " : " ") + vault.name}
                      onClick={() => {
                        const nextOpen = openVault === vault.id ? null : vault.id;
                        setOpenVault(nextOpen);
                        if (nextOpen === "infisical") loadVaultKeys(true);
                      }}
                    >{action}</button>
                  </div>
                </div>
                <div id={detailId} tabIndex={-1} hidden={openVault !== vault.id} className={openVault === vault.id ? "vault-detail-panel" : undefined}>
                  {focusedIssue?.id === vault.id && <p role="status" className="inline-notice is-warn">
                    {focusedDevice?.name} · {providerActions[focusedIssue.reason]}
                  </p>}
                  <div className="vault-custom-form vault-copy">
                    {mode === "cloud" ? <>
                      {nodes.length > 0 && (
                        <div className="vault-device-list" role="list" aria-label={`${vault.name} status by device`}>
                          {nodes.map((node) => {
                            const dv = deviceVault(node, vault.id);
                            return (
                              <div key={node.id} className="vault-device-row" role="listitem">
                                <span className="vault-device-identity">
                                  <OsIdentityIcon platform={node.platform} size={14} decorative />
                                  <strong>{node.name}</strong>
                                </span>
                                <StatusDot active={dv.connected} label={dv.badge} exception={dv.exception} />
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {!nodes.length ? <small>Pair the browser device below.</small>
                        : state === "offline" ? <small>Check again when the device is online.</small>
                        : state === "disabled" ? <small>Enable access in the device’s Guest Console.</small>
                        : bitwarden || vault.id === "infisical" ? <>
                          {!connected && (
                            <small>
                              {bitwarden
                                ? "Sign in locally on the device first, or unlock a signed-in session remotely below."
                                : state === "project"
                                  ? "Choose your project, environment, and folder on the device."
                                  : state === "locked"
                                    ? "Your local Infisical CLI session expired. Switch to Universal Auth so it stays unlocked, or re-run infisical login on the device."
                                    : "Connect locally or send a one-time E2EE Direct API setup to an online device."}
                            </small>
                          )}
                          {openVault === vault.id && onlineDevices.length > 0 && (
                            <VaultRemoteSetup
                              key={JSON.stringify([vaultDevice, vault.id])}
                              clients={activeClients}
                              adapter={adapter}
                              devices={onlineDevices}
                              profiles={profiles}
                              onComplete={refresh}
                              initiallyOpen={false}
                              targetProvider={bitwarden ? "bitwarden" : "infisical"}
                              targetNode={vaultProvider === vault.id ? vaultDevice : undefined}
                            />
                          )}
                        </> : !connected && <small>Review {vault.name} in the browser device’s Guest Console → Vaults.</small>}
                    </> : !deviceVerified ? <small>Reconnect the local daemon to manage vaults.</small>
                      : !vault.enabled ? <small>Enable access to use this vault on this device.</small>
                      : connected ? null
                      : bitwarden && adapter.connectBitwarden ? localConsole ? (
                        openVault === vault.id && <BitwardenSetup key={state}
                          provider={detectedEntry} connect={input => adapter.connectBitwarden!(input)} refresh={refresh} />
                      ) : <small>Open the Guest Console on localhost to sign in or unlock Bitwarden.</small>
                      : vault.id === "infisical" ? (
                        adapter.configureInfisicalApi ? null : (
                          <small>{state === "project" ? "Choose the project, environment and folder for this device."
                            : detectedEntry?.configured ? detectedEntry.setupHint || "Check the saved connection, then verify again."
                            : <>Run <code>infisical login</code> on this device or choose Direct API.</>}</small>
                        )
                      )
                      : vault.id === "keepassxc" && detectedEntry?.configured ? <small>KeePassXC checks its database locally when a bound sign-in runs.</small>
                      : <small>{detectedEntry?.setupHint || `Unlock ${vault.name} on this device, then select Verify now.`}</small>}
                    {connected && <small>{status.paused ? "MCP is paused. Resume the device to use this vault."
                      : "MCP access depends on the client, profile and site. Check access before signing in."}</small>}
                    {mode === "local" && peerNodes.length > 0 && (
                      <div className="vault-device-list" role="list" aria-label={`${vault.name} status by device`}>
                        {localNode && (
                          <div className="vault-device-row" role="listitem">
                            <span className="vault-device-identity">
                              <OsIdentityIcon platform={localNode.platform} size={14} decorative />
                              <strong>{localNode.name}</strong>
                              <span className="muted-tag">this device</span>
                            </span>
                            <StatusDot active={connected} label={badge} exception={exception} />
                          </div>
                        )}
                        {peerNodes.map((peer) => {
                          const dv = deviceVault(peer, vault.id);
                          return (
                            <div key={peer.id} className="vault-device-row" role="listitem">
                              <span className="vault-device-identity">
                                <OsIdentityIcon platform={peer.platform} size={14} decorative />
                                <strong>{peer.name}</strong>
                              </span>
                              <StatusDot active={dv.connected} label={dv.badge} exception={dv.exception} />
                            </div>
                          );
                        })}
                      </div>
                    )}
                    <div className="row-actions vault-detail-actions">
                      {connected && !status.paused && (
                        <button type="button" className="btn-secondary btn-sm" onClick={() => {
                          const prompt = `Check ${vault.name} access for the intended site using HansOnHub MCP. Confirm the device, profile and exact site with me if unclear. Use list_profiles, then session_status with that profile and origin. Report vaultAccess for this client and site, including any approval requirement. If unavailable, share the matching Portal recovery link or say what could not be verified. Do not list accounts, reveal secrets, change settings or sign in.`;
                          onCopy(prompt, "MCP access check");
                        }}><PortalIcon name="copy" size={14} />Copy MCP check</button>
                      )}
                      {canImportApple && connected && (
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => openImportPasswords(vault.id)}
                        >
                          <PortalIcon name="download" size={14} />
                          <span>Import logins</span>
                        </button>
                      )}
                      {mode === "local" && deviceVerified && vault.enabled && !(vault.id === "keepassxc" && detectedEntry?.configured) && (
                        <button type="button" className="btn-secondary btn-sm" disabled={busy || verifyingVault} onClick={() => void verifyVault()}>
                          {verifyingVault ? "Checking…" : "Verify now"}
                        </button>
                      )}
                      {mode === "local" && deviceVerified && (!vault.enabled || connected || vault.explicitlyEnabled || detectedEntry?.configured) && (
                        <button type="button" className="btn-secondary btn-sm" disabled={busy || savingVaults} onClick={() => void changeVaultAccess(vault.id, !vault.enabled)}>
                          {vault.enabled ? "Disconnect access" : "Enable local access"}
                        </button>
                      )}
                    </div>
                    {(connected || (vault.id === "keepassxc" && Boolean(detectedEntry?.configured))) && vault.id !== "infisical" && (recMeta?.bindCommand || vault.custom) && (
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
                          <small>
                            Follows Payments control (Block / Ask / Allow) · never clicks Pay
                            {paymentBadge.label === "Not checked"
                              ? mode === "cloud" && !nodes.length
                                ? " · Pair a device to check cards."
                                : " · Checks when a device is online."
                              : ""}
                          </small>
                        </div>
                        <div className="vault-actions">
                          <StatusDot active={paymentBadge.tone === "is-good"} label={paymentBadge.label}
                        exception={paymentBadge.label === "Locked" || paymentBadge.label === "Disabled"} />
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
                    {openVault === vault.id &&
                      (vault.id === "bitwarden" ||
                        vault.id === "1password" ||
                        vault.id === "keepassxc" ||
                        (vault.id === "infisical" && (mode === "cloud" || !adapter.configureInfisicalApi))) && (
                        <VaultConnectOptions providerId={vault.id} mode={mode} onCopy={onCopy} />
                      )}
                    {mode === "local" && deviceVerified && vault.enabled && openVault === vault.id && vault.id === "infisical" && adapter.configureInfisicalApi && (
                      <InfisicalApiForm
                        configure={(input) => adapter.configureInfisicalApi!(input)}
                        initiallyOpen={!detectedEntry?.configured}
                        configureCli={adapter.configureInfisicalCli}
                        getScope={adapter.getInfisicalScope}
                        discoverProjects={adapter.discoverInfisicalProjects}
                        startCliLogin={adapter.startInfisicalCliLogin}
                        onCopy={onCopy}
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
        {mode === "local" && <VaultRemoteSetup clients={activeClients} adapter={adapter} devices={nodes.filter((n) => !n.isPeer)} profiles={profiles} />}
        <div className="vault-custom-section">
          <div className="vault-custom-head">
            <div className="disclosure-title-inline">
              <strong>Custom vaults</strong>
              {customDetectedVaults.length > 0 && (
                <span className="badge is-muted tabular-nums">{customDetectedVaults.length}</span>
              )}
            </div>
            <button
              type="button"
              className="btn-secondary btn-sm"
              aria-expanded={addCustomVaultOpen}
              onClick={() => {
                const next = !addCustomVaultOpen;
                setAddCustomVaultOpen(next);
                if (next) loadVaultKeys(true);
              }}
            >
              <PortalIcon name={addCustomVaultOpen ? "close" : "plus"} size={13} />
              <span>{addCustomVaultOpen ? "Close" : "Add custom vault"}</span>
            </button>
          </div>

          {customDetectedVaults.length === 0 && !addCustomVaultOpen ? (
            <div className="empty-policy-well">
              <div className="empty-policy-copy">
                <PortalIcon name="key" size={14} className="empty-policy-icon" />
                <span>No custom vaults yet — connect any local CLI or MCP secret manager.</span>
              </div>
            </div>
          ) : customDetectedVaults.length > 0 ? (
            <div className="vault-list" role="list" aria-label="Custom vaults">
              {customDetectedVaults.map((cv) => {
                const cvState = customState(cv);
                const ownerDevices = nodes.filter((node) =>
                  (node.vaults ?? []).some((entry) => entry.id === cv.id)
                );
                const hasCustomCardSupport = Boolean(
                  customPaymentHealth &&
                    (customPaymentHealth.configured || customPaymentHealth.state === "ready")
                );
                const capabilities: readonly VaultCapability[] = hasCustomCardSupport
                  ? ["passwords", "secrets", "payments"]
                  : ["passwords", "secrets"];
                return (
                  <div key={cv.id} className="vault-row" role="listitem">
                    <div className="vault-identity">
                      <span className="icon-bay" aria-hidden="true">
                        <PortalIcon name="key" size={15} />
                      </span>
                      <div className="vault-copy">
                        <div className="vault-title-line">
                          <strong>{formatCustomVaultName(cv.label || cv.id)}</strong>
                          <VaultCapabilityIcons capabilities={capabilities} />
                        </div>
                        {ownerDevices.length > 0 ? (
                          <div className="vault-custom-devices">
                            {ownerDevices.map((node) => (
                              <span key={node.id} className="policy-profile-device">
                                <OsIdentityIcon platform={node.platform} size={12} decorative />
                                <span>{node.name}</span>
                              </span>
                            ))}
                          </div>
                        ) : (
                          <small>Local credential broker · {cv.id}</small>
                        )}
                      </div>
                    </div>
                    <StatusDot active={cvState.connected} label={cvState.badge} exception={cvState.exception} />
                  </div>
                );
              })}
            </div>
          ) : null}

          {customPaymentHealth && (customPaymentHealth.configured || customPaymentHealth.state === "ready") && (
            <div className="vault-sub-row">
              <div className="vault-copy">
                <strong>Custom card fills</strong>
                <small>Follows Payments control (Block / Ask / Allow) · never clicks Pay</small>
              </div>
              <div className="vault-actions">
                <StatusDot
                  active={customPaymentHealth.state === "ready" && customPaymentHealth.verification === "verified"}
                  label={
                    customPaymentHealth.state === "locked"
                      ? "Locked"
                      : customPaymentHealth.state === "ready" && customPaymentHealth.verification === "verified"
                        ? "Ready"
                        : "Not verified"
                  }
                  exception={customPaymentHealth.state === "locked"}
                />
              </div>
            </div>
          )}

          {mode === "local" && localNodeId && payments.filter((entry) => entry.custom).map((entry) => (
            <div key={entry.id} className="vault-sub-row">
              <div className="vault-copy">
                <strong>{formatCustomVaultName(entry.name)}</strong>
                <small>{entry.subtitle}</small>
              </div>
              <div className="vault-actions">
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
            </div>
          ))}

          {addCustomVaultOpen && (
            <div className="vault-detail-panel">
              <div className="vault-custom-form vault-copy">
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
                <VaultConnectOptions providerId="custom" mode={mode} onCopy={onCopy} />
              </div>
            </div>
          )}
        </div>
      </section>

      <section className="panel-card" id="devices" tabIndex={-1}>
        <div className="line-row">
          <h2 className="card-title">Devices</h2>
          <div className="devices-head-actions">
            {reorderingDevices ? (
              <>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={savingNodeOrder}
                  onClick={cancelReorderingDevices}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  disabled={busy || savingNodeOrder}
                  onClick={() => void saveDeviceOrder()}
                >
                  {savingNodeOrder ? "Saving…" : "Done"}
                </button>
              </>
            ) : (
              <>
                {canReorderDevices && (
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    disabled={busy}
                    onClick={startReorderingDevices}
                  >
                    <PortalIcon name="arrowUpDown" size={14} /> Order
                  </button>
                )}
                {mode === "local" && adapter.addLocalPeer ? (
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    aria-expanded={peerFormOpen}
                    onClick={() => {
                      setPeerError(null);
                      setPeerFormOpen((prev) => !prev);
                    }}
                  >
                    <PortalIcon name="plus" size={14} /> Add device
                  </button>
                ) : onOpenSetupWizard ? (
                  <button type="button" className="btn-secondary btn-sm" onClick={onOpenSetupWizard}>
                    <PortalIcon name="plus" size={14} /> Pair device
                  </button>
                ) : null}
              </>
            )}
          </div>
        </div>
        {(peerError || orderError) && (
          <p className="inline-notice is-danger" role="alert">
            {orderError || peerError}
          </p>
        )}
        {reorderingDevices && (
          <p className="card-sub device-reorder-hint">
            Order devices by preference. New OAuth connections default to your #1 online device.
          </p>
        )}
        {mode === "local" && peerFormOpen && adapter.addLocalPeer && (
          <form className="vault-custom-form" onSubmit={(e) => void handleSavePeer(e)}>
            <p className="card-sub">
              Monitor another local, Tailscale, or tunnel HansOnHub device off the grid without signing in.
            </p>
            <div className="field-row-2">
              <label className="field-group">
                <span className="field-label">Device name</span>
                <Input
                  required
                  maxLength={80}
                  placeholder="Office PC"
                  value={peerName}
                  onChange={(e) => setPeerName(e.target.value)}
                />
              </label>
              <label className="field-group">
                <span className="field-label">Connection</span>
                <Select
                  className="select-input"
                  value={peerTransport}
                  onChange={(e) => setPeerTransport(e.target.value as "tailscale" | "tunnel" | "lan")}
                >
                  <option value="tailscale">Tailscale</option>
                  <option value="tunnel">Custom tunnel</option>
                  <option value="lan">Local / LAN</option>
                </Select>
              </label>
            </div>
            <label className="field-group">
              <span className="field-label">Device URL</span>
              <Input
                required
                type="url"
                placeholder="https://office-pc.tailnet.ts.net"
                value={peerUrl}
                onChange={(e) => setPeerUrl(e.target.value)}
              />
            </label>
            <label className="field-group">
              <span className="field-label">Admin token (optional — stored in OS Keychain for live vaults &amp; counts)</span>
              <Input
                type="password"
                autoComplete="off"
                placeholder="Leave blank for health check only"
                value={peerAdminToken}
                onChange={(e) => setPeerAdminToken(e.target.value)}
              />
            </label>
            <div className="row-actions">
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={savingPeer}
                onClick={() => {
                  setPeerFormOpen(false);
                  setPeerError(null);
                  setPeerAdminToken("");
                }}
              >
                Cancel
              </button>
              <button type="submit" className="btn-primary btn-sm" disabled={busy || savingPeer}>
                {savingPeer ? "Saving…" : "Save device"}
              </button>
            </div>
            <div className="readonly-well">
              <code className="mono-truncate">hansonhub peer add &quot;Office PC&quot; --url https://office-pc.tailnet.ts.net</code>
              <button
                type="button"
                className="btn-ghost btn-sm"
                onClick={() =>
                  onCopy('hansonhub peer add "Office PC" --url https://office-pc.tailnet.ts.net', "Add peer command")
                }
              >
                <PortalIcon name="copy" size={13} />
                <span>Copy</span>
              </button>
            </div>
          </form>
        )}
        {reorderingDevices ? (
          <div className="device-reorder-list" role="list" aria-label="Device priority order">
            {draftOrderedNodes.map((node, index) => {
              const rank = index + 1;
              const presence = deviceStatus(node, node.isPeer ? false : status.paused);
              const isDragging = draggingNodeId === node.id;
              const isDragOver = dragOverNodeId === node.id && draggingNodeId !== node.id;
              return (
                <div
                  key={node.id}
                  role="listitem"
                  draggable={!savingNodeOrder}
                  className={
                    "device-reorder-row" +
                    (isDragging ? " is-dragging" : "") +
                    (isDragOver ? " is-drag-over" : "")
                  }
                  onDragStart={(e) => {
                    setDraggingNodeId(node.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", node.id);
                  }}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                    if (dragOverNodeId !== node.id) setDragOverNodeId(node.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverNodeId === node.id) setDragOverNodeId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const sourceId = draggingNodeId || e.dataTransfer.getData("text/plain");
                    dropDraftNode(sourceId, node.id);
                    setDraggingNodeId(null);
                    setDragOverNodeId(null);
                  }}
                  onDragEnd={() => {
                    setDraggingNodeId(null);
                    setDragOverNodeId(null);
                  }}
                >
                  <span
                    className={rank === 1 ? "device-priority-rank is-primary" : "device-priority-rank"}
                    aria-label={`Priority ${rank}`}
                  >
                    {rank}
                  </span>
                  <span className="icon-bay" aria-hidden="true">
                    <OsIdentityIcon platform={node.platform} size={16} decorative />
                  </span>
                  <div className="person">
                    <strong>{node.name}</strong>
                    <small className="connection-caption">
                      <span>{rank === 1 ? "Primary device" : `Fallback #${rank}`}</span>
                    </small>
                  </div>
                  <StatusDot active={presence === "Online"} label={presence} exception={presence === "Paused"} />
                  <div className="device-reorder-arrows">
                    <button
                      type="button"
                      className="btn-ghost btn-sm device-reorder-step"
                      disabled={savingNodeOrder || index === 0}
                      aria-label={
                        index === 0
                          ? `${node.name} is already priority 1`
                          : `Move ${node.name} up to priority ${rank - 1}`
                      }
                      onClick={() => moveDraftNode(node.id, -1)}
                    >
                      <PortalIcon name="chevronUp" size={14} />
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn-sm device-reorder-step"
                      disabled={savingNodeOrder || index === draftOrderedNodes.length - 1}
                      aria-label={
                        index === draftOrderedNodes.length - 1
                          ? `${node.name} is already lowest priority`
                          : `Move ${node.name} down to priority ${rank + 1}`
                      }
                      onClick={() => moveDraftNode(node.id, 1)}
                    >
                      <PortalIcon name="chevronDown" size={14} />
                    </button>
                  </div>
                  <span className="device-reorder-grip" aria-hidden="true" title="Drag to reorder">
                    <PortalIcon name="gripVertical" size={15} />
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <Connections
            {...{ actions, nodes, profiles, navigate, busy, onRevokeClient }}
            clients={activeClients}
            paused={status.paused}
            update={status.update}
            onRemovePeer={handleRemovePeer}
          />
        )}
        {adapter.discoverProfiles && <LocalProfiles {...{adapter, profiles, refresh}} />}
        {mode === "cloud" && !nodes.length && (
          <>
            <p className="card-sub">Pairing with {env === "qa" ? "Beta" : "Stable"} replaces the device’s current connection. <OtherPortalLink env={env} /></p>
            <div className="cmd-well">
              <code>{loginCommand(env)}</code>
              <CommandSetupActions command={loginCommand(env)} label="HansOnHub launch"
                action="Help me pair the intended device with HansOnHub." onCopy={onCopy} />
            </div>
          </>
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
        {activeClients.length === 0 && <p className="card-sub">No clients registered yet.</p>}
        <Connections
          clientSection
          {...{ actions, nodes, profiles, navigate, busy, onRevokeClient }}
          clients={activeClients}
          paused={status.paused}
        />
      </section>
      <ByoTunnelPanel onCopy={onCopy} />
      {importModalOpen && (
        <Suspense fallback={
          <PortalModal open title="Import logins" icon="download" onClose={() => setImportModalOpen(false)}>
            <div className="modal-body" role="status">Loading import guide…</div>
          </PortalModal>
        }>
          <ImportPasswordsModal
            open
            mode={mode}
            initialVaultId={importTargetVaultId}
            customVaults={customDetectedVaults.map((cv) => ({ id: cv.id, name: cv.label }))}
            verifying={verifyingVault}
            onVerifyVault={() => verifyVault()}
            onCopy={onCopy}
            onClose={() => setImportModalOpen(false)}
          />
        </Suspense>
      )}
    </div>
  );
}
