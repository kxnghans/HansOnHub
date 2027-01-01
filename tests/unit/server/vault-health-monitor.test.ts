import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { verifyVaultHealth } from "../../../src/browser/credential-provider";
import type { DetectedVaultSummary } from "../../../src/contracts";
import { sanitizeVaultHealthSummaries } from "../../../src/cloud/sanitizer";
import { VaultHealthMonitor } from "../../../src/server/vault-health-monitor";

const entry = (id: string, custom = false): DetectedVaultSummary => ({
  id, label: id, installed: true, state: "ready", configured: true, custom,
});

describe("local vault health", () => {
  test("probes fixed methods only, maps state and never emits raw provider fields", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "vault-health-"));
    try {
      const paths = ["bw", "local-custom", "op"].map((name) => path.join(root, name));
      for (const executable of paths) writeFileSync(executable, "", { mode: 0o700 });
      const cli = (executable: string, healthArgs?: string[]) => ({
        kind: "cli", executable, args: ["never-resolve", "$key"], valuePath: [], ...(healthArgs ? { healthArgs } : {}),
      });
      const pathArgs = [cli(paths[0]!, ["do-not-use"]), cli(paths[1]!, ["health"]), cli(paths[2]!)];
      writeFileSync(path.join(root, "credential-providers.json"), JSON.stringify({
        providers: { bitwarden: pathArgs[0], custom: pathArgs[1], "1password": pathArgs[2] }, logins: [],
      }));
      const calls: string[][] = [];
      const results = await verifyVaultHealth(root, [entry("bitwarden"), entry("custom", true), entry("1password")],
        async (source, args) => {
          calls.push([...args]);
          return source.executable === paths[0]
            ? '{"status":"locked","userEmail":"never-forward@example.test"}'
            : '{"status":"verified","unexpected":"never-forward"}';
        });
      expect(calls).toEqual([["status"], ["health"], ["whoami", "--format=json"]]);
      // Verified ready vaults rank ahead of unverified/locked vaults in Beta.3.
      expect(results.map((r) => [r.id, r.verification])).toEqual([
        ["1password", "verified"],
        ["custom", "unverified"],
        ["bitwarden", "locked"],
      ]);
      expect(results.find((r) => r.id === "bitwarden")?.state).toBe("locked");
      expect(JSON.stringify(results)).not.toContain("never-forward");
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("verification after setup waits for an older probe and does not publish stale success", async () => {
    let count = 0;
    const base = entry("bitwarden");
    const monitor = new VaultHealthMonitor("/fake", () => [base], async () => {
      count++;
      return [{ ...base, verification: count === 1 ? "locked" : "verified" }];
    });
    try {
      monitor.start();
      await monitor.refreshAfterChange();
      expect(count).toBe(2);
      expect(monitor.snapshot()[0]?.verification).toBe("verified");
      expect(sanitizeVaultHealthSummaries([{ ...base, verification: "unverified" }])?.[0]?.state).toBe("needs_setup");
    } finally { monitor.stop(); }
  });

  test("coalesces polling; expiry and stop invalidate cached success", async () => {
    let now = 100_000;
    let checkCount = 0;
    type Finish = (value: DetectedVaultSummary[]) => void;
    let finish: Finish | undefined;
    const monitor = new VaultHealthMonitor("/fake", () => [entry("bitwarden")], (_, rows) => {
      checkCount += 1;
      return new Promise<DetectedVaultSummary[]>((resolve) => {
        finish = (results) => resolve(results.length > 0 ? results : [...rows]);
      });
    }, () => now);
    try {
      monitor.start();
      const first = monitor.refresh();
      expect(monitor.refresh()).toBe(first);
      await Promise.resolve();
      expect(checkCount).toBe(1);
      finish?.([{ ...entry("bitwarden"), verification: "verified" }]);
      await first;
      expect(monitor.snapshot()[0]?.verification).toBe("verified");
      now += 120_000;
      expect(monitor.snapshot()[0]?.verification).toBe("unverified");
      const pending = monitor.refresh();
      await Promise.resolve();
      monitor.stop();
      finish?.([{ ...entry("bitwarden"), verification: "verified" }]);
      await pending;
      expect(monitor.snapshot()).toEqual([]);
    } finally { monitor.stop(); }
  });

  test("verifies built-in Infisical CLI session status without leaking profile details", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "vault-health-inf-"));
    try {
      const exe = path.join(root, process.platform === "win32" ? "infisical.exe" : "infisical");
      writeFileSync(exe, "", { mode: 0o700 });
      writeFileSync(path.join(root, "credential-providers.json"), JSON.stringify({
        providers: {
          infisical: {
            kind: "cli",
            executable: exe,
            args: ["secrets", "get", "$key", "--plain", "--expand=false", "--silent"],
            healthArgs: ["do-not-use"],
            valuePath: [],
          },
        },
        infisicalScope: {
          projectId: "11111111-1111-4111-8111-111111111111",
          environment: "dev",
          folder: "/browser",
        },
        logins: [],
      }));

      const calls: string[][] = [];
      const activeTable = [
        "CURRENT  NAME           EMAIL               ORG    SESSION  DOMAIN",
        "         old@test.dev   old@test.dev        OrgA   expired  https://app.infisical.com",
        "*        live@test.dev  live@test.dev       OrgB   active   https://app.infisical.com",
      ].join("\n");
      const activeRes = await verifyVaultHealth(root, [entry("infisical")], async (_src, args) => {
        calls.push([...args]);
        return activeTable;
      });
      expect(calls).toEqual([["profile", "list", "--silent"]]);
      expect(activeRes[0]?.verification).toBe("verified");
      expect(JSON.stringify(activeRes)).not.toContain("live@test.dev");

      const [unscoped] = await verifyVaultHealth(root, [{ ...entry("infisical"), configured: false }], async () => activeTable);
      expect(unscoped).toMatchObject({ verification: "verified", state: "needs_setup", configured: false });
      expect(JSON.stringify(unscoped)).not.toContain("live@test.dev");
      const expiredTable = "*  active@test.dev  live@test.dev  OrgB  expired  https://app.infisical.com";
      const expiredRes = await verifyVaultHealth(root, [entry("infisical")], async () => expiredTable);
      expect(expiredRes[0]?.verification).toBe("locked");
      expect(expiredRes[0]?.state).toBe("locked");

      // Newer Infisical CLI builds append trailing columns (e.g. "-") after the domain URL.
      const trailingActive = "CURRENT  PROFILE  EMAIL  ORG  STATUS  DOMAIN  NOTES\n*  user@test.dev  user@test.dev  OrgA  active  https://app.infisical.com  -";
      const [trailingActiveRes] = await verifyVaultHealth(root, [entry("infisical")], async () => trailingActive);
      expect(trailingActiveRes).toMatchObject({ verification: "verified", state: "ready" });
      const trailingExpired = "*  active  user@test.dev  OrgB  expired  https://app.infisical.com  -";
      const [trailingExpiredRes] = await verifyVaultHealth(root, [entry("infisical")], async () => trailingExpired);
      expect(trailingExpiredRes).toMatchObject({ verification: "locked", state: "locked" });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("verifies KeePassXC executable and database path without prompting for a password", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "hh-keepassxc-health-"));
    try {
      const exe = path.join(root, "keepassxc-cli");
      const db = path.join(root, "vault.kdbx");
      writeFileSync(exe, "#!/bin/sh\n", { mode: 0o700 });
      writeFileSync(path.join(root, "credential-providers.json"), JSON.stringify({
        providers: { keepassxc: { kind: "cli", executable: exe, args: ["show", "-a", "Password", "--quiet", db, "$key"], valuePath: [] } },
        logins: [],
      }));
      const [missingDb] = await verifyVaultHealth(root, [entry("keepassxc")], async () => {
        throw new Error("should not invoke keepassxc-cli interactively");
      });
      expect(missingDb).toMatchObject({ verification: "disconnected", state: "needs_setup", diagnostic: "runtime_error" });

      writeFileSync(db, "synthetic-kdbx");
      const [presentDb] = await verifyVaultHealth(root, [entry("keepassxc")], async () => {
        throw new Error("should not invoke keepassxc-cli interactively");
      });
      expect(presentDb).toMatchObject({ verification: "unverified", state: "ready", configured: true });
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  test("skips verify() when inspect() finds zero installed/configured vault providers", async () => {
    let verifyCalls = 0;
    const monitor = new VaultHealthMonitor(
      "/fake",
      () => [],
      async () => {
        verifyCalls += 1;
        return [];
      },
    );
    try {
      monitor.start();
      await monitor.refresh();
      expect(verifyCalls).toBe(0);
      expect(monitor.snapshot()).toEqual([]);
    } finally {
      monitor.stop();
    }
  });
});
