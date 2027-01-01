import {
  CloudPolicyProposalDecisionSchema,
  CloudSettingProposalDecisionSchema,
  type CloudPolicyProposalDecision,
  type CloudSettingProposalDecision,
} from "../../contracts/cloud";
import { parsePolicyOrigin } from "../../contracts/origin-scope";
import type {
  PolicyChangeRequestRecord,
  SettingChangeRequestRecord,
} from "../../contracts/policy-cascade";
import { HansonError } from "../../contracts/schemas";
import { isPairingToken } from "../config";
import {
  buildSanitizedPolicyChangeRequests,
  buildSanitizedSettingChangeRequests,
  chunkSnapshotItems,
  sanitizeBoundedText,
} from "../sanitizer";
import {
  PostgrestPolicyProposalRowListSchema,
  PostgrestSettingProposalRowListSchema,
  RejectedProposalsSchema,
} from "./schemas";
import {
  requireAccessToken,
  resolveValidatedTargetNodeId,
  type CloudHttpTransport,
} from "./transport";

async function uploadProposals<T extends { id: string }, R extends { id: string }>(
  transport: CloudHttpTransport,
  kind: "policy" | "setting",
  accessToken: string,
  proposals: readonly T[],
  nodeId: string | undefined,
  sanitize: (proposal: T, target: string) => R | undefined,
  reject?: (id: string, reason: string) => void
): Promise<number> {
  if (!transport.config) return 0;
  const target = transport.requireConfiguredNodeId();
  if (nodeId !== undefined && nodeId !== target) {
    throw new HansonError("VALIDATION_ERROR", "Node mismatch");
  }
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
    const { response, json } = await transport.request(`/rest/v1/${table}?on_conflict=id`, {
      method: "POST",
      accessToken: token,
      body: rows,
      expectJson: paired && kind === "policy",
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
    if (
      paired &&
      kind === "policy" &&
      json !== undefined &&
      !(Array.isArray(json) && !json.length)
    ) {
      const result = RejectedProposalsSchema.safeParse(json);
      if (!result.success) throw new HansonError("VALIDATION_ERROR", "Invalid proposal response");
      for (const { id, reason } of result.data.rejected_policy_proposals ?? []) {
        if (id && ids.delete(id)) {
          quarantine(id, reason === "invalid_origin" ? reason : "invalid_row");
        }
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
export async function pushPolicyChangeRequests(
  transport: CloudHttpTransport,
  accessToken: string,
  proposals: readonly PolicyChangeRequestRecord[],
  nodeId?: string,
  nowMs?: number,
  reject?: (id: string, reason: string) => void
): Promise<number> {
  return uploadProposals(
    transport,
    "policy",
    accessToken,
    proposals,
    nodeId,
    (proposal, target) => buildSanitizedPolicyChangeRequests([proposal], target, { nowMs })[0],
    reject
  );
}

/**
 * Pull decided (`approved` / `denied`) policy change proposals from `policy_change_requests`.
 * Returns `[]` cleanly when the remote schema predates migration `0013` or a mock returns 201.
 */
export async function pullPolicyProposalDecisions(
  transport: CloudHttpTransport,
  accessToken: string,
  nodeId?: string
): Promise<CloudPolicyProposalDecision[]> {
  if (transport.config === null) {
    return [];
  }

  const configuredNodeId = transport.requireConfiguredNodeId();
  const trimmedToken = requireAccessToken(accessToken);
  const targetNodeId = resolveValidatedTargetNodeId(
    configuredNodeId,
    nodeId,
    "policy proposal decision pull"
  );

  const nowIso = new Date().toISOString();
  const selectColumns =
    "id,node_id,client_id,profile_id,origin,action_category,requested_tier,decided_tier,reason,status,decided_at,expires_at";
  const { response, json: rawJson } = await transport.request(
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
export async function pushSettingChangeRequests(
  transport: CloudHttpTransport,
  accessToken: string,
  proposals: readonly SettingChangeRequestRecord[],
  nodeId?: string,
  nowMs?: number,
  reject?: (id: string, reason: string) => void
): Promise<number> {
  return uploadProposals(
    transport,
    "setting",
    accessToken,
    proposals,
    nodeId,
    (proposal, target) => buildSanitizedSettingChangeRequests([proposal], target, { nowMs })[0],
    reject
  );
}

/**
 * Pull decided (`approved` / `denied`) setting change proposals from `setting_change_requests`.
 * Returns `[]` cleanly when the remote schema predates migration `0015` or a mock returns 201.
 */
export async function pullSettingProposalDecisions(
  transport: CloudHttpTransport,
  accessToken: string,
  nodeId?: string
): Promise<CloudSettingProposalDecision[]> {
  if (transport.config === null) {
    return [];
  }

  const configuredNodeId = transport.requireConfiguredNodeId();
  const trimmedToken = requireAccessToken(accessToken);
  const targetNodeId = resolveValidatedTargetNodeId(
    configuredNodeId,
    nodeId,
    "setting proposal decision pull"
  );

  const nowIso = new Date().toISOString();
  const selectColumns =
    "id,node_id,client_id,setting,profile_id,requested_value,reason,status,decided_at,expires_at";
  const { response, json: rawJson } = await transport.request(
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
