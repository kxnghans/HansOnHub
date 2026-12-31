import { describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Page } from "playwright-core";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import { diagnoseMappedAccount, type CredentialProvider } from "../../src/browser/credential-provider";
import { PlaywrightBrowserRuntime } from "../../src/browser/runtime";
import { parseCliArgs, formatHelp } from "../../src/cli/args";
import { runCliCommand } from "../../src/cli/commands";
import { operatorSignIn } from "../../src/cli/operator-sign-in";
import type { HansonAdminClient } from "../../src/cli/client";
import { PolicyEvaluator, SqliteStateStore } from "../../src/core";
import { Recovery } from "../../src/core/recovery";
import { DaemonServer } from "../../src/server";
import {
  Recovery as PortalRecovery,
  createFrameRevisionGate,
  createSerialInputQueue,
  enqueueAtomicInputBatch,
  extractUnchangedMetadata,
  mergeUnchangedFrameMetadata,
  shouldForwardProxyKey,
  splitPasteIntoInputEvents,
} from "../../portal/src/components/Recovery";
import { SegmentedControl } from "../../portal/src/components/SegmentedControl";
import { WorkspaceView } from "../../portal/src/views/WorkspaceView";
import type { PortalAdapter, PortalProfile, PortalSnapshot } from "../../portal/src/types";
import {
  formatRelativeTime,
  getRecoveryNotificationState,
  isLiveTakeoverProfile,
  partitionNotificationRecoveries,
  sortByRecencyDesc,
  sortNotificationRecoveries,
} from "../../portal/src/utils/workspace";
import { snapshotsEqual } from "../../portal/src/utils/snapshot-diff";

const mockCliProvider: CredentialProvider = {
  kind: "cli",
  executable: process.execPath,
  args: ["-e", "console.log('fixture-secret')"],
  checks: [],
  valuePath: [],
};

describe("Track A — PROFILE_PAUSED deadlock, operator resume & binding diagnostics", () => {
  test("Recovery migrates legacy table to add paused_at and tracks pause/resume timestamps", () => {
    const db = new Database(":memory:");
    try {
      db.exec(`CREATE TABLE profiles (id TEXT PRIMARY KEY COLLATE NOCASE)`);
      db.exec(`INSERT INTO profiles(id) VALUES ('work')`);
      // Simulate pre-migration recovery table without paused_at.
      db.exec(`CREATE TABLE recovery (
        profile TEXT PRIMARY KEY COLLATE NOCASE REFERENCES profiles(id) ON DELETE CASCADE,
        paused INTEGER NOT NULL DEFAULT 0, pending TEXT, owner TEXT, origin TEXT,
        action TEXT, target TEXT, recorded_at TEXT)`);

      const recovery = new Recovery(db);
      expect(recovery.state("work").paused).toBe(false);
      expect(recovery.state("work").pausedAt).toBeNull();

      recovery.pause("work", "https://accounts.google.com");
      const pausedState = recovery.state("work");
      expect(pausedState.paused).toBe(true);
      expect(pausedState.origin).toBe("https://accounts.google.com");
      expect(typeof pausedState.pausedAt).toBe("string");
      expect(Number.isFinite(Date.parse(pausedState.pausedAt!))).toBe(true);

      // Pausing again preserves original pausedAt timestamp.
      const firstPausedAt = pausedState.pausedAt;
      recovery.pause("work", "https://play.google.com");
      expect(recovery.state("work").pausedAt).toBe(firstPausedAt);

      // begin() while paused emits actionable PROFILE_PAUSED guidance.
      expect(() => recovery.begin("work", "client-a", "https://play.google.com")).toThrow(
        /hansonhub profile resume work/,
      );

      recovery.resume("work", null);
      expect(recovery.state("work").paused).toBe(false);
      expect(recovery.state("work").pausedAt).toBeNull();
    } finally {
      db.close();
    }
  });

  test("tryZeroTapLocalLogin clears recovery.paused when localLogin fails or throws", async () => {
    const store = new SqliteStateStore(":memory:");
    const homeDir = mkdtempSync(path.join(tmpdir(), "hh-zerotap-clean-"));
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: homeDir });
      const created = store.createClient("CLI");
      const clientId = created.client.id;
      store.upsertPolicy({
        clientId,
        profileId: "work",
        origin: "https://example.test",
        readAllowed: true,
        interactMode: "approve",
        grantedBy: "operator",
      });
      const ctrl = store.controls.read();
      store.controls.save(ctrl.revision, {
        ...ctrl.controls,
        hub: { ...ctrl.controls.hub, agentSecretsSignIn: "allow" },
      });
      writeFileSync(
        path.join(homeDir, "credential-providers.json"),
        JSON.stringify({
          providers: { test: mockCliProvider },
          logins: [
            {
              profile: "work",
              provider: "test",
              flow: "form",
              username: "tester",
              passwordKey: "pw",
              loginUrl: "https://example.test/login",
              usernameSelector: "#u",
              passwordSelector: "#p",
              accountSelector: "#a",
              submitSelector: "#go",
              unattended: true,
            },
          ],
        }),
      );

      const policy = new PolicyEvaluator(store);
      const runtime = new PlaywrightBrowserRuntime({ homeDir, store, policy });
      const internal = runtime as unknown as {
        opQueues: Map<string, Promise<unknown>>;
        tryZeroTapLocalLogin: (
          clientId: string,
          safeId: string,
          tab: { page: { context: () => { newPage: () => Promise<Page> } } },
          origin: string,
          targetUrl: string,
        ) => Promise<boolean>;
      };
      internal.opQueues.set(`work:${clientId}`, Promise.resolve());

      // Case 1: newPage returns a page whose goto throws (simulating localLogin failure).
      let closed = false;
      const failingPage = {
        goto: async () => {
          throw new Error("Navigation aborted");
        },
        close: async () => {
          closed = true;
        },
      } as unknown as Page;

      const ok1 = await internal.tryZeroTapLocalLogin(
        clientId,
        "work",
        { page: { context: () => ({ newPage: async () => failingPage }) } },
        "https://example.test",
        "https://example.test/dashboard",
      );
      expect(ok1).toBe(false);
      expect(closed).toBe(true);
      expect(store.recovery.state("work").paused).toBe(false);
      expect(store.recovery.state("work").pausedAt).toBeNull();

      // Case 2: context().newPage() itself throws after pause().
      const runtime2 = new PlaywrightBrowserRuntime({ homeDir, store, policy });
      const internal2 = runtime2 as unknown as typeof internal;
      internal2.opQueues.set(`work:${clientId}`, Promise.resolve());
      await expect(
        internal2.tryZeroTapLocalLogin(
          clientId,
          "work",
          {
            page: {
              context: () => ({
                newPage: async () => {
                  throw new Error("Context crashed");
                },
              }),
            },
          },
          "https://example.test",
          "https://example.test/dashboard",
        ),
      ).rejects.toThrow("Context crashed");
      expect(store.recovery.state("work").paused).toBe(false);
    } finally {
      store.close();
      rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test("resumeProfile supports post-login Google redirect and explicit force-resume while preserving strict pending writes", async () => {
    const store = new SqliteStateStore(":memory:");
    const homeDir = mkdtempSync(path.join(tmpdir(), "hh-resume-redirect-"));
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: homeDir });
      const runtime = new PlaywrightBrowserRuntime({ homeDir, store, policy: new PolicyEvaluator(store) });

      const fakeContext = { pages: () => [] as Page[] };
      const redirectedAuthPage = {
        isClosed: () => false,
        context: () => fakeContext,
        url: () => "https://play.google.com/console/u/0/developers",
        title: async () => "Google Play Console",
        evaluate: async () => ({
          hasPasswordInput: false,
          hasEmailOnlyLogin: false,
          hasLoginForm: false,
          hasSignOutIndicator: true,
          hasSignInButton: false,
          hasAccountIndicator: true,
          bodyText: "Account settings Sign out",
        }),
        close: async () => {},
        goto: async () => {},
      } as unknown as Page;

      const internal = runtime as unknown as {
        launcher: unknown;
        takeoverPages: Map<string, Page>;
        takeoverSessions: { stop: (id: string) => Promise<void>; isActive: (id: string) => boolean };
      };
      internal.launcher = {
        attachProfile: async () => ({ headless: true }),
        getAttachedHandle: () => ({ context: fakeContext, state: { headless: true } }),
        detachAll: async () => {},
      };

      // 1. Post-login redirect from accounts.google.com -> play.google.com resumes cleanly without force.
      store.recovery.pause("work", "https://accounts.google.com");
      internal.takeoverPages.set("work", redirectedAuthPage);
      await runtime.resumeProfile("work", null, "https://accounts.google.com");
      expect(store.recovery.state("work").paused).toBe(false);

      // 2. Force-resume with pending === null clears a pause even with no dedicated takeover tab.
      store.recovery.pause("work", "https://accounts.google.com");
      internal.takeoverPages.delete("work");
      await runtime.resumeProfile("work", null, "https://accounts.google.com");
      expect(store.recovery.state("work").paused).toBe(false);
      store.recovery.pause("work", "https://accounts.google.com");
      await runtime.resumeProfile("work", null, "https://accounts.google.com", { force: true });
      expect(store.recovery.state("work").paused).toBe(false);

      // 3. Strict pending-write enforcement: force: true NEVER bypasses pending !== state.pending.
      const opId = store.recovery.begin("work", "client-a", "https://example.test", { action: "click" });
      store.recovery.pause("work", "https://example.test");
      await expect(
        runtime.resumeProfile("work", null, "https://example.test", { force: true }),
      ).rejects.toThrow(/interrupted write/);
      expect(store.recovery.state("work").paused).toBe(true);
      expect(store.recovery.state("work").pending).toBe(opId);
    } finally {
      store.close();
      rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test("restartProfileForClient allows headed recovery from a headless paused profile without deadlocking", async () => {
    const store = new SqliteStateStore(":memory:");
    const homeDir = mkdtempSync(path.join(tmpdir(), "hh-headed-recovery-"));
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: homeDir });
      const ctrl = store.controls.read();
      store.controls.save(ctrl.revision, {
        ...ctrl.controls,
        hub: { ...ctrl.controls.hub, systemManagement: "allow", runInBackground: "auto" },
      });
      const runtime = new PlaywrightBrowserRuntime({ homeDir, store, policy: new PolicyEvaluator(store) });
      const fakeContext = { pages: () => [] as Page[] };
      let currentHeadless = true;
      const internal = runtime as unknown as {
        launcher: unknown;
        stopProfileBrowser: (id: string) => Promise<boolean>;
        launchProfile: (id: string, opts?: { headless?: boolean }) => Promise<{ headless: boolean }>;
      };
      internal.launcher = {
        getAttachedHandle: () => ({ context: fakeContext, state: { headless: currentHeadless } }),
        detachAll: async () => {},
      };
      internal.stopProfileBrowser = async () => true;
      internal.launchProfile = async (_id, opts) => {
        currentHeadless = opts?.headless === true;
        return { headless: currentHeadless };
      };

      store.recovery.pause("work", "https://accounts.google.com");

      // An orphaned pause does not veto a permission-approved restart.
      expect((await runtime.restartProfileForClient("client-a", "work", { mode: "headless" })).mode).toBe("headless");
      store.recovery.pause("work", "https://accounts.google.com");

      // Switching headless -> headed succeeds without throwing PROFILE_PAUSED catch-22.
      const prevDisplay = process.env.DISPLAY;
      const prevHeadless = process.env.HANSONHUB_HEADLESS;
      process.env.DISPLAY = prevDisplay || ":99";
      delete process.env.HANSONHUB_HEADLESS;
      try {
        const result = await runtime.restartProfileForClient("client-a", "work", { mode: "headed" });
        expect(result.restarted).toBe(true);
        expect(result.mode).toBe("headed");
        expect(result.headless).toBe(false);
      } finally {
        if (prevDisplay === undefined) delete process.env.DISPLAY;
        else process.env.DISPLAY = prevDisplay;
        if (prevHeadless === undefined) delete process.env.HANSONHUB_HEADLESS;
        else process.env.HANSONHUB_HEADLESS = prevHeadless;
      }
    } finally {
      store.close();
      rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test("CLI args/help/commands support `hansonhub profile resume <id> [--force] [--json]` against loopback Admin API", async () => {
    expect(parseCliArgs(["profile", "resume", "mac"])).toEqual({
      command: "profile",
      subcommand: "resume",
      profileId: "mac",
      force: false,
      port: undefined,
      json: false,
    });
    expect(
      parseCliArgs(["profile", "resume", "mac", "--force", "--origin", "https://accounts.google.com", "--json"]),
    ).toEqual({
      command: "profile",
      subcommand: "resume",
      profileId: "mac",
      origin: "https://accounts.google.com",
      force: true,
      port: undefined,
      json: true,
    });
    expect(formatHelp()).toContain("hansonhub profile resume <id>");

    const homeDir = mkdtempSync(path.join(tmpdir(), "hh-cli-resume-"));
    const store = new SqliteStateStore(path.join(homeDir, "state.sqlite"));
    const policy = new PolicyEvaluator(store);
    const runtime = new PlaywrightBrowserRuntime({ homeDir, store, policy });
    // Stub attachProfile so the in-process daemon test never spawns Chromium.
    runtime.attachProfile = async () => null;
    const daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser: runtime,
    });
    await daemon.start();
    try {
      store.createProfile({ id: "mac", name: "Mac", userDataDir: path.join(homeDir, "mac") });
      store.recovery.pause("mac", "https://accounts.google.com");
      expect(store.recovery.state("mac").paused).toBe(true);

      let out = "";
      const code = await runCliCommand(
        {
          command: "profile",
          subcommand: "resume",
          profileId: "mac",
          force: true,
          port: daemon.port,
          json: true,
        },
        { homeDir, stdout: (chunk) => { out += chunk; } },
      );
      expect(code).toBe(0);
      const parsed = JSON.parse(out) as { profileId: string; paused: boolean; resumed: boolean };
      expect(parsed.profileId).toBe("mac");
      expect(parsed.paused).toBe(false);
      expect(parsed.resumed).toBe(true);
      expect(store.recovery.state("mac").paused).toBe(false);

      // Pending write is NOT cleared by CLI resume.
      store.recovery.begin("mac", "client-a", "https://example.test", { action: "click" });
      store.recovery.pause("mac", "https://example.test");
      await expect(
        runCliCommand(
          {
            command: "profile",
            subcommand: "resume",
            profileId: "mac",
            force: true,
            port: daemon.port,
            json: true,
          },
          { homeDir, stdout: () => {} },
        ),
      ).rejects.toThrow(/interrupted write/);
      expect(store.recovery.state("mac").paused).toBe(true);
    } finally {
      await daemon.stop();
      store.close();
      rmSync(homeDir, { recursive: true, force: true });
    }
  });

  test("diagnoseMappedAccount & operatorSignIn split missing-binding, ambiguous-binding, and provider-disabled", async () => {
    const home = mkdtempSync(path.join(tmpdir(), "hh-google-diag-"));
    const fakeClient = {
      vaultControls: async () => [] as Array<{ id: string; enabled: boolean }>,
    } as unknown as HansonAdminClient;
    try {
      // 1. Missing config -> missing-binding.
      expect(diagnoseMappedAccount(home, "work")).toEqual({
        ok: false,
        reason: "missing-binding",
        matchedCount: 0,
        matchedAccounts: [],
      });
      expect(await operatorSignIn(fakeClient, home, "work", false)).toBe("missing-binding");

      // 2. Ambiguous Google bindings -> ambiguous-binding with matched count & accounts.
      writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify({
          providers: { vaultA: mockCliProvider },
          logins: [
            { profile: "work", provider: "vaultA", flow: "google", username: "one@example.com", passwordKey: "k1" },
            { profile: "work", provider: "vaultA", flow: "google", username: "two@example.com", passwordKey: "k2" },
          ],
        }),
      );
      const amb = diagnoseMappedAccount(home, "work");
      expect(amb).toEqual({
        ok: false,
        reason: "ambiguous-binding",
        matchedCount: 2,
        matchedAccounts: ["one@example.com", "two@example.com"],
      });
      expect(await operatorSignIn(fakeClient, home, "work", false)).toBe(
        "ambiguous-binding (2 accounts: one@example.com, two@example.com)",
      );

      // 3. Disabled provider -> provider-disabled.
      writeFileSync(
        path.join(home, "credential-providers.json"),
        JSON.stringify({
          providers: { vaultA: mockCliProvider },
          logins: [
            { profile: "work", provider: "vaultA", flow: "google", username: "one@example.com", passwordKey: "k1" },
          ],
        }),
      );
      const disabledDiag = diagnoseMappedAccount(home, "work", undefined, [{ id: "vaultA", enabled: false }]);
      expect(disabledDiag.ok).toBe(false);
      if (!disabledDiag.ok) {
        expect(disabledDiag.reason).toBe("provider-disabled");
        expect(disabledDiag.disabledProviders).toEqual(["vaultA"]);
      }
      const disabledClient = {
        vaultControls: async () => [{ id: "vaultA", enabled: false }],
      } as unknown as HansonAdminClient;
      expect(await operatorSignIn(disabledClient, home, "work", false)).toBe("provider-disabled");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("Track B — Autofill Google awareness & specific error diagnostics", () => {
  test("autofill returns specific no_binding and ambiguous_binding error codes instead of generic copy", async () => {
    const store = new SqliteStateStore(":memory:");
    const homeDir = mkdtempSync(path.join(tmpdir(), "hh-autofill-diag-"));
    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: homeDir });
      const runtime = new PlaywrightBrowserRuntime({ homeDir, store, policy: new PolicyEvaluator(store) });
      const fakeContext = { pages: () => [] as Page[] };
      const fakePage = {
        isClosed: () => false,
        context: () => fakeContext,
        url: () => "https://accounts.google.com/v3/signin",
      } as unknown as Page;

      const internal = runtime as unknown as {
        launcher: unknown;
        takeoverPages: Map<string, Page>;
      };
      internal.launcher = {
        getAttachedHandle: () => ({ context: fakeContext, state: { headless: true } }),
      };
      store.recovery.pause("work", "https://accounts.google.com");
      internal.takeoverPages.set("work", fakePage);

      // No binding configured -> no_binding.
      try {
        await runtime.autofill("work", "https://accounts.google.com");
        throw new Error("Expected autofill to throw");
      } catch (err) {
        const he = err as { code?: string; message?: string; details?: { reasonCode?: string } };
        expect(he.code).toBe("SESSION_EXPIRED");
        expect(he.details?.reasonCode).toBe("no_binding");
        expect(he.message).toContain("No local vault login binding");
      }

      // Ambiguous Google bindings -> ambiguous_binding.
      writeFileSync(
        path.join(homeDir, "credential-providers.json"),
        JSON.stringify({
          providers: { vaultA: mockCliProvider },
          logins: [
            { profile: "work", provider: "vaultA", flow: "google", username: "a@example.com", passwordKey: "k1" },
            { profile: "work", provider: "vaultA", flow: "google", username: "b@example.com", passwordKey: "k2" },
          ],
        }),
      );
      try {
        await runtime.autofill("work", "https://accounts.google.com");
        throw new Error("Expected autofill to throw");
      } catch (err) {
        const he = err as { details?: { reasonCode?: string }; message?: string };
        expect(he.details?.reasonCode).toBe("ambiguous_binding");
        expect(he.message).toContain("Multiple Google vault bindings");
      }
    } finally {
      store.close();
      rmSync(homeDir, { recursive: true, force: true });
    }
  });
});

describe("Track C & D — Unified Notifications, protected Clear all, timestamps & silent polling", () => {
  const makeProfile = (overrides: Partial<PortalProfile>): PortalProfile => ({
    id: "work",
    nodeId: "node-1",
    name: "Work",
    healthStatus: "authenticated",
    ...overrides,
  });

  test("partitionNotificationRecoveries protects live paused/pending takeovers from dismissal and sorts by urgency + recency", () => {
    const now = Date.now();
    const olderPaused = makeProfile({
      id: "older-paused",
      name: "Older Paused",
      healthStatus: "waiting_for_login",
      recovery: { paused: true, pending: null, pausedAt: new Date(now - 600_000).toISOString() },
    });
    const newerPaused = makeProfile({
      id: "newer-paused",
      name: "Newer Paused",
      healthStatus: "waiting_for_login",
      recovery: { paused: true, pending: null, pausedAt: new Date(now - 60_000).toISOString() },
    });
    const pendingWrite = makeProfile({
      id: "pending-write",
      name: "Pending Write",
      healthStatus: "waiting_for_login",
      recovery: {
        paused: true,
        pending: "00000000-0000-4000-8000-000000000001",
        recordedAt: new Date(now - 180_000).toISOString(),
      },
    });
    const infoProfile = makeProfile({
      id: "info-manual",
      name: "Manual Session",
      healthStatus: "authenticated",
    });

    const sig = (p: PortalProfile) => `${p.nodeId}:${p.id}`;
    // Even if every signature is placed in dismissed, live paused/pending profiles MUST remain visible!
    const dismissedAll = new Set([sig(olderPaused), sig(newerPaused), sig(pendingWrite), sig(infoProfile)]);
    const { visible, live, clearable } = partitionNotificationRecoveries(
      [infoProfile, olderPaused, newerPaused, pendingWrite],
      dismissedAll,
      sig,
    );

    expect(live.map((p) => p.id)).toEqual(["pending-write", "newer-paused", "older-paused"]);
    expect(visible.map((p) => p.id)).toEqual(["pending-write", "newer-paused", "older-paused"]);
    expect(clearable).toEqual([]);
    expect(isLiveTakeoverProfile(pendingWrite)).toBe(true);
    expect(isLiveTakeoverProfile(infoProfile)).toBe(false);

    // Without dismissal, infoProfile appears last and IS clearable.
    const undismissed = partitionNotificationRecoveries(
      [infoProfile, olderPaused, newerPaused, pendingWrite],
      new Set(),
      sig,
    );
    expect(undismissed.visible.map((p) => p.id)).toEqual([
      "pending-write",
      "newer-paused",
      "older-paused",
      "info-manual",
    ]);
    expect(undismissed.clearable.map((p) => p.id)).toEqual(["info-manual"]);

    // Recency sorting for approvals/proposals puts newest createdAt first.
    const sortedItems = sortByRecencyDesc([
      { id: "old", createdAt: new Date(now - 300_000).toISOString() },
      { id: "new", createdAt: new Date(now - 30_000).toISOString() },
    ]);
    expect(sortedItems.map((i) => i.id)).toEqual(["new", "old"]);
    expect(sortNotificationRecoveries([olderPaused, newerPaused]).map((p) => p.id)).toEqual([
      "newer-paused",
      "older-paused",
    ]);
  });

  test("Recovery card shows 1-tap Resume agents, relative timestamp, and hides dismiss button for live paused takeovers", () => {
    const adapter = { mode: "local", takeover: async () => ({}) } as unknown as PortalAdapter;
    const pausedAt = new Date(Date.now() - 120_000).toISOString();
    const html = renderToStaticMarkup(
      createElement(PortalRecovery, {
        adapter,
        profiles: [
          makeProfile({
            id: "mac",
            nodeId: "local-node",
            name: "Mac",
            healthStatus: "waiting_for_login",
            recovery: { paused: true, pending: null, origin: "https://accounts.google.com", pausedAt },
          }),
        ],
        nodes: [
          {
            id: "local-node",
            name: "Mac Studio",
            platform: "darwin",
            status: "online",
            daemonVersion: "0.1.0-beta.16",
            transport: "local",
            lastSeenAt: null,
          },
        ],
        clients: [],
        policies: [],
        focus: "mac",
        refresh: () => {},
        onDismiss: () => {},
      }),
    );
    expect(html).toContain("Resume agents");
    expect(html).toContain("Take over");
    expect(html).toContain(formatRelativeTime(pausedAt));
    expect(html).not.toContain("notif-dismiss");
  });

  test("Expired (>30m) and offline-device notifications show badges, exact times, deterministic labels, and remain clearable", () => {
    const now = Date.now();
    const elevenHoursAgo = new Date(now - 11 * 60 * 60 * 1000).toISOString();
    const nodes = [
      { id: "mac-studio", name: "kxbs-macstu", platform: "darwin", status: "online", daemonVersion: "0.1.0-beta.17", transport: "relay", lastSeenAt: null },
      { id: "kobby-pc", name: "kxbs-asus-zen", platform: "win32", status: "offline", daemonVersion: "0.1.0-beta.17", transport: "relay", lastSeenAt: elevenHoursAgo },
    ];
    const expiredProfile = makeProfile({
      id: "default",
      nodeId: "mac-studio",
      name: "Default Guest Profile",
      healthStatus: "needs_reauth",
      updatedAt: elevenHoursAgo,
    });
    const offlineProfile = makeProfile({
      id: "gdrive",
      nodeId: "kobby-pc",
      name: "Google Drive",
      healthStatus: "needs_reauth",
      updatedAt: elevenHoursAgo,
    });

    expect(getRecoveryNotificationState(expiredProfile, nodes, now)).toBe("expired");
    expect(getRecoveryNotificationState(offlineProfile, nodes, now)).toBe("offline");

    const sig = (p: PortalProfile) => `${p.nodeId}:${p.id}`;
    const partitioned = partitionNotificationRecoveries([expiredProfile, offlineProfile], new Set(), sig, nodes, now);
    expect(partitioned.live).toEqual([]);
    expect(partitioned.clearable.map((p) => p.id)).toEqual(["default", "gdrive"]);

    // Dismissing clears both expired and offline notifications cleanly.
    const afterClear = partitionNotificationRecoveries(
      [expiredProfile, offlineProfile],
      new Set([sig(expiredProfile), sig(offlineProfile)]),
      sig,
      nodes,
      now,
    );
    expect(afterClear.visible).toEqual([]);

    const adapter = { mode: "cloud", takeover: async () => ({}) } as unknown as PortalAdapter;
    const expiredHtml = renderToStaticMarkup(
      createElement(PortalRecovery, {
        adapter,
        profiles: [expiredProfile],
        nodes,
        clients: [],
        policies: [
          { id: "p1", nodeId: "mac-studio", clientId: "c1", profileId: "default", origin: "https://apunsfabsndizoedcbuv.supabase.co", readAllowed: true, interactMode: "allow", revokedAt: null, expiresAt: null },
          { id: "p2", nodeId: "mac-studio", clientId: "c1", profileId: "default", origin: "https://hansonhub.dev", readAllowed: true, interactMode: "allow", revokedAt: null, expiresAt: null },
        ],
        focus: "default",
        refresh: () => {},
        onDismiss: () => {},
      }),
    );
    expect(expiredHtml).toContain("Expired");
    expect(expiredHtml).toContain("notif-dismiss");
    expect(expiredHtml).toContain("Default Guest Profile");
    expect(expiredHtml).not.toContain("apunsfabsndizoedcbuv.supabase.co");

    const offlineHtml = renderToStaticMarkup(
      createElement(PortalRecovery, {
        adapter,
        profiles: [offlineProfile],
        nodes,
        clients: [],
        policies: [],
        focus: "gdrive",
        refresh: () => {},
        onDismiss: () => {},
      }),
    );
    expect(offlineHtml).toContain("Device offline");
    expect(offlineHtml).toContain("notif-dismiss");
    expect(offlineHtml).toContain("disabled");
  });

  test("WorkspaceView renders takeover cards strictly inside unified Notifications and hides Clear all when only live takeovers exist", async () => {
    const pausedAt = new Date(Date.now() - 180_000).toISOString();
    const adapter = { mode: "cloud", takeover: async () => ({}) } as unknown as PortalAdapter;
    const html = renderToStaticMarkup(
      createElement(WorkspaceView, {
        env: "qa",
        navigate: () => {},
        target: { takeover: "mac", device: "node-1" },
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
          version: "0.1.0-beta.16",
          endpoint: "https://relay.hansonhub.dev/mcp",
          paused: false,
          telemetryEnabled: false,
        },
        nodes: [
          {
            id: "node-1",
            name: "Mac Studio",
            platform: "darwin",
            status: "online",
            daemonVersion: "0.1.0-beta.16",
            transport: "relay",
            lastSeenAt: null,
          },
        ],
        profiles: [
          makeProfile({
            id: "mac",
            nodeId: "node-1",
            name: "Mac",
            healthStatus: "waiting_for_login",
            recovery: { paused: true, pending: null, origin: "https://accounts.google.com", pausedAt },
          }),
        ],
        profileDomains: [],
        clients: [],
        policies: [],
        approvals: [],
        challenges: [],
        proposals: [],
        settingProposals: [],
        blockedOrigins: [],
        audit: [],
        busy: false,
        selectedProfileKey: "node-1::mac",
        onSelectProfileKey: () => {},
        activeTab: "reviewed",
        onSelectTab: () => {},
        nowTick: Date.now(),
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
      }),
    );

    const win = new Window();
    try {
      win.document.body.innerHTML = html;
      const panel = win.document.querySelector(".workspace-notifications")!;
      const toggle = panel.querySelector(".notif-toggle")!;
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
      const list = win.document.getElementById(toggle.getAttribute("aria-controls")!)!;
      expect(list.querySelector(".sign-strip")).not.toBeNull();
      expect(win.document.querySelectorAll(".sign-strip")).toHaveLength(1);
    } finally {
      await win.happyDOM.close();
    }
    // Active badge visible, Clear all hidden because no clearable items exist.
    expect(html).toContain("1 active");
    expect(html).not.toContain("Clear all");
  });

  test("snapshotsEqual detects identical background poll payloads and SegmentedControl renders persistent sliding thumb", () => {
    const snapA = {
      status: { connected: true, mode: "local", version: "0.1.0", endpoint: "http://127.0.0.1:4321/mcp", paused: false, telemetryEnabled: false },
      hubControls: { agentAutoApprove: false, agentAutoApproveExpiresAt: null, autoLaunch: false, headlessMode: true, fileStaging: false, keepAwake: false },
      auth: { requiresSignIn: false, email: null, env: "prod", googleEnabled: false, githubEnabled: false },
      account: { id: "local", email: null, displayName: "Op", username: "op", providers: [], hasPassword: false, createdAt: null },
      subscription: { active: false, status: null, currentPeriodEnd: null, cancelAtPeriodEnd: false, pauseResumesAt: null },
      waitlist: [],
      usageAnalytics: { days: 14, daily: [], decisions: { autoReads: 0, approvedWrites: 0, blocked: 0 }, topClients: [], topOrigins: [] },
      nodes: [],
      profiles: [],
      profileDomains: [],
      clients: [],
      policies: [],
      approvals: [],
      proposals: [],
      settingProposals: [],
      blockedOrigins: [],
      audit: [],
    } as PortalSnapshot;
    const snapClone = structuredClone(snapA);
    expect(snapshotsEqual(snapA, snapClone)).toBe(true);
    const snapChanged = structuredClone(snapA);
    snapChanged.status.paused = true;
    expect(snapshotsEqual(snapA, snapChanged)).toBe(false);

    const segHtml = renderToStaticMarkup(
      createElement(SegmentedControl, {
        ariaLabel: "Permissions preset",
        value: "ask",
        onChange: () => {},
        options: [
          { value: "block", label: "Block", tone: "deny" },
          { value: "ask", label: "Ask", tone: "approve" },
          { value: "allow", label: "Allow", tone: "allow" },
        ],
      }),
    );
    expect(segHtml).toContain("seg-pill-thumb");
    expect(segHtml).toContain('data-active-tone="approve"');
  });

  test("HH-58 & HH-61: takeover input queue preserves FIFO order across reversed completion and frame gate discards stale responses", async () => {
    // Multiline paste splits cleanly into ordered type + Enter events.
    const events = splitPasteIntoInputEvents("line1\r\nline2\n\nline4");
    expect(events).toEqual([
      { type: "type", text: "line1" },
      { type: "key", key: "Enter", code: "Enter", modifiers: 0 },
      { type: "type", text: "line2" },
      { type: "key", key: "Enter", code: "Enter", modifiers: 0 },
      { type: "key", key: "Enter", code: "Enter", modifiers: 0 },
      { type: "type", text: "line4" },
    ]);
    expect(shouldForwardProxyKey("Backspace")).toBe(true);
    expect(shouldForwardProxyKey("Enter")).toBe(true);
    expect(shouldForwardProxyKey("Tab")).toBe(true);
    expect(shouldForwardProxyKey("ArrowDown")).toBe(true);
    expect(shouldForwardProxyKey("a")).toBe(false);

    // FIFO queue dispatches strictly in order even when earlier items take longer.
    const queue = createSerialInputQueue();
    const order: string[] = [];
    const p1 = queue.enqueue(async () => {
      order.push("start:1");
      await new Promise((r) => setTimeout(r, 25));
      order.push("end:1");
      return "r1";
    });
    const p2 = queue.enqueue(async () => {
      order.push("start:2");
      order.push("end:2");
      return "r2";
    });
    const [r1, r2] = await Promise.all([p1, p2]);
    expect([r1, r2]).toEqual(["r1", "r2"]);
    expect(order).toEqual(["start:1", "end:1", "start:2", "end:2"]);

    // Resetting the queue immediately drops queued stale work from the retired session.
    const dropped: string[] = [];
    const stale1 = queue.enqueue(async () => {
      await new Promise((r) => setTimeout(r, 15));
      dropped.push("first");
      return 1;
    });
    const stale2 = queue.enqueue(async () => {
      dropped.push("second");
      return 2;
    });
    queue.reset();
    expect(await Promise.all([stale1, stale2])).toEqual([null, null]);
    expect(dropped).toEqual([]);

    // Monotonic frame revision gate discards older out-of-order responses.
    const gate = createFrameRevisionGate();
    const s1 = gate.next();
    const s2 = gate.next();
    expect(gate.accept(s2)).toBe(true);
    expect(gate.accept(s1)).toBe(false);
    gate.reset();
    const s3 = gate.next();
    expect(gate.accept(s3)).toBe(true);
  });

  test("Pass-2: multiline paste atomic batch aborts immediately on first failure without sending line 2 or Enter", async () => {
    const events = splitPasteIntoInputEvents("line1\nline2");
    expect(events).toEqual([
      { type: "type", text: "line1" },
      { type: "key", key: "Enter", code: "Enter", modifiers: 0 },
      { type: "type", text: "line2" },
    ]);

    // Case 1: line 1 throws -> Enter and line 2 are NOT dispatched.
    const queue1 = createSerialInputQueue();
    const sentOnThrow: typeof events = [];
    const okThrow = await enqueueAtomicInputBatch(queue1, events, async (event) => {
      sentOnThrow.push(event);
      if (event.type === "type" && event.text === "line1") {
        throw new Error("Network failure on line 1");
      }
      return { frame: null };
    });
    expect(okThrow).toBe(false);
    expect(sentOnThrow).toEqual([{ type: "type", text: "line1" }]);

    // Case 2: line 1 returns null -> Enter and line 2 are NOT dispatched.
    const queue2 = createSerialInputQueue();
    const sentOnNull: typeof events = [];
    const okNull = await enqueueAtomicInputBatch(queue2, events, async (event) => {
      sentOnNull.push(event);
      return event.type === "type" && event.text === "line1" ? null : { frame: null };
    });
    expect(okNull).toBe(false);
    expect(sentOnNull).toEqual([{ type: "type", text: "line1" }]);

    // Case 3: all steps succeed -> dispatched atomically with no interleaving from queued events.
    const queue3 = createSerialInputQueue();
    const trace: string[] = [];
    const batchPromise = enqueueAtomicInputBatch(queue3, events, async (event) => {
      trace.push(event.type === "type" ? `type:${event.text}` : `key:${event.key}`);
      await new Promise((r) => setTimeout(r, 5));
      return { frame: null };
    });
    const afterPromise = queue3.enqueue(async () => {
      trace.push("after");
      return true;
    });
    const [okAll, afterRes] = await Promise.all([batchPromise, afterPromise]);
    expect(okAll).toBe(true);
    expect(afterRes).toBe(true);
    expect(trace).toEqual(["type:line1", "key:Enter", "type:line2", "after"]);
  });

  test("Pass-2: unchanged frame responses preserve updated metadata instead of discarding it", () => {
    const baseFrame = {
      profileId: "mac",
      mimeType: "image/jpeg" as const,
      base64: "abc123",
      width: 1280,
      height: 800,
      url: "https://accounts.google.com/v3/signin/identifier",
      origin: "https://accounts.google.com",
      title: "Sign in",
      timestamp: "2026-12-23T16:00:00.000Z",
      hasVaultEntry: false,
      activeInput: { editable: false },
    };

    const meta = extractUnchangedMetadata({
      unchanged: true,
      profileId: "mac",
      frameHash: "hash-2",
      viewportWidth: 390,
      viewportHeight: 844,
      url: "https://accounts.google.com/v3/signin/challenge/pwd",
      origin: "https://accounts.google.com",
      title: "Enter password",
      activeInput: { editable: true, inputType: "password" },
    } as unknown as Parameters<typeof extractUnchangedMetadata>[0]);
    expect(meta).not.toBeNull();
    const merged = mergeUnchangedFrameMetadata(baseFrame, meta!);
    expect(merged.base64).toBe("abc123");
    expect(merged.width).toBe(390);
    expect(merged.height).toBe(844);
    expect(merged.url).toBe("https://accounts.google.com/v3/signin/challenge/pwd");
    expect(merged.title).toBe("Enter password");
    expect(merged.activeInput).toEqual({ editable: true, inputType: "password" });
    expect((merged as typeof merged & { frameHash?: string }).frameHash).toBe("hash-2");

    // Identical unchanged metadata returns the exact same object reference.
    expect(mergeUnchangedFrameMetadata(merged, meta!)).toBe(merged);
  });
});
