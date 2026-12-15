import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { DaemonServer, startStdioMcpServer } from "../../../src/server/index.ts";
import { createMcpHttpHandler } from "../../../src/server/mcp-http.ts";
import { FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore } from "./fakes.ts";

function extractFirstTextJson(result: unknown): Record<string, unknown> {
  const record =
    typeof result === "object" && result !== null ? (result as Record<string, unknown>) : {};
  const blocks = Array.isArray(record.content)
    ? (record.content as Array<{ type: string; text?: string }>)
    : [];
  const textBlock = blocks.find((b) => b.type === "text");
  expect(textBlock?.text).toBeDefined();
  return JSON.parse(textBlock?.text ?? "{}") as Record<string, unknown>;
}

describe("Live MCP Streamable HTTP roundtrip against DaemonServer", () => {
  let homeDir: string;
  let store: FakeStateStore;
  let policy: FakePolicyEvaluator;
  let browser: FakeBrowserRuntime;
  let daemon: DaemonServer;
  let mcpUrl: URL;
  let baseUrl: string;

  beforeEach(async () => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-mcp-http-"));
    store = new FakeStateStore();
    policy = new FakePolicyEvaluator(store);
    browser = new FakeBrowserRuntime(store, policy);
    daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
    });
    await daemon.start();
    baseUrl = `http://127.0.0.1:${daemon.port}`;
    mcpUrl = new URL(`${baseUrl}/mcp`);
  });

  afterEach(async () => {
    await daemon.stop();
    if (fs.existsSync(homeDir)) {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });

  it("rejects missing or invalid bearer tokens with 401 Unauthorized", async () => {
    const noAuthRes = await fetch(mcpUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(noAuthRes.status).toBe(401);

    const badAuthRes = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer invalid-token-value",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(badAuthRes.status).toBe(401);

    // Ensure raw invalid bearer token is never stored in audit logs.
    const auditSerialized = JSON.stringify(store.listAudit(50));
    expect(auditSerialized).not.toContain("invalid-token-value");
  });

  it("prevents cross-client MCP session hijacking with 403 Forbidden", async () => {
    const clientA = store.createClient("Agent A");
    const clientB = store.createClient("Agent B");

    const transportA = new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: {
        headers: { Authorization: `Bearer ${clientA.token}` },
      },
    });
    const mcpClientA = new Client({ name: "agent-a", version: "1.0.0" });
    await mcpClientA.connect(transportA);

    const sessionId = transportA.sessionId;
    expect(sessionId).toBeDefined();

    // Agent B tries to send a request reusing Agent A's mcp-session-id
    const hijackRes = await fetch(mcpUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${clientB.token}`,
        "mcp-session-id": sessionId ?? "",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 99, method: "tools/list", params: {} }),
    });
    expect(hijackRes.status).toBe(403);

    await mcpClientA.close();
  });

  it("executes all 6 lean MCP tools and enforces single-use approval replay on interact", async () => {
    // Seed two profiles: only "work" is granted to this client; "personal" must remain hidden.
    store.createProfile({
      id: "work",
      name: "Work Portal",
      userDataDir: path.join(homeDir, "profiles", "work"),
    });
    store.createProfile({
      id: "personal",
      name: "Personal",
      userDataDir: path.join(homeDir, "profiles", "personal"),
    });
    await browser.launchProfile("work");

    const createdClient = store.createClient("Codex Test");
    store.upsertPolicy({
      clientId: createdClient.client.id,
      profileId: "work",
      origin: "https://portal.example.test",
      readAllowed: true,
      interactMode: "approve",
    });

    const transport = new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: {
        headers: { Authorization: `Bearer ${createdClient.token}` },
      },
    });
    const client = new Client({ name: "codex-test", version: "1.0.0" });
    await client.connect(transport);

    try {
      // Verify lean MCP tools + prompt-injection-safe pending proposal tool
      const listedTools = await client.listTools();
      const toolNames = listedTools.tools.map((t) => t.name).sort();
      expect(toolNames).toEqual([
        "interact",
        "list_profiles",
        "navigate",
        "node_diagnostics",
        "read_page",
        "request_policy_change",
        "request_setting_change",
        "screenshot",
        "session_status",
      ]);

      // 1. list_profiles — sees only "work", never "personal", never userDataDir or tokens
      const profilesResult = await client.callTool({ name: "list_profiles", arguments: {} });
      expect(profilesResult.isError).toBeFalsy();
      const profilesData = extractFirstTextJson(profilesResult) as {
        profiles: Array<{ profileId: string; browserRunning: boolean; allowedOrigins: unknown[] }>;
      };
      expect(profilesData.profiles).toHaveLength(1);
      expect(profilesData.profiles[0]?.profileId).toBe("work");
      expect(profilesData.profiles[0]?.browserRunning).toBe(true);
      expect(JSON.stringify(profilesData)).not.toContain("userDataDir");
      expect(JSON.stringify(profilesData)).not.toContain(createdClient.token);

      // 2. session_status
      const statusResult = await client.callTool({
        name: "session_status",
        arguments: { profileId: "work", origin: "https://portal.example.test" },
      });
      expect(statusResult.isError).toBeFalsy();
      const statusData = extractFirstTextJson(statusResult);
      expect(statusData.status).toBe("authenticated");

      // 3. navigate — denied for unapproved origin
      const deniedNav = await client.callTool({
        name: "navigate",
        arguments: { profileId: "work", url: "https://unapproved.example.test/secret?foo=bar" },
      });
      expect(deniedNav.isError).toBe(true);
      const deniedNavData = extractFirstTextJson(deniedNav);
      expect(deniedNavData.code).toBe("ORIGIN_NOT_ALLOWED");

      // 3b. navigate — allowed for approved origin
      const okNav = await client.callTool({
        name: "navigate",
        arguments: { profileId: "work", url: "https://portal.example.test/inbox?token=do-not-audit" },
      });
      expect(okNav.isError).toBeFalsy();
      const okNavData = extractFirstTextJson(okNav);
      expect(okNavData.origin).toBe("https://portal.example.test");

      // 4. read_page
      const readResult = await client.callTool({
        name: "read_page",
        arguments: { profileId: "work", maxTextChars: 1024, includeSnapshot: true },
      });
      expect(readResult.isError).toBeFalsy();
      const readData = extractFirstTextJson(readResult);
      expect(String(readData.text)).toContain("Authenticated workspace content");
      expect(String(readData.accessibilitySnapshot)).toContain('button "Submit"');

      // 5. screenshot — returns image content block + metadata block
      const shotResult = await client.callTool({
        name: "screenshot",
        arguments: { profileId: "work", format: "png" },
      });
      expect(shotResult.isError).toBeFalsy();
      const shotBlocks = shotResult.content as Array<{
        type: string;
        data?: string;
        mimeType?: string;
        text?: string;
      }>;
      const imageBlock = shotBlocks.find((b) => b.type === "image");
      expect(imageBlock?.mimeType).toBe("image/png");
      expect((imageBlock?.data ?? "").length).toBeGreaterThan(20);

      // 6a. interact — requires operator approval and returns approvalId
      const interactPending = await client.callTool({
        name: "interact",
        arguments: {
          profileId: "work",
          type: "click",
          selector: "#approve-invoice",
        },
      });
      expect(interactPending.isError).toBeFalsy();
      const pendingData = extractFirstTextJson(interactPending);
      expect(pendingData.code).toBe("APPROVAL_REQUIRED");
      const approvalId = String(pendingData.approvalId ?? "");
      expect(approvalId.length).toBeGreaterThan(0);

      // 6b. Operator approves via Admin REST API
      const approveRes = await fetch(`${baseUrl}/api/approvals/${approvalId}/approve`, {
        method: "POST",
        headers: { "X-HansonHub-Admin-Token": daemon.adminToken },
      });
      expect(approveRes.status).toBe(200);

      // 6c. Replay interact with approvalId — executes once
      const interactApproved = await client.callTool({
        name: "interact",
        arguments: {
          profileId: "work",
          type: "click",
          selector: "#approve-invoice",
          approvalId,
        },
      });
      expect(interactApproved.isError).toBeFalsy();
      const executedData = extractFirstTextJson(interactApproved);
      expect(executedData.executed).toBe(true);
      expect(executedData.status).toBe("executed");

      // 6d. Replaying the same approvalId a second time fails (single-use enforcement)
      const interactReplay = await client.callTool({
        name: "interact",
        arguments: {
          profileId: "work",
          type: "click",
          selector: "#approve-invoice",
          approvalId,
        },
      });
      expect(interactReplay.isError).toBe(true);
      const replayData = extractFirstTextJson(interactReplay);
      expect(replayData.code).toBe("APPROVAL_INVALID");

      // Audit boundary verification: zero tokens, zero query strings/paths, zero page text stored
      const auditJson = JSON.stringify(store.listAudit(100));
      expect(auditJson).not.toContain(createdClient.token);
      expect(auditJson).not.toContain("do-not-audit");
      expect(auditJson).not.toContain("foo=bar");
      expect(auditJson).not.toContain("Authenticated workspace content");
    } finally {
      await client.close();
    }
  });

  it("masks unexpected internal errors without leaking stack traces or DB internals", async () => {
    store.createProfile({
      id: "boom",
      name: "Boom Profile",
      userDataDir: path.join(homeDir, "profiles", "boom"),
    });
    const createdClient = store.createClient("Error Check Agent");
    store.upsertPolicy({
      clientId: createdClient.client.id,
      profileId: "boom",
      origin: "https://portal.example.test",
      readAllowed: true,
      interactMode: "deny",
    });

    browser.navigate = async () => {
      throw new Error("SQLITE_BUSY: sensitive_cookie_value=supersecret at /internal/path.ts:42");
    };

    const transport = new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: {
        headers: { Authorization: `Bearer ${createdClient.token}` },
      },
    });
    const client = new Client({ name: "err-agent", version: "1.0.0" });
    await client.connect(transport);

    try {
      const res = await client.callTool({
        name: "navigate",
        arguments: { profileId: "boom", url: "https://portal.example.test/page" },
      });
      expect(res.isError).toBe(true);
      const data = extractFirstTextJson(res);
      expect(data.code).toBe("INTERNAL_ERROR");
      expect(JSON.stringify(data)).not.toContain("SQLITE_BUSY");
      expect(JSON.stringify(data)).not.toContain("supersecret");
      expect(JSON.stringify(data)).not.toContain("/internal/path.ts");
    } finally {
      await client.close();
    }
  });

  it("rejects missing or revoked clients in startStdioMcpServer", async () => {
    await expect(
      startStdioMcpServer({
        clientId: "nonexistent-client",
        store,
        policy,
        browser,
      })
    ).rejects.toThrow(/missing or revoked/i);

    const revoked = store.createClient("Revoked Stdio");
    store.revokeClient(revoked.client.id);
    await expect(
      startStdioMcpServer({
        clientId: revoked.client.id,
        store,
        policy,
        browser,
      })
    ).rejects.toThrow(/missing or revoked/i);
  });

  it("blocks tool calls mid-session as soon as a client is revoked", async () => {
    const profile = store.createProfile({
      id: "revoke-mid",
      name: "Revoke Mid",
      userDataDir: path.join(homeDir, "profiles", "revoke-mid"),
    });
    const createdClient = store.createClient("Mid Session Agent");
    store.upsertPolicy({
      clientId: createdClient.client.id,
      profileId: profile.id,
      origin: "https://portal.example.test",
      readAllowed: true,
      interactMode: "deny",
    });

    const transport = new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: {
        headers: { Authorization: `Bearer ${createdClient.token}` },
      },
    });
    const client = new Client({ name: "mid-revoke", version: "1.0.0" });
    await client.connect(transport);

    try {
      const okBefore = await client.callTool({ name: "list_profiles", arguments: {} });
      expect(okBefore.isError).not.toBe(true);

      store.revokeClient(createdClient.client.id);

      // HTTP transport immediately rejects revoked bearer tokens with 401.
      await expect(
        client.callTool({ name: "list_profiles", arguments: {} })
      ).rejects.toThrow();
    } finally {
      await client.close().catch(() => {});
    }
  });
});

describe("MCP HTTP session capacity", () => {
  /** Build a raw Streamable HTTP initialize request for the handler under test. */
  const initializeRequest = (token: string | null): Request =>
    new Request("http://127.0.0.1/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "capacity-test", version: "1.0.0" },
        },
      }),
    });

  it("never lets unauthenticated requests evict sessions and caps authenticated growth", async () => {
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const handler = createMcpHttpHandler({ store, policy, browser });
    const { token } = store.createClient("Capacity Agent");

    try {
      for (let i = 0; i < 64; i += 1) {
        const res = await handler.handleRequest(initializeRequest(token));
        expect(res.status).toBe(200);
      }
      expect(handler.activeSessionCount()).toBe(64);

      // A request without a valid bearer token is rejected before any eviction runs.
      const unauth = await handler.handleRequest(initializeRequest(null));
      expect(unauth.status).toBe(401);
      expect(handler.activeSessionCount()).toBe(64);

      // Authenticated invalid requests (wrong method or non-init body) also never evict sessions.
      const badMethod = await handler.handleRequest(
        new Request("http://127.0.0.1/mcp", {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
        })
      );
      expect(badMethod.status).toBe(400);
      expect(handler.activeSessionCount()).toBe(64);

      const badInit = await handler.handleRequest(
        new Request("http://127.0.0.1/mcp", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
        })
      );
      expect(badInit.status).toBe(400);
      expect(handler.activeSessionCount()).toBe(64);

      // An authenticated initialization evicts the least recently used session to stay at the cap.
      const extra = await handler.handleRequest(initializeRequest(token));
      expect(extra.status).toBe(200);
      expect(handler.activeSessionCount()).toBe(64);
    } finally {
      await handler.closeAll();
    }
  });
});
