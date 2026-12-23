import type { Page } from "playwright-core";
import { deliver, resolveDestination } from "../delivery";
import {
  HansonError,
  isHansonError,
  type InteractAction,
  type InteractResult,
  type IPolicyEvaluator,
  type IStateStore,
  type UploadReceipt,
} from "../../contracts";

const MAX_UPLOAD_RECEIPT_BYTES = 2048;
const MAX_UPLOAD_RECEIPT_PATH_CHARS = 96;

function truncateReceiptPath(relPath: string): { value: string; truncated: boolean } {
  if (relPath.length <= MAX_UPLOAD_RECEIPT_PATH_CHARS) {
    return { value: relPath, truncated: false };
  }
  const head = relPath.slice(0, 44);
  const tail = relPath.slice(-(MAX_UPLOAD_RECEIPT_PATH_CHARS - 47));
  return { value: `${head}...${tail}`, truncated: true };
}

function buildCompactUploadReceipt(
  uploads: Array<{ stagingRelativePath: string; bytes: number }>,
  method: UploadReceipt["method"],
): UploadReceipt {
  const totalFiles = uploads.length;
  const totalBytes = uploads.reduce((sum, item) => sum + item.bytes, 0);
  const files: UploadReceipt["files"] = [];
  let truncated = false;

  for (const item of uploads) {
    const formatted = truncateReceiptPath(item.stagingRelativePath);
    if (formatted.truncated) {
      truncated = true;
    }
    const candidateFiles = [...files, { stagingRelativePath: formatted.value, bytes: item.bytes }];
    const probe: UploadReceipt = {
      files: candidateFiles,
      method,
      ...(truncated || candidateFiles.length < totalFiles
        ? { totalFiles, totalBytes, truncated: true }
        : {}),
    };
    if (Buffer.byteLength(JSON.stringify(probe), "utf8") > MAX_UPLOAD_RECEIPT_BYTES) {
      truncated = true;
      break;
    }
    files.push({ stagingRelativePath: formatted.value, bytes: item.bytes });
  }

  return {
    files,
    method,
    ...(truncated || files.length < totalFiles ? { totalFiles, totalBytes, truncated: true } : {}),
  };
}
import {
  cancelDownloadJob,
  createAdaptiveDownloadWatchdog,
  registerActiveDownload,
  resolveAdaptiveMaxDurationMs,
  startDownloadJob,
  type TransferPhase,
} from "../download-jobs";
import { hasAnyEffectiveFileAccess, resolveEffectiveFilePolicy } from "../file-policy";
import {
  MAX_CONFIGURABLE_STAGING_FILE_BYTES,
  resolveStagedUploadFile,
  saveCapturedDownload,
  type CapturedDownload,
} from "../staging";
import type { OwnedClientTab } from "../tab-manager";
import { resetPageToBlank } from "./auth-observation";
import {
  INTERACT_TIMEOUT_MS,
  clampInt,
  detectSensitiveActionCategory,
  normalizeUploadStagingPaths,
  resolveTargetPage,
  retryOnContextDestroyed,
  safeCanonicalOrigin,
  summarizeOpenPopups,
  type TargetHandle,
} from "./common";
import {
  classifyPlaywrightInteractionError,
  enforceInteractionPolicy,
  inspectClickOverlay,
  resolveInteractionTarget,
} from "./interaction-helpers";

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

  const { handle, targetUrl } = await resolveInteractionTarget(
    targetPage,
    action.selector,
    action.type,
    timeoutMs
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

  // Helper: revalidate target-origin file policy, provenance, containment, and combined size
  // right before policy enforcement and right before final file binding (defeats TOCTOU & frame bypass).
  const revalidateUploadsForOrigin = (destOrigin: string) => {
    if (!homeDir || rawUploadPaths.length === 0) {
      throw new HansonError("VALIDATION_ERROR", "Missing staged upload path");
    }
    const destPolicy = resolveEffectiveFilePolicy({ store, profileId, clientId, origin: destOrigin });
    if (!destPolicy.enabled) {
      throw new HansonError(
        "FORBIDDEN",
        "Local staging is disabled for this destination origin.",
        { origin: destOrigin, reasonCode: "STAGING_DISABLED" },
      );
    }
    const maxBudget =
      action.maxBytes !== undefined
        ? Math.min(destPolicy.maxFileBytes, action.maxBytes)
        : destPolicy.maxFileBytes;
    let combinedBytes = 0;
    return rawUploadPaths.map((rawPath) => {
      const staged = resolveStagedUploadFile(homeDir, rawPath, maxBudget, {
        profileId,
        clientId,
        canUseSourceOrigin,
      });
      combinedBytes += staged.bytes;
      if (combinedBytes > maxBudget) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Combined staged upload files exceed maximum allowed upload size",
          { reasonCode: "STAGING_FILE_TOO_LARGE", bytes: combinedBytes, maxBytes: maxBudget },
        );
      }
      return staged;
    });
  };

  // Validate actual target-frame Files permission and size bounds BEFORE approval consumption.
  if (action.type === "upload_file") {
    revalidateUploadsForOrigin(currentOrigin);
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
  const implicitSubmit=(action.type==="click" || (action.type==="press" && (action.key??action.value??"Enter")==="Enter")) &&
    await handle.evaluate(el=>el instanceof HTMLButtonElement || el instanceof HTMLInputElement
      ? !!el.form && (el.type==="submit" || el.type==="image" || el.type==="text") : false).catch(()=>false);
  const sensitiveCategory = detectSensitiveActionCategory(
    effectiveAction.type,
    effectiveAction.selector + " " + target
  );
  // Re-check human activity right before consuming any single-use approval or dispatching input.
  await beforeDispatch?.(targetPage);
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
  try {
    switch (effectiveAction.type) {
      case "click":
        await runAgentInput(() => handle.click({ timeout: timeoutMs }));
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
        const isFileInput = await handle
          .evaluate(
            (el) => el instanceof HTMLInputElement && el.type.toLowerCase() === "file"
          )
          .catch(() => false);

        const checkUploadForOrigin = (destOrigin: string) => {
          const livePolicy = resolveEffectiveFilePolicy({ store, profileId, clientId, origin: destOrigin });
          if (
            !livePolicy.enabled ||
            store?.getPaused() ||
            store?.recovery?.state(profileId).paused ||
            !policy.evaluateNavigation(clientId, profileId, destOrigin).allowed
          ) {
            throw new HansonError("FEATURE_DISABLED", "Upload revoked.");
          }
        };

        checkUploadForOrigin(currentOrigin);
        if (isFileInput) {
          // Re-verify containment, provenance, and combined size right before binding.
          const freshUploads = revalidateUploadsForOrigin(currentOrigin);
          const absolutePaths = freshUploads.map((item) => item.absolutePath);
          const filePayload = absolutePaths.length === 1 ? absolutePaths[0]! : absolutePaths;
          // With connectOverCDP({ isLocal: true }), Playwright invokes CDP DOM.setFileInputFiles
          // using local host paths directly on the trusted handle (works for 1 GiB+ files, iframes, and shadow DOM).
          await runAgentInput(() => handle.setInputFiles(filePayload));
          uploadReceipt = buildCompactUploadReceipt(freshUploads, "input_files");
        } else {
          // Modern SPA triggers (e.g. Google Drive "New -> File upload") open a native FileChooser on click.
          const visible = await handle.isVisible().catch(() => false);
          if (!visible) {
            throw new HansonError(
              "ELEMENT_NOT_INTERACTABLE",
              "Upload trigger element is hidden or not visible in the current viewport",
              { origin: currentOrigin, actionType: "upload_file", reasonCode: "ELEMENT_HIDDEN" }
            );
          }
          // Wrap ONLY handle.click() in runAgentInput while awaiting filechooser concurrently
          // so human input during slow chooser open is never suppressed AND click errors never leak
          // an unhandled filechooser rejection.
          const [chooser] = await Promise.all([
            targetPage.waitForEvent("filechooser", { timeout: timeoutMs }),
            runAgentInput(() => handle.click({ timeout: timeoutMs })),
          ]);

          // Fail closed unconditionally unless chooser belongs to the exact authorized page,
          // element, frame, and canonical origin evaluated by enforceInteractionPolicy.
          if (typeof chooser.page !== "function" || chooser.page() !== targetPage) {
            throw new HansonError("ORIGIN_NOT_ALLOWED", "File chooser page could not be verified");
          }
          if (typeof chooser.element !== "function") {
            throw new HansonError("ORIGIN_NOT_ALLOWED", "File chooser target element could not be verified");
          }
          const chooserEl = chooser.element();
          if (!chooserEl || typeof chooserEl.ownerFrame !== "function") {
            throw new HansonError("ORIGIN_NOT_ALLOWED", "File chooser target element could not be verified");
          }
          const ownerFrame = await chooserEl.ownerFrame().catch(() => null);
          if (!ownerFrame) {
            throw new HansonError("ORIGIN_NOT_ALLOWED", "File chooser frame origin could not be verified");
          }
          const parsedFrameOrigin = safeCanonicalOrigin(ownerFrame.url());
          if (!parsedFrameOrigin || parsedFrameOrigin !== currentOrigin) {
            throw new HansonError(
              "ORIGIN_NOT_ALLOWED",
              "File chooser frame origin does not match the authorized interaction origin",
              { origin: parsedFrameOrigin },
            );
          }

          // Re-check human activity, revocation, provenance, and size limits for the authorized origin right before binding.
          await beforeDispatch?.(targetPage);
          checkUploadForOrigin(currentOrigin);
          const freshUploads = revalidateUploadsForOrigin(currentOrigin);
          const absolutePaths = freshUploads.map((item) => item.absolutePath);
          const filePayload = absolutePaths.length === 1 ? absolutePaths[0]! : absolutePaths;

          await runAgentInput(() => chooser.setFiles(filePayload));
          uploadReceipt = buildCompactUploadReceipt(freshUploads, "file_chooser");
        }
        break;
      }
      case "capture_download": {
        if (!homeDir) {
          throw new HansonError("INTERNAL_ERROR", "Staging home directory is not configured");
        }
        // Fail closed before clicking if the target link directly points to an unapproved or Files-blocked origin.
        const directHref = await handle
          .evaluate((el) => {
            const anchor = el instanceof HTMLAnchorElement ? el : el.closest("a[href]");
            return anchor instanceof HTMLAnchorElement ? anchor.href : "";
          })
          .catch(() => "");
        let downloadSourceOrigin = currentOrigin;
        if (/^https?:\/\//i.test(directHref)) {
          const hrefDecision = policy.evaluateNavigation(clientId, profileId, directHref);
          if (!hrefDecision.allowed) {
            throw new HansonError("ORIGIN_NOT_ALLOWED", "Download origin blocked", {
              origin: hrefDecision.origin,
              reasonCode: hrefDecision.reasonCode,
            });
          }
          const hrefOrigin = safeCanonicalOrigin(directHref);
          if (hrefOrigin && hrefOrigin !== currentOrigin) {
            const hrefFilePolicy = resolveEffectiveFilePolicy({
              store,
              profileId,
              clientId,
              origin: hrefOrigin,
            });
            if (!hrefFilePolicy.enabled) {
              throw new HansonError(
                "FORBIDDEN",
                "Local staging is disabled for the download source origin.",
                { origin: hrefOrigin, reasonCode: "STAGING_DISABLED" },
              );
            }
            downloadSourceOrigin = hrefOrigin;
          }
        }
        const effectiveFilePolicy = resolveEffectiveFilePolicy({
          store,
          profileId,
          clientId,
          origin: downloadSourceOrigin,
        });
        const effectiveMaxBytes =
          effectiveAction.maxBytes !== undefined
            ? Math.min(effectiveFilePolicy.maxFileBytes, effectiveAction.maxBytes)
            : effectiveFilePolicy.maxFileBytes;
        const effectiveDiskReserveBytes = effectiveFilePolicy.diskReserveBytes;
        const effectiveRetentionMs = effectiveFilePolicy.retentionMs;

        const owner = { homeDir, clientId, profileId, origin: downloadSourceOrigin };
        const capture = interceptor.armDownloadCapture(timeoutMs, effectiveMaxBytes);
        // The tab stays serialized through the click. Only the transfer may outlive the call.
        const transfer = async (
          signal: AbortSignal,
          reportProgress?: (progress: { bytesTransferred: number; totalBytes: number | null }) => void,
          setPhase?: (phase: TransferPhase) => void,
          setOrigin?: (actualOrigin: string) => void,
        ) => {
          signal.addEventListener("abort", capture.disarm, { once: true });
          let capturedDownload: CapturedDownload | null = null;
          let handedToStaging = false;
          try {
            const download = await capture.promise;
            capturedDownload = download;
            // Verify initiating frame/page provenance if the download came from a different frame or popup.
            const rawSourceFrameUrl = download.sourceFrameUrl;
            const verifiedSourceFrameOrigin = rawSourceFrameUrl
              ? safeCanonicalOrigin(rawSourceFrameUrl)
              : null;
            if (rawSourceFrameUrl !== undefined) {
              if (
                !verifiedSourceFrameOrigin ||
                !policy.evaluateNavigation(clientId, profileId, rawSourceFrameUrl).allowed
              ) {
                throw new HansonError(
                  "ORIGIN_NOT_ALLOWED",
                  "Download initiating frame origin blocked by policy",
                  { origin: verifiedSourceFrameOrigin, reasonCode: "ORIGIN_NOT_ALLOWED" },
                );
              }
              const frameFilePolicy = resolveEffectiveFilePolicy({
                store,
                profileId,
                clientId,
                origin: verifiedSourceFrameOrigin,
              });
              if (!frameFilePolicy.enabled) {
                throw new HansonError(
                  "FORBIDDEN",
                  "Local staging is disabled for the download initiating frame origin.",
                  { origin: verifiedSourceFrameOrigin, reasonCode: "STAGING_DISABLED" },
                );
              }
            }

            const rawSourcePageUrl =
              download.sourcePageUrl ??
              (download.sourcePage && typeof download.sourcePage.url === "function"
                ? download.sourcePage.url()
                : undefined);
            const verifiedSourcePageOrigin = rawSourcePageUrl
              ? safeCanonicalOrigin(rawSourcePageUrl)
              : null;
            if (
              (download.sourcePage && download.sourcePage !== targetPage) ||
              (rawSourcePageUrl !== undefined && verifiedSourcePageOrigin !== currentOrigin)
            ) {
              if (
                !verifiedSourcePageOrigin ||
                !policy.evaluateNavigation(clientId, profileId, rawSourcePageUrl!).allowed
              ) {
                throw new HansonError(
                  "ORIGIN_NOT_ALLOWED",
                  "Download initiating popup origin blocked by policy",
                  { origin: verifiedSourcePageOrigin, reasonCode: "ORIGIN_NOT_ALLOWED" },
                );
              }
              const popupFilePolicy = resolveEffectiveFilePolicy({
                store,
                profileId,
                clientId,
                origin: verifiedSourcePageOrigin,
              });
              if (!popupFilePolicy.enabled) {
                throw new HansonError(
                  "FORBIDDEN",
                  "Local staging is disabled for the download initiating page origin.",
                  { origin: verifiedSourcePageOrigin, reasonCode: "STAGING_DISABLED" },
                );
              }
            }

            // Validate the ACTUAL final download response origin (catching HTTP redirects, JS-triggered
            // downloads, cross-origin blobs, and opaque/missing URLs) before staging or delivery,
            // and record that true canonical origin in provenance & job scope.
            const actualRawUrl =
              download.sourceUrl ?? (typeof download.url === "function" ? download.url() : undefined);
            const trimmedActual = typeof actualRawUrl === "string" ? actualRawUrl.trim() : "";
            let actualOrigin: string;
            if (/^https?:\/\//i.test(trimmedActual)) {
              const parsedActual = safeCanonicalOrigin(trimmedActual);
              if (!parsedActual || !policy.evaluateNavigation(clientId, profileId, trimmedActual).allowed) {
                throw new HansonError("ORIGIN_NOT_ALLOWED", "Download response origin blocked by policy", {
                  origin: parsedActual,
                  reasonCode: "ORIGIN_NOT_ALLOWED",
                });
              }
              actualOrigin = parsedActual;
            } else if (/^blob:/i.test(trimmedActual)) {
              const innerUrl = trimmedActual.slice("blob:".length);
              const parsedBlobOrigin = safeCanonicalOrigin(innerUrl);
              if (!parsedBlobOrigin || !policy.evaluateNavigation(clientId, profileId, innerUrl).allowed) {
                throw new HansonError("ORIGIN_NOT_ALLOWED", "Download blob origin blocked by policy", {
                  origin: parsedBlobOrigin,
                  reasonCode: "ORIGIN_NOT_ALLOWED",
                });
              }
              actualOrigin = parsedBlobOrigin;
            } else if (/^data:/i.test(trimmedActual)) {
              // Opaque data: downloads require VERIFIED initiating-frame provenance (from CDP
              // Page.downloadWillBegin.frameId -> frame tree), NEVER falling back to page.url(),
              // because Playwright substitutes the opener page for uninitialized popups and loses iframes.
              if (
                !rawSourceFrameUrl ||
                !verifiedSourceFrameOrigin ||
                !policy.evaluateNavigation(clientId, profileId, rawSourceFrameUrl).allowed
              ) {
                throw new HansonError(
                  "ORIGIN_NOT_ALLOWED",
                  "Opaque data: download initiating frame origin could not be verified",
                  { origin: verifiedSourceFrameOrigin, reasonCode: "ORIGIN_NOT_ALLOWED" },
                );
              }
              actualOrigin = verifiedSourceFrameOrigin;
            } else {
              // Empty, absent, or unsupported URL schemes (e.g. file:, javascript:) fail closed.
              throw new HansonError(
                "ORIGIN_NOT_ALLOWED",
                "Download response origin could not be verified",
                { reasonCode: "ORIGIN_NOT_ALLOWED" },
              );
            }
            if (actualOrigin !== downloadSourceOrigin) {
              setOrigin?.(actualOrigin);
            }
            const actualFilePolicy = resolveEffectiveFilePolicy({
              store,
              profileId,
              clientId,
              origin: actualOrigin,
            });
            if (!actualFilePolicy.enabled) {
              throw new HansonError(
                "FORBIDDEN",
                "Local staging is disabled for the download response origin.",
                { origin: actualOrigin, reasonCode: "STAGING_DISABLED" },
              );
            }
            const actualMaxBytes =
              effectiveAction.maxBytes !== undefined
                ? Math.min(actualFilePolicy.maxFileBytes, effectiveAction.maxBytes)
                : actualFilePolicy.maxFileBytes;

            // Re-validate configured destination against the true final download origin if it changed.
            const effectiveDestination =
              destination && actualOrigin !== currentOrigin && effectiveAction.destination
                ? resolveDestination(homeDir, effectiveAction.destination, profileId, clientId, actualOrigin)
                : destination;

            // Native Playwright downloads wait until browser download finishes before createReadStream yields;
            // disable the 60s chunk-inactivity timer while retaining revocation + hard deadline.
            if (!download.isStreamingCdp) {
              setPhase?.("native_download");
            }
            const authorized = () => {
              const livePolicy = resolveEffectiveFilePolicy({
                store,
                profileId,
                clientId,
                origin: actualOrigin,
              });
              return (
                livePolicy.enabled &&
                !store?.getPaused() &&
                !store?.recovery?.state(profileId).paused &&
                policy.evaluateNavigation(clientId, profileId, actualOrigin).allowed
              );
            };
            handedToStaging = true;
            const receipt = await saveCapturedDownload({
              homeDir,
              clientId,
              profileId,
              origin: actualOrigin,
              download,
              signal,
              maxBytes: actualMaxBytes,
              diskReserveBytes: actualFilePolicy.diskReserveBytes ?? effectiveDiskReserveBytes,
              retentionMs: actualFilePolicy.retentionMs ?? effectiveRetentionMs,
              onProgress: reportProgress,
              stillAuthorized: authorized,
            });
            if (!effectiveDestination) return receipt;
            // Switch watchdog to delivery phase: disables capture stall timer while retaining revocation & hard ceiling.
            setPhase?.("delivery");
            const delivery = await deliver(homeDir, receipt, effectiveDestination, signal, authorized);
            return { ...receipt, delivery };
          } finally {
            if (capturedDownload && !handedToStaging) {
              await Promise.allSettled([
                Promise.resolve(capturedDownload.cancel()).catch(() => {}),
                Promise.resolve(capturedDownload.delete()).catch(() => {}),
              ]);
            }
            signal.removeEventListener("abort", capture.disarm);
            capture.disarm();
          }
        };
        try {
          // The cache command must reach CDP before a repeated download can dispatch.
          void capture.promise.catch(()=>{});
          await capture.ready;
          const liveFilesAllowed = resolveEffectiveFilePolicy({
            store,
            profileId,
            clientId,
            origin: downloadSourceOrigin,
          }).enabled;
          if (!liveFilesAllowed || store?.getPaused() || store?.recovery?.state(profileId).paused) {
            throw new HansonError("FEATURE_DISABLED", "Capture revoked.");
          }
          const maxDurationMs = resolveAdaptiveMaxDurationMs(effectiveMaxBytes);
          if (effectiveAction.async) {
            const downloadId = startDownloadJob(owner, transfer, { maxDurationMs });
            try {
              await runAgentInput(() => handle.click({ timeout: timeoutMs, noWaitAfter: true }));
            } catch (clickErr) {
              cancelDownloadJob(downloadId);
              throw clickErr;
            }
            complete();
            return {
              status: "executed",
              executed: true,
              url: currentUrl,
              origin: currentOrigin,
              message:
                "Async capture started on node disk. Poll read_staged_file(downloadId) until completed, then pass stagingPath to interact(type='upload_file').",
              downloadId,
              reasonCode,
            };
          }
          const controller = new AbortController();
          const unregister = registerActiveDownload(owner, controller);
          const watchdog = createAdaptiveDownloadWatchdog({
            parentSignal: controller.signal,
            maxDurationMs,
          });
          let clickFailure: unknown = null;
          try {
            const transferPromise = transfer(
              watchdog.signal,
              () => watchdog.touch(),
              (phase) => watchdog.setPhase(phase),
              (actualOrigin) => {
                owner.origin = actualOrigin;
              },
            );
            const clickPromise = runAgentInput(() =>
              handle.click({ timeout: timeoutMs, noWaitAfter: true }),
            ).catch((clickErr) => {
              clickFailure = clickErr;
              watchdog.cancel();
              throw clickErr;
            });
            [downloadReceipt] = await Promise.all([transferPromise, clickPromise]);
          } catch (syncErr) {
            // Preserve genuine click timeouts/errors rather than misclassifying them as FEATURE_DISABLED.
            if (clickFailure !== null) {
              throw clickFailure;
            }
            if (isHansonError(syncErr)) {
              throw syncErr;
            }
            const abortKind = watchdog.abortReason();
            if (watchdog.phase() === "delivery" && abortKind) {
              throw new HansonError("UNKNOWN_OUTCOME", "Check the destination before retrying.", {
                reasonCode: "DELIVERY_UNCONFIRMED",
              });
            }
            if (abortKind === "stalled") {
              throw new HansonError("BROWSER_UNAVAILABLE", "Download capture stalled on node", {
                origin: downloadSourceOrigin,
                reasonCode: "DOWNLOAD_STALLED",
              });
            }
            if (abortKind === "timeout") {
              throw new HansonError("BROWSER_UNAVAILABLE", "Download capture timed out on node", {
                origin: downloadSourceOrigin,
                reasonCode: "DOWNLOAD_TIMEOUT",
              });
            }
            if (abortKind === "cancelled") {
              throw new HansonError("FEATURE_DISABLED", "Download capture cancelled or revoked", {
                origin: downloadSourceOrigin,
                reasonCode: "FEATURE_DISABLED",
              });
            }
            throw syncErr;
          } finally {
            watchdog.dispose();
            unregister();
          }
        } catch (err) {
          void capture.promise.catch(() => {});
          capture.disarm();
          throw err;
        }
        break;
      }
      case "wait":
      case "scroll":
      case "dialog":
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
    message: downloadReceipt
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

