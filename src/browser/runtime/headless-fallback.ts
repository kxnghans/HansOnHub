import type { BrowserContext, Page } from "playwright-core";
import {
  HansonError,
  type BrowserRuntimeState,
  type IStateStore,
  type LaunchProfileOptions,
  type NavigateResult,
  type ProfileRecord,
  type RunInBackgroundMode,
} from "../../contracts";
import { resolveControls } from "../../contracts/controls";
import {
  describeBrowserInternalPage,
  restartBlockerHint,
} from "../internal-page-hints";
import type { AttachedBrowserHandle, ProfileBrowserLauncher } from "../launcher";
import type { SignInChallengeRegistry } from "../local-login";
import type { ClientTabManager, OwnedClientTab } from "../tab-manager";
import type { TakeoverSessionManager } from "../takeover-session";

export interface RuntimeHeadlessFallbackHost {
  store?: IStateStore;
  launcher: ProfileBrowserLauncher;
  tabs: ClientTabManager;
  authChallenges: SignInChallengeRegistry;
  takeoverSessions: TakeoverSessionManager;
  profileRestarts: Map<string, Promise<void>>;
  opQueues: Map<string, Promise<unknown>>;
  canonicalTabProfileId(profileId: string): string;
  isContextReconciled(context: BrowserContext): boolean;
  ensureContextReconciled(profileId: string, handle: AttachedBrowserHandle): Promise<boolean>;
  enqueueClientOp<T>(profileId: string, clientId: string, operation: () => Promise<T>, options?: { allowPausedHeadedRecovery?: boolean }): Promise<T>;
  getDedicatedTakeoverPage(profileId: string): Page | undefined;
  launchProfile(profileId: string, options?: LaunchProfileOptions): Promise<BrowserRuntimeState>;
  requireClientTab(clientId: string, profileId: string, options?: { allowAutoLaunch?: boolean; origin?: string }): Promise<OwnedClientTab>;
  resolveRunInBackgroundMode(profileId: string, profile?: ProfileRecord | null): RunInBackgroundMode;
  stopProfileBrowser(profileId: string, options?: { preservePersistedTabs?: boolean }): Promise<boolean>;
  getLastProfileActivityMs?(profileId: string): number | undefined;
}

export async function runtimeRestartProfileForClient(
  host: RuntimeHeadlessFallbackHost,
  
    clientId: string,
    profileId: string,
    options?: { mode?: "headed" | "headless" | "restart" | "stop" }
  ): Promise<{
    profileId: string;
    mode: "headed" | "headless" | "stopped";
    headless: boolean | null;
    restarted: boolean;
    message: string;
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
        const handle = host.launcher.getAttachedHandle(safeId);
        const recoveryState = host.store?.recovery?.state(safeId);
        if (recoveryState?.pending) {
          throw new HansonError("UNKNOWN_OUTCOME", "Inspect and reconcile the previous write before restarting.");
        }
        if (host.takeoverSessions.isActive(safeId) || host.getDedicatedTakeoverPage(safeId)) {
          throw new HansonError(
            "PROFILE_PAUSED",
            `Profile "${safeId}" is in active operator takeover. Finish takeover or run \`hansonhub profile resume ${safeId}\`.`,
          );
        }
        // Avoid a headed-reopen catch-22: allow switching a headless paused profile to visible when no active takeover or pending write exists.
        const allowPausedHeadedSwitch =
          requestedMode === "headed" && Boolean(handle?.state.headless) && !recoveryState?.pending;
        if (recoveryState?.paused && !allowPausedHeadedSwitch) {
          throw new HansonError(
            "PROFILE_PAUSED",
            `Profile "${safeId}" is paused for operator sign-in. Resume from the Control Portal or run \`hansonhub profile resume ${safeId}\`.`,
          );
        }
        if (host.profileRestarts.has(safeId)) {
          throw new HansonError("TAB_OWNERSHIP_VIOLATION", "Profile restart is already in progress.");
        }

      // Enforce sole-ownership: never disrupt another client, queued work, or an operator's manual tab/popup.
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
        if (key.startsWith(`${safeId}:`) && key !== ownQueueKey) {
          const blockingTabs = await host.tabs.describeBlockingTabs(safeId, clientId, handle?.context.pages(), handle?.startupPage);
          throw new HansonError(
            "TAB_OWNERSHIP_VIOLATION",
            "Another client operation is currently queued on this profile.",
            { blockingTabCount: blockingTabs.length, blockingTabs },
          );
        }
      }
      if (handle) {
        const reconciled = await host.ensureContextReconciled(safeId, handle);
        if (!reconciled) {
          throw new HansonError(
            "TAB_OWNERSHIP_VIOLATION",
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
        const ownTab = host.tabs.getExistingTab(safeId, clientId);
        const livePages = handle.reattachedOrphanPages
          ? handle.context.pages().filter(
              (p) => !handle.reattachedOrphanPages!.has(p) || host.tabs.getPageOwner(p) !== null,
            )
          : handle.context.pages();
        const blockerType = restartBlockerHint(livePages, ownTab?.page, handle.startupPage);
        if (blockerType) {
          const blockingTabs = await host.tabs.describeBlockingTabs(safeId, clientId, livePages, handle.startupPage);
          const blockerLabel = blockerType === "operator_tab_or_popup"
            ? "An operator tab or extra popup"
            : describeBrowserInternalPage(blockerType);
          throw new HansonError(
            "TAB_OWNERSHIP_VIOLATION",
            `${blockerLabel} is open in this profile. Ask the operator to review it before restarting.`,
            { blockerType, blockingTabCount: blockingTabs.length, blockingTabs },
          );
        }
      }

      // Prepare (verify without consuming) systemManagement approval so callers that need multiple
      // approvals (e.g., auto_launch + systemManagement) never burn one approval before checking the next.
      const prepareSystemManagementApproval = (): (() => void) => {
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
        const operationHandle = `system:${requestedMode}`;
        const promptByMode: Record<string, string> = {
          stop: "Approve stopping this browser profile",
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
          (requestedMode !== "stop" && operationHandle !== "system:restart"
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
      };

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
        const consumeStopApproval = prepareSystemManagementApproval();
        consumeStopApproval();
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
      const bgMode = host.resolveRunInBackgroundMode(safeId, storedProfile);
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

      const consumeSystemApproval = prepareSystemManagementApproval();
      consumeLaunchApproval?.();
      consumeSystemApproval();

      let releaseRestart!: () => void;
      const restartBarrier = new Promise<void>((resolve) => {
        releaseRestart = resolve;
      });
      host.profileRestarts.set(safeId, restartBarrier);
      try {
        if (handle) {
          const stopped = await host.stopProfileBrowser(safeId);
          if (!stopped) {
            throw new HansonError("BROWSER_UNAVAILABLE", `Unable to stop browser for profile "${safeId}".`);
          }
        }
        const launched = await host.launchProfile(safeId, { headless: targetHeadless });
        if (launched.headless !== targetHeadless) {
          throw new HansonError(
            "BROWSER_UNAVAILABLE",
            `Unable to launch profile "${safeId}" in ${targetHeadless ? "headless" : "headed"} mode.`,
          );
        }
        return {
          profileId: safeId,
          mode: launched.headless ? "headless" : "headed",
          headless: launched.headless,
          restarted: true,
          message: `Restarted profile "${safeId}" in ${launched.headless ? "headless" : "headed"} mode.`,
        };
      } finally {
        if (host.profileRestarts.get(safeId) === restartBarrier) {
          host.profileRestarts.delete(safeId);
        }
        releaseRestart();
      }
      },
      { allowPausedHeadedRecovery: requestedMode === "headed" },
    );
  }

export async function runtimeIsHeadlessBlock(
  host: RuntimeHeadlessFallbackHost,
  tab: OwnedClientTab, blocked: boolean): Promise<boolean> {
    if (!host.launcher.getAttachedHandle(tab.profileId)?.state.headless) return false;
    try {
      // OTP takes precedence over title, HTTP status and empty-DOM signals on mixed challenge pages.
      return await tab.page.evaluate((otherSignal) => {
        if (document.querySelector('input[autocomplete~="one-time-code" i]')) return false;
        const bodyText = (document.body?.innerText ?? "").slice(0, 2000);
        const idpRejected =
          /\/signin\/rejected\b/i.test(document.location.pathname) ||
          /this browser or app may not be secure/i.test(bodyText) ||
          /your browser does not support the security verification/i.test(bodyText) ||
          /performing security verification/i.test(bodyText);
        return (
          otherSignal ||
          idpRejected ||
          !!document.querySelector(
            'iframe[src*="captcha" i],iframe[src*="turnstile" i],iframe[src*="challenges.cloudflare.com" i],iframe[src*="hcaptcha" i],iframe[title*="hcaptcha" i],[data-sitekey],#challenge-running,#cf-challenge-running,.cf-turnstile,.h-captcha'
          )
        );
      }, blocked);
    } catch {
      return false;
    }
  }

export function runtimeIsHeadlessNavBlock(result: NavigateResult): boolean {
    if (result.httpStatus === 429) {
      return true;
    }
    if (/\/signin\/rejected\b/i.test(result.url)) {
      return true;
    }
    if (
      /just a moment|attention required|verify you are human|robot or human|security check|captcha|couldn.?t sign you in/i.test(
        result.title
      )
    ) {
      return true;
    }
    return false;
  }

  /**
   * When `Run in background` is set to `auto`, automatically restart a headless browser as a
   * visible window once if a site blocks headless mode, provided no other client or operator tab
   * shares the profile, and serialize the restart against concurrent profile work.
   */
export async function runtimeTryAutoHeadedFallback(
  host: RuntimeHeadlessFallbackHost,
  
    clientId: string,
    profileId: string,
    context: { origin: string; blocked: boolean; tabId?: string }
  ): Promise<OwnedClientTab | null> {
    if (!context.blocked || process.env.HANSONHUB_HEADLESS === "1") {
      return null;
    }
    if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
      return null;
    }
    const handle = host.launcher.getAttachedHandle(profileId);
    if (!handle?.state.headless) {
      return null;
    }
    const storedProfile = host.store?.getProfile(profileId);
    if (
      !storedProfile ||
      storedProfile.unmanaged ||
      host.store?.getPaused() ||
      host.store?.recovery?.state(profileId).paused ||
      host.takeoverSessions.isActive(profileId) ||
      host.profileRestarts.has(profileId)
    ) {
      return null;
    }
    if (host.resolveRunInBackgroundMode(profileId, storedProfile) !== "auto") {
      return null;
    }
    if (!host.isContextReconciled(handle.context)) {
      if (!(await host.ensureContextReconciled(profileId, handle))) {
        return null;
      }
    }
    if (host.tabs.hasOtherActiveClients(profileId, clientId)) {
      return null;
    }
    // Preserve manually opened operator tabs and any live popups/extra tabs owned outside this client's single main tab,
    // while ignoring unowned orphaned pre-restart tabs left inside a reattached headless browser.
    const ownTab = host.tabs.getExistingTab(profileId, clientId);
    if (!ownTab || handle.context.pages().some(page =>
      !page.isClosed() &&
      page !== ownTab.page &&
      (host.tabs.getPageOwner(page) !== null || !handle.reattachedOrphanPages?.has(page)) &&
      !(page === handle.startupPage && (page.url() === "about:blank" || page.url().startsWith("chrome://newtab")))
    )) return null;
    const ownQueueKey = `${profileId}:${clientId}`;
    const ownTabQueueKey = context.tabId ? `${profileId}:${clientId}:${context.tabId}` : null;
    for (const key of host.opQueues.keys()) {
      if (key.startsWith(`${profileId}:`) && key !== ownQueueKey && key !== ownTabQueueKey) {
        return null;
      }
    }

    let releaseRestart!: () => void;
    const restartBarrier = new Promise<void>((resolve) => {
      releaseRestart = resolve;
    });
    host.profileRestarts.set(profileId, restartBarrier);
    try {
      host.store?.appendAudit({
        clientId,
        profileId,
        origin: context.origin,
        action: "browser.auto_headed_fallback",
        decision: "allow",
        reasonCode: "HEADLESS_BLOCK_FALLBACK",
      });

      if (!await host.stopProfileBrowser(profileId)) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Unable to stop the headless browser.");
      }
      const relaunched = await host.launchProfile(profileId, { headless: false });
      if (relaunched.headless) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Unable to open a visible browser.");
      }
      return await host.requireClientTab(clientId, profileId, { allowAutoLaunch: false });
    } finally {
      if (host.profileRestarts.get(profileId) === restartBarrier) {
        host.profileRestarts.delete(profileId);
      }
      releaseRestart();
    }
  }

export const DEFAULT_IDLE_HEADED_STEP_DOWN_MS = 10 * 60 * 1000;

/**
 * Principle #6 ("Stay invisible until visibility is required"):
 * Step an idle `runInBackground: "auto"` profile back from headed to headless once no
 * client operations, takeover sessions, pending auth challenges, human activity, or
 * manually opened operator tabs remain active. Fails closed on every safety boundary.
 */
export async function runtimeTryIdleHeadedStepDown(
  host: RuntimeHeadlessFallbackHost,
  profileId: string,
  options?: {
    lastActivityMs?: number;
    minIdleMs?: number;
    nowMs?: number;
  }
): Promise<boolean> {
  const safeId = host.canonicalTabProfileId(profileId);
  const nowMs = options?.nowMs ?? Date.now();
  const minIdleMs = Math.max(0, options?.minIdleMs ?? DEFAULT_IDLE_HEADED_STEP_DOWN_MS);

  const checkSafeToStepDown = (): AttachedBrowserHandle | null => {
    if (host.store?.getPaused()) return null;
    if (host.profileRestarts.has(safeId)) return null;

    const currentHandle = host.launcher.getAttachedHandle(safeId);
    if (!currentHandle || currentHandle.state.headless) return null;

    const storedProfile = host.store?.getProfile(safeId);
    if (!storedProfile || storedProfile.isProtected || storedProfile.unmanaged) return null;
    if (host.resolveRunInBackgroundMode(safeId, storedProfile) !== "auto") return null;

    const effectiveLastActivityMs = host.getLastProfileActivityMs
      ? host.getLastProfileActivityMs(safeId)
      : options?.lastActivityMs;
    if (effectiveLastActivityMs === undefined || nowMs - effectiveLastActivityMs < minIdleMs) {
      return null;
    }

    const recoveryState = host.store?.recovery?.state(safeId);
    if (
      host.takeoverSessions.isActive(safeId) ||
      host.getDedicatedTakeoverPage(safeId) ||
      recoveryState?.paused ||
      recoveryState?.pending ||
      host.tabs.isAnyHumanActiveOnProfile(safeId)
    ) {
      return null;
    }

    if (host.authChallenges.listPending().some((challenge) => challenge.profileId === safeId)) {
      return null;
    }

    for (const key of host.opQueues.keys()) {
      if (key.startsWith(`${safeId}:`)) {
        return null;
      }
    }

    return currentHandle;
  };

  let handle = checkSafeToStepDown();
  if (!handle) return false;

  if (!host.isContextReconciled(handle.context)) {
    if (!(await host.ensureContextReconciled(safeId, handle))) {
      return false;
    }
    // Re-verify every synchronous safety boundary after awaiting reconciliation (prevents TOCTOU races).
    handle = checkSafeToStepDown();
    if (!handle) return false;
  }

  // Never close a visible window if the human operator opened a manual tab inside it.
  const activeHandle = handle;
  const hasManualOperatorTab = activeHandle.context.pages().some((page) =>
    !page.isClosed() &&
    host.tabs.getPageOwner(page) === null &&
    !activeHandle.reattachedOrphanPages?.has(page) &&
    !(page === activeHandle.startupPage && (page.url() === "about:blank" || page.url().startsWith("chrome://newtab")))
  );
  if (hasManualOperatorTab) {
    return false;
  }

  // Final atomic activity & safety recheck immediately before acquiring the restart barrier.
  handle = checkSafeToStepDown();
  if (!handle) {
    return false;
  }

  let releaseRestart!: () => void;
  const restartBarrier = new Promise<void>((resolve) => {
    releaseRestart = resolve;
  });
  host.profileRestarts.set(safeId, restartBarrier);
  try {
    // Preserve persisted agent_tabs rows so tab IDs and session continuity survive the step-down.
    if (!(await host.stopProfileBrowser(safeId, { preservePersistedTabs: true }))) {
      return false;
    }
    let relaunched: BrowserRuntimeState | null = null;
    try {
      relaunched = await host.launchProfile(safeId, { headless: true });
    } catch {
      relaunched = null;
    }
    if (!relaunched || !relaunched.headless) {
      // Roll back to headed mode on failed headless relaunch without replaying any mutation.
      await host.launchProfile(safeId, { headless: false }).catch(() => undefined);
      return false;
    }
    host.store?.appendAudit({
      clientId: "daemon",
      profileId: safeId,
      origin: "about:blank",
      action: "browser.auto_headless_step_down",
      decision: "allow",
      reasonCode: "IDLE_HEADED_STEP_DOWN",
    });
    return true;
  } finally {
    if (host.profileRestarts.get(safeId) === restartBarrier) {
      host.profileRestarts.delete(safeId);
    }
    releaseRestart();
  }
}

  /** Serialize write dispatches per profile so concurrent clients wait instead of colliding on recovery state. */
