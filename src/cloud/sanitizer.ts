import {
  CLOUD_APPROVAL_ACTION_SUMMARIES,
  CLOUD_DISPLAY_NAME_MAX_CHARS,
  CLOUD_NODE_NAME_MAX_CHARS,
  CLOUD_TARGET_SUMMARY_MAX_CHARS,
  CloudActionTypeSchema,
  CloudMetadataSnapshotSchema,
  CloudNodeClientSnapshotSchema,
  DetectedPaymentHealthSummarySchema,
  DetectedVaultHealthSummarySchema,
  SNAPSHOT_LIMITS,
  VaultHealthStateSchema,
  type ApprovalActionType,
  type CloudActionType,
  type CloudApprovalSnapshot,
  type CloudAuditEventSnapshot,
  type CloudBlockedOriginSnapshot,
  type CloudMetadataSnapshot,
  type CloudNodeClientSnapshot,
  type CloudNodePolicySnapshot,
  type CloudNodeProfileSnapshot,
  type CloudNodeStatus,
  type CloudProfileHealthStatus,
} from "../contracts/cloud";
import type {
  PolicyChangeRequestRecord,
  SettingChangeRequestRecord,
  SettingChangeTarget,
} from "../contracts/policy-cascade";
import { HansonError, SafeIdentifierSchema, parseCanonicalOrigin } from "../contracts/schemas";
import type { ProfileRuntimeState } from "../../packages/contracts/src/profile-runtime-state";
import { parsePolicyOrigin } from "../contracts/origin-scope";
import type {
  ActionCategory,
  ActionRuleMap,
  ApprovalStatus,
  AuditDecision,
  ClientScopeMode,
  DetectedPaymentSummary,
  DetectedVaultHealthSummary,
  DetectedVaultSummary,
  InteractActionType,
  InteractMode,
  PermissionTier,
} from "../contracts/types";
import { redactSensitiveValue } from "../core/redaction";

export const CLOUD_HISTORY_RETENTION_DAYS = 14;
const MS_PER_DAY = 86_400_000;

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
  isProtected?: boolean;
  browserRunning?: boolean;
  browserKind?: CloudNodeProfileSnapshot["browserKind"];
  streamMode?: "watch" | "control" | null;
  runtimeState?: ProfileRuntimeState;
}

export interface RawCloudPolicyInput {
  grantedBy?: "operator" | "agent";
  id: string;
  clientId: string;
  profileId: string;
  origin: string;
  readAllowed: boolean;
  interactMode: InteractMode;
  actionRules?: ActionRuleMap;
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
  createdAt?: string | null;
  expiresAt: string;
  decidedAt?: string | null;
}

export interface RawCloudClientInput {
  id: string;
  name: string;
  scopeMode?: ClientScopeMode;
  revokedAt?: string | null;
}

export interface SanitizedPolicyChangeRequestRow {
  id: string;
  node_id: string;
  client_id: string;
  profile_id: string;
  origin: string;
  action_category: ActionCategory | null;
  requested_tier: PermissionTier;
  reason: string;
  status: "pending" | "expired";
  expires_at: string;
  decided_at: null;
}

export interface SanitizedSettingChangeRequestRow {
  id: string;
  node_id: string;
  client_id: string;
  setting: SettingChangeTarget;
  profile_id: string | null;
  requested_value: boolean;
  reason: string;
  status: "pending" | "expired";
  expires_at: string;
  decided_at: null;
}

export interface RawCloudAuditEventInput {
  id?: string;
  localEventId?: string;
  ts: string;
  clientId?: string | null;
  profileId?: string | null;
  action: string;
  origin?: string | null;
  decision: AuditDecision;
  reasonCode: string;
}

export interface RawCloudBlockedOriginInput {
  clientId: string;
  profileId: string;
  origin: string;
  resourceTypes: readonly string[];
  count: number;
  lastSeenAt: string;
  isTracker?: boolean;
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
  detectedVaults?: readonly Partial<DetectedVaultSummary>[];
  detectedPayments?: readonly Partial<DetectedPaymentSummary>[];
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

const KNOWN_CLOUD_ACTION_TYPES = new Set<string>(CloudActionTypeSchema.options);

/** Preserve real `CloudActionType` values; map new interaction actions to migration-0028-compatible types. */
export function normalizeCloudActionType(actionType: CloudActionType | InteractActionType): CloudActionType {
  if (KNOWN_CLOUD_ACTION_TYPES.has(actionType)) {
    return actionType as CloudActionType;
  }
  if (actionType === "fill_form" || actionType === "paste") return "fill";
  if (actionType === "check" || actionType === "uncheck") return "select";
  if (actionType === "evaluate" || actionType === "wait") return "click";
  return "click";
}

/** Strict non-secret allowlist for vault health summaries (`{ id, state, configured, mappedCount? }`). */
export function sanitizeVaultHealthSummaries(
  entries: readonly Partial<DetectedVaultSummary>[] | undefined
): DetectedVaultHealthSummary[] | undefined {
  if (entries === undefined) {
    return undefined;
  }
  const sanitized: DetectedVaultHealthSummary[] = [];
  for (const entry of entries.slice(0, 32)) {
    if (!entry || typeof entry.id !== "string") continue;
    const state = VaultHealthStateSchema.safeParse(entry.state).data ??
      (entry.installed ? "needs_setup" : "not_installed");
    const candidate: Record<string, unknown> = {
      id: entry.id.trim(),
      state: state === "ready" && entry.verification === "unverified" ? "needs_setup" : state,
      configured: Boolean(entry.configured),
    };
    if (typeof entry.mappedCount === "number" && Number.isFinite(entry.mappedCount)) {
      candidate.mappedCount = Math.max(0, Math.min(10_000, Math.floor(entry.mappedCount)));
    }
    const parsed = DetectedVaultHealthSummarySchema.safeParse(candidate);
    if (parsed.success) {
      sanitized.push(parsed.data);
    }
  }
  return sanitized;
}

/** Strict non-secret allowlist for payment health summaries (`{ id, state, configured, cardCount?, verification? }`). */
type PaymentHealth = ReturnType<typeof DetectedPaymentHealthSummarySchema.parse>;

export function sanitizePaymentHealthSummaries(
  entries: readonly Partial<DetectedPaymentSummary>[] | undefined
): PaymentHealth[] | undefined {
  if (entries === undefined) return undefined;
  const sanitized: PaymentHealth[] = [];
  for (const entry of entries.slice(0, 32)) {
    if (!entry || typeof entry.id !== "string") continue;
    const id = entry.id.trim();
    const state = VaultHealthStateSchema.safeParse(entry.state).data ??
      (entry.installed ? "needs_setup" : "not_installed");
    const candidate: Record<string, unknown> = {
      id,
      state,
      configured: Boolean(entry.configured),
    };
    if (state === "ready" && typeof entry.cardCount === "number" && Number.isFinite(entry.cardCount)) {
      candidate.cardCount = Math.max(0, Math.min(10_000, Math.floor(entry.cardCount)));
    }
    if (id === "custom") {
      // Custom payment bridges infer presence from an executable path only; never report them as verified.
      candidate.verification = "unverified";
    } else if (
      entry.verification === "verified" ||
      entry.verification === "locked" ||
      entry.verification === "disconnected" ||
      entry.verification === "unverified"
    ) {
      candidate.verification = entry.verification;
    }
    const parsed = DetectedPaymentHealthSummarySchema.safeParse(candidate);
    if (parsed.success) {
      sanitized.push(parsed.data);
    }
  }
  return sanitized;
}

const LARGE_FILE_APPROVAL_SUMMARY_RE =
  /^Large file (upload|download) \((up to )?(\d+(?:\.\d{1,2})? (?:B|MiB|GiB|TiB)) > (\d+(?:\.\d{1,2})? (?:B|MiB|GiB|TiB)) auto-allow\)(?: from (https?:\/\/[^\s]+) via (https?:\/\/[^\s]+))?/;

/** Build a fixed, non-PII cloud approval summary preserving file transfer direction, size bounds, and validated dual origins. */
export function buildCloudApprovalSummary(
  actionType: ApprovalActionType,
  rawActionType?: CloudActionType | InteractActionType,
  rawTargetSummary?: string,
): string {
  if (rawActionType === "upload_file" || rawActionType === "capture_download") {
    const match = typeof rawTargetSummary === "string"
      ? LARGE_FILE_APPROVAL_SUMMARY_RE.exec(rawTargetSummary.trim())
      : null;
    if (match) {
      const direction = rawActionType === "upload_file" ? "upload" : "download";
      const upTo = match[2] ?? "";
      // Guard against SQLite-truncated summaries (>= 240 chars) so we never fabricate a partial hostname.
      const trimmedSummary = typeof rawTargetSummary === "string" ? rawTargetSummary.trim() : "";
      if (match[5] && match[6] && trimmedSummary.length < 240) {
        try {
          const sourceOrigin = parseCanonicalOrigin(match[5]);
          const viaOrigin = parseCanonicalOrigin(match[6]);
          if (sourceOrigin !== viaOrigin) {
            const full = `Large file ${direction} (${upTo}${match[3]} > ${match[4]} auto-allow) from ${sourceOrigin} via ${viaOrigin}`;
            if (full.length <= CLOUD_TARGET_SUMMARY_MAX_CHARS) {
              return full;
            }
            const compact = `Large file ${direction} (${upTo}${match[3]} > ${match[4]}) from ${sourceOrigin} via ${viaOrigin}`;
            if (compact.length <= CLOUD_TARGET_SUMMARY_MAX_CHARS) {
              return compact;
            }
            const sourceOnly = `Large file ${direction} (${upTo}${match[3]} > ${match[4]}) from ${sourceOrigin}`;
            if (sourceOnly.length <= CLOUD_TARGET_SUMMARY_MAX_CHARS) {
              return sourceOnly;
            }
          }
        } catch {
          // Fall through to generic approved-origin wording if either origin fails strict validation.
        }
      }
      return `Large file ${direction} (${upTo}${match[3]} > ${match[4]} auto-allow) on approved origin`;
    }
    return rawActionType === "upload_file"
      ? "File upload on approved origin"
      : "File download on approved origin";
  }
  if (rawActionType === "cleanup_staged_file") {
    return "Staged file cleanup on approved origin";
  }
  if (rawActionType && !KNOWN_CLOUD_ACTION_TYPES.has(rawActionType) &&
      Object.hasOwn(CLOUD_APPROVAL_ACTION_SUMMARIES, rawActionType)) {
    return CLOUD_APPROVAL_ACTION_SUMMARIES[rawActionType as ApprovalActionType];
  }
  return CLOUD_APPROVAL_ACTION_SUMMARIES[actionType];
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
 * Match the 14-day retention boundary used by local SQLite pruning and hosted `sweep_node_expired_requests`:
 * pending rows are always eligible; terminal rows older than `retentionDays` are excluded so a long-running
 * node never re-publishes pruned history (`HH-38` / `HC-16`).
 */
export function isWithinCloudHistoryRetention(
  record: {
    status: string;
    decidedAt?: string | null;
    expiresAt?: string | null;
    createdAt?: string | null;
  },
  options?: { nowMs?: number; retentionDays?: number }
): boolean {
  if (record.status === "pending") {
    return true;
  }
  const referenceTimestamp = record.decidedAt ?? record.expiresAt ?? record.createdAt ?? null;
  if (!referenceTimestamp) {
    return false;
  }
  const referenceMs = Date.parse(referenceTimestamp);
  if (!Number.isFinite(referenceMs)) {
    return false;
  }
  const safeDays = Math.max(
    1,
    Math.min(Math.floor(options?.retentionDays ?? CLOUD_HISTORY_RETENTION_DAYS), 90)
  );
  const cutoffMs = (options?.nowMs ?? Date.now()) - safeDays * MS_PER_DAY;
  return referenceMs >= cutoffMs;
}

/**
 * Filter out terminal approvals past the 14-day retention cutoff and build whitelisted,
 * fixed-summary `CloudApprovalSnapshot` rows with zero selectors or action hashes.
 */
export function buildSanitizedApprovals(
  approvals: readonly RawCloudApprovalInput[],
  options?: { nowMs?: number; retentionDays?: number; limit?: number }
): CloudApprovalSnapshot[] {
  const limit = Math.max(1, Math.floor(options?.limit ?? SNAPSHOT_LIMITS.approvals));
  return approvals
    .filter((approval) => isWithinCloudHistoryRetention(approval, options))
    .slice(0, limit)
    .map((approval) => {
      const normalizedAction = normalizeCloudActionType(approval.actionType);
      return {
        id: approval.id.trim(),
        clientId: approval.clientId.trim(),
        profileId: approval.profileId.trim(),
        origin: parseCanonicalOrigin(approval.origin),
        actionType: normalizedAction,
        // Never forward raw CSS selectors, form values, filenames, or unkeyed action hashes to cloud storage.
        targetSummary: buildCloudApprovalSummary(
          normalizedAction,
          approval.actionType,
          approval.targetSummary,
        ),
        status: approval.status,
        expiresAt: normalizeRequiredIsoTimestamp(approval.expiresAt),
        decidedAt: normalizeOptionalIsoTimestamp(approval.decidedAt),
      };
    });
}

/**
 * Filter pending or within-retention expired policy change requests and return sanitized
 * PostgREST rows for `POST/policy_change_requests` (`HH-38` / `HC-16`).
 */
export function buildSanitizedPolicyChangeRequests(
  proposals: readonly PolicyChangeRequestRecord[],
  nodeId: string,
  options?: { nowMs?: number; retentionDays?: number; limit?: number }
): SanitizedPolicyChangeRequestRow[] {
  const safeNodeId = SafeIdentifierSchema.parse(nodeId);
  const limit = Math.max(1, Math.floor(options?.limit ?? 200));
  return proposals
    .filter(
      (proposal): proposal is PolicyChangeRequestRecord & { status: "pending" | "expired" } =>
        (proposal.status === "pending" || proposal.status === "expired") &&
        isWithinCloudHistoryRetention(proposal, options)
    )
    .slice(0, limit)
    .map((proposal) => ({
      id: proposal.id.trim(),
      node_id: safeNodeId,
      client_id: proposal.clientId.trim(),
      profile_id: proposal.profileId.trim(),
      origin: parsePolicyOrigin(proposal.origin),
      action_category: proposal.actionCategory,
      requested_tier: proposal.requestedTier,
      reason: sanitizeBoundedText(proposal.reason, 240, "Agent policy change request"),
      status: proposal.status,
      expires_at: normalizeRequiredIsoTimestamp(proposal.expiresAt),
      decided_at: null,
    }));
}

/**
 * Filter pending or within-retention expired setting change requests and return sanitized
 * PostgREST rows for `POST/setting_change_requests` (`HH-38` / `HC-16`).
 */
export function buildSanitizedSettingChangeRequests(
  proposals: readonly SettingChangeRequestRecord[],
  nodeId: string,
  options?: { nowMs?: number; retentionDays?: number; limit?: number }
): SanitizedSettingChangeRequestRow[] {
  const safeNodeId = SafeIdentifierSchema.parse(nodeId);
  const limit = Math.max(1, Math.floor(options?.limit ?? 200));
  return proposals
    .filter(
      (proposal): proposal is SettingChangeRequestRecord & { status: "pending" | "expired" } =>
        (proposal.status === "pending" || proposal.status === "expired") &&
        isWithinCloudHistoryRetention(proposal, options)
    )
    .slice(0, limit)
    .map((proposal) => ({
      id: proposal.id.trim(),
      node_id: safeNodeId,
      client_id: proposal.clientId.trim(),
      setting: proposal.setting,
      profile_id: proposal.profileId ? proposal.profileId.trim() : null,
      requested_value: Boolean(proposal.requestedValue),
      reason: sanitizeBoundedText(proposal.reason, 240, "Agent setting change request"),
      status: proposal.status,
      expires_at: normalizeRequiredIsoTimestamp(proposal.expiresAt),
      decided_at: null,
    }));
}

/**
 * Build strictly whitelisted client metadata rows for `POST/node_clients` (`HC-15`).
 * Emits ONLY `node_id`, `client_id`, `name`, `scope_mode`, and `revoked_at` — never token hashes or bearer secrets.
 */
export function buildSanitizedNodeClients(
  clients: readonly RawCloudClientInput[],
  nodeId: string,
  options?: { limit?: number }
): CloudNodeClientSnapshot[] {
  const safeNodeId = SafeIdentifierSchema.parse(nodeId);
  const limit = Math.max(1, Math.floor(options?.limit ?? 500));
  return clients.slice(0, limit).map((client) => {
    const clientId = client.id.trim();
    const candidate = {
      node_id: safeNodeId,
      client_id: clientId,
      name: sanitizeBoundedText(client.name, CLOUD_DISPLAY_NAME_MAX_CHARS, clientId || "client"),
      scope_mode: client.scopeMode ?? "none",
      revoked_at: normalizeOptionalIsoTimestamp(client.revokedAt),
    };
    const parsed = CloudNodeClientSnapshotSchema.safeParse(candidate);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const pathLabel = firstIssue?.path.join(".") || "client";
      const reason = firstIssue?.message ?? "Invalid cloud client snapshot";
      throw new HansonError("VALIDATION_ERROR", redactSensitiveValue(`${pathLabel}: ${reason}`));
    }
    return parsed.data;
  });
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
      isProtected: profile.isProtected,
      ...(typeof profile.browserRunning === "boolean"
        ? { browserRunning: profile.browserRunning }
        : {}),
      ...(profile.browserKind ? { browserKind: profile.browserKind } : {}),
      ...(profile.streamMode !== undefined ? { streamMode: profile.streamMode } : {}),
      ...(profile.runtimeState ? { runtimeState: {
        ...profile.runtimeState,
        control: profile.runtimeState.control ? {
          ...profile.runtimeState.control, lockId: "redacted", viewerId: "operator",
          origin: profile.runtimeState.control.origin ? parseCanonicalOrigin(profile.runtimeState.control.origin) : null,
        } : null,
        watchers: profile.runtimeState.watchers.map(w => ({ ...w, viewerId: "operator" })),
        fencedOps: profile.runtimeState.fencedOps.map(op => ({
          ...op, targetSummary: null, origin: op.origin ? parseCanonicalOrigin(op.origin) : null,
        })),
        lastInterruptedAction: profile.runtimeState.lastInterruptedAction ? {
          ...profile.runtimeState.lastInterruptedAction, targetSummary: null,
          origin: profile.runtimeState.lastInterruptedAction.origin
            ? parseCanonicalOrigin(profile.runtimeState.lastInterruptedAction.origin) : null,
        } : null,
      } } : {}),
    };
  });

  const policies: CloudNodePolicySnapshot[] = (input.policies ?? []).slice(0, SNAPSHOT_LIMITS.policies).map((policy) => ({
    id: policy.id.trim(),
    clientId: policy.clientId.trim(),
    profileId: policy.profileId.trim(),
    origin: parsePolicyOrigin(policy.origin),
    grantedBy: policy.grantedBy ?? "operator",
    readAllowed: Boolean(policy.readAllowed),
    interactMode: policy.interactMode,
    ...(policy.actionRules && Object.keys(policy.actionRules).length > 0
      ? { actionRules: policy.actionRules }
      : {}),
    expiresAt: normalizeOptionalIsoTimestamp(policy.expiresAt),
    revokedAt: normalizeOptionalIsoTimestamp(policy.revokedAt),
  }));

  const syncedAt = input.syncedAt
    ? normalizeRequiredIsoTimestamp(input.syncedAt)
    : new Date().toISOString();
  const referenceNowMs = Date.parse(syncedAt);

  const approvals: CloudApprovalSnapshot[] = buildSanitizedApprovals(input.approvals ?? [], {
    nowMs: referenceNowMs,
    limit: SNAPSHOT_LIMITS.approvals,
  });

  const auditEvents: CloudAuditEventSnapshot[] = (input.auditEvents ?? [])
    .slice(0, 500)
    .map((event) => ({
      localEventId: (event.localEventId ?? event.id ?? "").trim(),
      ts: normalizeRequiredIsoTimestamp(event.ts),
      clientId: event.clientId ? event.clientId.trim() : null,
      profileId: event.profileId ? event.profileId.trim() : null,
      action: sanitizeBoundedText(event.action, 64, "unknown"),
      origin: event.origin ? parsePolicyOrigin(event.origin) : null,
      decision: event.decision,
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
            ...(entry.isTracker === true ? { isTracker: true } : {}),
          };
        })
      : undefined;

  const detectedVaults = sanitizeVaultHealthSummaries(input.detectedVaults);
  const detectedPayments = sanitizePaymentHealthSummaries(input.detectedPayments);

  const candidate = {
    nodeId: input.nodeId.trim(),
    nodeName: sanitizeBoundedText(input.nodeName, CLOUD_NODE_NAME_MAX_CHARS, input.nodeId.trim() || "node"),
    platform: sanitizeBoundedText(input.platform, 32, process.platform),
    daemonVersion: sanitizeBoundedText(input.daemonVersion, 32, "0.1.0"),
    status: input.status ?? "online",
    syncedAt,
    profiles,
    policies,
    approvals,
    auditEvents,
    ...(blockedOrigins !== undefined ? { blockedOrigins } : {}),
    ...(detectedVaults !== undefined ? { detectedVaults } : {}),
    ...(detectedPayments !== undefined ? { detectedPayments } : {}),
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
  const syncedAt = input.syncedAt
    ? normalizeRequiredIsoTimestamp(input.syncedAt)
    : new Date().toISOString();
  const referenceNowMs = Date.parse(syncedAt);
  const eligibleApprovals = (input.approvals ?? []).filter((approval) =>
    isWithinCloudHistoryRetention(approval, { nowMs: referenceNowMs })
  );

  const profilePages = chunkSnapshotItems(input.profiles, SNAPSHOT_LIMITS.profiles);
  const policyPages = chunkSnapshotItems(input.policies, SNAPSHOT_LIMITS.policies);
  const approvalPages = chunkSnapshotItems(eligibleApprovals, SNAPSHOT_LIMITS.approvals);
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
        syncedAt,
        profiles: profilePages[page] ?? [],
        policies: policyPages[page] ?? [],
        approvals: approvalPages[page] ?? [],
        auditEvents: auditPages[page] ?? [],
        ...(input.blockedOrigins !== undefined
          ? { blockedOrigins: blockedPages[page] ?? [] }
          : {}),
        ...(page === 0 && input.detectedVaults !== undefined
          ? { detectedVaults: input.detectedVaults }
          : {}),
        ...(page === 0 && input.detectedPayments !== undefined
          ? { detectedPayments: input.detectedPayments }
          : {}),
      })
    );
  }
  return snapshots;
}
