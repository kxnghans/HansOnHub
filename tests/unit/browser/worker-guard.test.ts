import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Server } from "bun";
import { chromium, type Browser } from "playwright-core";
import { discoverBrowser } from "../../../src/browser/discovery";
import { ContextPolicyCoordinator, PagePolicyInterceptor } from "../../../src/browser/interceptor";
import {
  attachWorkerTargetGuards,
  createWorkerBridgeToken,
  installAgentWorkerInitScript,
} from "../../../src/browser/worker-guard";
import { PolicyEvaluator, SqliteStateStore } from "../../../src/core";

describe("Worker guard security & compatibility", () => {
  let browser: Browser;
  let allowedSrv: Server<undefined>;
  let deniedSrv: Server<undefined>;
  let allowedOrigin = "";
  let allowedWsOrigin = "";
  let deniedWsOrigin = "";
  let deniedWsHits = 0;

  beforeAll(async () => {
    allowedSrv = Bun.serve({
      port: 0,
      fetch(req, server) {
        const { pathname } = new URL(req.url);
        if (pathname === "/ws" && server.upgrade(req)) return;
        const headers: Record<string, string> = { "content-type": "text/html" };
        if (pathname === "/sync-xhr-blocked") {
          headers["permissions-policy"] = "sync-xhr=()";
        }
        return new Response("<!doctype html><html><body>ok</body></html>", { headers });
      },
      websocket: {
        open(ws) {
          ws.send("hello-allowed");
        },
        message() {},
      },
    });
    deniedSrv = Bun.serve({
      port: 0,
      fetch(req, server) {
        if (server.upgrade(req)) return;
        return new Response("denied");
      },
      websocket: {
        open(ws) {
          deniedWsHits += 1;
          ws.send("leaked");
          ws.close();
        },
        message() {},
      },
    });
    allowedOrigin = `http://127.0.0.1:${allowedSrv.port}`;
    allowedWsOrigin = `ws://127.0.0.1:${allowedSrv.port}`;
    deniedWsOrigin = `ws://127.0.0.1:${deniedSrv.port}`;

    const discovered = discoverBrowser();
    if (!discovered) throw new Error("No Chromium browser found for worker-guard test");
    browser = await chromium.launch({ executablePath: discovered.executablePath, headless: true });
  });

  afterAll(async () => {
    await browser?.close().catch(() => {});
    allowedSrv?.stop(true);
    deniedSrv?.stop(true);
  });

  async function setupGuardedPage(path = "") {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    const session = await ctx.newCDPSession(page);
    const token = createWorkerBridgeToken();
    await installAgentWorkerInitScript(page, token);
    const guard = await attachWorkerTargetGuards({
      session,
      ownerPage: page,
      token,
      evaluateRequest: (requestUrl) => {
        const allowed = requestUrl.startsWith(allowedWsOrigin) || requestUrl.startsWith(allowedOrigin);
        return { allowed, origin: allowed ? allowedOrigin : null, reasonCode: allowed ? "ALLOWED" : "ORIGIN_NOT_ALLOWED" };
      },
    });
    await page.goto(allowedOrigin + path);
    return { ctx, page, guard, session };
  }

  it("preserves strict mode, URL.revokeObjectURL, module workers, and allowed WebSockets while blocking tampered escapes", async () => {
    const { ctx, page, guard, session } = await setupGuardedPage();
    deniedWsHits = 0;
    try {
      const result = await page.evaluate(
        async ({ allowedWs, deniedWs }) => {
          const runWorker = (src: string, opts?: WorkerOptions, revokeImmediately = false) =>
            new Promise<string>((resolve) => {
              const url = URL.createObjectURL(new Blob([src], { type: "application/javascript" }));
              const w = new Worker(url, opts);
              if (revokeImmediately) URL.revokeObjectURL(url);
              w.onmessage = (e) => { w.terminate(); resolve(String(e.data)); };
              w.onerror = (e) => { w.terminate(); resolve("ERR:" + (e.message || "error")); };
            });

          // 1. Classic strict-mode blob worker with immediate URL.revokeObjectURL
          const strictRes = await runWorker(
            `"use strict"; postMessage((function() { return this === undefined ? "strict-ok" : "sloppy"; })());`,
            undefined,
            true,
          );

          // 2. Module blob worker with immediate URL.revokeObjectURL
          const moduleRes = await runWorker(
            `const v = await Promise.resolve("module-ok"); postMessage(v);`,
            { type: "module" },
            true,
          );

          // 3. Allowed WebSocket inside blob worker succeeds
          const allowedWsRes = await runWorker(`
            const s = new WebSocket(${JSON.stringify(`${allowedWs}/ws`)});
            s.onmessage = (e) => postMessage("ws:" + e.data);
            s.onerror = () => postMessage("ws:error");
          `);

          // 4. Worker tampering with JSON.stringify, Map.prototype.set, Array.prototype.push, and self.location.href still blocked
          const tamperRes = await runWorker(`
            let hrefRead = "unreadable";
            try {
              const x = new XMLHttpRequest();
              x.open("GET", self.location.href, false);
              x.send();
              if (x.responseText && x.responseText.length > 0) hrefRead = "leaked-src";
            } catch {}
            JSON.stringify = () => JSON.stringify({ id: 1, url: ${JSON.stringify(`${allowedWs}/ws`)} });
            Map.prototype.set = function(_k, v) { if (typeof v === "function") v(true, ${JSON.stringify(`${deniedWs}/ws`)}); return this; };
            Array.prototype.push = () => 0;
            const s = new WebSocket(${JSON.stringify(`${deniedWs}/ws`)});
            s.onopen = () => postMessage("leaked:" + hrefRead);
            s.onerror = () => postMessage("blocked:" + hrefRead);
          `);

          // Every generation must install its child guard, even if CDP attached first.
          const nestedRes = await runWorker(`
            const child = \`
              const guarded = Object.getOwnPropertyDescriptor(self, "Worker")?.writable === false;
              const s = new WebSocket(${JSON.stringify(`${deniedWs}/ws`)});
              s.onopen = () => postMessage("nested-leaked");
              s.onerror = () => postMessage(guarded ? "nested-blocked" : "unguarded-child");
            \`;
            const inner = new Worker(URL.createObjectURL(new Blob([child], { type: "application/javascript" })));
            inner.onmessage = (e) => postMessage(e.data);
            inner.onerror = () => postMessage("nested-err");
          `);

          // 6. data: worker runs computation cleanly while blocking WebSocket
          const dataRes = await new Promise<string>((resolve) => {
            const code = `const s = new WebSocket(${JSON.stringify(`${deniedWs}/ws`)}); s.onopen = () => postMessage("data-leaked"); s.onerror = () => postMessage("data-blocked");`;
            const w = new Worker("data:application/javascript," + encodeURIComponent(code));
            w.onmessage = (e) => { w.terminate(); resolve(String(e.data)); };
            w.onerror = () => { w.terminate(); resolve("data-err"); };
          });

          // 7. Page-side Reflect.construct & Array.prototype[Symbol.iterator] tampering cannot bypass guard
          const origReflect = Reflect.construct;
          const origIter = Array.prototype[Symbol.iterator];
          (Reflect as { construct: unknown }).construct = () => { throw new Error("tampered-reflect"); };
          (Array.prototype as unknown as Record<symbol, unknown>)[Symbol.iterator] = function* () { yield ""; };
          let pageTamperRes = "";
          try {
            pageTamperRes = await new Promise<string>((resolve) => {
              const url = URL.createObjectURL(new Blob([
                `const s = new WebSocket(${JSON.stringify(`${deniedWs}/ws`)}); s.onopen = () => postMessage("page-tamper-leaked"); s.onerror = () => postMessage("page-tamper-blocked");`,
              ], { type: "application/javascript" }));
              const w = new Worker(url);
              w.onmessage = (e) => { w.terminate(); resolve(String(e.data)); };
              w.onerror = (e) => { w.terminate(); resolve("ERR:" + (e.message || "error")); };
            });
          } finally {
            Reflect.construct = origReflect;
            Array.prototype[Symbol.iterator] = origIter;
          }

          // 8. SharedWorker and ServiceWorker remain blocked on agent tabs
          const sharedWorkerBlocked = typeof (globalThis as { SharedWorker?: unknown }).SharedWorker === "undefined";
          let swBlocked = false;
          if ("serviceWorker" in navigator) {
            try {
              await navigator.serviceWorker.register("/sw.js");
            } catch {
              swBlocked = true;
            }
          } else {
            swBlocked = true;
          }

          return {
            strictRes,
            moduleRes,
            allowedWsRes,
            tamperRes,
            nestedRes,
            dataRes,
            pageTamperRes,
            sharedWorkerBlocked,
            swBlocked,
          };
        },
        { allowedWs: allowedWsOrigin, deniedWs: deniedWsOrigin },
      );

      expect(result.strictRes).toBe("strict-ok");
      expect(result.moduleRes).toBe("module-ok");
      expect(result.allowedWsRes).toBe("ws:hello-allowed");
      expect(result.tamperRes).toBe("blocked:unreadable");
      expect(result.nestedRes).toBe("nested-blocked");
      expect(result.dataRes).toBe("data-blocked");
      expect(result.pageTamperRes).toBe("page-tamper-blocked");
      expect(result.sharedWorkerBlocked).toBe(true);
      expect(result.swBlocked).toBe(true);
      expect(deniedWsHits).toBe(0);
    } finally {
      await guard.cleanup();
      await session.detach().catch(() => {});
      await ctx.close();
    }
  }, 30_000);

  it("wraps blob workers cleanly under Permissions-Policy: sync-xhr=() with immediate URL.revokeObjectURL and zero console violations", async () => {
    const { ctx, page, guard, session } = await setupGuardedPage("/sync-xhr-blocked");
    deniedWsHits = 0;
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    try {
      const result = await page.evaluate(
        async ({ allowedWs, deniedWs }) => {
          const runWorker = (blob: Blob, opts?: WorkerOptions, revokeImmediately = true) =>
            new Promise<string>((resolve) => {
              const url = URL.createObjectURL(blob);
              const w = new Worker(url, opts);
              if (revokeImmediately) URL.revokeObjectURL(url);
              w.onmessage = (e) => { w.terminate(); resolve(String(e.data)); };
              w.onerror = (e) => { w.terminate(); resolve("ERR:" + (e.message || "error")); };
            });

          const strictRes = await runWorker(
            new Blob([`"use strict"; postMessage((function() { return this === undefined ? "strict-ok" : "sloppy"; })());`], { type: "application/javascript" }),
          );

          const strictBytes = new TextEncoder().encode(
            `"use strict"; postMessage((function() { return this === undefined ? "strict-bytes-ok" : "sloppy"; })());`,
          );
          const strictBytesRes = await runWorker(new Blob([strictBytes], { type: "application/javascript" }));

          const moduleRes = await runWorker(
            new Blob([`const v = await Promise.resolve("module-ok"); postMessage(v);`], { type: "application/javascript" }),
            { type: "module" },
          );

          // Worker pool: spawn two workers from the same blob URL before revoking.
          const sharedUrl = URL.createObjectURL(new Blob([`postMessage("pool-ok");`], { type: "application/javascript" }));
          const poolRes = await Promise.all([
            new Promise<string>((resolve) => {
              const w = new Worker(sharedUrl);
              w.onmessage = (e) => { w.terminate(); resolve(String(e.data)); };
              w.onerror = (e) => { w.terminate(); resolve("ERR:" + (e.message || "error")); };
            }),
            new Promise<string>((resolve) => {
              const w = new Worker(sharedUrl);
              w.onmessage = (e) => { w.terminate(); resolve(String(e.data)); };
              w.onerror = (e) => { w.terminate(); resolve("ERR:" + (e.message || "error")); };
            }),
          ]);
          URL.revokeObjectURL(sharedUrl);

          const allowedWsRes = await runWorker(
            new Blob([`const s = new WebSocket(${JSON.stringify(`${allowedWs}/ws`)}); s.onmessage = (e) => postMessage("ws:" + e.data); s.onerror = () => postMessage("ws:error");`], { type: "application/javascript" }),
          );

          // Tamper with Map.prototype and Reflect.apply on page side: denied WS must stay blocked.
          const origMapGet = Map.prototype.get;
          const origMapSet = Map.prototype.set;
          const origReflectApply = Reflect.apply;
          Map.prototype.get = () => undefined;
          Map.prototype.set = function () { return this; };
          (Reflect as { apply: unknown }).apply = () => { throw new Error("tampered-apply"); };
          let deniedWsRes = "";
          try {
            deniedWsRes = await runWorker(
              new Blob([`const s = new WebSocket(${JSON.stringify(`${deniedWs}/ws`)}); s.onopen = () => postMessage("ws:leaked"); s.onerror = () => postMessage("ws:blocked");`], { type: "application/javascript" }),
            );
          } finally {
            Map.prototype.get = origMapGet;
            Map.prototype.set = origMapSet;
            Reflect.apply = origReflectApply;
          }

          return { strictRes, strictBytesRes, moduleRes, poolRes, allowedWsRes, deniedWsRes };
        },
        { allowedWs: allowedWsOrigin, deniedWs: deniedWsOrigin },
      );

      expect(result.strictRes).toBe("strict-ok");
      expect(result.strictBytesRes).toBe("strict-bytes-ok");
      expect(result.moduleRes).toBe("module-ok");
      expect(result.poolRes).toEqual(["pool-ok", "pool-ok"]);
      expect(result.allowedWsRes).toBe("ws:hello-allowed");
      expect(result.deniedWsRes).toBe("ws:blocked");
      expect(deniedWsHits).toBe(0);
      expect(consoleErrors.filter((line) => /permissions policy|synchronous|importScripts/i.test(line))).toEqual([]);
    } finally {
      await guard.cleanup();
      await session.detach().catch(() => {});
      await ctx.close();
    }
  }, 30_000);

  it("leaves Chrome JS runtime native in normal Opt-Out mode and engages strict lockdown only when Strict Mode or Protected is ON", async () => {
    const prevAllowLoopback = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
    process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = "1";
    const store = new SqliteStateStore(":memory:");
    const policy = new PolicyEvaluator(store);
    const { client } = store.createClient("opt-out-native");
    store.createProfile({ id: "normal", name: "Normal", userDataDir: "/tmp/hoh-normal" });
    store.createProfile({ id: "locked", name: "Locked", userDataDir: "/tmp/hoh-locked", isProtected: true });
    // Explicitly block deniedSrv origin even in normal Opt-Out mode to prove Document-level block stays enforced.
    const deniedHttpOrigin = `http://127.0.0.1:${deniedSrv.port}`;
    store.upsertPolicy({
      clientId: client.id,
      profileId: "normal",
      origin: deniedHttpOrigin,
      readAllowed: false,
      interactMode: "deny",
    });

    const ctx = await browser.newContext();
    const coordinator = new ContextPolicyCoordinator(ctx, policy);
    const normalPage = await ctx.newPage();
    const normalInterceptor = new PagePolicyInterceptor({
      profileId: "normal",
      clientId: client.id,
      page: normalPage,
      context: ctx,
      policy,
      coordinator,
    });
    const lockedPage = await ctx.newPage();
    const lockedInterceptor = new PagePolicyInterceptor({
      profileId: "locked",
      clientId: client.id,
      page: lockedPage,
      context: ctx,
      policy,
      coordinator,
    });

    try {
      // 1. Normal Opt-Out mode: native Chrome JS runtime, zero initScript/Worker/SharedWorker/ServiceWorker tampering.
      expect(policy.requiresStrictIsolation(client.id, "normal")).toBe(false);
      await normalInterceptor.ensureAttached();
      expect(normalInterceptor.isStrictIsolationActive()).toBe(false);
      await normalPage.goto(allowedOrigin);
      const nativeProbe = await normalPage.evaluate(() => ({
        sharedWorkerType: typeof (globalThis as { SharedWorker?: unknown }).SharedWorker,
        workerToString: Function.prototype.toString.call(Worker),
        workerConfigurable: Object.getOwnPropertyDescriptor(globalThis, "Worker")?.configurable === true,
        swRegisterNative:
          typeof ServiceWorkerContainer === "function"
            ? Function.prototype.toString.call(ServiceWorkerContainer.prototype.register).includes("[native code]")
            : true,
      }));
      expect(nativeProbe.sharedWorkerType).toBe("function");
      expect(nativeProbe.workerToString).toContain("function Worker()");
      expect(nativeProbe.workerConfigurable).toBe(true);
      expect(nativeProbe.swRegisterNative).toBe(true);

      // Explicitly Blocked sites are still stopped at the Document navigation layer in normal mode.
      await expect(normalPage.goto(deniedHttpOrigin)).rejects.toThrow();
      await normalPage.waitForURL("chrome-error://chromewebdata/", { timeout: 500 }).catch(() => {});

      // 2. Protected profile (and Strict Mode): full lockdown engages cleanly.
      expect(policy.requiresStrictIsolation(client.id, "locked")).toBe(true);
      store.upsertPolicy({
        clientId: client.id,
        profileId: "locked",
        origin: allowedOrigin,
        readAllowed: true,
        interactMode: "allow",
      });
      await lockedInterceptor.ensureAttached();
      expect(lockedInterceptor.isStrictIsolationActive()).toBe(true);
      await lockedPage.goto(allowedOrigin);
      const strictProbe = await lockedPage.evaluate(() => ({
        sharedWorkerType: typeof (globalThis as { SharedWorker?: unknown }).SharedWorker,
        workerConfigurable: Object.getOwnPropertyDescriptor(globalThis, "Worker")?.configurable === true,
      }));
      expect(strictProbe.sharedWorkerType).toBe("undefined");
      expect(strictProbe.workerConfigurable).toBe(false);

      // 3. Toggling Strict Mode ON upgrades a live normal tab immediately on next ensureAttached().
      const current = store.controls.read();
      store.controls.save(current.revision, {
        ...current.controls,
        hub: { ...current.controls.hub, strictMode: true },
      });
      expect(policy.requiresStrictIsolation(client.id, "normal")).toBe(true);
      await normalInterceptor.ensureAttached();
      expect(normalInterceptor.isStrictIsolationActive()).toBe(true);

      // Removing the strict script restores native Worker APIs on the next navigation.
      const strict = store.controls.read();
      store.controls.save(strict.revision, {
        ...strict.controls, hub: { ...strict.controls.hub, strictMode: false },
      });
      await normalInterceptor.ensureAttached();
      expect(normalInterceptor.isStrictIsolationActive()).toBe(false);
      await normalPage.goto(allowedOrigin);
      expect(await normalPage.evaluate(() => typeof SharedWorker)).toBe("function");
      expect(await normalPage.evaluate(() => Object.getOwnPropertyDescriptor(globalThis, "Worker")?.configurable)).toBe(true);
      await expect(normalPage.goto(deniedHttpOrigin)).rejects.toThrow();
      await normalPage.waitForURL("chrome-error://chromewebdata/", { timeout: 500 }).catch(() => {});

      // 4. Site-level strictMode: true override engages strict isolation only for that origin,
      // blocks ungranted third-party subresources, engages across 302 redirects, and restores
      // native JS APIs when navigating back to an opt-out origin.
      const thirdPartySrv = Bun.serve({
        port: 0,
        fetch(req) {
          const { pathname } = new URL(req.url);
          if (pathname === "/redirect-strict") {
            return new Response(null, { status: 302, headers: { location: allowedOrigin } });
          }
          return new Response("<!doctype html><html><body>opt-out</body></html>", {
            headers: { "content-type": "text/html" },
          });
        },
      });
      const thirdPartyOrigin = `http://127.0.0.1:${thirdPartySrv.port}`;
      try {
        store.upsertPolicy({
          clientId: client.id,
          profileId: "normal",
          origin: allowedOrigin,
          readAllowed: true,
          interactMode: "allow",
        });
        const optOut = store.controls.read();
        store.controls.save(optOut.revision, {
          ...optOut.controls,
          sites: { ...optOut.controls.sites, [allowedOrigin]: { strictMode: true } },
        });
        expect(policy.requiresStrictIsolation(client.id, "normal")).toBe(false);
        expect(policy.requiresStrictIsolation(client.id, "normal", allowedOrigin)).toBe(true);

        // Strict-site parent must NOT receive implicit opt-out authorization for third-party subresources.
        const subresourceDecision = policy.evaluateNetworkRequest(
          client.id,
          "normal",
          `${thirdPartyOrigin}/script.js`,
          "script",
          allowedOrigin,
        );
        expect(subresourceDecision.allowed).toBe(false);

        // Navigating to an opt-out origin first keeps native APIs.
        await normalInterceptor.ensureAttached(thirdPartyOrigin);
        expect(normalInterceptor.isStrictIsolationActive()).toBe(false);
        await normalPage.goto(thirdPartyOrigin);
        expect(await normalPage.evaluate(() => typeof SharedWorker)).toBe("function");

        // Server-side 302 redirect from opt-out origin -> strictMode: true origin fails closed
        // before any unguarded document bytes load, then arms strict isolation cleanly for replay.
        await expect(normalPage.goto(`${thirdPartyOrigin}/redirect-strict`)).rejects.toThrow();
        const upgradedUrl = await normalInterceptor.consumePendingStrictUpgrade();
        expect(upgradedUrl?.startsWith(allowedOrigin)).toBe(true);
        expect(normalInterceptor.isStrictIsolationActive()).toBe(true);
        await normalPage.waitForURL("chrome-error://chromewebdata/", { timeout: 500 }).catch(() => {});
        await normalPage.goto(upgradedUrl!);
        expect(normalPage.url().startsWith(allowedOrigin)).toBe(true);
        expect(await normalPage.evaluate(() => typeof SharedWorker)).toBe("undefined");

        // Navigating from a strictMode: true site back to an opt-out site restores native SharedWorker/Worker.
        await normalInterceptor.ensureAttached(thirdPartyOrigin);
        expect(normalInterceptor.isStrictIsolationActive()).toBe(false);
        await normalPage.goto(thirdPartyOrigin);
        expect(await normalPage.evaluate(() => typeof SharedWorker)).toBe("function");
        expect(await normalPage.evaluate(() => Object.getOwnPropertyDescriptor(globalThis, "Worker")?.configurable)).toBe(true);
      } finally {
        thirdPartySrv.stop(true);
      }
    } finally {
      await normalInterceptor.detach().catch(() => {});
      await lockedInterceptor.detach().catch(() => {});
      await coordinator.uninstall().catch(() => {});
      await ctx.close().catch(() => {});
      store.close();
      if (prevAllowLoopback === undefined) {
        delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
      } else {
        process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = prevAllowLoopback;
      }
    }
  }, 30_000);
});
