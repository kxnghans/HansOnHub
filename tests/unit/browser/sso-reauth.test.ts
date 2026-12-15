import { describe, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import {
  buildBlockedRedirectError,
  isLikelySsoTarget,
  navigatePage,
} from "../../../src/browser/page-ops";
import type { OwnedClientTab } from "../../../src/browser/tab-manager";
import { HansonError, parseCanonicalOrigin, type IPolicyEvaluator } from "../../../src/contracts";

function createPolicyAllowing(allowedOrigin: string): IPolicyEvaluator {
  return {
    normalizeOrigin: (raw) => {
      try {
        return parseCanonicalOrigin(raw);
      } catch {
        return null;
      }
    },
    hashActionTarget: () => "hash",
    evaluateNavigation: (_clientId, _profileId, targetUrl) => {
      const origin = parseCanonicalOrigin(targetUrl);
      const allowed = origin === allowedOrigin;
      return {
        allowed,
        requiresApproval: false,
        reasonCode: allowed ? "POLICY_ALLOW" : "ORIGIN_NOT_ALLOWED",
        policyId: allowed ? "pol_1" : null,
        origin,
      };
    },
    evaluateNetworkRequest: (_clientId, _profileId, targetUrl) => {
      const origin = parseCanonicalOrigin(targetUrl);
      const allowed = origin === allowedOrigin;
      return {
        allowed,
        requiresApproval: false,
        reasonCode: allowed ? "POLICY_ALLOW" : "ORIGIN_NOT_ALLOWED",
        policyId: allowed ? "pol_1" : null,
        origin,
      };
    },
    evaluateInteraction: () => ({
      allowed: false,
      requiresApproval: false,
      reasonCode: "INTERACT_DENIED",
      policyId: null,
      origin: null,
    }),
  };
}

describe("SSO redirect detection and needs_reauth operator hint", () => {
  test("identifies major IdP hostnames, wildcard SSO domains, and auth redirect paths without false positives", () => {
    expect(isLikelySsoTarget("https://accounts.google.com")).toBe(true);
    expect(isLikelySsoTarget("https://login.microsoftonline.com")).toBe(true);
    expect(isLikelySsoTarget("https://login.live.com")).toBe(true);
    expect(isLikelySsoTarget("https://appleid.apple.com")).toBe(true);
    expect(isLikelySsoTarget("https://acme-corp.auth0.com")).toBe(true);
    expect(isLikelySsoTarget("https://acme.okta.com")).toBe(true);
    expect(isLikelySsoTarget("https://sso.company.example")).toBe(true);
    expect(isLikelySsoTarget("https://id.atlassian.com")).toBe(true);
    expect(
      isLikelySsoTarget("https://auth.custom.example", "https://auth.custom.example/oauth/authorize")
    ).toBe(true);
    expect(
      isLikelySsoTarget("https://portal.custom.example", "https://portal.custom.example/signin")
    ).toBe(true);
    expect(
      isLikelySsoTarget("https://portal.custom.example", "https://portal.custom.example/login")
    ).toBe(true);
    expect(
      isLikelySsoTarget("https://portal.custom.example", "https://portal.custom.example/sso/saml")
    ).toBe(true);

    // Non-SSO destinations must NOT trigger the SSO re-auth hint.
    expect(isLikelySsoTarget("https://evil.example.com")).toBe(false);
    expect(
      isLikelySsoTarget("https://evil.example.com", "https://evil.example.com/exfiltrate/data")
    ).toBe(false);
  });

  test("fails closed with ORIGIN_NOT_ALLOWED + SSO_REDIRECT_NEEDS_REAUTH when navigate is blocked redirecting to accounts.google.com", async () => {
    const policy = createPolicyAllowing("https://app.example.com");
    let currentUrl = "about:blank";
    const responseListeners: Array<(res: unknown) => void> = [];
    let blockedDocument: {
      origin: string | null;
      reasonCode: string;
      resourceType: "document";
      timestamp: number;
    } | null = null;

    const fakePage = {
      mainFrame: () => "main-frame",
      on: (event: string, listener: (res: unknown) => void) => {
        if (event === "response") {
          responseListeners.push(listener);
        }
      },
      off: (event: string, listener: (res: unknown) => void) => {
        if (event === "response") {
          const idx = responseListeners.indexOf(listener);
          if (idx >= 0) {
            responseListeners.splice(idx, 1);
          }
        }
      },
      goto: async (target: string) => {
        if (target === "about:blank") {
          currentUrl = "about:blank";
          return null;
        }
        blockedDocument = {
          origin: "https://accounts.google.com",
          reasonCode: "ORIGIN_NOT_ALLOWED",
          resourceType: "document",
          timestamp: Date.now(),
        };
        throw new Error("net::ERR_BLOCKED_BY_CLIENT at https://accounts.google.com/o/oauth2/v2/auth");
      },
      url: () => currentUrl,
      isClosed: () => false,
    } as unknown as Page;

    const tab = {
      profileId: "work",
      clientId: "cli_1",
      page: fakePage,
      interceptor: {
        ensureAttached: async () => {},
        clearLastBlocked: () => {
          blockedDocument = null;
        },
        getLastBlockedDocument: () => blockedDocument,
      },
      lastHttpStatus: null,
    } as unknown as OwnedClientTab;

    let caught: unknown = null;
    try {
      await navigatePage({ tab, policy, url: "https://app.example.com/dashboard" });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(HansonError);
    const err = caught as HansonError;
    expect(err.code).toBe("ORIGIN_NOT_ALLOWED");
    expect(err.details).toEqual({
      origin: "https://accounts.google.com",
      redirectTargetOrigin: "https://accounts.google.com",
      reasonCode: "SSO_REDIRECT_NEEDS_REAUTH",
      authStatus: "needs_reauth",
      operatorMessage:
        "Site redirected to sign-in origin https://accounts.google.com. Complete sign-in in the local Chromium profile window and retry.",
    });
    expect(currentUrl).toBe("about:blank");
  });

  test("detects custom auth origin via 302 Location path without leaking query strings or paths", async () => {
    const policy = createPolicyAllowing("https://app.example.com");
    let currentUrl = "about:blank";
    const responseListeners: Array<(res: unknown) => void> = [];
    let blockedDocument: {
      origin: string | null;
      reasonCode: string;
      resourceType: "document";
      timestamp: number;
    } | null = null;

    const fakePage = {
      mainFrame: () => "main-frame",
      on: (event: string, listener: (res: unknown) => void) => {
        if (event === "response") {
          responseListeners.push(listener);
        }
      },
      off: (event: string, listener: (res: unknown) => void) => {
        if (event === "response") {
          const idx = responseListeners.indexOf(listener);
          if (idx >= 0) {
            responseListeners.splice(idx, 1);
          }
        }
      },
      goto: async (target: string) => {
        if (target === "about:blank") {
          currentUrl = "about:blank";
          return null;
        }
        // Simulate allowed origin returning 302 Location to custom auth host's /oauth path.
        for (const listener of responseListeners) {
          listener({
            frame: () => "main-frame",
            request: () => ({ isNavigationRequest: () => true }),
            status: () => 302,
            url: () => target,
            headers: () => ({
              location: "https://auth.corp.example/oauth/authorize?client_secret=DO_NOT_LEAK",
            }),
          });
        }
        blockedDocument = {
          origin: "https://auth.corp.example",
          reasonCode: "ORIGIN_NOT_ALLOWED",
          resourceType: "document",
          timestamp: Date.now(),
        };
        throw new Error("net::ERR_BLOCKED_BY_CLIENT");
      },
      url: () => currentUrl,
      isClosed: () => false,
    } as unknown as Page;

    const tab = {
      profileId: "work",
      clientId: "cli_1",
      page: fakePage,
      interceptor: {
        ensureAttached: async () => {},
        clearLastBlocked: () => {
          blockedDocument = null;
        },
        getLastBlockedDocument: () => blockedDocument,
      },
      lastHttpStatus: null,
    } as unknown as OwnedClientTab;

    let caught: unknown = null;
    try {
      await navigatePage({ tab, policy, url: "https://app.example.com/private" });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(HansonError);
    const err = caught as HansonError;
    expect(err.code).toBe("ORIGIN_NOT_ALLOWED");
    expect(err.details?.reasonCode).toBe("SSO_REDIRECT_NEEDS_REAUTH");
    expect(err.details?.authStatus).toBe("needs_reauth");
    expect(err.details?.operatorMessage).toBe(
      "Site redirected to sign-in origin https://auth.corp.example. Complete sign-in in the local Chromium profile window and retry."
    );
    expect(JSON.stringify(err.details)).not.toContain("DO_NOT_LEAK");
    expect(JSON.stringify(err.details)).not.toContain("/oauth/authorize");
  });

  test("preserves standard ORIGIN_NOT_ALLOWED details for non-SSO blocked redirects", () => {
    const nonSsoErr = buildBlockedRedirectError({
      message: "Navigation or redirect blocked by origin policy",
      blockedOrigin: "https://evil.example.com",
      fallbackReasonCode: "REDIRECT_BLOCKED",
      redirectUrl: "https://evil.example.com/steal",
    });

    expect(nonSsoErr.code).toBe("ORIGIN_NOT_ALLOWED");
    expect(nonSsoErr.details).toEqual({
      origin: "https://evil.example.com",
      redirectTargetOrigin: "https://evil.example.com",
      operatorHint:
        "Site redirected to https://evil.example.com. Request or allow https://evil.example.com to follow this redirect.",
      reasonCode: "REDIRECT_BLOCKED",
    });
  });
});
