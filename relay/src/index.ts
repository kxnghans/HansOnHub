import { NodeRelayDO, type RelayWorkerEnv } from "./node-relay-do";
import {
  RELAY_MIN_SECRET_LENGTH,
  RELAY_SECRET_HEADER,
  constantTimeEqual,
  isAllowedMcpMethod,
  isValidNodeId,
  jsonSecurityResponse,
} from "./protocol";

export { NodeRelayDO };
export type { RelayWorkerEnv };

const NODE_ROUTE_PATTERN = /^\/nodes\/([^/]+)\/(connect|status|mcp)$/;

/**
 * Verify `X-Hanson-Relay-Secret` in constant time against the configured Worker secret.
 * Returns a rejection Response on failure or `null` when authorized.
 */
function authenticateRelayAdminRequest(request: Request, env: RelayWorkerEnv): Response | null {
  const configuredSecret =
    typeof env.RELAY_AUTH_SECRET === "string" ? env.RELAY_AUTH_SECRET.trim() : "";

  // Fail closed when the Worker secret has not been provisioned securely.
  if (configuredSecret.length < RELAY_MIN_SECRET_LENGTH) {
    return jsonSecurityResponse(
      { error: { code: "RELAY_MISCONFIGURED", message: "Relay authentication secret is not set" } },
      503
    );
  }

  const providedSecret = request.headers.get(RELAY_SECRET_HEADER) ?? "";
  if (providedSecret.length === 0 || !constantTimeEqual(providedSecret, configuredSecret)) {
    return jsonSecurityResponse(
      { error: { code: "UNAUTHORIZED", message: "Valid relay authentication secret required" } },
      401
    );
  }

  return null;
}

/**
 * Cloudflare Worker entrypoint for the zero-retention HansOnHub relay.
 * Authenticates daemon tunnel control routes with `X-Hanson-Relay-Secret` and forwards
 * remote MCP traffic directly to the node's Durable Object without inspecting or storing tokens.
 */
const relayWorker = {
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
      return jsonSecurityResponse({ ok: true, service: "hansonhub-relay" }, 200);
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

      const authFailure = authenticateRelayAdminRequest(request, env);
      if (authFailure) {
        return authFailure;
      }

      const stub = env.NODE_RELAY.get(env.NODE_RELAY.idFromName(nodeId));
      const forwardHeaders = new Headers(request.headers);
      forwardHeaders.delete(RELAY_SECRET_HEADER);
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

      // Pass client Authorization Bearer tokens straight through to the local daemon for verification.
      const stub = env.NODE_RELAY.get(env.NODE_RELAY.idFromName(nodeId));
      const forwardHeaders = new Headers(request.headers);
      forwardHeaders.delete(RELAY_SECRET_HEADER);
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

export default relayWorker;
