import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { derivePortalNotifications } from "../../../portal/src/utils/notifications";
import type { PortalLiveChallenge } from "../../../portal/src/types";
import { parseTakeoverFocus } from "../../../portal/src/utils/takeover-target";
import { discoverBrowser } from "../../../src/browser/discovery";
import { getPageTargetId } from "../../../src/browser/launcher";
import { PlaywrightBrowserRuntime } from "../../../src/browser/runtime";
import type { ClientTabManager } from "../../../src/browser/tab-manager";
import { TakeoverTargets } from "../../../src/browser/takeover-targets";
import { PolicyEvaluator, SqliteStateStore } from "../../../src/core";

test("Portal parses an exact handset handoff without downgrading malformed links", () => {
  const id = crypto.randomUUID();
  expect(parseTakeoverFocus(`takeover:${JSON.stringify(["device-a", "work", id])}`))
    .toEqual({ nodeId: "device-a", profileId: "work", handoffId: id });
  expect(parseTakeoverFocus("takeover:work")).toEqual({ profileId: "work" });
  expect(parseTakeoverFocus("takeover:mac-studio::default"))
    .toEqual({ nodeId: "mac-studio", profileId: "default" });
  expect(parseTakeoverFocus("takeover:::default")).toBeNull();
  expect(parseTakeoverFocus("takeover:mac-studio::")).toBeNull();
  expect(parseTakeoverFocus("takeover:a::b::c")).toBeNull();
  expect(parseTakeoverFocus("takeover:")).toBeNull();
  expect(parseTakeoverFocus('takeover:["device-a","work","invalid"]')).toBeNull();
  expect(parseTakeoverFocus("takeover:[oops")).toBeNull();
});

test("takeover target IDs expire and the registry remains bounded", () => {
  const registry = new TakeoverTargets<number>();
  const first = registry.remember(1, 0);
  expect(registry.get(first, 1)).toBe(1);
  for (let i = 0; i < 64; i++) registry.remember(i, i + 1);
  expect(registry.get(first, 64)).toBeUndefined();
  const latest = registry.remember(99, 100);
  expect(registry.get(latest, 599_999)).toBe(99);
  expect(registry.get(latest, 600_100)).toBeUndefined();
});

test("exact auth handoff streams the observed owned tab without navigation or closure and rejects stale/revoked targets", async () => {
  const browser = await chromium.launch({ executablePath: discoverBrowser()?.executablePath });
  const store = new SqliteStateStore(":memory:");
  const homeDir = mkdtempSync(path.join(tmpdir(), "hanson-exact-takeover-"));
  const runtime = new PlaywrightBrowserRuntime({ store, homeDir, policy: new PolicyEvaluator(store) });
  try {
    const { client } = store.createClient("fixture");
    store.createProfile({ id: "work", name: "Work", userDataDir: homeDir });
    store.createProfile({ id: "other", name: "Other", userDataDir: path.join(homeDir, "other") });
    const context = await browser.newContext();
    const origin = "https://login.example.test";
    const login = origin + "/login?nonce=one-use";
    let authRequests = 0;
    await context.route("**/*", (route) => {
      if (route.request().url() === login) authRequests += 1;
      return route.fulfill({ contentType: "text/html", body: '<form><label>Password<input type="password"></label><button>Sign in</button></form>' });
    });
    const runtimeInternals = runtime as unknown as { launcher: unknown; tabs: ClientTabManager };
    runtimeInternals.launcher = {
      attachProfile: async () => ({ headless: false }),
      getAttachedHandle: () => ({ context, state: { headless: false } }),
      getProfileRuntimeStatus: async () => ({ running: true, attached: true, runtime: { headless: false } }),
      detachAll: async () => {},
    };
    const unrelated = await context.newPage();
    await unrelated.goto(origin);
    const tab = await runtimeInternals.tabs.getOrCreateTab("work", client.id, context);
    await tab.page.route("**/*", (route) => {
      if (route.request().url() === login) authRequests += 1;
      return route.fulfill({ contentType: "text/html", body: '<form><label>Password<input type="password"></label><button>Sign in</button></form>' });
    });
    const result = await runtime.navigate(client.id, "work", login);
    expect(result.authStatus).toBe("needs_reauth");
    expect(result.takeoverHandoffId).toBeTruthy();
    const read = await runtime.readPage(client.id, "work", { includeSnapshot: false });
    expect(read.authStatus).toBe("needs_reauth");
    expect(read.takeoverHandoffId).toBe(result.takeoverHandoffId);
    const handoffId = read.takeoverHandoffId!;
    expect(handoffId).toBeTruthy();
    // Feed the real runtime record through the same device binding and count used by the Portal.
    const notifications = (nodeId = "mac", isProtected = false) => derivePortalNotifications({
      approvals: [], proposals: [], settingProposals: [],
      profiles: [{ id: "work", name: "Work", nodeId, healthStatus: "unknown", isProtected }],
      challenges: runtime.listAuthChallenges().map(entry => ({ ...entry, nodeId: "mac" }) as PortalLiveChallenge),
    });
    expect(runtime.getWatchStatus("work")).toEqual({ host: "login.example.test", headless: false, tabCount: 2 });
    const pending = notifications();
    expect(pending.actionableIds).toEqual(["challenge:" + handoffId]);
    expect(pending.challenges[0]).toMatchObject({ kind: "takeover_handoff", origin, profileId: "work" });
    expect(pending.describeNewItems(new Set(pending.actionableIds))).toBeNull();
    expect(notifications("other").counts.total).toBe(0);
    expect(notifications("mac", true).counts.total).toBe(0);
    const exact = context.pages().find((page) => page.url() === login)!;
    await expect(runtime.takeOver("other", true, undefined, { remote: true, handoffId }))
      .rejects.toThrow(/exact sign-in tab/);
    expect(store.recovery.state("other").paused).toBe(false);
    const noVault = await runtime.signInWithVault(client.id, "work", origin);
    expect(noVault.status).toBe("blocked");
    expect(noVault.takeoverHandoffId).toBeDefined();
    const beforeTakeover = authRequests;
    // Rotating query params on the exact same origin + pathname (e.g. Cloudflare __cf_chl_rt_tk)
    // must keep the Take Over handoff valid instead of falsely reporting the tab unavailable.
    await exact.goto(origin + "/login?__cf_chl_rt_tk=rotated-token-2");
    expect(notifications().actionableIds).toEqual(["challenge:" + handoffId]);
    expect((await runtime.readPage(client.id, "work", { includeSnapshot: false })).takeoverHandoffId).toBe(handoffId);
    await runtime.takeOver("work", true, undefined, { remote: true, handoffId });
    expect(await runtime.getTakeoverTargetId("work")).toBe(await getPageTargetId(exact));
    expect(await runtime.getTakeoverFrame("work")).not.toBeNull();
    expect(context.pages()).toHaveLength(2);
    expect(authRequests).toBe(beforeTakeover);
    await runtime.stopTakeoverStream("work");
    expect(exact.isClosed()).toBe(false);
    expect(unrelated.isClosed()).toBe(false);
    await exact.goto(origin + "/other");
    expect(notifications().counts.total).toBe(0);
    await expect(runtime.takeOver("work", true, undefined, { remote: true, handoffId }))
      .rejects.toThrow(/exact sign-in tab/);
    expect(await runtime.getTakeoverTargetId("work")).toBeUndefined();
    await exact.goto(login);
    store.revokeClient(client.id);
    await expect(runtime.takeOver("work", true, undefined, { remote: true, handoffId }))
      .rejects.toThrow(/exact sign-in tab/);
    expect(context.pages()).toHaveLength(2);
  } finally {
    await runtime.detachAll();
    await browser.close();
    store.close();
    rmSync(homeDir, { recursive: true, force: true });
  }
}, 45_000);

test("OAuth popup emits exact popup handoff card, Watch Live host, and never starves listTabs", async () => {
  const browser = await chromium.launch({ executablePath: discoverBrowser()?.executablePath });
  const store = new SqliteStateStore(":memory:");
  const homeDir = mkdtempSync(path.join(tmpdir(), "hanson-oauth-popup-takeover-"));
  const runtime = new PlaywrightBrowserRuntime({ store, homeDir, policy: new PolicyEvaluator(store) });
  try {
    const { client } = store.createClient("fixture");
    store.createProfile({ id: "work", name: "Work", userDataDir: homeDir });
    const appOrigin = "https://app.example.test";
    const idpOrigin = "https://accounts.example.test";
    const idpUrl = idpOrigin + "/o/oauth2/v2/auth?client_id=test";
    store.upsertPolicy({ clientId: client.id, profileId: "work", origin: appOrigin, readAllowed: true, interactMode: "allow" });
    store.upsertPolicy({ clientId: client.id, profileId: "work", origin: idpOrigin, readAllowed: true, interactMode: "allow" });

    const context = await browser.newContext();
    const fulfillTestRoute = (route: Parameters<Parameters<typeof context.route>[1]>[0]) => {
      const reqUrl = route.request().url();
      if (reqUrl.startsWith(idpOrigin + "/signin-success")) {
        return route.fulfill({ contentType: "text/html", body: "<html><head><title>Account</title></head><body><main>Signed in dashboard</main><a href='/logout'>Sign out</a></body></html>" });
      }
      if (reqUrl.startsWith(idpOrigin)) {
        return route.fulfill({ contentType: "text/html", body: "<html><head><title>Sign in</title></head><body><h1>Choose an account</h1></body></html>" });
      }
      return route.fulfill({
        contentType: "text/html",
        body: `<html><head><title>App</title></head><body><button id="oauth" onclick="window.open('about:blank', 'oauth', 'width=500,height=600')">Sign in with Google</button><button id="ping" type="button">Check</button></body></html>`,
      });
    };
    await context.route("**/*", fulfillTestRoute);

    const runtimeInternals = runtime as unknown as {
      launcher: unknown;
      tabs: ClientTabManager;
      reconciledCompleteContexts: WeakSet<object>;
      operations: { run: <T>(owner: string, op: () => Promise<T>, tab?: string) => Promise<T> };
    };
    runtimeInternals.launcher = {
      attachProfile: async () => ({ headless: false }),
      getAttachedHandle: () => ({ context, state: { headless: false } }),
      getProfileRuntimeStatus: async () => ({ running: true, attached: true, runtime: { headless: false } }),
      detachAll: async () => {},
    };
    runtimeInternals.reconciledCompleteContexts.add(context);

    const tab = await runtimeInternals.tabs.getOrCreateTab("work", client.id, context);
    await tab.page.route("**/*", fulfillTestRoute);
    await runtime.navigate(client.id, "work", appOrigin + "/settings");

    // Open a caller-owned popup via click, route its synthetic IdP URL offline, and navigate it to the OAuth flow.
    const popupWait = context.waitForEvent("page");
    await runtime.interact(client.id, "work", { type: "click", selector: "#oauth" });
    const popup = await popupWait;
    await popup.route("**/*", fulfillTestRoute);
    await popup.goto(idpUrl, { waitUntil: "domcontentloaded" });
    const deadline = Date.now() + 3_000;
    while (!tab.interceptor.getAllowedPopups().includes(popup) && Date.now() < deadline) {
      await Bun.sleep(20);
    }
    expect(tab.interceptor.getAllowedPopups()).toContain(popup);

    // interact, readPage, and sessionStatus must all surface the exact popup handoff card.
    const clicked = await runtime.interact(client.id, "work", { type: "click", selector: "#ping" });
    const status = await runtime.sessionStatus(client.id, "work");
    const read = await runtime.readPage(client.id, "work", { includeSnapshot: false });
    const handoffId = clicked.takeoverHandoffId;
    expect(handoffId).toBeTruthy();
    expect(status.takeoverHandoffId).toBe(handoffId);
    expect(read.takeoverHandoffId).toBe(handoffId);

    // Real handoff card must appear in Notifications for the OAuth origin, and Watch Live must show the popup host.
    const challenges = runtime.listAuthChallenges();
    expect(challenges.some((item) => item.id === handoffId && item.kind === "takeover_handoff" && item.origin === idpOrigin)).toBe(true);
    expect(runtime.getWatchStatus("work")?.host).toBe("accounts.example.test");

    // listTabs must succeed immediately even while a browser op holds the client's OperationQueue.
    let releaseBlockedOp!: () => void;
    const blockedOp = runtimeInternals.operations.run(
      `work:${client.id}`,
      () => new Promise<void>((resolve) => { releaseBlockedOp = resolve; }),
    );
    try {
      const listed = await runtime.listTabs(client.id, "work");
      expect(listed.tabs).toHaveLength(1);
      expect(listed.tabs[0]?.origin).toBe(appOrigin);
    } finally {
      releaseBlockedOp();
      await blockedOp;
    }

    // Takeover via the handoff ID must attach directly to the exact OAuth popup target, not the parent page.
    await runtime.takeOver("work", true, undefined, { remote: true, handoffId: handoffId! });
    expect(await runtime.getTakeoverTargetId("work")).toBe(await getPageTargetId(popup));
    await runtime.stopTakeoverStream("work");
    store.recovery.resume("work", null);

    // Reading an already-authenticated popup must clear its handoff without immediately re-minting it.
    await popup.goto(idpOrigin + "/signin-success", { waitUntil: "domcontentloaded" });
    const authedPopupRead = await runtime.readPage(client.id, "work", { popupIndex: 0, includeSnapshot: false });
    expect(authedPopupRead.authStatus).toBe("authenticated");
    expect(authedPopupRead.takeoverHandoffId).toBeUndefined();
    expect(runtime.listAuthChallenges().some((item) => item.origin === idpOrigin)).toBe(false);

    // Closing the OAuth popup expires the handoff card and returns Watch Live to the parent tab.
    await popup.close();
    expect(runtime.listAuthChallenges().some((item) => item.id === handoffId)).toBe(false);
    expect(runtime.getWatchStatus("work")?.host).toBe("app.example.test");
  } finally {
    await runtime.detachAll();
    await browser.close();
    store.close();
    rmSync(homeDir, { recursive: true, force: true });
  }
}, 45_000);
