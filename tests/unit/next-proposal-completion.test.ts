import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SqliteStateStore } from "../../src/core";
import { relayCompletion } from "../../src/core/recovery";
import { resolveControls, applyAgentActionsPreset, deriveAgentActionsPreset, type Controls } from "../../src/contracts/controls";
import { classifyInternalChromePolicy } from "../../src/browser/internal-page-hints";
import { configureInfisicalApiProvider } from "../../src/browser/credential-provider";
import type { KeychainBackend, KeychainSecretKey } from "../../src/core/config-store";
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
      securityConfig: "ask",
    });
    expect(
      deriveAgentActionsPreset({
        allowAgentsToAddSites: true,
        agentSecretsSignIn: "allow",
        systemManagement: "ask",
        securityConfig: "ask",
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
        targetSummary: null,
      });
      // Recovery stores only the operation, never a page-controlled selector.
      expect(JSON.stringify(store.recovery.state("work"))).not.toContain("#submit");
      expect(JSON.stringify(store.recovery.diagnostics("client-a", ["work"], "recovery", "2000-01-01", 1)))
        .not.toContain("#submit");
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

  test("Infisical Direct API requires native custody and never writes secrets to config", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "hh-infisical-api-"));
    tempDirs.push(home);
    const values = new Map<KeychainSecretKey, string>();
    const keychain: KeychainBackend = {
      kind: "windows_dpapi",
      getSecret: (key) => values.get(key) ?? null,
      setSecret: (key, value) => { values.set(key, value); },
      deleteSecret: (key) => values.delete(key),
    };
    const sentinel = "st.secret_token_never_in_json_123456";
    const input = {
      projectId: "11111111-1111-4111-8111-111111111111",
      environment: "dev",
      folder: "/browser",
      authMode: "token",
      token: sentinel,
    } as const;
    expect(() => configureInfisicalApiProvider(home, input, { ...keychain, kind: "file_0600_fallback" })).toThrow("OS Keychain");
    expect(values.size).toBe(0);
    expect(fs.readdirSync(home)).toEqual([]);
    expect(configureInfisicalApiProvider(home, input, keychain)).toEqual({ configured: true, authMode: "token", folder: "/browser" });
    const jsonPath = path.join(home, "credential-providers.json");
    const rawJson = fs.readFileSync(jsonPath, "utf8");
    expect(rawJson).not.toContain(sentinel);
    expect(rawJson).toContain('"kind": "infisical-api"');
    expect(values.get("infisicalApiToken")).toBe(sentinel);
    fs.writeFileSync(jsonPath, "{broken");
    expect(() => configureInfisicalApiProvider(home, { ...input, token: "replacement" }, keychain)).toThrow("invalid");
    expect(values.get("infisicalApiToken")).toBe(sentinel);
  });

  test("interrupted Infisical keychain writes restore the prior credential without surfacing provider output", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "hh-infisical-rollback-"));
    tempDirs.push(home);
    const values = new Map<KeychainSecretKey, string>([["infisicalClientId", "prior-client"]]);
    const keychain: KeychainBackend = {
      kind: "linux_secret_tool",
      getSecret: (key) => values.get(key) ?? null,
      setSecret(key, value) {
        values.set(key, value);
        if (key === "infisicalClientSecret") throw new Error("private-provider-output");
      },
      deleteSecret: (key) => values.delete(key),
    };
    expect(() => configureInfisicalApiProvider(home, {
      projectId: "11111111-1111-4111-8111-111111111111",
      environment: "dev",
      authMode: "universal_auth",
      clientId: "new-client",
      clientSecret: "new-sensitive-secret",
    }, keychain)).toThrow("was not configured");
    expect([...values]).toEqual([["infisicalClientId", "prior-client"]]);
    expect(fs.readdirSync(home)).toEqual([]);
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
