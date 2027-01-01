import {
  assertSafeProfileId,
  parseCanonicalOrigin,
} from "../../../contracts";
import {
  executeBlindPaymentFill,
  readPaymentCardForFill,
  resolvePaymentMethodByHandle,
  wipeEphemeralCard,
} from "../../credential-provider";
import { getPageId } from "../../local-login";
import { resolveExactOriginPage, selectOwnedTabForOrigin } from "../vault-sign-in/origin-tabs";
import type { RuntimeVaultChallengesHost } from "./types";

export async function runtimeFillPaymentMethod(
  host: RuntimeVaultChallengesHost,
  clientId: string,
  profileId: string,
  originInput: string,
  paymentHandle: string,
  options?: {
    tabId?: string;
    challengeId?: string;
    amountHint?: string;
    merchantHint?: string;
    dashboardBaseUrl?: string;
  },
): Promise<{
  status: "payment_filled" | "consent_required" | "handoff_required" | "vault_locked" | "blocked";
  challenge_id: string | null;
  origin: string;
  summary: string;
  next_action: string;
  takeover_url: string;
  tabId?: string;
  filled_fields?: string[];
}> {
  const safeId = assertSafeProfileId(profileId);
  const origin = parseCanonicalOrigin(originInput);
  const explicitTabId = options?.tabId?.trim() || undefined;
  const takeoverUrl = host.buildTakeoverUrl(safeId, options?.dashboardBaseUrl);

  return host.enqueueClientOp(safeId, clientId, async () => {
    const navDecision = host.policy.evaluateNavigation(clientId, safeId, origin);
    if (!navDecision.allowed) {
      return {
        status: "blocked",
        challenge_id: null,
        origin,
        summary: `Destination origin is not authorized for payment fill (${navDecision.reasonCode}).`,
        next_action: "Grant access to this origin first or complete checkout via Take Over.",
        takeover_url: takeoverUrl,
      };
    }

    const getPaymentMode = () => host.policy.evaluateAgentPayments?.(clientId, safeId, origin)?.mode ?? "ask";
    const paymentMode = getPaymentMode();

    if (paymentMode === "block" || !origin.startsWith("https://")) {
      return {
        status: "blocked",
        challenge_id: null,
        origin,
        summary: "Agent payment fill is blocked for this origin.",
        next_action: "Complete payment manually via Take Over.",
        takeover_url: takeoverUrl,
      };
    }

    const getPaymentControls = () => host.store?.controls?.read().controls.payments;
    const scope = { clientId, profileId: safeId, origin };
    const suppliedChallengeId = options?.challengeId?.trim();
    const challengeRecord = suppliedChallengeId ? host.authChallenges.get(suppliedChallengeId) : null;
    if (suppliedChallengeId && (!challengeRecord || challengeRecord.kind !== "payment_fill" ||
        challengeRecord.clientId !== clientId || challengeRecord.profileId !== safeId || challengeRecord.origin !== origin)) {
      return {
        status: "blocked",
        challenge_id: null,
        origin,
        summary: "Payment fill challenge could not be used (CHALLENGE_NOT_FOUND).",
        next_action: "Request a fresh payment approval or complete checkout via Take Over.",
        takeover_url: takeoverUrl,
      };
    }

    const approvedHandle =
      challengeRecord?.selectedHandle?.trim() || challengeRecord?.accountHandle?.trim() || undefined;
    const requestedHandle = paymentHandle.trim();
    if (suppliedChallengeId && approvedHandle && requestedHandle && requestedHandle !== approvedHandle) {
      return {
        status: "blocked",
        challenge_id: null,
        origin,
        summary: "Requested payment_handle does not match the operator-approved payment method.",
        next_action: "Retry with the approved handle or request fresh approval.",
        takeover_url: takeoverUrl,
      };
    }

    const effectiveHandle = approvedHandle ?? requestedHandle;
    const method = await resolvePaymentMethodByHandle(host.homeDir, effectiveHandle, getPaymentControls(), undefined, scope);
    if (!method) {
      return {
        status: "blocked",
        challenge_id: null,
        origin,
        summary: "Selected payment method is not available or disabled on this device.",
        next_action: "Call list_payment_methods to inspect enabled local payment bridges.",
        takeover_url: takeoverUrl,
      };
    }

    const cleanAmountHint = options?.amountHint?.trim().slice(0, 40) || undefined;
    const cleanMerchantHint = options?.merchantHint?.trim().slice(0, 80) || undefined;

    const tab = explicitTabId
      ? await host.requireExistingClientTab(clientId, safeId, explicitTabId)
      : await (async () => {
          const matched = host.tabs && selectOwnedTabForOrigin(host.tabs, safeId, clientId, [origin]);
          return host.requireExistingClientTab(clientId, safeId, matched ? matched.tabId : undefined);
        })();
    const targetPage = resolveExactOriginPage(tab, origin);
    const pageUrl = targetPage.url();
    const pageId = getPageId(targetPage);
    const stillAuthorized = () => {
      try {
        const mode = getPaymentMode();
        const currentControls = getPaymentControls();
        const enabled = method.customBridge
          ? currentControls?.some(row => row.id === method.customBridge?.controlId && row.enabled) === true
          : currentControls?.find(row => row.id.toLowerCase() === method.provider)?.enabled !== false;
        return enabled && mode !== "block" && host.policy.evaluateNavigation(clientId, safeId, origin).allowed &&
          !targetPage.isClosed() && targetPage.url() === pageUrl && parseCanonicalOrigin(pageUrl) === origin;
      } catch {
        return false;
      }
    };
    const staleContext = {
      status: "blocked" as const,
      challenge_id: null,
      origin,
      summary: "The checkout page or payment permission changed.",
      next_action: "Reopen the authorized checkout and retry.",
      takeover_url: takeoverUrl,
    };
    if (!stillAuthorized()) return staleContext;

    // Hub Controls are authoritative: `ask` (default) requires 1-tap Portal approval; `allow` fills
    // checkout fields blindly without prompting (still never exposing PAN/CVV and never clicking Pay).
    if (!suppliedChallengeId && getPaymentMode() !== "allow") {
      const challenge = host.authChallenges.create({
        clientId,
        profileId: safeId,
        origin,
        pageId,
        pageUrl,
        kind: "payment_fill",
        portalKind: "payment_fill",
        accountHandle: method.descriptor.handle,
        bindingFingerprint: method.fingerprint,
        secretLabel: method.descriptor.label,
        vaultName: method.descriptor.provider,
        paymentProvider: method.descriptor.provider,
        paymentBrand: method.descriptor.brand,
        paymentLast4: method.descriptor.last4,
        paymentExpMonth: method.descriptor.expMonth,
        paymentExpYear: method.descriptor.expYear,
        ...(cleanAmountHint ? { amountHint: cleanAmountHint } : {}),
        ...(cleanMerchantHint ? { merchantHint: cleanMerchantHint } : {}),
      });
      host.onPendingRequestCreated?.();
      const cardDisplay = method.descriptor.last4
        ? `${method.descriptor.brand} •••• ${method.descriptor.last4}`
        : method.descriptor.label;
      return {
        status: "consent_required",
        challenge_id: challenge.challengeId,
        origin,
        summary: `Operator approval required before filling ${cardDisplay} on ${origin}.`,
        next_action:
          "Wait for explicit operator approval on this challenge_id in the Control Portal, then retry fill_payment_method once with challenge_id. Never ask for card numbers in chat.",
        takeover_url: takeoverUrl,
      };
    }

    await host.yieldForHumanActivity?.(tab, targetPage);
    if (!stillAuthorized() || (!suppliedChallengeId && getPaymentMode() !== "allow")) return staleContext;

    if (suppliedChallengeId) {
      if (challengeRecord?.pageUrl !== pageUrl || challengeRecord.bindingFingerprint !== method.fingerprint) {
        return staleContext;
      }
      const consumed = host.authChallenges.consume(suppliedChallengeId, {
        clientId,
        profileId: safeId,
        origin,
        pageId,
        kind: "payment_fill",
        expectedHandle: method.descriptor.handle,
        expectedFingerprint: method.fingerprint,
      });
      if (!consumed.ok) {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: `Payment fill challenge could not be used (${consumed.reason}).`,
          next_action: "Request a fresh payment approval or complete checkout via Take Over.",
          takeover_url: takeoverUrl,
        };
      }
    }

    if (method.provider === "stripe_link") {
      return {
        status: "handoff_required",
        challenge_id: null,
        origin,
        summary: "Stripe Link uses your browser wallet directly — no card number is read or filled.",
        next_action: "Ask the operator to confirm the Stripe Link checkout step in Take Over.",
        takeover_url: takeoverUrl,
      };
    }

    const providerLabel = method.provider === "1password" ? "1Password" :
      method.provider === "bitwarden" ? "Bitwarden" : "custom payment bridge";
    const cardRead = await readPaymentCardForFill(host.homeDir, method, scope, getPaymentControls());
    if (cardRead.locked) {
      return {
        status: "vault_locked",
        challenge_id: null,
        origin,
        summary: `${providerLabel} is locked on the host device.`,
        next_action: `Ask the operator to unlock ${providerLabel} locally or complete checkout in Take Over.`,
        takeover_url: takeoverUrl,
      };
    }
    if (!cardRead.card) {
      return {
        status: "blocked",
        challenge_id: null,
        origin,
        summary: `Could not read approved card from local ${providerLabel} (${cardRead.errorCode ?? "UNAVAILABLE"}).`,
        next_action: "Complete checkout manually in Take Over.",
        takeover_url: takeoverUrl,
      };
    }

    const cardPayload = cardRead.card;
    const runFill = async () => {
      if (!stillAuthorized() || (!suppliedChallengeId && getPaymentMode() !== "allow") ||
          (method.descriptor.last4 && !cardPayload.number.endsWith(method.descriptor.last4))) return null;
      return executeBlindPaymentFill({ page: targetPage, expectedOrigin: origin, card: cardPayload });
    };
    let outcome;
    try {
      outcome = await (tab.humanActivity ? tab.humanActivity.runAsAgent(runFill) : runFill());
    } finally {
      wipeEphemeralCard(cardPayload);
    }
    if (!outcome) return staleContext;
    if (!outcome.ok) {
      return {
        status: "blocked",
        challenge_id: null,
        origin,
        summary: `No matching payment fields could be filled (${outcome.reason ?? "UNMATCHED_FIELDS"}).`,
        next_action: "Confirm the checkout card form is visible or complete entry via Take Over.",
        takeover_url: takeoverUrl,
      };
    }

    const cardDisplay = method.descriptor.last4
      ? `${method.descriptor.brand} •••• ${method.descriptor.last4}`
      : method.descriptor.label;
    return {
      status: "payment_filled",
      challenge_id: null,
      origin,
      summary: `Filled ${cardDisplay} into checkout fields on ${origin}. Payment was NOT submitted.`,
      next_action: "Ask the operator to review and click Pay / Place order, or follow Submit & delete policy.",
      takeover_url: takeoverUrl,
      tabId: tab.tabId,
      filled_fields: outcome.filledFields,
    };
  }, { tabId: explicitTabId });
}
