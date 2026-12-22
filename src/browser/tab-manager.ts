import crypto from "node:crypto";
import type { BrowserContext, Dialog, Page } from "playwright-core";
import { HansonError, type IPolicyEvaluator } from "../contracts";
import {
  ContextPolicyCoordinator,
  PagePolicyInterceptor,
  type BlockedOriginTracker,
} from "./interceptor";
import { TabHumanActivityTracker } from "./human-activity";

export interface BlockingTabDescriptor {
  category: "another_client" | "extra_owned_tab" | "operator_tab_or_popup";
}

const MAX_TABS_PER_CLIENT_PROFILE = 8;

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
  profileId: string;
  clientId: string;
  page: Page;
  interceptor: PagePolicyInterceptor;
  isPopup: boolean;
  lastActivityMs: number;
  lastHttpStatus: number | null;
  softAuthRedirectUrl?: string;
  errors?: {consoleErrors:number; networkErrors:number};
  pendingDialog: Dialog | null;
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
  private readonly tabsByKey = new Map<string, OwnedClientTab>();
  private readonly tabsById = new Map<string, OwnedClientTab>();
  private readonly ownerByPage = new Map<Page, { profileId: string; clientId: string }>();
  private readonly coordinators = new WeakMap<BrowserContext, ContextPolicyCoordinator>();
  private readonly coordinatorsByProfile = new Map<string, ContextPolicyCoordinator>();
  private readonly inFlightTabs = new Map<string, Promise<OwnedClientTab>>();

  constructor(policy: IPolicyEvaluator, blockedOrigins?: BlockedOriginTracker) {
    this.policy = policy;
    this.blockedOrigins = blockedOrigins;
  }

  public localErrors(profileId: string) {
    const totals = {consoleErrors:0, networkErrors:0};
    for (const tab of this.tabsById.values()) {
      if (tab.profileId !== profileId || !tab.errors) continue;
      totals.consoleErrors += tab.errors.consoleErrors;
      totals.networkErrors += tab.errors.networkErrors;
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
    if (!owner) {
      throw new HansonError(
        "TAB_OWNERSHIP_VIOLATION",
        "Requested browser tab is not owned by this client",
        { profileId, clientId }
      );
    }

    if (owner.profileId !== profileId || owner.clientId !== clientId) {
      throw new HansonError(
        "TAB_OWNERSHIP_VIOLATION",
        "Client is not permitted to access another client's browser tab",
        { profileId, clientId }
      );
    }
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
      tab.profileId === profileId && tab.clientId === clientId && !tab.page.isClosed());
  }

  public requireOwnedTab(profileId: string, clientId: string, tabId: string): OwnedClientTab {
    const tab = this.tabsById.get(tabId);
    if (!tab || tab.profileId !== profileId || tab.clientId !== clientId || tab.page.isClosed()) {
      throw new HansonError("TAB_OWNERSHIP_VIOLATION", "Requested tab is not available to this client.");
    }
    this.assertTabOwnership(tab.page, profileId, clientId);
    return tab;
  }

  public selectTab(tab: OwnedClientTab): void {
    this.assertTabOwnership(tab.page, tab.profileId, tab.clientId);
    this.tabsByKey.set(ClientTabManager.makeKey(tab.profileId, tab.clientId), tab);
  }

  public async openTab(
    profileId: string,
    clientId: string,
    context: BrowserContext,
    options?: { headless?: boolean; externalBrowser?: boolean },
  ): Promise<OwnedClientTab> {
    if (this.ownedTabs(profileId, clientId).length >= MAX_TABS_PER_CLIENT_PROFILE) {
      throw new HansonError("VALIDATION_ERROR", "Close one of your tabs before opening another.");
    }
    return this.createTabInternal(profileId, clientId, ClientTabManager.makeKey(profileId, clientId), context, options);
  }

  public async closeOwnedTab(tab: OwnedClientTab): Promise<void> {
    this.assertTabOwnership(tab.page, tab.profileId, tab.clientId);
    await tab.humanActivity?.detachAll().catch(() => {});
    await tab.interceptor.closeAgentPages();
    if (!tab.page.isClosed()) {
      throw new HansonError("BROWSER_UNAVAILABLE", "Tab could not be closed. Inspect live state before retrying.");
    }
    await tab.interceptor.detach().catch(() => {});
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
    return pages.flatMap<BlockingTabDescriptor>(page => {
      if (page.isClosed() || page === activePage || page === startupPage) return [];
      const owner = this.ownerByPage.get(page);
      return [{ category: owner?.clientId === requestingClientId && owner.profileId === profileId
        ? "extra_owned_tab" : owner ? "another_client" : "operator_tab_or_popup" }];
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
    options?: { headless?: boolean; externalBrowser?: boolean },
  ): Promise<OwnedClientTab> {
    const coordinator = this.getOrCreateCoordinator(profileId, context, options?.externalBrowser === true);
    await coordinator.ensureInstalled();

    const { page, interceptor } = await coordinator.createOwnedPage(
      (createdPage) =>
        new PagePolicyInterceptor({
          profileId,
          clientId,
          page: createdPage,
          context,
          policy: this.policy,
          coordinator,
          blockedOrigins: this.blockedOrigins,
        })
    );

    // Keep counts for the lifetime of this tab only. Never retain console text or request URLs.
    const errors = {consoleErrors:0, networkErrors:0};
    page.on("console", message => { if (message.type() === "error") errors.consoleErrors++; });
    page.on("pageerror", () => { errors.consoleErrors++; });
    page.on("requestfailed", () => { errors.networkErrors++; });
    page.on("response", response => { if (response.status() >= 400) errors.networkErrors++; });
    const ownedTab: OwnedClientTab = {
      tabId: crypto.randomUUID().slice(0, 12),
      errors,
      profileId,
      clientId,
      page,
      interceptor,
      isPopup: false,
      lastActivityMs: Date.now(),
      lastHttpStatus: null,
      pendingDialog: null,
      armedDialog: null,
      lastHandledDialog: null,
    };

    this.tabsById.set(ownedTab.tabId, ownedTab);
    this.ownerByPage.set(page, { profileId, clientId });

    // Handle native JS alert/confirm/prompt dialogs via armed rule or hold as pendingDialog.
    page.on("dialog", (dialog) => {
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
    });

    // Arm both context routing and page CDP Fetch/WebSocket interception before returning the tab.
    try {
      await interceptor.ensureAttached();
    } catch (error) {
      await interceptor.closeAgentPages().catch(() => {});
      this.tabsById.delete(ownedTab.tabId);
      this.ownerByPage.delete(page);
      throw error;
    }

    // On headed / attached browser tabs, arm lightweight zero-PII human activity detection
    // so co-browsing automatically yields to the operator and seamlessly auto-resumes on idle.
    if (options?.headless !== true) {
      const tracker = new TabHumanActivityTracker();
      ownedTab.humanActivity = tracker;
      await tracker.attachToPage(page).catch(() => {});
      page.on("popup", (popup) => {
        void tracker.attachToPage(popup).catch(() => {});
      });
    }

    page.on("framenavigated", frame => {
      if (frame === page.mainFrame()) ownedTab.softAuthRedirectUrl = undefined;
    });

    // Track main-frame HTTP response status for accurate auth health detection (401/403).
    page.on("response", (response) => {
      try {
        if (response.frame() === page.mainFrame()) {
          ownedTab.lastHttpStatus = response.status();
        }
      } catch {
        // Ignore responses arriving during tab teardown.
      }
    });

    page.once("close", () => {
      if (this.tabsByKey.get(key) === ownedTab) {
        this.tabsByKey.delete(key);
      }
      this.tabsById.delete(ownedTab.tabId);
      this.ownerByPage.delete(page);
    });

    return ownedTab;
  }

  /**
   * Close all agent tabs for a single profile, then release their in-memory bindings and
   * CDP interceptors. Operator tabs and the browser process itself are left running.
   */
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

    await ClientTabManager.closeAndDetach(matching);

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

    await ClientTabManager.closeAndDetach(tabs);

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
