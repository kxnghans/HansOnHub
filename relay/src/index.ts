import { relayLane } from "./protocol";
import { VaultSetupEnvelopeSchema, VaultPluginDecisionSchema } from "@hansonhub/contracts/vault-setup";
import {
  MIN_COMPATIBLE_PROTOCOL_VERSION,
  PROTOCOL_CAPABILITIES,
  PROTOCOL_VERSION,
  PROTOCOL_VERSION_HEADER,
  negotiateProtocolVersion,
} from "@hansonhub/contracts/protocol-version";
import { Hono } from "hono";
import {
  NodeRelayDO,
  RELAY_PROTOCOL_CAPABILITIES_HEADER,
  type RelayEnv,
  type RelayWorkerEnv,
} from "./node-relay-do";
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
  RELAY_CATALOG_CAPABILITY_HEADER,
  RELAY_INTERNAL_TIER_HEADER,
  RELAY_MIN_SECRET_LENGTH,
  RELAY_OAUTH_CLIENT_ID_HEADER,
  RELAY_OAUTH_CLIENT_NAME_HEADER,
  RELAY_SECRET_HEADER,
  RelayPayloadTooLargeError,
  RelayRequestTimeoutError,
  applySecurityHeaders,
  constantTimeEqual,
  isAllowedMcpMethod,
  isCatalogListen,
  isValidNodeId,
  jsonSecurityResponse,
  normalizeRelayTier,
  readBoundedBodyBytes,
  sha256Hex,
  type RelayTier,
} from "./protocol";

export { NodeRelayDO };
export type { RelayEnv, RelayFetchFn, RelayWorkerEnv };

const TAKEOVER_CORS_ALLOWED_ORIGINS = new Set([
  "https://hansonhub.dev",
  "https://app.hansonhub.dev",
  "https://beta.hansonhub.dev",
  "https://qa.hansonhub.dev",
]);
const BETA_RELAY_HOSTS = new Set(["beta-relay.hansonhub.dev", "qa-relay.hansonhub.dev"]);
const BETA_WORKER_PREVIEW_HOST_RE =
  /^[a-z0-9][a-z0-9-]{0,62}-hansonhub-cloud-beta\.hansoncreation\.workers\.dev$/i;
const BETA_TAILSCALE_DEV_HOST_RE = /^[a-z0-9][a-z0-9.-]{0,126}\.ts\.net$/i;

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
    if (
      parsed.protocol === "https:" &&
      (BETA_WORKER_PREVIEW_HOST_RE.test(parsed.hostname) ||
        BETA_TAILSCALE_DEV_HOST_RE.test(parsed.hostname))
    ) {
      const reqHost = new URL(request.url).hostname.toLowerCase();
      if (BETA_RELAY_HOSTS.has(reqHost)) {
        return parsed.origin;
      }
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
const TAKEOVER_JWT_CACHE_TTL_MS = 15_000;
const TAKEOVER_JWT_CACHE_MAX_ENTRIES = 500;
const DEFAULT_SUPABASE_AUTH_TIMEOUT_MS = 4_000;

interface CachedNodeAuth {
  readonly authorized: true;
  readonly relayTier: RelayTier;
  readonly expiresAtMs: number;
}

interface CachedTakeoverJwtAuth {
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

/** Parse comma-separated peer capabilities from connect requests without failing legacy daemons. */
function parsePeerCapabilities(request: Request): string[] {
  const caps = new Set<string>(["relay_framing"]);
  const raw = request.headers.get(RELAY_PROTOCOL_CAPABILITIES_HEADER);
  if (raw) {
    for (const part of raw.split(",")) {
      const trimmed = part.trim();
      if (trimmed.length > 0 && trimmed.length <= 64) {
        caps.add(trimmed);
      }
    }
  }
  if (request.headers.get(RELAY_CATALOG_CAPABILITY_HEADER) === "1") {
    caps.add("catalog_listen");
  }
  return [...caps];
}

/** Parse `x-hansonhub-protocol-version`, defaulting missing values to `MIN_COMPATIBLE_PROTOCOL_VERSION`. */
function parsePeerProtocolVersion(request: Request): number {
  const raw = request.headers.get(PROTOCOL_VERSION_HEADER)?.trim() ?? "";
  if (raw.length === 0) {
    return MIN_COMPATIBLE_PROTOCOL_VERSION;
  }
  if (!/^\d+$/.test(raw)) {
    return 0;
  }
  return Number(raw);
}

/** Attach negotiated protocol headers to non-101 connect responses (Workers 101 sets them in DO). */
function withProtocolHeaders(
  response: Response,
  protocolVersion: number,
  sharedCapabilities: readonly string[]
): Response {
  if (response.status === 101) {
    return response;
  }
  const headers = new Headers(response.headers);
  headers.set(PROTOCOL_VERSION_HEADER, String(protocolVersion));
  if (sharedCapabilities.length > 0) {
    headers.set(RELAY_PROTOCOL_CAPABILITIES_HEADER, sharedCapabilities.join(","));
  }
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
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
 * Create a Hono-based Cloudflare Worker handler with isolate-scoped bounded auth caches.
 * Uses explicit versioned `@hansonhub/contracts/relay-protocol` wire contracts and native
 * `NodeRelayDO` WebSocket Hibernation management (no Hono RPC inference).
 */
export function createRelayWorker(deps?: RelayWorkerDeps): {
  fetch(request: Request, env: RelayEnv): Promise<Response>;
  clearAuthCache(): void;
  app: Hono<{ Bindings: RelayEnv }>;
} {
  const authCache = new Map<string, CachedNodeAuth>();
  const takeoverJwtCache = new Map<string, CachedTakeoverJwtAuth>();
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
   * Uses a bounded 60s TTL isolate cache for positive matches only, immediately evicts
   * on auth failure, and fails closed on errors.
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

  /**
   * Authenticate daemon control routes (`/connect` and `/status`) via multi-tenant
   * Supabase per-node token verification or fallback `RELAY_AUTH_SECRET`.
   */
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

  function getCachedTakeoverJwt(cacheKey: string, nowMs: number): CachedTakeoverJwtAuth | null {
    const entry = takeoverJwtCache.get(cacheKey);
    if (!entry) {
      return null;
    }
    if (entry.expiresAtMs <= nowMs) {
      takeoverJwtCache.delete(cacheKey);
      return null;
    }
    return entry;
  }

  function setCachedTakeoverJwt(cacheKey: string, relayTier: RelayTier, nowMs: number): void {
    for (const [key, entry] of takeoverJwtCache.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        takeoverJwtCache.delete(key);
      }
    }
    while (takeoverJwtCache.size >= TAKEOVER_JWT_CACHE_MAX_ENTRIES) {
      const oldestKey = takeoverJwtCache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      takeoverJwtCache.delete(oldestKey);
    }
    takeoverJwtCache.set(cacheKey, {
      relayTier,
      expiresAtMs: nowMs + TAKEOVER_JWT_CACHE_TTL_MS,
    });
  }

  /**
   * Verify a Supabase user session JWT (`Authorization: Bearer <jwt>`) and confirm
   * the authenticated user owns `nodeId` in the Supabase `nodes` table.
   * Invalidates `cacheKey` (when provided) on any failed or non-200 verification.
   */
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
      headers: Record<string, string>,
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

  /**
   * Enforce Supabase account-level `nodes_paused` kill switch and monthly Free Relay
   * call budget via `reserve_relay_usage` before waking the node Durable Object.
   */
  async function checkRelayUsageAndPause(
    env: RelayEnv,
    nodeId: string,
    signal: AbortSignal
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
      return { ok: true };
    }

    // Retry only admission, before reading or forwarding any MCP body. The
    // receipt binds both attempts to a single charge even if the reply was lost.
    const receipt = crypto.randomUUID();
    const reserve = () => callSupabaseRpc(
      supabase.origin, supabase.serviceRoleKey, "reserve_relay_usage",
      { p_node_id: nodeId, p_receipt: receipt }, supabaseAuthTimeoutMs, deps?.fetchImpl
    );
    let result = await reserve();
    const transient = (status: number) => [0, 408, 500, 502, 503, 504].includes(status);
    const retried = !result.ok && transient(result.status);
    if (retried && !signal.aborted) {
      await new Promise(resolve => setTimeout(resolve, 100 + Math.random() * 150));
      if (!signal.aborted) result = await reserve();
    }

    const parsed = result.ok ? parseRelayUsagePayload(result.payload) : null;
    if (!parsed || signal.aborted) {
      const retryable = !result.ok && transient(result.status) && !signal.aborted;
      const response = jsonSecurityResponse({
        error: {
          code: "RELAY_QUOTA_UNAVAILABLE",
          message: retryable
            ? "Relay usage check unavailable. This request was not forwarded. Wait 3 seconds and retry only this request once."
            : "Relay could not verify usage. This request was not forwarded. Check the Relay connection before continuing.",
          dispatched: false,
          retryable,
          ...(retryable ? { retryAfterSeconds: 3 } : {}),
        },
      }, 503, retryable ? { "Retry-After": "3" } : {});
      // A timeout or malformed response can hide a committed charge.
      return { ok: false, response: result.ok || retried
        ? await settleAdmission(env, receipt, response)
        : response };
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
    env: RelayEnv,
    receipt: string | undefined,
    response: Response,
    releaseReadOnly = false
  ): Promise<Response> {
    if (!receipt || (!releaseReadOnly && ![400, 401, 408, 413, 429, 503].includes(response.status))) {
      return response;
    }
    const config = resolveSupabaseConfig(env);
    if (!config.ok) return response;
    for (let attempt = 0; attempt < 2; attempt++) {
      const released = await callSupabaseRpc(
        config.origin,
        config.serviceRoleKey,
        "release_rejected_relay_usage",
        { p_receipt: receipt },
        supabaseAuthTimeoutMs,
        deps?.fetchImpl
      );
      if (released.ok && released.payload === true) return response;
    }
    console.error("Relay quota release failed after a rejected request");
    return response;
  }

  /** Authenticate and forward universal `/mcp` OAuth Bearer requests to the owner's node DO. */
  async function handleUniversalOAuthMcp(
    request: Request,
    env: RelayEnv,
    method: string,
    origin: string
  ): Promise<Response> {
    const isListen =
      method === "GET" &&
      env.RELAY_CATALOG_NOTIFICATIONS !== "0" &&
      isCatalogListen(request.headers);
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

    const usageCheck = await checkRelayUsageAndPause(env, verified.token.nodeId, request.signal);
    if (!usageCheck.ok) {
      return usageCheck.response;
    }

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
      if (
        !rechecked.ok ||
        rechecked.token.mcpClientId !== verified.token.mcpClientId ||
        rechecked.token.nodeId !== verified.token.nodeId
      ) {
        return jsonSecurityResponse(
          { error: { code: "UNAUTHORIZED", message: "Catalog session authorization ended" } },
          401,
          { "WWW-Authenticate": buildOAuthChallengeHeader(origin) }
        );
      }
    }
    const sseHeaders = new Headers(settled.headers);
    sseHeaders.delete(RELAY_CATALOG_CAPABILITY_HEADER);
    return new Response(settled.body, { status: settled.status, headers: sseHeaders });
  }

  /** Shared handler for operator approval review screenshot and live challenge routes. */
  async function handleOperatorRoute(
    request: Request,
    env: RelayEnv,
    nodeId: string,
    kind: "review_screenshot" | "challenges_list" | "challenge_respond" | "challenge_cancel",
    resourceId?: string
  ): Promise<Response> {
    if (!isValidNodeId(nodeId)) {
      return withTakeoverCors(
        request,
        jsonSecurityResponse(
          { error: { code: "VALIDATION_ERROR", message: "Invalid nodeId format" } },
          400
        )
      );
    }
    const method = request.method.toUpperCase();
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

    const expectedMethod =
      kind === "challenge_respond" || kind === "challenge_cancel" ? "POST" : "GET";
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

    const providedSecret = request.headers.get(RELAY_SECRET_HEADER)?.trim() ?? "";
    const authHeader = request.headers.get("authorization")?.trim() ?? "";
    const bearerToken = BEARER_HEADER_PATTERN.exec(authHeader)?.[1]?.trim() ?? "";
    const supabase = resolveSupabaseConfig(env);

    let authResult: RelayAdminAuthResult;
    let usedJwtCache = false;
    let jwtCacheKey: string | null = null;

    // Allow read-only `challenges_list` polling to reuse the short-TTL operator JWT cache
    // so multi-node 4s Portal polls avoid redundant Supabase round-trips; mutating verbs
    // (`challenge_respond`, `challenge_cancel`) and `review_screenshot` stay strictly live-verified.
    if (kind === "challenges_list" && providedSecret.length === 0 && bearerToken.length > 0 && supabase.ok) {
      jwtCacheKey = `${nodeId}:${await sha256Hex(bearerToken)}`;
      const cached = getCachedTakeoverJwt(jwtCacheKey, now());
      if (cached) {
        authResult = { ok: true, relayTier: cached.relayTier };
        usedJwtCache = true;
      } else {
        authResult = await authenticateTakeoverWithSupabaseJwt(
          supabase.origin,
          supabase.serviceRoleKey,
          nodeId,
          bearerToken,
          jwtCacheKey
        );
        if (authResult.ok) {
          setCachedTakeoverJwt(jwtCacheKey, authResult.relayTier, now());
          usedJwtCache = true;
        }
      }
    } else {
      authResult = await authenticateTakeoverRequest(request, env, nodeId);
    }
    if (!authResult.ok) {
      return withTakeoverCors(request, authResult.response);
    }

    let forwardedBody: Record<string, unknown>;
    if (kind === "review_screenshot") {
      forwardedBody = {
        profileId: "approval",
        action: "review_screenshot",
        payload: { approvalId: (resourceId ?? "").trim() },
      };
    } else if (kind === "challenges_list") {
      forwardedBody = {
        profileId: "challenge",
        action: "challenges_list",
        payload: {},
      };
    } else {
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
        action: kind,
        payload: { ...parsedBody, challengeId: (resourceId ?? "").trim() },
      };
    }

    const stub = env.NODE_RELAY.get(env.NODE_RELAY.idFromName(nodeId));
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
    if (usedJwtCache && jwtCacheKey && (doResponse.status === 401 || doResponse.status === 403)) {
      takeoverJwtCache.delete(jwtCacheKey);
    }
    return withTakeoverCors(request, doResponse);
  }

  const app = new Hono<{ Bindings: RelayEnv }>();

  // Enforce baseline security headers on every non-101 edge response without disturbing bodies.
  app.use("*", async (c, next) => {
    await next();
    if (c.res.status !== 101) {
      try {
        applySecurityHeaders(c.res.headers);
      } catch {
        // Ignore immutable response header objects returned by external adapters.
      }
    }
  });

  app.all("/", (c) => {
    const method = c.req.method.toUpperCase();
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
  });

  app.all("/health", (c) => {
    const method = c.req.method.toUpperCase();
    if (method !== "GET") {
      return jsonSecurityResponse(
        { error: { code: "METHOD_NOT_ALLOWED", message: "GET required for /health" } },
        405,
        { Allow: "GET" }
      );
    }
    return jsonSecurityResponse({
      ok: true, service: "hansonhub-relay", lane: relayLane(c.req.url).lane,
      protocolVersion: PROTOCOL_VERSION, capabilities: PROTOCOL_CAPABILITIES,
    }, 200, {
      "Access-Control-Allow-Origin": "*",
    });
  });

  // RFC 9728 protected resource metadata (supports canonical and `/mcp`-suffixed discovery).
  app.all("/.well-known/oauth-protected-resource", (c) => {
    const origin = new URL(c.req.url).origin;
    return handleProtectedResourceMetadata(c.req.method.toUpperCase(), origin);
  });
  app.all("/.well-known/oauth-protected-resource/mcp", (c) => {
    const origin = new URL(c.req.url).origin;
    return handleProtectedResourceMetadata(c.req.method.toUpperCase(), origin);
  });

  // RFC 8414 OAuth 2.1 authorization server metadata.
  app.all("/.well-known/oauth-authorization-server", (c) => {
    const origin = new URL(c.req.url).origin;
    return handleAuthorizationServerMetadata(
      c.req.method.toUpperCase(),
      origin,
      c.env.OAUTH_AUTHORIZATION_ENDPOINT
    );
  });

  // RFC 7591 dynamic client registration and OAuth 2.1 + PKCE token exchange.
  app.all("/oauth/register", (c) => handleOAuthRegister(c.req.raw, c.env, oauthConfig));
  app.all("/oauth/token", (c) => handleOAuthTokenExchange(c.req.raw, c.env, oauthConfig));

  // Universal per-user OAuth MCP endpoint routing directly to the token's bound node DO.
  app.all("/mcp", (c) => {
    const origin = new URL(c.req.url).origin;
    return handleUniversalOAuthMcp(c.req.raw, c.env, c.req.method.toUpperCase(), origin);
  });

  // Authenticated operator routes: lazy approval review screenshots and live sign-in challenges.
  app.all("/nodes/:nodeId/approvals/:approvalId/review-screenshot", (c) => {
    const nodeId = c.req.param("nodeId");
    let approvalId = "";
    try {
      approvalId = decodeURIComponent(c.req.param("approvalId"));
    } catch {
      approvalId = c.req.param("approvalId");
    }
    return handleOperatorRoute(c.req.raw, c.env, nodeId, "review_screenshot", approvalId);
  });

  app.all("/nodes/:nodeId/challenges", (c) => {
    return handleOperatorRoute(c.req.raw, c.env, c.req.param("nodeId"), "challenges_list");
  });

  app.all("/nodes/:nodeId/challenges/:challengeId/:verb", (c) => {
    const verb = c.req.param("verb");
    if (verb !== "respond" && verb !== "cancel") {
      return jsonSecurityResponse({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404);
    }
    let challengeId = "";
    try {
      challengeId = decodeURIComponent(c.req.param("challengeId"));
    } catch {
      challengeId = c.req.param("challengeId");
    }
    return handleOperatorRoute(
      c.req.raw,
      c.env,
      c.req.param("nodeId"),
      verb === "cancel" ? "challenge_cancel" : "challenge_respond",
      challengeId
    );
  });

  // Dedicated sealed vault setup route (operator Supabase JWT required, relay secret rejected).
  for (const route of ["vault-setup", "vault-plugin-decision"] as const) {
    app.all(`/nodes/:nodeId/${route}`, async (c) => {
      const request = c.req.raw;
      const nodeId = c.req.param("nodeId");
      const method = request.method.toUpperCase();
      const respond = (response: Response) => withTakeoverCors(request, response);
      const invalid = () =>
        respond(
          jsonSecurityResponse(
            { error: { code: "VALIDATION_ERROR", message: "Invalid vault request" } },
            400
          )
        );
      if (!isValidNodeId(nodeId)) return invalid();
      if (method === "OPTIONS") {
        return respond(new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } }));
      }
      if (method !== "POST") {
        return respond(
          jsonSecurityResponse({ error: { code: "METHOD_NOT_ALLOWED", message: "POST required" } }, 405)
        );
      }
      const config = resolveSupabaseConfig(c.env);
      const token = BEARER_HEADER_PATTERN.exec(request.headers.get("authorization") ?? "")?.[1];
      if (!config.ok || !token || request.headers.has(RELAY_SECRET_HEADER)) {
        return respond(
          jsonSecurityResponse({ error: { code: "FORBIDDEN", message: "Operator session required" } }, 403)
        );
      }
      const auth = await authenticateTakeoverWithSupabaseJwt(
        config.origin,
        config.serviceRoleKey,
        nodeId,
        token
      );
      if (!auth.ok) return respond(auth.response);
      let payload;
      try {
        const raw = await readBoundedBodyBytes(request, route === "vault-setup" ? 25000 : 256, 3000);
        const schema = route === "vault-setup" ? VaultSetupEnvelopeSchema : VaultPluginDecisionSchema;
        payload = schema.parse(JSON.parse(new TextDecoder().decode(raw)));
      } catch {
        return invalid();
      }
      const stub = c.env.NODE_RELAY.get(c.env.NODE_RELAY.idFromName(nodeId));
      return respond(
        await stub.fetch(
          new Request("https://node-relay.internal/takeover", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              [RELAY_INTERNAL_TIER_HEADER]: auth.relayTier,
              "x-hansonhub-internal-vault-setup": "1",
            },
            body: JSON.stringify({
              profileId: "vault-setup",
              action: route === "vault-setup" ? "vault_setup" : "vault_plugin_decision",
              payload,
            }),
          })
        )
      );
    });
  }

  app.all("/nodes/:nodeId/takeover", async (c) => {
    const request = c.req.raw;
    const nodeId = c.req.param("nodeId");
    const method = request.method.toUpperCase();
    if (!isValidNodeId(nodeId)) {
      return jsonSecurityResponse(
        { error: { code: "VALIDATION_ERROR", message: "Invalid nodeId format" } },
        400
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

    const TAKEOVER_MAX_BODY_BYTES = 64 * 1024;
    const providedSecret = request.headers.get(RELAY_SECRET_HEADER)?.trim() ?? "";
    const authHeader = request.headers.get("authorization")?.trim() ?? "";
    const bearerToken = BEARER_HEADER_PATTERN.exec(authHeader)?.[1]?.trim() ?? "";

    // Reject unauthenticated requests immediately without touching or buffering the body.
    if (providedSecret.length === 0 && bearerToken.length === 0) {
      const authResult = await authenticateRelayAdminRequest(request, c.env, nodeId);
      return withTakeoverCors(
        request,
        authResult.ok
          ? jsonSecurityResponse(
              { error: { code: "UNAUTHORIZED", message: "Valid relay authentication secret required" } },
              401
            )
          : authResult.response
      );
    }

    // Fast-fail oversized Content-Length before reading any request bytes.
    const rawContentLength = request.headers.get("content-length");
    if (rawContentLength !== null) {
      const parsedLength = Number(rawContentLength);
      if (Number.isFinite(parsedLength) && parsedLength > TAKEOVER_MAX_BODY_BYTES) {
        return withTakeoverCors(
          request,
          jsonSecurityResponse(
            { error: { code: "PAYLOAD_TOO_LARGE", message: "Takeover request body exceeds 64 KiB limit" } },
            413
          )
        );
      }
    }

    const readTakeoverBody = async (): Promise<
      { ok: true; bytes: Uint8Array<ArrayBuffer>; cacheable: boolean } | { ok: false; response: Response }
    > => {
      try {
        const bytes = await readBoundedBodyBytes(request, TAKEOVER_MAX_BODY_BYTES, 3000);
        let cacheable = false;
        if (bytes.byteLength > 0) {
          try {
            const parsed = JSON.parse(new TextDecoder().decode(bytes)) as {
              action?: unknown; renewStream?: unknown; payload?: { renewStream?: unknown };
            };
            // Issuing a new WS credential always requires a live ownership check.
            // The DO accepts both nested and legacy flat request payloads.
            cacheable = parsed.action === "input" || parsed.action === "set_bandwidth" ||
              (parsed.action === "frame" && parsed.payload?.renewStream !== true && parsed.renewStream !== true);
          } catch {
            // Only known streaming reads and inputs can use cached authentication.
          }
        }
        return { ok: true, bytes, cacheable };
      } catch (err) {
        if (err instanceof RelayPayloadTooLargeError) {
          return {
            ok: false,
            response: jsonSecurityResponse(
              { error: { code: "PAYLOAD_TOO_LARGE", message: "Takeover request body exceeds 64 KiB limit" } },
              413
            ),
          };
        }
        if (err instanceof RelayRequestTimeoutError) {
          return {
            ok: false,
            response: jsonSecurityResponse(
              { error: { code: "REQUEST_TIMEOUT", message: err.message } },
              408
            ),
          };
        }
        return {
          ok: false,
          response: jsonSecurityResponse(
            { error: { code: "BAD_REQUEST", message: "Unable to read takeover request body" } },
            400
          ),
        };
      }
    };

    const supabase = resolveSupabaseConfig(c.env);
    let authResult: RelayAdminAuthResult;
    let bodyBytes: Uint8Array<ArrayBuffer>;
    let usedJwtCache = false;
    let jwtCacheKey: string | null = null;

    if (providedSecret.length > 0 || !supabase.ok) {
      // Admin secret path or misconfigured Supabase: authenticate BEFORE reading the body.
      authResult = await authenticateTakeoverRequest(request, c.env, nodeId);
      if (!authResult.ok) {
        return withTakeoverCors(request, authResult.response);
      }
      const bodyResult = await readTakeoverBody();
      if (!bodyResult.ok) {
        return withTakeoverCors(request, bodyResult.response);
      }
      bodyBytes = bodyResult.bytes;
    } else {
      // Supabase JWT path: check positive 15s cache before buffering; high-frequency streaming
      // actions (`frame`, `input`, `set_bandwidth`) may reuse the short-TTL cache, while
      // session/privilege lifecycle actions (`start`, `stop`, `resume`, `autofill`, `set_mode`,
      // `take_control`, `release_control`) always perform live Supabase verification.
      const tokenHash = await sha256Hex(bearerToken);
      jwtCacheKey = `${nodeId}:${tokenHash}`;
      const cached = getCachedTakeoverJwt(jwtCacheKey, now());

      if (cached) {
        const bodyResult = await readTakeoverBody();
        if (!bodyResult.ok) {
          return withTakeoverCors(request, bodyResult.response);
        }
        bodyBytes = bodyResult.bytes;
        if (bodyResult.cacheable) {
          authResult = { ok: true, relayTier: cached.relayTier };
          usedJwtCache = true;
        } else {
          // Lifecycle/privilege action: perform live verification before forwarding to the Durable Object.
          authResult = await authenticateTakeoverWithSupabaseJwt(
            supabase.origin,
            supabase.serviceRoleKey,
            nodeId,
            bearerToken,
            jwtCacheKey
          );
          if (!authResult.ok) {
            return withTakeoverCors(request, authResult.response);
          }
        }
      } else {
        // Cache miss: verify live against Supabase BEFORE reading the body.
        authResult = await authenticateTakeoverWithSupabaseJwt(
          supabase.origin,
          supabase.serviceRoleKey,
          nodeId,
          bearerToken,
          jwtCacheKey
        );
        if (!authResult.ok) {
          return withTakeoverCors(request, authResult.response);
        }
        const bodyResult = await readTakeoverBody();
        if (!bodyResult.ok) {
          return withTakeoverCors(request, bodyResult.response);
        }
        bodyBytes = bodyResult.bytes;
        if (bodyResult.cacheable) {
          setCachedTakeoverJwt(jwtCacheKey, authResult.relayTier, now());
          usedJwtCache = true;
        }
      }
    }

    const stub = c.env.NODE_RELAY.get(c.env.NODE_RELAY.idFromName(nodeId));
    const forwardHeaders = new Headers(request.headers);
    stripInternalRelayHeaders(forwardHeaders);
    forwardHeaders.delete("authorization");
    forwardHeaders.delete("x-hansonhub-internal-vault-setup");
    forwardHeaders.set(RELAY_INTERNAL_TIER_HEADER, authResult.relayTier);
    forwardHeaders.set("x-hansonhub-node-id", nodeId);
    const doResponse = await stub.fetch(
      new Request("https://node-relay.internal/takeover", {
        method: "POST",
        headers: forwardHeaders,
        body: bodyBytes,
      })
    );
    // Invalidate positive JWT cache if the DO rejects the request (e.g. non-200 auth/revocation).
    if (usedJwtCache && jwtCacheKey && (doResponse.status === 401 || doResponse.status === 403)) {
      takeoverJwtCache.delete(jwtCacheKey);
    }
    return withTakeoverCors(request, doResponse);
  });

  app.all("/nodes/:nodeId/takeover/stream", async (c) => {
    const request = c.req.raw;
    const nodeId = c.req.param("nodeId");
    if (!isValidNodeId(nodeId)) {
      return jsonSecurityResponse(
        { error: { code: "VALIDATION_ERROR", message: "Invalid nodeId format" } },
        400
      );
    }
    if (request.method.toUpperCase() !== "GET") {
      return jsonSecurityResponse(
        { error: { code: "METHOD_NOT_ALLOWED", message: "GET required for /takeover/stream" } },
        405,
        { Allow: "GET" }
      );
    }
    const url = new URL(request.url);
    const ticket = url.searchParams.get("ticket")?.trim() ?? "";
    if (!ticket || !/^[a-f0-9]{32,128}$/i.test(ticket)) {
      return jsonSecurityResponse(
        { error: { code: "UNAUTHORIZED", message: "Valid stream ticket required" } },
        401
      );
    }
    const stub = c.env.NODE_RELAY.get(c.env.NODE_RELAY.idFromName(nodeId));
    const upgradeHeaders = new Headers();
    const upgrade = request.headers.get("upgrade");
    if (upgrade) upgradeHeaders.set("upgrade", upgrade);
    const connection = request.headers.get("connection");
    if (connection) upgradeHeaders.set("connection", connection);
    const wsKey = request.headers.get("sec-websocket-key");
    if (wsKey) upgradeHeaders.set("sec-websocket-key", wsKey);
    const wsVersion = request.headers.get("sec-websocket-version");
    if (wsVersion) upgradeHeaders.set("sec-websocket-version", wsVersion);
    return stub.fetch(
      new Request(`https://node-relay.internal/takeover-stream?ticket=${encodeURIComponent(ticket)}`, {
        method: "GET",
        headers: upgradeHeaders,
      })
    );
  });

  app.all("/nodes/:nodeId/connect", async (c) => {
    const request = c.req.raw;
    const nodeId = c.req.param("nodeId");
    const method = request.method.toUpperCase();
    if (!isValidNodeId(nodeId)) {
      return jsonSecurityResponse(
        { error: { code: "VALIDATION_ERROR", message: "Invalid nodeId format" } },
        400
      );
    }
    if (method !== "GET") {
      return jsonSecurityResponse(
        { error: { code: "METHOD_NOT_ALLOWED", message: "GET required for /nodes/:nodeId/connect" } },
        405,
        { Allow: "GET" }
      );
    }

    const authResult = await authenticateRelayAdminRequest(request, c.env, nodeId);
    if (!authResult.ok) {
      return authResult.response;
    }

    const peerVersion = parsePeerProtocolVersion(request);
    const peerCapabilities = parsePeerCapabilities(request);
    const negotiation = negotiateProtocolVersion({
      localVersion: PROTOCOL_VERSION,
      localMinCompatibleVersion: MIN_COMPATIBLE_PROTOCOL_VERSION,
      localCapabilities: PROTOCOL_CAPABILITIES,
      peerVersion,
      peerCapabilities,
    });

    if (!negotiation.compatible || negotiation.negotiatedVersion === null) {
      const status = negotiation.reasonCode === "INVALID_VERSION" ? 400 : 426;
      return jsonSecurityResponse(
        {
          error: {
            code: negotiation.reasonCode,
            message: negotiation.explanation,
            protocolVersion: PROTOCOL_VERSION,
            minCompatibleProtocolVersion: MIN_COMPATIBLE_PROTOCOL_VERSION,
          },
        },
        status
      );
    }

    const stub = c.env.NODE_RELAY.get(c.env.NODE_RELAY.idFromName(nodeId));
    const forwardHeaders = new Headers(request.headers);
    stripInternalRelayHeaders(forwardHeaders);
    forwardHeaders.set(RELAY_INTERNAL_TIER_HEADER, authResult.relayTier);
    forwardHeaders.set(PROTOCOL_VERSION_HEADER, String(negotiation.negotiatedVersion));
    forwardHeaders.set(
      RELAY_PROTOCOL_CAPABILITIES_HEADER,
      negotiation.sharedCapabilities.join(",")
    );
    if (request.headers.get(RELAY_CATALOG_CAPABILITY_HEADER) === "1") {
      forwardHeaders.set(RELAY_CATALOG_CAPABILITY_HEADER, "1");
    }

    const doResponse = await stub.fetch(
      new Request("https://node-relay.internal/connect", {
        method: "GET",
        headers: forwardHeaders,
      })
    );
    return withProtocolHeaders(
      doResponse,
      negotiation.negotiatedVersion,
      negotiation.sharedCapabilities
    );
  });

  app.all("/nodes/:nodeId/status", async (c) => {
    const request = c.req.raw;
    const nodeId = c.req.param("nodeId");
    const method = request.method.toUpperCase();
    if (!isValidNodeId(nodeId)) {
      return jsonSecurityResponse(
        { error: { code: "VALIDATION_ERROR", message: "Invalid nodeId format" } },
        400
      );
    }
    if (method !== "GET") {
      return jsonSecurityResponse(
        { error: { code: "METHOD_NOT_ALLOWED", message: "GET required for /nodes/:nodeId/status" } },
        405,
        { Allow: "GET" }
      );
    }

    const authResult = await authenticateRelayAdminRequest(request, c.env, nodeId);
    if (!authResult.ok) {
      return authResult.response;
    }

    const stub = c.env.NODE_RELAY.get(c.env.NODE_RELAY.idFromName(nodeId));
    const forwardHeaders = new Headers(request.headers);
    stripInternalRelayHeaders(forwardHeaders);
    return stub.fetch(
      new Request("https://node-relay.internal/status", {
        method: "GET",
        headers: forwardHeaders,
      })
    );
  });

  app.all("/nodes/:nodeId/mcp", async (c) => {
    const request = c.req.raw;
    const nodeId = c.req.param("nodeId");
    const method = request.method.toUpperCase();
    if (!isValidNodeId(nodeId)) {
      return jsonSecurityResponse(
        { error: { code: "VALIDATION_ERROR", message: "Invalid nodeId format" } },
        400
      );
    }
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

    const usageCheck = await checkRelayUsageAndPause(c.env, nodeId, request.signal);
    if (!usageCheck.ok) {
      return usageCheck.response;
    }

    const stub = c.env.NODE_RELAY.get(c.env.NODE_RELAY.idFromName(nodeId));
    const forwardHeaders = new Headers(request.headers);
    stripInternalRelayHeaders(forwardHeaders);
    if (usageCheck.relayTier) {
      forwardHeaders.set(RELAY_INTERNAL_TIER_HEADER, usageCheck.relayTier);
    }
    const forwardInit: RequestInit = {
      method,
      headers: forwardHeaders,
    };
    if (method === "POST") {
      forwardInit.body = request.body;
    }
    return settleAdmission(
      c.env,
      usageCheck.receipt,
      await stub.fetch(new Request("https://node-relay.internal/mcp", forwardInit))
    );
  });

  app.notFound(() =>
    jsonSecurityResponse({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404)
  );

  app.onError(() =>
    jsonSecurityResponse(
      { error: { code: "INTERNAL_ERROR", message: "Relay internal error" } },
      500
    )
  );

  return {
    app,
    clearAuthCache(): void {
      authCache.clear();
      takeoverJwtCache.clear();
      oauthTokenVerifier.clear();
    },
    fetch(request: Request, env: RelayEnv): Promise<Response> {
      return Promise.resolve(app.fetch(request, env));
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
