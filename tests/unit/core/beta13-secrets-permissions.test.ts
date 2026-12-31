import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "playwright-core";
import {
  applyPermissionsPreset,
  controlsSchema,
  defaults,
  derivePermissionsPreset,
  normalizeAutoLaunchBrowser,
  resolveControls,
  syncPermissionsPreset,
  type Controls,
  type IBrowserRuntime,
} from "../../../src/contracts";
import { PolicyEvaluator } from "../../../src/core/policy";
import { SqliteStateStore } from "../../../src/core/store";
import { resolveViewportSpec, setPageViewport } from "../../../src/browser/page-ops";
import {
  applyInfisicalScopeToSource,
  buildVaultSubprocessEnv,
  buildVaultTotpProvider,
  detectInstalledVaultProviders,
  listVaultAccounts,
  readCredentialWithStatus,
  resolveVaultBindingByHandle,
} from "../../../src/browser/credential-provider";
import {
  SignInChallengeRegistry,
  SignInCircuitBreaker,
  classifyQrPayload,
  executeHeuristicInsertSecret,
  executeHeuristicSignIn,
  executeHeuristicSubmitOtp,
} from "../../../src/browser/local-login";
import { createAdminApiHandler } from "../../../src/server/admin-api";
import { createMcpServerForClient } from "../../../src/server/mcp-tools";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("beta.13 built-in set_viewport validation, presets, and always-allowed execution", () => {
  test("resolves mobile, tablet, desktop, and reset presets accurately", () => {
    expect(resolveViewportSpec({ preset: "mobile" })).toEqual({
      width: 390,
      height: 844,
      preset: "mobile",
      is_mobile: true,
      device_scale_factor: 2,
      reset: false,
    });
    expect(resolveViewportSpec({ preset: "tablet" })).toEqual({
      width: 768,
      height: 1024,
      preset: "tablet",
      is_mobile: true,
      device_scale_factor: 2,
      reset: false,
    });
    expect(resolveViewportSpec({ preset: "desktop" })).toEqual({
      width: 1440,
      height: 900,
      preset: "desktop",
      is_mobile: false,
      device_scale_factor: 1,
      reset: false,
    });
    expect(resolveViewportSpec({ preset: "reset" })).toEqual({
      width: 1280,
      height: 800,
      preset: "reset",
      is_mobile: false,
      device_scale_factor: 1,
      reset: true,
    });
  });

  test("validates custom width (240..3840) and height (240..2160) bounds", () => {
    expect(resolveViewportSpec({ width: 240, height: 240 })).toMatchObject({
      width: 240,
      height: 240,
      preset: null,
      is_mobile: false,
      device_scale_factor: 1,
    });
    expect(resolveViewportSpec({ width: 3840, height: 2160, is_mobile: false, device_scale_factor: 2 })).toMatchObject({
      width: 3840,
      height: 2160,
      device_scale_factor: 2,
    });
    expect(() => resolveViewportSpec({ width: 239, height: 800 })).toThrow();
    expect(() => resolveViewportSpec({ width: 3841, height: 800 })).toThrow();
    expect(() => resolveViewportSpec({ width: 1280, height: 239 })).toThrow();
    expect(() => resolveViewportSpec({ width: 1280, height: 2161 })).toThrow();
    expect(() => resolveViewportSpec({})).toThrow();
  });

  test("applies viewport size and CDP device metrics override via setPageViewport", async () => {
    const calls: string[] = [];
    const mockPage = {
      evaluate: async () => null,
      setViewportSize: async (size: { width: number; height: number }) => {
        calls.push(`viewport:${size.width}x${size.height}`);
      },
      context: () => ({
        newCDPSession: async () => ({
          send: async (method: string, params?: Record<string, unknown>) => {
            calls.push(`cdp:${method}:${JSON.stringify(params ?? {})}`);
          },
          detach: async () => {
            calls.push("cdp:detach");
          },
        }),
      }),
    } as unknown as Page;

    const tab = { profileId: "work", page: mockPage } as never;
    const mobileRes = await setPageViewport({
      tab,
      options: { preset: "mobile" },
    });
    expect(mobileRes.profile).toBe("work");
    expect(mobileRes.width).toBe(390);
    expect(mobileRes.is_mobile).toBe(true);
    expect(calls[0]).toBe("viewport:390x844");
    expect(calls[1]).toContain("Emulation.setDeviceMetricsOverride");

    calls.length = 0;
    const resetRes = await setPageViewport({
      tab,
      options: { preset: "reset" },
    });
    expect(resetRes.reset).toBe(true);
    expect(calls[0]).toContain("Emulation.clearDeviceMetricsOverride");
  });

  test("set_viewport MCP tool is always exposed and executable even when write/files/advanced are disabled", async () => {
    const dir = makeTempDir("hansonhub-b13-vp-");
    const store = new SqliteStateStore(path.join(dir, "hub.sqlite"));
    const policy = new PolicyEvaluator(store);

    const profile = store.createProfile({ id: "work", name: "Work", userDataDir: path.join(dir, "work") });
    const created = store.createClient("Agent");
    // Lock down write/files/submitAndDelete — set_viewport must still work!
    const { revision, controls } = store.controls.read();
    store.controls.save(revision, {
      ...controls,
      hub: { ...controls.hub, write: false, files: false, submitAndDelete: false },
      advanced: [],
    });

    const viewportCalls: Array<{ profileId: string; preset?: string }> = [];
    const mockBrowser = {
      listActiveProfileIds: async () => [profile.id],
      getProfileRuntimeStatus: async () => ({ running: true, attached: true, runtime: null }),
      setViewport: async (_cid: string, pid: string, opts: { preset?: string }) => {
        viewportCalls.push({ profileId: pid, preset: opts.preset });
        return { profile: pid, width: 390, height: 844, preset: "mobile" as const, is_mobile: true, device_scale_factor: 2, reset: false };
      },
    } as unknown as IBrowserRuntime;

    const server = createMcpServerForClient({
      clientId: created.client.id,
      store,
      policy,
      browser: mockBrowser,
      homeDir: dir,
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const mcpClient = new Client({ name: "test-client", version: "1.0.0" });
    await Promise.all([server.connect(serverTransport), mcpClient.connect(clientTransport)]);

    try {
      const tools = await mcpClient.listTools();
      expect(tools.tools.some((t) => t.name === "set_viewport")).toBe(true);
      const res = await mcpClient.callTool({
        name: "set_viewport",
        arguments: { profile: "work", preset: "mobile" },
      });
      expect(res.isError).toBeFalsy();
      expect(viewportCalls).toEqual([{ profileId: "work", preset: "mobile" }]);
    } finally {
      await mcpClient.close();
      store.close();
    }
  });
});

describe("beta.13 permissionsPreset, runtime isolation, and 3-state controls", () => {
  test("defaults to permissionsPreset=ask, agentSecretsSignIn=ask, autoLaunchBrowser=allow", () => {
    expect(defaults.permissionsPreset).toBe("ask");
    expect(defaults.agentSecretsSignIn).toBe("ask");
    expect(defaults.autoLaunchBrowser).toBe("allow");
    expect(defaults.autoLaunch).toBe(true);
  });

  test("normalizes legacy boolean autoLaunch and 3-state autoLaunchBrowser accurately", () => {
    expect(normalizeAutoLaunchBrowser(true)).toBe("allow");
    expect(normalizeAutoLaunchBrowser(false)).toBe("block");
    expect(normalizeAutoLaunchBrowser("ask")).toBe("ask");
    expect(normalizeAutoLaunchBrowser("allow")).toBe("allow");
    expect(normalizeAutoLaunchBrowser("block")).toBe("block");

    const parsed = controlsSchema.parse({
      hub: { autoLaunchBrowser: false, agentSecretsSignIn: "allow", permissionsPreset: "allow" },
      node: { autoLaunchBrowser: "ask" },
      profiles: { work: { autoLaunch: true } },
    });
    expect(parsed.hub.autoLaunchBrowser).toBe("block");
    expect(parsed.node.autoLaunchBrowser).toBe("ask");

    const resolvedWork = resolveControls(parsed, { profileId: "work" });
    expect(resolvedWork.autoLaunchBrowser).toBe("allow");
    expect(resolvedWork.autoLaunch).toBe(true);

    const resolvedOther = resolveControls(parsed, { profileId: "other" });
    expect(resolvedOther.autoLaunchBrowser).toBe("ask");
    expect(resolvedOther.autoLaunch).toBe(false);
  });

  test("derives permissionsPreset across all 7 controls and flips to custom on any divergence while isolating runtime controls", () => {
    const baseRuntime = {
      autoLaunchBrowser: "ask" as const,
      runInBackground: "off" as const,
      keepAwake: "always" as const,
    };

    const blocked = applyPermissionsPreset(baseRuntime, "block");
    expect(blocked.permissionsPreset).toBe("block");
    expect(blocked.strictMode).toBe(true);
    expect(blocked.read).toBe(true);
    expect(blocked.write).toBe(false);
    expect(blocked.files).toBe(false);
    expect(blocked.submitAndDelete).toBe(false);
    expect(blocked.allowAgentsToAddSites).toBe(false);
    expect(blocked.agentSecretsSignIn).toBe("block");
    // Runtime controls must NEVER be flipped by permission presets
    expect(blocked.autoLaunchBrowser).toBe("ask");
    expect(blocked.runInBackground).toBe("off");
    expect(blocked.keepAwake).toBe("always");

    const allowed = applyPermissionsPreset(baseRuntime, "allow");
    expect(allowed.permissionsPreset).toBe("allow");
    expect(allowed.files).toBe(true);
    expect(allowed.submitAndDelete).toBe(true);
    expect(allowed.agentSecretsSignIn).toBe("allow");
    expect(allowed.autoLaunchBrowser).toBe("ask");
    expect(allowed.runInBackground).toBe("off");
    expect(allowed.keepAwake).toBe("always");

    // Changing any of the 7 permission controls from 'ask' yields 'custom'
    expect(derivePermissionsPreset({ ...defaults })).toBe("ask");
    expect(derivePermissionsPreset({ ...defaults, files: true })).toBe("custom");
    expect(derivePermissionsPreset({ ...defaults, agentSecretsSignIn: "block" })).toBe("custom");
    expect(derivePermissionsPreset({ ...defaults, submitDelete: true, submitAndDelete: true })).toBe("custom");

    // Changing runtime controls NEVER changes permissionsPreset
    const synced = syncPermissionsPreset({
      ...defaults,
      autoLaunchBrowser: "block",
      autoLaunch: false,
      runInBackground: "on",
      keepAwake: "always",
    });
    expect(synced.permissionsPreset).toBe("ask");
  });

  test("inherits agentSecretsSignIn across Global -> Device -> Profile -> Site / Client (deny-wins)", () => {
    const c: Controls = {
      hub: { agentSecretsSignIn: "block" },
      node: { agentSecretsSignIn: "ask" },
      profiles: { work: { agentSecretsSignIn: "allow" } },
      sites: { "https://bank.example": { agentSecretsSignIn: "block" } },
      clients: { "agent-trusted": { agentSecretsSignIn: "ask" } },
      advanced: [],
      grants: [],
    };

    expect(resolveControls(c).agentSecretsSignIn).toBe("ask"); // node overrides hub
    expect(resolveControls(c, { profileId: "work" }).agentSecretsSignIn).toBe("allow");
    expect(
      resolveControls(c, { profileId: "work", origin: "https://bank.example" }).agentSecretsSignIn,
    ).toBe("block");
    // Deny-wins sibling precedence: site "block" beats client "ask"
    expect(
      resolveControls(c, {
        profileId: "work",
        origin: "https://bank.example",
        clientId: "agent-trusted",
      }).agentSecretsSignIn,
    ).toBe("block");
    // When site does not override, client "ask" narrows profile "allow"
    expect(
      resolveControls(c, {
        profileId: "work",
        origin: "https://other.example",
        clientId: "agent-trusted",
      }).agentSecretsSignIn,
    ).toBe("ask");
  });

  test("PolicyEvaluator.evaluateAgentSecretsSignIn enforces 4-tier controls and protects protected profiles", () => {
    const dir = makeTempDir("hansonhub-b13-pol-");
    const store = new SqliteStateStore(path.join(dir, "hub.sqlite"));
    const policy = new PolicyEvaluator(store);
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: path.join(dir, "work") });
      store.createProfile({
        id: "vault",
        name: "Vault",
        userDataDir: path.join(dir, "vault"),
        isProtected: true,
      });
      const client = store.createClient("Agent").client;

      // Default is ask
      expect(policy.evaluateAgentSecretsSignIn(client.id, "work", "https://app.example").mode).toBe("ask");
      // Protected profile is always blocked
      const prot = policy.evaluateAgentSecretsSignIn(client.id, "vault", "https://app.example");
      expect(prot.mode).toBe("block");
      expect(prot.reasonCode).toBe("PROFILE_PROTECTED");

      // Site-level allow overrides hub ask
      store.controls.overrideSite("https://app.example", { agentSecretsSignIn: "allow" });
      expect(policy.evaluateAgentSecretsSignIn(client.id, "work", "https://app.example").mode).toBe("allow");

      // Client-level block overrides site allow
      store.controls.overrideClient(client.id, { agentSecretsSignIn: "block" });
      expect(policy.evaluateAgentSecretsSignIn(client.id, "work", "https://app.example").mode).toBe("block");
    } finally {
      store.close();
    }
  });
});

describe("beta.13 origin-bound agent secrets, vault descriptors, circuit breaker, and challenge hard-termination", () => {
  test("listVaultAccounts returns ONLY non-secret descriptors and scopes Infisical strictly to project/folder", () => {
    const dir = makeTempDir("hansonhub-b13-vault-");
    const fakeOp = path.join(dir, "op");
    const fakeInfisical = path.join(dir, "infisical");
    fs.writeFileSync(fakeOp, "#!/bin/sh\necho secret\n");
    fs.writeFileSync(fakeInfisical, "#!/bin/sh\necho secret\n");

    const cfg = {
      providers: {
        onepass: { kind: "cli", executable: fakeOp, args: ["read", "$key"], checks: [], valuePath: [] },
        infisical_unscoped: { kind: "cli", executable: fakeInfisical, args: ["secrets", "get", "$key"], checks: [], valuePath: [] },
        infisical_scoped: {
          kind: "cli",
          executable: fakeInfisical,
          args: ["secrets", "get", "$key", "--projectId", "11111111-1111-4111-8111-111111111111", "--path", "/hansonhub"],
          checks: [],
          valuePath: [],
        },
      },
      logins: [
        {
          flow: "heuristic",
          profile: "work",
          origin: "https://app.example",
          handle: "work-main",
          label: "Work Account",
          provider: "onepass",
          username: "alice@example.com",
          passwordKey: "op://Vault/App/password-super-secret",
          totpKey: "op://Vault/App/totp-seed-secret",
        },
        {
          flow: "heuristic",
          profile: "work",
          origin: "https://other.example",
          handle: "other-site",
          provider: "onepass",
          username: "bob@other.example",
          passwordKey: "op://Vault/Other/password",
        },
      ],
      secrets: [
        {
          profile: "work",
          origin: "https://app.example",
          handle: "unscoped-infisical-key",
          provider: "infisical_unscoped",
          secretKey: "FLAT_UNSCOPED_KEY",
        },
        {
          profile: "work",
          origin: "https://app.example",
          handle: "scoped-api-key",
          label: "App API Key",
          provider: "infisical_scoped",
          secretKey: "SCOPED_API_KEY",
        },
      ],
    };
    fs.writeFileSync(path.join(dir, "credential-providers.json"), JSON.stringify(cfg));

    const accounts = listVaultAccounts(dir, "work", "https://app.example");
    expect(accounts).toHaveLength(2);
    expect(accounts).toEqual([
      {
        account_handle: "work-main",
        vault: "onepass",
        label: "Work Account",
        username: "alice@example.com",
        origin: "https://app.example",
        kind: "login",
      },
      {
        account_handle: "scoped-api-key",
        vault: "infisical_scoped",
        label: "App API Key",
        username: null,
        origin: "https://app.example",
        kind: "secret",
      },
    ]);
    // Never leaks passwordKey, totpKey, or secretKey
    const serialized = JSON.stringify(accounts);
    expect(serialized).not.toContain("password-super-secret");
    expect(serialized).not.toContain("totp-seed-secret");
    expect(serialized).not.toContain("SCOPED_API_KEY");
    // Unscoped Infisical key is excluded
    expect(serialized).not.toContain("unscoped-infisical-key");
    // Other origin is excluded
    expect(serialized).not.toContain("other-site");

    // Cross-origin handle lookup fails closed
    expect(resolveVaultBindingByHandle(dir, "work", "https://evil.example", "work-main", "login")).toBeNull();
  });

  test("classifies QR payloads as vetted vs unvetted with destination_host visible and never blocks unvetted URLs", () => {
    const vettedSameSite = classifyQrPayload("https://app.example/qr?id=123", "https://app.example");
    expect(vettedSameSite).toEqual({
      qr_kind: "url",
      qr_payload_url: "https://app.example/qr?id=123",
      qr_trust: "vetted",
      destination_host: "app.example",
    });

    const vettedSubdomain = classifyQrPayload("https://auth.app.example/qr?id=123", "https://app.example");
    expect(vettedSubdomain.qr_trust).toBe("vetted");

    // Deep subdomains, non-default ports, HTTP destinations, and third-party tenants stay visibly unvetted.
    expect(classifyQrPayload("https://deep.auth.app.example/qr?id=123", "https://app.example").qr_trust).toBe("unvetted");
    expect(classifyQrPayload("https://app.example:8443/qr?id=123", "https://app.example").qr_trust).toBe("unvetted");
    const httpUnvetted = classifyQrPayload("http://app.example/qr?id=123", "https://app.example");
    expect(httpUnvetted.qr_trust).toBe("unvetted");

    const thirdPartyTenant = classifyQrPayload("https://evil.okta.com/qr?id=123", "https://app.example");
    expect(thirdPartyTenant.qr_trust).toBe("unvetted");

    const unvetted = classifyQrPayload("https://login-relay.untrusted.example/auth/abc", "https://app.example");
    expect(unvetted).toEqual({
      qr_kind: "url",
      qr_payload_url: "https://login-relay.untrusted.example/auth/abc",
      qr_trust: "unvetted",
      destination_host: "login-relay.untrusted.example",
    });

    const opaque = classifyQrPayload("fido:/1234567890abcdef", "https://app.example");
    expect(opaque).toEqual({
      qr_kind: "opaque",
      qr_payload_url: null,
      qr_trust: "unvetted",
      destination_host: null,
    });
  });

  test("enforces origin mismatch guardrail, rate-limit circuit breaker, and vault_locked detection", async () => {
    const challenges = new SignInChallengeRegistry();
    const breaker = new SignInCircuitBreaker();
    const binding = {
      descriptor: {
        account_handle: "work-main",
        vault: "onepass",
        label: "Work Account",
        username: "alice@example.com",
        origin: "https://app.example",
        kind: "login" as const,
      },
      kind: "login" as const,
      origin: "https://app.example",
      username: "alice@example.com",
      secretKey: "op://Vault/App/password",
      sources: [],
    };

    const wrongOriginPage = { url: () => "https://phishing.example/login" } as unknown as Page;
    const mismatch = await executeHeuristicSignIn({
      page: wrongOriginPage,
      binding,
      expectedOrigin: "https://app.example",
      takeoverUrl: "http://127.0.0.1:4321/#takeover=work",
      clientId: "cli_1",
      profileId: "work",
      challenges,
      circuitBreaker: breaker,
    });
    expect(mismatch.status).toBe("blocked");
    expect(mismatch.summary).toContain("origin does not match");

    // Insert secret also enforces exact origin match
    const secretMismatch = await executeHeuristicInsertSecret({
      page: wrongOriginPage,
      binding: { ...binding, kind: "secret" },
      expectedOrigin: "https://app.example",
      takeoverUrl: "http://127.0.0.1:4321/#takeover=work",
    });
    expect(secretMismatch.status).toBe("blocked");

    // Observing a method picker is not a credential submission or a failed login.
    let release: () => void = () => { throw new Error("No verification listener"); };
    const picker = {
      once: (name: string, listener: typeof release) => { if (name === "close") release = listener; },
      url: () => "https://app.example/challenge/selection",
      evaluate: async () => ({
        originMatches: true, blocker: null, hasUsername: false, hasPassword: false,
        hasOtp: false, isChallengeSelectionPage: true, hasChallengeRoute: true,
      }),
    } as unknown as Page;
    const { getPageId } = await import("../../../src/browser/local-login");
    expect(breaker.tryReserve("work", binding.origin, getPageId(picker))).toBe(true);
    breaker.releaseInFlight("work", binding.origin);
    breaker.watchVerification("work", binding.origin, "unrelated", () => { throw new Error("Wrong page"); });
    const progress = await executeHeuristicSignIn({
      page: picker, binding, expectedOrigin: binding.origin, takeoverUrl: "https://portal.example",
      clientId: "cli_1", profileId: "work", challenges, circuitBreaker: breaker,
      vaultReader: { readSecret: async () => { throw new Error("Unexpected vault read"); } },
    });
    expect(progress.status).toBe("verification_required");
    expect(progress.challenge_id).toBeNull();
    expect(breaker.getAttemptCount("work", binding.origin)).toBe(1);
    release();
    expect(breaker.getAttemptCount("work", binding.origin)).toBe(0);
    expect(breaker.tryReserve("work", binding.origin)).toBe(true);
    breaker.releaseInFlight("work", binding.origin);
    release();
    expect(breaker.getAttemptCount("work", binding.origin)).toBe(1);
    breaker.reset("work");

    // Post-submit SPA route transition: if URL updates to /challenge/selection while the outgoing
    // password input is still unmounting, sign_in settles and returns verification_required (not blocked).
    let transitionStep = 0;
    let currentTransitionUrl = "https://app.example/v3/signin/challenge/pwd";
    const spaTransitionPage = {
      url: () => currentTransitionUrl,
      once: () => undefined,
      waitForURL: async () => {
        currentTransitionUrl = "https://app.example/v3/signin/challenge/selection";
      },
      locator: () => ({
        first: () => ({
          fill: async () => undefined,
          inputValue: async () => "s3cr3t",
          count: async () => 1,
          click: async () => undefined,
          press: async () => undefined,
          waitFor: async ({ state }: { state?: string }) => {
            if (state === "hidden") {
              transitionStep = 2;
              return undefined;
            }
            return new Promise(() => undefined);
          },
        }),
      }),
      evaluate: async (_fn: unknown, arg?: { pSel?: string; checkMode?: string }) => {
        if (arg && "checkMode" in arg) return true;
        if (arg && "uSel" in arg && !("otpSel" in arg)) return "password_only_ready";
        // detectAuthWallHeuristics call #1 (before submit): visible password wall
        if (transitionStep === 0) {
          transitionStep = 1;
          return {
            originMatches: true, blocker: null, hasUsername: false, hasPassword: true,
            hasOtp: false, hasNextOrSubmit: true, isChallengeSelectionPage: false, hasChallengeRoute: false,
          };
        }
        // call #2 (right after waitForURL, mid-fade): outgoing password input still momentarily visible
        if (transitionStep === 1) {
          return {
            originMatches: true, blocker: null, hasUsername: false, hasPassword: true,
            hasOtp: false, hasNextOrSubmit: true, isChallengeSelectionPage: true, hasChallengeRoute: true,
          };
        }
        // call #3 (after passSelector hides): settled 2FA method selection screen
        return {
          originMatches: true, blocker: null, hasUsername: false, hasPassword: false,
          hasOtp: false, hasNextOrSubmit: false, isChallengeSelectionPage: true, hasChallengeRoute: true,
        };
      },
    } as unknown as Page;
    const settledOutcome = await executeHeuristicSignIn({
      page: spaTransitionPage,
      binding,
      expectedOrigin: binding.origin,
      takeoverUrl: "https://portal.example",
      clientId: "cli_1",
      profileId: "work",
      challenges,
      circuitBreaker: breaker,
      vaultReader: { readSecret: async () => ({ value: "alice\ns3cr3t", locked: false }) },
    });
    expect(settledOutcome.status).toBe("verification_required");
    expect(settledOutcome.challenge_id).toBeNull();
    breaker.reset("work");

    // Vault locked detection on matching origin
    const matchingPage = {
      url: () => "https://app.example/login",
      evaluate: async () => ({
        originMatches: true,
        blocker: null,
        qrRawPayload: null,
        hasUsername: true,
        hasPassword: true,
        hasOtp: false,
        hasNextOrSubmit: true,
      }),
    } as unknown as Page;

    const lockedRes = await executeHeuristicSignIn({
      page: matchingPage,
      binding,
      expectedOrigin: "https://app.example",
      takeoverUrl: "http://127.0.0.1:4321/#takeover=work",
      clientId: "cli_1",
      profileId: "work",
      challenges,
      circuitBreaker: breaker,
      vaultReader: { readSecret: async () => ({ locked: true }) },
    });
    expect(lockedRes.status).toBe("vault_locked");

    // Missing vault key never submitted credentials, so it must NOT trip the sign-in guard.
    const vaultMiss = await executeHeuristicSignIn({
      page: matchingPage,
      binding,
      expectedOrigin: "https://app.example",
      takeoverUrl: "http://127.0.0.1:4321/#takeover=work",
      clientId: "cli_1",
      profileId: "work",
      challenges,
      circuitBreaker: breaker,
      vaultReader: { readSecret: async () => ({ locked: false, value: undefined, errorCode: "VAULT_SECRET_NOT_FOUND" }) },
    });
    expect(vaultMiss.status).toBe("blocked");
    expect(vaultMiss.error_code).toBe("VAULT_SECRET_NOT_FOUND");
    expect(breaker.isTripped("work", "https://app.example")).toBe(false);
    expect(breaker.getAttemptCount("work", "https://app.example")).toBe(0);

    // Credential rejections are advisory. Explicit provider rate limits prevent vault re-reads.
    breaker.recordFailure("work", "https://app.example", "invalid_credentials");
    expect(breaker.isTripped("work", "https://app.example")).toBe(false);
    breaker.recordFailure("work", "https://app.example", "rate_limited");
    expect(breaker.isTripped("work", "https://app.example")).toBe(true);

    let vaultReads = 0;
    const fail2 = await executeHeuristicSignIn({
      page: matchingPage,
      binding,
      expectedOrigin: "https://app.example",
      takeoverUrl: "http://127.0.0.1:4321/#takeover=work",
      clientId: "cli_1",
      profileId: "work",
      challenges,
      circuitBreaker: breaker,
      vaultReader: {
        readSecret: async () => {
          vaultReads += 1;
          return { locked: false, value: "pw" };
        },
      },
    });
    expect(fail2.status).toBe("blocked");
    expect(fail2.summary).toContain("No credentials were resubmitted");
    expect(fail2.summary).not.toContain("failed attempt");
    expect(vaultReads).toBe(0);
    breaker.reset("work");

    // Agent-driven retry: attempt #1 without explicit rejection does NOT hard-lock attempt #2,
    // and the count stays factual after three attempts.
    expect(breaker.tryReserve("work", "https://app.example")).toBe(true);
    breaker.releaseInFlight("work", "https://app.example");
    expect(breaker.isTripped("work", "https://app.example")).toBe(false);
    expect(breaker.tryReserve("work", "https://app.example")).toBe(true);
    breaker.releaseInFlight("work", "https://app.example");
    expect(breaker.isTripped("work", "https://app.example")).toBe(false);
    expect(breaker.tryReserve("work", "https://app.example")).toBe(true);
    breaker.releaseInFlight("work", "https://app.example");
    expect(breaker.getAttemptCount("work", "https://app.example")).toBe(3);
    expect(breaker.tryReserve("work", "https://app.example")).toBe(true);
    breaker.reset("work");

    // Subprocess vault_locked detection never leaks stderr (cross-platform via Bun/Node executable)
    const dir = makeTempDir("hansonhub-b13-lock-");
    const lockedScript = path.join(dir, "locked-vault.js");
    fs.writeFileSync(
      lockedScript,
      "process.stderr.write('Vault is locked. Run bw unlock\\n'); process.exit(1);\n",
      "utf8",
    );
    const lockOutcome = await readCredentialWithStatus(
      { kind: "cli", executable: process.execPath, args: [lockedScript, "$key"], checks: [], valuePath: [] },
      "item1",
    );
    expect(lockOutcome).toEqual({ locked: true });
  });

  test("hard-terminates canceled and revoked challenges permanently and rejects OTP replay", async () => {
    const registry = new SignInChallengeRegistry();
    const c1 = registry.create({
      clientId: "cli_1",
      profileId: "work",
      origin: "https://app.example",
      kind: "sign_in",
      accountHandle: "work-main",
    });

    // Cancel hard-terminates — cannot approve or consume afterwards
    expect(registry.cancel(c1.challengeId)).toBe(true);
    expect(registry.approve(c1.challengeId)).toBeNull();
    expect(
      registry.consume(c1.challengeId, {
        clientId: "cli_1",
        profileId: "work",
        origin: "https://app.example",
        kind: "sign_in",
      }),
    ).toEqual({ ok: false, reason: "CHALLENGE_TERMINATED" });

    // Revoking client hard-terminates active OTP challenges
    const otp = registry.create({
      clientId: "cli_1",
      profileId: "work",
      origin: "https://app.example",
      kind: "otp",
    });
    expect(registry.revokeByClient("cli_1")).toBe(1);
    expect(
      registry.consume(otp.challengeId, {
        clientId: "cli_1",
        kind: "otp",
      }),
    ).toEqual({ ok: false, reason: "CHALLENGE_TERMINATED" });

    // executeHeuristicSubmitOtp rejects origin mismatch
    const wrongPage = { url: () => "https://other.example/otp" } as unknown as Page;
    const otpMismatch = await executeHeuristicSubmitOtp({
      page: wrongPage,
      expectedOrigin: "https://app.example",
      code: "123456",
      takeoverUrl: "http://127.0.0.1:4321/#takeover=work",
    });
    expect(otpMismatch.status).toBe("blocked");
  });
});

describe("beta.13 lazy on-demand GET /api/approvals/:id/review-screenshot", () => {
  test("captures zero background screenshots until Review is requested, returns base64+origin+timestamp, and rejects non-pending approvals", async () => {
    const dir = makeTempDir("hansonhub-b13-rev-");
    const store = new SqliteStateStore(path.join(dir, "hub.sqlite"));

    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: path.join(dir, "work") });
      const client = store.createClient("Agent").client;
      const approval = store.createApproval({
        clientId: client.id,
        profileId: "work",
        origin: "https://app.example",
        actionType: "submit",
        targetSummary: "Submit order",
        targetHash: "a".repeat(64),
      });

      let captureCount = 0;
      const mockBrowser = {
        listActiveProfileIds: async () => ["work"],
        getProfileRuntimeStatus: async () => ({ running: true, attached: true, runtime: null }),
        captureApprovalReviewScreenshot: async (
          _cid: string,
          _pid: string,
          expectedOrigin: string,
          approvalId: string,
        ) => {
          captureCount += 1;
          return {
            approvalId,
            origin: expectedOrigin,
            mimeType: "image/jpeg" as const,
            base64: Buffer.from("fake-jpeg-bytes").toString("base64"),
            byteLength: 15,
            width: 1280,
            height: 800,
            capturedAt: "2026-12-18T12:00:00.000Z",
          };
        },
      } as unknown as IBrowserRuntime;

      const adminToken = "tok_test_admin_123456";
      const handler = createAdminApiHandler({
        homeDir: dir,
        version: "0.1.0-beta.13",
        getHost: () => "127.0.0.1",
        getPort: () => 4321,
        getStartedAt: () => "2026-12-18T11:00:00.000Z",
        getAdminToken: () => adminToken,
        getDashboardSessionSecret: () => "sess_secret",
        store,
        browser: mockBrowser,
        onRequestStop: async () => {},
      });

      // Zero background capture before Review is tapped
      expect(captureCount).toBe(0);

      const url = new URL(`http://127.0.0.1:4321/api/approvals/${approval.id}/review-screenshot`);
      const res = await handler.handleRequest(
        new Request(url, { headers: { "x-hansonhub-admin-token": adminToken } }),
        url,
      );
      expect(res.status).toBe(200);
      expect(captureCount).toBe(1);
      const body = (await res.json()) as {
        approvalId: string;
        origin: string;
        base64: string;
        mimeType: string;
        capturedAt: string;
      };
      expect(body.approvalId).toBe(approval.id);
      expect(body.origin).toBe("https://app.example");
      expect(body.mimeType).toBe("image/jpeg");
      expect(body.base64).toBe(Buffer.from("fake-jpeg-bytes").toString("base64"));
      expect(body.capturedAt).toBe("2026-12-18T12:00:00.000Z");

      // Once approved/denied, review-screenshot is rejected and never captures again
      store.decideApproval(approval.id, "denied");
      const resAfter = await handler.handleRequest(
        new Request(url, { headers: { "x-hansonhub-admin-token": adminToken } }),
        url,
      );
      expect(resAfter.status).toBe(403);
      expect(captureCount).toBe(1);
    } finally {
      store.close();
    }
  });

  test("injects Infisical project/env/path scope, forwards vault session env safely, and persists portal selection", () => {
    const dir = makeTempDir("hansonhub-b13-infisical-scope-");
    const fakeInfisical = path.join(dir, process.platform === "win32" ? "infisical.exe" : "infisical");
    fs.writeFileSync(fakeInfisical, "", "utf8");

    fs.writeFileSync(
      path.join(dir, "credential-providers.json"),
      JSON.stringify({
        providers: {
          infisical: {
            kind: "cli",
            executable: fakeInfisical,
            args: ["secrets", "get", "$key", "--plain", "--expand=false"],
            checks: [],
            valuePath: [],
          },
        },
        infisicalScope: {
          projectId: "11111111-1111-4111-8111-111111111111",
          environment: "prod",
          folder: "/hansonhub",
        },
        logins: [
          {
            flow: "heuristic",
            profile: "work",
            origin: "https://app.example",
            handle: "inf-work",
            label: "Work (Infisical)",
            provider: "infisical",
            username: "kobby@example.com",
            passwordKey: "APP_PASS",
            folder: "/hansonhub/app",
          },
        ],
      }),
      "utf8",
    );

    const resolved = resolveVaultBindingByHandle(dir, "work", "https://app.example", "inf-work", "login");
    expect(resolved).not.toBeNull();
    const firstSource = resolved!.sources[0]!;
    expect(firstSource.kind).toBe("cli");
    if (firstSource.kind !== "cli") throw new Error("Expected CLI source");
    expect(firstSource.args).toEqual([
      "secrets",
      "get",
      "$key",
      "--plain",
      "--expand=false",
      "--projectId",
      "11111111-1111-4111-8111-111111111111",
      "--env",
      "prod",
      "--path",
      "/hansonhub/app",
    ]);

    // Provider-isolated vault env forwards only matching vault auth vars and excludes cross-vault & unrelated secrets
    const mockEnv = {
      INFISICAL_TOKEN: "st.test",
      INFISICAL_DOMAIN: "https://eu.infisical.com",
      BW_SESSION: "bw-session-abc",
      OP_SERVICE_ACCOUNT_TOKEN: "ops_test",
      AWS_SECRET_ACCESS_KEY: "must-not-forward",
    };
    const infEnv = buildVaultSubprocessEnv(resolved!.sources[0]!, mockEnv);
    expect(infEnv.INFISICAL_TOKEN).toBe("st.test");
    expect(infEnv.INFISICAL_DOMAIN).toBe("https://eu.infisical.com");
    expect(infEnv.INFISICAL_DISABLE_UPDATE_CHECK).toBe("true");
    expect(infEnv.BW_SESSION).toBeUndefined();
    expect(infEnv.OP_SERVICE_ACCOUNT_TOKEN).toBeUndefined();
    expect(infEnv.AWS_SECRET_ACCESS_KEY).toBeUndefined();

    const bwEnv = buildVaultSubprocessEnv(
      { kind: "cli", executable: path.join(dir, process.platform === "win32" ? "bw.exe" : "bw"), args: ["get", "password", "$key"], checks: [], valuePath: [] },
      mockEnv,
    );
    expect(bwEnv.BW_SESSION).toBe("bw-session-abc");
    expect(bwEnv.INFISICAL_TOKEN).toBeUndefined();
    expect(bwEnv.OP_SERVICE_ACCOUNT_TOKEN).toBeUndefined();

    const customMcpEnv = buildVaultSubprocessEnv(
      { kind: "mcp", executable: path.join(dir, "executor.exe"), args: [], tool: "get", input: { key: "$key" }, checks: [], valuePath: ["value"] },
      mockEnv,
    );
    expect(customMcpEnv.BW_SESSION).toBeUndefined();
    expect(customMcpEnv.INFISICAL_TOKEN).toBeUndefined();
    expect(customMcpEnv.OP_SERVICE_ACCOUNT_TOKEN).toBeUndefined();
    expect(customMcpEnv.NO_COLOR).toBe("1");

    // KeePassXC TOTP preset supports `show -t --quiet`
    const kpxcTotp = buildVaultTotpProvider("keepassxc", path.join(dir, "keepassxc-cli.exe"), {
      databasePath: path.join(dir, "vault.kdbx"),
    });
    expect(kpxcTotp?.args).toContain("-t");

    // Multi-account challenge binds strictly to original choices and blocks handle substitution on consume()
    const reg = new SignInChallengeRegistry();
    const ch = reg.create({
      clientId: "cli_1",
      profileId: "work",
      origin: "https://app.example",
      kind: "sign_in",
      portalKind: "account_select",
      accounts: [
        { account_handle: "inf-work", vault: "infisical", label: "Work", username: "w@e.com", origin: "https://app.example", kind: "login" },
        { account_handle: "inf-personal", vault: "infisical", label: "Personal", username: "p@e.com", origin: "https://app.example", kind: "login" },
      ],
    });
    // Reject selection outside the original choices
    expect(reg.approve(ch.challengeId, { selectedHandle: "unknown-handle" })).toBeNull();
    const approved = reg.approve(ch.challengeId, { selectedHandle: "inf-work" });
    expect(approved?.selectedHandle).toBe("inf-work");
    expect(approved?.portalKind).toBe("account_select");
    // Reject substituting a different handle on consume without burning the approval
    expect(
      reg.consume(ch.challengeId, {
        clientId: "cli_1",
        profileId: "work",
        origin: "https://app.example",
        kind: "sign_in",
        expectedHandle: "inf-personal",
      }),
    ).toEqual({ ok: false, reason: "CHALLENGE_HANDLE_MISMATCH" });
    // Consuming with the operator-approved handle succeeds once and tombstones the ID
    const consumed = reg.consume(ch.challengeId, {
      clientId: "cli_1",
      profileId: "work",
      origin: "https://app.example",
      kind: "sign_in",
      expectedHandle: "inf-work",
    });
    expect(consumed.ok).toBe(true);
    expect(reg.get(ch.challengeId)).toBeNull();
    expect(
      reg.consume(ch.challengeId, {
        clientId: "cli_1",
        profileId: "work",
        origin: "https://app.example",
        kind: "sign_in",
        expectedHandle: "inf-work",
      }),
    ).toEqual({ ok: false, reason: "CHALLENGE_ALREADY_USED" });

    // Single-handle consent rejects extra handles and invalidates if binding fingerprint changes
    const singleCh = reg.create({
      clientId: "cli_1",
      profileId: "work",
      origin: "https://app.example",
      kind: "insert_secret",
      accountHandle: "sec-1",
      bindingFingerprint: "fp-original",
    });
    expect(reg.approve(singleCh.challengeId, { selectedHandles: ["sec-1", "sec-2"] })).toBeNull();
    expect(reg.approve(singleCh.challengeId, { selectedHandle: "sec-1" })).not.toBeNull();
    expect(
      reg.consume(singleCh.challengeId, {
        clientId: "cli_1",
        profileId: "work",
        origin: "https://app.example",
        kind: "insert_secret",
        expectedHandle: "sec-1",
        expectedFingerprint: "fp-mutated",
      }),
    ).toEqual({ ok: false, reason: "CHALLENGE_BINDING_CHANGED" });

    // Atomic breaker tryReserve allows only one concurrent reservation
    const atomicBreaker = new SignInCircuitBreaker();
    expect(atomicBreaker.tryReserve("work", "https://app.example")).toBe(true);
    expect(atomicBreaker.tryReserve("work", "https://app.example")).toBe(false);

  });

  // Keep live CLI credentials and network latency out of the hermetic unit suite.
  test.if(process.env.HH_TEST_LIVE_INFISICAL === "1")("installed Infisical CLI safely classifies a missing key", async () => {
    const detected = detectInstalledVaultProviders();
    const liveInf = detected.find((d) => d.id === "infisical");
    if (liveInf) {
      const scoped = applyInfisicalScopeToSource(liveInf.provider, undefined, {
        projectId: "00000000-0000-4000-8000-000000000000",
        environment: "prod",
        folder: "/nonexistent-smoke",
      });
      const outcome = await readCredentialWithStatus(scoped, "NONEXISTENT_SMOKE_KEY");
      expect(outcome.value).toBeUndefined();
      expect(typeof outcome.locked).toBe("boolean");
    }
  }, 30_000);
});
