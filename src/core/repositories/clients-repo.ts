import type { Database } from "bun:sqlite";
import { createHash, timingSafeEqual } from "node:crypto";
import {
  ClientScopeModeSchema,
  DisplayNameSchema,
  HansonError,
  SafeIdentifierSchema,
} from "../../contracts/schemas";
import type {
  ClientRecord,
  ClientScopeMode,
  CreatedClientResult,
} from "../../contracts/types";
import type { ControlStore } from "../controls";
import {
  TOKEN_DISPLAY_PREFIX_LENGTH,
  TOKEN_PREFIX_SEGMENT,
  generateClientToken,
  mapClientRow,
  nowIso,
  randomHex,
  sha256Hex,
  type ClientAuthRow,
  type ClientRow,
} from "./shared";

/** SQLite repository managing MCP clients, hashed bearer tokens, and transactional revocation. */
export class ClientsRepository {
  constructor(
    private readonly db: Database,
    private readonly controls: ControlStore
  ) {}

  listClients(): ClientRecord[] {
    const rows = this.db
      .query<ClientRow, []>(
        `SELECT id, name, token_prefix, created_at, revoked_at, scope_mode
         FROM clients
         ORDER BY created_at ASC`
      )
      .all();
    return rows.map(mapClientRow);
  }

  getClient(clientId: string): ClientRecord | null {
    const row = this.db
      .query<ClientRow, [string]>(
        `SELECT id, name, token_prefix, created_at, revoked_at, scope_mode
         FROM clients
         WHERE id = ?`
      )
      .get(clientId);
    return row ? mapClientRow(row) : null;
  }

  createClient(name: string, scopeMode: ClientScopeMode = "none"): CreatedClientResult {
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
  rotateClientToken(clientId: string): CreatedClientResult {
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

  /** Update a client's profile scope mode (`none` | `some` | `all_non_protected`). */
  setClientScope(clientId: string, scopeMode: ClientScopeMode): ClientRecord {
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

  /** Update an active client's display name (e.g., auto-detected from MCP initialize clientInfo). */
  renameClient(clientId: string, name: string): ClientRecord | null {
    const parsedName = DisplayNameSchema.safeParse(name);
    if (!parsedName.success) {
      return null;
    }
    const existing = this.getClient(clientId);
    if (!existing || existing.revokedAt !== null) {
      return null;
    }
    if (existing.name === parsedName.data) {
      return existing;
    }
    this.db
      .query(`UPDATE clients SET name = ? WHERE id = ? AND revoked_at IS NULL`)
      .run(parsedName.data, existing.id);
    return {
      ...existing,
      name: parsedName.data,
    };
  }

  /**
   * Idempotently ensure an external (OAuth-managed) client row exists with ZERO origin policies.
   * Preserves any existing row (including `revokedAt`) and uses a non-matchable placeholder hash
   * so external clients can never authenticate via direct loopback `Bearer hsn_...` tokens.
   */
  ensureExternalClient(clientId: string, name: string): ClientRecord {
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
  verifyClientToken(bearerToken: string): ClientRecord | null {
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
  revokeClient(clientId: string): boolean {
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

      const { controls, revision } = this.controls.read();
      controls.advanced = controls.advanced.filter((c) => c !== targetClientId);
      controls.grants = controls.grants.filter((g) => g.clientId !== targetClientId);
      controls.companions = controls.companions?.filter((c) => c.clientId !== targetClientId);
      this.controls.save(revision, controls);
      return true;
    });

    return revokeTx(clientId);
  }
}
