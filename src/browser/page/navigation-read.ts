import type { Page } from "playwright-core";
import { snapshotRefs } from "../element-refs";
import {
  OTP_INPUT_SELECTOR,
  PUSH_CHALLENGE_SELECTOR,
  PUSH_CHALLENGE_TEXT_SOURCE,
  QR_CHALLENGE_SELECTOR,
  isTrustedAuthFrameOrigin,
} from "../local-login";
import {
  HansonError,
  isHansonError,
  parseCanonicalOrigin,
  type IPolicyEvaluator,
  type NavigateResult,
  type PopupTabSummary,
  type ReadPageOptions,
  type ReadPageResult,
} from "../../contracts";
import type { OwnedClientTab } from "../tab-manager";
import {
  DEFAULT_MAX_SNAPSHOT_CHARS,
  DEFAULT_MAX_TEXT_CHARS,
  EMPTY_SPA_SHELL_LOADING_PATTERN,
  MAX_TITLE_CHARS,
  NAVIGATE_TIMEOUT_MS,
  SNAPSHOT_TIMEOUT_MS,
  SPA_SETTLE_TIMEOUT_MS,
  UNTRUSTED_CONTENT_NOTICE,
  buildBlockedRedirectError,
  clampInt,
  isBlockedDependency,
  retryOnContextDestroyed,
  safeCanonicalOrigin,
  summarizeOpenPopups,
  truncateText,
  resolveTargetPage,
} from "./common";
import {
  applyPageRedactions,
  drainTransientRedactionObserver,
  installTransientRedactionObserver,
  listTrustedAuthChildFrames,
  mergeRedactionScans,
  scanCapturedTextForChallenges,
  scanPageRedactions,
} from "./redaction";
import {
  extractFallbackLandmarks,
  isSoftAuthRedirect,
  observePageAuth,
  resetPageToBlank,
} from "./auth-observation";

const EMPTY_ARIA_WRAPPER_PATTERN =
  /^\s*-\s+(?:heading|alert|alertdialog|status|log|generic|group|region|paragraph)(?:\s+(?:"\s*"|\[[^\]]+\]))*(?:\s*:\s*(?:"\s*")?)?\s*$/i;
const ARIA_DIALOG_LINE_PATTERN = /^\s*-\s+(?:dialog|alertdialog)(?:\s|"|:|$)/i;
const ARIA_STATUS_OR_LOG_LINE_PATTERN = /^\s*-\s+(?:status|log)(?:\s|"|:|$)/i;
const ARIA_ALERT_LINE_PATTERN = /^\s*-\s+alert(?:\s|"|:|$)/i;
const ARIA_DISALLOWED_TOAST_CHILD_PATTERN =
  /^\s*-\s+(?:link|textbox|combobox|checkbox|radio|heading|dialog|alertdialog)(?:\s|"|:|$)/i;
const ARIA_CONTENT_LINE_PATTERN =
  /^\s*-\s+(?:link|heading|textbox|combobox|checkbox|row|listitem|article|button|paragraph|text)(?:\s|"|:|$)/i;
const ARIA_BANNER_DEDUP_PATTERN = /^\s*-\s+(?:alert|status|button)(?:\s|"|:|$)/i;
const ARIA_BUTTON_LINE_PATTERN = /^\s*-\s+button(?:\s|"|:|$)/i;
const ARIA_BUTTON_QUOTED_PATTERN =
  /^\s*-\s+button\s+"([^"]*)"(?:\s+\[[^\]]+\])*\s*:?\s*$/i;
const ARIA_BUTTON_INLINE_PATTERN =
  /^\s*-\s+button(?:\s+\[[^\]]+\])*\s*:\s*(.+?)\s*$/i;
const TRANSIENT_ACTION_BUTTON_PATTERN = /^(?:undo(?:\s+\w{1,24})?|dismiss|close)$/i;
const PRESERVED_LIVE_REGION_TEXT_PATTERN =
  /\b(error|failed|fail|declined|denied|invalid|expired|warning|caution|offline|lost|timeout|timed out|retry|upload|uploaded|uploading|download|downloaded|downloading|progress|required|blocked|unauthorized|forbidden|unavailable|cannot|can't|couldn't|unable|not saved|problem|issue|verify|verification)\b/i;

const MAX_TRANSIENT_STATUS_LINES = 5;
const MAX_TRANSIENT_STATUS_TEXT_CHARS = 80;
const MAX_TRANSIENT_ALERT_LINES = 4;
const MAX_TRANSIENT_ALERT_TEXT_CHARS = 100;

function lineIndent(line: string): number {
  const match = /^\s*/.exec(line);
  return match ? match[0].length : 0;
}

/**
 * Walk bottom-up so nested empty structural/live-region wrappers collapse in a single pass.
 */
function pruneEmptyAriaWrappers(lines: string[]): string[] {
  const keptReverse: string[] = [];
  let lastKeptNonBlankIndent = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i]!;
    if (line.trim().length === 0) {
      keptReverse.push(line);
      continue;
    }
    const indent = lineIndent(line);
    if (EMPTY_ARIA_WRAPPER_PATTERN.test(line)) {
      const hasKeptChildren = lastKeptNonBlankIndent > indent;
      if (!hasKeptChildren) {
        continue;
      }
    }
    keptReverse.push(line);
    lastKeptNonBlankIndent = indent;
  }
  return keptReverse.reverse();
}

/**
 * Detect whether a snapshot contains real primary content (at least two non-live-region content
 * lines outside `status`/`log`/`alert` subtrees) so sparse error/auth pages never lose their
 * only visible message.
 */
function hasPrimaryPageContent(lines: string[]): boolean {
  const liveIndentStack: number[] = [];
  let nonLiveContentCount = 0;

  for (const line of lines) {
    if (line.trim().length === 0) continue;
    const indent = lineIndent(line);

    while (liveIndentStack.length > 0 && liveIndentStack[liveIndentStack.length - 1]! >= indent) {
      liveIndentStack.pop();
    }

    if (ARIA_STATUS_OR_LOG_LINE_PATTERN.test(line) || ARIA_ALERT_LINE_PATTERN.test(line)) {
      liveIndentStack.push(indent);
      continue;
    }
    if (liveIndentStack.length > 0) continue;

    if (ARIA_CONTENT_LINE_PATTERN.test(line)) {
      nonLiveContentCount += 1;
      if (nonLiveContentCount >= 2) return true;
    }
  }

  return false;
}

function extractButtonLabel(line: string): string | null {
  const quoted = ARIA_BUTTON_QUOTED_PATTERN.exec(line);
  if (quoted) return quoted[1]!.trim();
  const inline = ARIA_BUTTON_INLINE_PATTERN.exec(line);
  if (inline) return inline[1]!.trim();
  return null;
}

function extractAriaLineText(line: string): string {
  const match =
    /^\s*-\s+[a-z][a-z0-9_-]*(?:\s+\[[^\]]+\])*(?:\s+"((?:\\.|[^"\\])*)")?(?:\s+\[[^\]]+\])*(?:\s*:\s*(.*))?$/i.exec(
      line,
    );
  if (!match) return "";
  const quoted = (match[1] ?? "").trim();
  const inline = (match[2] ?? "").trim();
  if (quoted && inline) return `${quoted} ${inline}`;
  return quoted || inline;
}

function isTransientToastSubtree(
  lines: string[],
  start: number,
  end: number,
  isAlert: boolean,
): boolean {
  const maxLines = isAlert ? MAX_TRANSIENT_ALERT_LINES : MAX_TRANSIENT_STATUS_LINES;
  let nonBlankCount = 0;
  let buttonCount = 0;
  let nonButtonTextChars = 0;

  for (let i = start; i <= end; i += 1) {
    const line = lines[i]!;
    if (line.trim().length === 0) continue;
    nonBlankCount += 1;
    if (nonBlankCount > maxLines) return false;
    if (ARIA_DISALLOWED_TOAST_CHILD_PATTERN.test(line)) return false;

    const lineText = extractAriaLineText(line);
    if (PRESERVED_LIVE_REGION_TEXT_PATTERN.test(lineText)) return false;

    if (ARIA_BUTTON_LINE_PATTERN.test(line)) {
      const btnLabel = extractButtonLabel(line);
      if (btnLabel === null || !TRANSIENT_ACTION_BUTTON_PATTERN.test(btnLabel)) {
        return false;
      }
      buttonCount += 1;
      continue;
    }

    nonButtonTextChars += lineText.length;
    if (isAlert && nonButtonTextChars > MAX_TRANSIENT_ALERT_TEXT_CHARS) {
      return false;
    }
  }

  if (nonBlankCount === 0) return false;
  if (isAlert) {
    return buttonCount > 0 && nonButtonTextChars <= MAX_TRANSIENT_ALERT_TEXT_CHARS;
  }
  return buttonCount > 0 || nonButtonTextChars <= MAX_TRANSIENT_STATUS_TEXT_CHARS;
}

function pruneTransientToastSubtrees(lines: string[]): string[] {
  if (!hasPrimaryPageContent(lines)) return lines;

  const result: string[] = [];
  const dialogIndentStack: number[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (line.trim().length === 0) {
      result.push(line);
      continue;
    }

    const indent = lineIndent(line);
    while (
      dialogIndentStack.length > 0 &&
      dialogIndentStack[dialogIndentStack.length - 1]! >= indent
    ) {
      dialogIndentStack.pop();
    }

    if (ARIA_DIALOG_LINE_PATTERN.test(line)) {
      dialogIndentStack.push(indent);
      result.push(line);
      continue;
    }

    const isStatusOrLog = ARIA_STATUS_OR_LOG_LINE_PATTERN.test(line);
    const isAlert = !isStatusOrLog && ARIA_ALERT_LINE_PATTERN.test(line);
    if (dialogIndentStack.length === 0 && (isStatusOrLog || isAlert)) {
      let end = i;
      for (let j = i + 1; j < lines.length; j += 1) {
        const nextLine = lines[j]!;
        if (nextLine.trim().length === 0) continue;
        if (lineIndent(nextLine) > indent) {
          end = j;
        } else {
          break;
        }
      }
      if (isTransientToastSubtree(lines, i, end, isAlert)) {
        i = end;
        continue;
      }
    }

    result.push(line);
  }

  return result;
}

/**
 * Pure ARIA snapshot noise reducer shared across all web apps.
 * - Collapses empty structural and live-region wrapper lines bottom-up when they carry no label
 *   and no surviving child content.
 * - When real primary page content exists, prunes compact transient `status`/`log` toasts and
 *   undo/dismiss `alert` toasts strictly outside `dialog`/`alertdialog` subtrees, then re-collapses
 *   any wrapper left empty.
 * - Deduplicates consecutive identical leaf `alert`, `status`, and `button` lines outside
 *   `dialog`/`alertdialog` subtrees so repeated passive banners never crowd out primary content
 *   while preserving dialogs, real headings, auth walls, and interactive alerts.
 */
export function cleanAccessibilitySnapshotNoise(snapshot: string): string {
  if (!snapshot) return "";
  const lines = snapshot.split(/\r?\n/);

  // Pass 1 (bottom-up): drop empty structural/live-region wrappers before content detection.
  const withoutInitialEmpty = pruneEmptyAriaWrappers(lines);

  // Pass 2 (forward): prune compact transient confirmation/undo toast subtrees when primary content exists.
  const withoutToasts = pruneTransientToastSubtrees(withoutInitialEmpty);

  // Pass 3 (bottom-up): collapse any wrapper left empty after toast pruning.
  const compacted = pruneEmptyAriaWrappers(withoutToasts);

  // Precompute next non-blank line indent for each line in O(n).
  const nextNonBlankIndent = new Array<number>(compacted.length).fill(-1);
  let runningNextIndent = -1;
  for (let i = compacted.length - 1; i >= 0; i -= 1) {
    nextNonBlankIndent[i] = runningNextIndent;
    const line = compacted[i]!;
    if (line.trim().length > 0) {
      runningNextIndent = lineIndent(line);
    }
  }

  // Pass 4 (forward): deduplicate consecutive identical leaf alert/status/button lines outside dialogs.
  const result: string[] = [];
  const dialogIndentStack: number[] = [];
  let lastKeptBannerKey: string | null = null;

  for (let i = 0; i < compacted.length; i += 1) {
    const line = compacted[i]!;
    if (line.trim().length === 0) {
      lastKeptBannerKey = null;
      result.push(line);
      continue;
    }

    const indent = lineIndent(line);
    while (
      dialogIndentStack.length > 0 &&
      dialogIndentStack[dialogIndentStack.length - 1]! >= indent
    ) {
      dialogIndentStack.pop();
    }

    const hasChildren = nextNonBlankIndent[i]! > indent;
    const inDialog = dialogIndentStack.length > 0;

    if (ARIA_DIALOG_LINE_PATTERN.test(line)) {
      if (hasChildren) dialogIndentStack.push(indent);
      lastKeptBannerKey = null;
      result.push(line);
      continue;
    }

    if (!inDialog && !hasChildren && ARIA_BANNER_DEDUP_PATTERN.test(line)) {
      const key = `${indent}\0${line.trim().replace(/\s+/g, " ")}`;
      if (key === lastKeptBannerKey) {
        continue;
      }
      lastKeptBannerKey = key;
      result.push(line);
      continue;
    }

    lastKeptBannerKey = null;
    result.push(line);
  }

  return result.join("\n").trim();
}

export async function navigatePage(params: {
  tab: OwnedClientTab;
  policy: IPolicyEvaluator;
  url: string;
}): Promise<NavigateResult> {
  const { tab, policy, url } = params;
  const { page, interceptor, clientId, profileId } = tab;

  // Validate URL syntax and scheme before checking policy or touching the browser.
  const requestedOrigin = parseCanonicalOrigin(url);
  const preflight = policy.evaluateNavigation(clientId, profileId, url);
  if (!preflight.allowed) {
    throw new HansonError("ORIGIN_NOT_ALLOWED", "Navigation blocked by origin policy", {
      origin: preflight.origin ?? requestedOrigin,
      reasonCode: preflight.reasonCode,
    });
  }

  await interceptor.ensureAttached();
  interceptor.clearLastBlocked();
  tab.softAuthRedirectUrl = undefined;

  let initialRedirectObserved = false;
  const expectedLanding = () => {
    const landing = page.url();
    return isSoftAuthRedirect(url, landing, initialRedirectObserved) ? landing : undefined;
  };
  let httpStatus: number | null = null;
  let latestMainFrameStatus: number | null = null;
  let lastRedirectLocation: string | null = null;
  const onMainFrameResponse = (res: {
    frame(): unknown;
    request(): { isNavigationRequest(): boolean };
    status(): number;
    url?(): string;
    headers?(): Record<string, string>;
  }): void => {
    try {
      if (res.frame() === page.mainFrame() && res.request().isNavigationRequest()) {
        const status = res.status();
        latestMainFrameStatus = status;
        if (status >= 300 && status < 400 && typeof res.headers === "function") {
          const location = res.headers().location;
          if (location) {
            try {
              const baseUrl = typeof res.url === "function" ? res.url() : url;
              lastRedirectLocation = new URL(location, baseUrl).toString();
              const responseUrl = new URL(baseUrl);
              const requestedUrl = new URL(url);
              responseUrl.hash = "";
              requestedUrl.hash = "";
              if (responseUrl.href === requestedUrl.href &&
                  new URL(lastRedirectLocation).origin === requestedUrl.origin) {
                initialRedirectObserved = true;
              }
            } catch {
              // Ignore unparseable Location headers.
            }
          }
        }
      }
    } catch {
      // Ignore responses from frames detached mid-navigation.
    }
  };
  page.on("response", onMainFrameResponse);

  try {
    try {
      const response = await page.goto(url, {
        waitUntil: "domcontentloaded",
        timeout: NAVIGATE_TIMEOUT_MS,
      });
      httpStatus = response ? response.status() : (latestMainFrameStatus ?? tab.lastHttpStatus);
      tab.lastHttpStatus = httpStatus;
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      let blocked = interceptor.getLastBlockedDocument();

      // Synchronous JS redirects can interrupt page.goto milliseconds before CDP reports the blocked hop.
      if (
        !blocked &&
        (message.includes("interrupted by another navigation") ||
          message.includes("ERR_ABORTED") ||
          message.includes("ERR_FAILED"))
      ) {
        await new Promise((resolve) => setTimeout(resolve, 80));
        blocked = interceptor.getLastBlockedDocument();
      }

      // Also inspect an interrupted navigation's target URL directly against live policy.
      const interruptedMatch = /interrupted by another navigation to "([^"]+)"/.exec(message);
      const interruptedUrl = interruptedMatch?.[1];
      const interruptedDecision = interruptedUrl
        ? policy.evaluateNavigation(clientId, profileId, interruptedUrl)
        : null;

      if (
        blocked ||
        message.includes("ERR_BLOCKED_BY_CLIENT") ||
        (interruptedDecision !== null && !interruptedDecision.allowed)
      ) {
        // Drain the aborted navigation back to about:blank so prior page scripts fully tear down.
        await resetPageToBlank(page);
        tab.lastHttpStatus = null;
        interceptor.clearLastBlocked();
        throw buildBlockedRedirectError({
          message: "Navigation or redirect blocked by origin policy",
          blockedOrigin: blocked?.origin ?? interruptedDecision?.origin ?? null,
          fallbackReasonCode:
            blocked?.reasonCode ?? interruptedDecision?.reasonCode ?? "REDIRECT_BLOCKED",
          redirectUrl: interruptedUrl ?? lastRedirectLocation,
        });
      }
      if (isHansonError(err)) {
        throw err;
      }
      throw new HansonError("INTERNAL_ERROR", "Browser navigation failed", {
        origin: requestedOrigin,
      });
    }

    // Catch immediate client-side redirects blocked right as domcontentloaded settled.
    const blockedDocument = interceptor.getLastBlockedDocument();
    if (blockedDocument) {
      await resetPageToBlank(page);
      tab.lastHttpStatus = null;
      interceptor.clearLastBlocked();
      throw buildBlockedRedirectError({
        message: "Client-side redirect blocked by origin policy",
        blockedOrigin: blockedDocument.origin,
        fallbackReasonCode: blockedDocument.reasonCode,
        redirectUrl: lastRedirectLocation,
      });
    }

    // Double-check the settled page URL in case a client-side redirect started immediately.
    const finalUrl = page.url();
    const finalOrigin = safeCanonicalOrigin(finalUrl);
    const postCheck = policy.evaluateNavigation(clientId, profileId, finalUrl);
    if (!finalOrigin || !postCheck.allowed) {
      await resetPageToBlank(page);
      tab.lastHttpStatus = null;
      interceptor.clearLastBlocked();
      throw buildBlockedRedirectError({
        message: "Final navigation origin is not allowed by policy",
        blockedOrigin: postCheck.origin ?? finalOrigin,
        fallbackReasonCode: postCheck.reasonCode,
        redirectUrl: finalUrl,
      });
    }

    let settledUrl = finalUrl;
    let settledOrigin = finalOrigin;
    let auth = await observePageAuth(page, httpStatus, interceptor.getRecentBlocked(), expectedLanding());

    // Check unconditionally for a client-side redirect blocked during detectPageAuthStatus
    // (a blocked navigation leaves page.url() unchanged at settledUrl).
    const midBlockedDoc = interceptor.getLastBlockedDocument();
    if (midBlockedDoc) {
      await resetPageToBlank(page);
      tab.lastHttpStatus = null;
      interceptor.clearLastBlocked();
      throw buildBlockedRedirectError({
        message: "Client-side redirect blocked by origin policy",
        blockedOrigin: midBlockedDoc.origin,
        fallbackReasonCode: midBlockedDoc.reasonCode,
        redirectUrl: lastRedirectLocation,
      });
    }

    // Re-sync URL/policy if an SPA ran history.replaceState or redirected while detectPageAuthStatus ran.
    const postAuthUrl = page.url();
    if (postAuthUrl !== settledUrl) {
      const postAuthOrigin = safeCanonicalOrigin(postAuthUrl);
      const postAuthCheck = policy.evaluateNavigation(clientId, profileId, postAuthUrl);
      if (!postAuthOrigin || !postAuthCheck.allowed) {
        await resetPageToBlank(page);
        tab.lastHttpStatus = null;
        interceptor.clearLastBlocked();
        throw buildBlockedRedirectError({
          message: "Final navigation origin is not allowed by policy",
          blockedOrigin: postAuthCheck.origin ?? postAuthOrigin,
          fallbackReasonCode: postAuthCheck.reasonCode,
          redirectUrl: postAuthUrl,
        });
      }

      if (latestMainFrameStatus !== null) {
        httpStatus = latestMainFrameStatus;
        tab.lastHttpStatus = httpStatus;
      }
      settledUrl = postAuthUrl;
      settledOrigin = postAuthOrigin;
    }

    // For HTTP 200 shells that have not yet shown a login wall, allow brief SPA hydration
    // so client-side route transitions or mounted password forms are caught on navigate().
    if (httpStatus === 200 && auth.status !== "needs_reauth") {
      // If evaluation throws (e.g., execution context destroyed by an active client-side redirect),
      // treat the page as hydrating so we still settle and inspect blocked redirect records.
      const mayHydrate = await page
        .evaluate(
          () =>
            document.scripts.length > 0 ||
            document.querySelector('meta[http-equiv="refresh" i]') !== null
        )
        .catch(() => true);

      if (mayHydrate) {
        await page
          .waitForLoadState("networkidle", { timeout: SPA_SETTLE_TIMEOUT_MS })
          .catch(() => {});

        const lateBlockedDoc = interceptor.getLastBlockedDocument();
        if (lateBlockedDoc) {
          await resetPageToBlank(page);
          tab.lastHttpStatus = null;
          interceptor.clearLastBlocked();
          throw buildBlockedRedirectError({
            message: "Client-side redirect blocked by origin policy",
            blockedOrigin: lateBlockedDoc.origin,
            fallbackReasonCode: lateBlockedDoc.reasonCode,
            redirectUrl: lastRedirectLocation,
          });
        }

        const postSettleUrl = page.url();
        const postSettleOrigin = safeCanonicalOrigin(postSettleUrl);
        const postSettleCheck = policy.evaluateNavigation(clientId, profileId, postSettleUrl);
        if (!postSettleOrigin || !postSettleCheck.allowed) {
          await resetPageToBlank(page);
          tab.lastHttpStatus = null;
          interceptor.clearLastBlocked();
          throw buildBlockedRedirectError({
            message: "Final navigation origin is not allowed by policy",
            blockedOrigin: postSettleCheck.origin ?? postSettleOrigin,
            fallbackReasonCode: postSettleCheck.reasonCode,
            redirectUrl: postSettleUrl,
          });
        }

        if (latestMainFrameStatus !== null) {
          httpStatus = latestMainFrameStatus;
          tab.lastHttpStatus = httpStatus;
        }
        settledUrl = postSettleUrl;
        settledOrigin = postSettleOrigin;
        auth = await observePageAuth(page, httpStatus, interceptor.getRecentBlocked(), expectedLanding());
      }
    }

    const rawTitle = await retryOnContextDestroyed(page, () => page.title()).catch(() => "");
    const finalBlockedDoc = interceptor.getLastBlockedDocument();
    if (finalBlockedDoc) {
      await resetPageToBlank(page);
      tab.lastHttpStatus = null;
      interceptor.clearLastBlocked();
      throw buildBlockedRedirectError({
        message: "Client-side redirect blocked by origin policy",
        blockedOrigin: finalBlockedDoc.origin,
        fallbackReasonCode: finalBlockedDoc.reasonCode,
        redirectUrl: lastRedirectLocation,
      });
    }
    const navRedactionScan = await scanPageRedactions(page).catch(() => null);
    // Fail closed on redaction scan failure so unscanned challenge titles never leak to MCP clients.
    const cleanNavTitle = navRedactionScan
      ? applyPageRedactions(rawTitle.trim(), navRedactionScan)
      : "";
    const { value: title } = truncateText(cleanNavTitle, MAX_TITLE_CHARS);

    if (auth.advisory?.signal_reason === "soft_auth_redirect" && page.url() === settledUrl) {
      tab.softAuthRedirectUrl = settledUrl;
    }
    const navChallengeDetected =
      auth.status === "needs_reauth" && auth.advisory?.signal_reason === "auth_challenge_detected";
    return {
      url: settledUrl,
      origin: settledOrigin,
      title,
      httpStatus,
      authStatus: auth.status,
      ...auth.advisory,
      ...(navChallengeDetected ? { challengeDetected: true } : {}),
      ...(auth.advisory ? { untrustedContentNotice: UNTRUSTED_CONTENT_NOTICE } : {}),
    };
  } finally {
    page.off("response", onMainFrameResponse);
  }
}

/**
 * Read bounded visible text and accessibility snapshot from the client's active tab
 * after re-verifying that the current origin is still permitted by live policy.
 */
export async function readPage(params: {
  tab: OwnedClientTab;
  policy: IPolicyEvaluator;
  options?: ReadPageOptions;
  onTargetPage?: (page: Page) => void;
}): Promise<ReadPageResult> {
  const { tab, policy, options } = params;
  const { clientId, profileId, interceptor } = tab;
  const targetPage = resolveTargetPage(tab, options?.popupIndex);
  params.onTargetPage?.(targetPage);

  const currentUrl = targetPage.url();
  const origin = safeCanonicalOrigin(currentUrl);
  const decision = policy.evaluateNavigation(clientId, profileId, currentUrl);
  if (!origin || !decision.allowed) {
    throw new HansonError("ORIGIN_NOT_ALLOWED", "Current page origin is not allowed by policy", {
      origin: decision.origin ?? origin,
      reasonCode: decision.reasonCode,
    });
  }

  const maxTextChars = clampInt(options?.maxTextChars, 256, 65_536, DEFAULT_MAX_TEXT_CHARS);
  const maxSnapshotChars = clampInt(
    options?.maxSnapshotChars,
    256,
    65_536,
    DEFAULT_MAX_SNAPSHOT_CHARS
  );
  const includeSnapshot = options?.includeSnapshot ?? true;

  // Wait for auth/SPA settlement FIRST so delayed-render push numbers or QR challenges are in DOM
  // before we scan redactions, extract text, capture aria snapshots, or read titles/refs.
  const { status: authStatus, advisory } = await observePageAuth(
    targetPage,
    options?.popupIndex === undefined ? tab.lastHttpStatus : null,
    interceptor.getRecentBlocked(),
    options?.popupIndex === undefined ? tab.softAuthRedirectUrl : undefined,
  );

  const isFrameAllowed = (url: string) => policy.evaluateNavigation(clientId, profileId, url).allowed;
  const isFrameAllowedForRead = (url: string) => {
    if (isFrameAllowed(url)) return true;
    const frameOrigin = safeCanonicalOrigin(url);
    return Boolean(origin && frameOrigin && isTrustedAuthFrameOrigin(origin, frameOrigin));
  };
  let redactionScan = await scanPageRedactions(targetPage, isFrameAllowedForRead);

  // Atomically scan challenges AND redact secret/challenge content inside the exact same
  // page.evaluate() call as text extraction so execution-context retries or delayed renders
  // never pair new DOM text with a stale pre-navigation redaction scan.
  const extractTextWithScan = () =>
    retryOnContextDestroyed(targetPage, () =>
      targetPage.evaluate(
        ({
          limit,
          qrSel,
          pushSel,
          pushTextSource,
          priorQrPayloads,
          priorHasPush,
          priorPushNumbers,
        }: {
          limit: number;
          qrSel: string;
          pushSel: string;
          pushTextSource: string;
          priorQrPayloads: string[];
          priorHasPush: boolean;
          priorPushNumbers: string[];
        }) => {
          const isVisibleEl = (el: Element | null): el is HTMLElement => {
            if (!(el instanceof HTMLElement)) return false;
            if (!el.getClientRects().length) return false;
            const style = getComputedStyle(el);
            return style.visibility !== "hidden" && style.display !== "none";
          };
          const secrets = Array.from(document.querySelectorAll('[data-hansonhub-secret-field="1"]'))
            .map((el) =>
              el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : ""
            )
            .filter((v) => v.length >= 3);

          const qrPayloads: string[] = [];
          for (const el of Array.from(document.querySelectorAll(qrSel))) {
            if (!isVisibleEl(el)) continue;
            el.setAttribute("data-hansonhub-challenge-redact", "1");
            const raw =
              el.getAttribute("data-qr-url") ||
              el.getAttribute("data-qr-payload") ||
              el.closest("a")?.getAttribute("href") ||
              "";
            if (raw && raw.length >= 4) qrPayloads.push(raw);
          }

          let text = (document.body?.innerText ?? "").trim();
          const bodySnippet = text.slice(0, 4000);
          const pushEls = Array.from(document.querySelectorAll(pushSel)).filter(isVisibleEl);
          const hasPush =
            pushEls.length > 0 ||
            /\/challenge\/dp\b/i.test(document.location.pathname) ||
            new RegExp(pushTextSource, "i").test(bodySnippet);
          const pushNumbers: string[] = [];
          if (hasPush) {
            for (const pushEl of pushEls) {
              pushEl.setAttribute("data-hansonhub-challenge-redact", "1");
              const attrNum =
                pushEl.getAttribute("data-push-number") ?? pushEl.getAttribute("data-challenge-number");
              if (attrNum && /^\d{1,4}$/.test(attrNum.trim())) pushNumbers.push(attrNum.trim());
              const pushElText = (pushEl.textContent ?? "").trim();
              const pushElBracketed = /^[[\](){}<>"']?(\d{1,3})[[\](){}<>"']?$/.exec(pushElText);
              if (pushElBracketed?.[1]) pushNumbers.push(pushElBracketed[1]);
            }
            for (const el of Array.from(document.querySelectorAll("samp,[data-challengetype] span,strong"))) {
              if (!isVisibleEl(el)) continue;
              const t = (el.textContent ?? "").trim();
              const bracketed = /^[[\](){}<>"']?(\d{1,3})[[\](){}<>"']?$/.exec(t);
              if (bracketed?.[1]) {
                el.setAttribute("data-hansonhub-challenge-redact", "1");
                pushNumbers.push(bracketed[1]);
              }
            }
            const matchNum =
              /(?:tap|enter|match|number)\s+(?:the\s+number\s+)?[[\](){}<>"']?(\d{1,3})\b/i.exec(bodySnippet) ??
              /\n[[\](){}<>"']?(\d{1,3})[[\](){}<>"']?\n\s*check\s+your\s+(?:device|phone)/i.exec(bodySnippet);
            if (matchNum?.[1]) pushNumbers.push(matchNum[1]);
          }

          const allQrPayloads = [...new Set([...priorQrPayloads, ...qrPayloads])];
          const allPushNumbers = [...new Set([...priorPushNumbers, ...pushNumbers])];
          const effectiveHasPush = priorHasPush || hasPush;

          for (const secret of secrets) {
            if (secret && text.includes(secret)) {
              text = text.split(secret).join("[REDACTED]");
            }
          }
          for (const payload of allQrPayloads) {
            if (payload && text.includes(payload)) {
              text = text.split(payload).join("[REDACTED_CHALLENGE]");
            }
          }
          text = text.replace(/\botpauth:\/\/[^\s"'<>]+/gi, "[REDACTED_CHALLENGE]");
          if (effectiveHasPush && allPushNumbers.length > 0) {
            for (const num of allPushNumbers) {
              const escaped = num.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
              text = text.replace(new RegExp(`(^|[^0-9A-Za-z_])${escaped}(?=$|[^0-9A-Za-z_])`, "gm"), "$1[REDACTED_CHALLENGE]");
            }
          }
          return {
            text: text.slice(0, limit + 1),
            scan: {
              secrets,
              qrPayloads: [...new Set(qrPayloads)],
              pushNumbers: [...new Set(pushNumbers)],
              hasPush,
            },
          };
        },
        {
          limit: maxTextChars,
          qrSel: QR_CHALLENGE_SELECTOR,
          pushSel: PUSH_CHALLENGE_SELECTOR,
          pushTextSource: PUSH_CHALLENGE_TEXT_SOURCE,
          priorQrPayloads: redactionScan.qrPayloads,
          priorHasPush: redactionScan.hasPush,
          priorPushNumbers: redactionScan.pushNumbers,
        },
      )
    );

  let extracted = await extractTextWithScan();
  redactionScan = mergeRedactionScans(redactionScan, extracted.scan);
  let rawText = applyPageRedactions(extracted.text, redactionScan);
  if (!rawText || EMPTY_SPA_SHELL_LOADING_PATTERN.test(rawText)) {
    await new Promise(resolve => setTimeout(resolve, 250));
    extracted = await extractTextWithScan();
    redactionScan = mergeRedactionScans(redactionScan, extracted.scan);
    rawText = applyPageRedactions(extracted.text, redactionScan);
  }

  // Surface bounded visible text from explicitly allowlisted first-party auth iframes (e.g.
  // idmsa.apple.com) without ever exposing password input values or untrusted third-party frames.
  const trustedAuthFrames = listTrustedAuthChildFrames(targetPage, origin);
  if (trustedAuthFrames.length > 0) {
    const authFrameTexts: string[] = [];
    for (const { frame } of trustedAuthFrames) {
      const frameResult = await frame
        .evaluate(
          ({
            limit,
            qrSel,
            pushSel,
            pushTextSource,
          }: {
            limit: number;
            qrSel: string;
            pushSel: string;
            pushTextSource: string;
          }) => {
            const isVisibleEl = (el: Element | null): el is HTMLElement => {
              if (!(el instanceof HTMLElement)) return false;
              if (!el.getClientRects().length) return false;
              const style = getComputedStyle(el);
              return style.visibility !== "hidden" && style.display !== "none";
            };
            const secrets = Array.from(document.querySelectorAll('[data-hansonhub-secret-field="1"]'))
              .map((el) =>
                el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.value : ""
              )
              .filter((v) => v.length >= 3);
            const qrPayloads: string[] = [];
            for (const el of Array.from(document.querySelectorAll(qrSel))) {
              if (!isVisibleEl(el)) continue;
              const raw =
                el.getAttribute("data-qr-url") ||
                el.getAttribute("data-qr-payload") ||
                el.closest("a")?.getAttribute("href") ||
                "";
              if (raw && raw.length >= 4) qrPayloads.push(raw);
            }
            const text = (document.body?.innerText ?? "").trim().slice(0, limit);
            const pushEls = Array.from(document.querySelectorAll(pushSel)).filter(isVisibleEl);
            const hasPush =
              pushEls.length > 0 ||
              new RegExp(pushTextSource, "i").test(text.slice(0, 4000));
            return {
              text,
              scan: {
                secrets,
                qrPayloads: [...new Set(qrPayloads)],
                pushNumbers: [] as string[],
                hasPush,
              },
            };
          },
          {
            limit: Math.min(maxTextChars, 4096),
            qrSel: QR_CHALLENGE_SELECTOR,
            pushSel: PUSH_CHALLENGE_SELECTOR,
            pushTextSource: PUSH_CHALLENGE_TEXT_SOURCE,
          },
        )
        .catch(() => null);
      if (frameResult) {
        redactionScan = mergeRedactionScans(redactionScan, frameResult.scan);
        if (frameResult.text) {
          authFrameTexts.push(frameResult.text);
        }
      }
    }
    if (authFrameTexts.length > 0) {
      const combined = rawText ? `${rawText}\n\n${authFrameTexts.join("\n\n")}` : authFrameTexts.join("\n\n");
      rawText = applyPageRedactions(combined, redactionScan);
    }
  }

  let rawTitle = "";
  let rawSnapshot: string | null = null;
  let openPopups: PopupTabSummary[] = [];
  let rawRefs: Array<{ ref: string; role: string; name: string }> = [];

  await installTransientRedactionObserver(targetPage, isFrameAllowedForRead);
  try {
    rawTitle = (await retryOnContextDestroyed(targetPage, () => targetPage.title()).catch(
      () => ""
    )).trim();

    if (includeSnapshot) {
      try {
        rawSnapshot = (await targetPage
          .locator("body")
          .ariaSnapshot({ timeout: SNAPSHOT_TIMEOUT_MS })).trim();
      } catch {
        rawSnapshot = (await extractFallbackLandmarks(targetPage)).trim();
      }
    }

    // Re-scan main + same-origin/trusted-auth frames after ARIA capture so challenges rendered mid-capture
    // are captured before building refs.
    const postSnapshotScan = await scanPageRedactions(targetPage, isFrameAllowedForRead);
    redactionScan = mergeRedactionScans(redactionScan, postSnapshotScan);

    openPopups = await summarizeOpenPopups(tab);
    if (safeCanonicalOrigin(targetPage.url()) !== origin ||
        !policy.evaluateNavigation(clientId, profileId, targetPage.url()).allowed) {
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Page origin changed during read");
    }

    // Defer both redaction and 100-char ref-name truncation until after post-refs scan & observer drain
    // so early push-number replacement never mutates a late-rendered QR URL (e.g., ending in ?n=47)
    // before full exact-match QR redaction runs.
    rawRefs = await snapshotRefs(targetPage, isFrameAllowedForRead, undefined, { maxNameChars: 100_000 });

    const postRefsScan = await scanPageRedactions(targetPage, isFrameAllowedForRead);
    redactionScan = mergeRedactionScans(redactionScan, postRefsScan);
  } finally {
    const transientScan = await drainTransientRedactionObserver(targetPage, isFrameAllowedForRead);
    redactionScan = mergeRedactionScans(redactionScan, transientScan);
  }

  // Defense-in-depth: also extract any push challenge tokens present directly in captured snapshot/title.
  if (rawSnapshot) {
    redactionScan = mergeRedactionScans(redactionScan, scanCapturedTextForChallenges(rawSnapshot));
  }
  if (rawTitle) {
    redactionScan = mergeRedactionScans(redactionScan, scanCapturedTextForChallenges(rawTitle));
  }

  const finalRedact = (text: string): string => applyPageRedactions(text, redactionScan);
  const finalRawText = finalRedact(rawText);
  const textSlice = truncateText(finalRawText, maxTextChars);
  const { value: title } = truncateText(finalRedact(rawTitle), MAX_TITLE_CHARS);
  let accessibilitySnapshot: string | null = null;
  let snapshotTruncated = false;
  if (rawSnapshot !== null) {
    const cleanedSnapshot = cleanAccessibilitySnapshotNoise(finalRedact(rawSnapshot));
    const snapSlice = truncateText(cleanedSnapshot, maxSnapshotChars);
    accessibilitySnapshot = snapSlice.value;
    snapshotTruncated = snapSlice.truncated;
  }
  const safeRefs = rawRefs.map((ref) => ({
    ...ref,
    name: finalRedact(ref.name).slice(0, 100),
  }));

  const shell = !finalRawText || EMPTY_SPA_SHELL_LOADING_PATTERN.test(finalRawText);
  const blockedResourceTypes = shell && options?.popupIndex === undefined
    ? [...new Set(interceptor.getRecentBlocked().filter(isBlockedDependency).map((r) => r.resourceType))]
    : [];

  return {
    url: currentUrl,
    origin,
    title,
    authStatus,
    ...advisory,
    refs: safeRefs,
    challengeDetected:
      (authStatus === "needs_reauth" && advisory?.signal_reason === "auth_challenge_detected") ||
      redactionScan.hasPush ||
      redactionScan.qrPayloads.length > 0 ||
      safeRefs.some((r) => /\b(?:about hcaptcha|hcaptcha|verify you are human)\b/i.test(r.name))
        ? true
        : await targetPage
            .locator(
              advisory?.signal_reason === "visible_login_form"
                ? `iframe[src*="hcaptcha" i],iframe[src*="recaptcha" i],iframe[title*="hcaptcha" i],iframe[title*="recaptcha" i],#captchaimg,.h-captcha,.g-recaptcha,${OTP_INPUT_SELECTOR},${QR_CHALLENGE_SELECTOR},${PUSH_CHALLENGE_SELECTOR}`
                : `iframe[src*="captcha" i],iframe[src*="turnstile" i],iframe[src*="challenges.cloudflare.com" i],iframe[src*="hcaptcha" i],iframe[src*="recaptcha" i],iframe[title*="hcaptcha" i],iframe[title*="recaptcha" i],[data-sitekey],#captchaimg,#challenge-running,#cf-challenge-running,.cf-turnstile,.h-captcha,.g-recaptcha,${OTP_INPUT_SELECTOR},${QR_CHALLENGE_SELECTOR},${PUSH_CHALLENGE_SELECTOR}`,
            )
            .first()
            .isVisible()
            .catch(() => false),
    classification: blockedResourceTypes.length ? "blocked_companion"
      : authStatus === "needs_reauth" ? "sign_in_wall"
      : shell && (!accessibilitySnapshot || !!finalRawText) ? "empty_dom"
      : authStatus === "unknown" && advisory?.signal_reason !== "header_sign_in_link" &&
        advisory?.signal_reason !== "login_controls" ? "unavailable" : "ready",
    ...(blockedResourceTypes.length ? { blockedResourceTypes } : {}),
    text: textSlice.value,
    accessibilitySnapshot,
    truncated: textSlice.truncated || snapshotTruncated,
    untrustedContentNotice: UNTRUSTED_CONTENT_NOTICE,
    ...(openPopups.length > 0 ? { openPopups } : {}),
  };
}

/**
 * Capture a bounded viewport screenshot of the client's current allowed page.
 */
