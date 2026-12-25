import { describe, expect, test } from "bun:test";
import { createRelayWorker } from "../../../relay/src/index";
import {
  NodeRelayDO,
  type RelayDurableObjectState,
  type RelayDurableSocket,
  type RelayWorkerEnv,
} from "../../../relay/src/node-relay-do";
import { RELAY_CATALOG_CAPABILITY_HEADER, RELAY_CATALOG_NOTIFY_SSE, RELAY_SECRET_HEADER } from "../../../relay/src/protocol";

class TestSocket implements RelayDurableSocket {
  public readyState = 1;
  public readonly sent: string[] = [];
  private attachment: unknown = null;

  public send(message: string | ArrayBuffer): void {
    this.sent.push(typeof message === "string" ? message : new TextDecoder().decode(new Uint8Array(message)));
  }
  public close(): void {
    this.readyState = 3;
  }
  public serializeAttachment(value: unknown): void {
    this.attachment = value === undefined ? null : JSON.parse(JSON.stringify(value));
  }
  public deserializeAttachment(): unknown {
    return this.attachment;
  }
}

class TestState implements RelayDurableObjectState {
  public readonly sockets: TestSocket[] = [];
  public acceptWebSocket(ws: RelayDurableSocket): void {
    this.sockets.push(ws as TestSocket);
  }
  public getWebSockets(): RelayDurableSocket[] {
    return this.sockets.filter((s) => s.readyState === 1);
  }
}

function makeHarness(now: () => number) {
  const nodes = new Map<string, { state: TestState; doInstance: NodeRelayDO; sockets: TestSocket[] }>();
  const env: RelayWorkerEnv = {
    SUPABASE_URL: "https://control.hansonhub.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_key_1234567890",
    NODE_RELAY: {
      idFromName: (name: string) => name,
      get: (id: unknown) => {
        const key = String(id);
        let entry = nodes.get(key);
        if (!entry) {
          const state = new TestState();
          const sockets: TestSocket[] = [];
          const doInstance = new NodeRelayDO(state, env, {
            now,
            requestTimeoutMs: 500,
            createWebSocketPair: () => {
              const client = new TestSocket();
              const server = new TestSocket();
              sockets.push(server);
              return [client, server] as const;
            },
            createUpgradeResponse: () => new Response(null, { status: 200 }),
          });
          entry = { state, doInstance, sockets };
          nodes.set(key, entry);
        }
        return {
          fetch: (input: Request | string, init?: RequestInit) =>
            entry!.doInstance.fetch(input instanceof Request ? input : new Request(input, init)),
        };
      },
    },
  };
  return { env, getNode: (id: string) => nodes.get(id)! };
}

describe("Relay challenges_list JWT cache & default catalog notifications", () => {
  test("caches operator JWT for read-only challenges_list (15s TTL) while live-verifying respond/cancel", async () => {
    let clock = 1_000_000;
    let authUserCalls = 0;
    let ownerQueryCalls = 0;
    const { env, getNode } = makeHarness(() => clock);

    const worker = createRelayWorker({
      now: () => clock,
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("/rpc/verify_node_relay_token")) {
          return Response.json({ authorized: true, relay_tier: "pro" });
        }
        if (url.endsWith("/auth/v1/user")) {
          authUserCalls += 1;
          return Response.json({ id: "owner-1" });
        }
        if (url.includes("/rest/v1/nodes?")) {
          ownerQueryCalls += 1;
          return Response.json([{ id: "node-a", relay_tier: "pro" }]);
        }
        return new Response("unexpected", { status: 500 });
      },
    });

    await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-a/connect", {
        headers: {
          Upgrade: "websocket",
          [RELAY_SECRET_HEADER]: "test_node_secret_long_enough_1234567",
        },
      }),
      env
    );
    const socket = getNode("node-a").sockets[0]!;

    const replyNext = async (pending: Promise<Response>, payload: unknown) => {
      const deadline = Date.now() + 500;
      const expected = socket.sent.length + 1;
      while (socket.sent.length < expected && Date.now() < deadline) await Bun.sleep(1);
      const frame = JSON.parse(socket.sent.at(-1)!);
      getNode("node-a").doInstance.webSocketMessage(
        socket,
        JSON.stringify({ type: "takeover_response", id: frame.id, ok: true, status: 200, data: payload })
      );
      return pending;
    };

    // 1st challenges_list call hits Supabase (cache miss).
    const r1 = await replyNext(
      worker.fetch(
        new Request("https://relay.hansonhub.dev/nodes/node-a/challenges", {
          headers: { Authorization: "Bearer jwt_operator_token_123" },
        }),
        env
      ),
      { challenges: [] }
    );
    expect(r1.status).toBe(200);
    expect(authUserCalls).toBe(1);
    expect(ownerQueryCalls).toBe(1);

    // 2nd challenges_list call 4s later reuses cache (0 extra Supabase calls).
    clock += 4_000;
    const r2 = await replyNext(
      worker.fetch(
        new Request("https://relay.hansonhub.dev/nodes/node-a/challenges", {
          headers: { Authorization: "Bearer jwt_operator_token_123" },
        }),
        env
      ),
      { challenges: [] }
    );
    expect(r2.status).toBe(200);
    expect(authUserCalls).toBe(1);
    expect(ownerQueryCalls).toBe(1);

    // Mutating challenge_respond MUST live-verify even inside the 15s TTL window.
    const r3 = await replyNext(
      worker.fetch(
        new Request("https://relay.hansonhub.dev/nodes/node-a/challenges/ch-1/respond", {
          method: "POST",
          headers: {
            Authorization: "Bearer jwt_operator_token_123",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ decision: "approve" }),
        }),
        env
      ),
      { ok: true }
    );
    expect(r3.status).toBe(200);
    expect(authUserCalls).toBe(2);
    expect(ownerQueryCalls).toBe(2);

    // After 15s TTL expires, challenges_list re-verifies live.
    clock += 16_000;
    const r4 = await replyNext(
      worker.fetch(
        new Request("https://relay.hansonhub.dev/nodes/node-a/challenges", {
          headers: { Authorization: "Bearer jwt_operator_token_123" },
        }),
        env
      ),
      { challenges: [] }
    );
    expect(r4.status).toBe(200);
    expect(authUserCalls).toBe(3);
    expect(ownerQueryCalls).toBe(3);
  });

  test("enables catalog SSE notifications by default when RELAY_CATALOG_NOTIFICATIONS is unset", async () => {
    const clock = 1_000_000;
    const { env, getNode } = makeHarness(() => clock);
    const worker = createRelayWorker({
      fetchImpl: async (input) => {
        const url = String(input);
        if (url.endsWith("/rpc/verify_node_relay_token")) {
          return Response.json({ authorized: true, relay_tier: "pro" });
        }
        if (url.endsWith("/rpc/verify_oauth_access_token")) {
          return Response.json({
            authorized: true,
            owner_id: "11111111-1111-1111-1111-111111111111",
            node_id: "node-cat",
            mcp_client_id: "oauth_client_1",
            client_name: "Test Client",
            relay_tier: "pro",
          });
        }
        if (url.endsWith("/rpc/reserve_relay_usage")) {
          return Response.json({ allowed: true, tier: "pro", used: 1, cap: null, nodes_paused: false });
        }
        if (url.endsWith("/rpc/release_rejected_relay_usage")) {
          return Response.json(true);
        }
        return new Response("unexpected", { status: 500 });
      },
    });

    await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-cat/connect", {
        headers: {
          Upgrade: "websocket",
          [RELAY_SECRET_HEADER]: "test_node_secret_long_enough_1234567",
          [RELAY_CATALOG_CAPABILITY_HEADER]: "1",
        },
      }),
      env
    );
    const socket = getNode("node-cat").sockets[0]!;

    const pending = worker.fetch(
      new Request("https://relay.hansonhub.dev/mcp", {
        headers: {
          Accept: "text/event-stream",
          "MCP-Protocol-Version": "2025-11-25",
          "Mcp-Session-Id": "sess-1",
          Authorization: "Bearer hsn_oauth_token_123456",
        },
      }),
      env
    );

    const deadline = Date.now() + 500;
    while (socket.sent.length < 1 && Date.now() < deadline) await Bun.sleep(1);
    const frame = JSON.parse(socket.sent[0]!);
    getNode("node-cat").doInstance.webSocketMessage(
      socket,
      JSON.stringify({
        type: "mcp_response",
        id: frame.id,
        status: 200,
        headers: { "content-type": "text/event-stream" },
        bodyBase64: Buffer.from(RELAY_CATALOG_NOTIFY_SSE).toString("base64"),
      })
    );
    const res = await pending;
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(RELAY_CATALOG_NOTIFY_SSE);
  });
});
