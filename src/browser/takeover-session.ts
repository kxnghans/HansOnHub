import {
  constants as cryptoConstants,
  createHash,
  generateKeyPairSync,
  privateDecrypt,
  randomBytes,
  randomUUID,
  timingSafeEqual,
  type KeyObject,
} from "node:crypto";
import type { CDPSession, Page } from "playwright-core";
import { z } from "zod";
import { HansonError } from "../contracts";
import type { ChallengeE2eeBox } from "../crypto/challenge-e2ee";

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
  z
    .object({
      type: z.literal("resize"),
      width: z.number().int().min(320).max(1920),
      height: z.number().int().min(400).max(1600),
      deviceScaleFactor: z.number().finite().min(1).max(3).optional().default(2),
      isMobile: z.boolean().optional().default(false),
    })
    .strict(),
  z
    .object({
      type: z.literal("sealed_input"),
      ciphertext: z.string().min(1).max(8_192),
    })
    .strict(),
]);

export type TakeoverInputEvent = z.infer<typeof TakeoverInputEventSchema>;

export type TakeoverBandwidthProfile = "high" | "balanced" | "low" | "cellular";

export interface TakeoverBandwidthPreset {
  quality: number;
  maxWidth: number;
  maxHeight: number;
  everyNthFrame: number;
  minFrameIntervalMs: number;
}

export const TAKEOVER_BANDWIDTH_PRESETS: Readonly<Record<TakeoverBandwidthProfile, TakeoverBandwidthPreset>> = {
  high: { quality: 80, maxWidth: 1600, maxHeight: 1000, everyNthFrame: 1, minFrameIntervalMs: 0 },
  balanced: { quality: 65, maxWidth: 1280, maxHeight: 800, everyNthFrame: 1, minFrameIntervalMs: 80 },
  low: { quality: 45, maxWidth: 960, maxHeight: 600, everyNthFrame: 2, minFrameIntervalMs: 200 },
  cellular: { quality: 35, maxWidth: 800, maxHeight: 540, everyNthFrame: 3, minFrameIntervalMs: 350 },
};

export type TakeoverBarrierKind =
  | "hardware_key"
  | "passkey"
  | "os_biometric"
  | "os_native_dialog";

export interface TakeoverBarrierClassification {
  barrierKind: TakeoverBarrierKind;
  title: string;
  message: string;
  remoteCompletable: false;
  guidance: string[];
}

export interface TakeoverLockInfo {
  lockId: string;
  profileId: string;
  operatorId: string;
  acquiredAt: string;
  expiresAt: string;
  idleTimeoutMs: number;
  suspendedAgents: true;
  reconnectCount: number;
}

export interface TakeoverSessionInfo extends TakeoverLockInfo {
  bandwidthProfile: TakeoverBandwidthProfile;
  quality: number;
  maxWidth: number;
  maxHeight: number;
  url: string;
  origin: string | null;
  barrier: TakeoverBarrierClassification | null;
}

export interface TakeoverReconnectResult {
  reconnected: true;
  profileId: string;
  lockId: string;
  resumeToken: string;
  lockExpiresAt: string;
  reconnectCount: number;
  bandwidthProfile: TakeoverBandwidthProfile;
  frame: TakeoverFrameSnapshot | null;
}

export interface TakeoverResumeResult {
  profileId: string;
  released: true;
  resumedAt: string;
  hadActiveSession: boolean;
  operatorId: string | null;
}

export interface TakeoverViewportOverride {
  width: number;
  height: number;
  deviceScaleFactor?: number;
  isMobile?: boolean;
}

export interface TakeoverActiveInputInfo {
  editable: boolean;
  inputType?: string;
}

export interface TakeoverStreamOptions {
  quality?: number;
  maxWidth?: number;
  maxHeight?: number;
  everyNthFrame?: number;
  minFrameIntervalMs?: number;
  bandwidthProfile?: TakeoverBandwidthProfile;
  hasVaultEntry?: boolean;
  idleTimeoutMs?: number;
  /** Pause CDP screencast and release cached JPEG frame after this many ms without client access. */
  screencastIdlePauseMs?: number;
  operatorId?: string;
  /** Override an existing lock held by another operator (admin recovery only). */
  forceTakeover?: boolean;
  /** Optional initial viewport metrics so mobile/tablet takeovers render responsive layouts immediately. */
  viewport?: TakeoverViewportOverride;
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
  frameHash?: string;
  frameRevision?: number;
  publicKeyPem?: string;
  lockId?: string;
  lockExpiresAt?: string;
  resumeToken?: string;
  bandwidthProfile?: TakeoverBandwidthProfile;
  barrier?: TakeoverBarrierClassification | null;
  activeInput?: TakeoverActiveInputInfo | null;
}

export interface TakeoverUnchangedFrame {
  unchanged: true;
  profileId: string;
  frameHash: string;
  frameRevision: number;
  viewportWidth: number;
  viewportHeight: number;
  url: string;
  origin: string | null;
  title: string;
  timestamp: string;
  hasVaultEntry: boolean;
  publicKeyPem?: string;
  lockId?: string;
  lockExpiresAt?: string;
  bandwidthProfile?: TakeoverBandwidthProfile;
  barrier?: TakeoverBarrierClassification | null;
  activeInput?: TakeoverActiveInputInfo | null;
}

export interface TakeoverFrameQueryOptions {
  ifNoneMatch?: string;
  lastFrameHash?: string;
}

function hashFrameData(base64: string): string {
  return createHash("sha256").update(base64).digest("hex").slice(0, 32);
}

function createSessionRsaKeyPair(): { publicKeyPem: string; privateKey: KeyObject } {
  const pair = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
  });
  return {
    publicKeyPem: pair.publicKey,
    privateKey: pair.privateKey,
  };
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
  lockId: string;
  operatorId: string;
  resumeToken: string;
  publicKeyPem: string;
  privateKey: KeyObject;
  frameHash: string | null;
  frameRevision: number;
  acquiredAt: string;
  bandwidthProfile: TakeoverBandwidthProfile;
  quality: number;
  maxWidth: number;
  maxHeight: number;
  everyNthFrame: number;
  minFrameIntervalMs: number;
  lastFanoutAt: number;
  hasVaultEntry: boolean;
  idleTimeoutMs: number;
  lastActivityAt: number;
  lastClientAccessAt: number;
  screencastIdlePauseMs: number;
  screencastPaused: boolean;
  screencastIdleTimer: ReturnType<typeof setTimeout> | null;
  reconnectCount: number;
  latestFrame: TakeoverFrameSnapshot | null;
  lastBarrier: TakeoverBarrierClassification | null;
  viewportOverridden: boolean;
  overrideWidth: number | null;
  overrideHeight: number | null;
  onClose: () => void;
  listeners: Set<(frame: TakeoverFrameSnapshot) => void>;
}

const DEFAULT_OPERATOR_ID = "operator";
const DEFAULT_BANDWIDTH_PROFILE: TakeoverBandwidthProfile = "balanced";
// Headless screencasts only emit on repaint, so a cached frame older than this is re-captured on demand.
const MAX_FRAME_AGE_MS = 1500;
// Brief post-input settle window so click/type effects paint before returning a fresh snapshot.
const DEFAULT_INPUT_SETTLE_MS = 120;
// Expire idle takeover sessions automatically so stale tabs never linger open indefinitely.
const DEFAULT_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
// Pause CDP JPEG encoding and release cached frame RAM when no client has polled or sent input recently.
export const DEFAULT_SCREENCAST_IDLE_PAUSE_MS = 12_000;

function safeOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

function tokensEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function resolveStreamTuning(options?: TakeoverStreamOptions) {
  const profile: TakeoverBandwidthProfile = options?.bandwidthProfile ?? DEFAULT_BANDWIDTH_PROFILE;
  const preset = TAKEOVER_BANDWIDTH_PRESETS[profile] ?? TAKEOVER_BANDWIDTH_PRESETS.balanced;
  return {
    bandwidthProfile: profile,
    quality: Math.min(90, Math.max(25, Math.round(options?.quality ?? preset.quality))),
    maxWidth: Math.min(1920, Math.max(320, Math.round(options?.maxWidth ?? preset.maxWidth))),
    maxHeight: Math.min(1200, Math.max(240, Math.round(options?.maxHeight ?? preset.maxHeight))),
    everyNthFrame: Math.min(10, Math.max(1, Math.round(options?.everyNthFrame ?? preset.everyNthFrame))),
    minFrameIntervalMs: Math.min(5_000, Math.max(0, Math.round(options?.minFrameIntervalMs ?? preset.minFrameIntervalMs))),
  };
}

const HARDWARE_KEY_PATTERN =
  /\b(?:security\s+key|yubikey|fido2?|u2f|insert\s+your\s+(?:security\s+)?key|tap\s+your\s+(?:security\s+)?key|touch\s+your\s+security\s+key)\b/i;
const PASSKEY_PATTERN =
  /\b(?:use\s+(?:a|your)\s+passkey|sign\s+in\s+with\s+(?:a\s+)?passkey|verify\s+(?:with|using)\s+(?:a\s+)?passkey|passkey\s+required)\b/i;
const OS_BIOMETRIC_PATTERN =
  /\b(?:touch\s*id|face\s*id|windows\s+hello|fingerprint\s+(?:sensor|reader)|platform\s+authenticator|biometric\s+verification)\b/i;
const OS_NATIVE_DIALOG_PATTERN =
  /\b(?:select\s+a\s+certificate|client\s+certificate|os\s+keychain|smart\s+card|allow\s+access\s+to\s+your\s+keychain)\b/i;

/**
 * Pure classifier for authentication walls that invoke OS-native dialogs or hardware
 * security keys (Passkeys / WebAuthn / Touch ID / YubiKey) which remote CDP screencast
 * cannot complete solely through mouse/keyboard forwarding.
 */
export function classifyTakeoverBarrier(signals: {
  text?: string;
  url?: string;
  hasWebAuthnInput?: boolean;
}): TakeoverBarrierClassification | null {
  const text = `${signals.text ?? ""} ${signals.url ?? ""}`;

  if (HARDWARE_KEY_PATTERN.test(text)) {
    return {
      barrierKind: "hardware_key",
      title: "Hardware security key required",
      message:
        "This site is requesting a physical security key (WebAuthn / FIDO2 / YubiKey) that cannot be tapped through a remote screencast.",
      remoteCompletable: false,
      guidance: [
        "Try another sign-in option on the page (such as password + authenticator app / TOTP code or SMS).",
        "If no fallback is available, complete the security key tap directly on the host machine.",
        "Once signed in on the host, tap Done / Resume to hand control back to agents.",
      ],
    };
  }

  if (OS_BIOMETRIC_PATTERN.test(text)) {
    return {
      barrierKind: "os_biometric",
      title: "OS biometric prompt required",
      message:
        "This site triggered a local device prompt (Touch ID, Face ID, or Windows Hello) outside the browser viewport that remote screencast cannot see or tap.",
      remoteCompletable: false,
      guidance: [
        "Choose 'Use password' or 'Try another way' on the sign-in screen to authenticate remotely.",
        "Alternatively, approve the biometric prompt physically on the host machine.",
      ],
    };
  }

  if (PASSKEY_PATTERN.test(text) || signals.hasWebAuthnInput) {
    return {
      barrierKind: "passkey",
      title: "Passkey / WebAuthn prompt detected",
      message:
        "Browser passkey dialogs are rendered by the operating system and cannot be completed solely through remote mouse and keyboard events.",
      remoteCompletable: false,
      guidance: [
        "Look for a 'Sign in with password' or 'Try another way' fallback link to complete sign-in remotely.",
        "If the site supports cross-device QR passkey sign-in, scan the QR code from your phone.",
        "Otherwise approve the passkey prompt directly on the host machine.",
      ],
    };
  }

  if (OS_NATIVE_DIALOG_PATTERN.test(text)) {
    return {
      barrierKind: "os_native_dialog",
      title: "OS-native prompt required",
      message:
        "An operating-system dialog (certificate picker, smart card, or keychain prompt) is outside the browser tab and cannot be operated over remote screencast.",
      remoteCompletable: false,
      guidance: [
        "Approve or dismiss the native prompt directly on the host machine.",
        "Once cleared, reconnect or tap Resume to return control to agents.",
      ],
    };
  }

  return null;
}

/**
 * Convert a detected `TakeoverBarrierClassification` into a structured `HansonError`
 * suitable for MCP/HTTP/Portal reporting.
 */
export function classifyTakeoverBarrierError(barrier: TakeoverBarrierClassification): HansonError {
  return new HansonError(
    "FORBIDDEN",
    `${barrier.title}: ${barrier.message} ${barrier.guidance[0] ?? ""}`.trim(),
    {
      reasonCode: "REMOTE_BARRIER_UNSUPPORTED",
      barrierKind: barrier.barrierKind,
      remoteCompletable: false,
    },
  );
}

/**
 * Best-effort DOM inspection of a takeover page for OS-native or hardware-key barriers.
 */
export async function detectTakeoverBarrier(page: Page): Promise<TakeoverBarrierClassification | null> {
  if (page.isClosed()) return null;
  try {
    const signals = await page.evaluate(() => {
      const text = (document.body?.innerText ?? "").slice(0, 2500);
      const hasWebAuthnInput = Boolean(document.querySelector('input[autocomplete~="webauthn" i]'));
      return { text, url: document.location.href, hasWebAuthnInput };
    });
    return classifyTakeoverBarrier(signals);
  } catch {
    return classifyTakeoverBarrier({ url: page.url() });
  }
}

/**
 * Manages live CDP `Page.startScreencast` frame streaming, exclusive expiring operator locks,
 * resilient mobile network-switch reconnection, adaptive bandwidth throttling, E2EE input
 * verification, and remote input forwarding (`click`, `move`, `scroll`, `type`, `key`).
 */
export class TakeoverSessionManager {
  private readonly sessions = new Map<string, ActiveTakeoverSession>();
  private readonly expiredProfiles = new Set<string>();
  private readonly defaultScreencastIdlePauseMs: number;

  constructor(options?: { screencastIdlePauseMs?: number }) {
    this.defaultScreencastIdlePauseMs = Math.max(
      100,
      Math.round(options?.screencastIdlePauseMs ?? DEFAULT_SCREENCAST_IDLE_PAUSE_MS),
    );
  }

  private clearScreencastIdleTimer(session: ActiveTakeoverSession): void {
    if (session.screencastIdleTimer) {
      clearTimeout(session.screencastIdleTimer);
      session.screencastIdleTimer = null;
    }
  }

  private scheduleScreencastIdlePause(session: ActiveTakeoverSession, delayMs?: number): void {
    this.clearScreencastIdleTimer(session);
    if (
      this.sessions.get(session.profileId) !== session ||
      session.page.isClosed() ||
      session.screencastPaused
    ) {
      return;
    }
    const waitMs = Math.max(10, Math.round(delayMs ?? session.screencastIdlePauseMs));
    session.screencastIdleTimer = setTimeout(() => {
      session.screencastIdleTimer = null;
      if (this.sessions.get(session.profileId) !== session || session.page.isClosed()) {
        return;
      }
      const now = Date.now();
      if (!this.pauseScreencastIfIdle(session, now)) {
        const remaining = session.screencastIdlePauseMs - (now - session.lastClientAccessAt);
        this.scheduleScreencastIdlePause(session, Math.max(10, remaining));
      }
    }, waitMs);
    session.screencastIdleTimer.unref?.();
  }

  private pauseScreencastIfIdle(session: ActiveTakeoverSession, now = Date.now()): boolean {
    if (session.screencastPaused) {
      this.clearScreencastIdleTimer(session);
      return true;
    }
    if (now - session.lastClientAccessAt < session.screencastIdlePauseMs) {
      return false;
    }
    this.clearScreencastIdleTimer(session);
    session.screencastPaused = true;
    session.latestFrame = null;
    void session.cdp.send("Page.stopScreencast").catch(() => {});
    return true;
  }

  private async ensureScreencastActive(session: ActiveTakeoverSession): Promise<void> {
    session.lastClientAccessAt = Date.now();
    if (!session.screencastPaused) {
      this.scheduleScreencastIdlePause(session);
      return;
    }
    try {
      await session.cdp.send("Page.startScreencast", {
        format: "jpeg",
        quality: session.quality,
        maxWidth: session.maxWidth,
        maxHeight: session.maxHeight,
        everyNthFrame: session.everyNthFrame,
      });
      if (this.sessions.get(session.profileId) === session && !session.page.isClosed()) {
        session.screencastPaused = false;
        this.scheduleScreencastIdlePause(session);
      }
    } catch {
      session.screencastPaused = true;
    }
  }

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

  private lockInfoFor(session: ActiveTakeoverSession): TakeoverLockInfo {
    return {
      lockId: session.lockId,
      profileId: session.profileId,
      operatorId: session.operatorId,
      acquiredAt: session.acquiredAt,
      expiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
      idleTimeoutMs: session.idleTimeoutMs,
      suspendedAgents: true,
      reconnectCount: session.reconnectCount,
    };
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

  /**
   * Return non-secret exclusive lock metadata for an active takeover session, or `null`.
   */
  public getActiveLock(profileId: string): TakeoverLockInfo | null {
    if (!this.isActive(profileId)) {
      return null;
    }
    const session = this.sessions.get(profileId);
    return session ? this.lockInfoFor(session) : null;
  }

  /**
   * Return the session's ephemeral RSA-OAEP public key (SPKI PEM) so remote clients
   * can seal keyboard/paste input locally before sending over the Relay.
   */
  public getPublicKeyPem(profileId: string): string | null {
    if (!this.isActive(profileId)) {
      return null;
    }
    return this.sessions.get(profileId)?.publicKeyPem ?? null;
  }

  /**
   * Return structured non-secret diagnostic state for an active takeover session.
   */
  public getSessionInfo(profileId: string): TakeoverSessionInfo | null {
    if (!this.isActive(profileId)) {
      return null;
    }
    const session = this.sessions.get(profileId);
    if (!session) return null;
    const url = session.page.url();
    return {
      ...this.lockInfoFor(session),
      bandwidthProfile: session.bandwidthProfile,
      quality: session.quality,
      maxWidth: session.maxWidth,
      maxHeight: session.maxHeight,
      url,
      origin: safeOrigin(url),
      barrier: session.lastBarrier,
    };
  }

  /**
   * Guard invoked before agent operations: suspends automated work while an operator holds
   * an exclusive takeover lock on `profileId`, raising `PROFILE_PAUSED` with `reasonCode: "TAKEOVER_ACTIVE"`.
   */
  public assertNotUnderTakeover(profileId: string, operation = "agent operation"): void {
    const lock = this.getActiveLock(profileId);
    if (!lock) return;
    throw new HansonError(
      "PROFILE_PAUSED",
      `Profile "${profileId}" is under active operator takeover; ${operation} is suspended until explicit handback.`,
      {
        reasonCode: "TAKEOVER_ACTIVE",
        profileId,
        lockId: lock.lockId,
        lockExpiresAt: lock.expiresAt,
      },
    );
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

  private attachScreencastListener(session: ActiveTakeoverSession): void {
    session.cdp.on("Page.screencastFrame", (payload: ScreencastFramePayload) => {
      void session.cdp.send("Page.screencastFrameAck", { sessionId: payload.sessionId }).catch(() => {});
      if (this.sessions.get(session.profileId) !== session || session.page.isClosed()) {
        return;
      }
      const now = Date.now();
      if (this.pauseScreencastIfIdle(session, now)) {
        return;
      }
      const url = session.page.url();
      const frameHash = hashFrameData(payload.data);
      if (frameHash !== session.frameHash) {
        session.frameHash = frameHash;
        session.frameRevision += 1;
      }
      const snapshot: TakeoverFrameSnapshot = {
        profileId: session.profileId,
        mimeType: "image/jpeg",
        base64: payload.data,
        width: payload.metadata?.deviceWidth ?? session.maxWidth,
        height: payload.metadata?.deviceHeight ?? session.maxHeight,
        url,
        origin: safeOrigin(url),
        title: session.latestFrame?.title ?? "",
        timestamp: new Date(now).toISOString(),
        hasVaultEntry: session.hasVaultEntry,
        frameHash,
        frameRevision: session.frameRevision,
        publicKeyPem: session.publicKeyPem,
        lockId: session.lockId,
        lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
        bandwidthProfile: session.bandwidthProfile,
        barrier: session.lastBarrier,
      };
      session.latestFrame = snapshot;

      if (session.minFrameIntervalMs > 0 && now - session.lastFanoutAt < session.minFrameIntervalMs) {
        return;
      }
      session.lastFanoutAt = now;

      for (const listener of session.listeners) {
        try {
          listener(snapshot);
        } catch {
          // Isolate frame observer errors from the CDP stream.
        }
      }
    });
  }

  public async start(
    profileId: string,
    page: Page,
    options?: TakeoverStreamOptions,
  ): Promise<TakeoverFrameSnapshot> {
    const requestedOperatorId = options?.operatorId?.trim() || DEFAULT_OPERATOR_ID;
    const existingLock = this.getActiveLock(profileId);
    if (
      existingLock &&
      existingLock.operatorId !== requestedOperatorId &&
      options?.forceTakeover !== true
    ) {
      throw new HansonError(
        "PROFILE_PAUSED",
        `Profile "${profileId}" already has an active takeover lock held by another operator until ${existingLock.expiresAt}.`,
        {
          reasonCode: "TAKEOVER_ACTIVE",
          profileId,
          lockId: existingLock.lockId,
          lockExpiresAt: existingLock.expiresAt,
        },
      );
    }

    await this.stop(profileId);
    this.expiredProfiles.delete(profileId);

    const tuning = resolveStreamTuning(options);
    const hasVaultEntry = Boolean(options?.hasVaultEntry);
    const idleTimeoutMs = Math.max(1_000, Math.round(options?.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS));
    const screencastIdlePauseMs = Math.max(
      100,
      Math.round(options?.screencastIdlePauseMs ?? this.defaultScreencastIdlePauseMs),
    );
    const now = Date.now();
    const lockId = `tkl_${randomUUID()}`;
    const resumeToken = randomBytes(24).toString("base64url");
    const { publicKeyPem, privateKey } = createSessionRsaKeyPair();

    const cdp = await page.context().newCDPSession(page);
    const session: ActiveTakeoverSession = {
      profileId,
      page,
      cdp,
      lockId,
      operatorId: requestedOperatorId,
      resumeToken,
      publicKeyPem,
      privateKey,
      frameHash: null,
      frameRevision: 0,
      acquiredAt: new Date(now).toISOString(),
      bandwidthProfile: tuning.bandwidthProfile,
      quality: tuning.quality,
      maxWidth: tuning.maxWidth,
      maxHeight: tuning.maxHeight,
      everyNthFrame: tuning.everyNthFrame,
      minFrameIntervalMs: tuning.minFrameIntervalMs,
      lastFanoutAt: 0,
      hasVaultEntry,
      idleTimeoutMs,
      lastActivityAt: now,
      lastClientAccessAt: now,
      screencastIdlePauseMs,
      screencastPaused: false,
      screencastIdleTimer: null,
      reconnectCount: 0,
      latestFrame: null,
      lastBarrier: null,
      viewportOverridden: false,
      overrideWidth: null,
      overrideHeight: null,
      listeners: new Set(),
      onClose: () => {
        if (this.sessions.get(profileId) === session) void this.stop(profileId);
      },
    };
    this.sessions.set(profileId, session);

    page.once("close", session.onClose);
    this.attachScreencastListener(session);

    try {
      if (options?.viewport) {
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
            session.maxWidth = vw;
            session.maxHeight = vh;
          })
          .catch(() => {});
      }
      await cdp.send("Page.startScreencast", {
        format: "jpeg",
        quality: session.quality,
        maxWidth: session.maxWidth,
        maxHeight: session.maxHeight,
        everyNthFrame: session.everyNthFrame,
      });
      this.scheduleScreencastIdlePause(session);
      session.lastBarrier = await detectTakeoverBarrier(page);
      const snapshot = await this.captureSnapshot(session, session.maxWidth, session.maxHeight);
      return {
        ...snapshot,
        resumeToken: session.resumeToken,
      };
    } catch (error) {
      if (this.sessions.get(profileId) === session) await this.stop(profileId);
      throw error;
    }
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
    if (this.expireIfIdle(profileId)) {
      throw new HansonError(
        "SESSION_EXPIRED",
        "Remote takeover session expired. Start takeover again.",
      );
    }
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed()) {
      this.sessions.delete(profileId);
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
      await this.setBandwidthProfile(profileId, options.bandwidthProfile);
    } else {
      // Best-effort screencast restart ensures frames resume after transient transport drop.
      try {
        await session.cdp.send("Page.startScreencast", {
          format: "jpeg",
          quality: session.quality,
          maxWidth: session.maxWidth,
          maxHeight: session.maxHeight,
          everyNthFrame: session.everyNthFrame,
        });
        session.screencastPaused = false;
        this.scheduleScreencastIdlePause(session);
      } catch {
        session.screencastPaused = true;
        // Re-create CDP session if the old session detached during transport loss.
        const freshCdp = await session.page.context().newCDPSession(session.page);
        session.cdp = freshCdp;
        this.attachScreencastListener(session);
        await freshCdp.send("Page.startScreencast", {
          format: "jpeg",
          quality: session.quality,
          maxWidth: session.maxWidth,
          maxHeight: session.maxHeight,
          everyNthFrame: session.everyNthFrame,
        });
        session.screencastPaused = false;
        this.scheduleScreencastIdlePause(session);
      }
    }

    session.lastBarrier = await detectTakeoverBarrier(session.page);
    const frame = await this.captureSnapshot(session, session.maxWidth, session.maxHeight).catch(() => null);
    return {
      reconnected: true,
      profileId,
      lockId: session.lockId,
      resumeToken: session.resumeToken,
      lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
      reconnectCount: session.reconnectCount,
      bandwidthProfile: session.bandwidthProfile,
      frame,
    };
  }

  /**
   * Dynamically adjust screencast quality/resolution/throttling mid-session for mobile networks
   * without dropping the active tab or exclusive operator lock.
   */
  public async setBandwidthProfile(
    profileId: string,
    profile: TakeoverBandwidthProfile,
  ): Promise<TakeoverBandwidthPreset> {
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
        "No active remote takeover session for this profile.",
      );
    }
    const preset = TAKEOVER_BANDWIDTH_PRESETS[profile];
    session.lastClientAccessAt = Date.now();
    session.bandwidthProfile = profile;
    session.quality = preset.quality;
    session.maxWidth = preset.maxWidth;
    session.maxHeight = preset.maxHeight;
    session.everyNthFrame = preset.everyNthFrame;
    session.minFrameIntervalMs = preset.minFrameIntervalMs;

    session.screencastPaused = true;
    this.clearScreencastIdleTimer(session);
    await session.cdp.send("Page.stopScreencast").catch(() => {});
    await session.cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: session.quality,
      maxWidth: session.maxWidth,
      maxHeight: session.maxHeight,
      everyNthFrame: session.everyNthFrame,
    });
    session.screencastPaused = false;
    this.scheduleScreencastIdlePause(session);
    return { ...preset };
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
    const clientHash = options?.ifNoneMatch?.trim() || options?.lastFrameHash?.trim() || "";
    const maybeUnchanged = (snap: TakeoverFrameSnapshot): TakeoverFrameSnapshot | TakeoverUnchangedFrame => {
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
          publicKeyPem: session.publicKeyPem,
          lockId: snap.lockId,
          lockExpiresAt: snap.lockExpiresAt,
          bandwidthProfile: snap.bandwidthProfile,
          barrier: snap.barrier,
          activeInput: snap.activeInput,
        };
      }
      return snap;
    };
    // Passive frame polling never extends operator idle timeout; only start(), reconnect(), and dispatchInput() do.
    // It does wake a paused screencast and records client access so GPU encoding stops again once the viewer goes idle.
    await this.ensureScreencastActive(session);
    const frameAgeMs = session.latestFrame ? Date.now() - Date.parse(session.latestFrame.timestamp) : Infinity;
    if (session.latestFrame && frameAgeMs <= MAX_FRAME_AGE_MS) {
      const url = session.page.url();
      const title = await session.page.title().catch(() => session.latestFrame?.title ?? "");
      session.latestFrame = {
        ...session.latestFrame,
        url,
        origin: safeOrigin(url),
        title,
        publicKeyPem: session.publicKeyPem,
        frameHash: session.latestFrame.frameHash ?? hashFrameData(session.latestFrame.base64),
        frameRevision: session.latestFrame.frameRevision ?? session.frameRevision,
        lockId: session.lockId,
        lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
        bandwidthProfile: session.bandwidthProfile,
        barrier: session.lastBarrier,
      };
      return maybeUnchanged(session.latestFrame);
    }
    const fresh = await this.captureSnapshot(session, session.maxWidth, session.maxHeight);
    return maybeUnchanged(fresh);
  }

  /**
   * Decrypt a session-scoped RSA-OAEP (SHA-256) base64 ciphertext locally inside the node
   * and dispatch keyboard/paste input to Playwright without logging or persisting plaintext.
   */
  public async dispatchSealedInput(
    profileId: string,
    sealedPayload: string,
    options?: { settleMs?: number; e2eeBox?: ChallengeE2eeBox; requireBound?: boolean },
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

    session.lastClientAccessAt = Date.now();
    this.scheduleScreencastIdlePause(session);
    const trimmed = sealedPayload.trim();
    const isCompactJwe = trimmed.split(".").length === 5;

    let plaintext: string;
    if (isCompactJwe) {
      let pemPlaintext: string | null = null;
      try {
        const { compactDecrypt } = await import("jose");
        const { plaintext: rawBytes, protectedHeader } = await compactDecrypt(
          trimmed,
          session.privateKey,
          {
            keyManagementAlgorithms: ["RSA-OAEP-256"],
            contentEncryptionAlgorithms: ["A256GCM"],
          },
        );
        if (protectedHeader.typ !== "hansonhub-takeover-input-v1") {
          throw new Error("Invalid JWE typ");
        }
        const decoded = new TextDecoder("utf-8", { fatal: true }).decode(rawBytes);
        const envelope = JSON.parse(decoded) as {
          payload?: unknown;
          profileId?: unknown;
          sessionId?: unknown;
          exp?: unknown;
        };
        if (
          typeof envelope.payload !== "string" ||
          envelope.profileId !== profileId ||
          (envelope.sessionId !== undefined && envelope.sessionId !== session.lockId) ||
          typeof envelope.exp !== "number" ||
          !Number.isFinite(envelope.exp) ||
          envelope.exp < Date.now()
        ) {
          throw new Error("Invalid envelope");
        }
        pemPlaintext = envelope.payload;
      } catch {
        pemPlaintext = null;
      }

      if (pemPlaintext === null) {
        if (options?.e2eeBox) {
          return this.dispatchEncryptedInput(profileId, trimmed, options.e2eeBox, {
            settleMs: options.settleMs,
            requireBound: options.requireBound,
          });
        }
        throw new HansonError(
          "VALIDATION_ERROR",
          "Sealed takeover input failed JWE decryption.",
          { reasonCode: "E2EE_INPUT_INVALID", profileId },
        );
      }
      plaintext = pemPlaintext;
    } else {
      try {
        // Support both standard base64 and unpadded base64url from browser WebCrypto.
        const normalizedB64 = trimmed.replace(/-/g, "+").replace(/_/g, "/");
        const ciphertextBuf = Buffer.from(normalizedB64, "base64");
        const decrypted = privateDecrypt(
          {
            key: session.privateKey,
            padding: cryptoConstants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: "sha256",
          },
          ciphertextBuf,
        );
        plaintext = decrypted.toString("utf8");
      } catch {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Sealed takeover input failed RSA-OAEP decryption.",
          { reasonCode: "E2EE_INPUT_INVALID", profileId },
        );
      }
    }

    if (plaintext.length === 0 || plaintext.length > 1_024) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Sealed takeover input payload size is out of bounds.",
        { reasonCode: "E2EE_INPUT_INVALID", profileId },
      );
    }

    // Allow either raw UTF-8 text or a structured JSON event ({ type: "type"|"key", ... }).
    if (plaintext.startsWith("{")) {
      try {
        const parsed = JSON.parse(plaintext) as unknown;
        const checked = TakeoverInputEventSchema.safeParse(parsed);
        if (checked.success && (checked.data.type === "type" || checked.data.type === "key")) {
          return this.dispatchInput(profileId, checked.data, options);
        }
      } catch {
        // Fall through to inserting literal text.
      }
    }

    return this.dispatchInput(profileId, { type: "type", text: plaintext }, options);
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
    options?: { settleMs?: number; requireBound?: boolean },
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

    const isCompactJwe = sealedPayload.trim().split(".").length === 5;
    let plaintext: string | null = null;
    if (isCompactJwe) {
      plaintext = await e2eeBox.decryptBoundChallengePayload(sealedPayload, {
        profileId,
        sessionId: session.lockId,
      });
    } else if (!options?.requireBound) {
      plaintext = await e2eeBox.decrypt(sealedPayload);
    }

    if (!plaintext) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Encrypted takeover input failed integrity or binding verification.",
        { reasonCode: "E2EE_INPUT_INVALID", profileId },
      );
    }

    return this.dispatchInput(profileId, { type: "type", text: plaintext }, options);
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
    await this.ensureScreencastActive(session);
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

      case "resize": {
        const vw = Math.min(1920, Math.max(320, Math.round(event.width)));
        const vh = Math.min(1600, Math.max(400, Math.round(event.height)));
        const dpr = Math.min(3, Math.max(1, event.deviceScaleFactor ?? 2));
        const mobile = Boolean(event.isMobile);
        await cdp.send("Emulation.setDeviceMetricsOverride", {
          width: vw,
          height: vh,
          deviceScaleFactor: dpr,
          mobile,
          screenWidth: vw,
          screenHeight: vh,
        });
        session.viewportOverridden = true;
        session.overrideWidth = vw;
        session.overrideHeight = vh;
        session.maxWidth = vw;
        session.maxHeight = vh;
        session.screencastPaused = true;
        this.clearScreencastIdleTimer(session);
        await cdp.send("Page.stopScreencast").catch(() => {});
        try {
          await cdp.send("Page.startScreencast", {
            format: "jpeg",
            quality: session.quality,
            maxWidth: vw,
            maxHeight: vh,
            everyNthFrame: session.everyNthFrame,
          });
          if (this.sessions.get(session.profileId) === session && !session.page.isClosed()) {
            session.screencastPaused = false;
            this.scheduleScreencastIdlePause(session);
          }
        } catch {
          session.screencastPaused = true;
        }
        break;
      }

      case "sealed_input":
        return this.dispatchSealedInput(profileId, event.ciphertext, options);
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
    session.lastBarrier = await detectTakeoverBarrier(session.page);
    try {
      return await this.captureSnapshot(session, session.maxWidth, session.maxHeight);
    } catch {
      return null;
    }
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
    this.clearScreencastIdleTimer(session);
    session.page.off?.("close", session.onClose);
    session.listeners.clear();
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
    // Inspect non-secret activeElement editability so touch clients can auto-open the native keyboard.
    const activeInput: TakeoverActiveInputInfo | null =
      typeof session.page.evaluate === "function"
        ? await session.page
            .evaluate(() => {
              const el = document.activeElement;
              if (!el || !(el instanceof HTMLElement)) return { editable: false };
              if (el.isContentEditable) return { editable: true, inputType: "text" };
              if (el instanceof HTMLTextAreaElement && !el.disabled && !el.readOnly) {
                return { editable: true, inputType: "text" };
              }
              if (el instanceof HTMLInputElement && !el.disabled && !el.readOnly) {
                const t = (el.type || "text").toLowerCase();
                const nonText = new Set([
                  "button", "submit", "reset", "checkbox", "radio", "file", "image", "range", "color", "hidden",
                ]);
                if (!nonText.has(t)) {
                  return { editable: true, inputType: t };
                }
              }
              return { editable: false };
            })
            .catch(() => null)
        : null;
    const frameHash = hashFrameData(result.data);
    if (frameHash !== session.frameHash) {
      session.frameHash = frameHash;
      session.frameRevision += 1;
    }
    const snapshot: TakeoverFrameSnapshot = {
      profileId: session.profileId,
      mimeType: "image/jpeg",
      base64: result.data,
      width: session.overrideWidth ?? viewport?.width ?? fallbackWidth,
      height: session.overrideHeight ?? viewport?.height ?? fallbackHeight,
      url,
      origin: safeOrigin(url),
      title,
      timestamp: new Date().toISOString(),
      hasVaultEntry: session.hasVaultEntry,
      frameHash,
      frameRevision: session.frameRevision,
      publicKeyPem: session.publicKeyPem,
      lockId: session.lockId,
      lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
      bandwidthProfile: session.bandwidthProfile,
      barrier: session.lastBarrier,
      activeInput,
    };
    session.latestFrame = snapshot;
    return snapshot;
  }
}
