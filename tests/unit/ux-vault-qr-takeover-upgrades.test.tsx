import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { CDPSession, Page } from "playwright-core";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import {
  listVaultAccounts,
  readLocalVaultBindingsForCloudSync,
  writeSyncedAccountVaultBindings,
  type CredentialProvider,
} from "../../src/browser/credential-provider";
import { observePageAuth } from "../../src/browser/page/auth-observation";
import { TakeoverSessionManager } from "../../src/browser/takeover-session";
import { LiveChallengeBanner } from "../../portal/src/components/LiveChallengeBanner";
import type { PortalAdapter, PortalProfile } from "../../portal/src/types";
import { partitionNotificationRecoveries } from "../../portal/src/utils/workspace";

const mockCliProvider: CredentialProvider = {
  kind: "cli",
  executable: process.execPath,
  args: ["-e", "console.log('ok')"],
  checks: [],
  valuePath: [],
};

describe("Vault wildcard bindings & zero-trust account binding sync", () => {
  test("matches profile:'*' and synced-account-vault-bindings.json across profiles without duplicating local overrides", () => {
    const homeDir = mkdtempSync(path.join(tmpdir(), "hh-vault-wildcard-"));
    try {
      writeFileSync(
        path.join(homeDir, "credential-providers.json"),
        JSON.stringify({
          providers: { testvault: mockCliProvider },
          providerOrder: ["testvault"],
          logins: [
            {
              profile: "*",
              flow: "heuristic",
              origin: "https://login.yahoo.com",
              username: "alice@yahoo.com",
              passwordKey: "BROWSER_YAHOO_ALICE",
              label: "Yahoo (All Profiles)",
            },
            {
              profile: "work",
              flow: "heuristic",
              origin: "https://login.yahoo.com",
              username: "alice@yahoo.com",
              passwordKey: "BROWSER_YAHOO_WORK",
              label: "Yahoo (Work Override)",
            },
          ],
        }),
      );

      // Simulate synced non-secret bindings pulled from another node in the same HansOnHub account
      // (even if the other node used a different provider name, the local node resolves via its own provider).
      writeSyncedAccountVaultBindings(homeDir, [
        {
          id: "avb_synced_dynadot",
          profile_scope: "*",
          origin: "https://www.dynadot.com",
          kind: "login",
          flow: "heuristic",
          provider_hint: "other_node_vault",
          username: "alice@yahoo.com",
          label: "Dynadot (Account Synced)",
          secret_key: "BROWSER_DYNADOT_ALICE",
        },
        {
          id: "avb_synced_yahoo_dup",
          profile_scope: "*",
          origin: "https://login.yahoo.com",
          kind: "login",
          flow: "heuristic",
          provider_hint: "other_node_vault",
          username: "alice@yahoo.com",
          label: "Yahoo (Synced Dup)",
          secret_key: "BROWSER_YAHOO_SYNCED",
        },
      ]);

      // Any profile inherits the wildcard binding + IdP-bound mail.yahoo.com + synced Dynadot binding.
      const defaultYahoo = listVaultAccounts(homeDir, "default", "https://mail.yahoo.com");
      expect(defaultYahoo).toHaveLength(1);
      expect(defaultYahoo[0]?.label).toBe("Yahoo (All Profiles)");
      expect(defaultYahoo[0]?.scope).toBe("idp_bound");

      // Profile-specific binding wins over wildcard and synced without duplicate collision.
      const workYahoo = listVaultAccounts(homeDir, "work", "https://login.yahoo.com");
      expect(workYahoo).toHaveLength(1);
      expect(workYahoo[0]?.label).toBe("Yahoo (Work Override)");

      // Synced account binding resolves locally on any profile.
      const syncedDynadot = listVaultAccounts(homeDir, "fresh-profile", "https://www.dynadot.com");
      expect(syncedDynadot).toHaveLength(1);
      expect(syncedDynadot[0]?.label).toBe("Dynadot (Account Synced)");

      // Cloud sync export contains strictly non-secret metadata.
      const exported = readLocalVaultBindingsForCloudSync(homeDir);
      expect(exported.length).toBeGreaterThanOrEqual(1);
      expect(exported[0]?.profile_scope).toBe("*");
      expect(exported[0]?.secret_key).toMatch(/^BROWSER_YAHOO_/);
    } finally {
      rmSync(homeDir, { recursive: true, force: true });
    }
  });
});

describe("Takeover CDP dynamic viewport resize & activeInput detection", () => {
  test("applies Emulation.setDeviceMetricsOverride on resize, returns activeInput, and clears override on stop", async () => {
    const cdpCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const mockCdp = {
      on: () => {},
      send: async (method: string, params?: Record<string, unknown>) => {
        cdpCalls.push({ method, params });
        if (method === "Page.captureScreenshot") {
          return { data: Buffer.from("jpeg-bytes").toString("base64") };
        }
        return {};
      },
      detach: async () => {},
    } as unknown as CDPSession;

    const mockPage = {
      isClosed: () => false,
      url: () => "https://login.yahoo.com/",
      title: async () => "Sign in | Yahoo",
      viewportSize: () => ({ width: 1440, height: 1000 }),
      once: () => {},
      off: () => {},
      context: () => ({ newCDPSession: async () => mockCdp }),
      evaluate: async () => ({ editable: true, inputType: "email" }),
    } as unknown as Page;

    const manager = new TakeoverSessionManager();
    const initial = await manager.start("work", mockPage, {
      viewport: { width: 390, height: 780, deviceScaleFactor: 2, isMobile: true },
    });
    expect(initial.width).toBe(390);
    expect(initial.height).toBe(780);
    expect(initial.activeInput).toEqual({ editable: true, inputType: "email" });
    expect(cdpCalls.some((c) => c.method === "Emulation.setDeviceMetricsOverride" && c.params?.width === 390 && c.params?.mobile === true)).toBe(true);

    const resized = await manager.dispatchInput(
      "work",
      { type: "resize", width: 1280, height: 800, deviceScaleFactor: 1.5, isMobile: false },
      { settleMs: 0 },
    );
    expect(resized?.width).toBe(1280);
    expect(resized?.height).toBe(800);

    await manager.stop("work");
    expect(cdpCalls.some((c) => c.method === "Emulation.clearDeviceMetricsOverride")).toBe(true);
  });
});

describe("Auth observation passive reCAPTCHA & QR/notification UI polish", () => {
  test("does not flag passive reCAPTCHA enterprise anchor/bframe on a usable username-first sign-in form as auth_challenge_detected", async () => {
    const fakePage = {
      isClosed: () => false,
      url: () => "https://login.yahoo.com/?.src=ym",
      frames: () => [
        { url: () => "https://login.yahoo.com/?.src=ym" },
        { url: () => "https://www.google.com/recaptcha/enterprise/anchor?k=test" },
        { url: () => "https://www.google.com/recaptcha/enterprise/bframe?k=test" },
      ],
      evaluate: async () => ({
        hasErrorPanel: false,
        hasVisiblePassword: false,
        hasVisibleIdentifierInput: true,
        hasVisibleLoginForm: true,
        hasLoginPassword: false,
        hasDedicatedSignInForm: false,
        hasVisibleChallenge: false,
        hasFederatedLogin: true,
        hasHeaderLoginCta: false,
        trimmedText: "Sign in to Yahoo Mail Username or email Next",
        bodyTextLength: 44,
        hasInteractiveContent: true,
      }),
    } as unknown as Page;

    const obs = await observePageAuth(fakePage, 200);
    expect(obs.status).toBe("needs_reauth");
    expect(obs.advisory?.signal_reason).toBe("sign_in_route");
  });

  test("LiveChallengeBanner hides blank View QR modal trigger when qrDataUrl is absent", () => {
    const adapter = { mode: "cloud" } as unknown as PortalAdapter;
    const html = renderToStaticMarkup(
      createElement(LiveChallengeBanner, {
        adapter,
        formatClientName: () => "Executor",
        onRefresh: () => {},
        challenges: [
          {
            id: "ch-qr-1",
            kind: "qr_opaque",
            clientId: "c1",
            profileId: "p1",
            host: "mail.yahoo.com",
            createdAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        ],
      }),
    );
    expect(html).toContain("QR image unavailable");
    expect(html).not.toContain("View QR");
  });

  test("partitionNotificationRecoveries allows dismissing non-paused needs_reauth alerts while protecting paused profiles", () => {
    const now = Date.now();
    const recentIso = new Date(now - 30_000).toISOString();
    const nodes = [
      { id: "n1", status: "online" },
    ];
    const nonPaused: PortalProfile = {
      id: "p-free",
      nodeId: "n1",
      name: "Free Profile",
      healthStatus: "needs_reauth",
      updatedAt: recentIso,
    };
    const paused: PortalProfile = {
      id: "p-paused",
      nodeId: "n1",
      name: "Paused Profile",
      healthStatus: "waiting_for_login",
      updatedAt: recentIso,
      recovery: { paused: true, pending: null, pausedAt: recentIso },
    };
    const sig = (p: PortalProfile) => `${p.nodeId}:${p.id}`;
    const dismissed = new Set([sig(nonPaused), sig(paused)]);
    const result = partitionNotificationRecoveries([nonPaused, paused], dismissed, sig, nodes, now);
    // Non-paused alert is dismissed cleanly; actively paused profile stays protected.
    expect(result.visible.map((p) => p.id)).toEqual(["p-paused"]);
  });
});
