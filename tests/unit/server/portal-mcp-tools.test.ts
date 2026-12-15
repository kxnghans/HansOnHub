import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { PolicyEvaluator } from "../../../src/core/policy.ts";
import { SqliteStateStore } from "../../../src/core/store.ts";
import { DaemonServer } from "../../../src/server/index.ts";
import { FakeBrowserRuntime } from "./fakes.ts";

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

describe("Control Portal MCP tools (node_diagnostics, request_setting_change, readOnlyHint)", () => {
  let homeDir: string;
  let store: SqliteStateStore;
  let policy: PolicyEvaluator;
  let browser: FakeBrowserRuntime;
  let daemon: DaemonServer;
  let mcpUrl: URL;
  let baseUrl: string;

  beforeEach(async () => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-portal-mcp-"));
    store = new SqliteStateStore(":memory:");
    policy = new PolicyEvaluator(store);
    browser = new FakeBrowserRuntime(store, policy);
    daemon = new DaemonServer({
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
    baseUrl = `http://127.0.0.1:${daemon.port}`;
    mcpUrl = new URL(`${baseUrl}/mcp`);
  });

  afterEach(async () => {
    await daemon.stop();
    store.close();
    if (fs.existsSync(homeDir)) {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });

  it("exposes readOnlyHint on read-only tools, scopes node_diagnostics safely, and requires human approval for setting proposals", async () => {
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
      const listed = await client.listTools();
      const byName = new Map(listed.tools.map((tool) => [tool.name, tool]));
      expect(byName.get("list_profiles")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("session_status")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("read_page")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("screenshot")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("node_diagnostics")?.annotations?.readOnlyHint).toBe(true);
      expect(byName.get("navigate")?.annotations?.readOnlyHint).toBeUndefined();
      expect(byName.get("request_setting_change")?.annotations?.readOnlyHint).toBeUndefined();

      const policyProposalRes = await client.callTool({
        name: "request_policy_change",
        arguments: {
          profileId: "work",
          origin: "https://github.com",
          requestedTier: "auto",
          reason: "Open PR",
        },
      });
      const policyProposal = extractFirstTextJson(policyProposalRes);
      expect(policyProposal.approvalUrl).toBe("https://hansonhub.dev/portal/");

      // Proposing telemetry_enabled=true must NOT enable telemetry before approval.
      const settingRes = await client.callTool({
        name: "request_setting_change",
        arguments: {
          setting: "telemetry_enabled",
          requestedValue: true,
          reason: "Enable opt-in health telemetry",
        },
      });
      expect(settingRes.isError).toBeFalsy();
      const settingProposal = extractFirstTextJson(settingRes);
      expect(settingProposal.status).toBe("pending");
      expect(settingProposal.approvalUrl).toBe("https://hansonhub.dev/portal/");
      expect(store.getSettings().telemetryEnabled).toBe(false);

      // Proposing autoLaunch without profileId must fail cleanly with VALIDATION_ERROR.
      const badAutoLaunch = await client.callTool({
        name: "request_setting_change",
        arguments: {
          setting: "autoLaunch",
          requestedValue: true,
          reason: "Auto launch on wake",
        },
      });
      expect(badAutoLaunch.isError).toBe(true);
      expect(extractFirstTextJson(badAutoLaunch).code).toBe("VALIDATION_ERROR");

      // Proposing autoLaunch=true for "work" creates a pending request without changing profile yet.
      const autoLaunchRes = await client.callTool({
        name: "request_setting_change",
        arguments: {
          setting: "autoLaunch",
          profileId: "work",
          requestedValue: true,
          reason: "Keep work profile ready",
        },
      });
      const autoLaunchProposal = extractFirstTextJson(autoLaunchRes);
      expect(store.getProfile("work")?.autoLaunch).toBe(false);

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
      expect((diag.node as { nodeId: string | null }).nodeId).toBe("node-diag-1");
      expect((diag.profiles as Array<{ profileId: string }>).map((p) => p.profileId)).toEqual(["work"]);
      expect((diag.cascadeRules as Array<{ id: string }>).map((r) => r.id)).toEqual(["cas_lock_1"]);
      const pending = diag.pendingProposals as {
        policyChanges: unknown[];
        settingChanges: unknown[];
      };
      expect(pending.policyChanges).toHaveLength(1);
      expect(pending.settingChanges).toHaveLength(2);

      // Approve telemetry_enabled and deny autoLaunch out-of-band via Admin API.
      const approveRes = await fetch(
        `${baseUrl}/api/setting-proposals/${String(settingProposal.proposalId)}/approve`,
        {
          method: "POST",
          headers: { "X-HansonHub-Admin-Token": daemon.adminToken },
        }
      );
      expect(approveRes.status).toBe(200);
      expect(store.getSettings().telemetryEnabled).toBe(true);

      const denyRes = await fetch(
        `${baseUrl}/api/setting-proposals/${String(autoLaunchProposal.proposalId)}/deny`,
        {
          method: "POST",
          headers: { "X-HansonHub-Admin-Token": daemon.adminToken },
        }
      );
      expect(denyRes.status).toBe(200);
      expect(store.getProfile("work")?.autoLaunch).toBe(false);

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
  });
});
