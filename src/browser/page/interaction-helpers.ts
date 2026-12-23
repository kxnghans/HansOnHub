import type { Page } from "playwright-core";
import { resolveRef } from "../element-refs";
import {
  HansonError,
  isHansonError,
  type ActionCategory,
  type InteractAction,
  type InteractActionType,
  type IPolicyEvaluator,
  type IStateStore,
  type ScalarDetailValue,
} from "../../contracts";
import {
  type TargetHandle,
  normalizeUploadStagingPaths,
  summarizeActionTarget,
} from "./common";

export function formatReadableBytes(bytes: number): string {
  const tib = 1024 * 1024 * 1024 * 1024;
  const gib = 1024 * 1024 * 1024;
  const mib = 1024 * 1024;
  if (bytes >= tib) return `${(bytes / tib).toFixed(2)} TiB`;
  if (bytes >= gib) return `${(bytes / gib).toFixed(2)} GiB`;
  if (bytes >= mib) return `${(bytes / mib).toFixed(1)} MiB`;
  return `${bytes} B`;
}

export function ensurePendingApprovalId(params: {
  store: IStateStore | undefined;
  clientId: string;
  profileId: string;
  origin: string;
  action: InteractAction;
  targetHash: string;
  targetSummaryOverride?: string;
}): string | undefined {
  const { store, clientId, profileId, origin, action, targetHash, targetSummaryOverride } = params;
  if (!store) {
    return undefined;
  }

  const nowMs = Date.now();
  const existing = store
    .listApprovals({ status: "pending", clientId })
    .find(
      (record) =>
        record.profileId === profileId &&
        record.origin === origin &&
        record.actionType === action.type &&
        record.targetHash === targetHash &&
        Date.parse(record.expiresAt) > nowMs
    );

  if (existing) {
    return existing.id;
  }

  const created = store.createApproval({
    clientId,
    profileId,
    origin,
    actionType: action.type,
    targetSummary: (targetSummaryOverride ?? summarizeActionTarget(action)).slice(0, 240),
    targetHash,
  });
  return created.id;
}

/**
 * Classify Playwright selector and action errors into actionable non-500 domain errors
 * (`SELECTOR_AMBIGUOUS` or `ELEMENT_NOT_INTERACTABLE`) instead of generic `INTERNAL_ERROR`.
 */
export function classifyPlaywrightInteractionError(
  err: unknown,
  origin: string,
  actionType: InteractActionType
): HansonError {
  if (isHansonError(err)) {
    return err;
  }

  const message = err instanceof Error ? err.message : "";
  const lower = message.toLowerCase();

  if (lower.includes("strict mode violation") || /resolved to \d+ elements/i.test(message)) {
    return new HansonError(
      "SELECTOR_AMBIGUOUS",
      "Selector matched multiple elements; provide a more specific selector",
      { origin, actionType, reasonCode: "SELECTOR_AMBIGUOUS" }
    );
  }

  if (lower.includes("not visible") || lower.includes("hidden")) {
    return new HansonError(
      "ELEMENT_NOT_INTERACTABLE",
      "Target element is hidden or not visible in the current viewport",
      { origin, actionType, reasonCode: "ELEMENT_HIDDEN" }
    );
  }

  if (lower.includes("intercepts pointer events") || lower.includes("outside of the viewport")) {
    return new HansonError(
      "ELEMENT_NOT_INTERACTABLE",
      "Target element is obscured or outside the interactive viewport",
      { origin, actionType, reasonCode: "ELEMENT_OBSCURED" }
    );
  }

  if (
    lower.includes("disabled") ||
    lower.includes("detached") ||
    lower.includes("not an <input>") ||
    lower.includes("not editable") ||
    lower.includes("element is not")
  ) {
    return new HansonError(
      "ELEMENT_NOT_INTERACTABLE",
      "Target element cannot accept this interaction in its current DOM state",
      { origin, actionType, reasonCode: "ELEMENT_NOT_INTERACTABLE" }
    );
  }

  if (lower.includes("filechooser") && (lower.includes("timeout") || lower.includes("exceeded"))) {
    return new HansonError(
      "ELEMENT_NOT_INTERACTABLE",
      "Clicked upload trigger did not open a file chooser dialog before timeout",
      { origin, actionType, reasonCode: "FILE_CHOOSER_TIMEOUT" }
    );
  }

  if (lower.includes("timeout") || lower.includes("exceeded")) {
    return new HansonError(
      "ELEMENT_NOT_INTERACTABLE",
      "Timed out waiting for target element to become interactable",
      { origin, actionType, reasonCode: "SELECTOR_TIMEOUT" }
    );
  }

  return new HansonError("INTERNAL_ERROR", "Browser interaction failed", {
    origin,
    actionType,
  });
}

/**
 * Resolve the interaction target once and report the URL of the document that owns it.
 * Detects ambiguous multi-match selectors, missing/timed-out selectors, and hidden elements
 * BEFORE policy approval consumption so bad selectors return structured 422 diagnostics.
 */
export async function resolveInteractionTarget(
  page: Page,
  selector: string,
  actionType: InteractActionType,
  timeoutMs: number
): Promise<{ handle: TargetHandle; targetUrl: string }> {
  if (/^@e[0-9]+$/.test(selector)) {
    const resolved = await resolveRef(page, selector);
    if (actionType !== "upload_file") {
      const visible = await resolved.handle.isVisible().catch(() => false);
      if (!visible) {
        throw new HansonError(
          "ELEMENT_NOT_INTERACTABLE",
          "Target element is hidden or not visible in the current viewport",
          { actionType, reasonCode: "ELEMENT_HIDDEN" }
        );
      }
    }
    return resolved;
  }
  const locator = page.locator(selector);
  let matchCount = await locator.count().catch(() => 0);

  if (matchCount > 1) {
    throw new HansonError(
      "SELECTOR_AMBIGUOUS",
      `Selector matched ${matchCount} elements; provide a more specific selector`,
      { matchCount, actionType, reasonCode: "SELECTOR_AMBIGUOUS" }
    );
  }

  if (matchCount === 0) {
    try {
      await locator.first().waitFor({ state: "attached", timeout: timeoutMs });
    } catch {
      throw new HansonError(
        "ELEMENT_NOT_INTERACTABLE",
        "Target element could not be located before timeout",
        { actionType, reasonCode: "SELECTOR_TIMEOUT" }
      );
    }
    matchCount = await locator.count().catch(() => 0);
    if (matchCount > 1) {
      throw new HansonError(
        "SELECTOR_AMBIGUOUS",
        `Selector matched ${matchCount} elements; provide a more specific selector`,
        { matchCount, actionType, reasonCode: "SELECTOR_AMBIGUOUS" }
      );
    }
  }

  let handle: TargetHandle | null = null;
  try {
    handle = await locator.first().elementHandle({ timeout: timeoutMs });
  } catch {
    handle = null;
  }
  if (!handle) {
    throw new HansonError(
      "ELEMENT_NOT_INTERACTABLE",
      "Target element could not be located on the page",
      { actionType, reasonCode: "SELECTOR_TIMEOUT" }
    );
  }

  // Hidden `<input type="file">` controls are commonly wired to custom upload buttons,
  // so only enforce visibility upfront for visual pointer/keyboard actions.
  if (actionType !== "upload_file") {
    const visible = await handle.isVisible().catch(() => false);
    if (!visible) {
      await handle.dispose().catch(() => {});
      throw new HansonError(
        "ELEMENT_NOT_INTERACTABLE",
        "Target element is hidden or not visible in the current viewport",
        { actionType, reasonCode: "ELEMENT_HIDDEN" }
      );
    }
  }

  const ownerFrame = await handle.ownerFrame().catch(() => null);
  if (!ownerFrame) {
    await handle.dispose().catch(() => {});
    throw new HansonError(
      "ELEMENT_NOT_INTERACTABLE",
      "Target element is detached from the page",
      { actionType, reasonCode: "ELEMENT_DETACHED" }
    );
  }
  const targetUrl = ownerFrame === page.mainFrame() ? page.url() : ownerFrame.url();
  return { handle, targetUrl };
}

/**
 * Normalize upload_file staging inputs once so approval hashing and Playwright execution
 * always bind the exact same ordered file list, rejecting conflicting input forms (HH-45).
 */

export function enforceInteractionPolicy(params: {
  policy: IPolicyEvaluator;
  store?: IStateStore;
  clientId: string;
  profileId: string;
  currentUrl: string;
  currentOrigin: string;
  action: InteractAction;
  dashboardBaseUrl?: string;
  actionCategory?: ActionCategory;
  /** True when a single-use large-file approval was already consumed for this exact transfer. */
  skipApprovalGate?: boolean;
}): { reasonCode: string } {
  const {
    policy,
    store,
    clientId,
    profileId,
    currentUrl,
    currentOrigin,
    action,
    dashboardBaseUrl,
    actionCategory,
    skipApprovalGate,
  } = params;

  const targetValue =
    action.type === "upload_file"
      ? normalizeUploadStagingPaths(action).join("|")
      : action.type === "cleanup_staged_file"
        ? (action.stagingPath?.trim() || action.stagingPaths?.[0]?.trim() || "")
        : action.value;
  const targetHash = policy.hashActionTarget(
    action.type,
    action.selector,
    action.type==="capture_download" ? action.destinationBinding : targetValue,
    action.key ?? action.dialogAction
  );

  const decision = policy.evaluateInteraction({
    clientId,
    profileId,
    currentUrl,
    actionType: action.type,
    targetHash,
    approvalId: skipApprovalGate ? undefined : action.approvalId,
    actionCategory,
  });

  if (decision.requiresApproval && skipApprovalGate) {
    return { reasonCode: "LARGE_FILE_APPROVED" };
  }

  if (decision.requiresApproval) {
    const approvalId = ensurePendingApprovalId({
      store,
      clientId,
      profileId,
      origin: decision.origin ?? currentOrigin,
      action,
      targetHash,
    });
    const dashboardUrl = dashboardBaseUrl
      ? `${dashboardBaseUrl.replace(/\/+$/, "")}/#approvals`
      : undefined;

    const details: Record<string, ScalarDetailValue> = {
      origin: decision.origin ?? currentOrigin,
      actionType: action.type,
      reasonCode: decision.reasonCode,
      ...(approvalId ? { approvalId } : {}),
      ...(dashboardUrl ? { dashboardUrl } : {}),
    };

    throw new HansonError(
      "APPROVAL_REQUIRED",
      "Operator approval is required before executing this interaction",
      details
    );
  }

  if (!decision.allowed) {
    const reasonUpper = decision.reasonCode.toUpperCase();
    if (reasonUpper.includes("APPROVAL")) {
      throw new HansonError(
        "APPROVAL_INVALID",
        "Write approval is invalid, expired, mismatched, or already consumed",
        {
          origin: decision.origin ?? currentOrigin,
          reasonCode: decision.reasonCode,
        }
      );
    }

    if (
      reasonUpper.includes("ORIGIN") ||
      reasonUpper === "SSRF_BLOCKED" ||
      !policy.evaluateNavigation(clientId, profileId, currentUrl).allowed
    ) {
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Interaction blocked by origin policy", {
        origin: decision.origin ?? currentOrigin,
        reasonCode: decision.reasonCode,
      });
    }

    throw new HansonError("FORBIDDEN", "Interaction denied by policy", {
      origin: decision.origin ?? currentOrigin,
      reasonCode: decision.reasonCode,
    });
  }

  return { reasonCode: decision.reasonCode };
}

/**
 * Execute a policy-gated interaction (`click`, `fill`, `select`, `press`, `submit`, `wait`,
 * `dialog`, `upload_file`, `capture_download`) on the client's isolated tab or allowed popup.
 */

export async function inspectClickOverlay(handle: TargetHandle, origin: string): Promise<{
  kind: string;
  hasForm: boolean;
  dismissLabels: string;
} | null> {
  return handle.evaluate((target, expectedOrigin) => {
    if (
      window !== window.top || location.origin !== expectedOrigin ||
      !target.isConnected || target.getRootNode() !== document
    ) return null;
    // Nonrectangular/multiline targets and targets partially outside the viewport
    // may have a different native click point. Do not guess for those targets.
    const rects = target.getClientRects();
    const rect = rects[0];
    if (!rect || rects.length !== 1 || rect.width <= 0 || rect.height <= 0 ||
      rect.left < 0 || rect.top < 0 || rect.right > window.innerWidth ||
      rect.bottom > window.innerHeight) return null;
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    if (!hit || target.contains(hit) || hit.contains(target)) return null;
    let overlay: Element | null = hit.closest('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]');
    let kind: string = "modal";
    if (overlay && !overlay.contains(target)) {
      kind = overlay instanceof HTMLDialogElement ? "native_dialog" :
        overlay.getAttribute("role") === "alertdialog" ? "alert_dialog" : "modal";
    } else {
      // Detect non-dialog high-z-index backdrops, popovers, or feature-tour cards (e.g. Dynadot tours)
      // that intercept clicks without semantic dialog attributes.
      overlay = null;
      let cursor: Element | null = hit;
      for (let depth = 0; cursor && cursor !== document.body && cursor !== document.documentElement && depth < 12; depth += 1) {
        if (cursor.contains(target)) break;
        const st = getComputedStyle(cursor);
        const z = Number.parseInt(st.zIndex, 10);
        const positioned = st.position === "fixed" || st.position === "absolute" || st.position === "sticky";
        const hintAttr = `${cursor.id ?? ""} ${typeof cursor.className === "string" ? cursor.className : ""}`.toLowerCase();
        const looksTourOrOverlay = /\b(modal|dialog|overlay|backdrop|tour|popover|tooltip|drawer|banner)\b/.test(hintAttr) ||
          cursor.matches("[popover]");
        if ((positioned && Number.isFinite(z) && z >= 10) || looksTourOrOverlay) {
          overlay = cursor;
          kind = /\b(tour|tooltip|popover)\b/.test(hintAttr) ? "tour_overlay" : "overlay_backdrop";
          break;
        }
        cursor = cursor.parentElement;
      }
    }
    if (!overlay || overlay.contains(target)) return null;

    // Convert exact, visibly rendered labels to fixed vocabulary only. Do not
    // return arbitrary page text/ARIA (which may contain secrets or instructions).
    // Never advertise a button that submits a form as a likely dismissal.
    const seen = new Set<string>();
    const buttons = overlay.querySelectorAll("button, [role=button]");
    for (let index = 0; index < Math.min(buttons.length, 32); index += 1) {
      const button = buttons[index];
      if (!(button instanceof HTMLElement) || button.matches(":disabled, [aria-disabled=true]") ||
        button.closest("[inert], [aria-hidden=true]") ||
        (button instanceof HTMLButtonElement && button.form && button.type === "submit")) continue;
      const style = getComputedStyle(button);
      if (!button.getClientRects().length || style.visibility !== "visible" || style.opacity === "0") continue;
      const label = (button.getAttribute("aria-label") ?? button.innerText).trim().toLowerCase();
      if (label === "close" || label === "×" || label === "x") seen.add("Close");
      if (label === "cancel") seen.add("Cancel");
      if (label === "skip") seen.add("Skip");
      if (label === "dismiss") seen.add("Dismiss");
      if (label === "got it") seen.add("Got it");
      if (label === "done") seen.add("Done");
      if (label === "no thanks") seen.add("No thanks");
      if (label === "not now") seen.add("Not now");
      if (label === "ok") seen.add("OK");
    }
    const orderedDismiss = ["Close", "Cancel", "Skip", "Dismiss", "Got it", "Done", "No thanks", "Not now", "OK"];
    return {
      kind,
      hasForm: Boolean(overlay.matches("form") || overlay.closest("form") || overlay.querySelector("form")),
      dismissLabels: orderedDismiss.filter((label) => seen.has(label)).join(", "),
    };
  }, origin).catch(() => null);
}

