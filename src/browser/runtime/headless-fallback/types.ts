import type { BrowserContext } from "playwright-core";
import type {
  BrowserRuntimeState,
  IStateStore,
  LaunchProfileOptions,
  ProfileRecord,
  RunInBackgroundMode,
  VisibilityNoticeStage,
} from "../../../contracts";
import type { AttachedBrowserHandle, ProfileBrowserLauncher } from "../../launcher";
import type { SignInChallengeRegistry } from "../../local-login";
import type { GracefulShutdownResult } from "../../profile-supervisor";
import type { ClientTabManager, OwnedClientTab } from "../../tab-manager";
import type { TakeoverSessionManager } from "../../takeover-session";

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
  enqueueClientOp<T>(
    profileId: string,
    clientId: string,
    operation: () => Promise<T>,
    options?: { profileManagement?: boolean },
  ): Promise<T>;
  assertProfileIdleForManagement(profileId: string): void;
  launchProfile(profileId: string, options?: LaunchProfileOptions): Promise<BrowserRuntimeState>;
  requireClientTab(
    clientId: string,
    profileId: string,
    options?: { allowAutoLaunch?: boolean; origin?: string },
  ): Promise<OwnedClientTab>;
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
  emitVisibilityNotice?(profileId: string, stage: VisibilityNoticeStage): void;
}
