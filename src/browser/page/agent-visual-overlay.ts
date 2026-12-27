import type { Page } from "playwright-core";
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
}

export const AGENT_OVERLAY_HOST_ID = "__hh_agent_overlay__";
export const AGENT_OVERLAY_ATTR = "data-hansonhub-overlay";

const MAX_LABEL_CHARS = 56;
const MAX_URL_CHARS = 160;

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
const ALLOWED_SCROLL_DIRECTIONS = new Set(["up", "down", "top", "bottom"]);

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

/** Node-side per-page cursor memory so ZERO overlay references are ever exposed on `window`/`globalThis`. */
const lastCursorByPage = new WeakMap<Page, { x: number; y: number }>();

/**
 * Inject or refresh the sleek, zero-interference closed-Shadow-DOM live agent action overlay
 * when an operator is watching (profile running headed OR has an active Watch/Takeover stream).
 *
 * Guarantees:
 * - Closed Shadow DOM + `data-hansonhub-overlay="1"` + `aria-hidden="true"` + `pointer-events: none`
 * - ZERO references stored on `window`, `globalThis`, or host elements (hostile page JS cannot reach the ShadowRoot)
 * - Zero interference with page clicks, form inputs, `read_page`, `ariaSnapshot`, or `snapshotRefs`
 * - Zero secret or PII leakage (status pill shows only allowlisted verb labels or `"Filling securely (blind)"`)
 * - Automatically fades out and detaches cleanly via pure CSS animation when idle
 */
export async function showAgentVisualAction(
  page: Page,
  action: ShowOverlayActionInput,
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

  const prevCursor = lastCursorByPage.get(page) ?? null;
  if (action.type === "drag" && toX !== null && toY !== null) {
    lastCursorByPage.set(page, { x: toX, y: toY });
  } else if (targetX !== null && targetY !== null) {
    lastCursorByPage.set(page, { x: targetX, y: targetY });
  }

  const safePayload = {
    hostId: AGENT_OVERLAY_HOST_ID,
    attr: AGENT_OVERLAY_ATTR,
    type: action.type,
    label: redactSensitiveValue(action.label).slice(0, MAX_LABEL_CHARS),
    prevX: prevCursor?.x ?? targetX,
    prevY: prevCursor?.y ?? targetY,
    x: targetX,
    y: targetY,
    toX,
    toY,
    box,
    blind: action.blind === true,
  };

  await page
    .evaluate((p) => {
      const rootTarget = document.documentElement || document.body;
      if (!rootTarget) return;

      const stale = document.getElementById(p.hostId);
      if (stale) stale.remove();

      const host = document.createElement("div");
      host.id = p.hostId;
      host.setAttribute(p.attr, "1");
      host.setAttribute("aria-hidden", "true");
      host.style.cssText =
        "position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483647;user-select:none;contain:layout style;overflow:hidden;";

      const shadow = host.attachShadow({ mode: "closed" });
      const hasCoords = p.x !== null && p.y !== null;
      const isDrag = p.type === "drag" && hasCoords && p.toX !== null && p.toY !== null;
      const startX = p.prevX ?? p.x ?? -40;
      const startY = p.prevY ?? p.y ?? -40;
      const endX = isDrag ? p.toX! : (p.x ?? -40);
      const endY = isDrag ? p.toY! : (p.y ?? -40);

      const style = document.createElement("style");
      style.textContent = `
        *, *::before, *::after { box-sizing: border-box; pointer-events: none; }
        .hh-cursor {
          position: fixed;
          top: 0;
          left: 0;
          width: 24px;
          height: 24px;
          margin: -2px 0 0 -2px;
          will-change: transform, opacity;
          filter: drop-shadow(0 2px 6px rgba(0, 0, 0, 0.38));
          animation: hh-cursor-life 2400ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes hh-cursor-life {
          0% { opacity: 0.95; transform: translate3d(${startX}px, ${startY}px, 0); }
          ${isDrag ? `12% { opacity: 1; transform: translate3d(${p.x}px, ${p.y}px, 0); } 36% { opacity: 1; transform: translate3d(${endX}px, ${endY}px, 0); }` : `14% { opacity: 1; transform: translate3d(${endX}px, ${endY}px, 0); }`}
          86% { opacity: 1; transform: translate3d(${endX}px, ${endY}px, 0); }
          100% { opacity: 0; transform: translate3d(${endX}px, ${endY}px, 0); }
        }
        .hh-ripple {
          position: fixed;
          width: 14px;
          height: 14px;
          margin: -7px 0 0 -7px;
          border-radius: 999px;
          border: 2px solid #10b981;
          background: rgba(16, 185, 129, 0.16);
          opacity: 0;
          animation: hh-ripple-out 540ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
        }
        .hh-ripple.right {
          border-color: #f59e0b;
          background: rgba(245, 158, 11, 0.16);
        }
        .hh-ripple.ring-2 { animation-delay: 110ms; }
        @keyframes hh-ripple-out {
          0% { opacity: 0.92; transform: scale(0.4); }
          100% { opacity: 0; transform: scale(3.1); }
        }
        .hh-highlight {
          position: fixed;
          border-radius: 7px;
          border: 1.5px solid rgba(16, 185, 129, 0.85);
          background: rgba(16, 185, 129, 0.08);
          box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.14);
          animation: hh-fade-short 760ms ease forwards;
        }
        .hh-highlight.blind {
          border-color: rgba(245, 158, 11, 0.88);
          background: rgba(245, 158, 11, 0.08);
          box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.14);
        }
        @keyframes hh-fade-short {
          0% { opacity: 0; }
          15% { opacity: 1; }
          75% { opacity: 1; }
          100% { opacity: 0; }
        }
        .hh-beam {
          position: fixed;
          inset: 0;
          width: 100%;
          height: 100%;
          animation: hh-fade-short 920ms ease forwards;
        }
        .hh-pill {
          position: fixed;
          left: 50%;
          bottom: 18px;
          display: inline-flex;
          align-items: center;
          gap: 8px;
          max-width: min(86vw, 360px);
          padding: 7px 13px;
          border-radius: 999px;
          background: rgba(14, 16, 20, 0.88);
          color: #f4f5f7;
          border: 1px solid rgba(255, 255, 255, 0.14);
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.08);
          backdrop-filter: blur(10px);
          -webkit-backdrop-filter: blur(10px);
          font: 500 12px/1.2 -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif;
          letter-spacing: -0.01em;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
          animation: hh-pill-life 2400ms cubic-bezier(0.22, 1, 0.36, 1) forwards;
        }
        @keyframes hh-pill-life {
          0% { opacity: 0; transform: translate3d(-50%, 8px, 0); }
          10% { opacity: 1; transform: translate3d(-50%, 0, 0); }
          88% { opacity: 1; transform: translate3d(-50%, 0, 0); }
          100% { opacity: 0; transform: translate3d(-50%, 4px, 0); }
        }
        .hh-dot {
          width: 7px;
          height: 7px;
          border-radius: 999px;
          flex: 0 0 auto;
          background: #10b981;
          box-shadow: 0 0 8px rgba(16, 185, 129, 0.8);
        }
        .hh-dot.blind {
          background: #f59e0b;
          box-shadow: 0 0 8px rgba(245, 158, 11, 0.8);
        }
        .hh-text {
          overflow: hidden;
          text-overflow: ellipsis;
        }
      `;
      shadow.appendChild(style);

      if (p.box) {
        const highlight = document.createElement("div");
        highlight.className = p.blind ? "hh-highlight blind" : "hh-highlight";
        highlight.style.left = `${Math.max(0, p.box.x - 3)}px`;
        highlight.style.top = `${Math.max(0, p.box.y - 3)}px`;
        highlight.style.width = `${p.box.width + 6}px`;
        highlight.style.height = `${p.box.height + 6}px`;
        shadow.appendChild(highlight);
      }

      const svgNS = "http://www.w3.org/2000/svg";
      if (isDrag) {
        const beamSvg = document.createElementNS(svgNS, "svg");
        beamSvg.setAttribute("class", "hh-beam");
        const beamLine = document.createElementNS(svgNS, "line");
        beamLine.setAttribute("stroke", "#10b981");
        beamLine.setAttribute("stroke-width", "2.2");
        beamLine.setAttribute("stroke-dasharray", "6 4");
        beamLine.setAttribute("stroke-linecap", "round");
        beamLine.setAttribute("x1", String(p.x));
        beamLine.setAttribute("y1", String(p.y));
        beamLine.setAttribute("x2", String(p.toX));
        beamLine.setAttribute("y2", String(p.toY));
        const beamStart = document.createElementNS(svgNS, "circle");
        beamStart.setAttribute("r", "4");
        beamStart.setAttribute("fill", "#10b981");
        beamStart.setAttribute("cx", String(p.x));
        beamStart.setAttribute("cy", String(p.y));
        const beamEnd = document.createElementNS(svgNS, "circle");
        beamEnd.setAttribute("r", "5.5");
        beamEnd.setAttribute("fill", "none");
        beamEnd.setAttribute("stroke", "#10b981");
        beamEnd.setAttribute("stroke-width", "2");
        beamEnd.setAttribute("cx", String(p.toX));
        beamEnd.setAttribute("cy", String(p.toY));
        beamSvg.append(beamLine, beamStart, beamEnd);
        shadow.appendChild(beamSvg);
      }

      if (
        hasCoords &&
        (p.type === "click" ||
          p.type === "double_click" ||
          p.type === "right_click" ||
          p.type === "check" ||
          p.type === "uncheck")
      ) {
        const addRipple = (extraClass = "") => {
          const el = document.createElement("div");
          el.className = `hh-ripple${p.type === "right_click" ? " right" : ""}${extraClass ? ` ${extraClass}` : ""}`;
          el.style.left = `${p.x}px`;
          el.style.top = `${p.y}px`;
          shadow.appendChild(el);
        };
        addRipple();
        if (p.type === "double_click") {
          addRipple("ring-2");
        }
      }

      if (hasCoords) {
        const cursor = document.createElement("div");
        cursor.className = "hh-cursor";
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
        accentTip.setAttribute("fill", "#10b981");
        cursorSvg.append(ptr, accentTip);
        cursor.appendChild(cursorSvg);
        shadow.appendChild(cursor);
      }

      const pill = document.createElement("div");
      pill.className = "hh-pill";
      const pillDot = document.createElement("span");
      pillDot.className = p.blind ? "hh-dot blind" : "hh-dot";
      const pillText = document.createElement("span");
      pillText.className = "hh-text";
      pillText.textContent = p.label;
      pill.append(pillDot, pillText);
      shadow.appendChild(pill);

      rootTarget.appendChild(host);
      // Detach host cleanly once CSS fade-out finishes without holding any global reference.
      window.setTimeout(() => {
        if (host.isConnected) host.remove();
      }, 2500);
    }, safePayload)
    .catch(() => {
      // Visual overlay is strictly best-effort and must never interfere with browser operations.
    });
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
      const el = document.getElementById(hostId);
      if (!el || !(el instanceof HTMLElement)) return false;
      const prev = el.style.display;
      el.setAttribute("data-hh-prev-display", prev);
      el.style.display = "none";
      return true;
    }, AGENT_OVERLAY_HOST_ID)
    .catch(() => false);

  try {
    return await captureFn();
  } finally {
    if (hidOverlay && !page.isClosed()) {
      await page
        .evaluate((hostId: string) => {
          const el = document.getElementById(hostId);
          if (!el || !(el instanceof HTMLElement)) return;
          const prev = el.getAttribute("data-hh-prev-display") ?? "";
          el.style.display = prev;
          el.removeAttribute("data-hh-prev-display");
        }, AGENT_OVERLAY_HOST_ID)
        .catch(() => {});
    }
  }
}
