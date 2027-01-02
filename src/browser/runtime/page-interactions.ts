import type { Page } from "playwright-core";
import {
  assertSafeProfileId,
  HansonError,
  type InteractAction,
  type InteractResult,
} from "../../contracts";
import { assertRequestNotAborted } from "../../core/recovery";
import {
  createAgentVisualActionEvent,
  showAgentVisualAction,
  type AgentVisualActionEvent,
  type ShowOverlayActionInput,
} from "../page/agent-visual-overlay";
import { resolveTargetPage, summarizeOpenPopups, withBoundedTimeout } from "../page/common";
import { hashInteractionTarget } from "../page/interaction-helpers";
import { executeInteraction } from "../page-ops";
import type { OwnedClientTab } from "../tab-manager";
import {
  findAuthPopupTarget,
  rememberTakeoverTarget,
  runtimeSurfacePageAuthChallenge,
} from "./auth-challenges";
import { withOperationDeadline } from "./operation-queue";
import { runtimeYieldForHumanActivity } from "./tab-operations";
import type { RuntimeContext } from "./types";

const POPUP_CHALLENGE_PROBE_TIMEOUT_MS = 2_000;

/**
 * Render the zero-interference live agent visual overlay when the profile is running headed
 * OR has an active Watch/Takeover stream, and push live `agentAction` telemetry to the stream HUD.
 */
export async function runtimeEmitAgentVisualAction(
  ctx: RuntimeContext,
  profileId: string,
  page: Page,
  overlay: ShowOverlayActionInput,
  telemetry?: AgentVisualActionEvent,
): Promise<void> {
  const streamActive = ctx.takeoverSessions.isActive(profileId);
  const watchActive = streamActive && ctx.takeoverSessions.getMode(profileId) !== "control";
  const event =
    telemetry ??
    createAgentVisualActionEvent({
      type: overlay.type,
      label: overlay.label,
      x: overlay.x,
      y: overlay.y,
      toX: overlay.toX,
      toY: overlay.toY,
      tabUrl: typeof page.url === "function" ? page.url() : undefined,
    });
  if (watchActive) {
    ctx.takeoverSessions.recordAgentAction(profileId, event);
  }
  const handle = ctx.launcher.getAttachedHandle(profileId);
  const isHeaded = Boolean(handle && !handle.state.headless);
  if (isHeaded || watchActive) {
    await showAgentVisualAction(page, overlay, { waitForArrival: watchActive || isHeaded }).catch(() => {});
  }
}

/**
 * Non-destructively determine whether an upcoming interaction is permitted (or has a valid
 * operator approval) so human pacing only delays actual writes — never denied or
 * `APPROVAL_REQUIRED` responses. Never passes `approvalId` into `evaluateInteraction` so
 * single-use approvals are only consumed by `executeInteraction`.
 */
async function resolvePacedInteractionOrigin(
  ctx: RuntimeContext,
  tab: OwnedClientTab,
  action: InteractAction,
  targetPage: Page = tab.page,
): Promise<string | null> {
  const pageUrl = targetPage.url();
  if (!ctx.policy.normalizeOrigin(pageUrl)) {
    return null;
  }

  if (
    action.type === "wait" ||
    action.type === "scroll" ||
    action.type === "wheel" ||
    action.type === "hover" ||
    action.type === "dialog" ||
    action.type === "copy" ||
    action.type === "print_to_pdf"
  ) {
    return null;
  }

  let targetUrl = pageUrl;
  if (!action.selector.startsWith("@e") && action.selector.trim().length > 0) {
    const handle = await targetPage
      .locator(action.selector)
      .first()
      .elementHandle({ timeout: 250 })
      .catch(() => null);
    if (handle) {
      try {
        const ownerFrame = await handle.ownerFrame().catch(() => null);
        if (ownerFrame) {
          targetUrl = ownerFrame === targetPage.mainFrame() ? pageUrl : ownerFrame.url();
        }
      } finally {
        await handle.dispose().catch(() => {});
      }
    }
  }

  const targetHash = hashInteractionTarget(ctx.policy, action, action.value);
  const preflight = ctx.policy.evaluateInteraction({
    clientId: tab.clientId,
    profileId: tab.profileId,
    currentUrl: targetUrl,
    actionType: action.type,
    targetHash,
  });

  if (preflight.allowed && preflight.origin) {
    return preflight.origin;
  }

  if (preflight.requiresApproval && preflight.origin) {
    const approvalId = action.approvalId?.trim();
    if (!approvalId) {
      return null;
    }
    if (ctx.store && typeof ctx.store.getApproval === "function") {
      const record = ctx.store.getApproval(approvalId);
      if (
        !record ||
        record.status !== "approved" ||
        record.clientId !== tab.clientId ||
        record.profileId !== tab.profileId ||
        record.origin !== preflight.origin ||
        record.actionType !== action.type ||
        record.targetHash !== targetHash ||
        Date.parse(record.expiresAt) <= Date.now()
      ) {
        return null;
      }
    }
    return preflight.origin;
  }

  return null;
}

export async function runtimeInteract(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  action: InteractAction,
  dashboardBaseUrl?: string,
): Promise<InteractResult> {
  assertRequestNotAborted(`interact.${action.type}`);
  const safeId = assertSafeProfileId(profileId);
  const tabId =
    action.tabId ?? (action.popupIndex !== undefined ? ctx.tabs.getExistingTab(safeId, clientId)?.tabId : undefined);
  // Pure read-only interact actions (wait/scroll/hover/copy) only serialize per tab queue so
  // a 20s wait on Tab A never stalls mutating clicks or tab operations on Tab B.
  const isReadOnlyInteract =
    action.type === "wait" ||
    action.type === "scroll" ||
    action.type === "hover" ||
    action.type === "copy";
  const runInteract = async () => {
    assertRequestNotAborted(`interact.${action.type}`);
    const tab = await ctx.requireExistingClientTab(clientId, safeId, tabId);
    const initialTargetPage = resolveTargetPage(tab, action.popupIndex);
    const preUrl = initialTargetPage.url();
    const verifyTargetStable = async (currentPage: Page): Promise<void> => {
      assertRequestNotAborted(`interact.${action.type}`);
      if (action.type === "wait") return;
      await runtimeYieldForHumanActivity(ctx, tab, {
        targetPage: currentPage,
        requireSameTarget: true,
        preUrl,
        popupIndex: action.popupIndex,
      });
      assertRequestNotAborted(`interact.${action.type}`);
      const resolvedNow = (() => {
        try {
          return resolveTargetPage(tab, action.popupIndex);
        } catch {
          return null;
        }
      })();
      if (
        !resolvedNow ||
        resolvedNow !== initialTargetPage ||
        initialTargetPage.isClosed() ||
        initialTargetPage.url() !== preUrl
      ) {
        throw new HansonError(
          "STALE_REF",
          "The target page changed before interaction dispatch. Call read_page to inspect the updated page before acting.",
          { reasonCode: "HUMAN_CHANGED_PAGE" },
        );
      }
    };

    if (action.type !== "wait" && action.type !== "dialog") {
      await verifyTargetStable(initialTargetPage);
    }
    const targetOrigin = await resolvePacedInteractionOrigin(ctx, tab, action, initialTargetPage);
    if (targetOrigin) {
      await ctx.pacer.pace(safeId, targetOrigin);
    }
    assertRequestNotAborted(`interact.${action.type}`);
    let targetPage: Page = initialTargetPage;
    void ctx.takeoverSessions.followActivePage(safeId, initialTargetPage);
    const res = await executeInteraction({
      tab,
      policy: ctx.policy,
      store: ctx.store,
      homeDir: ctx.homeDir,
      action,
      dashboardBaseUrl,
      onTargetPage: (page) => {
        targetPage = page;
      },
      beforeDispatch: action.type === "wait" || action.type === "dialog" ? undefined : verifyTargetStable,
      onVisualAction: (page, overlay, telemetry) =>
        runtimeEmitAgentVisualAction(ctx, safeId, page, overlay, telemetry),
      isWatched: () => {
        if (ctx.takeoverSessions.isActive(safeId) && ctx.takeoverSessions.getMode(safeId) !== "control") {
          return true;
        }
        const attached = ctx.launcher.getAttachedHandle(safeId);
        return Boolean(attached && !attached.state.headless);
      },
    }).catch(async (err: unknown) => {
      if (
        err instanceof HansonError &&
        !tab.pendingDialog &&
        ["UNKNOWN_OUTCOME", "ELEMENT_NOT_INTERACTABLE", "STALE_REF"].includes(err.code)
      ) {
        const popups = await summarizeOpenPopups(tab).catch(() => []);
        if (popups.length) {
          throw new HansonError(err.code, err.message, {
            ...err.details,
            openPopups: popups.map(({ index, origin }) => ({ index, origin })),
          });
        }
      }
      throw err;
    });
    if (res.status === "executed" && res.origin && !tab.pendingDialog) {
      const surfaced = await withBoundedTimeout(
        POPUP_CHALLENGE_PROBE_TIMEOUT_MS,
        runtimeSurfacePageAuthChallenge(ctx, clientId, safeId, targetPage, res.origin),
        null,
      );
      if (surfaced) {
        const handoff = rememberTakeoverTarget(ctx, tab, targetPage);
        return {
          ...res,
          tabId: tab.tabId,
          challengeDetected: true,
          activeChallenge: surfaced,
          ...(handoff ? { takeoverHandoffId: handoff } : {}),
        };
      }
      const authPopup = findAuthPopupTarget(ctx, tab);
      if (authPopup) {
        const popupChallenge =
          authPopup.page !== targetPage
            ? await withBoundedTimeout(
                POPUP_CHALLENGE_PROBE_TIMEOUT_MS,
                runtimeSurfacePageAuthChallenge(ctx, clientId, safeId, authPopup.page, authPopup.origin),
                null,
              )
            : null;
        const handoff = rememberTakeoverTarget(ctx, tab, authPopup.page, authPopup.url);
        if (handoff || popupChallenge) {
          return {
            ...res,
            tabId: tab.tabId,
            ...(popupChallenge ? { challengeDetected: true, activeChallenge: popupChallenge } : {}),
            ...(handoff ? { takeoverHandoffId: handoff } : {}),
          };
        }
      }
    }
    return { ...res, tabId: tab.tabId };
  };
  // Handling or arming a native JS alert/confirm/prompt dialog must bypass per-tab/profile
  // queues so an agent can immediately unblock a click that opened a synchronous JS dialog.
  if (action.type === "dialog") {
    return withOperationDeadline(ctx.opQueueTimeoutMs, async () => {
      while (ctx.profileRestarts.has(safeId)) {
        await ctx.profileRestarts.get(safeId);
      }
      assertRequestNotAborted("interact.dialog");
      ctx.takeoverSessions.assertNotUnderTakeover(safeId, "agent operation");
      if (ctx.store?.recovery?.state(safeId).paused) {
        throw new HansonError(
          "PROFILE_PAUSED",
          `Profile "${safeId}" is paused for operator sign-in. Resume from the Control Portal or run \`hansonhub profile resume ${safeId}\`.`,
        );
      }
      return runInteract();
    });
  }
  return ctx.enqueueClientOp(
    safeId,
    clientId,
    () => (isReadOnlyInteract ? runInteract() : ctx.enqueueProfileWrite(safeId, runInteract, tabId)),
    { tabId },
  );
}
