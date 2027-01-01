import type { AgentAuthBlockerPayload } from "../../../contracts";
import { executeHeuristicSubmitOtp, getPageId } from "../../local-login";
import type { RuntimeVaultChallengesHost } from "./types";

export async function runtimeSubmitAuthOtp(
  host: RuntimeVaultChallengesHost,
  clientId: string,
  challengeId: string,
  code: string,
  options?: { dashboardBaseUrl?: string },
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
