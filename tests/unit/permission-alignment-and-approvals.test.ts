import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaults, resolveControls } from "../../packages/contracts/src/resolve-controls";
import { SignInChallengeRegistry } from "../../src/browser/login/challenge-registry";
import { PlaywrightBrowserRuntime } from "../../src/browser/runtime";
import { PolicyEvaluator } from "../../src/core/policy";
import { SqliteStateStore } from "../../src/core/store";

function createTempHome(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "hansonhub-perm-align-"));
}

describe("Global permission alignment and approval registration", () => {
  test("preserves safe new-user defaults while aligning legacy agentSecretsSignIn configs with Portal fallback", () => {
    // New-user defaults stay at safe Ask posture.
    expect(defaults.systemManagement).toBe("ask");
    expect(defaults.agentSecretsSignIn).toBe("ask");
    expect(defaults.securityConfig).toBe("ask");

    // Legacy hub layer setting agentSecretsSignIn: "allow" without explicit systemManagement
    // resolves systemManagement: "allow" (matching Portal's agent-actions fallback).
    const legacyAllow = resolveControls({
      hub: { agentSecretsSignIn: "allow", allowAgentsToAddSites: true },
      node: {},
      profiles: {},
      advanced: [],
      grants: [],
    });
    expect(legacyAllow.systemManagement).toBe("allow");
    expect(legacyAllow.securityConfig).toBe("ask");

    // Explicit systemManagement always wins over agentSecretsSignIn.
    const explicitOverride = resolveControls({
      hub: { agentSecretsSignIn: "allow", systemManagement: "block" },
      node: {},
      profiles: {},
      advanced: [],
      grants: [],
    });
    expect(explicitOverride.systemManagement).toBe("block");
  });

  test("deduplicates pending auto_launch challenges per operation handle and keeps stop separate from restart", () => {
    const registry = new SignInChallengeRegistry();
    const first = registry.create({
      clientId: "cli_1",
      profileId: "default",
      origin: "https://localhost",
      kind: "auto_launch",
      accountHandle: "system:restart",
      promptText: "Approve restarting this browser profile",
    });
    const retry = registry.create({
      clientId: "cli_1",
      profileId: "default",
      origin: "https://localhost",
      kind: "auto_launch",
      accountHandle: "system:restart",
      promptText: "Approve restarting this browser profile",
    });
    expect(retry.challengeId).toBe(first.challengeId);
    expect(registry.listPending()).toHaveLength(1);
    // 10-minute window for auto_launch approvals.
    expect(retry.expiresAt - retry.createdAt).toBeGreaterThanOrEqual(9 * 60 * 1000);

    const stop = registry.create({
      clientId: "cli_1",
      profileId: "default",
      origin: "https://localhost",
      kind: "auto_launch",
      accountHandle: "system:stop",
      promptText: "Approve stopping this browser profile",
    });
    expect(stop.challengeId).not.toBe(first.challengeId);
    expect(registry.listPending()).toHaveLength(2);
  });

  test("restart_profile prompts with AUTO_LAUNCH_ASK_REQUIRED when autoLaunchBrowser is ask on a stopped profile", async () => {
    const home = createTempHome();
    const store = new SqliteStateStore(path.join(home, "state.db"));
    const policy = new PolicyEvaluator(store);
    const runtime = new PlaywrightBrowserRuntime({ homeDir: home, policy, store });
    try {
      const profile = store.createProfile({ name: "work", userDataDir: path.join(home, "profiles", "work") });
      const cur = store.controls.read();
      store.controls.save(cur.revision, {
        ...cur.controls,
        hub: { ...cur.controls.hub, systemManagement: "allow", autoLaunchBrowser: "ask" },
      });

      let caught: { code?: string; details?: { reasonCode?: string; challengeId?: string } } | null = null;
      try {
        await runtime.restartProfileForClient("client-a", profile.id, { mode: "restart" });
      } catch (err) {
        caught = err as { code?: string; details?: { reasonCode?: string; challengeId?: string } };
      }
      expect(caught?.code).toBe("APPROVAL_REQUIRED");
      expect(caught?.details?.reasonCode).toBe("AUTO_LAUNCH_ASK_REQUIRED");
      expect(caught?.details?.challengeId).toBeTruthy();
    } finally {
      await runtime.detachAll();
      store.close();
    }
  });

  test("tryGrantAgentSite grants allow when Agent Actions preset is allow and write is enabled, and ask by default", () => {
    const home = createTempHome();
    const store = new SqliteStateStore(path.join(home, "state.db"));
    try {
      const { client } = store.createClient("agent-test");
      const profile = store.createProfile({ name: "work", userDataDir: path.join(home, "profiles", "work") });
      const cur = store.controls.read();
      const until = new Date(Date.now() + 3_600_000).toISOString();

      // Default ask preset grants interactMode: "approve".
      store.controls.save(cur.revision, {
        ...cur.controls,
        hub: { ...cur.controls.hub, read: true, write: true, allowAgentsToAddSites: true },
        grants: [{ clientId: client.id, profileId: profile.id, until, remaining: 5 }],
      });
      const askGrant = store.tryGrantAgentSite(client.id, profile.id, "https://example.com");
      expect(askGrant?.interactMode).toBe("approve");

      // Explicit Agent Actions: allow grants interactMode: "allow".
      const next = store.controls.read();
      store.controls.save(next.revision, {
        ...next.controls,
        hub: {
          ...next.controls.hub,
          agentActionsPreset: "allow",
          allowAgentsToAddSites: true,
          agentSecretsSignIn: "allow",
          systemManagement: "allow",
          securityConfig: "ask",
        },
      });
      const allowGrant = store.tryGrantAgentSite(client.id, profile.id, "https://stripe.com");
      expect(allowGrant?.interactMode).toBe("allow");
    } finally {
      store.close();
    }
  });
});
