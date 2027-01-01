import type { Page } from "playwright-core";
import { recordStructuredDiagnostic } from "../../../server/daemon-log";
import {
  HansonError,
  isHansonError,
  type InteractAction,
  type InteractResult,
  type IPolicyEvaluator,
  type IStateStore,
  type InterruptedActionSubcode,
} from "../../../contracts";
import type { OwnedClientTab } from "../../tab-manager";
import { MAX_POPUP_INDEX, safeCanonicalOrigin, summarizeOpenPopups } from "../common";

const OPEN_POPUP_ERROR_CODES = new Set([
  "UNKNOWN_OUTCOME",
  "TIMEOUT",
  "ELEMENT_NOT_INTERACTABLE",
  "ORIGIN_NOT_ALLOWED",
  "STALE_REF",
  "BROWSER_NAV_ERROR",
]);

export function consumedApproval(reasonCode: string): boolean {
  return reasonCode === "APPROVAL_CONSUMED" || reasonCode.endsWith("_APPROVED");
}

export function recordInterruption(
  store: IStateStore | undefined,
  tab: OwnedClientTab,
  opId: string | undefined,
  origin: string,
  action: string,
  reasonCode: string,
  subcode: InterruptedActionSubcode,
  startedAt: number,
) {
  const { profileId, clientId } = tab;
  const preDispatch = subcode === "pre_dispatch_timeout";
  const dispatchOutcome: "definitely_not_dispatched" | "possibly_dispatched" = preDispatch
    ? "definitely_not_dispatched"
    : "possibly_dispatched";
  const elapsedMs = Math.round(performance.now() - startedAt);
  const recordedAt = new Date().toISOString();
  const fact = {
    clientId,
    origin,
    action,
    targetSummary: null,
    subcode,
    dispatchOutcome,
    recordedAt,
    elapsedMs,
  } as const;
  const recovery = store?.recovery;
  recordStructuredDiagnostic({
    profileId,
    clientId,
    reasonSubcode: subcode,
    dispatchOutcome,
    opId: opId ?? null,
    origin,
    action,
    controlActive: recovery?.state(profileId).paused === true,
    elapsedMs,
  });
  const ask = consumedApproval(reasonCode);
  const fenced = !preDispatch && ask && !!opId;
  if (fenced && opId) {
    recovery?.fenceOperation(profileId, { ...fact, tabId: tab.tabId, opId });
  } else {
    recovery?.recordInterruptedAction(profileId, { ...fact, opId: opId ?? null });
    if (opId) recovery?.settleInterruption(profileId, opId);
  }
  return {
    opId: opId ?? null,
    reasonSubcode: subcode,
    dispatchOutcome,
    recordedAt,
    elapsedMs,
    advisory: !fenced,
  };
}

export async function attachOpenPopupsToError(params: {
  error: unknown;
  tab: OwnedClientTab;
  policy?: IPolicyEvaluator;
  targetPage?: Page;
  previousPopups?: Set<Page>;
}): Promise<unknown> {
  const { error, tab, policy, targetPage, previousPopups } = params;
  if (!isHansonError(error) || tab.pendingDialog || !OPEN_POPUP_ERROR_CODES.has(error.code)) {
    return error;
  }
  const existingDetails = error.details ?? {};
  const hasExistingOpenPopups =
    Array.isArray(existingDetails.openPopups) && existingDetails.openPopups.length > 0;
  const hasExistingPopupMeta = existingDetails.navigationReceiptKind !== undefined;
  if (hasExistingOpenPopups && hasExistingPopupMeta) {
    return error;
  }
  const currentPopups =
    typeof tab.interceptor.getAllowedPopups === "function"
      ? tab.interceptor.getAllowedPopups()
      : [];
  if (currentPopups.length === 0) {
    return error;
  }
  const summaries = await summarizeOpenPopups(tab).catch(() => []);
  const newPopupIndex = previousPopups
    ? currentPopups.findIndex(
        (popup, index) =>
          index <= MAX_POPUP_INDEX && !previousPopups.has(popup) && popup !== targetPage,
      )
    : -1;
  const newPopupUrl = newPopupIndex >= 0 ? currentPopups[newPopupIndex]?.url() : undefined;
  const newPopupOrigin = newPopupUrl ? safeCanonicalOrigin(newPopupUrl) : null;
  const newPopupAllowed =
    Boolean(newPopupUrl && newPopupOrigin) &&
    (!policy || policy.evaluateNavigation(tab.clientId, tab.profileId, newPopupUrl!).allowed);

  const compactPopups = summaries.map(({ index, origin }) => ({ index, origin }));
  if (
    compactPopups.length === 0 &&
    newPopupAllowed &&
    newPopupOrigin &&
    newPopupIndex >= 0
  ) {
    compactPopups.push({ index: newPopupIndex, origin: newPopupOrigin });
  }
  if (compactPopups.length === 0) {
    return error;
  }

  const openPopups =
    hasExistingOpenPopups && existingDetails.openPopups !== undefined
      ? existingDetails.openPopups
      : compactPopups;
  const hasNewPopup = !hasExistingPopupMeta && newPopupAllowed && newPopupOrigin && newPopupIndex >= 0;

  return new HansonError(error.code, error.message, {
    ...existingDetails,
    openPopups,
    ...(hasNewPopup
      ? {
          navigationReceiptKind: "popup_opened",
          popupTabId: tab.tabId,
          popupIndex: newPopupIndex,
          popupOrigin: newPopupOrigin,
        }
      : {}),
  });
}

export function applyNavigationReceipt(params: {
  result: InteractResult;
  tab: OwnedClientTab;
  policy: IPolicyEvaluator;
  action: InteractAction;
  targetPage: Page;
  originalUrl: string;
  previousPopups: Set<Page>;
  previousBlock: ReturnType<NonNullable<OwnedClientTab["interceptor"]["getLastBlockedDocument"]>>;
}): InteractResult {
  const { result, tab, policy, action, targetPage, originalUrl, previousPopups, previousBlock } = params;
  if (
    action.type === "upload_file" ||
    action.type === "capture_download" ||
    action.type === "cleanup_staged_file"
  ) {
    return result;
  }

  const currentPopups =
    typeof tab.interceptor.getAllowedPopups === "function"
      ? tab.interceptor.getAllowedPopups()
      : [];
  const popupIndex = currentPopups.findIndex(
    (popup, index) =>
      index <= MAX_POPUP_INDEX && !previousPopups.has(popup) && popup !== targetPage,
  );
  const popupUrl = currentPopups[popupIndex]?.url();
  const popupOrigin = popupUrl && safeCanonicalOrigin(popupUrl);
  const popupAllowed =
    Boolean(popupUrl && popupOrigin) &&
    policy.evaluateNavigation(tab.clientId, tab.profileId, popupUrl!).allowed;
  const sameTabChanged = result.url !== originalUrl && !targetPage.isClosed();
  if (popupAllowed && popupOrigin && popupIndex >= 0) {
    result.navigationReceipt = {
      kind: "popup_opened",
      target: { tabId: tab.tabId, popupIndex, origin: popupOrigin },
      ...(sameTabChanged ? { sameTabChanged: true } : {}),
    };
    const existingPopups = result.openPopups ?? [];
    if (!existingPopups.some((popup) => popup.index === popupIndex)) {
      result.openPopups = [
        ...existingPopups,
        { index: popupIndex, url: popupOrigin, origin: popupOrigin, title: "" },
      ];
    }
    return result;
  }
  if (result.status !== "executed") {
    return result;
  }
  const blocked = tab.interceptor.getLastBlockedDocument?.();
  if (blocked && blocked !== previousBlock && blocked.origin) {
    result.navigationReceipt = { kind: "blocked", reasonCode: blocked.reasonCode };
  } else if (sameTabChanged) {
    result.navigationReceipt = { kind: "same_tab", origin: result.origin };
  }
  return result;
}

/** Enforce flat compact receipt ceiling even when the active page URL or openPopups are large. */
export function enforceCompactReceiptCeiling(rawResult: InteractResult): void {
  if (Buffer.byteLength(JSON.stringify(rawResult), "utf8") <= 3072) {
    return;
  }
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
