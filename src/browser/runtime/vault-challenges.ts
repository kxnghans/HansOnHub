import type { Page } from "playwright-core";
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
  type AgentAuthBlockerPayload,
  type IPolicyEvaluator,
  type IStateStore,
} from "../../contracts";
import type { ChallengeE2eeBox } from "../../crypto/challenge-e2ee";
import type { CompleteFormCreateResult, CompleteFormHandoffManager } from "./form-handoff";
import {
  computeBindingFingerprint,
  executeBlindPaymentFill,
  listResolvedVaultBindings,
  readPaymentCardForFill,
  resolvePaymentMethodByHandle,
  resolveVaultBindingByHandleAsync,
  wipeEphemeralCard,
} from "../credential-provider";
import {
  executeHeuristicInsertSecret,
  executeHeuristicSubmitOtp,
  getPageId,
  type SignInChallengeRegistry,
  type SignInCircuitBreaker,
} from "../local-login";
import type { SessionKeepAlive } from "../session-keepalive";
import type { ClientTabManager, OwnedClientTab } from "../tab-manager";
import { resolveExactOriginPage, selectOwnedTabForOrigin } from "./vault-sign-in";
import { allowedVaultPluginScope, listVaultPluginBindings } from "../vault-plugin-proposals";

export interface RuntimeVaultChallengesHost {
  homeDir: string;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  authChallenges: SignInChallengeRegistry;
  signInBreaker: SignInCircuitBreaker;
  challengeE2ee: ChallengeE2eeBox;
  challengeE2eePublicJwk: JsonWebKey | null;
  formHandoffs?: CompleteFormHandoffManager;
  keepAlive: SessionKeepAlive;
  tabs?: ClientTabManager;
  buildTakeoverUrl(profileId: string, dashboardBaseUrl?: string): string;
  enqueueClientOp<T>(profileId: string, clientId: string, operation: () => Promise<T>, options?: { profileManagement?: boolean; tabId?: string }): Promise<T>;
  requireExistingClientTab(clientId: string, profileId: string, tabId?: string): Promise<OwnedClientTab>;
  resolveBoundChallengePage(tab: OwnedClientTab, pageId?: string): Page | null;
  resolveBoundChallengeTabAndPage?(clientId: string, profileId: string, pageId?: string): { tab: OwnedClientTab; page: Page } | null;
  watchPageChallenges(page: Page): void;
  onVerificationCompleted?(page: Page): void;
  yieldForHumanActivity?(tab: OwnedClientTab, targetPage?: Page): Promise<void>;
  onPendingRequestCreated?(): void;
}

export async function runtimeInsertVaultSecret(
  host: RuntimeVaultChallengesHost,
  
    clientId: string,
    profileId: string,
    originInput: string,
    secretHandle: string,
    options?: { tabId?: string; ref?: string; selector?: string; challengeId?: string; dashboardBaseUrl?: string }
  ): Promise<AgentAuthBlockerPayload> {
    const safeId = assertSafeProfileId(profileId);
    const origin = parseCanonicalOrigin(originInput);
    const explicitTabId = options?.tabId?.trim() || undefined;
    const explicitRef = options?.ref?.trim() || undefined;
    const explicitSelector = options?.selector?.trim() || undefined;
    const takeoverUrl = host.buildTakeoverUrl(safeId, options?.dashboardBaseUrl);

    return host.enqueueClientOp(safeId, clientId, async () => {
      const requireTargetTab = async (): Promise<OwnedClientTab> => {
        if (explicitTabId) {
          return host.requireExistingClientTab(clientId, safeId, explicitTabId);
        }
        if (host.tabs) {
          const matched = selectOwnedTabForOrigin(host.tabs, safeId, clientId, [origin]);
          if (matched) {
            return host.requireExistingClientTab(clientId, safeId, matched.tabId);
          }
        }
        return host.requireExistingClientTab(clientId, safeId);
      };
      const navDecision = host.policy.evaluateNavigation(clientId, safeId, origin);
      if (!navDecision.allowed) {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: `Destination origin is not authorized for secret insertion (${navDecision.reasonCode}).`,
          next_action: "Grant access to this origin first or enter the secret via Take Over.",
          takeover_url: takeoverUrl,
        };
      }

      const decision = host.policy.evaluateAgentSecretsSignIn
        ? host.policy.evaluateAgentSecretsSignIn(clientId, safeId, origin)
        : { mode: "ask" as const, allowed: false, requiresApproval: true, reasonCode: "AGENT_SECRETS_CONSENT_REQUIRED", origin };

      if (decision.mode === "block") {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: `Agent secret insertion is blocked by policy (${decision.reasonCode}).`,
          next_action: "Enter the secret manually via Take Over.",
          takeover_url: takeoverUrl,
        };
      }

      const vaultControls = host.store?.controls?.read().controls.vaults;
      const suppliedChallengeId = options?.challengeId?.trim();
      const challengeRecord = suppliedChallengeId ? host.authChallenges.get(suppliedChallengeId) : null;
      if (suppliedChallengeId && !challengeRecord) {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "Secret insertion challenge could not be used (CHALLENGE_NOT_FOUND).",
          next_action: "Request a fresh approval or enter the secret via Take Over.",
          takeover_url: takeoverUrl,
        };
      }
      const approvedSecretHandle =
        challengeRecord?.selectedHandle?.trim() || challengeRecord?.accountHandle?.trim() || undefined;
      const agentSecretHandle = secretHandle.trim();

      // Prevent substituting a different secret handle after operator consent.
      if (suppliedChallengeId && approvedSecretHandle && agentSecretHandle && agentSecretHandle !== approvedSecretHandle) {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "Requested secret_handle does not match the operator-approved secret.",
          next_action: "Retry with the approved secret or request fresh consent.",
          takeover_url: takeoverUrl,
        };
      }

      const effectiveSecretHandle = approvedSecretHandle ?? agentSecretHandle;
      const pluginScope = { clientId, profileId: safeId, origin };
      const isPlugin = effectiveSecretHandle.startsWith("plugin:");
      const pluginAllowed = () => Boolean(host.store && allowedVaultPluginScope(host.store, host.policy, pluginScope));
      const resolvePlugin = () => pluginAllowed()
        ? listVaultPluginBindings(host.homeDir, pluginScope, effectiveSecretHandle)[0]
        : undefined;
      const plugin = isPlugin ? resolvePlugin() : undefined;
      const binding = isPlugin ? plugin : await resolveVaultBindingByHandleAsync(
        host.homeDir,
        safeId,
        origin,
        effectiveSecretHandle,
        "secret",
        vaultControls,
      );
      if (!binding) {
        const allSecrets = listResolvedVaultBindings(host.homeDir, safeId, origin, "secret", vaultControls);
        if (allSecrets.length >= 2) {
          const selectChallenge = host.authChallenges.create({
            clientId,
            profileId: safeId,
            origin,
            kind: "insert_secret",
            portalKind: "secret_select",
            accounts: allSecrets.map((b) => b.descriptor),
            bindingFingerprints: Object.fromEntries(
              allSecrets.map((b) => [b.descriptor.account_handle, b.fingerprint ?? ""]),
            ),
          });
          host.onPendingRequestCreated?.();
          return {
            status: "secret_selection_required",
            challenge_id: selectChallenge.challengeId,
            origin,
            summary: `Secret handle "${secretHandle}" not found; select one of ${allSecrets.length} origin-bound secrets.`,
            next_action: "Ask the user which secret_handle to insert.",
            takeover_url: takeoverUrl,
            accounts: allSecrets.map((b) => b.descriptor),
          };
        }
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: `Secret handle "${secretHandle}" is not bound to ${origin}.`,
          next_action: "Call list_vault_accounts to inspect valid origin-bound secret handles.",
          takeover_url: takeoverUrl,
        };
      }

      // Hub Controls are authoritative: `ask` requires 1-tap Portal confirmation, `allow` executes
      // directly while preserving exact HTTPS origin, same-origin form, and field-redaction guards.
      // Any supplied challenge_id is always validated and consumed once, even under Allow.
      const customTargetKey = explicitRef
        ? `ref:${explicitRef}`
        : explicitSelector && explicitSelector !== binding.selector
          ? `sel:${explicitSelector}`
          : "";
      const effectiveFingerprint = customTargetKey
        ? computeBindingFingerprint([binding.fingerprint ?? "", customTargetKey])
        : (binding.fingerprint ?? null);
      const effectiveSecretLabel = customTargetKey
        ? `${binding.descriptor.label} (targeted field)`
        : binding.descriptor.label;

      let tab: OwnedClientTab | null = null;
      if (suppliedChallengeId) {
        tab = await requireTargetTab();
        const suppliedTarget = resolveExactOriginPage(tab, origin);
        await host.yieldForHumanActivity?.(tab, suppliedTarget);
        const consumed = host.authChallenges.consume(suppliedChallengeId, {
          clientId,
          profileId: safeId,
          origin,
          kind: "insert_secret",
          expectedHandle: binding.descriptor.account_handle,
          expectedFingerprint: effectiveFingerprint,
        });
        if (!consumed.ok) {
          return {
            status: "blocked",
            challenge_id: null,
            origin,
            summary: `Secret insertion challenge could not be used (${consumed.reason}).`,
            next_action: "Request a fresh approval or enter the secret via Take Over.",
            takeover_url: takeoverUrl,
          };
        }
      } else if (decision.mode === "ask") {
        const consent = host.authChallenges.create({
          clientId,
          profileId: safeId,
          origin,
          kind: "insert_secret",
          portalKind: "secret_insert",
          accountHandle: binding.descriptor.account_handle,
          bindingFingerprint: effectiveFingerprint,
          secretLabel: effectiveSecretLabel,
          vaultName: binding.descriptor.vault,
        });
        host.onPendingRequestCreated?.();
        return {
          status: "consent_required",
          challenge_id: consent.challengeId,
          origin,
          summary: `User approval required before inserting "${effectiveSecretLabel}" on ${origin}.`,
          next_action: "Wait for one-shot user approval on this challenge_id, or use Take Over.",
          takeover_url: takeoverUrl,
          accounts: [binding.descriptor],
        };
      }

      if (!tab) {
        tab = await requireTargetTab();
        const target = resolveExactOriginPage(tab, origin);
        await host.yieldForHumanActivity?.(tab, target);
      }
      const activeTab = tab;
      const targetPage = resolveExactOriginPage(activeTab, origin);
      const runInsert = () =>
        executeHeuristicInsertSecret({
          page: targetPage,
          binding,
          expectedOrigin: origin,
          takeoverUrl,
          ...(explicitRef ? { ref: explicitRef } : {}),
          ...(explicitSelector ? { selector: explicitSelector } : {}),
          vaultReader: plugin?.vaultReader,
          ...(isPlugin ? { authorize: () => resolvePlugin()?.fingerprint === binding.fingerprint } : {}),
        });
      const result = await (activeTab.humanActivity ? activeTab.humanActivity.runAsAgent(runInsert) : runInsert());
      return { ...result, tabId: activeTab.tabId };
    }, { tabId: explicitTabId });
  }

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

export async function runtimeSubmitAuthOtp(
  host: RuntimeVaultChallengesHost,
  
    clientId: string,
    challengeId: string,
    code: string,
    options?: { dashboardBaseUrl?: string }
  ): Promise<AgentAuthBlockerPayload> {
    const existing = host.authChallenges.get(challengeId);
    const fallbackOrigin = existing?.origin ?? "https://invalid.local";
    const takeoverUrl = host.buildTakeoverUrl(existing?.profileId ?? "default", options?.dashboardBaseUrl);

    if (!existing) {
      return {
        status: "blocked",
        challenge_id: null,
        origin: fallbackOrigin,
        summary: "OTP challenge rejected (CHALLENGE_NOT_FOUND).",
        next_action: "Start a fresh sign-in or complete verification via Take Over.",
        takeover_url: takeoverUrl,
      };
    }

    const { profileId, origin } = existing;
    return host.enqueueClientOp(profileId, clientId, async () => {
      // Re-verify client revocation, hub pause, profile protection, origin auth, and secret policy inside the execution queue.
      const client = host.store?.getClient(clientId);
      const controlsSnapshot = host.store?.controls?.read().controls;
      const clientDisabled = controlsSnapshot?.clients?.[clientId]?.disabled === true;
      const profile = host.store?.getProfile(profileId);
      const navAllowed = host.policy.evaluateNavigation(clientId, profileId, origin).allowed;
      const secretMode = host.policy.evaluateAgentSecretsSignIn?.(clientId, profileId, origin).mode ?? "ask";

      if (
        !origin.startsWith("https://") ||
        (host.store && (!client || client.revokedAt !== null)) ||
        host.store?.getPaused() ||
        clientDisabled ||
        profile?.isProtected ||
        !navAllowed ||
        secretMode === "block"
      ) {
        host.authChallenges.cancel(challengeId);
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: !origin.startsWith("https://")
            ? "OTP submission requires a canonical HTTPS origin."
            : "OTP submission blocked by current client, pause, or policy state.",
          next_action: "Verify client access or complete sign-in via Take Over.",
          takeover_url: host.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      const pending = host.authChallenges.get(challengeId);
      if (!pending || pending.kind !== "otp" || !pending.pageId || pending.clientId !== clientId || pending.profileId !== profileId || pending.origin !== origin) {
        if (pending && !pending.pageId) {
          host.authChallenges.cancel(challengeId);
        }
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "OTP challenge is no longer valid for this client, tab, or origin.",
          next_action: "Start a fresh sign-in or complete verification via Take Over.",
          takeover_url: host.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      const resolvedBound = host.resolveBoundChallengeTabAndPage
        ? host.resolveBoundChallengeTabAndPage(clientId, profileId, pending.pageId)
        : null;
      const tab = resolvedBound
        ? await host.requireExistingClientTab(clientId, profileId, resolvedBound.tab.tabId)
        : await host.requireExistingClientTab(clientId, profileId);
      const boundPage = resolvedBound?.page ?? host.resolveBoundChallengePage(tab, pending.pageId);
      const boundOrigin = boundPage ? host.policy.normalizeOrigin(boundPage.url()) : null;
      if (!boundPage || !boundOrigin || !boundOrigin.startsWith("https://") || boundOrigin !== origin) {
        host.authChallenges.cancel(challengeId);
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "The sign-in tab bound to this OTP challenge changed or closed.",
          next_action: "Start a fresh sign-in or complete verification via Take Over.",
          takeover_url: host.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      // Wait for any active operator typing on the exact bound page BEFORE consuming the OTP challenge.
      await host.yieldForHumanActivity?.(tab, boundPage);
      const recheckedOrigin = !boundPage.isClosed() ? host.policy.normalizeOrigin(boundPage.url()) : null;
      if (boundPage.isClosed() || recheckedOrigin !== origin) {
        host.authChallenges.cancel(challengeId);
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "The sign-in tab bound to this OTP challenge changed or closed while waiting for the operator.",
          next_action: "Start a fresh sign-in or complete verification via Take Over.",
          takeover_url: host.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      const consumed = host.authChallenges.consume(challengeId, {
        clientId,
        profileId,
        origin,
        pageId: pending.pageId,
        kind: "otp",
      });
      if (!consumed.ok) {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: `OTP challenge rejected (${consumed.reason}).`,
          next_action: "Start a fresh sign-in or complete verification via Take Over.",
          takeover_url: host.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
        };
      }

      const runSubmitOtp = () =>
        executeHeuristicSubmitOtp({
          page: boundPage,
          expectedOrigin: origin,
          code,
          takeoverUrl: host.buildTakeoverUrl(profileId, options?.dashboardBaseUrl),
          challenges: host.authChallenges,
          clientId,
          profileId,
        });
      const result = await (tab.humanActivity ? tab.humanActivity.runAsAgent(runSubmitOtp) : runSubmitOtp());
      if (result.status === "signed_in") {
        host.onVerificationCompleted?.(boundPage);
        const boundPageId = getPageId(boundPage);
        host.signInBreaker.reset(profileId, origin);
        host.keepAlive.markSignedIn(profileId, origin);
        host.authChallenges.clearPassiveByOrigin(profileId, origin, boundPageId);
        if (consumed.record.requestedOrigin && consumed.record.requestedOrigin !== origin) {
          host.signInBreaker.reset(profileId, consumed.record.requestedOrigin);
          host.keepAlive.markSignedIn(profileId, consumed.record.requestedOrigin);
          host.authChallenges.clearPassiveByOrigin(profileId, consumed.record.requestedOrigin, boundPageId);
        }
      } else if (result.challenge_id) {
        host.watchPageChallenges(boundPage);
      }
      return result;
    });
  }

export function runtimeListAuthChallenges(
  host: RuntimeVaultChallengesHost, ): ReadonlyArray<Record<string, unknown>> {
    return host.authChallenges.listPending().map((rec) => {
      let domain = rec.origin;
      try {
        domain = new URL(rec.origin).host || rec.origin;
      } catch {
        // Keep raw origin string if unparseable.
      }
      const clientName = host.store?.getClient(rec.clientId)?.name ?? rec.clientId;
      const profileName = host.store?.getProfile(rec.profileId)?.name ?? rec.profileId;
      const base = {
        id: rec.challengeId,
        profileId: rec.profileId,
        profileName,
        clientId: rec.clientId,
        clientName,
        origin: rec.origin,
        domain,
        deliverySurface: rec.deliverySurface,
        status: "pending" as const,
        createdAt: new Date(rec.createdAt).toISOString(),
        expiresAt: new Date(rec.expiresAt).toISOString(),
      };
      const mappedChoices = (rec.accounts ?? []).map((acct) => ({
        id: acct.account_handle,
        label: acct.label,
        ...(acct.username ? { username: acct.username } : {}),
        origin: acct.origin,
        vaultId: acct.vault,
        vaultName: acct.vault,
      }));

      switch (rec.portalKind) {
        case "otp":
          return {
            ...base,
            kind: "otp",
            ...rec.guidance,
            ...(rec.hint ? { hint: rec.hint } : {}),
            digits: 6,
            ...(host.challengeE2eePublicJwk ? { e2eePublicKey: host.challengeE2eePublicJwk } : {}),
          };
        case "account_select": {
          const allowRemember = Boolean(
            rec.accounts?.some((a) => a.scope !== "vault_folder" && a.requires_confirmation !== true),
          );
          return {
            ...base,
            kind: "account_select",
            accounts: mappedChoices,
            multiSelect: mappedChoices.length >= 2,
            ...(allowRemember ? { rememberOrigin: rec.requestedOrigin ?? rec.origin } : {}),
          };
        }
        case "secret_select":
          return { ...base, kind: "secret_select", secrets: mappedChoices };
        case "secret_insert":
          return {
            ...base,
            kind: "secret_insert",
            secretId: rec.accountHandle ?? rec.challengeId,
            secretLabel: rec.secretLabel ?? rec.accountHandle ?? "Vault secret",
            ...(rec.vaultName ? { vaultName: rec.vaultName } : {}),
          };
        case "qr_link":
          return {
            ...base,
            kind: "qr_link",
            vetted: Boolean(rec.qrVetted),
            url: rec.qrUrl ?? rec.origin,
            host: rec.qrHost ?? domain,
            ...(rec.qrDataUrl ? { qrDataUrl: rec.qrDataUrl } : {}),
          };
        case "qr_opaque":
          return {
            ...base,
            kind: "qr_opaque",
            host: rec.qrHost ?? domain,
            ...(rec.qrDataUrl ? { qrDataUrl: rec.qrDataUrl } : {}),
          };
        case "phone_push":
          return {
            ...base,
            kind: "phone_push",
            promptText: rec.promptText ?? "Approve sign-in on your trusted device",
            ...(rec.challengeNumber ? { challengeNumber: rec.challengeNumber } : {}),
            ...rec.guidance,
          };
        case "auto_launch":
          return {
            ...base,
            kind: "auto_launch",
            nodeName: "Local workstation",
            browserName: "Chrome",
            profileName,
            ...(rec.promptText ? { promptText: rec.promptText } : {}),
            ...(rec.accountHandle ? { operation: rec.accountHandle } : {}),
          };
        case "payment_fill":
          return {
            ...base,
            kind: "payment_fill",
            paymentHandle: rec.accountHandle ?? rec.challengeId,
            provider: rec.paymentProvider ?? rec.vaultName ?? "bitwarden",
            brand: rec.paymentBrand ?? "Card",
            last4: rec.paymentLast4 ?? "",
            expMonth: rec.paymentExpMonth ?? "",
            expYear: rec.paymentExpYear ?? "",
            label: rec.secretLabel ?? "Payment card",
            ...(rec.amountHint ? { amountHint: rec.amountHint } : {}),
            ...(rec.merchantHint ? { merchantHint: rec.merchantHint } : {}),
          };
        case "complete_form":
          return {
            ...base,
            kind: "complete_form",
            deliverySurface: "portal_only" as const,
            ...(rec.completeForm ? { completeForm: rec.completeForm } : {}),
            ...(rec.completeForm?.fields ? { fields: rec.completeForm.fields } : {}),
            ...(rec.completeForm?.title ? { title: rec.completeForm.title } : {}),
            ...(rec.completeForm?.description ? { description: rec.completeForm.description } : {}),
            ...(rec.completeForm?.saveToVaultEligible !== undefined
              ? { saveToVaultEligible: rec.completeForm.saveToVaultEligible }
              : {}),
            ...(rec.completeForm?.e2eePublicKey ? { e2eePublicKey: rec.completeForm.e2eePublicKey } : {}),
          };
      }
    });
  }

export interface ExtendedChallengeResponsePayload {
  action?: string;
  code?: string;
  encryptedCode?: string;
  sealedFormValues?: string;
  formValues?: Record<string, string>;
  saveToVault?: boolean;
  viaRelay?: boolean;
  expectedClientId?: string;
  accountHandle?: string;
  accountHandles?: string[];
  secretHandle?: string;
  rememberAccount?: boolean;
  resolvedBySurface?: ChallengeResolvedSurface;
}

export interface ExtendedChallengeResponseResult {
  ok: boolean;
  status: string;
  challengeId: string;
  alreadyResolved?: boolean;
  resolvedBySurface?: ChallengeResolvedSurface;
  filledFieldIds?: string[];
  saveToVaultAvailable?: boolean;
  errorCode?: string;
  fallbackTier?: 3;
}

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

  if (input.kind === "otp" && !host.challengeE2eePublicJwk) {
    host.challengeE2eePublicJwk = await host.challengeE2ee.getPublicKeyJwk().catch(() => null);
  }

  const deliverySurface = resolveChallengeDeliverySurface(input.kind, input.surface);
  const ttlMs = (input.expiresInSeconds ?? 300) * 1000;
  let qrHost: string | null = null;
  if (input.qrUrl) {
    try { qrHost = new URL(input.qrUrl).host; } catch { qrHost = null; }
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
    const navDecision = host.policy.evaluateNavigation(clientId, safeId, origin);
    if (!navDecision.allowed) {
      throw new HansonError("ORIGIN_NOT_ALLOWED", `Origin not authorized for form input (${navDecision.reasonCode}).`, {
        origin,
        reasonCode: navDecision.reasonCode,
      });
    }
    const secretDecision = host.policy.evaluateAgentSecretsSignIn?.(clientId, safeId, origin);
    if (secretDecision?.mode === "block") {
      throw new HansonError("FORBIDDEN", `Complete Form requests are blocked by policy (${secretDecision.reasonCode}).`, {
        origin,
        reasonCode: secretDecision.reasonCode,
      });
    }
    const portalUrl = host.buildTakeoverUrl(safeId, input.dashboardBaseUrl);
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
      const formRes = await host.formHandoffs.fulfillChallenge({
        authChallenges: host.authChallenges,
        challengeId,
        sealedFormValues: payload.sealedFormValues,
        formValues: payload.formValues,
        saveToVault: payload.saveToVault,
        resolvedBySurface: surface,
        expectedClientId: payload.expectedClientId,
      });
      return {
        ok: formRes.ok,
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

