import { afterAll, expect, test } from "bun:test";
import { forceKillPid } from "../helpers/test-cleanup";
import { chromium } from "playwright-core";
import { detectAuthWallHeuristics } from "../../src/browser/local-login";
import { discoverBrowser } from "../../src/browser/discovery";

const spawnedBrowserPids = new Set<number>();

afterAll(async () => {
  for (const pid of spawnedBrowserPids) await forceKillPid(pid, 1_000);
  spawnedBrowserPids.clear();
});

test("verified same-origin DOM suggests only visible fixed sign-in alternatives", async () => {
  const candidate = await discoverBrowser();
  if (!candidate) throw new Error("Chromium is required for the auth guidance browser fixture.");
  const browser = await chromium.launch({ executablePath: candidate.executablePath, headless: true,
    args: ["--no-sandbox"] });
  const browserPid = browser.process()?.pid ?? null;
  if (browserPid) spawnedBrowserPids.add(browserPid);
  try {
    const page = await browser.newPage();
    const origin = "https://login.example.test";
    await page.route(origin + "/**", route => route.fulfill({
      contentType: "text/html",
      body: `<div data-webauthn>Passkey</div>
        <button>Try signing in another way</button>
        <button aria-label="Use password">Password</button>
        <button>Send SMS</button>
        <button hidden>Email a code</button>
        <button aria-disabled="true">Try another way</button>
        <button>Email a code to someone@example.test</button>`,
    }));
    await page.goto(origin + "/fixture");
    const wall = await detectAuthWallHeuristics(page, origin);
    expect(wall.blocker).toBe("passkey_required");
    expect(wall.hasPasskeyFallback).toBe(true);
    expect(wall.availableAuthOptions).toEqual(["try_signing_in_another_way", "use_password", "send_sms"]);
    expect((await detectAuthWallHeuristics(page, "https://another.example.test")).availableAuthOptions)
      .toBeUndefined();
    await page.locator("body").evaluate(body => {
      const captcha = document.createElement("div");
      captcha.dataset.sitekey = "fixture";
      captcha.textContent = "Human verification";
      body.append(captcha);
    });
    expect((await detectAuthWallHeuristics(page, origin)).availableAuthOptions).toEqual([]);
  } finally {
    await Promise.race([browser.close().catch(() => {}), Bun.sleep(3_000)]);
    if (browserPid) {
      await forceKillPid(browserPid, 1_000);
      spawnedBrowserPids.delete(browserPid);
    }
  }
}, 15000);
