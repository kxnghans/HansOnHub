import fs from "node:fs";
import path from "node:path";
import type { spawnSync } from "node:child_process";
import type { DaemonUpdateRequest, UpdateServiceState } from "@hansonhub/contracts/relay-protocol";
import { resolveHansonHome } from "../contracts/paths";
import { inspectManagedNpmSource, managedNpmServiceOptedOut, stageManagedNpmProgram } from "../cli/managed-npm";
import { installOsService, loginServiceState, type ServiceInstallOptions } from "../cli/service";

const INTENT_TTL_MS = 60 * 60 * 1000;
const intentFile = (home: string) => path.join(home, "service", "enable-intent.json");
const SUPPORTED = new Set<NodeJS.Platform>(["darwin", "linux", "win32"]);

export interface StartupFacts { state: UpdateServiceState; canEnable: boolean }

/**
 * Truthful login-service state for exactly this home. `opted_out` is never offered for re-enabling:
 * only the owner at the device (`hansonhub service install`) can reverse it.
 */
export function startupFacts(home: string, port: number, version: string, deps: { platform?: NodeJS.Platform; spawnImpl?: typeof spawnSync; source?: unknown; userHome?: string } = {}): StartupFacts {
  const platform = deps.platform ?? process.platform;
  if (!SUPPORTED.has(platform)) return { state: "unsupported", canEnable: false };
  if (managedNpmServiceOptedOut(home)) return { state: "opted_out", canEnable: false };
  const options: ServiceInstallOptions = { homeDir: home, port, platform, spawnImpl: deps.spawnImpl, userHome: deps.userHome };
  if (loginServiceState(options) === "installed") return { state: "registered", canEnable: false };
  const source = "source" in deps ? deps.source : inspectManagedNpmSource(version);
  return { state: source ? "missing" : "unsupported", canEnable: Boolean(source) };
}

export interface EnableIntent { updateId: string; target: string; expected: string; installationId?: string; environment?: string; channel?: string; expires: number }

export function readEnableIntent(home: string, now = Date.now()): EnableIntent | undefined {
  try {
    const intent = JSON.parse(fs.readFileSync(intentFile(home), "utf8")) as EnableIntent;
    if (intent.expires > now && typeof intent.updateId === "string") return intent;
  } catch { /* none */ }
  clearEnableIntent(home);
}
export function clearEnableIntent(home: string) { fs.rmSync(intentFile(home), { force: true }); }

/**
 * Reviewed "enable managed startup + update": registers this daemon's own lane-scoped service,
 * records the reviewed target, and lets the caller restart into the supervised service. Refuses
 * opted-out, already-registered, foreign or unsupported hosts and never touches another home.
 */
export function enableManagedStartup(input: { home: string; port: number; version: string; request: DaemonUpdateRequest; restart: () => Promise<void>; whenIdle: () => Promise<void>; now?: number; platform?: NodeJS.Platform; spawnImpl?: typeof spawnSync; source?: ReturnType<typeof inspectManagedNpmSource>; userHome?: string }) {
  const { home, port, version, request } = input;
  const facts = startupFacts(home, port, version, { platform: input.platform, spawnImpl: input.spawnImpl, userHome: input.userHome, ...("source" in input ? { source: input.source } : {}) });
  const deny = (status: string, message: string) => ({ ok: false, status, message });
  if (!request.updateId || !request.targetVersion || !request.expectedVersion) return deny("stale", "Review updates again.");
  if (request.expectedVersion !== version) return deny("stale", "This installation was already updated. Review updates again.");
  if (facts.state === "opted_out") return deny("opted_out", "Startup at login was turned off on this device. Re-enable it there first.");
  if (facts.state === "registered") return deny("stale", "Startup at login is already on. Review updates again.");
  if (!facts.canEnable) return deny("unsupported", "This install can't register its own login service. Use the setup command on the device.");
  const source = "source" in input ? input.source : inspectManagedNpmSource(version);
  if (!source) return deny("unsupported", "This install can't register its own login service. Use the setup command on the device.");
  const isolated = path.resolve(home) !== resolveHansonHome({ ...process.env, HANSONHUB_HOME: undefined });
  const intent: EnableIntent = { updateId: request.updateId, target: request.targetVersion, expected: version,
    installationId: request.installationId, environment: request.environment, channel: request.channel, expires: (input.now ?? Date.now()) + INTENT_TTL_MS };
  // Register only once the device is idle, right before the restart that hands over to the service.
  void (async () => {
    try {
      await input.whenIdle();
      const program = stageManagedNpmProgram(home, source);
      fs.mkdirSync(path.dirname(intentFile(home)), { recursive: true, mode: 0o700 });
      fs.writeFileSync(intentFile(home), JSON.stringify(intent), { mode: 0o600 });
      const result = installOsService({ homeDir: home, port, ...program, isolated, start: false, platform: input.platform, spawnImpl: input.spawnImpl, userHome: input.userHome });
      if (!result.installed) return clearEnableIntent(home);
      await input.restart();
    } catch { clearEnableIntent(home); }
  })();
  return { ok: true, status: "waiting", message: "Startup at login will turn on when the device is idle, then the update follows." };
}
