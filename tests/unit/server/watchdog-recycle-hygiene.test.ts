import { afterAll, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { Frame, Page } from "playwright-core";
import { resolveRef, snapshotRefs } from "../../../src/browser/element-refs";
import { matchesScreenshotGeometry } from "../../../src/browser/screenshot-geometry";
import { lockDaemonHome } from "../../../src/server/daemon-ownership";
import { boundedShutdown, IdleRssWatchdog } from "../../../src/server/watchdog";
import { forceKillPid, removeTempDirWithRetry } from "../../helpers/test-cleanup";

const createdDirs = new Set<string>();
const spawnedPids = new Set<number>();

afterAll(async () => {
  for (const pid of spawnedPids) {
    await forceKillPid(pid, 500);
  }
  spawnedPids.clear();
  for (const dir of createdDirs) {
    await removeTempDirWithRetry(dir);
  }
  createdDirs.clear();
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

test("lockDaemonHome enforces single-instance ownership and releases cleanly for replacement", async () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-lock-test-"));
  createdDirs.add(homeDir);
  let releaseFirst: (() => void) | null = null;
  let releaseSecond: (() => void) | null = null;
  try {
    releaseFirst = lockDaemonHome(homeDir);
    expect(() => lockDaemonHome(homeDir)).toThrow("Another daemon already owns this HansOnHub home.");

    releaseFirst();
    releaseFirst = null;

    releaseSecond = lockDaemonHome(homeDir);
    expect(typeof releaseSecond).toBe("function");
  } finally {
    releaseFirst?.();
    releaseSecond?.();
    await removeTempDirWithRetry(homeDir);
    createdDirs.delete(homeDir);
  }
});

test("boundedShutdown returns within timeout when a CDP detach promise hangs", async () => {
  const neverResolves = new Promise<void>(() => {});
  const start = Date.now();
  await boundedShutdown(neverResolves, 80);
  const elapsed = Date.now() - start;
  expect(elapsed).toBeGreaterThanOrEqual(60);
  expect(elapsed).toBeLessThan(1_000);
});

test("watchdog recycle leaves zero surviving old PIDs and zero stale CDP sockets", async () => {
  const activeSockets = new Set<net.Socket>();
  const mockCdpServer = net.createServer((socket) => {
    activeSockets.add(socket);
    socket.on("close", () => activeSockets.delete(socket));
  });

  await new Promise<void>((resolve) => mockCdpServer.listen(0, "127.0.0.1", resolve));
  const address = mockCdpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("Mock CDP server failed to bind an ephemeral port");
  }

  let childPid: number | null = null;
  try {
    const childScript = [
      `const net = require("node:net");`,
      `const sock = net.connect(${address.port}, "127.0.0.1", () => { process.stdout.write("CONNECTED\\n"); });`,
      `process.on("SIGTERM", () => { sock.destroy(); process.exit(0); });`,
      `setInterval(() => {}, 60_000);`,
    ].join(" ");

    const proc = Bun.spawn([process.execPath, "-e", childScript], {
      stdout: "pipe",
      stderr: "ignore",
    });
    childPid = proc.pid;
    spawnedPids.add(childPid);

    const reader = proc.stdout.getReader();
    let seenConnected = false;
    const connectDeadline = Date.now() + 5_000;
    while (!seenConnected && Date.now() < connectDeadline) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && new TextDecoder().decode(value).includes("CONNECTED")) {
        seenConnected = true;
      }
    }
    reader.releaseLock();
    expect(seenConnected).toBe(true);
    expect(activeSockets.size).toBe(1);
    expect(isAlive(childPid)).toBe(true);

    let recycled = false;
    const watchdog = new IdleRssWatchdog({
      thresholdBytes: 100 * 1024 * 1024,
      minIdleDurationMs: 0,
      checkIntervalMs: 50,
      getRssBytes: () => 260 * 1024 * 1024,
      isIdle: () => true,
      onTrigger: async () => {
        recycled = true;
        await boundedShutdown(
          new Promise<void>((resolve) => {
            if (childPid) {
              try {
                process.kill(childPid, "SIGTERM");
              } catch {
                // Already exited.
              }
            }
            void proc.exited.then(() => resolve());
          }),
          3_000,
        );
      },
    });

    const triggered = await watchdog.checkOnce();
    expect(triggered).toBe(true);
    expect(recycled).toBe(true);

    const socketDeadline = Date.now() + 2_000;
    while ((activeSockets.size > 0 || isAlive(childPid)) && Date.now() < socketDeadline) {
      await Bun.sleep(25);
    }

    expect(isAlive(childPid)).toBe(false);
    expect(activeSockets.size).toBe(0);
    spawnedPids.delete(childPid);
  } finally {
    if (childPid) {
      await forceKillPid(childPid, 500);
      spawnedPids.delete(childPid);
    }
    for (const sock of activeSockets) sock.destroy();
    await new Promise<void>((resolve) => mockCdpServer.close(() => resolve()));
  }
}, 15_000);

test("50 consecutive snapshotRefs cycles dispose every superseded handle with zero accumulation", async () => {
  let disposedCount = 0;
  let createdCount = 0;

  const makeMockHandle = (index: number) => {
    createdCount += 1;
    let disposed = false;
    return {
      asElement: () => ({
        dispose: async () => {
          if (!disposed) {
            disposed = true;
            disposedCount += 1;
          }
        },
        evaluate: async () => ({
          role: "button",
          name: `Action ${index}`,
          visible: true,
          disabled: false,
          inLiveRegion: false,
        }),
      }),
      dispose: async () => {
        if (!disposed) {
          disposed = true;
          disposedCount += 1;
        }
      },
    };
  };

  const mockFrame = {
    url: () => "https://example.test/app",
    isDetached: () => false,
    evaluateHandle: async () => {
      const handles = [makeMockHandle(1), makeMockHandle(2)];
      const props = new Map<string, unknown>(handles.map((h, i) => [String(i), h]));
      const elementsHandle = {
        getProperties: async () => props,
        dispose: async () => {},
      };
      return {
        evaluate: async () => [
          ["button", "Action 1", true, true, true, false, false],
          ["button", "Action 2", true, true, true, false, false],
        ],
        getProperty: async (name: string) => (name === "elements" ? elementsHandle : null),
        dispose: async () => {},
      };
    },
  } as unknown as Frame;

  const events = new EventEmitter();
  const mockPage = Object.assign(events, {
    frames: () => [mockFrame],
    url: () => "https://example.test/app",
  }) as unknown as Page;

  for (let cycle = 0; cycle < 50; cycle += 1) {
    const refs = await snapshotRefs(mockPage, () => true);
    expect(Array.isArray(refs)).toBe(true);
  }

  await Bun.sleep(20);
  expect(createdCount).toBeGreaterThanOrEqual(50);
  expect(createdCount - disposedCount).toBe(2);
  expect(events.listenerCount("close")).toBe(1);
  events.emit("close");
  expect(disposedCount).toBe(createdCount);
  expect(events.listenerCount("close")).toBe(0);
});

test("large frame ranking materializes only winning handles and keeps query, context and identity aligned", async () => {
  let created = 0;
  let disposed = 0;
  const events = new EventEmitter();
  const elements = Array.from({ length: 320 }, (_, index) => ({ index }));
  const frame = {
    url: () => "https://example.test/app",
    isDetached: () => false,
    evaluateHandle: async () => ({
      evaluate: async () => elements.map(({ index }) => [
        "button", index < 50 ? "Repeated" : "Action " + index, true, true, true, false,
        index === 319, "Context " + index, "Row " + index,
      ]),
      evaluateHandle: async (
        project: (scan: { elements: typeof elements }, indices: number[]) => typeof elements,
        indices: number[],
      ) => {
        const selected = project({ elements }, indices);
        return {
          getProperties: async () => new Map(selected.map(({ index }, position) => {
            created++;
            const handle = {
              index,
              dispose: async () => { disposed++; },
              evaluate: async (_fn: unknown, args: { rowIdentity: string }) =>
                args.rowIdentity === "Row " + index ? "current" : "changed",
            };
            return [String(position), { asElement: () => handle }];
          })),
          dispose: async () => {},
        };
      },
      dispose: async () => {},
    }),
  };
  const page = Object.assign(events, { frames: () => [frame] }) as unknown as Page;
  const refs = await snapshotRefs(page, () => true, undefined, { query: "319" });
  expect(created).toBe(100);
  expect(refs).toHaveLength(100);
  expect(refs[0]).toMatchObject({ name: "Action 319", context: "Context 319" });
  expect(refs.filter(ref => ref.name === "Repeated")).toHaveLength(5);
  expect(refs[6]?.name).toBe("Action 50");
  const resolved = await resolveRef(page, refs[0]!.ref);
  expect(resolved.handle).toMatchObject({ index: 319 });
  events.emit("close");
  expect(disposed).toBe(created);
});

test("matchesScreenshotGeometry accepts DPR-scaled and 1x CSS mobile captures while rejecting real mismatches", () => {
  const mobileCss = { width: 390, height: 844 };
  const mobileViewport = { devicePixelRatio: 2, visualScale: 1 };

  // Device-scaled capture (780x1688) and 1x CSS-pixel CDP capture (390x844) both pass on DPR 2.
  expect(matchesScreenshotGeometry({ width: 780, height: 1688 }, mobileCss, mobileViewport, false)).toBe(true);
  expect(matchesScreenshotGeometry({ width: 390, height: 844 }, mobileCss, mobileViewport, false)).toBe(true);

  // Genuine geometry mismatches must still fail.
  expect(matchesScreenshotGeometry({ width: 1440, height: 900 }, mobileCss, mobileViewport, false)).toBe(false);
  expect(matchesScreenshotGeometry({ width: 320, height: 621 }, mobileCss, mobileViewport, false)).toBe(false);

  // DPR 1 desktop capture only matches 1x geometry.
  const desktopCss = { width: 1440, height: 900 };
  const desktopViewport = { devicePixelRatio: 1, visualScale: 1 };
  expect(matchesScreenshotGeometry({ width: 1440, height: 900 }, desktopCss, desktopViewport, false)).toBe(true);
  expect(matchesScreenshotGeometry({ width: 390, height: 844 }, desktopCss, desktopViewport, false)).toBe(false);
});
