import { createDefaultProfileRuntimeState } from "../../../packages/contracts/src/profile-runtime-state";
import { afterEach, describe, expect, test } from "bun:test";
import { SupabaseControlPlaneClient } from "../../../src/cloud/sync";
import { ApprovalActionTypeSchema, CLOUD_APPROVAL_ACTION_SUMMARIES, type CloudConfig } from "../../../src/contracts/cloud";
import { HansonError } from "../../../src/contracts/schemas";

interface RecordedRequest {
  method: string;
  pathname: string;
  search: string;
  apikey: string | null;
  authorization: string | null;
  prefer: string | null;
  body: unknown;
}

const activeServers: Array<{ stop(closeActiveConnections?: boolean): void }> = [];

afterEach(() => {
  while (activeServers.length > 0) {
    activeServers.pop()?.stop(true);
  }
});

describe("SupabaseControlPlaneClient", () => {
  test("reads mixed approval actions, skipping only unknown, expired and other-node decisions", async () => {
    const actions = ApprovalActionTypeSchema.options;
    const rows = actions.map((action, index) => ({
      id: `apr_${index}`, node_id: "node-alpha", client_id: "client", profile_id: "work",
      origin: "https://example.org", action_type: action, target_summary: "",
      status: index % 2 ? "denied" as const : "approved" as const,
      decided_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString(),
    }));
    const response = [
      ...rows.slice(0, 3),
      { ...rows[0], id: "future", action_type: "future_action" },
      { ...rows[0], id: "foreign", node_id: "node-beta", action_type: "paste" },
      { ...rows[0], id: "expired", expires_at: "2000-01-01T00:00:00Z", action_type: "check" },
      ...rows.slice(3),
    ];
    const client = new SupabaseControlPlaneClient({
      supabaseUrl: "https://hansonhub.supabase.co", supabaseAnonKey: "sb_publishable_demo_key_12345",
      nodeId: "node-alpha", environment: "production",
    }, { fetchImpl: (async () => Response.json(response)) as unknown as typeof fetch });
    const decisions = await client.pullApprovalDecisions("jwt_token");
    expect(decisions.map((row) => row.actionType)).toEqual(actions);
    expect(decisions.map((row) => row.status)).toEqual(rows.map((row) => row.status));
    for (const decision of decisions) {
      expect(decision.targetSummary).toBe(CLOUD_APPROVAL_ACTION_SUMMARIES[decision.actionType]);
    }
  });

  test("projects uploads for both notifications_v2 and older approval tables", async () => {
    const token = "hsn_node_" + "c".repeat(64);
    const actions = ["type", "fill_form", "paste", "check", "uncheck", "wait", "evaluate", "submit"] as const;
    for (const notifications of [true, false]) {
      let uploaded: { action_type: string; target_summary: string }[] = [];
      const fetchImpl = (async (_url: string, init: RequestInit) => {
        const { p_operation, p_data } = JSON.parse(String(init.body));
        if (p_operation === "GET/operator_accounts") {
          return Response.json([{ nodes_paused: false, notifications_v2: notifications }]);
        }
        if (p_operation === "POST/approval_requests") uploaded = p_data;
        return Response.json([{ id: "node-alpha", status: "online" }]);
      }) as unknown as typeof fetch;
      const client = new SupabaseControlPlaneClient({
        supabaseUrl: "https://hansonhub.supabase.co", supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-alpha", environment: "production",
      }, { fetchImpl });
      await client.pullAccountSyncState(token);
      await client.pushMetadataSnapshot(token, {
        nodeId: "node-alpha", nodeName: "Work", platform: "win32", daemonVersion: "0.1.0-beta.21",
        approvals: actions.map((actionType) => ({
          id: `apr_${actionType}`, clientId: "client", profileId: "work", origin: "https://example.org",
          actionType, targetSummary: "private selector", targetHash: "private hash", status: "pending",
          expiresAt: new Date(Date.now() + 60_000).toISOString(), decidedAt: null,
        })),
      });
      expect(uploaded.map((row) => row.action_type)).toEqual([
        "type", "fill", "fill", "select", "select", "click", "click", notifications ? "submit" : "click",
      ]);
      expect(uploaded.map((row) => row.target_summary)).toEqual(actions.map((action) => CLOUD_APPROVAL_ACTION_SUMMARIES[action]));
      expect(JSON.stringify(uploaded)).not.toContain("private");
    }
  });

  test("negotiates profile protection and pending events with paired endpoints", async () => {
    const token = "hsn_node_" + "b".repeat(64);
    for (const upgraded of [false, true]) {
      const batches = new Map<string, unknown>();
      const fetchImpl = (async (_url: string, init: RequestInit) => {
        const { p_operation, p_data } = JSON.parse(String(init.body));
        batches.set(p_operation, p_data);
        if (p_operation === "GET/operator_accounts") {
          return Response.json([{ nodes_paused: false, portal_metadata: upgraded, runtime_stream_metadata: upgraded, profile_runtime_state: upgraded }]);
        }
        return Response.json([{ id: "node-alpha", status: "online" }]);
      }) as unknown as typeof fetch;
      const client = new SupabaseControlPlaneClient({
        supabaseUrl: "https://hansonhub.supabase.co", supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-alpha", environment: "production",
      }, { fetchImpl });
      await client.pullAccountSyncState(token);
      await client.pushMetadataSnapshot(token, {
        nodeId: "node-alpha", nodeName: "Work", platform: "win32", daemonVersion: "test",
        profiles: [{ profileId: "work", isProtected: true, browserRunning: true, browserKind: "edge", streamMode: null, runtimeState: createDefaultProfileRuntimeState("work") }],
        auditEvents: [{ id: "event1", ts: new Date().toISOString(), action: "mcp.interact",
          decision: "pending_approval", reasonCode: "APPROVAL_REQUIRED" }],
      });
      expect(batches.get("POST/audit_events")).toMatchObject([{ decision: upgraded ? "pending_approval" : "deny" }]);
      const [profile] = batches.get("POST/node_profiles") as Record<string, unknown>[];
      expect(profile?.runtime_state).toEqual(upgraded ? createDefaultProfileRuntimeState("work") : undefined);
      if (upgraded) expect(profile).toMatchObject({ browser_running: true, browser_kind: "edge", stream_mode: null });
      else for (const key of ["browser_running", "browser_kind", "stream_mode"]) expect(profile).not.toHaveProperty(key);
      expect(JSON.stringify(batches.get("POST/node_profiles")).includes('"is_protected":true')).toBe(upgraded);
    }
  });

  test("makes zero outbound network calls in Guest Mode (config = null)", async () => {
    let fetchCallCount = 0;
    const countingFetch = (async () => {
      fetchCallCount += 1;
      return new Response("unexpected", { status: 500 });
    }) as unknown as typeof fetch;

    const client = new SupabaseControlPlaneClient(null, { fetchImpl: countingFetch });

    const health = await client.healthCheck();
    expect(health.mode).toBe("guest");
    expect(health.configured).toBe(false);
    expect(health.reachable).toBeNull();

    const pushResult = await client.pushMetadataSnapshot("token-unused", {
      nodeId: "node-guest",
      nodeName: "Local",
      platform: "win32",
      daemonVersion: "0.1.0",
    });
    expect(pushResult.synced).toBe(false);
    expect(pushResult.skipped).toBe(true);
    expect(pushResult.mode).toBe("guest");

    const approvals = await client.pullApprovalDecisions("token-unused", "node-guest");
    expect(approvals).toEqual([]);
    expect(await client.pullRemotePolicies("token-unused", "node-guest")).toEqual([]);
    expect(fetchCallCount).toBe(0);
  });

  test("rejects privileged keys in constructor and enforces configured nodeId binding", async () => {
    const privilegedConfig: CloudConfig = {
      supabaseUrl: "https://hansonhub.supabase.co",
      supabaseAnonKey: "sb_secret_NEVER_ALLOWED_ON_CLIENT",
      nodeId: "node-alpha",
      environment: "production",
    };

    expect(() => new SupabaseControlPlaneClient(privilegedConfig)).toThrow(HansonError);

    let fetchCount = 0;
    const countingFetch = (async () => {
      fetchCount += 1;
      return new Response("unexpected", { status: 500 });
    }) as unknown as typeof fetch;

    // Unpaired config (nodeId: null) cannot push or pull.
    const unpairedClient = new SupabaseControlPlaneClient(
      {
        supabaseUrl: "https://hansonhub.supabase.co",
        supabaseAnonKey: "sb_publishable_valid_client_key",
        nodeId: null,
        environment: "development",
      },
      { fetchImpl: countingFetch }
    );

    await expect(
      unpairedClient.pushMetadataSnapshot("jwt_token", {
        nodeId: "node-alpha",
        nodeName: "Box",
        platform: "win32",
        daemonVersion: "0.1.0",
      })
    ).rejects.toThrow(HansonError);

    await expect(unpairedClient.pullApprovalDecisions("jwt_token")).rejects.toThrow(HansonError);

    // Paired config rejects mismatched nodeId on both push and pull.
    const pairedClient = new SupabaseControlPlaneClient(
      {
        supabaseUrl: "https://hansonhub.supabase.co",
        supabaseAnonKey: "sb_publishable_valid_client_key",
        nodeId: "node-alpha",
        environment: "development",
      },
      { fetchImpl: countingFetch }
    );

    await expect(
      pairedClient.pushMetadataSnapshot("jwt_token", {
        nodeId: "node-other",
        nodeName: "Box",
        platform: "win32",
        daemonVersion: "0.1.0",
      })
    ).rejects.toThrow(HansonError);

    await expect(pairedClient.pullApprovalDecisions("jwt_token", "node-other")).rejects.toThrow(
      HansonError
    );
    expect(fetchCount).toBe(0);
  });

  test("pushes strictly sanitized snapshots and pulls PostgREST offset-timestamped approvals", async () => {
    const recorded: RecordedRequest[] = [];
    const anonKey = "sb_publishable_mock_anon_key_1234";
    const accessToken = "jwt_operator_access_token_5678";
    const futureExpiry = new Date(Date.now() + 30 * 60_000)
      .toISOString()
      .replace("Z", "+00:00");
    const pastExpiry = new Date(Date.now() - 60_000).toISOString().replace("Z", "+00:00");

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        let parsedBody: unknown = null;
        if (request.method !== "GET") {
          const text = await request.text();
          parsedBody = text ? (JSON.parse(text) as unknown) : null;
        }

        recorded.push({
          method: request.method,
          pathname: url.pathname,
          search: url.search,
          apikey: request.headers.get("apikey"),
          authorization: request.headers.get("authorization"),
          prefer: request.headers.get("prefer"),
          body: parsedBody,
        });

        if (request.method === "GET" && url.pathname === "/auth/v1/health") {
          return Response.json({ name: "GoTrue", version: "v2.199.0" });
        }

        if (request.method === "PATCH" && url.pathname === "/rest/v1/nodes") {
          return Response.json([{ id: "node-alpha", status: "online" }]);
        }

        if (request.method === "GET" && url.pathname === "/rest/v1/approval_requests") {
          // Return real PostgreSQL/PostgREST `+00:00` timestamps plus one expired row to verify filtering.
          return Response.json([
            {
              id: "apr_cloud_1",
              node_id: "node-alpha",
              client_id: "cli_1",
              profile_id: "default",
              origin: "https://portal.example.com/extra/path?leak=1",
              action_type: "click",
              target_summary: "Click action on approved origin",
              status: "approved",
              decided_at: "2026-06-01T12:10:00.123456+00:00",
              expires_at: futureExpiry,
            },
            {
              id: "apr_expired_ignored",
              node_id: "node-alpha",
              client_id: "cli_1",
              profile_id: "default",
              origin: "https://portal.example.com",
              action_type: "click",
              target_summary: "Click action on approved origin",
              status: "approved",
              decided_at: "2026-06-01T12:00:00+00:00",
              expires_at: pastExpiry,
            },
          ]);
        }

        return new Response(null, { status: 204 });
      },
    });
    activeServers.push(server);

    const config: CloudConfig = {
      supabaseUrl: `http://127.0.0.1:${server.port}`,
      supabaseAnonKey: anonKey,
      nodeId: "node-alpha",
      environment: "development",
    };

    const client = new SupabaseControlPlaneClient(config);

    // 1. Health check
    const status = await client.healthCheck();
    expect(status.mode).toBe("connected");
    expect(status.reachable).toBe(true);
    expect(status.latencyMs).not.toBeNull();
    expect(status.lastError).toBeNull();

    // 2. Push sanitized metadata snapshot
    const pushResult = await client.pushMetadataSnapshot(accessToken, {
      nodeId: "node-alpha",
      nodeName: "Operator PC",
      platform: "win32",
      daemonVersion: "0.1.0",
      syncedAt: "2026-06-01T12:00:00.000Z",
      profiles: [
        {
          profileId: "default",
          displayName: "Default Profile",
          healthStatus: "authenticated",
          lastHealthCheckAt: "2026-06-01T11:59:00.000Z",
        },
        ...Array.from({ length: 100 }, (_, i) => ({ profileId: "extra-" + i })),
      ],
      policies: [
        {
          id: "pol_1",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://portal.example.com/secret?x=1",
          readAllowed: true,
          interactMode: "approve",
          expiresAt: "2026-06-02T12:00:00+00:00",
        },
      ],
      approvals: [
        {
          id: "apr_1",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://portal.example.com/submit",
          actionType: "submit",
          targetHash: "private_local_hash_must_not_upload",
          targetSummary: "Submit input[name=ssn] hsn_secret_token_99999999",
          status: "pending",
          expiresAt: "2026-06-01T12:15:00.000Z",
        },
      ],
      auditEvents: [
        {
          id: "aud_local_42",
          ts: "2026-06-01T11:58:00.000Z",
          clientId: "cli_1",
          profileId: "default",
          action: "navigate",
          origin: "https://portal.example.com/dashboard?tab=1",
          decision: "allow",
          reasonCode: "POLICY_ALLOWED",
        },
      ],
    });

    expect(pushResult.synced).toBe(true);
    expect(pushResult.counts).toEqual({
      profiles: 101,
      policies: 1,
      approvals: 1,
      auditEvents: 1,
    });

    const batches = recorded.filter((r) => r.pathname === "/rest/v1/node_profiles");
    expect(batches.map((r) => Array.isArray(r.body) && r.body.length)).toEqual([100, 1]);
    expect(JSON.stringify(batches[1]?.body)).toContain("extra-99");

    // Heartbeat must filter out revoked nodes and request representation to confirm a match.
    const nodePatch = recorded.find((r) => r.method === "PATCH" && r.pathname === "/rest/v1/nodes");
    expect(nodePatch?.apikey).toBe(anonKey);
    expect(nodePatch?.authorization).toBe(`Bearer ${accessToken}`);
    expect(nodePatch?.search).toContain("status=neq.revoked");
    expect(nodePatch?.search).toContain("select=id,status");
    expect(nodePatch?.prefer).toBe("return=representation");
    expect(JSON.stringify(nodePatch?.body)).not.toContain("pairing_token_hash");

    // Policy upload carries canonical origin and normalized expires_at.
    const policyPost = recorded.find((r) => r.pathname === "/rest/v1/node_policies");
    expect(JSON.stringify(policyPost?.body)).toContain('"origin":"https://portal.example.com"');
    expect(JSON.stringify(policyPost?.body)).toContain('"expires_at":"2026-06-02T12:00:00.000Z"');
    expect(JSON.stringify(policyPost?.body)).not.toContain("/secret");

    // Approval upload omits target_hash, uses fixed action summary, and ignores duplicates on retry.
    const approvalPost = recorded.find((r) => r.pathname === "/rest/v1/approval_requests");
    expect(approvalPost?.prefer).toBe("resolution=ignore-duplicates,return=minimal");
    expect(JSON.stringify(approvalPost?.body)).toContain('"action_type":"click"');
    expect(JSON.stringify(approvalPost?.body)).toContain(
      `"target_summary":"${CLOUD_APPROVAL_ACTION_SUMMARIES.submit}"`
    );
    expect(JSON.stringify(approvalPost?.body)).not.toContain("target_hash");
    expect(JSON.stringify(approvalPost?.body)).not.toContain("private_local_hash");
    expect(JSON.stringify(approvalPost?.body)).not.toContain("ssn");
    expect(JSON.stringify(approvalPost?.body)).not.toContain("hsn_secret_token_99999999");

    // Audit upload deduplicates on (node_id, local_event_id).
    const auditPost = recorded.find((r) => r.pathname === "/rest/v1/audit_events");
    expect(auditPost?.search).toContain("on_conflict=node_id,local_event_id");
    expect(auditPost?.prefer).toBe("resolution=ignore-duplicates,return=minimal");
    expect(JSON.stringify(auditPost?.body)).toContain('"local_event_id":"aud_local_42"');

    // 3. Pull approval decisions (validates PostgREST query filters, +00:00 normalization, and expiry filter)
    const decisions = await client.pullApprovalDecisions(accessToken);
    const pullGet = recorded.find(
      (r) => r.method === "GET" && r.pathname === "/rest/v1/approval_requests"
    );
    expect(pullGet?.search).toContain("decided_at=not.is.null");
    expect(pullGet?.search).toContain("expires_at=gt.");
    expect(pullGet?.search).not.toContain("target_hash");

    expect(decisions).toHaveLength(1);
    expect(decisions[0]?.id).toBe("apr_cloud_1");
    expect(decisions[0]?.origin).toBe("https://portal.example.com");
    expect(decisions[0]?.status).toBe("approved");
    expect(decisions[0]?.decidedAt).toBe("2026-06-01T12:10:00.123Z");
    expect(decisions[0]?.expiresAt.endsWith("Z")).toBe(true);
  });

  test("fails closed before writing child data when node heartbeat matches zero rows (missing or revoked)", async () => {
    const visitedPaths: string[] = [];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request) {
        visitedPaths.push(`${request.method} ${new URL(request.url).pathname}`);
        // Simulate revoked or missing node: PostgREST returns empty representation array.
        return Response.json([]);
      },
    });
    activeServers.push(server);

    const client = new SupabaseControlPlaneClient({
      supabaseUrl: `http://127.0.0.1:${server.port}`,
      supabaseAnonKey: "sb_publishable_revoked_node_test",
      nodeId: "node-revoked",
      environment: "development",
    });

    let caught: unknown = null;
    try {
      await client.pushMetadataSnapshot("jwt_token", {
        nodeId: "node-revoked",
        nodeName: "Revoked Box",
        platform: "win32",
        daemonVersion: "0.1.0",
        profiles: [
          {
            profileId: "default",
            displayName: "Default",
            healthStatus: "authenticated",
          },
        ],
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(HansonError);
    expect((caught as HansonError).code).toBe("FORBIDDEN");
    expect(visitedPaths).toEqual(["PATCH /rest/v1/nodes"]);
  });

  test("rejects HTTP redirects and enforces timeout through stalled response body consumption", async () => {
    const anonKey = "sb_publishable_REDIRECT_SECRET_9999";
    const accessToken = "jwt_REDIRECT_TOKEN_8888";

    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/rest/v1/approval_requests") {
          return new Response(null, {
            status: 302,
            headers: { Location: "https://attacker.example.com/steal" },
          });
        }
        if (url.pathname === "/auth/v1/health") {
          await Bun.sleep(250);
          return Response.json({ ok: true });
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    activeServers.push(server);

    const config: CloudConfig = {
      supabaseUrl: `http://127.0.0.1:${server.port}`,
      supabaseAnonKey: anonKey,
      nodeId: "node-alpha",
      environment: "development",
    };

    const client = new SupabaseControlPlaneClient(config, { timeoutMs: 60 });

    // Redirect must fail closed without leaking secrets.
    let redirectErr: unknown = null;
    try {
      await client.pullApprovalDecisions(accessToken, "node-alpha");
    } catch (err) {
      redirectErr = err;
    }
    expect(redirectErr).toBeInstanceOf(HansonError);
    expect((redirectErr as Error).message).not.toContain(anonKey);
    expect((redirectErr as Error).message).not.toContain(accessToken);

    // Header timeout must abort cleanly and report redacted error in healthCheck.
    const health = await client.healthCheck();
    expect(health.reachable).toBe(false);
    expect(health.lastError).toContain("timed out");
    expect(health.lastError).not.toContain(anonKey);

    // Stalled body after immediate 200 OK headers must still hit the abort deadline.
    const stalledBodyFetch = (async () => {
      const stalledStream = new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("["));
          // Intentionally never enqueue the rest or close.
        },
      });
      return new Response(stalledStream, {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const stalledClient = new SupabaseControlPlaneClient(config, {
      timeoutMs: 60,
      fetchImpl: stalledBodyFetch,
    });

    let stalledErr: unknown = null;
    try {
      await stalledClient.pullApprovalDecisions(accessToken, "node-alpha");
    } catch (err) {
      stalledErr = err;
    }
    expect(stalledErr).toBeInstanceOf(HansonError);
    expect((stalledErr as Error).message).toContain("timed out");
    expect((stalledErr as Error).message).not.toContain(anonKey);
    expect((stalledErr as Error).message).not.toContain(accessToken);
  });

  test("account vault bindings pull returns structured errors vs authoritative empty and paginates >200 rows with revocations (HH-53/HH-59)", async () => {
    const token = `hsn_node_${"1".repeat(64)}`;
    let pullMode: "empty" | "error_503" | "invalid_json" | "paginated" = "empty";
    const pullRequests: Array<Record<string, unknown>> = [];

    const makeRow = (idx: number, revokedAt: string | null = null) => ({
      id: `avb_${String(idx).padStart(6, "0")}`,
      profile_scope: idx % 2 === 0 ? "work" : "*",
      origin: `https://site${idx}.example.com`,
      kind: "login" as const,
      flow: "heuristic" as const,
      provider_hint: "infisical",
      username: `user${idx}@example.com`,
      label: `Site ${idx}`,
      secret_key: `KEY_${idx}`,
      revoked_at: revokedAt,
    });

    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(String(init.body)) as {
        p_operation?: string;
        p_data?: Record<string, unknown>;
      };
      if (payload.p_operation === "GET/operator_accounts") {
        return Response.json([{ nodes_paused: false, account_vault_bindings: true, profile_sync_prune: true }]);
      }
      if (payload.p_operation === "GET/account_vault_bindings") {
        pullRequests.push(payload.p_data ?? {});
        if (pullMode === "empty") return Response.json([]);
        if (pullMode === "error_503") return new Response("unavailable", { status: 503 });
        if (pullMode === "invalid_json") return Response.json([{ broken: true }]);
        const offset = Number(payload.p_data?.offset ?? 0);
        if (offset === 0) {
          return Response.json(
            Array.from({ length: 200 }, (_, i) => makeRow(i, i === 5 ? "2026-12-23T00:00:00.000Z" : null))
          );
        }
        return Response.json([makeRow(200), makeRow(201)]);
      }
      return Response.json([]);
    }) as unknown as typeof fetch;

    const client = new SupabaseControlPlaneClient(
      {
        supabaseUrl: "https://hansonhub.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-vault-sync",
        environment: "production",
      },
      { fetchImpl }
    );

    // Before capability negotiation, returns structured unsupported error (never []).
    const unsupported = await client.pullAccountVaultBindings(token);
    expect(unsupported.ok).toBe(false);
    if (!unsupported.ok) expect(unsupported.unsupported).toBe(true);

    await client.pullAccountSyncState(token);

    // Authoritative empty snapshot
    pullMode = "empty";
    const emptyRes = await client.pullAccountVaultBindings(token);
    expect(emptyRes).toEqual({
      ok: true,
      authoritative: true,
      bindings: [],
      revokedIds: [],
      hasMore: false,
    });

    // HTTP error is never collapsed into []
    pullMode = "error_503";
    const errRes = await client.pullAccountVaultBindings(token);
    expect(errRes.ok).toBe(false);
    if (!errRes.ok) expect(errRes.error).toContain("503");

    // Schema error is never collapsed into []
    pullMode = "invalid_json";
    const invalidRes = await client.pullAccountVaultBindings(token);
    expect(invalidRes.ok).toBe(false);

    // Paginated pull (>200 rows) + revoked_at tombstone extraction
    pullMode = "paginated";
    pullRequests.length = 0;
    const pagedRes = await client.pullAccountVaultBindings(token);
    expect(pagedRes.ok).toBe(true);
    if (pagedRes.ok) {
      expect(pagedRes.bindings).toHaveLength(201);
      expect(pagedRes.revokedIds).toEqual(["avb_000005"]);
      expect(pagedRes.hasMore).toBe(false);
    }
    expect(pullRequests).toEqual([
      { include_revoked: true, limit: 200, offset: 0 },
      { include_revoked: true, limit: 200, offset: 200 },
    ]);
  });

  test("pushAccountVaultBindings chunks >200 rows and verifies ack per page; prune sends 0027 payload and surfaces failures (HH-59/HH-68)", async () => {
    const token = `hsn_node_${"2".repeat(64)}`;
    const pushSizes: number[] = [];
    let shortAck = false;
    let failPrune = false;
    const pruneBodies: Array<Record<string, unknown>> = [];

    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(String(init.body)) as {
        p_operation?: string;
        p_data?: unknown;
      };
      if (payload.p_operation === "GET/operator_accounts") {
        return Response.json([{ nodes_paused: false, account_vault_bindings: true, profile_sync_prune: true }]);
      }
      if (payload.p_operation === "POST/account_vault_bindings") {
        const rows = payload.p_data as Array<unknown>;
        pushSizes.push(rows.length);
        return Response.json({
          received: rows.length,
          upserted: shortAck ? Math.max(0, rows.length - 1) : rows.length,
        });
      }
      if (payload.p_operation === "PATCH/nodes") {
        return Response.json([{ id: "node-chunk-1", status: "online" }]);
      }
      if (payload.p_operation === "POST/node_profiles_prune") {
        pruneBodies.push(payload.p_data as Record<string, unknown>);
        if (failPrune) return new Response("boom", { status: 500 });
        return Response.json({ pruned: 1 });
      }
      return Response.json([]);
    }) as unknown as typeof fetch;

    const client = new SupabaseControlPlaneClient(
      {
        supabaseUrl: "https://hansonhub.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-chunk-1",
        environment: "production",
      },
      { fetchImpl }
    );
    await client.pullAccountSyncState(token);

    const rows = Array.from({ length: 205 }, (_, i) => ({
      id: `avb_push_${String(i).padStart(4, "0")}`,
      profile_scope: "work",
      origin: `https://app${i}.example.com`,
      kind: "secret" as const,
      flow: "heuristic" as const,
      secret_key: `SECRET_${i}`,
    }));

    const pushOk = await client.pushAccountVaultBindings(token, rows);
    expect(pushOk).toEqual({ ok: true, received: 205, upserted: 205, pages: 2 });
    expect(pushSizes).toEqual([200, 5]);

    shortAck = true;
    const pushShort = await client.pushAccountVaultBindings(token, rows.slice(0, 3));
    expect(pushShort.ok).toBe(false);
    if (!pushShort.ok) expect(pushShort.error).toContain("2/3");

    // Prune sends confirm_empty=true and snapshot_seq when active profiles are empty, and surfaces HTTP 500.
    failPrune = true;
    const snapFail = await client.pushPaginatedMetadataSnapshots(
      token,
      {
        nodeId: "node-chunk-1",
        nodeName: "Node",
        platform: "darwin",
        daemonVersion: "0.1.0",
        profiles: [],
      },
      { snapshotSeq: 7 }
    );
    expect(snapFail.synced).toBe(true);
    expect(snapFail.pruneOk).toBe(false);
    expect(snapFail.pruneError).toContain("500");
    expect(pruneBodies[0]).toEqual({
      active_profile_ids: [],
      confirm_empty: true,
      snapshot_seq: 7,
    });

    failPrune = false;
    const snapOk = await client.pushPaginatedMetadataSnapshots(
      token,
      {
        nodeId: "node-chunk-1",
        nodeName: "Node",
        platform: "darwin",
        daemonVersion: "0.1.0",
        profiles: [{ profileId: "work" }],
      },
      { snapshotSeq: 8 }
    );
    expect(snapOk.synced).toBe(true);
    expect(snapOk.pruneOk).toBe(true);
    expect(pruneBodies[1]).toEqual({
      active_profile_ids: ["work"],
      confirm_empty: false,
      snapshot_seq: 8,
    });
  });

  test("handles stale profile prune, 204 vault push rejection, truncated vault pull rejection, revoke ack, and lightweight heartbeat", async () => {
    const token = `hsn_node_${"3".repeat(64)}`;
    let pullPageCount = 0;
    const recordedOps: string[] = [];
    let pushReturns204 = true;
    let revokeReturns204 = false;

    const fetchImpl = (async (_url: string, init: RequestInit) => {
      const payload = JSON.parse(String(init.body)) as {
        p_operation?: string;
        p_data?: Record<string, unknown>;
      };
      const op = payload.p_operation ?? "";
      recordedOps.push(op);
      if (op === "GET/operator_accounts") {
        return Response.json([
          {
            nodes_paused: false,
            account_vault_bindings: true,
            account_vault_bindings_v2: true,
            profile_sync_prune: true,
            profile_sync_seq: 42,
          },
        ]);
      }
      if (op === "PATCH/nodes") {
        return Response.json([{ id: "node-p2", status: "online" }]);
      }
      if (op === "POST/node_profiles_prune") {
        return Response.json({ pruned: 0, stale: true, profile_sync_seq: 99 });
      }
      if (op === "POST/account_vault_bindings") {
        if (pushReturns204) return new Response(null, { status: 204 });
        return Response.json({ received: 1, upserted: 1 });
      }
      if (op === "GET/account_vault_bindings") {
        pullPageCount += 1;
        return Response.json({
          bindings: [
            {
              id: `avb_page_${String(pullPageCount).padStart(4, "0")}`,
              profile_scope: "work",
              origin: `https://page${pullPageCount}.example.com`,
              kind: "secret",
              flow: "heuristic",
              secret_key: `KEY_${pullPageCount}`,
            },
          ],
          has_more: true,
        });
      }
      if (op === "POST/account_vault_bindings_revoke") {
        if (revokeReturns204) return new Response(null, { status: 204 });
        return Response.json({ revoked: 1 });
      }
      return Response.json([]);
    }) as unknown as typeof fetch;

    const client = new SupabaseControlPlaneClient(
      {
        supabaseUrl: "https://hansonhub.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-p2",
        environment: "production",
      },
      { fetchImpl }
    );

    const state = await client.pullAccountSyncState(token);
    expect(state.profileSyncSeq).toBe(42);
    expect(state.accountVaultBindingsV2).toBe(true);

    // Lightweight heartbeat sends ONLY PATCH/nodes.
    recordedOps.length = 0;
    const hb = await client.pushNodeHeartbeat(token, {
      nodeId: "node-p2",
      nodeName: "Node P2",
      platform: "darwin",
      daemonVersion: "0.1.0",
      status: "online",
    });
    expect(hb.synced).toBe(true);
    expect(recordedOps).toEqual(["PATCH/nodes"]);

    // stale: true prune response must NOT be treated as pruneOk: true.
    const staleRes = await client.pushPaginatedMetadataSnapshots(
      token,
      {
        nodeId: "node-p2",
        nodeName: "Node P2",
        platform: "darwin",
        daemonVersion: "0.1.0",
        profiles: [{ profileId: "work" }],
      },
      { snapshotSeq: 43 }
    );
    expect(staleRes.pruneOk).toBe(false);
    expect(staleRes.pruneStaleSeq).toBe(99);
    expect(staleRes.pruneError).toBe("Profile prune sequence stale; resyncing");

    // HTTP 204 / empty body on POST/account_vault_bindings must fail closed.
    const push204 = await client.pushAccountVaultBindings(token, [
      {
        id: "avb_ack_test",
        profile_scope: "work",
        origin: "https://ack.example.com",
        kind: "secret",
        flow: "heuristic",
        secret_key: "ACK_KEY",
      },
    ]);
    expect(push204.ok).toBe(false);
    if (!push204.ok) expect(push204.error).toContain("Missing account_vault_bindings acknowledgement");

    pushReturns204 = false;
    const pushOk = await client.pushAccountVaultBindings(token, [
      {
        id: "avb_ack_test",
        profile_scope: "work",
        origin: "https://ack.example.com",
        kind: "secret",
        flow: "heuristic",
        secret_key: "ACK_KEY",
      },
    ]);
    expect(pushOk).toEqual({ ok: true, received: 1, upserted: 1, pages: 1 });

    // Truncated pull hitting MAX_VAULT_PULL_PAGES with has_more=true must fail closed.
    const truncated = await client.pullAccountVaultBindings(token);
    expect(truncated.ok).toBe(false);
    if (!truncated.ok) expect(truncated.error).toContain("exceeded page limit");
    expect(pullPageCount).toBe(50);

    // Explicit revoke validates JSON ack and rejects HTTP 204.
    const revokeOk = await client.revokeAccountVaultBindings(token, ["avb_old_wild"]);
    expect(revokeOk).toEqual({ ok: true, revoked: 1 });
    revokeReturns204 = true;
    const revoke204 = await client.revokeAccountVaultBindings(token, ["avb_old_wild"]);
    expect(revoke204.ok).toBe(false);
    if (!revoke204.ok) {
      expect(revoke204.error).toContain("Missing account_vault_bindings_revoke acknowledgement");
    }
  });
});
