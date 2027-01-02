import { randomUUID } from "node:crypto";
import type { Page } from "playwright-core";
import { HansonError } from "../contracts";
import type { ChallengeE2eeBox } from "../crypto/challenge-e2ee";
import { ActiveProfileSessions } from "./active-profile-sessions";
import {
  buildDialogBlockedFrame,
  captureSnapshot,
  collectOpenPages,
  ensureStreamQuietWatchdog,
  maybeUnchangedFrame,
  pushDialogStateToSession,
  resetStreamQuietBackoff,
} from "./takeover/capture";
import {
  dispatchEncryptedInput,
  dispatchSealedInput,
  dispatchTakeoverInput,
} from "./takeover/input-dispatch";
import {
  assertSessionOwnership,
  buildLockInfo,
  buildSessionInfo,
  findWatcher,
  listWatchers,
  rememberWatcher,
} from "./takeover/ownership";
import {
  applyBandwidthPreset,
  clearScreencastIdleTimer,
  clearStreamQuietWatchdog,
  enforceMultiViewer60Fps,
  ensureScreencastActive,
  reportSessionViewerRtt,
  scheduleScreencastIdlePause,
} from "./takeover/screencast";
import {
  expireIfIdle,
  reconnectSession,
  startSession,
  stopSession,
  switchSessionMode,
  switchSessionPage,
} from "./takeover/session-lifecycle";
import {
  DEFAULT_SCREENCAST_IDLE_PAUSE_MS,
  MAX_FRAME_AGE_MS,
  computeViewerCount,
  getFreshAgentAction,
  hashFrameData,
  safeOrigin,
  tokensEqual,
  type ActiveTakeoverSession,
  type TakeoverAgentAction,
  type TakeoverBandwidthPreset,
  type TakeoverBandwidthProfile,
  type TakeoverFrameQueryOptions,
  type TakeoverFrameSnapshot,
  type TakeoverInputEvent,
  type TakeoverLockInfo,
  type TakeoverMode,
  type TakeoverModeSwitchResult,
  type TakeoverOwnershipOptions,
  type TakeoverReconnectResult,
  type TakeoverResumeResult,
  type TakeoverRuntimeContext,
  type TakeoverSessionExpiredEvent,
  type TakeoverSessionInfo,
  type TakeoverStreamOptions,
  type TakeoverUnchangedFrame,
} from "./takeover/types";

export { sanitizeTakeoverStreamUrl, snapshotToStreamPacket } from "./takeover/capture";
export {
  classifyTakeoverBarrier,
  classifyTakeoverBarrierError,
  detectTakeoverBarrier,
} from "./takeover/dom-probes";
export {
  DEFAULT_SCREENCAST_IDLE_PAUSE_MS,
  TAKEOVER_BANDWIDTH_PRESETS,
  TakeoverInputEventSchema,
  type TakeoverActiveInputInfo,
  type TakeoverAgentAction,
  type TakeoverBandwidthPreset,
  type TakeoverBandwidthProfile,
  type TakeoverBarrierClassification,
  type TakeoverBarrierKind,
  type TakeoverFrameQueryOptions,
  type TakeoverFrameSnapshot,
  type TakeoverInputEvent,
  type TakeoverLockInfo,
  type TakeoverMode,
  type TakeoverModeSwitchResult,
  type TakeoverOpenPageSummary,
  type TakeoverOwnershipOptions,
  type TakeoverReconnectResult,
  type TakeoverResumeResult,
  type TakeoverSessionExpiredEvent,
  type TakeoverSessionInfo,
  type TakeoverStreamOptions,
  type TakeoverUnchangedFrame,
  type TakeoverViewportOverride,
} from "./takeover/types";

/**
 * Manages live CDP `Page.startScreencast` frame streaming, exclusive expiring operator locks,
 * resilient mobile network-switch reconnection, adaptive bandwidth throttling, E2EE input
 * verification, and remote input forwarding (`click`, `move`, `scroll`, `type`, `key`).
 */
export class TakeoverSessionManager {
  readonly profiles = new ActiveProfileSessions<ActiveTakeoverSession>();
  private readonly sessions = this.profiles.streams;
  private nextSessionGeneration = 1;
  private readonly expiredProfiles = this.profiles.expired;
  private readonly defaultScreencastIdlePauseMs: number;
  private readonly ctx: TakeoverRuntimeContext;

  constructor(options?: {
    screencastIdlePauseMs?: number;
    onSessionExpired?: (event: TakeoverSessionExpiredEvent) => void;
    onSessionClosed?: (profileId: string, mode: TakeoverMode) => void;
    onPageSwitched?: (profileId: string, page: Page) => void;
    getDialogPrompt?: TakeoverRuntimeContext["getDialogPrompt"];
    resolveDialog?: TakeoverRuntimeContext["resolveDialog"];
    resolvePermission?: TakeoverRuntimeContext["resolvePermission"];
  }) {
    this.defaultScreencastIdlePauseMs = Math.max(
      100,
      Math.round(options?.screencastIdlePauseMs ?? DEFAULT_SCREENCAST_IDLE_PAUSE_MS),
    );
    this.ctx = {
      sessions: this.sessions,
      expiredProfiles: this.expiredProfiles,
      onSessionExpired: options?.onSessionExpired,
      onSessionClosed: options?.onSessionClosed,
      onPageSwitched: options?.onPageSwitched,
      getDialogPrompt: options?.getDialogPrompt,
      resolveDialog: options?.resolveDialog,
      resolvePermission: options?.resolvePermission,
    };
  }

  public setDialogAndPermissionHandlers(handlers: {
    permissionMode?: TakeoverRuntimeContext["permissionMode"];
    getDialogPrompt?: TakeoverRuntimeContext["getDialogPrompt"];
    resolveDialog?: TakeoverRuntimeContext["resolveDialog"];
    resolvePermission?: TakeoverRuntimeContext["resolvePermission"];
  }): void {
    this.ctx.getDialogPrompt = handlers.getDialogPrompt;
    this.ctx.resolveDialog = handlers.resolveDialog;
    this.ctx.permissionMode = handlers.permissionMode;
    this.ctx.resolvePermission = handlers.resolvePermission;
  }

  public notifyDialogChanged(page: Page): void {
    const prompt = this.ctx.getDialogPrompt ? this.ctx.getDialogPrompt(page) : null;
    for (const [, session] of this.sessions.entries()) {
      if (session.page === page && !session.page.isClosed()) {
        pushDialogStateToSession(session, prompt);
      }
    }
  }

  /** Return the authoritative live Playwright Page currently attached to an active stream, or `null`. */
  public getActivePage(profileId: string): Page | null {
    if (!this.isActive(profileId)) return null;
    const session = this.sessions.get(profileId);
    return session && !session.page.isClosed() ? session.page : null;
  }

  public watchers(profileId: string) {
    return listWatchers(this.sessions.get(profileId));
  }

  public async joinWatch(profileId: string, sessionId: string): Promise<TakeoverFrameSnapshot> {
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed()) throw new HansonError("SESSION_EXPIRED", "Stream has ended.");
    const snap = await this.getLatestFrame(profileId);
    if (!snap || this.sessions.get(profileId) !== session) throw new HansonError("SESSION_EXPIRED", "Stream changed.");
    const lockId =
      session.ownerSessionId === sessionId && session.mode === "watch"
        ? session.lockId
        : rememberWatcher(session, sessionId, `tkw_${randomUUID()}`).lockId;
    return {
      ...snap,
      lockId,
      mode: "watch",
      suspendedAgents: false,
      resumeToken: undefined,
      controlGeneration: session.controlGeneration,
    };
  }

  public viewerFrame<T extends TakeoverFrameSnapshot | TakeoverUnchangedFrame>(
    profileId: string,
    owner: { sessionId: string; lockId: string },
    frame: T,
  ): T {
    const session = this.sessions.get(profileId);
    if (session && findWatcher(session, owner)) {
      return { ...frame, mode: "watch", suspendedAgents: false, lockId: owner.lockId, resumeToken: undefined };
    }
    this.assertOwnership(profileId, owner);
    return frame;
  }

  /** Pre-check ownership before mutating recovery pause state or browser lifecycle. */
  public assertCanAcquire(profileId: string, options?: TakeoverOwnershipOptions): void {
    if (!this.isActive(profileId)) return;
    const session = this.sessions.get(profileId);
    if (!session || session.mode !== "control") return;
    assertSessionOwnership(session, options, "acquire takeover", true);
  }

  /** Vault access always requires both owner tokens. No force or legacy lock-only fallback. */
  public requireVaultPage(profileId: string, owner: { sessionId: string; lockId: string }): Page {
    const session = expireIfIdle(this.ctx, profileId) ? undefined : this.sessions.get(profileId);
    if (
      !session ||
      session.mode !== "control" ||
      session.pageSwitchInFlight ||
      session.page.isClosed() ||
      !session.ownerSessionId ||
      !owner.sessionId ||
      !owner.lockId ||
      !tokensEqual(session.ownerSessionId, owner.sessionId) ||
      !tokensEqual(session.lockId, owner.lockId)
    ) {
      throw new HansonError("FORBIDDEN", "Active Take Over control required.");
    }
    session.lastActivityAt = Date.now();
    return session.page;
  }

  /** Pre-check ownership on an existing stream before mutating recovery state. */
  public assertOwnership(
    profileId: string,
    options?: TakeoverOwnershipOptions,
    actionLabel = "modify this stream",
  ): void {
    if (expireIfIdle(this.ctx, profileId)) {
      throw new HansonError(
        "SESSION_EXPIRED",
        "Remote takeover session expired due to inactivity. Start takeover again.",
        { reasonCode: "TAKEOVER_IDLE_EXPIRED", profileId },
      );
    }
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed()) {
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        "No active stream or takeover session for this profile.",
      );
    }
    assertSessionOwnership(session, options, actionLabel, session.mode === "control");
  }

  /** Actively expire any active takeover sessions past their idle timeout. */
  public sweepExpiredSessions(): string[] {
    const expired: string[] = [];
    for (const profileId of Array.from(this.sessions.keys())) {
      if (expireIfIdle(this.ctx, profileId)) {
        expired.push(profileId);
      }
    }
    return expired;
  }

  public getMode(profileId: string): TakeoverMode | null {
    if (!this.isActive(profileId)) return null;
    return this.sessions.get(profileId)?.mode ?? null;
  }

  /**
   * Switch an active stream live between `"watch"` (read-only live view, agents unpaused)
   * and `"control"` (exclusive operator takeover, agents suspended) without detaching CDP.
   */
  public setMode(
    profileId: string,
    mode: TakeoverMode,
    options?: TakeoverOwnershipOptions & { skipScreencastRestart?: boolean },
  ): TakeoverModeSwitchResult {
    return switchSessionMode(this.ctx, profileId, mode, options);
  }

  /** Record live agent visual action telemetry so Watch HUD frames show real-time agent activity. */
  public recordAgentAction(profileId: string, action: TakeoverAgentAction): void {
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed() || session.mode === "control") return;
    session.lastAgentAction = action;
    if (session.streamSubscribers > 0) {
      session.lastClientAccessAt = Date.now();
      resetStreamQuietBackoff(this.ctx, session);
      void ensureScreencastActive(this.ctx, session).catch(() => {});
    }
    if (session.latestFrame) {
      const viewerCount = computeViewerCount(session);
      const updated: TakeoverFrameSnapshot = {
        ...session.latestFrame,
        agentAction: action,
        viewerCount,
        timestamp: new Date().toISOString(),
      };
      session.latestFrame = updated;
      if (session.listeners.size > 0) {
        // Metadata-only push (~350B header, 0 image bytes) avoids re-sending unchanged JPEGs over Relay.
        const metaOnly: TakeoverFrameSnapshot = { ...updated, base64: "" };
        for (const listener of session.listeners) {
          try {
            listener(metaOnly);
          } catch {
            // Isolate observer callback errors across independent viewers.
          }
        }
      }
    }
  }

  /** Broadcast live viewer-count changes immediately and enforce 60 FPS when 2+ devices watch. */
  private notifyViewerCountChange(
    session: ActiveTakeoverSession,
    options?: { includeImage?: boolean },
  ): void {
    const viewerCount = computeViewerCount(session);
    if (viewerCount > 1) {
      enforceMultiViewer60Fps(this.ctx, session);
    }
    if (!session.latestFrame) return;
    const updated: TakeoverFrameSnapshot = {
      ...session.latestFrame,
      viewerCount,
      timestamp: new Date().toISOString(),
    };
    session.latestFrame = updated;
    if (session.streamSubscribers <= 0 || session.listeners.size === 0) return;
    const payload: TakeoverFrameSnapshot =
      options?.includeImage === true ? updated : { ...updated, base64: "" };
    for (const listener of session.listeners) {
      try {
        listener(payload);
      } catch {
        // Isolate observer callback errors across independent viewers.
      }
    }
  }

  /** Update the authoritative count of remote viewers currently connected via the Cloudflare Relay DO. */
  public setRelayViewerCount(
    profileId: string,
    count: number,
    options?: { pushIfUnchanged?: boolean },
  ): void {
    if (!Number.isFinite(count)) return;
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed()) return;
    const next = Math.max(0, Math.min(64, Math.floor(count)));
    const increased = next > session.relayViewerCount;
    const changed = session.relayViewerCount !== next;
    session.relayViewerCount = next;
    if (next > 0 && session.streamSubscribers > 0) {
      session.lastClientAccessAt = Date.now();
      void ensureScreencastActive(this.ctx, session).catch(() => {});
    }
    if (changed || (next > 0 && options?.pushIfUnchanged === true)) {
      this.notifyViewerCountChange(session, {
        includeImage: options?.pushIfUnchanged !== false && (increased || options?.pushIfUnchanged === true),
      });
    }
  }

  /** Return the current live connected viewer count for an active stream (0 when inactive). */
  public getViewerCount(profileId: string): number {
    if (!this.isActive(profileId)) return 0;
    const session = this.sessions.get(profileId);
    return session ? computeViewerCount(session) : 0;
  }

  /** In Watch mode, seamlessly follow the agent's active page if it switches tabs. */
  public async followActivePage(profileId: string, page: Page): Promise<void> {
    const session = this.sessions.get(profileId);
    if (!session || session.mode !== "watch" || session.page === page || page.isClosed()) {
      return;
    }
    await switchSessionPage(this.ctx, session, page).catch(() => {});
  }

  public isActive(profileId: string): boolean {
    if (expireIfIdle(this.ctx, profileId)) {
      return false;
    }
    const session = this.sessions.get(profileId);
    return Boolean(session && !session.page.isClosed());
  }

  public hasAnyActive(): boolean {
    for (const profileId of this.sessions.keys()) {
      if (this.isActive(profileId)) {
        return true;
      }
    }
    return false;
  }

  public hasAnyActiveControl(): boolean {
    for (const [profileId, session] of this.sessions.entries()) {
      if (this.isActive(profileId) && session.mode === "control") {
        return true;
      }
    }
    return false;
  }

  public isExpired(profileId: string): boolean {
    return expireIfIdle(this.ctx, profileId);
  }

  /** Return non-secret exclusive lock metadata for an active takeover session, or `null`. */
  public getActiveLock(profileId: string): TakeoverLockInfo | null {
    if (!this.isActive(profileId)) return null;
    const session = this.sessions.get(profileId);
    return session ? buildLockInfo(session) : null;
  }

  /**
   * Return the session's ephemeral RSA-OAEP public key (SPKI PEM) so remote clients
   * can seal keyboard/paste input locally before sending over the Relay.
   */
  public getPublicKeyPem(profileId: string): string | null {
    if (!this.isActive(profileId)) return null;
    return this.sessions.get(profileId)?.publicKeyPem ?? null;
  }

  /** Return structured non-secret diagnostic state for an active takeover session. */
  public getSessionInfo(profileId: string): TakeoverSessionInfo | null {
    if (!this.isActive(profileId)) return null;
    const session = this.sessions.get(profileId);
    return session ? buildSessionInfo(session) : null;
  }

  /**
   * Guard invoked before agent operations: suspends automated work ONLY while an operator holds
   * an exclusive `"control"` takeover lock on `profileId`, raising `PROFILE_PAUSED` with
   * `reasonCode: "TAKEOVER_ACTIVE"`. Passive `"watch"` streams NEVER block agents.
   */
  public assertNotUnderTakeover(profileId: string, operation = "agent operation"): void {
    const lock = this.getActiveLock(profileId);
    if (!lock || lock.mode !== "control") return;
    throw new HansonError(
      "PROFILE_PAUSED",
      `Profile "${profileId}" is under active operator takeover; ${operation} is suspended until explicit handback.`,
      {
        reasonCode: "TAKEOVER_ACTIVE",
        profileId,
        lockExpiresAt: lock.expiresAt,
      },
    );
  }

  public getSessionGeneration(profileId: string): number | null {
    return this.isActive(profileId) ? (this.sessions.get(profileId)?.sessionGeneration ?? null) : null;
  }

  public subscribe(
    profileId: string,
    listener: (frame: TakeoverFrameSnapshot) => void,
    options?: { emitLatest?: boolean; source?: "local" | "relay"; onClose?: () => void },
  ): () => void {
    const session = this.sessions.get(profileId);
    if (!session) {
      try {
        options?.onClose?.();
      } catch {
        // Isolate observer callback errors.
      }
      return () => {};
    }
    const deliver = (frame: TakeoverFrameSnapshot) => listener({ ...frame, controlGeneration: session.controlGeneration });
    session.listeners.add(deliver);
    if (options?.onClose) {
      session.closeListeners.add(options.onClose);
    }
    const isStreamSub = options?.emitLatest === true;
    const isRelaySub = options?.source === "relay";
    if (isStreamSub) {
      session.streamSubscribers += 1;
      if (isRelaySub) {
        if (session.relayViewerCount === 0) session.relayViewerCount = 1;
      } else {
        session.localStreamSubscribers += 1;
      }
      session.lastClientAccessAt = Date.now();
      clearScreencastIdleTimer(session);
      void ensureScreencastActive(this.ctx, session).catch(() => {});
      ensureStreamQuietWatchdog(this.ctx, session);
      const viewerCount = computeViewerCount(session);
      if (viewerCount > 1) {
        enforceMultiViewer60Fps(this.ctx, session);
      }
      if (session.latestFrame) {
        const updated: TakeoverFrameSnapshot = {
          ...session.latestFrame,
          viewerCount,
        };
        const countChanged = session.latestFrame.viewerCount !== viewerCount;
        session.latestFrame = updated;
        // New subscriber receives the full image immediately; existing subscribers only need a lightweight metadata update.
        try {
          deliver(updated);
        } catch {
          // Isolate observer callback errors.
        }
        if (countChanged) {
          const metaOnly: TakeoverFrameSnapshot = { ...updated, base64: "" };
          for (const existing of session.listeners) {
            if (existing === deliver) continue;
            try {
              existing(metaOnly);
            } catch {
              // Isolate observer callback errors.
            }
          }
        }
      }
    }
    let unsubscribed = false;
    return () => {
      if (unsubscribed) return;
      unsubscribed = true;
      session.listeners.delete(deliver);
      if (options?.onClose) {
        session.closeListeners.delete(options.onClose);
      }
      if (isStreamSub) {
        session.streamSubscribers = Math.max(0, session.streamSubscribers - 1);
        if (isRelaySub) {
          session.relayViewerCount = 0;
        } else {
          session.localStreamSubscribers = Math.max(0, session.localStreamSubscribers - 1);
        }
        if (session.streamSubscribers === 0) {
          clearStreamQuietWatchdog(session);
          session.lastClientAccessAt = Date.now();
          scheduleScreencastIdlePause(this.ctx, session);
        } else {
          this.notifyViewerCountChange(session);
        }
      }
    };
  }

  /** Keep screencast warm while a WebSocket stream viewer is connected/ACKing. */
  public touchStreamViewer(profileId: string): boolean {
    if (expireIfIdle(this.ctx, profileId)) return false;
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed()) return false;
    session.lastClientAccessAt = Date.now();
    void ensureScreencastActive(this.ctx, session).catch(() => {});
    return true;
  }

  /**
   * Auto-adapt screencast quality/resolution from measured viewer ACK RTT when the operator
   * has not manually pinned a bandwidth preset, using 8s hysteresis to prevent flapping.
   */
  public reportViewerRtt(profileId: string, rttMs: number, now = Date.now()): void {
    const session = this.sessions.get(profileId);
    if (!session) return;
    reportSessionViewerRtt(this.ctx, session, rttMs, now);
  }

  public async start(
    profileId: string,
    page: Page,
    options?: TakeoverStreamOptions,
  ): Promise<TakeoverFrameSnapshot> {
    return startSession(this.ctx, profileId, page, options, {
      sessionGeneration: this.nextSessionGeneration++,
      defaultScreencastIdlePauseMs: this.defaultScreencastIdlePauseMs,
      isActive: (id) => this.isActive(id),
      joinWatch: (id, sessionId) => this.joinWatch(id, sessionId),
      stop: (id) => this.stop(id),
    });
  }

  /**
   * Re-attach a mobile operator after a Wi-Fi/cellular network switch using the issued
   * `resumeToken` without losing the active takeover tab or dropping the exclusive lock.
   */
  public async reconnect(
    profileId: string,
    resumeToken: string,
    options?: { bandwidthProfile?: TakeoverBandwidthProfile },
  ): Promise<TakeoverReconnectResult> {
    return reconnectSession(this.ctx, profileId, resumeToken, options, (id, profile) =>
      this.setBandwidthProfile(id, profile),
    );
  }

  /**
   * Dynamically adjust screencast quality/resolution/throttling mid-session for mobile networks
   * without dropping the active tab, viewport override, or exclusive operator lock.
   */
  public async setBandwidthProfile(
    profileId: string,
    profile: TakeoverBandwidthProfile,
    options?: TakeoverOwnershipOptions,
  ): Promise<TakeoverBandwidthPreset> {
    if (expireIfIdle(this.ctx, profileId)) {
      throw new HansonError(
        "SESSION_EXPIRED",
        "Remote takeover session expired due to inactivity. Start takeover again.",
        { reasonCode: "TAKEOVER_IDLE_EXPIRED", profileId },
      );
    }
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed()) {
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        "No active remote takeover session for this profile.",
      );
    }
    assertSessionOwnership(
      session,
      options,
      "change stream bandwidth",
      session.mode === "control",
    );
    session.manualBandwidthOverride = true;
    return applyBandwidthPreset(this.ctx, session, profile);
  }

  public async getLatestFrame(profileId: string): Promise<TakeoverFrameSnapshot | null>;
  public async getLatestFrame(
    profileId: string,
    options?: TakeoverFrameQueryOptions,
  ): Promise<TakeoverFrameSnapshot | TakeoverUnchangedFrame | null>;
  public async getLatestFrame(
    profileId: string,
    options?: TakeoverFrameQueryOptions,
  ): Promise<TakeoverFrameSnapshot | TakeoverUnchangedFrame | null> {
    if (expireIfIdle(this.ctx, profileId)) {
      throw new HansonError(
        "SESSION_EXPIRED",
        "Remote takeover session expired due to inactivity. Start takeover again.",
        { reasonCode: "TAKEOVER_IDLE_EXPIRED", profileId },
      );
    }
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed()) {
      this.sessions.delete(profileId);
      return null;
    }
    const clientHash = options?.ifNoneMatch?.trim() || options?.lastFrameHash?.trim() || "";
    // Modal JS dialogs pause Chromium's renderer (page.title / Page.captureScreenshot hang).
    // Short-circuit immediately with the cached frame + active dialogPrompt so the Portal HUD renders it.
    const activeDialog = this.ctx.getDialogPrompt ? this.ctx.getDialogPrompt(session.page) : null;
    if (activeDialog && session.latestFrame) {
      session.lastClientAccessAt = Date.now();
      const blocked = buildDialogBlockedFrame(session, activeDialog);
      if (blocked) return maybeUnchangedFrame(session, blocked, clientHash);
    }
    // Passive frame polling never extends operator idle timeout; only start(), reconnect(), setMode(), and dispatchInput() do.
    // It does wake a paused screencast and records client access so GPU encoding stops again once the viewer goes idle.
    await ensureScreencastActive(this.ctx, session);
    const frameAgeMs = session.latestFrame ? Date.now() - Date.parse(session.latestFrame.timestamp) : Infinity;
    if (session.latestFrame && frameAgeMs <= MAX_FRAME_AGE_MS) {
      const url = session.page.url();
      const title = await session.page.title().catch(() => session.lastKnownTitle || session.latestFrame?.title || "");
      session.lastKnownTitle = title;
      session.lastKnownUrl = url;
      const openPages = await collectOpenPages(session, false);
      if (!session.latestFrame || this.sessions.get(profileId) !== session) return null;
      const dialogPrompt = this.ctx.getDialogPrompt ? this.ctx.getDialogPrompt(session.page) : undefined;
      session.latestFrame = {
        ...session.latestFrame,
        url,
        origin: safeOrigin(url),
        title,
        mode: session.mode,
        suspendedAgents: session.mode === "control",
        agentAction: getFreshAgentAction(session),
        viewerCount: computeViewerCount(session),
        publicKeyPem: session.publicKeyPem,
        frameHash: session.latestFrame.frameHash ?? hashFrameData(session.latestFrame.base64),
        frameRevision: session.latestFrame.frameRevision ?? session.frameRevision,
        lockId: session.lockId,
        lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
        bandwidthProfile: session.bandwidthProfile,
        barrier: session.lastBarrier,
        ...(dialogPrompt !== undefined ? { dialogPrompt } : {}),
        ...(openPages ? { openPages } : { openPages: undefined }),
      };
      return maybeUnchangedFrame(session, session.latestFrame, clientHash);
    }
    const fresh = await captureSnapshot(this.ctx, session, session.maxWidth, session.maxHeight, false, false);
    return maybeUnchangedFrame(session, fresh, clientHash);
  }

  /**
   * Decrypt a session-scoped RSA-OAEP (SHA-256) base64 ciphertext locally inside the node
   * and dispatch keyboard/paste input to Playwright without logging or persisting plaintext.
   */
  public async dispatchSealedInput(
    profileId: string,
    sealedPayload: string,
    options?: { settleMs?: number; e2eeBox?: ChallengeE2eeBox; requireBound?: boolean } & TakeoverOwnershipOptions,
  ): Promise<TakeoverFrameSnapshot | null> {
    return dispatchSealedInput(this.ctx, profileId, sealedPayload, options, (id, profile, opts) =>
      this.setBandwidthProfile(id, profile, opts),
    );
  }

  /**
   * Decrypt and verify an E2EE-sealed text input locally inside the daemon and inject it
   * via `Input.insertText` without ever logging or persisting plaintext.
   * Supports both bound compact JWE (`hansonhub-takeover-input-v1`) and legacy RSA-OAEP envelopes.
   */
  public async dispatchEncryptedInput(
    profileId: string,
    sealedPayload: string,
    e2eeBox: ChallengeE2eeBox,
    options?: { settleMs?: number; requireBound?: boolean } & TakeoverOwnershipOptions,
  ): Promise<TakeoverFrameSnapshot | null> {
    return dispatchEncryptedInput(this.ctx, profileId, sealedPayload, e2eeBox, options, (id, profile, opts) =>
      this.setBandwidthProfile(id, profile, opts),
    );
  }

  public async dispatchInput(
    profileId: string,
    rawEvent: TakeoverInputEvent,
    options?: { settleMs?: number } & TakeoverOwnershipOptions,
  ): Promise<TakeoverFrameSnapshot | null> {
    return dispatchTakeoverInput(this.ctx, profileId, rawEvent, options, (id, profile, opts) =>
      this.setBandwidthProfile(id, profile, opts),
    );
  }

  /**
   * Explicit operator handback: verifies lock ownership when supplied, cleanly tears down
   * CDP screencast and listeners, releases the exclusive takeover lock, and signals workflow resume.
   */
  public async resumeAfterTakeover(
    profileId: string,
    options?: { operatorId?: string; resumeToken?: string; force?: boolean },
  ): Promise<TakeoverResumeResult> {
    const session = this.sessions.get(profileId);
    if (!session) {
      this.expiredProfiles.delete(profileId);
      return {
        profileId,
        released: true,
        resumedAt: new Date().toISOString(),
        hadActiveSession: false,
        operatorId: null,
      };
    }

    if (!options?.force) {
      if (options?.resumeToken && !tokensEqual(session.resumeToken, options.resumeToken)) {
        throw new HansonError(
          "FORBIDDEN",
          "Invalid takeover resume token; refusing to release exclusive operator lock.",
          { reasonCode: "TAKEOVER_RESUME_TOKEN_INVALID", profileId },
        );
      }
      if (options?.operatorId && session.operatorId !== options.operatorId) {
        throw new HansonError(
          "FORBIDDEN",
          "Only the active takeover operator may hand back control.",
          { reasonCode: "TAKEOVER_ACTIVE", profileId },
        );
      }
    }

    const operatorId = session.operatorId;
    await this.stop(profileId);
    return {
      profileId,
      released: true,
      resumedAt: new Date().toISOString(),
      hadActiveSession: true,
      operatorId,
    };
  }

  public async stop(
    profileId: string,
    options?: { preserveExpired?: boolean; enforceOwnership?: boolean } & TakeoverOwnershipOptions,
  ): Promise<void> {
    return stopSession(this.ctx, profileId, options);
  }

  public async stopAll(): Promise<void> {
    const ids = Array.from(this.sessions.keys());
    await Promise.allSettled(ids.map((id) => this.stop(id)));
  }
}
