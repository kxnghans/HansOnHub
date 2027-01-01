import {
  CLOUD_TARGET_SUMMARY_MAX_CHARS,
  ApprovalActionTypeSchema,
  CloudApprovalDecisionSchema,
  CloudCascadeRuleSchema,
  CloudRemotePolicySchema,
  CloudRemoteProfileControlSchema,
  type CloudApprovalDecision,
  type CloudCascadeRule,
  type CloudRemotePolicy,
  type CloudRemoteProfileControl,
} from "../../contracts/cloud";
import { parsePolicyOrigin } from "../../contracts/origin-scope";
import { HansonError, parseCanonicalOrigin } from "../../contracts/schemas";
import { buildCloudApprovalSummary, sanitizeBoundedText } from "../sanitizer";
import {
  PostgrestApprovalRowListSchema,
  PostgrestCascadeRuleRowListSchema,
  PostgrestRemotePolicyRowListSchema,
  PostgrestRemoteProfileControlRowListSchema,
} from "./schemas";
import {
  requireAccessToken,
  resolveValidatedTargetNodeId,
  type CloudHttpTransport,
} from "./transport";

/**
 * Pull unexpired, timestamped (`approved` or `denied`) write approvals for the configured node.
 * Returns an empty list with ZERO network calls in Guest Mode.
 */
export async function pullApprovalDecisions(
  transport: CloudHttpTransport,
  accessToken: string,
  nodeId?: string
): Promise<CloudApprovalDecision[]> {
  if (transport.config === null) {
    return [];
  }

  const configuredNodeId = transport.requireConfiguredNodeId();
  const trimmedToken = requireAccessToken(accessToken);
  const targetNodeId = resolveValidatedTargetNodeId(
    configuredNodeId,
    nodeId,
    "approval decision pull",
    { parseIdentifier: true }
  );

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const selectColumns =
    "id,node_id,client_id,profile_id,origin,action_type,target_summary,status,decided_at,expires_at";
  const { response, json: rawJson } = await transport.request(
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
 * Pull cloud-managed origin policies (`source = 'cloud'`) for the configured node so grants
 * and revocations made in Beta Console reconcile down into local SQLite.
 * Returns an empty list with ZERO network calls in Guest Mode.
 */
export async function pullRemotePolicies(
  transport: CloudHttpTransport,
  accessToken: string,
  nodeId?: string
): Promise<CloudRemotePolicy[]> {
  if (transport.config === null) {
    return [];
  }

  const configuredNodeId = transport.requireConfiguredNodeId();
  const trimmedToken = requireAccessToken(accessToken);
  const targetNodeId = resolveValidatedTargetNodeId(
    configuredNodeId,
    nodeId,
    "remote policy pull",
    { parseIdentifier: true }
  );

  const selectColumns =
    "id,node_id,client_id,profile_id,origin,read_allowed,interact_mode,action_rules,granted_by,expires_at,revoked_at,source,updated_at";
  const { response, json: rawJson } = await transport.request(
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
export async function pullRemoteProfileControls(
  transport: CloudHttpTransport,
  accessToken: string,
  nodeId?: string
): Promise<CloudRemoteProfileControl[]> {
  if (transport.config === null) {
    return [];
  }

  const configuredNodeId = transport.requireConfiguredNodeId();
  const trimmedToken = requireAccessToken(accessToken);
  const targetNodeId = resolveValidatedTargetNodeId(
    configuredNodeId,
    nodeId,
    "remote profile controls pull",
    { parseIdentifier: true }
  );

  const selectColumns =
    "node_id,profile_id,display_name,auto_launch,staging_enabled,settings_source,updated_at";
  const { response, json: rawJson } = await transport.request(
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
 * Pull 5-level deny-wins `policy_cascade_rules` for this operator and node.
 * Returns `[]` cleanly when the remote schema predates migration `0013` or a mock returns 201.
 */
export async function pullPolicyCascadeRules(
  transport: CloudHttpTransport,
  accessToken: string,
  nodeId?: string
): Promise<CloudCascadeRule[]> {
  if (transport.config === null) {
    return [];
  }

  const configuredNodeId = transport.requireConfiguredNodeId();
  const trimmedToken = requireAccessToken(accessToken);
  const targetNodeId = resolveValidatedTargetNodeId(
    configuredNodeId,
    nodeId,
    "policy cascade rules pull"
  );

  const selectColumns =
    "id,scope_level,node_id,profile_id,origin,action_category,tier,locked,note,updated_at,revoked_at";
  const { response, json: rawJson } = await transport.request(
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
