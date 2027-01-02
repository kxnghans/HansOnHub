import type { BrowserContext, Page } from "playwright-core";
import type {
  BrowserRuntimeState,
  IPolicyEvaluator,
  IStateStore,
  LaunchProfileOptions,
  NavigateResult,
  ReadPageResult,
  VisibilityEvidenceCategory,
  VisibilityNoticeStage,
  VisibilityRecovery,
} from "../../contracts";
import type { ChallengeE2eeBox } from "../../crypto/challenge-e2ee";
import type { TabHumanActivityTracker } from "../human-activity";
import type { AttachedBrowserHandle, ProfileBrowserLauncher } from "../launcher";
import type { SignInChallengeRegistry, SignInCircuitBreaker } from "../local-login";
import type { InteractionPacer } from "../pacing";
import type { toAuthObservationFacts } from "../page/auth-observation";
import type { GracefulShutdownResult } from "../profile-supervisor";
import type { SessionKeepAlive } from "../session-keepalive";
import type { ClientTabManager, OwnedClientTab } from "../tab-manager";
import type { TakeoverSessionManager } from "../takeover-session";
import type { PromotionOutcome } from "./headless-fallback/recovery";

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

export interface AutoEscalatedProfileEntry {
  escalatedAt: number;
  lastActivityAt: number;
  clientId: string;
  origin?: string;
}

export interface DetachedWatchCacheEntry {
  host?: string;
  headless: boolean;
  tabCount: number;
  cdpPort: number;
  checkedAt: number;
}

export interface PendingBreakerReset {
  profileId: string;
  challengeOrigin: string;
  requestedOrigin?: string;
}

export interface SurfacedAuthChallengeSummary {
  id: string;
  kind: "otp" | "phone_push" | "qr_link" | "qr_opaque";
  status: "otp_required" | "push_approval_required" | "qr_required";
  createdAt: string;
}

export interface ObservedPageAuthFacts {
  url: string;
  facts: ReturnType<typeof toAuthObservationFacts>;
}

/**
 * Shared runtime context passed to cohesive `src/browser/runtime/*` domain modules.
 * Dynamic getters preserve existing unit-test monkeypatch seams on `PlaywrightBrowserRuntime`.
 */
export interface RuntimeContext {
  readonly homeDir: string;
  readonly policy: IPolicyEvaluator;
  readonly store?: IStateStore;
  readonly launcher: ProfileBrowserLauncher;
  readonly tabs: ClientTabManager;
  readonly pacer: InteractionPacer;
  readonly keepAlive: SessionKeepAlive;
  readonly authChallenges: SignInChallengeRegistry;
  readonly signInBreaker: SignInCircuitBreaker;
  readonly challengeE2ee: ChallengeE2eeBox;
  readonly takeoverSessions: TakeoverSessionManager;
  readonly opQueueTimeoutMs: number;
  readonly autoStepDownIdleMs: number;
  readonly idleBrowserShutdownMs: number;
  readonly opQueues: Map<string, Promise<unknown>>;
  readonly profileRestarts: Map<string, Promise<void>>;
  readonly launchingRoots: Set<string>;
  readonly fallbackNotified: Set<string>;
  readonly autoEscalatedProfiles: Map<string, AutoEscalatedProfileEntry>;
  readonly profileLastActivityAt: Map<string, number>;
  readonly detachedWatchCache: Map<string, DetachedWatchCacheEntry>;
  readonly detachedWatchInFlight: Set<string>;
  readonly watchedChallengePages: WeakSet<Page>;
  readonly reconciliationPromises: WeakMap<BrowserContext, Promise<boolean>>;
  readonly reconciledCompleteContexts: WeakSet<BrowserContext>;
  readonly unownedActivityTrackers: WeakMap<Page, TabHumanActivityTracker>;
  readonly pendingBreakerResets: WeakMap<Page, PendingBreakerReset[]>;
  readonly pageAuthFacts: WeakMap<Page, ObservedPageAuthFacts>;
  readonly sessionPageIds: WeakMap<Page, string>;
  onPendingRequestCreated(): void;
  emitVisibilityNotice?(profileId: string, stage: VisibilityNoticeStage): void;
  canonicalTabProfileId(profileId: string): string;
  getDedicatedTakeoverPage(id: string): Page | undefined;
  isProfileIdle(profileId: string): boolean;
  hasActiveBackgroundWork(): boolean;
  attachProfile(profileId: string): Promise<BrowserRuntimeState | null>;
  launchProfile(profileId: string, options?: LaunchProfileOptions): Promise<BrowserRuntimeState>;
  stopProfileBrowser(profileId: string): Promise<boolean>;
  stopProfileBrowserDetailed(
    profileId: string,
    options?: { preserveDurableTabs?: boolean },
  ): Promise<GracefulShutdownResult>;
  getProfileRuntimeStatus(
    profileId: string,
  ): Promise<{ running: boolean; attached: boolean; runtime: BrowserRuntimeState | null }>;
  ensureContextReconciled(profileId: string, handle: AttachedBrowserHandle): Promise<boolean>;
  enqueueClientOp<T>(
    profileId: string,
    clientId: string,
    operation: () => Promise<T>,
    options?: { profileManagement?: boolean; timeoutMs?: number; tabId?: string },
  ): Promise<T>;
  enqueueProfileWrite<T>(profileId: string, operation: () => Promise<T>, tabId?: string): Promise<T>;
  requireClientTab(
    clientId: string,
    profileId: string,
    options?: { allowAutoLaunch?: boolean; origin?: string },
  ): Promise<OwnedClientTab>;
  requireExistingClientTab(clientId: string, profileId: string, tabId?: string): Promise<OwnedClientTab>;
  clearTakeoverHandoff(handoffId: string, scope?: { clientId: string; profileId: string }): boolean;
  tryZeroTapLocalLogin(
    clientId: string,
    safeId: string,
    tab: OwnedClientTab,
    origin: string,
    targetUrl: string,
  ): Promise<boolean>;
  classifyVisibility(
    page: Page,
    hints?: { httpStatus?: number | null; title?: string; url?: string },
  ): Promise<VisibilityEvidenceCategory | null>;
  autoPromoteVisible(
    clientId: string,
    profileId: string,
    context: { origin: string; blocked: boolean; tabId?: string },
  ): Promise<PromotionOutcome>;
  visibilityRecovery(
    clientId: string,
    profileId: string,
    input: {
      category: VisibilityEvidenceCategory;
      origin: string;
      tab?: { tabId?: string; popupIndex?: number };
      promotion?: PromotionOutcome;
      resume?: "same_url" | "restart_from_entry";
    },
  ): Promise<VisibilityRecovery>;
  tryAutoHeadedFallback(
    clientId: string,
    profileId: string,
    context: { origin: string; blocked: boolean; tabId?: string },
  ): Promise<OwnedClientTab | null>;
  assertTakeoverAllowed(id: string): unknown;
  recordPageAuth(page: Page, result: ReadPageResult | NavigateResult, matched?: boolean): void;
}
