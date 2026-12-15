import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import packageJson from "../../../package.json";
import { DAEMON_VERSION, DaemonServer } from "../../../src/server/daemon.ts";
import { PolicyEvaluator, SqliteStateStore } from "../../../src/core/index.ts";
import { FakeBrowserRuntime } from "./fakes.ts";

interface ToolEnvelope {
  isError?: boolean;
  content: Array<{ type: string; text?: string }>;
}

function parseToolPayload(result: ToolEnvelope): Record<string, unknown> {
  const text = result.content.find((item) => item.type === "text")?.text ?? "{}";
  return JSON.parse(text) as Record<string, unknown>;
}

describe("Phase 1 & 2 Admin REST endpoints, pause kill-switch, token rotate, and MCP non-escalation", () => {
  const tempDirs: string[] = [];
  let daemon: DaemonServer | null = null;
  let store: SqliteStateStore | null = null;
  const openClients: Array<{ client: Client; transport: StreamableHTTPClientTransport }> = [];

  afterEach(async () => {
    while (openClients.length > 0) {
      const entry = openClients.pop();
      if (entry) {
        await entry.client.close().catch(() => {});
        await entry.transport.close().catch(() => {});
      }
    }
    if (daemon) {
      await daemon.stop({ stopBrowsers: false });
      daemon = null;
    }
    if (store) {
      store.close();
      store = null;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  async function startTestDaemon(): Promise<{
    homeDir: string;
    baseUrl: string;
    adminHeaders: Record<string, string>;
    store: SqliteStateStore;
    browser: FakeBrowserRuntime;
  }> {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-p12-api-"));
    tempDirs.push(homeDir);
    store = new SqliteStateStore(path.join(homeDir, "hansonhub.db"));
    const policy = new PolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
      relayConfig: null,
    });
    await daemon.start();
    const baseUrl = `http://127.0.0.1:${daemon.port}`;
    const adminHeaders = {
      "X-HansonHub-Admin-Token": daemon.adminToken,
      "Content-Type": "application/json",
    };
    return { homeDir, baseUrl, adminHeaders, store, browser };
  }

  async function connectMcp(baseUrl: string, token: string): Promise<Client> {
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: "p12-test", version: "1.0.0" });
    await client.connect(transport);
    openClients.push({ client, transport });
    return client;
  }

  it("sources DAEMON_VERSION from package.json, supports token rotation, and enforces global pause kill-switch on MCP", async () => {
    expect(DAEMON_VERSION).toBe(packageJson.version);
    const { baseUrl, adminHeaders, store: dbStore } = await startTestDaemon();

    // GET /api/status exposes package.json version and paused: false.
    const statusRes = await fetch(`${baseUrl}/api/status`, { headers: adminHeaders });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as { version: string; paused: boolean };
    expect(statusJson.version).toBe(packageJson.version);
    expect(statusJson.paused).toBe(false);

    // Create client with zero grants -> list_profiles returns [] + actionable hint.
    const createClientRes = await fetch(`${baseUrl}/api/clients`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "Blind Agent" }),
    });
    expect(createClientRes.status).toBe(201);
    const created = (await createClientRes.json()) as {
      client: { id: string; tokenPrefix: string };
      token: string;
    };

    const mcpBeforeRotate = await connectMcp(baseUrl, created.token);
    // Non-escalation invariant: lean browser tools + pending-only proposal tool; zero direct policy mutation tools.
    const toolsList = await mcpBeforeRotate.listTools();
    expect(toolsList.tools.map((t) => t.name).sort()).toEqual([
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

    const emptyProfiles = parseToolPayload(
      (await mcpBeforeRotate.callTool({ name: "list_profiles", arguments: {} })) as ToolEnvelope
    );
    expect(emptyProfiles.profiles).toEqual([]);
    expect(String(emptyProfiles.hint)).toContain("hansonhub allow");
    expect(String(emptyProfiles.hint)).toContain("https://hansonhub.dev/#console");
    expect(String(emptyProfiles.hint)).toContain(baseUrl);

    // Create a profile and grant a policy, then rotate the client token in place.
    const profRes = await fetch(`${baseUrl}/api/profiles`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ id: "work", name: "Work" }),
    });
    expect(profRes.status).toBe(201);

    const grantRes = await fetch(`${baseUrl}/api/policies`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        clientId: created.client.id,
        profileId: "work",
        origin: "https://app.example.com",
        readAllowed: true,
        interactMode: "approve",
        actionRules: { submit: "ask", account_delete: "block" },
      }),
    });
    expect(grantRes.status).toBe(201);

    const rotateRes = await fetch(`${baseUrl}/api/clients/${created.client.id}/rotate`, {
      method: "POST",
      headers: adminHeaders,
    });
    expect(rotateRes.status).toBe(200);
    const rotated = (await rotateRes.json()) as {
      client: { id: string; tokenPrefix: string };
      token: string;
    };
    expect(rotated.client.id).toBe(created.client.id);
    expect(rotated.token).not.toBe(created.token);

    // Old token fails 401; new token works and still sees the existing granted profile/policy.
    const oldTokenCheck = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${created.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(oldTokenCheck.status).toBe(401);

    const mcpAfterRotate = await connectMcp(baseUrl, rotated.token);
    const visibleAfterRotate = parseToolPayload(
      (await mcpAfterRotate.callTool({ name: "list_profiles", arguments: {} })) as ToolEnvelope
    );
    expect((visibleAfterRotate.profiles as Array<{ profileId: string }>).length).toBe(1);

    // Global Pause All Nodes rejects all MCP tool calls with FORBIDDEN + reasonCode NODES_PAUSED.
    const pauseRes = await fetch(`${baseUrl}/api/pause`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ paused: true }),
    });
    expect(pauseRes.status).toBe(200);
    expect(((await pauseRes.json()) as { paused: boolean }).paused).toBe(true);

    const statusPaused = (await (
      await fetch(`${baseUrl}/api/status`, { headers: adminHeaders })
    ).json()) as { paused: boolean };
    expect(statusPaused.paused).toBe(true);

    const pausedCall = (await mcpAfterRotate.callTool({
      name: "list_profiles",
      arguments: {},
    })) as ToolEnvelope;
    expect(pausedCall.isError).toBe(true);
    const pausedPayload = parseToolPayload(pausedCall);
    expect(pausedPayload.code).toBe("FORBIDDEN");
    expect(pausedPayload.reasonCode).toBe("NODES_PAUSED");

    // Resume restores normal MCP operation.
    await fetch(`${baseUrl}/api/pause`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ paused: false }),
    });
    const resumedCall = (await mcpAfterRotate.callTool({
      name: "list_profiles",
      arguments: {},
    })) as ToolEnvelope;
    expect(resumedCall.isError).not.toBe(true);
    expect(dbStore.listAudit(20).some((row) => row.reasonCode === "NODES_PAUSED")).toBe(true);
  });

  it("supports profile PATCH, client scope, companion presets, clear-cookies, and unlink-safe unmanaged attach", async () => {
    const { baseUrl, adminHeaders, browser } = await startTestDaemon();

    // Companion presets registry exposes curated presets and applies them atomically.
    const presetsRes = await fetch(`${baseUrl}/api/companion-presets`, { headers: adminHeaders });
    expect(presetsRes.status).toBe(200);
    const presetsJson = (await presetsRes.json()) as { presets: Array<{ id: string }> };
    const presetIds = presetsJson.presets.map((p) => p.id);
    expect(presetIds).toContain("google-drive");
    expect(presetIds).toContain("outlook-m365");
    expect(presetIds).toContain("github");
    expect(presetIds).toContain("notion");

    // Create a profile, patch its flags, create a client, update scope, and apply a preset.
    await fetch(`${baseUrl}/api/profiles`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ id: "main", name: "Main" }),
    });

    const patchRes = await fetch(`${baseUrl}/api/profiles/main`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        autoLaunch: true,
        browseMode: "open_browsing",
        stagingEnabled: true,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      profile: { autoLaunch: boolean; browseMode: string; stagingEnabled: boolean };
    };
    expect(patched.profile.autoLaunch).toBe(true);
    expect(patched.profile.browseMode).toBe("open_browsing");
    expect(patched.profile.stagingEnabled).toBe(true);

    const clientCreated = (await (
      await fetch(`${baseUrl}/api/clients`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ name: "Helper" }),
      })
    ).json()) as { client: { id: string } };

    const scopeRes = await fetch(`${baseUrl}/api/clients/${clientCreated.client.id}/scope`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ scopeMode: "all_non_protected" }),
    });
    expect(scopeRes.status).toBe(200);
    expect(
      ((await scopeRes.json()) as { client: { scopeMode: string } }).client.scopeMode
    ).toBe("all_non_protected");

    const applyPresetRes = await fetch(`${baseUrl}/api/policies/apply-preset`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        clientId: clientCreated.client.id,
        profileId: "main",
        presetId: "github",
        interactMode: "approve",
      }),
    });
    expect(applyPresetRes.status).toBe(201);
    const applied = (await applyPresetRes.json()) as {
      presetId: string;
      policies: Array<{ origin: string; interactMode: string }>;
    };
    expect(applied.presetId).toBe("github");
    expect(applied.policies.find((p) => p.origin === "https://github.com")?.interactMode).toBe(
      "approve"
    );
    expect(applied.policies.find((p) => p.origin === "https://api.github.com")?.interactMode).toBe(
      "deny"
    );

    // Clear cookies on a running profile.
    await browser.launchProfile("main");
    const clearCookiesRes = await fetch(`${baseUrl}/api/profiles/main/clear-cookies`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ origin: "https://github.com/settings" }),
    });
    expect(clearCookiesRes.status).toBe(200);
    expect(browser.clearedCookies).toEqual([{ profileId: "main", origin: "https://github.com" }]);

    // Attach an unmanaged external Chrome userDataDir and confirm DELETE NEVER deletes it on disk.
    const externalDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-external-chrome-"));
    tempDirs.push(externalDir);
    const sentinelFile = path.join(externalDir, "Local State");
    fs.writeFileSync(sentinelFile, '{"important":"user-chrome-data"}', "utf8");

    const attachRes = await fetch(`${baseUrl}/api/profiles/attach`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        id: "my-chrome",
        name: "My External Chrome",
        userDataDir: externalDir,
        cdpUrl: "http://127.0.0.1:9222",
      }),
    });
    expect(attachRes.status).toBe(201);
    const attached = (await attachRes.json()) as {
      profile: { id: string; unmanaged: boolean; cdpUrl: string };
    };
    expect(attached.profile.unmanaged).toBe(true);
    expect(attached.profile.cdpUrl).toBe("http://127.0.0.1:9222");

    // Deleting an unmanaged profile MUST unlink cleanly and leave externalDir + sentinel intact.
    const deleteRes = await fetch(`${baseUrl}/api/profiles/my-chrome`, {
      method: "DELETE",
      headers: adminHeaders,
    });
    expect(deleteRes.status).toBe(200);
    expect(fs.existsSync(sentinelFile)).toBe(true);
    expect(browser.detachedProfiles).toContain("my-chrome");
    expect(browser.stoppedProfiles).not.toContain("my-chrome");
  });
});
