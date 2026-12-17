import { LocalProfiles } from "../components/LocalProfiles";
import { useRestoreAction } from "../components/useRestoreAction";
import { useEffect, useState } from "react";
import { LAUNCH_COMMAND, LAUNCH_COMMAND_LABEL } from "../data/catalog";
import type {
  ClientScopeMode,
  PortalAccountInfo,
  PortalClient,
  PortalMode,
  PortalNode,
  PortalStatusSummary,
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
  onSetClientScope: (clientId: string, scopeMode: ClientScopeMode, nodeId?: string) => Promise<void>;
  onRevokeClient: (clientId: string, nodeId?: string) => Promise<void>;
  onOpenConnectClient: () => void;
  onOpenSetupWizard?: () => void;
  onCopy: (text: string, label: string) => void;
  onSignOut?: () => Promise<void>;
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
  onSetClientScope,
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

            {mode === "cloud" && account.id && (
              <div className="field-group">
                <span className="field-label">Account ID</span>
                <div className="readonly-well">
                  <code className="mono-truncate">{account.id}</code>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    onClick={() => onCopy(account.id ?? "", "Account ID")}
                  >
                    <PortalIcon name="copy" size={14} />
                    <span>Copy</span>
                  </button>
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

              <div className="provider-row">
                <div className="provider-label">
                  <PortalIcon name="lock" size={16} />
                  <span>Email password</span>
                </div>
                <span className={account.hasPassword ? "badge is-good" : "badge is-muted"}>
                  {account.hasPassword ? "Enabled" : "OAuth only"}
                </span>
              </div>
            </div>
            <details className="connection">
              <summary>Active session · This browser</summary>
              {onSignOut && (
                <button className="btn-secondary" disabled={busy} onClick={onSignOut}>
                  Sign out
                </button>
              )}
            </details>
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
          </article>

          <article className="panel-card">
            <div className="card-head-inline">
              <div>
                <h2 className="card-title">Team &amp; Workspace</h2>
              </div>
              <span className="badge is-muted">Owner</span>
            </div>

            <div className="workspace-row">
              <div className="workspace-identity">
                <span className="icon-bay" aria-hidden="true">
                  <PortalIcon name="users" size={16} />
                </span>
                <div>
                  <strong>{displayName.trim() || `@${workspaceHandle}`} Workspace</strong>
                  <span className="card-sub mono">@{workspaceHandle} · 1 member</span>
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
      <section className="panel-card" id="devices" tabIndex={-1}>
        <div className="line-row">
          <h2 className="card-title">Devices</h2>
          <button className="btn-secondary btn-sm" onClick={onOpenSetupWizard}>
            + Pair device
          </button>
        </div>
        <Connections
          {...{ actions, nodes, profiles, navigate, busy, onSetClientScope, onRevokeClient }}
          clients={activeClients}
          paused={status.paused}
        />
        {adapter.discoverProfiles && <LocalProfiles {...{adapter, profiles, refresh}} />}
        {!nodes.length && (
          <button className="btn-secondary" onClick={() => onCopy(LAUNCH_COMMAND, LAUNCH_COMMAND_LABEL)}>
            Copy launch command
          </button>
        )}
      </section>
      <ByoTunnelPanel onCopy={onCopy} />
      <section className="panel-card" id="clients" tabIndex={-1}>
        <div className="line-row">
          <h2 className="card-title">Clients</h2>
          <button className="btn-secondary btn-sm" onClick={onOpenConnectClient}>
            + Connect client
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
        <Connections
          clientSection
          {...{ actions, nodes, profiles, navigate, busy, onSetClientScope, onRevokeClient }}
          clients={activeClients}
          paused={status.paused}
        />
      </section>
    </div>
  );
}
