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
import type { GracefulShutdownResult } from "../profile-supervisor";
import type { SignInChallengeRegistry } from "../local-login";
import type { ClientTabManager, OwnedClientTab } from "../tab-manager";
import type { TakeoverSessionManager } from "../takeover-session";

export interface CapturedOwnedTabState {
  oldTabId: string;
  url: string;
  isActive: boolean;
  taskPrefixOverride?: string;
}

export interface ModeSwitchRestoreSummary {
  restoredTabCount: number;
  skippedTabCount: number;
  failedTabCount: number;
  tabIdMap: Record<string, string>;
}

const SENSITIVE_CALLBACK_PATH_RE = /\/(?:oauth|auth|sso|oidc|saml|login)\/callback\b|\/signin-oidc\b/i;
const SENSITIVE_CALLBACK_PARAMS = new Set([
  "code",
  "token",
  "id_token",
  "access_token",
  "refresh_token",
  "oauth_token",
  "oauth_verifier",
  "samlresponse",
]);

/**
 * Determine whether an owned tab URL is safe to reopen automatically after a mode transition.
 * Excludes blank/internal URLs and single-use OAuth/auth callback URLs so mode switching never
 * replays an authentication callback.
 */
export function isSafeRestorableTabUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || rawUrl === "about:blank") return false;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (SENSITIVE_CALLBACK_PATH_RE.test(parsed.pathname)) return false;
  for (const key of parsed.searchParams.keys()) {
    if (SENSITIVE_CALLBACK_PARAMS.has(key.toLowerCase())) return false;
  }
  if (parsed.hash) {
    const hashLower = parsed.hash.toLowerCase();
    if (
      hashLower.includes("access_token=") ||
      hashLower.includes("id_token=") ||
      hashLower.includes("code=")
    ) {
      return false;
    }
  }
  return true;
}

const TASK_PREFIX_RE = /^(t[0-9a-f]{24}_)/;

export function extractTaskPrefix(tabId: string): string | undefined {
  return TASK_PREFIX_RE.exec(tabId)?.[1];
}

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
  attachExistingProfile?(profileId: string): Promise<AttachedBrowserHandle | null>;
  enqueueClientOp<T>(profileId: string, clientId: string, operation: () => Promise<T>, options?: { allowPausedHeadedRecovery?: boolean }): Promise<T>;
  getDedicatedTakeoverPage(profileId: string): Page | undefined;
  launchProfile(profileId: string, options?: LaunchProfileOptions): Promise<BrowserRuntimeState>;
  requireClientTab(clientId: string, profileId: string, options?: { allowAutoLaunch?: boolean; origin?: string }): Promise<OwnedClientTab>;
  resolveRunInBackgroundMode(
    profileId: string,
    profile?: ProfileRecord | null,
    scope?: { clientId?: string; origin?: string },
  ): RunInBackgroundMode;
  stopProfileBrowser(profileId: string): Promise<boolean>;
  stopProfileBrowserDetailed?(profileId: string): Promise<GracefulShutdownResult>;
  restoreOwnedTabsAfterModeSwitch?(
    clientId: string,
    profileId: string,
    captured: readonly CapturedOwnedTabState[],
  ): Promise<ModeSwitchRestoreSummary>;
  markAutoEscalated?(profileId: string, clientId: string, origin?: string): void;
  clearAutoEscalated?(profileId: string): void;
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
        if (key.startsWith(`${safeId}:`) && key !== ownQueueKey) {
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
        // Explicit user/agent visibility changes own the window mode (never auto-step-down an explicit headed choice).
        host.clearAutoEscalated?.(safeId);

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
        const isRenderedVisible = (el: Element): boolean => {
          const htmlEl = el as HTMLElement;
          if (htmlEl.hidden || htmlEl.getAttribute("aria-hidden") === "true") return false;
          const style = window.getComputedStyle(htmlEl);
          if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) {
            return false;
          }
          const rect = htmlEl.getBoundingClientRect();
          return rect.width > 1 && rect.height > 1;
        };
        const visibleCaptcha = Array.from(
          document.querySelectorAll(
            'iframe[src*="captcha" i],iframe[src*="turnstile" i],iframe[src*="challenges.cloudflare.com" i],iframe[src*="hcaptcha" i],iframe[title*="hcaptcha" i],[data-sitekey],#challenge-running,#cf-challenge-running,.cf-turnstile,.h-captcha',
          ),
        ).some((el) => {
          // Skip passive invisible reCAPTCHA badges (e.g. .grecaptcha-badge) that sit on normal logged-in dashboards.
          if (el.closest(".grecaptcha-badge")) return false;
          const cls = typeof (el as HTMLElement).className === "string" ? (el as HTMLElement).className : "";
          if (/\bgrecaptcha-badge\b/i.test(cls)) return false;
          return isRenderedVisible(el);
        });
        return otherSignal || idpRejected || visibleCaptcha;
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
    const recovery = host.store?.recovery?.state(profileId);
    const controlsSnapshot = host.store?.controls?.read().controls;
    const systemManagementMode = controlsSnapshot
      ? resolveControls(controlsSnapshot, { profileId, clientId, origin: context.origin }).systemManagement
      : "ask";
    if (
      !storedProfile ||
      storedProfile.isProtected ||
      storedProfile.unmanaged ||
      systemManagementMode === "block" ||
      host.store?.getPaused() ||
      recovery?.paused ||
      recovery?.pending ||
      host.takeoverSessions.isActive(profileId) ||
      host.profileRestarts.has(profileId)
    ) {
      return null;
    }
    if (host.resolveRunInBackgroundMode(profileId, storedProfile, { clientId, origin: context.origin }) !== "auto") {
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
      host.markAutoEscalated?.(profileId, clientId, context.origin);
      return await host.requireClientTab(clientId, profileId, { allowAutoLaunch: false });
    } finally {
      if (host.profileRestarts.get(profileId) === restartBarrier) {
        host.profileRestarts.delete(profileId);
      }
      releaseRestart();
    }
  }

  /** Serialize write dispatches per profile so concurrent clients wait instead of colliding on recovery state. */
