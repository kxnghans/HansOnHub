import { describe, expect, test } from "bun:test";
import { CloudSyncCoordinator } from "../../../src/cloud/coordinator";
import { SupabaseControlPlaneClient } from "../../../src/cloud/sync";
import { FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore } from "../server/fakes";

describe("Cloud sync step 4 resilience", () => {
  test("isolates a failing pull RPC without aborting outbound pushes or node heartbeat", async () => {
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const profile = store.createProfile({
      id: "work-main",
      name: "Work Main",
      userDataDir: "/tmp/work-main",
    });
    const client = store.createClient("Claude Code").client;
    store.createApproval({
      clientId: client.id,
      profileId: profile.id,
      origin: "https://example.com",
      actionType: "upload_file",
      targetHash: "hash-1",
      targetSummary: "Large file upload (6 GiB > 5 GiB auto-allow)",
      ttlSeconds: 300,
    });

    const token = "hsn_node_" + "c".repeat(64);
    const operations: string[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(String(init.body)) as { p_operation: string };
      operations.push(payload.p_operation);
      if (payload.p_operation === "GET/operator_accounts") {
        return Response.json([{ nodes_paused: false, notifications_v2: true }]);
      }
      if (payload.p_operation === "GET/policy_cascade_rules") {
        return Response.json({ error: "transient outage" }, { status: 503 });
      }
      if (payload.p_operation === "PATCH/nodes") {
        return Response.json([{ id: "node-resilient", status: "online" }]);
      }
      return Response.json([]);
    }) as unknown as typeof fetch;

    const coordinator = new CloudSyncCoordinator({
      config: {
        supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-resilient",
        environment: "production",
      },
      accessToken: token,
      store,
      browser,
      daemonVersion: "0.2.0",
      fetchImpl,
      getVaultHealth: () => [
        { id: "bitwarden", label: "Bitwarden", installed: true, state: "ready", configured: true, mappedCount: 3 },
      ],
      getPaymentHealth: () => [
        { id: "bitwarden", label: "Bitwarden Cards", installed: true, state: "ready", configured: true, cardCount: 2 },
      ],
    });

    const result = await coordinator.syncOnce();
    expect(result.synced).toBe(true);
    expect(result.error).toContain("pullPolicyCascadeRules");
    expect(operations).toContain("PATCH/nodes");
    expect(operations).toContain("POST/approval_requests");
  });

  test("preserves real action_type and syncs allowlisted vault_health when notifications_v2 is advertised", async () => {
    const token = "hsn_node_" + "d".repeat(64);
    const seen = new Map<string, unknown>();
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(String(init.body)) as { p_operation: string; p_data: unknown };
      seen.set(payload.p_operation, payload.p_data);
      if (payload.p_operation === "GET/operator_accounts") {
        return Response.json([{ nodes_paused: false, notifications_v2: true }]);
      }
      if (payload.p_operation === "PATCH/nodes") {
        return Response.json([{ id: "node-v2", status: "online" }]);
      }
      return Response.json([]);
    }) as unknown as typeof fetch;

    const syncClient = new SupabaseControlPlaneClient(
      {
        supabaseUrl: "https://mlsvewqfkhqfktwiaebn.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-v2",
        environment: "production",
      },
      { fetchImpl }
    );

    await syncClient.pullAccountSyncState(token);
    await syncClient.pushMetadataSnapshot(token, {
      nodeId: "node-v2",
      nodeName: "MacBook",
      platform: "darwin",
      daemonVersion: "0.2.0",
      approvals: [
        {
          id: "apr_up",
          clientId: "cli_1",
          profileId: "work",
          origin: "https://example.com",
          actionType: "upload_file",
          status: "pending",
          expiresAt: "2026-12-30T00:00:00.000Z",
        },
        {
          id: "apr_sub",
          clientId: "cli_1",
          profileId: "work",
          origin: "https://example.com",
          actionType: "submit",
          status: "pending",
          expiresAt: "2026-12-30T00:00:00.000Z",
        },
      ],
      detectedVaults: [
        { id: "infisical", label: "Infisical", installed: true, state: "ready", configured: true, mappedCount: 5, setupHint: "/secret/path" },
      ],
      detectedPayments: [
        { id: "bitwarden", label: "Bitwarden Cards", installed: true, state: "ready", configured: true, cardCount: 2, setupHint: "secret-uuid" },
      ],
    });

    const nodePatch = seen.get("PATCH/nodes") as { vault_health?: Record<string, unknown> };
    expect(nodePatch.vault_health).toEqual({
      detected_vaults: [{ id: "infisical", state: "ready", configured: true, mappedCount: 5 }],
      detected_payments: [{ id: "bitwarden", state: "ready", configured: true, cardCount: 2 }],
    });
    expect(JSON.stringify(nodePatch)).not.toContain("/secret/path");
    expect(JSON.stringify(nodePatch)).not.toContain("secret-uuid");

    const approvalsPost = seen.get("POST/approval_requests") as Array<{ action_type: string }>;
    expect(approvalsPost.map((a) => a.action_type)).toEqual(["upload_file", "submit"]);
  });
});
