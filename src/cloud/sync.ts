import { controlsSchema, type Controls } from "../contracts/controls";
import { z } from "zod";
import {
  CLOUD_TARGET_SUMMARY_MAX_CHARS,
  ApprovalActionTypeSchema,
  CloudApprovalDecisionSchema,
  CloudCascadeRuleSchema,
  CloudPolicyProposalDecisionSchema,
  CloudRemoteClientSchema,
  CloudRemotePolicySchema,
  CloudRemoteProfileControlSchema,
  CloudSettingProposalDecisionSchema,
  SNAPSHOT_LIMITS,
  validateSupabaseAnonKey,
  type CloudApprovalDecision,
  type CloudCascadeRule,
  type CloudConfig,
  type CloudMetadataSnapshot,
  type CloudPolicyProposalDecision,
  type CloudRemoteClient,
  type CloudRemotePolicy,
  type CloudRemoteProfileControl,
  type CloudSettingProposalDecision,
  type CloudSyncStatus,
} from "../contracts/cloud";
import {
  SETTING_CHANGE_TARGETS,
  type PolicyChangeRequestRecord,
  type SettingChangeRequestRecord,
} from "../contracts/policy-cascade";
import { parsePolicyOrigin } from "../contracts/origin-scope";
import {
  ActionRuleMapSchema,
  ActionCategorySchema,
  ApprovalDecisionSchema,
  CanonicalPermissionTierSchema,
  ProposableActionCategorySchema,
  ClientScopeModeSchema,
  HansonError,
  InteractModeSchema,
  SafeIdentifierSchema,
  parseCanonicalOrigin,
} from "../contracts/schemas";
import { redactSensitiveValue } from "../core/redaction";
import { buildCloudStatus, isPairingToken } from "./config";
import {
  buildCloudApprovalSummary,
  buildPaginatedCloudSnapshots,
  buildSanitizedNodeClients,
  buildSanitizedPolicyChangeRequests,
  buildSanitizedSettingChangeRequests,
  chunkSnapshotItems,
  sanitizeBoundedText,
  sanitizeControlPlaneSnapshot,
  type RawCloudClientInput,
  type RawControlPlaneSnapshotInput,
} from "./sanitizer";

const DEFAULT_CLOUD_TIMEOUT_MS = 5_000;

export interface SupabaseControlPlaneClientOptions {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export interface PushSnapshotResult {
  synced: boolean;
  skipped: boolean;
  mode: "guest" | "connected";
  syncedAt: string | null;
  counts: {
    profiles: number;
    policies: number;
    approvals: number;
    auditEvents: number;
    blockedOrigins?: number;
  };
  pruneOk?: boolean;
  pruneError?: string | null;
  pruneStaleSeq?: number;
}

export interface AccountVaultBindingPayload {
  id: string;
  profile_scope: string;
  origin: string;
  kind: "login" | "secret";
  flow: "heuristic" | "google";
  provider_hint?: string | null;
  username?: string | null;
  label?: string | null;
  secret_key: string;
  totp_key?: string | null;
  project_id?: string | null;
  environment?: string | null;
  folder?: string | null;
  requires_confirmation?: boolean;
  revoked_at?: string | null;
}

export type PullAccountVaultBindingsResult =
  | {
      ok: true;
      authoritative: true;
      bindings: AccountVaultBindingPayload[];
      revokedIds: string[];
      hasMore: boolean;
    }
  | {
      ok: false;
      error: string;
      unsupported?: boolean;
    };

export type PushAccountVaultBindingsResult =
  | {
      ok: true;
      received: number;
      upserted: number;
      pages: number;
    }
  | {
      ok: false;
      error: string;
      unsupported?: boolean;
      status?: number;
    };

export type RevokeAccountVaultBindingsResult =
  | {
      ok: true;
      revoked: number;
    }
  | {
      ok: false;
      error: string;
      unsupported?: boolean;
      status?: number;
    };

const VAULT_BINDINGS_PAGE_SIZE = 200;
const MAX_VAULT_PULL_PAGES = 50;

/** Minimal returned row shape verifying a heartbeat PATCH matched an active node. */
const PostgrestNodeHeartbeatRowListSchema = z.array(
  z.object({
    id: z.string(),
    status: z.enum(["online", "offline"]),
  })
);

/** Raw PostgREST row shape returned by `approval_requests` queries (no local `target_hash`). */
const PostgrestApprovalRowSchema = z.object({
  id: z.string(),
  node_id: z.string(),
  client_id: z.string(),
  profile_id: z.string(),
  origin: z.string(),
  // Validate the enum per row so a future action cannot invalidate other decisions.
  action_type: z.string(),
  target_summary: z.string(),
  status: ApprovalDecisionSchema,
  decided_at: z.string(),
  expires_at: z.string(),
});

const LEGACY_CLOUD_ACTION_TYPES = new Set(["click", "fill", "type", "press", "select"]);

function toLegacyCloudActionType(actionType: string): "click" | "fill" | "type" | "press" | "select" {
  return LEGACY_CLOUD_ACTION_TYPES.has(actionType)
    ? (actionType as "click" | "fill" | "type" | "press" | "select")
    : "click";
}

const PostgrestApprovalRowListSchema = z.array(PostgrestApprovalRowSchema);

/** Raw PostgREST row shape returned by remote `node_policies` queries (`source = 'cloud'`). */
const PostgrestRemotePolicyRowSchema = z.object({
  id: z.string(),
  node_id: z.string(),
  client_id: z.string(),
  profile_id: z.string(),
  origin: z.string(),
  read_allowed: z.boolean(),
  interact_mode: InteractModeSchema,
  granted_by: z.enum(["operator", "agent"]).optional(),
  action_rules: ActionRuleMapSchema.nullable().optional(),
  expires_at: z.string().nullable().optional(),
  revoked_at: z.string().nullable().optional(),
  source: z.literal("cloud"),
  updated_at: z.string().nullable().optional(),
});

const PostgrestRemotePolicyRowListSchema = z.array(PostgrestRemotePolicyRowSchema);

/** Raw PostgREST row shape returned by cloud-updated `node_profiles` queries (`settings_source = 'cloud'`). */
const PostgrestRemoteProfileControlRowSchema = z.object({
  node_id: z.string(),
  profile_id: z.string(),
  display_name: z.string().nullable().optional(),
  auto_launch: z.boolean(),
  staging_enabled: z.boolean(),
  settings_source: z.literal("cloud"),
  updated_at: z.string().nullable().optional(),
});

const PostgrestRemoteProfileControlRowListSchema = z.array(PostgrestRemoteProfileControlRowSchema);

/** Raw PostgREST row shape returned by cloud-owned `node_clients` queries (`source = 'cloud'`). */
const PostgrestRemoteClientRowSchema = z.object({
  node_id: z.string(),
  client_id: z.string(),
  name: z.string().nullable().optional(),
  scope_mode: ClientScopeModeSchema,
  source: z.literal("cloud"),
  revoked_at: z.string().nullable().optional(),
  updated_at: z.string().nullable().optional(),
});

const PostgrestRemoteClientRowListSchema = z.array(PostgrestRemoteClientRowSchema);

const RejectedProposalsSchema = z.object({
  rejected_policy_proposal_ids: z.array(z.string()).max(200).optional(),
  rejected_policy_proposals: z.array(z.object({
    id: z.string().nullable(), reason: z.string(),
  })).max(200).optional(),
});

const PostgrestAccountPauseRowListSchema = z.array(
  z.object({
    nodes_paused: z.boolean(),
  })
);

/** Raw PostgREST row shape returned by `policy_change_requests` queries. */
const PostgrestPolicyProposalRowSchema = z.object({
  id: z.string(),
  node_id: z.string(),
  client_id: z.string(),
  profile_id: z.string(),
  origin: z.string(),
  action_category: ProposableActionCategorySchema.nullable().optional(),
  requested_tier: CanonicalPermissionTierSchema,
  decided_tier: CanonicalPermissionTierSchema.nullable().optional(),
  reason: z.string(),
  status: ApprovalDecisionSchema,
  decided_at: z.string(),
  expires_at: z.string(),
});

const PostgrestPolicyProposalRowListSchema = z.array(PostgrestPolicyProposalRowSchema);

/** Raw PostgREST row shape returned by `setting_change_requests` queries. */
const PostgrestSettingProposalRowSchema = z.object({
  id: z.string(),
  node_id: z.string(),
  client_id: z.string(),
  setting: z.enum(SETTING_CHANGE_TARGETS),
  profile_id: z.string().nullable().optional(),
  requested_value: z.boolean(),
  reason: z.string(),
  status: ApprovalDecisionSchema,
  decided_at: z.string(),
  expires_at: z.string(),
});

const PostgrestSettingProposalRowListSchema = z.array(PostgrestSettingProposalRowSchema);

/** Raw PostgREST row shape returned by `policy_cascade_rules` queries. */
const PostgrestCascadeRuleRowSchema = z.object({
  id: z.string(),
  scope_level: z.enum(["global_org", "node", "profile", "origin", "action"]),
  node_id: z.string().nullable(),
  profile_id: z.string().nullable(),
  origin: z.string().nullable(),
  action_category: ActionCategorySchema.nullable(),
  tier: CanonicalPermissionTierSchema,
  locked: z.boolean(),
  note: z.string().nullable().optional(),
  updated_at: z.string(),
  revoked_at: z.string().nullable(),
});

const PostgrestCascadeRuleRowListSchema = z.array(PostgrestCascadeRuleRowSchema);

/**
 * Redact any network error message before surfacing it to callers or logs so
 * Supabase anon keys, bearer JWTs, or response secrets never leak.
 */
function formatRedactedError(err: unknown, secretsToScrub: readonly string[]): string {
  const rawMessage = err instanceof Error ? err.message : String(err);
  let scrubbed = rawMessage;
  for (const secret of secretsToScrub) {
    if (secret.length > 0) {
      scrubbed = scrubbed.split(secret).join("[REDACTED]");
    }
  }
  return redactSensitiveValue(scrubbed).slice(0, 240);
}

/**
 * Lean native-fetch adapter for the opt-in Phase 2 Supabase control plane.
 * Makes ZERO network calls when `config` is `null` (Guest Mode default) and
 * enforces end-to-end timeouts, `redirect: "error"`, publishable-only keys,
 * and outbound boundary sanitization.
 */
export class SupabaseControlPlaneClient {
  private readonly config: CloudConfig | null;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  // Negotiate with the paired endpoint before sending metadata that older schemas reject.
  private supportsPortalMetadata = false;
  private supportsProfileSyncPrune = false;
  private supportsAccountVaultBindings = false;
  private supportsAccountVaultBindingsV2 = false;
  private supportsNotificationsV2 = false;
  private supportsProfileRuntimeState = false;
  private supportsRuntimeStreamMetadata = false;

  constructor(config: CloudConfig | null, options: SupabaseControlPlaneClientOptions = {}) {
    if (config !== null) {
      const keyError = validateSupabaseAnonKey(config.supabaseAnonKey);
      if (keyError !== null) {
        throw new HansonError("VALIDATION_ERROR", keyError);
      }
    }
    this.config = config;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_CLOUD_TIMEOUT_MS;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /** Require a unique pairing-issued node ID before pushing snapshots or pulling approvals. */
  private requireConfiguredNodeId(): string {
    if (this.config === null) {
      throw new HansonError("VALIDATION_ERROR", "Cloud control plane is not configured (Guest Mode)");
    }
    if (this.config.nodeId === null) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "HANSONHUB_CLOUD_NODE_ID must be set to a unique pairing-issued node ID before syncing"
      );
    }
    return this.config.nodeId;
  }

  /**
   * Execute a single bounded-timeout HTTP request with redirect following disabled.
   * Keeps the abort deadline active through body consumption (or cancellation) so
   * stalled response streams cannot hang callers indefinitely.
   */
  private async request(
    pathAndQuery: string,
    init: {
      method: "GET" | "POST" | "PATCH";
      accessToken?: string;
      body?: unknown;
      prefer?: string;
      expectJson?: boolean;
    }
  ): Promise<{ response: Response; json?: unknown }> {
    if (this.config === null) {
      throw new HansonError("VALIDATION_ERROR", "Cloud control plane is not configured (Guest Mode)");
    }

    const headers: Record<string, string> = {
      apikey: this.config.supabaseAnonKey,
      Accept: "application/json",
    };

    // Both transports use the same sanitized rows and response validators. The node
    // RPC accepts fixed operations, never a URL, filter, or operator bearer token.
    const paired = init.accessToken && isPairingToken(init.accessToken);
    let body = init.body;
    if (paired) {
      const table = pathAndQuery.split("?")[0]?.split("/").at(-1);
      body = {
        p_node_id: this.requireConfiguredNodeId(),
        p_token: init.accessToken,
        p_operation: `${init.method}/${table}`,
        p_data: init.body ?? null,
      };
      pathAndQuery = "/rest/v1/rpc/sync_paired_node";
    } else if (init.accessToken) {
      headers.Authorization = `Bearer ${init.accessToken}`;
    }
    if (!paired && init.prefer) {
      headers.Prefer = init.prefer;
    }

    let serializedBody: string | undefined;
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(body);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const secrets = init.accessToken
      ? [this.config.supabaseAnonKey, init.accessToken]
      : [this.config.supabaseAnonKey];

    try {
      const response = await this.fetchImpl(`${this.config.supabaseUrl}${pathAndQuery}`, {
        method: paired ? "POST" : init.method,
        headers,
        body: serializedBody,
        redirect: "error",
        signal: controller.signal,
      });

      // Guard against custom fetch mocks returning manual 3xx responses.
      if (response.status >= 300 && response.status < 400) {
        await response.body?.cancel().catch(() => undefined);
        throw new HansonError("FORBIDDEN", "Unexpected HTTP redirect from cloud endpoint");
      }

      if (init.expectJson && response.ok) {
        // Treat empty 201/204 responses without JSON bodies safely when callers inspect status.
        const contentLength = response.headers.get("content-length");
        const contentType = response.headers.get("content-type") ?? "";
        if (
          response.status === 204 ||
          (response.status === 201 && (contentLength === "0" || !contentType.includes("json")))
        ) {
          await response.body?.cancel().catch(() => undefined);
          return { response, json: undefined };
        }
        let parsedJson: unknown;
        try {
          parsedJson = await this.readJsonWithinDeadline(response, controller.signal);
        } catch (parseErr) {
          if (controller.signal.aborted) {
            throw new HansonError(
              "INTERNAL_ERROR",
              `Cloud request timed out after ${this.timeoutMs}ms`
            );
          }
          if (parseErr instanceof HansonError) {
            throw parseErr;
          }
          throw new HansonError("INTERNAL_ERROR", "Invalid JSON returned from cloud endpoint");
        }
        return { response, json: parsedJson };
      }

      await response.body?.cancel().catch(() => undefined);
      return { response };
    } catch (err) {
      if (err instanceof HansonError) {
        throw err;
      }
      const isTimeout =
        controller.signal.aborted || (err instanceof Error && err.name === "AbortError");
      const safeDetail = isTimeout
        ? `Cloud request timed out after ${this.timeoutMs}ms`
        : formatRedactedError(err, secrets);
      throw new HansonError("INTERNAL_ERROR", safeDetail);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Consume a JSON response body while racing against `signal` abort so stalled
   * bodies still respect `timeoutMs` even when a fetch runtime ignores abort after headers.
   */
  private async readJsonWithinDeadline(response: Response, signal: AbortSignal): Promise<unknown> {
    if (signal.aborted) {
      await response.body?.cancel().catch(() => undefined);
      throw new HansonError("INTERNAL_ERROR", `Cloud request timed out after ${this.timeoutMs}ms`);
    }

    let onAbort: (() => void) | null = null;
    const abortPromise = new Promise<never>((_resolve, reject) => {
      onAbort = () => {
        void response.body?.cancel().catch(() => undefined);
        reject(new HansonError("INTERNAL_ERROR", `Cloud request timed out after ${this.timeoutMs}ms`));
      };
      signal.addEventListener("abort", onAbort, { once: true });
    });

    try {
      return await Promise.race([response.json(), abortPromise]);
    } finally {
      if (onAbort) {
        signal.removeEventListener("abort", onAbort);
      }
    }
  }

  /**
   * Check reachability and publishable/anon key acceptance via Supabase's `/auth/v1/health` endpoint.
   * Returns Guest Mode status immediately with ZERO network calls when unconfigured.
   */
  async healthCheck(): Promise<CloudSyncStatus> {
    if (this.config === null) {
      return buildCloudStatus(null);
    }

    const startedAt = Date.now();
    try {
      const { response } = await this.request("/auth/v1/health", { method: "GET" });
      const latencyMs = Math.max(0, Date.now() - startedAt);
      if (response.ok) {
        return buildCloudStatus(this.config, {
          reachable: true,
          latencyMs,
          lastError: null,
        });
      }
      return buildCloudStatus(this.config, {
        reachable: false,
        latencyMs,
        lastError: `Supabase endpoint returned HTTP ${response.status}`,
      });
    } catch (err) {
      const latencyMs = Math.max(0, Date.now() - startedAt);
      const safeError = formatRedactedError(err, [this.config.supabaseAnonKey]);
      return buildCloudStatus(this.config, {
        reachable: false,
        latencyMs,
        lastError: safeError,
      });
    }
  }

  /**
   * Build the strictly allowlisted non-secret `vault_health` payload for `PATCH/nodes`
   * when migration `0028` (`notifications_v2`) is advertised by the endpoint.
   */
  private buildVaultHealthPayload(
    snapshot: Pick<CloudMetadataSnapshot, "detectedVaults" | "detectedPayments">
  ): { detected_vaults?: CloudMetadataSnapshot["detectedVaults"]; detected_payments?: CloudMetadataSnapshot["detectedPayments"] } | null {
    if (!this.supportsNotificationsV2) {
      return null;
    }
    const payload: {
      detected_vaults?: CloudMetadataSnapshot["detectedVaults"];
      detected_payments?: CloudMetadataSnapshot["detectedPayments"];
    } = {};
    if (snapshot.detectedVaults !== undefined) {
      payload.detected_vaults = snapshot.detectedVaults;
    }
    if (snapshot.detectedPayments !== undefined) {
      payload.detected_payments = snapshot.detectedPayments;
    }
    return Object.keys(payload).length > 0 ? payload : null;
  }

  /**
   * Send only the lightweight node presence row (`PATCH/nodes`) so healthy nodes
   * stay well inside the Portal's 45s presence window without re-uploading metadata tables.
   */
  private async sendNodeHeartbeat(
    trimmedToken: string,
    snapshot: Pick<
      CloudMetadataSnapshot,
      "nodeId" | "nodeName" | "platform" | "daemonVersion" | "status" | "syncedAt" | "detectedVaults" | "detectedPayments"
    >
  ): Promise<void> {
    const heartbeatStatus = snapshot.status === "offline" ? "offline" : "online";
    const vaultHealth = isPairingToken(trimmedToken) ? this.buildVaultHealthPayload(snapshot) : null;
    const { response: nodeRes, json: nodeJson } = await this.request(
      `/rest/v1/nodes?id=eq.${encodeURIComponent(snapshot.nodeId)}&status=neq.revoked&select=id,status`,
      {
        method: "PATCH",
        accessToken: trimmedToken,
        prefer: "return=representation",
        expectJson: true,
        body: {
          name: snapshot.nodeName,
          platform: snapshot.platform,
          daemon_version: snapshot.daemonVersion,
          status: heartbeatStatus,
          last_seen_at: snapshot.syncedAt,
          ...(vaultHealth ? { vault_health: vaultHealth } : {}),
        },
      }
    );
    if (!nodeRes.ok) {
      throw new HansonError(
        nodeRes.status === 401 || nodeRes.status === 403 ? "UNAUTHORIZED" : "INTERNAL_ERROR",
        `Cloud sync failed for nodes (HTTP ${nodeRes.status})`
      );
    }

    const updatedNodes = PostgrestNodeHeartbeatRowListSchema.safeParse(nodeJson);
    if (
      !updatedNodes.success ||
      updatedNodes.data.length !== 1 ||
      updatedNodes.data[0]?.id !== snapshot.nodeId
    ) {
      throw new HansonError("FORBIDDEN", "Paired node not found or has been revoked");
    }
  }

  /**
   * Push ONLY the lightweight node heartbeat row (`PATCH/nodes`) updating `last_seen_at`,
   * `daemon_version`, `platform`, `name`, and `status` without re-uploading profiles/policies/etc.
   */
  async pushNodeHeartbeat(
    accessToken: string,
    rawInput: Pick<
      RawControlPlaneSnapshotInput,
      "nodeId" | "nodeName" | "platform" | "daemonVersion" | "status" | "syncedAt" | "detectedVaults" | "detectedPayments"
    >
  ): Promise<{ synced: boolean; skipped: boolean; syncedAt: string | null }> {
    if (this.config === null) {
      return { synced: false, skipped: true, syncedAt: null };
    }
    const configuredNodeId = this.requireConfiguredNodeId();
    const trimmedToken = accessToken.trim();
    if (trimmedToken.length === 0) {
      throw new HansonError("UNAUTHORIZED", "Operator access token is required for cloud sync");
    }
    const snapshot = sanitizeControlPlaneSnapshot({
      ...rawInput,
      profiles: [],
      policies: [],
      approvals: [],
      auditEvents: [],
    });
    if (snapshot.nodeId !== configuredNodeId) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Snapshot nodeId does not match configured HANSONHUB_CLOUD_NODE_ID"
      );
    }
    await this.sendNodeHeartbeat(trimmedToken, snapshot);
    return { synced: true, skipped: false, syncedAt: snapshot.syncedAt };
  }

  /**
   * Sanitize and push node metadata, profile health, policies, approvals, and minimal
   * audit rows to Supabase PostgREST. No-ops with zero network calls in Guest Mode.
   */
  async pushMetadataSnapshot(
    accessToken: string,
    rawSnapshot: RawControlPlaneSnapshotInput
  ): Promise<PushSnapshotResult> {
    if (this.config === null) {
      return {
        synced: false,
        skipped: true,
        mode: "guest",
        syncedAt: null,
        counts: { profiles: 0, policies: 0, approvals: 0, auditEvents: 0 },
      };
    }

    const configuredNodeId = this.requireConfiguredNodeId();

    const trimmedToken = accessToken.trim();
    if (trimmedToken.length === 0) {
      throw new HansonError("UNAUTHORIZED", "Operator access token is required for cloud sync");
    }

    // Always sanitize through the strict data-boundary firewall before any outbound call.
    const snapshot: CloudMetadataSnapshot = sanitizeControlPlaneSnapshot(rawSnapshot);
    if (snapshot.nodeId !== configuredNodeId) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Snapshot nodeId does not match configured HANSONHUB_CLOUD_NODE_ID"
      );
    }

    const assertOk = (response: Response, resourceLabel: string): void => {
      if (!response.ok) {
        throw new HansonError(
          response.status === 401 || response.status === 403 ? "UNAUTHORIZED" : "INTERNAL_ERROR",
          `Cloud sync failed for ${resourceLabel} (HTTP ${response.status})`
        );
      }
    };

    // 1. Heartbeat active node only (never reactivates a revoked node or touches pairing_token_hash).
    await this.sendNodeHeartbeat(trimmedToken, snapshot);

    // Finish all parent pages before uploading dependent grants and approvals. Validate
    // each overflow page with the same sanitizer and keep only one extra page in memory.
    function* pages<K extends keyof typeof SNAPSHOT_LIMITS>(key: K): Generator<CloudMetadataSnapshot[K]> {
      if (snapshot[key].length) yield snapshot[key];
      const rows = rawSnapshot[key];
      const limit: number = SNAPSHOT_LIMITS[key];
      if (!rows) return;
      for (let offset = limit; offset < rows.length; offset += limit) {
        yield sanitizeControlPlaneSnapshot({
          ...rawSnapshot, profiles: [], policies: [], approvals: [], blockedOrigins: [], auditEvents: [],
          [key]: rows.slice(offset, offset + limit),
        })[key];
      }
    }

    // 2. Upsert profile metadata, health states, and local profile control defaults.
    for (const page of pages("profiles")) {
      const profileRows = page.map((profile) => ({
        node_id: snapshot.nodeId,
        profile_id: profile.profileId,
        display_name: profile.displayName,
        health_status: profile.healthStatus,
        last_health_check_at: profile.lastHealthCheckAt,
        auto_launch: profile.autoLaunch === true,
        staging_enabled: profile.stagingEnabled === true,
        ...(this.supportsPortalMetadata ? { is_protected: profile.isProtected ?? null } : {}),
        ...(this.supportsProfileRuntimeState && profile.runtimeState ? { runtime_state: profile.runtimeState } : {}),
        ...(this.supportsRuntimeStreamMetadata
          ? {
              ...(typeof profile.browserRunning === "boolean"
                ? { browser_running: profile.browserRunning }
                : {}),
              browser_kind: profile.browserKind ?? null,
              ...(profile.streamMode !== undefined ? { stream_mode: profile.streamMode } : {}),
            }
          : {}),
        updated_at: snapshot.syncedAt,
      }));
      const { response: profilesRes } = await this.request(
        "/rest/v1/node_profiles?on_conflict=node_id,profile_id",
        {
          method: "POST",
          accessToken: trimmedToken,
          prefer: "resolution=merge-duplicates,return=minimal",
          body: profileRows,
        }
      );
      assertOk(profilesRes, "node_profiles");
    }

    // 3. Upsert canonical origin policies (preserving expiry metadata).
    for (const page of pages("policies")) {
      const policyRows = page.map((policy) => ({
        id: policy.id,
        node_id: snapshot.nodeId,
        client_id: policy.clientId,
        profile_id: policy.profileId,
        origin: policy.origin,
        granted_by: policy.grantedBy ?? "operator",
        read_allowed: policy.readAllowed,
        interact_mode: policy.interactMode,
        ...(policy.actionRules ? { action_rules: policy.actionRules } : {}),
        expires_at: policy.expiresAt,
        revoked_at: policy.revokedAt,
      }));
      const { response: policiesRes } = await this.request(
        "/rest/v1/node_policies?on_conflict=id",
        {
          method: "POST",
          accessToken: trimmedToken,
          prefer: "resolution=merge-duplicates,return=minimal",
          body: policyRows,
        }
      );
      assertOk(policiesRes, "node_policies");
    }

    // 4. Insert new approval requests without overwriting existing cloud decisions or consumed state.
    let uploadedApprovals = 0;
    for (const page of pages("approvals")) {
      uploadedApprovals += page.length;
      const approvalRows = page.map((approval) => ({
        id: approval.id,
        node_id: snapshot.nodeId,
        client_id: approval.clientId,
        profile_id: approval.profileId,
        origin: approval.origin,
        action_type: this.supportsNotificationsV2
          ? approval.actionType
          : toLegacyCloudActionType(approval.actionType),
        ...(this.supportsNotificationsV2 ? { challenge_kind: "action" } : {}),
        target_summary: approval.targetSummary,
        status: approval.status,
        expires_at: approval.expiresAt,
        decided_at: approval.decidedAt,
      }));
      const { response: approvalsRes } = await this.request(
        "/rest/v1/approval_requests?on_conflict=id",
        {
          method: "POST",
          accessToken: trimmedToken,
          prefer: "resolution=ignore-duplicates,return=minimal",
          body: approvalRows,
        }
      );
      assertOk(approvalsRes, "approval_requests");
    }

    // 5. Append minimal audit events idempotently via (node_id, local_event_id).
    if (snapshot.auditEvents.length > 0) {
      const auditRows = snapshot.auditEvents.map((event) => ({
        local_event_id: event.localEventId,
        ts: event.ts,
        node_id: snapshot.nodeId,
        client_id: event.clientId,
        profile_id: event.profileId,
        action: event.action,
        origin: event.origin,
        decision: event.decision === "pending_approval" && !this.supportsPortalMetadata
          ? "deny" : event.decision,
        reason_code: event.reasonCode,
      }));
      const { response: auditRes } = await this.request(
        "/rest/v1/audit_events?on_conflict=node_id,local_event_id",
        {
          method: "POST",
          accessToken: trimmedToken,
          prefer: "resolution=ignore-duplicates,return=minimal",
          body: auditRows,
        }
      );
      assertOk(auditRes, "audit_events");
    }

    // 6. Upsert blocked companion origins when present (canonical origin + counts only, zero URLs/PII).
    if (snapshot.blockedOrigins && snapshot.blockedOrigins.length > 0) {
      const blockedRows = snapshot.blockedOrigins.map((entry) => ({
        node_id: snapshot.nodeId,
        client_id: entry.clientId,
        profile_id: entry.profileId,
        origin: entry.origin,
        resource_types: entry.resourceTypes,
        hit_count: entry.count,
        last_seen_at: entry.lastSeenAt,
        ...(entry.isTracker === true ? { is_tracker: true } : {}),
      }));
      const { response: blockedRes } = await this.request(
        "/rest/v1/node_blocked_origins?on_conflict=node_id,client_id,profile_id,origin",
        {
          method: "POST",
          accessToken: trimmedToken,
          prefer: "resolution=merge-duplicates,return=minimal",
          body: blockedRows,
        }
      );
      assertOk(blockedRes, "node_blocked_origins");
    }

    return {
      synced: true,
      skipped: false,
      mode: "connected",
      syncedAt: snapshot.syncedAt,
      counts: {
        profiles: rawSnapshot.profiles?.length ?? 0,
        policies: rawSnapshot.policies?.length ?? 0,
        approvals: uploadedApprovals,
        auditEvents: snapshot.auditEvents.length,
        ...(snapshot.blockedOrigins !== undefined
          ? { blockedOrigins: snapshot.blockedOrigins.length }
          : {}),
      },
    };
  }

  /**
   * Push full control-plane metadata across bounded paginated snapshots (`HH-31`)
   * so nodes with >100 profiles, >500 policies, or >200 approvals never silently drop late rows.
   */
  async pushPaginatedMetadataSnapshots(
    accessToken: string,
    rawSnapshot: RawControlPlaneSnapshotInput,
    options?: { snapshotSeq?: number }
  ): Promise<PushSnapshotResult> {
    const emptyCounts = { profiles: 0, policies: 0, approvals: 0, auditEvents: 0 };
    if (this.config === null) {
      return { synced: false, skipped: true, mode: "guest", syncedAt: null, counts: emptyCounts };
    }
    const pages = buildPaginatedCloudSnapshots(rawSnapshot);
    let lastResult: PushSnapshotResult = {
      synced: false,
      skipped: true,
      mode: "connected",
      syncedAt: null,
      counts: emptyCounts,
    };
    const totals = {
      profiles: 0,
      policies: 0,
      approvals: 0,
      auditEvents: 0,
      blockedOrigins: 0,
    };

    for (const page of pages) {
      lastResult = await this.pushMetadataSnapshot(accessToken, page);
      totals.profiles += page.profiles.length;
      totals.policies += page.policies.length;
      totals.approvals += page.approvals.length;
      totals.auditEvents += page.auditEvents.length;
      totals.blockedOrigins += page.blockedOrigins?.length ?? 0;
    }

    // Prune orphaned remote node_profiles rows for profiles deleted locally on this node.
    // Never fail the primary metadata sync, but surface redacted errors so coordinator retries.
    let pruneOk: boolean | undefined;
    let pruneError: string | null | undefined;
    let pruneStaleSeq: number | undefined;
    if (this.supportsProfileSyncPrune && isPairingToken(accessToken.trim())) {
      const trimmedToken = accessToken.trim();
      const activeProfileIds = (rawSnapshot.profiles ?? [])
        .map((p) => p.profileId)
        .filter((id): id is string => typeof id === "string" && id.length > 0);
      try {
        const pruneBody: Record<string, unknown> = {
          active_profile_ids: activeProfileIds,
          confirm_empty: activeProfileIds.length === 0,
          ...(typeof options?.snapshotSeq === "number" && Number.isFinite(options.snapshotSeq)
            ? { snapshot_seq: Math.max(0, Math.floor(options.snapshotSeq)) }
            : {}),
        };
        const { response: pruneRes, json: pruneJson } = await this.request(
          "/rest/v1/node_profiles_prune",
          {
            method: "POST",
            accessToken: trimmedToken,
            body: pruneBody,
            expectJson: true,
          }
        );
        if (!pruneRes.ok) {
          pruneOk = false;
          pruneError = `Profile prune failed (HTTP ${pruneRes.status})`;
        } else if (
          pruneJson !== undefined &&
          (typeof pruneJson !== "object" ||
            pruneJson === null ||
            Array.isArray(pruneJson) ||
            ("error" in pruneJson && Boolean((pruneJson as { error?: unknown }).error)))
        ) {
          pruneOk = false;
          pruneError = "Profile prune returned an invalid response";
        } else if (
          pruneJson !== undefined &&
          typeof pruneJson === "object" &&
          pruneJson !== null &&
          (pruneJson as Record<string, unknown>).stale === true
        ) {
          const rawSeq = (pruneJson as Record<string, unknown>).profile_sync_seq;
          pruneStaleSeq =
            typeof rawSeq === "number" && Number.isSafeInteger(rawSeq) && rawSeq >= 0
              ? rawSeq
              : undefined;
          pruneOk = false;
          pruneError = "Profile prune sequence stale; resyncing";
        } else {
          pruneOk = true;
          pruneError = null;
        }
      } catch (err) {
        pruneOk = false;
        pruneError = `Profile prune failed: ${formatRedactedError(err, [
          this.config.supabaseAnonKey,
          trimmedToken,
        ])}`;
      }
    }

    return {
      ...lastResult,
      counts: {
        profiles: totals.profiles,
        policies: totals.policies,
        approvals: totals.approvals,
        auditEvents: totals.auditEvents,
        ...(rawSnapshot.blockedOrigins !== undefined
          ? { blockedOrigins: totals.blockedOrigins }
          : {}),
      },
      ...(pruneOk !== undefined ? { pruneOk, pruneError } : {}),
      ...(pruneStaleSeq !== undefined ? { pruneStaleSeq } : {}),
    };
  }

  /**
   * Pull unexpired, timestamped (`approved` or `denied`) write approvals for the configured node.
   * Returns an empty list with ZERO network calls in Guest Mode.
   */
  async pullApprovalDecisions(
    accessToken: string,
    nodeId?: string
  ): Promise<CloudApprovalDecision[]> {
    if (this.config === null) {
      return [];
    }

    const configuredNodeId = this.requireConfiguredNodeId();

    const trimmedToken = accessToken.trim();
    if (trimmedToken.length === 0) {
      throw new HansonError("UNAUTHORIZED", "Operator access token is required for cloud sync");
    }

    let targetNodeId = configuredNodeId;
    if (nodeId !== undefined) {
      const parsedNodeId = SafeIdentifierSchema.safeParse(nodeId);
      if (!parsedNodeId.success) {
        throw new HansonError("VALIDATION_ERROR", "Invalid nodeId for approval decision pull");
      }
      targetNodeId = parsedNodeId.data;
    }
    if (targetNodeId !== configuredNodeId) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Requested nodeId does not match configured HANSONHUB_CLOUD_NODE_ID"
      );
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const selectColumns =
      "id,node_id,client_id,profile_id,origin,action_type,target_summary,status,decided_at,expires_at";
    const { response, json: rawJson } = await this.request(
      `/rest/v1/approval_requests?node_id=eq.${encodeURIComponent(targetNodeId)}&status=in.(approved,denied)&decided_at=not.is.null&expires_at=gt.${encodeURIComponent(nowIso)}&select=${selectColumns}&order=decided_at.desc`,
      {
        method: "GET",
        accessToken: trimmedToken,
        expectJson: true,
      }
    );

    if (!response.ok) {
      throw new HansonError(
        response.status === 401 || response.status === 403 ? "UNAUTHORIZED" : "INTERNAL_ERROR",
        `Failed to pull cloud approval decisions (HTTP ${response.status})`
      );
    }

    const parsedRows = PostgrestApprovalRowListSchema.safeParse(rawJson);
    if (!parsedRows.success) {
      throw new HansonError("VALIDATION_ERROR", "Unexpected approval decision payload from cloud");
    }

    const decisions: CloudApprovalDecision[] = [];
    for (const row of parsedRows.data) {
      if (row.node_id !== configuredNodeId) {
        continue;
      }
      const action = ApprovalActionTypeSchema.safeParse(row.action_type);
      if (!action.success) continue;
      const parsedDecision = CloudApprovalDecisionSchema.parse({
        id: row.id,
        nodeId: row.node_id,
        clientId: row.client_id,
        profileId: row.profile_id,
        origin: parseCanonicalOrigin(row.origin),
        actionType: action.data,
        targetSummary: sanitizeBoundedText(
          row.target_summary,
          CLOUD_TARGET_SUMMARY_MAX_CHARS,
          buildCloudApprovalSummary(action.data)
        ),
        status: row.status,
        decidedAt: row.decided_at,
        expiresAt: row.expires_at,
      });

      // Enforce expiry check locally as well in case of server/mock clock drift.
      if (Date.parse(parsedDecision.expiresAt) > Date.now()) {
        decisions.push(parsedDecision);
      }
    }

    return decisions;
  }

  /**
   * Pull non-secret account-level vault binding metadata (`0026`/`0027`) with pagination and
   * revocation tombstones. Never collapses HTTP, transport, or capability errors into `[]`.
   */
  async pullAccountVaultBindings(
    accessToken: string,
    options: { pageSize?: number } = {}
  ): Promise<PullAccountVaultBindingsResult> {
    if (this.config === null || !this.supportsAccountVaultBindings) {
      return {
        ok: false,
        unsupported: true,
        error: "Account vault bindings sync is not supported on this endpoint",
      };
    }
    const trimmedToken = accessToken.trim();
    if (!trimmedToken || !isPairingToken(trimmedToken)) {
      return {
        ok: false,
        unsupported: true,
        error: "Account vault bindings sync requires a paired node credential",
      };
    }

    const pageSize = Math.max(1, Math.min(VAULT_BINDINGS_PAGE_SIZE, Math.floor(options.pageSize ?? VAULT_BINDINGS_PAGE_SIZE)));
    const rowSchema = z.object({
      id: z.string().min(4).max(128),
      profile_scope: z.string().min(1).max(64),
      origin: z.string().url().startsWith("https://"),
      kind: z.enum(["login", "secret"]),
      flow: z.enum(["heuristic", "google"]).default("heuristic"),
      provider_hint: z.string().nullable().optional(),
      username: z.string().nullable().optional(),
      label: z.string().nullable().optional(),
      secret_key: z.string().min(1).max(256),
      totp_key: z.string().nullable().optional(),
      project_id: z.string().uuid().nullable().optional(),
      environment: z.string().nullable().optional(),
      folder: z.string().nullable().optional(),
      requires_confirmation: z.boolean().optional(),
      revoked_at: z.string().nullable().optional(),
    });
    const wrapperSchema = z.object({
      bindings: z.array(rowSchema),
      revoked_ids: z.array(z.string().min(1).max(128)).optional(),
      has_more: z.boolean().optional(),
    });

    const activeBindings: AccountVaultBindingPayload[] = [];
    const seenIds = new Set<string>();
    const revokedSet = new Set<string>();
    let offset = 0;
    let hasMore = false;

    for (let page = 0; page < MAX_VAULT_PULL_PAGES; page += 1) {
      let response: Response;
      let json: unknown;
      try {
        ({ response, json } = await this.request("/rest/v1/account_vault_bindings", {
          method: "GET",
          accessToken: trimmedToken,
          body: {
            include_revoked: true,
            limit: pageSize,
            offset,
          },
          expectJson: true,
        }));
      } catch (err) {
        return {
          ok: false,
          error: `Account vault bindings pull failed: ${formatRedactedError(err, [
            this.config.supabaseAnonKey,
            trimmedToken,
          ])}`,
        };
      }

      if (!response.ok) {
        return {
          ok: false,
          error: `Account vault bindings pull failed (HTTP ${response.status})`,
        };
      }

      let rows: Array<z.infer<typeof rowSchema>>;
      let explicitHasMore: boolean | undefined;
      if (Array.isArray(json)) {
        const parsed = z.array(rowSchema).safeParse(json);
        if (!parsed.success) {
          return {
            ok: false,
            error: "Unexpected account_vault_bindings payload from cloud",
          };
        }
        rows = parsed.data;
      } else {
        const parsedWrapper = wrapperSchema.safeParse(json);
        if (!parsedWrapper.success) {
          return {
            ok: false,
            error: "Unexpected account_vault_bindings payload from cloud",
          };
        }
        rows = parsedWrapper.data.bindings;
        explicitHasMore = parsedWrapper.data.has_more;
        for (const revokedId of parsedWrapper.data.revoked_ids ?? []) {
          revokedSet.add(revokedId);
        }
      }

      let newRowsOnPage = 0;
      for (const row of rows) {
        if (!seenIds.has(row.id)) {
          seenIds.add(row.id);
          newRowsOnPage += 1;
        } else {
          continue;
        }
        if (row.revoked_at) {
          revokedSet.add(row.id);
        } else {
          activeBindings.push(row);
        }
      }

      if (explicitHasMore === true && newRowsOnPage > 0) {
        offset += rows.length;
        hasMore = true;
        continue;
      }
      if (explicitHasMore === undefined && rows.length >= pageSize && newRowsOnPage > 0) {
        offset += rows.length;
        hasMore = page + 1 >= MAX_VAULT_PULL_PAGES;
        continue;
      }
      hasMore = explicitHasMore === true;
      break;
    }

    if (hasMore) {
      return {
        ok: false,
        error: "Account vault bindings pull exceeded page limit",
      };
    }

    return {
      ok: true,
      authoritative: true,
      bindings: activeBindings.filter((row) => !revokedSet.has(row.id)),
      revokedIds: [...revokedSet].sort(),
      hasMore: false,
    };
  }

  /**
   * Publish non-secret local vault binding metadata to the operator's HansOnHub account (`0026`/`0027`).
   * Chunks rows into pages of <=200 and validates HTTP status and `{ upserted, received? }` ack per page.
   */
  async pushAccountVaultBindings(
    accessToken: string,
    bindings: ReadonlyArray<AccountVaultBindingPayload>
  ): Promise<PushAccountVaultBindingsResult> {
    if (this.config === null || !this.supportsAccountVaultBindings) {
      return {
        ok: false,
        unsupported: true,
        error: "Account vault bindings sync is not supported on this endpoint",
      };
    }
    const trimmedToken = accessToken.trim();
    if (!trimmedToken || !isPairingToken(trimmedToken)) {
      return {
        ok: false,
        unsupported: true,
        error: "Account vault bindings sync requires a paired node credential",
      };
    }
    if (bindings.length === 0) {
      return { ok: true, received: 0, upserted: 0, pages: 0 };
    }

    const ackSchema = z.object({
      upserted: z.number().int().nonnegative(),
      received: z.number().int().nonnegative().optional(),
      skipped_unchanged_or_revoked: z.number().int().nonnegative().optional(),
    });
    const chunks = chunkSnapshotItems(bindings, VAULT_BINDINGS_PAGE_SIZE);
    let totalReceived = 0;
    let totalUpserted = 0;

    for (const chunk of chunks) {
      let response: Response;
      let json: unknown;
      try {
        ({ response, json } = await this.request("/rest/v1/account_vault_bindings", {
          method: "POST",
          accessToken: trimmedToken,
          body: chunk,
          expectJson: true,
        }));
      } catch (err) {
        return {
          ok: false,
          error: `Account vault bindings push failed: ${formatRedactedError(err, [
            this.config.supabaseAnonKey,
            trimmedToken,
          ])}`,
        };
      }

      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          error: `Account vault bindings push failed (HTTP ${response.status})`,
        };
      }

      if (json === undefined) {
        return {
          ok: false,
          error: "Missing account_vault_bindings acknowledgement from cloud",
        };
      }
      const parsedAck = ackSchema.safeParse(json);
      if (!parsedAck.success) {
        return {
          ok: false,
          error: "Invalid account_vault_bindings acknowledgement from cloud",
        };
      }
      const received = parsedAck.data.received ?? chunk.length;
      const skipped = parsedAck.data.skipped_unchanged_or_revoked ?? 0;
      const accounted = parsedAck.data.upserted + skipped;
      totalReceived += received;
      totalUpserted += parsedAck.data.upserted;
      if (received !== chunk.length || accounted < chunk.length) {
        return {
          ok: false,
          error: `Account vault bindings push acknowledged ${accounted}/${chunk.length} rows`,
        };
      }
    }

    return {
      ok: true,
      received: totalReceived,
      upserted: totalUpserted,
      pages: chunks.length,
    };
  }

  /**
   * Explicitly revoke superseded or removed account vault binding IDs (`0027`)
   * using `POST/account_vault_bindings_revoke`. Requires a JSON `{ revoked }` ack.
   */
  async revokeAccountVaultBindings(
    accessToken: string,
    ids: ReadonlyArray<string>
  ): Promise<RevokeAccountVaultBindingsResult> {
    if (
      this.config === null ||
      !this.supportsAccountVaultBindings ||
      !this.supportsAccountVaultBindingsV2
    ) {
      return {
        ok: false,
        unsupported: true,
        error: "Account vault bindings revocation is not supported on this endpoint",
      };
    }
    const trimmedToken = accessToken.trim();
    if (!trimmedToken || !isPairingToken(trimmedToken)) {
      return {
        ok: false,
        unsupported: true,
        error: "Account vault bindings revocation requires a paired node credential",
      };
    }
    const uniqueIds = [
      ...new Set(
        ids.filter(
          (id) => typeof id === "string" && id.length >= 4 && id.length <= 128 && !/[\r\n\0]/.test(id)
        )
      ),
    ];
    if (uniqueIds.length === 0) {
      return { ok: true, revoked: 0 };
    }

    const ackSchema = z.object({
      revoked: z.number().int().nonnegative(),
    });
    let totalRevoked = 0;
    for (const chunk of chunkSnapshotItems(uniqueIds, VAULT_BINDINGS_PAGE_SIZE)) {
      let response: Response;
      let json: unknown;
      try {
        ({ response, json } = await this.request("/rest/v1/account_vault_bindings_revoke", {
          method: "POST",
          accessToken: trimmedToken,
          body: { ids: chunk },
          expectJson: true,
        }));
      } catch (err) {
        return {
          ok: false,
          error: `Account vault bindings revoke failed: ${formatRedactedError(err, [
            this.config.supabaseAnonKey,
            trimmedToken,
          ])}`,
        };
      }
      if (!response.ok) {
        return {
          ok: false,
          status: response.status,
          error: `Account vault bindings revoke failed (HTTP ${response.status})`,
        };
      }
      if (json === undefined) {
        return {
          ok: false,
          error: "Missing account_vault_bindings_revoke acknowledgement from cloud",
        };
      }
      const parsedAck = ackSchema.safeParse(json);
      if (!parsedAck.success) {
        return {
          ok: false,
          error: "Invalid account_vault_bindings_revoke acknowledgement from cloud",
        };
      }
      totalRevoked += parsedAck.data.revoked;
    }

    return { ok: true, revoked: totalRevoked };
  }

  /**
   * Pull cloud-managed origin policies (`source = 'cloud'`) for the configured node so grants
   * and revocations made in Beta Console reconcile down into local SQLite.
   * Returns an empty list with ZERO network calls in Guest Mode.
   */
  async pullRemotePolicies(accessToken: string, nodeId?: string): Promise<CloudRemotePolicy[]> {
    if (this.config === null) {
      return [];
    }

    const configuredNodeId = this.requireConfiguredNodeId();

    const trimmedToken = accessToken.trim();
    if (trimmedToken.length === 0) {
      throw new HansonError("UNAUTHORIZED", "Operator access token is required for cloud sync");
    }

    let targetNodeId = configuredNodeId;
    if (nodeId !== undefined) {
      const parsedNodeId = SafeIdentifierSchema.safeParse(nodeId);
      if (!parsedNodeId.success) {
        throw new HansonError("VALIDATION_ERROR", "Invalid nodeId for remote policy pull");
      }
      targetNodeId = parsedNodeId.data;
    }
    if (targetNodeId !== configuredNodeId) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Requested nodeId does not match configured HANSONHUB_CLOUD_NODE_ID"
      );
    }

    const selectColumns =
      "id,node_id,client_id,profile_id,origin,read_allowed,interact_mode,action_rules,granted_by,expires_at,revoked_at,source,updated_at";
    const { response, json: rawJson } = await this.request(
      `/rest/v1/node_policies?node_id=eq.${encodeURIComponent(targetNodeId)}&source=eq.cloud&select=${selectColumns}&order=updated_at.asc`,
      {
        method: "GET",
        accessToken: trimmedToken,
        expectJson: true,
      }
    );

    if (!response.ok) {
      throw new HansonError(
        response.status === 401 || response.status === 403 ? "UNAUTHORIZED" : "INTERNAL_ERROR",
        `Failed to pull remote cloud policies (HTTP ${response.status})`
      );
    }

    const parsedRows = PostgrestRemotePolicyRowListSchema.safeParse(rawJson);
    if (!parsedRows.success) {
      throw new HansonError("VALIDATION_ERROR", "Unexpected remote policy payload from cloud");
    }

    const policies: CloudRemotePolicy[] = [];
    for (const row of parsedRows.data) {
      if (row.node_id !== configuredNodeId) {
        continue;
      }
      const parsedPolicy = CloudRemotePolicySchema.parse({
        id: row.id,
        nodeId: row.node_id,
        clientId: row.client_id,
        profileId: row.profile_id,
        origin: parsePolicyOrigin(row.origin),
        grantedBy: row.granted_by ?? "operator",
        readAllowed: row.read_allowed,
        interactMode: row.interact_mode,
        ...(row.action_rules !== undefined && row.action_rules !== null
          ? { actionRules: row.action_rules }
          : {}),
        expiresAt: row.expires_at ?? null,
        revokedAt: row.revoked_at ?? null,
        source: row.source,
        updatedAt: row.updated_at ?? null,
      });
      policies.push(parsedPolicy);
    }

    return policies;
  }

  /**
   * Pull cloud-updated browser profile controls (`settings_source = 'cloud'`) for the configured node
   * so `auto_launch` and `staging_enabled` toggles from Control Portal reconcile locally.
   */
  async pullRemoteProfileControls(
    accessToken: string,
    nodeId?: string
  ): Promise<CloudRemoteProfileControl[]> {
    if (this.config === null) {
      return [];
    }

    const configuredNodeId = this.requireConfiguredNodeId();
    const trimmedToken = accessToken.trim();
    if (trimmedToken.length === 0) {
      throw new HansonError("UNAUTHORIZED", "Operator access token is required for cloud sync");
    }

    let targetNodeId = configuredNodeId;
    if (nodeId !== undefined) {
      const parsedNodeId = SafeIdentifierSchema.safeParse(nodeId);
      if (!parsedNodeId.success) {
        throw new HansonError("VALIDATION_ERROR", "Invalid nodeId for remote profile controls pull");
      }
      targetNodeId = parsedNodeId.data;
    }
    if (targetNodeId !== configuredNodeId) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Requested nodeId does not match configured HANSONHUB_CLOUD_NODE_ID"
      );
    }

    const selectColumns =
      "node_id,profile_id,display_name,auto_launch,staging_enabled,settings_source,updated_at";
    const { response, json: rawJson } = await this.request(
      `/rest/v1/node_profiles?node_id=eq.${encodeURIComponent(targetNodeId)}&settings_source=eq.cloud&select=${selectColumns}&order=updated_at.asc`,
      {
        method: "GET",
        accessToken: trimmedToken,
        expectJson: true,
      }
    );

    if (response.status === 401 || response.status === 403) {
      throw new HansonError(
        "UNAUTHORIZED",
        `Failed to pull remote profile controls (HTTP ${response.status})`
      );
    }
    if (response.status === 400 || response.status === 404 || response.status === 201) {
      return [];
    }
    if (!response.ok) {
      throw new HansonError(
        "INTERNAL_ERROR",
        `Failed to pull remote profile controls (HTTP ${response.status})`
      );
    }

    const parsedRows = PostgrestRemoteProfileControlRowListSchema.safeParse(rawJson);
    if (!parsedRows.success) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Unexpected remote profile controls payload from cloud"
      );
    }

    const controls: CloudRemoteProfileControl[] = [];
    for (const row of parsedRows.data) {
      if (row.node_id !== configuredNodeId) {
        continue;
      }
      controls.push(
        CloudRemoteProfileControlSchema.parse({
          nodeId: row.node_id,
          profileId: row.profile_id,
          ...(row.display_name ? { displayName: row.display_name } : {}),
          autoLaunch: row.auto_launch,
          stagingEnabled: row.staging_enabled,
          settingsSource: row.settings_source,
          updatedAt: row.updated_at ?? null,
        })
      );
    }

    return controls;
  }

  /**
   * Pull the operator's global `nodes_paused` kill switch, pairing expiry, and node `keep_awake`
   * state from `operator_accounts` / `sync_paired_node`.
   * Returns nulls with ZERO network calls in Guest Mode, or when the remote schema predates `0004`.
   */
  async pullAccountSyncState(
    accessToken: string
  ): Promise<{
    controlState?: {controls:Controls; revision:number; applied:number};
    hubControlsState?: { hub: Controls["hub"]; revision: number };
    nodesPaused: boolean | null;
    pairingTokenExpiresAt: string | null;
    keepAwake: boolean | null;
    agentAutoApprove?: boolean;
    agentAutoApproveExpiresAt?: string | null;
    headlessMode?: boolean;
    profileSyncSeq?: number;
    accountVaultBindingsV2?: boolean;
  }> {
    if (this.config === null) {
      return { nodesPaused: null, pairingTokenExpiresAt: null, keepAwake: null };
    }

    const trimmedToken = accessToken.trim();
    if (trimmedToken.length === 0) {
      throw new HansonError("UNAUTHORIZED", "Operator access token is required for cloud sync");
    }

    let { response, json: rawJson } = await this.request(
      "/rest/v1/operator_accounts?select=nodes_paused,hub_agent_auto_approve,hub_agent_auto_approve_expires_at,hub_headless_mode&limit=1",
      {
        method: "GET",
        accessToken: trimmedToken,
        expectJson: true,
      }
    );

    // Fallback for pre-0020/pre-0019 databases so staggered deploys never stop reconciling controls.
    if (response.status === 400) {
      ({ response, json: rawJson } = await this.request(
        "/rest/v1/operator_accounts?select=nodes_paused,hub_agent_auto_approve,hub_agent_auto_approve_expires_at&limit=1",
        {
          method: "GET",
          accessToken: trimmedToken,
          expectJson: true,
        }
      ));
    }
    if (response.status === 400) {
      ({ response, json: rawJson } = await this.request(
        "/rest/v1/operator_accounts?select=nodes_paused&limit=1",
        {
          method: "GET",
          accessToken: trimmedToken,
          expectJson: true,
        }
      ));
    }

    if (response.status === 401 || response.status === 403) {
      throw new HansonError(
        "UNAUTHORIZED",
        `Failed to pull account pause state (HTTP ${response.status})`
      );
    }
    if (response.status === 400 || response.status === 404 || response.status === 201) {
      return { nodesPaused: null, pairingTokenExpiresAt: null, keepAwake: null };
    }
    if (!response.ok) {
      throw new HansonError(
        "INTERNAL_ERROR",
        `Failed to pull account pause state (HTTP ${response.status})`
      );
    }

    const parsedRows = PostgrestAccountPauseRowListSchema.safeParse(rawJson);
    if (!parsedRows.success || parsedRows.data.length === 0) {
      return { nodesPaused: null, pairingTokenExpiresAt: null, keepAwake: null };
    }

    const firstRaw = Array.isArray(rawJson)
      ? (rawJson[0] as Record<string, unknown> | undefined)
      : undefined;
    const pairingTokenExpiresAt =
      typeof firstRaw?.pairing_token_expires_at === "string"
        ? firstRaw.pairing_token_expires_at
        : null;
    const expiry = z.iso.datetime({ offset: true }).nullable().safeParse(firstRaw?.hub_agent_auto_approve_expires_at);
    const keepAwake = typeof firstRaw?.keep_awake === "boolean" ? firstRaw.keep_awake : null;
    this.supportsPortalMetadata = isPairingToken(trimmedToken) && firstRaw?.portal_metadata === true;
    this.supportsProfileSyncPrune = isPairingToken(trimmedToken) && firstRaw?.profile_sync_prune === true;
    this.supportsAccountVaultBindings =
      isPairingToken(trimmedToken) && firstRaw?.account_vault_bindings === true;
    this.supportsAccountVaultBindingsV2 =
      isPairingToken(trimmedToken) && firstRaw?.account_vault_bindings_v2 === true;
    this.supportsNotificationsV2 =
      isPairingToken(trimmedToken) && firstRaw?.notifications_v2 === true;
    this.supportsProfileRuntimeState = isPairingToken(trimmedToken) && firstRaw?.profile_runtime_state === true;
    this.supportsRuntimeStreamMetadata =
      isPairingToken(trimmedToken) && firstRaw?.runtime_stream_metadata === true;
    const profileSyncSeq =
      typeof firstRaw?.profile_sync_seq === "number" &&
      Number.isSafeInteger(firstRaw.profile_sync_seq) &&
      firstRaw.profile_sync_seq >= 0
        ? firstRaw.profile_sync_seq
        : undefined;
    const headlessMode = typeof firstRaw?.hub_headless_mode === "boolean" ? firstRaw.hub_headless_mode : undefined;

    const state=z.object({controls:controlsSchema,revision:z.number().int(),applied:z.number().int()}).safeParse(firstRaw?.control_state);
    const hubOnlyRaw = firstRaw?.hub_controls_state;
    const hubOnlyParsed =
      hubOnlyRaw && typeof hubOnlyRaw === "object"
        ? z.object({ hub: controlsSchema.shape.hub, revision: z.number().int() }).safeParse(hubOnlyRaw)
        : null;
    return {
      ...(state.success ? {controlState:state.data} : {}),
      ...(hubOnlyParsed?.success ? { hubControlsState: hubOnlyParsed.data } : {}),
      nodesPaused: parsedRows.data[0]?.nodes_paused ?? null,
      agentAutoApprove: firstRaw?.hub_agent_auto_approve === true && expiry.success,
      agentAutoApproveExpiresAt: expiry.success ? expiry.data : null,
      headlessMode,
      pairingTokenExpiresAt,
      keepAwake,
      accountVaultBindingsV2: this.supportsAccountVaultBindingsV2,
      ...(profileSyncSeq !== undefined ? { profileSyncSeq } : {}),
    };
  }

  async acknowledgeControls(accessToken:string,revision:number) {
    const {response,json}=await this.request("/rest/v1/controls_ack",{method:"POST",accessToken,body:{revision},expectJson:true});
    if (!response.ok || !z.object({applied:z.literal(true)}).safeParse(json).success)
      throw new HansonError("INTERNAL_ERROR","Control revision changed during sync");
  }

  /**
   * Request sliding-window rotation for a paired node secret when `< 7 days` remain (migration `0011`).
   * No-op for legacy operator JWTs or Guest Mode.
   */
  async rotatePairingSecret(
    pairingSecret: string
  ): Promise<{ rotated: boolean; relaySecret?: string; expiresAt?: string } | null> {
    if (this.config === null || !isPairingToken(pairingSecret.trim())) {
      return null;
    }

    const { response, json: rawJson } = await this.request("/rest/v1/rotate_pairing_secret", {
      method: "POST",
      accessToken: pairingSecret.trim(),
      expectJson: true,
    });

    if (!response.ok || !rawJson || typeof rawJson !== "object") {
      return null;
    }

    const record = rawJson as Record<string, unknown>;
    const rotated = record.rotated === true;
    const relaySecret =
      typeof record.relay_secret === "string" && isPairingToken(record.relay_secret)
        ? record.relay_secret
        : undefined;
    const expiresAt =
      typeof record.pairing_token_expires_at === "string"
        ? record.pairing_token_expires_at
        : undefined;

    return { rotated, relaySecret, expiresAt };
  }

  private async uploadProposals<T extends { id: string }, R extends { id: string }>(
    kind: "policy" | "setting", accessToken: string, proposals: readonly T[], nodeId: string | undefined,
    sanitize: (proposal: T, target: string) => R | undefined,
    reject?: (id: string, reason: string) => void
  ): Promise<number> {
    if (!this.config) return 0;
    const target = this.requireConfiguredNodeId();
    if (nodeId !== undefined && nodeId !== target) throw new HansonError("VALIDATION_ERROR", "Node mismatch");
    const token = accessToken.trim();
    if (!token) throw new HansonError("UNAUTHORIZED", "Missing sync credential");
    const paired = isPairingToken(token);
    const table = `${kind}_change_requests`;
    let accepted = 0;
    let rejected = 0;
    const quarantine = (id: string, reason: string) => {
      reject?.(id, reason);
      rejected++;
    };

    const upload = async (rows: R[]): Promise<void> => {
      if (!rows.length) return;
      const { response, json } = await this.request(`/rest/v1/${table}?on_conflict=id`, {
        method: "POST", accessToken: token, body: rows, expectJson: paired && kind === "policy",
        prefer: "resolution=ignore-duplicates,return=minimal",
      });
      // Older deployments reject the whole page. Bisect only deterministic bad requests.
      if (response.status === 400) {
        if (rows.length === 1) return quarantine(rows[0]!.id, "http_400");
        const mid = Math.floor(rows.length / 2);
        await upload(rows.slice(0, mid));
        await upload(rows.slice(mid));
        return;
      }
      if (!response.ok) {
        throw new HansonError(
          response.status === 401 || response.status === 403 ? "UNAUTHORIZED" : "INTERNAL_ERROR",
          `Cloud ${table} sync failed (HTTP ${response.status})`
        );
      }

      // Never accept a rejection for an ID outside this page or persist arbitrary server text.
      const ids = new Set(rows.map((row) => row.id));
      if (paired && kind === "policy" && json !== undefined && !(Array.isArray(json) && !json.length)) {
        const result = RejectedProposalsSchema.safeParse(json);
        if (!result.success) throw new HansonError("VALIDATION_ERROR", "Invalid proposal response");
        for (const { id, reason } of result.data.rejected_policy_proposals ?? []) {
          if (id && ids.delete(id)) quarantine(id, reason === "invalid_origin" ? reason : "invalid_row");
        }
        for (const id of result.data.rejected_policy_proposal_ids ?? []) {
          if (ids.delete(id)) quarantine(id, "invalid_row");
        }
      }
      accepted += ids.size;
    };

    for (const page of chunkSnapshotItems(proposals, 200)) {
      const rows: R[] = [];
      for (const proposal of page) {
        try {
          const row = sanitize(proposal, target);
          if (row) rows.push(row);
        } catch {
          quarantine(proposal.id, "invalid_row");
        }
      }
      await upload(rows);
    }
    if (rejected) throw new HansonError("VALIDATION_ERROR", `${table}: ${rejected} rejected`);
    return accepted;
  }

  /**
   * Push pending or within-retention expired local policy change proposals to `policy_change_requests`
   * so operators can review and approve/deny them in the Control Portal.
   */
  async pushPolicyChangeRequests(
    accessToken: string,
    proposals: readonly PolicyChangeRequestRecord[],
    nodeId?: string,
    nowMs?: number,
    reject?: (id: string, reason: string) => void
  ): Promise<number> {
    return this.uploadProposals("policy", accessToken, proposals, nodeId,
      (proposal, target) => buildSanitizedPolicyChangeRequests([proposal], target, { nowMs })[0], reject);
  }

  /**
   * Pull decided (`approved` / `denied`) policy change proposals from `policy_change_requests`.
   * Returns `[]` cleanly when the remote schema predates migration `0013` or a mock returns 201.
   */
  async pullPolicyProposalDecisions(
    accessToken: string,
    nodeId?: string
  ): Promise<CloudPolicyProposalDecision[]> {
    if (this.config === null) {
      return [];
    }

    const configuredNodeId = this.requireConfiguredNodeId();
    const trimmedToken = accessToken.trim();
    if (trimmedToken.length === 0) {
      throw new HansonError("UNAUTHORIZED", "Operator access token is required for cloud sync");
    }

    const targetNodeId = nodeId ?? configuredNodeId;
    if (targetNodeId !== configuredNodeId) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Requested nodeId does not match configured HANSONHUB_CLOUD_NODE_ID"
      );
    }

    const nowIso = new Date().toISOString();
    const selectColumns =
      "id,node_id,client_id,profile_id,origin,action_category,requested_tier,decided_tier,reason,status,decided_at,expires_at";
    const { response, json: rawJson } = await this.request(
      `/rest/v1/policy_change_requests?node_id=eq.${encodeURIComponent(targetNodeId)}&status=in.(approved,denied)&decided_at=not.is.null&expires_at=gt.${encodeURIComponent(nowIso)}&select=${selectColumns}&order=decided_at.desc`,
      {
        method: "GET",
        accessToken: trimmedToken,
        expectJson: true,
      }
    );

    if (response.status === 401 || response.status === 403) {
      throw new HansonError(
        "UNAUTHORIZED",
        `Failed to pull cloud policy proposal decisions (HTTP ${response.status})`
      );
    }
    if (response.status === 400 || response.status === 404 || response.status === 201) {
      return [];
    }
    if (!response.ok) {
      throw new HansonError(
        "INTERNAL_ERROR",
        `Failed to pull cloud policy proposal decisions (HTTP ${response.status})`
      );
    }

    const parsedRows = PostgrestPolicyProposalRowListSchema.safeParse(rawJson);
    if (!parsedRows.success) {
      throw new HansonError("VALIDATION_ERROR", "Unexpected policy proposal payload from cloud");
    }

    const decisions: CloudPolicyProposalDecision[] = [];
    for (const row of parsedRows.data) {
      if (row.node_id !== configuredNodeId) {
        continue;
      }
      const parsed = CloudPolicyProposalDecisionSchema.parse({
        id: row.id,
        nodeId: row.node_id,
        clientId: row.client_id,
        profileId: row.profile_id,
        origin: parsePolicyOrigin(row.origin),
        actionCategory: row.action_category ?? null,
        requestedTier: row.requested_tier,
        decidedTier: row.decided_tier ?? null,
        reason: sanitizeBoundedText(row.reason, 240, "Policy change proposal"),
        status: row.status,
        decidedAt: row.decided_at,
        expiresAt: row.expires_at,
      });
      if (Date.parse(parsed.expiresAt) > Date.now()) {
        decisions.push(parsed);
      }
    }

    return decisions;
  }

  /**
   * Push pending or within-retention expired local setting change proposals to `setting_change_requests`
   * so operators can review and approve/deny them in the Control Portal.
   */
  async pushSettingChangeRequests(
    accessToken: string,
    proposals: readonly SettingChangeRequestRecord[],
    nodeId?: string,
    nowMs?: number,
    reject?: (id: string, reason: string) => void
  ): Promise<number> {
    return this.uploadProposals("setting", accessToken, proposals, nodeId,
      (proposal, target) => buildSanitizedSettingChangeRequests([proposal], target, { nowMs })[0], reject);
  }

  /**
   * Pull decided (`approved` / `denied`) setting change proposals from `setting_change_requests`.
   * Returns `[]` cleanly when the remote schema predates migration `0015` or a mock returns 201.
   */
  async pullSettingProposalDecisions(
    accessToken: string,
    nodeId?: string
  ): Promise<CloudSettingProposalDecision[]> {
    if (this.config === null) {
      return [];
    }

    const configuredNodeId = this.requireConfiguredNodeId();
    const trimmedToken = accessToken.trim();
    if (trimmedToken.length === 0) {
      throw new HansonError("UNAUTHORIZED", "Operator access token is required for cloud sync");
    }

    const targetNodeId = nodeId ?? configuredNodeId;
    if (targetNodeId !== configuredNodeId) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Requested nodeId does not match configured HANSONHUB_CLOUD_NODE_ID"
      );
    }

    const nowIso = new Date().toISOString();
    const selectColumns =
      "id,node_id,client_id,setting,profile_id,requested_value,reason,status,decided_at,expires_at";
    const { response, json: rawJson } = await this.request(
      `/rest/v1/setting_change_requests?node_id=eq.${encodeURIComponent(targetNodeId)}&status=in.(approved,denied)&decided_at=not.is.null&expires_at=gt.${encodeURIComponent(nowIso)}&select=${selectColumns}&order=decided_at.desc`,
      {
        method: "GET",
        accessToken: trimmedToken,
        expectJson: true,
      }
    );

    if (response.status === 401 || response.status === 403) {
      throw new HansonError(
        "UNAUTHORIZED",
        `Failed to pull cloud setting proposal decisions (HTTP ${response.status})`
      );
    }
    if (response.status === 400 || response.status === 404 || response.status === 201) {
      return [];
    }
    if (!response.ok) {
      throw new HansonError(
        "INTERNAL_ERROR",
        `Failed to pull cloud setting proposal decisions (HTTP ${response.status})`
      );
    }

    const parsedRows = PostgrestSettingProposalRowListSchema.safeParse(rawJson);
    if (!parsedRows.success) {
      throw new HansonError("VALIDATION_ERROR", "Unexpected setting proposal payload from cloud");
    }

    const decisions: CloudSettingProposalDecision[] = [];
    for (const row of parsedRows.data) {
      if (row.node_id !== configuredNodeId) {
        continue;
      }
      const parsed = CloudSettingProposalDecisionSchema.parse({
        id: row.id,
        nodeId: row.node_id,
        clientId: row.client_id,
        setting: row.setting,
        profileId: row.profile_id ?? null,
        requestedValue: row.requested_value,
        reason: sanitizeBoundedText(row.reason, 240, "Setting change proposal"),
        status: row.status,
        decidedAt: row.decided_at,
        expiresAt: row.expires_at,
      });
      if (Date.parse(parsed.expiresAt) > Date.now()) {
        decisions.push(parsed);
      }
    }

    return decisions;
  }

  /**
   * Pull 5-level deny-wins `policy_cascade_rules` for this operator and node.
   * Returns `[]` cleanly when the remote schema predates migration `0013` or a mock returns 201.
   */
  async pullPolicyCascadeRules(
    accessToken: string,
    nodeId?: string
  ): Promise<CloudCascadeRule[]> {
    if (this.config === null) {
      return [];
    }

    const configuredNodeId = this.requireConfiguredNodeId();
    const trimmedToken = accessToken.trim();
    if (trimmedToken.length === 0) {
      throw new HansonError("UNAUTHORIZED", "Operator access token is required for cloud sync");
    }

    const targetNodeId = nodeId ?? configuredNodeId;
    if (targetNodeId !== configuredNodeId) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Requested nodeId does not match configured HANSONHUB_CLOUD_NODE_ID"
      );
    }

    const selectColumns =
      "id,scope_level,node_id,profile_id,origin,action_category,tier,locked,note,updated_at,revoked_at";
    const { response, json: rawJson } = await this.request(
      `/rest/v1/policy_cascade_rules?or=(node_id.is.null,node_id.eq.${encodeURIComponent(targetNodeId)})&select=${selectColumns}&order=updated_at.asc`,
      {
        method: "GET",
        accessToken: trimmedToken,
        expectJson: true,
      }
    );

    if (response.status === 401 || response.status === 403) {
      throw new HansonError(
        "UNAUTHORIZED",
        `Failed to pull cloud policy cascade rules (HTTP ${response.status})`
      );
    }
    if (response.status === 400 || response.status === 404 || response.status === 201) {
      return [];
    }
    if (!response.ok) {
      throw new HansonError(
        "INTERNAL_ERROR",
        `Failed to pull cloud policy cascade rules (HTTP ${response.status})`
      );
    }

    const parsedRows = PostgrestCascadeRuleRowListSchema.safeParse(rawJson);
    if (!parsedRows.success) {
      throw new HansonError("VALIDATION_ERROR", "Unexpected policy cascade payload from cloud");
    }

    const rules: CloudCascadeRule[] = [];
    for (const row of parsedRows.data) {
      if (row.node_id !== null && row.node_id !== configuredNodeId) {
        continue;
      }
      rules.push(
        CloudCascadeRuleSchema.parse({
          id: row.id,
          scopeLevel: row.scope_level,
          nodeId: row.node_id,
          profileId: row.profile_id,
          origin: row.origin !== null ? parsePolicyOrigin(row.origin) : null,
          actionCategory: row.action_category,
          tier: row.tier,
          locked: row.locked,
          note: row.note !== undefined && row.note !== null ? row.note.slice(0, 200) : null,
          updatedAt: row.updated_at,
          revokedAt: row.revoked_at,
        })
      );
    }

    return rules;
  }

  /**
   * Push strictly sanitized local client metadata (`node_id`, `client_id`, `name`, `scope_mode`, `revoked_at`)
   * via `POST/node_clients` (`HC-15`). Never sends `token_hash` or bearer credentials.
   */
  async pushClients(
    accessToken: string,
    clients: readonly RawCloudClientInput[],
    nodeId?: string
  ): Promise<number> {
    if (this.config === null) {
      return 0;
    }

    const configuredNodeId = this.requireConfiguredNodeId();
    const trimmedToken = accessToken.trim();
    if (trimmedToken.length === 0) {
      throw new HansonError("UNAUTHORIZED", "Operator access token is required for cloud sync");
    }

    const targetNodeId = nodeId ?? configuredNodeId;
    if (targetNodeId !== configuredNodeId) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Requested nodeId does not match configured HANSONHUB_CLOUD_NODE_ID"
      );
    }

    const sanitized = buildSanitizedNodeClients(clients, targetNodeId, {
      limit: Math.max(clients.length, 1),
    });
    if (sanitized.length === 0) {
      return 0;
    }

    let uploaded = 0;
    for (const batch of chunkSnapshotItems(sanitized, 200)) {
      const { response } = await this.request("/rest/v1/node_clients?on_conflict=node_id,client_id", {
        method: "POST",
        accessToken: trimmedToken,
        prefer: "resolution=merge-duplicates,return=minimal",
        body: batch,
      });

      if (response.status === 401 || response.status === 403) {
        throw new HansonError(
          "UNAUTHORIZED",
          `Cloud control plane rejected credentials during node_clients sync (HTTP ${response.status})`
        );
      }
      if (response.status === 400 || response.status === 404) {
        return uploaded;
      }
      if (!response.ok) {
        throw new HansonError(
          "INTERNAL_ERROR",
          `Cloud control plane node_clients sync failed (HTTP ${response.status})`
        );
      }
      uploaded += batch.length;
    }

    return uploaded;
  }

  /**
   * Pull cloud-owned `node_clients` rows (`source = 'cloud'`) for the configured node so hosted
   * scope edits and client revocations reconcile down into local SQLite (`HC-15`).
   */
  async pullCloudClients(accessToken: string, nodeId?: string): Promise<CloudRemoteClient[]> {
    if (this.config === null) {
      return [];
    }

    const configuredNodeId = this.requireConfiguredNodeId();
    const trimmedToken = accessToken.trim();
    if (trimmedToken.length === 0) {
      throw new HansonError("UNAUTHORIZED", "Operator access token is required for cloud sync");
    }

    let targetNodeId = configuredNodeId;
    if (nodeId !== undefined) {
      const parsedNodeId = SafeIdentifierSchema.safeParse(nodeId);
      if (!parsedNodeId.success) {
        throw new HansonError("VALIDATION_ERROR", "Invalid nodeId for remote client pull");
      }
      targetNodeId = parsedNodeId.data;
    }
    if (targetNodeId !== configuredNodeId) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Requested nodeId does not match configured HANSONHUB_CLOUD_NODE_ID"
      );
    }

    const selectColumns = "node_id,client_id,name,scope_mode,source,revoked_at,updated_at";
    const { response, json: rawJson } = await this.request(
      `/rest/v1/node_clients?node_id=eq.${encodeURIComponent(targetNodeId)}&source=eq.cloud&select=${selectColumns}&order=updated_at.asc`,
      {
        method: "GET",
        accessToken: trimmedToken,
        expectJson: true,
      }
    );

    if (response.status === 401 || response.status === 403) {
      throw new HansonError(
        "UNAUTHORIZED",
        `Failed to pull cloud client controls (HTTP ${response.status})`
      );
    }
    if (response.status === 400 || response.status === 404 || response.status === 201) {
      return [];
    }
    if (!response.ok) {
      throw new HansonError(
        "INTERNAL_ERROR",
        `Failed to pull cloud client controls (HTTP ${response.status})`
      );
    }

    const parsedRows = PostgrestRemoteClientRowListSchema.safeParse(rawJson);
    if (!parsedRows.success) {
      throw new HansonError("VALIDATION_ERROR", "Unexpected cloud client controls payload from cloud");
    }

    const remoteClients: CloudRemoteClient[] = [];
    for (const row of parsedRows.data) {
      if (row.node_id !== configuredNodeId) {
        continue;
      }
      remoteClients.push(
        CloudRemoteClientSchema.parse({
          nodeId: row.node_id,
          clientId: row.client_id,
          ...(row.name ? { name: row.name } : {}),
          scopeMode: row.scope_mode,
          source: row.source,
          revokedAt: row.revoked_at ?? null,
          updatedAt: row.updated_at ?? null,
        })
      );
    }

    return remoteClients;
  }
}
