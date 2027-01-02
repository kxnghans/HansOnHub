import { pendingRecoveryDetails, type PendingRecoveryDetails } from "@hansonhub/contracts/relay-protocol";
import type {
  ApprovalReviewScreenshot,
  ChallengeResponsePayload,
  PortalNodeUpdateResult,
  PortalSkillItem,
  TakeoverAction,
  TakeoverCallInput,
  TakeoverCallResult,
} from "../../types";
import { extractTakeoverE2eeMeta, sealTakeoverText, type TakeoverE2eeMeta } from "./e2ee";
import { safeJsonParse } from "./session";

export interface TakeoverRelayContext {
  getAccessToken: () => string | undefined;
  getRelayUrl: () => string;
  takeoverE2eeKeys: Map<string, TakeoverE2eeMeta>;
}

export type ExtendedTakeoverInput = TakeoverCallInput & {
  ifNoneMatch?: string;
  publicKeyPem?: string;
  encryptionPublicKeyPem?: string;
  e2eePublicKey?: JsonWebKey & { kid?: string };
  lockId?: string;
};

export function resolveTakeoverStreamUrl(
  relayBase: string,
  streamPath: string,
  streamTicket: string
): string | null {
  if (!streamPath || !streamTicket) return null;
  try {
    const url = new URL(streamPath, relayBase);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.searchParams.set("ticket", streamTicket);
    return url.toString();
  } catch {
    return null;
  }
}

export async function postNodeUpdate(
  ctx: TakeoverRelayContext,
  nodeId?: string, targetVersion?: string
): Promise<PortalNodeUpdateResult> {
  const token = ctx.getAccessToken();
  if (!token) throw new Error("Sign in before updating a device.");
  if (!nodeId) throw new Error("Choose a paired device to update.");
  const res = await fetch(`${ctx.getRelayUrl()}/nodes/${encodeURIComponent(nodeId)}/takeover`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    cache: "no-store",
    body: JSON.stringify({ profileId: "daemon-update", action: "daemon_update", payload:{targetVersion} }),
  });
  const parsed = (await res.json().catch(() => null)) as
    | (Partial<PortalNodeUpdateResult> & { data?: PortalNodeUpdateResult; error?: { message?: string } })
    | null;
  const result = parsed?.data ?? parsed;
  if (res.ok && typeof result?.status === "string" && typeof result.ok === "boolean" && typeof result.message === "string") {
    return result as PortalNodeUpdateResult;
  }
  if (res.status === 400 || res.status === 404 || res.status === 501) {
    return {
      ok: false,
      status: "unsupported",
      updateCommand: "hansonhub update",
      message: "This daemon version updates from terminal. Run hansonhub update on the device.",
    };
  }
  return {
    ok: false,
    status: "error",
    updateCommand: "hansonhub update",
    message: parsed?.error?.message || "Could not reach the device to update.",
  };
}

export async function fetchNodeSkills(
  ctx: TakeoverRelayContext,
  nodeId?: string
): Promise<PortalSkillItem[]> {
  const token = ctx.getAccessToken();
  if (!token || !nodeId) return [];
  const res = await fetch(`${ctx.getRelayUrl()}/nodes/${encodeURIComponent(nodeId)}/takeover`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    cache: "no-store",
    body: JSON.stringify({ profileId: "skills", action: "skills_list" }),
  });
  if (!res.ok) return [];
  const parsed = (await res.json().catch(() => null)) as
    | { skills?: PortalSkillItem[]; data?: { skills?: PortalSkillItem[] } }
    | null;
  if (Array.isArray(parsed?.skills)) return parsed.skills;
  if (Array.isArray(parsed?.data?.skills)) return parsed.data.skills;
  return [];
}

export async function postVaultSetupEnvelope(
  ctx: TakeoverRelayContext,
  nodeId: string,
  sealed: string
): Promise<Record<string, unknown>> {
  const token = ctx.getAccessToken();
  if (!token) throw new Error("Sign in before setting up a device vault.");
  const res = await fetch(`${ctx.getRelayUrl()}/nodes/${encodeURIComponent(nodeId)}/vault-setup`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    cache: "no-store",
    body: JSON.stringify({ sealed }),
  });
  if (!res.ok) throw new Error("The paired device did not accept the setup code.");
  return (await res.json()) as Record<string, unknown>;
}

export async function executeTakeoverAction(
  ctx: TakeoverRelayContext,
  id: string,
  action: TakeoverAction,
  input: ExtendedTakeoverInput = {}
): Promise<TakeoverCallResult> {
  const token = ctx.getAccessToken();
  if (!token) throw new Error("Sign in to use remote interactive takeover.");
  if (!input.nodeId) throw new Error("Select a paired device to use remote interactive takeover.");
  const sessionKey = `${input.nodeId}::${id}`;
  const effectiveLockId = input.lockId ?? ctx.takeoverE2eeKeys.get(sessionKey)?.lockId;
  let payload: Record<string, unknown> | undefined;
  if (action === "close_session" || action === "ack_fence") {
    payload = { targetId: input.targetId };
  } else if (action === "start") {
    payload = {
      remote: input.remote ?? true,
      confirm: input.confirm ?? true,
      ...(input.mode ? { mode: input.mode } : {}),
      ...(input.bandwidthProfile ? { bandwidthProfile: input.bandwidthProfile } : {}),
      ...(input.origin ? { origin: input.origin } : {}),
      ...(input.handoffId ? { handoffId: input.handoffId } : {}),
      ...(input.viewport ? { viewport: input.viewport } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.force ? { force: true } : {}),
    };
  } else if (action === "frame") {
    if (typeof input.ifNoneMatch === "string" && input.ifNoneMatch.length > 0) {
      payload = { ifNoneMatch: input.ifNoneMatch };
    }
    if (input.lockId && input.sessionId) {
      payload = {
        ...payload,
        ...(input.renewStream ? { renewStream: true } : {}),
        lockId: input.lockId,
        sessionId: input.sessionId,
      };
    }
  } else if (action === "set_mode" || action === "take_control" || action === "release_control") {
    const nextMode =
      action === "take_control"
        ? "control"
        : action === "release_control"
          ? "watch"
          : (input.mode ?? "control");
    payload = {
      mode: nextMode,
      ...(input.force ? { force: true } : {}),
      ...(effectiveLockId ? { lockId: effectiveLockId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.viewport ? { viewport: input.viewport } : {}),
    };
  } else if (action === "set_bandwidth") {
    payload = {
      bandwidthProfile: input.bandwidthProfile ?? "balanced",
      ...(effectiveLockId ? { lockId: effectiveLockId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
    };
  } else if (action === "stop") {
    payload = {
      ...(effectiveLockId ? { lockId: effectiveLockId } : {}),
      ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      ...(input.force ? { force: true } : {}),
    };
  } else if (action === "input") {
    const rawEvent = input.event as Record<string, unknown> | undefined;
    const dialogReply = rawEvent?.type === "resolve_dialog" && rawEvent.promptText !== undefined;
    if (rawEvent && (rawEvent.type === "type" || rawEvent.type === "paste" || dialogReply)) {
      // HH-54: Never transmit plaintext typed or pasted secrets through the Relay.
      const plaintext = dialogReply ? JSON.stringify(rawEvent) : typeof rawEvent.text === "string" ? rawEvent.text : "";
      const cached = ctx.takeoverE2eeKeys.get(sessionKey);
      const inlineMeta = extractTakeoverE2eeMeta(input);
      const effectiveMeta: TakeoverE2eeMeta = {
        jwk: inlineMeta.jwk ?? cached?.jwk,
        pem: inlineMeta.pem ?? cached?.pem,
        lockId: inlineMeta.lockId ?? cached?.lockId,
      };
      const sealedCiphertext = await sealTakeoverText(
        plaintext,
        id,
        effectiveMeta,
        dialogReply ? "resolve_dialog" : rawEvent.type === "paste" ? "paste" : "type"
      );
      if (!sealedCiphertext) {
        const err = new Error(
          "End-to-end encryption key unavailable for this takeover session. Use Autofill or reopen Take Over after updating the device."
        ) as Error & { status?: number; code?: string };
        err.status = 409;
        err.code = "E2EE_UNAVAILABLE";
        throw err;
      }
      payload = {
        type: "sealed_input",
        sealedCiphertext,
        ...(effectiveLockId ? { lockId: effectiveLockId } : {}),
        ...(input.sessionId ? { sessionId: input.sessionId } : {}),
      };
    } else {
      payload = rawEvent
        ? {
            ...rawEvent,
            ...(effectiveLockId ? { lockId: effectiveLockId } : {}),
            ...(input.sessionId ? { sessionId: input.sessionId } : {}),
          }
        : undefined;
    }
  } else if (
    action === "autofill" ||
    action === "list_vault_accounts" ||
    action === "reveal_vault_secret"
  ) {
    payload = {
      origin: input.origin,
      sessionId: input.sessionId,
      lockId: input.lockId,
      accountId: input.accountId,
      fillMode: input.fillMode,
      publicKeyJwk: input.publicKeyJwk,
      ...(input.query !== undefined ? { query: input.query } : {}),
      ...(input.scope ? { scope: input.scope } : {}),
    };
  } else if (action === "resume") {
    payload = {
      pending: input.pending ?? null,
      lockId: effectiveLockId,
      sessionId: input.sessionId,
      ...(input.origin ? { origin: input.origin } : {}),
      ...(input.force ? { force: true } : {}),
    };
  }
  const res = await fetch(
    `${ctx.getRelayUrl()}/nodes/${encodeURIComponent(input.nodeId)}/takeover`,
    {
      method: "POST",
      keepalive: action === "stop",
      signal: input.signal,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        profileId: id,
        action,
        ...(payload ? { payload } : {}),
      }),
    }
  );
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      // Preserve HTTP status on non-JSON relay/gateway error pages (e.g. 502 HTML).
      if (!res.ok) {
        const err = new Error(`Remote takeover request failed (${res.status})`) as Error & {
          status?: number;
        };
        err.status = res.status;
        throw err;
      }
    }
  }
  if (!res.ok) {
    const errObj = data?.error as
      | { message?: string; code?: string; details?: unknown }
      | string
      | undefined;
    const msg =
      typeof errObj === "string"
        ? errObj
        : typeof errObj?.message === "string"
          ? errObj.message
          : `Remote takeover request failed (${res.status})`;
    const err = new Error(msg) as Error & {
      status?: number;
      code?: string;
      details?: PendingRecoveryDetails;
    };
    err.status = res.status;
    if (errObj && typeof errObj === "object" && typeof errObj.code === "string") {
      err.code = errObj.code;
      err.details = pendingRecoveryDetails(err.code, errObj.details);
    }
    throw err;
  }
  if (action === "stop" || action === "resume") {
    ctx.takeoverE2eeKeys.delete(sessionKey);
  } else {
    const nextMeta = extractTakeoverE2eeMeta(data);
    if (nextMeta.jwk || nextMeta.pem || nextMeta.lockId) {
      const prev = ctx.takeoverE2eeKeys.get(sessionKey);
      ctx.takeoverE2eeKeys.set(sessionKey, {
        jwk: nextMeta.jwk ?? prev?.jwk,
        pem: nextMeta.pem ?? prev?.pem,
        lockId: nextMeta.lockId ?? prev?.lockId,
      });
    }
  }
  return data as TakeoverCallResult;
}

export async function fetchApprovalReviewScreenshot(
  ctx: TakeoverRelayContext,
  approvalId: string,
  nodeId?: string
): Promise<ApprovalReviewScreenshot | null> {
  const token = ctx.getAccessToken();
  if (!token || !nodeId) return null;
  const res = await fetch(
    `${ctx.getRelayUrl()}/nodes/${encodeURIComponent(nodeId)}/approvals/${encodeURIComponent(approvalId)}/review-screenshot`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Could not load review screenshot (${res.status})`);
  }
  const data = safeJsonParse(await res.text()) as
    | ApprovalReviewScreenshot
    | { screenshot?: ApprovalReviewScreenshot | null; data?: ApprovalReviewScreenshot | null }
    | null;
  if (data && "base64" in data && typeof data.base64 === "string" && data.base64.length > 0) {
    return data;
  }
  if (data && "screenshot" in data && data.screenshot?.base64) return data.screenshot;
  if (data && "data" in data && data.data?.base64) return data.data;
  return null;
}

export async function postVaultPluginDecision(
  ctx: TakeoverRelayContext,
  id: string,
  decision: "approve" | "deny",
  nodeId?: string
): Promise<void> {
  const token = ctx.getAccessToken();
  if (!token || !nodeId) throw new Error("Select the paired device for this request.");
  const res = await fetch(
    `${ctx.getRelayUrl()}/nodes/${encodeURIComponent(nodeId)}/vault-plugin-decision`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify({ id, decision }),
    }
  );
  if (!res.ok || (await res.json()).complete !== true) {
    throw new Error("Device did not confirm the decision.");
  }
}

export async function postChallengeResponse(
  ctx: TakeoverRelayContext,
  challengeId: string,
  payload: ChallengeResponsePayload,
  nodeId?: string
): Promise<void | "stale" | "saved" | "unsaved" | "unknown"> {
  const token = ctx.getAccessToken();
  if (!token || !nodeId) {
    throw new Error("Select a paired device to respond to this challenge.");
  }
  const action = payload.decision === "cancel" || payload.decision === "deny" ? "cancel" : "respond";
  const res = await fetch(
    `${ctx.getRelayUrl()}/nodes/${encodeURIComponent(nodeId)}/challenges/${encodeURIComponent(challengeId)}/${action}`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    }
  );
  if (res.status === 404) return "stale";
  if (!res.ok) {
    throw new Error(`Challenge response failed (${res.status})`);
  }
  const result = await res.json().catch(() => null);
  if (action === "cancel" && result?.canceled === false) return "stale";
  if (result?.saveStatus === "unknown") return "unknown";
  if (result?.saveStatus === "saved") return "saved";
  if (result?.saveStatus === "failed") return "unsaved";
  if (typeof result?.saved === "boolean") return result.saved ? "saved" : "unsaved";
}
