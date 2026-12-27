import { describe, expect, test } from "bun:test";
import type { BrowserContext, Page } from "playwright-core";
import type { ProfileRecord, RunInBackgroundMode } from "../../../src/contracts";
import type { AttachedBrowserHandle } from "../../../src/browser/launcher";
import {
  DEFAULT_IDLE_HEADED_STEP_DOWN_MS,
  runtimeTryIdleHeadedStepDown,
  type RuntimeHeadlessFallbackHost,
} from "../../../src/browser/runtime/headless-fallback";

function makeFakePage(url: string, closed = false): Page {
  return {
    url: () => url,
    isClosed: () => closed,
  } as unknown as Page;
}

function makeHost(overrides?: {
  paused?: boolean;
  headless?: boolean;
  profile?: Partial<ProfileRecord> | null;
  runInBackground?: RunInBackgroundMode;
  takeoverActive?: boolean;
  dedicatedTakeoverPage?: Page;
  recoveryPaused?: boolean;
  recoveryPending?: boolean;
  humanActive?: boolean;
  reconciled?: boolean;
  ensureReconciled?: () => Promise<boolean>;
  existingRestartBarrier?: boolean;
  launchThrowsOnHeadless?: boolean;
  getLastProfileActivityMs?: (profileId: string) => number | undefined;
  pendingChallenges?: Array<{ profileId: string }>;
  opQueueKeys?: string[];
  pages?: Page[];
  startupPage?: Page;
  ownedPages?: Set<Page>;
  reattachedOrphanPages?: Set<Page>;
  stopResult?: boolean;
  relaunchHeadless?: boolean;
}) {
  const startupPage = overrides?.startupPage ?? makeFakePage("about:blank");
  const pages = overrides?.pages ?? [startupPage];
  const ownedPages = overrides?.ownedPages ?? new Set<Page>();
  const auditEvents: Array<Record<string, unknown>> = [];
  const stopCalls: Array<{ profileId: string; preservePersistedTabs?: boolean }> = [];
  const launchCalls: Array<{ profileId: string; headless?: boolean }> = [];

  const profile: ProfileRecord | null =
    overrides?.profile === null
      ? null
      : {
          ...overrides?.profile,
          id: overrides?.profile?.id ?? "work",
          name: overrides?.profile?.name ?? "Work",
          userDataDir: overrides?.profile?.userDataDir ?? "/tmp/hh-work",
          createdAt: overrides?.profile?.createdAt ?? "2026-01-01T00:00:00.000Z",
          updatedAt: overrides?.profile?.updatedAt ?? "2026-01-01T00:00:00.000Z",
          browserKind: overrides?.profile?.browserKind ?? "chrome",
          isProtected: overrides?.profile?.isProtected ?? false,
          unmanaged: overrides?.profile?.unmanaged ?? false,
        };

  const handle: AttachedBrowserHandle = {
    profileId: "work",
    browser: {} as AttachedBrowserHandle["browser"],
    context: {
      pages: () => pages,
    } as unknown as BrowserContext,
    state: {
      profileId: "work",
      pid: 4242,
      cdpPort: 9222,
      wsEndpoint: "ws://127.0.0.1:9222/devtools/browser/test",
      executablePath: "/usr/bin/chromium",
      headless: overrides?.headless ?? false,
      startedAt: "2026-01-01T00:00:00.000Z",
    },
    startupPage,
    reattachedOrphanPages: overrides?.reattachedOrphanPages,
  };

  const opQueues = new Map<string, Promise<unknown>>();
  for (const key of overrides?.opQueueKeys ?? []) {
    opQueues.set(key, Promise.resolve());
  }

  const host: RuntimeHeadlessFallbackHost = {
    store: {
      getPaused: () => overrides?.paused ?? false,
      getProfile: (id: string) => (id === "work" ? profile : null),
      appendAudit: (entry: Record<string, unknown>) => {
        auditEvents.push(entry);
      },
      recovery: {
        state: () => ({
          paused: overrides?.recoveryPaused ?? false,
          pending: overrides?.recoveryPending ?? false,
        }),
      },
    } as unknown as RuntimeHeadlessFallbackHost["store"],
    launcher: {
      getAttachedHandle: (id: string) => (id === "work" ? handle : undefined),
    } as unknown as RuntimeHeadlessFallbackHost["launcher"],
    tabs: {
      isAnyHumanActiveOnProfile: () => overrides?.humanActive ?? false,
      getPageOwner: (page: Page) =>
        ownedPages.has(page) ? { profileId: "work", clientId: "client-1" } : null,
    } as unknown as RuntimeHeadlessFallbackHost["tabs"],
    authChallenges: {
      listPending: () => overrides?.pendingChallenges ?? [],
    } as unknown as RuntimeHeadlessFallbackHost["authChallenges"],
    takeoverSessions: {
      isActive: () => overrides?.takeoverActive ?? false,
    } as unknown as RuntimeHeadlessFallbackHost["takeoverSessions"],
    profileRestarts: overrides?.existingRestartBarrier
      ? new Map<string, Promise<void>>([["work", Promise.resolve()]])
      : new Map<string, Promise<void>>(),
    opQueues,
    canonicalTabProfileId: (id: string) => id.trim().toLowerCase(),
    isContextReconciled: () => overrides?.reconciled ?? true,
    ensureContextReconciled: overrides?.ensureReconciled ?? (async () => true),
    enqueueClientOp: async (_p, _c, op) => op(),
    getDedicatedTakeoverPage: () => overrides?.dedicatedTakeoverPage,
    launchProfile: async (profileId, options) => {
      launchCalls.push({ profileId, headless: options?.headless });
      if (overrides?.launchThrowsOnHeadless && options?.headless === true) {
        throw new Error("headless launch failed");
      }
      return {
        profileId,
        pid: 4243,
        cdpPort: 9222,
        wsEndpoint: "ws://127.0.0.1:9222/devtools/browser/test",
        executablePath: "/usr/bin/chromium",
        headless:
          options?.headless === true
            ? (overrides?.relaunchHeadless ?? true)
            : Boolean(options?.headless),
        startedAt: "2026-01-01T00:00:00.000Z",
      };
    },
    requireClientTab: async () => {
      throw new Error("unexpected requireClientTab");
    },
    resolveRunInBackgroundMode: () => overrides?.runInBackground ?? "auto",
    stopProfileBrowser: async (profileId, options) => {
      stopCalls.push({ profileId, preservePersistedTabs: options?.preservePersistedTabs });
      return overrides?.stopResult ?? true;
    },
    ...(overrides?.getLastProfileActivityMs
      ? { getLastProfileActivityMs: overrides.getLastProfileActivityMs }
      : {}),
  };

  return { host, auditEvents, stopCalls, launchCalls };
}

describe("Principle #6 idle headed -> headless step-down", () => {
  const nowMs = 1_700_000_000_000;
  const staleActivityMs = nowMs - DEFAULT_IDLE_HEADED_STEP_DOWN_MS - 5_000;

  test("steps down an idle headed auto profile preserving persisted tabs and records audit event", async () => {
    const ownedAgentTab = makeFakePage("https://example.com/dashboard");
    const startupPage = makeFakePage("about:blank");
    const { host, auditEvents, stopCalls, launchCalls } = makeHost({
      pages: [startupPage, ownedAgentTab],
      startupPage,
      ownedPages: new Set([ownedAgentTab]),
    });

    const stepped = await runtimeTryIdleHeadedStepDown(host, "work", {
      lastActivityMs: staleActivityMs,
      nowMs,
    });

    expect(stepped).toBe(true);
    expect(stopCalls).toEqual([{ profileId: "work", preservePersistedTabs: true }]);
    expect(launchCalls).toEqual([{ profileId: "work", headless: true }]);
    expect(host.profileRestarts.size).toBe(0);
    expect(auditEvents).toHaveLength(1);
    expect(auditEvents[0]?.action).toBe("browser.auto_headless_step_down");
    expect(auditEvents[0]?.reasonCode).toBe("IDLE_HEADED_STEP_DOWN");
  });

  test("refuses when idle time is below minIdleMs or lastActivityMs is missing", async () => {
    const { host, stopCalls } = makeHost();

    expect(
      await runtimeTryIdleHeadedStepDown(host, "work", {
        lastActivityMs: nowMs - DEFAULT_IDLE_HEADED_STEP_DOWN_MS + 1_000,
        nowMs,
      })
    ).toBe(false);
    expect(await runtimeTryIdleHeadedStepDown(host, "work", { nowMs })).toBe(false);
    expect(stopCalls).toHaveLength(0);
  });

  test("refuses when runInBackground is not auto or browser is already headless", async () => {
    const neverMode = makeHost({ runInBackground: "never" });
    expect(
      await runtimeTryIdleHeadedStepDown(neverMode.host, "work", { lastActivityMs: staleActivityMs, nowMs })
    ).toBe(false);

    const alreadyHeadless = makeHost({ headless: true });
    expect(
      await runtimeTryIdleHeadedStepDown(alreadyHeadless.host, "work", { lastActivityMs: staleActivityMs, nowMs })
    ).toBe(false);
  });

  test("fails closed for protected, unmanaged, paused, recovery-paused, takeover, human-active, pending-challenge, or queued-op profiles", async () => {
    const cases = [
      makeHost({ profile: { isProtected: true } }),
      makeHost({ profile: { unmanaged: true } }),
      makeHost({ paused: true }),
      makeHost({ recoveryPaused: true }),
      makeHost({ takeoverActive: true }),
      makeHost({ dedicatedTakeoverPage: makeFakePage("https://accounts.google.com") }),
      makeHost({ humanActive: true }),
      makeHost({ pendingChallenges: [{ profileId: "work" }] }),
      makeHost({ opQueueKeys: ["work:client-1"] }),
    ];

    for (const c of cases) {
      const stepped = await runtimeTryIdleHeadedStepDown(c.host, "work", {
        lastActivityMs: staleActivityMs,
        nowMs,
      });
      expect(stepped).toBe(false);
      expect(c.stopCalls).toHaveLength(0);
    }
  });

  test("refuses when a manually opened unowned operator tab is present", async () => {
    const startupPage = makeFakePage("about:blank");
    const operatorTab = makeFakePage("https://mail.google.com");
    const { host, stopCalls } = makeHost({
      pages: [startupPage, operatorTab],
      startupPage,
    });

    const stepped = await runtimeTryIdleHeadedStepDown(host, "work", {
      lastActivityMs: staleActivityMs,
      nowMs,
    });

    expect(stepped).toBe(false);
    expect(stopCalls).toHaveLength(0);
  });

  test("aborts atomically if activity occurs mid-reconciliation before restart", async () => {
    let liveActivityMs = staleActivityMs;
    const { host, stopCalls } = makeHost({
      reconciled: false,
      getLastProfileActivityMs: () => liveActivityMs,
      ensureReconciled: async () => {
        liveActivityMs = nowMs;
        return true;
      },
    });

    const stepped = await runtimeTryIdleHeadedStepDown(host, "work", {
      lastActivityMs: staleActivityMs,
      nowMs,
    });

    expect(stepped).toBe(false);
    expect(stopCalls).toHaveLength(0);
  });

  test("fails closed on recovery.pending, existing restart barrier, failed reconciliation, and TOCTOU op queued mid-reconciliation", async () => {
    const pendingCase = makeHost({ recoveryPending: true });
    expect(
      await runtimeTryIdleHeadedStepDown(pendingCase.host, "work", { lastActivityMs: staleActivityMs, nowMs })
    ).toBe(false);

    const barrierCase = makeHost({ existingRestartBarrier: true });
    expect(
      await runtimeTryIdleHeadedStepDown(barrierCase.host, "work", { lastActivityMs: staleActivityMs, nowMs })
    ).toBe(false);

    const reconcileFail = makeHost({ reconciled: false, ensureReconciled: async () => false });
    expect(
      await runtimeTryIdleHeadedStepDown(reconcileFail.host, "work", { lastActivityMs: staleActivityMs, nowMs })
    ).toBe(false);

    const toctouRef: { host?: RuntimeHeadlessFallbackHost } = {};
    const toctouCase = makeHost({
      reconciled: false,
      ensureReconciled: async () => {
        toctouRef.host?.opQueues.set("work:client-race", Promise.resolve());
        return true;
      },
    });
    toctouRef.host = toctouCase.host;
    expect(
      await runtimeTryIdleHeadedStepDown(toctouCase.host, "work", { lastActivityMs: staleActivityMs, nowMs })
    ).toBe(false);
    expect(toctouCase.stopCalls).toHaveLength(0);
  });

  test("rolls back to headed mode and cleans up restart barrier when headless relaunch throws or returns headed", async () => {
    const throwingCase = makeHost({ launchThrowsOnHeadless: true });
    expect(
      await runtimeTryIdleHeadedStepDown(throwingCase.host, "work", { lastActivityMs: staleActivityMs, nowMs })
    ).toBe(false);
    expect(throwingCase.stopCalls).toEqual([{ profileId: "work", preservePersistedTabs: true }]);
    expect(throwingCase.launchCalls).toEqual([
      { profileId: "work", headless: true },
      { profileId: "work", headless: false },
    ]);
    expect(throwingCase.host.profileRestarts.size).toBe(0);
    expect(throwingCase.auditEvents).toHaveLength(0);

    const headedReturnCase = makeHost({ relaunchHeadless: false });
    expect(
      await runtimeTryIdleHeadedStepDown(headedReturnCase.host, "work", { lastActivityMs: staleActivityMs, nowMs })
    ).toBe(false);
    expect(headedReturnCase.launchCalls).toEqual([
      { profileId: "work", headless: true },
      { profileId: "work", headless: false },
    ]);
    expect(headedReturnCase.host.profileRestarts.size).toBe(0);
    expect(headedReturnCase.auditEvents).toHaveLength(0);
  });
});
