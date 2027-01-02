import { providerLabels, type ProviderIssue } from "@hansonhub/contracts/provider-issues";
import { loginCommand } from "../data/catalog";
import type {
  CloudEnvKey,
  PortalApproval,
  PortalLiveChallenge,
  PortalNode,
  PortalOwnedDevicePairing,
  PortalPage,
  PortalPolicyProposal,
  PortalProfile,
  PortalSettingProposal,
  PortalStatusSummary,
  PortalVaultPluginProposal,
  PortalVisibilityNotice,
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
export const DISMISSED_ADVISORIES_KEY = "hansonhub.portal.dismissedAdvisories";
export const BROWSER_ALERTS_STORAGE_KEY = "hansonhub.portal.browserAlerts.v1";
export const PAIRING_TOKEN_EXPIRY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;
export const RELAY_CAP_WARNING_RATIO = 0.85;

export type PortalSystemAdvisoryKind =
  | "billing_past_due"
  | "relay_cap_reached"
  | "relay_cap_warning"
  | "sync_warning"
  | "runtime_warning"
  | "pairing_token_expiring"
  | "update_available"
  | "login_service_missing";

export interface PortalSystemAdvisory {
  id: string;
  kind: PortalSystemAdvisoryKind;
  severity: "action" | "info";
  title: string;
  message: string;
  dismissible: boolean;
  nodeId?: string;
  actionLabel?: string;
  actionTarget?: { page: PortalPage; section?: string; device?: string };
  copyCommand?: string;
  copyLabel?: string;
  externalUrl?: string;
}

function readStoredSet(key: string): Set<string> {
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(key) : null;
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((item): item is string => typeof item === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

function writeStoredSet(key: string, next: Set<string>): void {
  try {
    if (typeof window !== "undefined") {
      window.localStorage.setItem(key, JSON.stringify([...next].slice(-64)));
    }
  } catch {
    // Ignore storage restrictions.
  }
}

export const loadDismissedAdvisoryIds = (): Set<string> => readStoredSet(DISMISSED_ADVISORIES_KEY);
export const saveDismissedAdvisoryIds = (next: Set<string>): void => writeStoredSet(DISMISSED_ADVISORIES_KEY, next);
export const loadDismissedNotificationSignatures = (): Set<string> => readStoredSet(DISMISSED_NOTIFICATIONS_KEY);
export const saveDismissedNotificationSignatures = (next: Set<string>): void =>
  writeStoredSet(DISMISSED_NOTIFICATIONS_KEY, next);

export function recoverySignature(profile: PortalProfile): string {
  return [
    makeProfileKey(profile.nodeId, profile.id),
    profile.healthStatus,
    profile.recovery?.pending ?? "",
    profile.recovery?.origin ?? profile.loginOrigin ?? "",
    profile.recovery?.paused ? "1" : "0",
  ].join("|");
}

export function readBrowserAlertsEnabled(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(BROWSER_ALERTS_STORAGE_KEY) === "1";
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
  return typeof window === "undefined" || typeof Notification === "undefined"
    ? "unsupported"
    : Notification.permission;
}

/** Fire an opt-in OS/Browser notification safely (no-op when unsupported or denied). */
export function fireBrowserNotification(
  title: string,
  body: string,
  options?: { tag?: string; onClick?: () => void }
): void {
  try {
    if (typeof window === "undefined" || typeof Notification === "undefined" || Notification.permission !== "granted") {
      return;
    }
    const note = new Notification(title, { body, ...(options?.tag ? { tag: options.tag } : {}) });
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
    (urgent ? [659.25, 880] : [587.33]).forEach((freq, idx) => {
      const start = now + idx * 0.11;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.06, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.2);
    });
    window.setTimeout(() => void ctx.close().catch(() => undefined), 600);
  } catch {
    // Ignore autoplay/AudioContext restrictions.
  }
}

const isNotExpiredAt = (iso: string, nowMs: number): boolean => {
  const ts = Date.parse(iso);
  return !Number.isFinite(ts) || ts > nowMs;
};

const hasId = (collection: ReadonlySet<string> | Record<string, unknown> | undefined, id: string): boolean =>
  !collection ? false : collection instanceof Set ? collection.has(id) : Object.prototype.hasOwnProperty.call(collection, id);

export interface PortalOutdatedNode {
  nodeId: string;
  nodeName: string;
  platform: string;
  status: PortalNode["status"];
  currentVersion: string;
  targetVersion: string;
}

interface ParsedSemver {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
}

function parseVersionTuple(raw?: string | null): ParsedSemver | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^v/i, "").split("+")[0] ?? "";
  const [core, pre] = cleaned.split("-", 2);
  const parts = (core ?? "").split(".");
  if (parts.length !== 3) return null;
  const major = Number(parts[0]);
  const minor = Number(parts[1]);
  const patch = Number(parts[2]);
  if (![major, minor, patch].every((n) => Number.isInteger(n) && n >= 0)) return null;
  return {
    major,
    minor,
    patch,
    prerelease: pre ? pre.split(".").filter(Boolean) : [],
  };
}

export function compareDaemonSemver(a: string, b: string): number {
  const pa = parseVersionTuple(a);
  const pb = parseVersionTuple(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const x = pa.prerelease[i];
    const y = pb.prerelease[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x) ? Number(x) : null;
    const ny = /^\d+$/.test(y) ? Number(y) : null;
    if (nx !== null && ny !== null) {
      if (nx !== ny) return nx - ny;
    } else if (nx !== null) {
      return -1;
    } else if (ny !== null) {
      return 1;
    } else if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

export function deriveOutdatedNodes(
  nodes: readonly (Pick<PortalNode, "id" | "status"> & {
    name?: string;
    platform?: string;
    daemonVersion?: string;
  })[] = [],
  update?: PortalStatusSummary["update"],
  referenceVersion?: string | null,
): { targetVersion: string | null; outdatedNodes: PortalOutdatedNode[] } {
  const activeNodes = nodes.filter((node) => node.status !== "revoked");
  const latest = new Map<boolean, string>();
  function consider(raw?: string | null) {
    if (!raw || !parseVersionTuple(raw)) return;
    const version = raw.trim().replace(/^v/i, "");
    const beta = version.includes("-beta.");
    const prev = latest.get(beta);
    if (!prev || compareDaemonSemver(version, prev) > 0) latest.set(beta, version);
  }
  if (update?.updateAvailable) consider(update.latestVersion);
  consider(referenceVersion);
  for (const node of activeNodes) consider(node.daemonVersion);
  const outdatedNodes: PortalOutdatedNode[] = activeNodes
    .flatMap(node => {
      const currentVersion = node.daemonVersion?.trim().replace(/^v/i, "");
      if (!currentVersion || !parseVersionTuple(currentVersion)) return [];
      const targetVersion = latest.get(currentVersion.includes("-beta."));
      if (!targetVersion || compareDaemonSemver(currentVersion, targetVersion) >= 0) return [];
      return [{ nodeId: node.id, nodeName: node.name?.trim() || node.id, platform: node.platform || "unknown",
        status: node.status, currentVersion, targetVersion }];
    })
    .sort((a, b) => {
      if (a.status === "online" && b.status !== "online") return -1;
      if (a.status !== "online" && b.status === "online") return 1;
      return a.nodeName.localeCompare(b.nodeName);
    });
  return { targetVersion: outdatedNodes[0]?.targetVersion ?? latest.values().next().value ?? null, outdatedNodes };
}

export interface DerivePortalNotificationsInput {
  approvals: readonly PortalApproval[];
  proposals: readonly PortalPolicyProposal[];
  settingProposals: readonly PortalSettingProposal[];
  challenges?: readonly PortalLiveChallenge[];
  profiles: readonly PortalProfile[];
  nodes?: readonly (Pick<
    PortalNode,
    "id" | "status" | "issues" | "loginService" | "pairingTokenExpiresAt"
  > & { name?: string; platform?: string; daemonVersion?: string })[];
  /** Optional Portal release version used to spot nodes lagging behind the active Portal build. */
  referenceVersion?: string | null;
  status?: Pick<
    PortalStatusSummary,
    | "stripeStatus"
    | "monthlyCallsUsed"
    | "monthlyCallCap"
    | "relayPeriodStart"
    | "notificationSyncWarning"
    | "runtimeWarning"
    | "update"
  >;
  env?: CloudEnvKey;
  ownedDevicePairings?: readonly PortalOwnedDevicePairing[];
  vaultPluginProposals?: readonly PortalVaultPluginProposal[];
  resolvedProposalIds?: ReadonlySet<string> | Record<string, unknown>;
  resolvedSettingIds?: ReadonlySet<string> | Record<string, unknown>;
  resolvedChallengeIds?: ReadonlySet<string> | Record<string, unknown>;
  dismissedPairingIds?: ReadonlySet<string> | Record<string, unknown>;
  dismissedRecoverySignatures?: ReadonlySet<string>;
  dismissedAdvisoryIds?: ReadonlySet<string>;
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
  ownedDevicePairings: number;
  actionAdvisories: number;
  infoAdvisories: number;
  /** Exact actionable count shared across header badge, document title, toasts, and Notifications pill. */
  total: number;
  /** Total visible items in Notifications drawer including clearable expired/offline recoveries and quiet advisories. */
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
  outdatedNodes: PortalOutdatedNode[];
  updateTargetVersion: string | null;
  updateGroupId: string | null;
  updateReleaseUrl: string | null;
  approvals: PortalApproval[];
  proposals: PortalPolicyProposal[];
  settingProposals: PortalSettingProposal[];
  challenges: PortalLiveChallenge[];
  visibleRecoveries: PortalProfile[];
  liveRecoveries: PortalProfile[];
  clearableRecoveries: PortalProfile[];
  vaultPluginProposals: PortalVaultPluginProposal[];
  ownedDevicePairings: PortalOwnedDevicePairing[];
  systemAdvisories: PortalSystemAdvisory[];
  actionAdvisories: PortalSystemAdvisory[];
  infoAdvisories: PortalSystemAdvisory[];
  /** Actionable notification IDs (excludes clearable expired/offline/informational recoveries and quiet info advisories). */
  actionableIds: string[];
  /** All visible notification IDs (includes clearable recoveries and quiet advisories shown until dismissed). */
  visibleIds: string[];
  counts: PortalNotificationCounts;
  describeNewItems: (previousActionableIds: ReadonlySet<string>) => NewNotificationAlert | null;
}

function describeChallenge(ch: PortalLiveChallenge): { title: string; message: string; urgent: boolean } {
  const host = (fallback = "site") =>
    formatHost(("domain" in ch && ch.domain) || ("origin" in ch && ch.origin) || fallback);
  switch (ch.kind) {
    case "takeover_handoff":
      return { title: "Sign-in takeover needed", message: `Continue sign-in on ${formatHost(ch.origin)}`, urgent: true };
    case "payment_fill":
      return { title: "Payment approval needed", message: `Payment approval needed on ${host()}`, urgent: true };
    case "otp":
      return { title: "2FA code needed", message: `2FA code needed on ${host()}`, urgent: true };
    case "phone_push":
      return { title: "Phone approval needed", message: `Approve push prompt on ${host("your phone")}`, urgent: true };
    case "qr_link":
    case "qr_opaque":
      return {
        title: "QR scan needed",
        message: `Scan QR code for ${formatHost(ch.kind === "qr_link" ? ch.host || ch.url : ch.host)}`,
        urgent: true,
      };
    case "account_select":
      return { title: "Choose an account", message: `Select an account for ${host()}`, urgent: true };
    case "secret_select":
      return { title: "Choose a secret", message: `Select a vault secret for ${host()}`, urgent: true };
    case "secret_insert":
      return { title: "Secret fill approval", message: `Approve secret fill on ${host()}`, urgent: true };
    case "complete_form":
      return { title: "Form input needed", message: `Complete form on ${host()}`, urgent: true };
    case "auto_launch":
      return { title: "Browser launch needed", message: `Start ${ch.browserName} for ${ch.profileName}`, urgent: false };
  }
}

function buildSystemAdvisories(input: DerivePortalNotificationsInput, nowMs: number): PortalSystemAdvisory[] {
  const out: PortalSystemAdvisory[] = [];
  const status = input.status;

  if (status?.stripeStatus === "past_due" || status?.stripeStatus === "unpaid") {
    out.push({
      id: `advisory:billing:${status.stripeStatus}`,
      kind: "billing_past_due",
      severity: "action",
      title: "Billing attention needed",
      message:
        status.stripeStatus === "past_due"
          ? "Your subscription payment is past due. Update your payment method to avoid relay interruption."
          : "Your subscription is unpaid. Update billing to keep remote relay active.",
      dismissible: false,
      actionLabel: "Manage billing",
      actionTarget: { page: "billing" },
    });
  }

  const cap = status?.monthlyCallCap;
  const used = status?.monthlyCallsUsed;
  if (typeof cap === "number" && cap > 0 && typeof used === "number" && used > 0) {
    const ratio = used / cap;
    const periodKey = status?.relayPeriodStart ?? "current";
    if (used >= cap) {
      out.push({
        id: `advisory:relay-cap-reached:${periodKey}`,
        kind: "relay_cap_reached",
        severity: "action",
        title: "Monthly relay limit reached",
        message: `Used ${used.toLocaleString()} of ${cap.toLocaleString()} monthly relay calls. Local mode still works; upgrade to restore cloud relay.`,
        dismissible: false,
        actionLabel: "View usage",
        actionTarget: { page: "billing" },
      });
    } else if (ratio >= RELAY_CAP_WARNING_RATIO) {
      out.push({
        id: `advisory:relay-cap-warning:${periodKey}`,
        kind: "relay_cap_warning",
        severity: "action",
        title: `Relay usage at ${Math.min(99, Math.round(ratio * 100))}%`,
        message: `${used.toLocaleString()} of ${cap.toLocaleString()} monthly relay calls used in the current cycle.`,
        dismissible: true,
        actionLabel: "View usage",
        actionTarget: { page: "billing" },
      });
    }
  }

  if (status?.notificationSyncWarning) {
    const isRelayAlertsOnly = /^live alerts\b/i.test(status.notificationSyncWarning);
    out.push({
      id: "advisory:sync-warning",
      kind: "sync_warning",
      severity: "action",
      title: isRelayAlertsOnly ? "Live relay alerts paused" : "Some alerts delayed",
      message: isRelayAlertsOnly
        ? "Relay is unreachable for live challenges. Policies and approvals are current, and sync will retry."
        : "Part of the alert feed couldn't sync. Retrying automatically.",
      dismissible: false,
    });
  }
  if (status?.runtimeWarning) {
    out.push({
      id: "advisory:runtime-warning",
      kind: "runtime_warning",
      severity: "action",
      title: "Daemon warning",
      message: status.runtimeWarning,
      dismissible: false,
    });
  }

  for (const node of input.nodes ?? []) {
    if (node.status === "revoked") continue;
    const nodeLabel = node.name?.trim() || node.id;
    const expMs = node.pairingTokenExpiresAt ? Date.parse(node.pairingTokenExpiresAt) : NaN;
    if (Number.isFinite(expMs) && expMs - nowMs <= PAIRING_TOKEN_EXPIRY_WINDOW_MS) {
      const remainingMs = expMs - nowMs;
      const days = Math.max(0, Math.ceil(remainingMs / (24 * 60 * 60 * 1000)));
      const expired = remainingMs <= 0;
      out.push({
        id: `advisory:token-expiring:${node.id}:${node.pairingTokenExpiresAt!.slice(0, 10)}`,
        kind: "pairing_token_expiring",
        severity: "action",
        title: expired
          ? `${nodeLabel} pairing token expired`
          : `${nodeLabel} pairing expires ${days <= 1 ? "soon" : `in ${days}d`}`,
        message: expired
          ? "Re-pair this device to restore cloud relay connectivity."
          : "Re-run login on this device before expiry so remote relay stays connected.",
        dismissible: !expired,
        nodeId: node.id,
        actionLabel: "Devices",
        actionTarget: { page: "account", section: "devices", device: node.id },
        copyCommand: loginCommand(input.env ?? "prod"),
        copyLabel: "login command",
      });
    }
    if (node.loginService === "missing") {
      out.push({
        id: `advisory:login-service:${node.id}`,
        kind: "login_service_missing",
        severity: "info",
        title: `Startup at login off · ${nodeLabel}`,
        message: "Won't auto-reconnect after reboot.",
        dismissible: true,
        nodeId: node.id,
        actionLabel: "Devices",
        actionTarget: { page: "account", section: "devices", device: node.id },
        copyCommand: "hansonhub service install",
        copyLabel: "service install command",
      });
    }
  }

  const { outdatedNodes: detectedOutdated } = deriveOutdatedNodes(
    input.nodes,
    status?.update,
    input.referenceVersion,
  );
  if (status?.update?.updateAvailable && status.update.latestVersion && detectedOutdated.length === 0) {
    out.push({
      id: `advisory:update:${status.update.latestVersion}`,
      kind: "update_available",
      severity: "info",
      title: `HansOnHub v${status.update.latestVersion} available`,
      message: "A newer CLI & daemon release is ready to install.",
      dismissible: true,
      copyCommand: "hansonhub update",
      copyLabel: "update command",
      externalUrl: status.update.releaseUrl ?? undefined,
    });
  }

  const dismissed = input.dismissedAdvisoryIds ?? new Set<string>();
  return out.filter((item) => !item.dismissible || !dismissed.has(item.id));
}

function makeAlert(
  count: number,
  title: string,
  message: string,
  opts: { urgent?: boolean; focusId?: string; multiTitle?: string; multiMessage?: string } = {}
): NewNotificationAlert {
  return {
    count,
    title: count === 1 ? title : (opts.multiTitle ?? `${count} new notifications`),
    message: count === 1 ? message : (opts.multiMessage ?? `${message} (+${count - 1} more)`),
    urgent: opts.urgent ?? false,
    ...(opts.focusId ? { focusId: opts.focusId } : {}),
  };
}

/**
 * Canonical single source of truth for all Portal actionable notifications.
 * Used identically by `App.tsx` (header badge, document title, toasts, browser alerts)
 * and `WorkspaceView.tsx` (Notifications pane pill, urgency sections, Clear all).
 */
export function derivePortalNotifications(input: DerivePortalNotificationsInput): DerivedPortalNotifications {
  const nowMs = input.nowMs ?? Date.now();
  const profileIndex = buildProfileLookupIndex(input.profiles as PortalProfile[]);
  const isProtected = (item: { profileId?: string | null; nodeId?: string | null }) =>
    Boolean(resolveProfileFromIndex(profileIndex, item.nodeId, item.profileId)?.isProtected);

  const approvals = sortByRecencyDesc(
    input.approvals.filter((a) => a.status === "pending" && isNotExpiredAt(a.expiresAt, nowMs))
  );
  const proposals = sortByRecencyDesc(
    input.proposals.filter(
      (p) => !isProtected(p) && p.status === "pending" && isNotExpiredAt(p.expiresAt, nowMs) && !hasId(input.resolvedProposalIds, p.id)
    )
  );
  const settingProposals = sortByRecencyDesc(
    input.settingProposals.filter(
      (sp) => sp.status === "pending" && isNotExpiredAt(sp.expiresAt, nowMs) && !hasId(input.resolvedSettingIds, sp.id)
    )
  );
  const challenges = sortByRecencyDesc(
    (input.challenges ?? []).filter(
      (ch) =>
        !hasId(input.resolvedChallengeIds, ch.id) &&
        (ch.kind !== "takeover_handoff" ||
          Boolean(ch.nodeId && profileIndex.byExactKey.get(makeProfileKey(ch.nodeId, ch.profileId))?.isProtected === false)) &&
        (!ch.status || ch.status === "pending") &&
        (!ch.expiresAt || isNotExpiredAt(ch.expiresAt, nowMs))
    )
  );
  const vaultPluginProposals = sortByRecencyDesc(
    (input.vaultPluginProposals ?? []).filter((item) => isNotExpiredAt(item.expiresAt, nowMs))
  );
  const ownedDevicePairings = sortByRecencyDesc(
    (input.ownedDevicePairings ?? []).filter(
      (item) => isNotExpiredAt(item.expiresAt, nowMs) && !hasId(input.dismissedPairingIds, item.id)
    )
  );

  const systemAdvisories = buildSystemAdvisories(input, nowMs);
  const actionAdvisories = systemAdvisories.filter((item) => item.severity === "action");
  const infoAdvisories = systemAdvisories.filter((item) => item.severity === "info");

  const recoveries = input.profiles.filter(
    (p) =>
      !p.isProtected &&
      (p.recovery?.pending || p.recovery?.paused || p.healthStatus === "waiting_for_login" || p.healthStatus === "needs_reauth")
  );
  const recoveryPool =
    input.manualTakeoverProfile && !recoveries.includes(input.manualTakeoverProfile)
      ? [...recoveries, input.manualTakeoverProfile]
      : recoveries;
  const { visible: visibleRecoveries, live: liveRecoveries, clearable: clearableRecoveries } =
    partitionNotificationRecoveries(
      recoveryPool,
      input.dismissedRecoverySignatures ?? new Set<string>(),
      recoverySignature,
      input.nodes,
      nowMs
    );

  const providerIssues = (input.nodes ?? []).flatMap((node) =>
    node.status === "online"
      ? (node.issues ?? []).map((issue) => ({ ...issue, nodeId: node.id, focusId: `vault:${node.id}:${issue.id}` }))
      : []
  );

  const dismissedAdvisories = input.dismissedAdvisoryIds ?? new Set<string>();
  const { targetVersion: rawUpdateTarget, outdatedNodes: rawOutdatedNodes } = deriveOutdatedNodes(
    input.nodes,
    input.status?.update,
    input.referenceVersion,
  );
  const targets = [...new Set(rawOutdatedNodes.map(node => node.targetVersion))].sort();
  const rawUpdateGroupId =
    rawOutdatedNodes.length > 0 && rawUpdateTarget
      ? `advisory:daemon-update:${targets.join(",")}`
      : null;
  const updateDismissed = Boolean(rawUpdateGroupId && dismissedAdvisories.has(rawUpdateGroupId));
  const outdatedNodes = updateDismissed ? [] : rawOutdatedNodes;
  const updateTargetVersion = outdatedNodes.length > 0 ? rawUpdateTarget : null;
  const updateGroupId = outdatedNodes.length > 0 ? rawUpdateGroupId : null;
  const updateReleaseUrl = outdatedNodes.length > 0 ? (input.status?.update?.releaseUrl ?? null) : null;

  const commonIds = [
    ...challenges.map((c) => `challenge:${c.id}`),
    ...ownedDevicePairings.map((p) => `device-pair:${p.id}`),
    ...vaultPluginProposals.map((item) => `vault-plugin:${item.id}`),
    ...providerIssues.map((issue) => issue.focusId),
    ...(updateGroupId ? [updateGroupId] : []),
    ...approvals.map((a) => `approval:${a.id}`),
    ...proposals.map((p) => `proposal:${p.id}`),
    ...settingProposals.map((sp) => `setting:${sp.id}`),
    ...actionAdvisories.map((a) => a.id),
  ];
  const actionableIds = [
    ...liveRecoveries.map((p) => `recovery:${makeProfileKey(p.nodeId, p.id)}`),
    ...commonIds,
  ];
  const visibleIds = [
    ...visibleRecoveries.map((p) => `recovery:${makeProfileKey(p.nodeId, p.id)}`),
    ...commonIds,
    ...infoAdvisories.map((a) => a.id),
  ];

  const counts: PortalNotificationCounts = {
    approvals: approvals.length,
    proposals: proposals.length,
    settingProposals: settingProposals.length,
    challenges: challenges.length,
    liveRecoveries: liveRecoveries.length,
    clearableRecoveries: clearableRecoveries.length,
    vaultPluginProposals: vaultPluginProposals.length,
    ownedDevicePairings: ownedDevicePairings.length,
    actionAdvisories: actionAdvisories.length,
    infoAdvisories: infoAdvisories.length,
    total: actionableIds.length,
    visibleTotal: visibleIds.length,
    hasUrgent: liveRecoveries.length > 0 || challenges.some((c) => c.kind !== "auto_launch"),
  };

  const describeNewItems = (prev: ReadonlySet<string>): NewNotificationAlert | null => {
    const newCh = challenges.filter((c) => !prev.has(`challenge:${c.id}`));
    // The operator already has control. Keep recovery visible without sending a false sign-in alert.
    const newRec = liveRecoveries.filter((p) =>
      (p.streamMode !== "control" || p.recovery?.pending) &&
      !prev.has(`recovery:${makeProfileKey(p.nodeId, p.id)}`));
    const newPair = ownedDevicePairings.filter((p) => !prev.has(`device-pair:${p.id}`));
    const newApp = approvals.filter((a) => !prev.has(`approval:${a.id}`));
    const newProp = proposals.filter((p) => !prev.has(`proposal:${p.id}`));
    const newSet = settingProposals.filter((sp) => !prev.has(`setting:${sp.id}`));
    const newIss = providerIssues.filter((issue) => !prev.has(issue.focusId));
    const newPlug = vaultPluginProposals.filter((v) => !prev.has(`vault-plugin:${v.id}`));
    const newAdv = actionAdvisories.filter((a) => !prev.has(a.id));

    const count =
      newCh.length + newRec.length + newPair.length + newApp.length + newProp.length +
      newSet.length + newIss.length + newPlug.length + newAdv.length;
    if (count === 0) return null;

    const topCh = newCh.find((c) => c.kind !== "auto_launch") ?? (newRec.length === 0 ? newCh[0] : undefined);
    if (topCh) {
      const copy = describeChallenge(topCh);
      return makeAlert(count, copy.title, copy.message, {
        urgent: copy.urgent,
        focusId: `challenge:${topCh.id}`,
        multiTitle: `${count} new HansOnHub alerts`,
      });
    }
    if (newRec[0]) {
      const top = newRec[0];
      const msg = top.recovery?.pending
        ? `Action paused on ${top.name} — takeover needed`
        : `Sign-in takeover needed on ${top.name}`;
      return makeAlert(count, "Live takeover needed", msg, {
        urgent: true,
        focusId: `takeover:${top.nodeId ? `${top.nodeId}::` : ""}${top.id}`,
        multiTitle: `${count} new HansOnHub alerts`,
      });
    }
    if (newPair[0]) {
      return makeAlert(count, "Device re-pair request", `Re-pair requested for ${newPair[0].nodeName}`, {
        focusId: `device-pair:${newPair[0].id}`,
      });
    }
    if (newApp[0]) {
      const top = newApp[0];
      return makeAlert(count, "Approval needed", `${(top.actionType || "action").replaceAll("_", " ")} approval needed on ${formatHost(top.origin)}`, {
        focusId: `approval:${top.id}`,
      });
    }
    if (newProp[0]) {
      return makeAlert(count, "Policy request", `Policy request for ${formatHost(newProp[0].origin)}`, {
        focusId: `proposal:${newProp[0].id}`,
      });
    }
    if (newSet[0]) {
      return makeAlert(count, "Setting request", `Setting change request (${newSet[0].setting})`, {
        focusId: `setting:${newSet[0].id}`,
      });
    }
    if (newIss[0]) {
      const msg = `Review ${providerLabels[newIss[0].id]} in Account & Devices.`;
      return makeAlert(count, "Vault needs attention", msg, { focusId: newIss[0].focusId, multiMessage: msg });
    }
    if (newPlug[0]) {
      return makeAlert(
        count,
        "Local vault adapter request",
        `Review local vault adapter request for ${formatHost(newPlug[0].origin)}`,
        { multiMessage: `Review ${count} local notifications` }
      );
    }
    return makeAlert(count, newAdv[0]!.title, newAdv[0]!.message, {
      focusId: newAdv[0]!.id,
      multiMessage: `${newAdv[0]!.title} (+${count - 1} more)`,
    });
  };

  return {
    providerIssues,
    outdatedNodes,
    updateTargetVersion,
    updateGroupId,
    updateReleaseUrl,
    approvals,
    proposals,
    settingProposals,
    challenges,
    visibleRecoveries,
    liveRecoveries,
    clearableRecoveries,
    vaultPluginProposals,
    ownedDevicePairings,
    systemAdvisories,
    actionAdvisories,
    infoAdvisories,
    actionableIds,
    visibleIds,
    counts,
    describeNewItems,
  };
}

/** Return the newest unseen non-secret visibility switch notice for the Portal monochrome toast. */
export function pickLatestVisibilityNotice(
  notices: readonly PortalVisibilityNotice[] | undefined,
  seenIds: ReadonlySet<string>,
): { id: string; message: string; stage: PortalVisibilityNotice["stage"] } | null {
  if (!notices || notices.length === 0) return null;
  let newest: PortalVisibilityNotice | null = null;
  let newestTs = -1;
  for (const item of notices) {
    if (!item || typeof item.id !== "string" || seenIds.has(item.id)) continue;
    const ts = Date.parse(item.createdAt);
    const rank = Number.isFinite(ts) ? ts : 0;
    if (newest === null || rank >= newestTs) {
      newest = item;
      newestTs = rank;
    }
  }
  if (!newest) return null;
  const safeMessage = newest.message
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 96);
  if (!safeMessage) return null;
  return { id: newest.id, message: safeMessage, stage: newest.stage };
}
