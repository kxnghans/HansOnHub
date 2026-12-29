import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createDisabledRelayStatus, HansonError, type IBrowserRuntime } from "../../../src/contracts";
import { PolicyEvaluator } from "../../../src/core/policy";
import { createMcpServerForClient, type McpToolsOptions } from "../../../src/server/mcp-tools";
import { FakeBrowserRuntime, FakeStateStore } from "./fakes";

async function connectTestMcp(options: {
  homeDir: string;
  stagingEnabled?: boolean;
  onPendingRequestCreated?: () => void;
  browserOverrides?: Partial<IBrowserRuntime>;
  pairedNodeId?: string;
  relayOrigin?: string;
  getVaultHealth?: McpToolsOptions["getVaultHealth"];
}) {
  const store = new FakeStateStore();
  const profile = store.createProfile({
    id: "work",
    name: "Work",
    userDataDir: options.homeDir,
    stagingEnabled: options.stagingEnabled ?? false,
  });
  const created = store.createClient("Test Agent");
  store.upsertPolicy({
    clientId: created.client.id,
    profileId: profile.id,
    origin: "https://example.com",
    readAllowed: true,
    interactMode: "allow",
  });
  const policy = new PolicyEvaluator(store);
  const browser = new FakeBrowserRuntime(store, policy);
  Object.assign(browser, options.browserOverrides ?? {});
  const server = createMcpServerForClient({
    store,
    policy,
    browser,
    clientId: created.client.id,
    homeDir: options.homeDir,
    onPendingRequestCreated: options.onPendingRequestCreated,
    getVaultHealth: options.getVaultHealth,
    pairedNodeId: options.pairedNodeId,
    getDiagnosticsContext: options.pairedNodeId ? () => ({
      nodeId: options.pairedNodeId!, startedAt: null, cloudSync: null,
      relayStatus: { ...createDisabledRelayStatus(), relayOrigin: options.relayOrigin ?? "https://beta-relay.hansonhub.dev",
        enabled: true, state: "connected", negotiatedRelayCapabilities: [] },
    }) : undefined,
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    store,
    browser,
    profile,
    clientId: created.client.id,
    close: async () => {
      await Promise.all([client.close(), server.close()]);
    },
  };
}

function firstText(result: unknown): string {
  const items = (result as { content?: Array<{ text?: string }> }).content ?? [];
  return items[0]?.text ?? "{}";
}

describe("Step 3: MCP P1 polish", () => {
  test("list_profiles advertises strict empty-object JSON schema and hides print_to_pdf when Files is off", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "hh-mcp-s3-"));
    const ctx = await connectTestMcp({ homeDir: tmpHome, stagingEnabled: false });
    try {
      const { tools } = await ctx.client.listTools();
      const listProfiles = tools.find((t) => t.name === "list_profiles");
      expect(listProfiles?.inputSchema).toMatchObject({
        type: "object",
        properties: {},
        additionalProperties: false,
      });
      const interact = tools.find((t) => t.name === "interact");
      const typeEnum = (interact?.inputSchema.properties as Record<string, { enum?: string[] }> | undefined)?.type?.enum ?? [];
      expect(typeEnum).not.toContain("print_to_pdf");
      expect(typeEnum).toContain("hover");
      expect(typeEnum).toContain("wheel");
      expect(typeEnum).toContain("copy");
      expect(typeEnum).toContain("paste");
    } finally {
      await ctx.close();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  test("list_vault_accounts supports includeFolderKeys, limit, and offset pagination", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "hh-mcp-vault-page-"));
    const ctx = await connectTestMcp({ homeDir: tmpHome });
    try {
      const res = await ctx.client.callTool({
        name: "list_vault_accounts",
        arguments: {
          profile: "work",
          origin: "https://example.com",
          includeFolderKeys: false,
          limit: 10,
          offset: 0,
        },
      });
      const payload = JSON.parse(firstText(res));
      expect(payload.pagination).toEqual({
        total: 0,
        offset: 0,
        limit: 10,
        hasMore: false,
        includeFolderKeys: false,
      });
      expect(payload.summary).toEqual({
        boundLoginCount: 0,
        boundSecretCount: 0,
        folderKeyCount: 0,
      });
    } finally {
      await ctx.close();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  test("sign_in, insert_secret, and fill_payment_method trigger onPendingRequestCreated when challenge_id returned", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "hh-mcp-nudge-"));
    let nudges = 0;
    const ctx = await connectTestMcp({
      homeDir: tmpHome,
      onPendingRequestCreated: () => { nudges += 1; },
      browserOverrides: {
        signInWithVault: async () => ({
          status: "consent_required",
          challenge_id: "chg_signin_1",
          origin: "https://example.com",
          summary: "Consent required",
          next_action: "Approve",
          takeover_url: "https://hansonhub.dev/portal",
        }),
        insertVaultSecret: async () => ({
          status: "consent_required",
          challenge_id: "chg_secret_1",
          origin: "https://example.com",
          summary: "Consent required",
          next_action: "Approve",
          takeover_url: "https://hansonhub.dev/portal",
        }),
        fillPaymentMethod: async () => ({
          status: "consent_required",
          challenge_id: "chg_pay_1",
          origin: "https://example.com",
          summary: "Consent required",
          next_action: "Approve",
          takeover_url: "https://hansonhub.dev/portal",
        }),
      },
    });
    try {
      await ctx.client.callTool({
        name: "sign_in",
        arguments: { profile: "work", origin: "https://example.com" },
      });
      expect(nudges).toBe(1);

      await ctx.client.callTool({
        name: "insert_secret",
        arguments: { profile: "work", origin: "https://example.com", secret_handle: "sec_1" },
      });
      expect(nudges).toBe(2);

      await ctx.client.callTool({
        name: "fill_payment_method",
        arguments: { profile: "work", origin: "https://example.com", payment_handle: "pm_bw_1" },
      });
      expect(nudges).toBe(3);
    } finally {
      await ctx.close();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  test("session status reports the effective MCP mode and verified providers only for an authorized site", async () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-vault-access-"));
    const ctx = await connectTestMcp({ homeDir, getVaultHealth: () => [
      { id: "infisical", label: "private", installed: true, configured: true, state: "ready", verification: "verified" },
      { id: "bitwarden", label: "private", installed: true, configured: true, state: "ready", verification: "unverified" },
    ] });
    try {
      const status = async (origin: string) => JSON.parse(firstText(await ctx.client.callTool({
        name: "session_status", arguments: { profileId: "work", origin },
      })));
      const current = await status("https://example.com");
      expect(current.vaultAccess).toEqual({ mode: "ask", connectedProviders: ["infisical"] });
      expect(JSON.stringify(current.vaultAccess)).not.toContain("private");
      ctx.store.upsertPolicy({
        clientId: ctx.clientId,
        profileId: "work",
        origin: "http://plain.example",
        readAllowed: true,
        interactMode: "allow",
      });
      expect((await status("http://plain.example")).vaultAccess).toBeUndefined();
      expect((await status("https://denied.example")).vaultAccess).toBeUndefined();
    } finally { await ctx.close(); fs.rmSync(homeDir, { recursive: true, force: true }); }
  });

  test("mixed deployments report observed fallback without blocking and use the paired Portal", async () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-lanes-"));
    const ctx = await connectTestMcp({ homeDir, pairedNodeId: "fixture", relayOrigin: "https://relay.hansonhub.dev" });
    try {
      for (const name of ["read_daemon_logs", "list_profiles", "session_status"]) {
        const result = JSON.parse(firstText(await ctx.client.callTool({ name,
          arguments: name === "session_status" ? { profileId: "work" } : {} })));
        expect(result.connection).toMatchObject({ lane: "production", relayHost: "relay.hansonhub.dev",
          portalOrigin: "https://hansonhub.dev", negotiatedRelayCapabilities: [], relayCompatibility: "json_fallback" });
        expect(result.connection.daemonVersion).toBeTruthy();
        expect(result.connection.capabilitySkew).toContain("binary_deflate_v1");
        if (name === "session_status") expect(new URL(result.takeoverUrl).origin).toBe("https://hansonhub.dev");
      }
    } finally {
      await ctx.close();
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test("paired recovery routes a disconnected vault and profile review to the right device", async () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-recovery-"));
    const ctx = await connectTestMcp({ homeDir, pairedNodeId: "node-2",
      getVaultHealth: () => [{ id: "bitwarden", label: "Bitwarden", installed: true, configured: true,
        state: "needs_setup", verification: "disconnected", diagnostic: "runtime_error" }],
    });
    try {
      const unscoped = JSON.parse(firstText(await ctx.client.callTool({
        name: "session_status", arguments: { profileId: "work" },
      })));
      expect(unscoped.vaultAccess).toBeUndefined();
      expect(unscoped.vaultRecovery).toBeUndefined();
      expect(unscoped.portalUrl).toBeUndefined();
      for (const name of ["list_vault_accounts", "session_status"]) {
        const payload = JSON.parse(firstText(await ctx.client.callTool({ name, arguments: {
          ...(name === "session_status" ? { profileId: "work" } : { profile: "work" }), origin: "https://example.com",
        } })));
        expect(new URL(payload.portalUrl).origin).toBe("https://beta.hansonhub.dev");
        expect(new URL(payload.portalUrl).searchParams.get("focus")).toBe("vault:node-2:bitwarden");
        expect(payload.vaultRecovery[0].reason).toBe("runtime_error");
        if (name === "session_status") expect(new URL(payload.takeoverUrl).searchParams.get("focus")).toBe("profile:node-2::work");
      }
    } finally {
      await ctx.close();
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test("restart blockers point to profile review and approval links target the challenge", async () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-mode-"));
    let blocked = true;
    let nudges = 0;
    const ctx = await connectTestMcp({ homeDir, pairedNodeId: "node-2", onPendingRequestCreated: () => nudges++, browserOverrides: {
      restartProfileForClient: async () => {
        if (blocked) throw new HansonError("TAB_OWNERSHIP_VIOLATION", "Tabs in use", {
          blockingTabCount: 1, blockingTabs: [{ category: "another_client" }],
        });
        throw new HansonError("APPROVAL_REQUIRED", "Review", { challengeId: "change-mode" });
      },
    } });
    try {
      const restart = async () => JSON.parse(firstText(await ctx.client.callTool({
        name: "restart_profile", arguments: { profileId: "work", mode: "headed" },
      })));
      const conflict = await restart();
      expect(conflict.details.blockingTabs).toEqual([{ category: "another_client" }]);
      expect(conflict.retry).toBe(false);
      expect(conflict.takeoverUrl).toBeUndefined();
      expect(new URL(conflict.portalUrl).searchParams.get("focus")).toBe("profile:node-2::work");
      expect(nudges).toBe(0);
      blocked = false;
      expect(new URL((await restart()).portalUrl).searchParams.get("focus")).toBe("challenge:change-mode");
      expect(nudges).toBe(1);
    } finally {
      await ctx.close();
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test("session_status passes takeoverHandoffId into observed takeoverUrl", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "hh-mcp-status-"));
    const ctx = await connectTestMcp({
      homeDir: tmpHome,
      browserOverrides: {
        sessionStatus: async () => ({
          profileId: "work",
          browserRunning: true,
          attached: true,
          activeUrl: "https://example.com/login",
          activeOrigin: "https://example.com",
          status: "needs_reauth",
          operatorMessage: "Sign in required",
          takeoverHandoffId: "ho_status_123",
        }),
      },
    });
    try {
      const res = await ctx.client.callTool({
        name: "session_status",
        arguments: { profileId: "work", origin: "https://example.com" },
      });
      const payload = JSON.parse(firstText(res));
      expect(payload.takeoverHandoffId).toBe("ho_status_123");
      expect(payload.takeoverUrl).toContain("ho_status_123");
    } finally {
      await ctx.close();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  test("interact allows selector-optional press without ref/selector", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "hh-mcp-press-"));
    const seenActions: Array<{ type: string; selector: string; key?: string }> = [];
    const ctx = await connectTestMcp({
      homeDir: tmpHome,
      browserOverrides: {
        interact: async (_c, _p, action) => {
          seenActions.push({ type: action.type, selector: action.selector, key: action.key });
          return {
            executed: true,
            status: "executed",
            url: "https://example.com",
            origin: "https://example.com",
            reasonCode: "OK",
            message: "Pressed key 'Escape'",
          };
        },
      },
    });
    try {
      const res = await ctx.client.callTool({
        name: "interact",
        arguments: { profileId: "work", type: "press", key: "Escape" },
      });
      expect(res.isError).not.toBe(true);
      expect(seenActions).toEqual([{ type: "press", selector: "", key: "Escape" }]);
    } finally {
      await ctx.close();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  test("interact emits exact popup takeoverUrl and paused session_status reuses active handoff ID", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "hh-mcp-popup-handoff-"));
    const oldHandoffId = crypto.randomUUID();
    const handoffId = crypto.randomUUID();
    let testClientId = "";
    const ctx = await connectTestMcp({
      homeDir: tmpHome,
      pairedNodeId: "mac-studio",
      browserOverrides: {
        listAuthChallenges: () => [
          {
            id: oldHandoffId,
            kind: "takeover_handoff",
            status: "pending",
            profileId: "work",
            clientId: testClientId,
            origin: "https://older.example.com",
          },
          {
            id: handoffId,
            kind: "takeover_handoff",
            status: "pending",
            profileId: "work",
            clientId: testClientId,
            origin: "https://accounts.google.com",
          },
        ],
        interact: async () => ({
          executed: true,
          status: "executed",
          url: "https://example.com",
          origin: "https://example.com",
          reasonCode: "OK",
          message: "Clicked sign in",
          takeoverHandoffId: handoffId,
          openPopups: [{ index: 0, url: "https://accounts.google.com", origin: "https://accounts.google.com", title: "Sign in" }],
        }),
      },
    });
    testClientId = ctx.clientId;
    try {
      let paused = false;
      let pausedOrigin = "https://accounts.google.com";
      (ctx.store as { recovery?: { state: () => { paused: boolean; pending: null; origin: string; pausedAt: string }; advisory: () => null } }).recovery = {
        state: () => ({ paused, pending: null, origin: pausedOrigin, pausedAt: new Date().toISOString() }),
        advisory: () => null,
      };
      const interactRes = await ctx.client.callTool({
        name: "interact",
        arguments: { profileId: "work", type: "click", selector: "#google-login" },
      });
      const interactPayload = JSON.parse(firstText(interactRes));
      expect(interactPayload.takeoverHandoffId).toBe(handoffId);
      expect(new URL(interactPayload.takeoverUrl).searchParams.get("focus"))
        .toBe(`takeover:${JSON.stringify(["mac-studio", "work", handoffId])}`);

      paused = true;
      const pausedRes = await ctx.client.callTool({
        name: "session_status",
        arguments: { profileId: "work" },
      });
      const pausedPayload = JSON.parse(firstText(pausedRes));
      expect(pausedPayload.status).toBe("waiting_for_login");
      expect(pausedPayload.takeoverHandoffId).toBe(handoffId);
      expect(new URL(pausedPayload.takeoverUrl).searchParams.get("focus"))
        .toBe(`takeover:${JSON.stringify(["mac-studio", "work", handoffId])}`);

      // When paused on a different origin than any existing handoff, never link to a mismatched tab handoff.
      pausedOrigin = "https://other-site.example.com";
      const mismatchRes = await ctx.client.callTool({
        name: "session_status",
        arguments: { profileId: "work" },
      });
      const mismatchPayload = JSON.parse(firstText(mismatchRes));
      expect(mismatchPayload.takeoverHandoffId).toBeUndefined();
      expect(new URL(mismatchPayload.takeoverUrl).searchParams.get("focus")).toBe("takeover:mac-studio::work");
    } finally {
      await ctx.close();
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});
