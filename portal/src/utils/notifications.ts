import { providerLabels, type ProviderIssue } from "@hansonhub/contracts/provider-issues";
import type {
  PortalApproval,
  PortalLiveChallenge,
  PortalNode,
  PortalPolicyProposal,
  PortalProfile,
  PortalSettingProposal,
  PortalVaultPluginProposal,
} from "../types";
import {
  buildProfileLookupIndex,
  formatHost,
  makeProfileKey,
  partitionNotificationRecoveries,
  resolveProfileFromIndex,
  sortByRecencyDesc,
} from "./workspace";

export const DISMISSED_NOTIFICATIONS_KEY = "hansonhub.portal.dismissedNotifications";
export const BROWSER_ALERTS_STORAGE_KEY = "hansonhub.portal.browserAlerts.v1";

export function recoverySignature(profile: PortalProfile): string {
  return [
    makeProfileKey(profile.nodeId, profile.id),
    profile.healthStatus,
    profile.recovery?.pending ?? "",
    profile.recovery?.origin ?? profile.loginOrigin ?? "",
    profile.recovery?.paused ? "1" : "0",
  ].join("|");
}

export function loadDismissedNotificationSignatures(): Set<string> {
  try {
    if (typeof window === "undefined") return new Set();
    const raw = window.localStorage.getItem(DISMISSED_NOTIFICATIONS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((item): item is string => typeof item === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

export function saveDismissedNotificationSignatures(next: Set<string>): void {
  try {
    if (typeof window === "undefined") return;
    window.localStorage.setItem(DISMISSED_NOTIFICATIONS_KEY, JSON.stringify([...next].slice(-64)));
  } catch {
    // Ignore storage restrictions.
  }
}

export function readBrowserAlertsEnabled(): boolean {
  try {
    if (typeof window === "undefined") return false;
    return window.localStorage.getItem(BROWSER_ALERTS_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeBrowserAlertsEnabled(enabled: boolean): void {
  try {
    if (typeof window === "undefined") return;
    if (enabled) window.localStorage.setItem(BROWSER_ALERTS_STORAGE_KEY, "1");
    else window.localStorage.removeItem(BROWSER_ALERTS_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions.
  }
}

export function getBrowserNotificationPermission(): NotificationPermission | "unsupported" {
  if (typeof window === "undefined" || typeof Notification === "undefined") {
    return "unsupported";
  }
  return Notification.permission;
}

/** Fire an opt-in OS/Browser notification safely (no-op when unsupported or denied). */
export function fireBrowserNotification(
  title: string,
  body: string,
  options?: { tag?: string; onClick?: () => void }
): void {
  try {
    if (typeof window === "undefined" || typeof Notification === "undefined") return;
    if (Notification.permission !== "granted") return;
    const note = new Notification(title, {
      body,
      ...(options?.tag ? { tag: options.tag } : {}),
    });
    if (options?.onClick) {
      note.onclick = () => {
        try {
          window.focus();
        } catch {
          // Ignore focus errors.
        }
        options.onClick?.();
        note.close();
      };
    }
  } catch {
    // Ignore notification restrictions (e.g. mobile Safari without service worker).
  }
}

/** Play a subtle, short two-note chime via WebAudio when operator explicitly enabled browser alerts. */
export function playNotificationChime(urgent = false): void {
  try {
    if (typeof window === "undefined") return;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = urgent ? [659.25, 880] : [587.33];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.11 + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.2);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 600);
  } catch {
    // Ignore autoplay/AudioContext restrictions.
  }
}

function isNotExpiredAt(iso: string, nowMs: number): boolean {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return true;
  return ts > nowMs;
}

function hasId(
  collection: ReadonlySet<string> | Record<string, unknown> | undefined,
  id: string
): boolean {
  if (!collection) return false;
  if (collection instanceof Set) return collection.has(id);
  return Object.prototype.hasOwnProperty.call(collection, id);
}

export interface DerivePortalNotificationsInput {
  approvals: readonly PortalApproval[];
  proposals: readonly PortalPolicyProposal[];
  settingProposals: readonly PortalSettingProposal[];
  challenges?: readonly PortalLiveChallenge[];
  profiles: readonly PortalProfile[];
  nodes?: readonly Pick<PortalNode, "id" | "status" | "issues">[];
  vaultPluginProposals?: readonly PortalVaultPluginProposal[];
  resolvedProposalIds?: ReadonlySet<string> | Record<string, unknown>;
  resolvedSettingIds?: ReadonlySet<string> | Record<string, unknown>;
  resolvedChallengeIds?: ReadonlySet<string> | Record<string, unknown>;
  dismissedRecoverySignatures?: ReadonlySet<string>;
  manualTakeoverProfile?: PortalProfile;
  nowMs?: number;
}

export interface PortalNotificationCounts {
  approvals: number;
  proposals: number;
  settingProposals: number;
  challenges: number;
  liveRecoveries: number;
  clearableRecoveries: number;
  vaultPluginProposals: number;
  /** Exact actionable count shared across header badge, document title, toasts, and Notifications pill. */
  total: number;
  /** Total visible items in Notifications drawer including clearable expired/offline recoveries. */
  visibleTotal: number;
  hasUrgent: boolean;
}

export interface NewNotificationAlert {
  count: number;
  title: string;
  message: string;
  urgent: boolean;
  focusId?: string;
}

export interface DerivedPortalNotifications {
  providerIssues: (ProviderIssue & { nodeId: string; focusId: string })[];
  approvals: PortalApproval[];
  proposals: PortalPolicyProposal[];
  settingProposals: PortalSettingProposal[];
  challenges: PortalLiveChallenge[];
  visibleRecoveries: PortalProfile[];
  liveRecoveries: PortalProfile[];
  clearableRecoveries: PortalProfile[];
  vaultPluginProposals: PortalVaultPluginProposal[];
  /** Actionable notification IDs (excludes clearable expired/offline/informational recoveries). */
  actionableIds: string[];
  /** All visible notification IDs (includes clearable recoveries shown until dismissed). */
  visibleIds: string[];
  counts: PortalNotificationCounts;
  describeNewItems: (previousActionableIds: ReadonlySet<string>) => NewNotificationAlert | null;
}

function describeChallenge(challenge: PortalLiveChallenge): { title: string; message: string; urgent: boolean } {
  switch (challenge.kind) {
    case "takeover_handoff":
      return {
        title: "Sign-in takeover needed",
        message: `Continue sign-in on ${formatHost(challenge.origin)}`,
        urgent: true,
      };
    case "payment_fill":
      return {
        title: "Payment approval needed",
        message: `Payment approval needed on ${formatHost(challenge.domain || challenge.origin || "site")}`,
        urgent: true,
      };
    case "otp":
      return {
        title: "2FA code needed",
        message: `2FA code needed on ${formatHost(challenge.domain || challenge.origin || "site")}`,
        urgent: true,
      };
    case "phone_push":
      return {
        title: "Phone approval needed",
        message: `Approve push prompt on ${formatHost(challenge.domain || challenge.origin || "your phone")}`,
        urgent: true,
      };
    case "qr_link":
    case "qr_opaque":
      return {
        title: "QR scan needed",
        message: `Scan QR code for ${formatHost(challenge.kind === "qr_link" ? challenge.host || challenge.url : challenge.host)}`,
        urgent: true,
      };
    case "account_select":
      return {
        title: "Choose an account",
        message: `Select an account for ${formatHost(challenge.domain || challenge.origin || "site")}`,
        urgent: true,
      };
    case "secret_select":
      return {
        title: "Choose a secret",
        message: `Select a vault secret for ${formatHost(challenge.domain || challenge.origin || "site")}`,
        urgent: true,
      };
    case "secret_insert":
      return {
        title: "Secret fill approval",
        message: `Approve secret fill on ${formatHost(challenge.domain || challenge.origin || "site")}`,
        urgent: true,
      };
    case "auto_launch":
      return {
        title: "Browser launch needed",
        message: `Start ${challenge.browserName} for ${challenge.profileName}`,
        urgent: false,
      };
  }
}

/**
 * Canonical single source of truth for all Portal actionable notifications.
 * Used identically by `App.tsx` (header badge, document title, toasts, browser alerts)
 * and `WorkspaceView.tsx` (Notifications pane pill, urgency sections, Clear all).
 */
export function derivePortalNotifications(
  input: DerivePortalNotificationsInput
): DerivedPortalNotifications {
  const nowMs = input.nowMs ?? Date.now();
  const profileIndex = buildProfileLookupIndex(input.profiles as PortalProfile[]);
  const dismissed = input.dismissedRecoverySignatures ?? new Set<string>();

  const isProtected = (item: { profileId?: string | null; nodeId?: string | null }) =>
    Boolean(resolveProfileFromIndex(profileIndex, item.nodeId, item.profileId)?.isProtected);

  const pendingApprovals = sortByRecencyDesc(
    input.approvals.filter((a) => a.status === "pending" && isNotExpiredAt(a.expiresAt, nowMs))
  );

  const pendingProposals = sortByRecencyDesc(
    input.proposals.filter(
      (p) =>
        !isProtected(p) &&
        p.status === "pending" &&
        isNotExpiredAt(p.expiresAt, nowMs) &&
        !hasId(input.resolvedProposalIds, p.id)
    )
  );

  const pendingSettings = sortByRecencyDesc(
    input.settingProposals.filter(
      (sp) =>
        sp.status === "pending" &&
        isNotExpiredAt(sp.expiresAt, nowMs) &&
        !hasId(input.resolvedSettingIds, sp.id)
    )
  );

  const pendingChallenges = sortByRecencyDesc(
    (input.challenges ?? []).filter(
      (ch) =>
        !hasId(input.resolvedChallengeIds, ch.id) &&
        (ch.kind !== "takeover_handoff" || Boolean(ch.nodeId &&
          profileIndex.byExactKey.get(makeProfileKey(ch.nodeId, ch.profileId))?.isProtected === false)) &&
        (!ch.status || ch.status === "pending") &&
        (!ch.expiresAt || isNotExpiredAt(ch.expiresAt, nowMs))
    )
  );

  const pendingVaultPlugins = sortByRecencyDesc(
    (input.vaultPluginProposals ?? []).filter((item) => isNotExpiredAt(item.expiresAt, nowMs))
  );

  const eligibleProfiles = input.profiles.filter((p) => !p.isProtected);
  const recoveries = eligibleProfiles.filter(
    (profile) =>
      profile.recovery?.pending ||
      profile.recovery?.paused ||
      profile.healthStatus === "waiting_for_login" ||
      profile.healthStatus === "needs_reauth"
  );
  const unifiedRecoveryPool =
    input.manualTakeoverProfile && !recoveries.includes(input.manualTakeoverProfile)
      ? [...recoveries, input.manualTakeoverProfile]
      : recoveries;

  const {
    visible: visibleRecoveries,
    live: liveRecoveries,
    clearable: clearableRecoveries,
  } = partitionNotificationRecoveries(
    unifiedRecoveryPool,
    dismissed,
    recoverySignature,
    input.nodes,
    nowMs
  );

  const liveRecoveryIds = liveRecoveries.map(
    (profile) => `recovery:${makeProfileKey(profile.nodeId, profile.id)}`
  );
  const challengeIds = pendingChallenges.map((c) => `challenge:${c.id}`);
  const vaultPluginIds = pendingVaultPlugins.map((item) => `vault-plugin:${item.id}`);
  const approvalIds = pendingApprovals.map((a) => `approval:${a.id}`);
  const proposalIds = pendingProposals.map((p) => `proposal:${p.id}`);
  const settingIds = pendingSettings.map((sp) => `setting:${sp.id}`);

  const providerIssues = (input.nodes ?? []).flatMap(node => node.status === "online"
    ? (node.issues ?? []).map(issue => ({ ...issue, nodeId: node.id, focusId: `vault:${node.id}:${issue.id}` }))
    : []);
  const issueIds = providerIssues.map(issue => issue.focusId);
  const actionableIds = [
    ...liveRecoveryIds,
    ...challengeIds,
    ...vaultPluginIds,
    ...issueIds,
    ...approvalIds,
    ...proposalIds,
    ...settingIds,
  ];
  const visibleIds = [
    ...visibleRecoveries.map((profile) => `recovery:${makeProfileKey(profile.nodeId, profile.id)}`),
    ...challengeIds,
    ...vaultPluginIds,
    ...issueIds,
    ...approvalIds,
    ...proposalIds,
    ...settingIds,
  ];

  const counts: PortalNotificationCounts = {
    approvals: pendingApprovals.length,
    proposals: pendingProposals.length,
    settingProposals: pendingSettings.length,
    challenges: pendingChallenges.length,
    liveRecoveries: liveRecoveries.length,
    clearableRecoveries: clearableRecoveries.length,
    vaultPluginProposals: pendingVaultPlugins.length,
    total: actionableIds.length,
    visibleTotal: visibleIds.length,
    hasUrgent: liveRecoveries.length > 0 || pendingChallenges.some((c) => c.kind !== "auto_launch"),
  };

  const describeNewItems = (previousActionableIds: ReadonlySet<string>): NewNotificationAlert | null => {
    const newChallenges = pendingChallenges.filter((c) => !previousActionableIds.has(`challenge:${c.id}`));
    const newRecoveries = liveRecoveries.filter(
      (p) => !previousActionableIds.has(`recovery:${makeProfileKey(p.nodeId, p.id)}`)
    );
    const newApprovals = pendingApprovals.filter((a) => !previousActionableIds.has(`approval:${a.id}`));
    const newProposals = pendingProposals.filter((p) => !previousActionableIds.has(`proposal:${p.id}`));
    const newSettings = pendingSettings.filter((sp) => !previousActionableIds.has(`setting:${sp.id}`));
    const newIssues = providerIssues.filter(issue => !previousActionableIds.has(issue.focusId));
    const newPlugins = pendingVaultPlugins.filter((v) => !previousActionableIds.has(`vault-plugin:${v.id}`));

    const count =
      newChallenges.length +
      newRecoveries.length +
      newApprovals.length +
      newProposals.length +
      newSettings.length +
      newIssues.length + newPlugins.length;
    if (count === 0) return null;

    const urgentChallenge = newChallenges.find((challenge) => challenge.kind !== "auto_launch");
    const topChallenge = urgentChallenge ?? (newRecoveries.length === 0 ? newChallenges[0] : undefined);
    if (topChallenge) {
      const copy = describeChallenge(topChallenge);
      return {
        count,
        title: count === 1 ? copy.title : `${count} new HansOnHub alerts`,
        message: count === 1 ? copy.message : `${copy.message} (+${count - 1} more)`,
        urgent: copy.urgent,
        focusId: `challenge:${topChallenge.id}`,
      };
    }

    if (newRecoveries.length > 0) {
      const top = newRecoveries[0]!;
      const msg = top.recovery?.pending
        ? `Action paused on ${top.name} — takeover needed`
        : `Sign-in takeover needed on ${top.name}`;
      return {
        count,
        title: count === 1 ? "Live takeover needed" : `${count} new HansOnHub alerts`,
        message: count === 1 ? msg : `${msg} (+${count - 1} more)`,
        urgent: true,
        focusId: `takeover:${top.nodeId ? `${top.nodeId}::` : ""}${top.id}`,
      };
    }

    if (newApprovals.length > 0) {
      const top = newApprovals[0]!;
      const msg = `${(top.actionType || "action").replaceAll("_", " ")} approval needed on ${formatHost(top.origin)}`;
      return {
        count,
        title: count === 1 ? "Approval needed" : `${count} new notifications`,
        message: count === 1 ? msg : `${msg} (+${count - 1} more)`,
        urgent: false,
        focusId: `approval:${top.id}`,
      };
    }

    if (newProposals.length > 0) {
      const top = newProposals[0]!;
      const msg = `Policy request for ${formatHost(top.origin)}`;
      return {
        count,
        title: count === 1 ? "Policy request" : `${count} new notifications`,
        message: count === 1 ? msg : `${msg} (+${count - 1} more)`,
        urgent: false,
        focusId: `proposal:${top.id}`,
      };
    }

    if (newSettings.length > 0) {
      const top = newSettings[0]!;
      const msg = `Setting change request (${top.setting})`;
      return {
        count,
        title: count === 1 ? "Setting request" : `${count} new notifications`,
        message: count === 1 ? msg : `${msg} (+${count - 1} more)`,
        urgent: false,
        focusId: `setting:${top.id}`,
      };
    }

    const issue = newIssues[0];
    if (issue) return {
      count, urgent: false, focusId: issue.focusId,
      title: count === 1 ? "Vault needs attention" : `${count} new notifications`,
      message: `Review ${providerLabels[issue.id]} in Account & Devices.`,
    };
    const topPlugin = newPlugins[0]!;
    return {
      count,
      title: count === 1 ? "Local vault adapter request" : `${count} new notifications`,
      message:
        count === 1
          ? `Review local vault adapter request for ${formatHost(topPlugin.origin)}`
          : `Review ${count} local notifications`,
      urgent: false,
    };
  };

  return {
    providerIssues,
    approvals: pendingApprovals,
    proposals: pendingProposals,
    settingProposals: pendingSettings,
    challenges: pendingChallenges,
    visibleRecoveries,
    liveRecoveries,
    clearableRecoveries,
    vaultPluginProposals: pendingVaultPlugins,
    actionableIds,
    visibleIds,
    counts,
    describeNewItems,
  };
}
