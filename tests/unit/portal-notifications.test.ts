import { describe, expect, test } from "bun:test";
import { createInitialSnapshot } from "../../portal/src/hooks/usePortalSnapshot";
import type { PortalLiveChallenge, PortalProfile } from "../../portal/src/types";
import { derivePortalNotifications } from "../../portal/src/utils/notifications";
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
