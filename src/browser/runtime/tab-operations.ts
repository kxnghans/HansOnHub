import type { Page } from "playwright-core";
import { HansonError, parseCanonicalOrigin } from "../../contracts";
import { assertRequestNotAborted } from "../../core/recovery";
import { resolveTargetPage, withBoundedTimeout } from "../page/common";
import { navigatePage } from "../page-ops";
import type { OwnedClientTab } from "../tab-manager";
import { markOperationPhase, withOperationDeadline } from "./operation-queue";
import {
  getRecentMaintenanceEntry,
  hasClientActivitySince,
} from "./idle-maintenance";
import {
  isExternalAttachOnlyProfile,
  runtimeRequireAttachedHandle,
} from "./profile-lifecycle";
import type { RuntimeContext } from "./types";
import {
  collectUnownedTabs,
  isAnyUnownedHumanActiveOnContext,
  runtimeCloseUnownedTab,
} from "./unowned-tabs";

const LIST_TABS_TIMEOUT_MS = 10_000;

export function assertTabLifecycleAllowed(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  changesSelection: boolean,
): void {
  if (!ctx.store) return;
  const client = ctx.store.getClient(clientId);
  if (!client || client.revokedAt !== null) {
    throw new HansonError("FORBIDDEN", "This client is not active.");
  }
  const profile = ctx.store.getProfile(profileId);
  if (!profile) throw new HansonError("PROFILE_NOT_FOUND", "Browser profile does not exist.");
  if (
    ctx.store.getPaused() ||
    ctx.store.recovery?.state(profileId).paused ||
    ctx.takeoverSessions.getMode(profileId) === "control"
  ) {
    throw new HansonError("PROFILE_PAUSED", "Browser operations are paused.");
  }
  if (changesSelection && ctx.store.recovery?.isInFlight(profileId)) {
    throw new HansonError("UNKNOWN_OUTCOME", "Inspect and reconcile the previous write before changing tabs.");
  }
}

export function describeOwnedTab(ctx: RuntimeContext, tab: OwnedClientTab) {
  const url = tab.page.url();
  const origin = ctx.policy.normalizeOrigin(url);
  if (!origin || !ctx.policy.evaluateNavigation(tab.clientId, tab.profileId, url).allowed) return null;
  return {
    tabId: tab.tabId,
    origin,
    active: ctx.tabs.getExistingTab(tab.profileId, tab.clientId) === tab,
  };
}

export async function runtimeYieldForHumanActivity(
  ctx: RuntimeContext,
  tab: OwnedClientTab,
  options?: {
    targetPage?: Page;
    requireSameTarget?: boolean;
    preUrl?: string;
    popupIndex?: number;
  },
): Promise<void> {
  const tracker = tab.humanActivity;
  const targetPage = options?.targetPage ?? tab.page;
  if (!tracker || !tracker.isHumanActive(targetPage)) {
    return;
  }

  const waitResult = await tracker.waitForHumanIdle({
    page: targetPage,
    shouldAbort: () =>
      targetPage.isClosed() ||
      tab.page.isClosed() ||
      Boolean(ctx.store?.getPaused()) ||
      Boolean(ctx.store?.recovery?.state(tab.profileId).paused),
  });

  if (!waitResult.resumed) {
    if (ctx.store?.getPaused() || ctx.store?.recovery?.state(tab.profileId).paused) {
      throw new HansonError(
        "PROFILE_PAUSED",
        `Profile "${tab.profileId}" was paused while waiting for the operator.`,
      );
    }
    if (targetPage.isClosed() || tab.page.isClosed()) {
      throw new HansonError("BROWSER_UNAVAILABLE", "Browser tab closed while the operator was active.");
    }
    throw new HansonError(
      "HUMAN_ACTIVE",
      "The operator is actively interacting with this browser tab. Wait briefly, call read_page to inspect their changes, and continue once they finish.",
      {
        reasonCode: "HUMAN_ACTIVE",
        retryAfterMs: Math.max(500, waitResult.remainingMs),
        humanActive: true,
      },
    );
  }

  if (waitResult.waited && options?.requireSameTarget) {
    const currentTarget = (() => {
      try {
        return resolveTargetPage(tab, options.popupIndex);
      } catch {
        return null;
      }
    })();
    if (
      !currentTarget ||
      currentTarget !== targetPage ||
      targetPage.isClosed() ||
      (options.preUrl && targetPage.url() !== options.preUrl)
    ) {
      throw new HansonError(
        "STALE_REF",
        "The target page changed while the operator interacted with this tab. Call read_page to inspect the updated page before acting.",
        { reasonCode: "HUMAN_CHANGED_PAGE" },
      );
    }
  }
}

export async function runtimeListTabs(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
) {
  const safeId = ctx.canonicalTabProfileId(profileId);
  // Read-only control-plane listing runs outside `OperationQueue` so a hung browser action
  // or frozen OAuth popup on this client can never starve `manage_tabs(action: "list")`.
  return withOperationDeadline(Math.min(ctx.opQueueTimeoutMs, LIST_TABS_TIMEOUT_MS), async () => {
    while (ctx.profileRestarts.has(safeId)) {
      assertRequestNotAborted("list_tabs");
      await ctx.profileRestarts.get(safeId);
    }
    assertRequestNotAborted("list_tabs");
    assertTabLifecycleAllowed(ctx, clientId, safeId, false);
    // Attach and strictly await single-flight persisted-tab reconciliation before listing.
    let handle = ctx.launcher.getAttachedHandle(safeId);
    if (!handle) {
      await runtimeRequireAttachedHandle(ctx, safeId, { allowAutoLaunch: false }).catch(() => null);
      handle = ctx.launcher.getAttachedHandle(safeId);
    } else {
      await ctx.ensureContextReconciled(safeId, handle);
    }
    const tabs = ctx.tabs
      .ownedTabs(safeId, clientId)
      .map((tab) => describeOwnedTab(ctx, tab))
      .filter((tab) => tab !== null);
    const unownedRaw = handle ? await collectUnownedTabs(ctx, clientId, safeId, handle) : [];
    const unownedTabs = unownedRaw.map(({ tabId, origin, idle }) => ({ tabId, origin, idle }));
    return {
      tabs,
      ...(unownedTabs.length > 0 ? { unownedTabs } : {}),
    };
  });
}

export async function runtimeOpenTab(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  url: string,
  options?: { activate?: boolean; taskId?: string },
) {
  const safeId = ctx.canonicalTabProfileId(profileId);
  return ctx.enqueueClientOp(safeId, clientId, () =>
    ctx.enqueueProfileWrite(safeId, async () => {
      assertTabLifecycleAllowed(ctx, clientId, safeId, true);
      const origin = parseCanonicalOrigin(url);
      if (!ctx.policy.evaluateNavigation(clientId, safeId, url).allowed) {
        throw new HansonError("ORIGIN_NOT_ALLOWED", "Navigation blocked by origin policy.");
      }
      const handle = await runtimeRequireAttachedHandle(ctx, safeId, {
        allowAutoLaunch: true,
        clientId,
        origin,
      });
      assertTabLifecycleAllowed(ctx, clientId, safeId, true);
      const storedProfile = ctx.store?.getProfile(safeId);
      const previousActive = ctx.tabs.getExistingTab(safeId, clientId);
      const shouldActivate = options?.activate !== false || !previousActive;
      const tab = await ctx.tabs.openTab(safeId, clientId, handle.context, {
        headless: handle.state.headless,
        externalBrowser: isExternalAttachOnlyProfile(storedProfile),
        taskId: options?.taskId,
        activate: options?.activate,
      });
      try {
        assertTabLifecycleAllowed(ctx, clientId, safeId, true);
        // An explicit new tab does not restart the profile or recover credentials automatically.
        const result = await navigatePage({ tab, policy: ctx.policy, url });
        assertTabLifecycleAllowed(ctx, clientId, safeId, true);
        const liveUrl = tab.page.url();
        if (tab.page.isClosed() || !describeOwnedTab(ctx, tab)) {
          throw new HansonError("ORIGIN_NOT_ALLOWED", "Tab closed before it could be selected.");
        }
        let finalUrl = result.url;
        let finalOrigin = result.origin;
        if (liveUrl !== result.url) {
          const liveDecision = ctx.policy.evaluateNavigation(clientId, safeId, liveUrl);
          if (!liveDecision.allowed) {
            throw new HansonError(
              "ORIGIN_NOT_ALLOWED",
              "Tab redirected to an unauthorized origin before it could be selected.",
            );
          }
          finalUrl = liveUrl;
          finalOrigin = parseCanonicalOrigin(liveUrl) ?? result.origin;
        }
        const settledResult = { ...result, url: finalUrl, origin: finalOrigin };
        const livePreviousActive = ctx.tabs.getExistingTab(safeId, clientId);
        if (shouldActivate || !livePreviousActive) {
          ctx.tabs.selectTab(tab);
          return { ...settledResult, tabId: tab.tabId, active: true, activeTabId: tab.tabId };
        }
        return {
          ...settledResult,
          tabId: tab.tabId,
          active: false,
          ...(!options?.taskId ? { activeTabId: livePreviousActive.tabId } : {}),
        };
      } catch (error) {
        await ctx.tabs.closeOwnedTab(tab).catch(() => {});
        throw error;
      }
    }),
  );
}

export async function runtimeSwitchTab(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  tabId: string,
  options?: { focus?: boolean },
): Promise<{ tabId: string; origin: string; active: true; focused?: boolean }> {
  const safeId = ctx.canonicalTabProfileId(profileId);
  // Selection only changes the client's pointer. Keep actual writes serialized, but
  // don't queue a healthy tab behind an unrelated popup's pending CDP command.
  return ctx.enqueueClientOp(
    safeId,
    clientId,
    async () => {
      assertTabLifecycleAllowed(ctx, clientId, safeId, true);
      const tab = ctx.tabs.requireOwnedTab(safeId, clientId, tabId);
      const result = describeOwnedTab(ctx, tab);
      if (!result) {
        throw new HansonError("STALE_REF", "The tab changed. List open tabs and select a current tab.");
      }
      ctx.tabs.selectTab(tab);
      ctx.takeoverSessions.followActivePage?.(safeId, tab.page);
      if (options?.focus === true) {
        const handle = ctx.launcher.getAttachedHandle(safeId);
        const canFocus =
          Boolean(handle && !handle.state.headless) &&
          !ctx.tabs.isAnyHumanActiveOnProfile(safeId) &&
          !isAnyUnownedHumanActiveOnContext(ctx.unownedActivityTrackers, handle!.context);
        markOperationPhase("cdp_focus");
        const focused = canFocus && (await tab.page.bringToFront().then(() => true, () => false));
        return { ...result, active: true as const, focused };
      }
      return { ...result, active: true as const };
    },
    { tabId, timeoutMs: Math.min(ctx.opQueueTimeoutMs, 3500) },
  );
}

export async function runtimeCloseTab(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  tabId: string,
  options?: { confirmUnowned?: boolean; expectedOrigin?: string },
): Promise<{ closed: true; activeTabId: string | null; unowned?: true }> {
  const safeId = ctx.canonicalTabProfileId(profileId);
  const describeActiveTabId = () => {
    const active = ctx.tabs.getExistingTab(safeId, clientId);
    return active ? describeOwnedTab(ctx, active)?.tabId ?? null : null;
  };
  // Owned tab closure bypasses per-tab/profile queues so an agent can self-heal and close
  // its own hung or wedged tab without deadlocking behind a stuck operation in queue_wait.
  if (!tabId.startsWith("unowned:")) {
    return withOperationDeadline(ctx.opQueueTimeoutMs, async () => {
      while (ctx.profileRestarts.has(safeId)) {
        await ctx.profileRestarts.get(safeId);
      }
      assertRequestNotAborted("manage_tabs.close");
      ctx.takeoverSessions.assertNotUnderTakeover(safeId, "write operation");
      if (ctx.store?.recovery?.state(safeId).paused) {
        throw new HansonError(
          "PROFILE_PAUSED",
          `Profile "${safeId}" is paused for operator sign-in. Resume from the Control Portal or run \`hansonhub profile resume ${safeId}\`.`,
        );
      }
      assertTabLifecycleAllowed(ctx, clientId, safeId, true);
      const requestedExpectedOrigin = (() => {
        if (options?.expectedOrigin === undefined) return null;
        const origin = ctx.policy.normalizeOrigin(options.expectedOrigin);
        if (!origin) throw new HansonError("VALIDATION_ERROR", "expectedOrigin must be a valid http(s) origin.");
        return origin;
      })();
      const tab = ctx.tabs.requireOwnedTab(safeId, clientId, tabId);
      const selected = describeOwnedTab(ctx, tab);
      if (!selected) {
        throw new HansonError("STALE_REF", "The tab changed. List open tabs and select a current tab.");
      }
      if (requestedExpectedOrigin && selected.origin !== requestedExpectedOrigin) {
        throw new HansonError(
          "STALE_REF",
          "Tab navigated to a different origin before closure. Call manage_tabs(action: 'list') to verify before retrying.",
          { reasonCode: "ORIGIN_CHANGED" },
        );
      }
      await withBoundedTimeout(
        1200,
        runtimeYieldForHumanActivity(ctx, tab, { targetPage: tab.page }),
        undefined,
      );
      assertRequestNotAborted("manage_tabs.close");
      assertTabLifecycleAllowed(ctx, clientId, safeId, true);
      const afterWait = describeOwnedTab(ctx, tab);
      if (ctx.tabs.requireOwnedTab(safeId, clientId, tabId) !== tab) {
        throw new HansonError(
          "TAB_OWNERSHIP_VIOLATION",
          "Tab ownership changed while waiting for operator idle. Call manage_tabs(action: 'list') to verify before retrying.",
        );
      }
      if (!afterWait || (requestedExpectedOrigin && afterWait.origin !== requestedExpectedOrigin)) {
        throw new HansonError(
          "STALE_REF",
          "Tab origin changed while waiting for operator idle. Call manage_tabs(action: 'list') to verify before retrying.",
          { reasonCode: "ORIGIN_CHANGED" },
        );
      }
      await ctx.tabs.closeOwnedTab(tab);
      return { closed: true as const, activeTabId: describeActiveTabId() };
    });
  }
  return ctx.enqueueClientOp(safeId, clientId, () =>
    ctx.enqueueProfileWrite(safeId, () =>
      runtimeCloseUnownedTab(
        ctx,
        clientId,
        safeId,
        tabId,
        options,
        () => assertTabLifecycleAllowed(ctx, clientId, safeId, true),
        () => runtimeRequireAttachedHandle(ctx, safeId, { allowAutoLaunch: false }),
        describeActiveTabId,
      ),
    ),
  );
}

/**
 * Require an existing navigated tab for read/screenshot/interact so denied or
 * pre-navigation calls never allocate stray blank tabs.
 */
export async function runtimeRequireExistingClientTab(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  tabId?: string,
): Promise<OwnedClientTab> {
  await runtimeRequireAttachedHandle(ctx, profileId);
  if (tabId) {
    // Strict ownership check WITHOUT mutating the shared active tab pointer (tabsByKey).
    let owned: OwnedClientTab;
    try {
      owned = ctx.tabs.requireOwnedTab(profileId, clientId, tabId);
    } catch (err) {
      if (
        err instanceof HansonError &&
        err.code === "STALE_REF" &&
        !ctx.tabs.hasLiveTab(tabId) &&
        ctx.tabs.wasTabRecycled(profileId, clientId, tabId) &&
        getRecentMaintenanceEntry(ctx.store, 15 * 60_000)?.event === "idle_memory_recycle"
      ) {
        throw new HansonError(
          "ORIGIN_NOT_ALLOWED",
          "Tab was cleared during idle memory maintenance; cookies are preserved — call navigate(url) or manage_tabs(open) to reopen without signing in again.",
          {
            profileId,
            tabId,
            reasonCode: "TAB_RECYCLED_IDLE",
            maintenanceReason: "idle_memory_recycle",
            reauthRequired: false,
          },
        );
      }
      throw err;
    }
    await owned.interceptor.ensureAttached();
    owned.lastActivityMs = Date.now();
    return owned;
  }
  let existing = ctx.tabs.getExistingTab(profileId, clientId);
  if (!existing) {
    const surviving = ctx.tabs.ownedTabs(profileId, clientId);
    if (surviving.length > 0) {
      const best = surviving.reduce((latest, candidate) =>
        candidate.lastActivityMs >= latest.lastActivityMs ? candidate : latest,
      );
      ctx.tabs.selectTab(best);
      existing = best;
    }
  }
  if (!existing) {
    const recentMaintenance = getRecentMaintenanceEntry(ctx.store, 15 * 60_000);
    if (
      recentMaintenance?.event === "idle_memory_recycle" &&
      (ctx.tabs.hadRecycledTabs(profileId, clientId) ||
        !hasClientActivitySince(ctx.store, profileId, clientId, recentMaintenance.tsMs))
    ) {
      throw new HansonError(
        "ORIGIN_NOT_ALLOWED",
        "Previous tab was cleared during idle memory maintenance; cookies are preserved — call navigate(url) to reopen without signing in again.",
        {
          profileId,
          reasonCode: "TAB_RECYCLED_IDLE",
          maintenanceReason: "idle_memory_recycle",
          reauthRequired: false,
        },
      );
    }
    throw new HansonError(
      "ORIGIN_NOT_ALLOWED",
      "No active approved page for this client. Call navigate to an allowed origin first.",
      { profileId, reasonCode: "NO_ACTIVE_TAB" },
    );
  }
  ctx.tabs.assertTabOwnership(existing.page, profileId, clientId);
  await existing.interceptor.ensureAttached();
  existing.lastActivityMs = Date.now();
  return existing;
}
