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
