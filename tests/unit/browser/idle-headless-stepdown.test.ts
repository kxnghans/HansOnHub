import { describe, expect, test } from "bun:test";
import type { BrowserContext, Page } from "playwright-core";
import type { BrowserRuntimeState, ProfileRecord, RunInBackgroundMode } from "../../../src/contracts";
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
  humanActive?: boolean;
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
  const stopCalls: string[] = [];
  const launchCalls: Array<{ profileId: string; headless?: boolean }> = [];

  const profile: ProfileRecord | null =
    overrides?.profile === null
      ? null
      : ({
          id: "work",
          name: "Work",
          browser: "chrome",
          isProtected: false,
          unmanaged: false,
          ...overrides?.profile,
        } as ProfileRecord);

  const handle: AttachedBrowserHandle = {
    profileId: "work",
    browser: {} as AttachedBrowserHandle["browser"],
    context: {
      pages: () => pages,
    } as unknown as BrowserContext,
    state: {
      profileId: "work",
      running: true,
      headless: overrides?.headless ?? false,
    } as BrowserRuntimeState,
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
        state: () => ({ paused: overrides?.recoveryPaused ?? false }),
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
    profileRestarts: new Map<string, Promise<void>>(),
    opQueues,
    canonicalTabProfileId: (id: string) => id.trim().toLowerCase(),
    isContextReconciled: () => true,
    ensureContextReconciled: async () => true,
    enqueueClientOp: async (_p, _c, op) => op(),
    getDedicatedTakeoverPage: () => overrides?.dedicatedTakeoverPage,
    launchProfile: async (profileId, options) => {
      launchCalls.push({ profileId, headless: options?.headless });
      return {
        profileId,
        running: true,
        headless: overrides?.relaunchHeadless ?? Boolean(options?.headless),
      } as BrowserRuntimeState;
    },
    requireClientTab: async () => {
      throw new Error("unexpected requireClientTab");
    },
    resolveRunInBackgroundMode: () => overrides?.runInBackground ?? "auto",
    stopProfileBrowser: async (profileId) => {
      stopCalls.push(profileId);
      return overrides?.stopResult ?? true;
    },
  };

  return { host, auditEvents, stopCalls, launchCalls };
}

describe("Principle #6 idle headed -> headless step-down", () => {
  const nowMs = 1_700_000_000_000;
  const staleActivityMs = nowMs - DEFAULT_IDLE_HEADED_STEP_DOWN_MS - 5_000;

  test("steps down an idle headed auto profile to headless and records audit event", async () => {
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
    expect(stopCalls).toEqual(["work"]);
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
});
