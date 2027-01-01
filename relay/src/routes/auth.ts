import type { RelayEnv } from "../node-relay-do";
import { callSupabaseRpc, resolveSupabaseConfig, type RelayFetchFn } from "../oauth";
import {
  RELAY_MIN_SECRET_LENGTH,
  RELAY_SECRET_HEADER,
  constantTimeEqual,
  jsonSecurityResponse,
  normalizeRelayTier,
  sha256Hex,
  type RelayTier,
} from "../protocol";
import { BEARER_HEADER_PATTERN } from "./cors-and-headers";

const TAKEOVER_JWT_CACHE_TTL_MS = 15_000;
const TAKEOVER_JWT_CACHE_MAX_ENTRIES = 500;

interface CachedNodeAuth {
  readonly authorized: true;
  readonly relayTier: RelayTier;
  readonly expiresAtMs: number;
}

interface CachedTakeoverJwtAuth {
  readonly relayTier: RelayTier;
  readonly expiresAtMs: number;
}

export type RelayAdminAuthResult =
  | { readonly ok: true; readonly relayTier: RelayTier }
  | { readonly ok: false; readonly response: Response };

function parseVerifyNodeTokenPayload(
  payload: unknown
): { authorized: boolean; relayTier: RelayTier } | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return null;
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.authorized !== "boolean") {
    return null;
  }
  return {
    authorized: record.authorized,
    relayTier: normalizeRelayTier(record.relay_tier),
  };
}

export interface RelayAuthenticatorConfig {
  fetchImpl?: RelayFetchFn;
  now: () => number;
  authCacheTtlMs: number;
  authCacheMaxEntries: number;
  supabaseAuthTimeoutMs: number;
}

export interface RelayAuthenticator {
  authenticateRelayAdminRequest(request: Request, env: RelayEnv, nodeId: string): Promise<RelayAdminAuthResult>;
  authenticateTakeoverWithSupabaseJwt(
    supabaseOrigin: string,
    serviceRoleKey: string,
    nodeId: string,
    bearerToken: string,
    cacheKey?: string
  ): Promise<RelayAdminAuthResult>;
  authenticateTakeoverRequest(request: Request, env: RelayEnv, nodeId: string): Promise<RelayAdminAuthResult>;
  getCachedTakeoverJwt(cacheKey: string, nowMs: number): CachedTakeoverJwtAuth | null;
  setCachedTakeoverJwt(cacheKey: string, relayTier: RelayTier, nowMs: number): void;
  deleteCachedTakeoverJwt(cacheKey: string): void;
  now(): number;
  clear(): void;
}

export function createRelayAuthenticator(config: RelayAuthenticatorConfig): RelayAuthenticator {
  const authCache = new Map<string, CachedNodeAuth>();
  const takeoverJwtCache = new Map<string, CachedTakeoverJwtAuth>();
  const { now, authCacheTtlMs, authCacheMaxEntries, supabaseAuthTimeoutMs } = config;

  function getCachedAuth(cacheKey: string, nowMs: number): CachedNodeAuth | null {
    const entry = authCache.get(cacheKey);
    if (!entry) return null;
    if (entry.expiresAtMs <= nowMs) {
      authCache.delete(cacheKey);
      return null;
    }
    return entry;
  }

  function setCachedAuth(cacheKey: string, relayTier: RelayTier, nowMs: number): void {
    for (const [key, entry] of authCache.entries()) {
      if (entry.expiresAtMs <= nowMs) authCache.delete(key);
    }
    while (authCache.size >= authCacheMaxEntries) {
      const oldestKey = authCache.keys().next().value;
      if (oldestKey === undefined) break;
      authCache.delete(oldestKey);
    }
    authCache.set(cacheKey, {
      authorized: true,
      relayTier,
      expiresAtMs: nowMs + authCacheTtlMs,
    });
  }

  function getCachedTakeoverJwt(cacheKey: string, nowMs: number): CachedTakeoverJwtAuth | null {
    const entry = takeoverJwtCache.get(cacheKey);
    if (!entry) return null;
    if (entry.expiresAtMs <= nowMs) {
      takeoverJwtCache.delete(cacheKey);
      return null;
    }
    return entry;
  }

  function setCachedTakeoverJwt(cacheKey: string, relayTier: RelayTier, nowMs: number): void {
    for (const [key, entry] of takeoverJwtCache.entries()) {
      if (entry.expiresAtMs <= nowMs) takeoverJwtCache.delete(key);
    }
    while (takeoverJwtCache.size >= TAKEOVER_JWT_CACHE_MAX_ENTRIES) {
      const oldestKey = takeoverJwtCache.keys().next().value;
      if (oldestKey === undefined) break;
      takeoverJwtCache.delete(oldestKey);
    }
    takeoverJwtCache.set(cacheKey, {
      relayTier,
      expiresAtMs: nowMs + TAKEOVER_JWT_CACHE_TTL_MS,
    });
  }

  async function authenticateWithSupabase(
    supabaseOrigin: string,
    serviceRoleKey: string,
    nodeId: string,
    providedSecret: string
  ): Promise<RelayAdminAuthResult> {
    if (providedSecret.length === 0) {
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: "UNAUTHORIZED", message: "Valid relay authentication secret required" } },
          401
        ),
      };
    }

    const tokenHash = await sha256Hex(providedSecret);
    const cacheKey = `${nodeId}:${tokenHash}`;
    const cached = getCachedAuth(cacheKey, now());
    if (cached) {
      return { ok: true, relayTier: cached.relayTier };
    }

    const rpcResult = await callSupabaseRpc(
      supabaseOrigin,
      serviceRoleKey,
      "verify_node_relay_token",
      {
        p_node_id: nodeId,
        p_token_hash: tokenHash,
      },
      supabaseAuthTimeoutMs,
      config.fetchImpl
    );

    if (!rpcResult.ok) {
      return {
        ok: false,
        response: jsonSecurityResponse(
          {
            error: {
              code: "RELAY_AUTH_UNAVAILABLE",
              message:
                rpcResult.reason === "network_error"
                  ? "Relay credential verification timed out or failed"
                  : "Unable to verify node relay credentials",
            },
          },
          503
        ),
      };
    }

    const parsed = parseVerifyNodeTokenPayload(rpcResult.payload);
    if (!parsed) {
      return {
        ok: false,
        response: jsonSecurityResponse(
          {
            error: {
              code: "RELAY_AUTH_UNAVAILABLE",
              message: "Invalid response from relay credential verifier",
            },
          },
          503
        ),
      };
    }

    if (!parsed.authorized) {
      authCache.delete(cacheKey);
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: "UNAUTHORIZED", message: "Valid relay authentication secret required" } },
          401
        ),
      };
    }

    setCachedAuth(cacheKey, parsed.relayTier, now());
    return { ok: true, relayTier: parsed.relayTier };
  }

  async function authenticateRelayAdminRequest(
    request: Request,
    env: RelayEnv,
    nodeId: string
  ): Promise<RelayAdminAuthResult> {
    const providedSecret = request.headers.get(RELAY_SECRET_HEADER)?.trim() ?? "";
    const supabase = resolveSupabaseConfig(env);

    if (supabase.ok) {
      return authenticateWithSupabase(supabase.origin, supabase.serviceRoleKey, nodeId, providedSecret);
    }
    if (supabase.configured) {
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: supabase.code, message: supabase.message } },
          503
        ),
      };
    }

    const configuredSecret =
      typeof env.RELAY_AUTH_SECRET === "string" ? env.RELAY_AUTH_SECRET.trim() : "";

    if (configuredSecret.length < RELAY_MIN_SECRET_LENGTH) {
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: "RELAY_MISCONFIGURED", message: "Relay authentication secret is not set" } },
          503
        ),
      };
    }

    if (providedSecret.length === 0 || !constantTimeEqual(providedSecret, configuredSecret)) {
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: "UNAUTHORIZED", message: "Valid relay authentication secret required" } },
          401
        ),
      };
    }

    const allowedNodeId =
      typeof env.RELAY_ALLOWED_NODE_ID === "string" ? env.RELAY_ALLOWED_NODE_ID.trim() : "";
    if (allowedNodeId.length > 0 && nodeId !== allowedNodeId) {
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: "FORBIDDEN", message: "Relay secret is not authorized for this node" } },
          403
        ),
      };
    }

    return { ok: true, relayTier: "free" };
  }

  async function fetchSupabaseJsonWithTimeout(
    url: string,
    headers: Record<string, string>
  ): Promise<{ ok: true; status: number; payload: unknown } | { ok: false }> {
    const fetchFn = config.fetchImpl ?? fetch;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), supabaseAuthTimeoutMs);
    try {
      const response = await fetchFn(url, {
        method: "GET",
        headers,
        signal: controller.signal,
      });
      let payload: unknown = null;
      try {
        payload = await response.json();
      } catch {
        payload = null;
      }
      return { ok: true, status: response.status, payload };
    } catch {
      return { ok: false };
    } finally {
      clearTimeout(timer);
    }
  }

  async function authenticateTakeoverWithSupabaseJwt(
    supabaseOrigin: string,
    serviceRoleKey: string,
    nodeId: string,
    bearerToken: string,
    cacheKey?: string
  ): Promise<RelayAdminAuthResult> {
    const clearCache = (): void => {
      if (cacheKey) takeoverJwtCache.delete(cacheKey);
    };

    const fetchTransientSafe = async (
      url: string,
      headers: Record<string, string>
    ): Promise<{ ok: true; status: number; payload: unknown } | { ok: false }> => {
      const first = await fetchSupabaseJsonWithTimeout(url, headers);
      if (first.ok && first.status < 500) {
        return first;
      }
      // One bounded retry absorbs transient Supabase cold-start / 5xx blips on read-only
      // ownership verification while remaining strictly fail-closed on 401/403 and non-matches.
      await new Promise((resolve) => setTimeout(resolve, 180));
      return fetchSupabaseJsonWithTimeout(url, headers);
    };

    const userResult = await fetchTransientSafe(`${supabaseOrigin}/auth/v1/user`, {
      Authorization: `Bearer ${bearerToken}`,
      apikey: serviceRoleKey,
      Accept: "application/json",
    });

    if (!userResult.ok) {
      clearCache();
      return {
        ok: false,
        response: jsonSecurityResponse(
          {
            error: {
              code: "RELAY_AUTH_UNAVAILABLE",
              message: "Supabase session verification timed out or failed",
            },
          },
          503
        ),
      };
    }

    if (userResult.status === 401 || userResult.status === 403) {
      clearCache();
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: "UNAUTHORIZED", message: "Valid Supabase session token required" } },
          401
        ),
      };
    }

    if (userResult.status < 200 || userResult.status >= 300) {
      clearCache();
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: "RELAY_AUTH_UNAVAILABLE", message: "Unable to verify Supabase session token" } },
          503
        ),
      };
    }

    const userRecord =
      userResult.payload && typeof userResult.payload === "object"
        ? (userResult.payload as { id?: unknown })
        : null;
    const userId = typeof userRecord?.id === "string" ? userRecord.id.trim() : "";
    if (userId.length === 0) {
      clearCache();
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: "UNAUTHORIZED", message: "Valid Supabase session token required" } },
          401
        ),
      };
    }

    const serviceHeaders = {
      apikey: serviceRoleKey,
      Authorization: `Bearer ${serviceRoleKey}`,
      Accept: "application/json",
    };

    const nodesResult = await fetchTransientSafe(
      `${supabaseOrigin}/rest/v1/nodes?select=id,relay_tier&id=eq.${encodeURIComponent(nodeId)}&owner_id=eq.${encodeURIComponent(userId)}&revoked_at=is.null&status=neq.revoked`,
      serviceHeaders
    );

    if (!nodesResult.ok || nodesResult.status < 200 || nodesResult.status >= 300) {
      clearCache();
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: "RELAY_AUTH_UNAVAILABLE", message: "Unable to verify node ownership" } },
          503
        ),
      };
    }

    const rows = Array.isArray(nodesResult.payload) ? nodesResult.payload : [];
    const matched = rows.find(
      (row): row is { id: string; relay_tier?: unknown } =>
        Boolean(row && typeof row === "object" && (row as { id?: unknown }).id === nodeId)
    );

    if (!matched) {
      clearCache();
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: "FORBIDDEN", message: "Authenticated user does not own this node" } },
          403
        ),
      };
    }

    return { ok: true, relayTier: normalizeRelayTier(matched.relay_tier) };
  }

  async function authenticateTakeoverRequest(
    request: Request,
    env: RelayEnv,
    nodeId: string
  ): Promise<RelayAdminAuthResult> {
    const providedSecret = request.headers.get(RELAY_SECRET_HEADER)?.trim() ?? "";
    const authHeader = request.headers.get("authorization")?.trim() ?? "";
    const bearerMatch = BEARER_HEADER_PATTERN.exec(authHeader);
    const bearerToken = bearerMatch?.[1]?.trim() ?? "";

    if (providedSecret.length > 0 || bearerToken.length === 0) {
      return authenticateRelayAdminRequest(request, env, nodeId);
    }

    const supabase = resolveSupabaseConfig(env);
    if (supabase.ok) {
      return authenticateTakeoverWithSupabaseJwt(
        supabase.origin,
        supabase.serviceRoleKey,
        nodeId,
        bearerToken
      );
    }
    if (supabase.configured) {
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: supabase.code, message: supabase.message } },
          503
        ),
      };
    }

    return authenticateRelayAdminRequest(request, env, nodeId);
  }

  return {
    authenticateRelayAdminRequest,
    authenticateTakeoverWithSupabaseJwt,
    authenticateTakeoverRequest,
    getCachedTakeoverJwt,
    setCachedTakeoverJwt,
    deleteCachedTakeoverJwt(cacheKey: string): void {
      takeoverJwtCache.delete(cacheKey);
    },
    now,
    clear(): void {
      authCache.clear();
      takeoverJwtCache.clear();
    },
  };
}
