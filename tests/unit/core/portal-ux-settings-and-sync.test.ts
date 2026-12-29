import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CloudSyncCoordinator } from "../../../src/cloud/coordinator";
import {
  HansonError,
  RequestSettingChangeInputSchema,
  type IBrowserRuntime,
} from "../../../src/contracts/index";
import { KeepAwakeController } from "../../../src/core/keep-awake";
import { PolicyEvaluator } from "../../../src/core/policy";
import { SqliteStateStore } from "../../../src/core/store";
import { createAdminApiHandler } from "../../../src/server/admin-api";
import { FakeBrowserRuntime } from "../server/fakes";

const tempDirs: string[] = [];
const activeStores: SqliteStateStore[] = [];
const activeControllers: KeepAwakeController[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-portal-ux-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (activeControllers.length > 0) {
    activeControllers.pop()?.release();
  }
  while (activeStores.length > 0) {
    activeStores.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Setting proposals (stagingEnabled & keepAwake), grantedTier overrides, and schema upgrade", () => {
  test("validates profileId requirement for stagingEnabled and executes approve/deny/revoked-client rules", () => {
    const store = new SqliteStateStore(":memory:");
    activeStores.push(store);

    const profile = store.createProfile({
      id: "work",
      name: "Work",
      userDataDir: "/tmp/hanson-work",
    });
    const { client } = store.createClient("Claude");
    const { client: revokedClient } = store.createClient("Revoked");

    // Schema requires profileId for stagingEnabled but not for keepAwake.
    expect(
      RequestSettingChangeInputSchema.safeParse({
        setting: "stagingEnabled",
        requestedValue: true,
        reason: "Need file upload staging",
      }).success
    ).toBe(false);
    expect(
      RequestSettingChangeInputSchema.safeParse({
        setting: "keepAwake",
        requestedValue: true,
        reason: "Keep node awake during scheduled run",
      }).success
    ).toBe(true);

    // Propose & approve stagingEnabled.
    const stagingProposal = store.createSettingChangeRequest({
      clientId: client.id,
      setting: "stagingEnabled",
      profileId: profile.id,
      requestedValue: true,
      reason: "Enable staging for downloads",
    });
    expect(store.getProfile(profile.id)?.stagingEnabled).toBe(false);
    const approvedStaging = store.decideSettingChangeRequest(stagingProposal.id, "approved");
    expect(approvedStaging.status).toBe("approved");
    expect(store.getProfile(profile.id)?.stagingEnabled).toBe(true);

    // Propose & deny stagingEnabled -> leaves setting untouched.
    const deniedStagingProposal = store.createSettingChangeRequest({
      clientId: client.id,
      setting: "stagingEnabled",
      profileId: profile.id,
      requestedValue: false,
      reason: "Disable staging",
    });
    const deniedStaging = store.decideSettingChangeRequest(deniedStagingProposal.id, "denied");
    expect(deniedStaging.status).toBe("denied");
    expect(store.getProfile(profile.id)?.stagingEnabled).toBe(true);

    // Propose & approve keepAwake, then propose & deny keepAwake.
    expect(store.getKeepAwake()).toBe(false);
    const keepAwakeProposal = store.createSettingChangeRequest({
      clientId: client.id,
      setting: "keepAwake",
      requestedValue: true,
      reason: "Prevent idle sleep during batch job",
    });
    const approvedKeepAwake = store.decideSettingChangeRequest(keepAwakeProposal.id, "approved");
    expect(approvedKeepAwake.status).toBe("approved");
    expect(store.getKeepAwake()).toBe(true);
    expect(store.getSettings().keepAwake).toBe(true);

    const denyKeepAwakeProposal = store.createSettingChangeRequest({
      clientId: client.id,
      setting: "keepAwake",
      requestedValue: false,
      reason: "Turn off keep awake",
    });
    expect(store.decideSettingChangeRequest(denyKeepAwakeProposal.id, "denied").status).toBe("denied");
    expect(store.getKeepAwake()).toBe(true);

    // Revoking a client auto-denies pending setting proposals and blocks new proposals.
    const revokedPending = store.createSettingChangeRequest({
      clientId: revokedClient.id,
      setting: "keepAwake",
      requestedValue: false,
      reason: "Revoked client attempt",
    });
    store.revokeClient(revokedClient.id);
    expect(() => store.decideSettingChangeRequest(revokedPending.id, "approved")).toThrow(HansonError);
    expect(() =>
      store.createSettingChangeRequest({
        clientId: revokedClient.id,
        setting: "keepAwake",
        requestedValue: false,
        reason: "Blocked revoked proposal",
      })
    ).toThrow(HansonError);
  });

  test("upgrades legacy setting_change_requests CHECK constraint idempotently while preserving rows", () => {
    const dir = createTempDir();
    const dbPath = path.join(dir, "legacy.db");

    // Seed a legacy DB with the pre-0015 narrow CHECK constraint and missing keep_awake column.
    const raw = new Database(dbPath, { create: true });
    raw.exec(`CREATE TABLE node_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      telemetry_enabled INTEGER NOT NULL DEFAULT 0 CHECK (telemetry_enabled IN (0, 1)),
      paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
      default_action_rules_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL
    );`);
    raw.exec(
      `INSERT INTO node_settings (id, telemetry_enabled, paused, default_action_rules_json, updated_at)
       VALUES (1, 0, 0, '{}', '2026-01-01T00:00:00.000Z');`
    );
    raw.exec(`CREATE TABLE setting_change_requests (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      setting TEXT NOT NULL CHECK (setting IN ('autoLaunch', 'telemetry_enabled')),
      profile_id TEXT,
      requested_value INTEGER NOT NULL CHECK (requested_value IN (0, 1)),
      reason TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'expired')),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      decided_at TEXT
    );`);
    raw.exec(
      `INSERT INTO setting_change_requests
       (id, client_id, setting, profile_id, requested_value, reason, status, created_at, expires_at, decided_at)
       VALUES ('scr_legacy_1', 'cli_1', 'telemetry_enabled', NULL, 1, 'Legacy row', 'approved',
               '2026-01-01T00:00:00.000Z', '2026-01-02T00:00:00.000Z', '2026-01-01T00:05:00.000Z');`
    );
    raw.close();

    const store = new SqliteStateStore(dbPath);
    activeStores.push(store);

    expect(store.getKeepAwake()).toBe(false);
    expect(store.listSettingChangeRequests().map((r) => r.id)).toContain("scr_legacy_1");

    const { client } = store.createClient("Upgraded Client");
    const profile = store.createProfile({
      id: "default",
      name: "Default",
      userDataDir: path.join(dir, "profiles", "default"),
    });

    const stagingReq = store.createSettingChangeRequest({
      clientId: client.id,
      setting: "stagingEnabled",
      profileId: profile.id,
      requestedValue: true,
      reason: "Post-upgrade staging proposal",
    });
    const keepAwakeReq = store.createSettingChangeRequest({
      clientId: client.id,
      setting: "keepAwake",
      requestedValue: true,
      reason: "Post-upgrade keepAwake proposal",
    });

    expect(stagingReq.setting).toBe("stagingEnabled");
    expect(keepAwakeReq.setting).toBe("keepAwake");
  });

  test("decidePolicyChangeRequest honors explicit grantedTier override (auto, ask, block)", () => {
    const store = new SqliteStateStore(":memory:");
    activeStores.push(store);

    const profile = store.createProfile({
      id: "work",
      name: "Work",
      userDataDir: "/tmp/work-tiers",
    });
    const { client } = store.createClient("Agent");

    // Requested ask -> operator grants auto directly.
    const askToAuto = store.createPolicyChangeRequest({
      clientId: client.id,
      profileId: profile.id,
      origin: "https://linear.app",
      requestedTier: "ask",
      reason: "Review Linear board",
    });
    store.decidePolicyChangeRequest(askToAuto.id, "approved", "auto");
    expect(store.getActivePolicy(client.id, profile.id, "https://linear.app")).toMatchObject({
      readAllowed: true,
      interactMode: "allow",
    });

    // Requested auto -> operator downgrades to ask.
    const autoToAsk = store.createPolicyChangeRequest({
      clientId: client.id,
      profileId: profile.id,
      origin: "https://github.com",
      requestedTier: "auto",
      reason: "Inspect PRs",
    });
    store.decidePolicyChangeRequest(autoToAsk.id, "approved", "ask");
    expect(store.getActivePolicy(client.id, profile.id, "https://github.com")).toMatchObject({
      readAllowed: true,
      interactMode: "approve",
    });

    // Requested ask -> operator grants block.
    const askToBlock = store.createPolicyChangeRequest({
      clientId: client.id,
      profileId: profile.id,
      origin: "https://billing.example.com",
      requestedTier: "ask",
      reason: "Check billing",
    });
    store.decidePolicyChangeRequest(askToBlock.id, "approved", "block");
    expect(store.getActivePolicy(client.id, profile.id, "https://billing.example.com")).toMatchObject({
      readAllowed: false,
      interactMode: "deny",
    });
  });

  test("Admin API exposes keepAwake in status/privacy, grantedTier on policy proposals, and keepAwake hook", async () => {
    const dir = createTempDir();
    const store = new SqliteStateStore(path.join(dir, "state.db"));
    activeStores.push(store);
    const policy = new PolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const profile = store.createProfile({
      id: "work",
      name: "Work",
      userDataDir: path.join(dir, "profiles", "work"),
    });
    const { client } = store.createClient("Local Agent");

    let keepAwakeCallbacks = 0;
    let pauseCallbacks = 0;
    const adminToken = "test-admin-token-123456";
    const handler = createAdminApiHandler({
      homeDir: dir,
      version: "0.1.0-test",
      getHost: () => "127.0.0.1",
      getPort: () => 4321,
      getStartedAt: () => new Date().toISOString(),
      getAdminToken: () => adminToken,
      getDashboardSessionSecret: () => "session-secret",
      store,
      browser,
      getKeepAwakeStatus: () => ({
        enabled: store.getKeepAwake(),
        active: store.getKeepAwake() && !store.getPaused(),
        backend: "windows_execution_state",
      }),
      onKeepAwakeChange: () => {
        keepAwakeCallbacks += 1;
      },
      onPauseChange: () => {
        pauseCallbacks += 1;
      },
      onRequestStop: async () => {},
    });

    const authHeaders = {
      "x-hansonhub-admin-token": adminToken,
      "Content-Type": "application/json",
    };

    // PATCH /api/privacy/settings with keepAwake only
    const patchRes = await handler.handleRequest(
      new Request("http://127.0.0.1:4321/api/privacy/settings", {
        method: "PATCH",
        headers: authHeaders,
        body: JSON.stringify({ keepAwake: true }),
      }),
      new URL("http://127.0.0.1:4321/api/privacy/settings")
    );
    expect(patchRes.status).toBe(200);
    const patchJson = (await patchRes.json()) as { settings: { keepAwake: boolean } };
    expect(patchJson.settings.keepAwake).toBe(true);
    expect(keepAwakeCallbacks).toBe(1);

    // GET /api/status exposes keepAwake & keepAwakeStatus
    const statusRes = await handler.handleRequest(
      new Request("http://127.0.0.1:4321/api/status", {
        method: "GET",
        headers: { "x-hansonhub-admin-token": adminToken },
      }),
      new URL("http://127.0.0.1:4321/api/status")
    );
    const statusJson = (await statusRes.json()) as {
      keepAwake: boolean;
      keepAwakeStatus: { enabled: boolean; active: boolean };
    };
    expect(statusJson.keepAwake).toBe(true);
    expect(statusJson.keepAwakeStatus).toMatchObject({ enabled: true, active: true });

    // POST /api/pause notifies pause callback
    const pauseRes = await handler.handleRequest(
      new Request("http://127.0.0.1:4321/api/pause", {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ paused: true }),
      }),
      new URL("http://127.0.0.1:4321/api/pause")
    );
    expect(pauseRes.status).toBe(200);
    expect(pauseCallbacks).toBe(1);

    // POST /api/policy-proposals/:id/approve with grantedTier: "auto"
    const proposal = store.createPolicyChangeRequest({
      clientId: client.id,
      profileId: profile.id,
      origin: "https://docs.example.com",
      requestedTier: "ask",
      reason: "Read and edit docs",
    });
    const approvePolicyRes = await handler.handleRequest(
      new Request(`http://127.0.0.1:4321/api/policy-proposals/${proposal.id}/approve`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ grantedTier: "auto" }),
      }),
      new URL(`http://127.0.0.1:4321/api/policy-proposals/${proposal.id}/approve`)
    );
    expect(approvePolicyRes.status).toBe(200);
    expect(store.getActivePolicy(client.id, profile.id, "https://docs.example.com")).toMatchObject({
      readAllowed: true,
      interactMode: "allow",
    });

    // POST /api/setting-proposals/:id/approve for keepAwake invokes onKeepAwakeChange
    const settingProp = store.createSettingChangeRequest({
      clientId: client.id,
      setting: "keepAwake",
      requestedValue: false,
      reason: "Allow sleep again",
    });
    const approveSettingRes = await handler.handleRequest(
      new Request(`http://127.0.0.1:4321/api/setting-proposals/${settingProp.id}/approve`, {
        method: "POST",
        headers: authHeaders,
      }),
      new URL(`http://127.0.0.1:4321/api/setting-proposals/${settingProp.id}/approve`)
    );
    expect(approveSettingRes.status).toBe(200);
    expect(store.getKeepAwake()).toBe(false);
    expect(keepAwakeCallbacks).toBe(2);

    for (const [queue, id] of [["policy", proposal.id], ["setting", settingProp.id]] as const) {
      for (const status of ["approved", "pending", "invalid"]) {
        const url = new URL(`http://127.0.0.1:4321/api/${queue}-proposals?status=${status}`);
        const res = await handler.handleRequest(new Request(url, { headers: authHeaders }), url);
        expect(res.status).toBe(200);
        const { proposals } = await res.json() as { proposals: { id: string }[] };
        // Unrecognized filters retain the legacy unfiltered response.
        expect(proposals.some((item) => item.id === id)).toBe(status !== "pending");
      }
    }
  });
});

describe("KeepAwakeController state transitions", () => {
  test("transitions cleanly across enabled, paused, disabled, and release without leaking timers/processes", () => {
    const controller = new KeepAwakeController();
    activeControllers.push(controller);

    const initial = controller.getStatus();
    expect(initial.enabled).toBe(false);
    expect(initial.active).toBe(false);
    expect(["windows_execution_state", "macos_caffeinate", "linux_systemd_inhibit", "unsupported"]).toContain(
      initial.backend
    );

    // Enabling while unpaused activates on supported platforms.
    controller.sync(true, false);
    const enabledStatus = controller.getStatus();
    expect(enabledStatus.enabled).toBe(true);
    if (process.platform === "win32") {
      expect(enabledStatus.active).toBe(true);
    }

    // Pausing while enabled immediately releases inhibitor while preserving enabled flag.
    controller.sync(true, true);
    expect(controller.getStatus()).toMatchObject({ enabled: true, active: false });

    // Disabling keeps inhibitor inactive.
    controller.sync(false, false);
    expect(controller.getStatus()).toMatchObject({ enabled: false, active: false });

    // Releasing is idempotent.
    controller.release();
    expect(controller.getStatus().active).toBe(false);
  });
});

describe("CloudSyncCoordinator bidirectional portal UX sync (migration 0015)", () => {
  test("reconciles keep_awake, cloud profile controls, decided_tier policy proposals, and bidirectional setting proposals", async () => {
    const store = new SqliteStateStore(":memory:");
    activeStores.push(store);

    const profile = store.createProfile({
      id: "work",
      name: "Work",
      userDataDir: "/tmp/work-sync",
      autoLaunch: false,
      stagingEnabled: false,
    });
    const { client } = store.createClient("Portal Agent");

    const policyProp = store.createPolicyChangeRequest({
      nodeId: "node_ux_1",
      clientId: client.id,
      profileId: profile.id,
      origin: "https://notion.so",
      requestedTier: "ask",
      reason: "Draft notes",
    });
    const settingPropToApprove = store.createSettingChangeRequest({
      clientId: client.id,
      setting: "keepAwake",
      requestedValue: true,
      reason: "Stay awake for overnight sync",
    });
    const settingPropPending = store.createSettingChangeRequest({
      clientId: client.id,
      setting: "stagingEnabled",
      profileId: profile.id,
      requestedValue: true,
      reason: "Enable upload staging",
    });

    const secret = `hsn_node_${"c".repeat(64)}`;
    const observedKeepAwakeCallbacks: boolean[] = [];
    const pushedProfilePayloads: unknown[] = [];
    const pushedSettingProposals: Array<{ id: string; setting: string; status: string }> = [];
    const futureExpiry = new Date(Date.now() + 120_000).toISOString();

    const stubBrowser = {
      listActiveProfileIds: async () => [],
      listBlockedOrigins: () => [],
    } as unknown as IBrowserRuntime;

    const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        p_operation?: string;
        p_data?: unknown;
      };
      const op = payload.p_operation ?? "";

      if (op === "GET/operator_accounts") {
        return Response.json([
          {
            nodes_paused: false,
            pairing_token_expires_at: new Date(Date.now() + 20 * 86_400_000).toISOString(),
            keep_awake: true,
          },
        ]);
      }
      if (op === "GET/node_profiles") {
        return Response.json([
          {
            node_id: "node_ux_1",
            profile_id: "work",
            display_name: "Work",
            auto_launch: true,
            staging_enabled: true,
            settings_source: "cloud",
            updated_at: "2026-12-15T01:00:00.000Z",
          },
        ]);
      }
      if (op === "GET/policy_change_requests") {
        return Response.json([
          {
            id: policyProp.id,
            node_id: "node_ux_1",
            client_id: client.id,
            profile_id: "work",
            origin: "https://notion.so",
            action_category: null,
            requested_tier: "ask",
            decided_tier: "auto",
            reason: "Draft notes",
            status: "approved",
            decided_at: new Date().toISOString(),
            expires_at: futureExpiry,
          },
        ]);
      }
      if (op === "GET/setting_change_requests") {
        return Response.json([
          {
            id: settingPropToApprove.id,
            node_id: "node_ux_1",
            client_id: client.id,
            setting: "keepAwake",
            profile_id: null,
            requested_value: true,
            reason: "Stay awake for overnight sync",
            status: "approved",
            decided_at: new Date().toISOString(),
            expires_at: futureExpiry,
          },
        ]);
      }
      if (op === "POST/setting_change_requests") {
        const rows = (payload.p_data ?? []) as Array<{ id: string; setting: string; status: string }>;
        pushedSettingProposals.push(...rows);
        return Response.json([]);
      }
      if (op === "POST/node_profiles") {
        pushedProfilePayloads.push(payload.p_data);
        return Response.json([]);
      }
      if (op === "PATCH/nodes") {
        return Response.json([{ id: "node_ux_1", status: "online" }]);
      }
      return Response.json([]);
    }) as typeof fetch;

    const coordinator = new CloudSyncCoordinator({
      config: {
        environment: "qa",
        supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_1234567890",
        nodeId: "node_ux_1",
      },
      accessToken: secret,
      store,
      browser: stubBrowser,
      daemonVersion: "0.1.0-beta.4",
      runImmediately: false,
      fetchImpl: mockFetch,
      onRemoteKeepAwakeChange: (enabled) => {
        observedKeepAwakeCallbacks.push(enabled);
      },
    });

    const cycle = await coordinator.syncOnce();
    expect(cycle.synced).toBe(true);
    expect(cycle.error).toBeNull();
    expect(cycle.appliedDecisions).toBe(2);

    // 1. keepAwake reconciled from cloud & callback fired.
    expect(store.getKeepAwake()).toBe(true);
    expect(observedKeepAwakeCallbacks).toContain(true);

    // 2. Profile controls reconciled from cloud GET/node_profiles and reflected in POST/node_profiles.
    expect(store.getProfile("work")).toMatchObject({
      autoLaunch: true,
      stagingEnabled: true,
    });
    expect(pushedProfilePayloads).toHaveLength(1);
    expect(pushedProfilePayloads[0]).toEqual([
      expect.objectContaining({
        node_id: "node_ux_1",
        profile_id: "work",
        auto_launch: true,
        staging_enabled: true,
      }),
    ]);

    // 3. Policy proposal reconciled using decided_tier ("auto" overriding requested_tier "ask").
    expect(store.getActivePolicy(client.id, "work", "https://notion.so")).toMatchObject({
      readAllowed: true,
      interactMode: "allow",
    });

    // 4. Approved setting proposal reconciled locally and ONLY still-pending proposal was pushed.
    const settingStatuses = new Map(
      store.listSettingChangeRequests().map((item) => [item.id, item.status])
    );
    expect(settingStatuses.get(settingPropToApprove.id)).toBe("approved");
    expect(settingStatuses.get(settingPropPending.id)).toBe("pending");
    expect(pushedSettingProposals).toEqual([
      expect.objectContaining({
        id: settingPropPending.id,
        setting: "stagingEnabled",
        status: "pending",
      }),
    ]);
  });
});
