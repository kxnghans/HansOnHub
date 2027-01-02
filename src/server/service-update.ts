import fs from "node:fs";
import path from "node:path";
import { compareSemver, performUpdate, type UpdateCheckResult } from "../cli/update";
import { confirmServiceBoot, readRelease, releasePath, writeRelease } from "../cli/service-release";
import { checkChannelMetadata, commitChannelMetadata } from "./update-metadata";
import { updatePreflight } from "./update-preflight";

import type { DaemonUpdateRequest, ServiceUpdateSnapshot, UpdateChannel, UpdateEnvironment, UpdateServiceState } from "@hansonhub/contracts/relay-protocol";

/** Identity and registration facts the daemon resolves per home; every field is explicit, never parsed from a version. */
export interface ServiceUpdateIdentity {
  installationId?: string;
  deviceId?: string;
  environment: UpdateEnvironment;
  channel?: UpdateChannel;
  serviceState?: UpdateServiceState;
  canEnableManaged?: boolean;
  latestVersion?: string;
}

export const DEFAULT_RELAY_COMMIT_TIMEOUT_MS = 90_000;

export interface ServiceUpdateOptions {
  identity?: () => ServiceUpdateIdentity;
  preflight?: (home: string) => string | null;
  requiresRelayReconnect?: () => boolean;
  relayCommitTimeoutMs?: number;
  confirmBoot?: (home: string, version: string) => void;
}

type Dispatch = { updateId: string; target: string; expected: string; done?: boolean };
const dispatchFile = (home: string) => path.join(home, "service", "dispatch.json");
const receiptFile = (home: string) => path.join(home, "service", "receipt.json");

function readJson<T>(file: string): T | undefined {
  try { return JSON.parse(fs.readFileSync(file, "utf8")) as T; } catch { return; }
}
function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + "." + crypto.randomUUID();
  fs.writeFileSync(tmp, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  fs.renameSync(tmp, file);
}

function staleResult(check: UpdateCheckResult, message: string, status = "stale") {
  return {ok:false, status, currentVersion:check.currentVersion, latestVersion:check.latestVersion, installSource:"managed",
    updateCommand:"", restarting:false, message};
}

/** Revalidate explicit lane and installation identity before touching startup services or staging an update. */
export function validateUpdateIdentity(check: UpdateCheckResult, id: ServiceUpdateIdentity, req: DaemonUpdateRequest) {
  // Explicit lane facts, revalidated now: a snapshot the owner reviewed may be minutes old.
  if (req.installationId && req.installationId !== id.installationId) return staleResult(check, "That installation changed. Review updates again.");
  if (req.environment && req.environment !== id.environment) return staleResult(check, "That lane changed. Review updates again.");
  if (!id.channel || (req.channel && req.channel !== id.channel)) return staleResult(check, "Release channel could not be verified for this installation.", "unsupported");
  if (req.expectedVersion && req.expectedVersion !== check.currentVersion) return staleResult(check, "This installation was already updated. Review updates again.");
  return undefined;
}

export class ServiceUpdate {
  private state: ServiceUpdateSnapshot["updateState"] = "current";
  private target?: string;
  private blocker?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private relayWatchdog?: ReturnType<typeof setTimeout>;
  private localReadyVersion?: string;
  private relayConnected = false;
  private stopped = false;

  constructor(private readonly home: string, private readonly enabled: () => boolean,
    private readonly idle: () => boolean, private readonly restart: () => Promise<void>,
    private readonly install = performUpdate, private readonly options: ServiceUpdateOptions = {}) {
    if (!enabled()) return;
    this.target = readRelease(home).failed;
    if (this.target) this.state = "failed";
  }

  private clearRelayWatchdog() {
    if (this.relayWatchdog !== undefined) {
      clearTimeout(this.relayWatchdog);
      this.relayWatchdog = undefined;
    }
  }

  private commitBoot(version: string) {
    this.clearRelayWatchdog();
    this.localReadyVersion = undefined;
    (this.options.confirmBoot ?? confirmServiceBoot)(this.home, version);
    if (this.target === version) {
      this.target = undefined;
      this.state = "current";
      this.blocker = undefined;
    }
    const dispatch = readJson<Dispatch>(dispatchFile(this.home));
    if (dispatch && !dispatch.done && dispatch.target === version && this.enabled()) {
      writeJson(receiptFile(this.home), { updateId: dispatch.updateId, version });
      writeJson(dispatchFile(this.home), { ...dispatch, done: true });
    }
  }

  ready(version:string) {
    if (this.stopped) return;
    if (!this.options.requiresRelayReconnect?.() || this.relayConnected) {
      this.commitBoot(version);
      return;
    }
    // Cloud-paired node: keep the rollback binary and pending dispatch intact
    // until an authenticated Relay connection confirms this build works upstream.
    this.localReadyVersion = version;
    this.clearRelayWatchdog();
    const isUncommittedTrial = this.enabled() && readRelease(this.home).failed === version;
    if (!isUncommittedTrial) return;
    this.target = version;
    this.state = "restarting";
    this.blocker = undefined;
    const timeoutMs = Math.max(0, this.options.relayCommitTimeoutMs ?? DEFAULT_RELAY_COMMIT_TIMEOUT_MS);
    this.relayWatchdog = setTimeout(() => {
      void this.handleRelayReconnectTimeout(version);
    }, timeoutMs);
    this.relayWatchdog.unref?.();
  }

  confirmRelayConnected() {
    if (this.stopped) return;
    this.relayConnected = true;
    this.clearRelayWatchdog();
    if (this.localReadyVersion !== undefined) {
      this.commitBoot(this.localReadyVersion);
    }
  }

  private async handleRelayReconnectTimeout(version: string) {
    this.relayWatchdog = undefined;
    if (this.stopped || this.relayConnected || this.localReadyVersion !== version) return;
    // Never roll back an already-committed version starting offline.
    if (readRelease(this.home).failed !== version) return;
    this.localReadyVersion = undefined;
    this.state = "failed";
    this.target = version;
    this.blocker = "relay_reconnect_timeout";
    // Leave `failed: version` in active.json without calling confirmServiceBoot
    // or writing a receipt so nextServiceProgram rolls back to `current`.
    try {
      await this.restart();
    } catch {
      // Keep failed state and rollback manifest intact for the next supervisor launch.
    }
  }

  snapshot(activeTabs: number): ServiceUpdateSnapshot {
    const managed = this.enabled();
    const id = this.options.identity?.();
    const dispatch = readJson<Dispatch>(dispatchFile(this.home));
    const receipt = readJson<{ updateId?: string; version?: string }>(receiptFile(this.home));
    return {installMode:managed ? "managed" : "manual", canRemoteUpdate:managed && (!id || id.channel !== undefined),
      activeTabs, updateState:this.state, updateVersion:this.target,
      ...(id ? {installationId:id.installationId, deviceId:id.deviceId, environment:id.environment, channel:id.channel,
        serviceState:id.serviceState, canEnableManaged:id.canEnableManaged, latestVersion:id.latestVersion} : {}),
      ...(dispatch && !dispatch.done ? {updateId:dispatch.updateId} : {}),
      ...(receipt?.updateId && receipt.version ? {receipt:{updateId:receipt.updateId, version:receipt.version}} : {}),
      ...(this.blocker ? {blocker:this.blocker} : {})};
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.clearRelayWatchdog();
  }

  request(check: UpdateCheckResult, req: DaemonUpdateRequest = {}) {
    const {currentVersion,latestVersion} = check;
    const id = this.options.identity?.();
    if (id) {
      const invalid = validateUpdateIdentity(check, id, req);
      if (invalid) return invalid;
    }
    const previous = readJson<Dispatch>(dispatchFile(this.home));
    if (req.updateId && previous?.updateId === req.updateId) {
      // Same request again: report where it is, never queue a second attempt.
      return {ok:true, status:previous.done ? "current" : this.state, currentVersion, latestVersion:previous.target,
        installSource:"managed", updateCommand:"", restarting:this.state === "restarting", message:"Update already queued."};
    }
    const sameFamily = id ? (latestVersion?.includes("-beta.") === (id.channel === "beta")) : latestVersion?.includes("-beta.") === currentVersion.includes("-beta.");
    if (this.stopped || !this.enabled() || !latestVersion || !check.updateAvailable ||
        !/^\d+\.\d+\.\d+(?:-beta\.\d+)?$/.test(latestVersion) || !sameFamily ||
        compareSemver(latestVersion,currentVersion) <= 0) return;
    if (req.targetVersion && req.targetVersion !== latestVersion) return staleResult(check, "A newer release is available. Review updates again.");
    if (this.state === "current" || this.state === "failed") {
      this.target = latestVersion;
      this.state = "pending";
      this.blocker = undefined;
      if (req.updateId) writeJson(dispatchFile(this.home), {updateId:req.updateId, target:latestVersion, expected:currentVersion});
      this.timer = setTimeout(() => void this.stage(check,latestVersion,id?.channel), 100);
    }
    return {ok:true, status:this.state, currentVersion, latestVersion:this.target!, installSource:"managed",
      updateCommand:"", restarting:this.state === "restarting", message:"Update queued. Restart waits for idle."};
  }

  private fail(version: string, reason?: string) {
    this.state = "failed";
    this.blocker = reason;
    try { writeRelease(this.home,{current:readRelease(this.home).current, failed:version}); } catch { /* read-only disk */ }
  }

  private async stage(check: UpdateCheckResult, version: string, channel?: UpdateChannel) {
    try {
      if (!this.enabled()) return this.fail(version);
      const blocked = (this.options.preflight ?? updatePreflight)(this.home);
      if (blocked) return this.fail(version, blocked);
      this.state = "downloading";
      const current = readRelease(this.home).current;
      writeRelease(this.home,{current, failed:version});
      // The target is a fresh, inactive version. Never replace the running service or Bun.
      const result = await this.install({installSource:"standalone", currentVersion:check.currentVersion,
        checkedRelease:check, targetPath:releasePath(this.home,version), isDaemonRunning:() => false,
        ...(channel ? {acceptSums:(sums:Uint8Array) => checkChannelMetadata(this.home, sums, {version, channel}),
          onReplaced:(sums:Uint8Array) => commitChannelMetadata(this.home, sums)} : {})});
      if (!result.verified || !result.replaced || result.latestVersion !== version) return this.fail(version, result.error ?? undefined);
      const activate = async () => {
        try {
          if (this.stopped) return;
          if (!this.enabled()) return this.fail(version);
          if (!this.idle()) {
            this.state = "waiting";
            this.timer = setTimeout(() => void activate(), 3000);
            return;
          }
          this.state = "restarting";
          writeRelease(this.home,{current, pending:version});
          await this.restart();
        } catch { this.fail(version); }
      };
      await activate();
    } catch { this.fail(version); }
  }
}

const ID = /^[A-Za-z0-9_-]{8,64}$/;
const VERSION = /^\d+\.\d+\.\d+(?:-beta\.\d+)?$/;
const text = (value: unknown, pattern: RegExp) => typeof value === "string" && pattern.test(value) ? value : undefined;
const oneOf = <T extends string>(value: unknown, allowed: readonly T[]) => allowed.find((item) => item === value);

/** Strictly shape the relay payload; unknown fields are dropped and malformed ones become absent (fail closed). */
export function parseUpdateRequest(payload: Record<string, unknown> | undefined): DaemonUpdateRequest {
  return {
    targetVersion: text(payload?.targetVersion, VERSION),
    updateId: text(payload?.updateId, ID),
    installationId: text(payload?.installationId, /^[A-Za-z0-9_.-]{1,128}$/),
    environment: oneOf(payload?.environment, ["stable", "beta", "development"] as const),
    channel: oneOf(payload?.channel, ["stable", "beta"] as const),
    expectedVersion: text(payload?.expectedVersion, VERSION),
    enableManaged: payload?.enableManaged === true ? true : undefined,
  };
}
