import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { BrowserContext, Page } from "playwright-core";
import { PlaywrightBrowserRuntime } from "../../../src/browser/runtime";
import { forceKillPid, removeTempDirWithRetry } from "../../helpers/test-cleanup";
import { ClientTabManager } from "../../../src/browser/tab-manager";
import { HansonError } from "../../../src/contracts";
import { PolicyEvaluator } from "../../../src/core/policy";
import { SqliteStateStore } from "../../../src/core/store";

const previousLoopback = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;

function startTestServer(): Promise<{ server: http.Server; origin: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><title>Tab ${req.url}</title></head><body><h1>${req.url}</h1></body></html>`);
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Failed to bind server"));
        return;
      }
      resolve({ server, origin: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe("Durable agent tab ownership across daemon restarts & chat-guided unowned tab cleanup", () => {
  let serverA: http.Server;
  let originA: string;
  let serverBlocked: http.Server;
  let originBlocked: string;

  beforeAll(async () => {
    process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = "1";
    const a = await startTestServer();
    serverA = a.server;
    originA = a.origin;
    const b = await startTestServer();
    serverBlocked = b.server;
    originBlocked = b.origin;
  });

  const trackedDirs = new Set<string>();
  const trackedPids = new Set<number>();

  afterAll(async () => {
    for (const pid of trackedPids) await forceKillPid(pid, 1_000);
    trackedPids.clear();
    for (const dir of trackedDirs) await removeTempDirWithRetry(dir);
    trackedDirs.clear();
    if (previousLoopback === undefined) delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
    else process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = previousLoopback;
    await new Promise<void>((resolve) => serverA.close(() => resolve()));
    await new Promise<void>((resolve) => serverBlocked.close(() => resolve()));
  });

  it(
    "re-adopts persisted agent tabs after an ungraceful daemon restart and supports chat-confirmed idle unowned tab cleanup",
    async () => {
      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-durable-tabs-"));
      trackedDirs.add(workDir);
      const homeDir = path.join(workDir, "home");
      fs.mkdirSync(homeDir, { recursive: true });
      const dbPath = path.join(homeDir, "state.db");
      const store1 = new SqliteStateStore(dbPath);
      const policy1 = new PolicyEvaluator(store1);
      const runtime1 = new PlaywrightBrowserRuntime({ homeDir, policy: policy1, store: store1, paceMinIntervalMs: 0 });
      let runtime2: PlaywrightBrowserRuntime | null = null;
      let store2: SqliteStateStore | null = null;
      let workPid: number | null = null;

      try {
        store1.createProfile({
          id: "work",
          name: "Work",
          userDataDir: path.join(homeDir, "profiles", "work"),
          stagingEnabled: true,
        });
        const { client: clientA } = store1.createClient("Agent A");
        const { client: clientB } = store1.createClient("Agent B");
        for (const cid of [clientA.id, clientB.id]) {
          store1.upsertPolicy({
            clientId: cid,
            profileId: "work",
            origin: originA,
            readAllowed: true,
            interactMode: "allow",
          });
        }
        // Explicitly deny originBlocked so we prove blocked origins are NEVER leaked in unownedTabs.
        const ctrlSnap = store1.controls.read();
        store1.controls.save(ctrlSnap.revision, {
          ...ctrlSnap.controls,
          sites: { ...ctrlSnap.controls.sites, [originBlocked]: { read: false } },
        });

        const launchedWork = await runtime1.launchProfile("work", { headless: true });
        workPid = launchedWork.pid;
        trackedPids.add(workPid);

        // Client A opens two agent tabs PLUS a popup BEFORE daemon restart — all persist to SQLite `agent_tabs`.
        const t1 = await runtime1.openTab(clientA.id, "work", `${originA}/one`);
        const t2 = await runtime1.openTab(clientA.id, "work", `${originA}/two`);
        const tabA1 = runtime1.getClientTabManager().requireOwnedTab("work", clientA.id, t2.tabId);
        const [preRestartPopup] = await Promise.all([
          tabA1.page.waitForEvent("popup"),
          tabA1.page.evaluate((url) => window.open(url, "_blank"), `${originA}/surviving-popup`),
        ]);
        await preRestartPopup.waitForLoadState("domcontentloaded").catch(() => {});
        await Bun.sleep(150);
        // 2 primary tabs + 1 persisted popup row!
        expect(store1.listAgentTabs({ profileId: "work", clientId: clientA.id }).length).toBe(3);

        // Simulate an operator / leftover unowned tab on allowed originA AND one on blocked originBlocked.
        const handle1 = (
          runtime1 as unknown as {
            launcher: {
              getAttachedHandle: (id: string) => {
                browser: { close: () => Promise<void> };
                context: { newPage: () => Promise<{ goto: (u: string) => Promise<void> }> };
              };
            };
          }
        ).launcher.getAttachedHandle("work");
        const unownedAllowedPage = await handle1.context.newPage();
        await unownedAllowedPage.goto(`${originA}/leftover`);
        const unownedBlockedPage = await handle1.context.newPage();
        await unownedBlockedPage.goto(`${originBlocked}/private`);

        // Simulate real daemon crash / disconnect: drop runtime1's CDP WebSocket AND close SQLite
        // while detached Chrome stays running with all open tabs AND Client A's popup intact!
        await handle1.browser.close();
        store1.close();

        // New daemon process starts and attaches to the still-running Chromium!
        store2 = new SqliteStateStore(dbPath);
        const policy2 = new PolicyEvaluator(store2);
        runtime2 = new PlaywrightBrowserRuntime({ homeDir, policy: policy2, store: store2, paceMinIntervalMs: 0 });

        // 1. Call sessionStatus() first (which attaches early), then concurrent listTabs() for A and B:
        // single-flight reconciliation MUST re-adopt A's tabs AND surviving popup before B can ever see them as unowned!
        await runtime2.sessionStatus(clientA.id, "work");
        const [listA, listB] = await Promise.all([
          runtime2.listTabs(clientA.id, "work"),
          runtime2.listTabs(clientB.id, "work"),
        ]);
        expect(listA.tabs.map((t) => t.tabId).sort()).toEqual([t1.tabId, t2.tabId].sort());
        expect(listA.tabs.find((t) => t.tabId === t2.tabId)?.active).toBe(true);
        // Unowned tab on allowed originA is surfaced; blocked originBlocked AND Client A's surviving popup are NEVER leaked!
        expect(listA.unownedTabs?.length).toBe(1);
        expect(listA.unownedTabs?.[0]?.origin).toBe(originA);
        expect(listA.unownedTabs?.[0]?.tabId.startsWith("unowned:")).toBe(true);

        // 2. Client B cannot see or close Client A's re-adopted tabs OR surviving popup!
        expect(listB.tabs).toEqual([]);
        expect(listB.unownedTabs?.length).toBe(1); // Only the truly unowned tab, NOT Client A's tabs or popup!
        await expect(runtime2.closeTab(clientB.id, "work", t1.tabId)).rejects.toMatchObject({
          code: "TAB_OWNERSHIP_VIOLATION",
        });

        // 2a. Restored popup is re-linked onto Client A's active tab interceptor so popup flows rediscover it!
        const restoredTabA = runtime2.getClientTabManager().getExistingTab("work", clientA.id);
        expect(restoredTabA?.interceptor.getAllowedPopups().length).toBe(1);

        // 2a-ii. Read-only client (write: false / interactMode: "deny") CANNOT list or close unowned operator tabs!
        const { client: readOnlyClient } = store2.createClient("Read-Only Agent");
        store2.upsertPolicy({
          clientId: readOnlyClient.id,
          profileId: "work",
          origin: originA,
          readAllowed: true,
          interactMode: "deny",
        });
        const listRO = await runtime2.listTabs(readOnlyClient.id, "work");
        expect(listRO.unownedTabs).toBeUndefined();
        const unownedIdForRO = listA.unownedTabs![0]!.tabId;
        await expect(
          runtime2.closeTab(readOnlyClient.id, "work", unownedIdForRO, { confirmUnowned: true }),
        ).rejects.toThrow(HansonError);

        // 2b. Headed idle-detection fail-closed check:
        // - Failed CDP attach returns true even when page.evaluate returns false.
        // - Runtime.evaluate returning exceptionDetails returns true (fails closed).
        // - Execution context cleared after attach invalidates isAttachedToPage().
        const privRt2 = runtime2 as unknown as {
          isUnownedPageHumanActive: (page: unknown, headless: boolean) => Promise<boolean>;
          unownedActivityTrackers: WeakMap<object, unknown>;
        };
        const brokenHeadedPage = {
          isClosed: () => false,
          context: () => ({ newCDPSession: async () => { throw new Error("cdp unavailable"); } }),
          evaluate: async () => false,
        };
        expect(await privRt2.isUnownedPageHumanActive(brokenHeadedPage, false)).toBe(true);

        const { TabHumanActivityTracker } = await import("../../../src/browser/human-activity");
        const excPage = {
          isClosed: () => false,
          once: () => {},
          context: () => ({
            newCDPSession: async () => ({
              on: () => {},
              detach: async () => {},
              send: async (method: string) => {
                if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "f1" } } };
                if (method === "Page.createIsolatedWorld") return { executionContextId: 42 };
                if (method === "Runtime.evaluate") return { exceptionDetails: { text: "CSP error" } };
                return {};
              },
            }),
          }),
          evaluate: async () => false,
        };
        const excTracker = new TabHumanActivityTracker();
        expect(await excTracker.attachToPage(excPage as unknown as Page)).toBe(false);
        expect(excTracker.isAttachedToPage(excPage as unknown as Page)).toBe(false);

        const clearedCallbacks: Array<() => void> = [];
        const clearablePage = {
          isClosed: () => false,
          once: () => {},
          context: () => ({
            newCDPSession: async () => ({
              on: (ev: string, cb: () => void) => {
                if (ev === "Runtime.executionContextsCleared") clearedCallbacks.push(cb);
              },
              detach: async () => {},
              send: async (method: string) => {
                if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "f1" } } };
                if (method === "Page.createIsolatedWorld") return { executionContextId: 77 };
                if (method === "Runtime.evaluate") return { result: { type: "undefined" } };
                return {};
              },
            }),
          }),
        };
        const clearableTracker = new TabHumanActivityTracker();
        expect(await clearableTracker.attachToPage(clearablePage as unknown as Page)).toBe(true);
        expect(clearableTracker.isAttachedToPage(clearablePage as unknown as Page)).toBe(true);
        expect(clearedCallbacks.length).toBe(1);
        clearedCallbacks[0]!();
        expect(clearableTracker.isAttachedToPage(clearablePage as unknown as Page)).toBe(false);

        // 2b-ii. Failed graceful closure in releaseProfile MUST preserve SQLite durable ownership for surviving pages!
        store2.upsertAgentTab({
          tabId: "surviving-close-fail",
          profileId: "work",
          clientId: clientA.id,
          targetId: "surviving-close-target",
          isActive: false,
        });
        const stubbornTab = {
          tabId: "surviving-close-fail",
          profileId: "work",
          clientId: clientA.id,
          page: { isClosed: () => false },
          interceptor: { closeAgentPages: async () => {}, detach: async () => {} },
        };
        const tabMgrInternals = runtime2.getClientTabManager() as unknown as {
          tabsById: Map<string, unknown>;
        };
        tabMgrInternals.tabsById.set("surviving-close-fail", stubbornTab);
        // Simulate releaseAll/releaseProfile on a separate temp profile? Test directly on a synthetic profile row:
        store2.createProfile({ id: "stubborn-p", name: "Stubborn", userDataDir: path.join(workDir, "stubborn-p") });
        store2.upsertAgentTab({
          tabId: "stubborn-tab-1",
          profileId: "stubborn-p",
          clientId: clientA.id,
          targetId: "stubborn-target-1",
          isActive: true,
        });
        tabMgrInternals.tabsById.delete("surviving-close-fail");
        store2.deleteAgentTab("surviving-close-fail");
        tabMgrInternals.tabsById.set("stubborn-tab-1", { ...stubbornTab, tabId: "stubborn-tab-1", profileId: "stubborn-p" });
        await runtime2.getClientTabManager().releaseProfile("stubborn-p");
        expect(store2.listAgentTabs({ profileId: "stubborn-p" }).map((r) => r.tabId)).toContain("stubborn-tab-1");
        store2.deleteAgentTab("stubborn-tab-1");

        // 2c. Re-adoption transient attach failure MUST NOT destroy the surviving tab or prune unmatched rows!
        const tabMgr2 = runtime2.getClientTabManager();
        store2.upsertAgentTab({
          tabId: "ghost-unmatched",
          profileId: "work",
          clientId: clientA.id,
          targetId: "nonexistent-target-id",
          isActive: false,
        });
        let survivingClosed = false;
        const survivingPage = {
          isClosed: () => survivingClosed,
          url: () => `${originA}/surviving`,
          on: () => {},
          once: () => {},
          close: async () => {
            survivingClosed = true;
          },
          context: () => ({
            newCDPSession: async () => ({
              send: async (method: string) => {
                if (method === "Target.getTargetInfo") {
                  return { targetInfo: { targetId: "surviving-target-1" } };
                }
                throw new Error("transient CDP Fetch.enable failure");
              },
              on: () => {},
              detach: async () => {},
            }),
          }),
        };
        store2.upsertAgentTab({
          tabId: "surviving-tab-1",
          profileId: "work",
          clientId: clientA.id,
          targetId: "surviving-target-1",
          isActive: false,
        });
        const fakeReconcileCtx = {
          pages: () => [survivingPage],
          route: async () => {},
          unroute: async () => {},
          on: () => {},
          off: () => {},
          newCDPSession: survivingPage.context().newCDPSession,
        };
        const failedRecon = await tabMgr2.reconcilePersistedTabs(
          "work",
          fakeReconcileCtx as unknown as BrowserContext,
          { headless: true },
        );
        expect(failedRecon.complete).toBe(false);
        expect(survivingClosed).toBe(false);
        // Unmatched persisted row was NOT deleted while reconciliation was incomplete!
        expect(store2.listAgentTabs({ profileId: "work" }).map((r) => r.tabId)).toContain("ghost-unmatched");
        expect(store2.listAgentTabs({ profileId: "work" }).map((r) => r.tabId)).toContain("surviving-tab-1");
        // Clean up synthetic test rows.
        store2.deleteAgentTab("ghost-unmatched");
        store2.deleteAgentTab("surviving-tab-1");

        // 2d. Injecting human activity on the target unowned tab's own tracker right before closure
        // MUST block closeTab("unowned:...") with HUMAN_ACTIVE!
        const unownedId = listA.unownedTabs![0]!.tabId;
        const attachedHandle = (
          runtime2 as unknown as {
            launcher: { getAttachedHandle: (id: string) => { context: BrowserContext } | undefined };
          }
        ).launcher.getAttachedHandle("work")!;
        const targetUnownedPage = attachedHandle.context
          .pages()
          .find((p) => !p.isClosed() && p.url().includes("/leftover"))!;
        expect(targetUnownedPage).toBeDefined();
        const activeTracker = new TabHumanActivityTracker({ idleDebounceMs: 10_000 });
        activeTracker.recordHumanSignal("input", targetUnownedPage);
        privRt2.unownedActivityTrackers.set(targetUnownedPage, activeTracker);
        await expect(
          runtime2.closeTab(clientA.id, "work", unownedId, { confirmUnowned: true }),
        ).rejects.toMatchObject({ code: "HUMAN_ACTIVE" });
        expect(targetUnownedPage.isClosed()).toBe(false);
        // Clear simulated human activity so normal closure test proceeds.
        privRt2.unownedActivityTrackers.delete(targetUnownedPage);

        // 3. Client A closes one of its re-adopted tabs seamlessly (and SQLite removes its persisted row).
        await runtime2.closeTab(clientA.id, "work", t1.tabId);
        expect(
          store2
            .listAgentTabs({ profileId: "work", clientId: clientA.id })
            .filter((r) => !r.tabId.startsWith("popup:"))
            .map((r) => r.tabId),
        ).toEqual([t2.tabId]);

        // 4. Closing an unowned tab WITHOUT confirmUnowned: true fails with UNOWNED_TAB_CONFIRMATION_REQUIRED.
        await expect(runtime2.closeTab(clientA.id, "work", unownedId)).rejects.toMatchObject({
          code: "VALIDATION_ERROR",
          details: { reasonCode: "UNOWNED_TAB_CONFIRMATION_REQUIRED" },
        });

        // 5. After user confirms in chat (confirmUnowned: true), agent closes the idle unowned tab cleanly!
        const closedUnowned = await runtime2.closeTab(clientA.id, "work", unownedId, { confirmUnowned: true });
        expect(closedUnowned).toMatchObject({ closed: true, unowned: true });
        const listAfter = await runtime2.listTabs(clientA.id, "work");
        expect(listAfter.unownedTabs).toBeUndefined();

        // 6. On a Protected profile, unowned tabs are NEVER listed or closeable!
        store2.updateProfile("work", { isProtected: true });
        const listProtected = await runtime2.listTabs(clientA.id, "work");
        expect(listProtected.unownedTabs).toBeUndefined();
        await expect(
          runtime2.closeTab(clientA.id, "work", "unowned:anything", { confirmUnowned: true }),
        ).rejects.toThrow(HansonError);
      } finally {
        if (runtime2) {
          await runtime2.stopProfileBrowser("work").catch(() => {});
          await runtime2.detachAll().catch(() => {});
        } else {
          await runtime1.stopProfileBrowser("work").catch(() => {});
        }
        if (workPid) {
          await forceKillPid(workPid, 1_000);
          trackedPids.delete(workPid);
        }
        store2?.close();
        await removeTempDirWithRetry(workDir);
        trackedDirs.delete(workDir);
      }
    },
    45_000,
  );

  it("does not leak page listeners across repeated failed re-adoptions (HH-60) and quarantines surviving revoked-client tabs (HH-63)", async () => {
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-hh60-hh63-"));
    trackedDirs.add(workDir);
    const store = new SqliteStateStore(path.join(workDir, "state.db"));
    const policy = new PolicyEvaluator(store);
    const tabMgr = new ClientTabManager(policy, undefined, store);
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: path.join(workDir, "profiles", "work") });
      const activeClient = store.createClient("Active Agent").client;
      const revokedClient = store.createClient("Revoked Agent").client;
      store.revokeClient(revokedClient.id);

      const listeners = new Map<string, Array<(...args: unknown[]) => void>>();
      let failAttach = true;
      let pageClosed = false;
      const makeMockPage = (targetId: string, url: string) => ({
        isClosed: () => pageClosed,
        url: () => url,
        mainFrame: () => ({}),
        addInitScript: async () => {},
        routeWebSocket: async () => {},
        evaluate: async () => undefined,
        on: (event: string, fn: (...args: unknown[]) => void) => {
          const arr = listeners.get(event) ?? [];
          arr.push(fn);
          listeners.set(event, arr);
        },
        once: (event: string, fn: (...args: unknown[]) => void) => {
          const arr = listeners.get(event) ?? [];
          arr.push(fn);
          listeners.set(event, arr);
        },
        off: (event: string, fn: (...args: unknown[]) => void) => {
          const arr = listeners.get(event) ?? [];
          listeners.set(event, arr.filter((cb) => cb !== fn));
        },
        close: async () => {
          pageClosed = true;
        },
        context: () => ({
          newCDPSession: async () => ({
            send: async (method: string) => {
              if (method === "Target.getTargetInfo") return { targetInfo: { targetId } };
              if (method === "Page.getFrameTree") return { frameTree: { frame: { id: "frame-1" } } };
              if (method === "Fetch.enable" && failAttach) {
                throw new Error("transient CDP attach failure");
              }
              return {};
            },
            on: () => {},
            detach: async () => {},
          }),
          browser: () => ({ isConnected: () => true }),
        }),
      });

      const activePage = makeMockPage("target-active", "https://example.com/active");
      const revokedPage = {
        isClosed: () => false,
        url: () => "https://example.com/revoked",
        mainFrame: () => ({}),
        on: () => {},
        once: () => {},
        off: () => {},
        close: async () => {},
        context: () => ({
          newCDPSession: async () => ({
            send: async (method: string) =>
              method === "Target.getTargetInfo" ? { targetInfo: { targetId: "target-revoked" } } : {},
            on: () => {},
            detach: async () => {},
          }),
          browser: () => ({ isConnected: () => true }),
        }),
      };

      store.upsertAgentTab({
        tabId: "tab-active",
        profileId: "work",
        clientId: activeClient.id,
        targetId: "target-active",
        isActive: true,
      });
      store.upsertAgentTab({
        tabId: "tab-revoked-live",
        profileId: "work",
        clientId: revokedClient.id,
        targetId: "target-revoked",
        isActive: false,
      });
      store.upsertAgentTab({
        tabId: "tab-revoked-gone",
        profileId: "work",
        clientId: revokedClient.id,
        targetId: "target-gone",
        isActive: false,
      });

      const fakeCtx = {
        pages: () => [activePage, revokedPage],
        route: async () => {},
        unroute: async () => {},
        on: () => {},
        off: () => {},
        newCDPSession: activePage.context().newCDPSession,
      } as unknown as BrowserContext;

      // Two consecutive failed attach attempts must NOT attach any telemetry/dialog listeners or close page.
      expect((await tabMgr.reconcilePersistedTabs("work", fakeCtx, { headless: true })).complete).toBe(false);
      expect((await tabMgr.reconcilePersistedTabs("work", fakeCtx, { headless: true })).complete).toBe(false);
      expect(pageClosed).toBe(false);
      expect(listeners.get("console")?.length ?? 0).toBe(0);
      expect(listeners.get("dialog")?.length ?? 0).toBe(0);

      // HH-63: Surviving revoked-client tab is quarantined (DB row retained, owner non-null, not accessible to revoked client).
      expect(tabMgr.isQuarantinedPage(revokedPage as unknown as Page)).toBe(true);
      expect(tabMgr.getPageOwner(revokedPage as unknown as Page)).toEqual({
        profileId: "work",
        clientId: revokedClient.id,
      });
      expect(store.listAgentTabs({ profileId: "work" }).map((r) => r.tabId)).toContain("tab-revoked-live");
      expect(tabMgr.getExistingTab("work", revokedClient.id)).toBeNull();

      // Succeed on 3rd attempt: strictly ONE listener per event!
      failAttach = false;
      const okRecon = await tabMgr.reconcilePersistedTabs("work", fakeCtx, { headless: true });
      expect(okRecon.complete).toBe(true);
      expect(listeners.get("console")?.length).toBe(1);
      expect(listeners.get("pageerror")?.length).toBe(1);
      expect(listeners.get("requestfailed")?.length).toBe(1);
      expect(listeners.get("dialog")?.length).toBe(1);

      // Gone revoked-client tab WAS deleted after complete reconciliation, while surviving one remained.
      const remainingIds = store.listAgentTabs({ profileId: "work" }).map((r) => r.tabId);
      expect(remainingIds).toContain("tab-revoked-live");
      expect(remainingIds).not.toContain("tab-revoked-gone");
    } finally {
      store.close();
      await removeTempDirWithRetry(workDir);
      trackedDirs.delete(workDir);
    }
  });
});
