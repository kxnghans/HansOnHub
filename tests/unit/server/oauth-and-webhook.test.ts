import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server, ServerWebSocket } from "bun";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {
  RELAY_OAUTH_CLIENT_ID_HEADER,
  RELAY_OAUTH_CLIENT_NAME_HEADER,
  RELAY_SECRET_HEADER,
  type RelayMcpRequestFrame,
  type RelayMcpResponseFrame,
} from "../../../src/contracts/relay";
import { PolicyEvaluator } from "../../../src/core/policy";
import { SqliteStateStore } from "../../../src/core/store";
import {
  DaemonServer,
  createMcpHttpHandler,
  dispatchApprovalWebhook,
} from "../../../src/server/index";
import { FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore } from "./fakes";

const tempDirs: string[] = [];
const activeDaemons: DaemonServer[] = [];
const activeStores: SqliteStateStore[] = [];
const activeServers: Array<{ stop(closeActiveConnections?: boolean): void }> = [];

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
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

function buildInitRequest(headers: Record<string, string>): Request {
  return new Request("http://127.0.0.1/mcp", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...headers,
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "oauth-test-client", version: "1.0.0" },
      },
    }),
  });
}

afterEach(async () => {
  while (activeDaemons.length > 0) {
    const daemon = activeDaemons.pop();
    if (daemon) {
      await daemon.stop();
    }
  }
  while (activeServers.length > 0) {
    activeServers.pop()?.stop(true);
  }
  while (activeStores.length > 0) {
    activeStores.pop()?.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("Trusted relay OAuth client handling (zero-trust default-deny)", () => {
  test("ignores spoofed OAuth headers on direct loopback HTTP and auto-provisions default-deny OAuth clients ONLY from trusted relay frames", async () => {
    const homeDir = createTempDir("hanson-oauth-trust-");
    const store = new SqliteStateStore(path.join(homeDir, "state.db"));
    activeStores.push(store);
    // Strict Mode enforces default-deny so newly provisioned OAuth clients see zero profiles until granted.
    const strictCfg = store.controls.read();
    store.controls.save(strictCfg.revision, {
      ...strictCfg.controls,
      hub: { ...strictCfg.controls.hub, strictMode: true },
    });
    const policy = new PolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    store.createProfile({
      id: "work",
      name: "Work Profile",
      userDataDir: path.join(homeDir, "profiles", "work"),
    });
    await browser.launchProfile("work");

    const handler = createMcpHttpHandler({ store, policy, browser });
    try {
      // 1. Direct loopback HTTP with spoofed OAuth header MUST be rejected with 401 and NOT create a client.
      const spoofedRes = await handler.handleRequest(
        buildInitRequest({
          [RELAY_OAUTH_CLIENT_ID_HEADER]: "oauth_spoofed_1234",
          [RELAY_OAUTH_CLIENT_NAME_HEADER]: "Evil Spoofer",
        })
      );
      expect(spoofedRes.status).toBe(401);
      expect(store.getClient("oauth_spoofed_1234")).toBeNull();

      // 2. Trusted relay OAuth request auto-provisions client with tokenPrefix "oauth", non-matchable hash, and ZERO policies.
      const trustedInitRes = await handler.handleRequest(
        buildInitRequest({
          [RELAY_OAUTH_CLIENT_ID_HEADER]: "oauth_exec_001122",
          [RELAY_OAUTH_CLIENT_NAME_HEADER]: "Executor Remote",
        }),
        { trustedRelayOAuth: true }
      );
      expect(trustedInitRes.status).toBe(200);
      const sessionId = trustedInitRes.headers.get("mcp-session-id");
      expect(sessionId).toBeTruthy();

      const provisioned = store.getClient("oauth_exec_001122");
      expect(provisioned).not.toBeNull();
      expect(provisioned?.name).toBe("Executor Remote");
      expect(provisioned?.tokenPrefix).toBe("oauth");
      expect(provisioned?.revokedAt).toBeNull();
      expect(store.listPolicies({ clientId: "oauth_exec_001122" })).toHaveLength(0);
      // Placeholder hash must never authenticate via Bearer verification.
      expect(store.verifyClientToken("oauth")).toBeNull();

      // 3. Default-deny: newly provisioned OAuth client sees ZERO profiles and cannot navigate.
      const listProfilesRes = await handler.handleRequest(
        new Request("http://127.0.0.1/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            "mcp-session-id": sessionId ?? "",
            [RELAY_OAUTH_CLIENT_ID_HEADER]: "oauth_exec_001122",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 2,
            method: "tools/call",
            params: { name: "list_profiles", arguments: {} },
          }),
        }),
        { trustedRelayOAuth: true }
      );
      expect(listProfilesRes.status).toBe(200);
      const listJson = (await listProfilesRes.json()) as {
        result: { content: Array<{ text: string }> };
      };
      const parsedProfiles = JSON.parse(listJson.result.content[0]?.text ?? "{}") as {
        profiles: unknown[];
      };
      expect(parsedProfiles.profiles).toEqual([]);

      // 4. Grant origin policy -> OAuth client can now access only that granted origin.
      store.upsertPolicy({
        clientId: "oauth_exec_001122",
        profileId: "work",
        origin: "https://portal.example.com",
        readAllowed: true,
        interactMode: "deny",
      });
      const navAllowedRes = await handler.handleRequest(
        new Request("http://127.0.0.1/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            "mcp-session-id": sessionId ?? "",
            [RELAY_OAUTH_CLIENT_ID_HEADER]: "oauth_exec_001122",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: {
              name: "navigate",
              arguments: { profileId: "work", url: "https://portal.example.com/inbox" },
            },
          }),
        }),
        { trustedRelayOAuth: true }
      );
      expect(navAllowedRes.status).toBe(200);
      const navJson = (await navAllowedRes.json()) as {
        result: { isError?: boolean; content: Array<{ text: string }> };
      };
      expect(navJson.result.isError).toBeFalsy();
      expect(JSON.parse(navJson.result.content[0]?.text ?? "{}")).toMatchObject({
        origin: "https://portal.example.com",
      });

      // 5. Revoking the OAuth client blocks subsequent trusted relay requests with 401 and preserves revokedAt.
      expect(store.revokeClient("oauth_exec_001122")).toBe(true);
      const afterEnsure = store.ensureExternalClient("oauth_exec_001122", "Attempt Reactivate");
      expect(afterEnsure.revokedAt).not.toBeNull();

      const revokedRes = await handler.handleRequest(
        buildInitRequest({
          [RELAY_OAUTH_CLIENT_ID_HEADER]: "oauth_exec_001122",
          [RELAY_OAUTH_CLIENT_NAME_HEADER]: "Executor Remote",
        }),
        { trustedRelayOAuth: true }
      );
      expect(revokedRes.status).toBe(401);
    } finally {
      await handler.closeAll();
    }
  });

  test("DaemonServer trusts OAuth headers ONLY from its authenticated NodeRelayClient and rejects them on loopback /mcp", async () => {
    const homeDir = createTempDir("hanson-daemon-relay-oauth-");
    const relaySecret = "relay_secret_oauth_roundtrip_123456";
    const pending = new Map<string, (frame: RelayMcpResponseFrame) => void>();
    let activeSocket: ServerWebSocket<{ nodeId: string }> | null = null;

    const relayServer: Server<{ nodeId: string }> = Bun.serve<{ nodeId: string }>({
      hostname: "127.0.0.1",
      port: 0,
      fetch(request, bunServer) {
        if (request.headers.get(RELAY_SECRET_HEADER) !== relaySecret) {
          return new Response("Unauthorized", { status: 401 });
        }
        if (bunServer.upgrade(request, { data: { nodeId: "node-oauth" } })) {
          return undefined;
        }
        return new Response("Bad Request", { status: 400 });
      },
      websocket: {
        open(ws) {
          activeSocket = ws;
        },
        message(_ws, raw) {
          const text =
            typeof raw === "string" ? raw : new TextDecoder().decode(new Uint8Array(raw));
          const frame = JSON.parse(text) as RelayMcpResponseFrame;
          if (frame.type === "mcp_response") {
            const resolver = pending.get(frame.id);
            if (resolver) {
              pending.delete(frame.id);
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
    activeServers.push(relayServer);

    const store = new SqliteStateStore(path.join(homeDir, "state.db"));
    activeStores.push(store);
    // Strict Mode enforces default-deny so newly provisioned OAuth clients see zero profiles until granted.
    const strictCfg = store.controls.read();
    store.controls.save(strictCfg.revision, {
      ...strictCfg.controls,
      hub: { ...strictCfg.controls.hub, strictMode: true },
    });
    const policy = new PolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    const daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
      relayConfig: {
        relayUrl: `http://127.0.0.1:${relayServer.port}`,
        nodeId: "node-oauth",
        relaySecret,
      },
    });
    activeDaemons.push(daemon);
    await daemon.start();
    // Tighten reconnect backoff for deterministic restart assertions (DaemonServerOptions does not expose it).
    const relayInternal = (
      daemon as unknown as {
        relayClient?: { reconnectBaseMs: number; reconnectMaxMs: number };
      }
    ).relayClient;
    if (relayInternal) {
      relayInternal.reconnectBaseMs = 15;
      relayInternal.reconnectMaxMs = 25;
    }

    await waitUntil(() => activeSocket !== null);

    // Direct loopback /mcp spoof -> 401
    const directSpoof = await fetch(`http://127.0.0.1:${daemon.port}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        [RELAY_OAUTH_CLIENT_ID_HEADER]: "oauth_loopback_spoof",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "spoof", version: "1.0.0" },
        },
      }),
    });
    expect(directSpoof.status).toBe(401);
    expect(store.getClient("oauth_loopback_spoof")).toBeNull();

    // Authenticated relay WS frame with OAuth headers -> 200 OK & provisions default-deny client
    const frame: RelayMcpRequestFrame = {
      type: "mcp_request",
      id: "oauth-req-1",
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        [RELAY_OAUTH_CLIENT_ID_HEADER]: "oauth_relay_legit_99",
        [RELAY_OAUTH_CLIENT_NAME_HEADER]: "Claude OAuth",
      },
      bodyBase64: Buffer.from(
        JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-11-25",
            capabilities: {},
            clientInfo: { name: "claude", version: "1.0.0" },
          },
        })
      ).toString("base64"),
    };

    const relayCall = (outbound: RelayMcpRequestFrame) =>
      new Promise<RelayMcpResponseFrame>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Timed out")), 3_000);
        pending.set(outbound.id, (res) => {
          clearTimeout(timer);
          resolve(res);
        });
        activeSocket?.send(JSON.stringify(outbound));
      });

    const clientId = "oauth_relay_legit_99";
    const otherId = "oauth_other_client_99";
    const responseFrame = await relayCall(frame);
    expect(responseFrame.status).toBe(200);
    const initialized = JSON.parse(Buffer.from(responseFrame.bodyBase64!, "base64").toString());
    expect(initialized.result.protocolVersion).toBe("2025-11-25");
    expect(store.getClient(clientId)?.name).toBe("Claude OAuth");
    expect(store.listPolicies({ clientId })).toHaveLength(0);
    const otherInit = await relayCall({
      ...frame,
      id: "oauth-req-2",
      headers: { ...frame.headers, [RELAY_OAUTH_CLIENT_ID_HEADER]: otherId },
    });
    expect(otherInit.status).toBe(200);
    const sessionId = responseFrame.headers["mcp-session-id"];
    const otherSessionId = otherInit.headers["mcp-session-id"];
    expect(sessionId).toBeTruthy();
    expect(otherSessionId).toBeTruthy();

    let sequence = 0;
    const request = (
      id: string,
      session: string,
      method: string,
      params: Record<string, unknown>
    ) => relayCall({
      ...frame,
      id: `catalog-check-${++sequence}`,
      headers: {
        ...frame.headers,
        [RELAY_OAUTH_CLIENT_ID_HEADER]: id,
        "mcp-session-id": session,
        "mcp-protocol-version": "2025-11-25",
      },
      bodyBase64: Buffer.from(JSON.stringify({
        jsonrpc: "2.0", id: sequence, method, params,
      })).toString("base64"),
    });
    const list = (id: string, session: string) => request(id, session, "tools/list", {});
    const getCatalog = (res: RelayMcpResponseFrame) => {
      expect(res.status).toBe(200);
      const body = Buffer.from(res.bodyBase64, "base64").toString();
      expect(body).not.toContain(relaySecret);
      expect(body).not.toContain(clientId);
      expect(body).not.toContain(otherId);
      return JSON.parse(body).result as {
        _meta: Record<string, unknown>;
        tools: Array<{ name: string }>;
      };
    };
    const revisionKey = "hansonhub.dev/tool-list-revision";
    const initial = getCatalog(await list(clientId, sessionId!));
    const before = initial._meta[revisionKey];
    expect(before).toMatch(/^[0-9a-f]{64}$/);
    expect(getCatalog(await list(clientId, sessionId!))._meta[revisionKey]).toBe(before);
    const listen = (id: string, session: string, version = "2025-11-25") =>
      relayCall({
        ...frame,
        id: `catalog-listener-${++sequence}`,
        method: "GET",
        headers: {
          accept: "text/event-stream",
          [RELAY_OAUTH_CLIENT_ID_HEADER]: id,
          "mcp-session-id": session,
          "mcp-protocol-version": version,
        },
        bodyBase64: null,
      });
    expect((await listen(otherId, sessionId!)).status).toBe(403);
    expect((await listen(clientId, sessionId!, "2025-06-18")).status).toBe(405);
    const pendingListen = listen(clientId, sessionId!);
    const controls = store.controls.read();
    store.controls.save(controls.revision, { ...controls.controls, advanced: [clientId] });
    const notification = await pendingListen;
    expect(notification.status).toBe(200);
    expect(Buffer.from(notification.bodyBase64, "base64").toString())
      .toBe('event: message\ndata: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n');
    // Replacing only the relay WebSocket preserves the authenticated daemon
    // session. Refresh an unacknowledged change on the next eligible listener.
    const beforeReconnect = activeSocket;
    (beforeReconnect as ServerWebSocket<{ nodeId: string }> | null)?.close(1012, "test relay restart");
    await waitUntil(() => activeSocket !== null && activeSocket !== beforeReconnect);
    const reconnectNotice = await listen(clientId, sessionId!);
    expect(reconnectNotice.status).toBe(200);
    expect(Buffer.from(reconnectNotice.bodyBase64, "base64").toString()).toBe(
      'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/tools/list_changed"}\n\n'
    );
    const updated = getCatalog(await list(clientId, sessionId!));
    expect(updated._meta[revisionKey]).not.toBe(before);
    expect(updated.tools.map((tool) => tool.name)).toContain("node_diagnostics");
    expect(getCatalog(await list(otherId, otherSessionId!))._meta[revisionKey]).toBe(before);
    // A fresh list acknowledges the revision. After another transient socket
    // reconnect, only a genuinely new change should wake the listener.
    const afterAcknowledgement = activeSocket;
    (afterAcknowledgement as ServerWebSocket<{ nodeId: string }> | null)?.close(1012, "another relay restart");
    await waitUntil(() => activeSocket !== null && activeSocket !== afterAcknowledgement);
    await waitUntil(() => daemon.getRelayStatus().state === "connected");
    const readRelayEvents = () => fs.readFileSync(path.join(homeDir, "logs", "daemon.log"), "utf8")
      .split("\n").filter(line => line.includes('"event":"relay.')).map(line => JSON.parse(line));
    const relayEvents = readRelayEvents();
    expect(relayEvents.map(({ event, attempt }) => [event, attempt])).toEqual([
      ["relay.disconnected", 1], ["relay.connected", 1],
      ["relay.disconnected", 1], ["relay.connected", 1],
    ]);
    expect(relayEvents[3].durationMs).toBeGreaterThanOrEqual(0);
    const postAckListen = listen(clientId, sessionId!);
    const winner = await Promise.race([postAckListen.then(() => "notification"), Bun.sleep(50).then(() => "waiting")]);
    expect(winner).toBe("waiting");
    const activeControls = store.controls.read();
    store.controls.save(activeControls.revision, { ...activeControls.controls, advanced: [] });
    expect((await postAckListen).status).toBe(200);
    expect(getCatalog(await list(clientId, sessionId!))._meta[revisionKey]).toBe(before);

    const wrongSession = await list(otherId, sessionId!);
    expect(wrongSession.status).toBe(403);
    expect(Buffer.from(wrongSession.bodyBase64, "base64").toString()).not.toContain(revisionKey);
    expect(store.revokeClient(clientId)).toBe(true);
    expect((await listen(clientId, sessionId!)).status).toBe(401);
    const revoked = await list(clientId, sessionId!);
    expect(revoked.status).toBe(401);
    expect(Buffer.from(revoked.bodyBase64, "base64").toString()).not.toContain(revisionKey);
    const revokedCachedCall = await request(clientId, sessionId!, "tools/call", {
      name: "list_profiles", arguments: {},
    });
    expect(revokedCachedCall.status).toBe(401);
    expect(getCatalog(await list(otherId, otherSessionId!))._meta[revisionKey]).toBe(before);
    await daemon.stop();
    expect(readRelayEvents()).toEqual(relayEvents);
  });
});

describe("Optional secret-free approval webhook dispatch", () => {
  test("dispatches secret-free metadata on APPROVAL_REQUIRED and never blocks on redirect or timeout", async () => {
    const homeDir = createTempDir("hanson-webhook-");
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    store.createProfile({
      id: "work",
      name: "Work",
      userDataDir: path.join(homeDir, "profiles", "work"),
    });
    await browser.launchProfile("work");
    const { client, token } = store.createClient("Webhook Agent");
    store.upsertPolicy({
      clientId: client.id,
      profileId: "work",
      origin: "https://portal.example.com",
      readAllowed: true,
      interactMode: "approve",
    });

    const receivedWebhooks: Array<Record<string, unknown>> = [];
    const webhookServer = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/hook") {
          receivedWebhooks.push((await request.json()) as Record<string, unknown>);
          return Response.json({ ok: true });
        }
        if (url.pathname === "/redirect") {
          return new Response(null, {
            status: 302,
            headers: { Location: "https://attacker.example.com/steal" },
          });
        }
        if (url.pathname === "/slow") {
          await Bun.sleep(400);
          return Response.json({ ok: true });
        }
        return new Response("Not Found", { status: 404 });
      },
    });
    activeServers.push(webhookServer);

    const daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
      approvalWebhookUrl: `http://127.0.0.1:${webhookServer.port}/hook`,
    });
    activeDaemons.push(daemon);
    await daemon.start();

    const transport = new StreamableHTTPClientTransport(
      new URL(`http://127.0.0.1:${daemon.port}/mcp`),
      {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
      }
    );
    const mcpClient = new Client({ name: "webhook-agent", version: "1.0.0" });
    await mcpClient.connect(transport);

    try {
      await mcpClient.callTool({
        name: "navigate",
        arguments: { profileId: "work", url: "https://portal.example.com/billing?secret=abc" },
      });
      await mcpClient.callTool({
        name: "interact",
        arguments: { profileId: "work", type: "click", selector: "#pay-now" },
      });

      await waitUntil(() => receivedWebhooks.length === 1);
      const payload = receivedWebhooks[0] ?? {};
      expect(Object.keys(payload).sort()).toEqual([
        "actionType",
        "approvalId",
        "clientId",
        "event",
        "expiresAt",
        "origin",
        "profileId",
        "targetSummary",
      ]);
      expect(payload.event).toBe("approval_required");
      expect(payload.clientId).toBe(client.id);
      expect(payload.profileId).toBe("work");
      expect(payload.origin).toBe("https://portal.example.com");
      expect(payload.actionType).toBe("click");

      const serialized = JSON.stringify(payload);
      expect(serialized).not.toContain(token);
      expect(serialized).not.toContain("targetHash");
      expect(serialized).not.toContain("secret=abc");
    } finally {
      await mcpClient.close();
    }

    // Verify redirect: "error" rejects 302 cleanly and timeout aborts promptly without throwing.
    const sampleApproval = store.listApprovals()[0]!;
    expect(
      await dispatchApprovalWebhook({
        webhookUrl: `http://127.0.0.1:${webhookServer.port}/redirect`,
        approval: sampleApproval,
        timeoutMs: 1_000,
      })
    ).toBe(false);

    const startedAt = Date.now();
    expect(
      await dispatchApprovalWebhook({
        webhookUrl: `http://127.0.0.1:${webhookServer.port}/slow`,
        approval: sampleApproval,
        timeoutMs: 80,
      })
    ).toBe(false);
    expect(Date.now() - startedAt).toBeLessThan(350);
  });
});
