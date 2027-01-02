import { describe, expect, test } from "bun:test";
import { createInitialSnapshot } from "../../portal/src/hooks/usePortalSnapshot";
import type { PortalLiveChallenge, PortalProfile } from "../../portal/src/types";
import { deriveOutdatedNodes, derivePortalNotifications } from "../../portal/src/utils/notifications";
import { resolvePortalFocus, sortByRecencyDesc } from "../../portal/src/utils/workspace";

const NOW_ISO = "2026-12-24T12:00:00.000Z";
const NOW_MS = Date.parse(NOW_ISO);
const FUTURE_5M = new Date(NOW_MS + 5 * 60_000).toISOString();
const FUTURE_10M = new Date(NOW_MS + 10 * 60_000).toISOString();
const PAST_1M = new Date(NOW_MS - 60_000).toISOString();

describe("derivePortalNotifications", () => {
  test("counts all actionable sources identically and excludes protected proposals and expired items", () => {
    const profiles: PortalProfile[] = [
      {
        id: "work",
        nodeId: "node-1",
        name: "Work",
        healthStatus: "waiting_for_login",
        recovery: { paused: true, pending: "click", origin: "https://github.com", pausedAt: NOW_ISO },
      },
      {
        id: "bank",
        nodeId: "node-1",
        name: "Bank",
        healthStatus: "authenticated",
        isProtected: true,
      },
    ];
    const challenges: PortalLiveChallenge[] = [
      {
        id: "ch-pay",
        kind: "payment_fill",
        domain: "checkout.stripe.com",
        paymentHandle: "pm_1",
        provider: "bitwarden",
        brand: "Visa",
        last4: "4242",
        expMonth: "12",
        expYear: "2029",
        label: "Corp Card",
        createdAt: NOW_ISO,
        expiresAt: FUTURE_5M,
      },
      {
        id: "ch-expired",
        kind: "otp",
        domain: "github.com",
        expiresAt: PAST_1M,
      },
    ];

    const derived = derivePortalNotifications({
      profiles,
      nodes: [{ id: "node-1", status: "online" }],
      approvals: [
        {
          id: "apr-1",
          nodeId: "node-1",
          clientId: "cli-1",
          profileId: "work",
          origin: "https://example.com",
          actionType: "upload_file",
          targetSummary: "Upload file",
          status: "pending",
          expiresAt: FUTURE_5M,
        },
        {
          id: "apr-expired",
          nodeId: "node-1",
          clientId: "cli-1",
          profileId: "work",
          origin: "https://example.com",
          actionType: "click",
          targetSummary: "Expired",
          status: "pending",
          expiresAt: PAST_1M,
        },
      ],
      proposals: [
        {
          id: "prop-ok",
          nodeId: "node-1",
          clientId: "cli-1",
          profileId: "work",
          origin: "https://docs.example.com",
          actionCategory: "fill",
          requestedTier: "auto",
          reason: "Need fill",
          status: "pending",
          expiresAt: FUTURE_5M,
        },
        {
          id: "prop-protected",
          nodeId: "node-1",
          clientId: "cli-1",
          profileId: "bank",
          origin: "https://bank.example.com",
          actionCategory: "click",
          requestedTier: "auto",
          reason: "Should be filtered",
          status: "pending",
          expiresAt: FUTURE_5M,
        },
      ],
      settingProposals: [
        {
          id: "set-1",
          nodeId: "node-1",
          clientId: "cli-1",
          setting: "keepAwake",
          profileId: null,
          requestedValue: true,
          reason: "Keep awake",
          status: "pending",
          expiresAt: FUTURE_5M,
        },
      ],
      challenges,
      vaultPluginProposals: [
        {
          id: "vp-1",
          clientId: "cli-1",
          profileId: "work",
          origin: "https://example.com",
          adapterId: "adapter-12345678",
          expiresAt: FUTURE_5M,
        },
      ],
      nowMs: NOW_MS,
    });

    expect(derived.counts.approvals).toBe(1);
    expect(derived.counts.proposals).toBe(1);
    expect(derived.counts.settingProposals).toBe(1);
    expect(derived.counts.challenges).toBe(1);
    expect(derived.counts.liveRecoveries).toBe(1);
    expect(derived.counts.vaultPluginProposals).toBe(1);
    expect(derived.counts.total).toBe(6);
    expect(derived.counts.hasUrgent).toBe(true);
    expect(derived.actionableIds).toHaveLength(6);

    const alert = derived.describeNewItems(
      new Set(derived.actionableIds.filter((id) => id !== "challenge:ch-pay"))
    );
    expect(alert).not.toBeNull();
    expect(alert?.count).toBe(1);
    expect(alert?.urgent).toBe(true);
    expect(alert?.message).toContain("checkout.stripe.com");
    expect(alert?.focusId).toBe("challenge:ch-pay");
  });

  test("prioritizes an urgent challenge and then live recovery over a newer launch request", () => {
    const derived = derivePortalNotifications({
      profiles: [{
        id: "work",
        nodeId: "node-1",
        name: "Work",
        healthStatus: "waiting_for_login",
        recovery: { paused: true, pending: null, origin: "https://example.com", pausedAt: PAST_1M },
      }],
      nodes: [{ id: "node-1", status: "online" }],
      approvals: [],
      proposals: [],
      settingProposals: [],
      challenges: [
        {
          id: "launch",
          kind: "auto_launch",
          nodeName: "Mac Studio",
          profileName: "Work",
          browserName: "Chrome",
          createdAt: NOW_ISO,
          expiresAt: FUTURE_5M,
        },
        {
          id: "otp",
          kind: "otp",
          domain: "example.com",
          createdAt: PAST_1M,
          expiresAt: FUTURE_5M,
        },
      ],
      nowMs: NOW_MS,
    });

    expect(derived.describeNewItems(new Set())?.focusId).toBe("challenge:otp");
    expect(derived.describeNewItems(new Set(["challenge:otp"]))?.focusId).toBe("takeover:node-1::work");
    expect(derived.describeNewItems(new Set(["challenge:otp", "recovery:node-1::work"]))).toMatchObject({
      focusId: "challenge:launch",
      urgent: false,
    });
  });

  test("excludes stale clearable recoveries from actionable badge count while keeping them visible", () => {
    const staleIso = new Date(NOW_MS - 60 * 60_000).toISOString();
    const derived = derivePortalNotifications({
      profiles: [
        {
          id: "work",
          nodeId: "node-1",
          name: "Work",
          healthStatus: "needs_reauth",
          updatedAt: staleIso,
        },
      ],
      nodes: [{ id: "node-1", status: "online" }],
      approvals: [],
      proposals: [],
      settingProposals: [],
      nowMs: NOW_MS,
    });

    expect(derived.counts.total).toBe(0);
    expect(derived.counts.clearableRecoveries).toBe(1);
    expect(derived.counts.visibleTotal).toBe(1);
    expect(derived.describeNewItems(new Set())).toBeNull();
  });
});

describe("sortByRecencyDesc", () => {
  test("prefers createdAt over expiresAt so brand-new short-lived challenges sort first", () => {
    const sorted = sortByRecencyDesc([
      {
        id: "old-auto-launch",
        createdAt: null,
        expiresAt: FUTURE_10M,
      },
      {
        id: "new-otp",
        createdAt: NOW_ISO,
        expiresAt: FUTURE_5M,
      },
      {
        id: "older-payment",
        createdAt: new Date(NOW_MS - 120_000).toISOString(),
        expiresAt: FUTURE_10M,
      },
    ]);

    expect(sorted.map((item) => item.id)).toEqual([
      "new-otp",
      "older-payment",
      "old-auto-launch",
    ]);
  });
});

describe("resolvePortalFocus", () => {
  test("resolves setting:<id> and challenge:<id> focus links cleanly", () => {
    const snapshot = createInitialSnapshot("cloud");
    const expiresAt = new Date(Date.now() + 5 * 60_000).toISOString();
    snapshot.profiles = [
      { id: "work", nodeId: "node-1", name: "Work", healthStatus: "authenticated" },
    ];
    snapshot.settingProposals = [
      {
        id: "set-42",
        nodeId: "node-1",
        clientId: "cli-1",
        setting: "keepAwake",
        profileId: null,
        requestedValue: true,
        reason: "Long task",
        status: "pending",
        expiresAt,
      },
    ];
    snapshot.challenges = [
      {
        id: "ch-99",
        nodeId: "node-1",
        profileId: "work",
        kind: "otp",
        domain: "github.com",
        expiresAt,
      },
    ];

    expect(resolvePortalFocus(snapshot, "setting:set-42")).toEqual({
      tab: "pending",
      profileKey: undefined,
      focusId: "setting:set-42",
    });
    expect(resolvePortalFocus(snapshot, "challenge:ch-99")).toEqual({
      tab: "pending",
      profileKey: "node-1::work",
      focusId: "challenge:ch-99",
    });
    expect(resolvePortalFocus(snapshot, "setting:missing")).toBeNull();
    expect(resolvePortalFocus(snapshot, "challenge:missing")).toBeNull();
  });
});

describe("unified system advisories and owned device re-pair notifications", () => {
  test("surfaces owned device re-pair requests, action advisories, and quiet info advisories with proper counts", () => {
    const soonExpiry = new Date(NOW_MS + 3 * 24 * 60 * 60_000).toISOString();
    const farExpiry = new Date(NOW_MS + 25 * 24 * 60 * 60_000).toISOString();

    const derived = derivePortalNotifications({
      approvals: [],
      proposals: [],
      settingProposals: [],
      profiles: [],
      env: "qa",
      nowMs: NOW_MS,
      nodes: [
        {
          id: "asus-zenbook-beta",
          name: "Asus ZenBook (Beta)",
          status: "online",
          loginService: "missing",
          pairingTokenExpiresAt: soonExpiry,
        },
        {
          id: "mac-studio-beta",
          name: "Mac Studio (Beta)",
          status: "online",
          loginService: "installed",
          pairingTokenExpiresAt: farExpiry,
        },
      ],
      status: {
        stripeStatus: "past_due",
        monthlyCallsUsed: 2700,
        monthlyCallCap: 3000,
        relayPeriodStart: "2026-12-01",
        notificationSyncWarning: "Live approvals could not be loaded.",
        runtimeWarning: "Browser profile locked.",
        update: {
          latestVersion: "0.1.0-beta.22",
          updateAvailable: true,
          releaseUrl: "https://github.com/kxnghans/HansOnHub/releases/tag/v0.1.0-beta.22",
        },
      },
      ownedDevicePairings: [
        {
          id: "pair-live-1",
          nodeId: "asus-zenbook-beta",
          nodeName: "Asus ZenBook (Beta)",
          platform: "win32",
          daemonVersion: "0.1.0-beta.21",
          clientIp: "203.0.113.4",
          clientGeo: "Denver, US",
          codeHint: "C6**-****",
          createdAt: NOW_ISO,
          expiresAt: FUTURE_10M,
        },
        {
          id: "pair-expired-2",
          nodeId: "asus-zenbook-beta",
          nodeName: "Asus ZenBook (Beta)",
          platform: "win32",
          daemonVersion: "0.1.0-beta.21",
          clientIp: null,
          clientGeo: null,
          codeHint: "AA**-****",
          createdAt: PAST_1M,
          expiresAt: PAST_1M,
        },
      ],
    });

    // Actionable: 1 unexpired owned re-pair + 5 action advisories (billing past_due, relay cap 90%, sync warning, runtime warning, token expiring)
    expect(derived.ownedDevicePairings.map((p) => p.id)).toEqual(["pair-live-1"]);
    expect(derived.counts.ownedDevicePairings).toBe(1);
    expect(derived.actionAdvisories.map((a) => a.kind)).toEqual([
      "billing_past_due",
      "relay_cap_warning",
      "sync_warning",
      "runtime_warning",
      "pairing_token_expiring",
    ]);
    expect(derived.counts.actionAdvisories).toBe(5);
    expect(derived.counts.total).toBe(6);

    // Beta env propagates into pairing-token renewal copy command.
    const tokenAdvisory = derived.actionAdvisories.find((a) => a.kind === "pairing_token_expiring");
    expect(tokenAdvisory?.copyCommand).toBe("hansonhub login --console-url https://beta.hansonhub.dev");

    // Quiet info advisories (login_service_missing + update_available) appear in visibleIds but do NOT inflate actionable bell count.
    expect(derived.infoAdvisories.map((a) => a.kind)).toEqual([
      "login_service_missing",
      "update_available",
    ]);
    expect(derived.counts.infoAdvisories).toBe(2);
    expect(derived.counts.visibleTotal).toBe(8);
    expect(derived.counts.hasUrgent).toBe(false);

    // Dismissing dismissible advisories removes them cleanly, while non-dismissible ones remain.
    const afterDismiss = derivePortalNotifications({
      approvals: [],
      proposals: [],
      settingProposals: [],
      profiles: [],
      nowMs: NOW_MS,
      nodes: [
        {
          id: "asus-zenbook-beta",
          name: "Asus ZenBook (Beta)",
          status: "online",
          loginService: "missing",
        },
      ],
      status: {
        stripeStatus: "past_due",
        monthlyCallsUsed: 2700,
        monthlyCallCap: 3000,
        relayPeriodStart: "2026-12-01",
        update: { latestVersion: "0.1.0-beta.22", updateAvailable: true, releaseUrl: null },
      },
      dismissedAdvisoryIds: new Set([
        "advisory:billing:past_due",
        "advisory:relay-cap-warning:2026-12-01",
        "advisory:login-service:asus-zenbook-beta",
        "advisory:update:0.1.0-beta.22",
      ]),
    });
    expect(afterDismiss.actionAdvisories.map((a) => a.kind)).toEqual(["billing_past_due"]);
    expect(afterDismiss.infoAdvisories).toEqual([]);

    // New owned re-pair triggers a clean non-urgent notification alert.
    const alert = derived.describeNewItems(new Set(derived.actionAdvisories.map((a) => a.id)));
    expect(alert).toEqual({
      count: 1,
      title: "Device re-pair request",
      message: "Re-pair requested for Asus ZenBook (Beta)",
      urgent: false,
      focusId: "device-pair:pair-live-1",
    });
  });

  test("groups outdated nodes with explicit lane, current->target version deltas and honors dismissal", () => {
    const managed = { installMode: "managed", canRemoteUpdate: true, activeTabs: 0, updateState: "current", environment: "beta",
      channel: "beta", serviceState: "registered", latestVersion: "0.1.0-beta.22" } as const;
    const nodes = [
      { id: "mac-studio", name: "Mac Studio", platform: "darwin", status: "online", daemonVersion: "0.1.0-beta.21", serviceUpdate: managed },
      { id: "kobby-pc", name: "kxbs-asus-zen", platform: "win32", status: "offline", daemonVersion: "0.1.0-beta.20" },
      { id: "fresh-node", name: "Linux VPS", platform: "linux", status: "online", daemonVersion: "0.1.0-beta.22", serviceUpdate: managed },
    ];
    const derived = derivePortalNotifications({
      approvals: [], proposals: [], settingProposals: [], profiles: [], nowMs: NOW_MS, env: "qa", nodes,
      status: { update: { latestVersion: "0.1.0-beta.22", updateAvailable: true, releaseUrl: "https://github.com/kxnghans/HansOnHub/releases" } },
    });

    expect(derived.updateTargetVersion).toBe("0.1.0-beta.22");
    expect(derived.updateGroupId).toBe("advisory:daemon-update:0.1.0-beta.22");
    expect(derived.outdatedNodes.map((n) => [n.nodeId, n.lane, n.currentVersion, n.targetVersion, n.eligibility])).toEqual([
      ["mac-studio", "beta", "0.1.0-beta.21", "0.1.0-beta.22", "ready"],
      ["kobby-pc", "beta", "0.1.0-beta.20", "0.1.0-beta.22", "offline"],
    ]);
    // Generic fallback update advisory is suppressed when rich per-node update card is shown.
    expect(derived.infoAdvisories.some((a) => a.kind === "update_available")).toBe(false);
    expect(derived.counts.total).toBe(1);

    const dismissed = derivePortalNotifications({
      approvals: [], proposals: [], settingProposals: [], profiles: [], nowMs: NOW_MS, env: "qa", nodes: nodes.slice(0, 1),
      dismissedAdvisoryIds: new Set(["advisory:daemon-update:0.1.0-beta.22"]),
    });
    expect(dismissed.outdatedNodes).toEqual([]);
    expect(dismissed.counts.total).toBe(0);
  });
});

test("lane and target come from explicit facts, never from semver shape, peers or another Portal build", () => {
  const su = (over: Record<string, unknown>) => ({ installMode: "managed", canRemoteUpdate: true, activeTabs: 0, updateState: "current",
    serviceState: "registered", ...over }) as never;
  const { outdatedNodes } = deriveOutdatedNodes([
    { id: "mac-beta", status: "online", daemonVersion: "0.1.2-beta.3", serviceUpdate: su({ environment: "beta", channel: "beta", latestVersion: "0.1.2-beta.4" }) },
    { id: "mac-stable", status: "online", daemonVersion: "0.1.1", serviceUpdate: su({ environment: "stable", channel: "stable", latestVersion: "0.1.1" }) },
    { id: "prod-on-beta", status: "online", daemonVersion: "0.1.2-beta.2", serviceUpdate: su({ environment: "stable", channel: "beta", latestVersion: "0.1.2-beta.4" }) },
  ], { authorizedLanes: ["beta", "stable"], referenceVersion: "9.9.9" });
  // A newer Portal build or a newer peer never turns Stable 0.1.1 into an update.
  expect(outdatedNodes.map((n) => [n.nodeId, n.lane, n.targetVersion, n.eligibility])).toEqual([
    ["mac-beta", "beta", "0.1.2-beta.4", "ready"],
    ["prod-on-beta", "stable", "0.1.2-beta.4", "mismatch"],
  ]);
});

test("other lanes stay unavailable without separate authorization and legacy nodes keep their own channel unverified", () => {
  const beta = { installMode: "managed", canRemoteUpdate: true, activeTabs: 0, updateState: "current", environment: "beta", channel: "beta", latestVersion: "0.1.2-beta.4" } as never;
  const { outdatedNodes } = deriveOutdatedNodes([
    { id: "a", status: "online", daemonVersion: "0.1.2-beta.3", serviceUpdate: beta },
    { id: "legacy", status: "online", daemonVersion: "0.1.2-beta.2", serviceUpdate: { installMode: "managed", canRemoteUpdate: true, activeTabs: 0, updateState: "current" } as never },
    { id: "old", status: "online", daemonVersion: "0.1.2-beta.1" },
  ], { env: "prod", referenceVersion: "0.1.2" });
  // Production session: the beta install is not ours to update; legacy/old nodes have the stable pin only.
  expect(outdatedNodes.map((n) => [n.nodeId, n.lane, n.eligibility])).toEqual([
    ["a", "beta", "unauthorized"],
    ["legacy", "stable", "ready"],
    ["old", "stable", "unknown"],
  ]);
});
