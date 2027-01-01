import type { Hono } from "hono";
import { VaultPluginDecisionSchema, VaultSetupEnvelopeSchema } from "@hansonhub/contracts/vault-setup";
import type { RelayEnv } from "../node-relay-do";
import { resolveSupabaseConfig } from "../oauth";
import {
  RELAY_INTERNAL_TIER_HEADER,
  RELAY_SECRET_HEADER,
  RelayPayloadTooLargeError,
  RelayRequestTimeoutError,
  isValidNodeId,
  jsonSecurityResponse,
  readBoundedBodyBytes,
  sha256Hex,
} from "../protocol";
import type { RelayAdminAuthResult, RelayAuthenticator } from "./auth";
import {
  BEARER_HEADER_PATTERN,
  stripInternalRelayHeaders,
  withTakeoverCors,
} from "./cors-and-headers";

async function handleOperatorRoute(
  auth: RelayAuthenticator,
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
    const cached = auth.getCachedTakeoverJwt(jwtCacheKey, auth.now());
    if (cached) {
      authResult = { ok: true, relayTier: cached.relayTier };
      usedJwtCache = true;
    } else {
      authResult = await auth.authenticateTakeoverWithSupabaseJwt(
        supabase.origin,
        supabase.serviceRoleKey,
        nodeId,
        bearerToken,
        jwtCacheKey
      );
      if (authResult.ok) {
        auth.setCachedTakeoverJwt(jwtCacheKey, authResult.relayTier, auth.now());
        usedJwtCache = true;
      }
    }
  } else {
    authResult = await auth.authenticateTakeoverRequest(request, env, nodeId);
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
    auth.deleteCachedTakeoverJwt(jwtCacheKey);
  }
  return withTakeoverCors(request, doResponse);
}

export function registerOperatorRoutes(
  app: Hono<{ Bindings: RelayEnv }>,
  auth: RelayAuthenticator
): void {
  // Authenticated operator routes: lazy approval review screenshots and live sign-in challenges.
  app.all("/nodes/:nodeId/approvals/:approvalId/review-screenshot", (c) => {
    const nodeId = c.req.param("nodeId");
    let approvalId = "";
    try {
      approvalId = decodeURIComponent(c.req.param("approvalId"));
    } catch {
      approvalId = c.req.param("approvalId");
    }
    return handleOperatorRoute(auth, c.req.raw, c.env, nodeId, "review_screenshot", approvalId);
  });

  app.all("/nodes/:nodeId/challenges", (c) => {
    return handleOperatorRoute(auth, c.req.raw, c.env, c.req.param("nodeId"), "challenges_list");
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
      auth,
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
      const authResult = await auth.authenticateTakeoverWithSupabaseJwt(
        config.origin,
        config.serviceRoleKey,
        nodeId,
        token
      );
      if (!authResult.ok) return respond(authResult.response);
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
              [RELAY_INTERNAL_TIER_HEADER]: authResult.relayTier,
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
      const authResult = await auth.authenticateRelayAdminRequest(request, c.env, nodeId);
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
              action?: unknown;
              renewStream?: unknown;
              payload?: { renewStream?: unknown };
            };
            // Issuing a new WS credential always requires a live ownership check.
            // The DO accepts both nested and legacy flat request payloads.
            cacheable =
              parsed.action === "input" ||
              parsed.action === "set_bandwidth" ||
              (parsed.action === "frame" &&
                parsed.payload?.renewStream !== true &&
                parsed.renewStream !== true);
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
      authResult = await auth.authenticateTakeoverRequest(request, c.env, nodeId);
      if (!authResult.ok) {
        return withTakeoverCors(request, authResult.response);
      }
      const bodyResult = await readTakeoverBody();
      if (!bodyResult.ok) {
        return withTakeoverCors(request, bodyResult.response);
      }
      bodyBytes = bodyResult.bytes;
    } else {
      const tokenHash = await sha256Hex(bearerToken);
      jwtCacheKey = `${nodeId}:${tokenHash}`;
      const cached = auth.getCachedTakeoverJwt(jwtCacheKey, auth.now());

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
          authResult = await auth.authenticateTakeoverWithSupabaseJwt(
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
        authResult = await auth.authenticateTakeoverWithSupabaseJwt(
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
          auth.setCachedTakeoverJwt(jwtCacheKey, authResult.relayTier, auth.now());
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
      auth.deleteCachedTakeoverJwt(jwtCacheKey);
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
}
