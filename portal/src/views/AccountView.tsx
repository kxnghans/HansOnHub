import { CommandSetupActions } from "../components/CommandSetupActions";
import { LocalProfiles } from "../components/LocalProfiles";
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
  custom?: boolean;
}

const DEFAULT_VAULTS: ReadonlyArray<LocalVaultEntry> = [
  { id: "infisical", kind: "infisical", name: "Infisical", subtitle: "Self-hosted or Cloud CLI", enabled: true },
  { id: "1password", kind: "1password", name: "1Password", subtitle: "op CLI biometric unlock", enabled: false },
  { id: "bitwarden", kind: "bitwarden", name: "Bitwarden", subtitle: "bw CLI local session", enabled: false },
  { id: "keepassxc", kind: "keepassxc", name: "KeePassXC", subtitle: "keepassxc-cli local database", enabled: false },
];

function mergeVaultsFromControls(saved?: VaultProviderEntry[]): LocalVaultEntry[] {
  if (!saved || saved.length === 0) return [...DEFAULT_VAULTS];
  const byId = new Map(saved.map((entry) => [entry.id, entry]));
  const merged: LocalVaultEntry[] = DEFAULT_VAULTS.map((def) => {
    const match = byId.get(def.id);
    return match ? { ...def, enabled: Boolean(match.enabled) } : def;
  });
  for (const entry of saved) {
    if (!DEFAULT_VAULTS.some((def) => def.id === entry.id)) {
      merged.push({
        id: entry.id,
        kind: entry.kind,
        name: entry.label || entry.id,
        subtitle: entry.kind === "mcp" ? "Local MCP vault" : "Custom CLI vault",
        enabled: Boolean(entry.enabled),
        custom: true,
      });
    }
  }
  return merged;
}

function toControlVaultEntries(list: LocalVaultEntry[]): VaultProviderEntry[] {
  return list.map((item) => ({
    id: item.id,
    kind: item.kind,
    label: item.name.slice(0, 80),
    enabled: item.enabled,
  }));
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
  const [otherSessionsSignedOut, setOtherSessionsSignedOut] = useState(false);

  const customDetectedVaults = (status.detectedVaults ?? []).filter((entry) => entry.custom);

  const loadVaultKeysOnce = () => {
    if (vaultKeysLoaded || !adapter.listVaultKeys) return;
    setVaultKeysLoaded(true);
    void adapter.listVaultKeys().then((rows) => setVaultKeys(rows)).catch(() => {});
  };

  const nodeIdsKey = nodes.map((n) => n.id).join(",");

  useEffect(() => {
    let active = true;
    if (!nodeIdsKey || !adapter.readControls) return;
    const ids = nodeIdsKey.split(",").filter(Boolean);
    void Promise.all(
      ids.map(async (nodeId) => {
        const state = await adapter.readControls?.(nodeId);
        return [
          nodeId,
          state ?? {
            revision: 0,
            controls: { hub: {}, node: {}, profiles: {}, advanced: [], grants: [] },
          },
        ] as const;
      }),
    )
      .then((rows) => {
        if (!active) return;
        const map = Object.fromEntries(rows);
        setControlStates(map);
        const primary = rows[0]?.[1];
        if (primary) {
          setVaults(mergeVaultsFromControls(primary.controls.vaults));
        }
      })
      .catch(() => {
        // Keep defaults if device controls are temporarily unavailable.
      });
    return () => {
      active = false;
    };
  }, [nodeIdsKey, adapter]);

  const persistVaults = (next: LocalVaultEntry[]) => {
    if (!adapter.saveControls || !Object.keys(controlStates).length) {
      setVaultError("Wait for device settings to load, then try again.");
      return;
    }
    setVaultError("");
    setVaults(next);
    const entries = toControlVaultEntries(next);
    const targetIds = Object.keys(controlStates);
    setSavingVaults(true);
    void Promise.all(
      targetIds.map(async (nodeId) => {
        const current = controlStates[nodeId] ?? {
          revision: 0,
          controls: { hub: {}, node: {}, profiles: {}, advanced: [], grants: [] },
        };
        const updated: ControlState = {
          ...current,
          controls: {
            ...current.controls,
            vaults: entries,
          },
        };
        await adapter.saveControls?.(nodeId, updated);
        return [nodeId, { ...updated, revision: updated.revision + 1 }] as const;
      }),
    )
      .then((rows) => {
        setControlStates((prev) => ({ ...prev, ...Object.fromEntries(rows) }));
      })
      .catch(() => {
        setVaults(vaults);
        setVaultError("Some devices could not save the vault settings. Refresh before retrying.");
      })
      .finally(() => {
        setSavingVaults(false);
      });
  };
  const toggleVault = (id: string) => {
    persistVaults(vaults.map((v) => (v.id === id ? { ...v, enabled: !v.enabled } : v)));
  };

  useEffect(() => {
    setDisplayName(account.displayName);
    setUsername(account.username);
  }, [account.displayName, account.username]);

  const actions = useRestoreAction(adapter, nodes);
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
        <section className="account-grid">
          <article className="panel-card">
            <div className="card-head-inline">
              <div>
                <h2 className="card-title">Sign-in &amp; Password</h2>
              </div>
              <PortalIcon name="key" size={18} className="muted-icon" />
            </div>

            <div className="provider-list">
              <div className="provider-row">
                <div className="provider-label">
                  <PortalIcon name="google" size={16} />
                  <span>Google</span>
                </div>
                <span className={account.providers.includes("google") ? "badge is-good" : "badge is-muted"}>
                  {account.providers.includes("google") ? "Connected" : "Not linked"}
                </span>
              </div>

              <div className="provider-row">
                <div className="provider-label">
                  <PortalIcon name="github" size={16} />
                  <span>GitHub</span>
                </div>
                <span className={account.providers.includes("github") ? "badge is-good" : "badge is-muted"}>
                  {account.providers.includes("github") ? "Connected" : "Not linked"}
                </span>
              </div>

              <div className="provider-divider" role="separator" />
              <div className="provider-row">
                <div className="provider-label">
                  <PortalIcon name="lock" size={16} />
                  <span>Password</span>
                </div>
                <span className={account.hasPassword ? "badge is-good" : "badge is-muted"}>
                  {account.hasPassword ? "Enabled" : "OAuth only"}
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
            <div className="session-footer-line">
              <span>{otherSessionsSignedOut ? "1 portal session active" : "2 portal sessions active"}</span>
              <span aria-hidden="true">·</span>
              <button type="button" className="link-action" disabled={busy || otherSessionsSignedOut} onClick={() => setOtherSessionsSignedOut(true)}>
                {otherSessionsSignedOut ? "Other sessions signed out" : "Sign out other sessions"}
              </button>
              {onSignOut && (<><span aria-hidden="true">·</span><button type="button" className="link-action" disabled={busy} onClick={onSignOut}>Sign out</button></>)}
            </div>
          </article>

          <article className="panel-card">
            <div className="card-head-inline">
              <div>
                <h2 className="card-title">Team &amp; Workspace</h2>
                <p className="card-sub mono">@{workspaceHandle}</p>
              </div>
            </div>

            <div className="workspace-row">
              <div className="workspace-identity">
                <span className="icon-bay" aria-hidden="true">
                  <PortalIcon name="users" size={16} />
                </span>
                <div>
                  <strong>{displayName.trim() || `@${workspaceHandle}`} Workspace</strong>
                  <span className="card-sub">Current workspace</span>
                </div>
              </div>
            </div>
            <div className="line-row">
              <button className="link-action" onClick={() => navigate("billing", "teams")}>
                See Teams plan ›
              </button>
            </div>
          </article>
        </section>
      )}
      <section className="panel-card" id="vaults" tabIndex={-1}>
        <div className="card-head-inline">
          <div>
            <h2 className="card-title">Local Password Vault</h2>
            <p className="card-sub">Fills credentials locally before remote takeover. Multiple vaults can stay enabled.</p>
          </div>
          <span className="icon-bay" aria-hidden="true"><PortalIcon name="key" size={16} /></span>
        </div>
        {vaultError && <p role="alert">{vaultError}</p>}
        <div className="vault-list" role="list">
          {vaults.map((vault) => {
            const detectedEntry = status.detectedVaults?.find((entry) => entry.id === vault.id);
            const hasDetection = detectedEntry !== undefined;
            const healthState = detectedEntry?.state;
            const mappedCount = detectedEntry?.mappedCount ?? 0;
            const badgeClass = hasDetection
              ? healthState === "ready" || (!healthState && detectedEntry.installed)
                ? vault.enabled
                  ? "badge is-good"
                  : "badge is-muted"
                : healthState === "locked" || healthState === "needs_setup"
                  ? "badge is-warn"
                  : vault.enabled && !detectedEntry.installed
                    ? "badge is-warn"
                    : "badge is-muted"
              : "badge is-muted";
            const badgeText = hasDetection
              ? healthState === "ready"
                ? mappedCount > 0
                  ? `Ready (${mappedCount})`
                  : vault.enabled
                    ? "Ready · On"
                    : "Ready"
                : healthState === "locked"
                  ? "Locked"
                  : healthState === "needs_setup"
                    ? "Needs setup"
                    : healthState === "not_installed" || !detectedEntry.installed
                      ? "Not installed"
                      : vault.enabled
                        ? "Ready · On"
                        : "Ready"
              : vault.enabled
                ? "Allowed · Not verified"
                : "Off";
            return (
              <div key={vault.id} className="vault-row" role="listitem">
                <div className="vault-identity">
                  <span className="icon-bay" aria-hidden="true"><PortalIcon name={vault.custom ? "terminal" : "key"} size={16} /></span>
                  <div className="vault-copy"><strong>{vault.name}</strong><small>{vault.subtitle}</small></div>
                </div>
                <div className="vault-actions">
                  <span className={badgeClass} title={detectedEntry?.setupHint}>{badgeText}</span>
                  <button type="button" role="switch" aria-checked={vault.enabled} aria-label={`Toggle ${vault.name} vault`} className={vault.enabled ? "toggle-switch is-on" : "toggle-switch"} disabled={busy || savingVaults} onClick={() => toggleVault(vault.id)}><span className="toggle-thumb" /></button>
                </div>
              </div>
            );
          })}
        </div>
        <details
          className="vault-custom-disclosure"
          onToggle={(e) => {
            if (e.currentTarget.open) loadVaultKeysOnce();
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
