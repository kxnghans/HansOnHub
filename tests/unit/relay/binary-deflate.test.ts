import { describe, expect, spyOn, test } from "bun:test";
import {
  RELAY_BINARY_DEFLATE_CAPABILITY,
  RelayPayloadTooLargeError,
  decodeBinaryRelayFrame,
  encodeBinaryRelayFrame,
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
});
