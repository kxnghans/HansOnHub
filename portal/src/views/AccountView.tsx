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
import { PortalIcon } from "../components/Icons";

import { ByoTunnelPanel } from "../components/Modals";
import type { Navigate, PortalProfile, PortalAdapter } from "../types";
import { Connections } from "../components/Connections";
import { PlanLockup } from "../components/PlanLockup";
import { setVaultAccess, vaultPresentation } from "../utils/vault-presentation";
import { getActiveHubClients } from "../utils/workspace";

interface AccountViewProps {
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

import type { VaultProviderEntry } from "../../../src/contracts/controls";
import type { ControlState } from "../types";

interface LocalVaultEntry {
  id: string;
  kind: VaultProviderEntry["kind"];
  name: string;
  subtitle: string;
  enabled: boolean;
  explicitlyEnabled?: boolean;
  custom?: boolean;
}

const DEFAULT_VAULTS: ReadonlyArray<LocalVaultEntry> = [
  { id: "infisical", kind: "infisical", name: "Infisical", subtitle: "Scoped secret access", enabled: true },
  { id: "1password", kind: "1password", name: "1Password", subtitle: "Biometric unlock", enabled: true },
  { id: "bitwarden", kind: "bitwarden", name: "Bitwarden", subtitle: "Local session", enabled: true },
  { id: "keepassxc", kind: "keepassxc", name: "KeePassXC", subtitle: "Local database", enabled: true },
];

function mergeVaultsFromControls(saved?: VaultProviderEntry[]): LocalVaultEntry[] {
  if (!saved || saved.length === 0) return [...DEFAULT_VAULTS];
  const byId = new Map(saved.map((entry) => [entry.id, entry]));
  const merged: LocalVaultEntry[] = DEFAULT_VAULTS.map((def) => {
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
        enabled: entry.enabled,
        explicitlyEnabled: entry.enabled,
        custom: true,
      });
    }
  }
  return merged;
}

export function AccountView({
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
  const [controlStates, setControlStates] = useState<Record<string, ControlState>>({});
  const [vaultError, setVaultError] = useState("");
  const [savingVaults, setSavingVaults] = useState(false);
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
  const [verifyingVault, setVerifyingVault] = useState(false);
  const actions = useRestoreAction(adapter, nodes);

  const customDetectedVaults = (status.detectedVaults ?? []).filter((entry) => entry.custom);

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
      if (!selected) throw new Error("Provider not found");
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

  const verifyVault = async () => {
    setVaultError("");
    setVerifyingVault(true);
    try {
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
      <div className="page-head">
        <div>
          <h1 className="page-title">Account &amp; Devices</h1>
        </div>
        {onOpenSetupWizard && (
          <button type="button" className="btn-secondary btn-sm" onClick={onOpenSetupWizard}>
            <PortalIcon name="sliders" size={14} />
            <span>Quick setup</span>
          </button>
        )}
      </div>

      <section>
        <article className="panel-card hoh-hero-grid info-card">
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
                <input
                  className="text-input"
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
                  <input
                    className="text-input mono"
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
              <button
                type="submit"
                className="btn-primary"
                disabled={busy || savingProfile || !onSaveProfile}
              >
                {savingProfile ? "Saving..." : "Save changes"}
              </button>
            </div>
          </form>
          {mode === "cloud" && account.id && (
            <details className="account-support-details">
              <summary>Support details</summary>
              <div className="readonly-well">
                <code className="mono-truncate" aria-label="Account ID">{account.id}</code>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => onCopy(account.id ?? "", "Account ID")}
                >
                  <PortalIcon name="copy" size={14} />
                  <span>Copy</span>
                </button>
              </div>
            </details>
          )}

        </article>
      </section>

      {mode === "cloud" && (
        <section className="panel-card">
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
                <span className={account.providers.includes("google") ? "badge is-good" : "badge is-muted"}>
                  {account.providers.includes("google") ? "Connected" : "OAuth sign-in"}
                </span>
              </div>

              <div className="provider-row">
                <div className="provider-label">
                  <span className="icon-bay" aria-hidden="true">
                    <PortalIcon name="github" size={16} />
                  </span>
                  <span>GitHub</span>
                </div>
                <span className={account.providers.includes("github") ? "badge is-good" : "badge is-muted"}>
                  {account.providers.includes("github") ? "Connected" : "OAuth sign-in"}
                </span>
              </div>

              <div className="provider-divider" role="separator" />
              <div className="provider-row">
                <div className="provider-label">
                  <span className="icon-bay" aria-hidden="true">
                    <PortalIcon name="lock" size={16} />
                  </span>
                  <span>Password</span>
                </div>
                <span className={account.hasPassword ? "badge is-good" : "badge is-muted"}>
                  {account.hasPassword ? "Enabled" : "Optional for CLI"}
                </span>
              </div>
            </div>
            {!passwordOpen ? (
              <div className="security-actions">
                <button type="button" className="btn-secondary" onClick={() => setPasswordOpen(true)}>
                  {account.hasPassword ? "Change password" : "Set a password"}
                </button>
              </div>
            ) : (
              <form className="password-box" onSubmit={handlePasswordSubmit}>
                {passwordError && <div className="inline-alert is-danger">{passwordError}</div>}
                <label className="field-group">
                  <span className="field-label">New password</span>
                  <input
                    type="password"
                    className="text-input"
                    autoComplete="new-password"
                    minLength={8}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                  />
                </label>
                <label className="field-group">
                  <span className="field-label">Confirm new password</span>
                  <input
                    type="password"
                    className="text-input"
                    autoComplete="new-password"
                    minLength={8}
                    required
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                  />
                </label>
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => {
                      setPasswordOpen(false);
                      setPasswordError(null);
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn-primary btn-sm" disabled={savingPassword}>
                    {savingPassword ? "Updating..." : "Update password"}
                  </button>
                </div>
              </form>
            )}
            {onSignOut && (
              <div className="session-footer-line">
                <button type="button" className="link-action" disabled={busy} onClick={onSignOut}>Sign out</button>
              </div>
            )}
        </section>
      )}
      <section className="panel-card" id="vaults" tabIndex={-1}>
        <div className="card-head-inline">
          <div>
            <h2 className="card-title">Password Vaults</h2>
            <p className="card-sub">Credentials stay on the device.</p>
          </div>
          <span className="icon-bay" aria-hidden="true"><PortalIcon name="key" size={16} /></span>
        </div>
        {vaultError && <p role="alert">{vaultError}</p>}
        <div className="vault-list" role="list">
          {vaults.map((vault) => {
            const detectedEntry = status.detectedVaults?.find((entry) => entry.id === vault.id);
            const deviceVerified = Boolean(localNodeId && controlStates[localNodeId]);
            const { ready, connected, action, badge } = vaultPresentation(deviceVerified, vault.enabled, detectedEntry, vault.explicitlyEnabled === true);
            const detailId = "vault-detail-" + vault.id;
            return (
              <div key={vault.id} role="listitem">
                <div className="vault-row">
                <div className="vault-identity">
                  <span className="icon-bay" aria-hidden="true"><PortalIcon name={vault.custom ? "terminal" : "key"} size={16} /></span>
                  <div className="vault-copy"><strong>{vault.name}</strong><small>{vault.subtitle}</small></div>
                </div>
                <div className="vault-actions">
                  {badge && <span className={connected ? "badge is-good" : "badge is-warn"}>{badge}</span>}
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
                  >{action}</button>
                </div>
                </div>
                <div id={detailId} hidden={openVault !== vault.id} className={openVault === vault.id ? "vault-detail-panel" : undefined}>
                  <div className="vault-custom-form vault-copy">
                    <small>{mode === "cloud"
                      ? vault.id === "infisical"
                        ? "On the device running HansOnHub, open Guest Console → Account & Devices → Password Vaults (or run hansonhub vault status) to configure Infisical and bind sites, or verify a one-time setup code from that device below."
                        : "Set up and verify this provider in the local Guest Console or via hansonhub vault status on its device."
                      : !deviceVerified
                        ? "Device settings are unavailable. Reconnect the local daemon first."
                        : detectedEntry?.state === "locked"
                          ? "Unlock the provider on this device, then verify again."
                          : !ready
                            ? "Set up the provider and its site bindings on this device, then verify again."
                            : "Site bindings are managed on this device."}</small>
                    {mode === "local" && (
                      <div className="row-actions">
                        {!ready && (
                          <button type="button" className="btn-secondary btn-sm" disabled={busy || verifyingVault} onClick={() => void verifyVault()}>
                            {verifyingVault ? "Checking…" : "Verify now"}
                          </button>
                        )}
                        {deviceVerified && (ready || vault.explicitlyEnabled || (vault.enabled && detectedEntry?.configured)) && (
                          <button type="button" className="btn-secondary btn-sm" disabled={busy || savingVaults} onClick={() => void changeVaultAccess(vault.id, !vault.enabled)}>
                            {vault.enabled ? "Disconnect access" : "Enable local access"}
                          </button>
                        )}
                      </div>
                    )}
                    {mode === "local" && vault.id === "infisical" && adapter.configureInfisicalApi && (
                      <InfisicalApiForm
                        configure={(input) => adapter.configureInfisicalApi!(input)}
                        configureCli={adapter.configureInfisicalCli}
                        onConfigured={() => {
                          void verifyVault();
                          loadVaultKeys(true);
                        }}
                      />
                    )}
                    {mode === "local" && vault.id === "infisical" && localNodeId && adapter.bindVaultKey && (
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
        <VaultRemoteSetup adapter={adapter} devices={nodes} profiles={profiles} />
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
                <strong>Custom vault</strong>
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
            Custom providers are configured in the local credential broker on the device. The Portal cannot
            register executables or credentials. Never paste passwords or tokens here.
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
    </div>
  );
}
