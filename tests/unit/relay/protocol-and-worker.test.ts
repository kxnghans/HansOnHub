import { describe, expect, test } from "bun:test";
import relayWorker, { createRelayWorker } from "../../../relay/src/index";
import {
  NodeRelayDO,
  type RelayDurableObjectNamespace,
  type RelayDurableObjectState,
  type RelayDurableSocket,
  type RelayWebSocketPair,
  type RelayWorkerEnv,
} from "../../../relay/src/node-relay-do";
import {
  RELAY_MAX_BODY_BYTES,
  RelayPayloadTooLargeError,
  RelayProtocolError,
  constantTimeEqual,
  decodeBase64ToBytes,
  encodeBytesToBase64,
  filterRequestHeaders,
  filterResponseHeaders,
  isValidNodeId,
  parseRelayFrame,
  readBoundedBodyBytes,
} from "../../../relay/src/protocol";

class FakeDurableSocket implements RelayDurableSocket {
  public readyState = 1;
  public readonly sent: string[] = [];
  public closedCode: number | null = null;
  public closedReason: string | null = null;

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

function createWorkerHarness(options?: {
  secret?: string;
  allowedNodeId?: string;
  timeoutMs?: number;
  maxInFlightForwards?: number;
}): {
  env: RelayWorkerEnv;
  getDO: (nodeId: string) => { state: FakeDurableObjectState; doInstance: NodeRelayDO; serverSockets: FakeDurableSocket[] };
} {
  const nodes = new Map<
    string,
    { state: FakeDurableObjectState; doInstance: NodeRelayDO; serverSockets: FakeDurableSocket[] }
  >();

  const env: RelayWorkerEnv = {
    RELAY_AUTH_SECRET: options?.secret ?? "worker_shared_relay_secret_123456",
    RELAY_ALLOWED_NODE_ID: options?.allowedNodeId,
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
          const doInstance = new NodeRelayDO(state, env, {
            requestTimeoutMs: options?.timeoutMs ?? 500,
            maxInFlightForwards: options?.maxInFlightForwards,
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
          entry = { state, doInstance, serverSockets };
          nodes.set(key, entry);
        }
        return {
          fetch(input: Request | string, init?: RequestInit): Promise<Response> {
            const req = typeof input === "string" ? new Request(input, init) : input;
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

describe("relay protocol helpers", () => {
  test("enforces strict nodeId validation and constant-time secret comparison", () => {
    expect(isValidNodeId("workstation-01_a")).toBe(true);
    expect(isValidNodeId("a")).toBe(true);
    expect(isValidNodeId("a".repeat(64))).toBe(true);
    expect(isValidNodeId("")).toBe(false);
    expect(isValidNodeId("UpperNode")).toBe(false);
    expect(isValidNodeId("-bad")).toBe(false);
    expect(isValidNodeId("bad/path")).toBe(false);
    expect(isValidNodeId("a".repeat(65))).toBe(false);

    expect(constantTimeEqual("secret-token-123456", "secret-token-123456")).toBe(true);
    expect(constantTimeEqual("secret-token-123456", "secret-token-123457")).toBe(false);
    expect(constantTimeEqual("secret-token-123456", "short")).toBe(false);
    expect(constantTimeEqual("", "")).toBe(false);
  });

  test("filters MCP request and response headers strictly to allowlists", () => {
    const reqHeaders = new Headers({
      Authorization: "Bearer hsn_local_token_123",
      Accept: "application/json, text/event-stream",
      "Content-Type": "application/json",
      "Mcp-Session-Id": "sess-42",
      "Mcp-Protocol-Version": "2025-03-26",
      "Last-Event-Id": "evt-7",
      Cookie: "session=must-never-forward",
      Host: "relay.example.com",
      Origin: "https://evil.example",
      "X-HansonHub-Relay-Secret": "must-strip",
      "X-HansonHub-Relay-Tier": "pro",
    });

    expect(filterRequestHeaders(reqHeaders)).toEqual({
      authorization: "Bearer hsn_local_token_123",
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
      "mcp-session-id": "sess-42",
      "mcp-protocol-version": "2025-03-26",
      "last-event-id": "evt-7",
    });

    expect(
      filterRequestHeaders({
        authorization: "Bearer bad\r\nX-Injected: yes",
        accept: "application/json",
      })
    ).toEqual({ accept: "application/json" });

    const resHeaders = new Headers({
      "Content-Type": "application/json; charset=utf-8",
      "Mcp-Session-Id": "sess-42",
      "Mcp-Protocol-Version": "2025-03-26",
      "WWW-Authenticate": 'Bearer realm="hansonhub"',
      "Set-Cookie": "sid=drop-me",
      "X-Internal-Debug": "drop-me",
    });

    expect(filterResponseHeaders(resHeaders)).toEqual({
      "content-type": "application/json; charset=utf-8",
      "mcp-session-id": "sess-42",
      "mcp-protocol-version": "2025-03-26",
      "www-authenticate": 'Bearer realm="hansonhub"',
    });
  });

  test("roundtrips base64 payloads and enforces 8 MiB body limits", async () => {
    const sample = new Uint8Array(70_000);
    for (let i = 0; i < sample.length; i += 1) {
      sample[i] = i % 256;
    }

    const encoded = encodeBytesToBase64(sample);
    const decoded = decodeBase64ToBytes(encoded);
    expect(decoded.byteLength).toBe(sample.byteLength);
    expect(decoded[0]).toBe(0);
    expect(decoded[255]).toBe(255);
    expect(decoded[69_999]).toBe(69_999 % 256);

    expect(encodeBytesToBase64(new Uint8Array(0))).toBe("");
    expect(decodeBase64ToBytes("").byteLength).toBe(0);

    expect(() => encodeBytesToBase64(new Uint8Array(1025), 1024)).toThrow(
      RelayPayloadTooLargeError
    );
    expect(() => decodeBase64ToBytes("AAAA", 2)).toThrow(RelayPayloadTooLargeError);
    expect(() => decodeBase64ToBytes("not!valid!base64")).toThrow(RelayProtocolError);

    const oversizedHeaderReq = new Request("https://relay.example/mcp", {
      method: "POST",
      headers: { "content-length": String(RELAY_MAX_BODY_BYTES + 1) },
      body: "small",
    });
    await expect(readBoundedBodyBytes(oversizedHeaderReq)).rejects.toThrow(
      RelayPayloadTooLargeError
    );

    const streamReq = new Request("https://relay.example/mcp", {
      method: "POST",
      body: new Uint8Array(2048),
    });
    await expect(readBoundedBodyBytes(streamReq, 1024)).rejects.toThrow(RelayPayloadTooLargeError);
    expect(parseRelayFrame('{"type":"ping","ts":123}')).toEqual({ type: "ping", ts: 123 });
    expect(parseRelayFrame("not-json")).toBeNull();
  });
});

describe("Cloudflare relay Worker and NodeRelayDO", () => {
  test("serves /health, enforces secret auth on control routes, and returns 503 when node is offline", async () => {
    const { env } = createWorkerHarness();

    const healthRes = await relayWorker.fetch(new Request("https://relay.example/health"), env);
    expect(healthRes.status).toBe(200);
    expect(healthRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(healthRes.headers.get("cache-control")).toBe("no-store");
    expect(healthRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(healthRes.headers.get("x-frame-options")).toBe("DENY");
    expect(await healthRes.json()).toMatchObject({ ok: true, service: "hansonhub-relay", lane: "custom",
      protocolVersion: 1, capabilities: expect.arrayContaining(["binary_deflate_v1"]) });

    const notFoundRes = await relayWorker.fetch(new Request("https://relay.example/unknown"), env);
    expect(notFoundRes.status).toBe(404);
    expect(notFoundRes.headers.get("cache-control")).toBe("no-store");

    const badNodeRes = await relayWorker.fetch(
      new Request("https://relay.example/nodes/Bad_Node/mcp", { method: "POST" }),
      env
    );
    expect(badNodeRes.status).toBe(400);

    const unauthStatus = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-1/status"),
      env
    );
    expect(unauthStatus.status).toBe(401);
    expect(unauthStatus.headers.get("access-control-allow-origin")).toBeNull();

    const wrongSecretConnect = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-1/connect", {
        headers: {
          Upgrade: "websocket",
          "X-HansonHub-Relay-Secret": "wrong_secret_value_1234567890",
        },
      }),
      env
    );
    expect(wrongSecretConnect.status).toBe(401);

    const offlineMcp = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-1/mcp", {
        method: "POST",
        headers: { Authorization: "Bearer hsn_client_123" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
      }),
      env
    );
    expect(offlineMcp.status).toBe(503);
    expect(offlineMcp.headers.get("access-control-allow-origin")).toBeNull();
    expect(offlineMcp.headers.get("cache-control")).toBe("no-store");
    expect(await offlineMcp.json()).toEqual({
      error: { code: "NODE_OFFLINE", message: "HansOnHub local node is offline" },
    });
  });

  test("tunnels MCP requests through NodeRelayDO, replaces superseded sockets, and handles timeout/disconnect", async () => {
    const secret = "worker_shared_relay_secret_123456";
    const { env, getDO } = createWorkerHarness({ secret, timeoutMs: 80 });

    const connect1 = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-alpha/connect", {
        headers: { Upgrade: "websocket", "X-HansonHub-Relay-Secret": secret },
      }),
      env
    );
    expect(connect1.status).toBe(200);

    const statusRes = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-alpha/status", {
        headers: { "X-HansonHub-Relay-Secret": secret },
      }),
      env
    );
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({ online: true, sockets: 1 });

    // A second daemon connection cleanly supersedes the first socket with code 1000.
    const connect2 = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-alpha/connect", {
        headers: { Upgrade: "websocket", "X-HansonHub-Relay-Secret": secret },
      }),
      env
    );
    expect(connect2.status).toBe(200);

    const { doInstance, serverSockets } = getDO("node-alpha");
    expect(serverSockets).toHaveLength(2);
    const supersededSocket = serverSockets[0]!;
    const activeSocket = serverSockets[1]!;
    expect(supersededSocket.closedCode).toBe(1000);
    expect(supersededSocket.closedReason).toBe("Replaced by new daemon connection");

    // Verify keepalive ping -> pong via Hibernation webSocketMessage.
    doInstance.webSocketMessage(activeSocket, JSON.stringify({ type: "ping", ts: 98765 }));
    expect(JSON.parse(activeSocket.sent.pop()!)).toEqual({ type: "pong", ts: 98765 });

    // Start an MCP POST request and resolve it via webSocketMessage.
    const mcpPromise = relayWorker.fetch(
      new Request("https://relay.example/nodes/node-alpha/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_local_token_abc",
          "Content-Type": "application/json",
          Cookie: "should-be-dropped",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list" }),
      }),
      env
    );

    await Bun.sleep(10);
    expect(activeSocket.sent).toHaveLength(1);
    const forwarded = JSON.parse(activeSocket.sent[0]!) as {
      type: string;
      id: string;
      method: string;
      headers: Record<string, string>;
      bodyBase64: string;
    };
    expect(forwarded.type).toBe("mcp_request");
    expect(forwarded.method).toBe("POST");
    expect(forwarded.headers.authorization).toBe("Bearer hsn_local_token_abc");
    expect(forwarded.headers.cookie).toBeUndefined();
    expect(Buffer.from(forwarded.bodyBase64, "base64").toString("utf8")).toContain("tools/list");

    doInstance.webSocketMessage(
      activeSocket,
      JSON.stringify({
        type: "mcp_response",
        id: forwarded.id,
        status: 200,
        headers: {
          "content-type": "application/json",
          "mcp-session-id": "session-99",
          "set-cookie": "must-strip",
        },
        bodyBase64: Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 7, result: [] })).toString(
          "base64"
        ),
      })
    );

    const mcpRes = await mcpPromise;
    expect(mcpRes.status).toBe(200);
    expect(mcpRes.headers.get("mcp-session-id")).toBe("session-99");
    expect(mcpRes.headers.get("set-cookie")).toBeNull();
    expect(mcpRes.headers.get("cache-control")).toBe("no-store");
    expect(mcpRes.headers.get("x-frame-options")).toBe("DENY");
    expect(await mcpRes.json()).toEqual({ jsonrpc: "2.0", id: 7, result: [] });

    // Optional standalone SSE GET is rejected promptly at the relay edge with 405.
    const streamRes = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-alpha/mcp", {
        method: "GET",
        headers: { Accept: "text/event-stream" },
      }),
      env
    );
    expect(streamRes.status).toBe(405);
    expect(streamRes.headers.get("allow")).toBe("POST, DELETE");
    expect(streamRes.headers.get("cache-control")).toBe("no-store");
    expect(await streamRes.json()).toEqual({
      error: { code: "METHOD_NOT_ALLOWED", message: "Relay supports MCP POST and DELETE" },
    });

    // Timeout on a dispatched request produces 504 Gateway Timeout.
    const timeoutRes = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-alpha/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_local_token_abc",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 8, method: "tools/list" }),
      }),
      env
    );
    expect(timeoutRes.status).toBe(504);

    // Mid-request disconnect produces 502 Bad Gateway and acknowledges the peer close frame.
    const dropPromise = relayWorker.fetch(
      new Request("https://relay.example/nodes/node-alpha/mcp", {
        method: "DELETE",
        headers: { Authorization: "Bearer hsn_local_token_abc" },
      }),
      env
    );
    await Bun.sleep(10);
    doInstance.webSocketClose(activeSocket, 1000, "Normal closure");
    const dropRes = await dropPromise;
    expect(dropRes.status).toBe(502);
    expect(activeSocket.closedCode).toBe(1000);
    expect(activeSocket.closedReason).toBe("Normal closure");
  });

  test("rejects missing Bearer headers before body read and enforces optional RELAY_ALLOWED_NODE_ID", async () => {
    const secret = "worker_shared_relay_secret_123456";
    const { env } = createWorkerHarness({ secret, allowedNodeId: "pinned-node" });

    // Wrong nodeId is rejected with 403 even with a valid relay secret when pinned.
    const otherConnect = await relayWorker.fetch(
      new Request("https://relay.example/nodes/other-node/connect", {
        headers: { Upgrade: "websocket", "X-HansonHub-Relay-Secret": secret },
      }),
      env
    );
    expect(otherConnect.status).toBe(403);

    const pinnedConnect = await relayWorker.fetch(
      new Request("https://relay.example/nodes/pinned-node/connect", {
        headers: { Upgrade: "websocket", "X-HansonHub-Relay-Secret": secret },
      }),
      env
    );
    expect(pinnedConnect.status).toBe(200);

    // Missing Bearer token is rejected with 401 at the Worker edge before pulling the body.
    let unauthBodyPulled = false;
    const unauthStream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          unauthBodyPulled = true;
          controller.enqueue(new TextEncoder().encode("{}"));
          controller.close();
        },
      },
      { highWaterMark: 0 }
    );
    const unauthRes = await relayWorker.fetch(
      new Request("https://relay.example/nodes/pinned-node/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: unauthStream,
      }),
      env
    );
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get("cache-control")).toBe("no-store");
    expect(unauthBodyPulled).toBe(false);
  });

  test("caps concurrent in-flight forwards before reading body and recovers after completion, disconnect, timeout, and stalled uploads", async () => {
    const secret = "worker_shared_relay_secret_123456";
    const { env, getDO } = createWorkerHarness({ secret, timeoutMs: 80 });

    const connectRes = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-cap/connect", {
        headers: { Upgrade: "websocket", "X-HansonHub-Relay-Secret": secret },
      }),
      env
    );
    expect(connectRes.status).toBe(200);
    const { doInstance, serverSockets } = getDO("node-cap");
    const socket1 = serverSockets[0]!;

    // Fill all 4 default admission slots with in-flight POST requests.
    const inFlightPromises = [1, 2, 3, 4].map((n) =>
      relayWorker.fetch(
        new Request("https://relay.example/nodes/node-cap/mcp", {
          method: "POST",
          headers: {
            Authorization: "Bearer hsn_local_token_cap",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: n, method: "tools/list" }),
        }),
        env
      )
    );
    await Bun.sleep(15);
    expect(socket1.sent).toHaveLength(4);

    // 5th concurrent request must be rejected with 429 BEFORE its stream body is pulled.
    let fifthBodyPulled = false;
    const fifthBodyStream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          fifthBodyPulled = true;
          controller.enqueue(new TextEncoder().encode('{"jsonrpc":"2.0","id":5}'));
          controller.close();
        },
      },
      { highWaterMark: 0 }
    );
    const fifthRequest = new Request("https://relay.example/nodes/node-cap/mcp", {
      method: "POST",
      headers: {
        Authorization: "Bearer hsn_local_token_cap",
        "Content-Type": "application/json",
      },
      body: fifthBodyStream,
    });
    const busyRes = await relayWorker.fetch(fifthRequest, env);
    expect(busyRes.status).toBe(429);
    expect(busyRes.headers.get("retry-after")).toBe("1");
    expect(busyRes.headers.get("cache-control")).toBe("no-store");
    expect(busyRes.headers.get("x-frame-options")).toBe("DENY");
    expect(await busyRes.json()).toEqual({
      error: { code: "RELAY_BUSY", message: "Too many requests for this node" },
    });
    expect(fifthBodyPulled).toBe(false);
    expect(fifthRequest.bodyUsed).toBe(false);

    // Completing one in-flight request immediately frees a slot.
    const firstFrame = JSON.parse(socket1.sent[0]!) as { id: string };
    doInstance.webSocketMessage(
      socket1,
      JSON.stringify({
        type: "mcp_response",
        id: firstFrame.id,
        status: 200,
        headers: { "content-type": "application/json" },
        bodyBase64: Buffer.from('{"ok":1}').toString("base64"),
      })
    );
    expect((await inFlightPromises[0]!).status).toBe(200);

    // Next request now fits into the freed slot and succeeds.
    const recoveredPromise = relayWorker.fetch(
      new Request("https://relay.example/nodes/node-cap/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_local_token_cap",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 6, method: "tools/list" }),
      }),
      env
    );
    await Bun.sleep(15);
    expect(socket1.sent).toHaveLength(5);
    const recoveredFrame = JSON.parse(socket1.sent[4]!) as { id: string };
    doInstance.webSocketMessage(
      socket1,
      JSON.stringify({
        type: "mcp_response",
        id: recoveredFrame.id,
        status: 200,
        headers: { "content-type": "application/json" },
        bodyBase64: Buffer.from('{"ok":6}').toString("base64"),
      })
    );
    expect((await recoveredPromise).status).toBe(200);

    // Remaining 3 requests time out (504) and release their slots.
    const timedOutResponses = await Promise.all(inFlightPromises.slice(1));
    expect(timedOutResponses.map((res) => res.status)).toEqual([504, 504, 504]);

    // Disconnect mid-flight (502) releases slots too.
    const dropPromise = relayWorker.fetch(
      new Request("https://relay.example/nodes/node-cap/mcp", {
        method: "DELETE",
        headers: { Authorization: "Bearer hsn_local_token_cap" },
      }),
      env
    );
    await Bun.sleep(10);
    doInstance.webSocketClose(socket1);
    expect((await dropPromise).status).toBe(502);

    // Reconnect and verify a stalled upload times out with 408 and frees capacity cleanly.
    const reconnectRes = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-cap/connect", {
        headers: { Upgrade: "websocket", "X-HansonHub-Relay-Secret": secret },
      }),
      env
    );
    expect(reconnectRes.status).toBe(200);
    const socket2 = serverSockets[1]!;

    const stalledStream = new ReadableStream<Uint8Array>({
      start() {
        // Intentionally never enqueue or close to simulate a stalled upload.
      },
    });
    const stalledRes = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-cap/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_local_token_cap",
          "Content-Type": "application/json",
        },
        body: stalledStream,
      }),
      env
    );
    expect(stalledRes.status).toBe(408);
    expect(stalledRes.headers.get("cache-control")).toBe("no-store");
    expect(await stalledRes.json()).toEqual({
      error: { code: "REQUEST_TIMEOUT", message: "Timed out reading MCP request body" },
    });

    // After stalled upload cleanup, a normal request succeeds on the new socket.
    const finalPromise = relayWorker.fetch(
      new Request("https://relay.example/nodes/node-cap/mcp", {
        method: "POST",
        headers: {
          Authorization: "Bearer hsn_local_token_cap",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" }),
      }),
      env
    );
    await Bun.sleep(10);
    const finalFrame = JSON.parse(socket2.sent[0]!) as { id: string };
    doInstance.webSocketMessage(
      socket2,
      JSON.stringify({
        type: "mcp_response",
        id: finalFrame.id,
        status: 200,
        headers: { "content-type": "application/json" },
        bodyBase64: Buffer.from('{"ok":9}').toString("base64"),
      })
    );
    expect((await finalPromise).status).toBe(200);
  });

  test("caps concurrent takeover requests separately from MCP while always admitting stop/resume (HH-55)", async () => {
    const serverSockets: FakeDurableSocket[] = [];
    const dummyNamespace: RelayDurableObjectNamespace = {
      idFromName: (name) => name,
      get: () => ({ fetch: async () => new Response("unused") }),
    };
    const doInstance = new NodeRelayDO(
      {
        acceptWebSocket(ws) {
          serverSockets.push(ws as FakeDurableSocket);
        },
        getWebSockets() {
          return serverSockets;
        },
      },
      { NODE_RELAY: dummyNamespace },
      {
        createWebSocketPair() {
          const client = new FakeDurableSocket();
          const server = new FakeDurableSocket();
          return [client, server];
        },
        createUpgradeResponse() {
          return new Response(null, { status: 200 });
        },
        requestTimeoutMs: 250,
        maxInFlightTakeover: 2,
        maxInFlightForwards: 1,
      },
    );

    await doInstance.fetch(
      new Request("https://node-relay.internal/connect", {
        headers: { Upgrade: "websocket" },
      }),
    );
    const sock = serverSockets[0]!;

    const makeTakeoverReq = (action: string) =>
      doInstance.fetch(
        new Request("https://node-relay.internal/takeover", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ profileId: "work", action }),
        }),
      );

    // Fill both takeover slots with non-control requests.
    const t1 = makeTakeoverReq("input");
    const t2 = makeTakeoverReq("frame");
    await Bun.sleep(10);

    // 3rd non-control request gets 429 RELAY_BUSY.
    const busyRes = await makeTakeoverReq("input");
    expect(busyRes.status).toBe(429);
    expect(await busyRes.json()).toMatchObject({ error: { code: "RELAY_BUSY" } });

    // Control actions stop and resume MUST still be admitted even when saturated!
    const stopPromise = makeTakeoverReq("stop");
    await Bun.sleep(10);
    expect(sock.sent).toHaveLength(3);
    const stopFrame = JSON.parse(sock.sent[2]!) as {
      id: string;
      connectionGeneration?: number;
      deadlineMs?: number;
      ttlMs?: number;
    };
    expect(typeof stopFrame.connectionGeneration).toBe("number");
    expect(typeof stopFrame.deadlineMs).toBe("number");
    expect(stopFrame.ttlMs).toBeGreaterThan(0);
    doInstance.webSocketMessage(
      sock,
      JSON.stringify({ type: "takeover_response", id: stopFrame.id, status: 200, ok: true, data: { stopped: true } }),
    );
    expect((await stopPromise).status).toBe(200);

    const resumePromise = makeTakeoverReq("resume");
    await Bun.sleep(10);
    expect(sock.sent).toHaveLength(4);
    const resumeFrame = JSON.parse(sock.sent[3]!) as { id: string };
    doInstance.webSocketMessage(
      sock,
      JSON.stringify({ type: "takeover_response", id: resumeFrame.id, status: 200, ok: true, data: { resumed: true } }),
    );
    expect((await resumePromise).status).toBe(200);

    // Resolve t1 and t2 cleanly.
    for (const raw of sock.sent.slice(0, 2)) {
      const f = JSON.parse(raw) as { id: string };
      doInstance.webSocketMessage(
        sock,
        JSON.stringify({ type: "takeover_response", id: f.id, status: 200, ok: true, data: { ok: true } }),
      );
    }
    expect((await t1).status).toBe(200);
    expect((await t2).status).toBe(200);
  });

  test("caches verified Takeover JWT ownership checks for 15s and invalidates on non-200 (Opt #1)", async () => {
    let userCalls = 0;
    let nodeCalls = 0;
    let nowMs = 1_000_000;
    let shouldAuthorize = true;

    const serverSockets: FakeDurableSocket[] = [];
    const dummyNamespace: RelayDurableObjectNamespace = {
      idFromName: (name) => name,
      get: () => ({ fetch: async () => new Response("unused") }),
    };
    const doInstance = new NodeRelayDO(
      {
        acceptWebSocket(ws) {
          serverSockets.push(ws as FakeDurableSocket);
        },
        getWebSockets() {
          return serverSockets;
        },
      },
      { NODE_RELAY: dummyNamespace },
      {
        createWebSocketPair() {
          return [new FakeDurableSocket(), new FakeDurableSocket()];
        },
        createUpgradeResponse() {
          return new Response(null, { status: 200 });
        },
      },
    );
    await doInstance.fetch(
      new Request("https://node-relay.internal/connect", { headers: { Upgrade: "websocket" } }),
    );

    const worker = createRelayWorker({
      now: () => nowMs,
      fetchImpl: async (input: RequestInfo | URL) => {
        const url = typeof input === "string" ? input : input.toString();
        if (url.includes("/auth/v1/user")) {
          userCalls += 1;
          if (!shouldAuthorize) return new Response(JSON.stringify({ error: "revoked" }), { status: 401 });
          return new Response(JSON.stringify({ id: "user-1" }), { status: 200 });
        }
        if (url.includes("/rest/v1/nodes")) {
          nodeCalls += 1;
          if (!shouldAuthorize) return new Response(JSON.stringify([]), { status: 200 });
          return new Response(JSON.stringify([{ id: "node-jwt", relay_tier: "free" }]), { status: 200 });
        }
        return new Response("not found", { status: 404 });
      },
    });

    const env = {
      SUPABASE_URL: "https://proj.supabase.co",
      SUPABASE_SECRET_KEY: "sb_secret_test_key",
      NODE_RELAY: {
        idFromName: () => "id",
        get: () => ({
          fetch: async (req: Request | string) => {
            const r = typeof req === "string" ? new Request(req) : req;
            if (new URL(r.url).pathname === "/takeover") {
              return new Response(JSON.stringify({ ok: true }), { status: 200 });
            }
            return doInstance.fetch(r);
          },
        }),
      },
    };

    const callTakeover = () =>
      worker.fetch(
        new Request("https://relay.example/nodes/node-jwt/takeover", {
          method: "POST",
          headers: {
            Authorization: "Bearer jwt-session-token-abc",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ profileId: "work", action: "frame" }),
        }),
        env,
      );

    expect((await callTakeover()).status).toBe(200);
    expect(userCalls).toBe(1);
    expect(nodeCalls).toBe(1);

    // Second call within 15s hits the positive cache with ZERO Supabase calls!
    nowMs += 5_000;
    expect((await callTakeover()).status).toBe(200);
    expect(userCalls).toBe(1);
    expect(nodeCalls).toBe(1);

    // After 15s TTL expires, Supabase is re-queried and revocation returns 401.
    nowMs += 11_000;
    shouldAuthorize = false;
    expect((await callTakeover()).status).toBe(401);
    expect(userCalls).toBe(2);
  });

  test("rejects unauthenticated takeover requests with 401 without reading the request body", async () => {
    const worker = createRelayWorker();
    let bodyRead = false;
    const bodyStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(JSON.stringify({ profileId: "work", action: "frame" })));
        controller.close();
      },
      pull() {
        bodyRead = true;
      },
    });
    const req = new Request("https://relay.example/nodes/node-auth/takeover", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: bodyStream,
    });
    // Mark spy strictly on getReader as well to prove zero consumption.
    const origGetReader = req.body!.getReader.bind(req.body);
    let readerCreated = false;
    req.body!.getReader = () => {
      readerCreated = true;
      return origGetReader();
    };

    const env = {
      SUPABASE_URL: "https://proj.supabase.co",
      SUPABASE_SECRET_KEY: "sb_secret_test_key",
      NODE_RELAY: {
        idFromName: () => "id",
        get: () => ({ fetch: async () => new Response("should not be called") }),
      },
    };
    const res = await worker.fetch(req, env);
    expect(res.status).toBe(401);
    expect(readerCreated).toBe(false);
    expect(bodyRead).toBe(false);
  });

  test("caps takeover control lane separately and tags mutating takeover timeouts as indeterminate", async () => {
    const serverSockets: FakeDurableSocket[] = [];
    const sentFrames: Array<{ id: string; action: string }> = [];
    const dummyNamespace: RelayDurableObjectNamespace = {
      idFromName: (name) => name,
      get: () => ({ fetch: async () => new Response("unused") }),
    };
    const doInstance = new NodeRelayDO(
      {
        acceptWebSocket(ws) {
          serverSockets.push(ws as FakeDurableSocket);
        },
        getWebSockets() {
          return serverSockets;
        },
      },
      { NODE_RELAY: dummyNamespace },
      {
        createWebSocketPair() {
          const client = new FakeDurableSocket();
          const server = new FakeDurableSocket();
          server.send = (msg: string | ArrayBuffer) => {
            if (typeof msg === "string") {
              const parsed = JSON.parse(msg) as { id: string; action: string };
              sentFrames.push(parsed);
            }
          };
          return [client, server];
        },
        createUpgradeResponse() {
          return new Response(null, { status: 200 });
        },
        requestTimeoutMs: 60,
        maxInFlightTakeover: 1,
        maxInFlightTakeoverControl: 2,
      },
    );
    await doInstance.fetch(
      new Request("https://node-relay.internal/connect", { headers: { Upgrade: "websocket" } }),
    );

    const makeTakeoverReq = (action: string) =>
      doInstance.fetch(
        new Request("https://node-relay.internal/takeover", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ profileId: "work", action }),
        }),
      );

    // Saturate interactive lane (cap = 1)
    const pInput = makeTakeoverReq("input");
    const pSecondInput = await makeTakeoverReq("input");
    expect(pSecondInput.status).toBe(429);

    // Control lane (cap = 2) still admits stop & resume while interactive lane is full,
    // and rejects a 3rd concurrent control action with 429 RELAY_BUSY.
    const pStop = makeTakeoverReq("stop");
    const pResume = makeTakeoverReq("resume");
    const pThirdControl = await makeTakeoverReq("stop");
    expect(pThirdControl.status).toBe(429);

    // Wait for mutating timeout -> 504 with outcome: "indeterminate"
    const [inputRes, stopRes, resumeRes] = await Promise.all([pInput, pStop, pResume]);
    expect(inputRes.status).toBe(504);
    expect((await inputRes.json()) as { outcome?: string }).toMatchObject({
      outcome: "indeterminate",
    });
    expect(stopRes.status).toBe(504);
    expect(resumeRes.status).toBe(504);
  });
});
