import { Button } from "@hansonhub/ui";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Connections } from "../components/Connections";
import { PortalIcon } from "../components/Icons";
import { ByoTunnelPanel, PortalModal } from "../components/Modals";
import { PageHeading } from "../components/PageHeading";
import { SkillsPanel, type PortalSkillEntry } from "../components/SkillsPanel";
import { useRestoreAction } from "../components/useRestoreAction";
import type {
  CloudEnvKey,
  ControlState,
  Navigate,
  PortalAccountInfo,
  PortalAdapter,
  PortalClient,
  PortalMode,
  PortalNode,
  PortalProfile,
  PortalStatusSummary,
  PortalVaultKeySummary,
} from "../types";
import { isLoopbackHostname } from "../utils/runtime-config";
import { setVaultAccess } from "../utils/vault-presentation";
import { getActiveHubClients } from "../utils/workspace";
import { AccountDevicesSection } from "./account/AccountDevicesSection";
import { AccountProfileCard } from "./account/AccountProfileCard";
import { AccountVaultsSection } from "./account/AccountVaultsSection";
import {
  DEFAULT_PAYMENTS,
  DEFAULT_VAULTS,
  mergePaymentsFromControls,
  mergeVaultsFromControls,
  setPaymentAccess,
  type LocalPaymentEntry,
  type LocalVaultEntry,
} from "./account/vault-helpers";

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

export function AccountView({
  vaultProvider,
  vaultDevice,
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
  const [vaults, setVaults] = useState<LocalVaultEntry[]>([...DEFAULT_VAULTS]);
  const [payments, setPayments] = useState<LocalPaymentEntry[]>([...DEFAULT_PAYMENTS]);
  const [controlStates, setControlStates] = useState<Record<string, ControlState>>({});
  const [vaultError, setVaultError] = useState("");
  const [paymentError, setPaymentError] = useState("");
  const [savingVaults, setSavingVaults] = useState(false);
  const [savingPayments, setSavingPayments] = useState(false);
  const [vaultKeys, setVaultKeys] = useState<PortalVaultKeySummary[]>([]);
  const [vaultKeysLoaded, setVaultKeysLoaded] = useState(false);
  const [skillsExpanded, setSkillsExpanded] = useState(false);
  const [skills, setSkills] = useState<PortalSkillEntry[]>([]);
  const [skillsLoaded, setSkillsLoaded] = useState(false);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [verifyingVault, setVerifyingVault] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importTargetVaultId, setImportTargetVaultId] = useState<string>("bitwarden");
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

  const focusedDevice = nodes.find((node) => node.id === vaultDevice);
  const focusedNodeId = focusedDevice?.id;
  const onlineDevices = nodes.filter((node) => node.status === "online");
  const localConsole =
    mode === "local" &&
    typeof window !== "undefined" &&
    window.location.protocol === "http:" &&
    isLoopbackHostname(window.location.hostname);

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

  const actions = useRestoreAction(adapter, nodes);
  const peerNodes = nodes.filter((node) => node.isPeer);
  const localNode = nodes.find((node) => node.id === "local-node") ?? nodes.find((node) => !node.isPeer);
  const activeClients = getActiveHubClients(clients);
  const customDetectedVaults = (status.detectedVaults ?? []).filter((entry) => entry.custom);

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

  const loadVaultKeys = (force = false) => {
    if ((!force && vaultKeysLoaded) || !adapter.listVaultKeys || mode !== "local") return;
    setVaultKeysLoaded(true);
    void adapter.listVaultKeys().then((rows) => setVaultKeys(rows)).catch(() => {});
  };

  const skillsTargetNodeId = mode === "local" ? localNodeId : (focusedNodeId ?? onlineDevices[0]?.id);
  const skillsNodeRef = useRef(skillsTargetNodeId);
  skillsNodeRef.current = skillsTargetNodeId;
  useEffect(() => {
    setSkills([]);
    setSkillsLoaded(false);
    setSkillsLoading(false);
  }, [skillsTargetNodeId]);

  const toggleSkills = () => {
    const next = !skillsExpanded;
    setSkillsExpanded(next);
    if (next && !skillsLoaded && adapter.listSkills) {
      const requestedNodeId = skillsTargetNodeId;
      setSkillsLoading(true);
      void adapter.listSkills(requestedNodeId)
        .then((items) => {
          if (skillsNodeRef.current !== requestedNodeId) return;
          setSkills(items);
          setSkillsLoaded(true);
        })
        .catch(() => {
          if (skillsNodeRef.current !== requestedNodeId) return;
          setSkillsLoaded(true);
        })
        .finally(() => {
          if (skillsNodeRef.current === requestedNodeId) setSkillsLoading(false);
        });
    }
  };

  const openImportPasswords = (vaultId = "bitwarden") => {
    setImportTargetVaultId(vaultId);
    setImportModalOpen(true);
  };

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

  const handleAddPeer = adapter.addLocalPeer
    ? async (input: {
        name: string;
        url: string;
        transport: "tailscale" | "tunnel" | "lan";
        adminToken?: string;
      }) => {
        await adapter.addLocalPeer?.(input);
        await refresh();
      }
    : undefined;

  const handleRemovePeer = adapter.removeLocalPeer
    ? async (peerId: string) => {
        await adapter.removeLocalPeer?.(peerId);
        await refresh();
      }
    : undefined;

  const handleSaveDeviceOrder = adapter.setNodePriorities
    ? async (nodeIds: string[]) => {
        await adapter.setNodePriorities?.(nodeIds);
        await refresh();
      }
    : undefined;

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

      <AccountProfileCard
        mode={mode}
        account={account}
        status={status}
        busy={busy}
        navigate={navigate}
        onSaveProfile={onSaveProfile}
        onUpdatePassword={onUpdatePassword}
        onCopy={onCopy}
        onSignOut={onSignOut}
      />

      <AccountVaultsSection
        mode={mode}
        env={env}
        adapter={adapter}
        status={status}
        nodes={nodes}
        peerNodes={peerNodes}
        localNode={localNode}
        localNodeId={localNodeId}
        onlineDevices={onlineDevices}
        activeClients={activeClients}
        profiles={profiles}
        busy={busy}
        localConsole={localConsole}
        vaultProvider={vaultProvider}
        vaultDevice={vaultDevice}
        focusedDevice={focusedDevice}
        vaults={vaults}
        payments={payments}
        controlStates={controlStates}
        customDetectedVaults={customDetectedVaults}
        openVault={openVault}
        setOpenVault={setOpenVault}
        vaultError={vaultError}
        paymentError={paymentError}
        savingVaults={savingVaults}
        savingPayments={savingPayments}
        verifyingVault={verifyingVault}
        vaultKeys={vaultKeys}
        onLoadVaultKeys={loadVaultKeys}
        onChangeVaultAccess={changeVaultAccess}
        onChangePaymentAccess={changePaymentAccess}
        onVerifyVault={verifyVault}
        onOpenImportPasswords={openImportPasswords}
        onCopy={onCopy}
        refresh={refresh}
      />

      <AccountDevicesSection
        mode={mode}
        env={env}
        adapter={adapter}
        status={status}
        nodes={nodes}
        activeClients={activeClients}
        profiles={profiles}
        actions={actions}
        navigate={navigate}
        busy={busy}
        onRevokeClient={onRevokeClient}
        onOpenSetupWizard={onOpenSetupWizard}
        onAddPeer={handleAddPeer}
        onRemovePeer={handleRemovePeer}
        onSaveDeviceOrder={handleSaveDeviceOrder}
        onCopy={onCopy}
        refresh={refresh}
      />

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

      <section className="panel-card" id="skills" tabIndex={-1}>
        <div className="line-row">
          <div>
            <h2 className="card-title">Skills &amp; Playbooks</h2>
            <p className="card-sub">
              Read-only built-in guidance and local playbooks for connected agents.
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary btn-sm"
            aria-expanded={skillsExpanded}
            aria-controls="skills-panel-body"
            onClick={toggleSkills}
          >
            <PortalIcon name={skillsExpanded ? "chevronUp" : "chevronDown"} size={14} />
            {skillsExpanded ? "Hide skills" : "Show skills"}
          </button>
        </div>
        {skillsExpanded && (
          <div id="skills-panel-body">
            <SkillsPanel skills={skills} loading={skillsLoading} />
          </div>
        )}
      </section>

      <ByoTunnelPanel onCopy={onCopy} />

      {importModalOpen && (
        <Suspense
          fallback={
            <PortalModal open title="Import logins" icon="download" onClose={() => setImportModalOpen(false)}>
              <div className="modal-body" role="status">Loading import guide…</div>
            </PortalModal>
          }
        >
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
