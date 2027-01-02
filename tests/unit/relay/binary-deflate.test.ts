import { describe, expect, spyOn, test } from "bun:test";
import {
  RELAY_BINARY_DEFLATE_CAPABILITY,
  RELAY_TAKEOVER_WS_CAPABILITY,
  RELAY_TAKEOVER_WS_INPUT_CAPABILITY,
  RelayPayloadTooLargeError,
  TakeoverFrameWindow,
  decodeBinaryRelayFrame,
  decodeTakeoverStreamPacket,
  encodeBinaryRelayFrame,
  encodeTakeoverStreamPacket,
  isBinaryRelayFrame,
} from "@hansonhub/contracts/relay";
import { NodeRelayDO, RELAY_PROTOCOL_CAPABILITIES_HEADER } from "../../../relay/src/node-relay-do";
import { createRelayWorker } from "../../../relay/src/index";
import { PROTOCOL_VERSION_HEADER } from "@hansonhub/contracts/protocol-version";

function createMockWebSocketPair() {
  const sentToClient: Array<string | ArrayBuffer> = [];
  const sentToServer: Array<string | ArrayBuffer> = [];
  let attachment: unknown = null;
  const serverSocket = {
    readyState: 1,
    send(msg: string | ArrayBuffer) {
      sentToClient.push(msg);
    },
    close() {
      this.readyState = 3;
    },
    serializeAttachment(value: unknown) {
      attachment = value;
    },
    deserializeAttachment() {
      return attachment;
    },
  };
  const clientSocket = {
    readyState: 1,
    send(msg: string | ArrayBuffer) {
      sentToServer.push(msg);
    },
    close() {
      this.readyState = 3;
    },
  };
  return { clientSocket, serverSocket, sentToClient, sentToServer };
}

describe("Relay binary + deflate-raw wire protocol (binary_deflate_v1)", () => {
  test("compresses JSON MCP payloads >= 1 KiB by >= 8x and avoids base64 bloat", async () => {
    const samplePayload = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              origin: "https://example.com",
              elements: Array.from({ length: 120 }, (_, i) => ({
                ref: `@e${i + 1}`,
                role: "button",
                label: `Action item button number ${i + 1} in workspace panel`,
                visible: true,
              })),
            }),
          },
        ],
      },
    });
    const rawBytes = new TextEncoder().encode(samplePayload);
    const legacyBase64JsonLen = JSON.stringify({
      type: "mcp_response",
      id: "req-1",
      status: 200,
      headers: { "content-type": "application/json" },
      bodyBase64: Buffer.from(rawBytes).toString("base64"),
    }).length;

    const packet = await encodeBinaryRelayFrame(
      { type: "mcp_response", id: "req-1", status: 200, headers: { "content-type": "application/json" } },
      rawBytes
    );

    expect(isBinaryRelayFrame(packet)).toBe(true);
    expect(packet.byteLength).toBeLessThan(legacyBase64JsonLen / 8);

    const decoded = await decodeBinaryRelayFrame(packet);
    expect(decoded).not.toBeNull();
    expect(decoded!.header.id).toBe("req-1");
    expect(new TextDecoder().decode(decoded!.body)).toBe(samplePayload);
  });

  test("skips deflate-raw under 1 KiB while still eliminating base64 expansion", async () => {
    const small = new TextEncoder().encode('{"ok":true}');
    const packet = await encodeBinaryRelayFrame(
      { type: "mcp_response", id: "req-small", status: 200, headers: {} },
      small
    );
    expect(packet[3]).toBe(0); // uncompressed flag
    const decoded = await decodeBinaryRelayFrame(packet);
    expect(new TextDecoder().decode(decoded!.body)).toBe('{"ok":true}');
  });

  test("enforces decompressed body ceiling against zip bombs", async () => {
    const big = new Uint8Array(64 * 1024).fill(65); // highly compressible
    const packet = await encodeBinaryRelayFrame({ type: "mcp_response", id: "bomb", status: 200 }, big);
    expect(packet.byteLength).toBeLessThan(512);
    await expect(decodeBinaryRelayFrame(packet, 4096)).rejects.toBeInstanceOf(RelayPayloadTooLargeError);
  });

  test("NodeRelayDO negotiates binary_deflate_v1 and roundtrips binary MCP frames end-to-end", async () => {
    const sockets: Array<ReturnType<typeof createMockWebSocketPair>["serverSocket"]> = [];
    let pairRef!: ReturnType<typeof createMockWebSocketPair>;
    const relayDo = new NodeRelayDO(
      {
        acceptWebSocket(ws) {
          sockets.push(ws as ReturnType<typeof createMockWebSocketPair>["serverSocket"]);
        },
        getWebSockets() {
          return sockets;
        },
      },
      {} as never,
      {
        createWebSocketPair() {
          pairRef = createMockWebSocketPair();
          return [pairRef.clientSocket, pairRef.serverSocket];
        },
        createUpgradeResponse(_client, extraHeaders) {
          return new Response(null, { status: 200, headers: extraHeaders });
        },
      }
    );

    const connectRes = await relayDo.fetch(
      new Request("https://node-relay.internal/connect", {
        headers: {
          Upgrade: "websocket",
          [PROTOCOL_VERSION_HEADER]: "1",
          [RELAY_PROTOCOL_CAPABILITIES_HEADER]: `catalog_listen,${RELAY_BINARY_DEFLATE_CAPABILITY}`,
        },
      })
    );
    expect(connectRes.headers.get(RELAY_PROTOCOL_CAPABILITIES_HEADER)).toContain(RELAY_BINARY_DEFLATE_CAPABILITY);
    // Initial handshake pong advertises binary_deflate_v1 to the daemon.
    expect(pairRef.sentToClient.length).toBe(1);
    expect(JSON.parse(String(pairRef.sentToClient[0]))).toEqual({
      type: "pong",
      ts: 0,
      capabilities: [RELAY_BINARY_DEFLATE_CAPABILITY, "catalog_listen"],
    });

    const mcpBody = JSON.stringify({ jsonrpc: "2.0", id: 7, method: "tools/list", params: {} });
    const base64 = spyOn(globalThis, "btoa");
    let forwardPromise: Promise<Response>;
    try {
      forwardPromise = relayDo.fetch(
        new Request("https://node-relay.internal/mcp", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: mcpBody,
        })
      );
      // Wait for async binary encode + send on DO.
      await new Promise((r) => setTimeout(r, 15));
      expect(base64).not.toHaveBeenCalled();
    } finally {
      base64.mockRestore();
    }
    expect(pairRef.sentToClient.length).toBe(2);
    const sentReq = pairRef.sentToClient[1]!;
    expect(sentReq).toBeInstanceOf(ArrayBuffer);
    const decodedReq = await decodeBinaryRelayFrame(sentReq as ArrayBuffer);
    expect(decodedReq!.header.type).toBe("mcp_request");
    expect(new TextDecoder().decode(decodedReq!.body)).toBe(mcpBody);

    const responseText = JSON.stringify({ jsonrpc: "2.0", id: 7, result: { tools: "x".repeat(4000) } });
    const binaryResp = await encodeBinaryRelayFrame(
      {
        type: "mcp_response",
        id: decodedReq!.header.id,
        status: 200,
        headers: { "content-type": "application/json" },
      },
      new TextEncoder().encode(responseText)
    );
    relayDo.webSocketMessage(
      pairRef.serverSocket,
      binaryResp.buffer.slice(binaryResp.byteOffset, binaryResp.byteOffset + binaryResp.byteLength) as ArrayBuffer
    );

    const httpRes = await forwardPromise;
    expect(httpRes.status).toBe(200);
    expect(await httpRes.text()).toBe(responseText);
  });

  test("NodeRelayDO enforces request-specific maxBodyBytes immediately on binary responses and rejects non-string headers", async () => {
    const sockets: Array<ReturnType<typeof createMockWebSocketPair>["serverSocket"]> = [];
    let pairRef!: ReturnType<typeof createMockWebSocketPair>;
    const relayDo = new NodeRelayDO(
      {
        acceptWebSocket(ws) {
          sockets.push(ws as ReturnType<typeof createMockWebSocketPair>["serverSocket"]);
        },
        getWebSockets() {
          return sockets;
        },
      },
      {} as never,
      {
        maxBodyBytes: 4096,
        createWebSocketPair() {
          pairRef = createMockWebSocketPair();
          return [pairRef.clientSocket, pairRef.serverSocket];
        },
        createUpgradeResponse(_client, extraHeaders) {
          return new Response(null, { status: 200, headers: extraHeaders });
        },
      }
    );

    await relayDo.fetch(
      new Request("https://node-relay.internal/connect", {
        headers: {
          Upgrade: "websocket",
          [PROTOCOL_VERSION_HEADER]: "1",
          [RELAY_PROTOCOL_CAPABILITIES_HEADER]: `catalog_listen,${RELAY_BINARY_DEFLATE_CAPABILITY}`,
        },
      })
    );

    const forwardPromise = relayDo.fetch(
      new Request("https://node-relay.internal/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" }),
      })
    );

    await new Promise((r) => setTimeout(r, 15));
    const decodedReq = await decodeBinaryRelayFrame(pairRef.sentToClient[1] as ArrayBuffer);

    // Non-string header values must be ignored instead of resolving the request.
    const badHeaderResp = await encodeBinaryRelayFrame(
      { type: "mcp_response", id: decodedReq!.header.id, status: 200, headers: { "x-bad": 123 } },
      new TextEncoder().encode("{}")
    );
    relayDo.webSocketMessage(
      pairRef.serverSocket,
      badHeaderResp.buffer.slice(badHeaderResp.byteOffset, badHeaderResp.byteOffset + badHeaderResp.byteLength) as ArrayBuffer
    );

    // Oversized compressed binary response must fail immediately with 502 (not hang until timeout).
    const oversizeResp = await encodeBinaryRelayFrame(
      { type: "mcp_response", id: decodedReq!.header.id, status: 200, headers: { "content-type": "application/json" } },
      new Uint8Array(16 * 1024).fill(65)
    );
    relayDo.webSocketMessage(
      pairRef.serverSocket,
      oversizeResp.buffer.slice(oversizeResp.byteOffset, oversizeResp.byteOffset + oversizeResp.byteLength) as ArrayBuffer
    );

    const httpRes = await forwardPromise;
    expect(httpRes.status).toBe(502);
  });

  test("Takeover CORS allows Beta Worker preview origins only on beta-relay, never on production relay", async () => {
    const worker = createRelayWorker();
    const previewOrigin = "https://pr-103-hansonhub-cloud-beta.hansoncreation.workers.dev";
    const betaPreflight = await worker.fetch(
      new Request("https://beta-relay.hansonhub.dev/nodes/node-1/takeover", {
        method: "OPTIONS",
        headers: { Origin: previewOrigin },
      }),
      {} as never
    );
    expect(betaPreflight.headers.get("Access-Control-Allow-Origin")).toBe(previewOrigin);

    const prodPreflight = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-1/takeover", {
        method: "OPTIONS",
        headers: { Origin: previewOrigin },
      }),
      {} as never
    );
    expect(prodPreflight.headers.get("Access-Control-Allow-Origin")).toBeNull();

    const tsOrigin = "https://kxbs-macstu.tailbeb795.ts.net:8443";
    const betaTsPreflight = await worker.fetch(
      new Request("https://beta-relay.hansonhub.dev/nodes/node-1/takeover", {
        method: "OPTIONS",
        headers: { Origin: tsOrigin },
      }),
      {} as never
    );
    expect(betaTsPreflight.headers.get("Access-Control-Allow-Origin")).toBe(tsOrigin);

    const prodTsPreflight = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-1/takeover", {
        method: "OPTIONS",
        headers: { Origin: tsOrigin },
      }),
      {} as never
    );
    expect(prodTsPreflight.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  test("encodeTakeoverStreamPacket / decodeTakeoverStreamPacket roundtrips uncompressed raw JPEG bytes and rejects malformed packets", () => {
    const rawJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
    const packet = encodeTakeoverStreamPacket(
      { type: "takeover_frame_push", profileId: "work", seq: 42, width: 1280, height: 800, mimeType: "image/jpeg" },
      rawJpeg,
    );
    expect(isBinaryRelayFrame(packet)).toBe(true);
    expect(packet[3]).toBe(0); // raw uncompressed flag
    const decoded = decodeTakeoverStreamPacket(packet);
    expect(decoded).not.toBeNull();
    expect(decoded!.header.profileId).toBe("work");
    expect(decoded!.header.seq).toBe(42);
    expect(Array.from(decoded!.imageBytes)).toEqual(Array.from(rawJpeg));

    // Reject compressed flag (1), truncated header, and oversize image ceiling.
    const compressed = new Uint8Array(packet);
    compressed[3] = 1;
    expect(decodeTakeoverStreamPacket(compressed)).toBeNull();
    expect(decodeTakeoverStreamPacket(packet.subarray(0, 6))).toBeNull();
    expect(decodeTakeoverStreamPacket(packet, 4)).toBeNull();
  });

  test("NodeRelayDO viewer WS Hibernation: single-use ticket, zero-copy fanout, bounded backpressure, RTT ACK, and clean unsubscribe", async () => {
    const allSockets: Array<{ ws: ReturnType<typeof createMockWebSocketPair>["serverSocket"]; tags: string[] }> = [];
    const pairs: Array<ReturnType<typeof createMockWebSocketPair>> = [];
    let nowMs = 10_000;
    const relayDo = new NodeRelayDO(
      {
        acceptWebSocket(ws, tags = []) {
          allSockets.push({ ws: ws as ReturnType<typeof createMockWebSocketPair>["serverSocket"], tags });
        },
        getWebSockets(tag) {
          return allSockets
            .filter((entry) => !tag || entry.tags.includes(tag))
            .map((entry) => entry.ws);
        },
      },
      {} as never,
      {
        now: () => nowMs,
        createWebSocketPair() {
          const pair = createMockWebSocketPair();
          pairs.push(pair);
          return [pair.clientSocket, pair.serverSocket];
        },
        createUpgradeResponse(_client, extraHeaders) {
          return new Response(null, { status: 200, headers: extraHeaders });
        },
      },
    );

    // 1. Connect daemon advertising takeover_ws_v1.
    await relayDo.fetch(
      new Request("https://node-relay.internal/connect", {
        headers: {
          Upgrade: "websocket",
          [PROTOCOL_VERSION_HEADER]: "1",
          [RELAY_PROTOCOL_CAPABILITIES_HEADER]: `catalog_listen,${RELAY_BINARY_DEFLATE_CAPABILITY},${RELAY_TAKEOVER_WS_CAPABILITY}`,
        },
      }),
    );
    const daemonPair = pairs[0]!;

    // 2. Operator starts takeover -> DO mints single-use streamTicket + streamPath.
    const startPromise = relayDo.fetch(
      new Request("https://node-relay.internal/takeover", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-hansonhub-node-id": "node-mac",
        },
        body: JSON.stringify({ profileId: "work", action: "start", payload: { mode: "watch" } }),
      }),
    );
    await new Promise((r) => setTimeout(r, 10));
    const startReqFrame = JSON.parse(String(daemonPair.sentToClient[1])) as { type: string; id: string };
    expect(startReqFrame.type).toBe("takeover_request");

    const startResp = await encodeBinaryRelayFrame(
      {
        type: "takeover_response",
        id: startReqFrame.id,
        status: 200,
        ok: true,
      },
      new TextEncoder().encode(JSON.stringify({ ok: true, mode: "watch" })),
    );
    relayDo.webSocketMessage(
      daemonPair.serverSocket,
      startResp.buffer.slice(startResp.byteOffset, startResp.byteOffset + startResp.byteLength) as ArrayBuffer,
    );

    const startHttp = await startPromise;
    expect(startHttp.status).toBe(200);
    const startJson = (await startHttp.json()) as { streamTicket?: string; streamPath?: string };
    expect(typeof startJson.streamTicket).toBe("string");
    expect(startJson.streamPath).toBe("/nodes/node-mac/takeover/stream");

    // 3. Viewer upgrades WS using single-use ticket -> daemon receives takeover_subscribe(true).
    const upgradeRes = await relayDo.fetch(
      new Request(`https://node-relay.internal/takeover-stream?ticket=${encodeURIComponent(startJson.streamTicket!)}`, {
        headers: { Upgrade: "websocket" },
      }),
    );
    expect(upgradeRes.status).toBe(200);
    const viewerPair = pairs[1]!;

    // Reusing the same single-use ticket must be rejected with 401!
    const replayRes = await relayDo.fetch(
      new Request(`https://node-relay.internal/takeover-stream?ticket=${encodeURIComponent(startJson.streamTicket!)}`, {
        headers: { Upgrade: "websocket" },
      }),
    );
    expect(replayRes.status).toBe(401);

    const subMsg = JSON.parse(String(daemonPair.sentToClient.at(-1)));
    expect(subMsg).toEqual({ type: "takeover_subscribe", profileId: "work", active: true, viewerCount: 1 });

    // A second device joins the same generation. Its credits and disconnect are independent.
    const joined = relayDo.fetch(new Request("https://node-relay.internal/takeover", {
      method: "POST", headers: { "content-type": "application/json", "x-hansonhub-node-id": "node-mac" },
      body: JSON.stringify({ profileId: "work", action: "start", payload: { mode: "watch", sessionId: "b" } }),
    }));
    await Bun.sleep(10);
    const joinRequest = JSON.parse(String(daemonPair.sentToClient.at(-1)));
    const joinResponse = await encodeBinaryRelayFrame(
      { type: "takeover_response", id: joinRequest.id, status: 200, ok: true },
      new TextEncoder().encode(JSON.stringify({ ok: true, mode: "watch" })),
    );
    relayDo.webSocketMessage(daemonPair.serverSocket,
      joinResponse.buffer.slice(joinResponse.byteOffset, joinResponse.byteOffset + joinResponse.byteLength) as ArrayBuffer);
    const ticket = (await (await joined).json() as { streamTicket: string }).streamTicket;
    const joinUpgrade = await relayDo.fetch(new Request(
      `https://node-relay.internal/takeover-stream?ticket=${encodeURIComponent(ticket)}`,
      { headers: { Upgrade: "websocket" } },
    ));
    expect(joinUpgrade.status).toBe(200);
    const secondViewer = pairs[2]!;
    const subMsg2 = JSON.parse(String(daemonPair.sentToClient.at(-1)));
    expect(subMsg2).toEqual({ type: "takeover_subscribe", profileId: "work", active: true, viewerCount: 2 });

    // 4. Daemon pushes 3 binary frames before viewer ACKs -> frame 1 sent immediately, frame 2 overwritten by frame 3.
    const makeFrame = (seq: number) => {
      const pkt = encodeTakeoverStreamPacket(
        { type: "takeover_frame_push", profileId: "work", seq, width: 1280, height: 800, mimeType: "image/jpeg" },
        new Uint8Array([0xff, 0xd8, seq]),
      );
      return pkt.buffer.slice(pkt.byteOffset, pkt.byteOffset + pkt.byteLength) as ArrayBuffer;
    };
    relayDo.webSocketMessage(daemonPair.serverSocket, makeFrame(1));
    relayDo.webSocketMessage(daemonPair.serverSocket, makeFrame(2));
    relayDo.webSocketMessage(daemonPair.serverSocket, makeFrame(3));
    expect(viewerPair.sentToClient).toHaveLength(1);
    expect(decodeTakeoverStreamPacket(viewerPair.sentToClient[0] as ArrayBuffer)!.header.seq).toBe(1);

    expect(decodeTakeoverStreamPacket(secondViewer.sentToClient[0] as ArrayBuffer)!.header.seq).toBe(1);
    secondViewer.serverSocket.readyState = 3;
    relayDo.webSocketClose(secondViewer.serverSocket);
    expect(viewerPair.serverSocket.readyState).toBe(1);
    const subMsgAfterLeave = JSON.parse(String(daemonPair.sentToClient.at(-1)));
    expect(subMsgAfterLeave).toEqual({ type: "takeover_subscribe", profileId: "work", active: true, viewerCount: 1 });

    // Viewer sends ACK after 2100ms -> flushes frame 3 (skipping stale frame 2) AND forwards RTT to daemon!
    nowMs += 2_100;
    relayDo.webSocketMessage(viewerPair.serverSocket, JSON.stringify({ type: "ack", seq: 1 }));
    expect(viewerPair.sentToClient).toHaveLength(2);
    expect(decodeTakeoverStreamPacket(viewerPair.sentToClient[1] as ArrayBuffer)!.header.seq).toBe(3);

    const rttMsg = JSON.parse(String(daemonPair.sentToClient.at(-1)));
    expect(rttMsg).toEqual({ type: "takeover_subscribe", profileId: "work", active: true, rttMs: 2100, viewerCount: 1 });

    // An idle RTT earns a second slot for the next burst. Both slots
    // remain bounded and only the newest unsent frame survives congestion.
    nowMs += 100;
    const ack = () => relayDo.webSocketMessage(viewerPair.serverSocket, '{"type":"ack"}');
    ack();
    nowMs += 200;
    for (const id of [4, 5, 6, 7]) relayDo.webSocketMessage(daemonPair.serverSocket, makeFrame(id));
    const delivered = () => viewerPair.sentToClient.map(
      bytes => decodeTakeoverStreamPacket(bytes as ArrayBuffer)!.header.seq,
    );
    expect(delivered()).toEqual([1, 3, 4, 5]);
    nowMs += 100;
    ack();
    ack();
    expect(delivered()).toEqual([1, 3, 4, 5, 7]);
    ack();
    ack();
    expect(delivered()).toHaveLength(5);

    // 5. Closing viewer WS notifies daemon to stop pushing frames.
    viewerPair.serverSocket.readyState = 3;
    relayDo.webSocketClose(viewerPair.serverSocket);
    const unsubMsg = JSON.parse(String(daemonPair.sentToClient.at(-1)));
    expect(unsubMsg).toEqual({ type: "takeover_subscribe", profileId: "work", active: false, viewerCount: 0 });
  });

  test("a stalled frame window retains the final repaint and resets credits on teardown", () => {
    const win = new TakeoverFrameWindow();
    const sent: number[] = [];
    const emit = (packet: ArrayBuffer) => { sent.push(new Uint8Array(packet)[0]!); };
    for (let i = 0; i < 50; i++) win.push(Uint8Array.of(i).buffer, i * 16, emit);
    expect(sent).toEqual([0]);
    expect(win.ack(2000, emit)).toBe(2000);
    expect(sent).toEqual([0, 49]);
    win.ack(2010, emit);
    win.clear();
    win.push(Uint8Array.of(50).buffer, 2100, emit);
    win.push(Uint8Array.of(51).buffer, 2116, emit);
    expect(sent).toEqual([0, 49, 50]);
  });

  test("TakeoverFrameWindow sustains 60 FPS across 15ms–150ms RTTs without burst storms and throttles congested links", () => {
    const measureFps = (rttMs: number) => {
      const win = new TakeoverFrameWindow();
      const ackQueue: number[] = [];
      const pkt = new ArrayBuffer(16);
      win.push(pkt, 0, () => { ackQueue.push(rttMs); });
      win.ack(rttMs, () => { ackQueue.push(rttMs * 2); });
      const start = rttMs + 100;
      let delivered = 0;
      for (let t = start; t < start + 1000; t += 1) {
        while (ackQueue.length && ackQueue[0]! <= t) {
          ackQueue.shift();
          win.ack(t, () => { delivered++; ackQueue.push(t + rttMs); });
        }
        const prevIdx = Math.floor((t - 1 - start) / 16.6667);
        const curIdx = Math.floor((t - start) / 16.6667);
        if (curIdx > prevIdx) {
          win.push(pkt, t, () => { delivered++; ackQueue.push(t + rttMs); });
        }
      }
      return delivered;
    };
    expect(measureFps(15)).toBeGreaterThanOrEqual(60);
    expect(measureFps(60)).toBeGreaterThanOrEqual(60);
    expect(measureFps(100)).toBeGreaterThanOrEqual(60);
    expect(measureFps(150)).toBeGreaterThanOrEqual(60);
    expect(measureFps(300)).toBeGreaterThanOrEqual(60);
    // Severe >500ms stalls still tighten backpressure instead of building bufferbloat.
    expect(measureFps(650)).toBeLessThan(10);
  });

  test("authenticateTakeoverWithSupabaseJwt absorbs one transient 503 blip on ownership check while failing closed on 401", async () => {
    let nodesCalls = 0;
    let userCalls = 0;
    const worker = createRelayWorker({
      fetchImpl: (async (input: string | URL | Request) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
        if (url.includes("/auth/v1/user")) {
          userCalls += 1;
          return new Response(JSON.stringify({ id: "user-1" }), { status: 200 });
        }
        if (url.includes("/rest/v1/nodes")) {
          nodesCalls += 1;
          if (nodesCalls === 1) {
            return new Response("upstream timeout", { status: 503 });
          }
          return new Response(JSON.stringify([{ id: "node-1", relay_tier: "pro" }]), { status: 200 });
        }
        return new Response("not found", { status: 404 });
      }) as typeof fetch,
    });

    const stubFetchCalls: string[] = [];
    const env = {
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "service-role-secret",
      NODE_RELAY: {
        idFromName: (name: string) => name,
        get: () => ({
          fetch: async (req: Request) => {
            stubFetchCalls.push(req.url);
            return new Response(JSON.stringify({ ok: true }), { status: 200 });
          },
        }),
      },
    } as never;

    const res = await worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-1/takeover", {
        method: "POST",
        headers: {
          Authorization: "Bearer valid-operator-jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ profileId: "work", action: "start", payload: {} }),
      }),
      env,
    );
    expect(res.status).toBe(200);
    expect(userCalls).toBe(1);
    expect(nodesCalls).toBe(2); // absorbed single transient 503!
    expect(stubFetchCalls).toHaveLength(1);

    const frameRequest = (renewStream: boolean) => worker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-1/takeover", {
        method: "POST",
        headers: { Authorization: "Bearer valid-operator-jwt", "Content-Type": "application/json" },
        body: JSON.stringify({ profileId: "work", action: "frame", payload: { renewStream } }),
      }), env,
    );
    await frameRequest(false);
    const afterFirstRead = userCalls;
    await frameRequest(false);
    expect(userCalls).toBe(afterFirstRead);
    await frameRequest(true);
    expect(userCalls).toBe(afterFirstRead + 1);

    // 401 from /auth/v1/user must fail closed immediately without retrying!
    let unauthCalls = 0;
    const unauthWorker = createRelayWorker({
      fetchImpl: (async () => {
        unauthCalls += 1;
        return new Response(JSON.stringify({ message: "invalid jwt" }), { status: 401 });
      }) as unknown as typeof fetch,
    });
    const unauthRes = await unauthWorker.fetch(
      new Request("https://relay.hansonhub.dev/nodes/node-1/takeover", {
        method: "POST",
        headers: {
          Authorization: "Bearer expired-jwt",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ profileId: "work", action: "start", payload: {} }),
      }),
      env,
    );
    expect(unauthRes.status).toBe(401);
    expect(unauthCalls).toBe(1);
  });

  test("NodeRelayDO takeover_ws_input_v1 advertises wsInput and forwards only allowlisted motion events", async () => {
    const allSockets: Array<{ ws: ReturnType<typeof createMockWebSocketPair>["serverSocket"]; tags: string[] }> = [];
    const pairs: Array<ReturnType<typeof createMockWebSocketPair>> = [];
    const nowMs = 20_000;
    const relayDo = new NodeRelayDO(
      {
        acceptWebSocket(ws, tags = []) {
          allSockets.push({ ws: ws as ReturnType<typeof createMockWebSocketPair>["serverSocket"], tags });
        },
        getWebSockets(tag) {
          return allSockets
            .filter((entry) => !tag || entry.tags.includes(tag))
            .map((entry) => entry.ws);
        },
      },
      {} as never,
      {
        now: () => nowMs,
        createWebSocketPair() {
          const pair = createMockWebSocketPair();
          pairs.push(pair);
          return [pair.clientSocket, pair.serverSocket];
        },
        createUpgradeResponse(_client, extraHeaders) {
          return new Response(null, { status: 200, headers: extraHeaders });
        },
      },
    );

    await relayDo.fetch(
      new Request("https://node-relay.internal/connect", {
        headers: {
          Upgrade: "websocket",
          [PROTOCOL_VERSION_HEADER]: "1",
          [RELAY_PROTOCOL_CAPABILITIES_HEADER]: `catalog_listen,${RELAY_BINARY_DEFLATE_CAPABILITY},${RELAY_TAKEOVER_WS_CAPABILITY},${RELAY_TAKEOVER_WS_INPUT_CAPABILITY}`,
        },
      }),
    );
    const daemonPair = pairs[0]!;

    const startPromise = relayDo.fetch(
      new Request("https://node-relay.internal/takeover", {
        method: "POST",
        headers: { "content-type": "application/json", "x-hansonhub-node-id": "node-mac" },
        body: JSON.stringify({ profileId: "work", action: "start", payload: { mode: "control" } }),
      }),
    );
    await new Promise((r) => setTimeout(r, 10));
    const startReqFrame = JSON.parse(String(daemonPair.sentToClient[1])) as { id: string };
    const startResp = await encodeBinaryRelayFrame(
      { type: "takeover_response", id: startReqFrame.id, status: 200, ok: true },
      new TextEncoder().encode(JSON.stringify({ ok: true, mode: "control", lockId: "lock-1" })),
      { compress: false },
    );
    relayDo.webSocketMessage(daemonPair.serverSocket as never, startResp.buffer);
    const startBody = (await (await startPromise).json()) as { streamTicket?: string; wsInput?: boolean };
    expect(startBody.streamTicket).toBeTruthy();
    expect(startBody.wsInput).toBe(true);

    // Upgrade viewer WS using single-use ticket.
    const upgradeRes = await relayDo.fetch(
      new Request(`https://node-relay.internal/takeover-stream?ticket=${encodeURIComponent(startBody.streamTicket!)}`, {
        headers: { Upgrade: "websocket" },
      }),
    );
    expect(upgradeRes.status).toBe(200);
    const viewerPair = pairs[1]!;
    const beforeCount = daemonPair.sentToClient.length;

    // Allowlisted scroll event forwards directly as takeover_input.
    relayDo.webSocketMessage(
      viewerPair.serverSocket as never,
      JSON.stringify({
        type: "input",
        lockId: "lock-1",
        sessionId: "sess-1",
        event: { type: "scroll", x: 200, y: 400, deltaX: 0, deltaY: 120 },
      }),
    );
    expect(daemonPair.sentToClient.length).toBe(beforeCount + 1);
    const forwarded = JSON.parse(String(daemonPair.sentToClient[daemonPair.sentToClient.length - 1])) as {
      type: string;
      profileId: string;
      lockId?: string;
      event: { type: string; deltaY: number };
    };
    expect(forwarded.type).toBe("takeover_input");
    expect(forwarded.profileId).toBe("work");
    expect(forwarded.lockId).toBe("lock-1");
    expect(forwarded.event.type).toBe("scroll");
    expect(forwarded.event.deltaY).toBe(120);

    // Non-motion events (e.g. type/click/sealed_input) MUST be rejected on viewer WS.
    relayDo.webSocketMessage(
      viewerPair.serverSocket as never,
      JSON.stringify({
        type: "input",
        lockId: "lock-1",
        event: { type: "type", text: "secret" },
      }),
    );
    expect(daemonPair.sentToClient.length).toBe(beforeCount + 1);

    relayDo.webSocketMessage(viewerPair.serverSocket, "ping");
    expect(viewerPair.sentToClient.at(-1)).toBe("pong");
    expect(daemonPair.sentToClient.length).toBe(beforeCount + 1);
    const renew = async (verified: boolean) => {
      const result = relayDo.fetch(new Request("https://node-relay.internal/takeover", {
        method: "POST",
        headers: { "content-type": "application/json", "x-hansonhub-node-id": "node-mac" },
        body: JSON.stringify({ profileId: "work", action: "frame",
          payload: { lockId: "lock-1", sessionId: "sess-1", renewStream: true } }),
      }));
      await Bun.sleep(0);
      const req = JSON.parse(String(daemonPair.sentToClient.at(-1)));
      relayDo.webSocketMessage(daemonPair.serverSocket, JSON.stringify({
        type: "takeover_response", id: req.id, status: 200, ok: true,
        data: { unchanged: true, lockId: "lock-1", streamRenewed: verified },
      }));
      return await (await result).json() as { streamTicket?: string; wsProbe?: boolean };
    };
    expect((await renew(false)).streamTicket).toBeUndefined();
    const renewed = await renew(true);
    expect(renewed.wsProbe).toBe(true);
    expect(renewed.streamTicket).toBeTruthy();
    expect(renewed.streamTicket).not.toBe(startBody.streamTicket);
    expect(viewerPair.serverSocket.readyState).toBe(1);
    const reopen = () => relayDo.fetch(new Request(
      "https://node-relay.internal/takeover-stream?ticket=" + renewed.streamTicket, { headers: { Upgrade: "websocket" } },
    ));
    expect((await reopen()).status).toBe(200);
    expect((await reopen()).status).toBe(401);

  });
});
