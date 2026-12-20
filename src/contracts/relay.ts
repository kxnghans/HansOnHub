import { z } from "zod";
import { HansonError } from "./schemas";

/**
 * Shared Phase 2 zero-retention relay contracts and framed WebSocket protocol.
 * Keeps browser sessions, client bearer verification, policy enforcement, and
 * write approvals strictly local while tunneling remote MCP HTTP traffic.
 */

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const RELAY_NODE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export const RELAY_MAX_BODY_BYTES = 1024 * 1024;
export const RELAY_MAX_BASE64_CHARS = Math.ceil(RELAY_MAX_BODY_BYTES / 3) * 4;
export const RELAY_SECRET_HEADER = "X-HansonHub-Relay-Secret";
export const RELAY_OAUTH_CLIENT_ID_HEADER = "x-hansonhub-oauth-client-id";
export const RELAY_OAUTH_CLIENT_NAME_HEADER = "x-hansonhub-oauth-client-name";

/** Strictly allowlisted MCP request headers forwarded across the relay tunnel. */
export const RELAY_REQUEST_HEADER_ALLOWLIST = [
  "authorization",
  "accept",
  "content-type",
  "mcp-session-id",
  "mcp-protocol-version",
  "last-event-id",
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

/** Strict lowercase node identifier compatible with Durable Object routing and URLs. */
export const RelayNodeIdSchema = z
  .string()
  .trim()
  .regex(
    RELAY_NODE_ID_PATTERN,
    "Node ID must be 1-64 lowercase alphanumeric, hyphen, or underscore characters starting with a letter or digit"
  );
export type RelayNodeId = z.infer<typeof RelayNodeIdSchema>;

/**
 * Validate and normalize a relay base URL to its canonical origin.
 * Enforces HTTPS for remote relays and permits HTTP strictly on loopback hosts for local tests.
 */
export function parseRelayOrigin(input: string): string {
  let parsed: URL;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid HANSONHUB_RELAY_URL format");
  }

  if (parsed.username || parsed.password) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSONHUB_RELAY_URL must not contain embedded credentials"
    );
  }

  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());

  if (!isHttps && !isLoopbackHttp) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSONHUB_RELAY_URL must use https:// (or http://127.0.0.1 / http://localhost for local tests)"
    );
  }

  if ((parsed.pathname && parsed.pathname !== "/") || parsed.search || parsed.hash) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSONHUB_RELAY_URL must be an origin without path, query string, or fragment"
    );
  }

  return parsed.origin;
}

/** Build the WebSocket tunnel endpoint (`wss://` or loopback `ws://`) for a node. */
export function buildRelayWebSocketUrl(relayOrigin: string, nodeId: string): string {
  const normalizedOrigin = parseRelayOrigin(relayOrigin);
  const validatedNodeId = RelayNodeIdSchema.parse(nodeId);
  const wsUrl = new URL(normalizedOrigin);
  wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
  wsUrl.pathname = `/nodes/${validatedNodeId}/connect`;
  return wsUrl.toString();
}

/** Build the public HTTPS MCP endpoint that remote MCP clients call for this node. */
export function buildRemoteMcpUrl(relayOrigin: string, nodeId: string): string {
  const normalizedOrigin = parseRelayOrigin(relayOrigin);
  const validatedNodeId = RelayNodeIdSchema.parse(nodeId);
  return `${normalizedOrigin}/nodes/${validatedNodeId}/mcp`;
}

export const RelayOriginSchema = z
  .string()
  .trim()
  .min(1, "HANSONHUB_RELAY_URL must not be empty")
  .transform((raw, ctx) => {
    try {
      return parseRelayOrigin(raw);
    } catch (err) {
      ctx.addIssue({
        code: "custom",
        message: err instanceof Error ? err.message : "Invalid relay URL",
      });
      return z.NEVER;
    }
  });

export const RelaySecretSchema = z
  .string()
  .trim()
  .min(16, "HANSONHUB_RELAY_SECRET must be at least 16 characters")
  .max(512, "HANSONHUB_RELAY_SECRET exceeds maximum length")
  .refine((value) => !/\s/.test(value), "HANSONHUB_RELAY_SECRET must not contain whitespace");

/** Validated in-memory relay configuration; never serialize `relaySecret` to output or logs. */
export const RelayConfigSchema = z.object({
  relayUrl: RelayOriginSchema,
  nodeId: RelayNodeIdSchema,
  relaySecret: RelaySecretSchema,
});
export type RelayConfig = z.infer<typeof RelayConfigSchema>;

export const RelayConnectionStateSchema = z.enum([
  "disconnected",
  "connecting",
  "connected",
  "error",
]);
export type RelayConnectionState = z.infer<typeof RelayConnectionStateSchema>;

/**
 * Secret-free relay runtime status DTO safe for diagnostics, status endpoints, and CLI output.
 * Intentionally excludes `relaySecret` and any authentication headers.
 */
export const RelayStatusSummarySchema = z.object({
  enabled: z.boolean(),
  state: RelayConnectionStateSchema,
  relayOrigin: z.string().nullable(),
  nodeId: z.string().nullable(),
  remoteMcpUrl: z.string().nullable(),
  lastConnectedAt: z.string().nullable(),
  lastError: z.string().max(300).nullable(),
});
export type RelayStatusSummary = z.infer<typeof RelayStatusSummarySchema>;

export const RELAY_CATALOG_CAPABILITY_HEADER = "x-hansonhub-catalog-listen";
export const RELAY_CATALOG_NOTIFY_SSE = 'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n';
export const RELAY_CATALOG_IDLE_SSE = "retry: 2000\n: catalog unchanged\n\n";

export const RelayMcpMethodSchema = z.enum(["POST", "DELETE", "GET"]);
export type RelayMcpMethod = z.infer<typeof RelayMcpMethodSchema>;

export const RelayMcpRequestFrameSchema = z.object({
  type: z.literal("mcp_request"),
  id: z.string().min(1).max(128),
  method: RelayMcpMethodSchema,
  headers: z.record(z.string(), z.string()),
  bodyBase64: z.string().max(RELAY_MAX_BASE64_CHARS).nullable(),
});
export type RelayMcpRequestFrame = z.infer<typeof RelayMcpRequestFrameSchema>;

export const RelayMcpResponseFrameSchema = z.object({
  type: z.literal("mcp_response"),
  id: z.string().min(1).max(128),
  status: z.number().int().min(100).max(599),
  headers: z.record(z.string(), z.string()),
  bodyBase64: z.string().max(RELAY_MAX_BASE64_CHARS),
});
export type RelayMcpResponseFrame = z.infer<typeof RelayMcpResponseFrameSchema>;

export const RelayPingFrameSchema = z.object({
  type: z.literal("ping"),
  ts: z.number().finite().nonnegative(),
});
export type RelayPingFrame = z.infer<typeof RelayPingFrameSchema>;

export const RelayPongFrameSchema = z.object({
  type: z.literal("pong"),
  ts: z.number().finite().nonnegative(),
});
export type RelayPongFrame = z.infer<typeof RelayPongFrameSchema>;

export const RelayTakeoverActionSchema = z.enum([
  "start",
  "frame",
  "input",
  "autofill",
  "resume",
  "stop",
  "review_screenshot",
  "challenges_list",
  "challenge_respond",
  "challenge_cancel",
  "vault_setup",
]);
export type RelayTakeoverAction = z.infer<typeof RelayTakeoverActionSchema>;

export const RelayTakeoverRequestFrameSchema = z.object({
  type: z.literal("takeover_request"),
  id: z.string().min(1).max(128),
  profileId: z.string().min(1).max(128),
  action: RelayTakeoverActionSchema,
  payload: z.record(z.string(), z.unknown()).optional(),
});
export type RelayTakeoverRequestFrame = z.infer<typeof RelayTakeoverRequestFrameSchema>;

export const RelayTakeoverResponseFrameSchema = z.object({
  type: z.literal("takeover_response"),
  id: z.string().min(1).max(128),
  status: z.number().int().min(100).max(599),
  ok: z.boolean(),
  data: z.unknown().optional(),
  error: z
    .object({
      code: z.string().min(1),
      message: z.string().min(1),
    })
    .optional(),
});
export type RelayTakeoverResponseFrame = z.infer<typeof RelayTakeoverResponseFrameSchema>;

/** Discriminated union of every valid framed WebSocket control/data message. */
export const RelayFrameSchema = z.discriminatedUnion("type", [
  RelayMcpRequestFrameSchema,
  RelayMcpResponseFrameSchema,
  RelayTakeoverRequestFrameSchema,
  RelayTakeoverResponseFrameSchema,
  RelayPingFrameSchema,
  RelayPongFrameSchema,
]);
export type RelayFrame = z.infer<typeof RelayFrameSchema>;

/** Default secret-free status returned when the daemon stays in local Guest Mode. */
export function createDisabledRelayStatus(): RelayStatusSummary {
  return {
    enabled: false,
    state: "disconnected",
    relayOrigin: null,
    nodeId: null,
    remoteMcpUrl: null,
    lastConnectedAt: null,
    lastError: null,
  };
}

function readTrimmedEnv(env: NodeJS.ProcessEnv, key: string): string {
  return (env[key] ?? "").trim();
}

/**
 * Parse opt-in relay configuration from environment variables.
 * Returns `null` when `HANSONHUB_RELAY_URL` is unset so Guest Mode makes zero outbound calls.
 * Never embeds `HANSONHUB_RELAY_SECRET` in thrown validation errors.
 */
export function parseRelayConfig(env: NodeJS.ProcessEnv = process.env): RelayConfig | null {
  const rawUrl = readTrimmedEnv(env, "HANSONHUB_RELAY_URL");
  if (rawUrl.length === 0) {
    return null;
  }

  const rawNodeId =
    readTrimmedEnv(env, "HANSONHUB_RELAY_NODE_ID") || readTrimmedEnv(env, "HANSONHUB_CLOUD_NODE_ID");
  const rawSecret = readTrimmedEnv(env, "HANSONHUB_RELAY_SECRET");

  if (rawNodeId.length === 0) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSONHUB_RELAY_NODE_ID (or HANSONHUB_CLOUD_NODE_ID) is required when HANSONHUB_RELAY_URL is set"
    );
  }

  if (rawSecret.length === 0) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSONHUB_RELAY_SECRET is required when HANSONHUB_RELAY_URL is set"
    );
  }

  const parsed = RelayConfigSchema.safeParse({
    relayUrl: rawUrl,
    nodeId: rawNodeId,
    relaySecret: rawSecret,
  });

  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const field = firstIssue?.path.join(".") || "relay config";
    const message = firstIssue?.message ?? "Invalid relay configuration";
    const scrubbed = `${field}: ${message}`.split(rawSecret).join("[REDACTED]");
    throw new HansonError("VALIDATION_ERROR", scrubbed);
  }

  return parsed.data;
}
