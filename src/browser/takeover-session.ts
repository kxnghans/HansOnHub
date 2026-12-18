import type { CDPSession, Page } from "playwright-core";
import { z } from "zod";
import { HansonError } from "../contracts";

export const TakeoverInputEventSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("click"),
      x: z.number().finite().min(0).max(16_384),
      y: z.number().finite().min(0).max(16_384),
      button: z.enum(["left", "right", "middle"]).optional().default("left"),
      clickCount: z.number().int().min(1).max(3).optional().default(1),
    })
    .strict(),
  z
    .object({
      type: z.literal("move"),
      x: z.number().finite().min(0).max(16_384),
      y: z.number().finite().min(0).max(16_384),
    })
    .strict(),
  z
    .object({
      type: z.literal("scroll"),
      x: z.number().finite().min(0).max(16_384),
      y: z.number().finite().min(0).max(16_384),
      deltaX: z.number().finite().min(-10_000).max(10_000),
      deltaY: z.number().finite().min(-10_000).max(10_000),
    })
    .strict(),
  z
    .object({
      type: z.literal("type"),
      text: z.string().min(1).max(1_024),
    })
    .strict(),
  z
    .object({
      type: z.literal("key"),
      key: z.string().min(1).max(64),
      code: z.string().min(1).max(64).optional(),
      modifiers: z.number().int().min(0).max(15).optional().default(0),
    })
    .strict(),
]);

export type TakeoverInputEvent = z.infer<typeof TakeoverInputEventSchema>;

export interface TakeoverStreamOptions {
  quality?: number;
  maxWidth?: number;
  maxHeight?: number;
  hasVaultEntry?: boolean;
  idleTimeoutMs?: number;
}

export interface TakeoverFrameSnapshot {
  profileId: string;
  mimeType: "image/jpeg";
  base64: string;
  width: number;
  height: number;
  url: string;
  origin: string | null;
  title: string;
  timestamp: string;
  hasVaultEntry: boolean;
}

interface ScreencastFramePayload {
  data: string;
  metadata?: {
    deviceWidth?: number;
    deviceHeight?: number;
  };
  sessionId: number;
}

interface ActiveTakeoverSession {
  profileId: string;
  page: Page;
  cdp: CDPSession;
  quality: number;
  hasVaultEntry: boolean;
  idleTimeoutMs: number;
  lastActivityAt: number;
  latestFrame: TakeoverFrameSnapshot | null;
  onClose: () => void;
  listeners: Set<(frame: TakeoverFrameSnapshot) => void>;
}

const DEFAULT_SCREENCAST_QUALITY = 65;
const DEFAULT_MAX_WIDTH = 1280;
const DEFAULT_MAX_HEIGHT = 800;
// Headless screencasts only emit on repaint, so a cached frame older than this is re-captured on demand.
const MAX_FRAME_AGE_MS = 1500;
// Brief post-input settle window so click/type effects paint before returning a fresh snapshot.
const DEFAULT_INPUT_SETTLE_MS = 120;
// Expire idle takeover sessions automatically so stale tabs never linger open indefinitely.
const DEFAULT_IDLE_TIMEOUT_MS = 15 * 60 * 1000;

function safeOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

/**
 * Manages live CDP `Page.startScreencast` frame streaming and remote input forwarding
 * (`click`, `move`, `scroll`, `type`, `key`) for paused operator takeover tabs so
 * remote operators on phones, laptops, or cloud workspaces can clear sign-in walls,
 * 2FA prompts, and CAPTCHAs without physical access to the host desktop.
 */
export class TakeoverSessionManager {
  private readonly sessions = new Map<string, ActiveTakeoverSession>();
  private readonly expiredProfiles = new Set<string>();

  private expireIfIdle(profileId: string): boolean {
    const session = this.sessions.get(profileId);
    if (!session) {
      return this.expiredProfiles.has(profileId);
    }
    if (Date.now() - session.lastActivityAt > session.idleTimeoutMs) {
      this.expiredProfiles.add(profileId);
      void this.stop(profileId, { preserveExpired: true });
      return true;
    }
    return false;
  }

  public isActive(profileId: string): boolean {
    if (this.expireIfIdle(profileId)) {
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

  public isExpired(profileId: string): boolean {
    return this.expireIfIdle(profileId);
  }

  public subscribe(
    profileId: string,
    listener: (frame: TakeoverFrameSnapshot) => void,
  ): () => void {
    const session = this.sessions.get(profileId);
    if (!session) {
      return () => {};
    }
    session.listeners.add(listener);
    return () => {
      session.listeners.delete(listener);
    };
  }

  public async start(
    profileId: string,
    page: Page,
    options?: TakeoverStreamOptions,
  ): Promise<TakeoverFrameSnapshot> {
    await this.stop(profileId);
    this.expiredProfiles.delete(profileId);

    const quality = Math.min(90, Math.max(25, Math.round(options?.quality ?? DEFAULT_SCREENCAST_QUALITY)));
    const maxWidth = Math.min(1920, Math.max(320, Math.round(options?.maxWidth ?? DEFAULT_MAX_WIDTH)));
    const maxHeight = Math.min(1200, Math.max(240, Math.round(options?.maxHeight ?? DEFAULT_MAX_HEIGHT)));
    const hasVaultEntry = Boolean(options?.hasVaultEntry);
    const idleTimeoutMs = Math.max(1_000, Math.round(options?.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS));

    const cdp = await page.context().newCDPSession(page);
    const session: ActiveTakeoverSession = {
      profileId,
      page,
      cdp,
      quality,
      hasVaultEntry,
      idleTimeoutMs,
      lastActivityAt: Date.now(),
      latestFrame: null,
      listeners: new Set(),
      onClose: () => {
        if (this.sessions.get(profileId) === session) void this.stop(profileId);
      },
    };
    this.sessions.set(profileId, session);

    page.once("close", session.onClose);

    cdp.on("Page.screencastFrame", (payload: ScreencastFramePayload) => {
      void cdp.send("Page.screencastFrameAck", { sessionId: payload.sessionId }).catch(() => {});
      if (this.sessions.get(profileId) !== session || page.isClosed()) {
        return;
      }
      const url = page.url();
      const snapshot: TakeoverFrameSnapshot = {
        profileId,
        mimeType: "image/jpeg",
        base64: payload.data,
        width: payload.metadata?.deviceWidth ?? maxWidth,
        height: payload.metadata?.deviceHeight ?? maxHeight,
        url,
        origin: safeOrigin(url),
        title: session.latestFrame?.title ?? "",
        timestamp: new Date().toISOString(),
        hasVaultEntry: session.hasVaultEntry,
      };
      session.latestFrame = snapshot;
      for (const listener of session.listeners) {
        try {
          listener(snapshot);
        } catch {
          // Isolate frame observer errors from the CDP stream.
        }
      }
    });

    try {
      await cdp.send("Page.startScreencast", {
        format: "jpeg", quality, maxWidth, maxHeight, everyNthFrame: 1,
      });
      return await this.captureSnapshot(session, maxWidth, maxHeight);
    } catch (error) {
      if (this.sessions.get(profileId) === session) await this.stop(profileId);
      throw error;
    }
  }

  public async getLatestFrame(profileId: string): Promise<TakeoverFrameSnapshot | null> {
    if (this.expireIfIdle(profileId)) {
      throw new HansonError(
        "SESSION_EXPIRED",
        "Remote takeover session expired. Start takeover again.",
      );
    }
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed()) {
      this.sessions.delete(profileId);
      return null;
    }
    // Passive frame polling never extends operator idle timeout; only start() and dispatchInput() do.
    const frameAgeMs = session.latestFrame ? Date.now() - Date.parse(session.latestFrame.timestamp) : Infinity;
    if (session.latestFrame && frameAgeMs <= MAX_FRAME_AGE_MS) {
      const url = session.page.url();
      const title = await session.page.title().catch(() => session.latestFrame?.title ?? "");
      session.latestFrame = {
        ...session.latestFrame,
        url,
        origin: safeOrigin(url),
        title,
      };
      return session.latestFrame;
    }
    return this.captureSnapshot(session, DEFAULT_MAX_WIDTH, DEFAULT_MAX_HEIGHT);
  }

  public async dispatchInput(
    profileId: string,
    rawEvent: TakeoverInputEvent,
    options?: { settleMs?: number },
  ): Promise<TakeoverFrameSnapshot | null> {
    if (this.expireIfIdle(profileId)) {
      throw new HansonError(
        "SESSION_EXPIRED",
        "Remote takeover session expired. Start takeover again.",
      );
    }
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed()) {
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        "No active remote takeover session for this profile. Start takeover first.",
      );
    }

    const event = TakeoverInputEventSchema.parse(rawEvent);
    const { cdp } = session;

    switch (event.type) {
      case "move":
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: event.x,
          y: event.y,
        });
        break;

      case "click":
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: event.x,
          y: event.y,
        });
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mousePressed",
          x: event.x,
          y: event.y,
          button: event.button,
          clickCount: event.clickCount,
        });
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          x: event.x,
          y: event.y,
          button: event.button,
          clickCount: event.clickCount,
        });
        break;

      case "scroll":
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseWheel",
          x: event.x,
          y: event.y,
          deltaX: event.deltaX,
          deltaY: event.deltaY,
        });
        break;

      case "type":
        // Uses CDP Input.insertText directly; never logs or persists typed input.
        await cdp.send("Input.insertText", { text: event.text });
        break;

      case "key":
        await cdp.send("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: event.key,
          ...(event.code ? { code: event.code } : {}),
          modifiers: event.modifiers,
        });
        await cdp.send("Input.dispatchKeyEvent", {
          type: "keyUp",
          key: event.key,
          ...(event.code ? { code: event.code } : {}),
          modifiers: event.modifiers,
        });
        break;
    }

    // Invalidate any pre-input cached frame so subsequent polls never show stale state.
    session.latestFrame = null;
    session.lastActivityAt = Date.now();

    if (event.type === "move") {
      return null;
    }
    const settleMs = options?.settleMs ?? DEFAULT_INPUT_SETTLE_MS;
    if (settleMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, settleMs));
    }
    if (this.sessions.get(profileId) !== session || session.page.isClosed()) {
      return null;
    }
    try {
      return await this.captureSnapshot(session, DEFAULT_MAX_WIDTH, DEFAULT_MAX_HEIGHT);
    } catch {
      return null;
    }
  }

  public async stop(
    profileId: string,
    options?: { preserveExpired?: boolean },
  ): Promise<void> {
    if (!options?.preserveExpired) {
      this.expiredProfiles.delete(profileId);
    }
    const session = this.sessions.get(profileId);
    if (!session) {
      return;
    }
    this.sessions.delete(profileId);
    session.page.off?.("close", session.onClose);
    session.listeners.clear();
    try {
      await session.cdp.send("Page.stopScreencast");
    } catch {
      // Ignore already-stopped screencast sessions.
    }
    try {
      await session.cdp.detach();
    } catch {
      // Ignore already-detached CDP sessions.
    }
  }

  public async stopAll(): Promise<void> {
    const ids = Array.from(this.sessions.keys());
    await Promise.allSettled(ids.map((id) => this.stop(id)));
  }

  private async captureSnapshot(
    session: ActiveTakeoverSession,
    fallbackWidth: number,
    fallbackHeight: number,
  ): Promise<TakeoverFrameSnapshot> {
    // Retry brief Chromium compositor paint races on freshly opened tabs (notably macOS).
    const priorFrame = session.latestFrame;
    let result: { data: string } | null = null;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        result = (await session.cdp.send("Page.captureScreenshot", {
          format: "jpeg",
          quality: session.quality,
        })) as { data: string };
        break;
      } catch (error) {
        lastError = error;
        const msg = error instanceof Error ? error.message : String(error);
        if (
          !/Unable to capture screenshot/i.test(msg) ||
          attempt === 4 ||
          session.page.isClosed() ||
          this.sessions.get(session.profileId) !== session
        ) {
          throw error;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
        if (session.page.isClosed() || this.sessions.get(session.profileId) !== session) {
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
    const viewport = session.page.viewportSize();
    const url = session.page.url();
    const title = await session.page.title().catch(() => "");
    const snapshot: TakeoverFrameSnapshot = {
      profileId: session.profileId,
      mimeType: "image/jpeg",
      base64: result.data,
      width: viewport?.width ?? fallbackWidth,
      height: viewport?.height ?? fallbackHeight,
      url,
      origin: safeOrigin(url),
      title,
      timestamp: new Date().toISOString(),
      hasVaultEntry: session.hasVaultEntry,
    };
    session.latestFrame = snapshot;
    return snapshot;
  }
}
