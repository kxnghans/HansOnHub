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
