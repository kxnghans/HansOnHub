import type { Page } from "playwright-core";
import { HansonError, type NavigateResult, type ReadPageResult } from "../../contracts";
import { toAuthObservationFacts } from "../page/auth-observation";
import type { RuntimeContext } from "./types";

/** Read the attached process without launching it. Never expose another tab's title or URL. */
export function runtimeGetWatchStatus(ctx: RuntimeContext, id: string) {
  const profile = ctx.store?.getProfile(id);
  if (!profile || profile.unmanaged || profile.isProtected || ctx.store?.getPaused()) return;
  const inControl = ctx.takeoverSessions.getMode(id) === "control";
  const handle = ctx.launcher.getAttachedHandle(id);
  if (handle) {
    ctx.detachedWatchCache.delete(id);
    const agentPage = inControl ? null : ctx.tabs.getMostRecentActivePage(id);
    const livePages = handle.context.pages().filter((p) => !p.isClosed());
    const page = inControl
      ? null
      : (agentPage && agentPage.context() === handle.context ? agentPage : null) ??
        livePages.find((p) => /^https?:/.test(p.url()));
    const origin = page ? ctx.policy.normalizeOrigin(page.url()) : null;
    return {
      headless: handle.state.headless,
      tabCount: livePages.length,
      host: origin ? new URL(origin).hostname : undefined,
    };
  }
  const cached = ctx.detachedWatchCache.get(id);
  if (cached && Date.now() - cached.checkedAt < 60_000) {
    return {
      headless: cached.headless,
      tabCount: cached.tabCount,
      ...(inControl ? {} : cached.host ? { host: cached.host } : {}),
    };
  }
  return undefined;
}

export async function runtimeRefreshDetachedWatchStatus(
  ctx: RuntimeContext,
  profileId: string,
  cdpPort: number,
  headless: boolean,
): Promise<void> {
  if (!Number.isInteger(cdpPort) || cdpPort <= 0) return;
  const profile = ctx.store?.getProfile(profileId);
  if (!profile || profile.unmanaged || profile.isProtected || ctx.store?.getPaused()) {
    ctx.detachedWatchCache.delete(profileId);
    return;
  }
  const existing = ctx.detachedWatchCache.get(profileId);
  if (existing && existing.cdpPort === cdpPort && Date.now() - existing.checkedAt < 15_000) {
    return;
  }
  if (ctx.detachedWatchInFlight.has(profileId)) return;
  ctx.detachedWatchInFlight.add(profileId);
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 450);
    timer.unref?.();
    try {
      const res = await fetch(`http://127.0.0.1:${cdpPort}/json/list`, {
        signal: controller.signal,
      });
      if (!res.ok) return;
      const targets = (await res.json()) as Array<{ type?: unknown; url?: unknown }>;
      if (!Array.isArray(targets)) return;
      const pages = targets.filter((t) => t && t.type === "page" && typeof t.url === "string");
      let resolvedHost: string | undefined;
      for (const t of pages) {
        const origin = ctx.policy.normalizeOrigin(t.url as string);
        if (origin) {
          resolvedHost = new URL(origin).hostname;
          break;
        }
      }
      ctx.detachedWatchCache.set(profileId, {
        headless,
        tabCount: pages.length,
        ...(resolvedHost ? { host: resolvedHost } : {}),
        cdpPort,
        checkedAt: Date.now(),
      });
    } finally {
      clearTimeout(timer);
    }
  } catch {
    // Loopback probe is best-effort; never block status checks.
  } finally {
    ctx.detachedWatchInFlight.delete(profileId);
  }
}

export function runtimeRecordPageAuth(
  ctx: RuntimeContext,
  page: Page,
  result: ReadPageResult | NavigateResult,
  matched = false,
): void {
  if (page.url() !== result.url) return;
  const facts = toAuthObservationFacts({ status: result.authStatus }, undefined, matched);
  facts.signalReason = result.signal_reason ?? null;
  ctx.pageAuthFacts.set(page, { url: result.url, facts });
}

export function activeSessionPage(ctx: RuntimeContext, id: string) {
  const handle = ctx.launcher.getAttachedHandle(id);
  if (!handle || ctx.store?.getProfile(id)?.unmanaged) return;
  const page =
    ctx.takeoverSessions.getActivePage(id) ??
    ctx.tabs.getMostRecentActivePage(id) ??
    handle.context.pages().find((candidate) => !candidate.isClosed() && /^https?:/.test(candidate.url()));
  if (!page || page.isClosed() || page.context() !== handle.context) return;
  const pageId = ctx.sessionPageIds.get(page) ?? crypto.randomUUID();
  ctx.sessionPageIds.set(page, pageId);
  return { pageId, page };
}

export function runtimeGetProfileRuntimeState(ctx: RuntimeContext, id: string) {
  if (!ctx.store?.recovery) return;
  const settings = ctx.store.getSettings();
  const active = activeSessionPage(ctx, id);
  const activePageId = active?.pageId;
  const observed = active && ctx.pageAuthFacts.get(active.page);
  const lock = ctx.takeoverSessions.getActiveLock(id);
  // The public reference is deliberately unrelated to the private viewer credentials.
  const viewer =
    activePageId && lock
      ? { pageId: activePageId, viewerId: "operator", startedAt: lock.acquiredAt }
      : null;
  return ctx.store.recovery.getRuntimeState(id, {
    activePageId,
    authFacts: observed && observed.url === active?.page.url() ? observed.facts : undefined,
    globalPause: {
      local: settings.localPaused ?? settings.paused ?? false,
      remote: settings.remotePaused ?? false,
      pausedAt: null,
    },
    control:
      viewer && lock?.mode === "control"
        ? { ...viewer, lockId: "redacted", expiresAt: lock.expiresAt }
        : null,
    watchers: activePageId
      ? ctx.takeoverSessions.watchers(id).map((w) => ({ ...w, pageId: activePageId }))
      : [],
  });
}

export async function runtimeCloseActiveSession(
  ctx: RuntimeContext,
  id: string,
  pageId: string,
): Promise<void> {
  ctx.assertTakeoverAllowed(id);
  const current = activeSessionPage(ctx, id);
  if (!current || current.pageId !== pageId) {
    throw new HansonError("SESSION_EXPIRED", "The active tab changed. Refresh before closing it.");
  }
  await current.page.close();
}
