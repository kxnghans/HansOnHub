import crypto from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { IBrowserRuntime, IPolicyEvaluator, IStateStore } from "../contracts/index.ts";
import { extractBearerToken, jsonResponse } from "./http.ts";
import { createMcpServerForClient } from "./mcp-tools.ts";

const MCP_SESSION_HEADER = "mcp-session-id";
const ALLOWED_MCP_METHODS = new Set(["POST", "GET", "DELETE"]);
const MAX_ACTIVE_SESSIONS = 64;
const SESSION_IDLE_TTL_MS = 30 * 60 * 1000;

interface BoundMcpSession {
  clientId: string;
  server: McpServer;
  transport: WebStandardStreamableHTTPServerTransport;
  lastActivityAt: number;
}

export interface McpHttpHandlerOptions {
  store: IStateStore;
  policy: IPolicyEvaluator;
  browser: IBrowserRuntime;
  dashboardBaseUrl?: string;
}

export interface McpHttpHandler {
  handleRequest(request: Request): Promise<Response>;
  closeAll(): Promise<void>;
  activeSessionCount(): number;
}

/**
 * Create a Streamable HTTP MCP endpoint handler with per-request bearer authentication
 * and strict session-to-client ownership binding to prevent cross-client session hijacking.
 */
export function createMcpHttpHandler(options: McpHttpHandlerOptions): McpHttpHandler {
  const { store, policy, browser, dashboardBaseUrl } = options;
  const sessions = new Map<string, BoundMcpSession>();

  const closeSessionResources = async (session: BoundMcpSession): Promise<void> => {
    await session.transport.close().catch(() => undefined);
    await session.server.close().catch(() => undefined);
  };

  const cleanupSession = (sessionId: string): void => {
    const existing = sessions.get(sessionId);
    if (!existing) {
      return;
    }
    sessions.delete(sessionId);
    void existing.server.close().catch(() => undefined);
  };

  /**
   * Evict sessions idle longer than SESSION_IDLE_TTL_MS so disconnected clients that skip
   * `DELETE /mcp` cannot leak McpServer instances. When `reserveSlot` is set (authenticated
   * initialization only), also evict the least recently used sessions to make room under
   * MAX_ACTIVE_SESSIONS. Unauthenticated callers never reach this, so they cannot evict anyone.
   */
  const evictStaleSessions = async (now: number, reserveSlot: boolean): Promise<void> => {
    const toClose: BoundMcpSession[] = [];
    for (const [id, session] of sessions.entries()) {
      if (now - session.lastActivityAt > SESSION_IDLE_TTL_MS) {
        sessions.delete(id);
        toClose.push(session);
      }
    }

    if (reserveSlot && sessions.size >= MAX_ACTIVE_SESSIONS) {
      const oldest = Array.from(sessions.entries()).sort(
        (a, b) => a[1].lastActivityAt - b[1].lastActivityAt
      );
      while (sessions.size >= MAX_ACTIVE_SESSIONS && oldest.length > 0) {
        const next = oldest.shift();
        if (!next) {
          break;
        }
        sessions.delete(next[0]);
        toClose.push(next[1]);
      }
    }

    if (toClose.length > 0) {
      await Promise.all(toClose.map((session) => closeSessionResources(session)));
    }
  };

  const handleRequest = async (request: Request): Promise<Response> => {
    const method = request.method.toUpperCase();
    if (!ALLOWED_MCP_METHODS.has(method)) {
      return jsonResponse(
        { error: { code: "VALIDATION_ERROR", message: "Method not allowed on /mcp" } },
        405,
        { Allow: "GET, POST, DELETE" }
      );
    }

    const token = extractBearerToken(request.headers.get("authorization"));
    const client = token ? store.verifyClientToken(token) : null;
    if (!client || client.revokedAt !== null) {
      store.appendAudit({
        clientId: null,
        profileId: null,
        action: "mcp.auth",
        origin: null,
        decision: "deny",
        reasonCode: "UNAUTHORIZED",
      });
      return jsonResponse(
        { error: { code: "UNAUTHORIZED", message: "Valid client bearer token required" } },
        401,
        { "WWW-Authenticate": 'Bearer realm="hansonhub"' }
      );
    }

    const sessionId = request.headers.get(MCP_SESSION_HEADER)?.trim() || null;
    await evictStaleSessions(Date.now(), sessionId === null);

    if (sessionId) {
      const existing = sessions.get(sessionId);
      if (!existing) {
        return jsonResponse(
          {
            jsonrpc: "2.0",
            error: { code: -32001, message: "MCP session not found" },
            id: null,
          },
          404
        );
      }

      // Bind every stateful MCP session strictly to the authenticated clientId that initialized it.
      if (existing.clientId !== client.id) {
        store.appendAudit({
          clientId: client.id,
          profileId: null,
          action: "mcp.session_access",
          origin: null,
          decision: "deny",
          reasonCode: "FORBIDDEN",
        });
        return jsonResponse(
          { error: { code: "FORBIDDEN", message: "MCP session belongs to a different client" } },
          403
        );
      }

      existing.lastActivityAt = Date.now();
      const response = await existing.transport.handleRequest(request);
      if (method === "DELETE") {
        cleanupSession(sessionId);
      }
      return response;
    }

    // Without a session ID, only POST initialization requests can establish a new session.
    if (method !== "POST") {
      return jsonResponse(
        {
          jsonrpc: "2.0",
          error: { code: -32000, message: "Missing mcp-session-id header" },
          id: null,
        },
        400
      );
    }

    const server = createMcpServerForClient({
      clientId: client.id,
      store,
      policy,
      browser,
      dashboardBaseUrl,
    });

    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (newSessionId) => {
        // Concurrent initializations can each pass the pre-check, so cap again on insert.
        if (sessions.size >= MAX_ACTIVE_SESSIONS) {
          void evictStaleSessions(Date.now(), true);
        }
        sessions.set(newSessionId, {
          clientId: client.id,
          server,
          transport,
          lastActivityAt: Date.now(),
        });
      },
      onsessionclosed: (closedSessionId) => {
        cleanupSession(closedSessionId);
      },
    });

    transport.onclose = () => {
      if (transport.sessionId) {
        cleanupSession(transport.sessionId);
      }
    };

    await server.connect(transport);
    const response = await transport.handleRequest(request);

    // Avoid retaining an uninitialized server/transport if the POST was rejected.
    if (!transport.sessionId || !sessions.has(transport.sessionId)) {
      await transport.close().catch(() => undefined);
      await server.close().catch(() => undefined);
    }

    return response;
  };

  const closeAll = async (): Promise<void> => {
    const active = Array.from(sessions.values());
    sessions.clear();
    await Promise.all(
      active.map(async ({ transport, server }) => {
        await transport.close().catch(() => undefined);
        await server.close().catch(() => undefined);
      })
    );
  };

  return {
    handleRequest,
    closeAll,
    activeSessionCount: () => sessions.size,
  };
}
