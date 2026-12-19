import crypto from "node:crypto";
import type { BrowserContext, Dialog, Page } from "playwright-core";
import { HansonError, type IPolicyEvaluator } from "../contracts";
import { classifyInternalChromePolicy } from "./internal-page-hints";
import {
  ContextPolicyCoordinator,
  PagePolicyInterceptor,
  type BlockedOriginTracker,
} from "./interceptor";

export interface BlockingTabDescriptor {
  tabId: string;
  url: string;
  title: string | null;
  ownerClientId: string | null;
  isPopup: boolean;
  lastActivityMs: number | null;
}

function sanitizeTabUrl(rawUrl: string): string {
  const internalClass = classifyInternalChromePolicy(rawUrl);
  if (internalClass === "locked_sensitive") return "browser://restricted";
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return `${parsed.origin}${parsed.pathname}`;
    }
    if (parsed.protocol === "about:" || parsed.protocol === "chrome:" || parsed.protocol === "edge:" || parsed.protocol === "chrome-error:") {
      return `${parsed.protocol}//${parsed.hostname}${parsed.pathname === "/" ? "" : parsed.pathname}`;
    }
    return `${parsed.protocol}//redacted`;
  } catch {
    return "about:blank";
  }
}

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
  errors?: {consoleErrors:number; networkErrors:number};
  pendingDialog: Dialog | null;
  armedDialog: ArmedDialogRule | null;
  lastHandledDialog: HandledDialogSummary | null;
}

/**
 * Enforces strict per-client tab isolation within shared browser profiles.
 * Each `(profileId, clientId)` pair owns a dedicated Playwright `Page` and its
 * own live `PagePolicyInterceptor`, ensuring concurrent agents cannot inspect,
 * navigate, or mutate each other's tabs.
 */
export class ClientTabManager {
  private readonly policy: IPolicyEvaluator;
  private readonly blockedOrigins?: BlockedOriginTracker;
  private readonly tabsByKey = new Map<string, OwnedClientTab>();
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
    for (const tab of this.tabsByKey.values()) {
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
    const ownKey = ClientTabManager.makeKey(profileId, clientId);
    const prefix = `${profileId}:`;
    for (const [key, tab] of this.tabsByKey.entries()) {
      if (key.startsWith(prefix) && key !== ownKey && !tab.page.isClosed()) {
        return true;
      }
    }
    for (const key of this.inFlightTabs.keys()) {
      if (key.startsWith(prefix) && key !== ownKey) {
        return true;
      }
    }
    return false;
  }

  /**
   * Collect sanitized blocking-tab diagnostics for a profile so agents can explain
   * what tab/popup is blocking an operation without exposing query secrets or sensitive internals.
   */
  public async describeBlockingTabs(
    profileId: string,
    requestingClientId: string,
    contextPages?: readonly Page[],
  ): Promise<BlockingTabDescriptor[]> {
    const descriptors: BlockingTabDescriptor[] = [];
    const seenPages = new Set<Page>();
    const ownKey = ClientTabManager.makeKey(profileId, requestingClientId);
    const prefix = `${profileId}:`;

    for (const [key, tab] of this.tabsByKey.entries()) {
      if (!key.startsWith(prefix) || key === ownKey || tab.page.isClosed()) continue;
      seenPages.add(tab.page);
      const rawUrl = tab.page.url();
      const restricted = classifyInternalChromePolicy(rawUrl) === "locked_sensitive";
      const title = restricted
        ? null
        : await tab.page.title().then((t) => t.trim().slice(0, 80) || null).catch(() => null);
      descriptors.push({
        tabId: tab.tabId,
        url: sanitizeTabUrl(rawUrl),
        title,
        ownerClientId: tab.clientId,
        isPopup: tab.isPopup,
        lastActivityMs: tab.lastActivityMs,
      });
    }

    if (contextPages) {
      const ownTab = this.getExistingTab(profileId, requestingClientId);
      if (ownTab) seenPages.add(ownTab.page);
      let idx = 0;
      for (const page of contextPages) {
        idx += 1;
        if (page.isClosed() || seenPages.has(page)) continue;
        const rawUrl = page.url();
        if (rawUrl === "about:blank" || /^chrome:\/\/newtab\/?(?:[?#].*)?$/.test(rawUrl)) continue;
        const restricted = classifyInternalChromePolicy(rawUrl) === "locked_sensitive";
        const title = restricted
          ? null
          : await page.title().then((t) => t.trim().slice(0, 80) || null).catch(() => null);
        const hasOpener = await page.opener().then((o) => o !== null).catch(() => false);
        descriptors.push({
          tabId: `ext-${idx}`,
          url: sanitizeTabUrl(rawUrl),
          title,
          ownerClientId: null,
          isPopup: hasOpener,
          lastActivityMs: null,
        });
      }
    }

    return descriptors;
  }

  /**
   * Return the client's dedicated tab for `profileId`, creating and arming its
   * default-deny policy interceptor before any navigation occurs.
   * Deduplicates concurrent creation per (profileId, clientId) to prevent duplicate pages.
   */
  public async getOrCreateTab(
    profileId: string,
    clientId: string,
    context: BrowserContext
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

    const creationPromise = this.createTabInternal(profileId, clientId, key, context).finally(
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
    context: BrowserContext
  ): Promise<OwnedClientTab> {
    const coordinator = this.getOrCreateCoordinator(profileId, context);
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

    this.tabsByKey.set(key, ownedTab);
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
    await interceptor.ensureAttached();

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
    for (const [key, tab] of this.tabsByKey.entries()) {
      if (tab.profileId === profileId) {
        matching.push(tab);
        this.tabsByKey.delete(key);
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
    const tabs = Array.from(this.tabsByKey.values());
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
      await tab.interceptor.closeAgentPages().catch(() => {});
    }
    await Promise.all(tabs.map((tab) => tab.interceptor.detach().catch(() => {})));
  }

  private getOrCreateCoordinator(
    profileId: string,
    context: BrowserContext
  ): ContextPolicyCoordinator {
    const existing = this.coordinators.get(context);
    if (existing) {
      this.coordinatorsByProfile.set(profileId, existing);
      return existing;
    }

    const coordinator = new ContextPolicyCoordinator(context, this.policy);
    this.coordinators.set(context, coordinator);
    this.coordinatorsByProfile.set(profileId, coordinator);
    return coordinator;
  }
}
