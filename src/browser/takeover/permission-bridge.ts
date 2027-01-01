import type { BrowserContext, Page } from "playwright-core";
import { randomUUID } from "node:crypto";
import { applyBrowserPermission, type AllowedBrowserPermission } from "../browser-permissions";
import type { ActiveTakeoverSession, TakeoverRuntimeContext } from "./types";

type Decision = "allow_once" | "remember" | "deny";
type Request = { id: string; finish: (decision: Decision) => void };
const pending = new WeakMap<Page, Request>();
const installed = new WeakMap<Page, Promise<void>>();
const active = new WeakMap<Page, () => ActiveTakeoverSession | undefined>();
const remembered = new WeakMap<BrowserContext, Set<string>>();
const cleanup = new WeakMap<Page, () => void>();
const permissions = ["geolocation", "notifications", "audioCapture", "videoCapture"] as const;

export function resolvePermission(page: Page, id: string, decision: Decision) {
  const request = pending.get(page);
  if (request?.id !== id) return false;
  request.finish(decision);
  return true;
}

export function clearPermissionsForPage(page: Page) {
  pending.get(page)?.finish("deny");
  cleanup.get(page)?.();
  active.delete(page);
}

// Chrome UI isn't part of Page.startScreencast. Hold a request before it opens
// a bubble. The page can request a decision but cannot supply one.
function installPageBridge(key: string) {
  if (window !== window.top || !location.href.startsWith("https:")) return;
  const bridge = (window as unknown as Record<string, (name: string, release?: string) => Promise<string>>)[key]!;
  if (!bridge || Object.hasOwn(bridge, "installed")) return;
  Object.defineProperty(bridge, "installed", {value:true});
  const request = async (name: string) => {
    const descriptor = name === "audioCapture" ? "microphone" : name === "videoCapture" ? "camera" : name;
    const status = await navigator.permissions.query({name: descriptor as PermissionName}).catch(() => null);
    if (status?.state === "denied") return "deny";
    if (status?.state === "granted") return bridge("check").catch(() => "deny");
    return bridge(name).catch(() => "deny");
  };
  const done = (id: string) => { if (id && id !== "deny") void bridge("release",id).catch(() => {}); };
  if (window.Notification) {
    const native = Notification.requestPermission.bind(Notification);
    Notification.requestPermission = async callback => {
      const id = await request("notifications");
      try {
        if (id !== "deny") return await native(callback);
        callback?.("denied");
        return "denied";
      } finally { done(id); }
    };
  }
  const geo = navigator.geolocation;
  if (geo) {
    const native = geo.getCurrentPosition.bind(geo);
    geo.getCurrentPosition = (success, error, options) => {
      void request("geolocation").then(id => {
        if (id === "deny") {
          error?.({code: 1, message: "Permission denied", PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3});
          return;
        }
        native(p => { done(id); success(p); }, e => { done(id); error?.(e); }, options);
      });
    };
  }
  const media = navigator.mediaDevices;
  if (media?.getUserMedia) {
    const native = media.getUserMedia.bind(media);
    media.getUserMedia = async constraints => {
      const ids: string[] = [];
      try {
        for (const name of ["audio", "video"] as const) {
          if (!constraints?.[name]) continue;
          const id = await request(name + "Capture");
          if (id === "deny") throw new DOMException("Permission denied", "NotAllowedError");
          ids.push(id);
        }
        return await native(constraints);
      } finally { ids.forEach(done); }
    };
  }
}

function publish(session: ActiveTakeoverSession) {
  if (!session.latestFrame) return;
  const snap = session.latestFrame = {...session.latestFrame, permissionPrompt: session.permissionPrompt ?? null,
    frameRevision: ++session.frameRevision};
  for (const listener of session.listeners) {
    try { listener(snap); } catch { /* A disconnected viewer cannot block the operator. */ }
  }
}

export function attachPermissionBridge(ctx: TakeoverRuntimeContext, session: ActiveTakeoverSession) {
  const { page, profileId } = session;
  if (!ctx.permissionMode || !page.exposeBinding || session.mode !== "control") return;
  active.set(page, () => ctx.sessions.get(profileId) === session && session.page === page &&
    session.mode === "control" && !page.isClosed() ? session : undefined);
  if (installed.has(page)) return installed.get(page);
  const key = "__hhPermission" + randomUUID().replaceAll("-", "");
  const grants = new Map<string, () => void>();
  let generation = 0;
  const cancel = () => {
    generation++;
    pending.get(page)?.finish("deny");
    for (const revoke of grants.values()) revoke();
  };
  cleanup.set(page,cancel);
  page.on("framenavigated", frame => { if (frame === page.mainFrame()) cancel(); });
  page.once("close", cancel);
  const setup = (async () => {
    await page.exposeBinding(key, async ({frame}, name: AllowedBrowserPermission | "release" | "check", release?: string) => {
      if (frame !== page.mainFrame()) return "deny";
      if (name === "release") { grants.get(release ?? "")?.(); return ""; }
      const live = active.get(page)?.();
      if (!live) return "";

      const epoch = generation;
      const origin = new URL(page.url()).origin;
      const mode = () => ctx.permissionMode?.(page, profileId, origin) ?? "block";
      const decisionMode = mode();
      if (!origin.startsWith("https://") || decisionMode === "block") return "deny";
      if (name === "check") return "";
      if (!permissions.some(p => p === name) || pending.has(page) || grants.size >= 2) return "deny";
      const id = randomUUID();
      const context = page.context();
      const memories = remembered.get(context) ?? new Set<string>();
      remembered.set(context, memories);
      const scope = JSON.stringify([origin,name,profileId,decisionMode]);
      const decision = memories.has(scope) ? "allow_once" : await new Promise<Decision>(resolve => {
        const timer = setTimeout(() => finish("deny"), 60_000);
        function finish(value: Decision) {
          if (pending.get(page)?.id !== id) return;
          clearTimeout(timer);
          pending.delete(page);
          live!.permissionPrompt = null;
          publish(live!);
          resolve(value);
        }
        pending.set(page,{id,finish});
        live.permissionPrompt = {promptId:id,permission:name,origin,decisionMode};
        publish(live);
      });
      const current = () => epoch === generation && active.get(page)?.() === live && new URL(page.url()).origin === origin && mode() === decisionMode;
      if (decision === "deny" || !current()) return "deny";
      // Permission overrides belong to the browser context. Keep the revocation
      // channel alive even if the requesting target closes before its callback.
      const browser = context.browser();
      if (!browser) return "deny";
      const target = await context.newCDPSession(page);
      const { targetInfo } = await target.send("Target.getTargetInfo")
        .finally(() => target.detach().catch(() => {}));
      const cdp = await browser.newBrowserCDPSession();
      try {
        const apply = (setting: "prompt" | "granted") => applyBrowserPermission({
          send: (method, params) => cdp.send(method, {...params, browserContextId: targetInfo.browserContextId}),
        }, origin, name, setting);
        if (!current()) { await cdp.detach(); return "deny"; }
        await apply("granted");
        const timer = setTimeout(revoke, name === "audioCapture" ? 65_000 : 15_000);
        function revoke() {
          if (!grants.delete(id)) return;
          clearTimeout(timer);
          void apply("prompt").catch(() => {}).finally(() => cdp.detach().catch(() => {}));
        }
        grants.set(id,revoke);
        if (!current()) { revoke(); return "deny"; }
        if (decision === "remember" && memories.size < 128) memories.add(scope);
        return id;
      } catch { await cdp.detach().catch(() => {}); return "deny"; }
    });
    await page.addInitScript(installPageBridge,key);
    await page.evaluate(installPageBridge,key);
  })().catch(() => {});
  installed.set(page,setup);
  return setup;
}
