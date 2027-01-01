import type { CloudRemotePolicy } from "../../contracts/cloud";
import type { IBrowserRuntime, IStateStore } from "../../contracts/interfaces";
import { HansonError } from "../../contracts/schemas";
import type {
  BlockedOriginSummary,
  DetectedPaymentSummary,
  DetectedVaultSummary,
} from "../../contracts/types";
import type { SupabaseControlPlaneClient } from "../sync";
import { buildRawSnapshot, computeMetadataHash } from "./snapshot-builder";
import {
  HEARTBEAT_REFRESH_INTERVAL_MS,
  METADATA_REFRESH_INTERVAL_MS,
  scrubSyncError,
} from "./types";

export interface PushPhaseState {
  lastPushedMetadataHash: string | null;
  lastMetadataPushAt: number;
  lastHeartbeatAt: number;
  lastSyncedAt: string | null;
  profileSnapshotSeq: number;
  pendingProfilePrune: boolean;
  lastPruneError: string | null;
}

export interface PushPhaseResult {
  synced: boolean;
  skipped: boolean;
  syncedAt: string | null;
  proposalAuthError: boolean;
}

/**
 * Execute the outbound sync phase: build the control-plane snapshot, decide whether a
 * background cycle can downgrade to a lightweight heartbeat, or push proposals, paginated
 * metadata, profile prune state, and sanitized local clients.
 */
export async function executePushPhase(params: {
  client: SupabaseControlPlaneClient;
  store: IStateStore;
  browser: IBrowserRuntime;
  nodeId: string;
  accessToken: string;
  nodeName: string;
  platform: string;
  daemonVersion: string;
  homeDir?: string;
  isRelayConnected?: () => boolean;
  getBlockedOrigins?: () => BlockedOriginSummary[];
  getVaultHealth?: () => readonly DetectedVaultSummary[];
  getPaymentHealth?: () => readonly DetectedPaymentSummary[];
  grants: ReadonlyMap<string, CloudRemotePolicy>;
  cycleNowMs: number;
  background: boolean;
  anyPullFailed: boolean;
  applied: number;
  appliedPolicies: number;
  secrets: readonly string[];
  partialErrors: string[];
  state: PushPhaseState;
}): Promise<PushPhaseResult> {
  const {
    client,
    store,
    browser,
    nodeId,
    accessToken,
    nodeName,
    platform,
    daemonVersion,
    homeDir,
    isRelayConnected,
    getBlockedOrigins,
    getVaultHealth,
    getPaymentHealth,
    grants,
    cycleNowMs,
    background,
    anyPullFailed,
    applied,
    appliedPolicies,
    secrets,
    partialErrors,
    state,
  } = params;

  // A failed proposal upload must not starve the other queue, presence or metadata.
  let proposalAuthError = false;
  let proposalPushFailed = false;
  const recordFailure = (error: unknown) => {
    proposalPushFailed = true;
    if (error instanceof HansonError && error.code === "UNAUTHORIZED") {
      proposalAuthError = true;
      store.setAgentControls?.(false, null);
    }
    partialErrors.push(scrubSyncError(error, secrets));
  };

  const policyProposals = store.listPolicyChangeRequests?.({ forUpload: true }) ?? [];
  const settingProposals = store.listSettingChangeRequests?.({ forUpload: true }) ?? [];
  const snapshot = await buildRawSnapshot(
    {
      store,
      browser,
      nodeName,
      platform,
      daemonVersion,
      homeDir,
      isRelayConnected,
      getBlockedOrigins,
      getVaultHealth,
      getPaymentHealth,
    },
    nodeId,
    grants,
    cycleNowMs
  );
  const localClients = store.listClients();

  const metadataHash = computeMetadataHash(
    snapshot,
    localClients,
    policyProposals,
    settingProposals
  );

  const canSkipMetadataPush =
    background &&
    !state.pendingProfilePrune &&
    !anyPullFailed &&
    applied === 0 &&
    appliedPolicies === 0 &&
    state.lastPushedMetadataHash === metadataHash &&
    cycleNowMs - state.lastMetadataPushAt < METADATA_REFRESH_INTERVAL_MS;

  if (canSkipMetadataPush) {
    // Keep Portal node presence fresh (<45s) with a lightweight PATCH/nodes heartbeat
    // even while skipping full metadata table uploads for up to 60s.
    if (cycleNowMs - state.lastHeartbeatAt >= HEARTBEAT_REFRESH_INTERVAL_MS) {
      const heartbeatRes = await client.pushNodeHeartbeat(accessToken, {
        nodeId: snapshot.nodeId,
        nodeName: snapshot.nodeName,
        platform: snapshot.platform,
        daemonVersion: snapshot.daemonVersion,
        status: snapshot.status === "offline" ? "offline" : "online",
        syncedAt: snapshot.syncedAt,
        ...(snapshot.detectedVaults !== undefined
          ? { detectedVaults: snapshot.detectedVaults }
          : {}),
        ...(snapshot.detectedPayments !== undefined
          ? { detectedPayments: snapshot.detectedPayments }
          : {}),
      });
      if (heartbeatRes.synced) {
        state.lastHeartbeatAt = cycleNowMs;
      }
      return {
        synced: heartbeatRes.synced,
        skipped: true,
        syncedAt: heartbeatRes.syncedAt ?? state.lastSyncedAt,
        proposalAuthError: false,
      };
    }
    return {
      synced: true,
      skipped: true,
      syncedAt: state.lastSyncedAt,
      proposalAuthError: false,
    };
  }

  try {
    await client.pushPolicyChangeRequests(
      accessToken,
      policyProposals,
      nodeId,
      cycleNowMs,
      (id, reason) => store.quarantineProposal?.("policy", id, reason)
    );
  } catch (err) {
    recordFailure(err);
  }
  try {
    await client.pushSettingChangeRequests(
      accessToken,
      settingProposals,
      nodeId,
      cycleNowMs,
      (id, reason) => store.quarantineProposal?.("setting", id, reason)
    );
  } catch (err) {
    recordFailure(err);
  }

  state.profileSnapshotSeq += 1;
  const pushResult = await client.pushPaginatedMetadataSnapshots(accessToken, snapshot, {
    snapshotSeq: state.profileSnapshotSeq,
  });
  if (pushResult.synced && !pushResult.skipped) {
    state.lastHeartbeatAt = cycleNowMs;
  }
  if (pushResult.pruneOk === false) {
    if (
      typeof pushResult.pruneStaleSeq === "number" &&
      Number.isSafeInteger(pushResult.pruneStaleSeq) &&
      pushResult.pruneStaleSeq >= 0
    ) {
      state.profileSnapshotSeq = Math.max(state.profileSnapshotSeq, pushResult.pruneStaleSeq) + 1;
    }
    state.pendingProfilePrune = true;
    state.lastPruneError = scrubSyncError(pushResult.pruneError ?? "Profile prune failed", secrets);
    partialErrors.push(state.lastPruneError);
    store.appendAudit({
      action: "cloud.profile_prune",
      decision: "error",
      reasonCode: "PRUNE_FAILED",
    });
  } else if (pushResult.pruneOk === true) {
    state.pendingProfilePrune = false;
    state.lastPruneError = null;
  }

  // Push sanitized local client metadata after heartbeat + cloud client reconciliation succeed
  // so locally revoked clients propagate and cloud-revoked clients are never un-revoked.
  if (localClients.length > 0) {
    await client.pushClients(accessToken, localClients, nodeId);
  }

  if (pushResult.synced && !state.pendingProfilePrune && !proposalPushFailed && !anyPullFailed) {
    state.lastPushedMetadataHash = metadataHash;
    state.lastMetadataPushAt = cycleNowMs;
  }

  return {
    synced: pushResult.synced,
    skipped: pushResult.skipped,
    syncedAt: pushResult.syncedAt,
    proposalAuthError,
  };
}
