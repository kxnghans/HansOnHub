import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Server } from "bun";
import { chromium, type Browser } from "playwright-core";
import { discoverBrowser } from "../../../src/browser/discovery";
import {
  attachWorkerTargetGuards,
  createWorkerBridgeToken,
  installAgentWorkerInitScript,
} from "../../../src/browser/worker-guard";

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
        return new Response("<!doctype html><html><body>ok</body></html>", {
          headers: { "content-type": "text/html" },
        });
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

  async function setupGuardedPage() {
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
    await page.goto(allowedOrigin);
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

          // 5. Nested blob worker WebSocket to denied origin is blocked
          const nestedRes = await runWorker(`
            const innerUrl = URL.createObjectURL(new Blob([
              'const s = new WebSocket(${JSON.stringify(`${deniedWs}/ws`)}); s.onopen = () => postMessage("nested-leaked"); s.onerror = () => postMessage("nested-blocked");'
            ], { type: "application/javascript" }));
            const inner = new Worker(innerUrl);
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
});
