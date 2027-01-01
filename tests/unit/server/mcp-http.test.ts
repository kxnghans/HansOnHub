import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ElicitRequestSchema, type ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { HansonError } from "../../../src/contracts/index.ts";
import { MCP_RECOVERY_INSTRUCTIONS } from "../../../src/contracts/mcp-guidance";
import { assertRequestNotAborted, getActiveRequestSignal } from "../../../src/core/recovery";
import { PolicyEvaluator } from "../../../src/core/policy.ts";
import { SqliteStateStore } from "../../../src/core/store.ts";
import { DaemonServer, startStdioMcpServer } from "../../../src/server/index.ts";
import { createMcpHttpHandler } from "../../../src/server/mcp-http.ts";
import { SignInChallengeRegistry } from "../../../src/browser/login/challenge-registry";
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

  it("advertises recovery in initialize and emits bounded policy-aware hints over MCP", async () => {
    const origin = "https://portal.example.test";
    store.createProfile({ id: "work", name: "Work", userDataDir: path.join(homeDir, "work") });
    const { client: created, token } = store.createClient("Recovery");
    store.upsertPolicy({ clientId: created.id, profileId: "work", origin, readAllowed: true, interactMode: "approve" });
    let mode: "ask" | "block" = "ask";
    Object.assign(policy, { evaluateAgentSecretsSignIn: () => ({
      mode, allowed: false, requiresApproval: mode === "ask", reasonCode: "TEST", origin,
    }) });
    Object.assign(browser, {
      navigate: async () => ({ origin, url: origin, title: "demo", httpStatus: 200, authStatus: "needs_reauth" }),
      readPage: async () => ({ origin, url: origin, title: "demo", text: "", accessibilitySnapshot: null,
        authStatus: "needs_reauth", truncated: false }),
      signInWithVault: async () => ({
        status: "passkey_required", challenge_id: null, origin, summary: "Challenge",
        next_action: "Wait", takeover_url: origin, available_auth_options: ["try_signing_in_another_way", "PII-marker"],
      }),
      interact: async () => { throw new HansonError("UNKNOWN_OUTCOME", "Reconcile first."); },
    });
    const client = new Client({ name: "recovery", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }));
    const call = async (name: string, args: Record<string, string>) =>
      extractFirstTextJson(await client.callTool({ name, arguments: args }));
    try {
      expect(client.getInstructions()).toBe(MCP_RECOVERY_INSTRUCTIONS);
      expect((await call("list_profiles", {})).nodeCapabilities).toEqual({
        vaultsReady: false, supportsOtp: false, supportsTabManagement: false,
        supportsDaemonLogs: true, supportsTakeover: false,
      });
      for (const [name, args] of [
        ["navigate", { profileId: "work", url: origin }],
        ["read_page", { profileId: "work" }],
      ] as const) {
        const result = await call(name, args);
        expect(result.vaultHint).toEqual({ connected: false, providers: [], hasBoundLogin: false, folderKeyCount: 0 });
        expect((result.recommended_next_steps as string[])[0]).toContain("list_vault_accounts");
        expect((result.recommended_next_steps as string[]).length).toBeLessThanOrEqual(3);
      }
      const signIn = await call("sign_in", { profileId: "work", origin });
      expect(signIn.available_auth_options).toEqual(["try_signing_in_another_way"]);
      expect(JSON.stringify(signIn)).not.toContain("PII-marker");
      expect((signIn.recommended_next_steps as string[])[0]).toContain("read_page");
      const uncertain = await call("interact", { profileId: "work", type: "click", selector: "button" });
      expect(uncertain.retry).toBe(false);
      expect((uncertain.recommended_next_steps as string[])[0]).toContain("read_daemon_logs");
      mode = "block";
      expect((await call("read_page", { profileId: "work" })).recommended_next_steps).not.toEqual(
        expect.arrayContaining([expect.stringContaining("list_vault_accounts")]),
      );
    } finally {
      await client.close();
    }
  });

  it("offers three scoped verification waits over MCP and stops without replaying sign-in", async () => {
    const origin = "https://portal.example.test";
    const profileId = "work";
    store.createProfile({ id: profileId, name: "Work", userDataDir: path.join(homeDir, profileId) });
    const { client: created, token } = store.createClient("Verification");
    store.upsertPolicy({ clientId: created.id, profileId, origin, readAllowed: true, interactMode: "approve" });
    const registry = new SignInChallengeRegistry([1, 2, 3]);
    const { challengeId } = registry.create({ clientId: created.id, profileId, origin, kind: "phone_push" });
    let submissions = 0;
    let probes = 0;
    Object.assign(browser, {
      nextVerificationWait: registry.nextVerificationWait.bind(registry),
      waitForVerification: registry.waitForVerification.bind(registry),
      signInWithVault: async () => {
        submissions++;
        return { status: "push_approval_required", challenge_id: challengeId, origin, summary: "Challenge",
          next_action: "Wait", takeover_url: origin };
      },
      sessionStatus: async () => {
        probes++;
        return { profileId, status: "needs_reauth", activeOrigin: origin, challengeDetected: true,
          activeChallenge: { id: challengeId, kind: "phone_push", status: "push_approval_required" } };
      },
    });
    const client = new Client({ name: "verification", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    }));
    try {
      const args = { profileId, tabId: "tab-1", waitForChallenge: challengeId };
      let response = extractFirstTextJson(await client.callTool({ name: "sign_in", arguments: { profileId, origin, tabId: "tab-1" } }));
      for (const delayMs of [1, 2, 3]) {
        expect(response.verificationWait).toEqual({ tool: "session_status", arguments: args, delayMs });
        response = extractFirstTextJson(await client.callTool({ name: "session_status", arguments: args }));
      }
      expect(response.verificationWait).toBeUndefined();
      expect(extractFirstTextJson(await client.callTool({ name: "session_status", arguments: args })).verificationWaitStopped).toBe(true);
      expect(probes).toBe(3);
      expect(submissions).toBe(1);
      expect(registry.get(challengeId)?.status).toBe("pending");
      expect(registry.cancel(challengeId)).toBe(true);
      expect(registry.nextVerificationWait(created.id, profileId, challengeId)).toBeUndefined();
    } finally {
      await client.close();
    }
  });

  it("wakes pending verification on completion, expiry, cancel and disconnect without cross-client waits", async () => {
    const registry = new SignInChallengeRegistry();
    const owner = { clientId: "a", profileId: "work", origin: "https://example.test", pageId: "page-1", kind: "otp" as const };
    const { challengeId: id } = registry.create(owner);
    const controller = new AbortController();
    const wait = (challengeId = id) => registry.waitForVerification("a", "work", challengeId, controller.signal);
    expect(registry.nextVerificationWait("b", "work", id)).toBeUndefined();
    expect(registry.nextVerificationWait("a", "other", id)).toBeUndefined();
    expect(registry.nextVerificationWait("a", "work", id)).toBe(5000);
    const pending = wait();
    expect(await wait()).toBe("stopped");
    expect(registry.consume(id, owner).ok).toBe(true);
    expect(await pending).toBe("check");
    const canceled = registry.create({ ...owner, kind: "qr_opaque" }).challengeId;
    const cancelWait = wait(canceled);
    registry.cancel(canceled);
    expect(await cancelWait).toBe("stopped");
    const expired = registry.create({ ...owner, ttlMs: 10 }).challengeId;
    expect(await wait(expired)).toBe("stopped");
    const disconnected = registry.create({ ...owner, kind: "qr_link" }).challengeId;
    const aborted = wait(disconnected);
    controller.abort();
    expect(await aborted).toBe("stopped");
    expect(registry.get(disconnected)?.status).toBe("pending");
    expect(registry.nextVerificationWait("a", "work", registry.create({ ...owner, kind: "sign_in" }).challengeId)).toBeUndefined();
  });

  it("returns fixed daemon health without releasing unstructured provider logs", async () => {
    fs.mkdirSync(path.join(homeDir, "logs"));
    const fakeProviderOutput = "provider line with synthetic credential marker and a private page title";
    fs.writeFileSync(path.join(homeDir, "logs", "daemon.log"), fakeProviderOutput);
    const created = store.createClient("Diagnostics");
    const transport = new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: { headers: { Authorization: `Bearer ${created.token}` } },
    });
    const client = new Client({ name: "diagnostics", version: "1.0.0" });
    await client.connect(transport);
    try {
      const result = extractFirstTextJson(await client.callTool({
        name: "read_daemon_logs", arguments: { lines: 10 },
      }));
      expect(result.lineCount).toBe(0);
      expect(result.lines).toEqual([]);
      expect(result.nodeHealth).toBeDefined();
      expect(JSON.stringify(result)).not.toContain(fakeProviderOutput);
    } finally {
      await client.close();
    }
  });

  it("propagates a real HTTP disconnect before dispatch and leaves the same session usable", async () => {
    const origin = "https://portal.example.test";
    const { client: caller, token } = store.createClient("Disconnect");
    store.createProfile({ id: "work", name: "Work", userDataDir: path.join(homeDir, "work") });
    store.upsertPolicy({ clientId: caller.id, profileId: "work", origin, readAllowed: true, interactMode: "allow" });
    const auth = { Authorization: `Bearer ${token}` };
    const transport = new StreamableHTTPClientTransport(mcpUrl, { requestInit: { headers: auth } });
    const client = new Client({ name: "disconnect", version: "1" });
    const controller = new AbortController();
    const entered = Promise.withResolvers<void>();
    const stopped = Promise.withResolvers<unknown>();
    let writes = 0;
    Object.assign(browser, { interact: async () => {
      const signal = getActiveRequestSignal()!;
      entered.resolve();
      await new Promise<void>(resolve => {
        const timer = setTimeout(resolve, 2000);
        signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
      });
      try {
        assertRequestNotAborted("click");
        writes++;
        stopped.resolve(null);
      } catch (err) {
        stopped.resolve(err);
        throw err;
      }
    } });
    await client.connect(transport);
    try {
      const pending = fetch(mcpUrl, {
        method: "POST", signal: controller.signal,
        headers: { ...auth, "content-type": "application/json", accept: "application/json, text/event-stream",
          "mcp-session-id": transport.sessionId!, "mcp-protocol-version": "2025-11-25" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 77, method: "tools/call", params: {
          name: "interact", arguments: { profileId: "work", type: "click", selector: "#submit" },
        } }),
      }).then(async res => { throw Error("Unexpected reply " + res.status + " " + (await res.text()).slice(0, 160)); },
        (err: Error) => err.name);
      await Promise.race([entered.promise, pending]);
      controller.abort();
      expect(await pending).toBe("AbortError");
      expect(await stopped.promise).toMatchObject({ code: "REQUEST_ABORTED", httpStatus: 499 });
      expect(writes).toBe(0);
      expect((await client.listTools()).tools.length).toBeGreaterThan(0);
      expect(store.listAudit(10).some(row => row.reasonCode === "REQUEST_ABORTED")).toBe(true);
    } finally {
      controller.abort();
      await client.close();
    }
  });

  it("exposes tab lifecycle only on a supporting runtime and checks the requested origin", async () => {
    store.createProfile({ id: "work", name: "Work", userDataDir: path.join(homeDir, "work") });
    const c = store.createClient("Tab client");
    store.upsertPolicy({
      clientId: c.client.id, profileId: "work", origin: "https://portal.example.test",
      readAllowed: true, interactMode: "approve",
    });
    let openCount = 0;
    Object.assign(browser, {
      listTabs: async () => ({ tabs: [] }),
      openTab: async (clientId: string, profileId: string) => {
        expect(clientId).toBe(c.client.id);
        expect(profileId).toBe("work");
        openCount++;
        return { tabId: "owned-tab" };
      },
      switchTab: async () => ({ tabId: "owned-tab" }),
      closeTab: async () => ({ closed: true }),
    });
    const client = new Client({ name: "tabs", version: "1.0.0" });
    await client.connect(new StreamableHTTPClientTransport(mcpUrl, {
      requestInit: { headers: { Authorization: `Bearer ${c.token}` } },
    }));
    try {
      expect((await client.listTools()).tools.some((t) => t.name === "manage_tabs")).toBe(true);
      const call = async (args: Record<string, string>) => extractFirstTextJson(
        await client.callTool({ name: "manage_tabs", arguments: { profileId: "work", ...args } }),
      );
      expect(await call({ action: "list" })).toEqual({ tabs: [] });
      expect((await call({ action: "open", url: "https://blocked.example.test" })).code)
        .toBe("ORIGIN_NOT_ALLOWED");
      expect((await call({ action: "open", url: "https://portal.example.test/path", tabId: "bad" })).code)
        .toBe("VALIDATION_ERROR");
      expect(openCount).toBe(0);
      expect(await call({ action: "open", url: "https://portal.example.test/path" }))
        .toEqual({ tabId: "owned-tab" });
      expect(openCount).toBe(1);
      Object.assign(browser, {
        getTakeoverStreamMode: () => "control",
        openTab: async () => { throw new HansonError("PROFILE_PAUSED", "Operator active", { reasonCode: "TAKEOVER_ACTIVE" }); },
      });
      const discovery = extractFirstTextJson(await client.callTool({ name: "list_profiles", arguments: {} }));
      expect(discovery.profiles).toMatchObject([{ runtimeStateReason: "paused", paused: true, retry: false }]);
      const paused = await call({ action: "open", url: "https://portal.example.test/path" });
      expect(paused).toMatchObject({ code: "PROFILE_PAUSED", retry: false, reasonCode: "TAKEOVER_ACTIVE" });
      expect(paused.takeoverUrl).toContain("takeover");
      expect(paused.resumeUrl).toBe(paused.takeoverUrl);
      const pending = crypto.randomUUID();
      Object.assign(store, { recovery: {
        state: () => ({ paused: true, pending, origin: "https://portal.example.test" }),
        advisory: () => ({ operationId: pending }),
      } });
      const status = extractFirstTextJson(await client.callTool({ name: "session_status", arguments: { profileId: "work" } }));
      expect(status).toMatchObject({ status: "unknown", reasonCode: "PENDING_RECOVERY_REQUIRES_CONFIRM" });
      expect(JSON.stringify(status)).not.toContain(pending);
      const review = await call({ action: "open", url: "https://portal.example.test/path" });
      expect(review).toMatchObject({ code: "PROFILE_PAUSED", reasonCode: "PENDING_RECOVERY_REQUIRES_CONFIRM" });
      expect(JSON.stringify(review.recommended_next_steps)).toContain("tap Resume");
      expect(JSON.stringify(review)).not.toContain(pending);
      expect(JSON.stringify(review)).not.toContain("profile resume");
    } finally {
      await client.close();
    }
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
        "clear_takeover_handoff",
        "fill_payment_method",
        "insert_secret",
        "inspect_page",
        "interact",
        "list_payment_methods",
        "list_profiles",
        "list_vault_accounts",
        "navigate",
        "read_daemon_logs",
        "read_page",
        "request_verification",
        "restart_profile",
        "screenshot",
        "session_status",
        "set_viewport",
        "sign_in",
        "skills",
        "submit_otp",
      ]);

      store.updateProfile("work",{stagingEnabled:true});
      expect((await client.listTools()).tools.some(t=>t.name==="read_staged_file")).toBe(true);
      store.updateProfile("work",{stagingEnabled:false});
      expect((await client.listTools()).tools.some(t=>t.name==="read_staged_file")).toBe(false);
      for(const input of [
        {name:"read_staged_file",arguments:{profileId:"work"}},
        {name:"interact",arguments:{profileId:"work",type:"capture_download",selector:"#file"}}
      ]) {
        const denied=extractFirstTextJson(await client.callTool(input));
        expect(denied.code).toBe("FEATURE_DISABLED");
        expect(denied.reasonCode).toBe("STAGING_DISABLED");
      }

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
      expect(statusData.nodeHealth).toMatchObject({ relay: "disabled", cloudSync: "disabled", latestMaintenance: null });
      const hiddenStatus = await client.callTool({
        name: "session_status", arguments: { profileId: "personal" },
      });
      expect(hiddenStatus.isError).toBe(true);
      expect(extractFirstTextJson(hiddenStatus)).not.toHaveProperty("nodeHealth");

      // 3. navigate — denied for unapproved origin
      const deniedNav = await client.callTool({
        name: "navigate",
        arguments: { profileId: "work", url: "https://unapproved.example.test/secret?foo=bar" },
      });
      expect(deniedNav.isError).toBe(true);
      const deniedNavData = extractFirstTextJson(deniedNav);
      expect(deniedNavData.code).toBe("ORIGIN_NOT_ALLOWED");
      expect(deniedNavData.details).toMatchObject({ retry: false, portalUrl: expect.stringContaining("focus=add-site:") });
      expect(JSON.stringify(deniedNavData)).not.toContain("secret");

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

      // A permitted read may still return an unusable application shell.
      const originalRead = browser.readPage.bind(browser);
      browser.readPage = async (...args) => ({ ...await originalRead(...args), text: "",
        classification: "blocked_companion", blockedResourceTypes: ["script"] });
      const blockedRead = await client.callTool({ name: "read_page", arguments: { profileId: "work" } });
      expect(extractFirstTextJson(blockedRead)).toMatchObject({
        portalUrl: expect.stringContaining("focus=background:"),
        retry: false, blockedResourceTypes: ["script"], hint: expect.stringContaining("background resources"),
      });
      expect(store.listAudit(20).some((row) => row.reasonCode === "PAGE_BLOCKED_COMPANION")).toBe(true);
      browser.readPage = originalRead;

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
      expect(pendingData.portalUrl).toBe(baseUrl + "/?focus=approval:" + approvalId);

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
    const clients = Array.from({ length: 16 }, (_, idx) => store.createClient(`Capacity Agent ${idx + 1}`));
    const token = clients[0]!.token;

    try {
      // Each client can hold up to 4 idle sessions; 16 clients fill the 64-session global cap.
      for (const clientEntry of clients) {
        for (let i = 0; i < 4; i += 1) {
          const res = await handler.handleRequest(initializeRequest(clientEntry.token));
          expect(res.status).toBe(200);
        }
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

      // An authenticated initialization from a 17th client evicts the least recently used session to stay at 64.
      const extraClient = store.createClient("Capacity Agent 17");
      const extra = await handler.handleRequest(initializeRequest(extraClient.token));
      expect(extra.status).toBe(200);
      expect(handler.activeSessionCount()).toBe(64);
    } finally {
      await handler.closeAll();
    }
  });
});

describe("Control Portal MCP tools (node_diagnostics, request_setting_change, readOnlyHint)", () => {
  it("exposes readOnlyHint on read-only tools, scopes node_diagnostics safely, and requires human approval for setting proposals", async () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-portal-mcp-"));
    const store = new SqliteStateStore(":memory:");
    const policy = new PolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
      env: {
        HANSONHUB_SUPABASE_URL: "https://example.supabase.co",
        HANSONHUB_SUPABASE_ANON_KEY: "sb_publishable_test_key_1234567890",
        HANSONHUB_CLOUD_ENV: "production",
        HANSONHUB_CLOUD_NODE_ID: "node-diag-1",
        HANSONHUB_ACCESS_TOKEN: "jwt_diag_operator_1234567890",
      },
      cloudFetchImpl: (async () =>
        new Response(JSON.stringify([]), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })) as unknown as typeof fetch,
      cloudSyncIntervalMs: 600_000,
    });
    await daemon.start();
    const baseUrl = `http://127.0.0.1:${daemon.port}`;
    const mcpUrl = new URL(`${baseUrl}/mcp`);

    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: path.join(homeDir, "p", "work") });
      store.createProfile({
        id: "vault",
        name: "Secret Vault",
        userDataDir: path.join(homeDir, "p", "vault"),
        isProtected: true,
      });

      const primary = store.createClient("Primary Agent");
      const other = store.createClient("Other Agent");
      store.upsertPolicy({
        clientId: primary.client.id,
        profileId: "work",
        origin: "https://docs.example.test",
        readAllowed: true,
        interactMode: "approve",
      });
      store.upsertPolicy({
        clientId: other.client.id,
        profileId: "vault",
        origin: "https://bank.example.test",
        readAllowed: true,
        interactMode: "deny",
      });
      store.upsertPolicyCascadeRule({
        id: "cas_lock_1",
        scopeLevel: "global_org",
        origin: "https://blocked.example.test",
        tier: "block",
        locked: true,
        note: "Org block",
      });
      store.upsertPolicyCascadeRule({
        id: "cas_vault_secret",
        scopeLevel: "profile",
        profileId: "vault",
        origin: "https://bank.example.test",
        tier: "block",
        locked: false,
        note: "Hidden protected profile cascade rule",
      });
      store.appendAudit({
        clientId: null,
        profileId: "vault",
        action: "admin.profile.clear_cookies",
        origin: "https://bank.example.test",
        decision: "allow",
        reasonCode: "OK",
      });
      store.appendAudit({
        clientId: other.client.id,
        profileId: "vault",
        action: "mcp.navigate",
        origin: "https://bank.example.test",
        decision: "allow",
        reasonCode: "OK",
      });

      const transport = new StreamableHTTPClientTransport(mcpUrl, {
        requestInit: { headers: { Authorization: `Bearer ${primary.token}` } },
      });
      const client = new Client({ name: "portal-mcp-test", version: "1.0.0" });
      await client.connect(transport);

      try {
        store.controls.save(store.controls.read().revision,{...store.controls.read().controls,advanced:[primary.client.id]});
        const listed = await client.listTools();
        const byName = new Map(listed.tools.map((tool) => [tool.name, tool]));
        expect(byName.get("list_profiles")?.annotations?.readOnlyHint).toBe(true);
        expect(byName.get("session_status")?.annotations?.readOnlyHint).toBe(true);
        expect(byName.get("read_page")?.annotations?.readOnlyHint).toBe(true);
        expect(byName.get("screenshot")?.annotations?.readOnlyHint).toBe(true);
        expect(byName.get("node_diagnostics")?.annotations?.readOnlyHint).toBe(true);
        expect(byName.get("navigate")?.annotations?.readOnlyHint).toBeUndefined();
        expect(byName.get("request_setting_change")?.annotations?.readOnlyHint).toBeUndefined();

        const snapshot = store.controls.read();
        store.controls.save(snapshot.revision, {
          ...snapshot.controls,
          profiles: { ...snapshot.controls.profiles, work: { files: true } },
          clients: { [primary.client.id]: { files: false } },
        });
        for (const input of [
          { name: "read_staged_file", arguments: { profileId: "work" } },
          { name: "interact", arguments: { profileId: "work", type: "capture_download", selector: "#file" } },
        ]) {
          const denied = extractFirstTextJson(await client.callTool(input));
          expect(denied.permission).toEqual({
            reasonCode: "STAGING_DISABLED", winningScope: "client", control: "files", effectiveValue: false,
          });
        }
        store.controls.save(store.controls.read().revision, snapshot.controls);

        const policyProposalRes = await client.callTool({
          name: "request_policy_change",
          arguments: {
            profileId: "work",
            origin: "https://github.com",
            requestedTier: "auto",
            reason: "Open PR",
          },
        });
        const pendingPolicy = extractFirstTextJson(policyProposalRes);
        expect(pendingPolicy.approvalUrl).toBe("https://hansonhub.dev/portal/");
        expect(pendingPolicy.portalUrl).toBe("https://hansonhub.dev/portal/?focus=proposal:" + String(pendingPolicy.proposalId));

        expect(byName.has("request_setting_change")).toBe(false);
        const diagRes = await client.callTool({
          name: "node_diagnostics",
          arguments: { auditLimit: 25 },
        });
        expect(diagRes.isError).toBeFalsy();
        const diag = extractFirstTextJson(diagRes);
        const serialized = JSON.stringify(diag);
        expect(serialized).not.toContain(primary.token);
        expect(serialized).not.toContain(daemon.adminToken);
        expect(serialized).not.toContain("Secret Vault");
        expect(serialized).not.toContain("cas_vault_secret");
        expect(serialized).not.toContain("bank.example.test");
        expect(diag.portalUrl).toBe("https://hansonhub.dev/portal/");
        expect(diag.blockedCompanions).toBeArray();
        expect(serialized).not.toContain("consoleErrors");
        expect(serialized).not.toContain("networkErrors");
        expect(serialized).not.toContain("blockedOrigins");
        expect((diag.node as { nodeId: string | null }).nodeId).toBe("node-diag-1");
        expect((diag.profiles as Array<{ profileId: string }>).map((p) => p.profileId)).toEqual(["work"]);
        expect((diag.cascadeRules as Array<{ id: string }>).map((r) => r.id)).toEqual(["cas_lock_1"]);
        const pending = diag.pendingProposals as {
          policyChanges: unknown[];
          settingChanges: unknown[];
        };
        expect(pending.policyChanges).toHaveLength(1);
        expect(pending.settingChanges).toHaveLength(0);
        store.controls.save(store.controls.read().revision,{...store.controls.read().controls,advanced:[]});
        expect((await client.listTools()).tools.some(t=>t.name==="node_diagnostics")).toBe(false);
        expect(extractFirstTextJson(await client.callTool({name:"node_diagnostics",arguments:{}})).code).toBe("FEATURE_DISABLED");

        // Revoking a client denies its pending setting/policy proposals and Guest reset wipes them.
        const pendingBeforeRevoke = store.createSettingChangeRequest({
          clientId: primary.client.id,
          setting: "telemetry_enabled",
          requestedValue: false,
          reason: "Disable telemetry",
        });
        expect(store.revokeClient(primary.client.id)).toBe(true);
        expect(store.listSettingChangeRequests({ status: "denied" }).map((p) => p.id)).toContain(
          pendingBeforeRevoke.id
        );
        store.resetGuestData();
        expect(store.listSettingChangeRequests()).toHaveLength(0);
      } finally {
        await client.close();
      }
    } finally {
      await daemon.stop();
      store.close();
      if (fs.existsSync(homeDir)) {
        fs.rmSync(homeDir, { recursive: true, force: true });
      }
    }
  });
});

describe("Native policy review over stateful MCP", () => {
  async function request(
    answer?: (store: SqliteStateStore) => ElicitResult,
    trusted = true
  ) {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-elicitation-"));
    const store = new SqliteStateStore(":memory:");
    const policy = new PolicyEvaluator(store);
    const { client, token } = store.createClient("Chat", "all_non_protected");
    store.controls.save(store.controls.read().revision,{...store.controls.read().controls,advanced:[client.id]});
    const daemon = new DaemonServer({
      homeDir, host: "127.0.0.1", port: 0, store, policy,
      browser: new FakeBrowserRuntime(store, policy),
      env: trusted ? { HANSONHUB_TRUSTED_ELICITATION_CLIENTS: client.id } : {},
    });
    const chat = new Client({ name: "chat", version: "1" }, {
      capabilities: answer ? { elicitation: { form: {} } } : {},
    });
    const origin = "https://docs.example.org";
    let prompts = 0;
    if (answer) {
      chat.setRequestHandler(ElicitRequestSchema, (request) => {
        expect(request.params.message).toContain(origin);
        prompts++;
        return answer(store);
      });
    }

    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: "work" });
      await daemon.start();
      const base = "http://127.0.0.1:" + daemon.port;
      await chat.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
        requestInit: { headers: { Authorization: "Bearer " + token } },
      }));
      const result = extractFirstTextJson(await chat.callTool({
        name: "request_policy_change",
        arguments: { profileId: "work", origin, requestedTier: "auto", reason: "Open the document" },
      }));
      const focus = result.status === "approved"
        ? "site:" + encodeURIComponent("local-node::work::" + origin)
        : "proposal:" + String(result.proposalId);
      expect(result.portalUrl).toBe(base + "/?focus=" + focus);
      expect(result.status).toBe(store.listPolicyChangeRequests()[0]?.status);
      return { result, prompts, grant: store.getActivePolicy(client.id, "work", origin) };
    } finally {
      await chat.close();
      await daemon.stop();
      store.close();
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  }

  for (const decision of ["Ask", "Auto"]) {
    it("applies an explicit " + decision + " answer from the operator", async () => {
      const { result, prompts, grant } = await request(() => ({ action: "accept", content: { decision } }));
      expect(prompts).toBe(1);
      expect(result.status).toBe("approved");
      expect(grant?.interactMode).toBe(decision === "Ask" ? "approve" : "allow");
    });
  }

  it("records decline as denial without granting access", async () => {
    const { result, grant } = await request(() => ({ action: "decline" }));
    expect(result.status).toBe("denied");
    expect(grant).toBeNull();
  });

  it("leaves unsupported, untrusted, cancelled and invalid answers pending", async () => {
    for (const response of [
      await request(),
      await request(() => ({ action: "accept", content: { decision: "Auto" } }), false),
      await request(() => ({ action: "cancel" })),
      await request(() => ({ action: "accept", content: { decision: "invalid" } })),
    ]) {
      expect(response.result.status).toBe("pending");
      expect(response.grant).toBeNull();
    }
  });

  it("rechecks the cascade and protection after the prompt", async () => {
    for (const guard of [
      (store: SqliteStateStore) => store.upsertPolicyCascadeRule({
        scopeLevel: "origin", origin: "https://*.example.org", tier: "block", locked: true,
      }),
      (store: SqliteStateStore) => store.updateProfile("work", { isProtected: true }),
      (store: SqliteStateStore) => store.setPaused(true),
    ]) {
      const { result, prompts, grant } = await request((store) => {
        guard(store);
        return { action: "accept", content: { decision: "Auto" } };
      });
      expect(prompts).toBe(1);
      expect(result.status).toBe("pending");
      expect(grant).toBeNull();
    }
  });
});

it("scopes persisted MCP diagnostics and exact review acknowledgement to authorized client profiles", async () => {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-scoped-logs-"));
  const store = new SqliteStateStore(":memory:");
  const policy = new PolicyEvaluator(store);
  const { PlaywrightBrowserRuntime } = await import("../../../src/browser/runtime");
  const browser = new PlaywrightBrowserRuntime({ homeDir, store, policy });
  const daemon = new DaemonServer({ homeDir, host: "127.0.0.1", port: 0, store, policy, browser });
  const client = new Client({ name: "scoped", version: "1" });
  try {
    const { client: caller, token } = store.createClient("Scoped", "all_non_protected");
    const other = store.createClient("Other").client;
    const controls = store.controls.read();
    store.controls.save(controls.revision, { ...controls.controls, advanced: [caller.id],
      hub: { ...controls.controls.hub, systemManagement: "allow" } });
    for (const id of ["work", "private"]) {
      store.createProfile({ id, name: id, userDataDir: path.join(homeDir, id), isProtected: id === "private" });
      for (const clientId of [caller.id, other.id]) {
        store.appendAudit({ clientId, profileId: id, action: "mcp.navigate", decision: "allow",
          reasonCode: "CDP_OPERATION_TIMEOUT", origin: "https://hidden.example" });
      }
    }
    const fence = (clientId: string) => store.recovery.fenceOperation("work", {
      clientId, action: "click", origin: null, targetSummary: null, subcode: "disconnected",
      dispatchOutcome: "possibly_dispatched",
    }).opId;
    const own = fence(caller.id);
    const foreign = fence(other.id);
    await daemon.start();
    await client.connect(new StreamableHTTPClientTransport(new URL("http://127.0.0.1:" + daemon.port + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }));
    const call = async (args: Record<string, unknown>, name = "read_daemon_logs") =>
      extractFirstTextJson(await client.callTool({ name, arguments: args }));
    for (const scope of ["audit", "watchdog"]) {
      const result = await call({ scope, reasonCode: "CDP_OPERATION_TIMEOUT", sinceMinutes: 5, limit: 200 });
      expect(result.lines).toEqual([]);
      expect(result.diagnostics).toMatchObject([{ profileId: "work", action: "mcp.navigate" }]);
      expect(result.diagnostics).toHaveLength(1);
      expect(JSON.stringify(result)).not.toContain("hidden.example");
    }
    const result = await call({ scope: "recovery", profileId: "work", limit: 1 });
    expect(result.diagnostics).toMatchObject([{ opId: own }]);
    expect(JSON.stringify(result)).not.toContain(foreign);
    const recover = (ackPending: string) => call({ profileId: "work", mode: "recover", ackPending }, "restart_profile");
    expect((await recover(foreign)).acknowledged).toBeUndefined();
    expect(await recover(own)).toMatchObject({ acknowledged: own, restarted: false });
    expect(store.recovery.listFencedOps("work").map(op => op.opId)).toEqual([foreign]);
    const current = store.controls.read();
    store.controls.save(current.revision, { ...current.controls, hub: { ...current.controls.hub, systemManagement: "block" } });
    expect((await call({ scope: "audit", profileId: "work" })).code).toBe("FORBIDDEN");
    expect((await call({ scope: "audit" })).diagnostics).toEqual([]);
  } finally {
    await client.close();
    await daemon.stop();
    store.close();
    fs.rmSync(homeDir, { recursive: true, force: true });
  }
});
