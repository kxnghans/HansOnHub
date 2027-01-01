import type { Page } from "playwright-core";
import { resolveDestination } from "../../delivery";
import {
  HansonError,
  type InteractAction,
  type IPolicyEvaluator,
  type IStateStore,
} from "../../../contracts";
import { resolveEffectiveFilePolicy } from "../../file-policy";
import type { OwnedClientTab } from "../../tab-manager";
import {
  DELETE_ACTION_PATTERN,
  PAYMENT_IFRAME_HINT_PATTERN,
  PAYMENT_SUBMIT_PATTERN,
  detectSensitiveActionCategory,
  type TargetHandle,
} from "../common";
import { inspectClickOverlay } from "../interaction-helpers";
import { revalidateUploadsForOrigin, type UploadValidationContext } from "../upload-dispatch";
import { resolveDragDestination } from "./dom-actions";
import {
  buildSecretTargetError,
  inspectInPageCopyOrActive,
  isActivationKey,
  isEnterSubmitKey,
  isSafeSecretFieldNavKey,
  resolveBlindSecretPasteGate,
} from "./secret-guards";
import { MAX_COPY_CHARS, MAX_PASTE_CHARS } from "./types";

export interface TargetPreflightResult {
  effectiveAction: InteractAction;
  target: string;
  destination: ReturnType<typeof resolveDestination> | undefined;
  implicitSubmit: boolean;
  sensitiveCategory: ReturnType<typeof detectSensitiveActionCategory>;
  preflightUploadInfo: { combinedBytes: number; autoAllowLimit: number | null } | null;
  copiedTextResult: string | undefined;
  isBlindClipboardPaste: boolean;
  forceSecretPasteApproval: boolean;
  pasteTargetIsSecret: boolean;
  resolvedDragDest: { destX: number; destY: number } | null;
}

/**
 * Strictly read-only preflight executed BEFORE approval consumption or recovery journal entry.
 * Validates file-policy permissions, click obstructions, password redaction, secret/payment
 * targets, paste bounds, and drag destinations so invalid requests never burn one-use approvals.
 */
export async function preflightTargetInteraction(params: {
  tab: OwnedClientTab;
  targetPage: Page;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  homeDir?: string;
  action: InteractAction;
  handle: TargetHandle;
  targetUrl: string;
  currentUrl: string;
  currentOrigin: string;
  timeoutMs: number;
  uploadValidationCtx: UploadValidationContext;
}): Promise<TargetPreflightResult> {
  const {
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
  } = params;
  const { clientId, profileId } = tab;

  // Validate actual target-frame Files permission and size bounds BEFORE approval consumption.
  let preflightUploadInfo: { combinedBytes: number; autoAllowLimit: number | null } | null = null;
  if (action.type === "upload_file") {
    const checked = revalidateUploadsForOrigin(uploadValidationCtx, currentOrigin, {
      enforceAutoAllow: false,
    });
    preflightUploadInfo = {
      combinedBytes: checked.combinedBytes,
      autoAllowLimit: checked.autoAllowLimit,
    };
  } else if (action.type === "capture_download") {
    const destPolicy = resolveEffectiveFilePolicy({ store, profileId, clientId, origin: currentOrigin });
    if (!destPolicy.enabled) {
      throw new HansonError(
        "FORBIDDEN",
        "Local staging is disabled for this origin.",
        { origin: currentOrigin, reasonCode: "STAGING_DISABLED" },
      );
    }
  }

  // A confirmed pointer obstruction is known not to have dispatched. Report it
  // before consuming a one-use approval or creating an unknown-outcome record,
  // and only when this caller is allowed to read the currently owned document.
  if (
    action.type === "click" &&
    targetPage.url() === currentUrl &&
    policy.evaluateNavigation(clientId, profileId, currentUrl).allowed
  ) {
    const overlay = await inspectClickOverlay(handle, currentOrigin);
    if (
      overlay &&
      targetPage.url() === currentUrl &&
      policy.evaluateNavigation(clientId, profileId, currentUrl).allowed
    ) {
      throw new HansonError(
        "BLOCKED_BY_OVERLAY",
        "A dialog blocks the target before any click. Inspect the page before choosing what to do.",
        {
          origin: currentOrigin,
          actionType: "click",
          reasonCode: "BLOCKED_BY_OVERLAY",
          overlayKind: overlay.kind,
          overlayHasForm: overlay.hasForm,
          ...(overlay.dismissLabels ? { possibleDismissLabels: overlay.dismissLabels } : {}),
        },
      );
    }
  }

  // Automatically treat paste and password inputs as redacted so approval cards/summaries and visual overlays never expose secrets.
  let effectiveAction = action;
  if (action.type === "paste" && !action.redact) {
    effectiveAction = { ...action, redact: true };
  } else if (action.type === "fill" && !action.redact) {
    const isPasswordTarget = await handle
      .evaluate((el) => {
        if (!(el instanceof HTMLInputElement)) return false;
        const t = el.type.toLowerCase();
        const ac = (el.getAttribute("autocomplete") ?? "").toLowerCase();
        return t === "password" || ac.includes("password");
      })
      .catch(() => false);
    if (isPasswordTarget) {
      effectiveAction = { ...action, redact: true };
    }
  }

  const rawTarget = await handle
    .evaluate((el) => {
      const SKIP_TAGS = new Set(["TEMPLATE", "SCRIPT", "STYLE", "NOSCRIPT"]);
      const isHiddenElement = (node: Element): boolean => {
        if (SKIP_TAGS.has(node.tagName.toUpperCase())) return true;
        if (node.hasAttribute?.("hidden") || (node as HTMLElement).hidden === true) return true;
        if (node.getAttribute?.("aria-hidden") === "true") return true;
        const inlineStyle = node.getAttribute?.("style") ?? "";
        if (/\b(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(inlineStyle)) return true;
        if (typeof getComputedStyle === "function") {
          try {
            const style = getComputedStyle(node);
            if (style.display === "none" || style.visibility === "hidden") return true;
          } catch {
            // Ignore detached or synthetic nodes where getComputedStyle throws.
          }
        }
        return false;
      };
      const extractVisibleText = (root: Element | null | undefined): string => {
        if (!root || isHiddenElement(root)) return "";
        const childNodes = root.childNodes;
        if (!childNodes || childNodes.length === 0) {
          return typeof root.textContent === "string" ? root.textContent.replace(/\s+/g, " ").trim() : "";
        }
        const parts: string[] = [];
        const walk = (node: Node): void => {
          if (node.nodeType === 3) {
            const text = (node.nodeValue ?? "").replace(/\s+/g, " ").trim();
            if (text) parts.push(text);
            return;
          }
          if (node.nodeType !== 1) return;
          const child = node as Element;
          if (isHiddenElement(child)) return;
          const kids = child.childNodes;
          if (!kids || kids.length === 0) return;
          for (let i = 0; i < kids.length; i += 1) {
            walk(kids[i]!);
          }
        };
        for (let i = 0; i < childNodes.length; i += 1) {
          walk(childNodes[i]!);
        }
        return parts.join(" ").replace(/\s+/g, " ").trim();
      };
      const resolveVisibleLabelledBy = (node: Element | null | undefined): string => {
        const rawIds = node?.getAttribute?.("aria-labelledby")?.trim();
        if (!rawIds || !node?.ownerDocument?.getElementById) return "";
        const parts: string[] = [];
        for (const id of rawIds.split(/\s+/)) {
          if (!id) continue;
          const refEl = node.ownerDocument.getElementById(id);
          const refText = extractVisibleText(refEl);
          if (refText) parts.push(refText);
        }
        return parts.join(" ").replace(/\s+/g, " ").trim();
      };

      const control = el.closest(
        'button, a, [role="button"], [role="menuitem"], input[type="button"], input[type="submit"]',
      );
      const visibleControl = control && !isHiddenElement(control) ? control : null;
      const label =
        visibleControl?.getAttribute?.("aria-label")?.trim() ||
        resolveVisibleLabelledBy(visibleControl) ||
        (visibleControl?.tagName === "INPUT"
          ? visibleControl.getAttribute?.("value")?.trim()
          : extractVisibleText(visibleControl)) ||
        visibleControl?.getAttribute?.("title")?.trim();
      return {
        target: [
          el.id,
          el.getAttribute("name"),
          isHiddenElement(el) ? "" : el.getAttribute("aria-label"),
          el.tagName === "BUTTON" ? extractVisibleText(el).slice(0, 100) : "",
        ].join(" "),
        activationLabel: label?.trim().slice(0, 120) ?? "",
      };
    })
    .catch(() => null);
  const target = rawTarget?.target ?? "";
  const destination =
    action.type === "capture_download" && action.destination && homeDir
      ? resolveDestination(homeDir, action.destination, profileId, clientId, currentOrigin)
      : undefined;
  if (destination) effectiveAction = { ...effectiveAction, destinationBinding: JSON.stringify(destination) };

  // Fix Principle #2 false positive: clicking a text input inside a form or right-clicking never submits a form.
  // Only clicking an explicit submit/image button (or payment CTA), or pressing Enter inside a form input/button,
  // counts as an implicit submit.
  const isEnterPress =
    action.type === "press" && isEnterSubmitKey(action.key ?? action.value ?? "Enter");
  const isClick = action.type === "click" || action.type === "double_click";
  const implicitSubmit =
    ((isClick || (action.type === "press" && isActivationKey(action.key ?? action.value ?? "Enter"))) &&
      DELETE_ACTION_PATTERN.test(rawTarget?.activationLabel ?? "")) ||
    ((isClick || isEnterPress) &&
      (PAYMENT_SUBMIT_PATTERN.test(target) ||
        PAYMENT_SUBMIT_PATTERN.test(rawTarget?.activationLabel ?? "") ||
        (await handle
          .evaluate((el, enterPress) => {
            if (el instanceof HTMLButtonElement) {
              return Boolean(el.form) && (el.type === "submit" || !el.getAttribute("type"));
            }
            if (el instanceof HTMLInputElement && Boolean(el.form)) {
              if (el.type === "submit" || el.type === "image") return true;
              if (
                enterPress &&
                (el.type === "text" ||
                  el.type === "email" ||
                  el.type === "search" ||
                  el.type === "url" ||
                  el.type === "tel" ||
                  el.type === "number" ||
                  el.type === "password")
              ) {
                return true;
              }
            }
            return false;
          }, isEnterPress)
          .catch(() => false))));

  const sensitiveCategory =
    detectSensitiveActionCategory(effectiveAction.type, rawTarget?.activationLabel ?? "") ??
    detectSensitiveActionCategory(effectiveAction.type, target) ??
    detectSensitiveActionCategory(effectiveAction.type, effectiveAction.selector);

  // Preflight validation BEFORE approval consumption or recovery journal entry so invalid
  // secret targets, oversized pastes, or invalid drag destinations never burn one-use approvals.
  let copiedTextResult: string | undefined;
  const isBlindClipboardPaste = effectiveAction.type === "paste" && effectiveAction.value === undefined;
  let forceSecretPasteApproval = false;
  let pasteTargetIsSecret = false;
  if (
    effectiveAction.type === "copy" ||
    effectiveAction.type === "paste" ||
    effectiveAction.type === "press" ||
    effectiveAction.type === "check" ||
    effectiveAction.type === "uncheck"
  ) {
    if (targetUrl !== targetPage.url() && PAYMENT_IFRAME_HINT_PATTERN.test(targetUrl)) {
      throw buildSecretTargetError(true, currentOrigin, effectiveAction.type);
    }
    const secCheck = await inspectInPageCopyOrActive(
      targetPage,
      effectiveAction.type === "copy" ? "copy" : "check_active",
      MAX_COPY_CHARS,
      handle,
    );
    if (secCheck.isPaymentFrame) {
      throw buildSecretTargetError(true, currentOrigin, effectiveAction.type);
    }
    if (isBlindClipboardPaste) {
      const gate = resolveBlindSecretPasteGate(policy, clientId, profileId, currentOrigin);
      if (gate === "block") {
        throw buildSecretTargetError(false, currentOrigin, "paste");
      }
      forceSecretPasteApproval = gate === "ask";
      pasteTargetIsSecret = secCheck.blockedSecret;
    } else if (secCheck.blockedSecret) {
      if (effectiveAction.type === "press") {
        const rawPressKey = effectiveAction.key ?? effectiveAction.value ?? "Enter";
        if (!isSafeSecretFieldNavKey(rawPressKey, effectiveAction.modifiers)) {
          throw buildSecretTargetError(false, currentOrigin, "press");
        }
      } else {
        throw buildSecretTargetError(false, currentOrigin, effectiveAction.type);
      }
    }
    if (effectiveAction.type === "copy") {
      copiedTextResult = secCheck.text.slice(0, MAX_COPY_CHARS);
    }
  }
  if (
    effectiveAction.type === "paste" &&
    !isBlindClipboardPaste &&
    (effectiveAction.value ?? "").length > MAX_PASTE_CHARS
  ) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Paste text exceeds maximum length (${MAX_PASTE_CHARS} chars)`,
      { reasonCode: "PASTE_TOO_LARGE", maxChars: MAX_PASTE_CHARS },
    );
  }
  let resolvedDragDest: { destX: number; destY: number } | null = null;
  if (effectiveAction.type === "drag") {
    resolvedDragDest = await resolveDragDestination({
      page: targetPage,
      action: effectiveAction,
      timeoutMs,
      pageOrigin: currentOrigin,
      policy,
      clientId,
      profileId,
    });
  }

  return {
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
  };
}
