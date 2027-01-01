import type { StartLocalDaemonOptions } from "../../bootstrap.ts";
import type { CliInvocation } from "../../contracts/index.ts";
import type { HansonAdminClient } from "../client.ts";
import type { LoginDeviceAuthInfo } from "../login.ts";

export const DEFAULT_GUEST_PROFILE_ID = "default";
export const DEFAULT_GUEST_PROFILE_NAME = "Default Guest Profile";
export const DEFAULT_GUEST_CLIENT_NAME = "local-guest-client";
export const DAEMON_BOOT_POLL_MS = 150;
export const DAEMON_BOOT_TIMEOUT_MS = 10_000;

export interface CliExecutionContext {
  homeDir?: string;
  stdout?: (line: string) => void;
  stderr?: (line: string) => void;
  env?: NodeJS.ProcessEnv;
  userHome?: string;
  platform?: NodeJS.Platform;
  fetchImpl?: typeof fetch;
  cliInvocation?: CliInvocation;
  openBrowser?: (url: string) => void;
  onLoginDeviceCode?: (info: LoginDeviceAuthInfo) => void;
  sleepImpl?: (ms: number) => Promise<void>;
  nowImpl?: () => number;
  promptQuestion?: (question: string) => Promise<string>;
  detectTailscaleHostFn?: () => string | null;
  daemonOptions?: Pick<
    StartLocalDaemonOptions,
    | "enableRssWatchdog"
    | "rssWatchdogThresholdBytes"
    | "rssWatchdogMinIdleDurationMs"
    | "rssWatchdogIntervalMs"
    | "getRssBytes"
    | "pruneIntervalMs"
  >;
  onWatchdogRespawn?: (params: {
    port: number;
    homeDir: string;
    env: NodeJS.ProcessEnv;
  }) => Promise<void>;
}

export interface CliRuntimeDeps {
  homeDir: string;
  env: NodeJS.ProcessEnv;
  writeOut: (line: string) => void;
  resolvePort: (explicit?: number) => number;
  createClient: (port?: number) => HansonAdminClient;
  context: CliExecutionContext;
}
