import { loginWriter } from "../vault/save-login";
import {
  resolveChallengeDeliverySurface,
  type ChallengeResolvedSurface,
  type RequestFormInputField,
  type RequestVerificationInput,
  type RequestVerificationResult,
} from "@hansonhub/contracts/agent-secrets";
import {
  assertSafeProfileId,
  HansonError,
  parseCanonicalOrigin,
} from "../../contracts";
import { isSensitiveProvisioningQr } from "../login/auth-wall-detection";
import { getPageId } from "../local-login";
import type { OwnedClientTab } from "../tab-manager";
import type { CompleteFormCreateResult } from "./form-handoff";
import { runtimeFillPaymentMethod } from "./vault-challenges/fill-payment";
import { runtimeInsertVaultSecret } from "./vault-challenges/insert-secret";
import { runtimeListAuthChallenges } from "./vault-challenges/list-challenges";
import { runtimeSubmitAuthOtp } from "./vault-challenges/submit-otp";
import type {
  ExtendedChallengeResponsePayload,
  ExtendedChallengeResponseResult,
  RuntimeVaultChallengesHost,
} from "./vault-challenges/types";

export {
  runtimeFillPaymentMethod,
  runtimeInsertVaultSecret,
  runtimeListAuthChallenges,
  runtimeSubmitAuthOtp,
};
export type {
  ExtendedChallengeResponsePayload,
  ExtendedChallengeResponseResult,
  RuntimeVaultChallengesHost,
};

/** Tier 1 standalone `request_verification` handler (`otp` | `phone_push` | `qr_link` | `qr_opaque`). */
export async function runtimeRequestVerification(
  host: RuntimeVaultChallengesHost,
  clientId: string,
  profileId: string,
  input: Omit<RequestVerificationInput, "profileId">,
  options?: { dashboardBaseUrl?: string },
): Promise<RequestVerificationResult> {
  const safeId = assertSafeProfileId(profileId);
  const explicitTabId = input.tabId?.trim() || undefined;
  let tab: OwnedClientTab | null = null;
  let pageId: string | undefined;
  let pageUrl: string | undefined;
  let originInput = input.origin?.trim() ?? "";

  try {
    tab = explicitTabId
      ? await host.requireExistingClientTab(clientId, safeId, explicitTabId)
      : await host.requireExistingClientTab(clientId, safeId);
    if (!tab.page.isClosed()) {
      pageId = getPageId(tab.page);
      pageUrl = tab.page.url();
      if (!originInput) originInput = pageUrl;
    }
  } catch {
    if (!originInput) {
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Provide an explicit HTTPS origin or open an authorized tab first.");
    }
  }

  const origin = parseCanonicalOrigin(originInput);
  if (!origin.startsWith("https://")) {
    throw new HansonError("ORIGIN_NOT_ALLOWED", "Verification requests require a canonical HTTPS origin.");
  }
  const navDecision = host.policy.evaluateNavigation(clientId, safeId, origin);
  if (!navDecision.allowed) {
    throw new HansonError("ORIGIN_NOT_ALLOWED", `Origin not authorized for verification (${navDecision.reasonCode}).`, {
      origin,
      reasonCode: navDecision.reasonCode,
    });
  }
  const secretDecision = host.policy.evaluateAgentSecretsSignIn?.(clientId, safeId, origin);
  if (secretDecision?.mode === "block") {
    throw new HansonError("FORBIDDEN", `Verification requests are blocked by policy (${secretDecision.reasonCode}).`, {
      origin,
      reasonCode: secretDecision.reasonCode,
    });
  }

  if ((input.kind === "otp" || explicitTabId) && (!pageUrl || parseCanonicalOrigin(pageUrl) !== origin)) {
    throw new HansonError("ORIGIN_NOT_ALLOWED", "Open the matching verification tab first.");
  }
  if (input.qrData && !/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(input.qrData)) {
    throw new HansonError("VALIDATION_ERROR", "Provide a QR image.");
  }
  if (input.kind === "otp" && !host.challengeE2eePublicJwk) {
    host.challengeE2eePublicJwk = await host.challengeE2ee.getPublicKeyJwk().catch(() => null);
  }

  const deliverySurface = resolveChallengeDeliverySurface(input.kind, input.surface);
  const ttlMs = (input.expiresInSeconds ?? 300) * 1000;
  let qrHost: string | null = null;
  if (input.qrUrl) {
    const url = new URL(input.qrUrl);
    if (url.protocol !== "https:" || url.username || url.password || isSensitiveProvisioningQr(input.qrUrl)) {
      throw new HansonError("VALIDATION_ERROR", "Use a non-secret HTTPS verification link.");
    }
    qrHost = url.host;
  }
  const method = input.kind === "otp" ? "authenticator" : input.kind === "phone_push" ? "push" : "unknown";
  const record = host.authChallenges.create({
    clientId,
    profileId: safeId,
    origin,
    ...(pageId ? { pageId } : {}),
    ...(pageUrl ? { pageUrl } : {}),
    kind: input.kind,
    portalKind: input.kind,
    deliverySurface,
    promptText: input.prompt ?? null,
    hint: input.destinationHint ?? null,
    challengeNumber: input.challengeNumber ?? null,
    ...(input.digitCount ? { digitCount: input.digitCount } : {}),
    ...(input.qrUrl ? { qrUrl: input.qrUrl, qrHost, qrVetted: false } : {}),
    ...(input.qrData ? { qrDataUrl: input.qrData } : {}),
    guidance: {
      method,
      source: input.destinationHint ?? origin,
      action: input.prompt ?? (input.kind === "otp" ? "Enter your verification code in Control Portal." : "Approve the verification prompt."),
      ...(input.destinationHint ? { hint: input.destinationHint } : {}),
    },
    ttlMs,
  });
  if (tab && !tab.page.isClosed()) {
    host.watchPageChallenges(tab.page);
  }
  host.onPendingRequestCreated?.();

  const status: RequestVerificationResult["status"] =
    input.kind === "otp" ? "otp_required" : input.kind === "phone_push" ? "push_approval_required" : "qr_required";
  return {
    challengeId: record.challengeId,
    kind: input.kind,
    status,
    deliverySurface: record.deliverySurface,
    portalUrl: host.buildTakeoverUrl(safeId, options?.dashboardBaseUrl),
    expiresAt: new Date(record.expiresAt).toISOString(),
  };
}

function canFillForm(host: RuntimeVaultChallengesHost, clientId: string, profileId: string, origin: string, hasPaymentField: boolean) {
  if (hasPaymentField && host.policy.evaluateAgentPayments?.(clientId, profileId, origin)?.mode === "block") return false;
  if (host.store?.getPaused() || host.store?.recovery?.state(profileId).paused) return false;
  if (!host.policy.evaluateNavigation(clientId, profileId, origin).allowed ||
      host.policy.evaluateAgentSecretsSignIn?.(clientId, profileId, origin)?.mode === "block") return false;
  const write = host.policy.evaluateInteraction({
    clientId, profileId, currentUrl: origin, actionType: "fill", targetHash: "complete_form",
  });
  // Submitting the single-use Portal card supplies consent for Ask.
  return write.allowed || write.requiresApproval;
}

/** Tier 2 `interact(type: "request_form_input")` E2EE handoff creator. */
export async function runtimeRequestFormInput(
  host: RuntimeVaultChallengesHost,
  clientId: string,
  profileId: string,
  input: {
    tabId?: string;
    fields: ReadonlyArray<RequestFormInputField>;
    title?: string;
    description?: string;
    saveToVaultEligible?: boolean;
    dashboardBaseUrl?: string;
  },
): Promise<CompleteFormCreateResult> {
  if (!host.formHandoffs) {
    throw new HansonError("INTERNAL_ERROR", "Complete Form handoff manager is unavailable on this runtime.");
  }
  const safeId = assertSafeProfileId(profileId);
  const explicitTabId = input.tabId?.trim() || undefined;
  return host.enqueueClientOp(safeId, clientId, async () => {
    const tab = await host.requireExistingClientTab(clientId, safeId, explicitTabId);
    const pageUrl = tab.page.url();
    const origin = parseCanonicalOrigin(pageUrl);
    if (!origin.startsWith("https://")) {
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Complete Form requests require a canonical HTTPS origin.");
    }
    if (!canFillForm(host, clientId, safeId, origin, input.fields.some(field => field.inputType === "cvv"))) {
      throw new HansonError("FORBIDDEN", "Form input is blocked by current controls.", { origin });
    }
    const portalUrl = host.buildTakeoverUrl(safeId, input.dashboardBaseUrl);
    const saveWriter = input.saveToVaultEligible
      ? loginWriter(host.homeDir, host.store?.controls?.read().controls.vaults, {
          scope: { clientId, profileId: safeId, origin },
        })
      : undefined;
    const created = await host.formHandoffs!.createChallenge({
      authChallenges: host.authChallenges,
      clientId,
      profileId: safeId,
      tabId: tab.tabId,
      page: tab.page,
      origin,
      fields: input.fields,
      title: input.title,
      description: input.description,
      saveToVaultEligible: input.saveToVaultEligible,
      saveProvider: saveWriter?.provider,
      saveTargetId: saveWriter?.targetId,
      saveDestinationLabel: saveWriter?.destinationLabel,
      saveConfigDigest: saveWriter?.configDigest,
      portalUrl,
    });
    host.watchPageChallenges(tab.page);
    host.onPendingRequestCreated?.();
    return created;
  }, { tabId: explicitTabId });
}

export async function runtimeRespondAuthChallenge(
  host: RuntimeVaultChallengesHost,
  challengeId: string,
  payload: ExtendedChallengeResponsePayload,
): Promise<ExtendedChallengeResponseResult> {
  const action = typeof payload.action === "string" ? payload.action.trim() : "";
  if (!["approve", "deny", "cancel", "dismiss", "submit"].includes(action)) {
    return { ok: false, status: "invalid_action", challengeId };
  }
  const surface: ChallengeResolvedSurface = payload.resolvedBySurface === "chat" ? "chat" : "portal";
  const existing = host.authChallenges.get(challengeId);
  if (!existing || existing.status !== "pending") {
    const prior = host.authChallenges.getResolution(challengeId);
    if (prior && prior.deliverySurface === "dual") {
      return {
        ok: true,
        alreadyResolved: true,
        status: "already_resolved",
        challengeId,
        ...(prior.resolvedBySurface ? { resolvedBySurface: prior.resolvedBySurface } : {}),
      };
    }
    return { ok: false, status: "not_found", challengeId };
  }
  if (payload.expectedClientId && existing.clientId !== payload.expectedClientId) {
    return { ok: false, status: "client_mismatch", challengeId };
  }
  // Fail closed: sensitive portal_only challenges can NEVER be answered via chat.
  if (surface === "chat" && existing.deliverySurface === "portal_only") {
    return { ok: false, status: "portal_only_required", challengeId };
  }
  if (action === "deny" || action === "cancel" || action === "dismiss") {
    host.formHandoffs?.cleanup(challengeId);
    if (existing.deliverySurface === "dual") {
      const res = host.authChallenges.resolveDualSurface(challengeId, surface, "dismiss");
      return {
        ok: res.ok,
        status: res.status === "dismissed" ? "canceled" : res.status,
        challengeId,
        ...(res.alreadyResolved ? { alreadyResolved: true } : {}),
        ...(res.resolvedBySurface ? { resolvedBySurface: res.resolvedBySurface } : {}),
      };
    }
    const canceled = host.authChallenges.cancel(challengeId);
    return { ok: canceled, status: canceled ? "canceled" : "not_found", challengeId };
  }
  if (existing.kind === "complete_form") {
    if (payload.formValues !== undefined) {
      return { ok: false, status: "e2ee_required", challengeId };
    }
    if (action !== "submit") {
      return { ok: false, status: "invalid_action", challengeId };
    }
    if (!host.formHandoffs) {
      return { ok: false, status: "not_found", challengeId };
    }
    const manager = host.formHandoffs;
    const record = manager.getBinding(challengeId);
    if (!record) return { ok: false, status: "not_found", challengeId };
    const formRes = await host.enqueueClientOp(record.profileId, record.clientId, async () => {
      const tab = await host.requireExistingClientTab(record.clientId, record.profileId, record.tabId);
      return manager.fulfillChallenge({
        authChallenges: host.authChallenges,
        challengeId,
        sealedFormValues: payload.sealedFormValues,
        writer: ({ clientId, profileId, origin, targetId, configDigest }) =>
          loginWriter(host.homeDir, host.store?.controls?.read().controls.vaults, {
            scope: { clientId, profileId, origin },
            targetId,
            configDigest,
          }),
        resolvedBySurface: surface,
        expectedClientId: payload.expectedClientId,
        authorize: bound => tab.page === bound.page && !bound.page.isClosed() &&
          host.policy.normalizeOrigin(bound.page.url()) === bound.origin &&
          canFillForm(host, bound.clientId, bound.profileId, bound.origin, bound.hasPaymentField),
      });
    }, { tabId: record.tabId });
    return {
      ok: formRes.ok,
      ...(formRes.saved !== undefined ? { saved: formRes.saved } : {}),
      ...(formRes.saveStatus ? { saveStatus: formRes.saveStatus } : {}),
      ...(formRes.saveReceipt ? { saveReceipt: formRes.saveReceipt } : {}),
      ...(formRes.saveErrorCode ? { saveErrorCode: formRes.saveErrorCode } : {}),
      status: formRes.status,
      challengeId,
      ...(formRes.filledFieldIds ? { filledFieldIds: formRes.filledFieldIds } : {}),
      ...(formRes.saveToVaultAvailable !== undefined ? { saveToVaultAvailable: formRes.saveToVaultAvailable } : {}),
      ...(formRes.errorCode ? { errorCode: formRes.errorCode } : {}),
      ...(formRes.fallbackTier ? { fallbackTier: formRes.fallbackTier } : {}),
    };
  }
  if (existing.kind === "qr_link" || existing.kind === "qr_opaque" || existing.kind === "phone_push") {
    if (action === "approve") {
      const res = host.authChallenges.resolveDualSurface(challengeId, surface, "approve");
      return {
        ok: res.ok,
        status: res.status,
        challengeId,
        ...(res.alreadyResolved ? { alreadyResolved: true } : {}),
        ...(res.resolvedBySurface ? { resolvedBySurface: res.resolvedBySurface } : {}),
      };
    }
    return { ok: false, status: "invalid_action", challengeId };
  }
  if (existing.kind === "otp") {
    const rawCode = typeof payload.code === "string" ? payload.code.trim() : "";
    const rawEncrypted = typeof payload.encryptedCode === "string" ? payload.encryptedCode.trim() : "";
    // Reject mixed plaintext + ciphertext payloads unconditionally.
    if (rawCode && rawEncrypted) {
      return { ok: false, status: "invalid_otp_response", challengeId };
    }
    // Hosted Relay OTP submissions MUST use WebCrypto E2EE (plaintext allowed only on loopback).
    if (payload.viaRelay && !rawEncrypted) {
      return { ok: false, status: "e2ee_required", challengeId };
    }
    let resolvedCode = rawCode;
    if (rawEncrypted) {
      const decrypted = await host.challengeE2ee.decrypt(rawEncrypted);
      if (!decrypted) {
        return { ok: false, status: "invalid_e2ee_payload", challengeId };
      }
      resolvedCode = decrypted.trim();
    }
    if (action !== "submit" || !resolvedCode || !/^[A-Za-z0-9]{4,12}$/.test(resolvedCode)) {
      return { ok: false, status: "invalid_otp_response", challengeId };
    }
    const otpRes = await runtimeSubmitAuthOtp(host, existing.clientId, challengeId, resolvedCode);
    return { ok: otpRes.status === "signed_in", status: otpRes.status, challengeId };
  }
  if (action !== "approve") {
    return { ok: false, status: "invalid_action", challengeId };
  }
  const selectedHandles = Array.isArray(payload.accountHandles)
    ? payload.accountHandles.map((h) => h.trim()).filter(Boolean)
    : undefined;
  const rawSingular = payload.accountHandle?.trim() || payload.secretHandle?.trim() || undefined;
  if (
    payload.accountHandle?.trim() &&
    payload.secretHandle?.trim() &&
    payload.accountHandle.trim() !== payload.secretHandle.trim()
  ) {
    return { ok: false, status: "invalid_selection", challengeId };
  }
  const approved = host.authChallenges.approve(challengeId, {
    selectedHandle: rawSingular,
    selectedHandles,
    rememberAccount: !payload.viaRelay && payload.rememberAccount === true,
    resolvedBySurface: surface,
  });
  return {
    ok: Boolean(approved),
    status: approved ? "approved" : "invalid_selection",
    challengeId,
    ...(approved ? { resolvedBySurface: approved.resolvedBySurface ?? surface } : {}),
  };
}
