import { expect, test } from "bun:test";
import { Window } from "happy-dom";
import { act, createElement as h } from "../../portal/node_modules/react";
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
        h(PageHeading, { title: "Workspace" }), h(WatchLive, { profile: { ...work } }))),
  ));
  const buttons = () => win.document.querySelectorAll("button.session-icon");
  await render();
  expect(Array.from(buttons(), b => b.title)).toEqual([
    "Watch Work live · Chrome on Mac", "Watch Work live · Chrome on Laptop",
    "Work · Take Over in progress · Chrome on Mac",
  ]);
  expect(buttons()[2]?.getAttribute("aria-disabled")).toBe("true");
  expect(buttons()[2]?.querySelector(".session-site")).toBeNull();
  await act(async () => buttons()[2]!.click());
  expect(win.document.querySelector(".toast-bar, [role=dialog]")).toBeNull();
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
  expect(win.document.querySelector(".session-site")).toBeNull();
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
  await waitForDom(() => Boolean(doc.querySelector("#vault-detail-bitwarden details")?.textContent?.includes("Unlock Bitwarden on a paired device")));
  expect(doc.querySelector("#vault-detail-bitwarden details")?.textContent).toContain("Unlock Bitwarden on a paired device");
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
