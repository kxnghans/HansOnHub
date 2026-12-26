import type { CDPSession, Page } from "playwright-core";
import {
  HansonError,
  parseCanonicalOrigin,
  VIEWPORT_MAX_HEIGHT,
  VIEWPORT_MAX_WIDTH,
  VIEWPORT_MIN_HEIGHT,
  VIEWPORT_MIN_WIDTH,
  VIEWPORT_PRESET_SPECS,
  type ApprovalReviewScreenshotResult,
  type IPolicyEvaluator,
  type IStateStore,
  type ResolvedViewportSpec,
  type ScreenshotOptions,
  type ScreenshotResult,
  type ScreenshotMode,
  type SessionStatusResult,
  type SetViewportOptions,
  type SetViewportResult,
} from "../../contracts";
import { assertRequestNotAborted } from "../../core/recovery";
import { deliver, resolveDestination } from "../delivery";
import { resolveEffectiveFilePolicy } from "../file-policy";
import { classifyBrowserInternalPage, describeBrowserInternalPage } from "../internal-page-hints";
import {
  PUSH_CHALLENGE_PATH_SOURCE,
  PUSH_CHALLENGE_SELECTOR,
  PUSH_CHALLENGE_TEXT_SOURCE,
  PUSH_NUMBER_ELEMENT_SELECTOR,
  QR_CHALLENGE_SELECTOR,
} from "../local-login";
import { observeViewport, readScreenshotDimensions, visibleViewportSize } from "../screenshot-geometry";
import { DEFAULT_MAX_STAGING_FILE_BYTES, saveStagedScreenshot } from "../staging";
import { withOverlayHiddenForScreenshot } from "./agent-visual-overlay";
import {
  DEFAULT_SCREENSHOT_MAX_BYTES,
  INTERACT_TIMEOUT_MS,
  clampInt,
  resolveTargetPage,
  safeCanonicalOrigin,
} from "./common";
import { observePageAuth } from "./auth-observation";
import { resolveInteractionTarget } from "./interaction-helpers";
import {
  EVIDENCE_MASK_SELECTOR,
  finishScreenshotEvidenceMasks,
  installScreenshotEvidenceMasks,
  screenshotLocation,
} from "./redaction";
import { checkErrorDocument } from "./navigation-recovery";
import type { OwnedClientTab } from "../tab-manager";

const MAX_INLINE_SCREENSHOT_BYTES = 4 * 1024 * 1024;
const requestedViewports = new WeakMap<Page, {
  requested: NonNullable<SetViewportResult["requestedViewport"]>;
  verifiedCommands: boolean;
}>();

function viewportMatches(
  viewport: NonNullable<SetViewportResult["effectiveViewport"]>,
  requested: NonNullable<SetViewportResult["requestedViewport"]>,
): boolean {
  const visible = visibleViewportSize(viewport);
  return Math.abs(visible.width - requested.width) <= 2 &&
    Math.abs(visible.height - requested.height) <= 2 &&
    Math.abs(viewport.devicePixelRatio - requested.deviceScaleFactor) <= 0.01;
}

export async function takeScreenshot(params: {
  tab: OwnedClientTab;
  policy: IPolicyEvaluator;
  options?: ScreenshotOptions;
  staging?: { homeDir: string; store?: IStateStore; signal?: AbortSignal };
}): Promise<ScreenshotResult> {
  const { tab, policy, options, staging } = params;
  const { clientId, profileId } = tab;
  const page = resolveTargetPage(tab, options?.popupIndex);

  if (page === tab.page) checkErrorDocument(tab, policy);
  const currentUrl = page.url();
  const origin = safeCanonicalOrigin(currentUrl);
  const screenshotDecision = (url: string) => policy.evaluateScreenshot
    ? policy.evaluateScreenshot(clientId, profileId, url)
    : policy.evaluateNavigation(clientId, profileId, url);
  const decision = screenshotDecision(currentUrl);
  if (!origin || !decision.allowed) {
    throw new HansonError(
      decision.reasonCode === "SCREENSHOT_BLOCKED" ? "FORBIDDEN" : "ORIGIN_NOT_ALLOWED",
      decision.reasonCode === "SCREENSHOT_BLOCKED"
        ? "Screenshots are disabled by policy for this site"
        : "Current page origin is not allowed by policy",
      {
        origin: decision.origin ?? origin,
        reasonCode: decision.reasonCode,
      }
    );
  }

  if (options?.destination && !options.saveToStaging) {
    throw new HansonError("VALIDATION_ERROR", "A screenshot destination requires saveToStaging");
  }
  const evidenceMode = options?.saveToStaging === true || options?.evidenceMode === true;
  const filesForOrigin = (sourceOrigin: string) =>
    resolveEffectiveFilePolicy({ store: staging?.store, profileId, clientId, origin: sourceOrigin });
  const filePolicy = options?.saveToStaging ? filesForOrigin(origin) : undefined;
  const stagingDisabled = () => new HansonError(
    "FEATURE_DISABLED",
    "Screenshot staging requires Files for this profile and site. Enable Files in Hub Controls, or request an inline screenshot.",
  );
  if (options?.saveToStaging && (!staging || !filePolicy?.enabled)) throw stagingDisabled();
  const destination = staging && options?.destination
    ? resolveDestination(staging.homeDir, options.destination, profileId, clientId, origin)
    : undefined;

  const format: "png" | "jpeg" = options?.format ?? "jpeg";
  const mimeType: ScreenshotResult["mimeType"] = format === "png" ? "image/png" : "image/jpeg";
  const initialQuality =
    format === "jpeg" ? clampInt(options?.quality, 10, 100, 75) : undefined;
  const requestedMax = clampInt(
    options?.maxBytes,
    4_096,
    filePolicy ? DEFAULT_MAX_STAGING_FILE_BYTES : MAX_INLINE_SCREENSHOT_BYTES,
    filePolicy ? DEFAULT_MAX_STAGING_FILE_BYTES : DEFAULT_SCREENSHOT_MAX_BYTES,
  );
  const maxBytes = Math.min(requestedMax, filePolicy?.maxFileBytes ?? requestedMax);
  const fullPage = options?.fullPage === true;
  const elementTarget = options?.ref?.trim() || options?.selector?.trim() || undefined;
  if (options?.ref?.trim() && options?.selector?.trim()) {
    throw new HansonError(
      "VALIDATION_ERROR",
      'Specify either "ref" or "selector" for element screenshots, not both',
    );
  }
  if (elementTarget && fullPage) {
    throw new HansonError(
      "VALIDATION_ERROR",
      'Cannot combine "fullPage" with element-scoped "ref" or "selector"',
    );
  }
  const captureMode: ScreenshotMode = elementTarget ? "element" : fullPage ? "fullPage" : "viewport";

  // Tag any live QR or push-number challenge elements before capture; fail closed if scanning fails.
  try {
    await page.evaluate(
      ({
        qrSel,
        pushSel,
        pushTextSource,
        pushPathSource,
        pushNumberSel,
      }: {
        qrSel: string;
        pushSel: string;
        pushTextSource: string;
        pushPathSource: string;
        pushNumberSel: string;
      }) => {
        const isVisibleEl = (el: Element | null): el is HTMLElement => {
          if (!(el instanceof HTMLElement)) return false;
          if (!el.getClientRects().length) return false;
          const style = getComputedStyle(el);
          return style.visibility !== "hidden" && style.display !== "none";
        };
        for (const el of Array.from(document.querySelectorAll(qrSel))) {
          if (isVisibleEl(el)) el.setAttribute("data-hansonhub-challenge-redact", "1");
        }
        const bodyText = (document.body?.innerText ?? "").slice(0, 4000);
        const pushEls = Array.from(document.querySelectorAll(pushSel)).filter(isVisibleEl);
        const hasPush =
          pushEls.length > 0 ||
          new RegExp(pushPathSource, "i").test(document.location.pathname) ||
          new RegExp(pushTextSource, "i").test(bodyText);
        if (hasPush) {
          for (const el of pushEls) el.setAttribute("data-hansonhub-challenge-redact", "1");
          const pushPhraseRe = /(?:tap|enter|match|number)\s+(?:the\s+number\s+)?\d{1,3}\b/i;
          for (const el of Array.from(document.querySelectorAll(`${pushNumberSel},b,p,div,span,h1,h2,h3,h4,li,td,label`))) {
            if (!isVisibleEl(el)) continue;
            const text = (el.textContent ?? "").trim();
            if (!text || text.length > 160) continue;
            if (/^\d{1,3}$/.test(text)) {
              el.setAttribute("data-hansonhub-challenge-redact", "1");
            } else if (pushPhraseRe.test(text) && !el.querySelector("p,div,section,article,main,form,ul,ol,table")) {
              el.setAttribute("data-hansonhub-challenge-redact", "1");
            }
          }
        }
      },
      {
        qrSel: QR_CHALLENGE_SELECTOR,
        pushSel: PUSH_CHALLENGE_SELECTOR,
        pushTextSource: PUSH_CHALLENGE_TEXT_SOURCE,
        pushPathSource: PUSH_CHALLENGE_PATH_SOURCE,
        pushNumberSel: PUSH_NUMBER_ELEMENT_SELECTOR,
      },
    );
  } catch {
    throw new HansonError(
      "BROWSER_UNAVAILABLE",
      "Could not verify challenge redaction before screenshot capture",
    );
  }

  let clipBox: { x: number; y: number; width: number; height: number } | undefined;
  let elementUrl: string | undefined;
  if (elementTarget) {
    const resolved = await resolveInteractionTarget(page, elementTarget, "click", INTERACT_TIMEOUT_MS);
    try {
      const targetOrigin = safeCanonicalOrigin(resolved.targetUrl);
      const targetDecision = screenshotDecision(resolved.targetUrl);
      if (!targetOrigin || !targetDecision.allowed) {
        throw new HansonError(
          targetDecision.reasonCode === "SCREENSHOT_BLOCKED" ? "FORBIDDEN" : "ORIGIN_NOT_ALLOWED",
          "Element frame is not allowed for screenshot capture",
          { origin: targetDecision.origin ?? targetOrigin, reasonCode: targetDecision.reasonCode },
        );
      }
      if (filePolicy && !filesForOrigin(targetOrigin).enabled) throw stagingDisabled();
      elementUrl = resolved.targetUrl;
      await resolved.handle.scrollIntoViewIfNeeded().catch(() => {});
      const box = await resolved.handle.boundingBox().catch(() => null);
      if (!box || box.width <= 0 || box.height <= 0) {
        throw new HansonError(
          "ELEMENT_NOT_INTERACTABLE",
          "Target element has no visible bounding box for screenshot capture",
          { origin, reasonCode: "ELEMENT_HIDDEN" },
        );
      }
      clipBox = {
        x: Math.max(0, Math.floor(box.x)),
        y: Math.max(0, Math.floor(box.y)),
        width: Math.ceil(box.x + box.width) - Math.max(0, Math.floor(box.x)),
        height: Math.ceil(box.y + box.height) - Math.max(0, Math.floor(box.y)),
      };
    } finally {
      if (!elementTarget.startsWith("@e")) {
        await resolved.handle.dispose().catch(() => {});
      }
    }
  }

  const pageStillAuthorized = () => page.url() === currentUrl && screenshotDecision(currentUrl).allowed &&
    policy.evaluateNavigation(clientId, profileId, currentUrl).allowed &&
    (!elementUrl || screenshotDecision(elementUrl).allowed);
  const liveStagingAllowed = () => pageStillAuthorized() && filesForOrigin(origin).enabled &&
    (!elementUrl || filesForOrigin(safeCanonicalOrigin(elementUrl) ?? origin).enabled) &&
    !staging?.store?.getPaused() && !staging?.store?.recovery?.state(profileId).paused;
  const verifyPage = () => {
    assertRequestNotAborted("screenshot");
    if (!pageStillAuthorized()) {
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Screenshot target changed or is no longer authorized", { origin });
    }
  };

  const effectiveViewport = await observeViewport(page);
  const requested = requestedViewports.get(page);
  if (requested && (!requested.verifiedCommands || (effectiveViewport && !viewportMatches(effectiveViewport, requested.requested)))) {
    throw new HansonError("BROWSER_UNAVAILABLE", "The requested viewport could not be verified for screenshot capture", {
      reasonCode: "SCREENSHOT_VIEWPORT_MISMATCH",
      requestedWidth: requested.requested.width,
      requestedHeight: requested.requested.height,
      requestedDpr: requested.requested.deviceScaleFactor,
      effectiveWidth: effectiveViewport?.width ?? null,
      effectiveHeight: effectiveViewport?.height ?? null,
      effectiveDpr: effectiveViewport?.devicePixelRatio ?? null,
    });
  }
  const visible = effectiveViewport && visibleViewportSize(effectiveViewport);
  if (clipBox) {
    if (visible) {
      clipBox.width = Math.min(clipBox.width, Math.floor(visible.width) - clipBox.x);
      clipBox.height = Math.min(clipBox.height, Math.floor(visible.height) - clipBox.y);
    }
    if (clipBox.width <= 0 || clipBox.height <= 0) {
      throw new HansonError("ELEMENT_NOT_INTERACTABLE", "Target element is outside the visible screenshot area", {
        reasonCode: "ELEMENT_HIDDEN",
      });
    }
  }
  verifyPage();

  // Always pass Playwright's native locator masks unconditionally on every capture (no check-then-capture race),
  // and cleanly hide the live agent visual overlay so agent screenshots stay crystal-clear.
  const secretFieldMask = page.locator('[data-hansonhub-secret-field="1"]');
  const challengeMask = page.locator(
    `[data-hansonhub-challenge-redact="1"],${QR_CHALLENGE_SELECTOR},${PUSH_CHALLENGE_SELECTOR}`,
  );
  const mask = [secretFieldMask, challengeMask];
  if (evidenceMode) mask.push(page.locator(EVIDENCE_MASK_SELECTOR));
  const maskOpt = { mask, maskColor: "#111111" };
  const captureAtQuality = (q?: number) =>
    page.screenshot({
      type: format,
      quality: q,
      fullPage: clipBox ? false : fullPage,
      ...(clipBox ? { clip: clipBox } : {}),
      ...maskOpt,
    });

  const capture = () => withOverlayHiddenForScreenshot(page, async () => {
    let buf = await captureAtQuality(initialQuality);

    // Step down JPEG quality if the initial capture exceeds the caller's byte budget.
    if (buf.byteLength > maxBytes && format === "jpeg") {
      const retryQualities = [
        Math.max(20, Math.floor((initialQuality ?? 75) * 0.5)),
        15,
      ];
      for (const quality of retryQualities) {
        if (buf.byteLength <= maxBytes) {
          break;
        }
        verifyPage();
        buf = await captureAtQuality(quality);
      }
    }
    return buf;
  });
  let buffer: Buffer;
  let masksVerified = !evidenceMode;
  try {
    if (evidenceMode) await installScreenshotEvidenceMasks(page);
    verifyPage();
    buffer = await capture();
  } catch {
    verifyPage();
    throw new HansonError("BROWSER_UNAVAILABLE", "Could not capture the screenshot with the required masking");
  } finally {
    if (evidenceMode) masksVerified = await finishScreenshotEvidenceMasks(page);
  }
  verifyPage();
  if (!masksVerified) {
    throw new HansonError("BROWSER_UNAVAILABLE", "Could not verify evidence masking during screenshot capture");
  }
  const capturedAt = new Date().toISOString();

  if (buffer.byteLength > maxBytes) {
    throw new HansonError("VALIDATION_ERROR", "Screenshot exceeds maximum allowed byte size", {
      maxBytes,
      byteLength: buffer.byteLength,
    });
  }

  const dimensions = readScreenshotDimensions(buffer, mimeType);
  if (!dimensions) {
    throw new HansonError("BROWSER_UNAVAILABLE", "Screenshot did not contain valid encoded dimensions", {
      reasonCode: "SCREENSHOT_INVALID_IMAGE",
    });
  }
  const cssGeometry = clipBox ?? (fullPage && effectiveViewport
    ? { width: effectiveViewport.scrollableWidth, height: effectiveViewport.scrollableHeight }
    : visible);
  const geometryCheck: ScreenshotResult["geometryCheck"] = cssGeometry && effectiveViewport ? "verified" : "unverified";
  if (cssGeometry && effectiveViewport) {
    const { devicePixelRatio, visualScale } = effectiveViewport;
    const tolerance = Math.ceil(devicePixelRatio * (fullPage ? 1 : visualScale)) + 2;
    if (Math.abs(dimensions.width - cssGeometry.width * devicePixelRatio) > tolerance ||
        Math.abs(dimensions.height - cssGeometry.height * devicePixelRatio) > tolerance) {
      throw new HansonError("BROWSER_UNAVAILABLE", "Encoded screenshot geometry differs from the observed capture area", {
        reasonCode: "SCREENSHOT_GEOMETRY_MISMATCH", captureMode, ...dimensions,
        expectedWidth: Math.round(cssGeometry.width * devicePixelRatio),
        expectedHeight: Math.round(cssGeometry.height * devicePixelRatio),
        effectiveDpr: devicePixelRatio,
      });
    }
  } else if (evidenceMode || requested) {
    throw new HansonError("BROWSER_UNAVAILABLE", "Could not verify the screenshot capture area", {
      reasonCode: "SCREENSHOT_GEOMETRY_UNVERIFIED", captureMode,
    });
  }

  const location = screenshotLocation(currentUrl, origin);
  const metadata = { mimeType, ...dimensions, captureMode, pathCategory: location.pathCategory };
  const result = {
    ...metadata,
    ...location,
    origin,
    byteLength: buffer.byteLength,
    capturedAt,
    effectiveViewport,
    geometryCheck,
    evidenceMode,
  };
  if (!filePolicy || !staging) return { ...result, base64: buffer.toString("base64") };
  if (!liveStagingAllowed()) throw stagingDisabled();
  const evidence = await saveStagedScreenshot({
    homeDir: staging.homeDir,
    clientId,
    profileId,
    origin,
    buffer,
    screenshot: metadata,
    capturedAt,
    maxBytes,
    diskReserveBytes: filePolicy.diskReserveBytes,
    retentionMs: filePolicy.retentionMs,
    signal: staging.signal,
    stillAuthorized: liveStagingAllowed,
  });
  if (destination) {
    evidence.delivery = await deliver(staging.homeDir, {
      filename: evidence.stagingPath.split("/").at(-1)!,
      bytes: evidence.byteLength,
      sha256: evidence.sha256,
      stagingRelativePath: evidence.stagingPath,
    }, destination, staging.signal ?? new AbortController().signal, liveStagingAllowed);
  }
  return { ...result, evidence };
}

/**
 * Evaluate the authentication and runtime health of a profile's browser session
 * for `clientId` without leaking cookies, tokens, or page HTML.
 */
export async function checkSessionStatus(params: {
  profileId: string;
  running: boolean;
  attached: boolean;
  tab: OwnedClientTab | null;
  targetPage?: Page;
  policy: IPolicyEvaluator;
  clientId: string;
  targetOrigin?: string;
  stoppedOperatorMessage?: string;
}): Promise<SessionStatusResult> {
  const { profileId, running, attached, tab, policy, clientId, targetOrigin, stoppedOperatorMessage } = params;

  if (targetOrigin) {
    const canonicalTarget = parseCanonicalOrigin(targetOrigin);
    const targetDecision = policy.evaluateNavigation(clientId, profileId, canonicalTarget);
    if (!targetDecision.allowed) {
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Requested origin is not allowed by policy", {
        origin: targetDecision.origin ?? canonicalTarget,
        reasonCode: targetDecision.reasonCode,
      });
    }
  }

  if (!running) {
    return {
      profileId,
      browserRunning: false,
      attached: false,
      activeUrl: null,
      activeOrigin: null,
      status: "browser_stopped",
      operatorMessage:
        stoppedOperatorMessage ??
        "Browser is stopped for this profile. Launch the profile to sign in.",
    };
  }

  if (!tab || tab.page.isClosed()) {
    return {
      profileId,
      browserRunning: true,
      attached,
      activeUrl: null,
      activeOrigin: null,
      status: "unknown",
      operatorMessage:
        "Browser is running, but this client has not navigated to an allowed origin yet.",
    };
  }

  const page = params.targetPage ?? tab.page;
  const currentUrl = page.url();
  const currentOrigin = safeCanonicalOrigin(currentUrl);
  if (!currentOrigin) {
    const internalHint = classifyBrowserInternalPage(currentUrl);
    return {
      profileId,
      browserRunning: true,
      attached,
      activeUrl: null,
      activeOrigin: null,
      status: "unknown",
      operatorMessage: internalHint
        ? `${describeBrowserInternalPage(internalHint)}. Navigate to an allowed site or ask the operator to review it.`
        : "No readable site in this tab. Navigate to an allowed origin to check session health.",
    };
  }

  const currentDecision = policy.evaluateNavigation(clientId, profileId, currentUrl);
  if (!currentDecision.allowed) {
    return {
      profileId,
      browserRunning: true,
      attached,
      activeUrl: null,
      activeOrigin: null,
      status: "unknown",
      operatorMessage: "Active tab origin is not allowed for this client.",
    };
  }

  if (targetOrigin && parseCanonicalOrigin(targetOrigin) !== currentOrigin) {
    return {
      profileId,
      browserRunning: true,
      attached,
      activeUrl: currentUrl,
      activeOrigin: currentOrigin,
      status: "unknown",
      operatorMessage: "Active tab is open on a different allowed origin than requested.",
    };
  }

  const { status, advisory } = await observePageAuth(
    page,
    page === tab.page ? tab.lastHttpStatus : null,
    page === tab.page ? tab.interceptor.getRecentBlocked() : undefined,
    page === tab.page ? tab.softAuthRedirectUrl : undefined,
  );
  if (page.isClosed() || page.url() !== currentUrl) {
    return { profileId, browserRunning: true, attached, activeUrl: null, activeOrigin: null,
      status: "unknown", operatorMessage: "The selected tab changed while checking its session." };
  }
  const challengeDetected = status === "needs_reauth" && advisory?.signal_reason === "auth_challenge_detected";
  const operatorMessage =
    advisory?.signal_reason === "auth_method_selector"
      ? "Choose a verification method on the selected tab."
      : status === "authenticated"
      ? "Session appears authenticated on the active allowed origin."
      : challengeDetected
        ? "Security verification or authentication challenge detected. Switch to visible mode or complete via Take Over."
        : status === "needs_reauth"
          ? "Session requires re-authentication. Open the profile browser to sign in."
          : "Unable to confirm session authentication status on the current page.";

  const humanState = tab.humanActivity?.getState(page);
  return {
    profileId,
    browserRunning: true,
    attached,
    activeUrl: currentUrl,
    activeOrigin: currentOrigin,
    status,
    operatorMessage,
    ...advisory,
    ...(challengeDetected ? { challengeDetected: true } : {}),
    ...(humanState?.humanActive
      ? { humanActive: true, humanIdleInMs: humanState.idleInMs }
      : {}),
  };
}

/**
 * Find an existing unexpired pending approval for the exact bound target, or create one
 * in the local state store so the operator can approve it from the dashboard or CLI.
 */

/**
 * Supports presets (`mobile`, `tablet`, `desktop`, `reset`) and custom bounds (240..3840 x 240..2160).
 */
export function resolveViewportSpec(
  options: SetViewportOptions,
  fallbackViewport?: { width: number; height: number } | null,
): ResolvedViewportSpec {
  const preset = options.preset;
  if (preset && !(preset in VIEWPORT_PRESET_SPECS)) {
    throw new HansonError("VALIDATION_ERROR", `Unsupported viewport preset "${String(preset)}"`);
  }

  const base = preset ? VIEWPORT_PRESET_SPECS[preset] : null;
  const extras = {
    ...(options.popupIndex !== undefined ? { popupIndex: options.popupIndex } : {}),
    ...(options.color_scheme !== undefined ? { color_scheme: options.color_scheme } : {}),
    ...(options.reducedMotion !== undefined ? { reducedMotion: options.reducedMotion } : {}),
    ...(options.offline !== undefined ? { offline: options.offline } : {}),
    ...(options.timezoneId !== undefined ? { timezoneId: options.timezoneId } : {}),
    ...(options.locale !== undefined ? { locale: options.locale } : {}),
  };
  if (preset === "reset") {
    return {
      width: base!.width,
      height: base!.height,
      preset: "reset",
      is_mobile: base!.isMobile,
      device_scale_factor: base!.deviceScaleFactor,
      reset: true,
      ...extras,
    };
  }

  const hasEmulationOnlyOption =
    options.device_scale_factor !== undefined ||
    options.is_mobile !== undefined ||
    options.color_scheme !== undefined ||
    options.reducedMotion !== undefined ||
    options.offline !== undefined ||
    options.timezoneId !== undefined ||
    options.locale !== undefined;
  const width =
    options.width ??
    base?.width ??
    (hasEmulationOnlyOption ? (fallbackViewport?.width ?? VIEWPORT_PRESET_SPECS.desktop.width) : undefined);
  const height =
    options.height ??
    base?.height ??
    (hasEmulationOnlyOption ? (fallbackViewport?.height ?? VIEWPORT_PRESET_SPECS.desktop.height) : undefined);
  if (width === undefined || height === undefined) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Specify a viewport preset, width and height, or an emulation option"
    );
  }
  if (!Number.isInteger(width) || width < VIEWPORT_MIN_WIDTH || width > VIEWPORT_MAX_WIDTH) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `width must be an integer between ${VIEWPORT_MIN_WIDTH} and ${VIEWPORT_MAX_WIDTH}`
    );
  }
  if (!Number.isInteger(height) || height < VIEWPORT_MIN_HEIGHT || height > VIEWPORT_MAX_HEIGHT) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `height must be an integer between ${VIEWPORT_MIN_HEIGHT} and ${VIEWPORT_MAX_HEIGHT}`
    );
  }

  const dpr = options.device_scale_factor ?? base?.deviceScaleFactor ?? 1;
  if (typeof dpr !== "number" || !Number.isFinite(dpr) || dpr < 0.5 || dpr > 4) {
    throw new HansonError("VALIDATION_ERROR", "device_scale_factor must be a number between 0.5 and 4");
  }

  const isMobile = options.is_mobile ?? base?.isMobile ?? false;
  return {
    width,
    height,
    preset: preset ?? null,
    is_mobile: Boolean(isMobile),
    device_scale_factor: dpr,
    reset: false,
    ...extras,
  };
}

/**
 * Resize the client's active tab viewport and/or apply CDP emulation overrides (built-in, always allowed).
 * Keeps a persistent per-tab CDP session (`tab.emulationCdp`) so `offline`, `timezoneId`, `locale`,
 * and device metrics stay active until changed or reset, and detaches cleanly on `preset: "reset"` or tab close.
 */
export async function setPageViewport(params: {
  tab: OwnedClientTab;
  options: SetViewportOptions;
}): Promise<SetViewportResult> {
  const { tab, options } = params;
  const page = resolveTargetPage(tab, options.popupIndex);
  const currentViewport = page.viewportSize?.() ?? await observeViewport(page);
  const spec = resolveViewportSpec(options, currentViewport);
  const wantsResize = options.preset !== undefined || options.width !== undefined || options.height !== undefined ||
    options.is_mobile !== undefined || options.device_scale_factor !== undefined;
  const requestedViewport = wantsResize ? {
    width: spec.width,
    height: spec.height,
    deviceScaleFactor: spec.device_scale_factor,
    isMobile: spec.is_mobile,
  } : null;
  const unsupportedOptions = new Set<SetViewportResult["unsupportedOptions"][number]>();
  const isPrimaryTab = options.popupIndex === undefined;
  let cdp = isPrimaryTab ? tab.emulationCdp : tab.popupEmulationCdp?.get(page);
  const needsCdp = wantsResize || options.offline !== undefined ||
    options.timezoneId !== undefined || options.locale !== undefined;
  if (needsCdp && !cdp) {
    cdp = await page.context?.()?.newCDPSession?.(page).catch(() => undefined);
    if (cdp && !spec.reset) {
      if (isPrimaryTab) {
        tab.emulationCdp = cdp;
      } else {
        tab.popupEmulationCdp ??= new WeakMap();
        tab.popupEmulationSessions ??= new Set();
        tab.popupEmulationCdp.set(page, cdp);
        tab.popupEmulationSessions.add(cdp);
        const popupCdp = cdp;
        page.once("close", () => {
          tab.popupEmulationCdp?.delete(page);
          tab.popupEmulationSessions?.delete(popupCdp);
          void popupCdp.detach().catch(() => {});
        });
      }
    }
  }

  const tryCdp = async (feature: SetViewportResult["unsupportedOptions"][number], send: (session: CDPSession) => Promise<unknown>) => {
    try {
      if (!cdp) {
        unsupportedOptions.add(feature);
        return;
      }
      await send(cdp);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if ((feature === "timezoneId" || feature === "locale") && /invalid timezone|invalid locale/i.test(msg)) {
        throw new HansonError("VALIDATION_ERROR", msg);
      }
      unsupportedOptions.add(feature);
    }
  };

  if (spec.reset && cdp) {
    await tryCdp("deviceMetrics", (session) => session.send("Emulation.clearDeviceMetricsOverride"));
  }
  if (wantsResize) {
    try {
      await page.setViewportSize({ width: spec.width, height: spec.height });
    } catch {
      unsupportedOptions.add("deviceMetrics");
    }
    // Set an explicit desktop override too. Replacing it on the same target clears previous
    // mobile/DPR metrics without clearing offline, locale, or timezone on that session.
    if (!spec.reset && (cdp || spec.is_mobile || spec.device_scale_factor !== 1)) {
      await tryCdp("deviceMetrics", (session) => session.send("Emulation.setDeviceMetricsOverride", {
        width: spec.width,
        height: spec.height,
        screenWidth: spec.width,
        screenHeight: spec.height,
        deviceScaleFactor: spec.device_scale_factor,
        mobile: spec.is_mobile,
      }));
    }
  }

  if (spec.reset || options.color_scheme !== undefined || options.reducedMotion !== undefined) {
    try {
      await page.emulateMedia({
        ...(spec.reset || options.color_scheme !== undefined ? { colorScheme: options.color_scheme ?? null } : {}),
        ...(spec.reset || options.reducedMotion !== undefined ? { reducedMotion: options.reducedMotion ?? null } : {}),
      });
    } catch {
      if (spec.reset || options.color_scheme !== undefined) unsupportedOptions.add("color_scheme");
      if (spec.reset || options.reducedMotion !== undefined) unsupportedOptions.add("reducedMotion");
    }
  }
  try {
    if ((spec.reset && cdp) || options.offline !== undefined) {
      await tryCdp("offline", async (session) => {
        await session.send("Network.enable");
        await session.send("Network.emulateNetworkConditions", {
          offline: spec.reset ? false : options.offline!,
          latency: 0,
          downloadThroughput: -1,
          uploadThroughput: -1,
        });
        if (isPrimaryTab) tab.offline = spec.reset ? false : options.offline;
      });
    }
    if ((spec.reset && cdp) || options.timezoneId !== undefined) {
      await tryCdp("timezoneId", (session) => session.send("Emulation.setTimezoneOverride", {
        timezoneId: spec.reset ? "" : options.timezoneId!,
      }));
    }
    if ((spec.reset && cdp) || options.locale !== undefined) {
      await tryCdp("locale", (session) => session.send("Emulation.setLocaleOverride", {
        locale: spec.reset ? "" : options.locale!,
      }));
    }
  } finally {
    if (spec.reset && cdp) {
      if (isPrimaryTab) tab.emulationCdp = null;
      else {
        tab.popupEmulationCdp?.delete(page);
        tab.popupEmulationSessions?.delete(cdp);
      }
      await cdp.detach().catch(() => {});
    }
  }

  const effectiveViewport = await observeViewport(page);
  const verifiedCommands = !unsupportedOptions.has("deviceMetrics");
  if (spec.reset && verifiedCommands) requestedViewports.delete(page);
  else if (requestedViewport) requestedViewports.set(page, { requested: requestedViewport, verifiedCommands });
  const requestedViewportMatches = !requestedViewport || Boolean(effectiveViewport &&
    (spec.reset
      ? Math.abs(visibleViewportSize(effectiveViewport).width - spec.width) <= 2 &&
        Math.abs(visibleViewportSize(effectiveViewport).height - spec.height) <= 2
      : viewportMatches(effectiveViewport, requestedViewport)));
  return {
    profile: tab.profileId,
    ...spec,
    ...(!wantsResize && effectiveViewport ? {
      width: effectiveViewport.width,
      height: effectiveViewport.height,
      device_scale_factor: effectiveViewport.devicePixelRatio,
      is_mobile: requestedViewports.get(page)?.requested.isMobile ?? false,
    } : {}),
    requestedViewport,
    effectiveViewport,
    applied: requestedViewportMatches && unsupportedOptions.size === 0,
    unsupported: unsupportedOptions.size > 0,
    unsupportedOptions: [...unsupportedOptions],
  };
}

/**
 * Capture a fresh lazy on-demand screenshot of a paused approval tab ONLY when the operator taps Review.
 * Verifies the tab is still on the approval's canonical origin before capturing.
 */
export async function captureLazyReviewScreenshot(params: {
  page: Page;
  approvalId: string;
  expectedOrigin: string;
}): Promise<ApprovalReviewScreenshotResult> {
  const { page, approvalId, expectedOrigin } = params;
  const currentOrigin = safeCanonicalOrigin(page.url());
  if (!currentOrigin || currentOrigin !== expectedOrigin) {
    throw new HansonError(
      "ORIGIN_NOT_ALLOWED",
      "Paused tab origin does not match the pending approval origin",
      { origin: currentOrigin }
    );
  }

  const maxBytes = DEFAULT_SCREENSHOT_MAX_BYTES;
  const secretFieldMask = page.locator('[data-hansonhub-secret-field="1"]');
  const maskOpt = { mask: [secretFieldMask], maskColor: "#111111" };
  let buffer = await page.screenshot({
    type: "jpeg",
    quality: 75,
    fullPage: false,
    ...maskOpt,
  });

  if (buffer.byteLength > maxBytes) {
    for (const quality of [40, 20]) {
      if (buffer.byteLength <= maxBytes) break;
      buffer = await page.screenshot({
        type: "jpeg",
        quality,
        fullPage: false,
        ...maskOpt,
      });
    }
  }

  const viewport = page.viewportSize() ?? { width: 1280, height: 800 };
  return {
    approvalId,
    origin: currentOrigin,
    mimeType: "image/jpeg",
    base64: buffer.toString("base64"),
    byteLength: buffer.byteLength,
    width: viewport.width,
    height: viewport.height,
    capturedAt: new Date().toISOString(),
  };
}

