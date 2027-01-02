import { describe, expect, test } from "bun:test";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import { loginCommand } from "../../portal/src/data/catalog";
import { NotificationAge } from "../../portal/src/components/NotificationAge";
import { OverrideBadge } from "../../portal/src/components/OverrideBadge";
import { PolicyRequestActions, proposalApprovalMode } from "../../portal/src/components/PolicyRequestActions";
import { PortalHeader } from "../../portal/src/components/PortalHeader";
import { Recovery } from "../../portal/src/components/Recovery";
import { SiteFavicon, extractFaviconHost } from "../../portal/src/components/SiteFavicon";
import { WorkspaceView } from "../../portal/src/views/WorkspaceView";
import {
  buildProfileLookupIndex,
  resolveProfileFromIndex,
} from "../../portal/src/utils/workspace";
import type { PortalAdapter, PortalPolicyProposal, PortalProfile } from "../../portal/src/types";

describe("Portal policy notifications", () => {
  test("approval can apply only the exact requested mode", () => {
    expect(proposalApprovalMode("auto")).toBe("allow");
    expect(proposalApprovalMode("ask")).toBe("approve");
    expect(proposalApprovalMode("block")).toBeNull();
  });

  test("shows explicit Deny, Review, Approve without making a decision on render", () => {
    const proposal = {
      origin: "https://example.com",
      status: "pending",
      requestedTier: "ask",
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    } as PortalPolicyProposal;
    const deny = () => { throw new Error("Unexpected deny"); };
    const approve = () => { throw new Error("Unexpected approval"); };
    const html = renderToStaticMarkup(createElement(PolicyRequestActions, {
      proposal, onDeny: deny, onApprove: approve,
    }));
    expect(html.indexOf(">Deny<")).toBeLessThan(html.indexOf("Review"));
    expect(html.indexOf("Review")).toBeLessThan(html.indexOf(">Approve<"));
    expect(html).not.toContain("disabled");
    const stale = renderToStaticMarkup(createElement(PolicyRequestActions, {
      proposal: { ...proposal, expiresAt: "2020-01-01T00:00:00.000Z" },
      onDeny: deny, onApprove: approve,
    }));
    expect(stale.match(/disabled=""/g)).toHaveLength(2);
  });

  test("OverrideBadge renders neutral 0 for zero/unsynced and active badge for positive counts", () => {
    const unsynced = renderToStaticMarkup(createElement(OverrideBadge, { count: undefined }));
    expect(unsynced).toContain(">0<");
    expect(unsynced).not.toContain(">-<");
    expect(unsynced).not.toContain("active");

    const zero = renderToStaticMarkup(createElement(OverrideBadge, { count: 0 }));
    expect(zero).toContain(">0<");
    expect(zero).not.toContain("active");

    const positive = renderToStaticMarkup(createElement(OverrideBadge, { count: 2 }));
    expect(positive).toContain(">2<");
    expect(positive).toContain("active");
  });

  test("SiteFavicon uses first-party /api/favicon for unbundled public domains in both modes and falls back to globe for internal hosts", () => {
    expect(extractFaviconHost("https://mail.yahoo.com/d/folders/1")).toBe("mail.yahoo.com");
    expect(extractFaviconHost("*.google.com")).toBe("google.com");
    expect(extractFaviconHost("http://localhost:4321")).toBeNull();
    expect(extractFaviconHost("http://127.0.0.1:4321")).toBeNull();

    const cloudHtml = renderToStaticMarkup(
      createElement(SiteFavicon, { originOrHost: "https://mail.yahoo.com", mode: "cloud" })
    );
    expect(cloudHtml).toContain("/api/favicon?host=mail.yahoo.com");

    const localHtml = renderToStaticMarkup(
      createElement(SiteFavicon, { originOrHost: "https://mail.yahoo.com", mode: "local" })
    );
    expect(localHtml).toContain("/api/favicon?host=mail.yahoo.com");

    const internalHtml = renderToStaticMarkup(
      createElement(SiteFavicon, { originOrHost: "http://127.0.0.1:4321", mode: "local" })
    );
    expect(internalHtml).not.toContain("/api/favicon");
    expect(internalHtml).toContain("<svg");

    const stripeLocalHtml = renderToStaticMarkup(
      createElement(SiteFavicon, { originOrHost: "https://dashboard.stripe.com", mode: "local" })
    );
    expect(stripeLocalHtml).toContain("site-favicon-svg");
    expect(stripeLocalHtml).not.toContain("/api/favicon");

    const googleCloudHtml = renderToStaticMarkup(
      createElement(SiteFavicon, { originOrHost: "https://accounts.google.com", mode: "cloud" })
    );
    expect(googleCloudHtml).toContain("site-favicon-svg");
    expect(googleCloudHtml).not.toContain("/api/favicon");
  });

  test("Recovery notification renders Stitch card with SiteFavicon and dismiss button", () => {
    const adapter = { mode: "cloud" } as unknown as PortalAdapter;
    const html = renderToStaticMarkup(
      createElement(Recovery, {
        adapter,
        profiles: [
          {
            id: "default",
            nodeId: "mac-studio",
            name: "Default",
            healthStatus: "needs_reauth",
            loginOrigin: "https://mail.yahoo.com",
            isProtected: false,
            autoLaunch: true,
            stagingEnabled: false,
          },
        ],
        nodes: [
          {
            id: "mac-studio",
            name: "kxbs-macstu",
            platform: "darwin",
            status: "online",
            daemonVersion: "0.1.0-beta.15",
            transport: "relay",
          },
        ],
        clients: [],
        policies: [],
        focus: "default",
        refresh: () => {},
        onDismiss: () => {},
      })
    );
    expect(html).toContain("Sign in");
    expect(html).toContain("Take over");
    expect(html).toContain("notif-dismiss");
    expect(html).toContain("/api/favicon?host=mail.yahoo.com");
  });

  test("uses the notification clock for precise ages and keeps paused live cards out of Clear", () => {
    const timestamp = "2026-12-24T12:00:00.000Z";
    const age = renderToStaticMarkup(createElement(NotificationAge, {
      timestamp,
      nowMs: Date.parse(timestamp) + 60_000,
    }));
    const localTime = new Date(timestamp).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    expect(age).toContain("<time");
    expect(age).toContain(timestamp);
    expect(age).toContain(`1m ago · ${localTime}`);
    expect(renderToStaticMarkup(createElement(NotificationAge, { timestamp: "invalid" }))).toBe("");

    const render = (ageMinutes: number, status: "online" | "offline") => renderToStaticMarkup(
      createElement(Recovery, {
        adapter: { mode: "cloud" } as PortalAdapter,
        profiles: [{
          id: "work",
          nodeId: "node",
          name: "Work",
          healthStatus: "waiting_for_login",
          recovery: { paused: true, origin: "https://example.com", pausedAt: timestamp },
        }],
        nodes: [{ id: "node", status, name: "Device" }],
        clients: [],
        policies: [],
        focus: "work",
        nowMs: Date.parse(timestamp) + ageMinutes * 60_000,
        refresh: () => {},
        onDismiss: () => {},
      }),
    );

    const live = render(29, "online");
    expect(live).toContain("is-live-takeover");
    expect(live).toContain("29m ago");
    expect(live).not.toContain("notif-dismiss");

    const expired = render(30, "online");
    expect(expired).toContain("Expired");
    expect(expired).toContain("notif-dismiss");

    const offline = render(1, "offline");
    expect(offline).toContain("Device offline");
    expect(offline).toContain("notif-dismiss");
  });

  test("HH-51: WorkspaceView renders timestamped vault-plugin proposals, fallback policy proposals, and fallback approvals without crashing", () => {
    const adapter = { mode: "cloud" } as unknown as PortalAdapter;
    const now = Date.now();
    const createdAt = new Date(now - 5 * 60_000).toISOString();
    const expiresAt = new Date(now + 10 * 60_000).toISOString();
    const workspace = createElement(WorkspaceView, {
        env: "qa",
        navigate: () => {},
        target: {},
        adapter,
        mode: "cloud",
        account: {
          id: "u1",
          email: "op@example.com",
          displayName: "Operator",
          username: "op",
          providers: ["email"],
          hasPassword: true,
          createdAt: null,
        },
        status: {
          connected: true,
          mode: "cloud",
          version: "0.1.0-beta.17",
          endpoint: "https://relay.hansonhub.dev/mcp",
          paused: false,
          telemetryEnabled: false,
        },
        nodes: [
          {
            id: "node-a",
            name: "Mac Studio",
            platform: "darwin",
            daemonVersion: "0.1.0-beta.17",
            status: "online",
            transport: "relay",
            lastSeenAt: createdAt,
          },
          {
            id: "node-b",
            name: "Linux Box",
            platform: "linux",
            daemonVersion: "0.1.0-beta.17",
            status: "online",
            transport: "relay",
            lastSeenAt: createdAt,
          },
        ],
        profiles: [
          { id: "shared", nodeId: "node-a", name: "Shared A", healthStatus: "authenticated", browserRunning: true, headless: false, tabCount: 4 },
          { id: "shared", nodeId: "node-b", name: "Shared B", healthStatus: "authenticated", browserRunning: true, headless: true, tabCount: 1 },
        ],
        profileDomains: [],
        clients: [{ id: "cli-1", nodeId: "node-a", name: "Executor", revokedAt: null }],
        policies: [],
        // Unowned/ambiguous profileId forces fallback otherApprovals and otherProposals branches.
        approvals: [
          {
            id: "apr-fallback",
            nodeId: undefined,
            clientId: "cli-1",
            profileId: "shared",
            origin: "https://example.org",
            actionType: "form_submit",
            targetSummary: "Submit order",
            status: "pending",
            createdAt,
            expiresAt,
          },
        ],
        proposals: [
          {
            id: "prop-fallback",
            nodeId: undefined,
            clientId: "cli-1",
            profileId: "shared",
            origin: "https://example.net",
            actionCategory: null,
            requestedTier: "ask",
            reason: "Check status",
            status: "pending",
            createdAt,
            expiresAt,
          },
        ],
        initialVaultPluginProposals: [
          {
            id: "vp-1",
            clientId: "cli-1",
            profileId: "shared",
            origin: "https://vault.example.com",
            adapterId: "adapter-12345678",
            createdAt,
            expiresAt,
          },
        ],
        settingProposals: [],
        blockedOrigins: [],
        audit: [],
        busy: false,
        selectedProfileKey: "node-a::shared",
        onSelectProfileKey: () => {},
        activeTab: "pending",
        onSelectTab: () => {},
        nowTick: now,
        highlightId: null,
        optimisticSiteModes: {},
        rowSaveStates: {},
        resolvedProposals: {},
        resolvedSettings: {},
        resolvedBlocked: {},
        decidingApprovals: {},
        onClearResolved: () => {},
        onSelectSiteMode: () => {},
        onCustomizeSite: () => {},
        onDecideProposalTier: () => {},
        onDecideSettingProposal: () => {},
        onDecideBlockedOrigin: () => {},
        onDecideApproval: async () => {},
        onOpenAddSite: () => {},
        onOpenConnectClient: () => {},
        onOpenAccount: () => {},
        onCopyCommand: () => {},
        onRefresh: () => {},
      });
    const html = renderToStaticMarkup(workspace);
    const stale = renderToStaticMarkup(createElement(WorkspaceView, { ...workspace.props, readOnly: true }));
    expect(stale).toMatch(/<fieldset[^>]*disabled[^>]*workspace-guard disclosure-body/);
    expect(stale).toMatch(/<fieldset[^>]*hub-controls-body[^>]*disabled/);
    expect(stale).toMatch(/<fieldset[^>]*id="policies"[^>]*disabled/);
    expect(html).not.toMatch(/<fieldset[^>]*disabled/);
    const empty = renderToStaticMarkup(createElement(WorkspaceView, {
      ...workspace.props, nodes: [], profiles: [], clients: [], approvals: [], proposals: [], initialVaultPluginProposals: [],
    }));
    expect(empty).toContain("Pair a device with Beta to sync profiles.");
    expect(empty).toContain("No devices paired with Beta.");
    expect(empty).toContain('href="https://hansonhub.dev/portal/"');
    expect(empty).toContain("login --console-url https://beta.hansonhub.dev");
    expect(loginCommand("qa", true)).toBe("npx @hansonhub/cli@beta login --console-url https://beta.hansonhub.dev");
    expect(loginCommand("prod", true)).toBe("npx @hansonhub/cli login");
    expect(loginCommand("prod")).toBe("hansonhub login");
    const paired = renderToStaticMarkup(createElement(WorkspaceView, {
      ...workspace.props, nodes: [{ id: "node-a", name: "Desktop", status: "offline", transport: "relay", platform: "darwin", daemonVersion: "1", lastSeenAt: null }], profiles: [],
      clients: [], approvals: [], proposals: [], initialVaultPluginProposals: [],
    }));
    expect(paired).toContain("View devices");
    expect(paired).not.toContain("Pair a device with Beta");
    expect(paired).not.toContain("Setup progress");
    expect(html).toContain("Headed · 4 tabs");
    expect(html).toContain("Headless · 1 tab");
    expect(html).toContain("Use local vault adapter adapter-");
    expect(html).toContain("example.net");
    expect(html).toContain("example.org");
    expect(html).toContain("5m ago");
  });

  test("HH-64: buildProfileLookupIndex resolves exact and unique profileId in O(1) and rejects ambiguous IDs", () => {
    const profiles: PortalProfile[] = [
      { id: "work", nodeId: "node-a", name: "Work A", healthStatus: "authenticated" },
      { id: "work", nodeId: "node-b", name: "Work B", healthStatus: "authenticated" },
      { id: "solo", nodeId: "node-a", name: "Solo A", healthStatus: "authenticated", isProtected: true },
    ];
    const index = buildProfileLookupIndex(profiles);
    expect(resolveProfileFromIndex(index, "node-a", "work")?.name).toBe("Work A");
    expect(resolveProfileFromIndex(index, "node-b", "work")?.name).toBe("Work B");
    expect(resolveProfileFromIndex(index, undefined, "work")).toBeNull();
    expect(resolveProfileFromIndex(index, "node-c", "work")).toBeNull();
    expect(resolveProfileFromIndex(index, undefined, "solo")?.name).toBe("Solo A");
    expect(resolveProfileFromIndex(index, "node-a", "solo")?.isProtected).toBe(true);
    expect(resolveProfileFromIndex(index, "node-b", "solo")).toBeNull();
    expect(resolveProfileFromIndex(index, "node-a", "missing")).toBeNull();
  });

  test("PortalHeader keeps navigation tabs and notification bell visible on /pair and /oauth when signed in", () => {
    const html = renderToStaticMarkup(
      createElement(PortalHeader, {
        mode: "cloud",
        env: "qa",
        resolvedTheme: "dark",
        requiresSignIn: false,
        activePage: "pair",
        onSelectPage: () => {},
        onBrandClick: () => {},
        status: {
          connected: true,
          mode: "cloud",
          version: "0.1.0-beta.21",
          endpoint: "https://beta-relay.hansonhub.dev/mcp",
          paused: false,
          telemetryEnabled: true,
        },
        nodes: [],
        pendingCount: 2,
        refreshing: false,
        onRefresh: () => {},
        drawerOpen: false,
        onToggleDrawer: () => {},
      })
    );
    expect(html).toContain("Workspace &amp; Policies");
    expect(html).toContain("Account &amp; Devices");
    expect(html).toContain("Usage &amp; Billing");
    expect(html).toContain("2 pending notifications");
  });

  test("WorkspaceView renders owned device re-pair requests and system/device advisories inside Notifications", () => {
    const adapter = {
      mode: "cloud",
      triggerNodeUpdate: async () => {},
      denyOwnedDevicePairing: async () => {},
    } as unknown as PortalAdapter;
    const now = Date.now();
    const html = renderToStaticMarkup(
      createElement(WorkspaceView, {
        env: "qa",
        navigate: () => {},
        target: {},
        adapter,
        mode: "cloud",
        account: {
          id: "u1",
          email: "op@example.com",
          displayName: "Operator",
          username: "op",
          providers: ["email"],
          hasPassword: true,
          createdAt: new Date(now).toISOString(),
        },
        status: {
          connected: true,
          mode: "cloud",
          version: "0.1.0-beta.21",
          endpoint: "https://beta-relay.hansonhub.dev/mcp",
          paused: false,
          telemetryEnabled: true,
          stripeStatus: "past_due",
          update: {
            latestVersion: "0.1.0-beta.22",
            updateAvailable: true,
            releaseUrl: "https://github.com/kxnghans/HansOnHub/releases/tag/v0.1.0-beta.22",
          },
        },
        nodes: [
          {
            id: "asus-zenbook-beta",
            name: "Asus ZenBook (Beta)",
            platform: "win32",
            daemonVersion: "0.1.0-beta.21",
            status: "online",
            transport: "relay",
            lastSeenAt: new Date(now).toISOString(),
            serviceUpdate: {installMode:"managed", canRemoteUpdate:true, activeTabs:0, updateState:"current", environment:"beta",
              channel:"beta", serviceState:"registered", latestVersion:"0.1.0-beta.22"},
            loginService: "installed",
          },
          {
            id: "mac", name: "Mac", platform:"darwin", daemonVersion:"0.1.0-beta.22",
            status:"online", transport:"relay", lastSeenAt:new Date(now).toISOString(), loginService:"missing",
          },
        ],
        profiles: [],
        profileDomains: [],
        clients: [],
        policies: [],
        approvals: [],
        proposals: [],
        settingProposals: [],
        blockedOrigins: [],
        audit: [],
        ownedDevicePairings: [
          {
            id: "pair-1",
            nodeId: "asus-zenbook-beta",
            nodeName: "Asus ZenBook (Beta)",
            platform: "win32",
            daemonVersion: "0.1.0-beta.21",
            clientIp: "203.0.113.5",
            clientGeo: "Denver, US",
            codeHint: "C6**-****",
            createdAt: new Date(now - 60_000).toISOString(),
            expiresAt: new Date(now + 9 * 60_000).toISOString(),
          },
        ],
        busy: false,
        selectedProfileKey: "",
        onSelectProfileKey: () => {},
        activeTab: "pending",
        onSelectTab: () => {},
        nowTick: now,
        highlightId: null,
        optimisticSiteModes: {},
        rowSaveStates: {},
        resolvedProposals: {},
        resolvedSettings: {},
        resolvedBlocked: {},
        decidingApprovals: {},
        onClearResolved: () => {},
        onSelectSiteMode: () => {},
        onCustomizeSite: () => {},
        onDecideProposalTier: () => {},
        onDecideSettingProposal: () => {},
        onDecideBlockedOrigin: () => {},
        onDecideApproval: async () => {},
        onOpenAddSite: () => {},
        onOpenConnectClient: () => {},
        onOpenAccount: () => {},
        onCopyCommand: () => {},
        onRefresh: () => {},
      })
    );
    expect(html).toContain("Re-pair request · Asus ZenBook (Beta)");
    expect(html).toContain("C6**-****");
    expect(html).toContain("Enter code");
    expect(html).toContain("Billing attention needed");
    expect(html).toContain("Manage billing");
    expect(html).toContain("System &amp; devices");
    expect(html).toContain("v0.1.0-beta.21 → beta.22");
    expect(html).toContain(">Update<");
    expect(html).toContain("Startup at login off · Mac");
  });
});
