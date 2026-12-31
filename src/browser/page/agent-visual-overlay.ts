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

      // Use CSSOM properties + Web Animations API (zero <style> tags or cssText)
      // so pages enforcing strict `style-src 'self'` CSP log zero console violations.
      const host = document.createElement("div");
      host.id = p.hostId;
      host.setAttribute(p.attr, "1");
      host.setAttribute("aria-hidden", "true");
      Object.assign(host.style, {
        position: "fixed",
        inset: "0",
        width: "100vw",
        height: "100vh",
        pointerEvents: "none",
        zIndex: "2147483647",
        userSelect: "none",
        contain: "layout style",
        overflow: "hidden",
      });

      const shadow = host.attachShadow({ mode: "closed" });
      const hasCoords = p.x !== null && p.y !== null;
      const isDrag = p.type === "drag" && hasCoords && p.toX !== null && p.toY !== null;
      const startX = p.prevX ?? p.x ?? -40;
      const startY = p.prevY ?? p.y ?? -40;
      const endX = isDrag ? p.toX! : (p.x ?? -40);
      const endY = isDrag ? p.toY! : (p.y ?? -40);

      const animateSafe = (
        el: Element,
        keyframes: Keyframe[],
        options: KeyframeAnimationOptions,
      ) => {
        if (typeof el.animate === "function") {
          el.animate(keyframes, options);
        }
      };

      const hasTravel = hasCoords && (Math.abs(endX - startX) > 6 || Math.abs(endY - startY) > 6);
      const arrivalDelayMs = hasTravel ? 140 : 0;

      if (p.box) {
        const highlight = document.createElement("div");
        highlight.className = p.blind ? "hh-highlight blind" : "hh-highlight";
        Object.assign(highlight.style, {
          boxSizing: "border-box",
          position: "fixed",
          pointerEvents: "none",
          left: `${p.box.x - 3}px`,
          top: `${p.box.y - 3}px`,
          width: `${p.box.width + 6}px`,
          height: `${p.box.height + 6}px`,
          borderRadius: "7px",
          border: p.blind ? "1.5px solid rgba(245, 158, 11, 0.88)" : "1.5px solid rgba(16, 185, 129, 0.85)",
          background: p.blind ? "rgba(245, 158, 11, 0.08)" : "rgba(16, 185, 129, 0.08)",
          boxShadow: p.blind ? "0 0 0 3px rgba(245, 158, 11, 0.14)" : "0 0 0 3px rgba(16, 185, 129, 0.14)",
          opacity: "0",
        });
        animateSafe(
          highlight,
          [{ opacity: 0 }, { opacity: 1, offset: 0.14 }, { opacity: 1, offset: 0.78 }, { opacity: 0 }],
          { duration: 760, delay: Math.max(0, arrivalDelayMs - 30), easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" },
        );
        shadow.appendChild(highlight);
      }

      const svgNS = "http://www.w3.org/2000/svg";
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
        animateSafe(
          beamSvg,
          [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.75 }, { opacity: 0 }],
          { duration: 920, easing: "ease", fill: "forwards" },
        );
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
        const addRipple = (delayMs = 0, extraClass = "") => {
          const el = document.createElement("div");
          const isRight = p.type === "right_click";
          el.className = `hh-ripple${isRight ? " right" : ""}${extraClass ? ` ${extraClass}` : ""}`;
          Object.assign(el.style, {
            boxSizing: "border-box",
            position: "fixed",
            pointerEvents: "none",
            left: `${p.x}px`,
            top: `${p.y}px`,
            width: "14px",
            height: "14px",
            margin: "-7px 0 0 -7px",
            borderRadius: "999px",
            border: isRight ? "2px solid #f59e0b" : "2px solid #10b981",
            background: isRight ? "rgba(245, 158, 11, 0.16)" : "rgba(16, 185, 129, 0.16)",
            opacity: "0",
          });
          animateSafe(
            el,
            [
              { opacity: 0.92, transform: "scale(0.4)" },
              { opacity: 0, transform: "scale(3.1)" },
            ],
            { duration: 540, delay: delayMs, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" },
          );
          shadow.appendChild(el);
        };
        addRipple(arrivalDelayMs);
        if (p.type === "double_click") {
          addRipple(arrivalDelayMs + 110, "ring-2");
        }
      }

      if (hasCoords) {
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
        accentTip.setAttribute("fill", "#10b981");
        cursorSvg.append(ptr, accentTip);
        cursor.appendChild(cursorSvg);
        const cursorFrames: Keyframe[] = isDrag
          ? [
              { opacity: 0.95, transform: `translate3d(${startX}px, ${startY}px, 0)` },
              { opacity: 1, transform: `translate3d(${p.x}px, ${p.y}px, 0)`, offset: 0.08 },
              { opacity: 1, transform: `translate3d(${endX}px, ${endY}px, 0)`, offset: 0.34 },
              { opacity: 1, transform: `translate3d(${endX}px, ${endY}px, 0)`, offset: 0.86 },
              { opacity: 0, transform: `translate3d(${endX}px, ${endY}px, 0)` },
            ]
          : [
              { opacity: 0.95, transform: `translate3d(${startX}px, ${startY}px, 0)` },
              { opacity: 1, transform: `translate3d(${endX}px, ${endY}px, 0)`, offset: 0.08 },
              { opacity: 1, transform: `translate3d(${endX}px, ${endY}px, 0)`, offset: 0.86 },
              { opacity: 0, transform: `translate3d(${endX}px, ${endY}px, 0)` },
            ];
        animateSafe(cursor, cursorFrames, {
          duration: 1900,
          easing: "cubic-bezier(0.16, 1, 0.3, 1)",
          fill: "forwards",
        });
        shadow.appendChild(cursor);
      }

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
      pillDot.className = p.blind ? "hh-dot blind" : "hh-dot";
      Object.assign(pillDot.style, {
        width: "7px",
        height: "7px",
        borderRadius: "999px",
        flex: "0 0 auto",
        background: p.blind ? "#f59e0b" : "#10b981",
        boxShadow: p.blind ? "0 0 8px rgba(245, 158, 11, 0.8)" : "0 0 8px rgba(16, 185, 129, 0.8)",
      });
      const pillText = document.createElement("span");
      pillText.className = "hh-text";
      Object.assign(pillText.style, {
        overflow: "hidden",
        textOverflow: "ellipsis",
      });
      pillText.textContent = p.label;
      pill.append(pillDot, pillText);
      animateSafe(
        pill,
        [
          { opacity: 0, transform: "translate3d(-50%, 8px, 0)" },
          { opacity: 1, transform: "translate3d(-50%, 0, 0)", offset: 0.1 },
          { opacity: 1, transform: "translate3d(-50%, 0, 0)", offset: 0.88 },
          { opacity: 0, transform: "translate3d(-50%, 4px, 0)" },
        ],
        { duration: 2400, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" },
      );
      shadow.appendChild(pill);

      rootTarget.appendChild(host);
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
