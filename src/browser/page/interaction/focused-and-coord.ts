import { assertRequestNotAborted } from "../../../core/recovery";
import { HansonError, type InteractResult } from "../../../contracts";
import { buildSafeAgentActionLabel } from "../agent-visual-overlay";
import { resetPageToBlank } from "../auth-observation";
import {
  DELETE_ACTION_PATTERN,
  PAYMENT_SUBMIT_PATTERN,
  detectSensitiveActionCategory,
  safeCanonicalOrigin,
  summarizeActionTarget,
  summarizeOpenPopups,
  type TargetHandle,
} from "../common";
import {
  classifyPlaywrightInteractionError,
  enforceInteractionPolicy,
  inspectPointHit,
} from "../interaction-helpers";
import { applyCheckState, resolveDragDestination } from "./dom-actions";
import { consumedApproval } from "./outcome";
import {
  buildSecretTargetError,
  insertTextViaCdp,
  inspectInPageCopyOrActive,
  isActivationKey,
  isEnterSubmitKey,
  isSafeSecretFieldNavKey,
  markSecretFieldRedacted,
  pasteBlindClipboardViaKeyboard,
  resolveBlindSecretPasteGate,
} from "./secret-guards";
import {
  MAX_COPY_CHARS,
  MAX_PASTE_CHARS,
  combineKeyWithModifiers,
  runWithHeldModifiers,
  type PageActionContext,
} from "./types";

function makeRunAgentInput(ctx: PageActionContext) {
  return <T>(fn: () => Promise<T>): Promise<T> => {
    assertRequestNotAborted("browser input");
    return ctx.params.tab.humanActivity ? ctx.params.tab.humanActivity.runAsAgent(fn) : fn();
  };
}

/** Selector-optional page-level `press` (inspects `document.activeElement` for submit/secret gating). */
export async function executeFocusedPress(ctx: PageActionContext): Promise<InteractResult> {
  const { params, targetPage, pageUrl, pageOrigin, emitVisual } = ctx;
  const { tab, policy, store, action, dashboardBaseUrl, beforeDispatch } = params;
  const { clientId, profileId } = tab;
  const runAgentInput = makeRunAgentInput(ctx);

  const rawKey = action.key ?? action.value ?? "Enter";
  const key = combineKeyWithModifiers(rawKey, action.modifiers);
  const activeInfo = await inspectInPageCopyOrActive(targetPage, "check_active", MAX_COPY_CHARS);
  if (activeInfo.isPaymentFrame) {
    throw buildSecretTargetError(true, pageOrigin, "press");
  }
  if (activeInfo.blockedSecret && !isSafeSecretFieldNavKey(rawKey, action.modifiers)) {
    throw buildSecretTargetError(false, pageOrigin, "press");
  }
  const implicitSubmit =
    (isEnterSubmitKey(rawKey) && (activeInfo.implicitSubmit || PAYMENT_SUBMIT_PATTERN.test(activeInfo.label))) ||
    (isActivationKey(rawKey) && DELETE_ACTION_PATTERN.test(activeInfo.activationLabel ?? ""));
  const sensitiveCategory = detectSensitiveActionCategory("press", activeInfo.label);
  await beforeDispatch?.(targetPage);
  const { reasonCode } = enforceInteractionPolicy({
    policy,
    store,
    clientId,
    profileId,
    currentUrl: pageUrl,
    currentOrigin: pageOrigin,
    action,
    dashboardBaseUrl,
    actionCategory: sensitiveCategory ?? (implicitSubmit ? "submit" : undefined),
  });
  await emitVisual({
    type: "press",
    label: buildSafeAgentActionLabel({ type: "press", key }),
  });
  const dispatch = store?.recovery?.begin(profileId, clientId, pageOrigin, {
    ask: consumedApproval(reasonCode),
    tabId: tab.tabId,
    action: "press",
    targetSummary: summarizeActionTarget(action),
  });
  const complete = () => {
    if (dispatch) store?.recovery?.finish(profileId, dispatch);
  };
  try {
    assertRequestNotAborted("press");
    await runAgentInput(() => targetPage.keyboard.press(key));
    complete();
  } catch (err) {
    complete();
    throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
  }
  const finalUrl = targetPage.url();
  const finalOrigin = safeCanonicalOrigin(finalUrl);
  if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
    await resetPageToBlank(targetPage);
    throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during press", {
      origin: finalOrigin,
    });
  }
  const openPopups = await summarizeOpenPopups(tab);
  return {
    executed: true,
    status: "executed",
    ...(action.approvalId ? { approvalId: action.approvalId } : {}),
    url: finalUrl,
    origin: finalOrigin,
    reasonCode,
    message: `Pressed key '${key}'`,
    ...(openPopups.length > 0 ? { openPopups } : {}),
  };
}

/** Page-level / focused `copy` (strictly in-page DOM selection or non-secret input value; NEVER host OS clipboard). */
export async function executeFocusedCopy(ctx: PageActionContext): Promise<InteractResult> {
  const { params, targetPage, pageUrl, pageOrigin } = ctx;
  const { tab, policy, store, action, dashboardBaseUrl } = params;
  const { clientId, profileId } = tab;

  const { reasonCode } = enforceInteractionPolicy({
    policy,
    store,
    clientId,
    profileId,
    currentUrl: pageUrl,
    currentOrigin: pageOrigin,
    action,
    dashboardBaseUrl,
  });
  const outcome = await inspectInPageCopyOrActive(targetPage, "copy", MAX_COPY_CHARS);
  if (outcome.blockedSecret) {
    throw buildSecretTargetError(outcome.isPaymentFrame, pageOrigin, "copy");
  }
  return {
    executed: true,
    status: "executed",
    url: pageUrl,
    origin: pageOrigin,
    reasonCode,
    message: outcome.text.slice(0, MAX_COPY_CHARS),
  };
}

/**
 * Page-level / focused `paste`:
 * - When `value` is provided: inserts text via CDP `Input.insertText` (strictly refuses secret/payment targets).
 * - When `value` is omitted: blind host OS-clipboard paste (`Meta+v` / `Control+v`, zero LLM exposure);
 *   refuses payment frames and governs secret/password targets via `Secrets & sign-in` (`block`/`ask`/`allow`).
 */
export async function executeFocusedPaste(ctx: PageActionContext): Promise<InteractResult> {
  const { params, targetPage, pageUrl, pageOrigin } = ctx;
  const { tab, policy, store, action, dashboardBaseUrl, beforeDispatch } = params;
  const { clientId, profileId } = tab;
  const runAgentInput = makeRunAgentInput(ctx);

  const isBlindClipboard = action.value === undefined;
  const pasteText = action.value ?? "";
  if (!isBlindClipboard && pasteText.length > MAX_PASTE_CHARS) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Paste text exceeds maximum length (${MAX_PASTE_CHARS} chars)`,
      { reasonCode: "PASTE_TOO_LARGE", maxChars: MAX_PASTE_CHARS },
    );
  }
  const activeInfo = await inspectInPageCopyOrActive(targetPage, "check_active", MAX_COPY_CHARS);
  if (activeInfo.isPaymentFrame) {
    throw buildSecretTargetError(true, pageOrigin, "paste");
  }
  let forceSecretPasteApproval = false;
  if (isBlindClipboard) {
    // Host OS clipboard may hold credentials/tokens: ALWAYS govern via `Secrets & sign-in`
    // and always tag the pasted element redacted, even on non-password inputs.
    const gate = resolveBlindSecretPasteGate(policy, clientId, profileId, pageOrigin);
    if (gate === "block") {
      throw buildSecretTargetError(false, pageOrigin, "paste");
    }
    forceSecretPasteApproval = gate === "ask";
  } else if (activeInfo.blockedSecret) {
    throw buildSecretTargetError(false, pageOrigin, "paste");
  }
  const sensitiveCategory = detectSensitiveActionCategory("paste", activeInfo.label);
  await beforeDispatch?.(targetPage);
  const { reasonCode } = enforceInteractionPolicy({
    policy,
    store,
    clientId,
    profileId,
    currentUrl: pageUrl,
    currentOrigin: pageOrigin,
    action: { ...action, redact: true },
    dashboardBaseUrl,
    actionCategory: sensitiveCategory,
    ...(forceSecretPasteApproval
      ? {
          forceApproval: true,
          forceApprovalReasonCode: "AGENT_SECRETS_CONSENT_REQUIRED",
          forceApprovalSummary: activeInfo.blockedSecret
            ? "Blind clipboard paste into secret field"
            : "Blind clipboard paste from host clipboard",
        }
      : {}),
  });
  const dispatch = store?.recovery?.begin(profileId, clientId, pageOrigin, {
    ask: consumedApproval(reasonCode),
    tabId: tab.tabId,
    action: "paste",
    targetSummary: summarizeActionTarget(action),
  });
  const complete = () => {
    if (dispatch) store?.recovery?.finish(profileId, dispatch);
  };
  try {
    assertRequestNotAborted("paste");
    await runAgentInput(async () => {
      if (isBlindClipboard) {
        await markSecretFieldRedacted(targetPage);
        await pasteBlindClipboardViaKeyboard(targetPage);
        await markSecretFieldRedacted(targetPage);
      } else {
        await insertTextViaCdp(targetPage, pasteText);
      }
    });
    complete();
  } catch (err) {
    complete();
    throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
  }
  const finalUrl = targetPage.url();
  const finalOrigin = safeCanonicalOrigin(finalUrl);
  if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
    await resetPageToBlank(targetPage);
    throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during paste", {
      origin: finalOrigin,
    });
  }
  return {
    executed: true,
    status: "executed",
    ...(action.approvalId ? { approvalId: action.approvalId } : {}),
    url: finalUrl,
    origin: finalOrigin,
    reasonCode,
    message: isBlindClipboard
      ? "Pasted host clipboard blindly into active element"
      : "Pasted text into active element",
  };
}

/** Coordinate-scoped pointer actions with mandatory server-side `elementFromPoint(x, y)` hit-testing. */
export async function executeCoordinateAction(ctx: PageActionContext): Promise<InteractResult> {
  const { params, targetPage, pageUrl, pageOrigin, timeoutMs, emitVisual } = ctx;
  const { tab, policy, store, action, dashboardBaseUrl, beforeDispatch } = params;
  const { clientId, profileId } = tab;
  const runAgentInput = makeRunAgentInput(ctx);

  const px = action.x!;
  const py = action.y!;
  const hit = await inspectPointHit(targetPage, px, py);
  if (hit.outOfBounds) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Pointer coordinates (${px}, ${py}) are outside active viewport bounds (${hit.viewportWidth}x${hit.viewportHeight})`,
      { reasonCode: "COORDINATES_OUT_OF_BOUNDS", x: px, y: py },
    );
  }
  const isCoordBlindPaste = action.type === "paste" && action.value === undefined;
  let forceCoordSecretPasteApproval = false;
  if (hit.isPaymentFrame && action.type !== "hover") {
    throw buildSecretTargetError(true, pageOrigin, action.type);
  }
  if (isCoordBlindPaste) {
    const gate = resolveBlindSecretPasteGate(policy, clientId, profileId, pageOrigin);
    if (gate === "block") {
      throw buildSecretTargetError(false, pageOrigin, action.type);
    }
    forceCoordSecretPasteApproval = gate === "ask";
  } else if (hit.blockedSecret && action.type !== "hover") {
    throw buildSecretTargetError(hit.isPaymentFrame, pageOrigin, action.type);
  }
  if (action.type === "paste" && !isCoordBlindPaste && (action.value ?? "").length > MAX_PASTE_CHARS) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Paste text exceeds maximum length (${MAX_PASTE_CHARS} chars)`,
      { reasonCode: "PASTE_TOO_LARGE", maxChars: MAX_PASTE_CHARS },
    );
  }
  let coordCheckHandle: TargetHandle | null = null;
  if (action.type === "check" || action.type === "uncheck") {
    if (typeof targetPage.evaluateHandle === "function") {
      const pointJsHandle = await targetPage
        .evaluateHandle(
          ({ x, y }) => {
            const el = document.elementFromPoint(x, y);
            if (!el) return null;
            return (
              el.closest('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [role="switch"]') ??
              el
            );
          },
          { x: px, y: py },
        )
        .catch(() => null);
      coordCheckHandle = (pointJsHandle?.asElement() as TargetHandle | null) ?? null;
      if (!coordCheckHandle && pointJsHandle) {
        await pointJsHandle.dispose().catch(() => {});
      }
    }
    if (!coordCheckHandle) {
      throw new HansonError(
        "ELEMENT_NOT_INTERACTABLE",
        `No toggleable element found at coordinates (${px}, ${py})`,
        { origin: pageOrigin, actionType: action.type, reasonCode: "ELEMENT_NOT_INTERACTABLE" },
      );
    }
  }
  let dragDest: { destX: number; destY: number; box?: { x: number; y: number; width: number; height: number } } | null = null;
  try {
    if (action.type === "drag") {
      dragDest = await resolveDragDestination({
        page: targetPage,
        action,
        timeoutMs,
        pageOrigin,
        policy,
        clientId,
        profileId,
      });
    }

    const sensitiveCategory = detectSensitiveActionCategory(action.type, hit.label);
    const shouldEscalateSubmit =
      (action.type === "click" || action.type === "double_click") &&
      (hit.implicitSubmit || hit.paymentSubmit || DELETE_ACTION_PATTERN.test(hit.activationLabel ?? ""));
    await beforeDispatch?.(targetPage);
    const { reasonCode } = enforceInteractionPolicy({
      policy,
      store,
      clientId,
      profileId,
      currentUrl: pageUrl,
      currentOrigin: pageOrigin,
      action: action.type === "paste" ? { ...action, redact: true } : action,
      dashboardBaseUrl,
      actionCategory: sensitiveCategory ?? (shouldEscalateSubmit ? "submit" : undefined),
      ...(forceCoordSecretPasteApproval
        ? {
            forceApproval: true,
            forceApprovalReasonCode: "AGENT_SECRETS_CONSENT_REQUIRED",
            forceApprovalSummary: hit.blockedSecret
              ? "Blind clipboard paste into secret field"
              : "Blind clipboard paste from host clipboard",
          }
        : {}),
    });

    if (action.type === "copy") {
      const copied = await inspectInPageCopyOrActive(targetPage, "copy", MAX_COPY_CHARS);
      if (copied.blockedSecret) {
        throw buildSecretTargetError(copied.isPaymentFrame, pageOrigin, "copy");
      }
      return {
        executed: true,
        status: "executed",
        url: pageUrl,
        origin: pageOrigin,
        reasonCode,
        message: copied.text.slice(0, MAX_COPY_CHARS),
      };
    }

    if (action.type === "paste") {
      const pasteText = action.value ?? "";
      const dispatch = store?.recovery?.begin(profileId, clientId, pageOrigin, {
        ask: consumedApproval(reasonCode),
        tabId: tab.tabId,
        action: "paste",
        targetSummary: summarizeActionTarget({ ...action, redact: true }),
      });
      const complete = () => {
        if (dispatch) store?.recovery?.finish(profileId, dispatch);
      };
      try {
        assertRequestNotAborted("paste");
        await runAgentInput(async () => {
          await targetPage.mouse.click(px, py);
          if (isCoordBlindPaste) {
            await markSecretFieldRedacted(targetPage);
            await pasteBlindClipboardViaKeyboard(targetPage);
            await markSecretFieldRedacted(targetPage);
          } else {
            await insertTextViaCdp(targetPage, pasteText);
          }
        });
        complete();
      } catch (err) {
        complete();
        throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
      }
      const finalUrl = targetPage.url();
      const finalOrigin = safeCanonicalOrigin(finalUrl);
      if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
        await resetPageToBlank(targetPage);
        throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during paste", {
          origin: finalOrigin,
        });
      }
      return {
        executed: true,
        status: "executed",
        ...(action.approvalId ? { approvalId: action.approvalId } : {}),
        url: finalUrl,
        origin: finalOrigin,
        reasonCode,
        message: isCoordBlindPaste
          ? "Pasted host clipboard blindly at coordinates"
          : "Pasted text at coordinates",
      };
    }

    const isReadOnlyPointer = action.type === "hover";
    const dispatch = isReadOnlyPointer
      ? undefined
      : store?.recovery?.begin(profileId, clientId, pageOrigin, {
          ask: consumedApproval(reasonCode),
          tabId: tab.tabId,
          action: action.type,
          targetSummary: summarizeActionTarget(action),
        });
    const complete = () => {
      if (dispatch) store?.recovery?.finish(profileId, dispatch);
    };
    try {
      assertRequestNotAborted(action.type);
      await emitVisual({
        type:
          action.type === "hover" ||
          action.type === "click" ||
          action.type === "double_click" ||
          action.type === "right_click" ||
          action.type === "drag" ||
          action.type === "check" ||
          action.type === "uncheck"
            ? action.type
            : "click",
        label: buildSafeAgentActionLabel({ type: action.type }),
        x: px,
        y: py,
        ...(dragDest ? { toX: dragDest.destX, toY: dragDest.destY } : {}),
      });
      await runAgentInput(async () => {
        switch (action.type) {
          case "hover":
            await targetPage.mouse.move(px, py);
            break;
          case "click":
            await runWithHeldModifiers(targetPage, action.modifiers, () =>
              targetPage.mouse.click(px, py, { button: action.button ?? "left", clickCount: 1 }),
            );
            break;
          case "double_click":
            await runWithHeldModifiers(targetPage, action.modifiers, () =>
              targetPage.mouse.click(px, py, { button: action.button ?? "left", clickCount: 2 }),
            );
            break;
          case "right_click":
            await targetPage.mouse.click(px, py, { button: "right", clickCount: 1 });
            break;
          case "check":
            await applyCheckState(coordCheckHandle!, true, timeoutMs);
            break;
          case "uncheck":
            await applyCheckState(coordCheckHandle!, false, timeoutMs);
            break;
          case "drag": {
            const btn = action.button ?? "left";
            const destX = dragDest!.destX;
            const destY = dragDest!.destY;
            await targetPage.mouse.move(px, py);
            await targetPage.mouse.down({ button: btn });
            await targetPage.mouse.move(destX, destY, { steps: action.steps ?? 12 });
            await targetPage.mouse.up({ button: btn });
            break;
          }
        }
      });
      complete();
    } catch (err) {
      complete();
      throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
    }

    const finalUrl = targetPage.url();
    const finalOrigin = safeCanonicalOrigin(finalUrl);
    if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
      await resetPageToBlank(targetPage);
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Interaction navigated to a disallowed origin", {
        origin: finalOrigin,
      });
    }
    if (params.isWatched?.() === true && finalUrl !== pageUrl && !targetPage.isClosed()) {
      await emitVisual({
        type: "navigate",
        label: buildSafeAgentActionLabel({ type: "navigate" }),
        skipArrivalWait: true,
      }).catch(() => {});
    }
    const openPopups = await summarizeOpenPopups(tab);
    return {
      executed: true,
      status: "executed",
      ...(action.approvalId ? { approvalId: action.approvalId } : {}),
      url: finalUrl,
      origin: finalOrigin,
      reasonCode,
      message: `${action.type} executed at (${px}, ${py})`,
      ...(openPopups.length > 0 ? { openPopups } : {}),
    };
  } finally {
    if (coordCheckHandle) {
      await coordCheckHandle.dispose().catch(() => {});
    }
  }
}
