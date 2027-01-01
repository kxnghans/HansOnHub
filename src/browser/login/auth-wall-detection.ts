import jsQR from "jsqr";
import type { Page } from "playwright-core";
import type { AgentAuthBlockerPayload, QrChallengeMetadata } from "../../contracts";
import { build2faGuidance, type TwoFactorGuidanceResult } from "./blind-fill-diagnostics";
import {
  AUTH_METHOD_PATH_SOURCE,
  AUTH_METHOD_TEXT_SOURCE,
  AUTH_PASSWORD_INPUT_SELECTOR,
  AUTH_USERNAME_INPUT_SELECTOR,
  GENERIC_2FA_TEXT_SOURCE,
  OTP_INPUT_SELECTOR,
  PASSWORD_FALLBACK_BUTTON_TEXT_SOURCE,
  PUSH_CHALLENGE_PATH_SOURCE,
  PUSH_CHALLENGE_SELECTOR,
  PUSH_CHALLENGE_TEXT_SOURCE,
  PUSH_NUMBER_ELEMENT_SELECTOR,
  QR_CHALLENGE_SELECTOR,
  SPLIT_OTP_INPUT_SELECTOR,
  getTrustedAuthFrameRuleForChildOrigin,
  resolveTrustedAuthFrameWithOrigin,
  type AuthEvalTarget,
} from "./trusted-frames";

function isVettedQrUrl(parsedUrl: URL, pageOrigin: string): boolean {
  if (parsedUrl.protocol !== "https:" || parsedUrl.port !== "") return false;
  try {
    const parsedOrigin = new URL(pageOrigin);
    if (parsedOrigin.protocol !== "https:" || parsedOrigin.port !== "") return false;
    // Exact HTTPS origin match on default port.
    if (parsedUrl.origin === parsedOrigin.origin) return true;
    // Direct single-label subdomain on default HTTPS port only (e.g. auth.app.example for app.example).
    const targetHost = parsedUrl.hostname.toLowerCase();
    const pageHost = parsedOrigin.hostname.toLowerCase();
    const suffix = `.${pageHost}`;
    if (pageHost.includes(".") && targetHost.endsWith(suffix)) {
      const subLabel = targetHost.slice(0, targetHost.length - suffix.length);
      if (subLabel.length > 0 && !subLabel.includes(".")) return true;
    }
  } catch {
    // Ignore malformed pageOrigin.
  }
  return false;
}

/**
 * Classify a QR sign-in payload without ever blocking unvetted links.
 * Only exact HTTPS origins or single-label direct HTTPS subdomains on default port are Vetted;
 * HTTP, non-default ports, deeper subdomains, and third-party hosts stay visibly `unvetted`.
 */
export function classifyQrPayload(
  rawPayload: string | null | undefined,
  pageOrigin: string,
): QrChallengeMetadata {
  const trimmed = rawPayload?.trim() ?? "";
  if (trimmed) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "https:" || parsed.protocol === "http:") {
        const destinationHost = parsed.hostname.toLowerCase();
        const vetted = isVettedQrUrl(parsed, pageOrigin);
        return {
          qr_kind: "url",
          qr_payload_url: trimmed,
          qr_trust: vetted ? "vetted" : "unvetted",
          destination_host: destinationHost,
        };
      }
    } catch {
      // Non-URL payloads are classified as opaque QR tokens.
    }
  }
  return {
    qr_kind: "opaque",
    qr_payload_url: null,
    qr_trust: "unvetted",
    destination_host: null,
  };
}

export interface DetectedAuthWall {
  originMatches: boolean;
  blocker:
    | "captcha_required"
    | "passkey_required"
    | "qr_required"
    | "push_approval_required"
    | "otp_required"
    | null;
  qrRawPayload: string | null;
  qrDataUrl?: string | null;
  pushNumber?: string | null;
  hasUsername: boolean;
  hasPassword: boolean;
  hasOtp: boolean;
  otpMethod?: "authenticator" | "email" | "sms" | "unknown";
  hasNextOrSubmit: boolean;
  /** True when the page is an IdP account chooser (e.g. Google /v3/signin/accountchooser). */
  hasAccountChooser?: boolean;
  /** Visible federated SSO triggers (e.g. "Continue with Google"). */
  ssoOptions?: string[];
  /** True when a Passkey prompt also offers a visible "Try another way" / password fallback. */
  hasPasskeyFallback?: boolean;
  availableAuthOptions?: AgentAuthBlockerPayload["available_auth_options"];
  /** True when a detected QR was suppressed (sensitive provisioning or unclassified image). */
  qrSuppressed?: boolean;
  /** Reason a detected QR image/payload was withheld locally from remote challenge export. */
  qrSuppressionReason?: "sensitive_provisioning" | "unclassified";
  /** True when the IdP explicitly rejected automated/headless sign-in (e.g. Google /v3/signin/rejected). */
  hasHeadlessRejection?: boolean;
  /** True when the settled URL/copy is still on a 2FA/verification challenge selector route (e.g. /account/challenge/challenge-selector). */
  hasChallengeRoute?: boolean;
  /** True when the page is a 2FA method-selection menu ("Choose how you want to sign in") rather than an active push/OTP prompt. */
  isChallengeSelectionPage?: boolean;
  /** Redacted, enum-only auth rejection category detected on the wall (zero raw DOM text). */
  authErrorCode?: "identity_verification_failed" | "invalid_credentials" | "rate_limited" | null;
  /** True when the page is a 2FA / authenticator setup or enrollment screen. */
  isTwoFactorEnrollment?: boolean;
  /** True when visible copy indicates a previous OTP / verification code was rejected or expired. */
  otpCodeRejected?: boolean;
  /** Remaining seconds in the current 30-second TOTP window for authenticator/enrollment walls. */
  totpRolloverSecondsRemaining?: number;
  /** Structured non-secret 2FA operator/agent guidance derived from wall signals. */
  twoFactorGuidance?: TwoFactorGuidanceResult;
}

const SENSITIVE_QR_PAYLOAD_PATTERN =
  /^(?:otpauth(?:-migration)?:|fido:|webauthn:|passkey\b)|[?&](?:secret|seed|private[_-]?key|recovery[_-]?key)=/i;
const SENSITIVE_QR_CONTEXT_PATTERN =
  /\b(?:authenticator(?:\s+app)?|two[\s-]?factor|2fa|totp|mfa|recovery\s+key|backup\s+code|enroll(?:ment)?|setup\s+key|secret\s+key)\b/i;
const SAFE_SIGN_IN_QR_SCHEME_PATTERN = /^(?:signin|login|auth|sso|device-auth):\/\/\S+$/i;

/** Return true if a QR payload or page context indicates a sensitive TOTP/seed/FIDO provisioning QR. */
export function isSensitiveProvisioningQr(
  payload: string | null | undefined,
  pageContextText?: string | null,
): boolean {
  if (payload && SENSITIVE_QR_PAYLOAD_PATTERN.test(payload.trim())) {
    return true;
  }
  if (pageContextText && SENSITIVE_QR_CONTEXT_PATTERN.test(pageContextText)) {
    return true;
  }
  return false;
}

/**
 * Fail-closed QR image safety classifier: return true ONLY when a QR challenge has a
 * locally decoded non-empty payload that positively matches a sign-in/auth URL or scheme
 * (never null/empty, never otpauth/FIDO/passkey/opaque blobs, and never provisioning/2FA context).
 */
export function isVerifiedSignInQr(
  payload: string | null | undefined,
  pageContextText?: string | null,
): boolean {
  if (typeof payload !== "string") {
    return false;
  }
  const trimmed = payload.trim();
  if (trimmed.length === 0) {
    return false;
  }
  if (isSensitiveProvisioningQr(trimmed, pageContextText)) {
    return false;
  }
  if (trimmed.toLowerCase().startsWith("https://")) {
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === "https:" && parsed.hostname.length > 0;
    } catch {
      return false;
    }
  }
  return SAFE_SIGN_IN_QR_SCHEME_PATTERN.test(trimmed);
}

/** Decode a QR payload strictly on the local host from bounded RGBA pixel data. */
export function decodeQrFromRgba(
  rgba: Uint8ClampedArray | number[],
  width: number,
  height: number,
): string | null {
  if (width <= 0 || height <= 0 || width > 512 || height > 512) return null;
  const expected = width * height * 4;
  if (rgba.length !== expected) return null;
  try {
    const buffer = rgba instanceof Uint8ClampedArray ? rgba : Uint8ClampedArray.from(rgba);
    const decoded = jsQR(buffer, width, height);
    const value = decoded?.data?.trim();
    return value ? value : null;
  } catch {
    return null;
  }
}

/**
 * Smart heuristic detector for login walls, two-step Next -> Password flows,
 * account choosers, SSO triggers, Passkey fallbacks, OTP inputs, CAPTCHA,
 * Push approval, and QR sign-in challenges (with local pixel-level QR decoding).
 */
async function detectAuthWallOnTarget(
  target: AuthEvalTarget,
  expectedOrigin: string,
): Promise<DetectedAuthWall> {
  const authFrameRule = getTrustedAuthFrameRuleForChildOrigin(expectedOrigin);
  const raw = await target.evaluate(
    ({
      origin,
      otpSel,
      splitOtpSel,
      twoFactorTextSource,
      methodPathSource,
      methodTextSource,
      passwordFallbackSource,
      qrSel,
      pushSel,
      pushTextSource,
      pushPathSource,
      pushNumberSel,
      userSel,
      passSel,
    }: {
      origin: string;
      otpSel: string;
      splitOtpSel: string;
      twoFactorTextSource: string;
      methodPathSource: string;
      methodTextSource: string;
      passwordFallbackSource: string;
      qrSel: string;
      pushSel: string;
      pushTextSource: string;
      pushPathSource: string;
      pushNumberSel: string;
      userSel: string;
      passSel: string;
    }): DetectedAuthWall & {
      qrPixels?: { width: number; height: number; data: number[] } | null;
      bodyTextSample?: string;
    } => {
      const isVisible = (el: Element | null): el is HTMLElement => {
        if (!(el instanceof HTMLElement)) return false;
        if (!el.getClientRects().length) return false;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 1 || rect.height <= 1) return false;
        let cur: Element | null = el;
        while (cur && cur instanceof HTMLElement) {
          if (cur.hidden || cur.getAttribute("aria-hidden") === "true") return false;
          const style = getComputedStyle(cur);
          if (
            style.visibility === "hidden" ||
            style.display === "none" ||
            Number(style.opacity || "1") <= 0.01
          ) {
            return false;
          }
          if (
            cur !== el &&
            (style.overflow === "hidden" || style.overflowY === "hidden" || style.overflow === "clip")
          ) {
            const cRect = cur.getBoundingClientRect();
            if (cRect.height <= 1 || cRect.width <= 1) return false;
          }
          cur = cur.parentElement;
        }
        return true;
      };

      if (document.location.origin !== origin) {
        return {
          originMatches: false,
          blocker: null,
          qrRawPayload: null,
          hasUsername: false,
          hasPassword: false,
          hasOtp: false,
          hasNextOrSubmit: false,
        };
      }

      const bodyText = (document.body?.innerText ?? "").slice(0, 4000);
      const cfChallengeText =
        /\b(?:performing security verification|your browser does not support the security verification|checking if the site connection is secure|verify you are human|(?:complete|pass|solve)\s+(?:the\s+)?(?:turnstile|captcha|human)\s+(?:verification|challenge))\b/i.test(
          bodyText,
        ) ||
        (/just a moment/i.test(document.title) &&
          /(?:__cf_chl_rt_tk=|\/cdn-cgi\/challenge-platform)/i.test(document.location.href));
      const hcaptchaText = /\babout hcaptcha\b/i.test(bodyText);

      const isVisibleCaptchaWidget = (el: Element | null): boolean => {
        if (!isVisible(el)) return false;
        const rect = el.getBoundingClientRect();
        if (el instanceof HTMLIFrameElement) {
          // Ignore 0px / 1px invisible background recaptcha/turnstile telemetry iframes when a usable form exists;
          // real visible challenge iframes (checkboxes, modals, interstitials) are always >= 24x24px.
          return rect.width >= 24 && rect.height >= 24;
        }
        // Explicit visible CAPTCHA containers ([data-sitekey], #captchaimg, .cf-turnstile, .h-captcha, .g-recaptcha)
        // count whenever rendered with non-zero dimensions.
        return rect.width > 0 && rect.height > 0;
      };

      const hasCaptcha =
        cfChallengeText ||
        hcaptchaText ||
        Array.from(
          document.querySelectorAll(
            'iframe[src*="captcha" i],iframe[src*="turnstile" i],iframe[src*="challenges.cloudflare.com" i],iframe[src*="hcaptcha" i],iframe[src*="recaptcha" i],iframe[title*="hcaptcha" i],iframe[title*="recaptcha" i],[data-sitekey],#captchaimg,#challenge-running,#cf-challenge-running,.cf-turnstile,.h-captcha,.g-recaptcha',
          ),
        ).some(isVisibleCaptchaWidget);

      const hasPasskeyInput = Array.from(
        document.querySelectorAll('input[autocomplete~="webauthn" i],[data-webauthn]'),
      ).some((el) => {
        if (!isVisible(el)) return false;
        if (el.hasAttribute("data-webauthn")) return true;
        // Conditional WebAuthn mediation on an ordinary email/username/password input (e.g. Google's
        // `autocomplete="username webauthn"` or `current-password webauthn`) is optional autofill,
        // not a mandatory passkey wall.
        if (el instanceof HTMLInputElement) {
          const tokens = (el.getAttribute("autocomplete") ?? "").toLowerCase().split(/\s+/);
          const isConditionalCredentialField =
            el.type === "email" ||
            el.type === "password" ||
            tokens.includes("username") ||
            tokens.includes("email") ||
            tokens.includes("current-password");
          if (isConditionalCredentialField && !el.disabled && !el.readOnly) {
            return false;
          }
        }
        return true;
      });
      const hasPasskeyButton = Array.from(
        document.querySelectorAll('button,a,[role="button"],input[type="submit"],input[type="button"]'),
      ).some((el) => {
        if (!isVisible(el) || el.matches(':disabled,[aria-disabled="true"]')) return false;
        const rawText =
          el instanceof HTMLInputElement ? (el.value || el.getAttribute("aria-label") || "") : (el.getAttribute("aria-label") || el.textContent || "");
        const label = rawText.replace(/\s+/g, " ").trim();
        return /^(?:use|verify(?:\s+with)?|sign\s+in\s+with|authenticate(?:\s+with)?)\s+(?:a\s+|your\s+)?(?:security\s+key|passkey|hardware\s+key)$/i.test(
          label,
        );
      });
      const hasWebauthnRouteHint =
        /\/webauthn(?:\/|$)/i.test(document.location.pathname) &&
        /\b(?:security\s+key|passkey|webauthn)\b/i.test(bodyText);
      const hasPasskey = hasPasskeyInput || hasPasskeyButton || hasWebauthnRouteHint;

      const passwordFallbackRe = new RegExp(`^(?:${passwordFallbackSource})$`, "i");
      const availableAuthOptions: NonNullable<AgentAuthBlockerPayload["available_auth_options"]> = [];
      if (!hasCaptcha) {
        const choices = new Set<NonNullable<AgentAuthBlockerPayload["available_auth_options"]>[number]>();
        for (const el of Array.from(document.querySelectorAll('button,a,[role="button"],[role="link"]')).slice(0, 500)) {
          if (!isVisible(el) || el.matches(':disabled,[aria-disabled="true"]')) continue;
          const text = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
          if (/^try signing in another way$/i.test(text)) choices.add("try_signing_in_another_way");
          else if (/^(try another way|other ways to sign in)$/i.test(text)) choices.add("try_another_way");
          else if (
            el.id === "continue-password" ||
            /^(use (?:your )?password(?: instead)?)$/i.test(text) ||
            passwordFallbackRe.test(text)
          ) {
            choices.add("use_password");
          } else if (/^(?:email (?:me )?a code|get a code at .+@.+)$/i.test(text) || /^email\b.*get a code/i.test(text)) {
            choices.add("email_code");
          } else if (/^(?:send (?:an? )?sms(?: code)?|text message\b.*)$/i.test(text)) {
            choices.add("send_sms");
          }
        }
        availableAuthOptions.push(...choices);
      }
      const hasPasskeyFallback = hasPasskey && availableAuthOptions.some(option =>
        option === "try_another_way" || option === "try_signing_in_another_way" || option === "use_password"
      );

      const qrEl = Array.from(document.querySelectorAll(qrSel)).find(isVisible);
      const qrRawPayload = qrEl
        ? qrEl.getAttribute("data-qr-url") ||
          qrEl.getAttribute("data-qr-payload") ||
          qrEl.closest("a")?.getAttribute("href") ||
          null
        : null;
      let qrDataUrl: string | null = null;
      let qrPixels: { width: number; height: number; data: number[] } | null = null;
      if (qrEl) {
        try {
          if (qrEl instanceof HTMLCanvasElement) {
            const url = qrEl.toDataURL("image/png");
            if (url.length <= 65536) qrDataUrl = url;
            if (!qrRawPayload && qrEl.width > 0 && qrEl.height > 0 && qrEl.width <= 512 && qrEl.height <= 512) {
              const ctx = qrEl.getContext("2d");
              if (ctx) {
                const imgData = ctx.getImageData(0, 0, qrEl.width, qrEl.height);
                qrPixels = { width: qrEl.width, height: qrEl.height, data: Array.from(imgData.data) };
              }
            }
          } else if (qrEl instanceof HTMLImageElement) {
            if (qrEl.src.startsWith("data:image/") && qrEl.src.length <= 65536) {
              qrDataUrl = qrEl.src;
            }
            if (!qrRawPayload && qrEl.complete && qrEl.naturalWidth > 0 && qrEl.naturalHeight > 0) {
              const w = Math.min(qrEl.naturalWidth, 512);
              const h = Math.min(qrEl.naturalHeight, 512);
              const offscreen = document.createElement("canvas");
              offscreen.width = w;
              offscreen.height = h;
              const ctx = offscreen.getContext("2d");
              if (ctx) {
                ctx.drawImage(qrEl, 0, 0, w, h);
                const imgData = ctx.getImageData(0, 0, w, h);
                qrPixels = { width: w, height: h, data: Array.from(imgData.data) };
              }
            }
          }
        } catch {
          // Ignore tainted canvas errors cleanly.
        }
      }

      const isChallengeSelectionPage =
        new RegExp(methodPathSource, "i").test(document.location.pathname) ||
        new RegExp(methodTextSource, "i").test(bodyText);

      const pushEl = Array.from(document.querySelectorAll(pushSel)).find(isVisible);
      const hasPush = !isChallengeSelectionPage && (
        Boolean(pushEl) ||
        new RegExp(pushPathSource, "i").test(document.location.pathname) ||
        new RegExp(pushTextSource, "i").test(bodyText));
      let pushNumber: string | null = null;
      if (hasPush) {
        const attrNum =
          pushEl?.getAttribute("data-push-number") ?? pushEl?.getAttribute("data-challenge-number") ?? null;
        if (attrNum && /^\d{1,4}$/.test(attrNum.trim())) {
          pushNumber = attrNum.trim();
        } else {
          const sampEl = Array.from(document.querySelectorAll(pushNumberSel)).find(
            (el) => isVisible(el) && /^\d{1,3}$/.test((el.textContent ?? "").trim()),
          );
          if (sampEl) {
            pushNumber = (sampEl.textContent ?? "").trim();
          } else {
            const matchNum =
              /(?:tap|enter|match|number)\s+(?:the\s+number\s+)?(\d{1,3})\b/i.exec(bodyText) ??
              /\n(\d{1,3})\n\s*check\s+your\s+(?:device|phone)/i.exec(bodyText);
            if (matchNum?.[1]) pushNumber = matchNum[1];
          }
        }
      }

      const hasSplitOtpInputs = Array.from(document.querySelectorAll(splitOtpSel)).some(
        (el) => isVisible(el) && el instanceof HTMLInputElement && !el.disabled && !el.readOnly,
      );
      const hasTwoFactorText = new RegExp(twoFactorTextSource, "i").test(bodyText);

      const hasOtp =
        hasSplitOtpInputs ||
        Array.from(document.querySelectorAll(otpSel)).some(
          (el) => isVisible(el) && el instanceof HTMLInputElement && !el.disabled && !el.readOnly,
        );

      const hasUsername = Array.from(document.querySelectorAll(userSel)).some(
        (el) => isVisible(el) && el instanceof HTMLInputElement && !el.disabled && !el.readOnly,
      );

      const hasPassword = Array.from(document.querySelectorAll(passSel)).some(
        (el) => isVisible(el) && el instanceof HTMLInputElement && !el.disabled && !el.readOnly,
      );

      const hasAccountChooser =
        /accountchooser/i.test(document.location.pathname) ||
        Array.from(document.querySelectorAll("[data-identifier],[data-email],[data-authuser]")).some(isVisible);

      const ssoOptions: string[] = [];
      const seenSso = new Set<string>();
      for (const el of Array.from(document.querySelectorAll('button,a,[role="button"],[role="link"]'))) {
        if (!isVisible(el)) continue;
        const label = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim();
        if (
          label.length > 0 &&
          label.length <= 48 &&
          /^(continue|sign in|log in)\s+with\s+(google|microsoft|github|apple|sso|okta|entra)/i.test(label) &&
          !seenSso.has(label.toLowerCase())
        ) {
          seenSso.add(label.toLowerCase());
          ssoOptions.push(label);
          if (ssoOptions.length >= 6) break;
        }
      }

      const hasNextOrSubmit = Array.from(
        document.querySelectorAll('#sign-in,button[type="submit"],input[type="submit"],button'),
      ).some((el) => {
        if (!isVisible(el)) return false;
        if (el.matches(":disabled")) return false;
        if (el.id === "sign-in") return true;
        if (el instanceof HTMLInputElement && el.type === "submit") return true;
        if (el instanceof HTMLButtonElement && el.type === "submit") return true;
        const text = (el.textContent ?? "").trim();
        return /^(next|continue|sign in|log in|verify|submit)$/i.test(text);
      });

      const hasIdentityVerificationFailure =
        /\b(?:failed to verify your identity|unable to verify your identity|cannot sign in at this time)\b/i.test(
          bodyText,
        );
      const hasInvalidCredentialsError =
        /\b(?:incorrect (?:email|username|password)|invalid (?:email|username|password|credentials)|wrong password|email or password is incorrect|your apple id or password was incorrect)\b/i.test(
          bodyText,
        );
      const hasRateLimitError =
        /\b(?:too many (?:attempts|requests|tries)|temporarily locked|try again later|rate limit)\b/i.test(
          bodyText,
        );
      const authErrorCode: DetectedAuthWall["authErrorCode"] = hasRateLimitError
        ? "rate_limited"
        : hasIdentityVerificationFailure
          ? "identity_verification_failed"
          : hasInvalidCredentialsError
            ? "invalid_credentials"
            : null;

      const hasHeadlessRejection =
        /\/signin\/rejected\b/i.test(document.location.pathname) ||
        /this browser or app may not be secure/i.test(bodyText) ||
        /your browser does not support the security verification/i.test(bodyText) ||
        hasIdentityVerificationFailure;

      const hasChallengeRoute =
        /\/(?:account\/)?challenge(?:\/|$)|\/(?:mfa|2fa)(?:\/|$)/i.test(document.location.pathname) ||
        /\b(?:select a verification method|choose how (?:you want )?to verify|choose a way to sign in|verify your identity)\b/i.test(
          bodyText,
        );
      const isTwoFactorEnrollment =
        /\b(?:set\s+up|setup|enroll(?:ment)?|enable|configure|link)\s+(?:your\s+|an?\s+)?(?:two[\s-]?factor|2fa|mfa|totp|authenticator(?:\s+app)?)\b/i.test(
          bodyText,
        ) ||
        /\b(?:save\s+(?:your\s+|these\s+)?(?:recovery|backup)\s+codes|manual\s+(?:entry|setup)\s+key|scan\s+(?:this\s+|the\s+)?qr\s+code\s+with\s+(?:your\s+)?authenticator)\b/i.test(
          bodyText,
        );
      const otpCodeRejected =
        /\b(?:(?:invalid|incorrect|wrong|expired)\s+(?:verification\s+|security\s+|one-time\s+|otp\s+|2fa\s+|authenticator\s+)?code|code\s+(?:is\s+)?(?:invalid|incorrect|expired|wrong))\b/i.test(
          bodyText,
        );

      // Classify locally. Multiple channels (e.g. a method picker) are ambiguous.
      const channels = [
        /\b(?:authenticator app|authentication app|google authenticator|apple passwords|totp)\b/i.test(bodyText) && "authenticator",
        /\b(?:sms|text message|texted|sent (?:a |the )?code to your phone)\b/i.test(bodyText) && "sms",
        /\b(?:check your (?:e-?mail|inbox)|e-?mailed|sent (?:a |the )?(?:verification )?code to your e-?mail|e-?mail code)\b/i.test(bodyText) && "email",
      ] as const;
      const methods = channels.filter(method => method !== false);
      const otpMethod = methods.length === 1 ? methods[0] : "unknown" as const;

      const hasAuthRoute =
        hasChallengeRoute ||
        /\/(?:login|signin|sign-in|auth|oauth|verify|webauthn|sudo|checkpoint)(?:\/|$)/i.test(
          document.location.pathname,
        );
      const isOtpWall =
        (hasOtp && !hasPassword) ||
        (!isChallengeSelectionPage && !hasPassword && !hasUsername && hasTwoFactorText && hasAuthRoute);

      const isExplicitQrChallenge = Boolean(
        qrEl &&
          (qrEl.hasAttribute("data-qr-url") ||
            qrEl.hasAttribute("data-qr-payload") ||
            qrEl.hasAttribute("data-qr") ||
            qrEl.hasAttribute("data-qr-code") ||
            (!hasUsername && !hasPassword)),
      );

      const blocker = hasCaptcha
        ? "captcha_required"
        : hasPasskey && !hasPassword
          ? "passkey_required"
          : isExplicitQrChallenge
            ? "qr_required"
            : hasPush
              ? "push_approval_required"
              : isOtpWall
                ? "otp_required"
                : null;

      const qrContextSample = [
        document.title,
        qrEl?.getAttribute("aria-label") ?? "",
        qrEl?.getAttribute("alt") ?? "",
        bodyText,
      ]
        .filter(Boolean)
        .join(" ");

      return {
        originMatches: true,
        blocker,
        qrRawPayload,
        qrDataUrl,
        qrPixels,
        bodyTextSample: qrContextSample,
        pushNumber,
        hasUsername,
        hasPassword,
        hasOtp: hasOtp || isOtpWall,
        otpMethod,
        hasNextOrSubmit,
        hasAccountChooser,
        ssoOptions,
        hasPasskeyFallback,
        availableAuthOptions,
        hasHeadlessRejection,
        hasChallengeRoute,
        isChallengeSelectionPage: isChallengeSelectionPage && !blocker,
        authErrorCode,
        isTwoFactorEnrollment,
        otpCodeRejected,
      };
    },
    {
      origin: expectedOrigin,
      otpSel: OTP_INPUT_SELECTOR,
      splitOtpSel: SPLIT_OTP_INPUT_SELECTOR,
      twoFactorTextSource: authFrameRule?.authContext2faTextSource ?? GENERIC_2FA_TEXT_SOURCE,
      methodPathSource: AUTH_METHOD_PATH_SOURCE,
      methodTextSource: AUTH_METHOD_TEXT_SOURCE,
      passwordFallbackSource: PASSWORD_FALLBACK_BUTTON_TEXT_SOURCE,
      qrSel: QR_CHALLENGE_SELECTOR,
      pushSel: PUSH_CHALLENGE_SELECTOR,
      pushTextSource: PUSH_CHALLENGE_TEXT_SOURCE,
      pushPathSource: PUSH_CHALLENGE_PATH_SOURCE,
      pushNumberSel: PUSH_NUMBER_ELEMENT_SELECTOR,
      userSel: AUTH_USERNAME_INPUT_SELECTOR,
      passSel: AUTH_PASSWORD_INPUT_SELECTOR,
    },
  );

  // Pixel-level local QR decode fallback when DOM attributes lacked a URL/payload.
  let decodedQrPayload = raw.qrRawPayload;
  let capturedQrDataUrl = raw.qrDataUrl ?? null;
  if (!decodedQrPayload && raw.qrPixels) {
    decodedQrPayload = decodeQrFromRgba(raw.qrPixels.data, raw.qrPixels.width, raw.qrPixels.height);
  }

  // Fallback for cross-origin <img>, <svg>, or container QR elements where in-page canvas
  // readback threw a CORS SecurityError or yielded no image: screenshot via Playwright (bypasses
  // CORS taint) and rasterize the same-origin data URL to decode locally and produce a crisp PNG.
  if (
    raw.blocker === "qr_required" &&
    (!capturedQrDataUrl || !decodedQrPayload) &&
    typeof target.locator === "function"
  ) {
    try {
      const qrLocator = target.locator(QR_CHALLENGE_SELECTOR);
      const matchCount = Math.min(await qrLocator.count().catch(() => 0), 8);
      for (let idx = 0; idx < matchCount; idx += 1) {
        const candidate = qrLocator.nth(idx);
        const visible = await candidate.isVisible().catch(() => false);
        if (!visible) continue;
        const shotBuf = await candidate.screenshot({ type: "png", timeout: 2500 }).catch(() => null);
        if (!shotBuf || shotBuf.length === 0) break;
        const rawShotDataUrl = `data:image/png;base64,${shotBuf.toString("base64")}`;
        const rasterized = await target
          .evaluate(async (srcUrl: string) => {
            try {
              const img = new Image();
              await new Promise<void>((resolve, reject) => {
                img.onload = () => resolve();
                img.onerror = () => reject(new Error("qr_image_load_failed"));
                img.src = srcUrl;
              });
              const maxDim = 320;
              const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
              const w = Math.max(1, Math.round((img.naturalWidth || maxDim) * scale));
              const h = Math.max(1, Math.round((img.naturalHeight || maxDim) * scale));
              const canvas = document.createElement("canvas");
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext("2d");
              if (!ctx) return null;
              ctx.fillStyle = "#ffffff";
              ctx.fillRect(0, 0, w, h);
              ctx.drawImage(img, 0, 0, w, h);
              const imgData = ctx.getImageData(0, 0, w, h);
              const compactUrl = canvas.toDataURL("image/png");
              return {
                width: w,
                height: h,
                data: Array.from(imgData.data),
                dataUrl: compactUrl.length <= 65536 ? compactUrl : null,
              };
            } catch {
              return null;
            }
          }, rawShotDataUrl)
          .catch(() => null);
        if (rasterized) {
          if (!decodedQrPayload) {
            decodedQrPayload = decodeQrFromRgba(rasterized.data, rasterized.width, rasterized.height);
          }
          if (!capturedQrDataUrl && rasterized.dataUrl) {
            capturedQrDataUrl = rasterized.dataUrl;
          }
        }
        break;
      }
    } catch {
      // Best-effort QR screenshot fallback; never fail auth wall detection.
    }
  }

  // Fail closed: suppress TOTP/2FA provisioning QR images AND any undecoded/unclassified QR
  // images that lack positive local classification as a safe sign-in QR.
  const qrSensitive =
    raw.blocker === "qr_required" && isSensitiveProvisioningQr(decodedQrPayload, raw.bodyTextSample);
  const qrVerifiedSignIn =
    raw.blocker === "qr_required" && isVerifiedSignInQr(decodedQrPayload, raw.bodyTextSample);
  const qrSuppressed = raw.blocker === "qr_required" && (qrSensitive || !qrVerifiedSignIn);
  const qrSuppressionReason: DetectedAuthWall["qrSuppressionReason"] = qrSuppressed
    ? qrSensitive
      ? "sensitive_provisioning"
      : "unclassified"
    : undefined;

  const isTwoFactorEnrollment =
    Boolean(raw.isTwoFactorEnrollment) || qrSuppressionReason === "sensitive_provisioning";
  const otpCodeRejected = Boolean(raw.otpCodeRejected);
  const needsTotpGuidance =
    isTwoFactorEnrollment ||
    (raw.blocker === "otp_required" && (raw.otpMethod === "authenticator" || otpCodeRejected));
  const totpRolloverSecondsRemaining =
    isTwoFactorEnrollment || (raw.blocker === "otp_required" && raw.otpMethod === "authenticator")
      ? 30 - (Math.floor(Date.now() / 1000) % 30)
      : undefined;
  const twoFactorGuidance = needsTotpGuidance
    ? build2faGuidance({
        method:
          raw.otpMethod === "sms"
            ? "sms"
            : raw.otpMethod === "email"
              ? "email"
              : "totp",
        ...(totpRolloverSecondsRemaining !== undefined
          ? { rolloverSecondsRemaining: totpRolloverSecondsRemaining }
          : {}),
        ...(otpCodeRejected ? { previousCodeRejected: true } : {}),
        ...(isTwoFactorEnrollment ? { isEnrollmentScreen: true } : {}),
      })
    : undefined;

  return {
    originMatches: raw.originMatches,
    blocker: raw.blocker,
    qrRawPayload: qrSuppressed ? null : decodedQrPayload,
    qrDataUrl: qrSuppressed ? null : capturedQrDataUrl,
    qrSuppressed,
    ...(qrSuppressionReason ? { qrSuppressionReason } : {}),
    pushNumber: raw.pushNumber,
    hasUsername: raw.hasUsername,
    hasPassword: raw.hasPassword,
    hasOtp: raw.hasOtp,
    otpMethod: raw.otpMethod,
    hasNextOrSubmit: raw.hasNextOrSubmit,
    hasAccountChooser: raw.hasAccountChooser,
    ssoOptions: raw.ssoOptions,
    hasPasskeyFallback: raw.hasPasskeyFallback,
    availableAuthOptions: raw.availableAuthOptions,
    hasHeadlessRejection: raw.hasHeadlessRejection,
    hasChallengeRoute: raw.hasChallengeRoute,
    isChallengeSelectionPage: raw.isChallengeSelectionPage,
    authErrorCode: raw.authErrorCode ?? null,
    ...(isTwoFactorEnrollment ? { isTwoFactorEnrollment: true } : {}),
    ...(otpCodeRejected ? { otpCodeRejected: true } : {}),
    ...(totpRolloverSecondsRemaining !== undefined ? { totpRolloverSecondsRemaining } : {}),
    ...(twoFactorGuidance ? { twoFactorGuidance } : {}),
  };
}

/**
 * Smart heuristic detector for login walls, two-step Next -> Password flows,
 * trusted first-party auth iframes (e.g. Apple `idmsa.apple.com`), account choosers,
 * SSO triggers, Passkey fallbacks, OTP/2FA inputs, CAPTCHA, Push approval, and QR challenges.
 */
export async function detectAuthWallHeuristics(
  page: Page,
  expectedOrigin: string,
  options?: { requiredChildOrigin?: string; topLevelOnly?: boolean },
): Promise<DetectedAuthWall> {
  const top = await detectAuthWallOnTarget(page, expectedOrigin);
  if (!top.originMatches || options?.topLevelOnly) return top;
  if (options?.requiredChildOrigin) {
    const authFrame = resolveTrustedAuthFrameWithOrigin(page, expectedOrigin, options.requiredChildOrigin);
    if (!authFrame) {
      return {
        originMatches: true,
        blocker: null,
        qrRawPayload: null,
        hasUsername: false,
        hasPassword: false,
        hasOtp: false,
        hasNextOrSubmit: false,
      };
    }
    const frameWall = await detectAuthWallOnTarget(authFrame.frame, authFrame.origin).catch(() => null);
    if (!frameWall || !frameWall.originMatches) {
      return {
        originMatches: true,
        blocker: null,
        qrRawPayload: null,
        hasUsername: false,
        hasPassword: false,
        hasOtp: false,
        hasNextOrSubmit: false,
      };
    }
    return frameWall;
  }
  if (
    top.blocker ||
    top.hasUsername ||
    top.hasPassword ||
    top.hasOtp ||
    top.isChallengeSelectionPage ||
    top.hasAccountChooser
  ) {
    return top;
  }
  const authFrame = resolveTrustedAuthFrameWithOrigin(page, expectedOrigin);
  if (!authFrame) return top;
  const frameWall = await detectAuthWallOnTarget(authFrame.frame, authFrame.origin).catch(() => null);
  if (!frameWall || !frameWall.originMatches) return top;
  if (
    frameWall.blocker ||
    frameWall.hasUsername ||
    frameWall.hasPassword ||
    frameWall.hasOtp ||
    frameWall.isChallengeSelectionPage ||
    frameWall.hasAccountChooser ||
    frameWall.ssoOptions?.length ||
    frameWall.availableAuthOptions?.length
  ) {
    return frameWall;
  }
  return top;
}

