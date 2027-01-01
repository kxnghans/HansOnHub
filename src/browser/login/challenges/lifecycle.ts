import { resolveChallengeDeliverySurface, type ChallengeResolvedSurface } from "@hansonhub/contracts/agent-secrets";
import crypto from "node:crypto";
import {
  AUTO_LAUNCH_CHALLENGE_TTL_MS,
  DEFAULT_CHALLENGE_TTL_MS,
  defaultPortalKindFor,
  type AuthChallengeRecord,
  type ConsumeChallengeExpected,
  type CreateAuthChallengeParams,
} from "./types";

export function isDedupableChallengeKind(kind: AuthChallengeRecord["kind"]): boolean {
  return (
    kind === "otp" ||
    kind === "phone_push" ||
    kind === "qr_link" ||
    kind === "qr_opaque" ||
    kind === "auto_launch"
  );
}

export function refreshDedupedChallenge(
  existing: AuthChallengeRecord,
  params: CreateAuthChallengeParams,
): AuthChallengeRecord {
  // Polling must not extend a pending request indefinitely or overwrite a chosen account.
  if (params.guidance && (!existing.accountHandle || params.accountHandle)) {
    existing.guidance = params.guidance;
    existing.accountHandle = params.accountHandle ?? null;
  }
  if (params.requestedOrigin !== undefined) existing.requestedOrigin = params.requestedOrigin;
  if (params.pageUrl !== undefined) existing.pageUrl = params.pageUrl;
  if (params.digitCount !== undefined) existing.digitCount = params.digitCount;
  if (params.qrUrl !== undefined) existing.qrUrl = params.qrUrl;
  if (params.qrHost !== undefined) existing.qrHost = params.qrHost;
  if (params.qrVetted !== undefined) existing.qrVetted = params.qrVetted;
  if (params.qrDataUrl !== undefined) existing.qrDataUrl = params.qrDataUrl;
  if (params.promptText !== undefined) existing.promptText = params.promptText;
  if (params.challengeNumber !== undefined) existing.challengeNumber = params.challengeNumber;
  if (params.hint !== undefined) existing.hint = params.hint;
  return { ...existing };
}

export function buildChallengeRecord(params: CreateAuthChallengeParams, now: number): AuthChallengeRecord {
  const defaultTtlMs =
    params.kind === "auto_launch" ? AUTO_LAUNCH_CHALLENGE_TTL_MS : DEFAULT_CHALLENGE_TTL_MS;
  const portalKind = params.portalKind ?? defaultPortalKindFor(params.kind);
  const deliverySurface = resolveChallengeDeliverySurface(portalKind, params.deliverySurface);
  return {
    challengeId: `chg_${crypto.randomBytes(12).toString("hex")}`,
    clientId: params.clientId,
    profileId: params.profileId,
    origin: params.origin,
    ...(params.requestedOrigin ? { requestedOrigin: params.requestedOrigin } : {}),
    ...(params.pageId ? { pageId: params.pageId } : {}),
    ...(params.pageUrl ? { pageUrl: params.pageUrl } : {}),
    kind: params.kind,
    portalKind,
    deliverySurface,
    ...(params.completeForm ? { completeForm: params.completeForm } : {}),
    ...(params.nonce ? { nonce: params.nonce } : {}),
    accountHandle: params.accountHandle ?? null,
    ...(params.bindingFingerprint !== undefined ? { bindingFingerprint: params.bindingFingerprint } : {}),
    ...(params.bindingFingerprints ? { bindingFingerprints: params.bindingFingerprints } : {}),
    selectedHandle: null,
    ...(params.accounts ? { accounts: params.accounts } : {}),
    ...(params.secretLabel !== undefined ? { secretLabel: params.secretLabel } : {}),
    ...(params.vaultName !== undefined ? { vaultName: params.vaultName } : {}),
    ...(params.paymentProvider !== undefined ? { paymentProvider: params.paymentProvider } : {}),
    ...(params.paymentBrand !== undefined ? { paymentBrand: params.paymentBrand } : {}),
    ...(params.paymentLast4 !== undefined ? { paymentLast4: params.paymentLast4 } : {}),
    ...(params.paymentExpMonth !== undefined ? { paymentExpMonth: params.paymentExpMonth } : {}),
    ...(params.paymentExpYear !== undefined ? { paymentExpYear: params.paymentExpYear } : {}),
    ...(params.amountHint !== undefined ? { amountHint: params.amountHint } : {}),
    ...(params.merchantHint !== undefined ? { merchantHint: params.merchantHint } : {}),
    ...(params.digitCount !== undefined ? { digitCount: params.digitCount } : {}),
    ...(params.qrUrl !== undefined ? { qrUrl: params.qrUrl } : {}),
    ...(params.qrHost !== undefined ? { qrHost: params.qrHost } : {}),
    ...(params.qrVetted !== undefined ? { qrVetted: params.qrVetted } : {}),
    ...(params.qrDataUrl !== undefined ? { qrDataUrl: params.qrDataUrl } : {}),
    ...(params.promptText !== undefined ? { promptText: params.promptText } : {}),
    ...(params.challengeNumber !== undefined ? { challengeNumber: params.challengeNumber } : {}),
    ...(params.guidance ? { guidance: params.guidance } : {}),
    ...(params.hint !== undefined ? { hint: params.hint } : {}),
    status: "pending",
    createdAt: now,
    expiresAt: now + (params.ttlMs ?? defaultTtlMs),
  };
}

export function applyChallengeApproval(
  rec: AuthChallengeRecord,
  selection?: {
    selectedHandle?: string | null;
    selectedHandles?: string[];
    rememberAccount?: boolean;
    resolvedBySurface?: ChallengeResolvedSurface;
  },
): boolean {
  // Hard-terminated (canceled/revoked/consumed/expired) challenges cannot be approved.
  if (rec.status !== "pending") return false;
  // Sensitive portal_only challenges can NEVER be resolved from chat.
  if (selection?.resolvedBySurface === "chat" && rec.deliverySurface === "portal_only") {
    return false;
  }

  const singular = selection?.selectedHandle?.trim() || "";
  const plural = Array.isArray(selection?.selectedHandles)
    ? selection.selectedHandles.map((h) => h.trim()).filter(Boolean)
    : null;

  // Reject conflicting singular and plural selections immediately (e.g. A + [B, A]).
  if (singular && plural && (plural.length !== 1 || plural[0] !== singular)) {
    return false;
  }
  const requestedHandles = plural ? [...new Set(plural)] : singular ? [singular] : [];

  // Bind approval strictly to original choices; reject any unknown or conflicting handle.
  if (rec.accounts && rec.accounts.length > 0) {
    const allowed = new Set(rec.accounts.map((a) => a.account_handle));
    if (requestedHandles.length > 0) {
      if (requestedHandles.some((h) => !allowed.has(h))) return false;
      if (rec.accountHandle && (requestedHandles.length !== 1 || requestedHandles[0] !== rec.accountHandle)) {
        return false;
      }
      rec.selectedHandles = requestedHandles;
      rec.selectedHandle = requestedHandles[0] ?? null;
    } else if (rec.accountHandle) {
      rec.selectedHandle = rec.accountHandle;
      rec.selectedHandles = [rec.accountHandle];
    } else if (rec.accounts.length > 1) {
      // Multi-choice picker requires an explicit operator selection.
      return false;
    } else {
      rec.selectedHandle = rec.accounts[0]!.account_handle;
      rec.selectedHandles = [rec.accounts[0]!.account_handle];
    }
  } else if (requestedHandles.length > 0) {
    if (rec.accountHandle && (requestedHandles.length !== 1 || requestedHandles[0] !== rec.accountHandle)) {
      return false;
    }
    if (!rec.accountHandle && requestedHandles.length !== 1) return false;
    rec.selectedHandles = requestedHandles;
    rec.selectedHandle = requestedHandles[0] ?? null;
  } else if (rec.accountHandle) {
    rec.selectedHandle = rec.accountHandle;
    rec.selectedHandles = [rec.accountHandle];
  }

  if (rec.selectedHandle && rec.bindingFingerprints?.[rec.selectedHandle]) {
    rec.bindingFingerprint = rec.bindingFingerprints[rec.selectedHandle];
  }

  if (
    selection?.rememberAccount === true &&
    rec.kind === "sign_in" &&
    rec.portalKind === "account_select" &&
    requestedHandles.length === 1 &&
    rec.selectedHandles?.length === 1 &&
    rec.bindingFingerprint &&
    rec.accounts?.some(
      (account) =>
        account.kind === "login" &&
        account.account_handle === rec.selectedHandle &&
        Boolean(account.username) &&
        account.origin === (rec.requestedOrigin ?? rec.origin),
    )
  ) {
    rec.rememberAccount = true;
  }

  rec.status = "approved";
  rec.resolvedBySurface = selection?.resolvedBySurface ?? "portal";
  rec.resolvedAt = Date.now();
  return true;
}

export function validateChallengeConsumption(
  rec: AuthChallengeRecord,
  expected: ConsumeChallengeExpected,
): string | null {
  if (rec.clientId !== expected.clientId) return "CHALLENGE_CLIENT_MISMATCH";
  if (expected.profileId && rec.profileId !== expected.profileId) return "CHALLENGE_PROFILE_MISMATCH";
  if (expected.origin && rec.origin !== expected.origin) return "CHALLENGE_ORIGIN_MISMATCH";
  if (expected.kind === "otp") {
    if (!rec.pageId || !expected.pageId || rec.pageId !== expected.pageId) {
      return "CHALLENGE_TAB_MISMATCH";
    }
  } else if (expected.pageId !== undefined && (!rec.pageId || rec.pageId !== expected.pageId)) {
    return "CHALLENGE_TAB_MISMATCH";
  }
  if (rec.kind !== expected.kind) return "CHALLENGE_KIND_MISMATCH";
  if (expected.resolvedBySurface === "chat" && rec.deliverySurface === "portal_only") {
    return "PORTAL_ONLY_SURFACE_REQUIRED";
  }
  if (expected.kind === "complete_form") {
    if (!rec.nonce || expected.expectedNonce !== rec.nonce) return "CHALLENGE_NONCE_MISMATCH";
  }
  if (expected.kind !== "otp" && expected.kind !== "complete_form" && rec.status !== "approved") {
    return "CHALLENGE_NOT_APPROVED";
  }
  const boundHandle = rec.selectedHandle ?? rec.accountHandle;
  if (expected.expectedHandle) {
    if (expected.kind === "auto_launch") {
      if (!boundHandle || boundHandle !== expected.expectedHandle) return "CHALLENGE_HANDLE_MISMATCH";
    } else {
      const allowedHandles = rec.selectedHandles?.length
        ? rec.selectedHandles
        : boundHandle
          ? [boundHandle]
          : [];
      if (allowedHandles.length > 0 && !allowedHandles.includes(expected.expectedHandle)) {
        return "CHALLENGE_HANDLE_MISMATCH";
      }
    }
  }
  if (rec.bindingFingerprint && expected.expectedFingerprint !== rec.bindingFingerprint) {
    return "CHALLENGE_BINDING_CHANGED";
  }
  if (
    expected.expectedHandle &&
    rec.bindingFingerprints?.[expected.expectedHandle] &&
    expected.expectedFingerprint !== rec.bindingFingerprints[expected.expectedHandle]
  ) {
    return "CHALLENGE_BINDING_CHANGED";
  }
  return null;
}
