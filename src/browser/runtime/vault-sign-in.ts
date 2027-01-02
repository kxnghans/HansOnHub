import type { Page } from "playwright-core";
import {
  assertSafeProfileId,
  parseCanonicalOrigin,
  type AgentAuthBlockerPayload,
} from "../../contracts";
import {
  computeBindingFingerprint,
  listResolvedVaultBindingsAsync,
  resolveVaultBindingByHandle,
  resolveVaultBindingByHandleAsync,
} from "../credential-provider";
import {
  detectAuthWallHeuristics,
  getPageId,
  executeHeuristicSignIn,
  isTrustedAuthFrameOrigin,
} from "../local-login";
import {
  findRememberedVaultAccount,
  rememberVaultAccount,
  selectRememberedVaultAccount,
} from "../remembered-vault-account";
import type { OwnedClientTab } from "../tab-manager";
import { retrySignInInHeadedMode } from "./vault-sign-in/headed-retry";
import { executeMultiAccountFanOut } from "./vault-sign-in/multi-account";
import {
  canSurfaceOriginForSignIn,
  collectObservedIdpOrigins,
  evaluateSignInDestinationPolicy,
  resolveExactOriginPage,
  sanitizeUsernameHint,
  selectOwnedTabForOrigin,
  stricterSecretMode,
  tabMatchesOrigin,
} from "./vault-sign-in/origin-tabs";
import type { RuntimeVaultSignInHost } from "./vault-sign-in/types";

export { resolveExactOriginPage, selectOwnedTabForOrigin, tabMatchesOrigin };
export type { RuntimeVaultSignInHost };

export async function runtimeSignInWithVault(
  host: RuntimeVaultSignInHost,
  clientId: string,
  profileId: string,
  originInput: string,
  options?: { tabId?: string; accountHandle?: string; username?: string; challengeId?: string; dashboardBaseUrl?: string },
): Promise<AgentAuthBlockerPayload> {
  const safeId = assertSafeProfileId(profileId);
  const origin = parseCanonicalOrigin(originInput);
  // Pin the opener before queuing an implicit OAuth request. A slow popup should
  // only serialize work on its own tab, even if the client changes selection.
  const requestedTabId = options?.tabId?.trim();
  const current = !requestedTabId && host.tabs.getExistingTab(safeId, clientId);
  const explicitTabId = requestedTabId || (current && current.interceptor?.getAllowedPopups?.().some(
    popup => !popup.isClosed() && host.policy.normalizeOrigin(popup.url()) === origin,
  ) ? current.tabId : undefined);
  const sanitizedUsername = sanitizeUsernameHint(options?.username);
  const takeoverUrl = host.buildTakeoverUrl(safeId, options?.dashboardBaseUrl);

  return host.enqueueClientOp(safeId, clientId, async () => {
    const navDecision = host.policy.evaluateNavigation(clientId, safeId, origin);
    if (!navDecision.allowed) {
      return {
        status: "blocked",
        challenge_id: null,
        origin,
        summary: `Destination origin is not authorized for sign-in (${navDecision.reasonCode}).`,
        next_action: "Grant access to this origin first or sign in via Take Over.",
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
        summary: `Agent sign-in is blocked by policy (${decision.reasonCode}).`,
        next_action: "Complete sign-in manually via Take Over.",
        takeover_url: takeoverUrl,
      };
    }

    // If caller passed an explicit tabId, validate ownership fail-closed up front.
    const explicitlySelectedTab = explicitTabId
      ? await host.requireExistingClientTab(clientId, safeId, explicitTabId)
      : undefined;

    // Early exits still refer to the caller's target tab (explicit tabId, active tab, or unique
    // caller-owned tab matching `origin`). Never create a new tab or attach a handoff for an unrelated origin.
    const earlyTab =
      explicitlySelectedTab ??
      selectOwnedTabForOrigin(host.tabs, safeId, clientId, [origin]);
    const earlyPage = earlyTab ? resolveExactOriginPage(earlyTab, origin) : undefined;
    const currentUrl = earlyPage?.url();
    const requestedPopup = earlyPage && earlyPage !== earlyTab?.page &&
      host.policy.normalizeOrigin(earlyPage.url()) === origin ? earlyPage : undefined;
    const activeAtRequest = earlyTab && earlyPage && currentUrl && host.policy.normalizeOrigin(currentUrl) === origin
      ? { tab: earlyTab, page: earlyPage } : undefined;
    const attachCurrent = (destination = origin) => {
      if (!earlyTab) return {};
      const candidatePage = destination !== origin
        ? resolveExactOriginPage(earlyTab, destination)
        : activeAtRequest?.page;
      if (!candidatePage || candidatePage.isClosed()) return {};
      if (destination === origin && (!activeAtRequest || candidatePage.url() !== currentUrl)) return {};
      const candidateOrigin = host.policy.normalizeOrigin(candidatePage.url());
      if (
        destination !== origin &&
        candidateOrigin !== destination &&
        candidateOrigin !== origin &&
        !(candidateOrigin && isTrustedAuthFrameOrigin(candidateOrigin, destination))
      ) {
        return {};
      }
      const handoff = host.rememberTakeoverTarget(earlyTab, candidatePage);
      return handoff ? { takeoverHandoffId: handoff } : {};
    };
    const requireSignInTab = async (destOrigins: readonly string[]): Promise<OwnedClientTab> => {
      if (explicitlySelectedTab) return explicitlySelectedTab;
      const autoSelected = selectOwnedTabForOrigin(host.tabs, safeId, clientId, destOrigins);
      if (autoSelected) {
        return host.requireExistingClientTab(clientId, safeId, autoSelected.tabId);
      }
      return host.requireExistingClientTab(clientId, safeId);
    };
    const observeChoices = async () => {
      if (!activeAtRequest || activeAtRequest.page.url() !== currentUrl) return {};
      const wall = await detectAuthWallHeuristics(activeAtRequest.page, origin).catch(() => null);
      if (!wall || activeAtRequest.page.url() !== currentUrl) return {};
      return wall.availableAuthOptions?.length ? { available_auth_options: wall.availableAuthOptions } : {};
    };
    const vaultControls = host.store?.controls?.read().controls.vaults;
    const suppliedChallengeId = options?.challengeId?.trim();
    const challengeRecord = suppliedChallengeId ? host.authChallenges.get(suppliedChallengeId) : null;
    if (suppliedChallengeId && !challengeRecord) {
      return {
        status: "blocked",
        challenge_id: null,
        origin,
        summary: "Sign-in challenge could not be used (CHALLENGE_NOT_FOUND).",
        next_action: "Request a fresh sign-in approval or complete sign-in via Take Over.",
        takeover_url: takeoverUrl,
      };
    }
    const approvedHandles = challengeRecord?.selectedHandles?.length
      ? challengeRecord.selectedHandles
      : challengeRecord?.selectedHandle?.trim()
        ? [challengeRecord.selectedHandle.trim()]
        : challengeRecord?.accountHandle?.trim()
          ? [challengeRecord.accountHandle.trim()]
          : [];
    const approvedHandle = approvedHandles[0];
    const agentHandle = options?.accountHandle?.trim() || undefined;
    const hasExplicitHandle = Boolean(approvedHandle || agentHandle || approvedHandles.length >= 2);

    const observedIdpOrigins = collectObservedIdpOrigins(earlyTab, origin);
    const lookupOptions = {
      includeSameSite: true,
      includeUnbound: true,
      ...(observedIdpOrigins.length > 0 ? { observedIdpOrigins } : {}),
    };
    const handleLookupOptions = {
      includeSameSite: true,
      ...(observedIdpOrigins.length > 0 ? { observedIdpOrigins } : {}),
    };

    const bindings = await listResolvedVaultBindingsAsync(
      host.homeDir,
      safeId,
      origin,
      "login",
      vaultControls,
      false,
      lookupOptions,
    );
    if (bindings.length === 0 && !hasExplicitHandle) {
      if (activeAtRequest && activeAtRequest.page.url() === currentUrl) {
        const surfaced = await host.surfacePageAuthChallenge(clientId, safeId, activeAtRequest.page, origin);
        if (surfaced) {
          return {
            status: surfaced.status,
            challenge_id: surfaced.id,
            origin,
            ...attachCurrent(),
            summary:
              surfaced.status === "qr_required"
                ? "QR sign-in challenge surfaced to the operator's Portal."
                : surfaced.status === "push_approval_required"
                  ? "Push approval is required on the operator's trusted device."
                  : "One-time verification code required to complete sign-in.",
            next_action: "Ask the operator to review the active challenge in the Portal.",
            takeover_url: takeoverUrl,
          };
        }
      }
      return {
        status: "blocked",
        challenge_id: null,
        origin,
        ...await observeChoices(),
        ...attachCurrent(),
        summary: `No origin-bound vault login account configured for ${origin}.`,
        next_action: "Call list_vault_accounts to choose a vault_folder key, bind a local vault account, or sign in via Take Over.",
        takeover_url: takeoverUrl,
      };
    }

    // Reject conflicting handle selection whenever a challenge was approved (single OR multi-account).
    if (suppliedChallengeId) {
      if (approvedHandles.length >= 2 && agentHandle) {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "Cannot override a multi-account approval with a single account_handle.",
          next_action: "Retry with only the approved challenge_id or request fresh consent.",
          takeover_url: takeoverUrl,
        };
      }
      if (approvedHandle && agentHandle && agentHandle !== approvedHandle) {
        return {
          status: "blocked",
          challenge_id: null,
          origin,
          summary: "Requested account_handle does not match the operator-approved account.",
          next_action: "Retry with the approved account or request fresh consent.",
          takeover_url: takeoverUrl,
        };
      }
    }

    // Daemon-side multi-account fan-out when operator explicitly approved >= 2 accounts on a multi_account challenge.
    if (suppliedChallengeId && approvedHandles.length >= 2) {
      return executeMultiAccountFanOut({
        host,
        clientId,
        safeId,
        origin,
        suppliedChallengeId,
        challengeRecord: challengeRecord!,
        approvedHandles,
        vaultControls,
        handleLookupOptions,
        baseDecision: decision,
        takeoverUrl,
        requireSignInTab,
      });
    }

    const requestedHandle = approvedHandle ?? agentHandle;
    const sourceIsAllowed = (source?: string) => {
      if (!source || source === origin) return true;
      const check = evaluateSignInDestinationPolicy(host, clientId, safeId, origin, decision, source);
      return check.allowed && check.mode === "allow";
    };
    const bindingScope = { clientId, profileId: safeId, origin };
    const boundBindings = bindings.filter((item) => item.descriptor.scope !== "vault_folder");
    const remembered = requestedHandle || suppliedChallengeId || decision.mode !== "allow"
      ? undefined
      : selectRememberedVaultAccount(
        // Verified same-site bindings qualify when their source origin also passes policy under Allow.
        boundBindings.filter((item) => item.origin === origin && !item.requiresConfirmation && sourceIsAllowed(item.sourceOrigin)),
        findRememberedVaultAccount(host.homeDir, bindingScope),
      );
    const approvedUsername =
      suppliedChallengeId && challengeRecord?.accounts?.length === 1
        ? challengeRecord.accounts[0]?.username?.trim() || undefined
        : undefined;
    if (suppliedChallengeId && sanitizedUsername && approvedUsername && sanitizedUsername !== approvedUsername) {
      return {
        status: "blocked",
        challenge_id: null,
        origin,
        summary: "Requested username does not match the operator-approved sign-in challenge.",
        next_action: "Retry with the approved challenge_id or request fresh consent.",
        takeover_url: takeoverUrl,
      };
    }
    const effectiveUsername = sanitizedUsername ?? approvedUsername;

    // Never silently auto-select an unbound vault_folder item without explicit user selection.
    const rawMatchedBinding = requestedHandle
      ? await resolveVaultBindingByHandleAsync(
          host.homeDir,
          safeId,
          origin,
          requestedHandle,
          "login",
          vaultControls,
          handleLookupOptions,
        )
      : remembered ?? (boundBindings.length === 1 ? boundBindings[0]! : null);
    // For explicitly chosen unbound vault-folder keys (e.g. arbitrary Infisical variable names),
    // allow pairing an optional non-secret username hint and bind it into the challenge fingerprint
    // so the operator approves exact key + username + destination in 1 tap (and cannot be swapped).
    const matchedBinding =
      rawMatchedBinding &&
      rawMatchedBinding.descriptor.scope === "vault_folder" &&
      rawMatchedBinding.username === null &&
      effectiveUsername
        ? {
            ...rawMatchedBinding,
            username: effectiveUsername,
            requiresConfirmation: true,
            descriptor: {
              ...rawMatchedBinding.descriptor,
              username: effectiveUsername,
              requires_confirmation: true as const,
            },
            fingerprint: computeBindingFingerprint([
              rawMatchedBinding.fingerprint ?? "",
              "vault_folder_username",
              effectiveUsername,
            ]),
          }
        : rawMatchedBinding;

    if (!matchedBinding) {
      if (bindings.length >= 1 && !requestedHandle) {
        const selectionPool = bindings;
        const uniqueDestinations = [...new Set(selectionPool.map((b) => b.origin))];
        const displayOrigin = uniqueDestinations.length === 1 ? uniqueDestinations[0]! : origin;
        const multiChallenge = host.authChallenges.create({
          ...(requestedPopup && displayOrigin === origin ? { pageId: getPageId(requestedPopup) } : {}),
          clientId,
          profileId: safeId,
          origin: displayOrigin,
          requestedOrigin: origin,
          kind: "sign_in",
          portalKind: "account_select",
          accounts: selectionPool.map((b) => b.descriptor),
          bindingFingerprints: Object.fromEntries(
            selectionPool.map((b) => [b.descriptor.account_handle, b.fingerprint ?? ""]),
          ),
        });
        host.onPendingRequestCreated?.();
        return {
          status: "multi_account",
          challenge_id: multiChallenge.challengeId,
          origin: displayOrigin,
          summary:
            boundBindings.length === 0
              ? `Found ${selectionPool.length} unbound vault login item(s) for ${displayOrigin}. Select one account_handle to continue.`
              : `Multiple vault accounts (${selectionPool.length}) match ${displayOrigin}. Select one account_handle.`,
          next_action: "Ask the user which account to use and call sign_in with account_handle.",
          takeover_url: takeoverUrl,
          accounts: selectionPool.map((b) => b.descriptor),
          ...attachCurrent(displayOrigin),
        };
      }
      return {
        status: "blocked",
        challenge_id: null,
        origin,
        ...await observeChoices(),
        ...attachCurrent(),
        summary: `Account handle "${requestedHandle ?? ""}" is not bound to ${origin}.`,
        next_action: "Call list_vault_accounts to inspect valid origin-bound handles.",
        takeover_url: takeoverUrl,
      };
    }

    // Enforce BOTH navigation and secret policies on the actual destination origin AND any
    // same-site credential source origin (stricter mode always wins across app, source, and IdP).
    const rawDestCheck = evaluateSignInDestinationPolicy(host, clientId, safeId, origin, decision, matchedBinding.origin);
    const rawSourceCheck =
      matchedBinding.sourceOrigin && matchedBinding.sourceOrigin !== matchedBinding.origin
        ? evaluateSignInDestinationPolicy(host, clientId, safeId, origin, decision, matchedBinding.sourceOrigin)
        : null;
    const destCheck = !rawDestCheck.allowed
      ? rawDestCheck
      : rawSourceCheck && !rawSourceCheck.allowed
        ? rawSourceCheck
        : {
            allowed: true as const,
            mode: rawSourceCheck ? stricterSecretMode(rawDestCheck.mode, rawSourceCheck.mode) : rawDestCheck.mode,
            reasonCode: rawSourceCheck && rawSourceCheck.mode === "ask" ? rawSourceCheck.reasonCode : rawDestCheck.reasonCode,
          };
    if (!destCheck.allowed) {
      return {
        status: "blocked",
        challenge_id: null,
        origin: matchedBinding.origin,
        summary: `Sign-in origin ${matchedBinding.origin} is blocked by policy (${destCheck.reasonCode}).`,
        next_action: "Grant access to the sign-in origin or sign in via Take Over.",
        takeover_url: takeoverUrl,
      };
    }

    // Hub Controls are authoritative: `ask` requires 1-tap Portal confirmation, `allow` executes
    // directly (still enforcing exact HTTPS origin, trusted auth frames, redaction, and zero secret exposure).
    const mustAsk = destCheck.mode === "ask";
    let tab: OwnedClientTab | null = null;
    let pinnedPage: Page;
    if (suppliedChallengeId) {
      // Always validate and wait for any active operator input BEFORE consuming the one-shot
      // challenge so a HUMAN_ACTIVE timeout never burns valid operator consent.
      const expectedReqOrigin = challengeRecord!.requestedOrigin ?? challengeRecord!.origin;
      const challengeOriginAllowed =
        expectedReqOrigin === origin &&
        (challengeRecord!.origin === matchedBinding.origin || challengeRecord!.origin === origin);
      if (!challengeOriginAllowed) {
        return {
          status: "blocked",
          challenge_id: null,
          origin: matchedBinding.origin,
          summary: "Sign-in challenge origin does not match destination origin.",
          next_action: "Request a fresh sign-in approval or complete sign-in via Take Over.",
          takeover_url: takeoverUrl,
        };
      }
      tab = await requireSignInTab([matchedBinding.origin, origin]);
      pinnedPage = resolveExactOriginPage(tab, matchedBinding.origin, challengeRecord?.pageId);
      if (challengeRecord?.pageId && getPageId(pinnedPage) !== challengeRecord.pageId) {
        host.authChallenges.cancel(suppliedChallengeId);
        return {
          status: "blocked",
          challenge_id: null,
          origin: matchedBinding.origin,
          summary: "The approved sign-in popup closed or changed origin.",
          next_action: "Inspect the active sign-in tab before requesting fresh approval.",
          takeover_url: takeoverUrl,
        };
      }
      await host.yieldForHumanActivity?.(tab, pinnedPage);
      const consumed = host.authChallenges.consume(suppliedChallengeId, {
        clientId,
        profileId: safeId,
        origin: challengeRecord!.origin,
        kind: "sign_in",
        expectedHandle: matchedBinding.descriptor.account_handle,
        expectedFingerprint: matchedBinding.fingerprint ?? null,
      });
      if (!consumed.ok) {
        return {
          status: "blocked",
          challenge_id: null,
          origin: matchedBinding.origin,
          summary: `Sign-in challenge could not be used (${consumed.reason}).`,
          next_action: "Request a fresh sign-in approval or complete sign-in via Take Over.",
          takeover_url: takeoverUrl,
        };
      }
    } else if (mustAsk) {
      // Present the actual IdP destination origin in consent so operators approve the exact fill target.
      const consentPage = requestedPopup && matchedBinding.origin === origin
        ? requestedPopup : earlyTab && resolveExactOriginPage(earlyTab, matchedBinding.origin);
      const consent = host.authChallenges.create({
        ...(consentPage && consentPage !== earlyTab?.page ? { pageId: getPageId(consentPage) } : {}),
        clientId,
        profileId: safeId,
        origin: matchedBinding.origin,
        requestedOrigin: origin,
        kind: "sign_in",
        portalKind: "account_select",
        accountHandle: matchedBinding.descriptor.account_handle,
        bindingFingerprint: matchedBinding.fingerprint ?? null,
        accounts: [matchedBinding.descriptor],
        vaultName: matchedBinding.descriptor.vault,
      });
      host.onPendingRequestCreated?.();
      return {
        status: "consent_required",
        challenge_id: consent.challengeId,
        origin: matchedBinding.origin,
        summary: `User approval required before signing in as ${matchedBinding.descriptor.label} on ${matchedBinding.origin}.`,
        next_action: "Wait for one-shot user approval on this challenge_id, or use Take Over.",
        takeover_url: takeoverUrl,
        accounts: [matchedBinding.descriptor],
        ...attachCurrent(matchedBinding.origin),
      };
    }

    const fingerprint = matchedBinding.fingerprint;
    const saveVerifiedPreference = challengeRecord?.rememberAccount === true && fingerprint &&
      matchedBinding.origin === origin &&
      sourceIsAllowed(matchedBinding.sourceOrigin) &&
      matchedBinding.requiresConfirmation !== true &&
      matchedBinding.descriptor.scope !== "vault_folder"
      ? () => {
        const store = host.store;
        if (
          !store || store.getClient(clientId)?.revokedAt !== null ||
          store.getPaused() === true ||
          store.controls?.read().controls.clients?.[clientId]?.disabled === true ||
          !host.policy.evaluateNavigation(clientId, safeId, origin).allowed
        ) return;
        const liveTargetDecision = host.policy.evaluateAgentSecretsSignIn?.(clientId, safeId, origin);
        if (liveTargetDecision?.mode === "block") return;
        const liveControls = store.controls?.read().controls.vaults;
        const liveBinding = resolveVaultBindingByHandle(host.homeDir, safeId, origin,
          matchedBinding.descriptor.account_handle, "login", liveControls, handleLookupOptions);
        if (
          !liveBinding || liveBinding.fingerprint !== fingerprint || liveBinding.origin !== origin ||
          liveBinding.sourceOrigin !== matchedBinding.sourceOrigin
        ) return;
        if (liveBinding.sourceOrigin && liveBinding.sourceOrigin !== origin) {
          if (!liveTargetDecision) return;
          const liveCheck = evaluateSignInDestinationPolicy(
            host, clientId, safeId, origin, liveTargetDecision, liveBinding.sourceOrigin,
          );
          if (!liveCheck.allowed || liveCheck.mode !== "allow") return;
        }
        rememberVaultAccount(host.homeDir, {
          ...bindingScope, handle: matchedBinding.descriptor.account_handle, fingerprint,
        });
      }
      : undefined;

    const canSurfaceMfaOrigin = (candidateOrigin: string): boolean =>
      canSurfaceOriginForSignIn(host, clientId, safeId, candidateOrigin);

    if (!tab) {
      tab = await requireSignInTab([matchedBinding.origin, origin]);
      pinnedPage = requestedPopup && matchedBinding.origin === origin
        ? requestedPopup : resolveExactOriginPage(tab, matchedBinding.origin);
      await host.yieldForHumanActivity?.(tab, pinnedPage);
    }
    const activeTab = tab;
    let targetPage = pinnedPage!;
    if (targetPage.isClosed() || (targetPage !== activeTab.page && !activeTab.interceptor.getAllowedPopups().includes(targetPage))) {
      return {
        status: "blocked",
        challenge_id: null,
        origin: matchedBinding.origin,
        summary: "The selected sign-in popup is no longer available.",
        next_action: "Inspect the active sign-in tab before retrying.",
        takeover_url: takeoverUrl,
      };
    }
    const initialSignInUrl = targetPage.url();
    const opener = activeTab.page !== targetPage ? host.policy.normalizeOrigin(activeTab.page.url()) : null;
    const runHeuristic = () =>
      executeHeuristicSignIn({
        page: targetPage,
        binding: matchedBinding,
        expectedOrigin: matchedBinding.origin,
        requestedOrigin: origin,
        returnOrigin: opener && canSurfaceMfaOrigin(opener) ? opener : origin,
        takeoverUrl,
        clientId,
        profileId: safeId,
        challenges: host.authChallenges,
        circuitBreaker: host.signInBreaker,
        onVerifiedCredentialSubmit: saveVerifiedPreference,
        canSurfaceOrigin: canSurfaceMfaOrigin,
      });
    let result = await (activeTab.humanActivity ? activeTab.humanActivity.runAsAgent(runHeuristic) : runHeuristic());

    const ownedCount = typeof host.tabs.ownedTabs === "function" ? host.tabs.ownedTabs(safeId, clientId).length : 1;
    if (result.headless_rejected && ownedCount <= 1) {
      const headedOutcome = await retrySignInInHeadedMode({
        host,
        clientId,
        safeId,
        origin,
        explicitTabId,
        initialSignInUrl,
        matchedBinding,
        takeoverUrl,
        canSurfaceMfaOrigin,
      });
      if (headedOutcome) {
        tab = headedOutcome.tab;
        targetPage = headedOutcome.targetPage;
        result = headedOutcome.result;
      }
    }

    const finalTab = tab;
    const finalPage = targetPage.isClosed() ? finalTab.page : targetPage;
    if (result.status === "signed_in") {
      host.keepAlive.markSignedIn(safeId, matchedBinding.origin);
      host.clearPassiveAndResetBreakers(safeId, matchedBinding.origin, finalPage);
      if (origin !== matchedBinding.origin) {
        host.keepAlive.markSignedIn(safeId, origin);
        host.clearPassiveAndResetBreakers(safeId, origin, finalPage);
      }
    } else if (result.challenge_id) {
      host.watchPageChallenges(finalPage);
    }
    const currentPostSignInOrigin = host.policy.normalizeOrigin(finalPage.url());
    if (
      result.status !== "signed_in" && result.status !== "verification_required" &&
      currentPostSignInOrigin &&
      (currentPostSignInOrigin === matchedBinding.origin ||
        (currentPostSignInOrigin.startsWith("https://") &&
          host.policy.evaluateNavigation(clientId, safeId, currentPostSignInOrigin).allowed))
    ) {
      const id = host.rememberTakeoverTarget(finalTab, finalPage);
      if (id) return { ...result, tabId: finalTab.tabId, takeoverHandoffId: id };
    }
    return { ...result, tabId: finalTab.tabId };
  }, { tabId: explicitTabId });
}
