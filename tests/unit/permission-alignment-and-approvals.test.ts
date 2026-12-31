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

  test("stale recovery and stop respect Block, Ask, Allow, local input and the interrupted-write journal", async () => {
    const home = createTempHome();
    const store = new SqliteStateStore(":memory:");
    const runtime = new PlaywrightBrowserRuntime({ homeDir: home, policy: new PolicyEvaluator(store), store });
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: home });
      const setMode = (systemManagement: "block" | "ask" | "allow") => {
        const current = store.controls.read();
        store.controls.save(current.revision, { ...current.controls, hub: { ...current.controls.hub, systemManagement } });
      };
      const token = store.recovery.begin("work", "client-a", "https://app.example");
      store.recovery.interrupted("work", token);
      store.recovery.pause("work");
      const run = (mode: "recover" | "stop") => runtime.restartProfileForClient("client-a", "work", { mode });
      setMode("block");
      await expect(run("recover")).rejects.toMatchObject({ code: "FEATURE_DISABLED" });
      expect(runtime.listAuthChallenges()).toHaveLength(0);
      setMode("ask");
      await expect(run("recover")).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
      const request = runtime.listAuthChallenges().find(item => item.operation === "system:recover")!;
      expect(store.recovery.state("work").paused).toBe(true);
      expect((await runtime.respondAuthChallenge(String(request.id), { action: "approve" })).ok).toBe(true);
      await run("recover");
      expect(store.recovery.state("work")).toMatchObject({ paused: false, pending: token });
      const internals = runtime as unknown as { launcher: object; tabs: object };
      Object.assign(internals.launcher, { getAttachedHandle: () => ({ context: { pages: () => [] }, state: { headless: true } }) });
      let stopped = 0;
      Object.assign(runtime, { stopProfileBrowser: async () => { stopped++; return true; } });
      await expect(run("stop")).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
      expect(runtime.listAuthChallenges().some(item => item.operation === "system:stop")).toBe(true);
      setMode("block");
      await expect(run("stop")).rejects.toMatchObject({ code: "FEATURE_DISABLED" });
      setMode("allow");
      Object.assign(internals.tabs, { isAnyHumanActiveOnProfile: () => true });
      await expect(run("stop")).rejects.toMatchObject({ code: "HUMAN_ACTIVE" });
      await expect(run("recover")).rejects.toMatchObject({ code: "HUMAN_ACTIVE" });
      expect(stopped).toBe(0);
      Object.assign(internals.tabs, { isAnyHumanActiveOnProfile: () => false });
      expect((await run("stop")).mode).toBe("stopped");
      expect(stopped).toBe(1);
      expect(store.recovery.unresolved("work")).toBe(token);
      expect(() => runtime.acknowledgeInterruption("client-b", "work", token)).toThrow();
      setMode("block");
      expect(() => runtime.acknowledgeInterruption("client-a", "work", token)).toThrow();
      setMode("ask");
      expect(() => runtime.acknowledgeInterruption("client-a", "work", token)).toThrow();
      const ack = runtime.listAuthChallenges().find(item => item.operation === "system:acknowledge:" + token)!;
      expect((await runtime.respondAuthChallenge(String(ack.id), { action: "approve" })).ok).toBe(true);
      runtime.acknowledgeInterruption("client-a", "work", token);
      expect(store.recovery.unresolved("work")).toBeNull();
      const next = store.recovery.fenceOperation("work", {clientId:"client-a", origin:null, action:"click",
        targetSummary:null, subcode:"disconnected",dispatchOutcome:"possibly_dispatched"});
      expect(() => runtime.acknowledgeInterruption("client-a", "work", next.opId)).toThrow();
      setMode("allow");
      runtime.acknowledgeInterruption("client-a", "work", next.opId);
      expect(store.recovery.listFencedOps("work")).toEqual([]);
    } finally {
      await runtime.detachAll();
      store.close();
      fs.rmSync(home, { recursive: true, force: true });
    }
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
