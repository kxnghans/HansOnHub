import { Button, Card, Input } from "@hansonhub/ui";
import { useEffect, useState, type FormEvent } from "react";
import { PortalIcon } from "../../components/Icons";
import { PlanLockup } from "../../components/PlanLockup";
import { StatusDot } from "../../components/StatusDot";
import type { Navigate, PortalAccountInfo, PortalMode, PortalStatusSummary } from "../../types";

export interface AccountProfileCardProps {
  mode: PortalMode;
  account: PortalAccountInfo;
  status: PortalStatusSummary;
  busy: boolean;
  navigate: Navigate;
  onSaveProfile?: (input: { displayName: string; username: string }) => Promise<void>;
  onUpdatePassword?: (newPassword: string) => Promise<void>;
  onCopy: (text: string, label: string) => void;
  onSignOut?: () => Promise<void>;
}

export function AccountProfileCard({
  mode,
  account,
  status,
  busy,
  navigate,
  onSaveProfile,
  onUpdatePassword,
  onCopy,
  onSignOut,
}: AccountProfileCardProps) {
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

  const workspaceHandle = username.trim().replace(/^@+/, "") || account.email?.split("@")[0] || "personal";

  const handleSaveProfile = async (event: FormEvent) => {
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

  const handlePasswordSubmit = async (event: FormEvent) => {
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
    <>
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
              <StatusDot
                active={account.providers.includes("google")}
                label={account.providers.includes("google") ? "Google connected" : "Google not linked"}
              />
            </div>

            <div className="provider-row">
              <div className="provider-label">
                <span className="icon-bay" aria-hidden="true">
                  <PortalIcon name="github" size={16} />
                </span>
                <span>GitHub</span>
              </div>
              <StatusDot
                active={account.providers.includes("github")}
                label={account.providers.includes("github") ? "GitHub connected" : "GitHub not linked"}
              />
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
    </>
  );
}
