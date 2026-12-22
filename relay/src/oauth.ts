/**
 * OAuth 2.1 + PKCE discovery, dynamic client registration, code exchange, and
 * Bearer access token verification helpers for the HansOnHub Cloudflare relay.
 */

import type { RelayWorkerEnv } from "./node-relay-do";
import {
  RelayPayloadTooLargeError,
  RelayRequestTimeoutError,
  applySecurityHeaders,
  isValidNodeId,
  jsonSecurityResponse,
  normalizeRelayTier,
  readBoundedBodyBytes,
  sha256Base64Url,
  sha256Hex,
  type RelayTier,
} from "./protocol";

export type RelayFetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const OAUTH_AUTHORIZATION_ENDPOINT = "https://hansonhub.dev/oauth";
const OAUTH_MAX_REQUEST_BODY_BYTES = 16 * 1024;
const OAUTH_MAX_CLIENT_NAME_LENGTH = 80;
const OAUTH_MAX_REDIRECT_URIS = 10;
const OAUTH_MAX_REDIRECT_URI_LENGTH = 512;
const PKCE_CODE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
const HEADER_CONTROL_CHAR_PATTERN = /[\r\n\0]/;

const OAUTH_CORS_HEADERS: Readonly<Record<string, string>> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, Accept",
  "Access-Control-Max-Age": "600",
};

export type SupabaseConfigResult =
  | { readonly ok: true; readonly origin: string; readonly serviceRoleKey: string }
  | { readonly ok: false; readonly configured: boolean; readonly code: string; readonly message: string };

export type SupabaseRpcResult =
  | { readonly ok: true; readonly payload: unknown }
  | { readonly ok: false; readonly status: number; readonly reason: "http_error" | "network_error" };

export interface VerifiedOAuthToken {
  readonly nodeId: string;
  readonly mcpClientId: string;
  readonly clientName: string;
  readonly relayTier: RelayTier;
}

export type VerifyOAuthTokenResult =
  | { readonly ok: true; readonly token: VerifiedOAuthToken }
  | { readonly ok: false; readonly status: 401 }
  | { readonly ok: false; readonly status: 503; readonly code: string; readonly message: string };

interface CachedOAuthToken extends VerifiedOAuthToken {
  readonly expiresAtMs: number;
}

export interface OAuthRuntimeConfig {
  readonly fetchImpl?: RelayFetchFn;
  readonly now: () => number;
  readonly authCacheTtlMs: number;
  readonly authCacheMaxEntries: number;
  readonly supabaseAuthTimeoutMs: number;
}

/** Validate Supabase base URL (HTTPS required; loopback HTTP permitted only for local tests). */
export function normalizeSupabaseOrigin(rawUrl: string): string | null {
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

/** Resolve and validate Supabase server credentials (`SUPABASE_SECRET_KEY` preferred, legacy `SUPABASE_SERVICE_ROLE_KEY` fallback). */
export function resolveSupabaseConfig(env: RelayWorkerEnv): SupabaseConfigResult {
  const rawSupabaseUrl = typeof env.SUPABASE_URL === "string" ? env.SUPABASE_URL.trim() : "";
  const secretKey =
    typeof env.SUPABASE_SECRET_KEY === "string" ? env.SUPABASE_SECRET_KEY.trim() : "";
  const legacyServiceRoleKey =
    typeof env.SUPABASE_SERVICE_ROLE_KEY === "string" ? env.SUPABASE_SERVICE_ROLE_KEY.trim() : "";
  const serviceRoleKey = secretKey.length > 0 ? secretKey : legacyServiceRoleKey;

  if (rawSupabaseUrl.length === 0 && serviceRoleKey.length === 0) {
    return {
      ok: false,
      configured: false,
      code: "RELAY_MISCONFIGURED",
      message: "Supabase relay verifier credentials are not configured",
    };
  }

  if (rawSupabaseUrl.length === 0 || serviceRoleKey.length === 0) {
    return {
      ok: false,
      configured: true,
      code: "RELAY_MISCONFIGURED",
      message: "Supabase relay verifier credentials are incomplete",
    };
  }

  const origin = normalizeSupabaseOrigin(rawSupabaseUrl);
  if (!origin) {
    return {
      ok: false,
      configured: true,
      code: "RELAY_MISCONFIGURED",
      message: "Invalid SUPABASE_URL configuration",
    };
  }

  return { ok: true, origin, serviceRoleKey };
}

/** Invoke a Supabase PostgREST RPC using service_role credentials with a strict timeout. */
export async function callSupabaseRpc(
  origin: string,
  serviceRoleKey: string,
  rpcName: string,
  body: Record<string, unknown>,
  timeoutMs: number,
  fetchImpl?: RelayFetchFn
): Promise<SupabaseRpcResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    const fetchFn = fetchImpl ?? globalThis.fetch;
    const rpcResponse = await fetchFn(`${origin}/rest/v1/rpc/${rpcName}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: controller.signal,
    });

    if (!rpcResponse.ok) {
      await rpcResponse.body?.cancel().catch(() => undefined);
      return { ok: false, status: rpcResponse.status, reason: "http_error" };
    }

    const payload: unknown = await rpcResponse.json();
    return { ok: true, payload };
  } catch {
    return { ok: false, status: 0, reason: "network_error" };
  } finally {
    clearTimeout(timer);
  }
}

/** Build a CORS-enabled JSON response with mandatory no-store security headers. */
function oauthJsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>
): Response {
  return jsonSecurityResponse(body, status, {
    ...OAUTH_CORS_HEADERS,
    ...extraHeaders,
  });
}

/** Build a CORS preflight 204 response for browser-accessible discovery and OAuth endpoints. */
export function oauthPreflightResponse(allowedMethods: string): Response {
  const headers = new Headers({
    ...OAUTH_CORS_HEADERS,
    "Access-Control-Allow-Methods": allowedMethods,
  });
  applySecurityHeaders(headers);
  return new Response(null, { status: 204, headers });
}

/** Build the RFC 9728 `WWW-Authenticate` Bearer challenge for `/mcp` 401 responses. */
export function buildOAuthChallengeHeader(origin: string): string {
  return `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource"`;
}

/** Serve RFC 9728 OAuth 2.0 Protected Resource Metadata with public CORS. */
export function handleProtectedResourceMetadata(method: string, origin: string): Response {
  if (method === "OPTIONS") {
    return oauthPreflightResponse("GET, OPTIONS");
  }
  if (method !== "GET") {
    return oauthJsonResponse(
      { error: { code: "METHOD_NOT_ALLOWED", message: "GET required for protected resource metadata" } },
      405,
      { Allow: "GET, OPTIONS" }
    );
  }
  return oauthJsonResponse(
    {
      resource: `${origin}/mcp`,
      authorization_servers: [origin],
      bearer_methods_supported: ["header"],
      scopes_supported: ["mcp"],
    },
    200
  );
}

/** Serve RFC 8414 OAuth 2.0 Authorization Server Metadata with public CORS. */
export function handleAuthorizationServerMetadata(method: string, origin: string, authorizationEndpoint?: string): Response {
  if (method === "OPTIONS") {
    return oauthPreflightResponse("GET, OPTIONS");
  }
  if (method !== "GET") {
    return oauthJsonResponse(
      {
        error: {
          code: "METHOD_NOT_ALLOWED",
          message: "GET required for authorization server metadata",
        },
      },
      405,
      { Allow: "GET, OPTIONS" }
    );
  }
  return oauthJsonResponse(
    {
      issuer: origin,
      authorization_endpoint: authorizationEndpoint?.trim() || OAUTH_AUTHORIZATION_ENDPOINT,
      token_endpoint: `${origin}/oauth/token`,
      registration_endpoint: `${origin}/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
    },
    200
  );
}

/** Validate a single OAuth redirect URI (HTTPS or loopback HTTP, no fragments or credentials). */
function isValidOAuthRedirectUri(rawUri: string): boolean {
  const trimmed = rawUri.trim();
  if (trimmed.length === 0 || trimmed.length > OAUTH_MAX_REDIRECT_URI_LENGTH) {
    return false;
  }
  if (/\s/.test(trimmed) || HEADER_CONTROL_CHAR_PATTERN.test(trimmed)) {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.hash.length > 0 || parsed.username.length > 0 || parsed.password.length > 0) {
    return false;
  }

  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  return isHttps || isLoopbackHttp;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

/** Parse and validate RFC 7591 dynamic client registration request payload. */
function parseRegistrationBody(
  rawText: string
): { ok: true; clientName: string; redirectUris: string[] } | { ok: false; description: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, description: "Request body must be valid JSON" };
  }

  const record = asRecord(parsed);
  if (!record) {
    return { ok: false, description: "Request body must be a JSON object" };
  }

  const rawName = typeof record.client_name === "string" ? record.client_name.trim() : "";
  if (
    rawName.length === 0 ||
    rawName.length > OAUTH_MAX_CLIENT_NAME_LENGTH ||
    HEADER_CONTROL_CHAR_PATTERN.test(rawName)
  ) {
    return {
      ok: false,
      description: "client_name must be a non-empty string up to 80 characters",
    };
  }

  if (!Array.isArray(record.redirect_uris)) {
    return { ok: false, description: "redirect_uris must be an array of 1 to 10 valid URIs" };
  }

  if (record.redirect_uris.length === 0 || record.redirect_uris.length > OAUTH_MAX_REDIRECT_URIS) {
    return { ok: false, description: "redirect_uris must contain between 1 and 10 URIs" };
  }

  const cleanUris: string[] = [];
  for (const item of record.redirect_uris) {
    if (typeof item !== "string" || !isValidOAuthRedirectUri(item)) {
      return {
        ok: false,
        description:
          "Each redirect_uri must be a valid https:// or loopback http://127.0.0.1 / http://localhost URI",
      };
    }
    const normalized = item.trim();
    if (!cleanUris.includes(normalized)) {
      cleanUris.push(normalized);
    }
  }

  return { ok: true, clientName: rawName, redirectUris: cleanUris };
}

/** Handle RFC 7591 `POST /oauth/register` dynamic client registration. */
export async function handleOAuthRegister(
  request: Request,
  env: RelayWorkerEnv,
  config: OAuthRuntimeConfig
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") {
    return oauthPreflightResponse("POST, OPTIONS");
  }
  if (method !== "POST") {
    return oauthJsonResponse(
      { error: "invalid_request", error_description: "POST required for /oauth/register" },
      405,
      { Allow: "POST, OPTIONS" }
    );
  }

  let rawBody: string;
  try {
    const bytes = await readBoundedBodyBytes(
      request,
      OAUTH_MAX_REQUEST_BODY_BYTES,
      config.supabaseAuthTimeoutMs
    );
    rawBody = new TextDecoder().decode(bytes);
  } catch (err) {
    if (err instanceof RelayPayloadTooLargeError) {
      return oauthJsonResponse(
        { error: "invalid_client_metadata", error_description: "Registration body too large" },
        413
      );
    }
    if (err instanceof RelayRequestTimeoutError) {
      return oauthJsonResponse(
        { error: "invalid_request", error_description: "Timed out reading registration body" },
        408
      );
    }
    return oauthJsonResponse(
      { error: "invalid_request", error_description: "Unable to read registration body" },
      400
    );
  }

  const validated = parseRegistrationBody(rawBody);
  if (!validated.ok) {
    return oauthJsonResponse(
      { error: "invalid_client_metadata", error_description: validated.description },
      400
    );
  }

  const supabase = resolveSupabaseConfig(env);
  if (!supabase.ok) {
    return oauthJsonResponse(
      { error: "server_error", error_description: supabase.message },
      503
    );
  }

  const rpcResult = await callSupabaseRpc(
    supabase.origin,
    supabase.serviceRoleKey,
    "register_oauth_client",
    {
      p_client_name: validated.clientName,
      p_redirect_uris: validated.redirectUris,
    },
    config.supabaseAuthTimeoutMs,
    config.fetchImpl
  );

  if (!rpcResult.ok) {
    return oauthJsonResponse(
      { error: "server_error", error_description: "Unable to register OAuth client" },
      503
    );
  }

  const payload = asRecord(rpcResult.payload);
  const clientId = typeof payload?.client_id === "string" ? payload.client_id : "";
  const clientName =
    typeof payload?.client_name === "string" ? payload.client_name : validated.clientName;
  const redirectUris = Array.isArray(payload?.redirect_uris)
    ? payload.redirect_uris.filter((uri): uri is string => typeof uri === "string")
    : validated.redirectUris;

  if (clientId.length === 0) {
    return oauthJsonResponse(
      { error: "server_error", error_description: "Invalid response from OAuth client registry" },
      503
    );
  }

  return oauthJsonResponse(
    {
      client_id: clientId,
      client_name: clientName,
      redirect_uris: redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
    201
  );
}

interface ParsedTokenRequest {
  readonly grantType: string;
  readonly code: string;
  readonly refreshToken: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeVerifier: string;
}

/** Parse an OAuth token request encoded as `application/x-www-form-urlencoded` or JSON. */
function parseTokenRequestBody(rawText: string, contentType: string): ParsedTokenRequest | null {
  const lowerType = contentType.toLowerCase();

  if (lowerType.includes("application/json")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return null;
    }
    const record = asRecord(parsed);
    if (!record) {
      return null;
    }
    return {
      grantType: typeof record.grant_type === "string" ? record.grant_type.trim() : "",
      code: typeof record.code === "string" ? record.code.trim() : "",
      refreshToken: typeof record.refresh_token === "string" ? record.refresh_token.trim() : "",
      clientId: typeof record.client_id === "string" ? record.client_id.trim() : "",
      redirectUri: typeof record.redirect_uri === "string" ? record.redirect_uri.trim() : "",
      codeVerifier: typeof record.code_verifier === "string" ? record.code_verifier.trim() : "",
    };
  }

  // Default to RFC 6749 form-urlencoded parsing, with JSON fallback when Content-Type is omitted.
  if (lowerType.includes("application/x-www-form-urlencoded") || !rawText.trimStart().startsWith("{")) {
    const params = new URLSearchParams(rawText);
    return {
      grantType: params.get("grant_type")?.trim() ?? "",
      code: params.get("code")?.trim() ?? "",
      refreshToken: params.get("refresh_token")?.trim() ?? "",
      clientId: params.get("client_id")?.trim() ?? "",
      redirectUri: params.get("redirect_uri")?.trim() ?? "",
      codeVerifier: params.get("code_verifier")?.trim() ?? "",
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return null;
  }
  const record = asRecord(parsed);
  if (!record) {
    return null;
  }
  return {
    grantType: typeof record.grant_type === "string" ? record.grant_type.trim() : "",
    code: typeof record.code === "string" ? record.code.trim() : "",
    refreshToken: typeof record.refresh_token === "string" ? record.refresh_token.trim() : "",
    clientId: typeof record.client_id === "string" ? record.client_id.trim() : "",
    redirectUri: typeof record.redirect_uri === "string" ? record.redirect_uri.trim() : "",
    codeVerifier: typeof record.code_verifier === "string" ? record.code_verifier.trim() : "",
  };
}

/** Handle OAuth 2.1 + PKCE `POST /oauth/token` authorization code exchange. */
export async function handleOAuthTokenExchange(
  request: Request,
  env: RelayWorkerEnv,
  config: OAuthRuntimeConfig
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method === "OPTIONS") {
    return oauthPreflightResponse("POST, OPTIONS");
  }
  if (method !== "POST") {
    return oauthJsonResponse(
      { error: "invalid_request", error_description: "POST required for /oauth/token" },
      405,
      { Allow: "POST, OPTIONS" }
    );
  }

  let rawBody: string;
  try {
    const bytes = await readBoundedBodyBytes(
      request,
      OAUTH_MAX_REQUEST_BODY_BYTES,
      config.supabaseAuthTimeoutMs
    );
    rawBody = new TextDecoder().decode(bytes);
  } catch (err) {
    if (err instanceof RelayPayloadTooLargeError) {
      return oauthJsonResponse(
        { error: "invalid_request", error_description: "Token request body too large" },
        413
      );
    }
    if (err instanceof RelayRequestTimeoutError) {
      return oauthJsonResponse(
        { error: "invalid_request", error_description: "Timed out reading token request body" },
        408
      );
    }
    return oauthJsonResponse(
      { error: "invalid_request", error_description: "Unable to read token request body" },
      400
    );
  }

  const contentType = request.headers.get("content-type") ?? "";
  const parsed = parseTokenRequestBody(rawBody, contentType);
  if (!parsed) {
    return oauthJsonResponse(
      { error: "invalid_request", error_description: "Malformed OAuth token request body" },
      400
    );
  }

  if (parsed.grantType === "refresh_token") {
    if (parsed.refreshToken.length === 0 || parsed.clientId.length === 0) {
      return oauthJsonResponse(
        {
          error: "invalid_grant",
          error_description: "Missing refresh_token or client_id",
        },
        400
      );
    }

    const supabase = resolveSupabaseConfig(env);
    if (!supabase.ok) {
      return oauthJsonResponse(
        { error: "temporarily_unavailable", error_description: supabase.message },
        503
      );
    }

    const refreshTokenHash = await sha256Hex(parsed.refreshToken);
    const rpcResult = await callSupabaseRpc(
      supabase.origin,
      supabase.serviceRoleKey,
      "rotate_oauth_refresh_token",
      {
        p_refresh_token_hash: refreshTokenHash,
        p_oauth_client_id: parsed.clientId,
      },
      config.supabaseAuthTimeoutMs,
      config.fetchImpl
    );

    if (!rpcResult.ok) {
      return oauthJsonResponse(
        { error: "temporarily_unavailable", error_description: "Unable to rotate refresh token" },
        503
      );
    }

    const record = asRecord(rpcResult.payload);
    if (!record || typeof record.authorized !== "boolean") {
      return oauthJsonResponse(
        { error: "temporarily_unavailable", error_description: "Invalid refresh token response" },
        503
      );
    }

    if (!record.authorized) {
      const reason = typeof record.reason === "string" ? record.reason : "invalid_grant";
      return oauthJsonResponse(
        {
          error: "invalid_grant",
          error_description:
            reason === "refresh_token_reuse"
              ? "Refresh token reuse detected; token family revoked"
              : "Invalid, expired, or revoked refresh token",
        },
        400
      );
    }

    const accessToken = typeof record.access_token === "string" ? record.access_token : "";
    const nextRefresh = typeof record.refresh_token === "string" ? record.refresh_token : "";
    const expiresIn = typeof record.expires_in === "number" ? record.expires_in : 3_600;
    const scope = typeof record.scope === "string" ? record.scope : "mcp";
    if (accessToken.length === 0 || nextRefresh.length === 0) {
      return oauthJsonResponse(
        { error: "temporarily_unavailable", error_description: "Incomplete rotated token payload" },
        503
      );
    }

    return oauthJsonResponse(
      {
        access_token: accessToken,
        token_type: "Bearer",
        expires_in: expiresIn,
        scope,
        refresh_token: nextRefresh,
      },
      200,
      { Pragma: "no-cache" }
    );
  }

  if (parsed.grantType !== "authorization_code") {
    return oauthJsonResponse(
      {
        error: "unsupported_grant_type",
        error_description: "Only authorization_code and refresh_token are supported",
      },
      400
    );
  }

  if (
    parsed.code.length === 0 ||
    parsed.clientId.length === 0 ||
    parsed.redirectUri.length === 0 ||
    !PKCE_CODE_VERIFIER_PATTERN.test(parsed.codeVerifier)
  ) {
    return oauthJsonResponse(
      {
        error: "invalid_grant",
        error_description: "Missing or invalid authorization code, client, redirect_uri, or PKCE code_verifier",
      },
      400
    );
  }

  const supabase = resolveSupabaseConfig(env);
  if (!supabase.ok) {
    return oauthJsonResponse(
      { error: "temporarily_unavailable", error_description: supabase.message },
      503
    );
  }

  // Derive SHA-256 code hash and RFC 7636 S256 PKCE code challenge before invoking the atomic RPC.
  const [codeHash, codeChallenge] = await Promise.all([
    sha256Hex(parsed.code),
    sha256Base64Url(parsed.codeVerifier),
  ]);

  const rpcResult = await callSupabaseRpc(
    supabase.origin,
    supabase.serviceRoleKey,
    "exchange_oauth_code",
    {
      p_code_hash: codeHash,
      p_oauth_client_id: parsed.clientId,
      p_redirect_uri: parsed.redirectUri,
      p_code_challenge: codeChallenge,
    },
    config.supabaseAuthTimeoutMs,
    config.fetchImpl
  );

  if (!rpcResult.ok) {
    return oauthJsonResponse(
      { error: "temporarily_unavailable", error_description: "Unable to exchange authorization code" },
      503
    );
  }

  const record = asRecord(rpcResult.payload);
  if (!record || typeof record.authorized !== "boolean") {
    return oauthJsonResponse(
      { error: "temporarily_unavailable", error_description: "Invalid token exchange response" },
      503
    );
  }

  if (!record.authorized) {
    return oauthJsonResponse(
      { error: "invalid_grant", error_description: "Invalid, expired, or already-used authorization code" },
      400
    );
  }

  const accessToken = typeof record.access_token === "string" ? record.access_token : "";
  const tokenType = typeof record.token_type === "string" ? record.token_type : "Bearer";
  const expiresIn = typeof record.expires_in === "number" ? record.expires_in : 2_592_000;
  const scope = typeof record.scope === "string" ? record.scope : "mcp";
  const refreshToken =
    typeof record.refresh_token === "string" && record.refresh_token.length > 0
      ? record.refresh_token
      : undefined;

  if (accessToken.length === 0) {
    return oauthJsonResponse(
      { error: "temporarily_unavailable", error_description: "Missing access_token in exchange response" },
      503
    );
  }

  return oauthJsonResponse(
    {
      access_token: accessToken,
      token_type: tokenType,
      expires_in: expiresIn,
      scope,
      ...(refreshToken ? { refresh_token: refreshToken } : {}),
    },
    200,
    { Pragma: "no-cache" }
  );
}

/** Parse the JSON payload returned by `public.verify_oauth_access_token`. */
function parseVerifyOAuthTokenPayload(
  payload: unknown
): { authorized: false } | { authorized: true; token: VerifiedOAuthToken } | null {
  const record = asRecord(payload);
  if (!record || typeof record.authorized !== "boolean") {
    return null;
  }
  if (!record.authorized) {
    return { authorized: false };
  }

  const nodeId = typeof record.node_id === "string" ? record.node_id.trim() : "";
  const mcpClientId = typeof record.mcp_client_id === "string" ? record.mcp_client_id.trim() : "";
  const clientName = typeof record.client_name === "string" ? record.client_name.trim() : "";
  if (
    !isValidNodeId(nodeId) ||
    mcpClientId.length === 0 ||
    clientName.length === 0 ||
    HEADER_CONTROL_CHAR_PATTERN.test(mcpClientId) ||
    HEADER_CONTROL_CHAR_PATTERN.test(clientName)
  ) {
    return null;
  }

  return {
    authorized: true,
    token: {
      nodeId,
      mcpClientId,
      clientName,
      relayTier: normalizeRelayTier(record.relay_tier),
    },
  };
}

/**
 * Create an isolate-scoped OAuth Bearer token verifier backed by Supabase
 * `verify_oauth_access_token` with a bounded 60s / 500-entry positive-only cache.
 */
export function createOAuthTokenVerifier(config: OAuthRuntimeConfig): {
  verify(bearerToken: string, env: RelayWorkerEnv, fresh?: boolean): Promise<VerifyOAuthTokenResult>;
  clear(): void;
} {
  const tokenCache = new Map<string, CachedOAuthToken>();

  function getCachedToken(tokenHash: string, nowMs: number): VerifiedOAuthToken | null {
    const entry = tokenCache.get(tokenHash);
    if (!entry) {
      return null;
    }
    if (entry.expiresAtMs <= nowMs) {
      tokenCache.delete(tokenHash);
      return null;
    }
    return entry;
  }

  function setCachedToken(tokenHash: string, verified: VerifiedOAuthToken, nowMs: number): void {
    // Prune expired entries first, then evict oldest entries to enforce the bounded cap.
    for (const [key, entry] of tokenCache.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        tokenCache.delete(key);
      }
    }
    while (tokenCache.size >= config.authCacheMaxEntries) {
      const oldestKey = tokenCache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      tokenCache.delete(oldestKey);
    }
    tokenCache.set(tokenHash, {
      ...verified,
      expiresAtMs: nowMs + config.authCacheTtlMs,
    });
  }

  return {
    clear(): void {
      tokenCache.clear();
    },

    async verify(bearerToken: string, env: RelayWorkerEnv, fresh = false): Promise<VerifyOAuthTokenResult> {
      const trimmedToken = bearerToken.trim();
      if (trimmedToken.length === 0) {
        return { ok: false, status: 401 };
      }

      const supabase = resolveSupabaseConfig(env);
      if (!supabase.ok) {
        return {
          ok: false,
          status: 503,
          code: supabase.code,
          message: supabase.message,
        };
      }

      const tokenHash = await sha256Hex(trimmedToken);
      const cached = fresh ? null : getCachedToken(tokenHash, config.now());
      if (cached) {
        return { ok: true, token: cached };
      }

      const rpcResult = await callSupabaseRpc(
        supabase.origin,
        supabase.serviceRoleKey,
        "verify_oauth_access_token",
        { p_token_hash: tokenHash },
        config.supabaseAuthTimeoutMs,
        config.fetchImpl
      );

      if (!rpcResult.ok) {
        return {
          ok: false,
          status: 503,
          code: "RELAY_AUTH_UNAVAILABLE",
          message:
            rpcResult.reason === "network_error"
              ? "OAuth credential verification timed out or failed"
              : "Unable to verify OAuth access token",
        };
      }

      const parsed = parseVerifyOAuthTokenPayload(rpcResult.payload);
      if (!parsed) {
        return {
          ok: false,
          status: 503,
          code: "RELAY_AUTH_UNAVAILABLE",
          message: "Invalid response from OAuth credential verifier",
        };
      }

      if (!parsed.authorized) {
        tokenCache.delete(tokenHash);
        return { ok: false, status: 401 };
      }

      setCachedToken(tokenHash, parsed.token, config.now());
      return { ok: true, token: parsed.token };
    },
  };
}
