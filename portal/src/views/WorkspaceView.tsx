import { providerActions, providerLabels } from "@hansonhub/contracts/provider-issues";
import "./workspace-notifications.css";
import { BrandMark } from "../components/BrandMark";
import { NotificationAge } from "../components/NotificationAge";
import { PageHeading } from "../components/PageHeading";
import { AgentPromptPreview } from "../components/AgentPromptPreview";
import { CommandSetupActions } from "../components/CommandSetupActions";
import { readIssue, verifiedRead } from "../utils/access";
import { resolvePortalLaneLabel } from "../utils/runtime-config";
import { ReadReceipt } from "../components/ReadReceipt";
import { browserMode, SessionIcons } from "../components/LiveSessions";
import { Recovery } from "../components/Recovery";
import { ScopePicker, globalScope, type Scope } from "../components/ScopePicker";
import type { Navigate } from "../types";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  buildCommandAgentPrompt,
  loginCommand,
  SAMPLE_PREVIEW_SITES,
} from "../data/catalog";
import type {
  CloudEnvKey,
  PermissionTier,
  PortalAccountInfo,
  PortalApproval,
  PortalLiveChallenge,
  PortalVaultPluginProposal,
  PortalAuditCounts,
  PortalAuditCursor,
  PortalAuditEvent,
  PortalAuditFilter,
  PortalBlockedOrigin,
  PortalClient,
  PortalMode,
  PortalNode,
  PortalNodeUpdateResult,
  PortalOriginPolicy,
  PortalOwnedDevicePairing,
  PortalPolicyProposal,
  PortalProfile,
  PortalProfileDomain,
  PortalSettingProposal,
  PortalStatusSummary,
} from "../types";
import {
  buildProfileLookupIndex,
  buildProfileSiteRows,
  formatCompactCount,
  formatExpiry,
  formatHost,
  formatSettingLabel,
  formatTierLabel,
  getRecoveryNotificationState,
  isBlockedAlreadyCovered,
  isNotExpired,
  makeBlockedKey,
  makeProfileKey,
  resolveProfileFromIndex,
  sortByRecencyDesc,
  type ResolvedBlockedEntry,
  type ResolvedProposalEntry,
  type ResolvedSettingEntry,
} from "../utils/workspace";
import {
  derivePortalNotifications,
  loadDismissedAdvisoryIds,
  loadDismissedNotificationSignatures,
  recoverySignature,
  saveDismissedAdvisoryIds,
  saveDismissedNotificationSignatures,
  type DerivedPortalNotifications,
  type PortalSystemAdvisory,
} from "../utils/notifications";
import { jsonEqual } from "../utils/snapshot-diff";
import { OsIdentityIcon, PortalIcon, VaultIdentityIcon } from "../components/Icons";
import { SiteFavicon } from "../components/SiteFavicon";
import { ScopedControls } from "../components/ScopedControls";
import { OtherPortalLink } from "../components/OtherPortalLink";
import { OperatorPassCard } from "../components/OperatorPassCard";
import { ProfilePolicies, type SiteCustomizePayload } from "../components/ProfilePolicies";
import { SegmentedControl, type SegmentedOption } from "../components/SegmentedControl";
import { ClientBadge } from "../components/ClientBadge";
import { LiveChallengeBanner } from "../components/LiveChallengeBanner";
import { PolicyRequestActions } from "../components/PolicyRequestActions";
import { WorkflowApproval } from "../components/WorkflowApproval";

interface WorkspaceViewProps {
  navigate: Navigate;
  target: { device?: string; client?: string; takeover?: string; takeoverHandoffId?: string };
  adapter: import("../types").PortalAdapter;
  mode: PortalMode;
  env: CloudEnvKey;
  account: PortalAccountInfo;
  status: PortalStatusSummary;
  nodes: PortalNode[];
  profiles: PortalProfile[];
  profileDomains: PortalProfileDomain[];
  clients: PortalClient[];
  policies: PortalOriginPolicy[];
  approvals: PortalApproval[];
  challenges?: PortalLiveChallenge[];
  proposals: PortalPolicyProposal[];
  settingProposals: PortalSettingProposal[];
  blockedOrigins: PortalBlockedOrigin[];
  audit: PortalAuditEvent[];
  auditCounts?: PortalAuditCounts;
  busy: boolean;
  readOnly?: boolean;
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
  onClearResolved: () => void;
  onSelectSiteMode: (params: {
    profileId: string;
    origin: string;
    interactMode: "allow" | "approve" | "deny";
    nodeId?: string;
    clientId?: string;
    clientIds?: string[];
    policies?: PortalOriginPolicy[];
    actionRules?: Record<string, PermissionTier>;
    existingPolicyId?: string;
  }) => void;
  onCustomizeSite: (payload: SiteCustomizePayload) => void;
  onDecideProposalTier: (
    proposal: PortalPolicyProposal,
    mode: "allow" | "approve" | "deny",
    options?: { useWildcard?: boolean }
  ) => void;
  onDecideSettingProposal: (proposal: PortalSettingProposal, decision: "approved" | "denied") => void;
  onDecideBlockedOrigin: (item: PortalBlockedOrigin, mode: "allow" | "approve" | "deny") => void;
  onDecideApproval: (
    approvalId: string,
    decision: "approved" | "denied",
    remember?: boolean
  ) => Promise<void>;
  onOpenAddSite: (profileKey: string) => void;
  onOpenAddRule?: () => void;
  onCreateLocalProfile?: (name: string) => Promise<void>;
  onOpenConnectClient: () => void;
  onOpenAccount: () => void;
  onCopyCommand: (cmd: string, label: string) => void;
  onRefresh: () => void;
  onNotify?: (message: string, tone?: "good" | "info" | "danger") => void;
  derivedNotifications?: DerivedPortalNotifications;
  initialVaultPluginProposals?: PortalVaultPluginProposal[];
  vaultPluginProposals?: PortalVaultPluginProposal[];
  onVaultPluginProposalsChange?: (items: PortalVaultPluginProposal[]) => void;
  dismissedRecoverySignatures?: ReadonlySet<string>;
  onDismissedRecoverySignaturesChange?: (next: Set<string>) => void;
  dismissedAdvisoryIds?: ReadonlySet<string>;
  onDismissedAdvisoryIdsChange?: (next: Set<string>) => void;
  ownedDevicePairings?: PortalOwnedDevicePairing[];
  onDismissOwnedPairing?: (id: string) => void;
  resolvedChallengeIds?: Record<string, true>;
  onChallengeResolved?: (id: string) => void;
  browserAlertsEnabled?: boolean;
  browserAlertsPermission?: NotificationPermission | "unsupported";
  onToggleBrowserAlerts?: () => void;
}

const AUDIT_FILTERS: ReadonlyArray<{
  id: "all" | "allowed" | "pending" | "blocked";
  label: string;
}> = [
  { id: "all", label: "All" },
  { id: "allowed", label: "Allowed" },
  { id: "pending", label: "Pending" },
  { id: "blocked", label: "Blocked" },
];

const TIER_OPTIONS: ReadonlyArray<SegmentedOption<"allow" | "approve" | "deny">> = [
  { value: "deny", label: "Block", tone: "deny" },
  { value: "approve", label: "Ask", tone: "approve" },
  { value: "allow", label: "Allow", tone: "allow" },
];

const PENDING_TIER_OPTIONS: ReadonlyArray<SegmentedOption<"allow" | "approve" | "pending" | "deny">> = [
  { value: "deny", label: "Block", tone: "deny" },
  { value: "pending", label: "Pending", tone: "pending" },
  { value: "approve", label: "Ask", tone: "approve" },
  { value: "allow", label: "Allow", tone: "allow" },
];

const SETTING_DECISION_OPTIONS: ReadonlyArray<SegmentedOption<"approved" | "denied">> = [
  { value: "denied", label: "Decline", tone: "deny" },
  { value: "approved", label: "Allow", tone: "allow" },
];

const PENDING_SETTING_OPTIONS: ReadonlyArray<SegmentedOption<"approved" | "pending" | "denied">> = [
  { value: "denied", label: "Decline", tone: "deny" },
  { value: "pending", label: "Pending", tone: "pending" },
  { value: "approved", label: "Allow", tone: "allow" },
];

const AUDIT_PREVIEW_COUNT = 4;
const AUDIT_SNAPSHOT_WINDOW = 100;
const formatVersionDelta = (from: string, to: string): string => {
  const fromDash = from.indexOf("-");
  const toDash = to.indexOf("-");
  if (fromDash > 0 && toDash > 0 && from.slice(0, fromDash) === to.slice(0, toDash)) {
    return `v${from} → ${to.slice(toDash + 1)}`;
  }
  return `v${from} → v${to}`;
};

const AUDIT_PAGE_SIZE = 50;

function formatAuditAge(iso: string, now: number): string {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return "—";
  const minutes = Math.floor(Math.max(0, now - timestamp) / 60_000);
  if (minutes < 1) return "Now";
  if (minutes < 60) return minutes + "m";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + "h";
  return Math.floor(hours / 24) + "d";
}

function auditDecision(decision: string): "allowed" | "pending" | "blocked" | undefined {
  switch (decision.toLowerCase()) {
    case "allow": case "allowed": case "approved": return "allowed";
    case "pending": case "pending_approval": case "ask": return "pending";
    case "deny": case "denied": case "block": case "blocked": case "error": return "blocked";
    default: return undefined;
  }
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
  navigate,
  target,
  mode,
  env,
  account,
  status,
  adapter,
  nodes,
  profiles,
  profileDomains,
  clients,
  policies,
  approvals,
  challenges = [],
  proposals,
  settingProposals,
  blockedOrigins,
  audit,
  auditCounts,
  busy,
  readOnly = false,
  selectedProfileKey,
  onSelectProfileKey,
  nowTick,
  highlightId,
  optimisticSiteModes,
  rowSaveStates,
  resolvedProposals,
  resolvedSettings,
  resolvedBlocked,
  decidingApprovals,
  onClearResolved,
  onSelectSiteMode,
  onCustomizeSite,
  onDecideProposalTier,
  onDecideSettingProposal,
  onDecideBlockedOrigin,
  onDecideApproval,
  onOpenAddSite,
  onCreateLocalProfile,
  onOpenConnectClient,
  onOpenAccount,
  onCopyCommand,
  onRefresh,
  onNotify,
  derivedNotifications: providedNotifications,
  initialVaultPluginProposals,
  vaultPluginProposals: controlledVaultPluginProposals,
  onVaultPluginProposalsChange,
  dismissedRecoverySignatures: controlledDismissedSignatures,
  onDismissedRecoverySignaturesChange,
  dismissedAdvisoryIds: controlledDismissedAdvisoryIds,
  onDismissedAdvisoryIdsChange,
  ownedDevicePairings = [],
  onDismissOwnedPairing,
  resolvedChallengeIds: controlledResolvedChallengeIds,
  onChallengeResolved: onExternalChallengeResolved,
  browserAlertsEnabled = false,
  browserAlertsPermission = "unsupported",
  onToggleBrowserAlerts,
}: WorkspaceViewProps) {
  const [newProfileName, setNewProfileName] = useState("");
  const [cmdVariant, setCmdVariant] = useState<"pair" | "npx" | "prompt">("pair");
  const [strictMode, setStrictMode] = useState<boolean>(false);
  const [receipt, setReceipt] = useState<PortalAuditEvent>();
  const [signInHandoff, setSignInHandoff] = useState<{ profileKey: string; id: string } | null>(null);
  const [showAllAudit, setShowAllAudit] = useState(false);
  const [auditFilter, setAuditFilter] = useState<PortalAuditFilter>("all");
  const [auditHistory, setAuditHistory] = useState<{
    filter: PortalAuditFilter;
    entries: PortalAuditEvent[];
    nextCursor: PortalAuditCursor | null;
    hasMore: boolean;
    initialized: boolean;
  }>({
    filter: "all",
    entries: [],
    nextCursor: null,
    hasMore: false,
    initialized: false,
  });
  const [auditLoadingMore, setAuditLoadingMore] = useState(false);
  const [auditLoadError, setAuditLoadError] = useState<string | null>(null);
  const [remoteFilterCounts, setRemoteFilterCounts] = useState<Partial<Record<PortalAuditFilter, number>>>({});
  const auditAbortRef = useRef<AbortController | null>(null);
  const auditInFlightRef = useRef(false);
  const auditListRef = useRef<HTMLDivElement | null>(null);
  const auditSentinelRef = useRef<HTMLDivElement | null>(null);
  const [localDismissedSignatures, setLocalDismissedSignatures] = useState<Set<string>>(() =>
    loadDismissedNotificationSignatures()
  );
  const dismissedSignatures = controlledDismissedSignatures ?? localDismissedSignatures;
  const updateDismissedSignatures = (updater: (prev: ReadonlySet<string>) => Set<string>) => {
    const next = updater(dismissedSignatures);
    saveDismissedNotificationSignatures(next);
    if (onDismissedRecoverySignaturesChange) {
      onDismissedRecoverySignaturesChange(next);
    } else {
      setLocalDismissedSignatures(next);
    }
  };
  const [localDismissedAdvisoryIds, setLocalDismissedAdvisoryIds] = useState<Set<string>>(() =>
    loadDismissedAdvisoryIds()
  );
  const dismissedAdvisoryIds = controlledDismissedAdvisoryIds ?? localDismissedAdvisoryIds;
  const updateDismissedAdvisoryIds = (updater: (prev: ReadonlySet<string>) => Set<string>) => {
    const next = updater(dismissedAdvisoryIds);
    saveDismissedAdvisoryIds(next);
    if (onDismissedAdvisoryIdsChange) {
      onDismissedAdvisoryIdsChange(next);
    } else {
      setLocalDismissedAdvisoryIds(next);
    }
  };
  const [localDismissedPairings, setLocalDismissedPairings] = useState<Record<string, true>>({});
  const [denyingPairingId, setDenyingPairingId] = useState<string | null>(null);
  const [updatesExpanded, setUpdatesExpanded] = useState(false);
  const [updatingNodes, setUpdatingNodes] = useState<Record<string, boolean>>({});
  const [updateResults, setUpdateResults] = useState<Record<string, PortalNodeUpdateResult>>({});
  const [previewModes, setPreviewModes] = useState<Record<string, "allow" | "approve" | "deny">>(() =>
    Object.fromEntries(SAMPLE_PREVIEW_SITES.map((item) => [item.origin, item.defaultMode]))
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
        el.scrollIntoView({ behavior: "instant", block: "center" });
        if (!el.hasAttribute("tabindex")) {
          el.setAttribute("tabindex", "-1");
        }
        el.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [highlightId, selectedProfileKey]);

  const clientNameById = useMemo(() => new Map(clients.map((c) => [c.id, c.name])), [clients]);
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const profileIndex = useMemo(() => buildProfileLookupIndex(profiles), [profiles]);
  const signInProfile = signInHandoff ? profileIndex.byExactKey.get(signInHandoff.profileKey) : undefined;

  const formatClientName = (clientId: string) => clientNameById.get(clientId) ?? clientId;

  const siteRowsByProfileKey = useMemo(() => {
    const map = new Map<string, ReturnType<typeof buildProfileSiteRows>>();
    for (const profile of profiles) {
      map.set(
        makeProfileKey(profile.nodeId, profile.id),
        buildProfileSiteRows(profile, profileDomains, policies, optimisticSiteModes)
      );
    }
    return map;
  }, [profiles, profileDomains, policies, optimisticSiteModes]);

  const activeProfile = useMemo(() => {
    if (profiles.length === 0) return null;
    return profiles.find((p) => makeProfileKey(p.nodeId, p.id) === selectedProfileKey) ?? profiles[0];
  }, [profiles, selectedProfileKey]);

  const activeProfileKey = activeProfile ? makeProfileKey(activeProfile.nodeId, activeProfile.id) : "";

  const [selection, setSelection] = useState<Scope>(
    target.device ? { level: "node", node: target.device, profile: "" } : globalScope
  );
  useLayoutEffect(() => {
    if (target.device) setSelection({ level: "node", node: target.device, profile: "" });
  }, [target.device]);
  useLayoutEffect(() => {
    if ((highlightId?.startsWith("site:") || highlightId?.startsWith("profile:")) && activeProfile)
      setSelection({ level: "profile", node: activeProfile.nodeId ?? "", profile: activeProfile.id });
  }, [highlightId, activeProfileKey]);
  const scopedProfiles = useMemo(
    () =>
      profiles.filter(
        (p) =>
          (!selection.node || p.nodeId === selection.node) &&
          (!selection.profile || p.id === selection.profile)
      ),
    [profiles, selection.node, selection.profile],
  );
  /* Partition all pending requests by exact ownership so every request has one unmistakable home. */
  const ownershipBuckets = useMemo(() => {
    void nowTick;
    const approvalsByProfile = new Map<string, PortalApproval[]>();
    const proposalsByProfile = new Map<string, PortalPolicyProposal[]>();
    const blockedByProfile = new Map<string, PortalBlockedOrigin[]>();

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
      const ownerProfile = resolveProfileFromIndex(profileIndex, ap.nodeId, ap.profileId);
      if (ownerProfile) pushMap(approvalsByProfile, makeProfileKey(ownerProfile.nodeId, ownerProfile.id), ap);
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
      const ownerProfile = resolveProfileFromIndex(profileIndex, pr.nodeId, pr.profileId);
      if (ownerProfile) pushMap(proposalsByProfile, makeProfileKey(ownerProfile.nodeId, ownerProfile.id), pr);
      else if (!resolveProfileFromIndex(profileIndex, pr.nodeId, pr.profileId)?.isProtected) {
        otherProposals.push(pr);
      }
    }

    // 3. Every setting proposal is a notification, including proposals on different devices.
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
      const ownerProfile = resolveProfileFromIndex(profileIndex, item.nodeId, item.profileId);
      if (ownerProfile) pushMap(blockedByProfile, makeProfileKey(ownerProfile.nodeId, ownerProfile.id), item);
      else otherBlocked.push(item);
    }

    return {
      approvalsByProfile: new Map(
        Array.from(approvalsByProfile.entries()).map(([k, list]) => [k, sortByRecencyDesc(list)]),
      ),
      proposalsByProfile: new Map(
        Array.from(proposalsByProfile.entries()).map(([k, list]) => [k, sortByRecencyDesc(list)]),
      ),
      blockedByProfile,
      otherApprovals: sortByRecencyDesc(otherApprovals),
      otherProposals: sortByRecencyDesc(otherProposals),
      otherSettings: sortByRecencyDesc(otherSettings),
      otherBlocked,
    };
  }, [
    profileIndex,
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

  const [localResolvedChallengeIds, setLocalResolvedChallengeIds] = useState<Record<string, true>>({});
  const resolvedChallengeIds = controlledResolvedChallengeIds ?? localResolvedChallengeIds;
  useEffect(() => {
    if (controlledResolvedChallengeIds) return;
    setLocalResolvedChallengeIds((prev) => {
      const present = new Set(challenges.map((item) => item.id));
      let changed = false;
      const next: Record<string, true> = {};
      for (const id of Object.keys(prev)) {
        if (present.has(id)) next[id] = true;
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [challenges, controlledResolvedChallengeIds]);

  const markChallengeResolved = (id: string) => {
    if (onExternalChallengeResolved) {
      onExternalChallengeResolved(id);
    } else {
      setLocalResolvedChallengeIds((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
    }
  };

  const legacyFocusMatches = target.takeover
    ? profiles.filter((profile) => profile.id === target.takeover &&
        (!target.device || profile.nodeId === target.device))
    : [];
  const manualTakeover = target.takeover
    ? legacyFocusMatches.length === 1 && !legacyFocusMatches[0]?.isProtected ? legacyFocusMatches[0] : undefined
    : adapter.mode === "local" && selection.level === "profile" && scopedProfiles.length === 1 &&
      !scopedProfiles[0]?.isProtected ? scopedProfiles[0] : undefined;

  const isProtectedRequest = (item: { profileId?: string | null; nodeId?: string | null }) =>
    Boolean(resolveProfileFromIndex(profileIndex, item.nodeId, item.profileId)?.isProtected);
  const [localVaultPluginProposals, setLocalVaultPluginProposals] = useState<PortalVaultPluginProposal[]>(
    () => initialVaultPluginProposals ?? [],
  );
  const vaultPluginProposals = controlledVaultPluginProposals ?? localVaultPluginProposals;
  const setVaultPluginProposals = (nextOrUpdater: PortalVaultPluginProposal[] | ((prev: PortalVaultPluginProposal[]) => PortalVaultPluginProposal[])) => {
    const next = typeof nextOrUpdater === "function" ? nextOrUpdater(vaultPluginProposals) : nextOrUpdater;
    if (onVaultPluginProposalsChange) {
      onVaultPluginProposalsChange(next);
    } else {
      setLocalVaultPluginProposals(next);
    }
  };
  const [vaultPluginError, setVaultPluginError] = useState(false);
  const [vaultPluginDecision, setVaultPluginDecision] = useState<string | null>(null);
  useEffect(() => {
    // When App.tsx owns vaultPluginProposals on the snapshot cadence, skip duplicate polling.
    if (controlledVaultPluginProposals !== undefined) return;
    let cancelled = false;
    const poll = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      if (adapter.listVaultPluginProposals) {
        void adapter.listVaultPluginProposals().then((items) => {
          if (!cancelled) {
            setLocalVaultPluginProposals((prev) => (jsonEqual(prev, items) ? prev : items));
          }
        }).catch(() => {
          if (!cancelled) {
            setLocalVaultPluginProposals((prev) => (prev.length === 0 ? prev : []));
          }
        });
      } else {
        setLocalVaultPluginProposals((prev) => (prev.length === 0 ? prev : []));
      }
    };
    poll();
    const timer = window.setInterval(poll, 4_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [adapter, nowTick, controlledVaultPluginProposals]);

  const derivedNotifications = useMemo(() => {
    // Reuse App.tsx's single derived notification snapshot whenever no extra manual takeover profile is injected.
    if (
      providedNotifications &&
      (!manualTakeover ||
        providedNotifications.visibleRecoveries.some(
          (item) => makeProfileKey(item.nodeId, item.id) === makeProfileKey(manualTakeover.nodeId, manualTakeover.id),
        ))
    ) {
      return providedNotifications;
    }
    return derivePortalNotifications({
      approvals,
      proposals,
      settingProposals,
      challenges,
      profiles,
      nodes,
      status,
      referenceVersion: typeof __HANSONHUB_VERSION__ === "string" ? __HANSONHUB_VERSION__ : status.version,
      env,
      ownedDevicePairings,
      vaultPluginProposals,
      resolvedProposalIds: resolvedProposals,
      resolvedSettingIds: resolvedSettings,
      resolvedChallengeIds,
      dismissedPairingIds: localDismissedPairings,
      dismissedRecoverySignatures: dismissedSignatures,
      dismissedAdvisoryIds,
      manualTakeoverProfile: manualTakeover,
      nowMs: nowTick,
    });
  }, [
    providedNotifications,
    approvals,
    proposals,
    settingProposals,
    challenges,
    profiles,
    nodes,
    status,
    env,
    ownedDevicePairings,
    vaultPluginProposals,
    resolvedProposals,
    resolvedSettings,
    resolvedChallengeIds,
    localDismissedPairings,
    dismissedSignatures,
    dismissedAdvisoryIds,
    manualTakeover,
    nowTick,
  ]);

  const {
    challenges: pendingChallenges,
    outdatedNodes,
    updateTargetVersion,
    updateGroupId,
    updateReleaseUrl,
    visibleRecoveries,
    liveRecoveries,
    clearableRecoveries,
    vaultPluginProposals: pendingVaultPlugins,
    ownedDevicePairings: pendingOwnedPairings,
    actionAdvisories,
    infoAdvisories,
    actionableIds: notificationIds,
  } = derivedNotifications;

  const dismissRecovery = (profile: PortalProfile) => {
    // Only actively paused agents or pending interrupted writes are protected from dismissal.
    if (
      getRecoveryNotificationState(profile, nodes, nowTick) === "live" &&
      (profile.recovery?.paused || profile.recovery?.pending)
    ) {
      return;
    }
    const sig = recoverySignature(profile);
    updateDismissedSignatures((prev) => {
      const next = new Set(prev);
      next.add(sig);
      return next;
    });
  };
  const confirmedResolved = status.connected && (
    Object.values(resolvedProposals).some(({item, state}) => state === "saved" &&
      !proposals.some((proposal) => proposal.id === item.id && proposal.status === "pending")) ||
    Object.values(resolvedSettings).some(({item, state}) => state === "saved" &&
      !settingProposals.some((proposal) => proposal.id === item.id && proposal.status === "pending"))
  );
  const dismissAdvisory = (advisory: PortalSystemAdvisory) => {
    if (!advisory.dismissible) return;
    updateDismissedAdvisoryIds((prev) => {
      const next = new Set(prev);
      next.add(advisory.id);
      return next;
    });
  };
  const denyOwnedPairing = async (item: PortalOwnedDevicePairing) => {
    if (!adapter.denyOwnedDevicePairing || denyingPairingId) return;
    setDenyingPairingId(item.id);
    try {
      const res = await adapter.denyOwnedDevicePairing(item.id);
      const status = typeof res?.status === "string" ? res.status : "denied";
      setLocalDismissedPairings((prev) => (prev[item.id] ? prev : { ...prev, [item.id]: true }));
      onDismissOwnedPairing?.(item.id);
      if (status === "approved" || status === "consumed") {
        onNotify?.(
          `Re-pair request for ${item.nodeName} was already approved — revoke this device in Account & Devices if unexpected.`,
          "danger"
        );
      } else if (status === "expired") {
        onNotify?.(`Re-pair request for ${item.nodeName} already expired.`, "info");
      } else {
        onNotify?.(`Denied re-pair request for ${item.nodeName}`, "info");
      }
      onRefresh();
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : "Could not deny pairing request.", "danger");
    } finally {
      setDenyingPairingId(null);
    }
  };
  const dismissibleAdvisories = derivedNotifications.systemAdvisories.filter((item) => item.dismissible);
  const clearAllNotifications = () => {
    // Protect live paused/pending takeovers: only dismiss informational/stale recoveries, dismissible advisories, and confirmed resolved items.
    if (clearableRecoveries.length > 0) {
      updateDismissedSignatures((prev) => {
        const next = new Set(prev);
        for (const profile of clearableRecoveries) {
          next.add(recoverySignature(profile));
        }
        return next;
      });
    }
    if (dismissibleAdvisories.length > 0) {
      updateDismissedAdvisoryIds((prev) => {
        const next = new Set(prev);
        for (const advisory of dismissibleAdvisories) {
          next.add(advisory.id);
        }
        return next;
      });
    }
    if (confirmedResolved) {
      onClearResolved();
    }
  };
  const decideVaultPlugin = async ({ id, nodeId }: PortalVaultPluginProposal, decision: "approve" | "deny") => {
    if (!adapter.decideVaultPluginProposal || vaultPluginDecision) return;
    setVaultPluginDecision(id);
    setVaultPluginError(false);
    try {
      await adapter.decideVaultPluginProposal(id, decision, nodeId);
      setVaultPluginProposals((items) => items.filter((entry) => entry.id !== id));
      onRefresh();
    } catch {
      setVaultPluginError(true);
    } finally {
      setVaultPluginDecision(null);
    }
  };
  const hasClearableNotifications =
    clearableRecoveries.length > 0 || dismissibleAdvisories.length > 0 || confirmedResolved;
  const notificationListId = useId();
  const [notificationsOpen, setNotificationsOpen] = useState(
    visibleRecoveries.length > 0 || notificationIds.length > 0 || Boolean(target.takeover),
  );
  const previousNotificationIdsRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const prev = previousNotificationIdsRef.current;
    const hasNew = notificationIds.some((id) => !prev.has(id));
    if (hasNew || target.takeover) {
      setNotificationsOpen(true);
    } else if (notificationIds.length === 0 && prev.size > 0 && visibleRecoveries.length === 0) {
      setNotificationsOpen(false);
    }
    previousNotificationIdsRef.current = new Set(notificationIds);
  }, [notificationIds, target.takeover, visibleRecoveries.length]);
  const [blockedOpen, setBlockedOpen] = useState(false);
  useLayoutEffect(() => {
    if (highlightId && /^(approval|proposal|setting|challenge|device-pair|advisory):/.test(highlightId)) setNotificationsOpen(true);
    if (highlightId?.startsWith("blocked:")) setBlockedOpen(true);
  }, [highlightId]);

  const canPaginateAudit = typeof adapter.loadAuditPage === "function";
  const snapshotTailCursor = useMemo<PortalAuditCursor | null>(() => {
    const oldest = audit.length > 0 ? audit[audit.length - 1] : undefined;
    return oldest ? { ts: oldest.ts, id: oldest.id } : null;
  }, [audit]);
  const snapshotLikelyTruncated = canPaginateAudit && audit.length >= AUDIT_SNAPSHOT_WINDOW;

  const filteredSnapshotAudit = useMemo(
    () => audit.filter((row) => auditFilter === "all" || auditDecision(row.decision) === auditFilter),
    [audit, auditFilter],
  );

  const historyMatchesFilter = auditHistory.initialized && auditHistory.filter === auditFilter;
  const hasMoreAudit = canPaginateAudit
    ? (historyMatchesFilter ? auditHistory.hasMore : snapshotLikelyTruncated)
    : false;
  const nextAuditCursor = historyMatchesFilter ? auditHistory.nextCursor : snapshotTailCursor;

  const filteredAudit = useMemo(() => {
    if (!showAllAudit || !historyMatchesFilter || auditHistory.entries.length === 0) {
      return filteredSnapshotAudit;
    }
    const seen = new Set<string>();
    const merged: PortalAuditEvent[] = [];
    for (const row of filteredSnapshotAudit) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      merged.push(row);
    }
    for (const row of auditHistory.entries) {
      if (seen.has(row.id)) continue;
      seen.add(row.id);
      merged.push(row);
    }
    return merged;
  }, [showAllAudit, historyMatchesFilter, auditHistory.entries, filteredSnapshotAudit]);

  const resetAuditHistory = useCallback((nextFilter: PortalAuditFilter) => {
    auditAbortRef.current?.abort();
    auditAbortRef.current = null;
    auditInFlightRef.current = false;
    setAuditLoadingMore(false);
    setAuditLoadError(null);
    setAuditHistory({
      filter: nextFilter,
      entries: [],
      nextCursor: null,
      hasMore: false,
      initialized: false,
    });
  }, []);

  useEffect(() => {
    return () => {
      auditAbortRef.current?.abort();
      auditAbortRef.current = null;
    };
  }, []);

  const loadMoreAudit = useCallback(async () => {
    if (!adapter.loadAuditPage || auditInFlightRef.current || !hasMoreAudit) return;
    const cursor = nextAuditCursor;
    if (!cursor) {
      setAuditHistory((prev) => ({
        filter: auditFilter,
        entries: prev.filter === auditFilter ? prev.entries : [],
        nextCursor: null,
        hasMore: false,
        initialized: true,
      }));
      return;
    }
    auditAbortRef.current?.abort();
    const controller = new AbortController();
    auditAbortRef.current = controller;
    auditInFlightRef.current = true;
    setAuditLoadingMore(true);
    setAuditLoadError(null);
    const activeFilter = auditFilter;
    try {
      const page = await adapter.loadAuditPage({
        limit: AUDIT_PAGE_SIZE,
        cursor,
        filter: activeFilter,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setAuditHistory((prev) => {
        const existing = prev.filter === activeFilter ? prev.entries : [];
        const seen = new Set(existing.map((item) => item.id));
        const appended = page.entries.filter((item) => !seen.has(item.id));
        return {
          filter: activeFilter,
          entries: appended.length > 0 ? [...existing, ...appended] : existing,
          nextCursor: page.nextCursor,
          hasMore: page.hasMore,
          initialized: true,
        };
      });
    } catch {
      if (controller.signal.aborted) return;
      setAuditLoadError("Could not load older activity.");
    } finally {
      if (auditAbortRef.current === controller) {
        auditAbortRef.current = null;
      }
      auditInFlightRef.current = false;
      setAuditLoadingMore(false);
    }
  }, [adapter, auditFilter, hasMoreAudit, nextAuditCursor]);

  const loadMoreAuditRef = useRef<() => Promise<void>>(() => Promise.resolve());
  loadMoreAuditRef.current = loadMoreAudit;

  useEffect(() => {
    if (!showAllAudit || !hasMoreAudit || auditLoadError || !canPaginateAudit) {
      return;
    }
    const sentinel = auditSentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          void loadMoreAuditRef.current();
        }
      },
      {
        root: auditListRef.current,
        rootMargin: "160px 0px",
      },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [showAllAudit, hasMoreAudit, auditLoadError, canPaginateAudit, auditFilter]);

  useEffect(() => {
    if (auditFilter === "all") return;
    if (typeof auditCounts?.[auditFilter] === "number") return;
    if (!snapshotLikelyTruncated || typeof adapter.countAuditFilter !== "function") return;
    let cancelled = false;
    void adapter.countAuditFilter(auditFilter).then((count) => {
      if (!cancelled && typeof count === "number") {
        setRemoteFilterCounts((prev) => (prev[auditFilter] === count ? prev : { ...prev, [auditFilter]: count }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [adapter, auditFilter, auditCounts, snapshotLikelyTruncated]);

  const knownAuditTotal = auditCounts?.[auditFilter] ?? remoteFilterCounts[auditFilter];
  const badgeRawCount =
    typeof knownAuditTotal === "number"
      ? Math.max(knownAuditTotal, filteredAudit.length)
      : filteredAudit.length;
  const badgeUnknownMore = typeof knownAuditTotal === "number" ? false : hasMoreAudit;
  const auditCountBadge = formatCompactCount(badgeRawCount, badgeUnknownMore);
  const auditCountTitle = `${badgeRawCount.toLocaleString()}${badgeUnknownMore ? "+" : ""} ${
    badgeRawCount === 1 ? "event" : "events"
  }`;

  /* Goal-gradient setup progress for unpaired empty state. */
  const step1Done = true;
  const step2Done = mode === "local" ? profiles.length > 0 : nodes.length > 0;
  const step3Done = policies.some((p) => !p.revokedAt) || profileDomains.length > 0;
  const step4Done = clients.some((c) => !c.revokedAt);
  const completedSteps = [step1Done, step2Done, step3Done, step4Done].filter(Boolean).length;
  const activeLaunchCmd = mode === "cloud" ? loginCommand(env, cmdVariant === "npx") : "hansonhub up";
  const activeLaunchPrompt = buildCommandAgentPrompt(
    "Help me pair the intended device with HansOnHub.",
    activeLaunchCmd,
  );

  const handleCreateProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!onCreateLocalProfile || !newProfileName.trim()) return;
    await onCreateLocalProfile(newProfileName.trim());
    setNewProfileName("");
  };

  /* Render a compact setting-proposal row inside Device requests or Other requests disclosures. */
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
        <div className="pending-row-info" title={item.reason || undefined}>
          <div className="site-origin-line">
            <strong>{settingLabel}</strong>
            {renderInlineStatus(resolved?.state)}
            <span className="badge is-muted">Turn {item.requestedValue ? "On" : "Off"}</span>
            <NotificationAge timestamp={item.createdAt} nowMs={nowTick} />
            {expiry && <span className="muted-tag">{expiry}</span>}
          </div>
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

  const urgentChallenges = pendingChallenges.filter((challenge) => challenge.kind !== "auto_launch");
  const systemRequests = pendingChallenges.filter((challenge) => challenge.kind === "auto_launch");
  const hasUrgentTier = derivedNotifications.counts.hasUrgent;
  const hasProfilePendingRequests = profiles.some((profile) => {
    const pKey = makeProfileKey(profile.nodeId, profile.id);
    return (
      (ownershipBuckets.approvalsByProfile.get(pKey)?.length ?? 0) > 0 ||
      (!profile.isProtected && (ownershipBuckets.proposalsByProfile.get(pKey)?.length ?? 0) > 0)
    );
  });
  const triggerSingleNodeUpdate = async (nodeId: string) => {
    if (!adapter.triggerNodeUpdate) {
      onCopyCommand("hansonhub update", "update command");
      return;
    }
    setUpdatingNodes((prev) => ({ ...prev, [nodeId]: true }));
    try {
      const result = await adapter.triggerNodeUpdate(nodeId);
      setUpdateResults((prev) => ({ ...prev, [nodeId]: result }));
      if (result.restarting) {
        onNotify?.("Update installed — restarting device daemon…", "good");
        window.setTimeout(() => void onRefresh(), 3500);
      } else if (result.status === "up_to_date") {
        onNotify?.(result.message || "Device is already up to date.", "good");
        void onRefresh();
      } else if (result.status === "managed_externally") {
        onNotify?.(result.message, "info");
      } else if (!result.ok) {
        onNotify?.(result.message || "Update could not complete.", "danger");
      }
    } catch {
      const fallback: PortalNodeUpdateResult = {
        ok: false,
        status: "error",
        updateCommand: "hansonhub update",
        message: "Could not trigger remote update. Run hansonhub update on the device.",
      };
      setUpdateResults((prev) => ({ ...prev, [nodeId]: fallback }));
      onNotify?.(fallback.message, "danger");
    } finally {
      setUpdatingNodes((prev) => ({ ...prev, [nodeId]: false }));
    }
  };

  const triggerAllNodeUpdates = async () => {
    const targets = outdatedNodes.filter((item) => item.status === "online");
    if (targets.length === 0) return;
    setUpdatesExpanded(true);
    await Promise.all(targets.map((item) => triggerSingleNodeUpdate(item.nodeId)));
  };

  const hasRequestsTier =
    systemRequests.length > 0 ||
    pendingOwnedPairings.length > 0 ||
    actionAdvisories.length > 0 ||
    derivedNotifications.providerIssues.length > 0 ||
    outdatedNodes.length > 0 ||
    pendingVaultPlugins.length > 0 ||
    hasProfilePendingRequests ||
    ownershipBuckets.otherSettings.length > 0 ||
    ownershipBuckets.otherProposals.length > 0 ||
    ownershipBuckets.otherApprovals.length > 0;
  const showTierHeaders =
    [hasUrgentTier, hasRequestsTier, infoAdvisories.length > 0, clearableRecoveries.length > 0].filter(Boolean).length > 1;

  const renderAdvisoryRow = (advisory: PortalSystemAdvisory) => {
    const isSyncNotice = advisory.kind === "sync_warning" || advisory.kind === "runtime_warning";
    return (
    <div
      key={advisory.id}
      data-focus-id={advisory.id}
      className={
        [
          "line-row notif-advisory-row",
          isSyncNotice ? "is-sync-notice" : "",
          highlightId === advisory.id ? "is-search-highlight" : "",
        ].filter(Boolean).join(" ")
      }
    >
      <div className="person notif-advisory-body">
        {isSyncNotice && (
          <span className="notif-advisory-icon" aria-hidden="true">
            <PortalIcon name="alert" size={14} />
          </span>
        )}
        <div className="notif-advisory-copy">
          <strong>{advisory.title}</strong>
          <small>{advisory.message}</small>
        </div>
      </div>
      <div className="notif-card-actions">
        {advisory.kind === "sync_warning" && (
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={onRefresh}
          >
            Retry
          </button>
        )}
        {advisory.copyCommand && (
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() => onCopyCommand(advisory.copyCommand!, advisory.copyLabel ?? "command")}
          >
            Copy command
          </button>
        )}
        {advisory.externalUrl && (
          <a
            className="btn-ghost btn-sm"
            href={advisory.externalUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Release
          </a>
        )}
        {advisory.actionTarget && advisory.actionLabel && (
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() =>
              navigate(
                advisory.actionTarget!.page,
                advisory.actionTarget!.section,
                advisory.actionTarget!.device,
              )
            }
          >
            {advisory.actionLabel}
          </button>
        )}
        {advisory.dismissible && (
          <button
            type="button"
            className="icon-btn notif-dismiss"
            aria-label={`Dismiss ${advisory.title}`}
            title="Dismiss"
            onClick={() => dismissAdvisory(advisory)}
          >
            <PortalIcon name="close" size={13} />
          </button>
        )}
      </div>
    </div>
    );
  };

  /* Compact disclosure for account-level or unowned/ambiguous pending requests. */
  const lane = resolvePortalLaneLabel(env);
  const notifications = (
    <div className="panel-card workspace-notifications">
      <div className="notif-header">
        <button type="button" className="notif-toggle" aria-expanded={notificationsOpen}
          aria-controls={notificationListId} onClick={() => setNotificationsOpen(open => !open)}>
          <span className="disclosure-title-inline">
            <strong>Notifications</strong>
            <span
              className={
                notificationIds.length > 0
                  ? hasUrgentTier
                    ? "notif-count is-urgent tabular-nums"
                    : "notif-count tabular-nums"
                  : "notif-count is-empty tabular-nums"
              }
            >
              {status.notificationSyncWarning && !notificationIds.length ? "—" : notificationIds.length}
            </span>
            {liveRecoveries.length > 0 && (
              <span className="notif-active-pill tabular-nums">
                {liveRecoveries.length} active
              </span>
            )}
          </span>
          <PortalIcon name="chevronDown" size={15} className="disclosure-caret" />
        </button>
        <div className="notif-header-right">
          {onToggleBrowserAlerts && browserAlertsPermission !== "unsupported" && (
            <button
              type="button"
              className={
                browserAlertsEnabled
                  ? "notif-alert-toggle is-on"
                  : browserAlertsPermission === "denied"
                    ? "notif-alert-toggle is-blocked"
                    : "notif-alert-toggle"
              }
              aria-pressed={browserAlertsEnabled}
              aria-label={browserAlertsEnabled ? "Disable browser alerts" : "Enable browser alerts"}
              title={
                browserAlertsEnabled
                  ? "Desktop & chime alerts active"
                  : browserAlertsPermission === "denied"
                    ? "Notifications blocked in browser settings"
                    : "Enable instant browser & chime alerts"
              }
              onClick={onToggleBrowserAlerts}
            >
              <PortalIcon name={browserAlertsEnabled ? "bell" : "bellOff"} size={12} />
              <span>
                {browserAlertsEnabled
                  ? "Alerts on"
                  : browserAlertsPermission === "denied"
                    ? "Alerts blocked"
                    : "Browser alerts"}
              </span>
            </button>
          )}
          {hasClearableNotifications && (
            <button
              type="button"
              className="btn-ghost btn-sm notif-clear-all"
              disabled={readOnly}
              onClick={clearAllNotifications}
            >
              Clear all
            </button>
          )}
        </div>
      </div>
      <SessionIcons label="Watch active sessions" />
      <div id={notificationListId} hidden={!notificationsOpen}>
        <fieldset disabled={readOnly} className="workspace-guard disclosure-body">
          {vaultPluginError && (
            <p className="inline-notice is-danger" role="alert">
              The local adapter could not be authorized. Request fresh review.
            </p>
          )}
          {showTierHeaders && hasUrgentTier && (
            <div className="notif-tier-label is-urgent">
              <span className="notif-tier-dot" aria-hidden="true" />
              <span>Needs you now</span>
            </div>
          )}
          {/* Urgency 1: Live paused/pending takeovers (online + unexpired or pending write) */}
          {liveRecoveries.map((profile) => {
            const isTarget = Boolean(target.takeover && manualTakeover === profile);
            const isLockedLive = Boolean(profile.recovery?.paused || profile.recovery?.pending);
            return (
              <Recovery
                key={makeProfileKey(profile.nodeId, profile.id)}
                {...{ adapter, clients, nodes, policies }}
                profiles={[profile]}
                focus={profile.id}
                manual={isTarget ? profile.id : undefined}
                autoStart={isTarget && Boolean(target.takeover)}
                handoffId={isTarget ? target.takeoverHandoffId : undefined}
                refresh={onRefresh}
                nowMs={nowTick}
                onDismiss={isLockedLive ? undefined : () => dismissRecovery(profile)}
              />
            );
          })}
          {/* Urgency 1b: Live interactive challenges (OTP / Push / QR / Payments / Account Select) */}
          <LiveChallengeBanner
            challenges={urgentChallenges}
            nowMs={nowTick}
            adapter={adapter}
            formatClientName={formatClientName}
            highlightId={highlightId}
            onRefresh={onRefresh}
            onChallengeResolved={markChallengeResolved}
            onOpenTakeover={(challenge) => {
              if (!challenge.nodeId) return;
              setSignInHandoff({ profileKey: makeProfileKey(challenge.nodeId, challenge.profileId), id: challenge.id });
            }}
            onNotify={onNotify}
          />
          {showTierHeaders && hasRequestsTier && (
            <div className="notif-tier-label">
              <span>Approvals &amp; requests</span>
            </div>
          )}
          {/* Urgency 2: Approvals and requests */}
          <LiveChallengeBanner
            challenges={systemRequests}
            nowMs={nowTick}
            adapter={adapter}
            formatClientName={formatClientName}
            highlightId={highlightId}
            onRefresh={onRefresh}
            onChallengeResolved={markChallengeResolved}
            onNotify={onNotify}
          />
          {pendingOwnedPairings.map((item) => {
            const expiry = formatExpiry(item.expiresAt);
            const isDenying = denyingPairingId === item.id;
            return (
              <div
                key={item.id}
                data-focus-id={`device-pair:${item.id}`}
                className={
                  highlightId === `device-pair:${item.id}`
                    ? "pending-row is-search-highlight"
                    : "pending-row"
                }
              >
                <div className="pending-row-info">
                  <div className="site-origin-line">
                    <OsIdentityIcon platform={item.platform} size={14} decorative />
                    <strong>Re-pair request · {item.nodeName}</strong>
                    <NotificationAge timestamp={item.createdAt} nowMs={nowTick} />
                    {item.codeHint && <span className="badge is-muted mono">{item.codeHint}</span>}
                    {expiry && <span className="muted-tag">{expiry}</span>}
                  </div>
                  <div className="muted-tag">
                    {[
                      item.nodeId,
                      item.clientGeo || item.clientIp,
                      `v${item.daemonVersion}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}{" "}
                    — confirm the 8-character code shown in your terminal.
                  </div>
                </div>
                <div className="row-actions">
                  {adapter.denyOwnedDevicePairing && (
                    <button
                      type="button"
                      className="btn-secondary btn-sm"
                      disabled={isDenying}
                      onClick={() => void denyOwnedPairing(item)}
                    >
                      {isDenying ? "Denying…" : "Deny"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-primary btn-sm"
                    disabled={isDenying}
                    onClick={() => navigate("pair")}
                  >
                    Enter code
                  </button>
                </div>
              </div>
            );
          })}
          {actionAdvisories.map(renderAdvisoryRow)}
          {outdatedNodes.length > 0 && updateTargetVersion && updateGroupId && (
            outdatedNodes.length === 1 ? (() => {
              const item = outdatedNodes[0]!;
              const isUpdating = Boolean(updatingNodes[item.nodeId]);
              const res = updateResults[item.nodeId];
              const isOffline = item.status !== "online";
              return (
                <div className="notif-update-card" data-focus-id={updateGroupId}>
                  <div className="line-row notif-provider-row notif-update-row">
                    <div className="notif-provider-identity">
                      <span className="icon-bay" aria-hidden="true">
                        <BrandMark size={16} />
                      </span>
                      <div className="notif-update-copy">
                        <div className="notif-update-title-inline">
                          <OsIdentityIcon platform={item.platform} size={13} decorative />
                          <strong>{item.nodeName}</strong>
                        </div>
                        <small className="notif-version-delta mono">
                          {formatVersionDelta(item.currentVersion, item.targetVersion)}
                        </small>
                      </div>
                    </div>
                    <div className="notif-card-actions">
                      {isOffline ? (
                        <span className="notif-state-pill is-offline">Offline</span>
                      ) : (
                        <button
                          type="button"
                          className="btn-primary btn-sm"
                          disabled={isUpdating || readOnly}
                          onClick={() => void triggerSingleNodeUpdate(item.nodeId)}
                        >
                          {isUpdating ? "Checking…" : res?.restarting ? "Restarting…" : "How to update"}
                        </button>
                      )}
                      <button
                        type="button"
                        className="icon-btn notif-dismiss"
                        aria-label={`Dismiss daemon update v${updateTargetVersion}`}
                        title="Dismiss"
                        onClick={() =>
                          updateDismissedAdvisoryIds((prev) => new Set([...prev, updateGroupId]))
                        }
                      >
                        <PortalIcon name="close" size={13} />
                      </button>
                    </div>
                  </div>
                  {res && (
                    <div className="notif-update-feedback">
                      <small>{res.message}</small>
                      {res.updateCommand && (res.status === "managed_externally" || !res.ok) && (
                        <button
                          type="button"
                          className="btn-secondary btn-sm"
                          onClick={() => onCopyCommand(res.updateCommand!, "update command")}
                        >
                          <PortalIcon name="copy" size={12} />
                          <span>Copy</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })() : (() => {
              const onlineTargets = outdatedNodes.filter((item) => item.status === "online");
              const anyUpdating = outdatedNodes.some((item) => updatingNodes[item.nodeId]);
              return (
                <div className="notif-update-card is-multi" data-focus-id={updateGroupId}>
                  <div className="line-row notif-provider-row notif-update-row">
                    <button
                      type="button"
                      className="notif-update-toggle"
                      aria-expanded={updatesExpanded}
                      onClick={() => setUpdatesExpanded((prev) => !prev)}
                    >
                      <span className="icon-bay" aria-hidden="true">
                        <BrandMark size={16} />
                      </span>
                      <div className="notif-update-copy">
                        <div className="notif-update-title-inline">
                          <strong>{outdatedNodes.length} updates</strong>
                          <PortalIcon
                            name="chevronDown"
                            size={13}
                            className={updatesExpanded ? "disclosure-caret is-open" : "disclosure-caret"}
                          />
                        </div>
                        <small className="notif-version-delta mono">
                          → v{updateTargetVersion}
                        </small>
                      </div>
                    </button>
                    <div className="notif-card-actions">
                      <button
                        type="button"
                        className="btn-primary btn-sm"
                        disabled={anyUpdating || onlineTargets.length === 0 || readOnly}
                        onClick={() => void triggerAllNodeUpdates()}
                      >
                        {anyUpdating ? "Checking…" : "Check all"}
                      </button>
                      <button
                        type="button"
                        className="icon-btn notif-dismiss"
                        aria-label={`Dismiss daemon updates to v${updateTargetVersion}`}
                        title="Dismiss"
                        onClick={() =>
                          updateDismissedAdvisoryIds((prev) => new Set([...prev, updateGroupId]))
                        }
                      >
                        <PortalIcon name="close" size={13} />
                      </button>
                    </div>
                  </div>
                  {updatesExpanded && (
                    <div className="notif-update-list" role="list" aria-label="Outdated devices">
                      {outdatedNodes.map((item) => {
                        const isUpdating = Boolean(updatingNodes[item.nodeId]);
                        const res = updateResults[item.nodeId];
                        const isOffline = item.status !== "online";
                        return (
                          <div key={item.nodeId} className="notif-update-device" role="listitem">
                            <div className="notif-update-device-row">
                              <div className="notif-update-device-info">
                                <span className="policy-profile-device">
                                  <OsIdentityIcon platform={item.platform} size={12} decorative />
                                  <span>{item.nodeName}</span>
                                </span>
                                <small className="notif-version-delta mono">
                                  v{item.currentVersion} → v{item.targetVersion}
                                </small>
                              </div>
                              {isOffline ? (
                                <span className="notif-state-pill is-offline">Offline</span>
                              ) : (
                                <button
                                  type="button"
                                  className="btn-secondary btn-sm"
                                  disabled={isUpdating || readOnly}
                                  onClick={() => void triggerSingleNodeUpdate(item.nodeId)}
                                >
                                  {isUpdating ? "Checking…" : res?.restarting ? "Restarting…" : "How to update"}
                                </button>
                              )}
                            </div>
                            {res && (
                              <div className="notif-update-feedback is-nested">
                                <small>{res.message}</small>
                                {res.updateCommand && (res.status === "managed_externally" || !res.ok) && (
                                  <button
                                    type="button"
                                    className="btn-ghost btn-sm"
                                    onClick={() => onCopyCommand(res.updateCommand!, "update command")}
                                  >
                                    <PortalIcon name="copy" size={12} />
                                    <span>Copy</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                      {updateReleaseUrl && (
                        <a
                          className="notif-update-release-link"
                          href={updateReleaseUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          View release notes
                        </a>
                      )}
                    </div>
                  )}
                </div>
              );
            })()
          )}
          {derivedNotifications.providerIssues.map((issue) => {
            const issueNode = nodeById.get(issue.nodeId);
            return (
              <div className="line-row notif-provider-row" key={issue.focusId}>
                <div className="notif-provider-identity">
                  <span className="icon-bay" aria-hidden="true">
                    <VaultIdentityIcon vaultId={issue.id} decorative />
                  </span>
                  <div className="person">
                    <div className="notif-provider-title">
                      <strong>{providerLabels[issue.id]}</strong>
                      {issueNode?.name && (
                        <span className="policy-profile-device">
                          <OsIdentityIcon platform={issueNode.platform} size={12} decorative />
                          <span>{issueNode.name}</span>
                        </span>
                      )}
                    </div>
                    <small>{providerActions[issue.reason]}</small>
                  </div>
                </div>
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => navigate("account", "vault-detail-" + issue.id, issue.nodeId)}
                >
                  Review
                </button>
              </div>
            );
          })}
          {pendingVaultPlugins.map((item) => (
            <div key={item.id} className="pending-row">
              <div className="pending-row-info">
                <div className="site-origin-line">
                  <strong>Use local vault adapter {item.adapterId.slice(0, 8)}</strong>
                  <NotificationAge timestamp={item.createdAt} nowMs={nowTick} />
                </div>
                <div>{formatClientName(item.clientId)} · {resolveProfileFromIndex(profileIndex, item.nodeId, item.profileId)?.name ?? item.profileId} · {item.origin}</div>
                <div className="muted-tag">{item.nodeId ? nodeById.get(item.nodeId)?.name ?? item.nodeId : "This device"} only. Expires shortly. Your Secrets & sign-in setting governs each fill.</div>
              </div>
              <div className="row-actions">
                <button type="button" className="btn-secondary btn-sm" disabled={vaultPluginDecision !== null}
                  onClick={() => void decideVaultPlugin(item, "deny")}>Deny</button>
                <button type="button" className="btn-primary btn-sm" disabled={vaultPluginDecision !== null}
                  onClick={() => void decideVaultPlugin(item, "approve")}>Approve</button>
              </div>
            </div>
          ))}
          {profiles.map((profile) => {
            const pKey = makeProfileKey(profile.nodeId, profile.id);
            const pendingApprovals = ownershipBuckets.approvalsByProfile.get(pKey) ?? [];
            const visibleProposals = profile.isProtected ? [] : (ownershipBuckets.proposalsByProfile.get(pKey) ?? []);
            return pendingApprovals.length || visibleProposals.length ? (
              <section key={pKey} aria-label={profile.name}>
                <h3 className="hub-section-kicker">{profile.name}</h3>
                <ProfilePolicies
                  {...{ adapter, mode, profile, clients, highlightId, rowSaveStates, resolvedProposals,
                    decidingApprovals, formatClientName, onClearResolved, onSelectSiteMode, onCustomizeSite,
                    onDecideProposalTier, onDecideApproval, pendingApprovals, visibleProposals }}
                  activeTab="pending"
                  nowMs={nowTick}
                  siteRows={[]}
                  resolvedInProfileCount={0}
                />
              </section>
            ) : null;
          })}
          {notificationIds.length === 0 && visibleRecoveries.length === 0 && infoAdvisories.length === 0 && (
            <div className="notif-empty-state">
              {(mode === "local" || nodes.some(n => n.status === "online")) && <PortalIcon name="check" size={14} className="good-icon" />}
              <span>{mode === "local" ? "You’re all caught up."
                : !nodes.length ? `No devices paired with ${lane}.`
                : status.paused || nodes.every(n => n.status === "paused") ? "Resume devices to receive live alerts."
                : nodes.some(n => n.status === "online") ? `No pending notifications on ${lane}.`
                : "No pending requests. Live alerts resume when a device reconnects."}</span>
            </div>
          )}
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
                  className={resolved ? "notif-card is-policy pending-row is-policy-card is-resolved" : "notif-card is-policy pending-row is-policy-card"}
                >
                  <div className="notif-card-top">
                    <div className="needs-you-title-row">
                      <strong>Policy</strong>
                      <span className="needs-you-sep" aria-hidden="true">·</span>
                      <ClientBadge client={formatClientName(item.clientId)} size="xs" />
                    </div>
                    <div className="notif-card-top-meta">
                      {renderInlineStatus(resolved?.state)}
                      <NotificationAge timestamp={item.createdAt} nowMs={nowTick} />
                      <span className="badge is-muted">Requested: {formatTierLabel(item.requestedTier)}</span>
                      {expiry && <span className="muted-tag">{expiry}</span>}
                    </div>
                  </div>
                  <div className="notif-divider" aria-hidden="true" />
                  <div className="notif-card-body is-stacked">
                    <div className="pending-row-info">
                      <div className="site-origin-line">
                        <SiteFavicon originOrHost={item.origin} mode={mode} size={14} className="site-favicon-inline" />
                        <strong className="mono">{formatHost(item.origin)}</strong>
                      </div>
                      {item.reason && (
                        <p className="pending-reason">{item.reason}</p>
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
                      <PolicyRequestActions
                        proposal={item}
                        onDeny={() => onDecideProposalTier(item, "deny")}
                        onApprove={(nextMode) => onDecideProposalTier(item, nextMode)}
                      />
                    )}
                  </div>
                </div>
              );
            })}
            {ownershipBuckets.otherApprovals.map((item) => {
              const isWorking = Boolean(decidingApprovals[item.id]);
              return (
                <div
                  key={item.id}
                  data-focus-id={`approval:${item.id}`}
                  role="listitem"
                  className="notif-card is-policy pending-row is-approval-card"
                >
                  <div className="notif-card-top">
                    <div className="needs-you-title-row">
                      <strong>Approval</strong>
                      <span className="needs-you-sep" aria-hidden="true">·</span>
                      <ClientBadge client={formatClientName(item.clientId)} size="xs" />
                    </div>
                    <div className="notif-card-top-meta">
                      <NotificationAge timestamp={item.createdAt} nowMs={nowTick} />
                      <span className="badge is-warn">{(item.actionType || "action").replaceAll("_", " ")}</span>
                    </div>
                  </div>
                  <div className="notif-divider" aria-hidden="true" />
                  <div className="notif-card-body is-stacked">
                    <div className="pending-row-info">
                      <div className="site-origin-line">
                        <SiteFavicon originOrHost={item.origin} mode={mode} size={14} className="site-favicon-inline" />
                        <strong className="mono">{formatHost(item.origin)}</strong>
                      </div>
                      {item.targetSummary && (
                        <p className="pending-reason">{item.targetSummary}</p>
                      )}
                    </div>
                    <WorkflowApproval
                      item={item}
                      adapter={adapter}
                      isWorking={isWorking}
                      onDecideApproval={onDecideApproval}
                    />
                  </div>
                </div>
              );
            })}
          </div>
          {/* Quiet system & device advisories (dismissible individually or via Clear all; no urgent chime) */}
          {showTierHeaders && infoAdvisories.length > 0 && (
            <div className="notif-tier-label is-muted">
              <span>System &amp; devices</span>
            </div>
          )}
          {infoAdvisories.map(renderAdvisoryRow)}
          {/* Urgency 3: Expired, offline, or informational takeover notifications (clearable individually or via Clear all) */}
          {showTierHeaders && clearableRecoveries.length > 0 && (
            <div className="notif-tier-label is-muted">
              <span>Earlier &amp; offline</span>
            </div>
          )}
          {clearableRecoveries.map((profile) => {
            const isTarget = Boolean(target.takeover && manualTakeover === profile);
            return (
              <Recovery
                key={makeProfileKey(profile.nodeId, profile.id)}
                {...{ adapter, clients, nodes, policies }}
                profiles={[profile]}
                focus={profile.id}
                manual={profile.id}
                autoStart={isTarget && Boolean(target.takeover)}
                handoffId={isTarget ? target.takeoverHandoffId : undefined}
                refresh={onRefresh}
                nowMs={nowTick}
                onDismiss={() => dismissRecovery(profile)}
              />
            );
          })}
        </fieldset>
      </div>
    </div>
  );

  const blockedSuggestions = (ownershipBuckets.otherBlocked.length > 0 || ownershipBuckets.blockedByProfile.size > 0) && (
    <details
      className="disclosure-card"
      open={blockedOpen}
      onToggle={(event) => setBlockedOpen(event.currentTarget.open)}
    >
      <summary className="disclosure-summary"><strong>Blocked sites</strong></summary>
      <div className="pending-list" role="list">
            {[...ownershipBuckets.otherBlocked, ...Array.from(ownershipBuckets.blockedByProfile.values()).flat()].filter((item) => !isProtectedRequest(item)).map((item) => {
              const key = makeBlockedKey(item);
              const resolved = resolvedBlocked[key];
              return (
                <div key={key} data-focus-id={`blocked:${key}`} role="listitem" className="pending-row">
                  <div className="pending-row-info">
                    <div className="site-origin-line">
                      <SiteFavicon originOrHost={item.origin} mode={mode} size={14} className="icon-bay is-sm" />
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
    </details>
  );

  if (mode === "cloud" && !profiles.length && nodes.some(node => node.status !== "revoked")) {
    return (
      <div className="page-stack">
        <PageHeading title="Workspace &amp; Policies" />
        {notifications}
        <OperatorPassCard {...{ mode, env, account, status, nodes, clients, navigate }} onEditAccount={onOpenAccount} />
        <section className="panel-card">
          <p className="card-sub">No browser profiles have synced with {lane} yet.</p>
          <button className="link-action" onClick={() => navigate("account", "devices")}>View devices</button>
        </section>
      </div>
    );
  }

  if (profiles.length === 0) {
    return (
      <div className="page-stack">
        <PageHeading title="Workspace &amp; Policies" />
        {notifications}
        {blockedSuggestions && <fieldset className="workspace-guard" disabled={readOnly}>{blockedSuggestions}</fieldset>}

        <section className="profiles-launch-stage" aria-label="Operator pass and local launch">
          <OperatorPassCard
            env={env}
            mode={mode}
            account={account}
            status={status}
            nodes={nodes}
            clients={clients}
            navigate={navigate}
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
                    ? <>Pair a device with {lane} to sync profiles. Pairing replaces the current connection. <OtherPortalLink env={env} /></>
                    : "Create or load a local browser profile to manage domain permissions."}
                </p>
              </div>
              {mode === "cloud" && (
                <SegmentedControl
                  className="launch-format-seg"
                  ariaLabel="Launch command format"
                  role="tablist"
                  display="text-only"
                  size="sm"
                  value={cmdVariant}
                  onChange={setCmdVariant}
                  options={[
                    { value: "pair", label: "CLI", tone: "accent" },
                    { value: "npx", label: "npx", tone: "accent" },
                    { value: "prompt", label: "Agent prompt", tone: "accent" },
                  ]}
                />
              )}
            </div>

            {mode === "cloud" ? (
              cmdVariant === "prompt" ? (
                <div key="prompt" className="code-well mcp-prompt-well portal-swap-in">
                  <AgentPromptPreview
                    lead="Help me pair the intended device with HansOnHub:"
                    steps={[
                      {
                        title: "Verify target",
                        body: "Confirm the device and check its existing pairing. Ask before switching accounts or environments.",
                      },
                      {
                        title: "Run command",
                        body: <code className="prompt-inline-code">{activeLaunchCmd}</code>,
                      },
                      {
                        title: "Guardrails",
                        body: "Ask before changing permissions. Keep credentials and tokens out of chat.",
                      },
                    ]}
                  />
                  <div className="code-well-actions launch-prompt-actions">
                    <button type="button" className="btn-secondary btn-sm" onClick={onOpenConnectClient}>
                      <PortalIcon name="terminal" size={14} />
                      <span>Connect AI client</span>
                    </button>
                    <button
                      type="button"
                      className="btn-primary btn-sm copy-corner"
                      onClick={() => onCopyCommand(activeLaunchPrompt, "HansOnHub launch agent prompt")}
                    >
                      <PortalIcon name="copy" size={14} />
                      <span>Copy prompt</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div key={cmdVariant} className="launch-cmd-box portal-swap-in">
                  <div className="launch-cmd-line">
                    <span className="launch-prompt-glyph mono" aria-hidden="true">
                      $
                    </span>
                    <code className="mono">{activeLaunchCmd}</code>
                  </div>
                  <div className="launch-cmd-actions">
                    <CommandSetupActions command={activeLaunchCmd} label="HansOnHub launch"
                      action="Help me pair the intended device with HansOnHub." onCopy={onCopyCommand} />
                    <button type="button" className="btn-secondary btn-sm" onClick={onOpenConnectClient}>
                      <PortalIcon name="terminal" size={14} />
                      <span>Connect AI client</span>
                    </button>
                  </div>
                </div>
              )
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
              <svg className="progress-svg" viewBox="0 0 100 4" preserveAspectRatio="none" aria-hidden="true">
                <rect x="0" y="0" width="100" height="4" rx="2" className="progress-track" />
                <rect x="0" y="0" width={completedSteps * 25} height="4" rx="2" className="progress-fill" />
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
                    mode === "cloud" ? onCopyCommand(activeLaunchCmd, "launch command") : onOpenAccount()
                  }
                >
                  <span className="step-check" aria-hidden="true">
                    {step2Done ? <PortalIcon name="check" size={12} /> : "2"}
                  </span>
                  <span>{mode === "cloud" ? "Launch on device" : "Load profile"}</span>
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
              <p className="card-sub">Explore sample permissions before pairing your device.</p>
            </div>
            {mode === "cloud" && (
              <CommandSetupActions command={activeLaunchCmd} label="HansOnHub launch"
                action="Help me pair the intended device with HansOnHub." onCopy={onCopyCommand} />
            )}
          </div>

          <div className="site-list" role="list">
            {SAMPLE_PREVIEW_SITES.map((item) => {
              const modeVal = previewModes[item.origin] ?? item.defaultMode;
              return (
                <div key={item.origin} className="site-row is-preview-row" role="listitem">
                  <div className="site-identity">
                    <SiteFavicon originOrHost={item.origin} mode={mode} size={16} className="icon-bay" />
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
                    onChange={(nextMode) => setPreviewModes((prev) => ({ ...prev, [item.origin]: nextMode }))}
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
      <PageHeading title="Workspace &amp; Policies" />
      {notifications}
      {signInHandoff && signInProfile && !signInProfile.isProtected && (
        <Recovery
          key={signInHandoff.id}
          studioOnly
          handoffId={signInHandoff.id}
          {...{ adapter, clients, nodes, policies }}
          profiles={[signInProfile]}
          focus={signInProfile.id}
          refresh={onRefresh}
          onStudioClose={() => setSignInHandoff(null)}
        />
      )}
      {legacyFocusMatches.length > 1 && <p className="empty-inline">
        More than one device has this profile. Open the exact device and profile from Account &amp; Devices.
      </p>}
      <OperatorPassCard
        env={env}
        mode={mode}
        account={account}
        status={status}
        nodes={nodes}
        clients={clients}
        navigate={navigate}
        onEditAccount={onOpenAccount}
      />

      <section id="scope" tabIndex={-1} className="panel-card" aria-label="Hub controls">
        <h2 className="card-title">Scope</h2>
        <ScopePicker
          nodes={nodes.filter((n) => !n.isPeer)}
          profiles={profiles}
          value={selection}
          change={(next) => {
            setSelection(next);
            if (next.profile) onSelectProfileKey(makeProfileKey(next.node, next.profile));
          }}
        />
        <fieldset className="workspace-guard hub-controls-body" disabled={readOnly}>
          <ScopedControls
            readOnly={readOnly}
            {...{ adapter, nodes: nodes.filter((n) => !n.isPeer), profiles, clients, policies, status, selection }}
            onStrictModeChange={setStrictMode}
            refresh={onRefresh}
          />
        </fieldset>
      </section>

      <fieldset id="policies" tabIndex={-1} disabled={readOnly} className="panel-card" aria-label="Policies">
        <div className="line-row">
          <h2 className="card-title">
            Site Policies{" "}
            <span className="badge is-muted">{strictMode ? "Strict · Allowlist" : "Default-open"}</span>
          </h2>
          <button
            className="btn-secondary btn-sm"
            onClick={() =>
              onOpenAddSite(
                selection.level === "hub" ? "" : makeProfileKey(selection.node, selection.profile)
              )
            }
          >
            + Add site
          </button>
        </div>
        {mode === "local" && onCreateLocalProfile && (
          <details className="inline-disclosure">
            <summary className="inline-disclosure-summary">
              <PortalIcon name="plus" size={13} />
              <span>Add browser profile</span>
            </summary>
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
          </details>
        )}
        <div key={`${selection.level}:${selection.node}:${selection.profile}`} className="portal-swap-in">
        {scopedProfiles.map((profile) => {
          const pKey = makeProfileKey(profile.nodeId, profile.id);
          const profileSites = siteRowsByProfileKey.get(pKey) ?? [];
          const ownerNode = profile.nodeId ? nodeById.get(profile.nodeId) : undefined;
          const liveMode = browserMode(profile);
          const statusTone =
            profile.browserRunning
              ? "is-good"
              : profile.healthStatus === "waiting_for_login" || profile.healthStatus === "needs_reauth"
                ? "is-warn"
                : "is-idle";

          return (
            <div className="policy-group" key={pKey} data-focus-id={"profile:" + pKey}>
              <div className="policy-profile-head">
                <div className="policy-profile-title">
                  <span className={`policy-profile-dot ${statusTone}`} aria-hidden="true" />
                  <strong>{profile.name}</strong>
                  {ownerNode?.name && (
                    <span className="policy-profile-device">
                      <OsIdentityIcon platform={ownerNode.platform} size={12} decorative />
                      <span>{ownerNode.name}</span>
                    </span>
                  )}
                  {profile.isProtected && (
                    <span className="badge is-muted">
                      <PortalIcon name="lock" size={11} />
                      Protected
                    </span>
                  )}
                  {liveMode && (
                    <span className="badge is-muted">
                      {liveMode}{profile.tabCount !== undefined && ` · ${profile.tabCount} ${profile.tabCount === 1 ? "tab" : "tabs"}`}
                    </span>
                  )}
                  {profile.streamMode === "watch" && (
                    <span className="badge is-good">Live</span>
                  )}
                </div>
              </div>
              {selection.level === "profile" && profile.browserRunning && !profile.isProtected && (
                <p className="card-sub">
                  {profile.watchHost && `Active site: ${profile.watchHost}. `}
                  Restarting affects every tab. Use a separate profile to run another mode.
                </p>
              )}
              {!profile.isProtected && (
                <ProfilePolicies
                  adapter={adapter}
                  mode={mode}
                  profile={profile}
                  deviceName={ownerNode?.name}
                  strictMode={strictMode}
                  clients={clients}
                  activeTab="reviewed"
                  siteRows={profileSites}
                  pendingApprovals={ownershipBuckets.approvalsByProfile.get(pKey) ?? []}
                  visibleProposals={ownershipBuckets.proposalsByProfile.get(pKey) ?? []}
                  highlightId={highlightId}
                  rowSaveStates={rowSaveStates}
                  resolvedProposals={resolvedProposals}
                  decidingApprovals={decidingApprovals}
                  resolvedInProfileCount={0}
                  formatClientName={formatClientName}
                  onClearResolved={onClearResolved}
                  onSelectSiteMode={onSelectSiteMode}
                  onCustomizeSite={onCustomizeSite}
                  onDecideProposalTier={onDecideProposalTier}
                  onDecideApproval={onDecideApproval}
                  onAddSite={!readOnly ? () => onOpenAddSite(pKey) : undefined}
                />
              )}
            </div>
          );
        })}
        </div>
        {blockedSuggestions}
      </fieldset>
      {/* Workspace-wide disclosures outside individual devices */}
      <div className="workspace-disclosures">
        <details className="panel-card disclosure-card" open>
          <summary className="disclosure-summary">
            <div className="disclosure-title-inline">
              <strong>Recent activity</strong>
              <span className="badge is-muted tabular-nums" title={auditCountTitle}>{auditCountBadge}</span>
            </div>
            <PortalIcon name="chevronDown" size={16} className="disclosure-caret" />
          </summary>

          <div className="disclosure-body">
            <SegmentedControl
              className="is-audit-seg"
              ariaLabel="Filter audit events"
              role="tablist"
              size="sm"
              equalWidth
              value={auditFilter}
              onChange={(value) => {
                setAuditFilter(value);
                resetAuditHistory(value);
                setShowAllAudit(false);
              }}
              options={AUDIT_FILTERS.map((tab) => ({
                value: tab.id,
                label: tab.label,
              }))}
            />

            {receipt && (
              <ReadReceipt
                event={receipt}
                {...{ nodes, profiles, clients, policies }}
                close={() => setReceipt(undefined)}
              />
            )}
            <div key={auditFilter} className={audit.length > 0 ? "audit-swap-panel portal-swap-in" : "portal-swap-in"}>
            {filteredAudit.length === 0 && !showAllAudit ? (
              <>
                <p className="empty-inline">
                  {snapshotLikelyTruncated && auditFilter !== "all"
                    ? "No matching events in the latest 100."
                    : "No matching events yet."}
                </p>
                {snapshotLikelyTruncated && auditFilter !== "all" && (
                  <button
                    type="button"
                    className="audit-view-all link-action"
                    aria-expanded={false}
                    aria-label="Search older matching audit events"
                    aria-controls="workspace-audit-list"
                    onClick={() => {
                      resetAuditHistory(auditFilter);
                      setShowAllAudit(true);
                      void loadMoreAudit();
                    }}
                  >
                    Search older activity
                    <PortalIcon name="chevronRight" size={14} />
                  </button>
                )}
              </>
            ) : (
              <>
                <div
                  ref={auditListRef}
                  className={showAllAudit ? "audit-list is-expanded" : "audit-list"}
                  id="workspace-audit-list"
                >
                  {filteredAudit.length === 0 && showAllAudit && !auditLoadingMore && !hasMoreAudit ? (
                    <p className="empty-inline">No matching events in stored history.</p>
                  ) : (
                    (showAllAudit ? filteredAudit : filteredAudit.slice(0, AUDIT_PREVIEW_COUNT)).map((row) => {
                      const decision = auditDecision(row.decision);
                      const issue = readIssue(row);
                      const badgeTone = issue ? "" : decision === "blocked" ? "is-danger"
                        : decision === "pending" ? "is-warn" : decision === "allowed" ? "is-good" : "";
                      const label = issue ?? (decision === "blocked" ? "Blocked"
                        : decision === "pending" ? "Pending"
                        : decision === "allowed"
                          ? row.action === "mcp.sign_in" ? "Signed in"
                            : row.action === "mcp.insert_secret" ? "Secret filled" : "Allowed"
                          : row.decision);
                      const formatAuditAction = (action: string): string => {
                        const map: Record<string, string> = {
                          "admin.profile.create": "Created profile",
                          "admin.profile.attach": "Attached profile",
                          "admin.profile.update": "Updated profile",
                          "admin.profile.delete": "Deleted profile",
                          "admin.client.create": "Created client",
                          "admin.client.rotate": "Rotated client token",
                          "admin.client.revoke": "Revoked client",
                          "admin.policy.grant": "Added site policy",
                          "admin.policy.revoke": "Removed site policy",
                          "cloud.policy.grant": "Synced site policy",
                          "cloud.policy.revoke": "Removed site policy",
                          "admin.nodes.pause": "Updated pause state",
                          "admin.auth.bootstrap": "Guest console opened",
                          "admin.auth.session": "Guest console session",
                          "admin.peer.upsert": "Saved peer device",
                          "admin.peer.remove": "Removed peer device",
                          "daemon.recovered": "Daemon started",
                          "daemon.watchdog.restart": "Memory recycle",
                          "cloud.pairing.auto_rotate": "Rotated pairing key",
                        };
                        if (map[action]) return map[action];
                        const clean = action.replace(/^(admin|cloud|mcp|relay)\./, "").replace(/[._]+/g, " ").trim();
                        return clean ? clean[0]!.toUpperCase() + clean.slice(1) : "Local event";
                      };
                      return (
                        <div key={row.id} className="audit-row">
                          {row.clientId ? (
                            <ClientBadge
                              client={formatClientName(row.clientId)}
                              iconOnly
                              size="xs"
                              className="audit-client-icon"
                            />
                          ) : (
                            <span className="audit-client-icon" aria-label="System or operator event">
                              <PortalIcon name="layers" size={15} />
                            </span>
                          )}
                          <time className="audit-time mono" dateTime={row.ts} title={row.ts}>
                            {formatAuditAge(row.ts, nowTick)}
                          </time>
                          {verifiedRead(row) && row.origin && row.profileId && row.clientId && row.nodeId ? (
                            <button
                              type="button"
                              className="audit-origin audit-origin-with-icon link-action"
                              aria-label={"View verified read for " + formatHost(row.origin)}
                              onClick={() => setReceipt(row)}
                            >
                              <SiteFavicon originOrHost={row.origin} mode={mode} size={13} className="audit-site-favicon" />
                              <span className="mono-truncate">{formatHost(row.origin)} ›</span>
                            </button>
                          ) : (
                            <span className="audit-origin audit-origin-with-icon" title={row.origin || row.action}>
                              {row.origin && (
                                <SiteFavicon originOrHost={row.origin} mode={mode} size={13} className="audit-site-favicon" />
                              )}
                              <span className="mono-truncate">
                                {row.origin ? formatHost(row.origin) : formatAuditAction(row.action)}
                              </span>
                            </span>
                          )}
                          <span className={("badge " + badgeTone).trim()}>{label}</span>
                        </div>
                      );
                    })
                  )}
                  {showAllAudit && (
                    <div className="audit-pagination-status" role="status" aria-live="polite">
                      {auditLoadingMore ? (
                        <span className="audit-pagination-hint">Loading older activity…</span>
                      ) : auditLoadError ? (
                        <div className="audit-pagination-error">
                          <span>{auditLoadError}</span>
                          <button
                            type="button"
                            className="link-action"
                            onClick={() => void loadMoreAudit()}
                          >
                            Retry
                          </button>
                        </div>
                      ) : hasMoreAudit ? (
                        <button
                          type="button"
                          className="audit-load-more link-action"
                          onClick={() => void loadMoreAudit()}
                        >
                          Load more
                        </button>
                      ) : filteredAudit.length > AUDIT_PREVIEW_COUNT ? (
                        <span className="audit-pagination-hint">
                          {mode === "cloud"
                            ? "End of 60-day cloud history"
                            : "End of stored history (14d / 10k cap)"}
                        </span>
                      ) : null}
                      {hasMoreAudit && !auditLoadError && (
                        <div
                          ref={auditSentinelRef}
                          className="audit-pagination-sentinel"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  )}
                </div>
                {(filteredAudit.length > AUDIT_PREVIEW_COUNT || snapshotLikelyTruncated || showAllAudit) && (
                  <button
                    type="button"
                    className="audit-view-all link-action"
                    aria-expanded={showAllAudit}
                    aria-label={showAllAudit ? "Show recent audit events" : "View all audit events"}
                    aria-controls="workspace-audit-list"
                    onClick={() => {
                      if (showAllAudit) {
                        resetAuditHistory(auditFilter);
                        setShowAllAudit(false);
                      } else {
                        setShowAllAudit(true);
                      }
                    }}
                  >
                    {showAllAudit ? "Show recent" : "View all"}
                    <PortalIcon name={showAllAudit ? "chevronDown" : "chevronRight"} size={14} />
                  </button>
                )}
              </>
            )}
            </div>
          </div>
        </details>
      </div>
    </div>
  );
}
