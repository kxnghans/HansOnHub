import type { Page } from "playwright-core";
import { deliver, resolveDestination } from "../delivery";
import {
  HansonError,
  getProfileStagingDir,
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
  assertSufficientDiskSpace,
  DEFAULT_MAX_STAGING_FILE_BYTES,
  MAX_CONFIGURABLE_STAGING_FILE_BYTES,
  removeOwnedStagedFile,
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
  ensurePendingApprovalId,
  formatReadableBytes,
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
  const revalidateUploadsForOrigin = (
    destOrigin: string,
    opts?: { approvedByteCeiling?: number; enforceAutoAllow?: boolean },
  ) => {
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
    const policyCap = destPolicy.maxFileBytes ?? MAX_CONFIGURABLE_STAGING_FILE_BYTES;
    const effectiveAutoCap =
      action.maxBytes !== undefined ? Math.min(policyCap, action.maxBytes) : policyCap;
    const finalCap = opts?.enforceAutoAllow
      ? opts.approvedByteCeiling !== undefined
        ? Math.max(effectiveAutoCap, opts.approvedByteCeiling)
        : effectiveAutoCap
      : MAX_CONFIGURABLE_STAGING_FILE_BYTES;
    let combinedBytes = 0;
    const files = rawUploadPaths.map((rawPath) => {
      const staged = resolveStagedUploadFile(homeDir, rawPath, finalCap, {
        profileId,
        clientId,
        canUseSourceOrigin,
      });
      combinedBytes += staged.bytes;
      if (action.maxBytes !== undefined && combinedBytes > action.maxBytes) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Combined staged upload files exceed requested maxBytes cap",
          { reasonCode: "STAGING_FILE_TOO_LARGE", bytes: combinedBytes, maxBytes: action.maxBytes },
        );
      }
      if (opts?.enforceAutoAllow && combinedBytes > finalCap) {
        throw new HansonError(
          "VALIDATION_ERROR",
          opts.approvedByteCeiling !== undefined
            ? "Staged upload size grew after large-file approval was granted"
            : "Staged upload size grew above the auto-allow threshold before binding",
          { reasonCode: "STAGING_FILE_TOO_LARGE", bytes: combinedBytes, maxBytes: finalCap },
        );
      }
      return staged;
    });
    return { files, combinedBytes, autoAllowLimit: destPolicy.maxFileBytes };
  };

  // Validate actual target-frame Files permission and size bounds BEFORE approval consumption.
  let preflightUploadInfo:
    | { combinedBytes: number; autoAllowLimit: number | null }
    | null = null;
  if (action.type === "upload_file") {
    const checked = revalidateUploadsForOrigin(currentOrigin, { enforceAutoAllow: false });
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
  const implicitSubmit=(action.type==="click" || (action.type==="press" && (action.key??action.value??"Enter")==="Enter")) &&
    await handle.evaluate(el=>el instanceof HTMLButtonElement || el instanceof HTMLInputElement
      ? !!el.form && (el.type==="submit" || el.type==="image" || el.type==="text") : false).catch(()=>false);
  const sensitiveCategory = detectSensitiveActionCategory(
    effectiveAction.type,
    effectiveAction.selector + " " + target
  );
  // Re-check human activity right before consuming any single-use approval or dispatching input.
  await beforeDispatch?.(targetPage);

  // Large-file soft threshold gate: transfers above the profile/site auto-allow threshold
  // (default 5 GiB) request a one-time Portal Notification approval instead of hard-blocking,
  // with zero arbitrary upper cap beyond local free disk reserve.
  let approvedUploadByteCeiling: number | undefined;
  let approvedDownloadCeiling: number | undefined;
  let approvedDownloadOrigin: string | undefined;
  let deferredRedirectDownloadApproval:
    | { approvalId: string; targetHash: string; maxBytes: number; approvedOrigin: string }
    | undefined;
  let deferredDualOriginRedirectApproval:
    | { approvalId: string; maxBytes: number }
    | undefined;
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

  if (
    effectiveAction.type === "upload_file" &&
    preflightUploadInfo &&
    preflightUploadInfo.autoAllowLimit !== null &&
    preflightUploadInfo.combinedBytes > preflightUploadInfo.autoAllowLimit
  ) {
    checkNotBlockedByPolicy(currentUrl, effectiveAction);
    if (!store) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Combined staged upload files exceed maximum allowed upload size",
        {
          reasonCode: "STAGING_FILE_TOO_LARGE",
          bytes: preflightUploadInfo.combinedBytes,
          maxBytes: preflightUploadInfo.autoAllowLimit,
        },
      );
    }
    const largeUploadHash = policy.hashActionTarget(
      "upload_file",
      effectiveAction.selector,
      `${rawUploadPaths.join("|")}|bytes:${preflightUploadInfo.combinedBytes}`,
    );
    if (!effectiveAction.approvalId) {
      const approvalId = ensurePendingApprovalId({
        store,
        clientId,
        profileId,
        origin: currentOrigin,
        action: effectiveAction,
        targetHash: largeUploadHash,
        targetSummaryOverride: `Large file upload (${formatReadableBytes(preflightUploadInfo.combinedBytes)} > ${formatReadableBytes(preflightUploadInfo.autoAllowLimit)} auto-allow) on ${currentOrigin}`,
      });
      throw new HansonError(
        "APPROVAL_REQUIRED",
        `File upload (${formatReadableBytes(preflightUploadInfo.combinedBytes)}) exceeds the ${formatReadableBytes(preflightUploadInfo.autoAllowLimit)} auto-allow threshold. Operator approval requested in Portal Notifications.`,
        {
          origin: currentOrigin,
          actionType: "upload_file",
          reasonCode: "LARGE_FILE_APPROVAL_REQUIRED",
          bytes: preflightUploadInfo.combinedBytes,
          maxBytes: preflightUploadInfo.autoAllowLimit,
          requestedMaxBytes: preflightUploadInfo.combinedBytes,
          ...(approvalId ? { approvalId } : {}),
          ...(dashboardApprovalsUrl ? { dashboardUrl: dashboardApprovalsUrl } : {}),
        },
      );
    }
    const consumed = store.consumeApproval({
      approvalId: effectiveAction.approvalId,
      clientId,
      profileId,
      origin: currentOrigin,
      actionType: "upload_file",
      targetHash: largeUploadHash,
    });
    if (!consumed) {
      throw new HansonError(
        "APPROVAL_INVALID",
        "Large-file upload approval is invalid, expired, mismatched, or already consumed",
        { origin: currentOrigin, reasonCode: "APPROVAL_INVALID" },
      );
    }
    approvedUploadByteCeiling = preflightUploadInfo.combinedBytes;
    largeFileApprovalConsumed = true;
  }

  // Pre-click large-download approval when caller explicitly requests `maxBytes` above auto-allow threshold
  // (or retries with a redirected / dual-origin large-file approval).
  let directDownloadHrefOrigin = currentOrigin;
  const initiatingTargetHash =
    effectiveAction.type === "capture_download"
      ? policy.hashActionTarget(
          "capture_download",
          effectiveAction.selector,
          effectiveAction.destinationBinding,
          effectiveAction.key ?? effectiveAction.dialogAction,
        )
      : "";
  const initiatingRequiresApproval =
    effectiveAction.type === "capture_download" &&
    policy.evaluateInteraction({
      clientId,
      profileId,
      currentUrl,
      actionType: "capture_download",
      targetHash: initiatingTargetHash,
      approvalId: undefined,
      actionCategory: sensitiveCategory ?? (implicitSubmit ? "submit" : undefined),
    }).requiresApproval;

  const makeDualOriginTargetHash = (maxBytesVal: number, sourceOrigin: string): string => {
    const initiatingHashPart = policy.hashActionTarget(
      "capture_download",
      effectiveAction.selector,
      `large_download:${maxBytesVal}|${effectiveAction.destinationBinding ?? ""}`,
    );
    const sourceHashPart = policy.hashActionTarget(
      "capture_download",
      effectiveAction.selector,
      `large_download:${maxBytesVal}|${effectiveAction.destinationBinding ?? ""}|from:${sourceOrigin}`,
    );
    return `dual:${initiatingHashPart}:${sourceHashPart}`;
  };

  if (effectiveAction.type === "capture_download") {
    const directHrefPre = await handle
      .evaluate((el) => {
        const anchor = el instanceof HTMLAnchorElement ? el : el.closest("a[href]");
        return anchor instanceof HTMLAnchorElement ? anchor.href : "";
      })
      .catch(() => "");
    if (/^https?:\/\//i.test(directHrefPre)) {
      const parsedPre = safeCanonicalOrigin(directHrefPre);
      if (parsedPre) directDownloadHrefOrigin = parsedPre;
    }
    const preDlPolicy = resolveEffectiveFilePolicy({
      store,
      profileId,
      clientId,
      origin: directDownloadHrefOrigin,
    });
    const largeDlHash =
      effectiveAction.maxBytes !== undefined
        ? policy.hashActionTarget(
            "capture_download",
            effectiveAction.selector,
            `large_download:${effectiveAction.maxBytes}|${effectiveAction.destinationBinding ?? ""}`,
          )
        : null;

    // First, check if the caller supplied a dual-origin Ask-mode approval (bound purely via
    // fixed-length cryptographic `dual:<initiatingHash>:<sourceHash>` — zero dependence on
    // display-summary length or hostname truncation, works for both direct links & redirects!).
    let consumedDualOriginPreClick = false;
    if (
      initiatingRequiresApproval &&
      effectiveAction.approvalId &&
      effectiveAction.maxBytes !== undefined &&
      largeDlHash !== null &&
      store
    ) {
      const candidate = store.getApproval(effectiveAction.approvalId);
      const expectedPrefix = `dual:${largeDlHash}:`;
      if (
        candidate &&
        candidate.status === "approved" &&
        candidate.clientId === clientId &&
        candidate.profileId === profileId &&
        candidate.actionType === "capture_download" &&
        candidate.origin === currentOrigin &&
        Date.parse(candidate.expiresAt) > Date.now() &&
        candidate.targetHash.startsWith(expectedPrefix)
      ) {
        if (directDownloadHrefOrigin !== currentOrigin) {
          const exactDualHash = makeDualOriginTargetHash(effectiveAction.maxBytes, directDownloadHrefOrigin);
          if (candidate.targetHash === exactDualHash) {
            checkNotBlockedByPolicy(currentUrl, effectiveAction);
            const consumedDual = store.consumeApproval({
              approvalId: effectiveAction.approvalId,
              clientId,
              profileId,
              origin: currentOrigin,
              actionType: "capture_download",
              targetHash: exactDualHash,
            });
            if (!consumedDual) {
              throw new HansonError(
                "APPROVAL_INVALID",
                "Cross-origin large-file download approval is invalid, expired, mismatched, or already consumed",
                { origin: currentOrigin, reasonCode: "APPROVAL_INVALID" },
              );
            }
            approvedDownloadCeiling = effectiveAction.maxBytes;
            approvedDownloadOrigin = directDownloadHrefOrigin;
            largeFileApprovalConsumed = true;
            consumedDualOriginPreClick = true;
          }
        } else {
          // Redirected Ask-mode download: initiating click on `currentOrigin` with this exact
          // selector/maxBytes/destination is verified approved; defer atomic consumption until
          // `transfer` verifies `actualOrigin` matches the full `dual:<init>:<source>` hash!
          checkNotBlockedByPolicy(currentUrl, effectiveAction);
          deferredDualOriginRedirectApproval = {
            approvalId: effectiveAction.approvalId,
            maxBytes: effectiveAction.maxBytes,
          };
          largeFileApprovalConsumed = true;
          consumedDualOriginPreClick = true;
        }
      }
    }

    if (
      !consumedDualOriginPreClick &&
      preDlPolicy.enabled &&
      preDlPolicy.maxFileBytes !== null &&
      effectiveAction.maxBytes !== undefined &&
      effectiveAction.maxBytes > preDlPolicy.maxFileBytes &&
      largeDlHash !== null
    ) {
      checkNotBlockedByPolicy(currentUrl, effectiveAction);
      if (homeDir) {
        assertSufficientDiskSpace(
          getProfileStagingDir(profileId, homeDir),
          effectiveAction.maxBytes,
          preDlPolicy.diskReserveBytes,
        );
      }
      if (!store) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Requested download size exceeds maximum allowed size",
          {
            reasonCode: "DOWNLOAD_TOO_LARGE",
            bytes: effectiveAction.maxBytes,
            maxBytes: preDlPolicy.maxFileBytes,
          },
        );
      }
      // If a direct cross-origin link lives on an Ask-mode initiating page, bind authorization to
      // BOTH origins so a CDN-only approval can NEVER bypass the initiating page's Ask gate.
      if (directDownloadHrefOrigin !== currentOrigin && initiatingRequiresApproval) {
        const dualOriginHash = makeDualOriginTargetHash(effectiveAction.maxBytes, directDownloadHrefOrigin);
        if (!effectiveAction.approvalId) {
          const approvalId = ensurePendingApprovalId({
            store,
            clientId,
            profileId,
            origin: currentOrigin,
            action: effectiveAction,
            targetHash: dualOriginHash,
            targetSummaryOverride: `Large file download (up to ${formatReadableBytes(effectiveAction.maxBytes)} > ${formatReadableBytes(preDlPolicy.maxFileBytes)} auto-allow) from ${directDownloadHrefOrigin} via ${currentOrigin}`,
          });
          throw new HansonError(
            "APPROVAL_REQUIRED",
            `Download request (${formatReadableBytes(effectiveAction.maxBytes)}) exceeds the ${formatReadableBytes(preDlPolicy.maxFileBytes)} auto-allow threshold and requires approval for both ${currentOrigin} and ${directDownloadHrefOrigin}. Operator approval requested in Portal Notifications.`,
            {
              origin: currentOrigin,
              sourceOrigin: directDownloadHrefOrigin,
              actionType: "capture_download",
              reasonCode: "LARGE_FILE_APPROVAL_REQUIRED",
              bytes: effectiveAction.maxBytes,
              maxBytes: preDlPolicy.maxFileBytes,
              requestedMaxBytes: effectiveAction.maxBytes,
              ...(approvalId ? { approvalId } : {}),
              ...(dashboardApprovalsUrl ? { dashboardUrl: dashboardApprovalsUrl } : {}),
            },
          );
        }
        const consumedDual = store.consumeApproval({
          approvalId: effectiveAction.approvalId,
          clientId,
          profileId,
          origin: currentOrigin,
          actionType: "capture_download",
          targetHash: dualOriginHash,
        });
        if (!consumedDual) {
          throw new HansonError(
            "APPROVAL_INVALID",
            "Cross-origin large-file download approval must authorize both the initiating page and download origin",
            { origin: currentOrigin, reasonCode: "APPROVAL_INVALID" },
          );
        }
        approvedDownloadCeiling = effectiveAction.maxBytes;
        approvedDownloadOrigin = directDownloadHrefOrigin;
        largeFileApprovalConsumed = true;
      } else {
        if (!effectiveAction.approvalId) {
          const approvalId = ensurePendingApprovalId({
            store,
            clientId,
            profileId,
            origin: directDownloadHrefOrigin,
            action: effectiveAction,
            targetHash: largeDlHash,
            targetSummaryOverride: `Large file download (up to ${formatReadableBytes(effectiveAction.maxBytes)} > ${formatReadableBytes(preDlPolicy.maxFileBytes)} auto-allow) from ${directDownloadHrefOrigin}`,
          });
          throw new HansonError(
            "APPROVAL_REQUIRED",
            `Download request (${formatReadableBytes(effectiveAction.maxBytes)}) exceeds the ${formatReadableBytes(preDlPolicy.maxFileBytes)} auto-allow threshold. Operator approval requested in Portal Notifications.`,
            {
              origin: directDownloadHrefOrigin,
              actionType: "capture_download",
              reasonCode: "LARGE_FILE_APPROVAL_REQUIRED",
              bytes: effectiveAction.maxBytes,
              maxBytes: preDlPolicy.maxFileBytes,
              requestedMaxBytes: effectiveAction.maxBytes,
              ...(approvalId ? { approvalId } : {}),
              ...(dashboardApprovalsUrl ? { dashboardUrl: dashboardApprovalsUrl } : {}),
            },
          );
        }
        const consumed = store.consumeApproval({
          approvalId: effectiveAction.approvalId,
          clientId,
          profileId,
          origin: directDownloadHrefOrigin,
          actionType: "capture_download",
          targetHash: largeDlHash,
        });
        if (consumed) {
          approvedDownloadCeiling = effectiveAction.maxBytes;
          approvedDownloadOrigin = directDownloadHrefOrigin;
          // Only bypass initiating-page Ask gate when the approval was issued for `currentOrigin` itself.
          if (directDownloadHrefOrigin === currentOrigin) {
            largeFileApprovalConsumed = true;
          }
        } else {
          // Support redirected large-download approvals: if this approval was approved for the
          // final redirect origin (not the initiating link origin), defer atomic consumption
          // until `transfer` verifies `actualOrigin`!
          const candidate = store.getApproval(effectiveAction.approvalId);
          const validRedirectCandidate =
            candidate &&
            candidate.status === "approved" &&
            candidate.clientId === clientId &&
            candidate.profileId === profileId &&
            candidate.actionType === "capture_download" &&
            candidate.targetHash === largeDlHash &&
            candidate.origin !== directDownloadHrefOrigin &&
            Date.parse(candidate.expiresAt) > Date.now();
          if (!validRedirectCandidate) {
            throw new HansonError(
              "APPROVAL_INVALID",
              "Large-file download approval is invalid, expired, mismatched, or already consumed",
              { origin: directDownloadHrefOrigin, reasonCode: "APPROVAL_INVALID" },
            );
          }
          // Do NOT set largeFileApprovalConsumed = true here: deferred redirect approvals are NOT
          // yet consumed, so if the initiating page itself has an Ask gate, enforceInteractionPolicy
          // still enforces initiating-page authorization before clicking!
          deferredRedirectDownloadApproval = {
            approvalId: effectiveAction.approvalId,
            targetHash: largeDlHash,
            maxBytes: effectiveAction.maxBytes,
            approvedOrigin: candidate.origin,
          };
        }
      }
    } else if (
      !consumedDualOriginPreClick &&
      effectiveAction.approvalId &&
      effectiveAction.maxBytes !== undefined &&
      largeDlHash !== null &&
      store
    ) {
      // Support redirected large-download approvals when the initiating site's auto-allow cap is
      // HIGHER than (or unlimited compared to) the final CDN origin's cap (e.g. 5 MiB initiating,
      // 1 MiB CDN, 2 MiB download). Defer atomic consumption until `transfer` verifies `actualOrigin`,
      // and NEVER set largeFileApprovalConsumed so initiating-page Ask gates remain enforced.
      const candidate = store.getApproval(effectiveAction.approvalId);
      if (
        candidate &&
        candidate.status === "approved" &&
        candidate.clientId === clientId &&
        candidate.profileId === profileId &&
        candidate.actionType === "capture_download" &&
        candidate.targetHash === largeDlHash &&
        candidate.origin !== directDownloadHrefOrigin &&
        Date.parse(candidate.expiresAt) > Date.now()
      ) {
        deferredRedirectDownloadApproval = {
          approvalId: effectiveAction.approvalId,
          targetHash: largeDlHash,
          maxBytes: effectiveAction.maxBytes,
          approvedOrigin: candidate.origin,
        };
      }
    }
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
          // Re-verify containment, provenance, and combined size right before binding (defeats TOCTOU).
          const { files: freshUploads } = revalidateUploadsForOrigin(currentOrigin, {
            approvedByteCeiling: approvedUploadByteCeiling,
            enforceAutoAllow: true,
          });
          const absolutePaths = freshUploads.map((item) => item.absolutePath);
          const filePayload = absolutePaths.length === 1 ? absolutePaths[0]! : absolutePaths;
          // With connectOverCDP({ isLocal: true }), Playwright invokes CDP DOM.setFileInputFiles
          // using local host paths directly on the trusted handle (works for multi-GiB files, iframes, and shadow DOM).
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
          const { files: freshUploads } = revalidateUploadsForOrigin(currentOrigin, {
            approvedByteCeiling: approvedUploadByteCeiling,
            enforceAutoAllow: true,
          });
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
        const policyAutoCap =
          effectiveFilePolicy.maxFileBytes ?? MAX_CONFIGURABLE_STAGING_FILE_BYTES;
        const effectiveMaxBytes =
          approvedDownloadCeiling !== undefined &&
          downloadSourceOrigin === (approvedDownloadOrigin ?? directDownloadHrefOrigin)
            ? approvedDownloadCeiling
            : deferredRedirectDownloadApproval !== undefined
              ? deferredRedirectDownloadApproval.maxBytes
              : effectiveAction.maxBytes !== undefined
                ? Math.min(policyAutoCap, effectiveAction.maxBytes)
                : policyAutoCap;
        const effectiveDiskReserveBytes = effectiveFilePolicy.diskReserveBytes;
        const effectiveRetentionMs = effectiveFilePolicy.retentionMs;

        const owner = { homeDir, clientId, profileId, origin: downloadSourceOrigin };
        // Reconcile the actual response origin's Files policy BEFORE rejecting declared Content-Length
        // at CDP header time (prevents false rejections when initiating cap < CDN cap or CDN is unlimited).
        const resolveHeaderMaxBytesForUrl = (responseUrl: string): number | null => {
          const respOrigin = safeCanonicalOrigin(responseUrl);
          if (!respOrigin || respOrigin === downloadSourceOrigin) {
            if (effectiveFilePolicy.maxFileBytes === null && effectiveAction.maxBytes === undefined) {
              return null;
            }
            return effectiveMaxBytes;
          }
          const respPolicy = resolveEffectiveFilePolicy({
            store,
            profileId,
            clientId,
            origin: respOrigin,
          });
          if (!respPolicy.enabled) {
            return effectiveMaxBytes;
          }
          if (deferredRedirectDownloadApproval && deferredRedirectDownloadApproval.approvedOrigin === respOrigin) {
            return deferredRedirectDownloadApproval.maxBytes;
          }
          if (deferredDualOriginRedirectApproval && store) {
            const candidate = store.getApproval(deferredDualOriginRedirectApproval.approvalId);
            const expectedDualHash = makeDualOriginTargetHash(
              deferredDualOriginRedirectApproval.maxBytes,
              respOrigin,
            );
            if (candidate && candidate.targetHash === expectedDualHash) {
              return deferredDualOriginRedirectApproval.maxBytes;
            }
          }
          if (approvedDownloadCeiling !== undefined && (approvedDownloadOrigin ?? directDownloadHrefOrigin) === respOrigin) {
            return approvedDownloadCeiling;
          }
          if (respPolicy.maxFileBytes === null) {
            return effectiveAction.maxBytes ?? null;
          }
          return effectiveAction.maxBytes !== undefined
            ? Math.min(respPolicy.maxFileBytes, effectiveAction.maxBytes)
            : respPolicy.maxFileBytes;
        };
        const capture = interceptor.armDownloadCapture(
          timeoutMs,
          effectiveMaxBytes,
          resolveHeaderMaxBytesForUrl,
        );
        const escalateOverLimitToApproval = (
          overErr: HansonError,
          originForApproval: string,
          autoLimit: number | null,
          reserveForCheck?: number,
        ): never => {
          if (
            overErr.details?.reasonCode !== "DOWNLOAD_TOO_LARGE" ||
            autoLimit === null ||
            !store ||
            effectiveAction.maxBytes !== undefined
          ) {
            throw overErr;
          }
          const isUnknownTotal = overErr.details?.unknownTotal === true;
          const observedBytes =
            typeof overErr.details?.bytes === "number" && overErr.details.bytes > autoLimit
              ? isUnknownTotal
                ? Math.max(overErr.details.bytes, autoLimit * 4)
                : overErr.details.bytes
              : autoLimit * 4;
          // Check physical disk space first so we never ask the operator to approve a file that cannot fit.
          assertSufficientDiskSpace(
            getProfileStagingDir(profileId, homeDir),
            observedBytes,
            reserveForCheck,
          );
          const needsDualOriginApproval =
            originForApproval !== currentOrigin && initiatingRequiresApproval;
          const approvalOrigin = needsDualOriginApproval ? currentOrigin : originForApproval;
          const largeDlHash = needsDualOriginApproval
            ? makeDualOriginTargetHash(observedBytes, originForApproval)
            : policy.hashActionTarget(
                "capture_download",
                effectiveAction.selector,
                `large_download:${observedBytes}|${effectiveAction.destinationBinding ?? ""}`,
              );
          const targetSummaryOverride = needsDualOriginApproval
            ? `Large file download (${isUnknownTotal ? "up to " : ""}${formatReadableBytes(observedBytes)} > ${formatReadableBytes(autoLimit)} auto-allow) from ${originForApproval} via ${currentOrigin}`
            : `Large file download (${isUnknownTotal ? "up to " : ""}${formatReadableBytes(observedBytes)} > ${formatReadableBytes(autoLimit)} auto-allow) from ${originForApproval}`;
          const approvalId = ensurePendingApprovalId({
            store,
            clientId,
            profileId,
            origin: approvalOrigin,
            action: effectiveAction,
            targetHash: largeDlHash,
            targetSummaryOverride,
          });
          throw new HansonError(
            "APPROVAL_REQUIRED",
            `Download (${formatReadableBytes(observedBytes)}) exceeds the ${formatReadableBytes(autoLimit)} auto-allow threshold. Operator approval requested in Portal Notifications.`,
            {
              origin: approvalOrigin,
              ...(needsDualOriginApproval ? { sourceOrigin: originForApproval } : {}),
              actionType: "capture_download",
              reasonCode: "LARGE_FILE_APPROVAL_REQUIRED",
              bytes: observedBytes,
              maxBytes: autoLimit,
              requestedMaxBytes: observedBytes,
              ...(approvalId ? { approvalId } : {}),
              ...(dashboardApprovalsUrl ? { dashboardUrl: dashboardApprovalsUrl } : {}),
            },
          );
        };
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
            let download: CapturedDownload;
            try {
              download = await capture.promise;
            } catch (captureErr) {
              if (isHansonError(captureErr) && captureErr.details?.reasonCode === "DOWNLOAD_TOO_LARGE") {
                const headerOrigin =
                  typeof captureErr.details?.origin === "string"
                    ? safeCanonicalOrigin(captureErr.details.origin)
                    : null;
                const targetOriginForApproval = headerOrigin ?? downloadSourceOrigin;
                if (headerOrigin && headerOrigin !== downloadSourceOrigin) {
                  if (!policy.evaluateNavigation(clientId, profileId, headerOrigin).allowed) {
                    throw new HansonError("ORIGIN_NOT_ALLOWED", "Download response origin blocked by policy", {
                      origin: headerOrigin,
                      reasonCode: "ORIGIN_NOT_ALLOWED",
                    });
                  }
                  const redirPolicy = resolveEffectiveFilePolicy({
                    store,
                    profileId,
                    clientId,
                    origin: headerOrigin,
                  });
                  if (!redirPolicy.enabled) {
                    throw new HansonError(
                      "FORBIDDEN",
                      "Local staging is disabled for the download response origin.",
                      { origin: headerOrigin, reasonCode: "STAGING_DISABLED" },
                    );
                  }
                  escalateOverLimitToApproval(
                    captureErr,
                    headerOrigin,
                    redirPolicy.maxFileBytes,
                    redirPolicy.diskReserveBytes ?? effectiveDiskReserveBytes,
                  );
                }
                escalateOverLimitToApproval(
                  captureErr,
                  targetOriginForApproval,
                  effectiveFilePolicy.maxFileBytes,
                  effectiveDiskReserveBytes,
                );
              }
              throw captureErr;
            }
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
            const actualPolicyAutoCap =
              actualFilePolicy.maxFileBytes ?? MAX_CONFIGURABLE_STAGING_FILE_BYTES;
            // Consume a deferred redirected-origin large-file approval strictly against `actualOrigin`.
            let redirectApprovedCeiling: number | undefined;
            if (deferredDualOriginRedirectApproval && store) {
              const expectedDualHash = makeDualOriginTargetHash(
                deferredDualOriginRedirectApproval.maxBytes,
                actualOrigin,
              );
              const consumedDualRedirect = store.consumeApproval({
                approvalId: deferredDualOriginRedirectApproval.approvalId,
                clientId,
                profileId,
                origin: currentOrigin,
                actionType: "capture_download",
                targetHash: expectedDualHash,
              });
              if (!consumedDualRedirect) {
                throw new HansonError(
                  "APPROVAL_INVALID",
                  "Cross-origin large-file download approval did not match the final response origin",
                  { origin: actualOrigin, reasonCode: "APPROVAL_INVALID" },
                );
              }
              redirectApprovedCeiling = deferredDualOriginRedirectApproval.maxBytes;
            } else if (deferredRedirectDownloadApproval && store) {
              const consumedRedirect = store.consumeApproval({
                approvalId: deferredRedirectDownloadApproval.approvalId,
                clientId,
                profileId,
                origin: actualOrigin,
                actionType: "capture_download",
                targetHash: deferredRedirectDownloadApproval.targetHash,
              });
              if (!consumedRedirect) {
                throw new HansonError(
                  "APPROVAL_INVALID",
                  "Redirected large-file download approval did not match the final response origin",
                  { origin: actualOrigin, reasonCode: "APPROVAL_INVALID" },
                );
              }
              redirectApprovedCeiling = deferredRedirectDownloadApproval.maxBytes;
            }
            // Only honor a pre-click large-file approval when the final response origin matches
            // the approved origin (or the final origin's own auto-allow cap is >= the approved ceiling).
            const effectiveApprovedOrigin = approvedDownloadOrigin ?? directDownloadHrefOrigin;
            const actualMaxBytes =
              redirectApprovedCeiling !== undefined
                ? redirectApprovedCeiling
                : approvedDownloadCeiling !== undefined &&
                    (actualOrigin === effectiveApprovedOrigin || actualPolicyAutoCap >= approvedDownloadCeiling)
                  ? approvedDownloadCeiling
                  : effectiveAction.maxBytes !== undefined
                    ? Math.min(actualPolicyAutoCap, effectiveAction.maxBytes)
                    : actualPolicyAutoCap;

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
            let receipt;
            try {
              receipt = await saveCapturedDownload({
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
            } catch (stageErr) {
              if (isHansonError(stageErr) && stageErr.details?.reasonCode === "DOWNLOAD_TOO_LARGE") {
                escalateOverLimitToApproval(
                  stageErr,
                  actualOrigin,
                  actualFilePolicy.maxFileBytes,
                  actualFilePolicy.diskReserveBytes ?? effectiveDiskReserveBytes,
                );
              }
              throw stageErr;
            }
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
          // Scale hard watchdog ceiling cleanly even when an initiating origin has a smaller cap
          // than a higher-cap or unlimited CDN it redirects to (inactivity stall watchdog still bounds stalled streams).
          const maxDurationMs = resolveAdaptiveMaxDurationMs(
            effectiveFilePolicy.maxFileBytes === null
              ? MAX_CONFIGURABLE_STAGING_FILE_BYTES
              : Math.max(effectiveMaxBytes, DEFAULT_MAX_STAGING_FILE_BYTES),
          );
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

