import { describe, expect, test } from "bun:test";
import { build2faGuidance, classifyBlindFillFailure } from "../../../src/browser/login/blind-fill-diagnostics";
import { SignInCircuitBreaker } from "../../../src/browser/login/challenge-registry";
describe("Step 3 & Step 5: Bank Blind-Fill Diagnostics, 2FA Guidance & Softened SignInCircuitBreaker", () => {
  test("classifies Chase shadow DOM, cross-origin iframe, late render, and nested OAuth popup failures", () => {
    expect(
      classifyBlindFillFailure({
        hasVisibleTopLevelInput: false,
        hasShadowDomInput: true,
        hasCrossOriginAuthIframe: false,
        timedOutWaitingForRender: false,
      }).reasonCode,
    ).toBe("shadow_dom_input");

    expect(
      classifyBlindFillFailure({
        hasVisibleTopLevelInput: false,
        hasShadowDomInput: false,
        hasCrossOriginAuthIframe: true,
        timedOutWaitingForRender: false,
      }).reasonCode,
    ).toBe("cross_origin_iframe");

    expect(
      classifyBlindFillFailure({
        hasVisibleTopLevelInput: false,
        hasShadowDomInput: false,
        hasCrossOriginAuthIframe: false,
        timedOutWaitingForRender: true,
      }).reasonCode,
    ).toBe("late_render_timeout");

    expect(
      classifyBlindFillFailure({
        hasVisibleTopLevelInput: false,
        hasShadowDomInput: false,
        hasCrossOriginAuthIframe: false,
        timedOutWaitingForRender: false,
        nestedOAuthPopupUnverified: true,
      }).reasonCode,
    ).toBe("nested_oauth_popup_unverified");
  });

  test("build2faGuidance includes rollover warning, wrong-code recovery, layered order, and seed backup", () => {
    const guidance = build2faGuidance({
      method: "totp",
      sourceLabel: "Authenticator app",
      accountHint: "alex@example.com",
      layeredOrder: ["Password", "Authenticator app"],
      totpRemainingSeconds: 3,
      previousCodeRejected: true,
      hasVaultSeedBackup: false,
    });
    expect(guidance.waitForNextTotpWindow).toBe(true);
    expect(guidance.suggestVaultSeedBackup).toBe(true);
    expect(guidance.steps.some((s) => /30s authenticator window/i.test(s))).toBe(true);
    expect(guidance.steps.some((s) => /Previous code was rejected/i.test(s))).toBe(true);
    expect(guidance.steps.some((s) => /Layered verification order/i.test(s))).toBe(true);
    expect(guidance.steps.some((s) => /enrollment TOTP seed/i.test(s))).toBe(true);
  });

  test("SignInCircuitBreaker preserves inFlight mutex and factual count while only hard-stopping rate_limited", () => {
    const breaker = new SignInCircuitBreaker();
    expect(breaker.tryReserve("work", "https://example.com")).toBe(true);
    // inFlight mutex blocks concurrent overlap
    expect(breaker.tryReserve("work", "https://example.com")).toBe(false);
    breaker.releaseInFlight("work", "https://example.com");

    // Non-rate-limited invalid_credentials records factual count without hard-locking
    breaker.recordFailure("work", "https://example.com", "invalid_credentials");
    expect(breaker.isTripped("work", "https://example.com")).toBe(false);
    expect(breaker.tryReserve("work", "https://example.com")).toBe(true);
    expect(breaker.getAttemptCount("work", "https://example.com")).toBe(2);
    breaker.releaseInFlight("work", "https://example.com");

    // Explicit rate_limited hard-stops retries
    breaker.recordFailure("work", "https://example.com", "rate_limited");
    expect(breaker.isTripped("work", "https://example.com")).toBe(true);
    expect(breaker.tryReserve("work", "https://example.com")).toBe(false);
  });
});
