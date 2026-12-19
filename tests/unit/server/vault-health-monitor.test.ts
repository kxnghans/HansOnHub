import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { verifyVaultHealth } from "../../../src/browser/credential-provider";
import type { DetectedVaultSummary } from "../../../src/contracts";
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
      expect(calls).toEqual([["status"], ["health"]]);
      expect(results.map((r) => r.verification)).toEqual(["locked", "unverified", "unverified"]);
      expect(results[0]?.state).toBe("locked");
      expect(JSON.stringify(results)).not.toContain("never-forward");
    } finally { rmSync(root, { recursive: true, force: true }); }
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
});
