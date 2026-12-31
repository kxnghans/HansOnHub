import {
  MIN_COMPATIBLE_PROTOCOL_VERSION,
  PROTOCOL_VERSION_HEADER,
} from "@hansonhub/contracts/protocol-version";
import { callSupabaseRpc, resolveSupabaseConfig, type RelayFetchFn } from "./oauth";
import {
  RELAY_INTERNAL_TIER_HEADER,
  RELAY_CATALOG_CAPABILITY_HEADER,
  RELAY_BINARY_DEFLATE_CAPABILITY,
  RELAY_TAKEOVER_WS_CAPABILITY,
  RELAY_TAKEOVER_WS_INPUT_CAPABILITY,
  RELAY_CATALOG_NOTIFY_SSE,
  RELAY_CATALOG_IDLE_SSE,
  isCatalogListen,
  RELAY_MAX_BASE64_CHARS,
  RELAY_REQUEST_TIMEOUT_MS,
  RELAY_TIER_LIMITS,
  TakeoverFrameWindow,
  RelayPayloadTooLargeError,
  RelayProtocolError,
  RelayRequestTimeoutError,
  applySecurityHeaders,
  decodeBase64ToBytes,
  decodeBinaryRelayFrame,
  encodeBinaryRelayFrame,
  encodeBytesToBase64,
  filterRequestHeaders,
  filterResponseHeaders,
  isAllowedMcpMethod,
  isAllowedTakeoverAction,
  isBinaryRelayFrame,
  isStringRecord,
  jsonSecurityResponse,
  normalizeRelayTier,
  parseRelayFrame,
  parseTakeoverMotionEvent,
  peekBinaryRelayHeader,
  readBoundedBodyBytes,
  sha256Hex,
  type RelayMcpMethod,
  type RelayMcpRequestFrame,
  type RelayMcpResponseFrame,
  type RelayTakeoverAction,
  type RelayTakeoverRequestFrame,
  type RelayTakeoverResponseFrame,
  type RelayTier,
  type RelayTierLimits,
} from "./protocol";

/** Header carrying negotiated comma-separated protocol capabilities across Worker <-> DO. */
export const RELAY_PROTOCOL_CAPABILITIES_HEADER = "x-hansonhub-protocol-capabilities";

/** Header exposing the correlation requestId on relay error responses. */
export const RELAY_REQUEST_ID_HEADER = "x-hansonhub-request-id";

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
  /** Preferred Supabase server secret key (`sb_secret_*`). */
  SUPABASE_SECRET_KEY?: string;
  /** Backwards-compatible legacy Supabase service role key. */
  SUPABASE_SERVICE_ROLE_KEY?: string;
  RELAY_AUTH_SECRET?: string;
  RELAY_ALLOWED_NODE_ID?: string;
  OAUTH_AUTHORIZATION_ENDPOINT?: string;
  RELAY_CATALOG_NOTIFICATIONS?: string;
}

/** Alias used by Hono bindings (`new Hono<{ Bindings: RelayEnv }>()`). */
export type RelayEnv = RelayWorkerEnv;

export interface RelayWebSocketPair {
  readonly 0: RelayDurableSocket;
  readonly 1: RelayDurableSocket;
}

/** Ephemeral per-socket metadata persisted solely via WebSocket Hibernation attachment. */
export interface RelaySocketAttachment {
  readonly tier: RelayTier;
  readonly connectionGeneration: number;
  readonly catalogListen?: boolean;
  readonly protocolVersion?: number;
  readonly capabilities?: readonly string[];
}

export type DoTokenVerifyResult =
  | { readonly ok: true; readonly relayTier: RelayTier; readonly cached: boolean }
  | { readonly ok: false; readonly status: 401; readonly code: "UNAUTHORIZED"; readonly message: string }
  | {
      readonly ok: false;
      readonly status: 503;
      readonly code: "RELAY_AUTH_UNAVAILABLE" | "RELAY_MISCONFIGURED";
      readonly message: string;
    };

export interface NodeRelayDODeps {
  createWebSocketPair?: () => RelayWebSocketPair;
  createUpgradeResponse?: (
    clientSocket: RelayDurableSocket,
    extraHeaders?: Record<string, string>
  ) => Response;
  requestTimeoutMs?: number;
  maxInFlightForwards?: number;
  maxInFlightTakeover?: number;
  maxInFlightTakeoverControl?: number;
  maxRequestsPerMinute?: number;
  maxBodyBytes?: number;
  rateLimitWindowMs?: number;
  authCacheTtlMs?: number;
  authCacheMaxEntries?: number;
  supabaseAuthTimeoutMs?: number;
  fetchImpl?: RelayFetchFn;
  now?: () => number;
}

interface CloudflareUpgradeResponseInit extends ResponseInit {
  webSocket: RelayDurableSocket;
}

interface ResolvedMcpResponse extends RelayMcpResponseFrame {
  rawBodyBytes?: Uint8Array<ArrayBuffer>;
}

interface PendingRelayRequest {
  socket: RelayDurableSocket;
  requestId: string;
  deadlineMs: number;
  maxBodyBytes: number;
  isMutating: boolean;
  connectionGeneration: number;
  resolve: (frame: ResolvedMcpResponse) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingTakeoverRequest {
  socket: RelayDurableSocket;
  requestId: string;
  deadlineMs: number;
  isMutating: boolean;
  connectionGeneration: number;
  resolve: (frame: RelayTakeoverResponseFrame) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface CachedDoNodeToken {
  readonly relayTier: RelayTier;
  readonly expiresAtMs: number;
}

/** Outbound MCP request wire frame augmented with non-breaking delivery metadata. */
interface TaggedRelayMcpRequestFrame extends RelayMcpRequestFrame {
  requestId: string;
  deadlineMs: number;
  connectionGeneration: number;
}

/** Outbound takeover request wire frame augmented with non-breaking delivery metadata. */
interface TaggedRelayTakeoverRequestFrame extends RelayTakeoverRequestFrame {
  requestId: string;
  deadlineMs: number;
  ttlMs: number;
  connectionGeneration: number;
}

const MAX_INBOUND_WS_FRAME_CHARS = RELAY_MAX_BASE64_CHARS + 64 * 1024;
const WEBSOCKET_OPEN_READY_STATE = 1;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_DO_AUTH_CACHE_TTL_MS = 60_000;
const DEFAULT_DO_AUTH_CACHE_MAX_ENTRIES = 500;
const DEFAULT_SUPABASE_AUTH_TIMEOUT_MS = 4_000;
const DEFAULT_MAX_IN_FLIGHT_TAKEOVER = 4;
const DEFAULT_MAX_IN_FLIGHT_TAKEOVER_CONTROL = 2;
const NULL_BODY_STATUSES = new Set([204, 205, 304]);

const TAKEOVER_CONTROL_ACTIONS = new Set<RelayTakeoverAction>([
  "stop",
  "resume",
  "set_mode",
  "take_control",
  "release_control",
]);

const NON_MUTATING_JSONRPC_METHODS = new Set([
  "initialize",
  "notifications/initialized",
  "ping",
  "tools/list",
  "resources/list",
  "resources/templates/list",
  "prompts/list",
]);

const NON_MUTATING_TAKEOVER_ACTIONS = new Set<RelayTakeoverAction>([
  "frame",
  "review_screenshot",
  "challenges_list",
  "set_bandwidth",
]);

const READ_ONLY_TOOL_NAME_PATTERN =
  /^(?:health|status|list|get|read|inspect|observe|snapshot|screenshot|find|query)(?:[_-]|$)/i;
const MUTATING_TOOL_NAME_PATTERN =
  /(?:^|[_-])(?:interact|click|type|fill|submit|write|delete|remove|update|create|navigate|exec|eval|evaluate|run|approve|reject|respond|cancel|autofill|login|upload|press|select|toggle|scroll|drag|send|post|patch|put|set|vault|setup)(?:[_-]|$)/i;

class GatewayTimeoutError extends Error {
  public readonly requestId: string;

  constructor(requestId: string) {
    super("Local HansOnHub node did not respond within the relay timeout");
    this.name = "GatewayTimeoutError";
    this.requestId = requestId;
  }
}

class UnknownOutcomeError extends Error {
  public readonly requestId: string;

  constructor(requestId: string, message: string) {
    super(message);
    this.name = "UnknownOutcomeError";
    this.requestId = requestId;
  }
}

class NodeOfflineError extends Error {
  public readonly requestId: string;

  constructor(requestId: string, message: string) {
    super(message);
    this.name = "NodeOfflineError";
    this.requestId = requestId;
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

function defaultCreateUpgradeResponse(
  clientSocket: RelayDurableSocket,
  extraHeaders?: Record<string, string>
): Response {
  const init: CloudflareUpgradeResponseInit = {
    status: 101,
    webSocket: clientSocket,
    ...(extraHeaders ? { headers: extraHeaders } : {}),
  };
  return new Response(null, init as ResponseInit);
}

function parseCapabilitiesHeader(rawHeader: string | null): string[] {
  if (!rawHeader) return [];
  const caps = new Set<string>();
  for (const part of rawHeader.split(",")) {
    const trimmed = part.trim();
    if (trimmed.length > 0 && trimmed.length <= 64) {
      caps.add(trimmed);
    }
  }
  return [...caps].sort();
}

function isMutatingJsonRpcMessage(message: unknown): boolean {
  if (typeof message !== "object" || message === null || Array.isArray(message)) {
    return true;
  }
  const record = message as Record<string, unknown>;
  const method = typeof record.method === "string" ? record.method.trim() : "";
  if (method.length === 0) {
    return true;
  }
  if (NON_MUTATING_JSONRPC_METHODS.has(method)) {
    return false;
  }
  if (method === "tools/call") {
    const params =
      typeof record.params === "object" && record.params !== null && !Array.isArray(record.params)
        ? (record.params as Record<string, unknown>)
        : null;
    const toolName = typeof params?.name === "string" ? params.name.trim() : "";
    if (
      toolName.length > 0 &&
      READ_ONLY_TOOL_NAME_PATTERN.test(toolName) &&
      !MUTATING_TOOL_NAME_PATTERN.test(toolName)
    ) {
      return false;
    }
    return true;
  }
  // Fail safe: unknown methods are treated as potentially mutating so callers do not blindly replay.
  return true;
}

/**
 * Classify whether an MCP HTTP request may mutate remote browser/session state.
 * Unknown or unparseable POST payloads conservatively classify as mutating.
 */
export function classifyMcpRequestMutability(
  method: RelayMcpMethod,
  bodyBytes: Uint8Array | null
): boolean {
  if (method === "GET") {
    return false;
  }
  if (method === "DELETE") {
    return true;
  }
  if (!bodyBytes || bodyBytes.byteLength === 0) {
    return true;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bodyBytes));
    if (Array.isArray(parsed)) {
      return parsed.length === 0 || parsed.some((entry) => isMutatingJsonRpcMessage(entry));
    }
    return isMutatingJsonRpcMessage(parsed);
  } catch {
    return true;
  }
}

function parseVerifyNodeTokenPayload(
  payload: unknown
): { authorized: boolean; relayTier: RelayTier } | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return null;
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.authorized !== "boolean") {
    return null;
  }
  return {
    authorized: record.authorized,
    relayTier: normalizeRelayTier(record.relay_tier),
  };
}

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
  private readonly env: RelayWorkerEnv;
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
  private readonly authCacheTtlMs: number;
  private readonly authCacheMaxEntries: number;
  private readonly supabaseAuthTimeoutMs: number;
  private readonly fetchImpl: RelayFetchFn | undefined;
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
  private readonly viewerStates = new WeakMap<
    RelayDurableSocket,
    { profileId: string; frames: TakeoverFrameWindow; lastRttSentAt: number }
  >();
  private readonly viewerStreamTickets = new Map<
    string,
    { profileId: string; streamGen: number; expiresAt: number }
  >();
  private readonly viewerStreamGenerations = new Map<string, number>();
  private readonly tokenCache = new Map<string, CachedDoNodeToken>();
  private currentGeneration = 0;
  private catalogWaiters = 0;
  private readonly requestTimestamps: number[] = [];
  private inFlightForwards = 0;
  private inFlightTakeover = 0;
  private inFlightTakeoverControl = 0;
  private inFlightChallengesList = 0;

  constructor(ctx: RelayDurableObjectState, env: RelayWorkerEnv, deps?: NodeRelayDODeps) {
    this.ctx = ctx;
    this.env = env;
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
    this.authCacheTtlMs = Math.max(1, deps?.authCacheTtlMs ?? DEFAULT_DO_AUTH_CACHE_TTL_MS);
    this.authCacheMaxEntries = Math.max(
      1,
      deps?.authCacheMaxEntries ?? DEFAULT_DO_AUTH_CACHE_MAX_ENTRIES
    );
    this.supabaseAuthTimeoutMs = Math.max(
      1,
      deps?.supabaseAuthTimeoutMs ?? DEFAULT_SUPABASE_AUTH_TIMEOUT_MS
    );
    this.fetchImpl = deps?.fetchImpl;
    this.now = deps?.now ?? Date.now;
  }

  /**
   * Verify a per-node daemon token using a bounded 60s positive-only in-memory cache.
   * Negative matches and revocations immediately evict any cached entry; Supabase errors
   * always fail closed with `503 RELAY_AUTH_UNAVAILABLE`.
   * Zero-retention: only SHA-256 hex digests are held in memory, never raw tokens.
   */
  public async verifyNodeToken(
    nodeId: string,
    providedToken: string,
    options?: { forceRefresh?: boolean }
  ): Promise<DoTokenVerifyResult> {
    const trimmed = providedToken.trim();
    if (trimmed.length === 0) {
      return {
        ok: false,
        status: 401,
        code: "UNAUTHORIZED",
        message: "Valid relay authentication secret required",
      };
    }

    const supabase = resolveSupabaseConfig(this.env);
    if (!supabase.ok) {
      return {
        ok: false,
        status: 503,
        code: "RELAY_MISCONFIGURED",
        message: supabase.message,
      };
    }

    const tokenHash = await sha256Hex(trimmed);
    const cacheKey = `${nodeId}:${tokenHash}`;
    const nowMs = this.now();

    if (!options?.forceRefresh) {
      const cached = this.getCachedToken(cacheKey, nowMs);
      if (cached) {
        return { ok: true, relayTier: cached.relayTier, cached: true };
      }
    }

    const rpcResult = await callSupabaseRpc(
      supabase.origin,
      supabase.serviceRoleKey,
      "verify_node_relay_token",
      {
        p_node_id: nodeId,
        p_token_hash: tokenHash,
      },
      this.supabaseAuthTimeoutMs,
      this.fetchImpl
    );

    if (!rpcResult.ok) {
      // Fail closed on Supabase outage/timeout without serving stale cached authorization.
      return {
        ok: false,
        status: 503,
        code: "RELAY_AUTH_UNAVAILABLE",
        message:
          rpcResult.reason === "network_error"
            ? "Relay credential verification timed out or failed"
            : "Unable to verify node relay credentials",
      };
    }

    const parsed = parseVerifyNodeTokenPayload(rpcResult.payload);
    if (!parsed) {
      return {
        ok: false,
        status: 503,
        code: "RELAY_AUTH_UNAVAILABLE",
        message: "Invalid response from relay credential verifier",
      };
    }

    if (!parsed.authorized) {
      // Immediately evict any previously cached positive entry upon revocation/failure.
      this.tokenCache.delete(cacheKey);
      return {
        ok: false,
        status: 401,
        code: "UNAUTHORIZED",
        message: "Valid relay authentication secret required",
      };
    }

    this.setCachedToken(cacheKey, parsed.relayTier, this.now());
    return { ok: true, relayTier: parsed.relayTier, cached: false };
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

    if (url.pathname === "/takeover-stream") {
      if (method !== "GET") {
        return jsonSecurityResponse(
          { error: { code: "METHOD_NOT_ALLOWED", message: "GET required for /takeover-stream" } },
          405,
          { Allow: "GET" }
        );
      }
      return this.handleViewerStreamUpgrade(request, url);
    }

    return jsonSecurityResponse({ error: { code: "NOT_FOUND", message: "Route not found" } }, 404);
  }

  private isViewerSocket(ws: RelayDurableSocket): boolean {
    if (this.viewerStates.has(ws)) return true;
    const att = this.readAttachment(ws);
    return att?.role === "viewer" && typeof att.profileId === "string";
  }

  private getViewerState(ws: RelayDurableSocket): {
    profileId: string;
    frames: TakeoverFrameWindow;
    lastRttSentAt: number;
  } | null {
    const existing = this.viewerStates.get(ws);
    if (existing) return existing;
    const att = this.readAttachment(ws);
    if (att?.role === "viewer" && typeof att.profileId === "string" && att.profileId.length > 0) {
      const hydrated = {
        profileId: att.profileId,
        frames: new TakeoverFrameWindow(),
        lastRttSentAt: 0,
      };
      this.viewerStates.set(ws, hydrated);
      return hydrated;
    }
    return null;
  }

  private getLiveViewerSockets(profileId?: string): RelayDurableSocket[] {
    return this.ctx.getWebSockets(profileId ?? "viewer").filter((ws) => {
      if (this.closingSockets.has(ws)) return false;
      if (ws.readyState !== undefined && ws.readyState !== WEBSOCKET_OPEN_READY_STATE) return false;
      const state = this.getViewerState(ws);
      if (!state) return false;
      return profileId === undefined || state.profileId === profileId;
    });
  }

  private advanceViewerStreamGeneration(profileId: string): number {
    const next = (this.viewerStreamGenerations.get(profileId) ?? 0) + 1;
    this.viewerStreamGenerations.set(profileId, next);
    for (const [key, entry] of this.viewerStreamTickets.entries()) {
      if (entry.profileId === profileId) {
        this.viewerStreamTickets.delete(key);
      }
    }
    return next;
  }

  private issueViewerStreamTicket(profileId: string, streamGen: number): string {
    const now = this.now();
    for (const [key, entry] of this.viewerStreamTickets.entries()) {
      if (entry.expiresAt <= now) this.viewerStreamTickets.delete(key);
    }
    while (this.viewerStreamTickets.size >= 64) {
      const oldest = this.viewerStreamTickets.keys().next().value;
      if (oldest === undefined) break;
      this.viewerStreamTickets.delete(oldest);
    }
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const ticket = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    this.viewerStreamTickets.set(ticket, { profileId, streamGen, expiresAt: now + 30_000 });
    return ticket;
  }

  private consumeViewerStreamTicket(ticket: string): { profileId: string; streamGen: number } | null {
    const now = this.now();
    const entry = this.viewerStreamTickets.get(ticket);
    if (!entry) return null;
    this.viewerStreamTickets.delete(ticket);
    if (entry.expiresAt <= now) return null;
    const currentGen = this.viewerStreamGenerations.get(entry.profileId) ?? 0;
    if (entry.streamGen !== currentGen) return null;
    return { profileId: entry.profileId, streamGen: entry.streamGen };
  }

  private notifyNodeTakeoverSubscribe(profileId: string, active: boolean, rttMs?: number): void {
    const liveDaemons = this.getLiveDaemonSockets();
    const daemonSocket = liveDaemons[liveDaemons.length - 1];
    if (!daemonSocket || !this.supportsTakeoverWs(daemonSocket)) return;
    try {
      daemonSocket.send(
        JSON.stringify({
          type: "takeover_subscribe",
          profileId,
          active,
          ...(rttMs !== undefined ? { rttMs } : {}),
        }),
      );
    } catch {
      // Ignore send failure on disconnecting daemon socket.
    }
  }

  private closeViewerSockets(profileId?: string, code = 1000, reason = "Stream ended"): void {
    for (const viewer of this.getLiveViewerSockets(profileId)) {
      this.closingSockets.add(viewer);
      const state = this.viewerStates.get(viewer);
      state?.frames.clear();
      try {
        viewer.close(code, reason);
      } catch {
        // Ignore already-closed viewer socket.
      }
    }
  }

  private handleViewerStreamUpgrade(request: Request, url: URL): Response {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return jsonSecurityResponse(
        { error: { code: "UPGRADE_REQUIRED", message: "WebSocket upgrade required" } },
        426,
        { Upgrade: "websocket" },
      );
    }
    const ticket = url.searchParams.get("ticket")?.trim() ?? "";
    const verified = ticket ? this.consumeViewerStreamTicket(ticket) : null;
    if (!verified) {
      return jsonSecurityResponse(
        { error: { code: "UNAUTHORIZED", message: "Invalid or expired stream ticket" } },
        401,
      );
    }
    const liveDaemons = this.getLiveDaemonSockets();
    const daemonSocket = liveDaemons[liveDaemons.length - 1];
    if (!daemonSocket || !this.supportsTakeoverWs(daemonSocket)) {
      return jsonSecurityResponse(
        { error: { code: "NODE_OFFLINE", message: "Streaming node unavailable" } },
        503,
      );
    }
    if (this.getLiveViewerSockets().length >= 8) {
      return jsonSecurityResponse(
        { error: { code: "RELAY_BUSY", message: "Too many concurrent stream viewers for this node" } },
        429,
      );
    }
    const pair = this.createWebSocketPair();
    const client = pair[0];
    const server = pair[1];
    this.ctx.acceptWebSocket(server, ["viewer", verified.profileId]);
    server.serializeAttachment?.({ role: "viewer", profileId: verified.profileId });
    this.viewerStates.set(server, {
      profileId: verified.profileId,
      frames: new TakeoverFrameWindow(),
      lastRttSentAt: 0,
    });
    this.notifyNodeTakeoverSubscribe(verified.profileId, true);
    return this.createUpgradeResponse(client);
  }

  private handleViewerMessage(ws: RelayDurableSocket, message: string | ArrayBuffer): void {
    if (this.closingSockets.has(ws)) return;
    const state = this.getViewerState(ws);
    if (!state) return;
    if (message === "ping") {
      try { ws.send("pong"); } catch { /* The viewer bounds its own probe. */ }
      return;
    }
    if ((typeof message === "string" ? message.length : message.byteLength) > 512) return;
    const raw = typeof message === "string" ? message : new TextDecoder().decode(new Uint8Array(message));
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    if (!parsed || typeof parsed !== "object") {
      return;
    }
    const rec = parsed as Record<string, unknown>;
    if (rec.type === "input") {
      const event = parseTakeoverMotionEvent(rec.event);
      if (!event) return;
      const liveDaemons = this.getLiveDaemonSockets();
      const daemonSocket = liveDaemons[liveDaemons.length - 1];
      if (!daemonSocket || !this.supportsTakeoverWsInput(daemonSocket)) return;
      const lockId =
        typeof rec.lockId === "string" && rec.lockId.length > 0 && rec.lockId.length <= 128
          ? rec.lockId
          : undefined;
      const sessionId =
        typeof rec.sessionId === "string" && rec.sessionId.length > 0 && rec.sessionId.length <= 128
          ? rec.sessionId
          : undefined;
      try {
        daemonSocket.send(
          JSON.stringify({
            type: "takeover_input",
            profileId: state.profileId,
            ...(lockId ? { lockId } : {}),
            ...(sessionId ? { sessionId } : {}),
            event,
          }),
        );
      } catch {
        // Ignore send failure on disconnecting daemon socket.
      }
      return;
    }
    if (rec.type !== "ack") {
      return;
    }
    const now = this.now();
    const rttMs = state.frames.ack(now, packet => ws.send(packet));
    if (rttMs !== undefined && now - state.lastRttSentAt >= 2_000) {
      state.lastRttSentAt = now;
      this.notifyNodeTakeoverSubscribe(state.profileId, true, Math.min(60_000, rttMs));
    }
  }

  private fanOutTakeoverFramePush(profileId: string, packet: ArrayBuffer): void {
    const viewers = this.getLiveViewerSockets(profileId);
    if (viewers.length === 0) {
      this.notifyNodeTakeoverSubscribe(profileId, false);
      return;
    }
    const now = this.now();
    for (const viewer of viewers) {
      this.getViewerState(viewer)?.frames.push(packet, now, bytes => viewer.send(bytes));
    }
  }

  /**
   * Handle inbound WebSocket messages from the hibernatable local daemon socket.
   * Rejects frames from superseded/stale connection generations (`STALE_CONNECTION`),
   * replies to keepalive pings, and resolves matching in-flight MCP/takeover requests.
   */
  public webSocketMessage(ws: RelayDurableSocket, message: string | ArrayBuffer): void {
    if (this.isViewerSocket(ws)) {
      this.handleViewerMessage(ws, message);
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
      void this.handleBinaryWebSocketMessage(ws, message, socketGeneration);
      return;
    }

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
        const caps = this.supportsBinaryDeflate(ws) ? this.getSocketProtocolInfo(ws).capabilities : [];
        ws.send(JSON.stringify({ type: "pong", ts: frame.ts, ...(caps.length ? { capabilities: caps } : {}) }));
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
      if (
        !pendingEntry ||
        pendingEntry.socket !== ws ||
        pendingEntry.connectionGeneration !== socketGeneration
      ) {
        return;
      }
      if (this.now() > pendingEntry.deadlineMs) {
        return;
      }
      clearTimeout(pendingEntry.timer);
      this.pending.delete(frame.id);
      pendingEntry.resolve(frame);
      return;
    }

    if (frame.type === "takeover_stream_ended") {
      this.advanceViewerStreamGeneration(frame.profileId);
      this.closeViewerSockets(frame.profileId, 1000, frame.reason ?? "Session ended");
      return;
    }

    if (frame.type === "takeover_response") {
      const pendingEntry = this.pendingTakeover.get(frame.id);
      if (
        !pendingEntry ||
        pendingEntry.socket !== ws ||
        pendingEntry.connectionGeneration !== socketGeneration
      ) {
        return;
      }
      if (this.now() > pendingEntry.deadlineMs) {
        return;
      }
      clearTimeout(pendingEntry.timer);
      this.pendingTakeover.delete(frame.id);
      pendingEntry.resolve(frame);
    }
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

  private async handleBinaryWebSocketMessage(
    ws: RelayDurableSocket,
    message: ArrayBuffer,
    socketGeneration: number
  ): Promise<void> {
    const peeked = peekBinaryRelayHeader(message);
    if (!peeked) return;
    const peekType = peeked.type;
    if (
      peekType === "takeover_frame_push" &&
      typeof peeked.profileId === "string" &&
      peeked.profileId.length > 0 &&
      peeked.profileId.length <= 128
    ) {
      // Zero-copy pass-through of pre-framed binary JPEG/WebP push packet to ready viewers.
      this.fanOutTakeoverFramePush(peeked.profileId, message);
      return;
    }
    const peekId =
      typeof peeked.id === "string" && peeked.id.length > 0 && peeked.id.length <= 128 ? peeked.id : null;
    if (!peekId) return;

    const matchedMcp = peekType === "mcp_response" ? this.pending.get(peekId) : undefined;
    const matchedTakeover = peekType === "takeover_response" ? this.pendingTakeover.get(peekId) : undefined;
    // Ignore unsolicited and stale frames before allocating a decompression stream.
    // The pending request is checked again after the asynchronous decode below.
    const matched = matchedMcp ?? matchedTakeover;
    if (!matched || matched.socket !== ws || matched.connectionGeneration !== socketGeneration) return;
    const effectiveMaxBodyBytes = matchedMcp?.maxBodyBytes ?? this.resolveTierLimits(ws).maxBodyBytes;

    let decoded: Awaited<ReturnType<typeof decodeBinaryRelayFrame>>;
    try {
      decoded = await decodeBinaryRelayFrame(message, effectiveMaxBodyBytes);
    } catch (err) {
      if (
        matchedMcp &&
        matchedMcp.socket === ws &&
        matchedMcp.connectionGeneration === socketGeneration &&
        this.pending.get(peekId) === matchedMcp &&
        err instanceof RelayPayloadTooLargeError
      ) {
        clearTimeout(matchedMcp.timer);
        this.pending.delete(peekId);
        matchedMcp.reject(err);
      } else if (
        matchedTakeover &&
        matchedTakeover.socket === ws &&
        matchedTakeover.connectionGeneration === socketGeneration &&
        this.pendingTakeover.get(peekId) === matchedTakeover &&
        err instanceof RelayPayloadTooLargeError
      ) {
        clearTimeout(matchedTakeover.timer);
        this.pendingTakeover.delete(peekId);
        matchedTakeover.reject(err);
      }
      return;
    }
    if (!decoded) return;
    const { header, body } = decoded;
    const frameType = header.type;
    const id = typeof header.id === "string" && header.id.length > 0 && header.id.length <= 128 ? header.id : null;
    const status =
      typeof header.status === "number" && Number.isInteger(header.status) && header.status >= 100 && header.status <= 599
        ? header.status
        : null;
    if (!id || status === null) return;

    if (frameType === "mcp_response") {
      const pendingEntry = this.pending.get(id);
      if (!pendingEntry || pendingEntry.socket !== ws || pendingEntry.connectionGeneration !== socketGeneration) {
        return;
      }
      if (this.now() > pendingEntry.deadlineMs) return;
      if (!isStringRecord(header.headers)) return;
      clearTimeout(pendingEntry.timer);
      this.pending.delete(id);
      pendingEntry.resolve({
        type: "mcp_response",
        id,
        status,
        headers: filterResponseHeaders(header.headers),
        bodyBase64: "",
        rawBodyBytes: body,
      });
      return;
    }

    if (frameType === "takeover_response" && typeof header.ok === "boolean") {
      const pendingEntry = this.pendingTakeover.get(id);
      if (!pendingEntry || pendingEntry.socket !== ws || pendingEntry.connectionGeneration !== socketGeneration) {
        return;
      }
      if (this.now() > pendingEntry.deadlineMs) return;
      let data: unknown;
      if (body.byteLength > 0) {
        try {
          data = JSON.parse(new TextDecoder().decode(body));
        } catch {
          return;
        }
      }
      const errObj =
        typeof header.error === "object" &&
        header.error !== null &&
        !Array.isArray(header.error) &&
        typeof (header.error as Record<string, unknown>).code === "string" &&
        typeof (header.error as Record<string, unknown>).message === "string"
          ? {
              code: (header.error as { code: string }).code,
              message: (header.error as { message: string }).message,
            }
          : undefined;
      clearTimeout(pendingEntry.timer);
      this.pendingTakeover.delete(id);
      pendingEntry.resolve({
        type: "takeover_response",
        id,
        status,
        ok: header.ok,
        ...(data !== undefined ? { data } : {}),
        ...(errObj ? { error: errObj } : {}),
      });
    }
  }

  /**
   * Invoked by Cloudflare WebSocket Hibernation when the daemon socket closes
   * (runtime passes `(ws, code, reason, wasClean)`). Acknowledges the peer close
   * frame so clean disconnects do not surface as abnormal 1006 closures.
   */
  public webSocketClose(ws: RelayDurableSocket, code = 1000, reason = ""): void {
    this.closingSockets.add(ws);
    if (this.isViewerSocket(ws)) {
      const state = this.getViewerState(ws);
      if (state) {
        state.frames.clear();
        if (this.getLiveViewerSockets(state.profileId).length === 0) {
          this.notifyNodeTakeoverSubscribe(state.profileId, false);
        }
      }
      const safeCode = code === 1000 || (code >= 3000 && code <= 4999) ? code : 1000;
      try {
        ws.close(safeCode, reason);
      } catch {
        // Ignore close errors.
      }
      return;
    }
    // A delayed close from the superseded tunnel must not disconnect its replacement's viewers.
    if (!this.getLiveDaemonSockets().length) this.closeViewerSockets(undefined, 1012, "Node disconnected");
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
    if (this.isViewerSocket(ws)) {
      const state = this.getViewerState(ws);
      if (state) {
        state.frames.clear();
        if (this.getLiveViewerSockets(state.profileId).length === 0) {
          this.notifyNodeTakeoverSubscribe(state.profileId, false);
        }
      }
      return;
    }
    if (!this.getLiveDaemonSockets().length) this.closeViewerSockets(undefined, 1011, "Node socket error");
    this.failPendingForSocket(ws, "Local HansOnHub node socket error mid-request");
  }

  private getCachedToken(cacheKey: string, nowMs: number): CachedDoNodeToken | null {
    const entry = this.tokenCache.get(cacheKey);
    if (!entry) {
      return null;
    }
    if (entry.expiresAtMs <= nowMs) {
      this.tokenCache.delete(cacheKey);
      return null;
    }
    return entry;
  }

  private setCachedToken(cacheKey: string, relayTier: RelayTier, nowMs: number): void {
    for (const [key, entry] of this.tokenCache.entries()) {
      if (entry.expiresAtMs <= nowMs) {
        this.tokenCache.delete(key);
      }
    }
    while (this.tokenCache.size >= this.authCacheMaxEntries) {
      const oldestKey = this.tokenCache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.tokenCache.delete(oldestKey);
    }
    this.tokenCache.set(cacheKey, {
      relayTier,
      expiresAtMs: nowMs + this.authCacheTtlMs,
    });
  }

  private rejectStaleSocketFrame(ws: RelayDurableSocket, activeGeneration: number): void {
    if (!this.closingSockets.has(ws) && (ws.readyState === undefined || ws.readyState === WEBSOCKET_OPEN_READY_STATE)) {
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

  private getLiveDaemonSockets(): RelayDurableSocket[] {
    return this.ctx.getWebSockets().filter((ws) => {
      if (this.closingSockets.has(ws) || this.isViewerSocket(ws)) {
        return false;
      }
      return ws.readyState === undefined || ws.readyState === WEBSOCKET_OPEN_READY_STATE;
    });
  }

  private readAttachment(ws: RelayDurableSocket): Record<string, unknown> | null {
    let attachment: unknown;
    try {
      attachment = ws.deserializeAttachment?.();
    } catch {
      return null;
    }
    if (typeof attachment !== "object" || attachment === null || Array.isArray(attachment)) {
      return null;
    }
    return attachment as Record<string, unknown>;
  }

  /**
   * Rehydrate the socket's monotonic connection generation from the WeakMap or
   * WebSocket Hibernation attachment so generations survive DO wakeups.
   */
  private getSocketGeneration(daemonSocket: RelayDurableSocket): number {
    const cached = this.socketGenerations.get(daemonSocket);
    if (cached !== undefined) {
      return cached;
    }

    const attachment = this.readAttachment(daemonSocket);
    const rawGen = attachment?.connectionGeneration;
    if (typeof rawGen === "number" && Number.isInteger(rawGen) && rawGen > 0) {
      this.socketGenerations.set(daemonSocket, rawGen);
      if (rawGen > this.currentGeneration) {
        this.currentGeneration = rawGen;
      }
      return rawGen;
    }

    return 0;
  }

  private getActiveGeneration(liveSockets = this.getLiveDaemonSockets()): number {
    let highest = this.currentGeneration;
    for (const ws of liveSockets) {
      const gen = this.getSocketGeneration(ws);
      if (gen > highest) {
        highest = gen;
      }
    }
    this.currentGeneration = highest;
    return highest;
  }

  private getSocketProtocolInfo(daemonSocket: RelayDurableSocket): {
    protocolVersion: number;
    capabilities: readonly string[];
  } {
    const cached = this.socketProtocols.get(daemonSocket);
    if (cached) {
      return cached;
    }
    const attachment = this.readAttachment(daemonSocket);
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

    const attachment = this.readAttachment(daemonSocket);
    if (attachment && "tier" in attachment) {
      const restored = normalizeRelayTier(attachment.tier);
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
      if (gen > highestGeneration) {
        highestGeneration = gen;
      }
    }
    const nextGeneration = highestGeneration + 1;
    this.currentGeneration = nextGeneration;

    this.viewerStreamTickets.clear();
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

    // Persist verified tier, generation, and negotiated protocol metadata in Cloudflare's
    // ephemeral per-socket hibernation attachment without writing to ctx.storage.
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
        serverSocket.send(
          JSON.stringify({ type: "pong", ts: 0, capabilities })
        );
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
      const attachment = this.readAttachment(daemonSocket);
      supportsCatalog ||= attachment?.catalogListen === true;
      if (!supportsCatalog) {
        return jsonSecurityResponse(
          { error: { code: "METHOD_NOT_ALLOWED", message: "Node does not support catalog notifications" } },
          405,
          { Allow: "POST, DELETE" }
        );
      }
      if (this.catalogWaiters >= Math.min(4, limits.maxInFlight)) {
        return jsonSecurityResponse(
          { error: { code: "RELAY_BUSY", message: "Catalog listener capacity reached" } },
          429,
          { "Retry-After": "2" }
        );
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
    let bodyBytes: Uint8Array<ArrayBuffer> | null = null;
    const binaryCapable = this.supportsBinaryDeflate(daemonSocket);
    let bodyBase64: string | null = null;
    if (method === "POST") {
      try {
        bodyBytes = await readBoundedBodyBytes(request, maxBodyBytes, this.requestTimeoutMs);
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
    const connectionGeneration = this.getSocketGeneration(daemonSocket);
    const remainingTimeoutMs = Math.max(1, this.requestTimeoutMs - (this.now() - startedAt));
    const deadlineMs = this.now() + remainingTimeoutMs;

    const header = {
      type: "mcp_request" as const,
      id: requestId,
      requestId,
      deadlineMs,
      connectionGeneration,
      method,
      headers: filterRequestHeaders(request.headers),
    };
    const wirePayload = binaryCapable && bodyBytes?.byteLength
      ? await encodeBinaryRelayFrame(header, bodyBytes)
      : null;
    const requestFrame: TaggedRelayMcpRequestFrame = { ...header, bodyBase64 };

    try {
      const responseFrame = await this.sendAndAwaitResponse(
        daemonSocket,
        requestFrame,
        remainingTimeoutMs,
        { requestId, deadlineMs, maxBodyBytes, isMutating, connectionGeneration },
        wirePayload,
      );
      const decodedBytes = responseFrame.rawBodyBytes ?? decodeBase64ToBytes(responseFrame.bodyBase64, maxBodyBytes);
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
      if (err instanceof GatewayTimeoutError) {
        return jsonSecurityResponse(
          isMutating
            ? {
                outcome: "indeterminate",
                error: { code: "GATEWAY_TIMEOUT", message: err.message, requestId: err.requestId },
              }
            : {
                error: { code: "GATEWAY_TIMEOUT", message: err.message, requestId: err.requestId },
              },
          504,
          { [RELAY_REQUEST_ID_HEADER]: err.requestId }
        );
      }
      if (err instanceof UnknownOutcomeError) {
        return jsonSecurityResponse(
          {
            error: {
              code: "UNKNOWN_OUTCOME",
              message: err.message,
              requestId: err.requestId,
              retryable: false,
            },
          },
          502,
          { [RELAY_REQUEST_ID_HEADER]: err.requestId }
        );
      }
      if (err instanceof NodeOfflineError) {
        return jsonSecurityResponse(
          {
            error: {
              code: "NODE_OFFLINE",
              message: err.message,
              requestId: err.requestId,
              retryable: true,
            },
          },
          503,
          { [RELAY_REQUEST_ID_HEADER]: err.requestId }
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
    frame: TaggedRelayMcpRequestFrame,
    timeoutMs: number,
    meta: { requestId: string; deadlineMs: number; maxBodyBytes: number; isMutating: boolean; connectionGeneration: number },
    binaryWirePayload?: Uint8Array<ArrayBuffer> | null,
  ): Promise<ResolvedMcpResponse> {
    return new Promise<ResolvedMcpResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(frame.id);
        reject(new GatewayTimeoutError(meta.requestId));
      }, timeoutMs);

      this.pending.set(frame.id, {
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
          socket.send(byteOffset === 0 && byteLength === buffer.byteLength
            ? buffer
            : buffer.slice(byteOffset, byteOffset + byteLength));
        } else {
          socket.send(JSON.stringify(frame));
        }
      } catch {
        clearTimeout(timer);
        this.pending.delete(frame.id);
        reject(
          new NodeOfflineError(
            meta.requestId,
            "Failed to deliver MCP request to local HansOnHub node"
          )
        );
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

    if ((rec.action === "vault_setup" || rec.action === "vault_plugin_decision") && request.headers.get("x-hansonhub-internal-vault-setup") !== "1") {
      return jsonSecurityResponse(
        { error: { code: "FORBIDDEN", message: "Dedicated vault setup route required" } },
        403
      );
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

    const requestId = crypto.randomUUID();
    const viewerGeneration = this.viewerStreamGenerations.get(rec.profileId.trim()) ?? 0;
    const isMutating = !NON_MUTATING_TAKEOVER_ACTIONS.has(rec.action);
    const isControlAction = TAKEOVER_CONTROL_ACTIONS.has(rec.action);
    const isChallengesPoll = rec.action === "challenges_list";
    const connectionGeneration = this.getSocketGeneration(daemonSocket);
    const deadlineMs = this.now() + this.requestTimeoutMs;

    // Dedicated per-node Takeover admission caps (separate from MCP). Control actions
    // (`stop`/`resume`/`set_mode`/`take_control`/`release_control`) use their own bounded lane
    // so they still succeed when the interactive lane is saturated. Read-only `challenges_list`
    // polls use a separate ceiling so active screencast streaming never triggers 429s on notifications.
    if (isControlAction) {
      if (this.inFlightTakeoverControl >= this.maxInFlightTakeoverControl) {
        return jsonSecurityResponse(
          {
            error: {
              code: "RELAY_BUSY",
              message: "Too many concurrent takeover control requests for this node",
            },
          },
          429,
          { "Retry-After": "1" }
        );
      }
    } else if (isChallengesPoll) {
      if (this.inFlightChallengesList >= 4) {
        return jsonSecurityResponse(
          {
            error: {
              code: "RELAY_BUSY",
              message: "Too many concurrent challenge list requests for this node",
            },
          },
          429,
          { "Retry-After": "1" }
        );
      }
    } else if (this.inFlightTakeover >= this.maxInFlightTakeover) {
      return jsonSecurityResponse(
        {
          error: {
            code: "RELAY_BUSY",
            message: "Too many concurrent takeover requests for this node",
          },
        },
        429,
        { "Retry-After": "1" }
      );
    }

    const frame: TaggedRelayTakeoverRequestFrame = {
      type: "takeover_request",
      id: requestId,
      requestId,
      deadlineMs,
      ttlMs: this.requestTimeoutMs,
      connectionGeneration,
      profileId: rec.profileId.trim(),
      action: rec.action,
      ...(payload ? { payload } : {}),
    };

    if (isControlAction) {
      this.inFlightTakeoverControl += 1;
    } else if (isChallengesPoll) {
      this.inFlightChallengesList += 1;
    } else {
      this.inFlightTakeover += 1;
    }
    try {
      const response = await new Promise<RelayTakeoverResponseFrame>((resolve, reject) => {
        const timer = setTimeout(() => {
          this.pendingTakeover.delete(frame.id);
          reject(new GatewayTimeoutError(requestId));
        }, this.requestTimeoutMs);

        this.pendingTakeover.set(frame.id, {
          socket: daemonSocket,
          requestId,
          deadlineMs,
          isMutating,
          connectionGeneration,
          resolve,
          reject,
          timer,
        });
        try {
          daemonSocket.send(JSON.stringify(frame));
        } catch {
          clearTimeout(timer);
          this.pendingTakeover.delete(frame.id);
          reject(
            new NodeOfflineError(
              requestId,
              "Failed to deliver takeover command to local HansOnHub node"
            )
          );
        }
      });

      const responseRecord =
        response.data && typeof response.data === "object" && !Array.isArray(response.data)
          ? (response.data as Record<string, unknown>)
          : null;
      const errorOutcome =
        !response.ok && typeof responseRecord?.outcome === "string"
          ? responseRecord.outcome
          : undefined;
      if ((rec.action === "stop" || rec.action === "resume") && response.ok) {
        this.advanceViewerStreamGeneration(frame.profileId);
        this.closeViewerSockets(frame.profileId, 1000, "Takeover stopped");
        this.notifyNodeTakeoverSubscribe(frame.profileId, false);
      }
      let streamGen: number | undefined;
      if (rec.action === "start" && response.ok) {
        streamGen = this.advanceViewerStreamGeneration(frame.profileId);
        // Close any viewer sockets bound to a previous session generation before issuing the new ticket.
        this.closeViewerSockets(frame.profileId, 1000, "Session replaced");
      } else if (
        rec.action === "frame" && payload?.renewStream === true &&
        responseRecord?.streamRenewed === true && responseRecord.lockId === payload.lockId &&
        viewerGeneration === (this.viewerStreamGenerations.get(frame.profileId) ?? 0)
      ) {
        // A daemon-verified owner can reattach without replacing the host session.
        streamGen = viewerGeneration;
      }
      const nodeIdHeader = request.headers.get("x-hansonhub-node-id")?.trim() ?? "";
      const withStreamTicket =
        response.ok &&
        streamGen !== undefined &&
        nodeIdHeader.length > 0 &&
        this.supportsTakeoverWs(daemonSocket) &&
        responseRecord
          ? {
              ...responseRecord,
              streamTicket: this.issueViewerStreamTicket(frame.profileId, streamGen),
              wsProbe: true,
              streamPath: `/nodes/${encodeURIComponent(nodeIdHeader)}/takeover/stream`,
              ...(this.supportsTakeoverWsInput(daemonSocket) ? { wsInput: true } : {}),
            }
          : response.data ?? { ok: true };
      return jsonSecurityResponse(
        response.ok
          ? withStreamTicket
          : {
              ...(errorOutcome ? { outcome: errorOutcome } : {}),
              error: response.error ?? { code: "TAKEOVER_FAILED", message: "Takeover command failed" },
            },
        response.status
      );
    } catch (err) {
      if (err instanceof GatewayTimeoutError) {
        return jsonSecurityResponse(
          isMutating
            ? {
                outcome: "indeterminate",
                error: { code: "GATEWAY_TIMEOUT", message: err.message, requestId: err.requestId },
              }
            : {
                error: { code: "GATEWAY_TIMEOUT", message: err.message, requestId: err.requestId },
              },
          504,
          { [RELAY_REQUEST_ID_HEADER]: err.requestId }
        );
      }
      if (err instanceof UnknownOutcomeError) {
        return jsonSecurityResponse(
          {
            error: {
              code: "UNKNOWN_OUTCOME",
              message: err.message,
              requestId: err.requestId,
              retryable: false,
            },
          },
          502,
          { [RELAY_REQUEST_ID_HEADER]: err.requestId }
        );
      }
      if (err instanceof NodeOfflineError) {
        return jsonSecurityResponse(
          {
            error: {
              code: "NODE_OFFLINE",
              message: err.message,
              requestId: err.requestId,
              retryable: true,
            },
          },
          503,
          { [RELAY_REQUEST_ID_HEADER]: err.requestId }
        );
      }
      return jsonSecurityResponse(
        { error: { code: "BAD_GATEWAY", message: err instanceof Error ? err.message : "Takeover relay failed" } },
        502
      );
    } finally {
      if (isControlAction) {
        this.inFlightTakeoverControl = Math.max(0, this.inFlightTakeoverControl - 1);
      } else if (isChallengesPoll) {
        this.inFlightChallengesList = Math.max(0, this.inFlightChallengesList - 1);
      } else {
        this.inFlightTakeover = Math.max(0, this.inFlightTakeover - 1);
      }
    }
  }

  private failPendingForSocket(socket: RelayDurableSocket, message: string): void {
    for (const [id, entry] of this.pending.entries()) {
      if (entry.socket !== socket) {
        continue;
      }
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
      if (entry.socket !== socket) {
        continue;
      }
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
