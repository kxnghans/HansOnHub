import { useEffect, useMemo, useState } from "react";
import {
  BUILTIN_CASCADE_GUARDRAILS,
  LAUNCH_COMMAND,
  QUICK_START_COMMAND,
  SAMPLE_PREVIEW_SITES,
} from "../data/catalog";
import type {
  CascadeLevel,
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
  formatActionCategoryLabel,
  formatExpiry,
  formatHost,
  formatRelativeTime,
  formatSettingLabel,
  formatTierLabel,
  isBlockedAlreadyCovered,
  isNotExpired,
  makeBlockedKey,
  makeProfileKey,
  resolveOwningProfileKey,
  type ResolvedBlockedEntry,
  type ResolvedProposalEntry,
  type ResolvedSettingEntry,
} from "../utils/workspace";
import { PortalIcon, type IconName } from "../components/Icons";
import { OperatorPassCard } from "../components/OperatorPassCard";
import { ProfilePolicies } from "../components/ProfilePolicies";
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
  { level: "node", num: "2", label: "Machine", icon: "laptop" },
  { level: "profile", num: "3", label: "Profile", icon: "user" },
  { level: "origin", num: "4", label: "Site", icon: "globe" },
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
  node: "Machine",
  profile: "Profile",
  origin: "Site",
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

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function renderInlineStatus(state: "saving" | "saved" | undefined) {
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
  return null;
}

/* Unified Workspace nesting Policies & Approvals inside the selected browser profile. */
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
  const [expandedSwitchProposalId, setExpandedSwitchProposalId] = useState<string | null>(null);
  const [previewModes, setPreviewModes] = useState<Record<string, "allow" | "approve" | "deny">>(
    () => Object.fromEntries(SAMPLE_PREVIEW_SITES.map((item) => [item.origin, item.defaultMode]))
  );

  // Scroll and move focus cleanly to jumped search destinations.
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
        if (!el.hasAttribute("tabindex")) {
          el.setAttribute("tabindex", "-1");
        }
        el.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [highlightId, activeTab, selectedProfileKey]);

  const clientNameById = useMemo(
    () => new Map(clients.map((c) => [c.id, c.name])),
    [clients]
  );
  const nodeIdSet = useMemo(() => new Set(nodes.map((n) => n.id)), [nodes]);

  const formatClientName = (clientId: string) => clientNameById.get(clientId) ?? clientId;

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

  /* Group profiles cleanly under their owning Machine card. */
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

  /* Partition all pending requests by exact ownership so every request has one unmistakable home. */
  const ownershipBuckets = useMemo(() => {
    void nowTick;
    const approvalsByProfile = new Map<string, PortalApproval[]>();
    const proposalsByProfile = new Map<string, PortalPolicyProposal[]>();
    const blockedByProfile = new Map<string, PortalBlockedOrigin[]>();
    const profileSwitchProposals = new Map<string, PortalSettingProposal>();
    const machineSettingProposals = new Map<string, PortalSettingProposal[]>();

    const otherApprovals: PortalApproval[] = [];
    const otherProposals: PortalPolicyProposal[] = [];
    const otherSettings: PortalSettingProposal[] = [];
    const otherBlocked: PortalBlockedOrigin[] = [];

    const pushMap = <T,>(map: Map<string, T[]>, key: string, item: T) => {
      const arr = map.get(key);
      if (arr) arr.push(item);
      else map.set(key, [item]);
    };

    // 1. Live write approvals
    for (const ap of approvals) {
      if (ap.status !== "pending" || !isNotExpired(ap.expiresAt)) continue;
      const ownerKey = resolveOwningProfileKey(profiles, ap.nodeId, ap.profileId);
      if (ownerKey) pushMap(approvalsByProfile, ownerKey, ap);
      else otherApprovals.push(ap);
    }

    // 2. Site policy proposals (live unexpired + deferred-removal resolved)
    const proposalMap = new Map<string, PortalPolicyProposal>();
    for (const pr of proposals) {
      if (pr.status === "pending" && isNotExpired(pr.expiresAt)) {
        proposalMap.set(pr.id, pr);
      }
    }
    for (const [id, entry] of Object.entries(resolvedProposals)) {
      if (!proposalMap.has(id)) proposalMap.set(id, entry.item);
    }
    for (const pr of proposalMap.values()) {
      const ownerKey = resolveOwningProfileKey(profiles, pr.nodeId, pr.profileId);
      if (ownerKey) pushMap(proposalsByProfile, ownerKey, pr);
      else otherProposals.push(pr);
    }

    // 3. Setting proposals -> profile switches (autoLaunch/stagingEnabled), machine disclosure (keepAwake), or other (telemetry/unmatched)
    const settingMap = new Map<string, PortalSettingProposal>();
    for (const sp of settingProposals) {
      if (sp.status === "pending" && isNotExpired(sp.expiresAt)) {
        settingMap.set(sp.id, sp);
      }
    }
    for (const [id, entry] of Object.entries(resolvedSettings)) {
      if (!settingMap.has(id)) settingMap.set(id, entry.item);
    }
    for (const sp of settingMap.values()) {
      if (sp.setting === "autoLaunch" || sp.setting === "stagingEnabled") {
        const ownerKey = resolveOwningProfileKey(profiles, sp.nodeId, sp.profileId);
        if (ownerKey) {
          const switchKey = `${ownerKey}::${sp.setting}`;
          // Keep unresolved pending proposals ahead of already-resolved ones on the same switch.
          const existing = profileSwitchProposals.get(switchKey);
          if (!existing || (resolvedSettings[existing.id] && !resolvedSettings[sp.id])) {
            profileSwitchProposals.set(switchKey, sp);
          }
          continue;
        }
      }
      if (sp.setting === "keepAwake" && sp.nodeId && nodeIdSet.has(sp.nodeId)) {
        pushMap(machineSettingProposals, sp.nodeId, sp);
        continue;
      }
      otherSettings.push(sp);
    }

    // 4. Blocked origin suggestions
    const blockedMap = new Map<string, PortalBlockedOrigin>();
    for (const item of blockedOrigins) {
      const key = makeBlockedKey(item);
      if (resolvedBlocked[key] || !isBlockedAlreadyCovered(item, policies)) {
        blockedMap.set(key, item);
      }
    }
    for (const [key, entry] of Object.entries(resolvedBlocked)) {
      if (!blockedMap.has(key)) blockedMap.set(key, entry.item);
    }
    for (const item of blockedMap.values()) {
      const ownerKey = resolveOwningProfileKey(profiles, item.nodeId, item.profileId);
      if (ownerKey) pushMap(blockedByProfile, ownerKey, item);
      else otherBlocked.push(item);
    }

    return {
      approvalsByProfile,
      proposalsByProfile,
      blockedByProfile,
      profileSwitchProposals,
      machineSettingProposals,
      otherApprovals,
      otherProposals,
      otherSettings,
      otherBlocked,
    };
  }, [
    profiles,
    nodeIdSet,
    approvals,
    proposals,
    settingProposals,
    blockedOrigins,
    policies,
    resolvedProposals,
    resolvedSettings,
    resolvedBlocked,
    nowTick,
  ]);

  const countUnresolvedForProfile = (pKey: string): number => {
    const aps = ownershipBuckets.approvalsByProfile.get(pKey) ?? [];
    const prs = (ownershipBuckets.proposalsByProfile.get(pKey) ?? []).filter(
      (pr) => !resolvedProposals[pr.id]
    );
    const blks = (ownershipBuckets.blockedByProfile.get(pKey) ?? []).filter(
      (b) => !resolvedBlocked[makeBlockedKey(b)]
    );
    let swCount = 0;
    const autoProp = ownershipBuckets.profileSwitchProposals.get(`${pKey}::autoLaunch`);
    if (autoProp && !resolvedSettings[autoProp.id]) swCount += 1;
    const stageProp = ownershipBuckets.profileSwitchProposals.get(`${pKey}::stagingEnabled`);
    if (stageProp && !resolvedSettings[stageProp.id]) swCount += 1;
    return aps.length + prs.length + blks.length + swCount;
  };

  const countPoliciesTabUnresolved = (pKey: string): number => {
    const aps = ownershipBuckets.approvalsByProfile.get(pKey) ?? [];
    const prs = (ownershipBuckets.proposalsByProfile.get(pKey) ?? []).filter(
      (pr) => !resolvedProposals[pr.id]
    );
    const blks = (ownershipBuckets.blockedByProfile.get(pKey) ?? []).filter(
      (b) => !resolvedBlocked[makeBlockedKey(b)]
    );
    return aps.length + prs.length + blks.length;
  };

  const countResolvedInProfile = (pKey: string): number => {
    const prs = (ownershipBuckets.proposalsByProfile.get(pKey) ?? []).filter((pr) =>
      Boolean(resolvedProposals[pr.id])
    );
    const blks = (ownershipBuckets.blockedByProfile.get(pKey) ?? []).filter((b) =>
      Boolean(resolvedBlocked[makeBlockedKey(b)])
    );
    return prs.length + blks.length;
  };

  const otherUnresolvedCount =
    ownershipBuckets.otherApprovals.length +
    ownershipBuckets.otherProposals.filter((p) => !resolvedProposals[p.id]).length +
    ownershipBuckets.otherSettings.filter((s) => !resolvedSettings[s.id]).length +
    ownershipBuckets.otherBlocked.filter((b) => !resolvedBlocked[makeBlockedKey(b)]).length;

  const otherVisibleCount =
    ownershipBuckets.otherApprovals.length +
    ownershipBuckets.otherProposals.length +
    ownershipBuckets.otherSettings.length +
    ownershipBuckets.otherBlocked.length;

  const filteredRules = useMemo(() => {
    if (levelFilter === "all") return cascadeRules;
    return cascadeRules.filter((rule) => rule.scopeLevel === levelFilter);
  }, [cascadeRules, levelFilter]);

  const totalAdvancedRules = BUILTIN_CASCADE_GUARDRAILS.length + cascadeRules.length;
  const visibleAdvancedRulesCount =
    filteredRules.length +
    (levelFilter === "all" || levelFilter === "global_org" ? BUILTIN_CASCADE_GUARDRAILS.length : 0);

  const filteredAudit = useMemo(() => {
    return audit.filter((row) => {
      if (auditFilter === "all") return true;
      const d = row.decision.toLowerCase();
      if (auditFilter === "allowed") return d === "allow" || d === "allowed" || d === "approved";
      if (auditFilter === "pending") return d === "pending" || d === "ask";
      return d === "deny" || d === "denied" || d === "block" || d === "blocked";
    });
  }, [audit, auditFilter]);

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

  /* Render a compact setting-proposal row inside Machine requests or Other requests disclosures. */
  const renderSettingProposalRow = (item: PortalSettingProposal) => {
    const focusId = `setting:${item.id}`;
    const resolved = resolvedSettings[item.id];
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
            <span className="badge is-muted">Turn {item.requestedValue ? "On" : "Off"}</span>
            {expiry && <span className="muted-tag">{expiry}</span>}
          </div>
          {item.reason && (
            <p className="pending-reason">
              {formatClientName(item.clientId)}: {item.reason}
            </p>
          )}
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
  };

  /* Compact disclosure for account-level or unowned/ambiguous pending requests. */
  const otherRequestsBanner =
    otherVisibleCount > 0 ? (
      <details className="panel-card disclosure-card compact-requests-card" open={otherUnresolvedCount > 0}>
        <summary className="disclosure-summary is-compact">
          <div className="disclosure-title-inline">
            <strong>Other requests</strong>
            {otherUnresolvedCount > 0 && (
              <span className="badge is-warn tabular-nums">{otherUnresolvedCount}</span>
            )}
          </div>
          <PortalIcon name="chevronDown" size={15} className="disclosure-caret" />
        </summary>
        <div className="disclosure-body">
          <div className="pending-list" role="list">
            {ownershipBuckets.otherSettings.map(renderSettingProposalRow)}
            {ownershipBuckets.otherProposals.map((item) => {
              const focusId = `proposal:${item.id}`;
              const resolved = resolvedProposals[item.id];
              const expiry = !resolved ? formatExpiry(item.expiresAt) : "";
              return (
                <div
                  key={item.id}
                  data-focus-id={focusId}
                  role="listitem"
                  className={resolved ? "pending-row is-resolved" : "pending-row"}
                >
                  <div className="pending-row-info">
                    <div className="site-origin-line">
                      <strong className="mono">{formatHost(item.origin)}</strong>
                      {renderInlineStatus(resolved?.state)}
                      <span className="badge is-muted">
                        Requested: {formatTierLabel(item.requestedTier)}
                      </span>
                      {expiry && <span className="muted-tag">{expiry}</span>}
                    </div>
                    {item.reason && (
                      <p className="pending-reason">
                        {formatClientName(item.clientId)}: {item.reason}
                      </p>
                    )}
                  </div>
                  {resolved ? (
                    <SegmentedControl
                      className="tier-control"
                      ariaLabel={`Choose permission for ${formatHost(item.origin)}`}
                      role="radiogroup"
                      display="text-only"
                      size="sm"
                      equalWidth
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
                        if (nextMode !== "pending") onDecideProposalTier(item, nextMode);
                      }}
                      options={PENDING_TIER_OPTIONS}
                    />
                  )}
                </div>
              );
            })}
            {ownershipBuckets.otherApprovals.map((item) => {
              const isWorking = Boolean(decidingApprovals[item.id]);
              return (
                <div key={item.id} data-focus-id={`approval:${item.id}`} role="listitem" className="pending-row">
                  <div className="pending-row-info">
                    <div className="site-origin-line">
                      <strong className="mono">{formatHost(item.origin)}</strong>
                      <span className="badge is-warn">{item.actionType}</span>
                    </div>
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
            {ownershipBuckets.otherBlocked.map((item) => {
              const key = makeBlockedKey(item);
              const resolved = resolvedBlocked[key];
              return (
                <div key={key} data-focus-id={`blocked:${key}`} role="listitem" className="pending-row">
                  <div className="pending-row-info">
                    <div className="site-origin-line">
                      <strong className="mono">{formatHost(item.origin)}</strong>
                      {renderInlineStatus(resolved?.state)}
                      <span className="badge is-muted">Blocked {item.count}×</span>
                    </div>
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
                        if (nextMode !== "pending") onDecideBlockedOrigin(item, nextMode);
                      }}
                      options={PENDING_TIER_OPTIONS}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </details>
    ) : null;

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

        {otherRequestsBanner}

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

      {otherRequestsBanner}

      {/* Machines & Profiles with Policies & Approvals nested directly inside the active profile */}
      <section className="workspace-section" aria-label="Machines and profiles">
        <div className="section-head-row">
          <h1 className="section-heading">Machines &amp; Profiles</h1>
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

            const machineSettings = node
              ? (ownershipBuckets.machineSettingProposals.get(node.id) ?? [])
              : [];
            const machinePendingCount = machineSettings.filter((s) => !resolvedSettings[s.id]).length;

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

                {machineSettings.length > 0 && (
                  <details className="machine-requests-disclosure" open={machinePendingCount > 0}>
                    <summary className="machine-requests-summary">
                      <span className="disclosure-title-inline">
                        <span>Machine requests</span>
                        {machinePendingCount > 0 && (
                          <span className="badge is-warn tabular-nums">{machinePendingCount}</span>
                        )}
                      </span>
                      <PortalIcon name="chevronDown" size={14} className="disclosure-caret" />
                    </summary>
                    <div className="pending-list" role="list">
                      {machineSettings.map(renderSettingProposalRow)}
                    </div>
                  </details>
                )}

                <div className="node-section-divider" aria-hidden="true" />

                {nodeProfiles.length === 0 ? (
                  <p className="empty-inline">No browser profiles synced on this machine yet.</p>
                ) : (
                  <div className="node-profile-list" role="radiogroup" aria-label="Browser profiles">
                    {nodeProfiles.map((profile) => {
                      const pKey = makeProfileKey(profile.nodeId, profile.id);
                      const selected = activeProfileKey === pKey;
                      const focusId = `profile:${pKey}`;
                      const profileSites = buildProfileSiteRows(
                        profile,
                        profileDomains,
                        policies,
                        optimisticSiteModes
                      );
                      const pendingForProfile = countUnresolvedForProfile(pKey);
                      const controlOverrides = optimisticProfileControls[pKey];
                      const autoLaunchVal =
                        controlOverrides?.autoLaunch ?? profile.autoLaunch === true;
                      const stagingVal =
                        controlOverrides?.stagingEnabled ?? profile.stagingEnabled === true;
                      const autoLaunchState = rowSaveStates[`profile:${pKey}:autoLaunch`];
                      const stagingState = rowSaveStates[`profile:${pKey}:stagingEnabled`];

                      const autoLaunchProp = ownershipBuckets.profileSwitchProposals.get(
                        `${pKey}::autoLaunch`
                      );
                      const stagingProp = ownershipBuckets.profileSwitchProposals.get(
                        `${pKey}::stagingEnabled`
                      );

                      const renderSwitchProposalBadge = (prop: PortalSettingProposal | undefined) => {
                        if (!prop) return null;
                        const resolved = resolvedSettings[prop.id];
                        if (resolved) {
                          return renderInlineStatus(resolved.state);
                        }
                        const isExpanded =
                          expandedSwitchProposalId === prop.id || highlightId === `setting:${prop.id}`;
                        return (
                          <button
                            type="button"
                            className="switch-proposal-pill"
                            aria-expanded={isExpanded}
                            onClick={() =>
                              setExpandedSwitchProposalId((prev) =>
                                prev === prop.id ? null : prop.id
                              )
                            }
                          >
                            <span>Requested {prop.requestedValue ? "On" : "Off"}</span>
                            <PortalIcon name="chevronDown" size={11} />
                          </button>
                        );
                      };

                      const activeSwitchProps = [autoLaunchProp, stagingProp].filter(
                        (p): p is PortalSettingProposal =>
                          Boolean(p) &&
                          !resolvedSettings[p!.id] &&
                          (expandedSwitchProposalId === p!.id ||
                            highlightId === `setting:${p!.id}`)
                      );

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
                                {profileSites.length}{" "}
                                {profileSites.length === 1 ? "site" : "sites"}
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
                            <div className="node-profile-body">
                              <div className="profile-quick-controls" aria-label="Profile controls">
                                <div className="quick-control-item">
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={autoLaunchVal}
                                    className={
                                      autoLaunchVal ? "control-switch is-on" : "control-switch"
                                    }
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
                                  {renderSwitchProposalBadge(autoLaunchProp)}
                                </div>

                                <div className="quick-control-item">
                                  <button
                                    type="button"
                                    role="switch"
                                    aria-checked={stagingVal}
                                    className={
                                      stagingVal ? "control-switch is-on" : "control-switch"
                                    }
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
                                  {renderSwitchProposalBadge(stagingProp)}
                                </div>
                              </div>

                              {activeSwitchProps.length > 0 && (
                                <div className="switch-proposal-tray">
                                  {activeSwitchProps.map(renderSettingProposalRow)}
                                </div>
                              )}

                              <div className="profile-inner-divider" aria-hidden="true" />

                              <ProfilePolicies
                                profile={profile}
                                profileKey={pKey}
                                activeTab={activeTab}
                                onSelectTab={onSelectTab}
                                unresolvedPendingCount={countPoliciesTabUnresolved(pKey)}
                                siteRows={profileSites}
                                pendingApprovals={
                                  ownershipBuckets.approvalsByProfile.get(pKey) ?? []
                                }
                                visibleProposals={
                                  ownershipBuckets.proposalsByProfile.get(pKey) ?? []
                                }
                                visibleBlockedOrigins={
                                  ownershipBuckets.blockedByProfile.get(pKey) ?? []
                                }
                                highlightId={highlightId}
                                rowSaveStates={rowSaveStates}
                                resolvedProposals={resolvedProposals}
                                resolvedBlocked={resolvedBlocked}
                                decidingApprovals={decidingApprovals}
                                resolvedInProfileCount={countResolvedInProfile(pKey)}
                                formatClientName={formatClientName}
                                onClearResolved={onClearResolved}
                                onSelectSiteMode={onSelectSiteMode}
                                onDecideProposalTier={onDecideProposalTier}
                                onDecideBlockedOrigin={onDecideBlockedOrigin}
                                onDecideApproval={onDecideApproval}
                                onOpenAddSite={onOpenAddSite}
                              />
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

      {/* Workspace-wide disclosures outside individual machines */}
      <div className="workspace-disclosures">
        <details className="panel-card disclosure-card">
          <summary className="disclosure-summary">
            <div className="disclosure-title-inline">
              <strong>Advanced rules</strong>
              <span className="badge is-muted tabular-nums">{totalAdvancedRules}</span>
            </div>
            <PortalIcon name="chevronDown" size={16} className="disclosure-caret" />
          </summary>

          <div className="disclosure-body">
            <div className="card-head-inline">
              <p className="card-sub">
                Locked rules at higher levels cannot be weakened below.
                {levelFilter !== "all" ? ` Showing ${visibleAdvancedRulesCount}.` : ""}
              </p>
              <button type="button" className="btn-secondary btn-sm" onClick={onOpenAddRule}>
                <PortalIcon name="plus" size={14} />
                <span>Add rule</span>
              </button>
            </div>

            <SegmentedControl
              className="cascade-level-seg"
              ariaLabel="Filter by rule level"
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
                  count: totalAdvancedRules,
                  title: "All levels",
                  ariaLabel: `All rule levels (${totalAdvancedRules})`,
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
                    ariaLabel: `${step.label} rules (${count})`,
                    tone: "accent",
                  };
                }),
              ]}
            />

            <div className="rule-table">
              {(levelFilter === "all" || levelFilter === "global_org") &&
                BUILTIN_CASCADE_GUARDRAILS.map((guard) => (
                  <div key={guard.id} className="rule-row is-builtin">
                    <div className="rule-col-target">
                      <strong className="rule-title">
                        {formatActionCategoryLabel(guard.actionCategory)}
                      </strong>
                      <span className="rule-meta">
                        Global · {guard.origin} · Built-in
                      </span>
                    </div>
                    <div className="rule-col-tier">
                      <span
                        className="badge is-danger rule-lock-pill"
                        title="Built-in immutable hard block"
                      >
                        <span>Block</span>
                        <span aria-hidden="true">·</span>
                        <PortalIcon name="lock" size={11} />
                        <span>Locked</span>
                      </span>
                    </div>
                  </div>
                ))}

              {filteredRules.map((rule) => {
                const primaryLabel = rule.origin
                  ? formatHost(rule.origin)
                  : rule.actionCategory
                    ? formatActionCategoryLabel(rule.actionCategory)
                    : rule.profileId || rule.nodeId || "All traffic";
                const metaParts = [
                  LEVEL_LABELS[rule.scopeLevel],
                  rule.actionCategory && rule.origin
                    ? formatActionCategoryLabel(rule.actionCategory)
                    : null,
                  rule.note || null,
                ].filter(Boolean);

                return (
                  <div key={rule.id} className="rule-row">
                    <div className="rule-col-target">
                      <strong className={rule.origin ? "rule-title mono" : "rule-title"}>
                        {primaryLabel}
                      </strong>
                      <span className="rule-meta">{metaParts.join(" · ")}</span>
                    </div>
                    <div className="rule-col-tier">
                      <span
                        className={
                          rule.tier === "auto"
                            ? "badge is-good rule-lock-pill"
                            : rule.tier === "block"
                              ? "badge is-danger rule-lock-pill"
                              : "badge is-warn rule-lock-pill"
                        }
                      >
                        <span>
                          {rule.tier === "auto" ? "Auto" : rule.tier === "block" ? "Block" : "Ask"}
                        </span>
                        {rule.locked && (
                          <>
                            <span aria-hidden="true">·</span>
                            <PortalIcon name="lock" size={11} />
                            <span>Locked</span>
                          </>
                        )}
                      </span>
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
                );
              })}

              {filteredRules.length === 0 && levelFilter !== "all" && levelFilter !== "global_org" && (
                <div className="profile-empty-reviewed">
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
            <div className="disclosure-title-inline">
              <strong>Recent activity</strong>
              <span className="badge is-muted tabular-nums">{audit.length}</span>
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
              <p className="empty-inline">No matching events yet.</p>
            ) : (
              <div className="audit-list">
                {filteredAudit.slice(0, 30).map((row) => (
                  <div key={row.id} className="audit-row">
                    <span className="audit-time mono">{formatTime(row.ts)}</span>
                    <span className="audit-action mono">{row.action}</span>
                    <span className="audit-origin mono-truncate">
                      {row.origin ? formatHost(row.origin) : "local"}
                    </span>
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
    </div>
  );
}
