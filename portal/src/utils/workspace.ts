import { isSsrfBlockedHostname } from "@hansonhub/contracts/ssrf-pure";
import type {
  DomainAuthState,
  PermissionTier,
  PortalApproval,
  PortalBlockedOrigin,
  PortalClient,
  PortalOriginPolicy,
  PortalPolicyProposal,
  PortalProfile,
  PortalProfileDomain,
  PortalSnapshot,
  PortalSettingKey,
  PortalSettingProposal,
} from "../types";
import {
  formatSiteDisplayHost,
  isMultiTenantBaseDomain,
  isWildcardOrigin,
  matchesPolicyOrigin,
} from "./origin-scope";

export interface WorkspaceJumpTarget {
  tab: "pending" | "reviewed";
  profileKey?: string;
  focusId: string;
}

export interface SiteRow {
  grantedBy?: PortalOriginPolicy["grantedBy"];
  key: string;
  focusId: string;
  origin: string;
  profileId: string;
  nodeId?: string;
  clientId?: string;
  clientIds: string[];
  policies: PortalOriginPolicy[];
  authState: DomainAuthState;
  interactMode: "allow" | "approve" | "deny";
  actionRules?: Record<string, PermissionTier>;
  hasCustomRules: boolean;
  hasMixedModes: boolean;
  isWildcard: boolean;
  isExpired: boolean;
  expiresAt?: string | null;
  policyId?: string;
  isDefaultAsk: boolean;
}

export interface ResolvedProposalEntry {
  item: PortalPolicyProposal;
  mode: "allow" | "approve" | "deny";
  state: "saving" | "saved";
}

export interface ResolvedSettingEntry {
  item: PortalSettingProposal;
  decision: "approved" | "denied";
  state: "saving" | "saved";
}

export interface ResolvedBlockedEntry {
  item: PortalBlockedOrigin;
  mode: "allow" | "approve" | "deny";
  state: "saving" | "saved";
}

export function makeProfileKey(nodeId: string | null | undefined, profileId: string): string {
  return `${nodeId ?? ""}::${profileId}`;
}

export function makeSiteKey(
  nodeId: string | null | undefined,
  profileId: string,
  origin: string
): string {
  return `${makeProfileKey(nodeId, profileId)}::${origin}`;
}

export function makeBlockedKey(
  item: Pick<PortalBlockedOrigin, "nodeId" | "profileId" | "clientId" | "origin">
): string {
  return `${item.nodeId ?? ""}::${item.profileId}::${item.clientId}::${item.origin}`;
}

export function formatHost(origin: string): string {
  return formatSiteDisplayHost(origin);
}

/* Return active non-revoked real AI clients for a machine, hiding legacy "default" when real clients exist. */
export function getActiveHubClients(clients: PortalClient[], nodeId?: string): PortalClient[] {
  const active = clients.filter((c) => !c.revokedAt);
  const scoped = nodeId
    ? active.filter((c) => !c.nodeId || c.nodeId === nodeId)
    : active;
  const realClients = scoped.filter((c) => c.id !== "default");
  return realClients.length > 0 ? realClients : scoped;
}

export function interactModeToTier(mode: "allow" | "approve" | "deny"): PermissionTier {
  if (mode === "allow") return "auto";
  if (mode === "deny") return "block";
  return "ask";
}

export function tierToInteractMode(tier: PermissionTier): "allow" | "approve" | "deny" {
  if (tier === "auto") return "allow";
  if (tier === "block") return "deny";
  return "approve";
}

export function formatTierLabel(value: PermissionTier | "allow" | "approve" | "deny"): string {
  if (value === "auto" || value === "allow") return "Allow";
  if (value === "block" || value === "deny") return "Block";
  return "Ask";
}

export function formatSettingLabel(setting: PortalSettingKey): string {
  switch (setting) {
    case "autoLaunch":
      return "Auto-launch";
    case "stagingEnabled":
      return "File staging";
    case "keepAwake":
      return "Keep awake";
    case "telemetry_enabled":
      return "Anonymous telemetry";
    default:
      return String(setting);
  }
}

export const NOTIFICATION_STALE_MS = 30 * 60 * 1000;

export type RecoveryNotificationState = "live" | "expired" | "offline" | "informational";

export function formatRelativeTime(iso: string | null): string {
  if (!iso) return "never";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  return `${days}d ago`;
}

/** Format both relative age and exact local fire time (e.g. "11h ago · 3:33 AM"). */
export function formatNotificationTimestamp(iso: string | null, nowMs = Date.now()): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  const rel =
    diffSec < 60
      ? "just now"
      : diffSec < 3600
        ? `${Math.floor(diffSec / 60)}m ago`
        : diffSec < 86400
          ? `${Math.floor(diffSec / 3600)}h ago`
          : `${Math.floor(diffSec / 86400)}d ago`;
  const d = new Date(ts);
  const timeStr = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (diffSec >= 86400) {
    const dateStr = d.toLocaleDateString([], { month: "short", day: "numeric" });
    return `${rel} · ${dateStr}, ${timeStr}`;
  }
  return `${rel} · ${timeStr}`;
}

/** True when a profile has a paused/pending or needs_reauth takeover signal. */
export function isLiveTakeoverProfile(profile: PortalProfile): boolean {
  return Boolean(
    profile.recovery?.paused ||
    profile.recovery?.pending ||
    profile.healthStatus === "waiting_for_login" ||
    profile.healthStatus === "needs_reauth",
  );
}

/** Return the most relevant ISO timestamp for a takeover/recovery notification card. */
export function getRecoveryTimestamp(profile: PortalProfile): string | null {
  return profile.recovery?.recordedAt ?? profile.recovery?.pausedAt ?? profile.updatedAt ?? null;
}

function parseTimestampMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) ? ts : 0;
}

/**
 * Classify a takeover/recovery notification as truly active (`live`), `expired` (>30m without a
 * pending write), `offline` (device unreachable), or `informational`.
 */
export function getRecoveryNotificationState(
  profile: PortalProfile,
  nodes?: ReadonlyArray<{ id: string; status: string }>,
  nowMs = Date.now(),
): RecoveryNotificationState {
  if (!isLiveTakeoverProfile(profile)) return "informational";
  if (nodes && profile.nodeId) {
    const ownerNode = nodes.find((n) => n.id === profile.nodeId);
    if (ownerNode && ownerNode.status !== "online") return "offline";
  }
  if (!profile.recovery?.pending) {
    const ts = parseTimestampMs(getRecoveryTimestamp(profile));
    if (ts > 0 && nowMs - ts >= NOTIFICATION_STALE_MS) return "expired";
  }
  return "live";
}

/**
 * Sort takeover/recovery notifications by urgency first (pending interrupted write -> live takeover ->
 * expired -> offline -> informational), then newest-first within each urgency tier.
 */
export function sortNotificationRecoveries(
  profiles: readonly PortalProfile[],
  nodes?: ReadonlyArray<{ id: string; status: string }>,
  nowMs = Date.now(),
): PortalProfile[] {
  const urgency = (p: PortalProfile): number => {
    const state = getRecoveryNotificationState(p, nodes, nowMs);
    if (state === "live" && p.recovery?.pending) return 0;
    if (state === "live") return 1;
    if (state === "expired") return 2;
    if (state === "offline") return 3;
    return 4;
  };
  return [...profiles].sort((a, b) => {
    const uDiff = urgency(a) - urgency(b);
    if (uDiff !== 0) return uDiff;
    const tDiff = parseTimestampMs(getRecoveryTimestamp(b)) - parseTimestampMs(getRecoveryTimestamp(a));
    if (tDiff !== 0) return tDiff;
    return a.name.localeCompare(b.name);
  });
}

/** Sort timestamped notification items newest-first, preferring createdAt over expiresAt. */
export function sortByRecencyDesc<T extends { createdAt?: string | null; expiresAt?: string | null }>(
  items: readonly T[],
): T[] {
  return [...items].sort((a, b) => {
    const hasCreatedA = parseTimestampMs(a.createdAt) > 0;
    const hasCreatedB = parseTimestampMs(b.createdAt) > 0;
    if (hasCreatedA && hasCreatedB) {
      return parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt);
    }
    if (hasCreatedA !== hasCreatedB) {
      return hasCreatedA ? -1 : 1;
    }
    return parseTimestampMs(b.expiresAt) - parseTimestampMs(a.expiresAt);
  });
}

/**
 * Partition recovery notifications into visible items, truly active (`live`) items, and clearable items.
 * Live (online + unexpired or pending write) takeovers are protected from accidental dismissal;
 * expired, offline, and informational cards remain visible with clear status labels until cleared.
 */
export function partitionNotificationRecoveries(
  profiles: readonly PortalProfile[],
  dismissed: ReadonlySet<string>,
  signatureOf: (profile: PortalProfile) => string,
  nodes?: ReadonlyArray<{ id: string; status: string }>,
  nowMs = Date.now(),
): { visible: PortalProfile[]; live: PortalProfile[]; clearable: PortalProfile[] } {
  const sorted = sortNotificationRecoveries(profiles, nodes, nowMs);
  const visible: PortalProfile[] = [];
  const live: PortalProfile[] = [];
  const clearable: PortalProfile[] = [];
  for (const profile of sorted) {
    const state = getRecoveryNotificationState(profile, nodes, nowMs);
    const isLockedLive = state === "live" && Boolean(profile.recovery?.paused || profile.recovery?.pending);
    if (isLockedLive) {
      live.push(profile);
      visible.push(profile);
    } else if (!dismissed.has(signatureOf(profile))) {
      if (state === "live") {
        live.push(profile);
      } else {
        clearable.push(profile);
      }
      visible.push(profile);
    }
  }
  return { visible, live, clearable };
}

export function formatExpiry(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffMs = ts - Date.now();
  if (diffMs <= 0) return "Expired";
  const diffMin = Math.ceil(diffMs / 60_000);
  if (diffMin < 60) return `Expires in ${diffMin}m`;
  const d = new Date(ts);
  return `Expires ${d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
}

/** Compact relative expiry for tight mobile rows and inline control chips (e.g. "in 45m", "in 4h", "in 5d"). */
export function formatShortExpiry(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffMs = ts - Date.now();
  if (diffMs <= 0) return "Expired";
  const diffMin = Math.ceil(diffMs / 60_000);
  if (diffMin < 60) return `in ${diffMin}m`;
  const diffHr = Math.round(diffMs / 3_600_000);
  if (diffHr < 48) return `in ${diffHr}h`;
  const diffDay = Math.round(diffMs / 86_400_000);
  return `in ${diffDay}d`;
}

export function isNotExpired(iso: string): boolean {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return true;
  return ts > Date.now();
}

export function isBlockedAlreadyCovered(
  item: PortalBlockedOrigin,
  policies: PortalOriginPolicy[]
): boolean {
  return policies.some(
    (p) =>
      !p.revokedAt &&
      p.profileId === item.profileId &&
      matchesPolicyOrigin(p.origin, item.origin) &&
      (!item.nodeId || !p.nodeId || p.nodeId === item.nodeId) &&
      (p.clientId === item.clientId || p.clientId === "default")
  );
}

function mergePolicyActionRules(
  policies: PortalOriginPolicy[]
): Record<string, PermissionTier> | undefined {
  const merged: Record<string, PermissionTier> = {};
  for (const policy of policies) {
    if (!policy.actionRules) continue;
    for (const [category, tier] of Object.entries(policy.actionRules)) {
      if (tier === "block" || !merged[category]) {
        merged[category] = tier;
      }
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function pickGroupInteractMode(policies: PortalOriginPolicy[]): "allow" | "approve" | "deny" {
  let sawApprove = false;
  for (const policy of policies) {
    const mode: "allow" | "approve" | "deny" =
      policy.readAllowed === false ? "deny" : policy.interactMode;
    if (mode === "allow") return "allow";
    if (mode === "approve") sawApprove = true;
  }
  return sawApprove ? "approve" : "deny";
}

/* Build deduplicated Hub-grouped site rows for a specific (nodeId, profileId) pair, merging synced domains and multi-client policies. */
export function buildProfileSiteRows(
  profile: PortalProfile,
  profileDomains: PortalProfileDomain[],
  policies: PortalOriginPolicy[],
  optimisticSiteModes?: Record<string, "allow" | "approve" | "deny">
): SiteRow[] {
  const domainByOrigin = new Map<string, PortalProfileDomain>();
  for (const domain of profileDomains) {
    if (domain.profileId !== profile.id) continue;
    if (profile.nodeId && domain.nodeId && domain.nodeId !== profile.nodeId) continue;
    domainByOrigin.set(domain.origin, domain);
  }

  const policiesByOrigin = new Map<string, PortalOriginPolicy[]>();
  for (const policy of policies) {
    if (policy.revokedAt || policy.profileId !== profile.id) continue;
    if (profile.nodeId && policy.nodeId && policy.nodeId !== profile.nodeId) continue;
    const list = policiesByOrigin.get(policy.origin);
    if (list) list.push(policy);
    else policiesByOrigin.set(policy.origin, [policy]);
  }

  const allOrigins = new Set<string>([...domainByOrigin.keys(), ...policiesByOrigin.keys()]);
  const rows: SiteRow[] = [];

  for (const origin of allOrigins) {
    const domain = domainByOrigin.get(origin);
    const originPolicies = policiesByOrigin.get(origin) ?? [];
    const siteKey = makeSiteKey(profile.nodeId, profile.id, origin);
    const optimistic = optimisticSiteModes?.[siteKey];

    if (originPolicies.length === 0 && domain) {
      rows.push({
        key: siteKey,
        focusId: `site:${siteKey}`,
        origin,
        profileId: profile.id,
        nodeId: domain.nodeId ?? profile.nodeId,
        clientIds: [],
        policies: [],
        authState: domain.authState,
        interactMode: optimistic ?? "approve",
        hasCustomRules: false,
        hasMixedModes: false,
        isWildcard: isWildcardOrigin(origin),
        isExpired: false,
        expiresAt: null,
        isDefaultAsk: !optimistic,
      });
      continue;
    }

    const activePolicies = originPolicies.filter(
      (p) => !p.expiresAt || isNotExpired(p.expiresAt)
    );
    const effectivePolicies = activePolicies.length > 0 ? activePolicies : originPolicies;
    const isExpired = activePolicies.length === 0 && originPolicies.some((p) => Boolean(p.expiresAt));
    const primary =
      effectivePolicies.find((p) => p.clientId !== "default") ?? effectivePolicies[0];
    const clientIds = Array.from(new Set(effectivePolicies.map((p) => p.clientId)));
    const actionRules = mergePolicyActionRules(effectivePolicies);
    const hasCustomRules = Boolean(
      actionRules && Object.values(actionRules).some((tier) => tier === "block")
    );
    const distinctModes = new Set(
      effectivePolicies.map((p) => (p.readAllowed === false ? "deny" : p.interactMode))
    );
    const soonestExpiry = effectivePolicies
      .map((p) => p.expiresAt)
      .filter((ts): ts is string => typeof ts === "string" && ts.length > 0)
      .sort()[0] ?? null;

    rows.push({
      key: siteKey,
      focusId: `site:${siteKey}`,
      origin,
      profileId: profile.id,
      nodeId: primary?.nodeId ?? domain?.nodeId ?? profile.nodeId,
      clientId: primary?.clientId,
      clientIds,
      policies: effectivePolicies,
      grantedBy: effectivePolicies.some((p) => p.grantedBy === "agent") ? "agent" : "operator",
      authState: domain?.authState ?? "unknown",
      interactMode: optimistic ?? pickGroupInteractMode(effectivePolicies),
      actionRules,
      hasCustomRules,
      hasMixedModes: !optimistic && distinctModes.size > 1,
      isWildcard: isWildcardOrigin(origin),
      isExpired,
      expiresAt: soonestExpiry,
      policyId: primary?.id,
      isDefaultAsk: false,
    });
  }

  return rows.sort((a, b) => formatHost(a.origin).localeCompare(formatHost(b.origin)));
}

export function countProfilePending(
  profile: PortalProfile,
  proposals: PortalPolicyProposal[],
  settingProposals: PortalSettingProposal[],
  approvals: PortalApproval[],
  blockedOrigins: PortalBlockedOrigin[],
  policies: PortalOriginPolicy[],
  resolvedProposalIds: Set<string>,
  resolvedSettingIds: Set<string>,
  resolvedBlockedKeys: Set<string>
): number {
  const matchesProfile = (nodeId: string | null | undefined, profileId: string | null) =>
    profileId === profile.id && (!profile.nodeId || !nodeId || nodeId === profile.nodeId);

  let count = 0;
  for (const pr of proposals) {
    if (
      pr.status === "pending" &&
      isNotExpired(pr.expiresAt) &&
      !resolvedProposalIds.has(pr.id) &&
      matchesProfile(pr.nodeId, pr.profileId)
    ) {
      count += 1;
    }
  }
  for (const sp of settingProposals) {
    if (
      sp.status === "pending" &&
      isNotExpired(sp.expiresAt) &&
      !resolvedSettingIds.has(sp.id) &&
      matchesProfile(sp.nodeId, sp.profileId)
    ) {
      count += 1;
    }
  }
  for (const ap of approvals) {
    if (ap.status === "pending" && isNotExpired(ap.expiresAt) && matchesProfile(ap.nodeId, ap.profileId)) {
      count += 1;
    }
  }
  void blockedOrigins;
  void policies;
  void resolvedBlockedKeys;
  return count;
}

/* Auto-select priority: profile with pending requests -> profile with most sites/policies -> first profile. */
export function pickDefaultProfileKey(
  profiles: PortalProfile[],
  profileDomains: PortalProfileDomain[],
  policies: PortalOriginPolicy[],
  proposals: PortalPolicyProposal[],
  settingProposals: PortalSettingProposal[],
  approvals: PortalApproval[],
  blockedOrigins: PortalBlockedOrigin[]
): string {
  if (profiles.length === 0) return "";
  const emptySet = new Set<string>();

  let bestKey = "";
  let bestScore = -1;

  for (const profile of profiles) {
    const pending = countProfilePending(
      profile,
      proposals,
      settingProposals,
      approvals,
      blockedOrigins,
      policies,
      emptySet,
      emptySet,
      emptySet
    );
    const sites = buildProfileSiteRows(profile, profileDomains, policies).length;
    // Pending requests strictly outrank site count; site count breaks ties before original order.
    const score = (pending > 0 ? 1_000_000 + pending * 1_000 : 0) + sites;
    if (score > bestScore) {
      bestScore = score;
      bestKey = makeProfileKey(profile.nodeId, profile.id);
    }
  }

  return bestKey;
}

export interface ProfileLookupIndex {
  byExactKey: Map<string, PortalProfile>;
  byUniqueProfileId: Map<string, PortalProfile>;
  ambiguousProfileIds: Set<string>;
}

/** Build O(1) exact and unique-profileId lookup maps once per profiles snapshot (HH-64). */
export function buildProfileLookupIndex(profiles: readonly PortalProfile[]): ProfileLookupIndex {
  const byExactKey = new Map<string, PortalProfile>();
  const byUniqueProfileId = new Map<string, PortalProfile>();
  const ambiguousProfileIds = new Set<string>();
  for (const profile of profiles) {
    byExactKey.set(makeProfileKey(profile.nodeId, profile.id), profile);
    if (ambiguousProfileIds.has(profile.id)) continue;
    if (byUniqueProfileId.has(profile.id)) {
      byUniqueProfileId.delete(profile.id);
      ambiguousProfileIds.add(profile.id);
    } else {
      byUniqueProfileId.set(profile.id, profile);
    }
  }
  return { byExactKey, byUniqueProfileId, ambiguousProfileIds };
}

/** Resolve an owning profile in O(1) using a prebuilt ProfileLookupIndex (exact key, then unique profileId fallback). */
export function resolveProfileFromIndex(
  index: ProfileLookupIndex,
  nodeId: string | null | undefined,
  profileId: string | null | undefined
): PortalProfile | null {
  if (!profileId) return null;
  if (nodeId) {
    const exact = index.byExactKey.get(makeProfileKey(nodeId, profileId));
    if (exact) return exact;
  }
  const only = index.byUniqueProfileId.get(profileId);
  if (only && (!nodeId || !only.nodeId || only.nodeId === nodeId)) {
    return only;
  }
  return null;
}

/* Resolve an item's owning profile key strictly by (nodeId, profileId), falling back to a unique profileId match. */
export function resolveOwningProfileKey(
  profiles: PortalProfile[],
  nodeId: string | null | undefined,
  profileId: string | null | undefined
): string | null {
  if (!profileId) return null;
  if (nodeId) {
    const exactKey = makeProfileKey(nodeId, profileId);
    if (profiles.some((p) => makeProfileKey(p.nodeId, p.id) === exactKey)) {
      return exactKey;
    }
  }
  const byId = profiles.filter((p) => p.id === profileId);
  const only = byId.length === 1 ? byId[0] : undefined;
  if (only && (!nodeId || !only.nodeId || only.nodeId === nodeId)) {
    return makeProfileKey(only.nodeId, only.id);
  }
  return null;
}

/* Humanize action category identifiers for readable Advanced rules display. */
export function formatActionCategoryLabel(category: string): string {
  const normalized = category.trim().toLowerCase();
  if (normalized === "password_change") return "Password changes";
  if (normalized === "account_delete") return "Account deletion";
  if (normalized === "scroll") return "Scrolling";
  if (normalized === "screenshot") return "Screenshots";
  if (normalized === "file_upload" || normalized === "upload") return "File uploads";
  if (normalized === "file_download" || normalized === "download") return "File downloads";
  const words = normalized.split(/[_\s-]+/).filter(Boolean);
  if (words.length === 0) return category;
  return words.map((w, i) => (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(" ");
}

export type ParsedOriginResult =
  | { ok: true; origin: string; host: string; hadPath: boolean; isHttp: boolean; isWildcard: boolean }
  | { ok: false; error: string };

const WILDCARD_INPUT_RE = /^(?:(https?):\/\/)?\*\.([a-z0-9.-]+)(?:\/.*)?$/i;

/* Parse bare hosts ("github.com"), wildcard base domains ("*.google.com"), or pasted URLs into canonical HTTP(S) origins. */
export function normalizeSiteOriginInput(raw: string): ParsedOriginResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "Enter a site domain such as github.com." };
  }
  const wildcardMatch = WILDCARD_INPUT_RE.exec(trimmed);
  if (wildcardMatch) {
    const scheme = (wildcardMatch[1] ?? "https").toLowerCase();
    const rawHost = (wildcardMatch[2] ?? "").toLowerCase();
    if (!rawHost || !rawHost.includes(".") || rawHost.startsWith(".") || rawHost.endsWith(".")) {
      return { ok: false, error: "Enter a valid wildcard domain such as *.google.com." };
    }
    if (isMultiTenantBaseDomain(rawHost)) {
      return {
        ok: false,
        error: `Wildcard grouping is disabled for shared host ${rawHost}.`,
      };
    }
    let parsedBase: URL;
    try {
      parsedBase = new URL(`${scheme}://${rawHost}`);
    } catch {
      return { ok: false, error: "Enter a valid wildcard domain such as *.google.com." };
    }
    if (parsedBase.port) {
      return { ok: false, error: "Wildcard rules cannot include a port number." };
    }
    if (isSsrfBlockedHostname(parsedBase.hostname) || /^\d+\.\d+\.\d+\.\d+$/.test(parsedBase.hostname)) {
      return {
        ok: false,
        error: "Loopback and private network hosts are blocked by SSRF policy by default (set HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1 on the node for local testing).",
      };
    }
    return {
      ok: true,
      origin: `${scheme}://*.${parsedBase.hostname}`,
      host: `*.${parsedBase.hostname}`,
      hadPath: false,
      isHttp: scheme === "http",
      isWildcard: true,
    };
  }

  const hasScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { ok: false, error: "Enter a valid site domain (for example, github.com)." };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "Only http:// and https:// sites are supported." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Remove embedded credentials from the URL." };
  }
  if (isSsrfBlockedHostname(parsed.hostname)) {
    return {
      ok: false,
      error: "Loopback and private network hosts are blocked by SSRF policy by default (set HANSONHUB_ALLOW_LOOPBACK_ORIGINS=1 on the node for local testing).",
    };
  }
  if (!parsed.hostname || !parsed.hostname.includes(".")) {
    return { ok: false, error: "Enter a full domain name such as github.com." };
  }
  const hadPath =
    (parsed.pathname !== "/" && parsed.pathname !== "") ||
    Boolean(parsed.search) ||
    Boolean(parsed.hash);
  return {
    ok: true,
    origin: parsed.origin,
    host: parsed.host,
    hadPath,
    isHttp: parsed.protocol === "http:",
    isWildcard: false,
  };
}

// Resolve resource hints inside the operator's portal. The MCP link never needs to carry
// private URLs or reveal the profile's other blocked origins to a basic client.
export function backgroundReview(snapshot: Pick<PortalSnapshot, "blockedOrigins" | "profiles" | "policies">,
  key: string): WorkspaceJumpTarget | null {
  const match = snapshot.blockedOrigins.find((entry) =>
    [entry.nodeId, entry.profileId, entry.clientId].join("::") === key &&
    !entry.isTracker && !isBlockedAlreadyCovered(entry, snapshot.policies) &&
    entry.resourceTypes?.some((type) => ["script", "fetch", "xhr", "sub_frame"].includes(type))
  );
  if (!match) return null;
  const profileKey = resolveOwningProfileKey(snapshot.profiles, match.nodeId, match.profileId);
  return profileKey ? { tab: "pending", profileKey, focusId: "blocked:" + makeBlockedKey(match) } : null;
}

// Reuse search targets so links cannot select a different device with the same profile ID.
export function resolvePortalFocus(snapshot: PortalSnapshot, focusId: string): WorkspaceJumpTarget | null {
  if (focusId.startsWith("profile:")) {
    const profileKey = focusId.slice("profile:".length);
    const match = snapshot.profiles.find(p => makeProfileKey(p.nodeId, p.id) === profileKey);
    return match ? { tab: "reviewed", profileKey, focusId } : null;
  }
  if (focusId.startsWith("background:")) return backgroundReview(snapshot, focusId.slice("background:".length));
  if (focusId.startsWith("site:")) {
    const key = focusId.slice(5);
    for (const profile of snapshot.profiles) {
      const profileKey = makeProfileKey(profile.nodeId, profile.id);
      const row = buildProfileSiteRows(profile, snapshot.profileDomains, snapshot.policies)
        .find((item) => item.focusId === focusId || item.policies.some((p) => p.id === key));
      if (row) return { tab: "reviewed", profileKey, focusId: row.focusId };
    }
    return null;
  }
  if (focusId.startsWith("setting:")) {
    const settingId = focusId.slice("setting:".length);
    const item = snapshot.settingProposals.find((entry) => entry.id === settingId);
    if (!item || item.status !== "pending" || !isNotExpired(item.expiresAt)) return null;
    const profileKey = item.profileId
      ? (resolveOwningProfileKey(snapshot.profiles, item.nodeId, item.profileId) ?? undefined)
      : undefined;
    return { tab: "pending", profileKey, focusId };
  }
  if (focusId.startsWith("challenge:")) {
    const challengeId = focusId.slice("challenge:".length);
    const item = (snapshot.challenges ?? []).find((entry) => entry.id === challengeId);
    if (!item || (item.status && item.status !== "pending") || (item.expiresAt && !isNotExpired(item.expiresAt))) {
      return null;
    }
    const profileKey = item.profileId
      ? (resolveOwningProfileKey(snapshot.profiles, item.nodeId, item.profileId) ?? undefined)
      : undefined;
    return { tab: "pending", profileKey, focusId };
  }
  const pending = focusId.startsWith("proposal:") ? snapshot.proposals
    : focusId.startsWith("approval:") ? snapshot.approvals : [];
  const item = pending.find((entry) => entry.id === focusId.slice(focusId.indexOf(":") + 1));
  if (!item || item.status !== "pending" || !isNotExpired(item.expiresAt)) return null;
  const profileKey = resolveOwningProfileKey(snapshot.profiles, item.nodeId, item.profileId);
  return profileKey ? { tab: "pending", profileKey, focusId } : null;
}

const COMPACT_COUNT_TIERS: ReadonlyArray<{ unit: number; suffix: string }> = [
  { unit: 1_000_000_000_000, suffix: "T" },
  { unit: 1_000_000_000, suffix: "B" },
  { unit: 1_000_000, suffix: "M" },
  { unit: 1_000, suffix: "k" },
];

/**
 * Format an activity/item count with:
 * - Exact integers up to 999 (`0`, `42`, `350`, `999`)
 * - Compact `k` / `M` / `B` / `T` above 999 with at most 3 digits and at most 1 decimal place
 *   (`1k`, `1k+`, `1.1k`, `1.1k+`, `10k+`, `10.2k+`, `99.9k+`, `100k`, `200k+`, `1M`, `1.1M+`)
 * - Never rounds up past the true count; appends `+` whenever truncated or `hasMore` is true.
 */
export function formatCompactCount(rawCount: number, hasMore = false): string {
  const count = Number.isFinite(rawCount) ? Math.max(0, Math.floor(rawCount)) : 0;
  if (count < 1_000) {
    return `${count}${hasMore ? "+" : ""}`;
  }

  for (const { unit, suffix } of COMPACT_COUNT_TIERS) {
    if (count < unit) continue;
    const scaled = count / unit;
    if (scaled < 100) {
      // 1-2 whole digits: allow up to 1 decimal place (3 digits max: X.X or XX.X).
      const step = unit / 10;
      const tenthsInt = Math.floor(count / step);
      const exactRepresented = tenthsInt * step;
      const numStr =
        tenthsInt % 10 === 0 ? String(tenthsInt / 10) : (tenthsInt / 10).toFixed(1);
      const truncated = count > exactRepresented || hasMore;
      return `${numStr}${suffix}${truncated ? "+" : ""}`;
    }
    // 3 whole digits (100..999): 0 decimal places to stay within 3 digits max.
    const whole = Math.floor(count / unit);
    const truncated = count > whole * unit || hasMore;
    return `${whole}${suffix}${truncated ? "+" : ""}`;
  }

  return `${count}${hasMore ? "+" : ""}`;
}
