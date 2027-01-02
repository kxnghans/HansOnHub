import {
  PROTOCOL_VERSION,
  PROTOCOL_VERSION_HEADER,
} from "@hansonhub/contracts/protocol-version";
import { mcpRequestSignal, relayCompletion } from "../core/recovery";
import {
  RELAY_BINARY_COMPRESS_THRESHOLD_BYTES,
  RELAY_BINARY_DEFLATE_CAPABILITY,
  RELAY_CATALOG_CAPABILITY_HEADER,
  RELAY_MAX_BASE64_CHARS,
  RELAY_MAX_BODY_BYTES,
  RELAY_REQUEST_HEADER_ALLOWLIST,
  RELAY_RESPONSE_HEADER_ALLOWLIST,
  RELAY_SECRET_HEADER,
  RELAY_TAKEOVER_WS_CAPABILITY,
  RELAY_TAKEOVER_WS_INPUT_CAPABILITY,
  RELAY_WS_HIBERNATION_PING,
  RELAY_WS_HIBERNATION_PING_CAPABILITY,
  RELAY_WS_HIBERNATION_PONG,
  RelayFrameSchema,
  buildRelayWebSocketUrl,
  buildRemoteMcpUrl,
  coalesceTakeoverStreamPackets,
  decodeBinaryRelayFrame,
  encodeBinaryRelayFrame,
  isAllowedMcpMethod,
  isBinaryRelayFrame,
  isStringRecord,
  type RelayConfig,
  type RelayConnectionState,
  type RelayMcpRequestFrame,
  type RelayMcpResponseFrame,
  type RelayTakeoverMotionEvent,
  type RelayTakeoverRequestWireFrame,
  type RelayTakeoverResponseFrame,
  type RelayStatusSummary,
  relayDiagnostics,
} from "../contracts/relay";
const RELAY_PROTOCOL_CAPABILITIES_HEADER = "x-hansonhub-protocol-capabilities";
import { redactSensitiveValue } from "../core/redaction";

const DEFAULT_PING_INTERVAL_MS = 25_000;
const DEFAULT_CONNECT_TIMEOUT_MS = 15_000;
const DEFAULT_RECONNECT_BASE_MS = 1_000;
const DEFAULT_RECONNECT_MAX_MS = 30_000;
const DEFAULT_MAX_IN_FLIGHT_REQUESTS = 4;
const DEFAULT_MAX_IN_FLIGHT_CONTROL_REQUESTS = 4;
const DEFAULT_MCP_DISPATCH_TIMEOUT_MS = 22_000;
const DEFAULT_CONTROL_DISPATCH_TIMEOUT_MS = 12_000;
const LOCAL_LOOPBACK_MCP_URL = "http://127.0.0.1/mcp";
const HEADER_CONTROL_CHAR_PATTERN = /[\r\n\0]/;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const CONTROL_PLANE_RPC_METHODS = new Set([
  "initialize",
  "notifications/initialized",
  "ping",
  "tools/list",
]);

const CONTROL_PLANE_TOOL_NAMES = new Set([
  "list_profiles",
  "read_daemon_logs",
  "restart_profile",
  "list_vault_accounts",
  "list_payment_methods",
  "clear_takeover_handoff",
]);

const MUTATING_MCP_TOOL_NAMES = new Set([
  "interact",
  "navigate",
  "sign_in",
  "submit_otp",
  "insert_secret",
  "fill_payment_method",
]);

const SLOW_CONTROL_TOOL_NAMES = new Set([
  "list_vault_accounts",
  "list_payment_methods",
]);

function classifyMcpRequestBody(decodedBody?: Uint8Array): {
  lane: "control" | "probe" | "browser";
  isMutatingWrite: boolean;
  extendedTimeout?: boolean;
} {
  if (!decodedBody || decodedBody.byteLength === 0) {
    return { lane: "browser", isMutatingWrite: false };
  }
  try {
    const parsed = JSON.parse(new TextDecoder().decode(decodedBody)) as {
      method?: unknown;
      params?: { name?: unknown; arguments?: { action?: unknown; waitForChallenge?: unknown } };
    };
    const method = typeof parsed?.method === "string" ? parsed.method : "";
    if (CONTROL_PLANE_RPC_METHODS.has(method)) {
      return { lane: "control", isMutatingWrite: false };
    }
    if (method === "tools/call") {
      const toolName = typeof parsed?.params?.name === "string" ? parsed.params.name : "";
      if (toolName === "session_status") return {
        lane: "probe", isMutatingWrite: false,
        extendedTimeout: typeof parsed.params?.arguments?.waitForChallenge === "string",
      };
      if (toolName === "manage_tabs") {
        const action = typeof parsed?.params?.arguments?.action === "string" ? parsed.params.arguments.action : "";
        if (action === "list") {
          return { lane: "control", isMutatingWrite: false };
        }
        return { lane: "browser", isMutatingWrite: action === "open" || action === "close" };
      }
      if (CONTROL_PLANE_TOOL_NAMES.has(toolName)) {
        return {
          lane: "control",
          isMutatingWrite: false,
          ...(SLOW_CONTROL_TOOL_NAMES.has(toolName) ? { extendedTimeout: true } : {}),
        };
      }
      return { lane: "browser", isMutatingWrite: MUTATING_MCP_TOOL_NAMES.has(toolName) };
    }
  } catch {
    // Malformed JSON routes to ordinary browser lane so MCP handler returns standard JSON-RPC parse error.
  }
  return { lane: "browser", isMutatingWrite: false };
}

const REQUEST_HEADER_ALLOWLIST = new Set<string>(RELAY_REQUEST_HEADER_ALLOWLIST);
const RESPONSE_HEADER_ALLOWLIST = new Set<string>(RELAY_RESPONSE_HEADER_ALLOWLIST);

type BunWebSocketConstructor = new (
  url: string | URL,
  options?: { headers?: Record<string, string> }
) => WebSocket;

export interface RelayTakeoverDispatchMeta {
  /** Local monotonic wall-clock deadline computed on arrival from `frame.ttlMs` (clock-skew safe). */
  deadlineMs?: number;
  isConnectionFresh: () => boolean;
}

export type RelayTakeoverDispatcher = (
  frame: RelayTakeoverRequestWireFrame,
  meta?: RelayTakeoverDispatchMeta,
) => Promise<Omit<RelayTakeoverResponseFrame, "type" | "id">>;

export interface NodeRelayClientOptions {
  daemonVersion?: string;
  config: RelayConfig;
  dispatchLocalMcp: (request: Request, connectionGeneration: symbol) => Promise<Response>;
  dispatchTakeover?: RelayTakeoverDispatcher;
  subscribeTakeoverStream?: (
    profileId: string,
    onPacket: (packet: Uint8Array) => void,
    onClose?: () => void,
  ) => () => void;
  onTakeoverViewerRtt?: (profileId: string, rttMs: number) => void;
  onTakeoverViewerCount?: (
    profileId: string,
    count: number,
    options?: { pushIfUnchanged?: boolean },
  ) => void;
  onTakeoverWsInput?: (
    profileId: string,
    event: RelayTakeoverMotionEvent,
    ownership: { lockId?: string; sessionId?: string },
  ) => void;
  onStatusChange?: (status: RelayStatusSummary) => void;
  connectTimeoutMs?: number;
  pingIntervalMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  maxInFlightRequests?: number;
  maxInFlightControlRequests?: number;
  mcpDispatchTimeoutMs?: number;
  controlDispatchTimeoutMs?: number;
}

class RelayDispatchTimeoutError extends Error {
  constructor(message = "Local MCP dispatch timed out") {
    super(message);
    this.name = "RelayDispatchTimeoutError";
  }
}

class RelayBodyLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RelayBodyLimitError";
  }
}

class RelayBodyDecodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RelayBodyDecodeError";
  }
}

function filterAllowedHeaders(
  source: Headers | Record<string, string>,
  allowlist: ReadonlySet<string>
): Record<string, string> {
  const result: Record<string, string> = {};
  const recordHeader = (rawKey: string, rawValue: string): void => {
    const key = rawKey.toLowerCase();
    if (!allowlist.has(key) || HEADER_CONTROL_CHAR_PATTERN.test(rawValue)) {
      return;
    }
    result[key] = rawValue;
  };

  if (source instanceof Headers) {
    source.forEach((value, key) => {
      recordHeader(key, value);
    });
  } else {
    for (const [key, value] of Object.entries(source)) {
      recordHeader(key, value);
    }
  }
  return result;
}

const RELAY_BODY_LIMIT_MIB = Math.max(1, Math.round(RELAY_MAX_BODY_BYTES / (1024 * 1024)));

function decodeBase64Payload(base64: string): Uint8Array<ArrayBuffer> {
  if (base64.length > RELAY_MAX_BASE64_CHARS) {
    throw new RelayBodyLimitError(`MCP request body exceeds ${RELAY_BODY_LIMIT_MIB} MiB relay limit`);
  }
  if (base64.length === 0) {
    return new Uint8Array(new ArrayBuffer(0));
  }
  if (base64.length % 4 !== 0 || !BASE64_PATTERN.test(base64)) {
    throw new RelayBodyDecodeError("Malformed base64 request body");
  }

  const decoded = Buffer.from(base64, "base64");
  if (decoded.byteLength > RELAY_MAX_BODY_BYTES) {
    throw new RelayBodyLimitError(`MCP request body exceeds ${RELAY_BODY_LIMIT_MIB} MiB relay limit`);
  }

  const buffer = new ArrayBuffer(decoded.byteLength);
  const bytes = new Uint8Array(buffer);
  bytes.set(decoded);
  return bytes;
}

async function readBoundedResponseBytes(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  const rawLength = response.headers.get("content-length");
  if (rawLength !== null) {
    const parsedLength = Number(rawLength);
    if (Number.isFinite(parsedLength) && parsedLength > RELAY_MAX_BODY_BYTES) {
      throw new RelayBodyLimitError(`Local MCP response exceeds ${RELAY_BODY_LIMIT_MIB} MiB relay limit`);
    }
  }

  if (!response.body) {
    return new Uint8Array(new ArrayBuffer(0));
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > RELAY_MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new RelayBodyLimitError(`Local MCP response exceeds ${RELAY_BODY_LIMIT_MIB} MiB relay limit`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const buffer = new ArrayBuffer(totalBytes);
  const combined = new Uint8Array(buffer);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

async function messageDataToText(data: unknown): Promise<string | null> {
  if (typeof data === "string") {
    return data;
  }
  if (data instanceof ArrayBuffer) {
    return new TextDecoder().decode(new Uint8Array(data));
  }
  if (ArrayBuffer.isView(data)) {
    return new TextDecoder().decode(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
  }
  if (data instanceof Blob) {
    return data.text();
  }
  return null;
}

function buildJsonErrorFrame(
  id: string,
  status: number,
  code: string,
  message: string,
  extraHeaders?: Record<string, string>,
  connection?: ReturnType<typeof relayDiagnostics>,
): RelayMcpResponseFrame {
  const payload = JSON.stringify({ error: { code, message, connection } });
  return {
    type: "mcp_response",
    id,
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extraHeaders },
    bodyBase64: Buffer.from(payload, "utf8").toString("base64"),
  };
}

/**
 * Outbound WebSocket tunnel client running inside the local HansOnHub daemon.
 * Connects to the Cloudflare relay, dispatches tunneled MCP requests into the local
 * MCP HTTP handler so bearer auth, policies, and browser sessions never leave the host,
 * and automatically reconnects with exponential backoff until `stop()` is called.
 */
export class NodeRelayClient {
  private readonly config: RelayConfig;
  private readonly dispatchLocalMcp: (request: Request, connectionGeneration: symbol) => Promise<Response>;
  private readonly dispatchTakeover?: RelayTakeoverDispatcher;
  private readonly subscribeTakeoverStream?: NodeRelayClientOptions["subscribeTakeoverStream"];
  private readonly onTakeoverViewerRtt?: NodeRelayClientOptions["onTakeoverViewerRtt"];
  private readonly onTakeoverViewerCount?: NodeRelayClientOptions["onTakeoverViewerCount"];
  private readonly onTakeoverWsInput?: NodeRelayClientOptions["onTakeoverWsInput"];
  private readonly onStatusChange?: (status: RelayStatusSummary) => void;
  private readonly takeoverStreamUnsubs = new Map<string, () => void>();
  private readonly takeoverRelayViewerCounts = new Map<string, number>();
  private readonly pingIntervalMs: number;
  private readonly connectTimeoutMs: number;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;
  private readonly maxInFlightRequests: number;
  private readonly maxInFlightControlRequests: number;
  private readonly mcpDispatchTimeoutMs: number;
  private readonly controlDispatchTimeoutMs: number;
  private readonly wsUrl: string;
  private readonly remoteMcpUrl: string;
  private readonly redactedSecrets: Set<string>;

  private relaySecret: string;
  private state: RelayConnectionState = "disconnected";
  private lastConnectedAt: string | null = null;
  private lastError: string | null = null;
  private socket: WebSocket | null = null;
  private readonly catalogGeneration = new WeakMap<WebSocket, symbol>();
  private readonly wsConnGen = new WeakMap<WebSocket, number>();
  private readonly daemonVersion: string;
  private readonly confirmed = new WeakMap<WebSocket, NonNullable<RelayStatusSummary["negotiatedRelayCapabilities"]>>();
  private readonly wsBinaryDeflate = new WeakSet<WebSocket>();
  private currentConnGen = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingPingTs: number | null = null;
  private pongDeadline?: ReturnType<typeof setTimeout>;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private inFlightMcpRequests = 0;
  private inFlightControlRequests = 0;
  private inFlightProbes = 0;
  private readonly waitingProbes: NodeRelayClient["waiting"] = [];
  private readonly waiting: Array<{
    ws: WebSocket;
    frame: RelayMcpRequestFrame;
    preDecodedBody?: Uint8Array<ArrayBuffer>;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private readonly waitingControl: Array<{
    ws: WebSocket;
    frame: RelayMcpRequestFrame;
    preDecodedBody?: Uint8Array<ArrayBuffer>;
    timer: ReturnType<typeof setTimeout>;
  }> = [];
  private readonly activeDispatches = new Set<AbortController>();
  private stopped = true;

  constructor(options: NodeRelayClientOptions) {
    this.config = options.config;
    this.daemonVersion = options.daemonVersion ?? "unknown";
    this.dispatchLocalMcp = options.dispatchLocalMcp;
    this.dispatchTakeover = options.dispatchTakeover;
    this.subscribeTakeoverStream = options.subscribeTakeoverStream;
    this.onTakeoverViewerRtt = options.onTakeoverViewerRtt;
    this.onTakeoverViewerCount = options.onTakeoverViewerCount;
    this.onTakeoverWsInput = options.onTakeoverWsInput;
    this.onStatusChange = options.onStatusChange;
    this.connectTimeoutMs = Math.max(100, options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS);
    this.pingIntervalMs = Math.max(100, options.pingIntervalMs ?? DEFAULT_PING_INTERVAL_MS);
    this.reconnectBaseMs = Math.max(10, options.reconnectBaseMs ?? DEFAULT_RECONNECT_BASE_MS);
    this.reconnectMaxMs = Math.max(
      this.reconnectBaseMs,
      options.reconnectMaxMs ?? DEFAULT_RECONNECT_MAX_MS
    );
    this.maxInFlightRequests = Math.max(
      1,
      Math.floor(options.maxInFlightRequests ?? DEFAULT_MAX_IN_FLIGHT_REQUESTS)
    );
    this.maxInFlightControlRequests = Math.max(
      1,
      Math.floor(options.maxInFlightControlRequests ?? DEFAULT_MAX_IN_FLIGHT_CONTROL_REQUESTS)
    );
    this.mcpDispatchTimeoutMs = Math.max(
      50,
      Math.floor(options.mcpDispatchTimeoutMs ?? DEFAULT_MCP_DISPATCH_TIMEOUT_MS)
    );
    this.controlDispatchTimeoutMs = Math.max(
      50,
      Math.floor(
        options.controlDispatchTimeoutMs ??
          Math.min(this.mcpDispatchTimeoutMs, DEFAULT_CONTROL_DISPATCH_TIMEOUT_MS)
      )
    );
    this.wsUrl = buildRelayWebSocketUrl(this.config.relayUrl, this.config.nodeId);
    this.remoteMcpUrl = buildRemoteMcpUrl(this.config.relayUrl, this.config.nodeId);
    this.relaySecret = this.config.relaySecret;
    this.redactedSecrets = new Set<string>(this.relaySecret ? [this.relaySecret] : []);
  }

  /** Begin maintaining the outbound relay tunnel; safe to call more than once. */
  public start(): void {
    if (!this.stopped) {
      return;
    }
    this.stopped = false;
    this.reconnectAttempt = 0;
    this.connect();
  }

  /** Permanently stop reconnecting, clear all timers, and close the active WebSocket cleanly. */
  public stop(): void {
    this.stopped = true;
    this.clearTimers();

    const activeSocket = this.socket;
    this.socket = null;
    if (activeSocket) {
      try {
        activeSocket.close(1000, "Daemon stopping");
      } catch {
        // Ignore close errors when the socket is already terminated.
      }
    }

    this.updateStatus("disconnected", this.lastError);
  }

  /**
   * Swap the active pairing secret used for relay WebSocket upgrades and redaction.
   * When the tunnel is running, closes the existing socket and reconnects immediately with the new credential.
   */
  public replacePairingSecret(newSecret: string): void {
    const trimmed = newSecret.trim();
    if (trimmed.length === 0) {
      return;
    }

    this.redactedSecrets.add(trimmed);
    if (trimmed === this.relaySecret) {
      return;
    }

    this.relaySecret = trimmed;
    if (this.stopped) {
      return;
    }

    this.clearTimers();
    this.reconnectAttempt = 0;

    const previousSocket = this.socket;
    this.socket = null;
    if (previousSocket) {
      try {
        previousSocket.close(1000, "Pairing secret rotated");
      } catch {
        // Ignore close errors when the prior socket is already terminated.
      }
    }

    this.connect();
  }

  /** Return a secret-free status snapshot; never includes `relaySecret`. */
  public getStatus(): RelayStatusSummary {
    return {
      enabled: true,
      state: this.state,
      relayOrigin: this.config.relayUrl,
      ...(this.socket && this.state === "connected" ? {
        negotiatedRelayCapabilities: this.confirmed.get(this.socket),
      } : {}),
      nodeId: this.config.nodeId,
      remoteMcpUrl: this.remoteMcpUrl,
      lastConnectedAt: this.lastConnectedAt,
      lastError: this.lastError,
    };
  }

  private sanitizeError(raw: string): string {
    let withoutSecret = raw;
    for (const secret of this.redactedSecrets) {
      if (secret.length > 0) {
        withoutSecret = withoutSecret.split(secret).join("[REDACTED]");
      }
    }
    const redacted = redactSensitiveValue(withoutSecret).trim();
    return (redacted || "Relay connection error").slice(0, 300);
  }

  private updateStatus(nextState: RelayConnectionState, nextError: string | null): void {
    const changed = this.state !== nextState || this.lastError !== nextError;
    this.state = nextState;
    this.lastError = nextError;
    if (changed && this.onStatusChange) {
      try {
        this.onStatusChange(this.getStatus());
      } catch {
        // Isolate observer callback failures from tunnel lifecycle stability.
      }
    }
  }

  private clearTimers(): void {
    for (const unsub of this.takeoverStreamUnsubs.values()) {
      try { unsub(); } catch { /* ignore */ }
    }
    this.takeoverStreamUnsubs.clear();
    for (const listener of this.catalogWaiters.values()) listener.abort();
    this.catalogWaiters.clear();
    // Queued calls belong to this socket only. Never replay them after a reconnect.
    for (const item of this.waiting.splice(0)) clearTimeout(item.timer);
    for (const item of this.waitingProbes.splice(0)) clearTimeout(item.timer);
    for (const item of this.waitingControl.splice(0)) clearTimeout(item.timer);
    for (const controller of this.activeDispatches) controller.abort();
    this.activeDispatches.clear();
    // A disconnected handler may ignore abort until its deadline. Its slots belong
    // to the retired socket, never to the replacement or its queues.
    this.inFlightMcpRequests = 0;
    this.inFlightControlRequests = 0;
    this.inFlightProbes = 0;
    this.pendingPingTs = null;
    clearTimeout(this.pongDeadline);
    if (this.connectTimer !== null) {
      clearTimeout(this.connectTimer);
      this.connectTimer = null;
    }
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private connect(): void {
    if (this.stopped) {
      return;
    }
    this.clearTimers();
    this.updateStatus("connecting", this.lastError);

    let ws: WebSocket;
    try {
      // Bun's native WebSocket constructor accepts `{ headers }` for upgrade authentication.
      const BunWebSocket = WebSocket as unknown as BunWebSocketConstructor;
      ws = new BunWebSocket(this.wsUrl, {
        headers: {
          [RELAY_SECRET_HEADER]: this.relaySecret,
          [RELAY_CATALOG_CAPABILITY_HEADER]: "1",
          [PROTOCOL_VERSION_HEADER]: String(PROTOCOL_VERSION),
          [RELAY_PROTOCOL_CAPABILITIES_HEADER]: `catalog_listen,${RELAY_BINARY_DEFLATE_CAPABILITY},${RELAY_TAKEOVER_WS_CAPABILITY},${RELAY_TAKEOVER_WS_INPUT_CAPABILITY},${RELAY_WS_HIBERNATION_PING_CAPABILITY}`,
        },
      });
    } catch (err) {
      const reason = err instanceof Error ? err.message : "Failed to initiate relay WebSocket";
      this.updateStatus("error", this.sanitizeError(reason));
      this.scheduleReconnect();
      return;
    }

    this.currentConnGen += 1;
    this.wsConnGen.set(ws, this.currentConnGen);
    this.catalogGeneration.set(ws, Symbol("relay-connection"));
    this.socket = ws;
    // The heartbeat starts only after the upgrade. Bound a silent handshake too.
    this.connectTimer = setTimeout(() => {
      this.retireSocket(ws, "Relay connection timed out");
    }, this.connectTimeoutMs);
    this.connectTimer.unref?.();

    ws.addEventListener("open", () => {
      if (this.stopped || this.socket !== ws) {
        return;
      }
      if (this.connectTimer !== null) clearTimeout(this.connectTimer);
      this.connectTimer = null;
      this.reconnectAttempt = 0;
      this.lastConnectedAt = new Date().toISOString();
      this.updateStatus("connected", null);
      this.startPingLoop(ws);
    });

    ws.addEventListener("message", (event) => {
      if (this.stopped || this.socket !== ws) {
        return;
      }
      void this.handleMessageEvent(ws, event.data);
    });

    ws.addEventListener("error", (event) => {
      if (this.stopped || this.socket !== ws) {
        return;
      }
      const eventMessage =
        "message" in event && typeof event.message === "string" && event.message.length > 0
          ? event.message
          : "Relay WebSocket error";
      this.retireSocket(ws, this.sanitizeError(eventMessage), "error");
    });

    ws.addEventListener("close", (event) => {
      if (this.stopped || this.socket !== ws) {
        return;
      }
      this.socket = null;
      this.clearTimers();

      const closeReason = event.reason ? ` (${event.reason})` : "";
      const nextError =
        this.sanitizeError(`Relay connection closed: code ${event.code}${closeReason}`);
      this.updateStatus("disconnected", nextError);
      this.scheduleReconnect();
    });
  }

  private retireSocket(ws: WebSocket, reason: string, state: "error" | "disconnected" = "disconnected"): void {
    if (this.stopped || this.socket !== ws) return;
    // Invalidate the generation before close: late events cannot disturb its replacement.
    this.socket = null;
    this.clearTimers();
    this.updateStatus(state, reason);
    this.scheduleReconnect();
    try {
      ws.close(4000, state === "error" ? "Relay socket error" : reason);
    } catch {
      // Retry is already scheduled even if the transport never emits close.
    }
  }

  private startPingLoop(ws: WebSocket): void {
    this.pendingPingTs = null;
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
    }
    this.pingTimer = setInterval(() => {
      if (this.stopped || this.socket !== ws) return;
      if (ws.readyState !== WebSocket.OPEN || this.pendingPingTs !== null) {
        this.retireSocket(ws, "Relay heartbeat timed out");
        return;
      }

      this.pendingPingTs = Date.now();
      const useHibernationPing = this.confirmed
        .get(ws)
        ?.includes(RELAY_WS_HIBERNATION_PING_CAPABILITY);
      const pingPayload = useHibernationPing
        ? RELAY_WS_HIBERNATION_PING
        : { type: "ping", ts: this.pendingPingTs };
      if (!this.safeSend(ws, pingPayload)) {
        this.retireSocket(ws, "Relay heartbeat send failed");
      } else if (this.takeoverStreamUnsubs.size && this.pingIntervalMs > 6000) {
        // Existing heartbeat cadence, shorter response deadline while streaming.
        const ping = this.pendingPingTs;
        this.pongDeadline = setTimeout(() => {
          if (this.pendingPingTs === ping) this.retireSocket(ws, "Relay heartbeat timed out");
        }, 6000);
        this.pongDeadline.unref?.();
      }
    }, this.pingIntervalMs);
    this.pingTimer.unref?.();
  }

  private scheduleReconnect(): void {
    if (this.stopped || this.socket !== null || this.reconnectTimer !== null) {
      return;
    }
    const maxExpDelay = Math.min(
      this.reconnectMaxMs,
      this.reconnectBaseMs * Math.pow(2, this.reconnectAttempt)
    );
    // Equal-jitter backoff avoids synchronized reconnect storms over weak/flaky links.
    const delayMs =
      this.reconnectAttempt === 0
        ? maxExpDelay
        : Math.max(this.reconnectBaseMs, Math.round(maxExpDelay * (0.5 + Math.random() * 0.5)));
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  private safeSend(ws: WebSocket, payload: unknown): boolean {
    if (this.stopped || this.socket !== ws || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      ws.send(
        payload instanceof Uint8Array || typeof payload === "string"
          ? payload
          : JSON.stringify(payload)
      );
      return true;
    } catch {
      this.retireSocket(ws, "Relay send failed");
      return false;
    }
  }

  private async handleMessageEvent(ws: WebSocket, rawData: unknown): Promise<void> {
    if (typeof rawData !== "string") {
      let binaryBytes: Uint8Array | null = null;
      if (rawData instanceof ArrayBuffer) binaryBytes = new Uint8Array(rawData);
      else if (ArrayBuffer.isView(rawData)) {
        binaryBytes = new Uint8Array(rawData.buffer, rawData.byteOffset, rawData.byteLength);
      } else if (rawData instanceof Blob) {
        binaryBytes = new Uint8Array(await rawData.arrayBuffer());
      }
      if (binaryBytes && isBinaryRelayFrame(binaryBytes)) {
        if (this.stopped || this.socket !== ws) return;
        let decoded: Awaited<ReturnType<typeof decodeBinaryRelayFrame>>;
        try {
          decoded = await decodeBinaryRelayFrame(binaryBytes, RELAY_MAX_BODY_BYTES);
        } catch {
          return;
        }
        // Recheck socket freshness after async decompression so a superseded socket never dispatches.
        if (!decoded || this.stopped || this.socket !== ws || ws.readyState !== WebSocket.OPEN) {
          return;
        }
        this.wsBinaryDeflate.add(ws);
        if (!this.confirmed.get(ws)?.includes(RELAY_BINARY_DEFLATE_CAPABILITY)) {
          this.confirmed.set(ws, [...this.confirmed.get(ws) ?? [], RELAY_BINARY_DEFLATE_CAPABILITY]);
        }
        const { header, body } = decoded;
        if (
          header.type === "mcp_request" &&
          typeof header.id === "string" &&
          header.id.length > 0 &&
          header.id.length <= 128 &&
          typeof header.method === "string" &&
          isAllowedMcpMethod(header.method) &&
          isStringRecord(header.headers)
        ) {
          // Both decode paths already return an owned, bounded ArrayBuffer.
          await this.handleMcpRequest(
            ws,
            {
              type: "mcp_request",
              id: header.id,
              method: header.method,
              headers: header.headers,
              bodyBase64: null,
            },
            body
          );
        }
        return;
      }
    }

    const text = await messageDataToText(rawData);
    if (!text || this.stopped || this.socket !== ws) {
      return;
    }

    if (text === RELAY_WS_HIBERNATION_PONG) {
      clearTimeout(this.pongDeadline);
      this.pendingPingTs = null;
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      return;
    }

    const parsedFrame = RelayFrameSchema.safeParse(parsedJson);
    if (!parsedFrame.success) {
      return;
    }

    const frame = parsedFrame.data;
    if (frame.type === "ping") {
      this.safeSend(ws, { type: "pong", ts: frame.ts });
      return;
    }

    if (frame.type === "pong") {
      if (frame.capabilities?.includes(RELAY_BINARY_DEFLATE_CAPABILITY)) {
        this.wsBinaryDeflate.add(ws);
      }
      // Legacy relays reply with only ts. Record fallback only after a real
      // response, and never copy peer-controlled strings into diagnostics.
      if (frame.ts === 0 || this.pendingPingTs === frame.ts || frame.capabilities) {
        const caps: NonNullable<RelayStatusSummary["negotiatedRelayCapabilities"]> = [];
        if (frame.capabilities?.includes("catalog_listen")) caps.push("catalog_listen");
        if (this.wsBinaryDeflate.has(ws)) caps.push(RELAY_BINARY_DEFLATE_CAPABILITY);
        if (frame.capabilities?.includes(RELAY_TAKEOVER_WS_CAPABILITY)) caps.push(RELAY_TAKEOVER_WS_CAPABILITY);
        if (frame.capabilities?.includes(RELAY_TAKEOVER_WS_INPUT_CAPABILITY)) caps.push(RELAY_TAKEOVER_WS_INPUT_CAPABILITY);
        if (frame.capabilities?.includes(RELAY_WS_HIBERNATION_PING_CAPABILITY)) caps.push(RELAY_WS_HIBERNATION_PING_CAPABILITY);
        this.confirmed.set(ws, caps);
      }
      if (this.pendingPingTs === frame.ts) {
        clearTimeout(this.pongDeadline);
        this.pendingPingTs = null;
      }
      return;
    }

    if (frame.type === "takeover_subscribe") {
      if (frame.rttMs !== undefined) {
        try {
          this.onTakeoverViewerRtt?.(frame.profileId, frame.rttMs);
        } catch {
          // Isolate adaptive quality errors.
        }
      }
      if (!frame.active) {
        // Detach subscription FIRST so teardown never pushes a bogus frame to the closing viewer socket.
        const unsub = this.takeoverStreamUnsubs.get(frame.profileId);
        if (unsub) {
          this.takeoverStreamUnsubs.delete(frame.profileId);
          try { unsub(); } catch { /* ignore */ }
        }
        this.takeoverRelayViewerCounts.delete(frame.profileId);
        try {
          this.onTakeoverViewerCount?.(frame.profileId, 0);
        } catch {
          // Isolate viewer count callback errors.
        }
        return;
      }
      // ACK telemetry or additional viewer join/leave on an already-subscribed stream:
      // update viewer count in place without tearing down the live subscription (no pause/hiccup).
      // Only request an immediate full-image push when a new viewer actually joined (count strictly increased).
      if (frame.active && (frame.rttMs !== undefined || this.takeoverStreamUnsubs.has(frame.profileId))) {
        if (frame.viewerCount !== undefined) {
          const prevCount = this.takeoverRelayViewerCounts.get(frame.profileId) ?? 1;
          const isNewJoiner = frame.rttMs === undefined && frame.viewerCount > prevCount;
          this.takeoverRelayViewerCounts.set(frame.profileId, frame.viewerCount);
          try {
            this.onTakeoverViewerCount?.(frame.profileId, frame.viewerCount, {
              pushIfUnchanged: isNewJoiner,
            });
          } catch {
            // Isolate viewer count callback errors.
          }
        }
        return;
      }
      if (!this.subscribeTakeoverStream) {
        return;
      }
      // Share the tunnel with control replies without accumulating a FIFO of
      // obsolete screen images. Keep one trailing repaint until TCP drains.
      let latest: Uint8Array | null = null;
      let drain: ReturnType<typeof setTimeout> | undefined;
      let detach: (() => void) | undefined;
      let disposed = false;
      const unsub = () => {
        if (disposed) return;
        disposed = true;
        clearTimeout(drain);
        latest = null;
        if (this.takeoverStreamUnsubs.get(frame.profileId) === unsub) {
          this.takeoverStreamUnsubs.delete(frame.profileId);
        }
        this.takeoverRelayViewerCounts.delete(frame.profileId);
        detach?.();
      };
      const flush = () => {
        drain = undefined;
        if (!latest || disposed) return;
        if (ws.bufferedAmount > 512 * 1024) {
          drain = setTimeout(flush, 50);
          drain.unref?.();
          return;
        }
        const packet = latest;
        latest = null;
        if (!this.safeSend(ws, packet)) unsub();
      };
      this.takeoverStreamUnsubs.set(frame.profileId, unsub);
      try {
        detach = this.subscribeTakeoverStream(
          frame.profileId,
          packet => {
            if (disposed) return;
            if (latest) {
              const prevBuf = latest.buffer.slice(latest.byteOffset, latest.byteOffset + latest.byteLength) as ArrayBuffer;
              const nextBuf = packet.buffer.slice(packet.byteOffset, packet.byteOffset + packet.byteLength) as ArrayBuffer;
              latest = new Uint8Array(coalesceTakeoverStreamPackets(prevBuf, nextBuf));
            } else {
              latest = packet;
            }
            if (!drain) flush();
          },
          () => {
            if (disposed) return;
            unsub();
            this.safeSend(ws, {
              type: "takeover_stream_ended",
              profileId: frame.profileId,
              reason: "session_ended",
            });
          },
        );
        // A missing or expired session may close during subscribe itself.
        if (disposed) {
          detach();
        } else if (frame.viewerCount !== undefined) {
          this.takeoverRelayViewerCounts.set(frame.profileId, frame.viewerCount);
          try {
            // subscribeTakeoverStream already emitted the full image; avoid double full-image push.
            this.onTakeoverViewerCount?.(frame.profileId, frame.viewerCount, {
              pushIfUnchanged: false,
            });
          } catch {
            // Isolate viewer count callback errors.
          }
        }
      } catch {
        unsub();
      }
      return;
    }

    if (frame.type === "takeover_input") {
      try {
        this.onTakeoverWsInput?.(frame.profileId, frame.event, {
          ...(frame.lockId ? { lockId: frame.lockId } : {}),
          ...(frame.sessionId ? { sessionId: frame.sessionId } : {}),
        });
      } catch {
        // Isolate fire-and-forget motion dispatch errors.
      }
      return;
    }

    if (frame.type === "mcp_request") {
      await this.handleMcpRequest(ws, frame);
      return;
    }

    if (frame.type === "takeover_request") {
      await this.handleTakeoverRequest(ws, frame);
    }
  }

  /**
   * Reconstruct a synthetic loopback Request for `/mcp`, invoke the local MCP handler,
   * and frame the allowlisted HTTP response back over the relay WebSocket.
   */
  private async handleTakeoverRequest(ws: WebSocket, frame: RelayTakeoverRequestWireFrame): Promise<void> {
    if (!this.dispatchTakeover) {
      this.safeSend(ws, {
        type: "takeover_response",
        id: frame.id,
        status: 501,
        ok: false,
        error: { code: "NOT_IMPLEMENTED", message: "Remote takeover is not enabled on this node" },
      });
      return;
    }

    const expectedConnGen = this.wsConnGen.get(ws) ?? this.currentConnGen;
    const isConnectionFresh = (): boolean =>
      !this.stopped && this.socket === ws && this.currentConnGen === expectedConnGen;

    // Prefer relative `ttlMs` anchored to local arrival time so cross-machine clock skew
    // between Cloudflare Workers and the daemon never causes false expirations.
    const localDeadlineMs =
      typeof frame.ttlMs === "number" && Number.isFinite(frame.ttlMs)
        ? Date.now() + frame.ttlMs
        : typeof frame.deadlineMs === "number" && Number.isFinite(frame.deadlineMs)
          ? frame.deadlineMs
          : undefined;

    if (typeof localDeadlineMs === "number" && Date.now() >= localDeadlineMs) {
      this.safeSend(ws, {
        type: "takeover_response",
        id: frame.id,
        status: 504,
        ok: false,
        data: { outcome: "rejected_before_dispatch" },
        error: { code: "TAKEOVER_EXPIRED", message: "Takeover request deadline elapsed before dispatch" },
      });
      return;
    }

    if (!isConnectionFresh()) {
      this.safeSend(ws, {
        type: "takeover_response",
        id: frame.id,
        status: 504,
        ok: false,
        data: { outcome: "rejected_before_dispatch" },
        error: { code: "TAKEOVER_EXPIRED", message: "Takeover request originated from a superseded connection" },
      });
      return;
    }

    try {
      const result = await this.dispatchTakeover(frame, {
        deadlineMs: localDeadlineMs,
        isConnectionFresh,
      });
      if (this.wsBinaryDeflate.has(ws) && result.data !== undefined) {
        const dataBytes = new TextEncoder().encode(JSON.stringify(result.data));
        if (dataBytes.byteLength >= RELAY_BINARY_COMPRESS_THRESHOLD_BYTES) {
          const packet = await encodeBinaryRelayFrame(
            {
              type: "takeover_response",
              id: frame.id,
              status: result.status,
              ok: result.ok,
              ...(result.error ? { error: result.error } : {}),
            },
            dataBytes,
            { compress: true }
          );
          this.safeSend(ws, packet);
          return;
        }
      }
      this.safeSend(ws, {
        type: "takeover_response",
        id: frame.id,
        ...result,
      });
    } catch {
      this.safeSend(ws, {
        type: "takeover_response",
        id: frame.id,
        status: 500,
        ok: false,
        error: { code: "INTERNAL_ERROR", message: "Local takeover dispatch failed" },
      });
    }
  }

  // Catalog listeners use a separate small pool so a pending listener never
  // consumes the ordinary tools/list or tools/call queue.
  private readonly catalogWaiters = new Map<string, AbortController>();

  private async handleCatalogListen(ws: WebSocket, frame: RelayMcpRequestFrame): Promise<void> {
    if (this.catalogWaiters.size >= 4 || this.catalogWaiters.has(frame.id)) {
      this.safeSend(ws, buildJsonErrorFrame(frame.id, 429, "RELAY_BUSY", "Catalog listener capacity reached"));
      return;
    }
    const controller = new AbortController();
    this.catalogWaiters.set(frame.id, controller);
    try {
      const response = await this.dispatchLocalMcp(new Request(LOCAL_LOOPBACK_MCP_URL, {
        method: "GET",
        signal: controller.signal,
        headers: filterAllowedHeaders(frame.headers, REQUEST_HEADER_ALLOWLIST),
      }), this.catalogGeneration.get(ws)!);
      const body = await readBoundedResponseBytes(response);
      this.safeSend(ws, {
        type: "mcp_response", id: frame.id, status: response.status,
        headers: filterAllowedHeaders(response.headers, RESPONSE_HEADER_ALLOWLIST),
        bodyBase64: Buffer.from(body).toString("base64"),
      });
    } catch {
      this.safeSend(ws, buildJsonErrorFrame(frame.id, 502, "BAD_GATEWAY", "Catalog listener failed"));
    } finally {
      if (this.catalogWaiters.get(frame.id) === controller) this.catalogWaiters.delete(frame.id);
    }
  }

  private async handleMcpRequest(
    ws: WebSocket,
    frame: RelayMcpRequestFrame,
    preDecodedBody?: Uint8Array<ArrayBuffer>
  ): Promise<void> {
    if (frame.method === "GET") return this.handleCatalogListen(ws, frame);

    let decodedBody: Uint8Array<ArrayBuffer> | undefined = preDecodedBody;
    if (decodedBody === undefined && frame.method === "POST" && frame.bodyBase64 !== null) {
      try {
        decodedBody = decodeBase64Payload(frame.bodyBase64);
      } catch (err) {
        if (err instanceof RelayBodyLimitError) {
          this.safeSend(ws, buildJsonErrorFrame(frame.id, 413, "PAYLOAD_TOO_LARGE", err.message));
          return;
        }
        this.safeSend(
          ws,
          buildJsonErrorFrame(frame.id, 400, "BAD_REQUEST", "Invalid relay request body encoding")
        );
        return;
      }
    }

    const { lane, isMutatingWrite, extendedTimeout } = classifyMcpRequestBody(decodedBody);
    const isControlLane = lane === "control";
    // Live status remains reachable behind a hung write, but cannot occupy ping/health slots.
    const probe = lane === "probe";
    const inFlight = probe ? this.inFlightProbes : isControlLane ? this.inFlightControlRequests : this.inFlightMcpRequests;
    const limit = probe ? 2 : isControlLane ? this.maxInFlightControlRequests : this.maxInFlightRequests;
    const queue = probe ? this.waitingProbes : isControlLane ? this.waitingControl : this.waiting;

    if (inFlight >= limit) {
      const busy = () => this.safeSend(ws, buildJsonErrorFrame(
        frame.id, 429, "RELAY_BUSY", "Local request queue full or timed out", { "retry-after": "1" }
      ));
      if (queue.length >= 8) {
        busy();
        return;
      }
      const timer = setTimeout(() => {
        const index = queue.findIndex((entry) => entry.timer === timer);
        if (index < 0) return;
        queue.splice(index, 1);
        if (this.socket === ws) busy();
      }, 2500);
      queue.push({ ws, frame, ...(decodedBody ? { preDecodedBody: decodedBody } : {}), timer });
      return;
    }

    if (probe) this.inFlightProbes += 1;
    else if (isControlLane) this.inFlightControlRequests += 1;
    else this.inFlightMcpRequests += 1;

    const controller = new AbortController();
    this.activeDispatches.add(controller);
    let timeoutTimer: ReturnType<typeof setTimeout> | null = null;

    try {
      const filteredRequestHeaders = filterAllowedHeaders(frame.headers, REQUEST_HEADER_ALLOWLIST);
      const requestInit: RequestInit = {
        method: frame.method,
        headers: filteredRequestHeaders,
        signal: controller.signal,
      };
      if (decodedBody !== undefined && decodedBody.byteLength > 0) {
        requestInit.body = decodedBody;
      }

      const syntheticRequest = new Request(LOCAL_LOOPBACK_MCP_URL, requestInit);
      const connGen = this.catalogGeneration.get(ws)!;

      try {
        const delivered: Array<() => void> = [];
        const dispatchTimeoutMs =
          (isControlLane || probe) && !extendedTimeout
            ? this.controlDispatchTimeoutMs
            : this.mcpDispatchTimeoutMs;
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutTimer = setTimeout(() => {
            controller.abort();
            reject(new RelayDispatchTimeoutError());
          }, dispatchTimeoutMs);
          timeoutTimer.unref?.();
        });
        const responseData = await Promise.race([
          mcpRequestSignal.run(controller.signal, () =>
            relayCompletion.run(delivered, async () => {
              const localResponse = await this.dispatchLocalMcp(syntheticRequest, connGen);
              const responseBytes = await readBoundedResponseBytes(localResponse);
              return { localResponse, responseBytes };
            })
          ),
          timeoutPromise,
        ]);
        const responseHeaders = filterAllowedHeaders(
          responseData.localResponse.headers,
          RESPONSE_HEADER_ALLOWLIST
        );
        let sent: boolean;
        if (this.wsBinaryDeflate.has(ws)) {
          const contentType = responseHeaders["content-type"] ?? "";
          const skipCompress = /^(?:image|video|audio)\//i.test(contentType);
          const packet = await encodeBinaryRelayFrame(
            {
              type: "mcp_response",
              id: frame.id,
              status: responseData.localResponse.status,
              headers: responseHeaders,
            },
            responseData.responseBytes,
            { compress: !skipCompress }
          );
          sent = this.safeSend(ws, packet);
        } else {
          const responseFrame: RelayMcpResponseFrame = {
            type: "mcp_response",
            id: frame.id,
            status: responseData.localResponse.status,
            headers: responseHeaders,
            bodyBase64: Buffer.from(responseData.responseBytes).toString("base64"),
          };
          sent = this.safeSend(ws, responseFrame);
        }
        if (sent) for (const finish of delivered) finish();
        else controller.abort();
      } catch (err) {
        // A failed response read/encode is a lost delivery even if the socket is still open.
        const wasAborted = controller.signal.aborted;
        controller.abort();
        if (err instanceof RelayBodyLimitError) {
          this.safeSend(ws, buildJsonErrorFrame(frame.id, 502, "PAYLOAD_TOO_LARGE", err.message));
          return;
        }
        if (err instanceof RelayDispatchTimeoutError) {
          const connection = relayDiagnostics(this.getStatus(), this.daemonVersion);
          if (isMutatingWrite) {
            this.safeSend(
              ws,
              buildJsonErrorFrame(
                frame.id,
                504,
                "UNKNOWN_OUTCOME",
                "Browser operation timed out. Reconcile with read_page and read_daemon_logs before retrying.",
                undefined, connection
              )
            );
          } else {
            this.safeSend(
              ws,
              buildJsonErrorFrame(frame.id, 504, "RELAY_DISPATCH_TIMEOUT", "Local MCP dispatch timed out", undefined, connection)
            );
          }
          return;
        }
        const socketDropped = this.socket !== ws || ws.readyState !== WebSocket.OPEN;
        if (socketDropped || wasAborted || isMutatingWrite) {
          if (!socketDropped) {
            this.safeSend(
              ws,
              buildJsonErrorFrame(
                frame.id,
                503,
                isMutatingWrite ? "UNKNOWN_OUTCOME" : "RELAY_DISCONNECTED",
                isMutatingWrite
                  ? "Relay connection interrupted mid-write. Reconcile with read_page and read_daemon_logs before retrying."
                  : "Relay connection interrupted during dispatch; safe to retry.",
                undefined, relayDiagnostics(this.getStatus(), this.daemonVersion)
              )
            );
          }
          return;
        }
        // Return a static error message so internal paths, tokens, or stack details never leak.
        this.safeSend(
          ws,
          buildJsonErrorFrame(frame.id, 500, "INTERNAL_ERROR", "Local MCP dispatch failed")
        );
      }
    } finally {
      if (timeoutTimer !== null) clearTimeout(timeoutTimer);
      if (this.activeDispatches.delete(controller)) this.releaseDispatchSlot(ws, lane);
    }
  }

  private releaseDispatchSlot(ws: WebSocket, lane: "control" | "probe" | "browser"): void {
    if (this.socket !== ws || this.stopped) return;
    const probe = lane === "probe";
    const isControlLane = lane === "control";
    const queue = probe ? this.waitingProbes : isControlLane ? this.waitingControl : this.waiting;
    if (probe) this.inFlightProbes -= 1;
    else if (isControlLane) this.inFlightControlRequests -= 1;
    else this.inFlightMcpRequests -= 1;
    const next = queue.shift();
    if (next) {
      clearTimeout(next.timer);
      if (this.socket === next.ws && !this.stopped) {
        void this.handleMcpRequest(next.ws, next.frame, next.preDecodedBody);
      }
    }
  }
}
