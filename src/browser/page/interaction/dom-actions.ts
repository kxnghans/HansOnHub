import type { Page } from "playwright-core";
import {
  HansonError,
  type InteractAction,
  type IPolicyEvaluator,
} from "../../../contracts";
import { safeCanonicalOrigin, type TargetHandle } from "../common";
import {
  inspectPointHit,
  resolveInteractionTarget,
  resolveTextTarget,
} from "../interaction-helpers";
import { buildSecretTargetError, inspectInPageCopyOrActive } from "./secret-guards";
import { MAX_COPY_CHARS } from "./types";

export async function resolveDragDestination(params: {
  page: Page;
  action: InteractAction;
  timeoutMs: number;
  pageOrigin: string;
  policy: IPolicyEvaluator;
  clientId: string;
  profileId: string;
}): Promise<{ destX: number; destY: number; box?: { x: number; y: number; width: number; height: number } }> {
  const { page, action, timeoutMs, pageOrigin, policy, clientId, profileId } = params;
  const toRef = action.toRef?.trim();
  const toSelector = action.toSelector?.trim();
  const toText = action.toText?.trim();

  if (toRef || toSelector || toText) {
    const resolved = toText
      ? await resolveTextTarget(page, toText, "drag")
      : await resolveInteractionTarget(
          page,
          toRef ?? toSelector!,
          "drag",
          timeoutMs,
          (url) => policy.evaluateNavigation(clientId, profileId, url).allowed,
        );
    try {
      const destOrigin = safeCanonicalOrigin(resolved.targetUrl);
      if (!destOrigin || !policy.evaluateNavigation(clientId, profileId, resolved.targetUrl).allowed) {
        throw new HansonError("ORIGIN_NOT_ALLOWED", "Drag destination frame is not allowed by policy", {
          origin: destOrigin,
          actionType: "drag",
        });
      }
      const secCheck = await inspectInPageCopyOrActive(page, "check_active", MAX_COPY_CHARS, resolved.handle);
      if (secCheck.blockedSecret) {
        throw buildSecretTargetError(secCheck.isPaymentFrame, destOrigin, "drag");
      }
      await resolved.handle.scrollIntoViewIfNeeded().catch(() => {});
      const box = await resolved.handle.boundingBox().catch(() => null);
      if (!box || box.width <= 0 || box.height <= 0) {
        throw new HansonError(
          "ELEMENT_NOT_INTERACTABLE",
          "Drag destination element is not visible in the current viewport",
          { origin: destOrigin, actionType: "drag", reasonCode: "ELEMENT_HIDDEN" },
        );
      }
      return {
        destX: Math.round(box.x + box.width / 2),
        destY: Math.round(box.y + box.height / 2),
        box,
      };
    } finally {
      if (!toRef) {
        await resolved.handle.dispose().catch(() => {});
      }
    }
  }

  if (action.toX === undefined || action.toY === undefined) {
    throw new HansonError(
      "VALIDATION_ERROR",
      'Action "drag" requires destination coordinates (toX, toY) or a destination target (toRef, toSelector, or toText)',
    );
  }
  const dropHit = await inspectPointHit(page, action.toX, action.toY);
  if (dropHit.outOfBounds) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Drag destination (${action.toX}, ${action.toY}) is outside active viewport bounds (${dropHit.viewportWidth}x${dropHit.viewportHeight})`,
      { reasonCode: "COORDINATES_OUT_OF_BOUNDS", x: action.toX, y: action.toY },
    );
  }
  if (dropHit.blockedSecret) {
    throw buildSecretTargetError(dropHit.isPaymentFrame, pageOrigin, "drag");
  }
  return { destX: action.toX, destY: action.toY };
}

export async function applyCheckState(
  handle: TargetHandle,
  desiredChecked: boolean,
  timeoutMs: number,
): Promise<void> {
  const kind = await handle
    .evaluate((el) => {
      if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
        // Playwright considers a clipped 1px input visible, but its center cannot receive a click.
        const rect = el.getBoundingClientRect();
        const clipped = rect.width <= 1 || rect.height <= 1 || getComputedStyle(el).pointerEvents === "none";
        const labelIndex = clipped
          ? Array.from(el.labels ?? []).findIndex((label) => {
              const style = getComputedStyle(label);
              return (
                label.control === el &&
                label.getClientRects().length > 0 &&
                style.visibility === "visible" &&
                style.pointerEvents !== "none" &&
                !label.querySelector("a,button,select,textarea,[role=button],[contenteditable=true]") &&
                Array.from(label.querySelectorAll("input")).every((input) => input === el)
              );
            })
          : -1;
        return {
          native: true,
          checked: el.checked,
          labelIndex,
          disabled: el.matches(":disabled"),
          keyboard:
            clipped &&
            rect.width > 0 &&
            rect.height > 0 &&
            getComputedStyle(el).visibility === "visible" &&
            !el.closest("[inert]"),
        };
      }
      const role = (el.getAttribute("role") || "").toLowerCase();
      if (role === "checkbox" || role === "radio" || role === "switch") {
        return { native: false, checked: el.getAttribute("aria-checked") === "true" };
      }
      return { native: true, checked: false };
    })
    .catch(() => ({ native: true, checked: false }));

  if (kind.native) {
    // A label link makes pointer activation unsafe, but Space still targets the input itself.
    if ("labelIndex" in kind && typeof kind.labelIndex === "number" && (kind.keyboard || kind.labelIndex >= 0)) {
      if (kind.checked === desiredChecked) return;
      if (kind.disabled) throw new HansonError("ELEMENT_NOT_INTERACTABLE", "The labeled input is disabled");
      if (kind.keyboard) {
        // Use the native keyboard behavior of focusable screen-reader inputs.
        await handle.press("Space", { timeout: timeoutMs });
        if ((await handle.isChecked()) !== desiredChecked) {
          throw new HansonError("ELEMENT_NOT_INTERACTABLE", "Checkbox state did not change");
        }
        return;
      }
      const label = await handle.evaluateHandle((el, index) => {
        if (!(el instanceof HTMLInputElement) || !["checkbox", "radio"].includes(el.type)) return null;
        const target = el.labels?.[index];
        return target?.control === el ? target : null;
      }, kind.labelIndex);
      try {
        const element = label.asElement();
        if (!element) throw new HansonError("ELEMENT_NOT_INTERACTABLE", "The associated label changed");
        await element.click({ timeout: timeoutMs });
        if ((await handle.isChecked()) !== desiredChecked) {
          throw new HansonError("ELEMENT_NOT_INTERACTABLE", "The labeled input did not reach the requested state");
        }
      } finally {
        await label.dispose().catch(() => {});
      }
      return;
    }
    if (desiredChecked) {
      await handle.check({ timeout: timeoutMs });
    } else {
      await handle.uncheck({ timeout: timeoutMs });
    }
    return;
  }

  if (kind.checked !== desiredChecked) {
    await handle.click({ timeout: timeoutMs });
  }
}
