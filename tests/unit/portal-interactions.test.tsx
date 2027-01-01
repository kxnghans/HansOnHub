import { encodeTakeoverStreamPacket } from "@hansonhub/contracts/relay-protocol";
import { CompactEncrypt, importJWK } from "jose";
import { Recovery, createSerialInputQueue, keyboardShift } from "../../portal/src/components/Recovery";
import { createPreviewPainter } from "../../portal/src/components/preview-painter";
import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, createElement as h, Profiler } from "../../portal/node_modules/react";
import { createRoot } from "../../portal/node_modules/react-dom/client";
import { LiveSessions, SessionIcons, WatchLive } from "../../portal/src/components/LiveSessions";
import { AddSitePolicy } from "../../portal/src/components/AddSitePolicy";
import { PageHeading, PageRefreshContext } from "../../portal/src/components/PageHeading";
import { PullToRefresh, type PullToRefreshProps } from "../../portal/src/components/PullToRefresh";
import { AccountView } from "../../portal/src/views/AccountView";
import { createInitialSnapshot } from "../../portal/src/hooks/usePortalSnapshot";

// Drive only the animation clock. DOM events and React effects run normally.
async function withPortal(run: (win: Window, root: ReturnType<typeof createRoot>) => Promise<void>) {
  const win = new Window();
  const globals = { window: win, document: win.document, Element: win.Element, HTMLElement: win.HTMLElement,
    ResizeObserver: win.ResizeObserver, MutationObserver: win.MutationObserver, IS_REACT_ACT_ENVIRONMENT: true };
  const original = Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const);
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const root = createRoot(win.document.body.appendChild(win.document.createElement("div")));
  try {
    await run(win, root);
  } finally {
    await act(async () => root.unmount());
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await win.happyDOM.close();
  }
}

test("session actions respect device identity, viewer access, and revocation", () => withPortal(async (win, root) => {
  const snapshot = createInitialSnapshot("local");
  const node = { id: "one", status: "online", name: "Mac", platform: "macos", transport: "local",
    daemonVersion: "test", lastSeenAt: null };
  snapshot.nodes = [node, { ...node, id: "two", name: "Laptop" }, { ...node, id: "three", status: "offline" }];
  const work = { id: "work", name: "Work", nodeId: "one", healthStatus: "unknown", browserRunning: true, browserKind: "chrome" };
  snapshot.profiles = [work, { ...work, nodeId: "two" }, { ...work, nodeId: "three" },
    { ...work, id: "private", isProtected: true }, { ...work, id: "offline", browserRunning: false },
    { ...work, id: "busy", streamMode: "control", watchHost: "mail.yahoo.com" },
    { ...work, id: "foreign", local: { unmanaged: true, consoleErrors: 0, networkErrors: 0 } }];
  let calls = 0;
  const render = (offline = false, mode = "cloud") => act(async () => root.render(
    h(LiveSessions, { snapshot, adapter: { mode, takeover: async () => ({}) }, offline, refresh() {} },
      h(PageRefreshContext.Provider, { value: { refreshing: snapshot.status.paused, onRefresh: () => calls++ } },
        h(PageHeading, { title: "Workspace" }), h(SessionIcons), h(WatchLive, { profile: { ...work } }))),
  ));
  const buttons = () => win.document.querySelectorAll("button.session-icon");
  await render();
  expect(Array.from(buttons(), b => b.title)).toEqual([
    "Watch Work live · Chrome on Mac", "Watch Work live · Chrome on Laptop",
    "Work · Reopen Take Over · Chrome on Mac",
  ]);
  expect(buttons()[2]?.getAttribute("aria-disabled")).toBeNull();
  expect(buttons()[2]?.getAttribute("aria-haspopup")).toBe("dialog");
  expect(buttons()[2]?.classList.contains("is-controlled")).toBe(true);
  expect(buttons()[2]?.querySelector(".session-site")).toBeNull();
  await act(async () => buttons()[2]!.click());
  const menu = win.document.querySelector(".session-context-menu")!;
  expect([...menu.querySelectorAll("button")].map(b => b.textContent)).toEqual([
    "Join as Watch", "Take over control", "Close session",
  ]);
  expect(win.document.activeElement).toBe(menu.querySelector("button"));
  await act(async () => win.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Escape" })));
  snapshot.profiles[0] = { ...work, watchHost: "mail.yahoo.com", headless: true };
  snapshot.profiles[1] = { ...work, nodeId: "two", headless: false, watchHost: "private.local" };
  await render();
  expect(buttons()[0]?.title).toContain("Headless · mail.yahoo.com");
  expect(buttons()[1]?.title).toContain("Headed");
  const favicon = buttons()[0]?.querySelector(".session-site img");
  expect(favicon?.getAttribute("src")).toBe("/api/favicon?host=mail.yahoo.com");
  expect(buttons()[1]?.querySelector(".session-site")).toBeNull();
  await act(async () => { favicon!.dispatchEvent(new win.Event("error")); });
  expect(buttons()[0]?.querySelector(".session-site")).toBeNull();
  snapshot.profiles[0] = { ...work, watchHost: "www.google.com" };
  await render(false, "local");
  expect(buttons()[0]?.querySelector(".session-site .site-favicon-svg")).not.toBeNull();
  expect(buttons()[0]?.querySelector(".session-site img")).toBeNull();
  snapshot.profiles[0] = { ...work, watchHost: "news.ycombinator.com" };
  await render(false, "local");
  expect(buttons()[0]?.querySelector(".session-site img")?.getAttribute("src")).toBe(
    "/api/favicon?host=news.ycombinator.com",
  );
  expect(buttons()[1]?.querySelector(".session-site")).toBeNull();
  await render();
  expect(buttons()[0]?.querySelector(".session-site img")).not.toBeNull();
  expect(win.document.querySelector(".btn-watch-live")?.textContent).toContain("Watch live");
  const refresh = win.document.querySelector<HTMLButtonElement>(".page-refresh-btn")!;
  refresh.click();
  await act(async () => buttons()[1]!.click());
  snapshot.status.paused = true;
  await render();
  refresh.click();
  expect(calls).toBe(1);
  expect(buttons()).toHaveLength(0);
  snapshot.status.paused = false;
  snapshot.auth.requiresSignIn = true;
  await render();
  expect(buttons()).toHaveLength(0);
  snapshot.auth.requiresSignIn = false;
  await render(true);
  expect(buttons()).toHaveLength(0);
  await render();
  expect(buttons()).toHaveLength(3);
  expect(win.document.querySelector('[role="dialog"]')).toBeNull();
  await act(async () => root.render(h(SessionIcons)));
  expect(buttons()).toHaveLength(0);
}));

test("glints only on observed activity, never on ordinary refresh or reduced motion", () => withPortal(async (win, root) => {
  const snapshot = createInitialSnapshot("local");
  snapshot.nodes = [{ id: "mac", name: "Mac", status: "online", platform: "macos", transport: "local",
    daemonVersion: "test", lastSeenAt: null }];
  const profile = { id: "one", name: "One", nodeId: "mac", healthStatus: "unknown", browserRunning: true };
  const render = (watchHost: string | undefined, tabCount: number, streamMode: "watch" | null = null) => {
    snapshot.profiles = [{ ...profile, watchHost, tabCount, streamMode }];
    return act(async () => root.render(
      h(LiveSessions, { snapshot, adapter: { mode: "cloud", takeover: async () => ({}) }, refresh() {} }, h(SessionIcons))
    ));
  };
  await render("example.com", 1);
  const button = win.document.querySelector("button.session-icon")!;
  let glints = 0;
  let reduce = false;
  Object.defineProperty(win, "matchMedia", { value: () => ({ matches: reduce }) });
  Object.defineProperty(button.querySelector(".session-glint"), "animate", { value: () => { glints++; } });
  await render("example.com", 1);
  expect(glints).toBe(0);
  await render("mail.yahoo.com", 1);
  await render("mail.yahoo.com", 2);
  await render("mail.yahoo.com", 2, "watch");
  expect(glints).toBe(3);
  await render(undefined, 1);
  await render("mail.yahoo.com", 1);
  reduce = true;
  await render("example.com", 2);
  expect(glints).toBe(3);
  expect(win.document.querySelector("button.session-icon")).toBe(button);
}));

test("refresh handles interruption, failure, motion changes, sticky positioning and backing-store cleanup", () =>
  withPortal(async (win, root) => {
    let frame: FrameRequestCallback | undefined;
    let timer: (() => void) | undefined;
    let now = performance.now();
    let calls = 0;
    const gradient = { addColorStop() {} };
    const context = new Proxy({}, { get: (_, key) => String(key).includes("Gradient") ? () => gradient : () => {} });
    Object.assign(win.HTMLCanvasElement.prototype, { getContext: () => context });
    Object.assign(win, {
      requestAnimationFrame: (fn: FrameRequestCallback) => { frame = fn; return 1; },
      cancelAnimationFrame: () => { frame = undefined; },
      setTimeout: (fn: () => void) => { timer = fn; return 1; },
      clearTimeout: () => { timer = undefined; },
    });
    const tick = (count: number) => act(async () => {
      for (let i = 0; i < count && frame; i++) {
        const next = frame;
        frame = undefined;
        next(now += 32);
      }
    });
    const complete = () => act(async () => {
      expect(timer).toBeDefined();
      const fn = timer!;
      timer = undefined;
      fn();
    });
    const body = win.document.body;
    const stage = () => win.document.querySelector(".ptr-stage")!;
    const render = (options: Partial<PullToRefreshProps> = {}) => act(async () => root.render(h(PullToRefresh, {
      refreshing: false, onRefresh: async () => { calls++; }, ...options,
    })));
    const touch = (type: string, y = 0, count = 1, x = 20, target = body) => act(async () => {
      const ev = new win.Event("touch" + type, { bubbles: true, cancelable: true });
      Object.assign(ev, { touches: Array.from({ length: count }, () => ({ clientX: x, clientY: y })) });
      target.dispatchEvent(ev);
    });
    const pull = async () => { await touch("start"); await touch("move", 160); await tick(3); };
    const html = win.document.documentElement;
    html.style.cssText = "--accent: #0ef; --ink: rgb(22, 44, 55); --bg: #010203";
    await render();
    await touch("start"); await touch("move", 40, 1, 160); await touch("end");
    expect(frame).toBeUndefined();
    await pull();
    await touch("start", 0, 2);
    await tick(55);
    expect(stage().classList.contains("is-idle")).toBe(true);
    const nested = body.appendChild(win.document.createElement("div"));
    nested.style.overflowY = "auto";
    Object.defineProperties(nested, { scrollTop: { value: 5 }, scrollHeight: { value: 200 } });
    await touch("start", 0, 1, 0, nested);
    await touch("move", 160, 1, 0, nested);
    expect(frame).toBeUndefined();
    await touch("start", 0, 1, 0, body.appendChild(win.document.createElement("section")));
    await touch("move", 45); await tick(2); await touch("move", 50, 2); await tick(55);
    await pull(); await touch("move", 45); await touch("cancel"); await tick(55);
    await pull(); await touch("move", 2); await touch("end"); await tick(55);
    expect(calls).toBe(0);
    await pull(); await touch("end");
    expect(calls).toBe(1);
    await tick(28); await complete();
    expect(stage().classList.contains("is-snap-lock")).toBe(true);
    await tick(22);
    expect(stage().classList.contains("is-diamond-fold")).toBe(true);
    await tick(30);
    expect(frame).toBeUndefined();
    expect(Array.from(win.document.querySelectorAll("canvas"), el => el.width)).toEqual([0, 0]);

    for (const onRefresh of [() => { throw Error("sync"); }, async () => false, async () => { throw Error("offline"); }]) {
      await render({ onRefresh });
      await pull(); await touch("end"); await complete();
      expect(stage().classList.contains("is-returning")).toBe(true);
      await tick(55);
    }
    html.style.cssText = "--accent: currentColor";
    html.setAttribute("data-theme", "light");
    await render({ forceReducedMotion: true, onRefresh() {} });
    await pull(); await touch("end"); await complete();
    await touch("start"); await touch("move", 42); await touch("end");
    await pull(); await touch("cancel");
    await pull(); await touch("end"); await complete();
    expect(frame).toBeUndefined();
    expect(win.document.querySelector("canvas")).toBeNull();
    await render({ forceReducedMotion: false });
    const head = body.appendChild(win.document.createElement("header"));
    head.className = "page-head--sticky";
    head.getBoundingClientRect = () => new win.DOMRect(0, 64, 360, 40);
    win.scrollTo(0, 120);
    const triggerRun = { id: 1, promise: Promise.resolve(true) };
    await render({ triggerRun });
    expect(stage().classList.contains("is-pinned")).toBe(true);
    expect(stage().style.getPropertyValue("--ptr-pin-top")).toBe("104px");
    await tick(8);
    await render({ forceReducedMotion: true });
    expect(frame).toBeUndefined();
    await render({ forceReducedMotion: false });
    await tick(26); await complete(); await tick(50);
    expect(stage().classList.contains("is-pinned")).toBe(false);
    head.remove();
    await render({ triggerRun: { id: 2, promise: Promise.reject(Error("offline")) } });
    await complete(); await tick(55);
    await render({ triggerRun: { id: 3 } });
    await render({ refreshing: true });
    expect(timer).toBeUndefined();
    await render();
    expect(timer).toBeDefined();
    const lateFrame = frame!;
    await render({ disabled: true });
    lateFrame(now + 32);
    expect(frame).toBeUndefined();
    expect(timer).toBeUndefined();
    await render();
    win.scrollTo(0, 0);
    await render({ triggerRun: { id: 4, promise: Promise.resolve(true) } });
    await tick(5);
    await render({ forceReducedMotion: true });
    await render({ forceReducedMotion: false });
    await tick(4);
    await act(async () => root.render(null));
    expect(timer).toBeUndefined();
  }));

test("AddSitePolicy renders inline SSRF validation errors for blocked origins", () => withPortal(async (win, root) => {
  const snapshot = createInitialSnapshot("cloud");
  await act(async () => root.render(
    h(AddSitePolicy, {
      snapshot,
      initial: "",
      review: { site: "http://localhost:3000", client: "cli_test" },
      onClose() {},
      save: async () => undefined,
    })
  ));
  const alert = win.document.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("Loopback and private network hosts are blocked by SSRF policy");
  expect(win.document.body.textContent).toContain("Blocked or invalid site");
  expect(win.document.body.textContent).not.toContain("Enter a site domain");
}));

test("SessionIcons renders Watch active sessions icon carousel with clean accessibility labels", () => withPortal(async (win, root) => {
  const snapshot = createInitialSnapshot("cloud");
  snapshot.auth.requiresSignIn = false;
  snapshot.nodes = [{ id: "mac", name: "Mac Studio", status: "online", platform: "macos", transport: "relay",
    daemonVersion: "0.1.0-beta.21", lastSeenAt: null }];
  snapshot.profiles = [
    { id: "beta", name: "Beta Dev Profile", nodeId: "mac", healthStatus: "healthy", browserRunning: true, browserKind: "chrome" },
    { id: "ctrl", name: "Takeover Profile", nodeId: "mac", healthStatus: "healthy", browserRunning: true, browserKind: "chrome", streamMode: "control" },
  ];
  await act(async () => root.render(
    h(LiveSessions, { snapshot, adapter: { mode: "cloud", takeover: async () => ({}) }, offline: false, refresh() {} },
      h(SessionIcons, { label: "Watch active sessions" }))
  ));
  expect(win.document.querySelector(".session-icons-label")?.textContent).toContain("Watch active sessions");
  const chips = Array.from(win.document.querySelectorAll("button.session-icon"));
  expect(chips).toHaveLength(2);
  expect(chips[0]?.getAttribute("aria-label")).toContain("Beta Dev Profile");
  expect(chips[0]?.querySelector(".session-live-aura")).not.toBeNull();
  expect(chips[1]?.getAttribute("aria-label")).toContain("Takeover Profile");
  expect(chips[1]?.classList.contains("is-controlled")).toBe(true);
}));

test("Account opens the selected remote vault and mounts the import guide only while open", () => withPortal(async (win, root) => {
  const { account, status } = createInitialSnapshot("cloud");
  const adapter = { mode: "cloud", sendVaultSetupEnvelope: async () => { throw new Error("unexpected setup"); } };
  const node = { id: "mac", name: "Mac", status: "online", platform: "macos", transport: "relay",
    daemonVersion: "test", lastSeenAt: null };
  await act(async () => root.render(h(AccountView, {
    mode: "cloud", adapter, account, status, profiles: [], nodes: [node], clients: [], busy: false,
    refresh: async () => {}, navigate() {}, onRevokeClient: async () => {}, onOpenConnectClient() {}, onCopy() {},
  })));
  const doc = win.document;
  const waitForDom = async (predicate: () => boolean) => {
    for (let i = 0; i < 40; i += 1) {
      if (predicate()) return;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
    }
  };
  const toggle = doc.querySelector<HTMLButtonElement>('button[aria-controls="vault-detail-bitwarden"]')!;
  expect(doc.querySelector("#vault-detail-bitwarden details")).toBeNull();
  await act(async () => {
    toggle.click();
    await import("../../portal/src/components/VaultRemoteSetup");
  });
  await waitForDom(() => Boolean(doc.querySelector("#vault-detail-bitwarden details")?.textContent?.includes("Unlock Bitwarden remotely")));
  expect(doc.querySelector("#vault-detail-bitwarden details")?.textContent).toContain("Unlock Bitwarden remotely");
  expect(doc.querySelector("#vault-detail-infisical details")).toBeNull();
  await act(async () => toggle.click());
  expect(doc.querySelector("#vault-detail-bitwarden details")).toBeNull();
  expect(doc.querySelector('[role="dialog"]')).toBeNull();
  const trigger = doc.querySelector<HTMLButtonElement>(".vault-import-trigger")!;
  trigger.focus();
  await act(async () => {
    trigger.click();
    await import("../../portal/src/components/ImportPasswordsModal");
  });
  await waitForDom(() => Boolean(doc.querySelector(".vault-import-modal")?.textContent?.includes("Import from")));
  expect(doc.querySelector(".vault-import-modal")?.textContent).toContain("Import from");
  await act(async () => doc.querySelector<HTMLButtonElement>('button[aria-label="Close dialog"]')!.click());
  expect(doc.querySelector('[role="dialog"]')).toBeNull();
  expect(doc.activeElement).toBe(trigger);
}));

function renderPreview(root: ReturnType<typeof createRoot>, mode: "watch" | "control", input = async () => ({}), changeMode = null) {
  const frame = {
    profileId: "work", mimeType: "image/jpeg", base64: "eA==", width: 390, height: 844,
    url: "https://example.com/", origin: "https://example.com", title: "Example", mode,
    openPages: [0, 1].map(index => ({ index, active: !index, title: "Tab", origin: "https://example.com" })),
  };
  return act(async () => {
    root.render(h(Recovery, {
      studioOnly: true, initialMode: mode, focus: "work", clients: [], nodes: [], policies: [],
      profiles: [{ id: "work", name: "Work", nodeId: "one", healthStatus: "unknown" }],
      adapter: { mode: "cloud", takeover: async (_, action, options) => {
        if (action === "input") return input(options.event, frame);
        if (action === "take_control" && changeMode) return changeMode();
        return { frame };
      } },
      refresh() {},
    }));
  });
}

test("mobile keyboard focuses inside both gestures, handles soft edits and ignores a late tap after dismissal", () =>
  withPortal(async (win, root) => {
    win.happyDOM.setInnerWidth(390);
    const events = [];
    let resolveClick;
    await renderPreview(root, "control", async (event, frame) => {
      events.push(event);
      if (event.type === "click") return new Promise(resolve => {
        resolveClick = editable => resolve({ frame: { ...frame, activeInput: { editable, inputType: "email" } } });
      });
      return {};
    });
    const proxy = win.document.querySelector("input.takeover-kbd-proxy")!;
    const keyboard = win.document.querySelector('[aria-label="Show keyboard"]')!;
    const stage = win.document.querySelector(".takeover-canvas-stage")!;
    const focused = () => win.document.activeElement === proxy;
    const tucked = () => !!win.document.querySelector(".is-hud-tucked");
    await act(async () => {
      keyboard.click();
      expect(focused()).toBe(true);
    });
    expect(keyboard.getAttribute("aria-pressed")).toBe("true");
    await act(async () => {
      keyboard.click();
      expect(focused()).toBe(false);
    });
    await act(async () => {
      stage.click();
      expect(focused()).toBe(true); // before the adapter promise even starts
    });
    await act(async () => resolveClick(true));
    expect(proxy.getAttribute("inputmode")).toBe("email");
    expect(tucked()).toBe(false);
    await act(async () => {
      proxy.value = "に";
      proxy.dispatchEvent(new win.InputEvent("input", { bubbles: true, isComposing: true }));
      proxy.value = "日本";
      proxy.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "insertText" }));
      proxy.value = "";
      proxy.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "deleteContentBackward" }));
      proxy.dispatchEvent(new win.KeyboardEvent("keydown", { bubbles: true, key: "Enter", cancelable: true }));
    });
    expect(events.map(e => e.text ?? e.key ?? e.type)).toEqual(["click", "日本", "Backspace", "Enter"]);
    await act(async () => stage.click());
    await act(async () => keyboard.click());
    await act(async () => resolveClick(true));
    expect(focused()).toBe(false);
    await act(async () => stage.click());
    await act(async () => {
      proxy.value = "discard";
      proxy.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "insertReplacementText" }));
      resolveClick(false);
    });
    expect(events.some(event => event.text === "discard")).toBe(false);
    expect(focused()).toBe(false);
    expect(tucked()).toBe(false);
    await act(async () => win.document.querySelector('[aria-label="Hide browser controls"]')!.click());
    expect(tucked()).toBe(true);
    await act(async () => win.document.querySelector(".takeover-hud-reveal")!.click());
    expect(tucked()).toBe(false);
  }));

test("Take Over waits for confirmation, ignores repeated taps and stale watch polls", () =>
  withPortal(async (win, root) => {
    let confirm;
    let switches = 0;
    let inputs = 0;
    await renderPreview(root, "watch", async () => { inputs++; return {}; }, () => {
      switches++;
      return new Promise(resolve => { confirm = resolve; });
    });
    const take = win.document.querySelector('[aria-label="Take over browser control"]')!;
    const stage = win.document.querySelector(".takeover-canvas-stage")!;
    await act(async () => { take.click(); take.click(); });
    await act(async () => stage.click());
    expect(switches).toBe(1);
    expect(inputs).toBe(0);
    expect(stage.classList.contains("is-watching")).toBe(true);
    expect(win.document.querySelector(".is-hud-tucked")).toBeNull();
    await act(async () => confirm({ mode: "control" }));
    expect(stage.classList.contains("is-interactive")).toBe(true);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 450)); });
    expect(stage.classList.contains("is-interactive")).toBe(true);
  }));

for (const blocked of [false, true]) {
  test(`Studio resumes the owned session when ${blocked ? "Hand back is blocked" : "Take control finds a pending write"}`, () =>
    withPortal(async (win, root) => {
      const pending = crypto.randomUUID();
      const origin = "https://review.example";
      const code = "PENDING_RECOVERY_REQUIRES_CONFIRM";
      let closed = 0;
      let refreshes = 0;
      const calls = [];
      const adapter = { mode: "cloud", takeover: async (_, action, options) => {
        calls.push({ action, options });
        if (action === "start") return { mode: "watch", pending: null, origin: "https://stale.example" };
        if (action === "take_control") return { mode: "control", lockId: "owned", ...(blocked
          ? { pending: null, origin: "https://stale.example" } : { pending, origin }) };
        if (action === "release_control") throw Object.assign(new Error("Review the interrupted write."), {
          status: 409, code, details: { reasonCode: code, paused: true, pending, origin },
        });
        return {};
      } };
      await act(async () => root.render(h(Recovery, {
        adapter, studioOnly: true, initialMode: "watch", focus: "work", clients: [], policies: [], nodes: [],
        profiles: [{ id: "work", name: "Work", nodeId: "one", healthStatus: "unknown",
          recovery: { paused: false, pending: null } }],
        refresh() { refreshes++; }, onStudioClose() { closed++; },
      })));
      const button = (label: string) => win.document.querySelector(`[aria-label="${label}"]`);
      await act(async () => button("Take over browser control")!.click());
      if (blocked) {
        const before = refreshes;
        await act(async () => button("Hand back control to agent")!.click());
        expect(refreshes).toBeGreaterThan(before);
        expect(win.document.querySelector(".takeover-toast.is-error")?.textContent).toContain("interrupted write");
      }
      expect(button("Hand back control to agent")).toBeNull();
      expect(closed).toBe(0);
      await act(async () => button("Resume agent")!.click());
      const resume = calls.filter(call => call.action === "resume");
      expect(resume).toHaveLength(1);
      expect(resume[0].options).toMatchObject({ pending, origin, lockId: "owned", sessionId: calls[0].options.sessionId });
      expect(resume[0].options.force).toBeUndefined();
      expect(calls.some(call => call.action === "stop")).toBe(false);
      expect(closed).toBe(1);
      expect(win.document.querySelector(".takeover-overlay")).toBeNull();
    }));
}

test("closing during a delayed switch allows the same profile to reconnect and switch again", () =>
  withPortal(async (win, root) => {
    let finish;
    const adapter = { mode: "cloud", takeover: async (_, action) => action === "take_control"
      ? new Promise(resolve => { finish = resolve; }) : { mode: "watch" } };
    const render = handoffId => act(async () => root.render(h(Recovery, {
      adapter, studioOnly: true, initialMode: "watch", focus: "work", clients: [], policies: [], nodes: [],
      profiles: [{ id: "work", name: "Work", nodeId: "one", healthStatus: "unknown" }], refresh() {}, handoffId,
    })));
    await render("first");
    const take = () => win.document.querySelector('[aria-label="Take over browser control"]')!;
    await act(async () => take().click());
    expect(take().disabled).toBe(true);
    await act(async () => win.document.querySelector('[aria-label="Close remote studio"]')!.click());
    await render("second");
    await act(async () => finish({ mode: "control" }));
    expect(take().disabled).toBe(false);
    await act(async () => take().click());
    await act(async () => finish({ mode: "control" }));
    expect(win.document.querySelector(".takeover-canvas-stage.is-interactive")).toBeTruthy();
  }));

test("Watch taps toggle controls, settle timer resets on activity and the tab menu pins the HUD", () =>
  withPortal(async (win, root) => {
    const timers = new Map();
    const start = win.setTimeout.bind(win);
    const clear = win.clearTimeout.bind(win);
    win.setTimeout = (fn, ms, ...args) => {
      if (ms !== 2700) return start(fn, ms, ...args);
      const id = Symbol();
      timers.set(id, fn);
      return id;
    };
    win.clearTimeout = id => { if (!timers.delete(id)) clear(id); };
    await renderPreview(root, "watch");
    const stage = win.document.querySelector(".takeover-canvas-stage")!;
    const tucked = () => !!win.document.querySelector(".is-hud-tucked");
    expect(tucked()).toBe(false);
    await act(async () => stage.click());
    expect(tucked()).toBe(true);
    const first = [...timers.keys()][0];
    await act(async () => { stage.dispatchEvent(new win.WheelEvent("wheel", { bubbles: true })); });
    expect(timers.has(first)).toBe(false);
    expect(timers.size).toBe(1);
    await act(async () => [...timers.values()][0]());
    expect(tucked()).toBe(false);
    await act(async () => stage.click());
    await act(async () => stage.click());
    expect(tucked()).toBe(false);
    expect(timers.size).toBe(0);
    await act(async () => win.document.querySelector(".takeover-pill-main")!.click());
    expect(win.document.querySelector(".takeover-pages-popover")).toBeTruthy();
    await act(async () => { stage.dispatchEvent(new win.WheelEvent("wheel", { bubbles: true })); });
    expect(tucked()).toBe(false);
    expect(timers.size).toBe(0);
    expect(win.document.querySelector(".takeover-kbd-proxy")!.disabled).toBe(true);
  }));

test("motion coalesces only between ordered inputs and resets with the viewer", async () => {
  const queue = createSerialInputQueue();
  const events = [];
  const move = x => queue.enqueueMotion({ type: "move", x, y: 1 }, async e => events.push(e.x), () => true);
  move(1);
  move(2);
  void queue.enqueue(async () => events.push("click"));
  move(3);
  move(4);
  for (const deltaY of [3, 7]) {
    queue.enqueueMotion({ type: "scroll", x: 0, y: 0, deltaX: 0, deltaY }, async e => events.push(e.deltaY), () => true);
  }
  await queue.enqueue(async () => {});
  move(5);
  queue.reset();
  await queue.enqueue(async () => {});
  expect(events).toEqual([2, "click", 4, 10]);
});

test("preview painter keeps only the newest waiting JPEG, closes bitmaps and discards detached paints", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
  const painted = [], closed = [], decoded = [];
  let finish;
  Object.defineProperty(globalThis, "createImageBitmap", { configurable: true, value: async source => {
    decoded.push(source);
    return new Promise(resolve => {
      finish = () => resolve({ width: 42, height: 23, source, close: () => closed.push(source) });
    });
  } });
  try {
    const painter = createPreviewPainter();
    const canvas = { getContext: () => ({ drawImage: image => painted.push(image.source) }) };
    painter.attach(canvas);
    const frames = [new Blob(["a"]), new Blob(["b"]), new Blob(["c"])];
    for (const frame of frames) painter.push(frame);
    expect(decoded).toHaveLength(1);
    finish();
    await Bun.sleep(0);
    expect(decoded[1]).toBe(frames[2]);
    painter.attach(null);
    finish();
    await Bun.sleep(0);
    expect(painted).toEqual([frames[0]]);
    expect(closed).toEqual([frames[0], frames[2]]);
  } finally {
    if (original) Object.defineProperty(globalThis, "createImageBitmap", original);
    else Reflect.deleteProperty(globalThis, "createImageBitmap");
  }
});

test("binary push acknowledges immediately without React commits for new pixels and pauses hidden viewers", () =>
  withPortal(async (win, root) => {
    const acks: string[] = [];
    const painted: number[] = [];
    let release;
    Object.assign(win.HTMLCanvasElement.prototype, { getContext: () => ({ drawImage: image => painted.push(image.width) }) });
    let commits = 0;
    class MockViewer {
      static OPEN = 1;
      static instance: MockViewer;
      readyState = 1;
      constructor() { MockViewer.instance = this; }
      send(raw: string) { acks.push(JSON.parse(raw).type); }
      close() { this.readyState = 3; }
      onmessage?: (evt: { data: ArrayBuffer }) => void;
    }
    const originalWs = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
    const originalBitmap = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
    Object.defineProperty(globalThis, "WebSocket", { value: MockViewer, configurable: true });
    Object.defineProperty(globalThis, "createImageBitmap", { configurable: true, value: async source =>
      ({ width: (await source.arrayBuffer()).byteLength === 2 ? 240 : 100, height: 80, close() {} }) });
    const push = (seq: number, origin = "https://example.com") => MockViewer.instance.onmessage!({
      data: encodeTakeoverStreamPacket({
        type: "takeover_frame_push", profileId: "work", width: 100, height: 80, origin, mode: "watch",
        timestamp: String(seq), frameHash: String(seq), frameRevision: seq,
      }, new Uint8Array([seq])).buffer,
    });
    try {
      await act(async () => root.render(h(Profiler, { id: "preview", onRender: () => { commits++; } },
        h(Recovery, {
          studioOnly: true, initialMode: "watch", focus: "work", clients: [], nodes: [], policies: [],
          profiles: [{ id: "work", name: "Work", nodeId: "one", healthStatus: "unknown" }],
          adapter: { mode: "cloud", takeover: async (_, action) => {
              if (action === "take_control") return { mode: "control", controlGeneration: 2 };
              if (action === "release_control") return new Promise(resolve => { release = resolve; });
              return { streamTicket: "one", streamPath: "/stream" };
            },
            resolveTakeoverStreamUrl: () => "wss://example.com/stream" },
          refresh() {},
        }))));
      await act(async () => {
        push(1);
        expect(acks).toEqual(["ack"]);
      });
      const first = commits;
      await act(async () => { push(2); push(3); });
      expect(acks).toHaveLength(3);
      expect(commits).toBe(first);
      Object.defineProperty(win.document, "hidden", { value: true, configurable: true });
      await act(async () => push(4));
      expect(acks).toHaveLength(3);
      Object.defineProperty(win.document, "hidden", { value: false, configurable: true });
      win.document.dispatchEvent(new win.Event("visibilitychange"));
      expect(acks).toHaveLength(4);
      await act(async () => push(5, "https://other.example"));
      expect(commits).toBeGreaterThan(first);
      expect(win.document.querySelector(".takeover-pill-host")?.textContent).toBe("other.example");
      await act(async () => win.document.querySelector('[aria-label="Take over browser control"]')!.click());
      await act(async () => win.document.querySelector('[aria-label="Hand back control to agent"]')!.click());
      await act(async () => MockViewer.instance.onmessage!({
        data: encodeTakeoverStreamPacket({
          type: "takeover_frame_push", profileId: "work", width: 240, height: 80, mode: "watch",
          timestamp: "6", frameRevision: 6,
        }, new Uint8Array([6, 7])).buffer,
      }));
      expect(painted.at(-1)).toBe(100);
      await act(async () => { release({ mode: "watch" }); await Bun.sleep(0); });
      expect(painted.at(-1)).toBe(240);
      expect(win.document.querySelector(".takeover-canvas-stage canvas")!.width).toBe(240);
      await act(async () => win.document.querySelector('[aria-label="Take over browser control"]')!.click());
      const socket = MockViewer.instance;
      expect(win.document.querySelector(".takeover-canvas-stage.is-interactive")).toBeTruthy();
      for (const controlGeneration of [3, 2]) {
        await act(async () => socket.onmessage!({
          data: encodeTakeoverStreamPacket({
            type: "takeover_frame_push", profileId: "work", mode: "control", controlGeneration,
            width: 240, height: 80, frameRevision: 7,
          }, new Uint8Array([7])).buffer,
        }));
        expect(win.document.querySelector(".takeover-canvas-stage.is-interactive")).toBeNull();
        expect(win.document.querySelector('[aria-label="Take over browser control"]')).toBeTruthy();
        expect(socket.readyState).toBe(1);
      }
    } finally {
      for (const [name, descriptor] of [["WebSocket", originalWs], ["createImageBitmap", originalBitmap]] as const) {
        if (descriptor) Object.defineProperty(globalThis, name, descriptor);
        else Reflect.deleteProperty(globalThis, name);
      }
    }
  }));

test("smart keyboard pan accounts for letterboxing, clamps and resets", () => {
  const stage = { width: 400, height: 800 };
  const frame = { ...stage, activeInput: { editable: true, rect: { x: 0.1, width: 0.6, y: 0.8, height: 0.05 } } };
  expect(keyboardShift(frame, stage, 420)).toBe(320);
  expect(keyboardShift(frame, stage, null)).toBe(0);
  expect(keyboardShift({ ...frame, activeInput: { editable: false } }, stage, 420)).toBe(0);
  expect(keyboardShift({ ...frame, width: 1600 }, stage, 420)).toBe(110);
  frame.activeInput.rect.y = 0.1;
  expect(keyboardShift(frame, stage, 420)).toBe(0);
  frame.activeInput.rect.y = 0.95;
  expect(keyboardShift(frame, stage, 420)).toBe(428);
});

test("Take Over picker, ephemeral reveal expiry, local fill, and keyboard accessory", () =>
  withPortal(async (win, root) => {
    win.happyDOM.setInnerWidth(390);
    const doc = win.document;
    const viewport = Object.assign(new win.EventTarget(), { height: 844, offsetTop: 0 });
    Object.defineProperty(win, "visualViewport", { value: viewport });
    const button = (label: string) => doc.querySelector(`button[aria-label="${label}"]`)!;
    const timers = new Map();
    const start = win.setTimeout.bind(win);
    const clear = win.clearTimeout.bind(win);
    win.setTimeout = (fn, ms, ...args) => {
      if (ms !== 15000) return start(fn, ms, ...args);
      const id = Symbol();
      timers.set(id, fn);
      return id;
    };
    win.clearTimeout = id => { if (!timers.delete(id)) clear(id); };
    const frame = {
      profileId: "work", mimeType: "image/jpeg", base64: "eA==", width: 390, height: 844,
      url: "https://accounts.google.com/signin", origin: "https://accounts.google.com",
      title: "Example", mode: "control", lockId: "active-lock", hasVaultEntry: false,
    };
    const accounts = [
      { id: "first", provider: "bitwarden", username: "user@example.org", hasTotp: false },
      { id: "second", provider: "1password", username: "second@example.org", hasTotp: true },
    ];
    const calls = [];
    const preview = "inline-private-preview";
    const adapter = { mode: "cloud", takeover: async (_, action, options) => {
      calls.push({ action, ...options });
      if (action === "list_vault_accounts") return { accounts };
      if (action === "reveal_vault_secret") {
        const key = await importJWK(options.publicKeyJwk, "RSA-OAEP-256");
        return { sealed: await new CompactEncrypt(new TextEncoder().encode(JSON.stringify({ password: preview })))
          .setProtectedHeader({ alg: "RSA-OAEP-256", enc: "A256GCM" }).encrypt(key) };
      }
      return { frame };
    } };
    await act(async () => root.render(h(Recovery, {
      studioOnly: true, initialMode: "control", focus: "work", clients: [], nodes: [], policies: [],
      profiles: [{ id: "work", name: "Work", nodeId: "one", healthStatus: "unknown" }], adapter, refresh() {},
    })));
    const click = async (label: string) => act(async () => button(label).click());
    await click("Open vaults");
    expect(doc.querySelector(".takeover-vault-sheet header strong")?.textContent).toBe("accounts.google.com");
    expect(doc.querySelectorAll(".takeover-vault-provider svg")).toHaveLength(2);
    expect(doc.querySelectorAll(".takeover-vault-row")).toHaveLength(2);
    expect(button("Fill 2FA code for user@example.org")).toBeNull();
    expect(calls.some(c => c.action === "autofill")).toBe(false);
    const show = async () => {
      await click("Show password for second@example.org");
      await act(async () => {
        for (let i = 0; i < 200 && !timers.size; i++) await Bun.sleep(10);
      });
      expect(doc.querySelector(".takeover-password-well code")?.textContent).toBe(preview);
    };
    await show();
    const key = calls.find(c => c.action === "reveal_vault_secret").publicKeyJwk;
    expect(key.d).toBeUndefined();
    expect(key.alg).toBe("RSA-OAEP-256");
    expect(timers.size).toBe(1);
    const oldNode = doc.querySelector("code");
    await act(async () => [...timers.values()][0]());
    expect(oldNode.textContent).toBe("");
    expect(doc.querySelector(".takeover-password-well")).toBeNull();
    await show();
    expect(calls.filter(c => c.action === "reveal_vault_secret").at(-1).publicKeyJwk.n).not.toBe(key.n);
    await click("Hide password for second@example.org");
    expect(doc.body.textContent).not.toContain(preview);
    await show();
    // Returning from the back-forward cache keeps control but must clear secrets.
    await act(async () => win.dispatchEvent(Object.assign(new win.Event("pagehide"), { persisted: true })));
    expect(calls.some(c => c.action === "stop")).toBe(false);
    expect(doc.body.textContent).not.toContain(preview);
    await show();
    await click("Close vaults");
    expect(timers.size).toBe(0);
    expect(doc.body.textContent).not.toContain(preview);
    await click("Open vaults");
    await click("Fill second@example.org");
    expect(calls.find(c => c.action === "autofill")).toMatchObject({ accountId: "second", fillMode: "login" });
    await click("Show keyboard");
    const bar = doc.querySelector(".takeover-accessory")!;
    expect(bar.textContent).toContain("Vaults");
    expect(bar.textContent).toContain("2");
    expect(button("Copy").textContent).toBe("");
    expect(button("Paste").textContent).toBe("");
    expect(button("Fill 2FA code").textContent).toBe("");
    expect(doc.querySelector(".is-keyboard-open")).toBeTruthy();
    await click("Fill 2FA code");
    expect(calls.filter(c => c.action === "autofill").at(-1)).toMatchObject({ accountId: "second", fillMode: "totp" });
    await click("Show keyboard");
    const done = doc.querySelector(".takeover-accessory-done")!;
    expect(done.textContent).toBe("Done");
    expect(done.querySelector("svg")).toBeNull();
    await act(async () => done.click());
    expect(doc.activeElement).not.toBe(doc.querySelector(".takeover-kbd-proxy"));
    expect(doc.querySelector(".takeover-accessory")).toBeNull();
    await click("Show keyboard");
    const stage = doc.querySelector(".takeover-canvas-stage")!;
    const overlay = doc.querySelector(".takeover-overlay")!;
    await act(async () => {
      viewport.height = 410;
      viewport.offsetTop = 29;
      viewport.dispatchEvent(new win.Event("resize"));
      viewport.dispatchEvent(new win.Event("scroll"));
    });
    expect(overlay.style.getPropertyValue("--takeover-top")).toBe("29px");
    expect(overlay.style.getPropertyValue("--takeover-vvh")).toBe("410px");
    await act(async () => {
      viewport.height = 844;
      viewport.offsetTop = 0;
      viewport.dispatchEvent(new win.Event("resize"));
    });
    expect(doc.querySelector(".takeover-accessory")).toBeNull();
    expect(doc.activeElement).not.toBe(stage.querySelector("input"));
    for (const call of calls.filter(c => ["autofill", "list_vault_accounts", "reveal_vault_secret"].includes(c.action))) {
      expect(call).toMatchObject({ lockId: "active-lock", sessionId: calls[0].sessionId, origin: frame.origin });
    }
    expect(JSON.stringify(calls)).not.toContain(preview);
  }));

test("Take Over Vault Sheet search header transforms, filters secrets, and exits cleanly", () =>
  withPortal(async (win, root) => {
    win.happyDOM.setInnerWidth(390);
    const doc = win.document;
    const button = (label: string) => doc.querySelector(`button[aria-label="${label}"]`)!;
    const frame = {
      profileId: "work", mimeType: "image/jpeg", base64: "eA==", width: 390, height: 844,
      url: "https://accounts.pixieset.com/login", origin: "https://accounts.pixieset.com",
      title: "Pixieset", mode: "control", lockId: "active-lock", hasVaultEntry: false,
    };
    const searchItems = [
      { id: "inf-api-key", provider: "infisical", username: null, label: "STRIPE_LIVE_SECRET_KEY", kind: "secret", scope: "search", hasTotp: false },
      { id: "bw-pix", provider: "bitwarden", username: "studio@example.com", label: "Pixieset", kind: "login", host: "pixieset.com", scope: "search", hasTotp: true },
    ];
    const calls: Array<Record<string, unknown>> = [];
    const adapter = {
      mode: "cloud",
      takeover: async (_p: string, action: string, options: Record<string, unknown>) => {
        calls.push({ action, ...options });
        if (action === "list_vault_accounts") {
          if (options.query !== undefined) {
            const q = String(options.query).toLowerCase();
            return { accounts: searchItems.filter(item => `${item.label} ${item.username ?? ""}`.toLowerCase().includes(q)) };
          }
          return { accounts: [] };
        }
        return { frame };
      },
    };
    await act(async () => root.render(h(Recovery, {
      studioOnly: true, initialMode: "control", focus: "work", clients: [], nodes: [], policies: [],
      profiles: [{ id: "work", name: "Work", nodeId: "one", healthStatus: "unknown" }], adapter, refresh() {},
    })));
    const click = async (label: string) => act(async () => button(label).click());
    await click("Open vaults");
    expect(doc.querySelector(".takeover-vault-sheet header strong")?.textContent).toBe("accounts.pixieset.com");
    await click("Search vaults");
    const searchInput = doc.querySelector<HTMLInputElement>(".takeover-vault-search-input")!;
    expect(searchInput).toBeTruthy();
    expect(doc.querySelector(".takeover-vault-sheet header strong")).toBeNull();
    await act(async () => { await Bun.sleep(20); });
    expect(doc.querySelectorAll(".takeover-vault-row")).toHaveLength(2);
    // Client-side fuzzy filtering over the fetched catalog handles typos with ZERO extra wire calls.
    const searchCallsBeforeTyping = calls.filter(c => c.action === "list_vault_accounts" && c.query !== undefined).length;
    expect(searchCallsBeforeTyping).toBe(1);
    const setVal = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setVal.call(searchInput, "strpie");
      searchInput.dispatchEvent(new win.Event("input", { bubbles: true }));
    });
    expect(doc.querySelectorAll(".takeover-vault-row")).toHaveLength(1);
    expect(calls.filter(c => c.action === "list_vault_accounts" && c.query !== undefined)).toHaveLength(1);
    await click("Fill STRIPE_LIVE_SECRET_KEY");
    expect(calls.find(c => c.action === "autofill")).toMatchObject({
      accountId: "inf-api-key",
      fillMode: "secret",
      scope: "search",
    });
    await click("Open vaults");
    await click("Search vaults");
    await click("Exit vault search");
    expect(doc.querySelector(".takeover-vault-search-input")).toBeNull();
    expect(doc.querySelector(".takeover-vault-sheet header strong")?.textContent).toBe("accounts.pixieset.com");
  }));

test("Control dock stays permanently visible for cross-origin iframes, barrier pill dismisses, and search retries after transient error", () =>
  withPortal(async (win, root) => {
    win.happyDOM.setInnerWidth(390);
    const doc = win.document;
    const btn = (label: string) => doc.querySelector(`button[aria-label="${label}"]`);
    let searchAttempts = 0;
    let currentFrame: Record<string, unknown> = {
      profileId: "work", mimeType: "image/jpeg", base64: "eA==", width: 390, height: 844,
      url: "https://dashboard.example.com/overview", origin: "https://dashboard.example.com",
      title: "Dashboard", mode: "control", lockId: "active-lock", hasVaultEntry: false,
      activeInput: { editable: false, hasSelection: false, hasLoginForm: false },
      barrier: {
        barrierKind: "passkey", title: "Passkey / WebAuthn prompt detected",
        message: "Verbose message", remoteCompletable: false, guidance: ["Try password"],
      },
    };
    const adapter = {
      mode: "cloud",
      takeover: async (_p: string, action: string, options: Record<string, unknown>) => {
        if (action === "list_vault_accounts" && options.query !== undefined) {
          searchAttempts += 1;
          if (searchAttempts === 1) throw new Error("transient network error");
          return { accounts: [{ id: "k1", provider: "infisical", username: null, label: "API_KEY", kind: "secret", scope: "search", hasTotp: false }] };
        }
        if (action === "list_vault_accounts") return { accounts: [] };
        return { frame: currentFrame };
      },
    };
    const render = () => act(async () => root.render(h(Recovery, {
      studioOnly: true, initialMode: "control", focus: "work", clients: [], nodes: [], policies: [],
      profiles: [{ id: "work", name: "Work", nodeId: "one", healthStatus: "unknown" }], adapter, refresh() {},
    })));
    await render();

    // Always-present bottom tray: Copy, Paste, Keyboard, and Vaults stay visible even when
    // activeInput.editable is false (cross-origin payment iframes cannot report inEditableField).
    expect(btn("Copy from remote browser")).toBeTruthy();
    expect(btn("Paste to remote browser")).toBeTruthy();
    expect(btn("Show keyboard")).toBeTruthy();
    expect(btn("Open vaults")).toBeTruthy();
    expect(btn("Direct touch mode")).toBeTruthy();

    // Barrier renders as a concise dismissible pill (no verbose paragraph) and dismisses cleanly.
    const pill = doc.querySelector(".takeover-barrier-pill")!;
    expect(pill).toBeTruthy();
    expect(pill.textContent).toContain("Passkey prompt");
    expect(pill.textContent).not.toContain("Verbose message");
    await act(async () => (pill.querySelector("button") as HTMLButtonElement).click());
    expect(doc.querySelector(".takeover-barrier-pill")).toBeNull();

    // Selecting text keeps the full tray visible.
    currentFrame = {
      ...currentFrame,
      activeInput: { editable: false, hasSelection: true, hasLoginForm: false },
    };
    await act(async () => (doc.querySelector(".takeover-canvas-stage") as HTMLElement).click());
    expect(btn("Copy from remote browser")).toBeTruthy();
    expect(btn("Paste to remote browser")).toBeTruthy();
    expect(btn("Open vaults")).toBeTruthy();

    // Focusing an editable input keeps all tray actions visible; transient search failure retries on re-open.
    currentFrame = {
      ...currentFrame,
      activeInput: { editable: true, inputType: "text", hasSelection: false, hasLoginForm: true },
    };
    await act(async () => (doc.querySelector(".takeover-canvas-stage") as HTMLElement).click());
    expect(btn("Copy from remote browser")).toBeTruthy();
    expect(btn("Paste to remote browser")).toBeTruthy();
    expect(btn("Show keyboard") ?? btn("Hide keyboard")).toBeTruthy();
    expect(btn("Open vaults")).toBeTruthy();

    await act(async () => (btn("Open vaults") as HTMLButtonElement).click());
    await act(async () => (btn("Search vaults") as HTMLButtonElement).click());
    await act(async () => { await Bun.sleep(20); });
    expect(searchAttempts).toBe(1);
    expect(doc.querySelector(".takeover-vault-sheet p")?.textContent).toContain("unavailable");
    await act(async () => (btn("Exit vault search") as HTMLButtonElement).click());
    await act(async () => (btn("Search vaults") as HTMLButtonElement).click());
    await act(async () => { await Bun.sleep(20); });
    expect(searchAttempts).toBe(2);
    expect(doc.querySelectorAll(".takeover-vault-row")).toHaveLength(1);
  }));

test("a roaming viewer resumes with a fresh ticket, preserves ownership and ignores old sockets", () =>
  withPortal(async (win, root) => {
    const actions: string[] = [];
    const tickets: string[] = [];
    let owner = "";
    let renewal;
    const sockets: Viewer[] = [];
    class Viewer {
      static OPEN = 1;
      readyState = 1;
      sent: string[] = [];
      constructor() { sockets.push(this); }
      send(raw: string) { this.sent.push(raw); }
      close() { this.readyState = 3; }
      onmessage?: (evt: { data: ArrayBuffer | string }) => void;
      onclose?: () => void;
    }
    const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
    const bitmap = Object.getOwnPropertyDescriptor(globalThis, "createImageBitmap");
    Object.defineProperty(globalThis, "createImageBitmap", { configurable: true, value: async () =>
      ({ width: 100, height: 80, close() {} }) });
    Object.assign(win.HTMLCanvasElement.prototype, { getContext: () => ({ drawImage() {} }) });
    Object.defineProperty(globalThis, "WebSocket", { value: Viewer, configurable: true });
    const frame = (socket: Viewer, origin: string) => socket.onmessage!({
      data: encodeTakeoverStreamPacket({
        type: "takeover_frame_push", profileId: "work", mode: "watch", origin, lockId: "lock", frameHash: "v1",
      }, new Uint8Array([1])).buffer,
    });
    const network = async (online: boolean) => act(async () => {
      Object.defineProperty(win.navigator, "onLine", { value: online, configurable: true });
      win.dispatchEvent(new win.Event(online ? "online" : "offline"));
    });
    try {
      await act(async () => root.render(h(Recovery, {
        studioOnly: true, initialMode: "watch", focus: "work", clients: [], nodes: [], policies: [],
        profiles: [{ id: "work", name: "Work", nodeId: "one", healthStatus: "unknown" }],
        adapter: { mode: "cloud", takeover: async (_, action, input) => {
          actions.push(action);
          if (action === "start") owner = input.sessionId;
          if (action === "frame") renewal = input;
          return { lockId: "lock", streamTicket: action, streamPath: "/stream", wsProbe: true,
            ...(action === "frame" ? { unchanged: true, frameHash: "v1" } : {}) };
        }, resolveTakeoverStreamUrl: (_, ticket) => {
          tickets.push(ticket);
          return "wss://example.com/stream";
        } },
        refresh() {},
      })));
      await act(async () => frame(sockets[0]!, "https://first.example"));
      await network(false);
      expect(sockets[0]!.readyState).toBe(3);
      expect(actions).toEqual(["start"]);
      await network(true);
      expect(renewal).toMatchObject({ renewStream: true, sessionId: owner, lockId: "lock", ifNoneMatch: "v1" });
      expect(tickets).toEqual(["start", "frame"]);
      await act(async () => {
        frame(sockets[1]!, "https://live.example");
        sockets[0]!.onclose!();
        frame(sockets[0]!, "https://old.example");
      });
      expect(win.document.querySelector(".takeover-pill-host")?.textContent).toBe("live.example");
      expect(sockets[1]!.sent).toEqual(['{"type":"ack"}']);
      await network(true);
      expect(sockets[1]!.sent.at(-1)).toBe("ping");
      await act(async () => sockets[1]!.onmessage!({ data: "pong" }));
      await Bun.sleep(550);
      expect(actions).toEqual(["start", "frame"]);
      expect(sockets[1]!.sent).toHaveLength(2);
    } finally {
      if (bitmap) Object.defineProperty(globalThis, "createImageBitmap", bitmap);
      else Reflect.deleteProperty(globalThis, "createImageBitmap");
      if (original) Object.defineProperty(globalThis, "WebSocket", original);
      else Reflect.deleteProperty(globalThis, "WebSocket");
    }
  }));

test("motion waits for mouse-down and a single ordered echo precedes handback", () =>
  withPortal(async () => {
    const { createViewerLink } = await import("../../portal/src/components/recovery/viewer-link");
    const sent: string[] = [];
    const ws = { readyState: 1, bufferedAmount: 0, send: (s: string) => sent.push(s === "ping" ? s : JSON.parse(s).event.type) };
    const link = createViewerLink(ws as never, { seq: 1, ticket: "t", path: "/", input: true, probe: true }, () => {});
    const queue = createSerialInputQueue(() => link.beforeCommand());
    let release!: () => void;
    const down = queue.enqueue(async () => new Promise<void>(done => { release = done; }));
    for (const x of [10, 20]) queue.enqueueMotion({ type: "move", x, y: 10, buttons: 1 },
      async event => link.sendMotion(event, "session", "lock"), () => true);
    const up = queue.enqueue(async () => sent.push("up"));
    await Bun.sleep(0);
    expect(sent).toEqual([]);
    release();
    await down;
    await Bun.sleep(0);
    expect(sent).toEqual(["move", "ping"]);
    link.pong();
    await up;
    expect(sent).toEqual(["move", "ping", "up"]);
    link.dispose();
  }));

test("viewer probes are bounded, shared, and disabled for legacy endpoints", () =>
  withPortal(async (win) => {
    const { createViewerLink } = await import("../../portal/src/components/recovery/viewer-link");
    const calls: string[] = [];
    const ws = { send: (s: string) => calls.push(s), readyState: 1, bufferedAmount: 0 };
    const ticket = { seq: 1, ticket: "t", path: "/", input: true, probe: false };
    const legacy = createViewerLink(ws as never, ticket, () => calls.push("dropped"));
    legacy.activity();
    legacy.probe();
    expect(calls).toEqual([]);
    legacy.dispose();

    const timers = new Map<number, () => void>();
    const originalSet = win.setTimeout;
    const originalClear = win.clearTimeout;
    let id = 0;
    try {
      Object.assign(win, {
        setTimeout(cb: () => void) { timers.set(++id, cb); return id; },
        clearTimeout(timer: number) { timers.delete(timer); },
      });
      const link = createViewerLink(ws as never, { ...ticket, probe: true }, () => {
        calls.push("dropped");
        link.dispose();
      });
      expect(timers.size).toBe(0);
      link.activity();
      link.received();
      expect(timers.size).toBe(0);
      const first = link.probe();
      expect(link.probe()).toBe(first);
      expect(calls).toEqual(["ping"]);
      timers.get(id)!();
      await first;
      expect(calls).toEqual(["ping", "dropped"]);
      expect(timers.size).toBe(0);
    } finally {
      win.setTimeout = originalSet;
      win.clearTimeout = originalClear;
    }
  }));
