import os from "node:os";
import type { CloudConfig } from "../contracts/cloud";
import type { IBrowserRuntime, IStateStore } from "../contracts/interfaces";
import { redactSensitiveValue } from "../core/redaction";
import { inspectCloudEnv } from "./config";
import type { RawControlPlaneSnapshotInput } from "./sanitizer";
import { SupabaseControlPlaneClient } from "./sync";

export const DEFAULT_CLOUD_SYNC_INTERVAL_MS = 30_000;

export interface CloudSyncCoordinatorOptions {
  config: CloudConfig | null;
  accessToken?: string | null;
  store: IStateStore;
  browser: IBrowserRuntime;
  daemonVersion: string;
  nodeName?: string;
  platform?: string;
  intervalMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  runImmediately?: boolean;
}

export interface CloudSyncCycleResult {
  synced: boolean;
  skipped: boolean;
  appliedDecisions: number;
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
}

/**
 * Resolve opt-in cloud sync credentials from a merged environment object.
 * Returns null unless Supabase URL, anon key, paired node ID, and operator access token
 * are ALL configured, ensuring Guest Mode remains 100% offline.
 */
export function resolveCloudSyncCredentials(
  env: NodeJS.ProcessEnv
): { config: CloudConfig; accessToken: string } | null {
  const inspection = inspectCloudEnv(env);
  if (inspection.state !== "configured" || inspection.config.nodeId === null) {
    return null;
  }
  const accessToken = (env.HANSONHUB_ACCESS_TOKEN ?? "").trim();
  if (accessToken.length === 0) {
    return null;
  }
  return { config: inspection.config, accessToken };
}

function scrubSyncError(err: unknown, secrets: readonly string[]): string {
  const raw = err instanceof Error ? err.message : String(err);
  let cleaned = raw;
  for (const secret of secrets) {
    if (secret.length > 0) {
      cleaned = cleaned.split(secret).join("[REDACTED]");
    }
  }
  return redactSensitiveValue(cleaned).slice(0, 240);
}

/**
 * Opt-in background coordinator that periodically pushes sanitized control-plane snapshots
 * and reconciles remote cloud write-approval decisions into the local SQLite state store.
 * Strictly inert (0 timers, 0 network calls) whenever cloud config, nodeId, or accessToken is absent.
 */
export class CloudSyncCoordinator {
  private readonly config: CloudConfig | null;
  private readonly accessToken: string | null;
  private readonly store: IStateStore;
  private readonly browser: IBrowserRuntime;
  private readonly daemonVersion: string;
  private readonly nodeName: string;
  private readonly platform: string;
  private readonly intervalMs: number;
  private readonly runImmediately: boolean;
  private readonly client: SupabaseControlPlaneClient | null;

  private timer: ReturnType<typeof setInterval> | null = null;
  private running = false;
  private inFlight = false;
  private lastSyncedAt: string | null = null;
  private lastError: string | null = null;
  private appliedDecisionsCount = 0;

  constructor(options: CloudSyncCoordinatorOptions) {
    const trimmedToken = (options.accessToken ?? "").trim();
    const isEnabled =
      options.config !== null && options.config.nodeId !== null && trimmedToken.length > 0;

    this.config = isEnabled ? options.config : null;
    this.accessToken = isEnabled ? trimmedToken : null;
    this.store = options.store;
    this.browser = options.browser;
    this.daemonVersion = options.daemonVersion;
    this.nodeName = (options.nodeName ?? os.hostname() ?? "hansonhub-node").trim() || "hansonhub-node";
    this.platform = options.platform ?? process.platform;
    this.intervalMs = Math.max(10, Math.floor(options.intervalMs ?? DEFAULT_CLOUD_SYNC_INTERVAL_MS));
    this.runImmediately = options.runImmediately !== false;
    this.client = isEnabled
      ? new SupabaseControlPlaneClient(this.config, {
          timeoutMs: options.timeoutMs,
          fetchImpl: options.fetchImpl,
        })
      : null;
  }

  public get enabled(): boolean {
    return this.config !== null && this.accessToken !== null && this.client !== null;
  }

  /** Return a secret-free status snapshot safe for diagnostics and tests. */
  public getStatus(): CloudCoordinatorStatus {
    return {
      enabled: this.enabled,
      running: this.running,
      nodeId: this.config?.nodeId ?? null,
      intervalMs: this.intervalMs,
      lastSyncedAt: this.lastSyncedAt,
      lastError: this.lastError,
      appliedDecisionsCount: this.appliedDecisionsCount,
    };
  }

  /** Start the bounded periodic sync loop (no-op in Guest Mode). */
  public start(): void {
    if (!this.enabled || this.running) {
      return;
    }
    this.running = true;

    if (this.runImmediately) {
      void this.syncOnce();
    }

    this.timer = setInterval(() => {
      void this.syncOnce();
    }, this.intervalMs);

    // Prevent the background timer from blocking graceful process shutdown.
    if (typeof this.timer === "object" && this.timer !== null && "unref" in this.timer) {
      (this.timer as NodeJS.Timeout).unref();
    }
  }

  /** Stop the periodic sync loop immediately and cleanly. */
  public stop(): void {
    this.running = false;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Execute a single bounded push + pull reconciliation cycle.
   * Never throws unhandled errors into the daemon event loop.
   */
  public async syncOnce(): Promise<CloudSyncCycleResult> {
    if (!this.enabled || !this.config || !this.config.nodeId || !this.accessToken || !this.client) {
      return {
        synced: false,
        skipped: true,
        appliedDecisions: 0,
        syncedAt: this.lastSyncedAt,
        error: null,
      };
    }

    if (this.inFlight) {
      return {
        synced: false,
        skipped: true,
        appliedDecisions: 0,
        syncedAt: this.lastSyncedAt,
        error: null,
      };
    }

    this.inFlight = true;
    const secrets = [this.config.supabaseAnonKey, this.accessToken];

    try {
      const snapshot = await this.buildRawSnapshot(this.config.nodeId);
      const pushResult = await this.client.pushMetadataSnapshot(this.accessToken, snapshot);
      const decisions = await this.client.pullApprovalDecisions(
        this.accessToken,
        this.config.nodeId
      );

      let applied = 0;
      for (const decision of decisions) {
        const local = this.store.getApproval(decision.id);
        if (!local || local.status !== "pending") {
          continue;
        }
        // Verify exact local binding before applying a remote decision.
        if (
          local.clientId !== decision.clientId ||
          local.profileId !== decision.profileId ||
          local.origin !== decision.origin
        ) {
          continue;
        }

        try {
          this.store.decideApproval(decision.id, decision.status);
          this.store.appendAudit({
            clientId: local.clientId,
            profileId: local.profileId,
            origin: local.origin,
            action: "cloud.approval.reconcile",
            decision: decision.status === "approved" ? "allow" : "deny",
            reasonCode: "CLOUD_DECISION",
          });
          applied += 1;
        } catch {
          // Local approval may have expired or been decided concurrently; ignore safely.
        }
      }

      this.appliedDecisionsCount += applied;
      this.lastSyncedAt = pushResult.syncedAt ?? new Date().toISOString();
      this.lastError = null;

      return {
        synced: pushResult.synced,
        skipped: pushResult.skipped,
        appliedDecisions: applied,
        syncedAt: this.lastSyncedAt,
        error: null,
      };
    } catch (err) {
      const safeError = scrubSyncError(err, secrets);
      this.lastError = safeError;
      return {
        synced: false,
        skipped: false,
        appliedDecisions: 0,
        syncedAt: this.lastSyncedAt,
        error: safeError,
      };
    } finally {
      this.inFlight = false;
    }
  }

  private async buildRawSnapshot(nodeId: string): Promise<RawControlPlaneSnapshotInput> {
    const activeIds = new Set(await this.browser.listActiveProfileIds());
    const nowIso = new Date().toISOString();

    const profiles = this.store.listProfiles().map((profile) => ({
      profileId: profile.id,
      displayName: profile.name,
      healthStatus: activeIds.has(profile.id)
        ? ("unknown" as const)
        : ("browser_stopped" as const),
      lastHealthCheckAt: nowIso,
    }));

    return {
      nodeId,
      nodeName: this.nodeName,
      platform: this.platform,
      daemonVersion: this.daemonVersion,
      status: "online",
      syncedAt: nowIso,
      profiles,
      policies: this.store.listPolicies({ activeOnly: false }),
      approvals: this.store.listApprovals(),
      auditEvents: this.store.listAudit(100),
    };
  }
}
