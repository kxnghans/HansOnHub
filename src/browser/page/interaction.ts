import { Readable } from "node:stream";
import type { Page } from "playwright-core";
import { assertRequestNotAborted } from "../../core/recovery";
import { resolveDestination } from "../delivery";
import {
  PUSH_CHALLENGE_SELECTOR,
  QR_CHALLENGE_SELECTOR,
} from "../local-login";
import {
  HansonError,
  isHansonError,
  type InteractAction,
  type InteractResult,
  type IPolicyEvaluator,
  type IStateStore,
} from "../../contracts";
import { hasAnyEffectiveFileAccess, resolveEffectiveFilePolicy } from "../file-policy";
import {
  MAX_CONFIGURABLE_STAGING_FILE_BYTES,
  removeOwnedStagedFile,
  resolveStagedUploadFile,
  saveCapturedDownload,
} from "../staging";
import type { OwnedClientTab } from "../tab-manager";
import { resetPageToBlank } from "./auth-observation";
import {
  INTERACT_TIMEOUT_MS,
  PAYMENT_IFRAME_HINT_SOURCE,
  PAYMENT_SUBMIT_PATTERN,
  clampInt,
  detectSensitiveActionCategory,
  normalizeUploadStagingPaths,
  resolveTargetPage,
  retryOnContextDestroyed,
  safeCanonicalOrigin,
  summarizeActionTarget,
  summarizeOpenPopups,
  type TargetHandle,
} from "./common";
import {
  classifyPlaywrightInteractionError,
  enforceInteractionPolicy,
  formatReadableBytes,
  inspectClickOverlay,
  inspectPointHit,
  resolveInteractionTarget,
  resolveTextTarget,
} from "./interaction-helpers";
import {
  dispatchUploadAction,
  enforceLargeUploadApproval,
  revalidateUploadsForOrigin,
  type UploadValidationContext,
} from "./upload-dispatch";
import {
  dispatchDownloadAction,
  evaluatePreClickDownloadApproval,
  type DownloadApprovalState,
} from "./download-dispatch";

const MAX_COPY_CHARS = 8_192;
const MAX_PASTE_CHARS = 16_384;

function buildSecretTargetError(isPaymentFrame: boolean, origin: string, actionType: InteractAction["type"]): HansonError {
  return new HansonError(
    "FORBIDDEN",
    isPaymentFrame
      ? "Direct interaction with a payment iframe or card field is blocked. Use fill_payment_method or Take Over instead."
      : "Direct interaction with a secret or password field is blocked. Use sign_in, insert_secret, or Take Over instead.",
    {
      origin,
      actionType,
      reasonCode: isPaymentFrame ? "PAYMENT_FRAME_TARGET_BLOCKED" : "SECRET_FIELD_TARGET_BLOCKED",
    },
  );
}

async function insertTextViaCdp(page: Page, text: string): Promise<void> {
  const ctx = typeof page.context === "function" ? page.context() : null;
  if (!ctx || typeof ctx.newCDPSession !== "function") {
    await page.keyboard.insertText(text);
    return;
  }
  const cdp = await ctx.newCDPSession(page);
  try {
    await cdp.send("Input.insertText", { text });
  } finally {
    await cdp.detach().catch(() => {});
  }
}

async function inspectInPageCopyOrActive(
  page: Page,
  mode: "copy" | "check_active",
  maxChars: number,
  targetHandle?: TargetHandle,
): Promise<{ text: string; blockedSecret: boolean; isPaymentFrame: boolean; label: string; implicitSubmit: boolean }> {
  return page.evaluate(
    ({ elArg, mode: m, maxChars: limit, paymentHintSrc }) => {
      const SENSITIVE_AC = new Set([
        "current-password",
        "new-password",
        "one-time-code",
        "cc-number",
        "cc-csc",
        "cc-exp",
        "cc-exp-month",
        "cc-exp-year",
      ]);
      const paymentRe = new RegExp(paymentHintSrc, "i");

      const isSecretEl = (el: Element | null): { secret: boolean; payment: boolean } => {
        let cur: Element | null = el;
        for (let d = 0; cur && d < 16; d += 1) {
          if (cur.getAttribute?.("data-hansonhub-secret-field") === "1") {
            return { secret: true, payment: cur.tagName === "IFRAME" };
          }
          if (cur.tagName === "IFRAME") {
            const hint = [
              cur.getAttribute("name") || "",
              cur.getAttribute("id") || "",
              cur.getAttribute("title") || "",
              cur.getAttribute("src") || "",
            ].join(" ");
            if (paymentRe.test(hint)) return { secret: true, payment: true };
          }
          if (cur instanceof HTMLInputElement && (cur.type || "").toLowerCase() === "password") {
            return { secret: true, payment: false };
          }
          const ac = (cur.getAttribute?.("autocomplete") || "").toLowerCase();
          if (ac && ac.split(/\s+/).some((tok) => SENSITIVE_AC.has(tok))) {
            return { secret: true, payment: false };
          }
          cur = cur.parentElement;
        }
        return { secret: false, payment: false };
      };

      const elementContainsSecret = (el: Element | null): boolean => {
        if (!el) return false;
        if (isSecretEl(el).secret) return true;
        if (typeof el.querySelector === "function") {
          return Boolean(el.querySelector('input[type="password" i], [data-hansonhub-secret-field="1"]'));
        }
        return false;
      };

      const nodeIsSecret = (node: Node | null): boolean => {
        if (!node) return false;
        return isSecretEl(node.nodeType === 1 ? (node as Element) : node.parentElement).secret;
      };

      let win: Window = window;
      let active: Element | null = elArg ?? document.activeElement;
      if (!elArg) {
        let doc: Document = document;
        for (let depth = 0; depth < 4 && active && active.tagName === "IFRAME"; depth += 1) {
          const iframe = active as HTMLIFrameElement;
          const sec = isSecretEl(iframe);
          if (sec.secret) {
            return { text: "", blockedSecret: true, isPaymentFrame: sec.payment, label: "", implicitSubmit: false };
          }
          let innerDoc: Document | null = null;
          let innerWin: Window | null = null;
          try {
            innerDoc = iframe.contentDocument;
            innerWin = iframe.contentWindow;
          } catch {
            innerDoc = null;
          }
          if (!innerDoc || !innerWin) {
            const hint = [
              iframe.getAttribute("name") || "",
              iframe.getAttribute("id") || "",
              iframe.getAttribute("title") || "",
              iframe.getAttribute("src") || "",
            ].join(" ");
            const isPay = paymentRe.test(hint);
            if (isPay || /(?:password|passcode|cvv|cvc|pan)/i.test(hint)) {
              return { text: "", blockedSecret: true, isPaymentFrame: isPay, label: "", implicitSubmit: false };
            }
            break;
          }
          doc = innerDoc;
          win = innerWin;
          active = doc.activeElement;
        }
      }

      const activeSec = isSecretEl(active);
      if (activeSec.secret) {
        return { text: "", blockedSecret: true, isPaymentFrame: activeSec.payment, label: "", implicitSubmit: false };
      }

      const label = active
        ? [
            active.id || "",
            active.getAttribute("name") || "",
            active.getAttribute("aria-label") || "",
            (active.tagName === "BUTTON" || active.tagName === "A"
              ? (active.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120)
              : ""),
          ]
            .filter(Boolean)
            .join(" ")
        : "";
      const implicitSubmit = Boolean(
        active &&
          ((active instanceof HTMLButtonElement &&
            Boolean(active.form) &&
            (active.type === "submit" || !active.getAttribute("type"))) ||
            (active instanceof HTMLInputElement &&
              Boolean(active.form) &&
              (active.type === "submit" || active.type === "image" || active.type === "text" || active.type === "email" || active.type === "search"))),
      );

      if (m === "check_active") {
        return { text: "", blockedSecret: false, isPaymentFrame: false, label, implicitSubmit };
      }

      // Strictly in-page DOM selection or non-secret input value — NEVER reads host OS clipboard.
      if (!elArg) {
        const sel = typeof win.getSelection === "function" ? win.getSelection() : null;
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          if (nodeIsSecret(sel.anchorNode) || nodeIsSecret(sel.focusNode)) {
            return { text: "", blockedSecret: true, isPaymentFrame: false, label, implicitSubmit };
          }
          const ancestor = range?.commonAncestorContainer ?? null;
          if (
            ancestor &&
            ancestor.nodeType === 1 &&
            elementContainsSecret(ancestor as Element) &&
            sel.toString().length > 0
          ) {
            return { text: "", blockedSecret: true, isPaymentFrame: false, label, implicitSubmit };
          }
          if (ancestor && isSecretEl(ancestor.nodeType === 1 ? (ancestor as Element) : ancestor.parentElement).secret) {
            return { text: "", blockedSecret: true, isPaymentFrame: false, label, implicitSubmit };
          }
          const selected = sel.toString();
          if (selected.length > 0) {
            return { text: selected.slice(0, limit), blockedSecret: false, isPaymentFrame: false, label, implicitSubmit };
          }
        }
      }

      if (active) {
        if (elementContainsSecret(active)) {
          return { text: "", blockedSecret: true, isPaymentFrame: false, label, implicitSubmit };
        }
        const tag = (active.tagName || "").toUpperCase();
        if (tag === "INPUT" || tag === "TEXTAREA") {
          const input = active as HTMLInputElement | HTMLTextAreaElement;
          const val = typeof input.value === "string" ? input.value : "";
          const start = typeof input.selectionStart === "number" ? input.selectionStart : null;
          const end = typeof input.selectionEnd === "number" ? input.selectionEnd : null;
          const slice = start !== null && end !== null && end > start ? val.slice(start, end) : val;
          return { text: slice.slice(0, limit), blockedSecret: false, isPaymentFrame: false, label, implicitSubmit };
        }
        if ((active as HTMLElement).isContentEditable || elArg) {
          const text = ((active as HTMLElement).innerText || active.textContent || "").trim();
          return { text: text.slice(0, limit), blockedSecret: false, isPaymentFrame: false, label, implicitSubmit };
        }
      }

      return { text: "", blockedSecret: false, isPaymentFrame: false, label, implicitSubmit };
    },
    { elArg: targetHandle ?? null, mode, maxChars, paymentHintSrc: PAYMENT_IFRAME_HINT_SOURCE },
  );
}

export async function executeInteraction(params: {
  tab: OwnedClientTab;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  homeDir?: string;
  action: InteractAction;
  dashboardBaseUrl?: string;
  onTargetPage?: (page: Page) => void;
  /** Optional pre-dispatch hook invoked right before policy approval consumption & synthetic input. */
  beforeDispatch?: (targetPage: Page) => Promise<void>;
}): Promise<InteractResult> {
  const { tab, policy, store, homeDir, action, dashboardBaseUrl, beforeDispatch } = params;
  const { interceptor, clientId, profileId } = tab;
  const targetPage = resolveTargetPage(tab, action.popupIndex);
  params.onTargetPage?.(targetPage);

  const pageUrl = targetPage.url();
  const pageOrigin = safeCanonicalOrigin(pageUrl);
  if (!pageOrigin) {
    throw new HansonError("ORIGIN_NOT_ALLOWED", "No active allowed page available for interaction");
  }

  await interceptor.ensureAttached();
  assertRequestNotAborted(action.type);
  const timeoutMs = clampInt(action.timeoutMs, 100, 30_000, INTERACT_TIMEOUT_MS);

  // Page-level `wait` primitive (selector, text, or load/networkidle settle).
  if (action.type === "wait") {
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
    const hasText = Boolean(action.value && action.value.trim().length > 0);
    try {
      if (hasSelector) {
        await targetPage
          .locator(action.selector.trim())
          .first()
          .waitFor({ state: "visible", timeout: timeoutMs });
      } else if (hasText) {
        await targetPage
          .getByText(action.value!.trim())
          .first()
          .waitFor({ state: "visible", timeout: timeoutMs });
      } else {
        // Default to "load" rather than "networkidle" so streaming SPAs (Gemini, mail apps)
        // don't hang until timeout and report a misleading SELECTOR_TIMEOUT.
        await targetPage.waitForLoadState(action.waitUntil ?? "load", {
          timeout: timeoutMs,
        });
      }
    } catch (err) {
      if (!hasSelector && !hasText) {
        throw new HansonError(
          "BROWSER_UNAVAILABLE",
          `Timed out waiting for page state (${action.waitUntil ?? "load"}). Pass a selector or value text to wait for a specific element.`,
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

  // Page-level read-only `scroll` primitive (direction/delta or scroll selector into view).
  if (action.type === "scroll") {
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
    });

    const runScroll = async () => {
      if (action.selector.trim().length > 0) {
        await targetPage
          .locator(action.selector.trim())
          .first()
          .scrollIntoViewIfNeeded({ timeout: timeoutMs });
      } else {
        await targetPage.evaluate(
          ({
            direction,
            deltaY,
            deltaX,
          }: {
            direction?: "down" | "up" | "top" | "bottom";
            deltaY?: number;
            deltaX?: number;
          }) => {
            if (direction === "top") {
              window.scrollTo({ top: 0, behavior: "instant" });
              return;
            }
            if (direction === "bottom") {
              window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
              return;
            }
            const step = Math.max(240, Math.round(window.innerHeight * 0.75));
            const dy =
              typeof deltaY === "number"
                ? deltaY
                : direction === "up"
                  ? -step
                  : step;
            const dx = typeof deltaX === "number" ? deltaX : 0;
            window.scrollBy({ top: dy, left: dx, behavior: "instant" });
          },
          {
            direction: action.direction,
            deltaY: action.deltaY,
            deltaX: action.deltaX,
          }
        );
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    };

    try {
      await (tab.humanActivity ? tab.humanActivity.runAsAgent(runScroll) : runScroll());
    } catch (err) {
      throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
    }

    const metrics = await retryOnContextDestroyed(targetPage, () =>
      targetPage.evaluate(() => {
        const scrollY = Math.round(window.scrollY || document.documentElement.scrollTop || 0);
        const scrollX = Math.round(window.scrollX || document.documentElement.scrollLeft || 0);
        const scrollHeight = Math.round(
          Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0)
        );
        const viewportHeight = Math.round(window.innerHeight || 0);
        return {
          scrollX,
          scrollY,
          scrollHeight,
          viewportHeight,
          atTop: scrollY <= 2,
          atBottom: scrollY + viewportHeight >= scrollHeight - 2,
        };
      })
    ).catch(() => ({
      scrollX: 0,
      scrollY: 0,
      scrollHeight: 0,
      viewportHeight: 0,
      atTop: true,
      atBottom: false,
    }));

    const finalUrl = targetPage.url();
    const finalOrigin = safeCanonicalOrigin(finalUrl);
    if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
      await resetPageToBlank(targetPage);
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during scroll", {
        origin: finalOrigin,
      });
    }

    return {
      executed: true,
      status: "executed",
      url: finalUrl,
      origin: finalOrigin,
      reasonCode,
      message: `Scrolled to y=${metrics.scrollY}/${metrics.scrollHeight}`,
      scrollReceipt: metrics,
    };
  }

  // Page-level native JS `dialog` primitive (handles pending alert/confirm/prompt or arms next dialog).
  if (action.type === "dialog") {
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
    const promptText = action.dialogAction !== undefined ? action.value : undefined;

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
    tab.armedDialog = { action: dialogAction, promptText };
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

  // Post-verified cleanup of one client-owned managed staged capture to keep disk usage flat
  // across multi-hundred-GB / 1 TB multi-file folder transfers.
  if (action.type === "cleanup_staged_file") {
    if (!homeDir) {
      throw new HansonError("INTERNAL_ERROR", "Staging home directory is not configured");
    }
    const targetPath = action.stagingPath?.trim() || action.stagingPaths?.[0]?.trim() || "";
    if (!targetPath) {
      throw new HansonError("VALIDATION_ERROR", "cleanup_staged_file requires stagingPath");
    }
    const navDecision = policy.evaluateNavigation(clientId, profileId, pageUrl);
    if (!navDecision.allowed) {
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Current page origin is not authorized", {
        origin: navDecision.origin ?? pageOrigin,
        reasonCode: navDecision.reasonCode,
      });
    }
    enforceInteractionPolicy({
      policy,
      store,
      clientId,
      profileId,
      currentUrl: pageUrl,
      currentOrigin: pageOrigin,
      action,
      dashboardBaseUrl,
    });
    const canCleanSourceOrigin = (sourceOrigin: string): boolean =>
      policy.evaluateNavigation(clientId, profileId, sourceOrigin).allowed &&
      resolveEffectiveFilePolicy({ store, profileId, clientId, origin: sourceOrigin }).enabled;
    const cleanupReceipt = removeOwnedStagedFile({
      homeDir,
      profileId,
      clientId,
      stagingPath: targetPath,
      canUseSourceOrigin: canCleanSourceOrigin,
    });
    return {
      executed: true,
      status: "executed",
      url: pageUrl,
      origin: pageOrigin,
      reasonCode: "CLEANED_UP",
      message: `Removed staged capture '${cleanupReceipt.stagingRelativePath}' (freed ${formatReadableBytes(cleanupReceipt.freedBytes)})`,
      cleanupReceipt,
    };
  }

  const canUseSourceOrigin = (sourceOrigin: string): boolean =>
    policy.evaluateNavigation(clientId, profileId, sourceOrigin).allowed &&
    resolveEffectiveFilePolicy({ store, profileId, clientId, origin: sourceOrigin }).enabled;

  // Opt-in staging gate for sandboxed local file uploads and download capture.
  // Check pageOrigin OR any site-level override (for cross-origin target iframes) before resolving target handle.
  if (action.type === "upload_file" || action.type === "capture_download") {
    const pagePolicy = resolveEffectiveFilePolicy({ store, profileId, clientId, origin: pageOrigin });
    const anyFileAccess =
      pagePolicy.enabled ||
      hasAnyEffectiveFileAccess({ store, policy, profileId, clientId });
    if (!anyFileAccess) {
      throw new HansonError(
        "FORBIDDEN",
        "Local staging is disabled for this profile. Enable Files to allow sandboxed uploads or downloads.",
        {
          origin: pageOrigin,
          reasonCode: "STAGING_DISABLED",
        }
      );
    }
    if (!homeDir) {
      throw new HansonError("INTERNAL_ERROR", "Staging home directory is not configured");
    }
  }

  // Validate staged upload path syntax, containment, and provenance before resolving target frame
  // so bad paths never burn approvals; target-frame size limits are enforced once targetUrl is resolved.
  let rawUploadPaths: string[] = [];
  if (action.type === "upload_file" && homeDir) {
    rawUploadPaths = normalizeUploadStagingPaths(action);
    if (rawUploadPaths.length === 0) {
      throw new HansonError("VALIDATION_ERROR", "Missing staged upload path");
    }
    const hardCap =
      action.maxBytes !== undefined
        ? Math.min(MAX_CONFIGURABLE_STAGING_FILE_BYTES, action.maxBytes)
        : MAX_CONFIGURABLE_STAGING_FILE_BYTES;
    let combinedBytes = 0;
    for (const rawPath of rawUploadPaths) {
      const staged = resolveStagedUploadFile(homeDir, rawPath, hardCap, {
        profileId,
        clientId,
        canUseSourceOrigin,
      });
      combinedBytes += staged.bytes;
      if (combinedBytes > hardCap) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Combined staged upload files exceed maximum allowed upload size",
          { reasonCode: "STAGING_FILE_TOO_LARGE", bytes: combinedBytes, maxBytes: hardCap }
        );
      }
    }
  }

  // `Files`-gated PDF printing via CDP `Page.printToPDF`, masking secret/challenge elements.
  if (action.type === "print_to_pdf") {
    const filePolicy = resolveEffectiveFilePolicy({ store, profileId, clientId, origin: pageOrigin });
    if (!filePolicy.enabled) {
      throw new HansonError(
        "FORBIDDEN",
        "Local staging is disabled for this profile. Enable Files to print pages to PDF.",
        { origin: pageOrigin, reasonCode: "STAGING_DISABLED" },
      );
    }
    if (!homeDir) {
      throw new HansonError("INTERNAL_ERROR", "Staging home directory is not configured");
    }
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
    });

    const maskSelector = `[data-hansonhub-secret-field="1"],[data-hansonhub-challenge-redact="1"],${QR_CHALLENGE_SELECTOR},${PUSH_CHALLENGE_SELECTOR},input[type="password"]`;
    const ctx = typeof targetPage.context === "function" ? targetPage.context() : null;
    if (!ctx || typeof ctx.newCDPSession !== "function") {
      throw new HansonError("BROWSER_UNAVAILABLE", "CDP session unavailable for print_to_pdf");
    }
    const cdp = await ctx.newCDPSession(targetPage);
    let pdfBuffer: Buffer;
    try {
      await targetPage
        .evaluate((sel: string) => {
          for (const el of Array.from(document.querySelectorAll(sel))) {
            if (!(el instanceof HTMLElement)) continue;
            el.setAttribute("data-hh-pdf-orig-style", el.getAttribute("style") ?? "");
            el.style.setProperty("visibility", "hidden", "important");
            if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
              el.setAttribute("data-hh-pdf-orig-val", el.value);
              el.value = "";
            }
          }
        }, maskSelector)
        .catch(() => {});
      const pdfResult = await cdp.send("Page.printToPDF", { printBackground: true });
      pdfBuffer = Buffer.from(pdfResult.data, "base64");
    } finally {
      await targetPage
        .evaluate(() => {
          for (const el of Array.from(document.querySelectorAll("[data-hh-pdf-orig-style]"))) {
            if (!(el instanceof HTMLElement)) continue;
            const origStyle = el.getAttribute("data-hh-pdf-orig-style") ?? "";
            if (origStyle) el.setAttribute("style", origStyle);
            else el.removeAttribute("style");
            el.removeAttribute("data-hh-pdf-orig-style");
            if (el.hasAttribute("data-hh-pdf-orig-val")) {
              if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
                el.value = el.getAttribute("data-hh-pdf-orig-val") ?? "";
              }
              el.removeAttribute("data-hh-pdf-orig-val");
            }
          }
        })
        .catch(() => {});
      await cdp.detach().catch(() => {});
    }

    const effectiveMaxBytes =
      action.maxBytes !== undefined
        ? Math.min(filePolicy.maxFileBytes ?? MAX_CONFIGURABLE_STAGING_FILE_BYTES, action.maxBytes)
        : (filePolicy.maxFileBytes ?? MAX_CONFIGURABLE_STAGING_FILE_BYTES);
    const titleBase = (await targetPage.title().catch(() => "page"))
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "page";
    const filename = `${titleBase}.pdf`;
    const downloadReceipt = await saveCapturedDownload({
      homeDir,
      profileId,
      clientId,
      origin: pageOrigin,
      maxBytes: effectiveMaxBytes,
      diskReserveBytes: filePolicy.diskReserveBytes,
      retentionMs: filePolicy.retentionMs,
      download: {
        suggestedFilename: () => filename,
        isStreamingCdp: true,
        expectedBytes: pdfBuffer.byteLength,
        createReadStream: async () => Readable.from([pdfBuffer]),
        cancel: async () => {},
        delete: async () => {},
      },
    });
    return {
      executed: true,
      status: "executed",
      url: pageUrl,
      origin: pageOrigin,
      reasonCode,
      message: `Printed page to PDF '${downloadReceipt.filename}' (${downloadReceipt.bytes} bytes)`,
      downloadReceipt,
    };
  }

  // Page-level `wheel` primitive with optional `(x, y)` viewport coordinates.
  if (action.type === "wheel") {
    const hasCoords = action.x !== undefined && action.y !== undefined;
    if (hasCoords) {
      const hit = await inspectPointHit(targetPage, action.x!, action.y!);
      if (hit.outOfBounds) {
        throw new HansonError(
          "VALIDATION_ERROR",
          `Pointer coordinates (${action.x}, ${action.y}) are outside active viewport bounds (${hit.viewportWidth}x${hit.viewportHeight})`,
          { reasonCode: "COORDINATES_OUT_OF_BOUNDS", x: action.x!, y: action.y! },
        );
      }
    }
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
    });
    const runWheel = async () => {
      if (hasCoords) {
        await targetPage.mouse.move(action.x!, action.y!);
      }
      await targetPage.mouse.wheel(action.deltaX ?? 0, action.deltaY ?? 0);
      await new Promise((resolve) => setTimeout(resolve, 60));
    };
    try {
      await (tab.humanActivity ? tab.humanActivity.runAsAgent(runWheel) : runWheel());
    } catch (err) {
      throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
    }
    const finalUrl = targetPage.url();
    const finalOrigin = safeCanonicalOrigin(finalUrl);
    if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
      await resetPageToBlank(targetPage);
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during wheel", {
        origin: finalOrigin,
      });
    }
    return {
      executed: true,
      status: "executed",
      url: finalUrl,
      origin: finalOrigin,
      reasonCode,
      message: `Dispatched wheel (${action.deltaX ?? 0}, ${action.deltaY ?? 0})`,
    };
  }

  const hasSelector = action.selector.trim().length > 0;
  const hasCoords = action.x !== undefined && action.y !== undefined;
  const hasTextFallback = Boolean(action.text && action.text.trim().length > 0);
  const runAgentInput = <T>(fn: () => Promise<T>): Promise<T> =>
    tab.humanActivity ? tab.humanActivity.runAsAgent(fn) : fn();

  // Selector-optional page-level `press` (inspects `document.activeElement` for submit/secret gating).
  if (action.type === "press" && !hasSelector && !hasCoords && !hasTextFallback) {
    const key = action.key ?? action.value ?? "Enter";
    const activeInfo = await inspectInPageCopyOrActive(targetPage, "check_active", MAX_COPY_CHARS);
    const implicitSubmit =
      key === "Enter" && (activeInfo.implicitSubmit || PAYMENT_SUBMIT_PATTERN.test(activeInfo.label));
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
    const dispatch = store?.recovery?.begin(profileId, clientId, pageOrigin, {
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

  // Page-level / focused `copy` (strictly in-page DOM selection or non-secret input value; NEVER host OS clipboard).
  if (action.type === "copy" && !hasSelector && !hasCoords && !hasTextFallback) {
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

  // Page-level / focused `paste` via CDP `Input.insertText` (refuses secret/password/payment targets).
  if (action.type === "paste" && !hasSelector && !hasCoords && !hasTextFallback) {
    const pasteText = action.value ?? "";
    if (pasteText.length > MAX_PASTE_CHARS) {
      throw new HansonError(
        "VALIDATION_ERROR",
        `Paste text exceeds maximum length (${MAX_PASTE_CHARS} chars)`,
        { reasonCode: "PASTE_TOO_LARGE", maxChars: MAX_PASTE_CHARS },
      );
    }
    const activeInfo = await inspectInPageCopyOrActive(targetPage, "check_active", MAX_COPY_CHARS);
    if (activeInfo.blockedSecret) {
      throw buildSecretTargetError(activeInfo.isPaymentFrame, pageOrigin, "paste");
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
    });
    const dispatch = store?.recovery?.begin(profileId, clientId, pageOrigin, {
      action: "paste",
      targetSummary: summarizeActionTarget(action),
    });
    const complete = () => {
      if (dispatch) store?.recovery?.finish(profileId, dispatch);
    };
    try {
      assertRequestNotAborted("paste");
      await runAgentInput(() => insertTextViaCdp(targetPage, pasteText));
      complete();
    } catch (err) {
      complete();
      throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
    }
    return {
      executed: true,
      status: "executed",
      ...(action.approvalId ? { approvalId: action.approvalId } : {}),
      url: targetPage.url(),
      origin: safeCanonicalOrigin(targetPage.url()) ?? pageOrigin,
      reasonCode,
      message: "Pasted text into active element",
    };
  }

  // Coordinate-scoped pointer actions with mandatory server-side `elementFromPoint(x, y)` hit-testing.
  if (
    !hasSelector &&
    hasCoords &&
    ["click", "double_click", "hover", "right_click", "drag", "copy", "paste"].includes(action.type)
  ) {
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
    if (hit.blockedSecret && action.type !== "hover") {
      throw buildSecretTargetError(hit.isPaymentFrame, pageOrigin, action.type);
    }
    if (action.type === "drag") {
      if (action.toX === undefined || action.toY === undefined) {
        throw new HansonError("VALIDATION_ERROR", 'Action "drag" requires toX and toY destination coordinates');
      }
      const dropHit = await inspectPointHit(targetPage, action.toX, action.toY);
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
    }

    const sensitiveCategory = detectSensitiveActionCategory(action.type, hit.label);
    const shouldEscalateSubmit =
      (action.type === "click" || action.type === "double_click" || action.type === "right_click") &&
      (hit.implicitSubmit || hit.paymentSubmit);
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
      if (pasteText.length > MAX_PASTE_CHARS) {
        throw new HansonError(
          "VALIDATION_ERROR",
          `Paste text exceeds maximum length (${MAX_PASTE_CHARS} chars)`,
          { reasonCode: "PASTE_TOO_LARGE", maxChars: MAX_PASTE_CHARS },
        );
      }
      assertRequestNotAborted("paste");
      await runAgentInput(async () => {
        await targetPage.mouse.click(px, py);
        await insertTextViaCdp(targetPage, pasteText);
      });
      return {
        executed: true,
        status: "executed",
        ...(action.approvalId ? { approvalId: action.approvalId } : {}),
        url: targetPage.url(),
        origin: safeCanonicalOrigin(targetPage.url()) ?? pageOrigin,
        reasonCode,
        message: "Pasted text at coordinates",
      };
    }

    const isReadOnlyPointer = action.type === "hover";
    const dispatch = isReadOnlyPointer
      ? undefined
      : store?.recovery?.begin(profileId, clientId, pageOrigin, {
          action: action.type,
          targetSummary: summarizeActionTarget(action),
        });
    const complete = () => {
      if (dispatch) store?.recovery?.finish(profileId, dispatch);
    };
    try {
      assertRequestNotAborted(action.type);
      await runAgentInput(async () => {
        switch (action.type) {
          case "hover":
            await targetPage.mouse.move(px, py);
            break;
          case "click":
            await targetPage.mouse.click(px, py, { button: action.button ?? "left", clickCount: 1 });
            break;
          case "double_click":
            await targetPage.mouse.click(px, py, { button: action.button ?? "left", clickCount: 2 });
            break;
          case "right_click":
            await targetPage.mouse.click(px, py, { button: "right", clickCount: 1 });
            break;
          case "drag": {
            const btn = action.button ?? "left";
            await targetPage.mouse.move(px, py);
            await targetPage.mouse.down({ button: btn });
            await targetPage.mouse.move(action.toX!, action.toY!, { steps: action.steps ?? 10 });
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
  }

  const { handle, targetUrl } =
    !hasSelector && hasTextFallback
      ? await resolveTextTarget(targetPage, action.text!, action.type)
      : await resolveInteractionTarget(
          targetPage,
          action.selector,
          action.type,
          timeoutMs,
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
    });
  } finally {
    if (!action.selector.startsWith("@e")) await handle.dispose().catch(() => {});
  }
}

/**
 * A best-effort, read-only signal for the center of an in-view click target in
 * the top-level document. No scroll, dispatch, raw DOM text or actionable locator
 * leaves the probe. Ambiguous hits are left to normal Playwright actionability.
 */

async function authorizeAndDispatch(params: {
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

  // Validate actual target-frame Files permission and size bounds BEFORE approval consumption.
  let preflightUploadInfo:
    | { combinedBytes: number; autoAllowLimit: number | null }
    | null = null;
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
  if (action.type === "click" && targetPage.url() === currentUrl &&
      policy.evaluateNavigation(clientId, profileId, currentUrl).allowed) {
    const overlay = await inspectClickOverlay(handle, currentOrigin);
    if (overlay && targetPage.url() === currentUrl &&
        policy.evaluateNavigation(clientId, profileId, currentUrl).allowed) {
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
        }
      );
    }
  }

  // Automatically treat password inputs as redacted so approval cards/summaries never expose secrets.
  let effectiveAction = action;
  if (action.type === "fill" && !action.redact) {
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

  const target = await handle.evaluate(el => [el.id, el.getAttribute("name"), el.getAttribute("aria-label"),
    el.tagName === "BUTTON" ? el.textContent?.slice(0,100) : ""].join(" ")).catch(() => "");
  const destination=action.type==="capture_download" && action.destination && homeDir
    ? resolveDestination(homeDir,action.destination,profileId,clientId,currentOrigin) : undefined;
  if (destination) effectiveAction={...effectiveAction,destinationBinding:JSON.stringify(destination)};
  const implicitSubmit=(action.type==="click" || action.type==="double_click" || action.type==="right_click" ||
    (action.type==="press" && (action.key??action.value??"Enter")==="Enter")) &&
    (PAYMENT_SUBMIT_PATTERN.test(target) ||
      await handle.evaluate(el=>el instanceof HTMLButtonElement || el instanceof HTMLInputElement
        ? !!el.form && (el.type==="submit" || el.type==="image" || el.type==="text") : false).catch(()=>false));
  const sensitiveCategory = detectSensitiveActionCategory(
    effectiveAction.type,
    effectiveAction.selector + " " + target
  );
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
  });

  interceptor.clearLastBlocked();

  let downloadReceipt: InteractResult["downloadReceipt"];
  let uploadReceipt: InteractResult["uploadReceipt"];

  const targetSummary = `${effectiveAction.type}(${effectiveAction.selector ?? ""})`.slice(0, 120);
  const dispatch = store?.recovery?.begin(profileId, clientId, currentOrigin, {
    action: effectiveAction.type,
    targetSummary,
  });
  const complete = () => { if (dispatch) store?.recovery?.finish(profileId,dispatch); };
  const runAgentInput = <T>(fn: () => Promise<T>): Promise<T> =>
    tab.humanActivity ? tab.humanActivity.runAsAgent(fn) : fn();
  let copiedTextResult: string | undefined;
  if (effectiveAction.type === "copy" || effectiveAction.type === "paste") {
    const secCheck = await inspectInPageCopyOrActive(
      targetPage,
      effectiveAction.type === "copy" ? "copy" : "check_active",
      MAX_COPY_CHARS,
      handle,
    );
    if (secCheck.blockedSecret) {
      throw buildSecretTargetError(secCheck.isPaymentFrame, currentOrigin, effectiveAction.type);
    }
    if (effectiveAction.type === "copy") {
      copiedTextResult = secCheck.text.slice(0, MAX_COPY_CHARS);
    }
  }
  if (effectiveAction.type === "paste" && (effectiveAction.value ?? "").length > MAX_PASTE_CHARS) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Paste text exceeds maximum length (${MAX_PASTE_CHARS} chars)`,
      { reasonCode: "PASTE_TOO_LARGE", maxChars: MAX_PASTE_CHARS },
    );
  }
  if (effectiveAction.type === "drag") {
    if (effectiveAction.toX === undefined || effectiveAction.toY === undefined) {
      throw new HansonError("VALIDATION_ERROR", 'Action "drag" requires toX and toY destination coordinates');
    }
    const dropHit = await inspectPointHit(targetPage, effectiveAction.toX, effectiveAction.toY);
    if (dropHit.outOfBounds) {
      throw new HansonError(
        "VALIDATION_ERROR",
        `Drag destination (${effectiveAction.toX}, ${effectiveAction.toY}) is outside active viewport bounds (${dropHit.viewportWidth}x${dropHit.viewportHeight})`,
        { reasonCode: "COORDINATES_OUT_OF_BOUNDS", x: effectiveAction.toX, y: effectiveAction.toY },
      );
    }
    if (dropHit.blockedSecret) {
      throw buildSecretTargetError(dropHit.isPaymentFrame, currentOrigin, "drag");
    }
  }

  try {
    assertRequestNotAborted(effectiveAction.type);
    switch (effectiveAction.type) {
      case "click":
        await runAgentInput(() =>
          handle.click({ timeout: timeoutMs, ...(effectiveAction.button ? { button: effectiveAction.button } : {}) }),
        );
        break;
      case "double_click":
        await runAgentInput(() =>
          handle.dblclick({ timeout: timeoutMs, ...(effectiveAction.button ? { button: effectiveAction.button } : {}) }),
        );
        break;
      case "hover":
        await runAgentInput(() => handle.hover({ timeout: timeoutMs }));
        break;
      case "right_click":
        await runAgentInput(() => handle.click({ timeout: timeoutMs, button: "right" }));
        break;
      case "drag": {
        const box = await handle.boundingBox().catch(() => null);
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
        await runAgentInput(async () => {
          await targetPage.mouse.move(startX, startY);
          await targetPage.mouse.down({ button: btn });
          await targetPage.mouse.move(effectiveAction.toX!, effectiveAction.toY!, {
            steps: effectiveAction.steps ?? 10,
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
          await insertTextViaCdp(targetPage, effectiveAction.value ?? "");
        });
        break;
      case "fill":
        await runAgentInput(() => handle.fill(effectiveAction.value ?? "", { timeout: timeoutMs }));
        break;
      case "select":
        await runAgentInput(() => handle.selectOption(effectiveAction.value ?? "", { timeout: timeoutMs }));
        break;
      case "press":
        await runAgentInput(() =>
          handle.press(effectiveAction.key ?? effectiveAction.value ?? "Enter", {
            timeout: timeoutMs,
          })
        );
        break;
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
          })
        );
        if (!submitted) {
          await runAgentInput(() => handle.click({ timeout: timeoutMs }));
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
        break;
    }
  } catch (err) {
    if (isHansonError(err)) {
      if (err.code!=="UNKNOWN_OUTCOME") complete();
      throw err;
    }
    const blocked = interceptor.getLastBlocked();
    if (blocked) {
      complete();
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Interaction triggered a blocked origin request", {
        origin: blocked.origin,
        reasonCode: blocked.reasonCode,
      });
    }
    if (targetPage.isClosed() || /disconnected|target closed|browser has been closed|timeout/i.test(String(err))) {
      throw new HansonError(
        "UNKNOWN_OUTCOME",
        "The prior write was interrupted before confirmation. Inspect the live page state before deciding whether to retry.",
        {
          operationId: dispatch ?? null,
          origin: currentOrigin,
          action: effectiveAction.type,
          targetSummary,
          recordedAt: new Date().toISOString(),
          advisory: true,
        },
      );
    }
    complete();
    throw classifyPlaywrightInteractionError(err, currentOrigin, effectiveAction.type);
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
    throw new HansonError("ORIGIN_NOT_ALLOWED", "Interaction navigated to a disallowed origin", {
      origin: postNav.origin ?? finalOrigin,
      reasonCode: postNav.reasonCode,
    });
  }

  const openPopups = await summarizeOpenPopups(tab);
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
    message: copiedTextResult !== undefined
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
    // Enforce flat compact receipt ceiling even when the active page URL or openPopups are large.
    if (Buffer.byteLength(JSON.stringify(rawResult), "utf8") > 3072) {
      if (rawResult.url.length > 256) {
        rawResult.url = `${rawResult.url.slice(0, 253)}...`;
      }
      if (rawResult.openPopups && Buffer.byteLength(JSON.stringify(rawResult), "utf8") > 3072) {
        delete rawResult.openPopups;
      }
      if (rawResult.uploadReceipt) {
        while (
          rawResult.uploadReceipt.files.length > 1 &&
          Buffer.byteLength(JSON.stringify(rawResult), "utf8") > 3072
        ) {
          rawResult.uploadReceipt.files.pop();
          rawResult.uploadReceipt.truncated = true;
        }
      }
    }
  }

  return rawResult;
}

