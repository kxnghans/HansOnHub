import { describe, expect, test } from "bun:test";
import { mcpRequestSignal } from "../../../src/core/recovery";
import type { CDPSession, Page } from "playwright-core";
import {
  executeInteraction,
  inspectPage,
  navigatePage,
  readPage,
  resolveViewportSpec,
  setPageViewport,
  takeScreenshot,
} from "../../../src/browser/page-ops";
import {
  AGENT_OVERLAY_ATTR,
  AGENT_OVERLAY_HOST_ID,
  buildSafeAgentActionLabel,
  createAgentVisualActionEvent,
  sanitizeTelemetryTabUrl,
  showAgentVisualAction,
  withOverlayHiddenForScreenshot,
} from "../../../src/browser/page/agent-visual-overlay";
import { getOrAttachPageTelemetry, PageTelemetryBuffer } from "../../../src/browser/page/page-telemetry";
import { snapshotRefs } from "../../../src/browser/element-refs";
import type { OwnedClientTab } from "../../../src/browser/tab-manager";
import { PolicyEvaluator } from "../../../src/core/policy";
import { SqliteStateStore } from "../../../src/core/store";
import { HansonError, parseCanonicalOrigin, type IPolicyEvaluator } from "../../../src/contracts";

function createAllowPolicy(allowedOrigins: readonly string[], opts?: { writeAllowed?: boolean }): IPolicyEvaluator {
  const allowedSet = new Set(allowedOrigins);
  const writeAllowed = opts?.writeAllowed ?? true;
  return {
    normalizeOrigin: (raw) => {
      try {
        return parseCanonicalOrigin(raw);
      } catch {
        return null;
      }
    },
    hashActionTarget: (actionType, selector, value, key) =>
      `${actionType}:${selector}:${value ?? ""}:${key ?? ""}`,
    evaluateNavigation: (_c, _p, targetUrl) => {
      const origin = (() => {
        try {
          return parseCanonicalOrigin(targetUrl);
        } catch {
          return null;
        }
      })();
      const allowed = Boolean(origin && allowedSet.has(origin));
      return {
        allowed,
        requiresApproval: false,
        reasonCode: allowed ? "ALLOWED" : "ORIGIN_NOT_ALLOWED",
        policyId: allowed ? "pol_1" : null,
        origin,
      };
    },
    evaluateNetworkRequest: (_c, _p, targetUrl) => {
      const origin = (() => {
        try {
          return parseCanonicalOrigin(targetUrl);
        } catch {
          return null;
        }
      })();
      const allowed = Boolean(origin && allowedSet.has(origin));
      return {
        allowed,
        requiresApproval: false,
        reasonCode: allowed ? "ALLOWED" : "ORIGIN_NOT_ALLOWED",
        policyId: allowed ? "pol_1" : null,
        origin,
      };
    },
    evaluateInteraction: ({ currentUrl, actionCategory }) => {
      const origin = (() => {
        try {
          return parseCanonicalOrigin(currentUrl);
        } catch {
          return null;
        }
      })();
      if (!origin || !allowedSet.has(origin)) {
        return { allowed: false, requiresApproval: false, reasonCode: "ORIGIN_NOT_ALLOWED", policyId: null, origin };
      }
      if (actionCategory === "submit") {
        return { allowed: false, requiresApproval: true, reasonCode: "APPROVAL_REQUIRED", policyId: "pol_1", origin };
      }
      if (!writeAllowed && actionCategory !== "read" && actionCategory !== "wait" && actionCategory !== "scroll") {
        return { allowed: false, requiresApproval: false, reasonCode: "WRITE_DISABLED", policyId: "pol_1", origin };
      }
      return { allowed: true, requiresApproval: false, reasonCode: "ALLOWED", policyId: "pol_1", origin };
    },
  };
}

describe("PageTelemetryBuffer & inspect_page (sanitized ring buffers)", () => {
  test("bounds console/network ring buffers, strips query secrets, and redacts console tokens", async () => {
    const buffer = new PageTelemetryBuffer({ maxConsole: 10, maxNetwork: 10 });
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const fakePage = {
      url: () => "https://app.example.com/dashboard",
      on: (event: string, fn: (...args: unknown[]) => void) => {
        const list = listeners.get(event) ?? [];
        list.push(fn);
        listeners.set(event, list);
      },
      off: (event: string, fn: (...args: unknown[]) => void) => {
        const list = listeners.get(event) ?? [];
        listeners.set(event, list.filter((f) => f !== fn));
      },
      evaluate: async () => ({ secrets: ["super_secret_pw_99"], qrPayloads: [], pushNumbers: [], hasPush: false }),
      frames: () => [],
      mainFrame: () => ({}),
    } as unknown as Page;

    const dispose = buffer.attachToPage(fakePage);

    // Emit 12 console messages (exceeding cap of 10), including Bearer & page secret tokens.
    for (let i = 0; i < 12; i += 1) {
      for (const fn of listeners.get("console") ?? []) {
        fn({
          type: () => (i % 2 === 0 ? "error" : "warning"),
          text: () => `msg-${i} Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig super_secret_pw_99`,
          location: () => ({ url: "https://app.example.com/static/app.js?token=leak123", lineNumber: 42 }),
        });
      }
    }

    // Emit 12 network requests (exceeding cap of 10) with sensitive query params.
    for (let i = 0; i < 12; i += 1) {
      const req = {
        url: () => `https://api.example.com/v1/items/${i}?api_key=SECRET_${i}&session=abc#frag`,
        method: () => "GET",
        resourceType: () => "fetch",
        failure: () => (i === 11 ? { errorText: "net::ERR_FAILED token=secret_err" } : null),
      };
      for (const fn of listeners.get("request") ?? []) fn(req);
      if (i === 11) {
        for (const fn of listeners.get("requestfailed") ?? []) fn(req);
      } else {
        for (const fn of listeners.get("response") ?? []) {
          fn({ request: () => req, status: () => (i === 10 ? 500 : 200) });
        }
      }
    }

    const tab = {
      profileId: "work",
      clientId: "cli_1",
      page: fakePage,
      telemetry: buffer,
      interceptor: { getAllowedPopups: () => [] },
      lastHttpStatus: 200,
    } as unknown as OwnedClientTab;

    const result = await inspectPage({
      tab,
      policy: createAllowPolicy(["https://app.example.com", "https://api.example.com"]),
      options: { onlyFailedNetwork: false },
    });

    expect(result.consoleMessages).toHaveLength(10);
    expect(result.networkRequests).toHaveLength(10);
    expect(result.counts.consoleErrors).toBe(5);
    expect(result.counts.networkFailed).toBe(2);
    // Secrets & query params must NEVER appear in console text, source, or network paths.
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(serialized).not.toContain("super_secret_pw_99");
    expect(serialized).not.toContain("api_key=");
    expect(serialized).not.toContain("leak123");
    expect(serialized).not.toContain("#frag");
    expect(result.networkRequests[0]?.origin).toBe("https://api.example.com");
    expect(result.networkRequests[0]?.pathname).toBe("/v1/items/2");

    // Verify failed-only filter and clear=true.
    const failedOnly = await inspectPage({
      tab,
      policy: createAllowPolicy(["https://app.example.com", "https://api.example.com"]),
      options: { onlyFailedNetwork: true, consoleLevels: ["error"], clear: true },
    });
    expect(failedOnly.networkRequests.every((r) => r.failed)).toBe(true);
    expect(failedOnly.consoleMessages.every((c) => c.level === "error")).toBe(true);

    const afterClear = buffer.snapshot();
    expect(afterClear.consoleMessages).toHaveLength(0);
    expect(afterClear.networkRequests).toHaveLength(0);

    dispose();
  });

  test("inspect_page checks each telemetry origin once per call and immediately honors revocation", async () => {
    const telemetry = new PageTelemetryBuffer();
    const app = "https://app.example.com";
    const api = "https://api.example.com";
    const cdn = "https://cdn.example.com";
    for (let i = 0; i < 150; i++) {
      telemetry.recordResponse({
        request: {}, method: "GET", url: (i % 3 ? api : cdn) + "/item/" + i,
        resourceType: "fetch", status: 200, documentOrigin: app,
      });
    }
    const tab = {
      profileId: "work", clientId: "cli_1", telemetry,
      page: {
        url: () => app + "/home", frames: () => [], mainFrame: () => ({}),
        evaluate: async () => ({ secrets: [], qrPayloads: [], pushNumbers: [], hasPush: false }),
      },
      interceptor: { getAllowedPopups: () => [] },
    } as unknown as OwnedClientTab;
    const policy = createAllowPolicy([app, api]);
    const evaluate = policy.evaluateNavigation;
    const checked: string[] = [];
    let revoked = false;
    policy.evaluateNavigation = (clientId, profileId, url) => {
      if (url === api || url === cdn) checked.push(url);
      const decision = evaluate(clientId, profileId, url);
      return revoked && url === api ? { ...decision, allowed: false } : decision;
    };
    const before = await inspectPage({ tab, policy });
    expect(before.counts.networkTotal).toBe(100);
    expect(before.networkRequests.every(entry => entry.origin === api)).toBe(true);
    expect(checked).toEqual([cdn, api]);
    revoked = true;
    const after = await inspectPage({ tab, policy });
    expect(checked).toEqual([cdn, api, cdn, api]);
    expect(after.counts.networkTotal).toBe(0);
    expect(after.networkRequests).toEqual([]);
  });

  test("P0 #7 & P0 #1: inspect_page isolates popup telemetry, clears on origin navigation, strips URL query, fails closed on redaction failure, and supports declarative element inspection", async () => {
    const mainListeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const popupListeners = new Map<string, Array<(...args: unknown[]) => void>>();
    let mainUrl = "https://old.example.com/secret-page?token=abc";
    const mainFrameObj = { url: () => mainUrl };

    const makeMockPage = (
      getUrl: () => string,
      listeners: Map<string, Array<(...args: unknown[]) => void>>,
      frameObj: { url: () => string },
      opts?: { throwRedactionScan?: boolean },
    ) => {
      const fakeElementHandle = {
        ownerFrame: async () => frameObj,
        dispose: async () => {},
        evaluate: async () => ({
          tag: "input",
          role: "textbox",
          accessibleName: "",
          visible: true,
          disabled: false,
          checked: null,
          redactedValue: true,
          rect: { x: 10, y: 20, width: 180, height: 34 },
          computedStyle: {
            display: "block",
            visibility: "visible",
            opacity: "1",
            position: "static",
            color: "rgb(0, 0, 0)",
            backgroundColor: "rgb(255, 255, 255)",
            fontSize: "14px",
            zIndex: "auto",
            overflow: "visible",
            pointerEvents: "auto",
          },
          attributes: { id: "pw", type: "password", placeholder: "[REDACTED]" },
        }),
      };
      return {
        url: getUrl,
        isClosed: () => false,
        mainFrame: () => frameObj,
        frames: () => [],
        on: (event: string, fn: (...args: unknown[]) => void) => {
          const list = listeners.get(event) ?? [];
          list.push(fn);
          listeners.set(event, list);
        },
        once: () => {},
        off: (event: string, fn: (...args: unknown[]) => void) => {
          listeners.set(event, (listeners.get(event) ?? []).filter((f) => f !== fn));
        },
        locator: () => ({
          count: async () => 1,
          first: () => ({ elementHandle: async () => fakeElementHandle }),
        }),
        evaluate: async () => {
          if (opts?.throwRedactionScan) {
            throw new Error("Context destroyed during scan");
          }
          return { secrets: [], qrPayloads: [], pushNumbers: [], hasPush: false };
        },
      } as unknown as Page;
    };

    const mainPage = makeMockPage(() => mainUrl, mainListeners, mainFrameObj);
    const popupFrameObj = { url: () => "https://popup.example.com/oauth?code=secret123" };
    const popupPage = makeMockPage(() => "https://popup.example.com/oauth?code=secret123", popupListeners, popupFrameObj);

    const mainBuf = getOrAttachPageTelemetry(mainPage);
    const popupBuf = getOrAttachPageTelemetry(popupPage);
    expect(mainBuf).not.toBe(popupBuf);

    // Emit console + network on old origin, then navigate main frame to new origin.
    for (const fn of mainListeners.get("console") ?? []) {
      fn({ type: () => "error", text: () => "old-origin-secret-log" });
    }
    const oldReq = { url: () => "https://old.example.com/api/private", method: () => "GET", resourceType: () => "fetch" };
    for (const fn of mainListeners.get("response") ?? []) {
      fn({ request: () => oldReq, status: () => 200 });
    }

    // Navigate main frame to new origin -> prior-origin buffers MUST clear automatically!
    mainUrl = "https://new.example.com/home?session=dontleak#top";
    for (const fn of mainListeners.get("framenavigated") ?? []) {
      fn(mainFrameObj);
    }
    for (const fn of mainListeners.get("console") ?? []) {
      fn({ type: () => "warning", text: () => "new-origin-warning" });
    }
    const disallowedReq = { url: () => "https://revoked.example.com/data", method: () => "GET", resourceType: () => "fetch" };
    const allowedReq = { url: () => "https://new.example.com/api/ok", method: () => "GET", resourceType: () => "fetch" };
    for (const fn of mainListeners.get("response") ?? []) {
      fn({ request: () => disallowedReq, status: () => 200 });
      fn({ request: () => allowedReq, status: () => 200 });
    }

    // Emit popup-only error on popup page.
    for (const fn of popupListeners.get("console") ?? []) {
      fn({ type: () => "error", text: () => "popup-only-error" });
    }

    const tab = {
      profileId: "work",
      clientId: "cli_1",
      page: mainPage,
      telemetry: mainBuf,
      interceptor: { getAllowedPopups: () => [popupPage] },
      lastHttpStatus: 200,
    } as unknown as OwnedClientTab;

    const policy = createAllowPolicy(["https://new.example.com", "https://popup.example.com"]);
    const mainInspect = await inspectPage({ tab, policy, options: { selector: "#pw" } });
    // Returned URL MUST strip query string & fragment!
    expect(mainInspect.url).toBe("https://new.example.com/home");
    // Prior-origin & popup entries must NEVER appear; revoked network origin must be filtered out.
    expect(mainInspect.consoleMessages.map((m) => m.text)).toEqual(["new-origin-warning"]);
    expect(mainInspect.networkRequests.map((n) => n.origin)).toEqual(["https://new.example.com"]);
    // Declarative element inspection returns bounded properties & flags secret inputs with redactedValue: true.
    expect(mainInspect.element?.tag).toBe("input");
    expect(mainInspect.element?.redactedValue).toBe(true);
    expect(mainInspect.element?.computedStyle.display).toBe("block");

    // Popup inspection uses popup's own isolated telemetry buffer, NOT main tab's!
    const popupInspect = await inspectPage({ tab, policy, options: { popupIndex: 0 } });
    expect(popupInspect.url).toBe("https://popup.example.com/oauth");
    expect(popupInspect.consoleMessages.map((m) => m.text)).toEqual(["popup-only-error"]);

    // Fail-closed: if scanPageRedactions throws, consoleMessages MUST be suppressed to []!
    const failClosedListeners = new Map<string, Array<(...args: unknown[]) => void>>();
    const failFrame = { url: () => "https://new.example.com/fail" };
    const failPage = makeMockPage(() => "https://new.example.com/fail", failClosedListeners, failFrame, {
      throwRedactionScan: true,
    });
    const failBuf = getOrAttachPageTelemetry(failPage);
    for (const fn of failClosedListeners.get("console") ?? []) {
      fn({ type: () => "error", text: () => "potentially unredacted secret" });
    }
    const failTab = {
      profileId: "work",
      clientId: "cli_1",
      page: failPage,
      telemetry: failBuf,
      interceptor: { getAllowedPopups: () => [] },
      lastHttpStatus: 200,
    } as unknown as OwnedClientTab;
    const failRes = await inspectPage({ tab: failTab, policy });
    expect(failRes.consoleMessages).toEqual([]);
    expect(failRes.counts.consoleTotal).toBe(0);
  });
});

describe("Live Agent Visual Overlay helpers & screenshot hiding", () => {
  test("sanitizes labels, enforces blind fill copy, strips query strings, and hides/restores overlay during screenshot", async () => {
    expect(
      buildSafeAgentActionLabel({ type: "fill", targetLabel: "Password", blind: true }),
    ).toBe("Filling securely (blind)");
    expect(
      buildSafeAgentActionLabel({ type: "fill", targetLabel: "API Token Bearer sk_live_abc1234567890", redact: true }),
    ).toBe("Filling securely (blind)");
    expect(buildSafeAgentActionLabel({ type: "fill_form", fieldCount: 4 })).toBe("Filling 4 fields");
    expect(buildSafeAgentActionLabel({ type: "scroll", direction: "down" })).toBe("Scrolling down");
    // Strict allowlisted labels: arbitrary DOM targetLabel & character keys are NEVER embedded!
    expect(buildSafeAgentActionLabel({ type: "click", targetLabel: "Publish release secret@acme.com" })).toBe(
      "Clicking element",
    );
    expect(buildSafeAgentActionLabel({ type: "press", key: "Control+Enter" })).toBe("Pressing Control+Enter");
    expect(buildSafeAgentActionLabel({ type: "press", key: "4" })).toBe("Pressing key");

    // Overlay injection stores ZERO references on globalThis / window (no Symbol.for backdoor).
    let capturedSource = "";
    const inspectPageEval = {
      isClosed: () => false,
      evaluate: async (fn: unknown) => {
        capturedSource = String(fn);
      },
    } as unknown as Page;
    await showAgentVisualAction(inspectPageEval, { type: "click", label: "Clicking element", x: 40, y: 50 });
    expect(capturedSource).not.toContain("Symbol.for");
    expect(capturedSource).not.toContain("globalThis");
    expect(capturedSource).not.toContain('createElement("style")');
    expect(capturedSource).not.toContain("cssText");
    expect(capturedSource).toContain('attachShadow({ mode: "closed" })');

    expect(
      sanitizeTelemetryTabUrl("https://user:pass@app.example.com/projects/42/?token=secret#hash"),
    ).toBe("https://app.example.com/projects/42");
    expect(sanitizeTelemetryTabUrl("chrome://settings")).toBeUndefined();

    const evt = createAgentVisualActionEvent({
      type: "click",
      label: 'Clicking "Save"',
      x: 120,
      y: 240,
      tabUrl: "https://app.example.com/edit?secret=1",
    });
    expect(evt.tabUrl).toBe("https://app.example.com/edit");
    expect(evt.x).toBe(120);
    expect(evt.y).toBe(240);

    const evalCalls: string[] = [];
    const mockPage = {
      isClosed: () => false,
      evaluate: async (_fn: unknown, arg: string) => {
        evalCalls.push(arg);
        return true;
      },
    } as unknown as Page;

    const captured = await withOverlayHiddenForScreenshot(mockPage, async () => {
      expect(evalCalls).toEqual([AGENT_OVERLAY_HOST_ID]);
      return "screenshot-ok";
    });
    expect(captured).toBe("screenshot-ok");
    expect(evalCalls).toEqual([AGENT_OVERLAY_HOST_ID, AGENT_OVERLAY_HOST_ID]);
    expect(AGENT_OVERLAY_ATTR).toBe("data-hansonhub-overlay");
  });
});

describe("Playwright CDP parity: navigate history, viewport CDP emulation, screenshot clip, & interact actions", () => {
  test("navigate supports back/forward/reload and enforces policy on landed history URL", async () => {
    let currentUrl = "https://app.example.com/step2";
    const historyCalls: string[] = [];
    const fakePage = {
      mainFrame: () => "main",
      on: () => {},
      off: () => {},
      url: () => currentUrl,
      title: async () => "Step 1",
      isClosed: () => false,
      frames: () => [],
      evaluate: async () => ({
        hasErrorPanel: false,
        hasVisiblePassword: false,
        hasVisibleIdentifierInput: false,
        hasVisibleLoginForm: false,
        hasLoginPassword: false,
        hasDedicatedSignInForm: false,
        hasTwoStepSignInForm: false,
        hasVisibleChallenge: false,
        hasFederatedLogin: false,
        hasHeaderLoginCta: false,
        trimmedText: "Hello",
        bodyTextLength: 5,
        hasInteractiveContent: true,
        secrets: [],
        qrPayloads: [],
        pushNumbers: [],
        hasPush: false,
      }),
      goBack: async () => {
        historyCalls.push("back");
        currentUrl = "https://app.example.com/step1";
        return { status: () => 200 };
      },
      goForward: async () => {
        historyCalls.push("forward");
        currentUrl = "https://evil.example.com/phish";
        return { status: () => 200 };
      },
      reload: async () => {
        historyCalls.push("reload");
        return { status: () => 200 };
      },
      goto: async (target: string) => {
        currentUrl = target;
        return null;
      },
      waitForLoadState: async () => {},
    } as unknown as Page;

    const tab = {
      profileId: "work",
      clientId: "cli_1",
      page: fakePage,
      interceptor: {
        ensureAttached: async () => {},
        clearLastBlocked: () => {},
        getLastBlockedDocument: () => null,
        getRecentBlocked: () => [],
      },
      lastHttpStatus: 200,
    } as unknown as OwnedClientTab;

    const policy = createAllowPolicy(["https://app.example.com"]);
    const backRes = await navigatePage({ tab, policy, action: "back" });
    expect(backRes.url).toBe("https://app.example.com/step1");
    expect(historyCalls).toEqual(["back"]);

    const reloadRes = await navigatePage({ tab, policy, action: "reload" });
    expect(reloadRes.url).toBe("https://app.example.com/step1");
    expect(historyCalls).toEqual(["back", "reload"]);

    // Forward landing on an unapproved origin MUST fail closed and reset tab to about:blank.
    await expect(navigatePage({ tab, policy, action: "forward" })).rejects.toMatchObject({
      code: "ORIGIN_NOT_ALLOWED",
    });
    expect(currentUrl).toBe("about:blank");
  });

  test("set_viewport keeps persistent per-tab emulationCdp for offline/timezone/locale and detaches on reset", async () => {
    const cdpCommands: Array<{ method: string; params?: unknown }> = [];
    let detachCount = 0;
    let createCdpCount = 0;
    const mediaCalls: unknown[] = [];

    const fakeCdp = {
      send: async (method: string, params?: unknown) => {
        cdpCommands.push({ method, params });
        return {};
      },
      detach: async () => {
        detachCount += 1;
      },
    } as unknown as CDPSession;

    const fakePage = {
      viewportSize: () => ({ width: 1280, height: 800 }),
      evaluate: async () => null,
      setViewportSize: async () => {},
      emulateMedia: async (opts: unknown) => {
        mediaCalls.push(opts);
      },
      context: () => ({
        newCDPSession: async () => {
          createCdpCount += 1;
          return fakeCdp;
        },
      }),
    } as unknown as Page;

    const tab = {
      profileId: "work",
      clientId: "cli_1",
      page: fakePage,
      emulationCdp: null,
      interceptor: { getAllowedPopups: () => [] },
    } as unknown as OwnedClientTab;

    expect(resolveViewportSpec({ offline: true, reducedMotion: "reduce", timezoneId: "UTC", locale: "en-GB" })).toMatchObject({
      offline: true,
      reducedMotion: "reduce",
      timezoneId: "UTC",
      locale: "en-GB",
    });

    await setPageViewport({
      tab,
      options: { reducedMotion: "reduce", offline: true, timezoneId: "America/New_York", locale: "en-US" },
    });
    expect(createCdpCount).toBe(1);
    expect(detachCount).toBe(0);
    expect(tab.emulationCdp).toBe(fakeCdp);
    expect(mediaCalls[0]).toEqual({ reducedMotion: "reduce" });
    expect(cdpCommands.some((c) => c.method === "Network.emulateNetworkConditions")).toBe(true);
    expect(cdpCommands.some((c) => c.method === "Emulation.setTimezoneOverride")).toBe(true);
    expect(cdpCommands.some((c) => c.method === "Emulation.setLocaleOverride")).toBe(true);

    // Second emulation update reuses the same persistent CDP session (no recreation or detach).
    await setPageViewport({ tab, options: { offline: false } });
    expect(createCdpCount).toBe(1);
    expect(detachCount).toBe(0);

    // Reset clears all overrides and cleanly detaches tab.emulationCdp.
    await setPageViewport({ tab, options: { preset: "reset" } });
    expect(detachCount).toBe(1);
    expect(tab.emulationCdp).toBeNull();
  });

  test("interact: evaluate blocks sensitive storage statically, redacts secrets/tokens, and caps output", async () => {
    const policy = createAllowPolicy(["https://app.example.com"]);
    const fakePage = {
      url: () => "https://app.example.com/app",
      isClosed: () => false,
      frames: () => [],
      mainFrame: () => ({}),
      context: () => ({
        newCDPSession: async () => ({
          send: async (_method: string, params: { expression: string }) => {
            if (params.expression.includes("repeat(1200)")) {
              return { result: { value: { serialized: "row item; ".repeat(1200), secrets: [] } } };
            }
            return {
              result: {
                value: {
                  serialized: "title=Dashboard pw=my_pw_secret_42 token=Bearer eyJhbGciOiJIUzI1NiJ9.a.b",
                  secrets: ["my_pw_secret_42"],
                },
              },
            };
          },
          detach: async () => {},
        }),
      }),
      evaluate: async () => ({ secrets: [], qrPayloads: [], pushNumbers: [], hasPush: false }),
    } as unknown as Page;

    const tab = {
      profileId: "work",
      clientId: "cli_1",
      page: fakePage,
      interceptor: {
        ensureAttached: async () => {},
        clearLastBlocked: () => {},
        getLastBlocked: () => null,
        getAllowedPopups: () => [],
      },
      pendingDialog: null,
      armedDialog: null,
      lastHandledDialog: null,
    } as unknown as OwnedClientTab;

    // Direct cookie/storage/credential reads are statically blocked.
    for (const blockedExpr of [
      "document.cookie",
      "window.localStorage.getItem('x')",
      "sessionStorage.token",
      "navigator.credentials.get()",
      "navigator.clipboard.readText()",
    ]) {
      await expect(
        executeInteraction({
          tab,
          policy,
          action: { type: "evaluate", selector: "", expression: blockedExpr },
        }),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    }

    // Secret field values and bearer tokens are stripped from evaluate output.
    const res = await executeInteraction({
      tab,
      policy,
      action: { type: "evaluate", selector: "", expression: "document.title" },
    });
    expect(res.evaluateResult).toContain("title=Dashboard");
    expect(res.evaluateResult).not.toContain("my_pw_secret_42");
    expect(res.evaluateResult).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(res.evaluateTruncated).toBe(false);

    // Output > 8192 chars is cleanly truncated with evaluateTruncated: true.
    const bigRes = await executeInteraction({
      tab,
      policy,
      action: { type: "evaluate", selector: "", expression: "'row item; '.repeat(1200)" },
    });
    expect(bigRes.evaluateTruncated).toBe(true);
    expect(String(bigRes.evaluateResult ?? "").length).toBe(8192);
  });

  test("interact: dialog promptText, rich wait (timeMs/url), modifiers on press, and implicitSubmit false-positive fix", async () => {
    const policy = createAllowPolicy(["https://app.example.com"]);
    const acceptedWith: Array<string | undefined> = [];
    const pressedKeys: string[] = [];
    const currentUrl = "https://app.example.com/orders/42";
    const store = new SqliteStateStore(":memory:");
    const realPolicy = new PolicyEvaluator(store);

    try {
      const profile = store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/work" });
      const { client } = store.createClient("Agent");
      const cur = store.controls.read();
      store.controls.save(cur.revision, {
        ...cur.controls,
        hub: { strictMode: false, read: true, write: true, files: false, submitAndDelete: false },
      });

      const fakeTextInputHandle = {
        isVisible: async () => true,
        ownerFrame: async () => "main",
        dispose: async () => {},
        boundingBox: async () => ({ x: 10, y: 10, width: 120, height: 32 }),
        click: async () => {},
        evaluate: async (fn: (el: unknown, arg?: unknown) => unknown, arg?: unknown) => {
          // Simulate `<input type="text">` inside a `<form>` — clicking it MUST NOT be implicitSubmit!
          if (fn.toString().includes("elementFromPoint")) return null;
          if (fn.toString().includes("HTMLButtonElement")) {
            return arg === true; // Only Enter press submits, NEVER click!
          }
          return "search-box";
        },
      };

      const fakePage = {
        url: () => currentUrl,
        isClosed: () => false,
        mainFrame: () => "main",
        frames: () => [],
        locator: () => {
          const loc = {
            count: async () => 1,
            filter: () => loc,
            elementHandle: async () => fakeTextInputHandle,
            first: () => ({
              elementHandle: async () => fakeTextInputHandle,
            }),
          };
          return loc;
        },
        keyboard: {
          press: async (key: string) => {
            pressedKeys.push(key);
          },
        },
        evaluate: async () => ({ text: "", blockedSecret: false, isPaymentFrame: false, label: "", implicitSubmit: false }),
      } as unknown as Page;

      const tab = {
        profileId: profile.id,
        clientId: client.id,
        page: fakePage,
        interceptor: {
          ensureAttached: async () => {},
          clearLastBlocked: () => {},
          getLastBlocked: () => null,
          getAllowedPopups: () => [],
        },
        pendingDialog: {
          type: () => "prompt",
          message: () => "Enter label",
          accept: async (promptText?: string) => {
            acceptedWith.push(promptText);
          },
          dismiss: async () => {},
        },
        armedDialog: null,
        lastHandledDialog: null,
      } as unknown as OwnedClientTab;

      // 1. Explicit promptText forwarded to dialog.accept
      const dialogRes = await executeInteraction({
        tab,
        policy,
        action: { type: "dialog", selector: "", dialogAction: "accept", promptText: "Q4 Report" },
      });
      expect(dialogRes.executed).toBe(true);
      expect(acceptedWith).toEqual(["Q4 Report"]);

      // 2. Rich wait: url glob + timeMs
      const urlWait = await executeInteraction({
        tab,
        policy,
        action: { type: "wait", selector: "", url: "https://app.example.com/orders/*" },
      });
      expect(urlWait.executed).toBe(true);

      const timeWait = await executeInteraction({
        tab,
        policy,
        action: { type: "wait", selector: "", timeMs: 50 },
      });
      expect(timeWait.executed).toBe(true);

      // 3. Modifiers combined on press
      await executeInteraction({
        tab,
        policy,
        action: { type: "press", selector: "", key: "KeyK", modifiers: ["Meta", "Shift"] },
      });
      expect(pressedKeys).toEqual(["Meta+Shift+KeyK"]);

      // 4. Clicking `<input type="text">` inside a `<form>` does NOT falsely trigger Submit & delete approval!
      const clickRes = await executeInteraction({
        tab,
        policy: realPolicy,
        store,
        action: { type: "click", selector: "#search" },
      });
      expect(clickRes.executed).toBe(true);
      expect(store.listApprovals({ status: "pending" })).toHaveLength(0);
      const controller = new AbortController();
      Object.assign(fakeTextInputHandle, { scrollIntoViewIfNeeded: async () => controller.abort() });
      const click = () => executeInteraction({ tab, policy: realPolicy, store, action: { type: "click", selector: "#search" } });
      await expect(mcpRequestSignal.run(controller.signal, click)).rejects.toMatchObject({ code: "REQUEST_ABORTED" });
      expect(store.recovery.state(profile.id).pending).toBeNull();
      fakeTextInputHandle.click = async () => { throw new Error("Timeout 5000ms exceeded: overlay intercepts pointer events"); };
      await expect(click()).rejects.toThrow();
      expect(store.recovery.getLastInterruptedAction(profile.id)).toMatchObject({
        dispatchOutcome: "definitely_not_dispatched", subcode: "pre_dispatch_timeout",
      });
      expect(store.recovery.state(profile.id).pending).toBeNull();
      fakeTextInputHandle.click = async () => { throw new Error("Timeout 5000ms exceeded: click action done, waiting for navigation"); };
      await expect(click()).rejects.toMatchObject({ code: "UNKNOWN_OUTCOME" });
      expect(store.recovery.isInFlight(profile.id)).toBe(false);
      expect(store.recovery.getLastInterruptedAction(profile.id)?.action).toBe("click");
      expect(store.recovery.state(profile.id).pending).toBeNull();
      expect(store.recovery.listFencedOps(profile.id)).toEqual([]);
      const askPolicy = Object.create(realPolicy) as typeof realPolicy;
      askPolicy.evaluateInteraction = input => ({ ...realPolicy.evaluateInteraction(input), reasonCode: "APPROVAL_CONSUMED" });
      await expect(executeInteraction({ tab, policy: askPolicy, store, action: { type: "click", selector: "#search" } }))
        .rejects.toMatchObject({ code: "UNKNOWN_OUTCOME", details: { advisory: false } });
      expect(store.recovery.state(profile.id).pending).toBeNull();
      const [fence] = store.recovery.listFencedOps(profile.id);
      if (!fence) throw new Error("Missing Ask fence");
      expect(fence.subcode).toBe("post_dispatch_timeout");
      fakeTextInputHandle.click = async () => {};
      await click();
      expect(store.recovery.listFencedOps(profile.id)).toEqual([fence]);
    } finally {
      store.close();
    }
  });

  test("screenshot supports fullPage and element clip while rejecting conflicting ref+selector", async () => {
    const shotArgs: unknown[] = [];
    const fakeHandle = {
      isVisible: async () => true,
      ownerFrame: async () => "main",
      scrollIntoViewIfNeeded: async () => {},
      boundingBox: async () => ({ x: 15, y: 25, width: 200, height: 80 }),
      dispose: async () => {},
    };
    const fakePage = {
      url: () => "https://app.example.com/card",
      isClosed: () => false,
      mainFrame: () => "main",
      viewportSize: () => ({ width: 1280, height: 800 }),
      evaluate: async () => {},
      locator: () => {
        const loc = {
          count: async () => 1,
          filter: () => loc,
          elementHandle: async () => fakeHandle,
          first: () => ({ elementHandle: async () => fakeHandle }),
        };
        return loc;
      },
      screenshot: async (opts: unknown) => {
        shotArgs.push(opts);
        const clip = (opts as { clip?: { width: number; height: number } })?.clip;
        const w = clip ? Math.round(clip.width) : 1280;
        const h = clip ? Math.round(clip.height) : 800;
        const buf = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0, 0, 0, 0, 0x01, 0x01, 0x11, 0x00]);
        buf.writeUInt16BE(h, 7);
        buf.writeUInt16BE(w, 9);
        return buf;
      },
    } as unknown as Page;

    const tab = {
      profileId: "work",
      clientId: "cli_1",
      page: fakePage,
      interceptor: { getAllowedPopups: () => [] },
    } as unknown as OwnedClientTab;
    const policy = createAllowPolicy(["https://app.example.com"]);

    await expect(
      takeScreenshot({ tab, policy, options: { ref: "@e1", selector: "#card" } }),
    ).rejects.toBeInstanceOf(HansonError);

    const fullRes = await takeScreenshot({ tab, policy, options: { fullPage: true } });
    expect(fullRes.width).toBe(1280);
    expect((shotArgs[0] as { fullPage?: boolean }).fullPage).toBe(true);

    const clipRes = await takeScreenshot({ tab, policy, options: { selector: "#card" } });
    expect(clipRes.width).toBe(200);
    expect(clipRes.height).toBe(80);
    expect((shotArgs[1] as { clip?: unknown }).clip).toEqual({ x: 15, y: 25, width: 200, height: 80 });
  });

  test("read_page surfaces activeDialog, recentConsoleErrors, and redacted queryMatches", async () => {
    const buffer = new PageTelemetryBuffer();
    buffer.recordConsole("error", "Uncaught TypeError: boom");

    const fakePage = {
      url: () => "https://app.example.com/inbox",
      isClosed: () => false,
      title: async () => "Inbox",
      mainFrame: () => "main",
      frames: () => [],
      locator: () => ({
        ariaSnapshot: async () => "- main\n  - heading \"Inbox\"",
        first: () => ({ isVisible: async () => false }),
      }),
      evaluate: async (fn: unknown, arg?: Record<string, unknown>) => {
        const src = String(fn);
        if (src.includes("hasErrorPanel")) {
          return {
            hasErrorPanel: false,
            hasVisiblePassword: false,
            hasVisibleIdentifierInput: false,
            hasVisibleLoginForm: false,
            hasLoginPassword: false,
            hasDedicatedSignInForm: false,
            hasTwoStepSignInForm: false,
            hasVisibleChallenge: false,
            hasFederatedLogin: false,
            hasHeaderLoginCta: false,
            trimmedText: "Invoice #42",
            bodyTextLength: 11,
            hasInteractiveContent: true,
          };
        }
        if (arg && "q" in arg) {
          return [{ role: "listitem", text: "Invoice #42 due tomorrow", inViewport: true }];
        }
        if (arg && "limit" in arg) {
          return {
            text: "Invoice #42 due tomorrow",
            scan: { secrets: [], qrPayloads: [], pushNumbers: [], hasPush: false },
          };
        }
        return { secrets: [], qrPayloads: [], pushNumbers: [], hasPush: false };
      },
    } as unknown as Page;

    const tab = {
      profileId: "work",
      clientId: "cli_1",
      page: fakePage,
      telemetry: buffer,
      pendingDialog: { type: () => "confirm", message: () => "Delete draft?" },
      interceptor: {
        getRecentBlocked: () => [],
        getAllowedPopups: () => [],
      },
      lastHttpStatus: 200,
    } as unknown as OwnedClientTab;

    // P1 Active-Dialog Short-Circuit: when a native dialog is open, read_page returns IMMEDIATELY
    // with activeDialog + recentConsoleErrors without calling page.evaluate() (which would hang!).
    let evaluateCalledWhileDialogOpen = false;
    const dialogBlockedPage = {
      ...fakePage,
      evaluate: async () => {
        evaluateCalledWhileDialogOpen = true;
        throw new Error("Should not call evaluate while native dialog blocks renderer");
      },
    } as unknown as Page;
    const dialogRes = await readPage({
      tab: { ...tab, page: dialogBlockedPage },
      policy: createAllowPolicy(["https://app.example.com"]),
      options: { query: "Invoice" },
    });
    expect(evaluateCalledWhileDialogOpen).toBe(false);
    expect(dialogRes.activeDialog).toEqual({ type: "confirm", message: "Delete draft?" });
    expect(dialogRes.recentConsoleErrors).toBe(1);

    // When no native dialog is open, read_page extracts redacted queryMatches + recentConsoleErrors.
    const normalRes = await readPage({
      tab: { ...tab, pendingDialog: null },
      policy: createAllowPolicy(["https://app.example.com"]),
      options: { query: "Invoice" },
    });
    expect(normalRes.activeDialog).toBeUndefined();
    expect(normalRes.recentConsoleErrors).toBe(1);
    expect(normalRes.queryMatches).toEqual([
      { role: "listitem", name: "listitem", snippet: "Invoice #42 due tomorrow" },
    ]);
  });

  test("P0 #1, P1 & P2 regressions: evaluate governance/recovery, fill_form partial UNKNOWN_OUTCOME & cross-origin write check, preflight approval preservation, wait hidden ref, check coords, popup emulationCdp", async () => {
    const store = new SqliteStateStore(":memory:");
    const realPolicy = new PolicyEvaluator(store);
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/work-p1" });
      const { client: basicClient } = store.createClient("BasicBot");
      const { client: advClient } = store.createClient("AdvBot");
      const cur = store.controls.read();
      store.controls.save(cur.revision, {
        ...cur.controls,
        hub: { strictMode: false, read: true, write: true, files: true, submitAndDelete: true },
        advanced: [advClient.id],
      });

      // 1. P0 #1: non-Advanced client is denied evaluate even when Write=On; Advanced client still requires Ask approval!
      const basicEval = realPolicy.evaluateInteraction({
        clientId: basicClient.id,
        profileId: "work",
        currentUrl: "https://app.example.com/page",
        actionType: "evaluate",
        targetHash: realPolicy.hashActionTarget("evaluate", "", undefined, undefined, { expression: "1+1" }),
      });
      expect(basicEval.allowed).toBe(false);
      expect(basicEval.reasonCode).toBe("ADVANCED_CLIENT_REQUIRED");

      const advEval = realPolicy.evaluateInteraction({
        clientId: advClient.id,
        profileId: "work",
        currentUrl: "https://app.example.com/page",
        actionType: "evaluate",
        targetHash: realPolicy.hashActionTarget("evaluate", "", undefined, undefined, { expression: "1+1" }),
      });
      expect(advEval.allowed).toBe(false);
      expect(advEval.requiresApproval).toBe(true);

      // 2. P1 fill_form: mid-batch failure after field 1 returns UNKNOWN_OUTCOME without a profile lock.
      let fillAttempts = 0;
      const makeFieldHandle = (shouldFail: boolean) => ({
        isVisible: async () => true,
        ownerFrame: async () => "main",
        boundingBox: async () => ({ x: 10, y: 10, width: 100, height: 30 }),
        dispose: async () => {},
        fill: async () => {
          fillAttempts += 1;
          if (shouldFail) throw new Error("Field detached mid-batch");
        },
        selectOption: async () => {},
        check: async () => {},
        uncheck: async () => {},
        evaluate: async () => false,
      });
      const fieldHandles: Record<string, ReturnType<typeof makeFieldHandle>> = {
        "#f1": makeFieldHandle(false),
        "#f2": makeFieldHandle(true),
      };
      const formPage = {
        url: () => "https://app.example.com/form",
        isClosed: () => false,
        mainFrame: () => "main",
        frames: () => [],
        evaluate: async () => ({ text: "", blockedSecret: false, isPaymentFrame: false, label: "", implicitSubmit: false }),
        locator: (sel: string) => {
          const loc = {
            count: async () => 1,
            filter: () => loc,
            elementHandle: async () => fieldHandles[sel],
            first: () => ({ elementHandle: async () => fieldHandles[sel] }),
          };
          return loc;
        },
      } as unknown as Page;
      const formTab = {
        profileId: "work",
        clientId: advClient.id,
        page: formPage,
        interceptor: { ensureAttached: async () => {}, clearLastBlocked: () => {}, getAllowedPopups: () => [] },
        pendingDialog: null,
        armedDialog: null,
        lastHandledDialog: null,
      } as unknown as OwnedClientTab;

      await expect(
        executeInteraction({
          tab: formTab,
          policy: createAllowPolicy(["https://app.example.com"]),
          store,
          action: {
            type: "fill_form",
            selector: "",
            fields: [
              { selector: "#f1", value: "Alice" },
              { selector: "#f2", value: "Bob" },
            ],
          },
        }),
      ).rejects.toMatchObject({ code: "UNKNOWN_OUTCOME", details: { mutatedFields: 1 } });
      expect(fillAttempts).toBe(2);
      expect(store.recovery.state("work").pending).toBeNull();
      expect(store.recovery.getLastInterruptedAction("work")).toMatchObject({
        action: "fill_form", dispatchOutcome: "possibly_dispatched", targetSummary: null,
      });

      // 3. P1 Preflight ordering: oversized paste fails BEFORE consuming a single-use approval!
      const pasteTargetHash = realPolicy.hashActionTarget("paste", "#bio", "x".repeat(20_000));
      const approval = store.createApproval({
        clientId: advClient.id,
        profileId: "work",
        origin: "https://app.example.com",
        actionType: "paste",
        targetSummary: "paste(#bio)",
        targetHash: pasteTargetHash,
      });
      store.decideApproval(approval.id, "approved");
      store.setDefaultActionRules({ fill: "ask" });
      const bioHandle = makeFieldHandle(false);
      const pastePage = {
        ...formPage,
        locator: () => {
          const loc = {
            count: async () => 1,
            filter: () => loc,
            elementHandle: async () => bioHandle,
            first: () => ({ elementHandle: async () => bioHandle }),
          };
          return loc;
        },
      } as unknown as Page;
      await expect(
        executeInteraction({
          tab: { ...formTab, page: pastePage },
          policy: realPolicy,
          store,
          action: {
            type: "paste",
            selector: "#bio",
            value: "x".repeat(20_000),
            approvalId: approval.id,
          },
        }),
      ).rejects.toMatchObject({ code: "VALIDATION_ERROR", details: { reasonCode: "PASTE_TOO_LARGE" } });
      // Approval MUST still be "approved" (NOT consumed)!
      expect(store.getApproval(approval.id)?.status).toBe("approved");

      // 4. P2 check/uncheck at (x, y) coordinates toggles element via elementFromPoint
      let checkedCalled = false;
      const checkboxHandle = {
        asElement: () => checkboxHandle,
        dispose: async () => {},
        evaluate: async () => ({ native: true, checked: false }),
        check: async () => {
          checkedCalled = true;
        },
        uncheck: async () => {},
      };
      const coordPage = {
        url: () => "https://app.example.com/form",
        isClosed: () => false,
        mainFrame: () => "main",
        frames: () => [],
        evaluate: async () => ({
          outOfBounds: false,
          viewportWidth: 1280,
          viewportHeight: 800,
          blockedSecret: false,
          isPaymentFrame: false,
          label: "Remember me",
          tagName: "input",
          role: "checkbox",
          implicitSubmit: false,
        }),
        evaluateHandle: async () => checkboxHandle,
      } as unknown as Page;
      const coordCheckRes = await executeInteraction({
        tab: { ...formTab, page: coordPage },
        policy: createAllowPolicy(["https://app.example.com"]),
        action: { type: "check", selector: "", x: 120, y: 140 },
      });
      expect(coordCheckRes.executed).toBe(true);
      expect(checkedCalled).toBe(true);

      // 5. P2 wait with @e ref + waitState: "hidden" resolves directly via resolveRef (never throws ELEMENT_HIDDEN)
      let hiddenWaitChecked = false;
      const refFrame = {
        url: () => "https://app.example.com/form",
        isDetached: () => false,
        $$: async (sel: string) => (sel.includes("button:visible") ? [hiddenEl] : []),
      };
      const hiddenEl = {
        isVisible: async () => false,
        waitForElementState: async () => {
          hiddenWaitChecked = true;
        },
        ownerFrame: async () => refFrame,
        dispose: async () => {},
        evaluate: async (fn: unknown) => {
          if (String(fn).includes("isConnected")) return true;
          return {
            role: "button",
            name: "Spinner",
            inMain: true,
            inViewport: true,
            isButtonLike: true,
            inLiveRegion: false,
            matchesQuery: false,
          };
        },
      };
      const refPage = {
        url: () => "https://app.example.com/form",
        isClosed: () => false,
        mainFrame: () => refFrame,
        frames: () => [refFrame],
      } as unknown as Page;
      const refs = await snapshotRefs(refPage, () => true);
      expect(refs).toHaveLength(1);
      const waitHiddenRes = await executeInteraction({
        tab: { ...formTab, page: refPage },
        policy: createAllowPolicy(["https://app.example.com"]),
        action: { type: "wait", selector: refs[0]!.ref, waitState: "hidden" },
      });
      expect(waitHiddenRes.executed).toBe(true);
      expect(hiddenWaitChecked).toBe(false); // already hidden -> returns cleanly!

      // 6. P2 popup emulationCdp persists across calls until preset: "reset"
      let popupCdpCreated = 0;
      let popupCdpDetached = 0;
      const popupCdp = {
        send: async () => ({}),
        detach: async () => {
          popupCdpDetached += 1;
        },
      } as unknown as CDPSession;
      const popupPage = {
        url: () => "https://app.example.com/pop",
        isClosed: () => false,
        viewportSize: () => ({ width: 800, height: 600 }),
        evaluate: async () => null,
        setViewportSize: async () => {},
        emulateMedia: async () => {},
        once: () => {},
        context: () => ({
          newCDPSession: async () => {
            popupCdpCreated += 1;
            return popupCdp;
          },
        }),
      } as unknown as Page;
      const popupTab = {
        ...formTab,
        interceptor: { ensureAttached: async () => {}, clearLastBlocked: () => {}, getAllowedPopups: () => [popupPage] },
      } as unknown as OwnedClientTab;
      await setPageViewport({ tab: popupTab, options: { popupIndex: 0, offline: true } });
      expect(popupCdpCreated).toBe(1);
      expect(popupCdpDetached).toBe(0); // Persists!
      await setPageViewport({ tab: popupTab, options: { popupIndex: 0, timezoneId: "UTC" } });
      expect(popupCdpCreated).toBe(1); // Reused!
      expect(popupCdpDetached).toBe(0);
      await setPageViewport({ tab: popupTab, options: { popupIndex: 0, preset: "reset" } });
      expect(popupCdpDetached).toBe(1); // Detached cleanly on reset!
    } finally {
      store.close();
    }
  });
});

test("main response survives commit with its initiating action, sanitized path and no prior document data", () => {
  const buffer = new PageTelemetryBuffer();
  buffer.onMainFrameNavigation("https://old.example/");
  buffer.recordConsole("info", "prior");
  const request = {};
  const end = buffer.beginAction();
  buffer.markRequestStart(request);
  end();
  buffer.recordResponse({ request, method: "GET", resourceType: "document", status: 401,
    url: "https://new.example/invite/ShortToken?key=no", incoming: true, documentOrigin: "https://new.example" });
  expect(buffer.snapshot().networkRequests).toHaveLength(0);
  buffer.onMainFrameNavigation("https://new.example/invite/ShortToken");
  const page = buffer.snapshot({ expectedOrigin: "https://new.example" });
  expect(page.consoleMessages).toHaveLength(0);
  expect(page.networkRequests).toMatchObject([{ actionId: 1, phase: "response", status: 401, pathname: "/invite/[REDACTED]" }]);
  buffer.onMainFrameNavigation("https://elsewhere.example/");
  expect(buffer.snapshot().networkRequests).toHaveLength(0);
});
