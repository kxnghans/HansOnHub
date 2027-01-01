import type { Page } from "playwright-core";
import { HansonError } from "../../contracts";
import { resolveControls } from "../../contracts/controls";
import {
  describeBrowserInternalPage,
  restartBlockerHint,
} from "../internal-page-hints";
import type { OwnedClientTab } from "../tab-manager";
import {
  assessAutoHeadedPromotion,
  coalescePromotion,
  recordPromotion,
  type PromotionOutcome,
} from "./headless-fallback/recovery";
import { runtimeIsHeadlessBlock, runtimeIsHeadlessNavBlock } from "./headless-fallback/detection";
import { extractTaskPrefix, isSafeRestorableTabUrl } from "./headless-fallback/tab-url-guards";
import type {
  CapturedOwnedTabState,
  ModeSwitchRestoreSummary,
  RuntimeHeadlessFallbackHost,
} from "./headless-fallback/types";

export {
  extractTaskPrefix,
  isSafeRestorableTabUrl,
  runtimeIsHeadlessBlock,
  runtimeIsHeadlessNavBlock,
};
export type {
  CapturedOwnedTabState,
  ModeSwitchRestoreSummary,
  RuntimeHeadlessFallbackHost,
};

// Prepare without consuming so a failed second gate cannot spend an approval.
export function prepareSystemManagementApproval(
  host: Pick<RuntimeHeadlessFallbackHost, "authChallenges" | "store">,
  safeId: string,
  clientId: string,
  requestedMode: "headed" | "headless" | "restart" | "stop" | "recover" | "diagnostics" | "acknowledge",
  binding?: string,
): () => void {
  const restartControlsSnapshot = host.store?.controls?.read().controls;
  const systemManagementMode = restartControlsSnapshot
    ? resolveControls(restartControlsSnapshot, { profileId: safeId, clientId }).systemManagement
    : "ask";
  if (systemManagementMode === "block") {
    throw new HansonError("FEATURE_DISABLED", "System management actions are blocked for this scope.");
  }
  if (systemManagementMode !== "ask") {
    return () => {};
  }
  const restartOrigin = "https://localhost";
  const operationHandle = `system:${requestedMode}${binding ? ":" + binding : ""}`;
  const promptByMode: Record<string, string> = {
    diagnostics: "Approve reading this client’s filtered device diagnostics",
    acknowledge: "Approve clearing this client’s interrupted action without repeating it",
    stop: "Approve stopping this browser profile",
    recover: "Approve recovery of this browser profile without repeating any interrupted action",
    headed: "Approve restarting this browser profile in a visible window",
    headless: "Approve restarting this browser profile in the background",
    restart: "Approve restarting this browser profile",
  };
  const promptText = promptByMode[requestedMode] ?? "Approve restarting this browser profile";
  const approvedRestart =
    host.authChallenges.findApproved({
      clientId,
      profileId: safeId,
      kind: "auto_launch",
      origin: restartOrigin,
      expectedHandle: operationHandle,
    }) ??
    ((requestedMode === "headed" || requestedMode === "headless")
      ? host.authChallenges.findApproved({
          clientId,
          profileId: safeId,
          kind: "auto_launch",
          origin: restartOrigin,
          expectedHandle: "system:restart",
        })
      : null);
  if (!approvedRestart) {
    const restartChallenge = host.authChallenges.create({
      clientId,
      profileId: safeId,
      origin: restartOrigin,
      kind: "auto_launch",
      portalKind: "auto_launch",
      accountHandle: operationHandle,
      promptText,
    });
    throw new HansonError(
      "APPROVAL_REQUIRED",
      `${promptText} in the Control Portal.`,
      {
        profileId: safeId,
        origin: restartOrigin,
        challengeId: restartChallenge.challengeId,
        reasonCode: "SYSTEM_MANAGEMENT_ASK_REQUIRED",
      },
    );
  }
  const approvedHandle = approvedRestart.selectedHandle ?? approvedRestart.accountHandle ?? operationHandle;
  return () => {
    const consumed = host.authChallenges.consume(approvedRestart.challengeId, {
      clientId,
      profileId: safeId,
      origin: restartOrigin,
      kind: "auto_launch",
      expectedHandle: approvedHandle,
    });
    if (!consumed.ok) {
      throw new HansonError(
        "APPROVAL_REQUIRED",
        `${promptText} in the Control Portal.`,
        { profileId: safeId, reasonCode: "SYSTEM_MANAGEMENT_ASK_REQUIRED" },
      );
    }
  };
}

export async function runtimeRestartProfileForClient(
  host: RuntimeHeadlessFallbackHost,
  clientId: string,
  profileId: string,
  options?: { mode?: "headed" | "headless" | "restart" | "stop" },
): Promise<{
  profileId: string;
  mode: "headed" | "headless" | "stopped";
  headless: boolean | null;
  restarted: boolean;
  message: string;
  flushCompleted?: boolean;
  restoredTabCount?: number;
  skippedTabCount?: number;
  failedTabCount?: number;
  tabIdMap?: Record<string, string>;
}> {
  const safeId = host.canonicalTabProfileId(profileId);
  const requestedMode = options?.mode ?? "restart";

  return host.enqueueClientOp(
    safeId,
    clientId,
    async () => {
      if (host.store?.getPaused()) {
        throw new HansonError("PROFILE_PAUSED", "Node is paused; cannot restart profile browser.");
      }
      const storedProfile = host.store?.getProfile(safeId);
      if (!storedProfile) {
        throw new HansonError("PROFILE_NOT_FOUND", `Profile "${safeId}" not found.`);
      }
      if (storedProfile.isProtected) {
        throw new HansonError("FORBIDDEN", "Protected profiles cannot be restarted by agents.");
      }
      if (storedProfile.unmanaged) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Unmanaged attached browsers cannot be restarted by agents.");
      }
      // Reconcile any detached-but-running Chromium before checking stopped state or target mode.
      let handle = host.launcher.getAttachedHandle(safeId);
      if (!handle && host.attachExistingProfile) {
        handle = await host.attachExistingProfile(safeId).catch(() => null);
      }
      host.assertProfileIdleForManagement(safeId);
      if (host.profileRestarts.has(safeId)) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Profile restart is already in progress.");
      }

      // Enforce sole-ownership: never disrupt another client, queued work, live popups, or an operator's manual tab.
      if (host.tabs.hasOtherActiveClients(safeId, clientId)) {
        const blockingTabs = await host.tabs.describeBlockingTabs(safeId, clientId, handle?.context.pages(), handle?.startupPage);
        throw new HansonError(
          "TAB_OWNERSHIP_VIOLATION",
          "Another MCP client currently holds an active tab on this profile.",
          { blockingTabCount: blockingTabs.length, blockingTabs },
        );
      }
      const ownQueueKey = `${safeId}:${clientId}`;
      for (const key of host.opQueues.keys()) {
        if (key.startsWith(`${safeId}:`) && key !== ownQueueKey && !key.startsWith(ownQueueKey + ":")) {
          const blockingTabs = await host.tabs.describeBlockingTabs(safeId, clientId, handle?.context.pages(), handle?.startupPage);
          throw new HansonError(
            "TAB_OWNERSHIP_VIOLATION",
            "Another client operation is currently queued on this profile.",
            { blockingTabCount: blockingTabs.length, blockingTabs },
          );
        }
      }
      const capturedTabs: CapturedOwnedTabState[] = [];
      let skippedTabCount = 0;
      if (handle) {
        const reconciled = await host.ensureContextReconciled(safeId, handle);
        if (!reconciled) {
          throw new HansonError(
            "BROWSER_UNAVAILABLE",
            "Persisted tab ownership reconciliation is incomplete; refusing to restart this browser profile.",
          );
        }
        if (host.tabs.hasOtherActiveClients(safeId, clientId)) {
          const blockingTabs = await host.tabs.describeBlockingTabs(safeId, clientId, handle.context.pages(), handle.startupPage);
          throw new HansonError(
            "TAB_OWNERSHIP_VIOLATION",
            "Another MCP client has an active tab open on this profile. Wait until it finishes before restarting.",
            { blockingTabCount: blockingTabs.length, blockingTabs },
          );
        }
        const activeOwnTab = host.tabs.getExistingTab(safeId, clientId);
        const allOwnTabs = typeof host.tabs.ownedTabs === "function"
          ? host.tabs.ownedTabs(safeId, clientId)
          : activeOwnTab
            ? [activeOwnTab]
            : [];
        const hasLiveOwnPopup = allOwnTabs.some(
          (tab) => (tab.interceptor?.getAllowedPopups?.() ?? []).some((p) => !p.isClosed()),
        );
        const ownPagesSet = new Set<Page>(allOwnTabs.map((t) => t.page));
        const livePages = handle.reattachedOrphanPages
          ? handle.context.pages().filter(
              (p) => !handle.reattachedOrphanPages!.has(p) || host.tabs.getPageOwner(p) !== null,
            )
          : handle.context.pages();
        const rawBlockerType = hasLiveOwnPopup
          ? "operator_tab_or_popup"
          : restartBlockerHint(livePages, ownPagesSet, handle.startupPage);
        // Honor Hub Controls `internalPages`: when `allow`, non-sensitive Chrome onboarding/error
        // bootstrap pages do not block restarting the profile.
        const internalPagesMode = host.store?.controls
          ? resolveControls(host.store.controls.read().controls, { profileId: safeId, clientId }).internalPages
          : "block";
        const blockerType =
          (rawBlockerType === "browser_onboarding" || rawBlockerType === "browser_navigation_error") &&
          internalPagesMode === "allow"
            ? null
            : rawBlockerType;
        if (blockerType) {
          const blockingTabs = await host.tabs.describeBlockingTabs(safeId, clientId, livePages, handle.startupPage);
          const blockerLabel = hasLiveOwnPopup
            ? "An active popup window"
            : blockerType === "operator_tab_or_popup"
              ? "An operator tab or extra popup"
              : describeBrowserInternalPage(blockerType);
          throw new HansonError(
            "TAB_OWNERSHIP_VIOLATION",
            `${blockerLabel} is open in this profile. Ask the operator to review it before restarting.`,
            { blockerType, blockingTabCount: blockingTabs.length, blockingTabs },
          );
        }

        // Snapshot caller-owned ordinary tabs so headed <-> headless switches preserve active work.
        if (requestedMode !== "stop") {
          for (const tab of allOwnTabs) {
            if (tab.page.isClosed()) continue;
            const rawUrl = tab.page.url();
            if (isSafeRestorableTabUrl(rawUrl)) {
              capturedTabs.push({
                oldTabId: tab.tabId,
                url: rawUrl,
                isActive: activeOwnTab ? tab === activeOwnTab : capturedTabs.length === 0,
                taskPrefixOverride: extractTaskPrefix(tab.tabId),
              });
            } else if (rawUrl && rawUrl !== "about:blank") {
              skippedTabCount += 1;
            }
          }
        }
      }

      // Tab reconciliation above can yield while a viewer takes control or the user starts typing.
      host.assertProfileIdleForManagement(safeId);
      if (requestedMode === "stop") {
        if (!handle) {
          return {
            profileId: safeId,
            mode: "stopped",
            headless: null,
            restarted: false,
            message: `Profile "${safeId}" is already stopped.`,
          };
        }
        const consumeStopApproval = prepareSystemManagementApproval(host, safeId, clientId, requestedMode);
        consumeStopApproval();
        host.store?.recovery?.releasePause(safeId);
        let releaseStop!: () => void;
        const stopBarrier = new Promise<void>((resolve) => {
          releaseStop = resolve;
        });
        host.profileRestarts.set(safeId, stopBarrier);
        try {
          const stopped = await host.stopProfileBrowser(safeId);
          if (!stopped) {
            throw new HansonError("BROWSER_UNAVAILABLE", `Unable to stop browser for profile "${safeId}".`);
          }
          return {
            profileId: safeId,
            mode: "stopped",
            headless: null,
            restarted: true,
            message: `Stopped profile "${safeId}" cleanly.`,
          };
        } finally {
          if (host.profileRestarts.get(safeId) === stopBarrier) {
            host.profileRestarts.delete(safeId);
          }
          releaseStop();
        }
      }

      // Enforce Hub visibility, display availability, and auto-launch policies before checking/consuming approvals.
      const bgMode = host.resolveRunInBackgroundMode(safeId, storedProfile, { clientId });
      const controlsSnapshot = host.store?.controls?.read().controls;
      const autoLaunchMode = controlsSnapshot
        ? resolveControls(controlsSnapshot, { profileId: safeId, clientId }).autoLaunchBrowser
        : storedProfile.autoLaunch
          ? "allow"
          : "block";

      if (!handle && autoLaunchMode === "block") {
        throw new HansonError(
          "FORBIDDEN",
          `Auto-launch is set to "block" for profile "${safeId}".`,
        );
      }

      const targetHeadless =
        requestedMode === "headed"
          ? false
          : requestedMode === "headless"
            ? true
            : handle
              ? handle.state.headless
              : bgMode !== "off";

      if (!targetHeadless && bgMode === "on") {
        throw new HansonError(
          "FORBIDDEN",
          `Run in background is locked to "on" (headless-only) for profile "${safeId}". Switch Run in background to "auto" or "off" in the Control Portal to allow visible browser fallback.`,
        );
      }
      if (targetHeadless && bgMode === "off") {
        throw new HansonError(
          "FORBIDDEN",
          `Run in background is locked to "off" (headed-only) for profile "${safeId}".`,
        );
      }
      if (!targetHeadless) {
        if (
          process.env.HANSONHUB_HEADLESS === "1" ||
          (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY)
        ) {
          throw new HansonError(
            "BROWSER_UNAVAILABLE",
            "Headed browser mode is unavailable on this host (no display server).",
          );
        }
      }

      // Already running in the exact requested mode (unless explicit "restart" was asked).
      if (handle && requestedMode !== "restart" && handle.state.headless === targetHeadless) {
        if (host.store?.recovery?.state(safeId).paused) {
          prepareSystemManagementApproval(host, safeId, clientId, requestedMode)();
          host.store.recovery.releasePause(safeId);
        }
        return {
          profileId: safeId,
          mode: targetHeadless ? "headless" : "headed",
          headless: targetHeadless,
          restarted: false,
          message: `Profile "${safeId}" is already running in ${targetHeadless ? "headless" : "headed"} mode.`,
        };
      }

      let consumeLaunchApproval: (() => void) | null = null;
      if (!handle && autoLaunchMode === "ask") {
        const launchOrigin = "https://localhost";
        const launchHandle = "system:launch";
        const approvedLaunch = host.authChallenges.findApproved({
          clientId,
          profileId: safeId,
          kind: "auto_launch",
          origin: launchOrigin,
          expectedHandle: launchHandle,
        });
        if (!approvedLaunch) {
          const launchChallenge = host.authChallenges.create({
            clientId,
            profileId: safeId,
            origin: launchOrigin,
            kind: "auto_launch",
            portalKind: "auto_launch",
            accountHandle: launchHandle,
            promptText: "Approve launching this browser profile",
          });
          throw new HansonError(
            "APPROVAL_REQUIRED",
            "Approve launching this browser profile in the Control Portal.",
            {
              profileId: safeId,
              origin: launchOrigin,
              challengeId: launchChallenge.challengeId,
              reasonCode: "AUTO_LAUNCH_ASK_REQUIRED",
            },
          );
        }
        consumeLaunchApproval = () => {
          const consumed = host.authChallenges.consume(approvedLaunch.challengeId, {
            clientId,
            profileId: safeId,
            origin: launchOrigin,
            kind: "auto_launch",
            expectedHandle: launchHandle,
          });
          if (!consumed.ok) {
            throw new HansonError(
              "APPROVAL_REQUIRED",
              "Approve launching this browser profile in the Control Portal.",
              { profileId: safeId, origin: launchOrigin, reasonCode: "AUTO_LAUNCH_ASK_REQUIRED" },
            );
          }
        };
      }

      const consumeSystemApproval = prepareSystemManagementApproval(host, safeId, clientId, requestedMode);
      consumeLaunchApproval?.();
      consumeSystemApproval();
      host.store?.recovery?.releasePause(safeId);

      let releaseRestart!: () => void;
      const restartBarrier = new Promise<void>((resolve) => {
        releaseRestart = resolve;
      });
      host.profileRestarts.set(safeId, restartBarrier);
      try {
        let flushCompleted: boolean | undefined;
        if (handle) {
          if (host.stopProfileBrowserDetailed) {
            const shutdown = await host.stopProfileBrowserDetailed(safeId);
            if (!shutdown.exited) {
              throw new HansonError("BROWSER_UNAVAILABLE", `Unable to stop browser for profile "${safeId}".`);
            }
            flushCompleted = shutdown.flushCompleted;
          } else {
            const stopped = await host.stopProfileBrowser(safeId);
            if (!stopped) {
              throw new HansonError("BROWSER_UNAVAILABLE", `Unable to stop browser for profile "${safeId}".`);
            }
          }
        }
        const launched = await host.launchProfile(safeId, { headless: targetHeadless });
        if (launched.headless !== targetHeadless) {
          throw new HansonError(
            "BROWSER_UNAVAILABLE",
            `Unable to launch profile "${safeId}" in ${targetHeadless ? "headless" : "headed"} mode.`,
          );
        }
        // Track agent-initiated headed restarts under `runInBackground: "auto"` so idle maintenance
        // steps the browser back down to headless instead of leaving it stuck on the desktop.
        // Profiles set to `runInBackground: "off"` remain pinned headed.
        if (!launched.headless && bgMode === "auto") {
          host.markAutoEscalated?.(safeId, clientId);
        } else {
          host.clearAutoEscalated?.(safeId);
        }

        let restoreSummary: ModeSwitchRestoreSummary | null = null;
        if (capturedTabs.length > 0 && host.restoreOwnedTabsAfterModeSwitch) {
          restoreSummary = await host.restoreOwnedTabsAfterModeSwitch(clientId, safeId, capturedTabs);
        }
        const totalSkipped = skippedTabCount + (restoreSummary?.skippedTabCount ?? 0);
        const restoredNote =
          restoreSummary && restoreSummary.restoredTabCount > 0
            ? ` Restored ${restoreSummary.restoredTabCount} owned tab${restoreSummary.restoredTabCount === 1 ? "" : "s"}; verify page and auth state with read_page.`
            : "";
        return {
          profileId: safeId,
          mode: launched.headless ? "headless" : "headed",
          headless: launched.headless,
          restarted: true,
          message: `Restarted profile "${safeId}" in ${launched.headless ? "headless" : "headed"} mode.${restoredNote}`,
          ...(flushCompleted !== undefined ? { flushCompleted } : {}),
          ...(restoreSummary ? {
            restoredTabCount: restoreSummary.restoredTabCount,
            ...(totalSkipped > 0 ? { skippedTabCount: totalSkipped } : {}),
            ...(restoreSummary.failedTabCount > 0 ? { failedTabCount: restoreSummary.failedTabCount } : {}),
            ...(Object.keys(restoreSummary.tabIdMap).length > 0 ? { tabIdMap: restoreSummary.tabIdMap } : {}),
          } : totalSkipped > 0 ? { skippedTabCount: totalSkipped } : {}),
        };
      } finally {
        if (host.profileRestarts.get(safeId) === restartBarrier) {
          host.profileRestarts.delete(safeId);
        }
        releaseRestart();
      }
    },
    { profileManagement: true },
  );
}

/**
 * When `Run in background` is `auto`, promote ONE managed profile from headless to a visible
 * window for browser-compatibility / human-verification evidence. Safety is assessed and acted
 * on under the per-profile restart barrier; concurrent callers coalesce, each origin gets one
 * promotion per cooldown window (no headless<->headed loops), and nothing is retried or bypassed.
 */
export async function runtimeAutoPromoteVisible(
  host: RuntimeHeadlessFallbackHost,
  clientId: string,
  profileId: string,
  context: { origin: string; blocked: boolean; tabId?: string },
): Promise<PromotionOutcome> {
  if (!context.blocked) return { tab: null };
  return coalescePromotion(host, `${profileId}|${clientId}`, async () => {
    const pending = assessAutoHeadedPromotion(host, clientId, profileId, context);
    const assessment = pending instanceof Promise ? await pending : pending;
    if (!assessment.ok) {
      if (assessment.blocker === "approval_required") {
        // Surface one Portal approval card; a repeat call reuses it.
        const hasCard = host.authChallenges.listPending().some((c) =>
          c.clientId === clientId && c.profileId === profileId && c.kind === "auto_launch" && c.accountHandle === "system:headed");
        try {
          if (!hasCard) prepareSystemManagementApproval(host, profileId, clientId, "headed");
        } catch {
          /* APPROVAL_REQUIRED carries the created card; not an error for the caller. */
        }
      }
      return { tab: null, blocker: assessment.blocker, ...(assessment.approvalNeeded ? { approvalNeeded: true } : {}) };
    }
    const oldTabId = host.tabs.getExistingTab(profileId, clientId)?.tabId;
    const consumeApproval = prepareSystemManagementApproval(host, profileId, clientId, "headed");
    let releaseRestart!: () => void;
    const restartBarrier = new Promise<void>((resolve) => {
      releaseRestart = resolve;
    });
    host.profileRestarts.set(profileId, restartBarrier);
    recordPromotion(host, profileId, context.origin);
    try {
      consumeApproval();
      host.store?.appendAudit({
        clientId,
        profileId,
        origin: context.origin,
        action: "browser.auto_headed_fallback",
        decision: "allow",
        reasonCode: "HEADLESS_BLOCK_FALLBACK",
      });
      if (!(await host.stopProfileBrowser(profileId))) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Unable to stop the headless browser.");
      }
      const relaunched = await host.launchProfile(profileId, { headless: false });
      if (relaunched.headless) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Unable to open a visible browser.");
      }
      host.markAutoEscalated?.(profileId, clientId, context.origin);
      const tab = await host.requireClientTab(clientId, profileId, { allowAutoLaunch: false });
      return {
        tab,
        ...(oldTabId && tab.tabId && oldTabId !== tab.tabId ? { tabIdMap: { [oldTabId]: tab.tabId } } : {}),
      };
    } catch (err) {
      // Restore a safe background state with an explicit reason; the ledger blocks any retry loop.
      host.clearAutoEscalated?.(profileId);
      if (!host.launcher.getAttachedHandle(profileId)) {
        await host.launchProfile(profileId, { headless: true }).catch(() => undefined);
      }
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        `Could not open a visible browser${err instanceof HansonError ? `: ${err.message}` : "."} The profile was restored to background mode; ask the operator to finish sign-in in a visible session.`,
        { reasonCode: "VISIBILITY_RESTART_FAILED" },
      );
    } finally {
      if (host.profileRestarts.get(profileId) === restartBarrier) {
        host.profileRestarts.delete(profileId);
      }
      releaseRestart();
    }
  });
}

export async function runtimeTryAutoHeadedFallback(
  host: RuntimeHeadlessFallbackHost,
  clientId: string,
  profileId: string,
  context: { origin: string; blocked: boolean; tabId?: string },
): Promise<OwnedClientTab | null> {
  return (await runtimeAutoPromoteVisible(host, clientId, profileId, context)).tab;
}
