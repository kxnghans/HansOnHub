import {
  parseCanonicalOrigin,
  type InteractActionType,
  type WriteApprovalRecord,
} from "../contracts/index.ts";
import { parseApprovalWebhookUrl, redactSensitiveValue } from "../core/index.ts";

export const DEFAULT_APPROVAL_WEBHOOK_TIMEOUT_MS = 3_000;
const MAX_WEBHOOK_TARGET_SUMMARY_CHARS = 200;

/** Strictly secret-free approval notification payload emitted to an operator webhook. */
export interface ApprovalWebhookPayload {
  event: "approval_required";
  approvalId: string;
  clientId: string;
  profileId: string;
  origin: string;
  actionType: InteractActionType;
  targetSummary: string;
  expiresAt: string;
}

export interface DispatchApprovalWebhookOptions {
  webhookUrl: string;
  approval: WriteApprovalRecord;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Construct a strictly whitelisted, secret-free approval webhook payload.
 * Never includes `targetHash`, bearer tokens, cookies, or page bodies.
 */
export function buildApprovalWebhookPayload(
  approval: WriteApprovalRecord
): ApprovalWebhookPayload {
  const sanitizedSummary =
    redactSensitiveValue(approval.targetSummary)
      .replace(/[\r\n\0]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_WEBHOOK_TARGET_SUMMARY_CHARS) || approval.actionType;

  return {
    event: "approval_required",
    approvalId: approval.id,
    clientId: approval.clientId,
    profileId: approval.profileId,
    origin: parseCanonicalOrigin(approval.origin),
    actionType: approval.actionType,
    targetSummary: sanitizedSummary,
    expiresAt: approval.expiresAt,
  };
}

/**
 * Fire a bounded-timeout, redirect-disabled POST notification to the operator's optional
 * approval webhook. Always resolves cleanly without throwing so MCP tool execution is never blocked.
 */
export async function dispatchApprovalWebhook(
  options: DispatchApprovalWebhookOptions
): Promise<boolean> {
  let validatedUrl: string;
  let payload: ApprovalWebhookPayload;
  try {
    validatedUrl = parseApprovalWebhookUrl(options.webhookUrl);
    payload = buildApprovalWebhookPayload(options.approval);
  } catch {
    return false;
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = Math.max(
    50,
    Math.min(10_000, Math.floor(options.timeoutMs ?? DEFAULT_APPROVAL_WEBHOOK_TIMEOUT_MS))
  );
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetchImpl(validatedUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "User-Agent": "HansOnHub/0.1.0",
      },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: controller.signal,
    });

    await response.body?.cancel().catch(() => undefined);
    if (response.status >= 300 && response.status < 400) {
      return false;
    }
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
