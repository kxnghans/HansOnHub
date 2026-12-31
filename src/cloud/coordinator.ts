import { createHash } from "node:crypto";
import os from "node:os";
import type {
  CloudCascadeRule,
  CloudConfig,
  CloudRemoteClient,
  CloudRemotePolicy,
  CloudRemoteProfileControl,
} from "../contracts/cloud";
import type { IBrowserRuntime, IStateStore } from "../contracts/interfaces";
import { HansonError, SafeIdentifierSchema } from "../contracts/schemas";
import type {
  BlockedOriginSummary,
  DetectedPaymentSummary,
  DetectedVaultSummary,
} from "../contracts/types";
import { redactSensitiveValue } from "../core/redaction";
import {
  inspectPaymentHealth,
  inspectVaultHealth,
  readLocalVaultBindingsForCloudSync,
  writeSyncedAccountVaultBindings,
} from "../browser/credential-provider";
import {
  clearSyncedAccountVaultBindings,
  computeLegacyVaultBindingId,
  computeVaultPairingIdentityHash,
  readSyncedAccountVaultCache,
  type SyncedAccountVaultBindingRecord,
} from "../browser/vault/setup";
import { CLOUD_SYNC_GAP_HINT, inspectCloudEnv, pairedSyncToken } from "./config";
import { isWithinCloudHistoryRetention, type RawControlPlaneSnapshotInput } from "./sanitizer";
import { SupabaseControlPlaneClient } from "./sync";

export const DEFAULT_CLOUD_SYNC_INTERVAL_MS = 10_000;
const METADATA_REFRESH_INTERVAL_MS = 60_000;
const HEARTBEAT_REFRESH_INTERVAL_MS = 20_000;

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

function policyKey(row: Pick<CloudRemotePolicy, "clientId" | "profileId" | "origin">): string {
  return JSON.stringify([row.clientId, row.profileId, row.origin]);
}

function computeVaultExportFingerprint(
  bindings: readonly SyncedAccountVaultBindingRecord[]
): string {
  const sorted = [...bindings].sort((a, b) => a.id.localeCompare(b.id));
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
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
  private profileSnapshotSeq = 0;
  private pendingProfilePrune = false;
  private lastPruneError: string | null = null;
  private lastVaultExportFingerprint: string | null = null;
  private lastVaultExportPairingHash: string | null = null;
  private lastVaultPairingHash: string | null = null;
  private lastAcknowledgedVaultIds = new Set<string>();
  private lastPushedMetadataHash: string | null = null;
  private lastMetadataPushAt = 0;
  private lastHeartbeatAt = 0;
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
    this.nodeName = (options.nodeName ?? os.hostname() ?? "hansonhub-node").trim() || "hansonhub-node";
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
        : syncGap ? CLOUD_SYNC_GAP_HINT : null,
      pendingProfilePrune: this.pendingProfilePrune,
      lastPruneError: this.lastPruneError,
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
    if (typeof this.nudgeTimer === "object" && this.nudgeTimer !== null && "unref" in this.nudgeTimer) {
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
        this.profileSnapshotSeq = Math.max(this.profileSnapshotSeq, accountState.profileSyncSeq);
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
      if (accountState.pairingTokenExpiresAt) {
        const expMs = Date.parse(accountState.pairingTokenExpiresAt);
        if (Number.isFinite(expMs) && expMs - cycleNowMs <= this.rotationWindowMs) {
          const rotated = await this.client.rotatePairingSecret(this.accessToken);
          if (rotated?.rotated && rotated.relaySecret) {
            secrets.push(rotated.relaySecret);
            // The control plane has already committed the new hash; adopt it in memory so
            // subsequent sync requests keep working even if local persistence fails.
            const prevPairingHash = this.lastVaultPairingHash;
            this.accessToken = rotated.relaySecret;
            const rotatedPairingHash = computeVaultPairingIdentityHash({
              supabaseUrl: this.config.supabaseUrl,
              nodeId: this.config.nodeId,
              accessToken: this.accessToken,
            });
            // Preserve in-process vault cache tracking across sliding-window rotation of the same account.
            if (prevPairingHash && this.lastVaultExportPairingHash === prevPairingHash) {
              this.lastVaultExportPairingHash = rotatedPairingHash;
            }
            this.lastVaultPairingHash = rotatedPairingHash;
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
        }
      }

      // Accumulate isolated non-fatal pull or push failures so one transient RPC hiccup
      // never starves outbound approval/proposal uploads or the node heartbeat.
      const partialErrors: string[] = this.rotationPersistError ? [this.rotationPersistError] : [];
      let anyPullFailed = false;

      // Snapshot local pending queues BEFORE launching parallel cloud pulls so idle cycles
      // skip decision RPCs that cannot match any pending local request (saving up to 18 RPCs/min/node).
      const pendingApprovalsBefore = this.store.listApprovals({ status: "pending" });
      const pendingPolicyProposalsBefore =
        this.store.listPolicyChangeRequests?.({ status: "pending" }) ?? [];
      const pendingSettingProposalsBefore =
        this.store.listSettingChangeRequests?.({ status: "pending" }) ?? [];
      const hasPendingApprovals = pendingApprovalsBefore.length > 0;
      const hasPendingPolicyProposals = pendingPolicyProposalsBefore.length > 0;
      const hasPendingSettingProposals = pendingSettingProposalsBefore.length > 0;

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
          res.status === "rejected" && res.reason instanceof HansonError && res.reason.code === "UNAUTHORIZED"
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
      const settingProposalDecisions = pullOrFallback("pullSettingProposalDecisions", pullResults[3], []);
      const remoteProfileControls = pullOrFallback("pullRemoteProfileControls", pullResults[4], []);
      const remoteClients = pullOrFallback("pullCloudClients", pullResults[5], []);
      const cascadeRules = pullOrFallback("pullPolicyCascadeRules", pullResults[6], []);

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

      // Reconcile out-of-band cloud policy proposal decisions before pushing local pending/expired proposals.
      if (this.store.listPolicyChangeRequests && this.store.decidePolicyChangeRequest) {
        const pendingById = new Map(
          this.store.listPolicyChangeRequests({ status: "pending" }).map((item) => [item.id, item])
        );
        for (const proposalDecision of proposalDecisions) {
          const localProposal = pendingById.get(proposalDecision.id);
          if (!localProposal) {
            continue;
          }
          if (
            localProposal.clientId !== proposalDecision.clientId ||
            localProposal.profileId !== proposalDecision.profileId ||
            localProposal.actionCategory !== (proposalDecision.actionCategory ?? null) ||
            localProposal.requestedTier !== proposalDecision.requestedTier ||
            localProposal.origin !== proposalDecision.origin
          ) {
            continue;
          }
          try {
            this.store.decidePolicyChangeRequest(
              proposalDecision.id,
              proposalDecision.status,
              proposalDecision.decidedTier ?? undefined
            );
            this.store.appendAudit({
              clientId: localProposal.clientId,
              profileId: localProposal.profileId,
              origin: localProposal.origin,
              action: "cloud.policy_proposal.reconcile",
              decision: proposalDecision.status === "approved" ? "allow" : "deny",
              reasonCode: "CLOUD_PROPOSAL_DECIDED",
            });
            applied += 1;
          } catch {
            // Proposal may have expired or been decided concurrently; ignore safely.
          }
        }
      }

      // Reconcile out-of-band cloud setting proposal decisions before pushing local pending/expired proposals.
      if (this.store.listSettingChangeRequests && this.store.decideSettingChangeRequest) {
        const pendingSettingsById = new Map(
          this.store.listSettingChangeRequests({ status: "pending" }).map((item) => [item.id, item])
        );
        for (const settingDecision of settingProposalDecisions) {
          const localSettingProposal = pendingSettingsById.get(settingDecision.id);
          if (!localSettingProposal) {
            continue;
          }
          if (
            localSettingProposal.clientId !== settingDecision.clientId ||
            localSettingProposal.setting !== settingDecision.setting ||
            (localSettingProposal.profileId ?? null) !== (settingDecision.profileId ?? null) ||
            localSettingProposal.requestedValue !== settingDecision.requestedValue
          ) {
            continue;
          }
          try {
            this.store.decideSettingChangeRequest(settingDecision.id, settingDecision.status);
            if (settingDecision.status === "approved" && localSettingProposal.setting === "keepAwake") {
              this.lastRemoteKeepAwake = localSettingProposal.requestedValue;
              await this.onRemoteKeepAwakeChange?.(localSettingProposal.requestedValue);
            }
            this.store.appendAudit({
              clientId: localSettingProposal.clientId,
              profileId: localSettingProposal.profileId,
              origin: null,
              action: "cloud.setting_proposal.reconcile",
              decision: settingDecision.status === "approved" ? "allow" : "deny",
              reasonCode: "CLOUD_SETTING_PROPOSAL_DECIDED",
            });
            applied += 1;
          } catch {
            // Setting proposal may have expired or been decided concurrently; ignore safely.
          }
        }
      }

      // Reconcile cloud-updated profile display names unconditionally so remote renames
      // never get overwritten by local SQLite uploads when desired controlState is active.
      this.reconcileRemoteProfileNames(remoteProfileControls);

      // Reconcile cloud-updated profile controls (autoLaunch / stagingEnabled) and client controls
      // (scope_mode / monotonic revoked_at) before applying policies or pushing local metadata.
      const desired=accountState.controlState;
      const hubOnlyState = accountState.hubControlsState;
      if (desired && this.store.controls) {
        if (desired.revision !== desired.applied) {
          const {revision,controls}=this.store.controls.read();
          // Defense-in-depth: if this node has never acknowledged a cloud desired_controls snapshot
          // (`applied === 0`) and the incoming payload has empty non-hub layers while local controls
          // already contain Device/Profile/Site/Client rules, preserve those local restrictions and
          // apply only the cloud Global Hub layer.
          const remoteNonHubEmpty =
            Object.keys(desired.controls.node ?? {}).length === 0 &&
            Object.keys(desired.controls.profiles ?? {}).length === 0 &&
            Object.keys(desired.controls.sites ?? {}).length === 0 &&
            Object.keys(desired.controls.clients ?? {}).length === 0 &&
            (desired.controls.advanced?.length ?? 0) === 0 &&
            (desired.controls.grants?.length ?? 0) === 0;
          const localHasNonHub =
            Object.keys(controls.node ?? {}).length > 0 ||
            Object.keys(controls.profiles ?? {}).length > 0 ||
            Object.keys(controls.sites ?? {}).length > 0 ||
            Object.keys(controls.clients ?? {}).length > 0 ||
            (controls.advanced?.length ?? 0) > 0 ||
            (controls.grants?.length ?? 0) > 0;
          if (desired.applied === 0 && remoteNonHubEmpty && localHasNonHub) {
            this.store.controls.save(revision, {
              ...controls,
              hub: desired.controls.hub,
            });
          } else {
            // Re-delivery after a lost ACK must never replenish spent site grants.
            const grants=desired.controls.grants.map(g=>{
              const prior=controls.grants.find(p=>p.clientId===g.clientId && p.profileId===g.profileId && p.until===g.until);
              return prior ? {...g,remaining:Math.min(g.remaining,prior.remaining)} : g;
            });
            // Preserve local-only vault & payment provider toggles when Cloud desired_controls omits them
            // (AccountView only exposes local toggles in Local mode, so remote saves should never wipe them).
            const vaults = desired.controls.vaults !== undefined ? desired.controls.vaults : controls.vaults;
            const payments = desired.controls.payments !== undefined ? desired.controls.payments : controls.payments;
            this.store.controls.save(revision,{
              ...desired.controls,
              ...(vaults !== undefined ? { vaults } : {}),
              ...(payments !== undefined ? { payments } : {}),
              grants,
            });
          }
          await this.client.acknowledgeControls(this.accessToken,desired.revision);
        }
      } else {
        if (hubOnlyState && this.store.controls) {
          const { revision, controls } = this.store.controls.read();
          if (JSON.stringify(controls.hub) !== JSON.stringify(hubOnlyState.hub)) {
            this.store.controls.save(revision, {
              ...controls,
              hub: hubOnlyState.hub,
            });
          }
        }
        this.reconcileRemoteProfileControls(remoteProfileControls);
      }
      this.reconcileRemoteClients(remoteClients);

      // Older portals could write multiple IDs for a tuple. Reconcile once, with a
      // revocation winning ties, and never mirror a cloud-owned row back under a new ID.
      const grants = new Map<string, CloudRemotePolicy>();
      for (const row of remotePolicies) {
        const key = policyKey(row);
        const prior = grants.get(key);
        if (!prior || prior.updatedAt !== row.updatedAt || row.revokedAt) grants.set(key, row);
      }
      const appliedPolicies =
        this.reconcileRemotePolicies([...grants.values()]) +
        this.reconcilePolicyCascadeRules(cascadeRules);

      if (accountState.agentAutoApprove === true) {
        this.store.setAgentControls?.(true, accountState.agentAutoApproveExpiresAt ?? null);
      }
      controlsApplied = true;

      // A failed proposal upload must not starve the other queue, presence or metadata.
      let proposalAuthError = false;
      let proposalPushFailed = false;
      const recordFailure = (error: unknown) => {
        proposalPushFailed = true;
        if (error instanceof HansonError && error.code === "UNAUTHORIZED") {
          proposalAuthError = true;
          this.store.setAgentControls?.(false, null);
        }
        partialErrors.push(scrubSyncError(error, secrets));
      };

      const policyProposals = this.store.listPolicyChangeRequests?.({ forUpload: true }) ?? [];
      const settingProposals = this.store.listSettingChangeRequests?.({ forUpload: true }) ?? [];
      const snapshot = await this.buildRawSnapshot(this.config.nodeId, grants, cycleNowMs);
      const localClients = this.store.listClients();

      const metadataHash = createHash("sha256")
        .update(
          JSON.stringify({
            nodeId: snapshot.nodeId,
            nodeName: snapshot.nodeName,
            platform: snapshot.platform,
            daemonVersion: snapshot.daemonVersion,
            status: snapshot.status,
            profiles: (snapshot.profiles ?? []).map(({ lastHealthCheckAt: _ts, ...rest }) => rest),
            policies: snapshot.policies,
            approvals: snapshot.approvals,
            auditEvents: snapshot.auditEvents,
            blockedOrigins: snapshot.blockedOrigins ?? [],
            detectedVaults: snapshot.detectedVaults ?? [],
            detectedPayments: snapshot.detectedPayments ?? [],
            clients: localClients,
            policyProposals,
            settingProposals,
          })
        )
        .digest("hex");

      const canSkipMetadataPush =
        options?.background === true &&
        !this.pendingProfilePrune &&
        !anyPullFailed &&
        applied === 0 &&
        appliedPolicies === 0 &&
        this.lastPushedMetadataHash === metadataHash &&
        cycleNowMs - this.lastMetadataPushAt < METADATA_REFRESH_INTERVAL_MS;

      let pushResult: {
        synced: boolean;
        skipped: boolean;
        syncedAt: string | null;
        pruneOk?: boolean;
        pruneError?: string | null;
        pruneStaleSeq?: number;
      };

      if (canSkipMetadataPush) {
        // Keep Portal node presence fresh (<45s) with a lightweight PATCH/nodes heartbeat
        // even while skipping full metadata table uploads for up to 60s.
        if (cycleNowMs - this.lastHeartbeatAt >= HEARTBEAT_REFRESH_INTERVAL_MS) {
          const heartbeatRes = await this.client.pushNodeHeartbeat(this.accessToken, {
            nodeId: snapshot.nodeId,
            nodeName: snapshot.nodeName,
            platform: snapshot.platform,
            daemonVersion: snapshot.daemonVersion,
            status: snapshot.status === "offline" ? "offline" : "online",
            syncedAt: snapshot.syncedAt,
            ...(snapshot.detectedVaults !== undefined ? { detectedVaults: snapshot.detectedVaults } : {}),
            ...(snapshot.detectedPayments !== undefined ? { detectedPayments: snapshot.detectedPayments } : {}),
          });
          if (heartbeatRes.synced) {
            this.lastHeartbeatAt = cycleNowMs;
          }
          pushResult = {
            synced: heartbeatRes.synced,
            skipped: true,
            syncedAt: heartbeatRes.syncedAt ?? this.lastSyncedAt,
          };
        } else {
          pushResult = { synced: true, skipped: true, syncedAt: this.lastSyncedAt };
        }
      } else {
        try {
          await this.client.pushPolicyChangeRequests(this.accessToken,
            policyProposals, this.config.nodeId, cycleNowMs,
            (id, reason) => this.store.quarantineProposal?.("policy", id, reason));
        } catch (err) {
          recordFailure(err);
        }
        try {
          await this.client.pushSettingChangeRequests(this.accessToken,
            settingProposals, this.config.nodeId, cycleNowMs,
            (id, reason) => this.store.quarantineProposal?.("setting", id, reason));
        } catch (err) {
          recordFailure(err);
        }

        this.profileSnapshotSeq += 1;
        pushResult = await this.client.pushPaginatedMetadataSnapshots(
          this.accessToken,
          snapshot,
          { snapshotSeq: this.profileSnapshotSeq }
        );
        if (pushResult.synced && !pushResult.skipped) {
          this.lastHeartbeatAt = cycleNowMs;
        }
        if (pushResult.pruneOk === false) {
          if (
            typeof pushResult.pruneStaleSeq === "number" &&
            Number.isSafeInteger(pushResult.pruneStaleSeq) &&
            pushResult.pruneStaleSeq >= 0
          ) {
            this.profileSnapshotSeq =
              Math.max(this.profileSnapshotSeq, pushResult.pruneStaleSeq) + 1;
          }
          this.pendingProfilePrune = true;
          this.lastPruneError = scrubSyncError(pushResult.pruneError ?? "Profile prune failed", secrets);
          partialErrors.push(this.lastPruneError);
          this.store.appendAudit({
            action: "cloud.profile_prune",
            decision: "error",
            reasonCode: "PRUNE_FAILED",
          });
        } else if (pushResult.pruneOk === true) {
          this.pendingProfilePrune = false;
          this.lastPruneError = null;
        }

        // Push sanitized local client metadata after heartbeat + cloud client reconciliation succeed
        // so locally revoked clients propagate and cloud-revoked clients are never un-revoked.
        if (localClients.length > 0) {
          await this.client.pushClients(this.accessToken, localClients, this.config.nodeId);
        }

        if (pushResult.synced && !this.pendingProfilePrune && !proposalPushFailed && !anyPullFailed) {
          this.lastPushedMetadataHash = metadataHash;
          this.lastMetadataPushAt = cycleNowMs;
        }
      }

      // Sync non-secret account-level vault binding metadata across all paired nodes (`0026`/`0027`).
      // Pull BEFORE pushing so revocations are monotonic and stale nodes never resurrect removed rows.
      if (this.homeDir) {
        const pairingIdentityHash = computeVaultPairingIdentityHash({
          supabaseUrl: this.config.supabaseUrl,
          nodeId: this.config.nodeId,
          accessToken: this.accessToken,
        });
        const existingCache = readSyncedAccountVaultCache(this.homeDir);
        const pairingSwitched =
          existingCache.pairingIdentityHash !== null &&
          existingCache.pairingIdentityHash !== pairingIdentityHash &&
          this.lastVaultPairingHash !== pairingIdentityHash;
        if (pairingSwitched) {
          clearSyncedAccountVaultBindings(this.homeDir, {
            pairingIdentityHash,
            updatedAt: new Date(cycleNowMs).toISOString(),
            revokedIds: [],
          });
          this.lastVaultExportFingerprint = null;
          this.lastVaultExportPairingHash = null;
          this.lastAcknowledgedVaultIds.clear();
        }
        const samePairingCache =
          !pairingSwitched &&
          (existingCache.pairingIdentityHash === null ||
            existingCache.pairingIdentityHash === pairingIdentityHash ||
            this.lastVaultPairingHash === pairingIdentityHash);
        const priorRevokedIds = samePairingCache ? existingCache.revokedIds : [];
        const priorCachedIds = samePairingCache ? existingCache.bindings.map((b) => b.id) : [];

        const vaultV2Supported = accountState.accountVaultBindingsV2 === true;
        const pullRes = await this.client.pullAccountVaultBindings(this.accessToken);
        if (pullRes.ok && pullRes.authoritative) {
          const activeRemoteIds = new Set(pullRes.bindings.map((b) => b.id));
          const activeRemoteById = new Map(pullRes.bindings.map((b) => [b.id, b]));
          const revokedSet = new Set<string>([...priorRevokedIds, ...pullRes.revokedIds]);
          // Only infer tombstones from unreturned rows on v2 endpoints that guarantee paginated tombstone pulls.
          if (vaultV2Supported && !pullRes.hasMore) {
            for (const prevId of [...priorCachedIds, ...this.lastAcknowledgedVaultIds]) {
              if (!activeRemoteIds.has(prevId)) {
                revokedSet.add(prevId);
              }
            }
          }

          const allLocalBindings = readLocalVaultBindingsForCloudSync(this.homeDir);
          const localBindings: SyncedAccountVaultBindingRecord[] = [];
          const supersededLegacyIds = new Set<string>();
          for (const binding of allLocalBindings) {
            const legacyId = computeLegacyVaultBindingId(binding);
            const revokedByLegacy =
              legacyId !== null &&
              revokedSet.has(legacyId) &&
              !activeRemoteIds.has(binding.id) &&
              !priorCachedIds.includes(binding.id) &&
              !this.lastAcknowledgedVaultIds.has(binding.id);
            if (revokedSet.has(binding.id) || revokedByLegacy) {
              if (revokedByLegacy) {
                revokedSet.add(binding.id);
              }
              continue;
            }
            localBindings.push(binding);
            // When upgrading an explicitly-scoped binding over an active legacy wildcard row,
            // push the new scoped row first and then revoke the superseded legacy wildcard ID.
            if (
              vaultV2Supported &&
              binding.profile_scope !== "*" &&
              legacyId !== null &&
              legacyId !== binding.id
            ) {
              const remoteLegacy = activeRemoteById.get(legacyId);
              if (remoteLegacy && remoteLegacy.profile_scope === "*") {
                supersededLegacyIds.add(legacyId);
              }
            }
          }

          const nextRevokedIds = [...revokedSet].sort();
          writeSyncedAccountVaultBindings(this.homeDir, pullRes.bindings, {
            pairingIdentityHash,
            updatedAt: new Date(cycleNowMs).toISOString(),
            revokedIds: nextRevokedIds,
            authoritative: vaultV2Supported,
          });
          this.lastVaultPairingHash = pairingIdentityHash;

          let scopedBindingsReady = false;
          if (localBindings.length > 0) {
            const fingerprint = computeVaultExportFingerprint(localBindings);
            const alreadySynced =
              this.lastVaultExportPairingHash === pairingIdentityHash &&
              this.lastVaultExportFingerprint === fingerprint;
            if (alreadySynced) {
              scopedBindingsReady = true;
            } else {
              const pushVaultRes = await this.client.pushAccountVaultBindings(
                this.accessToken,
                localBindings
              );
              if (pushVaultRes.ok) {
                scopedBindingsReady = true;
                this.lastVaultExportFingerprint = fingerprint;
                this.lastVaultExportPairingHash = pairingIdentityHash;
                for (const binding of localBindings) {
                  this.lastAcknowledgedVaultIds.add(binding.id);
                }
              } else if (!pushVaultRes.unsupported) {
                partialErrors.push(scrubSyncError(pushVaultRes.error, secrets));
              }
            }
          } else {
            scopedBindingsReady = true;
            this.lastVaultExportFingerprint = computeVaultExportFingerprint([]);
            this.lastVaultExportPairingHash = pairingIdentityHash;
          }

          if (vaultV2Supported && scopedBindingsReady && supersededLegacyIds.size > 0) {
            const revokeRes = await this.client.revokeAccountVaultBindings(this.accessToken, [
              ...supersededLegacyIds,
            ]);
            if (revokeRes.ok) {
              for (const id of supersededLegacyIds) {
                revokedSet.add(id);
              }
              writeSyncedAccountVaultBindings(
                this.homeDir,
                pullRes.bindings.filter((b) => !supersededLegacyIds.has(b.id)),
                {
                  pairingIdentityHash,
                  updatedAt: new Date(cycleNowMs).toISOString(),
                  revokedIds: [...revokedSet].sort(),
                  authoritative: true,
                }
              );
            } else if (!revokeRes.unsupported) {
              partialErrors.push(scrubSyncError(revokeRes.error, secrets));
            }
          }
        } else if (!pullRes.ok && !pullRes.unsupported) {
          // Preserve existing local synced cache untouched on transient/HTTP failures.
          partialErrors.push(scrubSyncError(pullRes.error, secrets));
        }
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
        try { this.store.setAgentControls?.(false, null); } catch { /* Preserve the original sync error. */ }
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

  /**
   * Reconcile cloud-managed browser profile display names onto existing local profiles
   * unconditionally, even when scoped `controlState` governs runtime/permission controls,
   * while respecting monotonic timestamps so an older cloud name never overwrites a newer local rename.
   */
  private reconcileRemoteProfileNames(controls: readonly CloudRemoteProfileControl[]): number {
    let applied = 0;
    for (const remote of controls) {
      const local = this.store.getProfile(remote.profileId);
      if (!local) {
        continue;
      }
      const nextName =
        typeof remote.displayName === "string" && remote.displayName.trim().length > 0
          ? remote.displayName.trim()
          : local.name;
      if (local.name === nextName) {
        continue;
      }
      const remoteTs = remote.updatedAt ? Date.parse(remote.updatedAt) : Number.NaN;
      const localTs = local.updatedAt ? Date.parse(local.updatedAt) : Number.NaN;
      if (!Number.isFinite(remoteTs) || (Number.isFinite(localTs) && remoteTs <= localTs)) {
        continue;
      }
      try {
        this.store.updateProfile(local.id, { name: nextName });
        this.store.appendAudit({
          profileId: local.id,
          action: "cloud.profile_name.reconcile",
          decision: "allow",
          reasonCode: "CLOUD_PROFILE_NAME_SYNCED",
        });
        applied += 1;
      } catch {
        // Ignore concurrent profile updates or removals safely.
      }
    }
    return applied;
  }

  /**
   * Reconcile cloud-managed browser profile control flags (`auto_launch` / `staging_enabled`)
   * onto existing local profiles without modifying local-only profile fields.
   */
  private reconcileRemoteProfileControls(controls: readonly CloudRemoteProfileControl[]): number {
    let applied = 0;
    for (const remote of controls) {
      const local = this.store.getProfile(remote.profileId);
      if (!local) {
        continue;
      }
      // Never enable automated launch or file staging on protected profiles via remote Hub defaults (HC-19).
      if (local.isProtected === true && (remote.autoLaunch || remote.stagingEnabled)) {
        continue;
      }
      const remoteTs = remote.updatedAt ? Date.parse(remote.updatedAt) : Number.NaN;
      const localTs = local.updatedAt ? Date.parse(local.updatedAt) : Number.NaN;
      const nextName =
        typeof remote.displayName === "string" &&
        remote.displayName.trim().length > 0 &&
        Number.isFinite(remoteTs) &&
        (!Number.isFinite(localTs) || remoteTs > localTs)
          ? remote.displayName.trim()
          : local.name;
      const alreadyMatches =
        (local.autoLaunch === true) === remote.autoLaunch &&
        (local.stagingEnabled === true) === remote.stagingEnabled &&
        local.name === nextName;
      if (alreadyMatches) {
        continue;
      }
      try {
        this.store.updateProfile(local.id, {
          ...(local.name !== nextName ? { name: nextName } : {}),
          autoLaunch: remote.autoLaunch,
          stagingEnabled: remote.stagingEnabled,
        });
        this.store.appendAudit({
          profileId: local.id,
          action: "cloud.profile_controls.reconcile",
          decision: "allow",
          reasonCode: "CLOUD_PROFILE_CONTROLS_SYNCED",
        });
        applied += 1;
      } catch {
        // Ignore concurrent profile updates or removals safely.
      }
    }
    return applied;
  }

  /**
   * Reconcile cloud-owned `node_clients` rows (`source = 'cloud'`) into local SQLite (`HC-15`).
   * Applies scope edits and monotonic revocations; NEVER un-revokes a locally revoked client.
   */
  private reconcileRemoteClients(remoteClients: readonly CloudRemoteClient[]): number {
    let applied = 0;
    for (const remote of remoteClients) {
      const local = this.store.getClient(remote.clientId);
      if (!local) {
        continue;
      }
      // Monotonic revocation: once locally revoked, never reactivate or alter scope.
      if (local.revokedAt !== null) {
        continue;
      }

      if (remote.revokedAt !== null) {
        try {
          const revoked = this.store.revokeClient(local.id);
          if (revoked) {
            this.browser.revokeClientAuthChallenges?.(local.id);
            this.store.appendAudit({
              clientId: local.id,
              action: "cloud.client.revoke",
              decision: "deny",
              reasonCode: "CLOUD_CLIENT_REVOKED",
            });
            applied += 1;
          }
        } catch {
          // Ignore concurrent client revocation races safely.
        }
        continue;
      }

      if ((local.scopeMode ?? "none") !== remote.scopeMode) {
        try {
          this.store.setClientScope(local.id, remote.scopeMode);
          this.store.appendAudit({
            clientId: local.id,
            action: "cloud.client.scope",
            decision: "allow",
            reasonCode: "CLOUD_CLIENT_SCOPE_SYNCED",
          });
          applied += 1;
        } catch {
          // Ignore concurrent client updates or revocations safely.
        }
      }
    }
    return applied;
  }

  /**
   * Reconcile cloud-managed origin policies (`source = 'cloud'`) into local SQLite.
   * Ensures referenced external OAuth clients exist cleanly while NEVER overwriting or
   * reactivating locally revoked clients.
   */
  private reconcileRemotePolicies(remotePolicies: readonly CloudRemotePolicy[]): number {
    let applied = 0;
    const nowMs = Date.now();

    for (const remote of remotePolicies) {
      const profile = this.store.getProfile(remote.profileId);
      if (!profile) {
        continue;
      }

      let client = this.store.getClient(remote.clientId);
      if (client && client.revokedAt !== null) {
        // Never reactivate or grant policies to a revoked local/OAuth client.
        continue;
      }

      if (remote.revokedAt !== null || (remote.expiresAt !== null && Date.parse(remote.expiresAt) <= nowMs)) {
        if (!client) {
          continue;
        }
        try {
          const revoked = this.store.revokePolicy(client.id, profile.id, remote.origin);
          if (revoked) {
            this.store.appendAudit({
              clientId: client.id,
              profileId: profile.id,
              origin: remote.origin,
              action: "cloud.policy.revoke",
              decision: "deny",
              reasonCode: "CLOUD_POLICY_REVOKED",
            });
            applied += 1;
          }
        } catch {
          // Ignore concurrent revocation races cleanly.
        }
        continue;
      }

      if (!client) {
        const parsedClientId = SafeIdentifierSchema.safeParse(remote.clientId);
        if (!parsedClientId.success) {
          continue;
        }
        try {
          client = this.store.ensureExternalClient(parsedClientId.data, parsedClientId.data);
        } catch {
          continue;
        }
        if (client.revokedAt !== null) {
          continue;
        }
      }

      const existing = this.store.getActivePolicy(client.id, profile.id, remote.origin);
      // Treat an explicit empty `{}` from migration 0018 as clearing cloud-owned overrides; preserve local rules only when omitted (`undefined`) (HC-20).
      const remoteHasActionRules = remote.actionRules !== undefined;
      const existingRulesJson = JSON.stringify(existing?.actionRules ?? {});
      const remoteRulesJson = JSON.stringify(remote.actionRules ?? {});
      const alreadyMatches =
        existing !== null &&
        existing.origin === remote.origin &&
        (existing.grantedBy ?? "operator") === (remote.grantedBy ?? "operator") &&
        existing.readAllowed === remote.readAllowed &&
        existing.interactMode === remote.interactMode &&
        (existing.expiresAt ?? null) === (remote.expiresAt ?? null) &&
        (!remoteHasActionRules || existingRulesJson === remoteRulesJson);
      if (alreadyMatches) {
        continue;
      }

      try {
        this.store.upsertPolicy({
          clientId: client.id,
          profileId: profile.id,
          origin: remote.origin,
          grantedBy: remote.grantedBy ?? "operator",
          // Preserve local per-action overrides unless the Control Portal explicitly sent capability rules.
          preserveLocalRules: !remoteHasActionRules,
          ...(remoteHasActionRules ? { actionRules: remote.actionRules } : {}),
          readAllowed: remote.readAllowed,
          interactMode: remote.interactMode,
          expiresAt: remote.expiresAt,
        });
        this.store.appendAudit({
          clientId: client.id,
          profileId: profile.id,
          origin: remote.origin,
          action: "cloud.policy.grant",
          decision: "allow",
          reasonCode: "CLOUD_POLICY_GRANTED",
        });
        applied += 1;
      } catch {
        // Skip invalid or concurrently modified rows without breaking the sync loop.
      }
    }

    return applied;
  }

  /**
   * Reconcile 5-level deny-wins policy cascade rules from the cloud control plane into local SQLite.
   */
  private reconcilePolicyCascadeRules(rules: readonly CloudCascadeRule[]): number {
    if (!this.store.listPolicyCascadeRules || !this.store.upsertPolicyCascadeRule || !this.store.revokePolicyCascadeRule) {
      return 0;
    }

    const existingActiveById = new Map(
      this.store.listPolicyCascadeRules({ activeOnly: true }).map((rule) => [rule.id, rule])
    );
    let applied = 0;

    for (const remote of rules) {
      const existing = existingActiveById.get(remote.id);
      if (remote.revokedAt !== null) {
        if (existing && this.store.revokePolicyCascadeRule(remote.id)) {
          this.store.appendAudit({
            profileId: remote.profileId ?? undefined,
            origin: remote.origin ?? undefined,
            action: "cloud.cascade_rule.revoke",
            decision: "allow",
            reasonCode: "CLOUD_CASCADE_REVOKED",
          });
          applied += 1;
        }
        continue;
      }

      const alreadyMatches =
        existing !== undefined &&
        existing.scopeLevel === remote.scopeLevel &&
        existing.nodeId === remote.nodeId &&
        existing.profileId === remote.profileId &&
        existing.origin === remote.origin &&
        existing.actionCategory === remote.actionCategory &&
        existing.tier === remote.tier &&
        existing.locked === remote.locked &&
        (existing.note ?? null) === (remote.note ?? null);
      if (alreadyMatches) {
        continue;
      }

      try {
        this.store.upsertPolicyCascadeRule({
          id: remote.id,
          scopeLevel: remote.scopeLevel,
          nodeId: remote.nodeId,
          profileId: remote.profileId,
          origin: remote.origin,
          actionCategory: remote.actionCategory,
          tier: remote.tier,
          locked: remote.locked,
          note: remote.note ?? null,
        });
        this.store.appendAudit({
          profileId: remote.profileId ?? undefined,
          origin: remote.origin ?? undefined,
          action: "cloud.cascade_rule.upsert",
          decision: "allow",
          reasonCode: "CLOUD_CASCADE_SYNCED",
        });
        applied += 1;
      } catch {
        // Ignore invalid/out-of-scope cascade rows without breaking sync cadence.
      }
    }

    return applied;
  }

  private async buildRawSnapshot(
    nodeId: string,
    grants: ReadonlyMap<string, CloudRemotePolicy>,
    nowMs = Date.now()
  ): Promise<RawControlPlaneSnapshotInput> {
    const activeIds = new Set(await this.browser.listActiveProfileIds());
    const nowIso = new Date(nowMs).toISOString();

    const profiles = this.store.listProfiles().map((profile) => {
      const recovery = this.store.recovery?.state(profile.id);
      const isRunning = activeIds.has(profile.id);
      // Do not keep broadcasting needs_reauth on every heartbeat for a stopped browser with no pending write.
      const hasLiveReauth = Boolean(recovery?.pending) || (isRunning && Boolean(recovery?.paused));
      return {
        profileId: profile.id,
        displayName: profile.name,
        healthStatus: hasLiveReauth
          ? ("needs_reauth" as const)
          : isRunning
            ? ("unknown" as const)
            : ("browser_stopped" as const),
        lastHealthCheckAt: nowIso,
        autoLaunch: profile.autoLaunch === true,
        stagingEnabled: profile.stagingEnabled === true,
        isProtected: profile.isProtected === true,
        browserRunning: isRunning,
        browserKind: isRunning ? this.browser.getAttachedBrowserKind?.(profile.id) ?? profile.browserKind : undefined,
        streamMode: this.browser.getTakeoverStreamMode?.(profile.id) ?? null,
        ...(this.store.recovery
          ? {
              runtimeState: this.store.recovery.getRuntimeState(profile.id, {
                globalPause: {
                  local: this.store.getPaused?.() ?? false,
                  remote: false,
                  pausedAt: recovery?.pausedAt ?? null,
                },
              }),
            }
          : {}),
      };
    });

    const blockedOrigins = this.getBlockedOrigins
      ? this.getBlockedOrigins()
      : (this.browser.listBlockedOrigins?.() ?? []);

    const approvals = this.store
      .listApprovals()
      .filter((approval) => isWithinCloudHistoryRetention(approval, { nowMs }));

    let detectedVaults: readonly DetectedVaultSummary[] | undefined;
    let detectedPayments: readonly DetectedPaymentSummary[] | undefined;
    try {
      detectedVaults = this.getVaultHealth?.() ?? (this.homeDir ? inspectVaultHealth(this.homeDir) : undefined);
    } catch {
      detectedVaults = undefined;
    }
    try {
      detectedPayments = this.getPaymentHealth?.() ?? (this.homeDir ? inspectPaymentHealth(this.homeDir) : undefined);
    } catch {
      detectedPayments = undefined;
    }

    return {
      nodeId,
      nodeName: this.nodeName,
      platform: this.platform,
      daemonVersion: this.daemonVersion,
      status: this.isRelayConnected?.() === false ? "offline" : "online",
      syncedAt: nowIso,
      profiles,
      policies: this.store.listPolicies({ activeOnly: false }).filter((row) => !grants.has(policyKey(row))),
      approvals,
      auditEvents: this.store.listAudit(100),
      ...(blockedOrigins.length > 0 ? { blockedOrigins } : {}),
      ...(detectedVaults !== undefined ? { detectedVaults } : {}),
      ...(detectedPayments !== undefined ? { detectedPayments } : {}),
    };
  }
}
