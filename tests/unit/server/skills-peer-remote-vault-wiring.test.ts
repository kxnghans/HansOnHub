import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { clearDirectPeerRouteCache } from "../../../src/cloud/peer-direct";
import {
  resolveKeychainBackend,
  upsertLocalPeerNode,
  writeLocalConfig,
} from "../../../src/core/config-store";
import { createAdminApiHandler } from "../../../src/server/admin-api";
import { ADMIN_TOKEN_HEADER } from "../../../src/server/http";
import { dispatchRelayOperatorAction, type RelayOperatorDeps } from "../../../src/server/daemon/relay-operator-actions";
import { LocalNotificationEventBus } from "../../../src/server/event-bus";
import {
  classifyPeerTransportRoute,
  invalidatePeerProbeCache,
  probeLocalPeerNodes,
  resolvePeerPreferredRoute,
} from "../../../src/server/peer-probe";
import { SKILL_POLICY_INVARIANT } from "../../../src/server/skills-registry";
import { LocalDaemonAdapter } from "../../../portal/src/adapters/local";
import { fetchNodeSkills } from "../../../portal/src/adapters/cloud/takeover-relay";
import { FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore } from "./fakes";

const ADMIN_TOKEN = "test_admin_token_skills_peer_vault_123456";

function makeRelayDeps(homeDir: string, store: FakeStateStore): RelayOperatorDeps {
  const policy = new FakePolicyEvaluator(store);
  const browser = new FakeBrowserRuntime(store, policy);
  return {
    homeDir,
    store,
    policy,
    browser,
    eventBus: new LocalNotificationEventBus(),
    relayConfig: {
      relayUrl: "https://relay.example.com",
      nodeId: "node_test_01",
      relaySecret: "relay_secret_never_returned_123456",
    },
    getVaultHealth: () => undefined,
    refreshVaultHealth: async () => {},
    connectBitwarden: async () => {},
    triggerDaemonUpdate: async () => ({ ok: true, status: "up_to_date" }),
    loginService: "installed",
  };
}

describe("skills, direct peer routing, and remote vault operator wiring", () => {
  let homeDir: string;
  let store: FakeStateStore;

  beforeEach(() => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hansonhub-wiring-"));
    store = new FakeStateStore();
    clearDirectPeerRouteCache();
  });

  afterEach(() => {
    invalidatePeerProbeCache(homeDir);
    clearDirectPeerRouteCache();
    fs.rmSync(homeDir, { recursive: true, force: true });
  });

  test("GET /api/skills and Relay skills_list return built-in + safe local playbooks only", async () => {
    const safeSkillDir = path.join(homeDir, "skills", "device", "deploy-notes");
    fs.mkdirSync(safeSkillDir, { recursive: true });
    fs.writeFileSync(
      path.join(safeSkillDir, "SKILL.md"),
      "---\nname: deploy-notes\ndescription: Safe local deploy checklist.\n---\nRun smoke tests before deploy.\n",
      "utf8",
    );

    const secretSkillDir = path.join(homeDir, "skills", "device", "leaked-key");
    fs.mkdirSync(secretSkillDir, { recursive: true });
    const fakeKey = ["ghp_", "0123456789abcdefghijklmno"].join("");
    fs.writeFileSync(
      path.join(secretSkillDir, "SKILL.md"),
      `---\nname: leaked-key\ndescription: Should be excluded.\n---\nToken: ${fakeKey}\n`,
      "utf8",
    );

    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const handler = createAdminApiHandler({
      homeDir,
      version: "0.1.3-beta.3",
      getHost: () => "127.0.0.1",
      getPort: () => 4321,
      getStartedAt: () => new Date().toISOString(),
      getAdminToken: () => ADMIN_TOKEN,
      getDashboardSessionSecret: () => "session_secret_test",
      store,
      browser,
      onRequestStop: async () => {},
    });

    const httpRes = await handler.handleRequest(
      new Request("http://127.0.0.1:4321/api/skills", {
        method: "GET",
        headers: { [ADMIN_TOKEN_HEADER]: ADMIN_TOKEN },
      }),
      new URL("http://127.0.0.1:4321/api/skills"),
    );
    expect(httpRes.status).toBe(200);
    const httpBody = (await httpRes.json()) as {
      skills: Array<{ name: string; content?: string; trustLabel: string }>;
    };
    expect(Array.isArray(httpBody.skills)).toBe(true);
    expect(httpBody.skills.some((s) => s.trustLabel === "[TRUSTED HANSONHUB SKILL]")).toBe(true);
    const localSkill = httpBody.skills.find((s) => s.name === "device:deploy-notes");
    expect(localSkill).toBeDefined();
    expect(localSkill?.content).toContain(SKILL_POLICY_INVARIANT);
    expect(localSkill?.content).toContain("Run smoke tests before deploy.");
    expect(JSON.stringify(httpBody)).not.toContain(fakeKey);
    expect(httpBody.skills.some((s) => s.name === "device:leaked-key")).toBe(false);

    const relayRes = await dispatchRelayOperatorAction(
      makeRelayDeps(homeDir, store),
      { action: "skills_list", profileId: "skills" },
      undefined,
      () => null,
    );
    expect(relayRes?.ok).toBe(true);
    expect(relayRes?.status).toBe(200);
    const relaySkills = ((relayRes?.data as { skills?: Array<{ name: string; content?: string }> })?.skills) ?? [];
    expect(relaySkills.some((s) => s.name === "device:deploy-notes")).toBe(true);
    expect(JSON.stringify(relaySkills)).not.toContain(fakeKey);
  });

  test("peer-probe classifies direct LAN, Tailscale, and Relay routes while preserving peer fields", async () => {
    expect(classifyPeerTransportRoute("http://192.168.1.44:4321")).toBe("direct_lan");
    expect(classifyPeerTransportRoute("http://10.0.0.12:4321")).toBe("direct_lan");
    expect(classifyPeerTransportRoute("http://studio.local:4321")).toBe("direct_lan");
    expect(classifyPeerTransportRoute("http://100.88.12.34:4321")).toBe("direct_tailscale");
    expect(classifyPeerTransportRoute("https://office.tailnet.ts.net")).toBe("direct_tailscale");
    expect(classifyPeerTransportRoute("https://hub.example.com")).toBe("relay");

    writeLocalConfig(homeDir, {});
    upsertLocalPeerNode(homeDir, {
      id: "lan-box",
      name: "LAN Box",
      url: "https://192.168.1.50:4321",
      transport: "lan",
    });
    upsertLocalPeerNode(homeDir, {
      id: "ts-box",
      name: "Tailscale Box",
      url: "https://ts-box.tailnet.ts.net",
      transport: "tailscale",
    });
    upsertLocalPeerNode(homeDir, {
      id: "relay-box",
      name: "Relay Box",
      url: "https://remote.example.com",
      transport: "tunnel",
    });

    const keychain = resolveKeychainBackend(homeDir);
    const fakeFetch: typeof fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("remote.example.com")) {
        throw new Error("UNREACHABLE");
      }
      return new Response(JSON.stringify({ ok: true, version: "0.1.3-beta.3" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }) as typeof fetch;

    const probed = await probeLocalPeerNodes(homeDir, {
      force: true,
      fetchImpl: fakeFetch,
      keychain,
    });
    const byId = new Map(probed.map((p) => [p.id, p]));
    expect(byId.get("lan-box")?.transportRoute).toBe("direct_lan");
    expect(byId.get("lan-box")?.status).toBe("online");
    expect(byId.get("ts-box")?.transportRoute).toBe("direct_tailscale");
    expect(byId.get("ts-box")?.status).toBe("online");
    expect(byId.get("relay-box")?.transportRoute).toBe("relay");
    expect(byId.get("relay-box")?.status).toBe("offline");

    const preferredLan = await resolvePeerPreferredRoute(
      {
        lanUrl: "http://192.168.1.50:4321",
        tailscaleUrl: "https://ts-box.tailnet.ts.net",
        relayUrl: "https://relay.example.com",
      },
      { fetchImpl: fakeFetch, bypassCache: true },
    );
    expect(preferredLan.transportRoute).toBe("direct_lan");

    const fallbackRelay = await resolvePeerPreferredRoute(
      {
        lanUrl: "http://192.168.1.99:4321",
        tailscaleUrl: "https://down.tailnet.ts.net",
        relayUrl: "https://relay.example.com",
      },
      {
        fetchImpl: async () => {
          throw new Error("ECONNREFUSED");
        },
        bypassCache: true,
      },
    );
    expect(fallbackRelay.transportRoute).toBe("relay");
    expect(fallbackRelay.url).toBe("https://relay.example.com");
  });

  test("Relay vaults_keys and vaults_infisical_scope return non-secret metadata only", async () => {
    const fakeRelaySecret = "relay_secret_never_returned_123456";
    fs.writeFileSync(
      path.join(homeDir, "credential-providers.json"),
      JSON.stringify({
        providers: {
          infisical: {
            kind: "infisical-api",
            apiUrl: "https://app.infisical.com",
            projectId: "11111111-1111-4111-8111-111111111111",
            environment: "prod",
            folder: "/browser",
            authMode: "universal_auth",
          },
        },
        infisicalScope: {
          projectId: "11111111-1111-4111-8111-111111111111",
          environment: "prod",
          folder: "/browser",
        },
        logins: [],
        secrets: [
          {
            profile: "work",
            origin: "https://app.example.com",
            provider: "infisical",
            secretKey: "APP_API_TOKEN",
            folder: "/browser",
          },
        ],
      }),
      "utf8",
    );

    const deps = makeRelayDeps(homeDir, store);
    const scopeRes = await dispatchRelayOperatorAction(
      deps,
      { action: "vaults_infisical_scope", profileId: "vault-setup" },
      undefined,
      () => null,
    );
    expect(scopeRes?.ok).toBe(true);
    expect(scopeRes?.status).toBe(200);
    const scopeJson = JSON.stringify(scopeRes?.data);
    expect(scopeJson).toContain("11111111-1111-4111-8111-111111111111");
    expect(scopeJson).toContain("/browser");
    expect(scopeJson).not.toContain(fakeRelaySecret);
    expect(scopeJson).not.toContain("clientSecret");
    expect(scopeJson).not.toContain("\"token\"");

    const keysRes = await dispatchRelayOperatorAction(
      deps,
      { action: "vaults_keys", profileId: "vault-setup" },
      undefined,
      () => null,
    );
    expect(keysRes?.ok).toBe(true);
    expect(keysRes?.status).toBe(200);
    const keysList = (keysRes?.data as { keys?: Array<{ vault: string; key: string; boundOrigins: string[] }> })?.keys ?? [];
    expect(keysList.some((k) => k.vault === "infisical" && k.key === "APP_API_TOKEN")).toBe(true);
    const keysJson = JSON.stringify(keysRes?.data);
    expect(keysJson).not.toContain(fakeRelaySecret);
    expect(keysJson).not.toContain("clientSecret");
    expect(keysJson).not.toContain("\"token\"");
  });

  test("Relay vaults_bindings enforces HTTPS-only origins and rejects raw secrets", async () => {
    store.createProfile({
      id: "work",
      name: "Work",
      userDataDir: path.join(homeDir, "profiles", "work"),
      isProtected: false,
    });
    store.createProfile({
      id: "private",
      name: "Private",
      userDataDir: path.join(homeDir, "profiles", "private"),
      isProtected: true,
    });
    const deps = makeRelayDeps(homeDir, store);

    const httpOrigin = await dispatchRelayOperatorAction(
      deps,
      {
        action: "vaults_bindings",
        profileId: "vault-setup",
        payload: {
          profileId: "work",
          origin: "http://insecure.example.com",
          vault: "infisical",
          key: "API_TOKEN",
        },
      },
      undefined,
      () => null,
    );
    expect(httpOrigin?.ok).toBe(false);
    expect(httpOrigin?.status).toBe(400);

    const rawSecretPayload = await dispatchRelayOperatorAction(
      deps,
      {
        action: "vaults_bindings",
        profileId: "vault-setup",
        payload: {
          profileId: "work",
          origin: "https://app.example.com",
          vault: "infisical",
          key: "API_TOKEN",
          secretValue: "raw_secret_must_be_rejected",
        },
      },
      undefined,
      () => null,
    );
    expect(rawSecretPayload?.ok).toBe(false);
    expect(rawSecretPayload?.status).toBe(400);

    const pathOrigin = await dispatchRelayOperatorAction(
      deps,
      {
        action: "vaults_bindings",
        profileId: "vault-setup",
        payload: {
          profileId: "work",
          origin: "https://app.example.com/login",
          vault: "infisical",
          key: "API_TOKEN",
        },
      },
      undefined,
      () => null,
    );
    expect(pathOrigin?.ok).toBe(false);
    expect(pathOrigin?.status).toBe(400);

    const protectedProfile = await dispatchRelayOperatorAction(
      deps,
      {
        action: "vaults_bindings",
        profileId: "vault-setup",
        payload: {
          profileId: "private",
          origin: "https://app.example.com",
          vault: "infisical",
          key: "API_TOKEN",
        },
      },
      undefined,
      () => null,
    );
    expect(protectedProfile?.ok).toBe(false);
    expect(protectedProfile?.status).toBe(403);

    store.setPaused(true);
    const pausedRes = await dispatchRelayOperatorAction(
      deps,
      {
        action: "vaults_bindings",
        profileId: "vault-setup",
        payload: {
          profileId: "work",
          origin: "https://app.example.com",
          vault: "infisical",
          key: "API_TOKEN",
        },
      },
      undefined,
      () => null,
    );
    expect(pausedRes?.ok).toBe(false);
    expect(pausedRes?.status).toBe(403);
  });

  test("Portal local and cloud adapters fetch skills over /api/skills and Relay skills_list", async () => {
    const origFetch = globalThis.fetch;
    const requested: Array<{ url: string; body?: string }> = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      requested.push({ url, body: typeof init?.body === "string" ? init.body : undefined });
      return new Response(
        JSON.stringify({
          skills: [
            {
              name: "builtin-test",
              description: "Test skill",
              scope: "builtin",
              version: "0.1.3",
              revision: "abcdef123456",
              trustLabel: "[TRUSTED HANSONHUB SKILL]",
              files: ["SKILL.md"],
              content: "Hello skill",
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    try {
      const localAdapter = new LocalDaemonAdapter();
      const localSkills = await localAdapter.listSkills();
      expect(localSkills).toHaveLength(1);
      expect(localSkills[0]?.name).toBe("builtin-test");
      expect(requested[0]?.url).toBe("/api/skills");

      const cloudSkills = await fetchNodeSkills(
        {
          getAccessToken: () => "tok_test",
          getRelayUrl: () => "https://relay.example.com",
          takeoverE2eeKeys: new Map(),
        },
        "node_abc",
      );
      expect(cloudSkills).toHaveLength(1);
      expect(requested[1]?.url).toBe("https://relay.example.com/nodes/node_abc/takeover");
      expect(requested[1]?.body).toContain("skills_list");
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
