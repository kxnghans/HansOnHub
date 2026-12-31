import { browserKinds } from "./types";
import { ProfileRuntimeStateSchema } from "./profile-runtime-state";
import { z } from "zod";
import { POLICY_CASCADE_LEVELS, SETTING_CHANGE_TARGETS } from "./policy-cascade";
import {
  ActionRuleMapSchema,
  ActionCategorySchema,
  ApprovalDecisionSchema,
  ApprovalStatusSchema,
  CanonicalPermissionTierSchema,
  VaultHealthStateSchema,
  ProposableActionCategorySchema,
  ClientScopeModeSchema,
  DisplayNameSchema,
  HansonError,
  InteractModeSchema,
  OriginInputSchema,
  PolicyOriginInputSchema,
  SafeIdentifierSchema,
} from "./schemas";

/**
 * Phase 2 opt-in cloud control-plane contracts.
 * Strictly honors the HansOnHub data boundary: canonical origins, fixed-label
 * approval summaries, profile health metadata, and minimal audit rows only.
 */

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const PUBLISHABLE_KEY_PATTERN = /^sb_publishable_[A-Za-z0-9._-]+$/;
const PRIVILEGED_KEY_PREFIX_PATTERN = /^(?:sb_secret_|sbp_)/i;
const JWT_THREE_PART_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export const CLOUD_TARGET_SUMMARY_MAX_CHARS = 200;
export const CLOUD_NODE_NAME_MAX_CHARS = 80;
export const CLOUD_DISPLAY_NAME_MAX_CHARS = 80;
export const CLOUD_DEFAULT_ENV = "development" as const;

/** Fixed, non-PII approval summaries derived solely from action type. */
export const CLOUD_APPROVAL_ACTION_SUMMARIES = {
  click: "Click action on approved origin",
  double_click: "Double-click action on approved origin",
  right_click: "Right-click action on approved origin",
  drag: "Drag action on approved origin",
  fill: "Fill input action on approved origin",
  fill_form: "Fill multiple form fields on approved origin",
  paste: "Paste content on approved origin",
  type: "Type text action on approved origin",
  press: "Key press action on approved origin",
  select: "Select option action on approved origin",
  check: "Check control on approved origin",
  uncheck: "Uncheck control on approved origin",
  submit: "Submit action on approved origin",
  wait: "Wait action on approved origin",
  evaluate: "Evaluate page expression on approved origin",
  dialog: "Handle dialog action on approved origin",
  upload_file: "Upload file action on approved origin",
  capture_download: "Download file action on approved origin",
  cleanup_staged_file: "Clean up staged file action on approved origin",
  print_to_pdf: "Print page to PDF action on approved origin",
} as const satisfies Record<ApprovalActionType, string>;

/**
 * Accept both UTC `Z` and offset-bearing ISO timestamps (e.g. PostgREST `+00:00`)
 * and normalize every timestamp to canonical UTC ISO-8601 format.
 */
export const UtcIsoTimestampSchema = z
  .string()
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());

/**
 * Validate and normalize a Supabase project base URL to its canonical origin.
 * Requires HTTPS for remote hosts and allows HTTP strictly for local loopback tests.
 */
export function parseSupabaseOrigin(input: string): string {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid HANSONHUB_SUPABASE_URL format");
  }

  if (parsed.username || parsed.password) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSONHUB_SUPABASE_URL must not contain embedded credentials",
    );
  }

  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());

  if (!isHttps && !isLoopbackHttp) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSONHUB_SUPABASE_URL must use https:// (or http://127.0.0.1 / http://localhost for local tests)",
    );
  }

  if ((parsed.pathname && parsed.pathname !== "/") || parsed.search || parsed.hash) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSONHUB_SUPABASE_URL must be an origin without path, query string, or fragment",
    );
  }

  return parsed.origin;
}

/**
 * Decode a legacy Supabase JWT payload segment (base64url JSON) using Web-standard
 * APIs (no Node `Buffer`) strictly to reject privileged `service_role` tokens.
 */
function decodeJwtPayloadRole(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) {
    return null;
  }

  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const decoded = new TextDecoder().decode(bytes);
    const payload = JSON.parse(decoded) as unknown;
    if (typeof payload !== "object" || payload === null) {
      return null;
    }
    const role = (payload as Record<string, unknown>).role;
    return typeof role === "string" ? role : null;
  } catch {
    return null;
  }
}

/**
 * Validate that `HANSONHUB_SUPABASE_ANON_KEY` is a public client key (`sb_publishable_*`
 * or a legacy JWT with `role: "anon"`), rejecting privileged secret/service_role keys.
 */
export function validateSupabaseAnonKey(rawKey: string): string | null {
  const key = rawKey.trim();
  if (key.length === 0) {
    return "HANSONHUB_SUPABASE_ANON_KEY must not be empty";
  }
  if (key.length > 2048) {
    return "HANSONHUB_SUPABASE_ANON_KEY exceeds maximum length";
  }
  if (/\s/.test(key)) {
    return "HANSONHUB_SUPABASE_ANON_KEY must not contain whitespace";
  }
  if (PRIVILEGED_KEY_PREFIX_PATTERN.test(key)) {
    return "HANSONHUB_SUPABASE_ANON_KEY must be a publishable or anon key, never a secret key";
  }
  if (PUBLISHABLE_KEY_PATTERN.test(key)) {
    return null;
  }
  if (JWT_THREE_PART_PATTERN.test(key)) {
    const role = decodeJwtPayloadRole(key);
    if (role === "anon") {
      return null;
    }
    if (role !== null) {
      return "HANSONHUB_SUPABASE_ANON_KEY must have JWT role 'anon', never a privileged role";
    }
    return "HANSONHUB_SUPABASE_ANON_KEY JWT payload is invalid or missing role 'anon'";
  }
  return "HANSONHUB_SUPABASE_ANON_KEY must be a Supabase publishable key (sb_publishable_*) or legacy anon JWT";
}

export const SupabaseUrlSchema = z
  .string()
  .trim()
  .min(1, "HANSONHUB_SUPABASE_URL must not be empty")
  .transform((raw, ctx) => {
    try {
      return parseSupabaseOrigin(raw);
    } catch (err) {
      ctx.addIssue({
        code: "custom",
        message: err instanceof Error ? err.message : "Invalid Supabase URL",
      });
      return z.NEVER;
    }
  });

export const SupabaseAnonKeySchema = z
  .string()
  .trim()
  .superRefine((value, ctx) => {
    const errorMessage = validateSupabaseAnonKey(value);
    if (errorMessage !== null) {
      ctx.addIssue({
        code: "custom",
        message: errorMessage,
      });
    }
  });

export const CloudEnvNameSchema = z.enum(["development", "beta", "qa", "staging", "production"]);
export type CloudEnvName = z.infer<typeof CloudEnvNameSchema>;

export const CloudModeSchema = z.enum(["guest", "connected"]);
export type CloudMode = z.infer<typeof CloudModeSchema>;

export const CloudNodeStatusSchema = z.enum(["online", "offline", "revoked"]);
export type CloudNodeStatus = z.infer<typeof CloudNodeStatusSchema>;

export const CloudProfileHealthStatusSchema = z.enum([
  "authenticated",
  "needs_reauth",
  "browser_stopped",
  "unknown",
]);
export type CloudProfileHealthStatus = z.infer<typeof CloudProfileHealthStatusSchema>;

/** Keep snapshots compatible with pre-0029 endpoints, including notifications_v2. */
export const CloudActionTypeSchema = z.enum([
  "click",
  "double_click",
  "right_click",
  "drag",
  "fill",
  "type",
  "press",
  "select",
  "submit",
  "dialog",
  "upload_file",
  "capture_download",
  "cleanup_staged_file",
  "print_to_pdf",
]);
export type CloudActionType = z.infer<typeof CloudActionTypeSchema>;

/** Read SQLite v6 actions plus legacy Postgres "type" without widening uploads. */
export const ApprovalActionTypeSchema = z.enum([
  ...CloudActionTypeSchema.options,
  "fill_form",
  "paste",
  "check",
  "uncheck",
  "evaluate",
  "wait",
]);
export type ApprovalActionType = z.infer<typeof ApprovalActionTypeSchema>;

export { VaultHealthStateSchema };

export const DetectedVaultHealthSummarySchema = z
  .object({
    id: z.string().trim().min(1).max(64).regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/),
    state: VaultHealthStateSchema,
    configured: z.boolean(),
    mappedCount: z.number().int().min(0).max(10_000).optional(),
  })
  .strict();

export const PaymentHealthVerificationSchema = z.enum(["verified", "locked", "disconnected", "unverified"]);

export const DetectedPaymentHealthSummarySchema = z
  .object({
    id: z.enum(["bitwarden", "1password", "stripe_link", "custom"]),
    state: VaultHealthStateSchema,
    configured: z.boolean(),
    cardCount: z.number().int().min(0).max(10_000).optional(),
    verification: PaymentHealthVerificationSchema.optional(),
  })
  .strict();

export const CloudApprovalStatusSchema = ApprovalStatusSchema;
export type CloudApprovalStatus = z.infer<typeof CloudApprovalStatusSchema>;

export const CloudAuditDecisionSchema = z.enum(["allow", "deny", "error", "pending_approval"]);
export type CloudAuditDecision = z.infer<typeof CloudAuditDecisionSchema>;

/** Validated in-memory cloud control-plane configuration; never serialize `supabaseAnonKey` to output. */
export const CloudConfigSchema = z.object({
  supabaseUrl: SupabaseUrlSchema,
  supabaseAnonKey: SupabaseAnonKeySchema,
  nodeId: SafeIdentifierSchema.nullable(),
  environment: CloudEnvNameSchema,
});
export type CloudConfig = z.infer<typeof CloudConfigSchema>;

/** Secret-free status DTO safe for CLI output, `--json`, and `hansonhub doctor`. */
export const CloudSyncStatusSchema = z.object({
  mode: CloudModeSchema,
  configured: z.boolean(),
  supabaseOrigin: z.string().nullable(),
  anonKeyConfigured: z.boolean(),
  nodeId: z.string().nullable(),
  environment: CloudEnvNameSchema.nullable(),
  reachable: z.boolean().nullable(),
  latencyMs: z.number().int().nonnegative().nullable(),
  lastError: z.string().max(300).nullable(),
});
export type CloudSyncStatus = z.infer<typeof CloudSyncStatusSchema>;

export const CloudNodeProfileSnapshotSchema = z.object({
  profileId: SafeIdentifierSchema,
  displayName: DisplayNameSchema,
  healthStatus: CloudProfileHealthStatusSchema,
  browserRunning: z.boolean().optional(),
  browserKind: z.enum(browserKinds).optional(),
  streamMode: z.enum(["watch", "control"]).nullable().optional(),
  runtimeState: ProfileRuntimeStateSchema.optional(),
  lastHealthCheckAt: UtcIsoTimestampSchema.nullable(),
  isProtected: z.boolean().optional(),
  autoLaunch: z.boolean().optional(),
  stagingEnabled: z.boolean().optional(),
});
export type CloudNodeProfileSnapshot = z.infer<typeof CloudNodeProfileSnapshotSchema>;

/** Inbound cloud-managed profile control flags (`settings_source = "cloud"`). */
export const CloudRemoteProfileControlSchema = z.object({
  nodeId: SafeIdentifierSchema,
  profileId: SafeIdentifierSchema,
  displayName: DisplayNameSchema.optional(),
  autoLaunch: z.boolean(),
  stagingEnabled: z.boolean(),
  settingsSource: z.literal("cloud"),
  updatedAt: UtcIsoTimestampSchema.nullable().optional(),
});
export type CloudRemoteProfileControl = z.infer<typeof CloudRemoteProfileControlSchema>;

export const CloudNodePolicySnapshotSchema = z.object({
  id: z.string().trim().min(1).max(128),
  clientId: z.string().trim().min(1).max(128),
  profileId: SafeIdentifierSchema,
  origin: PolicyOriginInputSchema,
  readAllowed: z.boolean(),
  interactMode: InteractModeSchema,
  grantedBy: z.enum(["operator", "agent"]).optional(),
  actionRules: ActionRuleMapSchema.optional(),
  expiresAt: UtcIsoTimestampSchema.nullable(),
  revokedAt: UtcIsoTimestampSchema.nullable(),
});
export type CloudNodePolicySnapshot = z.infer<typeof CloudNodePolicySnapshotSchema>;

export const CloudApprovalSnapshotSchema = z.object({
  id: z.string().trim().min(1).max(128),
  clientId: z.string().trim().min(1).max(128),
  profileId: SafeIdentifierSchema,
  origin: OriginInputSchema,
  actionType: CloudActionTypeSchema,
  targetSummary: z.string().trim().min(1).max(CLOUD_TARGET_SUMMARY_MAX_CHARS),
  status: CloudApprovalStatusSchema,
  expiresAt: UtcIsoTimestampSchema,
  decidedAt: UtcIsoTimestampSchema.nullable(),
});
export type CloudApprovalSnapshot = z.infer<typeof CloudApprovalSnapshotSchema>;

export const CloudAuditEventSnapshotSchema = z.object({
  localEventId: z.string().trim().min(1).max(128),
  ts: UtcIsoTimestampSchema,
  clientId: z.string().trim().min(1).max(128).nullable(),
  profileId: SafeIdentifierSchema.nullable(),
  action: z.string().trim().min(1).max(64),
  origin: PolicyOriginInputSchema.nullable(),
  decision: CloudAuditDecisionSchema,
  reasonCode: z.string().trim().min(1).max(64),
});
export type CloudAuditEventSnapshot = z.infer<typeof CloudAuditEventSnapshotSchema>;

/** Sanitized blocked companion/subresource origin summary (canonical origin only, zero URLs/PII). */
export const CloudBlockedOriginSnapshotSchema = z.object({
  clientId: z.string().trim().min(1).max(128),
  profileId: SafeIdentifierSchema,
  origin: OriginInputSchema,
  resourceTypes: z.array(z.string().trim().min(1).max(32)).max(20),
  count: z.number().int().min(1),
  lastSeenAt: UtcIsoTimestampSchema,
  isTracker: z.boolean().optional(),
});
export type CloudBlockedOriginSnapshot = z.infer<typeof CloudBlockedOriginSnapshotSchema>;

export const SNAPSHOT_LIMITS = { profiles: 100, policies: 500, approvals: 200 } as const;

/** Sanitized outbound control-plane metadata snapshot permitted to leave the local node. */
export const CloudMetadataSnapshotSchema = z.object({
  nodeId: SafeIdentifierSchema,
  nodeName: DisplayNameSchema,
  platform: z.string().trim().min(1).max(32),
  daemonVersion: z.string().trim().min(1).max(32),
  status: CloudNodeStatusSchema,
  syncedAt: UtcIsoTimestampSchema,
  profiles: z.array(CloudNodeProfileSnapshotSchema).max(SNAPSHOT_LIMITS.profiles),
  policies: z.array(CloudNodePolicySnapshotSchema).max(SNAPSHOT_LIMITS.policies),
  approvals: z.array(CloudApprovalSnapshotSchema).max(SNAPSHOT_LIMITS.approvals),
  auditEvents: z.array(CloudAuditEventSnapshotSchema).max(500),
  blockedOrigins: z.array(CloudBlockedOriginSnapshotSchema).max(200).optional(),
  detectedVaults: z.array(DetectedVaultHealthSummarySchema).max(32).optional(),
  detectedPayments: z.array(DetectedPaymentHealthSummarySchema).max(32).optional(),
});
export type CloudMetadataSnapshot = z.infer<typeof CloudMetadataSnapshotSchema>;

/** Inbound remote origin policy (`source = "cloud"`) pulled from the control plane. */
export const CloudRemotePolicySchema = z.object({
  id: z.string().trim().min(1).max(128),
  nodeId: SafeIdentifierSchema,
  clientId: z.string().trim().min(1).max(128),
  profileId: SafeIdentifierSchema,
  origin: PolicyOriginInputSchema,
  readAllowed: z.boolean(),
  interactMode: InteractModeSchema,
  grantedBy: z.enum(["operator", "agent"]).optional(),
  actionRules: ActionRuleMapSchema.optional(),
  expiresAt: UtcIsoTimestampSchema.nullable(),
  revokedAt: UtcIsoTimestampSchema.nullable(),
  source: z.literal("cloud"),
  updatedAt: UtcIsoTimestampSchema.nullable().optional(),
});
export type CloudRemotePolicy = z.infer<typeof CloudRemotePolicySchema>;

/** Inbound operator decision pulled from the cloud approval queue (correlated by opaque `id`). */
export const CloudApprovalDecisionSchema = z.object({
  id: z.string().trim().min(1).max(128),
  nodeId: SafeIdentifierSchema,
  clientId: z.string().trim().min(1).max(128),
  profileId: SafeIdentifierSchema,
  origin: OriginInputSchema,
  actionType: ApprovalActionTypeSchema,
  targetSummary: z.string().trim().min(1).max(CLOUD_TARGET_SUMMARY_MAX_CHARS),
  status: ApprovalDecisionSchema,
  decidedAt: UtcIsoTimestampSchema,
  expiresAt: UtcIsoTimestampSchema,
});
export type CloudApprovalDecision = z.infer<typeof CloudApprovalDecisionSchema>;

/** Inbound operator decision pulled from the cloud `policy_change_requests` queue. */
export const CloudPolicyProposalDecisionSchema = z.object({
  id: z.string().trim().min(1).max(128),
  nodeId: SafeIdentifierSchema,
  clientId: z.string().trim().min(1).max(128),
  profileId: SafeIdentifierSchema,
  origin: PolicyOriginInputSchema,
  actionCategory: ProposableActionCategorySchema.nullable().optional(),
  requestedTier: CanonicalPermissionTierSchema,
  decidedTier: CanonicalPermissionTierSchema.nullable().optional(),
  reason: z.string().trim().min(1).max(240),
  status: ApprovalDecisionSchema,
  decidedAt: UtcIsoTimestampSchema,
  expiresAt: UtcIsoTimestampSchema,
});
export type CloudPolicyProposalDecision = z.infer<typeof CloudPolicyProposalDecisionSchema>;

/** Inbound operator decision pulled from the cloud `setting_change_requests` queue. */
export const CloudSettingProposalDecisionSchema = z.object({
  id: z.string().trim().min(1).max(128),
  nodeId: SafeIdentifierSchema,
  clientId: z.string().trim().min(1).max(128),
  setting: z.enum(SETTING_CHANGE_TARGETS),
  profileId: SafeIdentifierSchema.nullable(),
  requestedValue: z.boolean(),
  reason: z.string().trim().min(1).max(240),
  status: ApprovalDecisionSchema,
  decidedAt: UtcIsoTimestampSchema,
  expiresAt: UtcIsoTimestampSchema,
});
export type CloudSettingProposalDecision = z.infer<typeof CloudSettingProposalDecisionSchema>;

/** Inbound 5-level deny-wins policy cascade rule pulled from the control plane. */
export const CloudCascadeRuleSchema = z.object({
  id: z.string().trim().min(1).max(128),
  scopeLevel: z.enum(POLICY_CASCADE_LEVELS),
  nodeId: SafeIdentifierSchema.nullable(),
  profileId: SafeIdentifierSchema.nullable(),
  origin: PolicyOriginInputSchema.nullable(),
  actionCategory: ActionCategorySchema.nullable(),
  tier: CanonicalPermissionTierSchema,
  locked: z.boolean(),
  note: z.string().trim().max(200).nullable().optional(),
  updatedAt: UtcIsoTimestampSchema,
  revokedAt: UtcIsoTimestampSchema.nullable(),
});
export type CloudCascadeRule = z.infer<typeof CloudCascadeRuleSchema>;

/** Sanitized outbound client metadata row for `POST/node_clients` (never carries token hashes or secrets). */
export const CloudNodeClientSnapshotSchema = z.object({
  node_id: SafeIdentifierSchema,
  client_id: z.string().trim().min(1).max(128),
  name: DisplayNameSchema,
  scope_mode: ClientScopeModeSchema,
  revoked_at: UtcIsoTimestampSchema.nullable(),
});
export type CloudNodeClientSnapshot = z.infer<typeof CloudNodeClientSnapshotSchema>;

/** Inbound cloud-owned client control row (`source = "cloud"`) pulled via `GET/node_clients`. */
export const CloudRemoteClientSchema = z.object({
  nodeId: SafeIdentifierSchema,
  clientId: z.string().trim().min(1).max(128),
  name: DisplayNameSchema.optional(),
  scopeMode: ClientScopeModeSchema,
  source: z.literal("cloud"),
  revokedAt: UtcIsoTimestampSchema.nullable(),
  updatedAt: UtcIsoTimestampSchema.nullable().optional(),
});
export type CloudRemoteClient = z.infer<typeof CloudRemoteClientSchema>;
