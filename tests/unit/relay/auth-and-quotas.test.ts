import { describe, expect, test } from "bun:test";
import { createRelayWorker } from "../../../relay/src/index";
import {
  NodeRelayDO,
  type RelayDurableObjectNamespace,
  type RelayDurableObjectState,
  type RelayDurableSocket,
  type RelayWebSocketPair,
  type RelayWorkerEnv,
} from "../../../relay/src/node-relay-do";
import {
  RELAY_FREE_MAX_BODY_BYTES,
  RELAY_INTERNAL_TIER_HEADER,
  RELAY_MAX_BODY_BYTES,
  RELAY_SECRET_HEADER,
  sha256Hex,
} from "../../../relay/src/protocol";

class FakeDurableSocket implements RelayDurableSocket {
  public readyState = 1;
  public readonly sent: string[] = [];
  public closedCode: number | null = null;
  public closedReason: string | null = null;
  private attachment: unknown = null;

  public send(message: string | ArrayBuffer): void {
    if (this.readyState !== 1) {
      throw new Error("Socket is closed");
    }
    const text =
      typeof message === "string" ? message : new TextDecoder().decode(new Uint8Array(message));
    this.sent.push(text);
  }

  public close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closedCode = code ?? 1000;
    this.closedReason = reason ?? "";
  }

  public serializeAttachment(value: unknown): void {
    this.attachment = value === undefined ? null : (JSON.parse(JSON.stringify(value)) as unknown);
  }

  public deserializeAttachment(): unknown {
    return this.attachment;
  }
}

class FakeDurableObjectState implements RelayDurableObjectState {
  public readonly sockets: FakeDurableSocket[] = [];

  public acceptWebSocket(ws: RelayDurableSocket): void {
    this.sockets.push(ws as FakeDurableSocket);
  }

  public getWebSockets(): RelayDurableSocket[] {
    return this.sockets.filter((ws) => ws.readyState === 1);
  }
}

interface NodeHarnessEntry {
  state: FakeDurableObjectState;
  doInstance: NodeRelayDO;
  serverSockets: FakeDurableSocket[];
  observedConnectHeaders: Headers[];
}

function createMultiTenantHarness(options?: {
  supabaseUrl?: string;
  serviceRoleKey?: string;
  relayAuthSecret?: string;
  now?: () => number;
  timeoutMs?: number;
  rateLimitWindowMs?: number;
}): {
  env: RelayWorkerEnv;
  getDO: (nodeId: string) => NodeHarnessEntry;
} {
  const nodes = new Map<string, NodeHarnessEntry>();

  const env: RelayWorkerEnv = {
    SUPABASE_URL: options?.supabaseUrl,
    SUPABASE_SERVICE_ROLE_KEY: options?.serviceRoleKey,
    RELAY_AUTH_SECRET: options?.relayAuthSecret,
    NODE_RELAY: {
      idFromName(name: string) {
        return name;
      },
      get(id: unknown) {
        const key = String(id);
        let entry = nodes.get(key);
        if (!entry) {
          const state = new FakeDurableObjectState();
          const serverSockets: FakeDurableSocket[] = [];
          const observedConnectHeaders: Headers[] = [];
          const doInstance = new NodeRelayDO(state, env, {
            requestTimeoutMs: options?.timeoutMs ?? 500,
            rateLimitWindowMs: options?.rateLimitWindowMs ?? 60_000,
            now: options?.now,
            createWebSocketPair(): RelayWebSocketPair {
              const client = new FakeDurableSocket();
              const server = new FakeDurableSocket();
              serverSockets.push(server);
              return { 0: client, 1: server };
            },
            createUpgradeResponse(): Response {
              return new Response(null, { status: 200, headers: { "x-test-upgraded": "true" } });
            },
          });
          entry = { state, doInstance, serverSockets, observedConnectHeaders };
          nodes.set(key, entry);
        }
        return {
          fetch(input: Request | string, init?: RequestInit): Promise<Response> {
            const req = typeof input === "string" ? new Request(input, init) : input;
            if (new URL(req.url).pathname === "/connect") {
              entry!.observedConnectHeaders.push(new Headers(req.headers));
            }
            return entry!.doInstance.fetch(req);
          },
        };
      },
    } satisfies RelayDurableObjectNamespace,
  };

  return {
    env,
    getDO(nodeId: string) {
      const entry = nodes.get(nodeId);
      if (!entry) {
        throw new Error(`No DO created for ${nodeId}`);
      }
      return entry;
    },
  };
}

/** Auto-respond to newly dispatched MCP request frames on a fake daemon socket. */
function respondToLatestMcpFrame(
  doInstance: NodeRelayDO,
  socket: FakeDurableSocket,
  status = 200
): { id: string; headers: Record<string, string>; bodyBase64: string | null } {
  const raw = socket.sent[socket.sent.length - 1];
  if (!raw) {
    throw new Error("Expected an outbound MCP request frame");
  }
  const frame = JSON.parse(raw) as {
    id: string;
    headers: Record<string, string>;
    bodyBase64: string | null;
  };
  doInstance.webSocketMessage(
    socket,
    JSON.stringify({
      type: "mcp_response",
      id: frame.id,
      status,
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from('{"ok":true}').toString("base64"),
    })
  );
  return frame;
}

describe("multi-tenant Supabase per-node relay authentication", () => {
  test("verifies SHA-256 token hash via Supabase RPC, caches hits for 60s, and strips internal tier header before daemon dispatch", async () => {
    let clockMs = 1_700_000_000_000;
    const nodeToken = "hsn_node_0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const expectedHash = await sha256Hex(nodeToken);
    const rpcCalls: Array<{
      url: string;
      apikey: string | null;
      authorization: string | null;
      redirect: string | undefined;
      body: Record<string, unknown>;
    }> = [];

    const worker = createRelayWorker({
      now: () => clockMs,
      fetchImpl: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        if (url.endsWith("/rpc/release_rejected_relay_usage")) return Response.json(true);
        if (url.endsWith("/rpc/reserve_relay_usage")) {
          return new Response(
            JSON.stringify({ allowed: true, tier: "pro", used: 1, cap: null, nodes_paused: false }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        const headers = new Headers(init?.headers);
        rpcCalls.push({
          url,
          apikey: headers.get("apikey"),
          authorization: headers.get("authorization"),
          redirect: init?.redirect,
          body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
        });
        return new Response(JSON.stringify({ authorized: true, relay_tier: "pro" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    const { env, getDO } = createMultiTenantHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
      now: () => clockMs,
    });

    // First /connect calls Supabase RPC and passes verified tier internally to NodeRelayDO.
    const connectRes1 = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-pro-1/connect", {
        headers: {
          Upgrade: "websocket",
          [RELAY_SECRET_HEADER]: nodeToken,
          [RELAY_INTERNAL_TIER_HEADER]: "team", // Must be overwritten by server-verified tier.
        },
      }),
      env
    );
    expect(connectRes1.status).toBe(200);
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0]).toEqual({
      url: "https://control.hansonhub.supabase.co/rest/v1/rpc/verify_node_relay_token",
      apikey: "sb_secret_service_role_test_key_123456",
      authorization: "Bearer sb_secret_service_role_test_key_123456",
      redirect: "error",
      body: {
        p_node_id: "node-pro-1",
        p_token_hash: expectedHash,
      },
    });

    const doEntry = getDO("node-pro-1");
    expect(doEntry.observedConnectHeaders[0]?.get(RELAY_SECRET_HEADER)).toBeNull();
    expect(doEntry.observedConnectHeaders[0]?.get(RELAY_INTERNAL_TIER_HEADER)).toBe("pro");

    // Second request within 60s TTL hits the isolate cache without calling Supabase again.
    clockMs += 30_000;
    const statusRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-pro-1/status", {
        headers: { [RELAY_SECRET_HEADER]: nodeToken },
      }),
      env
    );
    expect(statusRes.status).toBe(200);
    expect(rpcCalls).toHaveLength(1);

    // After 60s TTL expires, the next auth check re-queries Supabase.
    clockMs += 31_000;
    const statusAfterTtl = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-pro-1/status", {
        headers: { [RELAY_SECRET_HEADER]: nodeToken },
      }),
      env
    );
    expect(statusAfterTtl.status).toBe(200);
    expect(rpcCalls).toHaveLength(2);

    // Ensure X-HansonHub-Relay-Tier and X-HansonHub-Relay-Secret are stripped from forwarded MCP frames.
    const activeSocket = doEntry.serverSockets[0]!;
    const mcpPromise = worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-pro-1/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_client_token",
          "Content-Type": "application/json",
          [RELAY_SECRET_HEADER]: nodeToken,
          [RELAY_INTERNAL_TIER_HEADER]: "team",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      env
    );
    await Bun.sleep(10);
    const forwarded = respondToLatestMcpFrame(doEntry.doInstance, activeSocket);
    const mcpRes = await mcpPromise;
    expect(mcpRes.status).toBe(200);
    expect(forwarded.headers[RELAY_SECRET_HEADER]).toBeUndefined();
    expect(forwarded.headers[RELAY_INTERNAL_TIER_HEADER]).toBeUndefined();
  });

  test("rejects unauthorized, revoked, and expired tokens with 401 without caching failures", async () => {
    let clockMs = 1_700_000_000_000;
    let callCount = 0;
    let allowNode = true;

    const worker = createRelayWorker({
      now: () => clockMs,
      fetchImpl: async (): Promise<Response> => {
        callCount += 1;
        return new Response(
          JSON.stringify(
            allowNode ? { authorized: true, relay_tier: "free" } : { authorized: false, relay_tier: null }
          ),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
    });

    const { env } = createMultiTenantHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
      now: () => clockMs,
    });

    // Missing header returns 401 without calling Supabase.
    const missingRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-revoked/status"),
      env
    );
    expect(missingRes.status).toBe(401);
    expect(callCount).toBe(0);

    // Denied token returns 401 and is never cached.
    allowNode = false;
    const denied1 = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-revoked/status", {
        headers: { [RELAY_SECRET_HEADER]: "hsn_node_invalid_token_1234567890" },
      }),
      env
    );
    expect(denied1.status).toBe(401);
    expect(callCount).toBe(1);

    const denied2 = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-revoked/status", {
        headers: { [RELAY_SECRET_HEADER]: "hsn_node_invalid_token_1234567890" },
      }),
      env
    );
    expect(denied2.status).toBe(401);
    expect(callCount).toBe(2);

    // Valid token succeeds, then once revoked/expired after cache TTL it is rejected with 401.
    allowNode = true;
    const validRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-expiring/status", {
        headers: { [RELAY_SECRET_HEADER]: "hsn_node_expiring_token_1234567890" },
      }),
      env
    );
    expect(validRes.status).toBe(200);
    expect(callCount).toBe(3);

    allowNode = false;
    clockMs += 61_000;
    const afterRevokeRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-expiring/status", {
        headers: { [RELAY_SECRET_HEADER]: "hsn_node_expiring_token_1234567890" },
      }),
      env
    );
    expect(afterRevokeRes.status).toBe(401);
    expect(callCount).toBe(4);
  });

  test("fails closed with 503 on Supabase timeout, HTTP errors, or missing relay credentials", async () => {
    let callCount = 0;

    // 1. Timeout fails closed with 503 and does not cache.
    const timeoutWorker = createRelayWorker({
      supabaseAuthTimeoutMs: 25,
      fetchImpl: async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        callCount += 1;
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      },
    });

    const { env: supabaseEnv } = createMultiTenantHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
    });

    const timeoutRes = await timeoutWorker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-timeout/status", {
        headers: { [RELAY_SECRET_HEADER]: "hsn_node_timeout_token_1234567890" },
      }),
      supabaseEnv
    );
    expect(timeoutRes.status).toBe(503);
    expect(timeoutRes.headers.get("cache-control")).toBe("no-store");
    expect(await timeoutRes.json()).toEqual({
      error: {
        code: "RELAY_AUTH_UNAVAILABLE",
        message: "Relay credential verification timed out or failed",
      },
    });
    expect(callCount).toBe(1);

    // 2. Upstream 500 fails closed with 503.
    const errorWorker = createRelayWorker({
      fetchImpl: async (): Promise<Response> =>
        new Response("internal error", { status: 500 }),
    });
    const upstreamErrRes = await errorWorker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-err/status", {
        headers: { [RELAY_SECRET_HEADER]: "hsn_node_error_token_1234567890" },
      }),
      supabaseEnv
    );
    expect(upstreamErrRes.status).toBe(503);
    expect((await upstreamErrRes.json()).error.code).toBe("RELAY_AUTH_UNAVAILABLE");

    // 3. Neither Supabase nor RELAY_AUTH_SECRET configured fails closed with 503 RELAY_MISCONFIGURED.
    const { env: unconfiguredEnv } = createMultiTenantHarness({});
    const unconfiguredRes = await errorWorker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-unconfigured/status", {
        headers: { [RELAY_SECRET_HEADER]: "hsn_node_any_token_1234567890" },
      }),
      unconfiguredEnv
    );
    expect(unconfiguredRes.status).toBe(503);
    expect((await unconfiguredRes.json()).error.code).toBe("RELAY_MISCONFIGURED");

    // 4. Partial Supabase config fails closed with 503 RELAY_MISCONFIGURED.
    const { env: partialEnv } = createMultiTenantHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
    });
    const partialRes = await errorWorker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-partial/status", {
        headers: { [RELAY_SECRET_HEADER]: "hsn_node_any_token_1234567890" },
      }),
      partialEnv
    );
    expect(partialRes.status).toBe(503);
    expect((await partialRes.json()).error.code).toBe("RELAY_MISCONFIGURED");
  });
});

describe("tier-aware fair-use quotas in NodeRelayDO", () => {
  test("enforces 60 req/min sliding window on free tier with 429 RELAY_RATE_LIMITED and Retry-After before reading body", async () => {
    let clockMs = 1_700_000_000_000;
    const secret = "fallback_shared_secret_1234567890";
    const worker = createRelayWorker({ now: () => clockMs });
    const { env, getDO } = createMultiTenantHarness({
      relayAuthSecret: secret,
      now: () => clockMs,
      timeoutMs: 500,
    });

    const connectRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-rate/connect", {
        headers: { Upgrade: "websocket", [RELAY_SECRET_HEADER]: secret },
      }),
      env
    );
    expect(connectRes.status).toBe(200);
    const { doInstance, serverSockets } = getDO("node-rate");
    const socket = serverSockets[0]!;

    // Execute 60 sequential requests within the 60s window (free tier limit = 60/min).
    for (let i = 0; i < 60; i += 1) {
      const reqPromise = worker.fetch(
        new Request("https://relay.hansonhub.dev/nodes/node-rate/mcp", {
          method: "DELETE",
          headers: { Authorization: "Bearer hsn_client_token" },
        }),
        env
      );
      await Bun.sleep(1);
      respondToLatestMcpFrame(doInstance, socket);
      const res = await reqPromise;
      expect(res.status).toBe(200);
      clockMs += 500; // 60 requests spread over 30s
    }

    // 61st request must be rejected with 429 RELAY_RATE_LIMITED BEFORE reading the request body.
    let bodyPulled = false;
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          bodyPulled = true;
          controller.enqueue(new TextEncoder().encode("{}"));
          controller.close();
        },
      },
      { highWaterMark: 0 }
    );
    const rateLimitedRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-rate/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_client_token",
          "Content-Type": "application/json",
        },
        body: stream,
      }),
      env
    );
    expect(rateLimitedRes.status).toBe(429);
    expect(rateLimitedRes.headers.get("cache-control")).toBe("no-store");
    const retryAfter = Number(rateLimitedRes.headers.get("retry-after"));
    expect(Number.isInteger(retryAfter)).toBe(true);
    expect(retryAfter).toBeGreaterThanOrEqual(1);
    expect(retryAfter).toBeLessThanOrEqual(60);
    expect(await rateLimitedRes.json()).toEqual({
      error: {
        code: "RELAY_RATE_LIMITED",
        message: "Per-node fair-use rate limit exceeded",
      },
    });
    expect(bodyPulled).toBe(false);

    // Advance past the oldest timestamp's 60s expiry and verify capacity recovers cleanly.
    clockMs += 31_000;
    const recoveredPromise = worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-rate/mcp", {
        method: "DELETE",
        headers: { Authorization: "Bearer hsn_client_token" },
      }),
      env
    );
    await Bun.sleep(5);
    respondToLatestMcpFrame(doInstance, socket);
    expect((await recoveredPromise).status).toBe(200);
  });

  test("applies distinct concurrency (4 vs 8) and payload (512 KiB vs 1 MiB) caps for free vs pro tiers", async () => {
    expect(RELAY_FREE_MAX_BODY_BYTES).toBe(512 * 1024);
    const tierByNode: Record<string, string> = {
      "node-free-tier": "free",
      "node-pro-tier": "pro",
    };

    const worker = createRelayWorker({
      fetchImpl: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        const body = JSON.parse(String(init?.body ?? "{}")) as { p_node_id?: string };
        const tier = tierByNode[body.p_node_id ?? ""] ?? "free";
        if (url.endsWith("/rpc/release_rejected_relay_usage")) return Response.json(true);
        if (url.endsWith("/rpc/reserve_relay_usage")) {
          return new Response(
            JSON.stringify({
              allowed: true,
              tier,
              used: 1,
              cap: tier === "free" ? 1000 : null,
              nodes_paused: false,
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        return new Response(JSON.stringify({ authorized: true, relay_tier: tier }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });

    const { env, getDO } = createMultiTenantHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
      timeoutMs: 400,
    });

    // Connect both free and pro nodes.
    expect(
      (
        await worker.fetch(
          new Request("https://relay.hansonhub.dev/nodes/node-free-tier/connect", {
            headers: { Upgrade: "websocket", [RELAY_SECRET_HEADER]: "hsn_node_free_secret_1234567890" },
          }),
          env
        )
      ).status
    ).toBe(200);

    expect(
      (
        await worker.fetch(
          new Request("https://relay.hansonhub.dev/nodes/node-pro-tier/connect", {
            headers: { Upgrade: "websocket", [RELAY_SECRET_HEADER]: "hsn_node_pro_secret_1234567890" },
          }),
          env
        )
      ).status
    ).toBe(200);

    // Payload cap: >512 KiB (between 512 KiB and 1 MiB) is rejected on free (413) but accepted on pro.
    const freeOversizedRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-free-tier/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_client_token",
          "Content-Type": "application/json",
          "Content-Length": String(RELAY_FREE_MAX_BODY_BYTES + 1),
        },
        body: "small",
      }),
      env
    );
    expect(freeOversizedRes.status).toBe(413);
    expect((await freeOversizedRes.json()).error.code).toBe("PAYLOAD_TOO_LARGE");

    // Pro node rejects > 1 MiB with 413.
    const proOversizedRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-pro-tier/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_client_token",
          "Content-Type": "application/json",
          "Content-Length": String(RELAY_MAX_BODY_BYTES + 1),
        },
        body: "small",
      }),
      env
    );
    expect(proOversizedRes.status).toBe(413);
    expect((await proOversizedRes.json()).error.code).toBe("PAYLOAD_TOO_LARGE");

    // Pro node accepts a payload strictly exceeding the 512 KiB free cap.
    const proEntry = getDO("node-pro-tier");
    const proSocket = proEntry.serverSockets[0]!;
    const aboveFreeCap = new Uint8Array(RELAY_FREE_MAX_BODY_BYTES + 4096);
    aboveFreeCap.fill(65);
    const proLargePromise = worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-pro-tier/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_client_token",
          "Content-Type": "application/octet-stream",
        },
        body: aboveFreeCap,
      }),
      env
    );
    await Bun.sleep(20);
    expect(proSocket.sent).toHaveLength(1);
    respondToLatestMcpFrame(proEntry.doInstance, proSocket);
    expect((await proLargePromise).status).toBe(200);

    // Concurrency cap: pro allows 8 simultaneous in-flight forwards, rejects 9th with 429 RELAY_BUSY.
    const proConcurrent = Array.from({ length: 8 }, (_, idx) =>
      worker.fetch(
        new Request("https://relay.hansonhub.dev/nodes/node-pro-tier/mcp", {
          method: "POST",
          headers: {
            Authorization: "Bearer hsn_client_token",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: idx + 1, method: "tools/list" }),
        }),
        env
      )
    );
    await Bun.sleep(20);
    expect(proSocket.sent).toHaveLength(9); // 1 previous + 8 in-flight

    const ninthRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-pro-tier/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_client_token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" }),
      }),
      env
    );
    expect(ninthRes.status).toBe(429);
    expect(ninthRes.headers.get("retry-after")).toBe("1");
    expect((await ninthRes.json()).error.code).toBe("RELAY_BUSY");

    // Resolve the 8 in-flight pro requests.
    for (const raw of proSocket.sent.slice(1)) {
      const frame = JSON.parse(raw) as { id: string };
      proEntry.doInstance.webSocketMessage(
        proSocket,
        JSON.stringify({
          type: "mcp_response",
          id: frame.id,
          status: 200,
          headers: { "content-type": "application/json" },
          bodyBase64: Buffer.from('{"ok":true}').toString("base64"),
        })
      );
    }
    const proResults = await Promise.all(proConcurrent);
    expect(proResults.every((res) => res.status === 200)).toBe(true);
  });

  test("preserves pro tier limits across Durable Object hibernation wakeups via WebSocket attachment", async () => {
    const state = new FakeDurableObjectState();
    const serverSockets: FakeDurableSocket[] = [];
    const env = {} as RelayWorkerEnv;

    // 1. Initial DO instance accepts a pro-tier /connect and persists tier + generation attachment.
    const initialDO = new NodeRelayDO(state, env, {
      requestTimeoutMs: 400,
      createWebSocketPair(): RelayWebSocketPair {
        const client = new FakeDurableSocket();
        const server = new FakeDurableSocket();
        serverSockets.push(server);
        return { 0: client, 1: server };
      },
      createUpgradeResponse(): Response {
        return new Response(null, { status: 200 });
      },
    });

    const connectRes = await initialDO.fetch(
      new Request("https://do.internal/connect", {
        headers: {
          Upgrade: "websocket",
          [RELAY_INTERNAL_TIER_HEADER]: "pro",
        },
      })
    );
    expect(connectRes.status).toBe(200);
    const hibernatedSocket = serverSockets[0]!;
    expect(hibernatedSocket.deserializeAttachment()).toEqual({
      tier: "pro",
      connectionGeneration: 1,
    });

    // 2. Simulate DO hibernation wakeup: fresh NodeRelayDO with empty WeakMap and existing socket.
    const wokenDO = new NodeRelayDO(state, env, { requestTimeoutMs: 400 });

    // Woken DO must still accept a payload exceeding the 512 KiB free cap (within pro 1 MiB cap).
    const aboveFreeCap = new Uint8Array(RELAY_FREE_MAX_BODY_BYTES + 4096);
    aboveFreeCap.fill(66);
    const largePromise = wokenDO.fetch(
      new Request("https://do.internal/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_client_token",
          "Content-Type": "application/octet-stream",
        },
        body: aboveFreeCap,
      })
    );
    await Bun.sleep(20);
    expect(hibernatedSocket.sent).toHaveLength(1);
    respondToLatestMcpFrame(wokenDO, hibernatedSocket);
    expect((await largePromise).status).toBe(200);

    // Woken DO must still allow 8 concurrent in-flight forwards (pro cap) and reject the 9th.
    const concurrent = Array.from({ length: 8 }, (_, idx) =>
      wokenDO.fetch(
        new Request("https://do.internal/mcp", {
          method: "POST",
          headers: {
            Authorization: "Bearer hsn_client_token",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: idx + 1, method: "tools/list" }),
        })
      )
    );
    await Bun.sleep(20);
    expect(hibernatedSocket.sent).toHaveLength(9);

    const ninthRes = await wokenDO.fetch(
      new Request("https://do.internal/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_client_token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" }),
      })
    );
    expect(ninthRes.status).toBe(429);
    expect((await ninthRes.json()).error.code).toBe("RELAY_BUSY");

    for (const raw of hibernatedSocket.sent.slice(1)) {
      const frame = JSON.parse(raw) as { id: string };
      wokenDO.webSocketMessage(
        hibernatedSocket,
        JSON.stringify({
          type: "mcp_response",
          id: frame.id,
          status: 200,
          headers: { "content-type": "application/json" },
          bodyBase64: Buffer.from('{"ok":true}').toString("base64"),
        })
      );
    }
    expect((await Promise.all(concurrent)).every((res) => res.status === 200)).toBe(true);

    // 3. Invalid or missing attachment metadata on wakeup fails safely back to free limits (512 KiB).
    const invalidState = new FakeDurableObjectState();
    const invalidSocket = new FakeDurableSocket();
    invalidSocket.serializeAttachment({ tier: "enterprise_spoof" });
    invalidState.acceptWebSocket(invalidSocket);
    const fallbackDO = new NodeRelayDO(invalidState, env, { requestTimeoutMs: 400 });

    const rejectedRes = await fallbackDO.fetch(
      new Request("https://do.internal/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_client_token",
          "Content-Type": "application/json",
          "Content-Length": String(RELAY_FREE_MAX_BODY_BYTES + 1),
        },
        body: "small",
      })
    );
    expect(rejectedRes.status).toBe(413);
    expect((await rejectedRes.json()).error.code).toBe("PAYLOAD_TOO_LARGE");
  });

  test("retries admission with one receipt, never retries a forwarded write, and distinguishes an outage", async () => {
    const { env } = createMultiTenantHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
    });
    const receipts: string[] = [];
    const releases: string[] = [];
    let writes = 0;
    env.NODE_RELAY.get = () => ({ fetch: async () => {
      writes++;
      return new Response(null, { status: 504 });
    } });
    const worker = createRelayWorker({ fetchImpl: async (url, options) => {
      const { p_receipt } = JSON.parse(String(options?.body));
      if (String(url).endsWith("/release_rejected_relay_usage")) {
        releases.push(p_receipt);
        return Response.json(true);
      }
      receipts.push(p_receipt);
      if (receipts.length === 1) throw new Error("lost response");
      if (receipts.length === 2) return Response.json({ allowed: true, tier: "free" });
      if (receipts.length === 5) return new Response(null, { status: 403 });
      return new Response(null, { status: 503 });
    } });
    const send = () => worker.fetch(new Request("https://relay.hansonhub.dev/nodes/fixture/mcp", {
      method: "POST", headers: { Authorization: "Bearer fixture" },
      body: JSON.stringify({ method: "tools/call", params: { name: "interact" } }),
    }), env);
    expect((await send()).status).toBe(504);
    expect(receipts[0]).toBe(receipts[1]);
    expect(writes).toBe(1);
    const unavailable = await send();
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("Retry-After")).toBe("3");
    expect((await unavailable.json()).error).toMatchObject({
      code: "RELAY_QUOTA_UNAVAILABLE", retryable: true, dispatched: false, retryAfterSeconds: 3,
    });
    expect(receipts[2]).toBe(receipts[3]);
    expect(receipts[2]).not.toBe(receipts[0]);
    expect(releases).toEqual([receipts[2]!]);
    expect((await (await send()).json()).error.retryable).toBe(false);
    expect(receipts).toHaveLength(5);
    expect(writes).toBe(1);
  });

  test("a client disconnect during admission refunds the receipt without forwarding or retrying", async () => {
    const { env } = createMultiTenantHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
    });
    const abort = new AbortController();
    const requests: string[] = [];
    const worker = createRelayWorker({ fetchImpl: async (url) => {
      requests.push(String(url).split("/").at(-1)!);
      abort.abort();
      return Response.json(requests.length === 1 ? { allowed: true, tier: "free" } : true);
    } });
    const response = await worker.fetch(new Request("https://relay.hansonhub.dev/nodes/fixture/mcp", {
      method: "POST", headers: { Authorization: "Bearer fixture" }, signal: abort.signal,
      body: JSON.stringify({ method: "tools/call", params: { name: "interact" } }),
    }), env);
    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatchObject({ dispatched: false, retryable: false });
    expect(requests).toEqual(["reserve_relay_usage", "release_rejected_relay_usage"]);
  });

  test("releases rejected reservations once and fails closed on missing quota RPC", async () => {
    const { env } = createMultiTenantHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
    });
    const outstanding = new Set<string>();
    let missing = false;
    const worker = createRelayWorker({
      fetchImpl: async (input, options) => {
        if (missing) return new Response(null, { status: 404 });
        const { p_receipt: receipt } = JSON.parse(String(options?.body));
        if (String(input).endsWith("/rpc/reserve_relay_usage")) {
          outstanding.add(receipt);
          return Response.json({ allowed: true, tier: "free" });
        }
        if (String(input).endsWith("/rpc/release_rejected_relay_usage")) {
          return Response.json(outstanding.delete(receipt));
        }
        return new Response(null, { status: 500 });
      },
    });
    const send = () => worker.fetch(new Request("https://relay.hansonhub.dev/nodes/fixture/mcp", {
      method: "POST", headers: { Authorization: "Bearer fixture" }, body: "{}",
    }), env);
    expect((await send()).status).toBe(503);
    expect(outstanding.size).toBe(0);
    for (const status of [401, 413, 429, 200]) {
      env.NODE_RELAY.get = () => ({ fetch: async () => new Response(null, { status }) });
      expect((await send()).status).toBe(status);
      expect(outstanding.size).toBe(status === 200 ? 1 : 0);
    }
    missing = true;
    expect((await send()).status).toBe(503);
  });

  test("enforces monthly Free Relay call cap (429 RELAY_MONTHLY_CAP_EXCEEDED) and global nodes_paused (503 NODES_PAUSED) before waking DO", async () => {
    const clockMs = Date.UTC(2026, 11, 11, 12, 0, 0);
    let usageResponse: Record<string, unknown> = {
      allowed: false,
      tier: "free",
      used: 1000,
      cap: 1000,
      nodes_paused: false,
    };

    const worker = createRelayWorker({
      now: () => clockMs,
      fetchImpl: async (input: RequestInfo | URL): Promise<Response> => {
        const url = String(input);
        if (url.endsWith("/rpc/verify_oauth_access_token")) {
          return new Response(
            JSON.stringify({
              authorized: true,
              node_id: "node-capped",
              mcp_client_id: "oauth_client_1",
              client_name: "Executor",
              relay_tier: "free",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        if (url.endsWith("/rpc/release_rejected_relay_usage")) return Response.json(true);
        if (url.endsWith("/rpc/reserve_relay_usage")) {
          return new Response(JSON.stringify(usageResponse), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response("unexpected", { status: 500 });
      },
    });

    const { env } = createMultiTenantHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
      now: () => clockMs,
    });

    // 1. Monthly cap exceeded on /nodes/:id/mcp returns 429 with Retry-After and "Use a local connection or your own tunnel" hint.
    let capBodyPulled = false;
    const capStream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          capBodyPulled = true;
          controller.enqueue(new TextEncoder().encode("{}"));
          controller.close();
        },
      },
      { highWaterMark: 0 }
    );
    const cappedRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-capped/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_client_token",
          "Content-Type": "application/json",
        },
        body: capStream,
      }),
      env
    );
    expect(cappedRes.status).toBe(429);
    expect(cappedRes.headers.get("cache-control")).toBe("no-store");
    expect(Number(cappedRes.headers.get("retry-after"))).toBeGreaterThanOrEqual(60);
    const cappedJson = (await cappedRes.json()) as {
      error: { code: string; message: string; upgradeHint: string; used: number; cap: number };
    };
    expect(cappedJson.error.code).toBe("RELAY_MONTHLY_CAP_EXCEEDED");
    expect(cappedJson.error.upgradeHint).toBe("Use a local connection or your own tunnel");
    expect(cappedJson.error.message).toContain("Use a local connection or your own tunnel");
    expect(cappedJson.error.used).toBe(1000);
    expect(cappedJson.error.cap).toBe(1000);
    expect(capBodyPulled).toBe(false);

    // 2. Global nodes_paused kill switch on universal /mcp returns 503 NODES_PAUSED.
    usageResponse = {
      allowed: false,
      tier: "free",
      used: 12,
      cap: 1000,
      nodes_paused: true,
    };
    const pausedRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_oauth_paused_token",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      }),
      env
    );
    expect(pausedRes.status).toBe(503);
    expect(pausedRes.headers.get("cache-control")).toBe("no-store");
    const pausedJson = (await pausedRes.json()) as { error: { code: string; message: string } };
    expect(pausedJson.error.code).toBe("NODES_PAUSED");
    expect(pausedJson.error.message).toContain("paused");
  });
});

describe("Relay remote takeover Supabase user JWT auth", () => {
  test("accepts valid owner Supabase JWT (200), rejects non-owner JWT (403) and invalid JWT (401)", async () => {
    const supabaseUrl = "https://control.hansonhub.supabase.co";
    const serviceRoleKey = "sb_secret_service_role_test_key_123456";
    let revoked = false;
    const validOwnerJwt = "sb_user_owner_jwt_token_valid_123";
    const nonOwnerJwt = "sb_user_other_jwt_token_valid_456";
    const invalidJwt = "sb_user_expired_or_invalid_jwt_789";
    const daemonSecret = "node-daemon-relay-secret-abcdef1234567890";
    const daemonSecretHash = await sha256Hex(daemonSecret);

    const clockMs = 2_000_000;
    const worker = createRelayWorker({
      now: () => clockMs,
      fetchImpl: async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers);

        if (url.endsWith("/rest/v1/rpc/verify_node_relay_token")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as { p_node_id?: string; p_token_hash?: string };
          const authorized = body.p_node_id === "node-takeover-1" && body.p_token_hash === daemonSecretHash;
          return Response.json({ authorized, relay_tier: authorized ? "paid" : "free" });
        }

        if (url === `${supabaseUrl}/auth/v1/user`) {
          const auth = headers.get("authorization");
          if (headers.get("apikey") !== serviceRoleKey) {
            return new Response(JSON.stringify({ message: "Invalid API key" }), { status: 401 });
          }
          if (auth === `Bearer ${validOwnerJwt}`) {
            return Response.json({ id: "user-owner-1" });
          }
          if (auth === `Bearer ${nonOwnerJwt}`) {
            return Response.json({ id: "user-other-2" });
          }
          return new Response(JSON.stringify({ message: "Invalid JWT" }), { status: 401 });
        }

        if (url.startsWith(`${supabaseUrl}/rest/v1/nodes?`)) {
          if (
            headers.get("apikey") !== serviceRoleKey ||
            headers.get("authorization") !== `Bearer ${serviceRoleKey}`
          ) {
            return new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 });
          }
          const parsed = new URL(url);
          if (
            parsed.searchParams.get("id") === "eq.node-takeover-1" &&
            parsed.searchParams.get("owner_id") === "eq.user-owner-1" &&
            parsed.searchParams.get("revoked_at") === "is.null" &&
            parsed.searchParams.get("status") === "neq.revoked"
          ) {
            return Response.json(revoked ? [] : [{ id: "node-takeover-1", relay_tier: "paid" }]);
          }
          return Response.json([]);
        }

        return new Response("unexpected url: " + url, { status: 500 });
      },
    });

    const { env, getDO } = createMultiTenantHarness({
      supabaseUrl,
      serviceRoleKey,
      now: () => clockMs,
    });

    // Connect daemon socket to node-takeover-1 so NodeRelayDO can handle takeover_request
    const connectRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-takeover-1/connect", {
        method: "GET",
        headers: {
          Upgrade: "websocket",
          [RELAY_SECRET_HEADER]: daemonSecret,
        },
      }),
      env
    );
    expect(connectRes.status).toBe(200);
    const harness = getDO("node-takeover-1");
    const serverSocket = harness.serverSockets[0]!;
    expect(serverSocket).toBeDefined();

    // 1. Valid owner Supabase JWT -> 200 with CORS headers
    const takeoverPromise = worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-takeover-1/takeover", {
        method: "POST",
        headers: {
          Origin: "https://hansonhub.dev",
          Authorization: `Bearer ${validOwnerJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ profileId: "default", action: "start", remote: true }),
      }),
      env
    );

    // Wait briefly for DO to emit takeover_request on the daemon socket, then reply
    for (let i = 0; i < 20 && serverSocket.sent.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 5));
    }
    expect(serverSocket.sent.length).toBeGreaterThanOrEqual(1);
    const sentFrame = JSON.parse(serverSocket.sent[0]!) as { type: string; id: string; profileId: string; action: string };
    expect(sentFrame.type).toBe("takeover_request");
    expect(sentFrame.profileId).toBe("default");
    expect(sentFrame.action).toBe("start");

    await harness.doInstance.webSocketMessage(
      serverSocket,
      JSON.stringify({
        type: "takeover_response",
        id: sentFrame.id,
        ok: true,
        status: 200,
        data: { profileId: "default", paused: true },
      })
    );

    const ownerRes = await takeoverPromise;
    expect(ownerRes.status).toBe(200);
    expect(ownerRes.headers.get("access-control-allow-origin")).toBe("https://hansonhub.dev");
    const ownerBody = (await ownerRes.json()) as { profileId: string; paused: boolean };
    expect(ownerBody.profileId).toBe("default");
    expect(ownerBody.paused).toBe(true);

    revoked = true;
    const revokedResponse = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-takeover-1/takeover", {
        method: "POST",
        headers: { Authorization: "Bearer " + validOwnerJwt, "Content-Type": "application/json" },
        body: JSON.stringify({ profileId: "default", action: "frame" }),
      }), env
    );
    expect(revokedResponse.status).toBe(403);
    revoked = false;

    // 2. Valid Supabase JWT for a different user who does not own node-takeover-1 -> 403
    const nonOwnerRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-takeover-1/takeover", {
        method: "POST",
        headers: {
          Origin: "https://hansonhub.dev",
          Authorization: `Bearer ${nonOwnerJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ profileId: "default", action: "frame" }),
      }),
      env
    );
    expect(nonOwnerRes.status).toBe(403);
    expect(nonOwnerRes.headers.get("access-control-allow-origin")).toBe("https://hansonhub.dev");
    const nonOwnerJson = (await nonOwnerRes.json()) as { error: { code: string } };
    expect(nonOwnerJson.error.code).toBe("FORBIDDEN");

    // 3. Invalid or expired Supabase JWT -> 401
    const invalidRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-takeover-1/takeover", {
        method: "POST",
        headers: {
          Origin: "https://hansonhub.dev",
          Authorization: `Bearer ${invalidJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ profileId: "default", action: "frame" }),
      }),
      env
    );
    expect(invalidRes.status).toBe(401);
    expect(invalidRes.headers.get("access-control-allow-origin")).toBe("https://hansonhub.dev");
    const invalidJson = (await invalidRes.json()) as { error: { code: string } };
    expect(invalidJson.error.code).toBe("UNAUTHORIZED");
  });

  test("beta.13 review-screenshot and live challenge routes enforce owner JWT, CORS, and zero-retention forwarding", async () => {
    const supabaseUrl = "https://project.supabase.co";
    const serviceRoleKey = "sb-service-role-key-beta13";
    const validOwnerJwt = "eyJhbGciOiJIUzI1NiJ9.owner-beta13.sig";
    const nonOwnerJwt = "eyJhbGciOiJIUzI1NiJ9.other-beta13.sig";
    const daemonSecret = "hsn_node_beta13_secret_abcdef0123456789";
    const daemonSecretHash = await sha256Hex(daemonSecret);
    const clockMs = Date.UTC(2026, 11, 18, 17, 0, 0);

    const worker = createRelayWorker({
      now: () => clockMs,
      fetchImpl: async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        const headers = new Headers(init?.headers);
        if (url.endsWith("/rest/v1/rpc/verify_node_relay_token")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as { p_node_id?: string; p_token_hash?: string };
          const authorized = body.p_node_id === "node-beta13" && body.p_token_hash === daemonSecretHash;
          return Response.json({ authorized, relay_tier: "paid" });
        }
        if (url === `${supabaseUrl}/auth/v1/user`) {
          if (headers.get("authorization") === `Bearer ${validOwnerJwt}`) {
            return Response.json({ id: "user-owner-beta13" });
          }
          if (headers.get("authorization") === `Bearer ${nonOwnerJwt}`) {
            return Response.json({ id: "user-other-beta13" });
          }
          return new Response(JSON.stringify({ message: "Invalid JWT" }), { status: 401 });
        }
        if (url.startsWith(`${supabaseUrl}/rest/v1/nodes?`)) {
          const parsed = new URL(url);
          if (
            parsed.searchParams.get("id") === "eq.node-beta13" &&
            parsed.searchParams.get("owner_id") === "eq.user-owner-beta13"
          ) {
            return Response.json([{ id: "node-beta13", relay_tier: "paid" }]);
          }
          return Response.json([]);
        }
        return new Response("unexpected url: " + url, { status: 500 });
      },
    });

    const { env, getDO } = createMultiTenantHarness({ supabaseUrl, serviceRoleKey, now: () => clockMs });
    const connectRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-beta13/connect", {
        method: "GET",
        headers: { Upgrade: "websocket", [RELAY_SECRET_HEADER]: daemonSecret },
      }),
      env
    );
    expect(connectRes.status).toBe(200);
    const harness = getDO("node-beta13");
    const serverSocket = harness.serverSockets[0]!;

    // Preflight CORS allows GET, POST, OPTIONS on review-screenshot and challenges.
    const preflightRes = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-beta13/approvals/appr_42/review-screenshot", {
        method: "OPTIONS",
        headers: { Origin: "https://hansonhub.dev" },
      }),
      env
    );
    expect(preflightRes.status).toBe(204);
    expect(preflightRes.headers.get("access-control-allow-origin")).toBe("https://hansonhub.dev");
    expect(preflightRes.headers.get("access-control-allow-methods")).toContain("GET");
    expect(preflightRes.headers.get("access-control-allow-methods")).toContain("POST");

    // Non-owner cannot fetch review-screenshot or challenges.
    const forbiddenShot = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-beta13/approvals/appr_42/review-screenshot", {
        method: "GET",
        headers: { Origin: "https://hansonhub.dev", Authorization: `Bearer ${nonOwnerJwt}` },
      }),
      env
    );
    expect(forbiddenShot.status).toBe(403);

    // Helper to wait for the next daemon frame and answer it.
    const replyNextFrame = async (data: unknown): Promise<{ action: string; payload?: Record<string, unknown> }> => {
      const targetLen = serverSocket.sent.length + 1;
      for (let i = 0; i < 30 && serverSocket.sent.length < targetLen; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
      }
      const frame = JSON.parse(serverSocket.sent[serverSocket.sent.length - 1]!) as {
        id: string;
        action: string;
        payload?: Record<string, unknown>;
      };
      await harness.doInstance.webSocketMessage(
        serverSocket,
        JSON.stringify({ type: "takeover_response", id: frame.id, ok: true, status: 200, data })
      );
      return frame;
    };

    // 1. GET review-screenshot
    const shotPromise = worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-beta13/approvals/appr_42/review-screenshot", {
        method: "GET",
        headers: { Origin: "https://hansonhub.dev", Authorization: `Bearer ${validOwnerJwt}` },
      }),
      env
    );
    const shotFrame = await replyNextFrame({ ok: true, mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,AA==" });
    expect(shotFrame.action).toBe("review_screenshot");
    expect(shotFrame.payload).toEqual({ approvalId: "appr_42" });
    const shotRes = await shotPromise;
    expect(shotRes.status).toBe(200);
    expect(shotRes.headers.get("cache-control")).toBe("no-store");
    expect(await shotRes.json()).toEqual({ ok: true, mimeType: "image/jpeg", dataUrl: "data:image/jpeg;base64,AA==" });

    // 2. GET challenges
    const listPromise = worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-beta13/challenges", {
        method: "GET",
        headers: { Origin: "https://hansonhub.dev", Authorization: `Bearer ${validOwnerJwt}` },
      }),
      env
    );
    const listFrame = await replyNextFrame({ challenges: [{ id: "ch_1", kind: "otp" }] });
    expect(listFrame.action).toBe("challenges_list");
    const listRes = await listPromise;
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toEqual({ challenges: [{ id: "ch_1", kind: "otp" }] });

    // 3. POST challenges/:id/respond
    const respondPromise = worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-beta13/challenges/ch_1/respond", {
        method: "POST",
        headers: {
          Origin: "https://hansonhub.dev",
          Authorization: `Bearer ${validOwnerJwt}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ selectedId: "acct_1" }),
      }),
      env
    );
    const respondFrame = await replyNextFrame({ ok: true, challengeId: "ch_1" });
    expect(respondFrame.action).toBe("challenge_respond");
    expect(respondFrame.payload).toEqual({ challengeId: "ch_1", selectedId: "acct_1" });
    expect((await respondPromise).status).toBe(200);

    // 4. POST challenges/:id/cancel
    const cancelPromise = worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-beta13/challenges/ch_1/cancel", {
        method: "POST",
        headers: { Origin: "https://hansonhub.dev", Authorization: `Bearer ${validOwnerJwt}` },
      }),
      env
    );
    const cancelFrame = await replyNextFrame({ ok: true, challengeId: "ch_1", status: "canceled" });
    expect(cancelFrame.action).toBe("challenge_cancel");
    expect(cancelFrame.payload).toEqual({ challengeId: "ch_1" });
    expect((await cancelPromise).status).toBe(200);
  });
});

describe("relay authoritative quota, pause, and tier enforcement without reconnect", () => {
  test("enforces immediate nodes_paused, tier downgrade, and exact paid+Free accounting on every call without reconnecting", async () => {
    const clockMs = 1_700_000_000_000;
    const nodeToken = "hsn_node_abcdef0123456789abcdef0123456789abcdef0123456789abcdef01234567";
    let proReserveCalls = 0;
    let freeReserveCalls = 0;
    let proNodesPaused = false;
    let proDowngradedToCappedFree = false;

    const worker = createRelayWorker({
      now: () => clockMs,
      fetchImpl: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
        const url = String(input);
        if (url.endsWith("/rpc/release_rejected_relay_usage")) {
          return Response.json(true);
        }
        if (url.endsWith("/rpc/verify_node_relay_token")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as { p_node_id?: string };
          const tier = body.p_node_id?.startsWith("node-free") ? "free" : "pro";
          return Response.json({ authorized: true, relay_tier: tier });
        }
        if (url.endsWith("/rpc/reserve_relay_usage")) {
          const body = JSON.parse(String(init?.body ?? "{}")) as { p_node_id?: string };
          if (body.p_node_id === "node-free-exact") {
            freeReserveCalls += 1;
            return Response.json({
              allowed: true,
              tier: "free",
              used: freeReserveCalls,
              cap: 3000,
              nodes_paused: false,
            });
          }
          proReserveCalls += 1;
          if (proNodesPaused) {
            return Response.json({
              allowed: false,
              tier: "pro",
              used: proReserveCalls,
              cap: null,
              nodes_paused: true,
            });
          }
          if (proDowngradedToCappedFree) {
            return Response.json({
              allowed: false,
              tier: "free",
              used: 3000,
              cap: 3000,
              nodes_paused: false,
            });
          }
          return Response.json({
            allowed: true,
            tier: "pro",
            used: proReserveCalls,
            cap: null,
            nodes_paused: false,
          });
        }
        return new Response("not found", { status: 404 });
      },
    });

    const { env, getDO } = createMultiTenantHarness({
      supabaseUrl: "https://control.hansonhub.supabase.co",
      serviceRoleKey: "sb_secret_service_role_test_key_123456",
      now: () => clockMs,
    });

    async function connectNode(nodeId: string): Promise<void> {
      const res = await worker.fetch(
        new Request(`https://relay.hansonhub.dev/nodes/${nodeId}/connect`, {
          headers: { Upgrade: "websocket", [RELAY_SECRET_HEADER]: nodeToken },
        }),
        env
      );
      expect(res.status).toBe(200);
    }

    async function sendMcpCall(nodeId: string, respond = true): Promise<Response> {
      const pending = worker.fetch(
        new Request(`https://relay.hansonhub.dev/nodes/${nodeId}/mcp`, {
          method: "POST",
          headers: {
            Authorization: "Bearer hsn_client_token",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        }),
        env
      );
      if (respond) {
        await Bun.sleep(10);
        const doEntry = getDO(nodeId);
        const sock = doEntry.serverSockets[doEntry.serverSockets.length - 1];
        if (sock) {
          respondToLatestMcpFrame(doEntry.doInstance, sock);
        }
      }
      return pending;
    }

    // 1. Every paid call accounts usage authoritatively via reserve_relay_usage.
    await connectNode("node-pro-live");
    for (let i = 0; i < 3; i += 1) {
      expect((await sendMcpCall("node-pro-live")).status).toBe(200);
    }
    expect(proReserveCalls).toBe(3);

    // 2. Pause takes effect immediately on the very next call WITHOUT reconnecting.
    proNodesPaused = true;
    const pausedRes = await sendMcpCall("node-pro-live", false);
    expect(pausedRes.status).toBe(503);
    expect(((await pausedRes.json()) as { error: { code: string } }).error.code).toBe("NODES_PAUSED");
    expect(proReserveCalls).toBe(4);

    // 3. Tier downgrade / cap exhaustion takes effect immediately WITHOUT reconnecting.
    proNodesPaused = false;
    proDowngradedToCappedFree = true;
    const downgradedRes = await sendMcpCall("node-pro-live", false);
    expect(downgradedRes.status).toBe(429);
    expect(((await downgradedRes.json()) as { error: { code: string } }).error.code).toBe("RELAY_MONTHLY_CAP_EXCEEDED");
    expect(proReserveCalls).toBe(5);

    // 4. Free tier counts remain exact on every call.
    await connectNode("node-free-exact");
    for (let i = 0; i < 3; i += 1) {
      expect((await sendMcpCall("node-free-exact")).status).toBe(200);
    }
    expect(freeReserveCalls).toBe(3);
  });
});
