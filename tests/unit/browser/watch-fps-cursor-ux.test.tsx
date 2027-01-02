import { describe, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import { createElement } from "../../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../../portal/node_modules/react-dom/server";
import {
  AGENT_OVERLAY_HOST_ID,
  buildSafeAgentActionLabel,
  hideAgentVisualOverlay,
  showAgentVisualAction,
} from "../../../src/browser/page/agent-visual-overlay";
import {
  dispatchWheelWithSmoothing,
  inferScrollDirection,
} from "../../../src/browser/page/interaction/visual-scroll";
import {
  TAKEOVER_BANDWIDTH_PRESETS,
  TakeoverSessionManager,
  snapshotToStreamPacket,
  type TakeoverFrameSnapshot,
} from "../../../src/browser/takeover-session";
import {
  RELAY_WS_HIBERNATION_PING,
  RELAY_WS_HIBERNATION_PONG,
  TakeoverFrameWindow,
  decodeTakeoverStreamPacket,
  encodeTakeoverStreamPacket,
} from "@hansonhub/contracts/relay-protocol";
import { NodeRelayDO } from "../../../relay/src/node-relay-do";
import {
  createSerialInputQueue,
  extractFrame,
  extractUnchangedMetadata,
  mergeUnchangedFrameMetadata,
  samePreviewMetadata,
} from "../../../portal/src/components/recovery/protocol";
import { createViewerLink } from "../../../portal/src/components/recovery/viewer-link";
import { TakeoverTopHud } from "../../../portal/src/components/recovery/hud/TakeoverTopHud";
import { TakeoverBottomDock } from "../../../portal/src/components/recovery/hud/TakeoverBottomDock";
import type { PortalAdapter, TakeoverFrameSnapshot as PortalFrameSnapshot } from "../../../portal/src/types";

function createMockTakeoverPage() {
  const cdpCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  const cdpListeners = new Map<string, Array<(payload: unknown) => void>>();
  let captureCount = 0;

  const cdp = {
    send: async (method: string, params?: Record<string, unknown>) => {
      cdpCalls.push({ method, params });
      if (method === "Page.captureScreenshot") {
        captureCount += 1;
        return { data: Buffer.from(`shot-${captureCount}`).toString("base64") };
      }
      return {};
    },
    on: (event: string, fn: (payload: unknown) => void) => {
      const list = cdpListeners.get(event) ?? [];
      list.push(fn);
      cdpListeners.set(event, list);
    },
    detach: async () => {},
  };

  const page = {
    url: () => "https://app.example.com/dashboard",
    title: async () => "Dashboard",
    isClosed: () => false,
    viewportSize: () => ({ width: 1280, height: 800 }),
    evaluate: async () => null,
    once: () => {},
    on: () => {},
    off: () => {},
    context: () => ({
      newCDPSession: async () => cdp,
      pages: () => [page],
    }),
  };

  const emitFrame = (label: string, sessionId: number) => {
    const data = Buffer.from(label).toString("base64");
    for (const fn of cdpListeners.get("Page.screencastFrame") ?? []) {
      fn({ data, sessionId, metadata: { deviceWidth: 1280, deviceHeight: 800 } });
    }
  };

  return { page, cdpCalls, emitFrame };
}

describe("Watch 60 FPS streaming, multi-viewer enforcement, and live viewerCount", () => {
  test("Watch mode streams at full 60 FPS (everyNthFrame=1, no 80ms cap) and immediately pushes agent actions", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    const frames: TakeoverFrameSnapshot[] = [];

    try {
      await manager.start("work", mock.page as never, { mode: "watch", sessionId: "viewer-a" });
      const startCall = mock.cdpCalls.find((c) => c.method === "Page.startScreencast");
      expect(startCall?.params?.everyNthFrame).toBe(1);

      const unsub = manager.subscribe("work", (f) => frames.push(f), { emitLatest: true, source: "local" });
      expect(frames).toHaveLength(1);
      expect(frames[0]?.viewerCount).toBe(1);

      // Two frames spaced 20ms apart MUST both deliver in Watch mode (old 80ms cap would defer/drop).
      mock.emitFrame("frame-1", 1);
      await Bun.sleep(20);
      mock.emitFrame("frame-2", 2);
      expect(frames.map((f) => f.base64).slice(-2)).toEqual([
        Buffer.from("frame-1").toString("base64"),
        Buffer.from("frame-2").toString("base64"),
      ]);

      // Recording an agent action pushes updated telemetry to active Watch viewers immediately
      // as a metadata-only frame (0 image bytes so unchanged JPEGs are never re-sent over Relay).
      const beforeActionCount = frames.length;
      manager.recordAgentAction("work", {
        type: "scroll",
        label: "Scrolling down",
        ts: Date.now(),
      });
      expect(frames.length).toBe(beforeActionCount + 1);
      expect(frames.at(-1)?.agentAction?.label).toBe("Scrolling down");
      expect(frames.at(-1)?.base64).toBe("");

      unsub();
    } finally {
      await manager.stopAll();
    }
  });

  test("tracks live local + relay viewerCount accurately (1 -> 2 -> 3 -> 1) and enforces 60 FPS for multi-viewer sessions", async () => {
    const mock = createMockTakeoverPage();
    const manager = new TakeoverSessionManager();
    const viewer1Frames: TakeoverFrameSnapshot[] = [];
    const viewer2Frames: TakeoverFrameSnapshot[] = [];

    try {
      // Even if a session starts throttled (everyNthFrame=3, minFrameIntervalMs=60), joining a 2nd viewer forces 60 FPS.
      await manager.start("work", mock.page as never, {
        mode: "watch",
        sessionId: "viewer-1",
        everyNthFrame: 3,
        minFrameIntervalMs: 60,
      });

      const unsub1 = manager.subscribe("work", (f) => viewer1Frames.push(f), { emitLatest: true, source: "local" });
      expect(manager.getViewerCount("work")).toBe(1);
      expect(viewer1Frames.at(-1)?.viewerCount).toBe(1);

      const unsub2 = manager.subscribe("work", (f) => viewer2Frames.push(f), { emitLatest: true, source: "local" });
      expect(manager.getViewerCount("work")).toBe(2);
      expect(viewer1Frames.at(-1)?.viewerCount).toBe(2);
      expect(viewer2Frames.at(-1)?.viewerCount).toBe(2);

      // Multi-viewer join triggers a 60 FPS screencast restart with everyNthFrame=1.
      await Bun.sleep(10);
      const latestStart = [...mock.cdpCalls].reverse().find((c) => c.method === "Page.startScreencast");
      expect(latestStart?.params?.everyNthFrame).toBe(1);

      // Relay viewer joins alongside the 2 local viewers -> total 3!
      manager.setRelayViewerCount("work", 1, { pushIfUnchanged: true });
      expect(manager.getViewerCount("work")).toBe(3);
      expect(viewer1Frames.at(-1)?.viewerCount).toBe(3);

      // Binary stream packet encodes viewerCount cleanly in the header.
      const packet = snapshotToStreamPacket(viewer1Frames.at(-1)!);
      const decoded = decodeTakeoverStreamPacket(packet);
      expect(decoded?.header.viewerCount).toBe(3);

      // NaN relay viewer counts are ignored safely.
      manager.setRelayViewerCount("work", Number.NaN);
      expect(manager.getViewerCount("work")).toBe(3);

      // Relay viewer leaves and local viewer 2 leaves -> drops back to 1 with metadata-only push.
      manager.setRelayViewerCount("work", 0);
      expect(manager.getViewerCount("work")).toBe(2);
      expect(viewer1Frames.at(-1)?.base64).toBe("");
      unsub2();
      expect(manager.getViewerCount("work")).toBe(1);
      expect(viewer1Frames.at(-1)?.viewerCount).toBe(1);
      expect(viewer1Frames.at(-1)?.base64).toBe("");

      unsub1();
    } finally {
      await manager.stopAll();
    }
  });

  test("TakeoverFrameWindow preserves pending image bytes when a metadata-only packet arrives under backpressure", () => {
    const win = new TakeoverFrameWindow();
    const sent: ArrayBuffer[] = [];
    const emit = (packet: ArrayBuffer) => {
      sent.push(packet);
    };
    const p1 = encodeTakeoverStreamPacket(
      { type: "takeover_frame_push", profileId: "work", viewerCount: 1, mimeType: "image/webp" },
      new Uint8Array([1, 2, 3]),
    );
    const p2Image = encodeTakeoverStreamPacket(
      { type: "takeover_frame_push", profileId: "work", viewerCount: 1, mimeType: "image/webp" },
      new Uint8Array([9, 8, 7, 6]),
    );
    const p3MetaOnly = encodeTakeoverStreamPacket(
      {
        type: "takeover_frame_push",
        profileId: "work",
        viewerCount: 2,
        agentAction: { type: "click", label: "Clicking element", ts: 123 },
        mimeType: "image/webp",
      },
      new Uint8Array(0),
    );
    win.push(p1.buffer as ArrayBuffer, 100, emit);
    win.push(p2Image.buffer as ArrayBuffer, 110, emit);
    win.push(p3MetaOnly.buffer as ArrayBuffer, 115, emit);
    expect(sent).toHaveLength(1);
    win.ack(140, emit);
    expect(sent).toHaveLength(2);
    const flushed = decodeTakeoverStreamPacket(sent[1]!);
    expect(flushed?.header.viewerCount).toBe(2);
    expect((flushed?.header.agentAction as { label?: string })?.label).toBe("Clicking element");
    expect(Array.from(flushed?.imageBytes ?? [])).toEqual([9, 8, 7, 6]);
  });
});

describe("Agent visual overlay: persistent cursor, tip-pulse without element box, and smooth scrolling", () => {
  test("removes element bounding border boxes, keeps persistent cursor + tip pulse + scroll chevron, and preserves CSP/security guarantees", async () => {
    let capturedSource = "";
    const evalArgs: unknown[] = [];
    const mockPage = {
      isClosed: () => false,
      evaluate: async (fn: unknown, arg: unknown) => {
        capturedSource = String(fn);
        evalArgs.push(arg);
        return { endX: 320, endY: 240, travelMs: 0 };
      },
    } as unknown as Page;

    await showAgentVisualAction(mockPage, {
      type: "click",
      label: "Clicking element",
      x: 320,
      y: 240,
      box: { x: 280, y: 220, width: 80, height: 40 },
    });

    // Zero element bounding border box!
    expect(capturedSource).not.toContain("hh-highlight");
    // Has tip pulse, scroll directional chevron, persistent cursor (45s horizon instead of 1.9s vanish), closed Shadow DOM, zero globals/style tags.
    expect(capturedSource).toContain("hh-ripple");
    expect(capturedSource).toContain("hh-scroll-cue");
    expect(capturedSource).toMatch(/45000|45_000|45e3/);
    expect(capturedSource).toContain('attachShadow({ mode: "closed" })');
    expect(capturedSource).not.toContain("Symbol.for");
    expect(capturedSource).not.toContain("globalThis");
    expect(capturedSource).not.toContain('createElement("style")');
    expect(capturedSource).not.toContain("cssText");

    // Second action with NO coordinates preserves previous cursor memory in Node WeakMap.
    await showAgentVisualAction(mockPage, {
      type: "scroll",
      label: buildSafeAgentActionLabel({ type: "scroll", direction: "down" }),
      scrollDirection: "down",
    });
    const secondPayload = evalArgs[1] as { prevX: number | null; prevY: number | null; scrollDirection: string | null };
    expect(secondPayload.prevX).toBe(320);
    expect(secondPayload.prevY).toBe(240);
    expect(secondPayload.scrollDirection).toBe("down");

    // Labels support read_page and horizontal scroll directions safely.
    expect(buildSafeAgentActionLabel({ type: "read_page" })).toBe("Reading page");
    expect(buildSafeAgentActionLabel({ type: "scroll", direction: "left" })).toBe("Scrolling left");
    expect(buildSafeAgentActionLabel({ type: "wheel", direction: "right" })).toBe("Scrolling right");

    // hideAgentVisualOverlay clears the host cleanly on Control handoff.
    const removedIds: string[] = [];
    const cleanupPage = {
      isClosed: () => false,
      evaluate: async (_fn: unknown, hostId: string) => {
        removedIds.push(hostId);
      },
    } as unknown as Page;
    await hideAgentVisualOverlay(cleanupPage);
    expect(removedIds).toEqual([AGENT_OVERLAY_HOST_ID]);
  });

  test("inferScrollDirection & dispatchWheelWithSmoothing preserve exact wheel delta sum", async () => {
    expect(inferScrollDirection({ direction: "up" })).toBe("up");
    expect(inferScrollDirection({ deltaX: 0, deltaY: 360 })).toBe("down");
    expect(inferScrollDirection({ deltaX: -240, deltaY: 0 })).toBe("left");
    expect(inferScrollDirection({ deltaX: 180, deltaY: 20 })).toBe("right");

    const wheelEvents: Array<{ dx: number; dy: number }> = [];
    const page = {
      mouse: {
        wheel: async (dx: number, dy: number) => {
          wheelEvents.push({ dx, dy });
        },
      },
    } as unknown as Page;

    await dispatchWheelWithSmoothing(page, 60, 420, true);
    expect(wheelEvents.length).toBe(6);
    expect(wheelEvents.reduce((s, e) => s + e.dx, 0)).toBe(60);
    expect(wheelEvents.reduce((s, e) => s + e.dy, 0)).toBe(420);

    // Unwatched background wheel remains single-shot with zero delay.
    wheelEvents.length = 0;
    await dispatchWheelWithSmoothing(page, 0, 420, false);
    expect(wheelEvents).toEqual([{ dx: 0, dy: 420 }]);
  });
});

describe("Portal Top HUD round viewer-count badge and metadata protocol", () => {
  const stubAdapter = {
    mode: "local",
    loadSnapshot: async () => {
      throw new Error("unused");
    },
  } as unknown as PortalAdapter;

  const baseFrame: PortalFrameSnapshot = {
    profileId: "work",
    mimeType: "image/webp",
    base64: "eA==",
    width: 1280,
    height: 800,
    url: "https://example.com",
    origin: "https://example.com",
    title: "Example",
    timestamp: "2027-01-01T00:00:00Z",
    hasVaultEntry: false,
    mode: "watch",
    viewerCount: 1,
  };

  test("protocol helpers detect and merge viewerCount updates", () => {
    const f2 = { ...baseFrame, viewerCount: 2 };
    expect(samePreviewMetadata(baseFrame, f2)).toBe(false);
    expect(extractFrame({ frame: baseFrame, viewerCount: 3 })?.viewerCount).toBe(3);
    const meta = extractUnchangedMetadata({ unchanged: true, viewerCount: 2 } as never);
    expect(meta?.viewerCount).toBe(2);
    expect(mergeUnchangedFrameMetadata(baseFrame, meta!).viewerCount).toBe(2);
  });

  test("TakeoverTopHud renders clean Eye + More menu with watchers, size toggle, and quality inside dropdown", () => {
    const noopRef = { current: null };
    const makeProps = (viewerCount: number, moreMenuOpen = false) => ({
      closeBtnRef: noopRef,
      hudHidden: false,
      takeover: true,
      isWatchMode: true,
      touchKeyboardOpen: false,
      fullscreen: true,
      busy: false,
      canTakeover: true,
      pagesExpanded: false,
      moreMenuOpen,
      hasMultiplePages: false,
      openPages: [],
      visibleOtherPages: [],
      overflowPageCount: 0,
      profileName: "Work",
      adapter: stubAdapter,
      frame: { ...baseFrame, viewerCount },
      origin: "https://example.com",
      displayHost: "example.com",
      statusDotClass: "takeover-pill-dot is-live",
      statusNote: "",
      currentBwLabel: "Auto",
      magnified: false,
      fitViewport: true,
      onClose: () => {},
      onShowHud: () => {},
      onTuckHud: () => {},
      onTogglePagesExpanded: () => {},
      onClosePagesExpanded: () => {},
      onToggleMoreMenu: () => {},
      onCloseMoreMenu: () => {},
      onBeginTabChipHold: () => {},
      onEndTabChipHold: () => {},
      onTabChipClick: () => {},
      onSwitchPage: () => {},
      onCycleBandwidth: () => {},
      onToggleMagnified: () => {},
      onToggleFitViewport: () => {},
      onToggleFullscreen: () => {},
    });

    // Closed state with 1 watcher: clean Eye + More burger circle, zero count badge pip or quality clutter on top bar.
    const singleClosed = renderToStaticMarkup(createElement(TakeoverTopHud, makeProps(1, false)));
    expect(singleClosed).toContain('aria-label="Hide browser controls"');
    expect(singleClosed).toContain('aria-label="More options"');
    expect(singleClosed).not.toContain("takeover-viewer-count");
    expect(singleClosed).not.toContain("takeover-more-popover");
    expect(singleClosed).not.toContain(">Watching</span>");
    expect(singleClosed).not.toContain(">In control</span>");

    // Closed state with 2 watchers: subtle mint 2 pip appears on the More circle.
    const multiClosed = renderToStaticMarkup(createElement(TakeoverTopHud, makeProps(2, false)));
    expect(multiClosed).toContain("takeover-more-btn is-multi");
    expect(multiClosed).toContain('aria-label="More options (2 watchers)"');
    expect(multiClosed).toContain(">2</span>");

    // Open More dropdown shows watchers count, Original size toggle, Quality Auto, and Windowed view.
    const singleOpen = renderToStaticMarkup(createElement(TakeoverTopHud, makeProps(1, true)));
    expect(singleOpen).toContain("takeover-more-popover");
    expect(singleOpen).toContain("1 watcher");
    expect(singleOpen).toContain("Original size");
    expect(singleOpen).toContain("Quality");
    expect(singleOpen).toContain(">Auto</span>");
    expect(singleOpen).toContain("Windowed view");

    const multiOpen = renderToStaticMarkup(createElement(TakeoverTopHud, makeProps(2, true)));
    expect(multiOpen).toContain("2 watchers");
    expect(multiOpen).toContain("60 FPS");

    // TakeoverBottomDock omits routine click/scroll/read text tickers (cursor shows actions visually),
    // shows only blind secret fill indicator, and uses Hand back as primary Control CTA even when paused.
    const dockBase = {
      pasteFallbackRef: noopRef,
      takeover: true,
      activeAgentAction: { type: "click", label: "Clicking element", ts: Date.now(), tabUrl: "https://example.com" },
      error: "",
      statusNote: "",
      pasteFallbackOpen: false,
      pasteFallbackText: "",
      busy: false,
      switchingMode: false,
      canTakeover: true,
      touchKeyboardOpen: false,
      trackpadMode: false,
      vaultKey: "",
      studioOnly: true,
      profilePaused: true,
      pending: null,
      onShowHud: () => {},
      onDismissToast: () => {},
      onPasteFallbackTextChange: () => {},
      onSubmitPasteFallback: () => {},
      onClosePasteFallback: () => {},
      onSwitchMode: () => {},
      onQuickCopy: () => {},
      onQuickPaste: () => {},
      onToggleKeyboard: () => {},
      onSetTrackpadEnabled: () => {},
      onShowVault: () => {},
      onResume: () => {},
    };
    const watchDock = renderToStaticMarkup(createElement(TakeoverBottomDock, { ...dockBase, isWatchMode: true }));
    expect(watchDock).not.toContain("Clicking element");
    expect(watchDock).toContain("Take over");

    const blindWatchDock = renderToStaticMarkup(
      createElement(TakeoverBottomDock, {
        ...dockBase,
        isWatchMode: true,
        activeAgentAction: { type: "blind_fill", label: "Filling securely (blind)", ts: Date.now() },
      }),
    );
    expect(blindWatchDock).toContain("Filling securely (blind)");

    const controlDock = renderToStaticMarkup(createElement(TakeoverBottomDock, { ...dockBase, isWatchMode: false }));
    expect(controlDock).not.toContain("Clicking element");
    expect(controlDock).toContain("Hand back");
    expect(controlDock).not.toContain(">Done</span>");
  });

  test("serial input queue coalesces rapid typing behind in-flight requests and hover moves skip ping barrier", async () => {
    const dispatched: string[] = [];
    let releaseFirst!: () => void;
    const queue = createSerialInputQueue();
    const first = queue.enqueueText("h", async (t) => {
      dispatched.push(`type:${t}`);
      await new Promise<void>((r) => {
        releaseFirst = r;
      });
      return t;
    });
    // Let the first request enter flight before rapid subsequent characters arrive.
    await Bun.sleep(0);
    expect(dispatched).toEqual(["type:h"]);
    // Rapid keys typed while first HTTP POST is in flight coalesce into a single ordered batch.
    void queue.enqueueText("e", async (t) => {
      dispatched.push(`type:${t}`);
      return t;
    });
    void queue.enqueueText("l", async (t) => {
      dispatched.push(`type:${t}`);
      return t;
    });
    void queue.enqueueText("lo", async (t) => {
      dispatched.push(`type:${t}`);
      return t;
    });
    const enter = queue.enqueue(async () => {
      dispatched.push("key:Enter");
      return "Enter";
    });
    await Bun.sleep(0);
    expect(dispatched).toEqual(["type:h"]);
    releaseFirst();
    await Promise.all([first, enter]);
    expect(dispatched).toEqual(["type:h", "type:ello", "key:Enter"]);

    // Hover-only WS move (buttons: 0) must not force a ping/pong stall before the next click,
    // whereas active drag moves (buttons: 1) and scrolls keep ordered echo protection.
    const prevWindow = (globalThis as { window?: unknown }).window;
    const prevWs = (globalThis as { WebSocket?: unknown }).WebSocket;
    (globalThis as { window?: unknown }).window = { setTimeout, clearTimeout };
    (globalThis as { WebSocket?: unknown }).WebSocket = { OPEN: 1 };
    try {
      const sent: string[] = [];
      const ws = {
        readyState: 1,
        bufferedAmount: 0,
        send: (s: string) => sent.push(s === "ping" ? s : JSON.parse(s).event.type),
      };
      const link = createViewerLink(
        ws as never,
        { seq: 1, ticket: "t", path: "/", input: true, probe: true },
        () => {},
      );
      link.sendMotion({ type: "move", x: 50, y: 60, buttons: 0 }, "sess", "lock");
      await link.beforeCommand();
      expect(sent).toEqual(["move"]);

      link.sendMotion({ type: "scroll", x: 50, y: 60, deltaX: 0, deltaY: 120 }, "sess", "lock");
      const barrier = link.beforeCommand();
      expect(sent).toEqual(["move", "scroll", "ping"]);
      link.pong();
      await barrier;
      link.dispose();
    } finally {
      if (prevWindow === undefined) Reflect.deleteProperty(globalThis, "window");
      else (globalThis as { window?: unknown }).window = prevWindow;
      if (prevWs === undefined) Reflect.deleteProperty(globalThis, "WebSocket");
      else (globalThis as { WebSocket?: unknown }).WebSocket = prevWs;
    }
  });

  test("resource optimizations: DO registers hibernation auto-response, Low/Saver step down FPS while HD/Auto stay 60 FPS", () => {
    // Bandwidth presets keep HD & Auto at full 60 FPS while stepping Low (30 FPS) and Saver (24 FPS).
    expect(TAKEOVER_BANDWIDTH_PRESETS.high.everyNthFrame).toBe(1);
    expect(TAKEOVER_BANDWIDTH_PRESETS.high.minFrameIntervalMs).toBe(16);
    expect(TAKEOVER_BANDWIDTH_PRESETS.balanced.everyNthFrame).toBe(1);
    expect(TAKEOVER_BANDWIDTH_PRESETS.balanced.minFrameIntervalMs).toBe(16);
    expect(TAKEOVER_BANDWIDTH_PRESETS.low.everyNthFrame).toBe(2);
    expect(TAKEOVER_BANDWIDTH_PRESETS.low.minFrameIntervalMs).toBe(33);
    expect(TAKEOVER_BANDWIDTH_PRESETS.cellular.everyNthFrame).toBe(3);
    expect(TAKEOVER_BANDWIDTH_PRESETS.cellular.minFrameIntervalMs).toBe(42);

    // NodeRelayDO registers Cloudflare WebSocket Hibernation auto-response for idle daemon heartbeats.
    const registered: unknown[] = [];
    const prevPair = (globalThis as { WebSocketRequestResponsePair?: unknown }).WebSocketRequestResponsePair;
    class MockPair {
      constructor(public req: string, public resp: string) {}
    }
    (globalThis as { WebSocketRequestResponsePair?: unknown }).WebSocketRequestResponsePair = MockPair;
    try {
      const sent: string[] = [];
      const mockSocket = {
        send: (msg: string | ArrayBuffer) => { if (typeof msg === "string") sent.push(msg); },
        close: () => {},
        readyState: 1,
      };
      const doInstance = new NodeRelayDO(
        {
          acceptWebSocket: () => {},
          getWebSockets: () => [mockSocket],
          setWebSocketAutoResponse: (pair: unknown) => registered.push(pair),
        },
        {} as never,
      );
      expect(registered).toHaveLength(1);
      expect(registered[0]).toEqual(new MockPair(RELAY_WS_HIBERNATION_PING, RELAY_WS_HIBERNATION_PONG));

      // Fallback handler also replies hh:pong in non-Cloudflare runtimes.
      doInstance.webSocketMessage(mockSocket, RELAY_WS_HIBERNATION_PING);
      expect(sent).toEqual([RELAY_WS_HIBERNATION_PONG]);
    } finally {
      if (prevPair === undefined) Reflect.deleteProperty(globalThis, "WebSocketRequestResponsePair");
      else (globalThis as { WebSocketRequestResponsePair?: unknown }).WebSocketRequestResponsePair = prevPair;
    }
  });
});
