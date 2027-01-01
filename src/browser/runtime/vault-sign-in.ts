import type { Page } from "playwright-core";
import {
  assertSafeProfileId,
  parseCanonicalOrigin,
  type AgentAuthBlockerPayload,
  type IPolicyEvaluator,
  type IStateStore,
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
  type SignInChallengeRegistry,
  type SignInCircuitBreaker,
} from "../local-login";
import { navigatePage } from "../page-ops";
import {
  findRememberedVaultAccount,
  rememberVaultAccount,
  selectRememberedVaultAccount,
} from "../remembered-vault-account";
import type { SessionKeepAlive } from "../session-keepalive";
import type { ClientTabManager, OwnedClientTab } from "../tab-manager";

export interface RuntimeVaultSignInHost {
  homeDir: string;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  authChallenges: SignInChallengeRegistry;
  signInBreaker: SignInCircuitBreaker;
  keepAlive: SessionKeepAlive;
  tabs: ClientTabManager;
  buildTakeoverUrl(profileId: string, dashboardBaseUrl?: string): string;
  clearPassiveAndResetBreakers(profileId: string, origin: string, page: Page): void;
  enqueueClientOp<T>(profileId: string, clientId: string, operation: () => Promise<T>, options?: { profileManagement?: boolean; tabId?: string }): Promise<T>;
  rememberTakeoverTarget(tab: OwnedClientTab, page?: Page): string | undefined;
  requireExistingClientTab(clientId: string, profileId: string, tabId?: string): Promise<OwnedClientTab>;
  surfacePageAuthChallenge(clientId: string, profileId: string, page: Page, origin: string): Promise<{
    id: string;
    kind: "otp" | "phone_push" | "qr_link" | "qr_opaque";
    status: "otp_required" | "push_approval_required" | "qr_required";
    createdAt?: string;
  } | null>;
  tryAutoHeadedFallback(clientId: string, profileId: string, context: { origin: string; blocked: boolean; tabId?: string }): Promise<OwnedClientTab | null>;
  watchPageChallenges(page: Page): void;
  yieldForHumanActivity?(tab: OwnedClientTab, targetPage?: Page): Promise<void>;
  onPendingRequestCreated?(): void;
}

/**
 * Resolve the exact live page for `expectedOrigin` within a caller-owned tab.
 * Prefers `tab.page` when its canonical HTTPS origin already matches; otherwise checks
 * caller-owned, policy-allowed popups (`tab.interceptor.getAllowedPopups()`) newest-first
 * so federated OAuth popups (e.g. Google Sign-In opened from Stripe) work seamlessly
 * without ever widening beyond exact-origin equality or caller tab ownership.
 */
export function resolveExactOriginPage(tab: OwnedClientTab, expectedOrigin: string, preferredPageId?: string): Page {
  const safeOrigin = (rawUrl: string): string | null => {
    try {
      return parseCanonicalOrigin(rawUrl);
    } catch {
      return null;
    }
  };
  if (preferredPageId) {
    const pinned = [tab.page, ...(tab.interceptor?.getAllowedPopups?.() ?? [])].find(page =>
      !page.isClosed() && getPageId(page) === preferredPageId && safeOrigin(page.url()) === expectedOrigin);
    if (pinned) return pinned;
  }
  if (!tab.page.isClosed() && safeOrigin(tab.page.url()) === expectedOrigin) {
    return tab.page;
  }
  const popups = tab.interceptor?.getAllowedPopups?.() ?? [];
  for (let i = popups.length - 1; i >= 0; i -= 1) {
    const popup = popups[i];
    if (popup && !popup.isClosed() && safeOrigin(popup.url()) === expectedOrigin) {
      return popup;
    }
  }
  // Allowlisted first-party embedded auth iframe (e.g. idmsa.apple.com inside appstoreconnect.apple.com).
  if (!tab.page.isClosed()) {
    const parentOrigin = safeOrigin(tab.page.url());
    if (parentOrigin && isTrustedAuthFrameOrigin(parentOrigin, expectedOrigin)) {
      return tab.page;
    }
  }
  return tab.page;
}

/**
 * Determine whether `tab` already hosts `targetOrigin` (exact top-level page, owned allowed popup,
 * or verified first-party parent embedding `targetOrigin`).
 */
export function tabMatchesOrigin(tab: OwnedClientTab, targetOrigin: string): boolean {
  const page = resolveExactOriginPage(tab, targetOrigin);
  if (page.isClosed()) return false;
  try {
    const pageOrigin = parseCanonicalOrigin(page.url());
    return pageOrigin === targetOrigin || isTrustedAuthFrameOrigin(pageOrigin, targetOrigin);
  } catch {
    return false;
  }
}

/**
 * Resolve the target owned tab when `explicitTabId` is omitted: prefer the client's active tab
 * when it matches `candidateOrigins`; otherwise, if exactly one other caller-owned tab matches,
 * target that tab cleanly so parallel multi-tab workflows never hit the wrong focused tab.
 */
export function selectOwnedTabForOrigin(
  tabs: ClientTabManager,
  profileId: string,
  clientId: string,
  candidateOrigins: readonly string[],
): OwnedClientTab | null {
  const active = tabs.getExistingTab(profileId, clientId);
  if (active && candidateOrigins.some((orig) => tabMatchesOrigin(active, orig))) {
    return active;
  }
  const owned = typeof tabs.ownedTabs === "function" ? tabs.ownedTabs(profileId, clientId) : [];
  const matches = owned.filter((tab) => candidateOrigins.some((orig) => tabMatchesOrigin(tab, orig)));
  if (matches.length === 1) {
    return matches[0]!;
  }
  return active;
}

export async function runtimeSignInWithVault(
  host: RuntimeVaultSignInHost,
  
    clientId: string,
    profileId: string,
    originInput: string,
    options?: { tabId?: string; accountHandle?: string; username?: string; challengeId?: string; dashboardBaseUrl?: string }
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
    const rawUsername = typeof options?.username === "string" ? options.username.trim() : "";
    const hasControlChar = Array.from(rawUsername).some((ch) => {
      const code = ch.charCodeAt(0);
      return code <= 0x1f || code === 0x7f;
    });
    const sanitizedUsername =
      rawUsername.length > 0 && rawUsername.length <= 160 && !hasControlChar
        ? rawUsername
        : undefined;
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

      // Collect live redirect/popup HTTPS origins from the caller-owned tab context for generalized SSO/IdP matching.
      const observedIdpOrigins: string[] = [];
      const seenObserved = new Set<string>();
      const recordObservedOrigin = (rawUrl: string) => {
        try {
          const norm = parseCanonicalOrigin(rawUrl);
          if (norm.startsWith("https://") && norm !== origin && !seenObserved.has(norm)) {
            seenObserved.add(norm);
            observedIdpOrigins.push(norm);
          }
        } catch {
          // Ignore non-canonical / about:blank URLs.
        }
      };
      if (earlyTab) {
        if (!earlyTab.page.isClosed()) recordObservedOrigin(earlyTab.page.url());
        for (const popup of earlyTab.interceptor?.getAllowedPopups?.() ?? []) {
          if (popup && !popup.isClosed()) recordObservedOrigin(popup.url());
        }
      }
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
          next_action: "Call list_vault_accounts to pick a vault_folder key (1-tap Portal confirmation), bind a local vault account, or sign in via Take Over.",
          takeover_url: takeoverUrl,
        };
      }

      // Helper: combine secret policies across app + IdP destinations, always taking the stricter mode.
      const stricterMode = (
        a: "block" | "ask" | "allow",
        b: "block" | "ask" | "allow",
      ): "block" | "ask" | "allow" =>
        a === "block" || b === "block" ? "block" : a === "ask" || b === "ask" ? "ask" : "allow";
      const evaluateDestinationPolicy = (destOrigin: string) => {
        if (destOrigin !== origin) {
          const idpNav = host.policy.evaluateNavigation(clientId, safeId, destOrigin);
          if (!idpNav.allowed) {
            return { allowed: false as const, mode: "block" as const, reasonCode: idpNav.reasonCode };
          }
        }
        const destSecret = host.policy.evaluateAgentSecretsSignIn
          ? host.policy.evaluateAgentSecretsSignIn(clientId, safeId, destOrigin)
          : { mode: "ask" as const, allowed: false, requiresApproval: true, reasonCode: "AGENT_SECRETS_CONSENT_REQUIRED", origin: destOrigin };
        const effectiveMode = stricterMode(decision.mode, destSecret.mode);
        if (effectiveMode === "block") {
          return { allowed: false as const, mode: "block" as const, reasonCode: destSecret.mode === "block" ? destSecret.reasonCode : decision.reasonCode };
        }
        return { allowed: true as const, mode: effectiveMode, reasonCode: destSecret.reasonCode };
      };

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
        // Bind fan-out strictly to the original requesting app origin so a Photos approval cannot replay for Gmail.
        const expectedReqOrigin = challengeRecord!.requestedOrigin ?? challengeRecord!.origin;
        if (expectedReqOrigin !== origin) {
          return {
            status: "blocked",
            challenge_id: null,
            origin,
            summary: "Multi-account approval origin does not match this request.",
            next_action: "Request a fresh sign-in approval for this origin.",
            takeover_url: takeoverUrl,
          };
        }
        const resolvedFanOut = (
          await Promise.all(
            approvedHandles.map((handle) =>
              resolveVaultBindingByHandleAsync(
                host.homeDir,
                safeId,
                origin,
                handle,
                "login",
                vaultControls,
                handleLookupOptions,
              ),
            ),
          )
        ).filter((b): b is NonNullable<typeof b> => b !== null);
        if (resolvedFanOut.length !== approvedHandles.length) {
          return {
            status: "blocked",
            challenge_id: null,
            origin,
            summary: "One or more approved account handles could not be resolved.",
            next_action: "Call list_vault_accounts and request fresh consent.",
            takeover_url: takeoverUrl,
          };
        }
        // Validate every approved binding's fingerprint, navigation policy, AND secret policy before execution.
        for (const item of resolvedFanOut) {
          const expectedFp = challengeRecord?.bindingFingerprints?.[item.descriptor.account_handle];
          if (!expectedFp || expectedFp !== (item.fingerprint ?? "")) {
            return {
              status: "blocked",
              challenge_id: null,
              origin,
              summary: "Approved multi-account vault binding changed before execution.",
              next_action: "Request fresh sign-in consent.",
              takeover_url: takeoverUrl,
            };
          }
          const destCheck = evaluateDestinationPolicy(item.origin);
          if (!destCheck.allowed) {
            return {
              status: "blocked",
              challenge_id: null,
              origin: item.origin,
              summary: `Destination origin ${item.origin} is blocked by policy (${destCheck.reasonCode}).`,
              next_action: "Grant access to the sign-in origin or use Take Over.",
              takeover_url: takeoverUrl,
            };
          }
          if (item.sourceOrigin && item.sourceOrigin !== item.origin) {
            const sourceCheck = evaluateDestinationPolicy(item.sourceOrigin);
            if (!sourceCheck.allowed) {
              return {
                status: "blocked",
                challenge_id: null,
                origin: item.origin,
                summary: `Credential source origin ${item.sourceOrigin} is blocked by policy (${sourceCheck.reasonCode}).`,
                next_action: "Grant access to the sign-in origin or use Take Over.",
                takeover_url: takeoverUrl,
              };
            }
          }
        }
        // Wait for any active operator input BEFORE consuming the one-shot multi-account challenge.
        const tab = await requireSignInTab([resolvedFanOut[0]!.origin, origin]);
        const fanOutInitialPage = resolveExactOriginPage(tab, resolvedFanOut[0]!.origin, challengeRecord!.pageId);
        if (challengeRecord!.pageId && getPageId(fanOutInitialPage) !== challengeRecord!.pageId) {
          host.authChallenges.cancel(suppliedChallengeId);
          return { status: "blocked", challenge_id: null, origin,
            summary: "The approved sign-in popup closed or changed origin.",
            next_action: "Inspect the active sign-in tab before requesting fresh approval.", takeover_url: takeoverUrl };
        }
        await host.yieldForHumanActivity?.(tab, fanOutInitialPage);
        const consumedFanOut = host.authChallenges.consume(suppliedChallengeId, {
          clientId,
          profileId: safeId,
          origin: challengeRecord!.origin,
          kind: "sign_in",
          expectedHandle: resolvedFanOut[0]!.descriptor.account_handle,
          expectedFingerprint: resolvedFanOut[0]!.fingerprint ?? null,
        });
        if (!consumedFanOut.ok) {
          return {
            status: "blocked",
            challenge_id: null,
            origin,
            summary: `Multi-account challenge could not be used (${consumedFanOut.reason}).`,
            next_action: "Request a fresh sign-in approval or use Take Over.",
            takeover_url: takeoverUrl,
          };
        }
        // Execute parallel isolated-tab sign-in when approved accounts target distinct origins
        // (or distinct multi-account paths); fall back to safe sequential execution on shared URLs.
        const distinctOrigins = new Set(resolvedFanOut.map((b) => b.origin));
        const runParallel = distinctOrigins.size === resolvedFanOut.length && resolvedFanOut.length > 1;
        const results: Array<{ account_handle: string; status: AgentAuthBlockerPayload["status"]; summary: string }> = [];

        const canSurfaceOrigin = (candidateOrigin: string): boolean =>
          candidateOrigin.startsWith("https://") &&
          host.policy.evaluateNavigation(clientId, safeId, candidateOrigin).allowed &&
          (host.policy.evaluateAgentSecretsSignIn?.(clientId, safeId, candidateOrigin).mode ?? "ask") !== "block";
        const sanitizeFanOutSummary = (single: AgentAuthBlockerPayload): string => {
          if (single.status === "push_approval_required") {
            return "Push approval is required on the operator's trusted device.";
          }
          if (single.status === "qr_required") {
            return "QR sign-in challenge is active on the operator's Portal.";
          }
          return single.summary;
        };

        if (runParallel) {
          const context = tab.page.context();
          const settled = await Promise.allSettled(
            resolvedFanOut.map(async (binding, index) => {
              const targetPage = index === 0 ? fanOutInitialPage : await context.newPage();
              try {
                const runSingle = () =>
                  executeHeuristicSignIn({
                    page: targetPage,
                    binding,
                    expectedOrigin: binding.origin,
                    requestedOrigin: origin,
                    takeoverUrl,
                    clientId,
                    profileId: safeId,
                    challenges: host.authChallenges,
                    circuitBreaker: host.signInBreaker,
                    canSurfaceOrigin,
                  });
                const single = await (index === 0 && tab.humanActivity
                  ? tab.humanActivity.runAsAgent(runSingle)
                  : runSingle());
                if (single.status === "signed_in") {
                  host.keepAlive.markSignedIn(safeId, binding.origin);
                  host.clearPassiveAndResetBreakers(safeId, binding.origin, targetPage);
                } else if (single.challenge_id) {
                  host.watchPageChallenges(targetPage);
                }
                return {
                  account_handle: binding.descriptor.account_handle,
                  status: single.status,
                  summary: sanitizeFanOutSummary(single),
                };
              } finally {
                if (index > 0 && !targetPage.isClosed()) {
                  await targetPage.close().catch(() => {});
                }
              }
            }),
          );
          for (let i = 0; i < settled.length; i += 1) {
            const outcome = settled[i]!;
            const handle = resolvedFanOut[i]!.descriptor.account_handle;
            if (outcome.status === "fulfilled") {
              results.push(outcome.value);
            } else {
              results.push({
                account_handle: handle,
                status: "blocked",
                summary: "Sign-in could not complete in isolated account tab.",
              });
            }
          }
        } else {
          for (const binding of resolvedFanOut) {
            const bindingPage = challengeRecord!.pageId ? fanOutInitialPage : resolveExactOriginPage(tab, binding.origin);
            const single = await executeHeuristicSignIn({
              page: bindingPage,
              binding,
              expectedOrigin: binding.origin,
              requestedOrigin: origin,
              takeoverUrl,
              clientId,
              profileId: safeId,
              challenges: host.authChallenges,
              circuitBreaker: host.signInBreaker,
              canSurfaceOrigin,
            });
            if (single.status === "signed_in") {
              host.keepAlive.markSignedIn(safeId, binding.origin);
              host.clearPassiveAndResetBreakers(safeId, binding.origin, bindingPage);
            } else if (single.challenge_id) {
              host.watchPageChallenges(bindingPage);
            }
            results.push({
              account_handle: binding.descriptor.account_handle,
              status: single.status,
              summary: sanitizeFanOutSummary(single),
            });
          }
        }
        const allOk = results.every((r) => r.status === "signed_in");
        return {
          status: allOk ? "signed_in" : "blocked",
          challenge_id: null,
          origin,
          summary: allOk
            ? `Completed multi-account sign-in fan-out (${results.length} accounts).`
            : `Multi-account sign-in completed partially (${results.filter((r) => r.status === "signed_in").length}/${results.length} signed in).`,
          next_action: allOk
            ? "Continue using read_page or interact on the signed-in session."
            : "Inspect per-account results or complete remaining sign-ins via Take Over.",
          takeover_url: takeoverUrl,
          results,
        };
      }

      const requestedHandle = approvedHandle ?? agentHandle;
      const bindingScope = { clientId, profileId: safeId, origin };
      const boundBindings = bindings.filter((item) => item.descriptor.scope !== "vault_folder");
      const remembered = requestedHandle || suppliedChallengeId || decision.mode !== "allow"
        ? undefined
        : selectRememberedVaultAccount(
          boundBindings.filter((item) => item.origin === origin && !item.requiresConfirmation && !item.sourceOrigin),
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
      const rawDestCheck = evaluateDestinationPolicy(matchedBinding.origin);
      const rawSourceCheck =
        matchedBinding.sourceOrigin && matchedBinding.sourceOrigin !== matchedBinding.origin
          ? evaluateDestinationPolicy(matchedBinding.sourceOrigin)
          : null;
      const destCheck = !rawDestCheck.allowed
        ? rawDestCheck
        : rawSourceCheck && !rawSourceCheck.allowed
          ? rawSourceCheck
          : {
              allowed: true as const,
              mode: rawSourceCheck ? stricterMode(rawDestCheck.mode, rawSourceCheck.mode) : rawDestCheck.mode,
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
          return { status: "blocked", challenge_id: null, origin: matchedBinding.origin,
            summary: "The approved sign-in popup closed or changed origin.",
            next_action: "Inspect the active sign-in tab before requesting fresh approval.", takeover_url: takeoverUrl };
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
        !matchedBinding.sourceOrigin &&
        matchedBinding.requiresConfirmation !== true &&
        matchedBinding.descriptor.scope !== "vault_folder"
        ? () => {
          const store = host.store;
          if (
            !store || store.getClient(clientId)?.revokedAt !== null ||
            store.getPaused() === true ||
            store.controls?.read().controls.clients?.[clientId]?.disabled === true ||
            !host.policy.evaluateNavigation(clientId, safeId, origin).allowed ||
            host.policy.evaluateAgentSecretsSignIn?.(clientId, safeId, origin)?.mode === "block"
          ) return;
          const liveControls = store.controls?.read().controls.vaults;
          const liveBinding = resolveVaultBindingByHandle(host.homeDir, safeId, origin,
            matchedBinding.descriptor.account_handle, "login", liveControls);
          if (!liveBinding || liveBinding.fingerprint !== fingerprint || liveBinding.origin !== origin) return;
          rememberVaultAccount(host.homeDir, {
            ...bindingScope, handle: matchedBinding.descriptor.account_handle, fingerprint,
          });
        }
        : undefined;

      const canSurfaceMfaOrigin = (candidateOrigin: string): boolean =>
        candidateOrigin.startsWith("https://") &&
        host.policy.evaluateNavigation(clientId, safeId, candidateOrigin).allowed &&
        (host.policy.evaluateAgentSecretsSignIn?.(clientId, safeId, candidateOrigin).mode ?? "ask") !== "block";

      if (!tab) {
        tab = await requireSignInTab([matchedBinding.origin, origin]);
        pinnedPage = requestedPopup && matchedBinding.origin === origin
          ? requestedPopup : resolveExactOriginPage(tab, matchedBinding.origin);
        await host.yieldForHumanActivity?.(tab, pinnedPage);
      }
      const activeTab = tab;
      let targetPage = pinnedPage!;
      if (targetPage.isClosed() || (targetPage !== activeTab.page && !activeTab.interceptor.getAllowedPopups().includes(targetPage))) {
        return { status: "blocked", challenge_id: null, origin: matchedBinding.origin,
          summary: "The selected sign-in popup is no longer available.",
          next_action: "Inspect the active sign-in tab before retrying.", takeover_url: takeoverUrl };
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

      // Under `Auto` visibility, automatically step up from headless to a visible window once
      // when an IdP rejects headless sign-in (e.g. Google /v3/signin/rejected or Apple Shield 503)
      // and no other client/operator shares the profile. Allow step-up even with explicit `tabId`
      // as long as this client holds at most one tab on the profile.
      const ownedCount = typeof host.tabs.ownedTabs === "function" ? host.tabs.ownedTabs(safeId, clientId).length : 1;
      if (result.headless_rejected && ownedCount <= 1) {
        const headedTab = await host.tryAutoHeadedFallback(clientId, safeId, {
          origin: matchedBinding.origin,
          blocked: true,
          ...(explicitTabId ? { tabId: explicitTabId } : {}),
        });
        if (headedTab) {
          tab = headedTab;
          const retryUrl = matchedBinding.loginUrl ?? initialSignInUrl;
          let replayFailedStatus: number | null = null;
          let replayFailedPage = false;
          try {
            if (retryUrl && retryUrl.startsWith("https://")) {
              const navRes = await navigatePage({ tab, policy: host.policy, url: retryUrl });
              if (navRes.httpStatus !== null && navRes.httpStatus >= 400) {
                replayFailedStatus = navRes.httpStatus;
              }
            }
          } catch {
            replayFailedPage = true;
          }
          if (!replayFailedStatus && !replayFailedPage) {
            replayFailedPage = await tab.page
              .evaluate(() => {
                const title = document.title || "";
                const text = (document.body?.innerText ?? "").slice(0, 600);
                return /\b(?:error\s+5\d\d|500\.\s+that['’]?s an error|bad request|session expired)\b/i.test(
                  `${title} ${text}`,
                );
              })
              .catch(() => false);
          }

          if (replayFailedStatus !== null || replayFailedPage) {
            // Replaying an ephemeral headless OAuth URL (e.g. Google dsh=/rart=/GeneralOAuthLite)
            // in a fresh headed browser can yield HTTP 500. Reset the circuit breaker so a fresh
            // sign-in flow started from the relying party succeeds cleanly in this headed browser.
            host.signInBreaker.reset(safeId, matchedBinding.origin);
            return {
              status: "blocked",
              challenge_id: null,
              origin: matchedBinding.origin,
              summary: `Switched profile "${safeId}" to visible mode, but the IdP's prior headless OAuth session expired${replayFailedStatus ? ` (HTTP ${replayFailedStatus})` : ""}.`,
              next_action:
                "Re-open the site's Sign in / SSO button in this now-visible browser and call sign_in once.",
              takeover_url: takeoverUrl,
            };
          }

          const retryTab = headedTab;
          targetPage = resolveExactOriginPage(retryTab, matchedBinding.origin);
          const runHeadedRetry = () =>
            executeHeuristicSignIn({
              page: targetPage,
              binding: matchedBinding,
              expectedOrigin: matchedBinding.origin,
              requestedOrigin: origin,
              takeoverUrl,
              clientId,
              profileId: safeId,
              challenges: host.authChallenges,
              circuitBreaker: host.signInBreaker,
              canSurfaceOrigin: canSurfaceMfaOrigin,
            });
          result = await (retryTab.humanActivity ? retryTab.humanActivity.runAsAgent(runHeadedRetry) : runHeadedRetry());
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

