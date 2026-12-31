import { providerActions, providerLabels } from "@hansonhub/contracts/provider-issues";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { BrandMark } from "../../components/BrandMark";
import { ClientBadge } from "../../components/ClientBadge";
import { OsIdentityIcon, PortalIcon, VaultIdentityIcon } from "../../components/Icons";
import { LiveChallengeBanner } from "../../components/LiveChallengeBanner";
import { SessionIcons } from "../../components/LiveSessions";
import { NotificationAge } from "../../components/NotificationAge";
import { PolicyRequestActions } from "../../components/PolicyRequestActions";
import { ProfilePolicies, type SiteCustomizePayload } from "../../components/ProfilePolicies";
import { Recovery } from "../../components/Recovery";
import { SegmentedControl } from "../../components/SegmentedControl";
import { SiteFavicon } from "../../components/SiteFavicon";
import { WorkflowApproval } from "../../components/WorkflowApproval";
import type {
  CloudEnvKey,
  Navigate,
  PermissionTier,
  PortalAdapter,
  PortalApproval,
  PortalClient,
  PortalLiveChallenge,
  PortalMode,
  PortalNode,
  PortalNodeUpdateResult,
  PortalOriginPolicy,
  PortalOwnedDevicePairing,
  PortalPolicyProposal,
  PortalProfile,
  PortalSettingProposal,
  PortalStatusSummary,
  PortalVaultPluginProposal,
} from "../../types";
import {
  derivePortalNotifications,
  loadDismissedAdvisoryIds,
  loadDismissedNotificationSignatures,
  recoverySignature,
  saveDismissedAdvisoryIds,
  saveDismissedNotificationSignatures,
  type DerivedPortalNotifications,
  type PortalSystemAdvisory,
} from "../../utils/notifications";
import { jsonEqual } from "../../utils/snapshot-diff";
import {
  formatExpiry,
  formatHost,
  formatSettingLabel,
  formatTierLabel,
  getRecoveryNotificationState,
  makeProfileKey,
  resolveProfileFromIndex,
  type ProfileLookupIndex,
  type ResolvedProposalEntry,
  type ResolvedSettingEntry,
} from "../../utils/workspace";
import {
  formatVersionDelta,
  PENDING_SETTING_OPTIONS,
  renderInlineStatus,
  SETTING_DECISION_OPTIONS,
  TIER_OPTIONS,
  type WorkspaceOwnershipBuckets,
} from "./types";

interface WorkspaceNotificationsProps {
  navigate: Navigate;
  target: { device?: string; client?: string; takeover?: string; takeoverHandoffId?: string };
  adapter: PortalAdapter;
  mode: PortalMode;
  env: CloudEnvKey;
  lane: string;
  status: PortalStatusSummary;
  nodes: PortalNode[];
  nodeById: Map<string, PortalNode>;
  profiles: PortalProfile[];
  profileIndex: ProfileLookupIndex;
  clients: PortalClient[];
  policies: PortalOriginPolicy[];
  approvals: PortalApproval[];
  challenges: PortalLiveChallenge[];
  proposals: PortalPolicyProposal[];
  settingProposals: PortalSettingProposal[];
  readOnly: boolean;
  nowTick: number;
  highlightId: string | null;
  rowSaveStates: Record<string, "saving" | "saved">;
  resolvedProposals: Record<string, ResolvedProposalEntry>;
  resolvedSettings: Record<string, ResolvedSettingEntry>;
  decidingApprovals: Record<string, boolean>;
  ownershipBuckets: WorkspaceOwnershipBuckets;
  manualTakeover?: PortalProfile;
  formatClientName: (clientId: string) => string;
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
    options?: { useWildcard?: boolean },
  ) => void;
  onDecideSettingProposal: (proposal: PortalSettingProposal, decision: "approved" | "denied") => void;
  onDecideApproval: (
    approvalId: string,
    decision: "approved" | "denied",
    remember?: boolean,
  ) => Promise<void>;
  onCopyCommand: (cmd: string, label: string) => void;
  onRefresh: () => void;
  onNotify?: (message: string, tone?: "good" | "info" | "danger") => void;
  onOpenSignInHandoff: (handoff: { profileKey: string; id: string }) => void;
  derivedNotifications?: DerivedPortalNotifications;
  initialVaultPluginProposals?: PortalVaultPluginProposal[];
  vaultPluginProposals?: PortalVaultPluginProposal[];
  onVaultPluginProposalsChange?: (items: PortalVaultPluginProposal[]) => void;
  dismissedRecoverySignatures?: ReadonlySet<string>;
  onDismissedRecoverySignaturesChange?: (next: Set<string>) => void;
  dismissedAdvisoryIds?: ReadonlySet<string>;
  onDismissedAdvisoryIdsChange?: (next: Set<string>) => void;
  ownedDevicePairings: PortalOwnedDevicePairing[];
  onDismissOwnedPairing?: (id: string) => void;
  resolvedChallengeIds?: Record<string, true>;
  onChallengeResolved?: (id: string) => void;
  browserAlertsEnabled: boolean;
  browserAlertsPermission: NotificationPermission | "unsupported";
  onToggleBrowserAlerts?: () => void;
}

export function WorkspaceNotifications({
  navigate,
  target,
  adapter,
  mode,
  env,
  lane,
  status,
  nodes,
  nodeById,
  profiles,
  profileIndex,
  clients,
  policies,
  approvals,
  challenges,
  proposals,
  settingProposals,
  readOnly,
  nowTick,
  highlightId,
  rowSaveStates,
  resolvedProposals,
  resolvedSettings,
  decidingApprovals,
  ownershipBuckets,
  manualTakeover,
  formatClientName,
  onClearResolved,
  onSelectSiteMode,
  onCustomizeSite,
  onDecideProposalTier,
  onDecideSettingProposal,
  onDecideApproval,
  onCopyCommand,
  onRefresh,
  onNotify,
  onOpenSignInHandoff,
  derivedNotifications: providedNotifications,
  initialVaultPluginProposals,
  vaultPluginProposals: controlledVaultPluginProposals,
  onVaultPluginProposalsChange,
  dismissedRecoverySignatures: controlledDismissedSignatures,
  onDismissedRecoverySignaturesChange,
  dismissedAdvisoryIds: controlledDismissedAdvisoryIds,
  onDismissedAdvisoryIdsChange,
  ownedDevicePairings,
  onDismissOwnedPairing,
  resolvedChallengeIds: controlledResolvedChallengeIds,
  onChallengeResolved: onExternalChallengeResolved,
  browserAlertsEnabled,
  browserAlertsPermission,
  onToggleBrowserAlerts,
}: WorkspaceNotificationsProps) {
  const [localDismissedSignatures, setLocalDismissedSignatures] = useState<Set<string>>(() =>
    loadDismissedNotificationSignatures(),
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
    loadDismissedAdvisoryIds(),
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

  const [localVaultPluginProposals, setLocalVaultPluginProposals] = useState<PortalVaultPluginProposal[]>(
    () => initialVaultPluginProposals ?? [],
  );
  const vaultPluginProposals = controlledVaultPluginProposals ?? localVaultPluginProposals;
  const setVaultPluginProposals = (
    nextOrUpdater: PortalVaultPluginProposal[] | ((prev: PortalVaultPluginProposal[]) => PortalVaultPluginProposal[]),
  ) => {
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
    Object.values(resolvedProposals).some(({ item, state }) => state === "saved" &&
      !proposals.some((proposal) => proposal.id === item.id && proposal.status === "pending")) ||
    Object.values(resolvedSettings).some(({ item, state }) => state === "saved" &&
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
      const resStatus = typeof res?.status === "string" ? res.status : "denied";
      setLocalDismissedPairings((prev) => (prev[item.id] ? prev : { ...prev, [item.id]: true }));
      onDismissOwnedPairing?.(item.id);
      if (resStatus === "approved" || resStatus === "consumed") {
        onNotify?.(
          `Re-pair request for ${item.nodeName} was already approved — revoke this device in Account & Devices if unexpected.`,
          "danger",
        );
      } else if (resStatus === "expired") {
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
  useLayoutEffect(() => {
    if (highlightId && /^(approval|proposal|setting|challenge|device-pair|advisory):/.test(highlightId)) {
      setNotificationsOpen(true);
    }
  }, [highlightId]);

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

  return (
    <div className="panel-card workspace-notifications">
      <div className="notif-header">
        <button type="button" className="notif-toggle" aria-expanded={notificationsOpen}
          aria-controls={notificationListId} onClick={() => setNotificationsOpen((open) => !open)}>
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
              onOpenSignInHandoff({ profileKey: makeProfileKey(challenge.nodeId, challenge.profileId), id: challenge.id });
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
                  {...{
                    adapter,
                    mode,
                    profile,
                    clients,
                    highlightId,
                    rowSaveStates,
                    resolvedProposals,
                    decidingApprovals,
                    formatClientName,
                    onClearResolved,
                    onSelectSiteMode,
                    onCustomizeSite,
                    onDecideProposalTier,
                    onDecideApproval,
                    pendingApprovals,
                    visibleProposals,
                  }}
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
              {(mode === "local" || nodes.some((n) => n.status === "online")) && <PortalIcon name="check" size={14} className="good-icon" />}
              <span>{mode === "local" ? "You’re all caught up."
                : !nodes.length ? `No devices paired with ${lane}.`
                : status.paused || nodes.every((n) => n.status === "paused") ? "Resume devices to receive live alerts."
                : nodes.some((n) => n.status === "online") ? `No pending notifications on ${lane}.`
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
}
