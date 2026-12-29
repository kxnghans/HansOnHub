import { afterEach, describe, expect, test } from "bun:test";
import type { Server, ServerWebSocket } from "bun";
import type { CDPSession, Page } from "playwright-core";
import { NodeRelayClient } from "../../src/cloud/relay-client";
import {
  RELAY_SECRET_HEADER,
  type RelayMcpRequestFrame,
  type RelayMcpResponseFrame,
} from "../../src/contracts/relay";
import { isSignInRoute, observePageAuth } from "../../src/browser/page/auth-observation";
import { evictUnresponsiveCdpPageTargets } from "../../src/browser/launcher";
import { getPageId } from "../../src/browser/local-login";
import { resolveExactOriginPage } from "../../src/browser/runtime/vault-sign-in";
import { ClientTabManager } from "../../src/browser/tab-manager";
import { TakeoverSessionManager } from "../../src/browser/takeover-session";

interface MockRelaySocketData {
  nodeId: string;
}

function startMiniRelay(expectedSecret: string) {
  const pending = new Map<string, (frame: RelayMcpResponseFrame) => void>();
  let activeSocket: ServerWebSocket<MockRelaySocketData> | null = null;
  let openCount = 0;

  const server = Bun.serve<MockRelaySocketData>({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, bunServer) {
      const url = new URL(request.url);
      if (!/^\/nodes\/[^/]+\/connect$/.test(url.pathname)) {
        return new Response("Not Found", { status: 404 });
      }
      if (request.headers.get(RELAY_SECRET_HEADER) !== expectedSecret) {
        return new Response("Unauthorized", { status: 401 });
      }
      return bunServer.upgrade(request, { data: { nodeId: "n1" } })
        ? undefined
        : new Response("Upgrade failed", { status: 400 });
    },
    websocket: {
      open(ws) {
        activeSocket = ws;
        openCount += 1;
      },
      message(ws, raw) {
        const text = typeof raw === "string" ? raw : new TextDecoder().decode(new Uint8Array(raw));
        const frame = JSON.parse(text) as RelayMcpResponseFrame | { type: "ping"; ts: number };
        if (frame.type === "ping") {
          ws.send(JSON.stringify({ type: "pong", ts: frame.ts }));
          return;
        }
        if (frame.type === "mcp_response") {
          const resolver = pending.get(frame.id);
          if (resolver) {
            pending.delete(frame.id);
            resolver(frame);
          }
        }
      },
      close(ws) {
        if (activeSocket === ws) activeSocket = null;
      },
    },
  });

  const waitConnected = async () => {
    const deadline = Date.now() + 3_000;
    while (Date.now() < deadline) {
      if (openCount >= 1 && activeSocket) return;
      await Bun.sleep(10);
    }
    throw new Error("Timed out waiting for relay connection");
  };

  const sendMcp = (id: string, body: unknown): Promise<RelayMcpResponseFrame> =>
    new Promise((resolve, reject) => {
      if (!activeSocket) return reject(new Error("No socket"));
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Timeout waiting for ${id}`));
      }, 4_000);
      pending.set(id, (res) => {
        clearTimeout(timer);
        resolve(res);
      });
      const frame: RelayMcpRequestFrame = {
        type: "mcp_request",
        id,
        method: "POST",
        headers: { "content-type": "application/json" },
        bodyBase64: Buffer.from(JSON.stringify(body)).toString("base64"),
      };
      activeSocket.send(JSON.stringify(frame));
    });

  return { server, origin: `http://127.0.0.1:${server.port}`, waitConnected, sendMcp };
}

function makeFakeTakeoverPage(url: string, title: string, pagesRef: Page[], openerPage: Page | null = null) {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  let closed = false;
  const cdpSendCalls: Array<{ method: string; params?: unknown }> = [];
  const cdp = {
    send: async (method: string, params?: unknown) => {
      cdpSendCalls.push({ method, params });
      if (method === "Page.captureScreenshot") {
        return { data: Buffer.from(`img:${url}`).toString("base64") };
      }
      return {};
    },
    on: () => {},
    detach: async () => {},
  } as unknown as CDPSession;

  const page = {
    url: () => url,
    title: async () => title,
    isClosed: () => closed,
    viewportSize: () => ({ width: 1280, height: 800 }),
    bringToFront: async () => {},
    opener: async () => openerPage,
    evaluate: async () => ({ text: "", url, hasWebAuthnInput: false }),
    context: () => ({
      pages: () => pagesRef,
      newCDPSession: async () => cdp,
    }),
    on: (ev: string, fn: (...args: unknown[]) => void) => {
      let set = listeners.get(ev);
      if (!set) {
        set = new Set();
        listeners.set(ev, set);
      }
      set.add(fn);
    },
    once: (ev: string, fn: (...args: unknown[]) => void) => {
      const wrapped = (...args: unknown[]) => {
        listeners.get(ev)?.delete(wrapped);
        fn(...args);
      };
      page.on(ev, wrapped);
    },
    off: (ev: string, fn: (...args: unknown[]) => void) => {
      listeners.get(ev)?.delete(fn);
    },
    _emit: (ev: string, ...args: unknown[]) => {
      for (const fn of [...(listeners.get(ev) ?? [])]) fn(...args);
    },
    _close: () => {
      closed = true;
      page._emit("close");
    },
  };
  return { page: page as unknown as Page & { _emit: (ev: string, ...args: unknown[]) => void; _close: () => void }, cdpSendCalls };
}

describe("Dogfood post-mortem daemon resilience fixes", () => {
  const servers: Array<Server<MockRelaySocketData>> = [];
  const clients: NodeRelayClient[] = [];

  afterEach(() => {
    while (clients.length) clients.pop()?.stop();
    while (servers.length) void servers.pop()?.stop(true);
  });

  test("P0: control-plane MCP lane never starves behind hung browser calls and hard timeout frees slots", async () => {
    const secret = "relay_secret_control_lane_test_123456";
    const relay = startMiniRelay(secret);
    servers.push(relay.server);

    const releaseHung: Array<() => void> = [];
    let browserDispatches = 0;

    const client = new NodeRelayClient({
      config: { relayUrl: relay.origin, nodeId: "node-ctrl", relaySecret: secret },
      maxInFlightRequests: 1,
      maxInFlightControlRequests: 2,
      mcpDispatchTimeoutMs: 180,
      dispatchLocalMcp: async (req) => {
        const payload = JSON.parse(await req.text()) as { method?: string; params?: { name?: string } };
        const toolName = payload.params?.name ?? payload.method ?? "";
        if (toolName === "interact") {
          browserDispatches += 1;
          await new Promise<void>((resolve) => {
            releaseHung.push(resolve);
            req.signal.addEventListener("abort", () => resolve(), { once: true });
          });
          // Simulate a hung handler that ignores abort until timeout wins the race.
          await Bun.sleep(400);
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response(JSON.stringify({ ok: true, toolName }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    clients.push(client);
    client.start();
    await relay.waitConnected();

    // Start a hung mutating browser write occupying the only browser slot.
    const hungWrite = relay.sendMcp("write-1", {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "interact", arguments: {} },
    });

    const deadline = Date.now() + 1_000;
    while (browserDispatches < 1 && Date.now() < deadline) await Bun.sleep(5);
    expect(browserDispatches).toBe(1);

    // Control-plane calls MUST sail through immediately while browser slot is saturated.
    const statusRes = await relay.sendMcp("ctrl-1", {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "session_status", arguments: {} },
    });
    expect(statusRes.status).toBe(200);
    expect(JSON.parse(Buffer.from(statusRes.bodyBase64, "base64").toString("utf8"))).toEqual({
      ok: true,
      toolName: "session_status",
    });

    const restartRes = await relay.sendMcp("ctrl-2", {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "restart_profile", arguments: {} },
    });
    expect(restartRes.status).toBe(200);

    // The hung browser write must time out with 504 UNKNOWN_OUTCOME and free its slot.
    const timedOut = await hungWrite;
    expect(timedOut.status).toBe(504);
    const timedOutBody = JSON.parse(Buffer.from(timedOut.bodyBase64, "base64").toString("utf8")) as {
      error: { code: string; message: string };
    };
    expect(timedOutBody.error.code).toBe("UNKNOWN_OUTCOME");

    // Next browser call succeeds immediately because the timed-out slot was released.
    const recovered = await relay.sendMcp("read-2", {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "read_page", arguments: {} },
    });
    expect(recovered.status).toBe(200);
    while (releaseHung.length) releaseHung.pop()?.();
  });

  test("P0: describeBlockingTabs surfaces structured popup flags without leaking foreign URLs or titles", async () => {
    const manager = new ClientTabManager({} as never);
    const activePage = { isClosed: () => false, opener: async () => null } as unknown as Page;
    const operatorPopup = {
      isClosed: () => false,
      url: () => "https://accounts.google.com/o/oauth2/secret-state",
      title: async () => "Sign in - Private Account",
      opener: async () => activePage,
    } as unknown as Page;
    const operatorTab = {
      isClosed: () => false,
      url: () => "https://bank.example.com/checking",
      title: async () => "My Bank",
      opener: async () => null,
    } as unknown as Page;

    const descriptors = await manager.describeBlockingTabs("mac", "client-a", [
      activePage,
      operatorPopup,
      operatorTab,
    ], activePage);
    expect(descriptors).toEqual([
      { category: "operator_tab_or_popup", isPopup: true },
      { category: "operator_tab_or_popup" },
    ]);
    const serialized = JSON.stringify(descriptors);
    expect(serialized).not.toContain("accounts.google.com");
    expect(serialized).not.toContain("Private Account");
    expect(serialized).not.toContain("bank.example.com");
  });

  test("P0 & P2: Takeover auto-follows OAuth popups, supports switch_page, and emits idle expiry audit cue", async () => {
    const expiredEvents: Array<{ profileId: string; reason: string }> = [];
    const manager = new TakeoverSessionManager({
      onSessionExpired: (ev) => expiredEvents.push({ profileId: ev.profileId, reason: ev.reason }),
    });

    const pages: Page[] = [];
    const parent = makeFakeTakeoverPage("https://dashboard.stripe.com/login", "Stripe Login", pages, null);
    pages.push(parent.page);

    const startSnap = await manager.start("mac", parent.page, { idleTimeoutMs: 1_000 });
    expect(startSnap.origin).toBe("https://dashboard.stripe.com");
    expect(startSnap.openPages).toBeUndefined();

    // Opening a Google OAuth popup auto-switches Takeover to the popup.
    const popup = makeFakeTakeoverPage(
      "https://accounts.google.com/v3/signin",
      "Sign in - Google",
      pages,
      parent.page,
    );
    pages.push(popup.page);
    parent.page._emit("popup", popup.page);
    await Bun.sleep(25);

    const popupFrame = await manager.getLatestFrame("mac");
    expect(popupFrame && "base64" in popupFrame ? popupFrame.origin : null).toBe("https://accounts.google.com");
    expect(popupFrame && "openPages" in popupFrame ? popupFrame.openPages : undefined).toEqual([
      { index: 0, origin: "https://dashboard.stripe.com", title: "Stripe Login", active: false, isPopup: false },
      { index: 1, origin: "https://accounts.google.com", title: "Sign in - Google", active: true, isPopup: true },
    ]);

    // Operator can manually switch back to page 0 via switch_page.
    const switched = await manager.dispatchInput("mac", { type: "switch_page", pageIndex: 0 }, { settleMs: 0 });
    expect(switched?.origin).toBe("https://dashboard.stripe.com");

    // Switching back to popup then closing it auto-returns to parent without dropping Takeover.
    await manager.dispatchInput("mac", { type: "switch_page", pageIndex: 1 }, { settleMs: 0 });
    pages.pop();
    popup.page._close();
    await Bun.sleep(25);
    expect(manager.isActive("mac")).toBe(true);
    const returned = await manager.getLatestFrame("mac");
    expect(returned && "origin" in returned ? returned.origin : null).toBe("https://dashboard.stripe.com");

    // Idle expiry emits explicit callback and TAKEOVER_IDLE_EXPIRED error cue.
    await manager.stop("mac");
    const shortSession = makeFakeTakeoverPage("https://example.com", "Example", [parent.page], null);
    await manager.start("mac-idle", shortSession.page, { idleTimeoutMs: 1_000 });
    // Force lastActivityAt past idleTimeoutMs via internal session map for instant deterministic test.
    const internalSession = (manager as unknown as { sessions: Map<string, { lastActivityAt: number }> }).sessions.get("mac-idle");
    if (internalSession) internalSession.lastActivityAt = Date.now() - 5_000;

    await expect(manager.getLatestFrame("mac-idle")).rejects.toMatchObject({
      code: "SESSION_EXPIRED",
      details: { reasonCode: "TAKEOVER_IDLE_EXPIRED", profileId: "mac-idle" },
    });
    expect(expiredEvents).toEqual([{ profileId: "mac-idle", reason: "idle_timeout" }]);
  });

  test("P1: isSignInRoute matches SPA hash routes and observePageAuth flags two-step email-first login pages", async () => {
    expect(isSignInRoute("https://vault.bitwarden.com/#/login")).toBe(true);
    expect(isSignInRoute("https://app.example.com/#!/signin?return=%2F")).toBe(true);
    expect(isSignInRoute("https://vault.bitwarden.com/#/vault")).toBe(false);

    // Mock a two-step login page (email input + "Log in to Bitwarden" + Continue button, no password yet).
    const fakeTwoStepPage = {
      isClosed: () => false,
      url: () => "https://vault.bitwarden.com/#/welcome",
      frames: () => [],
      mainFrame: () => null,
      evaluate: async () => ({
        hasErrorPanel: false,
        hasVisiblePassword: false,
        hasVisibleIdentifierInput: true,
        hasVisibleLoginForm: false,
        hasLoginPassword: false,
        hasDedicatedSignInForm: false,
        hasTwoStepSignInForm: true,
        hasVisibleChallenge: false,
        hasFederatedLogin: false,
        hasHeaderLoginCta: false,
        trimmedText: "Log in to Bitwarden Email address Continue",
        bodyTextLength: 42,
        hasInteractiveContent: true,
      }),
    } as unknown as Page;

    const obs = await observePageAuth(fakeTwoStepPage, 200);
    expect(obs.status).toBe("needs_reauth");
    expect(obs.advisory?.signal_reason).toBe("visible_login_form");
  });

  test("P0: evictUnresponsiveCdpPageTargets closes only wedged popups and preserves healthy tabs", async () => {
    const closedTargets: string[] = [];
    const cdpServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req, srv) {
        return srv.upgrade(req) ? undefined : new Response("not ws", { status: 400 });
      },
      websocket: {
        message(ws, raw) {
          const msg = JSON.parse(String(raw)) as {
            id: number;
            method: string;
            sessionId?: string;
            params?: Record<string, unknown>;
          };
          if (msg.method === "Target.getTargets") {
            ws.send(
              JSON.stringify({
                id: msg.id,
                result: {
                  targetInfos: [
                    { targetId: "healthy-stripe", type: "page", url: "https://dashboard.stripe.com/" },
                    { targetId: "wedged-oauth-popup", type: "page", openerId: "healthy-stripe", url: "https://accounts.google.com/o/oauth2/v2/auth" },
                  ],
                },
              }),
            );
            return;
          }
          if (msg.method === "Target.attachToTarget") {
            const tid = String(msg.params?.targetId ?? "");
            ws.send(JSON.stringify({ id: msg.id, result: { sessionId: `sess:${tid}` } }));
            return;
          }
          if (msg.method === "Page.getFrameTree") {
            if (msg.sessionId === "sess:healthy-stripe") {
              ws.send(JSON.stringify({ id: msg.id, result: { frameTree: { frame: { id: "f1" } } } }));
            }
            // Deliberately never answer for sess:wedged-oauth-popup!
            return;
          }
          if (msg.method === "Target.closeTarget") {
            closedTargets.push(String(msg.params?.targetId ?? ""));
            ws.send(JSON.stringify({ id: msg.id, result: { success: true } }));
            return;
          }
          if (msg.method === "Target.detachFromTarget") {
            ws.send(JSON.stringify({ id: msg.id, result: {} }));
            return;
          }
        },
      },
    });
    try {
      const res = await evictUnresponsiveCdpPageTargets(
        `ws://127.0.0.1:${cdpServer.port}/devtools/browser/test-guid`,
        { probeTimeoutMs: 200 },
      );
      expect(res.inspectedCount).toBe(2);
      expect(res.healthyTargetIds).toEqual(["healthy-stripe"]);
      expect(res.evictedTargetIds).toEqual(["wedged-oauth-popup"]);
      expect(closedTargets).toEqual(["wedged-oauth-popup"]);
    } finally {
      void cdpServer.stop(true);
    }
  });

  test("P0: resolveExactOriginPage targets caller-owned exact-origin OAuth popup without widening origins", () => {
    const parentPage = {
      isClosed: () => false,
      url: () => "https://dashboard.stripe.com/acct_123/settings/payouts",
    } as unknown as Page;
    const googlePopup = {
      isClosed: () => false,
      url: () => "https://accounts.google.com/o/oauth2/v2/auth?client_id=123",
    } as unknown as Page;
    const newerPopup = { ...googlePopup } as Page;
    const tab = {
      page: parentPage,
      interceptor: {
        getAllowedPopups: () => [googlePopup, newerPopup],
      },
    } as never;

    expect(resolveExactOriginPage(tab, "https://accounts.google.com")).toBe(newerPopup);
    expect(resolveExactOriginPage(tab, "https://accounts.google.com", getPageId(googlePopup))).toBe(googlePopup);
    expect(resolveExactOriginPage(tab, "https://dashboard.stripe.com")).toBe(parentPage);
    expect(resolveExactOriginPage(tab, "https://evil.example.com")).toBe(parentPage);
  });

  test("stalled session probes cannot occupy the control lane", async () => {
    const relaySecret = "relay_secret_probe_timeout_123456";
    const relay = startMiniRelay(relaySecret);
    servers.push(relay.server);
    const release = Promise.withResolvers<void>();
    const started = Promise.withResolvers<void>();
    const client = new NodeRelayClient({
      config: { relayUrl: relay.origin, nodeId: "node-probe", relaySecret },
      maxInFlightControlRequests: 1,
      dispatchLocalMcp: async req => {
        if ((await req.json()).params?.name === "session_status") {
          started.resolve();
          await release.promise;
        }
        return Response.json({ ok: true });
      },
    });
    clients.push(client);
    client.start();
    await relay.waitConnected();
    const probe = relay.sendMcp("probe", { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "session_status" } });
    await started.promise;
    try {
      expect((await relay.sendMcp("ping", { jsonrpc: "2.0", id: 2, method: "ping" })).status).toBe(200);
    } finally {
      release.resolve();
      await probe;
    }
  });

  test("P0: control-plane lane enforces a tighter abort timeout than browser writes well under 30s", async () => {
    const secret = "relay_secret_control_timeout_123456";
    const relay = startMiniRelay(secret);
    servers.push(relay.server);

    let controlAborted = false;
    const client = new NodeRelayClient({
      config: { relayUrl: relay.origin, nodeId: "node-ctrl-to", relaySecret: secret },
      mcpDispatchTimeoutMs: 600,
      controlDispatchTimeoutMs: 120,
      dispatchLocalMcp: async (req) => {
        await new Promise<void>((resolve) => {
          req.signal.addEventListener("abort", () => {
            controlAborted = true;
            resolve();
          }, { once: true });
        });
        await Bun.sleep(300);
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    });
    clients.push(client);
    client.start();
    await relay.waitConnected();

    const startedAt = Date.now();
    const res = await relay.sendMcp("ctrl-timeout", {
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "manage_tabs", arguments: { profileId: "mac", action: "list" } },
    });
    const elapsedMs = Date.now() - startedAt;
    expect(res.status).toBe(504);
    expect(controlAborted).toBe(true);
    const failure = JSON.parse(Buffer.from(res.bodyBase64, "base64").toString("utf8"));
    expect(failure.error.connection).toMatchObject({ lane: "custom", relayHost: new URL(relay.origin).host });
    expect(JSON.stringify(failure)).not.toContain(secret);
    expect(elapsedMs).toBeLessThan(450);

    // Mutating manage_tabs(open) must stay on the browser lane (higher deadline + UNKNOWN_OUTCOME on timeout).
    const openStartedAt = Date.now();
    const openRes = await relay.sendMcp("browser-open-timeout", {
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "manage_tabs", arguments: { profileId: "mac", action: "open", url: "https://example.com" } },
    });
    const openElapsedMs = Date.now() - openStartedAt;
    expect(openRes.status).toBe(504);
    expect(openElapsedMs).toBeGreaterThanOrEqual(450);
    expect(JSON.parse(Buffer.from(openRes.bodyBase64, "base64").toString("utf8"))).toMatchObject({
      error: { code: "UNKNOWN_OUTCOME" },
    });

    // Default deadlines must stay well below Executor's ~30s HTTP cutoff.
    const defaults = new NodeRelayClient({
      config: { relayUrl: relay.origin, nodeId: "node-defaults", relaySecret: secret },
      dispatchLocalMcp: async () => new Response("ok"),
    }) as unknown as { mcpDispatchTimeoutMs: number; controlDispatchTimeoutMs: number };
    expect(defaults.mcpDispatchTimeoutMs).toBeLessThan(25_000);
    expect(defaults.controlDispatchTimeoutMs).toBeLessThan(defaults.mcpDispatchTimeoutMs);
  });

  test("P0: describeBlockingTabs bounds stalled page.opener() probes without hanging", async () => {
    const manager = new ClientTabManager({} as never);
    const frozenPopup = {
      isClosed: () => false,
      url: () => "https://accounts.google.com/o/oauth2/v2/auth",
      opener: () => new Promise<Page | null>(() => {}),
    } as unknown as Page;

    const startedAt = Date.now();
    const blocking = await manager.describeBlockingTabs("mac", "client-a", [frozenPopup]);
    expect(Date.now() - startedAt).toBeLessThan(2_500);
    expect(blocking).toEqual([{ category: "operator_tab_or_popup" }]);
  });
});
