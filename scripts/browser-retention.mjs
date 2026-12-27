// Same isolated, network-free Playwright workload on Bun and Node. Measure the driver, excluding Chrome.
import { chromium } from "playwright-core";
import { existsSync } from "node:fs";
import process, { memoryUsage } from "node:process";
import console from "node:console";

const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const executablePath = process.env.HANSONHUB_BROWSER_PATH || (existsSync(macChrome) ? macChrome : undefined);
const browser = await chromium.launch({ executablePath });
const samples = [];
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  for (let i = 0; i <= 60; i++) {
    await page.goto("data:text/html,<main style='background:navy;color:white;height:90vh'>" + i + "</main>");
    if (await page.locator("main").textContent() !== String(i)) throw Error("stale document");
    const image = await page.screenshot();
    if (!image.length || image.readUInt32BE(16) !== 1280 || image.readUInt32BE(20) !== 720) throw Error("bad capture");
    if (i >= 10 && i % 10 === 0) {
      const { rss, heapUsed, external } = memoryUsage();
      samples.push({ rss, heapUsed, external });
    }
  }
  const growthMiB = (samples.at(-1).rss - samples[0].rss) / 1048576;
  console.log(JSON.stringify({ runtime: process.versions.bun ?? process.version, growthMiB, samples }));
  if (growthMiB > 128) throw Error("Driver RSS grew by over 128 MiB after warmup");
} finally {
  await browser.close();
}
