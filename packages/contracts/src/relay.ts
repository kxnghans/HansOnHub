import { z } from "zod";
import {
  RELAY_MAX_BASE64_CHARS,
  RELAY_MIN_SECRET_LENGTH,
  RELAY_NODE_ID_PATTERN,
  RELAY_TAKEOVER_ACTIONS,
  TAKEOVER_DIALOG_TYPES,
  parseTakeoverError,
} from "./relay-protocol";
import { popupDecisionSchema } from "./controls";
import { HansonError } from "./schemas";

export * from "./relay-protocol";

/**
 * Shared Zod relay contracts and URL builders built on top of `./relay-protocol`.
 * Keeps browser sessions, client bearer verification, policy enforcement, and
 * write approvals strictly local while tunneling remote MCP HTTP traffic.
 */

const LOOPBACK_HOSTNAMES = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

/** Strict lowercase node identifier compatible with Durable Object routing and URLs. */
export const RelayNodeIdSchema = z
  .string()
  .trim()
  .regex(
    RELAY_NODE_ID_PATTERN,
    "Node ID must be 1-64 lowercase alphanumeric, hyphen, or underscore characters starting with a letter or digit",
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
      "HANSONHUB_RELAY_URL must not contain embedded credentials",
    );
  }

  const isHttps = parsed.protocol === "https:";
  const isLoopbackHttp =
    parsed.protocol === "http:" && LOOPBACK_HOSTNAMES.has(parsed.hostname.toLowerCase());

  if (!isHttps && !isLoopbackHttp) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSONHUB_RELAY_URL must use https:// (or http://127.0.0.1 / http://localhost for local tests)",
    );
  }

  if ((parsed.pathname && parsed.pathname !== "/") || parsed.search || parsed.hash) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSONHUB_RELAY_URL must be an origin without path, query string, or fragment",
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
  .min(RELAY_MIN_SECRET_LENGTH, `HANSONHUB_RELAY_SECRET must be at least ${RELAY_MIN_SECRET_LENGTH} characters`)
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
  /** Absent before a pong or on older daemons. An empty list means JSON fallback. */
  negotiatedRelayCapabilities: z
    .array(
      z.enum([
        "catalog_listen",
        "binary_deflate_v1",
        "takeover_ws_v1",
        "takeover_ws_input_v1",
        "ws_hibernation_ping_v1",
      ]),
    )
    .optional(),
  nodeId: z.string().nullable(),
  remoteMcpUrl: z.string().nullable(),
  lastConnectedAt: z.string().nullable(),
  lastError: z.string().max(300).nullable(),
});
export type RelayStatusSummary = z.infer<typeof RelayStatusSummarySchema>;

export const RelayMcpMethodSchema = z.enum(["POST", "DELETE", "GET"]);

export const RelayMcpRequestFrameSchema = z.object({
  type: z.literal("mcp_request"),
  id: z.string().min(1).max(128),
  method: RelayMcpMethodSchema,
  headers: z.record(z.string(), z.string()),
  bodyBase64: z.string().max(RELAY_MAX_BASE64_CHARS).nullable(),
});

export const RelayMcpResponseFrameSchema = z.object({
  type: z.literal("mcp_response"),
  id: z.string().min(1).max(128),
  status: z.number().int().min(100).max(599),
  headers: z.record(z.string(), z.string()),
  bodyBase64: z.string().max(RELAY_MAX_BASE64_CHARS),
});

export const RelayPingFrameSchema = z.object({
  type: z.literal("ping"),
  ts: z.number().finite().nonnegative(),
});

export const RelayPongFrameSchema = z.object({
  type: z.literal("pong"),
  ts: z.number().finite().nonnegative(),
  capabilities: z.array(z.string().min(1).max(64)).max(32).optional(),
});

export const RelayTakeoverActionSchema = z.enum(RELAY_TAKEOVER_ACTIONS);

export const RelayTakeoverRequestFrameSchema = z.object({
  type: z.literal("takeover_request"),
  id: z.string().min(1).max(128),
  requestId: z.string().min(1).max(128).optional(),
  deadlineMs: z.number().int().positive().optional(),
  ttlMs: z.number().int().nonnegative().optional(),
  connGen: z.number().int().nonnegative().optional(),
  connectionGeneration: z.number().int().nonnegative().optional(),
  profileId: z.string().min(1).max(128),
  action: RelayTakeoverActionSchema,
  payload: z.record(z.string(), z.unknown()).optional(),
});
export type RelayTakeoverRequestWireFrame = z.infer<typeof RelayTakeoverRequestFrameSchema>;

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
      details: z.unknown().optional(),
    })
    .transform(parseTakeoverError)
    .optional(),
});

export const RelayTakeoverSubscribeFrameSchema = z.object({
  type: z.literal("takeover_subscribe"),
  profileId: z.string().min(1).max(128),
  active: z.boolean(),
  rttMs: z.number().finite().min(0).max(60_000).optional(),
  viewerCount: z.number().int().min(0).max(64).optional(),
});

export const TakeoverDialogTypeSchema = z.enum(TAKEOVER_DIALOG_TYPES);

export const TakeoverDialogPromptSchema = z
  .object({
    dialogId: z.string().trim().min(1).max(128),
    dialogType: TakeoverDialogTypeSchema,
    origin: z.string().trim().min(1).max(320),
    message: z.string().max(4_096),
    defaultValue: z.string().max(1_024).optional(),
  })
  .strict();

export const BrowserPermissionPromptSchema = z
  .object({
    promptId: z.string().trim().min(1).max(128),
    permission: z.string().trim().min(1).max(128),
    origin: z.string().trim().min(1).max(320),
    decisionMode: popupDecisionSchema,
  })
  .strict();

export const RelayTakeoverMotionEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("scroll"),
    x: z.number().finite().min(0).max(16_384),
    y: z.number().finite().min(0).max(16_384),
    deltaX: z.number().finite().min(-10_000).max(10_000),
    deltaY: z.number().finite().min(-10_000).max(10_000),
  }),
  z.object({
    type: z.literal("move"),
    x: z.number().finite().min(0).max(16_384),
    y: z.number().finite().min(0).max(16_384),
    buttons: z.number().int().min(0).max(7).optional(),
  }),
]);

export const RelayTakeoverInputFrameSchema = z.object({
  type: z.literal("takeover_input"),
  profileId: z.string().min(1).max(128),
  lockId: z.string().min(1).max(128).optional(),
  sessionId: z.string().min(1).max(128).optional(),
  event: RelayTakeoverMotionEventSchema,
});

/** Discriminated union of every valid framed WebSocket control/data message. */
export const RelayFrameSchema = z.discriminatedUnion("type", [
  RelayMcpRequestFrameSchema,
  RelayMcpResponseFrameSchema,
  RelayTakeoverRequestFrameSchema,
  RelayTakeoverResponseFrameSchema,
  RelayTakeoverSubscribeFrameSchema,
  RelayTakeoverInputFrameSchema,
  RelayPingFrameSchema,
  RelayPongFrameSchema,
]);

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

function readTrimmedEnv(env: Record<string, string | undefined>, key: string): string {
  return (env[key] ?? "").trim();
}

/**
 * Parse opt-in relay configuration from an explicit environment dictionary.
 * Returns `null` when `HANSONHUB_RELAY_URL` is unset so Guest Mode makes zero outbound calls.
 * Never embeds `HANSONHUB_RELAY_SECRET` in thrown validation errors.
 */
export function parseRelayConfig(env: Record<string, string | undefined>): RelayConfig | null {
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
      "HANSONHUB_RELAY_NODE_ID (or HANSONHUB_CLOUD_NODE_ID) is required when HANSONHUB_RELAY_URL is set",
    );
  }

  if (rawSecret.length === 0) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "HANSONHUB_RELAY_SECRET is required when HANSONHUB_RELAY_URL is set",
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
