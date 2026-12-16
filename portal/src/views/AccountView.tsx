import { useEffect, useState } from "react";
import { LAUNCH_COMMAND, LAUNCH_COMMAND_LABEL } from "../data/catalog";
import type {
  ClientScopeMode,
  PortalAccountInfo,
  PortalClient,
  PortalMode,
  PortalNode,
  PortalStatusSummary,
  PortalWaitlistEntry,
} from "../types";
import { PortalIcon } from "../components/Icons";
import { McpConnectBox } from "../components/McpConnectBox";
import { ByoTunnelPanel } from "../components/Modals";
import { OperatorPassCard } from "../components/OperatorPassCard";
import { getActiveHubClients } from "../utils/workspace";

interface AccountViewProps {
  mode: PortalMode;
  account: PortalAccountInfo;
  status: PortalStatusSummary;
  profileCount: number;
  nodes: PortalNode[];
  clients: PortalClient[];
  waitlist: PortalWaitlistEntry[];
  busy: boolean;
  onSaveProfile?: (input: { displayName: string; username: string }) => Promise<void>;
  onUpdatePassword?: (newPassword: string) => Promise<void>;
  onSetClientScope: (clientId: string, scopeMode: ClientScopeMode, nodeId?: string) => Promise<void>;
  onRevokeClient: (clientId: string, nodeId?: string) => Promise<void>;
  onOpenConnectClient: () => void;
  onOpenSetupWizard?: () => void;
  onJoinTeamsWaitlist?: () => Promise<void>;
  onCopy: (text: string, label: string) => void;
  onSignOut?: () => Promise<void>;
}

function formatLastSeen(iso: string | null): string {
  if (!iso) {
    return "Never seen";
  }
  const diffMs = Date.now() - new Date(iso).getTime();
  if (Number.isNaN(diffMs) || diffMs < 0) {
    return "Just now";
  }
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 2) {
    return "Just now";
  }
  if (mins < 60) {
    return `${mins}m ago`;
  }
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    return `${hours}h ago`;
  }
  return `${Math.floor(hours / 24)}d ago`;
}

/* Account owns personal identity, security/password, team workspace, paired machines, AI clients, and BYO tunnels. */
export function AccountView({
  mode,
  account,
  status,
  profileCount,
  nodes,
  clients,
  waitlist,
  busy,
  onSaveProfile,
  onUpdatePassword,
  onSetClientScope,
  onRevokeClient,
  onOpenConnectClient,
  onOpenSetupWizard,
  onJoinTeamsWaitlist,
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

  const activeClients = getActiveHubClients(clients);
  const teamsWaitlisted = waitlist.some((entry) => entry.planTier === "team");
  const workspaceHandle = username.trim().replace(/^@+/, "") || account.email?.split("@")[0] || "personal";

  /* Live-reactive identity preview reflected directly on the Operator Pass as the user edits. */
  const previewAccount: PortalAccountInfo = {
    ...account,
    displayName: displayName,
    username: username.trim().replace(/^@+/, ""),
  };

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
          <p className="page-sub">
            {mode === "cloud"
              ? "Profile details, sign-in security, paired machines, and connected AI clients."
              : "Local machine status, connected AI clients, and self-hosted BYO tunnel options."}
          </p>
        </div>
        {onOpenSetupWizard && (
          <button type="button" className="btn-secondary btn-sm" onClick={onOpenSetupWizard}>
            <PortalIcon name="sliders" size={14} />
            <span>Quick setup</span>
          </button>
        )}
      </div>

      {mode === "cloud" && (
        <>
          <section className="account-hero-grid">
            <OperatorPassCard
              mode={mode}
              account={previewAccount}
              status={status}
              nodes={nodes}
              profileCount={profileCount}
            />

            <article className="panel-card">
              <div className="card-head-inline">
                <div>
                  <h2 className="card-title">Personal Info</h2>
                  <p className="card-sub">
                    Updates your gateway pass, account switcher, and audit records
                  </p>
                </div>
              </div>

              <form className="form-stack" onSubmit={handleSaveProfile}>
                <div className="field-row-2">
                  <label className="field-group">
                    <span className="field-label">Full name</span>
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
                      <span className="prefix-glyph" aria-hidden="true">@</span>
                      <input
                        className="text-input mono"
                        value={username}
                        placeholder="username"
                        onChange={(e) => setUsername(e.target.value)}
                      />
                    </div>
                  </label>
                </div>

                <div className="field-group">
                  <span className="field-label">Email address</span>
                  <div className="readonly-well">
                    <span>{account.email || "Unknown"}</span>
                    <span className="badge is-good">Verified</span>
                  </div>
                </div>

                {account.id && (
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

          <section className="account-grid">
            <article className="panel-card">
              <div className="card-head-inline">
                <div>
                  <h2 className="card-title">Sign-in &amp; Security</h2>
                  <p className="card-sub">Linked identity providers and password management</p>
                </div>
                <PortalIcon name="key" size={18} className="muted-icon" />
              </div>

              <div className="provider-list">
                <div className="provider-row">
                  <div className="provider-label">
                    <PortalIcon name="google" size={16} />
                    <span>Google</span>
                  </div>
                  <span
                    className={
                      account.providers.includes("google") ? "badge is-good" : "badge is-muted"
                    }
                  >
                    {account.providers.includes("google") ? "Connected" : "Not linked"}
                  </span>
                </div>

                <div className="provider-row">
                  <div className="provider-label">
                    <PortalIcon name="github" size={16} />
                    <span>GitHub</span>
                  </div>
                  <span
                    className={
                      account.providers.includes("github") ? "badge is-good" : "badge is-muted"
                    }
                  >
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

                <div className="provider-row">
                  <div className="provider-label">
                    <PortalIcon name="monitor" size={16} />
                    <span>Active session</span>
                  </div>
                  <span className="badge is-good">This browser</span>
                </div>
              </div>

              {!passwordOpen ? (
                <div className="security-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => setPasswordOpen(true)}
                  >
                    {account.hasPassword ? "Change password" : "Set a password"}
                  </button>
                  {onSignOut && (
                    <button
                      type="button"
                      className="btn-ghost"
                      disabled={busy}
                      onClick={onSignOut}
                    >
                      <PortalIcon name="logout" size={14} />
                      <span>Sign out this browser</span>
                    </button>
                  )}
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
                    <button
                      type="submit"
                      className="btn-primary btn-sm"
                      disabled={savingPassword}
                    >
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
                  <p className="card-sub">Personal workspace. Team SSO and shared policies arrive with HansOn Teams.</p>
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

                {teamsWaitlisted ? (
                  <span className="badge is-good">On HansOn Teams Waitlist</span>
                ) : (
                  onJoinTeamsWaitlist && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={busy}
                      onClick={onJoinTeamsWaitlist}
                    >
                      Join HansOn Teams waitlist
                    </button>
                  )
                )}
              </div>

              <div className="workspace-notes">
                <span className="spec-chip">Localhost vault</span>
                <span className="spec-chip">5-level deny-wins policies</span>
                <span className="spec-chip">Audit metadata ready</span>
              </div>
            </article>
          </section>
        </>
      )}

      <section className="panel-card">
        <div className="card-head-inline">
          <div>
            <h2 className="card-title">Paired Machines</h2>
            <p className="card-sub">Desktop daemons synced with this control plane</p>
          </div>
          <span className="badge is-muted tabular-nums">
            {nodes.length} {nodes.length === 1 ? "machine" : "machines"}
          </span>
        </div>

        {nodes.length === 0 ? (
          <div className="empty-well">
            <p className="card-sub">
              No machines paired yet. Run this command on macOS, Windows, or Linux.
            </p>
            <div className="cmd-well">
              <code>{LAUNCH_COMMAND}</code>
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => onCopy(LAUNCH_COMMAND, "HansOnHub launch command")}
              >
                <PortalIcon name="copy" size={14} />
                <span>{LAUNCH_COMMAND_LABEL}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="device-list">
            {nodes.map((node) => {
              const online = node.status === "online";
              return (
                <div key={node.id} className="device-row">
                  <div className="device-info">
                    <span className="icon-bay" aria-hidden="true">
                      <PortalIcon name="laptop" size={16} />
                    </span>
                    <div>
                      <div className="site-origin-line">
                        <strong>{node.name}</strong>
                        <span className={online ? "badge is-good" : "badge is-warn"}>
                          {online ? "Online" : node.status}
                        </span>
                      </div>
                      <span className="card-sub mono">
                        {node.platform} · v{node.daemonVersion} · {node.transport} ·{" "}
                        {formatLastSeen(node.lastSeenAt)}
                      </span>
                    </div>
                  </div>
                  {!online && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      onClick={() => onCopy("hansonhub up", "HansOnHub launch command")}
                    >
                      <PortalIcon name="copy" size={14} />
                      <span>{LAUNCH_COMMAND_LABEL}</span>
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="panel-card">
        <div className="card-head-inline">
          <div>
            <h2 className="card-title">Connected AI Clients</h2>
            <p className="card-sub">
              Choose which MCP clients can reach your browser profiles and set their default scope.
            </p>
          </div>
          <button type="button" className="btn-primary btn-sm" onClick={onOpenConnectClient}>
            <PortalIcon name="terminal" size={14} />
            <span>Connect AI client</span>
          </button>
        </div>

        {activeClients.length === 0 ? (
          <McpConnectBox endpoint={status.endpoint} onCopy={onCopy} compact />
        ) : (
          <div className="device-list">
            {activeClients.map((client) => (
              <div key={client.id} className="device-row">
                <div className="device-info">
                  <span className="icon-bay" aria-hidden="true">
                    <PortalIcon name="terminal" size={16} />
                  </span>
                  <div>
                    <strong>{client.name}</strong>
                    <span className="card-sub mono">
                      {client.tokenPrefix ? `${client.tokenPrefix}…` : client.id}
                    </span>
                  </div>
                </div>
                <div className="row-actions">
                  <select
                    className="select-input select-sm"
                    aria-label={`Scope for ${client.name}`}
                    value={client.scopeMode}
                    disabled={busy}
                    onChange={(e) =>
                      onSetClientScope(client.id, e.target.value as ClientScopeMode, client.nodeId)
                    }
                  >
                    <option value="none">No sites</option>
                    <option value="some">Approved sites only</option>
                    <option value="all_non_protected">All non-protected sites</option>
                  </select>
                  <button
                    type="button"
                    className="btn-ghost btn-sm"
                    disabled={busy}
                    onClick={() => onRevokeClient(client.id, client.nodeId)}
                  >
                    Revoke
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <ByoTunnelPanel onCopy={onCopy} />
    </div>
  );
}
