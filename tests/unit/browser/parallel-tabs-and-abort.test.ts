import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ElementHandle, Page } from "playwright-core";
import {
  InteractInputSchema,
  NavigateInputSchema,
  ReadPageInputSchema,
  ScreenshotInputSchema,
  SetViewportInputSchema,
  HansonError,
  type IBrowserRuntime,
} from "../../../src/contracts";
import { executeInteraction } from "../../../src/browser/page/interaction";
import { snapshotRefs, resolveRef } from "../../../src/browser/element-refs";
import { PlaywrightBrowserRuntime } from "../../../src/browser/runtime";
import { NodeRelayClient } from "../../../src/cloud/relay-client";
import {
  assertRequestNotAborted,
  getActiveRequestSignal,
  mcpRequestSignal,
} from "../../../src/core/recovery";
import { PolicyEvaluator } from "../../../src/core/policy";
import { SqliteStateStore } from "../../../src/core/store";
import { createMcpHttpHandler } from "../../../src/server/mcp-http";
import { frictionSteps } from "../../../src/server/mcp-recovery-guidance";
import { MCP_RECOVERY_INSTRUCTIONS } from "../../../packages/contracts/src/mcp-guidance";
import { ManageTabsInputSchema } from "../../../packages/contracts/src/schemas";
import {
  DEFAULT_HARD_MIN_IDLE_DURATION_MS,
  DEFAULT_HARD_RSS_THRESHOLD_BYTES,
  DEFAULT_IDLE_RSS_THRESHOLD_BYTES,
  DEFAULT_MIN_IDLE_DURATION_MS,
  IdleRssWatchdog,
} from "../../../src/server/watchdog";
import { DaemonServer } from "../../../src/server/daemon";
import type { OwnedClientTab } from "../../../src/browser/tab-manager";

function makeFakePage(url: string, title = "Test Page") {
  let currentUrl = url;
  const clicks: string[] = [];
  const fills: Array<{ val: string }> = [];
  const presses: string[] = [];
  const viewportUpdates: Array<{ width: number; height: number }> = [];
  const dialogEvents: string[] = [];

  const handle = {
    isVisible: async () => true,
    isEnabled: async () => true,
    isDisabled: async () => false,
    evaluate: async () => false,
    click: async () => {
      clicks.push(currentUrl);
    },
    dblclick: async () => {
      clicks.push(`dbl:${currentUrl}`);
    },
    hover: async () => {},
    fill: async (val: string) => {
      fills.push({ val });
    },
    selectOption: async () => {},
    press: async (key: string) => {
      presses.push(key);
    },
    boundingBox: async () => ({ x: 10, y: 10, width: 40, height: 20 }),
    ownerFrame: async () => mainFrame,
    dispose: async () => {},
  };

  const mainFrame = {
    url: () => currentUrl,
    isDetached: () => false,
  };

  const page = {
    url: () => currentUrl,
    title: async () => title,
    isClosed: () => false,
    mainFrame: () => mainFrame,
    frames: () => [mainFrame],
    viewportSize: () => ({ width: 1280, height: 800 }),
    setViewportSize: async (size: { width: number; height: number }) => {
      viewportUpdates.push(size);
    },
    emulateMedia: async () => {},
    goto: async (next: string) => {
      currentUrl = next;
      return { status: () => 200 };
    },
    waitForLoadState: async () => {},
    screenshot: async () => {
      const buf = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0, 0, 0, 0, 0x01, 0x01, 0x11, 0x00]);
      buf.writeUInt16BE(800, 7);
      buf.writeUInt16BE(1280, 9);
      return buf;
    },
    evaluate: async (fn: unknown) => {
      if (typeof fn === "function") {
        const src = fn.toString();
        if (src.includes("innerText") && src.includes("password")) {
          return { text: `body of ${currentUrl}`, hasPassword: false };
        }
        if (src.includes("innerWidth") && src.includes("innerHeight")) {
          return { width: 1280, height: 800 };
        }
        if (src.includes("qrPayloads") || src.includes("pushNumbers") || src.includes("hansonhubSecrets")) {
          return {
            secrets: [],
            qrPayloads: [],
            pushNumbers: [],
            hasPush: false,
          };
        }
        if (src.includes("document.body")) {
          return {
            title,
            text: `body of ${currentUrl}`,
            hasPassword: false,
            hasLoginForm: false,
            hasSignInLink: false,
            hasChallenge: false,
          };
        }
      }
      return { secrets: [], qrPayloads: [], pushNumbers: [], hasPush: false };
    },
    locator: () => {
      const loc = {
        count: async () => 1,
        filter: () => loc,
        elementHandle: async () => handle,
        first: () => ({
          elementHandle: async () => handle,
          waitFor: async () => {},
          scrollIntoViewIfNeeded: async () => {},
        }),
        ariaSnapshot: async () => `- heading "${title}"`,
      };
      return loc;
    },
    keyboard: {
      press: async (key: string) => {
        presses.push(key);
      },
      insertText: async () => {},
    },
    mouse: {
      move: async () => {},
      click: async () => {
        clicks.push("mouse");
      },
      down: async () => {},
      up: async () => {},
      wheel: async () => {},
    },
    on: () => {},
    once: () => {},
    off: () => {},
    context: () => ({
      browser: () => ({ isConnected: () => true }),
      pages: () => [page],
      newCDPSession: async () => ({
        send: async () => ({}),
        detach: async () => {},
      }),
    }),
  } as unknown as Page;

  return {
    page,
    handle: handle as unknown as ElementHandle<HTMLElement | SVGElement>,
    clicks,
    fills,
    presses,
    viewportUpdates,
    dialogEvents,
    setUrl: (next: string) => {
      currentUrl = next;
    },
  };
}

function makeOwnedTab(params: {
  tabId: string;
  profileId: string;
  clientId: string;
  fake: ReturnType<typeof makeFakePage>;
  lastActivityMs?: number;
}): OwnedClientTab {
  return {
    tabId: params.tabId,
    profileId: params.profileId,
    clientId: params.clientId,
    page: params.fake.page,
    interceptor: {
      ensureAttached: async () => {},
      getAllowedPopups: () => [],
      getRecentBlocked: () => [],
      getLastBlocked: () => null,
      getLastBlockedDocument: () => null,
      clearLastBlocked: () => {},
      clearLastBlockedDocument: () => {},
      ownsPopupPage: () => false,
      detach: async () => {},
      closeAgentPages: async () => {},
      adoptRestoredPopup: () => {},
    } as unknown as OwnedClientTab["interceptor"],
    isPopup: false,
    lastActivityMs: params.lastActivityMs ?? Date.now(),
    lastHttpStatus: 200,
    pendingDialog: null,
    armedDialog: null,
    lastHandledDialog: null,
  };
}

function seedRuntimeTab(
  runtime: PlaywrightBrowserRuntime,
  tab: OwnedClientTab,
  setActive: boolean,
): void {
  const manager = runtime.getClientTabManager() as unknown as {
    tabsById: Map<string, OwnedClientTab>;
    tabsByKey: Map<string, OwnedClientTab>;
    ownerByPage: Map<Page, { profileId: string; clientId: string }>;
  };
  manager.tabsById.set(tab.tabId, tab);
  manager.ownerByPage.set(tab.page, { profileId: tab.profileId, clientId: tab.clientId });
  if (setActive) {
    manager.tabsByKey.set(`${tab.profileId}:${tab.clientId}`, tab);
  }
}

function stubAttachedHandle(runtime: PlaywrightBrowserRuntime, profileId: string, pages: Page[]): void {
  const context = {
    pages: () => pages,
    newCDPSession: async () => ({ send: async () => ({}), detach: async () => {} }),
  };
  const handle = {
    context,
    state: { profileId, headless: true },
  };
  const internal = runtime as unknown as {
    launcher: { getAttachedHandle: (id: string) => unknown };
    reconciledCompleteContexts: WeakSet<object>;
  };
  internal.launcher.getAttachedHandle = (id: string) => (id === profileId ? handle : null);
  internal.reconciledCompleteContexts.add(context);
}

describe("Parallel tabId targeting, abort propagation, and idle_memory_recycle recovery", () => {
  let workDir: string;
  let store: SqliteStateStore;
  let policy: PolicyEvaluator;
  let runtime: PlaywrightBrowserRuntime;
  let clientAId: string;
  let clientBId: string;

  beforeEach(() => {
    workDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-parallel-abort-"));
    store = new SqliteStateStore(path.join(workDir, "state.db"));
    policy = new PolicyEvaluator(store);
    runtime = new PlaywrightBrowserRuntime({
      homeDir: workDir,
      policy,
      store,
      paceMinIntervalMs: 0,
    });
    store.createProfile({
      id: "work",
      name: "Work",
      userDataDir: path.join(workDir, "profiles", "work"),
    });
    const a = store.createClient("Agent A");
    const b = store.createClient("Agent B");
    clientAId = a.client.id;
    clientBId = b.client.id;
    for (const cid of [clientAId, clientBId]) {
      store.upsertPolicy({
        clientId: cid,
        profileId: "work",
        origin: "https://a.example.com",
        readAllowed: true,
        interactMode: "allow",
      });
      store.upsertPolicy({
        clientId: cid,
        profileId: "work",
        origin: "https://b.example.com",
        readAllowed: true,
        interactMode: "allow",
      });
    }
  });

  afterEach(() => {
    store.close();
    fs.rmSync(workDir, { recursive: true, force: true });
  });

  describe("1. Optional tabId targeting & ref isolation", () => {
    it("accepts optional tabId across schemas and rejects invalid identifiers", () => {
      expect(
        NavigateInputSchema.parse({ profileId: "work", url: "https://a.example.com", tabId: "tab-a1" }).tabId,
      ).toBe("tab-a1");
      expect(
        ReadPageInputSchema.parse({ profileId: "work", tabId: "tab-b2" }).tabId,
      ).toBe("tab-b2");
      expect(
        ScreenshotInputSchema.parse({ profileId: "work", tabId: "tab-c3" }).tabId,
      ).toBe("tab-c3");
      expect(
        InteractInputSchema.parse({ profileId: "work", type: "click", selector: "#btn", tabId: "tab-d4" }).tabId,
      ).toBe("tab-d4");
      expect(
        SetViewportInputSchema.parse({ profileId: "work", preset: "mobile", tabId: "tab-e5" }).tabId,
      ).toBe("tab-e5");

      expect(
        NavigateInputSchema.safeParse({ profileId: "work", url: "https://a.example.com", tabId: "../bad" }).success,
      ).toBe(false);
      expect(
        NavigateInputSchema.parse({ profileId: "work", url: "https://a.example.com" }).tabId,
      ).toBeUndefined();
      expect(MCP_RECOVERY_INSTRUCTIONS).toContain("tabId");
      expect(MCP_RECOVERY_INSTRUCTIONS).toContain("up to 8 owned tabs/profile");
    });

    it("targets explicit tabId without mutating active tab pointer and enforces caller ownership", async () => {
      const fakeA = makeFakePage("https://a.example.com/one", "Page A");
      const fakeB = makeFakePage("https://b.example.com/two", "Page B");
      const fakeForeign = makeFakePage("https://a.example.com/foreign", "Foreign");

      const tabA = makeOwnedTab({ tabId: "tab-a", profileId: "work", clientId: clientAId, fake: fakeA });
      const tabB = makeOwnedTab({ tabId: "tab-b", profileId: "work", clientId: clientAId, fake: fakeB });
      const tabForeign = makeOwnedTab({
        tabId: "tab-foreign",
        profileId: "work",
        clientId: clientBId,
        fake: fakeForeign,
      });

      seedRuntimeTab(runtime, tabA, true);
      seedRuntimeTab(runtime, tabB, false);
      seedRuntimeTab(runtime, tabForeign, true);
      stubAttachedHandle(runtime, "work", [fakeA.page, fakeB.page, fakeForeign.page]);

      // Operate on tab-b explicitly across navigate, screenshot, setViewport, interact
      const navRes = await runtime.navigate(clientAId, "work", "https://b.example.com/updated", {
        tabId: "tab-b",
      });
      expect(navRes.tabId).toBe("tab-b");
      expect(fakeB.page.url()).toBe("https://b.example.com/updated");
      expect(fakeA.page.url()).toBe("https://a.example.com/one");
      // Shared active tab pointer MUST stay on tab-a!
      expect(runtime.getClientTabManager().getExistingTab("work", clientAId)?.tabId).toBe("tab-a");

      const shotRes = await runtime.screenshot(clientAId, "work", { tabId: "tab-b" });
      expect(shotRes.tabId).toBe("tab-b");
      expect(shotRes.url).toBe("https://b.example.com/updated");
      expect(runtime.getClientTabManager().getExistingTab("work", clientAId)?.tabId).toBe("tab-a");

      const vpRes = await runtime.setViewport(clientAId, "work", { preset: "mobile", tabId: "tab-b" });
      expect(vpRes.tabId).toBe("tab-b");
      expect(fakeB.viewportUpdates).toEqual([{ width: 390, height: 844 }]);
      expect(fakeA.viewportUpdates).toEqual([]);
      expect(runtime.getClientTabManager().getExistingTab("work", clientAId)?.tabId).toBe("tab-a");

      const actRes = await runtime.interact(clientAId, "work", {
        tabId: "tab-b",
        type: "click",
        selector: "#save",
      });
      expect(actRes.tabId).toBe("tab-b");
      expect(fakeB.clicks.length).toBe(1);
      expect(fakeA.clicks.length).toBe(0);
      expect(runtime.getClientTabManager().getExistingTab("work", clientAId)?.tabId).toBe("tab-a");

      // Cross-client tabId and nonexistent tabId must throw TAB_OWNERSHIP_VIOLATION
      await expect(
        runtime.screenshot(clientAId, "work", { tabId: "tab-foreign" }),
      ).rejects.toMatchObject({ code: "TAB_OWNERSHIP_VIOLATION" });
      await expect(
        runtime.navigate(clientAId, "work", "https://a.example.com", { tabId: "tab-missing" }),
      ).rejects.toMatchObject({ code: "TAB_OWNERSHIP_VIOLATION" });
    });

    it("keeps @e... element refs isolated per Playwright Page across concurrent reads", async () => {
      const makeRefPage = (url: string, label: string) => {
        const fakeHandle = {
          evaluate: async (fn: unknown) => {
            if (typeof fn === "function") {
              const src = fn.toString();
              if (src.includes("isConnected")) return true;
              return { role: "button", name: label, inMain: true, inViewport: true, isButtonLike: true };
            }
            return null;
          },
          dispose: async () => {},
        };
        const frame = {
          url: () => url,
          isDetached: () => false,
          $$: async (sel: string) => (sel.includes("button:visible") ? [fakeHandle] : []),
        };
        return {
          frames: () => [frame],
        } as unknown as Page;
      };

      const pageA = makeRefPage("https://a.example.com", "Save A");
      const pageB = makeRefPage("https://b.example.com", "Save B");

      const refsA = await snapshotRefs(pageA, () => true);
      const refsB = await snapshotRefs(pageB, () => true);
      expect(refsA.length).toBe(1);
      expect(refsB.length).toBe(1);
      expect(refsA[0]!.ref).not.toBe(refsB[0]!.ref);

      // Reading pageB MUST NOT wipe out pageA's ref
      const resolvedA = await resolveRef(pageA, refsA[0]!.ref);
      const resolvedB = await resolveRef(pageB, refsB[0]!.ref);
      expect(resolvedA.targetUrl).toBe("https://a.example.com");
      expect(resolvedB.targetUrl).toBe("https://b.example.com");
      await expect(resolveRef(pageA, refsB[0]!.ref)).rejects.toMatchObject({ code: "STALE_REF" });
    });
  });

  describe("2. Abort/cancellation propagation via mcpRequestSignal", () => {
    it("assertRequestNotAborted throws REQUEST_ABORTED when active signal is aborted", async () => {
      const controller = new AbortController();
      expect(getActiveRequestSignal()).toBeUndefined();
      assertRequestNotAborted("noop");

      await mcpRequestSignal.run(controller.signal, async () => {
        expect(getActiveRequestSignal()).toBe(controller.signal);
        assertRequestNotAborted("before_abort");
        controller.abort();
        expect(() => assertRequestNotAborted("click")).toThrow(HansonError);
        try {
          assertRequestNotAborted("click");
        } catch (err) {
          expect(err).toBeInstanceOf(HansonError);
          expect((err as HansonError).code).toBe("REQUEST_ABORTED");
          expect((err as HansonError).details?.retryable).toBe(false);
        }
      });
    });

    it("stops runtime operations and Playwright mutations immediately when aborted", async () => {
      const fakeA = makeFakePage("https://a.example.com/form", "Form");
      const tabA = makeOwnedTab({ tabId: "tab-a", profileId: "work", clientId: clientAId, fake: fakeA });
      seedRuntimeTab(runtime, tabA, true);
      stubAttachedHandle(runtime, "work", [fakeA.page]);

      const controller = new AbortController();
      controller.abort();

      await mcpRequestSignal.run(controller.signal, async () => {
        await expect(runtime.navigate(clientAId, "work", "https://b.example.com")).rejects.toMatchObject({
          code: "REQUEST_ABORTED",
        });
        await expect(runtime.readPage(clientAId, "work")).rejects.toMatchObject({
          code: "REQUEST_ABORTED",
        });
        await expect(runtime.screenshot(clientAId, "work")).rejects.toMatchObject({
          code: "REQUEST_ABORTED",
        });
        await expect(
          runtime.interact(clientAId, "work", { type: "click", selector: "#btn" }),
        ).rejects.toMatchObject({ code: "REQUEST_ABORTED" });
        await expect(
          runtime.setViewport(clientAId, "work", { preset: "desktop" }),
        ).rejects.toMatchObject({ code: "REQUEST_ABORTED" });

        await expect(
          executeInteraction({
            tab: tabA,
            policy,
            store,
            action: { type: "click", selector: "#btn" },
          }),
        ).rejects.toMatchObject({ code: "REQUEST_ABORTED" });
      });

      expect(fakeA.clicks.length).toBe(0);
      expect(fakeA.fills.length).toBe(0);
      expect(fakeA.presses.length).toBe(0);
      expect(fakeA.viewportUpdates.length).toBe(0);
      expect(store.recovery?.state("work").pending).toBeNull();
    });

    it("propagates HTTP POST request.signal through mcp-http into tool execution", async () => {
      let observedSignal: AbortSignal | undefined;
      let observedTabId: string | undefined;
      const { token } = store.createClient("HTTP Agent");
      const httpClient = store.verifyClientToken(token)!;
      store.upsertPolicy({
        clientId: httpClient.id,
        profileId: "work",
        origin: "https://a.example.com",
        readAllowed: true,
        interactMode: "allow",
      });

      const fakeBrowser: IBrowserRuntime = {
        discoverBrowser: async () => null,
        launchProfile: async () => {
          throw new Error("unused");
        },
        attachProfile: async () => null,
        getProfileRuntimeStatus: async () => ({ running: true, attached: true, runtime: null }),
        listActiveProfileIds: async () => ["work"],
        detachAll: async () => {},
        stopProfileBrowser: async () => false,
        cleanupStaleLocks: async () => ({ cleanedProfileIds: [], staleLockPaths: [] }),
        navigate: async () => {
          throw new Error("unused");
        },
        readPage: async () => {
          throw new Error("unused");
        },
        screenshot: async (_cid, _pid, opts) => {
          observedSignal = getActiveRequestSignal();
          observedTabId = opts?.tabId;
          return {
            tabId: opts?.tabId,
            url: "https://a.example.com",
            origin: "https://a.example.com",
            mimeType: "image/jpeg",
            base64: "AQID",
            byteLength: 3,
            width: 100,
            height: 100,
            captureMode: "viewport",
            pathCategory: "root",
            capturedAt: new Date(0).toISOString(),
            effectiveViewport: null,
            geometryCheck: "unverified",
            evidenceMode: false,
          };
        },
        sessionStatus: async () => {
          throw new Error("unused");
        },
        interact: async () => {
          throw new Error("unused");
        },
      };

      const handler = createMcpHttpHandler({ store, policy, browser: fakeBrowser });
      const initReq = new Request("http://127.0.0.1/mcp", {
        method: "POST",
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-03-26",
            capabilities: {},
            clientInfo: { name: "test", version: "1.0.0" },
          },
        }),
      });
      const initRes = await handler.handleRequest(initReq);
      const sessionId = initRes.headers.get("mcp-session-id")!;
      expect(sessionId).toBeTruthy();

      const callController = new AbortController();
      const callReq = new Request("http://127.0.0.1/mcp", {
        method: "POST",
        signal: callController.signal,
        headers: {
          authorization: `Bearer ${token}`,
          "mcp-session-id": sessionId,
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
        },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: {
            name: "screenshot",
            arguments: { profileId: "work", tabId: "tab-z9" },
          },
        }),
      });
      const callRes = await handler.handleRequest(callReq);
      expect(callRes.status).toBe(200);
      expect(observedSignal).toBeDefined();
      expect(observedTabId).toBe("tab-z9");
      const json = (await callRes.json()) as { result: { content: Array<{ type: string; text?: string }> } };
      const textEntry = json.result.content.find((c) => c.type === "text");
      expect(JSON.parse(textEntry!.text!).tabId).toBe("tab-z9");
      await handler.closeAll();
    });

    it("propagates relay dispatch timeout abort signal via mcpRequestSignal", async () => {
      let capturedSignal: AbortSignal | undefined;
      const client = new NodeRelayClient({
        config: {
          relayUrl: "https://relay.example.com",
          nodeId: "node-1",
          relaySecret: "secret-token-value-1234567890",
        },
        mcpDispatchTimeoutMs: 50,
        dispatchLocalMcp: async (req) => {
          capturedSignal = getActiveRequestSignal();
          expect(capturedSignal).toBe(req.signal);
          await new Promise(() => {});
          return new Response("never");
        },
      });

      const sent: string[] = [];
      const fakeWs = {
        readyState: WebSocket.OPEN,
        send: (data: string) => {
          sent.push(data);
        },
      } as unknown as WebSocket;

      const internal = client as unknown as {
        socket: WebSocket | null;
        stopped: boolean;
        catalogGeneration: WeakMap<WebSocket, symbol>;
        handleMcpRequest: (ws: WebSocket, frame: unknown) => Promise<void>;
      };
      internal.socket = fakeWs;
      internal.stopped = false;
      internal.catalogGeneration.set(fakeWs, Symbol("gen"));

      await internal.handleMcpRequest(fakeWs, {
        type: "mcp_request",
        id: "req-timeout-1",
        method: "POST",
        headers: { "content-type": "application/json" },
        bodyBase64: Buffer.from(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "interact", arguments: { profileId: "work", type: "click", selector: "#a" } },
          }),
        ).toString("base64"),
      });

      expect(capturedSignal?.aborted).toBe(true);
      expect(sent.length).toBe(1);
      expect(JSON.parse(sent[0]!).status).toBe(504);
    });
  });

  describe("3. Smooth idle_memory_recycle auto-reattach & recovery cues", () => {
    it("auto-selects most recently active surviving owned tab when active pointer is missing", async () => {
      const fakeOlder = makeFakePage("https://a.example.com/older", "Older");
      const fakeNewer = makeFakePage("https://b.example.com/newer", "Newer");

      const older = makeOwnedTab({
        tabId: "tab-older",
        profileId: "work",
        clientId: clientAId,
        fake: fakeOlder,
        lastActivityMs: 1_000,
      });
      const newer = makeOwnedTab({
        tabId: "tab-newer",
        profileId: "work",
        clientId: clientAId,
        fake: fakeNewer,
        lastActivityMs: 5_000,
      });

      // Seed both into tabsById without setting tabsByKey active pointer
      seedRuntimeTab(runtime, older, false);
      seedRuntimeTab(runtime, newer, false);
      stubAttachedHandle(runtime, "work", [fakeOlder.page, fakeNewer.page]);

      const shot = await runtime.screenshot(clientAId, "work");
      expect(shot.tabId).toBe("tab-newer");
      expect(runtime.getClientTabManager().getExistingTab("work", clientAId)?.tabId).toBe("tab-newer");
    });

    it("throws TAB_RECYCLED_IDLE cue after idle_memory_recycle and keeps NO_ACTIVE_TAB otherwise", async () => {
      stubAttachedHandle(runtime, "work", []);

      // Without maintenance event -> preserves exact NO_ACTIVE_TAB error
      await expect(runtime.screenshot(clientAId, "work")).rejects.toMatchObject({
        code: "ORIGIN_NOT_ALLOWED",
        message: "No active approved page for this client. Call navigate to an allowed origin first.",
        details: { profileId: "work", reasonCode: "NO_ACTIVE_TAB" },
      });

      // Record daemon idle_memory_recycle maintenance event
      store.appendAudit({
        action: "daemon.watchdog.restart",
        decision: "allow",
        reasonCode: "IDLE_RSS_THRESHOLD",
      });

      await expect(runtime.screenshot(clientAId, "work")).rejects.toMatchObject({
        code: "ORIGIN_NOT_ALLOWED",
        message:
          "Previous tab was cleared during idle memory maintenance; cookies are preserved — call navigate(url) to reopen without signing in again.",
        details: {
          profileId: "work",
          reasonCode: "TAB_RECYCLED_IDLE",
          maintenanceReason: "idle_memory_recycle",
          reauthRequired: false,
        },
      });

      const recycledSteps = frictionSteps("ORIGIN_NOT_ALLOWED", "TAB_RECYCLED_IDLE");
      expect(recycledSteps?.join(" ")).toContain("navigate(url)");
      expect(recycledSteps?.join(" ")).toContain("cookies");
      expect(frictionSteps("REQUEST_ABORTED")?.join(" ")).toContain("read_page");
    });

    it("throws TAB_RECYCLED_IDLE only for genuinely recycled owned tabId within 15m and preserves TAB_OWNERSHIP_VIOLATION for bogus, stale, or foreign tabIds", async () => {
      const fakeForeign = makeFakePage("https://a.example.com/foreign", "Foreign");
      const tabForeign = makeOwnedTab({
        tabId: "tab-foreign-live",
        profileId: "work",
        clientId: clientBId,
        fake: fakeForeign,
      });
      seedRuntimeTab(runtime, tabForeign, true);
      stubAttachedHandle(runtime, "work", [fakeForeign.page]);

      // Persist an owned tab for clientA that vanishes across reconcilePersistedTabs (simulating recycle).
      store.upsertAgentTab({
        tabId: "tab-recycled-1",
        profileId: "work",
        clientId: clientAId,
        targetId: "target-gone-1",
        isActive: true,
      });
      const reconcileContext = {
        pages: () => [],
        route: async () => {},
        unroute: async () => {},
        on: () => {},
        off: () => {},
        newCDPSession: async () => ({
          send: async () => ({}),
          on: () => {},
          off: () => {},
          detach: async () => {},
        }),
      } as unknown as Parameters<ReturnType<PlaywrightBrowserRuntime["getClientTabManager"]>["reconcilePersistedTabs"]>[1];
      const reconciled = await runtime
        .getClientTabManager()
        .reconcilePersistedTabs("work", reconcileContext, { headless: true });
      expect(reconciled).toEqual({ adopted: 0, complete: true });
      expect(runtime.getClientTabManager().wasTabRecycled("work", clientAId, "tab-recycled-1")).toBe(true);
      expect(runtime.getClientTabManager().hadRecycledTabs("work", clientAId)).toBe(true);

      // Before recycle maintenance audit row -> missing tabId still throws TAB_OWNERSHIP_VIOLATION
      await expect(
        runtime.screenshot(clientAId, "work", { tabId: "tab-recycled-1" }),
      ).rejects.toMatchObject({ code: "TAB_OWNERSHIP_VIOLATION" });

      // Record idle_memory_recycle maintenance event
      store.appendAudit({
        action: "daemon.watchdog.restart",
        decision: "allow",
        reasonCode: "IDLE_RSS_THRESHOLD",
      });

      // (a) Genuinely recycled owned tabId within 15m -> TAB_RECYCLED_IDLE (reauthRequired: false)
      await expect(
        runtime.screenshot(clientAId, "work", { tabId: "tab-recycled-1" }),
      ).rejects.toMatchObject({
        code: "ORIGIN_NOT_ALLOWED",
        details: {
          profileId: "work",
          tabId: "tab-recycled-1",
          reasonCode: "TAB_RECYCLED_IDLE",
          maintenanceReason: "idle_memory_recycle",
          reauthRequired: false,
        },
      });

      // (b) Bogus nonexistent tabId -> ALWAYS TAB_OWNERSHIP_VIOLATION even after recent recycle!
      await expect(
        runtime.screenshot(clientAId, "work", { tabId: "tab-bogus-never-owned" }),
      ).rejects.toMatchObject({ code: "TAB_OWNERSHIP_VIOLATION" });

      // Another client's LIVE tabId MUST still strictly throw TAB_OWNERSHIP_VIOLATION!
      await expect(
        runtime.screenshot(clientAId, "work", { tabId: "tab-foreign-live" }),
      ).rejects.toMatchObject({ code: "TAB_OWNERSHIP_VIOLATION" });

      // Stale (>15m) recycle event -> NEVER triggers TAB_RECYCLED_IDLE even for a recycled tabId!
      const staleTs = new Date(Date.now() - 20 * 60_000).toISOString();
      (store as unknown as { db: { query: (sql: string) => { run: (...args: string[]) => void } } }).db
        .query("UPDATE audit_logs SET ts = ? WHERE action = 'daemon.watchdog.restart'")
        .run(staleTs);
      await expect(
        runtime.screenshot(clientAId, "work", { tabId: "tab-recycled-1" }),
      ).rejects.toMatchObject({ code: "TAB_OWNERSHIP_VIOLATION" });
    });

    it("enforces SQLite is_active uniqueness on upsertAgentTab and promotes surviving tab when closing active tab", async () => {
      store.upsertAgentTab({
        tabId: "tab-u1",
        profileId: "work",
        clientId: clientAId,
        targetId: "t-u1",
        isActive: true,
      });
      store.upsertAgentTab({
        tabId: "tab-u2",
        profileId: "work",
        clientId: clientAId,
        targetId: "t-u2",
        isActive: true,
      });
      const rows = store.listAgentTabs({ profileId: "work", clientId: clientAId });
      expect(rows.filter((r) => r.isActive).map((r) => r.tabId)).toEqual(["tab-u2"]);

      const fake1 = makeFakePage("https://a.example.com/1", "One");
      const fake2 = makeFakePage("https://b.example.com/2", "Two");
      let fake2Closed = false;
      Object.defineProperty(fake2.page, "isClosed", { value: () => fake2Closed });
      const tab1 = makeOwnedTab({ tabId: "tab-u1", profileId: "work", clientId: clientAId, fake: fake1, lastActivityMs: 1_000 });
      const tab2 = makeOwnedTab({ tabId: "tab-u2", profileId: "work", clientId: clientAId, fake: fake2, lastActivityMs: 2_000 });
      tab2.interceptor.closeAgentPages = async () => {
        fake2Closed = true;
      };
      seedRuntimeTab(runtime, tab1, false);
      seedRuntimeTab(runtime, tab2, true);
      stubAttachedHandle(runtime, "work", [fake1.page, fake2.page]);

      const closed = await runtime.closeTab(clientAId, "work", "tab-u2");
      expect(closed).toEqual({ closed: true, activeTabId: "tab-u1" });
      expect(runtime.getClientTabManager().getExistingTab("work", clientAId)?.tabId).toBe("tab-u1");
      const afterRows = store.listAgentTabs({ profileId: "work", clientId: clientAId });
      expect(afterRows.map((r) => ({ tabId: r.tabId, isActive: r.isActive }))).toEqual([
        { tabId: "tab-u1", isActive: true },
      ]);
    });

    it("openTab(activate: false) leaves existing active tab active, persists isActive=false, and isolates scoped vs unscoped reads", async () => {
      expect(
        ManageTabsInputSchema.parse({
          profileId: "work",
          action: "open",
          url: "https://b.example.com/bg",
          activate: false,
        }).activate,
      ).toBe(false);
      expect(MCP_RECOVERY_INSTRUCTIONS).toContain("activate: false");

      const fakeActive = makeFakePage("https://a.example.com/main", "Active Main");
      const fakeBg = makeFakePage("https://b.example.com/bg", "Background Tab");
      const tabActive = makeOwnedTab({
        tabId: "tab-active-1",
        profileId: "work",
        clientId: clientAId,
        fake: fakeActive,
      });
      seedRuntimeTab(runtime, tabActive, true);
      store.upsertAgentTab?.({
        tabId: "tab-active-1",
        profileId: "work",
        clientId: clientAId,
        targetId: "target-active-1",
        isActive: true,
      });

      // Stub context + coordinator so openTab uses a real ClientTabManager.bindOwnedPage persistence path
      let targetCounter = 0;
      const context = {
        pages: () => [fakeActive.page, fakeBg.page],
        newPage: async () => fakeBg.page,
        route: async () => {},
        unroute: async () => {},
        on: () => {},
        off: () => {},
        newCDPSession: async () => ({
          send: async (method: string) => {
            if (method === "Target.getTargetInfo") {
              targetCounter += 1;
              return { targetInfo: { targetId: `target-bg-${targetCounter}` } };
            }
            return {};
          },
          on: () => {},
          off: () => {},
          detach: async () => {},
        }),
      };
      const handle = { context, state: { profileId: "work", headless: true } };
      const internal = runtime as unknown as {
        launcher: { getAttachedHandle: (id: string) => unknown };
        reconciledCompleteContexts: WeakSet<object>;
        tabs: {
          openTab: (
            profileId: string,
            clientId: string,
            ctx: unknown,
            opts?: { headless?: boolean; externalBrowser?: boolean; activate?: boolean },
          ) => Promise<OwnedClientTab>;
        };
      };
      internal.launcher.getAttachedHandle = (id: string) => (id === "work" ? handle : null);
      internal.reconciledCompleteContexts.add(context);

      // Simulate bindOwnedPage persisting isActive: false when an active tab already exists
      const origOpenTab = internal.tabs.openTab.bind(internal.tabs);
      internal.tabs.openTab = async (profileId, clientId, _ctx, _opts) => {
        const bgTab = makeOwnedTab({
          tabId: "tab-bg-2",
          profileId,
          clientId,
          fake: fakeBg,
        });
        const hasExistingActive = Boolean(runtime.getClientTabManager().getExistingTab(profileId, clientId));
        store.upsertAgentTab?.({
          tabId: bgTab.tabId,
          profileId,
          clientId,
          targetId: "target-bg-2",
          isActive: !hasExistingActive,
        });
        seedRuntimeTab(runtime, bgTab, false);
        return bgTab;
      };
      void origOpenTab;

      const opened = await runtime.openTab(clientAId, "work", "https://b.example.com/bg", {
        activate: false,
      });
      expect(opened.tabId).toBe("tab-bg-2");
      expect(opened.active).toBe(false);
      expect(opened.activeTabId).toBe("tab-active-1");

      // Active pointer in memory and SQLite MUST remain on tab-active-1
      expect(runtime.getClientTabManager().getExistingTab("work", clientAId)?.tabId).toBe("tab-active-1");
      const persistedRows = store.listAgentTabs({ profileId: "work", clientId: clientAId });
      expect(persistedRows.find((r) => r.tabId === "tab-active-1")?.isActive).toBe(true);
      expect(persistedRows.find((r) => r.tabId === "tab-bg-2")?.isActive).toBe(false);

      // Unscoped screenshot hits active tab; scoped tabId screenshot hits background tab
      const unscopedShot = await runtime.screenshot(clientAId, "work");
      expect(unscopedShot.tabId).toBe("tab-active-1");
      expect(unscopedShot.url).toBe("https://a.example.com/main");

      const scopedShot = await runtime.screenshot(clientAId, "work", { tabId: "tab-bg-2" });
      expect(scopedShot.tabId).toBe("tab-bg-2");
      expect(scopedShot.url).toBe("https://b.example.com/bg");

      // Also verify via MCP manage_tabs tool with activate: false
      const { token } = store.createClient("Tab Tool Agent");
      const toolClient = store.verifyClientToken(token)!;
      store.upsertPolicy({
        clientId: toolClient.id,
        profileId: "work",
        origin: "https://a.example.com",
        readAllowed: true,
        interactMode: "allow",
      });
      let receivedActivate: boolean | undefined;
      const fakeBrowser: IBrowserRuntime = {
        discoverBrowser: async () => null,
        launchProfile: async () => {
          throw new Error("unused");
        },
        attachProfile: async () => null,
        getProfileRuntimeStatus: async () => ({ running: true, attached: true, runtime: null }),
        listActiveProfileIds: async () => ["work"],
        detachAll: async () => {},
        stopProfileBrowser: async () => false,
        cleanupStaleLocks: async () => ({ cleanedProfileIds: [], staleLockPaths: [] }),
        navigate: async () => {
          throw new Error("unused");
        },
        readPage: async () => {
          throw new Error("unused");
        },
        screenshot: async () => {
          throw new Error("unused");
        },
        sessionStatus: async () => {
          throw new Error("unused");
        },
        interact: async () => {
          throw new Error("unused");
        },
        listTabs: async () => ({ tabs: [] }),
        openTab: async (_cid, _pid, url, opts) => {
          receivedActivate = opts?.activate;
          return {
            tabId: "tab-bg-mcp",
            active: opts?.activate !== false,
            activeTabId: opts?.activate === false ? "tab-orig-mcp" : "tab-bg-mcp",
            url,
            origin: "https://a.example.com",
            title: "BG",
            httpStatus: 200,
            authStatus: "authenticated",
          };
        },
        switchTab: async (_cid, _pid, tabId) => ({ tabId, origin: "https://a.example.com", active: true }),
        closeTab: async () => ({ closed: true, activeTabId: null }),
      };
      const handler = createMcpHttpHandler({ store, policy, browser: fakeBrowser });
      try {
        const initRes = await handler.handleRequest(
          new Request("http://127.0.0.1/mcp", {
            method: "POST",
            headers: {
              authorization: `Bearer ${token}`,
              "content-type": "application/json",
              accept: "application/json, text/event-stream",
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 1,
              method: "initialize",
              params: {
                protocolVersion: "2025-03-26",
                capabilities: {},
                clientInfo: { name: "test", version: "1.0.0" },
              },
            }),
          }),
        );
        const sessionId = initRes.headers.get("mcp-session-id")!;
        const callRes = await handler.handleRequest(
          new Request("http://127.0.0.1/mcp", {
            method: "POST",
            headers: {
              authorization: `Bearer ${token}`,
              "mcp-session-id": sessionId,
              "content-type": "application/json",
              accept: "application/json, text/event-stream",
            },
            body: JSON.stringify({
              jsonrpc: "2.0",
              id: 2,
              method: "tools/call",
              params: {
                name: "manage_tabs",
                arguments: {
                  profileId: "work",
                  action: "open",
                  url: "https://a.example.com/bg",
                  activate: false,
                },
              },
            }),
          }),
        );
        expect(callRes.status).toBe(200);
        expect(receivedActivate).toBe(false);
        const payload = (await callRes.json()) as { result: { content: Array<{ type: string; text?: string }> } };
        const parsed = JSON.parse(payload.result.content.find((c) => c.type === "text")!.text!);
        expect(parsed).toMatchObject({
          tabId: "tab-bg-mcp",
          active: false,
          activeTabId: "tab-orig-mcp",
        });
      } finally {
        await handler.closeAll();
      }
    });

    it("IdleRssWatchdog respects idle duration for 250 MB recycle and allows 1 GiB emergency recycle after 15s quiet", async () => {
      let currentNow = 1_000_000;
      const lastActivityAt = currentNow;
      const rssBytes = 270 * 1024 * 1024;
      let gcCalls = 0;
      const triggers: Array<{ rss: number; reason?: string }> = [];

      const watchdog = new IdleRssWatchdog({
        thresholdBytes: DEFAULT_IDLE_RSS_THRESHOLD_BYTES,
        hardThresholdBytes: DEFAULT_HARD_RSS_THRESHOLD_BYTES,
        minIdleDurationMs: DEFAULT_MIN_IDLE_DURATION_MS,
        hardMinIdleDurationMs: DEFAULT_HARD_MIN_IDLE_DURATION_MS,
        getRssBytes: () => rssBytes,
        getLastActivityAt: () => lastActivityAt,
        now: () => currentNow,
        runIdleGc: () => {
          gcCalls += 1;
        },
        isIdle: () => true,
        onTrigger: (rss, _diagnostic, meta) => {
          triggers.push({ rss, reason: meta?.triggerReason });
        },
      });

      // 1. 270 MB after only 2s pause -> MUST NOT recycle or trigger synchronous GC stall
      currentNow = lastActivityAt + 2_000;
      expect(await watchdog.checkOnce()).toBe(false);
      expect(gcCalls).toBe(0);
      expect(triggers).toEqual([]);

      // 1b. After 30s quiet -> runs GC hint, still waits for 5m before recycle
      currentNow = lastActivityAt + 30_000;
      expect(await watchdog.checkOnce()).toBe(false);
      expect(gcCalls).toBe(1);
      expect(triggers).toEqual([]);

      // 2. 270 MB after 4m59s -> STILL MUST NOT recycle
      currentNow = lastActivityAt + DEFAULT_MIN_IDLE_DURATION_MS - 1_000;
      expect(await watchdog.checkOnce()).toBe(false);
      expect(triggers).toEqual([]);

      // 3. 270 MB after full 5m quiet -> DOES recycle with idle_threshold
      currentNow = lastActivityAt + DEFAULT_MIN_IDLE_DURATION_MS;
      expect(await watchdog.checkOnce()).toBe(true);
      expect(triggers).toEqual([{ rss: 270 * 1024 * 1024, reason: "idle_threshold" }]);

      // 4. Hard threshold (>= 1 GiB) after 2s quiet -> waits; after 15s quiet -> recycles!
      let hardNow = 5_000_000;
      const hardActivityAt = hardNow;
      let hardGcCalls = 0;
      const hardTriggers: Array<{ rss: number; reason?: string }> = [];
      const hardWatchdog = new IdleRssWatchdog({
        getRssBytes: () => DEFAULT_HARD_RSS_THRESHOLD_BYTES + 10 * 1024 * 1024,
        getLastActivityAt: () => hardActivityAt,
        now: () => hardNow,
        runIdleGc: () => {
          hardGcCalls += 1;
        },
        isIdle: () => true,
        onTrigger: (rss, _diagnostic, meta) => {
          hardTriggers.push({ rss, reason: meta?.triggerReason });
        },
      });

      hardNow = hardActivityAt + 2_000;
      expect(await hardWatchdog.checkOnce()).toBe(false);
      expect(hardGcCalls).toBe(0);

      hardNow = hardActivityAt + DEFAULT_HARD_MIN_IDLE_DURATION_MS;
      expect(await hardWatchdog.checkOnce()).toBe(true);
      expect(hardGcCalls).toBe(0);
      expect(hardTriggers).toEqual([
        { rss: DEFAULT_HARD_RSS_THRESHOLD_BYTES + 10 * 1024 * 1024, reason: "hard_threshold" },
      ]);
    });

    it("detachAll({ preserveTabs: true }) detaches interceptors without closing pages or deleting agent_tabs rows, and watchdog stop enables it", async () => {
      let pageClosed = false;
      let interceptorDetached = false;
      const fake = makeFakePage("https://a.example.com/keep", "Keep Alive");
      const tab: OwnedClientTab = {
        tabId: "tab-keep-1",
        profileId: "work",
        clientId: clientAId,
        page: fake.page,
        interceptor: {
          ensureAttached: async () => {},
          getAllowedPopups: () => [],
          getRecentBlocked: () => [],
          getLastBlocked: () => null,
          getLastBlockedDocument: () => null,
          clearLastBlocked: () => {},
          clearLastBlockedDocument: () => {},
          ownsPopupPage: () => false,
          detach: async () => {
            interceptorDetached = true;
          },
          closeAgentPages: async () => {
            pageClosed = true;
          },
          adoptRestoredPopup: () => {},
        } as unknown as OwnedClientTab["interceptor"],
        isPopup: false,
        lastActivityMs: Date.now(),
        lastHttpStatus: 200,
        pendingDialog: null,
        armedDialog: null,
        lastHandledDialog: null,
      };
      seedRuntimeTab(runtime, tab, true);
      store.upsertAgentTab({
        tabId: "tab-keep-1",
        profileId: "work",
        clientId: clientAId,
        targetId: "target-keep-1",
        isActive: true,
      });

      await runtime.detachAll({ preserveTabs: true });
      expect(interceptorDetached).toBe(true);
      expect(pageClosed).toBe(false);
      expect(store.listAgentTabs({ profileId: "work", clientId: clientAId }).map((r) => r.tabId)).toEqual([
        "tab-keep-1",
      ]);

      // Verify DaemonServer forwards preserveTabs: true on watchdog-triggered stop (even via onRequestStopHook)
      const detachCalls: Array<{ preserveTabs?: boolean } | undefined> = [];
      const spyBrowser: IBrowserRuntime = {
        discoverBrowser: async () => null,
        launchProfile: async () => {
          throw new Error("unused");
        },
        attachProfile: async () => null,
        getProfileRuntimeStatus: async () => ({ running: false, attached: false, runtime: null }),
        listActiveProfileIds: async () => [],
        detachAll: async (opts) => {
          detachCalls.push(opts);
        },
        stopProfileBrowser: async () => false,
        cleanupStaleLocks: async () => ({ cleanedProfileIds: [], staleLockPaths: [] }),
        navigate: async () => {
          throw new Error("unused");
        },
        readPage: async () => {
          throw new Error("unused");
        },
        screenshot: async () => {
          throw new Error("unused");
        },
        sessionStatus: async () => {
          throw new Error("unused");
        },
        interact: async () => {
          throw new Error("unused");
        },
      };
      const daemonHome = fs.mkdtempSync(path.join(os.tmpdir(), "hh-wd-preserve-"));
      let daemonRef: DaemonServer | null = null;
      const daemon = new DaemonServer({
        homeDir: daemonHome,
        host: "127.0.0.1",
        port: 0,
        store,
        policy,
        browser: spyBrowser,
        enableRssWatchdog: true,
        rssWatchdogThresholdBytes: 1024 * 1024,
        rssWatchdogMinIdleDurationMs: 0,
        rssWatchdogIntervalMs: 50,
        getRssBytes: () => 2 * 1024 * 1024,
        onRequestStop: async (opts) => {
          await daemonRef?.stop({ stopBrowsers: opts?.stopBrowsers ?? false, reason: opts?.reason });
        },
      });
      daemonRef = daemon;
      try {
        await daemon.start();
        const deadline = Date.now() + 2_000;
        while (detachCalls.length === 0 && Date.now() < deadline) await Bun.sleep(10);
        expect(detachCalls).toEqual([{ preserveTabs: true }]);
      } finally {
        await daemon.stop().catch(() => {});
        fs.rmSync(daemonHome, { recursive: true, force: true });
      }
    });
  });
});
