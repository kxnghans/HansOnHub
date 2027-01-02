import type { Page } from "playwright-core";
import type { AgentAuthBlockerPayload } from "../../../contracts";
import type { ResolvedVaultBinding } from "../../credential-provider";
import { executeHeuristicSignIn } from "../../local-login";
import { navigatePage } from "../../page-ops";
import type { OwnedClientTab } from "../../tab-manager";
import type { PromotionOutcome } from "../headless-fallback/recovery";
import { isEphemeralAuthUrl } from "../headless-fallback/tab-url-guards";
import { resolveExactOriginPage } from "./origin-tabs";
import type { RuntimeVaultSignInHost } from "./types";

export type HeadedRetryOutcome =
  | { tab: OwnedClientTab; targetPage: Page; result: AgentAuthBlockerPayload; promotion: PromotionOutcome }
  | { tab: null; promotion: PromotionOutcome };

/**
 * Under `Auto` visibility, step up from headless to a visible window once when an IdP rejects
 * the headless browser and the shared safety policy allows it. After the switch it never replays
 * an expiring IdP/OAuth URL and never resubmits credentials the provider already rejected: the
 * agent restarts from the site's own sign-in entry, or the operator finishes in the visible window.
 */
export async function retrySignInInHeadedMode(params: {
  host: RuntimeVaultSignInHost;
  clientId: string;
  safeId: string;
  origin: string;
  explicitTabId?: string;
  initialSignInUrl: string;
  matchedBinding: ResolvedVaultBinding;
  takeoverUrl: string;
  canSurfaceMfaOrigin: (candidateOrigin: string) => boolean;
  rejected: AgentAuthBlockerPayload;
}): Promise<HeadedRetryOutcome> {
  const {
    host,
    clientId,
    safeId,
    origin,
    explicitTabId,
    initialSignInUrl,
    matchedBinding,
    takeoverUrl,
    canSurfaceMfaOrigin,
    rejected,
  } = params;

  const promoteContext = {
    origin: matchedBinding.origin,
    blocked: true,
    ...(explicitTabId ? { tabId: explicitTabId } : {}),
  };
  const promotion: PromotionOutcome = host.autoPromoteVisible
    ? await host.autoPromoteVisible(clientId, safeId, promoteContext)
    : { tab: await host.tryAutoHeadedFallback(clientId, safeId, promoteContext) };
  const headedTab = promotion.tab;
  if (!headedTab) return { tab: null, promotion };

  const retryUrl = matchedBinding.loginUrl ?? initialSignInUrl;
  if (rejected.credentials_submitted === true) {
    return {
      tab: headedTab,
      targetPage: headedTab.page,
      promotion,
      result: {
        status: "blocked",
        challenge_id: null,
        origin: matchedBinding.origin,
        summary: `Switched profile "${safeId}" to visible mode. The provider rejected the submitted sign-in, so it was not retried.`,
        next_action: "Ask the operator to finish sign-in in the visible browser; do not resubmit credentials.",
        takeover_url: takeoverUrl,
        credentials_submitted: true,
      },
    };
  }
  let replayFailedStatus: number | null = null;
  let replayFailedPage = false;
  try {
    if (retryUrl && retryUrl.startsWith("https://") && !isEphemeralAuthUrl(retryUrl)) {
      const navRes = await navigatePage({ tab: headedTab, policy: host.policy, url: retryUrl });
      if (navRes.httpStatus !== null && navRes.httpStatus >= 400) {
        replayFailedStatus = navRes.httpStatus;
      }
    }
  } catch {
    replayFailedPage = true;
  }
  const ephemeral = isEphemeralAuthUrl(retryUrl);
  if (!replayFailedStatus && !replayFailedPage && !ephemeral) {
    replayFailedPage = await headedTab.page
      .evaluate(() => {
        const title = document.title || "";
        const text = (document.body?.innerText ?? "").slice(0, 600);
        return /\b(?:error\s+5\d\d|500\.\s+that['’]?s an error|bad request|session expired)\b/i.test(
          `${title} ${text}`,
        );
      })
      .catch(() => false);
  }

  if (replayFailedStatus !== null || replayFailedPage || ephemeral) {
    // Replaying an ephemeral headless OAuth URL (e.g. Google dsh=/rart=/GeneralOAuthLite)
    // in a fresh headed browser can yield HTTP 500. Reset the circuit breaker so a fresh
    // sign-in flow started from the relying party succeeds cleanly in this headed browser.
    host.signInBreaker.reset(safeId, matchedBinding.origin);
    return {
      tab: headedTab,
      targetPage: headedTab.page,
      promotion,
      result: {
        status: "blocked",
        challenge_id: null,
        origin: matchedBinding.origin,
        summary: `Switched profile "${safeId}" to visible mode; the single-use sign-in URL was not replayed${replayFailedStatus ? ` (HTTP ${replayFailedStatus})` : ""}.`,
        next_action:
          "Re-open the site's Sign in / SSO button in this now-visible browser and call sign_in once.",
        takeover_url: takeoverUrl,
      },
    };
  }

  const targetPage = resolveExactOriginPage(headedTab, matchedBinding.origin);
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
  const result = await (headedTab.humanActivity ? headedTab.humanActivity.runAsAgent(runHeadedRetry) : runHeadedRetry());
  return { tab: headedTab, targetPage, result, promotion };
}
