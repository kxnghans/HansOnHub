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
import { ActiveProfileSessions } from "./active-profile-sessions";
import type { CDPSession, Page } from "playwright-core";
import { z } from "zod";
import { encodeTakeoverStreamPacket } from "@hansonhub/contracts/relay-protocol";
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
      buttons: z.number().int().min(0).max(7).optional().default(0),
    })
    .strict(),
  z
    .object({
      type: z.literal("mouse_down"),
      x: z.number().finite().min(0).max(16_384),
      y: z.number().finite().min(0).max(16_384),
      button: z.enum(["left", "right", "middle"]).optional().default("left"),
    })
    .strict(),
  z
    .object({
      type: z.literal("mouse_up"),
      x: z.number().finite().min(0).max(16_384),
      y: z.number().finite().min(0).max(16_384),
      button: z.enum(["left", "right", "middle"]).optional().default("left"),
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
  // Control targets 60 FPS. A shared passive capture is limited to 12.5 FPS.
  // under degraded/terrible networks, sacrifice pixels and JPEG quality first (~4.5x smaller frames)
  // so frame rate stays smooth without increasing bandwidth or Relay cost.
  high: { quality: 84, maxWidth: 1920, maxHeight: 1200, everyNthFrame: 1, minFrameIntervalMs: 16 },
  balanced: { quality: 74, maxWidth: 1600, maxHeight: 1080, everyNthFrame: 1, minFrameIntervalMs: 16 },
  low: { quality: 54, maxWidth: 1024, maxHeight: 680, everyNthFrame: 1, minFrameIntervalMs: 16 },
  cellular: { quality: 42, maxWidth: 800, maxHeight: 540, everyNthFrame: 1, minFrameIntervalMs: 16 },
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

// Only probe editability, selection presence, login-form presence, and keyboard layout. Never read field values.
async function inspectActiveInput(page: Page): Promise<TakeoverActiveInputInfo | null> {
  if (typeof page.evaluate !== "function") return null;
  return page.evaluate(() => {
    const isVisible = (node: Element | null): boolean => {
      if (!(node instanceof HTMLElement)) return false;
      if (node.getClientRects && node.getClientRects().length === 0) return false;
      const st = typeof getComputedStyle === "function" ? getComputedStyle(node) : null;
      return !st || (st.display !== "none" && st.visibility !== "hidden");
    };
    const isSecretNode = (node: Element | null): boolean => {
      if (!node) return false;
      if (node.getAttribute?.("data-hansonhub-secret-field") === "1") return true;
      if (node instanceof HTMLInputElement && (node.type || "").toLowerCase() === "password") return true;
      return false;
    };
    const sel = typeof window.getSelection === "function" ? window.getSelection() : null;
    const pageHasSelection = Boolean(sel && sel.rangeCount > 0 && sel.toString().trim().length > 0);
    const loginCandidates = document.querySelectorAll?.(
      'input[type="password" i], input[type="email" i], input[autocomplete~="username" i], input[autocomplete~="email" i], input[autocomplete~="current-password" i], input[autocomplete~="one-time-code" i], input[autocomplete~="webauthn" i]',
    );
    let hasLoginForm = false;
    if (loginCandidates) {
      for (const candidate of Array.from(loginCandidates)) {
        if (candidate instanceof HTMLInputElement && !candidate.disabled && !candidate.readOnly && isVisible(candidate)) {
          hasLoginForm = true;
          break;
        }
      }
    }
    const el = document.activeElement;
    if (!el || !(el instanceof HTMLElement)) {
      return { editable: false, hasSelection: pageHasSelection, hasLoginForm };
    }
    const editable = (inputType: string, hasValue: boolean) => {
      const hasSelection = pageHasSelection || (hasValue && !isSecretNode(el));
      const box = el.getBoundingClientRect?.();
      if (!box || !innerWidth || !innerHeight) {
        return { editable: true, inputType, hasSelection, hasLoginForm };
      }
      const clamp = (fraction: number) => Math.max(0, Math.min(1, fraction));
      const x = clamp(box.left / innerWidth);
      const y = clamp(box.top / innerHeight);
      return {
        editable: true,
        inputType,
        hasSelection,
        hasLoginForm,
        rect: {
          x, y, width: clamp(box.right / innerWidth) - x, height: clamp(box.bottom / innerHeight) - y,
        },
      };
    };
    if (el.isContentEditable) return editable("text", (el.textContent ?? "").trim().length > 0);
    if (el instanceof HTMLTextAreaElement && !el.disabled && !el.readOnly) {
      return editable("text", el.value.length > 0);
    }
    if (el instanceof HTMLInputElement && !el.disabled && !el.readOnly) {
      const t = (el.type || "text").toLowerCase();
      const nonText = new Set([
        "button", "submit", "reset", "checkbox", "radio", "file", "image", "range", "color", "hidden",
      ]);
      if (!nonText.has(t)) {
        return editable(t, el.value.length > 0);
      }
    }
    return { editable: false, hasSelection: pageHasSelection, hasLoginForm };
  }).catch(() => null);
}

function hashFrameData(base64: string): string {
  // Fast non-cryptographic frame dedupe hash (~35x faster than SHA-256 on Bun under strained CPU).
  if (typeof Bun !== "undefined" && typeof Bun.hash === "function") {
    return `${base64.length.toString(36)}:${Bun.hash(base64).toString(36)}`;
  }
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
  sessionGeneration: number;
  controlGeneration: number;
  watchers: Array<{ sessionId: string; lockId: string; startedAt: string; viewerId: string }>;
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
  streamQuietTimer: ReturnType<typeof setInterval> | null;
  retinaSettleTimer: ReturnType<typeof setTimeout> | null;
  lastSettledRevision: number;
  pressedMouseButton: { button: "left" | "right" | "middle"; x: number; y: number } | null;
  onClose: () => void;
  onPopup: (popup: Page) => void;
  parentPages: Page[];
  listeners: Set<(frame: TakeoverFrameSnapshot) => void>;
  closeListeners: Set<() => void>;
}

const DEFAULT_OPERATOR_ID = "operator";
const DEFAULT_BANDWIDTH_PROFILE: TakeoverBandwidthProfile = "balanced";
// Headless screencasts only emit on repaint, so a cached frame older than this is re-captured on demand.
const MAX_FRAME_AGE_MS = 1500;
// Snappy post-input settle windows (fast for rapid typing/scroll, slightly longer for click/navigation).
const DEFAULT_FAST_INPUT_SETTLE_MS = 45;
const DEFAULT_INPUT_SETTLE_MS = 85;
// Debounce non-critical DOM metadata probes during bursts of rapid keyboard/scroll events.
const METADATA_PROBE_DEBOUNCE_MS = 1_000;
// Expire live agentAction indicator after 4s of agent inactivity so Watch HUD fades cleanly.
const AGENT_ACTION_TTL_MS = 4_000;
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

const MAX_CLIPBOARD_CHARS = 16_384;
// Upper bound for JSON-wrapped `{ type: "paste", text }` inside compact JWE plaintext.
const MAX_SEALED_JSON_PLAINTEXT_CHARS = 65_536;

interface ClipboardReadOutcome {
  text: string;
  redacted: boolean;
}

/**
 * Inspect the remote page for non-secret selected text or focused editable input value,
 * refusing to read password inputs, `[data-hansonhub-secret-field="1"]` elements, or
 * sensitive payment/credential fields. Never logs or persists text.
 */
async function readRemoteClipboardSafe(page: Page): Promise<ClipboardReadOutcome> {
  if (page.isClosed() || typeof page.evaluate !== "function") {
    return { text: "", redacted: false };
  }
  try {
    const result = await page.evaluate(async (maxChars: number) => {
      const SENSITIVE_AUTOCOMPLETE = new Set([
        "current-password",
        "new-password",
        "one-time-code",
        "cc-number",
        "cc-csc",
        "cc-exp",
        "cc-exp-month",
        "cc-exp-year",
      ]);
      const CROSS_ORIGIN_SECRET_HINT = /(?:stripe|braintree|adyen|elements|payment|password|passcode|card[-_ ]?(?:num|number|exp|expiry|cvc|cvv)|cc[-_ ]?(?:num|csc|cvv|cvc|exp)|\b(?:card|cvv|cvc|pan)\b)/i;

      const isSecretEl = (el: Element | null): boolean => {
        if (!el) return false;
        if (el.getAttribute?.("data-hansonhub-secret-field") === "1") return true;
        if (typeof el.closest === "function" && el.closest('[data-hansonhub-secret-field="1"]')) {
          return true;
        }
        if (el instanceof HTMLInputElement) {
          if ((el.type || "").toLowerCase() === "password") return true;
        } else if (typeof (el as { type?: unknown }).type === "string") {
          const tag = (el.tagName || "").toUpperCase();
          if (tag === "INPUT" && ((el as unknown as { type: string }).type || "").toLowerCase() === "password") {
            return true;
          }
        }
        const ac = (el.getAttribute?.("autocomplete") || "").toLowerCase();
        if (ac) {
          const tokens = ac.split(/\s+/);
          for (const token of tokens) {
            if (SENSITIVE_AUTOCOMPLETE.has(token)) return true;
          }
        }
        return false;
      };

      const elementContainsSecret = (el: Element | null): boolean => {
        if (!el) return false;
        if (isSecretEl(el)) return true;
        if (typeof el.querySelector === "function") {
          return Boolean(
            el.querySelector('input[type="password" i], [data-hansonhub-secret-field="1"]'),
          );
        }
        return false;
      };

      const nodeIsSecret = (node: Node | null): boolean => {
        if (!node) return false;
        if (node.nodeType === 1) {
          return isSecretEl(node as Element);
        }
        return isSecretEl(node.parentElement);
      };

      const getActiveAcrossSameOriginFrames = (): { doc: Document; win: Window; el: Element | null; blockedIframe: boolean } => {
        let doc: Document = document;
        let win: Window = window;
        let el: Element | null = doc.activeElement;
        for (let depth = 0; depth < 4 && el && el.tagName === "IFRAME"; depth += 1) {
          const iframe = el as HTMLIFrameElement;
          if (isSecretEl(iframe)) {
            return { doc, win, el: iframe, blockedIframe: true };
          }
          let innerDoc: Document | null = null;
          let innerWin: Window | null = null;
          try {
            innerDoc = iframe.contentDocument;
            innerWin = iframe.contentWindow;
          } catch {
            innerDoc = null;
          }
          if (!innerDoc || !innerWin) {
            const hint = [
              iframe.getAttribute("name") || "",
              iframe.getAttribute("id") || "",
              iframe.getAttribute("title") || "",
              iframe.getAttribute("src") || "",
            ].join(" ");
            return { doc, win, el: iframe, blockedIframe: CROSS_ORIGIN_SECRET_HINT.test(hint) };
          }
          doc = innerDoc;
          win = innerWin;
          el = innerDoc.activeElement;
        }
        return { doc, win, el, blockedIframe: false };
      };

      const { doc, win, el, blockedIframe } = getActiveAcrossSameOriginFrames();
      if (blockedIframe || isSecretEl(el)) {
        return { text: "", redacted: true };
      }

      const sel = typeof win.getSelection === "function" ? win.getSelection() : null;
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        if (nodeIsSecret(sel.anchorNode) || nodeIsSecret(sel.focusNode)) {
          return { text: "", redacted: true };
        }
        const ancestor = range?.commonAncestorContainer ?? null;
        if (ancestor && ancestor.nodeType === 1 && elementContainsSecret(ancestor as Element) && sel.toString().length > 0) {
          return { text: "", redacted: true };
        }
        if (ancestor && isSecretEl(ancestor.nodeType === 1 ? (ancestor as Element) : ancestor.parentElement)) {
          return { text: "", redacted: true };
        }
        const selected = sel.toString();
        if (selected.length > 0) {
          return { text: selected.slice(0, maxChars), redacted: false };
        }
      }

      if (el) {
        const tag = (el.tagName || "").toUpperCase();
        if (tag === "INPUT" || tag === "TEXTAREA") {
          const input = el as HTMLInputElement | HTMLTextAreaElement;
          const val = typeof input.value === "string" ? input.value : "";
          const start = typeof input.selectionStart === "number" ? input.selectionStart : null;
          const end = typeof input.selectionEnd === "number" ? input.selectionEnd : null;
          if (start !== null && end !== null && end > start) {
            return { text: val.slice(start, end).slice(0, maxChars), redacted: false };
          }
          if (val.length > 0) {
            return { text: val.slice(0, maxChars), redacted: false };
          }
        } else if ((el as HTMLElement).isContentEditable) {
          const editableText = (el as HTMLElement).innerText || el.textContent || "";
          if (editableText.length > 0) {
            return { text: editableText.slice(0, maxChars), redacted: false };
          }
        }
      }

      // Only fall back to remote clipboard if no secret element or selection was encountered.
      const nav = doc.defaultView?.navigator ?? navigator;
      if (nav?.clipboard && typeof nav.clipboard.readText === "function") {
        try {
          const clipText = await nav.clipboard.readText();
          if (typeof clipText === "string" && clipText.length > 0) {
            return { text: clipText.slice(0, maxChars), redacted: false };
          }
        } catch {
          // Clipboard read permission denied or unavailable on headless context.
        }
      }

      return { text: "", redacted: false };
    }, MAX_CLIPBOARD_CHARS);

    if (result && typeof result === "object") {
      const redacted = result.redacted === true;
      const text = redacted
        ? ""
        : typeof result.text === "string"
          ? result.text.slice(0, MAX_CLIPBOARD_CHARS)
          : "";
      return { text, redacted };
    }
    return { text: "", redacted: false };
  } catch {
    return { text: "", redacted: false };
  }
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
  hasEditableCredentialInput?: boolean;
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

  if (PASSKEY_PATTERN.test(text) || (signals.hasWebAuthnInput && !signals.hasEditableCredentialInput)) {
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

  if (
    /\b(?:verify you are human|performing security verification|checking your browser|just a moment|attention required|complete the security check|are you a robot|i'?m not a robot)\b/i.test(
      text,
    )
  ) {
    return {
      barrierKind: "human_check",
      title: "Human verification check",
      message: "Complete the anti-bot check directly in the stream to continue.",
      remoteCompletable: true,
      guidance: [
        "Tap the verification checkbox directly in Take Over.",
        "Once the page advances, tap Hand back so the agent can continue.",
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
      // Conditional WebAuthn mediation (`autocomplete="username webauthn"`) sits on ordinary
      // email/username fields (e.g., Google Sign-In) where typing and vault autofill still work.
      const credInputs = Array.from(
        document.querySelectorAll('input[type="email" i], input[type="password" i], input[type="text" i], input[type="tel" i], input:not([type])'),
      );
      const hasEditableCredentialInput = credInputs.some((node) => {
        if (!(node instanceof HTMLInputElement) || node.disabled || node.readOnly) return false;
        if (node.getClientRects && node.getClientRects().length === 0) return false;
        const st = typeof getComputedStyle === "function" ? getComputedStyle(node) : null;
        return !st || (st.display !== "none" && st.visibility !== "hidden");
      });
      return { text, url: document.location.href, hasWebAuthnInput, hasEditableCredentialInput };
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
export interface TakeoverSessionExpiredEvent {
  mode: TakeoverMode;
  profileId: string;
  lockId: string;
  idleTimeoutMs: number;
  reason: "idle_timeout";
}

export class TakeoverSessionManager {
  readonly profiles = new ActiveProfileSessions<ActiveTakeoverSession>();
  private readonly sessions = this.profiles.streams;
  private nextSessionGeneration = 1;
  private readonly expiredProfiles = this.profiles.expired;
  private readonly defaultScreencastIdlePauseMs: number;
  private readonly onSessionExpired?: (event: TakeoverSessionExpiredEvent) => void;
  private readonly onSessionClosed?: (profileId: string, mode: TakeoverMode) => void;
  private readonly onPageSwitched?: (profileId: string, page: Page) => void;

  constructor(options?: {
    screencastIdlePauseMs?: number;
    onSessionExpired?: (event: TakeoverSessionExpiredEvent) => void;
    onSessionClosed?: (profileId: string, mode: TakeoverMode) => void;
    onPageSwitched?: (profileId: string, page: Page) => void;
  }) {
    this.defaultScreencastIdlePauseMs = Math.max(
      100,
      Math.round(options?.screencastIdlePauseMs ?? DEFAULT_SCREENCAST_IDLE_PAUSE_MS),
    );
    this.onSessionExpired = options?.onSessionExpired;
    this.onSessionClosed = options?.onSessionClosed;
    this.onPageSwitched = options?.onPageSwitched;
  }

  /** Return the authoritative live Playwright Page currently attached to an active stream, or `null`. */
  public getActivePage(profileId: string): Page | null {
    if (!this.isActive(profileId)) return null;
    const session = this.sessions.get(profileId);
    return session && !session.page.isClosed() ? session.page : null;
  }

  private rememberWatcher(session: ActiveTakeoverSession, sessionId: string, lockId: string) {
    const known = session.watchers.find(w => w.sessionId === sessionId);
    if (known) return known;
    const viewer = { sessionId, lockId, startedAt: new Date().toISOString(), viewerId: randomUUID() };
    if (session.watchers.length >= 64) session.watchers.shift();
    session.watchers.push(viewer);
    return viewer;
  }

  public watchers(profileId: string) {
    const session = this.sessions.get(profileId);
    if (!session) return [];
    return [
      ...(session.mode === "watch" ? [{ viewerId: "operator", startedAt: session.acquiredAt }] : []),
      ...session.watchers.map(({ viewerId, startedAt }) => ({ viewerId, startedAt })),
    ];
  }

  private watcher(session: ActiveTakeoverSession, options?: TakeoverOwnershipOptions) {
    return session.watchers.find(w => w.sessionId === options?.sessionId && w.lockId === options.lockId);
  }

  public async joinWatch(profileId: string, sessionId: string): Promise<TakeoverFrameSnapshot> {
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed()) throw new HansonError("SESSION_EXPIRED", "Stream has ended.");
    const snap = await this.getLatestFrame(profileId);
    if (!snap || this.sessions.get(profileId) !== session) throw new HansonError("SESSION_EXPIRED", "Stream changed.");
    const lockId = session.ownerSessionId === sessionId && session.mode === "watch"
      ? session.lockId : this.rememberWatcher(session, sessionId, `tkw_${randomUUID()}`).lockId;
    return { ...snap, lockId, mode: "watch", suspendedAgents: false, resumeToken: undefined,
      controlGeneration: session.controlGeneration };
  }

  public viewerFrame<T extends TakeoverFrameSnapshot | TakeoverUnchangedFrame>(
    profileId: string, owner: { sessionId: string; lockId: string }, frame: T,
  ): T {
    const session = this.sessions.get(profileId);
    if (session && this.watcher(session, owner))
      return { ...frame, mode: "watch", suspendedAgents: false, lockId: owner.lockId, resumeToken: undefined };
    this.assertOwnership(profileId, owner);
    return frame;
  }

  private assertSessionOwnership(
    session: ActiveTakeoverSession,
    options?: TakeoverOwnershipOptions,
    actionLabel = "control this session",
    requireOwnerMatch = false,
  ): void {
    if (options?.force === true) return;
    if (session.mode === "watch" && this.watcher(session, options)) return;
    if (options?.lockId && !tokensEqual(session.lockId, options.lockId)) {
      throw new HansonError(
        "PROFILE_PAUSED",
        `Takeover lock mismatch; another session holds active control for "${session.profileId}".`,
        {
          reasonCode: "TAKEOVER_ACTIVE",
          profileId: session.profileId,
          lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
        },
      );
    }
    if (
      options?.operatorId &&
      session.mode === "control" &&
      session.operatorId !== options.operatorId
    ) {
      throw new HansonError(
        "PROFILE_PAUSED",
        `Only the active takeover operator may ${actionLabel}.`,
        {
          reasonCode: "TAKEOVER_ACTIVE",
          profileId: session.profileId,
          lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
        },
      );
    }
    if (session.ownerSessionId) {
      if (options?.sessionId) {
        if (!tokensEqual(session.ownerSessionId, options.sessionId)) {
          throw new HansonError(
            "PROFILE_PAUSED",
            `Another active Portal session owns this stream for "${session.profileId}". Pass force=true to take over.`,
            {
              reasonCode: "TAKEOVER_ACTIVE",
              profileId: session.profileId,
              lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
            },
          );
        }
      } else if (
        requireOwnerMatch &&
        session.mode === "control" &&
        (!options?.lockId || !tokensEqual(session.lockId, options.lockId))
      ) {
        throw new HansonError(
          "PROFILE_PAUSED",
          `Active Control session for "${session.profileId}" requires matching lockId or sessionId to ${actionLabel}.`,
          {
            reasonCode: "TAKEOVER_ACTIVE",
            profileId: session.profileId,
            lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
          },
        );
      }
    }
  }

  /** Pre-check ownership before mutating recovery pause state or browser lifecycle. */
  public assertCanAcquire(
    profileId: string,
    options?: TakeoverOwnershipOptions,
  ): void {
    if (!this.isActive(profileId)) return;
    const session = this.sessions.get(profileId);
    if (!session || session.mode !== "control") return;
    this.assertSessionOwnership(session, options, "acquire takeover", true);
  }

  /** Vault access always requires both owner tokens. No force or legacy lock-only fallback. */
  public requireVaultPage(profileId: string, owner: { sessionId: string; lockId: string }): Page {
    const session = this.expireIfIdle(profileId) ? undefined : this.sessions.get(profileId);
    if (!session || session.mode !== "control" || session.pageSwitchInFlight || session.page.isClosed() ||
        !session.ownerSessionId || !owner.sessionId || !owner.lockId ||
        !tokensEqual(session.ownerSessionId, owner.sessionId) || !tokensEqual(session.lockId, owner.lockId)) {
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
    if (this.expireIfIdle(profileId)) {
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
    this.assertSessionOwnership(session, options, actionLabel, session.mode === "control");
  }

  private clearRetinaSettleTimer(session: ActiveTakeoverSession): void {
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
  private scheduleRetinaSettle(session: ActiveTakeoverSession): void {
    this.clearRetinaSettleTimer(session);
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
        this.sessions.get(session.profileId) !== session ||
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
            this.sessions.get(session.profileId) !== session ||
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

  private clearPendingPaint(session: ActiveTakeoverSession): void {
    if (session.paintTimer) clearTimeout(session.paintTimer);
    session.paintTimer = null;
    session.pendingPaint = null;
    this.clearRetinaSettleTimer(session);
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
      session.screencastPaused ||
      session.streamSubscribers > 0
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
    // Never stop CDP screencast while an active WebSocket push viewer is subscribed;
    // Chromium emits zero frames on static pages and immediately pushes pixels on login/navigation.
    if (session.streamSubscribers > 0) {
      this.clearScreencastIdleTimer(session);
      return false;
    }
    if (now - session.lastClientAccessAt < session.screencastIdlePauseMs) {
      return false;
    }
    this.clearScreencastIdleTimer(session);
    this.clearPendingPaint(session);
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
      await this.startCdpScreencast(session.cdp, session);
      if (this.sessions.get(session.profileId) === session && !session.page.isClosed()) {
        session.screencastPaused = false;
        this.scheduleScreencastIdlePause(session);
      }
    } catch {
      session.screencastPaused = true;
    }
  }

  /** Actively expire any active takeover sessions past their idle timeout. */
  public sweepExpiredSessions(): string[] {
    const expired: string[] = [];
    for (const profileId of Array.from(this.sessions.keys())) {
      if (this.expireIfIdle(profileId)) {
        expired.push(profileId);
      }
    }
    return expired;
  }

  private expireIfIdle(profileId: string): boolean {
    const session = this.sessions.get(profileId);
    if (!session) {
      return this.expiredProfiles.has(profileId);
    }
    if (Date.now() - session.lastActivityAt > session.idleTimeoutMs) {
      this.expiredProfiles.add(profileId);
      // Remove the expired session before notifying observers that may query the active stream.
      void this.stop(profileId, { preserveExpired: true });
      try {
        this.onSessionExpired?.({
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

  private listContextPages(page: Page): Page[] {
    try {
      const ctx = typeof page.context === "function" ? page.context() : null;
      if (!ctx || typeof ctx.pages !== "function") return [page];
      return ctx.pages().filter((candidate) => candidate && !candidate.isClosed());
    } catch {
      return [page];
    }
  }

  private getFreshAgentAction(session: ActiveTakeoverSession, now = Date.now()): TakeoverAgentAction | null {
    if (!session.lastAgentAction) return null;
    if (now - session.lastAgentAction.ts > AGENT_ACTION_TTL_MS) {
      session.lastAgentAction = null;
      return null;
    }
    return session.lastAgentAction;
  }

  private async collectOpenPages(
    session: ActiveTakeoverSession,
    forceRefresh = false,
  ): Promise<TakeoverOpenPageSummary[] | undefined> {
    const now = Date.now();
    if (!forceRefresh && now - session.lastOpenPagesCheckedAt < METADATA_PROBE_DEBOUNCE_MS) {
      return session.lastOpenPages;
    }
    const pages = this.listContextPages(session.page);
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

  private async releasePressedMouseButton(session: ActiveTakeoverSession): Promise<void> {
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

  private async switchSessionPage(session: ActiveTakeoverSession, nextPage: Page): Promise<boolean> {
    if (
      this.sessions.get(session.profileId) !== session ||
      !nextPage ||
      nextPage.isClosed() ||
      nextPage === session.page ||
      session.pageSwitchInFlight
    ) {
      return false;
    }
    session.pageSwitchInFlight = true;
    session.captureInFlight = null;
    this.clearPendingPaint(session);
    session.pageSwitchVersion += 1;
    try {
      const prevPage = session.page;
      const prevCdp = session.cdp;
      await this.releasePressedMouseButton(session);
      this.clearScreencastIdleTimer(session);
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
      this.onPageSwitched?.(session.profileId, nextPage);

      nextPage.once?.("close", session.onClose);
      nextPage.on?.("popup", session.onPopup);
      this.attachScreencastListener(session);

      // Only raise the OS window when in exclusive Control mode; passive Watch must stay invisible.
      if (session.mode === "control") {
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
      await this.startCdpScreencast(nextCdp, session).catch(() => {
        session.screencastPaused = true;
      });
      this.scheduleScreencastIdlePause(session);
      session.lastBarrier = await detectTakeoverBarrier(nextPage);
      session.lastBarrierCheckedAt = Date.now();
      return true;
    } finally {
      session.pageSwitchInFlight = false;
    }
  }

  private lockInfoFor(session: ActiveTakeoverSession): TakeoverLockInfo {
    return {
      lockId: session.lockId,
      profileId: session.profileId,
      operatorId: session.operatorId,
      acquiredAt: session.acquiredAt,
      expiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
      idleTimeoutMs: session.idleTimeoutMs,
      mode: session.mode,
      suspendedAgents: session.mode === "control",
      reconnectCount: session.reconnectCount,
    };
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
    options?: TakeoverOwnershipOptions,
  ): TakeoverModeSwitchResult {
    if (this.expireIfIdle(profileId)) {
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
    this.assertSessionOwnership(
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
      this.clearPendingPaint(session);
    }
    if (mode === "watch") {
      void this.releasePressedMouseButton(session);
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
            this.sessions.get(profileId) !== session ||
            session.cdp !== boundCdp ||
            session.page.isClosed()
          ) {
            return;
          }
          await boundCdp.send("Page.stopScreencast").catch(() => {});
          if (session.viewportVersion !== ver || this.sessions.get(profileId) !== session || session.cdp !== boundCdp) return;
          await this.startCdpScreencast(boundCdp, session).catch(() => {});
        })();
      }
    }
    if (transfer || (changed && mode === "control" && options?.sessionId)) {
      session.watchers = session.watchers.filter(w => w.sessionId !== options?.sessionId);
      if (transfer && session.ownerSessionId) this.rememberWatcher(session, session.ownerSessionId, session.lockId);
      session.lockId = `tkl_${randomUUID()}`;
      session.resumeToken = randomBytes(32).toString("hex");
      session.acquiredAt = new Date(now).toISOString();
      void this.releasePressedMouseButton(session);
    }
    session.mode = mode;
    if (changed && !restoringViewport) {
      const cdp = session.cdp;
      void cdp.send("Page.stopScreencast").catch(() => {}).then(async () => {
        if (this.sessions.get(profileId) !== session || session.cdp !== cdp ||
            session.mode !== mode) return;
        await this.startCdpScreencast(cdp, session);
      }).catch(() => {});
    }
    if (options?.operatorId?.trim()) {
      session.operatorId = options.operatorId.trim();
    }
    if (options?.sessionId?.trim() && (mode === "control" || options.force === true || !session.ownerSessionId)) {
      session.ownerSessionId = options.sessionId.trim();
    }
    session.lastActivityAt = now;
    session.lastClientAccessAt = now;
    const lockExpiresAt = new Date(now + session.idleTimeoutMs).toISOString();
    if (session.latestFrame) {
      session.latestFrame = {
        ...session.latestFrame,
        lockId: session.lockId,
        controlGeneration: session.controlGeneration,
        mode,
        suspendedAgents: mode === "control",
        lockExpiresAt,
      };
    }
    if (transfer && session.latestFrame) {
      for (const listener of session.listeners) {
        try { listener(session.latestFrame); } catch { /* independent viewers */ }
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

  /** Record live agent visual action telemetry so Watch HUD frames show real-time agent activity. */
  public recordAgentAction(profileId: string, action: TakeoverAgentAction): void {
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed()) return;
    session.lastAgentAction = action;
    if (session.latestFrame) {
      session.latestFrame = {
        ...session.latestFrame,
        agentAction: action,
      };
    }
  }

  /** In Watch mode, seamlessly follow the agent's active page if it switches tabs. */
  public async followActivePage(profileId: string, page: Page): Promise<void> {
    const session = this.sessions.get(profileId);
    if (!session || session.mode !== "watch" || session.page === page || page.isClosed()) {
      return;
    }
    await this.switchSessionPage(session, page).catch(() => {});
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

  public hasAnyActiveControl(): boolean {
    for (const [profileId, session] of this.sessions.entries()) {
      if (this.isActive(profileId) && session.mode === "control") {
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
      agentAction: this.getFreshAgentAction(session),
    };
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
    options?: { emitLatest?: boolean; onClose?: () => void },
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
    if (isStreamSub) {
      session.streamSubscribers += 1;
      session.lastClientAccessAt = Date.now();
      this.clearScreencastIdleTimer(session);
      void this.ensureScreencastActive(session).catch(() => {});
      this.ensureStreamQuietWatchdog(session);
      if (session.latestFrame) {
        try {
          deliver(session.latestFrame);
        } catch {
          // Isolate observer callback errors.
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
        if (session.streamSubscribers === 0) {
          this.clearStreamQuietWatchdog(session);
          session.lastClientAccessAt = Date.now();
          this.scheduleScreencastIdlePause(session);
        }
      }
    };
  }

  private clearStreamQuietWatchdog(session: ActiveTakeoverSession): void {
    if (session.streamQuietTimer !== null) {
      clearInterval(session.streamQuietTimer);
      session.streamQuietTimer = null;
    }
  }

  /**
   * Headless Chromium's `Page.startScreencast` can skip quiet single-frame DOM repaints.
   * While at least one binary WS stream viewer is attached, probe only when screencast has
   * been silent for >= 850ms and emit ONLY when the JPEG hash actually changed (0 WS traffic
   * on static pages, guaranteed repaint delivery on headless DOM mutations).
   */
  private ensureStreamQuietWatchdog(session: ActiveTakeoverSession): void {
    // Headed Chromium's GPU compositor fires Page.screencastFrame natively on every repaint;
    // periodic Page.captureScreenshot calls on headed macOS windows with mobile device emulation
    // force compositor re-layout flashes on the host desktop window.
    if (!session.isHeadless || session.streamQuietTimer !== null) return;
    session.streamQuietTimer = setInterval(() => {
      if (
        this.sessions.get(session.profileId) !== session ||
        session.streamSubscribers <= 0 ||
        session.page.isClosed()
      ) {
        this.clearStreamQuietWatchdog(session);
        return;
      }
      if (Date.now() - session.lastFanoutAt < 850 || session.captureInFlight) {
        return;
      }
      const prevHash = session.frameHash;
      void this.captureSnapshot(session, session.maxWidth, session.maxHeight, false, false)
        .then((snap) => {
          if (
            this.sessions.get(session.profileId) !== session ||
            session.streamSubscribers <= 0 ||
            snap !== session.latestFrame ||
            !snap.frameHash ||
            snap.frameHash === prevHash
          ) {
            return;
          }
          session.lastFanoutAt = Date.now();
          for (const listener of session.listeners) {
            try {
              listener(snap);
            } catch {
              // Isolate observer callback errors.
            }
          }
        })
        .catch(() => {});
    }, 900);
    session.streamQuietTimer.unref?.();
  }

  /** Keep screencast warm while a WebSocket stream viewer is connected/ACKing. */
  public touchStreamViewer(profileId: string): boolean {
    if (this.expireIfIdle(profileId)) return false;
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed()) return false;
    session.lastClientAccessAt = Date.now();
    void this.ensureScreencastActive(session).catch(() => {});
    return true;
  }

  /**
   * Auto-adapt screencast quality/resolution from measured viewer ACK RTT when the operator
   * has not manually pinned a bandwidth preset, using 8s hysteresis to prevent flapping.
   */
  public reportViewerRtt(profileId: string, rttMs: number, now = Date.now()): void {
    if (!Number.isFinite(rttMs) || rttMs < 0) return;
    const session = this.sessions.get(profileId);
    if (!session || session.page.isClosed() || session.manualBandwidthOverride) return;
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
    void this.applyBandwidthPreset(session, nextProfile).catch(() => {});
  }

  private async applyBandwidthPreset(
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
    this.clearScreencastIdleTimer(session);
    await session.cdp.send("Page.stopScreencast").catch(() => {});
    await this.startCdpScreencast(session.cdp, session);
    session.screencastPaused = false;
    this.scheduleScreencastIdlePause(session);
    return { ...preset };
  }

  /**
   * Start CDP screencast using WebP (~38% smaller & crisper UI text at 60 FPS),
   * seamlessly falling back to JPEG only if a CDP peer explicitly rejects `"webp"`.
   */
  private async startCdpScreencast(cdp: CDPSession, session: ActiveTakeoverSession): Promise<void> {
    type StartScreencastOpts = Parameters<CDPSession["send"]> extends [infer _M, infer _P]
      ? never
      : { format: "jpeg"; quality: number; maxWidth: number; maxHeight: number; everyNthFrame: number };
    try {
      await cdp.send("Page.startScreencast", this.screencastOptions(session) as unknown as StartScreencastOpts);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      if (session.screencastFormat === "webp" && /format|webp|invalid\s+param/i.test(msg)) {
        session.screencastFormat = "jpeg";
        await cdp.send("Page.startScreencast", this.screencastOptions(session) as unknown as StartScreencastOpts);
        return;
      }
      throw error;
    }
  }

  private screencastOptions(session: ActiveTakeoverSession) {
    this.clearPendingPaint(session);
    // Orientation-aware HiDPI pixel ceiling: keeps the exact same total pixel/byte budget
    // while swapping long/short edges for portrait phones & tablets so Super Retina OLED
    // screens never get crushed by a landscape maxHeight cap.
    const dprScale = Math.min(3, Math.max(1, session.overrideDpr));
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
        everyNthFrame: session.mode === "watch" ? 3 : session.everyNthFrame,
      };
    }
    return {
      format: session.screencastFormat,
      quality: session.quality,
      maxWidth: session.maxWidth,
      maxHeight: session.maxHeight,
      everyNthFrame: session.mode === "watch" ? 3 : session.everyNthFrame,
    };
  }

  private attachScreencastListener(session: ActiveTakeoverSession): void {
    const boundCdp = session.cdp;
    const boundPageSwitchVersion = session.pageSwitchVersion;
    const deliver = (payload: ScreencastFramePayload) => {
      if (
        this.sessions.get(session.profileId) !== session ||
        session.cdp !== boundCdp ||
        session.pageSwitchVersion !== boundPageSwitchVersion ||
        session.page.isClosed()
      ) {
        return;
      }
      const now = Date.now();
      if (this.pauseScreencastIfIdle(session, now)) {
        return;
      }
      // Keep only the trailing repaint within a preset interval. Dropping
      // it entirely left quiet pages stale until the next watchdog probe.
      const remaining = (session.mode === "watch" ? 80 : session.minFrameIntervalMs) - (now - session.lastFanoutAt);
      if (remaining > 0 && session.latestFrame) {
        if (!session.listeners.size) return;
        session.pendingPaint = payload;
        if (!session.paintTimer) {
          session.paintTimer = setTimeout(() => {
            const pending = session.pendingPaint;
            this.clearPendingPaint(session);
            if (pending) deliver(pending);
          }, remaining);
          session.paintTimer.unref?.();
        }
        return;
      }
      this.clearPendingPaint(session);
      const url = session.page.url();
      if (url !== session.lastKnownUrl) {
        session.lastKnownUrl = url;
        void session.page
          .title()
          .then((t) => {
            if (this.sessions.get(session.profileId) === session && session.cdp === boundCdp &&
                session.pageSwitchVersion === boundPageSwitchVersion && session.lastKnownUrl === url) {
              session.lastKnownTitle = t;
            }
          })
          .catch(() => {});
      }
      const frameHash = hashFrameData(payload.data);
      const freshAgentAction = this.getFreshAgentAction(session, now);
      const prevScreencastHash = session.lastScreencastHash;
      const hashChanged = frameHash !== prevScreencastHash && frameHash !== session.frameHash;
      session.lastScreencastHash = frameHash;
      if (hashChanged) {
        session.frameHash = frameHash;
        session.frameRevision += 1;
      }
      const prevSnap = session.latestFrame;
      const width = session.overrideWidth ?? payload.metadata?.deviceWidth ?? session.maxWidth;
      const height = session.overrideHeight ?? payload.metadata?.deviceHeight ?? session.maxHeight;
      // Never downgrade an already-settled HiDPI keyframe with an unchanged 1x screencast duplicate.
      if (
        !hashChanged &&
        prevSnap !== null &&
        prevSnap.mode === session.mode &&
        prevSnap.bandwidthProfile === session.bandwidthProfile &&
        prevSnap.url === url &&
        prevSnap.agentAction?.ts === freshAgentAction?.ts &&
        prevSnap.width === width &&
        prevSnap.height === height &&
        prevSnap.barrier?.barrierKind === session.lastBarrier?.barrierKind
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
        frameHash: keepSettled ? prevSnap.frameHash : frameHash,
        frameRevision: session.frameRevision,
        publicKeyPem: session.publicKeyPem,
        lockId: session.lockId,
        lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
        bandwidthProfile: session.bandwidthProfile,
        barrier: session.lastBarrier,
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
      this.scheduleRetinaSettle(session);
    };
    boundCdp.on("Page.screencastFrame", (payload: ScreencastFramePayload) => {
      void boundCdp.send("Page.screencastFrameAck", { sessionId: payload.sessionId }).catch(() => {});
      deliver(payload);
    });
  }

  public async start(
    profileId: string,
    page: Page,
    options?: TakeoverStreamOptions,
  ): Promise<TakeoverFrameSnapshot> {
    const requestedOperatorId = options?.operatorId?.trim() || DEFAULT_OPERATOR_ID;
    const requestedSessionId = options?.sessionId?.trim() || null;
    const mode: TakeoverMode = options?.mode ?? "control";
    const existingSession = this.isActive(profileId) ? this.sessions.get(profileId) : undefined;
    if (existingSession && mode === "watch" && requestedSessionId) {
      return this.joinWatch(profileId, requestedSessionId);
    }
    if (existingSession && existingSession.mode === "control") {
      this.assertSessionOwnership(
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
      sessionGeneration: this.nextSessionGeneration++,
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
      streamQuietTimer: null,
      retinaSettleTimer: null,
      lastSettledRevision: -1,
      pressedMouseButton: null,
      parentPages: [],
      listeners: new Set(),
      closeListeners: new Set(),
      onClose: () => {
        if (this.sessions.get(profileId) !== session || !session.page.isClosed()) return;
        // If an active OAuth popup closes, return seamlessly to its parent (or another live page) when still open.
        const closeSession = () => {
          const mode = session.mode;
          void this.stop(profileId).then(() => {
            // A replacement viewer may already own the profile by the time CDP detaches.
            if (!this.sessions.has(profileId)) this.onSessionClosed?.(profileId, mode);
          }).catch(() => { /* Isolate close observers from page teardown. */ });
        };
        while (session.parentPages.length > 0) {
          const parent = session.parentPages.pop()!;
          if (parent !== session.page && !parent.isClosed()) {
            void this.switchSessionPage(session, parent).catch(() => {
              if (this.sessions.get(profileId) === session) closeSession();
            });
            return;
          }
        }
        const fallback = this.listContextPages(session.page).find((p) => p !== session.page && !p.isClosed());
        if (fallback) {
          void this.switchSessionPage(session, fallback).catch(() => {
            if (this.sessions.get(profileId) === session) closeSession();
          });
          return;
        }
        closeSession();
      },
      onPopup: (popup: Page) => {
        if (this.sessions.get(profileId) !== session || !popup || popup.isClosed()) return;
        if (!session.page.isClosed()) {
          session.parentPages.push(session.page);
        }
        void this.switchSessionPage(session, popup).catch(() => {});
      },
    };
    this.sessions.set(profileId, session);

    page.once("close", session.onClose);
    page.on?.("popup", session.onPopup);
    this.attachScreencastListener(session);

    try {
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
      await this.startCdpScreencast(cdp, session);
      this.scheduleScreencastIdlePause(session);
      session.lastBarrier = await detectTakeoverBarrier(page);
      session.lastBarrierCheckedAt = Date.now();
      const snapshot = await this.captureSnapshot(session, session.maxWidth, session.maxHeight, true);
      return {
        ...snapshot,
        controlGeneration: session.controlGeneration,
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
        "Remote takeover session expired due to inactivity. Start takeover again.",
        { reasonCode: "TAKEOVER_IDLE_EXPIRED", profileId },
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
        await this.startCdpScreencast(session.cdp, session);
        session.screencastPaused = false;
        this.scheduleScreencastIdlePause(session);
      } catch {
        session.screencastPaused = true;
        // Re-create CDP session if the old session detached during transport loss.
        const freshCdp = await session.page.context().newCDPSession(session.page);
        session.cdp = freshCdp;
        this.attachScreencastListener(session);
        await this.startCdpScreencast(freshCdp, session);
        session.screencastPaused = false;
        this.scheduleScreencastIdlePause(session);
      }
    }

    session.lastBarrier = await detectTakeoverBarrier(session.page);
    session.lastBarrierCheckedAt = Date.now();
    const frame = await this.captureSnapshot(session, session.maxWidth, session.maxHeight, true).catch(() => null);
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

  /**
   * Dynamically adjust screencast quality/resolution/throttling mid-session for mobile networks
   * without dropping the active tab, viewport override, or exclusive operator lock.
   */
  public async setBandwidthProfile(
    profileId: string,
    profile: TakeoverBandwidthProfile,
    options?: TakeoverOwnershipOptions,
  ): Promise<TakeoverBandwidthPreset> {
    if (this.expireIfIdle(profileId)) {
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
    this.assertSessionOwnership(
      session,
      options,
      "change stream bandwidth",
      session.mode === "control",
    );
    session.manualBandwidthOverride = true;
    return this.applyBandwidthPreset(session, profile);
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
          mode: session.mode,
          suspendedAgents: session.mode === "control",
          agentAction: this.getFreshAgentAction(session),
          publicKeyPem: session.publicKeyPem,
          lockId: snap.lockId,
          lockExpiresAt: snap.lockExpiresAt,
          bandwidthProfile: snap.bandwidthProfile,
          barrier: snap.barrier,
          activeInput: snap.activeInput,
          ...(snap.openPages ? { openPages: snap.openPages } : {}),
        };
      }
      return snap;
    };
    // Passive frame polling never extends operator idle timeout; only start(), reconnect(), setMode(), and dispatchInput() do.
    // It does wake a paused screencast and records client access so GPU encoding stops again once the viewer goes idle.
    await this.ensureScreencastActive(session);
    const frameAgeMs = session.latestFrame ? Date.now() - Date.parse(session.latestFrame.timestamp) : Infinity;
    if (session.latestFrame && frameAgeMs <= MAX_FRAME_AGE_MS) {
      const url = session.page.url();
      const title = await session.page.title().catch(() => session.lastKnownTitle || session.latestFrame?.title || "");
      session.lastKnownTitle = title;
      session.lastKnownUrl = url;
      const openPages = await this.collectOpenPages(session, false);
      if (!session.latestFrame || this.sessions.get(profileId) !== session) return null;
      session.latestFrame = {
        ...session.latestFrame,
        url,
        origin: safeOrigin(url),
        title,
        mode: session.mode,
        suspendedAgents: session.mode === "control",
        agentAction: this.getFreshAgentAction(session),
        publicKeyPem: session.publicKeyPem,
        frameHash: session.latestFrame.frameHash ?? hashFrameData(session.latestFrame.base64),
        frameRevision: session.latestFrame.frameRevision ?? session.frameRevision,
        lockId: session.lockId,
        lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
        bandwidthProfile: session.bandwidthProfile,
        barrier: session.lastBarrier,
        ...(openPages ? { openPages } : { openPages: undefined }),
      };
      return maybeUnchanged(session.latestFrame);
    }
    const fresh = await this.captureSnapshot(session, session.maxWidth, session.maxHeight, false, false);
    return maybeUnchanged(fresh);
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
    if (this.expireIfIdle(profileId)) {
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
        "No active remote takeover session for this profile. Start takeover first.",
      );
    }
    if (session.mode === "watch") {
      throw new HansonError(
        "FORBIDDEN",
        "Stream is in Watch mode. Switch to Control mode to send input.",
        { reasonCode: "WATCH_MODE_READ_ONLY", profileId, mode: "watch" },
      );
    }
    this.assertSessionOwnership(session, { ...options, force: false }, "send sealed input", true);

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

    if (plaintext.length === 0 || plaintext.length > MAX_SEALED_JSON_PLAINTEXT_CHARS) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Sealed takeover input payload size is out of bounds.",
        { reasonCode: "E2EE_INPUT_INVALID", profileId },
      );
    }

    // Allow either raw UTF-8 text (<= 1024 chars) or a structured JSON event ({ type: "type"|"key"|"paste", ... }).
    if (plaintext.startsWith("{")) {
      try {
        const parsed = JSON.parse(plaintext) as unknown;
        const checked = TakeoverInputEventSchema.safeParse(parsed);
        if (
          checked.success &&
          (checked.data.type === "type" ||
            checked.data.type === "key" ||
            checked.data.type === "paste")
        ) {
          return this.dispatchInput(profileId, checked.data, options);
        }
      } catch {
        // Fall through to inserting literal text.
      }
    }

    if (plaintext.length > 1_024) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Sealed takeover input payload size is out of bounds.",
        { reasonCode: "E2EE_INPUT_INVALID", profileId },
      );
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
    options?: { settleMs?: number; requireBound?: boolean } & TakeoverOwnershipOptions,
  ): Promise<TakeoverFrameSnapshot | null> {
    if (this.expireIfIdle(profileId)) {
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
        "No active remote takeover session for this profile. Start takeover first.",
      );
    }
    if (session.mode === "watch") {
      throw new HansonError(
        "FORBIDDEN",
        "Stream is in Watch mode. Switch to Control mode to send input.",
        { reasonCode: "WATCH_MODE_READ_ONLY", profileId, mode: "watch" },
      );
    }
    this.assertSessionOwnership(session, { ...options, force: false }, "send encrypted input", true);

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
    options?: { settleMs?: number } & TakeoverOwnershipOptions,
  ): Promise<TakeoverFrameSnapshot | null> {
    if (this.expireIfIdle(profileId)) {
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
        "No active remote takeover session for this profile. Start takeover first.",
      );
    }

    const event = TakeoverInputEventSchema.parse(rawEvent);

    // Watch mode is strictly read-only: reject mutating input & tab switches, and ignore resize
    // without touching Emulation.setDeviceMetricsOverride so live agent viewports stay untouched.
    if (session.mode === "watch") {
      if (event.type === "resize" || event.type === "reset_viewport") {
        session.lastClientAccessAt = Date.now();
        return session.latestFrame;
      }
      if (event.type !== "set_bandwidth") {
        throw new HansonError(
          "FORBIDDEN",
          "Stream is in Watch mode. Switch to Control mode to send input.",
          { reasonCode: "WATCH_MODE_READ_ONLY", profileId, mode: "watch" },
        );
      }
    } else {
      this.assertSessionOwnership(session, { ...options, force: false }, "send remote input", true);
    }

    if (event.type === "set_bandwidth") {
      await this.setBandwidthProfile(profileId, event.bandwidthProfile, options);
      return this.captureSnapshot(session, session.maxWidth, session.maxHeight, false).catch(() => session.latestFrame);
    }

    // Motion can arrive on a different transport from presses, clicks and
    // handback. Stop outstanding interpolation at the next ordering boundary.
    const motion = event.type === "move" || event.type === "scroll";
    if (!motion) session.motionEpoch++;
    const epoch = session.motionEpoch;
    const { cdp, controlGeneration } = session;
    const motionIsStale = () =>
      session.motionEpoch !== epoch || this.sessions.get(profileId) !== session ||
      session.cdp !== cdp || session.pageSwitchInFlight || session.page.isClosed();
    // Avoid starting screencast right before `resize`/`reset_viewport` stops & restarts it.
    if (event.type !== "resize" && event.type !== "reset_viewport") {
      await this.ensureScreencastActive(session);
    } else {
      session.lastClientAccessAt = Date.now();
    }
    if (this.sessions.get(profileId) !== session || session.controlGeneration !== controlGeneration) {
      throw new HansonError("PROFILE_PAUSED", "Control changed before input was delivered.", { reasonCode: "TAKEOVER_ACTIVE" });
    }
    if (motion && motionIsStale()) return null;
    const preInputFrame = session.latestFrame;
    const preInputUrl = session.page.url();

    switch (event.type) {
      case "move":
        if (session.pressedMouseButton && event.buttons) {
          session.pressedMouseButton = {
            ...session.pressedMouseButton,
            x: event.x,
            y: event.y,
          };
        }
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseMoved",
          x: event.x,
          y: event.y,
          ...(event.buttons ? { buttons: event.buttons } : {}),
        });
        break;

      case "mouse_down":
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
          buttons: event.button === "right" ? 2 : event.button === "middle" ? 4 : 1,
          clickCount: 1,
        });
        session.pressedMouseButton = { button: event.button, x: event.x, y: event.y };
        break;

      case "mouse_up":
        session.pressedMouseButton = null;
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          x: event.x,
          y: event.y,
          button: event.button,
          buttons: 0,
          clickCount: 1,
        });
        break;

      case "click": {
        session.pressedMouseButton = null;
        const buttonsMask = event.button === "right" ? 2 : event.button === "middle" ? 4 : 1;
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
          buttons: buttonsMask,
          clickCount: event.clickCount,
        });
        await cdp.send("Input.dispatchMouseEvent", {
          type: "mouseReleased",
          x: event.x,
          y: event.y,
          button: event.button,
          buttons: 0,
          clickCount: event.clickCount,
        });
        break;
      }

      case "scroll": {
        // Subdivide larger single-packet scroll jumps into 3–4 eased micro-steps at ~60–80 Hz
        // inside one request so remote scrolling glides smoothly without increasing HTTP/Relay calls.
        const dist = Math.hypot(event.deltaX, event.deltaY);
        if (dist > 48) {
          const weights = dist > 180 ? ([0.2, 0.3, 0.3, 0.2] as const) : ([0.28, 0.44, 0.28] as const);
          const stepDelayMs = dist > 180 ? 12 : 14;
          let sentX = 0;
          let sentY = 0;
          for (let i = 0; i < weights.length; i += 1) {
            if (motionIsStale()) return null;
            const isLast = i === weights.length - 1;
            const stepX = isLast ? Math.round(event.deltaX - sentX) : Math.round(event.deltaX * weights[i]!);
            const stepY = isLast ? Math.round(event.deltaY - sentY) : Math.round(event.deltaY * weights[i]!);
            sentX += stepX;
            sentY += stepY;
            if (stepX !== 0 || stepY !== 0) {
              await cdp.send("Input.dispatchMouseEvent", {
                type: "mouseWheel",
                x: event.x,
                y: event.y,
                deltaX: stepX,
                deltaY: stepY,
              });
            }
            if (!isLast && this.sessions.get(profileId) === session && !session.page.isClosed()) {
              await new Promise((resolve) => setTimeout(resolve, stepDelayMs));
            }
          }
        } else {
          await cdp.send("Input.dispatchMouseEvent", {
            type: "mouseWheel",
            x: event.x,
            y: event.y,
            deltaX: event.deltaX,
            deltaY: event.deltaY,
          });
        }
        break;
      }

      case "type":
        // Uses CDP Input.insertText directly; never logs or persists typed input.
        await cdp.send("Input.insertText", { text: event.text });
        break;

      case "paste":
        // Uses CDP Input.insertText directly without synthesizing Enter (safe for single-line inputs); never logs or persists pasted text.
        await cdp.send("Input.insertText", { text: event.text });
        break;

      case "clipboard_read": {
        const clip = await readRemoteClipboardSafe(session.page);
        session.lastActivityAt = Date.now();
        // Never cache copiedText/redacted on session.latestFrame or persist/log them.
        const baseSnap =
          session.latestFrame ??
          (await this.captureSnapshot(session, session.maxWidth, session.maxHeight).catch(() => null));
        if (baseSnap) {
          return {
            ...baseSnap,
            copiedText: clip.redacted ? "" : clip.text,
            ...(clip.redacted ? { redacted: true } : {}),
          };
        }
        return {
          profileId: session.profileId,
          mimeType: "image/jpeg",
          base64: "",
          width: session.overrideWidth ?? session.maxWidth,
          height: session.overrideHeight ?? session.maxHeight,
          url: session.page.url(),
          origin: safeOrigin(session.page.url()),
          title: "",
          timestamp: new Date().toISOString(),
          hasVaultEntry: session.hasVaultEntry,
          copiedText: clip.redacted ? "" : clip.text,
          ...(clip.redacted ? { redacted: true } : {}),
        };
      }

      case "key":
        await Promise.all([
          cdp.send("Input.dispatchKeyEvent", {
            type: "keyDown",
            key: event.key,
            ...(event.code ? { code: event.code } : {}),
            modifiers: event.modifiers,
          }),
          cdp.send("Input.dispatchKeyEvent", {
            type: "keyUp",
            key: event.key,
            ...(event.code ? { code: event.code } : {}),
            modifiers: event.modifiers,
          }),
        ]);
        break;

      case "resize": {
        const vw = Math.min(1920, Math.max(320, Math.round(event.width)));
        const vh = Math.min(1600, Math.max(400, Math.round(event.height)));
        const dpr = Math.min(3, Math.max(1, event.deviceScaleFactor ?? 2));
        const mobile = Boolean(event.isMobile);
        const version = ++session.viewportVersion;
        this.clearPendingPaint(session);
        session.captureInFlight = null;
        await cdp.send("Emulation.setDeviceMetricsOverride", {
          width: vw,
          height: vh,
          deviceScaleFactor: dpr,
          mobile,
          screenWidth: vw,
          screenHeight: vh,
        });
        if (session.viewportVersion !== version || this.sessions.get(profileId) !== session) {
          return session.latestFrame;
        }
        session.viewportOverridden = true;
        session.overrideWidth = vw;
        session.overrideHeight = vh;
        session.overrideDpr = dpr;
        session.overrideMobile = mobile;
        session.screencastPaused = true;
        this.clearScreencastIdleTimer(session);
        await cdp.send("Page.stopScreencast").catch(() => {});
        if (session.viewportVersion !== version || this.sessions.get(profileId) !== session) {
          return session.latestFrame;
        }
        try {
          await this.startCdpScreencast(cdp, session);
          if (
            session.viewportVersion === version &&
            this.sessions.get(session.profileId) === session &&
            !session.page.isClosed()
          ) {
            session.screencastPaused = false;
            this.scheduleScreencastIdlePause(session);
          }
        } catch {
          session.screencastPaused = true;
        }
        break;
      }

      case "reset_viewport": {
        if (!session.viewportOverridden && session.overrideWidth === null && session.overrideHeight === null) {
          await this.ensureScreencastActive(session);
          break;
        }
        const version = ++session.viewportVersion;
        this.clearPendingPaint(session);
        session.captureInFlight = null;
        await cdp.send("Emulation.clearDeviceMetricsOverride").catch(() => {});
        const configuredVp = session.page.viewportSize?.();
        if (configuredVp && typeof session.page.setViewportSize === "function") {
          await session.page.setViewportSize(configuredVp).catch(() => {});
        }
        if (session.viewportVersion !== version || this.sessions.get(profileId) !== session) {
          return session.latestFrame;
        }
        session.viewportOverridden = false;
        session.overrideWidth = null;
        session.overrideHeight = null;
        session.overrideMobile = false;
        session.screencastPaused = true;
        this.clearScreencastIdleTimer(session);
        await cdp.send("Page.stopScreencast").catch(() => {});
        if (session.viewportVersion !== version || this.sessions.get(profileId) !== session) {
          return session.latestFrame;
        }
        try {
          await this.startCdpScreencast(cdp, session);
          if (
            session.viewportVersion === version &&
            this.sessions.get(session.profileId) === session &&
            !session.page.isClosed()
          ) {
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

      case "switch_page": {
        const openPages = this.listContextPages(session.page);
        const target = openPages[event.pageIndex];
        if (!target || target.isClosed()) {
          throw new HansonError("VALIDATION_ERROR", "Selected browser tab or popup is no longer open.");
        }
        if (target !== session.page) {
          await this.switchSessionPage(session, target);
        }
        break;
      }
    }

    if (motion && motionIsStale()) return null;
    // Leave the live cache intact for motion. Invalidating it on every move
    // bypasses both preset pacing and idle dedupe.
    if (!session.streamSubscribers) session.latestFrame = null;
    session.lastActivityAt = Date.now();

    if (event.type === "move" || event.type === "mouse_down") {
      return null;
    }
    const isRapidInput =
      event.type === "type" ||
      event.type === "key" ||
      event.type === "scroll" ||
      event.type === "mouse_up";
    const streaming = session.streamSubscribers > 0 && !session.screencastPaused;
    const needsSettle = !streaming || (!isRapidInput && event.type !== "click");
    const fallbackDelay = isRapidInput ? DEFAULT_FAST_INPUT_SETTLE_MS : DEFAULT_INPUT_SETTLE_MS;
    const settleMs = options?.settleMs ?? (needsSettle ? fallbackDelay : 0);
    if (settleMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, settleMs));
    }
    if (this.sessions.get(profileId) !== session || session.page.isClosed()) {
      return null;
    }
    const urlChanged = session.page.url() !== preInputUrl;
    const isInteractiveLiveEvent = isRapidInput || event.type === "click";
    const shouldProbeBarrier =
      urlChanged ||
      (!streaming && !isRapidInput) ||
      Date.now() - session.lastBarrierCheckedAt >= METADATA_PROBE_DEBOUNCE_MS;
    if (shouldProbeBarrier) {
      session.lastBarrier = await detectTakeoverBarrier(session.page);
      session.lastBarrierCheckedAt = Date.now();
    }
    // A live viewer already receives the compositor repaint over binary WS. Avoid serializing
    // every key/scroll/resize behind another screenshot and a duplicate 200+ KB HTTP JPEG.
    if (
      streaming &&
      (isRapidInput || event.type === "resize" || event.type === "reset_viewport") &&
      event.type !== "mouse_up" &&
      !urlChanged &&
      session.streamSubscribers &&
      session.latestFrame
    ) {
      return null;
    }
    // On a live WS stream, never block click/mouse_up behind a slow full-page base64 HTTP
    // screenshot—return only the lightweight focus/selection probe (~200 bytes) while the
    // 60 FPS WS stream + 200ms Retina settle delivers the pixels directly.
    if (streaming && (event.type === "click" || event.type === "mouse_up") && session.latestFrame && !urlChanged) {
      const activeInput = await inspectActiveInput(session.page);
      if (session.cdp !== cdp || this.sessions.get(profileId) !== session || !session.latestFrame) return null;
      session.latestFrame = { ...session.latestFrame, activeInput };
      return { ...session.latestFrame, base64: "", barrier: session.lastBarrier };
    }
    // If CDP screencast already delivered a fresh post-input frame during settle, return it directly
    // instead of blocking on a redundant full-frame Page.captureScreenshot call.
    const arrivedFrame = session.latestFrame;
    if (arrivedFrame && isInteractiveLiveEvent && !urlChanged && arrivedFrame !== preInputFrame) {
      return {
        ...arrivedFrame,
        mode: session.mode,
        suspendedAgents: session.mode === "control",
        barrier: session.lastBarrier,
      };
    }
    try {
      return await this.captureSnapshot(session, session.maxWidth, session.maxHeight, !isRapidInput || urlChanged);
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
    options?: { preserveExpired?: boolean; enforceOwnership?: boolean } & TakeoverOwnershipOptions,
  ): Promise<void> {
    const session = this.sessions.get(profileId);
    if (!session) {
      if (!options?.preserveExpired) {
        this.expiredProfiles.delete(profileId);
      }
      return;
    }
    if (options?.sessionId && !options.force && this.watcher(session, options)) {
      session.watchers = session.watchers.filter(w => w.sessionId !== options.sessionId);
      return;
    }
    if (
      options?.enforceOwnership ||
      options?.lockId !== undefined ||
      options?.sessionId !== undefined ||
      options?.operatorId !== undefined
    ) {
      this.assertSessionOwnership(
        session,
        options,
        "stop this takeover stream",
        session.mode === "control",
      );
    }
    if (options?.sessionId && !options.force && session.watchers.length) {
      if (session.mode === "control") this.setMode(profileId, "watch", options);
      const next = session.watchers.shift()!;
      session.ownerSessionId = next.sessionId;
      session.lockId = next.lockId;
      session.acquiredAt = next.startedAt;
      if (session.latestFrame) session.latestFrame.lockId = next.lockId;
      return;
    }
    if (!options?.preserveExpired) {
      this.expiredProfiles.delete(profileId);
    }
    this.sessions.delete(profileId);
    this.clearScreencastIdleTimer(session);
    this.clearStreamQuietWatchdog(session);
    this.clearPendingPaint(session);
    await this.releasePressedMouseButton(session);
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

  public async stopAll(): Promise<void> {
    const ids = Array.from(this.sessions.keys());
    await Promise.allSettled(ids.map((id) => this.stop(id)));
  }

  private async captureSnapshot(
    session: ActiveTakeoverSession,
    fallbackWidth: number,
    fallbackHeight: number,
    refreshMetadata = false,
    fanOut = true,
  ): Promise<TakeoverFrameSnapshot> {
    if (session.captureInFlight) {
      return session.captureInFlight;
    }
    const task = this.captureSnapshotUncached(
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

  private async captureSnapshotUncached(
    session: ActiveTakeoverSession,
    fallbackWidth: number,
    fallbackHeight: number,
    refreshMetadata: boolean,
    fanOut: boolean,
  ): Promise<TakeoverFrameSnapshot> {
    const boundCdp = session.cdp;
    const boundPageSwitchVersion = session.pageSwitchVersion;
    const viewportVersion = session.viewportVersion;
    const stale = () =>
      session.cdp !== boundCdp || session.pageSwitchVersion !== boundPageSwitchVersion ||
      session.viewportVersion !== viewportVersion || this.sessions.get(session.profileId) !== session;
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
        if (
          session.page.isClosed() ||
          stale()
        ) {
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
      this.collectOpenPages(session, refreshMetadata),
    ]);
    if (stale()) {
      if (session.latestFrame) return session.latestFrame;
      throw new HansonError("BROWSER_UNAVAILABLE", "Active stream changed during capture.");
    }
    session.lastKnownUrl = url;
    session.lastKnownTitle = title;
    // A newer compositor frame wins over a slow screenshot. Still return the
    // fresh editability probe to the operator who just tapped a field.
    if (session.latestFrame && session.latestFrame !== priorFrame) {
      return { ...session.latestFrame, activeInput, openPages, barrier: session.lastBarrier };
    }
    if (priorPending === session.pendingPaint) this.clearPendingPaint(session);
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
      agentAction: this.getFreshAgentAction(session),
      frameHash,
      frameRevision: session.frameRevision,
      publicKeyPem: session.publicKeyPem,
      lockId: session.lockId,
      lockExpiresAt: new Date(session.lastActivityAt + session.idleTimeoutMs).toISOString(),
      bandwidthProfile: session.bandwidthProfile,
      barrier: session.lastBarrier,
      activeInput,
      ...(openPages ? { openPages } : {}),
    };
    session.latestFrame = snapshot;
    if (fanOut && (
      priorFrame?.frameHash !== frameHash ||
      priorFrame.url !== url ||
      priorFrame.width !== snapshot.width ||
      priorFrame.height !== snapshot.height ||
      priorFrame.mode !== snapshot.mode ||
      priorFrame.bandwidthProfile !== snapshot.bandwidthProfile ||
      priorFrame.barrier?.barrierKind !== snapshot.barrier?.barrierKind ||
      priorFrame.agentAction?.ts !== snapshot.agentAction?.ts ||
      priorFrame.openPages !== openPages
    )) {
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
}

const MAX_STREAM_IMAGE_BYTES = 920 * 1024;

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
  const decodedBytes = snapshot.base64 && snapshot.base64.length <= Math.ceil(MAX_STREAM_IMAGE_BYTES / 3) * 4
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
          ...(rect && [rect.x, rect.y, rect.width, rect.height].every(n => Number.isFinite(n) && n >= 0 && n <= 1)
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
      ...(snapshot.frameHash ? { frameHash: snapshot.frameHash } : {}),
      ...(snapshot.frameRevision !== undefined ? { frameRevision: snapshot.frameRevision } : {}),
      // The shared stream never carries a controller credential.
      ...(snapshot.controlGeneration !== undefined ? { controlGeneration: snapshot.controlGeneration } : {}),
      ...(snapshot.lockExpiresAt ? { lockExpiresAt: snapshot.lockExpiresAt } : {}),
      ...(snapshot.bandwidthProfile ? { bandwidthProfile: snapshot.bandwidthProfile } : {}),
      ...(snapshot.barrier !== undefined ? { barrier: snapshot.barrier } : {}),
      ...(safeActiveInput !== undefined ? { activeInput: safeActiveInput } : {}),
      ...(safeOpenPages ? { openPages: safeOpenPages } : {}),
    },
    imageBytes,
  );
}
