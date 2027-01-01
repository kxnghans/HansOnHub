import os from "node:os";
import type { CloudConfig } from "../contracts/cloud";
import type { IBrowserRuntime, IStateStore } from "../contracts/interfaces";
import { HansonError } from "../contracts/schemas";
import type {
  BlockedOriginSummary,
  DetectedPaymentSummary,
  DetectedVaultSummary,
} from "../contracts/types";
import { computeVaultPairingIdentityHash } from "../browser/vault/setup";
import { CLOUD_SYNC_GAP_HINT } from "./config";
import {
  applyDesiredControls,
  applyHubOnlyControls,
  deduplicateRemotePolicies,
  reconcileApprovalDecisions,
  reconcilePolicyCascadeRules,
  reconcilePolicyProposalDecisions,
  reconcileRemoteClients,
  reconcileRemotePolicies,
  reconcileRemoteProfileControls,
  reconcileRemoteProfileNames,
  reconcileSettingProposalDecisions,
} from "./coordinator/reconcilers";
import { executePushPhase, type PushPhaseState } from "./coordinator/push-phase";
import {
  DEFAULT_CLOUD_SYNC_INTERVAL_MS,
  resolveCloudSyncCredentials,
  scrubSyncError,
  type CloudCoordinatorStatus,
  type CloudSyncCoordinatorOptions,
  type CloudSyncCycleResult,
} from "./coordinator/types";
import { syncAccountVaultBindings, type VaultSyncState } from "./coordinator/vault-sync";
import { SupabaseControlPlaneClient } from "./sync";

export { DEFAULT_CLOUD_SYNC_INTERVAL_MS, resolveCloudSyncCredentials };
export type { CloudCoordinatorStatus, CloudSyncCoordinatorOptions, CloudSyncCycleResult };

/**
 * Opt-in background coordinator that periodically pushes sanitized control-plane snapshots
 * and reconciles remote cloud write-approval decisions into the local SQLite state store.
 * Strictly inert (0 timers, 0 network calls) whenever cloud config, nodeId, or accessToken is absent.
 */
export class CloudSyncCoordinator {
  private readonly config: CloudConfig | null;
  private accessToken: string | null;
  private readonly store: IStateStore;
  private readonly browser: IBrowserRuntime;
  private readonly homeDir?: string;
  private readonly daemonVersion: string;
  private readonly nodeName: string;
  private readonly platform: string;
  private readonly intervalMs: number;
  private readonly runImmediately: boolean;
  private readonly getBlockedOrigins?: () => BlockedOriginSummary[];
  private readonly getVaultHealth?: () => readonly DetectedVaultSummary[];
  private readonly getPaymentHealth?: () => readonly DetectedPaymentSummary[];
  private readonly onRemotePauseChange?: (paused: boolean) => void | Promise<void>;
  private readonly onRemoteKeepAwakeChange?: (keepAwake: boolean) => void | Promise<void>;
  private readonly onSecretRotated?: (
    newSecret: string,
    expiresAt: string | null
  ) => void | Promise<void>;
  private readonly rotationWindowMs: number;
  private readonly now: () => number;
  private readonly isRelayConnected?: () => boolean;
  private readonly relaySecretConfigured: boolean;
  private readonly client: SupabaseControlPlaneClient | null;

  private timer: ReturnType<typeof setInterval> | null = null;
  private nudgeTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingNudge = false;
  private running = false;
  private inFlight = false;
  private lastSyncedAt: string | null = null;
  private lastError: string | null = null;
  private authRejected = false;
  private rotationPersistError: string | null = null;
  private appliedDecisionsCount = 0;
  private appliedPoliciesCount = 0;
  private lastRemotePaused: boolean | null = null;
  private lastRemoteKeepAwake: boolean | null = null;
  private readonly pushState: PushPhaseState = {
    lastPushedMetadataHash: null,
    lastMetadataPushAt: 0,
    lastHeartbeatAt: 0,
    lastSyncedAt: null,
    profileSnapshotSeq: 0,
    pendingProfilePrune: false,
    lastPruneError: null,
  };
  private readonly vaultSyncState: VaultSyncState = {
    lastVaultExportFingerprint: null,
    lastVaultExportPairingHash: null,
    lastVaultPairingHash: null,
    lastAcknowledgedVaultIds: new Set<string>(),
  };
  private consecutiveFailures = 0;
  private nextBackgroundRetryAtMs = 0;

  constructor(options: CloudSyncCoordinatorOptions) {
    const trimmedToken = (options.accessToken ?? "").trim();
    const isEnabled =
      options.config !== null && options.config.nodeId !== null && trimmedToken.length > 0;

    this.config = isEnabled ? options.config : null;
    this.accessToken = isEnabled ? trimmedToken : null;
    this.isRelayConnected = options.isRelayConnected;
    this.relaySecretConfigured = options.relaySecretConfigured === true;
    this.store = options.store;
    this.browser = options.browser;
    this.homeDir = options.homeDir;
    this.daemonVersion = options.daemonVersion;
    this.nodeName =
      (options.nodeName ?? os.hostname() ?? "hansonhub-node").trim() || "hansonhub-node";
    this.platform = options.platform ?? process.platform;
    this.intervalMs = Math.max(10, Math.floor(options.intervalMs ?? DEFAULT_CLOUD_SYNC_INTERVAL_MS));
    this.runImmediately = options.runImmediately !== false;
    this.getBlockedOrigins = options.getBlockedOrigins;
    this.getVaultHealth = options.getVaultHealth;
    this.getPaymentHealth = options.getPaymentHealth;
    this.onRemotePauseChange = options.onRemotePauseChange;
    this.onRemoteKeepAwakeChange = options.onRemoteKeepAwakeChange;
    this.onSecretRotated = options.onSecretRotated;
    this.rotationWindowMs = options.rotationWindowMs ?? 7 * 24 * 60 * 60 * 1000;
    this.now = options.now ?? (() => Date.now());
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
    const syncGap = this.authRejected || (this.relaySecretConfigured && this.accessToken === null);
    return {
      enabled: this.enabled,
      running: this.running,
      nodeId: this.config?.nodeId ?? null,
      intervalMs: this.intervalMs,
      lastSyncedAt: this.lastSyncedAt,
      lastError: this.lastError,
      appliedDecisionsCount: this.appliedDecisionsCount,
      appliedPoliciesCount: this.appliedPoliciesCount,
      remotePaused: this.lastRemotePaused,
      syncGap,
      syncGapHint: this.authRejected
        ? "Cloud sync authorization expired or was rejected. Run hansonhub login and restart the daemon."
        : syncGap
          ? CLOUD_SYNC_GAP_HINT
          : null,
      pendingProfilePrune: this.pushState.pendingProfilePrune,
      lastPruneError: this.pushState.lastPruneError,
    };
  }

  /** Start the bounded periodic sync loop (no-op in Guest Mode). */
  public start(): void {
    if (!this.enabled || this.running) {
      return;
    }
    // A cached opt-in cannot authorize new grants before this pairing has been verified.
    this.store.setAgentControls?.(false, null);
    this.running = true;

    if (this.runImmediately) {
      void this.syncOnce();
    }

    this.timer = setInterval(() => {
      if (this.nextBackgroundRetryAtMs > 0 && this.now() < this.nextBackgroundRetryAtMs) {
        return;
      }
      void this.syncOnce({ background: true });
    }, this.intervalMs);

    // Prevent the background timer from blocking graceful process shutdown.
    if (typeof this.timer === "object" && this.timer !== null && "unref" in this.timer) {
      (this.timer as NodeJS.Timeout).unref();
    }
  }

  /** Stop the periodic sync loop immediately and cleanly. */
  public stop(): void {
    this.running = false;
    this.pendingNudge = false;
    if (this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.nudgeTimer !== null) {
      clearTimeout(this.nudgeTimer);
      this.nudgeTimer = null;
    }
  }

  /**
   * Schedule a coalesced near-immediate sync cycle (e.g. right after an agent submits a
   * proposal or approval request) so pending items reach the Control Portal within ~250ms.
   */
  public nudgeSync(delayMs = 250): void {
    if (!this.enabled || !this.running) {
      return;
    }
    this.nextBackgroundRetryAtMs = 0;
    if (this.inFlight) {
      this.pendingNudge = true;
      return;
    }
    if (this.nudgeTimer !== null) {
      return;
    }
    this.nudgeTimer = setTimeout(() => {
      this.nudgeTimer = null;
      if (this.running) {
        void this.syncOnce();
      }
    }, Math.max(0, delayMs));
    if (
      typeof this.nudgeTimer === "object" &&
      this.nudgeTimer !== null &&
      "unref" in this.nudgeTimer
    ) {
      (this.nudgeTimer as NodeJS.Timeout).unref();
    }
  }

  /**
   * Execute a single bounded push + pull reconciliation cycle.
   * Never throws unhandled errors into the daemon event loop.
   */
  public async syncOnce(options?: { background?: boolean }): Promise<CloudSyncCycleResult> {
    if (!this.enabled || !this.config || !this.config.nodeId || !this.accessToken || !this.client) {
      return {
        synced: false,
        skipped: true,
        appliedDecisions: 0,
        appliedPolicies: 0,
        remotePaused: this.lastRemotePaused,
        syncedAt: this.lastSyncedAt,
        error: null,
      };
    }

    if (this.inFlight) {
      return {
        synced: false,
        skipped: true,
        appliedDecisions: 0,
        appliedPolicies: 0,
        remotePaused: this.lastRemotePaused,
        syncedAt: this.lastSyncedAt,
        error: null,
      };
    }

    this.inFlight = true;
    const secrets = [this.config.supabaseAnonKey, this.accessToken];
    const cycleNowMs = this.now();
    let controlsApplied = false;

    try {
      // Pull global account pause state (+ pairing expiry), remote approval decisions, and cloud-managed policies
      // BEFORE pushing local metadata so console revocations and global pauses apply immediately.
      const accountState = await this.client.pullAccountSyncState(this.accessToken);
      if (
        typeof accountState.profileSyncSeq === "number" &&
        Number.isSafeInteger(accountState.profileSyncSeq) &&
        accountState.profileSyncSeq >= 0
      ) {
        this.pushState.profileSnapshotSeq = Math.max(
          this.pushState.profileSnapshotSeq,
          accountState.profileSyncSeq
        );
      }
      if (accountState.agentAutoApprove !== true) {
        this.store.setAgentControls?.(false, accountState.agentAutoApproveExpiresAt ?? null);
      }
      if (accountState.nodesPaused !== null) {
        await this.reconcileRemotePauseState(accountState.nodesPaused);
      }
      if (accountState.keepAwake !== null) {
        await this.reconcileRemoteKeepAwake(accountState.keepAwake);
      }
      if (accountState.headlessMode !== undefined) {
        this.store.setHeadlessMode?.(accountState.headlessMode);
      }

      // Sliding-window pairing-secret rotation when active, unrevoked, and < 7 days remain.
      await this.rotateSecretIfNeeded(
        accountState.pairingTokenExpiresAt,
        cycleNowMs,
        secrets,
        this.config.supabaseUrl,
        this.config.nodeId
      );

      // Accumulate isolated non-fatal pull or push failures so one transient RPC hiccup
      // never starves outbound approval/proposal uploads or the node heartbeat.
      const partialErrors: string[] = this.rotationPersistError ? [this.rotationPersistError] : [];
      let anyPullFailed = false;

      // Snapshot local pending queues BEFORE launching parallel cloud pulls so idle cycles
      // skip decision RPCs that cannot match any pending local request (saving up to 18 RPCs/min/node).
      const hasPendingApprovals = this.store.listApprovals({ status: "pending" }).length > 0;
      const hasPendingPolicyProposals =
        (this.store.listPolicyChangeRequests?.({ status: "pending" }) ?? []).length > 0;
      const hasPendingSettingProposals =
        (this.store.listSettingChangeRequests?.({ status: "pending" }) ?? []).length > 0;

      // Run independent control-plane read pulls concurrently while applying results in
      // the exact deterministic order below.
      const pullToken = this.accessToken;
      const pullNodeId = this.config.nodeId;
      const pullResults = await Promise.allSettled([
        hasPendingApprovals
          ? this.client.pullApprovalDecisions(pullToken, pullNodeId)
          : Promise.resolve([]),
        this.client.pullRemotePolicies(pullToken, pullNodeId),
        hasPendingPolicyProposals
          ? this.client.pullPolicyProposalDecisions(pullToken, pullNodeId)
          : Promise.resolve([]),
        hasPendingSettingProposals
          ? this.client.pullSettingProposalDecisions(pullToken, pullNodeId)
          : Promise.resolve([]),
        this.client.pullRemoteProfileControls(pullToken, pullNodeId),
        this.client.pullCloudClients(pullToken, pullNodeId),
        this.client.pullPolicyCascadeRules(pullToken, pullNodeId),
      ]);
      const firstUnauthorized = pullResults.find(
        (res): res is PromiseRejectedResult =>
          res.status === "rejected" &&
          res.reason instanceof HansonError &&
          res.reason.code === "UNAUTHORIZED"
      );
      if (firstUnauthorized) throw firstUnauthorized.reason;
      const pullOrFallback = <T>(label: string, res: PromiseSettledResult<T>, fallback: T): T => {
        if (res.status === "rejected") {
          anyPullFailed = true;
          partialErrors.push(`${label}: ${scrubSyncError(res.reason, secrets)}`);
          return fallback;
        }
        return res.value;
      };
      const decisions = pullOrFallback("pullApprovalDecisions", pullResults[0], []);
      const remotePolicies = pullOrFallback("pullRemotePolicies", pullResults[1], []);
      const proposalDecisions = pullOrFallback("pullPolicyProposalDecisions", pullResults[2], []);
      const settingProposalDecisions = pullOrFallback(
        "pullSettingProposalDecisions",
        pullResults[3],
        []
      );
      const remoteProfileControls = pullOrFallback("pullRemoteProfileControls", pullResults[4], []);
      const remoteClients = pullOrFallback("pullCloudClients", pullResults[5], []);
      const cascadeRules = pullOrFallback("pullPolicyCascadeRules", pullResults[6], []);

      const applied =
        reconcileApprovalDecisions(this.store, decisions) +
        reconcilePolicyProposalDecisions(this.store, proposalDecisions) +
        (await reconcileSettingProposalDecisions(
          this.store,
          settingProposalDecisions,
          async (value) => {
            this.lastRemoteKeepAwake = value;
            await this.onRemoteKeepAwakeChange?.(value);
          }
        ));

      // Reconcile cloud-updated profile display names unconditionally so remote renames
      // never get overwritten by local SQLite uploads when desired controlState is active.
      reconcileRemoteProfileNames(this.store, remoteProfileControls);

      // Reconcile cloud-updated profile controls (autoLaunch / stagingEnabled) and client controls
      // (scope_mode / monotonic revoked_at) before applying policies or pushing local metadata.
      const desired = accountState.controlState;
      const hubOnlyState = accountState.hubControlsState;
      if (desired && this.store.controls) {
        if (desired.revision !== desired.applied) {
          applyDesiredControls(this.store, desired);
          await this.client.acknowledgeControls(this.accessToken, desired.revision);
        }
      } else {
        if (hubOnlyState && this.store.controls) {
          applyHubOnlyControls(this.store, hubOnlyState);
        }
        reconcileRemoteProfileControls(this.store, remoteProfileControls);
      }
      reconcileRemoteClients(this.store, this.browser, remoteClients);

      // Older portals could write multiple IDs for a tuple. Reconcile once, with a
      // revocation winning ties, and never mirror a cloud-owned row back under a new ID.
      const grants = deduplicateRemotePolicies(remotePolicies);
      const appliedPolicies =
        reconcileRemotePolicies(this.store, [...grants.values()]) +
        reconcilePolicyCascadeRules(this.store, cascadeRules);

      if (accountState.agentAutoApprove === true) {
        this.store.setAgentControls?.(true, accountState.agentAutoApproveExpiresAt ?? null);
      }
      controlsApplied = true;

      // Execute outbound proposal/metadata/heartbeat/client sync phase.
      this.pushState.lastSyncedAt = this.lastSyncedAt;
      const pushResult = await executePushPhase({
        client: this.client,
        store: this.store,
        browser: this.browser,
        nodeId: this.config.nodeId,
        accessToken: this.accessToken,
        nodeName: this.nodeName,
        platform: this.platform,
        daemonVersion: this.daemonVersion,
        homeDir: this.homeDir,
        isRelayConnected: this.isRelayConnected,
        getBlockedOrigins: this.getBlockedOrigins,
        getVaultHealth: this.getVaultHealth,
        getPaymentHealth: this.getPaymentHealth,
        grants,
        cycleNowMs,
        background: options?.background === true,
        anyPullFailed,
        applied,
        appliedPolicies,
        secrets,
        partialErrors,
        state: this.pushState,
      });
      const proposalAuthError = pushResult.proposalAuthError;

      // Sync non-secret account-level vault binding metadata across all paired nodes (`0026`/`0027`).
      // Pull BEFORE pushing so revocations are monotonic and stale nodes never resurrect removed rows.
      if (this.homeDir) {
        await syncAccountVaultBindings({
          client: this.client,
          homeDir: this.homeDir,
          supabaseUrl: this.config.supabaseUrl,
          nodeId: this.config.nodeId,
          accessToken: this.accessToken,
          cycleNowMs,
          vaultV2Supported: accountState.accountVaultBindingsV2 === true,
          state: this.vaultSyncState,
          secrets,
          partialErrors,
        });
      }

      if (
        (!hasPendingApprovals && this.store.listApprovals({ status: "pending" }).length > 0) ||
        (!hasPendingPolicyProposals &&
          (this.store.listPolicyChangeRequests?.({ status: "pending" }).length ?? 0) > 0) ||
        (!hasPendingSettingProposals &&
          (this.store.listSettingChangeRequests?.({ status: "pending" }).length ?? 0) > 0)
      ) {
        this.pendingNudge = true;
      }

      this.appliedDecisionsCount += applied;
      this.appliedPoliciesCount += appliedPolicies;
      this.lastSyncedAt = pushResult.syncedAt ?? new Date(cycleNowMs).toISOString();
      this.lastError = partialErrors.join(" | ").slice(0, 480) || null;
      this.authRejected = proposalAuthError;
      this.consecutiveFailures = 0;
      this.nextBackgroundRetryAtMs = 0;

      return {
        synced: pushResult.synced,
        skipped: pushResult.skipped,
        appliedDecisions: applied,
        appliedPolicies,
        remotePaused: this.lastRemotePaused,
        syncedAt: this.lastSyncedAt,
        error: this.lastError,
      };
    } catch (err) {
      if (err instanceof HansonError && err.code === "UNAUTHORIZED") this.authRejected = true;
      if (!controlsApplied || this.authRejected) {
        // A stopped daemon may have closed SQLite while a request was in flight.
        try {
          this.store.setAgentControls?.(false, null);
        } catch {
          /* Preserve the original sync error. */
        }
      }
      const safeError = scrubSyncError(err, secrets);
      this.lastError = safeError;
      this.consecutiveFailures = Math.min(this.consecutiveFailures + 1, 6);
      const maxBackoffMs = Math.min(
        60_000,
        this.intervalMs * Math.pow(2, Math.min(this.consecutiveFailures, 4))
      );
      const jitteredMs = Math.max(
        this.intervalMs,
        Math.round(maxBackoffMs * (0.5 + Math.random() * 0.5))
      );
      this.nextBackgroundRetryAtMs = this.now() + jitteredMs;
      return {
        synced: false,
        skipped: false,
        appliedDecisions: 0,
        appliedPolicies: 0,
        remotePaused: this.lastRemotePaused,
        syncedAt: this.lastSyncedAt,
        error: safeError,
      };
    } finally {
      this.inFlight = false;
      if (this.pendingNudge && this.running) {
        this.pendingNudge = false;
        this.nudgeSync(150);
      }
    }
  }

  /**
   * Sliding-window pairing-secret rotation when active, unrevoked, and < 7 days remain.
   */
  private async rotateSecretIfNeeded(
    pairingTokenExpiresAt: string | null,
    cycleNowMs: number,
    secrets: string[],
    supabaseUrl: string,
    nodeId: string
  ): Promise<void> {
    if (!pairingTokenExpiresAt || !this.client || !this.accessToken) {
      return;
    }
    const expMs = Date.parse(pairingTokenExpiresAt);
    if (!Number.isFinite(expMs) || expMs - cycleNowMs > this.rotationWindowMs) {
      return;
    }
    const rotated = await this.client.rotatePairingSecret(this.accessToken);
    if (!rotated?.rotated || !rotated.relaySecret) {
      return;
    }
    secrets.push(rotated.relaySecret);
    // The control plane has already committed the new hash; adopt it in memory so
    // subsequent sync requests keep working even if local persistence fails.
    const prevPairingHash = this.vaultSyncState.lastVaultPairingHash;
    this.accessToken = rotated.relaySecret;
    const rotatedPairingHash = computeVaultPairingIdentityHash({
      supabaseUrl,
      nodeId,
      accessToken: this.accessToken,
    });
    // Preserve in-process vault cache tracking across sliding-window rotation of the same account.
    if (prevPairingHash && this.vaultSyncState.lastVaultExportPairingHash === prevPairingHash) {
      this.vaultSyncState.lastVaultExportPairingHash = rotatedPairingHash;
    }
    this.vaultSyncState.lastVaultPairingHash = rotatedPairingHash;
    try {
      await this.onSecretRotated?.(rotated.relaySecret, rotated.expiresAt ?? null);
      this.rotationPersistError = null;
      this.store.appendAudit({
        action: "cloud.pairing.auto_rotate",
        decision: "allow",
        reasonCode: "SLIDING_WINDOW_ROTATED",
      });
    } catch (rotateErr) {
      const safeRotateError = scrubSyncError(rotateErr, secrets);
      this.rotationPersistError = `Rotated pairing secret persistence failed: ${safeRotateError}`.slice(
        0,
        240
      );
      console.error(`[hansonhub] ${this.rotationPersistError}`);
      this.store.appendAudit({
        action: "cloud.pairing.auto_rotate",
        decision: "error",
        reasonCode: "SECRET_PERSIST_FAILED",
      });
    }
  }

  /**
   * Reconcile the Supabase `operator_accounts.nodes_paused` global kill switch down to
   * the local state store and optional daemon pause callback whenever the state changes.
   */
  private async reconcileRemotePauseState(remotePaused: boolean): Promise<void> {
    if (this.lastRemotePaused === remotePaused) {
      return;
    }
    this.store.setRemotePaused(remotePaused);
    this.lastRemotePaused = remotePaused;
    if (this.onRemotePauseChange) {
      await this.onRemotePauseChange(remotePaused);
    }
    this.store.appendAudit({
      action: "cloud.pause.reconcile",
      decision: remotePaused ? "deny" : "allow",
      reasonCode: remotePaused ? "CLOUD_NODES_PAUSED" : "CLOUD_NODES_RESUMED",
    });
  }

  /**
   * Reconcile the node's cloud `keep_awake` preference down to local SQLite and notify the daemon.
   */
  private async reconcileRemoteKeepAwake(remoteKeepAwake: boolean): Promise<void> {
    if (this.lastRemoteKeepAwake === remoteKeepAwake) {
      return;
    }
    this.lastRemoteKeepAwake = remoteKeepAwake;
    if (this.store.getKeepAwake() === remoteKeepAwake) {
      return;
    }
    this.store.setKeepAwake(remoteKeepAwake);
    if (this.onRemoteKeepAwakeChange) {
      await this.onRemoteKeepAwakeChange(remoteKeepAwake);
    }
    this.store.appendAudit({
      action: "cloud.keep_awake.reconcile",
      decision: "allow",
      reasonCode: remoteKeepAwake ? "CLOUD_KEEP_AWAKE_ENABLED" : "CLOUD_KEEP_AWAKE_DISABLED",
    });
  }
}
