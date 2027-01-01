import type { BrowserContext, CDPSession, Page } from "playwright-core";
import { HansonError, type IPolicyEvaluator, type IStateStore } from "../../contracts";
import { TabHumanActivityTracker } from "../human-activity";
import {
  PagePolicyInterceptor,
  type BlockedOriginTracker,
  type ContextPolicyCoordinator,
} from "../interceptor";
import { withBoundedTimeout } from "../page/common";
import { disposePageTelemetry, getOrAttachPageTelemetry } from "../page/page-telemetry";
import { createTabDialogHandler } from "./dialogs";
import { makeTabKey, type BlockingTabDescriptor, type OwnedClientTab } from "./types";

export interface InterceptorFactoryParams {
  profileId: string;
  clientId: string;
  page: Page;
  context: BrowserContext;
  coordinator: ContextPolicyCoordinator;
  policy: IPolicyEvaluator;
  blockedOrigins?: BlockedOriginTracker;
  store?: IStateStore;
}

export function createInterceptorForTab(params: InterceptorFactoryParams): PagePolicyInterceptor {
  const { profileId, clientId, page, context, coordinator, policy, blockedOrigins, store } = params;
  return new PagePolicyInterceptor({
    profileId,
    clientId,
    page,
    context,
    policy,
    coordinator,
    blockedOrigins,
    onPopupRegistered: (popupTargetId) => {
      // Fail closed if ownership persistence is configured and fails so no surviving popup
      // can ever exist without a durable ownership record across disconnects.
      store?.upsertAgentTab?.({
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
          store?.deleteAgentTab?.(`popup:${popupTargetId}`);
        } catch {
          // Ignore if store closed during teardown.
        }
      }, 25);
      timer.unref?.();
    },
  });
}

export interface BindOwnedPageDeps {
  policy: IPolicyEvaluator;
  tabsByKey: Map<string, OwnedClientTab>;
  tabsById: Map<string, OwnedClientTab>;
  ownerByPage: Map<Page, { profileId: string; clientId: string }>;
  listenerDisposers: WeakMap<OwnedClientTab, () => void>;
  store?: IStateStore;
  getExistingTab: (profileId: string, clientId: string) => OwnedClientTab | null;
  promoteNextActiveTab: (profileId: string, clientId: string) => OwnedClientTab | null;
}

export interface BindOwnedPageParams {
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
}

export async function bindOwnedPage(
  deps: BindOwnedPageDeps,
  params: BindOwnedPageParams,
): Promise<OwnedClientTab> {
  const { tabId, targetId, profileId, clientId, page, interceptor, headless, persist, isPopup, activate } = params;
  const key = makeTabKey(profileId, clientId);

  // Keep bounded, secret-redacted console & origin+pathname network ring buffers per Page
  // (attached ONLY after interceptor.ensureAttached() succeeds so failed attaches leak zero listeners — HH-60).
  const errors = { consoleErrors: 0, networkErrors: 0 };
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
  deps.tabsById.set(ownedTab.tabId, ownedTab);
  deps.ownerByPage.set(page, { profileId, clientId });

  const syncErrorCounts = () => {
    const counts = telemetry.getErrorCounts();
    errors.consoleErrors = counts.consoleErrors;
    errors.networkErrors = counts.networkErrors;
  };
  const onDialog = createTabDialogHandler(ownedTab, deps.tabsById, deps.policy);
  const onFrameNavigated = (frame: unknown) => {
    if (frame === page.mainFrame()) ownedTab.softAuthRedirectUrl = undefined;
  };
  const onMainResponse = (response: {
    frame: () => unknown;
    status: () => number;
    request?: () => { isNavigationRequest(): boolean };
  }) => {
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
  deps.listenerDisposers.set(ownedTab, disposeListeners);

  if (persist && deps.store?.upsertAgentTab) {
    try {
      if (!targetId) {
        throw new HansonError("BROWSER_UNAVAILABLE", "Missing CDP target ID for new agent tab.");
      }
      const shouldPersistActive = !isPopup && (activate !== false || !deps.getExistingTab(profileId, clientId));
      deps.store.upsertAgentTab({
        tabId: ownedTab.tabId,
        profileId,
        clientId,
        targetId,
        isActive: shouldPersistActive,
      });
    } catch (error) {
      disposeListeners();
      await interceptor.closeAgentPages().catch(() => {});
      deps.tabsById.delete(ownedTab.tabId);
      deps.ownerByPage.delete(page);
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
    const wasActive = deps.tabsByKey.get(key) === ownedTab;
    if (wasActive) {
      deps.tabsByKey.delete(key);
    }
    deps.tabsById.delete(ownedTab.tabId);
    deps.ownerByPage.delete(page);
    // Playwright fires synthetic `page.close` events BEFORE flipping `browser.isConnected()` to false
    // during CDP disconnect (`browser.close()` / daemon crash). Check on the next turn so genuine
    // live tab closures prune SQLite and promote a surviving tab while CDP disconnects preserve `agent_tabs`!
    const browser = page.context().browser();
    const timer = setTimeout(() => {
      if (browser?.isConnected() !== true) return;
      try {
        deps.store?.deleteAgentTab?.(ownedTab.tabId);
        if (wasActive && !deps.tabsByKey.has(key)) {
          deps.promoteNextActiveTab(profileId, clientId);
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

/** Browser privacy boundary: no foreign tab titles, URLs, IDs, owner IDs or timing. */
export async function describeBlockingTabsForProfile(params: {
  profileId: string;
  requestingClientId: string;
  activePage?: Page;
  contextPages?: readonly Page[];
  startupPage?: Page;
  tabsById: Map<string, OwnedClientTab>;
  getPageOwner: (page: Page) => { profileId: string; clientId: string } | null;
}): Promise<BlockingTabDescriptor[]> {
  const { profileId, requestingClientId, activePage, contextPages, startupPage, tabsById, getPageOwner } = params;
  const pages =
    contextPages ??
    [...tabsById.values()].filter((tab) => tab.profileId === profileId).map((tab) => tab.page);
  const probeOpener = (page: Page): Promise<boolean> => {
    if (typeof page.opener !== "function") return Promise.resolve(false);
    return withBoundedTimeout(1_000, page.opener().then(Boolean), false);
  };
  const entries = await Promise.all(
    pages.map(async (page): Promise<BlockingTabDescriptor | null> => {
      if (page.isClosed() || page === activePage || page === startupPage) return null;
      const owner = getPageOwner(page);
      if (owner?.clientId === requestingClientId && owner.profileId === profileId) {
        const ownedTab = [...tabsById.values()].find(
          (tab) => tab.profileId === profileId && tab.clientId === requestingClientId && tab.page === page,
        );
        const ownedPopup =
          !ownedTab &&
          [...tabsById.values()].some(
            (tab) =>
              tab.profileId === profileId &&
              tab.clientId === requestingClientId &&
              tab.interceptor.ownsPopupPage(page),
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
    }),
  );
  return entries.filter((entry): entry is BlockingTabDescriptor => entry !== null);
}
