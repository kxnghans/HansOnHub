import {
  encodeTakeoverStreamPacket,
  type TakeoverDialogPrompt,
} from "@hansonhub/contracts/relay-protocol";
import { HansonError } from "../../contracts";
import { inspectActiveInput } from "./dom-probes";
import { clearPendingPaint, clearStreamQuietWatchdog } from "./screencast";
import {
  MAX_STREAM_IMAGE_BYTES,
  METADATA_PROBE_DEBOUNCE_MS,
  computeViewerCount,
  getFreshAgentAction,
  hashFrameData,
  listContextPages,
  safeOrigin,
  type ActiveTakeoverSession,
  type TakeoverFrameSnapshot,
  type TakeoverOpenPageSummary,
  type TakeoverRuntimeContext,
  type TakeoverUnchangedFrame,
} from "./types";

export async function collectOpenPages(
  session: ActiveTakeoverSession,
  forceRefresh = false,
): Promise<TakeoverOpenPageSummary[] | undefined> {
  const now = Date.now();
  if (!forceRefresh && now - session.lastOpenPagesCheckedAt < METADATA_PROBE_DEBOUNCE_MS) {
    return session.lastOpenPages;
  }
  const pages = listContextPages(session.page);
  session.lastOpenPagesCheckedAt = now;
  if (pages.length < 2) {
    session.lastOpenPages = undefined;
    return undefined;
  }
  const summaries: TakeoverOpenPageSummary[] = [];
  for (let index = 0; index < Math.min(pages.length, 12); index += 1) {
    const p = pages[index]!;
    const url = typeof p.url === "function" ? p.url() : "";
    const title =
      typeof p.title === "function" ? await p.title().catch(() => "") : "";
    const isPopup =
      typeof p.opener === "function" ? Boolean(await p.opener().catch(() => null)) : false;
    summaries.push({
      index,
      origin: safeOrigin(url),
      title: title.slice(0, 80),
      active: p === session.page,
      isPopup,
    });
  }
  session.lastOpenPages = summaries;
  return summaries;
}

export async function captureSnapshot(
  ctx: TakeoverRuntimeContext,
  session: ActiveTakeoverSession,
  fallbackWidth: number,
  fallbackHeight: number,
  refreshMetadata = false,
  fanOut = true,
): Promise<TakeoverFrameSnapshot> {
  if (session.captureInFlight) {
    return session.captureInFlight;
  }
  const task = captureSnapshotUncached(
    ctx,
    session,
    fallbackWidth,
    fallbackHeight,
    refreshMetadata,
    fanOut,
  );
  session.captureInFlight = task;
  try {
    return await task;
  } finally {
    if (session.captureInFlight === task) {
      session.captureInFlight = null;
    }
  }
}

/**
 * Build an updated frame snapshot while a modal JS dialog blocks Chromium's renderer,
 * avoiding `page.title()`, `page.evaluate()`, and `Page.captureScreenshot` hangs.
 */
export function buildDialogBlockedFrame(
  session: ActiveTakeoverSession,
  dialogPrompt: TakeoverDialogPrompt | null,
): TakeoverFrameSnapshot | null {
  const prev = session.latestFrame;
  if (!prev) return null;
  const changed = (prev.dialogPrompt?.dialogId ?? null) !== (dialogPrompt?.dialogId ?? null);
  if (changed) {
    session.frameRevision += 1;
  }
  const url = session.page.url();
  const next: TakeoverFrameSnapshot = {
    ...prev,
    url,
    origin: safeOrigin(url),
    mode: session.mode,
    suspendedAgents: session.mode === "control",
    agentAction: getFreshAgentAction(session),
    viewerCount: computeViewerCount(session),
    publicKeyPem: session.publicKeyPem,
    frameHash: prev.frameHash ?? hashFrameData(prev.base64),
    frameRevision: session.frameRevision,
    lockId: session.lockId,
    lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
    bandwidthProfile: session.bandwidthProfile,
    barrier: session.lastBarrier,
    dialogPrompt,
    timestamp: new Date().toISOString(),
  };
  session.latestFrame = next;
  return next;
}

/**
 * Push a JS dialog state change (`dialogPrompt` opened or dismissed) directly to all
 * subscribed WebSocket stream viewers without waiting for a compositor repaint.
 */
export function pushDialogStateToSession(
  session: ActiveTakeoverSession,
  dialogPrompt: TakeoverDialogPrompt | null,
): TakeoverFrameSnapshot | null {
  const prevId = session.latestFrame?.dialogPrompt?.dialogId ?? null;
  const next = buildDialogBlockedFrame(session, dialogPrompt);
  if (!next) return null;
  if (prevId !== (dialogPrompt?.dialogId ?? null)) {
    session.lastFanoutAt = Date.now();
    for (const listener of session.listeners) {
      try {
        listener(next);
      } catch {
        // Isolate observer callback errors.
      }
    }
  }
  return next;
}

async function captureSnapshotUncached(
  ctx: TakeoverRuntimeContext,
  session: ActiveTakeoverSession,
  fallbackWidth: number,
  fallbackHeight: number,
  refreshMetadata: boolean,
  fanOut: boolean,
): Promise<TakeoverFrameSnapshot> {
  // Modal JS dialogs pause Chromium's compositor & JS execution (Page.captureScreenshot,
  // page.title, and page.evaluate hang until resolved). Short-circuit cleanly with the
  // cached frame plus the active dialogPrompt so the operator can respond immediately.
  const preCaptureDialog = ctx.getDialogPrompt ? ctx.getDialogPrompt(session.page) : null;
  if (preCaptureDialog && session.latestFrame) {
    const blocked = fanOut
      ? pushDialogStateToSession(session, preCaptureDialog)
      : buildDialogBlockedFrame(session, preCaptureDialog);
    if (blocked) return blocked;
  }
  const boundCdp = session.cdp;
  const boundPageSwitchVersion = session.pageSwitchVersion;
  const viewportVersion = session.viewportVersion;
  const stale = () =>
    session.cdp !== boundCdp ||
    session.pageSwitchVersion !== boundPageSwitchVersion ||
    session.viewportVersion !== viewportVersion ||
    ctx.sessions.get(session.profileId) !== session;
  // Retry brief Chromium compositor paint races on freshly opened tabs (notably macOS).
  const priorFrame = session.latestFrame;
  const priorPending = session.pendingPaint;
  let result: { data: string } | null = null;
  let lastError: unknown = null;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      result = (await boundCdp.send("Page.captureScreenshot", {
        format: session.screencastFormat,
        quality: session.quality,
      })) as { data: string };
      break;
    } catch (error) {
      lastError = error;
      const msg = error instanceof Error ? error.message : String(error);
      if (session.screencastFormat === "webp" && /format|webp|invalid\s+param/i.test(msg)) {
        session.screencastFormat = "jpeg";
        continue;
      }
      if (
        !/Unable to capture screenshot/i.test(msg) ||
        attempt === 4 ||
        session.page.isClosed() ||
        stale()
      ) {
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (session.page.isClosed() || stale()) {
        throw lastError;
      }
      if (session.latestFrame && session.latestFrame !== priorFrame) {
        return session.latestFrame;
      }
    }
  }
  if (!result) {
    throw lastError ?? new Error("Unable to capture takeover screenshot");
  }
  if (stale()) {
    if (session.latestFrame) return session.latestFrame;
    throw new HansonError("BROWSER_UNAVAILABLE", "Active stream switched tabs during capture.");
  }
  const viewport = session.page.viewportSize();
  const measuredViewport =
    session.overrideWidth === null && !viewport && typeof session.page.evaluate === "function"
      ? await session.page
          .evaluate(() => ({
            width: Math.max(0, Math.round(window.innerWidth || 0)),
            height: Math.max(0, Math.round(window.innerHeight || 0)),
          }))
          .catch(() => null)
      : null;
  const url = session.page.url();
  const [title, activeInput, openPages] = await Promise.all([
    session.page.title().catch(() => session.lastKnownTitle),
    inspectActiveInput(session.page),
    collectOpenPages(session, refreshMetadata),
  ]);
  if (stale()) {
    if (session.latestFrame) return session.latestFrame;
    throw new HansonError("BROWSER_UNAVAILABLE", "Active stream changed during capture.");
  }
  session.lastKnownUrl = url;
  session.lastKnownTitle = title;
  const dialogPrompt = ctx.getDialogPrompt ? ctx.getDialogPrompt(session.page) : undefined;
  // A newer compositor frame wins over a slow screenshot. Still return the
  // fresh editability probe to the operator who just tapped a field.
  if (session.latestFrame && session.latestFrame !== priorFrame) {
    return {
      ...session.latestFrame,
      activeInput,
      openPages,
      barrier: session.lastBarrier,
      ...(dialogPrompt !== undefined ? { dialogPrompt } : {}),
      permissionPrompt: session.permissionPrompt ?? null,
    };
  }
  if (priorPending === session.pendingPaint) clearPendingPaint(session);
  const frameHash = hashFrameData(result.data);
  if (frameHash !== session.frameHash) {
    session.frameHash = frameHash;
    session.frameRevision += 1;
  }
  session.lastSettledRevision = session.frameRevision;
  const snapshot: TakeoverFrameSnapshot = {
    profileId: session.profileId,
    mimeType: session.screencastFormat === "webp" ? "image/webp" : "image/jpeg",
    base64: result.data,
    width:
      session.overrideWidth ??
      viewport?.width ??
      (measuredViewport && measuredViewport.width > 0 ? measuredViewport.width : fallbackWidth),
    height:
      session.overrideHeight ??
      viewport?.height ??
      (measuredViewport && measuredViewport.height > 0 ? measuredViewport.height : fallbackHeight),
    url,
    origin: safeOrigin(url),
    title,
    timestamp: new Date().toISOString(),
    hasVaultEntry: session.hasVaultEntry,
    mode: session.mode,
    suspendedAgents: session.mode === "control",
    agentAction: getFreshAgentAction(session),
    viewerCount: computeViewerCount(session),
    frameHash,
    frameRevision: session.frameRevision,
    publicKeyPem: session.publicKeyPem,
    lockId: session.lockId,
    lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
    bandwidthProfile: session.bandwidthProfile,
    barrier: session.lastBarrier,
    activeInput,
    ...(openPages ? { openPages } : {}),
    ...(dialogPrompt !== undefined ? { dialogPrompt } : {}),
      permissionPrompt: session.permissionPrompt ?? null,
  };
  session.latestFrame = snapshot;
  if (
    fanOut &&
    (priorFrame?.frameHash !== frameHash ||
      priorFrame.url !== url ||
      priorFrame.width !== snapshot.width ||
      priorFrame.height !== snapshot.height ||
      priorFrame.mode !== snapshot.mode ||
      priorFrame.bandwidthProfile !== snapshot.bandwidthProfile ||
      priorFrame.barrier?.barrierKind !== snapshot.barrier?.barrierKind ||
      priorFrame.agentAction?.ts !== snapshot.agentAction?.ts ||
      priorFrame.viewerCount !== snapshot.viewerCount ||
      priorFrame.dialogPrompt?.dialogId !== snapshot.dialogPrompt?.dialogId ||
      priorFrame.openPages !== openPages)
  ) {
    for (const listener of session.listeners) {
      try {
        listener(snapshot);
      } catch {
        // Isolate frame observer errors from captureSnapshot.
      }
    }
  }
  return snapshot;
}

const QUIET_WATCHDOG_STEPS_MS = [550, 1200, 2500, 4500] as const;

/**
 * Reset the headless quiet-repaint probe backoff back to 550ms when live activity occurs
 * (new compositor frame, agent action, Control input, or mode/page switch).
 */
export function resetStreamQuietBackoff(
  ctx: TakeoverRuntimeContext,
  session: ActiveTakeoverSession,
): void {
  session.streamQuietBackoffMs = QUIET_WATCHDOG_STEPS_MS[0];
  if (session.isHeadless && session.streamSubscribers > 0 && session.streamQuietTimer !== null) {
    clearStreamQuietWatchdog(session);
    ensureStreamQuietWatchdog(ctx, session);
  }
}

/**
 * Headless Chromium's `Page.startScreencast` can skip quiet single-frame DOM repaints.
 * While at least one binary WS stream viewer is attached, probe only when screencast has
 * been silent and back off exponentially on unchanged idle pages (`550ms -> 1.2s -> 2.5s -> 4.5s`)
 * so static tabs cut idle headless Chromium screenshot work by ~88% while resetting immediately on activity.
 */
export function ensureStreamQuietWatchdog(
  ctx: TakeoverRuntimeContext,
  session: ActiveTakeoverSession,
): void {
  // Headed Chromium's GPU compositor fires Page.screencastFrame natively on every repaint;
  // periodic Page.captureScreenshot calls on headed macOS windows with mobile device emulation
  // force compositor re-layout flashes on the host desktop window.
  if (!session.isHeadless || session.streamQuietTimer !== null) return;
  const scheduleNext = (delayMs: number) => {
    if (
      ctx.sessions.get(session.profileId) !== session ||
      session.streamSubscribers <= 0 ||
      session.page.isClosed()
    ) {
      clearStreamQuietWatchdog(session);
      return;
    }
    session.streamQuietTimer = setTimeout(() => {
      session.streamQuietTimer = null;
      if (
        ctx.sessions.get(session.profileId) !== session ||
        session.streamSubscribers <= 0 ||
        session.page.isClosed()
      ) {
        return;
      }
      const activeDialog = ctx.getDialogPrompt ? ctx.getDialogPrompt(session.page) : null;
      if (activeDialog) {
        if (session.latestFrame && session.latestFrame.dialogPrompt?.dialogId !== activeDialog.dialogId) {
          pushDialogStateToSession(session, activeDialog);
        }
        scheduleNext(QUIET_WATCHDOG_STEPS_MS[0]);
        return;
      }
      const minSilenceMs = Math.max(500, Math.round(session.streamQuietBackoffMs * 0.85));
      if (Date.now() - session.lastFanoutAt < minSilenceMs || session.captureInFlight) {
        scheduleNext(session.streamQuietBackoffMs);
        return;
      }
      const prevHash = session.frameHash;
      void captureSnapshot(ctx, session, session.maxWidth, session.maxHeight, false, false)
        .then((snap) => {
          if (
            ctx.sessions.get(session.profileId) !== session ||
            session.streamSubscribers <= 0 ||
            session.page.isClosed()
          ) {
            return;
          }
          if (snap === session.latestFrame && snap.frameHash && snap.frameHash !== prevHash) {
            session.lastFanoutAt = Date.now();
            session.streamQuietBackoffMs = QUIET_WATCHDOG_STEPS_MS[0];
            for (const listener of session.listeners) {
              try {
                listener(snap);
              } catch {
                // Isolate observer callback errors.
              }
            }
          } else {
            const idx = QUIET_WATCHDOG_STEPS_MS.indexOf(
              session.streamQuietBackoffMs as (typeof QUIET_WATCHDOG_STEPS_MS)[number],
            );
            session.streamQuietBackoffMs =
              idx >= 0 && idx < QUIET_WATCHDOG_STEPS_MS.length - 1
                ? QUIET_WATCHDOG_STEPS_MS[idx + 1]!
                : QUIET_WATCHDOG_STEPS_MS[QUIET_WATCHDOG_STEPS_MS.length - 1]!;
          }
        })
        .catch(() => {})
        .finally(() => {
          if (
            ctx.sessions.get(session.profileId) === session &&
            session.streamSubscribers > 0 &&
            !session.page.isClosed() &&
            session.streamQuietTimer === null
          ) {
            scheduleNext(session.streamQuietBackoffMs);
          }
        });
    }, delayMs);
    session.streamQuietTimer.unref?.();
  };
  scheduleNext(session.streamQuietBackoffMs || QUIET_WATCHDOG_STEPS_MS[0]);
}

export function maybeUnchangedFrame(
  session: ActiveTakeoverSession,
  snap: TakeoverFrameSnapshot,
  clientHash: string,
): TakeoverFrameSnapshot | TakeoverUnchangedFrame {
  if (clientHash && snap.frameHash && clientHash === snap.frameHash) {
    return {
      unchanged: true,
      profileId: snap.profileId,
      frameHash: snap.frameHash,
      frameRevision: snap.frameRevision ?? session.frameRevision,
      viewportWidth: snap.width,
      viewportHeight: snap.height,
      url: snap.url,
      origin: snap.origin,
      title: snap.title,
      timestamp: snap.timestamp,
      hasVaultEntry: snap.hasVaultEntry,
      mode: session.mode,
      suspendedAgents: session.mode === "control",
      agentAction: getFreshAgentAction(session),
      viewerCount: computeViewerCount(session),
      publicKeyPem: session.publicKeyPem,
      lockId: snap.lockId,
      lockExpiresAt: snap.lockExpiresAt,
      bandwidthProfile: snap.bandwidthProfile,
      barrier: snap.barrier,
      activeInput: snap.activeInput,
      ...(snap.openPages ? { openPages: snap.openPages } : {}),
      ...(snap.dialogPrompt !== undefined ? { dialogPrompt: snap.dialogPrompt } : {}),
      ...(snap.permissionPrompt !== undefined ? { permissionPrompt: snap.permissionPrompt } : {}),
    };
  }
  return snap;
}

/** Strip query strings, fragments, and embedded credentials from URLs transmitted over WS stream headers. */
export function sanitizeTakeoverStreamUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return "";
  if (trimmed === "about:blank") return "about:blank";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return `${parsed.origin}${parsed.pathname}`;
    }
    return `${parsed.protocol}//`;
  } catch {
    const idx = trimmed.search(/[?#]/);
    return idx >= 0 ? trimmed.slice(0, idx) : trimmed;
  }
}

/**
 * Convert a `TakeoverFrameSnapshot` into a zero-base64 uncompressed binary push packet (`HH\x01\x00`)
 * with allowlisted metadata, stripped query/fragment URLs, and a strict producer payload cap below 1 MiB.
 */
export function snapshotToStreamPacket(snapshot: TakeoverFrameSnapshot): Uint8Array<ArrayBuffer> {
  // Reject oversized CDP images before allocating a second multi-megabyte buffer.
  const decodedBytes =
    snapshot.base64 && snapshot.base64.length <= Math.ceil(MAX_STREAM_IMAGE_BYTES / 3) * 4
      ? Buffer.from(snapshot.base64, "base64")
      : new Uint8Array(0);
  // Keep every frame strictly below the 1 MiB Relay limit so mailboxes never stall on oversized JPEGs.
  const imageBytes = decodedBytes.byteLength <= MAX_STREAM_IMAGE_BYTES ? decodedBytes : new Uint8Array(0);
  const safeOpenPages = snapshot.openPages?.map((entry) => ({
    index: entry.index,
    origin: entry.origin,
    title: entry.title.slice(0, 120),
    active: entry.active,
    isPopup: entry.isPopup,
  }));
  const rect = snapshot.activeInput?.rect;
  const safeActiveInput =
    snapshot.activeInput && typeof snapshot.activeInput === "object"
      ? {
          editable: Boolean(snapshot.activeInput.editable),
          ...(rect && [rect.x, rect.y, rect.width, rect.height].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)
            ? { rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }
            : {}),
          ...(typeof snapshot.activeInput.inputType === "string"
            ? { inputType: snapshot.activeInput.inputType.slice(0, 40) }
            : {}),
          ...(typeof snapshot.activeInput.hasSelection === "boolean"
            ? { hasSelection: snapshot.activeInput.hasSelection }
            : {}),
          ...(typeof snapshot.activeInput.hasLoginForm === "boolean"
            ? { hasLoginForm: snapshot.activeInput.hasLoginForm }
            : {}),
        }
      : snapshot.activeInput === null
        ? null
        : undefined;
  const safeDialogPrompt =
    snapshot.dialogPrompt && typeof snapshot.dialogPrompt === "object"
      ? {
          dialogId: snapshot.dialogPrompt.dialogId,
          dialogType: snapshot.dialogPrompt.dialogType,
          origin: snapshot.dialogPrompt.origin,
          message: snapshot.dialogPrompt.message.slice(0, 1_000),
          ...(snapshot.dialogPrompt.defaultValue !== undefined
            ? { defaultValue: snapshot.dialogPrompt.defaultValue.slice(0, 500) }
            : {}),
        }
      : snapshot.dialogPrompt === null
        ? null
        : undefined;
  const safePermissionPrompt =
    snapshot.permissionPrompt && typeof snapshot.permissionPrompt === "object"
      ? {
          promptId: snapshot.permissionPrompt.promptId,
          permission: snapshot.permissionPrompt.permission,
          origin: snapshot.permissionPrompt.origin,
          decisionMode: snapshot.permissionPrompt.decisionMode,
        }
      : snapshot.permissionPrompt === null
        ? null
        : undefined;
  return encodeTakeoverStreamPacket(
    {
      type: "takeover_frame_push",
      profileId: snapshot.profileId,
      mimeType: snapshot.mimeType,
      width: snapshot.width,
      height: snapshot.height,
      url: sanitizeTakeoverStreamUrl(snapshot.url),
      origin: snapshot.origin,
      title: snapshot.title.slice(0, 160),
      timestamp: snapshot.timestamp,
      hasVaultEntry: snapshot.hasVaultEntry,
      ...(snapshot.mode ? { mode: snapshot.mode } : {}),
      ...(snapshot.suspendedAgents !== undefined ? { suspendedAgents: snapshot.suspendedAgents } : {}),
      ...(snapshot.agentAction !== undefined ? { agentAction: snapshot.agentAction } : {}),
      ...(snapshot.viewerCount !== undefined ? { viewerCount: snapshot.viewerCount } : {}),
      ...(snapshot.frameHash ? { frameHash: snapshot.frameHash } : {}),
      ...(snapshot.frameRevision !== undefined ? { frameRevision: snapshot.frameRevision } : {}),
      // The shared stream never carries a controller credential.
      ...(snapshot.controlGeneration !== undefined ? { controlGeneration: snapshot.controlGeneration } : {}),
      ...(snapshot.lockExpiresAt ? { lockExpiresAt: snapshot.lockExpiresAt } : {}),
      ...(snapshot.bandwidthProfile ? { bandwidthProfile: snapshot.bandwidthProfile } : {}),
      ...(snapshot.barrier !== undefined ? { barrier: snapshot.barrier } : {}),
      ...(safeActiveInput !== undefined ? { activeInput: safeActiveInput } : {}),
      ...(safeOpenPages ? { openPages: safeOpenPages } : {}),
      ...(safeDialogPrompt !== undefined ? { dialogPrompt: safeDialogPrompt } : {}),
      ...(safePermissionPrompt !== undefined ? { permissionPrompt: safePermissionPrompt } : {}),
    },
    imageBytes,
  );
}
