import { z } from "zod";
import { controlsSchema } from "../../contracts/controls";
import { SETTING_CHANGE_TARGETS } from "../../contracts/policy-cascade";
import {
  ActionCategorySchema,
  ActionRuleMapSchema,
  ApprovalDecisionSchema,
  CanonicalPermissionTierSchema,
  ClientScopeModeSchema,
  InteractModeSchema,
  ProposableActionCategorySchema,
} from "../../contracts/schemas";

/** Minimal returned row shape verifying a heartbeat PATCH matched an active node. */
export const PostgrestNodeHeartbeatRowListSchema = z.array(
  z.object({
    id: z.string(),
    status: z.enum(["online", "offline"]),
  })
);

/** Raw PostgREST row shape returned by `approval_requests` queries (no local `target_hash`). */
export const PostgrestApprovalRowSchema = z.object({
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

export const PostgrestApprovalRowListSchema = z.array(PostgrestApprovalRowSchema);

const LEGACY_CLOUD_ACTION_TYPES = new Set(["click", "fill", "type", "press", "select"]);

export function toLegacyCloudActionType(
  actionType: string
): "click" | "fill" | "type" | "press" | "select" {
  return LEGACY_CLOUD_ACTION_TYPES.has(actionType)
    ? (actionType as "click" | "fill" | "type" | "press" | "select")
    : "click";
}

/** Raw PostgREST row shape returned by remote `node_policies` queries (`source = 'cloud'`). */
export const PostgrestRemotePolicyRowSchema = z.object({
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

export const PostgrestRemotePolicyRowListSchema = z.array(PostgrestRemotePolicyRowSchema);

/** Raw PostgREST row shape returned by cloud-updated `node_profiles` queries (`settings_source = 'cloud'`). */
export const PostgrestRemoteProfileControlRowSchema = z.object({
  node_id: z.string(),
  profile_id: z.string(),
  display_name: z.string().nullable().optional(),
  auto_launch: z.boolean(),
  staging_enabled: z.boolean(),
  settings_source: z.literal("cloud"),
  updated_at: z.string().nullable().optional(),
});

export const PostgrestRemoteProfileControlRowListSchema = z.array(
  PostgrestRemoteProfileControlRowSchema
);

/** Raw PostgREST row shape returned by cloud-owned `node_clients` queries (`source = 'cloud'`). */
export const PostgrestRemoteClientRowSchema = z.object({
  node_id: z.string(),
  client_id: z.string(),
  name: z.string().nullable().optional(),
  scope_mode: ClientScopeModeSchema,
  source: z.literal("cloud"),
  revoked_at: z.string().nullable().optional(),
  updated_at: z.string().nullable().optional(),
});

export const PostgrestRemoteClientRowListSchema = z.array(PostgrestRemoteClientRowSchema);

export const RejectedProposalsSchema = z.object({
  rejected_policy_proposal_ids: z.array(z.string()).max(200).optional(),
  rejected_policy_proposals: z
    .array(
      z.object({
        id: z.string().nullable(),
        reason: z.string(),
      })
    )
    .max(200)
    .optional(),
});

export const PostgrestAccountPauseRowListSchema = z.array(
  z.object({
    nodes_paused: z.boolean(),
  })
);

/** Raw PostgREST row shape returned by `policy_change_requests` queries. */
export const PostgrestPolicyProposalRowSchema = z.object({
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

export const PostgrestPolicyProposalRowListSchema = z.array(PostgrestPolicyProposalRowSchema);

/** Raw PostgREST row shape returned by `setting_change_requests` queries. */
export const PostgrestSettingProposalRowSchema = z.object({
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

export const PostgrestSettingProposalRowListSchema = z.array(PostgrestSettingProposalRowSchema);

/** Raw PostgREST row shape returned by `policy_cascade_rules` queries. */
export const PostgrestCascadeRuleRowSchema = z.object({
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

export const PostgrestCascadeRuleRowListSchema = z.array(PostgrestCascadeRuleRowSchema);

export const AccountVaultBindingRowSchema = z.object({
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

export const AccountVaultBindingsWrapperSchema = z.object({
  bindings: z.array(AccountVaultBindingRowSchema),
  revoked_ids: z.array(z.string().min(1).max(128)).optional(),
  has_more: z.boolean().optional(),
});

export const AccountVaultBindingsPushAckSchema = z.object({
  upserted: z.number().int().nonnegative(),
  received: z.number().int().nonnegative().optional(),
  skipped_unchanged_or_revoked: z.number().int().nonnegative().optional(),
});

export const AccountVaultBindingsRevokeAckSchema = z.object({
  revoked: z.number().int().nonnegative(),
});

export const ControlsAckSchema = z.object({
  applied: z.literal(true),
});

export const ControlStateSchema = z.object({
  controls: controlsSchema,
  revision: z.number().int(),
  applied: z.number().int(),
});

export const HubControlsStateSchema = z.object({
  hub: controlsSchema.shape.hub,
  revision: z.number().int(),
});
