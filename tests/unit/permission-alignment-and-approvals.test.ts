import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defaults, resolveControls } from "../../packages/contracts/src/resolve-controls";
import { agentActionsPreset } from "../../portal/src/utils/agent-actions";
import { SignInChallengeRegistry } from "../../src/browser/login/challenge-registry";
import { PlaywrightBrowserRuntime } from "../../src/browser/runtime";
import { PolicyEvaluator } from "../../src/core/policy";
import { SqliteStateStore } from "../../src/core/store";

function createTempHome(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "hansonhub-perm-align-"));
}

describe("Global permission alignment and approval registration", () => {
  test("preserves strict scope isolation between agentSecretsSignIn and systemManagement in daemon and Portal", () => {
    expect(defaults.systemManagement).toBe("ask");
    expect(defaults.agentSecretsSignIn).toBe("ask");
    expect(defaults.securityConfig).toBe("ask");

    // Child overriding only agentSecretsSignIn must NEVER escalate parent systemManagement: "block".
    const blockedParent = resolveControls(
      {
        hub: { systemManagement: "block" },
        node: { agentSecretsSignIn: "allow" },
        profiles: {},
        advanced: [],
        grants: [],
      },
      { profileId: "default" },
    );
    expect(blockedParent.agentSecretsSignIn).toBe("allow");
    expect(blockedParent.systemManagement).toBe("block");

    // Portal agentActionsPreset must NOT falsely display "allow" when systemManagement is unset (defaults to "ask").
    expect(
      agentActionsPreset({
        allowAgentsToAddSites: true,
        agentSecretsSignIn: "allow",
      }),
    ).toBe("custom");

    // Explicit Agent Actions: allow sets systemManagement: "allow" cleanly.
    const explicitAllow = resolveControls({
      hub: { agentActionsPreset: "allow" },
      node: {},
      profiles: {},
      advanced: [],
      grants: [],
    });
    expect(explicitAllow.systemManagement).toBe("allow");
    expect(explicitAllow.securityConfig).toBe("ask");
    expect(agentActionsPreset(explicitAllow)).toBe("allow");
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

  test("restart_profile on stopped profile avoids approval ping-pong when both autoLaunchBrowser and systemManagement are ask", async () => {
    const home = createTempHome();
    const store = new SqliteStateStore(path.join(home, "state.db"));
    const policy = new PolicyEvaluator(store);
    const runtime = new PlaywrightBrowserRuntime({ homeDir: home, policy, store });
    try {
      const profile = store.createProfile({ name: "work", userDataDir: path.join(home, "profiles", "work") });
      const cur = store.controls.read();
      store.controls.save(cur.revision, {
        ...cur.controls,
        hub: { ...cur.controls.hub, systemManagement: "ask", autoLaunchBrowser: "ask", runInBackground: "auto" },
      });

      // 1. First call requests system:launch approval.
      let launchChallengeId = "";
      try {
        await runtime.restartProfileForClient("client-a", profile.id, { mode: "restart" });
      } catch (err) {
        const e = err as { code?: string; details?: { reasonCode?: string; challengeId?: string } };
        expect(e.code).toBe("APPROVAL_REQUIRED");
        expect(e.details?.reasonCode).toBe("AUTO_LAUNCH_ASK_REQUIRED");
        launchChallengeId = String(e.details?.challengeId ?? "");
      }
      expect(launchChallengeId).toBeTruthy();

      // Approve system:launch.
      expect((await runtime.respondAuthChallenge(launchChallengeId, { action: "approve" })).ok).toBe(true);

      // 2. Second call must request system:restart WITHOUT consuming/burning system:launch!
      let restartChallengeId = "";
      try {
        await runtime.restartProfileForClient("client-a", profile.id, { mode: "restart" });
      } catch (err) {
        const e = err as { code?: string; details?: { reasonCode?: string; challengeId?: string } };
        expect(e.code).toBe("APPROVAL_REQUIRED");
        expect(e.details?.reasonCode).toBe("SYSTEM_MANAGEMENT_ASK_REQUIRED");
        restartChallengeId = String(e.details?.challengeId ?? "");
      }
      expect(restartChallengeId).toBeTruthy();

      // Verify system:launch is STILL approved (not prematurely consumed).
      const stillApproved = (runtime as unknown as {
        authChallenges: SignInChallengeRegistry;
      }).authChallenges.findApproved({
        clientId: "client-a",
        profileId: profile.id,
        kind: "auto_launch",
        origin: "https://localhost",
        expectedHandle: "system:launch",
      });
      expect(stillApproved?.challengeId).toBe(launchChallengeId);

      // Also verify runInBackground="on" rejects headed BEFORE consuming system:launch.
      const nextCtrl = store.controls.read();
      store.controls.save(nextCtrl.revision, {
        ...nextCtrl.controls,
        hub: { ...nextCtrl.controls.hub, runInBackground: "on" },
      });
      let forbiddenCode = "";
      try {
        await runtime.restartProfileForClient("client-a", profile.id, { mode: "headed" });
      } catch (err) {
        forbiddenCode = String((err as { code?: string }).code ?? "");
      }
      expect(forbiddenCode).toBe("FORBIDDEN");
      const stillApprovedAfterForbidden = (runtime as unknown as {
        authChallenges: SignInChallengeRegistry;
      }).authChallenges.findApproved({
        clientId: "client-a",
        profileId: profile.id,
        kind: "auto_launch",
        origin: "https://localhost",
        expectedHandle: "system:launch",
      });
      expect(stillApprovedAfterForbidden?.challengeId).toBe(launchChallengeId);
    } finally {
      await runtime.detachAll();
      store.close();
    }
  });
});
