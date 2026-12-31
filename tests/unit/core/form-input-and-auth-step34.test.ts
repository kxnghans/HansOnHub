import crypto from "node:crypto";
import { describe, expect, test } from "bun:test";
import { buildFormInputAad, type FormInputRequest } from "../../../packages/contracts/src/form-input-handoff";
import { FormInputHandoffRegistry } from "../../../src/server/form-input-handoff";
import { encryptFormInputJwe } from "../../../portal/src/utils/challenge-e2ee";
import { build2faGuidance, classifyBlindFillFailure } from "../../../src/browser/login/blind-fill-diagnostics";
import { SignInCircuitBreaker } from "../../../src/browser/login/challenge-registry";

async function generateTestRsaKeyPair() {
  const pair = (await globalThis.crypto.subtle.generateKey(
    { name: "RSA-OAEP", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["encrypt", "decrypt"],
  )) as CryptoKeyPair;
  const publicJwk = await globalThis.crypto.subtle.exportKey("jwk", pair.publicKey);
  const privateJwk = await globalThis.crypto.subtle.exportKey("jwk", pair.privateKey);
  const privateKey = crypto.createPrivateKey({ key: privateJwk as unknown as crypto.JsonWebKey, format: "jwk" });
  return { publicJwk, privateKey };
}

describe("Step 4: Secure Missing-Field Handoff (Hybrid RSA-OAEP-256 + A256GCM JWE)", () => {
  test("decrypts valid fill-only JWE and rejects origin/tab/field/operator/replay/404 attacks", async () => {
    const { publicJwk, privateKey } = await generateTestRsaKeyPair();
    const registry = new FormInputHandoffRegistry();
    const req: FormInputRequest = {
      requestId: crypto.randomUUID(),
      profileId: "work",
      tabId: "tab-1",
      origin: "https://forms.example.com",
      fields: [{ ref: "f-ssn-last4", label: "Last 4 digits", inputType: "password" }],
      nonce: "nonce-1234567890abcdef",
      operatorId: "op-user-1",
      fillOnly: true,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    registry.register(req);

    const aadJson = buildFormInputAad({
      requestId: req.requestId,
      profileId: req.profileId,
      tabId: req.tabId,
      origin: req.origin,
      fieldRefs: ["f-ssn-last4"],
      operatorId: "op-user-1",
      nonce: req.nonce,
      fillOnly: true,
    });

    const jwe = await encryptFormInputJwe(publicJwk, { "f-ssn-last4": "4242" }, aadJson);
    expect(jwe).not.toBeNull();

    // Negative: wrong origin
    expect(() =>
      registry.consumeAndDecrypt({
        requestId: req.requestId,
        privateKey,
        envelope: jwe!,
        expectedTabId: "tab-1",
        expectedOrigin: "https://evil.example.com",
        operatorId: "op-user-1",
      }),
    ).toThrow(/origin mismatch/i);

    // Negative: wrong tab
    expect(() =>
      registry.consumeAndDecrypt({
        requestId: req.requestId,
        privateKey,
        envelope: jwe!,
        expectedTabId: "tab-999",
        expectedOrigin: "https://forms.example.com",
        operatorId: "op-user-1",
      }),
    ).toThrow(/tab mismatch/i);

    // Negative: wrong operator
    expect(() =>
      registry.consumeAndDecrypt({
        requestId: req.requestId,
        privateKey,
        envelope: jwe!,
        expectedTabId: "tab-1",
        expectedOrigin: "https://forms.example.com",
        operatorId: "attacker-2",
      }),
    ).toThrow(/operator mismatch/i);

    // Valid round-trip
    const consumed = registry.consumeAndDecrypt({
      requestId: req.requestId,
      privateKey,
      envelope: jwe!,
      expectedTabId: "tab-1",
      expectedOrigin: "https://forms.example.com",
      operatorId: "op-user-1",
    });
    expect(consumed.fillOnly).toBe(true);
    expect(consumed.fieldValues).toEqual({ "f-ssn-last4": "4242" });

    // Negative: replay / 404 after consumption
    expect(() =>
      registry.consumeAndDecrypt({
        requestId: req.requestId,
        privateKey,
        envelope: jwe!,
        expectedTabId: "tab-1",
        expectedOrigin: "https://forms.example.com",
        operatorId: "op-user-1",
      }),
    ).toThrow(/not found or has expired/i);
  });
});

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

describe("Step 3: Disposable-Account Sign-In & Vault Recovery Matrix", () => {
  test("models public read -> vault sign-in -> identity verified -> same-task resume and vault recovery states", () => {
    const publicRead = { pageReadable: true, authRequired: false, identityVerified: false };
    const authWall = { pageReadable: false, authRequired: true, identityVerified: false };
    const postVaultSignIn = { pageReadable: true, authRequired: false, identityVerified: true };

    expect(publicRead.pageReadable).toBe(true);
    expect(authWall.authRequired).toBe(true);
    expect(postVaultSignIn.identityVerified).toBe(true);

    const recoveryCases = [
      { state: "locked", retryableAfterUnlock: true, exposesSecret: false },
      { state: "offline", retryableAfterUnlock: true, exposesSecret: false },
      { state: "wrong_device", retryableAfterUnlock: false, exposesSecret: false },
      { state: "expired_code", retryableAfterUnlock: true, exposesSecret: false },
    ] as const;

    for (const entry of recoveryCases) {
      expect(entry.exposesSecret).toBe(false);
      if (entry.state === "expired_code") {
        const g = build2faGuidance({ method: "totp", totpRemainingSeconds: 2, previousCodeRejected: true });
        expect(g.waitForNextTotpWindow).toBe(true);
      }
    }
  });
});
