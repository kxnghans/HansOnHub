import {
  CLOUD_DEFAULT_ENV,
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
  const rawUrl = readTrimmedEnv(env, "HANSONHUB_SUPABASE_URL");
  const rawAnonKey = readTrimmedEnv(env, "HANSONHUB_SUPABASE_ANON_KEY");
  const rawNodeId = readTrimmedEnv(env, "HANSONHUB_CLOUD_NODE_ID");
  const rawCloudEnv = readTrimmedEnv(env, "HANSONHUB_CLOUD_ENV");

  // Guest Mode default: neither primary Supabase variable is configured.
  if (rawUrl.length === 0 && rawAnonKey.length === 0) {
    return { state: "guest" };
  }

  if (rawUrl.length === 0) {
    return {
      state: "invalid",
      reason: "HANSONHUB_SUPABASE_URL is required when HANSONHUB_SUPABASE_ANON_KEY is set",
      anonKeyPresent: true,
    };
  }

  if (rawAnonKey.length === 0) {
    return {
      state: "invalid",
      reason: "HANSONHUB_SUPABASE_ANON_KEY is required when HANSONHUB_SUPABASE_URL is set",
      anonKeyPresent: false,
    };
  }

  const parsed = CloudConfigSchema.safeParse({
    supabaseUrl: rawUrl,
    supabaseAnonKey: rawAnonKey,
    nodeId: rawNodeId.length > 0 ? rawNodeId : null,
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

// Never forward the relay credential to a custom PostgREST endpoint.
export function pairedSyncToken(env: NodeJS.ProcessEnv): string | null {
  const token = readTrimmedEnv(env, "HANSONHUB_RELAY_SECRET");
  if (!isPairingToken(token)) return null;
  const inspection = inspectCloudEnv(env);
  if (inspection.state !== "configured" || !inspection.config.nodeId) return null;
  if (!/^https:\/\/(apunsfabsndizoedcbuv|mlsvewqfkhqfktwiaebn)\.supabase\.co\/?$/.test(inspection.config.supabaseUrl)) return null;
  return token;
}

export function isPairingToken(token: string): boolean {
  return /^hsn_node_[a-f0-9]{64}$/.test(token);
}

export interface CloudSyncGapStatus {
  readonly syncGap: boolean;
  readonly relaySecretConfigured: boolean;
  readonly cloudAccessTokenConfigured: boolean;
  readonly hint: string | null;
}

export const CLOUD_SYNC_GAP_HINT =
  'relaySecret is configured without cloudAccessToken; remote console origin grants and pause toggles will not sync locally. Run "hansonhub login" to repair cloud sync.';

/**
 * Detect the half-configured relay sync gap where `relaySecret` is active without a
 * `cloudAccessToken` (`HANSONHUB_ACCESS_TOKEN`), meaning remote MCP traffic flows over
 * the relay while remote console grants/pauses cannot reconcile down to the local daemon.
 */
export function detectCloudSyncGap(env: NodeJS.ProcessEnv = process.env): CloudSyncGapStatus {
  const relaySecretConfigured = readTrimmedEnv(env, "HANSONHUB_RELAY_SECRET").length > 0;
  const cloudAccessTokenConfigured =
    readTrimmedEnv(env, "HANSONHUB_ACCESS_TOKEN").length > 0 ||
    readTrimmedEnv(env, "HANSONHUB_CLOUD_ACCESS_TOKEN").length > 0;
  const syncGap = relaySecretConfigured && !cloudAccessTokenConfigured && !pairedSyncToken(env);
  return {
    syncGap,
    relaySecretConfigured,
    cloudAccessTokenConfigured,
    hint: syncGap ? CLOUD_SYNC_GAP_HINT : null,
  };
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
