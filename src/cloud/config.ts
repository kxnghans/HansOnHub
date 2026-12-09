import {
  CLOUD_DEFAULT_ENV,
  CLOUD_DEFAULT_NODE_ID,
  CloudConfigSchema,
  type CloudConfig,
  type CloudSyncStatus,
} from "../contracts/cloud";
import { HansonError } from "../contracts/schemas";
import { redactSensitiveValue } from "../core/redaction";

export type CloudEnvInspection =
  | { state: "guest" }
  | { state: "configured"; config: CloudConfig }
  | { state: "invalid"; reason: string; anonKeyPresent: boolean };

function readTrimmedEnv(env: NodeJS.ProcessEnv, key: string): string {
  return (env[key] ?? "").trim();
}

/**
 * Inspect cloud environment variables without ever returning or embedding raw secrets
 * in error diagnostics. Unconfigured environments stay strictly in local Guest Mode.
 */
export function inspectCloudEnv(env: NodeJS.ProcessEnv = process.env): CloudEnvInspection {
  const rawUrl = readTrimmedEnv(env, "HANSON_SUPABASE_URL");
  const rawAnonKey = readTrimmedEnv(env, "HANSON_SUPABASE_ANON_KEY");
  const rawNodeId = readTrimmedEnv(env, "HANSON_CLOUD_NODE_ID");
  const rawCloudEnv = readTrimmedEnv(env, "HANSON_CLOUD_ENV");

  // Guest Mode default: neither primary Supabase variable is configured.
  if (rawUrl.length === 0 && rawAnonKey.length === 0) {
    return { state: "guest" };
  }

  if (rawUrl.length === 0) {
    return {
      state: "invalid",
      reason: "HANSON_SUPABASE_URL is required when HANSON_SUPABASE_ANON_KEY is set",
      anonKeyPresent: true,
    };
  }

  if (rawAnonKey.length === 0) {
    return {
      state: "invalid",
      reason: "HANSON_SUPABASE_ANON_KEY is required when HANSON_SUPABASE_URL is set",
      anonKeyPresent: false,
    };
  }

  const parsed = CloudConfigSchema.safeParse({
    supabaseUrl: rawUrl,
    supabaseAnonKey: rawAnonKey,
    nodeId: rawNodeId.length > 0 ? rawNodeId : CLOUD_DEFAULT_NODE_ID,
    environment: rawCloudEnv.length > 0 ? rawCloudEnv : CLOUD_DEFAULT_ENV,
  });

  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const field = firstIssue?.path.join(".") || "cloud config";
    const message = firstIssue?.message ?? "Invalid cloud configuration";
    const scrubbed = `${field}: ${message}`.split(rawAnonKey).join("[REDACTED]");
    return {
      state: "invalid",
      reason: redactSensitiveValue(scrubbed),
      anonKeyPresent: true,
    };
  }

  return { state: "configured", config: parsed.data };
}

/**
 * Resolve optional Phase 2 cloud configuration from environment variables.
 * Returns `null` when unconfigured (Guest Mode) and throws `HansonError("VALIDATION_ERROR")`
 * when partially or invalidly configured.
 */
export function resolveCloudConfig(env: NodeJS.ProcessEnv = process.env): CloudConfig | null {
  const inspection = inspectCloudEnv(env);
  if (inspection.state === "guest") {
    return null;
  }
  if (inspection.state === "invalid") {
    throw new HansonError("VALIDATION_ERROR", inspection.reason);
  }
  return inspection.config;
}

/**
 * Build a strictly secret-free `CloudSyncStatus` view suitable for CLI output and diagnostics.
 * Never exposes `supabaseAnonKey` or raw bearer tokens.
 */
export function buildCloudStatus(
  config: CloudConfig | null,
  probe?: {
    reachable: boolean;
    latencyMs: number | null;
    lastError?: string | null;
  }
): CloudSyncStatus {
  if (config === null) {
    return {
      mode: "guest",
      configured: false,
      supabaseOrigin: null,
      anonKeyConfigured: false,
      nodeId: null,
      environment: null,
      reachable: null,
      latencyMs: null,
      lastError: null,
    };
  }

  const safeError =
    probe?.lastError && probe.lastError.trim().length > 0
      ? redactSensitiveValue(probe.lastError.trim()).slice(0, 300)
      : null;

  return {
    mode: "connected",
    configured: true,
    supabaseOrigin: config.supabaseUrl,
    anonKeyConfigured: true,
    nodeId: config.nodeId,
    environment: config.environment,
    reachable: probe ? probe.reachable : null,
    latencyMs: probe ? probe.latencyMs : null,
    lastError: safeError,
  };
}
