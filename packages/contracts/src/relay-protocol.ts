/**
 * Zero-dependency canonical wire protocol helpers for the HansOnHub relay.
 * Shared verbatim by the daemon (`@hansonhub/contracts/relay`) and the Cloudflare
 * Workers relay (`relay/src/protocol.ts`) so framing, header allowlists, payload
 * ceilings, constant-time secret comparison, and Web Crypto helpers never drift.
 */

export const RELAY_FREE_MAX_BODY_BYTES = 512 * 1024;
export const RELAY_MAX_BODY_BYTES = 1024 * 1024;
export const RELAY_FREE_MONTHLY_CALL_CAP = 1_000;
export const RELAY_MAX_BASE64_CHARS = Math.ceil(RELAY_MAX_BODY_BYTES / 3) * 4;
export const RELAY_REQUEST_TIMEOUT_MS = 30_000;
export const RELAY_SECRET_HEADER = "x-hansonhub-relay-secret";
export const RELAY_INTERNAL_TIER_HEADER = "x-hansonhub-relay-tier";
export const RELAY_OAUTH_CLIENT_ID_HEADER = "x-hansonhub-oauth-client-id";
export const RELAY_OAUTH_CLIENT_NAME_HEADER = "x-hansonhub-oauth-client-name";
export const RELAY_PROTOCOL_VERSION_HEADER = "x-hansonhub-protocol-version";
export const RELAY_MIN_SECRET_LENGTH = 16;

export type RelayTier = "free" | "relay" | "pro" | "cloud" | "team" | "enterprise";

export interface RelayTierLimits {
  readonly maxRequestsPerMinute: number;
  readonly maxInFlight: number;
  readonly maxBodyBytes: number;
}

/** Fair-use per-node in-memory quotas keyed by verified Supabase relay tier. */
export const RELAY_TIER_LIMITS: Readonly<Record<RelayTier, RelayTierLimits>> = {
  free: {
    maxRequestsPerMinute: 60,
    maxInFlight: 4,
    maxBodyBytes: RELAY_FREE_MAX_BODY_BYTES,
  },
  relay: {
    maxRequestsPerMinute: 240,
    maxInFlight: 8,
    maxBodyBytes: RELAY_MAX_BODY_BYTES,
  },
  pro: {
    maxRequestsPerMinute: 240,
    maxInFlight: 8,
    maxBodyBytes: RELAY_MAX_BODY_BYTES,
  },
  cloud: {
    maxRequestsPerMinute: 240,
    maxInFlight: 8,
    maxBodyBytes: RELAY_MAX_BODY_BYTES,
  },
  team: {
    maxRequestsPerMinute: 240,
    maxInFlight: 8,
    maxBodyBytes: RELAY_MAX_BODY_BYTES,
  },
  enterprise: {
    maxRequestsPerMinute: 240,
    maxInFlight: 8,
    maxBodyBytes: RELAY_MAX_BODY_BYTES,
  },
};

export const RELAY_NODE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const HEADER_CONTROL_CHAR_PATTERN = /[\r\n\0]/;
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const BASE64_ENCODE_CHUNK_BYTES = 32 * 1024;

export const ALLOWED_MCP_METHODS = new Set<string>(["POST", "DELETE", "GET"]);
export const RELAY_CATALOG_CAPABILITY_HEADER = "x-hansonhub-catalog-listen";
export const RELAY_CATALOG_NOTIFY_SSE =
  'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n';
export const RELAY_CATALOG_IDLE_SSE = "retry: 2000\n: catalog unchanged\n\n";
const CATALOG_PROTOCOLS = new Set(["2025-03-26", "2025-06-18", "2025-11-25"]);

export function isCatalogListen(headers: Headers): boolean {
  const session = headers.get("mcp-session-id")?.trim() ?? "";
  return (
    /^[A-Za-z0-9_-]{1,128}$/.test(session) &&
    headers
      .get("accept")
      ?.split(",")
      .some((value) => value.trim() === "text/event-stream") === true &&
    !headers.has("last-event-id") &&
    CATALOG_PROTOCOLS.has(headers.get("mcp-protocol-version") ?? "2025-03-26")
  );
}

/** Strictly allowlisted MCP request headers forwarded across the relay tunnel. */
export const RELAY_REQUEST_HEADER_ALLOWLIST = [
  "authorization",
  "accept",
  "content-type",
  "mcp-session-id",
  "mcp-protocol-version",
  "last-event-id",
  // Trusted OAuth identity headers: stripped from external ingress and attached only after
  // token verification succeeds so the Durable Object can forward them to the daemon.
  RELAY_OAUTH_CLIENT_ID_HEADER,
  RELAY_OAUTH_CLIENT_NAME_HEADER,
] as const;

/** Strictly allowlisted MCP response headers returned through the relay tunnel. */
export const RELAY_RESPONSE_HEADER_ALLOWLIST = [
  "content-type",
  "mcp-session-id",
  "mcp-protocol-version",
  "www-authenticate",
  "retry-after",
] as const;

export const FORWARDED_REQUEST_HEADERS: ReadonlySet<string> = new Set<string>(
  RELAY_REQUEST_HEADER_ALLOWLIST,
);

export const FORWARDED_RESPONSE_HEADERS: ReadonlySet<string> = new Set<string>(
  RELAY_RESPONSE_HEADER_ALLOWLIST,
);

export const SECURITY_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
};

export type RelayMcpMethod = "POST" | "DELETE" | "GET";

export interface RelayMcpRequestFrame {
  type: "mcp_request";
  id: string;
  method: RelayMcpMethod;
  headers: Record<string, string>;
  bodyBase64: string | null;
}

export interface RelayMcpResponseFrame {
  type: "mcp_response";
  id: string;
  status: number;
  headers: Record<string, string>;
  bodyBase64: string;
}

export interface RelayPingFrame {
  type: "ping";
  ts: number;
}

export interface RelayPongFrame {
  type: "pong";
  ts: number;
}

export const RELAY_TAKEOVER_ACTIONS = [
  "start",
  "frame",
  "input",
  "set_mode",
  "take_control",
  "release_control",
  "set_bandwidth",
  "autofill",
  "resume",
  "stop",
  "review_screenshot",
  "challenges_list",
  "challenge_respond",
  "challenge_cancel",
  "vault_setup",
  "vault_plugin_decision",
] as const;

export type RelayTakeoverAction = (typeof RELAY_TAKEOVER_ACTIONS)[number];

export const ALLOWED_TAKEOVER_ACTIONS: ReadonlySet<string> = new Set<string>(
  RELAY_TAKEOVER_ACTIONS,
);

export function isAllowedTakeoverAction(value: unknown): value is RelayTakeoverAction {
  return typeof value === "string" && ALLOWED_TAKEOVER_ACTIONS.has(value);
}

export interface RelayTakeoverRequestFrame {
  type: "takeover_request";
  id: string;
  profileId: string;
  action: RelayTakeoverAction;
  payload?: Record<string, unknown>;
}

export interface RelayTakeoverResponseFrame {
  type: "takeover_response";
  id: string;
  status: number;
  ok: boolean;
  data?: unknown;
  error?: { code: string; message: string };
}

export type RelayFrame =
  | RelayMcpRequestFrame
  | RelayMcpResponseFrame
  | RelayTakeoverRequestFrame
  | RelayTakeoverResponseFrame
  | RelayPingFrame
  | RelayPongFrame;

export class RelayPayloadTooLargeError extends Error {
  constructor(message = "Payload exceeds maximum relay body limit") {
    super(message);
    this.name = "RelayPayloadTooLargeError";
  }
}

export class RelayProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RelayProtocolError";
  }
}

export class RelayRequestTimeoutError extends Error {
  constructor(message = "Timed out reading MCP request body") {
    super(message);
    this.name = "RelayRequestTimeoutError";
  }
}

/** Validate a relay node identifier against the strict lowercase routing pattern. */
export function isValidNodeId(value: string): boolean {
  return RELAY_NODE_ID_PATTERN.test(value);
}

/** Narrow an HTTP method string to the MCP Streamable HTTP method allowlist. */
export function isAllowedMcpMethod(method: string): method is RelayMcpMethod {
  return ALLOWED_MCP_METHODS.has(method);
}

/** Normalize an untrusted tier string into a valid RelayTier, defaulting safely to `free`. */
export function normalizeRelayTier(value: unknown): RelayTier {
  if (typeof value !== "string") {
    return "free";
  }
  const normalized = value.trim().toLowerCase();
  if (
    normalized === "free" ||
    normalized === "relay" ||
    normalized === "pro" ||
    normalized === "cloud" ||
    normalized === "team" ||
    normalized === "enterprise"
  ) {
    return normalized;
  }
  return "free";
}

/** Compute a lowercase SHA-256 hex digest using Web Crypto for per-node pairing token auth. */
export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const digestBytes = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < digestBytes.length; i += 1) {
    hex += (digestBytes[i] ?? 0).toString(16).padStart(2, "0");
  }
  return hex;
}

/** Compute an unpadded base64url SHA-256 digest (RFC 7636 PKCE S256 code challenge). */
export async function sha256Base64Url(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const digestBytes = new Uint8Array(digest);
  let binary = "";
  for (let i = 0; i < digestBytes.length; i += 1) {
    binary += String.fromCharCode(digestBytes[i] ?? 0);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * Constant-time UTF-8 string comparison for shared relay secrets.
 * Always scans the full length of the longer input to avoid early-exit timing leaks.
 */
export function constantTimeEqual(left: string, right: string): boolean {
  const encoder = new TextEncoder();
  const leftBytes = encoder.encode(left);
  const rightBytes = encoder.encode(right);
  const maxLen = Math.max(leftBytes.length, rightBytes.length);

  if (maxLen === 0) {
    return false;
  }

  let diff = leftBytes.length ^ rightBytes.length;
  for (let i = 0; i < maxLen; i += 1) {
    diff |= (leftBytes[i] ?? 0) ^ (rightBytes[i] ?? 0);
  }

  return diff === 0;
}

function filterHeaderEntries(
  source: Headers | Record<string, string>,
  allowlist: ReadonlySet<string>,
): Record<string, string> {
  const filtered: Record<string, string> = {};
  const recordHeader = (rawKey: string, rawValue: string): void => {
    const key = rawKey.toLowerCase();
    if (!allowlist.has(key) || HEADER_CONTROL_CHAR_PATTERN.test(rawValue)) {
      return;
    }
    filtered[key] = rawValue;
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

  return filtered;
}

/** Keep only allowlisted MCP request headers and drop cookies, Host, Origin, tier, and relay secrets. */
export function filterRequestHeaders(
  headers: Headers | Record<string, string>,
): Record<string, string> {
  return filterHeaderEntries(headers, FORWARDED_REQUEST_HEADERS);
}

/** Keep only allowlisted MCP response headers before returning to remote clients. */
export function filterResponseHeaders(
  headers: Headers | Record<string, string>,
): Record<string, string> {
  return filterHeaderEntries(headers, FORWARDED_RESPONSE_HEADERS);
}

/** Force zero-cache and defensive security headers on every response leaving the relay. */
export function applySecurityHeaders(headers: Headers): Headers {
  for (const [key, value] of Object.entries(SECURITY_RESPONSE_HEADERS)) {
    headers.set(key, value);
  }
  return headers;
}

/** Build a JSON HTTP response with mandatory no-store security headers. */
export function jsonSecurityResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  applySecurityHeaders(headers);
  return new Response(JSON.stringify(body), { status, headers });
}

/**
 * Encode binary bytes to standard base64 in bounded chunks so large payloads up to the
 * protocol ceiling never overflow the JS argument stack.
 */
export function encodeBytesToBase64(
  bytes: Uint8Array,
  maxBytes: number = RELAY_MAX_BODY_BYTES,
): string {
  if (bytes.byteLength > maxBytes) {
    throw new RelayPayloadTooLargeError();
  }
  if (bytes.byteLength === 0) {
    return "";
  }

  let binary = "";
  for (let offset = 0; offset < bytes.byteLength; offset += BASE64_ENCODE_CHUNK_BYTES) {
    const end = Math.min(offset + BASE64_ENCODE_CHUNK_BYTES, bytes.byteLength);
    let chunkStr = "";
    for (let i = offset; i < end; i += 1) {
      chunkStr += String.fromCharCode(bytes[i] ?? 0);
    }
    binary += chunkStr;
  }

  return btoa(binary);
}

/**
 * Decode a base64 string into an ArrayBuffer-backed Uint8Array while enforcing
 * both encoded character length and decoded byte length limits.
 */
export function decodeBase64ToBytes(
  base64: string,
  maxBytes: number = RELAY_MAX_BODY_BYTES,
): Uint8Array<ArrayBuffer> {
  const maxEncodedChars = Math.ceil(maxBytes / 3) * 4;
  if (base64.length > maxEncodedChars) {
    throw new RelayPayloadTooLargeError();
  }
  if (base64.length === 0) {
    return new Uint8Array(new ArrayBuffer(0));
  }
  if (base64.length % 4 !== 0 || !BASE64_PATTERN.test(base64)) {
    throw new RelayProtocolError("Invalid base64 payload");
  }

  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new RelayProtocolError("Invalid base64 payload");
  }

  if (binary.length > maxBytes) {
    throw new RelayPayloadTooLargeError();
  }

  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Stream a Request or Response body into a single Uint8Array while strictly enforcing
 * the supplied byte cap (via Content-Length fast-fail and incremental byte accounting)
 * and an optional upload-read deadline so stalled clients cannot pin admission slots.
 */
export async function readBoundedBodyBytes(
  message: Request | Response,
  maxBytes: number = RELAY_MAX_BODY_BYTES,
  timeoutMs?: number,
): Promise<Uint8Array<ArrayBuffer>> {
  const rawLength = message.headers.get("content-length");
  if (rawLength !== null) {
    const parsedLength = Number(rawLength);
    if (Number.isFinite(parsedLength) && parsedLength > maxBytes) {
      throw new RelayPayloadTooLargeError();
    }
  }

  if (!message.body) {
    return new Uint8Array(new ArrayBuffer(0));
  }

  const reader = message.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;

  const timeoutPromise =
    timeoutMs !== undefined && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            timedOut = true;
            reject(new RelayRequestTimeoutError());
            void reader.cancel().catch(() => undefined);
          }, timeoutMs);
        })
      : null;

  try {
    while (true) {
      const readPromise = reader.read();
      if (timeoutPromise) {
        readPromise.catch(() => undefined);
      }
      const { done, value } = timeoutPromise
        ? await Promise.race([readPromise, timeoutPromise])
        : await readPromise;
      if (timedOut) {
        throw new RelayRequestTimeoutError();
      }
      if (done) {
        break;
      }
      if (!value || value.byteLength === 0) {
        continue;
      }
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new RelayPayloadTooLargeError();
      }
      chunks.push(value);
    }
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
    try {
      reader.releaseLock();
    } catch {
      // Lock may already be released after a timeout-triggered cancel.
    }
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

function isStringRecord(value: unknown): value is Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  for (const entry of Object.values(value)) {
    if (typeof entry !== "string") {
      return false;
    }
  }
  return true;
}

/**
 * Parse and validate an inbound JSON WebSocket frame without logging raw payloads.
 * Returns `null` when malformed or outside protocol bounds.
 */
export function parseRelayFrame(raw: string): RelayFrame | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return null;
  }

  const record = parsed as Record<string, unknown>;
  const frameType = record.type;

  if (frameType === "ping" || frameType === "pong") {
    if (typeof record.ts !== "number" || !Number.isFinite(record.ts) || record.ts < 0) {
      return null;
    }
    return { type: frameType, ts: record.ts };
  }

  if (frameType === "mcp_request") {
    if (
      typeof record.id !== "string" ||
      record.id.length === 0 ||
      record.id.length > 128 ||
      typeof record.method !== "string" ||
      !isAllowedMcpMethod(record.method) ||
      !isStringRecord(record.headers)
    ) {
      return null;
    }
    if (
      record.bodyBase64 !== null &&
      (typeof record.bodyBase64 !== "string" || record.bodyBase64.length > RELAY_MAX_BASE64_CHARS)
    ) {
      return null;
    }
    return {
      type: "mcp_request",
      id: record.id,
      method: record.method,
      headers: filterRequestHeaders(record.headers),
      bodyBase64: record.bodyBase64,
    };
  }

  if (frameType === "mcp_response") {
    if (
      typeof record.id !== "string" ||
      record.id.length === 0 ||
      record.id.length > 128 ||
      typeof record.status !== "number" ||
      !Number.isInteger(record.status) ||
      record.status < 100 ||
      record.status > 599 ||
      !isStringRecord(record.headers) ||
      typeof record.bodyBase64 !== "string" ||
      record.bodyBase64.length > RELAY_MAX_BASE64_CHARS
    ) {
      return null;
    }
    return {
      type: "mcp_response",
      id: record.id,
      status: record.status,
      headers: filterResponseHeaders(record.headers),
      bodyBase64: record.bodyBase64,
    };
  }

  if (frameType === "takeover_request") {
    if (
      typeof record.id !== "string" ||
      record.id.length === 0 ||
      record.id.length > 128 ||
      typeof record.profileId !== "string" ||
      record.profileId.length === 0 ||
      record.profileId.length > 128 ||
      !isAllowedTakeoverAction(record.action)
    ) {
      return null;
    }
    const payload =
      record.payload !== undefined &&
      typeof record.payload === "object" &&
      record.payload !== null &&
      !Array.isArray(record.payload)
        ? (record.payload as Record<string, unknown>)
        : undefined;
    return {
      type: "takeover_request",
      id: record.id,
      profileId: record.profileId,
      action: record.action,
      ...(payload ? { payload } : {}),
    };
  }

  if (frameType === "takeover_response") {
    if (
      typeof record.id !== "string" ||
      record.id.length === 0 ||
      record.id.length > 128 ||
      typeof record.status !== "number" ||
      !Number.isInteger(record.status) ||
      record.status < 100 ||
      record.status > 599 ||
      typeof record.ok !== "boolean"
    ) {
      return null;
    }
    const errObj =
      typeof record.error === "object" &&
      record.error !== null &&
      !Array.isArray(record.error) &&
      typeof (record.error as Record<string, unknown>).code === "string" &&
      typeof (record.error as Record<string, unknown>).message === "string"
        ? {
            code: (record.error as { code: string }).code,
            message: (record.error as { message: string }).message,
          }
        : undefined;
    return {
      type: "takeover_response",
      id: record.id,
      status: record.status,
      ok: record.ok,
      ...(record.data !== undefined ? { data: record.data } : {}),
      ...(errObj ? { error: errObj } : {}),
    };
  }

  return null;
}
