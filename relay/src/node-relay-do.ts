import {
  MIN_COMPATIBLE_PROTOCOL_VERSION,
  PROTOCOL_VERSION_HEADER,
} from "@hansonhub/contracts/protocol-version";
import {
  RELAY_BINARY_DEFLATE_CAPABILITY,
  RELAY_CATALOG_CAPABILITY_HEADER,
  RELAY_INTERNAL_TIER_HEADER,
  RELAY_REQUEST_TIMEOUT_MS,
  RELAY_TAKEOVER_WS_CAPABILITY,
  RELAY_TAKEOVER_WS_INPUT_CAPABILITY,
  RELAY_WS_HIBERNATION_PING,
  RELAY_WS_HIBERNATION_PONG,
  isAllowedMcpMethod,
  isBinaryRelayFrame,
  isCatalogListen,
  jsonSecurityResponse,
  normalizeRelayTier,
  parseRelayFrame,
  type RelayTier,
  type RelayTierLimits,
} from "./protocol";
import { handleBinaryRelayMessage } from "./do/binary-frames";
import {
  classifyMcpRequestMutability,
  computeEffectiveTierLimits,
  parseCapabilitiesHeader,
  readSocketAttachment,
} from "./do/helpers";
import { handleMcpForwardRequest, type McpForwardState } from "./do/mcp-forward";
import { handleTakeoverForwardRequest, type TakeoverForwardState } from "./do/takeover-forward";
import { DoTokenVerifier } from "./do/token-cache";
import {
  DEFAULT_DO_AUTH_CACHE_MAX_ENTRIES,
  DEFAULT_DO_AUTH_CACHE_TTL_MS,
  DEFAULT_MAX_IN_FLIGHT_TAKEOVER,
  DEFAULT_MAX_IN_FLIGHT_TAKEOVER_CONTROL,
  DEFAULT_RATE_LIMIT_WINDOW_MS,
  DEFAULT_SUPABASE_AUTH_TIMEOUT_MS,
  MAX_INBOUND_WS_FRAME_CHARS,
  NodeOfflineError,
  RELAY_PROTOCOL_CAPABILITIES_HEADER,
  RELAY_REQUEST_ID_HEADER,
  UnknownOutcomeError,
  WEBSOCKET_OPEN_READY_STATE,
  defaultCreateUpgradeResponse,
  defaultCreateWebSocketPair,
  type DoTokenVerifyResult,
  type NodeRelayDODeps,
  type PendingRelayRequest,
  type PendingTakeoverRequest,
  type RelayDurableObjectNamespace,
  type RelayDurableObjectState,
  type RelayDurableObjectStub,
  type RelayDurableSocket,
  type RelayEnv,
  type RelaySocketAttachment,
  type RelayWebSocketPair,
  type RelayWorkerEnv,
} from "./do/types";
import { ViewerStreamHub } from "./do/viewer-streams";

export {
  RELAY_PROTOCOL_CAPABILITIES_HEADER,
  RELAY_REQUEST_ID_HEADER,
  classifyMcpRequestMutability,
};
export type {
  DoTokenVerifyResult,
  NodeRelayDODeps,
  RelayDurableObjectNamespace,
  RelayDurableObjectState,
  RelayDurableObjectStub,
  RelayDurableSocket,
  RelayEnv,
  RelaySocketAttachment,
  RelayWebSocketPair,
  RelayWorkerEnv,
};

/**
 * Per-node zero-retention Durable Object using Cloudflare WebSocket Hibernation.
 * Enforces pure in-memory tier-aware fair-use quotas (sliding 60s request window,
 * concurrency cap, and payload size cap), monotonic connection generations with
 * stale-socket rejection, non-replayable `UNKNOWN_OUTCOME` semantics for mid-flight
 * mutating disconnects, and bounded positive-only DO token verification caching
 * without ever writing to `ctx.storage` or logging tokens, cookies, or payloads.
 */
export class NodeRelayDO {
  private readonly ctx: RelayDurableObjectState;
  private readonly createWebSocketPair: () => RelayWebSocketPair;
  private readonly createUpgradeResponse: (
    clientSocket: RelayDurableSocket,
    extraHeaders?: Record<string, string>
  ) => Response;
  private readonly requestTimeoutMs: number;
  private readonly overrideMaxInFlight: number | undefined;
  private readonly maxInFlightTakeover: number;
  private readonly maxInFlightTakeoverControl: number;
  private readonly overrideMaxRequestsPerMinute: number | undefined;
  private readonly overrideMaxBodyBytes: number | undefined;
  private readonly rateLimitWindowMs: number;
  private readonly now: () => number;
  private readonly pending = new Map<string, PendingRelayRequest>();
  private readonly pendingTakeover = new Map<string, PendingTakeoverRequest>();
  private readonly closingSockets = new WeakSet<RelayDurableSocket>();
  private readonly socketTiers = new WeakMap<RelayDurableSocket, RelayTier>();
  private readonly socketGenerations = new WeakMap<RelayDurableSocket, number>();
  private readonly socketProtocols = new WeakMap<
    RelayDurableSocket,
    { protocolVersion: number; capabilities: readonly string[] }
  >();
  private readonly catalogSockets = new WeakSet<RelayDurableSocket>();
  private readonly tokenVerifier: DoTokenVerifier;
  private readonly viewerHub: ViewerStreamHub;
  private currentGeneration = 0;
  private readonly requestTimestamps: number[] = [];
  private readonly mcpState: McpForwardState = { inFlightForwards: 0, catalogWaiters: 0 };
  private readonly takeoverState: TakeoverForwardState = {
    inFlightTakeover: 0,
    inFlightTakeoverControl: 0,
    inFlightChallengesList: 0,
  };

  constructor(ctx: RelayDurableObjectState, env: RelayWorkerEnv, deps?: NodeRelayDODeps) {
    this.ctx = ctx;
    this.createWebSocketPair = deps?.createWebSocketPair ?? defaultCreateWebSocketPair;
    this.createUpgradeResponse = deps?.createUpgradeResponse ?? defaultCreateUpgradeResponse;
    this.requestTimeoutMs = deps?.requestTimeoutMs ?? RELAY_REQUEST_TIMEOUT_MS;
    this.overrideMaxInFlight =
      deps?.maxInFlightForwards !== undefined ? Math.max(1, deps.maxInFlightForwards) : undefined;
    this.maxInFlightTakeover = Math.max(1, deps?.maxInFlightTakeover ?? DEFAULT_MAX_IN_FLIGHT_TAKEOVER);
    this.maxInFlightTakeoverControl = Math.max(
      1,
      deps?.maxInFlightTakeoverControl ?? DEFAULT_MAX_IN_FLIGHT_TAKEOVER_CONTROL
    );
    this.overrideMaxRequestsPerMinute =
      deps?.maxRequestsPerMinute !== undefined ? Math.max(1, deps.maxRequestsPerMinute) : undefined;
    this.overrideMaxBodyBytes =
      deps?.maxBodyBytes !== undefined ? Math.max(1, deps.maxBodyBytes) : undefined;
    this.rateLimitWindowMs = Math.max(1, deps?.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS);
    this.now = deps?.now ?? Date.now;

    this.tokenVerifier = new DoTokenVerifier({
      env,
      authCacheTtlMs: Math.max(1, deps?.authCacheTtlMs ?? DEFAULT_DO_AUTH_CACHE_TTL_MS),
      authCacheMaxEntries: Math.max(1, deps?.authCacheMaxEntries ?? DEFAULT_DO_AUTH_CACHE_MAX_ENTRIES),
      supabaseAuthTimeoutMs: Math.max(
        1,
        deps?.supabaseAuthTimeoutMs ?? DEFAULT_SUPABASE_AUTH_TIMEOUT_MS
      ),
      fetchImpl: deps?.fetchImpl,
      now: this.now,
    });

    this.viewerHub = new ViewerStreamHub({
      ctx: this.ctx,
      closingSockets: this.closingSockets,
      createWebSocketPair: this.createWebSocketPair,
      createUpgradeResponse: this.createUpgradeResponse,
      now: this.now,
      getActiveDaemonSocket: () => this.getActiveDaemonSocket(),
      supportsTakeoverWs: (ws) => this.supportsTakeoverWs(ws),
      supportsTakeoverWsInput: (ws) => this.supportsTakeoverWsInput(ws),
    });

    // Answer idle daemon keepalives ("hh:ping" -> "hh:pong") directly at Cloudflare's edge
    // without waking the hibernated Durable Object ($0 idle GB-s and 0 DO requests per device),
    // while keeping viewer "ping"/"pong" ordering probes inside webSocketMessage.
    if (typeof this.ctx.setWebSocketAutoResponse === "function") {
      const PairCtor = (
        globalThis as {
          WebSocketRequestResponsePair?: new (req: string, resp: string) => unknown;
        }
      ).WebSocketRequestResponsePair;
      if (typeof PairCtor === "function") {
        this.ctx.setWebSocketAutoResponse(
          new PairCtor(RELAY_WS_HIBERNATION_PING, RELAY_WS_HIBERNATION_PONG)
        );
      }
    }
  }

  public verifyNodeToken(
    nodeId: string,
    providedToken: string,
    options?: { forceRefresh?: boolean }
  ): Promise<DoTokenVerifyResult> {
    return this.tokenVerifier.verifyNodeToken(nodeId, providedToken, options);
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
      const activeSocket = liveSockets[liveSockets.length - 1];
      const extraHeaders: Record<string, string> = {};
      if (activeSocket) {
        const protocol = this.getSocketProtocolInfo(activeSocket);
        extraHeaders[PROTOCOL_VERSION_HEADER] = String(protocol.protocolVersion);
        if (protocol.capabilities.length > 0) {
          extraHeaders[RELAY_PROTOCOL_CAPABILITIES_HEADER] = protocol.capabilities.join(",");
        }
      }
      return jsonSecurityResponse(
        { online: liveSockets.length > 0, sockets: liveSockets.length },
        200,
        extraHeaders
      );
    }

    if (url.pathname === "/mcp") {
      if (!isAllowedMcpMethod(method) || (method === "GET" && !isCatalogListen(request.headers))) {
        return jsonSecurityResponse(
          { error: { code: "METHOD_NOT_ALLOWED", message: "Relay supports MCP POST and DELETE" } },
          405,
          { Allow: "POST, DELETE" }
        );
      }
      return handleMcpForwardRequest(
        {
          state: this.mcpState,
          requestTimestamps: this.requestTimestamps,
          rateLimitWindowMs: this.rateLimitWindowMs,
          requestTimeoutMs: this.requestTimeoutMs,
          pending: this.pending,
          catalogSockets: this.catalogSockets,
          now: this.now,
          getActiveDaemonSocket: () => this.getActiveDaemonSocket(),
          resolveTierLimits: (ws, tier) => this.resolveTierLimits(ws, tier),
          getSocketGeneration: (ws) => this.getSocketGeneration(ws),
          supportsBinaryDeflate: (ws) => this.supportsBinaryDeflate(ws),
        },
        request,
        method
      );
    }

    if (url.pathname === "/takeover") {
      if (method !== "POST") {
        return jsonSecurityResponse(
          { error: { code: "METHOD_NOT_ALLOWED", message: "POST required for /takeover" } },
          405,
          { Allow: "POST" }
        );
      }
      return handleTakeoverForwardRequest(
        {
          state: this.takeoverState,
          requestTimeoutMs: this.requestTimeoutMs,
          maxInFlightTakeover: this.maxInFlightTakeover,
          maxInFlightTakeoverControl: this.maxInFlightTakeoverControl,
          pendingTakeover: this.pendingTakeover,
          viewerHub: this.viewerHub,
          now: this.now,
          getActiveDaemonSocket: () => this.getActiveDaemonSocket(),
          getSocketGeneration: (ws) => this.getSocketGeneration(ws),
          supportsTakeoverWs: (ws) => this.supportsTakeoverWs(ws),
          supportsTakeoverWsInput: (ws) => this.supportsTakeoverWsInput(ws),
        },
        request
      );
    }

    if (url.pathname === "/takeover-stream") {
      if (method !== "GET") {
        return jsonSecurityResponse(
          { error: { code: "METHOD_NOT_ALLOWED", message: "GET required for /takeover-stream" } },
          405,
          { Allow: "GET" }
        );
      }
      return this.viewerHub.handleUpgrade(request, url);
    }

    return jsonSecurityResponse({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404);
  }

  public webSocketMessage(ws: RelayDurableSocket, message: string | ArrayBuffer): void {
    if (this.viewerHub.isViewerSocket(ws)) {
      this.viewerHub.handleMessage(ws, message);
      return;
    }
    const liveSockets = this.getLiveDaemonSockets();
    const activeGeneration = this.getActiveGeneration(liveSockets);
    const socketGeneration = this.getSocketGeneration(ws);
    const isStale =
      this.closingSockets.has(ws) ||
      (activeGeneration > 0 && socketGeneration < activeGeneration) ||
      (liveSockets.length > 0 && !liveSockets.includes(ws));

    if (isStale) {
      this.rejectStaleSocketFrame(ws, activeGeneration);
      return;
    }

    if (message instanceof ArrayBuffer && isBinaryRelayFrame(message)) {
      void handleBinaryRelayMessage(
        {
          pending: this.pending,
          pendingTakeover: this.pendingTakeover,
          now: this.now,
          getMaxBodyBytes: (socket) => this.resolveTierLimits(socket).maxBodyBytes,
          fanOutTakeoverFramePush: (profileId, packet) => this.viewerHub.fanOutFramePush(profileId, packet),
        },
        ws,
        message,
        socketGeneration
      );
      return;
    }

    const raw =
      typeof message === "string" ? message : new TextDecoder().decode(new Uint8Array(message));
    if (raw.length > MAX_INBOUND_WS_FRAME_CHARS) {
      return;
    }

    // Local/test fallback when Cloudflare's edge auto-response is not present.
    if (raw === RELAY_WS_HIBERNATION_PING) {
      try {
        ws.send(RELAY_WS_HIBERNATION_PONG);
      } catch {
        this.failPendingForSocket(ws, "Failed to write hibernation pong to local HansOnHub node");
      }
      return;
    }

    const frame = parseRelayFrame(raw);
    if (!frame) return;

    if (frame.type === "ping") {
      try {
        const caps = this.supportsBinaryDeflate(ws) ? this.getSocketProtocolInfo(ws).capabilities : [];
        ws.send(JSON.stringify({ type: "pong", ts: frame.ts, ...(caps.length ? { capabilities: caps } : {}) }));
      } catch {
        this.failPendingForSocket(ws, "Failed to write pong to local HansOnHub node");
      }
      return;
    }

    if (frame.type === "pong") return;

    if (frame.type === "mcp_response") {
      const pendingEntry = this.pending.get(frame.id);
      if (
        !pendingEntry ||
        pendingEntry.socket !== ws ||
        pendingEntry.connectionGeneration !== socketGeneration ||
        this.now() > pendingEntry.deadlineMs
      ) {
        return;
      }
      clearTimeout(pendingEntry.timer);
      this.pending.delete(frame.id);
      pendingEntry.resolve(frame);
      return;
    }

    if (frame.type === "takeover_stream_ended") {
      this.viewerHub.advanceGeneration(frame.profileId);
      this.viewerHub.closeViewers(frame.profileId, 1000, frame.reason ?? "Session ended");
      return;
    }

    if (frame.type === "takeover_response") {
      const pendingEntry = this.pendingTakeover.get(frame.id);
      if (
        !pendingEntry ||
        pendingEntry.socket !== ws ||
        pendingEntry.connectionGeneration !== socketGeneration ||
        this.now() > pendingEntry.deadlineMs
      ) {
        return;
      }
      clearTimeout(pendingEntry.timer);
      this.pendingTakeover.delete(frame.id);
      pendingEntry.resolve(frame);
    }
  }

  public webSocketClose(ws: RelayDurableSocket, code = 1000, reason = ""): void {
    this.closingSockets.add(ws);
    if (this.viewerHub.isViewerSocket(ws)) {
      this.viewerHub.handleSocketCleanup(ws);
      const safeCode = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
      try {
        ws.close(safeCode, reason);
      } catch {
        // Ignore close errors.
      }
      return;
    }
    // A delayed close from the superseded tunnel must not disconnect its replacement's viewers.
    if (!this.getLiveDaemonSockets().length) {
      this.viewerHub.closeViewers(undefined, 1012, "Node disconnected");
    }
    this.failPendingForSocket(ws, "Local HansOnHub node disconnected mid-request");
    const safeCode = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
    try {
      ws.close(safeCode, reason);
    } catch {
      // Ignore close errors if the socket is already terminated.
    }
  }

  public webSocketError(ws: RelayDurableSocket): void {
    this.closingSockets.add(ws);
    if (this.viewerHub.isViewerSocket(ws)) {
      this.viewerHub.handleSocketCleanup(ws);
      return;
    }
    if (!this.getLiveDaemonSockets().length) {
      this.viewerHub.closeViewers(undefined, 1011, "Node socket error");
    }
    this.failPendingForSocket(ws, "Local HansOnHub node socket error mid-request");
  }

  private getLiveDaemonSockets(): RelayDurableSocket[] {
    return this.ctx.getWebSockets().filter((ws) => {
      if (this.closingSockets.has(ws) || this.viewerHub.isViewerSocket(ws)) {
        return false;
      }
      return ws.readyState === undefined || ws.readyState === WEBSOCKET_OPEN_READY_STATE;
    });
  }

  private getActiveDaemonSocket(): RelayDurableSocket | undefined {
    const liveSockets = this.getLiveDaemonSockets();
    return liveSockets[liveSockets.length - 1];
  }

  private getSocketGeneration(daemonSocket: RelayDurableSocket): number {
    const cached = this.socketGenerations.get(daemonSocket);
    if (cached !== undefined) return cached;

    const attachment = readSocketAttachment(daemonSocket);
    const rawGen = attachment?.connectionGeneration;
    if (typeof rawGen === "number" && Number.isInteger(rawGen) && rawGen > 0) {
      this.socketGenerations.set(daemonSocket, rawGen);
      if (rawGen > this.currentGeneration) this.currentGeneration = rawGen;
      return rawGen;
    }
    return 0;
  }

  private getActiveGeneration(liveSockets = this.getLiveDaemonSockets()): number {
    let highest = this.currentGeneration;
    for (const ws of liveSockets) {
      const gen = this.getSocketGeneration(ws);
      if (gen > highest) highest = gen;
    }
    this.currentGeneration = highest;
    return highest;
  }

  private getSocketProtocolInfo(daemonSocket: RelayDurableSocket): {
    protocolVersion: number;
    capabilities: readonly string[];
  } {
    const cached = this.socketProtocols.get(daemonSocket);
    if (cached) return cached;
    const attachment = readSocketAttachment(daemonSocket);
    const rawVersion = attachment?.protocolVersion;
    const protocolVersion =
      typeof rawVersion === "number" && Number.isInteger(rawVersion) && rawVersion > 0
        ? rawVersion
        : MIN_COMPATIBLE_PROTOCOL_VERSION;
    const capabilities = Array.isArray(attachment?.capabilities)
      ? attachment.capabilities.filter((cap): cap is string => typeof cap === "string")
      : [];
    const info = { protocolVersion, capabilities };
    this.socketProtocols.set(daemonSocket, info);
    return info;
  }

  private supportsBinaryDeflate(ws: RelayDurableSocket): boolean {
    return this.getSocketProtocolInfo(ws).capabilities.includes(RELAY_BINARY_DEFLATE_CAPABILITY);
  }

  private supportsTakeoverWs(ws: RelayDurableSocket): boolean {
    return this.getSocketProtocolInfo(ws).capabilities.includes(RELAY_TAKEOVER_WS_CAPABILITY);
  }

  private supportsTakeoverWsInput(ws: RelayDurableSocket): boolean {
    return this.getSocketProtocolInfo(ws).capabilities.includes(RELAY_TAKEOVER_WS_INPUT_CAPABILITY);
  }

  private getActiveTier(daemonSocket: RelayDurableSocket): RelayTier {
    const cached = this.socketTiers.get(daemonSocket);
    if (cached) return cached;
    const attachment = readSocketAttachment(daemonSocket);
    if (attachment && "tier" in attachment) {
      const restored = normalizeRelayTier(attachment.tier);
      this.socketTiers.set(daemonSocket, restored);
      return restored;
    }
    return "free";
  }

  private resolveTierLimits(
    daemonSocket: RelayDurableSocket,
    verifiedRequestTier?: string | null
  ): RelayTierLimits {
    const tier =
      verifiedRequestTier && verifiedRequestTier.trim().length > 0
        ? normalizeRelayTier(verifiedRequestTier)
        : this.getActiveTier(daemonSocket);
    return computeEffectiveTierLimits(tier, {
      maxRequestsPerMinute: this.overrideMaxRequestsPerMinute,
      maxInFlight: this.overrideMaxInFlight,
      maxBodyBytes: this.overrideMaxBodyBytes,
    });
  }

  private rejectStaleSocketFrame(ws: RelayDurableSocket, activeGeneration: number): void {
    if (
      !this.closingSockets.has(ws) &&
      (ws.readyState === undefined || ws.readyState === WEBSOCKET_OPEN_READY_STATE)
    ) {
      try {
        ws.send(
          JSON.stringify({
            type: "error",
            code: "STALE_CONNECTION",
            message: "Connection superseded by a newer daemon generation",
            connectionGeneration: activeGeneration,
          })
        );
      } catch {
        // Ignore send errors on terminated stale sockets.
      }
    }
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
    const rawProtocolVersion = request.headers.get(PROTOCOL_VERSION_HEADER)?.trim() ?? "";
    const protocolVersion =
      /^\d+$/.test(rawProtocolVersion) && Number(rawProtocolVersion) > 0
        ? Number(rawProtocolVersion)
        : MIN_COMPATIBLE_PROTOCOL_VERSION;
    const capabilities = parseCapabilitiesHeader(
      request.headers.get(RELAY_PROTOCOL_CAPABILITIES_HEADER)
    );
    const catalogListen =
      request.headers.get(RELAY_CATALOG_CAPABILITY_HEADER) === "1" ||
      capabilities.includes("catalog_listen");

    // Advance generation strictly past any active/hibernated socket generation.
    const existingSockets = this.ctx.getWebSockets();
    let highestGeneration = this.getActiveGeneration();
    for (const existing of existingSockets) {
      const gen = this.getSocketGeneration(existing);
      if (gen > highestGeneration) highestGeneration = gen;
    }
    const nextGeneration = highestGeneration + 1;
    this.currentGeneration = nextGeneration;

    this.viewerHub.clearAllTickets();
    this.viewerHub.closeViewers(undefined, 1012, "Node reconnected");
    // Close any superseded daemon connection cleanly before registering the new tunnel.
    for (const existing of existingSockets) {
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
    this.socketGenerations.set(serverSocket, nextGeneration);
    this.socketProtocols.set(serverSocket, { protocolVersion, capabilities });
    if (catalogListen) this.catalogSockets.add(serverSocket);
    this.ctx.acceptWebSocket(serverSocket);

    const attachment: RelaySocketAttachment = {
      tier,
      connectionGeneration: nextGeneration,
      ...(catalogListen ? { catalogListen: true } : {}),
      ...(rawProtocolVersion.length > 0 ? { protocolVersion } : {}),
      ...(capabilities.length > 0 ? { capabilities } : {}),
    };
    try {
      serverSocket.serializeAttachment?.(attachment);
    } catch {
      // Fall back to in-memory maps when running on a mock socket without attachment support.
    }

    if (capabilities.includes(RELAY_BINARY_DEFLATE_CAPABILITY)) {
      try {
        serverSocket.send(JSON.stringify({ type: "pong", ts: 0, capabilities }));
      } catch {
        // Ignore if mock socket isn't ready for pre-upgrade writes; regular ping/pong also negotiates it.
      }
    }

    const upgradeHeaders: Record<string, string> = {
      [PROTOCOL_VERSION_HEADER]: String(protocolVersion),
    };
    if (capabilities.length > 0) {
      upgradeHeaders[RELAY_PROTOCOL_CAPABILITIES_HEADER] = capabilities.join(",");
    }
    return this.createUpgradeResponse(clientSocket, upgradeHeaders);
  }

  private failPendingForSocket(socket: RelayDurableSocket, message: string): void {
    for (const [id, entry] of this.pending.entries()) {
      if (entry.socket !== socket) continue;
      clearTimeout(entry.timer);
      this.pending.delete(id);
      if (entry.isMutating) {
        entry.reject(
          new UnknownOutcomeError(
            entry.requestId,
            `${message}; request outcome is unknown and must not be automatically replayed`
          )
        );
      } else {
        entry.reject(new NodeOfflineError(entry.requestId, message));
      }
    }
    for (const [id, entry] of this.pendingTakeover.entries()) {
      if (entry.socket !== socket) continue;
      clearTimeout(entry.timer);
      this.pendingTakeover.delete(id);
      if (entry.isMutating) {
        entry.reject(
          new UnknownOutcomeError(
            entry.requestId,
            `${message}; takeover outcome is unknown and must not be automatically replayed`
          )
        );
      } else {
        entry.reject(new NodeOfflineError(entry.requestId, message));
      }
    }
  }
}
