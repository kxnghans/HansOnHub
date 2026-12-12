import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  cleanupStaleLocks,
  discoverBrowser,
  discoverInstalledBrowsers,
} from "../../../src/browser";
import { getBrowserRuntimePath, getProfileDir } from "../../../src/contracts";

const tempDirs: string[] = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("browser discovery", () => {
  test("discovers at least one local Chromium-family browser on this host", () => {
    const browsers = discoverInstalledBrowsers();
    expect(browsers.length).toBeGreaterThan(0);

    const primary = discoverBrowser();
    expect(primary).not.toBeNull();
    expect(primary?.executablePath).toBe(browsers[0]?.executablePath);
    expect(fs.existsSync(primary?.executablePath ?? "")).toBe(true);
  });

  test("prioritizes HANSONHUB_BROWSER_PATH override when file exists", () => {
    const dir = createTempDir("hanson-discovery-");
    const fakeBinary = path.join(dir, "custom-chromium.exe");
    fs.writeFileSync(fakeBinary, "stub", "utf8");

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HANSONHUB_BROWSER_PATH: fakeBinary,
    };

    const primary = discoverBrowser(env);
    expect(primary).not.toBeNull();
    expect(primary?.kind).toBe("custom");
    expect(primary?.executablePath).toBe(path.resolve(fakeBinary));
  });

  test("never crashes when env paths point to missing directories", () => {
    const missingPath = path.join(os.tmpdir(), `hanson-nonexistent-${Date.now()}`);
    const env: NodeJS.ProcessEnv = {
      ...process.env,
      HANSONHUB_BROWSER_PATH: path.join(missingPath, "chrome.exe"),
      PLAYWRIGHT_BROWSERS_PATH: missingPath,
    };

    const list = discoverInstalledBrowsers(env);
    expect(Array.isArray(list)).toBe(true);
  });
});

describe("stale lock cleanup", () => {
  test("removes stale runtime state and orphaned Chromium lock files for dead PIDs", async () => {
    const homeDir = createTempDir("hanson-stale-");
    const profileId = "stale-profile";
    const profileDir = getProfileDir(profileId, homeDir);
    fs.mkdirSync(profileDir, { recursive: true });

    const runtimePath = getBrowserRuntimePath(profileId, homeDir);
    fs.writeFileSync(
      runtimePath,
      JSON.stringify({
        profileId,
        pid: 999_999_999,
        cdpPort: 65_123,
        wsEndpoint: "ws://127.0.0.1:65123/devtools/browser/stale",
        executablePath: "chrome.exe",
        headless: true,
        startedAt: new Date().toISOString(),
      }),
      "utf8"
    );

    const singletonLock = path.join(profileDir, "SingletonLock");
    const devToolsPort = path.join(profileDir, "DevToolsActivePort");
    fs.writeFileSync(singletonLock, "stale-lock", "utf8");
    fs.writeFileSync(devToolsPort, "65123\n/devtools/browser/stale\n", "utf8");

    const result = await cleanupStaleLocks(homeDir);
    expect(result.cleanedProfileIds).toContain(profileId);
    expect(result.staleLockPaths).toContain(singletonLock);
    expect(result.staleLockPaths).toContain(devToolsPort);
    expect(fs.existsSync(runtimePath)).toBe(false);
    expect(fs.existsSync(singletonLock)).toBe(false);
    expect(fs.existsSync(devToolsPort)).toBe(false);
  });
});
