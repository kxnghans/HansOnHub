import type { Page } from "playwright-core";
import { assertRequestNotAborted } from "../../../core/recovery";
import {
  HansonError,
  isHansonError,
  type InteractAction,
  type InteractResult,
  type IPolicyEvaluator,
  type IStateStore,
} from "../../../contracts";
import type { OwnedClientTab } from "../../tab-manager";
import {
  buildSafeAgentActionLabel,
  type ShowOverlayActionInput,
} from "../agent-visual-overlay";
import { safeCanonicalOrigin, summarizeOpenPopups, type TargetHandle } from "../common";
import {
  classifyPlaywrightInteractionError,
  enforceInteractionPolicy,
} from "../interaction-helpers";
import {
  dispatchUploadAction,
  enforceLargeUploadApproval,
  type UploadValidationContext,
} from "../upload-dispatch";
import {
  dispatchDownloadAction,
  evaluatePreClickDownloadApproval,
  type DownloadApprovalState,
} from "../download-dispatch";
import { applyCheckState } from "./dom-actions";
import {
  attachOpenPopupsToError,
  consumedApproval,
  enforceCompactReceiptCeiling,
  recordInterruption,
} from "./outcome";
import {
  insertTextViaCdp,
  markSecretFieldRedacted,
  pasteBlindClipboardViaKeyboard,
} from "./secret-guards";
import { preflightTargetInteraction } from "./target-preflight";
import { combineKeyWithModifiers, type VisualEmitter } from "./types";
import { revealTargetForViewer } from "./visual-scroll";

export async function authorizeAndDispatch(params: {
  tab: OwnedClientTab;
  targetPage: Page;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  homeDir?: string;
  action: InteractAction;
  dashboardBaseUrl?: string;
  handle: TargetHandle;
  targetUrl: string;
  timeoutMs: number;
  rawUploadPaths: string[];
  canUseSourceOrigin: (origin: string) => boolean;
  beforeDispatch?: (targetPage: Page) => Promise<void>;
  emitVisual: VisualEmitter;
  isWatched?: () => boolean;
}): Promise<InteractResult> {
  const {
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
    isWatched,
  } = params;
  const { interceptor, clientId, profileId } = tab;

  const currentOrigin = safeCanonicalOrigin(targetUrl);
  if (!currentOrigin) {
    throw new HansonError("ORIGIN_NOT_ALLOWED", "Interaction target frame has no allowed origin", {
      reasonCode: "INVALID_URL",
    });
  }
  const currentUrl = targetUrl;

  const uploadValidationCtx: UploadValidationContext = {
    homeDir,
    store,
    profileId,
    clientId,
    action,
    rawUploadPaths,
    canUseSourceOrigin,
  };

  const preflight = await preflightTargetInteraction({
    tab,
    targetPage,
    policy,
    store,
    homeDir,
    action,
    handle,
    targetUrl,
    currentUrl,
    currentOrigin,
    timeoutMs,
    uploadValidationCtx,
  });

  const {
    effectiveAction,
    target,
    destination,
    implicitSubmit,
    sensitiveCategory,
    preflightUploadInfo,
    copiedTextResult,
    isBlindClipboardPaste,
    forceSecretPasteApproval,
    pasteTargetIsSecret,
    resolvedDragDest,
  } = preflight;

  // Re-check human activity right before consuming any single-use approval or dispatching input.
  await beforeDispatch?.(targetPage);

  let approvedUploadByteCeiling: number | undefined;
  let downloadApprovalState: DownloadApprovalState | undefined;
  let largeFileApprovalConsumed = false;

  const dashboardApprovalsUrl = dashboardBaseUrl
    ? `${dashboardBaseUrl.replace(/\/+$/, "")}/#approvals`
    : undefined;

  const checkNotBlockedByPolicy = (checkOriginUrl: string, checkAction: InteractAction) => {
    const baseDecision = policy.evaluateInteraction({
      clientId,
      profileId,
      currentUrl: checkOriginUrl,
      actionType: checkAction.type,
      targetHash: policy.hashActionTarget(checkAction.type, checkAction.selector, checkAction.value),
      actionCategory: sensitiveCategory ?? (implicitSubmit ? "submit" : undefined),
    });
    if (!baseDecision.allowed && !baseDecision.requiresApproval) {
      throw new HansonError(
        baseDecision.reasonCode.toUpperCase().includes("ORIGIN") || baseDecision.reasonCode === "SSRF_BLOCKED"
          ? "ORIGIN_NOT_ALLOWED"
          : "FORBIDDEN",
        "Interaction denied by policy",
        { origin: baseDecision.origin ?? currentOrigin, reasonCode: baseDecision.reasonCode },
      );
    }
  };

  if (effectiveAction.type === "upload_file" && preflightUploadInfo) {
    const uploadGate = enforceLargeUploadApproval({
      policy,
      store,
      clientId,
      profileId,
      currentUrl,
      currentOrigin,
      effectiveAction,
      rawUploadPaths,
      preflightUploadInfo,
      dashboardApprovalsUrl,
      checkNotBlockedByPolicy,
    });
    approvedUploadByteCeiling = uploadGate.approvedUploadByteCeiling;
    largeFileApprovalConsumed = uploadGate.largeFileApprovalConsumed;
  }

  if (effectiveAction.type === "capture_download") {
    downloadApprovalState = await evaluatePreClickDownloadApproval({
      policy,
      store,
      homeDir,
      clientId,
      profileId,
      handle,
      currentUrl,
      currentOrigin,
      effectiveAction,
      sensitiveCategory,
      implicitSubmit,
      dashboardApprovalsUrl,
      checkNotBlockedByPolicy,
    });
    largeFileApprovalConsumed = downloadApprovalState.largeFileApprovalConsumed;
  }

  const { reasonCode } = enforceInteractionPolicy({
    policy,
    store,
    clientId,
    profileId,
    currentUrl,
    currentOrigin,
    action: effectiveAction,
    dashboardBaseUrl,
    actionCategory: sensitiveCategory ?? (implicitSubmit ? "submit" : undefined),
    skipApprovalGate: largeFileApprovalConsumed,
    ...(forceSecretPasteApproval
      ? {
          forceApproval: true,
          forceApprovalReasonCode: "AGENT_SECRETS_CONSENT_REQUIRED",
          forceApprovalSummary: pasteTargetIsSecret
            ? "Blind clipboard paste into secret field"
            : "Blind clipboard paste from host clipboard",
        }
      : {}),
  });

  interceptor.clearLastBlocked();

  let downloadReceipt: InteractResult["downloadReceipt"];
  let uploadReceipt: InteractResult["uploadReceipt"];

  const startedAt = performance.now();
  const targetSummary = effectiveAction.type;
  const isReadOnlyDispatch = effectiveAction.type === "hover" || effectiveAction.type === "copy";
  let dispatch: string | undefined;
  const complete = () => {
    if (dispatch) store?.recovery?.finish(profileId, dispatch);
  };
  const runAgentInput = <T>(fn: () => Promise<T>): Promise<T> => {
    assertRequestNotAborted("browser input");
    // Scrolling, measuring and highlighting can be cancelled before any input is sent.
    if (!isReadOnlyDispatch && !dispatch) {
      dispatch = store?.recovery?.begin(profileId, clientId, currentOrigin, {
        ask: consumedApproval(reasonCode),
        tabId: tab.tabId,
        action: effectiveAction.type,
        targetSummary,
      });
    }
    return tab.humanActivity ? tab.humanActivity.runAsAgent(fn) : fn();
  };

  const openedPendingDialogRef: { current: { dialogType: string; message: string } | null } = {
    current: null,
  };
  const runAgentInputAllowingDialog = async (fn: () => Promise<unknown>): Promise<void> => {
    if (typeof targetPage.on !== "function" || typeof targetPage.off !== "function") {
      await runAgentInput(fn);
      return;
    }
    let resolveDialog!: () => void;
    const dialogOpened = new Promise<void>((resolve) => {
      resolveDialog = resolve;
    });
    const onDialog = (dlg: { type?: () => string; message?: () => string }) => {
      // Allow tab-manager's dialog listener to auto-handle armedDialog or store pendingDialog first.
      queueMicrotask(() => {
        if (tab.pendingDialog) {
          openedPendingDialogRef.current = {
            dialogType: typeof dlg.type === "function" ? dlg.type() : "dialog",
            message: typeof dlg.message === "function" ? dlg.message().slice(0, 240) : "",
          };
          resolveDialog();
        }
      });
    };
    targetPage.on("dialog", onDialog);
    try {
      const actionPromise = runAgentInput(fn);
      // Prevent unhandled rejection if the click resolves/fails after we yield on an open JS dialog.
      actionPromise.catch(() => {});
      await Promise.race([actionPromise, dialogOpened]);
    } finally {
      targetPage.off("dialog", onDialog);
    }
  };

  // Smoothly scroll off-screen targets into the viewport center BEFORE measuring boundingBox
  // so viewers follow off-screen agent interactions cleanly and the cursor lands on exact post-scroll coordinates.
  const watched = isWatched?.() === true;
  await revealTargetForViewer(
    handle,
    timeoutMs,
    watched,
    watched
      ? (dir) =>
          emitVisual({
            type: "scroll",
            label: buildSafeAgentActionLabel({ type: "scroll", direction: dir }),
            scrollDirection: dir,
            skipArrivalWait: true,
          })
      : undefined,
  );
  const targetBox =
    typeof handle.boundingBox === "function"
      ? await handle.boundingBox().catch(() => null)
      : null;
  const centerX = targetBox ? Math.round(targetBox.x + targetBox.width / 2) : undefined;
  const centerY = targetBox ? Math.round(targetBox.y + targetBox.height / 2) : undefined;

  const previousPopups = new Set(
    typeof tab.interceptor.getAllowedPopups === "function"
      ? tab.interceptor.getAllowedPopups()
      : [],
  );
  try {
    assertRequestNotAborted(effectiveAction.type);
    if (effectiveAction.type !== "copy") {
      const overlayType: ShowOverlayActionInput["type"] =
        effectiveAction.type === "click" ||
        effectiveAction.type === "double_click" ||
        effectiveAction.type === "right_click" ||
        effectiveAction.type === "hover" ||
        effectiveAction.type === "drag" ||
        effectiveAction.type === "fill" ||
        effectiveAction.type === "select" ||
        effectiveAction.type === "check" ||
        effectiveAction.type === "uncheck" ||
        effectiveAction.type === "press" ||
        effectiveAction.type === "submit"
          ? effectiveAction.type
          : "click";
      await emitVisual({
        type: overlayType,
        label: buildSafeAgentActionLabel({
          type: effectiveAction.type,
          targetLabel: effectiveAction.redact ? undefined : target,
          key: effectiveAction.key,
          redact: effectiveAction.redact,
        }),
        x: centerX,
        y: centerY,
        ...(resolvedDragDest ? { toX: resolvedDragDest.destX, toY: resolvedDragDest.destY } : {}),
        ...(targetBox ? { box: targetBox } : {}),
        blind: effectiveAction.redact,
      });
    }

    switch (effectiveAction.type) {
      case "click":
        await runAgentInputAllowingDialog(() =>
          handle.click({
            timeout: timeoutMs,
            ...(effectiveAction.button ? { button: effectiveAction.button } : {}),
            ...(effectiveAction.modifiers?.length ? { modifiers: effectiveAction.modifiers } : {}),
          }),
        );
        break;
      case "double_click":
        await runAgentInputAllowingDialog(() =>
          handle.dblclick({
            timeout: timeoutMs,
            ...(effectiveAction.button ? { button: effectiveAction.button } : {}),
            ...(effectiveAction.modifiers?.length ? { modifiers: effectiveAction.modifiers } : {}),
          }),
        );
        break;
      case "hover":
        await runAgentInput(() => handle.hover({ timeout: timeoutMs }));
        break;
      case "right_click":
        await runAgentInput(() => handle.click({ timeout: timeoutMs, button: "right" }));
        break;
      case "check":
        await runAgentInput(() => applyCheckState(handle, true, timeoutMs));
        break;
      case "uncheck":
        await runAgentInput(() => applyCheckState(handle, false, timeoutMs));
        break;
      case "drag": {
        const box = targetBox ?? (await handle.boundingBox().catch(() => null));
        if (!box) {
          throw new HansonError(
            "ELEMENT_NOT_INTERACTABLE",
            "Drag source element is not visible in the current viewport",
            { origin: currentOrigin, actionType: "drag", reasonCode: "ELEMENT_HIDDEN" },
          );
        }
        const startX = box.x + box.width / 2;
        const startY = box.y + box.height / 2;
        const btn = effectiveAction.button ?? "left";
        const destX = resolvedDragDest!.destX;
        const destY = resolvedDragDest!.destY;
        await runAgentInput(async () => {
          await targetPage.mouse.move(startX, startY);
          await targetPage.mouse.down({ button: btn });
          await targetPage.mouse.move(destX, destY, {
            steps: effectiveAction.steps ?? 12,
          });
          await targetPage.mouse.up({ button: btn });
        });
        break;
      }
      case "copy":
        break;
      case "paste":
        await runAgentInput(async () => {
          await handle.click({ timeout: timeoutMs });
          if (isBlindClipboardPaste) {
            await markSecretFieldRedacted(targetPage, handle);
            await pasteBlindClipboardViaKeyboard(targetPage);
            await markSecretFieldRedacted(targetPage, handle);
          } else {
            await insertTextViaCdp(targetPage, effectiveAction.value ?? "");
          }
        });
        break;
      case "fill":
        await runAgentInput(() => handle.fill(effectiveAction.value ?? "", { timeout: timeoutMs }));
        break;
      case "select":
        await runAgentInput(() => handle.selectOption(effectiveAction.value ?? "", { timeout: timeoutMs }));
        break;
      case "press": {
        const pressKey = combineKeyWithModifiers(
          effectiveAction.key ?? effectiveAction.value ?? "Enter",
          effectiveAction.modifiers,
        );
        await runAgentInputAllowingDialog(() => handle.press(pressKey, { timeout: timeoutMs }));
        break;
      }
      case "submit": {
        const submitted = await runAgentInput(() =>
          handle.evaluate((element) => {
            if (element instanceof HTMLFormElement) {
              element.requestSubmit();
              return true;
            }
            const closestForm = element.closest("form");
            if (closestForm) {
              closestForm.requestSubmit();
              return true;
            }
            return false;
          }),
        );
        if (!submitted) {
          await runAgentInputAllowingDialog(() => handle.click({ timeout: timeoutMs }));
        }
        break;
      }
      case "upload_file": {
        uploadReceipt = await dispatchUploadAction({
          validationCtx: uploadValidationCtx,
          policy,
          targetPage,
          handle,
          currentOrigin,
          timeoutMs,
          approvedUploadByteCeiling,
          beforeDispatch,
          runAgentInput,
        });
        break;
      }
      case "capture_download": {
        const dlResult = await dispatchDownloadAction({
          tab,
          targetPage,
          policy,
          store,
          homeDir,
          handle,
          currentUrl,
          currentOrigin,
          effectiveAction,
          timeoutMs,
          destination,
          dashboardApprovalsUrl,
          approvalState: downloadApprovalState!,
          runAgentInput,
          complete,
        });
        if ("asyncDownloadId" in dlResult) {
          return {
            status: "executed",
            executed: true,
            url: currentUrl,
            origin: currentOrigin,
            message:
              "Async capture started on node disk. Poll read_staged_file(downloadId) until completed, then pass stagingPath to interact(type='upload_file').",
            downloadId: dlResult.asyncDownloadId,
            reasonCode,
          };
        }
        downloadReceipt = dlResult.downloadReceipt;
        break;
      }
      case "wait":
      case "scroll":
      case "wheel":
      case "dialog":
      case "print_to_pdf":
      case "fill_form":
      case "evaluate":
        break;
    }
  } catch (err) {
    if (isHansonError(err)) {
      if (err.code !== "UNKNOWN_OUTCOME") complete();
      else if (dispatch) {
        recordInterruption(store, tab, dispatch, currentOrigin, effectiveAction.type, reasonCode, "post_dispatch_timeout", startedAt);
      }
      throw await attachOpenPopupsToError({ error: err, tab, policy, targetPage, previousPopups });
    }
    const blocked = interceptor.getLastBlocked();
    if (blocked) {
      complete();
      const blockedError = new HansonError("ORIGIN_NOT_ALLOWED", "Interaction triggered a blocked origin request", {
        origin: blocked.origin,
        reasonCode: blocked.reasonCode,
      });
      throw await attachOpenPopupsToError({ error: blockedError, tab, policy, targetPage, previousPopups });
    }
    if (
      targetPage.isClosed() ||
      /disconnected|target closed|browser has been closed|timeout|intercepts? pointer events|not attached to the DOM/i.test(
        String(err),
      )
    ) {
      const errText = String(err);
      const isPreDispatchTimeout =
        !targetPage.isClosed() &&
        !/disconnected|browser has been closed|click action done|waiting for .*navigation|navigating to/i.test(errText) &&
        (!dispatch ||
          /waiting for (?:locator|selector|element)|intercepts? pointer events|element is not (?:visible|enabled|stable|attached)|retrying click action|outside of the viewport|not attached to the DOM/i.test(
            errText,
          ));
      const subcode = targetPage.isClosed()
        ? "target_closed"
        : /disconnected|browser has been closed/i.test(errText)
          ? "disconnected"
          : isPreDispatchTimeout
            ? "pre_dispatch_timeout"
            : "post_dispatch_timeout";
      const interruption = recordInterruption(
        store,
        tab,
        dispatch,
        currentOrigin,
        effectiveAction.type,
        largeFileApprovalConsumed || forceSecretPasteApproval ? "APPROVAL_CONSUMED" : reasonCode,
        subcode,
        startedAt,
      );
      if (isPreDispatchTimeout) {
        const preError = classifyPlaywrightInteractionError(err, currentOrigin, effectiveAction.type);
        throw await attachOpenPopupsToError({ error: preError, tab, policy, targetPage, previousPopups });
      }
      const unknownError = new HansonError(
        "UNKNOWN_OUTCOME",
        "The prior write was interrupted before confirmation. Inspect the live page state before deciding whether to retry.",
        {
          operationId: dispatch ?? null,
          origin: currentOrigin,
          action: effectiveAction.type,
          ...interruption,
        },
      );
      throw await attachOpenPopupsToError({ error: unknownError, tab, policy, targetPage, previousPopups });
    }
    complete();
    const classifiedError = classifyPlaywrightInteractionError(err, currentOrigin, effectiveAction.type);
    throw await attachOpenPopupsToError({ error: classifiedError, tab, policy, targetPage, previousPopups });
  }

  complete();
  // Re-verify the active page origin after the interaction completes.
  const finalUrl = targetPage.url();
  const finalOrigin = safeCanonicalOrigin(finalUrl);
  const postNav = policy.evaluateNavigation(clientId, profileId, finalUrl);
  if (!finalOrigin || !postNav.allowed) {
    await targetPage.goto("about:blank").catch(() => {});
    if (effectiveAction.popupIndex === undefined) {
      tab.lastHttpStatus = null;
    }
    const navError = new HansonError("ORIGIN_NOT_ALLOWED", "Interaction navigated to a disallowed origin", {
      origin: postNav.origin ?? finalOrigin,
      reasonCode: postNav.reasonCode,
    });
    throw await attachOpenPopupsToError({ error: navError, tab, policy, targetPage, previousPopups });
  }

  // If clicking a link or submitting navigated to a new document while an operator is watching,
  // re-plant the persistent cursor immediately on the new page so it never disappears across navigations.
  if (watched && finalUrl !== currentUrl && !targetPage.isClosed()) {
    await emitVisual({
      type: "navigate",
      label: buildSafeAgentActionLabel({ type: "navigate" }),
      skipArrivalWait: true,
    }).catch(() => {});
  }

  const openedPendingDialog = openedPendingDialogRef.current;
  const openPopups = openedPendingDialog ? [] : await summarizeOpenPopups(tab);
  const dialogReceipt =
    tab.lastHandledDialog !== null
      ? {
          action: tab.lastHandledDialog.action,
          handled: true,
          armed: false,
          dialogType: tab.lastHandledDialog.dialogType,
          message: tab.lastHandledDialog.message,
        }
      : undefined;
  tab.lastHandledDialog = null;

  const rawResult: InteractResult = {
    executed: true,
    status: "executed",
    ...(effectiveAction.approvalId ? { approvalId: effectiveAction.approvalId } : {}),
    url: finalUrl,
    origin: finalOrigin,
    reasonCode,
    message: openedPendingDialog
      ? `Opened native ${openedPendingDialog.dialogType} dialog ("${openedPendingDialog.message}"). Call interact(type: "dialog", dialogAction: "accept" | "dismiss") to handle it.`
      : copiedTextResult !== undefined
        ? copiedTextResult
        : downloadReceipt
          ? `Captured download '${downloadReceipt.filename}' (${downloadReceipt.bytes} bytes)`
          : uploadReceipt
            ? (() => {
                const count = uploadReceipt.totalFiles ?? uploadReceipt.files.length;
                return `Uploaded ${count} staged ${count === 1 ? "file" : "files"} via ${uploadReceipt.method}`;
              })()
            : effectiveAction.redact
              ? "Redacted interaction executed successfully"
              : "Interaction executed successfully",
    ...(downloadReceipt ? { downloadReceipt } : {}),
    ...(uploadReceipt ? { uploadReceipt } : {}),
    ...(dialogReceipt ? { dialogReceipt } : {}),
    ...(openPopups.length > 0 ? { openPopups } : {}),
  };

  if (uploadReceipt || downloadReceipt) {
    enforceCompactReceiptCeiling(rawResult);
  }

  return rawResult;
}
