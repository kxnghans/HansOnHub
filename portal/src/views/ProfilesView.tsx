import { useMemo, useState } from "react";
import {
  LAUNCH_COMMAND,
  LAUNCH_COMMAND_LABEL,
  QUICK_START_COMMAND,
  SAMPLE_PREVIEW_SITES,
} from "../data/catalog";
import type {
  DomainAuthState,
  PortalAccountInfo,
  PortalApproval,
  PortalBlockedOrigin,
  PortalClient,
  PortalMode,
  PortalNode,
  PortalOriginPolicy,
  PortalProfile,
  PortalProfileDomain,
  PortalStatusSummary,
} from "../types";
import { PortalIcon } from "../components/Icons";
import { OperatorPassCard } from "../components/OperatorPassCard";
import { SegmentedControl } from "../components/SegmentedControl";

interface ProfilesViewProps {
  mode: PortalMode;
  account: PortalAccountInfo;
  status: PortalStatusSummary;
  nodes: PortalNode[];
  profiles: PortalProfile[];
  profileDomains: PortalProfileDomain[];
  clients: PortalClient[];
  policies: PortalOriginPolicy[];
  approvals: PortalApproval[];
  blockedOrigins: PortalBlockedOrigin[];
  busy: boolean;
  onSelectSiteMode: (params: {
    profileId: string;
    origin: string;
    interactMode: "allow" | "approve" | "deny";
    nodeId?: string;
    existingPolicyId?: string;
  }) => Promise<void>;
  onOpenAddSite: (profileId: string) => void;
  onCreateLocalProfile?: (name: string) => Promise<void>;
  onDecideApproval: (approvalId: string, decision: "approved" | "denied") => Promise<void>;
  onApproveBlockedOrigin: (item: PortalBlockedOrigin) => Promise<void>;
  onOpenConnectClient: () => void;
  onOpenAccount: () => void;
  onCopyCommand: (cmd: string, label: string) => void;
}

interface SiteRow {
  key: string;
  origin: string;
  profileId: string;
  nodeId?: string;
  authState: DomainAuthState;
  interactMode: "allow" | "approve" | "deny";
  policyId?: string;
  isDefaultAsk: boolean;
}

function formatHost(origin: string): string {
  try {
    return new URL(origin).host || origin;
  } catch {
    return origin.replace(/^https?:\/\//i, "");
  }
}

function hostGlyph(origin: string): string {
  const host = formatHost(origin).replace(/^www\./i, "");
  return (host[0] ?? "S").toUpperCase();
}

function authBadgeLabel(state: DomainAuthState, isProtected?: boolean): { label: string; tone: string } {
  if (isProtected) {
    return { label: "Protected", tone: "warn" };
  }
  if (state === "signed_in") {
    return { label: "Signed in", tone: "good" };
  }
  if (state === "signed_out") {
    return { label: "Not logged in yet", tone: "muted" };
  }
  return { label: "Synced site", tone: "muted" };
}

function describePreviewMode(tier: "allow" | "approve" | "deny", host: string): string {
  if (tier === "allow") return `Agents can read and act on ${host} without pausing.`;
  if (tier === "deny") return `Blocked at 127.0.0.1 before ${host} ever opens.`;
  return `Reads allowed, writes on ${host} pause for your tap.`;
}

/* Profiles page pairs the operator gateway pass with synced Chrome profiles and an honest local-app preview before pairing. */
export function ProfilesView({
  mode,
  account,
  status,
  nodes,
  profiles,
  profileDomains,
  clients,
  policies,
  approvals,
  blockedOrigins,
  busy,
  onSelectSiteMode,
  onOpenAddSite,
  onCreateLocalProfile,
  onDecideApproval,
  onApproveBlockedOrigin,
  onOpenConnectClient,
  onOpenAccount,
  onCopyCommand,
}: ProfilesViewProps) {
  const [selectedProfileId, setSelectedProfileId] = useState<string>("");
  const [searchQuery, setSearchQuery] = useState("");
  const [newProfileName, setNewProfileName] = useState("");
  const [setupDismissed, setSetupDismissed] = useState(false);
  const [cmdVariant, setCmdVariant] = useState<"pair" | "npx">("pair");
  const [previewModes, setPreviewModes] = useState<Record<string, "allow" | "approve" | "deny">>(
    () =>
      Object.fromEntries(SAMPLE_PREVIEW_SITES.map((item) => [item.origin, item.defaultMode]))
  );

  const activeProfile = useMemo(() => {
    if (profiles.length === 0) {
      return null;
    }
    return profiles.find((p) => p.id === selectedProfileId) ?? profiles[0];
  }, [profiles, selectedProfileId]);

  const activeNodeName = useMemo(() => {
    if (!activeProfile?.nodeId) {
      return null;
    }
    return nodes.find((n) => n.id === activeProfile.nodeId)?.name ?? null;
  }, [activeProfile, nodes]);

  const pendingApprovals = useMemo(
    () => approvals.filter((item) => item.status === "pending"),
    [approvals]
  );

  const siteRows = useMemo<SiteRow[]>(() => {
    if (!activeProfile) {
      return [];
    }
    const map = new Map<string, SiteRow>();

    for (const domain of profileDomains) {
      if (domain.profileId !== activeProfile.id) {
        continue;
      }
      map.set(domain.origin, {
        key: `${activeProfile.id}::${domain.origin}`,
        origin: domain.origin,
        profileId: activeProfile.id,
        nodeId: domain.nodeId ?? activeProfile.nodeId,
        authState: domain.authState,
        interactMode: "approve",
        isDefaultAsk: true,
      });
    }

    for (const policy of policies) {
      if (policy.revokedAt || policy.profileId !== activeProfile.id) {
        continue;
      }
      const existing = map.get(policy.origin);
      map.set(policy.origin, {
        key: `${activeProfile.id}::${policy.origin}`,
        origin: policy.origin,
        profileId: activeProfile.id,
        nodeId: policy.nodeId ?? existing?.nodeId ?? activeProfile.nodeId,
        authState: existing?.authState ?? "unknown",
        interactMode: policy.interactMode,
        policyId: policy.id,
        isDefaultAsk: false,
      });
    }

    const q = searchQuery.trim().toLowerCase();
    return [...map.values()]
      .filter((row) => !q || row.origin.toLowerCase().includes(q))
      .sort((a, b) => formatHost(a.origin).localeCompare(formatHost(b.origin)));
  }, [activeProfile, profileDomains, policies, searchQuery]);

  /* Goal-gradient setup progress: starts at 25% banked for signed-in / local daemon readiness. */
  const step1Done = true;
  const step2Done = mode === "local" ? profiles.length > 0 : nodes.length > 0;
  const step3Done = policies.some((p) => !p.revokedAt) || profileDomains.length > 0;
  const step4Done = clients.some((c) => !c.revokedAt);
  const completedSteps = [step1Done, step2Done, step3Done, step4Done].filter(Boolean).length;
  const allStepsDone = completedSteps === 4;

  const activeLaunchCmd = cmdVariant === "pair" ? LAUNCH_COMMAND : QUICK_START_COMMAND;

  const handleCreateProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onCreateLocalProfile || !newProfileName.trim()) {
      return;
    }
    await onCreateLocalProfile(newProfileName.trim());
    setNewProfileName("");
  };

  return (
    <div className="page-stack">
      <div className="page-head">
        <div>
          <h1 className="page-title">Browser Profiles &amp; Sites</h1>
          <p className="page-sub">
            Synced Chrome domains default to Ask until you approve them once or block them.
          </p>
        </div>
        {activeProfile && (
          <button
            type="button"
            className="btn-primary"
            disabled={busy}
            onClick={() => onOpenAddSite(activeProfile.id)}
          >
            <PortalIcon name="plus" size={15} />
            <span>Add site</span>
          </button>
        )}
      </div>

      {(pendingApprovals.length > 0 || blockedOrigins.length > 0) && (
        <section className="urgent-strip" aria-label="Action needed">
          {pendingApprovals.slice(0, 2).map((approval) => (
            <div key={approval.id} className="urgent-row">
              <div className="urgent-info">
                <span className="badge is-warn">Approval</span>
                <div>
                  <strong>{approval.origin}</strong>
                  <span className="card-sub">
                    {approval.clientId} wants to run {approval.actionType}: {approval.targetSummary}
                  </span>
                </div>
              </div>
              <div className="row-actions">
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  disabled={busy}
                  onClick={() => onDecideApproval(approval.id, "denied")}
                >
                  Deny
                </button>
                <button
                  type="button"
                  className="btn-primary btn-sm"
                  disabled={busy}
                  onClick={() => onDecideApproval(approval.id, "approved")}
                >
                  Approve once
                </button>
              </div>
            </div>
          ))}

          {blockedOrigins.slice(0, 2).map((item) => (
            <div
              key={`${item.profileId}-${item.clientId}-${item.origin}`}
              className="urgent-row"
            >
              <div className="urgent-info">
                <span className="badge is-muted">Blocked {item.count}×</span>
                <div>
                  <strong className="mono">{item.origin}</strong>
                  <span className="card-sub">
                    {item.clientId} hit a default block on this origin
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="btn-secondary btn-sm"
                disabled={busy}
                onClick={() => onApproveBlockedOrigin(item)}
              >
                Allow Ask mode
              </button>
            </div>
          ))}
        </section>
      )}

      {profiles.length === 0 ? (
        <>
          <section className="profiles-launch-stage" aria-label="Operator pass and local launch">
            <OperatorPassCard
              mode={mode}
              account={account}
              status={status}
              nodes={nodes}
              profileCount={profiles.length}
              onEditAccount={onOpenAccount}
            />

            <article className="panel-card launch-deck">
              <div className="launch-deck-head">
                <div>
                  <h2 className="card-title">
                    {mode === "cloud"
                      ? "Bridge your local browser"
                      : "Create your first local profile"}
                  </h2>
                  <p className="card-sub">
                    {mode === "cloud"
                      ? "Your account is ready. Run the CLI on your computer to sync Chrome profiles while cookies stay on 127.0.0.1."
                      : "Create or load a local browser profile to manage domain permissions."}
                  </p>
                </div>
                {mode === "cloud" && (
                  <SegmentedControl
                    className="compact-seg"
                    ariaLabel="Launch command format"
                    role="tablist"
                    display="text-only"
                    size="sm"
                    equalWidth
                    value={cmdVariant}
                    onChange={setCmdVariant}
                    options={[
                      { value: "pair", label: "CLI", tone: "accent" },
                      { value: "npx", label: "npx", tone: "accent" },
                    ]}
                  />
                )}
              </div>

              {mode === "cloud" ? (
                <div className="launch-cmd-box">
                  <div className="launch-cmd-line">
                    <span className="launch-prompt-glyph mono" aria-hidden="true">$</span>
                    <code className="mono">{activeLaunchCmd}</code>
                  </div>
                  <div className="launch-cmd-actions">
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => onCopyCommand(activeLaunchCmd, "HansOnHub launch command")}
                    >
                      <PortalIcon name="copy" size={14} />
                      <span>{LAUNCH_COMMAND_LABEL}</span>
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={onOpenConnectClient}
                    >
                      <PortalIcon name="terminal" size={14} />
                      <span>Connect AI client</span>
                    </button>
                  </div>
                </div>
              ) : (
                onCreateLocalProfile && (
                  <form className="inline-form compact-form" onSubmit={handleCreateProfile}>
                    <input
                      className="text-input"
                      placeholder="Profile name (e.g. Work)"
                      value={newProfileName}
                      onChange={(e) => setNewProfileName(e.target.value)}
                    />
                    <button type="submit" className="btn-primary" disabled={busy}>
                      Create profile
                    </button>
                  </form>
                )
              )}

              <div className="launch-readiness">
                <div className="launch-readiness-head">
                  <span>Setup progress</span>
                  <strong className="tabular-nums">{completedSteps * 25}%</strong>
                </div>
                <svg
                  className="progress-svg"
                  viewBox="0 0 100 4"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <rect x="0" y="0" width="100" height="4" rx="2" className="progress-track" />
                  <rect
                    x="0"
                    y="0"
                    width={completedSteps * 25}
                    height="4"
                    rx="2"
                    className="progress-fill"
                  />
                </svg>
                <div className="setup-steps is-compact-grid">
                  <div className="setup-step is-done">
                    <span className="step-check" aria-hidden="true">
                      <PortalIcon name="check" size={12} />
                    </span>
                    <span>{mode === "cloud" ? "Account signed in" : "Local daemon ready"}</span>
                  </div>
                  <button
                    type="button"
                    className={step2Done ? "setup-step is-done" : "setup-step is-next"}
                    onClick={() =>
                      mode === "cloud"
                        ? onCopyCommand(activeLaunchCmd, "HansOnHub launch command")
                        : onOpenAccount()
                    }
                  >
                    <span className="step-check" aria-hidden="true">
                      {step2Done ? <PortalIcon name="check" size={12} /> : "2"}
                    </span>
                    <span>{mode === "cloud" ? "Launch on machine" : "Load profile"}</span>
                  </button>
                  <button
                    type="button"
                    className={step3Done ? "setup-step is-done" : "setup-step"}
                    onClick={onOpenAccount}
                  >
                    <span className="step-check" aria-hidden="true">
                      {step3Done ? <PortalIcon name="check" size={12} /> : "3"}
                    </span>
                    <span>Review site rules</span>
                  </button>
                  <button
                    type="button"
                    className={step4Done ? "setup-step is-done" : "setup-step"}
                    onClick={onOpenConnectClient}
                  >
                    <span className="step-check" aria-hidden="true">
                      {step4Done ? <PortalIcon name="check" size={12} /> : "4"}
                    </span>
                    <span>Connect AI client</span>
                  </button>
                </div>
              </div>
            </article>
          </section>

          <section className="panel-card preview-sandbox-card" aria-label="Interactive site policy preview">
            <div className="card-head-inline">
              <div>
                <div className="site-origin-line">
                  <h2 className="card-title">How synced site controls work</h2>
                  <span className="badge is-muted">Interactive preview</span>
                </div>
                <p className="card-sub">
                  Try toggling Auto, Ask, or Deny below. Your real Chrome profiles and domains appear here as soon as you run HansOnHub locally.
                </p>
              </div>
              <button
                type="button"
                className="btn-secondary btn-sm"
                onClick={() => onCopyCommand(activeLaunchCmd, "HansOnHub launch command")}
              >
                <PortalIcon name="copy" size={13} />
                <span>{LAUNCH_COMMAND_LABEL}</span>
              </button>
            </div>

            <div className="site-list" role="list">
              {SAMPLE_PREVIEW_SITES.map((item) => {
                const modeVal = previewModes[item.origin] ?? item.defaultMode;
                return (
                  <div key={item.origin} className="site-row is-preview-row" role="listitem">
                    <div className="site-identity">
                      <span className="icon-bay" aria-hidden="true">
                        {item.glyph}
                      </span>
                      <div className="site-meta">
                        <div className="site-origin-line">
                          <strong className="mono">{item.host}</strong>
                          <span className="badge is-muted">Sample</span>
                        </div>
                        <span className="site-url-sub">
                          {describePreviewMode(modeVal, item.host)}
                        </span>
                      </div>
                    </div>

                    <SegmentedControl
                      className="tier-control"
                      ariaLabel={`Preview permission mode for ${item.host}`}
                      role="radiogroup"
                      display="text-only"
                      size="sm"
                      equalWidth
                      value={modeVal}
                      onChange={(nextMode) =>
                        setPreviewModes((prev) => ({ ...prev, [item.origin]: nextMode }))
                      }
                      options={[
                        { value: "allow", label: "Auto", tone: "allow" },
                        { value: "approve", label: "Ask", tone: "approve" },
                        { value: "deny", label: "Deny", tone: "deny" },
                      ]}
                    />
                  </div>
                );
              })}
            </div>
          </section>
        </>
      ) : (
        <>
          {!allStepsDone && !setupDismissed && (
            <section className="panel-card setup-card" aria-label="Setup checklist">
              <div className="setup-head">
                <div>
                  <div className="setup-eyebrow">
                    <span>Setup progress</span>
                    <strong className="tabular-nums">{completedSteps * 25}%</strong>
                  </div>
                  <p className="card-sub">Finish these steps to bridge your browser sessions safely.</p>
                </div>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={() => setSetupDismissed(true)}
                >
                  Dismiss
                </button>
              </div>

              <svg
                className="progress-svg"
                viewBox="0 0 100 4"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <rect x="0" y="0" width="100" height="4" rx="2" className="progress-track" />
                <rect
                  x="0"
                  y="0"
                  width={completedSteps * 25}
                  height="4"
                  rx="2"
                  className="progress-fill"
                />
              </svg>

              <div className="setup-steps">
                <div className="setup-step is-done">
                  <span className="step-check" aria-hidden="true">
                    <PortalIcon name="check" size={12} />
                  </span>
                  <span>{mode === "cloud" ? "Account signed in" : "Local daemon running"}</span>
                </div>

                <button
                  type="button"
                  className={step2Done ? "setup-step is-done" : "setup-step is-next"}
                  onClick={() =>
                    mode === "cloud"
                      ? onCopyCommand(LAUNCH_COMMAND, "HansOnHub launch command")
                      : onOpenAccount()
                  }
                >
                  <span className="step-check" aria-hidden="true">
                    {step2Done ? <PortalIcon name="check" size={12} /> : "2"}
                  </span>
                  <span>{mode === "cloud" ? "Machine paired" : "Profile loaded"}</span>
                </button>

                <button
                  type="button"
                  className={step3Done ? "setup-step is-done" : "setup-step"}
                  onClick={() => activeProfile && onOpenAddSite(activeProfile.id)}
                >
                  <span className="step-check" aria-hidden="true">
                    {step3Done ? <PortalIcon name="check" size={12} /> : "3"}
                  </span>
                  <span>Review site access</span>
                </button>

                <button
                  type="button"
                  className={step4Done ? "setup-step is-done" : "setup-step"}
                  onClick={onOpenConnectClient}
                >
                  <span className="step-check" aria-hidden="true">
                    {step4Done ? <PortalIcon name="check" size={12} /> : "4"}
                  </span>
                  <span>Connect an AI client</span>
                </button>
              </div>
            </section>
          )}

          <OperatorPassCard
            mode={mode}
            account={account}
            status={status}
            nodes={nodes}
            profileCount={profiles.length}
            compact
            onEditAccount={onOpenAccount}
          />

          <section className="panel-card">
            <div className="profile-toolbar">
              <div className="profile-pills" role="tablist" aria-label="Browser profiles">
                {profiles.map((profile) => {
                  const selected = activeProfile?.id === profile.id;
                  return (
                    <button
                      key={profile.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      className={selected ? "profile-pill is-active" : "profile-pill"}
                      onClick={() => setSelectedProfileId(profile.id)}
                    >
                      <span>{profile.name}</span>
                      {profile.isProtected && <PortalIcon name="lock" size={12} />}
                    </button>
                  );
                })}
              </div>

              <div className="search-well">
                <PortalIcon name="search" size={14} className="muted-icon" />
                <input
                  type="search"
                  className="search-input"
                  placeholder="Filter synced domains..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
              </div>
            </div>

            {activeProfile && (
              <div className="profile-context-bar">
                <span>
                  Showing <strong>{activeProfile.name}</strong>
                  {activeNodeName ? ` from ${activeNodeName}` : ""}
                </span>
                <span className="tabular-nums">
                  {siteRows.length} {siteRows.length === 1 ? "site" : "sites"}
                </span>
              </div>
            )}

            {mode === "local" && onCreateLocalProfile && (
              <form className="inline-form local-profile-bar" onSubmit={handleCreateProfile}>
                <input
                  className="text-input"
                  placeholder="Add another local profile..."
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                />
                <button type="submit" className="btn-secondary btn-sm" disabled={busy}>
                  <PortalIcon name="plus" size={14} />
                  <span>Add profile</span>
                </button>
              </form>
            )}

            {siteRows.length === 0 ? (
              <div className="empty-well">
                <p className="card-sub">
                  {searchQuery
                    ? `No domains match "${searchQuery}".`
                    : "No domains detected in this profile yet. Open sites in your browser or add one manually."}
                </p>
                {activeProfile && !searchQuery && (
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => onOpenAddSite(activeProfile.id)}
                  >
                    <PortalIcon name="plus" size={14} />
                    <span>Add first site</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="site-list" role="list">
                {siteRows.map((row) => {
                  const authBadge = authBadgeLabel(row.authState, activeProfile?.isProtected);
                  return (
                    <div key={row.key} className="site-row" role="listitem">
                      <div className="site-identity">
                        <span className="icon-bay" aria-hidden="true">
                          {hostGlyph(row.origin)}
                        </span>
                        <div className="site-meta">
                          <div className="site-origin-line">
                            <strong className="mono">{formatHost(row.origin)}</strong>
                            <span className={`badge is-${authBadge.tone}`}>{authBadge.label}</span>
                            {row.isDefaultAsk && (
                              <span className="badge is-muted">Default: Ask</span>
                            )}
                          </div>
                          <span className="site-url-sub mono">{row.origin}</span>
                        </div>
                      </div>

                      <SegmentedControl
                        className="tier-control"
                        ariaLabel={`Permission mode for ${formatHost(row.origin)}`}
                        role="radiogroup"
                        display="text-only"
                        size="sm"
                        equalWidth
                        disabled={busy}
                        value={row.interactMode}
                        onChange={(nextMode) =>
                          void onSelectSiteMode({
                            profileId: row.profileId,
                            origin: row.origin,
                            interactMode: nextMode,
                            nodeId: row.nodeId,
                            existingPolicyId: row.policyId,
                          })
                        }
                        options={[
                          { value: "allow", label: "Auto", tone: "allow" },
                          { value: "approve", label: "Ask", tone: "approve" },
                          { value: "deny", label: "Deny", tone: "deny" },
                        ]}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      <div className="quiet-footer-link">
        <span>Need to pair a machine, copy a BYO tunnel command, or connect an AI client?</span>
        <button type="button" className="text-link-btn" onClick={onOpenAccount}>
          <span>Manage machines &amp; clients in Account</span>
          <PortalIcon name="chevronRight" size={14} />
        </button>
      </div>
    </div>
  );
}
