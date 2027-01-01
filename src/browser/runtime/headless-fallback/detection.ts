import type { NavigateResult } from "../../../contracts";
import type { OwnedClientTab } from "../../tab-manager";
import type { RuntimeHeadlessFallbackHost } from "./types";

export async function runtimeIsHeadlessBlock(
  host: RuntimeHeadlessFallbackHost,
  tab: OwnedClientTab,
  blocked: boolean,
): Promise<boolean> {
  if (!host.launcher.getAttachedHandle(tab.profileId)?.state.headless) return false;
  try {
    // OTP takes precedence over title, HTTP status and empty-DOM signals on mixed challenge pages.
    return await tab.page.evaluate((otherSignal) => {
      if (document.querySelector('input[autocomplete~="one-time-code" i]')) return false;
      const bodyText = (document.body?.innerText ?? "").slice(0, 2000);
      const idpRejected =
        /\/signin\/rejected\b/i.test(document.location.pathname) ||
        /this browser or app may not be secure/i.test(bodyText) ||
        /your browser does not support the security verification/i.test(bodyText) ||
        /performing security verification/i.test(bodyText);
      const isRenderedVisible = (el: Element): boolean => {
        const htmlEl = el as HTMLElement;
        if (htmlEl.hidden || htmlEl.getAttribute("aria-hidden") === "true") return false;
        const style = window.getComputedStyle(htmlEl);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
          return false;
        }
        const rect = htmlEl.getBoundingClientRect();
        return rect.width > 1 && rect.height > 1;
      };
      const visibleCaptcha = Array.from(
        document.querySelectorAll(
          'iframe[src*="captcha" i],iframe[src*="turnstile" i],iframe[src*="challenges.cloudflare.com" i],iframe[src*="hcaptcha" i],iframe[title*="hcaptcha" i],[data-sitekey],#challenge-running,#cf-challenge-running,.cf-turnstile,.h-captcha',
        ),
      ).some((el) => {
        // Skip passive invisible reCAPTCHA badges (e.g. .grecaptcha-badge) that sit on normal logged-in dashboards.
        if (el.closest(".grecaptcha-badge")) return false;
        const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className : "";
        if (/\bgrecaptcha-badge\b/i.test(cls)) return false;
        return isRenderedVisible(el);
      });
      return otherSignal || idpRejected || visibleCaptcha;
    }, blocked);
  } catch {
    return false;
  }
}

export function runtimeIsHeadlessNavBlock(result: NavigateResult): boolean {
  if (result.httpStatus === 429) {
    return true;
  }
  if (/\/signin\/rejected\b/i.test(result.url)) {
    return true;
  }
  if (
    /just a moment|attention required|verify you are human|robot or human|security check|captcha|couldn.?t sign you in/i.test(
      result.title,
    )
  ) {
    return true;
  }
  return false;
}
