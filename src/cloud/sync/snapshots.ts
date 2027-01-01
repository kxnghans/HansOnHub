import { SNAPSHOT_LIMITS, type CloudMetadataSnapshot } from "../../contracts/cloud";
import { HansonError } from "../../contracts/schemas";
import { isPairingToken } from "../config";
import {
  buildPaginatedCloudSnapshots,
  sanitizeControlPlaneSnapshot,
  type RawControlPlaneSnapshotInput,
} from "../sanitizer";
import {
  PostgrestNodeHeartbeatRowListSchema,
  toLegacyCloudActionType,
} from "./schemas";
import {
  assertCloudResponseOk,
  formatRedactedError,
  requireAccessToken,
  type CloudHttpTransport,
} from "./transport";
import type {
  HeartbeatSnapshotInput,
  PushSnapshotResult,
  RawHeartbeatInput,
} from "./types";

/**
 * Build the strictly allowlisted non-secret `vault_health` payload for `PATCH/nodes`
 * when migration `0028` (`notifications_v2`) is advertised by the endpoint.
 */
function buildVaultHealthPayload(
  transport: CloudHttpTransport,
  snapshot: Pick<CloudMetadataSnapshot, "detectedVaults" | "detectedPayments">
): {
  detected_vaults?: CloudMetadataSnapshot["detectedVaults"];
  detected_payments?: CloudMetadataSnapshot["detectedPayments"];
} | null {
  if (!transport.capabilities.supportsNotificationsV2) {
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
async function sendNodeHeartbeat(
  transport: CloudHttpTransport,
  trimmedToken: string,
  snapshot: HeartbeatSnapshotInput
): Promise<void> {
  const heartbeatStatus = snapshot.status === "offline" ? "offline" : "online";
  const vaultHealth = isPairingToken(trimmedToken)
    ? buildVaultHealthPayload(transport, snapshot)
    : null;
  const { response: nodeRes, json: nodeJson } = await transport.request(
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
  assertCloudResponseOk(nodeRes, "nodes");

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
export async function pushNodeHeartbeat(
  transport: CloudHttpTransport,
  accessToken: string,
  rawInput: RawHeartbeatInput
): Promise<{ synced: boolean; skipped: boolean; syncedAt: string | null }> {
  if (transport.config === null) {
    return { synced: false, skipped: true, syncedAt: null };
  }
  const configuredNodeId = transport.requireConfiguredNodeId();
  const trimmedToken = requireAccessToken(accessToken);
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
  await sendNodeHeartbeat(transport, trimmedToken, snapshot);
  return { synced: true, skipped: false, syncedAt: snapshot.syncedAt };
}

/**
 * Sanitize and push node metadata, profile health, policies, approvals, and minimal
 * audit rows to Supabase PostgREST. No-ops with zero network calls in Guest Mode.
 */
export async function pushMetadataSnapshot(
  transport: CloudHttpTransport,
  accessToken: string,
  rawSnapshot: RawControlPlaneSnapshotInput
): Promise<PushSnapshotResult> {
  if (transport.config === null) {
    return {
      synced: false,
      skipped: true,
      mode: "guest",
      syncedAt: null,
      counts: { profiles: 0, policies: 0, approvals: 0, auditEvents: 0 },
    };
  }

  const configuredNodeId = transport.requireConfiguredNodeId();
  const trimmedToken = requireAccessToken(accessToken);

  // Always sanitize through the strict data-boundary firewall before any outbound call.
  const snapshot: CloudMetadataSnapshot = sanitizeControlPlaneSnapshot(rawSnapshot);
  if (snapshot.nodeId !== configuredNodeId) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Snapshot nodeId does not match configured HANSONHUB_CLOUD_NODE_ID"
    );
  }

  const caps = transport.capabilities;

  // 1. Heartbeat active node only (never reactivates a revoked node or touches pairing_token_hash).
  await sendNodeHeartbeat(transport, trimmedToken, snapshot);

  // Finish all parent pages before uploading dependent grants and approvals. Validate
  // each overflow page with the same sanitizer and keep only one extra page in memory.
  function* pages<K extends keyof typeof SNAPSHOT_LIMITS>(
    key: K
  ): Generator<CloudMetadataSnapshot[K]> {
    if (snapshot[key].length) yield snapshot[key];
    const rows = rawSnapshot[key];
    const limit: number = SNAPSHOT_LIMITS[key];
    if (!rows) return;
    for (let offset = limit; offset < rows.length; offset += limit) {
      yield sanitizeControlPlaneSnapshot({
        ...rawSnapshot,
        profiles: [],
        policies: [],
        approvals: [],
        blockedOrigins: [],
        auditEvents: [],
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
      ...(caps.supportsPortalMetadata ? { is_protected: profile.isProtected ?? null } : {}),
      ...(caps.supportsProfileRuntimeState && profile.runtimeState
        ? { runtime_state: profile.runtimeState }
        : {}),
      ...(caps.supportsRuntimeStreamMetadata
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
    const { response: profilesRes } = await transport.request(
      "/rest/v1/node_profiles?on_conflict=node_id,profile_id",
      {
        method: "POST",
        accessToken: trimmedToken,
        prefer: "resolution=merge-duplicates,return=minimal",
        body: profileRows,
      }
    );
    assertCloudResponseOk(profilesRes, "node_profiles");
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
    const { response: policiesRes } = await transport.request(
      "/rest/v1/node_policies?on_conflict=id",
      {
        method: "POST",
        accessToken: trimmedToken,
        prefer: "resolution=merge-duplicates,return=minimal",
        body: policyRows,
      }
    );
    assertCloudResponseOk(policiesRes, "node_policies");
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
      action_type: caps.supportsNotificationsV2
        ? approval.actionType
        : toLegacyCloudActionType(approval.actionType),
      ...(caps.supportsNotificationsV2 ? { challenge_kind: "action" } : {}),
      target_summary: approval.targetSummary,
      status: approval.status,
      expires_at: approval.expiresAt,
      decided_at: approval.decidedAt,
    }));
    const { response: approvalsRes } = await transport.request(
      "/rest/v1/approval_requests?on_conflict=id",
      {
        method: "POST",
        accessToken: trimmedToken,
        prefer: "resolution=ignore-duplicates,return=minimal",
        body: approvalRows,
      }
    );
    assertCloudResponseOk(approvalsRes, "approval_requests");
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
      decision:
        event.decision === "pending_approval" && !caps.supportsPortalMetadata
          ? "deny"
          : event.decision,
      reason_code: event.reasonCode,
    }));
    const { response: auditRes } = await transport.request(
      "/rest/v1/audit_events?on_conflict=node_id,local_event_id",
      {
        method: "POST",
        accessToken: trimmedToken,
        prefer: "resolution=ignore-duplicates,return=minimal",
        body: auditRows,
      }
    );
    assertCloudResponseOk(auditRes, "audit_events");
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
    const { response: blockedRes } = await transport.request(
      "/rest/v1/node_blocked_origins?on_conflict=node_id,client_id,profile_id,origin",
      {
        method: "POST",
        accessToken: trimmedToken,
        prefer: "resolution=merge-duplicates,return=minimal",
        body: blockedRows,
      }
    );
    assertCloudResponseOk(blockedRes, "node_blocked_origins");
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
export async function pushPaginatedMetadataSnapshots(
  transport: CloudHttpTransport,
  accessToken: string,
  rawSnapshot: RawControlPlaneSnapshotInput,
  options?: { snapshotSeq?: number }
): Promise<PushSnapshotResult> {
  const emptyCounts = { profiles: 0, policies: 0, approvals: 0, auditEvents: 0 };
  if (transport.config === null) {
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
    lastResult = await pushMetadataSnapshot(transport, accessToken, page);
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
  if (transport.capabilities.supportsProfileSyncPrune && isPairingToken(accessToken.trim())) {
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
      const { response: pruneRes, json: pruneJson } = await transport.request(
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
        transport.config.supabaseAnonKey,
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
