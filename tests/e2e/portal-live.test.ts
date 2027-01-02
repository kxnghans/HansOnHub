import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { startLocalDaemon } from "../../src/bootstrap";
import { discoverBrowser } from "../../src/browser/discovery";
import { HansonAdminClient } from "../../src/cli/client";
import { removeDirWithRetry } from "../fixtures/cleanup";

test("Portal watches a repaint without input and refreshes without shifting the sticky heading", async () => {
  const homeDir = mkdtempSync(path.join(tmpdir(), "hh-live-portal-"));
  const hub = await startLocalDaemon({ homeDir, port: 0, relayConfig: null, installSignalHandlers: false });
  const { port, adminToken } = hub.daemon;
  const admin = new HansonAdminClient({ homeDir, port, adminToken });
  const base = `http://127.0.0.1:${port}/`;
  try {
    const profile = await admin.createProfile({ id: "studio", name: "Studio" });
    const launched = await admin.launchProfile(profile.id, { headless: true });
    const session = await chromium.connectOverCDP("http://127.0.0.1:" + launched.cdpPort);
    const browser = await chromium.launch({ executablePath: discoverBrowser()?.executablePath });
    try {
      const context = session.contexts()[0]!;
      const target = context.pages()[0] ?? await context.newPage();
      await target.setContent(`<!doctype html><style>
        body{background:#eaf1fa;font:3vw system-ui;margin:8vw;color:#142e49}
        article{padding:5vw;background:white;border-radius:2vw}
        small{font-size:2vw;color:#3a6198}main{margin:3vw 0;font-size:5vw;font-weight:bold}
        progress{width:100%;accent-color:#087966}
      </style><article><small>STUDIO &nbsp; / &nbsp; WEEKLY REPORT</small>
      <main>Reviewing the weekly report</main><progress value="1" max="4"></progress></article>`);
      const viewer = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, colorScheme: "dark" });
      viewer.setDefaultTimeout(8000);
      const errors: string[] = [];
      viewer.on("pageerror", e => errors.push(e.name));
      viewer.on("console", msg => { if (msg.type() === "error") errors.push(msg.text().slice(0, 100)); });
      const evidence = async (name: string) => {
        if (process.env.HH_TEST_CAPTURES) {
          await viewer.screenshot({ path: path.join(process.env.HH_TEST_CAPTURES, name + ".png") });
        }
      };
      await viewer.request.get(base + "?token=" + encodeURIComponent(adminToken));
      await viewer.goto(base);
      const panel = viewer.locator(".workspace-notifications");
      const toggle = panel.getByRole("button", { name: /^Notifications/ });
      const icon = panel.locator(".session-icon").first();
      await icon.waitFor();
      expect(await icon.getAttribute("aria-label")).toContain("Watch Studio live");
      const list = panel.locator(".disclosure-body");
      for (const width of [320, 390]) {
        await viewer.setViewportSize({ width, height: 844 });
        if (await list.isVisible()) await toggle.tap();
        expect(await toggle.getAttribute("aria-expanded")).toBe("false");
        expect(await icon.isVisible()).toBe(true);
        expect(await panel.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await toggle.tap();
        expect(await list.isVisible()).toBe(true);
        expect(await panel.evaluate(el => {
          const box = (selector: string) => el.querySelector(selector)!.getBoundingClientRect();
          return box(".notif-count").top < box(".notif-toggle strong").bottom &&
            box(".notif-header").bottom <= box(".session-icons").top &&
            box(".session-icons").bottom <= box(".disclosure-body").top;
        })).toBe(true);
        await toggle.tap();
        expect(await list.isVisible()).toBe(false);
      }
      await evidence("sessions-mobile-dark");
      await icon.tap();
      const image = viewer.locator(".takeover-overlay canvas[aria-label^='Remote browser view']");
      await image.waitFor();
      await viewer.waitForFunction(() => {
        const canvas = document.querySelector<HTMLCanvasElement>(".takeover-overlay canvas[aria-label^='Remote browser view']");
        return Boolean(canvas && canvas.width > 0 && canvas.height > 0);
      });
      const first = await image.evaluate(el => (el as HTMLCanvasElement).toDataURL("image/png"));
      expect(first.startsWith("data:image/png")).toBe(true);
      expect(hub.runtime.browser.getTakeoverStreamMode(profile.id)).toBe("watch");
      expect(hub.runtime.store.recovery?.state(profile.id).paused).toBe(false);
      await target.locator("main").evaluate(el => {
        el.textContent = "Report reviewed";
        el.nextElementSibling!.setAttribute("value", "4");
      });
      await viewer.waitForFunction(old => {
        const canvas = document.querySelector<HTMLCanvasElement>(".takeover-overlay canvas[aria-label^='Remote browser view']");
        return Boolean(canvas && canvas.width > 0 && canvas.height > 0 && canvas.toDataURL("image/png") !== old);
      }, first);
      const remoteWidth = await target.evaluate(() => window.innerWidth);
      await evidence("watch-mobile-dark");
      const moreBtn = viewer.getByRole("button", { name: /^More options/ });
      await moreBtn.tap();
      await viewer.getByRole("menuitem", { name: "Original size" }).tap();
      const watchStage = viewer.locator(".takeover-canvas-stage.is-magnified");
      expect(await watchStage.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
      await watchStage.evaluate(el => el.scrollLeft = 100);
      expect(await watchStage.evaluate(el => el.scrollLeft)).toBe(100);
      expect(await target.evaluate(() => [window.innerWidth, window.scrollX])).toEqual([remoteWidth, 0]);
      await evidence("watch-detail-mobile-dark");
      await moreBtn.tap();
      await viewer.getByRole("menuitem", { name: "Fit to screen" }).tap();
      expect(await image.evaluate(el => el.clientWidth)).toBe(390);
      for (const [width, height] of [[844, 390], [820, 1180], [1180, 820], [390, 844]] as const) {
        await viewer.setViewportSize({ width, height });
        await viewer.waitForFunction(() => {
          const rect = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
          const img = rect(".takeover-canvas-stage canvas");
          const top = rect(".takeover-floating-top");
          const bottom = rect(".takeover-floating-bottom");
          const inside = (r: DOMRect) =>
            r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight;
          return img.width >= innerWidth * 0.55 && img.height >= innerHeight * 0.55 &&
            inside(img) && inside(top) && inside(bottom) && top.bottom < bottom.top;
        });
        expect(await image.evaluate(el => getComputedStyle(el).objectFit)).toBe("contain");
        // Let visualViewport and the compositor catch up after rotation, then hit-test the actual control.
        await viewer.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        expect(await viewer.getByRole("button", { name: "Take over browser control" }).evaluate(button => {
          const rect = button.getBoundingClientRect();
          return button.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
        })).toBe(true);
        if (width !== 390) await evidence("watch-" + width + "x" + height);
      }
      expect(await target.evaluate(() => window.innerWidth)).toBe(remoteWidth);
      await viewer.getByRole("button", { name: "Take over browser control" }).tap();
      const control = viewer.locator(".takeover-canvas-stage.is-interactive");
      await control.waitFor();
      expect(hub.runtime.browser.getTakeoverStreamMode(profile.id)).toBe("control");
      await control.tap({ position: { x: 150, y: 350 } });
      await viewer.waitForFunction(() => document.activeElement !== document.querySelector(".takeover-kbd-proxy"));
      expect(await viewer.locator(".is-hud-tucked").count()).toBe(0);
      await evidence("control-mobile-dark");
      await viewer.setViewportSize({ width: 320, height: 740 });
      const dock = viewer.locator(".is-control-dock");
      await viewer.evaluate(() => new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      expect(await dock.evaluate(el => {
        const buttons = Array.from(el.querySelectorAll("button"));
        return buttons.length >= 4 && el.scrollWidth <= el.clientWidth && buttons.every(btn => {
          const b = btn.getBoundingClientRect();
          const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
          return b.left >= 0 && b.right <= window.innerWidth && b.top < buttons[0]!.getBoundingClientRect().bottom &&
            b.width > 0 && b.height > 0 && Number(getComputedStyle(btn).opacity) > 0 &&
            (btn.disabled || btn.contains(hit));
        });
      })).toBe(true);
      await evidence("control-320");
      await viewer.setViewportSize({ width: 390, height: 844 });
      await viewer.getByRole("button", { name: "Hand back control to agent" }).tap();
      await viewer.locator(".takeover-canvas-stage.is-watching").waitFor();
      expect(hub.runtime.browser.getTakeoverStreamMode(profile.id)).toBe("watch");
      // An independent pause must survive closing a passive viewer.
      hub.runtime.store.recovery!.pause(profile.id);
      await viewer.getByRole("button", { name: "Close remote studio" }).tap();
      await viewer.locator(".takeover-overlay").waitFor({ state: "hidden" });
      expect(target.isClosed()).toBe(false);
      expect(await target.locator("main").textContent()).toBe("Report reviewed");
      const watchDeadline = Date.now() + 3000;
      while (hub.runtime.browser.getTakeoverStreamMode(profile.id) && Date.now() < watchDeadline) {
        await viewer.waitForTimeout(50);
      }
      expect(hub.runtime.browser.getTakeoverStreamMode(profile.id)).toBeNull();
      expect(hub.runtime.store.recovery!.state(profile.id).paused).toBe(true);
      const takeoverNotice = viewer.getByText("Sign-in takeover needed on Studio");
      await takeoverNotice.waitFor();
      hub.runtime.store.recovery!.resume(profile.id, null);

      const stage = viewer.locator(".ptr-stage");
      await viewer.locator(".page-refresh-btn").tap();
      await viewer.locator(".ptr-stage.is-refreshing").waitFor();
      await viewer.waitForFunction(() => (document.querySelector(".ptr-stage")?.clientHeight ?? 0) >= 150);
      await takeoverNotice.waitFor({ state: "hidden", timeout: 2000 });
      await evidence("orbit-mobile-dark");
      await viewer.locator(".ptr-stage.is-diamond-fold").waitFor();
      await viewer.waitForTimeout(307);
      await evidence("fold-mobile-dark");
      await viewer.locator(".ptr-stage.is-idle").waitFor({ state: "attached" });
      expect(await stage.evaluate(el => el.clientHeight)).toBe(0);
      await viewer.evaluate(() => window.scrollTo({ top: 260, behavior: "instant" }));
      const y = await viewer.evaluate(() => window.scrollY);
      expect(y).toBeGreaterThan(4);
      await viewer.locator(".page-refresh-btn").tap();
      await viewer.locator(".ptr-stage.is-pinned").waitFor();
      await viewer.waitForTimeout(400);
      expect(await stage.evaluate(el => el.clientHeight)).toBeLessThanOrEqual(4);
      expect(await viewer.getByText("Sign-in takeover needed on Studio").count()).toBe(0);
      await evidence("sticky-mobile-dark");
      expect(await viewer.evaluate(() => window.scrollY)).toBe(y);
      await viewer.locator(".ptr-stage.is-idle").waitFor({ state: "attached" });
      await viewer.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
      await viewer.evaluate(() => {
        const target = document.querySelector(".portal-main")!;
        for (const [type, y] of [["touchstart", 100], ["touchmove", 255], ["touchend", 0]] as const) {
          target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true,
            touches: y ? [new Touch({ identifier: 1, target, clientX: 150, clientY: y })] : [] }));
        }
      });
      await viewer.locator(".ptr-stage.is-refreshing").waitFor();
      await viewer.emulateMedia({ reducedMotion: "reduce", colorScheme: "light" });
      await viewer.locator(".ptr-stage.is-reduced").waitFor({ state: "attached" });
      await viewer.waitForFunction(() => !document.querySelector(".ptr-stage.is-active"));
      expect(await viewer.locator(".ptr-stage canvas").count()).toBe(0);
      await viewer.setViewportSize({ width: 1440, height: 900 });
      const headings = { account: "Account & Devices", privacy: "Data & Privacy",
        billing: "Usage & Billing", workspace: "Workspace & Policies" };
      for (const [route, title] of Object.entries(headings)) {
        await viewer.goto(base + "#/" + route);
        await viewer.getByRole("heading", { name: title, exact: true }).waitFor();
        // Session buttons live under Workspace notifications, not in the shared header.
        if (route === "workspace") await icon.waitFor();
        await viewer.locator(".page-refresh-btn").click();
        await viewer.locator(".ptr-stage.is-reduced.is-active").waitFor();
        await viewer.waitForFunction(() => !document.querySelector(".ptr-stage.is-active"));
        expect(await viewer.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
        await evidence(route + "-desktop-light");
      }
      // Render real pending alerts on a narrow screen and verify the lane label fits.
      const { client } = hub.runtime.store.createClient("Mobile test");
      hub.runtime.store.createApproval({
        clientId: client.id, profileId: profile.id, origin: "https://example.org",
        actionType: "submit", targetHash: "test", targetSummary: "Review submission",
      });
      await viewer.setViewportSize({ width: 320, height: 740 });
      await viewer.reload();
      await viewer.locator(".header-alert-pill").waitFor();
      expect(await viewer.locator(".portal-brand-pill").evaluate(pill => {
        const alert = document.querySelector(".header-alert-pill")!;
        return pill.getBoundingClientRect().right <= alert.getBoundingClientRect().left &&
          pill.scrollWidth <= pill.clientWidth;
      })).toBe(true);
      await evidence("pending-320");

      await icon.tap();
      await viewer.getByRole("button", { name: "Take over browser control" }).tap();
      await control.waitFor();
      await viewer.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
      expect(hub.runtime.browser.getTakeoverStreamMode(profile.id)).toBe("control");
      await viewer.reload();
      const deadline = Date.now() + 3000;
      while (hub.runtime.browser.getTakeoverStreamMode(profile.id) && Date.now() < deadline) {
        await viewer.waitForTimeout(50);
      }
      expect(hub.runtime.store.recovery?.state(profile.id).paused).toBe(false);
      expect(target.isClosed()).toBe(false);
      expect(errors).toEqual([]);
      expect(hub.runtime.browser.getTakeoverStreamMode(profile.id)).toBeNull();

      // A viewer can miss the pending token on acquisition. Exercise the real 409 and owned Resume.
      const origin = "https://review.example";
      await target.route(origin + "/**", route => route.fulfill({
        contentType: "text/html", body: "<main>Review your activity</main>",
      }));
      await target.goto(origin + "/activity");
      await viewer.setViewportSize({ width: 320, height: 740 });
      await icon.tap();
      await image.waitFor();
      const journal = hub.runtime.store.recovery!;
      const token = journal.begin(profile.id, "test-agent", origin);
      await viewer.route("**/takeover/mode", async route => {
        const response = await route.fetch();
        const body = await response.json();
        expect(body.pending).toBe(token);
        await route.fulfill({ response, json: { ...body, pending: null, origin: undefined } });
      }, { times: 1 });
      await viewer.getByRole("button", { name: "Take over browser control" }).tap();
      await viewer.getByRole("button", { name: "Hand back control to agent" }).tap();
      const toast = viewer.locator(".takeover-toast.is-error .takeover-toast-text");
      await toast.waitFor();
      expect(await toast.textContent()).toContain("before releasing Control mode.");
      expect(await toast.evaluate(el => el.scrollWidth <= el.clientWidth &&
        el.clientHeight > parseFloat(getComputedStyle(el).lineHeight))).toBe(true);
      expect(journal.state(profile.id).pending).toBe(token);
      await viewer.getByRole("button", { name: "Resume agent" }).tap();
      await viewer.locator(".takeover-overlay").waitFor({ state: "hidden" });
      expect(journal.state(profile.id)).toMatchObject({ paused: false, pending: null });
      expect(hub.runtime.browser.getTakeoverStreamMode(profile.id)).toBeNull();
      expect(target.isClosed()).toBe(false);

      const review = journal.fenceOperation(profile.id, {
        clientId: client.id, origin, action: "click", targetSummary: null,
        dispatchOutcome: "possibly_dispatched", subcode: "post_dispatch_timeout",
        recordedAt: new Date(Date.now() - 3600000).toISOString(),
      });
      const unrelated = await context.newPage();
      await viewer.reload();
      const clear = viewer.getByRole("button", { name: "Confirm and clear" });
      await clear.waitFor();
      expect(journal.listFencedOps(profile.id)[0]?.opId).toBe(review.opId);
      await clear.tap();
      await clear.waitFor({ state: "hidden" });
      expect(journal.listFencedOps(profile.id)).toEqual([]);
      await icon.click({ button: "right" });
      const close = viewer.getByRole("button", { name: "Close session" });
      await close.waitFor();
      await Promise.all([target.waitForEvent("close", { timeout: 5000 }), close.tap()]);
      expect(unrelated.isClosed()).toBe(false);
      expect(hub.runtime.browser.getTakeoverStreamMode(profile.id)).toBeNull();
    } finally {
      await browser.close();
      await session.close();
    }
  } finally {
    await hub.stop({ stopBrowsers: true });
    await removeDirWithRetry(homeDir);
  }
}, 60_000);
