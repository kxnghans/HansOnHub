import type { Page } from "playwright-core";
import {
  assertSafeProfileId,
  HansonError,
  parseCanonicalOrigin,
  type ApprovalReviewScreenshotResult,
  type InspectPageOptions,
  type InspectPageResult,
  type NavigateOptions,
  type NavigateResult,
  type ReadPageOptions,
  type ReadPageResult,
  type ScreenshotOptions,
  type ScreenshotResult,
  type SessionStatusResult,
  type SetViewportOptions,
  type SetViewportResult,
} from "../../contracts";
import { assertRequestNotAborted, getActiveRequestSignal } from "../../core/recovery";
import { buildRemoteDebuggingRequiredError } from "../default-browser-attach";
import { buildSafeAgentActionLabel } from "../page/agent-visual-overlay";
import { resolveTargetPage } from "../page/common";
import { recoverDestination } from "../page/navigation-recovery";
import {
  captureLazyReviewScreenshot,
  checkSessionStatus,
  inspectPage,
  navigatePage,
  readPage,
  setPageViewport,
  takeScreenshot,
} from "../page-ops";
import type { OwnedClientTab } from "../tab-manager";
import {
  attachTakeoverTarget,
  authTakeoverHint,
  clearPassiveAndResetBreakers,
  rememberAuthPopupHandoff,
  runtimeSurfacePageAuthChallenge,
} from "./auth-challenges";
import { markOperationPhase, withOperationDeadline } from "./operation-queue";
import { runtimeEmitAgentVisualAction } from "./page-interactions";
import { isExternalAttachOnlyProfile } from "./profile-lifecycle";
import { VISIBLE_SESSION_CATEGORIES } from "./headless-fallback/detection";
import type { PromotionOutcome } from "./headless-fallback/recovery";
import { isEphemeralAuthUrl } from "./headless-fallback/tab-url-guards";
import { runtimeYieldForHumanActivity } from "./tab-operations";
import { attachVisibilityRecovery } from "./visibility-recovery";
import type { RuntimeContext } from "./types";

export async function runtimeNavigate(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  url: string,
  options?: NavigateOptions,
): Promise<NavigateResult> {
  assertRequestNotAborted("navigate");
  const safeId = assertSafeProfileId(profileId);
  const tabId = options?.tabId;
  const navAction = options?.action ?? "goto";
  return ctx.enqueueClientOp(
    safeId,
    clientId,
    async () => {
      assertRequestNotAborted("navigate");
      let preflightOrigin: string | undefined;
      if (options?.destinationRef && (navAction !== "goto" || !tabId || url)) {
        throw new HansonError("VALIDATION_ERROR", "Use a destinationRef with its exact tabId and no URL.");
      }
      if (navAction === "goto" && !options?.destinationRef) {
        // Check navigation policy before spawning or touching a browser tab.
        const preflight = ctx.policy.evaluateNavigation(clientId, safeId, url);
        if (!preflight.allowed) {
          throw new HansonError("ORIGIN_NOT_ALLOWED", "Navigation blocked by origin policy", {
            origin: preflight.origin,
            reasonCode: preflight.reasonCode,
          });
        }
        preflightOrigin = preflight.origin ?? undefined;
      }

      let tab =
        tabId || navAction !== "goto"
          ? await ctx.requireExistingClientTab(clientId, safeId, tabId)
          : await ctx.requireClientTab(clientId, safeId, {
              allowAutoLaunch: true,
              origin: preflightOrigin,
            });
      tab.lastActivityMs = Date.now();
      await runtimeYieldForHumanActivity(ctx, tab);
      assertRequestNotAborted("navigate");
      void ctx.takeoverSessions.followActivePage(safeId, tab.page);
      await runtimeEmitAgentVisualAction(ctx, safeId, tab.page, {
        type: "navigate",
        label: buildSafeAgentActionLabel({
          type: "navigate",
          targetLabel: options?.destinationRef ? "Recover tab" : navAction === "goto" ? preflightOrigin ?? url : navAction,
        }),
      });
      if (options?.destinationRef) {
        if (ctx.store?.recovery?.isInFlight(safeId)) {
          throw new HansonError("UNKNOWN_OUTCOME", "Reconcile the previous write before navigating.");
        }
        url = recoverDestination(tab, ctx.policy, options.destinationRef);
      }
      let result = await navigatePage({ tab, policy: ctx.policy, url, action: navAction });
      const hints = () => ({ httpStatus: result.httpStatus, title: result.title, url: result.url });
      const navCategory = await ctx.classifyVisibility(tab.page, hints());
      let promotion: PromotionOutcome | undefined;
      // An expiring IdP/OAuth URL is never replayed after a restart; the agent restarts from the site's own entry.
      if (
        navAction === "goto" &&
        ctx.tabs.ownedTabs(safeId, clientId).length <= 1 &&
        !isEphemeralAuthUrl(url) &&
        (navCategory ? VISIBLE_SESSION_CATEGORIES.has(navCategory) : false)
      ) {
        promotion = await ctx.autoPromoteVisible(clientId, safeId, { origin: result.origin, blocked: true, tabId });
        if (promotion.tab) {
          tab = promotion.tab;
          assertRequestNotAborted("navigate");
          result = await navigatePage({ tab, policy: ctx.policy, url, action: navAction });
        }
      }
      const withRecovery = (res: NavigateResult, forTab: OwnedClientTab) =>
        attachVisibilityRecovery(ctx, clientId, safeId, res, {
          page: forTab.page,
          origin: res.origin,
          tab: { tabId: forTab.tabId },
          hints: { httpStatus: res.httpStatus, title: res.title, url: res.url },
          priorCategory: navCategory,
          ...(promotion ? { promotion, resume: "same_url" as const } : {}),
          ...(options?.expectedAccount ? { expectedAccount: options.expectedAccount } : {}),
        });
      if (result.authStatus === "authenticated") {
        ctx.keepAlive.markSignedIn(safeId, result.origin);
        clearPassiveAndResetBreakers(ctx, safeId, result.origin, tab.page);
      } else if (result.signal_reason === "visible_login_form" && navAction === "goto" && !options?.destinationRef) {
        const recovered = await ctx.tryZeroTapLocalLogin(clientId, safeId, tab, result.origin, url);
        if (recovered) {
          const retried = await navigatePage({ tab, policy: ctx.policy, url });
          if (retried.authStatus === "authenticated") {
            ctx.keepAlive.markSignedIn(safeId, retried.origin);
            clearPassiveAndResetBreakers(ctx, safeId, retried.origin, tab.page);
          }
          ctx.recordPageAuth(tab.page, retried, true);
          return withRecovery({ ...attachTakeoverTarget(ctx, retried, tab), tabId: tab.tabId }, tab);
        }
      }
      if (
        result.authStatus !== "authenticated" &&
        result.signal_reason !== "auth_method_selector" &&
        tab.page.url() === result.url
      ) {
        const surfaced = await runtimeSurfacePageAuthChallenge(ctx, clientId, safeId, tab.page, result.origin);
        if (surfaced) {
          result = { ...result, challengeDetected: true, activeChallenge: surfaced };
        }
      }
      ctx.recordPageAuth(tab.page, result);
      return withRecovery({ ...attachTakeoverTarget(ctx, result, tab), tabId: tab.tabId }, tab);
    },
    { tabId },
  );
}

export async function runtimeReadPage(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  options?: ReadPageOptions,
): Promise<ReadPageResult> {
  assertRequestNotAborted("read_page");
  const safeId = assertSafeProfileId(profileId);
  // Pin an implicit read before queueing. A stalled renderer must only occupy its owning tab.
  const tabId = options?.tabId ?? ctx.tabs.getExistingTab(safeId, clientId)?.tabId;
  return ctx.enqueueClientOp(
    safeId,
    clientId,
    async () => {
      assertRequestNotAborted("read_page");
      markOperationPhase("attach_guard");
      let tab = await ctx.requireExistingClientTab(clientId, safeId, tabId);
      let targetPage: Page = tab.page;
      const onTargetPage = (page: Page) => {
        targetPage = page;
      };
      markOperationPhase("dom_probe");
      let result = await readPage({ tab, policy: ctx.policy, options, onTargetPage });
      assertRequestNotAborted("read_page");
      const readHints = () => ({ title: result.title, url: result.url });
      const readCategory = await ctx.classifyVisibility(targetPage, readHints());
      let promotion: PromotionOutcome | undefined;
      let resume: "same_url" | "restart_from_entry" | undefined;
      // Popup reads and multi-tab profiles never restart: a live popup/tab owns state we must not destroy.
      if (
        options?.popupIndex === undefined &&
        ctx.tabs.ownedTabs(safeId, clientId).length <= 1 &&
        (readCategory ? VISIBLE_SESSION_CATEGORIES.has(readCategory) : result.classification === "empty_dom")
      ) {
        promotion = await ctx.autoPromoteVisible(clientId, safeId, { origin: result.origin, blocked: true, tabId: tab.tabId });
        if (promotion.tab) {
          const staleUrl = result.url;
          tab = promotion.tab;
          targetPage = tab.page;
          assertRequestNotAborted("read_page");
          // Never replay an expiring IdP/OAuth URL; the fresh visible tab waits for the site's own sign-in entry.
          if (isEphemeralAuthUrl(staleUrl)) {
            resume = "restart_from_entry";
          } else {
            await navigatePage({ tab, policy: ctx.policy, url: staleUrl });
            resume = "same_url";
          }
          result = await readPage({ tab, policy: ctx.policy, options: { ...options, tabId: tab.tabId }, onTargetPage });
        }
      }
      const withRecovery = (res: ReadPageResult) =>
        attachVisibilityRecovery(ctx, clientId, safeId, res, {
          page: targetPage,
          origin: res.origin,
          tab: { tabId: tab.tabId, ...(options?.popupIndex !== undefined ? { popupIndex: options.popupIndex } : {}) },
          hints: { title: res.title, url: res.url },
          priorCategory: readCategory,
          ...(promotion ? { promotion } : {}),
          ...(resume ? { resume } : {}),
          ...(options?.expectedAccount ? { expectedAccount: options.expectedAccount } : {}),
        });
      if (result.authStatus === "authenticated") {
        ctx.keepAlive.markSignedIn(safeId, result.origin);
        clearPassiveAndResetBreakers(ctx, safeId, result.origin, targetPage);
      } else if (
        options?.popupIndex === undefined &&
        result.signal_reason === "visible_login_form" &&
        !result.challengeDetected
      ) {
        const recovered = await ctx.tryZeroTapLocalLogin(clientId, safeId, tab, result.origin, result.url);
        if (recovered) {
          await navigatePage({ tab, policy: ctx.policy, url: result.url });
          const refreshed = await readPage({ tab, policy: ctx.policy, options, onTargetPage });
          if (refreshed.authStatus === "authenticated") {
            ctx.keepAlive.markSignedIn(safeId, refreshed.origin);
            clearPassiveAndResetBreakers(ctx, safeId, refreshed.origin, targetPage);
          }
          ctx.recordPageAuth(targetPage, refreshed, true);
          return withRecovery({ ...attachTakeoverTarget(ctx, refreshed, tab, targetPage), tabId: tab.tabId });
        }
      }
      if (
        result.authStatus !== "authenticated" &&
        result.signal_reason !== "auth_method_selector" &&
        targetPage.url() === result.url
      ) {
        const surfaced = await runtimeSurfacePageAuthChallenge(ctx, clientId, safeId, targetPage, result.origin);
        if (surfaced) {
          result = { ...result, challengeDetected: true, activeChallenge: surfaced };
        }
      }
      ctx.recordPageAuth(targetPage, result);
      const humanState = tab.humanActivity?.getState(targetPage);
      if (humanState?.humanActive) {
        result = { ...result, humanActive: true, humanIdleInMs: humanState.idleInMs };
      }
      return withRecovery({ ...attachTakeoverTarget(ctx, result, tab, targetPage), tabId: tab.tabId });
    },
    { tabId },
  );
}

export async function runtimeScreenshot(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  options?: ScreenshotOptions,
): Promise<ScreenshotResult> {
  assertRequestNotAborted("screenshot");
  const safeId = assertSafeProfileId(profileId);
  const tabId = options?.tabId;
  return ctx.enqueueClientOp(
    safeId,
    clientId,
    async () => {
      assertRequestNotAborted("screenshot");
      const tab = await ctx.requireExistingClientTab(clientId, safeId, tabId);
      const res = await takeScreenshot({
        tab,
        policy: ctx.policy,
        options,
        staging: { homeDir: ctx.homeDir, store: ctx.store, signal: getActiveRequestSignal() },
      });
      return { ...res, tabId: tab.tabId };
    },
    { tabId },
  );
}

/** Inspect bounded, secret-redacted console logs and origin+pathname-only network activity. */
export async function runtimeInspectPage(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  options?: InspectPageOptions,
): Promise<InspectPageResult> {
  assertRequestNotAborted("inspect_page");
  const safeId = assertSafeProfileId(profileId);
  const tabId = options?.tabId;
  return ctx.enqueueClientOp(
    safeId,
    clientId,
    async () => {
      assertRequestNotAborted("inspect_page");
      const tab = await ctx.requireExistingClientTab(clientId, safeId, tabId);
      const res = await inspectPage({ tab, policy: ctx.policy, options });
      return { ...res, tabId: tab.tabId };
    },
    { tabId },
  );
}

/** Built-in viewport resize (always allowed, no permission toggle). */
export async function runtimeSetViewport(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  options: SetViewportOptions,
): Promise<SetViewportResult> {
  assertRequestNotAborted("set_viewport");
  const safeId = assertSafeProfileId(profileId);
  const tabId = options.tabId;
  return ctx.enqueueClientOp(
    safeId,
    clientId,
    async () => {
      assertRequestNotAborted("set_viewport");
      const tab = await ctx.requireExistingClientTab(clientId, safeId, tabId);
      const res = await setPageViewport({ tab, options });
      return { ...res, tabId: tab.tabId };
    },
    { tabId },
  );
}

/**
 * Lazy on-demand screenshot captured ONLY when the operator taps Review on a pending Ask approval.
 * Zero background capture occurs on unreviewed approvals.
 */
export async function runtimeCaptureApprovalReviewScreenshot(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  expectedOrigin: string,
  approvalId: string,
): Promise<ApprovalReviewScreenshotResult> {
  const safeId = assertSafeProfileId(profileId);
  const canonicalOrigin = parseCanonicalOrigin(expectedOrigin);
  // Support background parallel tabs (`activate: false`) by matching the owned tab whose
  // current origin matches `canonicalOrigin`, falling back to the client's active tab.
  const ownedTabs = ctx.tabs.ownedTabs(safeId, clientId);
  const activeTab = ctx.tabs.getExistingTab(safeId, clientId);
  const matchesOrigin = (candidate: OwnedClientTab | null | undefined): boolean => {
    if (!candidate || candidate.page.isClosed()) return false;
    try {
      return parseCanonicalOrigin(candidate.page.url()) === canonicalOrigin;
    } catch {
      return false;
    }
  };
  const tab = matchesOrigin(activeTab) ? activeTab : ownedTabs.find(matchesOrigin) ?? activeTab;
  if (!tab || tab.page.isClosed()) {
    throw new HansonError(
      "BROWSER_UNAVAILABLE",
      `No active paused tab found for profile "${safeId}" to capture review screenshot`,
    );
  }
  return captureLazyReviewScreenshot({
    page: tab.page,
    approvalId,
    expectedOrigin: canonicalOrigin,
  });
}

async function probeSession(
  ctx: RuntimeContext,
  clientId: string,
  safeId: string,
  refreshed: { running: boolean; attached: boolean },
  targetOrigin?: string,
  target?: Pick<ReadPageOptions, "tabId" | "popupIndex" | "expectedAccount">,
): Promise<SessionStatusResult> {
  markOperationPhase("dom_probe");
  const storedProfile = ctx.store?.getProfile(safeId);
  const existingTab =
    target?.tabId && refreshed.running
      ? ctx.tabs.requireOwnedTab(safeId, clientId, target.tabId)
      : ctx.tabs.getExistingTab(safeId, clientId);
  const page = existingTab ? resolveTargetPage(existingTab, target?.popupIndex) : undefined;
  const stoppedOperatorMessage =
    !refreshed.running && isExternalAttachOnlyProfile(storedProfile) && !storedProfile?.cdpUrl
      ? buildRemoteDebuggingRequiredError(
          safeId,
          storedProfile!.userDataDir,
          storedProfile!.browserKind,
        ).message
      : undefined;
  const statusResult = await checkSessionStatus({
    profileId: safeId,
    running: refreshed.running,
    attached: refreshed.attached,
    tab: existingTab,
    targetPage: page,
    policy: ctx.policy,
    clientId,
    targetOrigin,
    ...(stoppedOperatorMessage ? { stoppedOperatorMessage } : {}),
  });
  assertRequestNotAborted("session_status");
  if (!existingTab || !page) return statusResult;
  // Passive health stays read-only; evidence is classified on the page already probed.
  const withRecovery = (res: SessionStatusResult): Promise<SessionStatusResult> =>
    (res.status === "authenticated" && !target?.expectedAccount) || !res.activeOrigin || page.isClosed()
      ? Promise.resolve(res)
      : attachVisibilityRecovery(ctx, clientId, safeId, res, {
          page,
          origin: res.activeOrigin,
          tab: { tabId: existingTab.tabId, ...(target?.popupIndex !== undefined ? { popupIndex: target.popupIndex } : {}) },
          ...(res.activeUrl ? { hints: { url: res.activeUrl } } : {}),
          ...(target?.expectedAccount ? { expectedAccount: target.expectedAccount } : {}),
        });
  if (statusResult.activeUrl && statusResult.activeOrigin) {
    if (statusResult.status === "authenticated" && !page.isClosed() && page.url() === statusResult.activeUrl) {
      clearPassiveAndResetBreakers(ctx, safeId, statusResult.activeOrigin, page);
    } else if (statusResult.status === "needs_reauth") {
      const activeChallenge =
        statusResult.challengeDetected && page.url() === statusResult.activeUrl
          ? await runtimeSurfacePageAuthChallenge(ctx, clientId, safeId, page, statusResult.activeOrigin)
          : null;
      const hint = authTakeoverHint(ctx, existingTab, page, statusResult.activeUrl, statusResult.signal_reason);
      const fallbackPopup =
        !hint.takeoverHandoffId && statusResult.signal_reason !== "auth_method_selector"
          ? rememberAuthPopupHandoff(ctx, existingTab)
          : null;
      return withRecovery({
        ...statusResult,
        ...hint,
        ...(!hint.takeoverHandoffId && fallbackPopup ? { takeoverHandoffId: fallbackPopup.takeoverHandoffId } : {}),
        ...(activeChallenge ? { activeChallenge, operatorMessage: "Verification is pending in the Control Portal." } : {}),
      });
    }
  }
  if (target?.popupIndex === undefined) {
    const popupHandoff = rememberAuthPopupHandoff(ctx, existingTab);
    if (popupHandoff) {
      return withRecovery({ ...statusResult, takeoverHandoffId: popupHandoff.takeoverHandoffId });
    }
  }
  return withRecovery(statusResult);
}

export async function runtimeSessionStatus(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  targetOrigin?: string,
  target?: Pick<ReadPageOptions, "tabId" | "popupIndex" | "expectedAccount">,
): Promise<SessionStatusResult> {
  const safeId = assertSafeProfileId(profileId);
  // Passive health never opens a CDP connection or reconciles a whole context.
  // Only probe an already owned page, and keep a stalled renderer out of the control lane.
  const refreshed = await ctx.getProfileRuntimeStatus(safeId);
  try {
    return await withOperationDeadline(Math.min(3500, ctx.opQueueTimeoutMs), () =>
      probeSession(ctx, clientId, safeId, refreshed, targetOrigin, target),
    );
  } catch (error) {
    if (!(error instanceof HansonError) || error.details?.reasonCode !== "CDP_OPERATION_TIMEOUT") throw error;
    return {
      profileId: safeId,
      browserRunning: refreshed.running,
      attached: refreshed.attached,
      activeUrl: null,
      activeOrigin: null,
      status: "unknown",
      operatorMessage: "The live session probe timed out. Inspect another owned tab or use Take Over.",
      probe: { phase: "dom_probe", elapsedMs: Number(error.details.phaseMs) },
    };
  }
}
