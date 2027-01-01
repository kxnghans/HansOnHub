import { expect, test } from "bun:test";
import { chromium } from "playwright-core";
import { discoverBrowser } from "../../src/browser/discovery";
import { attachPermissionBridge, clearPermissionsForPage, resolvePermission } from "../../src/browser/takeover/permission-bridge";
import type { ActiveTakeoverSession, TakeoverRuntimeContext } from "../../src/browser/takeover/types";

test("Control grants geolocation once in Chromium and rejects stale and blocked requests", async () => {
  const browser = await chromium.launch({executablePath: discoverBrowser()?.executablePath});
  try {
    const page = await browser.newPage({geolocation: {latitude: 42, longitude: -105}});
    await page.route("https://permission.test/**", route => route.fulfill({contentType: "text/html", body: "<p>Location</p>"}));
    await page.goto("https://permission.test/");
    const session = {page, mode: "control", profileId: "work", listeners: new Set(), latestFrame: {}, frameRevision: 0} as unknown as ActiveTakeoverSession;
    let mode = "ask";
    const ctx = {sessions: new Map([["work", session]]), permissionMode: () => mode} as unknown as TakeoverRuntimeContext;
    await attachPermissionBridge(ctx, session);
    const locate = () => page.evaluate(() => new Promise(resolve => navigator.geolocation.getCurrentPosition(
      p => resolve(p.coords.latitude), e => resolve(e.code))));
    async function prompt() {
      for (let i = 0; i < 100 && !session.permissionPrompt; i++) await Bun.sleep(20);
      expect(session.permissionPrompt?.origin).toBe("https://permission.test");
      return session.permissionPrompt!.promptId;
    }
    const request = locate();
    const id = await prompt();
    expect(resolvePermission(page, "stale", "allow_once")).toBe(false);
    expect(resolvePermission(page, id, "allow_once")).toBe(true);
    expect(await request).toBe(42);
    await page.waitForFunction(async () => (await navigator.permissions.query({name:"geolocation"})).state === "prompt");
    const denied = locate();
    expect(resolvePermission(page, await prompt(), "deny")).toBe(true);
    expect(await denied).toBe(1);
    const stale = locate().catch(() => null);
    const old = await prompt();
    await page.reload();
    await stale;
    expect(resolvePermission(page, old, "remember")).toBe(false);
    const remember = locate();
    expect(resolvePermission(page, await prompt(), "remember")).toBe(true);
    expect(await remember).toBe(42);
    await page.waitForFunction(async () => (await navigator.permissions.query({name:"geolocation"})).state === "prompt");
    expect(await locate()).toBe(42);
    mode = "block";
    expect(await locate()).toBe(1);
    expect(session.permissionPrompt).toBeNull();
    clearPermissionsForPage(page);
  } finally { await browser.close(); }
}, 15000);

test("closing a tab during Allow once removes its grant from the browser context", async () => {
  const browser = await chromium.launch({ executablePath: discoverBrowser()?.executablePath });
  try {
    const context = await browser.newContext();
    await context.route("https://permission.test/**", route =>
      route.fulfill({ contentType: "text/html", body: "<p>Location</p>" }));
    const [page, sibling] = await Promise.all([context.newPage(), context.newPage()]);
    await Promise.all([page.goto("https://permission.test/"), sibling.goto("https://permission.test/")]);
    // Hold the provider callback open so that closing the tab must release the grant.
    await page.evaluate(() => { navigator.geolocation.getCurrentPosition = () => {}; });
    const session = { page, mode: "control", profileId: "work", listeners: new Set(), frameRevision: 0 } as unknown as ActiveTakeoverSession;
    const ctx = { sessions: new Map([["work",session]]), permissionMode: () => "ask" } as unknown as TakeoverRuntimeContext;
    await attachPermissionBridge(ctx, session);
    await page.evaluate(() => navigator.geolocation.getCurrentPosition(() => {}));
    for (let i = 0; i < 100 && !session.permissionPrompt; i++) await Bun.sleep(20);
    expect(resolvePermission(page, session.permissionPrompt!.promptId, "allow_once")).toBe(true);
    const waitFor = (state: string) => sibling.waitForFunction(async expected =>
      (await navigator.permissions.query({name:"geolocation"})).state === expected, state, { timeout: 2000 });
    await waitFor("granted");
    await page.close();
    await waitFor("prompt");
  } finally { await browser.close(); }
}, 10000);
