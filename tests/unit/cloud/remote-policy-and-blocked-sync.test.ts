import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CloudSyncCoordinator } from "../../../src/cloud/coordinator";
import { SupabaseControlPlaneClient } from "../../../src/cloud/sync";
import { PolicyEvaluator } from "../../../src/core/policy";
import { SqliteStateStore } from "../../../src/core/store";
import { FakeBrowserRuntime } from "../server/fakes";

const tempDirs: string[] = [];
const activeStores: SqliteStateStore[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-remote-sync-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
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

describe("Bidirectional remote policy sync and blocked companion origin sync", () => {
  test("pushes sanitized blockedOrigins to node_blocked_origins and reconciles active/revoked cloud policies into SQLite without reactivating revoked clients", async () => {
    const dir = createTempDir();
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

    // Pre-grant an origin on localClient that will be revoked remotely via source=cloud.
    store.upsertPolicy({
      clientId: localClient.id,
      profileId: profile.id,
      origin: "https://legacy.example.com",
      readAllowed: true,
      interactMode: "deny",
    });

    // Record a blocked companion origin on the browser runtime.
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
            // Active cloud policy for a brand-new OAuth client -> auto-provision client & grant locally.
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
            // Revoked cloud policy -> must revoke localClient's grant on legacy.example.com.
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
            // Cloud policy targeting a locally revoked client -> MUST be ignored; client stays revoked!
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
    expect(store.getActivePolicy(remoteGrant.clientId, "work", remoteGrant.origin)?.actionRules).toEqual({ click: "block" });

    // 1. Verify blockedOrigins were upserted with canonical origin only and zero path/query leaks.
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

    // 2. Verify pullRemotePolicies queried source=eq.cloud.
    const policyPull = recorded.find(
      (r) => r.method === "GET" && r.pathname === "/rest/v1/node_policies"
    );
    expect(policyPull?.search).toContain("node_id=eq.node-sync-1");
    expect(policyPull?.search).toContain("source=eq.cloud");

    // 3. Verify new OAuth client was provisioned cleanly and granted https://docs.example.com (canonical).
    const provisionedOAuth = store.getClient("oauth_remote_abc123");
    expect(provisionedOAuth).not.toBeNull();
    expect(provisionedOAuth?.tokenPrefix).toBe("oauth");
    const activeGrant = store.getActivePolicy("oauth_remote_abc123", "work", "https://docs.example.com");
    expect(activeGrant?.readAllowed).toBe(true);
    expect(activeGrant?.interactMode).toBe("approve");

    // 4. Verify revoked cloud policy revoked the local grant.
    expect(store.getActivePolicy(localClient.id, "work", "https://legacy.example.com")).toBeNull();

    // 5. Verify revoked client was NOT reactivated or granted any policy.
    expect(store.getClient(revokedClient.id)?.revokedAt).not.toBeNull();
    expect(
      store.getActivePolicy(revokedClient.id, "work", "https://should-not-grant.example.com")
    ).toBeNull();
  });

  test("preserves Control Portal revocation of a synced local grant across syncOnce cycles (pull before push)", async () => {
    const dir = createTempDir();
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

    // Simulate a stateful Supabase `node_policies` table where `on_conflict=id` upserts
    // overwrite `revoked_at` if local push runs before remote pull.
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

    // Seed Supabase as if the operator clicked Revoke in Control Portal on the synced local grant.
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
        const rows = Array.from(supabasePolicies.values()).filter((row) => row.source === "cloud");
        return Response.json(rows);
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

    // A second sync cycle must also keep the policy revoked in both SQLite and Supabase.
    const cycle2 = await coordinator.syncOnce();
    expect(cycle2.synced).toBe(true);
    expect(store.getActivePolicy(client.id, "work", "https://portal.example.com")).toBeNull();
    expect(supabasePolicies.get(localPolicy.id)?.revoked_at).not.toBeNull();
  });

  test("pullRemotePolicies stays zero-network in Guest Mode", async () => {
    let calls = 0;
    const client = new SupabaseControlPlaneClient(null, {
      fetchImpl: (async () => {
        calls += 1;
        return Response.json([]);
      }) as unknown as typeof fetch,
    });
    expect(await client.pullRemotePolicies("unused-token", "node-1")).toEqual([]);
    expect(calls).toBe(0);
  });
});
