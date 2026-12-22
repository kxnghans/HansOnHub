import { createHash } from "node:crypto";
import { parsePolicyOrigin } from "../../contracts/origin-scope";
import { ActionRuleMapSchema } from "../../contracts/schemas";
import type {
  ActionRuleMap,
  ApprovalStatus,
  AuditDecision,
  AuditLogRecord,
  ClientRecord,
  ClientScopeMode,
  InteractActionType,
  InteractMode,
  OriginPolicyRecord,
  ProfileBrowseMode,
  ProfileRecord,
  WriteApprovalRecord,
} from "../../contracts/types";
import { redactSensitiveValue } from "../redaction";

export const DEFAULT_APPROVAL_TTL_SECONDS = 300;
export const MAX_APPROVAL_TTL_SECONDS = 86_400;
export const MAX_TARGET_SUMMARY_LENGTH = 240;
export const MAX_AUDIT_FIELD_LENGTH = 128;
export const TOKEN_PREFIX_SEGMENT = "hsn_";
export const TOKEN_RANDOM_BYTES = 32;
export const TOKEN_DISPLAY_PREFIX_LENGTH = 12;

export const DATA_BOUNDARY_NOTE =
  "Local control metadata only. Browser session cookies, plaintext client tokens, token hashes, " +
  "vault credentials, full URL paths/queries, page content, screenshots, and form inputs are excluded.";

export interface ProfileRow {
  id: string;
  name: string;
  user_data_dir: string;
  created_at: string;
  updated_at: string;
  auto_launch: number;
  is_protected: number;
  browse_mode: ProfileBrowseMode;
  staging_enabled: number;
  unmanaged: number;
  cdp_url: string | null;
  profile_directory: string | null;
  browser_kind: ProfileRecord["browserKind"] | null;
  browser_path: string | null;
}

export interface ClientRow {
  id: string;
  name: string;
  token_prefix: string;
  created_at: string;
  revoked_at: string | null;
  scope_mode: ClientScopeMode;
}

export interface ClientAuthRow extends ClientRow {
  token_hash: string;
}

export interface OriginPolicyRow {
  id: string;
  client_id: string;
  profile_id: string;
  origin: string;
  read_allowed: number;
  interact_mode: InteractMode;
  granted_by: "operator" | "agent";
  action_rules_json: string;
  created_at: string;
  updated_at: string;
  expires_at: string | null;
  revoked_at: string | null;
}

export interface WriteApprovalRow {
  id: string;
  client_id: string;
  profile_id: string;
  origin: string;
  action_type: InteractActionType;
  target_summary: string;
  target_hash: string;
  status: ApprovalStatus;
  created_at: string;
  expires_at: string;
  decided_at: string | null;
  consumed_at: string | null;
}

export interface AuditLogRow {
  id: string;
  ts: string;
  client_id: string | null;
  profile_id: string | null;
  action: string;
  origin: string | null;
  decision: AuditDecision;
  reason_code: string;
}

export interface NodeSettingsRow {
  telemetry_enabled: number;
  keep_awake: number;
  paused: number;
  remote_paused: number;
  agent_auto_approve: number;
  agent_auto_approve_expires_at: string | null;
  headless_mode: number;
  default_action_rules_json: string;
  updated_at: string;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("hex");
}

/** Generate a cryptographically strong bearer token with the `hsn_` prefix. */
export function generateClientToken(): string {
  const bytes = new Uint8Array(TOKEN_RANDOM_BYTES);
  crypto.getRandomValues(bytes);
  const encoded = Buffer.from(bytes).toString("base64url");
  return `${TOKEN_PREFIX_SEGMENT}${encoded}`;
}

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function safeOriginOrNull(rawOrigin: string | null | undefined): string | null {
  if (!rawOrigin || !rawOrigin.trim()) {
    return null;
  }
  try {
    return parsePolicyOrigin(rawOrigin);
  } catch {
    return null;
  }
}

export function sanitizeAuditField(value: string, fallback: string): string {
  const scrubbed = redactSensitiveValue(value).trim();
  if (!scrubbed) {
    return fallback;
  }
  return scrubbed.slice(0, MAX_AUDIT_FIELD_LENGTH);
}

export function parseActionRulesJson(raw: string | null | undefined): ActionRuleMap {
  if (!raw || raw.trim() === "" || raw.trim() === "{}") {
    return {};
  }
  try {
    const parsed = ActionRuleMapSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : {};
  } catch {
    return {};
  }
}

export function mapProfileRow(row: ProfileRow): ProfileRecord {
  return {
    id: row.id,
    name: row.name,
    userDataDir: row.user_data_dir,
    profileDirectory: row.profile_directory ?? undefined,
    browserKind: row.browser_kind ?? undefined,
    browserPath: row.browser_path ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    autoLaunch: row.auto_launch === 1,
    isProtected: row.is_protected === 1,
    browseMode: row.browse_mode,
    stagingEnabled: row.staging_enabled === 1,
    unmanaged: row.unmanaged === 1,
    cdpUrl: row.cdp_url,
  };
}

export function mapClientRow(row: ClientRow): ClientRecord {
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.token_prefix,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
    scopeMode: row.scope_mode,
  };
}

export function mapPolicyRow(row: OriginPolicyRow): OriginPolicyRecord {
  return {
    id: row.id,
    clientId: row.client_id,
    profileId: row.profile_id,
    origin: row.origin,
    readAllowed: row.read_allowed === 1,
    interactMode: row.interact_mode,
    grantedBy: row.granted_by,
    actionRules: parseActionRulesJson(row.action_rules_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
  };
}

export function mapApprovalRow(row: WriteApprovalRow): WriteApprovalRecord {
  return {
    id: row.id,
    clientId: row.client_id,
    profileId: row.profile_id,
    origin: row.origin,
    actionType: row.action_type,
    targetSummary: row.target_summary,
    targetHash: row.target_hash,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    decidedAt: row.decided_at,
    consumedAt: row.consumed_at,
  };
}

export function mapAuditRow(row: AuditLogRow): AuditLogRecord {
  return {
    id: row.id,
    ts: row.ts,
    clientId: row.client_id,
    profileId: row.profile_id,
    action: row.action,
    origin: row.origin,
    decision: row.decision,
    reasonCode: row.reason_code,
  };
}
