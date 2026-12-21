import { NodeRelayDO, type RelayWorkerEnv } from "./node-relay-do";
import {
  buildOAuthChallengeHeader,
  callSupabaseRpc,
  createOAuthTokenVerifier,
  handleAuthorizationServerMetadata,
  handleOAuthRegister,
  handleOAuthTokenExchange,
  handleProtectedResourceMetadata,
  resolveSupabaseConfig,
  type OAuthRuntimeConfig,
  type RelayFetchFn,
} from "./oauth";
import {
  RELAY_INTERNAL_TIER_HEADER,
  RELAY_MIN_SECRET_LENGTH,
  RELAY_OAUTH_CLIENT_ID_HEADER,
  RELAY_OAUTH_CLIENT_NAME_HEADER,
  RELAY_SECRET_HEADER,
  constantTimeEqual,
  readBoundedBodyBytes,
  isAllowedMcpMethod,
  isCatalogListen,
  RELAY_CATALOG_CAPABILITY_HEADER,
  isValidNodeId,
  jsonSecurityResponse,
  normalizeRelayTier,
  sha256Hex,
  type RelayTier,
} from "./protocol";

export { NodeRelayDO };
export type { RelayFetchFn, RelayWorkerEnv };

const NODE_VAULT_SETUP_PATTERN = /^\/nodes\/([^/]+)\/vault-setup$/;
const NODE_ROUTE_PATTERN = /^\/nodes\/([^/]+)\/(connect|status|mcp|takeover)$/;
const NODE_REVIEW_SHOT_PATTERN = /^\/nodes\/([^/]+)\/approvals\/([^/]+)\/review-screenshot$/;
const NODE_CHALLENGES_LIST_PATTERN = /^\/nodes\/([^/]+)\/challenges$/;
const NODE_CHALLENGE_ACTION_PATTERN = /^\/nodes\/([^/]+)\/challenges\/([^/]+)\/(respond|cancel)$/;
const TAKEOVER_CORS_ALLOWED_ORIGINS = new Set([
  "https://hansonhub.dev",
  "https://qa.hansonhub.dev",
]);

function resolveTakeoverCorsOrigin(request: Request): string | null {
  const rawOrigin = request.headers.get("origin")?.trim();
  if (!rawOrigin) return null;
  if (TAKEOVER_CORS_ALLOWED_ORIGINS.has(rawOrigin)) return rawOrigin;
  try {
    const parsed = new URL(rawOrigin);
    if (
      parsed.protocol === "http:" &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
    ) {
      return parsed.origin;
    }
  } catch {
    return null;
  }
  return null;
}

function withTakeoverCors(request: Request, response: Response): Response {
  const allowedOrigin = resolveTakeoverCorsOrigin(request);
  if (!allowedOrigin) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", allowedOrigin);
  headers.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type, X-HansonHub-Relay-Secret");
  headers.set("Access-Control-Max-Age", "600");
  headers.set("Vary", "Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}
const BEARER_HEADER_PATTERN = /^Bearer\s+(\S+)$/i;
const DEFAULT_AUTH_CACHE_TTL_MS = 60_000;
const DEFAULT_AUTH_CACHE_MAX_ENTRIES = 500;
const DEFAULT_SUPABASE_AUTH_TIMEOUT_MS = 4_000;

interface CachedNodeAuth {
  readonly authorized: true;
  readonly relayTier: RelayTier;
  readonly expiresAtMs: number;
}

type RelayAdminAuthResult =
  | { readonly ok: true; readonly relayTier: RelayTier }
  | { readonly ok: false; readonly response: Response };

export interface RelayWorkerDeps {
  fetchImpl?: RelayFetchFn;
  now?: () => number;
  authCacheTtlMs?: number;
  authCacheMaxEntries?: number;
  supabaseAuthTimeoutMs?: number;
}

/** Strip every internal relay/OAuth trust header from untrusted external ingress requests. */
function stripInternalRelayHeaders(headers: Headers): void {
  headers.delete(RELAY_SECRET_HEADER);
  headers.delete(RELAY_INTERNAL_TIER_HEADER);
  headers.delete("x-hansonhub-internal-vault-setup");
  headers.delete(RELAY_CATALOG_CAPABILITY_HEADER);
  headers.delete(RELAY_OAUTH_CLIENT_ID_HEADER);
  headers.delete(RELAY_OAUTH_CLIENT_NAME_HEADER);
}

type RelayUsageCheckResult =
  | { readonly ok: true; readonly relayTier?: RelayTier; readonly receipt?: string }
  | { readonly ok: false; readonly response: Response };

interface ParsedRelayUsagePayload {
  readonly allowed: boolean;
  readonly tier: RelayTier;
  readonly used: number;
  readonly cap: number | null;
  readonly nodesPaused: boolean;
  readonly periodResetAt: string | null;
}

/** Parse the JSON payload returned by `public.reserve_relay_usage`. */
function parseRelayUsagePayload(payload: unknown): ParsedRelayUsagePayload | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return null;
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.allowed !== "boolean") {
    return null;
  }
  const used = typeof record.used === "number" && Number.isFinite(record.used) ? record.used : 0;
  const cap =
    typeof record.cap === "number" && Number.isFinite(record.cap) ? record.cap : null;
  const nodesPaused = record.nodes_paused === true;
  const periodResetAt =
    typeof record.period_reset_at === "string" && record.period_reset_at.trim().length > 0
      ? record.period_reset_at.trim()
      : null;

  return {
    allowed: record.allowed,
    tier: normalizeRelayTier(record.tier),
    used,
    cap,
    nodesPaused,
    periodResetAt,
  };
}

/** Compute a bounded positive Retry-After duration (seconds) until the next UTC month rollover. */
function computeMonthlyRetryAfterSeconds(nowMs: number, periodResetAt: string | null): number {
  if (periodResetAt) {
    const parsed = Date.parse(periodResetAt);
    if (Number.isFinite(parsed) && parsed > nowMs) {
      return Math.max(60, Math.ceil((parsed - nowMs) / 1000));
    }
  }
  const nowDate = new Date(nowMs);
  const nextMonthMs = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() + 1, 1, 0, 0, 0);
  return Math.max(60, Math.ceil((nextMonthMs - nowMs) / 1000));
}

/** Parse the JSON payload returned by `public.verify_node_relay_token`. */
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

/**
 * Create a Cloudflare Worker handler with isolate-scoped bounded auth caches.
 * Supports multi-tenant per-node Supabase RPC verification (`verify_node_relay_token`),
 * OAuth 2.1 + PKCE discovery/registration/token exchange + universal `/mcp` routing,
 * and single-secret fallback (`RELAY_AUTH_SECRET`) for local/self-hosted tests.
 */
export function createRelayWorker(deps?: RelayWorkerDeps): {
  fetch(request: Request, env: RelayWorkerEnv): Promise<Response>;
  clearAuthCache(): void;
} {
  const authCache = new Map<string, CachedNodeAuth>();
  const now = deps?.now ?? Date.now;
  const authCacheTtlMs = Math.max(1, deps?.authCacheTtlMs ?? DEFAULT_AUTH_CACHE_TTL_MS);
  const authCacheMaxEntries = Math.max(1, deps?.authCacheMaxEntries ?? DEFAULT_AUTH_CACHE_MAX_ENTRIES);
  const supabaseAuthTimeoutMs = Math.max(
    1,
    deps?.supabaseAuthTimeoutMs ?? DEFAULT_SUPABASE_AUTH_TIMEOUT_MS
  );

  const oauthConfig: OAuthRuntimeConfig = {
    fetchImpl: deps?.fetchImpl,
    now,
    authCacheTtlMs,
    authCacheMaxEntries,
    supabaseAuthTimeoutMs,
  };
  const oauthTokenVerifier = createOAuthTokenVerifier(oauthConfig);

  function getCachedAuth(cacheKey: string, nowMs: number): CachedNodeAuth | null {
    const entry = authCache.get(cacheKey);
    if (!entry) {
      return null;
    }
    if (entry.expiresAtMs <= nowMs) {
      authCache.delete(cacheKey);
      return null;
    }
    return entry;
  }

  function setCachedAuth(cacheKey: string, relayTier: RelayTier, nowMs: number): void {
    // Prune expired entries first, then evict the oldest entry to enforce the bounded cap.
    for (const [key, entry] of authCache.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        authCache.delete(key);
      }
    }
    while (authCache.size >= authCacheMaxEntries) {
      const oldestKey = authCache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      authCache.delete(oldestKey);
    }
    authCache.set(cacheKey, {
      authorized: true,
      relayTier,
      expiresAtMs: nowMs + authCacheTtlMs,
    });
  }

  /**
   * Verify per-node pairing token against Supabase `verify_node_relay_token` RPC.
   * Uses a bounded 60s TTL isolate cache for positive matches only and fails closed on errors.
   */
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
      deps?.fetchImpl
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

  /**
   * Authenticate daemon control routes (`/connect` and `/status`) via multi-tenant
   * Supabase per-node token verification or fallback `RELAY_AUTH_SECRET`.
   */
  async function authenticateRelayAdminRequest(
    request: Request,
    env: RelayWorkerEnv,
    nodeId: string
  ): Promise<RelayAdminAuthResult> {
    const providedSecret = request.headers.get(RELAY_SECRET_HEADER)?.trim() ?? "";
    const supabase = resolveSupabaseConfig(env);

    // Multi-tenant production path when Supabase credentials are present (complete or partial).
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

    // Fallback path for local tests / self-hosted single-secret deployments.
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
    const fetchFn = deps?.fetchImpl ?? fetch;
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

  /**
   * Verify a Supabase user session JWT (`Authorization: Bearer <jwt>`) and confirm
   * the authenticated user owns `nodeId` in the Supabase `nodes` table.
   */
  async function authenticateTakeoverWithSupabaseJwt(
    supabaseOrigin: string,
    serviceRoleKey: string,
    nodeId: string,
    bearerToken: string
  ): Promise<RelayAdminAuthResult> {
    // A live remote stream must lose access as soon as the session or node is revoked.
    const userResult = await fetchSupabaseJsonWithTimeout(`${supabaseOrigin}/auth/v1/user`, {
      Authorization: `Bearer ${bearerToken}`,
      apikey: serviceRoleKey,
      Accept: "application/json",
    });

    if (!userResult.ok) {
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
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: "UNAUTHORIZED", message: "Valid Supabase session token required" } },
          401
        ),
      };
    }

    if (userResult.status < 200 || userResult.status >= 300) {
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

    // Verify active (non-revoked) node ownership against public.nodes.owner_id.
    const nodesResult = await fetchSupabaseJsonWithTimeout(
      `${supabaseOrigin}/rest/v1/nodes?select=id,relay_tier&id=eq.${encodeURIComponent(nodeId)}&owner_id=eq.${encodeURIComponent(userId)}&revoked_at=is.null&status=neq.revoked`,
      serviceHeaders
    );

    if (!nodesResult.ok || nodesResult.status < 200 || nodesResult.status >= 300) {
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
      return {
        ok: false,
        response: jsonSecurityResponse(
          { error: { code: "FORBIDDEN", message: "Authenticated user does not own this node" } },
          403
        ),
      };
    }

    const relayTier = normalizeRelayTier(matched.relay_tier);
    return { ok: true, relayTier };
  }

  /**
   * Authenticate `POST /nodes/:nodeId/takeover` via either:
   * 1. Existing daemon/admin relay secret (`X-HansonHub-Relay-Secret`), OR
   * 2. Verified Supabase user JWT (`Authorization: Bearer <jwt>`) owned by `nodeId`.
   */
  async function authenticateTakeoverRequest(
    request: Request,
    env: RelayWorkerEnv,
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

  /**
   * Enforce Supabase account-level `nodes_paused` kill switch and monthly Free Relay
   * call budget via `reserve_relay_usage` before waking the node Durable Object.
   */
  async function checkRelayUsageAndPause(
    env: RelayWorkerEnv,
    nodeId: string
  ): Promise<RelayUsageCheckResult> {
    const supabase = resolveSupabaseConfig(env);
    if (!supabase.ok) {
      if (supabase.configured) {
        return {
          ok: false,
          response: jsonSecurityResponse(
            { error: { code: supabase.code, message: supabase.message } },
            503
          ),
        };
      }
      // Single-secret / local dev mode without Supabase relies purely on in-memory DO quotas.
      return { ok: true };
    }

    const receipt = crypto.randomUUID();
    const rpcResult = await callSupabaseRpc(
      supabase.origin,
      supabase.serviceRoleKey,
      "reserve_relay_usage",
      { p_node_id: nodeId, p_receipt: receipt },
      supabaseAuthTimeoutMs,
      deps?.fetchImpl
    );

    if (!rpcResult.ok) {
      return {
        ok: false,
        response: jsonSecurityResponse(
          {
            error: {
              code: "RELAY_QUOTA_UNAVAILABLE",
              message:
                rpcResult.reason === "network_error"
                  ? "Relay usage check timed out or failed"
                  : "Unable to verify relay usage quota",
            },
          },
          503
        ),
      };
    }

    const parsed = parseRelayUsagePayload(rpcResult.payload);
    if (!parsed) {
      return {
        ok: false,
        response: jsonSecurityResponse(
          {
            error: {
              code: "RELAY_QUOTA_UNAVAILABLE",
              message: "Invalid response from relay usage quota verifier",
            },
          },
          503
        ),
      };
    }

    if (parsed.nodesPaused) {
      return {
        ok: false,
        response: jsonSecurityResponse(
          {
            error: {
              code: "NODES_PAUSED",
              message:
                "All nodes are paused by the operator. Resume them in the Control Portal.",
            },
          },
          503
        ),
      };
    }

    if (!parsed.allowed) {
      const retryAfterSeconds = computeMonthlyRetryAfterSeconds(now(), parsed.periodResetAt);
      return {
        ok: false,
        response: jsonSecurityResponse(
          {
            error: {
              code: "RELAY_MONTHLY_CAP_EXCEEDED",
              message:
                "Monthly Free Relay call limit reached. Use a local connection or your own tunnel until the monthly reset.",
              upgradeHint: "Use a local connection or your own tunnel",
              used: parsed.used,
              cap: parsed.cap,
            },
          },
          429,
          { "Retry-After": String(retryAfterSeconds) }
        ),
      };
    }

    return { ok: true, relayTier: parsed.tier, receipt };
  }

  // Release only explicit rejections. A timeout after forwarding can mean the action ran.
  async function settleAdmission(
    env: RelayWorkerEnv,
    receipt: string | undefined,
    response: Response,
    releaseReadOnly = false
  ): Promise<Response> {
    if (!receipt || (!releaseReadOnly && ![400, 401, 408, 413, 429, 503].includes(response.status))) return response;
    const config = resolveSupabaseConfig(env);
    if (!config.ok) return response;
    for (let attempt = 0; attempt < 2; attempt++) {
      const released = await callSupabaseRpc(
        config.origin, config.serviceRoleKey, "release_rejected_relay_usage",
        { p_receipt: receipt }, supabaseAuthTimeoutMs, deps?.fetchImpl
      );
      if (released.ok && released.payload === true) return response;
    }
    console.error("Relay quota release failed after a rejected request");
    return response;
  }

  /** Authenticate and forward universal `/mcp` OAuth Bearer requests to the owner's node DO. */
  async function handleUniversalOAuthMcp(
    request: Request,
    env: RelayWorkerEnv,
    method: string,
    origin: string
  ): Promise<Response> {
    const isListen = method === "GET" && env.RELAY_CATALOG_NOTIFICATIONS === "1" && isCatalogListen(request.headers);
    if (!isAllowedMcpMethod(method) || (method === "GET" && !isListen)) {
      return jsonSecurityResponse(
        { error: { code: "METHOD_NOT_ALLOWED", message: "Relay supports MCP POST and DELETE" } },
        405,
        { Allow: "POST, DELETE" }
      );
    }

    const authHeader = request.headers.get("authorization")?.trim() ?? "";
    const bearerMatch = BEARER_HEADER_PATTERN.exec(authHeader);
    const bearerToken = bearerMatch?.[1] ?? "";
    if (bearerToken.length === 0) {
      return jsonSecurityResponse(
        { error: { code: "UNAUTHORIZED", message: "Valid OAuth Bearer token required" } },
        401,
        { "WWW-Authenticate": buildOAuthChallengeHeader(origin) }
      );
    }

    const verified = await oauthTokenVerifier.verify(bearerToken, env, isListen);
    if (!verified.ok) {
      if (verified.status === 401) {
        return jsonSecurityResponse(
          { error: { code: "UNAUTHORIZED", message: "Invalid, expired, or revoked OAuth Bearer token" } },
          401,
          { "WWW-Authenticate": buildOAuthChallengeHeader(origin) }
        );
      }
      return jsonSecurityResponse(
        { error: { code: verified.code, message: verified.message } },
        503
      );
    }

    const usageCheck = await checkRelayUsageAndPause(env, verified.token.nodeId);
    if (!usageCheck.ok) {
      return usageCheck.response;
    }

    // Strip any external spoofed headers before attaching Supabase-verified OAuth identity + tier.
    const stub = env.NODE_RELAY.get(env.NODE_RELAY.idFromName(verified.token.nodeId));
    const forwardHeaders = new Headers(request.headers);
    stripInternalRelayHeaders(forwardHeaders);
    forwardHeaders.set(RELAY_OAUTH_CLIENT_ID_HEADER, verified.token.mcpClientId);
    forwardHeaders.set(RELAY_OAUTH_CLIENT_NAME_HEADER, verified.token.clientName);
    forwardHeaders.set(
      RELAY_INTERNAL_TIER_HEADER,
      usageCheck.relayTier ?? verified.token.relayTier
    );

    const forwardInit: RequestInit = {
      method,
      headers: forwardHeaders,
    };
    if (method === "POST") {
      forwardInit.body = request.body;
    }
    const forwarded = await stub.fetch(new Request("https://node-relay.internal/mcp", forwardInit));
    if (!isListen) return settleAdmission(env, usageCheck.receipt, forwarded);
    // Settle quota before the final authorization check, so its network
    // round trips cannot delay releasing an event after a grant is revoked.
    const settled = await settleAdmission(env, usageCheck.receipt, forwarded, true);
    const mark = settled.headers.get(RELAY_CATALOG_CAPABILITY_HEADER);
    if (mark === "changed") {
      const rechecked = await oauthTokenVerifier.verify(bearerToken, env, true);
      if (!rechecked.ok || rechecked.token.mcpClientId !== verified.token.mcpClientId ||
        rechecked.token.nodeId !== verified.token.nodeId) {
        return jsonSecurityResponse({ error: { code: "UNAUTHORIZED", message: "Catalog session authorization ended" } },
          401, { "WWW-Authenticate": buildOAuthChallengeHeader(origin) });
      }
    }
    const sseHeaders = new Headers(settled.headers);
    sseHeaders.delete(RELAY_CATALOG_CAPABILITY_HEADER);
    return new Response(settled.body, { status: settled.status, headers: sseHeaders });
  }

  return {
    clearAuthCache(): void {
      authCache.clear();
      oauthTokenVerifier.clear();
    },

    async fetch(request: Request, env: RelayWorkerEnv): Promise<Response> {
      const url = new URL(request.url);
      const method = request.method.toUpperCase();

      if (url.pathname === "/") {
        if (method !== "GET" && method !== "HEAD") {
          return jsonSecurityResponse(
            { error: { code: "METHOD_NOT_ALLOWED", message: "GET required for /" } },
            405,
            { Allow: "GET, HEAD" }
          );
        }
        return jsonSecurityResponse(
          {
            ok: true,
            service: "hansonhub-relay",
            product: "HansOnHub",
            category: "Developer Tools",
            homepage: "https://hansonhub.dev",
            docs: "https://hansonhub.dev/docs",
            health: "/health",
          },
          200,
          { "Access-Control-Allow-Origin": "*" }
        );
      }

      if (url.pathname === "/health") {
        if (method !== "GET") {
          return jsonSecurityResponse(
            { error: { code: "METHOD_NOT_ALLOWED", message: "GET required for /health" } },
            405,
            { Allow: "GET" }
          );
        }
        return jsonSecurityResponse({ ok: true, service: "hansonhub-relay" }, 200, {
          "Access-Control-Allow-Origin": "*",
        });
      }

      // RFC 9728 protected resource metadata (supports both canonical and `/mcp`-suffixed discovery).
      if (
        url.pathname === "/.well-known/oauth-protected-resource" ||
        url.pathname === "/.well-known/oauth-protected-resource/mcp"
      ) {
        return handleProtectedResourceMetadata(method, url.origin);
      }

      // RFC 8414 OAuth 2.1 authorization server metadata.
      if (url.pathname === "/.well-known/oauth-authorization-server") {
        return handleAuthorizationServerMetadata(method, url.origin, env.OAUTH_AUTHORIZATION_ENDPOINT);
      }

      // RFC 7591 dynamic client registration and OAuth 2.1 + PKCE token exchange.
      if (url.pathname === "/oauth/register") {
        return handleOAuthRegister(request, env, oauthConfig);
      }
      if (url.pathname === "/oauth/token") {
        return handleOAuthTokenExchange(request, env, oauthConfig);
      }

      // Universal per-user OAuth MCP endpoint routing directly to the token's bound node DO.
      if (url.pathname === "/mcp") {
        return handleUniversalOAuthMcp(request, env, method, url.origin);
      }

      // Authenticated beta.13 operator routes: lazy approval review screenshots and live sign-in challenges.
      const reviewShotMatch = NODE_REVIEW_SHOT_PATTERN.exec(url.pathname);
      const challengesListMatch = NODE_CHALLENGES_LIST_PATTERN.exec(url.pathname);
      const challengeActionMatch = NODE_CHALLENGE_ACTION_PATTERN.exec(url.pathname);
      const operatorRouteNodeId =
        reviewShotMatch?.[1] ?? challengesListMatch?.[1] ?? challengeActionMatch?.[1] ?? null;

      if (operatorRouteNodeId !== null) {
        if (!isValidNodeId(operatorRouteNodeId)) {
          return withTakeoverCors(
            request,
            jsonSecurityResponse(
              { error: { code: "VALIDATION_ERROR", message: "Invalid nodeId format" } },
              400
            )
          );
        }
        if (method === "OPTIONS") {
          return withTakeoverCors(
            request,
            new Response(null, {
              status: 204,
              headers: {
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
              },
            })
          );
        }

        const expectedMethod = challengeActionMatch ? "POST" : "GET";
        if (method !== expectedMethod) {
          return withTakeoverCors(
            request,
            jsonSecurityResponse(
              { error: { code: "METHOD_NOT_ALLOWED", message: `${expectedMethod} required` } },
              405,
              { Allow: `${expectedMethod}, OPTIONS` }
            )
          );
        }

        const authResult = await authenticateTakeoverRequest(request, env, operatorRouteNodeId);
        if (!authResult.ok) {
          return withTakeoverCors(request, authResult.response);
        }

        let forwardedBody: Record<string, unknown>;
        if (reviewShotMatch) {
          const approvalId = decodeURIComponent(reviewShotMatch[2] ?? "").trim();
          forwardedBody = {
            profileId: "approval",
            action: "review_screenshot",
            payload: { approvalId },
          };
        } else if (challengesListMatch) {
          forwardedBody = {
            profileId: "challenge",
            action: "challenges_list",
            payload: {},
          };
        } else {
          const challengeId = decodeURIComponent(challengeActionMatch![2] ?? "").trim();
          const verb = challengeActionMatch![3] === "cancel" ? "challenge_cancel" : "challenge_respond";
          let parsedBody: Record<string, unknown> = {};
          try {
            const rawText = await request.text();
            if (rawText.length > 16 * 1024) {
              return withTakeoverCors(
                request,
                jsonSecurityResponse(
                  { error: { code: "PAYLOAD_TOO_LARGE", message: "Challenge payload too large" } },
                  413
                )
              );
            }
            if (rawText.trim().length > 0) {
              const parsed = JSON.parse(rawText) as unknown;
              if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
                parsedBody = parsed as Record<string, unknown>;
              }
            }
          } catch {
            return withTakeoverCors(
              request,
              jsonSecurityResponse(
                { error: { code: "BAD_REQUEST", message: "Invalid JSON payload" } },
                400
              )
            );
          }
          forwardedBody = {
            profileId: "challenge",
            action: verb,
            payload: { ...parsedBody, challengeId },
          };
        }

        const stub = env.NODE_RELAY.get(env.NODE_RELAY.idFromName(operatorRouteNodeId));
        const forwardHeaders = new Headers();
        forwardHeaders.set("Content-Type", "application/json");
        forwardHeaders.set(RELAY_INTERNAL_TIER_HEADER, authResult.relayTier);
        const doResponse = await stub.fetch(
          new Request("https://node-relay.internal/takeover", {
            method: "POST",
            headers: forwardHeaders,
            body: JSON.stringify(forwardedBody),
          })
        );
        return withTakeoverCors(request, doResponse);
      }

      const vaultSetupNode = NODE_VAULT_SETUP_PATTERN.exec(url.pathname)?.[1];
      if (vaultSetupNode) {
        const respond = (response: Response) => withTakeoverCors(request, response);
        const invalid = () => respond(jsonSecurityResponse({ error: { code: "VALIDATION_ERROR", message: "Invalid sealed setup request" } }, 400));
        if (!isValidNodeId(vaultSetupNode)) return invalid();
        if (method === "OPTIONS") return respond(new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } }));
        if (method !== "POST") return respond(jsonSecurityResponse({ error: { code: "METHOD_NOT_ALLOWED", message: "POST required" } }, 405));
        const config = resolveSupabaseConfig(env);
        const token = BEARER_HEADER_PATTERN.exec(request.headers.get("authorization") ?? "")?.[1];
        if (!config.ok || !token || request.headers.has(RELAY_SECRET_HEADER)) {
          return respond(jsonSecurityResponse({ error: { code: "FORBIDDEN", message: "Operator session required" } }, 403));
        }
        const auth = await authenticateTakeoverWithSupabaseJwt(config.origin, config.serviceRoleKey, vaultSetupNode, token);
        if (!auth.ok) return respond(auth.response);
        let sealed: unknown;
        try {
          const raw = await readBoundedBodyBytes(request, 25000, 3000);
          const body = JSON.parse(new TextDecoder().decode(raw)) as Record<string, unknown>;
          if (Object.keys(body).length !== 1) return invalid();
          sealed = body.sealed;
        } catch { return invalid(); }
        if (typeof sealed !== "string" || sealed.length > 24000 ||
            !/^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){4}$/.test(sealed)) return invalid();
        const stub = env.NODE_RELAY.get(env.NODE_RELAY.idFromName(vaultSetupNode));
        return respond(await stub.fetch(new Request("https://node-relay.internal/takeover", {
          method: "POST",
          headers: { "content-type": "application/json", [RELAY_INTERNAL_TIER_HEADER]: auth.relayTier, "x-hansonhub-internal-vault-setup": "1" },
          body: JSON.stringify({ profileId: "vault-setup", action: "vault_setup", payload: { sealed } }),
        })));
      }

      const match = NODE_ROUTE_PATTERN.exec(url.pathname);
      if (!match) {
        return jsonSecurityResponse({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404);
      }

      const nodeId = match[1] ?? "";
      const action = match[2] ?? "";

      if (!isValidNodeId(nodeId)) {
        return jsonSecurityResponse(
          { error: { code: "VALIDATION_ERROR", message: "Invalid nodeId format" } },
          400
        );
      }

      if (action === "takeover") {
        if (method === "OPTIONS") {
          return withTakeoverCors(
            request,
            new Response(null, {
              status: 204,
              headers: {
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
              },
            })
          );
        }

        if (method !== "POST") {
          return withTakeoverCors(
            request,
            jsonSecurityResponse(
              { error: { code: "METHOD_NOT_ALLOWED", message: "POST required for /nodes/:nodeId/takeover" } },
              405,
              { Allow: "POST, OPTIONS" }
            )
          );
        }

        const authResult = await authenticateTakeoverRequest(request, env, nodeId);
        if (!authResult.ok) {
          return withTakeoverCors(request, authResult.response);
        }

        const stub = env.NODE_RELAY.get(env.NODE_RELAY.idFromName(nodeId));
        const forwardHeaders = new Headers(request.headers);
        stripInternalRelayHeaders(forwardHeaders);
        forwardHeaders.delete("authorization");
        forwardHeaders.delete("x-hansonhub-internal-vault-setup");
        forwardHeaders.set(RELAY_INTERNAL_TIER_HEADER, authResult.relayTier);
        const doResponse = await stub.fetch(
          new Request("https://node-relay.internal/takeover", {
            method: "POST",
            headers: forwardHeaders,
            body: request.body,
          })
        );
        return withTakeoverCors(request, doResponse);
      }

      if (action === "connect" || action === "status") {
        if (method !== "GET") {
          return jsonSecurityResponse(
            { error: { code: "METHOD_NOT_ALLOWED", message: `GET required for /nodes/:nodeId/${action}` } },
            405,
            { Allow: "GET" }
          );
        }

        const authResult = await authenticateRelayAdminRequest(request, env, nodeId);
        if (!authResult.ok) {
          return authResult.response;
        }

        const stub = env.NODE_RELAY.get(env.NODE_RELAY.idFromName(nodeId));
        const forwardHeaders = new Headers(request.headers);
        stripInternalRelayHeaders(forwardHeaders);
        if (action === "connect") {
          forwardHeaders.set(RELAY_INTERNAL_TIER_HEADER, authResult.relayTier);
          if (request.headers.get(RELAY_CATALOG_CAPABILITY_HEADER) === "1") {
            forwardHeaders.set(RELAY_CATALOG_CAPABILITY_HEADER, "1");
          }
        }
        const forwardUrl = `https://node-relay.internal/${action}`;
        return stub.fetch(new Request(forwardUrl, { method: "GET", headers: forwardHeaders }));
      }

      if (action === "mcp") {
        if (!isAllowedMcpMethod(method) || method === "GET") {
          return jsonSecurityResponse(
            { error: { code: "METHOD_NOT_ALLOWED", message: "Relay supports MCP POST and DELETE" } },
            405,
            { Allow: "POST, DELETE" }
          );
        }

        // Require a syntactically present Bearer header at the edge before acquiring a DO slot
        // or buffering request bodies, while keeping token validation strictly on the local daemon.
        const authHeader = request.headers.get("authorization")?.trim() ?? "";
        if (!BEARER_HEADER_PATTERN.test(authHeader)) {
          return jsonSecurityResponse(
            { error: { code: "UNAUTHORIZED", message: "Missing or invalid Bearer token" } },
            401
          );
        }

        // Enforce account-level pause kill switch and monthly relay budget before waking DO.
        const usageCheck = await checkRelayUsageAndPause(env, nodeId);
        if (!usageCheck.ok) {
          return usageCheck.response;
        }

        // Strip any untrusted internal/OAuth headers before forwarding client Bearer tokens to the daemon.
        const stub = env.NODE_RELAY.get(env.NODE_RELAY.idFromName(nodeId));
        const forwardHeaders = new Headers(request.headers);
        stripInternalRelayHeaders(forwardHeaders);
        if (usageCheck.relayTier) {
          forwardHeaders.set(RELAY_INTERNAL_TIER_HEADER, usageCheck.relayTier);
        }
        const forwardUrl = "https://node-relay.internal/mcp";
        const forwardInit: RequestInit = {
          method,
          headers: forwardHeaders,
        };
        if (method === "POST") {
          forwardInit.body = request.body;
        }
        return settleAdmission(env, usageCheck.receipt,
          await stub.fetch(new Request(forwardUrl, forwardInit)));
      }

      return jsonSecurityResponse({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404);
    },
  };
}

/**
 * Default Cloudflare Worker entrypoint for the zero-retention HansOnHub relay.
 * Serves OAuth 2.1 discovery/registration/token endpoints, universal `/mcp` OAuth routing,
 * and per-node daemon tunnel control routes without persisting tokens or payloads.
 */
const relayWorker = createRelayWorker();

export default relayWorker;
