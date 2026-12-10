import { NodeRelayDO, type RelayWorkerEnv } from "./node-relay-do";
import {
  RELAY_INTERNAL_TIER_HEADER,
  RELAY_MIN_SECRET_LENGTH,
  RELAY_SECRET_HEADER,
  constantTimeEqual,
  isAllowedMcpMethod,
  isValidNodeId,
  jsonSecurityResponse,
  normalizeRelayTier,
  sha256Hex,
  type RelayTier,
} from "./protocol";

export { NodeRelayDO };
export type { RelayWorkerEnv };

const NODE_ROUTE_PATTERN = /^\/nodes\/([^/]+)\/(connect|status|mcp)$/;
const BEARER_HEADER_PATTERN = /^Bearer\s+\S+$/i;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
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

export type RelayFetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface RelayWorkerDeps {
  fetchImpl?: RelayFetchFn;
  now?: () => number;
  authCacheTtlMs?: number;
  authCacheMaxEntries?: number;
  supabaseAuthTimeoutMs?: number;
}

/** Validate Supabase base URL (HTTPS required; loopback HTTP permitted only for local tests). */
function normalizeSupabaseOrigin(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  if (!isHttps && !isLoopbackHttp) {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  return parsed.origin;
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
 * Create a Cloudflare Worker handler with an isolate-scoped bounded auth cache.
 * Supports multi-tenant per-node Supabase RPC verification (`verify_node_relay_token`)
 * as well as single-secret fallback (`RELAY_AUTH_SECRET`) for local/self-hosted tests.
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
    // Prune expired entries first, then evict the oldest entry to enforce the 500-entry cap.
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
    const nowMs = now();
    const cached = getCachedAuth(cacheKey, nowMs);
    if (cached) {
      return { ok: true, relayTier: cached.relayTier };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, supabaseAuthTimeoutMs);

    try {
      const fetchFn = deps?.fetchImpl ?? globalThis.fetch;
      const rpcResponse = await fetchFn(`${supabaseOrigin}/rest/v1/rpc/verify_node_relay_token`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          apikey: serviceRoleKey,
          Authorization: `Bearer ${serviceRoleKey}`,
        },
        body: JSON.stringify({
          p_node_id: nodeId,
          p_token_hash: tokenHash,
        }),
        redirect: "error",
        signal: controller.signal,
      });

      if (!rpcResponse.ok) {
        await rpcResponse.body?.cancel().catch(() => undefined);
        return {
          ok: false,
          response: jsonSecurityResponse(
            {
              error: {
                code: "RELAY_AUTH_UNAVAILABLE",
                message: "Unable to verify node relay credentials",
              },
            },
            503
          ),
        };
      }

      const parsed = parseVerifyNodeTokenPayload(await rpcResponse.json());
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
    } catch {
      return {
        ok: false,
        response: jsonSecurityResponse(
          {
            error: {
              code: "RELAY_AUTH_UNAVAILABLE",
              message: "Relay credential verification timed out or failed",
            },
          },
          503
        ),
      };
    } finally {
      clearTimeout(timer);
    }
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
    const rawSupabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim() : "";
    const serviceRoleKey =
      typeof env.SUPABASE_SERVICE_ROLE_KEY === "string"
        ? env.SUPABASE_SERVICE_ROLE_KEY.trim()
        : "";
    const providedSecret = request.headers.get(RELAY_SECRET_HEADER)?.trim() ?? "";

    // Multi-tenant production path when Supabase credentials are configured.
    if (rawSupabaseUrl.length > 0 || serviceRoleKey.length > 0) {
      if (rawSupabaseUrl.length === 0 || serviceRoleKey.length === 0) {
        return {
          ok: false,
          response: jsonSecurityResponse(
            {
              error: {
                code: "RELAY_MISCONFIGURED",
                message: "Supabase relay verifier credentials are incomplete",
              },
            },
            503
          ),
        };
      }

      const supabaseOrigin = normalizeSupabaseOrigin(rawSupabaseUrl);
      if (!supabaseOrigin) {
        return {
          ok: false,
          response: jsonSecurityResponse(
            {
              error: {
                code: "RELAY_MISCONFIGURED",
                message: "Invalid SUPABASE_URL configuration",
              },
            },
            503
          ),
        };
      }

      return authenticateWithSupabase(supabaseOrigin, serviceRoleKey, nodeId, providedSecret);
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

  return {
    clearAuthCache(): void {
      authCache.clear();
    },

    async fetch(request: Request, env: RelayWorkerEnv): Promise<Response> {
      const url = new URL(request.url);
      const method = request.method.toUpperCase();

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
        forwardHeaders.delete(RELAY_SECRET_HEADER);
        forwardHeaders.delete(RELAY_INTERNAL_TIER_HEADER);
        if (action === "connect") {
          forwardHeaders.set(RELAY_INTERNAL_TIER_HEADER, authResult.relayTier);
        }
        const forwardUrl = `https://node-relay.internal/${action}`;
        return stub.fetch(new Request(forwardUrl, { method: "GET", headers: forwardHeaders }));
      }

      if (action === "mcp") {
        if (!isAllowedMcpMethod(method)) {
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

        // Pass client Authorization Bearer tokens straight through to the local daemon for verification.
        const stub = env.NODE_RELAY.get(env.NODE_RELAY.idFromName(nodeId));
        const forwardHeaders = new Headers(request.headers);
        forwardHeaders.delete(RELAY_SECRET_HEADER);
        forwardHeaders.delete(RELAY_INTERNAL_TIER_HEADER);
        const forwardUrl = "https://node-relay.internal/mcp";
        const forwardInit: RequestInit = {
          method,
          headers: forwardHeaders,
        };
        if (method === "POST") {
          forwardInit.body = request.body;
        }
        return stub.fetch(new Request(forwardUrl, forwardInit));
      }

      return jsonSecurityResponse({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404);
    },
  };
}

/**
 * Default Cloudflare Worker entrypoint for the zero-retention HansOnHub relay.
 * Authenticates daemon tunnel control routes with `X-HansonHub-Relay-Secret` and forwards
 * remote MCP traffic directly to the node's Durable Object without inspecting or storing tokens.
 */
const relayWorker = createRelayWorker();

export default relayWorker;
