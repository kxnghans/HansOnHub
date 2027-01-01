import type { Page } from "playwright-core";
import type { AgentAuthBlockerPayload } from "../../../contracts";
import type { ResolvedVaultBinding } from "../../credential-provider";
import { executeHeuristicSignIn } from "../../local-login";
import { navigatePage } from "../../page-ops";
import type { OwnedClientTab } from "../../tab-manager";
import { resolveExactOriginPage } from "./origin-tabs";
import type { RuntimeVaultSignInHost } from "./types";

/**
 * Under `Auto` visibility, automatically step up from headless to a visible window once
 * when an IdP rejects headless sign-in (e.g. Google /v3/signin/rejected or Apple Shield 503)
 * and no other client/operator shares the profile.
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
}): Promise<{ tab: OwnedClientTab; targetPage: Page; result: AgentAuthBlockerPayload } | null> {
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
  } = params;

  const headedTab = await host.tryAutoHeadedFallback(clientId, safeId, {
    origin: matchedBinding.origin,
    blocked: true,
    ...(explicitTabId ? { tabId: explicitTabId } : {}),
  });
  if (!headedTab) return null;

  const retryUrl = matchedBinding.loginUrl ?? initialSignInUrl;
  let replayFailedStatus: number | null = null;
  let replayFailedPage = false;
  try {
    if (retryUrl && retryUrl.startsWith("https://")) {
      const navRes = await navigatePage({ tab: headedTab, policy: host.policy, url: retryUrl });
      if (navRes.httpStatus !== null && navRes.httpStatus >= 400) {
        replayFailedStatus = navRes.httpStatus;
      }
    }
  } catch {
    replayFailedPage = true;
  }
  if (!replayFailedStatus && !replayFailedPage) {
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

  if (replayFailedStatus !== null || replayFailedPage) {
    // Replaying an ephemeral headless OAuth URL (e.g. Google dsh=/rart=/GeneralOAuthLite)
    // in a fresh headed browser can yield HTTP 500. Reset the circuit breaker so a fresh
    // sign-in flow started from the relying party succeeds cleanly in this headed browser.
    host.signInBreaker.reset(safeId, matchedBinding.origin);
    return {
      tab: headedTab,
      targetPage: headedTab.page,
      result: {
        status: "blocked",
        challenge_id: null,
        origin: matchedBinding.origin,
        summary: `Switched profile "${safeId}" to visible mode, but the IdP's prior headless OAuth session expired${replayFailedStatus ? ` (HTTP ${replayFailedStatus})` : ""}.`,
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
  return { tab: headedTab, targetPage, result };
}
