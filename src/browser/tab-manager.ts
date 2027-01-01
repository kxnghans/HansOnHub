import { resolveControls } from "../contracts/controls";
import type { BrowserContext, Page } from "playwright-core";
import type { TakeoverDialogPrompt } from "@hansonhub/contracts/relay-protocol";
import { HansonError, type IPolicyEvaluator, type IStateStore } from "../contracts";
import {
  ContextPolicyCoordinator,
  type BlockedOriginTracker,
  type PagePolicyInterceptor,
} from "./interceptor";
import { getPageTargetId } from "./launcher";
import { newTabId } from "./task-tabs";
import {
  bindOwnedPage,
  createInterceptorForTab,
  describeBlockingTabsForProfile,
} from "./tabs/binding";
import {
  attachTakeoverPageDialogListener,
  getActiveTakeoverDialogPromptForPage,
  resolveTakeoverDialogForPage,
  setDialogChangeListenerForTabs,
} from "./tabs/dialogs";
import {
  detachAllTabsPreservingPages,
  releaseAllTabs,
  releaseProfileTabs,
  releaseProfileTabsInMemory,
} from "./tabs/lifecycle";
import { reconcilePersistedTabs } from "./tabs/reconcile";
import {
  MAX_RECYCLED_TAB_IDS_PER_KEY,
  MAX_TABS_PER_CLIENT_PROFILE,
  makeTabKey,
  type ArmedDialogRule,
  type BlockingTabDescriptor,
  type HandledDialogSummary,
  type OwnedClientTab,
  type QuarantinedTabEntry,
} from "./tabs/types";

export type {
  ArmedDialogRule,
  BlockingTabDescriptor,
  HandledDialogSummary,
  OwnedClientTab,
};

/**
 * Enforces strict per-client tab isolation within shared browser profiles.
 * Each `(profileId, clientId)` pair owns dedicated Playwright pages and their
 * own live `PagePolicyInterceptor` instances, ensuring concurrent agents cannot inspect,
 * navigate, or mutate each other's tabs.
 */
export class ClientTabManager {
  private readonly policy: IPolicyEvaluator;
  private readonly blockedOrigins?: BlockedOriginTracker;
  private readonly store?: IStateStore;
  private readonly tabsByKey = new Map<string, OwnedClientTab>();
  private readonly tabsById = new Map<string, OwnedClientTab>();
  private readonly recycledTabIdsByKey = new Map<string, Set<string>>();
  private readonly ownerByPage = new Map<Page, { profileId: string; clientId: string }>();
  private readonly quarantinedPages = new WeakSet<Page>();
  private readonly quarantinedByTargetId = new Map<string, QuarantinedTabEntry>();
  private readonly listenerDisposers = new WeakMap<OwnedClientTab, () => void>();
  private readonly coordinators = new WeakMap<BrowserContext, ContextPolicyCoordinator>();
  private readonly coordinatorsByProfile = new Map<string, ContextPolicyCoordinator>();
  private readonly inFlightTabs = new Map<string, Promise<OwnedClientTab>>();

  constructor(policy: IPolicyEvaluator, blockedOrigins?: BlockedOriginTracker, store?: IStateStore) {
    this.policy = policy;
    this.blockedOrigins = blockedOrigins;
    this.store = store;
  }

  public isQuarantinedPage(page: Page): boolean {
    return this.quarantinedPages.has(page);
  }

  public getPageOwner(page: Page): { profileId: string; clientId: string } | null {
    const direct = this.ownerByPage.get(page);
    if (direct) return direct;
    // Also recognize interceptor-managed popups owned by any active client tab so another
    // client can never see or close an active client's popup as an unowned tab.
    for (const tab of this.tabsById.values()) {
      if (!tab.page.isClosed() && tab.interceptor.ownsPopupPage(page)) {
        return { profileId: tab.profileId, clientId: tab.clientId };
      }
    }
    return null;
  }

  /** Return true if the operator is actively interacting with ANY owned tab on `profileId`. */
  public isAnyHumanActiveOnProfile(profileId: string): boolean {
    for (const tab of this.tabsById.values()) {
      if (tab.profileId === profileId && !tab.page.isClosed() && tab.humanActivity?.isHumanActive()) {
        return true;
      }
    }
    return false;
  }

  /** Return the most recent hardware human input timestamp (ms) observed across owned tabs on `profileId`. */
  public getLastHumanEventAtOnProfile(profileId: string): number {
    let latest = 0;
    for (const tab of this.tabsById.values()) {
      if (tab.profileId !== profileId || tab.page.isClosed()) continue;
      const ts = tab.humanActivity?.getState(tab.page).lastHumanEventAt ?? 0;
      if (ts > latest) latest = ts;
    }
    return latest;
  }

  public localErrors(profileId: string) {
    const totals = { consoleErrors: 0, networkErrors: 0 };
    for (const tab of this.tabsById.values()) {
      if (tab.profileId !== profileId) continue;
      if (tab.telemetry) {
        const counts = tab.telemetry.getErrorCounts();
        totals.consoleErrors += counts.consoleErrors;
        totals.networkErrors += counts.networkErrors;
      } else if (tab.errors) {
        totals.consoleErrors += tab.errors.consoleErrors;
        totals.networkErrors += tab.errors.networkErrors;
      }
    }
    return totals;
  }

  /**
   * Verify that `page` belongs exclusively to `(profileId, clientId)`.
   * Throws `TAB_OWNERSHIP_VIOLATION` if another client owns the tab.
   */
  public assertTabOwnership(page: Page, profileId: string, clientId: string): void {
    const owner = this.ownerByPage.get(page);
    if (!owner || page.isClosed()) {
      throw new HansonError(
        "STALE_REF",
        "Requested browser tab is not owned by this client",
        { profileId, clientId },
      );
    }

    if (owner.profileId !== profileId || owner.clientId !== clientId) {
      // Only raise TAB_OWNERSHIP_VIOLATION on genuine active cross-client conflicts.
      // Clean up stale/orphaned ownerByPage entries rather than falsely locking out a client.
      const hasActiveConflict =
        this.quarantinedPages.has(page) ||
        [...this.tabsById.values()].some(
          (tab) =>
            tab.profileId === owner.profileId &&
            tab.clientId === owner.clientId &&
            !tab.page.isClosed() &&
            (tab.page === page || tab.interceptor.ownsPopupPage(page)),
        );
      if (!hasActiveConflict) {
        this.ownerByPage.delete(page);
        throw new HansonError(
          "STALE_REF",
          "Requested browser tab is no longer owned by an active client",
          { profileId, clientId },
        );
      }
      throw new HansonError(
        "TAB_OWNERSHIP_VIOLATION",
        "Client is not permitted to access another client's browser tab",
        { profileId, clientId },
      );
    }
  }

  /**
   * Return the active unmodified JavaScript dialog prompt on `page` for live Take Over overlays.
   */
  public attachTakeoverPageDialogListener(page: Page, profileId?: string): void {
    attachTakeoverPageDialogListener(this.tabsById, page, () => {
      const controls = this.store?.controls?.read().controls;
      return !!(profileId && controls && resolveControls(controls, {
        profileId, origin: this.policy.normalizeOrigin(page.url()) ?? undefined,
      }).popups === "block");
    });
  }

  public setDialogChangeListener(listener: ((page: Page) => void) | undefined): void {
    setDialogChangeListenerForTabs(this.tabsById, listener);
  }

  public getActiveTakeoverDialogPrompt(page: Page): TakeoverDialogPrompt | null {
    return getActiveTakeoverDialogPromptForPage(this.tabsById, this.policy, page);
  }

  /**
   * Resolve the exact active Take Over JavaScript dialog matching `dialogId`.
   * Returns `false` if no dialog is pending or `dialogId` is stale.
   */
  public async resolveTakeoverDialog(
    page: Page,
    dialogId: string,
    action: "accept" | "dismiss",
    promptText?: string,
  ): Promise<boolean> {
    return resolveTakeoverDialogForPage(this.tabsById, page, dialogId, action, promptText);
  }

  /**
   * Return the client's existing open tab if one exists, without creating a new tab.
   */
  public getExistingTab(profileId: string, clientId: string): OwnedClientTab | null {
    const key = makeTabKey(profileId, clientId);
    const existing = this.tabsByKey.get(key);
    if (!existing) {
      return null;
    }

    if (existing.page.isClosed()) {
      this.tabsByKey.delete(key);
      this.ownerByPage.delete(existing.page);
      return null;
    }

    return existing;
  }

  /** Return true if any other MCP client currently holds or is creating a live tab on `profileId`. */
  public hasOtherActiveClients(profileId: string, clientId: string): boolean {
    const ownKey = makeTabKey(profileId, clientId);
    return (
      [...this.tabsById.values()].some(
        (tab) => tab.profileId === profileId && tab.clientId !== clientId && !tab.page.isClosed(),
      ) ||
      [...this.inFlightTabs.keys()].some(
        (key) => key.startsWith(`${profileId}:`) && key !== ownKey,
      )
    );
  }

  public ownedTabs(profileId: string, clientId: string): OwnedClientTab[] {
    return [...this.tabsById.values()].filter(
      (tab) => tab.profileId === profileId && tab.clientId === clientId && !tab.isPopup && !tab.page.isClosed(),
    );
  }

  /** Return the most recently active live agent page (or its newest live popup) on `profileId`, if any (used by Watch mode). */
  public getMostRecentActivePage(profileId: string): Page | null {
    let best: OwnedClientTab | null = null;
    for (const tab of this.tabsById.values()) {
      if (tab.profileId !== profileId || tab.page.isClosed()) continue;
      if (!best || tab.lastActivityMs >= best.lastActivityMs) {
        best = tab;
      }
    }
    if (!best) return null;
    const popups = best.interceptor?.getAllowedPopups?.() ?? [];
    for (let i = popups.length - 1; i >= 0; i -= 1) {
      const popup = popups[i];
      if (popup && !popup.isClosed()) return popup;
    }
    return best.page;
  }

  /** Return true if a live (non-closed) tab with `tabId` exists in memory or quarantine. */
  public hasLiveTab(tabId: string): boolean {
    const tab = this.tabsById.get(tabId);
    if (tab && !tab.page.isClosed()) return true;
    for (const q of this.quarantinedByTargetId.values()) {
      if (q.tabId === tabId && !q.page.isClosed()) return true;
    }
    return false;
  }

  private recordRecycledTab(profileId: string, clientId: string, tabId: string): void {
    const key = makeTabKey(profileId, clientId);
    let ids = this.recycledTabIdsByKey.get(key);
    if (!ids) {
      ids = new Set<string>();
      this.recycledTabIdsByKey.set(key, ids);
    }
    // Refresh insertion order so eviction always drops the oldest recycled tab ID.
    ids.delete(tabId);
    ids.add(tabId);
    while (ids.size > MAX_RECYCLED_TAB_IDS_PER_KEY) {
      const oldest = ids.values().next().value;
      if (oldest === undefined) break;
      ids.delete(oldest);
    }
  }

  /** Return true if `tabId` was genuinely owned by `(profileId, clientId)` and vanished across reconcile/recycle. */
  public wasTabRecycled(profileId: string, clientId: string, tabId: string): boolean {
    return this.consumeOrCheckRecycledTab(profileId, clientId, tabId, false);
  }

  /** Check (and optionally consume) whether `tabId` was recorded as recycled for `(profileId, clientId)`. */
  public consumeOrCheckRecycledTab(
    profileId: string,
    clientId: string,
    tabId: string,
    consume = false,
  ): boolean {
    const key = makeTabKey(profileId, clientId);
    const ids = this.recycledTabIdsByKey.get(key);
    if (!ids || !ids.has(tabId)) return false;
    if (consume) {
      ids.delete(tabId);
      if (ids.size === 0) {
        this.recycledTabIdsByKey.delete(key);
      }
    }
    return true;
  }

  /** Return true if `(profileId, clientId)` had any persisted owned tabs disappear across reconcile/recycle. */
  public hadRecycledTabs(profileId: string, clientId: string): boolean {
    const ids = this.recycledTabIdsByKey.get(makeTabKey(profileId, clientId));
    return Boolean(ids && ids.size > 0);
  }

  private promoteNextActiveTab(profileId: string, clientId: string): OwnedClientTab | null {
    const key = makeTabKey(profileId, clientId);
    const current = this.tabsByKey.get(key);
    if (current && !current.page.isClosed()) {
      return current;
    }
    const surviving = this.ownedTabs(profileId, clientId);
    if (surviving.length === 0) {
      return null;
    }
    const nextBest = surviving.reduce((latest, candidate) =>
      candidate.lastActivityMs >= latest.lastActivityMs ? candidate : latest,
    );
    this.selectTab(nextBest);
    return nextBest;
  }

  public requireOwnedTab(profileId: string, clientId: string, tabId: string): OwnedClientTab {
    const tab = this.tabsById.get(tabId);
    if (!tab || tab.page.isClosed()) {
      throw new HansonError(
        "STALE_REF",
        "Requested tab is no longer open (closed or retired). Call manage_tabs(action: 'list') to inspect active tabs, or navigate(action: 'goto') to open a fresh tab.",
      );
    }
    if (tab.profileId !== profileId || tab.clientId !== clientId) {
      throw new HansonError("TAB_OWNERSHIP_VIOLATION", "Requested tab is not available to this client.");
    }
    this.assertTabOwnership(tab.page, profileId, clientId);
    return tab;
  }

  public selectTab(tab: OwnedClientTab): void {
    this.assertTabOwnership(tab.page, tab.profileId, tab.clientId);
    this.tabsByKey.set(makeTabKey(tab.profileId, tab.clientId), tab);
    this.store?.setActiveAgentTab?.(tab.profileId, tab.clientId, tab.tabId);
  }

  public async openTab(
    profileId: string,
    clientId: string,
    context: BrowserContext,
    options?: {
      headless?: boolean;
      externalBrowser?: boolean;
      activate?: boolean;
      taskId?: string;
      taskPrefixOverride?: string;
    },
  ): Promise<OwnedClientTab> {
    if (this.ownedTabs(profileId, clientId).length >= MAX_TABS_PER_CLIENT_PROFILE) {
      throw new HansonError("VALIDATION_ERROR", "Close one of your tabs before opening another.");
    }
    return this.createTabInternal(profileId, clientId, context, options);
  }

  public async closeOwnedTab(tab: OwnedClientTab): Promise<void> {
    this.assertTabOwnership(tab.page, tab.profileId, tab.clientId);
    const key = makeTabKey(tab.profileId, tab.clientId);
    const wasActive = this.tabsByKey.get(key) === tab;
    await tab.humanActivity?.detachAll().catch(() => {});
    await tab.interceptor.closeAgentPages();
    if (!tab.page.isClosed()) {
      throw new HansonError("BROWSER_UNAVAILABLE", "Tab could not be closed. Inspect live state before retrying.");
    }
    await tab.interceptor.detach().catch(() => {});
    this.listenerDisposers.get(tab)?.();
    if (this.tabsByKey.get(key) === tab) {
      this.tabsByKey.delete(key);
    }
    this.tabsById.delete(tab.tabId);
    this.ownerByPage.delete(tab.page);
    this.store?.deleteAgentTab?.(tab.tabId);
    if (wasActive && !this.tabsByKey.has(key)) {
      this.promoteNextActiveTab(tab.profileId, tab.clientId);
    }
  }

  /**
   * Re-adopt surviving persisted agent tabs (and popups) after a daemon restart or crash.
   */
  public async reconcilePersistedTabs(
    profileId: string,
    context: BrowserContext,
    options?: { headless?: boolean; externalBrowser?: boolean },
  ): Promise<{ adopted: number; complete: boolean }> {
    return reconcilePersistedTabs(
      {
        store: this.store,
        tabsByKey: this.tabsByKey,
        tabsById: this.tabsById,
        ownerByPage: this.ownerByPage,
        quarantinedPages: this.quarantinedPages,
        quarantinedByTargetId: this.quarantinedByTargetId,
        getOrCreateCoordinator: (pid, ctx, ext) => this.getOrCreateCoordinator(pid, ctx, ext),
        createInterceptor: (pid, cid, page, ctx, coord) =>
          this.buildInterceptor(pid, cid, page, ctx, coord),
        bindPage: (params) => this.bindPage(params),
        recordRecycledTab: (pid, cid, tid) => this.recordRecycledTab(pid, cid, tid),
      },
      profileId,
      context,
      options,
    );
  }

  /** Browser privacy boundary: no foreign tab titles, URLs, IDs, owner IDs or timing. */
  public async describeBlockingTabs(
    profileId: string,
    requestingClientId: string,
    contextPages?: readonly Page[],
    startupPage?: Page,
  ): Promise<BlockingTabDescriptor[]> {
    return describeBlockingTabsForProfile({
      profileId,
      requestingClientId,
      activePage: this.getExistingTab(profileId, requestingClientId)?.page,
      contextPages,
      startupPage,
      tabsById: this.tabsById,
      getPageOwner: (page) => this.getPageOwner(page),
    });
  }

  /**
   * Return the client's dedicated tab for `profileId`, creating and arming its
   * default-deny policy interceptor before any navigation occurs.
   * Deduplicates concurrent creation per (profileId, clientId) to prevent duplicate pages.
   */
  public async getOrCreateTab(
    profileId: string,
    clientId: string,
    context: BrowserContext,
    options?: { headless?: boolean; externalBrowser?: boolean },
  ): Promise<OwnedClientTab> {
    const existing = this.getExistingTab(profileId, clientId);
    if (existing) {
      this.assertTabOwnership(existing.page, profileId, clientId);
      await existing.interceptor.ensureAttached();
      return existing;
    }

    const key = makeTabKey(profileId, clientId);
    const pending = this.inFlightTabs.get(key);
    if (pending) {
      return pending;
    }

    const creationPromise = this.createTabInternal(profileId, clientId, context, options)
      .then((tab) => {
        this.selectTab(tab);
        return tab;
      })
      .finally(() => {
        if (this.inFlightTabs.get(key) === creationPromise) {
          this.inFlightTabs.delete(key);
        }
      });
    this.inFlightTabs.set(key, creationPromise);
    return creationPromise;
  }

  private async createTabInternal(
    profileId: string,
    clientId: string,
    context: BrowserContext,
    options?: {
      headless?: boolean;
      externalBrowser?: boolean;
      activate?: boolean;
      taskId?: string;
      taskPrefixOverride?: string;
    },
  ): Promise<OwnedClientTab> {
    const coordinator = this.getOrCreateCoordinator(profileId, context, options?.externalBrowser === true);
    await coordinator.ensureInstalled();

    const { page, interceptor } = await coordinator.createOwnedPage((createdPage) =>
      this.buildInterceptor(profileId, clientId, createdPage, context, coordinator),
    );

    let targetId: string | undefined;
    try {
      targetId = await getPageTargetId(page);
    } catch (error) {
      if (this.store?.upsertAgentTab) {
        await interceptor.closeAgentPages().catch(() => {});
        throw error;
      }
    }
    if (!targetId && this.store?.upsertAgentTab) {
      await interceptor.closeAgentPages().catch(() => {});
      throw new HansonError("BROWSER_UNAVAILABLE", "Could not resolve CDP target ID for new agent tab.");
    }
    const tabId = options?.taskPrefixOverride
      ? `${options.taskPrefixOverride}${newTabId(clientId, profileId)}`
      : newTabId(clientId, profileId, options?.taskId);
    return this.bindPage({
      tabId,
      targetId,
      profileId,
      clientId,
      page,
      interceptor,
      headless: options?.headless,
      persist: true,
      activate: options?.activate,
    });
  }

  private buildInterceptor(
    profileId: string,
    clientId: string,
    page: Page,
    context: BrowserContext,
    coordinator: ContextPolicyCoordinator,
  ): PagePolicyInterceptor {
    return createInterceptorForTab({
      profileId,
      clientId,
      page,
      context,
      coordinator,
      policy: this.policy,
      blockedOrigins: this.blockedOrigins,
      store: this.store,
    });
  }

  private bindPage(params: Parameters<typeof bindOwnedPage>[1]): Promise<OwnedClientTab> {
    return bindOwnedPage(
      {
        policy: this.policy,
        tabsByKey: this.tabsByKey,
        tabsById: this.tabsById,
        ownerByPage: this.ownerByPage,
        listenerDisposers: this.listenerDisposers,
        store: this.store,
        getExistingTab: (pid, cid) => this.getExistingTab(pid, cid),
        promoteNextActiveTab: (pid, cid) => this.promoteNextActiveTab(pid, cid),
      },
      params,
    );
  }

  private getLifecycleDeps() {
    return {
      tabsByKey: this.tabsByKey,
      tabsById: this.tabsById,
      ownerByPage: this.ownerByPage,
      listenerDisposers: this.listenerDisposers,
      coordinatorsByProfile: this.coordinatorsByProfile,
      store: this.store,
    };
  }

  public async releaseProfileInMemory(profileId: string): Promise<void> {
    return releaseProfileTabsInMemory(this.getLifecycleDeps(), profileId);
  }

  public async releaseProfile(profileId: string): Promise<void> {
    return releaseProfileTabs(this.getLifecycleDeps(), profileId);
  }

  public async releaseAll(): Promise<void> {
    return releaseAllTabs(this.getLifecycleDeps());
  }

  public async detachAllPreservingPages(): Promise<void> {
    return detachAllTabsPreservingPages(this.getLifecycleDeps());
  }

  private getOrCreateCoordinator(
    profileId: string,
    context: BrowserContext,
    externalBrowser: boolean,
  ): ContextPolicyCoordinator {
    const existing = this.coordinators.get(context);
    if (existing) {
      this.coordinatorsByProfile.set(profileId, existing);
      return existing;
    }

    const coordinator = new ContextPolicyCoordinator(context, this.policy, { externalBrowser });
    this.coordinators.set(context, coordinator);
    this.coordinatorsByProfile.set(profileId, coordinator);
    return coordinator;
  }
}
