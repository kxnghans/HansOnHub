import {
  PROTOCOL_CAPABILITIES,
  PROTOCOL_VERSION,
} from "@hansonhub/contracts/protocol-version";
import { Hono } from "hono";
import {
  NodeRelayDO,
  type RelayEnv,
  type RelayWorkerEnv,
} from "./node-relay-do";
import {
  createOAuthTokenVerifier,
  handleAuthorizationServerMetadata,
  handleOAuthRegister,
  handleOAuthTokenExchange,
  handleProtectedResourceMetadata,
  type OAuthRuntimeConfig,
  type RelayFetchFn,
} from "./oauth";
import { applySecurityHeaders, jsonSecurityResponse, relayLane } from "./protocol";
import { createRelayAuthenticator } from "./routes/auth";
import { registerNodeRoutes } from "./routes/node-routes";
import { registerOperatorRoutes } from "./routes/operator-routes";
import { createRelayUsageGuard } from "./routes/usage";

export { NodeRelayDO };
export type { RelayEnv, RelayFetchFn, RelayWorkerEnv };

const DEFAULT_AUTH_CACHE_TTL_MS = 60_000;
const DEFAULT_AUTH_CACHE_MAX_ENTRIES = 500;
const DEFAULT_SUPABASE_AUTH_TIMEOUT_MS = 4_000;

export interface RelayWorkerDeps {
  fetchImpl?: RelayFetchFn;
  now?: () => number;
  authCacheTtlMs?: number;
  authCacheMaxEntries?: number;
  supabaseAuthTimeoutMs?: number;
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
  const auth = createRelayAuthenticator({
    fetchImpl: deps?.fetchImpl,
    now,
    authCacheTtlMs,
    authCacheMaxEntries,
    supabaseAuthTimeoutMs,
  });
  const usage = createRelayUsageGuard({
    fetchImpl: deps?.fetchImpl,
    now,
    supabaseAuthTimeoutMs,
  });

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
    return jsonSecurityResponse(
      {
        ok: true,
        service: "hansonhub-relay",
        lane: relayLane(c.req.url).lane,
        protocolVersion: PROTOCOL_VERSION,
        capabilities: PROTOCOL_CAPABILITIES,
      },
      200,
      { "Access-Control-Allow-Origin": "*" }
    );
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

  registerNodeRoutes(app, auth, usage, oauthTokenVerifier);
  registerOperatorRoutes(app, auth);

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
      auth.clear();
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
