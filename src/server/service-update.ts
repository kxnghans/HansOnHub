import { compareSemver, performUpdate, type UpdateCheckResult } from "../cli/update";
import { confirmServiceBoot, readRelease, releasePath, writeRelease } from "../cli/service-release";

import type { ServiceUpdateSnapshot } from "@hansonhub/contracts/relay-protocol";
export class ServiceUpdate {
  private state: ServiceUpdateSnapshot["updateState"] = "current";
  private target?: string;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;

  constructor(private readonly home: string, private readonly enabled: () => boolean,
    private readonly idle: () => boolean, private readonly restart: () => Promise<void>,
    private readonly install = performUpdate) {
    if (!enabled()) return;
    this.target = readRelease(home).failed;
    if (this.target) this.state = "failed";
  }

  ready(version:string) {
    confirmServiceBoot(this.home, version);
    if (this.target === version) { this.target = undefined; this.state = "current"; }
  }

  snapshot(activeTabs: number): ServiceUpdateSnapshot {
    const managed = this.enabled();
    return {installMode:managed ? "managed" : "manual", canRemoteUpdate:managed, activeTabs,
      updateState:this.state, updateVersion:this.target};
  }

  stop() { this.stopped = true; clearTimeout(this.timer); }

  request(check: UpdateCheckResult) {
    const {currentVersion,latestVersion} = check;
    if (this.stopped || !this.enabled() || !latestVersion || !check.updateAvailable ||
        !/^\d+\.\d+\.\d+(?:-beta\.\d+)?$/.test(latestVersion) ||
        latestVersion.includes("-beta.") !== currentVersion.includes("-beta.") ||
        compareSemver(latestVersion,currentVersion) <= 0) return;
    if (this.state === "current" || this.state === "failed") {
      this.target = latestVersion;
      this.state = "pending";
      this.timer = setTimeout(() => void this.stage(check,latestVersion), 100);
    }
    return {ok:true, status:this.state, currentVersion, latestVersion:this.target!, installSource:"managed",
      updateCommand:"", restarting:this.state === "restarting", message:"Update queued. Restart waits for idle."};
  }

  private fail(version: string) {
    this.state = "failed";
    try { writeRelease(this.home,{current:readRelease(this.home).current, failed:version}); } catch { /* read-only disk */ }
  }

  private async stage(check: UpdateCheckResult, version: string) {
    try {
      if (!this.enabled()) return this.fail(version);
      this.state = "downloading";
      const current = readRelease(this.home).current;
      writeRelease(this.home,{current, failed:version});
      // The target is a fresh, inactive version. Never replace the running service or Bun.
      const result = await this.install({installSource:"standalone", currentVersion:check.currentVersion,
        checkedRelease:check, targetPath:releasePath(this.home,version), isDaemonRunning:() => false});
      if (!result.verified || !result.replaced || result.latestVersion !== version) return this.fail(version);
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
