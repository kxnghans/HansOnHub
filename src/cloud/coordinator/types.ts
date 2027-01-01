import type { CloudConfig, CloudRemotePolicy } from "../../contracts/cloud";
import type { IBrowserRuntime, IStateStore } from "../../contracts/interfaces";
import type {
  BlockedOriginSummary,
  DetectedPaymentSummary,
  DetectedVaultSummary,
} from "../../contracts/types";
import { redactSensitiveValue } from "../../core/redaction";
import { inspectCloudEnv, pairedSyncToken } from "../config";

export const DEFAULT_CLOUD_SYNC_INTERVAL_MS = 10_000;
export const METADATA_REFRESH_INTERVAL_MS = 60_000;
export const HEARTBEAT_REFRESH_INTERVAL_MS = 20_000;

export interface CloudSyncCoordinatorOptions {
  config: CloudConfig | null;
  accessToken?: string | null;
  relaySecretConfigured?: boolean;
  isRelayConnected?: () => boolean;
  store: IStateStore;
  browser: IBrowserRuntime;
  homeDir?: string;
  daemonVersion: string;
  nodeName?: string;
  platform?: string;
  intervalMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  runImmediately?: boolean;
  getBlockedOrigins?: () => BlockedOriginSummary[];
  getVaultHealth?: () => readonly DetectedVaultSummary[];
  getPaymentHealth?: () => readonly DetectedPaymentSummary[];
  onRemotePauseChange?: (paused: boolean) => void | Promise<void>;
  onRemoteKeepAwakeChange?: (keepAwake: boolean) => void | Promise<void>;
  onSecretRotated?: (newSecret: string, expiresAt: string | null) => void | Promise<void>;
  rotationWindowMs?: number;
  now?: () => number;
}

export interface CloudSyncCycleResult {
  synced: boolean;
  skipped: boolean;
  appliedDecisions: number;
  appliedPolicies: number;
  remotePaused: boolean | null;
  syncedAt: string | null;
  error: string | null;
}

export interface CloudCoordinatorStatus {
  enabled: boolean;
  running: boolean;
  nodeId: string | null;
  intervalMs: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  appliedDecisionsCount: number;
  appliedPoliciesCount: number;
  remotePaused: boolean | null;
  syncGap: boolean;
  syncGapHint: string | null;
  pendingProfilePrune?: boolean;
  lastPruneError?: string | null;
}

/**
 * Resolve opt-in cloud sync credentials from a merged environment object.
 * Returns null unless Supabase URL, anon key, paired node ID, and a node or legacy operator credential
 * are ALL configured, ensuring Guest Mode remains 100% offline.
 */
export function resolveCloudSyncCredentials(
  env: NodeJS.ProcessEnv
): { config: CloudConfig; accessToken: string } | null {
  const inspection = inspectCloudEnv(env);
  if (inspection.state !== "configured" || inspection.config.nodeId === null) {
    return null;
  }
  const accessToken = (
    pairedSyncToken(env) ??
    env.HANSONHUB_ACCESS_TOKEN ??
    env.HANSONHUB_CLOUD_ACCESS_TOKEN ??
    ""
  ).trim();
  if (accessToken.length === 0) {
    return null;
  }
  return { config: inspection.config, accessToken };
}

export function policyKey(
  row: Pick<CloudRemotePolicy, "clientId" | "profileId" | "origin">
): string {
  return JSON.stringify([row.clientId, row.profileId, row.origin]);
}

export function scrubSyncError(err: unknown, secrets: readonly string[]): string {
  const raw = err instanceof Error ? err.message : String(err);
  let cleaned = raw;
  for (const secret of secrets) {
    if (secret.length > 0) {
      cleaned = cleaned.split(secret).join("[REDACTED]");
    }
  }
  return redactSensitiveValue(cleaned).slice(0, 240);
}
