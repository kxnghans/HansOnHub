import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Browser } from "playwright-core";
import { discoverBrowser } from "../../src/browser/discovery";

const root = path.resolve(import.meta.dir, "../..");
const portal = path.join(root, "portal");
const out = mkdtempSync(path.join(tmpdir(), "hh-update-review-"));
let server: ReturnType<typeof Bun.serve>;
let browser: Browser;

beforeAll(async () => {
  const { build } = await import(path.join(portal, "node_modules", "vite", "dist", "node", "index.js"));
  const { default: tailwindcss } = await import(path.join(portal, "node_modules", "@tailwindcss", "vite", "dist", "index.mjs"));
  await build({
    root: path.join(root, "tests/e2e/fixtures/update-review"), logLevel: "silent", plugins: [tailwindcss()], define: { __HANSONHUB_VERSION__: JSON.stringify("0.0.0-test") }, esbuild: { jsx: "automatic" },
    resolve: { alias: {
      "react/jsx-runtime": path.join(portal, "node_modules/react/jsx-runtime.js"),
      tailwindcss: path.join(portal, "node_modules/tailwindcss/index.css"),
      react: path.join(portal, "node_modules/react"), "react-dom": path.join(portal, "node_modules/react-dom"),
    } },
    build: { outDir: out, emptyOutDir: true, minify: false },
  });
  server = Bun.serve({ port: 0, async fetch(request) {
    if (new URL(request.url).pathname === "/favicon.ico") return new Response(null, { status: 204 });
    const file = Bun.file(path.join(out, new URL(request.url).pathname === "/" ? "index.html" : new URL(request.url).pathname));
    return (await file.exists()) ? new Response(file) : new Response("missing", { status: 404 });
  } });
  browser = await chromium.launch({ executablePath: discoverBrowser()?.executablePath });
}, 180_000);

afterAll(async () => { await browser?.close(); server?.stop(true); rmSync(out, { recursive: true, force: true }); });

test("Review updates: grouping, selection, responsive layout, keyboard and a single dispatch in real Chromium", async () => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: "dark" });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message.slice(0, 160)));
  page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text().slice(0, 100)); });
  try {
    await page.goto(`http://127.0.0.1:${server.port}/`);
    await page.locator("#update-all").waitFor({ timeout: 8000 });
    await page.locator("#update-all").click();
    const dialog = page.getByRole("dialog", { name: "Review updates" });
    await dialog.waitFor();
    // 3 eligible installs over 2 devices; the other variants are present but cannot be selected.
    const boxes = dialog.getByRole("checkbox");
    expect(await boxes.count()).toBe(3);
    expect(await dialog.locator(".impact-topo-node").count()).toBeGreaterThanOrEqual(2);
    for (const state of ["Offline", "Manual", "Startup off", "Can't confirm", "Sign-in needed"]) {
      expect(await dialog.getByText(state, { exact: true }).count()).toBeGreaterThan(0);
    }
    await dialog.getByRole("group", { name: "Mac Studio installs" }).waitFor();
    expect(await dialog.getByRole("group", { name: "Mac Studio installs" }).getByRole("checkbox").count()).toBe(2);
    expect(await dialog.getByRole("button", { name: "Confirm & update (3)" }).count()).toBe(1);

    // Responsive parity: no horizontal overflow and a stacked detail line on phones.
    for (const [width, height] of [[320, 640], [390, 844], [768, 1024], [1280, 900]] as const) {
      await page.setViewportSize({ width, height });
      const card = dialog;
      expect(await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      const box = await dialog.getByRole("button", { name: "Confirm & update (3)" }).boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= width).toBe(true);
      if (width <= 390) {
        const row = boxes.first();
        const [copy, detail] = await Promise.all([row.locator(".impact-topo-copy").boundingBox(), row.locator(".update-review-detail").boundingBox()]);
        expect(detail!.y).toBeGreaterThanOrEqual(copy!.y + copy!.height - 1);
      }
    }

    // Keyboard: Space toggles, count follows, Tab stays inside the dialog, Escape closes.
    await boxes.first().focus();
    await page.keyboard.press("Space");
    expect(await boxes.first().getAttribute("aria-checked")).toBe("false");
    await dialog.getByRole("button", { name: "Confirm & update (2)" }).waitFor();
    for (let i = 0; i < 12; i++) await page.keyboard.press("Tab");
    expect(await page.evaluate(() => Boolean(document.activeElement?.closest("[role=dialog]")))).toBe(true);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("update-all");

    // Re-open and confirm twice quickly: exactly one dispatch with exactly the selected targets.
    await page.locator("#update-all").click();
    await dialog.waitFor();
    await dialog.getByRole("checkbox").nth(2).click();
    const confirm = dialog.getByRole("button", { name: "Confirm & update (2)" });
    await confirm.dblclick();
    await dialog.waitFor({ state: "detached" });
    const sent = await page.evaluate(() => (window as unknown as { __dispatches: string[][] }).__dispatches);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.sort()).toEqual(["mac-beta", "mac-stable"]);
    expect(errors).toEqual([]);
    if (process.env.HH_TEST_CAPTURES) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator("#update-all").click();
      await dialog.waitFor();
      await page.waitForTimeout(700);
      await page.screenshot({ path: path.join(process.env.HH_TEST_CAPTURES, "review-updates-mobile.png") });
    }
  } finally { await page.close(); }
}, 120_000);
