import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import path from "node:path";
import { daemonUpdateGuidance, IdleAutoUpdater } from "../../../src/server/idle-updater.ts";

describe("IdleAutoUpdater (PA-11 notify-only)", () => {
  test("never auto-installs even when autoInstall and isAutoInstallEnabled are true", async () => {
    let installCalls = 0;
    let restartCalls = 0;
    const warnings: string[] = [];

    const updater = new IdleAutoUpdater({
      currentVersion: "0.1.0-beta.16",
      autoInstall: true,
      isAutoInstallEnabled: () => true,
      installSource: "homebrew",
      isIdle: () => true,
      checkImpl: async () => ({
        currentVersion: "0.1.0-beta.16",
        latestVersion: "0.2.0",
        updateAvailable: true,
        source: "github",
        status: "update_available",
        releaseUrl: "https://github.com/kxnghans/HansOnHub/releases/tag/v0.2.0",
        upgradeCommands: ["npm i -g @hansonhub/cli@latest", "npx @hansonhub/cli@latest up"],
        installSource: "homebrew",
        updateCommand: "brew upgrade hansonhub",
        error: null,
      }),
      installImpl: async () => {
        installCalls += 1;
        return true;
      },
      onUpdateInstalled: () => {
        restartCalls += 1;
      },
      warnImpl: (msg) => warnings.push(msg),
    });

    expect(updater.getStatus().autoInstallEnabled).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("notify-only");

    const status = await updater.tick();
    expect(status.updateAvailable).toBe(true);
    expect(status.latestVersion).toBe("0.2.0");
    expect(status.autoInstallEnabled).toBe(false);
    expect(status.installedVersion).toBeNull();
    expect(status.releaseUrl).toBe("https://github.com/kxnghans/HansOnHub/releases/tag/v0.2.0");
    expect(status.updateCommand).toBe("brew upgrade hansonhub");
    expect(status.checkedAt).not.toBeNull();
    expect(installCalls).toBe(0);
    expect(restartCalls).toBe(0);

    updater.stop();
  });

  test("makes ZERO outbound update check calls in Guest Mode", async () => {
    let checkCalls = 0;

    const updater = new IdleAutoUpdater({
      currentVersion: "0.1.0-beta.16",
      isIdle: () => true,
      isGuestMode: () => true,
      checkImpl: async () => {
        checkCalls += 1;
        return {
          currentVersion: "0.1.0-beta.16",
          latestVersion: "0.2.0",
          updateAvailable: true,
          source: "npm",
          status: "update_available",
          releaseUrl: null,
          upgradeCommands: ["npm i -g @hansonhub/cli@latest", "npx @hansonhub/cli@latest up"],
          error: null,
        };
      },
    });

    const status = await updater.tick();
    expect(checkCalls).toBe(0);
    expect(status.updateAvailable).toBe(false);
    expect(status.checkedAt).toBeNull();
    expect(status.autoInstallEnabled).toBe(false);
    updater.stop();
  });

  test("skips checks while busy and resolves npm upgrade command when paired and idle", async () => {
    let idle = false;
    let checkCalls = 0;

    const updater = new IdleAutoUpdater({
      currentVersion: "0.1.0-beta.16",
      isIdle: () => idle,
      isGuestMode: () => false,
      installSource: "npm",
      checkImpl: async () => {
        checkCalls += 1;
        return {
          currentVersion: "0.1.0-beta.16",
          latestVersion: "0.1.1",
          updateAvailable: true,
          source: "npm",
          status: "update_available",
          releaseUrl: "https://www.npmjs.com/package/@hansonhub/cli/v/0.1.1",
          upgradeCommands: ["npm i -g @hansonhub/cli@latest", "npx @hansonhub/cli@latest up"],
          error: null,
        };
      },
    });

    await updater.tick();
    expect(checkCalls).toBe(0);

    idle = true;
    const status = await updater.tick();
    expect(checkCalls).toBe(1);
    expect(status.updateAvailable).toBe(true);
    expect(status.updateCommand).toBe("npm i -g @hansonhub/cli@beta");
    updater.stop();
  });

  test("idle-updater.ts contains no silent subprocess package installation logic", () => {
    const sourcePath = path.resolve(import.meta.dir, "../../../src/server/idle-updater.ts");
    const source = fs.readFileSync(sourcePath, "utf8");
    expect(source).not.toContain("child_process");
    expect(source).not.toContain("execFile");
    expect(source).not.toContain("spawn(");
    expect(source).not.toContain("defaultInstallLatest");
  });
});

test("Portal update guidance never reports a replacement or restart from a running daemon", () => {
  const check = {
    currentVersion: "0.1.0-beta.21", latestVersion: "0.1.0-beta.22", updateAvailable: true,
    status: "update_available" as const, source: "github" as const, releaseUrl: null, error: null,
    upgradeCommands: [],
  };
  for (const installSource of ["npm", "homebrew", "source"] as const) {
    const result = daemonUpdateGuidance({ ...check, installSource });
    expect(result).toMatchObject({ ok: true, status: "managed_externally", restarting: false });
    expect(result.updateCommand.length).toBeGreaterThan(0);
    expect(result.message).toContain(result.updateCommand);
  }
  expect(daemonUpdateGuidance({ ...check, installSource: "standalone" })).toMatchObject({
    ok: true, status: "managed_externally", restarting: false, updateCommand: "hansonhub update",
  });
  expect(daemonUpdateGuidance({ ...check, installSource: "standalone" }, { publicKeyPem: "" })).toMatchObject({
    ok: false, status: "verification_unavailable", restarting: false, updateCommand: "",
  });
  expect(daemonUpdateGuidance({ ...check, status: "offline" }).ok).toBe(false);
  expect(daemonUpdateGuidance({ ...check, status: "up_to_date", updateAvailable: false }).status).toBe("up_to_date");
});
