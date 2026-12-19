import { presetAllows } from "../contracts/presets";
import { resolveControls } from "../contracts/controls";
import type { BlockedOriginSummary } from "../contracts/types";
import { ControlStore } from "./controls";
import { Recovery } from "./recovery";
import type { Database } from "bun:sqlite";
import { createHash, timingSafeEqual } from "node:crypto";
import type {
  AppendAuditParams,
  CreateApprovalParams,
  CreateProfileParams,
  GrantPolicyParams,
  IStateStore,
  UpdatePolicyTierParams,
  UpdateProfileParams,
} from "../contracts/interfaces";
import {
  ActionRuleMapSchema,
  ClientScopeModeSchema,
  DisplayNameSchema,
  HansonError,
  InteractActionTypeSchema,
  InteractModeSchema,
  ProfileBrowseModeSchema,
  SafeIdentifierSchema,
  parseCanonicalOrigin,
  parseLoopbackCdpUrl,
} from "../contracts/schemas";
import { evaluatePolicyCascade } from "../contracts/policy-cascade";
import { matchesPolicyOrigin, parsePolicyOrigin } from "../contracts/origin-scope";
import type {
  PolicyCascadeLevel,
  PolicyCascadeRule,
  PolicyChangeRequestRecord,
  PolicyChangeRequestStatus,
  SettingChangeRequestRecord,
  SettingChangeTarget,
} from "../contracts/policy-cascade";
import type {
  ActionCategory,
  ActionRuleMap,
  ApprovalStatus,
  AuditDecision,
  AuditLogRecord,
  ClientRecord,
  ClientScopeMode,
  CreatedClientResult,
  InteractActionType,
  InteractMode,
  NodeSettings,
  OriginPolicyRecord,
  PermissionTier,
  PrivacyExport,
  ProfileBrowseMode,
  ProfileRecord,
  WriteApprovalRecord,
} from "../contracts/types";
import { openDatabase } from "./db";
import { redactSensitiveValue } from "./redaction";

const DEFAULT_APPROVAL_TTL_SECONDS = 300;
const MAX_APPROVAL_TTL_SECONDS = 86_400;
const MAX_TARGET_SUMMARY_LENGTH = 240;
const MAX_AUDIT_FIELD_LENGTH = 128;
const TOKEN_PREFIX_SEGMENT = "hsn_";
const TOKEN_RANDOM_BYTES = 32;
const TOKEN_DISPLAY_PREFIX_LENGTH = 12;

const DATA_BOUNDARY_NOTE =
  "Local control metadata only. Browser session cookies, plaintext client tokens, token hashes, " +
  "vault credentials, full URL paths/queries, page content, screenshots, and form inputs are excluded.";

interface ProfileRow {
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

interface ClientRow {
  id: string;
  name: string;
  token_prefix: string;
  created_at: string;
  revoked_at: string | null;
  scope_mode: ClientScopeMode;
}

interface ClientAuthRow extends ClientRow {
  token_hash: string;
}

interface OriginPolicyRow {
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

interface WriteApprovalRow {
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

interface AuditLogRow {
  id: string;
  ts: string;
  client_id: string | null;
  profile_id: string | null;
  action: string;
  origin: string | null;
  decision: AuditDecision;
  reason_code: string;
}

interface NodeSettingsRow {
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

function nowIso(): string {
  return new Date().toISOString();
}

function randomHex(byteCount: number): string {
  const bytes = new Uint8Array(byteCount);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("hex");
}

/** Generate a cryptographically strong bearer token with the `hsn_` prefix. */
function generateClientToken(): string {
  const bytes = new Uint8Array(TOKEN_RANDOM_BYTES);
  crypto.getRandomValues(bytes);
  const encoded = Buffer.from(bytes).toString("base64url");
  return `${TOKEN_PREFIX_SEGMENT}${encoded}`;
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function safeOriginOrNull(rawOrigin: string | null | undefined): string | null {
  if (!rawOrigin || !rawOrigin.trim()) {
    return null;
  }
  try {
    return parsePolicyOrigin(rawOrigin);
  } catch {
    return null;
  }
}

function sanitizeAuditField(value: string, fallback: string): string {
  const scrubbed = redactSensitiveValue(value).trim();
  if (!scrubbed) {
    return fallback;
  }
  return scrubbed.slice(0, MAX_AUDIT_FIELD_LENGTH);
}

function parseActionRulesJson(raw: string | null | undefined): ActionRuleMap {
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

function mapProfileRow(row: ProfileRow): ProfileRecord {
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

function mapClientRow(row: ClientRow): ClientRecord {
  return {
    id: row.id,
    name: row.name,
    tokenPrefix: row.token_prefix,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
    scopeMode: row.scope_mode,
  };
}

function mapPolicyRow(row: OriginPolicyRow): OriginPolicyRecord {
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

function mapApprovalRow(row: WriteApprovalRow): WriteApprovalRecord {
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

function mapAuditRow(row: AuditLogRow): AuditLogRecord {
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

/**
 * SQLite-backed implementation of IStateStore for local control metadata.
 * Enforces hashed-only client credentials, atomic single-use write approvals,
 * and strict minimal-metadata audit hygiene.
 */
export class SqliteStateStore implements IStateStore {
  readonly recovery: Recovery;
  readonly controls: ControlStore;
  private readonly db: Database;

  constructor(dbPath: string) {
    this.db = openDatabase(dbPath);
    this.recovery = new Recovery(this.db);
    this.db.exec(`CREATE TABLE IF NOT EXISTS companion_presets(
      policy TEXT REFERENCES origin_policies(id) ON DELETE CASCADE, version TEXT, preset TEXT,
      PRIMARY KEY(policy,preset));
      CREATE TABLE IF NOT EXISTS blocked_origins(
      client TEXT REFERENCES clients(id) ON DELETE CASCADE, profile TEXT REFERENCES profiles(id) ON DELETE CASCADE,
      origin TEXT, seen TEXT, summary TEXT, PRIMARY KEY(client,profile,origin))`);
    this.controls = new ControlStore(this.db);
    this.db.exec("CREATE TABLE IF NOT EXISTS workflows(policy TEXT, version TEXT, origin TEXT, target TEXT, PRIMARY KEY(policy,origin,target))");
  }

  public close(): void {
    this.db.close();
  }

  public loadBlocked(since: string): BlockedOriginSummary[] {
    this.db.run("DELETE FROM blocked_origins WHERE seen < ?", [since]);
    return this.db.query<{summary:string}, []>("SELECT summary FROM blocked_origins ORDER BY seen").all()
      .map(row => JSON.parse(row.summary));
  }

  public saveBlocked(entry: BlockedOriginSummary, since: string, cap: number) {
    this.db.transaction(() => {
      this.db.run("INSERT OR REPLACE INTO blocked_origins SELECT ?1,?2,?3,?4,?5 WHERE EXISTS(SELECT 1 FROM clients WHERE id=?1 AND revoked_at IS NULL) AND EXISTS(SELECT 1 FROM profiles WHERE id=?2)",
        [entry.clientId, entry.profileId, entry.origin, entry.lastSeenAt, JSON.stringify(entry)]);
      this.db.run("DELETE FROM blocked_origins WHERE seen < ? OR rowid IN (SELECT rowid FROM blocked_origins ORDER BY seen DESC,rowid DESC LIMIT -1 OFFSET ?)", [since, cap]);
    })();
  }

  public clearBlocked(filter?: {clientId?: string; profileId?: string; origin?: string}) {
    this.db.run("DELETE FROM blocked_origins WHERE client=coalesce(?,client) AND profile=coalesce(?,profile) AND origin=coalesce(?,origin)",
      [filter?.clientId ?? null, filter?.profileId ?? null, filter?.origin ?? null]);
  }

  public hasCompanion(parent: OriginPolicyRecord, origin: string, resource: string) {
    return this.db.query<{preset:string}, [string,string]>("SELECT preset FROM companion_presets WHERE policy=? AND version=?")
      .all(parent.id, parent.updatedAt).some(row => presetAllows(row.preset, parent.origin, origin, resource));
  }

  // --- Profiles ---

  public pinBrowser(id:string, kind: NonNullable<ProfileRecord["browserKind"]>, browserPath?: string) {
    this.db.run("UPDATE profiles SET browser_kind=?, browser_path=? WHERE id=?", [kind, browserPath ?? null, id]);
  }

  public listProfiles(): ProfileRecord[] {
    const rows = this.db
      .query<ProfileRow, []>(
        `SELECT id, name, user_data_dir, created_at, updated_at,
                auto_launch, is_protected, browse_mode, staging_enabled, unmanaged, cdp_url, profile_directory, browser_kind, browser_path
         FROM profiles
         ORDER BY created_at ASC`
      )
      .all();
    const {controls}=this.controls.read();
    return rows.map(row=>this.controls.profile(mapProfileRow(row),controls));
  }

  public getProfile(profileId: string): ProfileRecord | null {
    // Prefer exact primary-key match; fall back to case-insensitive lookup for legacy mixed-case rows.
    const exact = this.db
      .query<ProfileRow, [string]>(
        `SELECT id, name, user_data_dir, created_at, updated_at,
                auto_launch, is_protected, browse_mode, staging_enabled, unmanaged, cdp_url, profile_directory, browser_kind, browser_path
         FROM profiles
         WHERE id = ?`
      )
      .get(profileId);
    if (exact) {
      return this.controls.profile(mapProfileRow(exact));
    }

    const caseFolded = this.db
      .query<ProfileRow, [string]>(
        `SELECT id, name, user_data_dir, created_at, updated_at,
                auto_launch, is_protected, browse_mode, staging_enabled, unmanaged, cdp_url, profile_directory, browser_kind, browser_path
         FROM profiles
         WHERE lower(id) = lower(?)
         ORDER BY id ASC
         LIMIT 1`
      )
      .get(profileId);
    return caseFolded ? this.controls.profile(mapProfileRow(caseFolded)) : null;
  }

  public createProfile(params: CreateProfileParams): ProfileRecord {
    const parsedName = DisplayNameSchema.safeParse(params.name);
    if (!parsedName.success) {
      throw new HansonError("VALIDATION_ERROR", "Profile name must be 1-80 characters");
    }

    const userDataDir = params.userDataDir.trim();
    if (!userDataDir) {
      throw new HansonError("VALIDATION_ERROR", "Profile userDataDir is required");
    }

    const id = params.id ? params.id.trim() : `prof_${randomHex(6)}`;
    const parsedId = SafeIdentifierSchema.safeParse(id);
    if (!parsedId.success) {
      throw new HansonError("VALIDATION_ERROR", "Profile id contains invalid characters");
    }

    const parsedBrowseMode = ProfileBrowseModeSchema.safeParse(params.browseMode ?? "locked");
    if (!parsedBrowseMode.success) {
      throw new HansonError("VALIDATION_ERROR", "Invalid browseMode value");
    }

    const isProtected = params.isProtected === true;
    if (isProtected && parsedBrowseMode.data === "open_browsing") {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Protected profiles cannot enable open_browsing mode"
      );
    }

    const normalizedCdpUrl =
      params.cdpUrl !== undefined && params.cdpUrl !== null && params.cdpUrl.trim().length > 0
        ? parseLoopbackCdpUrl(params.cdpUrl)
        : null;

    if (this.getProfile(parsedId.data)) {
      throw new HansonError("PROFILE_ALREADY_EXISTS", `Profile '${parsedId.data}' already exists`);
    }

    const dirCollision = this.db
      .query<{ id: string }, [string,string|null,string|null]>(
        "SELECT id FROM profiles WHERE lower(user_data_dir)=lower(?) AND (profile_directory IS NULL OR ? IS NULL OR lower(profile_directory)=lower(?)) LIMIT 1"
      )
      .get(userDataDir, params.profileDirectory ?? null, params.profileDirectory ?? null);
    if (dirCollision) {
      throw new HansonError(
        "PROFILE_ALREADY_EXISTS",
        `Profile directory already belongs to '${dirCollision.id}'`
      );
    }

    const now = nowIso();
    const autoLaunch = params.autoLaunch === true;
    const stagingEnabled = params.stagingEnabled === true;
    const unmanaged = params.unmanaged === true;

    try {
      this.db
        .query(
          `INSERT INTO profiles
            (id, name, user_data_dir, created_at, updated_at,
             auto_launch, is_protected, browse_mode, staging_enabled, unmanaged, cdp_url, profile_directory)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          parsedId.data,
          parsedName.data,
          userDataDir,
          now,
          now,
          autoLaunch ? 1 : 0,
          isProtected ? 1 : 0,
          parsedBrowseMode.data,
          stagingEnabled ? 1 : 0,
          unmanaged ? 1 : 0,
          normalizedCdpUrl, params.profileDirectory ?? null
        );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (msg.includes("UNIQUE") || msg.includes("PRIMARY KEY")) {
        throw new HansonError("PROFILE_ALREADY_EXISTS", `Profile '${parsedId.data}' already exists`);
      }
      throw err;
    }

    if (params.autoLaunch !== undefined || params.stagingEnabled !== undefined) this.controls.override(parsedId.data, {
      ...(params.autoLaunch !== undefined ? {autoLaunch} : {}), ...(params.stagingEnabled !== undefined ? {stagingEnabled} : {})
    });
    return this.controls.profile({
      id: parsedId.data,
      name: parsedName.data,
      userDataDir,
      createdAt: now,
      updatedAt: now,
      autoLaunch,
      isProtected,
      browseMode: parsedBrowseMode.data,
      stagingEnabled,
      unmanaged,
      cdpUrl: normalizedCdpUrl,
      profileDirectory: params.profileDirectory,
    });
  }

  public updateProfile(profileId: string, patch: UpdateProfileParams): ProfileRecord {
    const existing = this.getProfile(profileId);
    if (!existing) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile '${profileId}' not found`);
    }

    let nextName = existing.name;
    if (patch.name !== undefined) {
      const parsedName = DisplayNameSchema.safeParse(patch.name);
      if (!parsedName.success) {
        throw new HansonError("VALIDATION_ERROR", "Profile name must be 1-80 characters");
      }
      nextName = parsedName.data;
    }

    const nextAutoLaunch =
      patch.autoLaunch !== undefined ? patch.autoLaunch : (existing.autoLaunch ?? false);
    const nextProtected =
      patch.isProtected !== undefined ? patch.isProtected : (existing.isProtected ?? false);
    const nextStagingEnabled =
      patch.stagingEnabled !== undefined
        ? patch.stagingEnabled
        : (existing.stagingEnabled ?? false);

    let nextBrowseMode: ProfileBrowseMode = existing.browseMode ?? "locked";
    if (patch.browseMode !== undefined) {
      const parsedBrowseMode = ProfileBrowseModeSchema.safeParse(patch.browseMode);
      if (!parsedBrowseMode.success) {
        throw new HansonError("VALIDATION_ERROR", "Invalid browseMode value");
      }
      nextBrowseMode = parsedBrowseMode.data;
    }

    if (nextProtected && nextBrowseMode === "open_browsing") {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Protected profiles cannot enable open_browsing mode"
      );
    }

    const updatedAt = nowIso();
    this.db
      .query(
        `UPDATE profiles
         SET name = ?, auto_launch = ?, is_protected = ?, browse_mode = ?, staging_enabled = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextName,
        nextAutoLaunch ? 1 : 0,
        nextProtected ? 1 : 0,
        nextBrowseMode,
        nextStagingEnabled ? 1 : 0,
        updatedAt,
        existing.id
      );

    if (patch.autoLaunch !== undefined || patch.stagingEnabled !== undefined) this.controls.override(existing.id,{
      ...(patch.autoLaunch !== undefined ? {autoLaunch:nextAutoLaunch} : {}),
      ...(patch.stagingEnabled !== undefined ? {stagingEnabled:nextStagingEnabled} : {})
    });
    return {
      ...existing,
      name: nextName,
      autoLaunch: nextAutoLaunch,
      isProtected: nextProtected,
      browseMode: nextBrowseMode,
      stagingEnabled: nextStagingEnabled,
      updatedAt,
    };
  }

  public deleteProfile(profileId: string): boolean {
    const existing = this.getProfile(profileId);
    if (!existing) {
      return false;
    }
    // Always delete by exact primary key so legacy case-colliding rows are never bulk-deleted.
    const result = this.db.query(`DELETE FROM profiles WHERE id = ?`).run(existing.id);
    if (result.changes) this.controls.override(existing.id,null);
    return result.changes > 0;
  }

  // --- Clients & Hashed Bearer Tokens ---

  public listClients(): ClientRecord[] {
    const rows = this.db
      .query<ClientRow, []>(
        `SELECT id, name, token_prefix, created_at, revoked_at, scope_mode
         FROM clients
         ORDER BY created_at ASC`
      )
      .all();
    return rows.map(mapClientRow);
  }

  public getClient(clientId: string): ClientRecord | null {
    const row = this.db
      .query<ClientRow, [string]>(
        `SELECT id, name, token_prefix, created_at, revoked_at, scope_mode
         FROM clients
         WHERE id = ?`
      )
      .get(clientId);
    return row ? mapClientRow(row) : null;
  }

  public createClient(name: string, scopeMode: ClientScopeMode = "none"): CreatedClientResult {
    const parsedName = DisplayNameSchema.safeParse(name);
    if (!parsedName.success) {
      throw new HansonError("VALIDATION_ERROR", "Client name must be 1-80 characters");
    }

    const parsedScope = ClientScopeModeSchema.safeParse(scopeMode);
    if (!parsedScope.success) {
      throw new HansonError("VALIDATION_ERROR", "Invalid client scopeMode value");
    }

    const id = `cli_${randomHex(8)}`;
    const token = generateClientToken();
    const tokenPrefix = token.slice(0, TOKEN_DISPLAY_PREFIX_LENGTH);
    const tokenHash = sha256Hex(token);
    const createdAt = nowIso();

    this.db
      .query(
        `INSERT INTO clients (id, name, token_prefix, token_hash, created_at, revoked_at, scope_mode)
         VALUES (?, ?, ?, ?, ?, NULL, ?)`
      )
      .run(id, parsedName.data, tokenPrefix, tokenHash, createdAt, parsedScope.data);

    return {
      client: {
        id,
        name: parsedName.data,
        tokenPrefix,
        createdAt,
        revokedAt: null,
        scopeMode: parsedScope.data,
      },
      token,
    };
  }

  /**
   * Rotate a local client's SHA-256 bearer token hash in place, immediately invalidating the
   * prior token while preserving existing origin policies, client scope, and audit continuity.
   */
  public rotateClientToken(clientId: string): CreatedClientResult {
    const existing = this.getClient(clientId);
    if (!existing) {
      throw new HansonError("CLIENT_NOT_FOUND", `Client '${clientId}' not found`);
    }
    if (existing.revokedAt !== null) {
      throw new HansonError(
        "FORBIDDEN",
        `Client '${clientId}' is revoked and cannot rotate tokens`
      );
    }
    if (existing.tokenPrefix === "oauth") {
      throw new HansonError(
        "FORBIDDEN",
        "OAuth-managed external clients cannot rotate local bearer tokens"
      );
    }

    const token = generateClientToken();
    const tokenPrefix = token.slice(0, TOKEN_DISPLAY_PREFIX_LENGTH);
    const tokenHash = sha256Hex(token);

    this.db
      .query(
        `UPDATE clients
         SET token_prefix = ?, token_hash = ?
         WHERE id = ? AND revoked_at IS NULL`
      )
      .run(tokenPrefix, tokenHash, existing.id);

    return {
      client: {
        ...existing,
        tokenPrefix,
      },
      token,
    };
  }

  /**
   * Update a client's profile scope mode (`none` | `some` | `all_non_protected`).
   */
  public setClientScope(clientId: string, scopeMode: ClientScopeMode): ClientRecord {
    const parsedScope = ClientScopeModeSchema.safeParse(scopeMode);
    if (!parsedScope.success) {
      throw new HansonError("VALIDATION_ERROR", "Invalid client scopeMode value");
    }

    const existing = this.getClient(clientId);
    if (!existing) {
      throw new HansonError("CLIENT_NOT_FOUND", `Client '${clientId}' not found`);
    }
    if (existing.revokedAt !== null) {
      throw new HansonError("FORBIDDEN", `Client '${clientId}' is revoked`);
    }

    this.db
      .query(`UPDATE clients SET scope_mode = ? WHERE id = ?`)
      .run(parsedScope.data, existing.id);

    return {
      ...existing,
      scopeMode: parsedScope.data,
    };
  }

  /**
   * Idempotently ensure an external (OAuth-managed) client row exists with ZERO origin policies.
   * Preserves any existing row (including `revokedAt`) and uses a non-matchable placeholder hash
   * so external clients can never authenticate via direct loopback `Bearer hsn_...` tokens.
   */
  public ensureExternalClient(clientId: string, name: string): ClientRecord {
    const parsedId = SafeIdentifierSchema.safeParse(clientId);
    if (!parsedId.success) {
      throw new HansonError("VALIDATION_ERROR", "External clientId contains invalid characters");
    }

    const existing = this.getClient(parsedId.data);
    if (existing) {
      return existing;
    }

    const trimmedName = name.trim().slice(0, 80) || parsedId.data;
    const parsedName = DisplayNameSchema.safeParse(trimmedName);
    const safeName = parsedName.success ? parsedName.data : parsedId.data;
    const createdAt = nowIso();
    const placeholderHash = `oauth-managed:${sha256Hex(parsedId.data)}`;

    // INSERT OR IGNORE avoids concurrent first-request races and never overwrites a revoked row.
    this.db
      .query(
        `INSERT OR IGNORE INTO clients (id, name, token_prefix, token_hash, created_at, revoked_at, scope_mode)
         VALUES (?, ?, 'oauth', ?, ?, NULL, 'none')`
      )
      .run(parsedId.data, safeName, placeholderHash, createdAt);

    const record = this.getClient(parsedId.data);
    if (!record) {
      throw new HansonError("INTERNAL_ERROR", "Failed to provision external OAuth client");
    }
    return record;
  }

  /**
   * Verify a bearer token against stored SHA-256 digests using constant-time comparison.
   * Rejects empty, malformed, unknown, or revoked client tokens.
   */
  public verifyClientToken(bearerToken: string): ClientRecord | null {
    const trimmed = bearerToken.trim();
    const rawToken = trimmed.replace(/^Bearer\s+/i, "").trim();

    if (!rawToken.startsWith(TOKEN_PREFIX_SEGMENT) || rawToken.length < TOKEN_DISPLAY_PREFIX_LENGTH) {
      return null;
    }

    const candidatePrefix = rawToken.slice(0, TOKEN_DISPLAY_PREFIX_LENGTH);
    const candidateHashBuf = createHash("sha256").update(rawToken, "utf8").digest();

    // Narrow candidate rows by indexed prefix, then verify digest in constant time.
    const candidates = this.db
      .query<ClientAuthRow, [string]>(
        `SELECT id, name, token_prefix, token_hash, created_at, revoked_at, scope_mode
         FROM clients
         WHERE token_prefix = ? AND revoked_at IS NULL`
      )
      .all(candidatePrefix);

    for (const row of candidates) {
      const storedHashBuf = Buffer.from(row.token_hash, "hex");
      if (
        storedHashBuf.length === candidateHashBuf.length &&
        timingSafeEqual(candidateHashBuf, storedHashBuf)
      ) {
        return mapClientRow(row);
      }
    }

    return null;
  }

  /**
   * Transactionally revoke a client along with its active origin policies and pending approvals
   * so mid-session tokens/stdio connections immediately lose all capabilities.
   */
  public revokeClient(clientId: string): boolean {
    const revokeTx = this.db.transaction((targetClientId: string): boolean => {
      const now = nowIso();
      const result = this.db
        .query(
          `UPDATE clients
           SET revoked_at = ?
           WHERE id = ? AND revoked_at IS NULL`
        )
        .run(now, targetClientId);

      if (result.changes === 0) {
        return false;
      }

      this.db
        .query(
          `UPDATE origin_policies
           SET revoked_at = ?, updated_at = ?
           WHERE client_id = ? AND revoked_at IS NULL`
        )
        .run(now, now, targetClientId);

      this.db
        .query(
          `UPDATE write_approvals
           SET status = 'denied', decided_at = ?
           WHERE client_id = ? AND status = 'pending'`
        )
        .run(now, targetClientId);

      this.db
        .query(
          `UPDATE policy_change_requests
           SET status = 'denied', decided_at = ?
           WHERE client_id = ? AND status = 'pending'`
        )
        .run(now, targetClientId);

      this.db
        .query(
          `UPDATE setting_change_requests
           SET status = 'denied', decided_at = ?
           WHERE client_id = ? AND status = 'pending'`
        )
        .run(now, targetClientId);

      const {controls,revision}=this.controls.read();
      controls.advanced=controls.advanced.filter(c=>c!==targetClientId);
      controls.grants=controls.grants.filter(g=>g.clientId!==targetClientId);
      controls.companions=controls.companions?.filter(c=>c.clientId!==targetClientId);
      this.controls.save(revision,controls);
      return true;
    });

    return revokeTx(clientId);
  }

  // --- Origin Policies ---

  public listPolicies(filter?: {
    clientId?: string;
    profileId?: string;
    activeOnly?: boolean;
  }): OriginPolicyRecord[] {
    const conditions: string[] = [];
    const params: string[] = [];

    if (filter?.clientId) {
      conditions.push("p.client_id = ?");
      params.push(filter.clientId);
    }
    if (filter?.profileId) {
      conditions.push("p.profile_id = ?");
      params.push(filter.profileId);
    }
    if (filter?.activeOnly) {
      conditions.push("p.revoked_at IS NULL");
      conditions.push("c.revoked_at IS NULL");
      conditions.push("(p.expires_at IS NULL OR p.expires_at > ?)");
      params.push(nowIso());
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = this.db
      .query<OriginPolicyRow, string[]>(
        `SELECT p.id, p.client_id, p.profile_id, p.origin, p.read_allowed, p.interact_mode,
                p.granted_by, p.action_rules_json, p.created_at, p.updated_at, p.expires_at, p.revoked_at
         FROM origin_policies p
         INNER JOIN clients c ON c.id = p.client_id
         ${whereClause}
         ORDER BY p.created_at ASC`
      )
      .all(...params);

    return rows.map(mapPolicyRow);
  }

  public getActivePolicy(
    clientId: string,
    profileId: string,
    origin: string
  ): OriginPolicyRecord | null {
    let canonicalOrigin: string | null = null;
    try {
      canonicalOrigin = parsePolicyOrigin(origin);
    } catch {
      canonicalOrigin = null;
    }
    if (!canonicalOrigin) {
      return null;
    }

    const now = nowIso();
    const row = this.db
      .query<OriginPolicyRow, [string, string, string, string]>(
        `SELECT id, client_id, profile_id, origin, read_allowed, interact_mode,
                granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at
         FROM origin_policies
         WHERE client_id = ?
           AND profile_id = ?
           AND origin = ?
           AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?)`
      )
      .get(clientId, profileId, canonicalOrigin, now);

    if (row) {
      return mapPolicyRow(row);
    }

    // Fall back to active wildcard base-domain grants (`https://*.google.com`) when exact match is absent.
    // Order by specificity first (longer suffix wins, e.g. *.sub.example.com beats *.example.com), then newest update (HH-43).
    const wildcardRows = this.db
      .query<OriginPolicyRow, [string, string, string]>(
        `SELECT id, client_id, profile_id, origin, read_allowed, interact_mode,
                granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at
         FROM origin_policies
         WHERE client_id = ?
           AND profile_id = ?
           AND origin LIKE 'http%://*.%'
           AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > ?)
         ORDER BY LENGTH(origin) DESC, updated_at DESC`
      )
      .all(clientId, profileId, now);

    for (const candidate of wildcardRows) {
      if (matchesPolicyOrigin(candidate.origin, canonicalOrigin)) {
        return mapPolicyRow(candidate);
      }
    }

    return null;
  }

  public addReviewedSite(policies: GrantPolicyParams[]): void {
    // Check again under the write lock. A new block or revoked client since review
    // invalidates the whole batch, including any inserts earlier in this loop.
    this.db.transaction(() => {
      for (const row of policies) {
        const profile = this.getProfile(row.profileId);
        if (!profile || profile.isProtected || this.getClient(row.clientId)?.revokedAt !== null ||
            this.listPolicies({ clientId: row.clientId, profileId: row.profileId }).some((existing) =>
              !existing.revokedAt && (matchesPolicyOrigin(existing.origin, row.origin) ||
                matchesPolicyOrigin(row.origin, existing.origin)))) {
          throw new HansonError("FORBIDDEN", "Review the current site policies and connections again.");
        }
        this.upsertPolicy(row);
        this.appendAudit({ clientId: row.clientId, profileId: row.profileId, origin: row.origin,
          action: "admin.policy.grant", decision: "allow", reasonCode: "OK" });
      }
    }).immediate();
  }

  public applyPolicyPreset(policies: GrantPolicyParams[], presetId?: string): OriginPolicyRecord[] {
    // Preserve exact tuples, including expired grants. A preset cannot renew or widen them.
    return this.db.transaction(() => policies.map((params) => {
      const existing = this.listPolicies({ clientId: params.clientId, profileId: params.profileId })
        .find((row) => row.origin === params.origin && !row.revokedAt);
      const covered = existing ?? this.getActivePolicy(params.clientId, params.profileId, params.origin);
      const parent = covered ?? this.upsertPolicy(params);
      if (presetId) {
        if (parent.origin !== params.origin || !parent.readAllowed || parent.actionRules?.read === "block" ||
            (parent.expiresAt && Date.parse(parent.expiresAt) <= Date.now()))
          throw new HansonError("FORBIDDEN", "An active exact parent grant is required.");
        this.db.run("INSERT OR REPLACE INTO companion_presets VALUES (?,?,?)", [parent.id, parent.updatedAt, presetId]);
      }
      return parent;
    })).immediate();
  }

  public tryGrantAgentSite(clientId: string, profileId: string, origin: string): OriginPolicyRecord | null {
    // Hold the write lock from authorization through audit so a concurrent block cannot be overwritten.
    return this.db.transaction(() => {
      const settings = this.getSettings();
      const now = Date.now();
      const {controls,revision}=this.controls.read();
      const permit=controls.grants.find(g=>g.clientId===clientId && g.profileId===profileId);
      const until=Date.parse(permit?.until ?? "");
      if (!permit || permit.remaining < 1 || settings.paused !== false || settings.defaultActionRules?.read === "block" ||
          !(until > now) ||
          !origin.startsWith("https://") || origin.includes("*") || parseCanonicalOrigin(origin) !== origin) return null;

      const client = this.getClient(clientId);
      const profile = this.getProfile(profileId);
      if (!client || client.revokedAt !== null || profile?.isProtected !== false) return null;
      const policies = this.listPolicies({ clientId, profileId });
      const resolved = resolveControls(controls, { profileId, origin, clientId });
      if (controls.clients?.[clientId]?.disabled || !resolved.read || !resolved.allowAgentsToAddSites) return null;
      const optOutVisible = !resolved.strictMode && resolved.read;
      if (
        !optOutVisible &&
        !policies.some((row) =>
          !row.revokedAt && (!row.expiresAt || Date.parse(row.expiresAt) > now) &&
          (row.readAllowed || row.interactMode !== "deny"))
      ) return null;
      if (policies.some((row) => matchesPolicyOrigin(row.origin, origin))) return null;

      const rules = this.listPolicyCascadeRules({ activeOnly: true });
      if (evaluatePolicyCascade(rules, { profileId, origin, actionCategory: "read" }).tier === "block") {
        return null;
      }

      const grant = this.upsertPolicy({
        clientId, profileId, origin, grantedBy: "agent", readAllowed: true, interactMode: "approve",
        expiresAt: new Date(Math.min(until, now + 86_400_000)).toISOString(),
      });
      permit.remaining--;
      this.controls.save(revision,controls);
      this.appendAudit({ clientId, profileId, origin, action: "policy.agent_auto_approved",
        decision: "allow", reasonCode: "AGENT_SITE_ASK" });
      return grant;
    }).immediate();
  }

  public upsertPolicy(params: GrantPolicyParams): OriginPolicyRecord {
    const client = this.getClient(params.clientId);
    if (!client) {
      throw new HansonError("CLIENT_NOT_FOUND", `Client '${params.clientId}' not found`);
    }
    if (client.revokedAt !== null) {
      throw new HansonError("UNAUTHORIZED", `Client '${params.clientId}' has been revoked`);
    }

    const profile = this.getProfile(params.profileId);
    if (!profile) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile '${params.profileId}' not found`);
    }

    const canonicalOrigin = parsePolicyOrigin(params.origin);
    const parsedMode = InteractModeSchema.safeParse(params.interactMode);
    if (!parsedMode.success) {
      throw new HansonError("VALIDATION_ERROR", "Invalid interactMode value");
    }

    let actionRulesJson = "{}";
    if (params.actionRules !== undefined) {
      const parsedRules = ActionRuleMapSchema.safeParse(params.actionRules);
      if (!parsedRules.success) {
        throw new HansonError("VALIDATION_ERROR", "Invalid actionRules map");
      }
      actionRulesJson = JSON.stringify(parsedRules.data);
    }

    let expiresAt: string | null = null;
    if (params.expiresAt !== undefined && params.expiresAt !== null) {
      const parsedDate = new Date(params.expiresAt);
      if (Number.isNaN(parsedDate.getTime())) {
        throw new HansonError("VALIDATION_ERROR", "Invalid expiresAt timestamp");
      }
      expiresAt = parsedDate.toISOString();
    }

    const now = nowIso();
    const readInt = params.readAllowed ? 1 : 0;
    const candidateId = `pol_${randomHex(8)}`;
    const preserveActionRules =
      params.preserveActionRules === true || params.preserveLocalRules === true;
    const preserveExpiresAt = params.preserveExpiresAt === true;
    const expiresAtUpdateExpr = preserveExpiresAt
      ? "CASE WHEN origin_policies.revoked_at IS NULL AND (origin_policies.expires_at IS NULL OR origin_policies.expires_at > excluded.updated_at) THEN origin_policies.expires_at ELSE excluded.expires_at END"
      : "excluded.expires_at";

    // Atomic upsert avoids check-then-insert races and clears revoked_at when re-granting an origin.
    const row = this.db
      .query<
        OriginPolicyRow,
        [string, string, string, string, number, string, string, string, string, string, string | null]
      >(
        `INSERT INTO origin_policies
          (id, client_id, profile_id, origin, read_allowed, interact_mode, granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(client_id, profile_id, origin) DO UPDATE SET
           read_allowed = excluded.read_allowed,
           interact_mode = excluded.interact_mode, granted_by = excluded.granted_by,
           action_rules_json = ${preserveActionRules ? "origin_policies.action_rules_json" : "excluded.action_rules_json"},
           updated_at = excluded.updated_at,
           expires_at = ${expiresAtUpdateExpr},
           revoked_at = NULL
         RETURNING id, client_id, profile_id, origin, read_allowed, interact_mode,
                   granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at`
      )
      .get(
        candidateId,
        params.clientId,
        profile.id,
        canonicalOrigin,
        readInt,
        parsedMode.data,
        params.grantedBy ?? "operator",
        actionRulesJson,
        now,
        now,
        expiresAt
      );

    if (!row) {
      throw new HansonError("INTERNAL_ERROR", "Failed to persist origin policy");
    }

    return mapPolicyRow(row);
  }

  /**
   * Update only the base tier (`read_allowed`, `interact_mode`, `updated_at`) of an existing active
   * policy while preserving its per-action rules and expiry timestamp (`HH-35`).
   * Falls back to `upsertPolicy` with defaults when no active policy exists yet.
   */
  public updatePolicyTier(params: UpdatePolicyTierParams): OriginPolicyRecord {
    const client = this.getClient(params.clientId);
    if (!client) {
      throw new HansonError("CLIENT_NOT_FOUND", `Client '${params.clientId}' not found`);
    }
    if (client.revokedAt !== null) {
      throw new HansonError("UNAUTHORIZED", `Client '${params.clientId}' has been revoked`);
    }

    const profile = this.getProfile(params.profileId);
    if (!profile) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile '${params.profileId}' not found`);
    }

    const canonicalOrigin = parsePolicyOrigin(params.origin);
    const parsedMode = InteractModeSchema.safeParse(params.interactMode);
    if (!parsedMode.success) {
      throw new HansonError("VALIDATION_ERROR", "Invalid interactMode value");
    }

    let actionRulesJson: string | null = null;
    if (params.actionRules !== undefined) {
      const parsedRules = ActionRuleMapSchema.safeParse(params.actionRules);
      if (!parsedRules.success) {
        throw new HansonError("VALIDATION_ERROR", "Invalid actionRules map");
      }
      actionRulesJson = JSON.stringify(parsedRules.data);
    }

    const now = nowIso();
    const readInt = params.readAllowed ? 1 : 0;

    const updated = actionRulesJson !== null
      ? this.db
          .query<OriginPolicyRow, [number, string, string, string, string, string, string, string]>(
            `UPDATE origin_policies
             SET read_allowed = ?,
                 interact_mode = ?,
                 action_rules_json = ?,
                 expires_at = CASE WHEN granted_by = 'agent' THEN NULL ELSE expires_at END,
                 granted_by = 'operator',
                 updated_at = ?
             WHERE client_id = ?
               AND profile_id = ?
               AND origin = ?
               AND revoked_at IS NULL
               AND (expires_at IS NULL OR expires_at > ?)
             RETURNING id, client_id, profile_id, origin, read_allowed, interact_mode,
                       granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at`
          )
          .get(readInt, parsedMode.data, actionRulesJson, now, params.clientId, profile.id, canonicalOrigin, now)
      : this.db
          .query<OriginPolicyRow, [number, string, string, string, string, string, string]>(
            `UPDATE origin_policies
             SET read_allowed = ?,
                 interact_mode = ?,
                 expires_at = CASE WHEN granted_by = 'agent' THEN NULL ELSE expires_at END,
                 granted_by = 'operator',
                 updated_at = ?
             WHERE client_id = ?
               AND profile_id = ?
               AND origin = ?
               AND revoked_at IS NULL
               AND (expires_at IS NULL OR expires_at > ?)
             RETURNING id, client_id, profile_id, origin, read_allowed, interact_mode,
                       granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at`
          )
          .get(readInt, parsedMode.data, now, params.clientId, profile.id, canonicalOrigin, now);

    if (updated) {
      return mapPolicyRow(updated);
    }

    return this.upsertPolicy({
      clientId: params.clientId,
      profileId: profile.id,
      origin: canonicalOrigin,
      readAllowed: params.readAllowed,
      interactMode: parsedMode.data,
      actionRules: params.actionRules,
    });
  }

  /**
   * Transactionally convert active policies between exact and wildcard origins while preserving
   * each row's `read_allowed`, `interact_mode`, `action_rules_json`, and `expires_at` (`HH-43`).
   */
  public convertPolicyScope(params: {
    profileId: string;
    fromOrigin: string;
    toOrigin: string;
    clientIds?: string[];
  }): OriginPolicyRecord[] {
    const profile = this.getProfile(params.profileId);
    if (!profile) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile '${params.profileId}' not found`);
    }
    const canonicalFrom = parsePolicyOrigin(params.fromOrigin);
    const canonicalTo = parsePolicyOrigin(params.toOrigin);
    if (canonicalFrom === canonicalTo) {
      throw new HansonError("VALIDATION_ERROR", "Source and target origins must be distinct");
    }
    const allowedClients = params.clientIds ? new Set(params.clientIds) : null;

    const convertTx = this.db.transaction((): OriginPolicyRecord[] => {
      const now = nowIso();
      const sourceRows = this.db
        .query<OriginPolicyRow, [string, string, string]>(
          `SELECT p.id, p.client_id, p.profile_id, p.origin, p.read_allowed, p.interact_mode,
                  p.granted_by, p.action_rules_json, p.created_at, p.updated_at, p.expires_at, p.revoked_at
           FROM origin_policies p
           INNER JOIN clients c ON c.id = p.client_id
           WHERE p.profile_id = ?
             AND p.origin = ?
             AND p.revoked_at IS NULL
             AND c.revoked_at IS NULL
             AND (p.expires_at IS NULL OR p.expires_at > ?)`
        )
        .all(profile.id, canonicalFrom, now)
        .filter((row) => !allowedClients || allowedClients.has(row.client_id));

      const converted: OriginPolicyRecord[] = [];
      for (const src of sourceRows) {
        const candidateId = `pol_${randomHex(8)}`;
        const upserted = this.db
          .query<
            OriginPolicyRow,
            [string, string, string, string, number, string, string, string, string, string, string | null]
          >(
            `INSERT INTO origin_policies
              (id, client_id, profile_id, origin, read_allowed, interact_mode, granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
             ON CONFLICT(client_id, profile_id, origin) DO UPDATE SET
               read_allowed = excluded.read_allowed,
               interact_mode = excluded.interact_mode, granted_by = excluded.granted_by,
               action_rules_json = excluded.action_rules_json,
               updated_at = excluded.updated_at,
               expires_at = excluded.expires_at,
               revoked_at = NULL
             RETURNING id, client_id, profile_id, origin, read_allowed, interact_mode,
                       granted_by, action_rules_json, created_at, updated_at, expires_at, revoked_at`
          )
          .get(
            candidateId,
            src.client_id,
            profile.id,
            canonicalTo,
            src.read_allowed,
            src.interact_mode,
            src.granted_by,
            src.action_rules_json,
            now,
            now,
            src.expires_at
          );

        if (!upserted) {
          throw new HansonError("INTERNAL_ERROR", "Failed to convert origin policy scope");
        }

        this.db
          .query(
            `UPDATE origin_policies
             SET revoked_at = ?, updated_at = ?
             WHERE id = ? AND revoked_at IS NULL`
          )
          .run(now, now, src.id);

        this.db
          .query(
            `UPDATE write_approvals
             SET status = 'denied', decided_at = ?
             WHERE client_id = ? AND profile_id = ? AND origin = ?
               AND status IN ('pending', 'approved')`
          )
          .run(now, src.client_id, src.profile_id, src.origin);

        converted.push(mapPolicyRow(upserted));
      }

      return converted;
    });

    return convertTx();
  }

  public revokePolicy(clientId: string, profileId: string, origin: string): boolean {
    let canonicalOrigin: string | null = null;
    try {
      canonicalOrigin = parsePolicyOrigin(origin);
    } catch {
      canonicalOrigin = null;
    }
    if (!canonicalOrigin) {
      return false;
    }
    return this.revokePolicyWhere(
      "client_id = ? AND profile_id = ? AND origin = ?",
      [clientId, profileId, canonicalOrigin]
    );
  }

  public revokePolicyById(policyId: string): boolean {
    return this.revokePolicyWhere("id = ?", [policyId]);
  }

  /**
   * Revoke one active grant and, in the same transaction, deny its outstanding pending or
   * approved write approvals so a later re-grant of the same origin cannot replay them.
   */
  private revokePolicyWhere(condition: string, params: string[]): boolean {
    const revokeTx = this.db.transaction((): boolean => {
      const now = nowIso();
      const revoked = this.db
        .query<{ client_id: string; profile_id: string; origin: string }, string[]>(
          `UPDATE origin_policies
           SET revoked_at = ?, updated_at = ?
           WHERE ${condition} AND revoked_at IS NULL
           RETURNING client_id, profile_id, origin`
        )
        .get(now, now, ...params);

      if (!revoked) {
        return false;
      }

      this.db
        .query(
          `UPDATE write_approvals
           SET status = 'denied', decided_at = ?
           WHERE client_id = ? AND profile_id = ? AND origin = ?
             AND status IN ('pending', 'approved')`
        )
        .run(now, revoked.client_id, revoked.profile_id, revoked.origin);

      return true;
    });

    const changed = revokeTx();
    if (changed) this.controls.notify();
    return changed;
  }

  // --- Single-use Write Approvals ---

  /** Mark past-due pending or approved write approvals as expired before reading or deciding. */
  private expireStaleApprovals(now: string): void {
    this.db
      .query(
        `UPDATE write_approvals
         SET status = 'expired'
         WHERE status IN ('pending', 'approved') AND expires_at <= ?`
      )
      .run(now);
  }

  public listApprovals(filter?: {
    status?: WriteApprovalRecord["status"];
    clientId?: string;
  }): WriteApprovalRecord[] {
    this.expireStaleApprovals(nowIso());

    const conditions: string[] = [];
    const params: string[] = [];

    if (filter?.status) {
      conditions.push("status = ?");
      params.push(filter.status);
    }
    if (filter?.clientId) {
      conditions.push("client_id = ?");
      params.push(filter.clientId);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const rows = this.db
      .query<WriteApprovalRow, string[]>(
        `SELECT id, client_id, profile_id, origin, action_type, target_summary, target_hash,
                status, created_at, expires_at, decided_at, consumed_at
         FROM write_approvals
         ${whereClause}
         ORDER BY created_at DESC`
      )
      .all(...params);

    return rows.map(mapApprovalRow);
  }

  public getApproval(approvalId: string): WriteApprovalRecord | null {
    this.expireStaleApprovals(nowIso());

    const row = this.db
      .query<WriteApprovalRow, [string]>(
        `SELECT id, client_id, profile_id, origin, action_type, target_summary, target_hash,
                status, created_at, expires_at, decided_at, consumed_at
         FROM write_approvals
         WHERE id = ?`
      )
      .get(approvalId);

    return row ? mapApprovalRow(row) : null;
  }

  public createApproval(params: CreateApprovalParams): WriteApprovalRecord {
    const client = this.getClient(params.clientId);
    if (!client) {
      throw new HansonError("CLIENT_NOT_FOUND", `Client '${params.clientId}' not found`);
    }
    if (client.revokedAt !== null) {
      throw new HansonError("UNAUTHORIZED", `Client '${params.clientId}' has been revoked`);
    }

    const profile = this.getProfile(params.profileId);
    if (!profile) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile '${params.profileId}' not found`);
    }

    const canonicalOrigin = parseCanonicalOrigin(params.origin);
    const parsedAction = InteractActionTypeSchema.safeParse(params.actionType);
    if (!parsedAction.success) {
      throw new HansonError("VALIDATION_ERROR", "Invalid interaction actionType");
    }

    const targetHash = params.targetHash.trim();
    if (!targetHash) {
      throw new HansonError("VALIDATION_ERROR", "Approval targetHash is required");
    }

    const ttlSeconds = params.ttlSeconds ?? DEFAULT_APPROVAL_TTL_SECONDS;
    if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > MAX_APPROVAL_TTL_SECONDS) {
      throw new HansonError("VALIDATION_ERROR", "Approval ttlSeconds must be between 1 and 86400");
    }

    // Redact and bound target summaries so operator queues never store raw secrets or large payloads.
    const sanitizedSummary =
      redactSensitiveValue(params.targetSummary).trim().slice(0, MAX_TARGET_SUMMARY_LENGTH) ||
      parsedAction.data;

    const nowMs = Date.now();
    const createdAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + ttlSeconds * 1000).toISOString();
    const id = `apr_${randomHex(8)}`;

    this.db
      .query(
        `INSERT INTO write_approvals
          (id, client_id, profile_id, origin, action_type, target_summary, target_hash,
           status, created_at, expires_at, decided_at, consumed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL, NULL)`
      )
      .run(
        id,
        params.clientId,
        profile.id,
        canonicalOrigin,
        parsedAction.data,
        sanitizedSummary,
        targetHash,
        createdAt,
        expiresAt
      );

    return {
      id,
      clientId: params.clientId,
      profileId: profile.id,
      origin: canonicalOrigin,
      actionType: parsedAction.data,
      targetSummary: sanitizedSummary,
      targetHash,
      status: "pending",
      createdAt,
      expiresAt,
      decidedAt: null,
      consumedAt: null,
    };
  }

  public remembers(policy:OriginPolicyRecord,origin:string,target:string) {
    return !!this.db.query("SELECT 1 FROM workflows WHERE policy=? AND version=? AND origin=? AND target=?")
      .get(policy.id,policy.updatedAt,origin,target);
  }

  public rememberWorkflow(id:string) {
    return this.db.transaction(()=>{
      const item=this.getApproval(id);
      if (!item || !["capture_download","upload_file","select","fill"].includes(item.actionType) ||
          item.targetSummary.includes("[redacted]") || item.targetSummary.includes("@e"))
        throw new HansonError("APPROVAL_INVALID","Use a stable, non-sensitive target for a recurring workflow.");
      const policy=this.getActivePolicy(item.clientId,item.profileId,item.origin);
      if(!policy || policy.grantedBy==="agent" || this.getProfile(item.profileId)?.isProtected)
        throw new HansonError("FORBIDDEN","This site requires individual approval.");
      const approved=this.decideApproval(id,"approved");
      this.db.run("INSERT OR REPLACE INTO workflows VALUES(?,?,?,?)",[policy.id,policy.updatedAt,item.origin,item.targetHash]);
      return approved;
    }).immediate();
  }

  public decideApproval(approvalId: string, decision: "approved" | "denied"): WriteApprovalRecord {
    const now = nowIso();
    this.expireStaleApprovals(now);

    const result = this.db
      .query(
        `UPDATE write_approvals
         SET status = ?, decided_at = ?
         WHERE id = ? AND status = 'pending' AND expires_at > ?`
      )
      .run(decision, now, approvalId, now);

    const updated = this.getApproval(approvalId);
    if (result.changes === 0) {
      if (!updated) {
        throw new HansonError("APPROVAL_INVALID", `Approval '${approvalId}' not found`);
      }
      throw new HansonError(
        "APPROVAL_INVALID",
        `Approval '${approvalId}' cannot be decided in status '${updated.status}'`
      );
    }

    if (!updated) {
      throw new HansonError("INTERNAL_ERROR", "Approval disappeared after update");
    }
    return updated;
  }

  /**
   * Atomically consume a single-use approved write request.
   * Binds execution to exact client, profile, origin, actionType, targetHash, and unexpired window
   * in one conditional SQL UPDATE so concurrent or repeated replays always return null.
   */
  public consumeApproval(params: {
    approvalId: string;
    clientId: string;
    profileId: string;
    origin: string;
    actionType: InteractActionType;
    targetHash: string;
  }): WriteApprovalRecord | null {
    const canonicalOrigin = safeOriginOrNull(params.origin);
    if (!canonicalOrigin) {
      return null;
    }

    const now = nowIso();
    const result = this.db
      .query(
        `UPDATE write_approvals
         SET status = 'consumed', consumed_at = ?
         WHERE id = ?
           AND status = 'approved'
           AND client_id = ?
           AND profile_id = ?
           AND origin = ?
           AND action_type = ?
           AND target_hash = ?
           AND expires_at > ?`
      )
      .run(
        now,
        params.approvalId,
        params.clientId,
        params.profileId,
        canonicalOrigin,
        params.actionType,
        params.targetHash,
        now
      );

    if (result.changes !== 1) {
      return null;
    }

    return this.getApproval(params.approvalId);
  }

  // --- Minimal Audit Metadata & Privacy Controls ---

  /**
   * Persist minimal audit metadata only.
   * Strips any URL path, query string, or credentials down to canonical origin (or null)
   * and scrubs action/reason fields against accidental secret leakage.
   */
  public appendAudit(params: AppendAuditParams): AuditLogRecord {
    const id = `aud_${randomHex(8)}`;
    const ts = nowIso();
    const clientId = params.clientId ?? null;
    const profileId = params.profileId ?? null;
    const origin = safeOriginOrNull(params.origin);
    const action = sanitizeAuditField(params.action, "unknown");
    const reasonCode = sanitizeAuditField(params.reasonCode, "UNKNOWN");

    this.db
      .query(
        `INSERT INTO audit_logs (id, ts, client_id, profile_id, action, origin, decision, reason_code)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(id, ts, clientId, profileId, action, origin, params.decision, reasonCode);

    return {
      id,
      ts,
      clientId,
      profileId,
      action,
      origin,
      decision: params.decision,
      reasonCode,
    };
  }

  public listAudit(limit = 100): AuditLogRecord[] {
    const safeLimit = Number.isFinite(limit) ? limit : 100;
    const boundedLimit = Math.max(1, Math.min(1000, Math.floor(safeLimit)));
    const rows = this.db
      .query<AuditLogRow, [number]>(
        `SELECT id, ts, client_id, profile_id, action, origin, decision, reason_code
         FROM audit_logs
         ORDER BY ts DESC, rowid DESC
         LIMIT ?`
      )
      .all(boundedLimit);

    return rows.map(mapAuditRow);
  }

  public getSettings(): NodeSettings {
    const row = this.db
      .query<NodeSettingsRow, []>(
        `SELECT telemetry_enabled, keep_awake, paused, remote_paused, agent_auto_approve, agent_auto_approve_expires_at, headless_mode, default_action_rules_json, updated_at
         FROM node_settings
         WHERE id = 1`
      )
      .get();

    if (!row) {
      const updatedAt = nowIso();
      this.db
        .query(
          `INSERT OR IGNORE INTO node_settings (id, telemetry_enabled, keep_awake, paused, headless_mode, default_action_rules_json, updated_at)
           VALUES (1, 0, 0, 0, 1, '{}', ?)`
        )
        .run(updatedAt);
      return {
        telemetryEnabled: false,
        keepAwake: false,
        paused: false,
        agentAutoApprove: false,
        agentAutoApproveExpiresAt: null,
        headlessMode: true,
        defaultActionRules: {},
        updatedAt,
      };
    }

    return {
      telemetryEnabled: row.telemetry_enabled === 1,
      keepAwake: row.keep_awake === 1,
      paused: row.paused === 1 || row.remote_paused === 1,
      localPaused: row.paused === 1,
      remotePaused: row.remote_paused === 1,
      agentAutoApprove: row.agent_auto_approve === 1,
      agentAutoApproveExpiresAt: row.agent_auto_approve_expires_at,
      headlessMode: row.headless_mode !== 0,
      defaultActionRules: parseActionRulesJson(row.default_action_rules_json),
      updatedAt: row.updated_at,
    };
  }

  public setAgentControls(enabled: boolean, expiresAt: string | null): NodeSettings {
    const expiry = expiresAt === null ? null : new Date(expiresAt).toISOString();
    const current = this.getSettings();
    if (current.agentAutoApprove === enabled && current.agentAutoApproveExpiresAt === expiry) return current;
    this.db.query(`UPDATE node_settings SET agent_auto_approve = ?, agent_auto_approve_expires_at = ?,
      updated_at = ? WHERE id = 1`).run(enabled ? 1 : 0, expiry, nowIso());
    return this.getSettings();
  }

  public setHeadlessMode(enabled: boolean): NodeSettings {
    const current = this.getSettings();
    if (current.headlessMode === enabled) return current;
    this.db
      .query(`UPDATE node_settings SET headless_mode = ?, updated_at = ? WHERE id = 1`)
      .run(enabled ? 1 : 0, nowIso());
    return this.getSettings();
  }

  public setTelemetryEnabled(enabled: boolean): NodeSettings {
    const current = this.getSettings();
    const updatedAt = nowIso();
    const flag = enabled ? 1 : 0;

    this.db
      .query(
        `UPDATE node_settings
         SET telemetry_enabled = ?, updated_at = ?
         WHERE id = 1`
      )
      .run(flag, updatedAt);

    return { ...current, telemetryEnabled: enabled, updatedAt };
  }

  public getKeepAwake(): boolean {
    return this.getSettings().keepAwake === true;
  }

  public setKeepAwake(enabled: boolean): NodeSettings {
    const current = this.getSettings();
    const updatedAt = nowIso();
    const flag = enabled ? 1 : 0;

    this.db
      .query(
        `UPDATE node_settings
         SET keep_awake = ?, updated_at = ?
         WHERE id = 1`
      )
      .run(flag, updatedAt);

    return { ...current, keepAwake: enabled, updatedAt };
  }

  public getPaused(): boolean {
    return this.getSettings().paused === true;
  }

  public setPaused(paused: boolean): NodeSettings {
    const updatedAt = nowIso();
    const flag = paused ? 1 : 0;

    this.db
      .query(
        `UPDATE node_settings
         SET paused = ?, updated_at = ?,
             agent_auto_approve = CASE WHEN ? = 1 AND agent_auto_approve_expires_at IS NULL
                                       THEN 0 ELSE agent_auto_approve END
         WHERE id = 1`
      )
      .run(flag, updatedAt, flag);

    this.controls.notify();
    return this.getSettings();
  }

  // A hosted resume can only release a pause set by that account.
  public setRemotePaused(paused: boolean): void {
    this.db.query("UPDATE node_settings SET remote_paused = ?, updated_at = ? WHERE id = 1")
      .run(paused ? 1 : 0, nowIso());
    this.controls.notify();
  }

  public getDefaultActionRules(): ActionRuleMap {
    return this.getSettings().defaultActionRules ?? {};
  }

  public setDefaultActionRules(rules: ActionRuleMap): NodeSettings {
    const parsed = ActionRuleMapSchema.safeParse(rules);
    if (!parsed.success) {
      throw new HansonError("VALIDATION_ERROR", "Invalid defaultActionRules map");
    }

    const current = this.getSettings();
    const updatedAt = nowIso();

    this.db
      .query(
        `UPDATE node_settings
         SET default_action_rules_json = ?, updated_at = ?
         WHERE id = 1`
      )
      .run(JSON.stringify(parsed.data), updatedAt);

    return { ...current, defaultActionRules: parsed.data, updatedAt };
  }

  public exportPrivacyData(homeDir: string): PrivacyExport {
    return {
      exportedAt: nowIso(),
      homeDir,
      settings: this.getSettings(),
      profiles: this.listProfiles(),
      clients: this.listClients(),
      policies: this.listPolicies(),
      approvals: this.listApprovals(),
      auditLogs: this.listAudit(1000),
      dataBoundaryNote: DATA_BOUNDARY_NOTE,
    };
  }

  public resetGuestData(): void {
    const resetTx = this.db.transaction(() => {
      this.db.exec("DELETE FROM setting_change_requests;");
      this.db.exec("DELETE FROM policy_change_requests;");
      this.db.exec("DELETE FROM policy_cascade_rules;");
      this.db.exec("DELETE FROM workflows;");
      this.db.exec("DELETE FROM write_approvals;");
      this.db.exec("DELETE FROM origin_policies;");
      this.db.exec("DELETE FROM audit_logs;");
      this.db.exec("DELETE FROM clients;");
      this.db.exec("DELETE FROM profiles;");
      this.controls.save(this.controls.read().revision,{hub:{},node:{},profiles:{},advanced:[],grants:[]});
      this.db
        .query(
          `UPDATE node_settings
           SET telemetry_enabled = 0, keep_awake = 0, paused = 0, agent_auto_approve = 0, agent_auto_approve_expires_at = NULL, default_action_rules_json = '{}', updated_at = ?
           WHERE id = 1`
        )
        .run(nowIso());
    });

    resetTx();
  }

  // --- 5-Level Deny-Wins Policy Cascade & Out-of-Band Policy Change Proposals ---

  public listPolicyCascadeRules(filter?: { activeOnly?: boolean }): PolicyCascadeRule[] {
    const where = filter?.activeOnly ? "WHERE revoked_at IS NULL" : "";
    const rows = this.db
      .query<
        {
          id: string;
          scope_level: PolicyCascadeLevel;
          node_id: string | null;
          profile_id: string | null;
          origin: string | null;
          action_category: ActionCategory | null;
          tier: PermissionTier;
          locked: number;
          note: string | null;
          updated_at: string;
          revoked_at: string | null;
        },
        []
      >(
        `SELECT id, scope_level, node_id, profile_id, origin, action_category,
                tier, locked, note, updated_at, revoked_at
         FROM policy_cascade_rules
         ${where}
         ORDER BY updated_at ASC, id ASC`
      )
      .all();

    return rows.map((row) => ({
      id: row.id,
      scopeLevel: row.scope_level,
      nodeId: row.node_id,
      profileId: row.profile_id,
      origin: row.origin,
      actionCategory: row.action_category,
      tier: row.tier,
      locked: row.locked === 1,
      note: row.note,
      updatedAt: row.updated_at,
      revokedAt: row.revoked_at,
    }));
  }

  public upsertPolicyCascadeRule(params: {
    id?: string;
    scopeLevel: PolicyCascadeLevel;
    nodeId?: string | null;
    profileId?: string | null;
    origin?: string | null;
    actionCategory?: ActionCategory | null;
    tier: PermissionTier;
    locked?: boolean;
    note?: string | null;
  }): PolicyCascadeRule {
    const id = params.id?.trim() || `cas_${randomHex(8)}`;
    const origin = params.origin ? parsePolicyOrigin(params.origin) : null;
    const now = nowIso();
    const lockedInt = params.locked ? 1 : 0;

    this.db
      .query(
        `INSERT INTO policy_cascade_rules
          (id, scope_level, node_id, profile_id, origin, action_category, tier, locked, note, updated_at, revoked_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
         ON CONFLICT(id) DO UPDATE SET
           scope_level = excluded.scope_level,
           node_id = excluded.node_id,
           profile_id = excluded.profile_id,
           origin = excluded.origin,
           action_category = excluded.action_category,
           tier = excluded.tier,
           locked = excluded.locked,
           note = excluded.note,
           updated_at = excluded.updated_at,
           revoked_at = NULL`
      )
      .run(
        id,
        params.scopeLevel,
        params.nodeId ?? null,
        params.profileId ?? null,
        origin,
        params.actionCategory ?? null,
        params.tier,
        lockedInt,
        params.note ?? null,
        now
      );

    if (params.tier === "block") this.controls.notify();
    return {
      id,
      scopeLevel: params.scopeLevel,
      nodeId: params.nodeId ?? null,
      profileId: params.profileId ?? null,
      origin,
      actionCategory: params.actionCategory ?? null,
      tier: params.tier,
      locked: params.locked === true,
      note: params.note ?? null,
      updatedAt: now,
      revokedAt: null,
    };
  }

  public revokePolicyCascadeRule(ruleId: string): boolean {
    const res = this.db
      .query(
        `UPDATE policy_cascade_rules
         SET revoked_at = ?, updated_at = ?
         WHERE id = ? AND revoked_at IS NULL`
      )
      .run(nowIso(), nowIso(), ruleId);
    return res.changes > 0;
  }

  public quarantineProposal(kind: "policy" | "setting", id: string, reason: string): void {
    const table = kind === "policy" ? "policy_change_requests" : "setting_change_requests";
    this.db.query(`UPDATE ${table} SET cloud_quarantined_at = ?, cloud_quarantine_reason = ? WHERE id = ?`)
      .run(nowIso(), reason, id);
  }

  public listPolicyChangeRequests(filter?: {
    status?: PolicyChangeRequestStatus;
    forUpload?: boolean;
  }): PolicyChangeRequestRecord[] {
    const now = nowIso();
    this.db
      .query(
        `UPDATE policy_change_requests
         SET status = 'expired'
         WHERE status = 'pending' AND expires_at <= ?`
      )
      .run(now);

    const where = [filter?.status && "status = ?", filter?.forUpload && "cloud_quarantined_at IS NULL"]
      .filter(Boolean).join(" AND ");
    const params = filter?.status ? [filter.status] : [];
    const rows = this.db
      .query<
        {
          id: string;
          node_id: string | null;
          client_id: string;
          profile_id: string;
          origin: string;
          action_category: ActionCategory | null;
          requested_tier: PermissionTier;
          reason: string;
          status: PolicyChangeRequestStatus;
          created_at: string;
          expires_at: string;
          decided_at: string | null;
        },
        string[]
      >(
        `SELECT id, node_id, client_id, profile_id, origin, action_category,
                requested_tier, reason, status, created_at, expires_at, decided_at
         FROM policy_change_requests
         ${where ? "WHERE " + where : ""}
         ORDER BY created_at DESC`
      )
      .all(...params);

    return rows.map((row) => ({
      id: row.id,
      nodeId: row.node_id,
      clientId: row.client_id,
      profileId: row.profile_id,
      origin: row.origin,
      actionCategory: row.action_category,
      requestedTier: row.requested_tier,
      reason: row.reason,
      status: row.status,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      decidedAt: row.decided_at,
    }));
  }

  public createPolicyChangeRequest(params: {
    clientId: string;
    profileId: string;
    origin: string;
    actionCategory?: ActionCategory | null;
    requestedTier: PermissionTier;
    reason: string;
    ttlSeconds?: number;
    nodeId?: string | null;
  }): PolicyChangeRequestRecord {
    const client = this.getClient(params.clientId);
    if (!client) {
      throw new HansonError("CLIENT_NOT_FOUND", `Client '${params.clientId}' not found`);
    }
    if (client.revokedAt !== null) {
      throw new HansonError("UNAUTHORIZED", `Client '${params.clientId}' has been revoked`);
    }
    const profile = this.getProfile(params.profileId);
    if (!profile) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile '${params.profileId}' not found`);
    }
    const canonicalOrigin = parsePolicyOrigin(params.origin);
    const id = `pcr_${randomHex(8)}`;
    const nowMs = Date.now();
    const createdAt = new Date(nowMs).toISOString();
    const ttlMs = Math.max(60, Math.min(86_400, params.ttlSeconds ?? 3600)) * 1000;
    const expiresAt = new Date(nowMs + ttlMs).toISOString();
    const cleanReason = params.reason.trim().slice(0, 240);

    this.db
      .query(
        `INSERT INTO policy_change_requests
          (id, node_id, client_id, profile_id, origin, action_category, requested_tier, reason, status, created_at, expires_at, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL)`
      )
      .run(
        id,
        params.nodeId ?? null,
        client.id,
        profile.id,
        canonicalOrigin,
        params.actionCategory ?? null,
        params.requestedTier,
        cleanReason,
        createdAt,
        expiresAt
      );

    return {
      id,
      nodeId: params.nodeId ?? null,
      clientId: client.id,
      profileId: profile.id,
      origin: canonicalOrigin,
      actionCategory: params.actionCategory ?? null,
      requestedTier: params.requestedTier,
      reason: cleanReason,
      status: "pending",
      createdAt,
      expiresAt,
      decidedAt: null,
    };
  }

  public decidePolicyChangeRequest(
    requestId: string,
    decision: "approved" | "denied",
    grantedTier?: PermissionTier,
    source?: "elicitation"
  ): PolicyChangeRequestRecord {
    const decideTx = this.db.transaction((): PolicyChangeRequestRecord => {
      const now = nowIso();
      this.db
        .query(
          `UPDATE policy_change_requests
           SET status = 'expired'
           WHERE id = ? AND status = 'pending' AND expires_at <= ?`
        )
        .run(requestId, now);

      const row = this.db
        .query<
          {
            id: string;
            node_id: string | null;
            client_id: string;
            profile_id: string;
            origin: string;
            action_category: ActionCategory | null;
            requested_tier: PermissionTier;
            reason: string;
            status: PolicyChangeRequestStatus;
            created_at: string;
            expires_at: string;
            decided_at: string | null;
          },
          [string]
        >(
          `SELECT id, node_id, client_id, profile_id, origin, action_category,
                  requested_tier, reason, status, created_at, expires_at, decided_at
           FROM policy_change_requests WHERE id = ?`
        )
        .get(requestId);

      if (!row) {
        throw new HansonError("POLICY_NOT_FOUND", `Policy change request '${requestId}' not found`);
      }
      if (row.status !== "pending") {
        throw new HansonError(
          "VALIDATION_ERROR",
          `Policy change request '${requestId}' is already '${row.status}'`
        );
      }

      if (decision === "approved") {
        const client = this.getClient(row.client_id);
        if (!client || client.revokedAt !== null) {
          throw new HansonError("UNAUTHORIZED", "Proposing client has been revoked or removed");
        }
        if (source === "elicitation") {
          // Recheck after the chat round trip, under the same write lock as the grant.
          const profile = this.getProfile(row.profile_id);
          const defaults = this.getDefaultActionRules();
          const controls = this.controls.read().controls;
          const resolved = resolveControls(controls, {
            origin: row.origin,
            profileId: row.profile_id,
            clientId: client.id,
          });
          const optOutVisible =
            profile?.isProtected === false &&
            defaults.read !== "block" &&
            !resolved.strictMode &&
            resolved.read;
          const visible =
            optOutVisible ||
            this.listPolicies({ clientId: client.id, profileId: row.profile_id, activeOnly: true })
              .some((policy) => policy.readAllowed || policy.interactMode !== "deny");
          const rules = this.listPolicyCascadeRules({ activeOnly: true });
          const targetAction = row.action_category ?? "read";
          const wildcardOverlapBlocked = !row.action_category && row.origin.includes("://*.") &&
            rules.some((rule) =>
              rule.tier === "block" &&
              (rule.profileId === null || rule.profileId === row.profile_id) &&
              (rule.actionCategory === null || rule.actionCategory === "read") &&
              rule.origin !== null && matchesPolicyOrigin(row.origin, rule.origin)
            );
          const blocked = defaults[targetAction] === "block" ||
            evaluatePolicyCascade(rules, {
              profileId: row.profile_id, origin: row.origin, actionCategory: targetAction,
            }).tier === "block" ||
            wildcardOverlapBlocked;
          if (controls.clients?.[client.id]?.disabled || !visible || profile?.isProtected !== false || this.getPaused() || blocked) {
            throw new HansonError("FORBIDDEN", "Inline approval is unavailable for this request");
          }
        }
      }

      this.db
        .query(
          `UPDATE policy_change_requests
           SET status = ?, decided_at = ?
           WHERE id = ? AND status = 'pending'`
        )
        .run(decision, now, requestId);

      // Only the explicit operator decision can override the requested tier.
      if (decision === "approved") {
        const effectiveTier: PermissionTier = grantedTier ?? row.requested_tier;
        const existing = this.getActivePolicy(row.client_id, row.profile_id, row.origin);
        if (row.action_category) {
          const mergedRules: ActionRuleMap = {
            ...(existing?.actionRules ?? {}),
            [row.action_category]: effectiveTier,
          };
          this.upsertPolicy({
            clientId: row.client_id,
            profileId: row.profile_id,
            origin: row.origin,
            readAllowed: existing ? existing.readAllowed : effectiveTier !== "block",
            interactMode: existing?.interactMode ?? "approve",
            actionRules: mergedRules,
            expiresAt: existing?.expiresAt ?? null,
          });
        } else {
          const interactMode: InteractMode =
            effectiveTier === "auto"
              ? "allow"
              : effectiveTier === "ask"
                ? "approve"
                : "deny";
          this.upsertPolicy({
            clientId: row.client_id,
            profileId: row.profile_id,
            origin: row.origin,
            readAllowed: effectiveTier !== "block",
            interactMode,
            actionRules: existing?.actionRules,
            expiresAt: existing?.expiresAt ?? null,
          });
        }
      }

      return {
        id: row.id,
        nodeId: row.node_id,
        clientId: row.client_id,
        profileId: row.profile_id,
        origin: row.origin,
        actionCategory: row.action_category,
        requestedTier: row.requested_tier,
        reason: row.reason,
        status: decision,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        decidedAt: now,
      };
    });

    return decideTx();
  }

  public listSettingChangeRequests(filter?: {
    status?: PolicyChangeRequestStatus;
    forUpload?: boolean;
  }): SettingChangeRequestRecord[] {
    const now = nowIso();
    this.db
      .query(
        `UPDATE setting_change_requests
         SET status = 'expired'
         WHERE status = 'pending' AND expires_at <= ?`
      )
      .run(now);

    const where = [filter?.status && "status = ?", filter?.forUpload && "cloud_quarantined_at IS NULL"]
      .filter(Boolean).join(" AND ");
    const params = filter?.status ? [filter.status] : [];
    const rows = this.db
      .query<
        {
          id: string;
          client_id: string;
          setting: SettingChangeTarget;
          profile_id: string | null;
          requested_value: number;
          reason: string;
          status: PolicyChangeRequestStatus;
          created_at: string;
          expires_at: string;
          decided_at: string | null;
        },
        string[]
      >(
        `SELECT id, client_id, setting, profile_id, requested_value,
                reason, status, created_at, expires_at, decided_at
         FROM setting_change_requests
         ${where ? "WHERE " + where : ""}
         ORDER BY created_at DESC`
      )
      .all(...params);

    return rows.map((row) => ({
      id: row.id,
      clientId: row.client_id,
      setting: row.setting,
      profileId: row.profile_id,
      requestedValue: row.requested_value === 1,
      reason: row.reason,
      status: row.status,
      createdAt: row.created_at,
      expiresAt: row.expires_at,
      decidedAt: row.decided_at,
    }));
  }

  public createSettingChangeRequest(params: {
    clientId: string;
    setting: SettingChangeTarget;
    profileId?: string | null;
    requestedValue: boolean;
    reason: string;
    ttlSeconds?: number;
  }): SettingChangeRequestRecord {
    const client = this.getClient(params.clientId);
    if (!client) {
      throw new HansonError("CLIENT_NOT_FOUND", `Client '${params.clientId}' not found`);
    }
    if (client.revokedAt !== null) {
      throw new HansonError("UNAUTHORIZED", `Client '${params.clientId}' has been revoked`);
    }

    let resolvedProfileId: string | null = null;
    if (params.setting === "autoLaunch" || params.setting === "stagingEnabled") {
      if (!params.profileId || params.profileId.trim().length === 0) {
        throw new HansonError(
          "VALIDATION_ERROR",
          `profileId is required when proposing a ${params.setting} setting change`
        );
      }
      const profile = this.getProfile(params.profileId);
      if (!profile) {
        throw new HansonError("PROFILE_NOT_FOUND", `Profile '${params.profileId}' not found`);
      }
      resolvedProfileId = profile.id;
    }

    const id = `scr_${randomHex(8)}`;
    const nowMs = Date.now();
    const createdAt = new Date(nowMs).toISOString();
    const ttlMs = Math.max(60, Math.min(86_400, params.ttlSeconds ?? 3600)) * 1000;
    const expiresAt = new Date(nowMs + ttlMs).toISOString();
    const cleanReason = params.reason.trim().slice(0, 240);

    this.db
      .query(
        `INSERT INTO setting_change_requests
          (id, client_id, setting, profile_id, requested_value, reason, status, created_at, expires_at, decided_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL)`
      )
      .run(
        id,
        client.id,
        params.setting,
        resolvedProfileId,
        params.requestedValue ? 1 : 0,
        cleanReason,
        createdAt,
        expiresAt
      );

    return {
      id,
      clientId: client.id,
      setting: params.setting,
      profileId: resolvedProfileId,
      requestedValue: params.requestedValue,
      reason: cleanReason,
      status: "pending",
      createdAt,
      expiresAt,
      decidedAt: null,
    };
  }

  public decideSettingChangeRequest(
    requestId: string,
    decision: "approved" | "denied"
  ): SettingChangeRequestRecord {
    const decideTx = this.db.transaction((): SettingChangeRequestRecord => {
      const now = nowIso();
      this.db
        .query(
          `UPDATE setting_change_requests
           SET status = 'expired'
           WHERE id = ? AND status = 'pending' AND expires_at <= ?`
        )
        .run(requestId, now);

      const row = this.db
        .query<
          {
            id: string;
            client_id: string;
            setting: SettingChangeTarget;
            profile_id: string | null;
            requested_value: number;
            reason: string;
            status: PolicyChangeRequestStatus;
            created_at: string;
            expires_at: string;
            decided_at: string | null;
          },
          [string]
        >(
          `SELECT id, client_id, setting, profile_id, requested_value,
                  reason, status, created_at, expires_at, decided_at
           FROM setting_change_requests WHERE id = ?`
        )
        .get(requestId);

      if (!row) {
        throw new HansonError("POLICY_NOT_FOUND", `Setting change request '${requestId}' not found`);
      }
      if (row.status !== "pending") {
        throw new HansonError(
          "VALIDATION_ERROR",
          `Setting change request '${requestId}' is already '${row.status}'`
        );
      }

      if (decision === "approved") {
        const client = this.getClient(row.client_id);
        if (!client || client.revokedAt !== null) {
          throw new HansonError("UNAUTHORIZED", "Proposing client has been revoked or removed");
        }
      }

      this.db
        .query(
          `UPDATE setting_change_requests
           SET status = ?, decided_at = ?
           WHERE id = ? AND status = 'pending'`
        )
        .run(decision, now, requestId);

      const requestedBool = row.requested_value === 1;
      // Apply node/profile settings strictly after explicit out-of-band human approval.
      if (decision === "approved") {
        if (row.setting === "autoLaunch" || row.setting === "stagingEnabled") {
          if (!row.profile_id) {
            throw new HansonError(
              "VALIDATION_ERROR",
              `Setting change request '${requestId}' is missing profile_id`
            );
          }
          this.updateProfile(
            row.profile_id,
            row.setting === "autoLaunch"
              ? { autoLaunch: requestedBool }
              : { stagingEnabled: requestedBool }
          );
        } else if (row.setting === "keepAwake") {
          this.setKeepAwake(requestedBool);
        } else {
          this.setTelemetryEnabled(requestedBool);
        }
      }

      return {
        id: row.id,
        clientId: row.client_id,
        setting: row.setting,
        profileId: row.profile_id,
        requestedValue: requestedBool,
        reason: row.reason,
        status: decision,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        decidedAt: now,
      };
    });

    return decideTx();
  }

  /**
   * Mark overdue pending requests as `expired` and prune decided/expired history older than `retentionDays`.
   * Keeps recent expired audit history visible while preventing unbounded table growth.
   */
  public pruneExpiredRequests(retentionDays = 14): {
    expiredCount: number;
    prunedCount: number;
  } {
    const now = nowIso();
    const safeDays = Math.max(1, Math.min(Math.floor(retentionDays), 90));
    const cutoff = new Date(Date.now() - safeDays * 86_400_000).toISOString();

    const sweepTx = this.db.transaction(() => {
      const expA = this.db
        .query(
          `UPDATE write_approvals SET status = 'expired'
           WHERE status IN ('pending', 'approved') AND expires_at <= ?`
        )
        .run(now).changes;
      const expP = this.db
        .query(
          `UPDATE policy_change_requests SET status = 'expired'
           WHERE status = 'pending' AND expires_at <= ?`
        )
        .run(now).changes;
      const expS = this.db
        .query(
          `UPDATE setting_change_requests SET status = 'expired'
           WHERE status = 'pending' AND expires_at <= ?`
        )
        .run(now).changes;

      const delA = this.db
        .query(
          `DELETE FROM write_approvals
           WHERE status <> 'pending' AND COALESCE(decided_at, expires_at, created_at) < ?`
        )
        .run(cutoff).changes;
      const delP = this.db
        .query(
          `DELETE FROM policy_change_requests
           WHERE status <> 'pending' AND COALESCE(decided_at, expires_at, created_at) < ?`
        )
        .run(cutoff).changes;
      const delS = this.db
        .query(
          `DELETE FROM setting_change_requests
           WHERE status <> 'pending' AND COALESCE(decided_at, expires_at, created_at) < ?`
        )
        .run(cutoff).changes;
      // Cap audit_logs retention so long-running always-on daemons do not grow SQLite unbounded.
      const delAuditAge = this.db
        .query(`DELETE FROM audit_logs WHERE ts < ?`)
        .run(cutoff).changes;
      const delAuditCap = this.db
        .query(
          `DELETE FROM audit_logs
           WHERE id NOT IN (SELECT id FROM audit_logs ORDER BY id DESC LIMIT 10000)`
        )
        .run().changes;

      return {
        expiredCount: expA + expP + expS,
        prunedCount: delA + delP + delS + delAuditAge + delAuditCap,
      };
    });

    return sweepTx();
  }

  /** Reclaim WAL pages during idle periods without blocking active traffic. */
  public checkpointWal(): void {
    try {
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    } catch {
      // Best-effort WAL maintenance only.
    }
  }
}
