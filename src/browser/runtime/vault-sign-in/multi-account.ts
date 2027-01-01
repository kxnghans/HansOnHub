import type { AgentAuthBlockerPayload } from "../../../contracts";
import type { VaultProviderEntry } from "../../../contracts/controls";
import { resolveVaultBindingByHandleAsync } from "../../credential-provider";
import { executeHeuristicSignIn, getPageId, type AuthChallengeRecord } from "../../local-login";
import type { OwnedClientTab } from "../../tab-manager";
import { canSurfaceOriginForSignIn, evaluateSignInDestinationPolicy, resolveExactOriginPage, type SecretPolicyMode } from "./origin-tabs";
import type { RuntimeVaultSignInHost } from "./types";

function sanitizeFanOutSummary(single: AgentAuthBlockerPayload): string {
  if (single.status === "push_approval_required") {
    return "Push approval is required on the operator's trusted device.";
  }
  if (single.status === "qr_required") {
    return "QR sign-in challenge is active on the operator's Portal.";
  }
  return single.summary;
}

/**
 * Daemon-side multi-account fan-out when operator explicitly approved >= 2 accounts on a
 * multi_account challenge. Binds strictly to the original requesting origin, validates every
 * binding's fingerprint + navigation + secret policy (including credential sourceOrigin)
 * BEFORE execution, yields for human activity BEFORE consuming the one-shot challenge, and
 * runs distinct origins in parallel isolated tabs.
 */
export async function executeMultiAccountFanOut(params: {
  host: RuntimeVaultSignInHost;
  clientId: string;
  safeId: string;
  origin: string;
  suppliedChallengeId: string;
  challengeRecord: AuthChallengeRecord;
  approvedHandles: readonly string[];
  vaultControls: VaultProviderEntry[] | undefined;
  handleLookupOptions: { includeSameSite: boolean; observedIdpOrigins?: string[] };
  baseDecision: { mode: SecretPolicyMode; reasonCode: string };
  takeoverUrl: string;
  requireSignInTab: (destOrigins: readonly string[]) => Promise<OwnedClientTab>;
}): Promise<AgentAuthBlockerPayload> {
  const {
    host,
    clientId,
    safeId,
    origin,
    suppliedChallengeId,
    challengeRecord,
    approvedHandles,
    vaultControls,
    handleLookupOptions,
    baseDecision,
    takeoverUrl,
    requireSignInTab,
  } = params;

  // Bind fan-out strictly to the original requesting app origin so a Photos approval cannot replay for Gmail.
  const expectedReqOrigin = challengeRecord.requestedOrigin ?? challengeRecord.origin;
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
    const expectedFp = challengeRecord.bindingFingerprints?.[item.descriptor.account_handle];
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
    const destCheck = evaluateSignInDestinationPolicy(host, clientId, safeId, origin, baseDecision, item.origin);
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
      const sourceCheck = evaluateSignInDestinationPolicy(host, clientId, safeId, origin, baseDecision, item.sourceOrigin);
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
  const fanOutInitialPage = resolveExactOriginPage(tab, resolvedFanOut[0]!.origin, challengeRecord.pageId);
  if (challengeRecord.pageId && getPageId(fanOutInitialPage) !== challengeRecord.pageId) {
    host.authChallenges.cancel(suppliedChallengeId);
    return {
      status: "blocked",
      challenge_id: null,
      origin,
      summary: "The approved sign-in popup closed or changed origin.",
      next_action: "Inspect the active sign-in tab before requesting fresh approval.",
      takeover_url: takeoverUrl,
    };
  }
  await host.yieldForHumanActivity?.(tab, fanOutInitialPage);
  const consumedFanOut = host.authChallenges.consume(suppliedChallengeId, {
    clientId,
    profileId: safeId,
    origin: challengeRecord.origin,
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
    canSurfaceOriginForSignIn(host, clientId, safeId, candidateOrigin);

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
      const bindingPage = challengeRecord.pageId ? fanOutInitialPage : resolveExactOriginPage(tab, binding.origin);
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
