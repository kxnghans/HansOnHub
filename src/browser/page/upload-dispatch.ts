import type { Page } from "playwright-core";
import {
  HansonError,
  type InteractAction,
  type IPolicyEvaluator,
  type IStateStore,
  type UploadReceipt,
} from "../../contracts";
import { resolveEffectiveFilePolicy } from "../file-policy";
import {
  MAX_CONFIGURABLE_STAGING_FILE_BYTES,
  resolveStagedUploadFile,
  type ResolvedStagedUpload,
} from "../staging";
import { safeCanonicalOrigin, type TargetHandle } from "./common";
import { ensurePendingApprovalId, formatReadableBytes } from "./interaction-helpers";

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

export function buildCompactUploadReceipt(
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

export interface UploadValidationContext {
  homeDir?: string;
  store?: IStateStore;
  profileId: string;
  clientId: string;
  action: InteractAction;
  rawUploadPaths: string[];
  canUseSourceOrigin: (origin: string) => boolean;
}

export interface ValidatedUploadSet {
  files: ResolvedStagedUpload[];
  combinedBytes: number;
  autoAllowLimit: number | null;
}

/**
 * Revalidate target-origin file policy, provenance, containment, and combined size
 * right before policy enforcement and right before final file binding (defeats TOCTOU & frame bypass).
 */
export function revalidateUploadsForOrigin(
  ctx: UploadValidationContext,
  destOrigin: string,
  opts?: { approvedByteCeiling?: number; enforceAutoAllow?: boolean },
): ValidatedUploadSet {
  const { homeDir, store, profileId, clientId, action, rawUploadPaths, canUseSourceOrigin } = ctx;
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
}

/**
 * Enforce the large-file approval gate for uploads exceeding the profile/site auto-allow threshold.
 */
export function enforceLargeUploadApproval(params: {
  policy: IPolicyEvaluator;
  store?: IStateStore;
  clientId: string;
  profileId: string;
  currentUrl: string;
  currentOrigin: string;
  effectiveAction: InteractAction;
  rawUploadPaths: string[];
  preflightUploadInfo: { combinedBytes: number; autoAllowLimit: number | null };
  dashboardApprovalsUrl?: string;
  checkNotBlockedByPolicy: (checkOriginUrl: string, checkAction: InteractAction) => void;
}): { approvedUploadByteCeiling?: number; largeFileApprovalConsumed: boolean } {
  const {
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
  } = params;

  if (
    preflightUploadInfo.autoAllowLimit === null ||
    preflightUploadInfo.combinedBytes <= preflightUploadInfo.autoAllowLimit
  ) {
    return { largeFileApprovalConsumed: false };
  }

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
  return {
    approvedUploadByteCeiling: preflightUploadInfo.combinedBytes,
    largeFileApprovalConsumed: true,
  };
}

/**
 * Execute direct `<input type="file">` or native `FileChooser` upload dispatch with
 * exact page, element, frame, canonical origin, revocation, and TOCTOU byte verification.
 */
export async function dispatchUploadAction(params: {
  validationCtx: UploadValidationContext;
  policy: IPolicyEvaluator;
  targetPage: Page;
  handle: TargetHandle;
  currentOrigin: string;
  timeoutMs: number;
  approvedUploadByteCeiling?: number;
  beforeDispatch?: (targetPage: Page) => Promise<void>;
  runAgentInput: <T>(fn: () => Promise<T>) => Promise<T>;
}): Promise<UploadReceipt> {
  const {
    validationCtx,
    policy,
    targetPage,
    handle,
    currentOrigin,
    timeoutMs,
    approvedUploadByteCeiling,
    beforeDispatch,
    runAgentInput,
  } = params;
  const { store, profileId, clientId } = validationCtx;

  const isFileInput = await handle
    .evaluate((el) => el instanceof HTMLInputElement && el.type.toLowerCase() === "file")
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
    const { files: freshUploads } = revalidateUploadsForOrigin(validationCtx, currentOrigin, {
      approvedByteCeiling: approvedUploadByteCeiling,
      enforceAutoAllow: true,
    });
    const absolutePaths = freshUploads.map((item) => item.absolutePath);
    const filePayload = absolutePaths.length === 1 ? absolutePaths[0]! : absolutePaths;
    await runAgentInput(() => handle.setInputFiles(filePayload));
    return buildCompactUploadReceipt(freshUploads, "input_files");
  }

  // Modern SPA triggers (e.g. Google Drive "New -> File upload") open a native FileChooser on click.
  const visible = await handle.isVisible().catch(() => false);
  if (!visible) {
    throw new HansonError(
      "ELEMENT_NOT_INTERACTABLE",
      "Upload trigger element is hidden or not visible in the current viewport",
      { origin: currentOrigin, actionType: "upload_file", reasonCode: "ELEMENT_HIDDEN" },
    );
  }
  const [chooser] = await Promise.all([
    targetPage.waitForEvent("filechooser", { timeout: timeoutMs }),
    runAgentInput(() => handle.click({ timeout: timeoutMs })),
  ]);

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

  await beforeDispatch?.(targetPage);
  checkUploadForOrigin(currentOrigin);
  const { files: freshUploads } = revalidateUploadsForOrigin(validationCtx, currentOrigin, {
    approvedByteCeiling: approvedUploadByteCeiling,
    enforceAutoAllow: true,
  });
  const absolutePaths = freshUploads.map((item) => item.absolutePath);
  const filePayload = absolutePaths.length === 1 ? absolutePaths[0]! : absolutePaths;

  await runAgentInput(() => chooser.setFiles(filePayload));
  return buildCompactUploadReceipt(freshUploads, "file_chooser");
}
