import type { RelayEnv } from "../node-relay-do";
import { callSupabaseRpc, resolveSupabaseConfig, type RelayFetchFn } from "../oauth";
import { jsonSecurityResponse, normalizeRelayTier, type RelayTier } from "../protocol";

export type RelayUsageCheckResult =
  | { readonly ok: true; readonly relayTier?: RelayTier; readonly receipt?: string }
  | { readonly ok: false; readonly response: Response };

interface ParsedRelayUsagePayload {
  readonly allowed: boolean;
  readonly tier: RelayTier;
  readonly used: number;
  readonly cap: number | null;
  readonly nodesPaused: boolean;
  readonly periodResetAt: string | null;
}

/** Parse the JSON payload returned by `public.reserve_relay_usage`. */
function parseRelayUsagePayload(payload: unknown): ParsedRelayUsagePayload | null {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    return null;
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.allowed !== "boolean") {
    return null;
  }
  const used = typeof record.used === "number" && Number.isFinite(record.used) ? record.used : 0;
  const cap =
    typeof record.cap === "number" && Number.isFinite(record.cap) ? record.cap : null;
  const nodesPaused = record.nodes_paused === true;
  const periodResetAt =
    typeof record.period_reset_at === "string" && record.period_reset_at.trim().length > 0
      ? record.period_reset_at.trim()
      : null;

  return {
    allowed: record.allowed,
    tier: normalizeRelayTier(record.tier),
    used,
    cap,
    nodesPaused,
    periodResetAt,
  };
}

/** Compute a bounded positive Retry-After duration (seconds) until the next UTC month rollover. */
function computeMonthlyRetryAfterSeconds(nowMs: number, periodResetAt: string | null): number {
  if (periodResetAt) {
    const parsed = Date.parse(periodResetAt);
    if (Number.isFinite(parsed) && parsed > nowMs) {
      return Math.max(60, Math.ceil((parsed - nowMs) / 1000));
    }
  }
  const nowDate = new Date(nowMs);
  const nextMonthMs = Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() + 1, 1, 0, 0, 0);
  return Math.max(60, Math.ceil((nextMonthMs - nowMs) / 1000));
}

export interface RelayUsageGuard {
  checkRelayUsageAndPause(
    env: RelayEnv,
    nodeId: string,
    signal: AbortSignal
  ): Promise<RelayUsageCheckResult>;
  settleAdmission(
    env: RelayEnv,
    receipt: string | undefined,
    response: Response,
    releaseReadOnly?: boolean
  ): Promise<Response>;
}

export function createRelayUsageGuard(config: {
  fetchImpl?: RelayFetchFn;
  now: () => number;
  supabaseAuthTimeoutMs: number;
}): RelayUsageGuard {
  const { now, supabaseAuthTimeoutMs } = config;

  // Release only explicit rejections. A timeout after forwarding can mean the action ran.
  async function settleAdmission(
    env: RelayEnv,
    receipt: string | undefined,
    response: Response,
    releaseReadOnly = false
  ): Promise<Response> {
    if (!receipt || (!releaseReadOnly && ![400, 401, 408, 413, 429, 503].includes(response.status))) {
      return response;
    }
    const supabase = resolveSupabaseConfig(env);
    if (!supabase.ok) return response;
    for (let attempt = 0; attempt < 2; attempt++) {
      const released = await callSupabaseRpc(
        supabase.origin,
        supabase.serviceRoleKey,
        "release_rejected_relay_usage",
        { p_receipt: receipt },
        supabaseAuthTimeoutMs,
        config.fetchImpl
      );
      if (released.ok && released.payload === true) return response;
    }
    console.error("Relay quota release failed after a rejected request");
    return response;
  }

  async function checkRelayUsageAndPause(
    env: RelayEnv,
    nodeId: string,
    signal: AbortSignal
  ): Promise<RelayUsageCheckResult> {
    const supabase = resolveSupabaseConfig(env);
    if (!supabase.ok) {
      if (supabase.configured) {
        return {
          ok: false,
          response: jsonSecurityResponse(
            { error: { code: supabase.code, message: supabase.message } },
            503
          ),
        };
      }
      return { ok: true };
    }

    // Retry only admission, before reading or forwarding any MCP body. The
    // receipt binds both attempts to a single charge even if the reply was lost.
    const receipt = crypto.randomUUID();
    const reserve = () =>
      callSupabaseRpc(
        supabase.origin,
        supabase.serviceRoleKey,
        "reserve_relay_usage",
        { p_node_id: nodeId, p_receipt: receipt },
        supabaseAuthTimeoutMs,
        config.fetchImpl
      );
    let result = await reserve();
    const transient = (status: number) => [0, 408, 500, 502, 503, 504].includes(status);
    const retried = !result.ok && transient(result.status);
    if (retried && !signal.aborted) {
      await new Promise((resolve) => setTimeout(resolve, 100 + Math.random() * 150));
      if (!signal.aborted) result = await reserve();
    }

    const parsed = result.ok ? parseRelayUsagePayload(result.payload) : null;
    if (!parsed || signal.aborted) {
      const retryable = !result.ok && transient(result.status) && !signal.aborted;
      const response = jsonSecurityResponse(
        {
          error: {
            code: "RELAY_QUOTA_UNAVAILABLE",
            message: retryable
              ? "Relay usage check unavailable. This request was not forwarded. Wait 3 seconds and retry only this request once."
              : "Relay could not verify usage. This request was not forwarded. Check the Relay connection before continuing.",
            dispatched: false,
            retryable,
            ...(retryable ? { retryAfterSeconds: 3 } : {}),
          },
        },
        503,
        retryable ? { "Retry-After": "3" } : {}
      );
      // A timeout or malformed response can hide a committed charge.
      return {
        ok: false,
        response: result.ok || retried ? await settleAdmission(env, receipt, response) : response,
      };
    }

    if (parsed.nodesPaused) {
      return {
        ok: false,
        response: jsonSecurityResponse(
          {
            error: {
              code: "NODES_PAUSED",
              message:
                "All nodes are paused by the operator. Resume them in the Control Portal.",
            },
          },
          503
        ),
      };
    }

    if (!parsed.allowed) {
      const retryAfterSeconds = computeMonthlyRetryAfterSeconds(now(), parsed.periodResetAt);
      return {
        ok: false,
        response: jsonSecurityResponse(
          {
            error: {
              code: "RELAY_MONTHLY_CAP_EXCEEDED",
              message:
                "Monthly Free Relay call limit reached. Use a local connection or your own tunnel until the monthly reset.",
              upgradeHint: "Use a local connection or your own tunnel",
              used: parsed.used,
              cap: parsed.cap,
            },
          },
          429,
          { "Retry-After": String(retryAfterSeconds) }
        ),
      };
    }

    return { ok: true, relayTier: parsed.tier, receipt };
  }

  return { checkRelayUsageAndPause, settleAdmission };
}
