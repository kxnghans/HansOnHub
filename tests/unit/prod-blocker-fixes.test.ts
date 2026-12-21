import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "playwright-core";
import { CloudSupabaseAdapter } from "../../portal/src/adapters/cloud";
import { readPage } from "../../src/browser/page-ops";
import { PlaywrightBrowserRuntime } from "../../src/browser/runtime";
import { CloudSyncCoordinator } from "../../src/cloud/coordinator";
import { resolveControls, type Controls } from "../../src/contracts/controls";
import { PolicyEvaluator } from "../../src/core/policy";
import { SqliteStateStore } from "../../src/core/store";
import { FakeBrowserRuntime } from "./server/fakes";

const tempDirs: string[] = [];
function createTempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hansonhub-prod-blockers-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createAsyncChallengePage(scenario: "context-retry" | "post-scan" | "mid-aria"): Page {
  let stage = 0;
  const challengeText = "Check your phone. Tap 47 to approve sign-in.";
  const makeRefHandle = (text: string) => ({
    evaluate: async () => ({ role: "button", name: text }),
    dispose: async () => {},
  });
  let extractAttempt = 0;
  let evaluateCalls = 0;
  const isChallengeActive = () => {
    if (scenario === "context-retry") return extractAttempt >= 2;
    if (scenario === "post-scan") return evaluateCalls >= 2;
    return stage >= 1;
  };

  const fakeFrame = {
    url: () => "https://accounts.example.com/verify",
    isDetached: () => false,
    $$: async () => (isChallengeActive() ? [makeRefHandle("Approve 47 on phone")] : [makeRefHandle("Continue")]),
  };

  const page = {
    url: () => "https://accounts.example.com/verify",
    isClosed: () => false,
    waitForLoadState: async () => {},
    title: async () => (isChallengeActive() ? "Tap 47 to verify" : "Verify sign-in"),
    frames: () => [fakeFrame],
    context: () => ({ pages: () => [page] }),
    locator: () => ({
      ariaSnapshot: async () => {
        if (scenario === "mid-aria") stage = 1;
        return isChallengeActive() ? `- heading "Check your phone. Tap 47"` : `- heading "Loading verification"`;
      },
      first: () => ({ isVisible: async () => false }),
    }),
    evaluate: async (fn: unknown, arg?: Record<string, unknown>) => {
      evaluateCalls += 1;
      const fnSource = String(fn);
      if (fnSource.includes("__hansonhubTransientRedaction")) {
        return { secrets: [], qrPayloads: [], pushNumbers: [], hasPush: false };
      }
      // Auth/SPA observer evaluate calls (returns signals object)
      if (fnSource.includes("hasPasswordInput")) {
        return {
          hasPasswordInput: false,
          hasEmailInput: false,
          hasSignInHeading: false,
          hasHeaderSignInLink: false,
          hasSignOutIndicator: false,
          hasCaptcha: false,
          hasOtpChallenge: false,
          hasQrChallenge: false,
          hasPushChallenge: false,
          hasSsoButtons: false,
          hasVisibleLoginForm: false,
          hasUnauthBanner: false,
          visibleTextLength: 60,
          bodySnippet: "Verify your sign-in",
        };
      }
      // Atomic text+redaction extraction call in readPage
      if (arg && typeof arg.limit === "number") {
        extractAttempt += 1;
        if (scenario === "context-retry" && extractAttempt === 1) {
          throw new Error("Execution context was destroyed, most likely because of a navigation");
        }
        const active = isChallengeActive();
        const text = active
          ? challengeText.replace(/\b47\b/g, "[REDACTED_CHALLENGE]")
          : "Preparing verification...";
        return {
          text,
          scan: {
            secrets: [],
            qrPayloads: [],
            pushNumbers: active ? ["47"] : [],
            hasPush: active,
          },
        };
      }
      // Standalone scanPageRedactions call
      const active = isChallengeActive();
      return {
        secrets: [],
        qrPayloads: [],
        pushNumbers: active ? ["47"] : [],
        hasPush: active,
      };
    },
  };
  return page as unknown as Page;
}

describe("Production release blocker regressions", () => {
  test.each(["context-retry", "post-scan", "mid-aria"] as const)(
    "readPage redacts push numbers across %s async page transitions",
    async (scenario) => {
      const page = createAsyncChallengePage(scenario);
      const tab = {
        clientId: "agent-1",
        profileId: "work",
        page,
        popups: [],
        lastHttpStatus: 200,
        interceptor: { getRecentBlocked: () => [], getAllowedPopups: () => [] },
      } as unknown as Parameters<typeof readPage>[0]["tab"];
      const policy = {
        evaluateNavigation: () => ({ allowed: true, origin: "https://accounts.example.com", reasonCode: "OK" }),
      } as unknown as Parameters<typeof readPage>[0]["policy"];

      const res = await readPage({ tab, policy, options: { includeSnapshot: true } });
      expect(res.text).not.toContain("47");
      expect(res.title).not.toContain("47");
      expect(res.accessibilitySnapshot ?? "").not.toContain("47");
      expect((res.refs ?? []).map((r) => r.name).join(" ")).not.toContain("47");
      expect(res.challengeDetected).toBe(true);
    },
  );

  test("systemManagement approvals bind strictly to requested operation and surface exact Portal prompt", async () => {
    const home = createTempHome();
    const store = new SqliteStateStore(path.join(home, "state.db"));
    const policy = new PolicyEvaluator(store);
    const runtime = new PlaywrightBrowserRuntime({ homeDir: home, policy, store });
    try {
      const profile = store.createProfile({ name: "work", userDataDir: path.join(home, "profiles", "work") });
      const cur = store.controls.read();
      store.controls.save(cur.revision, {
        ...cur.controls,
        profiles: { ...cur.controls.profiles, [profile.id]: { autoLaunch: true } },
      });
      const fakePage = { isClosed: () => false, url: () => "about:blank" };
      const fakeContext = {
        pages: () => [fakePage],
        close: async () => {},
      };
      // Register a running profile handle on the launcher so both restart and stop hit the systemManagement gate.
      (runtime as unknown as {
        launcher: { getAttachedHandle: (id: string) => unknown };
      }).launcher.getAttachedHandle = (id: string) =>
        id === profile.id
          ? {
              profileId: profile.id,
              context: fakeContext,
              startupPage: fakePage,
              state: { headless: true },
              launchedAt: new Date().toISOString(),
            }
          : null;

      // 1. Request restart -> creates challenge bound to system:restart.
      let restartChallengeId = "";
      try {
        await runtime.restartProfileForClient("client-a", profile.id, { mode: "restart" });
      } catch (err) {
        restartChallengeId = String((err as { details?: { challengeId?: string } }).details?.challengeId ?? "");
      }
      expect(restartChallengeId).toBeTruthy();

      // Verify Portal challenge payload carries exact operation & promptText.
      const listed = runtime.listAuthChallenges().find((c) => c.id === restartChallengeId);
      expect(listed?.kind).toBe("auto_launch");
      expect(listed?.operation).toBe("system:restart");
      expect(String(listed?.promptText ?? "")).toContain("restarting");

      // 2. Approve the restart challenge.
      const approveRes = await runtime.respondAuthChallenge(restartChallengeId, { action: "approve" });
      expect(approveRes.ok).toBe(true);

      // 3. Request stop with same client & profile -> MUST NOT reuse restart approval!
      let stopChallengeId = "";
      try {
        await runtime.restartProfileForClient("client-a", profile.id, { mode: "stop" });
      } catch (err) {
        stopChallengeId = String((err as { details?: { challengeId?: string } }).details?.challengeId ?? "");
      }
      expect(stopChallengeId).toBeTruthy();
      expect(stopChallengeId).not.toBe(restartChallengeId);

      const stopListed = runtime.listAuthChallenges().find((c) => c.id === stopChallengeId);
      expect(stopListed?.kind).toBe("auto_launch");
      expect(stopListed?.operation).toBe("system:stop");
      expect(String(stopListed?.promptText ?? "")).toContain("stopping");
    } finally {
      await runtime.detachAll();
      store.close();
    }
  });

  test("CloudSupabaseAdapter.saveControls sanitizes all scopes for <= beta.15 nodes at the persistence boundary", async () => {
    const prevWindow = (globalThis as unknown as { window?: unknown }).window;
    (globalThis as unknown as { window: unknown }).window = {
      location: { hostname: "hansonhub.dev", search: "" },
    };
    try {
      const adapter = new CloudSupabaseAdapter();
      const sentPayloads: Array<{ path: string; body: Record<string, unknown> }> = [];
      (adapter as unknown as {
        supa: (path: string, init?: RequestInit) => Promise<unknown>;
      }).supa = async (reqPath: string, init?: RequestInit) => {
        if (reqPath.startsWith("/rest/v1/nodes?select=daemon_version")) {
          return [{ daemon_version: reqPath.includes("node-beta15") ? "0.1.0-beta.15" : "0.1.0-beta.16" }];
        }
        sentPayloads.push({ path: reqPath, body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
        return { ok: true };
      };

      const controls: Controls = {
        hub: { strictMode: true, systemManagement: "block", autoUpdate: true },
        node: { keepAwake: "running", securityConfig: "block" },
        profiles: { work: { autoLaunchBrowser: "ask", internalPages: "block" } },
        sites: { "https://bank.example": { write: false, securityConfig: "block" } },
        clients: { "agent-1": { enabled: true, systemManagement: "block" } },
        advanced: [],
        grants: [],
      };

      await adapter.saveControls("node-beta15", { controls, revision: 1, applied: 1 });
      await adapter.saveControls("node-beta16", { controls, revision: 1, applied: 1 });

      const beta15Controls = sentPayloads[0]!.body.p_controls as Controls;
      expect(beta15Controls.hub.strictMode).toBe(true);
      expect(beta15Controls.hub.systemManagement).toBeUndefined();
      expect(beta15Controls.hub.autoUpdate).toBeUndefined();
      expect(beta15Controls.sites?.["https://bank.example"]?.securityConfig).toBeUndefined();
      expect(beta15Controls.sites?.["https://bank.example"]?.write).toBe(false);
      expect(beta15Controls.clients?.["agent-1"]?.systemManagement).toBeUndefined();
      expect(beta15Controls.clients?.["agent-1"]?.enabled).toBe(true);

      const beta16Controls = sentPayloads[1]!.body.p_controls as Controls;
      expect(beta16Controls.hub.systemManagement).toBe("block");
      expect(beta16Controls.sites?.["https://bank.example"]?.securityConfig).toBe("block");
      expect(beta16Controls.clients?.["agent-1"]?.systemManagement).toBe("block");
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as unknown as { window?: unknown }).window;
      } else {
        (globalThis as unknown as { window?: unknown }).window = prevWindow;
      }
    }
  });

  test("readPage redacts bracketed push numbers ([47]), same-origin iframe challenges, and long QR payloads in refs", async () => {
    const longQr = `https://auth.example.com/qr/${"x".repeat(180)}`;
    const makeRefHandle = (text: string) => ({
      evaluate: async () => ({ role: "button", name: text }),
      dispose: async () => {},
    });
    const mainFrame = {
      url: () => "https://accounts.example.com/verify",
      isDetached: () => false,
      $$: async () => [makeRefHandle(`Tap [47] to approve`)],
      evaluate: async () => ({ secrets: [], qrPayloads: [], pushNumbers: [], hasPush: false }),
    };
    const childFrame = {
      url: () => "https://accounts.example.com/embed-challenge",
      isDetached: () => false,
      $$: async () => [makeRefHandle(`Scan ${longQr} now`)],
      evaluate: async (fn: unknown) => {
        const src = String(fn);
        if (src.includes("__hansonhubTransientRedaction")) {
          return { secrets: [], qrPayloads: [], pushNumbers: [], hasPush: false };
        }
        return {
          secrets: [],
          qrPayloads: [longQr],
          pushNumbers: ["47"],
          hasPush: true,
        };
      },
    };
    const page = {
      url: () => "https://accounts.example.com/verify",
      isClosed: () => false,
      waitForLoadState: async () => {},
      title: async () => "Approve sign-in [47]",
      mainFrame: () => mainFrame,
      frames: () => [mainFrame, childFrame],
      context: () => ({ pages: () => [page] }),
      locator: () => ({
        ariaSnapshot: async () => `- heading "Check your phone. Tap [47] or open ${longQr}"`,
        first: () => ({ isVisible: async () => false }),
      }),
      evaluate: async (fn: unknown, arg?: Record<string, unknown>) => {
        const src = String(fn);
        if (src.includes("hasPasswordInput")) {
          return {
            hasPasswordInput: false,
            hasEmailInput: false,
            hasSignInHeading: false,
            hasHeaderSignInLink: false,
            hasSignOutIndicator: false,
            hasCaptcha: false,
            hasOtpChallenge: false,
            hasQrChallenge: false,
            hasPushChallenge: false,
            hasSsoButtons: false,
            hasVisibleLoginForm: false,
            hasUnauthBanner: false,
            visibleTextLength: 40,
            bodySnippet: "Check your phone. Tap [47]",
          };
        }
        if (src.includes("__hansonhubTransientRedaction")) {
          return { secrets: [], qrPayloads: [], pushNumbers: [], hasPush: false };
        }
        if (arg && typeof arg.limit === "number") {
          return {
            text: "Check your phone. Tap [47]",
            scan: { secrets: [], qrPayloads: [], pushNumbers: ["47"], hasPush: true },
          };
        }
        return { secrets: [], qrPayloads: [], pushNumbers: ["47"], hasPush: true };
      },
    } as unknown as Page;

    const tab = {
      clientId: "agent-1",
      profileId: "work",
      page,
      popups: [],
      lastHttpStatus: 200,
      interceptor: { getRecentBlocked: () => [], getAllowedPopups: () => [] },
    } as unknown as Parameters<typeof readPage>[0]["tab"];
    const policy = {
      evaluateNavigation: () => ({ allowed: true, origin: "https://accounts.example.com", reasonCode: "OK" }),
    } as unknown as Parameters<typeof readPage>[0]["policy"];

    const res = await readPage({ tab, policy, options: { includeSnapshot: true } });
    expect(res.text).not.toContain("47");
    expect(res.title).not.toContain("47");
    expect(res.accessibilitySnapshot ?? "").not.toContain("47");
    expect(res.accessibilitySnapshot ?? "").not.toContain("auth.example.com/qr/");
    const refNames = (res.refs ?? []).map((r) => r.name).join(" ");
    expect(refNames).not.toContain("47");
    expect(refNames).not.toContain("auth.example.com/qr/");
    expect(res.challengeDetected).toBe(true);
  });

  test("CloudSyncCoordinator reconciles newer remote renames with acknowledged operator_accounts.control_state and preserves newer local renames", async () => {
    const store = new SqliteStateStore(":memory:");
    const policy = new PolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    store.createProfile({ id: "work", name: "Work", userDataDir: "/tmp/hanson-work", autoLaunch: false });
    const uploadedProfiles: Array<{ profile_id?: string; display_name?: string }> = [];

    let remoteDisplayName = "Work Renamed";
    let remoteUpdatedAt = new Date(Date.now() + 60_000).toISOString();

    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(String(input));
      const method = init?.method ?? "GET";
      if (url.pathname === "/rest/v1/operator_accounts" && method === "GET") {
        return Response.json([
          {
            nodes_paused: false,
            control_state: {
              controls: store.controls.read().controls,
              revision: 1,
              applied: 1,
            },
          },
        ]);
      }
      if (url.pathname === "/rest/v1/nodes" && method === "PATCH") {
        return Response.json([{ id: "node-rename-1", status: "online" }]);
      }
      if (url.pathname === "/rest/v1/node_profiles" && method === "GET") {
        return Response.json([
          {
            node_id: "node-rename-1",
            profile_id: "work",
            display_name: remoteDisplayName,
            auto_launch: true,
            staging_enabled: true,
            settings_source: "cloud",
            updated_at: remoteUpdatedAt,
          },
        ]);
      }
      if (url.pathname === "/rest/v1/node_profiles" && method === "POST") {
        const body = JSON.parse(String(init?.body ?? "[]")) as Array<{ profile_id?: string; display_name?: string }>;
        if (Array.isArray(body)) uploadedProfiles.push(...body);
        return new Response(null, { status: 201 });
      }
      if (url.pathname.startsWith("/rest/v1/") && method === "GET") {
        return Response.json([]);
      }
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;

    const coordinator = new CloudSyncCoordinator({
      config: {
        supabaseUrl: "https://demo.supabase.co",
        supabaseAnonKey: "sb_publishable_demo_key_12345",
        nodeId: "node-rename-1",
        environment: "production",
      },
      accessToken: "operator-jwt-token-1234567890",
      store,
      browser,
      daemonVersion: "0.1.0-beta.16",
      fetchImpl: mockFetch,
    });

    // 1. Newer cloud display name reconciles cleanly even with acknowledged control_state,
    // without clobbering scoped autoLaunch/stagingEnabled.
    const result1 = await coordinator.syncOnce();
    expect(result1.synced).toBe(true);
    expect(store.getProfile("work")?.name).toBe("Work Renamed");
    expect(store.getProfile("work")?.autoLaunch).toBe(false);
    expect(uploadedProfiles.at(-1)?.display_name).toBe("Work Renamed");

    // 2. Older cloud display name must NOT overwrite a newer local rename.
    store.updateProfile("work", { name: "Local Newer Name" });
    remoteDisplayName = "Stale Cloud Name";
    remoteUpdatedAt = new Date(Date.now() - 60_000).toISOString();
    const result2 = await coordinator.syncOnce();
    expect(result2.synced).toBe(true);
    expect(store.getProfile("work")?.name).toBe("Local Newer Name");
    expect(uploadedProfiles.at(-1)?.display_name).toBe("Local Newer Name");
  });

  test("resolveControls enforces site-level securityConfig block when origin is supplied", () => {
    const controls: Controls = {
      hub: { securityConfig: "ask" },
      node: {},
      profiles: { work: {} },
      sites: { "https://strict.example": { securityConfig: "block" } },
      advanced: [],
      grants: [],
    };
    expect(resolveControls(controls, { profileId: "work", clientId: "agent-1" }).securityConfig).toBe("ask");
    expect(
      resolveControls(controls, { profileId: "work", clientId: "agent-1", origin: "https://strict.example" })
        .securityConfig,
    ).toBe("block");
  });
});
