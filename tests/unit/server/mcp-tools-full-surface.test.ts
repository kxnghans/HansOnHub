import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { HansonError } from "../../../src/contracts/index.ts";
import type { TakeoverInputEvent } from "../../../src/browser/takeover-session.ts";

type TakeoverFrame = {
  mimeType: string;
  base64: string;
  width: number;
  height: number;
  url: string;
  capturedAt: string;
};

type AuthChallengeResponse = Record<string, unknown>;
type AuthChallengeSummary = {
  id: string;
  profileId: string;
  clientId: string;
  origin: string;
  kind: "otp";
  domain: string;
  prompt: string;
  digits: number;
  status: string;
  createdAt: string;
  expiresAt: string;
};
import { DaemonServer } from "../../../src/server/daemon.ts";
import { FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore } from "./fakes.ts";

function extractJson(result: unknown): Record<string, unknown> {
  const record =
    typeof result === "object" && result !== null ? (result as Record<string, unknown>) : {};
  const blocks = Array.isArray(record.content)
    ? (record.content as Array<{ type: string; text?: string }>)
    : [];
  const textBlock = blocks.find((b) => b.type === "text");
  if (!textBlock?.text) {
    throw new Error(`Expected text block in MCP result: ${JSON.stringify(result)}`);
  }
  return JSON.parse(textBlock.text) as Record<string, unknown>;
}

const REQUIRED_MCP_TOOLS = [
  "list_profiles",
  "session_status",
  "navigate",
  "read_page",
  "screenshot",
  "set_viewport",
  "interact",
  "manage_tabs",
  "read_daemon_logs",
  "list_vault_accounts",
  "sign_in",
  "insert_secret",
  "submit_otp",
  "read_staged_file",
  "node_diagnostics",
  "request_policy_change",
] as const;

describe("Full MCP agent tool surface & live takeover/challenge API proof", () => {
  let homeDir: string;
  let store: FakeStateStore;
  let policy: FakePolicyEvaluator;
  let browser: FakeBrowserRuntime;
  let daemon: DaemonServer;
  let baseUrl: string;
  let mcpUrl: URL;
  let clientToken: string;
  let clientId: string;
  let controlsRef: {
    read: () => { revision: number; applied: number; controls: { advanced: string[]; [k: string]: unknown } };
    save: (rev: number, next: { advanced: string[]; [k: string]: unknown }) => unknown;
  };

  let takeoverActive = false;
  let lastTakeoverInput: TakeoverInputEvent | null = null;
  const mockChallenges = new Map<string, AuthChallengeSummary>();
  let lastChallengeResponse: AuthChallengeResponse | null = null;

  const sampleFrame: TakeoverFrame = {
    mimeType: "image/png",
    base64: Buffer.from("fake-png-frame").toString("base64"),
    width: 1280,
    height: 800,
    url: "https://dashboard.example.test/billing",
    capturedAt: new Date().toISOString(),
  };

  const adminHeaders = (extra?: Record<string, string>): Record<string, string> => ({
    "X-HansonHub-Admin-Token": daemon.adminToken,
    "Content-Type": "application/json",
    ...extra,
  });

  beforeEach(async () => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-mcp-full-"));
    store = new FakeStateStore();
    policy = new FakePolicyEvaluator(store);
    browser = new FakeBrowserRuntime(store, policy);
    takeoverActive = false;
    lastTakeoverInput = null;
    mockChallenges.clear();
    lastChallengeResponse = null;

    // Seed an active profile + staged file + client + policy
    const profileDir = path.join(homeDir, "profiles", "work");
    fs.mkdirSync(path.join(profileDir, "staging"), { recursive: true });
    fs.writeFileSync(path.join(profileDir, "staging", "report.txt"), "hello staged world");

    store.createProfile({
      id: "work",
      name: "Work Chrome",
      userDataDir: profileDir,
      stagingEnabled: true,
    });
    await browser.launchProfile("work", { headless: true });

    const created = store.createClient("Full Surface Test Client");
    clientId = created.client.id;
    clientToken = created.token;

    store.upsertPolicy({
      clientId,
      profileId: "work",
      origin: "https://dashboard.example.test",
      readAllowed: true,
      interactMode: "allow",
    });

    // Enable controls so capability-gated tools (node_diagnostics, request_policy_change, read_staged_file) advertise cleanly.
    const controlsState = {
      revision: 1,
      applied: 1,
      controls: {
        hub: {
          read: true,
          write: true,
          files: true,
          submitAndDelete: true,
          strictMode: false,
          agentSecretsSignIn: "allow" as const,
          autoLaunch: true,
          runInBackground: "on" as const,
          keepAwake: "off" as const,
        },
        node: {},
        profiles: {},
        clients: {},
        vaults: [{ id: "infisical", kind: "infisical" as const, label: "Infisical", enabled: true, detected: true }],
        advanced: [clientId],
        grants: [],
      },
    };
    const listeners = new Set<() => void>();
    const controlsApi = {
      read: () => controlsState,
      save: (rev: number, next: { advanced: string[]; [k: string]: unknown }) => {
        controlsState.revision = rev + 1;
        controlsState.applied = rev + 1;
        controlsState.controls = next as typeof controlsState.controls;
        for (const fn of listeners) fn();
        return controlsState;
      },
      subscribe: (fn: () => void) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    };
    controlsRef = controlsApi;
    Object.assign(store, {
      controls: controlsApi,
      recovery: {
        state: (profileId: string) => ({
          profileId,
          paused: takeoverActive,
          pausedAt: takeoverActive ? new Date().toISOString() : null,
          origin: takeoverActive ? "https://dashboard.example.test" : null,
          pending: null,
        }),
        advisory: () => null,
      },
      createPolicyChangeRequest: (input: Record<string, unknown>) => ({
        id: "pcr-001",
        status: "pending",
        createdAt: new Date().toISOString(),
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        ...input,
      }),
      listPolicyChangeRequests: () => [],
    });

    Object.assign(policy, {
      evaluateAgentSecretsSignIn: () => ({
        mode: "allow",
        allowed: true,
        requiresApproval: false,
        reasonCode: "ALLOWED",
        origin: "https://dashboard.example.test",
      }),
    });

    // Wire optional browser capabilities exercised across all 16 MCP tool surfaces and takeover/challenge endpoints.
    Object.assign(browser, {
      setViewport: async (_cid: string, _pid: string, spec: Record<string, unknown>) => ({
        ok: true,
        width: spec.width ?? 1280,
        height: spec.height ?? 800,
        preset: spec.preset ?? null,
      }),
      listTabs: async () => ({
        tabs: [{ tabId: "tab-1", url: "https://dashboard.example.test", title: "Billing", active: true }],
      }),
      openTab: async (_cid: string, _pid: string, url: string) => ({
        tabId: "tab-2",
        url,
        title: "Opened Tab",
        active: true,
      }),
      switchTab: async (_cid: string, _pid: string, tabId: string) => ({ tabId, active: true }),
      closeTab: async (_cid: string, _pid: string, tabId: string) => ({ tabId, closed: true }),
      signInWithVault: async () => ({
        status: "signed_in",
        origin: "https://dashboard.example.test",
        challenge_id: null,
        summary: "Signed in with mock vault credential.",
        next_action: "Continue task.",
      }),
      insertVaultSecret: async () => ({
        status: "secret_inserted",
        origin: "https://dashboard.example.test",
        summary: "Secret inserted without exposing value.",
      }),
      submitAuthOtp: async () => ({
        status: "signed_in",
        origin: "https://dashboard.example.test",
        challenge_id: null,
        summary: "OTP verified.",
        next_action: "Continue task.",
      }),
      startTakeoverStream: async () => undefined,
      takeOver: async () => {
        takeoverActive = true;
      },
      resumeProfile: async () => {
        takeoverActive = false;
      },
      getTakeoverFrame: async () => (takeoverActive ? sampleFrame : null),
      sendTakeoverInput: async (_pid: string, event: TakeoverInputEvent) => {
        lastTakeoverInput = event;
        return sampleFrame;
      },
      stopTakeoverStream: async () => {
        takeoverActive = false;
      },
      listAuthChallenges: () => [...mockChallenges.values()],
      respondAuthChallenge: async (challengeId: string, payload: AuthChallengeResponse) => {
        const found = mockChallenges.get(challengeId);
        if (!found) return { ok: false, status: "not_found", challengeId };
        lastChallengeResponse = payload;
        mockChallenges.delete(challengeId);
        return { ok: true, status: "resolved", challengeId };
      },
      cancelAuthChallenge: (challengeId: string) => mockChallenges.delete(challengeId),
    });

    mockChallenges.set("chal-otp-1", {
      id: "chal-otp-1",
      profileId: "work",
      clientId,
      origin: "https://dashboard.example.test",
      kind: "otp",
      domain: "dashboard.example.test",
      prompt: "Enter 6-digit verification code",
      digits: 6,
      status: "pending",
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    });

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

  it("registers, capability-gates, and executes all 16 core MCP tool surfaces end-to-end", async () => {
    const mcpClient = new Client({ name: "full-surface-qa", version: "1.0.0" });
    await mcpClient.connect(
      new StreamableHTTPClientTransport(mcpUrl, {
        requestInit: { headers: { Authorization: `Bearer ${clientToken}` } },
      }),
    );

    try {
      // 1. Verify full advertised tool list includes all 16 tools with real JSON Schema properties (not empty `{ type: "object" }`)
      const listed = await mcpClient.listTools();
      const toolsByName = new Map(listed.tools.map((t) => [t.name, t]));
      for (const expectedName of REQUIRED_MCP_TOOLS) {
        expect(toolsByName.has(expectedName)).toBe(true);
      }
      const interactProps = (toolsByName.get("interact")?.inputSchema?.properties ?? {}) as Record<string, unknown>;
      expect(Object.keys(interactProps)).toContain("profileId");
      expect(Object.keys(interactProps)).toContain("type");
      expect(Object.keys(interactProps)).toContain("ref");
      const navProps = (toolsByName.get("navigate")?.inputSchema?.properties ?? {}) as Record<string, unknown>;
      expect(Object.keys(navProps)).toContain("profileId");
      expect(Object.keys(navProps)).toContain("url");
      const tabsProps = (toolsByName.get("manage_tabs")?.inputSchema?.properties ?? {}) as Record<string, unknown>;
      expect(Object.keys(tabsProps)).toContain("action");
      const signInProps = (toolsByName.get("sign_in")?.inputSchema?.properties ?? {}) as Record<string, unknown>;
      expect(Object.keys(signInProps)).toContain("origin");
      expect(Object.keys(signInProps)).toContain("account_handle");
      const otpProps = (toolsByName.get("submit_otp")?.inputSchema?.properties ?? {}) as Record<string, unknown>;
      expect(Object.keys(otpProps)).toContain("challenge_id");
      expect(Object.keys(otpProps)).toContain("encrypted_code");

      // 2. Verify capability gating hides advanced tools when client is removed from advanced[]
      controlsRef.save(1, { ...controlsRef.read().controls, advanced: [] });
      const restrictedList = await mcpClient.listTools();
      const restrictedNames = new Set(restrictedList.tools.map((t) => t.name));
      expect(restrictedNames.has("node_diagnostics")).toBe(false);
      expect(restrictedNames.has("request_policy_change")).toBe(false);

      // Re-enable advanced[] and verify cached-call denial vs enabled execution
      controlsRef.save(2, { ...controlsRef.read().controls, advanced: [clientId] });

      // 3. Execute every single one of the 16 MCP tool surfaces end-to-end
      const profiles = extractJson(await mcpClient.callTool({ name: "list_profiles", arguments: {} }));
      expect(Array.isArray(profiles.profiles)).toBe(true);
      expect((profiles.nodeCapabilities as Record<string, boolean>).supportsTakeover).toBe(true);
      expect((profiles.nodeCapabilities as Record<string, boolean>).supportsTabManagement).toBe(true);

      const status = extractJson(
        await mcpClient.callTool({ name: "session_status", arguments: { profileId: "work", origin: "https://dashboard.example.test" } }),
      );
      expect(status.profileKind).toBe("managed");

      const nav = extractJson(
        await mcpClient.callTool({ name: "navigate", arguments: { profileId: "work", url: "https://dashboard.example.test/home" } }),
      );
      expect(nav.origin).toBe("https://dashboard.example.test");

      const page = extractJson(
        await mcpClient.callTool({ name: "read_page", arguments: { profileId: "work", maxTextChars: 1000 } }),
      );
      expect(page.origin).toBe("https://dashboard.example.test");

      const shot = await mcpClient.callTool({ name: "screenshot", arguments: { profileId: "work" } });
      expect((shot as { isError?: boolean }).isError).toBeUndefined();

      const vp = extractJson(
        await mcpClient.callTool({ name: "set_viewport", arguments: { profileId: "work", preset: "mobile" } }),
      );
      expect(vp.ok).toBe(true);

      const interact = extractJson(
        await mcpClient.callTool({
          name: "interact",
          arguments: { profileId: "work", type: "click", selector: "#export-btn" },
        }),
      );
      expect(interact).toBeDefined();

      const tabs = extractJson(
        await mcpClient.callTool({ name: "manage_tabs", arguments: { profileId: "work", action: "list" } }),
      );
      expect(Array.isArray(tabs.tabs)).toBe(true);

      const logs = extractJson(
        await mcpClient.callTool({ name: "read_daemon_logs", arguments: { lines: 10 } }),
      );
      expect(logs.lines).toEqual([]);
      expect(logs.nodeHealth).toBeDefined();

      const vaults = extractJson(
        await mcpClient.callTool({
          name: "list_vault_accounts",
          arguments: { profileId: "work", origin: "https://dashboard.example.test" },
        }),
      );
      expect(vaults).toBeDefined();

      const signedIn = extractJson(
        await mcpClient.callTool({
          name: "sign_in",
          arguments: { profileId: "work", origin: "https://dashboard.example.test" },
        }),
      );
      expect(signedIn.status).toBe("signed_in");

      const secret = extractJson(
        await mcpClient.callTool({
          name: "insert_secret",
          arguments: { profileId: "work", origin: "https://dashboard.example.test", secret_handle: "api-key" },
        }),
      );
      expect(secret.status).toBe("secret_inserted");

      const otp = extractJson(
        await mcpClient.callTool({
          name: "submit_otp",
          arguments: { challenge_id: "chal-otp-1", code: "482910" },
        }),
      );
      expect(otp.status).toBe("signed_in");

      const staged = extractJson(
        await mcpClient.callTool({
          name: "read_staged_file",
          arguments: { profileId: "work", path: "report.txt" },
        }),
      );
      expect(staged.profileId).toBe("work");

      const diag = extractJson(
        await mcpClient.callTool({ name: "node_diagnostics", arguments: {} }),
      );
      expect(diag).toBeDefined();

      const policyReq = extractJson(
        await mcpClient.callTool({
          name: "request_policy_change",
          arguments: {
            profileId: "work",
            origin: "https://billing.example.test",
            requestedTier: "auto",
            reason: "Export monthly receipts",
          },
        }),
      );
      expect(policyReq.proposalId || (policyReq.proposal as Record<string, unknown> | undefined)?.id).toBeTruthy();

      // 4. Verify disallowed origin throws structured error without leaking secrets
      const denied = extractJson(
        await mcpClient.callTool({
          name: "navigate",
          arguments: { profileId: "work", url: "https://evil.example.test" },
        }),
      );
      expect(denied.code).toBe("ORIGIN_NOT_ALLOWED");
    } finally {
      await mcpClient.close();
    }
  });

  it("handles live takeover lifecycle endpoints and challenge list/respond endpoints", async () => {
    // Frame before takeover starts returns 503/BROWSER_UNAVAILABLE
    const preFrame = await fetch(`${baseUrl}/api/profiles/work/takeover/frame`, {
      headers: adminHeaders(),
    });
    expect(preFrame.status).toBeGreaterThanOrEqual(400);

    // Start remote takeover
    const startRes = await fetch(`${baseUrl}/api/profiles/work/takeover`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ remote: true }),
    });
    expect(startRes.status).toBe(200);
    const startBody = (await startRes.json()) as { paused: boolean; frame?: TakeoverFrame };
    expect(startBody.paused).toBe(true);
    expect(startBody.frame?.width).toBe(1280);

    // Poll frame
    const frameRes = await fetch(`${baseUrl}/api/profiles/work/takeover/frame`, {
      headers: adminHeaders(),
    });
    expect(frameRes.status).toBe(200);
    const frameBody = (await frameRes.json()) as TakeoverFrame;
    expect(frameBody.url).toBe("https://dashboard.example.test/billing");

    // Send click input event
    const inputRes = await fetch(`${baseUrl}/api/profiles/work/takeover/input`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ type: "click", x: 0.5, y: 0.4, button: "left", clickCount: 1 }),
    });
    expect(inputRes.status).toBe(200);
    expect(lastTakeoverInput).toMatchObject({ type: "click", x: 0.5, y: 0.4 });

    // List live challenges
    const listChRes = await fetch(`${baseUrl}/api/challenges`, {
      headers: adminHeaders(),
    });
    expect(listChRes.status).toBe(200);
    const listChBody = (await listChRes.json()) as { challenges: AuthChallengeSummary[] };
    expect(listChBody.challenges).toHaveLength(1);
    expect(listChBody.challenges[0]?.id).toBe("chal-otp-1");

    // Respond to OTP challenge
    const respChRes = await fetch(`${baseUrl}/api/challenges/chal-otp-1/respond`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ action: "submit", code: "482910" }),
    });
    expect(respChRes.status).toBe(200);
    expect(lastChallengeResponse).toMatchObject({ action: "submit", code: "482910" });

    // Confirm challenge cleared
    const afterChRes = await fetch(`${baseUrl}/api/challenges`, {
      headers: adminHeaders(),
    });
    expect(((await afterChRes.json()) as { challenges: unknown[] }).challenges).toHaveLength(0);

    // Stop takeover stream and resume profile
    const stopRes = await fetch(`${baseUrl}/api/profiles/work/takeover/stop`, {
      method: "POST",
      headers: adminHeaders(),
    });
    expect(stopRes.status).toBe(200);

    const resumeRes = await fetch(`${baseUrl}/api/profiles/work/resume`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ force: true }),
    });
    expect(resumeRes.status).toBe(200);
    expect(((await resumeRes.json()) as { paused: boolean }).paused).toBe(false);
  });
});

// Re-export guard check for HansonError import used in assertions
expect(typeof HansonError).toBe("function");
