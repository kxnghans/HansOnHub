import {
  CLOUD_APPROVAL_ACTION_SUMMARIES,
  CLOUD_DISPLAY_NAME_MAX_CHARS,
  CLOUD_NODE_NAME_MAX_CHARS,
  CloudMetadataSnapshotSchema,
  SNAPSHOT_LIMITS,
  type CloudActionType,
  type CloudApprovalSnapshot,
  type CloudAuditDecision,
  type CloudAuditEventSnapshot,
  type CloudBlockedOriginSnapshot,
  type CloudMetadataSnapshot,
  type CloudNodePolicySnapshot,
  type CloudNodeProfileSnapshot,
  type CloudNodeStatus,
  type CloudProfileHealthStatus,
} from "../contracts/cloud";
import { HansonError, parseCanonicalOrigin } from "../contracts/schemas";
import type {
  ApprovalStatus,
  AuditDecision,
  InteractActionType,
  InteractMode,
} from "../contracts/types";
import { redactSensitiveValue } from "../core/redaction";

const EMBEDDED_URL_PATTERN = /\b(?:https?|wss?):\/\/[^\s"'<>]+/gi;

/** Replace ASCII control characters (0x00-0x1F, 0x7F) with spaces without control-char regexes. */
function replaceControlCharsWithSpace(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    out += code <= 0x1f || code === 0x7f ? " " : input[i];
  }
  return out;
}

export interface RawCloudProfileInput {
  profileId?: string;
  id?: string;
  displayName?: string;
  name?: string;
  healthStatus?: CloudProfileHealthStatus;
  lastHealthCheckAt?: string | null;
  autoLaunch?: boolean;
  stagingEnabled?: boolean;
}

export interface RawCloudPolicyInput {
  id: string;
  clientId: string;
  profileId: string;
  origin: string;
  readAllowed: boolean;
  interactMode: InteractMode;
  expiresAt?: string | null;
  revokedAt?: string | null;
}

export interface RawCloudApprovalInput {
  id: string;
  clientId: string;
  profileId: string;
  origin: string;
  actionType: CloudActionType | InteractActionType;
  /** Accepted for local compatibility but strictly dropped before cloud upload. */
  targetHash?: string;
  /** Accepted for local compatibility; replaced with a fixed action label before cloud upload. */
  targetSummary?: string;
  status: ApprovalStatus;
  expiresAt: string;
  decidedAt?: string | null;
}

export interface RawCloudAuditEventInput {
  id?: string;
  localEventId?: string;
  ts: string;
  clientId?: string | null;
  profileId?: string | null;
  action: string;
  origin?: string | null;
  decision: CloudAuditDecision | AuditDecision;
  reasonCode: string;
}

export interface RawCloudBlockedOriginInput {
  clientId: string;
  profileId: string;
  origin: string;
  resourceTypes: readonly string[];
  count: number;
  lastSeenAt: string;
}

export interface RawControlPlaneSnapshotInput {
  nodeId: string;
  nodeName: string;
  platform: string;
  daemonVersion: string;
  status?: CloudNodeStatus;
  syncedAt?: string;
  profiles?: readonly RawCloudProfileInput[];
  policies?: readonly RawCloudPolicyInput[];
  approvals?: readonly RawCloudApprovalInput[];
  auditEvents?: readonly RawCloudAuditEventInput[];
  blockedOrigins?: readonly RawCloudBlockedOriginInput[];
}

/**
 * Strip paths, query strings, fragments, and embedded credentials from any URLs
 * appearing inside free-text summaries so full URLs never leave the host.
 */
function stripUrlPathsAndCredentials(input: string): string {
  return input.replace(EMBEDDED_URL_PATTERN, (rawMatch) => {
    const trailingMatch = rawMatch.match(/[),.;:!?]+$/);
    const trailing = trailingMatch ? trailingMatch[0] : "";
    const candidate = trailing ? rawMatch.slice(0, -trailing.length) : rawMatch;

    try {
      const parsed = new URL(candidate);
      if (parsed.username || parsed.password) {
        return `[REDACTED_URL]${trailing}`;
      }
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return `${parsed.origin}${trailing}`;
      }
      if (parsed.protocol === "ws:" || parsed.protocol === "wss:") {
        const normalized = new URL(candidate);
        normalized.protocol = parsed.protocol === "ws:" ? "http:" : "https:";
        return `${normalized.origin}${trailing}`;
      }
      return `[REDACTED_URL]${trailing}`;
    } catch {
      return `[REDACTED_URL]${trailing}`;
    }
  });
}

/**
 * Scrub secrets, strip URL paths/queries, collapse control whitespace, and enforce
 * strict length bounds on outbound display names and approval target summaries.
 */
export function sanitizeBoundedText(raw: string, maxChars: number, fallback: string): string {
  const urlNormalized = stripUrlPathsAndCredentials(raw);
  const redacted = redactSensitiveValue(urlNormalized);
  const compact = replaceControlCharsWithSpace(redacted).replace(/\s+/g, " ").trim();

  if (compact.length === 0) {
    return fallback;
  }
  if (compact.length <= maxChars) {
    return compact;
  }
  const sliceLength = Math.max(1, maxChars - 3);
  return `${compact.slice(0, sliceLength).trimEnd()}...`;
}

/** Normalize local `InteractActionType` extensions onto the compact cloud schema enum. */
function normalizeCloudActionType(actionType: CloudActionType | InteractActionType): CloudActionType {
  if (
    actionType === "click" ||
    actionType === "fill" ||
    actionType === "type" ||
    actionType === "press" ||
    actionType === "select"
  ) {
    return actionType;
  }
  return "click";
}

/** Build a fixed, non-PII cloud approval summary from the normalized action type alone. */
export function buildCloudApprovalSummary(actionType: CloudActionType): string {
  return CLOUD_APPROVAL_ACTION_SUMMARIES[actionType];
}

/** Normalize local `AuditDecision` (`pending_approval`) onto the cloud audit enum. */
function normalizeCloudAuditDecision(decision: CloudAuditDecision | AuditDecision): CloudAuditDecision {
  if (decision === "pending_approval") {
    return "deny";
  }
  return decision;
}

function normalizeOptionalIsoTimestamp(value: string | null | undefined): string | null {
  if (value === undefined || value === null || value.trim().length === 0) {
    return null;
  }
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    throw new HansonError("VALIDATION_ERROR", "Invalid ISO timestamp in cloud snapshot");
  }
  return date.toISOString();
}

function normalizeRequiredIsoTimestamp(value: string): string {
  const normalized = normalizeOptionalIsoTimestamp(value);
  if (normalized === null) {
    throw new HansonError("VALIDATION_ERROR", "Missing required ISO timestamp in cloud snapshot");
  }
  return normalized;
}

/**
 * Outbound data-boundary firewall for Phase 2 cloud synchronization.
 * Constructs a brand-new whitelisted `CloudMetadataSnapshot` containing ONLY:
 * - canonical origins (paths, queries, fragments stripped; credentials rejected)
 * - bounded, secret-redacted target summaries and display names
 * - profile health states and minimal audit rows
 * Any unwhitelisted properties (cookies, tokens, hashes, userDataDir, HTML, screenshots) are dropped.
 */
export function sanitizeControlPlaneSnapshot(
  input: RawControlPlaneSnapshotInput
): CloudMetadataSnapshot {
  const profiles: CloudNodeProfileSnapshot[] = (input.profiles ?? []).slice(0, SNAPSHOT_LIMITS.profiles).map((profile) => {
    const profileId = (profile.profileId ?? profile.id ?? "").trim();
    const rawDisplayName = profile.displayName ?? profile.name ?? profileId;
    return {
      profileId,
      displayName: sanitizeBoundedText(
        rawDisplayName,
        CLOUD_DISPLAY_NAME_MAX_CHARS,
        profileId || "profile"
      ),
      healthStatus: profile.healthStatus ?? "unknown",
      lastHealthCheckAt: normalizeOptionalIsoTimestamp(profile.lastHealthCheckAt),
      autoLaunch: profile.autoLaunch === true,
      stagingEnabled: profile.stagingEnabled === true,
    };
  });

  const policies: CloudNodePolicySnapshot[] = (input.policies ?? []).slice(0, SNAPSHOT_LIMITS.policies).map((policy) => ({
    id: policy.id.trim(),
    clientId: policy.clientId.trim(),
    profileId: policy.profileId.trim(),
    origin: parseCanonicalOrigin(policy.origin),
    readAllowed: Boolean(policy.readAllowed),
    interactMode: policy.interactMode,
    expiresAt: normalizeOptionalIsoTimestamp(policy.expiresAt),
    revokedAt: normalizeOptionalIsoTimestamp(policy.revokedAt),
  }));

  const approvals: CloudApprovalSnapshot[] = (input.approvals ?? []).slice(0, SNAPSHOT_LIMITS.approvals).map((approval) => {
    const normalizedAction = normalizeCloudActionType(approval.actionType);
    return {
      id: approval.id.trim(),
      clientId: approval.clientId.trim(),
      profileId: approval.profileId.trim(),
      origin: parseCanonicalOrigin(approval.origin),
      actionType: normalizedAction,
      // Never forward raw CSS selectors, form values, or unkeyed action hashes to cloud storage.
      targetSummary: buildCloudApprovalSummary(normalizedAction),
      status: approval.status,
      expiresAt: normalizeRequiredIsoTimestamp(approval.expiresAt),
      decidedAt: normalizeOptionalIsoTimestamp(approval.decidedAt),
    };
  });

  const auditEvents: CloudAuditEventSnapshot[] = (input.auditEvents ?? [])
    .slice(0, 500)
    .map((event) => ({
      localEventId: (event.localEventId ?? event.id ?? "").trim(),
      ts: normalizeRequiredIsoTimestamp(event.ts),
      clientId: event.clientId ? event.clientId.trim() : null,
      profileId: event.profileId ? event.profileId.trim() : null,
      action: sanitizeBoundedText(event.action, 64, "unknown"),
      origin: event.origin ? parseCanonicalOrigin(event.origin) : null,
      decision: normalizeCloudAuditDecision(event.decision),
      reasonCode: sanitizeBoundedText(event.reasonCode, 64, "UNKNOWN"),
    }));

  const blockedOrigins: CloudBlockedOriginSnapshot[] | undefined =
    input.blockedOrigins !== undefined
      ? input.blockedOrigins.slice(0, 200).map((entry) => {
          const uniqueTypes = Array.from(
            new Set(
              entry.resourceTypes
                .slice(0, 20)
                .map((item) => sanitizeBoundedText(item, 32, "other"))
            )
          );
          return {
            clientId: entry.clientId.trim(),
            profileId: entry.profileId.trim(),
            origin: parseCanonicalOrigin(entry.origin),
            resourceTypes: uniqueTypes,
            count: Math.max(1, Math.floor(Number.isFinite(entry.count) ? entry.count : 1)),
            lastSeenAt: normalizeRequiredIsoTimestamp(entry.lastSeenAt),
          };
        })
      : undefined;

  const candidate = {
    nodeId: input.nodeId.trim(),
    nodeName: sanitizeBoundedText(input.nodeName, CLOUD_NODE_NAME_MAX_CHARS, input.nodeId.trim() || "node"),
    platform: sanitizeBoundedText(input.platform, 32, process.platform),
    daemonVersion: sanitizeBoundedText(input.daemonVersion, 32, "0.1.0"),
    status: input.status ?? "online",
    syncedAt: input.syncedAt ? normalizeRequiredIsoTimestamp(input.syncedAt) : new Date().toISOString(),
    profiles,
    policies,
    approvals,
    auditEvents,
    ...(blockedOrigins !== undefined ? { blockedOrigins } : {}),
  };

  const parsed = CloudMetadataSnapshotSchema.safeParse(candidate);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const pathLabel = firstIssue?.path.join(".") || "snapshot";
    const reason = firstIssue?.message ?? "Invalid cloud metadata snapshot";
    throw new HansonError("VALIDATION_ERROR", redactSensitiveValue(`${pathLabel}: ${reason}`));
  }

  return parsed.data;
}

/** Split an array into deterministic bounded pages so late rows are never dropped (HH-31). */
export function chunkSnapshotItems<T>(items: readonly T[] | undefined, pageSize: number): T[][] {
  if (!items || items.length === 0) {
    return [];
  }
  const safeSize = Math.max(1, Math.floor(pageSize));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += safeSize) {
    chunks.push(items.slice(i, i + safeSize));
  }
  return chunks;
}

/**
 * Build one or more bounded `CloudMetadataSnapshot` pages covering EVERY profile, policy,
 * approval, audit event, and blocked origin without silent prefix truncation (`HH-31`).
 */
export function buildPaginatedCloudSnapshots(
  input: RawControlPlaneSnapshotInput
): CloudMetadataSnapshot[] {
  const profilePages = chunkSnapshotItems(input.profiles, SNAPSHOT_LIMITS.profiles);
  const policyPages = chunkSnapshotItems(input.policies, SNAPSHOT_LIMITS.policies);
  const approvalPages = chunkSnapshotItems(input.approvals, SNAPSHOT_LIMITS.approvals);
  const auditPages = chunkSnapshotItems(input.auditEvents, 500);
  const blockedPages =
    input.blockedOrigins !== undefined
      ? chunkSnapshotItems(input.blockedOrigins, 200)
      : [];

  const totalPages = Math.max(
    1,
    profilePages.length,
    policyPages.length,
    approvalPages.length,
    auditPages.length,
    blockedPages.length
  );

  const snapshots: CloudMetadataSnapshot[] = [];
  for (let page = 0; page < totalPages; page += 1) {
    snapshots.push(
      sanitizeControlPlaneSnapshot({
        nodeId: input.nodeId,
        nodeName: input.nodeName,
        platform: input.platform,
        daemonVersion: input.daemonVersion,
        status: input.status,
        syncedAt: input.syncedAt,
        profiles: profilePages[page] ?? [],
        policies: policyPages[page] ?? [],
        approvals: approvalPages[page] ?? [],
        auditEvents: auditPages[page] ?? [],
        ...(input.blockedOrigins !== undefined
          ? { blockedOrigins: blockedPages[page] ?? [] }
          : {}),
      })
    );
  }
  return snapshots;
}
