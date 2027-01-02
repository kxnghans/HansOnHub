import type { Page } from "playwright-core";
import { mcpRequestSignal } from "../../core/recovery";
import { diagnosticPath, redactSensitiveValue } from "../../core/redaction";

export interface AgentVisualActionEvent {
  type: string;
  label: string;
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  ts: number;
  tabUrl?: string;
}

export interface OverlayBoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ShowOverlayActionInput {
  type: string;
  label: string;
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  box?: OverlayBoundingBox | null;
  blind?: boolean;
  scrollDirection?: "up" | "down" | "left" | "right" | "top" | "bottom";
  /** When true (e.g., quiet cursor re-plant after navigation), glide cursor without blocking dispatch. */
  skipArrivalWait?: boolean;
  /** Optional upper bound on arrival wait (e.g., brisk per-field gliding in multi-field `fill_form`). */
  maxArrivalWaitMs?: number;
}

export interface ShowOverlayOptions {
  /**
   * When true (operator actively watching or profile headed), await a short bounded glide pause
   * so viewers watch the cursor travel smoothly onto the target before the click/fill dispatches.
   */
  waitForArrival?: boolean;
}

export const AGENT_OVERLAY_HOST_ID = "__hh_agent_overlay__";
export const AGENT_OVERLAY_ATTR = "data-hansonhub-overlay";

const MAX_LABEL_CHARS = 56;
const MAX_URL_CHARS = 160;
const POINTER_ARRIVAL_ACTIONS = new Set([
  "click",
  "double_click",
  "right_click",
  "hover",
  "drag",
  "check",
  "uncheck",
  "fill",
  "fill_form",
  "select",
  "submit",
]);

/**
 * Strip query strings, fragments, and credentials from a page URL so telemetry and HUD
 * metadata carry ONLY canonical origin + pathname (never tokens or PII).
 */
export function sanitizeTelemetryTabUrl(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return undefined;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return undefined;
    }
    const cleanPath = parsed.pathname.length > 1 ? parsed.pathname.replace(/\/+$/, "") : parsed.pathname;
    const combined = `${parsed.origin}${diagnosticPath(cleanPath)}`;
    return combined.length > MAX_URL_CHARS ? `${combined.slice(0, MAX_URL_CHARS - 3)}...` : combined;
  } catch {
    return undefined;
  }
}

const ALLOWED_NAVIGATION_KEYS = new Set([
  "Enter",
  "Escape",
  "Tab",
  "Backspace",
  "Delete",
  "Space",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  "Insert",
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
]);
const ALLOWED_MODIFIER_KEYS = new Set(["Alt", "Control", "Meta", "Shift"]);
const ALLOWED_SCROLL_DIRECTIONS = new Set(["up", "down", "left", "right", "top", "bottom"]);

/** Return `key` ONLY if it is a safe non-character navigation/control key (or modifier combo of one). */
function sanitizeAllowlistedKeyLabel(rawKey: string | undefined): string {
  if (!rawKey) return "";
  const parts = rawKey
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0 || parts.length > 4) return "";
  const mainKey = parts[parts.length - 1]!;
  if (!ALLOWED_NAVIGATION_KEYS.has(mainKey)) return "";
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!ALLOWED_MODIFIER_KEYS.has(parts[i]!)) return "";
  }
  return parts.join("+");
}

/**
 * Build a strictly allowlisted, zero-PII action label for the visual overlay and Control Portal
 * Watch HUD. NEVER embeds arbitrary DOM text, typed values, character keys, passwords, or URL queries.
 */
export function buildSafeAgentActionLabel(params: {
  type: string;
  targetLabel?: string;
  fieldCount?: number;
  direction?: string;
  key?: string;
  redact?: boolean;
  blind?: boolean;
}): string {
  if (params.blind || params.redact) {
    return "Filling securely (blind)";
  }

  let raw: string;
  switch (params.type) {
    case "click":
      raw = "Clicking element";
      break;
    case "double_click":
      raw = "Double-clicking element";
      break;
    case "right_click":
      raw = "Right-clicking element";
      break;
    case "hover":
      raw = "Hovering element";
      break;
    case "drag":
      raw = "Dragging element";
      break;
    case "fill":
      raw = "Filling field";
      break;
    case "fill_form": {
      const count = Math.max(1, Math.min(30, Math.floor(params.fieldCount ?? 1)));
      raw = `Filling ${count} ${count === 1 ? "field" : "fields"}`;
      break;
    }
    case "select":
      raw = "Selecting option";
      break;
    case "check":
      raw = "Checking control";
      break;
    case "uncheck":
      raw = "Unchecking control";
      break;
    case "press": {
      const safeKey = sanitizeAllowlistedKeyLabel(params.key);
      raw = safeKey ? `Pressing ${safeKey}` : "Pressing key";
      break;
    }
    case "submit":
      raw = "Submitting form";
      break;
    case "scroll":
    case "wheel": {
      const dir = params.direction && ALLOWED_SCROLL_DIRECTIONS.has(params.direction) ? params.direction : "";
      raw = dir ? `Scrolling ${dir}` : "Scrolling page";
      break;
    }
    case "read_page":
      raw = "Reading page";
      break;
    case "wait":
      raw = "Waiting for page";
      break;
    case "dialog":
      raw = "Handling dialog";
      break;
    case "evaluate":
      raw = "Inspecting page state";
      break;
    case "navigate":
      raw = "Navigating";
      break;
    case "upload_file":
      raw = "Uploading staged file";
      break;
    case "capture_download":
      raw = "Capturing download";
      break;
    case "secret_fill":
    case "payment_fill":
      raw = "Filling securely (blind)";
      break;
    default:
      raw = "Working on page";
      break;
  }

  const scrubbed = redactSensitiveValue(raw).replace(/\s+/g, " ").trim();
  return scrubbed.length > MAX_LABEL_CHARS ? `${scrubbed.slice(0, MAX_LABEL_CHARS - 3)}...` : scrubbed;
}

/**
 * Construct a sanitized `AgentVisualActionEvent` payload safe for live Watch HUD streaming.
 */
export function createAgentVisualActionEvent(params: {
  type: string;
  label: string;
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  tabUrl?: string;
  ts?: number;
}): AgentVisualActionEvent {
  const safeLabel = redactSensitiveValue(params.label).replace(/\s+/g, " ").trim().slice(0, MAX_LABEL_CHARS);
  const tabUrl = sanitizeTelemetryTabUrl(params.tabUrl);
  return {
    type: params.type,
    label: safeLabel || "Working on page",
    ...(typeof params.x === "number" && Number.isFinite(params.x) ? { x: Math.round(params.x) } : {}),
    ...(typeof params.y === "number" && Number.isFinite(params.y) ? { y: Math.round(params.y) } : {}),
    ...(typeof params.toX === "number" && Number.isFinite(params.toX) ? { toX: Math.round(params.toX) } : {}),
    ...(typeof params.toY === "number" && Number.isFinite(params.toY) ? { toY: Math.round(params.toY) } : {}),
    ts: params.ts ?? Date.now(),
    ...(tabUrl ? { tabUrl } : {}),
  };
}

/**
 * Node-side per-page cursor trajectory memory so ZERO overlay references are ever exposed
 * on `window`/`globalThis`, while rapid consecutive actions smoothly pick up from the cursor's
 * live interpolated position instead of teleporting.
 */
interface CursorMotionState {
  fromX: number;
  fromY: number;
  x: number;
  y: number;
  startedAt: number;
  travelMs: number;
}
const lastCursorByPage = new WeakMap<Page, CursorMotionState>();

/** Estimate the cursor's live position mid-glide using an ease-out curve matching cubic-bezier(0.22, 1, 0.36, 1). */
function resolveLiveCursorOrigin(state: CursorMotionState | undefined, now: number): { x: number; y: number } | null {
  if (!state) return null;
  if (state.travelMs <= 0) return { x: state.x, y: state.y };
  const elapsed = now - state.startedAt;
  if (elapsed <= 0) return { x: state.fromX, y: state.fromY };
  if (elapsed >= state.travelMs) return { x: state.x, y: state.y };
  const t = elapsed / state.travelMs;
  const eased = 1 - Math.pow(1 - t, 3);
  return {
    x: Math.round(state.fromX + (state.x - state.fromX) * eased),
    y: Math.round(state.fromY + (state.y - state.fromY) * eased),
  };
}

/**
 * Cleanly remove the live agent overlay (for example when a human takes Control or ends Watch).
 */
export async function hideAgentVisualOverlay(page: Page): Promise<void> {
  if (!page) return;
  lastCursorByPage.delete(page);
  if (page.isClosed() || typeof page.evaluate !== "function") return;
  await page
    .evaluate((hostId: string) => {
      const existing = document.getElementById(hostId);
      if (existing) existing.remove();
      for (const el of Array.from(document.querySelectorAll('[data-hansonhub-overlay="1"]'))) {
        el.remove();
      }
    }, AGENT_OVERLAY_HOST_ID)
    .catch(() => {});
}

/**
 * Inject or refresh the sleek, zero-interference closed-Shadow-DOM live agent action overlay
 * when an operator is watching (profile running headed OR has an active Watch/Takeover stream).
 *
 * Design & Security Guarantees:
 * - Closed Shadow DOM + `data-hansonhub-overlay="1"` + `aria-hidden="true"` + `pointer-events: none`
 * - ZERO references stored on `window`, `globalThis`, or host elements (hostile page JS cannot reach the ShadowRoot)
 * - Zero `<style>` tags or `cssText` (strict `style-src 'self'` CSP compliance)
 * - Persistent smoothly gliding cursor (moves organically up/down/left/right and stays parked between actions
 *   instead of vanishing after clicks; only dims softly after 12s idle and clears after 45s or on human Control)
 * - Zero element bounding boxes: clean pulse animation right around the mouse tip on clicks/interactions,
 *   plus directional chevron cue beside the cursor tip on scrolls
 */
export async function showAgentVisualAction(
  page: Page,
  action: ShowOverlayActionInput,
  options?: ShowOverlayOptions,
): Promise<void> {
  if (!page || page.isClosed() || typeof page.evaluate !== "function") {
    return;
  }
  const box =
    action.box &&
    Number.isFinite(action.box.x) &&
    Number.isFinite(action.box.y) &&
    action.box.width > 0 &&
    action.box.height > 0
      ? {
          x: Math.round(action.box.x),
          y: Math.round(action.box.y),
          width: Math.round(action.box.width),
          height: Math.round(action.box.height),
        }
      : null;

  const targetX =
    typeof action.x === "number" && Number.isFinite(action.x)
      ? Math.round(action.x)
      : box
        ? Math.round(box.x + box.width / 2)
        : null;
  const targetY =
    typeof action.y === "number" && Number.isFinite(action.y)
      ? Math.round(action.y)
      : box
        ? Math.round(box.y + box.height / 2)
        : null;
  const toX = typeof action.toX === "number" && Number.isFinite(action.toX) ? Math.round(action.toX) : null;
  const toY = typeof action.toY === "number" && Number.isFinite(action.toY) ? Math.round(action.toY) : null;

  const now = Date.now();
  const prevCursor = resolveLiveCursorOrigin(lastCursorByPage.get(page), now);
  const scrollDirection =
    action.scrollDirection && ALLOWED_SCROLL_DIRECTIONS.has(action.scrollDirection)
      ? action.scrollDirection
      : null;

  const safePayload = {
    hostId: AGENT_OVERLAY_HOST_ID,
    attr: AGENT_OVERLAY_ATTR,
    type: action.type,
    label: redactSensitiveValue(action.label).slice(0, MAX_LABEL_CHARS),
    prevX: prevCursor?.x ?? null,
    prevY: prevCursor?.y ?? null,
    x: targetX,
    y: targetY,
    toX,
    toY,
    blind: action.blind === true,
    scrollDirection,
  };

  const result = await page
    .evaluate((p) => {
      const rootTarget = document.documentElement || document.body;
      if (!rootTarget) return null;

      // Replace only the persistent cursor host; ephemeral click pulses & scroll cues live in
      // self-removing sibling hosts so earlier ripples finish smoothly instead of snapping off.
      const stale = document.getElementById(p.hostId);
      if (stale) stale.remove();

      const vw = Math.max(320, window.innerWidth || 1280);
      const vh = Math.max(240, window.innerHeight || 800);
      const clamp = (val: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, val));

      // Resolve cursor coordinates cleanly even on non-coordinate actions (scroll, read_page, press, wait)
      // so the pointer never disappears between steps.
      let activeElCenter: { x: number; y: number } | null = null;
      if (p.x === null && p.y === null && (p.type === "press" || p.type === "fill" || p.type === "fill_form")) {
        const active = document.activeElement;
        if (active && active !== document.body && active !== document.documentElement) {
          const r = active.getBoundingClientRect();
          if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh && r.right > 0 && r.left < vw) {
            activeElCenter = {
              x: clamp(Math.round(r.left + r.width / 2), 16, vw - 16),
              y: clamp(Math.round(r.top + r.height / 2), 16, vh - 16),
            };
          }
        }
      }

      const defaultX = Math.round(vw * 0.5);
      const defaultY = Math.round(vh * 0.46);
      const startX =
        p.prevX !== null
          ? clamp(p.prevX, 12, vw - 12)
          : p.x !== null
            ? clamp(p.x, 12, vw - 12)
            : activeElCenter?.x ?? defaultX;
      const startY =
        p.prevY !== null
          ? clamp(p.prevY, 12, vh - 12)
          : p.y !== null
            ? clamp(p.y, 12, vh - 12)
            : activeElCenter?.y ?? defaultY;

      const isDrag = p.type === "drag" && p.x !== null && p.y !== null && p.toX !== null && p.toY !== null;
      const actionX =
        p.x !== null
          ? clamp(p.x, 12, vw - 12)
          : activeElCenter?.x ?? startX;
      const actionY =
        p.y !== null
          ? clamp(p.y, 12, vh - 12)
          : activeElCenter?.y ?? startY;
      const endX = isDrag ? clamp(p.toX!, 12, vw - 12) : actionX;
      const endY = isDrag ? clamp(p.toY!, 12, vh - 12) : actionY;

      // Use CSSOM properties + Web Animations API (zero <style> tags or cssText)
      // so pages enforcing strict `style-src 'self'` CSP log zero console violations.
      const createLayer = (id?: string) => {
        const el = document.createElement("div");
        if (id) el.id = id;
        el.setAttribute(p.attr, "1");
        el.setAttribute("aria-hidden", "true");
        Object.assign(el.style, {
          position: "fixed",
          inset: "0",
          width: "100vw",
          height: "100vh",
          pointerEvents: "none",
          zIndex: id ? "2147483647" : "2147483646",
          userSelect: "none",
          contain: "layout style",
          overflow: "hidden",
        });
        return { el, shadow: el.attachShadow({ mode: "closed" }) };
      };

      const { el: host, shadow } = createLayer(p.hostId);
      const svgNS = "http://www.w3.org/2000/svg";

      const animateSafe = (
        el: Element,
        keyframes: Keyframe[],
        opts: KeyframeAnimationOptions,
      ) => {
        if (typeof el.animate === "function") {
          return el.animate(keyframes, opts);
        }
        return null;
      };

      const dist = Math.hypot(actionX - startX, actionY - startY);
      const hasTravel = dist > 6;
      const travelMs = hasTravel ? Math.min(240, Math.max(110, Math.round(95 + dist * 0.22))) : 0;
      const dragMs = isDrag ? Math.min(360, Math.max(180, Math.round(160 + Math.hypot(endX - actionX, endY - actionY) * 0.28))) : 0;
      const arrivalDelayMs = travelMs;

      // Clean mouse-tip pulse animation (zero bounding boxes around elements).
      const isClickPulse =
        p.type === "click" ||
        p.type === "double_click" ||
        p.type === "right_click" ||
        p.type === "check" ||
        p.type === "uncheck" ||
        p.type === "submit";
      const isSoftTouchPulse =
        p.type === "fill" ||
        p.type === "fill_form" ||
        p.type === "select" ||
        p.type === "blind_fill" ||
        p.type === "secret_fill" ||
        p.type === "payment_fill";
      const isScrollAction = p.type === "scroll" || p.type === "wheel";
      const isReadAction = p.type === "read_page" || p.type === "evaluate";

      const hasFx =
        isDrag ||
        isClickPulse ||
        isSoftTouchPulse ||
        isReadAction ||
        (isScrollAction && Boolean(p.scrollDirection)) ||
        p.blind;
      let fxLayer: { el: HTMLDivElement; shadow: ShadowRoot } | null = null;
      let fxLifetimeMs = 0;
      if (hasFx) {
        // Cap simultaneous ephemeral FX layers so rapid bursts never accumulate stale nodes.
        const existingFx = document.querySelectorAll('[data-hansonhub-fx="1"]');
        if (existingFx.length >= 6) {
          existingFx[0]?.remove();
        }
        fxLayer = createLayer();
        fxLayer.el.setAttribute("data-hansonhub-fx", "1");
      }
      const fxShadow = fxLayer ? fxLayer.shadow : shadow;

      if (isDrag) {
        const beamSvg = document.createElementNS(svgNS, "svg");
        beamSvg.setAttribute("class", "hh-beam");
        Object.assign(beamSvg.style, {
          position: "fixed",
          inset: "0",
          width: "100%",
          height: "100%",
          pointerEvents: "none",
        });
        const beamLine = document.createElementNS(svgNS, "line");
        beamLine.setAttribute("stroke", "#10b981");
        beamLine.setAttribute("stroke-width", "2");
        beamLine.setAttribute("stroke-dasharray", "5 4");
        beamLine.setAttribute("stroke-linecap", "round");
        beamLine.setAttribute("x1", String(actionX));
        beamLine.setAttribute("y1", String(actionY));
        beamLine.setAttribute("x2", String(endX));
        beamLine.setAttribute("y2", String(endY));
        const beamStart = document.createElementNS(svgNS, "circle");
        beamStart.setAttribute("r", "3.5");
        beamStart.setAttribute("fill", "#10b981");
        beamStart.setAttribute("cx", String(actionX));
        beamStart.setAttribute("cy", String(actionY));
        const beamEnd = document.createElementNS(svgNS, "circle");
        beamEnd.setAttribute("r", "5");
        beamEnd.setAttribute("fill", "none");
        beamEnd.setAttribute("stroke", "#10b981");
        beamEnd.setAttribute("stroke-width", "1.8");
        beamEnd.setAttribute("cx", String(endX));
        beamEnd.setAttribute("cy", String(endY));
        beamSvg.append(beamLine, beamStart, beamEnd);
        const beamDur = arrivalDelayMs + dragMs + 480;
        fxLifetimeMs = Math.max(fxLifetimeMs, beamDur + 80);
        animateSafe(
          beamSvg,
          [{ opacity: 0 }, { opacity: 0.9, offset: 0.14 }, { opacity: 0.9, offset: 0.78 }, { opacity: 0 }],
          { duration: beamDur, easing: "ease", fill: "forwards" },
        );
        fxShadow.appendChild(beamSvg);
      }

      const isAmber = p.type === "right_click" || p.blind;
      const accentHex = isAmber ? "#f59e0b" : "#10b981";
      const accentWash = isAmber ? "rgba(245, 158, 11, 0.28)" : "rgba(16, 185, 129, 0.28)";

      const addTipPulse = (px: number, py: number, delayMs: number, scaleTo: number, durationMs: number, extraClass = "") => {
        const ring = document.createElement("div");
        ring.className = `hh-ripple${isAmber ? " right" : ""}${extraClass ? ` ${extraClass}` : ""}`;
        Object.assign(ring.style, {
          boxSizing: "border-box",
          position: "fixed",
          pointerEvents: "none",
          left: `${px}px`,
          top: `${py}px`,
          width: "14px",
          height: "14px",
          margin: "-7px 0 0 -7px",
          borderRadius: "999px",
          border: `2px solid ${accentHex}`,
          background: accentWash,
          boxShadow: `0 0 12px ${accentWash}`,
          opacity: "0",
        });
        fxLifetimeMs = Math.max(fxLifetimeMs, delayMs + durationMs + 80);
        animateSafe(
          ring,
          [
            { opacity: 0.96, transform: "scale(0.32)" },
            { opacity: 0.65, transform: `scale(${(scaleTo * 0.56).toFixed(2)})`, offset: 0.34 },
            { opacity: 0, transform: `scale(${scaleTo.toFixed(2)})` },
          ],
          { duration: durationMs, delay: delayMs, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" },
        );
        fxShadow.appendChild(ring);
      };

      if (isClickPulse) {
        addTipPulse(actionX, actionY, arrivalDelayMs, 2.55, 440);
        // Subtle second concentric wave so click impact reads cleanly at both desktop and 320px mobile.
        addTipPulse(actionX, actionY, arrivalDelayMs + 75, 3.05, 500, "ring-halo");
        if (p.type === "double_click") {
          addTipPulse(actionX, actionY, arrivalDelayMs + 140, 2.8, 460, "ring-2");
        }
      } else if (isSoftTouchPulse) {
        addTipPulse(actionX, actionY, arrivalDelayMs, 2.05, 380);
      } else if (isReadAction) {
        addTipPulse(actionX, actionY, 0, 1.8, 480);
      }

      // Directional chevron cue right beside the cursor tip when scrolling so viewers
      // immediately see scroll direction (up/down/left/right) instead of losing track.
      if (isScrollAction && p.scrollDirection) {
        const dir = p.scrollDirection === "top" ? "up" : p.scrollDirection === "bottom" ? "down" : p.scrollDirection;
        const dx = dir === "left" ? -14 : dir === "right" ? 14 : 0;
        const dy = dir === "up" ? -14 : dir === "down" ? 14 : 0;
        const cue = document.createElement("div");
        cue.className = "hh-scroll-cue";
        const cueLeft = clamp(actionX + 18, 12, Math.max(12, vw - 44));
        const cueTop = clamp(actionY + 14, 12, Math.max(12, vh - 44));
        Object.assign(cue.style, {
          position: "fixed",
          pointerEvents: "none",
          left: `${cueLeft}px`,
          top: `${cueTop}px`,
          width: "22px",
          height: "22px",
          borderRadius: "999px",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "rgba(14, 16, 20, 0.78)",
          border: "1px solid rgba(255, 255, 255, 0.18)",
          boxShadow: "0 4px 12px rgba(0, 0, 0, 0.28)",
          opacity: "0",
        });
        const chevron = document.createElementNS(svgNS, "svg");
        chevron.setAttribute("viewBox", "0 0 16 16");
        chevron.setAttribute("width", "12");
        chevron.setAttribute("height", "12");
        const path = document.createElementNS(svgNS, "path");
        const d =
          dir === "up"
            ? "M4 10L8 6L12 10"
            : dir === "down"
              ? "M4 6L8 10L12 6"
              : dir === "left"
                ? "M10 4L6 8L10 12"
                : "M6 4L10 8L6 12";
        path.setAttribute("d", d);
        path.setAttribute("fill", "none");
        path.setAttribute("stroke", "#10b981");
        path.setAttribute("stroke-width", "2");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");
        chevron.appendChild(path);
        cue.appendChild(chevron);
        fxLifetimeMs = Math.max(fxLifetimeMs, 640);
        animateSafe(
          cue,
          [
            { opacity: 0, transform: "translate3d(0, 0, 0) scale(0.85)" },
            { opacity: 0.95, transform: `translate3d(${Math.round(dx * 0.55)}px, ${Math.round(dy * 0.55)}px, 0) scale(1)`, offset: 0.28 },
            { opacity: 0.9, transform: `translate3d(${dx}px, ${dy}px, 0) scale(1)`, offset: 0.72 },
            { opacity: 0, transform: `translate3d(${Math.round(dx * 1.25)}px, ${Math.round(dy * 1.25)}px, 0) scale(0.9)` },
          ],
          { duration: 560, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
        );
        fxShadow.appendChild(cue);
      }

      // Persistent, smoothly gliding agent cursor (never vanishes right after a click).
      const cursor = document.createElement("div");
      cursor.className = "hh-cursor";
      Object.assign(cursor.style, {
        boxSizing: "border-box",
        position: "fixed",
        pointerEvents: "none",
        top: "0",
        left: "0",
        width: "24px",
        height: "24px",
        margin: "-3px 0 0 -4px",
        willChange: "transform, opacity",
        transform: `translate3d(${endX}px, ${endY}px, 0)`,
        filter: "drop-shadow(0 2px 6px rgba(0, 0, 0, 0.38))",
      });
      const cursorSvg = document.createElementNS(svgNS, "svg");
      cursorSvg.setAttribute("viewBox", "0 0 24 24");
      cursorSvg.setAttribute("width", "22");
      cursorSvg.setAttribute("height", "22");
      const ptr = document.createElementNS(svgNS, "path");
      ptr.setAttribute("d", "M4 3L19 11.2L12.1 13.1L9.6 20L4 3Z");
      ptr.setAttribute("fill", "#111318");
      ptr.setAttribute("stroke", "#ffffff");
      ptr.setAttribute("stroke-width", "1.6");
      ptr.setAttribute("stroke-linejoin", "round");
      const accentTip = document.createElementNS(svgNS, "circle");
      accentTip.setAttribute("cx", "4.5");
      accentTip.setAttribute("cy", "3.5");
      accentTip.setAttribute("r", "2.2");
      accentTip.setAttribute("fill", accentHex);
      cursorSvg.append(ptr, accentTip);
      cursor.appendChild(cursorSvg);

      // Build smooth curved trajectory keyframes across up/down/left/right moves.
      if (isDrag) {
        const dragFrames: Keyframe[] = [
          { transform: `translate3d(${startX}px, ${startY}px, 0) scale(1)` },
          { transform: `translate3d(${actionX}px, ${actionY}px, 0) scale(0.9)`, offset: Math.max(0.1, travelMs / Math.max(1, travelMs + dragMs)) },
          { transform: `translate3d(${endX}px, ${endY}px, 0) scale(0.92)`, offset: 0.92 },
          { transform: `translate3d(${endX}px, ${endY}px, 0) scale(1)` },
        ];
        animateSafe(cursor, dragFrames, {
          duration: Math.max(240, travelMs + dragMs),
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          fill: "forwards",
        });
      } else if (hasTravel) {
        const moveFrames: Keyframe[] = [];
        const steps = dist > 90 ? 4 : 2;
        // Subtle organic curve midpoint for long diagonal moves so motion reads naturally.
        const midX = (startX + endX) / 2;
        const midY = (startY + endY) / 2;
        const perpScale = dist > 90 ? Math.min(18, dist * 0.06) : 0;
        const normX = -(endY - startY) / Math.max(1, dist);
        const normY = (endX - startX) / Math.max(1, dist);
        const ctrlX = clamp(midX + normX * perpScale, 12, vw - 12);
        const ctrlY = clamp(midY + normY * perpScale, 12, vh - 12);
        for (let i = 0; i <= steps; i += 1) {
          const t = i / steps;
          const inv = 1 - t;
          const xPos = Math.round(inv * inv * startX + 2 * inv * t * ctrlX + t * t * endX);
          const yPos = Math.round(inv * inv * startY + 2 * inv * t * ctrlY + t * t * endY);
          moveFrames.push({ transform: `translate3d(${xPos}px, ${yPos}px, 0) scale(1)` });
        }
        animateSafe(cursor, moveFrames, {
          duration: travelMs,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          fill: "forwards",
        });
      } else if (isScrollAction && p.scrollDirection) {
        const dir = p.scrollDirection === "top" ? "up" : p.scrollDirection === "bottom" ? "down" : p.scrollDirection;
        const nudgeX = dir === "left" ? -16 : dir === "right" ? 16 : 0;
        const nudgeY = dir === "up" ? -16 : dir === "down" ? 16 : 0;
        animateSafe(
          cursor,
          [
            { transform: `translate3d(${endX}px, ${endY}px, 0)` },
            { transform: `translate3d(${clamp(endX + nudgeX, 12, vw - 12)}px, ${clamp(endY + nudgeY, 12, vh - 12)}px, 0)`, offset: 0.45 },
            { transform: `translate3d(${endX}px, ${endY}px, 0)` },
          ],
          { duration: 360, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
        );
      }

      // Subtle press-dip at the mouse tip when clicking/checking/submitting.
      if (isClickPulse || isSoftTouchPulse) {
        animateSafe(
          cursorSvg,
          [
            { transform: "scale(1)" },
            { transform: "scale(0.82)", offset: 0.45 },
            { transform: "scale(1)" },
          ],
          { duration: 170, delay: arrivalDelayMs, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
        );
      }

      // Persistent visibility: stay crisp at full opacity while active, gently dim only after 12s idle,
      // and fade cleanly after 45s of total inactivity (replaced immediately by the next action).
      animateSafe(
        cursor,
        [
          { opacity: 1 },
          { opacity: 1, offset: 0.27 },
          { opacity: 0.48, offset: 0.32 },
          { opacity: 0.48, offset: 0.94 },
          { opacity: 0 },
        ],
        { duration: 45_000, easing: "linear", fill: "forwards" },
      );
      shadow.appendChild(cursor);

      // Only show an in-page status pill during blind secret/payment fills where typing is intentionally hidden;
      // for routine clicks/scrolls/fills, the persistent cursor, tip pulse, and smooth scroll tell the story visually.
      if (p.blind) {
        const pill = document.createElement("div");
        pill.className = "hh-pill";
        Object.assign(pill.style, {
          boxSizing: "border-box",
          position: "fixed",
          pointerEvents: "none",
          left: "50%",
          bottom: "18px",
          display: "inline-flex",
          alignItems: "center",
          gap: "8px",
          maxWidth: "min(86vw, 360px)",
          padding: "7px 13px",
          borderRadius: "999px",
          background: "rgba(14, 16, 20, 0.88)",
          color: "#f4f5f7",
          border: "1px solid rgba(255, 255, 255, 0.14)",
          boxShadow: "0 8px 24px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.08)",
          backdropFilter: "blur(10px)",
          fontFamily: '-apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif',
          fontSize: "12px",
          fontWeight: "500",
          lineHeight: "1.2",
          letterSpacing: "-0.01em",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        });
        const pillDot = document.createElement("span");
        pillDot.className = "hh-dot blind";
        Object.assign(pillDot.style, {
          width: "7px",
          height: "7px",
          borderRadius: "999px",
          flex: "0 0 auto",
          background: accentHex,
          boxShadow: "0 0 8px rgba(245, 158, 11, 0.8)",
        });
        const pillText = document.createElement("span");
        pillText.className = "hh-text";
        Object.assign(pillText.style, {
          overflow: "hidden",
          textOverflow: "ellipsis",
        });
        pillText.textContent = p.label;
        pill.append(pillDot, pillText);
        fxLifetimeMs = Math.max(fxLifetimeMs, 2480);
        animateSafe(
          pill,
          [
            { opacity: 0, transform: "translate3d(-50%, 8px, 0)" },
            { opacity: 1, transform: "translate3d(-50%, 0, 0)", offset: 0.1 },
            { opacity: 1, transform: "translate3d(-50%, 0, 0)", offset: 0.86 },
            { opacity: 0, transform: "translate3d(-50%, 4px, 0)" },
          ],
          { duration: 2400, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
        );
        fxShadow.appendChild(pill);
      }

      if (fxLayer) {
        const fxHost = fxLayer.el;
        rootTarget.appendChild(fxHost);
        window.setTimeout(() => {
          if (fxHost.isConnected) fxHost.remove();
        }, Math.max(400, fxLifetimeMs));
      }
      rootTarget.appendChild(host);
      window.setTimeout(() => {
        if (host.isConnected) host.remove();
      }, 45_500);

      return { startX, startY, endX, endY, travelMs, isClickPulse, isSoftTouchPulse };
    }, safePayload)
    .catch(() => null);

  const startedAt = Date.now();
  if (result && typeof result.endX === "number" && typeof result.endY === "number") {
    lastCursorByPage.set(page, {
      fromX: typeof result.startX === "number" ? result.startX : result.endX,
      fromY: typeof result.startY === "number" ? result.startY : result.endY,
      x: result.endX,
      y: result.endY,
      startedAt,
      travelMs: typeof result.travelMs === "number" ? result.travelMs : 0,
    });
  } else if (action.type === "drag" && toX !== null && toY !== null) {
    lastCursorByPage.set(page, {
      fromX: prevCursor?.x ?? toX,
      fromY: prevCursor?.y ?? toY,
      x: toX,
      y: toY,
      startedAt,
      travelMs: 0,
    });
  } else if (targetX !== null && targetY !== null) {
    lastCursorByPage.set(page, {
      fromX: prevCursor?.x ?? targetX,
      fromY: prevCursor?.y ?? targetY,
      x: targetX,
      y: targetY,
      startedAt,
      travelMs: 0,
    });
  }

  // When an operator is actively watching, pause briefly so the cursor completes its visible
  // glide AND paints the initial tip-pulse frames before Playwright clicks or navigates away.
  if (
    options?.waitForArrival === true &&
    action.skipArrivalWait !== true &&
    POINTER_ARRIVAL_ACTIONS.has(action.type) &&
    result &&
    typeof result.travelMs === "number"
  ) {
    const pulseBeatMs = result.isClickPulse ? 85 : result.isSoftTouchPulse ? 40 : 0;
    const rawWait = result.travelMs + pulseBeatMs;
    const capMs = typeof action.maxArrivalWaitMs === "number" ? Math.max(0, action.maxArrivalWaitMs) : 340;
    const waitMs = Math.min(rawWait, capMs);
    const signal = mcpRequestSignal.getStore();
    if (waitMs > 0 && !signal?.aborted) {
      await new Promise<void>((resolve) => {
        const onAbort = () => {
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener("abort", onAbort);
          resolve();
        }, waitMs);
        signal?.addEventListener("abort", onAbort, { once: true });
      });
    }
  }
}

/**
 * Temporarily hide the live agent visual overlay before capturing a screenshot so MCP
 * screenshots show clean page pixels with zero overlay cursor or status pill artifacts.
 */
export async function withOverlayHiddenForScreenshot<T>(
  page: Page,
  captureFn: () => Promise<T>,
): Promise<T> {
  if (!page || page.isClosed() || typeof page.evaluate !== "function") {
    return captureFn();
  }
  const hidOverlay = await page
    .evaluate((hostId: string) => {
      const nodes = new Set<HTMLElement>();
      const primary = document.getElementById(hostId);
      if (primary instanceof HTMLElement) nodes.add(primary);
      for (const node of Array.from(document.querySelectorAll('[data-hansonhub-overlay="1"]'))) {
        if (node instanceof HTMLElement) nodes.add(node);
      }
      if (nodes.size === 0) return false;
      for (const el of nodes) {
        const prev = el.style.display;
        el.setAttribute("data-hh-prev-display", prev);
        el.style.display = "none";
      }
      return true;
    }, AGENT_OVERLAY_HOST_ID)
    .catch(() => false);

  try {
    return await captureFn();
  } finally {
    if (hidOverlay && !page.isClosed()) {
      await page
        .evaluate((hostId: string) => {
          const nodes = new Set<HTMLElement>();
          const primary = document.getElementById(hostId);
          if (primary instanceof HTMLElement) nodes.add(primary);
          for (const node of Array.from(document.querySelectorAll('[data-hansonhub-overlay="1"]'))) {
            if (node instanceof HTMLElement) nodes.add(node);
          }
          for (const el of nodes) {
            const prev = el.getAttribute("data-hh-prev-display") ?? "";
            el.style.display = prev;
            el.removeAttribute("data-hh-prev-display");
          }
        }, AGENT_OVERLAY_HOST_ID)
        .catch(() => {});
    }
  }
}
