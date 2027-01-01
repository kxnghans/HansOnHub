import type {
  CloudApprovalDecision,
  CloudCascadeRule,
  CloudConfig,
  CloudRemoteClient,
  CloudRemotePolicy,
  CloudRemoteProfileControl,
  CloudPolicyProposalDecision,
  CloudSettingProposalDecision,
  CloudSyncStatus,
} from "../contracts/cloud";
import type {
  PolicyChangeRequestRecord,
  SettingChangeRequestRecord,
} from "../contracts/policy-cascade";
import type { RawCloudClientInput, RawControlPlaneSnapshotInput } from "./sanitizer";
import {
  acknowledgeControls,
  pullAccountSyncState,
  pullCloudClients,
  pushClients,
  rotatePairingSecret,
} from "./sync/account";
import {
  pullPolicyProposalDecisions,
  pullSettingProposalDecisions,
  pushPolicyChangeRequests,
  pushSettingChangeRequests,
} from "./sync/proposals";
import {
  pullApprovalDecisions,
  pullPolicyCascadeRules,
  pullRemotePolicies,
  pullRemoteProfileControls,
} from "./sync/pulls";
import {
  pushMetadataSnapshot,
  pushNodeHeartbeat,
  pushPaginatedMetadataSnapshots,
} from "./sync/snapshots";
import { CloudHttpTransport } from "./sync/transport";
import type {
  AccountSyncStateResult,
  AccountVaultBindingPayload,
  PullAccountVaultBindingsResult,
  PushAccountVaultBindingsResult,
  PushSnapshotResult,
  RawHeartbeatInput,
  RevokeAccountVaultBindingsResult,
  SupabaseControlPlaneClientOptions,
} from "./sync/types";
import {
  pullAccountVaultBindings,
  pushAccountVaultBindings,
  revokeAccountVaultBindings,
} from "./sync/vault-bindings";

export type {
  AccountVaultBindingPayload,
  PullAccountVaultBindingsResult,
  PushAccountVaultBindingsResult,
  PushSnapshotResult,
  RevokeAccountVaultBindingsResult,
  SupabaseControlPlaneClientOptions,
} from "./sync/types";

/**
 * Lean native-fetch adapter for the opt-in Phase 2 Supabase control plane.
 * Makes ZERO network calls when `config` is `null` (Guest Mode default) and
 * enforces end-to-end timeouts, `redirect: "error"`, publishable-only keys,
 * and outbound boundary sanitization.
 */
export class SupabaseControlPlaneClient {
  private readonly transport: CloudHttpTransport;

  constructor(config: CloudConfig | null, options: SupabaseControlPlaneClientOptions = {}) {
    this.transport = new CloudHttpTransport(config, options);
  }

  /**
   * Check reachability and publishable/anon key acceptance via Supabase's `/auth/v1/health` endpoint.
   * Returns Guest Mode status immediately with ZERO network calls when unconfigured.
   */
  healthCheck(): Promise<CloudSyncStatus> {
    return this.transport.healthCheck();
  }

  /**
   * Push ONLY the lightweight node heartbeat row (`PATCH/nodes`) updating `last_seen_at`,
   * `daemon_version`, `platform`, `name`, and `status` without re-uploading profiles/policies/etc.
   */
  pushNodeHeartbeat(
    accessToken: string,
    rawInput: RawHeartbeatInput
  ): Promise<{ synced: boolean; skipped: boolean; syncedAt: string | null }> {
    return pushNodeHeartbeat(this.transport, accessToken, rawInput);
  }

  /**
   * Sanitize and push node metadata, profile health, policies, approvals, and minimal
   * audit rows to Supabase PostgREST. No-ops with zero network calls in Guest Mode.
   */
  pushMetadataSnapshot(
    accessToken: string,
    rawSnapshot: RawControlPlaneSnapshotInput
  ): Promise<PushSnapshotResult> {
    return pushMetadataSnapshot(this.transport, accessToken, rawSnapshot);
  }

  /**
   * Push full control-plane metadata across bounded paginated snapshots (`HH-31`)
   * so nodes with >100 profiles, >500 policies, or >200 approvals never silently drop late rows.
   */
  pushPaginatedMetadataSnapshots(
    accessToken: string,
    rawSnapshot: RawControlPlaneSnapshotInput,
    options?: { snapshotSeq?: number }
  ): Promise<PushSnapshotResult> {
    return pushPaginatedMetadataSnapshots(this.transport, accessToken, rawSnapshot, options);
  }

  /**
   * Pull unexpired, timestamped (`approved` or `denied`) write approvals for the configured node.
   * Returns an empty list with ZERO network calls in Guest Mode.
   */
  pullApprovalDecisions(
    accessToken: string,
    nodeId?: string
  ): Promise<CloudApprovalDecision[]> {
    return pullApprovalDecisions(this.transport, accessToken, nodeId);
  }

  /**
   * Pull non-secret account-level vault binding metadata (`0026`/`0027`) with pagination and
   * revocation tombstones. Never collapses HTTP, transport, or capability errors into `[]`.
   */
  pullAccountVaultBindings(
    accessToken: string,
    options: { pageSize?: number } = {}
  ): Promise<PullAccountVaultBindingsResult> {
    return pullAccountVaultBindings(this.transport, accessToken, options);
  }

  /**
   * Publish non-secret local vault binding metadata to the operator's HansOnHub account (`0026`/`0027`).
   * Chunks rows into pages of <=200 and validates HTTP status and `{ upserted, received? }` ack per page.
   */
  pushAccountVaultBindings(
    accessToken: string,
    bindings: ReadonlyArray<AccountVaultBindingPayload>
  ): Promise<PushAccountVaultBindingsResult> {
    return pushAccountVaultBindings(this.transport, accessToken, bindings);
  }

  /**
   * Explicitly revoke superseded or removed account vault binding IDs (`0027`)
   * using `POST/account_vault_bindings_revoke`. Requires a JSON `{ revoked }` ack.
   */
  revokeAccountVaultBindings(
    accessToken: string,
    ids: ReadonlyArray<string>
  ): Promise<RevokeAccountVaultBindingsResult> {
    return revokeAccountVaultBindings(this.transport, accessToken, ids);
  }

  /**
   * Pull cloud-managed origin policies (`source = 'cloud'`) for the configured node so grants
   * and revocations made in Beta Console reconcile down into local SQLite.
   * Returns an empty list with ZERO network calls in Guest Mode.
   */
  pullRemotePolicies(accessToken: string, nodeId?: string): Promise<CloudRemotePolicy[]> {
    return pullRemotePolicies(this.transport, accessToken, nodeId);
  }

  /**
   * Pull cloud-updated browser profile controls (`settings_source = 'cloud'`) for the configured node
   * so `auto_launch` and `staging_enabled` toggles from Control Portal reconcile locally.
   */
  pullRemoteProfileControls(
    accessToken: string,
    nodeId?: string
  ): Promise<CloudRemoteProfileControl[]> {
    return pullRemoteProfileControls(this.transport, accessToken, nodeId);
  }

  /**
   * Pull the operator's global `nodes_paused` kill switch, pairing expiry, and node `keep_awake`
   * state from `operator_accounts` / `sync_paired_node`.
   * Returns nulls with ZERO network calls in Guest Mode, or when the remote schema predates `0004`.
   */
  pullAccountSyncState(accessToken: string): Promise<AccountSyncStateResult> {
    return pullAccountSyncState(this.transport, accessToken);
  }

  acknowledgeControls(accessToken: string, revision: number): Promise<void> {
    return acknowledgeControls(this.transport, accessToken, revision);
  }

  /**
   * Request sliding-window rotation for a paired node secret when `< 7 days` remain (migration `0011`).
   * No-op for legacy operator JWTs or Guest Mode.
   */
  rotatePairingSecret(
    pairingSecret: string
  ): Promise<{ rotated: boolean; relaySecret?: string; expiresAt?: string } | null> {
    return rotatePairingSecret(this.transport, pairingSecret);
  }

  /**
   * Push pending or within-retention expired local policy change proposals to `policy_change_requests`
   * so operators can review and approve/deny them in the Control Portal.
   */
  pushPolicyChangeRequests(
    accessToken: string,
    proposals: readonly PolicyChangeRequestRecord[],
    nodeId?: string,
    nowMs?: number,
    reject?: (id: string, reason: string) => void
  ): Promise<number> {
    return pushPolicyChangeRequests(this.transport, accessToken, proposals, nodeId, nowMs, reject);
  }

  /**
   * Pull decided (`approved` / `denied`) policy change proposals from `policy_change_requests`.
   * Returns `[]` cleanly when the remote schema predates migration `0013` or a mock returns 201.
   */
  pullPolicyProposalDecisions(
    accessToken: string,
    nodeId?: string
  ): Promise<CloudPolicyProposalDecision[]> {
    return pullPolicyProposalDecisions(this.transport, accessToken, nodeId);
  }

  /**
   * Push pending or within-retention expired local setting change proposals to `setting_change_requests`
   * so operators can review and approve/deny them in the Control Portal.
   */
  pushSettingChangeRequests(
    accessToken: string,
    proposals: readonly SettingChangeRequestRecord[],
    nodeId?: string,
    nowMs?: number,
    reject?: (id: string, reason: string) => void
  ): Promise<number> {
    return pushSettingChangeRequests(this.transport, accessToken, proposals, nodeId, nowMs, reject);
  }

  /**
   * Pull decided (`approved` / `denied`) setting change proposals from `setting_change_requests`.
   * Returns `[]` cleanly when the remote schema predates migration `0015` or a mock returns 201.
   */
  pullSettingProposalDecisions(
    accessToken: string,
    nodeId?: string
  ): Promise<CloudSettingProposalDecision[]> {
    return pullSettingProposalDecisions(this.transport, accessToken, nodeId);
  }

  /**
   * Pull 5-level deny-wins `policy_cascade_rules` for this operator and node.
   * Returns `[]` cleanly when the remote schema predates migration `0013` or a mock returns 201.
   */
  pullPolicyCascadeRules(accessToken: string, nodeId?: string): Promise<CloudCascadeRule[]> {
    return pullPolicyCascadeRules(this.transport, accessToken, nodeId);
  }

  /**
   * Push strictly sanitized local client metadata (`node_id`, `client_id`, `name`, `scope_mode`, `revoked_at`)
   * via `POST/node_clients` (`HC-15`). Never sends `token_hash` or bearer credentials.
   */
  pushClients(
    accessToken: string,
    clients: readonly RawCloudClientInput[],
    nodeId?: string
  ): Promise<number> {
    return pushClients(this.transport, accessToken, clients, nodeId);
  }

  /**
   * Pull cloud-owned `node_clients` rows (`source = 'cloud'`) for the configured node so hosted
   * scope edits and client revocations reconcile down into local SQLite (`HC-15`).
   */
  pullCloudClients(accessToken: string, nodeId?: string): Promise<CloudRemoteClient[]> {
    return pullCloudClients(this.transport, accessToken, nodeId);
  }
}
