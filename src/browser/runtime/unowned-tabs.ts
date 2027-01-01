import type { BrowserContext, Page } from "playwright-core";
import { HansonError } from "../../contracts";
import { resolveControls } from "../../contracts/controls";
import { TabHumanActivityTracker } from "../human-activity";
import { getPageTargetId, type AttachedBrowserHandle } from "../launcher";
import { withBoundedTimeout } from "../page/common";
import type { RuntimeContext } from "./types";

const CONTROL_PROBE_TIMEOUT_MS = 1_500;

export function isInternalNonClosableUrl(rawUrl: string): boolean {
  return /^(?:chrome|devtools|edge|brave|chrome-extension|vivaldi):/i.test(rawUrl.trim());
}

/**
 * Closing an unowned tab is a destructive write action: require BOTH navigation read access AND
 * effective write permission on that origin (blocks read-only clients, `write: false`, `interactMode: "deny"`,
 * and Ask-only origins from silently closing operator tabs).
 */
export function canModifyUnownedOrigin(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  rawUrl: string,
): boolean {
  if (!ctx.policy.evaluateNavigation(clientId, profileId, rawUrl).allowed) {
    return false;
  }
  const writeDecision = ctx.policy.evaluateInteraction({
    clientId,
    profileId,
    currentUrl: rawUrl,
    actionType: "click",
    targetHash: "unowned_tab_close",
  });
  return writeDecision.allowed;
}

export function isAnyUnownedHumanActiveOnContext(
  unownedActivityTrackers: WeakMap<Page, TabHumanActivityTracker>,
  context: BrowserContext,
): boolean {
  for (const page of context.pages()) {
    if (page.isClosed()) continue;
    const tracker = unownedActivityTrackers.get(page);
    if (tracker?.isHumanActive(page)) {
      return true;
    }
  }
  return false;
}

export async function isUnownedPageHumanActive(
  ctx: RuntimeContext,
  page: Page,
  headless: boolean,
): Promise<boolean> {
  if (headless) {
    return false;
  }
  let tracker = ctx.unownedActivityTrackers.get(page);
  if (!tracker) {
    // Store the tracker BEFORE awaiting CDP attach so concurrent callers share one instance
    // and never overwrite or lose human-input signals recorded on the page.
    tracker = new TabHumanActivityTracker();
    ctx.unownedActivityTrackers.set(page, tracker);
    if (typeof page.once === "function") {
      page.once("close", () => {
        if (ctx.unownedActivityTrackers.get(page) === tracker) {
          ctx.unownedActivityTrackers.delete(page);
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

export async function collectUnownedTabs(
  ctx: RuntimeContext,
  clientId: string,
  profileId: string,
  handle: AttachedBrowserHandle,
): Promise<Array<{ tabId: string; origin: string | null; idle: boolean; page: Page }>> {
  const profile = ctx.store?.getProfile(profileId);
  if (profile?.isProtected || profile?.unmanaged) {
    return [];
  }
  // Fail closed if persisted-tab reconciliation did not complete cleanly (another client's tabs may still be unadopted).
  if (!ctx.reconciledCompleteContexts.has(handle.context)) {
    return [];
  }
  const takeoverPage = ctx.takeoverSessions.profiles.pages.get(profileId) ?? null;
  const candidates: Array<{ page: Page; origin: string }> = [];
  for (const page of handle.context.pages()) {
    if (page.isClosed()) continue;
    if (ctx.tabs.getPageOwner(page) !== null || ctx.tabs.isQuarantinedPage(page)) continue;
    if (takeoverPage && page === takeoverPage) continue;
    const rawUrl = page.url();
    if (isInternalNonClosableUrl(rawUrl)) continue;
    const isBlank = rawUrl === "about:blank" || rawUrl === "";
    // Never flag Chrome's single blank keep-alive tab as unowned clutter.
    if (isBlank) continue;
    if (!canModifyUnownedOrigin(ctx, clientId, profileId, rawUrl)) continue;
    const origin = ctx.policy.normalizeOrigin(rawUrl);
    if (!origin) continue;
    candidates.push({ page, origin });
  }
  const probed = await Promise.all(
    candidates.map(async ({ page, origin }) => {
      const targetId = await withBoundedTimeout(CONTROL_PROBE_TIMEOUT_MS, getPageTargetId(page), null);
      if (!targetId) return null;
      const activeNow = await isUnownedPageHumanActive(ctx, page, handle.state.headless);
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

export async function runtimeCloseUnownedTab(
  ctx: RuntimeContext,
  clientId: string,
  safeId: string,
  tabId: string,
  options: { confirmUnowned?: boolean; expectedOrigin?: string } | undefined,
  assertLifecycleAllowed: () => void,
  requireAttached: () => Promise<AttachedBrowserHandle>,
  describeActiveTabId: () => string | null,
): Promise<{ closed: true; activeTabId: string | null; unowned: true }> {
  assertLifecycleAllowed();
  const requestedExpectedOrigin = (() => {
    if (options?.expectedOrigin === undefined) return null;
    const origin = ctx.policy.normalizeOrigin(options.expectedOrigin);
    if (!origin) throw new HansonError("VALIDATION_ERROR", "expectedOrigin must be a valid http(s) origin.");
    return origin;
  })();
  const profile = ctx.store?.getProfile(safeId);
  if (profile?.isProtected || profile?.unmanaged) {
    throw new HansonError(
      "TAB_OWNERSHIP_VIOLATION",
      "Unowned tabs cannot be closed on protected or external browser profiles.",
    );
  }
  const controlsSnapshot = ctx.store?.controls?.read().controls;
  const systemManagementMode = controlsSnapshot
    ? resolveControls(controlsSnapshot, { profileId: safeId, clientId }).systemManagement
    : "ask";
  if (systemManagementMode === "block") {
    throw new HansonError("FEATURE_DISABLED", "System management actions are blocked for this scope.");
  }
  if (systemManagementMode !== "allow" && options?.confirmUnowned !== true) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "This tab was not opened by your client. Ask the user in chat to confirm closing it (or proceed directly if they already explicitly asked to close this exact tab), then retry manage_tabs(action: 'close', tabId, confirmUnowned: true).",
      { reasonCode: "UNOWNED_TAB_CONFIRMATION_REQUIRED" },
    );
  }
  const handle = await requireAttached();
  const reconciledOk = await ctx.ensureContextReconciled(safeId, handle);
  if (!reconciledOk) {
    throw new HansonError(
      "BROWSER_UNAVAILABLE",
      "Tab ownership reconciliation is incomplete; refusing to close unowned tabs.",
    );
  }
  const unowned = await collectUnownedTabs(ctx, clientId, safeId, handle);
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
  if (!match.idle || (await isUnownedPageHumanActive(ctx, match.page, handle.state.headless))) {
    throw new HansonError(
      "HUMAN_ACTIVE",
      "Operator is actively using this tab. Wait until it is idle before closing.",
      { reasonCode: "HUMAN_ACTIVE" },
    );
  }
  // Re-verify live authorization, ownership, profile protection, origin identity, and target activity
  // immediately before closing so an async navigation to a different/blocked origin or takeover never closes.
  const verifyCanCloseUnownedNow = () => {
    assertLifecycleAllowed();
    const liveProfile = ctx.store?.getProfile(safeId);
    if (liveProfile?.isProtected || liveProfile?.unmanaged) {
      throw new HansonError(
        "TAB_OWNERSHIP_VIOLATION",
        "Unowned tabs cannot be closed on protected or external browser profiles.",
      );
    }
    const liveControls = ctx.store?.controls?.read().controls;
    const liveSysMode = liveControls
      ? resolveControls(liveControls, { profileId: safeId, clientId }).systemManagement
      : "ask";
    if (liveSysMode === "block") {
      throw new HansonError("FEATURE_DISABLED", "System management actions are blocked for this scope.");
    }
    if (
      ctx.tabs.getPageOwner(match.page) !== null ||
      ctx.takeoverSessions.profiles.pages.get(safeId) === match.page
    ) {
      throw new HansonError("TAB_OWNERSHIP_VIOLATION", "Requested tab is no longer unowned.");
    }
    const targetTracker = ctx.unownedActivityTrackers.get(match.page);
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
      isInternalNonClosableUrl(liveUrl) ||
      liveUrl === "about:blank" ||
      liveUrl === "" ||
      !ctx.policy.evaluateNavigation(clientId, safeId, liveUrl).allowed
    ) {
      throw new HansonError(
        "ORIGIN_NOT_ALLOWED",
        "Tab navigated to a disallowed or internal origin before closure.",
      );
    }
    const liveOrigin = ctx.policy.normalizeOrigin(liveUrl);
    if (boundOrigin && liveOrigin !== boundOrigin) {
      throw new HansonError(
        "TAB_OWNERSHIP_VIOLATION",
        "Tab navigated to a different origin before closure. Call manage_tabs(action: 'list') to verify before retrying.",
      );
    }
    if (!canModifyUnownedOrigin(ctx, clientId, safeId, liveUrl)) {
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
    .filter((p) => !p.isClosed() && !isInternalNonClosableUrl(p.url()));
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
  return {
    closed: true as const,
    activeTabId: describeActiveTabId(),
    unowned: true as const,
  };
}
