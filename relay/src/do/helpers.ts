import {
  RELAY_TIER_LIMITS,
  RelayPayloadTooLargeError,
  RelayProtocolError,
  jsonSecurityResponse,
  normalizeRelayTier,
  type RelayMcpMethod,
  type RelayTier,
  type RelayTierLimits,
} from "../protocol";
import {
  BadGatewayError,
  GatewayTimeoutError,
  NodeOfflineError,
  RELAY_REQUEST_ID_HEADER,
  UnknownOutcomeError,
  type RelayDurableSocket,
} from "./types";

const NON_MUTATING_JSONRPC_METHODS = new Set([
  "initialize",
  "notifications/initialized",
  "ping",
  "tools/list",
  "resources/list",
  "resources/templates/list",
  "prompts/list",
]);

const READ_ONLY_TOOL_NAME_PATTERN =
  /^(?:health|status|list|get|read|inspect|observe|snapshot|screenshot|find|query)(?:[_-]|$)/i;
const MUTATING_TOOL_NAME_PATTERN =
  /(?:^|[_-])(?:interact|click|type|fill|submit|write|delete|remove|update|create|navigate|exec|eval|evaluate|run|approve|reject|respond|cancel|autofill|login|upload|press|select|toggle|scroll|drag|send|post|patch|put|set|vault|setup)(?:[_-]|$)/i;

export function parseCapabilitiesHeader(rawHeader: string | null): string[] {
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
      (toolName === "session_status" || READ_ONLY_TOOL_NAME_PATTERN.test(toolName)) &&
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

export function parseVerifyNodeTokenPayload(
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

export function readSocketAttachment(ws: RelayDurableSocket): Record<string, unknown> | null {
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

/** Prune expired entries from the sliding window and return retry-after seconds when capped. */
export function checkSlidingRateLimit(
  requestTimestamps: number[],
  nowMs: number,
  rateLimitWindowMs: number,
  maxRequestsPerMinute: number
): number | null {
  const cutoff = nowMs - rateLimitWindowMs;
  while (requestTimestamps.length > 0 && (requestTimestamps[0] ?? 0) <= cutoff) {
    requestTimestamps.shift();
  }

  if (requestTimestamps.length >= maxRequestsPerMinute) {
    const oldest = requestTimestamps[0] ?? nowMs;
    return Math.max(1, Math.ceil((oldest + rateLimitWindowMs - nowMs) / 1000));
  }

  return null;
}

export function computeEffectiveTierLimits(
  tier: RelayTier,
  overrides: {
    maxRequestsPerMinute?: number;
    maxInFlight?: number;
    maxBodyBytes?: number;
  }
): RelayTierLimits {
  const baseLimits = RELAY_TIER_LIMITS[tier];
  return {
    maxRequestsPerMinute: overrides.maxRequestsPerMinute ?? baseLimits.maxRequestsPerMinute,
    maxInFlight: overrides.maxInFlight ?? baseLimits.maxInFlight,
    maxBodyBytes: overrides.maxBodyBytes ?? baseLimits.maxBodyBytes,
  };
}

export function mapRelayForwardError(
  err: unknown,
  isMutating: boolean,
  fallbackKind: "mcp" | "takeover"
): Response {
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
  if (fallbackKind === "mcp") {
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
  return jsonSecurityResponse(
    {
      error: {
        code: "BAD_GATEWAY",
        message: err instanceof Error ? err.message : "Takeover relay failed",
      },
    },
    502
  );
}
