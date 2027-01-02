import { attachPermissionBridge, clearPermissionsForPage } from "./permission-bridge";
import { randomBytes, randomUUID } from "node:crypto";
import type { Page } from "playwright-core";
import { HansonError } from "../../contracts";
import { hideAgentVisualOverlay } from "../page/agent-visual-overlay";
import { captureSnapshot, resetStreamQuietBackoff } from "./capture";
import { detectTakeoverBarrier } from "./dom-probes";
import { assertSessionOwnership, createSessionRsaKeyPair, findWatcher, rememberWatcher } from "./ownership";
import {
  attachScreencastListener,
  clearPendingPaint,
  clearScreencastIdleTimer,
  clearStreamQuietWatchdog,
  scheduleScreencastIdlePause,
  startCdpScreencast,
} from "./screencast";
import {
  DEFAULT_IDLE_TIMEOUT_MS,
  DEFAULT_OPERATOR_ID,
  TAKEOVER_BANDWIDTH_PRESETS,
  computeViewerCount,
  listContextPages,
  resolveStreamTuning,
  tokensEqual,
  type ActiveTakeoverSession,
  type TakeoverBandwidthPreset,
  type TakeoverBandwidthProfile,
  type TakeoverFrameSnapshot,
  type TakeoverMode,
  type TakeoverModeSwitchResult,
  type TakeoverOwnershipOptions,
  type TakeoverReconnectResult,
  type TakeoverRuntimeContext,
  type TakeoverStreamOptions,
} from "./types";

/** True when driven remotely (Portal/Relay/phone) rather than from the local desk. */
export function isRemoteTakeoverSession(
  session: Pick<ActiveTakeoverSession, "ownerSessionId" | "operatorId">,
): boolean {
  if (session.ownerSessionId) return true;
  const op = (session.operatorId ?? "").trim().toLowerCase();
  if (!op || op === "local" || op === "desk" || op === "host" || op === "operator") return false;
  return /\b(?:remote|portal|relay|phone|mobile|ws|stream)\b/i.test(op);
}

/** Guard `bringToFront()`: only headless or local desk Control sessions may raise OS windows. */
export function shouldBringPageToFront(
  session: Pick<ActiveTakeoverSession, "mode" | "isHeadless" | "ownerSessionId" | "operatorId">,
): boolean {
  return session.mode === "control" && (session.isHeadless || !isRemoteTakeoverSession(session));
}

export async function releasePressedMouseButton(session: ActiveTakeoverSession): Promise<void> {
  const held = session.pressedMouseButton;
  if (!held) return;
  session.pressedMouseButton = null;
  try {
    await session.cdp.send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: held.x,
      y: held.y,
      button: held.button,
      buttons: 0,
      clickCount: 1,
    });
  } catch {
    // Ignore already-closed page or detached CDP session.
  }
}

export function expireIfIdle(ctx: TakeoverRuntimeContext, profileId: string): boolean {
  const session = ctx.sessions.get(profileId);
  if (!session) {
    return ctx.expiredProfiles.has(profileId);
  }
  if (Date.now() - session.lastActivityAt > session.idleTimeoutMs) {
    ctx.expiredProfiles.add(profileId);
    // Remove the expired session before notifying observers that may query the active stream.
    void stopSession(ctx, profileId, { preserveExpired: true });
    try {
      ctx.onSessionExpired?.({
        profileId,
        mode: session.mode,
        lockId: session.lockId,
        idleTimeoutMs: session.idleTimeoutMs,
        reason: "idle_timeout",
      });
    } catch {
      // Isolate observer callback failures from session cleanup.
    }
    return true;
  }
  return false;
}

export async function switchSessionPage(
  ctx: TakeoverRuntimeContext,
  session: ActiveTakeoverSession,
  nextPage: Page,
): Promise<boolean> {
  if (
    ctx.sessions.get(session.profileId) !== session ||
    !nextPage ||
    nextPage.isClosed() ||
    nextPage === session.page ||
    session.pageSwitchInFlight
  ) {
    return false;
  }
  session.pageSwitchInFlight = true;
  session.captureInFlight = null;
  clearPendingPaint(session);
  session.pageSwitchVersion += 1;
  try {
    const prevPage = session.page;
    clearPermissionsForPage(prevPage);
    const prevCdp = session.cdp;
    await releasePressedMouseButton(session);
    clearScreencastIdleTimer(session);
    prevPage.off?.("close", session.onClose);
    prevPage.off?.("popup", session.onPopup);
    try {
      await prevCdp.send("Page.stopScreencast");
    } catch {
      // Ignore already-stopped screencast.
    }
    if (session.viewportOverridden) {
      await prevCdp.send("Emulation.clearDeviceMetricsOverride").catch(() => {});
      session.viewportOverridden = false;
    }
    await prevCdp.detach().catch(() => {});

    const nextCdp = await nextPage.context().newCDPSession(nextPage);
    session.page = nextPage;
    session.cdp = nextCdp;
    void attachPermissionBridge(ctx, session);
    session.latestFrame = null;
    session.frameHash = null;
    session.lastScreencastHash = null;
    session.frameRevision += 1;
    session.lastKnownUrl = nextPage.url();
    session.lastKnownTitle = await nextPage.title().catch(() => "");
    session.lastOpenPagesCheckedAt = 0;
    session.lastBarrierCheckedAt = 0;
    session.screencastPaused = false;
    session.lastActivityAt = Date.now();
    session.lastClientAccessAt = Date.now();
    resetStreamQuietBackoff(ctx, session);
    ctx.onPageSwitched?.(session.profileId, nextPage);

    nextPage.once?.("close", session.onClose);
    nextPage.on?.("popup", session.onPopup);
    attachScreencastListener(ctx, session);

    // Only raise the OS window when in Control mode AND either headless or a local desk session;
    // remote headed Control sessions must not yank macOS/desktop focus on tab/popup switches.
    if (shouldBringPageToFront(session)) {
      await nextPage.bringToFront?.().catch(() => {});
    }
    if (session.mode === "control" && session.overrideWidth && session.overrideHeight) {
      await nextCdp
        .send("Emulation.setDeviceMetricsOverride", {
          width: session.overrideWidth,
          height: session.overrideHeight,
          deviceScaleFactor: session.overrideDpr,
          mobile: session.overrideMobile,
          screenWidth: session.overrideWidth,
          screenHeight: session.overrideHeight,
        })
        .then(() => {
          session.viewportOverridden = true;
        })
        .catch(() => {});
    }
    await startCdpScreencast(nextCdp, session).catch(() => {
      session.screencastPaused = true;
    });
    scheduleScreencastIdlePause(ctx, session);
    session.lastBarrier = await detectTakeoverBarrier(nextPage);
    session.lastBarrierCheckedAt = Date.now();
    return true;
  } finally {
    session.pageSwitchInFlight = false;
  }
}

export function switchSessionMode(
  ctx: TakeoverRuntimeContext,
  profileId: string,
  mode: TakeoverMode,
  options?: TakeoverOwnershipOptions & { skipScreencastRestart?: boolean },
): TakeoverModeSwitchResult {
  if (expireIfIdle(ctx, profileId)) {
    throw new HansonError(
      "SESSION_EXPIRED",
      "Remote takeover session expired due to inactivity. Start takeover again.",
      { reasonCode: "TAKEOVER_IDLE_EXPIRED", profileId },
    );
  }
  const session = ctx.sessions.get(profileId);
  if (!session || session.page.isClosed()) {
    throw new HansonError(
      "BROWSER_UNAVAILABLE",
      "No active stream or takeover session for this profile.",
    );
  }
  assertSessionOwnership(
    session,
    mode === "control" ? options : { ...options, force: false },
    "change stream control mode",
    session.mode === "control",
  );
  const now = Date.now();
  const changed = mode !== session.mode;
  const transfer = mode === "control" && options?.sessionId && options.sessionId !== session.ownerSessionId;
  const restoringViewport = mode === "watch" && session.viewportOverridden;
  if (changed || transfer) {
    session.controlGeneration++;
    session.motionEpoch++;
    clearPendingPaint(session);
  }
  if (mode === "watch") {
    void releasePressedMouseButton(session);
    if (session.viewportOverridden) {
      const preset = TAKEOVER_BANDWIDTH_PRESETS[session.bandwidthProfile];
      session.viewportOverridden = false;
      session.overrideWidth = null;
      session.overrideHeight = null;
      session.overrideMobile = false;
      session.maxWidth = preset.maxWidth;
      session.maxHeight = preset.maxHeight;
      session.latestFrame = null;
      session.viewportVersion += 1;
      session.captureInFlight = null;
      const ver = session.viewportVersion;
      const boundCdp = session.cdp;
      void (async () => {
        try {
          await boundCdp.send("Emulation.clearDeviceMetricsOverride");
        } catch {
          // Ignore already-closed page/CDP session.
        }
        const configuredVp = session.page.viewportSize?.();
        if (configuredVp && typeof session.page.setViewportSize === "function") {
          await session.page.setViewportSize(configuredVp).catch(() => {});
        }
        if (
          session.viewportVersion !== ver ||
          ctx.sessions.get(profileId) !== session ||
          session.cdp !== boundCdp ||
          session.page.isClosed()
        ) {
          return;
        }
        await boundCdp.send("Page.stopScreencast").catch(() => {});
        if (session.viewportVersion !== ver || ctx.sessions.get(profileId) !== session || session.cdp !== boundCdp) return;
        await startCdpScreencast(boundCdp, session).catch(() => {});
      })();
    }
  }
  if (transfer || (changed && mode === "control" && options?.sessionId)) {
    session.watchers = session.watchers.filter((w) => w.sessionId !== options?.sessionId);
    if (transfer && session.ownerSessionId) rememberWatcher(session, session.ownerSessionId, session.lockId);
    session.lockId = `tkl_${randomUUID()}`;
    session.resumeToken = randomBytes(32).toString("hex");
    session.acquiredAt = new Date(now).toISOString();
    void releasePressedMouseButton(session);
  }
  if (changed || transfer) clearPermissionsForPage(session.page);
  if (mode === "control") {
    session.lastAgentAction = null;
    void hideAgentVisualOverlay(session.page).catch(() => {});
  }
  session.mode = mode;
  void attachPermissionBridge(ctx, session);
  if (changed && !restoringViewport && !options?.skipScreencastRestart) {
    const cdp = session.cdp;
    void cdp
      .send("Page.stopScreencast")
      .catch(() => {})
      .then(async () => {
        if (
          ctx.sessions.get(profileId) !== session ||
          session.cdp !== cdp ||
          session.mode !== mode
        ) {
          return;
        }
        await startCdpScreencast(cdp, session);
      })
      .catch(() => {});
  }
  if (options?.operatorId?.trim()) {
    session.operatorId = options.operatorId.trim();
  }
  if (options?.sessionId?.trim() && (mode === "control" || options.force === true || !session.ownerSessionId)) {
    session.ownerSessionId = options.sessionId.trim();
  }
  session.lastActivityAt = now;
  session.lastClientAccessAt = now;
  resetStreamQuietBackoff(ctx, session);
  const lockExpiresAt = new Date(now + session.idleTimeoutMs).toISOString();
  if (session.latestFrame) {
    session.latestFrame = {
      ...session.latestFrame,
      lockId: session.lockId,
      controlGeneration: session.controlGeneration,
      mode,
      suspendedAgents: mode === "control",
      ...(mode === "control" ? { agentAction: null } : {}),
      viewerCount: computeViewerCount(session),
      lockExpiresAt,
    };
  }
  if ((transfer || changed) && session.latestFrame) {
    const payload = transfer ? session.latestFrame : { ...session.latestFrame, base64: "" };
    for (const listener of session.listeners) {
      try {
        listener(payload);
      } catch {
        // Isolate observer callback errors across independent viewers.
      }
    }
  }
  return {
    controlGeneration: session.controlGeneration,
    profileId,
    mode,
    suspendedAgents: mode === "control",
    lockId: session.lockId,
    lockExpiresAt,
  };
}

export async function reconnectSession(
  ctx: TakeoverRuntimeContext,
  profileId: string,
  resumeToken: string,
  options: { bandwidthProfile?: TakeoverBandwidthProfile } | undefined,
  setBandwidthProfile: (profileId: string, profile: TakeoverBandwidthProfile) => Promise<TakeoverBandwidthPreset>,
): Promise<TakeoverReconnectResult> {
  if (expireIfIdle(ctx, profileId)) {
    throw new HansonError(
      "SESSION_EXPIRED",
      "Remote takeover session expired due to inactivity. Start takeover again.",
      { reasonCode: "TAKEOVER_IDLE_EXPIRED", profileId },
    );
  }
  const session = ctx.sessions.get(profileId);
  if (!session || session.page.isClosed()) {
    ctx.sessions.delete(profileId);
    throw new HansonError(
      "BROWSER_UNAVAILABLE",
      "No active remote takeover session to reconnect. Start takeover again.",
    );
  }
  if (!resumeToken || !tokensEqual(session.resumeToken, resumeToken)) {
    throw new HansonError(
      "FORBIDDEN",
      "Invalid takeover resume token.",
      { reasonCode: "TAKEOVER_RESUME_TOKEN_INVALID", profileId },
    );
  }

  const now = Date.now();
  session.lastActivityAt = now;
  session.lastClientAccessAt = now;
  session.reconnectCount += 1;

  if (options?.bandwidthProfile && options.bandwidthProfile !== session.bandwidthProfile) {
    await setBandwidthProfile(profileId, options.bandwidthProfile);
  } else {
    // Best-effort screencast restart ensures frames resume after transient transport drop.
    try {
      await startCdpScreencast(session.cdp, session);
      session.screencastPaused = false;
      scheduleScreencastIdlePause(ctx, session);
    } catch {
      session.screencastPaused = true;
      // Re-create CDP session if the old session detached during transport loss.
      const freshCdp = await session.page.context().newCDPSession(session.page);
      session.cdp = freshCdp;
      attachScreencastListener(ctx, session);
      await startCdpScreencast(freshCdp, session);
      session.screencastPaused = false;
      scheduleScreencastIdlePause(ctx, session);
    }
  }

  session.lastBarrier = await detectTakeoverBarrier(session.page);
  session.lastBarrierCheckedAt = Date.now();
  const frame = await captureSnapshot(ctx, session, session.maxWidth, session.maxHeight, true).catch(() => null);
  return {
    reconnected: true,
    profileId,
    lockId: session.lockId,
    resumeToken: session.resumeToken,
    lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
    reconnectCount: session.reconnectCount,
    mode: session.mode,
    suspendedAgents: session.mode === "control",
    bandwidthProfile: session.bandwidthProfile,
    frame,
  };
}

export function createPageEventHandlers(
  ctx: TakeoverRuntimeContext,
  profileId: string,
  getSession: () => ActiveTakeoverSession,
): { onClose: () => void; onPopup: (popup: Page) => void } {
  const onClose = () => {
    const session = getSession();
    if (ctx.sessions.get(profileId) !== session || !session.page.isClosed()) return;
    // If an active OAuth popup closes, return seamlessly to its parent (or another live page) when still open.
    const closeSession = () => {
      const mode = session.mode;
      void stopSession(ctx, profileId)
        .then(() => {
          // A replacement viewer may already own the profile by the time CDP detaches.
          if (!ctx.sessions.has(profileId)) ctx.onSessionClosed?.(profileId, mode);
        })
        .catch(() => {
          // Isolate close observers from page teardown.
        });
    };
    while (session.parentPages.length > 0) {
      const parent = session.parentPages.pop()!;
      if (parent !== session.page && !parent.isClosed()) {
        void switchSessionPage(ctx, session, parent).catch(() => {
          if (ctx.sessions.get(profileId) === session) closeSession();
        });
        return;
      }
    }
    const fallback = listContextPages(session.page).find((p) => p !== session.page && !p.isClosed());
    if (fallback) {
      void switchSessionPage(ctx, session, fallback).catch(() => {
        if (ctx.sessions.get(profileId) === session) closeSession();
      });
      return;
    }
    closeSession();
  };

  const onPopup = (popup: Page) => {
    const session = getSession();
    if (ctx.sessions.get(profileId) !== session || !popup || popup.isClosed()) return;
    if (!session.page.isClosed()) {
      session.parentPages.push(session.page);
    }
    void switchSessionPage(ctx, session, popup).catch(() => {});
  };

  return { onClose, onPopup };
}

export async function stopSession(
  ctx: TakeoverRuntimeContext,
  profileId: string,
  options?: { preserveExpired?: boolean; enforceOwnership?: boolean } & TakeoverOwnershipOptions,
): Promise<void> {
  const session = ctx.sessions.get(profileId);
  if (!session) {
    if (!options?.preserveExpired) {
      ctx.expiredProfiles.delete(profileId);
    }
    return;
  }
  if (options?.sessionId && !options.force && findWatcher(session, options)) {
    session.watchers = session.watchers.filter((w) => w.sessionId !== options.sessionId);
    return;
  }
  if (
    options?.enforceOwnership ||
    options?.lockId !== undefined ||
    options?.sessionId !== undefined ||
    options?.operatorId !== undefined
  ) {
    assertSessionOwnership(
      session,
      options,
      "stop this takeover stream",
      session.mode === "control",
    );
  }
  if (options?.sessionId && !options.force && session.watchers.length) {
    if (session.mode === "control") switchSessionMode(ctx, profileId, "watch", options);
    const next = session.watchers.shift()!;
    session.ownerSessionId = next.sessionId;
    session.lockId = next.lockId;
    session.acquiredAt = next.startedAt;
    if (session.latestFrame) session.latestFrame.lockId = next.lockId;
    return;
  }
  if (!options?.preserveExpired) {
    ctx.expiredProfiles.delete(profileId);
  }
  ctx.sessions.delete(profileId);
  clearPermissionsForPage(session.page);
  void hideAgentVisualOverlay(session.page).catch(() => {});
  clearScreencastIdleTimer(session);
  clearStreamQuietWatchdog(session);
  clearPendingPaint(session);
  await releasePressedMouseButton(session);
  session.page.off?.("close", session.onClose);
  session.page.off?.("popup", session.onPopup);
  session.parentPages.length = 0;
  session.listeners.clear();
  const closeCallbacks = Array.from(session.closeListeners);
  session.closeListeners.clear();
  for (let i = 0; i < closeCallbacks.length; i += 1) {
    try {
      closeCallbacks[i]!();
    } catch {
      // Isolate subscriber close errors during teardown.
    }
  }
  try {
    await session.cdp.send("Page.stopScreencast");
  } catch {
    // Ignore already-stopped screencast sessions.
  }
  if (session.viewportOverridden) {
    try {
      await session.cdp.send("Emulation.clearDeviceMetricsOverride");
    } catch {
      // Ignore already-closed page/CDP session.
    }
    const configuredVp = session.page.viewportSize?.();
    if (configuredVp && typeof session.page.setViewportSize === "function" && !session.page.isClosed()) {
      await session.page.setViewportSize(configuredVp).catch(() => {});
    }
  }
  try {
    await session.cdp.detach();
  } catch {
    // Ignore already-detached CDP sessions.
  }
}

export async function startSession(
  ctx: TakeoverRuntimeContext,
  profileId: string,
  page: Page,
  options: TakeoverStreamOptions | undefined,
  deps: {
    sessionGeneration: number;
    defaultScreencastIdlePauseMs: number;
    isActive: (id: string) => boolean;
    joinWatch: (id: string, sessionId: string) => Promise<TakeoverFrameSnapshot>;
    stop: (id: string) => Promise<void>;
  },
): Promise<TakeoverFrameSnapshot> {
  const requestedOperatorId = options?.operatorId?.trim() || DEFAULT_OPERATOR_ID;
  const requestedSessionId = options?.sessionId?.trim() || null;
  const mode: TakeoverMode = options?.mode ?? "control";
  const existingSession = deps.isActive(profileId) ? ctx.sessions.get(profileId) : undefined;
  if (existingSession && mode === "watch" && requestedSessionId) {
    return deps.joinWatch(profileId, requestedSessionId);
  }
  if (existingSession && existingSession.mode === "control") {
    assertSessionOwnership(
      existingSession,
      {
        operatorId: requestedOperatorId,
        sessionId: requestedSessionId ?? undefined,
        lockId: options?.lockId,
        force: options?.forceTakeover,
      },
      "replace active takeover session",
      true,
    );
  }

  await deps.stop(profileId);
  ctx.expiredProfiles.delete(profileId);

  const tuning = resolveStreamTuning(options);
  const hasVaultEntry = Boolean(options?.hasVaultEntry);
  const idleTimeoutMs = Math.max(1_000, Math.round(options?.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS));
  const screencastIdlePauseMs = Math.max(
    100,
    Math.round(options?.screencastIdlePauseMs ?? deps.defaultScreencastIdlePauseMs),
  );
  const now = Date.now();
  const lockId = `tkl_${randomUUID()}`;
  const resumeToken = randomBytes(24).toString("base64url");
  const { publicKeyPem, privateKey } = createSessionRsaKeyPair();

  const cdp = await page.context().newCDPSession(page);
  const session: ActiveTakeoverSession = {
    profileId,
    sessionGeneration: deps.sessionGeneration,
    controlGeneration: 1,
    watchers: [],
    page,
    cdp,
    lockId,
    operatorId: requestedOperatorId,
    ownerSessionId: requestedSessionId,
    mode,
    pageSwitchVersion: 0,
    resumeToken,
    publicKeyPem,
    privateKey,
    frameHash: null,
    lastScreencastHash: null,
    frameRevision: 0,
    acquiredAt: new Date(now).toISOString(),
    bandwidthProfile: tuning.bandwidthProfile,
    quality: tuning.quality,
    maxWidth: tuning.maxWidth,
    maxHeight: tuning.maxHeight,
    everyNthFrame: tuning.everyNthFrame,
    minFrameIntervalMs: tuning.minFrameIntervalMs,
    lastFanoutAt: 0,
    pendingPaint: null,
    paintTimer: null,
    hasVaultEntry,
    isHeadless: options?.headless !== false,
    screencastFormat: "webp",
    idleTimeoutMs,
    lastActivityAt: now,
    lastClientAccessAt: now,
    screencastIdlePauseMs,
    screencastPaused: false,
    screencastIdleTimer: null,
    reconnectCount: 0,
    latestFrame: null,
    lastKnownTitle: "",
    lastKnownUrl: page.url(),
    lastBarrier: null,
    lastBarrierCheckedAt: 0,
    lastOpenPages: undefined,
    lastOpenPagesCheckedAt: 0,
    lastAgentAction: null,
    captureInFlight: null,
    pageSwitchInFlight: false,
    viewportVersion: 0,
    motionEpoch: 0,
    viewportOverridden: false,
    overrideWidth: null,
    overrideHeight: null,
    overrideDpr: 2,
    overrideMobile: false,
    manualBandwidthOverride: Boolean(options?.bandwidthProfile),
    viewerRttEwmaMs: null,
    // Allow the first fast-link upgrade (`balanced -> high`) after ~2s while keeping 8s anti-flap hysteresis afterwards.
    lastAdaptiveAdjustAt: now - 6_000,
    streamSubscribers: 0,
    localStreamSubscribers: 0,
    relayViewerCount: 0,
    streamQuietTimer: null,
    streamQuietBackoffMs: 550,
    retinaSettleTimer: null,
    lastSettledRevision: -1,
    pressedMouseButton: null,
    parentPages: [],
    listeners: new Set(),
    closeListeners: new Set(),
    onClose: () => {},
    onPopup: () => {},
  };
  const handlers = createPageEventHandlers(ctx, profileId, () => session);
  session.onClose = handlers.onClose;
  session.onPopup = handlers.onPopup;
  ctx.sessions.set(profileId, session);
  void attachPermissionBridge(ctx, session);

  page.once("close", session.onClose);
  page.on?.("popup", session.onPopup);
  attachScreencastListener(ctx, session);

  try {
    if (mode === "control") {
      void hideAgentVisualOverlay(page).catch(() => {});
    }
    // Never override viewport device metrics in passive Watch mode (preserves live agent layout).
    if (mode === "control" && options?.viewport) {
      const vw = Math.min(1920, Math.max(320, Math.round(options.viewport.width)));
      const vh = Math.min(1600, Math.max(400, Math.round(options.viewport.height)));
      const dpr = Math.min(3, Math.max(1, options.viewport.deviceScaleFactor ?? 2));
      const mobile = Boolean(options.viewport.isMobile);
      await cdp
        .send("Emulation.setDeviceMetricsOverride", {
          width: vw,
          height: vh,
          deviceScaleFactor: dpr,
          mobile,
          screenWidth: vw,
          screenHeight: vh,
        })
        .then(() => {
          session.viewportOverridden = true;
          session.overrideWidth = vw;
          session.overrideHeight = vh;
          session.overrideDpr = dpr;
          session.overrideMobile = mobile;
        })
        .catch(() => {});
    }
    await startCdpScreencast(cdp, session);
    scheduleScreencastIdlePause(ctx, session);
    session.lastBarrier = await detectTakeoverBarrier(page);
    session.lastBarrierCheckedAt = Date.now();
    const snapshot = await captureSnapshot(ctx, session, session.maxWidth, session.maxHeight, true);
    return {
      ...snapshot,
      controlGeneration: session.controlGeneration,
      resumeToken: session.resumeToken,
    };
  } catch (error) {
    if (ctx.sessions.get(profileId) === session) await deps.stop(profileId);
    throw error;
  }
}
