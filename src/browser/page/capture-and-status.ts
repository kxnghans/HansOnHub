import type { Page } from "playwright-core";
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
  type ResolvedViewportSpec,
  type ScreenshotOptions,
  type ScreenshotResult,
  type SessionStatusResult,
  type SetViewportOptions,
  type SetViewportResult,
} from "../../contracts";
import { classifyBrowserInternalPage, describeBrowserInternalPage } from "../internal-page-hints";
import {
  PUSH_CHALLENGE_PATH_SOURCE,
  PUSH_CHALLENGE_SELECTOR,
  PUSH_CHALLENGE_TEXT_SOURCE,
  PUSH_NUMBER_ELEMENT_SELECTOR,
  QR_CHALLENGE_SELECTOR,
} from "../local-login";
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
import type { OwnedClientTab } from "../tab-manager";

export async function takeScreenshot(params: {
  tab: OwnedClientTab;
  policy: IPolicyEvaluator;
  options?: ScreenshotOptions;
}): Promise<ScreenshotResult> {
  const { tab, policy, options } = params;
  const { clientId, profileId } = tab;
  const page = resolveTargetPage(tab, options?.popupIndex);

  const currentUrl = page.url();
  const origin = safeCanonicalOrigin(currentUrl);
  const decision = policy.evaluateScreenshot
    ? policy.evaluateScreenshot(clientId, profileId, currentUrl)
    : policy.evaluateNavigation(clientId, profileId, currentUrl);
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

  const format: "png" | "jpeg" = options?.format ?? "jpeg";
  const initialQuality =
    format === "jpeg" ? clampInt(options?.quality, 10, 100, 75) : undefined;
  const maxBytes = clampInt(
    options?.maxBytes,
    4_096,
    4 * 1024 * 1024,
    DEFAULT_SCREENSHOT_MAX_BYTES
  );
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
  if (elementTarget) {
    const resolved = await resolveInteractionTarget(page, elementTarget, "click", INTERACT_TIMEOUT_MS);
    try {
      const targetOrigin = safeCanonicalOrigin(resolved.targetUrl);
      const targetDecision = policy.evaluateScreenshot
        ? policy.evaluateScreenshot(clientId, profileId, resolved.targetUrl)
        : policy.evaluateNavigation(clientId, profileId, resolved.targetUrl);
      if (!targetOrigin || !targetDecision.allowed) {
        throw new HansonError(
          targetDecision.reasonCode === "SCREENSHOT_BLOCKED" ? "FORBIDDEN" : "ORIGIN_NOT_ALLOWED",
          "Element frame is not allowed for screenshot capture",
          { origin: targetDecision.origin ?? targetOrigin, reasonCode: targetDecision.reasonCode },
        );
      }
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
        width: Math.max(1, Math.ceil(box.width)),
        height: Math.max(1, Math.ceil(box.height)),
      };
    } finally {
      if (!elementTarget.startsWith("@e")) {
        await resolved.handle.dispose().catch(() => {});
      }
    }
  }

  // Always pass Playwright's native locator masks unconditionally on every capture (no check-then-capture race),
  // and cleanly hide the live agent visual overlay so agent screenshots stay crystal-clear.
  const secretFieldMask = page.locator('[data-hansonhub-secret-field="1"]');
  const challengeMask = page.locator(
    `[data-hansonhub-challenge-redact="1"],${QR_CHALLENGE_SELECTOR},${PUSH_CHALLENGE_SELECTOR}`,
  );
  const maskOpt = { mask: [secretFieldMask, challengeMask], maskColor: "#111111" };
  const captureAtQuality = (q?: number) =>
    page.screenshot({
      type: format,
      quality: q,
      fullPage: clipBox ? false : fullPage,
      ...(clipBox ? { clip: clipBox } : {}),
      ...maskOpt,
    });

  const buffer = await withOverlayHiddenForScreenshot(page, async () => {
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
        buf = await captureAtQuality(quality);
      }
    }
    return buf;
  });

  if (buffer.byteLength > maxBytes) {
    throw new HansonError("VALIDATION_ERROR", "Screenshot exceeds maximum allowed byte size", {
      maxBytes,
      byteLength: buffer.byteLength,
    });
  }

  const viewport = clipBox
    ? { width: clipBox.width, height: clipBox.height }
    : (page.viewportSize() ??
      (await page
        .evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))
        .catch(() => ({ width: 0, height: 0 }))));

  return {
    url: currentUrl,
    origin,
    mimeType: format === "png" ? "image/png" : "image/jpeg",
    base64: buffer.toString("base64"),
    byteLength: buffer.byteLength,
    width: viewport.width,
    height: viewport.height,
  };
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

  const currentUrl = tab.page.url();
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
    tab.page,
    tab.lastHttpStatus,
    tab.interceptor.getRecentBlocked(),
    tab.softAuthRedirectUrl,
  );
  const challengeDetected = status === "needs_reauth" && advisory?.signal_reason === "auth_challenge_detected";
  const operatorMessage =
    status === "authenticated"
      ? "Session appears authenticated on the active allowed origin."
      : challengeDetected
        ? "Security verification or authentication challenge detected. Switch to visible mode or complete via Take Over."
        : status === "needs_reauth"
          ? "Session requires re-authentication. Open the profile browser to sign in."
          : "Unable to confirm session authentication status on the current page.";

  const humanState = tab.humanActivity?.getState();
  return {
    profileId,
    browserRunning: true,
    attached,
    activeUrl: currentUrl,
    activeOrigin: currentOrigin,
    status,
    operatorMessage,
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
      "Specify a preset (mobile, tablet, desktop, reset), width and height, or an emulation option (color_scheme, reducedMotion, offline, timezoneId, locale)"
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
  const currentViewport = typeof page.viewportSize === "function" ? page.viewportSize() : null;
  const spec = resolveViewportSpec(options, currentViewport);

  const wantsResize =
    options.preset !== undefined ||
    options.width !== undefined ||
    options.height !== undefined;
  if (wantsResize) {
    await page.setViewportSize({ width: spec.width, height: spec.height });
  }

  if (typeof page.emulateMedia === "function") {
    if (spec.reset) {
      await page
        .emulateMedia({
          colorScheme: options.color_scheme ?? null,
          reducedMotion: options.reducedMotion ?? null,
        })
        .catch(() => {});
    } else if (options.color_scheme !== undefined || options.reducedMotion !== undefined) {
      await page
        .emulateMedia({
          ...(options.color_scheme !== undefined ? { colorScheme: options.color_scheme } : {}),
          ...(options.reducedMotion !== undefined ? { reducedMotion: options.reducedMotion } : {}),
        })
        .catch(() => {});
    }
  }

  const needsPersistentCdp =
    spec.reset ||
    spec.is_mobile ||
    spec.device_scale_factor !== 1 ||
    options.offline !== undefined ||
    options.timezoneId !== undefined ||
    options.locale !== undefined;
  const ctx = typeof page.context === "function" ? page.context() : null;
  if (needsPersistentCdp && ctx && typeof ctx.newCDPSession === "function") {
    const isPrimaryTab = options.popupIndex === undefined;
    let cdp = isPrimaryTab
      ? (tab.emulationCdp ?? null)
      : (tab.popupEmulationCdp?.get(page) ?? null);
    try {
      if (!cdp) {
        cdp = await ctx.newCDPSession(page);
        if (!spec.reset) {
          if (isPrimaryTab) {
            tab.emulationCdp = cdp;
          } else {
            if (!tab.popupEmulationCdp) {
              tab.popupEmulationCdp = new WeakMap();
            }
            if (!tab.popupEmulationSessions) {
              tab.popupEmulationSessions = new Set();
            }
            tab.popupEmulationCdp.set(page, cdp);
            tab.popupEmulationSessions.add(cdp);
            const popupCdp = cdp;
            page.once?.("close", () => {
              tab.popupEmulationCdp?.delete(page);
              tab.popupEmulationSessions?.delete(popupCdp);
              void popupCdp.detach().catch(() => {});
            });
          }
        }
      }
      if (spec.reset) {
        await cdp.send("Emulation.clearDeviceMetricsOverride").catch(() => {});
        await cdp.send("Network.enable").catch(() => {});
        await cdp
          .send("Network.emulateNetworkConditions", {
            offline: false,
            latency: 0,
            downloadThroughput: -1,
            uploadThroughput: -1,
          })
          .catch(() => {});
        await cdp.send("Emulation.setTimezoneOverride", { timezoneId: "" }).catch(() => {});
        await cdp.send("Emulation.setLocaleOverride", { locale: "" }).catch(() => {});
      } else {
        if (spec.is_mobile || spec.device_scale_factor !== 1) {
          await cdp.send("Emulation.setDeviceMetricsOverride", {
            width: spec.width,
            height: spec.height,
            deviceScaleFactor: spec.device_scale_factor,
            mobile: spec.is_mobile,
          });
        }
        if (options.offline !== undefined) {
          await cdp.send("Network.enable").catch(() => {});
          await cdp.send("Network.emulateNetworkConditions", {
            offline: options.offline,
            latency: 0,
            downloadThroughput: -1,
            uploadThroughput: -1,
          });
        }
        if (options.timezoneId !== undefined) {
          await cdp.send("Emulation.setTimezoneOverride", { timezoneId: options.timezoneId });
        }
        if (options.locale !== undefined) {
          await cdp.send("Emulation.setLocaleOverride", { locale: options.locale });
        }
      }
    } catch (err) {
      if (options.timezoneId !== undefined || options.locale !== undefined) {
        const msg = err instanceof Error ? err.message : "";
        if (/invalid timezone|invalid locale/i.test(msg)) {
          throw new HansonError("VALIDATION_ERROR", msg);
        }
      }
      // CDP emulation overrides are best-effort for unsupported targets; setViewportSize already applied.
    } finally {
      if (spec.reset && cdp) {
        if (isPrimaryTab) {
          if (tab.emulationCdp === cdp) {
            tab.emulationCdp = null;
          }
        } else {
          if (tab.popupEmulationCdp?.get(page) === cdp) {
            tab.popupEmulationCdp.delete(page);
          }
          tab.popupEmulationSessions?.delete(cdp);
        }
        await cdp.detach().catch(() => {});
      }
    }
  }

  return {
    profile: tab.profileId,
    ...spec,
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

