import type { Page } from "playwright-core";
import { assertRequestNotAborted } from "../../core/recovery";
import { HansonError, type InteractResult } from "../../contracts";
import { resolveEffectiveFilePolicy } from "../file-policy";
import {
  createAgentVisualActionEvent,
  type ShowOverlayActionInput,
} from "./agent-visual-overlay";
import {
  INTERACT_TIMEOUT_MS,
  clampInt,
  resolveTargetPage,
  safeCanonicalOrigin,
} from "./common";
import {
  resolveInteractionTarget,
  resolveTextTarget,
} from "./interaction-helpers";
import {
  ensureStagingEnabled,
  executeCleanupStagedFile,
  executePrintToPdf,
  prevalidateUploadPaths,
} from "./interaction/file-actions";
import {
  executeCoordinateAction,
  executeFocusedCopy,
  executeFocusedPaste,
  executeFocusedPress,
} from "./interaction/focused-and-coord";
import {
  executeEvaluateInteraction,
  executeFillFormInteraction,
} from "./interaction/form-and-eval";
import { applyNavigationReceipt } from "./interaction/outcome";
import {
  executeDialogInteraction,
  executeScrollInteraction,
  executeWaitInteraction,
} from "./interaction/page-state-actions";
import { authorizeAndDispatch } from "./interaction/target-dispatch";
import type {
  InteractionParams,
  OnVisualActionCallback,
  PageActionContext,
} from "./interaction/types";

export type { OnVisualActionCallback };

export async function executeInteraction(params: InteractionParams): Promise<InteractResult> {
  const { tab, policy, action } = params;
  const targetPage = resolveTargetPage(tab, action.popupIndex);
  const originalUrl = targetPage.url();
  const previousPopups = new Set(tab.interceptor.getAllowedPopups());
  const previousBlock = tab.interceptor.getLastBlockedDocument?.();
  params.onTargetPage?.(targetPage);

  const endAction = targetPage === tab.page ? tab.telemetry?.beginAction() : undefined;
  const result = await executeInteractionOnPage(params, targetPage).finally(endAction);
  return applyNavigationReceipt({
    result,
    tab,
    policy,
    action,
    targetPage,
    originalUrl,
    previousPopups,
    previousBlock,
  });
}

async function executeInteractionOnPage(
  params: InteractionParams,
  targetPage: Page,
): Promise<InteractResult> {
  const { tab, policy, store, homeDir, action, dashboardBaseUrl, beforeDispatch, onVisualAction } = params;
  const { interceptor, clientId, profileId } = tab;

  const emitVisual = async (overlay: ShowOverlayActionInput): Promise<void> => {
    if (!onVisualAction) return;
    try {
      const telemetry = createAgentVisualActionEvent({
        type: overlay.type,
        label: overlay.label,
        x: overlay.x,
        y: overlay.y,
        toX: overlay.toX,
        toY: overlay.toY,
        tabUrl: targetPage.url(),
      });
      await onVisualAction(targetPage, overlay, telemetry);
    } catch {
      // Visual overlay is strictly best-effort and must never interfere with page automation.
    }
  };

  const pageUrl = targetPage.url();
  const pageOrigin = safeCanonicalOrigin(pageUrl);
  if (!pageOrigin) {
    throw new HansonError("ORIGIN_NOT_ALLOWED", "No active allowed page available for interaction");
  }

  await interceptor.ensureAttached();
  assertRequestNotAborted(action.type);
  const timeoutMs = clampInt(action.timeoutMs, 100, 30_000, INTERACT_TIMEOUT_MS);
  const canRead = (url: string) => policy.evaluateNavigation(clientId, profileId, url).allowed;
  if ((action.containerRef || action.containerSelector) && action.type !== "scroll" && action.type !== "wheel") {
    throw new HansonError("VALIDATION_ERROR", "Container targets are available for scroll and wheel.");
  }

  const ctx: PageActionContext = {
    params,
    targetPage,
    pageUrl,
    pageOrigin,
    timeoutMs,
    canRead,
    emitVisual,
  };

  if (action.type === "wait") return executeWaitInteraction(ctx);
  if (action.type === "fill_form") return executeFillFormInteraction(ctx);
  if (action.type === "evaluate") return executeEvaluateInteraction(ctx);
  if (action.type === "scroll" || action.type === "wheel") return executeScrollInteraction(ctx);
  if (action.type === "dialog") return executeDialogInteraction(ctx);
  if (action.type === "cleanup_staged_file") return executeCleanupStagedFile(ctx);

  const canUseSourceOrigin = (sourceOrigin: string): boolean =>
    policy.evaluateNavigation(clientId, profileId, sourceOrigin).allowed &&
    resolveEffectiveFilePolicy({ store, profileId, clientId, origin: sourceOrigin }).enabled;

  if (action.type === "upload_file" || action.type === "capture_download") {
    ensureStagingEnabled(ctx);
  }

  const rawUploadPaths =
    action.type === "upload_file" && homeDir
      ? prevalidateUploadPaths(ctx, canUseSourceOrigin)
      : [];

  if (action.type === "print_to_pdf") return executePrintToPdf(ctx);

  const hasSelector = action.selector.trim().length > 0;
  const hasCoords = action.x !== undefined && action.y !== undefined;
  const hasTextFallback = Boolean(action.text && action.text.trim().length > 0);

  if (action.type === "press" && !hasSelector && !hasCoords && !hasTextFallback) {
    return executeFocusedPress(ctx);
  }
  if (action.type === "copy" && !hasSelector && !hasCoords && !hasTextFallback) {
    return executeFocusedCopy(ctx);
  }
  if (action.type === "paste" && !hasSelector && !hasCoords && !hasTextFallback) {
    return executeFocusedPaste(ctx);
  }

  if (
    !hasSelector &&
    hasCoords &&
    ["click", "double_click", "hover", "right_click", "drag", "copy", "paste", "check", "uncheck"].includes(
      action.type,
    )
  ) {
    return executeCoordinateAction(ctx);
  }

  const { handle, targetUrl } =
    !hasSelector && hasTextFallback
      ? await resolveTextTarget(targetPage, action.text!, action.type)
      : await resolveInteractionTarget(
          targetPage,
          action.selector,
          action.type,
          timeoutMs,
          canRead,
        );
  try {
    return await authorizeAndDispatch({
      tab,
      targetPage,
      policy,
      store,
      homeDir,
      action,
      dashboardBaseUrl,
      handle,
      targetUrl,
      timeoutMs,
      rawUploadPaths,
      canUseSourceOrigin,
      beforeDispatch,
      emitVisual,
      isWatched: params.isWatched,
    });
  } finally {
    if (!action.selector.startsWith("@e")) await handle.dispose().catch(() => {});
  }
}
