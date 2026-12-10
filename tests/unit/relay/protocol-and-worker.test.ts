import { describe, expect, test } from "bun:test";
import relayWorker from "../../../relay/src/index";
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

function createWorkerHarness(options?: { secret?: string; timeoutMs?: number }): {
  env: RelayWorkerEnv;
  getDO: (nodeId: string) => { state: FakeDurableObjectState; doInstance: NodeRelayDO; serverSockets: FakeDurableSocket[] };
} {
  const nodes = new Map<
    string,
    { state: FakeDurableObjectState; doInstance: NodeRelayDO; serverSockets: FakeDurableSocket[] }
  >();

  const env: RelayWorkerEnv = {
    RELAY_AUTH_SECRET: options?.secret ?? "worker_shared_relay_secret_123456",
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
      "X-Hanson-Relay-Secret": "must-strip",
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
    expect(healthRes.headers.get("cache-control")).toBe("no-store");
    expect(healthRes.headers.get("x-content-type-options")).toBe("nosniff");
    expect(healthRes.headers.get("x-frame-options")).toBe("DENY");
    expect(await healthRes.json()).toEqual({ ok: true, service: "hansonhub-relay" });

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

    const wrongSecretConnect = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-1/connect", {
        headers: {
          Upgrade: "websocket",
          "X-Hanson-Relay-Secret": "wrong_secret_value_1234567890",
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
        headers: { Upgrade: "websocket", "X-Hanson-Relay-Secret": secret },
      }),
      env
    );
    expect(connect1.status).toBe(200);

    const statusRes = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-alpha/status", {
        headers: { "X-Hanson-Relay-Secret": secret },
      }),
      env
    );
    expect(statusRes.status).toBe(200);
    expect(await statusRes.json()).toEqual({ online: true, sockets: 1 });

    // A second daemon connection cleanly supersedes the first socket with code 1000.
    const connect2 = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-alpha/connect", {
        headers: { Upgrade: "websocket", "X-Hanson-Relay-Secret": secret },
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

    // Timeout produces 504 Gateway Timeout.
    const timeoutRes = await relayWorker.fetch(
      new Request("https://relay.example/nodes/node-alpha/mcp", { method: "GET" }),
      env
    );
    expect(timeoutRes.status).toBe(504);

    // Mid-request disconnect produces 502 Bad Gateway.
    const dropPromise = relayWorker.fetch(
      new Request("https://relay.example/nodes/node-alpha/mcp", { method: "DELETE" }),
      env
    );
    await Bun.sleep(10);
    doInstance.webSocketClose(activeSocket);
    const dropRes = await dropPromise;
    expect(dropRes.status).toBe(502);
  });
});
