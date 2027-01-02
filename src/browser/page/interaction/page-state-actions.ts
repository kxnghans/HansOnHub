import { assertRequestNotAborted } from "../../../core/recovery";
import { resolveRef } from "../../element-refs";
import {
  HansonError,
  type InteractResult,
  type ScrollReceipt,
} from "../../../contracts";
import { buildSafeAgentActionLabel } from "../agent-visual-overlay";
import { resetPageToBlank } from "../auth-observation";
import {
  clampInt,
  safeCanonicalOrigin,
  summarizeOpenPopups,
} from "../common";
import {
  classifyPlaywrightInteractionError,
  enforceInteractionPolicy,
  inspectPointHit,
  resolveInteractionTarget,
} from "../interaction-helpers";
import { matchesWaitUrlPattern, type PageActionContext } from "./types";
import {
  dispatchWheelWithSmoothing,
  inferScrollDirection,
  revealTargetForViewer,
  scrollWindowOrContainer,
} from "./visual-scroll";

function readScrollMetrics(target: Element | null, nearestAncestor = false): ScrollReceipt | null {
  if (target && !target.isConnected) return null;
  let container = target;
  if (nearestAncestor) {
    container = null;
    for (let node = target; node;) {
      const root = node.getRootNode();
      node = node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
      if (!node || node === document.scrollingElement) break;
      const style = getComputedStyle(node);
      if (
        (node.scrollHeight > node.clientHeight && /^(auto|scroll|hidden|overlay)$/.test(style.overflowY)) ||
        (node.scrollWidth > node.clientWidth && /^(auto|scroll|hidden|overlay)$/.test(style.overflowX))
      ) {
        container = node;
        break;
      }
    }
  }
  const root = document.scrollingElement ?? document.documentElement;
  const scrollX = Math.round(container?.scrollLeft ?? window.scrollX);
  const scrollY = Math.round(container?.scrollTop ?? window.scrollY);
  const scrollWidth = container?.scrollWidth ?? root.scrollWidth;
  const scrollHeight = container?.scrollHeight ?? root.scrollHeight;
  const viewportWidth = container?.clientWidth ?? root.clientWidth;
  const viewportHeight = container?.clientHeight ?? root.clientHeight;
  return {
    scope: container ? "container" : "viewport",
    scrollX,
    scrollY,
    scrollWidth,
    scrollHeight,
    viewportWidth,
    viewportHeight,
    atTop: scrollY <= 2,
    atBottom: scrollY + viewportHeight >= scrollHeight - 2,
  };
}

/** Page-level `wait` primitive (timeMs, url, text, textGone, selector/@ref with waitState, or load/networkidle). */
export async function executeWaitInteraction(ctx: PageActionContext): Promise<InteractResult> {
  const { params, targetPage, pageUrl, pageOrigin, timeoutMs, emitVisual } = ctx;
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

  const hasSelector = action.selector.trim().length > 0;
  const waitText = (action.text ?? action.value ?? "").trim();
  const hasText = waitText.length > 0;
  const waitTextGone = (action.textGone ?? "").trim();
  const hasTextGone = waitTextGone.length > 0;
  const waitUrl = (action.url ?? "").trim();
  const hasUrl = waitUrl.length > 0;
  const hasTimeMs = typeof action.timeMs === "number" && Number.isFinite(action.timeMs);
  const waitState = action.waitState ?? "visible";

  await emitVisual({
    type: "wait",
    label: buildSafeAgentActionLabel({ type: "wait" }),
  });

  try {
    if (hasTimeMs) {
      const ms = clampInt(action.timeMs, 50, 30_000, 500);
      await new Promise((resolve) => setTimeout(resolve, ms));
    } else if (hasUrl) {
      if (!matchesWaitUrlPattern(targetPage.url(), waitUrl)) {
        if (typeof targetPage.waitForURL === "function") {
          await targetPage.waitForURL((u) => matchesWaitUrlPattern(u.toString(), waitUrl), {
            timeout: timeoutMs,
          });
        } else {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline && !matchesWaitUrlPattern(targetPage.url(), waitUrl)) {
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          if (!matchesWaitUrlPattern(targetPage.url(), waitUrl)) {
            throw new Error("Timeout waiting for URL pattern");
          }
        }
      }
    } else if (hasTextGone) {
      await targetPage
        .getByText(waitTextGone)
        .first()
        .waitFor({ state: "hidden", timeout: timeoutMs });
    } else if (hasSelector) {
      const sel = action.selector.trim();
      if (/^@e[0-9]+$/.test(sel)) {
        if (waitState === "hidden" || waitState === "detached") {
          const resolved = await resolveRef(targetPage, sel);
          const stillVisible = await resolved.handle.isVisible().catch(() => false);
          if (stillVisible) {
            await resolved.handle.waitForElementState("hidden", { timeout: timeoutMs });
          }
        } else {
          const resolved = await resolveInteractionTarget(targetPage, sel, "wait", timeoutMs);
          if (waitState === "visible") {
            await resolved.handle.waitForElementState("visible", { timeout: timeoutMs });
          }
        }
      } else {
        await targetPage
          .locator(sel)
          .first()
          .waitFor({ state: waitState, timeout: timeoutMs });
      }
    } else if (hasText) {
      await targetPage
        .getByText(waitText)
        .first()
        .waitFor({
          state: waitState === "hidden" || waitState === "detached" ? "hidden" : "visible",
          timeout: timeoutMs,
        });
    } else {
      // Default to "load" rather than "networkidle" so streaming SPAs (Gemini, mail apps)
      // don't hang until timeout and report a misleading SELECTOR_TIMEOUT.
      await targetPage.waitForLoadState(action.waitUntil ?? "load", {
        timeout: timeoutMs,
      });
    }
  } catch (err) {
    if (!hasSelector && !hasText && !hasTextGone && !hasUrl && !hasTimeMs) {
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        `Timed out waiting for page state (${action.waitUntil ?? "load"}). Pass selector, text, textGone, url, or timeMs to wait for a specific condition.`,
        { origin: pageOrigin, actionType: "wait", reasonCode: "WAIT_TIMEOUT" },
      );
    }
    if (hasUrl) {
      throw new HansonError(
        "ELEMENT_NOT_INTERACTABLE",
        "Timed out waiting for page URL condition",
        { origin: pageOrigin, actionType: "wait", reasonCode: "WAIT_TIMEOUT" },
      );
    }
    throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
  }

  const finalUrl = targetPage.url();
  const finalOrigin = safeCanonicalOrigin(finalUrl);
  if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
    await resetPageToBlank(targetPage);
    throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during wait", {
      origin: finalOrigin,
    });
  }

  const openPopups = await summarizeOpenPopups(tab);
  return {
    executed: true,
    status: "executed",
    url: finalUrl,
    origin: finalOrigin,
    reasonCode,
    message: "Wait condition satisfied",
    ...(openPopups.length > 0 ? { openPopups } : {}),
  };
}

export async function executeScrollInteraction(ctx: PageActionContext): Promise<InteractResult> {
  const { params, targetPage: page, pageUrl, pageOrigin, timeoutMs, emitVisual } = ctx;
  const { tab, policy, store, action, dashboardBaseUrl, beforeDispatch } = params;
  const { clientId, profileId } = tab;
  const wheel = action.type === "wheel";
  const selector = action.selector.trim();
  const container = action.containerRef ?? action.containerSelector;
  const target = container ?? selector;
  const hasCoords = action.x !== undefined || action.y !== undefined;
  if (
    (action.containerRef && action.containerSelector) ||
    (container && selector) ||
    (wheel && hasCoords && (target || action.x === undefined || action.y === undefined))
  ) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Choose one scroll target. For wheel, use a target or provide both x and y.",
    );
  }
  const canRead = (url: string) => policy.evaluateNavigation(clientId, profileId, url).allowed;
  if (!canRead(pageUrl)) {
    throw new HansonError("ORIGIN_NOT_ALLOWED", "The active page is not authorized for scrolling.");
  }
  if (wheel && hasCoords) {
    const hit = await inspectPointHit(page, action.x!, action.y!);
    if (hit.outOfBounds) {
      throw new HansonError(
        "VALIDATION_ERROR",
        `Pointer coordinates (${action.x}, ${action.y}) are outside active viewport bounds (${hit.viewportWidth}x${hit.viewportHeight})`,
        { reasonCode: "COORDINATES_OUT_OF_BOUNDS", x: action.x!, y: action.y! },
      );
    }
  }

  const resolved = target
    ? await resolveInteractionTarget(page, target, action.type, timeoutMs, canRead)
    : undefined;
  const handle = resolved?.handle;
  const reveal = Boolean(handle && !wheel && !container);
  try {
    const targetUrl = resolved?.targetUrl ?? pageUrl;
    if (safeCanonicalOrigin(targetUrl) !== pageOrigin || !canRead(targetUrl)) {
      throw new HansonError("ORIGIN_NOT_ALLOWED", "The scroll target must be in an authorized same-origin document.");
    }
    await beforeDispatch?.(page);
    const { reasonCode } = enforceInteractionPolicy({
      policy,
      store,
      clientId,
      profileId,
      currentUrl: targetUrl,
      currentOrigin: pageOrigin,
      action,
      dashboardBaseUrl,
    });
    const isWatched = params.isWatched?.() === true;
    const visualDirection = inferScrollDirection({
      direction: action.direction,
      deltaX: action.deltaX,
      deltaY: action.deltaY,
    });
    const scrollBox =
      handle && typeof handle.boundingBox === "function"
        ? await handle.boundingBox().catch(() => null)
        : null;
    const visualX =
      wheel && hasCoords
        ? action.x
        : scrollBox
          ? Math.round(scrollBox.x + scrollBox.width / 2)
          : undefined;
    const visualY =
      wheel && hasCoords
        ? action.y
        : scrollBox
          ? Math.round(scrollBox.y + scrollBox.height / 2)
          : undefined;
    await emitVisual({
      type: wheel ? "wheel" : "scroll",
      label: buildSafeAgentActionLabel({
        type: wheel ? "wheel" : "scroll",
        direction: visualDirection,
      }),
      ...(visualX !== undefined && visualY !== undefined ? { x: visualX, y: visualY } : {}),
      ...(visualDirection ? { scrollDirection: visualDirection } : {}),
    });

    const run = async () => {
      assertRequestNotAborted(action.type);
      if (wheel) {
        if (handle) {
          // Playwright checks the hit target and scrolls it into view before moving the pointer.
          if (isWatched) {
            await revealTargetForViewer(handle, timeoutMs, true);
          }
          await handle.hover({ timeout: timeoutMs });
          await beforeDispatch?.(page);
          if (!(await handle.evaluate((el) => el.isConnected).catch(() => false))) {
            throw new HansonError("ELEMENT_NOT_INTERACTABLE", "The wheel target detached before dispatch.", {
              reasonCode: "ELEMENT_DETACHED",
            });
          }
        } else if (hasCoords) {
          await page.mouse.move(action.x!, action.y!);
        }
        await dispatchWheelWithSmoothing(page, action.deltaX ?? 0, action.deltaY ?? 0, isWatched);
      } else if (reveal) {
        await revealTargetForViewer(handle!, timeoutMs, isWatched);
      } else {
        await scrollWindowOrContainer(
          page,
          handle,
          { direction: action.direction, deltaX: action.deltaX ?? 0, deltaY: action.deltaY },
          isWatched,
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    };
    try {
      await (tab.humanActivity ? tab.humanActivity.runAsAgent(run) : run());
    } catch (err) {
      throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
    }
    const finalUrl = page.url();
    const finalOrigin = safeCanonicalOrigin(finalUrl);
    if (!finalOrigin || !canRead(finalUrl)) {
      await resetPageToBlank(page);
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during scrolling", {
        origin: finalOrigin,
      });
    }
    const receipt =
      finalUrl === pageUrl
        ? await (handle ? handle.evaluate(readScrollMetrics, reveal) : page.evaluate(readScrollMetrics, null)).catch(
            () => null,
          )
        : null;
    return {
      executed: true,
      status: "executed",
      url: finalUrl,
      origin: finalOrigin,
      reasonCode,
      message: wheel
        ? `Dispatched wheel (${action.deltaX ?? 0}, ${action.deltaY ?? 0})`
        : receipt
          ? `Scrolled to y=${receipt.scrollY}/${receipt.scrollHeight}`
          : "Scroll completed",
      ...(receipt ? { scrollReceipt: receipt } : {}),
    };
  } finally {
    if (handle && !target.startsWith("@e")) await handle.dispose().catch(() => {});
  }
}

/** Page-level native JS `dialog` primitive (handles pending alert/confirm/prompt or arms next dialog). */
export async function executeDialogInteraction(ctx: PageActionContext): Promise<InteractResult> {
  const { params, pageUrl, pageOrigin } = ctx;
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

  const dialogAction: "accept" | "dismiss" =
    action.dialogAction ?? (action.value?.trim().toLowerCase() === "dismiss" ? "dismiss" : "accept");
  const promptText =
    action.promptText !== undefined
      ? action.promptText
      : action.dialogAction !== undefined
        ? action.value
        : undefined;

  if (tab.pendingDialog) {
    assertRequestNotAborted("dialog");
    const dialog = tab.pendingDialog;
    tab.pendingDialog = null;
    const dialogType = dialog.type();
    const dialogMessage = dialog.message().slice(0, 240);
    if (dialogAction === "accept") {
      await dialog.accept(promptText);
    } else {
      await dialog.dismiss();
    }
    tab.lastHandledDialog = { dialogType, message: dialogMessage, action: dialogAction };

    return {
      executed: true,
      status: "executed",
      ...(action.approvalId ? { approvalId: action.approvalId } : {}),
      url: pageUrl,
      origin: pageOrigin,
      reasonCode,
      message: `Handled active ${dialogType} dialog (${dialogAction})`,
      dialogReceipt: {
        action: dialogAction,
        handled: true,
        armed: false,
        dialogType,
        message: dialogMessage,
      },
    };
  }

  assertRequestNotAborted("dialog");
  tab.armedDialog = { action: dialogAction, promptText, origin: pageOrigin };
  return {
    executed: true,
    status: "executed",
    ...(action.approvalId ? { approvalId: action.approvalId } : {}),
    url: pageUrl,
    origin: pageOrigin,
    reasonCode,
    message: `Armed next-dialog handler (${dialogAction})`,
    dialogReceipt: {
      action: dialogAction,
      handled: false,
      armed: true,
    },
  };
}
