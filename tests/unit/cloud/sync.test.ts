import { afterEach, describe, expect, test } from "bun:test";
import { SupabaseControlPlaneClient } from "../../../src/cloud/sync";
import type { CloudConfig } from "../../../src/contracts/cloud";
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
      nodeId: "local-node",
      nodeName: "Local",
      platform: "win32",
      daemonVersion: "0.1.0",
    });
    expect(pushResult.synced).toBe(false);
    expect(pushResult.skipped).toBe(true);
    expect(pushResult.mode).toBe("guest");

    const approvals = await client.pullApprovalDecisions("token-unused", "local-node");
    expect(approvals).toEqual([]);
    expect(fetchCallCount).toBe(0);
  });

  test("pushes strictly sanitized snapshots and pulls approval decisions against mock PostgREST", async () => {
    const recorded: RecordedRequest[] = [];
    const anonKey = "sb_publishable_mock_anon_key_1234";
    const accessToken = "jwt_operator_access_token_5678";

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

        if (request.method === "GET" && url.pathname === "/rest/v1/") {
          return Response.json({ openapi: "3.0.0" });
        }

        if (request.method === "GET" && url.pathname === "/rest/v1/approval_requests") {
          return Response.json([
            {
              id: "apr_cloud_1",
              node_id: "node-alpha",
              client_id: "cli_1",
              profile_id: "default",
              origin: "https://portal.example.com/extra/path?leak=1",
              action_type: "click",
              target_hash: "hash_abc",
              target_summary: "Click Approve Bearer SECRET_TOKEN_SHOULD_REDACT",
              status: "approved",
              decided_at: "2026-06-01T12:10:00.000Z",
              expires_at: "2026-06-01T12:30:00.000Z",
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
      ],
      policies: [
        {
          id: "pol_1",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://portal.example.com/secret?x=1",
          readAllowed: true,
          interactMode: "approve",
        },
      ],
      approvals: [
        {
          id: "apr_1",
          clientId: "cli_1",
          profileId: "default",
          origin: "https://portal.example.com/submit",
          actionType: "submit",
          targetHash: "hash_1",
          targetSummary: "Submit hsn_secret_token_99999999",
          status: "pending",
          expiresAt: "2026-06-01T12:15:00.000Z",
        },
      ],
      auditEvents: [
        {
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
      profiles: 1,
      policies: 1,
      approvals: 1,
      auditEvents: 1,
    });

    const nodePatch = recorded.find((r) => r.method === "PATCH" && r.pathname === "/rest/v1/nodes");
    expect(nodePatch?.apikey).toBe(anonKey);
    expect(nodePatch?.authorization).toBe(`Bearer ${accessToken}`);
    expect(JSON.stringify(nodePatch?.body)).not.toContain("pairing_token_hash");

    const policyPost = recorded.find((r) => r.pathname === "/rest/v1/node_policies");
    expect(JSON.stringify(policyPost?.body)).toContain('"origin":"https://portal.example.com"');
    expect(JSON.stringify(policyPost?.body)).not.toContain("/secret");

    const approvalPost = recorded.find((r) => r.pathname === "/rest/v1/approval_requests");
    expect(JSON.stringify(approvalPost?.body)).toContain('"action_type":"click"');
    expect(JSON.stringify(approvalPost?.body)).not.toContain("hsn_secret_token_99999999");

    // 3. Pull approval decisions
    const decisions = await client.pullApprovalDecisions(accessToken, "node-alpha");
    expect(decisions).toHaveLength(1);
    expect(decisions[0]?.id).toBe("apr_cloud_1");
    expect(decisions[0]?.origin).toBe("https://portal.example.com");
    expect(decisions[0]?.status).toBe("approved");
    expect(decisions[0]?.targetSummary).not.toContain("SECRET_TOKEN_SHOULD_REDACT");
  });

  test("rejects HTTP redirects and enforces timeout with secret-redacted errors", async () => {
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
        if (url.pathname === "/rest/v1/") {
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

    // Timeout must abort cleanly and report redacted error in healthCheck.
    const health = await client.healthCheck();
    expect(health.reachable).toBe(false);
    expect(health.lastError).toContain("timed out");
    expect(health.lastError).not.toContain(anonKey);
  });
});
