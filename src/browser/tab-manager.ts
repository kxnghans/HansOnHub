import { randomUUID } from "node:crypto";
import { newTabId } from "./task-tabs";
import type { BrowserContext, CDPSession, Dialog, Page } from "playwright-core";
import type { TakeoverDialogPrompt } from "@hansonhub/contracts/relay-protocol";
import { HansonError, type IPolicyEvaluator, type IStateStore } from "../contracts";
import { normalizeTakeoverDialogType } from "./browser-permissions";
import {
  ContextPolicyCoordinator,
  PagePolicyInterceptor,
  type BlockedOriginTracker,
} from "./interceptor";
import { TabHumanActivityTracker } from "./human-activity";
import { getPageTargetId } from "./launcher";
import {
  disposePageTelemetry,
  getOrAttachPageTelemetry,
  type PageTelemetryBuffer,
} from "./page/page-telemetry";
import { withBoundedTimeout } from "./page/common";

export type BlockingTabDescriptor = {
  category: "another_client" | "extra_owned_tab" | "operator_tab_or_popup";
  /** True when the blocking page is a popup window (e.g. an OAuth popup). Never exposes URLs or titles. */
  isPopup?: boolean;
  /** Present ONLY for the requesting client's own extra tabs/popups (`extra_owned_tab`). */
  tabId?: string;
};

const MAX_TABS_PER_CLIENT_PROFILE = 8;
const MAX_RECYCLED_TAB_IDS_PER_KEY = 32;

export interface ArmedDialogRule {
  action: "accept" | "dismiss";
  promptText?: string;
}

export interface HandledDialogSummary {
  dialogType: string;
  message: string;
  action: "accept" | "dismiss";
}

export interface OwnedClientTab {
  tabId: string;
  targetId?: string;
  profileId: string;
  clientId: string;
  page: Page;
  interceptor: PagePolicyInterceptor;
  isPopup: boolean;
  lastActivityMs: number;
  lastHttpStatus: number | null;
  softAuthRedirectUrl?: string;
  offline?: boolean;
  errors?: {consoleErrors:number; networkErrors:number};
  telemetry?: PageTelemetryBuffer;
  /** Persistent per-tab CDP session for emulation overrides (offline, timezone, locale, DPR). */
  emulationCdp?: CDPSession | null;
  /** Persistent per-popup CDP sessions for emulation overrides (detached on popup/tab close or reset). */
  popupEmulationCdp?: WeakMap<Page, CDPSession>;
  /** Tracked active popup emulation CDP sessions so tab teardown cleanly detaches all of them. */
  popupEmulationSessions?: Set<CDPSession>;
  pendingDialog: Dialog | null;
  pendingDialogId?: string | null;
  armedDialog: ArmedDialogRule | null;
  lastHandledDialog: HandledDialogSummary | null;
  humanActivity?: TabHumanActivityTracker;
}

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
  private readonly quarantinedByTargetId = new Map<
    string,
    { tabId: string; targetId: string; profileId: string; clientId: string; page: Page }
  >();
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
    const totals = {consoleErrors:0, networkErrors:0};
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

  private static makeKey(profileId: string, clientId: string): string {
    return `${profileId}:${clientId}`;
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
        { profileId, clientId }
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
        { profileId, clientId }
      );
    }
  }

  /**
   * Return the active unmodified JavaScript dialog prompt on `page` for live Take Over overlays.
   */
  public getActiveTakeoverDialogPrompt(page: Page): TakeoverDialogPrompt | null {
    if (page.isClosed()) return null;
    const ownerTab = [...this.tabsById.values()].find(
      (tab) =>
        !tab.page.isClosed() &&
        (tab.page === page || tab.interceptor.ownsPopupPage(page)),
    );
    if (!ownerTab?.pendingDialog) return null;
    const dialog = ownerTab.pendingDialog;
    const dialogId = ownerTab.pendingDialogId ?? `dlg_${randomUUID()}`;
    ownerTab.pendingDialogId = dialogId;
    const dialogType = normalizeTakeoverDialogType(dialog.type());
    const rawUrl = page.url();
    const origin =
      this.policy.normalizeOrigin(rawUrl) ??
      (() => {
        try {
          return new URL(rawUrl).origin;
        } catch {
          return rawUrl;
        }
      })();
    const defaultValue = dialogType === "prompt" ? dialog.defaultValue() : undefined;
    return {
      dialogId,
      dialogType,
      origin,
      message: dialog.message(),
      ...(defaultValue !== undefined && defaultValue !== "" ? { defaultValue } : {}),
    };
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
    const ownerTab = [...this.tabsById.values()].find(
      (tab) =>
        !tab.page.isClosed() &&
        (tab.page === page || tab.interceptor.ownsPopupPage(page)),
    );
    if (!ownerTab?.pendingDialog || ownerTab.pendingDialogId !== dialogId) {
      return false;
    }
    const dialog = ownerTab.pendingDialog;
    ownerTab.pendingDialog = null;
    ownerTab.pendingDialogId = null;
    ownerTab.lastHandledDialog = {
      dialogType: dialog.type(),
      message: dialog.message().slice(0, 240),
      action,
    };
    if (action === "accept") {
      await dialog.accept(promptText).catch(() => {});
    } else {
      await dialog.dismiss().catch(() => {});
    }
    return true;
  }

  /**
   * Return the client's existing open tab if one exists, without creating a new tab.
   */
  public getExistingTab(profileId: string, clientId: string): OwnedClientTab | null {
    const key = ClientTabManager.makeKey(profileId, clientId);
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
    return [...this.tabsById.values()].some(tab =>
      tab.profileId === profileId && tab.clientId !== clientId && !tab.page.isClosed())
      || [...this.inFlightTabs.keys()].some(key =>
        key.startsWith(`${profileId}:`) && key !== ClientTabManager.makeKey(profileId, clientId));
  }

  public ownedTabs(profileId: string, clientId: string): OwnedClientTab[] {
    return [...this.tabsById.values()].filter(tab =>
      tab.profileId === profileId && tab.clientId === clientId && !tab.isPopup && !tab.page.isClosed());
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
    const key = ClientTabManager.makeKey(profileId, clientId);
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
    const key = ClientTabManager.makeKey(profileId, clientId);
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
    const ids = this.recycledTabIdsByKey.get(ClientTabManager.makeKey(profileId, clientId));
    return Boolean(ids && ids.size > 0);
  }

  private promoteNextActiveTab(profileId: string, clientId: string): OwnedClientTab | null {
    const key = ClientTabManager.makeKey(profileId, clientId);
    const current = this.tabsByKey.get(key);
    if (current && !current.page.isClosed()) {
      return current;
    }
    const surviving = this.ownedTabs(profileId, clientId);
    if (surviving.length === 0) {
      return null;
    }
    const nextBest = surviving.reduce((latest, candidate) =>
      candidate.lastActivityMs >= latest.lastActivityMs ? candidate : latest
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
    this.tabsByKey.set(ClientTabManager.makeKey(tab.profileId, tab.clientId), tab);
    this.store?.setActiveAgentTab?.(tab.profileId, tab.clientId, tab.tabId);
  }

  public async openTab(
    profileId: string,
    clientId: string,
    context: BrowserContext,
    options?: { headless?: boolean; externalBrowser?: boolean; activate?: boolean; taskId?: string; taskPrefixOverride?: string },
  ): Promise<OwnedClientTab> {
    if (this.ownedTabs(profileId, clientId).length >= MAX_TABS_PER_CLIENT_PROFILE) {
      throw new HansonError("VALIDATION_ERROR", "Close one of your tabs before opening another.");
    }
    return this.createTabInternal(profileId, clientId, ClientTabManager.makeKey(profileId, clientId), context, options);
  }

  public async closeOwnedTab(tab: OwnedClientTab): Promise<void> {
    this.assertTabOwnership(tab.page, tab.profileId, tab.clientId);
    const key = ClientTabManager.makeKey(tab.profileId, tab.clientId);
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
   * Re-adopt surviving persisted agent tabs (and popups) after a daemon restart or crash so
   * active agent pages keep their ownership and CDP guards instead of being orphaned as operator tabs.
   *
   * Fail-closed guarantee: if ANY live page's CDP targetId lookup fails or re-attachment fails,
   * returns `complete: false` and NEVER deletes unmatched persisted rows so transient CDP hiccups
   * can never erase ownership or expose another client's tabs as unowned.
   */
  public async reconcilePersistedTabs(
    profileId: string,
    context: BrowserContext,
    options?: { headless?: boolean; externalBrowser?: boolean },
  ): Promise<{ adopted: number; complete: boolean }> {
    const persisted = this.store?.listAgentTabs?.({ profileId }) ?? [];
    if (persisted.length === 0) return { adopted: 0, complete: true };

    const liveByTargetId = new Map<string, Page>();
    let hadLookupFailure = false;
    for (const page of context.pages()) {
      if (page.isClosed()) continue;
      const targetId = await getPageTargetId(page).catch(() => null);
      if (targetId) {
        liveByTargetId.set(targetId, page);
      } else if (!page.isClosed()) {
        hadLookupFailure = true;
      }
    }

    const coordinator = this.getOrCreateCoordinator(
      profileId,
      context,
      options?.externalBrowser === true,
    );
    await coordinator.ensureInstalled();

    let adopted = 0;
    let complete = !hadLookupFailure;
    const staleTabIds: string[] = [];
    const staleOwnedRows: Array<{ profileId: string; clientId: string; tabId: string }> = [];
    // Process primary tabs before popup rows so restored popups can be re-linked onto their opener's interceptor.
    const orderedPersisted = [...persisted].sort((a, b) => {
      const aPop = a.tabId.startsWith("popup:") ? 1 : 0;
      const bPop = b.tabId.startsWith("popup:") ? 1 : 0;
      return aPop - bPop;
    });
    for (const row of orderedPersisted) {
      const client = this.store?.getClient(row.clientId);
      const page = liveByTargetId.get(row.targetId);
      if (!client || client.revokedAt !== null) {
        // HH-63: Check live targets BEFORE deleting DB rows for revoked/missing clients!
        // Surviving pages stay quarantined with preserved ownership so guarded cleanup never
        // treats them as operator-opened unowned tabs, while keeping revoked clients strictly denied.
        if (page && !page.isClosed()) {
          this.quarantinedPages.add(page);
          this.ownerByPage.set(page, { profileId, clientId: row.clientId });
          if (!this.quarantinedByTargetId.has(row.targetId)) {
            this.quarantinedByTargetId.set(row.targetId, {
              tabId: row.tabId,
              targetId: row.targetId,
              profileId,
              clientId: row.clientId,
              page,
            });
            if (typeof page.once === "function") {
              page.once("close", () => {
                this.quarantinedByTargetId.delete(row.targetId);
                if (this.ownerByPage.get(page)?.clientId === row.clientId) {
                  this.ownerByPage.delete(page);
                }
                const browser = page.context?.()?.browser?.();
                const timer = setTimeout(() => {
                  if (browser?.isConnected() !== true) return;
                  try {
                    this.store?.deleteAgentTab?.(row.tabId);
                  } catch {
                    // Ignore if store closed during teardown.
                  }
                }, 25);
                timer.unref?.();
              });
            }
          }
        } else {
          staleTabIds.push(row.tabId);
        }
        continue;
      }
      if (!page || page.isClosed()) {
        // Defer pruning unmatched persisted rows until reconciliation succeeds with zero failures.
        staleTabIds.push(row.tabId);
        staleOwnedRows.push({ profileId: row.profileId, clientId: row.clientId, tabId: row.tabId });
        continue;
      }
      if (this.ownerByPage.has(page) || this.tabsById.has(row.tabId)) {
        continue;
      }
      const isPopupRow = row.tabId.startsWith("popup:");
      const interceptor = this.createInterceptorForTab(profileId, row.clientId, page, context, coordinator);
      try {
        const ownedTab = await this.bindOwnedPage({
          tabId: row.tabId,
          targetId: row.targetId,
          profileId,
          clientId: row.clientId,
          page,
          interceptor,
          headless: options?.headless,
          persist: false,
          isPopup: isPopupRow,
        });
        const key = ClientTabManager.makeKey(profileId, row.clientId);
        if (!isPopupRow) {
          if (row.isActive || !this.tabsByKey.has(key)) {
            this.tabsByKey.set(key, ownedTab);
          }
        } else {
          // Re-link restored popup onto the owner's primary tab so `getAllowedPopups()` and `popupIndex` rediscover it.
          const ownerPrimary = this.tabsByKey.get(key);
          if (ownerPrimary && !ownerPrimary.page.isClosed()) {
            ownerPrimary.interceptor.adoptRestoredPopup(page);
          }
        }
        adopted += 1;
      } catch {
        // Preserve persisted ownership on transient attach failure and mark reconciliation incomplete.
        complete = false;
      }
    }
    if (complete) {
      for (const stale of staleOwnedRows) {
        this.recordRecycledTab(stale.profileId, stale.clientId, stale.tabId);
      }
      for (const staleTabId of staleTabIds) {
        this.store?.deleteAgentTab?.(staleTabId);
      }
    }
    return { adopted, complete };
  }

  private createInterceptorForTab(
    profileId: string,
    clientId: string,
    page: Page,
    context: BrowserContext,
    coordinator: ContextPolicyCoordinator,
  ): PagePolicyInterceptor {
    return new PagePolicyInterceptor({
      profileId,
      clientId,
      page,
      context,
      policy: this.policy,
      coordinator,
      blockedOrigins: this.blockedOrigins,
      onPopupRegistered: (popupTargetId) => {
        // Fail closed if ownership persistence is configured and fails so no surviving popup
        // can ever exist without a durable ownership record across disconnects.
        this.store?.upsertAgentTab?.({
          tabId: `popup:${popupTargetId}`,
          profileId,
          clientId,
          targetId: popupTargetId,
          isActive: false,
        });
      },
      onPopupClosed: (popupTargetId, popupPage) => {
        const browser = popupPage.context().browser();
        const timer = setTimeout(() => {
          if (browser?.isConnected() !== true) return;
          try {
            this.store?.deleteAgentTab?.(`popup:${popupTargetId}`);
          } catch {
            // Ignore if store closed during teardown.
          }
        }, 25);
        timer.unref?.();
      },
    });
  }

  /** Browser privacy boundary: no foreign tab titles, URLs, IDs, owner IDs or timing. */
  public async describeBlockingTabs(
    profileId: string,
    requestingClientId: string,
    contextPages?: readonly Page[],
    startupPage?: Page,
  ): Promise<BlockingTabDescriptor[]> {
    const activePage = this.getExistingTab(profileId, requestingClientId)?.page;
    const pages = contextPages ?? [...this.tabsById.values()]
      .filter(tab => tab.profileId === profileId).map(tab => tab.page);
    const probeOpener = (page: Page): Promise<boolean> => {
      if (typeof page.opener !== "function") return Promise.resolve(false);
      return withBoundedTimeout(1_000, page.opener().then(Boolean), false);
    };
    const entries = await Promise.all(pages.map(async (page): Promise<BlockingTabDescriptor | null> => {
      if (page.isClosed() || page === activePage || page === startupPage) return null;
      const owner = this.getPageOwner(page);
      if (owner?.clientId === requestingClientId && owner.profileId === profileId) {
        const ownedTab = [...this.tabsById.values()].find(
          (tab) => tab.profileId === profileId && tab.clientId === requestingClientId && tab.page === page,
        );
        const ownedPopup = !ownedTab && [...this.tabsById.values()].some(
          (tab) => tab.profileId === profileId && tab.clientId === requestingClientId && tab.interceptor.ownsPopupPage(page),
        );
        return {
          category: "extra_owned_tab",
          ...(ownedTab?.tabId ? { tabId: ownedTab.tabId } : {}),
          ...(ownedTab?.isPopup || ownedPopup ? { isPopup: true } : {}),
        };
      }
      if (owner) {
        return { category: "another_client" };
      }
      const hasOpener = await probeOpener(page);
      return {
        category: "operator_tab_or_popup",
        ...(hasOpener ? { isPopup: true } : {}),
      };
    }));
    return entries.filter((entry): entry is BlockingTabDescriptor => entry !== null);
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

    const key = ClientTabManager.makeKey(profileId, clientId);
    const pending = this.inFlightTabs.get(key);
    if (pending) {
      return pending;
    }

    const creationPromise = this.createTabInternal(profileId, clientId, key, context, options).then(tab => {
      this.selectTab(tab);
      return tab;
    }).finally(
      () => {
        if (this.inFlightTabs.get(key) === creationPromise) {
          this.inFlightTabs.delete(key);
        }
      }
    );
    this.inFlightTabs.set(key, creationPromise);
    return creationPromise;
  }

  private async createTabInternal(
    profileId: string,
    clientId: string,
    key: string,
    context: BrowserContext,
    options?: { headless?: boolean; externalBrowser?: boolean; activate?: boolean; taskId?: string; taskPrefixOverride?: string },
  ): Promise<OwnedClientTab> {
    const coordinator = this.getOrCreateCoordinator(profileId, context, options?.externalBrowser === true);
    await coordinator.ensureInstalled();

    const { page, interceptor } = await coordinator.createOwnedPage(
      (createdPage) => this.createInterceptorForTab(profileId, clientId, createdPage, context, coordinator),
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
    return this.bindOwnedPage({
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

  private async bindOwnedPage(params: {
    tabId: string;
    targetId?: string;
    profileId: string;
    clientId: string;
    page: Page;
    interceptor: PagePolicyInterceptor;
    headless?: boolean;
    persist: boolean;
    isPopup?: boolean;
    activate?: boolean;
  }): Promise<OwnedClientTab> {
    const { tabId, targetId, profileId, clientId, page, interceptor, headless, persist, isPopup, activate } = params;
    const key = ClientTabManager.makeKey(profileId, clientId);

    // Keep bounded, secret-redacted console & origin+pathname network ring buffers per Page
    // (attached ONLY after interceptor.ensureAttached() succeeds so failed attaches leak zero listeners — HH-60).
    const errors = {consoleErrors:0, networkErrors:0};
    const popupEmulationCdp = new WeakMap<Page, CDPSession>();
    const popupEmulationSessions = new Set<CDPSession>();
    const ownedTab: OwnedClientTab = {
      tabId,
      ...(targetId ? { targetId } : {}),
      errors,
      emulationCdp: null,
      popupEmulationCdp,
      popupEmulationSessions,
      profileId,
      clientId,
      page,
      interceptor,
      isPopup: isPopup === true,
      lastActivityMs: Date.now(),
      lastHttpStatus: null,
      pendingDialog: null,
      pendingDialogId: null,
      armedDialog: null,
      lastHandledDialog: null,
    };

    // Arm both context routing and page CDP Fetch/WebSocket interception BEFORE registering
    // telemetry or dialog listeners so repeated attach failures never leak callbacks on live pages (HH-60).
    try {
      await interceptor.ensureAttached();
    } catch (error) {
      if (persist) {
        // Newly created tab failed to attach guards — close it so no unguarded tab escapes.
        await interceptor.closeAgentPages().catch(() => {});
      } else {
        // Re-adopting an existing surviving tab failed transiently — detach without destroying the tab.
        await interceptor.detach().catch(() => {});
      }
      throw error;
    }

    const telemetry = getOrAttachPageTelemetry(page);
    ownedTab.telemetry = telemetry;
    this.tabsById.set(ownedTab.tabId, ownedTab);
    this.ownerByPage.set(page, { profileId, clientId });

    const syncErrorCounts = () => {
      const counts = telemetry.getErrorCounts();
      errors.consoleErrors = counts.consoleErrors;
      errors.networkErrors = counts.networkErrors;
    };
    const onDialog = (dialog: Dialog) => {
      if (ownedTab.armedDialog) {
        const rule = ownedTab.armedDialog;
        ownedTab.armedDialog = null;
        ownedTab.lastHandledDialog = {
          dialogType: dialog.type(),
          message: dialog.message().slice(0, 240),
          action: rule.action,
        };
        if (rule.action === "accept") {
          void dialog.accept(rule.promptText).catch(() => {});
        } else {
          void dialog.dismiss().catch(() => {});
        }
        return;
      }

      if (ownedTab.pendingDialog) {
        void ownedTab.pendingDialog.dismiss().catch(() => {});
      }
      ownedTab.pendingDialog = dialog;
      ownedTab.pendingDialogId = `dlg_${randomUUID()}`;
    };
    const onFrameNavigated = (frame: unknown) => {
      if (frame === page.mainFrame()) ownedTab.softAuthRedirectUrl = undefined;
    };
    const onMainResponse = (response: { frame: () => unknown; status: () => number; request?: () => { isNavigationRequest(): boolean } }) => {
      try {
        if (response.frame() === page.mainFrame() && response.request?.().isNavigationRequest() !== false) {
          ownedTab.lastHttpStatus = response.status();
        }
      } catch {
        // Ignore responses arriving during tab teardown.
      }
    };
    let onPopup: ((popup: Page) => void) | null = null;
    let onClose: (() => void) | null = null;
    let disposed = false;
    const disposeListeners = () => {
      if (disposed) return;
      disposed = true;
      disposePageTelemetry(page);
      for (const popup of interceptor.getAllowedPopups()) disposePageTelemetry(popup);
      syncErrorCounts();
      if (ownedTab.emulationCdp) {
        const cdp = ownedTab.emulationCdp;
        ownedTab.emulationCdp = null;
        void cdp.detach().catch(() => {});
      }
      if (ownedTab.popupEmulationSessions && ownedTab.popupEmulationSessions.size > 0) {
        for (const cdp of ownedTab.popupEmulationSessions) {
          void cdp.detach().catch(() => {});
        }
        ownedTab.popupEmulationSessions.clear();
      }
      page.off?.("dialog", onDialog);
      page.off?.("framenavigated", onFrameNavigated);
      page.off?.("response", onMainResponse);
      if (onPopup) page.off?.("popup", onPopup);
      if (onClose) page.off?.("close", onClose);
    };

    page.on("dialog", onDialog);
    this.listenerDisposers.set(ownedTab, disposeListeners);

    if (persist && this.store?.upsertAgentTab) {
      try {
        if (!targetId) {
          throw new HansonError("BROWSER_UNAVAILABLE", "Missing CDP target ID for new agent tab.");
        }
        const shouldPersistActive = !isPopup && (activate !== false || !this.getExistingTab(profileId, clientId));
        this.store.upsertAgentTab({
          tabId: ownedTab.tabId,
          profileId,
          clientId,
          targetId,
          isActive: shouldPersistActive,
        });
      } catch (error) {
        disposeListeners();
        await interceptor.closeAgentPages().catch(() => {});
        this.tabsById.delete(ownedTab.tabId);
        this.ownerByPage.delete(page);
        throw error;
      }
    }

    // On headed / attached browser tabs, arm lightweight zero-PII human activity detection
    // so co-browsing automatically yields to the operator and seamlessly auto-resumes on idle.
    let tracker: TabHumanActivityTracker | null = null;
    if (headless !== true) {
      tracker = new TabHumanActivityTracker();
      ownedTab.humanActivity = tracker;
      await tracker.attachToPage(page).catch(() => {});
    }
    // Always attach dedicated per-popup telemetry immediately on popup creation (headed OR headless)
    // so popup console/network activity is captured cleanly in isolation from the opener tab.
    onPopup = (popup: Page) => {
      getOrAttachPageTelemetry(popup);
      if (tracker) {
        void tracker.attachToPage(popup).catch(() => {});
      }
    };
    page.on?.("popup", onPopup);

    page.on("framenavigated", onFrameNavigated);

    // Track main-frame HTTP response status for accurate auth health detection (401/403).
    page.on("response", onMainResponse);

    onClose = () => {
      disposeListeners();
      const wasActive = this.tabsByKey.get(key) === ownedTab;
      if (wasActive) {
        this.tabsByKey.delete(key);
      }
      this.tabsById.delete(ownedTab.tabId);
      this.ownerByPage.delete(page);
      // Playwright fires synthetic `page.close` events BEFORE flipping `browser.isConnected()` to false
      // during CDP disconnect (`browser.close()` / daemon crash). Check on the next turn so genuine
      // live tab closures prune SQLite and promote a surviving tab while CDP disconnects preserve `agent_tabs`!
      const browser = page.context().browser();
      const timer = setTimeout(() => {
        if (browser?.isConnected() !== true) return;
        try {
          this.store?.deleteAgentTab?.(ownedTab.tabId);
          if (wasActive && !this.tabsByKey.has(key)) {
            this.promoteNextActiveTab(profileId, clientId);
          }
        } catch {
          // Ignore if the SQLite store was already closed during daemon shutdown.
        }
      }, 25);
      timer.unref?.();
    };
    page.once("close", onClose);

    return ownedTab;
  }

  /**
   * Drop in-memory tab bindings after an unexpected browser/CDP disconnect WITHOUT deleting
   * persisted SQLite `agent_tabs` rows so surviving tabs can be re-adopted on reconnect.
   */
  public async releaseProfileInMemory(profileId: string): Promise<void> {
    const matching: OwnedClientTab[] = [];
    for (const [tabId, tab] of this.tabsById.entries()) {
      if (tab.profileId === profileId) {
        matching.push(tab);
        this.tabsById.delete(tabId);
        this.tabsByKey.delete(ClientTabManager.makeKey(profileId, tab.clientId));
        this.ownerByPage.delete(tab.page);
      }
    }
    await Promise.all(
      matching.map(async (tab) => {
        this.listenerDisposers.get(tab)?.();
        await tab.humanActivity?.detachAll().catch(() => {});
        await tab.interceptor.detach().catch(() => {});
      }),
    );
    const coordinator = this.coordinatorsByProfile.get(profileId);
    if (coordinator) {
      this.coordinatorsByProfile.delete(profileId);
      await coordinator.uninstall().catch(() => {});
    }
  }

  /**
   * Close all agent tabs for a single profile, then release their in-memory bindings and
   * CDP interceptors. Operator tabs and the browser process itself are left running.
   */
  private disposeTabListeners(tabs: OwnedClientTab[]): void {
    for (const tab of tabs) {
      this.listenerDisposers.get(tab)?.();
    }
  }

  public async releaseProfile(profileId: string): Promise<void> {
    const matching: OwnedClientTab[] = [];
    for (const [tabId, tab] of this.tabsById.entries()) {
      if (tab.profileId === profileId) {
        matching.push(tab);
        this.tabsById.delete(tabId);
        this.tabsByKey.delete(ClientTabManager.makeKey(profileId, tab.clientId));
        this.ownerByPage.delete(tab.page);
      }
    }

    this.disposeTabListeners(matching);
    await ClientTabManager.closeAndDetach(matching);
    for (const tab of matching) {
      // Only erase durable ownership when closure is confirmed; surviving pages stay persisted for recovery.
      if (tab.page.isClosed()) {
        this.store?.deleteAgentTab?.(tab.tabId);
      }
    }

    const coordinator = this.coordinatorsByProfile.get(profileId);
    if (coordinator) {
      this.coordinatorsByProfile.delete(profileId);
      await coordinator.uninstall().catch(() => {});
    }
  }

  /**
   * Close every agent tab and release all bindings across profiles during `detachAll()`.
   */
  public async releaseAll(): Promise<void> {
    const tabs = Array.from(this.tabsById.values());
    this.tabsById.clear();
    this.tabsByKey.clear();
    this.ownerByPage.clear();

    this.disposeTabListeners(tabs);
    await ClientTabManager.closeAndDetach(tabs);
    for (const tab of tabs) {
      // Only erase durable ownership when closure is confirmed; surviving pages stay persisted for recovery.
      if (tab.page.isClosed()) {
        this.store?.deleteAgentTab?.(tab.tabId);
      }
    }

    const coordinators = Array.from(this.coordinatorsByProfile.values());
    this.coordinatorsByProfile.clear();
    await Promise.all(coordinators.map((coord) => coord.uninstall().catch(() => {})));
  }

  /**
   * Release in-memory bindings, listeners, human-activity trackers, interceptors, and
   * coordinators WITHOUT closing agent pages or deleting persisted `agent_tabs` rows so
   * the next daemon after an `idle_memory_recycle` restart re-adopts the exact same tabs.
   */
  public async detachAllPreservingPages(): Promise<void> {
    const tabs = Array.from(this.tabsById.values());
    this.tabsById.clear();
    this.tabsByKey.clear();
    this.ownerByPage.clear();

    this.disposeTabListeners(tabs);
    await Promise.all(
      tabs.map(async (tab) => {
        await tab.humanActivity?.detachAll().catch(() => {});
        await tab.interceptor.detach().catch(() => {});
      }),
    );

    const coordinators = Array.from(this.coordinatorsByProfile.values());
    this.coordinatorsByProfile.clear();
    await Promise.all(coordinators.map((coord) => coord.uninstall().catch(() => {})));
  }

  /**
   * Close agent pages one at a time (closing in parallel could race the keep-alive check that
   * protects the browser's last window), then detach every interceptor.
   */
  private static async closeAndDetach(tabs: OwnedClientTab[]): Promise<void> {
    for (const tab of tabs) {
      await tab.humanActivity?.detachAll().catch(() => {});
      await tab.interceptor.closeAgentPages().catch(() => {});
    }
    await Promise.all(tabs.map((tab) => tab.interceptor.detach().catch(() => {})));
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
