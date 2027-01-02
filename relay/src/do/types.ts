import type { RelayFetchFn } from "../oauth";
import {
  RELAY_MAX_BASE64_CHARS,
  type RelayMcpRequestFrame,
  type RelayTakeoverAction,
  type RelayTakeoverRequestFrame,
  type RelayTakeoverResponseFrame,
  type RelayTier,
} from "../protocol";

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
  setWebSocketAutoResponse?(maybeReqResp?: unknown): void;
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

export interface ResolvedMcpResponse {
  type: "mcp_response";
  id: string;
  status: number;
  headers: Record<string, string>;
  bodyBase64: string;
  rawBodyBytes?: Uint8Array<ArrayBuffer>;
}

export interface PendingRelayRequest {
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

export interface PendingTakeoverRequest {
  socket: RelayDurableSocket;
  requestId: string;
  deadlineMs: number;
  isMutating: boolean;
  connectionGeneration: number;
  resolve: (frame: RelayTakeoverResponseFrame) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** Outbound MCP request wire frame augmented with non-breaking delivery metadata. */
export interface TaggedRelayMcpRequestFrame extends RelayMcpRequestFrame {
  requestId: string;
  deadlineMs: number;
  connectionGeneration: number;
}

/** Outbound takeover request wire frame augmented with non-breaking delivery metadata. */
export interface TaggedRelayTakeoverRequestFrame extends RelayTakeoverRequestFrame {
  requestId: string;
  deadlineMs: number;
  ttlMs: number;
  connectionGeneration: number;
}

export const MAX_INBOUND_WS_FRAME_CHARS = RELAY_MAX_BASE64_CHARS + 64 * 1024;
export const WEBSOCKET_OPEN_READY_STATE = 1;
export const DEFAULT_RATE_LIMIT_WINDOW_MS = 60_000;
export const DEFAULT_DO_AUTH_CACHE_TTL_MS = 60_000;
export const DEFAULT_DO_AUTH_CACHE_MAX_ENTRIES = 500;
export const DEFAULT_SUPABASE_AUTH_TIMEOUT_MS = 4_000;
export const DEFAULT_MAX_IN_FLIGHT_TAKEOVER = 4;
export const DEFAULT_MAX_IN_FLIGHT_TAKEOVER_CONTROL = 2;
export const NULL_BODY_STATUSES = new Set([204, 205, 304]);

export const TAKEOVER_CONTROL_ACTIONS = new Set<RelayTakeoverAction>([
  "stop",
  "resume",
  "set_mode",
  "take_control",
  "release_control",
  "close_session",
  "ack_fence",
]);

export const NON_MUTATING_TAKEOVER_ACTIONS = new Set<RelayTakeoverAction>([
  "frame",
  "review_screenshot",
  "challenges_list",
  "set_bandwidth",
]);

export class GatewayTimeoutError extends Error {
  public readonly requestId: string;

  constructor(requestId: string) {
    super("Local HansOnHub node did not respond within the relay timeout");
    this.name = "GatewayTimeoutError";
    this.requestId = requestId;
  }
}

export class UnknownOutcomeError extends Error {
  public readonly requestId: string;

  constructor(requestId: string, message: string) {
    super(message);
    this.name = "UnknownOutcomeError";
    this.requestId = requestId;
  }
}

export class NodeOfflineError extends Error {
  public readonly requestId: string;

  constructor(requestId: string, message: string) {
    super(message);
    this.name = "NodeOfflineError";
    this.requestId = requestId;
  }
}

export class BadGatewayError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BadGatewayError";
  }
}

type GlobalWebSocketPairConstructor = new () => RelayWebSocketPair;

export function defaultCreateWebSocketPair(): RelayWebSocketPair {
  const ctor = (globalThis as { WebSocketPair?: GlobalWebSocketPairConstructor }).WebSocketPair;
  if (typeof ctor !== "function") {
    throw new Error("WebSocketPair is not available in this runtime");
  }
  return new ctor();
}

export function defaultCreateUpgradeResponse(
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
