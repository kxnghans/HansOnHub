import { expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DaemonServer, type DaemonStopReason } from "../../../src/server/daemon";
import { FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore } from "./fakes";

test("idle watchdog preserves a takeover and recovers once it is released", async () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-watchdog-takeover-"));
  const store = new FakeStateStore();
  const policy = new FakePolicyEvaluator(store);
  let takeoverActive = true;
  let checks = 0;
  const browser = Object.assign(new FakeBrowserRuntime(store, policy), {
    hasActiveTakeover: () => {
      checks++;
      return takeoverActive;
    },
  });
  const stops: Array<{ stopBrowsers?: boolean; reason?: DaemonStopReason } | undefined> = [];
  const daemon = new DaemonServer({
    homeDir,
    host: "127.0.0.1",
    port: 0,
    store,
    policy,
    browser,
    enableRssWatchdog: true,
    rssWatchdogThresholdBytes: 1024 * 1024,
    rssWatchdogMinIdleDurationMs: 0,
    rssWatchdogIntervalMs: 50,
    getRssBytes: () => 2 * 1024 * 1024,
    onRequestStop: async (opts) => { stops.push(opts); },
  });
  try {
    await daemon.start();
    const firstCheckDeadline = Date.now() + 2_000;
    while (checks === 0 && Date.now() < firstCheckDeadline) await Bun.sleep(10);
    expect(checks).toBeGreaterThan(0);
    expect(stops).toEqual([]);

    takeoverActive = false;
    const triggerDeadline = Date.now() + 2_000;
    while (stops.length === 0 && Date.now() < triggerDeadline) await Bun.sleep(10);
    expect(stops).toEqual([{ reason: "watchdog", stopBrowsers: false }]);
  } finally {
    await daemon.stop();
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
});
