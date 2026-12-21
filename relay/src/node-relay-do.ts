import {
  RELAY_INTERNAL_TIER_HEADER,
  RELAY_CATALOG_CAPABILITY_HEADER,
  RELAY_CATALOG_NOTIFY_SSE,
  RELAY_CATALOG_IDLE_SSE,
  isCatalogListen,
  RELAY_MAX_BASE64_CHARS,
  RELAY_REQUEST_TIMEOUT_MS,
  RELAY_TIER_LIMITS,
  RelayPayloadTooLargeError,
  RelayProtocolError,
  RelayRequestTimeoutError,
  applySecurityHeaders,
  decodeBase64ToBytes,
  encodeBytesToBase64,
  filterRequestHeaders,
  filterResponseHeaders,
  isAllowedMcpMethod,
  isAllowedTakeoverAction,
  jsonSecurityResponse,
  normalizeRelayTier,
  parseRelayFrame,
  readBoundedBodyBytes,
  type RelayMcpMethod,
  type RelayMcpRequestFrame,
  type RelayMcpResponseFrame,
  type RelayTakeoverRequestFrame,
  type RelayTakeoverResponseFrame,
  type RelayTier,
  type RelayTierLimits,
} from "./protocol";

/**
 * Minimal typed interfaces for the Cloudflare Workers Durable Object runtime and
 * WebSocket Hibernation API so the relay compiles cleanly both with Wrangler and
 * under the workspace root TypeScript project without any `any` escapes.
 */
export interface RelayDurableSocket {
  send(message: string | ArrayBuffer): void;
  close(code?: number, reason?: string): void;
  readonly readyState?: number;
  serializeAttachment?(value: unknown): void;
  deserializeAttachment?(): unknown;
}

export interface RelayDurableObjectState {
  acceptWebSocket(ws: RelayDurableSocket, tags?: string[]): void;
  getWebSockets(tag?: string): RelayDurableSocket[];
}

export interface RelayDurableObjectStub {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface RelayDurableObjectNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): RelayDurableObjectStub;
}

export interface RelayWorkerEnv {
  NODE_RELAY: RelayDurableObjectNamespace;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  RELAY_AUTH_SECRET?: string;
  RELAY_ALLOWED_NODE_ID?: string;
  OAUTH_AUTHORIZATION_ENDPOINT?: string;
  RELAY_CATALOG_NOTIFICATIONS?: string;
}

export interface RelayWebSocketPair {
  readonly 0: RelayDurableSocket;
  readonly 1: RelayDurableSocket;
}

export interface NodeRelayDODeps {
  createWebSocketPair?: () => RelayWebSocketPair;
  createUpgradeResponse?: (clientSocket: RelayDurableSocket) => Response;
  requestTimeoutMs?: number;
  maxInFlightForwards?: number;
  maxRequestsPerMinute?: number;
  maxBodyBytes?: number;
  rateLimitWindowMs?: number;
  now?: () => number;
}

interface CloudflareUpgradeResponseInit extends ResponseInit {
  webSocket: RelayDurableSocket;
}

interface PendingRelayRequest {
  socket: RelayDurableSocket;
  resolve: (frame: RelayMcpResponseFrame) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingTakeoverRequest {
  socket: RelayDurableSocket;
  resolve: (frame: RelayTakeoverResponseFrame) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const MAX_INBOUND_WS_FRAME_CHARS = RELAY_MAX_BASE64_CHARS + 64 * 1024;
const WEBSOCKET_OPEN_READY_STATE = 1;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

class GatewayTimeoutError extends Error {
  constructor() {
    super("Local HansOnHub node did not respond within the relay timeout");
    this.name = "GatewayTimeoutError";
  }
}

class BadGatewayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BadGatewayError";
  }
}

type GlobalWebSocketPairConstructor = new () => RelayWebSocketPair;

function defaultCreateWebSocketPair(): RelayWebSocketPair {
  const ctor = (globalThis as { WebSocketPair?: GlobalWebSocketPairConstructor }).WebSocketPair;
  if (typeof ctor !== "function") {
    throw new Error("WebSocketPair is not available in this runtime");
  }
  return new ctor();
}

function defaultCreateUpgradeResponse(clientSocket: RelayDurableSocket): Response {
  const init: CloudflareUpgradeResponseInit = {
    status: 101,
    webSocket: clientSocket,
  };
  return new Response(null, init as ResponseInit);
}

/**
 * Per-node zero-retention Durable Object using Cloudflare WebSocket Hibernation.
 * Enforces pure in-memory tier-aware fair-use quotas (sliding 60s request window,
 * concurrency cap, and payload size cap) without ever writing to `ctx.storage` or
 * logging tokens, cookies, request bodies, or page payloads.
 */
export class NodeRelayDO {
  private readonly ctx: RelayDurableObjectState;
  private readonly createWebSocketPair: () => RelayWebSocketPair;
  private readonly createUpgradeResponse: (clientSocket: RelayDurableSocket) => Response;
  private readonly requestTimeoutMs: number;
  private readonly overrideMaxInFlight: number | undefined;
  private readonly overrideMaxRequestsPerMinute: number | undefined;
  private readonly overrideMaxBodyBytes: number | undefined;
  private readonly rateLimitWindowMs: number;
  private readonly now: () => number;
  private readonly pending = new Map<string, PendingRelayRequest>();
  private readonly pendingTakeover = new Map<string, PendingTakeoverRequest>();
  private readonly closingSockets = new WeakSet<RelayDurableSocket>();
  private readonly socketTiers = new WeakMap<RelayDurableSocket, RelayTier>();
  private readonly catalogSockets = new WeakSet<RelayDurableSocket>();
  private catalogWaiters = 0;
  private readonly requestTimestamps: number[] = [];
  private inFlightForwards = 0;

  constructor(ctx: RelayDurableObjectState, _env: RelayWorkerEnv, deps?: NodeRelayDODeps) {
    this.ctx = ctx;
    this.createWebSocketPair = deps?.createWebSocketPair ?? defaultCreateWebSocketPair;
    this.createUpgradeResponse = deps?.createUpgradeResponse ?? defaultCreateUpgradeResponse;
    this.requestTimeoutMs = deps?.requestTimeoutMs ?? RELAY_REQUEST_TIMEOUT_MS;
    this.overrideMaxInFlight =
      deps?.maxInFlightForwards !== undefined ? Math.max(1, deps.maxInFlightForwards) : undefined;
    this.overrideMaxRequestsPerMinute =
      deps?.maxRequestsPerMinute !== undefined ? Math.max(1, deps.maxRequestsPerMinute) : undefined;
    this.overrideMaxBodyBytes =
      deps?.maxBodyBytes !== undefined ? Math.max(1, deps.maxBodyBytes) : undefined;
    this.rateLimitWindowMs = Math.max(1, deps?.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS);
    this.now = deps?.now ?? Date.now;
  }

  public async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();

    if (url.pathname === "/connect") {
      if (method !== "GET") {
        return jsonSecurityResponse(
          { error: { code: "METHOD_NOT_ALLOWED", message: "GET required for /connect" } },
          405,
          { Allow: "GET" }
        );
      }
      return this.handleConnect(request);
    }

    if (url.pathname === "/status") {
      if (method !== "GET") {
        return jsonSecurityResponse(
          { error: { code: "METHOD_NOT_ALLOWED", message: "GET required for /status" } },
          405,
          { Allow: "GET" }
        );
      }
      const liveSockets = this.getLiveDaemonSockets();
      return jsonSecurityResponse({ online: liveSockets.length > 0, sockets: liveSockets.length }, 200);
    }

    if (url.pathname === "/mcp") {
      if (!isAllowedMcpMethod(method) || (method === "GET" && !isCatalogListen(request.headers))) {
        return jsonSecurityResponse(
          { error: { code: "METHOD_NOT_ALLOWED", message: "Relay supports MCP POST and DELETE" } },
          405,
          { Allow: "POST, DELETE" }
        );
      }
      return this.handleMcpForward(request, method);
    }

    if (url.pathname === "/takeover") {
      if (method !== "POST") {
        return jsonSecurityResponse(
          { error: { code: "METHOD_NOT_ALLOWED", message: "POST required for /takeover" } },
          405,
          { Allow: "POST" }
        );
      }
      return this.handleTakeoverForward(request);
    }

    return jsonSecurityResponse({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404);
  }

  /**
   * Handle inbound WebSocket messages from the hibernatable local daemon socket.
   * Replies to keepalive pings and resolves matching in-flight MCP request promises.
   */
  public webSocketMessage(ws: RelayDurableSocket, message: string | ArrayBuffer): void {
    const raw =
      typeof message === "string" ? message : new TextDecoder().decode(new Uint8Array(message));
    if (raw.length > MAX_INBOUND_WS_FRAME_CHARS) {
      return;
    }

    const frame = parseRelayFrame(raw);
    if (!frame) {
      return;
    }

    if (frame.type === "ping") {
      try {
        ws.send(JSON.stringify({ type: "pong", ts: frame.ts }));
      } catch {
        this.failPendingForSocket(ws, "Failed to write pong to local HansOnHub node");
      }
      return;
    }

    if (frame.type === "pong") {
      return;
    }

    if (frame.type === "mcp_response") {
      const pendingEntry = this.pending.get(frame.id);
      if (!pendingEntry || pendingEntry.socket !== ws) {
        return;
      }
      clearTimeout(pendingEntry.timer);
      this.pending.delete(frame.id);
      pendingEntry.resolve(frame);
      return;
    }

    if (frame.type === "takeover_response") {
      const pendingEntry = this.pendingTakeover.get(frame.id);
      if (!pendingEntry || pendingEntry.socket !== ws) {
        return;
      }
      clearTimeout(pendingEntry.timer);
      this.pendingTakeover.delete(frame.id);
      pendingEntry.resolve(frame);
    }
  }

  /**
   * Invoked by Cloudflare WebSocket Hibernation when the daemon socket closes
   * (runtime passes `(ws, code, reason, wasClean)`). Acknowledges the peer close
   * frame so clean disconnects do not surface as abnormal 1006 closures.
   */
  public webSocketClose(ws: RelayDurableSocket, code = 1000, reason = ""): void {
    this.closingSockets.add(ws);
    this.failPendingForSocket(ws, "Local HansOnHub node disconnected mid-request");
    const safeCode = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
    try {
      ws.close(safeCode, reason);
    } catch {
      // Ignore close errors if the socket is already terminated.
    }
  }

  /**
   * Invoked by Cloudflare WebSocket Hibernation on socket error
   * (runtime passes `(ws, error)`).
   */
  public webSocketError(ws: RelayDurableSocket): void {
    this.closingSockets.add(ws);
    this.failPendingForSocket(ws, "Local HansOnHub node socket error mid-request");
  }

  private getLiveDaemonSockets(): RelayDurableSocket[] {
    return this.ctx.getWebSockets().filter((ws) => {
      if (this.closingSockets.has(ws)) {
        return false;
      }
      return ws.readyState === undefined || ws.readyState === WEBSOCKET_OPEN_READY_STATE;
    });
  }

  /**
   * Resolve the verified tier for a live daemon socket: check the in-memory WeakMap
   * first, then restore from Cloudflare WebSocket Hibernation attachment metadata
   * before safely defaulting to `free`.
   */
  private getActiveTier(daemonSocket: RelayDurableSocket): RelayTier {
    const cached = this.socketTiers.get(daemonSocket);
    if (cached) {
      return cached;
    }

    let attachment: unknown;
    try {
      attachment = daemonSocket.deserializeAttachment?.();
    } catch {
      return "free";
    }

    if (typeof attachment === "object" && attachment !== null && "tier" in attachment) {
      const restored = normalizeRelayTier((attachment as { tier?: unknown }).tier);
      this.socketTiers.set(daemonSocket, restored);
      return restored;
    }

    return "free";
  }

  /** Resolve active tier limits, preferring a worker-verified request tier over socket attachment. */
  private resolveTierLimits(
    daemonSocket: RelayDurableSocket,
    verifiedRequestTier?: string | null
  ): RelayTierLimits {
    const tier =
      verifiedRequestTier && verifiedRequestTier.trim().length > 0
        ? normalizeRelayTier(verifiedRequestTier)
        : this.getActiveTier(daemonSocket);
    const baseLimits = RELAY_TIER_LIMITS[tier];
    return {
      maxRequestsPerMinute: this.overrideMaxRequestsPerMinute ?? baseLimits.maxRequestsPerMinute,
      maxInFlight: this.overrideMaxInFlight ?? baseLimits.maxInFlight,
      maxBodyBytes: this.overrideMaxBodyBytes ?? baseLimits.maxBodyBytes,
    };
  }

  /** Prune expired entries from the sliding window and return retry-after seconds when capped. */
  private checkSlidingRateLimit(nowMs: number, maxRequestsPerMinute: number): number | null {
    const cutoff = nowMs - this.rateLimitWindowMs;
    while (this.requestTimestamps.length > 0 && (this.requestTimestamps[0] ?? 0) <= cutoff) {
      this.requestTimestamps.shift();
    }

    if (this.requestTimestamps.length >= maxRequestsPerMinute) {
      const oldest = this.requestTimestamps[0] ?? nowMs;
      return Math.max(1, Math.ceil((oldest + this.rateLimitWindowMs - nowMs) / 1000));
    }

    return null;
  }

  private handleConnect(request: Request): Response {
    const upgradeHeader = request.headers.get("upgrade");
    if (!upgradeHeader || upgradeHeader.toLowerCase() !== "websocket") {
      return jsonSecurityResponse(
        { error: { code: "UPGRADE_REQUIRED", message: "WebSocket upgrade required" } },
        426,
        { Upgrade: "websocket" }
      );
    }

    const tier = normalizeRelayTier(request.headers.get(RELAY_INTERNAL_TIER_HEADER));

    // Close any superseded daemon connection cleanly before registering the new tunnel.
    for (const existing of this.ctx.getWebSockets()) {
      this.closingSockets.add(existing);
      this.failPendingForSocket(existing, "Local HansOnHub node connection replaced");
      try {
        existing.close(1000, "Replaced by new daemon connection");
      } catch {
        // Ignore close errors on already-terminated sockets.
      }
    }

    const pair = this.createWebSocketPair();
    const clientSocket = pair[0];
    const serverSocket = pair[1];
    this.socketTiers.set(serverSocket, tier);
    const catalogListen = request.headers.get(RELAY_CATALOG_CAPABILITY_HEADER) === "1";
    if (catalogListen) this.catalogSockets.add(serverSocket);
    this.ctx.acceptWebSocket(serverSocket);
    // Persist the verified tier in Cloudflare's ephemeral per-socket hibernation attachment
    // so Pro/Cloud/Team limits survive Durable Object wakeups without writing to ctx.storage.
    try {
      serverSocket.serializeAttachment?.(catalogListen ? { tier, catalogListen } : { tier });
    } catch {
      // Fall back to in-memory socketTiers when running on a mock socket without attachment support.
    }

    return this.createUpgradeResponse(clientSocket);
  }

  private async handleMcpForward(request: Request, method: RelayMcpMethod): Promise<Response> {
    const liveSockets = this.getLiveDaemonSockets();
    const daemonSocket = liveSockets[liveSockets.length - 1];
    if (!daemonSocket) {
      return jsonSecurityResponse(
        { error: { code: "NODE_OFFLINE", message: "HansOnHub local node is offline" } },
        503
      );
    }

    const limits = this.resolveTierLimits(
      daemonSocket,
      request.headers.get(RELAY_INTERNAL_TIER_HEADER)
    );
    const nowMs = this.now();

    // Enforce sliding-window fair-use rate limit before reading request bodies.
    const retryAfterSeconds = this.checkSlidingRateLimit(nowMs, limits.maxRequestsPerMinute);
    if (retryAfterSeconds !== null) {
      return jsonSecurityResponse(
        { error: { code: "RELAY_RATE_LIMITED", message: "Per-node fair-use rate limit exceeded" } },
        429,
        { "Retry-After": String(retryAfterSeconds) }
      );
    }

    if (method === "GET") {
      let supportsCatalog = this.catalogSockets.has(daemonSocket);
      try {
        const attachment = daemonSocket.deserializeAttachment?.() as { catalogListen?: boolean } | undefined;
        supportsCatalog ||= attachment?.catalogListen === true;
      } catch {
        // The current instance still knows its accepted sockets.
      }
      if (!supportsCatalog) {
        return jsonSecurityResponse({ error: { code: "METHOD_NOT_ALLOWED", message: "Node does not support catalog notifications" } }, 405, { Allow: "POST, DELETE" });
      }
      if (this.catalogWaiters >= Math.min(2, limits.maxInFlight)) {
        return jsonSecurityResponse({ error: { code: "RELAY_BUSY", message: "Catalog listener capacity reached" } }, 429, { "Retry-After": "2" });
      }
      this.requestTimestamps.push(nowMs);
      this.catalogWaiters += 1;
      try {
        return await this.forwardToDaemon(request, method, daemonSocket, limits.maxBodyBytes);
      } finally {
        this.catalogWaiters -= 1;
      }
    }

    // Enforce tier concurrency cap before reading or buffering the incoming HTTP body.
    if (this.inFlightForwards >= limits.maxInFlight) {
      return jsonSecurityResponse(
        { error: { code: "RELAY_BUSY", message: "Too many requests for this node" } },
        429,
        { "Retry-After": "1" }
      );
    }

    this.requestTimestamps.push(nowMs);
    this.inFlightForwards += 1;
    try {
      return await this.forwardToDaemon(request, method, daemonSocket, limits.maxBodyBytes);
    } finally {
      this.inFlightForwards -= 1;
    }
  }

  private async forwardToDaemon(
    request: Request,
    method: RelayMcpMethod,
    daemonSocket: RelayDurableSocket,
    maxBodyBytes: number
  ): Promise<Response> {
    const startedAt = this.now();
    let bodyBase64: string | null = null;
    if (method === "POST") {
      try {
        const bodyBytes = await readBoundedBodyBytes(request, maxBodyBytes, this.requestTimeoutMs);
        bodyBase64 = bodyBytes.byteLength > 0 ? encodeBytesToBase64(bodyBytes, maxBodyBytes) : null;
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

    const correlationId = crypto.randomUUID();
    const requestFrame: RelayMcpRequestFrame = {
      type: "mcp_request",
      id: correlationId,
      method,
      headers: filterRequestHeaders(request.headers),
      bodyBase64,
    };

    const remainingTimeoutMs = Math.max(1, this.requestTimeoutMs - (this.now() - startedAt));
    try {
      const responseFrame = await this.sendAndAwaitResponse(
        daemonSocket,
        requestFrame,
        remainingTimeoutMs
      );
      if (method === "GET" && responseFrame.status === 200) {
        const sse = new TextDecoder().decode(decodeBase64ToBytes(responseFrame.bodyBase64, 256));
        if (sse !== RELAY_CATALOG_NOTIFY_SSE && sse !== RELAY_CATALOG_IDLE_SSE) {
          return jsonSecurityResponse({ error: { code: "BAD_GATEWAY", message: "Invalid catalog notification" } }, 502);
        }
        const headers = new Headers({ "Content-Type": "text/event-stream" });
        applySecurityHeaders(headers);
        // Private marker lets the Worker re-check OAuth before returning the event.
        headers.set(RELAY_CATALOG_CAPABILITY_HEADER, sse === RELAY_CATALOG_NOTIFY_SSE ? "changed" : "idle");
        return new Response(sse, { headers });
      }
      if (method === "GET") {
        const status = [400, 401, 403, 404, 405, 429, 503].includes(responseFrame.status)
          ? responseFrame.status : 502;
        return jsonSecurityResponse({ error: { code: "CATALOG_LISTENER_REJECTED", message: "Catalog listener unavailable for this request" } }, status,
          status === 405 ? { Allow: "POST, DELETE" } : undefined);
      }
      const decodedBody = decodeBase64ToBytes(responseFrame.bodyBase64, maxBodyBytes);
      const responseHeaders = new Headers(filterResponseHeaders(responseFrame.headers));
      applySecurityHeaders(responseHeaders);

      if (NULL_BODY_STATUSES.has(responseFrame.status)) {
        return new Response(null, { status: responseFrame.status, headers: responseHeaders });
      }

      return new Response(decodedBody, {
        status: responseFrame.status,
        headers: responseHeaders,
      });
    } catch (err) {
      if (err instanceof GatewayTimeoutError) {
        return jsonSecurityResponse(
          { error: { code: "GATEWAY_TIMEOUT", message: err.message } },
          504
        );
      }
      if (err instanceof RelayPayloadTooLargeError || err instanceof RelayProtocolError) {
        return jsonSecurityResponse(
          { error: { code: "BAD_GATEWAY", message: "Invalid response payload from local node" } },
          502
        );
      }
      if (err instanceof BadGatewayError) {
        return jsonSecurityResponse(
          { error: { code: "BAD_GATEWAY", message: err.message } },
          502
        );
      }
      return jsonSecurityResponse(
        { error: { code: "BAD_GATEWAY", message: "Relay failed to forward MCP request" } },
        502
      );
    }
  }

  private sendAndAwaitResponse(
    socket: RelayDurableSocket,
    frame: RelayMcpRequestFrame,
    timeoutMs: number
  ): Promise<RelayMcpResponseFrame> {
    return new Promise<RelayMcpResponseFrame>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(frame.id);
        reject(new GatewayTimeoutError());
      }, timeoutMs);

      this.pending.set(frame.id, { socket, resolve, reject, timer });

      try {
        socket.send(JSON.stringify(frame));
      } catch {
        clearTimeout(timer);
        this.pending.delete(frame.id);
        reject(new BadGatewayError("Failed to deliver MCP request to local HansOnHub node"));
      }
    });
  }

  private async handleTakeoverForward(request: Request): Promise<Response> {
    const liveSockets = this.getLiveDaemonSockets();
    const daemonSocket = liveSockets[liveSockets.length - 1];
    if (!daemonSocket) {
      return jsonSecurityResponse(
        { error: { code: "NODE_OFFLINE", message: "HansOnHub local node is offline" } },
        503
      );
    }

    let bodyJson: unknown;
    try {
      const bytes = await readBoundedBodyBytes(request, 64 * 1024, this.requestTimeoutMs);
      bodyJson = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      return jsonSecurityResponse(
        { error: { code: "BAD_REQUEST", message: "Invalid takeover request payload" } },
        400
      );
    }

    if (typeof bodyJson !== "object" || bodyJson === null || Array.isArray(bodyJson)) {
      return jsonSecurityResponse(
        { error: { code: "BAD_REQUEST", message: "Takeover request must be a JSON object" } },
        400
      );
    }

    const rec = bodyJson as Record<string, unknown>;
    if (
      typeof rec.profileId !== "string" ||
      rec.profileId.trim().length === 0 ||
      rec.profileId.length > 128 ||
      !isAllowedTakeoverAction(rec.action)
    ) {
      return jsonSecurityResponse(
        { error: { code: "VALIDATION_ERROR", message: "Valid profileId and takeover action are required" } },
        400
      );
    }

    if (rec.action === "vault_setup" && request.headers.get("x-hansonhub-internal-vault-setup") !== "1") {
      return jsonSecurityResponse({ error: { code: "FORBIDDEN", message: "Dedicated vault setup route required" } }, 403);
    }

    let payload: Record<string, unknown> | undefined;
    if (
      rec.payload !== undefined &&
      typeof rec.payload === "object" &&
      rec.payload !== null &&
      !Array.isArray(rec.payload)
    ) {
      payload = rec.payload as Record<string, unknown>;
    } else {
      const rest: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rec)) {
        if (k !== "profileId" && k !== "action" && v !== undefined) {
          rest[k] = v;
        }
      }
      if (Object.keys(rest).length > 0) {
        payload = rest;
      }
    }

    const frame: RelayTakeoverRequestFrame = {
      type: "takeover_request",
      id: crypto.randomUUID(),
      profileId: rec.profileId.trim(),
      action: rec.action,
      ...(payload ? { payload } : {}),
    };

    try {
      const response = await new Promise<RelayTakeoverResponseFrame>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pendingTakeover.delete(frame.id);
          reject(new GatewayTimeoutError());
        }, this.requestTimeoutMs);

        this.pendingTakeover.set(frame.id, { socket: daemonSocket, resolve, reject, timer });
        try {
          daemonSocket.send(JSON.stringify(frame));
        } catch {
          clearTimeout(timer);
          this.pendingTakeover.delete(frame.id);
          reject(new BadGatewayError("Failed to deliver takeover command to local HansOnHub node"));
        }
      });

      return jsonSecurityResponse(
        response.ok
          ? (response.data ?? { ok: true })
          : { error: response.error ?? { code: "TAKEOVER_FAILED", message: "Takeover command failed" } },
        response.status
      );
    } catch (err) {
      if (err instanceof GatewayTimeoutError) {
        return jsonSecurityResponse(
          { error: { code: "GATEWAY_TIMEOUT", message: err.message } },
          504
        );
      }
      return jsonSecurityResponse(
        { error: { code: "BAD_GATEWAY", message: err instanceof Error ? err.message : "Takeover relay failed" } },
        502
      );
    }
  }

  private failPendingForSocket(socket: RelayDurableSocket, message: string): void {
    for (const [id, entry] of this.pending.entries()) {
      if (entry.socket !== socket) {
        continue;
      }
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(new BadGatewayError(message));
    }
    for (const [id, entry] of this.pendingTakeover.entries()) {
      if (entry.socket !== socket) {
        continue;
      }
      clearTimeout(entry.timer);
      this.pendingTakeover.delete(id);
      entry.reject(new BadGatewayError(message));
    }
  }
}
