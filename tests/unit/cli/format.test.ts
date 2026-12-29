import { describe, expect, test } from "bun:test";
import {
  REDACTED_TOKEN_PLACEHOLDER,
  buildOnboardingConfig,
  formatApproval,
  formatApprovals,
  formatClients,
  formatCreatedClient,
  formatPolicies,
  formatProfileStatus,
  formatProfiles,
  formatStatus,
  formatUpSummary,
} from "../../../src/cli/format";
import { CLIENT_ID_PLACEHOLDER, resolveCliInvocation } from "../../../src/contracts/onboarding";
import type {
  ClientRecord,
  DaemonStatusResponse,
  OriginPolicyRecord,
  ProfileRecord,
  WriteApprovalRecord,
} from "../../../src/contracts/types";

describe("CLI formatters", () => {
  const sampleStatus: DaemonStatusResponse = {
    ok: true,
    version: "0.1.0",
    pid: 4242,
    host: "127.0.0.1",
    port: 4321,
    startedAt: "2026-01-01T00:00:00.000Z",
    uptimeSeconds: 3665,
    rssBytes: 64 * 1024 * 1024,
    browserDiscovery: {
      executablePath: "C:\\Chrome\\chrome.exe",
      kind: "chrome",
      version: null,
    },
    profilesCount: 2,
    activeBrowsersCount: 1,
    clientsCount: 1,
    activePoliciesCount: 3,
    pendingApprovalsCount: 1,
  };

  test("status reports paired lane and observed fallback independently of the daemon version", () => {
    const relay = { enabled: true, state: "connected" as const, relayOrigin: "https://relay.hansonhub.dev",
      nodeId: null, remoteMcpUrl: null, lastError: null, lastConnectedAt: null, negotiatedRelayCapabilities: [] };
    const status = { ...sampleStatus, version: "0.1.0-beta.21", relay };
    expect(formatStatus(status)).toContain("production (relay.hansonhub.dev)");
    expect(formatStatus(status)).toContain("did not confirm binary_deflate_v1");
    const beta = { ...status, relay: { ...relay, relayOrigin: "https://beta-relay.hansonhub.dev",
      negotiatedRelayCapabilities: ["binary_deflate_v1" as const] } };
    expect(JSON.parse(formatStatus(beta, true)).connection).toMatchObject({
      lane: "beta", portalOrigin: "https://beta.hansonhub.dev", relayCompatibility: "binary_enabled",
    });
    expect(formatStatus({ ...status, relay: { ...relay, negotiatedRelayCapabilities: undefined } })).toContain("unconfirmed");
  });

  const sampleProfile: ProfileRecord = {
    id: "default",
    name: "Default Guest",
    userDataDir: "/tmp/hanson/profiles/default",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };

  const sampleClient: ClientRecord = {
    id: "cli_1",
    name: "Codex",
    tokenPrefix: "hsn_1234",
    createdAt: "2026-01-01T00:00:00.000Z",
    revokedAt: null,
  };

  const samplePolicy: OriginPolicyRecord = {
    id: "pol_1",
    clientId: "cli_1",
    profileId: "default",
    origin: "https://portal.example.com",
    readAllowed: true,
    interactMode: "approve",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    expiresAt: null,
    revokedAt: null,
  };

  const sampleApproval: WriteApprovalRecord = {
    id: "apr_1",
    clientId: "cli_1",
    profileId: "default",
    origin: "https://portal.example.com",
    actionType: "click",
    targetSummary: "#approve-export-btn",
    targetHash: "abc123",
    status: "pending",
    createdAt: "2026-01-01T00:00:00.000Z",
    expiresAt: "2026-01-01T00:05:00.000Z",
    decidedAt: null,
    consumedAt: null,
  };

  test("formats status, profiles, policies, and approvals in human and JSON modes", () => {
    const humanStatus = formatStatus(sampleStatus, false);
    expect(humanStatus).toContain("RUNNING");
    expect(humanStatus).toContain("127.0.0.1:4321");
    expect(humanStatus).toContain("1h 1m 5s");
    expect(humanStatus).toContain("64.0 MB RSS");
    expect(JSON.parse(formatStatus(sampleStatus, true))).toEqual(sampleStatus);

    expect(formatProfiles([], false)).toContain("No profiles configured");
    expect(formatProfiles([sampleProfile], false)).toContain("default (Default Guest)");
    expect(formatProfileStatus("default", { running: false, attached: false, runtime: null })).toContain(
      'Profile "default": stopped'
    );

    expect(formatPolicies([], false)).toContain("default-deny");
    expect(formatPolicies([samplePolicy], false)).toContain("interact=approve");

    expect(formatApprovals([], false)).toContain("No write approvals");
    expect(formatApprovals([sampleApproval], false)).toContain("apr_1 [pending]");
    expect(formatApproval(sampleApproval, false)).toContain("#approve-export-btn");
  });

  test("never leaks raw tokens in client lists or default onboarding config, and renders one-time tokens explicitly", () => {
    const listOutput = formatClients([sampleClient], false);
    expect(listOutput).toContain("cli_1");
    expect(listOutput).toContain("hsn_1234...");

    const defaultOnboarding = buildOnboardingConfig({ port: 4321, clientId: "cli_1" });
    expect(defaultOnboarding.mcpHttpUrl).toBe("http://127.0.0.1:4321/mcp");
    expect(defaultOnboarding.snippets.streamableHttpJson).toContain(REDACTED_TOKEN_PLACEHOLDER);
    expect(defaultOnboarding.snippets.stdioJson).toContain("cli_1");

    const oneTimeSecret = "hsn_1234_once_only_value";
    const createdOutput = formatCreatedClient({ client: sampleClient, token: oneTimeSecret }, false);
    expect(createdOutput).toContain("shown ONCE");
    expect(createdOutput).toContain(oneTimeSecret);

    const upWithToken = formatUpSummary({
      port: 4321,
      profileId: "default",
      client: sampleClient,
      oneTimeToken: oneTimeSecret,
    });
    expect(upWithToken).toContain("http://127.0.0.1:4321/");
    expect(upWithToken).toContain(oneTimeSecret);

    const upWithoutToken = formatUpSummary({
      port: 4321,
      profileId: "default",
      client: sampleClient,
    });
    expect(upWithoutToken).toContain(REDACTED_TOKEN_PLACEHOLDER);
    expect(upWithoutToken).toContain(CLIENT_ID_PLACEHOLDER);
    expect(upWithoutToken).not.toContain(oneTimeSecret);
  });

  test("resolves source checkout, compiled binary, and installed CLI onboarding invocations", () => {
    const sourceInv = resolveCliInvocation({
      execPath: "C:\\Users\\dev\\.bun\\bin\\bun.exe",
      argv1: "C:\\repo\\HansOnHub\\src\\cli\\index.ts",
      fileExists: () => true,
    });
    expect(sourceInv.mode).toBe("source_checkout");
    expect(sourceInv.command).toBe("bun");
    expect(sourceInv.baseArgs[0]).toBe("run");

    const compiledInv = resolveCliInvocation({
      execPath: "/usr/local/bin/hansonhub",
      argv1: "/usr/local/bin/hansonhub",
      fileExists: () => true,
    });
    expect(compiledInv.mode).toBe("compiled_binary");
    expect(compiledInv.command).toBe("/usr/local/bin/hansonhub");
    expect(compiledInv.baseArgs).toEqual([]);

    const cached = resolveCliInvocation({
      execPath: "C:/bun/bun.exe",
      argv1: "C:/npm/_npx/foo/node_modules/@hansonhub/cli/dist/cli.js",
    });
    expect(cached.command).toBe("npx");
    expect(cached.baseArgs[0]).toBe("--yes");
    expect(cached.baseArgs[1]).toMatch(/^@hansonhub\/cli@\d+\./);

    const installedInv = resolveCliInvocation({
      execPath: "/usr/bin/bun",
      argv1: null,
      fileExists: () => false,
    });
    expect(installedInv.mode).toBe("installed_cli");
    expect(installedInv.command).toBe("hansonhub");

    const onboarding = buildOnboardingConfig({
      port: 4321,
      clientId: "cli_abc",
      cliInvocation: sourceInv,
    });
    expect(onboarding.stdioConfig.mode).toBe("source_checkout");
    expect(onboarding.stdioConfig.command).toBe("bun");
    expect(onboarding.stdioConfig.args).toContain("mcp");
    expect(onboarding.stdioConfig.args).toContain("cli_abc");
    expect(onboarding.guidance.token).toContain(REDACTED_TOKEN_PLACEHOLDER);
    expect(onboarding.guidance.clientId).toContain(CLIENT_ID_PLACEHOLDER);
  });
});
