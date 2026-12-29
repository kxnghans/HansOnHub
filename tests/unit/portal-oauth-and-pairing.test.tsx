import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import {
  buildOAuthRedirectUrl,
  clearPendingDevicePairCode,
  clearPendingOAuthRequest,
  consumePendingAuthReturn,
  isAllowedOAuthRedirectUri,
  isDevicePairLocation,
  isSafeUnverifiedDenyRedirectUri,
  isValidDeviceUserCode,
  loadPendingDevicePairCode,
  loadPendingOAuthRequest,
  normalizeDeviceUserCode,
  parseStrictDeviceUserCode,
  parseOAuthRequestFromParams,
  sanitizePortalReturnPath,
  savePendingAuthReturn,
  savePendingDevicePairCode,
  savePendingOAuthRequest,
} from "../../portal/src/utils/auth-handoff";
import {
  loadRuntimeConfig,
  parseRuntimeConfigPayload,
  resolveInitialEnvKey,
  resolvePortalLaneLabel,
  RuntimeConfigError,
} from "../../portal/src/utils/runtime-config";
import {
  detectCloudBasepath,
  pageToRoutePath,
  routePathToPage,
  validatePortalSearch,
} from "../../portal/src/router";
import { OAuthConsentView } from "../../portal/src/views/OAuthConsentView";
import { DevicePairView } from "../../portal/src/views/DevicePairView";
import type { PortalAdapter } from "../../portal/src/types";

const VALID_CHALLENGE = "a".repeat(43);

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => {
      map.clear();
    },
  };
}

const originalWindow = globalThis.window;

function installMockWindow(pathname = "/portal/", search = "") {
  const sessionStorage = createMemoryStorage();
  const mockWindow = {
    location: {
      hostname: "app.hansonhub.dev",
      origin: "https://app.hansonhub.dev",
      pathname,
      search,
      hash: "",
    },
    sessionStorage,
  };
  Object.defineProperty(globalThis, "window", {
    value: mockWindow,
    configurable: true,
    writable: true,
  });
  return { sessionStorage };
}

function makeStubAdapter(overrides?: Partial<PortalAdapter>): PortalAdapter {
  return {
    mode: "cloud",
    loadSnapshot: async () => {
      throw new Error("unused");
    },
    listPresets: async () => [],
    applyPreset: async () => undefined,
    setPaused: async () => undefined,
    setTelemetryEnabled: async () => undefined,
    revokeClient: async () => undefined,
    addReviewedSite: async () => undefined,
    grantOrigin: async () => undefined,
    updatePolicyTier: async () => undefined,
    revokePolicy: async () => undefined,
    convertPolicyScope: async () => undefined,
    decideApproval: async () => undefined,
    decideProposal: async () => undefined,
    decideSettingProposal: async () => undefined,
    setHubControls: async () => undefined,
    setProfileControls: async () => undefined,
    setNodeKeepAwake: async () => undefined,
    exportPrivacyData: async () => ({}),
    purgeOrResetData: async () => undefined,
    ...overrides,
  };
}

afterEach(() => {
  Object.defineProperty(globalThis, "window", {
    value: originalWindow,
    configurable: true,
    writable: true,
  });
});

describe("PA-02 runtime /config.json isolation", () => {
  test("production hostnames strictly ignore ?env= query overrides", () => {
    expect(
      resolveInitialEnvKey({
        hostname: "app.hansonhub.dev",
        search: "?env=qa",
        storedEnv: "qa",
      })
    ).toBe("prod");
    expect(
      resolveInitialEnvKey({
        hostname: "hansonhub.dev",
        search: "?env=qa",
        storedEnv: "qa",
      })
    ).toBe("prod");
    expect(
      resolveInitialEnvKey({
        hostname: "localhost",
        search: "?env=prod",
        storedEnv: "qa",
      })
    ).toBe("prod");
    expect(
      resolveInitialEnvKey({
        hostname: "beta.hansonhub.dev",
        search: "",
        storedEnv: null,
      })
    ).toBe("qa");
    expect(
      resolveInitialEnvKey({
        hostname: "qa.hansonhub.dev",
        search: "",
        storedEnv: null,
      })
    ).toBe("qa");
    expect(
      resolveInitialEnvKey({
        hostname: "pr-103-hansonhub-cloud-beta.hansoncreation.workers.dev",
        search: "",
        storedEnv: null,
      })
    ).toBe("qa");
    expect(
      resolveInitialEnvKey({
        hostname: "kxbs-macstu.tailbeb795.ts.net",
        search: "",
        storedEnv: null,
      })
    ).toBe("qa");
    expect(resolvePortalLaneLabel("prod", "hansonhub.dev")).toBe("Stable");
    expect(resolvePortalLaneLabel("qa", "beta.hansonhub.dev")).toBe("Beta");
    expect(resolvePortalLaneLabel("qa", "pr-103-hansonhub-cloud-beta.hansoncreation.workers.dev")).toBe("Dev");
    expect(resolvePortalLaneLabel("qa", "kxbs-macstu.tailbeb795.ts.net")).toBe("Dev");
    expect(resolvePortalLaneLabel("qa", "localhost")).toBe("Dev");
    expect(
      resolveInitialEnvKey({
        hostname: "localhost",
        search: "?env=stable",
        storedEnv: "qa",
      })
    ).toBe("prod");
    expect(
      resolveInitialEnvKey({
        hostname: "localhost",
        search: "?env=beta",
        storedEnv: "prod",
      })
    ).toBe("qa");
    expect(
      resolveInitialEnvKey({
        hostname: "localhost",
        search: "",
        storedEnv: "qa",
      })
    ).toBe("qa");
  });

  test("loadRuntimeConfig accepts beta and stable /config.json payloads cleanly", async () => {
    const beta = await loadRuntimeConfig({
      hostname: "beta.hansonhub.dev",
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            env: "beta",
            supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
            supabasePublishableKey: "sb_publishable_beta",
            relayUrl: "https://beta-relay.hansonhub.dev",
            portalOrigin: "https://beta.hansonhub.dev",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )) as unknown as typeof fetch,
    });
    expect(beta).toEqual({
      env: "qa",
      supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
      supabasePublishableKey: "sb_publishable_beta",
      relayUrl: "https://beta-relay.hansonhub.dev",
      portalOrigin: "https://beta.hansonhub.dev",
      source: "runtime",
    });

    const stable = parseRuntimeConfigPayload(
      {
        env: "stable",
        supabaseUrl: "https://apunsfabsndizoedcbuv.supabase.co",
        supabasePublishableKey: "sb_publishable_prod",
        relayUrl: "https://relay.hansonhub.dev",
        portalOrigin: "https://hansonhub.dev",
      },
      { allowHttpLocal: false }
    );
    expect(stable?.env).toBe("prod");
  });

  test("loadRuntimeConfig validates /config.json strictly and rejects cross-scheme URLs", async () => {
    const valid = await loadRuntimeConfig({
      hostname: "app.hansonhub.dev",
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            env: "production",
            supabaseUrl: "https://prod.supabase.co",
            supabasePublishableKey: "sb_publishable_prod",
            relayUrl: "https://relay.hansonhub.dev",
            portalOrigin: "https://app.hansonhub.dev",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )) as unknown as typeof fetch,
    });
    expect(valid).toEqual({
      env: "prod",
      supabaseUrl: "https://prod.supabase.co",
      supabasePublishableKey: "sb_publishable_prod",
      relayUrl: "https://relay.hansonhub.dev",
      portalOrigin: "https://app.hansonhub.dev",
      source: "runtime",
    });

    expect(
      parseRuntimeConfigPayload(
        {
          env: "prod",
          supabaseUrl: "http://evil.example",
          supabasePublishableKey: "sb_pub",
          relayUrl: "https://relay.hansonhub.dev",
          portalOrigin: "https://app.hansonhub.dev",
        },
        { allowHttpLocal: false }
      )
    ).toBeNull();

    await expect(
      loadRuntimeConfig({
        hostname: "app.hansonhub.dev",
        strict: true,
        fetchImpl: (async () => new Response("nope", { status: 503 })) as unknown as typeof fetch,
      })
    ).rejects.toBeInstanceOf(RuntimeConfigError);

    const localFallback = await loadRuntimeConfig({
      hostname: "localhost",
      strict: true,
      fetchImpl: (async () => new Response("not found", { status: 404 })) as unknown as typeof fetch,
    });
    expect(localFallback.source).toBe("fallback");
    expect(localFallback.env).toBe("qa");
    expect(localFallback.relayUrl).toBe("https://beta-relay.hansonhub.dev");
    expect(localFallback.portalOrigin).toBe("https://beta.hansonhub.dev");
  });
});

describe("PA-02 OAuth 2.1 + PKCE consent & return handoff", () => {
  test("parses valid PKCE requests and rejects invalid redirect URIs or challenges", () => {
    const params = new URLSearchParams({
      client_id: "claude-code",
      redirect_uri: "http://localhost:8765/callback",
      scope: "mcp",
      state: "xyz123",
      code_challenge: VALID_CHALLENGE,
      code_challenge_method: "S256",
      response_type: "code",
    });
    const parsed = parseOAuthRequestFromParams(params);
    expect(parsed.valid).toBe(true);
    if (parsed.valid) {
      expect(parsed.request.clientId).toBe("claude-code");
      expect(parsed.request.codeChallengeMethod).toBe("S256");
    }

    expect(isAllowedOAuthRedirectUri("https://claude.ai/oauth/cb")).toBe(true);
    expect(isAllowedOAuthRedirectUri("cursor://hansonhub/oauth")).toBe(true);
    expect(isAllowedOAuthRedirectUri("javascript:alert(1)")).toBe(false);
    expect(isAllowedOAuthRedirectUri("data:text/html,hi")).toBe(false);
    expect(isAllowedOAuthRedirectUri("vbscript:msgbox(1)")).toBe(false);
    expect(isAllowedOAuthRedirectUri("https://claude.ai/oauth/cb#frag")).toBe(false);
    expect(isAllowedOAuthRedirectUri("https://user:pass@claude.ai/oauth/cb")).toBe(false);
    expect(isSafeUnverifiedDenyRedirectUri("http://localhost:8765/callback")).toBe(true);
    expect(isSafeUnverifiedDenyRedirectUri("cursor://hansonhub/oauth")).toBe(true);
    expect(isSafeUnverifiedDenyRedirectUri("https://evil.example/cb")).toBe(false);

    const badParams = new URLSearchParams(params);
    badParams.set("code_challenge_method", "plain");
    expect(parseOAuthRequestFromParams(badParams).valid).toBe(false);

    expect(
      buildOAuthRedirectUrl("http://localhost:8765/callback", {
        code: "hsn_code_abc",
        state: "xyz123",
      })
    ).toBe("http://localhost:8765/callback?code=hsn_code_abc&state=xyz123");
  });

  test("persists and sanitizes post-sign-in return handoff safely", () => {
    installMockWindow();
    expect(sanitizePortalReturnPath("https://evil.example")).toBeNull();
    expect(sanitizePortalReturnPath("//evil.example")).toBeNull();
    expect(sanitizePortalReturnPath("/oauth?client_id=test")).toBe("/oauth?client_id=test");

    savePendingAuthReturn("/pair?code=ABCD-EFGH");
    expect(consumePendingAuthReturn()).toBe("/pair?code=ABCD-EFGH");
    expect(consumePendingAuthReturn()).toBeNull();

    savePendingOAuthRequest({
      clientId: "cursor-mcp",
      redirectUri: "http://localhost:9000/cb",
      scope: "mcp",
      state: "st_1",
      codeChallenge: VALID_CHALLENGE,
      codeChallengeMethod: "S256",
      responseType: "code",
    });
    expect(loadPendingOAuthRequest()?.clientId).toBe("cursor-mcp");
    clearPendingOAuthRequest();
    expect(loadPendingOAuthRequest()).toBeNull();
  });

  test("renders OAuthConsentView with PKCE badge, target device selector, and Approve/Deny actions", () => {
    installMockWindow("/oauth");
    const searchParams = new URLSearchParams({
      client_id: "claude-desktop",
      redirect_uri: "http://localhost:8765/callback",
      scope: "mcp",
      state: "state_abc",
      code_challenge: VALID_CHALLENGE,
      code_challenge_method: "S256",
      response_type: "code",
    });
    const html = renderToStaticMarkup(
      createElement(OAuthConsentView, {
        adapter: makeStubAdapter(),
        nodes: [
          {
            id: "mac-studio",
            name: "Mac Studio",
            platform: "darwin",
            daemonVersion: "0.1.0",
            status: "online",
            transport: "relay",
            lastSeenAt: new Date().toISOString(),
          },
        ],
        requiresSignIn: false,
        searchParams,
      })
    );
    expect(html).toContain("Authorize MCP Client");
    expect(html).toContain("S256 PKCE");
    expect(html).toContain("claude-desktop");
    expect(html).toContain("Mac Studio (mac-studio)");
    expect(html).toContain("Approve &amp; authorize");
    expect(html).toContain("Deny");
  });

  test("renders OAuthConsentView invalid challenge card with VALIDATION DETAIL amber callout", () => {
    installMockWindow("/oauth");
    const searchParams = new URLSearchParams({
      client_id: "demo",
      redirect_uri: "http://localhost:9999/cb",
      code_challenge: "short",
      code_challenge_method: "plain",
    });
    const html = renderToStaticMarkup(
      createElement(OAuthConsentView, {
        adapter: makeStubAdapter(),
        nodes: [],
        requiresSignIn: false,
        searchParams,
      })
    );
    expect(html).toContain("Restart from your MCP client");
    expect(html).toContain("Validation Detail");
    expect(html).toContain("PKCE code_challenge_method must be S256.");
  });

  test("OAuthConsentView does not mislabel opaque client_ids containing short aliases like t3", () => {
    installMockWindow("/oauth");
    const searchParams = new URLSearchParams({
      client_id: "dcr_a9t3xyz",
      redirect_uri: "http://localhost:8765/callback",
      scope: "mcp",
      state: "state_opaque",
      code_challenge: VALID_CHALLENGE,
      code_challenge_method: "S256",
      response_type: "code",
    });
    const html = renderToStaticMarkup(
      createElement(OAuthConsentView, {
        adapter: makeStubAdapter(),
        nodes: [],
        requiresSignIn: false,
        searchParams,
      })
    );
    expect(html).toContain("dcr_a9t3xyz");
    expect(html).not.toContain("T3 Code");
  });
});

describe("PA-03 RFC 8628 DevicePairView & anti-phishing helpers", () => {
  test("normalizes and validates 8-char user codes and distinguishes /pair from PKCE callbacks", () => {
    expect(normalizeDeviceUserCode("abcd1234")).toBe("ABCD-1234");
    expect(normalizeDeviceUserCode("wxyz-9876")).toBe("WXYZ-9876");
    expect(normalizeDeviceUserCode("INVALID-000")).toBe("INVALID-000");
    const paddedMalformed = `ABCD1234${" ".repeat(20)}EXTRA`;
    expect(parseStrictDeviceUserCode(normalizeDeviceUserCode(paddedMalformed))).toBeNull();
    expect(parseStrictDeviceUserCode("abcd1234")).toBe("ABCD-1234");
    expect(parseStrictDeviceUserCode("INVALID-000")).toBeNull();
    expect(isValidDeviceUserCode("ABCD-1234")).toBe(true);
    expect(isValidDeviceUserCode("BAD")).toBe(false);
    expect(isDevicePairLocation("/portal/pair", "")).toBe(true);
    expect(isDevicePairLocation("/pair", "?code=ABCD-1234")).toBe(true);
    expect(isDevicePairLocation("/portal/", "?code=ABCD-1234")).toBe(true);
    expect(isDevicePairLocation("/portal/", "?code=INVALID-000")).toBe(false);
    expect(isDevicePairLocation("/portal/", "?code=550e8400-e29b-41d4-a716-446655440000")).toBe(false);

    installMockWindow("/pair", "?code=WXYZ-5678");
    savePendingDevicePairCode("INVALID-000");
    expect(loadPendingDevicePairCode()).toBeNull();
    savePendingDevicePairCode("wxyz5678");
    expect(loadPendingDevicePairCode()).toBe("WXYZ-5678");
    clearPendingDevicePairCode();
    expect(loadPendingDevicePairCode()).toBeNull();

    const invalidHtml = renderToStaticMarkup(
      createElement(DevicePairView, {
        adapter: makeStubAdapter(),
        initialCode: "INVALID-000",
        requiresSignIn: false,
      })
    );
    expect(invalidHtml).toContain("Invalid pairing code");
    expect(invalidHtml).not.toContain("INVA-LID0");
  });

  test("renders DevicePairView with manual code input and Device Pairing badge (no RFC 8628 jargon)", () => {
    installMockWindow("/pair", "?code=KLMN-2345");
    const html = renderToStaticMarkup(
      createElement(DevicePairView, {
        adapter: makeStubAdapter(),
        initialCode: "KLMN-2345",
        requiresSignIn: false,
      })
    );
    expect(html).toContain("Pair a device");
    expect(html).toContain("Device Pairing");
    expect(html).not.toContain("RFC 8628");
    expect(html).toContain("KLMN-2345");
    expect(html).toContain("Verify");
  });
});

describe("PA-04 TanStack Router helpers", () => {
  test("detects basepath dynamically and validates route/search param helpers", () => {
    expect(detectCloudBasepath("/portal/workspace")).toBe("/portal");
    expect(detectCloudBasepath("/portal")).toBe("/portal");
    expect(detectCloudBasepath("/workspace")).toBe("/");
    expect(detectCloudBasepath("/pair")).toBe("/");

    expect(routePathToPage("/portal/oauth")).toBe("oauth");
    expect(routePathToPage("/pair/")).toBe("pair");
    expect(routePathToPage("/billing")).toBe("billing");
    expect(routePathToPage("/privacy")).toBe("privacy");
    expect(routePathToPage("/account")).toBe("account");
    expect(routePathToPage("/")).toBe("workspace");
    expect(pageToRoutePath("oauth")).toBe("/oauth");
    expect(pageToRoutePath("pair")).toBe("/pair");

    expect(
      validatePortalSearch({
        focus: "proposal:1",
        code: "ABCD-1234",
        client_id: "claude",
        invalid_num: 42,
      })
    ).toMatchObject({
      focus: "proposal:1",
      code: "ABCD-1234",
      client_id: "claude",
      state: undefined,
    });
  });
});
