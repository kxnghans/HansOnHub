import { createHash } from "node:crypto";
import {
  readLocalVaultBindingsForCloudSync,
  writeSyncedAccountVaultBindings,
} from "../../browser/credential-provider";
import {
  clearSyncedAccountVaultBindings,
  computeLegacyVaultBindingId,
  computeVaultPairingIdentityHash,
  readSyncedAccountVaultCache,
  type SyncedAccountVaultBindingRecord,
} from "../../browser/vault/setup";
import type { SupabaseControlPlaneClient } from "../sync";
import { scrubSyncError } from "./types";

export interface VaultSyncState {
  lastVaultExportFingerprint: string | null;
  lastVaultExportPairingHash: string | null;
  lastVaultPairingHash: string | null;
  lastAcknowledgedVaultIds: Set<string>;
}

function computeVaultExportFingerprint(
  bindings: readonly SyncedAccountVaultBindingRecord[]
): string {
  const sorted = [...bindings].sort((a, b) => a.id.localeCompare(b.id));
  return createHash("sha256").update(JSON.stringify(sorted)).digest("hex");
}

/**
 * Sync non-secret account-level vault binding metadata across all paired nodes (`0026`/`0027`).
 * Pulls BEFORE pushing so revocations are monotonic and stale nodes never resurrect removed rows.
 */
export async function syncAccountVaultBindings(params: {
  client: SupabaseControlPlaneClient;
  homeDir: string;
  supabaseUrl: string;
  nodeId: string;
  accessToken: string;
  cycleNowMs: number;
  vaultV2Supported: boolean;
  state: VaultSyncState;
  secrets: readonly string[];
  partialErrors: string[];
}): Promise<void> {
  const {
    client,
    homeDir,
    supabaseUrl,
    nodeId,
    accessToken,
    cycleNowMs,
    vaultV2Supported,
    state,
    secrets,
    partialErrors,
  } = params;

  const pairingIdentityHash = computeVaultPairingIdentityHash({
    supabaseUrl,
    nodeId,
    accessToken,
  });
  const existingCache = readSyncedAccountVaultCache(homeDir);
  const pairingSwitched =
    existingCache.pairingIdentityHash !== null &&
    existingCache.pairingIdentityHash !== pairingIdentityHash &&
    state.lastVaultPairingHash !== pairingIdentityHash;
  if (pairingSwitched) {
    clearSyncedAccountVaultBindings(homeDir, {
      pairingIdentityHash,
      updatedAt: new Date(cycleNowMs).toISOString(),
      revokedIds: [],
    });
    state.lastVaultExportFingerprint = null;
    state.lastVaultExportPairingHash = null;
    state.lastAcknowledgedVaultIds.clear();
  }
  const samePairingCache =
    !pairingSwitched &&
    (existingCache.pairingIdentityHash === null ||
      existingCache.pairingIdentityHash === pairingIdentityHash ||
      state.lastVaultPairingHash === pairingIdentityHash);
  const priorRevokedIds = samePairingCache ? existingCache.revokedIds : [];
  const priorCachedIds = samePairingCache ? existingCache.bindings.map((b) => b.id) : [];

  const pullRes = await client.pullAccountVaultBindings(accessToken);
  if (pullRes.ok && pullRes.authoritative) {
    const activeRemoteIds = new Set(pullRes.bindings.map((b) => b.id));
    const activeRemoteById = new Map(pullRes.bindings.map((b) => [b.id, b]));
    const revokedSet = new Set<string>([...priorRevokedIds, ...pullRes.revokedIds]);
    // Only infer tombstones from unreturned rows on v2 endpoints that guarantee paginated tombstone pulls.
    if (vaultV2Supported && !pullRes.hasMore) {
      for (const prevId of [...priorCachedIds, ...state.lastAcknowledgedVaultIds]) {
        if (!activeRemoteIds.has(prevId)) {
          revokedSet.add(prevId);
        }
      }
    }

    const allLocalBindings = readLocalVaultBindingsForCloudSync(homeDir);
    const localBindings: SyncedAccountVaultBindingRecord[] = [];
    const supersededLegacyIds = new Set<string>();
    for (const binding of allLocalBindings) {
      const legacyId = computeLegacyVaultBindingId(binding);
      const revokedByLegacy =
        legacyId !== null &&
        revokedSet.has(legacyId) &&
        !activeRemoteIds.has(binding.id) &&
        !priorCachedIds.includes(binding.id) &&
        !state.lastAcknowledgedVaultIds.has(binding.id);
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
    writeSyncedAccountVaultBindings(homeDir, pullRes.bindings, {
      pairingIdentityHash,
      updatedAt: new Date(cycleNowMs).toISOString(),
      revokedIds: nextRevokedIds,
      authoritative: vaultV2Supported,
    });
    state.lastVaultPairingHash = pairingIdentityHash;

    let scopedBindingsReady = false;
    if (localBindings.length > 0) {
      const fingerprint = computeVaultExportFingerprint(localBindings);
      const alreadySynced =
        state.lastVaultExportPairingHash === pairingIdentityHash &&
        state.lastVaultExportFingerprint === fingerprint;
      if (alreadySynced) {
        scopedBindingsReady = true;
      } else {
        const pushVaultRes = await client.pushAccountVaultBindings(accessToken, localBindings);
        if (pushVaultRes.ok) {
          scopedBindingsReady = true;
          state.lastVaultExportFingerprint = fingerprint;
          state.lastVaultExportPairingHash = pairingIdentityHash;
          for (const binding of localBindings) {
            state.lastAcknowledgedVaultIds.add(binding.id);
          }
        } else if (!pushVaultRes.unsupported) {
          partialErrors.push(scrubSyncError(pushVaultRes.error, secrets));
        }
      }
    } else {
      scopedBindingsReady = true;
      state.lastVaultExportFingerprint = computeVaultExportFingerprint([]);
      state.lastVaultExportPairingHash = pairingIdentityHash;
    }

    if (vaultV2Supported && scopedBindingsReady && supersededLegacyIds.size > 0) {
      const revokeRes = await client.revokeAccountVaultBindings(accessToken, [
        ...supersededLegacyIds,
      ]);
      if (revokeRes.ok) {
        for (const id of supersededLegacyIds) {
          revokedSet.add(id);
        }
        writeSyncedAccountVaultBindings(
          homeDir,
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
