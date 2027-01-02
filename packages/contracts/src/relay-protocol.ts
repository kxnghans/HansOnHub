/**
 * Zero-dependency canonical wire protocol helpers for the HansOnHub relay.
 * Shared verbatim by the daemon (`@hansonhub/contracts/relay`) and the Cloudflare
 * Workers relay (`relay/src/protocol.ts`) so framing, header allowlists, payload
 * ceilings, constant-time secret comparison, and Web Crypto helpers never drift.
 */

import { z } from "zod";
import type { PopupDecision } from "./controls";

/** Only exact hosted origins identify a Portal. Never infer deployment from a CLI version. */
export const DEFAULT_PORTAL_ORIGIN = "https://hansonhub.dev";
export const BETA_PORTAL_ORIGIN = "https://beta.hansonhub.dev";
const PORTAL_LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function parseOptionalPortalOrigin(override?: string | null): string | null {
  const trimmed = override?.trim();
  if (!trimmed) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.username || parsed.password) return null;
  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && PORTAL_LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  if (!isHttps && !isLoopbackHttp) return null;
  return parsed.origin;
}

/**
 * Validate and normalize an optional Portal origin override, falling back to
 * `DEFAULT_PORTAL_ORIGIN` (`https://hansonhub.dev`). Strictly runtime-free:
 * callers pass environment or config overrides explicitly.
 */
export function resolvePortalOrigin(override?: string | null): string {
  return parseOptionalPortalOrigin(override) ?? DEFAULT_PORTAL_ORIGIN;
}

export function relayLane(origin?: string | null, portalOverride?: string | null) {
  const overridePortal = parseOptionalPortalOrigin(portalOverride);
  if (!origin) return { lane: "local", relayHost: null, portalOrigin: overridePortal } as const;
  let url: URL;
  try {
    url = new URL(origin);
    if (url.username || url.password || !["http:", "https:"].includes(url.protocol)) throw Error();
  } catch {
    return { lane: "custom", relayHost: null, portalOrigin: overridePortal } as const;
  }
  const relayHost = url.host;
  if (url.origin === "https://relay.hansonhub.dev") {
    return { lane: "production", relayHost, portalOrigin: overridePortal ?? DEFAULT_PORTAL_ORIGIN } as const;
  }
  if (url.origin === "https://beta-relay.hansonhub.dev" || url.origin === "https://qa-relay.hansonhub.dev") {
    return { lane: "beta", relayHost, portalOrigin: overridePortal ?? BETA_PORTAL_ORIGIN } as const;
  }
  return { lane: "custom", relayHost, portalOrigin: overridePortal } as const;
}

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
export const RELAY_BINARY_DEFLATE_CAPABILITY = "binary_deflate_v1";
export const RELAY_TAKEOVER_WS_CAPABILITY = "takeover_ws_v1";
export const RELAY_TAKEOVER_WS_INPUT_CAPABILITY = "takeover_ws_input_v1";
export const RELAY_WS_HIBERNATION_PING_CAPABILITY = "ws_hibernation_ping_v1";
export const RELAY_WS_HIBERNATION_PING = "hh:ping";
export const RELAY_WS_HIBERNATION_PONG = "hh:pong";
export const RELAY_TAKEOVER_WEBRTC_CAPABILITY = "takeover_webrtc_v1";
export const RELAY_TAKEOVER_WEBCODECS_CAPABILITY = "takeover_webcodecs_v1";
export const RELAY_NEGOTIATED_CAPABILITIES = [
  "catalog_listen",
  RELAY_BINARY_DEFLATE_CAPABILITY,
  RELAY_TAKEOVER_WS_CAPABILITY,
  RELAY_TAKEOVER_WS_INPUT_CAPABILITY,
  RELAY_WS_HIBERNATION_PING_CAPABILITY,
  RELAY_TAKEOVER_WEBRTC_CAPABILITY,
  RELAY_TAKEOVER_WEBCODECS_CAPABILITY,
] as const;
export type RelayNegotiatedCapability = (typeof RELAY_NEGOTIATED_CAPABILITIES)[number];
export interface ServiceUpdateSnapshot {
  installMode: "managed" | "manual";
  canRemoteUpdate: boolean;
  activeTabs: number;
  updateState: "pending" | "downloading" | "waiting" | "restarting" | "failed" | "current";
  updateVersion?: string;
}

export const WEBRTC_MAX_SDP_BYTES = 64 * 1024;
export const WEBRTC_MAX_ICE_CANDIDATE_CHARS = 2 * 1024;
export const WEBRTC_MAX_CODEC_CONFIG_BASE64_CHARS = 8 * 1024;
export const RELAY_WEBCODECS_VERSION = 0x02;
export const RELAY_WEBCODECS_FLAG_KEYFRAME = 0x01;
export const RELAY_BINARY_COMPRESS_THRESHOLD_BYTES = 1024;
const RELAY_BINARY_MAGIC_0 = 0x48; // 'H'
const RELAY_BINARY_MAGIC_1 = 0x48; // 'H'
const RELAY_BINARY_VERSION = 0x01;
const RELAY_BINARY_FLAG_DEFLATE_RAW = 0x01;
const RELAY_BINARY_MAX_HEADER_BYTES = 64 * 1024;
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
      .some((value) => value.split(";")[0]?.trim().toLowerCase() === "text/event-stream") === true &&
    !(headers.get("last-event-id")?.trim()) &&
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
  capabilities?: readonly string[];
}

export const RELAY_TAKEOVER_ACTIONS = [
  "start",
  "frame",
  "input",
  "set_mode",
  "take_control",
  "release_control",
  "close_session",
  "ack_fence",
  "set_bandwidth",
  "autofill",
  "list_vault_accounts",
  "reveal_vault_secret",
  "resume",
  "stop",
  "review_screenshot",
  "challenges_list",
  "challenge_respond",
  "challenge_cancel",
  "vault_setup",
  "vault_plugin_decision",
  "vaults_keys",
  "vaults_infisical_scope",
  "vaults_bindings",
  "skills_list",
  "daemon_update",
  "webrtc_signal",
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
  error?: { code: string; message: string; details?: PendingRecoveryDetails };
}

export interface PendingRecoveryDetails {
  reasonCode: "PENDING_RECOVERY_REQUIRES_CONFIRM";
  pending: string;
  origin: string | null;
  paused: boolean;
}

// The journal also contains owner and target metadata. Never forward arbitrary error details.
export function pendingRecoveryDetails(code: unknown, value: unknown): PendingRecoveryDetails | undefined {
  if (code !== "PENDING_RECOVERY_REQUIRES_CONFIRM" || !value || typeof value !== "object") return;
  const { reasonCode, pending, origin, paused } = value as Record<string, unknown>;
  if (reasonCode !== code || typeof paused !== "boolean" || typeof pending !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pending)) return;
  if (origin != null) {
    if (typeof origin !== "string" || !/^https?:\/\//.test(origin)) return;
    try {
      if (new URL(origin).origin !== origin) return;
    } catch {
      return;
    }
  }
  return { reasonCode: code, pending, origin: origin ?? null, paused };
}

export function parseTakeoverError(value: unknown): RelayTakeoverResponseFrame["error"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const { code, message, details } = value as Record<string, unknown>;
  if (typeof code !== "string" || typeof message !== "string") return;
  const safe = pendingRecoveryDetails(code, details);
  return { code, message, ...(safe ? { details: safe } : {}) };
}

export interface RelayTakeoverSubscribeFrame {
  type: "takeover_subscribe";
  profileId: string;
  active: boolean;
  /** Optional measured viewer RTT (ms) used by the node for adaptive quality stepping. */
  rttMs?: number;
  /** Optional live count of remote viewers currently attached through the Relay DO. */
  viewerCount?: number;
}

export interface RelayTakeoverStreamEndedFrame {
  type: "takeover_stream_ended";
  profileId: string;
  reason?: string;
}

export const TAKEOVER_DIALOG_TYPES = ["alert", "confirm", "prompt", "beforeunload"] as const;
export type TakeoverDialogType = (typeof TAKEOVER_DIALOG_TYPES)[number];

/** Active JavaScript dialog surfaced during live takeover so operators can respond safely. */
export interface TakeoverDialogPrompt {
  dialogId: string;
  dialogType: TakeoverDialogType;
  origin: string;
  message: string;
  defaultValue?: string;
}

/** Browser permission prompt surfaced alongside its effective `Pop-ups` policy decision mode. */
export interface BrowserPermissionPrompt {
  promptId: string;
  permission: string;
  origin: string;
  decisionMode: PopupDecision;
}

export type RelayTakeoverMotionEvent =
  | { type: "scroll"; x: number; y: number; deltaX: number; deltaY: number }
  | { type: "move"; x: number; y: number; buttons?: number };

const WebRtcSessionIdentityFields = {
  sessionId: z.string().trim().min(1).max(128),
  peerId: z.string().trim().min(1).max(128),
  generation: z.number().int().positive(),
};

const BoundedSdpSchema = z
  .string()
  .min(1)
  .max(WEBRTC_MAX_SDP_BYTES)
  .refine(
    (sdp) => new TextEncoder().encode(sdp).byteLength <= WEBRTC_MAX_SDP_BYTES,
    "SDP exceeds 64 KiB byte limit",
  );

export const WebRtcSignalMessageSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("offer"),
      ...WebRtcSessionIdentityFields,
      sdp: BoundedSdpSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("answer"),
      ...WebRtcSessionIdentityFields,
      sdp: BoundedSdpSchema,
    })
    .strict(),
  z
    .object({
      type: z.literal("ice_candidate"),
      ...WebRtcSessionIdentityFields,
      candidate: z.string().min(1).max(WEBRTC_MAX_ICE_CANDIDATE_CHARS),
      sdpMid: z.string().max(128).nullable().optional(),
      sdpMLineIndex: z.number().int().min(0).max(64).nullable().optional(),
      usernameFragment: z.string().max(256).nullable().optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("close"),
      ...WebRtcSessionIdentityFields,
      reason: z.string().max(256).optional(),
    })
    .strict(),
]);

export type WebRtcSignalMessage = z.infer<typeof WebRtcSignalMessageSchema>;

export const WEBCODECS_CODECS = ["vp8", "vp9", "avc1", "av01"] as const;
export const WebCodecsCodecSchema = z.enum(WEBCODECS_CODECS);
export type WebCodecsCodec = z.infer<typeof WebCodecsCodecSchema>;

export const WebCodecsFrameHeaderSchema = z
  .object({
    codec: WebCodecsCodecSchema,
    keyframe: z.boolean(),
    timestampUs: z.number().finite().nonnegative(),
    durationUs: z.number().finite().nonnegative().optional(),
    width: z.number().int().min(1).max(16_384),
    height: z.number().int().min(1).max(16_384),
    revision: z.number().int().nonnegative(),
    codecConfigBase64: z
      .string()
      .min(1)
      .max(WEBRTC_MAX_CODEC_CONFIG_BASE64_CHARS)
      .regex(BASE64_PATTERN, "Invalid base64 codec configuration")
      .optional(),
  })
  .strict();

export type WebCodecsFrameHeader = z.infer<typeof WebCodecsFrameHeaderSchema>;

export interface RelayTakeoverInputFrame {
  type: "takeover_input";
  profileId: string;
  lockId?: string;
  sessionId?: string;
  event: RelayTakeoverMotionEvent;
}

/** Validate a low-latency non-secret motion event (`scroll` or `move`) safe for WebSocket multiplexing. */
export function parseTakeoverMotionEvent(raw: unknown): RelayTakeoverMotionEvent | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const x = typeof rec.x === "number" && Number.isFinite(rec.x) && rec.x >= 0 && rec.x <= 16_384 ? rec.x : null;
  const y = typeof rec.y === "number" && Number.isFinite(rec.y) && rec.y >= 0 && rec.y <= 16_384 ? rec.y : null;
  if (x === null || y === null) return null;
  if (rec.type === "scroll") {
    const deltaX =
      typeof rec.deltaX === "number" && Number.isFinite(rec.deltaX) && rec.deltaX >= -10_000 && rec.deltaX <= 10_000
        ? rec.deltaX
        : null;
    const deltaY =
      typeof rec.deltaY === "number" && Number.isFinite(rec.deltaY) && rec.deltaY >= -10_000 && rec.deltaY <= 10_000
        ? rec.deltaY
        : null;
    if (deltaX === null || deltaY === null) return null;
    return { type: "scroll", x, y, deltaX, deltaY };
  }
  if (rec.type === "move") {
    const buttons =
      rec.buttons === undefined
        ? undefined
        : typeof rec.buttons === "number" && Number.isInteger(rec.buttons) && rec.buttons >= 0 && rec.buttons <= 7
          ? rec.buttons
          : null;
    if (buttons === null) return null;
    return buttons !== undefined ? { type: "move", x, y, buttons } : { type: "move", x, y };
  }
  return null;
}

export type RelayFrame =
  | RelayMcpRequestFrame
  | RelayMcpResponseFrame
  | RelayTakeoverRequestFrame
  | RelayTakeoverResponseFrame
  | RelayTakeoverSubscribeFrame
  | RelayTakeoverStreamEndedFrame
  | RelayTakeoverInputFrame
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

export function isStringRecord(value: unknown): value is Record<string, string> {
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
    const errObj = parseTakeoverError(record.error);
    return {
      type: "takeover_response",
      id: record.id,
      status: record.status,
      ok: record.ok,
      ...(record.data !== undefined ? { data: record.data } : {}),
      ...(errObj ? { error: errObj } : {}),
    };
  }

  if (frameType === "takeover_subscribe") {
    if (
      typeof record.profileId !== "string" ||
      record.profileId.length === 0 ||
      record.profileId.length > 128 ||
      typeof record.active !== "boolean"
    ) {
      return null;
    }
    const rttMs =
      typeof record.rttMs === "number" && Number.isFinite(record.rttMs) && record.rttMs >= 0 && record.rttMs <= 60_000
        ? Math.round(record.rttMs)
        : undefined;
    const viewerCount =
      typeof record.viewerCount === "number" &&
      Number.isInteger(record.viewerCount) &&
      record.viewerCount >= 0 &&
      record.viewerCount <= 64
        ? record.viewerCount
        : undefined;
    return {
      type: "takeover_subscribe",
      profileId: record.profileId,
      active: record.active,
      ...(rttMs !== undefined ? { rttMs } : {}),
      ...(viewerCount !== undefined ? { viewerCount } : {}),
    };
  }

  if (frameType === "takeover_stream_ended") {
    if (typeof record.profileId !== "string" || record.profileId.length === 0 || record.profileId.length > 128) {
      return null;
    }
    const reason =
      typeof record.reason === "string" && record.reason.length > 0 && record.reason.length <= 128
        ? record.reason
        : undefined;
    return {
      type: "takeover_stream_ended",
      profileId: record.profileId,
      ...(reason ? { reason } : {}),
    };
  }

  if (frameType === "takeover_input") {
    if (typeof record.profileId !== "string" || record.profileId.length === 0 || record.profileId.length > 128) {
      return null;
    }
    const event = parseTakeoverMotionEvent(record.event);
    if (!event) return null;
    const lockId =
      typeof record.lockId === "string" && record.lockId.length > 0 && record.lockId.length <= 128
        ? record.lockId
        : undefined;
    const sessionId =
      typeof record.sessionId === "string" && record.sessionId.length > 0 && record.sessionId.length <= 128
        ? record.sessionId
        : undefined;
    return {
      type: "takeover_input",
      profileId: record.profileId,
      ...(lockId ? { lockId } : {}),
      ...(sessionId ? { sessionId } : {}),
      event,
    };
  }

  return null;
}

/** Return true when a binary WebSocket message carries the HansOnHub binary relay header (`HH\x01`). */
export function isBinaryRelayFrame(raw: ArrayBuffer | Uint8Array): boolean {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  return (
    bytes.byteLength >= 8 &&
    bytes[0] === RELAY_BINARY_MAGIC_0 &&
    bytes[1] === RELAY_BINARY_MAGIC_1 &&
    bytes[2] === RELAY_BINARY_VERSION
  );
}

async function deflateRawBytes(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === "undefined") return null;
  try {
    const stream = new Response(input as BodyInit).body?.pipeThrough(new CompressionStream("deflate-raw"));
    if (!stream) return null;
    const out = new Uint8Array(await new Response(stream).arrayBuffer());
    return out.byteLength < input.byteLength ? out : null;
  } catch {
    return null;
  }
}

async function inflateRawBounded(input: Uint8Array, maxOutputBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  if (typeof DecompressionStream === "undefined") {
    throw new RelayProtocolError("DecompressionStream unavailable for binary relay frame");
  }
  const stream = new Response(input as BodyInit).body?.pipeThrough(new DecompressionStream("deflate-raw"));
  if (!stream) {
    throw new RelayProtocolError("Failed to initialize deflate-raw decoder");
  }
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxOutputBytes) {
        await reader.cancel().catch(() => undefined);
        throw new RelayPayloadTooLargeError("Decompressed relay payload exceeds body limit");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Encode a relay frame header + raw body bytes into a compact binary WebSocket packet
 * (`HH\x01<flags><u32BE headerLen><headerJson><bodyBytes>`), transparently applying
 * `deflate-raw` above 1 KiB only when compression actually shrinks the wire payload.
 */
export async function encodeBinaryRelayFrame(
  header: Record<string, unknown>,
  body: Uint8Array,
  options?: { compress?: boolean },
): Promise<Uint8Array<ArrayBuffer>> {
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  if (headerBytes.byteLength > RELAY_BINARY_MAX_HEADER_BYTES) {
    throw new RelayProtocolError("Binary relay frame header exceeds maximum size");
  }
  let flags = 0;
  let wireBody = body;
  if (options?.compress !== false && body.byteLength >= RELAY_BINARY_COMPRESS_THRESHOLD_BYTES) {
    const compressed = await deflateRawBytes(body);
    if (compressed) {
      flags |= RELAY_BINARY_FLAG_DEFLATE_RAW;
      wireBody = compressed;
    }
  }
  const packet = new Uint8Array(8 + headerBytes.byteLength + wireBody.byteLength);
  packet[0] = RELAY_BINARY_MAGIC_0;
  packet[1] = RELAY_BINARY_MAGIC_1;
  packet[2] = RELAY_BINARY_VERSION;
  packet[3] = flags;
  new DataView(packet.buffer, packet.byteOffset, 8).setUint32(4, headerBytes.byteLength, false);
  packet.set(headerBytes, 8);
  packet.set(wireBody, 8 + headerBytes.byteLength);
  return packet;
}

/** Return the parsed JSON header of a binary relay packet without decompressing its body. */
export function peekBinaryRelayHeader(raw: ArrayBuffer | Uint8Array): Record<string, unknown> | null {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (!isBinaryRelayFrame(bytes)) return null;
  const headerLen = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, false);
  if (headerLen === 0 || headerLen > RELAY_BINARY_MAX_HEADER_BYTES || 8 + headerLen > bytes.byteLength) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLen)));
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Decode a binary relay WebSocket packet with strict header and decompressed body ceilings.
 * Returns null if the packet is malformed or does not carry the `HH\x01` binary header.
 */
export async function decodeBinaryRelayFrame(
  raw: ArrayBuffer | Uint8Array,
  maxBodyBytes = RELAY_MAX_BODY_BYTES,
): Promise<{ header: Record<string, unknown>; body: Uint8Array<ArrayBuffer> } | null> {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (!isBinaryRelayFrame(bytes)) return null;
  const flags = bytes[3] ?? 0;
  const headerLen = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, false);
  if (headerLen === 0 || headerLen > RELAY_BINARY_MAX_HEADER_BYTES || 8 + headerLen > bytes.byteLength) {
    return null;
  }
  let parsedHeader: unknown;
  try {
    parsedHeader = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLen)));
  } catch {
    return null;
  }
  if (typeof parsedHeader !== "object" || parsedHeader === null || Array.isArray(parsedHeader)) {
    return null;
  }
  const rawBody = bytes.subarray(8 + headerLen);
  if (rawBody.byteLength > maxBodyBytes) {
    throw new RelayPayloadTooLargeError("Binary relay payload exceeds body limit");
  }
  const body =
    (flags & RELAY_BINARY_FLAG_DEFLATE_RAW) !== 0
      ? await inflateRawBounded(rawBody, maxBodyBytes)
      : new Uint8Array(rawBody);
  return { header: parsedHeader as Record<string, unknown>, body };
}

/**
 * One latest-only mailbox per viewer. An idle link can spend one unused RTT on
 * the next burst, or overlap a late ACK. Never double the sustained send rate
 * on a congested link. All state is ephemeral, including across DO hibernation.
 */
export class TakeoverFrameWindow {
  private readonly sent: number[] = [];
  private pending: ArrayBuffer | null = null;
  private rtt = Infinity;
  private readonly recentRtts: number[] = [];
  private lastAck = 0;
  private lastSent = 0;
  private burst = false;

  /**
   * Paced BDP credit window: sustains 60 FPS (16.67 ms/frame) across 15–350 ms RTTs
   * without bufferbloat (`ceil(rtt / 16.67)` capped at 18 paced slots up to 350 ms and
   * 12 slots up to 500 ms, paced at 15 ms intervals beyond the initial burst), and
   * tightens back to 1–2 slots on severe >500 ms stalls while coalescing unsent frames.
   */
  private maxSlots(now: number): number {
    if (!Number.isFinite(this.rtt) || this.rtt > 500) {
      return this.burst ? 2 : 1;
    }
    let effectiveRtt = this.rtt;
    for (let i = 0; i < this.recentRtts.length; i += 1) {
      const sample = this.recentRtts[i]!;
      if (sample <= 500 && sample > effectiveRtt) effectiveRtt = sample;
    }
    const cap = effectiveRtt <= 350 ? 18 : 12;
    const bdp = Math.min(cap, Math.max(2, Math.ceil(effectiveRtt / 16.67)));
    // Beyond 2 immediate slots, require 15 ms pacing so same-millisecond bursts still coalesce cleanly.
    if (this.sent.length >= 2 && now - this.lastSent < 15) {
      return 2;
    }
    return bdp;
  }

  /**
   * Coalesce two queued binary takeover stream packets cleanly: when a metadata-only packet
   * (0 image bytes) arrives while a full-image packet is still queued under backpressure,
   * keep the newest JSON header alongside the queued image bytes so neither pixels nor
   * metadata (`viewerCount`, `agentAction`) are ever dropped.
   */
  private coalescePending(next: ArrayBuffer): ArrayBuffer {
    if (!this.pending) return next;
    return coalesceTakeoverStreamPackets(this.pending, next);
  }

  push(packet: ArrayBuffer, now: number, send: (packet: ArrayBuffer) => void): void {
    if (!this.sent.length) {
      this.burst = now - this.lastAck >= this.rtt;
    } else {
      const limit = this.maxSlots(now);
      if (this.sent.length >= limit) {
        this.pending = this.coalescePending(packet);
        return;
      }
      if (this.burst && this.sent.length >= 1 && (!Number.isFinite(this.rtt) || this.rtt > 500)) {
        this.burst = false;
      }
    }
    this.pending = null;
    try {
      send(packet);
      this.sent.push(now);
      this.lastSent = now;
    } catch {
      // Socket teardown owns cleanup.
    }
  }

  ack(now: number, send: (packet: ArrayBuffer) => void): number | undefined {
    const sentAt = this.sent.shift();
    if (sentAt === undefined) return;
    this.lastAck = now;
    const sample = Math.max(0, now - sentAt);
    this.rtt = Math.max(1, sample);
    this.recentRtts.push(this.rtt);
    if (this.recentRtts.length > 6) this.recentRtts.shift();
    if (this.pending) this.push(this.pending, now, send);
    return sample;
  }

  clear(): void {
    this.pending = null;
    this.sent.length = 0;
    this.recentRtts.length = 0;
    this.rtt = Infinity;
    this.lastAck = this.lastSent = 0;
    this.burst = false;
  }
}

/**
 * Synchronously encode an uncompressed binary takeover push frame (`HH\x01\x00<u32BE headerLen><headerJson><rawImageBytes>`).
 * JPEG/WebP images are already compressed, so skipping deflate achieves zero-copy pass-through in the Relay DO and sub-millisecond framing.
 */
export function encodeTakeoverStreamPacket(
  header: Record<string, unknown>,
  imageBytes: Uint8Array,
): Uint8Array<ArrayBuffer> {
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  if (headerBytes.byteLength > RELAY_BINARY_MAX_HEADER_BYTES) {
    throw new RelayProtocolError("Takeover stream frame header exceeds maximum size");
  }
  const packet = new Uint8Array(8 + headerBytes.byteLength + imageBytes.byteLength);
  packet[0] = RELAY_BINARY_MAGIC_0;
  packet[1] = RELAY_BINARY_MAGIC_1;
  packet[2] = RELAY_BINARY_VERSION;
  packet[3] = 0; // uncompressed raw image bytes
  new DataView(packet.buffer, packet.byteOffset, 8).setUint32(4, headerBytes.byteLength, false);
  packet.set(headerBytes, 8);
  packet.set(imageBytes, 8 + headerBytes.byteLength);
  return packet;
}

/**
 * Merge a queued binary takeover packet (`prev`) with a newer packet (`next`).
 * If `next` is metadata-only (`imageBytes === 0`) and `prev` holds real image bytes,
 * preserve `prev`'s image bytes under `next`'s fresher header so backpressure never drops pixels.
 */
export function coalesceTakeoverStreamPackets(
  prev: ArrayBuffer,
  next: ArrayBuffer,
): ArrayBuffer {
  const prevBytes = new Uint8Array(prev);
  const nextBytes = new Uint8Array(next);
  if (
    !isBinaryRelayFrame(prevBytes) ||
    !isBinaryRelayFrame(nextBytes) ||
    (prevBytes[3] ?? 0) !== 0 ||
    (nextBytes[3] ?? 0) !== 0
  ) {
    return next;
  }
  const prevHeaderLen = new DataView(prevBytes.buffer, prevBytes.byteOffset, 8).getUint32(4, false);
  const nextHeaderLen = new DataView(nextBytes.buffer, nextBytes.byteOffset, 8).getUint32(4, false);
  const prevImageOffset = 8 + prevHeaderLen;
  const nextImageOffset = 8 + nextHeaderLen;
  if (prevImageOffset > prevBytes.byteLength || nextImageOffset > nextBytes.byteLength) {
    return next;
  }
  const prevImageLen = prevBytes.byteLength - prevImageOffset;
  const nextImageLen = nextBytes.byteLength - nextImageOffset;
  if (nextImageLen > 0 || prevImageLen === 0) {
    return next;
  }
  const merged = new Uint8Array(nextImageOffset + prevImageLen);
  merged.set(nextBytes.subarray(0, nextImageOffset), 0);
  merged.set(prevBytes.subarray(prevImageOffset), nextImageOffset);
  return merged.buffer;
}

/**
 * Synchronously decode an uncompressed binary takeover push frame in browser/Portal clients.
 * Returns null if the packet is malformed or carries unexpected compression flags.
 */
export function decodeTakeoverStreamPacket(
  raw: ArrayBuffer | Uint8Array,
  maxImageBytes = RELAY_MAX_BODY_BYTES,
): { header: Record<string, unknown>; imageBytes: Uint8Array<ArrayBuffer> } | null {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  if (!isBinaryRelayFrame(bytes) || (bytes[3] ?? 0) !== 0) return null;
  const headerLen = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, false);
  if (headerLen === 0 || headerLen > RELAY_BINARY_MAX_HEADER_BYTES || 8 + headerLen > bytes.byteLength) {
    return null;
  }
  const imageLen = bytes.byteLength - (8 + headerLen);
  if (imageLen > maxImageBytes) return null;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + headerLen)));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const imageBytes = raw instanceof ArrayBuffer
      ? new Uint8Array(raw, 8 + headerLen)
      : new Uint8Array(bytes.subarray(8 + headerLen));
    return {
      header: parsed as Record<string, unknown>,
      imageBytes,
    };
  } catch {
    return null;
  }
}
