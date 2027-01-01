import { callSupabaseRpc, resolveSupabaseConfig, type RelayFetchFn } from "../oauth";
import { sha256Hex, type RelayTier } from "../protocol";
import { parseVerifyNodeTokenPayload } from "./helpers";
import type { DoTokenVerifyResult, RelayWorkerEnv } from "./types";

interface CachedDoNodeToken {
  readonly relayTier: RelayTier;
  readonly expiresAtMs: number;
}

export interface DoTokenVerifierConfig {
  env: RelayWorkerEnv;
  authCacheTtlMs: number;
  authCacheMaxEntries: number;
  supabaseAuthTimeoutMs: number;
  fetchImpl?: RelayFetchFn;
  now: () => number;
}

/**
 * Positive-only bounded in-memory node token verifier for `NodeRelayDO`.
 * Only SHA-256 hex digests are stored in memory, never raw tokens.
 */
export class DoTokenVerifier {
  private readonly tokenCache = new Map<string, CachedDoNodeToken>();

  constructor(private readonly config: DoTokenVerifierConfig) {}

  private getCached(cacheKey: string, nowMs: number): CachedDoNodeToken | null {
    const entry = this.tokenCache.get(cacheKey);
    if (!entry) return null;
    if (entry.expiresAtMs <= nowMs) {
      this.tokenCache.delete(cacheKey);
      return null;
    }
    return entry;
  }

  private setCached(cacheKey: string, relayTier: RelayTier, nowMs: number): void {
    for (const [key, entry] of this.tokenCache.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        this.tokenCache.delete(key);
      }
    }
    while (this.tokenCache.size >= this.config.authCacheMaxEntries) {
      const oldestKey = this.tokenCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.tokenCache.delete(oldestKey);
    }
    this.tokenCache.set(cacheKey, {
      relayTier,
      expiresAtMs: nowMs + this.config.authCacheTtlMs,
    });
  }

  /**
   * Verify a per-node daemon token using a bounded 60s positive-only in-memory cache.
   * Negative matches and revocations immediately evict any cached entry; Supabase errors
   * always fail closed with `503 RELAY_AUTH_UNAVAILABLE`.
   */
  public async verifyNodeToken(
    nodeId: string,
    providedToken: string,
    options?: { forceRefresh?: boolean }
  ): Promise<DoTokenVerifyResult> {
    const trimmed = providedToken.trim();
    if (trimmed.length === 0) {
      return {
        ok: false,
        status: 401,
        code: "UNAUTHORIZED",
        message: "Valid relay authentication secret required",
      };
    }

    const supabase = resolveSupabaseConfig(this.config.env);
    if (!supabase.ok) {
      return {
        ok: false,
        status: 503,
        code: "RELAY_MISCONFIGURED",
        message: supabase.message,
      };
    }

    const tokenHash = await sha256Hex(trimmed);
    const cacheKey = `${nodeId}:${tokenHash}`;
    const nowMs = this.config.now();

    if (!options?.forceRefresh) {
      const cached = this.getCached(cacheKey, nowMs);
      if (cached) {
        return { ok: true, relayTier: cached.relayTier, cached: true };
      }
    }

    const rpcResult = await callSupabaseRpc(
      supabase.origin,
      supabase.serviceRoleKey,
      "verify_node_relay_token",
      {
        p_node_id: nodeId,
        p_token_hash: tokenHash,
      },
      this.config.supabaseAuthTimeoutMs,
      this.config.fetchImpl
    );

    if (!rpcResult.ok) {
      // Fail closed on Supabase outage/timeout without serving stale cached authorization.
      return {
        ok: false,
        status: 503,
        code: "RELAY_AUTH_UNAVAILABLE",
        message:
          rpcResult.reason === "network_error"
            ? "Relay credential verification timed out or failed"
            : "Unable to verify node relay credentials",
      };
    }

    const parsed = parseVerifyNodeTokenPayload(rpcResult.payload);
    if (!parsed) {
      return {
        ok: false,
        status: 503,
        code: "RELAY_AUTH_UNAVAILABLE",
        message: "Invalid response from relay credential verifier",
      };
    }

    if (!parsed.authorized) {
      // Immediately evict any previously cached positive entry upon revocation/failure.
      this.tokenCache.delete(cacheKey);
      return {
        ok: false,
        status: 401,
        code: "UNAUTHORIZED",
        message: "Valid relay authentication secret required",
      };
    }

    this.setCached(cacheKey, parsed.relayTier, this.config.now());
    return { ok: true, relayTier: parsed.relayTier, cached: false };
  }
}
