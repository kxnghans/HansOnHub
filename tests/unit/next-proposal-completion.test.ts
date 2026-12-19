import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SqliteStateStore } from "../../src/core";
import { relayCompletion } from "../../src/core/recovery";
import { resolveControls, applyAgentActionsPreset, deriveAgentActionsPreset, type Controls } from "../../src/contracts/controls";
import { classifyInternalChromePolicy } from "../../src/browser/internal-page-hints";
import { configureInfisicalApiProvider, inspectVaultHealth } from "../../src/browser/credential-provider";
import { IdleRssWatchdog } from "../../src/server/watchdog";

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("Next Proposal completion invariants", () => {
  test("unified Agent Actions preset governs all 4 sub-controls and autoUpdate stays Global -> Device", () => {
    const base: Controls = {
      hub: { autoUpdate: true },
      node: {},
      profiles: { work: { autoUpdate: false } },
      advanced: [],
      grants: [],
    };
    const resolved = resolveControls(base, "work");
    // Profile layer must not override daemon-level autoUpdate.
    expect(resolved.autoUpdate).toBe(true);
    expect(resolved.agentActionsPreset).toBe("ask");

    const allowedHub = applyAgentActionsPreset({}, "allow");
    expect(allowedHub).toMatchObject({
      agentActionsPreset: "allow",
      allowAgentsToAddSites: true,
      agentSecretsSignIn: "allow",
      systemManagement: "allow",
      securityConfig: "allow",
    });
    expect(
      deriveAgentActionsPreset({
        allowAgentsToAddSites: true,
        agentSecretsSignIn: "allow",
        systemManagement: "ask",
        securityConfig: "allow",
      }),
    ).toBe("custom");
  });

  test("same-owner UNKNOWN_OUTCOME is advisory while cross-client and operator pause remain enforced", () => {
    const store = new SqliteStateStore(":memory:");
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "work" });
      const op1 = store.recovery.begin("work", "client-a", "https://example.org", {
        action: "click",
        targetSummary: "click(#submit)",
      });
      relayCompletion.run([], () => store.recovery.finish("work", op1));
      const advisory = store.recovery.advisory("work");
      expect(advisory).toMatchObject({
        operationId: op1,
        origin: "https://example.org",
        action: "click",
        targetSummary: "click(#submit)",
      });
      // Cross-client stomping stays blocked.
      expect(() => store.recovery.begin("work", "client-b", "https://example.org")).toThrow();
      // Same owner can proceed after inspecting live page state (no hard profile freeze).
      const op2 = store.recovery.begin("work", "client-a", "https://example.org", { action: "click" });
      store.recovery.finish("work", op2);
      expect(store.recovery.advisory("work")).toBeNull();
    } finally {
      store.close();
    }
  });

  test("separates locked sensitive internal Chrome pages from policy-gated onboarding/error pages", () => {
    expect(classifyInternalChromePolicy("chrome://password-manager")).toBe("locked_sensitive");
    expect(classifyInternalChromePolicy("chrome://settings/passwords")).toBe("locked_sensitive");
    expect(classifyInternalChromePolicy("chrome://settings/security")).toBe("locked_sensitive");
    expect(classifyInternalChromePolicy("chrome://flags")).toBe("locked_sensitive");
    expect(classifyInternalChromePolicy("chrome://extensions")).toBe("locked_sensitive");
    expect(classifyInternalChromePolicy("chrome://intro")).toBe("non_sensitive");
    expect(classifyInternalChromePolicy("chrome://whats-new")).toBe("non_sensitive");
    expect(classifyInternalChromePolicy("chrome://downloads")).toBe("non_sensitive");
    expect(classifyInternalChromePolicy("chrome-error://chromewebdata")).toBe("non_sensitive");
  });

  test("Infisical Direct API config stores secret outside JSON and reports ready health", () => {
    const prevKeychainMode = process.env.HANSONHUB_KEYCHAIN_MODE;
    process.env.HANSONHUB_KEYCHAIN_MODE = "file";
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "hh-infisical-api-"));
    tempDirs.push(home);
    try {
      const sentinel = "st.secret_token_never_in_json_123456";
      const res = configureInfisicalApiProvider(home, {
        projectId: "11111111-1111-4111-8111-111111111111",
        environment: "dev",
        folder: "/browser",
        authMode: "token",
        token: sentinel,
      });
      expect(res).toEqual({ configured: true, authMode: "token", folder: "/browser" });
      const rawJson = fs.readFileSync(path.join(home, "credential-providers.json"), "utf8");
      expect(rawJson).not.toContain(sentinel);
      expect(rawJson).toContain('"kind": "infisical-api"');
      const health = inspectVaultHealth(home).find((v) => v.id === "infisical");
      expect(health?.installed).toBe(true);
      expect(health?.state).toBe("ready");
    } finally {
      if (prevKeychainMode === undefined) delete process.env.HANSONHUB_KEYCHAIN_MODE;
      else process.env.HANSONHUB_KEYCHAIN_MODE = prevKeychainMode;
    }
  });

  test("idle RSS watchdog runs idle GC before triggering recycle and skips restart if RSS recovers", async () => {
    let rss = 260 * 1024 * 1024;
    let gcCalls = 0;
    let triggered = 0;
    const watchdog = new IdleRssWatchdog({
      thresholdBytes: 250 * 1024 * 1024,
      getRssBytes: () => rss,
      runIdleGc: () => {
        gcCalls += 1;
        rss = 140 * 1024 * 1024;
      },
      isIdle: () => true,
      onTrigger: () => {
        triggered += 1;
      },
    });
    expect(await watchdog.checkOnce()).toBe(false);
    expect(gcCalls).toBe(1);
    expect(triggered).toBe(0);
  });
});
