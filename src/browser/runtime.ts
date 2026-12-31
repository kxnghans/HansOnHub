import { toAuthObservationFacts } from "./page/auth-observation";
import { summarizeOpenPopups } from "./page/common";
import type { ResolvedVaultBinding } from "./vault/bindings";
import type { BrowserContext, Page } from "playwright-core";
import {
  AUTH_SUBDOMAIN_PATTERN,
  detectAndSurfaceActiveChallenge,
  detectAuthWallHeuristics,
  getPageId,
  executeHeuristicSignIn,
  localLogin,
  loginSite,
  SignInChallengeRegistry,
  SignInCircuitBreaker,
} from "./local-login";
import {
  diagnoseMappedAccount,
  listResolvedVaultBindings,
  listResolvedVaultBindingsAsync,
  readCredentialFromProviders,
} from "./credential-provider";
import { signInGoogle } from "./google-login";
import { ChallengeE2eeBox } from "../crypto/challenge-e2ee";
import { cancelDownloads, hasActiveDownloadJobs } from "./download-jobs";
import { resolveEffectiveFilePolicy } from "./file-policy";
import { detectPageAuthStatus } from "./page-ops";
import path from "node:path";
import { markOperationPhase, OperationQueue, withOperationDeadline } from "./runtime/operation-queue";
import { assertRequestNotAborted, getActiveRequestSignal } from "../core/recovery";
import { recoverDestination } from "./page/navigation-recovery";
import { summarizeNodeHealth } from "../server/node-health";
import {
  assertSafeProfileId,
  HansonError,
  parseCanonicalOrigin,
  type BlockedOriginSummary,
  type BrowserRuntimeState,
  type DiscoveredBrowser,
  type IBrowserRuntime,
  type InspectPageOptions,
  type InspectPageResult,
  type InteractAction,
  type InteractResult,
  type IPolicyEvaluator,
  type IStateStore,
  type LaunchProfileOptions,
  type NavigateOptions,
  type NavigateResult,
  type ReadPageOptions,
  type ReadPageResult,
  type ScreenshotOptions,
  type ScreenshotResult,
  type AgentAuthBlockerPayload,
  type ApprovalReviewScreenshotResult,
  type SessionStatusResult,
  type SetViewportOptions,
  type SetViewportResult,
} from "../contracts";
import { discoverBrowser as discoverLocalBrowser } from "./discovery";
import {
  buildRemoteDebuggingRequiredError,
  inferBrowserKindFromUserDataDir,
  probeDevToolsActivePort,
} from "./default-browser-attach";
import { BlockedOriginTracker } from "./interceptor";
import {
  getPageTargetId,
  probeExternalCdpUrl,
  ProfileBrowserLauncher,
  type AttachedBrowserHandle,
} from "./launcher";
import { hashInteractionTarget } from "./page/interaction-helpers";
import { isLikelySsoTarget, LOGIN_PATH_PATTERN, resolveTargetPage, withBoundedTimeout } from "./page/common";
import {
  captureLazyReviewScreenshot,
  checkSessionStatus,
  executeInteraction,
  inspectPage,
  navigatePage,
  readPage,
  setPageViewport,
  takeScreenshot,
} from "./page-ops";
import {
  buildSafeAgentActionLabel,
  createAgentVisualActionEvent,
  showAgentVisualAction,
  type AgentVisualActionEvent,
  type ShowOverlayActionInput,
} from "./page/agent-visual-overlay";
import { InteractionPacer, resolvePaceMinIntervalMs } from "./pacing";
import { resolveControls } from "../contracts/controls";
import { SessionKeepAlive } from "./session-keepalive";
import {
  TakeoverSessionManager,
  type TakeoverBandwidthProfile,
  type TakeoverFrameQueryOptions,
  type TakeoverFrameSnapshot,
  type TakeoverMode,
  type TakeoverModeSwitchResult,
  type TakeoverInputEvent,
  type TakeoverResumeResult,
  type TakeoverStreamOptions,
  type TakeoverUnchangedFrame,
} from "./takeover-session";
import { runTakeoverVault, type TakeoverVaultRequest } from "./takeover-vault";
import { validateTakeoverOrigin } from "../server/takeover-guard";
import { TabHumanActivityTracker } from "./human-activity";
import { ClientTabManager, type OwnedClientTab } from "./tab-manager";
import { restartBlockerHint } from "./internal-page-hints";
import type { GracefulShutdownResult } from "./profile-supervisor";
import {
  extractTaskPrefix,
  isSafeRestorableTabUrl,
  runtimeIsHeadlessBlock,
  runtimeIsHeadlessNavBlock,
  runtimeRestartProfileForClient,
  prepareSystemManagementApproval,
  runtimeTryAutoHeadedFallback,
  type CapturedOwnedTabState,
  type ModeSwitchRestoreSummary,
  type RuntimeHeadlessFallbackHost,
} from "./runtime/headless-fallback";
import {
  runtimeFillPaymentMethod,
  runtimeInsertVaultSecret,
  runtimeListAuthChallenges,
  runtimeRespondAuthChallenge,
  runtimeSubmitAuthOtp,
  type RuntimeVaultChallengesHost,
} from "./runtime/vault-challenges";
import {
  runtimeSignInWithVault,
  type RuntimeVaultSignInHost,
} from "./runtime/vault-sign-in";

export interface PlaywrightBrowserRuntimeOptions {
  homeDir: string;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  pacer?: InteractionPacer;
  paceMinIntervalMs?: number;
  /** Caller deadline. In-flight browser work retains ownership until it settles. */
  opQueueTimeoutMs?: number;
  /** Idle duration before an automatically escalated `auto` profile returns to headless (Principle #6). Defaults to 5 minutes. */
  autoStepDownIdleMs?: number;
  /** Idle duration before a completely inactive managed browser flushes cookies and hibernates (0 disables). Defaults to 30 minutes. */
  idleBrowserShutdownMs?: number;
  /** Optional immediate sync/webhook nudge invoked when pauses or challenges are created. */
  onPendingRequestCreated?: () => void;
}

const DEFAULT_OP_QUEUE_TIMEOUT_MS = 20_000;
const DEFAULT_AUTO_STEP_DOWN_IDLE_MS = 5 * 60_000;
const DEFAULT_IDLE_BROWSER_SHUTDOWN_MS = 30 * 60_000;
const LIST_TABS_TIMEOUT_MS = 10_000;
const CONTROL_PROBE_TIMEOUT_MS = 1_500;
const POPUP_CHALLENGE_PROBE_TIMEOUT_MS = 2_000;

function isAuthPopupUrl(origin: string, url: string): boolean {
  if (isLikelySsoTarget(origin, url)) return true;
  try {
    const parsed = new URL(url);
    return AUTH_SUBDOMAIN_PATTERN.test(parsed.hostname) || LOGIN_PATH_PATTERN.test(parsed.pathname);
  } catch {
    return false;
  }
}

/**
 * Concrete `IBrowserRuntime` orchestrating detached Chromium lifecycle,
 * per-client tab isolation, default-deny CDP/Playwright request interception,
 * and bounded page operations.
 */
export class PlaywrightBrowserRuntime implements IBrowserRuntime {
  private readonly homeDir: string;
  private readonly policy: IPolicyEvaluator;
  private readonly store?: IStateStore;
  private readonly launchingRoots = new Set<string>();
  private readonly fallbackNotified = new Set<string>();
  private readonly authChallenges = new SignInChallengeRegistry();
  private readonly signInBreaker = new SignInCircuitBreaker();
  private readonly challengeE2ee = new ChallengeE2eeBox();
  private challengeE2eePublicJwk: JsonWebKey | null = null;
  private readonly launcher: ProfileBrowserLauncher;
  private readonly blockedOrigins: BlockedOriginTracker;
  private readonly pacer: InteractionPacer;
  private readonly tabs: ClientTabManager;
  private readonly keepAlive: SessionKeepAlive;
  private readonly takeoverSessions: TakeoverSessionManager;
  private readonly opQueueTimeoutMs: number;
  private readonly autoStepDownIdleMs: number;
  private readonly idleBrowserShutdownMs: number;
  private readonly profileLastActivityAt = new Map<string, number>();
  private readonly autoEscalatedProfiles = new Map<
    string,
    { escalatedAt: number; lastActivityAt: number; clientId: string; origin?: string }
  >();
  private autoStepDownTimer: ReturnType<typeof setInterval> | null = null;
  private onPendingRequestCreated?: () => void;
  private get takeoverPages() { return this.takeoverSessions.profiles.pages; }
  // Cached local loopback CDP `/json/list` metadata for running detached profiles so active-session
  // favicons and tab counts appear immediately on daemon boot without waiting for a first tap or attach.
  private readonly detachedWatchCache = new Map<
    string,
    { host?: string; headless: boolean; tabCount: number; cdpPort: number; checkedAt: number }
  >();
  private readonly detachedWatchInFlight = new Set<string>();
  private get takeoverTargets() { return this.takeoverSessions.profiles.targets; }
  private readonly profileRestarts = new Map<string, Promise<void>>();
  onActivity?: (active:boolean)=>void;
  public setPendingRequestHandler(handler: (() => void) | undefined): void {
    this.onPendingRequestCreated = handler;
  }
  private readonly operations = new OperationQueue();
  private readonly opQueues = this.operations.active;
  private readonly profileWrites = new OperationQueue();

  constructor(options: PlaywrightBrowserRuntimeOptions) {
    this.homeDir = path.resolve(options.homeDir);
    this.policy = options.policy;
    this.store = options.store;
    this.opQueueTimeoutMs = options.opQueueTimeoutMs ?? DEFAULT_OP_QUEUE_TIMEOUT_MS;
    this.autoStepDownIdleMs = Math.max(
      1_000,
      options.autoStepDownIdleMs ?? DEFAULT_AUTO_STEP_DOWN_IDLE_MS,
    );
    this.idleBrowserShutdownMs =
      options.idleBrowserShutdownMs === 0
        ? 0
        : Math.max(1_000, options.idleBrowserShutdownMs ?? DEFAULT_IDLE_BROWSER_SHUTDOWN_MS);
    this.onPendingRequestCreated = options.onPendingRequestCreated;
    this.takeoverSessions = new TakeoverSessionManager({
      onPageSwitched: (profileId, page) => {
        this.takeoverPages.set(profileId, page, this.takeoverPages.borrowed(profileId));
      },
      onSessionExpired: ({ profileId, mode }) => {
        this.store?.appendAudit({
          profileId,
          action: "takeover.session.expired",
          decision: "allow",
          reasonCode: "IDLE_TIMEOUT",
          origin: this.store?.recovery?.state(profileId).origin ?? null,
        });
        this.releaseStaleRemoteTakeoverPause(profileId, mode, true);
      },
      onSessionClosed: (profileId, mode) => {
        this.releaseStaleRemoteTakeoverPause(profileId, mode, false);
      },
    });
    this.store?.controls?.subscribe(()=>cancelDownloads(owner=>owner.homeDir===this.homeDir &&
      (!resolveEffectiveFilePolicy({
        store: this.store,
        profileId: owner.profileId,
        clientId: owner.clientId,
        origin: owner.origin,
      }).enabled ||
        this.store?.getClient(owner.clientId)?.revokedAt!==null ||
        this.store?.getPaused()===true ||
        this.store?.recovery?.state(owner.profileId).paused===true ||
        !this.policy.evaluateNavigation(owner.clientId,owner.profileId,owner.origin).allowed)));
    this.launcher = new ProfileBrowserLauncher(this.homeDir);
    this.blockedOrigins = new BlockedOriginTracker({ store: this.store });
    this.pacer =
      options.pacer ??
      new InteractionPacer({
        minIntervalMs: options.paceMinIntervalMs ?? resolvePaceMinIntervalMs(process.env),
      });
    this.tabs = new ClientTabManager(this.policy, this.blockedOrigins, this.store);

    this.keepAlive = new SessionKeepAlive({
      isProfileIdle: (profileId) => this.isProfileIdle(profileId),
      getAttachedContext: (profileId) => this.launcher.getAttachedHandle(profileId)?.context ?? null,
    });
    this.keepAlive.start();
    const stepDownCheckMs = Math.min(60_000, Math.max(1_000, Math.floor(this.autoStepDownIdleMs / 2)));
    this.autoStepDownTimer = setInterval(() => {
      this.takeoverSessions.sweepExpiredSessions();
      if (this.autoEscalatedProfiles.size > 0) {
        void this.sweepAutoStepDown().catch(() => {});
      }
      void this.sweepIdleBrowsers().catch(() => {});
    }, stepDownCheckMs);
    this.autoStepDownTimer.unref?.();
    // Pre-warm ephemeral RSA-OAEP public key so OTP challenges advertise E2EE immediately.
    void this.challengeE2ee.getPublicKeyJwk().then((jwk) => {
      this.challengeE2eePublicJwk = jwk;
    }).catch(() => {});

    this.launcher.onProfileDisconnected((profileId) => {
      this.pacer.clear(profileId);
      this.keepAlive.clearProfile(profileId);
      this.takeoverPages.delete(profileId);
      this.autoEscalatedProfiles.delete(profileId);
      this.profileLastActivityAt.delete(profileId);
      void this.takeoverSessions.stop(profileId);
      // Preserve SQLite `agent_tabs` rows on unexpected CDP disconnect so surviving tabs
      // are re-adopted automatically on reconnect (explicit stopProfileBrowser deletes rows).
      void this.tabs.releaseProfileInMemory(profileId);
    });
  }

  private readonly watchedChallengePages = new WeakSet<Page>();
  private readonly reconciliationPromises = new WeakMap<BrowserContext, Promise<boolean>>();
  private readonly reconciledCompleteContexts = new WeakSet<BrowserContext>();
  private readonly unownedActivityTrackers = new WeakMap<Page, TabHumanActivityTracker>();
  private readonly pendingBreakerResets = new WeakMap<
    Page,
    Array<{ profileId: string; challengeOrigin: string; requestedOrigin?: string }>
  >();

  private rememberBreakerReset(
    page: Page,
    profileId: string,
    challengeOrigin: string,
    requestedOrigin?: string,
  ): void {
    let entries = this.pendingBreakerResets.get(page);
    if (!entries) {
      entries = [];
      this.pendingBreakerResets.set(page, entries);
    }
    const exists = entries.some(
      (e) =>
        e.profileId === profileId &&
        e.challengeOrigin === challengeOrigin &&
        e.requestedOrigin === requestedOrigin,
    );
    if (!exists) {
      entries.push({ profileId, challengeOrigin, ...(requestedOrigin ? { requestedOrigin } : {}) });
    }
  }

  private watchPageChallenges(page: Page): void {
    if (this.watchedChallengePages.has(page)) return;
    this.watchedChallengePages.add(page);
    const pageId = getPageId(page);
    page.on("close", () => {
      this.pendingBreakerResets.delete(page);
      this.authChallenges.invalidateByPage(pageId, null);
      this.removeTakeoverTargets(page);
    });
    page.on("framenavigated", (frame) => {
      if (frame !== page.mainFrame()) return;
      this.removeTakeoverTargets(page, frame.url());
      this.authChallenges.invalidateByPage(pageId, frame.url(), (retired) => {
        if (
          retired.kind === "phone_push" ||
          retired.kind === "qr_link" ||
          retired.kind === "qr_opaque"
        ) {
          this.rememberBreakerReset(page, retired.profileId, retired.origin, retired.requestedOrigin);
        }
      });
    });
  }

  private resolveBoundChallengePage(tab: OwnedClientTab, pageId?: string): Page | null {
    if (!pageId) return null;
    const candidates: Page[] = [tab.page, ...tab.interceptor.getAllowedPopups()];
    for (const candidate of candidates) {
      if (!candidate.isClosed() && getPageId(candidate) === pageId) {
        return candidate;
      }
    }
    return null;
  }

  private resolveBoundChallengeTabAndPage(
    clientId: string,
    profileId: string,
    pageId?: string,
  ): { tab: OwnedClientTab; page: Page } | null {
    if (!pageId) return null;
    const active = this.tabs.getExistingTab(profileId, clientId);
    if (active) {
      const activeMatch = this.resolveBoundChallengePage(active, pageId);
      if (activeMatch) return { tab: active, page: activeMatch };
    }
    for (const tab of this.tabs.ownedTabs(profileId, clientId)) {
      if (tab === active) continue;
      const match = this.resolveBoundChallengePage(tab, pageId);
      if (match) return { tab, page: match };
    }
    return null;
  }

  private clearPassiveAndResetBreakers(profileId: string, origin: string, page: Page): void {
    this.removeTakeoverTargets(page);
    const requestedOrigins = this.authChallenges.clearPassiveByOrigin(profileId, origin, getPageId(page));
    const settledOrigin = !page.isClosed() ? this.policy.normalizeOrigin(page.url()) : null;
    const pending = this.pendingBreakerResets.get(page);
    if (pending && pending.length > 0 && settledOrigin) {
      const remaining: typeof pending = [];
      for (const entry of pending) {
        if (
          entry.profileId === profileId &&
          (entry.challengeOrigin === settledOrigin || entry.requestedOrigin === settledOrigin)
        ) {
          this.signInBreaker.reset(profileId, entry.challengeOrigin);
          this.keepAlive.markSignedIn(profileId, entry.challengeOrigin);
          if (entry.requestedOrigin) {
            this.signInBreaker.reset(profileId, entry.requestedOrigin);
            this.keepAlive.markSignedIn(profileId, entry.requestedOrigin);
          }
        } else {
          remaining.push(entry);
        }
      }
      if (remaining.length > 0) this.pendingBreakerResets.set(page, remaining);
      else this.pendingBreakerResets.delete(page);
    }
    if (requestedOrigins.length > 0 && settledOrigin === origin) {
      this.signInBreaker.reset(profileId, origin);
      for (const reqOrigin of requestedOrigins) {
        this.signInBreaker.reset(profileId, reqOrigin);
        this.keepAlive.markSignedIn(profileId, reqOrigin);
      }
    }
  }

  private takeoverRouteKey(rawUrl: string | undefined): string | null {
    if (!rawUrl || !rawUrl.startsWith("https://")) return null;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== "https:") return null;
      return `${parsed.origin}${parsed.pathname}`;
    } catch {
      return null;
    }
  }

  private sameTakeoverRoute(a: string | undefined, b: string | undefined): boolean {
    const keyA = this.takeoverRouteKey(a);
    return keyA !== null && keyA === this.takeoverRouteKey(b);
  }

  private isTakeoverTargetAvailable(tab: OwnedClientTab, page: Page, url: string): boolean {
    const { profileId, clientId, tabId } = tab;
    const profile = this.store?.getProfile(profileId);
    const liveUrl = page.isClosed() ? "" : page.url();
    if (!profile || profile.unmanaged || profile.isProtected || this.store?.getPaused() ||
        page.isClosed() || !this.sameTakeoverRoute(liveUrl, url) ||
        (page !== tab.page && !tab.interceptor.getAllowedPopups().includes(page)) ||
        page.context() !== this.launcher.getAttachedHandle(profileId)?.context) return false;
    try {
      return this.tabs.requireOwnedTab(profileId, clientId, tabId) === tab &&
        this.policy.evaluateNavigation(clientId, profileId, liveUrl).allowed &&
        (!this.policy.evaluateScreenshot || this.policy.evaluateScreenshot(clientId, profileId, liveUrl).allowed);
    } catch {
      return false;
    }
  }

  private rememberTakeoverTarget(tab: OwnedClientTab, page: Page = tab.page, url = page.url()): string | undefined {
    if (!this.isTakeoverTargetAvailable(tab, page, url)) return undefined;
    const liveUrl = page.url();
    const matches = (target: { tab: OwnedClientTab; page: Page; url: string }) =>
      target.tab === tab && target.page === page && this.sameTakeoverRoute(target.url, liveUrl);
    const existing = this.takeoverTargets.entries().find(([, ref]) => matches(ref.target));
    if (existing?.[1].target.dismissed) return undefined;
    if (existing) existing[1].target.url = liveUrl;
    const id = this.takeoverTargets.remember(existing?.[1].target ?? { tab, page, url: liveUrl }, Date.now(), matches);
    if (!existing) {
      this.watchPageChallenges(page);
      this.onPendingRequestCreated?.();
    }
    return id;
  }

  private removeTakeoverTargets(page: Page, keepUrl?: string): void {
    const keepKey = this.takeoverRouteKey(keepUrl);
    if (this.takeoverTargets.deleteMatching(target =>
      target.page === page && (!keepKey || this.takeoverRouteKey(target.url) !== keepKey))) {
      this.onPendingRequestCreated?.();
    }
  }

  private dismissTakeoverTargets(page: Page | undefined): void {
    if (!page) return;
    for (const [id, { target }] of this.takeoverTargets.entries()) {
      if (target.page === page) this.clearTakeoverHandoff(id);
    }
  }

  private authTakeoverHint(tab: OwnedClientTab, page: Page, url: string, signal?: ReadPageResult["signal_reason"]) {
    if (signal === "auth_method_selector") {
      if (!page.isClosed() && page.url() === url) {
        const origin = this.policy.normalizeOrigin(url);
        if (origin) {
          this.signInBreaker.watchVerification(tab.profileId, origin, getPageId(page), release => page.once("close", release));
        }
        this.removeTakeoverTargets(page);
        if (this.authChallenges.invalidateByPage(getPageId(page), null)) this.onPendingRequestCreated?.();
      }
      return {};
    }
    const takeoverHandoffId = this.rememberTakeoverTarget(tab, page, url);
    return takeoverHandoffId ? { takeoverHandoffId } : {};
  }

  private findAuthPopupTarget(tab: OwnedClientTab): { page: Page; url: string; origin: string; popupIndex: number } | null {
    const popups = tab.interceptor?.getAllowedPopups?.() ?? [];
    for (let i = popups.length - 1; i >= 0; i -= 1) {
      const popup = popups[i];
      if (!popup || popup.isClosed()) continue;
      const url = popup.url();
      if (!url.startsWith("https://")) continue;
      const origin = this.policy.normalizeOrigin(url);
      if (!origin || !isAuthPopupUrl(origin, url)) continue;
      return { page: popup, url, origin, popupIndex: i };
    }
    return null;
  }

  private rememberAuthPopupHandoff(tab: OwnedClientTab) {
    const found = this.findAuthPopupTarget(tab);
    if (!found) return null;
    const takeoverHandoffId = this.rememberTakeoverTarget(tab, found.page, found.url);
    return takeoverHandoffId ? { ...found, takeoverHandoffId } : null;
  }

  private attachTakeoverTarget<T extends NavigateResult | ReadPageResult>(result: T, tab: OwnedClientTab, page: Page = tab.page): T {
    const hasInlineChallenge = "challengeDetected" in result && result.challengeDetected === true;
    if (result.authStatus === "needs_reauth" || result.activeChallenge || hasInlineChallenge) {
      const hint = this.authTakeoverHint(tab, page, result.url, result.signal_reason);
      if (hint.takeoverHandoffId || result.signal_reason === "auth_method_selector") {
        return { ...result, ...hint };
      }
    }
    if (page !== tab.page) return result;
    const popupHandoff = this.rememberAuthPopupHandoff(tab);
    return popupHandoff ? { ...result, takeoverHandoffId: popupHandoff.takeoverHandoffId } : result;
  }

  /** Operator session only: turn the exact, still-owned tab into a human takeover without navigating it. */
  private async takeOverObservedTab(
    id: string,
    handoffId: string,
    confirm: boolean,
    requestedOrigin?: string,
    options?: { lockId?: string; sessionId?: string; bandwidthProfile?: TakeoverBandwidthProfile;
      viewport?: { width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean } },
  ) {
    const recovery = this.store?.recovery;
    const profile = this.store?.getProfile(id);
    const target = this.takeoverTargets.get(handoffId);
    const fail = () => new HansonError("BROWSER_UNAVAILABLE", "The exact sign-in tab is no longer available. Refresh the sign-in task.");
    if (!target || target.dismissed || target.tab.profileId !== id || !confirm || !recovery || !profile || profile.isProtected || this.store?.getPaused()) {
      throw fail();
    }
    const { tab, page, url } = target;
    const currentOrigin = this.policy.normalizeOrigin(url);
    const previous = recovery.state(id);
    const work = [...this.opQueues].filter(([key]) => key.startsWith(id + ":"));
    // An exact auth handoff must not displace a different operator takeover or journal entry.
    const check = () => {
      const ongoing = recovery.state(id);
      const active = this.getDedicatedTakeoverPage(id);
      if ((active && active !== page) || ongoing.pending ||
          (ongoing.paused && ongoing.origin && ongoing.origin !== currentOrigin) ||
          !currentOrigin || (requestedOrigin && requestedOrigin !== currentOrigin) ||
          this.takeoverTargets.get(handoffId) !== target || target.dismissed ||
          !this.isTakeoverTargetAvailable(tab, page, url)) throw fail();
      this.takeoverSessions.assertCanAcquire(id, { lockId: options?.lockId, sessionId: options?.sessionId });
    };
    check();
    recovery.pause(id, currentOrigin ?? undefined);
    this.onPendingRequestCreated?.();
    let starting = false;
    try {
      cancelDownloads(owner=>owner.homeDir===this.homeDir && owner.profileId===id);
      await Promise.allSettled(work.map(([, task]) => task));
      check();
      await page.bringToFront();
      check();
      this.takeoverPages.set(id, page, true);
      starting = true;
      return await this.takeoverSessions.start(id, page, {
        mode: "control",
        hasVaultEntry: Boolean(currentOrigin && this.hasTakeoverVaultEntry(id, currentOrigin)),
        headless: this.launcher.getAttachedHandle(id)?.state.headless ?? true,
        ...options,
      });
    } catch {
      if (starting) {
        if (this.takeoverPages.get(id) === page) this.takeoverPages.delete(id);
        await this.takeoverSessions.stop(id).catch(() => {});
      }
      if (!previous.paused && !recovery.state(id).pending) recovery.resume(id, null);
      throw fail();
    }
  }

  private assertTakeoverAllowed(id: string) {
    if (this.store?.getPaused()) {
      throw new HansonError(
        "PROFILE_PAUSED",
        "All HansOnHub nodes are currently paused by the operator.",
        { reasonCode: "NODES_PAUSED", profileId: id },
      );
    }
    const profile = this.store?.getProfile(id);
    if (!profile || !this.store?.recovery || profile.unmanaged) {
      throw new HansonError("FORBIDDEN", "Take over requires a managed profile.");
    }
    if (profile.isProtected) {
      throw new HansonError(
        "FORBIDDEN",
        "Take over and live streaming are blocked on Protected profiles.",
        { reasonCode: "PROFILE_PROTECTED", profileId: id },
      );
    }
    return profile;
  }

  public async takeOver(
    id: string,
    confirm: boolean,
    origin?: string,
    options?: {
      remote?: boolean;
      handoffId?: string;
      mode?: TakeoverMode;
      bandwidthProfile?: TakeoverBandwidthProfile;
      lockId?: string;
      sessionId?: string;
      force?: boolean;
      viewport?: { width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean };
    },
  ): Promise<TakeoverFrameSnapshot | undefined> {
    this.assertTakeoverAllowed(id);
    const mode: TakeoverMode = options?.mode ?? "control";
    if (options?.handoffId) {
      if (!options.remote || mode !== "control") throw new HansonError("FORBIDDEN", "Use remote Control for this exact sign-in tab.");
      const { lockId, sessionId, bandwidthProfile, viewport } = options;
      return this.takeOverObservedTab(id, options.handoffId, confirm, origin, { lockId, sessionId, bandwidthProfile, viewport });
    }

    if (options?.remote && options.sessionId && this.takeoverSessions.isActive(id)) {
      if (mode === "watch") {
        const joined = await this.takeoverSessions.joinWatch(id, options.sessionId);
        this.onPendingRequestCreated?.();
        return joined;
      }
      if (options.force && confirm && (!origin || origin === this.store?.recovery?.state(id).origin)) {
        const result = await this.setTakeoverMode(id, "control", options);
        if (!result.frame) throw new HansonError("BROWSER_UNAVAILABLE", "No current frame.");
        return { ...result.frame, lockId: result.lockId, mode: result.mode, controlGeneration: result.controlGeneration };
      }
    }

    // Enforce active Control lock ownership BEFORE touching browser tabs or recovery pause state.
    this.takeoverSessions.assertCanAcquire(id, {
      lockId: options?.lockId,
      sessionId: options?.sessionId,
      force: options?.force,
    });

    // Watch mode: stream the live browser without pausing agents, cancelling downloads, or overriding viewport.
    if (mode === "watch") {
      // A stale Portal snapshot must never launch a browser or open a blank tab.
      const runtime = await this.attachProfile(id);
      const context = runtime && this.launcher.getAttachedHandle(id)?.context;
      if (!context) throw new HansonError("BROWSER_UNAVAILABLE", "Browser stopped. Refresh the device status.");
      const agent = this.tabs.getMostRecentActivePage(id);
      const pages = context.pages().filter(p => !p.isClosed());
      const page = (agent && agent.context() === context ? agent : null)
        ?? pages.find(p => /^https?:/.test(p.url())) ?? pages[0];
      if (!page) throw new HansonError("BROWSER_UNAVAILABLE", "No open tabs to watch.");
      this.assertTakeoverAllowed(id);
      this.takeoverPages.set(id, page, true);
      const pageOrigin = this.policy.normalizeOrigin(page.url()) ?? origin;
      const hasVaultEntry = Boolean(pageOrigin && this.hasTakeoverVaultEntry(id, pageOrigin));
      const snap = await this.takeoverSessions.start(id, page, {
        mode: "watch",
        hasVaultEntry,
        headless: this.launcher.getAttachedHandle(id)?.state.headless ?? true,
        ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
        ...(options?.lockId ? { lockId: options.lockId } : {}),
        ...(options?.force ? { forceTakeover: true } : {}),
        ...(options?.bandwidthProfile ? { bandwidthProfile: options.bandwidthProfile } : {}),
      });
      this.onPendingRequestCreated?.();
      return snap;
    }

    const work = [...this.opQueues].filter(([key]) => key.startsWith(id + ":"));
    if (work.length && !confirm) throw new HansonError("PROFILE_PAUSED", "Another client is active. Confirm to wait for it.");
    this.store!.recovery!.pause(id, origin);
    this.onPendingRequestCreated?.();
    cancelDownloads(owner=>owner.homeDir===this.homeDir && owner.profileId===id);
    await Promise.allSettled(work.map(([, task]) => task));
    const runtime = await this.attachProfile(id);
    const remote = options?.remote === true;
    if (remote) {
      // Remote interactive takeover works directly over CDP screencast even on headless/cloud nodes.
      if (!runtime) await this.launchProfile(id, { headless: true });
    } else {
      if (runtime?.headless) await this.stopProfileBrowser(id);
      if (!runtime || runtime.headless) await this.launchProfile(id, { headless: false });
    }
    const context = this.launcher.getAttachedHandle(id)?.context;
    if (!context) throw new HansonError("BROWSER_UNAVAILABLE", "Profile remains paused. Retry Take over.");
    // Human sign-in reuses the profile's dedicated takeover tab (never an agent tab or leaked duplicates).
    const existingTakeover = this.takeoverPages.get(id);
    const page =
      existingTakeover && !this.takeoverPages.borrowed(id) &&
        !existingTakeover.isClosed() && existingTakeover.context() === context
        ? existingTakeover
        : await context.newPage();
    if (existingTakeover !== page) {
      this.takeoverPages.set(id, page);
      page.once("close", () => {
        if (this.takeoverPages.get(id) === page) this.takeoverPages.delete(id);
      });
    }
    // Disconnect the previous stream before navigating or switching back to local control.
    await this.takeoverSessions.stop(id);
    if (origin && (existingTakeover !== page || this.policy.normalizeOrigin(page.url()) !== origin)) {
      await page.goto(origin, { waitUntil: "domcontentloaded" });
    }
    await page.bringToFront();
    if (remote) {
      const hasVaultEntry = Boolean(origin && this.hasTakeoverVaultEntry(id, origin));
      return await this.takeoverSessions.start(id, page, {
        mode: "control",
        hasVaultEntry,
        headless: this.launcher.getAttachedHandle(id)?.state.headless ?? true,
        ...(options?.sessionId ? { sessionId: options.sessionId } : {}),
        ...(options?.lockId ? { lockId: options.lockId } : {}),
        ...(options?.force ? { forceTakeover: true } : {}),
        ...(options?.bandwidthProfile ? { bandwidthProfile: options.bandwidthProfile } : {}),
        ...(options?.viewport ? { viewport: options.viewport } : {}),
      });
    }
    return undefined;
  }

  /** Read the attached process without launching it. Never expose another tab's title or URL. */
  public getWatchStatus(id: string) {
    const profile = this.store?.getProfile(id);
    if (!profile || profile.unmanaged || profile.isProtected || this.store?.getPaused()) return;
    const inControl = this.getTakeoverStreamMode(id) === "control";
    const handle = this.launcher.getAttachedHandle(id);
    if (handle) {
      this.detachedWatchCache.delete(id);
      const agentPage = inControl ? null : this.tabs.getMostRecentActivePage(id);
      const livePages = handle.context.pages().filter((p) => !p.isClosed());
      const page =
        inControl
          ? null
          : (agentPage && agentPage.context() === handle.context ? agentPage : null) ??
            livePages.find((p) => /^https?:/.test(p.url()));
      const origin = page ? this.policy.normalizeOrigin(page.url()) : null;
      return {
        headless: handle.state.headless,
        tabCount: livePages.length,
        host: origin ? new URL(origin).hostname : undefined,
      };
    }
    const cached = this.detachedWatchCache.get(id);
    if (cached && Date.now() - cached.checkedAt < 60_000) {
      return {
        headless: cached.headless,
        tabCount: cached.tabCount,
        ...(inControl ? {} : cached.host ? { host: cached.host } : {}),
      };
    }
    return undefined;
  }

  private async refreshDetachedWatchStatus(
    profileId: string,
    cdpPort: number,
    headless: boolean,
  ): Promise<void> {
    if (!Number.isInteger(cdpPort) || cdpPort <= 0) return;
    const profile = this.store?.getProfile(profileId);
    if (!profile || profile.unmanaged || profile.isProtected || this.store?.getPaused()) {
      this.detachedWatchCache.delete(profileId);
      return;
    }
    const existing = this.detachedWatchCache.get(profileId);
    if (existing && existing.cdpPort === cdpPort && Date.now() - existing.checkedAt < 15_000) {
      return;
    }
    if (this.detachedWatchInFlight.has(profileId)) return;
    this.detachedWatchInFlight.add(profileId);
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 450);
      timer.unref?.();
      try {
        const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, {
          signal: controller.signal,
        });
        if (!res.ok) return;
        const targets = (await res.json()) as Array<{ type?: unknown; url?: unknown }>;
        if (!Array.isArray(targets)) return;
        const pages = targets.filter((t) => t && t.type === "page" && typeof t.url === "string");
        let host: string | undefined;
        for (const t of pages) {
          const origin = this.policy.normalizeOrigin(t.url as string);
          if (origin) {
            host = new URL(origin).hostname;
            break;
          }
        }
        this.detachedWatchCache.set(profileId, {
          headless,
          tabCount: pages.length,
          ...(host ? { host } : {}),
          cdpPort,
          checkedAt: Date.now(),
        });
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Loopback probe is best-effort; never block status checks.
    } finally {
      this.detachedWatchInFlight.delete(profileId);
    }
  }

  public getAttachedBrowserKind(id: string) {
    return this.launcher.getAttachedHandle(id)?.state.browserKind;
  }

  private readonly pageAuthFacts = new WeakMap<Page, { url: string; facts: ReturnType<typeof toAuthObservationFacts> }>();

  private recordPageAuth(page: Page, result: ReadPageResult | NavigateResult, matched = false) {
    if (page.url() !== result.url) return;
    const facts = toAuthObservationFacts({ status: result.authStatus }, undefined, matched);
    facts.signalReason = result.signal_reason ?? null;
    this.pageAuthFacts.set(page, { url: result.url, facts });
  }

  private readonly sessionPageIds = new WeakMap<Page, string>();

  private activeSessionPage(id: string) {
    const handle = this.launcher.getAttachedHandle(id);
    if (!handle || this.store?.getProfile(id)?.unmanaged) return;
    const page = this.takeoverSessions.getActivePage(id) ?? this.tabs.getMostRecentActivePage(id) ??
      handle.context.pages().find(candidate => !candidate.isClosed() && /^https?:/.test(candidate.url()));
    if (!page || page.isClosed() || page.context() !== handle.context) return;
    const pageId = this.sessionPageIds.get(page) ?? crypto.randomUUID();
    this.sessionPageIds.set(page, pageId);
    return { pageId, page };
  }

  public getProfileRuntimeState(id: string) {
    if (!this.store?.recovery) return;
    const settings = this.store.getSettings();
    const active = this.activeSessionPage(id);
    const activePageId = active?.pageId;
    const observed = active && this.pageAuthFacts.get(active.page);
    const lock = this.takeoverSessions.getActiveLock(id);
    // The public reference is deliberately unrelated to the private viewer credentials.
    const viewer = activePageId && lock
      ? { pageId: activePageId, viewerId: "operator", startedAt: lock.acquiredAt } : null;
    return this.store.recovery.getRuntimeState(id, {
      activePageId,
      authFacts: observed && observed.url === active?.page.url() ? observed.facts : undefined,
      globalPause: { local: settings.localPaused ?? settings.paused ?? false, remote: settings.remotePaused ?? false, pausedAt: null },
      control: viewer && lock?.mode === "control"
        ? { ...viewer, lockId: "redacted", expiresAt: lock.expiresAt } : null,
      watchers: activePageId ? this.takeoverSessions.watchers(id).map(w => ({ ...w, pageId: activePageId })) : [],
    });
  }

  public async closeActiveSession(id: string, pageId: string) {
    this.assertTakeoverAllowed(id);
    const current = this.activeSessionPage(id);
    if (!current || current.pageId !== pageId) {
      throw new HansonError("SESSION_EXPIRED", "The active tab changed. Refresh before closing it.");
    }
    await current.page.close();
  }

  public getTakeoverStreamMode(id: string): TakeoverMode | null {
    return this.takeoverSessions.getMode(id);
  }

  public getTakeoverSessionGeneration(id: string): number | null {
    return this.takeoverSessions.getSessionGeneration(assertSafeProfileId(id));
  }

  public async revokeDisallowedTakeoverSessions(): Promise<void> {
    const paused = this.store?.getPaused() === true;
    const attachedIds =
      typeof this.launcher.listAttachedProfileIds === "function"
        ? this.launcher.listAttachedProfileIds()
        : [];
    const candidateIds = new Set<string>(attachedIds);
    for (const profile of this.store?.listProfiles() ?? []) {
      candidateIds.add(profile.id);
    }
    for (const profileId of candidateIds) {
      if (!this.takeoverSessions.isActive(profileId)) continue;
      const profile = this.store?.getProfile(profileId);
      if (paused || !profile || profile.isProtected) {
        this.takeoverPages.delete(profileId);
        await this.takeoverSessions.stop(profileId).catch(() => {});
      }
    }
  }

  public subscribeTakeoverFrames(
    id: string,
    listener: (frame: TakeoverFrameSnapshot) => void,
    options?: { onClose?: () => void },
  ): () => void {
    const safeId = assertSafeProfileId(id);
    this.assertTakeoverAllowed(safeId);
    let unsub: () => void = () => {};
    let closed = false;
    const closeOnce = () => {
      if (closed) return;
      closed = true;
      try {
        options?.onClose?.();
      } catch {
        // Isolate subscriber close errors.
      }
    };
    const isStillAllowed = (): boolean => {
      if (this.store?.getPaused()) return false;
      const profile = this.store?.getProfile(safeId);
      if (!profile || profile.isProtected) return false;
      return true;
    };
    unsub = this.takeoverSessions.subscribe(
      safeId,
      (frame) => {
        if (!isStillAllowed()) {
          unsub();
          closeOnce();
          void this.takeoverSessions.stop(safeId).catch(() => {});
          return;
        }
        listener(frame);
      },
      { emitLatest: true, onClose: closeOnce },
    );
    return () => {
      unsub();
    };
  }

  public touchTakeoverViewer(id: string): boolean {
    const safeId = assertSafeProfileId(id);
    if (this.store?.getPaused() || this.store?.getProfile(safeId)?.isProtected) {
      void this.takeoverSessions.stop(safeId).catch(() => {});
      return false;
    }
    return this.takeoverSessions.touchStreamViewer(safeId);
  }

  public reportTakeoverViewerRtt(id: string, rttMs: number): void {
    const safeId = assertSafeProfileId(id);
    this.takeoverSessions.reportViewerRtt(safeId, rttMs);
  }

  public async setTakeoverMode(
    id: string,
    mode: TakeoverMode,
    options?: {
      operatorId?: string;
      lockId?: string;
      sessionId?: string;
      force?: boolean;
      bandwidthProfile?: TakeoverBandwidthProfile;
      viewport?: { width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean };
    },
  ): Promise<TakeoverModeSwitchResult & {
    paused: boolean;
    pending: string | null;
    origin?: string;
    frame: TakeoverFrameSnapshot | null;
  }> {
    this.assertTakeoverAllowed(id);
    // Validate ownership BEFORE touching recovery pause/resume state so concurrent tabs cannot hijack or unpause.
    this.takeoverSessions.assertOwnership(id, mode === "control" ? options : { ...options, force: false }, "switch stream mode");

    const recovery = this.store?.recovery;
    const before = recovery?.state(id);
    // Only a live dispatch can race this handback. A prior interruption stays
    // visible for reconciliation without keeping the operator in Control.
    if (mode === "watch" && before?.pending != null && recovery?.isInFlight(id)) {
      throw new HansonError(
        "UNKNOWN_OUTCOME",
        "An interrupted write is pending review. Confirm or resume it before releasing Control mode.",
        {
          reasonCode: "PENDING_RECOVERY_REQUIRES_CONFIRM",
          pending: before.pending,
          origin: before.origin ? this.policy.normalizeOrigin(before.origin) : null,
          paused: before.paused,
        },
      );
    }

    if (mode === "control") {
      const info = this.takeoverSessions.getSessionInfo(id);
      if (recovery && !before?.paused) {
        recovery.pause(id, info?.origin ?? undefined);
      }
      cancelDownloads((owner) => owner.homeDir === this.homeDir && owner.profileId === id);
      const work = [...this.opQueues].filter(([key]) => key.startsWith(id + ":"));
      if (work.length > 0) {
        await Promise.allSettled(work.map(([, task]) => task));
      }
    } else if (mode === "watch" && this.takeoverSessions.getMode(id) === "control") {
      if (before?.paused) recovery?.releasePause(id);
    }
    const switched = this.takeoverSessions.setMode(id, mode, options);
    if (mode === "watch") this.dismissTakeoverTargets(this.getDedicatedTakeoverPage(id));
    if (options?.bandwidthProfile) {
      await this.takeoverSessions.setBandwidthProfile(id, options.bandwidthProfile, {
        ...options,
        lockId: switched.lockId,
      });
    }
    let resizedFrame: TakeoverFrameSnapshot | null = null;
    if (mode === "control" && options?.viewport) {
      resizedFrame = await this.takeoverSessions
        .dispatchInput(
          id,
          {
            type: "resize",
            width: options.viewport.width,
            height: options.viewport.height,
            deviceScaleFactor: options.viewport.deviceScaleFactor ?? 2,
            isMobile: Boolean(options.viewport.isMobile),
          },
          { ...options, lockId: switched.lockId, settleMs: 0 },
        )
        .catch(() => null);
    }
    this.onPendingRequestCreated?.();
    const latest = resizedFrame ?? (await this.takeoverSessions.getLatestFrame(id).catch(() => null));
    const frame = latest && !("unchanged" in latest) ? latest : null;
    // In-flight writes can finish while Control drains the profile's operation queue.
    const current = recovery?.state(id);
    return {
      ...switched,
      paused: current?.paused ?? mode === "control",
      pending: current?.pending ?? null,
      origin: current?.origin ? this.policy.normalizeOrigin(current.origin) ?? undefined : undefined,
      frame,
    };
  }

  public async setTakeoverBandwidth(
    id: string,
    bandwidthProfile: TakeoverBandwidthProfile,
    options?: { lockId?: string; sessionId?: string; operatorId?: string; force?: boolean },
  ): Promise<{
    bandwidthProfile: TakeoverBandwidthProfile;
    quality: number;
    maxWidth: number;
    maxHeight: number;
    everyNthFrame: number;
    minFrameIntervalMs: number;
  }> {
    this.assertTakeoverAllowed(id);
    const preset = await this.takeoverSessions.setBandwidthProfile(id, bandwidthProfile, options);
    return {
      bandwidthProfile,
      ...preset,
    };
  }

  public async getTakeoverTargetId(id: string): Promise<string | undefined> {
    const page = this.getDedicatedTakeoverPage(id);
    return page && getPageTargetId(page);
  }

  public async startTakeoverStream(
    id: string,
    options?: TakeoverStreamOptions,
  ): Promise<TakeoverFrameSnapshot> {
    this.assertTakeoverAllowed(id);
    const mode: TakeoverMode = options?.mode ?? "control";
    if (mode === "control" && !this.store?.recovery?.state(id).paused) {
      throw new HansonError("FORBIDDEN", "Profile must be in Take over mode to stream frames.");
    }
    const page = this.getDedicatedTakeoverPage(id);
    if (!page || page.isClosed()) {
      throw new HansonError("BROWSER_UNAVAILABLE", "No active takeover tab available.");
    }
    const origin = this.policy.normalizeOrigin(page.url()) ?? this.store?.recovery?.state(id).origin ?? undefined;
    const hasVaultEntry =
      options?.hasVaultEntry ?? Boolean(origin && this.hasTakeoverVaultEntry(id, origin));
    return this.takeoverSessions.start(id, page, {
      headless: this.launcher.getAttachedHandle(id)?.state.headless ?? true,
      ...options,
      mode,
      hasVaultEntry,
    });
  }

  public getTakeoverPublicKeyPem(id: string): string | null {
    return this.takeoverSessions.getPublicKeyPem(id);
  }

  public async getTakeoverFrame(id: string): Promise<TakeoverFrameSnapshot | null>;
  public async getTakeoverFrame(
    id: string,
    options?: TakeoverFrameQueryOptions,
  ): Promise<TakeoverFrameSnapshot | TakeoverUnchangedFrame | null>;
  public async getTakeoverFrame(
    id: string,
    options?: TakeoverFrameQueryOptions,
  ): Promise<TakeoverFrameSnapshot | TakeoverUnchangedFrame | null> {
    if (!this.takeoverSessions.isActive(id) && !this.store?.recovery?.state(id).paused) {
      return null;
    }
    this.assertTakeoverAllowed(id);
    const owner = options?.streamOwner;
    const frame = await this.takeoverSessions.getLatestFrame(id, options);
    this.assertTakeoverAllowed(id);
    // A passive read can race a replacement while CDP is collecting page metadata.
    return owner && frame ? this.takeoverSessions.viewerFrame(id, owner, frame) : frame;
  }

  public async sendTakeoverInput(
    id: string,
    event: TakeoverInputEvent,
    options?: { lockId?: string; sessionId?: string; operatorId?: string; force?: boolean },
  ): Promise<TakeoverFrameSnapshot | null> {
    this.assertTakeoverAllowed(id);
    if (!this.takeoverSessions.isActive(id) && !this.store?.recovery?.state(id).paused) {
      throw new HansonError("FORBIDDEN", "Profile must be in Take over mode to accept remote input.");
    }
    if (event.type === "sealed_input") {
      return this.takeoverSessions.dispatchSealedInput(id, event.ciphertext, {
        e2eeBox: this.challengeE2ee,
        ...options,
      });
    }
    return this.takeoverSessions.dispatchInput(id, event, options);
  }

  /**
   * Release the Control pause on expiry or tab close. The interrupted-write journal is independent.
   */
  private releaseStaleRemoteTakeoverPause(profileId: string, mode: TakeoverMode, closeDedicatedPage: boolean): void {
    // During expiration, asking the session manager for the active page re-enters expireIfIdle.
    const page = this.takeoverPages.get(profileId);
    if (mode === "watch") {
      if (page && this.takeoverPages.borrowed(profileId)) this.takeoverPages.delete(profileId);
      this.onPendingRequestCreated?.();
      return;
    }
    this.dismissTakeoverTargets(page);
    const borrowed = this.takeoverPages.borrowed(profileId);
    this.takeoverPages.delete(profileId);
    if (closeDedicatedPage && page && !borrowed && !page.isClosed()) {
      if (page.context().pages().some((other) => other !== page && !other.isClosed())) {
        void page.close().catch(() => {});
      } else {
        void page.goto("about:blank").catch(() => {});
      }
    }
    this.store?.recovery?.releasePause(profileId);
    this.onPendingRequestCreated?.();
  }

  public async stopTakeoverStream(
    id: string,
    options?: {
      lockId?: string;
      sessionId?: string;
      operatorId?: string;
      force?: boolean;
      releasePause?: boolean;
    },
  ): Promise<void> {
    const endedMode = this.takeoverSessions.getMode(id);
    if (!endedMode && options?.releasePause) return;
    await this.takeoverSessions.stop(id, {
      ...options,
      enforceOwnership: true,
    });
    if (this.takeoverSessions.isActive(id)) {
      if (options?.releasePause && endedMode === "control" && this.takeoverSessions.getMode(id) === "watch") this.store?.recovery?.releasePause(id);
      this.onPendingRequestCreated?.();
      return;
    }
    const page = this.getDedicatedTakeoverPage(id);
    this.dismissTakeoverTargets(page);
    const borrowed = this.takeoverPages.borrowed(id);
    this.takeoverPages.delete(id);
    if (page && !borrowed) {
      // Never close Chromium's last window, but do not leave the login screen exposed.
      if (page.context().pages().some(other => other !== page && !other.isClosed())) {
        await page.close().catch(() => {});
      } else {
        await page.goto("about:blank").catch(() => {});
      }
    }
    if (options?.releasePause === true && endedMode === "control" && !this.takeoverSessions.isActive(id)) {
      this.store?.recovery?.releasePause(id);
      this.onPendingRequestCreated?.();
    }
  }

  public hasActiveTakeover(): boolean {
    // Only exclusive Control sessions block idle RSS watchdog / auto-updater; passive Watch streams do not.
    return this.takeoverSessions.hasAnyActiveControl();
  }

  public hasActiveBackgroundWork(): boolean {
    return hasActiveDownloadJobs();
  }

  /**
   * Explicit operator handback: verifies lock ownership when provided, releases the exclusive
   * takeover lock, tears down screencast & tab state, clears the pause flag, and resumes workflows.
   */
  public async resumeAfterTakeover(
    id: string,
    options?: { operatorId?: string; resumeToken?: string; force?: boolean; pending?: string | null },
  ): Promise<TakeoverResumeResult> {
    const page = this.getDedicatedTakeoverPage(id);
    const result = await this.takeoverSessions.resumeAfterTakeover(id, options);
    this.dismissTakeoverTargets(page);
    const borrowed = this.takeoverPages.borrowed(id);
    this.takeoverPages.delete(id);
    if (page && !borrowed) {
      if (page.context().pages().some(other => other !== page && !other.isClosed())) {
        await page.close().catch(() => {});
      } else {
        await page.goto("about:blank").catch(() => {});
      }
    }
    const recovery = this.store?.recovery;
    if (recovery && recovery.state(id).paused && (recovery.state(id).pending === null || options?.pending !== undefined)) {
      recovery.resume(id, options?.pending ?? null);
    }
    return result;
  }

  private vaultSignInHost(): RuntimeVaultSignInHost {
    return {
      homeDir: this.homeDir,
      policy: this.policy,
      store: this.store,
      authChallenges: this.authChallenges,
      signInBreaker: this.signInBreaker,
      keepAlive: this.keepAlive,
      tabs: this.tabs,
      buildTakeoverUrl: (profileId, dashboardBaseUrl) => this.buildTakeoverUrl(profileId, dashboardBaseUrl),
      clearPassiveAndResetBreakers: (profileId, origin, page) => this.clearPassiveAndResetBreakers(profileId, origin, page),
      enqueueClientOp: (profileId, clientId, operation, options) => this.enqueueClientOp(profileId, clientId, operation, options),
      rememberTakeoverTarget: (tab, page) => this.rememberTakeoverTarget(tab, page),
      requireExistingClientTab: (clientId, profileId, tabId) => this.requireExistingClientTab(clientId, profileId, tabId),
      surfacePageAuthChallenge: (clientId, profileId, page, origin) => this.surfacePageAuthChallenge(clientId, profileId, page, origin),
      tryAutoHeadedFallback: (clientId, profileId, context) => this.tryAutoHeadedFallback(clientId, profileId, context),
      watchPageChallenges: (page) => this.watchPageChallenges(page),
      yieldForHumanActivity: (tab, targetPage) => this.yieldForHumanActivity(tab, targetPage ? { targetPage } : undefined),
      onPendingRequestCreated: () => this.onPendingRequestCreated?.(),
    };
  }

  private vaultChallengesHost(): RuntimeVaultChallengesHost {
    const getPublicJwk = () => this.challengeE2eePublicJwk;
    const setPublicJwk = (value: JsonWebKey | null) => { this.challengeE2eePublicJwk = value; };
    return {
      homeDir: this.homeDir,
      policy: this.policy,
      store: this.store,
      authChallenges: this.authChallenges,
      signInBreaker: this.signInBreaker,
      challengeE2ee: this.challengeE2ee,
      get challengeE2eePublicJwk() { return getPublicJwk(); },
      set challengeE2eePublicJwk(value: JsonWebKey | null) { setPublicJwk(value); },
      keepAlive: this.keepAlive,
      tabs: this.tabs,
      buildTakeoverUrl: (profileId, dashboardBaseUrl) => this.buildTakeoverUrl(profileId, dashboardBaseUrl),
      enqueueClientOp: (profileId, clientId, operation, options) => this.enqueueClientOp(profileId, clientId, operation, options),
      requireExistingClientTab: (clientId, profileId, tabId) => this.requireExistingClientTab(clientId, profileId, tabId),
      resolveBoundChallengePage: (tab, pageId) => this.resolveBoundChallengePage(tab, pageId),
      resolveBoundChallengeTabAndPage: (clientId, profileId, pageId) => this.resolveBoundChallengeTabAndPage(clientId, profileId, pageId),
      watchPageChallenges: (page) => this.watchPageChallenges(page),
      onVerificationCompleted: (page) => this.removeTakeoverTargets(page),
      yieldForHumanActivity: (tab, targetPage) => this.yieldForHumanActivity(tab, targetPage ? { targetPage } : undefined),
      onPendingRequestCreated: () => this.onPendingRequestCreated?.(),
    };
  }

  private headlessFallbackHost(): RuntimeHeadlessFallbackHost {
    return {
      store: this.store,
      launcher: this.launcher,
      tabs: this.tabs,
      authChallenges: this.authChallenges,
      takeoverSessions: this.takeoverSessions,
      profileRestarts: this.profileRestarts,
      opQueues: this.opQueues,
      canonicalTabProfileId: (profileId) => this.canonicalTabProfileId(profileId),
      isContextReconciled: (context) => this.reconciledCompleteContexts.has(context),
      ensureContextReconciled: (profileId, handle) => this.ensureContextReconciled(profileId, handle),
      attachExistingProfile: async (profileId) => {
        const attached = await this.attachProfile(profileId).catch(() => null);
        return attached ? this.launcher.getAttachedHandle(profileId) : null;
      },
      enqueueClientOp: (profileId, clientId, operation, options) => this.enqueueClientOp(profileId, clientId, operation, options),
      assertProfileIdleForManagement: (profileId) => this.assertProfileIdleForManagement(profileId),
      launchProfile: (profileId, options) => this.launchProfile(profileId, options),
      requireClientTab: (clientId, profileId, options) => this.requireClientTab(clientId, profileId, options),
      resolveRunInBackgroundMode: (profileId, profile, scope) =>
        this.resolveRunInBackgroundMode(profileId, profile, scope),
      stopProfileBrowser: (profileId) => this.stopProfileBrowser(profileId),
      stopProfileBrowserDetailed: async (profileId) => {
        if (Object.prototype.hasOwnProperty.call(this, "stopProfileBrowser")) {
          const exited = await this.stopProfileBrowser(profileId);
          return { exited, method: exited ? "cdp" : "already_dead", flushCompleted: exited };
        }
        return this.stopProfileBrowserDetailed(profileId);
      },
      restoreOwnedTabsAfterModeSwitch: (clientId, profileId, captured) =>
        this.restoreOwnedTabsAfterModeSwitch(clientId, profileId, captured),
      markAutoEscalated: (profileId, clientId, origin) => {
        const now = Date.now();
        this.autoEscalatedProfiles.set(profileId, {
          escalatedAt: now,
          lastActivityAt: now,
          clientId,
          ...(origin ? { origin } : {}),
        });
      },
      clearAutoEscalated: (profileId) => {
        this.autoEscalatedProfiles.delete(profileId);
      },
    };
  }

  private async restoreOwnedTabsAfterModeSwitch(
    clientId: string,
    profileId: string,
    captured: readonly CapturedOwnedTabState[],
  ): Promise<ModeSwitchRestoreSummary> {
    const handle = this.launcher.getAttachedHandle(profileId);
    if (!handle || captured.length === 0) {
      return { restoredTabCount: 0, skippedTabCount: captured.length, failedTabCount: 0, tabIdMap: {} };
    }
    const storedProfile = this.store?.getProfile(profileId);
    let restoredTabCount = 0;
    let skippedTabCount = 0;
    let failedTabCount = 0;
    const tabIdMap: Record<string, string> = {};
    let activeRestored: OwnedClientTab | null = null;
    let firstRestored: OwnedClientTab | null = null;

    for (const item of captured) {
      if (!isSafeRestorableTabUrl(item.url) || !this.policy.evaluateNavigation(clientId, profileId, item.url).allowed) {
        skippedTabCount += 1;
        continue;
      }
      let tab: OwnedClientTab | null = null;
      try {
        tab = await this.tabs.openTab(profileId, clientId, handle.context, {
          headless: handle.state.headless,
          externalBrowser: this.isExternalAttachOnlyProfile(storedProfile),
          activate: item.isActive,
          taskPrefixOverride: item.taskPrefixOverride,
        });
        await navigatePage({ tab, policy: this.policy, url: item.url });
        const liveUrl = tab.page.url();
        if (tab.page.isClosed() || !this.policy.evaluateNavigation(clientId, profileId, liveUrl).allowed) {
          await this.tabs.closeOwnedTab(tab).catch(() => {});
          skippedTabCount += 1;
          continue;
        }
        tabIdMap[item.oldTabId] = tab.tabId;
        restoredTabCount += 1;
        if (!firstRestored) firstRestored = tab;
        if (item.isActive) activeRestored = tab;
      } catch {
        if (tab) {
          await this.tabs.closeOwnedTab(tab).catch(() => {});
        }
        failedTabCount += 1;
      }
    }

    const toSelect = activeRestored ?? firstRestored;
    if (toSelect && !toSelect.page.isClosed()) {
      this.tabs.selectTab(toSelect);
    }

    return { restoredTabCount, skippedTabCount, failedTabCount, tabIdMap };
  }

  /**
   * Principle #6: Automatically return `auto` profiles that were escalated from headless -> headed
   * back to background headless mode once completely idle, preserving caller-owned tabs and
   * never disturbing profiles explicitly set to headed by the operator or agent.
   */
  public async sweepAutoStepDown(nowMs = Date.now()): Promise<string[]> {
    const steppedDown: string[] = [];
    for (const [profileId, entry] of Array.from(this.autoEscalatedProfiles.entries())) {
      if (nowMs - entry.lastActivityAt < this.autoStepDownIdleMs) continue;
      if (!this.isProfileIdle(profileId) || this.hasActiveBackgroundWork()) continue;
      if (this.profileRestarts.has(profileId)) continue;
      if (this.takeoverSessions.isActive(profileId) || this.getDedicatedTakeoverPage(profileId)) continue;
      if (this.store?.getPaused()) continue;
      const recovery = this.store?.recovery?.state(profileId);
      if (recovery?.paused || recovery?.pending) continue;
      if (this.authChallenges.listPending().some((c) => c.profileId === profileId)) continue;

      const storedProfile = this.store?.getProfile(profileId);
      if (!storedProfile || storedProfile.isProtected || storedProfile.unmanaged) {
        this.autoEscalatedProfiles.delete(profileId);
        continue;
      }
      const controlsSnapshot = this.store?.controls?.read().controls;
      const scopeAllowsStepDown = (origin?: string): boolean => {
        const scoped = { clientId: entry.clientId, ...(origin ? { origin } : {}) };
        if (this.resolveRunInBackgroundMode(profileId, storedProfile, scoped) !== "auto") {
          return false;
        }
        if (controlsSnapshot) {
          const effective = resolveControls(controlsSnapshot, {
            profileId,
            clientId: entry.clientId,
            ...(origin ? { origin } : {}),
          });
          if (effective.systemManagement === "block") {
            return false;
          }
        }
        return true;
      };
      if (!scopeAllowsStepDown(entry.origin)) {
        this.autoEscalatedProfiles.delete(profileId);
        continue;
      }
      const handle = this.launcher.getAttachedHandle(profileId);
      if (!handle || handle.state.headless) {
        this.autoEscalatedProfiles.delete(profileId);
        continue;
      }
      if (!this.reconciledCompleteContexts.has(handle.context)) {
        if (!(await this.ensureContextReconciled(profileId, handle))) continue;
      }
      if (this.tabs.hasOtherActiveClients(profileId, entry.clientId)) continue;
      if (this.tabs.isAnyHumanActiveOnProfile(profileId) || this.isAnyUnownedHumanActiveOnContext(handle.context)) {
        entry.lastActivityAt = nowMs;
        continue;
      }

      const ownTabs = this.tabs.ownedTabs(profileId, entry.clientId);
      const tabOriginBlocksStepDown = ownTabs.some((tab) => {
        if (tab.page.isClosed()) return false;
        const tabOrigin = this.policy.normalizeOrigin(tab.page.url());
        return Boolean(tabOrigin && !scopeAllowsStepDown(tabOrigin));
      });
      if (tabOriginBlocksStepDown) {
        this.autoEscalatedProfiles.delete(profileId);
        continue;
      }
      const activeOwn = this.tabs.getExistingTab(profileId, entry.clientId);
      const hasLiveOwnPopup = ownTabs.some(
        (t) => (t.interceptor?.getAllowedPopups?.() ?? []).some((p) => !p.isClosed()),
      );
      if (hasLiveOwnPopup) continue;
      const ownPagesSet = new Set<Page>(ownTabs.map((t) => t.page));
      const livePages = handle.reattachedOrphanPages
        ? handle.context.pages().filter(
            (p) => !handle.reattachedOrphanPages!.has(p) || this.tabs.getPageOwner(p) !== null,
          )
        : handle.context.pages();
      const stepDownBlocker = restartBlockerHint(livePages, ownPagesSet, handle.startupPage);
      const internalPagesMode = this.store?.controls
        ? resolveControls(this.store.controls.read().controls, { profileId, clientId: entry.clientId }).internalPages
        : "block";
      if (
        stepDownBlocker !== null &&
        !(
          internalPagesMode === "allow" &&
          (stepDownBlocker === "browser_onboarding" || stepDownBlocker === "browser_navigation_error")
        )
      ) {
        continue;
      }

      const captured: CapturedOwnedTabState[] = [];
      let hasNonRestorableTab = false;
      for (const tab of ownTabs) {
        if (tab.page.isClosed()) continue;
        const url = tab.page.url();
        if (isSafeRestorableTabUrl(url)) {
          captured.push({
            oldTabId: tab.tabId,
            url,
            isActive: activeOwn ? tab === activeOwn : captured.length === 0,
            taskPrefixOverride: extractTaskPrefix(tab.tabId),
          });
        } else if (url && url !== "about:blank") {
          hasNonRestorableTab = true;
        }
      }
      if (hasNonRestorableTab) continue;

      let releaseRestart!: () => void;
      const barrier = new Promise<void>((resolve) => {
        releaseRestart = resolve;
      });
      this.profileRestarts.set(profileId, barrier);
      try {
        const shutdown = await this.stopProfileBrowserDetailed(profileId);
        if (!shutdown.exited) continue;
        const relaunched = await this.launchProfile(profileId, { headless: true });
        if (relaunched.headless) {
          this.autoEscalatedProfiles.delete(profileId);
          if (captured.length > 0) {
            await this.restoreOwnedTabsAfterModeSwitch(entry.clientId, profileId, captured);
          }
          this.store?.appendAudit({
            clientId: entry.clientId,
            profileId,
            action: "browser.auto_headless_stepdown",
            decision: "allow",
            reasonCode: "AUTO_IDLE_STEPDOWN",
          });
          steppedDown.push(profileId);
        }
      } catch {
        // Non-fatal: keep profile usable and retry on the next idle window if still eligible.
      } finally {
        if (this.profileRestarts.get(profileId) === barrier) {
          this.profileRestarts.delete(profileId);
        }
        releaseRestart();
      }
    }
    return steppedDown;
  }

  /**
   * Two-tier managed browser hygiene:
   * - Tier 1: Prune extra unowned `about:blank` starter/residue tabs on managed profiles while keeping active tabs untouched.
   * - Tier 2: After `idleBrowserShutdownMs` of complete inactivity (0 ops, 0 Watch/Take Over viewers, 0 pending challenges,
   *   0 human activity), cleanly flush cookies and hibernate managed Chromium processes. Never touches attached everyday
   *   browsers (`unmanaged` / external attach) or `Protected` profiles.
   */
  public async sweepIdleBrowsers(
    nowMs = Date.now(),
  ): Promise<{ hibernated: string[]; prunedBlankTabs: number }> {
    const hibernated: string[] = [];
    let prunedBlankTabs = 0;
    const attachedIds =
      typeof this.launcher.listAttachedProfileIds === "function"
        ? this.launcher.listAttachedProfileIds()
        : [];
    for (let i = 0; i < attachedIds.length; i += 1) {
      const profileId = attachedIds[i]!;
      if (!this.isProfileIdle(profileId) || this.hasActiveBackgroundWork()) continue;
      if (this.profileRestarts.has(profileId)) continue;
      if (this.takeoverSessions.isActive(profileId) || this.getDedicatedTakeoverPage(profileId)) continue;
      if (this.store?.getPaused()) continue;
      const recovery = this.store?.recovery?.state(profileId);
      if (recovery?.paused || recovery?.pending) continue;
      if (this.authChallenges.listPending().some((c) => c.profileId === profileId)) continue;

      const storedProfile = this.store?.getProfile(profileId);
      if (!storedProfile || storedProfile.isProtected || storedProfile.unmanaged || this.isExternalAttachOnlyProfile(storedProfile)) {
        continue;
      }
      const handle = this.launcher.getAttachedHandle(profileId);
      if (!handle) continue;
      const getLatestHumanEventAt = (): number => {
        let latest = this.tabs.getLastHumanEventAtOnProfile(profileId);
        for (const page of handle.context.pages()) {
          if (page.isClosed()) continue;
          const ts = this.unownedActivityTrackers.get(page)?.getState(page).lastHumanEventAt ?? 0;
          if (ts > latest) latest = ts;
        }
        return latest;
      };
      const humanEventBefore = getLatestHumanEventAt();
      if (humanEventBefore > (this.profileLastActivityAt.get(profileId) ?? 0)) {
        this.profileLastActivityAt.set(profileId, humanEventBefore);
      }
      if (this.tabs.isAnyHumanActiveOnProfile(profileId) || this.isAnyUnownedHumanActiveOnContext(handle.context)) {
        this.profileLastActivityAt.set(profileId, nowMs);
        continue;
      }

      // Tier 1: Close stray unowned `about:blank` residue tabs when other pages are open.
      const pages = handle.context.pages().filter((p) => !p.isClosed());
      if (pages.length > 1) {
        let remaining = pages.length;
        for (let pIdx = 0; pIdx < pages.length && remaining > 1; pIdx += 1) {
          const page = pages[pIdx]!;
          if (page === handle.startupPage) continue;
          if (this.tabs.getPageOwner(page) !== null) continue;
          const url = page.url();
          if (url !== "about:blank" && url !== "") continue;
          try {
            await page.close();
            prunedBlankTabs += 1;
            remaining -= 1;
          } catch {
            // Non-fatal if page closed concurrently.
          }
        }
      }

      // Tier 2: Re-check all guards after async tab pruning before hibernating idle managed browser.
      if (this.idleBrowserShutdownMs <= 0) continue;
      if (!this.isProfileIdle(profileId) || this.hasActiveBackgroundWork()) continue;
      if (this.profileRestarts.has(profileId)) continue;
      if (this.takeoverSessions.isActive(profileId) || this.getDedicatedTakeoverPage(profileId)) continue;
      if (this.store?.getPaused()) continue;
      const freshRecovery = this.store?.recovery?.state(profileId);
      if (freshRecovery?.paused || freshRecovery?.pending) continue;
      if (this.authChallenges.listPending().some((c) => c.profileId === profileId)) continue;
      const freshProfile = this.store?.getProfile(profileId);
      if (!freshProfile || freshProfile.isProtected || freshProfile.unmanaged || this.isExternalAttachOnlyProfile(freshProfile)) {
        continue;
      }
      if (this.tabs.isAnyHumanActiveOnProfile(profileId) || this.isAnyUnownedHumanActiveOnContext(handle.context)) {
        this.profileLastActivityAt.set(profileId, nowMs);
        continue;
      }
      const startedAtMs = Date.parse(handle.state.startedAt);
      const lastHumanAt = getLatestHumanEventAt();
      const recordedActivity = this.profileLastActivityAt.get(profileId) ?? 0;
      const baseActivity =
        recordedActivity > 0 ? recordedActivity : Number.isFinite(startedAtMs) ? startedAtMs : 0;
      const effectiveLastActivityAt = Math.max(baseActivity, lastHumanAt);
      if (effectiveLastActivityAt === 0 || nowMs - effectiveLastActivityAt < this.idleBrowserShutdownMs) {
        continue;
      }

      const livePages = handle.context.pages().filter((p) => !p.isClosed());
      const ownedPages = new Set<Page>();
      let hasLiveOwnedPopup = false;
      for (const page of livePages) {
        const owner = this.tabs.getPageOwner(page);
        if (owner) {
          ownedPages.add(page);
          const tab = this.tabs.ownedTabs(profileId, owner.clientId).find((t) => t.page === page);
          if (tab && (tab.interceptor?.getAllowedPopups?.() ?? []).some((popup) => !popup.isClosed())) {
            hasLiveOwnedPopup = true;
          }
        }
      }
      if (hasLiveOwnedPopup) continue;
      const checkPages = handle.reattachedOrphanPages
        ? livePages.filter((p) => !handle.reattachedOrphanPages!.has(p) || this.tabs.getPageOwner(p) !== null)
        : livePages;
      if (!handle.state.headless && restartBlockerHint(checkPages, ownedPages, handle.startupPage) !== null) {
        continue;
      }

      let releaseRestart!: () => void;
      const barrier = new Promise<void>((resolve) => {
        releaseRestart = resolve;
      });
      this.profileRestarts.set(profileId, barrier);
      try {
        const shutdown = await this.stopProfileBrowserDetailed(profileId, { preserveDurableTabs: true });
        if (shutdown.exited) {
          this.store?.appendAudit({
            profileId,
            action: "browser.auto_idle_hibernate",
            decision: "allow",
            reasonCode: "AUTO_IDLE_HIBERNATE",
          });
          hibernated.push(profileId);
        }
      } catch {
        // Non-fatal: retry on next idle sweep.
      } finally {
        if (this.profileRestarts.get(profileId) === barrier) {
          this.profileRestarts.delete(profileId);
        }
        releaseRestart();
      }
    }
    return { hibernated, prunedBlankTabs };
  }

  private getDedicatedTakeoverPage(id: string): Page | undefined {
    const attachedContext = this.launcher.getAttachedHandle(id)?.context;
    const activeStreamPage = this.takeoverSessions.getActivePage(id);
    if (activeStreamPage && !activeStreamPage.isClosed() && activeStreamPage.context() === attachedContext) {
      return activeStreamPage;
    }
    const page = this.takeoverPages.get(id);
    if (page && !page.isClosed() && page.context() === attachedContext) return page;
    return undefined;
  }

  private isGoogleSignInOrigin(origin: string | null | undefined): boolean {
    if (!origin) return false;
    try {
      const host = new URL(origin).hostname.toLowerCase();
      return host === "accounts.google.com" || host === "google.com" || host.endsWith(".google.com");
    } catch {
      return false;
    }
  }

  private hasTakeoverVaultEntry(id: string, origin: string): boolean {
    const vaults = this.store?.controls?.read().controls.vaults;
    if (loginSite(this.homeDir, id, origin, vaults)) return true;
    if (listResolvedVaultBindings(this.homeDir, id, origin, "login", vaults).length > 0) return true;
    if (this.isGoogleSignInOrigin(origin)) {
      const diag = diagnoseMappedAccount(this.homeDir, id, undefined, vaults);
      return diag.ok && diag.binding.flow === "google";
    }
    return false;
  }

  public async takeoverVault(id: string, request: TakeoverVaultRequest) {
    const authorize = () => {
      this.assertTakeoverAllowed(id);
      const page = this.takeoverSessions.requireVaultPage(id, request);
      validateTakeoverOrigin(this.store!, id, page.url(), "autofill");
      return page;
    };
    return runTakeoverVault(this.homeDir, id, request, authorize, this.store?.controls?.read().controls.vaults);
  }

  public async autofill(id: string, origin: string) {
    this.assertTakeoverAllowed(id);
    if (this.takeoverSessions.isActive(id)) {
      throw new HansonError("FORBIDDEN", "Select a login in the active Take Over session.");
    }
    if (!this.store?.recovery?.state(id).paused || this.store.getPaused()) {
      throw new HansonError("FORBIDDEN", "Profile must be paused for operator takeover before autofill.");
    }
    const page = this.getDedicatedTakeoverPage(id);
    if (!page) {
      throw new HansonError("BROWSER_UNAVAILABLE", "No active takeover tab available. Start takeover first.");
    }
    const vaults = this.store.controls?.read().controls.vaults;
    const pageOrigin = this.policy.normalizeOrigin(page.url());
    const site = loginSite(this.homeDir, id, origin, vaults);
    if (site) {
      if (await localLogin(page, site, false)) {
        return;
      }
      const wall = pageOrigin ? await detectAuthWallHeuristics(page, pageOrigin).catch(() => null) : null;
      if (wall?.blocker) {
        throw new HansonError(
          "SESSION_EXPIRED",
          "MFA, passkey, or CAPTCHA detected. Complete verification directly in the takeover view.",
          { reasonCode: "mfa_or_captcha" },
        );
      }
      if (wall?.hasAccountChooser) {
        throw new HansonError(
          "SESSION_EXPIRED",
          "Account chooser detected. Select your account in the takeover view, then retry autofill.",
          { reasonCode: "account_chooser" },
        );
      }
      throw new HansonError(
        "SESSION_EXPIRED",
        "Local autofill could not match the sign-in fields on this page. Type or paste directly in the takeover view.",
        { reasonCode: "form_mismatch" },
      );
    }

    if (this.isGoogleSignInOrigin(origin) || this.isGoogleSignInOrigin(pageOrigin)) {
      const diag = diagnoseMappedAccount(this.homeDir, id, undefined, vaults);
      if (diag.ok && diag.binding.flow === "google") {
        const googleBinding = diag.binding;
        const alreadyOnGoogleAuth = pageOrigin === "https://accounts.google.com";
        const status = await signInGoogle(
          page,
          googleBinding.username,
          false,
          () => readCredentialFromProviders(googleBinding.sources, googleBinding.passwordKey),
          { skipNavigate: alreadyOnGoogleAuth },
        );
        if (status === "verified") return;
        if (status === "unexpected-origin") {
          const landedOrigin = this.policy.normalizeOrigin(page.url());
          if (
            landedOrigin &&
            landedOrigin !== "https://accounts.google.com" &&
            (await detectPageAuthStatus(page, null)) === "authenticated"
          ) {
            return;
          }
        }
        if (status === "chooser") {
          throw new HansonError(
            "SESSION_EXPIRED",
            "Account chooser detected. Select your account in the takeover view, then retry autofill.",
            { reasonCode: "account_chooser" },
          );
        }
        if (status === "challenge") {
          throw new HansonError(
            "SESSION_EXPIRED",
            "2-Step Verification or CAPTCHA required. Complete verification directly in the takeover view.",
            { reasonCode: "mfa_or_captcha" },
          );
        }
        if (status === "vault-unavailable") {
          throw new HansonError(
            "SESSION_EXPIRED",
            "Local password vault is locked or unavailable. Unlock your vault or type directly in the takeover view.",
            { reasonCode: "vault_unavailable" },
          );
        }
        if (status === "different-account") {
          throw new HansonError(
            "SESSION_EXPIRED",
            "A different Google account is shown on this page. Switch accounts in the takeover view.",
            { reasonCode: "different_account" },
          );
        }
        const landedOrigin = this.policy.normalizeOrigin(page.url());
        const wall = landedOrigin ? await detectAuthWallHeuristics(page, landedOrigin).catch(() => null) : null;
        if (wall?.blocker) {
          throw new HansonError(
            "SESSION_EXPIRED",
            "2-Step Verification or CAPTCHA required. Complete verification directly in the takeover view.",
            { reasonCode: "mfa_or_captcha" },
          );
        }
        if (wall?.hasAccountChooser) {
          throw new HansonError(
            "SESSION_EXPIRED",
            "Account chooser detected. Select your account in the takeover view, then retry autofill.",
            { reasonCode: "account_chooser" },
          );
        }
        throw new HansonError(
          "SESSION_EXPIRED",
          "Google sign-in needs manual input to finish. Type or tap directly in the takeover view.",
          { reasonCode: status },
        );
      }
      if (!diag.ok && diag.reason === "ambiguous-binding") {
        throw new HansonError(
          "SESSION_EXPIRED",
          `Multiple Google vault bindings (${diag.matchedCount}) match this profile. Sign in manually or keep a single Google binding.`,
          { reasonCode: "ambiguous_binding" },
        );
      }
      if (!diag.ok && diag.reason === "provider-disabled") {
        throw new HansonError(
          "SESSION_EXPIRED",
          "The configured local password vault is disabled in Hub controls. Enable it or type directly in the takeover view.",
          { reasonCode: "provider_disabled" },
        );
      }
    }

    throw new HansonError(
      "SESSION_EXPIRED",
      "No local vault login binding is configured for this site. Use the keyboard or Send text bar to sign in.",
      { reasonCode: "no_binding" },
    );
  }

  public async resumeProfile(
    id: string,
    pending: string | null,
    origin?: string,
    options?: { force?: boolean; lockId?: string; sessionId?: string; ackPending?: string },
  ) {
    const recovery = this.store?.recovery;
    if (!recovery || this.store?.getPaused()) throw new HansonError("PROFILE_PAUSED", "Hub paused.");
    const state = recovery.state(id);
    if (options?.ackPending) {
      if (!options.force) throw new HansonError("FORBIDDEN", "Acknowledgement requires --force.");
      if (recovery.ackFencedOp(id, options.ackPending)) return;
      if (state.pending !== options.ackPending || recovery.isInFlight(id)) {
        throw new HansonError("UNKNOWN_OUTCOME", "No matching interrupted write.");
      }
      recovery.settleInterruption(id, options.ackPending);
      return;
    }
    if (!state.paused || pending !== state.pending) {
      throw new HansonError("UNKNOWN_OUTCOME", "Check the site where the interrupted write occurred.");
    }
    // Resume must release the same viewer's lock, even if the request also supplied force.
    const owner = { lockId: options?.lockId, sessionId: options?.sessionId };
    if (this.takeoverSessions.getMode(id) === "control" && options?.sessionId)
      this.takeoverSessions.assertOwnership(id, owner, "resume agents");
    // Strict reconciliation whenever an interrupted write is pending.
    if (state.pending !== null) {
      const page = this.getDedicatedTakeoverPage(id);
      if (state.origin && origin !== state.origin) {
        throw new HansonError("UNKNOWN_OUTCOME", "Check the site where the interrupted write occurred.");
      }
      // Control release / pending reconciliation is operator-driven and must never be vetoed by heuristic auth status.
      await this.stopTakeoverStream(id, owner);
      this.dismissTakeoverTargets(page);
      recovery.resume(id, pending);
      return;
    }

    // Pure sign-in pause (state.pending === null): explicit operator force-resume clears the pause cleanly.
    if (options?.force === true) {
      const page = this.getDedicatedTakeoverPage(id);
      await this.stopTakeoverStream(id, options.sessionId ? owner : { force: true });
      this.dismissTakeoverTargets(page);
      recovery.resume(id, null);
      return;
    }

    if (state.origin && origin && origin !== state.origin) {
      throw new HansonError("UNKNOWN_OUTCOME", "Check the site where the interrupted write occurred.");
    }
    const page = this.getDedicatedTakeoverPage(id);
    await this.stopTakeoverStream(id, owner);
    this.dismissTakeoverTargets(page);
    recovery.resume(id, null);
  }

  public async discoverBrowser(): Promise<DiscoveredBrowser | null> {
    return discoverLocalBrowser();
  }

  private async tryAttachUnmanagedProfile(
    safeId: string,
    storedProfile: {
      userDataDir: string;
      cdpUrl?: string | null;
      profileDirectory?: string;
      browserKind?: BrowserRuntimeState["browserKind"];
    },
  ): Promise<BrowserRuntimeState | null> {
    // Explicit sub-profile directory launches must NEVER silently attach to an arbitrary
    // DevToolsActivePort session (which may belong to a different signed-in sub-profile).
    if (storedProfile.profileDirectory) {
      return null;
    }
    if (storedProfile.userDataDir && !storedProfile.userDataDir.startsWith("external-cdp:")) {
      const fromActivePort = await this.launcher.attachExternalUserDataDir(safeId, storedProfile.userDataDir, {
        browserKind: storedProfile.browserKind,
      });
      if (fromActivePort) {
        return fromActivePort;
      }
    }
    if (storedProfile.cdpUrl) {
      return this.launcher.attachExternalCdp(safeId, storedProfile.cdpUrl, {
        browserKind: storedProfile.browserKind,
        ...(storedProfile.userDataDir && !storedProfile.userDataDir.startsWith("external-cdp:")
          ? { userDataDir: storedProfile.userDataDir }
          : {}),
      });
    }
    return null;
  }

  /**
   * Unmanaged profiles without an explicit `profileDirectory` are strictly attach-only
   * (everyday browser DevToolsActivePort or explicit CDP URL): they must NEVER enter
   * managed Chromium spawning, lock-file removal, or Playwright Chromium fallback.
   */
  private isExternalAttachOnlyProfile(
    storedProfile?: { unmanaged?: boolean; profileDirectory?: string } | null,
  ): boolean {
    return Boolean(storedProfile?.unmanaged && !storedProfile.profileDirectory);
  }

  private async yieldForHumanActivity(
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
        Boolean(this.store?.getPaused()) ||
        Boolean(this.store?.recovery?.state(tab.profileId).paused),
    });

    if (!waitResult.resumed) {
      if (this.store?.getPaused() || this.store?.recovery?.state(tab.profileId).paused) {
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

  public async launchProfile(
    profileId: string,
    options?: LaunchProfileOptions
  ): Promise<BrowserRuntimeState> {
    const safeId = assertSafeProfileId(profileId);
    const storedProfile = this.store?.getProfile(safeId);
    if (this.isExternalAttachOnlyProfile(storedProfile)) {
      const attached = await this.tryAttachUnmanagedProfile(safeId, storedProfile!);
      if (attached) {
        return attached;
      }
      if (storedProfile!.cdpUrl) {
        throw new HansonError(
          "BROWSER_UNAVAILABLE",
          "Unable to attach to external unmanaged CDP endpoint",
          { profileId: safeId }
        );
      }
      throw buildRemoteDebuggingRequiredError(
        safeId,
        storedProfile!.userDataDir,
        storedProfile!.browserKind,
      );
    }
    // Chromium owns a single process lock per user-data root, even for different subprofiles.
    const root = storedProfile?.profileDirectory ? storedProfile.userDataDir.toLowerCase() : undefined;
    if (root && this.launchingRoots.has(root)) throw new HansonError("BROWSER_UNAVAILABLE", "Browser directory is in use.");
    if (root) this.launchingRoots.add(root);
    try {
      if (root) {
        for (const other of this.store?.listProfiles() ?? []) {
          if (other.id !== safeId && other.userDataDir.toLowerCase() === root &&
              (await this.launcher.getProfileRuntimeStatus(other.id)).running)
            throw new HansonError("BROWSER_UNAVAILABLE", "Stop the other browser using this directory first.");
        }
      }
      const state = await this.launcher.launchProfile(safeId, {
        ...options,
        profileDirectory: storedProfile?.profileDirectory,
        pinnedKind: options?.browserPath ? undefined : storedProfile?.browserKind,
        browserPath: options?.browserPath ?? storedProfile?.browserPath,
      }, storedProfile?.userDataDir);
      if (state.browserKind && storedProfile) {
        const fallback = state.browserKind === "playwright-chromium" && storedProfile.browserKind &&
          storedProfile.browserKind !== state.browserKind;
        if (fallback) {
          if (this.fallbackNotified.has(safeId)) return state;
          this.fallbackNotified.add(safeId);
          this.store?.appendAudit({profileId:safeId, action:"browser.fallback", decision:"allow", reasonCode:"SIGN_IN_AGAIN"});
          return {...state, signInNotice:true};
        }
        this.fallbackNotified.delete(safeId);
        if (
          storedProfile.browserKind !== state.browserKind ||
          storedProfile.browserPath !== state.executablePath ||
          options?.browserPath
        ) {
          this.store?.pinBrowser?.(safeId, state.browserKind, state.executablePath);
        }
      }
      return state;
    } finally {
      if (root) this.launchingRoots.delete(root);
    }
  }

  public async attachProfile(profileId: string): Promise<BrowserRuntimeState | null> {
    const safeId = assertSafeProfileId(profileId);
    const storedProfile = this.store?.getProfile(safeId);
    let state: BrowserRuntimeState | null = null;
    if (storedProfile?.unmanaged) {
      state = await this.tryAttachUnmanagedProfile(safeId, storedProfile);
      if (!state && !this.isExternalAttachOnlyProfile(storedProfile)) {
        state = await this.launcher.attachProfile(safeId);
      }
    } else {
      state = await this.launcher.attachProfile(safeId);
    }
    const handle = this.launcher.getAttachedHandle(safeId);
    if (handle) {
      await this.ensureContextReconciled(safeId, handle);
    }
    return state;
  }

  public localErrors(profileId:string) {
    return this.tabs.localErrors(profileId);
  }

  public async getProfileRuntimeStatus(profileId: string): Promise<{
    running: boolean;
    attached: boolean;
    runtime: BrowserRuntimeState | null;
  }> {
    const safeId = assertSafeProfileId(profileId);
    const baseStatus = await this.launcher.getProfileRuntimeStatus(safeId);
    if (baseStatus.running) {
      if (!baseStatus.attached && baseStatus.runtime?.cdpPort) {
        await this.refreshDetachedWatchStatus(
          safeId,
          baseStatus.runtime.cdpPort,
          baseStatus.runtime.headless,
        );
      }
      return baseStatus;
    }
    this.detachedWatchCache.delete(safeId);

    const storedProfile = this.store?.getProfile(safeId);
    if (!this.isExternalAttachOnlyProfile(storedProfile)) {
      return baseStatus;
    }

    if (storedProfile!.userDataDir && !storedProfile!.userDataDir.startsWith("external-cdp:")) {
      const probe = await probeDevToolsActivePort(storedProfile!.userDataDir, 350);
      if (probe.live && probe.activePort) {
        const inferredKind =
          storedProfile!.browserKind ?? inferBrowserKindFromUserDataDir(storedProfile!.userDataDir);
        return {
          running: true,
          attached: false,
          runtime: {
            profileId: safeId,
            pid: 0,
            cdpPort: probe.activePort.port,
            wsEndpoint: probe.activePort.wsEndpoint,
            executablePath: `external-cdp:${storedProfile!.userDataDir}`,
            ...(inferredKind ? { browserKind: inferredKind } : {}),
            headless: false,
            startedAt: storedProfile!.updatedAt,
          },
        };
      }
    }

    if (storedProfile!.cdpUrl) {
      const probed = await probeExternalCdpUrl(storedProfile!.cdpUrl, 400);
      if (probed?.reachable) {
        return {
          running: true,
          attached: false,
          runtime: {
            profileId: safeId,
            pid: 0,
            cdpPort: probed.cdpPort,
            wsEndpoint: probed.wsEndpoint,
            executablePath: "external-cdp",
            ...(storedProfile!.browserKind ? { browserKind: storedProfile!.browserKind } : {}),
            headless: false,
            startedAt: storedProfile!.updatedAt,
          },
        };
      }
    }

    return baseStatus;
  }

  public async listActiveProfileIds(): Promise<string[]> {
    const active = new Set<string>(await this.launcher.listActiveProfileIds());
    const storedProfiles = this.store?.listProfiles() ?? [];
    await Promise.all(
      storedProfiles
        .filter((profile) => profile.unmanaged && !active.has(profile.id))
        .map(async (profile) => {
          const status = await this.getProfileRuntimeStatus(profile.id).catch(() => null);
          if (status?.running) {
            active.add(profile.id);
          }
        }),
    );
    return Array.from(active).sort();
  }

  public async detachAll(options?: { preserveTabs?: boolean }): Promise<void> {
    this.keepAlive.stop();
    if (this.autoStepDownTimer) {
      clearInterval(this.autoStepDownTimer);
      this.autoStepDownTimer = null;
    }
    this.autoEscalatedProfiles.clear();
    this.profileLastActivityAt.clear();
    this.takeoverPages.clear();
    await this.takeoverSessions.stopAll();
    if (options?.preserveTabs) {
      await this.tabs.detachAllPreservingPages();
    } else {
      await this.tabs.releaseAll();
    }
    await this.launcher.detachAll();
  }

  public async stopProfileBrowser(profileId: string): Promise<boolean> {
    const result = await this.stopProfileBrowserDetailed(profileId);
    return result.exited;
  }

  public async stopProfileBrowserDetailed(
    profileId: string,
    options?: { preserveDurableTabs?: boolean },
  ): Promise<GracefulShutdownResult> {
    const safeId = assertSafeProfileId(profileId);
    this.autoEscalatedProfiles.delete(safeId);
    this.profileLastActivityAt.delete(safeId);
    const storedProfile = this.store?.getProfile(safeId);
    // Unmanaged external browsers (user's everyday Chrome/Brave/Edge) must NEVER be killed:
    // detach HansOnHub's isolated agent tabs and CDP client only.
    if (storedProfile?.unmanaged) {
      const wasAttached = Boolean(this.launcher.getAttachedHandle(safeId));
      await this.detachProfile(safeId);
      return { exited: wasAttached, method: "skipped_unowned", flushCompleted: false };
    }
    this.pacer.clear(safeId);
    this.keepAlive.clearProfile(safeId);
    this.signInBreaker.reset(safeId);
    this.authChallenges.revokeByProfile(safeId);
    this.takeoverPages.delete(safeId);
    await this.takeoverSessions.stop(safeId);
    this.store?.recovery?.releasePause(safeId);
    if (options?.preserveDurableTabs) {
      await this.tabs.releaseProfileInMemory(safeId);
    } else {
      await this.tabs.releaseProfile(safeId);
    }
    if (typeof this.launcher.stopProfileBrowserDetailed === "function") {
      return this.launcher.stopProfileBrowserDetailed(safeId);
    }
    const exited = await this.launcher.stopProfileBrowser(safeId);
    return { exited, method: exited ? "cdp" : "already_dead", flushCompleted: exited };
  }

  public async cleanupStaleLocks(): Promise<{
    cleanedProfileIds: string[];
    staleLockPaths: string[];
  }> {
    return this.launcher.cleanupStaleLocks();
  }

  public async detachProfile(profileId: string): Promise<void> {
    const safeId = assertSafeProfileId(profileId);
    this.pacer.clear(safeId);
    this.keepAlive.clearProfile(safeId);
    this.takeoverPages.delete(safeId);
    await this.takeoverSessions.stop(safeId);
    this.store?.recovery?.releasePause(safeId);
    await this.tabs.releaseProfile(safeId);
    await this.launcher.detachProfile(safeId);
  }

  /**
   * Clear cookies and site storage for one canonical origin inside `profileId` via CDP
   * `Storage.clearDataForOrigin`, without exposing or reading cookie values.
   */
  public async clearOriginStorage(profileId: string, origin: string): Promise<void> {
    const safeId = assertSafeProfileId(profileId);
    const canonicalOrigin = parseCanonicalOrigin(origin);
    const handle = await this.requireAttachedHandle(safeId, { allowAutoLaunch: false });

    const targetPage = handle.context.pages().find((page) => !page.isClosed());
    const tempPage = targetPage ? null : await handle.context.newPage();
    const cdpTarget = targetPage ?? tempPage;
    if (!cdpTarget) {
      throw new HansonError("BROWSER_UNAVAILABLE", "No browser page available for CDP storage clear");
    }

    const session = await handle.context.newCDPSession(cdpTarget);
    try {
      await session.send("Storage.clearDataForOrigin", {
        origin: canonicalOrigin,
        storageTypes: "all",
      });
      this.keepAlive.unmarkOrigin(safeId, canonicalOrigin);
    } finally {
      await session.detach().catch(() => {});
      if (tempPage && !tempPage.isClosed()) {
        await tempPage.close().catch(() => {});
      }
    }
  }

  /**
   * Render the zero-interference live agent visual overlay when the profile is running headed
   * OR has an active Watch/Takeover stream, and push live `agentAction` telemetry to the stream HUD.
   */
  private async emitAgentVisualAction(
    profileId: string,
    page: Page,
    overlay: ShowOverlayActionInput,
    telemetry?: AgentVisualActionEvent,
  ): Promise<void> {
    const streamActive = this.takeoverSessions.isActive(profileId);
    const event =
      telemetry ??
      createAgentVisualActionEvent({
        type: overlay.type,
        label: overlay.label,
        x: overlay.x,
        y: overlay.y,
        toX: overlay.toX,
        toY: overlay.toY,
        tabUrl: typeof page.url === "function" ? page.url() : undefined,
      });
    if (streamActive) {
      this.takeoverSessions.recordAgentAction(profileId, event);
    }
    const handle = this.launcher.getAttachedHandle(profileId);
    const isHeaded = Boolean(handle && !handle.state.headless);
    if (isHeaded || streamActive) {
      await showAgentVisualAction(page, overlay).catch(() => {});
    }
  }

  public async navigate(
    clientId: string,
    profileId: string,
    url: string,
    options?: NavigateOptions
  ): Promise<NavigateResult> {
    assertRequestNotAborted("navigate");
    const safeId = assertSafeProfileId(profileId);
    const tabId = options?.tabId;
    const navAction = options?.action ?? "goto";
    return this.enqueueClientOp(safeId, clientId, async () => {
      assertRequestNotAborted("navigate");
      let preflightOrigin: string | undefined;
      if (options?.destinationRef && (navAction !== "goto" || !tabId || url)) {
        throw new HansonError("VALIDATION_ERROR", "Use a destinationRef with its exact tabId and no URL.");
      }
      if (navAction === "goto" && !options?.destinationRef) {
        // Check navigation policy before spawning or touching a browser tab.
        const preflight = this.policy.evaluateNavigation(clientId, safeId, url);
        if (!preflight.allowed) {
          throw new HansonError("ORIGIN_NOT_ALLOWED", "Navigation blocked by origin policy", {
            origin: preflight.origin,
            reasonCode: preflight.reasonCode,
          });
        }
        preflightOrigin = preflight.origin ?? undefined;
      }

      let tab =
        tabId || navAction !== "goto"
          ? await this.requireExistingClientTab(clientId, safeId, tabId)
          : await this.requireClientTab(clientId, safeId, {
              allowAutoLaunch: true,
              origin: preflightOrigin,
            });
      tab.lastActivityMs = Date.now();
      await this.yieldForHumanActivity(tab);
      assertRequestNotAborted("navigate");
      void this.takeoverSessions.followActivePage(safeId, tab.page);
      await this.emitAgentVisualAction(safeId, tab.page, {
        type: "navigate",
        label: buildSafeAgentActionLabel({
          type: "navigate",
          targetLabel: options?.destinationRef ? "Recover tab" : navAction === "goto" ? preflightOrigin ?? url : navAction,
        }),
      });
      if (options?.destinationRef) {
        if (this.store?.recovery?.isInFlight(safeId)) {
          throw new HansonError("UNKNOWN_OUTCOME", "Reconcile the previous write before navigating.");
        }
        url = recoverDestination(tab, this.policy, options.destinationRef);
      }
      let result = await navigatePage({ tab, policy: this.policy, url, action: navAction });
      const allowHeadedFallback = navAction === "goto" && !tabId && this.tabs.ownedTabs(safeId, clientId).length <= 1;
      const headedTab = allowHeadedFallback
        ? await this.tryAutoHeadedFallback(clientId, safeId, {
            origin: result.origin,
            blocked: await this.isHeadlessBlock(tab, this.isHeadlessNavBlock(result)),
          })
        : null;
      if (headedTab) {
        tab = headedTab;
        assertRequestNotAborted("navigate");
        result = await navigatePage({ tab, policy: this.policy, url, action: navAction });
      }
      if (result.authStatus === "authenticated") {
        this.keepAlive.markSignedIn(safeId, result.origin);
        this.clearPassiveAndResetBreakers(safeId, result.origin, tab.page);
      } else if (result.signal_reason === "visible_login_form" && navAction === "goto" && !options?.destinationRef) {
        const recovered = await this.tryZeroTapLocalLogin(clientId, safeId, tab, result.origin, url);
        if (recovered) {
          const retried = await navigatePage({ tab, policy: this.policy, url });
          if (retried.authStatus === "authenticated") {
            this.keepAlive.markSignedIn(safeId, retried.origin);
            this.clearPassiveAndResetBreakers(safeId, retried.origin, tab.page);
          }
          this.recordPageAuth(tab.page, retried, true);
          return { ...this.attachTakeoverTarget(retried, tab), tabId: tab.tabId };
        }
      }
      if (result.authStatus !== "authenticated" && result.signal_reason !== "auth_method_selector" && tab.page.url() === result.url) {
        const surfaced = await this.surfacePageAuthChallenge(clientId, safeId, tab.page, result.origin);
        if (surfaced) {
          result = { ...result, challengeDetected: true, activeChallenge: surfaced };
        }
      }
      this.recordPageAuth(tab.page, result);
      return { ...this.attachTakeoverTarget(result, tab), tabId: tab.tabId };
    }, { tabId });
  }

  public async readPage(
    clientId: string,
    profileId: string,
    options?: ReadPageOptions
  ): Promise<ReadPageResult> {
    assertRequestNotAborted("read_page");
    const safeId = assertSafeProfileId(profileId);
    // Pin an implicit read before queueing. A stalled renderer must only occupy its owning tab.
    const tabId = options?.tabId ?? this.tabs.getExistingTab(safeId, clientId)?.tabId;
    return this.enqueueClientOp(safeId, clientId, async () => {
      assertRequestNotAborted("read_page");
      markOperationPhase("attach_guard");
      let tab = await this.requireExistingClientTab(clientId, safeId, tabId);
      let targetPage: Page = tab.page;
      const onTargetPage = (page: Page) => { targetPage = page; };
      markOperationPhase("dom_probe");
      let result = await readPage({ tab, policy: this.policy, options, onTargetPage });
      assertRequestNotAborted("read_page");
      // Skip headless-to-visible fallback on popup reads, targeted parallel tabs, or OTP login inputs so we never destroy active popups/tabs/logins.
      if (options?.popupIndex === undefined && !options?.tabId && this.tabs.ownedTabs(safeId, clientId).length <= 1) {
        const isBotChallenge = await this.isHeadlessBlock(tab, result.classification === "empty_dom");
        const headedTab = await this.tryAutoHeadedFallback(clientId, safeId, {
          origin: result.origin,
          blocked: isBotChallenge,
        });
        if (headedTab) {
          tab = headedTab;
          assertRequestNotAborted("read_page");
          await navigatePage({ tab, policy: this.policy, url: result.url });
          result = await readPage({ tab, policy: this.policy, options, onTargetPage });
        }
      }
      if (result.authStatus === "authenticated") {
        this.keepAlive.markSignedIn(safeId, result.origin);
        this.clearPassiveAndResetBreakers(safeId, result.origin, targetPage);
      } else if (options?.popupIndex === undefined && result.signal_reason === "visible_login_form" && !result.challengeDetected) {
        const recovered = await this.tryZeroTapLocalLogin(
          clientId,
          safeId,
          tab,
          result.origin,
          result.url,
        );
        if (recovered) {
          await navigatePage({ tab, policy: this.policy, url: result.url });
          const refreshed = await readPage({ tab, policy: this.policy, options, onTargetPage });
          if (refreshed.authStatus === "authenticated") {
            this.keepAlive.markSignedIn(safeId, refreshed.origin);
            this.clearPassiveAndResetBreakers(safeId, refreshed.origin, targetPage);
          }
          this.recordPageAuth(targetPage, refreshed, true);
          return { ...this.attachTakeoverTarget(refreshed, tab, targetPage), tabId: tab.tabId };
        }
      }
      if (result.authStatus !== "authenticated" && result.signal_reason !== "auth_method_selector" && targetPage.url() === result.url) {
        const surfaced = await this.surfacePageAuthChallenge(clientId, safeId, targetPage, result.origin);
        if (surfaced) {
          result = { ...result, challengeDetected: true, activeChallenge: surfaced };
        }
      }
      this.recordPageAuth(targetPage, result);
      const humanState = tab.humanActivity?.getState(targetPage);
      if (humanState?.humanActive) {
        result = { ...result, humanActive: true, humanIdleInMs: humanState.idleInMs };
      }
      return { ...this.attachTakeoverTarget(result, tab, targetPage), tabId: tab.tabId };
    }, { tabId });
  }

  public async screenshot(
    clientId: string,
    profileId: string,
    options?: ScreenshotOptions
  ): Promise<ScreenshotResult> {
    assertRequestNotAborted("screenshot");
    const safeId = assertSafeProfileId(profileId);
    const tabId = options?.tabId;
    return this.enqueueClientOp(safeId, clientId, async () => {
      assertRequestNotAborted("screenshot");
      const tab = await this.requireExistingClientTab(clientId, safeId, tabId);
      const res = await takeScreenshot({
        tab,
        policy: this.policy,
        options,
        staging: { homeDir: this.homeDir, store: this.store, signal: getActiveRequestSignal() },
      });
      return { ...res, tabId: tab.tabId };
    }, { tabId });
  }

  /** Inspect bounded, secret-redacted console logs and origin+pathname-only network activity. */
  public async inspectPage(
    clientId: string,
    profileId: string,
    options?: InspectPageOptions,
  ): Promise<InspectPageResult> {
    assertRequestNotAborted("inspect_page");
    const safeId = assertSafeProfileId(profileId);
    const tabId = options?.tabId;
    return this.enqueueClientOp(safeId, clientId, async () => {
      assertRequestNotAborted("inspect_page");
      const tab = await this.requireExistingClientTab(clientId, safeId, tabId);
      const res = await inspectPage({ tab, policy: this.policy, options });
      return { ...res, tabId: tab.tabId };
    }, { tabId });
  }

  /** Built-in viewport resize (always allowed, no permission toggle). */
  public async setViewport(
    clientId: string,
    profileId: string,
    options: SetViewportOptions
  ): Promise<SetViewportResult> {
    assertRequestNotAborted("set_viewport");
    const safeId = assertSafeProfileId(profileId);
    const tabId = options.tabId;
    return this.enqueueClientOp(safeId, clientId, async () => {
      assertRequestNotAborted("set_viewport");
      const tab = await this.requireExistingClientTab(clientId, safeId, tabId);
      const res = await setPageViewport({ tab, options });
      return { ...res, tabId: tab.tabId };
    }, { tabId });
  }

  /**
   * Lazy on-demand screenshot captured ONLY when the operator taps Review on a pending Ask approval.
   * Zero background capture occurs on unreviewed approvals.
   */
  public async captureApprovalReviewScreenshot(
    clientId: string,
    profileId: string,
    expectedOrigin: string,
    approvalId: string
  ): Promise<ApprovalReviewScreenshotResult> {
    const safeId = assertSafeProfileId(profileId);
    const canonicalOrigin = parseCanonicalOrigin(expectedOrigin);
    // Support background parallel tabs (`activate: false`) by matching the owned tab whose
    // current origin matches `canonicalOrigin`, falling back to the client's active tab.
    const ownedTabs = this.tabs.ownedTabs(safeId, clientId);
    const activeTab = this.tabs.getExistingTab(safeId, clientId);
    const matchesOrigin = (candidate: OwnedClientTab | null | undefined): boolean => {
      if (!candidate || candidate.page.isClosed()) return false;
      try {
        return parseCanonicalOrigin(candidate.page.url()) === canonicalOrigin;
      } catch {
        return false;
      }
    };
    const tab = matchesOrigin(activeTab)
      ? activeTab
      : ownedTabs.find(matchesOrigin) ?? activeTab;
    if (!tab || tab.page.isClosed()) {
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        `No active paused tab found for profile "${safeId}" to capture review screenshot`
      );
    }
    return captureLazyReviewScreenshot({
      page: tab.page,
      approvalId,
      expectedOrigin: canonicalOrigin,
    });
  }

  private buildTakeoverUrl(profileId: string, dashboardBaseUrl?: string): string {
    const base = (dashboardBaseUrl ?? "http://127.0.0.1:4321").replace(/\/+$/, "");
    return `${base}/?focus=takeover:${encodeURIComponent(profileId)}`;
  }

  private getVisualOverlayTab(profileId: string, clientId: string, tabId?: string): OwnedClientTab | null {
    if (tabId) {
      return this.tabs.ownedTabs(profileId, clientId).find((tab) => tab.tabId === tabId) ?? null;
    }
    return this.tabs.getExistingTab(profileId, clientId);
  }

  public async verifyVaultLogin(
    clientId: string, profileId: string, binding: ResolvedVaultBinding,
    current: () => boolean,
  ): Promise<boolean> {
    const id = assertSafeProfileId(profileId);
    const origin = binding.origin;
    const target = this.tabs.getExistingTab(id, clientId);
    if (!target || target.page.isClosed() || this.policy.normalizeOrigin(target.page.url()) !== origin) return false;
    return this.enqueueClientOp(id, clientId, () => this.enqueueProfileWrite(id, async () => {
      const tab = await this.requireExistingClientTab(clientId, id, target.tabId);
      const authorize = () => !getActiveRequestSignal()?.aborted && tab === target && !tab.page.isClosed() &&
        this.tabs.getExistingTab(id, clientId) === tab && this.policy.normalizeOrigin(tab.page.url()) === origin &&
        !this.store?.recovery?.state(id).paused && current();
      if (!authorize()) return false;
      await this.yieldForHumanActivity(tab);
      if (!authorize()) return false;
      let verified = false;
      const submit = () => executeHeuristicSignIn({
        page: tab.page, binding, clientId, profileId: id, expectedOrigin: origin, authorize,
        challenges: this.authChallenges, circuitBreaker: this.signInBreaker, takeoverUrl: "",
        onVerifiedCredentialSubmit: () => { verified = true; },
      });
      const result = await (tab.humanActivity ? tab.humanActivity.runAsAgent(submit) : submit());
      return result.status === "signed_in" && verified && authorize();
    }));
  }

  public async signInWithVault(
    clientId: string,
    profileId: string,
    originInput: string,
    options?: { tabId?: string; accountHandle?: string; username?: string; challengeId?: string; dashboardBaseUrl?: string }
  ): Promise<AgentAuthBlockerPayload> {
    const safeId = assertSafeProfileId(profileId);
    const existingTab = this.getVisualOverlayTab(safeId, clientId, options?.tabId);
    if (existingTab && !existingTab.page.isClosed()) {
      await this.emitAgentVisualAction(safeId, existingTab.page, {
        type: "blind_fill",
        label: buildSafeAgentActionLabel({ type: "blind_fill", blind: true }),
        blind: true,
      });
    }
    return runtimeSignInWithVault(this.vaultSignInHost(), clientId, profileId, originInput, options);
  }

  public async insertVaultSecret(
    clientId: string,
    profileId: string,
    originInput: string,
    secretHandle: string,
    options?: { tabId?: string; ref?: string; selector?: string; challengeId?: string; dashboardBaseUrl?: string }
  ): Promise<AgentAuthBlockerPayload> {
    const safeId = assertSafeProfileId(profileId);
    const existingTab = this.getVisualOverlayTab(safeId, clientId, options?.tabId);
    if (existingTab && !existingTab.page.isClosed()) {
      await this.emitAgentVisualAction(safeId, existingTab.page, {
        type: "blind_fill",
        label: buildSafeAgentActionLabel({ type: "blind_fill", blind: true }),
        blind: true,
      });
    }
    return runtimeInsertVaultSecret(this.vaultChallengesHost(), clientId, profileId, originInput, secretHandle, options);
  }

  public async fillPaymentMethod(
    clientId: string,
    profileId: string,
    originInput: string,
    paymentHandle: string,
    options?: { tabId?: string; challengeId?: string; amountHint?: string; merchantHint?: string; dashboardBaseUrl?: string }
  ) {
    const safeId = assertSafeProfileId(profileId);
    const existingTab = this.getVisualOverlayTab(safeId, clientId, options?.tabId);
    if (existingTab && !existingTab.page.isClosed()) {
      await this.emitAgentVisualAction(safeId, existingTab.page, {
        type: "blind_fill",
        label: buildSafeAgentActionLabel({ type: "blind_fill", blind: true }),
        blind: true,
      });
    }
    return runtimeFillPaymentMethod(this.vaultChallengesHost(), clientId, profileId, originInput, paymentHandle, options);
  }

  public async submitAuthOtp(
    clientId: string,
    challengeId: string,
    code: string,
    options?: { dashboardBaseUrl?: string }
  ): Promise<AgentAuthBlockerPayload> {
    return runtimeSubmitAuthOtp(this.vaultChallengesHost(), clientId, challengeId, code, options);
  }

  public nextVerificationWait(clientId: string, profileId: string, id: string) {
    return this.authChallenges.nextVerificationWait(clientId, profileId, id);
  }

  public waitForVerification(clientId: string, profileId: string, id: string, signal: AbortSignal) {
    return this.authChallenges.waitForVerification(clientId, profileId, id, signal);
  }

  public listAuthChallenges(): ReadonlyArray<Record<string, unknown>> {
    this.takeoverTargets.deleteMatching(({ page, url }) => page.isClosed() || !this.sameTakeoverRoute(page.url(), url));
    const handoffs = this.takeoverTargets.entries().flatMap(([id, { target, createdAt, expiresAt }]) => {
      const { tab, page, url, dismissed } = target;
      if (dismissed || !this.isTakeoverTargetAvailable(tab, page, url)) return [];
      const origin = this.policy.normalizeOrigin(url);
      if (!origin) return [];
      return [{
        id,
        kind: "takeover_handoff",
        status: "pending",
        profileId: tab.profileId,
        clientId: tab.clientId,
        clientName: this.store?.getClient(tab.clientId)?.name,
        origin,
        createdAt: new Date(createdAt).toISOString(),
        expiresAt: new Date(expiresAt).toISOString(),
      }];
    });
    return [...runtimeListAuthChallenges(this.vaultChallengesHost()), ...handoffs];
  }

  public async respondAuthChallenge(
    challengeId: string,
    payload: { action?: string; code?: string; encryptedCode?: string; viaRelay?: boolean; expectedClientId?: string; accountHandle?: string; accountHandles?: string[]; secretHandle?: string; rememberAccount?: boolean }
  ): Promise<{ ok: boolean; status: string; challengeId: string }> {
    return runtimeRespondAuthChallenge(this.vaultChallengesHost(), challengeId, payload);
  }


  public cancelAuthChallenge(challengeId: string): boolean {
    return this.authChallenges.cancel(challengeId) || this.clearTakeoverHandoff(challengeId);
  }

  public clearTakeoverHandoff(handoffId: string, scope?: { clientId: string; profileId: string }): boolean {
    const target = this.takeoverTargets.get(handoffId);
    if (!target || (scope && (scope.clientId !== target.tab.clientId || scope.profileId !== target.tab.profileId))) {
      return false;
    }
    if (!target.dismissed) {
      target.dismissed = true;
      this.onPendingRequestCreated?.();
    }
    return true;
  }

  public revokeClientAuthChallenges(clientId: string): number {
    if (this.takeoverTargets.deleteMatching(target => target.tab.clientId === clientId)) this.onPendingRequestCreated?.();
    return this.authChallenges.revokeByClient(clientId);
  }

  public async sessionStatus(
    clientId: string,
    profileId: string,
    targetOrigin?: string,
    target?: Pick<ReadPageOptions, "tabId" | "popupIndex">,
  ): Promise<SessionStatusResult> {
    const safeId = assertSafeProfileId(profileId);
    // Passive health never opens a CDP connection or reconciles a whole context.
    // Only probe an already owned page, and keep a stalled renderer out of the control lane.
    const refreshed = await this.getProfileRuntimeStatus(safeId);
    try {
      return await withOperationDeadline(Math.min(3500, this.opQueueTimeoutMs), () =>
        this.probeSession(clientId, safeId, refreshed, targetOrigin, target));
    } catch (error) {
      if (!(error instanceof HansonError) || error.details?.reasonCode !== "CDP_OPERATION_TIMEOUT") throw error;
      return {
        profileId: safeId, browserRunning: refreshed.running, attached: refreshed.attached,
        activeUrl: null, activeOrigin: null, status: "unknown",
        operatorMessage: "The live session probe timed out. Inspect another owned tab or use Take Over.",
        probe: { phase: "dom_probe", elapsedMs: Number(error.details.phaseMs) },
      };
    }
  }

  private async probeSession(
    clientId: string, safeId: string, refreshed: { running: boolean; attached: boolean },
    targetOrigin?: string, target?: Pick<ReadPageOptions, "tabId" | "popupIndex">,
  ): Promise<SessionStatusResult> {
    markOperationPhase("dom_probe");
    const storedProfile = this.store?.getProfile(safeId);
    const existingTab = target?.tabId && refreshed.running
      ? this.tabs.requireOwnedTab(safeId, clientId, target.tabId)
      : this.tabs.getExistingTab(safeId, clientId);
    const page = existingTab ? resolveTargetPage(existingTab, target?.popupIndex) : undefined;
    const stoppedOperatorMessage =
      !refreshed.running &&
      this.isExternalAttachOnlyProfile(storedProfile) &&
      !storedProfile?.cdpUrl
        ? buildRemoteDebuggingRequiredError(
            safeId,
            storedProfile!.userDataDir,
            storedProfile!.browserKind,
          ).message
        : undefined;
    const statusResult = await checkSessionStatus({
      profileId: safeId,
      running: refreshed.running,
      attached: refreshed.attached,
      tab: existingTab,
      targetPage: page,
      policy: this.policy,
      clientId,
      targetOrigin,
      ...(stoppedOperatorMessage ? { stoppedOperatorMessage } : {}),
    });
    assertRequestNotAborted("session_status");
    if (!existingTab || !page) return statusResult;
    if (statusResult.activeUrl && statusResult.activeOrigin) {
      if (statusResult.status === "authenticated" && !page.isClosed() && page.url() === statusResult.activeUrl) {
        this.clearPassiveAndResetBreakers(safeId, statusResult.activeOrigin, page);
      } else if (statusResult.status === "needs_reauth") {
        const activeChallenge = statusResult.challengeDetected && page.url() === statusResult.activeUrl
          ? await this.surfacePageAuthChallenge(clientId, safeId, page, statusResult.activeOrigin)
          : null;
        const hint = this.authTakeoverHint(existingTab, page, statusResult.activeUrl, statusResult.signal_reason);
        const fallbackPopup = !hint.takeoverHandoffId && statusResult.signal_reason !== "auth_method_selector"
          ? this.rememberAuthPopupHandoff(existingTab)
          : null;
        return {
          ...statusResult,
          ...hint,
          ...(!hint.takeoverHandoffId && fallbackPopup ? { takeoverHandoffId: fallbackPopup.takeoverHandoffId } : {}),
          ...(activeChallenge ? { activeChallenge, operatorMessage: "Verification is pending in the Control Portal." } : {}),
        };
      }
    }
    if (target?.popupIndex === undefined) {
      const popupHandoff = this.rememberAuthPopupHandoff(existingTab);
      if (popupHandoff) {
        return { ...statusResult, takeoverHandoffId: popupHandoff.takeoverHandoffId };
      }
    }
    return statusResult;
  }

  public async interact(
    clientId: string,
    profileId: string,
    action: InteractAction,
    dashboardBaseUrl?: string
  ): Promise<InteractResult> {
    assertRequestNotAborted(`interact.${action.type}`);
    const safeId = assertSafeProfileId(profileId);
    const tabId = action.tabId ?? (action.popupIndex !== undefined ? this.tabs.getExistingTab(safeId, clientId)?.tabId : undefined);
    // Pure read-only interact actions (wait/scroll/hover/copy) only serialize per tab queue so
    // a 20s wait on Tab A never stalls mutating clicks or tab operations on Tab B.
    const isReadOnlyInteract =
      action.type === "wait" ||
      action.type === "scroll" ||
      action.type === "hover" ||
      action.type === "copy";
    const runInteract = async () => {
      assertRequestNotAborted(`interact.${action.type}`);
      const tab = await this.requireExistingClientTab(clientId, safeId, tabId);
      const initialTargetPage = resolveTargetPage(tab, action.popupIndex);
      const preUrl = initialTargetPage.url();
      const verifyTargetStable = async (currentPage: Page): Promise<void> => {
        assertRequestNotAborted(`interact.${action.type}`);
        if (action.type === "wait") return;
        await this.yieldForHumanActivity(tab, {
            targetPage: currentPage,
            requireSameTarget: true,
            preUrl,
            popupIndex: action.popupIndex,
          });
          assertRequestNotAborted(`interact.${action.type}`);
          const resolvedNow = (() => {
            try {
              return resolveTargetPage(tab, action.popupIndex);
            } catch {
              return null;
            }
          })();
          if (
            !resolvedNow ||
            resolvedNow !== initialTargetPage ||
            initialTargetPage.isClosed() ||
            initialTargetPage.url() !== preUrl
          ) {
            throw new HansonError(
              "STALE_REF",
              "The target page changed before interaction dispatch. Call read_page to inspect the updated page before acting.",
              { reasonCode: "HUMAN_CHANGED_PAGE" },
            );
          }
        };

        if (action.type !== "wait" && action.type !== "dialog") {
          await verifyTargetStable(initialTargetPage);
        }
        const targetOrigin = await this.resolvePacedInteractionOrigin(tab, action, initialTargetPage);
        if (targetOrigin) {
          await this.pacer.pace(safeId, targetOrigin);
        }
        assertRequestNotAborted(`interact.${action.type}`);
        let targetPage: Page = initialTargetPage;
        void this.takeoverSessions.followActivePage(safeId, initialTargetPage);
        const res = await executeInteraction({
          tab,
          policy: this.policy,
          store: this.store,
          homeDir: this.homeDir,
          action,
          dashboardBaseUrl,
          onTargetPage: (page) => {
            targetPage = page;
          },
          beforeDispatch: action.type === "wait" || action.type === "dialog" ? undefined : verifyTargetStable,
          onVisualAction: (page, overlay, telemetry) =>
            this.emitAgentVisualAction(safeId, page, overlay, telemetry),
        }).catch(async (err: unknown) => {
          if (err instanceof HansonError && !tab.pendingDialog &&
              ["UNKNOWN_OUTCOME", "ELEMENT_NOT_INTERACTABLE", "STALE_REF"].includes(err.code)) {
            const popups = await summarizeOpenPopups(tab).catch(() => []);
            if (popups.length) throw new HansonError(err.code, err.message, {
              ...err.details, openPopups: popups.map(({ index, origin }) => ({ index, origin })),
            });
          }
          throw err;
        });
        if (res.status === "executed" && res.origin && !tab.pendingDialog) {
          const surfaced = await withBoundedTimeout(
            POPUP_CHALLENGE_PROBE_TIMEOUT_MS,
            this.surfacePageAuthChallenge(clientId, safeId, targetPage, res.origin),
            null,
          );
          if (surfaced) {
            const handoff = this.rememberTakeoverTarget(tab, targetPage);
            return {
              ...res,
              tabId: tab.tabId,
              challengeDetected: true,
              activeChallenge: surfaced,
              ...(handoff ? { takeoverHandoffId: handoff } : {}),
            };
          }
          const authPopup = this.findAuthPopupTarget(tab);
          if (authPopup) {
            const popupChallenge = authPopup.page !== targetPage
              ? await withBoundedTimeout(
                  POPUP_CHALLENGE_PROBE_TIMEOUT_MS,
                  this.surfacePageAuthChallenge(clientId, safeId, authPopup.page, authPopup.origin),
                  null,
                )
              : null;
            const handoff = this.rememberTakeoverTarget(tab, authPopup.page, authPopup.url);
            if (handoff || popupChallenge) {
              return {
                ...res,
                tabId: tab.tabId,
                ...(popupChallenge ? { challengeDetected: true, activeChallenge: popupChallenge } : {}),
                ...(handoff ? { takeoverHandoffId: handoff } : {}),
              };
            }
          }
        }
        return { ...res, tabId: tab.tabId };
    };
    // Handling or arming a native JS alert/confirm/prompt dialog must bypass per-tab/profile
    // queues so an agent can immediately unblock a click that opened a synchronous JS dialog.
    if (action.type === "dialog") {
      return withOperationDeadline(this.opQueueTimeoutMs, async () => {
        while (this.profileRestarts.has(safeId)) {
          await this.profileRestarts.get(safeId);
        }
        assertRequestNotAborted("interact.dialog");
        this.takeoverSessions.assertNotUnderTakeover(safeId, "agent operation");
        if (this.store?.recovery?.state(safeId).paused) {
          throw new HansonError(
            "PROFILE_PAUSED",
            `Profile "${safeId}" is paused for operator sign-in. Resume from the Control Portal or run \`hansonhub profile resume ${safeId}\`.`,
          );
        }
        return runInteract();
      });
    }
    return this.enqueueClientOp(
      safeId,
      clientId,
      () => (isReadOnlyInteract ? runInteract() : this.enqueueProfileWrite(safeId, runInteract, tabId)),
      { tabId },
    );
  }

  /**
   * Detect an active in-page OTP, QR, or phone-push screen on an already policy-allowed
   * HTTPS page and surface it to the operator's Portal (bound to the exact tab/popup).
   */
  private async surfacePageAuthChallenge(
    clientId: string,
    profileId: string,
    page: Page,
    origin: string,
  ): Promise<{
    id: string;
    kind: "otp" | "phone_push" | "qr_link" | "qr_opaque";
    status: "otp_required" | "push_approval_required" | "qr_required";
    createdAt: string;
  } | null> {
    if (!origin || !origin.startsWith("https://")) return null;
    if (this.store?.getProfile(profileId)?.isProtected) return null;
    if (!this.policy.evaluateNavigation(clientId, profileId, origin).allowed) return null;
    if ((this.policy.evaluateAgentSecretsSignIn?.(clientId, profileId, origin).mode ?? "ask") === "block") {
      return null;
    }
    const owner = this.resolveBoundChallengeTabAndPage(clientId, profileId, getPageId(page))?.tab;
    const opener = owner && owner.page !== page ? this.policy.normalizeOrigin(owner.page.url()) : null;
    const surfaced = await detectAndSurfaceActiveChallenge({
      page,
      returnOrigin: opener?.startsWith("https://") && this.policy.evaluateNavigation(clientId, profileId, opener).allowed
        ? opener : undefined,
      expectedUrl: page.url(),
      expectedOrigin: origin,
      lookupLogins: () => withBoundedTimeout(1200, listResolvedVaultBindingsAsync(
        this.homeDir, profileId, origin, "login", this.store?.controls?.read().controls.vaults,
      ), []),
      clientId,
      profileId,
      challenges: this.authChallenges,
    });
    if (surfaced) {
      this.watchPageChallenges(page);
      this.onPendingRequestCreated?.();
    }
    return surfaced;
  }

  public listBlockedOrigins(filter?: {
    clientId?: string;
    profileId?: string;
    includeTrackers?: boolean;
  }): BlockedOriginSummary[] {
    return this.blockedOrigins.list(filter);
  }

  public clearBlockedOrigins(filter?: {
    clientId?: string;
    profileId?: string;
    origin?: string;
  }): void {
    this.blockedOrigins.clear(filter);
  }

  /**
   * Expose the client's tab manager for unit testing tab ownership assertions
   * without widening `IBrowserRuntime`.
   */
  public getClientTabManager(): ClientTabManager {
    return this.tabs;
  }

  /**
   * Non-destructively determine whether an upcoming interaction is permitted (or has a valid
   * operator approval) so human pacing only delays actual writes — never denied or
   * `APPROVAL_REQUIRED` responses. Never passes `approvalId` into `evaluateInteraction` so
   * single-use approvals are only consumed by `executeInteraction`.
   */
  private async resolvePacedInteractionOrigin(
    tab: OwnedClientTab,
    action: InteractAction,
    targetPage: Page = tab.page,
  ): Promise<string | null> {
    const pageUrl = targetPage.url();
    if (!this.policy.normalizeOrigin(pageUrl)) {
      return null;
    }

    if (
      action.type === "wait" ||
      action.type === "scroll" ||
      action.type === "wheel" ||
      action.type === "hover" ||
      action.type === "dialog" ||
      action.type === "copy" ||
      action.type === "print_to_pdf"
    ) {
      return null;
    }

    let targetUrl = pageUrl;
    if (!action.selector.startsWith("@e") && action.selector.trim().length > 0) {
      const handle = await targetPage
        .locator(action.selector)
        .first()
        .elementHandle({ timeout: 250 })
        .catch(() => null);
      if (handle) {
        try {
          const ownerFrame = await handle.ownerFrame().catch(() => null);
          if (ownerFrame) {
            targetUrl = ownerFrame === targetPage.mainFrame() ? pageUrl : ownerFrame.url();
          }
        } finally {
          await handle.dispose().catch(() => {});
        }
      }
    }

    const targetHash = hashInteractionTarget(this.policy, action, action.value);
    const preflight = this.policy.evaluateInteraction({
      clientId: tab.clientId,
      profileId: tab.profileId,
      currentUrl: targetUrl,
      actionType: action.type,
      targetHash,
    });

    if (preflight.allowed && preflight.origin) {
      return preflight.origin;
    }

    if (preflight.requiresApproval && preflight.origin) {
      const approvalId = action.approvalId?.trim();
      if (!approvalId) {
        return null;
      }
      if (this.store && typeof this.store.getApproval === "function") {
        const record = this.store.getApproval(approvalId);
        if (
          !record ||
          record.status !== "approved" ||
          record.clientId !== tab.clientId ||
          record.profileId !== tab.profileId ||
          record.origin !== preflight.origin ||
          record.actionType !== action.type ||
          record.targetHash !== targetHash ||
          Date.parse(record.expiresAt) <= Date.now()
        ) {
          return null;
        }
      }
      return preflight.origin;
    }

    return null;
  }

  /**
   * Single-flight persisted-tab reconciliation per attached BrowserContext so concurrent
   * calls or early attaches (`sessionStatus`, `attachProfile`) can never race or skip re-adoption.
   * Returns `true` only when reconciliation completed without any transient target lookup/attach failure;
   * unowned tab listing & cleanup fail closed until `reconciledCompleteContexts` is established.
   */
  private ensureContextReconciled(profileId: string, handle: AttachedBrowserHandle): Promise<boolean> {
    if (this.reconciledCompleteContexts.has(handle.context)) {
      return Promise.resolve(true);
    }
    let pending = this.reconciliationPromises.get(handle.context);
    if (!pending) {
      const storedProfile = this.store?.getProfile(profileId);
      pending = this.tabs
        .reconcilePersistedTabs(profileId, handle.context, {
          headless: handle.state.headless,
          externalBrowser: this.isExternalAttachOnlyProfile(storedProfile),
        })
        .then((res) => {
          // Remove any newly adopted or quarantined pages from reattachedOrphanPages so restart/fallback
          // blocker checks never misclassify restored client tabs, popups, or revoked-client tabs as disposable orphans (HH-63).
          if (handle.reattachedOrphanPages) {
            for (const page of handle.context.pages()) {
              if (this.tabs.getPageOwner(page) !== null || this.tabs.isQuarantinedPage(page)) {
                handle.reattachedOrphanPages.delete(page);
              }
            }
          }
          if (res.complete) {
            this.reconciledCompleteContexts.add(handle.context);
            return true;
          }
          // Allow the next call to retry reconciliation cleanly.
          this.reconciliationPromises.delete(handle.context);
          return false;
        })
        .catch(() => {
          this.reconciliationPromises.delete(handle.context);
          return false;
        });
      this.reconciliationPromises.set(handle.context, pending);
    }
    return pending;
  }

  /**
   * Ensure the profile's Chromium instance is attached via CDP, auto-reattaching
   * across daemon restarts when `.runtime.json` points to a live browser, and
   * honoring opt-in per-profile `autoLaunch` on authorized `navigate` calls.
   */
  private async requireAttachedHandle(
    profileId: string,
    options?: { allowAutoLaunch?: boolean; clientId?: string; origin?: string }
  ): Promise<AttachedBrowserHandle> {
    const existing = this.launcher.getAttachedHandle(profileId);
    if (existing) {
      await this.ensureContextReconciled(profileId, existing);
      return existing;
    }

    const storedProfile = this.store?.getProfile(profileId);
    let attachedState: BrowserRuntimeState | null = null;
    const isExternalAttachOnly = this.isExternalAttachOnlyProfile(storedProfile);
    if (storedProfile?.unmanaged) {
      attachedState = await this.tryAttachUnmanagedProfile(profileId, storedProfile);
      if (!attachedState && !isExternalAttachOnly) {
        attachedState = await this.launcher.attachProfile(profileId);
      }
    } else {
      attachedState = await this.launcher.attachProfile(profileId);
    }

    if (!attachedState && options?.allowAutoLaunch === true && !isExternalAttachOnly) {
      const controlsSnapshot = this.store?.controls?.read().controls;
      const autoLaunchMode = controlsSnapshot
        ? resolveControls(controlsSnapshot, {
            profileId: storedProfile?.id ?? profileId,
            profileProtected: storedProfile?.isProtected,
            clientId: options.clientId,
            origin: options.origin,
          }).autoLaunchBrowser
        : storedProfile?.autoLaunch === true ? "allow" : "block";

      let shouldLaunch = autoLaunchMode === "allow";
      if (autoLaunchMode === "ask" && options.clientId) {
        const launchOrigin = "https://localhost";
        const launchHandle = "system:launch";
        const approvedLaunch = this.authChallenges.findApproved({
          clientId: options.clientId,
          profileId,
          kind: "auto_launch",
          origin: launchOrigin,
          expectedHandle: launchHandle,
        });
        if (approvedLaunch) {
          const consumed = this.authChallenges.consume(approvedLaunch.challengeId, {
            clientId: options.clientId,
            profileId,
            origin: launchOrigin,
            kind: "auto_launch",
            expectedHandle: launchHandle,
          });
          shouldLaunch = consumed.ok;
        } else {
          const launchChallenge = this.authChallenges.create({
            clientId: options.clientId,
            profileId,
            origin: launchOrigin,
            kind: "auto_launch",
            portalKind: "auto_launch",
            accountHandle: launchHandle,
            promptText: "Approve launching this browser profile",
          });
          this.onPendingRequestCreated?.();
          throw new HansonError(
            "APPROVAL_REQUIRED",
            "Approve launching the browser for this profile in the Control Portal.",
            {
              profileId,
              origin: launchOrigin,
              challengeId: launchChallenge.challengeId,
              reasonCode: "AUTO_LAUNCH_ASK_REQUIRED",
            }
          );
        }
      }

      if (shouldLaunch) {
        const resolvedBg = this.resolveRunInBackgroundMode(profileId, storedProfile, {
          ...(options.clientId ? { clientId: options.clientId } : {}),
          ...(options.origin ? { origin: options.origin } : {}),
        });
        const storeHeadless = resolvedBg !== "off";
        const headless =
          process.env.HANSONHUB_HEADED === "1"
            ? false
            : process.env.HANSONHUB_HEADLESS === "1"
              ? true
              : storeHeadless;
        attachedState = await this.launchProfile(profileId, { headless });
      }
    }

    if (!attachedState) {
      if (isExternalAttachOnly && storedProfile && !storedProfile.cdpUrl) {
        throw buildRemoteDebuggingRequiredError(
          profileId,
          storedProfile.userDataDir,
          storedProfile.browserKind,
        );
      }
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        "Browser is not running for this profile. Launch the profile first.",
        { profileId }
      );
    }

    const handle = this.launcher.getAttachedHandle(profileId);
    if (!handle) {
      throw new HansonError("BROWSER_UNAVAILABLE", "Failed to attach to profile browser", {
        profileId,
      });
    }
    await this.ensureContextReconciled(profileId, handle);
    return handle;
  }

  private resolveRunInBackgroundMode(
    profileId: string,
    storedProfile?: { headlessMode?: boolean } | null,
    scope?: { clientId?: string; origin?: string },
  ): "off" | "auto" | "on" {
    const controlsSnapshot = this.store?.controls?.read().controls;
    if (controlsSnapshot) {
      return resolveControls(
        controlsSnapshot,
        scope ? { profileId, clientId: scope.clientId, origin: scope.origin } : profileId,
      ).runInBackground;
    }
    const headlessPref = storedProfile?.headlessMode ?? this.store?.getSettings?.().headlessMode ?? true;
    return headlessPref ? "auto" : "off";
  }

  private canonicalTabProfileId(profileId: string): string {
    const validated = assertSafeProfileId(profileId);
    return this.store?.getProfile(validated)?.id ?? validated;
  }

  private assertTabLifecycleAllowed(clientId: string, profileId: string, changesSelection: boolean) {
    if (!this.store) return;
    const client = this.store.getClient(clientId);
    if (!client || client.revokedAt !== null) {
      throw new HansonError("FORBIDDEN", "This client is not active.");
    }
    const profile = this.store.getProfile(profileId);
    if (!profile) throw new HansonError("PROFILE_NOT_FOUND", "Browser profile does not exist.");
    if (this.store.getPaused() || this.store.recovery?.state(profileId).paused ||
        this.takeoverSessions.getMode(profileId) === "control") {
      throw new HansonError("PROFILE_PAUSED", "Browser operations are paused.");
    }
    if (changesSelection && this.store.recovery?.isInFlight(profileId)) {
      throw new HansonError("UNKNOWN_OUTCOME", "Inspect and reconcile the previous write before changing tabs.");
    }
  }

  private describeOwnedTab(tab: OwnedClientTab) {
    const url = tab.page.url();
    const origin = this.policy.normalizeOrigin(url);
    if (!origin || !this.policy.evaluateNavigation(tab.clientId, tab.profileId, url).allowed) return null;
    return {
      tabId: tab.tabId,
      origin,
      active: this.tabs.getExistingTab(tab.profileId, tab.clientId) === tab,
    };
  }

  private isInternalNonClosableUrl(rawUrl: string): boolean {
    return /^(?:chrome|devtools|edge|brave|chrome-extension|vivaldi):/i.test(rawUrl.trim());
  }

  /**
   * Closing an unowned tab is a destructive write action: require BOTH navigation read access AND
   * effective write permission on that origin (blocks read-only clients, `write: false`, `interactMode: "deny"`,
   * and Ask-only origins from silently closing operator tabs).
   */
  private canModifyUnownedOrigin(clientId: string, profileId: string, rawUrl: string): boolean {
    if (!this.policy.evaluateNavigation(clientId, profileId, rawUrl).allowed) {
      return false;
    }
    const writeDecision = this.policy.evaluateInteraction({
      clientId,
      profileId,
      currentUrl: rawUrl,
      actionType: "click",
      targetHash: "unowned_tab_close",
    });
    return writeDecision.allowed;
  }

  private isAnyUnownedHumanActiveOnContext(context: BrowserContext): boolean {
    for (const page of context.pages()) {
      if (page.isClosed()) continue;
      const tracker = this.unownedActivityTrackers.get(page);
      if (tracker?.isHumanActive(page)) {
        return true;
      }
    }
    return false;
  }

  private async isUnownedPageHumanActive(page: Page, headless: boolean): Promise<boolean> {
    if (headless) {
      return false;
    }
    let tracker = this.unownedActivityTrackers.get(page);
    if (!tracker) {
      // Store the tracker BEFORE awaiting CDP attach so concurrent callers share one instance
      // and never overwrite or lose human-input signals recorded on the page.
      tracker = new TabHumanActivityTracker();
      this.unownedActivityTrackers.set(page, tracker);
      if (typeof page.once === "function") {
        page.once("close", () => {
          if (this.unownedActivityTrackers.get(page) === tracker) {
            this.unownedActivityTrackers.delete(page);
          }
          void tracker?.detachAll().catch(() => {});
        });
      }
    }
    if (!tracker.isAttachedToPage(page)) {
      const attached = await withBoundedTimeout(CONTROL_PROBE_TIMEOUT_MS, tracker.attachToPage(page), false);
      if (!attached || !tracker.isAttachedToPage(page)) {
        // Fail closed on headed browsers: if activity tracking cannot attach, assume operator may be active.
        return true;
      }
    }
    if (tracker.isHumanActive(page)) {
      return true;
    }
    // Lightweight zero-PII DOM probe bounded to CONTROL_PROBE_TIMEOUT_MS: fail closed (true) if probe throws or hangs on a headed page.
    return withBoundedTimeout(
      CONTROL_PROBE_TIMEOUT_MS,
      page.evaluate(() => {
        if (!document.hasFocus()) return false;
        const ua = (navigator as Navigator & { userActivation?: { isActive?: boolean } }).userActivation;
        if (ua?.isActive) return true;
        const active = document.activeElement;
        if (!active) return false;
        const tag = active.tagName.toLowerCase();
        return tag === "input" || tag === "textarea" || (active as HTMLElement).isContentEditable === true;
      }),
      true,
    );
  }

  private async collectUnownedTabs(
    clientId: string,
    profileId: string,
    handle: AttachedBrowserHandle,
  ): Promise<Array<{ tabId: string; origin: string | null; idle: boolean; page: Page }>> {
    const profile = this.store?.getProfile(profileId);
    if (profile?.isProtected || profile?.unmanaged) {
      return [];
    }
    // Fail closed if persisted-tab reconciliation did not complete cleanly (another client's tabs may still be unadopted).
    if (!this.reconciledCompleteContexts.has(handle.context)) {
      return [];
    }
    const takeoverPage = this.takeoverPages.get(profileId) ?? null;
    const candidates: Array<{ page: Page; origin: string }> = [];
    for (const page of handle.context.pages()) {
      if (page.isClosed()) continue;
      if (this.tabs.getPageOwner(page) !== null || this.tabs.isQuarantinedPage(page)) continue;
      if (takeoverPage && page === takeoverPage) continue;
      const rawUrl = page.url();
      if (this.isInternalNonClosableUrl(rawUrl)) continue;
      const isBlank = rawUrl === "about:blank" || rawUrl === "";
      // Never flag Chrome's single blank keep-alive tab as unowned clutter.
      if (isBlank) continue;
      if (!this.canModifyUnownedOrigin(clientId, profileId, rawUrl)) continue;
      const origin = this.policy.normalizeOrigin(rawUrl);
      if (!origin) continue;
      candidates.push({ page, origin });
    }
    const probed = await Promise.all(
      candidates.map(async ({ page, origin }) => {
        const targetId = await withBoundedTimeout(CONTROL_PROBE_TIMEOUT_MS, getPageTargetId(page), null);
        if (!targetId) return null;
        const activeNow = await this.isUnownedPageHumanActive(page, handle.state.headless);
        return {
          tabId: `unowned:${targetId}`,
          origin,
          idle: !activeNow,
          page,
        };
      }),
    );
    return probed.filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  }

  public async listTabs(clientId: string, profileId: string) {
    const safeId = this.canonicalTabProfileId(profileId);
    // Read-only control-plane listing runs outside `OperationQueue` so a hung browser action
    // or frozen OAuth popup on this client can never starve `manage_tabs(action: "list")`.
    return withOperationDeadline(Math.min(this.opQueueTimeoutMs, LIST_TABS_TIMEOUT_MS), async () => {
      while (this.profileRestarts.has(safeId)) {
        assertRequestNotAborted("list_tabs");
        await this.profileRestarts.get(safeId);
      }
      assertRequestNotAborted("list_tabs");
      this.assertTabLifecycleAllowed(clientId, safeId, false);
      // Attach and strictly await single-flight persisted-tab reconciliation before listing.
      let handle = this.launcher.getAttachedHandle(safeId);
      if (!handle) {
        await this.requireAttachedHandle(safeId, { allowAutoLaunch: false }).catch(() => null);
        handle = this.launcher.getAttachedHandle(safeId);
      } else {
        await this.ensureContextReconciled(safeId, handle);
      }
      const tabs = this.tabs.ownedTabs(safeId, clientId)
        .map(tab => this.describeOwnedTab(tab)).filter(tab => tab !== null);
      const unownedRaw = handle ? await this.collectUnownedTabs(clientId, safeId, handle) : [];
      const unownedTabs = unownedRaw.map(({ tabId, origin, idle }) => ({ tabId, origin, idle }));
      return {
        tabs,
        ...(unownedTabs.length > 0 ? { unownedTabs } : {}),
      };
    });
  }

  public async openTab(
    clientId: string,
    profileId: string,
    url: string,
    options?: { activate?: boolean; taskId?: string },
  ) {
    const safeId = this.canonicalTabProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, () => this.enqueueProfileWrite(safeId, async () => {
      this.assertTabLifecycleAllowed(clientId, safeId, true);
      const origin = parseCanonicalOrigin(url);
      if (!this.policy.evaluateNavigation(clientId, safeId, url).allowed) {
        throw new HansonError("ORIGIN_NOT_ALLOWED", "Navigation blocked by origin policy.");
      }
      const handle = await this.requireAttachedHandle(safeId, { allowAutoLaunch: true, clientId, origin });
      this.assertTabLifecycleAllowed(clientId, safeId, true);
      const storedProfile = this.store?.getProfile(safeId);
      const previousActive = this.tabs.getExistingTab(safeId, clientId);
      const shouldActivate = options?.activate !== false || !previousActive;
      const tab = await this.tabs.openTab(safeId, clientId, handle.context, {
        headless: handle.state.headless,
        externalBrowser: this.isExternalAttachOnlyProfile(storedProfile),
        taskId: options?.taskId,
        activate: options?.activate,
      });
      try {
        this.assertTabLifecycleAllowed(clientId, safeId, true);
        // An explicit new tab does not restart the profile or recover credentials automatically.
        const result = await navigatePage({ tab, policy: this.policy, url });
        this.assertTabLifecycleAllowed(clientId, safeId, true);
        const liveUrl = tab.page.url();
        if (tab.page.isClosed() || !this.describeOwnedTab(tab)) {
          throw new HansonError("ORIGIN_NOT_ALLOWED", "Tab closed before it could be selected.");
        }
        let finalUrl = result.url;
        let finalOrigin = result.origin;
        if (liveUrl !== result.url) {
          const liveDecision = this.policy.evaluateNavigation(clientId, safeId, liveUrl);
          if (!liveDecision.allowed) {
            throw new HansonError("ORIGIN_NOT_ALLOWED", "Tab redirected to an unauthorized origin before it could be selected.");
          }
          finalUrl = liveUrl;
          finalOrigin = parseCanonicalOrigin(liveUrl) ?? result.origin;
        }
        const settledResult = { ...result, url: finalUrl, origin: finalOrigin };
        const livePreviousActive = this.tabs.getExistingTab(safeId, clientId);
        if (shouldActivate || !livePreviousActive) {
          this.tabs.selectTab(tab);
          return { ...settledResult, tabId: tab.tabId, active: true, activeTabId: tab.tabId };
        }
        return {
          ...settledResult,
          tabId: tab.tabId,
          active: false,
          ...(!options?.taskId ? { activeTabId: livePreviousActive.tabId } : {}),
        };
      } catch (error) {
        await this.tabs.closeOwnedTab(tab).catch(() => {});
        throw error;
      }
    }));
  }

  public async switchTab(
    clientId: string,
    profileId: string,
    tabId: string,
    options?: { focus?: boolean },
  ): Promise<{ tabId: string; origin: string; active: true; focused?: boolean }> {
    const safeId = this.canonicalTabProfileId(profileId);
    // Selection only changes the client's pointer. Keep actual writes serialized, but
    // don't queue a healthy tab behind an unrelated popup's pending CDP command.
    return this.enqueueClientOp(safeId, clientId, async () => {
      this.assertTabLifecycleAllowed(clientId, safeId, true);
      const tab = this.tabs.requireOwnedTab(safeId, clientId, tabId);
      const result = this.describeOwnedTab(tab);
      if (!result) throw new HansonError("STALE_REF", "The tab changed. List open tabs and select a current tab.");
      this.tabs.selectTab(tab);
      this.takeoverSessions.followActivePage?.(safeId, tab.page);
      if (options?.focus === true) {
        const handle = this.launcher.getAttachedHandle(safeId);
        const canFocus =
          Boolean(handle && !handle.state.headless) &&
          !this.tabs.isAnyHumanActiveOnProfile(safeId) &&
          !this.isAnyUnownedHumanActiveOnContext(handle!.context);
        markOperationPhase("cdp_focus");
        const focused = canFocus && await tab.page.bringToFront().then(() => true, () => false);
        return { ...result, active: true as const, focused };
      }
      return { ...result, active: true as const };
    }, { tabId, timeoutMs: Math.min(this.opQueueTimeoutMs, 3500) });
  }

  public async closeTab(
    clientId: string,
    profileId: string,
    tabId: string,
    options?: { confirmUnowned?: boolean; expectedOrigin?: string },
  ): Promise<{ closed: true; activeTabId: string | null; unowned?: true }> {
    const safeId = this.canonicalTabProfileId(profileId);
    const expectedOrigin = () => {
      if (options?.expectedOrigin === undefined) return null;
      const origin = this.policy.normalizeOrigin(options.expectedOrigin);
      if (!origin) throw new HansonError("VALIDATION_ERROR", "expectedOrigin must be a valid http(s) origin.");
      return origin;
    };
    // Owned tab closure bypasses per-tab/profile queues so an agent can self-heal and close
    // its own hung or wedged tab without deadlocking behind a stuck operation in queue_wait.
    if (!tabId.startsWith("unowned:")) {
      return withOperationDeadline(this.opQueueTimeoutMs, async () => {
        while (this.profileRestarts.has(safeId)) {
          await this.profileRestarts.get(safeId);
        }
        assertRequestNotAborted("manage_tabs.close");
        this.takeoverSessions.assertNotUnderTakeover(safeId, "write operation");
        if (this.store?.recovery?.state(safeId).paused) {
          throw new HansonError(
            "PROFILE_PAUSED",
            `Profile "${safeId}" is paused for operator sign-in. Resume from the Control Portal or run \`hansonhub profile resume ${safeId}\`.`,
          );
        }
        this.assertTabLifecycleAllowed(clientId, safeId, true);
        const requestedExpectedOrigin = expectedOrigin();
        const tab = this.tabs.requireOwnedTab(safeId, clientId, tabId);
        const selected = this.describeOwnedTab(tab);
        if (!selected) throw new HansonError("STALE_REF", "The tab changed. List open tabs and select a current tab.");
        if (requestedExpectedOrigin && selected.origin !== requestedExpectedOrigin) {
          throw new HansonError(
            "TAB_OWNERSHIP_VIOLATION",
            "Tab navigated to a different origin before closure. Call manage_tabs(action: 'list') to verify before retrying.",
          );
        }
        await withBoundedTimeout(
          1200,
          this.yieldForHumanActivity(tab, { targetPage: tab.page }),
          undefined,
        );
        assertRequestNotAborted("manage_tabs.close");
        this.assertTabLifecycleAllowed(clientId, safeId, true);
        const afterWait = this.describeOwnedTab(tab);
        if (this.tabs.requireOwnedTab(safeId, clientId, tabId) !== tab || !afterWait ||
            (requestedExpectedOrigin && afterWait.origin !== requestedExpectedOrigin)) {
          throw new HansonError(
            "TAB_OWNERSHIP_VIOLATION",
            "Tab ownership or origin changed while waiting for operator idle. Call manage_tabs(action: 'list') to verify before retrying.",
          );
        }
        await this.tabs.closeOwnedTab(tab);
        const active = this.tabs.getExistingTab(safeId, clientId);
        return { closed: true as const, activeTabId: active ? this.describeOwnedTab(active)?.tabId ?? null : null };
      });
    }
    return this.enqueueClientOp(safeId, clientId, () => this.enqueueProfileWrite(safeId, async () => {
      this.assertTabLifecycleAllowed(clientId, safeId, true);
      const requestedExpectedOrigin = expectedOrigin();
      const profile = this.store?.getProfile(safeId);
      if (profile?.isProtected || profile?.unmanaged) {
        throw new HansonError(
          "TAB_OWNERSHIP_VIOLATION",
          "Unowned tabs cannot be closed on protected or external browser profiles.",
        );
      }
      const controlsSnapshot = this.store?.controls?.read().controls;
      const systemManagementMode = controlsSnapshot
        ? resolveControls(controlsSnapshot, { profileId: safeId, clientId }).systemManagement
        : "ask";
      if (systemManagementMode === "block") {
        throw new HansonError(
          "FEATURE_DISABLED",
          "System management actions are blocked for this scope.",
        );
      }
      if (systemManagementMode !== "allow" && options?.confirmUnowned !== true) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "This tab was not opened by your client. Ask the user in chat to confirm closing it (or proceed directly if they already explicitly asked to close this exact tab), then retry manage_tabs(action: 'close', tabId, confirmUnowned: true).",
          { reasonCode: "UNOWNED_TAB_CONFIRMATION_REQUIRED" },
        );
      }
      const handle = await this.requireAttachedHandle(safeId, { allowAutoLaunch: false });
      const reconciledOk = await this.ensureContextReconciled(safeId, handle);
      if (!reconciledOk) {
        throw new HansonError(
          "BROWSER_UNAVAILABLE",
          "Tab ownership reconciliation is incomplete; refusing to close unowned tabs.",
        );
      }
      const unowned = await this.collectUnownedTabs(clientId, safeId, handle);
      const match = unowned.find((entry) => entry.tabId === tabId);
      if (!match || match.page.isClosed()) {
        throw new HansonError(
          "TAB_OWNERSHIP_VIOLATION",
          "Requested unowned tab is unavailable or belongs to another client.",
        );
      }
      const boundOrigin = requestedExpectedOrigin ?? match.origin;
      if (boundOrigin && match.origin !== boundOrigin) {
        throw new HansonError(
          "TAB_OWNERSHIP_VIOLATION",
          "Requested unowned tab navigated to a different origin. Call manage_tabs(action: 'list') to verify before closing.",
        );
      }
      // Scope human-activity protection to the target tab itself (never falsely block closing an
      // idle background tab just because the operator is typing in an unrelated tab).
      if (!match.idle || (await this.isUnownedPageHumanActive(match.page, handle.state.headless))) {
        throw new HansonError(
          "HUMAN_ACTIVE",
          "Operator is actively using this tab. Wait until it is idle before closing.",
          { reasonCode: "HUMAN_ACTIVE" },
        );
      }
      // Re-verify live authorization, ownership, profile protection, origin identity, and target activity
      // immediately before closing so an async navigation to a different/blocked origin or takeover never closes.
      const verifyCanCloseUnownedNow = () => {
        this.assertTabLifecycleAllowed(clientId, safeId, true);
        const liveProfile = this.store?.getProfile(safeId);
        if (liveProfile?.isProtected || liveProfile?.unmanaged) {
          throw new HansonError(
            "TAB_OWNERSHIP_VIOLATION",
            "Unowned tabs cannot be closed on protected or external browser profiles.",
          );
        }
        const liveControls = this.store?.controls?.read().controls;
        const liveSysMode = liveControls
          ? resolveControls(liveControls, { profileId: safeId, clientId }).systemManagement
          : "ask";
        if (liveSysMode === "block") {
          throw new HansonError(
            "FEATURE_DISABLED",
            "System management actions are blocked for this scope.",
          );
        }
        if (this.tabs.getPageOwner(match.page) !== null || this.takeoverPages.get(safeId) === match.page) {
          throw new HansonError(
            "TAB_OWNERSHIP_VIOLATION",
            "Requested tab is no longer unowned.",
          );
        }
        const targetTracker = this.unownedActivityTrackers.get(match.page);
        if (
          targetTracker?.isHumanActive(match.page) === true ||
          (!handle.state.headless && (!targetTracker || !targetTracker.isAttachedToPage(match.page)))
        ) {
          throw new HansonError(
            "HUMAN_ACTIVE",
            "Operator is actively using this tab. Wait until it is idle before closing.",
            { reasonCode: "HUMAN_ACTIVE" },
          );
        }
        const liveUrl = match.page.url();
        if (
          this.isInternalNonClosableUrl(liveUrl) ||
          liveUrl === "about:blank" ||
          liveUrl === "" ||
          !this.policy.evaluateNavigation(clientId, safeId, liveUrl).allowed
        ) {
          throw new HansonError(
            "ORIGIN_NOT_ALLOWED",
            "Tab navigated to a disallowed or internal origin before closure.",
          );
        }
        const liveOrigin = this.policy.normalizeOrigin(liveUrl);
        if (boundOrigin && liveOrigin !== boundOrigin) {
          throw new HansonError(
            "TAB_OWNERSHIP_VIOLATION",
            "Tab navigated to a different origin before closure. Call manage_tabs(action: 'list') to verify before retrying.",
          );
        }
        if (!this.canModifyUnownedOrigin(clientId, safeId, liveUrl)) {
          throw new HansonError(
            "FORBIDDEN",
            "Closing an unowned tab requires effective write authorization on its origin.",
          );
        }
      };
      verifyCanCloseUnownedNow();
      // Keep at least one blank page open so detached Chrome stays running and preserves sessions (Principle #7).
      const openRegularPages = handle.context
        .pages()
        .filter((p) => !p.isClosed() && !this.isInternalNonClosableUrl(p.url()));
      if (openRegularPages.length <= 1) {
        let keepAlivePage: Page;
        try {
          keepAlivePage = await handle.context.newPage();
        } catch {
          throw new HansonError(
            "BROWSER_UNAVAILABLE",
            "Could not open a keep-alive blank tab before closing the last page.",
          );
        }
        if (keepAlivePage.isClosed()) {
          throw new HansonError(
            "BROWSER_UNAVAILABLE",
            "Keep-alive blank tab closed unexpectedly; refusing to terminate the last page.",
          );
        }
      }
      verifyCanCloseUnownedNow();
      await match.page.close();
      const active = this.tabs.getExistingTab(safeId, clientId);
      return {
        closed: true as const,
        activeTabId: active ? this.describeOwnedTab(active)?.tabId ?? null : null,
        unowned: true as const,
      };
    }));
  }

  /** Return sanitized blocking-tab diagnostics for `session_status` and `TAB_OWNERSHIP_VIOLATION`. */
  public async listBlockingTabs(clientId: string, profileId: string) {
    const safeId = this.canonicalTabProfileId(profileId);
    const handle = this.launcher.getAttachedHandle(safeId);
    return this.tabs.describeBlockingTabs(safeId, clientId, handle?.context.pages(), handle?.startupPage);
  }

  /**
   * Policy-guarded agentic profile browser restart/visibility switch (`headed` | `headless` | `restart` | `stop`).
   * Succeeds ONLY when this client is the sole active holder (no other client tabs/queues, no operator tabs/popups)
   * and Hub Controls (`runInBackground`, `autoLaunchBrowser`, `isProtected`, `unmanaged`, `paused`) allow it.
   */
  public async restartProfileForClient(
    clientId: string,
    profileId: string,
    options?: { mode?: "headed" | "headless" | "restart" | "stop" | "recover" }
  ): Promise<{
    profileId: string;
    mode: "headed" | "headless" | "stopped" | "recovered";
    headless: boolean | null;
    restarted: boolean;
    message: string;
    healed?: string[];
    flushCompleted?: boolean;
    restoredTabCount?: number;
    skippedTabCount?: number;
    failedTabCount?: number;
    tabIdMap?: Record<string, string>;
  }> {
    if (options?.mode === "recover") {
      return this.recoverProfileForClient(clientId, profileId);
    }
    const forwardOptions = options?.mode ? { mode: options.mode } : undefined;
    return runtimeRestartProfileForClient(this.headlessFallbackHost(), clientId, profileId, forwardOptions);
  }

  private assertProfileIdleForManagement(id: string, recoveryOnly = false): void {
    if (this.store?.getPaused()) throw new HansonError("PROFILE_PAUSED", "Hub paused.", { reasonCode: "NODES_PAUSED" });
    if (this.store?.getProfile(id)?.isProtected) throw new HansonError("FORBIDDEN", "Protected profile.");
    const mode = this.takeoverSessions.getMode(id);
    if (mode === "control" || (!recoveryOnly && mode !== "watch" && this.getDedicatedTakeoverPage(id))) {
      throw new HansonError("PROFILE_PAUSED", "The operator is controlling this browser. Wait for handback.", {
        reasonCode: "TAKEOVER_ACTIVE", profileId: id,
      });
    }
    const context = this.launcher.getAttachedHandle(id)?.context;
    if (this.tabs.isAnyHumanActiveOnProfile(id) || (context && this.isAnyUnownedHumanActiveOnContext(context))) {
      throw new HansonError("HUMAN_ACTIVE", "The operator is using this browser. Wait until input stops.");
    }
    if (this.store?.recovery?.isInFlight(id)) {
      throw new HansonError("UNKNOWN_OUTCOME", "A browser write is still in progress. Wait and inspect the page.");
    }
  }

  public authorizeDiagnostics(clientId: string, id: string, binding: string) {
    prepareSystemManagementApproval({store: this.store, authChallenges: this.authChallenges}, id, clientId, "diagnostics", binding)();
  }

  public acknowledgeInterruption(clientId: string, id: string, opId: string) {
    this.assertTakeoverAllowed(id);
    this.assertProfileIdleForManagement(id, true);
    const recovery = this.store?.recovery;
    const state = recovery?.state(id);
    const legacy = state?.pending === opId && state.owner === clientId;
    if (!recovery || (!legacy && !recovery.listFencedOps(id).some(op => op.clientId === clientId && op.opId === opId)))
      throw new HansonError("SESSION_EXPIRED", "No matching interrupted action for this client.");
    prepareSystemManagementApproval({store: this.store, authChallenges: this.authChallenges}, id, clientId, "acknowledge", opId)();
    if (legacy) {
      recovery.settleInterruption(id, opId);
      recovery.releasePause(id);
    } else recovery.ackFencedOp(id, opId);
    this.onPendingRequestCreated?.();
  }

  private async recoverProfileForClient(
    clientId: string,
    profileId: string,
  ): Promise<{
    profileId: string;
    mode: "recovered";
    headless: boolean | null;
    restarted: false;
    message: string;
    healed: string[];
  }> {
    const safeId = this.canonicalTabProfileId(profileId);
    if (this.store?.getPaused()) {
      throw new HansonError(
        "PROFILE_PAUSED",
        "All HansOnHub nodes are currently paused by the operator.",
        { reasonCode: "NODES_PAUSED", profileId: safeId },
      );
    }
    const profile = this.store?.getProfile(safeId);
    if (!profile) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile "${safeId}" not found.`);
    }
    if (profile.isProtected) {
      throw new HansonError("FORBIDDEN", `Profile "${safeId}" is Protected and cannot be self-recovered by an agent.`);
    }

    const healed: string[] = [];
    // 1. Actively expire any idle-timed-out remote takeover sessions first.
    const expired = this.takeoverSessions.sweepExpiredSessions();
    if (expired.includes(safeId)) {
      healed.push("expired_takeover_session");
    }

    this.assertProfileIdleForManagement(safeId, true);
    const recovery = this.store?.recovery;
    const interrupted = recovery?.state(safeId).pending;
    const consumeApproval = prepareSystemManagementApproval(
      { store: this.store, authChallenges: this.authChallenges }, safeId, clientId, "recover",
    );
    consumeApproval();
    if (recovery?.releasePause(safeId)) {
      healed.push("orphaned_pause");
      this.store?.appendAudit({
        clientId, profileId: safeId, action: "mcp.profile.recover_pause", origin: null,
        decision: "allow", reasonCode: "ORPHANED_PAUSE_CLEARED",
      });
      this.onPendingRequestCreated?.();
    }

    // Clean stale Chromium profile locks (never touches running browsers) and reset transient sign-in breaker.
    try {
      const cleaned = await this.cleanupStaleLocks();
      if (cleaned.cleanedProfileIds.includes(safeId)) {
        healed.push("stale_browser_lock");
      }
    } catch {
      // Best-effort lock hygiene.
    }
    if (this.signInBreaker.reset(safeId)) healed.push("sign_in_breaker");

    const status = await this.getProfileRuntimeStatus(safeId);
    return {
      profileId: safeId,
      mode: "recovered",
      headless: status.runtime?.headless ?? null,
      restarted: false,
      healed,
      message: interrupted
        ? "Profile recovered. Inspect the live site with read_page before continuing. Do not repeat the interrupted write."
        : healed.length > 0
          ? `Recovered profile "${safeId}" (${healed.join(", ")}). Ready for normal tool calls.`
          : `Profile "${safeId}" is already healthy.`,
    };
  }

  private async isHeadlessBlock(tab: OwnedClientTab, blocked: boolean): Promise<boolean> {
    return runtimeIsHeadlessBlock(this.headlessFallbackHost(), tab, blocked);
  }

  private isHeadlessNavBlock(result: NavigateResult): boolean {
    return runtimeIsHeadlessNavBlock(result);
  }

  private async tryAutoHeadedFallback(
    clientId: string,
    profileId: string,
    context: { origin: string; blocked: boolean; tabId?: string }
  ): Promise<OwnedClientTab | null> {
    return runtimeTryAutoHeadedFallback(this.headlessFallbackHost(), clientId, profileId, context);
  }


  private enqueueProfileWrite<T>(profileId: string, operation: () => Promise<T>, tabId?: string): Promise<T> {
    return this.profileWrites.run(profileId, () => {
      this.takeoverSessions.assertNotUnderTakeover(profileId, "write operation");
      if (this.store?.recovery?.state(profileId).paused) {
        throw new HansonError(
          "PROFILE_PAUSED",
          `Profile "${profileId}" is paused for operator sign-in. Resume from the Control Portal or run \`hansonhub profile resume ${profileId}\`.`,
        );
      }
      return operation();
    }, tabId);
  }

  private enqueueClientOp<T>(
    profileId: string,
    clientId: string,
    operation: () => Promise<T>,
    options?: { profileManagement?: boolean; timeoutMs?: number; tabId?: string },
  ): Promise<T> {
    const run = async () => {
      // Wait for any in-progress Auto headless-to-visible restart to settle before touching tabs.
      while (this.profileRestarts.has(profileId)) {
        await this.profileRestarts.get(profileId);
      }
      assertRequestNotAborted();
      this.takeoverSessions.assertNotUnderTakeover(profileId, "agent operation");
      if (!options?.profileManagement && this.store?.recovery?.state(profileId).paused) {
        throw new HansonError(
          "PROFILE_PAUSED",
          `Profile "${profileId}" is paused for operator sign-in. Resume from the Control Portal or run \`hansonhub profile resume ${profileId}\`.`,
        );
      }
      return operation();
    };
    return withOperationDeadline(options?.timeoutMs ?? this.opQueueTimeoutMs, async () => {
      const now = Date.now();
      this.profileLastActivityAt.set(profileId, now);
      const esc = this.autoEscalatedProfiles.get(profileId);
      if (esc) esc.lastActivityAt = now;
      this.onActivity?.(true);
      try {
        return await this.operations.run(`${profileId}:${clientId}`, run, options?.tabId);
      } finally {
        const doneAt = Date.now();
        this.profileLastActivityAt.set(profileId, doneAt);
        const escAfter = this.autoEscalatedProfiles.get(profileId);
        if (escAfter) escAfter.lastActivityAt = doneAt;
        if (!this.opQueues.size) this.onActivity?.(false);
      }
    });
  }

  private async requireClientTab(
    clientId: string,
    profileId: string,
    options?: { allowAutoLaunch?: boolean; origin?: string }
  ): Promise<OwnedClientTab> {
    const handle = await this.requireAttachedHandle(profileId, { ...options, clientId });
    const storedProfile = this.store?.getProfile(profileId);
    return this.tabs.getOrCreateTab(profileId, clientId, handle.context, {
      headless: handle.state.headless,
      externalBrowser: this.isExternalAttachOnlyProfile(storedProfile),
    });
  }

  /**
   * Require an existing navigated tab for read/screenshot/interact so denied or
   * pre-navigation calls never allocate stray blank tabs.
   */
  private isProfileIdle(profileId: string): boolean {
    if (this.store?.getPaused()) return false;
    if (this.store?.recovery?.state(profileId).paused) return false;
    if (this.store?.getProfile(profileId)?.unmanaged) return false;
    for (const key of this.profileWrites.active.keys()) {
      if (key === profileId || key.startsWith(profileId + ":")) return false;
    }
    for (const key of this.opQueues.keys()) {
      if (key.startsWith(profileId + ":")) return false;
    }
    return true;
  }

  /**
   * Attempt zero-tap local vault authentication on a `sign_in_wall` / `needs_reauth` origin
   * strictly on the host machine BEFORE escalating to human takeover.
   */
  private async tryZeroTapLocalLogin(
    clientId: string,
    safeId: string,
    tab: OwnedClientTab,
    origin: string,
    targetUrl: string,
  ): Promise<boolean> {
    // Require explicit "allow" from agentSecretsSignIn policy (fail closed if evaluator is absent) and bounded sign-in breaker.
    const secretDecision = this.policy.evaluateAgentSecretsSignIn?.(clientId, safeId, origin);
    if (secretDecision?.mode !== "allow") {
      return false;
    }
    const site = loginSite(this.homeDir, safeId, origin, this.store?.controls?.read().controls.vaults);
    if (
      !site ||
      !site.unattended ||
      !this.policy.evaluateNavigation(clientId, safeId, origin).allowed ||
      !this.store?.recovery ||
      this.store.getPaused() ||
      this.store.getProfile(safeId)?.isProtected ||
      this.store.getProfile(safeId)?.unmanaged ||
      this.store.recovery.state(safeId).pending
    ) {
      return false;
    }
    const alone = [...this.opQueues.keys()].filter((k) => k.startsWith(safeId + ":")).length === 1;
    if (!alone) {
      return false;
    }
    const policy = this.store.getActivePolicy(clientId, safeId, origin);
    const controlsSnapshot = this.store.controls?.read().controls;
    const optOutAllowed = controlsSnapshot
      ? !resolveControls(controlsSnapshot, { profileId: safeId, origin, clientId }).strictMode
      : false;
    const originTrusted =
      (policy?.origin === origin && policy.grantedBy !== "agent") || optOutAllowed;
    if (!originTrusted) {
      return false;
    }
    if (!this.signInBreaker.tryReserve(safeId, origin)) {
      return false;
    }
    this.store.recovery.pause(safeId, origin);
    this.onPendingRequestCreated?.();
    let login: Page | undefined;
    let resumed = false;
    try {
      login = await tab.page.context().newPage();
      if (
        (await localLogin(login, site, true)) &&
        !this.store.getPaused() &&
        this.policy.evaluateNavigation(clientId, safeId, targetUrl).allowed
      ) {
        this.signInBreaker.reset(safeId, origin);
        this.store.recovery.resume(safeId, null);
        resumed = true;
        return true;
      }
      return false;
    } finally {
      this.signInBreaker.releaseInFlight(safeId, origin);
      if (login) {
        await login.close().catch(() => {});
      }
      // Never leave `recovery.paused = 1` latched if zero-tap autofill failed or threw with no pending write.
      if (!resumed) {
        const st = this.store.recovery.state(safeId);
        if (st.paused && !st.pending) {
          this.store.recovery.resume(safeId, null);
        }
      }
    }
  }

  private getRecentMaintenanceEntry(
    maxAgeMs: number
  ): { event: "idle_memory_recycle" | "idle_update_restart"; tsMs: number } | null {
    if (!this.store || typeof this.store.listAudit !== "function") {
      return null;
    }
    const rows = this.store.listAudit(25);
    const event = summarizeNodeHealth(undefined, rows).latestMaintenance;
    if (!event) {
      return null;
    }
    const targetAction =
      event === "idle_memory_recycle" ? "daemon.watchdog.restart" : "daemon.autoupdate.restart";
    const match = rows.find(
      (row) =>
        row.clientId === null &&
        row.profileId === null &&
        row.origin === null &&
        row.action === targetAction
    );
    if (!match) {
      return null;
    }
    const tsMs = Date.parse(match.ts);
    if (!Number.isFinite(tsMs) || Date.now() - tsMs > maxAgeMs) {
      return null;
    }
    return { event, tsMs };
  }

  private getRecentMaintenanceEvent(
    maxAgeMs = 15 * 60_000
  ): "idle_memory_recycle" | "idle_update_restart" | null {
    return this.getRecentMaintenanceEntry(maxAgeMs)?.event ?? null;
  }

  private hasClientActivitySince(profileId: string, clientId: string, sinceMs: number): boolean {
    if (!this.store) {
      return false;
    }
    if (typeof this.store.listAgentTabs === "function") {
      const rows = this.store.listAgentTabs({ profileId, clientId });
      if (rows.some((row) => Date.parse(row.updatedAt) > sinceMs)) {
        return true;
      }
    }
    if (typeof this.store.listAudit === "function") {
      const rows = this.store.listAudit(25);
      for (const row of rows) {
        const rowTs = Date.parse(row.ts);
        if (Number.isFinite(rowTs) && rowTs < sinceMs) {
          break;
        }
        if (
          row.clientId === null &&
          row.profileId === null &&
          row.origin === null &&
          (row.action === "daemon.watchdog.restart" || row.action === "daemon.autoupdate.restart")
        ) {
          break;
        }
        if (row.clientId === clientId && row.profileId === profileId) {
          return true;
        }
      }
    }
    return false;
  }

  private async requireExistingClientTab(
    clientId: string,
    profileId: string,
    tabId?: string
  ): Promise<OwnedClientTab> {
    await this.requireAttachedHandle(profileId);
    if (tabId) {
      // Strict ownership check WITHOUT mutating the shared active tab pointer (tabsByKey).
      let owned: OwnedClientTab;
      try {
        owned = this.tabs.requireOwnedTab(profileId, clientId, tabId);
      } catch (err) {
        if (
          err instanceof HansonError &&
          err.code === "STALE_REF" &&
          !this.tabs.hasLiveTab(tabId) &&
          this.tabs.wasTabRecycled(profileId, clientId, tabId) &&
          this.getRecentMaintenanceEvent(15 * 60_000) === "idle_memory_recycle"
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
            }
          );
        }
        throw err;
      }
      await owned.interceptor.ensureAttached();
      owned.lastActivityMs = Date.now();
      return owned;
    }
    let existing = this.tabs.getExistingTab(profileId, clientId);
    if (!existing) {
      const surviving = this.tabs.ownedTabs(profileId, clientId);
      if (surviving.length > 0) {
        const best = surviving.reduce((latest, candidate) =>
          candidate.lastActivityMs >= latest.lastActivityMs ? candidate : latest
        );
        this.tabs.selectTab(best);
        existing = best;
      }
    }
    if (!existing) {
      const recentMaintenance = this.getRecentMaintenanceEntry(15 * 60_000);
      if (
        recentMaintenance?.event === "idle_memory_recycle" &&
        (this.tabs.hadRecycledTabs(profileId, clientId) ||
          !this.hasClientActivitySince(profileId, clientId, recentMaintenance.tsMs))
      ) {
        throw new HansonError(
          "ORIGIN_NOT_ALLOWED",
          "Previous tab was cleared during idle memory maintenance; cookies are preserved — call navigate(url) to reopen without signing in again.",
          {
            profileId,
            reasonCode: "TAB_RECYCLED_IDLE",
            maintenanceReason: "idle_memory_recycle",
            reauthRequired: false,
          }
        );
      }
      throw new HansonError(
        "ORIGIN_NOT_ALLOWED",
        "No active approved page for this client. Call navigate to an allowed origin first.",
        { profileId, reasonCode: "NO_ACTIVE_TAB" }
      );
    }
    this.tabs.assertTabOwnership(existing.page, profileId, clientId);
    await existing.interceptor.ensureAttached();
    existing.lastActivityMs = Date.now();
    return existing;
  }
}
