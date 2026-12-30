import { createHash } from "node:crypto";
import type { Locator, Page } from "playwright-core";
import { redactSensitiveValue } from "../../core/redaction";
import { REF_CONTEXT_SELECTOR, resolveRef } from "../element-refs";
import { AGENT_OVERLAY_ATTR } from "./agent-visual-overlay";
import { applyPageRedactions, scanPageRedactions } from "./redaction";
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
  PAYMENT_IFRAME_HINT_SOURCE,
  PAYMENT_SUBMIT_PATTERN,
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

async function selectorCandidateHints(
  page: Page,
  locator: Locator,
  count: number,
  canRead: (url: string) => boolean,
): Promise<string | undefined> {
  const pageUrl = page.url();
  if (count === 0 || !canRead(pageUrl)) return undefined;

  const hints = await Promise.all(Array.from({ length: Math.min(count, 5) }, async (_, index) => {
    const handle = await locator.nth(index).elementHandle({ timeout: 100 }).catch(() => null);
    if (!handle) return null;
    try {
      const frame = await handle.ownerFrame().catch(() => null);
      const url = frame?.url();
      if (!frame || !url || !canRead(url)) return null;
      const hint = await handle.evaluate((el, { contextSelector, overlaySelector }) => {
        if (el.closest(overlaySelector)) return null;
        const label = el.getAttribute("aria-labelledby")?.split(/\s+/, 6)
          .map((id) => el.ownerDocument.getElementById(id)?.textContent ?? "").join(" ");
        const context = el.parentElement?.closest(contextSelector);
        return {
          role: (el.getAttribute("role") || (el.tagName === "SUMMARY" ? "button" : el.localName)).slice(0, 128),
          name: (label || el.getAttribute("aria-label") || el.textContent || el.getAttribute("title") || "").slice(0, 2048),
          context: (context?.getAttribute("aria-label") || (context as HTMLElement | null)?.innerText || "").slice(0, 2048),
        };
      }, {
        contextSelector: REF_CONTEXT_SELECTOR,
        overlaySelector: `[${AGENT_OVERLAY_ATTR}="1"]`,
      }).catch(() => null);
      return frame.url() === url && canRead(url) ? hint : null;
    } finally {
      await handle.dispose().catch(() => {});
    }
  }));
  if (!hints.some(Boolean) || page.url() !== pageUrl || !canRead(pageUrl)) return undefined;

  const scan = await scanPageRedactions(page, canRead).catch(() => null);
  if (!scan || page.url() !== pageUrl || !canRead(pageUrl)) return undefined;
  const clean = (value: string, limit: number) =>
    redactSensitiveValue(applyPageRedactions(value, scan)).replace(/\s+/g, " ").trim().slice(0, limit);
  return JSON.stringify(hints.flatMap((hint) => hint ? [{
    role: clean(hint.role, 32),
    name: clean(hint.name, 80),
    ...(hint.context ? { context: clean(hint.context, 96) } : {}),
  }] : []));
}

/** Resolve a single element identity before policy approval or dispatch. */
export async function resolveInteractionTarget(
  page: Page,
  selector: string,
  actionType: InteractActionType,
  timeoutMs: number,
  canReadDiagnostics: (url: string) => boolean = () => false,
): Promise<{ handle: TargetHandle; targetUrl: string }> {
  const upload = actionType === "upload_file";
  const isCheckAction = actionType === "check" || actionType === "uncheck";
  const hidden = (matchCount: number) => new HansonError(
    "ELEMENT_NOT_INTERACTABLE",
    "Target element is hidden",
    { actionType, reasonCode: "ELEMENT_HIDDEN", matchCount, visibleCount: 0 },
  );
  const verifyVisibility = async (handle: TargetHandle, matchCount: number) => {
    if (await handle.isVisible().catch(() => false)) return;
    if (upload && await handle.evaluate(
      (el) => el instanceof HTMLInputElement && el.type === "file",
    ).catch(() => false) === true) return;
    if (isCheckAction && await handle.evaluate((el) => {
      if (!(el instanceof HTMLInputElement) || (el.type !== "checkbox" && el.type !== "radio")) return false;
      const isElVisible = (node: Element | null) => {
        if (!(node instanceof HTMLElement)) return false;
        const st = getComputedStyle(node);
        return st.display !== "none" && st.visibility !== "hidden" && node.getClientRects().length > 0;
      };
      if (el.labels && Array.from(el.labels).some(isElVisible)) return true;
      return isElVisible(el.closest("label"));
    }).catch(() => false) === true) return;
    throw hidden(matchCount);
  };

  if (/^@e[0-9]+$/.test(selector)) {
    const resolved = await resolveRef(page, selector);
    await verifyVisibility(resolved.handle, 1);
    return resolved;
  }

  const locator = page.locator(selector);
  const visible = locator.filter({ visible: true });
  // Uploads retain strict selector matching including hidden native file inputs.
  // Check/uncheck prefers visible matches, falling back to attached matches only when all
  // matches are visually hidden (e.g. sr-only label-wrapped checkboxes/radios) before verifyVisibility.
  const deadline = performance.now() + timeoutMs;
  const counts = async () => {
    const [matchCount, visibleCount] = await Promise.all([
      locator.count().catch(() => 0),
      visible.count().catch(() => 0),
    ]);
    return { matchCount, visibleCount };
  };
  const timedOut = (matches: Awaited<ReturnType<typeof counts>>) => new HansonError(
    "ELEMENT_NOT_INTERACTABLE",
    "Target element could not be located before timeout",
    { actionType, reasonCode: "SELECTOR_TIMEOUT", ...matches },
  );
  const ambiguous = async (matches: Awaited<ReturnType<typeof counts>>) => {
    const candidates = await selectorCandidateHints(page, visible, matches.visibleCount, canReadDiagnostics);
    return new HansonError(
      "SELECTOR_AMBIGUOUS",
      "Selector matched multiple eligible elements. Narrow the selector or use a fresh @e… ref.",
      { actionType, reasonCode: "SELECTOR_AMBIGUOUS", ...matches, ...(candidates ? { candidates } : {}) },
    );
  };

  let matches = await counts();
  const allowAttachedFallback = upload || isCheckAction;
  if (matches.matchCount === 0) {
    try {
      await (allowAttachedFallback ? locator : visible).first().waitFor({
        state: allowAttachedFallback ? "attached" : "visible",
        timeout: Math.max(1, Math.ceil(deadline - performance.now())),
      });
    } catch {
      matches = await counts();
      if (!allowAttachedFallback && matches.matchCount > 0 && matches.visibleCount === 0) throw hidden(matches.matchCount);
      throw timedOut(matches);
    }
    matches = await counts();
  }

  const useAttachedLocator = upload || (isCheckAction && matches.visibleCount === 0 && matches.matchCount > 0);
  const eligible = useAttachedLocator ? locator : visible;
  const eligibleCount = useAttachedLocator ? matches.matchCount : matches.visibleCount;
  if (eligibleCount > 1) throw await ambiguous(matches);
  if (eligibleCount === 0) {
    if (matches.matchCount > 0) throw hidden(matches.matchCount);
    throw timedOut(matches);
  }

  // Keep this strict even after counting: the DOM may change between Playwright calls.
  let handle: TargetHandle;
  try {
    handle = await eligible.elementHandle({ timeout: Math.max(1, Math.ceil(deadline - performance.now())) });
  } catch (err) {
    if (err instanceof Error && /strict mode violation/.test(err.message)) throw await ambiguous(await counts());
    throw timedOut(await counts());
  }
  try {
    await verifyVisibility(handle, matches.matchCount);
    const ownerFrame = await handle.ownerFrame().catch(() => null);
    if (!ownerFrame) {
      throw new HansonError(
        "ELEMENT_NOT_INTERACTABLE",
        "Target element is detached from the page",
        { actionType, reasonCode: "ELEMENT_DETACHED" },
      );
    }
    return { handle, targetUrl: ownerFrame === page.mainFrame() ? page.url() : ownerFrame.url() };
  } catch (err) {
    await handle.dispose().catch(() => {});
    throw err;
  }
}

/**
 * Normalize upload_file staging inputs once so approval hashing and Playwright execution
 * always bind the exact same ordered file list, rejecting conflicting input forms (HH-45).
 */

export type ActionTargetHashBinding = {
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  toRef?: string;
  toSelector?: string;
  toText?: string;
  text?: string;
  button?: "left" | "right" | "middle";
  modifiers?: readonly string[];
  fields?: readonly unknown[];
  expression?: string;
  promptText?: string;
};

type HashActionTargetWithBinding = (
  actionType: InteractActionType,
  selector: string,
  value?: string,
  key?: string,
  target?: ActionTargetHashBinding,
) => string;

export function hashInteractionTarget(
  policy: IPolicyEvaluator,
  action: Pick<
    InteractAction,
    | "type"
    | "selector"
    | "key"
    | "dialogAction"
    | "x"
    | "y"
    | "toX"
    | "toY"
    | "toRef"
    | "toSelector"
    | "toText"
    | "text"
    | "button"
    | "modifiers"
    | "fields"
    | "expression"
    | "promptText"
  >,
  value?: string,
): string {
  const fn = policy.hashActionTarget as HashActionTargetWithBinding;
  const hasBinding =
    action.x !== undefined ||
    action.y !== undefined ||
    action.toX !== undefined ||
    action.toY !== undefined ||
    action.toRef !== undefined ||
    action.toSelector !== undefined ||
    action.toText !== undefined ||
    action.text !== undefined ||
    action.button !== undefined ||
    (action.modifiers !== undefined && action.modifiers.length > 0) ||
    (action.fields !== undefined && action.fields.length > 0) ||
    action.expression !== undefined ||
    action.promptText !== undefined;
  return hasBinding
    ? fn.call(policy, action.type, action.selector, value, action.key ?? action.dialogAction, {
        x: action.x,
        y: action.y,
        toX: action.toX,
        toY: action.toY,
        toRef: action.toRef,
        toSelector: action.toSelector,
        toText: action.toText,
        text: action.text,
        button: action.button,
        modifiers: action.modifiers,
        fields: action.fields,
        expression: action.expression,
        promptText: action.promptText,
      })
    : fn.call(policy, action.type, action.selector, value, action.key ?? action.dialogAction);
}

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
  /** Force a single-use Portal approval even when ordinary writes are allowed (e.g. blind paste into secret field under Ask). */
  forceApproval?: boolean;
  forceApprovalReasonCode?: string;
  forceApprovalSummary?: string;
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
    forceApproval,
    forceApprovalReasonCode,
    forceApprovalSummary,
  } = params;

  const targetValue =
    action.type === "upload_file"
      ? normalizeUploadStagingPaths(action).join("|")
      : action.type === "cleanup_staged_file"
        ? (action.stagingPath?.trim() || action.stagingPaths?.[0]?.trim() || "")
        : action.containerRef || action.containerSelector
          ? JSON.stringify({
              containerRef: action.containerRef,
              containerSelector: action.containerSelector,
              direction: action.direction,
              deltaX: action.deltaX,
              deltaY: action.deltaY,
            })
        : action.value;
  const baseTargetHash = hashInteractionTarget(
    policy,
    action,
    action.type === "capture_download" ? action.destinationBinding : targetValue,
  );
  // Domain-separate forced approvals (e.g. blind clipboard paste under Secrets & sign-in = Ask)
  // so an ordinary write approval or remembered target can never be replayed across security boundaries.
  const targetHash = forceApproval
    ? createHash("sha256")
        .update(`force:${forceApprovalReasonCode ?? "APPROVAL_REQUIRED"}:${baseTargetHash}`, "utf8")
        .digest("hex")
    : baseTargetHash;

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

  if (decision.allowed && forceApproval && !skipApprovalGate) {
    // When base policy was also `ask`, `policy.evaluateInteraction` already validated and atomically
    // consumed the single-use approval bound to our domain-separated `targetHash`. Never double-consume.
    if (decision.reasonCode === "APPROVAL_CONSUMED") {
      return { reasonCode: forceApprovalReasonCode ? `${forceApprovalReasonCode}_APPROVED` : decision.reasonCode };
    }
    const providedApprovalId = action.approvalId?.trim();
    if (!providedApprovalId) {
      const approvalId = ensurePendingApprovalId({
        store,
        clientId,
        profileId,
        origin: decision.origin ?? currentOrigin,
        action,
        targetHash,
        targetSummaryOverride: forceApprovalSummary,
      });
      const dashboardUrl = dashboardBaseUrl
        ? `${dashboardBaseUrl.replace(/\/+$/, "")}/#approvals`
        : undefined;
      const details: Record<string, ScalarDetailValue> = {
        origin: decision.origin ?? currentOrigin,
        actionType: action.type,
        reasonCode: forceApprovalReasonCode ?? "APPROVAL_REQUIRED",
        ...(approvalId ? { approvalId } : {}),
        ...(dashboardUrl ? { dashboardUrl } : {}),
      };
      throw new HansonError(
        "APPROVAL_REQUIRED",
        "Operator approval is required before executing this interaction",
        details,
      );
    }
    const consumed = store?.consumeApproval({
      approvalId: providedApprovalId,
      clientId,
      profileId,
      origin: decision.origin ?? currentOrigin,
      actionType: action.type,
      targetHash,
    });
    if (!consumed) {
      throw new HansonError(
        "APPROVAL_INVALID",
        "Write approval is invalid, expired, mismatched, or already consumed",
        {
          origin: decision.origin ?? currentOrigin,
          actionType: action.type,
          reasonCode: "APPROVAL_INVALID",
        },
      );
    }
    return { reasonCode: forceApprovalReasonCode ? `${forceApprovalReasonCode}_APPROVED` : "APPROVED" };
  }

  if (decision.requiresApproval) {
    const approvalId = ensurePendingApprovalId({
      store,
      clientId,
      profileId,
      origin: decision.origin ?? currentOrigin,
      action,
      targetHash,
      ...(forceApproval && forceApprovalSummary ? { targetSummaryOverride: forceApprovalSummary } : {}),
    });
    const dashboardUrl = dashboardBaseUrl
      ? `${dashboardBaseUrl.replace(/\/+$/, "")}/#approvals`
      : undefined;

    const details: Record<string, ScalarDetailValue> = {
      origin: decision.origin ?? currentOrigin,
      actionType: action.type,
      reasonCode: (forceApproval ? forceApprovalReasonCode : undefined) ?? decision.reasonCode,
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

    const isHiddenOrInert = (el: Element): boolean => {
      if (el.getAttribute("aria-hidden") === "true" || el.closest("[inert]")) return true;
      const st = getComputedStyle(el);
      const op = Number.parseFloat(st.opacity || "1");
      return (
        st.pointerEvents === "none" ||
        st.visibility === "hidden" ||
        st.display === "none" ||
        (Number.isFinite(op) && op < 0.05)
      );
    };
    if (isHiddenOrInert(hit)) return null;

    // Never report BLOCKED_BY_OVERLAY when a checkbox/radio is covered by its own label or
    // custom styled visual wrapper inside the same interactive container.
    const isCheckboxOrRadio =
      target instanceof HTMLInputElement &&
      (target.type.toLowerCase() === "checkbox" || target.type.toLowerCase() === "radio");
    if (isCheckboxOrRadio) {
      const hitLabel = hit.closest("label");
      if (hitLabel && (hitLabel.contains(target) || (target.id && hitLabel.htmlFor === target.id))) {
        return null;
      }
      const interactiveWrap = target.closest('[role="checkbox"], [role="radio"], [role="switch"], label, button, [role="button"]');
      if (interactiveWrap && interactiveWrap.contains(hit)) {
        return null;
      }
    }

    const sharedInteractive = hit.closest('[role="checkbox"], [role="radio"], [role="switch"], label, button, [role="button"]');
    if (sharedInteractive && sharedInteractive.contains(target)) return null;

    // Check semantic modals first, ignoring hidden/transparent/inert modals.
    let overlay: Element | null = hit.closest('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]');
    let kind: string = "modal";
    if (overlay && !overlay.contains(target) && !isHiddenOrInert(overlay)) {
      kind = overlay instanceof HTMLDialogElement ? "native_dialog" :
        overlay.getAttribute("role") === "alertdialog" ? "alert_dialog" : "modal";
    } else {
      // Detect ONLY genuine full-surface click-blocking backdrops (fixed/absolute, visible,
      // pointer-capturing, covering >= 35% of both viewport width and height). Never flag
      // sticky headers, small banners, popovers, or high z-index elements by class/z-index alone.
      overlay = null;
      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;
      let cursor: Element | null = hit;
      for (let depth = 0; cursor && cursor !== document.body && cursor !== document.documentElement && depth < 16; depth += 1) {
        if (cursor.contains(target)) break;
        if (isHiddenOrInert(cursor)) {
          cursor = cursor.parentElement;
          continue;
        }
        const st = getComputedStyle(cursor);
        const isBackdropPos = st.position === "fixed" || st.position === "absolute";
        if (isBackdropPos && vw > 0 && vh > 0) {
          const r = cursor.getBoundingClientRect();
          if (r.width >= vw * 0.35 && r.height >= vh * 0.35) {
            overlay = cursor;
            kind = "overlay_backdrop";
            break;
          }
        }
        cursor = cursor.parentElement;
      }
    }
    if (!overlay || overlay.contains(target) || isHiddenOrInert(overlay)) return null;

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

export interface PointHitInspection {
  outOfBounds: boolean;
  viewportWidth: number;
  viewportHeight: number;
  blockedSecret: boolean;
  isPaymentFrame: boolean;
  label: string;
  tagName: string;
  role: string;
  implicitSubmit: boolean;
  paymentSubmit: boolean;
  activationLabel?: string;
}

/**
 * Server-side `elementFromPoint(x, y)` security boundary for coordinate pointer actions.
 * Validates viewport bounds, refuses secret/password/payment-iframe targets, and extracts
 * interactive metadata for `Submit & delete` / `password_change` / `account_delete` gating.
 */
export async function inspectPointHit(
  page: Page,
  x: number,
  y: number,
): Promise<PointHitInspection> {
  const raw = await page.evaluate(
    ({ px, py, paymentHintSrc }) => {
      const vw = window.innerWidth || document.documentElement.clientWidth || 0;
      const vh = window.innerHeight || document.documentElement.clientHeight || 0;
      if (px < 0 || py < 0 || (vw > 0 && px > vw) || (vh > 0 && py > vh)) {
        return {
          outOfBounds: true,
          viewportWidth: vw,
          viewportHeight: vh,
          blockedSecret: false,
          isPaymentFrame: false,
          label: "",
          tagName: "",
          role: "",
          implicitSubmit: false,
        };
      }
      const PAYMENT_AC = new Set([
        "cc-number",
        "cc-csc",
        "cc-exp",
        "cc-exp-month",
        "cc-exp-year",
      ]);
      const SENSITIVE_AC = new Set([
        "current-password",
        "new-password",
        "one-time-code",
        ...PAYMENT_AC,
      ]);
      const paymentRe = new RegExp(paymentHintSrc, "i");
      let curDoc: Document = document;
      let curX = px;
      let curY = py;
      let hit = curDoc.elementFromPoint(curX, curY);
      if (!hit) {
        return {
          outOfBounds: false,
          viewportWidth: vw,
          viewportHeight: vh,
          blockedSecret: false,
          isPaymentFrame: false,
          label: "",
          tagName: "",
          role: "",
          implicitSubmit: false,
        };
      }

      let blockedSecret = false;
      let isPaymentFrame = false;
      const inspectElementTree = (startEl: Element | null): boolean => {
        let cursor: Element | null = startEl;
        for (let depth = 0; cursor && depth < 16; depth += 1) {
          if (cursor.getAttribute("data-hansonhub-secret-field") === "1") {
            blockedSecret = true;
            if (cursor.tagName === "IFRAME") isPaymentFrame = true;
            return true;
          }
          if (cursor.tagName === "IFRAME") {
            const hint = [
              cursor.getAttribute("name") || "",
              cursor.getAttribute("id") || "",
              cursor.getAttribute("title") || "",
              cursor.getAttribute("src") || "",
            ].join(" ");
            if (paymentRe.test(hint)) {
              blockedSecret = true;
              isPaymentFrame = true;
              return true;
            }
          }
          if (cursor instanceof HTMLInputElement && cursor.type.toLowerCase() === "password") {
            blockedSecret = true;
            return true;
          }
          const ac = (cursor.getAttribute("autocomplete") || "").toLowerCase();
          if (ac) {
            const tokens = ac.split(/\s+/);
            if (tokens.some((tok) => PAYMENT_AC.has(tok))) {
              blockedSecret = true;
              isPaymentFrame = true;
              return true;
            }
            if (tokens.some((tok) => SENSITIVE_AC.has(tok))) {
              blockedSecret = true;
              return true;
            }
          }
          cursor = cursor.parentElement;
        }
        return false;
      };

      for (let frameDepth = 0; frameDepth < 4; frameDepth += 1) {
        if (inspectElementTree(hit)) break;
        if (!hit || hit.tagName !== "IFRAME") break;
        const iframe = hit as HTMLIFrameElement;
        let innerDoc: Document | null = null;
        try {
          innerDoc = iframe.contentDocument;
        } catch {
          innerDoc = null;
        }
        if (!innerDoc) {
          const hint = [
            iframe.getAttribute("name") || "",
            iframe.getAttribute("id") || "",
            iframe.getAttribute("title") || "",
            iframe.getAttribute("src") || "",
          ].join(" ");
          const isPay = paymentRe.test(hint) || /(?:cvv|cvc|pan)/i.test(hint);
          if (isPay || /(?:password|passcode)/i.test(hint)) {
            blockedSecret = true;
            isPaymentFrame = isPay;
          }
          break;
        }
        const rect = iframe.getBoundingClientRect();
        curDoc = innerDoc;
        curX = curX - rect.left;
        curY = curY - rect.top;
        const innerHit = curDoc.elementFromPoint(curX, curY);
        if (!innerHit) break;
        hit = innerHit;
      }

      const interactive =
        hit.closest(
          'a, button, input, textarea, select, [role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="menuitem"], [role="tab"], [role="option"]',
        ) ?? hit;
      const tagName = interactive.tagName.toLowerCase();
      const role = (interactive.getAttribute("role") || tagName).toLowerCase();
      const label = [
        interactive.id || "",
        interactive.getAttribute("name") || "",
        interactive.getAttribute("aria-label") || "",
        (interactive.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120),
      ]
        .filter(Boolean)
        .join(" ")
        .trim();
      const activationLabel = interactive.matches('button, a, [role="button"], [role="menuitem"], input[type="button"]')
        ? (interactive.getAttribute("aria-label") || (tagName === "input" ? interactive.getAttribute("value") : interactive.textContent) ||
          interactive.getAttribute("title") || "").trim().slice(0, 120) : "";
      const implicitSubmit =
        (interactive instanceof HTMLButtonElement &&
          Boolean(interactive.form) &&
          (interactive.type === "submit" || !interactive.getAttribute("type"))) ||
        (interactive instanceof HTMLInputElement &&
          Boolean(interactive.form) &&
          (interactive.type === "submit" || interactive.type === "image"));

      return {
        outOfBounds: false,
        viewportWidth: vw,
        viewportHeight: vh,
        blockedSecret,
        isPaymentFrame,
        label,
        tagName,
        role,
        activationLabel,
        implicitSubmit,
      };
    },
    { px: x, py: y, paymentHintSrc: PAYMENT_IFRAME_HINT_SOURCE },
  );

  return {
    ...raw,
    paymentSubmit: PAYMENT_SUBMIT_PATTERN.test(raw.label),
  };
}

/**
 * Resolve a unique visible interactive element matching `text` (preferring exact matches
 * inside `main`/`[role="main"]` and viewport first). Returns `SELECTOR_AMBIGUOUS` with
 * up to 5 compact candidate hints when multiple matches share the winning tier.
 */
export async function resolveTextTarget(
  page: Page,
  text: string,
  actionType: InteractActionType,
): Promise<{ handle: TargetHandle; targetUrl: string }> {
  const needle = text.trim();
  if (!needle) {
    throw new HansonError("VALIDATION_ERROR", `Action "${actionType}" requires non-empty text`);
  }
  const INTERACTIVE_SEL =
    'a, button, [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="option"], [role="checkbox"], [role="radio"], [role="switch"], [role="row"], [role="listitem"], [role="gridcell"], label, input[type="submit"], input[type="button"], [tabindex="0"]';
  const MAX_SCAN = 300;
  const needleLower = needle.toLowerCase();
  const overlaySel = `[${AGENT_OVERLAY_ATTR}="1"]`;

  // Fast single-round-trip CDP pass: scan & rank inside the page (including open Shadow DOM up to depth 4)
  // in ONE evaluateHandle call instead of up to 300 N+1 handle.evaluate() round trips.
  if (typeof page.evaluateHandle === "function") {
    const resHandle = await page
      .evaluateHandle(
        ({ sel, q, maxScan, ovSel }: { sel: string; q: string; maxScan: number; ovSel: string }) => {
          const closestAcrossShadow = (el: Element, targetSel: string): Element | null => {
            let cur: Element | null = el;
            for (let d = 0; cur && d < 32; d += 1) {
              const hit = cur.closest(targetSel);
              if (hit) return hit;
              const rootNode = cur.getRootNode();
              if (rootNode instanceof ShadowRoot && rootNode.host) {
                cur = rootNode.host;
              } else {
                break;
              }
            }
            return null;
          };

          const collectDeep = (startRoot: ParentNode, selector: string, cap: number): Element[] => {
            const collected: Element[] = [];
            const stack: Array<{ node: ParentNode; depth: number }> = [{ node: startRoot, depth: 0 }];
            const visited = new Set<ParentNode>();
            while (stack.length > 0 && collected.length < cap) {
              const { node, depth } = stack.pop()!;
              if (visited.has(node)) continue;
              visited.add(node);
              const matched = node.querySelectorAll(selector);
              for (let i = 0; i < matched.length && collected.length < cap; i += 1) {
                collected.push(matched[i]!);
              }
              if (depth < 4) {
                const descendants = node.querySelectorAll("*");
                const shadowScanLimit = Math.min(descendants.length, 2_000);
                for (let i = shadowScanLimit - 1; i >= 0; i -= 1) {
                  const candidate = descendants[i]!;
                  if (candidate.getAttribute?.("data-hansonhub-overlay") === "1") continue;
                  if (candidate.shadowRoot) {
                    stack.push({ node: candidate.shadowRoot, depth: depth + 1 });
                  }
                }
              }
            }
            return collected;
          };

          const nodes = collectDeep(document, sel, maxScan);
          const vw = window.innerWidth || document.documentElement.clientWidth || 0;
          const vh = window.innerHeight || document.documentElement.clientHeight || 0;
          const matches: Array<{ el: Element; tier: number; role: string; name: string }> = [];
          const seen = new Set<Element>();
          const limit = Math.min(nodes.length, maxScan);
          for (let i = 0; i < limit; i += 1) {
            const el = nodes[i]!;
            if (seen.has(el)) continue;
            seen.add(el);
            if (closestAcrossShadow(el, ovSel)) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width <= 0 || rect.height <= 0) continue;
            const st = getComputedStyle(el);
            if (st.visibility === "hidden" || st.display === "none" || st.opacity === "0") continue;
            const aria = (el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
            const vis = (el.textContent || "").replace(/\s+/g, " ").trim();
            const val =
              el instanceof HTMLInputElement && (el.type === "submit" || el.type === "button")
                ? (el.value || "").trim()
                : "";
            const candidates = [aria, vis, val].filter(Boolean);
            const exact = candidates.some((c) => c.toLowerCase() === q);
            const partial = !exact && candidates.some((c) => c.toLowerCase().includes(q));
            if (!exact && !partial) continue;
            const inMain = Boolean(closestAcrossShadow(el, 'main, [role="main"]'));
            const inViewport =
              vw > 0 && vh > 0
                ? rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw
                : true;
            const tier = exact
              ? inMain && inViewport
                ? 1
                : inViewport
                  ? 2
                  : 3
              : inMain && inViewport
                ? 4
                : 5;
            const role = (el.getAttribute("role") || el.tagName.toLowerCase()).toLowerCase();
            const name = (aria || vis || val).slice(0, 60);
            matches.push({ el, tier, role, name });
          }
          if (matches.length === 0) {
            return { winner: null as Element | null, totalCount: 0, hints: [] as Array<{ role: string; name: string }> };
          }
          let bestTier = matches[0]!.tier;
          for (const m of matches) {
            if (m.tier < bestTier) bestTier = m.tier;
          }
          const winners = matches.filter((m) => m.tier === bestTier);
          return {
            winner: winners.length === 1 ? winners[0]!.el : null,
            totalCount: winners.length,
            hints: winners.slice(0, 5).map((w) => ({ role: w.role, name: w.name })),
          };
        },
        { sel: INTERACTIVE_SEL, q: needleLower, maxScan: MAX_SCAN, ovSel: overlaySel },
      )
      .catch(() => null);

    if (resHandle) {
      try {
        const summary = await resHandle.evaluate((r) => ({
          totalCount: r.totalCount,
          hints: r.hints,
        }));
        if (summary.totalCount === 0) {
          throw new HansonError(
            "ELEMENT_NOT_INTERACTABLE",
            `No visible interactive element matched text "${needle.slice(0, 60)}"`,
            { actionType, reasonCode: "TEXT_NOT_FOUND" },
          );
        }
        if (summary.totalCount > 1) {
          throw new HansonError(
            "SELECTOR_AMBIGUOUS",
            `Text "${needle.slice(0, 60)}" matched ${summary.totalCount} visible elements; narrow the text or use a @e... ref`,
            {
              actionType,
              reasonCode: "SELECTOR_AMBIGUOUS",
              matchCount: summary.totalCount,
              candidates: JSON.stringify(summary.hints),
            },
          );
        }
        const winnerProp = await resHandle.getProperty("winner");
        const chosen = winnerProp.asElement() as TargetHandle | null;
        if (!chosen) {
          await winnerProp.dispose().catch(() => {});
          throw new HansonError(
            "ELEMENT_NOT_INTERACTABLE",
            "Target element is detached from the page",
            { actionType, reasonCode: "ELEMENT_DETACHED" },
          );
        }
        const ownerFrame = await chosen.ownerFrame().catch(() => null);
        if (!ownerFrame) {
          await chosen.dispose().catch(() => {});
          throw new HansonError(
            "ELEMENT_NOT_INTERACTABLE",
            "Target element is detached from the page",
            { actionType, reasonCode: "ELEMENT_DETACHED" },
          );
        }
        const targetUrl = ownerFrame === page.mainFrame() ? page.url() : ownerFrame.url();
        return { handle: chosen, targetUrl };
      } finally {
        void resHandle.dispose().catch(() => {});
      }
    }
  }

  // Fallback for lightweight mock pages in unit tests without `evaluateHandle`.
  const handles = await page.$$(INTERACTIVE_SEL).catch(() => []);
  const scanned = handles.slice(0, MAX_SCAN);
  for (const h of handles.slice(MAX_SCAN)) void h.dispose().catch(() => {});

  const ranked = await Promise.all(
    scanned.map(async (handle) => {
      const info = await handle
        .evaluate((el, { q, ovSel }) => {
          if (el.closest?.(ovSel)) return null;
          const rect = el.getBoundingClientRect();
          if (rect.width <= 0 || rect.height <= 0) return null;
          const st = getComputedStyle(el);
          if (st.visibility === "hidden" || st.display === "none" || st.opacity === "0") return null;
          const aria = (el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
          const vis = (el.textContent || "").replace(/\s+/g, " ").trim();
          const val =
            el instanceof HTMLInputElement && (el.type === "submit" || el.type === "button")
              ? (el.value || "").trim()
              : "";
          const candidates = [aria, vis, val].filter(Boolean);
          const exact = candidates.some((c) => c.toLowerCase() === q);
          const partial = !exact && candidates.some((c) => c.toLowerCase().includes(q));
          if (!exact && !partial) return null;
          const inMain = Boolean(el.closest('main, [role="main"]'));
          const vw = window.innerWidth || document.documentElement.clientWidth || 0;
          const vh = window.innerHeight || document.documentElement.clientHeight || 0;
          const inViewport =
            vw > 0 && vh > 0
              ? rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw
              : true;
          const tier = exact
            ? inMain && inViewport
              ? 1
              : inViewport
                ? 2
                : 3
            : inMain && inViewport
              ? 4
              : 5;
          const role = (el.getAttribute("role") || el.tagName.toLowerCase()).toLowerCase();
          const name = (aria || vis || val).slice(0, 60);
          return { tier, role, name };
        }, { q: needleLower, ovSel: overlaySel })
        .catch(() => null);
      return info ? { handle, ...info } : null;
    }),
  );

  const matches = ranked.filter((item): item is NonNullable<typeof item> => item !== null);
  if (matches.length === 0) {
    for (const h of scanned) void h.dispose().catch(() => {});
    throw new HansonError(
      "ELEMENT_NOT_INTERACTABLE",
      `No visible interactive element matched text "${needle.slice(0, 60)}"`,
      { actionType, reasonCode: "TEXT_NOT_FOUND" },
    );
  }

  let bestTier = matches[0]!.tier;
  for (const m of matches) {
    if (m.tier < bestTier) bestTier = m.tier;
  }
  const winners = matches.filter((m) => m.tier === bestTier);
  const winnerSet = new Set(winners.map((w) => w.handle));
  for (const h of scanned) {
    if (!winnerSet.has(h)) void h.dispose().catch(() => {});
  }

  if (winners.length > 1) {
    const hints = winners.slice(0, 5).map((w) => ({ role: w.role, name: w.name }));
    for (const w of winners) void w.handle.dispose().catch(() => {});
    throw new HansonError(
      "SELECTOR_AMBIGUOUS",
      `Text "${needle.slice(0, 60)}" matched ${winners.length} visible elements; narrow the text or use a @e... ref`,
      {
        actionType,
        reasonCode: "SELECTOR_AMBIGUOUS",
        matchCount: winners.length,
        candidates: JSON.stringify(hints),
      },
    );
  }

  const chosen = winners[0]!.handle;
  const ownerFrame = await chosen.ownerFrame().catch(() => null);
  if (!ownerFrame) {
    await chosen.dispose().catch(() => {});
    throw new HansonError(
      "ELEMENT_NOT_INTERACTABLE",
      "Target element is detached from the page",
      { actionType, reasonCode: "ELEMENT_DETACHED" },
    );
  }
  const targetUrl = ownerFrame === page.mainFrame() ? page.url() : ownerFrame.url();
  return { handle: chosen, targetUrl };
}

