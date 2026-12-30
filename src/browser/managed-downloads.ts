import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium, type Browser } from "playwright-core";

// Browser.setDownloadBehavior must use the exact artifact directory Playwright
// opened for this connection. External browsers never enter this registry.
const managedPaths = new WeakMap<Browser, string>();

export function managedDownloadPath(browser: Browser): string | undefined {
  return managedPaths.get(browser);
}

export async function connectManagedBrowser(endpoint: string): Promise<Browser> {
  const artifactsDir = await mkdtemp(path.join(os.tmpdir(), "hansonhub-downloads-"));
  const cleanup = () => rm(artifactsDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  try {
    const browser = await chromium.connectOverCDP(endpoint, {
      timeout: 5_000, isLocal: true, artifactsDir,
    });
    managedPaths.set(browser, artifactsDir);
    browser.once("disconnected", () => {
      managedPaths.delete(browser);
      void cleanup();
    });
    return browser;
  } catch (error) {
    await cleanup();
    throw error;
  }
}
