import type { Hono } from "hono";
import {
  MIN_COMPATIBLE_PROTOCOL_VERSION,
  PROTOCOL_CAPABILITIES,
  PROTOCOL_VERSION,
  PROTOCOL_VERSION_HEADER,
  negotiateProtocolVersion,
} from "@hansonhub/contracts/protocol-version";
import { RELAY_PROTOCOL_CAPABILITIES_HEADER, type RelayEnv } from "../node-relay-do";
import { buildOAuthChallengeHeader, type createOAuthTokenVerifier } from "../oauth";
import {
  RELAY_CATALOG_CAPABILITY_HEADER,
  RELAY_INTERNAL_TIER_HEADER,
  RELAY_OAUTH_CLIENT_ID_HEADER,
  RELAY_OAUTH_CLIENT_NAME_HEADER,
  isAllowedMcpMethod,
  isCatalogListen,
  isValidNodeId,
  jsonSecurityResponse,
} from "../protocol";
import type { RelayAuthenticator } from "./auth";
import {
  BEARER_HEADER_PATTERN,
  parsePeerCapabilities,
  parsePeerProtocolVersion,
  stripInternalRelayHeaders,
  withProtocolHeaders,
} from "./cors-and-headers";
import type { RelayUsageGuard } from "./usage";

export function registerNodeRoutes(
  app: Hono<{ Bindings: RelayEnv }>,
  auth: RelayAuthenticator,
  usage: RelayUsageGuard,
  oauthTokenVerifier: ReturnType<typeof createOAuthTokenVerifier>
): void {
  // Universal per-user OAuth MCP endpoint routing directly to the token's bound node DO.
  app.all("/mcp", async (c) => {
    const request = c.req.raw;
    const env = c.env;
    const method = c.req.method.toUpperCase();
    const origin = new URL(c.req.url).origin;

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

    const usageCheck = await usage.checkRelayUsageAndPause(env, verified.token.nodeId, request.signal);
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
    if (!isListen) return usage.settleAdmission(env, usageCheck.receipt, forwarded);

    // Settle quota before the final authorization check, so its network
    // round trips cannot delay releasing an event after a grant is revoked.
    const settled = await usage.settleAdmission(env, usageCheck.receipt, forwarded, true);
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

    const authResult = await auth.authenticateRelayAdminRequest(request, c.env, nodeId);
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

    const authResult = await auth.authenticateRelayAdminRequest(request, c.env, nodeId);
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

    const usageCheck = await usage.checkRelayUsageAndPause(c.env, nodeId, request.signal);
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
    return usage.settleAdmission(
      c.env,
      usageCheck.receipt,
      await stub.fetch(new Request("https://node-relay.internal/mcp", forwardInit))
    );
  });
}
