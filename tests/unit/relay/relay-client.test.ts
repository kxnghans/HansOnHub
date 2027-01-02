import { afterEach, describe, expect, test } from "bun:test";
import type { Server, ServerWebSocket } from "bun";
import { NodeRelayClient } from "../../../src/cloud/relay-client";
import {
  RELAY_SECRET_HEADER,
  decodeBinaryRelayFrame,
  encodeBinaryRelayFrame,
  type RelayMcpRequestFrame,
  type RelayMcpResponseFrame,
  type RelayStatusSummary,
} from "../../../src/contracts/relay";

interface MockRelaySocketData {
  nodeId: string;
}

interface MockRelayHarness {
  server: Server<MockRelaySocketData>;
  origin: string;
  upgradeSecrets: Array<string | null>;
  receivedPings: number[];
  receivedPongs: number[];
  closedCodes: number[];
  getActiveSocket: () => ServerWebSocket<MockRelaySocketData> | null;
  waitForConnections: (count: number, timeoutMs?: number) => Promise<void>;
  sendMcpRequest: (frame: RelayMcpRequestFrame) => Promise<RelayMcpResponseFrame>;
}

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

function startMockRelayServer(
  expectedSecret: string,
  options?: {
    shouldReplyPong?: (connectionIndex: number) => boolean;
    firstUpgrade?: Promise<Response>;
    onBinaryResponse?: (raw: Uint8Array) => void;
  }
): MockRelayHarness {
  const upgradeSecrets: Array<string | null> = [];
  const receivedPings: number[] = [];
  const receivedPongs: number[] = [];
  const closedCodes: number[] = [];
  const pendingResponses = new Map<string, (frame: RelayMcpResponseFrame) => void>();
  let activeSocket: ServerWebSocket<MockRelaySocketData> | null = null;
  let openCount = 0;

  const server = Bun.serve<MockRelaySocketData>({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, bunServer) {
      const url = new URL(request.url);
      const match = /^\/nodes\/([^/]+)\/connect$/.exec(url.pathname);
      if (!match) {
        return new Response("Not Found", { status: 404 });
      }
      const providedSecret = request.headers.get(RELAY_SECRET_HEADER);
      upgradeSecrets.push(providedSecret);
      if (providedSecret !== expectedSecret) {
        return new Response("Unauthorized", { status: 401 });
      }
      if (options?.firstUpgrade && upgradeSecrets.length === 1) {
        return options.firstUpgrade;
      }
      const upgraded = bunServer.upgrade(request, {
        data: { nodeId: match[1] ?? "" },
      });
      if (!upgraded) {
        return new Response("Upgrade failed", { status: 400 });
      }
      return undefined;
    },
    websocket: {
      open(ws) {
        activeSocket = ws;
        openCount += 1;
      },
      message(ws, raw) {
        if (typeof raw !== "string" && options?.onBinaryResponse) {
          options.onBinaryResponse(raw);
          return;
        }
        const text =
          typeof raw === "string" ? raw : new TextDecoder().decode(new Uint8Array(raw));
        const frame = JSON.parse(text) as
          | RelayMcpResponseFrame
          | { type: "ping"; ts: number }
          | { type: "pong"; ts: number };
        if (frame.type === "ping") {
          receivedPings.push(frame.ts);
          const replyPong = options?.shouldReplyPong ? options.shouldReplyPong(openCount) : true;
          if (replyPong) {
            ws.send(JSON.stringify({ type: "pong", ts: frame.ts }));
          }
          return;
        }
        if (frame.type === "pong") {
          receivedPongs.push(frame.ts);
          return;
        }
        if (frame.type === "mcp_response") {
          const resolver = pendingResponses.get(frame.id);
          if (resolver) {
            pendingResponses.delete(frame.id);
            resolver(frame);
          }
        }
      },
      close(ws, code) {
        closedCodes.push(code);
        if (activeSocket === ws) {
          activeSocket = null;
        }
      },
    },
  });

  return {
    server,
    origin: `http://127.0.0.1:${server.port}`,
    upgradeSecrets,
    receivedPings,
    receivedPongs,
    closedCodes,
    getActiveSocket: () => activeSocket,
    waitForConnections: (count, timeoutMs) => waitUntil(() => openCount >= count, timeoutMs),
    sendMcpRequest(frame: RelayMcpRequestFrame): Promise<RelayMcpResponseFrame> {
      return new Promise<RelayMcpResponseFrame>((resolve, reject) => {
        if (!activeSocket) {
          reject(new Error("No active daemon socket"));
          return;
        }
        const timer = setTimeout(() => {
          pendingResponses.delete(frame.id);
          reject(new Error(`Timed out waiting for mcp_response ${frame.id}`));
        }, 3_000);

        pendingResponses.set(frame.id, (responseFrame) => {
          clearTimeout(timer);
          resolve(responseFrame);
        });
        activeSocket.send(JSON.stringify(frame));
      });
    },
  };
}

describe("NodeRelayClient integration against local Bun.serve WebSocket relay", () => {
  const activeServers: Array<Server<MockRelaySocketData>> = [];
  const activeClients: NodeRelayClient[] = [];

  afterEach(() => {
    while (activeClients.length > 0) {
      activeClients.pop()?.stop();
    }
    while (activeServers.length > 0) {
      void activeServers.pop()?.stop(true);
    }
  });

  test("takeover RTT reports never resubscribe or replay a static frame", async () => {
    const relaySecret = "relay_secret_viewer_feedback_123";
    const harness = startMockRelayServer(relaySecret);
    activeServers.push(harness.server);
    let subscriptions = 0;
    let stops = 0;
    const samples: number[] = [];
    const client = new NodeRelayClient({
      config: { relayUrl: harness.origin, nodeId: "work", relaySecret },
      dispatchLocalMcp: async () => new Response(),
      subscribeTakeoverStream: () => {
        subscriptions++;
        return () => { stops++; };
      },
      onTakeoverViewerRtt: (_, ms) => { samples.push(ms); },
    });
    activeClients.push(client);
    client.start();
    await harness.waitForConnections(1);
    const ws = harness.getActiveSocket()!;
    const send = (active: boolean, rttMs?: number) =>
      ws.send(JSON.stringify({ type: "takeover_subscribe", profileId: "work", active, rttMs }));
    send(true);
    send(true, 100);
    send(true, 250);
    send(false);
    await waitUntil(() => stops > 0);
    expect(samples).toEqual([100, 250]);
    expect(subscriptions).toBe(1);
    expect(stops).toBe(1);
  });

  test("multi-viewer takeover_subscribe updates viewerCount in place without tearing down the stream", async () => {
    const relaySecret = "relay_secret_multi_viewer_123456";
    const harness = startMockRelayServer(relaySecret);
    activeServers.push(harness.server);
    let subscriptions = 0;
    let stops = 0;
    const viewerUpdates: Array<{ count: number; pushIfUnchanged?: boolean }> = [];
    const client = new NodeRelayClient({
      config: { relayUrl: harness.origin, nodeId: "work", relaySecret },
      dispatchLocalMcp: async () => new Response(),
      subscribeTakeoverStream: () => {
        subscriptions += 1;
        return () => {
          stops += 1;
        };
      },
      onTakeoverViewerCount: (_id, count, opts) => {
        viewerUpdates.push({ count, ...(opts?.pushIfUnchanged !== undefined ? { pushIfUnchanged: opts.pushIfUnchanged } : {}) });
      },
    });
    activeClients.push(client);
    client.start();
    await harness.waitForConnections(1);
    const ws = harness.getActiveSocket()!;
    ws.send(JSON.stringify({ type: "takeover_subscribe", profileId: "work", active: true, viewerCount: 1 }));
    ws.send(JSON.stringify({ type: "takeover_subscribe", profileId: "work", active: true, viewerCount: 2 }));
    ws.send(JSON.stringify({ type: "takeover_subscribe", profileId: "work", active: true, rttMs: 42, viewerCount: 2 }));
    ws.send(JSON.stringify({ type: "takeover_subscribe", profileId: "work", active: true, viewerCount: 1 }));
    ws.send(JSON.stringify({ type: "takeover_subscribe", profileId: "work", active: false, viewerCount: 0 }));
    await waitUntil(() => stops > 0);
    expect(subscriptions).toBe(1);
    expect(stops).toBe(1);
    expect(viewerUpdates).toEqual([
      { count: 1, pushIfUnchanged: false },
      { count: 2, pushIfUnchanged: true },
      { count: 2, pushIfUnchanged: false },
      { count: 1, pushIfUnchanged: false },
      { count: 0 },
    ]);
  });

  test("congested daemon uplink sends only the latest waiting repaint and cancels drains", async () => {
    const relaySecret = "relay_secret_uplink_feedback_123";
    const seen: number[] = [];
    const harness = startMockRelayServer(relaySecret, { onBinaryResponse: packet => seen.push(packet[0]!) });
    activeServers.push(harness.server);
    let push: ((packet: Uint8Array) => void) | undefined;
    let stops = 0;
    const client = new NodeRelayClient({
      config: { relayUrl: harness.origin, nodeId: "work", relaySecret },
      dispatchLocalMcp: async () => new Response(),
      subscribeTakeoverStream: (_, send) => {
        push = send;
        return () => { stops++; };
      },
    });
    activeClients.push(client);
    client.start();
    await harness.waitForConnections(1);
    const ws = harness.getActiveSocket()!;
    ws.send(JSON.stringify({ type: "takeover_subscribe", profileId: "work", active: true }));
    await waitUntil(() => !!push);
    let buffered = 1024 * 1024;
    Object.defineProperty((client as unknown as { socket: WebSocket }).socket, "bufferedAmount", { get: () => buffered });
    for (let i = 0; i < 30; i++) push!(Uint8Array.of(i));
    expect(seen).toEqual([]);
    buffered = 0;
    await waitUntil(() => seen.length > 0);
    expect(seen).toEqual([29]);
    buffered = 1024 * 1024;
    push!(Uint8Array.of(30));
    ws.send(JSON.stringify({ type: "takeover_subscribe", profileId: "work", active: false }));
    await waitUntil(() => stops === 1);
    buffered = 0;
    await Bun.sleep(75);
    expect(seen).toEqual([29]);
  });

  test("authenticates with X-HansonHub-Relay-Secret and roundtrips POST, DELETE, 401, and 200 MCP traffic", async () => {
    const relaySecret = "relay_secret_integration_test_998877";
    const harness = startMockRelayServer(relaySecret);
    activeServers.push(harness.server);

    const statusHistory: RelayStatusSummary[] = [];
    const observedMethods: string[] = [];

    const client = new NodeRelayClient({
      config: {
        relayUrl: harness.origin,
        nodeId: "dev-box-1",
        relaySecret,
      },
      pingIntervalMs: 100,
      reconnectBaseMs: 10,
      reconnectMaxMs: 30,
      onStatusChange: (status) => {
        statusHistory.push(status);
      },
      dispatchLocalMcp: async (request) => {
        observedMethods.push(request.method);
        expect(new URL(request.url).origin).toBe("http://127.0.0.1");
        expect(request.headers.get("cookie")).toBeNull();

        if (request.headers.get("authorization") !== "Bearer hsn_valid_client_token") {
          return new Response(
            JSON.stringify({ error: { code: "UNAUTHORIZED", message: "Bearer token required" } }),
            {
              status: 401,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "WWW-Authenticate": 'Bearer realm="hansonhub"',
              },
            }
          );
        }

        if (request.method === "POST") {
          const bodyText = await request.text();
          return new Response(JSON.stringify({ echoed: JSON.parse(bodyText) }), {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Mcp-Session-Id": "mcp-sess-123",
              "Mcp-Protocol-Version": "2025-03-26",
              "Set-Cookie": "local-cookie-must-not-escape",
            },
          });
        }

        return new Response("", {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    activeClients.push(client);
    client.start();

    await harness.waitForConnections(1);
    await waitUntil(() => client.getStatus().state === "connected");

    // Verify upgrade header authentication and secret-free status summary.
    expect(harness.upgradeSecrets).toEqual([relaySecret]);
    const connectedStatus = client.getStatus();
    expect(connectedStatus.enabled).toBe(true);
    expect(connectedStatus.state).toBe("connected");
    expect(connectedStatus.remoteMcpUrl).toBe(`${harness.origin}/nodes/dev-box-1/mcp`);
    expect(connectedStatus.lastConnectedAt).not.toBeNull();
    expect(JSON.stringify(connectedStatus)).not.toContain(relaySecret);
    expect(JSON.stringify(statusHistory)).not.toContain(relaySecret);

    // 1. Unauthorized POST passes through 401 + WWW-Authenticate cleanly.
    const unauthRes = await harness.sendMcpRequest({
      type: "mcp_request",
      id: "req-401",
      method: "POST",
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1 })).toString("base64"),
    });
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers["www-authenticate"]).toBe('Bearer realm="hansonhub"');

    // 2. Authorized POST passes through 200 + allowlisted MCP headers and strips Set-Cookie.
    const postRes = await harness.sendMcpRequest({
      type: "mcp_request",
      id: "req-post",
      method: "POST",
      headers: {
        authorization: "Bearer hsn_valid_client_token",
        "content-type": "application/json",
        cookie: "should-strip-on-client-side",
      },
      bodyBase64: Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })).toString(
        "base64"
      ),
    });
    expect(postRes.status).toBe(200);
    expect(postRes.headers["mcp-session-id"]).toBe("mcp-sess-123");
    expect(postRes.headers["mcp-protocol-version"]).toBe("2025-03-26");
    expect(postRes.headers["set-cookie"]).toBeUndefined();
    expect(JSON.parse(Buffer.from(postRes.bodyBase64, "base64").toString("utf8"))).toEqual({
      echoed: { jsonrpc: "2.0", id: 2, method: "tools/list" },
    });

    // 3. DELETE roundtrip.
    const delRes = await harness.sendMcpRequest({
      type: "mcp_request",
      id: "req-del",
      method: "DELETE",
      headers: {
        authorization: "Bearer hsn_valid_client_token",
        "mcp-session-id": "mcp-sess-123",
      },
      bodyBase64: null,
    });
    expect(delRes.status).toBe(200);
    expect(observedMethods).toEqual(["POST", "POST", "DELETE"]);

    // 4. Verify both server-initiated ping -> pong and client keepalive ping.
    harness.getActiveSocket()!.send(JSON.stringify({ type: "ping", ts: 424242 }));
    await waitUntil(() => harness.receivedPongs.includes(424242));
    await waitUntil(() => harness.receivedPings.length >= 1);
    // beta.18 responds to keepalive with a bare pong. Stay connected on standard JSON.
    await waitUntil(() => client.getStatus().negotiatedRelayCapabilities?.length === 0);
    expect(client.getStatus().state).toBe("connected");
    harness.getActiveSocket()!.send(JSON.stringify({ type: "pong", ts: 0,
      capabilities: ["catalog_listen", "binary_deflate_v1", "untrusted-peer-data"] }));
    await waitUntil(() => client.getStatus().negotiatedRelayCapabilities?.length === 2);
    expect(client.getStatus().negotiatedRelayCapabilities).toEqual(["catalog_listen", "binary_deflate_v1"]);
  });

  test("binary MCP dispatch preserves plain and deflated request bytes and response IDs", async () => {
    const relaySecret = "binary-relay-roundtrip-123456";
    const replies: Uint8Array[] = [];
    const harness = startMockRelayServer(relaySecret, { onBinaryResponse: raw => replies.push(raw) });
    activeServers.push(harness.server);
    const client = new NodeRelayClient({
      config: { nodeId: "binary-test", relayUrl: harness.origin, relaySecret },
      dispatchLocalMcp: async request => new Response(await request.arrayBuffer()),
    });
    activeClients.push(client);
    client.start();
    await waitUntil(() => client.getStatus().state === "connected");
    for (const id of ["small", "large"]) {
      const text = JSON.stringify({ id, method: "tools/call", params: { name: "read_page",
        arguments: { query: "é".repeat(id === "small" ? 3 : 3000) } } });
      const packet = await encodeBinaryRelayFrame(
        { type: "mcp_request", id, method: "POST", headers: { "content-type": "application/json" } },
        new TextEncoder().encode(text)
      );
      harness.getActiveSocket()!.send(packet);
      await waitUntil(() => replies.length > 0);
      const reply = await decodeBinaryRelayFrame(replies.shift()!);
      expect(reply?.header).toMatchObject({ type: "mcp_response", id, status: 200 });
      expect(new TextDecoder().decode(reply?.body)).toBe(text);
    }
  });

  test("bounds a silent upgrade and ignores its late response after recovery", async () => {
    const relaySecret = "relay_secret_silent_upgrade_928325";
    const delayed = Promise.withResolvers<Response>();
    const harness = startMockRelayServer(relaySecret, { firstUpgrade: delayed.promise });
    activeServers.push(harness.server);
    const history: RelayStatusSummary[] = [];
    const client = new NodeRelayClient({
      config: { relayUrl: harness.origin, nodeId: "node-stall", relaySecret },
      connectTimeoutMs: 150,
      reconnectBaseMs: 10,
      pingIntervalMs: 100,
      dispatchLocalMcp: async () => new Response("ok"),
      onStatusChange: status => history.push(status),
    });
    activeClients.push(client);
    client.start();
    await harness.waitForConnections(1);
    delayed.resolve(new Response("Late response", { status: 503 }));
    await waitUntil(() => harness.receivedPings.length >= 2);
    expect(history.map(s => s.state)).toEqual(["connecting", "disconnected", "connecting", "connected"]);
    expect(history[1]?.lastError).toBe("Relay connection timed out");
    expect(client.getStatus().lastError).toBeNull();
    expect(harness.upgradeSecrets).toHaveLength(2);
  });

  test("reconnects after server disconnect, frames safe 500 errors, and stops cleanly without reconnecting", async () => {
    const relaySecret = "relay_secret_reconnect_test_556677";
    const harness = startMockRelayServer(relaySecret);
    activeServers.push(harness.server);

    const client = new NodeRelayClient({
      config: {
        relayUrl: harness.origin,
        nodeId: "node-resilient",
        relaySecret,
      },
      pingIntervalMs: 500,
      reconnectBaseMs: 10,
      reconnectMaxMs: 30,
      dispatchLocalMcp: async () => {
        throw new Error(`Boom leaking ${relaySecret} and Bearer hsn_secret_token_xyz`);
      },
    });
    activeClients.push(client);
    client.start();

    await harness.waitForConnections(1);
    await waitUntil(() => client.getStatus().state === "connected");

    // Local dispatch failure must return a safe static 500 error frame with zero secret leakage.
    const errRes = await harness.sendMcpRequest({
      type: "mcp_request",
      id: "req-boom",
      method: "POST",
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from("{}").toString("base64"),
    });
    expect(errRes.status).toBe(500);
    const errBody = Buffer.from(errRes.bodyBase64, "base64").toString("utf8");
    expect(errBody).not.toContain(relaySecret);
    expect(errBody).not.toContain("hsn_secret_token_xyz");
    expect(JSON.parse(errBody)).toEqual({
      error: { code: "INTERNAL_ERROR", message: "Local MCP dispatch failed" },
    });

    // Drop the socket from the server side and verify automatic reconnect.
    harness.getActiveSocket()!.close(1012, "server restart");
    await harness.waitForConnections(2);
    await waitUntil(() => client.getStatus().state === "connected");
    expect(harness.upgradeSecrets).toHaveLength(2);

    // Clean stop closes the socket and prevents any subsequent reconnect attempts.
    const connectionsBeforeStop = harness.upgradeSecrets.length;
    client.stop();
    await waitUntil(() => harness.getActiveSocket() === null);
    expect(client.getStatus().state).toBe("disconnected");
    expect(JSON.stringify(client.getStatus())).not.toContain(relaySecret);

    await Bun.sleep(60);
    expect(harness.upgradeSecrets.length).toBe(connectionsBeforeStop);
  });

  test("reconnects automatically when relay heartbeats go unanswered and resumes MCP traffic", async () => {
    const relaySecret = "relay_secret_heartbeat_test_112233";
    // Connection 1 drops all pings silently; connection 2 answers pings normally.
    const harness = startMockRelayServer(relaySecret, {
      shouldReplyPong: (connectionIndex) => connectionIndex >= 2,
    });
    activeServers.push(harness.server);

    const statusHistory: RelayStatusSummary[] = [];
    const client = new NodeRelayClient({
      config: {
        relayUrl: harness.origin,
        nodeId: "node-heartbeat",
        relaySecret,
      },
      pingIntervalMs: 100,
      reconnectBaseMs: 10,
      reconnectMaxMs: 25,
      onStatusChange: (status) => {
        statusHistory.push(status);
      },
      dispatchLocalMcp: async (request) => {
        const body = await request.text();
        return new Response(JSON.stringify({ recovered: true, body: JSON.parse(body) }), {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      },
    });
    activeClients.push(client);
    client.start();

    await harness.waitForConnections(1);
    await waitUntil(() => client.getStatus().state === "connected");

    // Wait for missed-pong timeout to close socket #1 and establish replacement socket #2.
    await harness.waitForConnections(2, 3_000);
    await waitUntil(() => client.getStatus().state === "connected" && client.getStatus().lastError === null);

    expect(
      statusHistory.some(
        (entry) =>
          entry.state === "disconnected" && entry.lastError === "Relay heartbeat timed out"
      )
    ).toBe(true);
    expect(harness.closedCodes).toContain(4000);

    // Subsequent MCP request succeeds over the replacement connection.
    const recoveredRes = await harness.sendMcpRequest({
      type: "mcp_request",
      id: "req-after-heartbeat-recover",
      method: "POST",
      headers: {
        authorization: "Bearer hsn_valid_client_token",
        "content-type": "application/json",
      },
      bodyBase64: Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 10, method: "tools/list" })).toString(
        "base64"
      ),
    });
    expect(recoveredRes.status).toBe(200);
    expect(JSON.parse(Buffer.from(recoveredRes.bodyBase64, "base64").toString("utf8"))).toEqual({
      recovered: true,
      body: { jsonrpc: "2.0", id: 10, method: "tools/list" },
    });
  });

  test("caps concurrent local MCP dispatches independently and recovers when slots free", async () => {
    const relaySecret = "relay_secret_cap_test_99887766";
    const harness = startMockRelayServer(relaySecret);
    activeServers.push(harness.server);

    const gates: Array<() => void> = [];
    let dispatchCount = 0;
    const client = new NodeRelayClient({
      config: {
        relayUrl: harness.origin,
        nodeId: "node-local-cap",
        relaySecret,
      },
      maxInFlightRequests: 2,
      dispatchLocalMcp: async () => {
        dispatchCount += 1;
        await new Promise<void>((resolve) => {
          gates.push(resolve);
        });
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        });
      },
    });
    activeClients.push(client);
    client.start();

    await harness.waitForConnections(1);
    await waitUntil(() => client.getStatus().state === "connected");

    const req1 = harness.sendMcpRequest({
      type: "mcp_request",
      id: "cap-1",
      method: "POST",
      headers: { authorization: "Bearer hsn_valid_token", "content-type": "application/json" },
      bodyBase64: Buffer.from("{}").toString("base64"),
    });
    const req2 = harness.sendMcpRequest({
      type: "mcp_request",
      id: "cap-2",
      method: "POST",
      headers: { authorization: "Bearer hsn_valid_token", "content-type": "application/json" },
      bodyBase64: Buffer.from("{}").toString("base64"),
    });
    await waitUntil(() => dispatchCount === 2);

    // The queued third request times out without a dispatch if neither slot frees up.
    const busyRes = await harness.sendMcpRequest({
      type: "mcp_request",
      id: "cap-3",
      method: "POST",
      headers: { authorization: "Bearer hsn_valid_token", "content-type": "application/json" },
      bodyBase64: Buffer.from("{}").toString("base64"),
    });
    expect(busyRes.status).toBe(429);
    expect(busyRes.headers["retry-after"]).toBe("1");
    expect(dispatchCount).toBe(2);

    // Completing the two in-flight dispatches frees capacity for a subsequent request.
    gates.shift()?.();
    gates.shift()?.();
    expect((await req1).status).toBe(200);
    expect((await req2).status).toBe(200);

    const req4 = harness.sendMcpRequest({
      type: "mcp_request",
      id: "cap-4",
      method: "POST",
      headers: { authorization: "Bearer hsn_valid_token", "content-type": "application/json" },
      bodyBase64: Buffer.from("{}").toString("base64"),
    });
    await waitUntil(() => dispatchCount === 3);
    gates.shift()?.();
    expect((await req4).status).toBe(200);
  });

  test("replacePairingSecret rotates handshake credential live, redacts old and new secrets, and resumes MCP traffic (HH-32)", async () => {
    const oldSecret = `hsn_node_${"1".repeat(64)}`;
    const newSecret = `hsn_node_${"2".repeat(64)}`;
    let expectedSecret = oldSecret;
    const upgradeSecrets: Array<string | null> = [];
    let openCount = 0;
    let activeSocket: ServerWebSocket<MockRelaySocketData> | null = null;
    const pendingResponses = new Map<string, (frame: RelayMcpResponseFrame) => void>();

    const server = Bun.serve<MockRelaySocketData>({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request, bunServer) {
        const providedSecret = request.headers.get(RELAY_SECRET_HEADER);
        upgradeSecrets.push(providedSecret);
        if (providedSecret !== expectedSecret) {
          return new Response(`Rejected credential ${providedSecret ?? ""}`, { status: 401 });
        }
        const upgraded = bunServer.upgrade(request, { data: { nodeId: "node-rotate" } });
        return upgraded ? undefined : new Response("Upgrade failed", { status: 400 });
      },
      websocket: {
        open(ws) {
          activeSocket = ws;
          openCount += 1;
        },
        message(_ws, raw) {
          const text =
            typeof raw === "string" ? raw : new TextDecoder().decode(new Uint8Array(raw));
          const frame = JSON.parse(text) as RelayMcpResponseFrame | { type: string };
          if (frame.type === "mcp_response" && "id" in frame) {
            const resolver = pendingResponses.get(frame.id);
            if (resolver) {
              pendingResponses.delete(frame.id);
              resolver(frame);
            }
          }
        },
        close(ws) {
          if (activeSocket === ws) {
            activeSocket = null;
          }
        },
      },
    });
    activeServers.push(server);

    const statusHistory: RelayStatusSummary[] = [];
    const client = new NodeRelayClient({
      config: {
        relayUrl: `http://127.0.0.1:${server.port}`,
        nodeId: "node-rotate",
        relaySecret: oldSecret,
      },
      pingIntervalMs: 500,
      reconnectBaseMs: 25,
      reconnectMaxMs: 100,
      onStatusChange: (status) => statusHistory.push(status),
      dispatchLocalMcp: async () =>
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" },
        }),
    });
    activeClients.push(client);
    client.start();

    await waitUntil(() => openCount >= 1 && client.getStatus().state === "connected");
    expect(upgradeSecrets).toEqual([oldSecret]);

    // Control plane rotates the accepted secret; live relay client swaps credential and reconnects cleanly.
    expectedSecret = newSecret;
    client.replacePairingSecret(newSecret);

    await waitUntil(() => openCount >= 2 && client.getStatus().state === "connected");
    expect(upgradeSecrets.at(-1)).toBe(newSecret);

    // MCP traffic succeeds over the replacement socket authenticated with the rotated secret.
    const responsePromise = new Promise<RelayMcpResponseFrame>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Timed out waiting for rotated response")), 3_000);
      pendingResponses.set("req-after-rotate", (frame) => {
        clearTimeout(timer);
        resolve(frame);
      });
    });
    activeSocket!.send(
      JSON.stringify({
        type: "mcp_request",
        id: "req-after-rotate",
        method: "POST",
        headers: { "content-type": "application/json" },
        bodyBase64: Buffer.from("{}").toString("base64"),
      })
    );
    const rotatedResponse = await responsePromise;
    expect(rotatedResponse.status).toBe(200);

    // Trigger a close carrying both old and new secrets in the close reason to verify redaction.
    activeSocket!.close(4001, `bad ${oldSecret} and ${newSecret}`);
    await waitUntil(() =>
      statusHistory.some(
        (entry) => entry.lastError !== null && entry.lastError.includes("[REDACTED]")
      )
    );
    const serializedStatuses = JSON.stringify(statusHistory);
    expect(serializedStatuses).not.toContain(oldSecret);
    expect(serializedStatuses).not.toContain(newSecret);
  });

  test("stream frames, verification and diagnostics continue during an unresponsive submission", async () => {
    const relaySecret = "simultaneous-traffic-test-secret";
    const packets: number[] = [];
    const harness = startMockRelayServer(relaySecret, { onBinaryResponse: bytes => packets.push(bytes[0]!) });
    activeServers.push(harness.server);
    let push: ((packet: Uint8Array) => void) | undefined;
    let calls = 0;
    let finish!: () => void;
    const client = new NodeRelayClient({
      config: { nodeId: "stream", relayUrl: harness.origin, relaySecret },
      maxInFlightRequests: 1, controlDispatchTimeoutMs: 100, mcpDispatchTimeoutMs: 1500,
      subscribeTakeoverStream: (_, send) => { push = send; return () => { push = undefined; }; },
      dispatchLocalMcp: async request => {
        const { id } = await request.json() as { id: string };
        if (id === "interact") {
          calls++;
          await new Promise<void>(resolve => { finish = resolve; });
        }
        if (id === "session_status") await Bun.sleep(180);
        return new Response("ok");
      },
    });
    activeClients.push(client);
    client.start();
    await harness.waitForConnections(1);
    harness.getActiveSocket()!.send(JSON.stringify({ type: "takeover_subscribe", profileId: "work", active: true }));
    await waitUntil(() => !!push);
    const call = (id: string) => harness.sendMcpRequest({
      type: "mcp_request", id, method: "POST", headers: {},
      bodyBase64: Buffer.from(JSON.stringify({ id, method: "tools/call", params: { name: id,
        arguments: id === "session_status" ? { waitForChallenge: "chg_1" } : {} } })).toString("base64"),
    });
    const pending = call("interact");
    await waitUntil(() => calls === 1);
    push!(Uint8Array.of(1));
    const check = call("session_status");
    expect((await call("read_daemon_logs")).status).toBe(200);
    push!(Uint8Array.of(2));
    expect((await check).status).toBe(200);
    await waitUntil(() => packets.length === 2);
    expect(packets).toEqual([1, 2]);
    finish();
    expect((await pending).status).toBe(200);
    expect(calls).toBe(1);
  });

  test("reconnect isolates hung submissions and diagnostics, even when their handlers ignore abort", async () => {
    const relaySecret = "reconnect-lanes-test-secret";
    const harness = startMockRelayServer(relaySecret);
    activeServers.push(harness.server);
    const seen: string[] = [];
    const gates: Array<() => void> = [];
    const client = new NodeRelayClient({
      config: { nodeId: "reconnect", relayUrl: harness.origin, relaySecret },
      maxInFlightRequests: 1, maxInFlightControlRequests: 1, reconnectBaseMs: 25, reconnectMaxMs: 100,
      dispatchLocalMcp: async request => {
        const { id } = await request.json() as { id: string };
        seen.push(id);
        if (id.startsWith("old") || id === "fresh-held") await new Promise<void>(resolve => gates.push(resolve));
        return new Response("ok");
      },
    });
    activeClients.push(client);
    client.start();
    await harness.waitForConnections(1);
    const frame = (id: string, name: string) => ({
      type: "mcp_request" as const, id, method: "POST" as const, headers: {},
      bodyBase64: Buffer.from(JSON.stringify({ id, method: "tools/call", params: { name } })).toString("base64"),
    });
    const socket = harness.getActiveSocket()!;
    socket.send(JSON.stringify(frame("old-submit", "interact")));
    socket.send(JSON.stringify(frame("old-logs", "read_daemon_logs")));
    await waitUntil(() => seen.length === 2);
    socket.close(1012, "dropped");
    await harness.waitForConnections(2);
    const held = harness.sendMcpRequest(frame("fresh-held", "read_page"));
    const logs = await harness.sendMcpRequest(frame("fresh-logs", "read_daemon_logs"));
    expect(logs.status).toBe(200);
    await waitUntil(() => gates.length === 3);
    gates.shift()?.();
    gates.shift()?.();
    const next = harness.sendMcpRequest(frame("fresh-next", "read_page"));
    await Bun.sleep(40);
    expect(seen).not.toContain("fresh-next");
    gates.shift()?.();
    expect((await held).status).toBe(200);
    expect((await next).status).toBe(200);
    expect(seen.filter(id => id === "old-submit")).toHaveLength(1);
  });

  test("relay drains queued requests in order and drops queued work when disconnected", async () => {
    const relaySecret = "queue-test-secret-123456";
    const harness = startMockRelayServer(relaySecret);
    activeServers.push(harness.server);
    const seen: string[] = [];
    const gates: Array<() => void> = [];
    const client = new NodeRelayClient({
      config: { nodeId: "queued", relayUrl: harness.origin, relaySecret },
      maxInFlightRequests: 1,
      dispatchLocalMcp: async (request) => {
        seen.push(await request.text());
        await new Promise<void>((resolve) => gates.push(resolve));
        return new Response("ok", { headers: { "retry-after": "2" } });
      },
    });
    activeClients.push(client);
    client.start();
    await waitUntil(() => client.getStatus().state === "connected");
    const send = (id: string) => harness.getActiveSocket()?.send(JSON.stringify({
      type: "mcp_request", id, method: "POST", headers: {}, bodyBase64: Buffer.from(id).toString("base64"),
    }));
    const first = harness.sendMcpRequest({
      type: "mcp_request", id: "a", method: "POST", headers: {}, bodyBase64: Buffer.from("a").toString("base64"),
    });
    send("b");
    send("c");
    await waitUntil(() => seen.length === 1);
    gates.shift()?.();
    expect((await first).headers["retry-after"]).toBe("2");
    await waitUntil(() => seen.length === 2);
    expect(seen).toEqual(["a", "b"]);
    client.stop();
    gates.shift()?.();
    await Bun.sleep(20);
    expect(seen).toEqual(["a", "b"]);
  });

  test("rejects expired takeover_request frames before dispatch with TAKEOVER_EXPIRED (HH-55)", async () => {
    const relaySecret = "takeover-fence-secret-123456";
    const harness = startMockRelayServer(relaySecret);
    activeServers.push(harness.server);

    let dispatched = 0;
    const isFreshHolder: { fn: (() => boolean) | null } = { fn: null };
    const replies: Array<{ id: string; status: number; ok: boolean; data?: unknown; error?: { code: string } }> = [];

    const client = new NodeRelayClient({
      config: { nodeId: "fence-node", relayUrl: harness.origin, relaySecret },
      dispatchLocalMcp: async () => new Response("ok"),
      dispatchTakeover: async (_frame, meta) => {
        dispatched += 1;
        isFreshHolder.fn = meta?.isConnectionFresh ?? null;
        return { status: 200, ok: true, data: { ok: true } };
      },
    });
    activeClients.push(client);
    client.start();
    await waitUntil(() => client.getStatus().state === "connected");

    const ws = harness.getActiveSocket()!;
    const origMessage = harness.server.reload;
    void origMessage;

    const replyPromise = new Promise<void>((resolve) => {
      const serverWithListener = Bun.serve<MockRelaySocketData>({
        hostname: "127.0.0.1",
        port: 0,
        fetch(req, s) {
          if (s.upgrade(req, { data: { nodeId: "fence-node-2" } })) return undefined;
          return new Response("no", { status: 400 });
        },
        websocket: {
          open(sock) {
            // 1. Legacy expired deadline (no ttlMs) -> rejected before dispatch.
            sock.send(JSON.stringify({
              type: "takeover_request",
              id: "expired-1",
              deadlineMs: Date.now() - 500,
              connectionGeneration: 1,
              profileId: "work",
              action: "input",
              payload: { type: "type", text: "stale" },
            }));
            // 2. Clock-skew resilience: past remote deadlineMs but positive ttlMs -> anchored to local clock and dispatched!
            sock.send(JSON.stringify({
              type: "takeover_request",
              id: "fresh-skew-1",
              deadlineMs: Date.now() - 60_000,
              ttlMs: 10_000,
              connectionGeneration: 1,
              profileId: "work",
              action: "frame",
            }));
            // 3. Zero ttlMs -> immediately expired before dispatch.
            sock.send(JSON.stringify({
              type: "takeover_request",
              id: "expired-ttl-0",
              deadlineMs: Date.now() + 30_000,
              ttlMs: 0,
              connectionGeneration: 1,
              profileId: "work",
              action: "input",
              payload: { type: "click", x: 1, y: 1 },
            }));
          },
          message(_sock, raw) {
            const parsed = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(new Uint8Array(raw)));
            if (parsed.type === "takeover_response") {
              replies.push(parsed);
              if (replies.length >= 3) resolve();
            }
          },
        },
      });
      activeServers.push(serverWithListener);
      const client2 = new NodeRelayClient({
        config: { nodeId: "fence-node-2", relayUrl: `http://127.0.0.1:${serverWithListener.port}`, relaySecret },
        dispatchLocalMcp: async () => new Response("ok"),
        dispatchTakeover: async (_frame, meta) => {
          dispatched += 1;
          isFreshHolder.fn = meta?.isConnectionFresh ?? null;
          expect(typeof meta?.deadlineMs).toBe("number");
          expect(meta!.deadlineMs!).toBeGreaterThan(Date.now());
          return { status: 200, ok: true, data: { ok: true } };
        },
      });
      activeClients.push(client2);
      client2.start();
    });
    void ws;

    await replyPromise;
    expect(dispatched).toBe(1);
    const expiredReply = replies.find((r) => r.id === "expired-1");
    expect(expiredReply?.status).toBe(504);
    expect(expiredReply?.ok).toBe(false);
    expect(expiredReply?.error?.code).toBe("TAKEOVER_EXPIRED");
    expect(expiredReply?.data).toEqual({ outcome: "rejected_before_dispatch" });
    const expiredTtlReply = replies.find((r) => r.id === "expired-ttl-0");
    expect(expiredTtlReply?.status).toBe(504);
    expect(expiredTtlReply?.error?.code).toBe("TAKEOVER_EXPIRED");
    const freshReply = replies.find((r) => r.id === "fresh-skew-1");
    expect(freshReply?.status).toBe(200);
    expect(freshReply?.ok).toBe(true);
    expect(isFreshHolder.fn?.()).toBe(true);
  });
});
