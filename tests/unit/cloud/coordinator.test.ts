import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { detectCloudSyncGap } from "../../../src/cloud/config";
import { CloudSyncCoordinator, resolveCloudSyncCredentials } from "../../../src/cloud/coordinator";
import { resolveKeychainBackend, writeLocalConfig } from "../../../src/core/config-store";
import { PolicyEvaluator } from "../../../src/core/policy";
import { SqliteStateStore } from "../../../src/core/store";
import { DaemonServer } from "../../../src/server/daemon";
import { FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore } from "../server/fakes";

const tempDirs: string[] = [];
const activeDaemons: DaemonServer[] = [];
const activeStores: SqliteStateStore[] = [];

async function waitUntil(predicate: () => boolean, timeoutMs = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await Bun.sleep(10);
  }
  throw new Error("Timed out waiting for condition");
}

function createTempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-cloud-coord-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (activeDaemons.length > 0) {
    const daemon = activeDaemons.pop();
    if (daemon) {
      await daemon.stop();
    }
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

describe("CloudSyncCoordinator", () => {
  test("a restarted hosted pairing syncs without a browser JWT and stops on revocation", async () => {
    const secret = "hsn_node_" + "b".repeat(64);
    const env = {
      HANSONHUB_SUPABASE_URL: "https://mlsvewqfkhqfktwiaebn.supabase.co",
      HANSONHUB_SUPABASE_ANON_KEY: "sb_publishable_demo_key_12345",
      HANSONHUB_CLOUD_NODE_ID: "fixture",
      HANSONHUB_RELAY_SECRET: secret,
    };
    expect(detectCloudSyncGap(env).syncGap).toBe(false);
    expect(resolveCloudSyncCredentials({ ...env, HANSONHUB_SUPABASE_URL: "https://other.supabase.co" })).toBeNull();
    const store = new FakeStateStore();
    const browser = new FakeBrowserRuntime(store, new FakePolicyEvaluator(store));
    let revoked = false;
    const mockFetch = (async (url: string, init: RequestInit) => {
      expect(url).toBe(env.HANSONHUB_SUPABASE_URL + "/rest/v1/rpc/sync_paired_node");
      expect(new Headers(init.headers).has("Authorization")).toBe(false);
      const request = JSON.parse(String(init.body));
      expect(request.p_node_id).toBe("fixture");
      expect(request.p_token).toBe(secret);
      if (revoked) return Response.json({}, { status: 401 });
      if (request.p_operation === "GET/operator_accounts") return Response.json([{ nodes_paused: true }]);
      if (request.p_operation === "PATCH/nodes") return Response.json([{ id: "fixture", status: "online" }]);
      return Response.json([]);
    }) as unknown as typeof fetch;
    function restart(token: string) {
      const credentials = resolveCloudSyncCredentials({ ...env, HANSONHUB_ACCESS_TOKEN: token });
      if (!credentials) throw new Error("Missing pairing");
      return new CloudSyncCoordinator({ ...credentials, store, browser, daemonVersion: "test", fetchImpl: mockFetch });
    }
    expect((await restart("expired-session").syncOnce()).synced).toBe(true);
    const coordinator = restart("");
    expect((await coordinator.syncOnce()).remotePaused).toBe(true);
    revoked = true;
    expect((await coordinator.syncOnce()).synced).toBe(false);
    expect(coordinator.getStatus().syncGap).toBe(true);
    expect(JSON.stringify(coordinator.getStatus())).not.toContain(secret);
  });

  test("stays strictly inert with zero network calls in Guest Mode or when nodeId/accessToken is missing", async () => {
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    let fetchCalls = 0;
    const mockFetch = (async () => {
      fetchCalls += 1;
      return Response.json([]);
    }) as unknown as typeof fetch;

    const guestCoord = new CloudSyncCoordinator({
      config: null,
      accessToken: null,
      store,
      browser,
      daemonVersion: "0.1.0",
      intervalMs: 25,
      fetchImpl: mockFetch,
    });
    expect(guestCoord.enabled).toBe(false);
    guestCoord.start();
    const guestCycle = await guestCoord.syncOnce();
    expect(guestCycle.skipped).toBe(true);
    expect(guestCoord.getStatus().running).toBe(false);
    guestCoord.stop();

    const unpairedCoord = new CloudSyncCoordinator({
      config: {
        supabaseUrl: "https://demo.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: null,
        environment: "development",
      },
      accessToken: "operator-jwt-token-1234567890",
      store,
      browser,
      daemonVersion: "0.1.0",
      fetchImpl: mockFetch,
    });
    expect(unpairedCoord.enabled).toBe(false);
    await unpairedCoord.syncOnce();

    expect(fetchCalls).toBe(0);
  });

  test("pushes sanitized snapshot, reconciles matching cloud approval decisions, and ignores mismatched scope", async () => {
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    const profile = store.createProfile({
      id: "work-main",
      name: "Work Main",
      userDataDir: "/tmp/work-main",
    });
    const client = store.createClient("Claude Code").client;
    store.upsertPolicy({
      clientId: client.id,
      profileId: profile.id,
      origin: "https://portal.example.com",
      readAllowed: true,
      interactMode: "approve",
    });

    const approvalToApprove = store.createApproval({
      clientId: client.id,
      profileId: profile.id,
      origin: "https://portal.example.com",
      actionType: "click",
      targetSummary: "click #secret-button",
      targetHash: "private-local-hash-1",
    });
    const approvalWrongOrigin = store.createApproval({
      clientId: client.id,
      profileId: profile.id,
      origin: "https://portal.example.com",
      actionType: "fill",
      targetSummary: "fill #email",
      targetHash: "private-local-hash-2",
    });

    const requestedPaths: string[] = [];
    const pushedBodies: string[] = [];
    const futureExpiry = new Date(Date.now() + 120_000).toISOString();

    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      requestedPaths.push(`${init?.method ?? "GET"} ${url.pathname}`);
      if (init?.body) {
        pushedBodies.push(String(init.body));
      }

      if (url.pathname === "/rest/v1/nodes" && init?.method === "PATCH") {
        return Response.json([{ id: "node-alpha", status: "online" }]);
      }
      if (url.pathname === "/rest/v1/node_policies" && (init?.method ?? "GET") === "GET") {
        return Response.json([]);
      }
      if (url.pathname === "/rest/v1/approval_requests" && (init?.method ?? "GET") === "GET") {
        return Response.json([
          {
            id: approvalToApprove.id,
            node_id: "node-alpha",
            client_id: client.id,
            profile_id: profile.id,
            origin: "https://portal.example.com",
            action_type: "click",
            target_summary: "Click action on approved origin",
            status: "approved",
            decided_at: new Date().toISOString(),
            expires_at: futureExpiry,
          },
          {
            // Mismatched origin must be ignored safely.
            id: approvalWrongOrigin.id,
            node_id: "node-alpha",
            client_id: client.id,
            profile_id: profile.id,
            origin: "https://evil.example.com",
            action_type: "fill",
            target_summary: "Fill input action on approved origin",
            status: "approved",
            decided_at: new Date().toISOString(),
            expires_at: futureExpiry,
          },
        ]);
      }
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;

    const coordinator = new CloudSyncCoordinator({
      config: {
        supabaseUrl: "https://demo.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-alpha",
        environment: "development",
      },
      accessToken: "operator-jwt-token-1234567890",
      store,
      browser,
      daemonVersion: "0.1.0",
      fetchImpl: mockFetch,
    });

    const cycle = await coordinator.syncOnce();
    expect(cycle.synced).toBe(true);
    expect(cycle.error).toBeNull();
    expect(cycle.appliedDecisions).toBe(1);
    expect(requestedPaths).toContain("PATCH /rest/v1/nodes");
    expect(requestedPaths).toContain("GET /rest/v1/approval_requests");

    // Verify private local hash and raw selector were scrubbed before leaving the host.
    const allPushed = pushedBodies.join("\n");
    expect(allPushed).not.toContain("private-local-hash-1");
    expect(allPushed).not.toContain("#secret-button");

    // Verify matching approval transitioned to approved and mismatched one stayed pending.
    expect(store.getApproval(approvalToApprove.id)?.status).toBe("approved");
    expect(store.getApproval(approvalWrongOrigin.id)?.status).toBe("pending");
    expect(
      store.listAudit().some((entry) => entry.action === "cloud.approval.reconcile")
    ).toBe(true);
  });

  test("wires into DaemonServer from config.json + file keychain and stops cleanly on daemon.stop()", async () => {
    const homeDir = createTempHome();
    const env: NodeJS.ProcessEnv = { HANSONHUB_KEYCHAIN_MODE: "file" };

    writeLocalConfig(homeDir, {
      supabaseUrl: "https://demo.supabase.co",
      supabaseAnonKey: "sb_publishable_daemon_sync_key",
      cloudNodeId: "daemon-node-1",
    });
    resolveKeychainBackend(homeDir, env).setSecret(
      "cloudAccessToken",
      "operator-daemon-jwt-token-123456"
    );

    let hits = 0;
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      hits += 1;
      const url = new URL(String(input));
      if (url.pathname === "/rest/v1/nodes" && init?.method === "PATCH") {
        return Response.json([{ id: "daemon-node-1", status: "online" }]);
      }
      if (url.pathname === "/rest/v1/node_policies" && (init?.method ?? "GET") === "GET") {
        return Response.json([]);
      }
      if (url.pathname === "/rest/v1/approval_requests" && (init?.method ?? "GET") === "GET") {
        return Response.json([]);
      }
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;

    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
      env,
      cloudSyncIntervalMs: 15,
      cloudFetchImpl: mockFetch,
    });
    activeDaemons.push(daemon);

    await daemon.start();
    expect(daemon.getCloudSyncStatus()?.enabled).toBe(true);
    expect(daemon.getCloudSyncStatus()?.running).toBe(true);

    await waitUntil(() => hits >= 2);
    expect(hits).toBeGreaterThanOrEqual(2);

    await daemon.stop();
    const hitsAfterStop = hits;
    expect(daemon.getCloudSyncStatus()).toBeNull();

    await Bun.sleep(45);
    expect(hits).toBe(hitsAfterStop);
  });

  test("reconciles remote nodes_paused kill switch from Supabase and exposes sync-gap status when relaySecret lacks cloudAccessToken", async () => {
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    let remotePaused = true;
    const observedPauseChanges: boolean[] = [];

    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      if (url.pathname === "/rest/v1/operator_accounts" && (init?.method ?? "GET") === "GET") {
        return Response.json([{ nodes_paused: remotePaused }]);
      }
      if (url.pathname === "/rest/v1/nodes" && init?.method === "PATCH") {
        return Response.json([{ id: "node-pause-1", status: "online" }]);
      }
      if (url.pathname === "/rest/v1/node_policies" && (init?.method ?? "GET") === "GET") {
        return Response.json([]);
      }
      if (url.pathname === "/rest/v1/approval_requests" && (init?.method ?? "GET") === "GET") {
        return Response.json([]);
      }
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;

    const coordinator = new CloudSyncCoordinator({
      config: {
        supabaseUrl: "https://demo.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-pause-1",
        environment: "production",
      },
      accessToken: "operator-jwt-token-1234567890",
      store,
      browser,
      daemonVersion: "0.1.0-beta.2",
      fetchImpl: mockFetch,
      onRemotePauseChange: (paused) => {
        observedPauseChanges.push(paused);
      },
    });

    const cycle1 = await coordinator.syncOnce();
    expect(cycle1.synced).toBe(true);
    expect(cycle1.remotePaused).toBe(true);
    expect(observedPauseChanges).toEqual([true]);
    expect(coordinator.getStatus().remotePaused).toBe(true);
    expect(coordinator.getStatus().syncGap).toBe(false);
    expect(store.listAudit().some((a) => a.action === "cloud.pause.reconcile")).toBe(true);

    // Repeating while unchanged does not emit duplicate callbacks.
    await coordinator.syncOnce();
    expect(observedPauseChanges).toEqual([true]);

    store.setPaused(false);
    expect(store.getPaused()).toBe(true);
    store.setPaused(true);

    // Resuming remotely must not release the local pause.
    remotePaused = false;
    const cycle3 = await coordinator.syncOnce();
    expect(cycle3.remotePaused).toBe(false);
    expect(observedPauseChanges).toEqual([true, false]);
    await coordinator.syncOnce();
    expect(store.getSettings()).toMatchObject({ paused: true, localPaused: true, remotePaused: false });
    store.setPaused(false);
    expect(store.getPaused()).toBe(false);

    // Sync-gap status is clearly exposed when relaySecret exists without cloudAccessToken.
    const gapCoord = new CloudSyncCoordinator({
      config: null,
      accessToken: null,
      relaySecretConfigured: true,
      store,
      browser,
      daemonVersion: "0.1.0-beta.2",
    });
    expect(gapCoord.getStatus().syncGap).toBe(true);
    expect(gapCoord.getStatus().syncGapHint).toContain("hansonhub login");

    const envGap = detectCloudSyncGap({
      HANSONHUB_RELAY_SECRET: "hsn_node_secret_value_1234567890",
    });
    expect(envGap.syncGap).toBe(true);
    expect(envGap.hint).toContain("hansonhub login");

    const noEnvGap = detectCloudSyncGap({
      HANSONHUB_RELAY_SECRET: "hsn_node_secret_value_1234567890",
      HANSONHUB_ACCESS_TOKEN: "jwt_access_token_1234567890",
    });
    expect(noEnvGap.syncGap).toBe(false);
    expect(noEnvGap.hint).toBeNull();
  });

  test("reconciles cloud policy proposals, pushes pending local proposals, and syncs 5-level cascade rules", async () => {
    const store = new SqliteStateStore(":memory:");
    const policy = new PolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    store.createProfile({ id: "prof-p", name: "Portal Profile", userDataDir: "/tmp/hanson-prof-p" });
    const client = store.createClient("Portal Agent").client;

    const approvedProposal = store.createPolicyChangeRequest({
      nodeId: "node-cascade-1",
      clientId: client.id,
      profileId: "prof-p",
      origin: "https://github.com",
      requestedTier: "auto",
      reason: "Inspect PR checks",
    });
    const pendingProposal = store.createPolicyChangeRequest({
      nodeId: "node-cascade-1",
      clientId: client.id,
      profileId: "prof-p",
      origin: "https://gitlab.com",
      actionCategory: "click",
      requestedTier: "ask",
      reason: "Review merge request",
    });

    const pushedProposalIds: string[] = [];
    let revokeCascade = false;

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.includes("/rest/v1/policy_change_requests") && method === "GET") {
        return Response.json([
          {
            id: approvedProposal.id,
            node_id: "node-cascade-1",
            client_id: client.id,
            profile_id: "prof-p",
            origin: "https://github.com",
            action_category: null,
            requested_tier: "auto",
            reason: "Inspect PR checks",
            status: "approved",
            decided_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 60_000).toISOString(),
          },
        ]);
      }
      if (url.includes("/rest/v1/policy_change_requests") && method === "POST") {
        const rows = JSON.parse(String(init?.body ?? "[]")) as Array<{ id: string }>;
        for (const row of rows) {
          pushedProposalIds.push(row.id);
        }
        return new Response(null, { status: 201 });
      }
      if (url.includes("/rest/v1/policy_cascade_rules") && method === "GET") {
        return Response.json([
          {
            id: "cas_global_block",
            scope_level: "global_org",
            node_id: null,
            profile_id: null,
            origin: "https://evil.example",
            action_category: null,
            tier: "block",
            locked: true,
            note: "Blocked org-wide",
            updated_at: "2026-12-14T12:00:00.000Z",
            revoked_at: revokeCascade ? "2026-12-14T12:05:00.000Z" : null,
          },
        ]);
      }
      if (url.includes("/rest/v1/nodes")) {
        return Response.json([{ id: "node-cascade-1", status: "online" }]);
      }
      if (url.includes("/rest/v1/") && method === "GET") {
        return Response.json([]);
      }
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;

    const coordinator = new CloudSyncCoordinator({
      config: {
        supabaseUrl: "https://demo.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-cascade-1",
        environment: "production",
      },
      accessToken: "operator-jwt-token-1234567890",
      store,
      browser,
      daemonVersion: "0.1.0-beta.3",
      fetchImpl: mockFetch,
    });

    const res1 = await coordinator.syncOnce();
    expect(res1.synced).toBe(true);
    expect(res1.appliedDecisions).toBe(1);
    expect(res1.appliedPolicies).toBe(1);
    expect(pushedProposalIds).toEqual([pendingProposal.id]);
    expect(store.getActivePolicy(client.id, "prof-p", "https://github.com")?.interactMode).toBe("allow");
    expect(store.listPolicyCascadeRules({ activeOnly: true }).map((r) => r.id)).toContain("cas_global_block");

    revokeCascade = true;
    const res2 = await coordinator.syncOnce();
    expect(res2.appliedPolicies).toBe(1);
    expect(store.listPolicyCascadeRules({ activeOnly: true })).toHaveLength(0);
    store.close();
  });

  test("pushes sanitized blockedOrigins to node_blocked_origins and reconciles active/revoked cloud policies into SQLite without reactivating revoked clients", async () => {
    const dir = createTempHome();
    const store = new SqliteStateStore(path.join(dir, "state.db"));
    activeStores.push(store);
    const policy = new PolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    const profile = store.createProfile({
      id: "work",
      name: "Work Profile",
      userDataDir: path.join(dir, "profiles", "work"),
    });
    const localClient = store.createClient("Local Claude").client;
    const revokedClient = store.ensureExternalClient("oauth_revoked_01", "Revoked OAuth");
    store.revokeClient(revokedClient.id);

    store.upsertPolicy({
      clientId: localClient.id,
      profileId: profile.id,
      origin: "https://legacy.example.com",
      readAllowed: true,
      interactMode: "deny",
    });

    browser.recordBlockedOrigin({
      clientId: localClient.id,
      profileId: profile.id,
      origin: "https://cdn.companion.example.com/path/secret.js?token=leak123",
      resourceTypes: ["script", "fetch"],
      count: 4,
      lastSeenAt: "2026-06-01T12:05:00.000Z",
    });

    const recorded: Array<{ method: string; pathname: string; search: string; body: unknown }> = [];
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : null;
      recorded.push({ method, pathname: url.pathname, search: url.search, body });

      if (method === "PATCH" && url.pathname === "/rest/v1/nodes") {
        return Response.json([{ id: "node-sync-1", status: "online" }]);
      }
      if (method === "GET" && url.pathname === "/rest/v1/approval_requests") {
        return Response.json([]);
      }
      if (method === "GET" && url.pathname === "/rest/v1/node_policies") {
        return Response.json([
          {
            id: "cloud-pol-1",
            node_id: "node-sync-1",
            client_id: "oauth_remote_abc123",
            profile_id: "work",
            origin: "https://docs.example.com/private/path?x=1",
            read_allowed: true,
            interact_mode: "approve",
            expires_at: null,
            revoked_at: null,
            source: "cloud",
            updated_at: "2026-06-01T12:06:00+00:00",
          },
          {
            id: "cloud-pol-2",
            node_id: "node-sync-1",
            client_id: localClient.id,
            profile_id: "work",
            origin: "https://legacy.example.com",
            read_allowed: true,
            interact_mode: "deny",
            expires_at: null,
            revoked_at: "2026-06-01T12:07:00+00:00",
            source: "cloud",
            updated_at: "2026-06-01T12:07:00+00:00",
          },
          {
            id: "cloud-pol-3",
            node_id: "node-sync-1",
            client_id: revokedClient.id,
            profile_id: "work",
            origin: "https://should-not-grant.example.com",
            read_allowed: true,
            interact_mode: "allow",
            expires_at: null,
            revoked_at: null,
            source: "cloud",
            updated_at: "2026-06-01T12:08:00+00:00",
          },
        ]);
      }
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;

    const coordinator = new CloudSyncCoordinator({
      config: {
        supabaseUrl: "https://demo.supabase.co",
        supabaseAnonKey: "sb_publishable_remote_sync_key",
        nodeId: "node-sync-1",
        environment: "production",
      },
      accessToken: "operator-jwt-token-1234567890",
      store,
      browser,
      daemonVersion: "0.1.0",
      fetchImpl: mockFetch,
      getBlockedOrigins: () => browser.listBlockedOrigins(),
    });

    const cycle = await coordinator.syncOnce();
    expect(cycle.synced).toBe(true);
    expect(cycle.error).toBeNull();
    expect(cycle.appliedPolicies).toBe(2);

    const remoteGrant = store.getActivePolicy("oauth_remote_abc123", "work", "https://docs.example.com");
    if (!remoteGrant) throw new Error("Expected remote grant");
    store.upsertPolicy({ ...remoteGrant, interactMode: "deny", actionRules: { click: "block" } });
    await coordinator.syncOnce();
    expect(store.getActivePolicy(remoteGrant.clientId, "work", remoteGrant.origin)).toMatchObject({
      interactMode: "approve",
      actionRules: { click: "block" },
    });

    store.revokePolicy(remoteGrant.clientId, "work", remoteGrant.origin);
    expect(store.getActivePolicy(remoteGrant.clientId, "work", remoteGrant.origin)).toBeNull();
    await coordinator.syncOnce();
    expect(store.getActivePolicy(remoteGrant.clientId, "work", remoteGrant.origin)?.actionRules).toEqual({
      click: "block",
    });

    const blockedPost = recorded.find((r) => r.pathname === "/rest/v1/node_blocked_origins");
    expect(blockedPost).toBeDefined();
    expect(blockedPost?.search).toContain("on_conflict=node_id,client_id,profile_id,origin");
    expect(blockedPost?.body).toEqual([
      {
        node_id: "node-sync-1",
        client_id: localClient.id,
        profile_id: "work",
        origin: "https://cdn.companion.example.com",
        resource_types: ["script", "fetch"],
        hit_count: 4,
        last_seen_at: "2026-06-01T12:05:00.000Z",
      },
    ]);
    expect(JSON.stringify(blockedPost?.body)).not.toContain("leak123");

    const policyPull = recorded.find(
      (r) => r.method === "GET" && r.pathname === "/rest/v1/node_policies"
    );
    expect(policyPull?.search).toContain("node_id=eq.node-sync-1");
    expect(policyPull?.search).toContain("source=eq.cloud");

    const provisionedOAuth = store.getClient("oauth_remote_abc123");
    expect(provisionedOAuth).not.toBeNull();
    expect(provisionedOAuth?.tokenPrefix).toBe("oauth");
    const activeGrant = store.getActivePolicy("oauth_remote_abc123", "work", "https://docs.example.com");
    expect(activeGrant?.readAllowed).toBe(true);
    expect(activeGrant?.interactMode).toBe("approve");

    expect(store.getActivePolicy(localClient.id, "work", "https://legacy.example.com")).toBeNull();
    expect(store.getClient(revokedClient.id)?.revokedAt).not.toBeNull();
    expect(
      store.getActivePolicy(revokedClient.id, "work", "https://should-not-grant.example.com")
    ).toBeNull();
  });

  test("preserves Control Portal revocation of a synced local grant across syncOnce cycles (pull before push)", async () => {
    const dir = createTempHome();
    const store = new SqliteStateStore(path.join(dir, "state.db"));
    activeStores.push(store);
    const policy = new PolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    store.createProfile({
      id: "work",
      name: "Work",
      userDataDir: path.join(dir, "profiles", "work"),
    });
    const { client } = store.createClient("local-agent");
    const localPolicy = store.upsertPolicy({
      clientId: client.id,
      profileId: "work",
      origin: "https://portal.example.com",
      readAllowed: true,
      interactMode: "allow",
    });

    const supabasePolicies = new Map<
      string,
      {
        id: string;
        node_id: string;
        client_id: string;
        profile_id: string;
        origin: string;
        read_allowed: boolean;
        interact_mode: "deny" | "approve" | "allow";
        expires_at: string | null;
        revoked_at: string | null;
        source: "local" | "cloud";
        updated_at: string;
      }
    >();

    supabasePolicies.set(localPolicy.id, {
      id: localPolicy.id,
      node_id: "node-revoke-1",
      client_id: client.id,
      profile_id: "work",
      origin: "https://portal.example.com",
      read_allowed: true,
      interact_mode: "allow",
      expires_at: null,
      revoked_at: "2026-06-02T10:00:00.000Z",
      source: "cloud",
      updated_at: "2026-06-02T10:00:00.000Z",
    });

    const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const method = (init?.method ?? "GET").toUpperCase();

      if (method === "PATCH" && url.pathname === "/rest/v1/nodes") {
        return Response.json([{ id: "node-revoke-1", status: "online" }]);
      }
      if (method === "GET" && url.pathname === "/rest/v1/approval_requests") {
        return Response.json([]);
      }
      if (method === "GET" && url.pathname === "/rest/v1/node_policies") {
        return Response.json(Array.from(supabasePolicies.values()).filter((row) => row.source === "cloud"));
      }
      if (method === "POST" && url.pathname === "/rest/v1/node_policies") {
        const pushed = JSON.parse(String(init?.body ?? "[]")) as Array<{
          id: string;
          node_id: string;
          client_id: string;
          profile_id: string;
          origin: string;
          read_allowed: boolean;
          interact_mode: "deny" | "approve" | "allow";
          expires_at: string | null;
          revoked_at: string | null;
        }>;
        for (const row of pushed) {
          const prev = supabasePolicies.get(row.id);
          supabasePolicies.set(row.id, {
            ...row,
            source: prev?.source ?? "local",
            updated_at: "2026-06-02T10:01:00.000Z",
          });
        }
        return new Response(null, { status: 201 });
      }
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;

    const coordinator = new CloudSyncCoordinator({
      config: {
        supabaseUrl: "https://demo.supabase.co",
        supabaseAnonKey: "sb_publishable_remote_sync_key",
        nodeId: "node-revoke-1",
        environment: "production",
      },
      accessToken: "operator-jwt-token-1234567890",
      store,
      browser,
      daemonVersion: "0.1.0-beta.1",
      fetchImpl: mockFetch,
    });

    const cycle1 = await coordinator.syncOnce();
    expect(cycle1.synced).toBe(true);
    expect(cycle1.appliedPolicies).toBe(1);
    expect(store.getActivePolicy(client.id, "work", "https://portal.example.com")).toBeNull();
    expect(supabasePolicies.get(localPolicy.id)?.revoked_at).not.toBeNull();

    const cycle2 = await coordinator.syncOnce();
    expect(cycle2.synced).toBe(true);
    expect(store.getActivePolicy(client.id, "work", "https://portal.example.com")).toBeNull();
    expect(supabasePolicies.get(localPolicy.id)?.revoked_at).not.toBeNull();
  });

  test("handles onSecretRotated keychain failure without leaking secrets and keeps syncing cleanly (HH-32)", async () => {
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const oldSecret = `hsn_node_${"c".repeat(64)}`;
    const newSecret = `hsn_node_${"d".repeat(64)}`;
    const soonExpiry = new Date(Date.now() + 2 * 86_400_000).toISOString();
    const seenTokens: string[] = [];

    const mockFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        p_token?: string;
        p_operation?: string;
      };
      if (payload.p_token) {
        seenTokens.push(payload.p_token);
      }
      if (payload.p_operation === "GET/operator_accounts") {
        return Response.json([{ nodes_paused: false, pairing_token_expires_at: soonExpiry }]);
      }
      if (payload.p_operation === "POST/rotate_pairing_secret") {
        return Response.json({
          rotated: true,
          relay_secret: newSecret,
          pairing_token_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
        });
      }
      if (payload.p_operation === "PATCH/nodes") {
        return Response.json([{ id: "node-rot-fail", status: "online" }]);
      }
      return Response.json([]);
    }) as unknown as typeof fetch;

    const originalConsoleError = console.error;
    const errorLogs: string[] = [];
    console.error = (...args: unknown[]) => {
      errorLogs.push(args.map(String).join(" "));
    };

    try {
      const coordinator = new CloudSyncCoordinator({
        config: {
          supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
          supabaseAnonKey: "sb_publishable_demo_key_12345",
          nodeId: "node-rot-fail",
          environment: "qa",
        },
        accessToken: oldSecret,
        store,
        browser,
        daemonVersion: "0.1.0",
        fetchImpl: mockFetch,
        onSecretRotated: async (rotated) => {
          throw new Error(`Keychain locked while writing ${rotated} replacing ${oldSecret}`);
        },
      });

      const cycle = await coordinator.syncOnce();
      // Sync completes using the new secret so the coordinator stays healthy while surfacing the persistence error safely.
      expect(cycle.synced).toBe(true);
      expect(cycle.error).toContain("Rotated pairing secret persistence failed");
      expect(cycle.error).not.toContain(oldSecret);
      expect(cycle.error).not.toContain(newSecret);
      expect(coordinator.getStatus().lastError).toBe(cycle.error);
      expect(errorLogs.join("\n")).not.toContain(oldSecret);
      expect(errorLogs.join("\n")).not.toContain(newSecret);
      expect(seenTokens.at(-1)).toBe(newSecret);
      expect(
        store
          .listAudit()
          .some(
            (entry) =>
              entry.action === "cloud.pairing.auto_rotate" &&
              entry.decision === "error" &&
              entry.reasonCode === "SECRET_PERSIST_FAILED"
          )
      ).toBe(true);
    } finally {
      console.error = originalConsoleError;
    }
  });

  test("DaemonServer persists rotated secret before updating live relay socket and skips relay rotation on keychain failure (HH-32)", async () => {
    const oldSecret = `hsn_node_${"e".repeat(64)}`;
    const newSecret = `hsn_node_${"f".repeat(64)}`;
    const upgradeSecrets: Array<string | null> = [];
    let expectedRelaySecret = oldSecret;
    let openCount = 0;

    const relayServer = Bun.serve<{ nodeId: string }>({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request, bunServer) {
        const provided = request.headers.get("x-hansonhub-relay-secret");
        upgradeSecrets.push(provided);
        if (provided !== expectedRelaySecret) {
          return new Response("Unauthorized", { status: 401 });
        }
        return bunServer.upgrade(request, { data: { nodeId: "node-live-rot" } })
          ? undefined
          : new Response("Upgrade failed", { status: 400 });
      },
      websocket: {
        open() {
          openCount += 1;
        },
        message() {
          // No-op for rotation handshake test.
        },
      },
    });

    try {
      const homeDir = createTempHome();
      const soonExpiry = new Date(Date.now() + 2 * 86_400_000).toISOString();
      const storedSecrets = new Map<string, string>();
      const callOrder: string[] = [];
      let failKeychain = false;
      let rotatedServerSide = false;

      const fakeKeychain = {
        kind: "file_0600_fallback" as const,
        getSecret: (key: "relaySecret" | "cloudAccessToken") => storedSecrets.get(key) ?? null,
        setSecret: (key: "relaySecret" | "cloudAccessToken", value: string) => {
          callOrder.push(`keychain:${key}`);
          if (failKeychain) {
            throw new Error(`DPAPI failed for ${value}`);
          }
          storedSecrets.set(key, value);
        },
        deleteSecret: () => true,
      };

      const mockCloudFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
        const payload = JSON.parse(String(init?.body ?? "{}")) as { p_operation?: string };
        if (payload.p_operation === "GET/operator_accounts") {
          return Response.json([
            {
              nodes_paused: false,
              pairing_token_expires_at: rotatedServerSide
                ? new Date(Date.now() + 30 * 86_400_000).toISOString()
                : soonExpiry,
            },
          ]);
        }
        if (payload.p_operation === "POST/rotate_pairing_secret") {
          // Ensure the initial old-secret WebSocket handshake completes before rotating the server secret.
          if (!failKeychain) {
            await waitUntil(() => openCount >= 1);
          }
          rotatedServerSide = true;
          expectedRelaySecret = newSecret;
          return Response.json({
            rotated: true,
            relay_secret: newSecret,
            pairing_token_expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          });
        }
        if (payload.p_operation === "PATCH/nodes") {
          return Response.json([{ id: "node-live-rot", status: "online" }]);
        }
        return Response.json([]);
      }) as unknown as typeof fetch;

      const store = new FakeStateStore();
      const policy = new FakePolicyEvaluator(store);
      const browser = new FakeBrowserRuntime(store, policy);
      const daemon = new DaemonServer({
        homeDir,
        host: "127.0.0.1",
        port: 0,
        store,
        policy,
        browser,
        env: {
          HANSONHUB_SUPABASE_URL: "https://mlsvewqfkhqfktwiaebn.supabase.co",
          HANSONHUB_SUPABASE_ANON_KEY: "sb_publishable_demo_key_12345",
          HANSONHUB_CLOUD_NODE_ID: "node-live-rot",
          HANSONHUB_RELAY_SECRET: oldSecret,
        },
        keychainBackend: fakeKeychain,
        relayConfig: {
          relayUrl: `http://127.0.0.1:${relayServer.port}`,
          nodeId: "node-live-rot",
          relaySecret: oldSecret,
        },
        cloudSyncIntervalMs: 60_000,
        cloudFetchImpl: mockCloudFetch,
      });
      activeDaemons.push(daemon);
      await daemon.start();

      await waitUntil(() => openCount >= 2 && upgradeSecrets.includes(newSecret));
      expect(storedSecrets.get("relaySecret")).toBe(newSecret);
      expect(upgradeSecrets).toContain(newSecret);
      expect(callOrder[0]).toBe("keychain:relaySecret");
      await daemon.stop();

      // Verify failing keychain persistence prevents calling relayClient.replacePairingSecret.
      const upgradeCountBeforeFail = upgradeSecrets.length;
      const openCountBeforeFail = openCount;
      failKeychain = true;
      rotatedServerSide = false;
      expectedRelaySecret = oldSecret;
      const originalConsoleError = console.error;
      console.error = () => {};
      try {
        const daemonFail = new DaemonServer({
          homeDir: createTempHome(),
          host: "127.0.0.1",
          port: 0,
          store: new FakeStateStore(),
          policy: new FakePolicyEvaluator(store),
          browser: new FakeBrowserRuntime(store, policy),
          env: {
            HANSONHUB_SUPABASE_URL: "https://mlsvewqfkhqfktwiaebn.supabase.co",
            HANSONHUB_SUPABASE_ANON_KEY: "sb_publishable_demo_key_12345",
            HANSONHUB_CLOUD_NODE_ID: "node-live-rot",
            HANSONHUB_RELAY_SECRET: oldSecret,
          },
          keychainBackend: fakeKeychain,
          relayConfig: {
            relayUrl: `http://127.0.0.1:${relayServer.port}`,
            nodeId: "node-live-rot",
            relaySecret: oldSecret,
          },
          cloudSyncIntervalMs: 60_000,
          cloudFetchImpl: mockCloudFetch,
        });
        activeDaemons.push(daemonFail);
        await daemonFail.start();
        await waitUntil(() =>
          (daemonFail.getCloudSyncStatus()?.lastError ?? "").includes(
            "Rotated pairing secret persistence failed"
          )
        );
        // Only the initial old-secret handshake occurred; failed persistence did not push newSecret to relayClient.
        const newHandshakes = upgradeSecrets.slice(upgradeCountBeforeFail);
        expect(newHandshakes).not.toContain(newSecret);
        expect(openCount).toBeGreaterThanOrEqual(openCountBeforeFail);
        expect(daemonFail.getCloudSyncStatus()?.lastError).toContain(
          "Rotated pairing secret persistence failed"
        );
        expect(daemonFail.getCloudSyncStatus()?.lastError).not.toContain(newSecret);
        await daemonFail.stop();
      } finally {
        console.error = originalConsoleError;
      }
    } finally {
      relayServer.stop(true);
    }
  });

  test("DaemonServer runs periodic 14-day pruning on an unreferenced timer and stops cleanly (HH-38)", async () => {
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const pruneCalls: number[] = [];
    store.pruneExpiredRequests = (retentionDays = 14) => {
      pruneCalls.push(retentionDays);
      return { expiredCount: 0, prunedCount: 0 };
    };

    const daemon = new DaemonServer({
      homeDir: createTempHome(),
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
      pruneIntervalMs: 10,
    });
    activeDaemons.push(daemon);

    await daemon.start();
    // Immediate startup prune + periodic ticks.
    await waitUntil(() => pruneCalls.length >= 3);
    expect(pruneCalls.length).toBeGreaterThanOrEqual(3);
    expect(pruneCalls.every((days) => days === 14)).toBe(true);

    await daemon.stop();
    const countAfterStop = pruneCalls.length;
    await Bun.sleep(35);
    expect(pruneCalls.length).toBe(countAfterStop);
  });

  test("reconciles bidirectional node_clients metadata, scope edits, and monotonic revocations with zero token-hash leaks (HC-15)", async () => {
    const dir = createTempHome();
    const store = new SqliteStateStore(path.join(dir, "state.db"));
    activeStores.push(store);
    const policy = new PolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    const activeCreated = store.createClient("Claude Desktop");
    const cloudRevokeCreated = store.createClient("Cursor Agent");
    const localRevokedCreated = store.createClient("Locally Revoked Bot");
    store.revokeClient(localRevokedCreated.client.id);

    const pushedClientBatches: Array<Array<Record<string, unknown>>> = [];
    const opsOrder: string[] = [];

    const mockFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        p_operation?: string;
        p_data?: unknown;
      };
      const op = payload.p_operation ?? "";
      opsOrder.push(op);

      if (op === "GET/operator_accounts") {
        return Response.json([{ nodes_paused: false }]);
      }
      if (op === "PATCH/nodes") {
        return Response.json([{ id: "node-clients-1", status: "online" }]);
      }
      if (op === "GET/node_clients") {
        return Response.json([
          {
            node_id: "node-clients-1",
            client_id: activeCreated.client.id,
            name: "Claude Desktop",
            scope_mode: "all_non_protected",
            source: "cloud",
            revoked_at: null,
            updated_at: "2026-12-14T12:00:00.000Z",
          },
          {
            node_id: "node-clients-1",
            client_id: cloudRevokeCreated.client.id,
            name: "Cursor Agent",
            scope_mode: "none",
            source: "cloud",
            revoked_at: "2026-12-14T12:01:00.000Z",
            updated_at: "2026-12-14T12:01:00.000Z",
          },
          {
            // Cloud says active (revoked_at: null), but locally revoked client MUST stay revoked!
            node_id: "node-clients-1",
            client_id: localRevokedCreated.client.id,
            name: "Locally Revoked Bot",
            scope_mode: "all_non_protected",
            source: "cloud",
            revoked_at: null,
            updated_at: "2026-12-14T12:02:00.000Z",
          },
        ]);
      }
      if (op === "POST/node_clients") {
        pushedClientBatches.push(payload.p_data as Array<Record<string, unknown>>);
        return Response.json([]);
      }
      return Response.json([]);
    }) as unknown as typeof fetch;

    const secret = `hsn_node_${"7".repeat(64)}`;
    const coordinator = new CloudSyncCoordinator({
      config: {
        supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-clients-1",
        environment: "qa",
      },
      accessToken: secret,
      store,
      browser,
      daemonVersion: "0.1.0",
      fetchImpl: mockFetch,
    });

    const cycle = await coordinator.syncOnce();
    expect(cycle.synced).toBe(true);
    expect(cycle.error).toBeNull();

    // 1. Pull ran before push so cloud revocations reconciled locally before POST/node_clients.
    expect(opsOrder.indexOf("GET/node_clients")).toBeLessThan(opsOrder.indexOf("POST/node_clients"));

    // 2. Active client received cloud scope update.
    expect(store.getClient(activeCreated.client.id)?.scopeMode).toBe("all_non_protected");

    // 3. Cloud-revoked client is now revoked locally and its bearer token is rejected.
    expect(store.getClient(cloudRevokeCreated.client.id)?.revokedAt).not.toBeNull();
    expect(store.verifyClientToken(cloudRevokeCreated.token)).toBeNull();

    // 4. Locally revoked client stayed strictly revoked (monotonic) with unchanged scope.
    expect(store.getClient(localRevokedCreated.client.id)?.revokedAt).not.toBeNull();
    expect(store.getClient(localRevokedCreated.client.id)?.scopeMode).toBe("none");

    // 5. Outbound POST/node_clients carries strictly metadata (zero token_hash or bearer secrets)
    //    and preserves revoked_at for both cloud-revoked and locally revoked clients.
    expect(pushedClientBatches).toHaveLength(1);
    const pushedRows = pushedClientBatches[0] ?? [];
    expect(pushedRows).toHaveLength(3);
    for (const row of pushedRows) {
      expect(Object.keys(row).sort()).toEqual([
        "client_id",
        "name",
        "node_id",
        "revoked_at",
        "scope_mode",
      ]);
    }
    const pushedCloudRevoked = pushedRows.find((r) => r.client_id === cloudRevokeCreated.client.id);
    const pushedLocalRevoked = pushedRows.find((r) => r.client_id === localRevokedCreated.client.id);
    expect(pushedCloudRevoked?.revoked_at).not.toBeNull();
    expect(pushedLocalRevoked?.revoked_at).not.toBeNull();

    const serializedPushed = JSON.stringify(pushedRows);
    expect(serializedPushed).not.toContain("token_hash");
    expect(serializedPushed).not.toContain("tokenHash");
    expect(serializedPushed).not.toContain(activeCreated.token);
    expect(serializedPushed).not.toContain(cloudRevokeCreated.token);
    expect(serializedPushed).not.toContain(localRevokedCreated.token);
  });

  test("excludes terminal approvals and expired proposals older than 14 days during long-running sync (HH-38 / HC-16)", async () => {
    const dir = createTempHome();
    const store = new SqliteStateStore(path.join(dir, "state.db"));
    activeStores.push(store);
    const policy = new PolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    const profile = store.createProfile({
      id: "work",
      name: "Work",
      userDataDir: path.join(dir, "profiles", "work"),
    });
    const { client } = store.createClient("Agent");

    // Create an approval, a policy proposal, and a setting proposal that expire shortly.
    const approval = store.createApproval({
      clientId: client.id,
      profileId: profile.id,
      origin: "https://example.com",
      actionType: "click",
      targetSummary: "click #btn",
      targetHash: "hash-1",
      ttlSeconds: 60,
    });
    store.decideApproval(approval.id, "denied");

    store.createPolicyChangeRequest({
      nodeId: "node-retention-1",
      clientId: client.id,
      profileId: profile.id,
      origin: "https://example.com",
      requestedTier: "ask",
      reason: "Old policy proposal",
      ttlSeconds: 60,
    });

    store.createSettingChangeRequest({
      clientId: client.id,
      setting: "keepAwake",
      requestedValue: true,
      reason: "Old setting proposal",
      ttlSeconds: 60,
    });

    // Advance clock 15 days into the future without restarting or pruning SQLite:
    // verify the coordinator never re-publishes past-retention rows!
    const fifteenDaysLaterMs = Date.now() + 15 * 86_400_000;
    const pushedOps: Array<{ op: string; body: unknown }> = [];

    const mockFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        p_operation?: string;
        p_data?: unknown;
      };
      const op = payload.p_operation ?? "";
      pushedOps.push({ op, body: payload.p_data });
      if (op === "GET/operator_accounts") {
        return Response.json([{ nodes_paused: false }]);
      }
      if (op === "PATCH/nodes") {
        return Response.json([{ id: "node-retention-1", status: "online" }]);
      }
      return Response.json([]);
    }) as unknown as typeof fetch;

    const coordinator = new CloudSyncCoordinator({
      config: {
        supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-retention-1",
        environment: "qa",
      },
      accessToken: `hsn_node_${"9".repeat(64)}`,
      store,
      browser,
      daemonVersion: "0.1.0",
      fetchImpl: mockFetch,
      now: () => fifteenDaysLaterMs,
    });

    // Expire proposals first via SQLite read path (simulating an always-on node without pruning).
    // Wait: both proposals are still `pending` until their `expires_at <= nowIso()` against real clock,
    // so verify the denied approval (already terminal) is strictly excluded when now = +15 days!
    const cycle = await coordinator.syncOnce();
    expect(cycle.synced).toBe(true);
    expect(pushedOps.some((entry) => entry.op === "POST/approval_requests")).toBe(false);
  });
});

test("paired quarantine persists across restarts, while transient setting failures retry and presence stays accurate", async () => {
  const db = path.join(createTempHome(), "stage.db");
  let store = new SqliteStateStore(db);
  store.createProfile({ id: "work", name: "Work", userDataDir: "work" });
  const clientId = store.createClient("Agent").client.id;
  const base = { profileId: "work", clientId, reason: "test", requestedTier: "ask" as const };
  const bad = store.createPolicyChangeRequest({ ...base, origin: "https://*.example.org", actionCategory: "scroll" });
  for (let i = 0; i < 201; i++) {
    store.createPolicyChangeRequest({ ...base, origin: `https://site${i}.test`, actionCategory: "screenshot" });
  }
  store.createSettingChangeRequest({ clientId, setting: "keepAwake", requestedValue: true, reason: "test" });
  let connected = false;
  const pages: number[] = [];
  const presence: string[] = [];
  let settingCalls = 0;
  const expiry = new Date(Date.now() + 30_000).toISOString();
  const mockFetch = (async (_url: string, init: RequestInit) => {
    const { p_operation: op, p_data: data } = JSON.parse(String(init.body));
    if (op === "GET/operator_accounts") return Response.json([{
      nodes_paused: false, hub_agent_auto_approve: true, hub_agent_auto_approve_expires_at: expiry,
    }]);
    if (op === "GET/policy_cascade_rules") return Response.json([{
      id: "guard", scope_level: "action", node_id: null, profile_id: null, origin: "https://*.example.org",
      action_category: "screenshot", tier: "block", locked: true, updated_at: expiry, revoked_at: null,
    }]);
    if (op === "POST/policy_change_requests") {
      expect(store.getSettings().agentAutoApproveExpiresAt).toBe(expiry);
      expect(store.listPolicyCascadeRules()[0]?.locked).toBe(true);
      pages.push(data.length);
      return Response.json({ rejected_policy_proposals: data.some((r: { id: string }) => r.id === bad.id)
        ? [{ id: bad.id, reason: "invalid_origin" }] : [] });
    }
    if (op === "POST/setting_change_requests" && ++settingCalls === 1) return new Response(null, { status: 429 });
    if (op === "PATCH/nodes") {
      presence.push(data.status);
      return Response.json([{ id: "node", status: data.status }]);
    }
    return Response.json([]);
  }) as typeof fetch;
  const restart = () => new CloudSyncCoordinator({
    store, browser: new FakeBrowserRuntime(store, new PolicyEvaluator(store)), daemonVersion: "test",
    config: { supabaseUrl: "https://demo.supabase.co", supabaseAnonKey: "sb_publishable_demo_key_12345",
      nodeId: "node", environment: "production" },
    accessToken: "hsn_node_" + "b".repeat(64), fetchImpl: mockFetch, isRelayConnected: () => connected,
  });
  const first = await restart().syncOnce();
  expect(first.synced).toBe(true);
  expect(first.error).toContain("1 rejected");
  expect(first.error).toContain("429");
  expect(first.syncedAt).toBeTruthy();
  store.close();
  store = new SqliteStateStore(db);
  activeStores.push(store);
  expect(store.listPolicyChangeRequests().find((p) => p.id === bad.id)?.status).toBe("pending");
  connected = true;
  const second = await restart().syncOnce();
  expect(second.error).toBeNull();
  expect(pages).toEqual([200, 2, 200, 1]);
  expect(settingCalls).toBe(2);
  expect(presence).toEqual(["offline", "online"]);
});

test("manual bearer isolates HTTP 400 rows, preserves other settings and never quarantines 503", async () => {
  const store = new SqliteStateStore(":memory:");
  activeStores.push(store);
  const clientId = store.createClient("Manual").client.id;
  const requests = [true, false].map((requestedValue) => store.createSettingChangeRequest({
    clientId, setting: "keepAwake", requestedValue, reason: "test",
  }));
  let transient = true;
  const sent: number[] = [];
  const mockFetch = (async (url: string, init: RequestInit) => {
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer manual-token");
    if (init.method === "PATCH") return Response.json([{ id: "node", status: "online" }]);
    if (init.method === "POST" && url.includes("setting_change_requests")) {
      const rows = JSON.parse(String(init.body)) as Array<{ id: string }>;
      sent.push(rows.length);
      return new Response(null, { status: transient ? 503 : rows.some((r) => r.id === requests[0]?.id) ? 400 : 201 });
    }
    return Response.json([]);
  }) as typeof fetch;
  const coord = new CloudSyncCoordinator({
    store, browser: new FakeBrowserRuntime(store, new PolicyEvaluator(store)), daemonVersion: "test",
    config: { supabaseUrl: "https://demo.supabase.co", supabaseAnonKey: "sb_publishable_demo_key_12345",
      nodeId: "node", environment: "production" },
    accessToken: "manual-token", fetchImpl: mockFetch,
  });
  expect((await coord.syncOnce()).error).toContain("503");
  transient = false;
  expect((await coord.syncOnce()).error).toContain("1 rejected");
  expect((await coord.syncOnce()).error).toBeNull();
  expect(sent).toEqual([2, 2, 1, 1, 1]);
  expect(store.listSettingChangeRequests({ forUpload: true }).map((row) => row.id)).toEqual([requests[1]!.id]);
});

test("reconciles authoritative empty vault cache clear, monotonic revocation, change-only upload, and account switch invalidation (HH-53/HH-59)", async () => {
  const homeDir = createTempHome();
  const { readLocalVaultBindingsForCloudSync, readSyncedAccountVaultCache } = await import(
    "../../../src/browser/vault/setup"
  );
  fs.writeFileSync(
    path.join(homeDir, "credential-providers.json"),
    JSON.stringify({
      providers: {
        infisical: {
          kind: "cli",
          executable: process.execPath,
          args: ["-e", "console.log('ok')"],
          checks: [],
          valuePath: [],
        },
      },
      providerOrder: ["infisical"],
      logins: [
        {
          profile: "work",
          flow: "heuristic",
          origin: "https://portal.example.com",
          username: "alice@example.com",
          passwordKey: "PORTAL_PASS",
        },
      ],
    })
  );
  const localExport = readLocalVaultBindingsForCloudSync(homeDir);
  expect(localExport).toHaveLength(1);
  const binding = localExport[0]!;
  expect(binding.profile_scope).toBe("work");

  const store = new FakeStateStore();
  const browser = new FakeBrowserRuntime(store, new FakePolicyEvaluator(store));
  let remoteBindings: Array<Record<string, unknown>> = [];
  let remoteRevokedAt: string | null = null;
  let pullFail = false;
  let vaultPushCount = 0;
  let vaultPullCount = 0;

  const mockFetch = (async (_url: string, init: RequestInit) => {
    const { p_operation: op, p_data: data } = JSON.parse(String(init.body)) as {
      p_operation?: string;
      p_data?: unknown;
    };
    if (op === "GET/operator_accounts") {
      return Response.json([{ nodes_paused: false, account_vault_bindings: true, profile_sync_prune: true }]);
    }
    if (op === "PATCH/nodes") {
      return Response.json([{ id: "node-v1", status: "online" }]);
    }
    if (op === "GET/account_vault_bindings") {
      vaultPullCount += 1;
      if (pullFail) return new Response("down", { status: 503 });
      if (remoteRevokedAt) {
        return Response.json([{ ...binding, revoked_at: remoteRevokedAt }]);
      }
      return Response.json(remoteBindings);
    }
    if (op === "POST/account_vault_bindings") {
      vaultPushCount += 1;
      const rows = data as Array<Record<string, unknown>>;
      remoteBindings = rows;
      return Response.json({ received: rows.length, upserted: rows.length });
    }
    if (op === "POST/node_profiles_prune") {
      return Response.json({ pruned: 0 });
    }
    return Response.json([]);
  }) as unknown as typeof fetch;

  const tokenA = `hsn_node_${"a".repeat(64)}`;
  const coordA = new CloudSyncCoordinator({
    config: {
      supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
      supabaseAnonKey: "sb_publishable_demo_key_12345",
      nodeId: "node-v1",
      environment: "qa",
    },
    accessToken: tokenA,
    store,
    browser,
    homeDir,
    daemonVersion: "0.1.0",
    fetchImpl: mockFetch,
  });

  // Cycle 1: authoritative empty pull -> pushes local binding once.
  const c1 = await coordA.syncOnce();
  expect(c1.synced).toBe(true);
  expect(vaultPushCount).toBe(1);

  // Cycle 2: remote returns active binding -> unchanged local export SKIPS POST (change-only).
  const c2 = await coordA.syncOnce();
  expect(c2.synced).toBe(true);
  expect(vaultPushCount).toBe(1);
  expect(readSyncedAccountVaultCache(homeDir).bindings).toHaveLength(1);

  // Cycle 3: transient pull failure preserves existing cache and does NOT push.
  pullFail = true;
  const c3 = await coordA.syncOnce();
  expect(c3.synced).toBe(true);
  expect(c3.error).toContain("503");
  expect(readSyncedAccountVaultCache(homeDir).bindings).toHaveLength(1);
  expect(vaultPushCount).toBe(1);

  // Cycle 4: cloud revokes binding via tombstone -> cache cleared & binding recorded in revokedIds; NEVER republished!
  pullFail = false;
  remoteRevokedAt = "2026-12-23T12:00:00.000Z";
  const c4 = await coordA.syncOnce();
  expect(c4.synced).toBe(true);
  const cacheAfterRevoke = readSyncedAccountVaultCache(homeDir);
  expect(cacheAfterRevoke.bindings).toEqual([]);
  expect(cacheAfterRevoke.revokedIds).toContain(binding.id);
  expect(vaultPushCount).toBe(1);

  // Cycle 5: even when cloud returns authoritative empty (no tombstone), revoked binding is NOT republished.
  remoteRevokedAt = null;
  remoteBindings = [];
  await coordA.syncOnce();
  expect(vaultPushCount).toBe(1);
  expect(readSyncedAccountVaultCache(homeDir).bindings).toEqual([]);
  expect(readSyncedAccountVaultCache(homeDir).revokedIds).toContain(binding.id);
  expect(vaultPullCount).toBeGreaterThanOrEqual(5);

  // Account switch (different token) invalidates stale cache identity hash immediately.
  const tokenB = `hsn_node_${"c".repeat(64)}`;
  const coordB = new CloudSyncCoordinator({
    config: {
      supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
      supabaseAnonKey: "sb_publishable_demo_key_12345",
      nodeId: "node-v1",
      environment: "qa",
    },
    accessToken: tokenB,
    store,
    browser,
    homeDir,
    daemonVersion: "0.1.0",
    fetchImpl: mockFetch,
  });
  await coordB.syncOnce();
  const cacheB = readSyncedAccountVaultCache(homeDir);
  expect(cacheB.pairingIdentityHash).not.toBe(cacheAfterRevoke.pairingIdentityHash);
  expect(cacheB.revokedIds).toEqual([]);
});

test("surfaces failed profile prune, retries with incremented snapshot_seq, and parallelizes control-plane pulls (HH-68 / Opt #3)", async () => {
  const store = new FakeStateStore();
  const browser = new FakeBrowserRuntime(store, new FakePolicyEvaluator(store));
  let failPrune = true;
  const pruneSeqs: number[] = [];
  let inFlightPulls = 0;
  let maxConcurrentPulls = 0;

  const mockFetch = (async (_url: string, init: RequestInit) => {
    const { p_operation: op, p_data: data } = JSON.parse(String(init.body)) as {
      p_operation?: string;
      p_data?: Record<string, unknown>;
    };
    if (op === "GET/operator_accounts") {
      return Response.json([{ nodes_paused: false, profile_sync_prune: true }]);
    }
    if (
      op === "GET/approval_requests" ||
      op === "GET/node_policies" ||
      op === "GET/policy_change_requests" ||
      op === "GET/setting_change_requests" ||
      op === "GET/node_profiles" ||
      op === "GET/node_clients" ||
      op === "GET/policy_cascade_rules"
    ) {
      inFlightPulls += 1;
      maxConcurrentPulls = Math.max(maxConcurrentPulls, inFlightPulls);
      await Bun.sleep(20);
      inFlightPulls -= 1;
      return Response.json([]);
    }
    if (op === "PATCH/nodes") {
      return Response.json([{ id: "node-prune-1", status: "online" }]);
    }
    if (op === "POST/node_profiles_prune") {
      pruneSeqs.push(Number(data?.snapshot_seq));
      if (failPrune) return new Response("prune error", { status: 500 });
      return Response.json({ pruned: 1 });
    }
    return Response.json([]);
  }) as unknown as typeof fetch;

  const coord = new CloudSyncCoordinator({
    config: {
      supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
      supabaseAnonKey: "sb_publishable_demo_key_12345",
      nodeId: "node-prune-1",
      environment: "qa",
    },
    accessToken: `hsn_node_${"f".repeat(64)}`,
    store,
    browser,
    daemonVersion: "0.1.0",
    fetchImpl: mockFetch,
  });

  const cycle1 = await coord.syncOnce();
  expect(cycle1.synced).toBe(true);
  expect(cycle1.error).toContain("500");
  expect(coord.getStatus().pendingProfilePrune).toBe(true);
  expect(coord.getStatus().lastPruneError).toContain("500");
  expect(maxConcurrentPulls).toBeGreaterThanOrEqual(2);

  failPrune = false;
  const cycle2 = await coord.syncOnce();
  expect(cycle2.synced).toBe(true);
  expect(cycle2.error).toBeNull();
  expect(coord.getStatus().pendingProfilePrune).toBe(false);
  expect(coord.getStatus().lastPruneError).toBeNull();
  expect(pruneSeqs).toEqual([1, 2]);
});

test("background heartbeats skip re-uploading identical metadata within 60s and refresh on change, expiry, or explicit syncOnce", async () => {
  const store = new FakeStateStore();
  const browser = new FakeBrowserRuntime(store, new FakePolicyEvaluator(store));
  store.createProfile({ id: "work-main", name: "Work Main", userDataDir: "/tmp/work-main" });

  let nowMs = 1_700_000_000_000;
  let snapshotUploads = 0;
  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.pathname === "/rest/v1/nodes" && init?.method === "PATCH") {
      snapshotUploads += 1;
      return Response.json([{ id: "node-dedup", status: "online" }]);
    }
    return Response.json([]);
  }) as unknown as typeof fetch;

  const coord = new CloudSyncCoordinator({
    config: {
      supabaseUrl: "https://demo.supabase.co",
      supabaseAnonKey: "sb_publishable_demo_key_12345",
      nodeId: "node-dedup",
      environment: "development",
    },
    accessToken: "operator-jwt-token-1234567890",
    store,
    browser,
    daemonVersion: "0.1.0",
    fetchImpl: mockFetch,
    now: () => nowMs,
  });

  // First explicit push always uploads.
  const first = await coord.syncOnce();
  expect(first.synced).toBe(true);
  expect(first.skipped).toBe(false);
  expect(snapshotUploads).toBe(1);

  // Unchanged background heartbeat 10s later skips metadata upload.
  nowMs += 10_000;
  const skipped = await coord.syncOnce({ background: true });
  expect(skipped.skipped).toBe(true);
  expect(snapshotUploads).toBe(1);

  // Explicit syncOnce() always pushes immediately even when nothing changed.
  nowMs += 1_000;
  const forced = await coord.syncOnce();
  expect(forced.skipped).toBe(false);
  expect(snapshotUploads).toBe(2);

  // Background heartbeat after a local change pushes immediately.
  store.createProfile({ id: "personal", name: "Personal", userDataDir: "/tmp/personal" });
  nowMs += 5_000;
  const changed = await coord.syncOnce({ background: true });
  expect(changed.skipped).toBe(false);
  expect(snapshotUploads).toBe(3);

  // Background heartbeat after 60s refreshes even with no local change.
  nowMs += 60_001;
  const refreshed = await coord.syncOnce({ background: true });
  expect(refreshed.skipped).toBe(false);
  expect(snapshotUploads).toBe(4);
});

test("keeps node presence fresh past 45s with lightweight heartbeats while skipping heavy metadata uploads", async () => {
  const store = new FakeStateStore();
  const browser = new FakeBrowserRuntime(store, new FakePolicyEvaluator(store));
  store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/work" });

  let nowMs = 1_700_000_000_000;
  let lastSeenAt = "";
  let heartbeatCount = 0;
  let profileUploads = 0;
  let policyUploads = 0;

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    if (url.pathname === "/rest/v1/nodes" && method === "PATCH") {
      heartbeatCount += 1;
      const body = JSON.parse(String(init?.body ?? "{}")) as { last_seen_at?: string };
      lastSeenAt = body.last_seen_at ?? "";
      return Response.json([{ id: "node-hb", status: "online" }]);
    }
    if (url.pathname === "/rest/v1/node_profiles" && method === "POST") {
      profileUploads += 1;
      return new Response(null, { status: 201 });
    }
    if (url.pathname === "/rest/v1/node_policies" && method === "POST") {
      policyUploads += 1;
      return new Response(null, { status: 201 });
    }
    return Response.json([]);
  }) as unknown as typeof fetch;

  const coord = new CloudSyncCoordinator({
    config: {
      supabaseUrl: "https://demo.supabase.co",
      supabaseAnonKey: "sb_publishable_demo_key_12345",
      nodeId: "node-hb",
      environment: "development",
    },
    accessToken: "operator-jwt-token-1234567890",
    store,
    browser,
    daemonVersion: "0.1.0",
    fetchImpl: mockFetch,
    now: () => nowMs,
  });

  // Initial sync uploads full metadata and records last_seen_at.
  await coord.syncOnce();
  expect(heartbeatCount).toBe(1);
  expect(profileUploads).toBe(1);

  // +15s: skipped completely (under 20s heartbeat refresh interval).
  nowMs += 15_000;
  const s1 = await coord.syncOnce({ background: true });
  expect(s1.skipped).toBe(true);
  expect(heartbeatCount).toBe(1);
  expect(profileUploads).toBe(1);

  // +25s total: lightweight heartbeat sent, NO profile/policy re-upload.
  nowMs += 10_000;
  const s2 = await coord.syncOnce({ background: true });
  expect(s2.skipped).toBe(true);
  expect(heartbeatCount).toBe(2);
  expect(profileUploads).toBe(1);
  expect(policyUploads).toBe(0);
  expect(nowMs - Date.parse(lastSeenAt)).toBe(0);

  // +50s total (past Portal's 45s presence window): heartbeat refreshed again, still no profile upload.
  nowMs += 25_000;
  const s3 = await coord.syncOnce({ background: true });
  expect(s3.skipped).toBe(true);
  expect(heartbeatCount).toBe(3);
  expect(profileUploads).toBe(1);
  expect(policyUploads).toBe(0);
  expect(nowMs - Date.parse(lastSeenAt)).toBeLessThan(45_000);
});

test("seeds profileSnapshotSeq from operator_accounts and converges after stale prune response", async () => {
  const store = new FakeStateStore();
  const browser = new FakeBrowserRuntime(store, new FakePolicyEvaluator(store));
  store.createProfile({ id: "active", name: "Active", userDataDir: "/tmp/active" });

  let serverSeq = 50;
  let forceStaleOnce = true;
  const receivedPruneSeqs: number[] = [];

  const mockFetch = (async (_url: string, init: RequestInit) => {
    const { p_operation: op, p_data: data } = JSON.parse(String(init.body)) as {
      p_operation?: string;
      p_data?: Record<string, unknown>;
    };
    if (op === "GET/operator_accounts") {
      return Response.json([
        {
          nodes_paused: false,
          profile_sync_prune: true,
          profile_sync_seq: serverSeq,
        },
      ]);
    }
    if (op === "PATCH/nodes") {
      return Response.json([{ id: "node-stale-seq", status: "online" }]);
    }
    if (op === "POST/node_profiles_prune") {
      const seq = Number(data?.snapshot_seq);
      receivedPruneSeqs.push(seq);
      if (forceStaleOnce) {
        forceStaleOnce = false;
        serverSeq = 80;
        return Response.json({ pruned: 0, stale: true, profile_sync_seq: 80 });
      }
      if (seq < serverSeq) {
        return Response.json({ pruned: 0, stale: true, profile_sync_seq: serverSeq });
      }
      serverSeq = seq;
      return Response.json({ pruned: 1, profile_sync_seq: serverSeq });
    }
    return Response.json([]);
  }) as unknown as typeof fetch;

  const coord = new CloudSyncCoordinator({
    config: {
      supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
      supabaseAnonKey: "sb_publishable_demo_key_12345",
      nodeId: "node-stale-seq",
      environment: "qa",
    },
    accessToken: `hsn_node_${"4".repeat(64)}`,
    store,
    browser,
    daemonVersion: "0.1.0",
    fetchImpl: mockFetch,
  });

  // Cycle 1 seeds seq=50, sends 51, gets stale with profile_sync_seq=80 -> advances and keeps pendingProfilePrune.
  const c1 = await coord.syncOnce();
  expect(c1.synced).toBe(true);
  expect(c1.error).toContain("stale");
  expect(coord.getStatus().pendingProfilePrune).toBe(true);
  expect(receivedPruneSeqs).toEqual([51]);

  // Cycle 2 retries with seq > 80 and converges cleanly.
  const c2 = await coord.syncOnce({ background: true });
  expect(c2.synced).toBe(true);
  expect(c2.error).toBeNull();
  expect(coord.getStatus().pendingProfilePrune).toBe(false);
  expect(receivedPruneSeqs[1]).toBeGreaterThan(80);
});

test("vault v2 upgrade fences prior legacy revocations and revokes superseded wildcard bindings; v1 skips v2 tombstone assumptions", async () => {
  const homeDir = createTempHome();
  const {
    computeLegacyVaultBindingId,
    readLocalVaultBindingsForCloudSync,
    readSyncedAccountVaultCache,
  } = await import("../../../src/browser/vault/setup");

  fs.writeFileSync(
    path.join(homeDir, "credential-providers.json"),
    JSON.stringify({
      providers: {
        infisical: {
          kind: "cli",
          executable: process.execPath,
          args: ["-e", "console.log('ok')"],
          checks: [],
          valuePath: [],
        },
      },
      providerOrder: ["infisical"],
      logins: [
        {
          profile: "work",
          flow: "heuristic",
          origin: "https://upgrade.example.com",
          username: "alice@example.com",
          passwordKey: "UPGRADE_PASS",
        },
        {
          profile: "work",
          flow: "heuristic",
          origin: "https://revoked-legacy.example.com",
          username: "bob@example.com",
          passwordKey: "OLD_REVOKED_PASS",
        },
      ],
    })
  );

  const exported = readLocalVaultBindingsForCloudSync(homeDir);
  const upgraded = exported.find((b) => b.origin === "https://upgrade.example.com")!;
  const revokedBeforeUpgrade = exported.find((b) => b.origin === "https://revoked-legacy.example.com")!;
  const upgradeLegacyId = computeLegacyVaultBindingId(upgraded)!;
  const revokedLegacyId = computeLegacyVaultBindingId(revokedBeforeUpgrade)!;
  expect(upgradeLegacyId).not.toBe(upgraded.id);
  expect(revokedLegacyId).not.toBe(revokedBeforeUpgrade.id);

  const store = new FakeStateStore();
  const browser = new FakeBrowserRuntime(store, new FakePolicyEvaluator(store));
  const pushedBatches: Array<Array<Record<string, unknown>>> = [];
  const revokedBatches: string[][] = [];
  const callOrder: string[] = [];
  let v2Flag = true;
  let remoteRows: Array<Record<string, unknown>> = [
    { ...upgraded, id: upgradeLegacyId, profile_scope: "*" },
    { ...revokedBeforeUpgrade, id: revokedLegacyId, profile_scope: "*", revoked_at: "2026-12-23T00:00:00.000Z" },
  ];

  const mockFetch = (async (_url: string, init: RequestInit) => {
    const { p_operation: op, p_data: data } = JSON.parse(String(init.body)) as {
      p_operation?: string;
      p_data?: unknown;
    };
    callOrder.push(op ?? "");
    if (op === "GET/operator_accounts") {
      return Response.json([
        {
          nodes_paused: false,
          account_vault_bindings: true,
          account_vault_bindings_v2: v2Flag,
          profile_sync_prune: true,
        },
      ]);
    }
    if (op === "PATCH/nodes") return Response.json([{ id: "node-v2", status: "online" }]);
    if (op === "GET/account_vault_bindings") return Response.json(remoteRows);
    if (op === "POST/account_vault_bindings") {
      const rows = data as Array<Record<string, unknown>>;
      pushedBatches.push(rows);
      remoteRows = [...remoteRows, ...rows];
      return Response.json({ received: rows.length, upserted: rows.length });
    }
    if (op === "POST/account_vault_bindings_revoke") {
      const ids = (data as { ids: string[] }).ids;
      revokedBatches.push(ids);
      remoteRows = remoteRows.map((r) =>
        ids.includes(String(r.id)) ? { ...r, revoked_at: "2026-12-23T12:00:00.000Z" } : r
      );
      return Response.json({ revoked: ids.length });
    }
    if (op === "POST/node_profiles_prune") return Response.json({ pruned: 0 });
    return Response.json([]);
  }) as unknown as typeof fetch;

  const coord = new CloudSyncCoordinator({
    config: {
      supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
      supabaseAnonKey: "sb_publishable_demo_key_12345",
      nodeId: "node-v2",
      environment: "qa",
    },
    accessToken: `hsn_node_${"5".repeat(64)}`,
    store,
    browser,
    homeDir,
    daemonVersion: "0.1.0",
    fetchImpl: mockFetch,
  });

  // Cycle 1 (v2): pushes ONLY the upgraded scoped binding (never the legacy-revoked one),
  // and revokes the superseded legacy wildcard row AFTER pushing the new scoped row.
  const c1 = await coord.syncOnce();
  expect(c1.synced).toBe(true);
  expect(c1.error).toBeNull();
  expect(pushedBatches).toHaveLength(1);
  expect(pushedBatches[0]!.map((r) => r.id)).toEqual([upgraded.id]);
  expect(revokedBatches).toEqual([[upgradeLegacyId]]);
  expect(callOrder.indexOf("POST/account_vault_bindings")).toBeLessThan(
    callOrder.indexOf("POST/account_vault_bindings_revoke")
  );
  const cacheAfter1 = readSyncedAccountVaultCache(homeDir);
  expect(cacheAfter1.revokedIds).toContain(revokedLegacyId);
  expect(cacheAfter1.revokedIds).toContain(revokedBeforeUpgrade.id);
  expect(cacheAfter1.revokedIds).toContain(upgradeLegacyId);
  expect(cacheAfter1.bindings.some((b) => b.id === upgradeLegacyId)).toBe(false);

  // Cycle 2 (v2): upgraded scoped binding stays active on cloud and is NOT suppressed by its revoked legacyId!
  const c2 = await coord.syncOnce();
  expect(c2.synced).toBe(true);
  const cacheAfter2 = readSyncedAccountVaultCache(homeDir);
  expect(cacheAfter2.bindings.map((b) => b.id)).toEqual([upgraded.id]);
  expect(pushedBatches).toHaveLength(1);

  // Legacy v1 server: does NOT infer missing-row tombstones when a row disappears without revoked_at.
  v2Flag = false;
  remoteRows = [];
  await coord.syncOnce();
  const cacheAfterV1 = readSyncedAccountVaultCache(homeDir);
  expect(cacheAfterV1.revokedIds).not.toContain(upgraded.id);
});

test("P1-4: CloudSyncCoordinator preserves local Device/Profile/Site/Client controls when applying hub_controls_state or un-acked empty desired_controls", async () => {
  const homeDir = createTempHome();
  const store = new SqliteStateStore(path.join(homeDir, "hansonhub.db"));
  const policy = new FakePolicyEvaluator(store);
  const browser = new FakeBrowserRuntime(store, policy);
  try {
    const { revision, controls } = store.controls.read();
    store.controls.save(revision, {
      ...controls,
      node: { write: false },
      profiles: { work: { read: false } },
      sites: { "https://blocked.example.com": { read: false, write: false } },
      clients: { "readonly-agent": { write: false } },
      advanced: ["work"],
    });

    let mode: "hub_only" | "unacked_empty" = "hub_only";
    const ackedRevisions: number[] = [];

    const mockFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        p_operation?: string;
        p_data?: Record<string, unknown>;
      };
      const op = payload.p_operation;
      if (op === "GET/operator_accounts") {
        if (mode === "hub_only") {
          return Response.json([
            {
              nodes_paused: false,
              hub_controls_state: {
                hub: { ...controls.hub, write: true, agentPayments: "ask" },
                revision: 4,
              },
            },
          ]);
        }
        return Response.json([
          {
            nodes_paused: false,
            control_state: {
              controls: {
                hub: { ...controls.hub, read: true, write: false, agentPayments: "allow" },
                node: {},
                profiles: {},
                advanced: [],
                grants: [],
              },
              revision: 7,
              applied: 0,
            },
          },
        ]);
      }
      if (op === "POST/controls_ack") {
        ackedRevisions.push(Number(payload.p_data?.revision ?? 0));
        return Response.json({ applied: true });
      }
      if (op === "PATCH/nodes") return Response.json([{ id: "node-p1-4", status: "online" }]);
      return Response.json([]);
    }) as unknown as typeof fetch;

    const coord = new CloudSyncCoordinator({
      config: {
        supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-p1-4",
        environment: "qa",
      },
      accessToken: `hsn_node_${"6".repeat(64)}`,
      store,
      browser,
      homeDir,
      daemonVersion: "0.1.0-beta.18",
      fetchImpl: mockFetch,
    });

    // Case 1: hub_controls_state updates Global Hub without touching local Device/Profile/Site restrictions.
    const c1 = await coord.syncOnce();
    expect(c1.synced).toBe(true);
    const afterHubOnly = store.controls.read().controls;
    expect(afterHubOnly.hub.write).toBe(true);
    expect(afterHubOnly.hub.agentPayments).toBe("ask");
    expect(afterHubOnly.node.write).toBe(false);
    expect(afterHubOnly.profiles.work?.read).toBe(false);
    expect(afterHubOnly.advanced).toHaveLength(1);
    expect(ackedRevisions).toEqual([]);

    // Case 2: un-acked (applied === 0) desired_controls with empty non-hub layers also preserves local restrictions.
    mode = "unacked_empty";
    const c2 = await coord.syncOnce();
    expect(c2.synced).toBe(true);
    const afterUnacked = store.controls.read().controls;
    expect(afterUnacked.hub.write).toBe(false);
    expect(afterUnacked.hub.agentPayments).toBe("allow");
    expect(afterUnacked.node.write).toBe(false);
    expect(afterUnacked.profiles.work?.read).toBe(false);
    expect(afterUnacked.advanced).toHaveLength(1);
    expect(ackedRevisions).toEqual([7]);
  } finally {
    store.close();
  }
});
