import { createElement, type ReactNode } from "react";
import { PortalIcon } from "../../components/Icons";
import type { SiteCustomizePayload } from "../../components/ProfilePolicies";
import type { SegmentedOption } from "../../components/SegmentedControl";
import type {
  CloudEnvKey,
  Navigate,
  PermissionTier,
  PortalAccountInfo,
  PortalAdapter,
  PortalApproval,
  PortalAuditCounts,
  PortalAuditEvent,
  PortalBlockedOrigin,
  PortalClient,
  PortalLiveChallenge,
  PortalMode,
  PortalNode,
  PortalOriginPolicy,
  PortalOwnedDevicePairing,
  PortalPolicyProposal,
  PortalProfile,
  PortalProfileDomain,
  PortalSettingProposal,
  PortalStatusSummary,
  PortalVaultPluginProposal,
} from "../../types";
import type { DerivedPortalNotifications } from "../../utils/notifications";
import type {
  ResolvedBlockedEntry,
  ResolvedProposalEntry,
  ResolvedSettingEntry,
} from "../../utils/workspace";

export interface WorkspaceViewProps {
  navigate: Navigate;
  target: { device?: string; client?: string; takeover?: string; takeoverHandoffId?: string };
  adapter: PortalAdapter;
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
    options?: { useWildcard?: boolean },
  ) => void;
  onDecideSettingProposal: (proposal: PortalSettingProposal, decision: "approved" | "denied") => void;
  onDecideBlockedOrigin: (item: PortalBlockedOrigin, mode: "allow" | "approve" | "deny") => void;
  onDecideApproval: (
    approvalId: string,
    decision: "approved" | "denied",
    remember?: boolean,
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

export interface WorkspaceOwnershipBuckets {
  approvalsByProfile: Map<string, PortalApproval[]>;
  proposalsByProfile: Map<string, PortalPolicyProposal[]>;
  blockedByProfile: Map<string, PortalBlockedOrigin[]>;
  otherApprovals: PortalApproval[];
  otherProposals: PortalPolicyProposal[];
  otherSettings: PortalSettingProposal[];
  otherBlocked: PortalBlockedOrigin[];
}

export const AUDIT_FILTERS: ReadonlyArray<{
  id: "all" | "allowed" | "pending" | "blocked";
  label: string;
}> = [
  { id: "all", label: "All" },
  { id: "allowed", label: "Allowed" },
  { id: "pending", label: "Pending" },
  { id: "blocked", label: "Blocked" },
];

export const TIER_OPTIONS: ReadonlyArray<SegmentedOption<"allow" | "approve" | "deny">> = [
  { value: "deny", label: "Block", tone: "deny" },
  { value: "approve", label: "Ask", tone: "approve" },
  { value: "allow", label: "Allow", tone: "allow" },
];

export const PENDING_TIER_OPTIONS: ReadonlyArray<SegmentedOption<"allow" | "approve" | "pending" | "deny">> = [
  { value: "deny", label: "Block", tone: "deny" },
  { value: "pending", label: "Pending", tone: "pending" },
  { value: "approve", label: "Ask", tone: "approve" },
  { value: "allow", label: "Allow", tone: "allow" },
];

export const SETTING_DECISION_OPTIONS: ReadonlyArray<SegmentedOption<"approved" | "denied">> = [
  { value: "denied", label: "Decline", tone: "deny" },
  { value: "approved", label: "Allow", tone: "allow" },
];

export const PENDING_SETTING_OPTIONS: ReadonlyArray<SegmentedOption<"approved" | "pending" | "denied">> = [
  { value: "denied", label: "Decline", tone: "deny" },
  { value: "pending", label: "Pending", tone: "pending" },
  { value: "approved", label: "Allow", tone: "allow" },
];

export const AUDIT_PREVIEW_COUNT = 4;
export const AUDIT_SNAPSHOT_WINDOW = 100;
export const AUDIT_PAGE_SIZE = 50;

export function formatVersionDelta(from: string, to: string): string {
  const fromDash = from.indexOf("-");
  const toDash = to.indexOf("-");
  if (fromDash > 0 && toDash > 0 && from.slice(0, fromDash) === to.slice(0, toDash)) {
    return `v${from} → ${to.slice(toDash + 1)}`;
  }
  return `v${from} → v${to}`;
}

export function formatAuditAge(iso: string, now: number): string {
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) return "—";
  const minutes = Math.floor(Math.max(0, now - timestamp) / 60_000);
  if (minutes < 1) return "Now";
  if (minutes < 60) return minutes + "m";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + "h";
  return Math.floor(hours / 24) + "d";
}

export function auditDecision(decision: string): "allowed" | "pending" | "blocked" | undefined {
  switch (decision.toLowerCase()) {
    case "allow":
    case "allowed":
    case "approved":
      return "allowed";
    case "pending":
    case "pending_approval":
    case "ask":
      return "pending";
    case "deny":
    case "denied":
    case "block":
    case "blocked":
    case "error":
      return "blocked";
    default:
      return undefined;
  }
}

export function renderInlineStatus(state: "saving" | "saved" | undefined): ReactNode {
  if (state === "saving") {
    return createElement("span", { className: "inline-save-pill is-saving" }, "Saving…");
  }
  if (state === "saved") {
    return createElement(
      "span",
      { className: "inline-save-pill is-saved" },
      createElement(PortalIcon, { name: "check", size: 11 }),
      createElement("span", null, "Saved"),
    );
  }
  return null;
}
