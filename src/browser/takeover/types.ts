import type { PopupDecision } from "@hansonhub/contracts/controls";
import { createHash, timingSafeEqual, type KeyObject } from "node:crypto";
import type { CDPSession, Page } from "playwright-core";
import { z } from "zod";
import type { BrowserPermissionPrompt, TakeoverDialogPrompt } from "@hansonhub/contracts/relay-protocol";
import type { ActiveProfileSessions } from "../active-profile-sessions";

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
      buttons: z.number().int().min(0).max(7).optional().default(0),
    })
    .strict(),
  z
    .object({
      type: z.literal("mouse_down"),
      x: z.number().finite().min(0).max(16_384),
      y: z.number().finite().min(0).max(16_384),
      button: z.enum(["left", "right", "middle"]).optional().default("left"),
      clickCount: z.number().int().min(1).max(3).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("mouse_up"),
      x: z.number().finite().min(0).max(16_384),
      y: z.number().finite().min(0).max(16_384),
      button: z.enum(["left", "right", "middle"]).optional().default("left"),
      clickCount: z.number().int().min(1).max(3).optional(),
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
      type: z.literal("paste"),
      text: z.string().min(1).max(16_384),
    })
    .strict(),
  z
    .object({
      type: z.literal("clipboard_read"),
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
      type: z.literal("reset_viewport"),
    })
    .strict(),
  z
    .object({
      type: z.literal("sealed_input"),
      ciphertext: z.string().min(1).max(90_000),
    })
    .strict(),
  z
    .object({
      type: z.literal("switch_page"),
      pageIndex: z.number().int().min(0).max(31),
    })
    .strict(),
  z
    .object({
      type: z.literal("set_bandwidth"),
      bandwidthProfile: z.enum(["high", "balanced", "low", "cellular"]),
    })
    .strict(),
  z
    .object({
      type: z.literal("resolve_dialog"),
      dialogId: z.string().min(1).max(128),
      action: z.enum(["accept", "dismiss"]),
      promptText: z.string().max(4_096).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("resolve_permission"),
      promptId: z.string().min(1).max(128),
      origin: z.string().min(1).max(512),
      permission: z.string().min(1).max(64),
      decision: z.enum(["allow_once", "remember", "deny"]),
    })
    .strict(),
]);

export type TakeoverInputEvent = z.infer<typeof TakeoverInputEventSchema>;

export type TakeoverMode = "watch" | "control";

export interface TakeoverAgentAction {
  type: string;
  label: string;
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  ts: number;
  tabUrl?: string;
}

export type TakeoverBandwidthProfile = "high" | "balanced" | "low" | "cellular";

export interface TakeoverBandwidthPreset {
  quality: number;
  maxWidth: number;
  maxHeight: number;
  everyNthFrame: number;
  minFrameIntervalMs: number;
}

export const TAKEOVER_BANDWIDTH_PRESETS: Readonly<Record<TakeoverBandwidthProfile, TakeoverBandwidthPreset>> = {
  // HD and Auto run at full 60 FPS whenever an operator is actively viewing (and multi-viewer
  // streams always enforce 60 FPS via enforceMultiViewer60Fps). Low and Saver step down FPS
  // on metered cellular / high-RTT links to cut data usage and mobile decode battery by 50–65%.
  high: { quality: 84, maxWidth: 1920, maxHeight: 1200, everyNthFrame: 1, minFrameIntervalMs: 16 },
  balanced: { quality: 74, maxWidth: 1600, maxHeight: 1080, everyNthFrame: 1, minFrameIntervalMs: 16 },
  low: { quality: 54, maxWidth: 1024, maxHeight: 680, everyNthFrame: 2, minFrameIntervalMs: 33 },
  cellular: { quality: 42, maxWidth: 800, maxHeight: 540, everyNthFrame: 3, minFrameIntervalMs: 42 },
};

export type TakeoverBarrierKind =
  | "hardware_key"
  | "passkey"
  | "os_biometric"
  | "os_native_dialog"
  | "human_check";

export interface TakeoverBarrierClassification {
  barrierKind: TakeoverBarrierKind;
  title: string;
  message: string;
  remoteCompletable: boolean;
  guidance: string[];
}

export interface TakeoverLockInfo {
  lockId: string;
  profileId: string;
  operatorId: string;
  acquiredAt: string;
  expiresAt: string;
  idleTimeoutMs: number;
  mode: TakeoverMode;
  suspendedAgents: boolean;
  reconnectCount: number;
}

export interface TakeoverModeSwitchResult {
  controlGeneration: number;
  profileId: string;
  mode: TakeoverMode;
  suspendedAgents: boolean;
  lockId: string;
  lockExpiresAt: string;
}

export interface TakeoverSessionInfo extends TakeoverLockInfo {
  bandwidthProfile: TakeoverBandwidthProfile;
  quality: number;
  maxWidth: number;
  maxHeight: number;
  url: string;
  origin: string | null;
  barrier: TakeoverBarrierClassification | null;
  agentAction?: TakeoverAgentAction | null;
}

export interface TakeoverReconnectResult {
  reconnected: true;
  profileId: string;
  lockId: string;
  resumeToken: string;
  lockExpiresAt: string;
  reconnectCount: number;
  mode: TakeoverMode;
  suspendedAgents: boolean;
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
  rect?: { x: number; y: number; width: number; height: number };
  inputType?: string;
  hasSelection?: boolean;
  hasLoginForm?: boolean;
}

export interface TakeoverOwnershipOptions {
  /** Exclusive stream lock ID returned on `start` / `mode`. */
  lockId?: string;
  /** Per-tab Portal viewer session identifier used to prevent concurrent tab clobbering. */
  sessionId?: string;
  operatorId?: string;
  /** Explicit admin/operator force override to displace another active session. */
  force?: boolean;
}

export interface TakeoverStreamOptions {
  /** Stream mode: `"watch"` streams live without pausing agents; `"control"` (default) grants exclusive operator control. */
  mode?: TakeoverMode;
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
  /** Per-tab Portal viewer session identifier bound to exclusive Control locks. */
  sessionId?: string;
  /** Existing lockId when re-starting/upgrading from the same session. */
  lockId?: string;
  /** Override an existing lock held by another operator or tab (explicit force takeover). */
  forceTakeover?: boolean;
  /** Optional initial viewport metrics (applied strictly in `"control"` mode, ignored in `"watch"` mode). */
  viewport?: TakeoverViewportOverride;
  /** Whether the underlying Chromium instance is headless (default true). Headed Chrome compositors stream natively without periodic screenshot polling. */
  headless?: boolean;
}

export interface TakeoverOpenPageSummary {
  index: number;
  origin: string | null;
  title: string;
  active: boolean;
  isPopup: boolean;
}

export interface TakeoverFrameSnapshot {
  controlGeneration?: number;
  profileId: string;
  mimeType: "image/jpeg" | "image/webp";
  base64: string;
  width: number;
  height: number;
  url: string;
  origin: string | null;
  title: string;
  timestamp: string;
  hasVaultEntry: boolean;
  mode?: TakeoverMode;
  suspendedAgents?: boolean;
  agentAction?: TakeoverAgentAction | null;
  frameHash?: string;
  frameRevision?: number;
  publicKeyPem?: string;
  lockId?: string;
  lockExpiresAt?: string;
  resumeToken?: string;
  bandwidthProfile?: TakeoverBandwidthProfile;
  barrier?: TakeoverBarrierClassification | null;
  activeInput?: TakeoverActiveInputInfo | null;
  /** Open tabs/popups in this operator-authenticated profile context when >= 2 pages exist. */
  openPages?: TakeoverOpenPageSummary[];
  /** Active unmodified JavaScript dialog (`alert`/`confirm`/`prompt`/`beforeunload`) during Take Over. */
  dialogPrompt?: TakeoverDialogPrompt | null;
  /** Active browser permission prompt surfaced during Take Over. */
  permissionPrompt?: BrowserPermissionPrompt | null;
  /** Live count of connected devices currently watching or controlling this stream. */
  viewerCount?: number;
  /** Transient clipboard result returned only on `clipboard_read`; never cached on latestFrame or logged. */
  copiedText?: string;
  /** True when `clipboard_read` refused to read a password or secret-tagged field. */
  redacted?: boolean;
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
  mode?: TakeoverMode;
  suspendedAgents?: boolean;
  agentAction?: TakeoverAgentAction | null;
  publicKeyPem?: string;
  lockId?: string;
  lockExpiresAt?: string;
  bandwidthProfile?: TakeoverBandwidthProfile;
  barrier?: TakeoverBarrierClassification | null;
  activeInput?: TakeoverActiveInputInfo | null;
  openPages?: TakeoverOpenPageSummary[];
  dialogPrompt?: TakeoverDialogPrompt | null;
  permissionPrompt?: BrowserPermissionPrompt | null;
  viewerCount?: number;
  /** Transient clipboard result returned only on `clipboard_read`; never cached on latestFrame or logged. */
  copiedText?: string;
  /** True when `clipboard_read` refused to read a password or secret-tagged field. */
  redacted?: boolean;
}

export interface TakeoverFrameQueryOptions {
  /** Renew only the viewer transport, without extending the operator idle timeout. */
  streamOwner?: { lockId: string; sessionId: string };
  ifNoneMatch?: string;
  lastFrameHash?: string;
}

export interface TakeoverSessionExpiredEvent {
  mode: TakeoverMode;
  profileId: string;
  lockId: string;
  idleTimeoutMs: number;
  reason: "idle_timeout";
}

export interface ScreencastFramePayload {
  data: string;
  metadata?: {
    deviceWidth?: number;
    deviceHeight?: number;
  };
  sessionId: number;
}

export interface TakeoverWatcherEntry {
  sessionId: string;
  lockId: string;
  startedAt: string;
  viewerId: string;
}

export interface ActiveTakeoverSession {
  profileId: string;
  sessionGeneration: number;
  controlGeneration: number;
  watchers: TakeoverWatcherEntry[];
  page: Page;
  cdp: CDPSession;
  lockId: string;
  operatorId: string;
  ownerSessionId: string | null;
  mode: TakeoverMode;
  pageSwitchVersion: number;
  resumeToken: string;
  publicKeyPem: string;
  privateKey: KeyObject;
  frameHash: string | null;
  lastScreencastHash: string | null;
  frameRevision: number;
  acquiredAt: string;
  bandwidthProfile: TakeoverBandwidthProfile;
  quality: number;
  maxWidth: number;
  maxHeight: number;
  everyNthFrame: number;
  minFrameIntervalMs: number;
  lastFanoutAt: number;
  pendingPaint: ScreencastFramePayload | null;
  paintTimer: ReturnType<typeof setTimeout> | null;
  hasVaultEntry: boolean;
  isHeadless: boolean;
  screencastFormat: "webp" | "jpeg";
  idleTimeoutMs: number;
  lastActivityAt: number;
  lastClientAccessAt: number;
  screencastIdlePauseMs: number;
  screencastPaused: boolean;
  screencastIdleTimer: ReturnType<typeof setTimeout> | null;
  reconnectCount: number;
  latestFrame: TakeoverFrameSnapshot | null;
  lastKnownTitle: string;
  lastKnownUrl: string;
  lastBarrier: TakeoverBarrierClassification | null;
  lastBarrierCheckedAt: number;
  lastOpenPages: TakeoverOpenPageSummary[] | undefined;
  lastOpenPagesCheckedAt: number;
  lastAgentAction: TakeoverAgentAction | null;
  captureInFlight: Promise<TakeoverFrameSnapshot> | null;
  pageSwitchInFlight: boolean;
  viewportVersion: number;
  motionEpoch: number;
  viewportOverridden: boolean;
  overrideWidth: number | null;
  overrideHeight: number | null;
  overrideDpr: number;
  overrideMobile: boolean;
  manualBandwidthOverride: boolean;
  viewerRttEwmaMs: number | null;
  lastAdaptiveAdjustAt: number;
  streamSubscribers: number;
  localStreamSubscribers: number;
  relayViewerCount: number;
  streamQuietTimer: ReturnType<typeof setTimeout> | null;
  streamQuietBackoffMs: number;
  retinaSettleTimer: ReturnType<typeof setTimeout> | null;
  lastSettledRevision: number;
  pressedMouseButton: { button: "left" | "right" | "middle"; x: number; y: number } | null;
  onClose: () => void;
  onPopup: (popup: Page) => void;
  parentPages: Page[];
  permissionPrompt?: BrowserPermissionPrompt | null;
  listeners: Set<(frame: TakeoverFrameSnapshot) => void>;
  closeListeners: Set<() => void>;
}

/** Shared mutable state passed to takeover subsystem helpers without circular imports. */
export interface TakeoverRuntimeContext {
  readonly sessions: ActiveProfileSessions<ActiveTakeoverSession>["streams"];
  readonly expiredProfiles: ActiveProfileSessions<ActiveTakeoverSession>["expired"];
  readonly onSessionExpired?: (event: TakeoverSessionExpiredEvent) => void;
  readonly onSessionClosed?: (profileId: string, mode: TakeoverMode) => void;
  readonly onPageSwitched?: (profileId: string, page: Page) => void;
  permissionMode?: (page: Page, profileId: string, origin: string) => PopupDecision;
  getDialogPrompt?: (page: Page) => TakeoverDialogPrompt | null;
  resolveDialog?: (
    page: Page,
    dialogId: string,
    action: "accept" | "dismiss",
    promptText?: string,
  ) => Promise<boolean>;
  resolvePermission?: (
    page: Page,
    input: {
      promptId: string;
      origin: string;
      permission: string;
      decision: "allow_once" | "remember" | "deny";
    },
  ) => Promise<boolean>;
}

export const DEFAULT_OPERATOR_ID = "operator";
export const DEFAULT_BANDWIDTH_PROFILE: TakeoverBandwidthProfile = "balanced";
// Headless screencasts only emit on repaint, so a cached frame older than this is re-captured on demand.
export const MAX_FRAME_AGE_MS = 1500;
// Snappy post-input settle windows (fast for rapid typing/scroll, slightly longer for click/navigation).
export const DEFAULT_FAST_INPUT_SETTLE_MS = 45;
export const DEFAULT_INPUT_SETTLE_MS = 85;
// Debounce non-critical DOM metadata probes during bursts of rapid keyboard/scroll events.
export const METADATA_PROBE_DEBOUNCE_MS = 1_000;
// Expire live agentAction indicator after 4s of agent inactivity so Watch HUD fades cleanly.
export const AGENT_ACTION_TTL_MS = 4_000;
// Expire idle takeover sessions automatically so stale tabs never linger open indefinitely.
export const DEFAULT_IDLE_TIMEOUT_MS = 15 * 60 * 1000;
// Pause CDP JPEG encoding and release cached frame RAM when no client has polled or sent input recently.
export const DEFAULT_SCREENCAST_IDLE_PAUSE_MS = 12_000;
export const MAX_CLIPBOARD_CHARS = 16_384;
// Upper bound for JSON-wrapped `{ type: "paste", text }` inside compact JWE plaintext.
export const MAX_SEALED_JSON_PLAINTEXT_CHARS = 65_536;
export const MAX_STREAM_IMAGE_BYTES = 920 * 1024;

export function safeOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

export function tokensEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function hashFrameData(base64: string): string {
  // Fast non-cryptographic frame dedupe hash (~35x faster than SHA-256 on Bun under strained CPU).
  if (typeof Bun !== "undefined" && typeof Bun.hash === "function") {
    return `${base64.length.toString(36)}:${Bun.hash(base64).toString(36)}`;
  }
  return createHash("sha256").update(base64).digest("hex").slice(0, 32);
}

export function resolveStreamTuning(options?: TakeoverStreamOptions) {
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

export function getFreshAgentAction(
  session: ActiveTakeoverSession,
  now = Date.now(),
): TakeoverAgentAction | null {
  if (!session.lastAgentAction) return null;
  if (now - session.lastAgentAction.ts > AGENT_ACTION_TTL_MS) {
    session.lastAgentAction = null;
    return null;
  }
  return session.lastAgentAction;
}

export function computeViewerCount(session: ActiveTakeoverSession): number {
  const liveWs = session.localStreamSubscribers + session.relayViewerCount;
  if (liveWs > 0) return liveWs;
  return Math.max(1, (session.ownerSessionId ? 1 : 0) + session.watchers.length);
}

export function listContextPages(page: Page): Page[] {
  try {
    const ctx = typeof page.context === "function" ? page.context() : null;
    if (!ctx || typeof ctx.pages !== "function") return [page];
    return ctx.pages().filter((candidate) => candidate && !candidate.isClosed());
  } catch {
    return [page];
  }
}
