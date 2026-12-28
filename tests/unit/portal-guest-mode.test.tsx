import { afterEach, describe, expect, test } from "bun:test";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import { LocalDaemonAdapter } from "../../portal/src/adapters/local";
import {
  SignInCardContent,
  SignInScreen,
  normalizeGuestConsoleUrl,
} from "../../portal/src/components/SignInScreen";
import { AccountView } from "../../portal/src/views/AccountView";
import type { PortalAdapter } from "../../portal/src/types";

const originalFetch = globalThis.fetch;
const originalWindow = globalThis.window;

afterEach(() => {
  globalThis.fetch = originalFetch;
  Object.defineProperty(globalThis, "window", {
    value: originalWindow,
    configurable: true,
    writable: true,
  });
});

function makeStubAdapter(overrides: Partial<PortalAdapter> = {}): PortalAdapter {
  return {
    mode: "cloud",
    loadSnapshot: async () => {
      throw new Error("unused");
    },
    listPresets: async () => [],
    applyPreset: async () => {},
    setPaused: async () => {},
    setTelemetryEnabled: async () => {},
    revokeClient: async () => {},
    addReviewedSite: async () => {},
    grantOrigin: async () => {},
    updatePolicyTier: async () => {},
    revokePolicy: async () => {},
    convertPolicyScope: async () => {},
    decideApproval: async () => {},
    decideProposal: async () => {},
    decideSettingProposal: async () => {},
    setHubControls: async () => {},
    setProfileControls: async () => {},
    setNodeKeepAwake: async () => {},
    exportPrivacyData: async () => ({}),
    purgeOrResetData: async () => {},
    ...overrides,
  };
}

describe("Off-the-grid Guest Mode UI & LocalDaemonAdapter peers", () => {
  test("normalizeGuestConsoleUrl accepts loopback HTTP and any HTTPS Tailscale/tunnel URL while rejecting unsafe schemes", () => {
    expect(normalizeGuestConsoleUrl("")).toBe("http://localhost:4321");
    expect(normalizeGuestConsoleUrl("http://127.0.0.1:4321/")).toBe("http://127.0.0.1:4321");
    expect(normalizeGuestConsoleUrl("http://localhost:4321/account")).toBe("http://localhost:4321");
    expect(normalizeGuestConsoleUrl("https://mac-studio.tailnet.ts.net/")).toBe("https://mac-studio.tailnet.ts.net");
    expect(normalizeGuestConsoleUrl("http://evil.example.com")).toBeNull();
    expect(normalizeGuestConsoleUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeGuestConsoleUrl("https://user:pass@mac-studio.tailnet.ts.net")).toBeNull();
  });

  test("SignInScreen renders Continue as guest while SignInCardContent stays focused on OAuth/Pair splits", () => {
    const commonProps = {
      adapter: makeStubAdapter({ startOAuth: () => {} }),
      auth: {
        requiresSignIn: true,
        email: null,
        env: "qa" as const,
        googleEnabled: true,
        githubEnabled: true,
      },
      emailInput: "",
      passwordInput: "",
      authError: null,
      signingIn: false,
      onEmailChange: () => {},
      onPasswordChange: () => {},
      onSubmit: () => {},
    };

    const standaloneHtml = renderToStaticMarkup(createElement(SignInScreen, commonProps));
    expect(standaloneHtml).toContain("Continue as guest");
    expect(standaloneHtml).toContain("Or stay off the grid");

    const embeddedHtml = renderToStaticMarkup(
      createElement(SignInCardContent, {
        ...commonProps,
        title: "Sign in to pair",
        subtitle: "Approve this device.",
      }),
    );
    expect(embeddedHtml).not.toContain("Continue as guest");
  });

  test("LocalDaemonAdapter hydrates local metadata plus off-the-grid peers and scopes readControls to local-node", async () => {
    let controlsFetchCount = 0;
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const json = (body: unknown) =>
        new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url === "/api/controls") {
        controlsFetchCount += 1;
        return json({ revision: 1, controls: { hub: {}, node: {}, profiles: {}, clients: {}, advanced: [], grants: [] } });
      }
      if (url === "/api/status") {
        return json({
          version: "0.1.0-beta.21",
          host: "127.0.0.1",
          port: 4321,
          nodeName: "Mac Studio",
          platform: "darwin",
          transport: "tailscale",
          paused: false,
          settings: { paused: false, telemetryEnabled: false, keepAwake: true },
          peers: [
            {
              id: "office-pc",
              name: "Office PC",
              url: "https://office-pc.tailnet.ts.net",
              transport: "tailscale",
              status: "online",
              platform: "win32",
              version: "0.1.0-beta.21",
              lastSeenAt: "2026-12-28T15:00:00.000Z",
              hasAdminToken: true,
              profilesCount: 2,
              clientsCount: 1,
              vaultStates: [{ id: "infisical", state: "ready" }],
            },
          ],
        });
      }
      if (url === "/api/hub-controls") return json({ agentAutoApprove: false, agentAutoApproveExpiresAt: null, headlessMode: true });
      if (url === "/api/profiles") return json({ profiles: [{ id: "default", name: "Default" }] });
      if (url === "/api/clients") return json({ clients: [{ id: "cli_1", name: "Codex", revokedAt: null }] });
      if (url.startsWith("/api/policies")) return json({ policies: [] });
      if (url === "/api/approvals") return json({ approvals: [] });
      if (url === "/api/challenges") return json({ challenges: [] });
      if (url === "/api/policy-proposals") return json({ proposals: [] });
      if (url === "/api/setting-proposals") return json({ proposals: [] });
      if (url.startsWith("/api/blocked-origins")) return json({ blockedOrigins: [] });
      if (url.startsWith("/api/privacy/audit")) return json({ auditLogs: [] });
      if (url === "/api/vaults/plugin-proposals") return json({ proposals: [] });
      return json({});
    }) as typeof fetch;

    const adapter = new LocalDaemonAdapter();
    const snapshot = await adapter.loadSnapshot();
    expect(snapshot.nodes).toHaveLength(2);
    expect(snapshot.nodes[0]).toMatchObject({
      id: "local-node",
      name: "Mac Studio",
      platform: "darwin",
      transport: "tailscale",
      status: "online",
    });
    expect(snapshot.nodes[1]).toMatchObject({
      id: "peer:office-pc",
      name: "Office PC",
      platform: "win32",
      transport: "tailscale",
      status: "online",
      isPeer: true,
      peerUrl: "https://office-pc.tailnet.ts.net",
      profilesCount: 2,
      clientsCount: 1,
      hasAdminToken: true,
    });

    // Peer node must NOT read local /api/controls.
    expect(await adapter.readControls("peer:office-pc")).toBeNull();
    expect(controlsFetchCount).toBe(0);
    expect(await adapter.readControls("local-node")).not.toBeNull();
    expect(controlsFetchCount).toBe(1);
  });

  test("AccountView in local mode renders Add device, multi-node peer metadata, and Remove device", () => {
    Object.defineProperty(globalThis, "window", {
      value: { location: { href: "http://127.0.0.1:4321/", search: "", protocol: "http:", hostname: "127.0.0.1" } },
      configurable: true,
      writable: true,
    });

    const adapter = makeStubAdapter({
      mode: "local",
      addLocalPeer: async () => {},
      removeLocalPeer: async () => {},
    });

    const html = renderToStaticMarkup(
      createElement(AccountView, {
        refresh: async () => {},
        adapter,
        profiles: [{ id: "default", nodeId: "local-node", name: "Default", healthStatus: "authenticated" }],
        navigate: () => {},
        mode: "local",
        account: {
          id: "local-guest",
          email: null,
          displayName: "Local Operator",
          username: "localhost",
          providers: [],
          hasPassword: false,
          createdAt: null,
        },
        status: {
          connected: true,
          mode: "local",
          version: "0.1.0-beta.21",
          endpoint: "http://127.0.0.1:4321/mcp",
          paused: false,
          telemetryEnabled: false,
          detectedVaults: [],
          detectedPayments: [],
        },
        nodes: [
          {
            id: "local-node",
            name: "Mac Studio",
            platform: "darwin",
            daemonVersion: "0.1.0-beta.21",
            status: "online",
            transport: "tailscale",
            lastSeenAt: "2026-12-28T15:00:00.000Z",
          },
          {
            id: "peer:office-pc",
            name: "Office PC",
            platform: "win32",
            daemonVersion: "0.1.0-beta.21",
            status: "offline",
            transport: "tailscale",
            lastSeenAt: "2026-12-28T14:00:00.000Z",
            isPeer: true,
            peerUrl: "https://office-pc.tailnet.ts.net",
            profilesCount: 2,
            clientsCount: 1,
            hasAdminToken: true,
          },
        ],
        clients: [],
        busy: false,
        onRevokeClient: async () => {},
        onOpenConnectClient: () => {},
        onCopy: () => {},
      }),
    );

    expect(html).toContain("Add device");
    expect(html).toContain("Mac Studio");
    expect(html).toContain("Office PC");
    expect(html).toContain("https://office-pc.tailnet.ts.net");
    expect(html).toContain("Open Guest Console");
    expect(html).toContain("Remove device");
    expect(html).toContain("2 profiles · 1 client");
  });
});
