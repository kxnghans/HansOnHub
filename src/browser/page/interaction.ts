import type { Page } from "playwright-core";
import { deliver, resolveDestination } from "../delivery";
import {
  HansonError,
  isHansonError,
  type InteractAction,
  type InteractResult,
  type IPolicyEvaluator,
  type IStateStore,
} from "../../contracts";
import { registerActiveDownload, startDownloadJob } from "../download-jobs";
import { resolveStagedUploadFile, saveCapturedDownload } from "../staging";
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

  // Opt-in staging gate for sandboxed local file uploads and download capture.
  if (action.type === "upload_file" || action.type === "capture_download") {
    const profile = store?.getProfile(profileId);
    if (!profile || profile.stagingEnabled !== true) {
      throw new HansonError(
        "FORBIDDEN",
        "Local staging is disabled for this profile. Enable stagingEnabled to allow sandboxed uploads or downloads.",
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

  // Validate staged upload path(s) before resolving/consuming any approval so bad paths never burn approvals (HH-45).
  let resolvedUploads: Array<{ absolutePath: string; stagingRelativePath: string; bytes: number }> = [];
  if (action.type === "upload_file" && homeDir) {
    const rawPaths = normalizeUploadStagingPaths(action);
    if (rawPaths.length === 0) {
      throw new HansonError("VALIDATION_ERROR", "Missing staged upload path");
    }
    let combinedBytes = 0;
    const maxBudget = action.maxBytes;
    resolvedUploads = rawPaths.map((rawPath) => {
      const staged = resolveStagedUploadFile(homeDir, rawPath, maxBudget);
      combinedBytes += staged.bytes;
      if (maxBudget !== undefined && combinedBytes > maxBudget) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Combined staged upload files exceed maximum allowed upload size",
          { reasonCode: "STAGING_FILE_TOO_LARGE", bytes: combinedBytes, maxBytes: maxBudget }
        );
      }
      return staged;
    });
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
      resolvedUploads,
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
  resolvedUploads: Array<{ absolutePath: string; stagingRelativePath: string; bytes: number }>;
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
    resolvedUploads,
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
        if (resolvedUploads.length === 0) {
          throw new HansonError("VALIDATION_ERROR", "Missing staged upload path");
        }
        const absolutePaths = resolvedUploads.map((item) => item.absolutePath);
        const filePayload = absolutePaths.length === 1 ? absolutePaths[0]! : absolutePaths;
        const isFileInput = await handle
          .evaluate(
            (el) => el instanceof HTMLInputElement && el.type.toLowerCase() === "file"
          )
          .catch(() => false);

        const checkUpload=()=>{
          if (!store?.getProfile(profileId)?.stagingEnabled || store.getPaused() || store.recovery?.state(profileId).paused ||
              !policy.evaluateNavigation(clientId,profileId,currentOrigin).allowed)
            throw new HansonError("FEATURE_DISABLED","Upload revoked.");
        };
        checkUpload();
        if (isFileInput) {
          const totalBytes = resolvedUploads.reduce((sum, item) => sum + item.bytes, 0);
          const needsCdpUpload = totalBytes > 40 * 1024 * 1024;
          let usedCdp = false;
          if (needsCdpUpload) {
            const ctx = typeof targetPage.context === "function" ? targetPage.context() : null;
            if (ctx && typeof ctx.newCDPSession === "function") {
              const marker = `hh-upload-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
              let cdp: Awaited<ReturnType<typeof ctx.newCDPSession>> | null = null;
              try {
                await handle.evaluate((el, id) => {
                  el.setAttribute("data-hansonhub-upload-target", id);
                }, marker);
                cdp = await ctx.newCDPSession(targetPage);
                const evalRes = (await cdp.send("Runtime.evaluate", {
                  expression: `(() => {
                    const sel = '[data-hansonhub-upload-target="${marker}"]';
                    const find = (root) => {
                      const direct = root.querySelector?.(sel);
                      if (direct) return direct;
                      for (const el of root.querySelectorAll?.("*") ?? []) {
                        if (el.shadowRoot) {
                          const nested = find(el.shadowRoot);
                          if (nested) return nested;
                        }
                      }
                      return null;
                    };
                    return find(document);
                  })()`,
                })) as { result?: { objectId?: string } };
                const objectId = evalRes?.result?.objectId;
                if (objectId) {
                  await cdp.send("DOM.setFileInputFiles", {
                    files: absolutePaths,
                    objectId,
                  });
                  usedCdp = true;
                }
              } finally {
                if (cdp) {
                  await cdp.detach().catch(() => {});
                }
                await handle
                  .evaluate((el) => el.removeAttribute("data-hansonhub-upload-target"))
                  .catch(() => {});
              }
            }
          }
          if (!usedCdp) {
            await handle.setInputFiles(filePayload);
          }
          uploadReceipt = {
            files: resolvedUploads.map(({ stagingRelativePath, bytes }) => ({
              stagingRelativePath,
              bytes,
            })),
            method: "input_files",
          };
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
          const [chooser] = await Promise.all([
            targetPage.waitForEvent("filechooser", { timeout: timeoutMs }),
            handle.click({ timeout: timeoutMs }),
          ]);
          checkUpload();
          await chooser.setFiles(filePayload);
          uploadReceipt = {
            files: resolvedUploads.map(({ stagingRelativePath, bytes }) => ({
              stagingRelativePath,
              bytes,
            })),
            method: "file_chooser",
          };
        }
        break;
      }
      case "capture_download": {
        if (!homeDir) {
          throw new HansonError("INTERNAL_ERROR", "Staging home directory is not configured");
        }
        // Fail closed before clicking if the target link directly points to an unapproved origin.
        const directHref = await handle
          .evaluate((el) => {
            const anchor = el instanceof HTMLAnchorElement ? el : el.closest("a[href]");
            return anchor instanceof HTMLAnchorElement ? anchor.href : "";
          })
          .catch(() => "");
        if (/^https?:\/\//i.test(directHref)) {
          const hrefDecision = policy.evaluateNavigation(clientId, profileId, directHref);
          if (!hrefDecision.allowed) {
            throw new HansonError("ORIGIN_NOT_ALLOWED", "Download origin blocked", {
              origin: hrefDecision.origin,
              reasonCode: hrefDecision.reasonCode,
            });
          }
        }
        const owner = { homeDir, clientId, profileId, origin: currentOrigin };
        const capture = interceptor.armDownloadCapture(timeoutMs, effectiveAction.maxBytes);
        // The tab stays serialized through the click. Only the transfer may outlive the call.
        const transfer = async (signal: AbortSignal) => {
          signal.addEventListener("abort", capture.disarm, { once: true });
          try {
            const download = await capture.promise;
            const authorized = () => store?.getProfile(profileId)?.stagingEnabled === true &&
              !store.getPaused() && !store.recovery?.state(profileId).paused &&
              policy.evaluateNavigation(clientId, profileId, currentOrigin).allowed;
            const receipt=await saveCapturedDownload({
              ...owner, download, signal, maxBytes: effectiveAction.maxBytes,
              stillAuthorized:authorized,
            });
            if(!destination)return receipt;
            const delivery=await deliver(homeDir,receipt,destination,signal,authorized);
            return {...receipt,delivery};
          } finally {
            signal.removeEventListener("abort", capture.disarm);
            capture.disarm();
          }
        };
        try {
          // The cache command must reach CDP before a repeated download can dispatch.
          void capture.promise.catch(()=>{});
          await capture.ready;
          if(!store?.getProfile(profileId)?.stagingEnabled || store.getPaused() || store.recovery?.state(profileId).paused)
            throw new HansonError("FEATURE_DISABLED","Capture revoked.");
          if (effectiveAction.async) {
            const downloadId = startDownloadJob(owner, transfer);
            await handle.click({ timeout: timeoutMs, noWaitAfter: true });
            complete();
            return { status: "executed", executed: true, url: currentUrl, origin: currentOrigin,
              message: "Poll read_staged_file with this downloadId.", downloadId, reasonCode };
          }
          const controller = new AbortController();
          const unregister = registerActiveDownload(owner, controller);
          const syncSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]);
          try {
            [downloadReceipt] = await Promise.all([
              transfer(syncSignal),
              handle.click({ timeout: timeoutMs, noWaitAfter: true }),
            ]);
          } finally {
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

  return {
    executed: true,
    status: "executed",
    ...(effectiveAction.approvalId ? { approvalId: effectiveAction.approvalId } : {}),
    url: finalUrl,
    origin: finalOrigin,
    reasonCode,
    message: downloadReceipt
      ? `Captured download '${downloadReceipt.filename}' (${downloadReceipt.bytes} bytes)`
      : uploadReceipt
        ? `Uploaded ${uploadReceipt.files.length} staged ${uploadReceipt.files.length === 1 ? "file" : "files"} via ${uploadReceipt.method}`
        : effectiveAction.redact
          ? "Redacted interaction executed successfully"
          : "Interaction executed successfully",
    ...(downloadReceipt ? { downloadReceipt } : {}),
    ...(uploadReceipt ? { uploadReceipt } : {}),
    ...(dialogReceipt ? { dialogReceipt } : {}),
    ...(openPopups.length > 0 ? { openPopups } : {}),
  };
}

