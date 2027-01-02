import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CDPSession, Page } from "playwright-core";
import { PlaywrightBrowserRuntime } from "../../../src/browser/runtime";
import { isSignInRoute } from "../../../src/browser/page/auth-observation";
import { TAKEOVER_BANDWIDTH_PRESETS, TakeoverSessionManager } from "../../../src/browser/takeover-session";
import {
  buildCloudApprovalSummary,
  normalizeCloudActionType,
  sanitizeControlPlaneSnapshot,
} from "../../../src/cloud/sanitizer";
import { evaluatePolicy } from "../../../packages/policy/src/evaluate";
import { PolicyEvaluator } from "../../../src/core/policy";
import { SqliteStateStore } from "../../../src/core/store";
import { createAdminApiHandler } from "../../../src/server/admin-api";
import { LocalNotificationEventBus } from "../../../src/server/event-bus";
import { ADMIN_TOKEN_HEADER } from "../../../src/server/http";
import { HansonError, type IBrowserRuntime } from "../../../src/contracts";

function createFakeTakeoverPage(initialUrl = "https://app.example.com/work") {
  let url = initialUrl;
  const cdpCalls: Array<{ method: string; params?: unknown }> = [];
  const cdpListeners = new Map<string, Array<(payload: unknown) => void>>();
  let frameCounter = 0;

  const cdp = {
    on: (event: string, fn: (payload: unknown) => void) => {
      const list = cdpListeners.get(event) ?? [];
      list.push(fn);
      cdpListeners.set(event, list);
    },
    send: async (method: string, params?: unknown) => {
      cdpCalls.push({ method, params });
      if (method === "Page.captureScreenshot") {
        frameCounter += 1;
        return { data: Buffer.from(`frame-${frameCounter}`).toString("base64") };
      }
      return {};
    },
    detach: async () => {},
  } as unknown as CDPSession;

  const page = {
    url: () => url,
    setUrl: (next: string) => {
      url = next;
    },
    title: async () => "Workspace",
    isClosed: () => false,
    viewportSize: () => ({ width: 1280, height: 800 }),
    bringToFront: async () => {},
    once: () => {},
    on: () => {},
    off: () => {},
    evaluate: async () => ({ editable: false }),
    context: () => ({
      newCDPSession: async () => cdp,
      pages: () => [page, { url: () => "https://docs.example.com", title: async () => "Docs", isClosed: () => false, opener: async () => null }],
    }),
  } as unknown as Page & { setUrl: (next: string) => void };

  return { page, cdpCalls };
}

describe("Streaming Watch/Control Overhaul (TakeoverSessionManager)", () => {
  test("three viewers share one capture while an explicit handoff rotates only input ownership", async () => {
    const manager = new TakeoverSessionManager();
    const { page, cdpCalls } = createFakeTakeoverPage();
    const starts = () => cdpCalls.filter(c => c.method === "Page.startScreencast");
    try {
      const a = await manager.start("work", page, { mode: "watch", sessionId: "a" });
      const generation = manager.getSessionGeneration("work");
      const b = await manager.start("work", page, { mode: "watch", sessionId: "b" });
      const c = await manager.start("work", page, { mode: "watch", sessionId: "c" });
      expect(new Set([a.lockId, b.lockId, c.lockId]).size).toBe(3);
      expect(starts()).toHaveLength(1);
      expect(starts()[0]?.params).toMatchObject({ everyNthFrame: 1 });
      expect(manager.getViewerCount("work")).toBe(3);
      const control = manager.setMode("work", "control", { sessionId: "a", lockId: a.lockId });
      expect(control.lockId).not.toBe(a.lockId);
      const old = { sessionId: "a", lockId: control.lockId };
      await Bun.sleep(0);
      expect(starts().at(-1)?.params).toMatchObject({ everyNthFrame: 1 });
      const next = manager.setMode("work", "control", { sessionId: "b", lockId: b.lockId, force: true });
      expect(next.lockId).not.toBe(control.lockId);
      expect(next.controlGeneration).toBeGreaterThan(control.controlGeneration);
      expect(manager.getSessionGeneration("work")).toBe(generation);
      expect(manager.viewerFrame("work", old, (await manager.getLatestFrame("work"))!)).toMatchObject({
        mode: "watch", lockId: control.lockId,
      });
      await expect(manager.dispatchInput("work", { type: "type", text: "late" }, { ...old, force: true }))
        .rejects.toMatchObject({ details: { reasonCode: "TAKEOVER_ACTIVE" } });
      expect(() => manager.setMode("work", "watch", { ...old, force: true })).toThrow();
      await manager.stop("work", old);
      expect(manager.getMode("work")).toBe("control");
      await manager.stop("work", { sessionId: "b", lockId: next.lockId });
      await Bun.sleep(0);
      expect(manager.getMode("work")).toBe("watch");
      expect(starts().at(-1)?.params).toMatchObject({ everyNthFrame: 1 });
      expect(manager.getSessionGeneration("work")).toBe(generation);
      await manager.stop("work", { sessionId: "c", lockId: c.lockId });
      expect(manager.getMode("work")).toBeNull();
    } finally {
      await manager.stop("work");
    }
  });

  test("watch mode streams without pausing agents, rejects input with WATCH_MODE_READ_ONLY, and switches live to control", async () => {
    const manager = new TakeoverSessionManager();
    const { page, cdpCalls } = createFakeTakeoverPage();

    try {
      const initial = await manager.start("work", page, {
        mode: "watch",
        viewport: { width: 900, height: 600, deviceScaleFactor: 2, isMobile: false },
      });
      expect(initial.mode).toBe("watch");
      expect(initial.suspendedAgents).toBe(false);
      expect(manager.getMode("work")).toBe("watch");

      // Watch mode MUST NOT override the live agent page's viewport on start OR on resize!
      expect(cdpCalls.some((c) => c.method === "Emulation.setDeviceMetricsOverride")).toBe(false);
      await manager.dispatchInput("work", { type: "resize", width: 500, height: 600, deviceScaleFactor: 2, isMobile: true });
      expect(cdpCalls.some((c) => c.method === "Emulation.setDeviceMetricsOverride")).toBe(false);

      // Watch mode MUST NOT pause or block agents!
      expect(() => manager.assertNotUnderTakeover("work", "interact")).not.toThrow();

      // Pointer/keyboard input in Watch mode fails cleanly with WATCH_MODE_READ_ONLY.
      await expect(
        manager.dispatchInput("work", { type: "click", x: 100, y: 100, button: "left", clickCount: 1 }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        details: { reasonCode: "WATCH_MODE_READ_ONLY" },
      });

      // Live agentAction telemetry appears on both fresh & unchanged frames (alongside openPages).
      manager.recordAgentAction("work", {
        type: "click",
        label: "Clicking element",
        x: 220,
        y: 140,
        ts: Date.now(),
        tabUrl: "https://app.example.com/work",
      });
      const unchanged = await manager.getLatestFrame("work", { ifNoneMatch: initial.frameHash });
      expect(unchanged && "unchanged" in unchanged).toBe(true);
      if (unchanged && "unchanged" in unchanged) {
        expect(unchanged.mode).toBe("watch");
        expect(unchanged.suspendedAgents).toBe(false);
        expect(unchanged.agentAction?.label).toBe("Clicking element");
        expect(unchanged.openPages?.length).toBe(2);
      }

      // Live switch from watch -> control suspends agents, accepts input, and enables viewport resize.
      const switched = manager.setMode("work", "control", { sessionId: "tab-a" });
      expect(switched.mode).toBe("control");
      expect(switched.suspendedAgents).toBe(true);
      expect(() => manager.assertNotUnderTakeover("work", "interact")).toThrow();

      // Concurrent Tab B cannot send input, switch mode, or stop Tab A's active Control stream without force=true!
      await expect(
        manager.dispatchInput(
          "work",
          { type: "click", x: 10, y: 10, button: "left", clickCount: 1 },
          { settleMs: 0, sessionId: "tab-b" },
        ),
      ).rejects.toMatchObject({ details: { reasonCode: "TAKEOVER_ACTIVE" } });
      expect(() => manager.setMode("work", "watch", { sessionId: "tab-b" })).toThrow();
      await expect(
        manager.stop("work", { sessionId: "tab-b", enforceOwnership: true }),
      ).rejects.toMatchObject({ details: { reasonCode: "TAKEOVER_ACTIVE" } });

      // Resizing in Control mode applies Emulation.setDeviceMetricsOverride, and bandwidth switching preserves it!
      await manager.dispatchInput(
        "work",
        { type: "resize", width: 900, height: 600, deviceScaleFactor: 2, isMobile: false },
        { settleMs: 0, sessionId: "tab-a", lockId: switched.lockId },
      );
      expect(cdpCalls.some((c) => c.method === "Emulation.setDeviceMetricsOverride")).toBe(true);
      await manager.setBandwidthProfile("work", "low", { sessionId: "tab-a", lockId: switched.lockId });
      const lastStart = [...cdpCalls].reverse().find((c) => c.method === "Page.startScreencast");
      expect(lastStart?.params).toMatchObject({
        quality: TAKEOVER_BANDWIDTH_PRESETS.low.quality,
        maxWidth: TAKEOVER_BANDWIDTH_PRESETS.low.maxWidth,
        maxHeight: TAKEOVER_BANDWIDTH_PRESETS.low.maxHeight,
        everyNthFrame: TAKEOVER_BANDWIDTH_PRESETS.low.everyNthFrame,
      });

      const afterClick = await manager.dispatchInput(
        "work",
        { type: "click", x: 50, y: 60, button: "left", clickCount: 1 },
        { settleMs: 0, sessionId: "tab-a", lockId: switched.lockId },
      );
      expect(afterClick?.mode).toBe("control");
      expect(afterClick?.suspendedAgents).toBe(true);

      // Live switch back control -> watch with matching lockId releases agent suspension without closing stream.
      const released = manager.setMode("work", "watch", { sessionId: "tab-a", lockId: switched.lockId });
      expect(released.mode).toBe("watch");
      expect(released.suspendedAgents).toBe(false);
      expect(() => manager.assertNotUnderTakeover("work", "interact")).not.toThrow();
    } finally {
      await manager.stopAll();
    }
  });
});

describe("Local Notifications SSE, Admin API Contract & Governance Fixes", () => {
  test("GET /api/events pushes notification_update SSE, /api/status exposes settings, and /takeover/mode + /bandwidth work", async () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hansonhub-sse-test-"));
    const store = new SqliteStateStore(path.join(homeDir, "state.db"));
    const eventBus = new LocalNotificationEventBus();
    const adminToken = "test_admin_token_secret_123456";
    let currentMode: "watch" | "control" | null = "watch";
    let lastIfNoneMatch: string | undefined;
    let streamOwner: unknown;

    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: path.join(homeDir, "profiles", "work") });
      const { client } = store.createClient("Claude");
      const approval = store.createApproval({
        clientId: client.id,
        profileId: "work",
        origin: "https://app.example.com",
        actionType: "submit",
        targetSummary: "submit(#form)",
        targetHash: "hash1",
      });

      const fakeBrowser = {
        discoverBrowser: async () => null,
        listActiveProfileIds: async () => ["work"],
        getProfileRuntimeStatus: async () => ({ running: true, attached: true, runtime: null }),
        getTakeoverStreamMode: () => currentMode,
        getTakeoverFrame: async (_id: string, opts?: { ifNoneMatch?: string; streamOwner?: unknown }) => {
          streamOwner = opts?.streamOwner;
          lastIfNoneMatch = opts?.ifNoneMatch;
          return {
            unchanged: true as const,
            lockId: "active",
            profileId: "work",
            frameHash: "abc123",
            frameRevision: 2,
            viewportWidth: 1280,
            viewportHeight: 800,
            url: "https://app.example.com",
            origin: "https://app.example.com",
            title: "App",
            timestamp: new Date().toISOString(),
            hasVaultEntry: false,
            mode: currentMode ?? "watch",
            suspendedAgents: currentMode === "control",
          };
        },
        setTakeoverMode: async (_id: string, mode: "watch" | "control") => {
          currentMode = mode;
          return {
            profileId: "work",
            mode,
            paused: mode === "control",
            suspendedAgents: mode === "control",
            frame: null,
          };
        },
        setTakeoverBandwidth: async (_id: string, bandwidthProfile: "high" | "balanced" | "low" | "cellular") => ({
          bandwidthProfile,
          quality: 45,
          maxWidth: 960,
          maxHeight: 600,
        }),
        sendTakeoverInput: async () => {
          throw new HansonError("FORBIDDEN", "Watch mode is read-only", {
            reasonCode: "WATCH_MODE_READ_ONLY",
          });
        },
      } as unknown as IBrowserRuntime;

      const handler = createAdminApiHandler({
        homeDir,
        version: "0.1.0-test",
        getHost: () => "127.0.0.1",
        getPort: () => 4321,
        getStartedAt: () => new Date().toISOString(),
        getAdminToken: () => adminToken,
        getDashboardSessionSecret: () => "session_secret_123456",
        store,
        browser: fakeBrowser,
        issueTakeoverStreamTicket: () => ({ streamTicket: "single-use", streamPath: "/stream", wsProbe: true }),
        eventBus,
        onRequestStop: async () => {},
      });

      const authHeaders = { [ADMIN_TOKEN_HEADER]: adminToken, "Content-Type": "application/json" };

      // 1. /api/status includes settings: { paused, telemetryEnabled, keepAwake }
      const statusRes = await handler.handleRequest(
        new Request("http://127.0.0.1:4321/api/status", { headers: authHeaders }),
        new URL("http://127.0.0.1:4321/api/status"),
      );
      const statusBody = (await statusRes.json()) as { settings?: { paused: boolean; telemetryEnabled: boolean; keepAwake: boolean } };
      expect(statusBody.settings).toEqual({
        paused: false,
        telemetryEnabled: false,
        keepAwake: false,
      });

      // 2. /api/profiles exposes streamMode
      const profilesRes = await handler.handleRequest(
        new Request("http://127.0.0.1:4321/api/profiles", { headers: authHeaders }),
        new URL("http://127.0.0.1:4321/api/profiles"),
      );
      const profilesBody = (await profilesRes.json()) as { profiles: Array<{ id: string; streamMode: string | null }> };
      expect(profilesBody.profiles[0]?.streamMode).toBe("watch");

      // 3. /api/events SSE stream receives live notification_update when approval is decided
      const abort = new AbortController();
      const sseRes = await handler.handleRequest(
        new Request("http://127.0.0.1:4321/api/events", { headers: authHeaders, signal: abort.signal }),
        new URL("http://127.0.0.1:4321/api/events"),
      );
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get("content-type")).toContain("text/event-stream");
      const reader = sseRes.body!.getReader();
      const decoder = new TextDecoder();
      const firstChunk = await reader.read();
      expect(decoder.decode(firstChunk.value)).toContain(": connected");

      const approveRes = await handler.handleRequest(
        new Request(`http://127.0.0.1:4321/api/approvals/${approval.id}/approve`, {
          method: "POST",
          headers: authHeaders,
        }),
        new URL(`http://127.0.0.1:4321/api/approvals/${approval.id}/approve`),
      );
      expect(approveRes.status).toBe(200);
      const eventChunk = await reader.read();
      const eventText = decoder.decode(eventChunk.value);
      expect(eventText).toContain("event: notification_update");
      expect(eventText).toContain('"kind":"approval"');
      abort.abort();

      // 4. GET /api/profiles/work/takeover/frame?ifNoneMatch=abc123 forwards hash
      const frameRes = await handler.handleRequest(
        new Request("http://127.0.0.1:4321/api/profiles/work/takeover/frame?ifNoneMatch=abc123", { headers: authHeaders }),
        new URL("http://127.0.0.1:4321/api/profiles/work/takeover/frame?ifNoneMatch=abc123"),
      );
      expect(frameRes.status).toBe(200);
      expect(lastIfNoneMatch).toBe("abc123");
      expect(await frameRes.json()).not.toHaveProperty("streamTicket");
      const frameUrl = new URL("http://127.0.0.1:4321/api/profiles/work/takeover/frame");
      const renewal = await handler.handleRequest(new Request(frameUrl, {
        headers: { ...authHeaders, "X-Takeover-Lock": "active", "X-Takeover-Session": "viewer" },
      }), frameUrl);
      expect(streamOwner).toEqual({ lockId: "active", sessionId: "viewer" });
      expect(await renewal.json()).toMatchObject({ streamTicket: "single-use", wsProbe: true });

      // 5. Watch-mode input returns HTTP 409 WATCH_MODE_READ_ONLY
      const watchInputRes = await handler.handleRequest(
        new Request("http://127.0.0.1:4321/api/profiles/work/takeover/input", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ type: "click", x: 10, y: 10 }),
        }),
        new URL("http://127.0.0.1:4321/api/profiles/work/takeover/input"),
      );
      expect(watchInputRes.status).toBe(409);

      // 6. POST /takeover/mode accepts LocalDaemonAdapter payload (mode + force + lockId + sessionId + bandwidthProfile)
      //    and POST /takeover/input rejects removed set_mode with HTTP 400 (P0 #4 & P0 #6)
      const setModeViaInputRes = await handler.handleRequest(
        new Request("http://127.0.0.1:4321/api/profiles/work/takeover/input", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ type: "set_mode", mode: "control" }),
        }),
        new URL("http://127.0.0.1:4321/api/profiles/work/takeover/input"),
      );
      expect(setModeViaInputRes.status).toBe(400);

      const modeRes = await handler.handleRequest(
        new Request("http://127.0.0.1:4321/api/profiles/work/takeover/mode", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({
            mode: "control",
            force: true,
            lockId: "tkl_1",
            sessionId: "tab-a",
            bandwidthProfile: "low",
          }),
        }),
        new URL("http://127.0.0.1:4321/api/profiles/work/takeover/mode"),
      );
      expect(modeRes.status).toBe(200);
      expect(((await modeRes.json()) as { mode: string }).mode).toBe("control");

      const bwRes = await handler.handleRequest(
        new Request("http://127.0.0.1:4321/api/profiles/work/takeover/bandwidth", {
          method: "POST",
          headers: authHeaders,
          body: JSON.stringify({ bandwidthProfile: "low", lockId: "tkl_1", sessionId: "tab-a" }),
        }),
        new URL("http://127.0.0.1:4321/api/profiles/work/takeover/bandwidth"),
      );
      expect(bwRes.status).toBe(200);

      // 7. POST /api/clients/:id/revoke compat alias revokes cleanly
      const revokeRes = await handler.handleRequest(
        new Request(`http://127.0.0.1:4321/api/clients/${client.id}/revoke`, {
          method: "POST",
          headers: authHeaders,
        }),
        new URL(`http://127.0.0.1:4321/api/clients/${client.id}/revoke`),
      );
      expect(revokeRes.status).toBe(200);
      expect(store.getClient(client.id)?.revokedAt).not.toBeNull();
    } finally {
      eventBus.closeAll();
      store.close();
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test("governance fixes: open_browsing + opt_out allows writes, explicit site Write=Off allows downloads, sanitizer satisfies Postgres 0028", () => {
    const store = new SqliteStateStore(":memory:");
    const policy = new PolicyEvaluator(store);
    try {
      const profile = store.createProfile({
        id: "open-prof",
        name: "Open",
        userDataDir: "/tmp/open-prof",
        browseMode: "open_browsing",
      });
      const { client } = store.createClient("Agent");
      // Explicit grant on site A while visiting unlisted site B in opt-out mode on open_browsing profile
      store.upsertPolicy({
        clientId: client.id,
        profileId: profile.id,
        origin: "https://site-a.example",
        readAllowed: true,
        interactMode: "allow",
      });
      const cur = store.controls.read();
      store.controls.save(cur.revision, {
        ...cur.controls,
        hub: { strictMode: false, read: true, write: true, files: true, submitAndDelete: false },
      });

      // Previously dead-ended with INTERACTION_DENIED because open_browsing matched before opt_out!
      const writeOnB = policy.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://site-b.example/form",
        actionType: "fill_form",
        targetHash: policy.hashActionTarget("fill_form", ""),
      });
      expect(writeOnB.allowed).toBe(true);

      // Explicit site policy with Write=Off MUST still allow capture_download (Files=On)
      const cur2 = store.controls.read();
      store.controls.save(cur2.revision, {
        ...cur2.controls,
        sites: { "https://site-a.example": { write: false, files: true } },
      });
      const dlOnA = policy.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://site-a.example/export",
        actionType: "capture_download",
        targetHash: policy.hashActionTarget("capture_download", "#dl"),
      });
      expect(dlOnA.allowed).toBe(true);

      // Opt-out mode respects explicit globalDefaults[category] === "ask"
      store.setDefaultActionRules({ click: "ask" });
      const askClick = policy.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://site-b.example/form",
        actionType: "click",
        targetHash: policy.hashActionTarget("click", "#btn"),
      });
      expect(askClick.requiresApproval).toBe(true);

      // Generalized auth subdomain matching (Principle #8)
      expect(isSignInRoute("https://login.acme.example/")).toBe(true);
      expect(isSignInRoute("https://signin.corp.io/step")).toBe(true);
      expect(isSignInRoute("https://auth.partner.dev/")).toBe(true);
      expect(isSignInRoute("https://app.acme.example/dashboard")).toBe(false);

      // Cloud sanitizer maps new interact actions into Postgres 0028 allowed CHECK enum & passes browserRunning/streamMode (P0 #5)
      expect(normalizeCloudActionType("fill_form")).toBe("fill");
      expect(normalizeCloudActionType("paste")).toBe("fill");
      expect(normalizeCloudActionType("check")).toBe("select");
      expect(normalizeCloudActionType("uncheck")).toBe("select");
      expect(normalizeCloudActionType("evaluate")).toBe("click");
      expect(buildCloudApprovalSummary("fill", "fill_form")).toContain("Fill multiple form fields");

      const cloudSnap = sanitizeControlPlaneSnapshot({
        nodeId: "node_1",
        nodeName: "Mac Studio",
        platform: "darwin",
        daemonVersion: "0.2.0",
        profiles: [
          {
            profileId: "open-prof",
            displayName: "Open",
            healthStatus: "unknown",
            browserRunning: true,
            streamMode: "watch",
          },
        ],
      });
      expect(cloudSnap.profiles[0]?.browserRunning).toBe(true);
      expect(cloudSnap.profiles[0]?.streamMode).toBe("watch");

      // P1 Opt-out Ask precedence: explicit `upload: "ask"` / `download: "ask"` / `submit: "ask"` honored in BOTH packages/policy & PolicyEvaluator!
      store.setDefaultActionRules({ upload: "ask", download: "ask", submit: "ask" });
      const askDl = policy.evaluateInteraction({
        clientId: client.id,
        profileId: profile.id,
        currentUrl: "https://site-b.example/export",
        actionType: "capture_download",
        targetHash: policy.hashActionTarget("capture_download", "#dl"),
      });
      expect(askDl.requiresApproval).toBe(true);

      const pkgEval = evaluatePolicy({
        controls: {
          hub: { strictMode: false, read: true, write: true, files: true, submitAndDelete: true },
          node: {},
          profiles: {},
          sites: {},
          clients: {},
          advanced: [],
          grants: [],
          vaults: [],
        },
        target: { clientId: client.id, profileId: profile.id, origin: "https://site-b.example" },
        profileProtected: false,
        action: "download",
        defaultActionRules: { download: "ask" },
      });
      expect(pkgEval.tier).toBe("ask");
      expect(pkgEval.requiresApproval).toBe(true);
    } finally {
      store.close();
    }
  });

  test("P0 #1 MCP tool catalog hides evaluate from non-Advanced clients, allows it for Advanced clients, and MCP approvals push local SSE", async () => {
    const store = new SqliteStateStore(":memory:");
    const policy = new PolicyEvaluator(store);
    const eventBus = new LocalNotificationEventBus();
    const publishedKinds: string[] = [];
    const origPublish = eventBus.publish.bind(eventBus);
    eventBus.publish = (kind) => {
      publishedKinds.push(kind);
      origPublish(kind);
    };
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/work-mcp-eval" });
      const fakeBrowser = {
        discoverBrowser: async () => null,
        listActiveProfileIds: async () => [],
        getProfileRuntimeStatus: async () => ({ running: false, attached: false, runtime: null }),
        interact: async () => {
          throw new HansonError("APPROVAL_REQUIRED", "Needs approval", { approvalId: "appr_sse_1" });
        },
      } as unknown as IBrowserRuntime;

      const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
      const { InMemoryTransport } = await import("@modelcontextprotocol/sdk/inMemory.js");
      const { createMcpServerForClient } = await import("../../../src/server/mcp-tools");

      const connectClient = async (clientId: string) => {
        const server = createMcpServerForClient({
          clientId,
          store,
          policy,
          browser: fakeBrowser,
          onPendingRequestCreated: () => eventBus.publish("proposal"),
          onApprovalCreated: () => eventBus.publish("approval"),
        });
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        await server.connect(serverTransport);
        const mcpClient = new Client({ name: "test", version: "1.0.0" });
        await mcpClient.connect(clientTransport);
        return { mcpClient, close: async () => { await mcpClient.close(); await server.close(); } };
      };

      const { client: basicClient } = store.createClient("BasicMCP");
      const { client: advClient } = store.createClient("AdvMCP");
      const cur = store.controls.read();
      store.controls.save(cur.revision, {
        ...cur.controls,
        hub: { strictMode: false, read: true, write: true, files: false, submitAndDelete: false },
        advanced: [advClient.id],
      });

      // Non-Advanced client does NOT see "evaluate" in interact enum and gets FEATURE_DISABLED if calling it!
      const basicConn = await connectClient(basicClient.id);
      try {
        const basicTools = await basicConn.mcpClient.listTools();
        const basicInteract = basicTools.tools.find((t) => t.name === "interact");
        const basicProps = basicInteract?.inputSchema.properties as Record<string, { enum?: string[] }> | undefined;
        expect(basicProps?.type?.enum).not.toContain("evaluate");
        expect(basicProps?.expression).toBeUndefined();

        const basicEvalCall = await basicConn.mcpClient.callTool({
          name: "interact",
          arguments: { profileId: "work", type: "evaluate", expression: "1+1" },
        });
        expect(basicEvalCall.isError).toBe(true);
        const basicText = (basicEvalCall.content as Array<{ text?: string }>)[0]?.text ?? "";
        expect(basicText).toContain("FEATURE_DISABLED");
      } finally {
        await basicConn.close();
      }

      // Advanced client DOES see "evaluate" in interact enum, and APPROVAL_REQUIRED pushes local SSE!
      const advConn = await connectClient(advClient.id);
      try {
        const advTools = await advConn.mcpClient.listTools();
        const advInteract = advTools.tools.find((t) => t.name === "interact");
        const advProps = advInteract?.inputSchema.properties as Record<string, { enum?: string[] }> | undefined;
        expect(advProps?.type?.enum).toContain("evaluate");

        const approvalRec = store.createApproval({
          clientId: advClient.id,
          profileId: "work",
          origin: "https://app.example.com",
          actionType: "evaluate",
          targetSummary: "evaluate",
          targetHash: "h_eval",
        });
        (fakeBrowser as { interact: unknown }).interact = async () => {
          throw new HansonError("APPROVAL_REQUIRED", "Needs approval", { approvalId: approvalRec.id });
        };
        await advConn.mcpClient.callTool({
          name: "interact",
          arguments: { profileId: "work", type: "evaluate", expression: "1+1" },
        });
        expect(publishedKinds).toContain("approval");
      } finally {
        await advConn.close();
      }
    } finally {
      eventBus.closeAll();
      store.close();
    }
  });

  test("P0 #6 & P1 runtime boundary: blocks Protected profiles & NODES_PAUSED on Watch/Control and refuses Control->Watch handback on pending recovery", async () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hansonhub-rt-guard-"));
    const store = new SqliteStateStore(path.join(homeDir, "state.db"));
    const policy = new PolicyEvaluator(store);
    const runtime = new PlaywrightBrowserRuntime({ homeDir, policy, store });
    try {
      store.createProfile({
        id: "prot",
        name: "Protected Vault",
        userDataDir: path.join(homeDir, "profiles", "prot"),
        isProtected: true,
      });
      store.createProfile({
        id: "work",
        name: "Work",
        userDataDir: path.join(homeDir, "profiles", "work"),
      });

      // Protected profile MUST be rejected for Watch AND Control takeover at runtime boundary!
      await expect(
        runtime.takeOver("prot", true, undefined, { remote: true, mode: "watch" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN", details: { reasonCode: "PROFILE_PROTECTED" } });
      await expect(
        runtime.takeOver("prot", true, undefined, { remote: true, mode: "control" }),
      ).rejects.toMatchObject({ code: "FORBIDDEN", details: { reasonCode: "PROFILE_PROTECTED" } });

      // NODES_PAUSED MUST be rejected for Watch AND Control takeover at runtime boundary!
      store.setPaused(true);
      await expect(
        runtime.takeOver("work", true, undefined, { remote: true, mode: "watch" }),
      ).rejects.toMatchObject({ code: "PROFILE_PAUSED", details: { reasonCode: "NODES_PAUSED" } });
      store.setPaused(false);

      await expect(runtime.takeOver("work", true, undefined, { remote: true, mode: "watch" }))
        .rejects.toMatchObject({ code: "BROWSER_UNAVAILABLE" });

      // A still-running dispatch must drain before handback. A stale journal is advisory.
      const { page } = createFakeTakeoverPage("https://app.example.com/checkout");
      const sessions = (runtime as unknown as { takeoverSessions: TakeoverSessionManager }).takeoverSessions;
      const snap = await sessions.start("work", page, { mode: "watch", sessionId: "tab-a" });
      store.setPaused(true);
      await expect(runtime.getTakeoverFrame("work")).rejects.toMatchObject({ code: "PROFILE_PAUSED" });
      store.setPaused(false);
      const origin = "https://original.example.com";
      const pending = store.recovery.begin("work", "cli_1", origin, { action: "submit", targetSummary: "submit(#pay)" });
      const control = await runtime.setTakeoverMode("work", "control", { sessionId: "tab-a", lockId: snap.lockId });
      expect(control).toMatchObject({ mode: "control", paused: true, pending, origin });
      const owner = { sessionId: "tab-a", lockId: control.lockId };
      await expect(
        runtime.setTakeoverMode("work", "watch", owner),
      ).rejects.toMatchObject({
        code: "UNKNOWN_OUTCOME",
        details: { reasonCode: "PENDING_RECOVERY_REQUIRES_CONFIRM", paused: true, pending, origin },
      });
      expect(store.recovery.state("work").paused).toBe(true);
      expect(sessions.getMode("work")).toBe("control");
      store.recovery.finish("work", pending);
      const watch = await runtime.setTakeoverMode("work", "watch", owner);
      expect(watch).toMatchObject({ mode: "watch", paused: false, pending: null, origin: undefined });
      const stale = store.recovery.begin("work", "cli_1", origin, { action: "submit" });
      store.recovery.interrupted("work", stale);
      const again = await runtime.setTakeoverMode("work", "control", { sessionId: "tab-a", lockId: watch.lockId });
      expect(await runtime.setTakeoverMode("work", "watch", { sessionId: "tab-a", lockId: again.lockId }))
        .toMatchObject({ mode: "watch", paused: false, pending: stale, origin });
      expect(store.recovery.advisory("work")?.operationId).toBe(stale);
      await sessions.stopAll();
    } finally {
      store.close();
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });
});
