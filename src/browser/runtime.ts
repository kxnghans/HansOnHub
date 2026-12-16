import path from "node:path";
import {
  assertSafeProfileId,
  HansonError,
  parseCanonicalOrigin,
  type BlockedOriginSummary,
  type BrowserRuntimeState,
  type DiscoveredBrowser,
  type IBrowserRuntime,
  type InteractAction,
  type InteractResult,
  type IPolicyEvaluator,
  type IStateStore,
  type LaunchProfileOptions,
  type NavigateResult,
  type ReadPageOptions,
  type ReadPageResult,
  type ScreenshotOptions,
  type ScreenshotResult,
  type SessionStatusResult,
} from "../contracts";
import { discoverBrowser as discoverLocalBrowser } from "./discovery";
import { BlockedOriginTracker } from "./interceptor";
import { ProfileBrowserLauncher, type AttachedBrowserHandle } from "./launcher";
import {
  checkSessionStatus,
  executeInteraction,
  navigatePage,
  readPage,
  takeScreenshot,
} from "./page-ops";
import { InteractionPacer, resolvePaceMinIntervalMs } from "./pacing";
import { ClientTabManager, type OwnedClientTab } from "./tab-manager";

export interface PlaywrightBrowserRuntimeOptions {
  homeDir: string;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  pacer?: InteractionPacer;
  paceMinIntervalMs?: number;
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
  private readonly launcher: ProfileBrowserLauncher;
  private readonly blockedOrigins: BlockedOriginTracker;
  private readonly pacer: InteractionPacer;
  private readonly tabs: ClientTabManager;
  private readonly opQueues = new Map<string, Promise<unknown>>();

  constructor(options: PlaywrightBrowserRuntimeOptions) {
    this.homeDir = path.resolve(options.homeDir);
    this.policy = options.policy;
    this.store = options.store;
    this.launcher = new ProfileBrowserLauncher(this.homeDir);
    this.blockedOrigins = new BlockedOriginTracker({ store: this.store });
    this.pacer =
      options.pacer ??
      new InteractionPacer({
        minIntervalMs: options.paceMinIntervalMs ?? resolvePaceMinIntervalMs(process.env),
      });
    this.tabs = new ClientTabManager(this.policy, this.blockedOrigins);

    this.launcher.onProfileDisconnected((profileId) => {
      this.pacer.clear(profileId);
      void this.tabs.releaseProfile(profileId);
    });
  }

  public async discoverBrowser(): Promise<DiscoveredBrowser | null> {
    return discoverLocalBrowser();
  }

  public async launchProfile(
    profileId: string,
    options?: LaunchProfileOptions
  ): Promise<BrowserRuntimeState> {
    const safeId = assertSafeProfileId(profileId);
    const storedProfile = this.store?.getProfile(safeId);
    if (storedProfile?.unmanaged && storedProfile.cdpUrl) {
      const attached = await this.launcher.attachExternalCdp(safeId, storedProfile.cdpUrl);
      if (!attached) {
        throw new HansonError(
          "BROWSER_UNAVAILABLE",
          "Unable to attach to external unmanaged CDP endpoint",
          { profileId: safeId }
        );
      }
      return attached;
    }
    return this.launcher.launchProfile(safeId, options, storedProfile?.userDataDir);
  }

  public async attachProfile(profileId: string): Promise<BrowserRuntimeState | null> {
    const safeId = assertSafeProfileId(profileId);
    const storedProfile = this.store?.getProfile(safeId);
    if (storedProfile?.unmanaged && storedProfile.cdpUrl) {
      return this.launcher.attachExternalCdp(safeId, storedProfile.cdpUrl);
    }
    return this.launcher.attachProfile(safeId);
  }

  public async getProfileRuntimeStatus(profileId: string): Promise<{
    running: boolean;
    attached: boolean;
    runtime: BrowserRuntimeState | null;
  }> {
    return this.launcher.getProfileRuntimeStatus(profileId);
  }

  public async listActiveProfileIds(): Promise<string[]> {
    return this.launcher.listActiveProfileIds();
  }

  public async detachAll(): Promise<void> {
    await this.tabs.releaseAll();
    await this.launcher.detachAll();
  }

  public async stopProfileBrowser(profileId: string): Promise<boolean> {
    const safeId = assertSafeProfileId(profileId);
    this.pacer.clear(safeId);
    await this.tabs.releaseProfile(safeId);
    return this.launcher.stopProfileBrowser(safeId);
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
    } finally {
      await session.detach().catch(() => {});
      if (tempPage && !tempPage.isClosed()) {
        await tempPage.close().catch(() => {});
      }
    }
  }

  public async navigate(
    clientId: string,
    profileId: string,
    url: string
  ): Promise<NavigateResult> {
    const safeId = assertSafeProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, async () => {
      // Check navigation policy before spawning or touching a browser tab.
      const preflight = this.policy.evaluateNavigation(clientId, safeId, url);
      if (!preflight.allowed) {
        throw new HansonError("ORIGIN_NOT_ALLOWED", "Navigation blocked by origin policy", {
          origin: preflight.origin,
          reasonCode: preflight.reasonCode,
        });
      }

      const tab = await this.requireClientTab(clientId, safeId, { allowAutoLaunch: true });
      return navigatePage({ tab, policy: this.policy, url });
    });
  }

  public async readPage(
    clientId: string,
    profileId: string,
    options?: ReadPageOptions
  ): Promise<ReadPageResult> {
    const safeId = assertSafeProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, async () => {
      const tab = await this.requireExistingClientTab(clientId, safeId);
      return readPage({ tab, policy: this.policy, options });
    });
  }

  public async screenshot(
    clientId: string,
    profileId: string,
    options?: ScreenshotOptions
  ): Promise<ScreenshotResult> {
    const safeId = assertSafeProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, async () => {
      const tab = await this.requireExistingClientTab(clientId, safeId);
      return takeScreenshot({ tab, policy: this.policy, options });
    });
  }

  public async sessionStatus(
    clientId: string,
    profileId: string,
    targetOrigin?: string
  ): Promise<SessionStatusResult> {
    const safeId = assertSafeProfileId(profileId);
    const runtimeStatus = await this.launcher.getProfileRuntimeStatus(safeId);
    if (runtimeStatus.running && !runtimeStatus.attached) {
      await this.launcher.attachProfile(safeId);
    }

    const refreshed = await this.launcher.getProfileRuntimeStatus(safeId);
    const existingTab = this.tabs.getExistingTab(safeId, clientId);
    return checkSessionStatus({
      profileId: safeId,
      running: refreshed.running,
      attached: refreshed.attached,
      tab: existingTab,
      policy: this.policy,
      clientId,
      targetOrigin,
    });
  }

  public async interact(
    clientId: string,
    profileId: string,
    action: InteractAction,
    dashboardBaseUrl?: string
  ): Promise<InteractResult> {
    const safeId = assertSafeProfileId(profileId);
    return this.enqueueClientOp(safeId, clientId, async () => {
      const tab = await this.requireExistingClientTab(clientId, safeId);
      const targetOrigin = await this.resolvePacedInteractionOrigin(tab, action);
      if (targetOrigin) {
        await this.pacer.pace(safeId, targetOrigin);
      }
      return executeInteraction({
        tab,
        policy: this.policy,
        store: this.store,
        homeDir: this.homeDir,
        action,
        dashboardBaseUrl,
      });
    });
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
    action: InteractAction
  ): Promise<string | null> {
    const pageUrl = tab.page.url();
    if (!this.policy.normalizeOrigin(pageUrl)) {
      return null;
    }

    if (action.type === "wait" || action.type === "scroll" || action.type === "dialog") {
      return null;
    }

    let targetUrl = pageUrl;
    if (action.selector.trim().length > 0) {
      const handle = await tab.page
        .locator(action.selector)
        .first()
        .elementHandle({ timeout: 250 })
        .catch(() => null);
      if (handle) {
        try {
          const ownerFrame = await handle.ownerFrame().catch(() => null);
          if (ownerFrame) {
            targetUrl = ownerFrame === tab.page.mainFrame() ? pageUrl : ownerFrame.url();
          }
        } finally {
          await handle.dispose().catch(() => {});
        }
      }
    }

    const targetHash = this.policy.hashActionTarget(
      action.type,
      action.selector,
      action.value,
      action.key
    );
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
   * Ensure the profile's Chromium instance is attached via CDP, auto-reattaching
   * across daemon restarts when `.runtime.json` points to a live browser, and
   * honoring opt-in per-profile `autoLaunch` on authorized `navigate` calls.
   */
  private async requireAttachedHandle(
    profileId: string,
    options?: { allowAutoLaunch?: boolean }
  ): Promise<AttachedBrowserHandle> {
    const existing = this.launcher.getAttachedHandle(profileId);
    if (existing) {
      return existing;
    }

    const storedProfile = this.store?.getProfile(profileId);
    let attachedState: BrowserRuntimeState | null = null;
    if (storedProfile?.unmanaged && storedProfile.cdpUrl) {
      attachedState = await this.launcher.attachExternalCdp(profileId, storedProfile.cdpUrl);
    } else {
      attachedState = await this.launcher.attachProfile(profileId);
    }

    if (!attachedState && options?.allowAutoLaunch === true && storedProfile?.autoLaunch === true) {
      if (!(storedProfile.unmanaged && storedProfile.cdpUrl)) {
        // Respect Hub headless_mode (default ON) with explicit env overrides for debugging.
        const storeHeadless = this.store?.getSettings?.().headlessMode ?? true;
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
    return handle;
  }

  /**
   * Serialize concurrent page operations for a single `(profileId, clientId)` tab
   * so overlapping navigate/read/interact calls never race on page state or interceptors.
   */
  private enqueueClientOp<T>(
    profileId: string,
    clientId: string,
    operation: () => Promise<T>
  ): Promise<T> {
    const key = `${profileId}:${clientId}`;
    const prior = this.opQueues.get(key) ?? Promise.resolve();
    const next = prior.catch(() => {}).then(operation);
    const tail = next.then(
      () => undefined,
      () => undefined
    );
    this.opQueues.set(key, tail);
    void tail.finally(() => {
      if (this.opQueues.get(key) === tail) {
        this.opQueues.delete(key);
      }
    });
    return next;
  }

  private async requireClientTab(
    clientId: string,
    profileId: string,
    options?: { allowAutoLaunch?: boolean }
  ): Promise<OwnedClientTab> {
    const handle = await this.requireAttachedHandle(profileId, options);
    return this.tabs.getOrCreateTab(profileId, clientId, handle.context);
  }

  /**
   * Require an existing navigated tab for read/screenshot/interact so denied or
   * pre-navigation calls never allocate stray blank tabs.
   */
  private async requireExistingClientTab(
    clientId: string,
    profileId: string
  ): Promise<OwnedClientTab> {
    await this.requireAttachedHandle(profileId);
    const existing = this.tabs.getExistingTab(profileId, clientId);
    if (!existing) {
      throw new HansonError(
        "ORIGIN_NOT_ALLOWED",
        "No active approved page for this client. Call navigate to an allowed origin first.",
        { profileId, reasonCode: "NO_ACTIVE_TAB" }
      );
    }
    this.tabs.assertTabOwnership(existing.page, profileId, clientId);
    await existing.interceptor.ensureAttached();
    return existing;
  }
}
