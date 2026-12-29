import fs from "node:fs";
import path from "node:path";
import { PlaywrightBrowserRuntime } from "./browser/index.ts";
import {
  HANSON_DEFAULT_HOST,
  getDbPath,
  parseRelayConfig,
  resolveHansonHome,
  resolveHansonPort,
  type IDaemonServer,
  type RelayConfig,
} from "./contracts/index.ts";
import { PolicyEvaluator, SqliteStateStore } from "./core/index.ts";
import { DaemonServer, type DaemonStopReason } from "./server/index.ts";

export interface LocalRuntimeBundle {
  readonly homeDir: string;
  readonly store: SqliteStateStore;
  readonly policy: PolicyEvaluator;
  readonly browser: PlaywrightBrowserRuntime;
  readonly relayConfig: RelayConfig | null;
  dispose(options?: { stopBrowsers?: boolean }): Promise<void>;
}

export interface LocalDaemonHandle {
  readonly daemon: IDaemonServer;
  readonly runtime: LocalRuntimeBundle;
  stop(options?: { stopBrowsers?: boolean; reason?: DaemonStopReason }): Promise<void>;
}

export interface CreateLocalRuntimeOptions {
  homeDir?: string;
  relayConfig?: RelayConfig | null;
}

export interface StartLocalDaemonOptions {
  homeDir?: string;
  host?: string;
  port?: number;
  adminToken?: string;
  relayConfig?: RelayConfig | null;
  installSignalHandlers?: boolean;
  onStopped?: (reason?: DaemonStopReason) => void;
  env?: NodeJS.ProcessEnv;
  enableRssWatchdog?: boolean;
  rssWatchdogThresholdBytes?: number;
  rssWatchdogMinIdleDurationMs?: number;
  rssWatchdogIntervalMs?: number;
  getRssBytes?: () => number;
  pruneIntervalMs?: number;
}

/**
 * Instantiate the local SQLite store, default-deny policy evaluator, and detached Chromium
 * runtime sharing one isolated home directory.
 */
export function createLocalRuntime(options: CreateLocalRuntimeOptions = {}): LocalRuntimeBundle {
  const homeDir = path.resolve(options.homeDir ?? resolveHansonHome());
  fs.mkdirSync(homeDir, { recursive: true });

  const relayConfig =
    options.relayConfig !== undefined ? options.relayConfig : parseRelayConfig(process.env);
  const store = new SqliteStateStore(getDbPath(homeDir));
  const policy = new PolicyEvaluator(store);
  const browser = new PlaywrightBrowserRuntime({ homeDir, policy, store });

  let disposed = false;

  const dispose = async (disposeOptions?: { stopBrowsers?: boolean }): Promise<void> => {
    if (disposed) {
      return;
    }
    disposed = true;

    try {
      if (disposeOptions?.stopBrowsers) {
        const activeIds = await browser.listActiveProfileIds();
        await Promise.all(activeIds.map((profileId) => browser.stopProfileBrowser(profileId)));
      } else {
        await browser.detachAll();
      }
    } finally {
      store.close();
    }
  };

  return {
    homeDir,
    store,
    policy,
    browser,
    relayConfig,
    dispose,
  };
}

/**
 * Boot the local loopback HansOnHub daemon and optionally wire SIGINT/SIGTERM handlers
 * that detach CDP clients cleanly without terminating operator Chromium sessions.
 */
export async function startLocalDaemon(
  options: StartLocalDaemonOptions = {}
): Promise<LocalDaemonHandle> {
  const runtime = createLocalRuntime({
    homeDir: options.homeDir,
    relayConfig: options.relayConfig,
  });
  const host = options.host ?? HANSON_DEFAULT_HOST;
  const port = options.port ?? resolveHansonPort();

  let stopPromise: Promise<void> | null = null;
  const cleanupSignals: Array<() => void> = [];

  const stop = async (stopOptions?: {
    stopBrowsers?: boolean;
    reason?: DaemonStopReason;
  }): Promise<void> => {
    if (stopPromise) {
      return stopPromise;
    }
    const reason: DaemonStopReason = stopOptions?.reason ?? "operator";
    stopPromise = (async () => {
      for (const removeListener of cleanupSignals) {
        removeListener();
      }
      cleanupSignals.length = 0;

      try {
        await daemon.stop({ stopBrowsers: stopOptions?.stopBrowsers ?? false, reason });
      } finally {
        runtime.store.close();
        options.onStopped?.(reason);
      }
    })();

    return stopPromise;
  };

  const daemon = new DaemonServer({
    homeDir: runtime.homeDir,
    host,
    port,
    store: runtime.store,
    policy: runtime.policy,
    browser: runtime.browser,
    adminToken: options.adminToken,
    relayConfig: runtime.relayConfig,
    env: options.env,
    enableRssWatchdog: options.enableRssWatchdog,
    rssWatchdogThresholdBytes: options.rssWatchdogThresholdBytes,
    rssWatchdogMinIdleDurationMs: options.rssWatchdogMinIdleDurationMs,
    rssWatchdogIntervalMs: options.rssWatchdogIntervalMs,
    getRssBytes: options.getRssBytes,
    pruneIntervalMs: options.pruneIntervalMs,
    onRequestStop: (stopOpts) => stop(stopOpts),
  });

  try {
    await daemon.start();
  } catch (err) {
    await runtime.dispose({ stopBrowsers: false }).catch(() => {});
    throw err;
  }

  if (options.installSignalHandlers) {
    const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM"];
    for (const signal of signals) {
      const handler = () => {
        void stop({ stopBrowsers: false, reason: "signal" }).finally(() => {
          process.exit(0);
        });
      };
      process.once(signal, handler);
      cleanupSignals.push(() => process.off(signal, handler));
    }
  }

  return {
    daemon,
    runtime,
    stop,
  };
}
