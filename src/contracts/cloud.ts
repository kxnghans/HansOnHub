import { z } from "zod";
import {
  DisplayNameSchema,
  HansonError,
  InteractModeSchema,
  OriginInputSchema,
  SafeIdentifierSchema,
} from "./schemas";

/**
 * Phase 2 opt-in cloud control-plane contracts.
 * Strictly honors the HansOnHub data boundary: canonical origins, bounded redacted
 * summaries, profile health metadata, and minimal audit rows only.
 */

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export const CLOUD_TARGET_SUMMARY_MAX_CHARS = 200;
export const CLOUD_NODE_NAME_MAX_CHARS = 80;
export const CLOUD_DISPLAY_NAME_MAX_CHARS = 80;
export const CLOUD_DEFAULT_NODE_ID = "local-node";
export const CLOUD_DEFAULT_ENV = "development" as const;

/**
 * Validate and normalize a Supabase project base URL to its canonical origin.
 * Requires HTTPS for remote hosts and allows HTTP strictly for local loopback tests.
 */
export function parseSupabaseOrigin(input: string): string {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid HANSON_SUPABASE_URL format");
  }

  if (parsed.username || parsed.password) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSON_SUPABASE_URL must not contain embedded credentials"
    );
  }

  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());

  if (!isHttps && !isLoopbackHttp) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSON_SUPABASE_URL must use https:// (or http://127.0.0.1 / http://localhost for local tests)"
    );
  }

  if ((parsed.pathname && parsed.pathname !== "/") || parsed.search || parsed.hash) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSON_SUPABASE_URL must be an origin without path, query string, or fragment"
    );
  }

  return parsed.origin;
}

export const SupabaseUrlSchema = z
  .string()
  .trim()
  .min(1, "HANSON_SUPABASE_URL must not be empty")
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

export const CloudEnvNameSchema = z.enum(["development", "staging", "production"]);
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

export const CloudActionTypeSchema = z.enum(["click", "fill", "type", "press", "select"]);
export type CloudActionType = z.infer<typeof CloudActionTypeSchema>;

export const CloudApprovalStatusSchema = z.enum([
  "pending",
  "approved",
  "denied",
  "consumed",
  "expired",
]);
export type CloudApprovalStatus = z.infer<typeof CloudApprovalStatusSchema>;

export const CloudAuditDecisionSchema = z.enum(["allow", "deny", "error"]);
export type CloudAuditDecision = z.infer<typeof CloudAuditDecisionSchema>;

/** Validated in-memory cloud control-plane configuration; never serialize `supabaseAnonKey` to output. */
export const CloudConfigSchema = z.object({
  supabaseUrl: SupabaseUrlSchema,
  supabaseAnonKey: z
    .string()
    .trim()
    .min(1, "HANSON_SUPABASE_ANON_KEY must not be empty")
    .max(2048, "HANSON_SUPABASE_ANON_KEY exceeds maximum length")
    .refine((value) => !/\s/.test(value), "HANSON_SUPABASE_ANON_KEY must not contain whitespace"),
  nodeId: SafeIdentifierSchema,
  environment: CloudEnvNameSchema,
});
export type CloudConfig = z.infer<typeof CloudConfigSchema>;

/** Secret-free status DTO safe for CLI output, `--json`, and `hanson doctor`. */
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
  lastHealthCheckAt: z.string().datetime().nullable(),
});
export type CloudNodeProfileSnapshot = z.infer<typeof CloudNodeProfileSnapshotSchema>;

export const CloudNodePolicySnapshotSchema = z.object({
  id: z.string().trim().min(1).max(128),
  clientId: z.string().trim().min(1).max(128),
  profileId: SafeIdentifierSchema,
  origin: OriginInputSchema,
  readAllowed: z.boolean(),
  interactMode: InteractModeSchema,
  revokedAt: z.string().datetime().nullable(),
});
export type CloudNodePolicySnapshot = z.infer<typeof CloudNodePolicySnapshotSchema>;

export const CloudApprovalSnapshotSchema = z.object({
  id: z.string().trim().min(1).max(128),
  clientId: z.string().trim().min(1).max(128),
  profileId: SafeIdentifierSchema,
  origin: OriginInputSchema,
  actionType: CloudActionTypeSchema,
  targetHash: z.string().trim().min(1).max(128),
  targetSummary: z.string().trim().min(1).max(CLOUD_TARGET_SUMMARY_MAX_CHARS),
  status: CloudApprovalStatusSchema,
  expiresAt: z.string().datetime(),
  decidedAt: z.string().datetime().nullable(),
});
export type CloudApprovalSnapshot = z.infer<typeof CloudApprovalSnapshotSchema>;

export const CloudAuditEventSnapshotSchema = z.object({
  ts: z.string().datetime(),
  clientId: z.string().trim().min(1).max(128).nullable(),
  profileId: SafeIdentifierSchema.nullable(),
  action: z.string().trim().min(1).max(64),
  origin: OriginInputSchema.nullable(),
  decision: CloudAuditDecisionSchema,
  reasonCode: z.string().trim().min(1).max(64),
});
export type CloudAuditEventSnapshot = z.infer<typeof CloudAuditEventSnapshotSchema>;

/** Sanitized outbound control-plane metadata snapshot permitted to leave the local node. */
export const CloudMetadataSnapshotSchema = z.object({
  nodeId: SafeIdentifierSchema,
  nodeName: DisplayNameSchema,
  platform: z.string().trim().min(1).max(32),
  daemonVersion: z.string().trim().min(1).max(32),
  status: CloudNodeStatusSchema,
  syncedAt: z.string().datetime(),
  profiles: z.array(CloudNodeProfileSnapshotSchema).max(100),
  policies: z.array(CloudNodePolicySnapshotSchema).max(500),
  approvals: z.array(CloudApprovalSnapshotSchema).max(200),
  auditEvents: z.array(CloudAuditEventSnapshotSchema).max(500),
});
export type CloudMetadataSnapshot = z.infer<typeof CloudMetadataSnapshotSchema>;

/** Inbound operator decision pulled from the cloud approval queue. */
export const CloudApprovalDecisionSchema = z.object({
  id: z.string().trim().min(1).max(128),
  nodeId: SafeIdentifierSchema,
  clientId: z.string().trim().min(1).max(128),
  profileId: SafeIdentifierSchema,
  origin: OriginInputSchema,
  actionType: CloudActionTypeSchema,
  targetHash: z.string().trim().min(1).max(128),
  targetSummary: z.string().trim().min(1).max(CLOUD_TARGET_SUMMARY_MAX_CHARS),
  status: z.enum(["approved", "denied"]),
  decidedAt: z.string().datetime().nullable(),
  expiresAt: z.string().datetime(),
});
export type CloudApprovalDecision = z.infer<typeof CloudApprovalDecisionSchema>;
