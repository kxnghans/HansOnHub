import type { AuthObservationFacts } from "../../contracts";
import type { Page } from "playwright-core";
import type {
  ReadPageAuthAdvisory,
  SessionHealthStatus,
} from "../../contracts";
import {
  AUTH_PASSWORD_INPUT_SELECTOR,
  AUTH_SUBDOMAIN_PATTERN,
  AUTH_USERNAME_INPUT_SELECTOR,
  GENERIC_2FA_TEXT_SOURCE,
  OTP_INPUT_SELECTOR,
  PUSH_CHALLENGE_PATH_SOURCE,
  PUSH_CHALLENGE_SELECTOR,
  PUSH_CHALLENGE_TEXT_SOURCE,
  QR_CHALLENGE_SELECTOR,
  SPLIT_OTP_INPUT_SELECTOR,
  getTrustedAuthFrameRuleForChildOrigin,
} from "../local-login";
import type { BlockedRequestRecord } from "../interceptor";
import { AUTH_METHOD_PATH_SOURCE, AUTH_METHOD_TEXT_SOURCE } from "../login/trusted-frames";
import {
  EMPTY_SPA_SHELL_LOADING_PATTERN,
  LOGIN_PATH_PATTERN,
  SPA_SHELL_SETTLE_MS,
  isBlockedDependency,
  isLikelySsoTarget,
  retryOnContextDestroyed,
  safeCanonicalOrigin,
} from "./common";
import { listTrustedAuthChildFrames } from "./redaction";

export type AuthObservation = { status: SessionHealthStatus; advisory?: ReadPageAuthAdvisory };

export function authAdvisory(reason: ReadPageAuthAdvisory["signal_reason"], status: SessionHealthStatus = "unknown"): AuthObservation {
  return {
    status,
    advisory: { auth_signal: reason === "header_sign_in_link" ? "sign_in_link" : "possible_sign_in_wall", signal_reason: reason },
  };
}

const AUTHENTICATED_ACCOUNT_SUBDOMAIN_PATH_PATTERN =
  /^\/(?:dashboard|settings|profile|billing|workspace|home|projects|collections)(?:\/|$)/i;

export function isSignInRoute(url: string): boolean {
  const parsed = new URL(url);
  if (/(?:^|\/)(?:login|log-in|signin|sign-in)[_-]?success(?:\/|$)/i.test(parsed.pathname)) {
    return false;
  }
  const hashPath = parsed.hash.replace(/^#!?/, "").split("?")[0] ?? "";
  if (
    LOGIN_PATH_PATTERN.test(parsed.pathname) ||
    (hashPath.length > 0 && LOGIN_PATH_PATTERN.test(hashPath))
  ) {
    return true;
  }
  if (
    /^accounts\./i.test(parsed.hostname) &&
    AUTHENTICATED_ACCOUNT_SUBDOMAIN_PATH_PATTERN.test(parsed.pathname)
  ) {
    return false;
  }
  return AUTH_SUBDOMAIN_PATTERN.test(parsed.hostname);
}

/** Advisory only: a real same-origin redirect from an account-only path to a logged-out landing page. */
export function isSoftAuthRedirect(requestedUrl: string, landedUrl: string, initialRedirectObserved: boolean): boolean {
  if (!initialRedirectObserved) return false;
  try {
    const requested = new URL(requestedUrl);
    const landed = new URL(landedUrl);
    if (!safeCanonicalOrigin(requestedUrl) || requested.origin !== landed.origin ||
        requested.username || requested.password || landed.username || landed.password ||
        !/^\/(?:account|app|dashboard|inbox|settings|workspace|admin)(?:\/|$)/i.test(requested.pathname) ||
        !/^\/(?:home\/?)?$/i.test(landed.pathname)) return false;
    if (landed.searchParams.has("signin_done")) return true;
    const returnTargets = landed.searchParams.getAll("returnUrl");
    if (returnTargets.length !== 1 || !returnTargets[0]) return false;
    const returnTarget = new URL(returnTargets[0], landed.origin);
    return returnTarget.origin === requested.origin && !returnTarget.username && !returnTarget.password &&
      returnTarget.pathname === requested.pathname;
  } catch {
    return false;
  }
}

/**
 * Inspect the current page and HTTP status using non-invasive heuristics without
 * returning sensitive page payloads. Retries across fast client-side redirects.
 */
export async function observePageAuth(
  page: Page,
  lastHttpStatus: number | null,
  blockedRecords?: readonly BlockedRequestRecord[],
  softRedirectLanding?: string,
): Promise<AuthObservation> {
  if (page.isClosed()) {
    return { status: "browser_stopped" };
  }

  const currentUrl = page.url();
  const origin = safeCanonicalOrigin(currentUrl);
  if (!origin) {
    return { status: "unknown" };
  }

  const wasSignInRoute = isSignInRoute(currentUrl);
  // Check child frames for known anti-bot/CAPTCHA challenge providers (hCaptcha, reCAPTCHA,
  // Arkose, Cloudflare Turnstile) even when embedded inside Shadow DOM or cross-origin frames.
  // Distinguish explicit CAPTCHA frames (always blocking) from Cloudflare Turnstile frames
  // (which may also load passively in the background on a fully usable login page like dash.cloudflare.com/login).
  const frameUrls =
    typeof page.frames === "function"
      ? page.frames().map((frame) => {
          try {
            return frame.url();
          } catch {
            return "";
          }
        })
      : [];
  const hasExplicitCaptchaFrame = frameUrls.some((u) =>
    /^https?:\/\/[^/]*(?:hcaptcha\.com|arkoselabs\.com)\b/i.test(u),
  );
  const hasPassiveRecaptchaFrame = frameUrls.some((u) =>
    /(?:^https?:\/\/[^/]*recaptcha\.net\b|google\.com\/recaptcha\/)/i.test(u),
  );
  const hasTurnstileFrame = frameUrls.some((u) =>
    /^https?:\/\/[^/]*challenges\.cloudflare\.com\b/i.test(u),
  );
  // Inspect DOM for visible password fields, sign-in forms, or empty blocked-auth SPA shells.
  try {
    const readSignals = () =>
      retryOnContextDestroyed(page, () =>
      page.evaluate(({ otpSel, qrSel, pushSel, pushTextSource, pushPathSource, methodPathSource, methodTextSource }) => {
        const passwordInputs = Array.from(document.querySelectorAll('input[type="password"]'));
        const hasVisiblePassword = passwordInputs.some((el) => {
          const htmlEl = el as HTMLElement;
          const style = window.getComputedStyle(htmlEl);
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            (htmlEl.offsetWidth > 0 || htmlEl.offsetHeight > 0 || htmlEl.getClientRects().length > 0)
          );
        });

        const forms = Array.from(document.querySelectorAll("form"));
        const loginForms = forms.filter((form) => {
          const actionAttr = (form.getAttribute("action") ?? "").toLowerCase();
          return actionAttr.includes("login") || actionAttr.includes("signin");
        });

        const trimmedText = (document.body?.innerText ?? "").replace(/\s+/g, " ").trim();
        const hasInteractiveContent =
          document.querySelectorAll("a[href], button, input, select, textarea, table, article, main").length >
          0;

        const isVisibleEl = (el: Element): boolean => {
          const htmlEl = el as HTMLElement;
          const style = window.getComputedStyle(htmlEl);
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            (htmlEl.offsetWidth > 0 || htmlEl.offsetHeight > 0 || htmlEl.getClientRects().length > 0)
          );
        };

        // Detect authenticated session markers before checking header sign-in links.
        const hasExplicitAuthSignal =
          Boolean(
            document.querySelector(
              'meta[name="user-login"][content]:not([content=""]), a[href*="/logout"], a[href*="/signout"], a[href*="/sign-out"], form[action*="logout"], form[action*="signout"]'
            )
          ) ||
          Array.from(document.querySelectorAll("a, button")).some(
            (el) =>
              isVisibleEl(el) &&
              /^(?:sign out|log out)$/i.test((el.textContent ?? "").replace(/\s+/g, " ").trim())
          );

        // Federated sign-in can appear in a dialog on the original document URL,
        // before any password field or redirect. Ignore article text and hidden templates.
        const hasFederatedLogin = !hasExplicitAuthSignal &&
          Array.from(document.querySelectorAll('button, [role="button"], a[href]')).some((el) => {
            const label = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
            return /^(?:sign in|log in|continue) with (?:google|apple|microsoft|github|sso)$/i.test(label)
              && isVisibleEl(el);
          });

        // Detect logged-out landing pages (e.g. GitHub home) showing prominent header Sign in / Log in CTAs.
        const headerScope = document.querySelectorAll('header, nav, [role="banner"]');
        let hasHeaderLoginCta = false;
        if (!hasExplicitAuthSignal && headerScope.length > 0) {
          for (const container of Array.from(headerScope)) {
            const links = Array.from(container.querySelectorAll('a[href], button, [role="button"]'));
            for (const el of links) {
              if (!isVisibleEl(el)) continue;
              const text = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
              if (/^(?:sign in|log in|login)$/i.test(text)) {
                hasHeaderLoginCta = true;
                break;
              }
              if (el.tagName === "A") {
                const href = (el.getAttribute("href") ?? "").toLowerCase();
                if (
                  /(?:^|\/)(?:login|signin|sign-in|log-in)(?:[/?#]|$)/.test(href) &&
                  text.length > 0 &&
                  text.length <= 24 &&
                  /(?:sign|log)/i.test(text)
                ) {
                  hasHeaderLoginCta = true;
                  break;
                }
              }
            }
            if (hasHeaderLoginCta) break;
          }
        }

        // Hosted documents can return an HTTP 200 error panel at the expected URL.
        // Require a short error message plus a visible recovery control, so normal
        // documents discussing an error still count as readable.
        const hasErrorPanel = trimmedText.length < 500 &&
          /\b(?:not found|error|something went wrong|went offline|access denied|unable to load|failed to load|couldn['’]t load|don['’]t have access)\b/i.test(trimmedText) &&
          Array.from(document.querySelectorAll('button, [role="button"], a[href]')).some((el) =>
            /^(?:try again|retry|reload(?: page)?|refresh(?: page)?|request access)$/i.test(
              (el.getAttribute("aria-label") || el.textContent || "").trim()
            ) && isVisibleEl(el)
          );

        const isChallengeSelectionPage =
          new RegExp(methodPathSource, "i").test(location.pathname) ||
          new RegExp(methodTextSource, "i").test(trimmedText);
        const hasExplicitOtpInput = Array.from(document.querySelectorAll(otpSel)).some(
          (el) => el instanceof HTMLInputElement && !el.disabled && !el.readOnly && isVisibleEl(el)
        );
        const hasContextualOtpWall =
          !hasVisiblePassword &&
          !hasExplicitAuthSignal &&
          (/\b(?:enter|type)\s+(?:the\s+)?(?:\d+-digit\s+)?(?:verification|security|one-time|2fa|two-factor|login)\s+code\b/i.test(
            trimmedText,
          ) ||
            /\/(?:two-factor|2fa|mfa|otp)\b/i.test(location.pathname)) &&
          Array.from(
            document.querySelectorAll('input[type="text"],input[type="tel"],input[type="number"],input:not([type])'),
          ).some((el) => el instanceof HTMLInputElement && !el.disabled && !el.readOnly && isVisibleEl(el));
        const hasVisibleOtp = hasExplicitOtpInput || hasContextualOtpWall;
        const hasVisibleQr = Array.from(document.querySelectorAll(qrSel)).some(isVisibleEl);
        const hasVisiblePush = !isChallengeSelectionPage && (
          Array.from(document.querySelectorAll(pushSel)).some(isVisibleEl) ||
          new RegExp(pushPathSource, "i").test(location.pathname) ||
          new RegExp(pushTextSource, "i").test(trimmedText));

        // Detect Cloudflare Turnstile / hCaptcha / reCAPTCHA anti-bot walls so they are NEVER
        // misclassified as authenticated + ready (including 403/200 JS challenge interstitials).
        const hasVisibleAntiBotWidget = Array.from(
          document.querySelectorAll(
            'iframe[src*="captcha" i],iframe[src*="turnstile" i],iframe[src*="challenges.cloudflare.com" i],iframe[src*="hcaptcha" i],iframe[src*="recaptcha" i],iframe[title*="hcaptcha" i],iframe[title*="recaptcha" i],[data-sitekey],#captchaimg,#challenge-running,#cf-challenge-running,.cf-turnstile,.h-captcha,.g-recaptcha',
          ),
        ).some((el) => {
          if (!isVisibleEl(el)) return false;
          const rect =
            typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
          return !rect || (rect.width >= 24 && rect.height >= 24);
        });
        const hasAntiBotInterstitialText =
          !hasExplicitAuthSignal &&
          (/\b(?:performing security verification|your browser does not support the security verification|checking if the site connection is secure|verify you are human|about hcaptcha|this browser or app may not be secure)\b/i.test(
            trimmedText,
          ) ||
            /\/signin\/rejected\b/i.test(location.pathname) ||
            (/just a moment/i.test(document.title) &&
              /(?:__cf_chl_rt_tk=|\/cdn-cgi\/challenge-platform)/i.test(location.href)));

        // Detect modern SPA full-page sign-in forms (e.g. Control Portal / React login cards
        // without `<form action="...login">` or `/login` URL path). Requires visible password input
        // alongside either federated SSO buttons or a visible email/username input + Sign in CTA,
        // and no explicit logged-in markers.
        const hasVisibleIdentifierInput = Array.from(
          document.querySelectorAll(
            'input[type="email"],input[autocomplete~="username" i],input[name*="email" i],input[name*="user" i]',
          ),
        ).some((el) => el instanceof HTMLInputElement && !el.disabled && !el.readOnly && isVisibleEl(el));
        const hasSignInSubmitCta =
          !hasExplicitAuthSignal &&
          Array.from(document.querySelectorAll('button, input[type="submit"], [role="button"]')).some((el) => {
            if (!isVisibleEl(el)) return false;
            const label = (
              el instanceof HTMLInputElement
                ? el.value
                : el.getAttribute("aria-label") || el.textContent || ""
            )
              .replace(/\s+/g, " ")
              .trim();
            return /^(?:sign in|log in|sign in with email|log in with email)$/i.test(label);
          });
        const hasContinueSubmitCta =
          !hasExplicitAuthSignal &&
          Array.from(document.querySelectorAll('button, input[type="submit"], [role="button"]')).some((el) => {
            if (!isVisibleEl(el)) return false;
            const label = (
              el instanceof HTMLInputElement
                ? el.value
                : el.getAttribute("aria-label") || el.textContent || ""
            )
              .replace(/\s+/g, " ")
              .trim();
            return /^(?:continue|next)$/i.test(label);
          });
        const hasSignInHeading =
          !hasExplicitAuthSignal &&
          Array.from(document.querySelectorAll('h1, h2, h3, [role="heading"]')).some((el) => {
            if (!isVisibleEl(el)) return false;
            const text = (el.textContent || "").replace(/\s+/g, " ").trim();
            return /^(?:log\s*in|sign\s*in)(?:\s+(?:to|with)\b.*)?$/i.test(text);
          });
        const hasDedicatedSignInForm =
          !hasExplicitAuthSignal &&
          hasVisiblePassword &&
          trimmedText.length < 2500 &&
          (hasFederatedLogin || (hasVisibleIdentifierInput && hasSignInSubmitCta));
        const hasTwoStepSignInForm =
          !hasExplicitAuthSignal &&
          !hasVisiblePassword &&
          hasVisibleIdentifierInput &&
          trimmedText.length < 2500 &&
          (hasSignInSubmitCta || (hasSignInHeading && (hasContinueSubmitCta || hasFederatedLogin)));

        const hasUsableLoginInput = hasVisiblePassword || hasVisibleIdentifierInput || hasFederatedLogin;

        return {
          hasErrorPanel,
          hasExplicitAuthSignal,
          hasVisibleAntiBotWidget,
          hasAntiBotInterstitialText,
          hasVisiblePassword,
          hasVisibleIdentifierInput,
          hasVisibleLoginForm: loginForms.some(isVisibleEl),
          hasLoginPassword: loginForms.some((form) =>
            passwordInputs.some((input) => form.contains(input) && isVisibleEl(input))
          ),
          hasDedicatedSignInForm,
          hasTwoStepSignInForm,
          isChallengeSelectionPage,
          hasVisibleChallenge:
            hasVisibleOtp ||
            (hasVisibleQr && !hasUsableLoginInput) ||
            hasVisiblePush ||
            hasAntiBotInterstitialText ||
            (hasVisibleAntiBotWidget && !hasUsableLoginInput && !hasExplicitAuthSignal),
          hasFederatedLogin,
          hasHeaderLoginCta,
          trimmedText: trimmedText.slice(0, 120),
          bodyTextLength: trimmedText.length,
          hasInteractiveContent,
        };
      }, {
        otpSel: OTP_INPUT_SELECTOR,
        qrSel: QR_CHALLENGE_SELECTOR,
        pushSel: PUSH_CHALLENGE_SELECTOR,
        pushTextSource: PUSH_CHALLENGE_TEXT_SOURCE,
        pushPathSource: PUSH_CHALLENGE_PATH_SOURCE,
        methodPathSource: AUTH_METHOD_PATH_SOURCE,
        methodTextSource: AUTH_METHOD_TEXT_SOURCE,
      })
    );
    let signals = await readSignals();
    const observedLogin = (): AuthObservation | undefined => {
      // A login route or a status code alone is not enough to trigger local
      // recovery. Require a visible password input and independent login context.
      const signInRoute = isSignInRoute(page.url());
      // Detect anti-bot / OTP / QR / push challenges even when the response returned HTTP 403
      // (e.g. Cloudflare Turnstile interstitial / "Just a moment..." / "Browser not supported" / hCaptcha).
      // Ignore passive background Turnstile/reCAPTCHA frames when a real login form is already rendered
      // OR when the page is an already-authenticated app dashboard with rich content (e.g. Stripe Dashboard).
      const hasUsableLoginForm =
        signals.hasVisiblePassword || signals.hasVisibleIdentifierInput || signals.hasFederatedLogin;
      const looksLikeChallengeInterstitial =
        !signals.hasExplicitAuthSignal &&
        (signals.hasVisibleAntiBotWidget ||
          signals.hasAntiBotInterstitialText ||
          signInRoute ||
          (lastHttpStatus !== null && lastHttpStatus >= 400) ||
          signals.bodyTextLength < 500);
      const hasBlockingTurnstile =
        (hasTurnstileFrame || hasPassiveRecaptchaFrame) &&
        !hasUsableLoginForm &&
        looksLikeChallengeInterstitial;
      // Only treat cross-origin hCaptcha/Arkose frames as blocking when the page looks like
      // a challenge/interstitial or sign-in route — not when an authenticated SPA dashboard
      // (e.g. Stripe Dashboard) mounts a hidden background fraud-telemetry iframe.
      const hasBlockingExplicitCaptcha = hasExplicitCaptchaFrame && looksLikeChallengeInterstitial;
      if (signals.hasVisibleChallenge || hasBlockingExplicitCaptcha || hasBlockingTurnstile) {
        return authAdvisory("auth_challenge_detected", "needs_reauth");
      }
      if (signals.isChallengeSelectionPage && !signals.hasExplicitAuthSignal) {
        return authAdvisory("auth_method_selector", "needs_reauth");
      }
      // Check visible login forms BEFORE HTTP 403 so SPA login pages whose background authz XHRs
      // return 403 (e.g. dash.cloudflare.com/login) still surface sign-in cues and vaultHint.
      if (
        (signals.hasVisiblePassword &&
          (signals.hasLoginPassword ||
            signals.hasDedicatedSignInForm ||
            signInRoute ||
            lastHttpStatus === 401 ||
            lastHttpStatus === 403)) ||
        signals.hasTwoStepSignInForm
      ) {
        return authAdvisory("visible_login_form", "needs_reauth");
      }
      if (lastHttpStatus === 403) return authAdvisory("http_forbidden");
      if (lastHttpStatus === 401) return authAdvisory("http_auth_status", "needs_reauth");
      if (signals.hasErrorPanel) return { status: "unknown" };
      if (signInRoute) return authAdvisory("sign_in_route", "needs_reauth");
      if (signals.hasVisiblePassword || signals.hasVisibleLoginForm || signals.hasFederatedLogin) {
        return authAdvisory("login_controls");
      }
      return undefined;
    };
    const initialLogin = observedLogin();
    const initialReason = initialLogin?.advisory?.signal_reason;
    if (
      initialLogin?.status === "needs_reauth" &&
      (initialReason === "visible_login_form" ||
        initialReason === "auth_challenge_detected" ||
        initialReason === "auth_method_selector" ||
        initialReason === "http_auth_status")
    ) {
      return initialLogin;
    }

    // Inspect explicitly allowlisted first-party auth iframes (driven by TRUSTED_AUTH_FRAME_RULES)
    // when top-level DOM has no definitive password or challenge signal yet (including on /login shells).
    const trustedFrames = listTrustedAuthChildFrames(page, origin);
    for (const { frame, origin: frameOrigin } of trustedFrames) {
      const rule = getTrustedAuthFrameRuleForChildOrigin(frameOrigin);
      const frameSignals = await frame
        .evaluate(
          ({
            otpSel,
            splitOtpSel,
            twoFactorTextSource,
            qrSel,
            pushSel,
            pushTextSource,
            methodPathSource,
            methodTextSource,
            userSel,
            passSel,
          }: {
            otpSel: string;
            splitOtpSel: string;
            twoFactorTextSource: string;
            qrSel: string;
            pushSel: string;
            pushTextSource: string;
            methodPathSource: string;
            methodTextSource: string;
            userSel: string;
            passSel: string;
          }) => {
            const isVisibleEl = (el: Element): boolean => {
              const htmlEl = el as HTMLElement;
              const style = window.getComputedStyle(htmlEl);
              return (
                style.display !== "none" &&
                style.visibility !== "hidden" &&
                (htmlEl.offsetWidth > 0 || htmlEl.offsetHeight > 0 || htmlEl.getClientRects().length > 0)
              );
            };
            const hasVisiblePassword = Array.from(
              document.querySelectorAll(passSel),
            ).some(isVisibleEl);
            const hasVisibleUsername = Array.from(
              document.querySelectorAll(userSel),
            ).some(isVisibleEl);
            const trimmedText = (document.body?.innerText ?? "").slice(0, 4000);
            const hasVisibleOtp = Array.from(document.querySelectorAll(`${otpSel},${splitOtpSel}`)).some(
              (el) => el instanceof HTMLInputElement && !el.disabled && !el.readOnly && isVisibleEl(el),
            );
            const hasTwoFactorText = new RegExp(twoFactorTextSource, "i").test(trimmedText);
            const hasVisibleQr = Array.from(document.querySelectorAll(qrSel)).some(isVisibleEl);
            const isChallengeSelectionPage =
              new RegExp(methodPathSource, "i").test(location.pathname) ||
              new RegExp(methodTextSource, "i").test(trimmedText);
            const hasVisiblePush = !isChallengeSelectionPage && (
              Array.from(document.querySelectorAll(pushSel)).some(isVisibleEl) ||
              new RegExp(pushTextSource, "i").test(trimmedText));
            return {
              hasVisiblePassword,
              hasVisibleUsername,
              isChallengeSelectionPage,
              hasVisibleChallenge:
                hasVisibleOtp || hasVisibleQr || hasVisiblePush ||
                (!isChallengeSelectionPage && !hasVisiblePassword && !hasVisibleUsername && hasTwoFactorText),
            };
          },
          {
            otpSel: OTP_INPUT_SELECTOR,
            splitOtpSel: SPLIT_OTP_INPUT_SELECTOR,
            twoFactorTextSource: rule?.authContext2faTextSource ?? GENERIC_2FA_TEXT_SOURCE,
            qrSel: QR_CHALLENGE_SELECTOR,
            pushSel: PUSH_CHALLENGE_SELECTOR,
            pushTextSource: PUSH_CHALLENGE_TEXT_SOURCE,
            methodPathSource: AUTH_METHOD_PATH_SOURCE,
            methodTextSource: AUTH_METHOD_TEXT_SOURCE,
            userSel: AUTH_USERNAME_INPUT_SELECTOR,
            passSel: AUTH_PASSWORD_INPUT_SELECTOR,
          },
        )
        .catch(() => null);
      if (!frameSignals) continue;
      if (frameSignals.hasVisibleChallenge) {
        return authAdvisory("auth_challenge_detected", "needs_reauth");
      }
      if (frameSignals.isChallengeSelectionPage) {
        return authAdvisory("auth_method_selector", "needs_reauth");
      }
      if (frameSignals.hasVisiblePassword || frameSignals.hasVisibleUsername) {
        return authAdvisory("visible_login_form", "needs_reauth");
      }
    }

    if (initialLogin) return initialLogin;

    // Detect HTTP 200 SPA shells left blank/loading because their auth/SSO companion fetch was blocked.
    if (blockedRecords && blockedRecords.length > 0) {
      const hasBlockedSsoCompanion = blockedRecords.some(
        (rec) => rec.origin !== null && isLikelySsoTarget(rec.origin)
      );
      const hasBlockedRuntimeSubresource = blockedRecords.some(isBlockedDependency);
      const looksLikeEmptyShell = () =>
        signals.bodyTextLength === 0 ||
        (signals.bodyTextLength < 40 &&
          !signals.hasInteractiveContent &&
          EMPTY_SPA_SHELL_LOADING_PATTERN.test(signals.trimmedText));

      // A blocked SSO/auth companion on an empty shell is a definitive re-auth signal.
      if (looksLikeEmptyShell() && hasBlockedSsoCompanion) {
        return authAdvisory("blocked_auth_companion", "needs_reauth");
      }

      // A blocked non-SSO data fetch only means the SPA may still be running its error path;
      // give slow hosts a bounded window to render before concluding the shell is stuck.
      if (looksLikeEmptyShell() && hasBlockedRuntimeSubresource) {
        const settleDeadline = Date.now() + SPA_SHELL_SETTLE_MS;
        while (looksLikeEmptyShell() && Date.now() < settleDeadline) {
          await new Promise((resolve) => setTimeout(resolve, 100));
          signals = await readSignals();
        }
        const settledLogin = observedLogin();
        if (settledLogin) return settledLogin;
        if (looksLikeEmptyShell()) {
          return authAdvisory("unsettled_page");
        }
      }
    }

    // A public page often advertises account sign-in without requiring it.
    if (signals.hasHeaderLoginCta && (lastHttpStatus === null || lastHttpStatus < 400)) {
      if (softRedirectLanding === currentUrl && page.url() === currentUrl) {
        return authAdvisory("soft_auth_redirect", "needs_reauth");
      }
      return authAdvisory("header_sign_in_link");
    }
  } catch {
    if (lastHttpStatus === 401) return authAdvisory("http_auth_status", "needs_reauth");
    if (lastHttpStatus === 403) return authAdvisory("http_forbidden");
    if (wasSignInRoute) return authAdvisory("sign_in_route", "needs_reauth");
    return { status: "unknown" };
  }

  if (lastHttpStatus !== null && lastHttpStatus >= 400) {
    return { status: "unknown" };
  }

  return { status: "authenticated" };
}

export async function detectPageAuthStatus(
  page: Page,
  lastHttpStatus: number | null,
  blockedRecords?: readonly BlockedRequestRecord[]
): Promise<SessionHealthStatus> {
  return (await observePageAuth(page, lastHttpStatus, blockedRecords)).status;
}

/**
 * Extract a compact fallback landmark summary if Playwright's `ariaSnapshot()`
 * is unavailable or times out on a page.
 */
export async function extractFallbackLandmarks(page: Page): Promise<string> {
  try {
    return await page.evaluate(() => {
      const selectors = [
        "h1",
        "h2",
        "h3",
        "nav",
        "main",
        "form",
        "button",
        "a[href]",
        "input:not([type='password']):not([type='hidden'])",
        "select",
      ].join(",");

      const secrets = Array.from(document.querySelectorAll('[data-hansonhub-secret-field="1"]'))
        .map((el) =>
          el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
            ? el.value
            : el instanceof HTMLElement && el.isContentEditable
              ? (el.innerText || el.textContent || "").trim()
              : ""
        )
        .filter((v) => v.length >= 3);
      const redact = (raw: string): string => {
        let out = raw;
        for (const s of secrets) {
          if (s && out.includes(s)) out = out.split(s).join("[REDACTED]");
        }
        return out;
      };

      const lines: string[] = [];
      const nodes = Array.from(document.querySelectorAll(selectors)).slice(0, 80);
      for (const node of nodes) {
        if (node.getAttribute("data-hansonhub-secret-field") === "1") {
          lines.push(`- ${node.tagName.toLowerCase()}: [REDACTED]`);
          continue;
        }
        const tag = node.tagName.toLowerCase();
        const role = node.getAttribute("role");
        const rawLabel =
          node.getAttribute("aria-label") ??
          (node.textContent ?? "").replace(/\s+/g, " ").trim();
        const label = redact(rawLabel).slice(0, 80);
        const descriptor = role ? `${tag}[role=${role}]` : tag;
        lines.push(label ? `- ${descriptor}: ${label}` : `- ${descriptor}`);
      }
      return lines.join("\n");
    });
  } catch {
    return "";
  }
}

/**
 * Deterministically reset a tab to `about:blank` after a blocked navigation or JS redirect.
 * Retries briefly if Chromium is still tearing down an in-flight aborted redirect under CPU load.
 */
export async function resetPageToBlank(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await page.goto("about:blank", { waitUntil: "load", timeout: 5_000 });
      if (page.url() === "about:blank") {
        return;
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 60));
    }
  }
}

/**
 * Navigate a client's isolated tab to `url` with pre-flight policy verification,
 * live CDP redirect/frame interception, and post-load final-origin verification.
 */

export function toAuthObservationFacts(
  obs: AuthObservation,
  observedAt: string = new Date().toISOString(),
  accountMatched = false,
): AuthObservationFacts {
  const authRequired = obs.status === "needs_reauth";
  const identityVerified = accountMatched && obs.status === "authenticated";
  const pageReadable = obs.status !== "browser_stopped";
  return {
    pageReadable,
    authRequired,
    identityVerified,
    authStatus: obs.status,
    signalReason: obs.advisory?.signal_reason ?? null,
    observedAt,
  };
}

export async function observeAuthFacts(
  page: Page,
  lastHttpStatus: number | null,
  blockedRecords?: readonly BlockedRequestRecord[],
  softRedirectLanding?: string,
): Promise<AuthObservationFacts> {
  const obs = await observePageAuth(page, lastHttpStatus, blockedRecords, softRedirectLanding);
  return toAuthObservationFacts(obs);
}

/**
 * Non-secret check comparing an optional intended account hint (email/handle/merchant) against
 * explicit signed-in identity markers inside account-chrome containers on the same origin.
 * Never scans arbitrary body lists or tables, and returns only an enum so page text,
 * credentials, and raw emails are never surfaced or logged.
 */
export async function observeAccountIdentity(
  page: Page,
  expectedOrigin: string,
  expectedAccount: string,
): Promise<"match" | "mismatch" | "unknown"> {
  const trimmed = expectedAccount.trim();
  if (trimmed.length < 2 || page.isClosed()) return "unknown";
  return page.evaluate(({ origin, account }) => {
    if (location.origin !== origin) return "unknown" as const;
    const normalize = (value: string) => value.trim().toLowerCase();
    const visible = (element: Element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility === "visible";
    };
    const ACCOUNT_CHROME_SELECTOR =
      'header, nav, [role="banner"], [role="navigation"], [role="menu"], [aria-label*="account" i], [aria-label*="profile" i], [data-testid*="account" i], [data-testid*="user" i]';
    const DATA_TABLE_SELECTOR = 'table, tbody, [role="grid"], [role="table"]';
    const isAccountChrome = (element: Element) =>
      element.closest(ACCOUNT_CHROME_SELECTOR) !== null &&
      element.closest(DATA_TABLE_SELECTOR) === null;

    const target = normalize(account);
    const targetIsEmail = target.includes("@");
    const emailPattern = /^[^\s@]+@[^\s@]+$/;
    let hasIdentity = false;
    let otherIdentity = false;
    let hasSignedInMarker = false;

    const userMeta = document.querySelector('meta[name="user-login"][content]');
    const metaLogin = userMeta ? normalize(userMeta.getAttribute("content") ?? "") : "";
    if (metaLogin) {
      hasSignedInMarker = true;
      if (metaLogin === target) {
        hasIdentity = true;
      } else if (!targetIsEmail) {
        otherIdentity = true;
      }
    }

    const signOutCandidates = Array.from(document.querySelectorAll("a,button,[role=button]")).slice(0, 1000);
    for (const element of signOutCandidates) {
      if (!visible(element)) continue;
      const label = normalize(element.getAttribute("aria-label") ?? element.textContent ?? "");
      if (/^(sign out|log out|logout)$/.test(label)) {
        if (!(element instanceof HTMLAnchorElement)) {
          hasSignedInMarker = true;
        } else {
          try {
            if (new URL(element.href).origin === origin) hasSignedInMarker = true;
          } catch {
            // Ignore malformed hrefs.
          }
        }
        if (hasSignedInMarker) break;
      }
    }
    if (!hasSignedInMarker) return "unknown" as const;

    const chromeRoots = Array.from(document.querySelectorAll(ACCOUNT_CHROME_SELECTOR)).slice(0, 100);
    const seen = new Set<Element>();
    for (const root of chromeRoots) {
      if (root.closest(DATA_TABLE_SELECTOR) !== null) continue;
      const scoped = [
        root,
        ...Array.from(
          root.querySelectorAll("a,button,[role=button],[aria-label],span,[data-account-email],[data-email],[data-account-handle]"),
        ).slice(0, 400),
      ];
      for (const element of scoped) {
        if (seen.has(element) || !isAccountChrome(element) || !visible(element)) continue;
        seen.add(element);
        const label = normalize(element.getAttribute("aria-label") ?? element.textContent ?? "");
        if (label === target) hasIdentity = true;

        const emailAttr = element.getAttribute("data-account-email") ?? element.getAttribute("data-email");
        if (emailAttr) {
          const normalizedEmail = normalize(emailAttr);
          if (normalizedEmail === target) {
            hasIdentity = true;
          } else if (targetIsEmail && emailPattern.test(normalizedEmail)) {
            otherIdentity = true;
          }
        }

        const handleAttr = element.getAttribute("data-account-handle");
        if (handleAttr) {
          const normalizedHandle = normalize(handleAttr);
          if (normalizedHandle === target) {
            hasIdentity = true;
          } else if (!targetIsEmail && normalizedHandle) {
            otherIdentity = true;
          }
        }
      }
    }
    return hasIdentity && !otherIdentity ? ("match" as const) : otherIdentity && !hasIdentity ? ("mismatch" as const) : ("unknown" as const);
  }, { origin: expectedOrigin, account: trimmed }).catch(() => "unknown" as const);
}
