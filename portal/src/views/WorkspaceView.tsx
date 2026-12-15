import { useEffect, useMemo, useState } from "react";
import {
  BUILTIN_CASCADE_GUARDRAILS,
  LAUNCH_COMMAND,
  QUICK_START_COMMAND,
  SAMPLE_PREVIEW_SITES,
} from "../data/catalog";
import type {
  CascadeLevel,
  DomainAuthState,
  PortalAccountInfo,
  PortalApproval,
  PortalAuditEvent,
  PortalBlockedOrigin,
  PortalCascadeRule,
  PortalClient,
  PortalMode,
  PortalNode,
  PortalOriginPolicy,
  PortalPolicyProposal,
  PortalProfile,
  PortalProfileDomain,
  PortalSettingProposal,
  PortalStatusSummary,
} from "../types";
import {
  buildProfileSiteRows,
  countProfilePending,
  formatExpiry,
  formatHost,
  formatRelativeTime,
  formatSettingLabel,
  formatTierLabel,
  hostGlyph,
  isBlockedAlreadyCovered,
  isNotExpired,
  makeBlockedKey,
  makeProfileKey,
  type ResolvedBlockedEntry,
  type ResolvedProposalEntry,
  type ResolvedSettingEntry,
} from "../utils/workspace";
import { PortalIcon, type IconName } from "../components/Icons";
import { OperatorPassCard } from "../components/OperatorPassCard";
import { SegmentedControl, type SegmentedOption } from "../components/SegmentedControl";

interface WorkspaceViewProps {
  mode: PortalMode;
  account: PortalAccountInfo;
  status: PortalStatusSummary;
  nodes: PortalNode[];
  profiles: PortalProfile[];
  profileDomains: PortalProfileDomain[];
  clients: PortalClient[];
  policies: PortalOriginPolicy[];
  cascadeRules: PortalCascadeRule[];
  approvals: PortalApproval[];
  proposals: PortalPolicyProposal[];
  settingProposals: PortalSettingProposal[];
  blockedOrigins: PortalBlockedOrigin[];
  audit: PortalAuditEvent[];
  busy: boolean;
  selectedProfileKey: string;
  onSelectProfileKey: (key: string) => void;
  activeTab: "pending" | "reviewed";
  onSelectTab: (tab: "pending" | "reviewed") => void;
  unresolvedPendingCount: number;
  nowTick: number;
  highlightId: string | null;
  optimisticSiteModes: Record<string, "allow" | "approve" | "deny">;
  rowSaveStates: Record<string, "saving" | "saved">;
  resolvedProposals: Record<string, ResolvedProposalEntry>;
  resolvedSettings: Record<string, ResolvedSettingEntry>;
  resolvedBlocked: Record<string, ResolvedBlockedEntry>;
  decidingApprovals: Record<string, boolean>;
  optimisticProfileControls: Record<string, { autoLaunch?: boolean; stagingEnabled?: boolean }>;
  optimisticKeepAwake: Record<string, boolean>;
  onClearResolved: () => void;
  onSelectSiteMode: (params: {
    profileId: string;
    origin: string;
    interactMode: "allow" | "approve" | "deny";
    nodeId?: string;
    clientId?: string;
    existingPolicyId?: string;
  }) => void;
  onDecideProposalTier: (proposal: PortalPolicyProposal, mode: "allow" | "approve" | "deny") => void;
  onDecideSettingProposal: (proposal: PortalSettingProposal, decision: "approved" | "denied") => void;
  onDecideBlockedOrigin: (item: PortalBlockedOrigin, mode: "allow" | "approve" | "deny") => void;
  onDecideApproval: (approvalId: string, decision: "approved" | "denied") => Promise<void>;
  onToggleProfileControl: (
    profile: PortalProfile,
    field: "autoLaunch" | "stagingEnabled",
    nextValue: boolean
  ) => void;
  onToggleNodeKeepAwake: (node: PortalNode, nextValue: boolean) => void;
  onOpenAddSite: (profileKey: string) => void;
  onOpenAddRule: () => void;
  onRevokeCascadeRule: (id: string) => Promise<void>;
  onCreateLocalProfile?: (name: string) => Promise<void>;
  onOpenConnectClient: () => void;
  onOpenAccount: () => void;
  onCopyCommand: (cmd: string, label: string) => void;
}

const CASCADE_STEPS: ReadonlyArray<{
  level: CascadeLevel;
  num: string;
  label: string;
  icon: IconName;
}> = [
  { level: "global_org", num: "1", label: "Global", icon: "shield" },
  { level: "node", num: "2", label: "Node", icon: "laptop" },
  { level: "profile", num: "3", label: "Profile", icon: "user" },
  { level: "origin", num: "4", label: "Domain", icon: "globe" },
  { level: "action", num: "5", label: "Action", icon: "zap" },
];

const AUDIT_FILTERS: ReadonlyArray<{
  id: "all" | "allowed" | "pending" | "blocked";
  label: string;
  icon: IconName;
}> = [
  { id: "all", label: "All", icon: "layers" },
  { id: "allowed", label: "Allowed", icon: "check" },
  { id: "pending", label: "Pending", icon: "alert" },
  { id: "blocked", label: "Blocked", icon: "lock" },
];

const LEVEL_LABELS: Record<CascadeLevel, string> = {
  global_org: "Global",
  node: "Node",
  profile: "Profile",
  origin: "Domain",
  action: "Action",
};

const TIER_OPTIONS: ReadonlyArray<SegmentedOption<"allow" | "approve" | "deny">> = [
  { value: "allow", label: "Auto", tone: "allow" },
  { value: "approve", label: "Ask", tone: "approve" },
  { value: "deny", label: "Deny", tone: "deny" },
];

const PENDING_TIER_OPTIONS: ReadonlyArray<SegmentedOption<"allow" | "approve" | "pending" | "deny">> = [
  { value: "allow", label: "Auto", tone: "allow" },
  { value: "approve", label: "Ask", tone: "approve" },
  { value: "pending", label: "Pending", tone: "pending" },
  { value: "deny", label: "Deny", tone: "deny" },
];

const SETTING_DECISION_OPTIONS: ReadonlyArray<SegmentedOption<"approved" | "denied">> = [
  { value: "approved", label: "Allow", tone: "allow" },
  { value: "denied", label: "Decline", tone: "deny" },
];

const PENDING_SETTING_OPTIONS: ReadonlyArray<SegmentedOption<"approved" | "pending" | "denied">> = [
  { value: "approved", label: "Allow", tone: "allow" },
  { value: "pending", label: "Pending", tone: "pending" },
  { value: "denied", label: "Decline", tone: "deny" },
];

function authBadgeLabel(state: DomainAuthState, isProtected?: boolean): { label: string; tone: string } {
  if (isProtected) return { label: "Protected", tone: "warn" };
  if (state === "signed_in") return { label: "Signed in", tone: "good" };
  if (state === "signed_out") return { label: "Signed out", tone: "muted" };
  return { label: "Synced", tone: "muted" };
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function renderInlineStatus(state: "saving" | "saved" | undefined, fallbackPending?: boolean) {
  if (state === "saving") {
    return <span className="inline-save-pill is-saving">Saving…</span>;
  }
  if (state === "saved") {
    return (
      <span className="inline-save-pill is-saved">
        <PortalIcon name="check" size={11} />
        <span>Saved</span>
      </span>
    );
  }
  if (fallbackPending) {
    return <span className="badge is-warn">Pending</span>;
  }
  return null;
}

/* Unified Workspace view merging Machines & Profiles with Policies, Pending Approvals, Cascade Rules, and Audit. */
export function WorkspaceView({
  mode,
  account,
  status,
  nodes,
  profiles,
  profileDomains,
  clients,
  policies,
  cascadeRules,
  approvals,
  proposals,
  settingProposals,
  blockedOrigins,
  audit,
  busy,
  selectedProfileKey,
  onSelectProfileKey,
  activeTab,
  onSelectTab,
  unresolvedPendingCount,
  nowTick,
  highlightId,
  optimisticSiteModes,
  rowSaveStates,
  resolvedProposals,
  resolvedSettings,
  resolvedBlocked,
  decidingApprovals,
  optimisticProfileControls,
  optimisticKeepAwake,
  onClearResolved,
  onSelectSiteMode,
  onDecideProposalTier,
  onDecideSettingProposal,
  onDecideBlockedOrigin,
  onDecideApproval,
  onToggleProfileControl,
  onToggleNodeKeepAwake,
  onOpenAddSite,
  onOpenAddRule,
  onRevokeCascadeRule,
  onCreateLocalProfile,
  onOpenConnectClient,
  onOpenAccount,
  onCopyCommand,
}: WorkspaceViewProps) {
  const [newProfileName, setNewProfileName] = useState("");
  const [cmdVariant, setCmdVariant] = useState<"pair" | "npx">("pair");
  const [levelFilter, setLevelFilter] = useState<CascadeLevel | "all">("all");
  const [auditFilter, setAuditFilter] = useState<"all" | "allowed" | "pending" | "blocked">("all");
  const [previewModes, setPreviewModes] = useState<Record<string, "allow" | "approve" | "deny">>(
    () => Object.fromEntries(SAMPLE_PREVIEW_SITES.map((item) => [item.origin, item.defaultMode]))
  );

  useEffect(() => {
    if (!highlightId) return;
    const raf = window.requestAnimationFrame(() => {
      const escaped =
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(highlightId)
          : highlightId.replace(/"/g, '\\"');
      const el = document.querySelector(`[data-focus-id="${escaped}"]`);
      if (el instanceof HTMLElement) {
        el.scrollIntoView({ behavior: "smooth", block: "center" });
        if (!el.hasAttribute("tabindex") && el.tabIndex < 0) {
          el.tabIndex = -1;
        }
        el.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [highlightId, activeTab, selectedProfileKey]);

  const resolvedProposalIds = useMemo(
    () => new Set(Object.keys(resolvedProposals)),
    [resolvedProposals]
  );
  const resolvedSettingIds = useMemo(
    () => new Set(Object.keys(resolvedSettings)),
    [resolvedSettings]
  );
  const resolvedBlockedKeys = useMemo(
    () => new Set(Object.keys(resolvedBlocked)),
    [resolvedBlocked]
  );

  const nodeNameById = useMemo(
    () => new Map(nodes.map((n) => [n.id, n.name])),
    [nodes]
  );
  const profileNameByKey = useMemo(
    () => new Map(profiles.map((p) => [makeProfileKey(p.nodeId, p.id), p.name])),
    [profiles]
  );
  const clientNameById = useMemo(
    () => new Map(clients.map((c) => [c.id, c.name])),
    [clients]
  );

  const activeProfile = useMemo(() => {
    if (profiles.length === 0) return null;
    return (
      profiles.find((p) => makeProfileKey(p.nodeId, p.id) === selectedProfileKey) ??
      profiles[0]
    );
  }, [profiles, selectedProfileKey]);

  const activeProfileKey = activeProfile
    ? makeProfileKey(activeProfile.nodeId, activeProfile.id)
    : "";

  const activeNodeName = activeProfile?.nodeId
    ? (nodeNameById.get(activeProfile.nodeId) ?? null)
    : null;

  /* Group profiles cleanly under their owning Node card so machine-level and profile-level controls stay legible. */
  const nodeGroups = useMemo(() => {
    const groups: Array<{ node: PortalNode | null; nodeId: string; profiles: PortalProfile[] }> = [];
    const matchedProfileKeys = new Set<string>();

    for (const node of nodes) {
      const nodeProfiles = profiles.filter((p) => (p.nodeId ?? "local-node") === node.id);
      for (const p of nodeProfiles) {
        matchedProfileKeys.add(makeProfileKey(p.nodeId, p.id));
      }
      groups.push({ node, nodeId: node.id, profiles: nodeProfiles });
    }

    const orphanProfiles = profiles.filter(
      (p) => !matchedProfileKeys.has(makeProfileKey(p.nodeId, p.id))
    );
    if (orphanProfiles.length > 0) {
      groups.push({ node: null, nodeId: "unassigned", profiles: orphanProfiles });
    }

    return groups;
  }, [nodes, profiles]);

  const siteRows = useMemo(() => {
    if (!activeProfile) return [];
    return buildProfileSiteRows(activeProfile, profileDomains, policies, optimisticSiteModes);
  }, [activeProfile, profileDomains, policies, optimisticSiteModes]);

  /* Build unified Pending lists combining live unexpired items with deferred-removal resolved rows. */
  const pendingApprovals = useMemo(
    () => {
      void nowTick;
      return approvals.filter((a) => a.status === "pending" && isNotExpired(a.expiresAt));
    },
    [approvals, nowTick]
  );

  const visibleProposals = useMemo(() => {
    void nowTick;
    const map = new Map<string, PortalPolicyProposal>();
    for (const pr of proposals) {
      if (pr.status === "pending" && isNotExpired(pr.expiresAt)) {
        map.set(pr.id, pr);
      }
    }
    for (const [id, entry] of Object.entries(resolvedProposals)) {
      if (!map.has(id)) {
        map.set(id, entry.item);
      }
    }
    return [...map.values()];
  }, [proposals, resolvedProposals, nowTick]);

  const visibleSettingProposals = useMemo(() => {
    void nowTick;
    const map = new Map<string, PortalSettingProposal>();
    for (const sp of settingProposals) {
      if (sp.status === "pending" && isNotExpired(sp.expiresAt)) {
        map.set(sp.id, sp);
      }
    }
    for (const [id, entry] of Object.entries(resolvedSettings)) {
      if (!map.has(id)) {
        map.set(id, entry.item);
      }
    }
    return [...map.values()];
  }, [settingProposals, resolvedSettings, nowTick]);

  const visibleBlockedOrigins = useMemo(() => {
    const map = new Map<string, PortalBlockedOrigin>();
    for (const item of blockedOrigins) {
      const key = makeBlockedKey(item);
      if (resolvedBlocked[key] || !isBlockedAlreadyCovered(item, policies)) {
        map.set(key, item);
      }
    }
    for (const [key, entry] of Object.entries(resolvedBlocked)) {
      if (!map.has(key)) {
        map.set(key, entry.item);
      }
    }
    return [...map.values()];
  }, [blockedOrigins, policies, resolvedBlocked]);

  const totalResolvedCount =
    Object.keys(resolvedProposals).length +
    Object.keys(resolvedSettings).length +
    Object.keys(resolvedBlocked).length;

  const totalPendingVisible =
    pendingApprovals.length +
    visibleProposals.length +
    visibleSettingProposals.length +
    visibleBlockedOrigins.length;

  const filteredRules = useMemo(() => {
    if (levelFilter === "all") return cascadeRules;
    return cascadeRules.filter((rule) => rule.scopeLevel === levelFilter);
  }, [cascadeRules, levelFilter]);

  const filteredAudit = useMemo(() => {
    return audit.filter((row) => {
      if (auditFilter === "all") return true;
      const d = row.decision.toLowerCase();
      if (auditFilter === "allowed") return d === "allow" || d === "allowed" || d === "approved";
      if (auditFilter === "pending") return d === "pending" || d === "ask";
      return d === "deny" || d === "denied" || d === "block" || d === "blocked";
    });
  }, [audit, auditFilter]);

  const formatOwnership = (nodeId: string | null | undefined, profileId: string | null) => {
    const parts: string[] = [];
    const nodeName = nodeId ? nodeNameById.get(nodeId) : null;
    if (nodeName) parts.push(nodeName);
    if (profileId) {
      const exact = profileNameByKey.get(makeProfileKey(nodeId, profileId));
      const fallback = profiles.find((p) => p.id === profileId)?.name ?? profileId;
      parts.push(exact ?? fallback);
    }
    return parts.join(" › ");
  };

  const formatClientName = (clientId: string) => clientNameById.get(clientId) ?? clientId;

  /* Goal-gradient setup progress for unpaired empty state. */
  const step1Done = true;
  const step2Done = mode === "local" ? profiles.length > 0 : nodes.length > 0;
  const step3Done = policies.some((p) => !p.revokedAt) || profileDomains.length > 0;
  const step4Done = clients.some((c) => !c.revokedAt);
  const completedSteps = [step1Done, step2Done, step3Done, step4Done].filter(Boolean).length;
  const activeLaunchCmd = cmdVariant === "pair" ? LAUNCH_COMMAND : QUICK_START_COMMAND;

  const handleCreateProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onCreateLocalProfile || !newProfileName.trim()) return;
    await onCreateLocalProfile(newProfileName.trim());
    setNewProfileName("");
  };

  if (profiles.length === 0) {
    return (
      <div className="page-stack">
        <div className="page-head">
          <div>
            <h1 className="page-title">Workspace</h1>
            <p className="page-sub">
              Pair a machine to manage browser profiles, site permissions, and live approvals.
            </p>
          </div>
        </div>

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
                  {mode === "cloud" ? "Bridge your local browser" : "Create your first local profile"}
                </h2>
                <p className="card-sub">
                  {mode === "cloud"
                    ? "Run the CLI on your machine to sync browser profiles while cookies stay on 127.0.0.1."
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
                    onClick={() => onCopyCommand(activeLaunchCmd, "launch command")}
                  >
                    <PortalIcon name="copy" size={14} />
                    <span>Copy launch command</span>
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
                      ? onCopyCommand(activeLaunchCmd, "launch command")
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

        <section className="panel-card preview-sandbox-card" aria-label="Try site controls">
          <div className="card-head-inline">
            <div className="preview-head-copy">
              <div className="site-origin-line">
                <h2 className="card-title">Try site controls</h2>
                <span className="badge is-muted">Preview</span>
              </div>
              <p className="card-sub">
                Explore sample permissions before pairing your machine.
              </p>
            </div>
            <button
              type="button"
              className="btn-secondary btn-sm preview-cta-btn"
              onClick={() => onCopyCommand(activeLaunchCmd, "launch command")}
            >
              <PortalIcon name="copy" size={13} />
              <span>Copy launch command</span>
            </button>
          </div>

          <p className="permission-legend">
            Auto acts freely · Ask confirms writes · Deny blocks site
          </p>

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
                      <strong className="mono">{item.host}</strong>
                    </div>
                  </div>

                  <SegmentedControl
                    className="tier-control"
                    ariaLabel={`Preview permission for ${item.host}`}
                    role="radiogroup"
                    display="text-only"
                    size="sm"
                    equalWidth
                    value={modeVal}
                    onChange={(nextMode) =>
                      setPreviewModes((prev) => ({ ...prev, [item.origin]: nextMode }))
                    }
                    options={TIER_OPTIONS}
                  />
                </div>
              );
            })}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="page-stack">
      <OperatorPassCard
        mode={mode}
        account={account}
        status={status}
        nodes={nodes}
        profileCount={profiles.length}
        compact
        onEditAccount={onOpenAccount}
      />

      {/* Machines & Profiles grouped inside their owning Node card */}
      <section className="workspace-section" aria-label="Machines and profiles">
        <div className="section-head-row">
          <div>
            <h1 className="section-heading">Machines &amp; Profiles</h1>
            <p className="card-sub">
              Pick a browser profile to manage its site access and local controls.
            </p>
          </div>
          {mode === "local" && onCreateLocalProfile && (
            <form className="inline-form local-profile-inline" onSubmit={handleCreateProfile}>
              <input
                className="text-input text-input-sm"
                placeholder="New local profile..."
                value={newProfileName}
                onChange={(e) => setNewProfileName(e.target.value)}
              />
              <button type="submit" className="btn-secondary btn-sm" disabled={busy}>
                <PortalIcon name="plus" size={14} />
                <span>Add</span>
              </button>
            </form>
          )}
        </div>

        <div className="node-card-stack">
          {nodeGroups.map(({ node, nodeId, profiles: nodeProfiles }) => {
            const isOnline = node?.status === "online";
            const isPaused = node?.status === "paused" || status.paused;
            const nodeFocusId = node ? `node:${node.id}` : "";
            const keepAwakeValue = node
              ? (optimisticKeepAwake[node.id] ?? node.keepAwake === true)
              : false;
            const keepAwakeState = node ? rowSaveStates[`keepAwake:${node.id}`] : undefined;
            const statusText = isPaused
              ? "Paused"
              : isOnline
                ? "Online"
                : node?.lastSeenAt
                  ? `Offline · ${formatRelativeTime(node.lastSeenAt)}`
                  : "Offline";

            return (
              <article
                key={nodeId}
                data-focus-id={nodeFocusId || undefined}
                className={
                  highlightId && highlightId === nodeFocusId
                    ? "panel-card node-card is-search-highlight"
                    : "panel-card node-card"
                }
              >
                <div className="node-card-head">
                  <div className="node-identity">
                    <span
                      className={
                        isOnline && !isPaused
                          ? "node-status-dot is-online"
                          : isPaused
                            ? "node-status-dot is-warn"
                            : "node-status-dot"
                      }
                      aria-hidden="true"
                    />
                    <strong className="node-name">{node ? node.name : "Synced Profiles"}</strong>
                    <span
                      className={
                        isOnline && !isPaused
                          ? "badge is-good"
                          : isPaused
                            ? "badge is-warn"
                            : "badge is-muted"
                      }
                    >
                      {statusText}
                    </span>
                  </div>

                  {node && (
                    <div className="node-control-wrap">
                      {renderInlineStatus(keepAwakeState)}
                      <button
                        type="button"
                        role="switch"
                        aria-checked={keepAwakeValue}
                        className={keepAwakeValue ? "control-switch is-on" : "control-switch"}
                        title="Prevents idle sleep while active and releases when paused"
                        onClick={() => onToggleNodeKeepAwake(node, !keepAwakeValue)}
                      >
                        <span className="control-switch-label">Keep awake</span>
                        <span className="control-switch-track" aria-hidden="true">
                          <span className="control-switch-thumb" />
                        </span>
                      </button>
                    </div>
                  )}
                </div>

                {nodeProfiles.length === 0 ? (
                  <p className="empty-inline">No browser profiles synced on this machine yet.</p>
                ) : (
                  <div className="node-profile-list" role="radiogroup" aria-label="Browser profiles">
                    {nodeProfiles.map((profile) => {
                      const pKey = makeProfileKey(profile.nodeId, profile.id);
                      const selected = activeProfileKey === pKey;
                      const focusId = `profile:${pKey}`;
                      const siteCount = buildProfileSiteRows(
                        profile,
                        profileDomains,
                        policies,
                        optimisticSiteModes
                      ).length;
                      const pendingForProfile = countProfilePending(
                        profile,
                        proposals,
                        settingProposals,
                        approvals,
                        blockedOrigins,
                        policies,
                        resolvedProposalIds,
                        resolvedSettingIds,
                        resolvedBlockedKeys
                      );
                      const controlOverrides = optimisticProfileControls[pKey];
                      const autoLaunchVal =
                        controlOverrides?.autoLaunch ?? profile.autoLaunch === true;
                      const stagingVal =
                        controlOverrides?.stagingEnabled ?? profile.stagingEnabled === true;
                      const autoLaunchState = rowSaveStates[`profile:${pKey}:autoLaunch`];
                      const stagingState = rowSaveStates[`profile:${pKey}:stagingEnabled`];

                      return (
                        <div
                          key={pKey}
                          data-focus-id={focusId}
                          className={[
                            "node-profile-item",
                            selected ? "is-selected" : "",
                            highlightId === focusId ? "is-search-highlight" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                        >
                          <button
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            className="node-profile-select-btn"
                            onClick={() => onSelectProfileKey(pKey)}
                          >
                            <span className="node-profile-check" aria-hidden="true">
                              {selected && <PortalIcon name="check" size={13} />}
                            </span>
                            <span className="node-profile-name">
                              <span>{profile.name}</span>
                              {profile.isProtected && (
                                <PortalIcon name="lock" size={12} className="muted-icon" />
                              )}
                            </span>
                            <span className="node-profile-counts tabular-nums">
                              <span>
                                {siteCount} {siteCount === 1 ? "site" : "sites"}
                              </span>
                              {pendingForProfile > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="node-profile-pending">
                                    {pendingForProfile} pending
                                  </span>
                                </>
                              )}
                            </span>
                          </button>

                          {selected && (
                            <div className="profile-quick-controls" aria-label="Profile controls">
                              <div className="quick-control-item">
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={autoLaunchVal}
                                  className={autoLaunchVal ? "control-switch is-on" : "control-switch"}
                                  title="Launch Chrome automatically when an authorized client navigates this profile"
                                  onClick={() =>
                                    onToggleProfileControl(profile, "autoLaunch", !autoLaunchVal)
                                  }
                                >
                                  <span className="control-switch-label">Auto-launch</span>
                                  <span className="control-switch-track" aria-hidden="true">
                                    <span className="control-switch-thumb" />
                                  </span>
                                </button>
                                {renderInlineStatus(autoLaunchState)}
                              </div>

                              <div className="quick-control-item">
                                <button
                                  type="button"
                                  role="switch"
                                  aria-checked={stagingVal}
                                  className={stagingVal ? "control-switch is-on" : "control-switch"}
                                  title="Allow sandboxed file uploads and downloads for this profile"
                                  onClick={() =>
                                    onToggleProfileControl(profile, "stagingEnabled", !stagingVal)
                                  }
                                >
                                  <span className="control-switch-label">File staging</span>
                                  <span className="control-switch-track" aria-hidden="true">
                                    <span className="control-switch-thumb" />
                                  </span>
                                </button>
                                {renderInlineStatus(stagingState)}
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </article>
            );
          })}
        </div>
      </section>

      {/* Policies & Approvals directly below on the same page */}
      <section className="panel-card workspace-policies-card" aria-label="Policies and approvals">
        <div className="policies-toolbar">
          <div className="policies-title-block">
            <h2 className="card-title">Policies &amp; Approvals</h2>
            {activeProfile && (
              <p className="card-sub">
                {activeTab === "pending"
                  ? "Review waiting requests across your workspace."
                  : `${activeNodeName ? `${activeNodeName} › ` : ""}${activeProfile.name} · ${siteRows.length} ${siteRows.length === 1 ? "site" : "sites"}`}
              </p>
            )}
          </div>

          <div className="policies-toolbar-actions">
            <SegmentedControl
              className="workspace-tab-seg"
              ariaLabel="Filter policies and approvals"
              role="tablist"
              display="text-only"
              size="sm"
              equalWidth
              value={activeTab}
              onChange={onSelectTab}
              options={[
                {
                  value: "pending",
                  label: "Pending",
                  count: unresolvedPendingCount,
                  tone: "approve",
                },
                {
                  value: "reviewed",
                  label: "Reviewed",
                  tone: "accent",
                },
              ]}
            />

            {activeProfile && (
              <button
                type="button"
                className="btn-primary btn-sm"
                onClick={() => onOpenAddSite(activeProfileKey)}
              >
                <PortalIcon name="plus" size={14} />
                <span>Add site</span>
              </button>
            )}
          </div>
        </div>

        <p className="permission-legend">
          Auto acts freely · Ask confirms writes · Deny blocks site
        </p>

        {activeTab === "pending" ? (
          <div className="pending-queue-wrap">
            {totalResolvedCount > 0 && (
              <div className="resolved-bar">
                <span className="card-sub">
                  {totalResolvedCount} resolved {totalResolvedCount === 1 ? "item" : "items"} kept here while you review.
                </span>
                <button
                  type="button"
                  className="btn-ghost btn-sm"
                  onClick={onClearResolved}
                >
                  Clear resolved ({totalResolvedCount})
                </button>
              </div>
            )}

            {totalPendingVisible === 0 ? (
              <div className="all-clear-row">
                <PortalIcon name="check" size={16} className="good-icon" />
                <span>All clear. No pending requests are waiting.</span>
                <button
                  type="button"
                  className="btn-ghost btn-sm all-clear-cta"
                  onClick={() => onSelectTab("reviewed")}
                >
                  View reviewed sites
                </button>
              </div>
            ) : (
              <div className="pending-list" role="list">
                {/* 1. Live Write Approvals (final once executed, no Undo) */}
                {pendingApprovals.map((item) => {
                  const focusId = `approval:${item.id}`;
                  const owner = formatOwnership(item.nodeId, item.profileId);
                  const expiry = formatExpiry(item.expiresAt);
                  const isWorking = Boolean(decidingApprovals[item.id]);

                  return (
                    <div
                      key={item.id}
                      data-focus-id={focusId}
                      role="listitem"
                      className={
                        highlightId === focusId
                          ? "pending-row is-search-highlight"
                          : "pending-row"
                      }
                    >
                      <div className="pending-row-info">
                        <div className="site-origin-line">
                          <strong className="mono">{formatHost(item.origin)}</strong>
                          <span className="badge is-warn">{item.actionType}</span>
                          {expiry && <span className="muted-tag">{expiry}</span>}
                        </div>
                        {owner && <span className="pending-crumb">{owner}</span>}
                        <p className="pending-reason">
                          {formatClientName(item.clientId)}: {item.targetSummary}
                        </p>
                      </div>

                      <div className="pending-row-actions">
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          disabled={isWorking}
                          onClick={() => void onDecideApproval(item.id, "denied")}
                        >
                          Deny
                        </button>
                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          disabled={isWorking}
                          onClick={() => void onDecideApproval(item.id, "approved")}
                        >
                          Approve once
                        </button>
                      </div>
                    </div>
                  );
                })}

                {/* 2. Site Policy Proposals (Pending default collapses cleanly to Auto | Ask | Deny once decided) */}
                {visibleProposals.map((item) => {
                  const focusId = `proposal:${item.id}`;
                  const resolved = resolvedProposals[item.id];
                  const owner = formatOwnership(item.nodeId, item.profileId);
                  const expiry = !resolved ? formatExpiry(item.expiresAt) : "";

                  return (
                    <div
                      key={item.id}
                      data-focus-id={focusId}
                      role="listitem"
                      className={[
                        "pending-row",
                        resolved ? "is-resolved" : "",
                        highlightId === focusId ? "is-search-highlight" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <div className="pending-row-info">
                        <div className="site-origin-line">
                          <strong className="mono">{formatHost(item.origin)}</strong>
                          {renderInlineStatus(resolved?.state)}
                          <span className="badge is-muted">
                            Requested: {formatTierLabel(item.requestedTier)}
                          </span>
                          {item.actionCategory && (
                            <span className="badge is-warn">Action: {item.actionCategory}</span>
                          )}
                          {expiry && <span className="muted-tag">{expiry}</span>}
                        </div>
                        {owner && <span className="pending-crumb">{owner}</span>}
                        <p className="pending-reason">
                          {formatClientName(item.clientId)}
                          {item.reason ? `: ${item.reason}` : ""}
                        </p>
                      </div>

                      {resolved ? (
                        <SegmentedControl
                          className="tier-control"
                          ariaLabel={`Choose permission for ${formatHost(item.origin)}`}
                          role="radiogroup"
                          display="text-only"
                          size="sm"
                          equalWidth
                          disabled={item.actionCategory != null}
                          title={
                            item.actionCategory != null
                              ? `Scoped to ${item.actionCategory}. Edit category rules under Advanced rules.`
                              : undefined
                          }
                          value={resolved.mode}
                          onChange={(nextMode) => onDecideProposalTier(item, nextMode)}
                          options={TIER_OPTIONS}
                        />
                      ) : (
                        <SegmentedControl
                          className="tier-control is-pending-tier"
                          ariaLabel={`Choose permission for ${formatHost(item.origin)}`}
                          role="radiogroup"
                          display="text-only"
                          size="sm"
                          equalWidth
                          value="pending"
                          onChange={(nextMode) => {
                            if (nextMode !== "pending") {
                              onDecideProposalTier(item, nextMode);
                            }
                          }}
                          options={PENDING_TIER_OPTIONS}
                        />
                      )}
                    </div>
                  );
                })}

                {/* 3. Setting Proposals (Allow | Pending | Decline collapses cleanly to Allow | Decline once decided) */}
                {visibleSettingProposals.map((item) => {
                  const focusId = `setting:${item.id}`;
                  const resolved = resolvedSettings[item.id];
                  const owner = formatOwnership(item.nodeId, item.profileId);
                  const settingLabel = formatSettingLabel(item.setting);
                  const expiry = !resolved ? formatExpiry(item.expiresAt) : "";

                  return (
                    <div
                      key={item.id}
                      data-focus-id={focusId}
                      role="listitem"
                      className={[
                        "pending-row",
                        resolved ? "is-resolved" : "",
                        highlightId === focusId ? "is-search-highlight" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <div className="pending-row-info">
                        <div className="site-origin-line">
                          <strong>{settingLabel}</strong>
                          {renderInlineStatus(resolved?.state)}
                          <span className="badge is-muted">
                            Turn {item.requestedValue ? "On" : "Off"}
                          </span>
                          {expiry && <span className="muted-tag">{expiry}</span>}
                        </div>
                        {owner && <span className="pending-crumb">{owner}</span>}
                        <p className="pending-reason">
                          {formatClientName(item.clientId)}
                          {item.reason ? `: ${item.reason}` : ""}
                        </p>
                      </div>

                      {resolved ? (
                        <SegmentedControl
                          className="decision-control"
                          ariaLabel={`Allow or decline ${settingLabel}`}
                          role="radiogroup"
                          display="text-only"
                          size="sm"
                          equalWidth
                          value={resolved.decision}
                          onChange={(decision) => onDecideSettingProposal(item, decision)}
                          options={SETTING_DECISION_OPTIONS}
                        />
                      ) : (
                        <SegmentedControl
                          className="decision-control is-pending-decision"
                          ariaLabel={`Allow or decline ${settingLabel}`}
                          role="radiogroup"
                          display="text-only"
                          size="sm"
                          equalWidth
                          value="pending"
                          onChange={(decision) => {
                            if (decision !== "pending") {
                              onDecideSettingProposal(item, decision);
                            }
                          }}
                          options={PENDING_SETTING_OPTIONS}
                        />
                      )}
                    </div>
                  );
                })}

                {/* 4. Blocked Origin Suggestions (Pending default collapses cleanly to Auto | Ask | Deny once decided) */}
                {visibleBlockedOrigins.map((item) => {
                  const key = makeBlockedKey(item);
                  const focusId = `blocked:${key}`;
                  const resolved = resolvedBlocked[key];
                  const owner = formatOwnership(item.nodeId, item.profileId);

                  return (
                    <div
                      key={key}
                      data-focus-id={focusId}
                      role="listitem"
                      className={[
                        "pending-row",
                        resolved ? "is-resolved" : "",
                        highlightId === focusId ? "is-search-highlight" : "",
                      ]
                        .filter(Boolean)
                        .join(" ")}
                    >
                      <div className="pending-row-info">
                        <div className="site-origin-line">
                          <strong className="mono">{formatHost(item.origin)}</strong>
                          {renderInlineStatus(resolved?.state)}
                          <span className="badge is-muted">Blocked {item.count}×</span>
                        </div>
                        {owner && <span className="pending-crumb">{owner}</span>}
                        <p className="pending-reason">
                          {formatClientName(item.clientId)} tried to open this blocked site.
                        </p>
                      </div>

                      {resolved ? (
                        <SegmentedControl
                          className="tier-control"
                          ariaLabel={`Set permission for ${formatHost(item.origin)}`}
                          role="radiogroup"
                          display="text-only"
                          size="sm"
                          equalWidth
                          value={resolved.mode}
                          onChange={(nextMode) => onDecideBlockedOrigin(item, nextMode)}
                          options={TIER_OPTIONS}
                        />
                      ) : (
                        <SegmentedControl
                          className="tier-control is-pending-tier"
                          ariaLabel={`Set permission for ${formatHost(item.origin)}`}
                          role="radiogroup"
                          display="text-only"
                          size="sm"
                          equalWidth
                          value="pending"
                          onChange={(nextMode) => {
                            if (nextMode !== "pending") {
                              onDecideBlockedOrigin(item, nextMode);
                            }
                          }}
                          options={PENDING_TIER_OPTIONS}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="reviewed-wrap">
            {siteRows.length === 0 ? (
              <div className="empty-well">
                <p className="card-sub">
                  No domains synced for this profile yet. Open sites in your browser or add one manually.
                </p>
                {activeProfile && (
                  <button
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => onOpenAddSite(activeProfileKey)}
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
                  const saveState = rowSaveStates[`site:${row.key}`];

                  return (
                    <div
                      key={row.key}
                      data-focus-id={row.focusId}
                      className={
                        highlightId === row.focusId
                          ? "site-row is-search-highlight"
                          : "site-row"
                      }
                      role="listitem"
                    >
                      <div className="site-identity">
                        <span className="icon-bay" aria-hidden="true">
                          {hostGlyph(row.origin)}
                        </span>
                        <div className="site-meta">
                          <div className="site-origin-line">
                            <strong className="mono">{formatHost(row.origin)}</strong>
                            <span className={`badge is-${authBadge.tone}`}>{authBadge.label}</span>
                            {renderInlineStatus(saveState)}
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
                        value={row.interactMode}
                        onChange={(nextMode) =>
                          onSelectSiteMode({
                            profileId: row.profileId,
                            origin: row.origin,
                            interactMode: nextMode,
                            nodeId: row.nodeId,
                            clientId: row.clientId,
                            existingPolicyId: row.policyId,
                          })
                        }
                        options={TIER_OPTIONS}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Collapsed advanced disclosures below Reviewed */}
      {activeTab === "reviewed" && (
        <div className="workspace-disclosures">
          <details className="panel-card disclosure-card">
            <summary className="disclosure-summary">
              <div>
                <strong>Advanced rules (5-level cascade)</strong>
                <span className="card-sub">
                  {BUILTIN_CASCADE_GUARDRAILS.length + cascadeRules.length} active deny-wins rules
                </span>
              </div>
              <PortalIcon name="chevronDown" size={16} className="disclosure-caret" />
            </summary>

            <div className="disclosure-body">
              <div className="card-head-inline">
                <p className="card-sub">
                  Locked rules at higher levels cannot be weakened below.
                </p>
                <button type="button" className="btn-secondary btn-sm" onClick={onOpenAddRule}>
                  <PortalIcon name="plus" size={14} />
                  <span>Add rule</span>
                </button>
              </div>

              <SegmentedControl
                ariaLabel="Filter by cascade level"
                role="tablist"
                display="icon-text"
                size="sm"
                equalWidth
                mobileCollapse
                value={levelFilter}
                onChange={setLevelFilter}
                options={[
                  {
                    value: "all" as const,
                    label: "All",
                    icon: "layers",
                    count: BUILTIN_CASCADE_GUARDRAILS.length + cascadeRules.length,
                    title: "All levels",
                    ariaLabel: "All cascade levels",
                    tone: "accent",
                  },
                  ...CASCADE_STEPS.map((step): SegmentedOption<CascadeLevel | "all"> => {
                    const customCount = cascadeRules.filter((r) => r.scopeLevel === step.level).length;
                    const count =
                      step.level === "global_org"
                        ? customCount + BUILTIN_CASCADE_GUARDRAILS.length
                        : customCount;
                    return {
                      value: step.level,
                      label: step.label,
                      icon: step.icon,
                      count,
                      title: `${step.num}. ${step.label}`,
                      ariaLabel: `${step.label} level rules (${count})`,
                      tone: "accent",
                    };
                  }),
                ]}
              />

              <div className="rule-table">
                {(levelFilter === "all" || levelFilter === "global_org") &&
                  BUILTIN_CASCADE_GUARDRAILS.map((guard) => (
                    <div key={guard.id} className="rule-row is-builtin">
                      <div className="rule-col-level">
                        <span className="badge is-muted">Global</span>
                      </div>
                      <div className="rule-col-target">
                        <strong className="mono">{guard.actionCategory}</strong>
                        <span className="card-sub">
                          {guard.origin}, {guard.note}
                        </span>
                      </div>
                      <div className="rule-col-tier">
                        <span className="badge is-danger">Block</span>
                        <span className="lock-tag" title="Built-in immutable guardrail">
                          <PortalIcon name="lock" size={12} />
                          <span>Locked</span>
                        </span>
                      </div>
                    </div>
                  ))}

                {filteredRules.map((rule) => (
                  <div key={rule.id} className="rule-row">
                    <div className="rule-col-level">
                      <span className="badge is-muted">{LEVEL_LABELS[rule.scopeLevel]}</span>
                    </div>
                    <div className="rule-col-target">
                      <strong className="mono">
                        {rule.origin || rule.actionCategory || rule.profileId || rule.nodeId || "All traffic"}
                      </strong>
                      <span className="card-sub">
                        {rule.actionCategory && rule.origin ? `${rule.actionCategory}, ` : ""}
                        {rule.note || "Custom cascade rule"}
                      </span>
                    </div>
                    <div className="rule-col-tier">
                      <span
                        className={
                          rule.tier === "auto"
                            ? "badge is-good"
                            : rule.tier === "block"
                              ? "badge is-danger"
                              : "badge is-warn"
                        }
                      >
                        {rule.tier === "auto" ? "Auto" : rule.tier === "block" ? "Block" : "Ask"}
                      </span>
                      {rule.locked && (
                        <span className="lock-tag">
                          <PortalIcon name="lock" size={12} />
                          <span>Locked</span>
                        </span>
                      )}
                      <button
                        type="button"
                        className="btn-ghost btn-sm"
                        disabled={busy}
                        onClick={() => void onRevokeCascadeRule(rule.id)}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                ))}

                {filteredRules.length === 0 && levelFilter !== "all" && levelFilter !== "global_org" && (
                  <div className="empty-well">
                    <p className="card-sub">
                      No {LEVEL_LABELS[levelFilter].toLowerCase()}-level rules yet.
                    </p>
                    <button type="button" className="btn-secondary btn-sm" onClick={onOpenAddRule}>
                      <PortalIcon name="plus" size={13} />
                      <span>Add {LEVEL_LABELS[levelFilter].toLowerCase()} rule</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </details>

          <details className="panel-card disclosure-card">
            <summary className="disclosure-summary">
              <div>
                <strong>Recent activity</strong>
                <span className="card-sub">
                  {audit.length} recent metadata {audit.length === 1 ? "event" : "events"}
                </span>
              </div>
              <PortalIcon name="chevronDown" size={16} className="disclosure-caret" />
            </summary>

            <div className="disclosure-body">
              <SegmentedControl
                className="is-audit-seg"
                ariaLabel="Filter audit events"
                role="tablist"
                display="icon-text"
                size="sm"
                equalWidth
                mobileCollapse
                value={auditFilter}
                onChange={setAuditFilter}
                options={AUDIT_FILTERS.map((tab) => ({
                  value: tab.id,
                  label: tab.label,
                  icon: tab.icon,
                  title: tab.label,
                  ariaLabel: `Show ${tab.label.toLowerCase()} audit events`,
                  tone:
                    tab.id === "allowed"
                      ? "allow"
                      : tab.id === "pending"
                        ? "approve"
                        : tab.id === "blocked"
                          ? "deny"
                          : "accent",
                }))}
              />

              {filteredAudit.length === 0 ? (
                <p className="empty-inline">No audit events match this filter yet.</p>
              ) : (
                <div className="audit-list">
                  {filteredAudit.slice(0, 30).map((row) => (
                    <div key={row.id} className="audit-row">
                      <span className="audit-time mono">{formatTime(row.ts)}</span>
                      <span className="audit-action mono">{row.action}</span>
                      <span className="audit-origin mono-truncate">{row.origin || "local"}</span>
                      <span
                        className={
                          row.decision.includes("deny") || row.decision.includes("block")
                            ? "badge is-danger"
                            : row.decision.includes("pending") || row.decision.includes("ask")
                              ? "badge is-warn"
                              : "badge is-good"
                        }
                      >
                        {row.decision}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </details>
        </div>
      )}
    </div>
  );
}
