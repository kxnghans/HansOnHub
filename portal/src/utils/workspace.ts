import type {
  DomainAuthState,
  PermissionTier,
  PortalApproval,
  PortalBlockedOrigin,
  PortalOriginPolicy,
  PortalPolicyProposal,
  PortalProfile,
  PortalProfileDomain,
  PortalSettingKey,
  PortalSettingProposal,
} from "../types";

export interface WorkspaceJumpTarget {
  tab: "pending" | "reviewed";
  profileKey?: string;
  focusId: string;
}

export interface SiteRow {
  key: string;
  focusId: string;
  origin: string;
  profileId: string;
  nodeId?: string;
  clientId?: string;
  authState: DomainAuthState;
  interactMode: "allow" | "approve" | "deny";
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
  try {
    return new URL(origin).host || origin;
  } catch {
    return origin.replace(/^https?:\/\//i, "");
  }
}

export function hostGlyph(origin: string): string {
  const host = formatHost(origin).replace(/^www\./i, "");
  return (host[0] ?? "S").toUpperCase();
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
  if (value === "auto" || value === "allow") return "Auto";
  if (value === "block" || value === "deny") return "Deny";
  return "Ask";
}

export function formatSettingLabel(setting: PortalSettingKey): string {
  switch (setting) {
    case "autoLaunch":
      return "Auto-launch";
    case "stagingEnabled":
      return "File staging";
    case "keepAwake":
      return "Keep machine awake";
    case "telemetry_enabled":
      return "Anonymous telemetry";
  }
}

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
      p.origin === item.origin &&
      (!item.nodeId || !p.nodeId || p.nodeId === item.nodeId) &&
      (p.clientId === item.clientId || p.clientId === "default")
  );
}

/* Build deduplicated site rows for a specific (nodeId, profileId) pair, merging synced domains and policies. */
export function buildProfileSiteRows(
  profile: PortalProfile,
  profileDomains: PortalProfileDomain[],
  policies: PortalOriginPolicy[],
  optimisticSiteModes?: Record<string, "allow" | "approve" | "deny">
): SiteRow[] {
  const map = new Map<string, SiteRow>();

  for (const domain of profileDomains) {
    if (domain.profileId !== profile.id) continue;
    if (profile.nodeId && domain.nodeId && domain.nodeId !== profile.nodeId) continue;
    const siteKey = makeSiteKey(profile.nodeId, profile.id, domain.origin);
    map.set(domain.origin, {
      key: siteKey,
      focusId: `site:${siteKey}`,
      origin: domain.origin,
      profileId: profile.id,
      nodeId: domain.nodeId ?? profile.nodeId,
      authState: domain.authState,
      interactMode: optimisticSiteModes?.[siteKey] ?? "approve",
      isDefaultAsk: !optimisticSiteModes?.[siteKey],
    });
  }

  for (const policy of policies) {
    if (policy.revokedAt || policy.profileId !== profile.id) continue;
    if (profile.nodeId && policy.nodeId && policy.nodeId !== profile.nodeId) continue;
    const existing = map.get(policy.origin);
    const siteKey = makeSiteKey(profile.nodeId, profile.id, policy.origin);
    const serverMode: "allow" | "approve" | "deny" =
      policy.readAllowed === false ? "deny" : policy.interactMode;
    map.set(policy.origin, {
      key: siteKey,
      focusId: `site:${siteKey}`,
      origin: policy.origin,
      profileId: profile.id,
      nodeId: policy.nodeId ?? existing?.nodeId ?? profile.nodeId,
      clientId: policy.clientId,
      authState: existing?.authState ?? "unknown",
      interactMode: optimisticSiteModes?.[siteKey] ?? serverMode,
      policyId: policy.id,
      isDefaultAsk: false,
    });
  }

  return [...map.values()].sort((a, b) =>
    formatHost(a.origin).localeCompare(formatHost(b.origin))
  );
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
  for (const b of blockedOrigins) {
    const key = makeBlockedKey(b);
    if (
      !resolvedBlockedKeys.has(key) &&
      !isBlockedAlreadyCovered(b, policies) &&
      matchesProfile(b.nodeId, b.profileId)
    ) {
      count += 1;
    }
  }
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

  let bestKey = makeProfileKey(profiles[0].nodeId, profiles[0].id);
  let bestScore = -1;

  for (let i = 0; i < profiles.length; i += 1) {
    const profile = profiles[i];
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
