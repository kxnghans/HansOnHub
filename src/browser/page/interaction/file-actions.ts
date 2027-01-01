import { Readable } from "node:stream";
import {
  PUSH_CHALLENGE_SELECTOR,
  QR_CHALLENGE_SELECTOR,
} from "../../local-login";
import { HansonError, type InteractResult } from "../../../contracts";
import { hasAnyEffectiveFileAccess, resolveEffectiveFilePolicy } from "../../file-policy";
import {
  MAX_CONFIGURABLE_STAGING_FILE_BYTES,
  removeOwnedStagedFile,
  resolveStagedUploadFile,
  saveCapturedDownload,
} from "../../staging";
import { normalizeUploadStagingPaths } from "../common";
import {
  enforceInteractionPolicy,
  formatReadableBytes,
} from "../interaction-helpers";
import type { PageActionContext } from "./types";

/**
 * Post-verified cleanup of one client-owned managed staged capture to keep disk usage flat
 * across multi-hundred-GB / 1 TB multi-file folder transfers.
 */
export function executeCleanupStagedFile(ctx: PageActionContext): InteractResult {
  const { params, pageUrl, pageOrigin } = ctx;
  const { tab, policy, store, homeDir, action, dashboardBaseUrl } = params;
  const { clientId, profileId } = tab;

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

/**
 * Opt-in staging gate for sandboxed local file uploads and download capture.
 * Check pageOrigin OR any site-level override (for cross-origin target iframes) before resolving target handle.
 */
export function ensureStagingEnabled(ctx: PageActionContext): void {
  const { params, pageOrigin } = ctx;
  const { tab, policy, store, homeDir } = params;
  const { clientId, profileId } = tab;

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
      },
    );
  }
  if (!homeDir) {
    throw new HansonError("INTERNAL_ERROR", "Staging home directory is not configured");
  }
}

/**
 * Validate staged upload path syntax, containment, and provenance before resolving target frame
 * so bad paths never burn approvals; target-frame size limits are enforced once targetUrl is resolved.
 */
export function prevalidateUploadPaths(
  ctx: PageActionContext,
  canUseSourceOrigin: (sourceOrigin: string) => boolean,
): string[] {
  const { params } = ctx;
  const { tab, homeDir, action } = params;
  const { clientId, profileId } = tab;

  if (!homeDir) return [];
  const rawUploadPaths = normalizeUploadStagingPaths(action);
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
        { reasonCode: "STAGING_FILE_TOO_LARGE", bytes: combinedBytes, maxBytes: hardCap },
      );
    }
  }
  return rawUploadPaths;
}

/** `Files`-gated PDF printing via CDP `Page.printToPDF`, masking secret/challenge elements. */
export async function executePrintToPdf(ctx: PageActionContext): Promise<InteractResult> {
  const { params, targetPage, pageUrl, pageOrigin } = ctx;
  const { tab, policy, store, homeDir, action, dashboardBaseUrl, beforeDispatch } = params;
  const { clientId, profileId } = tab;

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
  const ctxObj = typeof targetPage.context === "function" ? targetPage.context() : null;
  if (!ctxObj || typeof ctxObj.newCDPSession !== "function") {
    throw new HansonError("BROWSER_UNAVAILABLE", "CDP session unavailable for print_to_pdf");
  }
  const cdp = await ctxObj.newCDPSession(targetPage);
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
  const titleBase =
    (await targetPage.title().catch(() => "page"))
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
