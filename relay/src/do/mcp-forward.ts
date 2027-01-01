import {
  RELAY_CATALOG_CAPABILITY_HEADER,
  RELAY_CATALOG_IDLE_SSE,
  RELAY_CATALOG_NOTIFY_SSE,
  RELAY_INTERNAL_TIER_HEADER,
  RelayPayloadTooLargeError,
  RelayRequestTimeoutError,
  applySecurityHeaders,
  decodeBase64ToBytes,
  encodeBinaryRelayFrame,
  encodeBytesToBase64,
  filterRequestHeaders,
  filterResponseHeaders,
  jsonSecurityResponse,
  readBoundedBodyBytes,
  type RelayMcpMethod,
  type RelayTierLimits,
} from "../protocol";
import {
  checkSlidingRateLimit,
  classifyMcpRequestMutability,
  mapRelayForwardError,
  readSocketAttachment,
} from "./helpers";
import {
  GatewayTimeoutError,
  NULL_BODY_STATUSES,
  NodeOfflineError,
  type PendingRelayRequest,
  type RelayDurableSocket,
  type ResolvedMcpResponse,
  type TaggedRelayMcpRequestFrame,
} from "./types";

export interface McpForwardState {
  inFlightForwards: number;
  catalogWaiters: number;
}

export interface McpForwardDeps {
  state: McpForwardState;
  requestTimestamps: number[];
  rateLimitWindowMs: number;
  requestTimeoutMs: number;
  pending: Map<string, PendingRelayRequest>;
  catalogSockets: WeakSet<RelayDurableSocket>;
  now: () => number;
  getActiveDaemonSocket: () => RelayDurableSocket | undefined;
  resolveTierLimits: (socket: RelayDurableSocket, verifiedRequestTier?: string | null) => RelayTierLimits;
  getSocketGeneration: (socket: RelayDurableSocket) => number;
  supportsBinaryDeflate: (socket: RelayDurableSocket) => boolean;
}

function sendAndAwaitMcpResponse(
  deps: McpForwardDeps,
  socket: RelayDurableSocket,
  frame: TaggedRelayMcpRequestFrame,
  timeoutMs: number,
  meta: {
    requestId: string;
    deadlineMs: number;
    maxBodyBytes: number;
    isMutating: boolean;
    connectionGeneration: number;
  },
  binaryWirePayload?: Uint8Array<ArrayBuffer> | null
): Promise<ResolvedMcpResponse> {
  return new Promise<ResolvedMcpResponse>((resolve, reject) => {
    const timer = setTimeout(() => {
      deps.pending.delete(frame.id);
      reject(new GatewayTimeoutError(meta.requestId));
    }, timeoutMs);

    deps.pending.set(frame.id, {
      socket,
      requestId: meta.requestId,
      deadlineMs: meta.deadlineMs,
      maxBodyBytes: meta.maxBodyBytes,
      isMutating: meta.isMutating,
      connectionGeneration: meta.connectionGeneration,
      resolve,
      reject,
      timer,
    });

    try {
      if (binaryWirePayload) {
        const { buffer, byteOffset, byteLength } = binaryWirePayload;
        socket.send(
          byteOffset === 0 && byteLength === buffer.byteLength
            ? buffer
            : buffer.slice(byteOffset, byteOffset + byteLength)
        );
      } else {
        socket.send(JSON.stringify(frame));
      }
    } catch {
      clearTimeout(timer);
      deps.pending.delete(frame.id);
      reject(
        new NodeOfflineError(
          meta.requestId,
          "Failed to deliver MCP request to local HansOnHub node"
        )
      );
    }
  });
}

async function forwardToDaemon(
  deps: McpForwardDeps,
  request: Request,
  method: RelayMcpMethod,
  daemonSocket: RelayDurableSocket,
  maxBodyBytes: number
): Promise<Response> {
  const startedAt = deps.now();
  let bodyBytes: Uint8Array<ArrayBuffer> | null = null;
  const binaryCapable = deps.supportsBinaryDeflate(daemonSocket);
  let bodyBase64: string | null = null;
  if (method === "POST") {
    try {
      bodyBytes = await readBoundedBodyBytes(request, maxBodyBytes, deps.requestTimeoutMs);
      if (!binaryCapable && bodyBytes.byteLength > 0) {
        bodyBase64 = encodeBytesToBase64(bodyBytes, maxBodyBytes);
      }
    } catch (err) {
      if (err instanceof RelayPayloadTooLargeError) {
        const limitMiB = Math.max(1, Math.round(maxBodyBytes / (1024 * 1024)));
        return jsonSecurityResponse(
          {
            error: {
              code: "PAYLOAD_TOO_LARGE",
              message: `MCP request body exceeds ${limitMiB} MiB relay limit`,
            },
          },
          413
        );
      }
      if (err instanceof RelayRequestTimeoutError) {
        return jsonSecurityResponse(
          {
            error: {
              code: "REQUEST_TIMEOUT",
              message: err.message,
            },
          },
          408
        );
      }
      return jsonSecurityResponse(
        { error: { code: "BAD_REQUEST", message: "Unable to read MCP request body" } },
        400
      );
    }
  }

  const requestId = crypto.randomUUID();
  const isMutating = classifyMcpRequestMutability(method, bodyBytes);
  const connectionGeneration = deps.getSocketGeneration(daemonSocket);
  const remainingTimeoutMs = Math.max(1, deps.requestTimeoutMs - (deps.now() - startedAt));
  const deadlineMs = deps.now() + remainingTimeoutMs;

  const header = {
    type: "mcp_request" as const,
    id: requestId,
    requestId,
    deadlineMs,
    connectionGeneration,
    method,
    headers: filterRequestHeaders(request.headers),
  };
  const wirePayload =
    binaryCapable && bodyBytes?.byteLength
      ? await encodeBinaryRelayFrame(header, bodyBytes)
      : null;
  const requestFrame: TaggedRelayMcpRequestFrame = { ...header, bodyBase64 };

  try {
    const responseFrame = await sendAndAwaitMcpResponse(
      deps,
      daemonSocket,
      requestFrame,
      remainingTimeoutMs,
      { requestId, deadlineMs, maxBodyBytes, isMutating, connectionGeneration },
      wirePayload
    );
    const decodedBytes =
      responseFrame.rawBodyBytes ?? decodeBase64ToBytes(responseFrame.bodyBase64, maxBodyBytes);
    if (method === "GET" && responseFrame.status === 200) {
      const sse = new TextDecoder().decode(decodedBytes.byteLength <= 256 ? decodedBytes : new Uint8Array(0));
      if (sse !== RELAY_CATALOG_NOTIFY_SSE && sse !== RELAY_CATALOG_IDLE_SSE) {
        return jsonSecurityResponse(
          { error: { code: "BAD_GATEWAY", message: "Invalid catalog notification" } },
          502
        );
      }
      const headers = new Headers({ "Content-Type": "text/event-stream" });
      applySecurityHeaders(headers);
      // Private marker lets the Worker re-check OAuth before returning the event.
      headers.set(RELAY_CATALOG_CAPABILITY_HEADER, sse === RELAY_CATALOG_NOTIFY_SSE ? "changed" : "idle");
      return new Response(sse, { headers });
    }
    if (method === "GET") {
      const status = [400, 401, 403, 404, 405, 429, 503].includes(responseFrame.status)
        ? responseFrame.status
        : 502;
      return jsonSecurityResponse(
        { error: { code: "CATALOG_LISTENER_REJECTED", message: "Catalog listener unavailable for this request" } },
        status,
        status === 405 ? { Allow: "POST, DELETE" } : undefined
      );
    }
    const responseHeaders = new Headers(filterResponseHeaders(responseFrame.headers));
    applySecurityHeaders(responseHeaders);

    if (NULL_BODY_STATUSES.has(responseFrame.status)) {
      return new Response(null, { status: responseFrame.status, headers: responseHeaders });
    }

    return new Response(decodedBytes, {
      status: responseFrame.status,
      headers: responseHeaders,
    });
  } catch (err) {
    return mapRelayForwardError(err, isMutating, "mcp");
  }
}

export async function handleMcpForwardRequest(
  deps: McpForwardDeps,
  request: Request,
  method: RelayMcpMethod
): Promise<Response> {
  const daemonSocket = deps.getActiveDaemonSocket();
  if (!daemonSocket) {
    return jsonSecurityResponse(
      { error: { code: "NODE_OFFLINE", message: "HansOnHub local node is offline" } },
      503
    );
  }

  const limits = deps.resolveTierLimits(
    daemonSocket,
    request.headers.get(RELAY_INTERNAL_TIER_HEADER)
  );
  const nowMs = deps.now();

  // Enforce sliding-window fair-use rate limit before reading request bodies.
  const retryAfterSeconds = checkSlidingRateLimit(
    deps.requestTimestamps,
    nowMs,
    deps.rateLimitWindowMs,
    limits.maxRequestsPerMinute
  );
  if (retryAfterSeconds !== null) {
    return jsonSecurityResponse(
      { error: { code: "RELAY_RATE_LIMITED", message: "Per-node fair-use rate limit exceeded" } },
      429,
      { "Retry-After": String(retryAfterSeconds) }
    );
  }

  if (method === "GET") {
    let supportsCatalog = deps.catalogSockets.has(daemonSocket);
    const attachment = readSocketAttachment(daemonSocket);
    supportsCatalog ||= attachment?.catalogListen === true;
    if (!supportsCatalog) {
      return jsonSecurityResponse(
        { error: { code: "METHOD_NOT_ALLOWED", message: "Node does not support catalog notifications" } },
        405,
        { Allow: "POST, DELETE" }
      );
    }
    if (deps.state.catalogWaiters >= Math.min(4, limits.maxInFlight)) {
      return jsonSecurityResponse(
        { error: { code: "RELAY_BUSY", message: "Catalog listener capacity reached" } },
        429,
        { "Retry-After": "2" }
      );
    }
    deps.requestTimestamps.push(nowMs);
    deps.state.catalogWaiters += 1;
    try {
      return await forwardToDaemon(deps, request, method, daemonSocket, limits.maxBodyBytes);
    } finally {
      deps.state.catalogWaiters -= 1;
    }
  }

  // Enforce tier concurrency cap before reading or buffering the incoming HTTP body.
  if (deps.state.inFlightForwards >= limits.maxInFlight) {
    return jsonSecurityResponse(
      { error: { code: "RELAY_BUSY", message: "Too many requests for this node" } },
      429,
      { "Retry-After": "1" }
    );
  }

  deps.requestTimestamps.push(nowMs);
  deps.state.inFlightForwards += 1;
  try {
    return await forwardToDaemon(deps, request, method, daemonSocket, limits.maxBodyBytes);
  } finally {
    deps.state.inFlightForwards -= 1;
  }
}
