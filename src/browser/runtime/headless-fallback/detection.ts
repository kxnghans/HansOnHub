import type { Page } from "playwright-core";
import type { NavigateResult, VisibilityEvidenceCategory } from "../../../contracts";
import type { OwnedClientTab } from "../../tab-manager";
import type { RuntimeHeadlessFallbackHost } from "./types";

/** Categories for which a visible session is a useful, non-evasive next step. */
export const VISIBLE_SESSION_CATEGORIES: ReadonlySet<VisibilityEvidenceCategory> = new Set([
  "browser_rejected",
  "human_verification",
]);

/**
 * Classify destination-side evidence on a page into one bounded category. Site-independent:
 * it looks at fixed structural cues (OTP input, passkey route, rejection route/text, visible
 * CAPTCHA widgets, HTTP 429) rather than a provider allowlist. It never reads or returns page text.
 */
export async function classifyVisibilityEvidence(
  page: Page,
  hints?: { httpStatus?: number | null; title?: string; url?: string },
): Promise<VisibilityEvidenceCategory | null> {
  const status = hints?.httpStatus ?? null;
  try {
    const observed = await page.evaluate(() => {
      if (document.querySelector('input[autocomplete~="one-time-code" i]')) return "otp_required" as const;
      const fullText = document.body?.innerText ?? "";
      const bodyText = fullText.slice(0, 2000);
      // Block/interstitial pages are short; generic wording on long pages is ordinary content.
      const short = fullText.length < 1500;
      const path = document.location.pathname;
      if (
        /\/challenge\/pk\b|\/webauthn\b/i.test(path) ||
        /complete sign-in using your passkey/i.test(bodyText) ||
        (short && /use your passkey|insert your security key|touch your security key/i.test(bodyText))
      ) return "passkey_required" as const;
      if (
        /\/signin\/rejected\b/i.test(path) ||
        /this browser or app may not be secure|your browser does not support the security verification/i.test(bodyText) ||
        (short && /(?:unsupported|outdated) browser|browser (?:is not|isn['’]t) supported|update your browser|browser requirements/i.test(bodyText))
      ) return "browser_rejected" as const;
      const rendered = (el: Element): boolean => {
        const htmlEl = el as HTMLElement;
        if (htmlEl.hidden || htmlEl.getAttribute("aria-hidden") === "true") return false;
        const style = window.getComputedStyle(htmlEl);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
        const rect = htmlEl.getBoundingClientRect();
        return rect.width > 1 && rect.height > 1;
      };
      const captcha = Array.from(
        document.querySelectorAll(
          'iframe[src*="captcha" i],iframe[src*="turnstile" i],iframe[src*="challenges.cloudflare.com" i],iframe[src*="hcaptcha" i],iframe[title*="hcaptcha" i],[data-sitekey],#challenge-running,#cf-challenge-running,.cf-turnstile,.h-captcha',
        ),
      ).some((el) => {
        if (el.closest(".grecaptcha-badge")) return false;
        const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className : "";
        return !/\bgrecaptcha-badge\b/i.test(cls) && rendered(el);
      });
      if (captcha || (short && /performing security verification|verify you are human/i.test(bodyText))) return "human_verification" as const;
      if (short && /\b(?:too many requests|rate limit(?:ed)?|error 429)\b/i.test(`${document.title} ${bodyText}`)) {
        return "rate_limited" as const;
      }
      return null;
    });
    if (observed) return observed;
  } catch {
    // Fall through to transport-level hints.
  }
  if (status === 429) return "rate_limited";
  if (hints?.url && /\/signin\/rejected\b/i.test(hints.url)) return "browser_rejected";
  if (
    hints?.title &&
    /just a moment|attention required|verify you are human|robot or human|security check|captcha|couldn.?t sign you in/i.test(hints.title)
  ) return "human_verification";
  return null;
}

/**
 * True when a headless profile should be offered a visible browser: browser-compatibility
 * rejections and human-verification challenges only. Rate limits (429), OTP and passkey
 * stages never trigger a mode change on their own.
 */
export async function runtimeIsHeadlessBlock(
  host: RuntimeHeadlessFallbackHost,
  tab: OwnedClientTab,
  blocked: boolean,
): Promise<boolean> {
  if (!host.launcher.getAttachedHandle(tab.profileId)?.state.headless) return false;
  const category = await classifyVisibilityEvidence(tab.page);
  if (category) return VISIBLE_SESSION_CATEGORIES.has(category);
  return blocked;
}

export function runtimeIsHeadlessNavBlock(result: NavigateResult): boolean {
  if (result.httpStatus === 429) return false;
  if (/\/signin\/rejected\b/i.test(result.url)) return true;
  return /just a moment|attention required|verify you are human|robot or human|security check|captcha|couldn.?t sign you in/i.test(
    result.title,
  );
}
