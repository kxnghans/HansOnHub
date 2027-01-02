import type { CDPSession } from "playwright-core";
import {
  TAKEOVER_BANDWIDTH_PRESETS,
  computeViewerCount,
  getFreshAgentAction,
  hashFrameData,
  safeOrigin,
  type ActiveTakeoverSession,
  type ScreencastFramePayload,
  type TakeoverBandwidthPreset,
  type TakeoverBandwidthProfile,
  type TakeoverFrameSnapshot,
  type TakeoverRuntimeContext,
} from "./types";

export function clearRetinaSettleTimer(session: ActiveTakeoverSession): void {
  if (session.retinaSettleTimer) clearTimeout(session.retinaSettleTimer);
  session.retinaSettleTimer = null;
}

/**
 * Progressive Retina refinement: during motion, CDP `Page.startScreencast` streams
 * fast 45-60 FPS compositor frames (which Chromium headless encodes at 1x host DPR).
 * Once motion settles for 200ms on a HiDPI viewer (`overrideDpr > 1`), capture a single
 * native-DPR JPEG keyframe via `Page.captureScreenshot` (bounded under 880 KiB) so
 * iPhone 3x, iPad 2x, and 4K/Retina displays render razor-sharp text with 0 idle traffic.
 */
export function scheduleRetinaSettle(
  ctx: TakeoverRuntimeContext,
  session: ActiveTakeoverSession,
): void {
  clearRetinaSettleTimer(session);
  if (
    !session.isHeadless ||
    session.streamSubscribers <= 0 ||
    session.listeners.size === 0 ||
    session.screencastPaused ||
    !session.viewportOverridden ||
    session.overrideDpr <= 1 ||
    (session.bandwidthProfile !== "high" && session.bandwidthProfile !== "balanced")
  ) {
    return;
  }
  const targetRevision = session.frameRevision;
  const viewportVersion = session.viewportVersion;
  if (session.lastSettledRevision === targetRevision) return;
  const boundCdp = session.cdp;
  const boundPageSwitchVersion = session.pageSwitchVersion;
  session.retinaSettleTimer = setTimeout(() => {
    session.retinaSettleTimer = null;
    if (
      ctx.sessions.get(session.profileId) !== session ||
      session.cdp !== boundCdp ||
      session.pageSwitchVersion !== boundPageSwitchVersion ||
      session.page.isClosed() ||
      session.screencastPaused ||
      session.streamSubscribers <= 0 ||
      session.listeners.size === 0 ||
      session.captureInFlight ||
      session.viewportVersion !== viewportVersion ||
      session.frameRevision !== targetRevision ||
      session.lastSettledRevision === targetRevision
    ) {
      return;
    }
    session.lastSettledRevision = targetRevision;
    const MAX_SETTLE_B64_CHARS = Math.floor((880 * 1024 * 4) / 3);
    void (async () => {
      try {
        const fmt = session.screencastFormat;
        let shot = (await boundCdp.send("Page.captureScreenshot", {
          format: fmt,
          quality: session.quality,
        })) as { data?: string };
        if (shot?.data && shot.data.length > MAX_SETTLE_B64_CHARS) {
          shot = (await boundCdp.send("Page.captureScreenshot", {
            format: fmt,
            quality: Math.max(58, session.quality - 18),
          })) as { data?: string };
        }
        if (
          !shot?.data ||
          shot.data.length > MAX_SETTLE_B64_CHARS ||
          ctx.sessions.get(session.profileId) !== session ||
          session.cdp !== boundCdp ||
          session.pageSwitchVersion !== boundPageSwitchVersion ||
          session.page.isClosed() ||
          session.viewportVersion !== viewportVersion ||
          session.streamSubscribers <= 0 ||
          session.frameRevision !== targetRevision ||
          !session.latestFrame
        ) {
          return;
        }
        const frameHash = hashFrameData(shot.data);
        if (frameHash === session.frameHash) return;
        session.frameHash = frameHash;
        session.frameRevision += 1;
        session.lastSettledRevision = session.frameRevision;
        const settled: TakeoverFrameSnapshot = {
          ...session.latestFrame,
          mimeType: fmt === "webp" ? "image/webp" : "image/jpeg",
          base64: shot.data,
          frameHash,
          frameRevision: session.frameRevision,
          timestamp: new Date().toISOString(),
        };
        session.latestFrame = settled;
        session.lastFanoutAt = Date.now();
        for (const listener of session.listeners) {
          try {
            listener(settled);
          } catch {
            // Isolate frame observer errors from settle keyframe.
          }
        }
      } catch {
        // Keep the existing screencast frame intact if settle capture fails.
      }
    })();
  }, 200);
  session.retinaSettleTimer.unref?.();
}

export function clearPendingPaint(session: ActiveTakeoverSession): void {
  if (session.paintTimer) clearTimeout(session.paintTimer);
  session.paintTimer = null;
  session.pendingPaint = null;
  clearRetinaSettleTimer(session);
}

export function clearScreencastIdleTimer(session: ActiveTakeoverSession): void {
  if (session.screencastIdleTimer) {
    clearTimeout(session.screencastIdleTimer);
    session.screencastIdleTimer = null;
  }
}

export function clearStreamQuietWatchdog(session: ActiveTakeoverSession): void {
  if (session.streamQuietTimer !== null) {
    clearTimeout(session.streamQuietTimer);
    session.streamQuietTimer = null;
  }
}

export function pauseScreencastIfIdle(
  ctx: TakeoverRuntimeContext,
  session: ActiveTakeoverSession,
  now = Date.now(),
): boolean {
  if (session.screencastPaused) {
    clearScreencastIdleTimer(session);
    return true;
  }
  // Never stop CDP screencast while an active WebSocket push viewer is subscribed;
  // Chromium emits zero frames on static pages and immediately pushes pixels on login/navigation.
  if (session.streamSubscribers > 0) {
    clearScreencastIdleTimer(session);
    return false;
  }
  if (now - session.lastClientAccessAt < session.screencastIdlePauseMs) {
    return false;
  }
  clearScreencastIdleTimer(session);
  clearPendingPaint(session);
  session.screencastPaused = true;
  session.latestFrame = null;
  void session.cdp.send("Page.stopScreencast").catch(() => {});
  return true;
}

export function scheduleScreencastIdlePause(
  ctx: TakeoverRuntimeContext,
  session: ActiveTakeoverSession,
  delayMs?: number,
): void {
  clearScreencastIdleTimer(session);
  if (
    ctx.sessions.get(session.profileId) !== session ||
    session.page.isClosed() ||
    session.screencastPaused ||
    session.streamSubscribers > 0
  ) {
    return;
  }
  const waitMs = Math.max(10, Math.round(delayMs ?? session.screencastIdlePauseMs));
  session.screencastIdleTimer = setTimeout(() => {
    session.screencastIdleTimer = null;
    if (ctx.sessions.get(session.profileId) !== session || session.page.isClosed()) {
      return;
    }
    const now = Date.now();
    if (!pauseScreencastIfIdle(ctx, session, now)) {
      const remaining = session.screencastIdlePauseMs - (now - session.lastClientAccessAt);
      scheduleScreencastIdlePause(ctx, session, Math.max(10, remaining));
    }
  }, waitMs);
  session.screencastIdleTimer.unref?.();
}

export function screencastOptions(session: ActiveTakeoverSession) {
  clearPendingPaint(session);
  // Orientation-aware HiDPI pixel ceiling: keeps the exact same total pixel/byte budget
  // while swapping long/short edges for portrait phones & tablets so Super Retina OLED
  // screens never get crushed by a landscape maxHeight cap.
  const dprScale = Math.min(3, Math.max(1, session.overrideDpr));
  // Active watch and multi-viewer streams run at full 60 FPS (everyNthFrame: 1);
  // static pages emit 0 frames from CDP and hash-dedupe cleanly.
  const everyNthFrame = computeViewerCount(session) > 1 ? 1 : session.everyNthFrame;
  if (session.overrideWidth !== null && session.overrideHeight !== null) {
    const isPortrait = session.overrideHeight > session.overrideWidth;
    const longEdge = Math.max(session.maxWidth, session.maxHeight);
    const shortEdge = Math.min(session.maxWidth, session.maxHeight);
    const capW = isPortrait ? shortEdge : longEdge;
    const capH = isPortrait ? longEdge : shortEdge;
    return {
      format: session.screencastFormat,
      quality: session.quality,
      maxWidth: Math.min(capW, Math.round(session.overrideWidth * dprScale)),
      maxHeight: Math.min(capH, Math.round(session.overrideHeight * dprScale)),
      everyNthFrame,
    };
  }
  return {
    format: session.screencastFormat,
    quality: session.quality,
    maxWidth: session.maxWidth,
    maxHeight: session.maxHeight,
    everyNthFrame,
  };
}

/**
 * When 2+ devices are watching simultaneously, enforce full 60 FPS capture cadence
 * (everyNthFrame: 1, minFrameIntervalMs <= 16) and ensure CDP screencast is active.
 */
export function enforceMultiViewer60Fps(
  ctx: TakeoverRuntimeContext,
  session: ActiveTakeoverSession,
): void {
  if (computeViewerCount(session) <= 1 || session.page.isClosed()) return;
  const needsRestart = session.everyNthFrame > 1;
  if (needsRestart) session.everyNthFrame = 1;
  if (session.minFrameIntervalMs > 16) session.minFrameIntervalMs = 16;
  if (needsRestart && !session.screencastPaused) {
    const cdp = session.cdp;
    const boundPageSwitchVersion = session.pageSwitchVersion;
    const boundViewportVersion = session.viewportVersion;
    const boundMode = session.mode;
    void cdp
      .send("Page.stopScreencast")
      .catch(() => {})
      .then(async () => {
        if (
          ctx.sessions.get(session.profileId) !== session ||
          session.cdp !== cdp ||
          session.pageSwitchVersion !== boundPageSwitchVersion ||
          session.viewportVersion !== boundViewportVersion ||
          session.mode !== boundMode ||
          session.screencastPaused ||
          session.page.isClosed()
        ) {
          return;
        }
        await startCdpScreencast(cdp, session);
      })
      .catch(() => {});
  }
}

/**
 * Start CDP screencast using WebP (~38% smaller & crisper UI text at 60 FPS),
 * seamlessly falling back to JPEG only if a CDP peer explicitly rejects `"webp"`.
 */
export async function startCdpScreencast(
  cdp: CDPSession,
  session: ActiveTakeoverSession,
): Promise<void> {
  type StartScreencastOpts = {
    format: "jpeg";
    quality: number;
    maxWidth: number;
    maxHeight: number;
    everyNthFrame: number;
  };
  try {
    await cdp.send(
      "Page.startScreencast",
      screencastOptions(session) as unknown as StartScreencastOpts,
    );
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (session.screencastFormat === "webp" && /format|webp|invalid\s+param/i.test(msg)) {
      session.screencastFormat = "jpeg";
      await cdp.send(
        "Page.startScreencast",
        screencastOptions(session) as unknown as StartScreencastOpts,
      );
      return;
    }
    throw error;
  }
}

export async function ensureScreencastActive(
  ctx: TakeoverRuntimeContext,
  session: ActiveTakeoverSession,
): Promise<void> {
  session.lastClientAccessAt = Date.now();
  if (!session.screencastPaused) {
    scheduleScreencastIdlePause(ctx, session);
    return;
  }
  try {
    await startCdpScreencast(session.cdp, session);
    if (ctx.sessions.get(session.profileId) === session && !session.page.isClosed()) {
      session.screencastPaused = false;
      scheduleScreencastIdlePause(ctx, session);
    }
  } catch {
    session.screencastPaused = true;
  }
}

export async function applyBandwidthPreset(
  ctx: TakeoverRuntimeContext,
  session: ActiveTakeoverSession,
  profile: TakeoverBandwidthProfile,
): Promise<TakeoverBandwidthPreset> {
  const preset = TAKEOVER_BANDWIDTH_PRESETS[profile];
  session.lastClientAccessAt = Date.now();
  session.bandwidthProfile = profile;
  session.quality = preset.quality;
  session.maxWidth = preset.maxWidth;
  session.maxHeight = preset.maxHeight;
  session.everyNthFrame = preset.everyNthFrame;
  session.minFrameIntervalMs = preset.minFrameIntervalMs;

  session.screencastPaused = true;
  clearScreencastIdleTimer(session);
  await session.cdp.send("Page.stopScreencast").catch(() => {});
  await startCdpScreencast(session.cdp, session);
  session.screencastPaused = false;
  scheduleScreencastIdlePause(ctx, session);
  return { ...preset };
}

/**
 * Auto-adapt screencast quality/resolution from measured viewer ACK RTT when the operator
 * has not manually pinned a bandwidth preset, using 8s hysteresis to prevent flapping.
 */
export function reportSessionViewerRtt(
  ctx: TakeoverRuntimeContext,
  session: ActiveTakeoverSession,
  rttMs: number,
  now = Date.now(),
): void {
  if (!Number.isFinite(rttMs) || rttMs < 0) return;
  if (session.page.isClosed() || session.manualBandwidthOverride) return;
  const clamped = Math.min(10_000, Math.max(0, rttMs));
  session.viewerRttEwmaMs =
    session.viewerRttEwmaMs === null ? clamped : session.viewerRttEwmaMs * 0.65 + clamped * 0.35;
  if (now - session.lastAdaptiveAdjustAt < 8_000) return;

  const order: readonly TakeoverBandwidthProfile[] = ["high", "balanced", "low", "cellular"];
  const idx = order.indexOf(session.bandwidthProfile);
  if (idx < 0) return;
  let nextProfile: TakeoverBandwidthProfile | null = null;
  if (session.viewerRttEwmaMs > 450 && idx < order.length - 1) {
    nextProfile = order[idx + 1]!;
  } else if (session.viewerRttEwmaMs < 95 && idx > 0) {
    // Promote all the way to `high` on fast local/Tailscale/broadband links while static frames stay 0 bytes.
    nextProfile = order[idx - 1]!;
  } else if (session.viewerRttEwmaMs < 180 && idx > 1) {
    nextProfile = order[idx - 1]!;
  }
  if (!nextProfile || nextProfile === session.bandwidthProfile) return;
  session.lastAdaptiveAdjustAt = now;
  void applyBandwidthPreset(ctx, session, nextProfile).catch(() => {});
}

export function attachScreencastListener(
  ctx: TakeoverRuntimeContext,
  session: ActiveTakeoverSession,
): void {
  const boundCdp = session.cdp;
  const boundPageSwitchVersion = session.pageSwitchVersion;
  const deliver = (payload: ScreencastFramePayload) => {
    if (
      ctx.sessions.get(session.profileId) !== session ||
      session.cdp !== boundCdp ||
      session.pageSwitchVersion !== boundPageSwitchVersion ||
      session.page.isClosed()
    ) {
      return;
    }
    const now = Date.now();
    if (pauseScreencastIfIdle(ctx, session, now)) {
      return;
    }
    // Keep only the trailing repaint within a preset interval. Dropping
    // it entirely left quiet pages stale until the next watchdog probe.
    // Both active Watch and Control pace at full 60 FPS (enforced <=16ms for 2+ viewers);
    // subtract a 2ms jitter cushion at the 16ms preset so 60Hz VSync ticks never skip alternating frames.
    const viewerCount = computeViewerCount(session);
    const effectiveIntervalMs =
      viewerCount > 1 ? Math.min(session.minFrameIntervalMs, 16) : session.minFrameIntervalMs;
    const paceMs = effectiveIntervalMs === 16 ? 14 : effectiveIntervalMs;
    const remaining = paceMs - (now - session.lastFanoutAt);
    if (remaining > 0 && session.latestFrame) {
      if (!session.listeners.size) return;
      session.pendingPaint = payload;
      if (!session.paintTimer) {
        session.paintTimer = setTimeout(() => {
          const pending = session.pendingPaint;
          clearPendingPaint(session);
          if (pending) deliver(pending);
        }, remaining);
        session.paintTimer.unref?.();
      }
      return;
    }
    clearPendingPaint(session);
    const url = session.page.url();
    if (url !== session.lastKnownUrl) {
      session.lastKnownUrl = url;
      void session.page
        .title()
        .then((t) => {
          if (
            ctx.sessions.get(session.profileId) === session &&
            session.cdp === boundCdp &&
            session.pageSwitchVersion === boundPageSwitchVersion &&
            session.lastKnownUrl === url
          ) {
            session.lastKnownTitle = t;
          }
        })
        .catch(() => {});
    }
    const frameHash = hashFrameData(payload.data);
    const freshAgentAction = getFreshAgentAction(session, now);
    const prevScreencastHash = session.lastScreencastHash;
    const hashChanged = frameHash !== prevScreencastHash && frameHash !== session.frameHash;
    session.lastScreencastHash = frameHash;
    if (hashChanged) {
      session.frameHash = frameHash;
      session.frameRevision += 1;
      session.streamQuietBackoffMs = 550;
    }
    const prevSnap = session.latestFrame;
    const width = session.overrideWidth ?? payload.metadata?.deviceWidth ?? session.maxWidth;
    const height = session.overrideHeight ?? payload.metadata?.deviceHeight ?? session.maxHeight;
    const dialogPrompt = ctx.getDialogPrompt ? ctx.getDialogPrompt(session.page) : undefined;
    // Never downgrade an already-settled HiDPI keyframe with an unchanged 1x screencast duplicate.
    if (
      !hashChanged &&
      prevSnap !== null &&
      prevSnap.mode === session.mode &&
      prevSnap.bandwidthProfile === session.bandwidthProfile &&
      prevSnap.url === url &&
      prevSnap.agentAction?.ts === freshAgentAction?.ts &&
      prevSnap.viewerCount === viewerCount &&
      prevSnap.width === width &&
      prevSnap.height === height &&
      prevSnap.barrier?.barrierKind === session.lastBarrier?.barrierKind &&
      (prevSnap.dialogPrompt?.dialogId ?? null) === (dialogPrompt?.dialogId ?? null)
    ) {
      return;
    }
    const keepSettled = !hashChanged && prevSnap?.width === width && prevSnap.height === height;
    const snapshot: TakeoverFrameSnapshot = {
      profileId: session.profileId,
      mimeType: keepSettled ? prevSnap.mimeType : session.screencastFormat === "webp" ? "image/webp" : "image/jpeg",
      base64: keepSettled ? prevSnap.base64 : payload.data,
      width,
      height,
      url,
      origin: safeOrigin(url),
      title: session.lastKnownTitle || session.latestFrame?.title || "",
      timestamp: new Date(now).toISOString(),
      hasVaultEntry: session.hasVaultEntry,
      mode: session.mode,
      suspendedAgents: session.mode === "control",
      agentAction: freshAgentAction,
      viewerCount,
      frameHash: keepSettled ? prevSnap.frameHash : frameHash,
      frameRevision: session.frameRevision,
      publicKeyPem: session.publicKeyPem,
      lockId: session.lockId,
      lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
      bandwidthProfile: session.bandwidthProfile,
      barrier: session.lastBarrier,
      ...(dialogPrompt !== undefined ? { dialogPrompt } : {}),
      permissionPrompt: session.permissionPrompt ?? null,
      ...(prevSnap?.url === url ? { activeInput: prevSnap.activeInput } : {}),
      ...(session.lastOpenPages ? { openPages: session.lastOpenPages } : {}),
    };
    session.latestFrame = snapshot;
    session.lastFanoutAt = now;

    for (const listener of session.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Isolate frame observer errors from the CDP stream.
      }
    }
    scheduleRetinaSettle(ctx, session);
  };
  boundCdp.on("Page.screencastFrame", (payload: ScreencastFramePayload) => {
    void boundCdp.send("Page.screencastFrameAck", { sessionId: payload.sessionId }).catch(() => {});
    deliver(payload);
  });
}
