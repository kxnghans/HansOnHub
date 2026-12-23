import type { Page } from "playwright-core";
import {
  HansonError,
  getProfileStagingDir,
  isHansonError,
  type DownloadReceipt,
  type InteractAction,
  type IPolicyEvaluator,
  type IStateStore,
} from "../../contracts";
import { deliver, resolveDestination } from "../delivery";

type ResolvedDestination = ReturnType<typeof resolveDestination>;
import {
  cancelDownloadJob,
  createAdaptiveDownloadWatchdog,
  registerActiveDownload,
  resolveAdaptiveMaxDurationMs,
  startDownloadJob,
  type TransferPhase,
} from "../download-jobs";
import { resolveEffectiveFilePolicy } from "../file-policy";
import {
  assertSufficientDiskSpace,
  DEFAULT_MAX_STAGING_FILE_BYTES,
  MAX_CONFIGURABLE_STAGING_FILE_BYTES,
  saveCapturedDownload,
  type CapturedDownload,
} from "../staging";
import type { OwnedClientTab } from "../tab-manager";
import { safeCanonicalOrigin, type TargetHandle } from "./common";
import { ensurePendingApprovalId, formatReadableBytes } from "./interaction-helpers";

export interface DownloadApprovalState {
  directDownloadHrefOrigin: string;
  initiatingRequiresApproval: boolean;
  approvedDownloadCeiling?: number;
  approvedDownloadOrigin?: string;
  deferredRedirectDownloadApproval?: {
    approvalId: string;
    targetHash: string;
    maxBytes: number;
    approvedOrigin: string;
  };
  deferredDualOriginRedirectApproval?: {
    approvalId: string;
    maxBytes: number;
  };
  largeFileApprovalConsumed: boolean;
  makeDualOriginTargetHash: (maxBytesVal: number, sourceOrigin: string) => string;
}

export async function evaluatePreClickDownloadApproval(params: {
  policy: IPolicyEvaluator;
  store?: IStateStore;
  homeDir?: string;
  clientId: string;
  profileId: string;
  handle: TargetHandle;
  currentUrl: string;
  currentOrigin: string;
  effectiveAction: InteractAction;
  sensitiveCategory: Parameters<IPolicyEvaluator["evaluateInteraction"]>[0]["actionCategory"];
  implicitSubmit: boolean;
  dashboardApprovalsUrl?: string;
  checkNotBlockedByPolicy: (checkOriginUrl: string, checkAction: InteractAction) => void;
}): Promise<DownloadApprovalState> {
  const {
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
  } = params;

  let directDownloadHrefOrigin = currentOrigin;
  let approvedDownloadCeiling: number | undefined;
  let approvedDownloadOrigin: string | undefined;
  let deferredRedirectDownloadApproval: DownloadApprovalState["deferredRedirectDownloadApproval"];
  let deferredDualOriginRedirectApproval: DownloadApprovalState["deferredDualOriginRedirectApproval"];
  let largeFileApprovalConsumed = false;

  const initiatingTargetHash = policy.hashActionTarget(
    "capture_download",
    effectiveAction.selector,
    effectiveAction.destinationBinding,
    effectiveAction.key ?? effectiveAction.dialogAction,
  );
  const initiatingRequiresApproval = policy.evaluateInteraction({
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
        if (directDownloadHrefOrigin === currentOrigin) {
          largeFileApprovalConsumed = true;
        }
      } else {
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

  return {
    directDownloadHrefOrigin,
    initiatingRequiresApproval,
    approvedDownloadCeiling,
    approvedDownloadOrigin,
    deferredRedirectDownloadApproval,
    deferredDualOriginRedirectApproval,
    largeFileApprovalConsumed,
    makeDualOriginTargetHash,
  };
}

export async function dispatchDownloadAction(params: {
  tab: OwnedClientTab;
  targetPage: Page;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  homeDir?: string;
  handle: TargetHandle;
  currentUrl: string;
  currentOrigin: string;
  effectiveAction: InteractAction;
  timeoutMs: number;
  destination?: ResolvedDestination;
  dashboardApprovalsUrl?: string;
  approvalState: DownloadApprovalState;
  runAgentInput: <T>(fn: () => Promise<T>) => Promise<T>;
  complete: () => void;
}): Promise<{ asyncDownloadId: string } | { downloadReceipt: DownloadReceipt }> {
  const {
    tab,
    targetPage,
    policy,
    store,
    homeDir,
    handle,
    currentOrigin,
    effectiveAction,
    timeoutMs,
    destination,
    dashboardApprovalsUrl,
    approvalState,
    runAgentInput,
    complete,
  } = params;
  const { interceptor, clientId, profileId } = tab;
  const {
    directDownloadHrefOrigin,
    initiatingRequiresApproval,
    approvedDownloadCeiling,
    approvedDownloadOrigin,
    deferredRedirectDownloadApproval,
    deferredDualOriginRedirectApproval,
    makeDualOriginTargetHash,
  } = approvalState;

  if (!homeDir) {
    throw new HansonError("INTERNAL_ERROR", "Staging home directory is not configured");
  }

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

      const effectiveDestination =
        destination && actualOrigin !== currentOrigin && effectiveAction.destination
          ? resolveDestination(homeDir, effectiveAction.destination, profileId, clientId, actualOrigin)
          : destination;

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
    void capture.promise.catch(() => {});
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
      return { asyncDownloadId: downloadId };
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
      const [downloadReceipt] = await Promise.all([transferPromise, clickPromise]);
      return { downloadReceipt };
    } catch (syncErr) {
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
}
