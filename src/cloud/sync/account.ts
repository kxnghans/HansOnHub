import { z } from "zod";
import { CloudRemoteClientSchema, type CloudRemoteClient } from "../../contracts/cloud";
import { HansonError } from "../../contracts/schemas";
import { isPairingToken } from "../config";
import {
  buildSanitizedNodeClients,
  chunkSnapshotItems,
  type RawCloudClientInput,
} from "../sanitizer";
import {
  ControlStateSchema,
  ControlsAckSchema,
  HubControlsStateSchema,
  PostgrestAccountPauseRowListSchema,
  PostgrestRemoteClientRowListSchema,
} from "./schemas";
import {
  requireAccessToken,
  resolveValidatedTargetNodeId,
  type CloudHttpTransport,
} from "./transport";
import type { AccountSyncStateResult } from "./types";

/**
 * Pull the operator's global `nodes_paused` kill switch, pairing expiry, and node `keep_awake`
 * state from `operator_accounts` / `sync_paired_node`.
 * Returns nulls with ZERO network calls in Guest Mode, or when the remote schema predates `0004`.
 */
export async function pullAccountSyncState(
  transport: CloudHttpTransport,
  accessToken: string
): Promise<AccountSyncStateResult> {
  if (transport.config === null) {
    return { nodesPaused: null, pairingTokenExpiresAt: null, keepAwake: null };
  }

  const trimmedToken = requireAccessToken(accessToken);

  let { response, json: rawJson } = await transport.request(
    "/rest/v1/operator_accounts?select=nodes_paused,hub_agent_auto_approve,hub_agent_auto_approve_expires_at,hub_headless_mode&limit=1",
    {
      method: "GET",
      accessToken: trimmedToken,
      expectJson: true,
    }
  );

  // Fallback for pre-0020/pre-0019 databases so staggered deploys never stop reconciling controls.
  if (response.status === 400) {
    ({ response, json: rawJson } = await transport.request(
      "/rest/v1/operator_accounts?select=nodes_paused,hub_agent_auto_approve,hub_agent_auto_approve_expires_at&limit=1",
      {
        method: "GET",
        accessToken: trimmedToken,
        expectJson: true,
      }
    ));
  }
  if (response.status === 400) {
    ({ response, json: rawJson } = await transport.request(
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
  const expiry = z.iso
    .datetime({ offset: true })
    .nullable()
    .safeParse(firstRaw?.hub_agent_auto_approve_expires_at);
  const keepAwake = typeof firstRaw?.keep_awake === "boolean" ? firstRaw.keep_awake : null;
  const paired = isPairingToken(trimmedToken);
  const caps = transport.capabilities;
  caps.supportsPortalMetadata = paired && firstRaw?.portal_metadata === true;
  caps.supportsProfileSyncPrune = paired && firstRaw?.profile_sync_prune === true;
  caps.supportsAccountVaultBindings = paired && firstRaw?.account_vault_bindings === true;
  caps.supportsAccountVaultBindingsV2 = paired && firstRaw?.account_vault_bindings_v2 === true;
  caps.supportsNotificationsV2 = paired && firstRaw?.notifications_v2 === true;
  caps.supportsProfileRuntimeState = paired && firstRaw?.profile_runtime_state === true;
  caps.supportsRuntimeStreamMetadata = paired && firstRaw?.runtime_stream_metadata === true;

  const profileSyncSeq =
    typeof firstRaw?.profile_sync_seq === "number" &&
    Number.isSafeInteger(firstRaw.profile_sync_seq) &&
    firstRaw.profile_sync_seq >= 0
      ? firstRaw.profile_sync_seq
      : undefined;
  const headlessMode =
    typeof firstRaw?.hub_headless_mode === "boolean" ? firstRaw.hub_headless_mode : undefined;

  const state = ControlStateSchema.safeParse(firstRaw?.control_state);
  const hubOnlyRaw = firstRaw?.hub_controls_state;
  const hubOnlyParsed =
    hubOnlyRaw && typeof hubOnlyRaw === "object"
      ? HubControlsStateSchema.safeParse(hubOnlyRaw)
      : null;
  return {
    ...(state.success ? { controlState: state.data } : {}),
    ...(hubOnlyParsed?.success ? { hubControlsState: hubOnlyParsed.data } : {}),
    nodesPaused: parsedRows.data[0]?.nodes_paused ?? null,
    agentAutoApprove: firstRaw?.hub_agent_auto_approve === true && expiry.success,
    agentAutoApproveExpiresAt: expiry.success ? expiry.data : null,
    headlessMode,
    pairingTokenExpiresAt,
    keepAwake,
    accountVaultBindingsV2: caps.supportsAccountVaultBindingsV2,
    ...(profileSyncSeq !== undefined ? { profileSyncSeq } : {}),
  };
}

export async function acknowledgeControls(
  transport: CloudHttpTransport,
  accessToken: string,
  revision: number
): Promise<void> {
  const { response, json } = await transport.request("/rest/v1/controls_ack", {
    method: "POST",
    accessToken,
    body: { revision },
    expectJson: true,
  });
  if (!response.ok || !ControlsAckSchema.safeParse(json).success) {
    throw new HansonError("INTERNAL_ERROR", "Control revision changed during sync");
  }
}

/**
 * Request sliding-window rotation for a paired node secret when `< 7 days` remain (migration `0011`).
 * No-op for legacy operator JWTs or Guest Mode.
 */
export async function rotatePairingSecret(
  transport: CloudHttpTransport,
  pairingSecret: string
): Promise<{ rotated: boolean; relaySecret?: string; expiresAt?: string } | null> {
  if (transport.config === null || !isPairingToken(pairingSecret.trim())) {
    return null;
  }

  const { response, json: rawJson } = await transport.request("/rest/v1/rotate_pairing_secret", {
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

/**
 * Push strictly sanitized local client metadata (`node_id`, `client_id`, `name`, `scope_mode`, `revoked_at`)
 * via `POST/node_clients` (`HC-15`). Never sends `token_hash` or bearer credentials.
 */
export async function pushClients(
  transport: CloudHttpTransport,
  accessToken: string,
  clients: readonly RawCloudClientInput[],
  nodeId?: string
): Promise<number> {
  if (transport.config === null) {
    return 0;
  }

  const configuredNodeId = transport.requireConfiguredNodeId();
  const trimmedToken = requireAccessToken(accessToken);
  const targetNodeId = resolveValidatedTargetNodeId(
    configuredNodeId,
    nodeId,
    "node_clients push"
  );

  const sanitized = buildSanitizedNodeClients(clients, targetNodeId, {
    limit: Math.max(clients.length, 1),
  });
  if (sanitized.length === 0) {
    return 0;
  }

  let uploaded = 0;
  for (const batch of chunkSnapshotItems(sanitized, 200)) {
    const { response } = await transport.request(
      "/rest/v1/node_clients?on_conflict=node_id,client_id",
      {
        method: "POST",
        accessToken: trimmedToken,
        prefer: "resolution=merge-duplicates,return=minimal",
        body: batch,
      }
    );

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
export async function pullCloudClients(
  transport: CloudHttpTransport,
  accessToken: string,
  nodeId?: string
): Promise<CloudRemoteClient[]> {
  if (transport.config === null) {
    return [];
  }

  const configuredNodeId = transport.requireConfiguredNodeId();
  const trimmedToken = requireAccessToken(accessToken);
  const targetNodeId = resolveValidatedTargetNodeId(
    configuredNodeId,
    nodeId,
    "remote client pull",
    { parseIdentifier: true }
  );

  const selectColumns = "node_id,client_id,name,scope_mode,source,revoked_at,updated_at";
  const { response, json: rawJson } = await transport.request(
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
    throw new HansonError(
      "VALIDATION_ERROR",
      "Unexpected cloud client controls payload from cloud"
    );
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
