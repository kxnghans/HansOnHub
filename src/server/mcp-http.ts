import crypto from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  RELAY_OAUTH_CLIENT_ID_HEADER,
  RELAY_OAUTH_CLIENT_NAME_HEADER,
  SafeIdentifierSchema,
  type ClientRecord,
  type IBrowserRuntime,
  type IPolicyEvaluator,
  type IStateStore,
  type WriteApprovalRecord,
} from "../contracts/index.ts";
import { extractBearerToken, jsonResponse } from "./http.ts";
import { createMcpServerForClient, type McpDiagnosticsContext } from "./mcp-tools.ts";

const MCP_SESSION_HEADER = "mcp-session-id";
const ALLOWED_MCP_METHODS = new Set(["POST", "GET", "DELETE"]);
const MAX_ACTIVE_SESSIONS = 64;
const SESSION_IDLE_TTL_MS = 30 * 60 * 1000;

interface BoundMcpSession {
  clientId: string;
  server: McpServer;
  transport: WebStandardStreamableHTTPServerTransport;
  lastActivityAt: number;
  inFlightCount: number;
}

export interface McpHttpHandlerOptions {
  store: IStateStore;
  policy: IPolicyEvaluator;
  browser: IBrowserRuntime;
  homeDir?: string;
  dashboardBaseUrl?: string;
  trustedElicitationClients?: ReadonlySet<string>;
  getDiagnosticsContext?: () => McpDiagnosticsContext;
  onApprovalCreated?: (approval: WriteApprovalRecord) => void;
  onPendingRequestCreated?: () => void;
}

export interface McpHandleRequestOptions {
  trustedRelayOAuth?: boolean;
}

export interface McpHttpHandler {
  handleRequest(request: Request, options?: McpHandleRequestOptions): Promise<Response>;
  closeAll(): Promise<void>;
  activeSessionCount(): number;
}

/**
 * Create a Streamable HTTP MCP endpoint handler with per-request bearer authentication
 * and strict session-to-client ownership binding to prevent cross-client session hijacking.
 */
/**
 * Ensure Bun.serve flushes HTTP 200 SSE headers immediately by emitting a standard
 * SSE comment frame before forwarding upstream events, while propagating cancellation.
 */
function withImmediateSseFlush(response: Response): Response {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (response.status !== 200 || !contentType.includes("text/event-stream") || !response.body) {
    return response;
  }

  const upstreamReader = response.body.getReader();
  const encoder = new TextEncoder();
  const flushedStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(": connected\n\n"));
    },
    async pull(controller) {
      try {
        const { done, value } = await upstreamReader.read();
        if (done) {
          controller.close();
          return;
        }
        if (value) {
          controller.enqueue(value);
        }
      } catch (err) {
        controller.error(err);
      }
    },
    async cancel(reason) {
      await upstreamReader.cancel(reason).catch(() => undefined);
    },
  });

  return new Response(flushedStream, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

export function createMcpHttpHandler(options: McpHttpHandlerOptions): McpHttpHandler {
  const {
    store,
    policy,
    browser,
    homeDir,
    dashboardBaseUrl,
    getDiagnosticsContext,
    onApprovalCreated,
    onPendingRequestCreated,
  } = options;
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
   * `DELETE /mcp` cannot leak McpServer instances. Unauthenticated callers never reach this.
   */
  const evictIdleSessions = async (now: number): Promise<void> => {
    const toClose: BoundMcpSession[] = [];
    for (const [id, session] of sessions.entries()) {
      // Never evict a session that currently has an in-flight tool/request response pending.
      if (session.inFlightCount === 0 && now - session.lastActivityAt > SESSION_IDLE_TTL_MS) {
        sessions.delete(id);
        toClose.push(session);
      }
    }

    if (toClose.length > 0) {
      await Promise.all(toClose.map((session) => closeSessionResources(session)));
    }
  };

  /**
   * Synchronously evict the least recently used idle session(s) right as a validated new session
   * is inserted. Skips sessions with in-flight requests so pending POST responses are never
   * stranded; returns false when all MAX_ACTIVE_SESSIONS slots are actively busy.
   */
  const evictOldestForCapacity = (): boolean => {
    if (sessions.size < MAX_ACTIVE_SESSIONS) {
      return true;
    }
    const candidates = Array.from(sessions.entries())
      .filter(([, session]) => session.inFlightCount === 0)
      .sort((a, b) => a[1].lastActivityAt - b[1].lastActivityAt);
    const evicted: BoundMcpSession[] = [];
    while (sessions.size >= MAX_ACTIVE_SESSIONS && candidates.length > 0) {
      const next = candidates.shift();
      if (!next) {
        break;
      }
      sessions.delete(next[0]);
      evicted.push(next[1]);
    }
    for (const session of evicted) {
      void closeSessionResources(session);
    }
    return sessions.size < MAX_ACTIVE_SESSIONS;
  };

  const handleRequest = async (
    request: Request,
    handleOptions?: McpHandleRequestOptions
  ): Promise<Response> => {
    const method = request.method.toUpperCase();
    if (!ALLOWED_MCP_METHODS.has(method)) {
      return jsonResponse(
        { error: { code: "VALIDATION_ERROR", message: "Method not allowed on /mcp" } },
        405,
        { Allow: "GET, POST, DELETE" }
      );
    }

    let client: ClientRecord | null = null;
    if (handleOptions?.trustedRelayOAuth === true) {
      const rawOAuthClientId = request.headers.get(RELAY_OAUTH_CLIENT_ID_HEADER)?.trim() ?? "";
      if (rawOAuthClientId.length > 0) {
        const parsedClientId = SafeIdentifierSchema.safeParse(rawOAuthClientId);
        if (parsedClientId.success) {
          const rawOAuthName = request.headers.get(RELAY_OAUTH_CLIENT_NAME_HEADER)?.trim() ?? "";
          const clientName = rawOAuthName.slice(0, 80) || parsedClientId.data;
          client = store.ensureExternalClient(parsedClientId.data, clientName);
        }
      } else {
        const token = extractBearerToken(request.headers.get("authorization"));
        client = token ? store.verifyClientToken(token) : null;
      }
    } else {
      // Direct loopback HTTP strictly ignores OAuth relay headers and requires a local bearer token.
      const token = extractBearerToken(request.headers.get("authorization"));
      client = token ? store.verifyClientToken(token) : null;
    }

    if (!client || client.revokedAt !== null) {
      store.appendAudit({
        clientId: client?.id ?? null,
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
    await evictIdleSessions(Date.now());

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
      existing.inFlightCount += 1;
      try {
        const response = await existing.transport.handleRequest(request);
        if (method === "DELETE") {
          cleanupSession(sessionId);
        }
        return method === "GET" ? withImmediateSseFlush(response) : response;
      } finally {
        existing.inFlightCount = Math.max(0, existing.inFlightCount - 1);
        existing.lastActivityAt = Date.now();
      }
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
      viaRelay: handleOptions?.trustedRelayOAuth === true,
      // A bearer can advertise arbitrary capabilities. Only explicitly trusted chat
      // hosts can attest operator decisions, and the relay has no reverse SSE channel.
      allowPolicyElicitation: !handleOptions?.trustedRelayOAuth &&
        options.trustedElicitationClients?.has(client.id) === true,
      store,
      policy,
      browser,
      homeDir,
      dashboardBaseUrl,
      getDiagnosticsContext,
      onApprovalCreated,
      onPendingRequestCreated,
    });

    let capacityRejected = false;
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: () => crypto.randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (newSessionId) => {
        if (!evictOldestForCapacity()) {
          capacityRejected = true;
          return;
        }
        sessions.set(newSessionId, {
          clientId: client.id,
          server,
          transport,
          lastActivityAt: Date.now(),
          inFlightCount: 0,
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

    if (capacityRejected) {
      await transport.close().catch(() => undefined);
      await server.close().catch(() => undefined);
      return jsonResponse(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "MCP session capacity reached while all existing sessions are busy",
          },
        },
        503
      );
    }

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
