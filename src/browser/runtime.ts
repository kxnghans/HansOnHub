import path from "node:path";
import type { BrowserContext, Page } from "playwright-core";
import {
  assertSafeProfileId,
  formatVisibilityNoticeMessage,
  HansonError,
  type AgentAuthBlockerPayload,
  type ApprovalReviewScreenshotResult,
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
  type SessionStatusResult,
  type SetViewportOptions,
  type SetViewportResult,
  type VisibilityNotice,
  type VisibilityNoticeStage,
} from "../contracts";
import { ChallengeE2eeBox } from "../crypto/challenge-e2ee";
import { assertRequestNotAborted } from "../core/recovery";
import { discoverBrowser as discoverLocalBrowser } from "./discovery";
import { cancelDownloads, hasActiveDownloadJobs } from "./download-jobs";
import { resolveEffectiveFilePolicy } from "./file-policy";
import type { TabHumanActivityTracker } from "./human-activity";
import { BlockedOriginTracker } from "./interceptor";
import { getPageTargetId, ProfileBrowserLauncher, type AttachedBrowserHandle } from "./launcher";
import { SignInChallengeRegistry, SignInCircuitBreaker } from "./local-login";
import { InteractionPacer, resolvePaceMinIntervalMs } from "./pacing";
import { buildSafeAgentActionLabel } from "./page/agent-visual-overlay";
import type { GracefulShutdownResult } from "./profile-supervisor";
import { SessionKeepAlive } from "./session-keepalive";
import { ClientTabManager, type OwnedClientTab } from "./tab-manager";
import {
  TakeoverSessionManager,
  type TakeoverBandwidthProfile,
  type TakeoverFrameQueryOptions,
  type TakeoverFrameSnapshot,
  type TakeoverInputEvent,
  type TakeoverMode,
  type TakeoverModeSwitchResult,
  type TakeoverResumeResult,
  type TakeoverStreamOptions,
  type TakeoverUnchangedFrame,
} from "./takeover-session";
import type { TakeoverVaultRequest } from "./takeover-vault";
import type { ResolvedVaultBinding } from "./vault/bindings";
import {
  listTakeoverHandoffs,
  runtimeClearTakeoverHandoff,
} from "./runtime/auth-challenges";
import {
  createHeadlessFallbackHost,
  createVaultChallengesHost,
  createVaultSignInHost,
} from "./runtime/host-adapters";
import {
  prepareSystemManagementApproval,
  runtimeAutoPromoteVisible,
  runtimeRestartProfileForClient,
  runtimeTryAutoHeadedFallback,
} from "./runtime/headless-fallback";
import { classifyVisibilityEvidence } from "./runtime/headless-fallback/detection";
import { buildVisibilityRecovery } from "./runtime/headless-fallback/recovery";
import {
  runtimeAcknowledgeInterruption,
  runtimeRecoverProfileForClient,
  runtimeSweepAutoStepDown,
  runtimeSweepIdleBrowsers,
} from "./runtime/idle-maintenance";
import { OperationQueue, withOperationDeadline } from "./runtime/operation-queue";
import { runtimeEmitAgentVisualAction, runtimeInteract } from "./runtime/page-interactions";
import {
  runtimeCaptureApprovalReviewScreenshot,
  runtimeInspectPage,
  runtimeNavigate,
  runtimeReadPage,
  runtimeScreenshot,
  runtimeSessionStatus,
  runtimeSetViewport,
} from "./runtime/page-operations";
import {
  isExternalAttachOnlyProfile,
  runtimeAttachProfile,
  runtimeClearOriginStorage,
  runtimeDetachProfile,
  runtimeEnsureContextReconciled,
  runtimeGetProfileRuntimeStatus,
  runtimeLaunchProfile,
  runtimeListActiveProfileIds,
  runtimeRequireAttachedHandle,
  runtimeStopProfileBrowserDetailed,
} from "./runtime/profile-lifecycle";
import {
  runtimeCloseTab,
  runtimeListTabs,
  runtimeOpenTab,
  runtimeRequireExistingClientTab,
  runtimeSwitchTab,
} from "./runtime/tab-operations";
import {
  runtimeAutofill,
  runtimeTakeoverVault,
  runtimeTryZeroTapLocalLogin,
  runtimeVerifyVaultLogin,
} from "./runtime/takeover-autofill";
import {
  releaseStaleRemoteTakeoverPause,
  runtimeAssertTakeoverAllowed,
  runtimeGetTakeoverFrame,
  runtimeResumeAfterTakeover,
  runtimeResumeProfile,
  runtimeRevokeDisallowedTakeoverSessions,
  runtimeSendTakeoverInput,
  runtimeSetTakeoverMode,
  runtimeStartTakeoverStream,
  runtimeStopTakeoverStream,
  runtimeSubscribeTakeoverFrames,
  runtimeTakeOver,
} from "./runtime/takeover-control";
import type {
  AutoEscalatedProfileEntry,
  DetachedWatchCacheEntry,
  ObservedPageAuthFacts,
  PendingBreakerReset,
  PlaywrightBrowserRuntimeOptions,
  RuntimeContext,
} from "./runtime/types";
import type {
  RequestFormInputField,
  RequestVerificationInput,
} from "@hansonhub/contracts/agent-secrets";
import { isUnownedPageHumanActive } from "./runtime/unowned-tabs";
import { CompleteFormHandoffManager } from "./runtime/form-handoff";
import {
  runtimeFillPaymentMethod,
  runtimeInsertVaultSecret,
  runtimeListAuthChallenges,
  runtimeRequestFormInput,
  runtimeRequestVerification,
  runtimeRespondAuthChallenge,
  runtimeSubmitAuthOtp,
  type ExtendedChallengeResponsePayload,
} from "./runtime/vault-challenges";
import { runtimeSignInWithVault } from "./runtime/vault-sign-in";
import {
  runtimeCloseActiveSession,
  runtimeGetProfileRuntimeState,
  runtimeGetWatchStatus,
  runtimeRecordPageAuth,
} from "./runtime/watch-status";

export type { PlaywrightBrowserRuntimeOptions };

const DEFAULT_OP_QUEUE_TIMEOUT_MS = 20_000;
const DEFAULT_AUTO_STEP_DOWN_IDLE_MS = 5 * 60_000;
const DEFAULT_IDLE_BROWSER_SHUTDOWN_MS = 30 * 60_000;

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
  private readonly formHandoffs = new CompleteFormHandoffManager();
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
  private readonly autoEscalatedProfiles = new Map<string, AutoEscalatedProfileEntry>();
  private autoStepDownTimer: ReturnType<typeof setInterval> | null = null;
  private onPendingRequestCreated?: () => void;
  private onVisibilityNotice?: (notice: VisibilityNotice) => void;
  private readonly visibilityNotices: Array<{ notice: VisibilityNotice; ts: number }> = [];
  private get takeoverPages() { return this.takeoverSessions.profiles.pages; }
  // Cached local loopback CDP `/json/list` metadata for running detached profiles so active-session
  // favicons and tab counts appear immediately on daemon boot without waiting for a first tap or attach.
  private readonly detachedWatchCache = new Map<string, DetachedWatchCacheEntry>();
  private readonly detachedWatchInFlight = new Set<string>();
  private get takeoverTargets() { return this.takeoverSessions.profiles.targets; }
  private readonly profileRestarts = new Map<string, Promise<void>>();
  onActivity?: (active: boolean) => void;
  private readonly operations = new OperationQueue();
  private readonly opQueues = this.operations.active;
  private readonly profileWrites = new OperationQueue();
  private readonly watchedChallengePages = new WeakSet<Page>();
  private readonly reconciliationPromises = new WeakMap<BrowserContext, Promise<boolean>>();
  private readonly reconciledCompleteContexts = new WeakSet<BrowserContext>();
  private readonly unownedActivityTrackers = new WeakMap<Page, TabHumanActivityTracker>();
  private readonly pendingBreakerResets = new WeakMap<Page, PendingBreakerReset[]>();
  private readonly pageAuthFacts = new WeakMap<Page, ObservedPageAuthFacts>();
  private readonly sessionPageIds = new WeakMap<Page, string>();
  private readonly ctx: RuntimeContext;

  public setPendingRequestHandler(handler: (() => void) | undefined): void {
    this.onPendingRequestCreated = handler;
  }

  public setVisibilityNoticeHandler(handler: ((notice: VisibilityNotice) => void) | undefined): void {
    this.onVisibilityNotice = handler;
  }

  public getVisibilityNotices(): VisibilityNotice[] {
    const cutoff = Date.now() - 2 * 60_000;
    while (this.visibilityNotices.length > 0 && this.visibilityNotices[0]!.ts < cutoff) {
      this.visibilityNotices.shift();
    }
    return this.visibilityNotices.map((entry) => entry.notice);
  }

  private emitVisibilityNotice(profileId: string, stage: VisibilityNoticeStage): void {
    const profileLabel = this.store?.getProfile(profileId)?.name ?? profileId;
    const now = Date.now();
    const notice: VisibilityNotice = {
      id: `${profileId}:${stage}:${now}`,
      profileId,
      profileLabel,
      stage,
      message: formatVisibilityNoticeMessage(profileLabel, stage),
      createdAt: new Date(now).toISOString(),
    };
    const cutoff = now - 2 * 60_000;
    while (this.visibilityNotices.length > 0 && this.visibilityNotices[0]!.ts < cutoff) {
      this.visibilityNotices.shift();
    }
    this.visibilityNotices.push({ notice, ts: now });
    while (this.visibilityNotices.length > 5) {
      this.visibilityNotices.shift();
    }
    this.onVisibilityNotice?.(notice);
  }

  constructor(options: PlaywrightBrowserRuntimeOptions) {
    this.homeDir = path.resolve(options.homeDir);
    this.policy = options.policy;
    this.store = options.store;
    this.opQueueTimeoutMs = options.opQueueTimeoutMs ?? DEFAULT_OP_QUEUE_TIMEOUT_MS;
    this.autoStepDownIdleMs = Math.max(1_000, options.autoStepDownIdleMs ?? DEFAULT_AUTO_STEP_DOWN_IDLE_MS);
    this.idleBrowserShutdownMs =
      options.idleBrowserShutdownMs === 0 ? 0 : Math.max(1_000, options.idleBrowserShutdownMs ?? DEFAULT_IDLE_BROWSER_SHUTDOWN_MS);
    this.onPendingRequestCreated = options.onPendingRequestCreated;
    this.ctx = this.buildContext();
    this.takeoverSessions = new TakeoverSessionManager({
      onPageSwitched: (profileId, page) => {
        this.takeoverPages.set(profileId, page, this.takeoverPages.borrowed(profileId));
      },
      onSessionExpired: ({ profileId, mode }) => {
        this.store?.appendAudit({
          profileId, action: "takeover.session.expired", decision: "allow", reasonCode: "IDLE_TIMEOUT",
          origin: this.store?.recovery?.state(profileId).origin ?? null,
        });
        releaseStaleRemoteTakeoverPause(this.ctx, profileId, mode, true);
      },
      onSessionClosed: (profileId, mode) => {
        releaseStaleRemoteTakeoverPause(this.ctx, profileId, mode, false);
      },
    });
    this.store?.controls?.subscribe(() =>
      cancelDownloads(
        (owner) =>
          owner.homeDir === this.homeDir &&
          (!resolveEffectiveFilePolicy({ store: this.store, profileId: owner.profileId, clientId: owner.clientId, origin: owner.origin }).enabled ||
            this.store?.getClient(owner.clientId)?.revokedAt !== null ||
            this.store?.getPaused() === true ||
            this.store?.recovery?.state(owner.profileId).paused === true ||
            !this.policy.evaluateNavigation(owner.clientId, owner.profileId, owner.origin).allowed),
      ),
    );
    this.launcher = new ProfileBrowserLauncher(this.homeDir);
    this.blockedOrigins = new BlockedOriginTracker({ store: this.store });
    this.pacer =
      options.pacer ?? new InteractionPacer({ minIntervalMs: options.paceMinIntervalMs ?? resolvePaceMinIntervalMs(process.env) });
    this.tabs = new ClientTabManager(this.policy, this.blockedOrigins, this.store);
    this.keepAlive = new SessionKeepAlive({
      isProfileIdle: (profileId) => this.isProfileIdle(profileId),
      getAttachedContext: (profileId) => this.launcher.getAttachedHandle(profileId)?.context ?? null,
    });
    this.keepAlive.start();
    const stepDownCheckMs = Math.min(60_000, Math.max(1_000, Math.floor(this.autoStepDownIdleMs / 2)));
    this.autoStepDownTimer = setInterval(() => {
      this.takeoverSessions.sweepExpiredSessions();
      if (this.autoEscalatedProfiles.size > 0) void this.sweepAutoStepDown().catch(() => {});
      void this.sweepIdleBrowsers().catch(() => {});
    }, stepDownCheckMs);
    this.autoStepDownTimer.unref?.();
    // Pre-warm ephemeral RSA-OAEP public key so OTP challenges advertise E2EE immediately.
    void this.challengeE2ee.getPublicKeyJwk().then((jwk) => { this.challengeE2eePublicJwk = jwk; }).catch(() => {});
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

  private buildContext(): RuntimeContext {
    // Dynamic getters preserve test monkeypatch seams (`runtime.launcher`, `runtime.tabs`,
    // `runtime.opQueueTimeoutMs`, `runtime.takeoverSessions`, `runtime.reconciledCompleteContexts`, `runtime.opQueues`).
    const runtime = () => this;
    return {
      homeDir: this.homeDir,
      policy: this.policy,
      get store() { return runtime().store; },
      get launcher() { return runtime().launcher; },
      get tabs() { return runtime().tabs; },
      get pacer() { return runtime().pacer; },
      get keepAlive() { return runtime().keepAlive; },
      authChallenges: this.authChallenges,
      signInBreaker: this.signInBreaker,
      challengeE2ee: this.challengeE2ee,
      get takeoverSessions() { return runtime().takeoverSessions; },
      get opQueueTimeoutMs() { return runtime().opQueueTimeoutMs; },
      autoStepDownIdleMs: this.autoStepDownIdleMs,
      idleBrowserShutdownMs: this.idleBrowserShutdownMs,
      get opQueues() { return runtime().opQueues; },
      profileRestarts: this.profileRestarts,
      launchingRoots: this.launchingRoots,
      fallbackNotified: this.fallbackNotified,
      autoEscalatedProfiles: this.autoEscalatedProfiles,
      profileLastActivityAt: this.profileLastActivityAt,
      detachedWatchCache: this.detachedWatchCache,
      detachedWatchInFlight: this.detachedWatchInFlight,
      watchedChallengePages: this.watchedChallengePages,
      reconciliationPromises: this.reconciliationPromises,
      get reconciledCompleteContexts() { return runtime().reconciledCompleteContexts; },
      unownedActivityTrackers: this.unownedActivityTrackers,
      pendingBreakerResets: this.pendingBreakerResets,
      pageAuthFacts: this.pageAuthFacts,
      sessionPageIds: this.sessionPageIds,
      onPendingRequestCreated: () => this.onPendingRequestCreated?.(),
      emitVisibilityNotice: (profileId, stage) => this.emitVisibilityNotice(profileId, stage),
      canonicalTabProfileId: (id) => this.canonicalTabProfileId(id),
      getDedicatedTakeoverPage: (id) => this.getDedicatedTakeoverPage(id),
      isProfileIdle: (id) => this.isProfileIdle(id),
      hasActiveBackgroundWork: () => this.hasActiveBackgroundWork(),
      attachProfile: (id) => this.attachProfile(id),
      launchProfile: (id, opts) => this.launchProfile(id, opts),
      stopProfileBrowser: (id) => this.stopProfileBrowser(id),
      stopProfileBrowserDetailed: (id, opts) => this.stopProfileBrowserDetailed(id, opts),
      getProfileRuntimeStatus: (id) => this.getProfileRuntimeStatus(id),
      ensureContextReconciled: (id, handle) => this.ensureContextReconciled(id, handle),
      enqueueClientOp: (profileId, clientId, op, opts) => this.enqueueClientOp(profileId, clientId, op, opts),
      enqueueProfileWrite: (profileId, op, tabId) => this.enqueueProfileWrite(profileId, op, tabId),
      requireClientTab: (clientId, profileId, opts) => this.requireClientTab(clientId, profileId, opts),
      requireExistingClientTab: (clientId, profileId, tabId) => this.requireExistingClientTab(clientId, profileId, tabId),
      clearTakeoverHandoff: (id, scope) => this.clearTakeoverHandoff(id, scope),
      tryZeroTapLocalLogin: (clientId, safeId, tab, origin, url) => this.tryZeroTapLocalLogin(clientId, safeId, tab, origin, url),
      classifyVisibility: (page, hints) => classifyVisibilityEvidence(page, hints),
      autoPromoteVisible: (clientId, profileId, c) => runtimeAutoPromoteVisible(this.headlessFallbackHost(), clientId, profileId, c),
      visibilityRecovery: (clientId, profileId, input) => buildVisibilityRecovery(this.headlessFallbackHost(), clientId, profileId, input),
      tryAutoHeadedFallback: (clientId, profileId, c) => this.tryAutoHeadedFallback(clientId, profileId, c),
      assertTakeoverAllowed: (id) => runtimeAssertTakeoverAllowed(this.ctx, id),
      recordPageAuth: (page, res, matched) => runtimeRecordPageAuth(this.ctx, page, res, matched),
    };
  }

  private vaultSignInHost() {
    return createVaultSignInHost(this.ctx, () => this.headlessFallbackHost());
  }

  private vaultChallengesHost() {
    return {
      ...createVaultChallengesHost(this.ctx, () => this.challengeE2eePublicJwk, (value) => { this.challengeE2eePublicJwk = value; }),
      formHandoffs: this.formHandoffs,
    };
  }

  private headlessFallbackHost() {
    return createHeadlessFallbackHost(this.ctx, () => Object.prototype.hasOwnProperty.call(this, "stopProfileBrowser"));
  }
  private tryAutoHeadedFallback(clientId: string, profileId: string, context: { origin: string; blocked: boolean; tabId?: string }): Promise<OwnedClientTab | null> {
    return runtimeTryAutoHeadedFallback(this.headlessFallbackHost(), clientId, profileId, context);
  }
  private isUnownedPageHumanActive(page: Page, isHeadless: boolean): Promise<boolean> {
    return isUnownedPageHumanActive(this.ctx, page, isHeadless);
  }

  // --- Takeover & live streaming ---
  public takeOver(
    id: string, confirm: boolean, origin?: string,
    options?: {
      remote?: boolean; handoffId?: string; mode?: TakeoverMode; bandwidthProfile?: TakeoverBandwidthProfile;
      lockId?: string; sessionId?: string; force?: boolean;
      viewport?: { width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean };
    },
  ): Promise<TakeoverFrameSnapshot | undefined> { return runtimeTakeOver(this.ctx, id, confirm, origin, options); }
  public getWatchStatus(id: string) { return runtimeGetWatchStatus(this.ctx, id); }
  public getAttachedBrowserKind(id: string) { return this.launcher.getAttachedHandle(id)?.state.browserKind; }
  public getProfileRuntimeState(id: string) { return runtimeGetProfileRuntimeState(this.ctx, id); }
  public closeActiveSession(id: string, pageId: string) { return runtimeCloseActiveSession(this.ctx, id, pageId); }
  public getTakeoverStreamMode(id: string): TakeoverMode | null { return this.takeoverSessions.getMode(id); }
  public getTakeoverSessionGeneration(id: string): number | null { return this.takeoverSessions.getSessionGeneration(assertSafeProfileId(id)); }
  public revokeDisallowedTakeoverSessions(): Promise<void> { return runtimeRevokeDisallowedTakeoverSessions(this.ctx); }
  public subscribeTakeoverFrames(id: string, listener: (frame: TakeoverFrameSnapshot) => void, options?: { onClose?: () => void }): () => void {
    return runtimeSubscribeTakeoverFrames(this.ctx, id, listener, options);
  }
  public touchTakeoverViewer(id: string): boolean {
    const safeId = assertSafeProfileId(id);
    if (this.store?.getPaused() || this.store?.getProfile(safeId)?.isProtected) {
      void this.takeoverSessions.stop(safeId).catch(() => {});
      return false;
    }
    return this.takeoverSessions.touchStreamViewer(safeId);
  }
  public reportTakeoverViewerRtt(id: string, rttMs: number): void { this.takeoverSessions.reportViewerRtt(assertSafeProfileId(id), rttMs); }
  public setTakeoverMode(
    id: string, mode: TakeoverMode,
    options?: {
      operatorId?: string; lockId?: string; sessionId?: string; force?: boolean;
      bandwidthProfile?: TakeoverBandwidthProfile;
      viewport?: { width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean };
    },
  ): Promise<TakeoverModeSwitchResult & { paused: boolean; pending: string | null; origin?: string; frame: TakeoverFrameSnapshot | null }> {
    return runtimeSetTakeoverMode(this.ctx, id, mode, options);
  }
  public async setTakeoverBandwidth(
    id: string, bandwidthProfile: TakeoverBandwidthProfile,
    options?: { lockId?: string; sessionId?: string; operatorId?: string; force?: boolean },
  ) {
    runtimeAssertTakeoverAllowed(this.ctx, id);
    const preset = await this.takeoverSessions.setBandwidthProfile(id, bandwidthProfile, options);
    return { bandwidthProfile, ...preset };
  }
  public async getTakeoverTargetId(id: string): Promise<string | undefined> {
    const page = this.getDedicatedTakeoverPage(id);
    return page && getPageTargetId(page);
  }
  public startTakeoverStream(id: string, options?: TakeoverStreamOptions): Promise<TakeoverFrameSnapshot> {
    return runtimeStartTakeoverStream(this.ctx, id, options);
  }
  public getTakeoverPublicKeyPem(id: string): string | null { return this.takeoverSessions.getPublicKeyPem(id); }
  public async getTakeoverFrame(id: string): Promise<TakeoverFrameSnapshot | null>;
  public async getTakeoverFrame(id: string, options?: TakeoverFrameQueryOptions): Promise<TakeoverFrameSnapshot | TakeoverUnchangedFrame | null>;
  public async getTakeoverFrame(id: string, options?: TakeoverFrameQueryOptions): Promise<TakeoverFrameSnapshot | TakeoverUnchangedFrame | null> {
    return runtimeGetTakeoverFrame(this.ctx, id, options);
  }
  public sendTakeoverInput(
    id: string, event: TakeoverInputEvent,
    options?: { lockId?: string; sessionId?: string; operatorId?: string; force?: boolean },
  ): Promise<TakeoverFrameSnapshot | null> { return runtimeSendTakeoverInput(this.ctx, id, event, options); }
  public stopTakeoverStream(
    id: string,
    options?: { lockId?: string; sessionId?: string; operatorId?: string; force?: boolean; releasePause?: boolean },
  ): Promise<void> { return runtimeStopTakeoverStream(this.ctx, id, options); }
  public hasActiveTakeover(): boolean {
    // Only exclusive Control sessions block idle RSS watchdog / auto-updater; passive Watch streams do not.
    return this.takeoverSessions.hasAnyActiveControl();
  }
  public hasActiveBackgroundWork(): boolean { return hasActiveDownloadJobs(); }
  public resumeAfterTakeover(
    id: string,
    options?: { operatorId?: string; resumeToken?: string; force?: boolean; pending?: string | null },
  ): Promise<TakeoverResumeResult> { return runtimeResumeAfterTakeover(this.ctx, id, options); }
  public takeoverVault(id: string, request: TakeoverVaultRequest) { return runtimeTakeoverVault(this.ctx, id, request); }
  public autofill(id: string, origin: string) { return runtimeAutofill(this.ctx, id, origin); }
  public resumeProfile(
    id: string, pending: string | null, origin?: string,
    options?: { force?: boolean; lockId?: string; sessionId?: string; ackPending?: string },
  ) { return runtimeResumeProfile(this.ctx, id, pending, origin, options); }

  // --- Idle maintenance & step-down ---
  public sweepAutoStepDown(nowMs = Date.now()): Promise<string[]> { return runtimeSweepAutoStepDown(this.ctx, nowMs); }
  public sweepIdleBrowsers(nowMs = Date.now()): Promise<{ hibernated: string[]; prunedBlankTabs: number }> {
    return runtimeSweepIdleBrowsers(this.ctx, nowMs);
  }

  // --- Profile lifecycle ---
  public async discoverBrowser(): Promise<DiscoveredBrowser | null> { return discoverLocalBrowser(); }
  public launchProfile(profileId: string, options?: LaunchProfileOptions): Promise<BrowserRuntimeState> {
    return runtimeLaunchProfile(this.ctx, profileId, options);
  }
  public attachProfile(profileId: string): Promise<BrowserRuntimeState | null> { return runtimeAttachProfile(this.ctx, profileId); }
  public localErrors(profileId: string) { return this.tabs.localErrors(profileId); }
  public getProfileRuntimeStatus(profileId: string) { return runtimeGetProfileRuntimeStatus(this.ctx, profileId); }
  public listActiveProfileIds(): Promise<string[]> { return runtimeListActiveProfileIds(this.ctx); }
  public async detachAll(options?: { preserveTabs?: boolean }): Promise<void> {
    this.keepAlive.stop();
    if (this.autoStepDownTimer) { clearInterval(this.autoStepDownTimer); this.autoStepDownTimer = null; }
    this.autoEscalatedProfiles.clear(); this.profileLastActivityAt.clear(); this.takeoverPages.clear();
    this.formHandoffs.disposeAll();
    await this.takeoverSessions.stopAll();
    if (options?.preserveTabs) await this.tabs.detachAllPreservingPages();
    else await this.tabs.releaseAll();
    await this.launcher.detachAll();
  }
  public async stopProfileBrowser(profileId: string): Promise<boolean> {
    return (await this.stopProfileBrowserDetailed(profileId)).exited;
  }
  public stopProfileBrowserDetailed(profileId: string, options?: { preserveDurableTabs?: boolean }): Promise<GracefulShutdownResult> {
    return runtimeStopProfileBrowserDetailed(this.ctx, profileId, options);
  }
  public cleanupStaleLocks() { return this.launcher.cleanupStaleLocks(); }
  public detachProfile(profileId: string): Promise<void> { return runtimeDetachProfile(this.ctx, profileId); }
  public clearOriginStorage(profileId: string, origin: string): Promise<void> { return runtimeClearOriginStorage(this.ctx, profileId, origin); }

  // --- Page operations ---
  public navigate(clientId: string, profileId: string, url: string, options?: NavigateOptions): Promise<NavigateResult> { return runtimeNavigate(this.ctx, clientId, profileId, url, options); }
  public readPage(clientId: string, profileId: string, options?: ReadPageOptions): Promise<ReadPageResult> { return runtimeReadPage(this.ctx, clientId, profileId, options); }
  public screenshot(clientId: string, profileId: string, options?: ScreenshotOptions): Promise<ScreenshotResult> { return runtimeScreenshot(this.ctx, clientId, profileId, options); }
  public inspectPage(clientId: string, profileId: string, options?: InspectPageOptions): Promise<InspectPageResult> { return runtimeInspectPage(this.ctx, clientId, profileId, options); }
  public setViewport(clientId: string, profileId: string, options: SetViewportOptions): Promise<SetViewportResult> { return runtimeSetViewport(this.ctx, clientId, profileId, options); }
  public captureApprovalReviewScreenshot(clientId: string, profileId: string, expectedOrigin: string, approvalId: string): Promise<ApprovalReviewScreenshotResult> { return runtimeCaptureApprovalReviewScreenshot(this.ctx, clientId, profileId, expectedOrigin, approvalId); }
  public sessionStatus(clientId: string, profileId: string, targetOrigin?: string, target?: Pick<ReadPageOptions, "tabId" | "popupIndex" | "expectedAccount">): Promise<SessionStatusResult> { return runtimeSessionStatus(this.ctx, clientId, profileId, targetOrigin, target); }
  public interact(clientId: string, profileId: string, action: InteractAction, dashboardBaseUrl?: string): Promise<InteractResult> { return runtimeInteract(this.ctx, clientId, profileId, action, dashboardBaseUrl); }

  // --- Vault sign-in & auth challenges ---
  private async emitBlindFillVisual(clientId: string, profileId: string, tabId?: string): Promise<void> {
    const safeId = assertSafeProfileId(profileId);
    const tab = tabId ? this.tabs.ownedTabs(safeId, clientId).find((t) => t.tabId === tabId) : this.tabs.getExistingTab(safeId, clientId);
    if (tab && !tab.page.isClosed()) {
      await runtimeEmitAgentVisualAction(this.ctx, safeId, tab.page, {
        type: "blind_fill", label: buildSafeAgentActionLabel({ type: "blind_fill", blind: true }), blind: true,
      });
    }
  }
  public verifyVaultLogin(clientId: string, profileId: string, binding: ResolvedVaultBinding, current: () => boolean): Promise<boolean> {
    return runtimeVerifyVaultLogin(this.ctx, clientId, profileId, binding, current);
  }
  public async signInWithVault(
    clientId: string, profileId: string, originInput: string,
    options?: { tabId?: string; accountHandle?: string; username?: string; challengeId?: string; dashboardBaseUrl?: string },
  ): Promise<AgentAuthBlockerPayload> {
    await this.emitBlindFillVisual(clientId, profileId, options?.tabId);
    return runtimeSignInWithVault(this.vaultSignInHost(), clientId, profileId, originInput, options);
  }
  public async insertVaultSecret(
    clientId: string, profileId: string, originInput: string, secretHandle: string,
    options?: { tabId?: string; ref?: string; selector?: string; challengeId?: string; dashboardBaseUrl?: string },
  ): Promise<AgentAuthBlockerPayload> {
    await this.emitBlindFillVisual(clientId, profileId, options?.tabId);
    return runtimeInsertVaultSecret(this.vaultChallengesHost(), clientId, profileId, originInput, secretHandle, options);
  }
  public async fillPaymentMethod(
    clientId: string, profileId: string, originInput: string, paymentHandle: string,
    options?: { tabId?: string; challengeId?: string; amountHint?: string; merchantHint?: string; dashboardBaseUrl?: string },
  ) {
    await this.emitBlindFillVisual(clientId, profileId, options?.tabId);
    return runtimeFillPaymentMethod(this.vaultChallengesHost(), clientId, profileId, originInput, paymentHandle, options);
  }
  public submitAuthOtp(clientId: string, challengeId: string, code: string, options?: { dashboardBaseUrl?: string }): Promise<AgentAuthBlockerPayload> {
    return runtimeSubmitAuthOtp(this.vaultChallengesHost(), clientId, challengeId, code, options);
  }
  public nextVerificationWait(clientId: string, profileId: string, id: string) {
    return this.authChallenges.nextVerificationWait(clientId, profileId, id);
  }
  public waitForVerification(clientId: string, profileId: string, id: string, signal: AbortSignal) {
    return this.authChallenges.waitForVerification(clientId, profileId, id, signal);
  }
  public listAuthChallenges(): ReadonlyArray<Record<string, unknown>> {
    return [...runtimeListAuthChallenges(this.vaultChallengesHost()), ...listTakeoverHandoffs(this.ctx)];
  }
  public requestVerification(clientId: string, profileId: string, input: Omit<RequestVerificationInput, "profileId">, options?: { dashboardBaseUrl?: string }) { return runtimeRequestVerification(this.vaultChallengesHost(), clientId, profileId, input, options); }
  public requestFormInput(clientId: string, profileId: string, input: { tabId?: string; fields: ReadonlyArray<RequestFormInputField>; title?: string; description?: string; saveToVaultEligible?: boolean; dashboardBaseUrl?: string }) { return runtimeRequestFormInput(this.vaultChallengesHost(), clientId, profileId, input); }
  public respondAuthChallenge(challengeId: string, payload: ExtendedChallengeResponsePayload) { return runtimeRespondAuthChallenge(this.vaultChallengesHost(), challengeId, payload); }
  public cancelAuthChallenge(challengeId: string): boolean { this.formHandoffs.cleanup(challengeId); return this.authChallenges.cancel(challengeId) || this.clearTakeoverHandoff(challengeId); }
  public clearTakeoverHandoff(handoffId: string, scope?: { clientId: string; profileId: string }): boolean {
    return runtimeClearTakeoverHandoff(this.ctx, handoffId, scope);
  }
  public revokeClientAuthChallenges(clientId: string): number {
    if (this.takeoverTargets.deleteMatching((target) => target.tab.clientId === clientId)) this.onPendingRequestCreated?.();
    return this.authChallenges.revokeByClient(clientId);
  }

  // --- Blocked origins & tab management ---
  public listBlockedOrigins(filter?: { clientId?: string; profileId?: string; includeTrackers?: boolean }): BlockedOriginSummary[] {
    return this.blockedOrigins.list(filter);
  }
  public clearBlockedOrigins(filter?: { clientId?: string; profileId?: string; origin?: string }): void {
    this.blockedOrigins.clear(filter);
  }
  /** Expose the client's tab manager for unit testing tab ownership assertions without widening `IBrowserRuntime`. */
  public getClientTabManager(): ClientTabManager { return this.tabs; }
  public listTabs(clientId: string, profileId: string) { return runtimeListTabs(this.ctx, clientId, profileId); }
  public openTab(clientId: string, profileId: string, url: string, options?: { activate?: boolean; taskId?: string }) {
    return runtimeOpenTab(this.ctx, clientId, profileId, url, options);
  }
  public switchTab(clientId: string, profileId: string, tabId: string, options?: { focus?: boolean }) {
    return runtimeSwitchTab(this.ctx, clientId, profileId, tabId, options);
  }
  public closeTab(clientId: string, profileId: string, tabId: string, options?: { confirmUnowned?: boolean; expectedOrigin?: string }) {
    return runtimeCloseTab(this.ctx, clientId, profileId, tabId, options);
  }
  public async listBlockingTabs(clientId: string, profileId: string) {
    const safeId = this.canonicalTabProfileId(profileId);
    const handle = this.launcher.getAttachedHandle(safeId);
    return this.tabs.describeBlockingTabs(safeId, clientId, handle?.context.pages(), handle?.startupPage);
  }

  // --- Self-management, recovery & diagnostics ---
  public async restartProfileForClient(
    clientId: string, profileId: string,
    options?: { mode?: "headed" | "headless" | "restart" | "stop" | "recover" },
  ): Promise<{
    profileId: string; mode: "headed" | "headless" | "stopped" | "recovered"; headless: boolean | null; restarted: boolean;
    message: string; healed?: string[]; flushCompleted?: boolean; restoredTabCount?: number;
    skippedTabCount?: number; failedTabCount?: number; tabIdMap?: Record<string, string>;
  }> {
    if (options?.mode === "recover") return runtimeRecoverProfileForClient(this.ctx, clientId, profileId);
    return runtimeRestartProfileForClient(this.headlessFallbackHost(), clientId, profileId, options?.mode ? { mode: options.mode } : undefined);
  }
  public authorizeDiagnostics(clientId: string, id: string, binding: string) {
    prepareSystemManagementApproval({ store: this.store, authChallenges: this.authChallenges }, id, clientId, "diagnostics", binding)();
  }
  public acknowledgeInterruption(clientId: string, id: string, opId: string) {
    return runtimeAcknowledgeInterruption(this.ctx, clientId, id, opId);
  }

  // --- Internal helpers & preserved test seams ---
  private getDedicatedTakeoverPage(id: string): Page | undefined {
    const attachedContext = this.launcher.getAttachedHandle(id)?.context;
    const activeStreamPage = this.takeoverSessions.getActivePage(id);
    if (activeStreamPage && !activeStreamPage.isClosed() && activeStreamPage.context() === attachedContext) return activeStreamPage;
    const page = this.takeoverPages.get(id);
    if (page && !page.isClosed() && page.context() === attachedContext) return page;
    return undefined;
  }
  private tryZeroTapLocalLogin(clientId: string, safeId: string, tab: OwnedClientTab, origin: string, targetUrl: string): Promise<boolean> {
    return runtimeTryZeroTapLocalLogin(this.ctx, clientId, safeId, tab, origin, targetUrl);
  }
  private canonicalTabProfileId(profileId: string): string {
    const validated = assertSafeProfileId(profileId);
    return this.store?.getProfile(validated)?.id ?? validated;
  }
  private ensureContextReconciled(profileId: string, handle: AttachedBrowserHandle): Promise<boolean> {
    return runtimeEnsureContextReconciled(this.ctx, profileId, handle);
  }
  private enqueueProfileWrite<T>(profileId: string, operation: () => Promise<T>, tabId?: string): Promise<T> {
    return this.profileWrites.run(profileId, () => {
      this.takeoverSessions.assertNotUnderTakeover(profileId, "write operation");
      if (this.store?.recovery?.state(profileId).paused) {
        throw new HansonError("PROFILE_PAUSED", `Profile "${profileId}" is paused for operator sign-in. Resume from the Control Portal or run \`hansonhub profile resume ${profileId}\`.`);
      }
      return operation();
    }, tabId);
  }
  private enqueueClientOp<T>(
    profileId: string, clientId: string, operation: () => Promise<T>,
    options?: { profileManagement?: boolean; timeoutMs?: number; tabId?: string },
  ): Promise<T> {
    const run = async () => {
      // Wait for any in-progress Auto headless-to-visible restart to settle before touching tabs.
      while (this.profileRestarts.has(profileId)) await this.profileRestarts.get(profileId);
      assertRequestNotAborted();
      this.takeoverSessions.assertNotUnderTakeover(profileId, "agent operation");
      if (!options?.profileManagement && this.store?.recovery?.state(profileId).paused) {
        throw new HansonError("PROFILE_PAUSED", `Profile "${profileId}" is paused for operator sign-in. Resume from the Control Portal or run \`hansonhub profile resume ${profileId}\`.`);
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
  private async requireClientTab(clientId: string, profileId: string, options?: { allowAutoLaunch?: boolean; origin?: string }): Promise<OwnedClientTab> {
    const handle = await runtimeRequireAttachedHandle(this.ctx, profileId, { ...options, clientId });
    return this.tabs.getOrCreateTab(profileId, clientId, handle.context, {
      headless: handle.state.headless,
      externalBrowser: isExternalAttachOnlyProfile(this.store?.getProfile(profileId)),
    });
  }
  private requireExistingClientTab(clientId: string, profileId: string, tabId?: string): Promise<OwnedClientTab> {
    return runtimeRequireExistingClientTab(this.ctx, clientId, profileId, tabId);
  }
  private isProfileIdle(profileId: string): boolean {
    if (this.store?.getPaused() || this.store?.recovery?.state(profileId).paused || this.store?.getProfile(profileId)?.unmanaged) return false;
    for (const key of this.profileWrites.active.keys()) if (key === profileId || key.startsWith(profileId + ":")) return false;
    for (const key of this.opQueues.keys()) if (key.startsWith(profileId + ":")) return false;
    return true;
  }
}
