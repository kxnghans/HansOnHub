import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  acquireProfileLock,
  assessBrowserAvailability,
  assertDedicatedProfileDir,
  captureModeTransitionSnapshot,
  getDefaultChromeUserDataDirs,
  gracefulShutdownBrowser,
  inspectProfileDirSafety,
  inspectProfileLock,
  isProfileLocked,
  reconcileProfileState,
  reconnectAfterSleepOrDrop,
  transitionProfileMode,
  withProfileLock,
} from "../../../src/browser";
import {
  getBrowserRuntimePath,
  getProfileDir,
  getProfilesRootDir,
  HansonError,
  type BrowserRuntimeState,
  type DiscoveredBrowser,
} from "../../../src/contracts";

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

describe("PA-05 ProfileSupervisor — Chrome 136+ default dir guard", () => {
  test("rejects OS default Chrome user-data dirs and default sub-profiles across platforms", () => {
    const macDefaults = getDefaultChromeUserDataDirs({
      platform: "darwin",
      homeDir: "/Users/alice",
      env: {},
    });
    expect(macDefaults).toContain("/Users/alice/Library/Application Support/Google/Chrome");

    const macCheck = inspectProfileDirSafety("/Users/alice/Library/Application Support/Google/Chrome", {
      platform: "darwin",
      homeDir: "/Users/alice",
      env: {},
      managedHomeDir: "/Users/alice/.hansonhub",
    });
    expect(macCheck.safe).toBe(false);
    expect(macCheck.isDefaultChromeDir).toBe(true);
    expect(macCheck.guidance).toContain("dedicated managed profile directory");

    // Default sub-profile inside default dir must also be blocked.
    const linuxSubCheck = inspectProfileDirSafety("/home/alice/.config/google-chrome/Default", {
      platform: "linux",
      homeDir: "/home/alice",
      env: {},
    });
    expect(linuxSubCheck.safe).toBe(false);
    expect(linuxSubCheck.isDefaultChromeDir).toBe(true);

    // assertDedicatedProfileDir throws structured HansonError with CHROME_136_DEFAULT_USER_DATA_DIR.
    let thrown: unknown = null;
    try {
      assertDedicatedProfileDir("/home/alice/.config/google-chrome", {
        platform: "linux",
        homeDir: "/home/alice",
        env: {},
      });
    } catch (err) {
      thrown = err;
    }
    expect(thrown).toBeInstanceOf(HansonError);
    expect((thrown as HansonError).details?.reasonCode).toBe("CHROME_136_DEFAULT_USER_DATA_DIR");

    // Dedicated managed directory passes safely.
    const managed = assertDedicatedProfileDir("/home/alice/.hansonhub/profiles/work", {
      platform: "linux",
      homeDir: "/home/alice",
      env: {},
    });
    expect(managed.safe).toBe(true);
    expect(managed.isDefaultChromeDir).toBe(false);

    // Explicit legacy override allows diagnostic bypass without throwing.
    const bypassed = assertDedicatedProfileDir("/home/alice/.config/google-chrome", {
      platform: "linux",
      homeDir: "/home/alice",
      env: {},
      allowOverride: true,
    });
    expect(bypassed.safe).toBe(false);
  });
});

describe("PA-05 ProfileSupervisor — exclusive per-profile locks", () => {
  test("prevents concurrent acquisition, serializes in-process work, and reclaims stale locks", async () => {
    const homeDir = createTempDir("hh-sup-lock-");
    const lock = await acquireProfileLock("work", homeDir, "launch", { wait: false, ttlMs: 5_000 });
    expect(isProfileLocked("work", homeDir)).toBe(true);
    expect(inspectProfileLock("work", homeDir)?.operation).toBe("launch");

    let contentionError: unknown = null;
    try {
      await acquireProfileLock("work", homeDir, "delete", { wait: false });
    } catch (err) {
      contentionError = err;
    }
    expect(contentionError).toBeInstanceOf(HansonError);
    expect((contentionError as HansonError).details?.reasonCode).toBe("PROFILE_LOCKED");

    lock.release();
    lock.release(); // idempotent
    expect(isProfileLocked("work", homeDir)).toBe(false);

    // Reclaim stale lock left behind by a dead PID.
    const lockPath = path.join(getProfilesRootDir(homeDir), "work.supervisor.lock");
    fs.writeFileSync(
      lockPath,
      JSON.stringify({
        profileId: "work",
        pid: 999_999_999,
        ownerToken: "dead-owner",
        operation: "crashed-launch",
        acquiredAt: new Date(Date.now() - 10_000).toISOString(),
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      }),
      "utf8",
    );
    expect(isProfileLocked("work", homeDir)).toBe(false);

    // In-process mutex serializes overlapping operations cleanly.
    const order: string[] = [];
    await Promise.all([
      withProfileLock("work", homeDir, "op-1", async () => {
        order.push("start-1");
        await new Promise((r) => setTimeout(r, 30));
        order.push("end-1");
      }),
      withProfileLock("work", homeDir, "op-2", async () => {
        order.push("start-2");
        order.push("end-2");
      }),
    ]);
    expect(order).toEqual(["start-1", "end-1", "start-2", "end-2"]);
  });
});

describe("PA-05 ProfileSupervisor — browser discovery & Linux VPS guidance", () => {
  test("prefers stable google-chrome-stable over Chrome for Testing and emits VPS install guidance", () => {
    const pwOnly: DiscoveredBrowser[] = [
      { kind: "playwright-chromium", executablePath: "/cache/ms-playwright/chromium/chrome", version: "136.0.0.0" },
    ];
    const vpsPwReport = assessBrowserAvailability({
      platform: "linux",
      env: {},
      available: pwOnly,
    });
    expect(vpsPwReport.isHeadlessLinux).toBe(true);
    expect(vpsPwReport.prefersStableChrome).toBe(false);
    expect(vpsPwReport.warnings.length).toBeGreaterThan(0);
    expect(vpsPwReport.installGuidance?.recommendedPackage).toBe("google-chrome-stable");
    expect(vpsPwReport.installGuidance?.commands.join(" ")).toContain("google-chrome-stable");

    const both: DiscoveredBrowser[] = [
      ...pwOnly,
      { kind: "chrome", executablePath: "/usr/bin/google-chrome-stable", version: "136.0.1.0" },
    ];
    const stableReport = assessBrowserAvailability({
      platform: "linux",
      env: {},
      available: both,
    });
    expect(stableReport.selected?.kind).toBe("chrome");
    expect(stableReport.prefersStableChrome).toBe(true);
    expect(stableReport.installGuidance).toBeNull();

    const noneReport = assessBrowserAvailability({
      platform: "linux",
      env: {},
      available: [],
    });
    expect(noneReport.selected).toBeNull();
    expect(noneReport.installGuidance?.recommendedPackage).toBe("google-chrome-stable");
    expect(noneReport.installGuidance?.commands.length).toBeGreaterThanOrEqual(2);
  });
});

describe("PA-05 ProfileSupervisor — graceful shutdown, reconciliation, reconnect & mode transition", () => {
  test("issues CDP Browser.close and skips unowned PIDs cleanly", async () => {
    const cdpCalls: string[] = [];
    const fakeBrowser = {
      isConnected: () => true,
      newBrowserCDPSession: async () => ({
        send: async (method: string) => {
          cdpCalls.push(method);
        },
      }),
      close: async () => {},
    };
    const result = await gracefulShutdownBrowser({
      profileId: "work",
      pid: 0,
      cdpPort: 9222,
      wsEndpoint: "ws://127.0.0.1:9222/devtools/browser/abc",
      browser: fakeBrowser as never,
      flushWaitMs: 50,
    });
    expect(result).toEqual({ exited: true, method: "cdp", flushCompleted: true });
    expect(cdpCalls).toContain("Browser.close");

    const unowned = await gracefulShutdownBrowser({
      profileId: "work",
      pid: process.pid,
      cdpPort: 9222,
      wsEndpoint: "ws://127.0.0.1:9222/devtools/browser/other",
      probeOwnedCdp: async () => false,
    });
    expect(unowned.method).toBe("skipped_unowned");
    expect(unowned.flushCompleted).toBe(false);
  });

  test("reconciles dead orphan runtimes and retries reconnect after sleep", async () => {
    const homeDir = createTempDir("hh-sup-reconcile-");
    const profileDir = getProfileDir("work", homeDir);
    fs.mkdirSync(profileDir, { recursive: true });
    const runtimePath = getBrowserRuntimePath("work", homeDir);
    const lockPath = path.join(profileDir, "SingletonLock");
    fs.writeFileSync(lockPath, "stale", "utf8");

    const deadRuntime: BrowserRuntimeState = {
      profileId: "work",
      pid: 999_999_999,
      cdpPort: 45_123,
      wsEndpoint: "ws://127.0.0.1:45123/devtools/browser/dead",
      executablePath: "/usr/bin/google-chrome-stable",
      headless: true,
      startedAt: new Date().toISOString(),
    };
    fs.writeFileSync(runtimePath, JSON.stringify(deadRuntime), "utf8");

    const recon = await reconcileProfileState("work", homeDir, {
      runtime: deadRuntime,
      probeCdp: async () => null,
      profileDir,
      removeStale: true,
    });
    expect(recon.status).toBe("orphan_dead");
    expect(recon.cleanedRuntime).toBe(true);
    expect(recon.cleanedLockPaths).toContain(lockPath);
    expect(fs.existsSync(runtimePath)).toBe(false);
    expect(fs.existsSync(lockPath)).toBe(false);

    let attempts = 0;
    const delays: number[] = [];
    const reconnected = await reconnectAfterSleepOrDrop(
      async () => {
        attempts += 1;
        return attempts === 3 ? deadRuntime : null;
      },
      {
        maxAttempts: 4,
        initialDelayMs: 50,
        maxDelayMs: 200,
        sleep: async (ms) => {
          delays.push(ms);
        },
      },
    );
    expect(reconnected.reconnected).toBe(true);
    expect(reconnected.attempts).toBe(3);
    expect(delays).toEqual([50, 100]);
  });

  test("preserves active tab URL, safe secondary tabs, and pending task state during headless→headed transition", async () => {
    const homeDir = createTempDir("hh-sup-transition-");
    const visited: string[] = [];

    const oldPages = [
      { isClosed: () => false, url: () => "https://app.example.com/checkout" },
      { isClosed: () => false, url: () => "chrome://settings" },
      { isClosed: () => false, url: () => "https://docs.example.com/guide" },
    ];
    const snap = captureModeTransitionSnapshot("work", true, false, { pages: () => oldPages } as never, {
      pendingTask: { taskId: "task-42", origin: "https://app.example.com", reason: "captcha" },
    });
    expect(snap.activeUrl).toBe("https://app.example.com/checkout");
    expect(snap.secondaryUrls).toEqual(["https://docs.example.com/guide"]);

    let currentPages = oldPages;
    const newContext = {
      pages: () => currentPages,
      newPage: async () => {
        const p = {
          isClosed: () => false,
          url: () => "about:blank",
          goto: async (u: string) => {
            visited.push(u);
          },
        };
        currentPages.push(p as never);
        return p as never;
      },
    };
    const oldContext = {
      pages: () => oldPages,
      newPage: newContext.newPage,
    };

    let phase: "old" | "new" = "old";
    const result = await transitionProfileMode({
      profileId: "work",
      homeDir,
      fromHeadless: true,
      toHeadless: false,
      getContext: () => (phase === "old" ? (oldContext as never) : (newContext as never)),
      pendingTask: { taskId: "task-42", origin: "https://app.example.com", reason: "captcha" },
      shutdown: async () => ({ exited: true, method: "cdp", flushCompleted: true }),
      launch: async (headless) => {
        phase = "new";
        currentPages = [
          {
            isClosed: () => false,
            url: () => "about:blank",
            goto: async (u: string) => {
              visited.push(u);
            },
          } as never,
        ];
        return {
          profileId: "work",
          pid: 1234,
          cdpPort: 9333,
          wsEndpoint: "ws://127.0.0.1:9333/devtools/browser/live",
          executablePath: "/usr/bin/google-chrome-stable",
          headless,
          startedAt: new Date().toISOString(),
        };
      },
    });

    expect(result.fromHeadless).toBe(true);
    expect(result.toHeadless).toBe(false);
    expect(result.preservedUrl).toBe("https://app.example.com/checkout");
    expect(result.restoredTabCount).toBe(2);
    expect(result.pendingTask?.taskId).toBe("task-42");
    expect(visited).toEqual([
      "https://app.example.com/checkout",
      "https://docs.example.com/guide",
    ]);
  });
});
