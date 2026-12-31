import { Readable } from "node:stream";
import type { Page } from "playwright-core";
import { assertRequestNotAborted } from "../../core/recovery";
import { recordStructuredDiagnostic } from "../../server/daemon-log";
import { resolveRef } from "../element-refs";
import { resolveDestination } from "../delivery";
import {
  PUSH_CHALLENGE_SELECTOR,
  QR_CHALLENGE_SELECTOR,
} from "../local-login";
import {
  HansonError,
  isHansonError,
  type InteractAction,
  type InteractResult,
  type IPolicyEvaluator,
  type IStateStore,
  type InterruptedActionSubcode,
  type KeyModifier,
  type ScrollReceipt,
} from "../../contracts";
import { hasAnyEffectiveFileAccess, resolveEffectiveFilePolicy } from "../file-policy";
import {
  MAX_CONFIGURABLE_STAGING_FILE_BYTES,
  removeOwnedStagedFile,
  resolveStagedUploadFile,
  saveCapturedDownload,
} from "../staging";
import type { OwnedClientTab } from "../tab-manager";
import {
  buildSafeAgentActionLabel,
  createAgentVisualActionEvent,
  type AgentVisualActionEvent,
  type ShowOverlayActionInput,
} from "./agent-visual-overlay";
import { resetPageToBlank } from "./auth-observation";
import {
  INTERACT_TIMEOUT_MS,
  MAX_POPUP_INDEX,
  PAYMENT_IFRAME_HINT_PATTERN,
  PAYMENT_IFRAME_HINT_SOURCE,
  PAYMENT_SUBMIT_PATTERN,
  DELETE_ACTION_PATTERN,
  clampInt,
  detectSensitiveActionCategory,
  normalizeUploadStagingPaths,
  resolveTargetPage,
  safeCanonicalOrigin,
  summarizeActionTarget,
  summarizeOpenPopups,
  type TargetHandle,
} from "./common";
import {
  classifyPlaywrightInteractionError,
  enforceInteractionPolicy,
  formatReadableBytes,
  inspectClickOverlay,
  inspectPointHit,
  resolveInteractionTarget,
  resolveTextTarget,
} from "./interaction-helpers";
import { redactSensitiveValue } from "../../core/redaction";
import { applyPageRedactions, scanPageRedactions } from "./redaction";
import {
  dispatchUploadAction,
  enforceLargeUploadApproval,
  revalidateUploadsForOrigin,
  type UploadValidationContext,
} from "./upload-dispatch";
import {
  dispatchDownloadAction,
  evaluatePreClickDownloadApproval,
  type DownloadApprovalState,
} from "./download-dispatch";

const MAX_COPY_CHARS = 8_192;
const MAX_PASTE_CHARS = 16_384;
const MAX_EVALUATE_EXPRESSION_CHARS = 4_000;
const MAX_EVALUATE_OUTPUT_CHARS = 8_192;
const MAX_EVALUATE_TIMEOUT_MS = 5_000;

const BLOCKED_EVALUATE_PATTERN =
  /\b(?:document\s*\.\s*cookie|localStorage|sessionStorage|indexedDB|caches\b|navigator\s*\.\s*(?:credentials|clipboard)|data-hansonhub-secret-field|FormData)\b|type\s*=\s*['"]?password['"]?|autocomplete\s*[^\n]{0,24}(?:password|cc-)/i;

function combineKeyWithModifiers(key: string, modifiers?: readonly KeyModifier[]): string {
  if (!modifiers || modifiers.length === 0) return key;
  const existing = new Set(key.split("+").map((p) => p.trim().toLowerCase()));
  const prefix = modifiers.filter((m) => !existing.has(m.toLowerCase()));
  return prefix.length > 0 ? `${prefix.join("+")}+${key}` : key;
}

async function runWithHeldModifiers<T>(
  page: Page,
  modifiers: readonly KeyModifier[] | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  if (!modifiers || modifiers.length === 0) return fn();
  const held: KeyModifier[] = [];
  try {
    for (const mod of modifiers) {
      await page.keyboard.down(mod);
      held.push(mod);
    }
    return await fn();
  } finally {
    for (let i = held.length - 1; i >= 0; i -= 1) {
      await page.keyboard.up(held[i]!).catch(() => {});
    }
  }
}

/** Safe URL glob/substring matcher (supports `*` wildcards without user-controlled regex ReDoS). */
function matchesWaitUrlPattern(currentUrl: string, pattern: string): boolean {
  const needle = pattern.trim();
  if (!needle) return false;
  if (!needle.includes("*")) {
    return currentUrl.includes(needle);
  }
  const escaped = needle
    .split("*")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${escaped}$`).test(currentUrl);
}

async function resolveDragDestination(params: {
  page: Page;
  action: InteractAction;
  timeoutMs: number;
  pageOrigin: string;
  policy: IPolicyEvaluator;
  clientId: string;
  profileId: string;
}): Promise<{ destX: number; destY: number; box?: { x: number; y: number; width: number; height: number } }> {
  const { page, action, timeoutMs, pageOrigin, policy, clientId, profileId } = params;
  const toRef = action.toRef?.trim();
  const toSelector = action.toSelector?.trim();
  const toText = action.toText?.trim();

  if (toRef || toSelector || toText) {
    const resolved = toText
      ? await resolveTextTarget(page, toText, "drag")
      : await resolveInteractionTarget(
          page, toRef ?? toSelector!, "drag", timeoutMs,
          (url) => policy.evaluateNavigation(clientId, profileId, url).allowed,
        );
    try {
      const destOrigin = safeCanonicalOrigin(resolved.targetUrl);
      if (!destOrigin || !policy.evaluateNavigation(clientId, profileId, resolved.targetUrl).allowed) {
        throw new HansonError("ORIGIN_NOT_ALLOWED", "Drag destination frame is not allowed by policy", {
          origin: destOrigin,
          actionType: "drag",
        });
      }
      const secCheck = await inspectInPageCopyOrActive(page, "check_active", MAX_COPY_CHARS, resolved.handle);
      if (secCheck.blockedSecret) {
        throw buildSecretTargetError(secCheck.isPaymentFrame, destOrigin, "drag");
      }
      await resolved.handle.scrollIntoViewIfNeeded().catch(() => {});
      const box = await resolved.handle.boundingBox().catch(() => null);
      if (!box || box.width <= 0 || box.height <= 0) {
        throw new HansonError(
          "ELEMENT_NOT_INTERACTABLE",
          "Drag destination element is not visible in the current viewport",
          { origin: destOrigin, actionType: "drag", reasonCode: "ELEMENT_HIDDEN" },
        );
      }
      return {
        destX: Math.round(box.x + box.width / 2),
        destY: Math.round(box.y + box.height / 2),
        box,
      };
    } finally {
      if (!toRef) {
        await resolved.handle.dispose().catch(() => {});
      }
    }
  }

  if (action.toX === undefined || action.toY === undefined) {
    throw new HansonError(
      "VALIDATION_ERROR",
      'Action "drag" requires destination coordinates (toX, toY) or a destination target (toRef, toSelector, or toText)',
    );
  }
  const dropHit = await inspectPointHit(page, action.toX, action.toY);
  if (dropHit.outOfBounds) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Drag destination (${action.toX}, ${action.toY}) is outside active viewport bounds (${dropHit.viewportWidth}x${dropHit.viewportHeight})`,
      { reasonCode: "COORDINATES_OUT_OF_BOUNDS", x: action.toX, y: action.toY },
    );
  }
  if (dropHit.blockedSecret) {
    throw buildSecretTargetError(dropHit.isPaymentFrame, pageOrigin, "drag");
  }
  return { destX: action.toX, destY: action.toY };
}

async function applyCheckState(
  handle: TargetHandle,
  desiredChecked: boolean,
  timeoutMs: number,
): Promise<void> {
  const kind = await handle
    .evaluate((el) => {
      if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
        // Playwright considers a clipped 1px input visible, but its center cannot receive a click.
        const rect = el.getBoundingClientRect();
        const clipped = rect.width <= 1 || rect.height <= 1 || getComputedStyle(el).pointerEvents === "none";
        const labelIndex = clipped
          ? Array.from(el.labels ?? []).findIndex(label => {
              const style = getComputedStyle(label);
              return label.control === el && label.getClientRects().length > 0 &&
                style.visibility === "visible" && style.pointerEvents !== "none" &&
                !label.querySelector("a,button,select,textarea,[role=button],[contenteditable=true]") &&
                Array.from(label.querySelectorAll("input")).every(input => input === el);
            })
          : -1;
        return { native: true, checked: el.checked, labelIndex, disabled: el.matches(":disabled"),
          keyboard: clipped && rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility === "visible" && !el.closest("[inert]") };
      }
      const role = (el.getAttribute("role") || "").toLowerCase();
      if (role === "checkbox" || role === "radio" || role === "switch") {
        return { native: false, checked: el.getAttribute("aria-checked") === "true" };
      }
      return { native: true, checked: false };
    })
    .catch(() => ({ native: true, checked: false }));

  if (kind.native) {
    // A label link makes pointer activation unsafe, but Space still targets the input itself.
    if ("labelIndex" in kind && typeof kind.labelIndex === "number" && (kind.keyboard || kind.labelIndex >= 0)) {
      if (kind.checked === desiredChecked) return;
      if (kind.disabled) throw new HansonError("ELEMENT_NOT_INTERACTABLE", "The labeled input is disabled");
      if (kind.keyboard) {
        // Use the native keyboard behavior of focusable screen-reader inputs.
        await handle.press("Space", { timeout: timeoutMs });
        if (await handle.isChecked() !== desiredChecked) {
          throw new HansonError("ELEMENT_NOT_INTERACTABLE", "Checkbox state did not change");
        }
        return;
      }
      const label = await handle.evaluateHandle((el, index) => {
        if (!(el instanceof HTMLInputElement) || !["checkbox", "radio"].includes(el.type)) return null;
        const target = el.labels?.[index];
        return target?.control === el ? target : null;
      }, kind.labelIndex);
      try {
        const element = label.asElement();
        if (!element) throw new HansonError("ELEMENT_NOT_INTERACTABLE", "The associated label changed");
        await element.click({ timeout: timeoutMs });
        if (await handle.isChecked() !== desiredChecked) {
          throw new HansonError("ELEMENT_NOT_INTERACTABLE", "The labeled input did not reach the requested state");
        }
      } finally {
        await label.dispose().catch(() => {});
      }
      return;
    }
    if (desiredChecked) {
      await handle.check({ timeout: timeoutMs });
    } else {
      await handle.uncheck({ timeout: timeoutMs });
    }
    return;
  }

  if (kind.checked !== desiredChecked) {
    await handle.click({ timeout: timeoutMs });
  }
}

export type OnVisualActionCallback = (
  page: Page,
  overlay: ShowOverlayActionInput,
  telemetry: AgentVisualActionEvent,
) => Promise<void> | void;

function buildSecretTargetError(isPaymentFrame: boolean, origin: string, actionType: InteractAction["type"]): HansonError {
  return new HansonError(
    "FORBIDDEN",
    isPaymentFrame
      ? "Direct interaction with a payment iframe or card field is blocked. Use fill_payment_method or Take Over instead."
      : actionType === "press"
        ? 'Direct key input into a secret or password field is blocked. Use interact(type: "paste") without value for blind clipboard paste, or sign_in / insert_secret / Take Over.'
        : 'Direct interaction with a secret or password field is blocked. Use sign_in, insert_secret, interact(type: "paste") without value for blind clipboard paste, or Take Over instead.',
    {
      origin,
      actionType,
      reasonCode: isPaymentFrame ? "PAYMENT_FRAME_TARGET_BLOCKED" : "SECRET_FIELD_TARGET_BLOCKED",
    },
  );
}

const SAFE_SECRET_FIELD_NAV_KEYS = new Set([
  "enter",
  "tab",
  "escape",
  "arrowup",
  "arrowdown",
  "arrowleft",
  "arrowright",
  "home",
  "end",
  "backspace",
  "delete",
  "pageup",
  "pagedown",
]);

/**
 * Only non-value navigation/submit keys are permitted via `press` on a focused secret/password field.
 * Printable text, selection/cut shortcuts (`Shift+Delete`, `Shift+Arrow*`), and paste shortcuts
 * (`Meta+v`, `Control+v`, `Shift+Insert`) are rejected so callers route through governed `sign_in`,
 * `insert_secret`, or blind clipboard `interact(type: "paste")`.
 * Among modified keys, only `Shift+Tab` (reverse focus traversal) is permitted.
 */
function isSafeSecretFieldNavKey(rawKey: string, modifiers?: readonly string[]): boolean {
  const trimmed = rawKey.trim();
  if (!trimmed) return false;
  const rawParts = trimmed.split("+");
  if (rawParts.some((part) => part.trim().length === 0)) return false;
  const parts = rawParts.map((part) => part.trim().toLowerCase());
  const baseKey = parts[parts.length - 1]!;
  const inlineMods = parts.slice(0, -1);
  const allMods = [
    ...inlineMods,
    ...(modifiers ?? []).map((m) => m.trim().toLowerCase()).filter(Boolean),
  ];
  if (allMods.length > 0) {
    return allMods.every((mod) => mod === "shift") && baseKey === "tab";
  }
  return SAFE_SECRET_FIELD_NAV_KEYS.has(baseKey);
}

function isEnterSubmitKey(rawKey: string): boolean {
  const parts = rawKey
    .trim()
    .split("+")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const base = parts[parts.length - 1] ?? "";
  return base === "enter" || base === "numpadenter";
}

function isActivationKey(key: string): boolean {
  return isEnterSubmitKey(key) || /(?:^|\+)(?:Space| )$/i.test(key);
}

function resolveBlindSecretPasteGate(
  policy: IPolicyEvaluator,
  clientId: string,
  profileId: string,
  origin: string,
): "block" | "ask" | "allow" {
  const decision = policy.evaluateAgentSecretsSignIn?.(clientId, profileId, origin);
  return decision?.mode ?? "ask";
}

async function pasteBlindClipboardViaKeyboard(page: Page): Promise<void> {
  const pasteShortcut = process.platform === "darwin" ? "Meta+v" : "Control+v";
  assertRequestNotAborted("paste");
  await page.keyboard.press(pasteShortcut);
}

async function markSecretFieldRedacted(page: Page, handle?: TargetHandle): Promise<void> {
  try {
    if (handle) {
      await handle.evaluate((el) => {
        if (el !== document.body && el !== document.documentElement) {
          el.setAttribute("data-hansonhub-secret-field", "1");
        }
      });
    }
    await page.evaluate(() => {
      let doc: Document = document;
      let active: Element | null = doc.activeElement;
      for (let depth = 0; depth < 4 && active && active.tagName === "IFRAME"; depth += 1) {
        try {
          const innerDoc = (active as HTMLIFrameElement).contentDocument;
          if (!innerDoc) break;
          doc = innerDoc;
          active = doc.activeElement;
        } catch {
          break;
        }
      }
      if (active instanceof Element && active !== doc.body && active !== doc.documentElement) {
        active.setAttribute("data-hansonhub-secret-field", "1");
      }
    });
  } catch {
    // Best-effort redaction marker; password inputs are already masked by type="password".
  }
}

async function insertTextViaCdp(page: Page, text: string): Promise<void> {
  const ctx = typeof page.context === "function" ? page.context() : null;
  if (!ctx || typeof ctx.newCDPSession !== "function") {
    await page.keyboard.insertText(text);
    return;
  }
  const cdp = await ctx.newCDPSession(page);
  try {
    await cdp.send("Input.insertText", { text });
  } finally {
    await cdp.detach().catch(() => {});
  }
}

async function inspectInPageCopyOrActive(
  page: Page,
  mode: "copy" | "check_active",
  maxChars: number,
  targetHandle?: TargetHandle,
): Promise<{ text: string; blockedSecret: boolean; isPaymentFrame: boolean; label: string; activationLabel?: string; implicitSubmit: boolean }> {
  return page.evaluate(
    ({ elArg, mode: m, maxChars: limit, paymentHintSrc }) => {
      const PAYMENT_AC = new Set([
        "cc-number",
        "cc-csc",
        "cc-exp",
        "cc-exp-month",
        "cc-exp-year",
      ]);
      const SENSITIVE_AC = new Set([
        "current-password",
        "new-password",
        "one-time-code",
        ...PAYMENT_AC,
      ]);
      const paymentRe = new RegExp(paymentHintSrc, "i");

      const isSecretEl = (el: Element | null): { secret: boolean; payment: boolean } => {
        let cur: Element | null = el;
        for (let d = 0; cur && d < 16; d += 1) {
          if (cur.getAttribute?.("data-hansonhub-secret-field") === "1") {
            return { secret: true, payment: cur.tagName === "IFRAME" };
          }
          if (cur.tagName === "IFRAME") {
            const hint = [
              cur.getAttribute("name") || "",
              cur.getAttribute("id") || "",
              cur.getAttribute("title") || "",
              cur.getAttribute("src") || "",
            ].join(" ");
            if (paymentRe.test(hint)) return { secret: true, payment: true };
          }
          if (cur instanceof HTMLInputElement && (cur.type || "").toLowerCase() === "password") {
            return { secret: true, payment: false };
          }
          const ac = (cur.getAttribute?.("autocomplete") || "").toLowerCase();
          if (ac) {
            const tokens = ac.split(/\s+/);
            if (tokens.some((tok) => PAYMENT_AC.has(tok))) {
              return { secret: true, payment: true };
            }
            if (tokens.some((tok) => SENSITIVE_AC.has(tok))) {
              return { secret: true, payment: false };
            }
          }
          cur = cur.parentElement;
        }
        return { secret: false, payment: false };
      };

      const elementContainsSecret = (el: Element | null): boolean => {
        if (!el) return false;
        if (isSecretEl(el).secret) return true;
        if (typeof el.querySelector === "function") {
          return Boolean(el.querySelector('input[type="password" i], [data-hansonhub-secret-field="1"]'));
        }
        return false;
      };

      const nodeIsSecret = (node: Node | null): boolean => {
        if (!node) return false;
        return isSecretEl(node.nodeType === 1 ? (node as Element) : node.parentElement).secret;
      };

      let win: Window = window;
      let active: Element | null = elArg ?? document.activeElement;
      if (!elArg) {
        let doc: Document = document;
        for (let depth = 0; depth < 4 && active && active.tagName === "IFRAME"; depth += 1) {
          const iframe = active as HTMLIFrameElement;
          const sec = isSecretEl(iframe);
          if (sec.secret) {
            return { text: "", blockedSecret: true, isPaymentFrame: sec.payment, label: "", implicitSubmit: false };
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
            const isPay = paymentRe.test(hint);
            if (isPay || /(?:password|passcode|cvv|cvc|pan)/i.test(hint)) {
              return { text: "", blockedSecret: true, isPaymentFrame: isPay, label: "", implicitSubmit: false };
            }
            break;
          }
          doc = innerDoc;
          win = innerWin;
          active = doc.activeElement;
        }
      }

      const activeSec = isSecretEl(active);
      if (activeSec.secret) {
        return { text: "", blockedSecret: true, isPaymentFrame: activeSec.payment, label: "", implicitSubmit: false };
      }

      const label = active
        ? [
            active.id || "",
            active.getAttribute("name") || "",
            active.getAttribute("aria-label") || "",
            (active.tagName === "BUTTON" || active.tagName === "A"
              ? (active.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120)
              : ""),
          ]
            .filter(Boolean)
            .join(" ")
        : "";
      const implicitSubmit = Boolean(
        active &&
          ((active instanceof HTMLButtonElement &&
            Boolean(active.form) &&
            (active.type === "submit" || !active.getAttribute("type"))) ||
            (active instanceof HTMLInputElement &&
              Boolean(active.form) &&
              (active.type === "submit" ||
                active.type === "image" ||
                active.type === "text" ||
                active.type === "email" ||
                active.type === "search" ||
                active.type === "password"))),
      );

      if (m === "check_active") {
        const activationLabel = active?.matches('button, a, [role="button"], [role="menuitem"], input[type="button"]')
          ? (active.getAttribute("aria-label") || (active.tagName === "INPUT" ? active.getAttribute("value") : active.textContent) ||
            active.getAttribute("title") || "").trim().slice(0, 120) : "";
        return { text: "", blockedSecret: false, isPaymentFrame: false, label, implicitSubmit, activationLabel };
      }

      // Strictly in-page DOM selection or non-secret input value — NEVER reads host OS clipboard.
      if (!elArg) {
        const sel = typeof win.getSelection === "function" ? win.getSelection() : null;
        if (sel && sel.rangeCount > 0) {
          const range = sel.getRangeAt(0);
          if (nodeIsSecret(sel.anchorNode) || nodeIsSecret(sel.focusNode)) {
            return { text: "", blockedSecret: true, isPaymentFrame: false, label, implicitSubmit };
          }
          const ancestor = range?.commonAncestorContainer ?? null;
          if (
            ancestor &&
            ancestor.nodeType === 1 &&
            elementContainsSecret(ancestor as Element) &&
            sel.toString().length > 0
          ) {
            return { text: "", blockedSecret: true, isPaymentFrame: false, label, implicitSubmit };
          }
          if (ancestor && isSecretEl(ancestor.nodeType === 1 ? (ancestor as Element) : ancestor.parentElement).secret) {
            return { text: "", blockedSecret: true, isPaymentFrame: false, label, implicitSubmit };
          }
          const selected = sel.toString();
          if (selected.length > 0) {
            return { text: selected.slice(0, limit), blockedSecret: false, isPaymentFrame: false, label, implicitSubmit };
          }
        }
      }

      if (active) {
        if (elementContainsSecret(active)) {
          return { text: "", blockedSecret: true, isPaymentFrame: false, label, implicitSubmit };
        }
        const tag = (active.tagName || "").toUpperCase();
        if (tag === "INPUT" || tag === "TEXTAREA") {
          const input = active as HTMLInputElement | HTMLTextAreaElement;
          const val = typeof input.value === "string" ? input.value : "";
          const start = typeof input.selectionStart === "number" ? input.selectionStart : null;
          const end = typeof input.selectionEnd === "number" ? input.selectionEnd : null;
          const slice = start !== null && end !== null && end > start ? val.slice(start, end) : val;
          return { text: slice.slice(0, limit), blockedSecret: false, isPaymentFrame: false, label, implicitSubmit };
        }
        if ((active as HTMLElement).isContentEditable || elArg) {
          const text = ((active as HTMLElement).innerText || active.textContent || "").trim();
          return { text: text.slice(0, limit), blockedSecret: false, isPaymentFrame: false, label, implicitSubmit };
        }
      }

      return { text: "", blockedSecret: false, isPaymentFrame: false, label, implicitSubmit };
    },
    { elArg: targetHandle ?? null, mode, maxChars, paymentHintSrc: PAYMENT_IFRAME_HINT_SOURCE },
  );
}

interface InteractionParams {
  tab: OwnedClientTab;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  homeDir?: string;
  action: InteractAction;
  dashboardBaseUrl?: string;
  onTargetPage?: (page: Page) => void;
  /** Optional pre-dispatch hook invoked right before policy approval consumption & synthetic input. */
  beforeDispatch?: (targetPage: Page) => Promise<void>;
  /** Optional visual overlay + Watch HUD telemetry hook invoked on agent actions. */
  onVisualAction?: OnVisualActionCallback;
}

function readScrollMetrics(target: Element | null, nearestAncestor = false): ScrollReceipt | null {
  if (target && !target.isConnected) return null;
  let container = target;
  if (nearestAncestor) {
    container = null;
    for (let node = target; node;) {
      const root = node.getRootNode();
      node = node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
      if (!node || node === document.scrollingElement) break;
      const style = getComputedStyle(node);
      if ((node.scrollHeight > node.clientHeight && /^(auto|scroll|hidden|overlay)$/.test(style.overflowY)) ||
          (node.scrollWidth > node.clientWidth && /^(auto|scroll|hidden|overlay)$/.test(style.overflowX))) {
        container = node;
        break;
      }
    }
  }
  const root = document.scrollingElement ?? document.documentElement;
  const scrollX = Math.round(container?.scrollLeft ?? window.scrollX);
  const scrollY = Math.round(container?.scrollTop ?? window.scrollY);
  const scrollWidth = container?.scrollWidth ?? root.scrollWidth;
  const scrollHeight = container?.scrollHeight ?? root.scrollHeight;
  const viewportWidth = container?.clientWidth ?? root.clientWidth;
  const viewportHeight = container?.clientHeight ?? root.clientHeight;
  return {
    scope: container ? "container" : "viewport",
    scrollX, scrollY, scrollWidth, scrollHeight, viewportWidth, viewportHeight,
    atTop: scrollY <= 2,
    atBottom: scrollY + viewportHeight >= scrollHeight - 2,
  };
}

async function executeScrollInteraction(
  params: InteractionParams,
  page: Page,
  pageUrl: string,
  pageOrigin: string,
  timeoutMs: number,
  emitVisual: (action: ShowOverlayActionInput) => Promise<void>,
): Promise<InteractResult> {
  const { tab, policy, store, action, dashboardBaseUrl, beforeDispatch } = params;
  const { clientId, profileId } = tab;
  const wheel = action.type === "wheel";
  const selector = action.selector.trim();
  const container = action.containerRef ?? action.containerSelector;
  const target = container ?? selector;
  const hasCoords = action.x !== undefined || action.y !== undefined;
  if ((action.containerRef && action.containerSelector) || (container && selector) ||
      (wheel && hasCoords && (target || action.x === undefined || action.y === undefined))) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Choose one scroll target. For wheel, use a target or provide both x and y.",
    );
  }
  const canRead = (url: string) => policy.evaluateNavigation(clientId, profileId, url).allowed;
  if (!canRead(pageUrl)) {
    throw new HansonError("ORIGIN_NOT_ALLOWED", "The active page is not authorized for scrolling.");
  }
  if (wheel && hasCoords) {
    const hit = await inspectPointHit(page, action.x!, action.y!);
    if (hit.outOfBounds) {
      throw new HansonError(
        "VALIDATION_ERROR",
        `Pointer coordinates (${action.x}, ${action.y}) are outside active viewport bounds (${hit.viewportWidth}x${hit.viewportHeight})`,
        { reasonCode: "COORDINATES_OUT_OF_BOUNDS", x: action.x!, y: action.y! },
      );
    }
  }

  const resolved = target
    ? await resolveInteractionTarget(page, target, action.type, timeoutMs, canRead)
    : undefined;
  const handle = resolved?.handle;
  const reveal = Boolean(handle && !wheel && !container);
  try {
    const targetUrl = resolved?.targetUrl ?? pageUrl;
    if (safeCanonicalOrigin(targetUrl) !== pageOrigin || !canRead(targetUrl)) {
      throw new HansonError("ORIGIN_NOT_ALLOWED", "The scroll target must be in an authorized same-origin document.");
    }
    await beforeDispatch?.(page);
    const { reasonCode } = enforceInteractionPolicy({
      policy, store, clientId, profileId,
      currentUrl: targetUrl, currentOrigin: pageOrigin, action, dashboardBaseUrl,
    });
    if (!wheel) {
      await emitVisual({
        type: "scroll",
        label: buildSafeAgentActionLabel({ type: "scroll", direction: action.direction }),
      });
    }

    const run = async () => {
      assertRequestNotAborted(action.type);
      if (wheel) {
        if (handle) {
          // Playwright checks the hit target and scrolls it into view before moving the pointer.
          await handle.hover({ timeout: timeoutMs });
          await beforeDispatch?.(page);
          if (!(await handle.evaluate((el) => el.isConnected).catch(() => false))) {
            throw new HansonError("ELEMENT_NOT_INTERACTABLE", "The wheel target detached before dispatch.", {
              reasonCode: "ELEMENT_DETACHED",
            });
          }
        } else if (hasCoords) {
          await page.mouse.move(action.x!, action.y!);
        }
        await page.mouse.wheel(action.deltaX ?? 0, action.deltaY ?? 0);
      } else if (reveal) {
        await handle!.scrollIntoViewIfNeeded({ timeout: timeoutMs });
      } else {
        const input = { direction: action.direction, deltaX: action.deltaX ?? 0, deltaY: action.deltaY };
        if (handle) {
          await handle.evaluate((el, { direction, deltaX, deltaY }) => {
            if (!el.isConnected) throw new Error("Scroll target detached");
            if (direction === "top" || direction === "bottom") {
              el.scrollTo({ top: direction === "top" ? 0 : el.scrollHeight, behavior: "instant" });
            } else {
              const step = Math.max(1, Math.round(el.clientHeight * 0.75));
              el.scrollBy({ top: deltaY ?? (direction === "up" ? -step : step), left: deltaX, behavior: "instant" });
            }
          }, input);
        } else {
          await page.evaluate(({ direction, deltaX, deltaY }) => {
            if (direction === "top" || direction === "bottom") {
              window.scrollTo({ top: direction === "top" ? 0 : document.documentElement.scrollHeight, behavior: "instant" });
            } else {
              const step = Math.max(240, Math.round(window.innerHeight * 0.75));
              window.scrollBy({ top: deltaY ?? (direction === "up" ? -step : step), left: deltaX, behavior: "instant" });
            }
          }, input);
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 60));
    };
    try {
      await (tab.humanActivity ? tab.humanActivity.runAsAgent(run) : run());
    } catch (err) {
      throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
    }
    const finalUrl = page.url();
    const finalOrigin = safeCanonicalOrigin(finalUrl);
    if (!finalOrigin || !canRead(finalUrl)) {
      await resetPageToBlank(page);
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during scrolling", {
        origin: finalOrigin,
      });
    }
    const receipt = finalUrl === pageUrl
      ? await (handle ? handle.evaluate(readScrollMetrics, reveal) : page.evaluate(readScrollMetrics, null))
          .catch(() => null)
      : null;
    return {
      executed: true,
      status: "executed",
      url: finalUrl,
      origin: finalOrigin,
      reasonCode,
      message: wheel ? `Dispatched wheel (${action.deltaX ?? 0}, ${action.deltaY ?? 0})`
        : receipt ? `Scrolled to y=${receipt.scrollY}/${receipt.scrollHeight}` : "Scroll completed",
      ...(receipt ? { scrollReceipt: receipt } : {}),
    };
  } finally {
    if (handle && !target.startsWith("@e")) await handle.dispose().catch(() => {});
  }
}

export async function executeInteraction(params: InteractionParams): Promise<InteractResult> {
  const { tab, policy, action } = params;
  const targetPage = resolveTargetPage(tab, action.popupIndex);
  const originalUrl = targetPage.url();
  const previousPopups = new Set(tab.interceptor.getAllowedPopups());
  const previousBlock = tab.interceptor.getLastBlockedDocument?.();
  params.onTargetPage?.(targetPage);

  const endAction = targetPage === tab.page ? tab.telemetry?.beginAction() : undefined;
  const result = await executeInteractionOnPage(params, targetPage).finally(endAction);
  if (result.status !== "executed" ||
      action.type === "upload_file" || action.type === "capture_download" ||
      action.type === "cleanup_staged_file") return result;

  const currentPopups = tab.interceptor.getAllowedPopups();
  const popupIndex = currentPopups.findIndex((popup, index) =>
    index <= MAX_POPUP_INDEX && !previousPopups.has(popup) && popup !== targetPage,
  );
  const popupUrl = currentPopups[popupIndex]?.url();
  const popupOrigin = popupUrl && safeCanonicalOrigin(popupUrl);
  const sameTabChanged = result.url !== originalUrl && !targetPage.isClosed();
  if (popupUrl && popupOrigin && policy.evaluateNavigation(tab.clientId, tab.profileId, popupUrl).allowed) {
    result.navigationReceipt = {
      kind: "popup_opened",
      target: { tabId: tab.tabId, popupIndex, origin: popupOrigin },
      ...(sameTabChanged ? { sameTabChanged: true } : {}),
    };
  } else {
    const blocked = tab.interceptor.getLastBlockedDocument?.();
    if (blocked && blocked !== previousBlock && blocked.origin) {
      result.navigationReceipt = { kind: "blocked", reasonCode: blocked.reasonCode };
    } else if (sameTabChanged) {
      result.navigationReceipt = { kind: "same_tab", origin: result.origin };
    }
  }
  return result;
}

function consumedApproval(reasonCode: string) {
  return reasonCode === "APPROVAL_CONSUMED" || reasonCode.endsWith("_APPROVED");
}

function recordInterruption(
  store: IStateStore | undefined, tab: OwnedClientTab, opId: string | undefined,
  origin: string, action: string, reasonCode: string, subcode: InterruptedActionSubcode,
  startedAt: number,
) {
  const { profileId, clientId } = tab;
  const preDispatch = subcode === "pre_dispatch_timeout";
  const dispatchOutcome: "definitely_not_dispatched" | "possibly_dispatched" = preDispatch ? "definitely_not_dispatched" : "possibly_dispatched";
  const elapsedMs = Math.round(performance.now() - startedAt);
  const recordedAt = new Date().toISOString();
  const fact = { clientId, origin, action, targetSummary: null, subcode,
    dispatchOutcome, recordedAt, elapsedMs } as const;
  const recovery = store?.recovery;
  recordStructuredDiagnostic({ profileId, clientId, reasonSubcode: subcode, dispatchOutcome,
    opId: opId ?? null, origin, action, controlActive: recovery?.state(profileId).paused === true, elapsedMs });
  const ask = consumedApproval(reasonCode);
  const fenced = !preDispatch && ask && !!opId;
  if (fenced && opId) {
    recovery?.fenceOperation(profileId, { ...fact, tabId: tab.tabId, opId });
  } else {
    recovery?.recordInterruptedAction(profileId, { ...fact, opId: opId ?? null });
    if (opId) recovery?.settleInterruption(profileId, opId);
  }
  return { opId: opId ?? null, reasonSubcode: subcode, dispatchOutcome, recordedAt, elapsedMs, advisory: !fenced };
}

async function executeInteractionOnPage(params: InteractionParams, targetPage: Page): Promise<InteractResult> {
  const { tab, policy, store, homeDir, action, dashboardBaseUrl, beforeDispatch, onVisualAction } = params;
  const { interceptor, clientId, profileId } = tab;

  const emitVisual = async (overlay: ShowOverlayActionInput): Promise<void> => {
    if (!onVisualAction) return;
    try {
      const telemetry = createAgentVisualActionEvent({
        type: overlay.type,
        label: overlay.label,
        x: overlay.x,
        y: overlay.y,
        toX: overlay.toX,
        toY: overlay.toY,
        tabUrl: targetPage.url(),
      });
      await onVisualAction(targetPage, overlay, telemetry);
    } catch {
      // Visual overlay is strictly best-effort and must never interfere with page automation.
    }
  };

  const pageUrl = targetPage.url();
  const pageOrigin = safeCanonicalOrigin(pageUrl);
  if (!pageOrigin) {
    throw new HansonError("ORIGIN_NOT_ALLOWED", "No active allowed page available for interaction");
  }

  await interceptor.ensureAttached();
  assertRequestNotAborted(action.type);
  const timeoutMs = clampInt(action.timeoutMs, 100, 30_000, INTERACT_TIMEOUT_MS);
  const canRead = (url: string) => policy.evaluateNavigation(clientId, profileId, url).allowed;
  if ((action.containerRef || action.containerSelector) && action.type !== "scroll" && action.type !== "wheel") {
    throw new HansonError("VALIDATION_ERROR", "Container targets are available for scroll and wheel.");
  }

  // Page-level `wait` primitive (timeMs, url, text, textGone, selector/@ref with waitState, or load/networkidle).
  if (action.type === "wait") {
    const { reasonCode } = enforceInteractionPolicy({
      policy,
      store,
      clientId,
      profileId,
      currentUrl: pageUrl,
      currentOrigin: pageOrigin,
      action,
      dashboardBaseUrl,
    });

    const hasSelector = action.selector.trim().length > 0;
    const waitText = (action.text ?? action.value ?? "").trim();
    const hasText = waitText.length > 0;
    const waitTextGone = (action.textGone ?? "").trim();
    const hasTextGone = waitTextGone.length > 0;
    const waitUrl = (action.url ?? "").trim();
    const hasUrl = waitUrl.length > 0;
    const hasTimeMs = typeof action.timeMs === "number" && Number.isFinite(action.timeMs);
    const waitState = action.waitState ?? "visible";

    await emitVisual({
      type: "wait",
      label: buildSafeAgentActionLabel({ type: "wait" }),
    });

    try {
      if (hasTimeMs) {
        const ms = clampInt(action.timeMs, 50, 30_000, 500);
        await new Promise((resolve) => setTimeout(resolve, ms));
      } else if (hasUrl) {
        if (!matchesWaitUrlPattern(targetPage.url(), waitUrl)) {
          if (typeof targetPage.waitForURL === "function") {
            await targetPage.waitForURL((u) => matchesWaitUrlPattern(u.toString(), waitUrl), {
              timeout: timeoutMs,
            });
          } else {
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline && !matchesWaitUrlPattern(targetPage.url(), waitUrl)) {
              await new Promise((resolve) => setTimeout(resolve, 100));
            }
            if (!matchesWaitUrlPattern(targetPage.url(), waitUrl)) {
              throw new Error("Timeout waiting for URL pattern");
            }
          }
        }
      } else if (hasTextGone) {
        await targetPage
          .getByText(waitTextGone)
          .first()
          .waitFor({ state: "hidden", timeout: timeoutMs });
      } else if (hasSelector) {
        const sel = action.selector.trim();
        if (/^@e[0-9]+$/.test(sel)) {
          if (waitState === "hidden" || waitState === "detached") {
            const resolved = await resolveRef(targetPage, sel);
            const stillVisible = await resolved.handle.isVisible().catch(() => false);
            if (stillVisible) {
              await resolved.handle.waitForElementState("hidden", { timeout: timeoutMs });
            }
          } else {
            const resolved = await resolveInteractionTarget(targetPage, sel, "wait", timeoutMs);
            if (waitState === "visible") {
              await resolved.handle.waitForElementState("visible", { timeout: timeoutMs });
            }
          }
        } else {
          await targetPage
            .locator(sel)
            .first()
            .waitFor({ state: waitState, timeout: timeoutMs });
        }
      } else if (hasText) {
        await targetPage
          .getByText(waitText)
          .first()
          .waitFor({ state: waitState === "hidden" || waitState === "detached" ? "hidden" : "visible", timeout: timeoutMs });
      } else {
        // Default to "load" rather than "networkidle" so streaming SPAs (Gemini, mail apps)
        // don't hang until timeout and report a misleading SELECTOR_TIMEOUT.
        await targetPage.waitForLoadState(action.waitUntil ?? "load", {
          timeout: timeoutMs,
        });
      }
    } catch (err) {
      if (!hasSelector && !hasText && !hasTextGone && !hasUrl && !hasTimeMs) {
        throw new HansonError(
          "BROWSER_UNAVAILABLE",
          `Timed out waiting for page state (${action.waitUntil ?? "load"}). Pass selector, text, textGone, url, or timeMs to wait for a specific condition.`,
          { origin: pageOrigin, actionType: "wait", reasonCode: "WAIT_TIMEOUT" },
        );
      }
      if (hasUrl) {
        throw new HansonError(
          "ELEMENT_NOT_INTERACTABLE",
          "Timed out waiting for page URL condition",
          { origin: pageOrigin, actionType: "wait", reasonCode: "WAIT_TIMEOUT" },
        );
      }
      throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
    }

    const finalUrl = targetPage.url();
    const finalOrigin = safeCanonicalOrigin(finalUrl);
    if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
      await resetPageToBlank(targetPage);
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during wait", {
        origin: finalOrigin,
      });
    }

    const openPopups = await summarizeOpenPopups(tab);
    return {
      executed: true,
      status: "executed",
      url: finalUrl,
      origin: finalOrigin,
      reasonCode,
      message: "Wait condition satisfied",
      ...(openPopups.length > 0 ? { openPopups } : {}),
    };
  }

  // Atomic multi-field `fill_form` primitive: validates every field & policy BEFORE mutating any field.
  if (action.type === "fill_form") {
    const fields = action.fields;
    if (!fields || fields.length === 0) {
      throw new HansonError("VALIDATION_ERROR", 'Action "fill_form" requires a non-empty fields array');
    }
    if (fields.length > 30) {
      throw new HansonError("VALIDATION_ERROR", 'Action "fill_form" supports at most 30 fields per call');
    }

    type ResolvedFormField = {
      handle: TargetHandle;
      shouldDispose: boolean;
      targetUrl: string;
      targetOrigin: string;
      op: "fill" | "select" | "check" | "uncheck";
      value: string;
      label: string;
    };
    const resolvedFields: ResolvedFormField[] = [];
    try {
      for (const field of fields) {
        const sel = (field.ref ?? field.selector ?? "").trim();
        if (!sel) {
          throw new HansonError(
            "VALIDATION_ERROR",
            'Each entry in "fill_form" requires either "ref" or "selector"',
          );
        }
        const resolved = await resolveInteractionTarget(targetPage, sel, "fill", timeoutMs, canRead);
        const targetOrigin = safeCanonicalOrigin(resolved.targetUrl);
        if (!targetOrigin || !policy.evaluateNavigation(clientId, profileId, resolved.targetUrl).allowed) {
          if (!sel.startsWith("@e")) await resolved.handle.dispose().catch(() => {});
          throw new HansonError("ORIGIN_NOT_ALLOWED", "Form field frame is not allowed by policy", {
            origin: targetOrigin,
            actionType: "fill_form",
          });
        }
        const secCheck = await inspectInPageCopyOrActive(
          targetPage,
          "check_active",
          MAX_COPY_CHARS,
          resolved.handle,
        );
        if (secCheck.blockedSecret) {
          if (!sel.startsWith("@e")) await resolved.handle.dispose().catch(() => {});
          throw buildSecretTargetError(secCheck.isPaymentFrame, targetOrigin, "fill_form");
        }
        resolvedFields.push({
          handle: resolved.handle,
          shouldDispose: !sel.startsWith("@e"),
          targetUrl: resolved.targetUrl,
          targetOrigin,
          op: field.type ?? "fill",
          value: field.value ?? "",
          label: `${sel} ${secCheck.label}`.trim(),
        });
      }

      const combinedLabels = resolvedFields.map((f) => f.label).join(" ");
      const sensitiveCategory = detectSensitiveActionCategory("fill_form", combinedLabels);
      // Verify effective write policy on EVERY field's frame/origin BEFORE mutating any field or consuming approvals.
      const distinctOrigins = new Map<string, string>();
      for (const item of resolvedFields) {
        if (!distinctOrigins.has(item.targetOrigin)) {
          distinctOrigins.set(item.targetOrigin, item.targetUrl);
        }
      }
      const primaryUrl = distinctOrigins.size === 1 ? resolvedFields[0]!.targetUrl : pageUrl;
      const primaryOrigin = distinctOrigins.size === 1 ? resolvedFields[0]!.targetOrigin : pageOrigin;
      for (const [fieldOrigin, fieldUrl] of distinctOrigins.entries()) {
        if (fieldOrigin === primaryOrigin) continue;
        const fieldDecision = policy.evaluateInteraction({
          clientId,
          profileId,
          currentUrl: fieldUrl,
          actionType: "fill_form",
          targetHash: policy.hashActionTarget("fill_form", action.selector),
          actionCategory: sensitiveCategory,
        });
        if (!fieldDecision.allowed) {
          throw new HansonError(
            fieldDecision.requiresApproval
              ? "FORBIDDEN"
              : fieldDecision.reasonCode.toUpperCase().includes("ORIGIN") || fieldDecision.reasonCode === "SSRF_BLOCKED"
                ? "ORIGIN_NOT_ALLOWED"
                : "FORBIDDEN",
            fieldDecision.requiresApproval
              ? "Multi-origin fill_form contains a frame that requires separate approval; fill fields on that origin individually."
              : "Form field frame is not allowed for write interaction by policy",
            {
              origin: fieldDecision.origin ?? fieldOrigin,
              actionType: "fill_form",
              reasonCode: fieldDecision.reasonCode,
            },
          );
        }
      }

      await beforeDispatch?.(targetPage);
      const { reasonCode } = enforceInteractionPolicy({
        policy,
        store,
        clientId,
        profileId,
        currentUrl: primaryUrl,
        currentOrigin: primaryOrigin,
        action: { ...action, redact: true },
        dashboardBaseUrl,
        actionCategory: sensitiveCategory,
      });

      const firstHandle = resolvedFields[0]!.handle;
      if (typeof firstHandle.scrollIntoViewIfNeeded === "function") {
        await firstHandle.scrollIntoViewIfNeeded({ timeout: Math.min(timeoutMs, 2000) }).catch(() => {});
      }
      const firstBox =
        typeof firstHandle.boundingBox === "function"
          ? await firstHandle.boundingBox().catch(() => null)
          : null;
      await emitVisual({
        type: "fill_form",
        label: buildSafeAgentActionLabel({ type: "fill_form", fieldCount: resolvedFields.length }),
        ...(firstBox
          ? {
              x: Math.round(firstBox.x + firstBox.width / 2),
              y: Math.round(firstBox.y + firstBox.height / 2),
              box: firstBox,
            }
          : {}),
      });

      const startedAt = performance.now();
      const formTargetSummary = summarizeActionTarget(action);
      const dispatch = store?.recovery?.begin(profileId, clientId, primaryOrigin, {
        ask: consumedApproval(reasonCode), tabId: tab.tabId,
        action: "fill_form",
        targetSummary: formTargetSummary,
      });
      const complete = () => {
        if (dispatch) store?.recovery?.finish(profileId, dispatch);
      };
      let mutatedCount = 0;
      const runBatch = async () => {
        for (const item of resolvedFields) {
          assertRequestNotAborted("fill_form");
          switch (item.op) {
            case "fill":
              await item.handle.fill(item.value, { timeout: timeoutMs });
              break;
            case "select":
              await item.handle.selectOption(item.value, { timeout: timeoutMs });
              break;
            case "check":
              await applyCheckState(item.handle, true, timeoutMs);
              break;
            case "uncheck":
              await applyCheckState(item.handle, false, timeoutMs);
              break;
          }
          mutatedCount += 1;
        }
      };
      try {
        await (tab.humanActivity ? tab.humanActivity.runAsAgent(runBatch) : runBatch());
        complete();
      } catch (err) {
        if (
          mutatedCount > 0 ||
          targetPage.isClosed() ||
          /disconnected|target closed|browser has been closed|timeout/i.test(String(err))
        ) {
          const interruption = recordInterruption(store, tab, dispatch, primaryOrigin, "fill_form", reasonCode,
            targetPage.isClosed() ? "target_closed" : /aborted/i.test(String(err)) ? "request_aborted" :
              /disconnected/i.test(String(err)) ? "disconnected" : "post_dispatch_timeout", startedAt);
          throw new HansonError(
            "UNKNOWN_OUTCOME",
            mutatedCount > 0
              ? `Form fill failed after mutating ${mutatedCount} of ${resolvedFields.length} fields. Inspect the live page before retrying.`
              : "Form fill was interrupted before confirmation. Inspect the live page before retrying.",
            {
              operationId: dispatch ?? null,
              origin: primaryOrigin,
              action: "fill_form",
              targetSummary: formTargetSummary,
              mutatedFields: mutatedCount,
              totalFields: resolvedFields.length,
              ...interruption,
            },
          );
        }
        complete();
        throw classifyPlaywrightInteractionError(err, primaryOrigin, "fill_form");
      }

      const finalUrl = targetPage.url();
      const finalOrigin = safeCanonicalOrigin(finalUrl);
      if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
        await resetPageToBlank(targetPage);
        throw new HansonError("ORIGIN_NOT_ALLOWED", "Form fill navigated to a disallowed origin", {
          origin: finalOrigin,
        });
      }
      const openPopups = await summarizeOpenPopups(tab);
      return {
        executed: true,
        status: "executed",
        ...(action.approvalId ? { approvalId: action.approvalId } : {}),
        url: finalUrl,
        origin: finalOrigin,
        reasonCode,
        filledFields: resolvedFields.length,
        message: `Filled ${resolvedFields.length} form ${resolvedFields.length === 1 ? "field" : "fields"}`,
        ...(openPopups.length > 0 ? { openPopups } : {}),
      };
    } finally {
      for (const item of resolvedFields) {
        if (item.shouldDispose) {
          await item.handle.dispose().catch(() => {});
        }
      }
    }
  }

  // Governed, bounded, secret-redacted JS `evaluate` primitive (respects Read & Write policy,
  // strips secret/password fields, uses CDP Runtime.evaluate with real timeout when available).
  if (action.type === "evaluate") {
    const rawExpression = (action.expression ?? action.value ?? "").trim();
    if (!rawExpression) {
      throw new HansonError("VALIDATION_ERROR", 'Action "evaluate" requires a non-empty expression');
    }
    if (rawExpression.length > MAX_EVALUATE_EXPRESSION_CHARS) {
      throw new HansonError(
        "VALIDATION_ERROR",
        `Evaluation expression exceeds maximum length (${MAX_EVALUATE_EXPRESSION_CHARS} chars)`,
      );
    }
    if (BLOCKED_EVALUATE_PATTERN.test(rawExpression)) {
      throw new HansonError(
        "FORBIDDEN",
        "Direct access to cookies, web storage, credentials, clipboard, or marked secret fields is blocked in evaluate.",
        { origin: pageOrigin, actionType: "evaluate", reasonCode: "EVALUATE_SENSITIVE_ACCESS_BLOCKED" },
      );
    }

    // Fail closed if the page or any same-origin frame currently holds non-empty password,
    // secret-tagged, or payment-card inputs so an evaluated script can never read and encode/clear them.
    const hasLivePopulatedSecretField = async (): Promise<boolean> => {
      const checkFrames =
        typeof targetPage.frames === "function" ? targetPage.frames() : [targetPage.mainFrame()];
      for (const frame of checkFrames) {
        if (frame.isDetached?.()) continue;
        const fOrigin = safeCanonicalOrigin(typeof frame.url === "function" ? frame.url() : "");
        if (fOrigin !== pageOrigin) continue;
        const populated = await frame
          .evaluate(() => {
            const secretEls = document.querySelectorAll(
              'input[type="password"], [data-hansonhub-secret-field="1"], [autocomplete*="cc-number" i], [autocomplete*="cc-csc" i], [autocomplete*="cc-exp" i], [autocomplete*="current-password" i], [autocomplete*="new-password" i]',
            );
            for (const el of Array.from(secretEls)) {
              if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
                if ((el.value ?? "").length > 0) return true;
              } else if (el instanceof HTMLElement && el.isContentEditable) {
                if ((el.textContent ?? "").trim().length > 0) return true;
              }
            }
            return false;
          })
          .catch(() => true);
        if (populated) return true;
      }
      return false;
    };
    if (await hasLivePopulatedSecretField()) {
      throw new HansonError(
        "FORBIDDEN",
        "Page evaluation is blocked while a secret, password, or card field contains data.",
        { origin: pageOrigin, actionType: "evaluate", reasonCode: "SECRET_FIELD_TARGET_BLOCKED" },
      );
    }

    await beforeDispatch?.(targetPage);
    const { reasonCode } = enforceInteractionPolicy({
      policy,
      store,
      clientId,
      profileId,
      currentUrl: pageUrl,
      currentOrigin: pageOrigin,
      action,
      dashboardBaseUrl,
    });

    await emitVisual({
      type: "evaluate",
      label: buildSafeAgentActionLabel({ type: "evaluate" }),
    });

    const evalTimeoutMs = clampInt(action.timeoutMs, 100, MAX_EVALUATE_TIMEOUT_MS, 3_000);
    const runEval = async (): Promise<{ serialized: string; secrets: string[] }> => {
      const wrappedSource = `(async () => {
        const __collectSecrets = () => {
          const vals = [];
          for (const el of Array.from(document.querySelectorAll('input[type="password"], [data-hansonhub-secret-field="1"], [autocomplete*="cc-" i]'))) {
            if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.value && el.value.length >= 3) {
              vals.push(el.value);
            } else if (el instanceof HTMLElement && el.isContentEditable) {
              const t = (el.textContent || "").trim();
              if (t.length >= 3) vals.push(t);
            }
          }
          return vals;
        };
        const __preSecrets = __collectSecrets();
        const __serialize = (val) => {
          if (val === undefined) return "undefined";
          if (typeof val === "string") return val;
          try {
            const seen = new WeakSet();
            return JSON.stringify(val, (_k, v) => {
              if (typeof v === "bigint") return v.toString();
              if (typeof v === "object" && v !== null) {
                if (seen.has(v)) return "[Circular]";
                seen.add(v);
              }
              return v;
            });
          } catch {
            return String(val);
          }
        };
        const __raw = await (async () => {
          const __candidate = (${rawExpression});
          return typeof __candidate === "function" ? await __candidate() : __candidate;
        })();
        return { serialized: __serialize(__raw), secrets: Array.from(new Set([...__preSecrets, ...__collectSecrets()])) };
      })()`;

      const ctx = typeof targetPage.context === "function" ? targetPage.context() : null;
      if (ctx && typeof ctx.newCDPSession === "function") {
        const cdp = await ctx.newCDPSession(targetPage);
        try {
          const res = (await cdp.send("Runtime.evaluate", {
            expression: wrappedSource,
            returnByValue: true,
            awaitPromise: true,
            timeout: evalTimeoutMs,
          })) as {
            result?: { value?: { serialized?: string; secrets?: string[] } };
            exceptionDetails?: { text?: string; exception?: { description?: string } };
          };
          if (res.exceptionDetails) {
            const detail =
              res.exceptionDetails.exception?.description ||
              res.exceptionDetails.text ||
              "JavaScript evaluation threw an exception";
            throw new HansonError(
              "VALIDATION_ERROR",
              `Page evaluation failed: ${redactSensitiveValue(detail.slice(0, 200))}`,
              { origin: pageOrigin, actionType: "evaluate", reasonCode: "EVALUATE_EXCEPTION" },
            );
          }
          const value = res.result?.value;
          return {
            serialized: typeof value?.serialized === "string" ? value.serialized : "undefined",
            secrets: Array.isArray(value?.secrets) ? value.secrets.filter((s): s is string => typeof s === "string") : [],
          };
        } finally {
          await cdp.detach().catch(() => {});
        }
      }

      // Mock-safe fallback when page.context().newCDPSession is unavailable (e.g. unit test mocks).
      const evaluated = await targetPage.evaluate(
        async (expr: string) => {
          const secrets: string[] = [];
          for (const el of Array.from(
            document.querySelectorAll('input[type="password"], [data-hansonhub-secret-field="1"]'),
          )) {
            if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.value.length >= 3) {
              secrets.push(el.value);
            }
          }
          const fn = new Function(`return (${expr});`) as () => unknown;
          const candidate = fn();
          const out = typeof candidate === "function" ? await (candidate as () => unknown)() : await candidate;
          const serialized =
            out === undefined
              ? "undefined"
              : typeof out === "string"
                ? out
                : JSON.stringify(out);
          return { serialized: serialized ?? "undefined", secrets };
        },
        rawExpression,
      );
      return evaluated;
    };

    const startedAt = performance.now();
    const evalTargetSummary = summarizeActionTarget(action);
    const dispatch = store?.recovery?.begin(profileId, clientId, pageOrigin, {
      ask: consumedApproval(reasonCode), tabId: tab.tabId,
      action: "evaluate",
      targetSummary: evalTargetSummary,
    });
    const complete = () => {
      if (dispatch) store?.recovery?.finish(profileId, dispatch);
    };

    let evalOutput: { serialized: string; secrets: string[] };
    try {
      assertRequestNotAborted("evaluate");
      evalOutput = await (tab.humanActivity ? tab.humanActivity.runAsAgent(runEval) : runEval());
      complete();
    } catch (err) {
      if (isHansonError(err) && err.code === "VALIDATION_ERROR") {
        complete();
        throw err;
      }
      if (
        targetPage.isClosed() ||
        /disconnected|target closed|browser has been closed|timeout|execution context|aborted/i.test(String(err)) ||
        (isHansonError(err) && (err.code === "REQUEST_ABORTED" || err.code === "UNKNOWN_OUTCOME"))
      ) {
        const interruption = recordInterruption(store, tab, dispatch, pageOrigin, "evaluate", reasonCode,
          targetPage.isClosed() ? "target_closed" : /aborted/i.test(String(err)) ? "request_aborted" :
            /disconnected/i.test(String(err)) ? "disconnected" : "post_dispatch_timeout", startedAt);
        throw new HansonError(
          "UNKNOWN_OUTCOME",
          "Page evaluation was interrupted before completion. Inspect the live page before retrying.",
          {
            operationId: dispatch ?? null,
            origin: pageOrigin,
            action: "evaluate",
            targetSummary: evalTargetSummary,
            ...interruption,
          },
        );
      }
      complete();
      throw classifyPlaywrightInteractionError(err, pageOrigin, "evaluate");
    }

    const finalUrl = targetPage.url();
    const finalOrigin = safeCanonicalOrigin(finalUrl);
    if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
      await resetPageToBlank(targetPage);
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during evaluate", {
        origin: finalOrigin,
      });
    }

    const pageScan = await scanPageRedactions(targetPage).catch(() => null);
    if (!pageScan) {
      throw new HansonError(
        "BROWSER_UNAVAILABLE",
        "Could not verify secret redaction for evaluate output",
        { origin: finalOrigin, actionType: "evaluate", reasonCode: "REDACTION_SCAN_FAILED" },
      );
    }
    let cleanResult = evalOutput.serialized;
    for (const secret of evalOutput.secrets) {
      if (secret && cleanResult.includes(secret)) {
        cleanResult = cleanResult.split(secret).join("[REDACTED]");
      }
    }
    cleanResult = applyPageRedactions(cleanResult, pageScan);
    cleanResult = redactSensitiveValue(cleanResult);
    const evaluateTruncated = cleanResult.length > MAX_EVALUATE_OUTPUT_CHARS;
    if (evaluateTruncated) {
      cleanResult = cleanResult.slice(0, MAX_EVALUATE_OUTPUT_CHARS);
    }

    return {
      executed: true,
      status: "executed",
      ...(action.approvalId ? { approvalId: action.approvalId } : {}),
      url: finalUrl,
      origin: finalOrigin,
      reasonCode,
      message: evaluateTruncated
        ? `Evaluation completed (output truncated to ${MAX_EVALUATE_OUTPUT_CHARS} chars)`
        : "Evaluation completed",
      evaluateResult: cleanResult,
      evaluateTruncated,
    };
  }

  if (action.type === "scroll" || action.type === "wheel") {
    return executeScrollInteraction(params, targetPage, pageUrl, pageOrigin, timeoutMs, emitVisual);
  }

  // Page-level native JS `dialog` primitive (handles pending alert/confirm/prompt or arms next dialog).
  if (action.type === "dialog") {
    const { reasonCode } = enforceInteractionPolicy({
      policy,
      store,
      clientId,
      profileId,
      currentUrl: pageUrl,
      currentOrigin: pageOrigin,
      action,
      dashboardBaseUrl,
    });

    const dialogAction: "accept" | "dismiss" =
      action.dialogAction ?? (action.value?.trim().toLowerCase() === "dismiss" ? "dismiss" : "accept");
    const promptText =
      action.promptText !== undefined
        ? action.promptText
        : action.dialogAction !== undefined
          ? action.value
          : undefined;

    if (tab.pendingDialog) {
      assertRequestNotAborted("dialog");
      const dialog = tab.pendingDialog;
      tab.pendingDialog = null;
      const dialogType = dialog.type();
      const dialogMessage = dialog.message().slice(0, 240);
      if (dialogAction === "accept") {
        await dialog.accept(promptText);
      } else {
        await dialog.dismiss();
      }
      tab.lastHandledDialog = { dialogType, message: dialogMessage, action: dialogAction };

      return {
        executed: true,
        status: "executed",
        ...(action.approvalId ? { approvalId: action.approvalId } : {}),
        url: pageUrl,
        origin: pageOrigin,
        reasonCode,
        message: `Handled active ${dialogType} dialog (${dialogAction})`,
        dialogReceipt: {
          action: dialogAction,
          handled: true,
          armed: false,
          dialogType,
          message: dialogMessage,
        },
      };
    }

    assertRequestNotAborted("dialog");
    tab.armedDialog = { action: dialogAction, promptText };
    return {
      executed: true,
      status: "executed",
      ...(action.approvalId ? { approvalId: action.approvalId } : {}),
      url: pageUrl,
      origin: pageOrigin,
      reasonCode,
      message: `Armed next-dialog handler (${dialogAction})`,
      dialogReceipt: {
        action: dialogAction,
        handled: false,
        armed: true,
      },
    };
  }

  // Post-verified cleanup of one client-owned managed staged capture to keep disk usage flat
  // across multi-hundred-GB / 1 TB multi-file folder transfers.
  if (action.type === "cleanup_staged_file") {
    if (!homeDir) {
      throw new HansonError("INTERNAL_ERROR", "Staging home directory is not configured");
    }
    const targetPath = action.stagingPath?.trim() || action.stagingPaths?.[0]?.trim() || "";
    if (!targetPath) {
      throw new HansonError("VALIDATION_ERROR", "cleanup_staged_file requires stagingPath");
    }
    const navDecision = policy.evaluateNavigation(clientId, profileId, pageUrl);
    if (!navDecision.allowed) {
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Current page origin is not authorized", {
        origin: navDecision.origin ?? pageOrigin,
        reasonCode: navDecision.reasonCode,
      });
    }
    enforceInteractionPolicy({
      policy,
      store,
      clientId,
      profileId,
      currentUrl: pageUrl,
      currentOrigin: pageOrigin,
      action,
      dashboardBaseUrl,
    });
    const canCleanSourceOrigin = (sourceOrigin: string): boolean =>
      policy.evaluateNavigation(clientId, profileId, sourceOrigin).allowed &&
      resolveEffectiveFilePolicy({ store, profileId, clientId, origin: sourceOrigin }).enabled;
    const cleanupReceipt = removeOwnedStagedFile({
      homeDir,
      profileId,
      clientId,
      stagingPath: targetPath,
      canUseSourceOrigin: canCleanSourceOrigin,
    });
    return {
      executed: true,
      status: "executed",
      url: pageUrl,
      origin: pageOrigin,
      reasonCode: "CLEANED_UP",
      message: `Removed staged capture '${cleanupReceipt.stagingRelativePath}' (freed ${formatReadableBytes(cleanupReceipt.freedBytes)})`,
      cleanupReceipt,
    };
  }

  const canUseSourceOrigin = (sourceOrigin: string): boolean =>
    policy.evaluateNavigation(clientId, profileId, sourceOrigin).allowed &&
    resolveEffectiveFilePolicy({ store, profileId, clientId, origin: sourceOrigin }).enabled;

  // Opt-in staging gate for sandboxed local file uploads and download capture.
  // Check pageOrigin OR any site-level override (for cross-origin target iframes) before resolving target handle.
  if (action.type === "upload_file" || action.type === "capture_download") {
    const pagePolicy = resolveEffectiveFilePolicy({ store, profileId, clientId, origin: pageOrigin });
    const anyFileAccess =
      pagePolicy.enabled ||
      hasAnyEffectiveFileAccess({ store, policy, profileId, clientId });
    if (!anyFileAccess) {
      throw new HansonError(
        "FORBIDDEN",
        "Local staging is disabled for this profile. Enable Files to allow sandboxed uploads or downloads.",
        {
          origin: pageOrigin,
          reasonCode: "STAGING_DISABLED",
        }
      );
    }
    if (!homeDir) {
      throw new HansonError("INTERNAL_ERROR", "Staging home directory is not configured");
    }
  }

  // Validate staged upload path syntax, containment, and provenance before resolving target frame
  // so bad paths never burn approvals; target-frame size limits are enforced once targetUrl is resolved.
  let rawUploadPaths: string[] = [];
  if (action.type === "upload_file" && homeDir) {
    rawUploadPaths = normalizeUploadStagingPaths(action);
    if (rawUploadPaths.length === 0) {
      throw new HansonError("VALIDATION_ERROR", "Missing staged upload path");
    }
    const hardCap =
      action.maxBytes !== undefined
        ? Math.min(MAX_CONFIGURABLE_STAGING_FILE_BYTES, action.maxBytes)
        : MAX_CONFIGURABLE_STAGING_FILE_BYTES;
    let combinedBytes = 0;
    for (const rawPath of rawUploadPaths) {
      const staged = resolveStagedUploadFile(homeDir, rawPath, hardCap, {
        profileId,
        clientId,
        canUseSourceOrigin,
      });
      combinedBytes += staged.bytes;
      if (combinedBytes > hardCap) {
        throw new HansonError(
          "VALIDATION_ERROR",
          "Combined staged upload files exceed maximum allowed upload size",
          { reasonCode: "STAGING_FILE_TOO_LARGE", bytes: combinedBytes, maxBytes: hardCap }
        );
      }
    }
  }

  // `Files`-gated PDF printing via CDP `Page.printToPDF`, masking secret/challenge elements.
  if (action.type === "print_to_pdf") {
    const filePolicy = resolveEffectiveFilePolicy({ store, profileId, clientId, origin: pageOrigin });
    if (!filePolicy.enabled) {
      throw new HansonError(
        "FORBIDDEN",
        "Local staging is disabled for this profile. Enable Files to print pages to PDF.",
        { origin: pageOrigin, reasonCode: "STAGING_DISABLED" },
      );
    }
    if (!homeDir) {
      throw new HansonError("INTERNAL_ERROR", "Staging home directory is not configured");
    }
    await beforeDispatch?.(targetPage);
    const { reasonCode } = enforceInteractionPolicy({
      policy,
      store,
      clientId,
      profileId,
      currentUrl: pageUrl,
      currentOrigin: pageOrigin,
      action,
      dashboardBaseUrl,
    });

    const maskSelector = `[data-hansonhub-secret-field="1"],[data-hansonhub-challenge-redact="1"],${QR_CHALLENGE_SELECTOR},${PUSH_CHALLENGE_SELECTOR},input[type="password"]`;
    const ctx = typeof targetPage.context === "function" ? targetPage.context() : null;
    if (!ctx || typeof ctx.newCDPSession !== "function") {
      throw new HansonError("BROWSER_UNAVAILABLE", "CDP session unavailable for print_to_pdf");
    }
    const cdp = await ctx.newCDPSession(targetPage);
    let pdfBuffer: Buffer;
    try {
      await targetPage
        .evaluate((sel: string) => {
          for (const el of Array.from(document.querySelectorAll(sel))) {
            if (!(el instanceof HTMLElement)) continue;
            el.setAttribute("data-hh-pdf-orig-style", el.getAttribute("style") ?? "");
            el.style.setProperty("visibility", "hidden", "important");
            if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
              el.setAttribute("data-hh-pdf-orig-val", el.value);
              el.value = "";
            }
          }
        }, maskSelector)
        .catch(() => {});
      const pdfResult = await cdp.send("Page.printToPDF", { printBackground: true });
      pdfBuffer = Buffer.from(pdfResult.data, "base64");
    } finally {
      await targetPage
        .evaluate(() => {
          for (const el of Array.from(document.querySelectorAll("[data-hh-pdf-orig-style]"))) {
            if (!(el instanceof HTMLElement)) continue;
            const origStyle = el.getAttribute("data-hh-pdf-orig-style") ?? "";
            if (origStyle) el.setAttribute("style", origStyle);
            else el.removeAttribute("style");
            el.removeAttribute("data-hh-pdf-orig-style");
            if (el.hasAttribute("data-hh-pdf-orig-val")) {
              if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
                el.value = el.getAttribute("data-hh-pdf-orig-val") ?? "";
              }
              el.removeAttribute("data-hh-pdf-orig-val");
            }
          }
        })
        .catch(() => {});
      await cdp.detach().catch(() => {});
    }

    const effectiveMaxBytes =
      action.maxBytes !== undefined
        ? Math.min(filePolicy.maxFileBytes ?? MAX_CONFIGURABLE_STAGING_FILE_BYTES, action.maxBytes)
        : (filePolicy.maxFileBytes ?? MAX_CONFIGURABLE_STAGING_FILE_BYTES);
    const titleBase = (await targetPage.title().catch(() => "page"))
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "page";
    const filename = `${titleBase}.pdf`;
    const downloadReceipt = await saveCapturedDownload({
      homeDir,
      profileId,
      clientId,
      origin: pageOrigin,
      maxBytes: effectiveMaxBytes,
      diskReserveBytes: filePolicy.diskReserveBytes,
      retentionMs: filePolicy.retentionMs,
      download: {
        suggestedFilename: () => filename,
        isStreamingCdp: true,
        expectedBytes: pdfBuffer.byteLength,
        createReadStream: async () => Readable.from([pdfBuffer]),
        cancel: async () => {},
        delete: async () => {},
      },
    });
    return {
      executed: true,
      status: "executed",
      url: pageUrl,
      origin: pageOrigin,
      reasonCode,
      message: `Printed page to PDF '${downloadReceipt.filename}' (${downloadReceipt.bytes} bytes)`,
      downloadReceipt,
    };
  }

  const hasSelector = action.selector.trim().length > 0;
  const hasCoords = action.x !== undefined && action.y !== undefined;
  const hasTextFallback = Boolean(action.text && action.text.trim().length > 0);
  const runAgentInput = <T>(fn: () => Promise<T>): Promise<T> => {
    assertRequestNotAborted("browser input");
    return tab.humanActivity ? tab.humanActivity.runAsAgent(fn) : fn();
  };

  // Selector-optional page-level `press` (inspects `document.activeElement` for submit/secret gating).
  if (action.type === "press" && !hasSelector && !hasCoords && !hasTextFallback) {
    const rawKey = action.key ?? action.value ?? "Enter";
    const key = combineKeyWithModifiers(rawKey, action.modifiers);
    const activeInfo = await inspectInPageCopyOrActive(targetPage, "check_active", MAX_COPY_CHARS);
    if (activeInfo.isPaymentFrame) {
      throw buildSecretTargetError(true, pageOrigin, "press");
    }
    if (activeInfo.blockedSecret && !isSafeSecretFieldNavKey(rawKey, action.modifiers)) {
      throw buildSecretTargetError(false, pageOrigin, "press");
    }
    const implicitSubmit =
      (isEnterSubmitKey(rawKey) && (activeInfo.implicitSubmit || PAYMENT_SUBMIT_PATTERN.test(activeInfo.label))) ||
      (isActivationKey(rawKey) && DELETE_ACTION_PATTERN.test(activeInfo.activationLabel ?? ""));
    const sensitiveCategory = detectSensitiveActionCategory("press", activeInfo.label);
    await beforeDispatch?.(targetPage);
    const { reasonCode } = enforceInteractionPolicy({
      policy,
      store,
      clientId,
      profileId,
      currentUrl: pageUrl,
      currentOrigin: pageOrigin,
      action,
      dashboardBaseUrl,
      actionCategory: sensitiveCategory ?? (implicitSubmit ? "submit" : undefined),
    });
    await emitVisual({
      type: "press",
      label: buildSafeAgentActionLabel({ type: "press", key }),
    });
    const dispatch = store?.recovery?.begin(profileId, clientId, pageOrigin, {
      ask: consumedApproval(reasonCode), tabId: tab.tabId,
      action: "press",
      targetSummary: summarizeActionTarget(action),
    });
    const complete = () => {
      if (dispatch) store?.recovery?.finish(profileId, dispatch);
    };
    try {
      assertRequestNotAborted("press");
      await runAgentInput(() => targetPage.keyboard.press(key));
      complete();
    } catch (err) {
      complete();
      throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
    }
    const finalUrl = targetPage.url();
    const finalOrigin = safeCanonicalOrigin(finalUrl);
    if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
      await resetPageToBlank(targetPage);
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during press", {
        origin: finalOrigin,
      });
    }
    const openPopups = await summarizeOpenPopups(tab);
    return {
      executed: true,
      status: "executed",
      ...(action.approvalId ? { approvalId: action.approvalId } : {}),
      url: finalUrl,
      origin: finalOrigin,
      reasonCode,
      message: `Pressed key '${key}'`,
      ...(openPopups.length > 0 ? { openPopups } : {}),
    };
  }

  // Page-level / focused `copy` (strictly in-page DOM selection or non-secret input value; NEVER host OS clipboard).
  if (action.type === "copy" && !hasSelector && !hasCoords && !hasTextFallback) {
    const { reasonCode } = enforceInteractionPolicy({
      policy,
      store,
      clientId,
      profileId,
      currentUrl: pageUrl,
      currentOrigin: pageOrigin,
      action,
      dashboardBaseUrl,
    });
    const outcome = await inspectInPageCopyOrActive(targetPage, "copy", MAX_COPY_CHARS);
    if (outcome.blockedSecret) {
      throw buildSecretTargetError(outcome.isPaymentFrame, pageOrigin, "copy");
    }
    return {
      executed: true,
      status: "executed",
      url: pageUrl,
      origin: pageOrigin,
      reasonCode,
      message: outcome.text.slice(0, MAX_COPY_CHARS),
    };
  }

  // Page-level / focused `paste`:
  // - When `value` is provided: inserts text via CDP `Input.insertText` (strictly refuses secret/payment targets).
  // - When `value` is omitted: blind host OS-clipboard paste (`Meta+v` / `Control+v`, zero LLM exposure);
  //   refuses payment frames and governs secret/password targets via `Secrets & sign-in` (`block`/`ask`/`allow`).
  if (action.type === "paste" && !hasSelector && !hasCoords && !hasTextFallback) {
    const isBlindClipboard = action.value === undefined;
    const pasteText = action.value ?? "";
    if (!isBlindClipboard && pasteText.length > MAX_PASTE_CHARS) {
      throw new HansonError(
        "VALIDATION_ERROR",
        `Paste text exceeds maximum length (${MAX_PASTE_CHARS} chars)`,
        { reasonCode: "PASTE_TOO_LARGE", maxChars: MAX_PASTE_CHARS },
      );
    }
    const activeInfo = await inspectInPageCopyOrActive(targetPage, "check_active", MAX_COPY_CHARS);
    if (activeInfo.isPaymentFrame) {
      throw buildSecretTargetError(true, pageOrigin, "paste");
    }
    let forceSecretPasteApproval = false;
    if (isBlindClipboard) {
      // Host OS clipboard may hold credentials/tokens: ALWAYS govern via `Secrets & sign-in`
      // and always tag the pasted element redacted, even on non-password inputs.
      const gate = resolveBlindSecretPasteGate(policy, clientId, profileId, pageOrigin);
      if (gate === "block") {
        throw buildSecretTargetError(false, pageOrigin, "paste");
      }
      forceSecretPasteApproval = gate === "ask";
    } else if (activeInfo.blockedSecret) {
      throw buildSecretTargetError(false, pageOrigin, "paste");
    }
    const sensitiveCategory = detectSensitiveActionCategory("paste", activeInfo.label);
    await beforeDispatch?.(targetPage);
    const { reasonCode } = enforceInteractionPolicy({
      policy,
      store,
      clientId,
      profileId,
      currentUrl: pageUrl,
      currentOrigin: pageOrigin,
      action: { ...action, redact: true },
      dashboardBaseUrl,
      actionCategory: sensitiveCategory,
      ...(forceSecretPasteApproval
        ? {
            forceApproval: true,
            forceApprovalReasonCode: "AGENT_SECRETS_CONSENT_REQUIRED",
            forceApprovalSummary: activeInfo.blockedSecret
              ? "Blind clipboard paste into secret field"
              : "Blind clipboard paste from host clipboard",
          }
        : {}),
    });
    const dispatch = store?.recovery?.begin(profileId, clientId, pageOrigin, {
      ask: consumedApproval(reasonCode), tabId: tab.tabId,
      action: "paste",
      targetSummary: summarizeActionTarget(action),
    });
    const complete = () => {
      if (dispatch) store?.recovery?.finish(profileId, dispatch);
    };
    try {
      assertRequestNotAborted("paste");
      await runAgentInput(async () => {
        if (isBlindClipboard) {
          await markSecretFieldRedacted(targetPage);
          await pasteBlindClipboardViaKeyboard(targetPage);
          await markSecretFieldRedacted(targetPage);
        } else {
          await insertTextViaCdp(targetPage, pasteText);
        }
      });
      complete();
    } catch (err) {
      complete();
      throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
    }
    const finalUrl = targetPage.url();
    const finalOrigin = safeCanonicalOrigin(finalUrl);
    if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
      await resetPageToBlank(targetPage);
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during paste", {
        origin: finalOrigin,
      });
    }
    return {
      executed: true,
      status: "executed",
      ...(action.approvalId ? { approvalId: action.approvalId } : {}),
      url: finalUrl,
      origin: finalOrigin,
      reasonCode,
      message: isBlindClipboard
        ? "Pasted host clipboard blindly into active element"
        : "Pasted text into active element",
    };
  }

  // Coordinate-scoped pointer actions with mandatory server-side `elementFromPoint(x, y)` hit-testing.
  if (
    !hasSelector &&
    hasCoords &&
    ["click", "double_click", "hover", "right_click", "drag", "copy", "paste", "check", "uncheck"].includes(action.type)
  ) {
    const px = action.x!;
    const py = action.y!;
    const hit = await inspectPointHit(targetPage, px, py);
    if (hit.outOfBounds) {
      throw new HansonError(
        "VALIDATION_ERROR",
        `Pointer coordinates (${px}, ${py}) are outside active viewport bounds (${hit.viewportWidth}x${hit.viewportHeight})`,
        { reasonCode: "COORDINATES_OUT_OF_BOUNDS", x: px, y: py },
      );
    }
    const isCoordBlindPaste = action.type === "paste" && action.value === undefined;
    let forceCoordSecretPasteApproval = false;
    if (hit.isPaymentFrame && action.type !== "hover") {
      throw buildSecretTargetError(true, pageOrigin, action.type);
    }
    if (isCoordBlindPaste) {
      const gate = resolveBlindSecretPasteGate(policy, clientId, profileId, pageOrigin);
      if (gate === "block") {
        throw buildSecretTargetError(false, pageOrigin, action.type);
      }
      forceCoordSecretPasteApproval = gate === "ask";
    } else if (hit.blockedSecret && action.type !== "hover") {
      throw buildSecretTargetError(hit.isPaymentFrame, pageOrigin, action.type);
    }
    if (action.type === "paste" && !isCoordBlindPaste && (action.value ?? "").length > MAX_PASTE_CHARS) {
      throw new HansonError(
        "VALIDATION_ERROR",
        `Paste text exceeds maximum length (${MAX_PASTE_CHARS} chars)`,
        { reasonCode: "PASTE_TOO_LARGE", maxChars: MAX_PASTE_CHARS },
      );
    }
    let coordCheckHandle: TargetHandle | null = null;
    if (action.type === "check" || action.type === "uncheck") {
      if (typeof targetPage.evaluateHandle === "function") {
        const pointJsHandle = await targetPage
          .evaluateHandle(
            ({ x, y }) => {
              const el = document.elementFromPoint(x, y);
              if (!el) return null;
              return (
                el.closest('input[type="checkbox"], input[type="radio"], [role="checkbox"], [role="radio"], [role="switch"]') ??
                el
              );
            },
            { x: px, y: py },
          )
          .catch(() => null);
        coordCheckHandle = (pointJsHandle?.asElement() as TargetHandle | null) ?? null;
        if (!coordCheckHandle && pointJsHandle) {
          await pointJsHandle.dispose().catch(() => {});
        }
      }
      if (!coordCheckHandle) {
        throw new HansonError(
          "ELEMENT_NOT_INTERACTABLE",
          `No toggleable element found at coordinates (${px}, ${py})`,
          { origin: pageOrigin, actionType: action.type, reasonCode: "ELEMENT_NOT_INTERACTABLE" },
        );
      }
    }
    let dragDest: { destX: number; destY: number; box?: { x: number; y: number; width: number; height: number } } | null = null;
    try {
      if (action.type === "drag") {
        dragDest = await resolveDragDestination({
          page: targetPage,
          action,
          timeoutMs,
          pageOrigin,
          policy,
          clientId,
          profileId,
        });
      }

      const sensitiveCategory = detectSensitiveActionCategory(action.type, hit.label);
      const shouldEscalateSubmit =
        (action.type === "click" || action.type === "double_click") &&
        (hit.implicitSubmit || hit.paymentSubmit || DELETE_ACTION_PATTERN.test(hit.activationLabel ?? ""));
      await beforeDispatch?.(targetPage);
      const { reasonCode } = enforceInteractionPolicy({
        policy,
        store,
        clientId,
        profileId,
        currentUrl: pageUrl,
        currentOrigin: pageOrigin,
        action: action.type === "paste" ? { ...action, redact: true } : action,
        dashboardBaseUrl,
        actionCategory: sensitiveCategory ?? (shouldEscalateSubmit ? "submit" : undefined),
        ...(forceCoordSecretPasteApproval
          ? {
              forceApproval: true,
              forceApprovalReasonCode: "AGENT_SECRETS_CONSENT_REQUIRED",
              forceApprovalSummary: hit.blockedSecret
                ? "Blind clipboard paste into secret field"
                : "Blind clipboard paste from host clipboard",
            }
          : {}),
      });

      if (action.type === "copy") {
        const copied = await inspectInPageCopyOrActive(targetPage, "copy", MAX_COPY_CHARS);
        if (copied.blockedSecret) {
          throw buildSecretTargetError(copied.isPaymentFrame, pageOrigin, "copy");
        }
        return {
          executed: true,
          status: "executed",
          url: pageUrl,
          origin: pageOrigin,
          reasonCode,
          message: copied.text.slice(0, MAX_COPY_CHARS),
        };
      }

      if (action.type === "paste") {
        const pasteText = action.value ?? "";
        const dispatch = store?.recovery?.begin(profileId, clientId, pageOrigin, {
          ask: consumedApproval(reasonCode), tabId: tab.tabId,
          action: "paste",
          targetSummary: summarizeActionTarget({ ...action, redact: true }),
        });
        const complete = () => {
          if (dispatch) store?.recovery?.finish(profileId, dispatch);
        };
        try {
          assertRequestNotAborted("paste");
          await runAgentInput(async () => {
            await targetPage.mouse.click(px, py);
            if (isCoordBlindPaste) {
              await markSecretFieldRedacted(targetPage);
              await pasteBlindClipboardViaKeyboard(targetPage);
              await markSecretFieldRedacted(targetPage);
            } else {
              await insertTextViaCdp(targetPage, pasteText);
            }
          });
          complete();
        } catch (err) {
          complete();
          throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
        }
        const finalUrl = targetPage.url();
        const finalOrigin = safeCanonicalOrigin(finalUrl);
        if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
          await resetPageToBlank(targetPage);
          throw new HansonError("ORIGIN_NOT_ALLOWED", "Page navigated to a disallowed origin during paste", {
            origin: finalOrigin,
          });
        }
        return {
          executed: true,
          status: "executed",
          ...(action.approvalId ? { approvalId: action.approvalId } : {}),
          url: finalUrl,
          origin: finalOrigin,
          reasonCode,
          message: isCoordBlindPaste
            ? "Pasted host clipboard blindly at coordinates"
            : "Pasted text at coordinates",
        };
      }

      const isReadOnlyPointer = action.type === "hover";
      const dispatch = isReadOnlyPointer
        ? undefined
        : store?.recovery?.begin(profileId, clientId, pageOrigin, {
            ask: consumedApproval(reasonCode), tabId: tab.tabId,
            action: action.type,
            targetSummary: summarizeActionTarget(action),
          });
      const complete = () => {
        if (dispatch) store?.recovery?.finish(profileId, dispatch);
      };
      try {
        assertRequestNotAborted(action.type);
        await emitVisual({
          type:
            action.type === "hover" ||
            action.type === "click" ||
            action.type === "double_click" ||
            action.type === "right_click" ||
            action.type === "drag" ||
            action.type === "check" ||
            action.type === "uncheck"
              ? action.type
              : "click",
          label: buildSafeAgentActionLabel({ type: action.type }),
          x: px,
          y: py,
          ...(dragDest ? { toX: dragDest.destX, toY: dragDest.destY } : {}),
        });
        await runAgentInput(async () => {
          switch (action.type) {
            case "hover":
              await targetPage.mouse.move(px, py);
              break;
            case "click":
              await runWithHeldModifiers(targetPage, action.modifiers, () =>
                targetPage.mouse.click(px, py, { button: action.button ?? "left", clickCount: 1 }),
              );
              break;
            case "double_click":
              await runWithHeldModifiers(targetPage, action.modifiers, () =>
                targetPage.mouse.click(px, py, { button: action.button ?? "left", clickCount: 2 }),
              );
              break;
            case "right_click":
              await targetPage.mouse.click(px, py, { button: "right", clickCount: 1 });
              break;
            case "check":
              await applyCheckState(coordCheckHandle!, true, timeoutMs);
              break;
            case "uncheck":
              await applyCheckState(coordCheckHandle!, false, timeoutMs);
              break;
            case "drag": {
              const btn = action.button ?? "left";
              const destX = dragDest!.destX;
              const destY = dragDest!.destY;
              await targetPage.mouse.move(px, py);
              await targetPage.mouse.down({ button: btn });
              await targetPage.mouse.move(destX, destY, { steps: action.steps ?? 12 });
              await targetPage.mouse.up({ button: btn });
              break;
            }
          }
        });
        complete();
      } catch (err) {
        complete();
        throw classifyPlaywrightInteractionError(err, pageOrigin, action.type);
      }

      const finalUrl = targetPage.url();
      const finalOrigin = safeCanonicalOrigin(finalUrl);
      if (!finalOrigin || !policy.evaluateNavigation(clientId, profileId, finalUrl).allowed) {
        await resetPageToBlank(targetPage);
        throw new HansonError("ORIGIN_NOT_ALLOWED", "Interaction navigated to a disallowed origin", {
          origin: finalOrigin,
        });
      }
      const openPopups = await summarizeOpenPopups(tab);
      return {
        executed: true,
        status: "executed",
        ...(action.approvalId ? { approvalId: action.approvalId } : {}),
        url: finalUrl,
        origin: finalOrigin,
        reasonCode,
        message: `${action.type} executed at (${px}, ${py})`,
        ...(openPopups.length > 0 ? { openPopups } : {}),
      };
    } finally {
      if (coordCheckHandle) {
        await coordCheckHandle.dispose().catch(() => {});
      }
    }
  }

  const { handle, targetUrl } =
    !hasSelector && hasTextFallback
      ? await resolveTextTarget(targetPage, action.text!, action.type)
      : await resolveInteractionTarget(
          targetPage,
          action.selector,
          action.type,
          timeoutMs,
          canRead,
        );
  try {
    return await authorizeAndDispatch({
      tab,
      targetPage,
      policy,
      store,
      homeDir,
      action,
      dashboardBaseUrl,
      handle,
      targetUrl,
      timeoutMs,
      rawUploadPaths,
      canUseSourceOrigin,
      beforeDispatch,
      emitVisual,
    });
  } finally {
    if (!action.selector.startsWith("@e")) await handle.dispose().catch(() => {});
  }
}

/**
 * A best-effort, read-only signal for the center of an in-view click target in
 * the top-level document. No scroll, dispatch, raw DOM text or actionable locator
 * leaves the probe. Ambiguous hits are left to normal Playwright actionability.
 */

async function authorizeAndDispatch(params: {
  tab: OwnedClientTab;
  targetPage: Page;
  policy: IPolicyEvaluator;
  store?: IStateStore;
  homeDir?: string;
  action: InteractAction;
  dashboardBaseUrl?: string;
  handle: TargetHandle;
  targetUrl: string;
  timeoutMs: number;
  rawUploadPaths: string[];
  canUseSourceOrigin: (origin: string) => boolean;
  beforeDispatch?: (targetPage: Page) => Promise<void>;
  emitVisual: (overlay: ShowOverlayActionInput) => Promise<void>;
}): Promise<InteractResult> {
  const {
    tab,
    targetPage,
    policy,
    store,
    homeDir,
    action,
    dashboardBaseUrl,
    handle,
    targetUrl,
    timeoutMs,
    rawUploadPaths,
    canUseSourceOrigin,
    beforeDispatch,
    emitVisual,
  } = params;
  const { interceptor, clientId, profileId } = tab;

  const currentOrigin = safeCanonicalOrigin(targetUrl);
  if (!currentOrigin) {
    throw new HansonError("ORIGIN_NOT_ALLOWED", "Interaction target frame has no allowed origin", {
      reasonCode: "INVALID_URL",
    });
  }
  const currentUrl = targetUrl;

  const uploadValidationCtx: UploadValidationContext = {
    homeDir,
    store,
    profileId,
    clientId,
    action,
    rawUploadPaths,
    canUseSourceOrigin,
  };

  // Validate actual target-frame Files permission and size bounds BEFORE approval consumption.
  let preflightUploadInfo:
    | { combinedBytes: number; autoAllowLimit: number | null }
    | null = null;
  if (action.type === "upload_file") {
    const checked = revalidateUploadsForOrigin(uploadValidationCtx, currentOrigin, {
      enforceAutoAllow: false,
    });
    preflightUploadInfo = {
      combinedBytes: checked.combinedBytes,
      autoAllowLimit: checked.autoAllowLimit,
    };
  } else if (action.type === "capture_download") {
    const destPolicy = resolveEffectiveFilePolicy({ store, profileId, clientId, origin: currentOrigin });
    if (!destPolicy.enabled) {
      throw new HansonError(
        "FORBIDDEN",
        "Local staging is disabled for this origin.",
        { origin: currentOrigin, reasonCode: "STAGING_DISABLED" },
      );
    }
  }

  // A confirmed pointer obstruction is known not to have dispatched. Report it
  // before consuming a one-use approval or creating an unknown-outcome record,
  // and only when this caller is allowed to read the currently owned document.
  if (action.type === "click" && targetPage.url() === currentUrl &&
      policy.evaluateNavigation(clientId, profileId, currentUrl).allowed) {
    const overlay = await inspectClickOverlay(handle, currentOrigin);
    if (overlay && targetPage.url() === currentUrl &&
        policy.evaluateNavigation(clientId, profileId, currentUrl).allowed) {
      throw new HansonError(
        "BLOCKED_BY_OVERLAY",
        "A dialog blocks the target before any click. Inspect the page before choosing what to do.",
        {
          origin: currentOrigin,
          actionType: "click",
          reasonCode: "BLOCKED_BY_OVERLAY",
          overlayKind: overlay.kind,
          overlayHasForm: overlay.hasForm,
          ...(overlay.dismissLabels ? { possibleDismissLabels: overlay.dismissLabels } : {}),
        }
      );
    }
  }

  // Automatically treat paste and password inputs as redacted so approval cards/summaries and visual overlays never expose secrets.
  let effectiveAction = action;
  if (action.type === "paste" && !action.redact) {
    effectiveAction = { ...action, redact: true };
  } else if (action.type === "fill" && !action.redact) {
    const isPasswordTarget = await handle
      .evaluate((el) => {
        if (!(el instanceof HTMLInputElement)) return false;
        const t = el.type.toLowerCase();
        const ac = (el.getAttribute("autocomplete") ?? "").toLowerCase();
        return t === "password" || ac.includes("password");
      })
      .catch(() => false);
    if (isPasswordTarget) {
      effectiveAction = { ...action, redact: true };
    }
  }

  const rawTarget = await handle.evaluate(el => {
    const control = el.closest('button, a, [role="button"], [role="menuitem"], input[type="button"]');
    const label = control?.getAttribute("aria-label") || (control?.tagName === "INPUT"
      ? control.getAttribute("value") : control?.textContent) || control?.getAttribute("title");
    return {
      target: [el.id, el.getAttribute("name"), el.getAttribute("aria-label"),
        el.tagName === "BUTTON" ? el.textContent?.slice(0, 100) : ""].join(" "),
      activationLabel: label?.trim().slice(0, 120) ?? "",
    };
  }).catch(() => null);
  const target = rawTarget?.target ?? "";
  const destination=action.type==="capture_download" && action.destination && homeDir
    ? resolveDestination(homeDir,action.destination,profileId,clientId,currentOrigin) : undefined;
  if (destination) effectiveAction={...effectiveAction,destinationBinding:JSON.stringify(destination)};
  // Fix Principle #2 false positive: clicking a text input inside a form or right-clicking never submits a form.
  // Only clicking an explicit submit/image button (or payment CTA), or pressing Enter inside a form input/button,
  // counts as an implicit submit.
  const isEnterPress =
    action.type === "press" && isEnterSubmitKey(action.key ?? action.value ?? "Enter");
  const isClick = action.type === "click" || action.type === "double_click";
  const implicitSubmit =
    ((isClick || (action.type === "press" && isActivationKey(action.key ?? action.value ?? "Enter"))) &&
      DELETE_ACTION_PATTERN.test(rawTarget?.activationLabel ?? "")) ||
    (isClick || isEnterPress) &&
    (PAYMENT_SUBMIT_PATTERN.test(target) ||
      (await handle
        .evaluate((el, enterPress) => {
          if (el instanceof HTMLButtonElement) {
            return Boolean(el.form) && (el.type === "submit" || !el.getAttribute("type"));
          }
          if (el instanceof HTMLInputElement && Boolean(el.form)) {
            if (el.type === "submit" || el.type === "image") return true;
            if (
              enterPress &&
              (el.type === "text" ||
                el.type === "email" ||
                el.type === "search" ||
                el.type === "url" ||
                el.type === "tel" ||
                el.type === "number" ||
                el.type === "password")
            ) {
              return true;
            }
          }
          return false;
        }, isEnterPress)
        .catch(() => false)));
  const sensitiveCategory = detectSensitiveActionCategory(
    effectiveAction.type,
    rawTarget?.activationLabel || target || effectiveAction.selector
  );
  // Preflight validation BEFORE approval consumption or recovery journal entry so invalid
  // secret targets, oversized pastes, or invalid drag destinations never burn one-use approvals.
  let copiedTextResult: string | undefined;
  const isBlindClipboardPaste = effectiveAction.type === "paste" && effectiveAction.value === undefined;
  let forceSecretPasteApproval = false;
  let pasteTargetIsSecret = false;
  if (
    effectiveAction.type === "copy" ||
    effectiveAction.type === "paste" ||
    effectiveAction.type === "press" ||
    effectiveAction.type === "check" ||
    effectiveAction.type === "uncheck"
  ) {
    if (targetUrl !== targetPage.url() && PAYMENT_IFRAME_HINT_PATTERN.test(targetUrl)) {
      throw buildSecretTargetError(true, currentOrigin, effectiveAction.type);
    }
    const secCheck = await inspectInPageCopyOrActive(
      targetPage,
      effectiveAction.type === "copy" ? "copy" : "check_active",
      MAX_COPY_CHARS,
      handle,
    );
    if (secCheck.isPaymentFrame) {
      throw buildSecretTargetError(true, currentOrigin, effectiveAction.type);
    }
    if (isBlindClipboardPaste) {
      const gate = resolveBlindSecretPasteGate(policy, clientId, profileId, currentOrigin);
      if (gate === "block") {
        throw buildSecretTargetError(false, currentOrigin, "paste");
      }
      forceSecretPasteApproval = gate === "ask";
      pasteTargetIsSecret = secCheck.blockedSecret;
    } else if (secCheck.blockedSecret) {
      if (effectiveAction.type === "press") {
        const rawPressKey = effectiveAction.key ?? effectiveAction.value ?? "Enter";
        if (!isSafeSecretFieldNavKey(rawPressKey, effectiveAction.modifiers)) {
          throw buildSecretTargetError(false, currentOrigin, "press");
        }
      } else {
        throw buildSecretTargetError(false, currentOrigin, effectiveAction.type);
      }
    }
    if (effectiveAction.type === "copy") {
      copiedTextResult = secCheck.text.slice(0, MAX_COPY_CHARS);
    }
  }
  if (effectiveAction.type === "paste" && !isBlindClipboardPaste && (effectiveAction.value ?? "").length > MAX_PASTE_CHARS) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Paste text exceeds maximum length (${MAX_PASTE_CHARS} chars)`,
      { reasonCode: "PASTE_TOO_LARGE", maxChars: MAX_PASTE_CHARS },
    );
  }
  let resolvedDragDest: { destX: number; destY: number } | null = null;
  if (effectiveAction.type === "drag") {
    resolvedDragDest = await resolveDragDestination({
      page: targetPage,
      action: effectiveAction,
      timeoutMs,
      pageOrigin: currentOrigin,
      policy,
      clientId,
      profileId,
    });
  }

  // Re-check human activity right before consuming any single-use approval or dispatching input.
  await beforeDispatch?.(targetPage);

  let approvedUploadByteCeiling: number | undefined;
  let downloadApprovalState: DownloadApprovalState | undefined;
  let largeFileApprovalConsumed = false;

  const dashboardApprovalsUrl = dashboardBaseUrl
    ? `${dashboardBaseUrl.replace(/\/+$/, "")}/#approvals`
    : undefined;

  const checkNotBlockedByPolicy = (checkOriginUrl: string, checkAction: InteractAction) => {
    const baseDecision = policy.evaluateInteraction({
      clientId,
      profileId,
      currentUrl: checkOriginUrl,
      actionType: checkAction.type,
      targetHash: policy.hashActionTarget(checkAction.type, checkAction.selector, checkAction.value),
      actionCategory: sensitiveCategory ?? (implicitSubmit ? "submit" : undefined),
    });
    if (!baseDecision.allowed && !baseDecision.requiresApproval) {
      throw new HansonError(
        baseDecision.reasonCode.toUpperCase().includes("ORIGIN") || baseDecision.reasonCode === "SSRF_BLOCKED"
          ? "ORIGIN_NOT_ALLOWED"
          : "FORBIDDEN",
        "Interaction denied by policy",
        { origin: baseDecision.origin ?? currentOrigin, reasonCode: baseDecision.reasonCode },
      );
    }
  };

  if (effectiveAction.type === "upload_file" && preflightUploadInfo) {
    const uploadGate = enforceLargeUploadApproval({
      policy,
      store,
      clientId,
      profileId,
      currentUrl,
      currentOrigin,
      effectiveAction,
      rawUploadPaths,
      preflightUploadInfo,
      dashboardApprovalsUrl,
      checkNotBlockedByPolicy,
    });
    approvedUploadByteCeiling = uploadGate.approvedUploadByteCeiling;
    largeFileApprovalConsumed = uploadGate.largeFileApprovalConsumed;
  }

  if (effectiveAction.type === "capture_download") {
    downloadApprovalState = await evaluatePreClickDownloadApproval({
      policy,
      store,
      homeDir,
      clientId,
      profileId,
      handle,
      currentUrl,
      currentOrigin,
      effectiveAction,
      sensitiveCategory,
      implicitSubmit,
      dashboardApprovalsUrl,
      checkNotBlockedByPolicy,
    });
    largeFileApprovalConsumed = downloadApprovalState.largeFileApprovalConsumed;
  }

  const { reasonCode } = enforceInteractionPolicy({
    policy,
    store,
    clientId,
    profileId,
    currentUrl,
    currentOrigin,
    action: effectiveAction,
    dashboardBaseUrl,
    actionCategory: sensitiveCategory ?? (implicitSubmit ? "submit" : undefined),
    skipApprovalGate: largeFileApprovalConsumed,
    ...(forceSecretPasteApproval
      ? {
          forceApproval: true,
          forceApprovalReasonCode: "AGENT_SECRETS_CONSENT_REQUIRED",
          forceApprovalSummary: pasteTargetIsSecret
            ? "Blind clipboard paste into secret field"
            : "Blind clipboard paste from host clipboard",
        }
      : {}),
  });

  interceptor.clearLastBlocked();

  let downloadReceipt: InteractResult["downloadReceipt"];
  let uploadReceipt: InteractResult["uploadReceipt"];

  const startedAt = performance.now();
  const targetSummary = effectiveAction.type;
  const isReadOnlyDispatch = effectiveAction.type === "hover" || effectiveAction.type === "copy";
  let dispatch: string | undefined;
  const complete = () => { if (dispatch) store?.recovery?.finish(profileId, dispatch); };
  const runAgentInput = <T>(fn: () => Promise<T>): Promise<T> => {
    assertRequestNotAborted("browser input");
    // Scrolling, measuring and highlighting can be cancelled before any input is sent.
    if (!isReadOnlyDispatch && !dispatch) {
      dispatch = store?.recovery?.begin(profileId, clientId, currentOrigin, {
        ask: consumedApproval(reasonCode), tabId: tab.tabId,
        action: effectiveAction.type,
        targetSummary,
      });
    }
    return tab.humanActivity ? tab.humanActivity.runAsAgent(fn) : fn();
  };

  const openedPendingDialogRef: { current: { dialogType: string; message: string } | null } = { current: null };
  const runAgentInputAllowingDialog = async (fn: () => Promise<unknown>): Promise<void> => {
    if (typeof targetPage.on !== "function" || typeof targetPage.off !== "function") {
      await runAgentInput(fn);
      return;
    }
    let resolveDialog!: () => void;
    const dialogOpened = new Promise<void>((resolve) => {
      resolveDialog = resolve;
    });
    const onDialog = (dlg: { type?: () => string; message?: () => string }) => {
      // Allow tab-manager's dialog listener to auto-handle armedDialog or store pendingDialog first.
      queueMicrotask(() => {
        if (tab.pendingDialog) {
          openedPendingDialogRef.current = {
            dialogType: typeof dlg.type === "function" ? dlg.type() : "dialog",
            message: typeof dlg.message === "function" ? dlg.message().slice(0, 240) : "",
          };
          resolveDialog();
        }
      });
    };
    targetPage.on("dialog", onDialog);
    try {
      const actionPromise = runAgentInput(fn);
      // Prevent unhandled rejection if the click resolves/fails after we yield on an open JS dialog.
      actionPromise.catch(() => {});
      await Promise.race([actionPromise, dialogOpened]);
    } finally {
      targetPage.off("dialog", onDialog);
    }
  };

  // Scroll the target into view BEFORE measuring boundingBox so the visual highlight box and
  // cursor land on the exact post-scroll viewport coordinates instead of stale off-screen coordinates.
  if (typeof handle.scrollIntoViewIfNeeded === "function") {
    await handle.scrollIntoViewIfNeeded({ timeout: Math.min(timeoutMs, 2000) }).catch(() => {});
  }
  const targetBox =
    typeof handle.boundingBox === "function"
      ? await handle.boundingBox().catch(() => null)
      : null;
  const centerX = targetBox ? Math.round(targetBox.x + targetBox.width / 2) : undefined;
  const centerY = targetBox ? Math.round(targetBox.y + targetBox.height / 2) : undefined;

  try {
    assertRequestNotAborted(effectiveAction.type);
    if (effectiveAction.type !== "copy") {
      const overlayType: ShowOverlayActionInput["type"] =
        effectiveAction.type === "click" ||
        effectiveAction.type === "double_click" ||
        effectiveAction.type === "right_click" ||
        effectiveAction.type === "hover" ||
        effectiveAction.type === "drag" ||
        effectiveAction.type === "fill" ||
        effectiveAction.type === "select" ||
        effectiveAction.type === "check" ||
        effectiveAction.type === "uncheck" ||
        effectiveAction.type === "press" ||
        effectiveAction.type === "submit"
          ? effectiveAction.type
          : "click";
      await emitVisual({
        type: overlayType,
        label: buildSafeAgentActionLabel({
          type: effectiveAction.type,
          targetLabel: effectiveAction.redact ? undefined : target,
          key: effectiveAction.key,
          redact: effectiveAction.redact,
        }),
        x: centerX,
        y: centerY,
        ...(resolvedDragDest ? { toX: resolvedDragDest.destX, toY: resolvedDragDest.destY } : {}),
        ...(targetBox ? { box: targetBox } : {}),
        blind: effectiveAction.redact,
      });
    }

    switch (effectiveAction.type) {
      case "click":
        await runAgentInputAllowingDialog(() =>
          handle.click({
            timeout: timeoutMs,
            ...(effectiveAction.button ? { button: effectiveAction.button } : {}),
            ...(effectiveAction.modifiers?.length ? { modifiers: effectiveAction.modifiers } : {}),
          }),
        );
        break;
      case "double_click":
        await runAgentInputAllowingDialog(() =>
          handle.dblclick({
            timeout: timeoutMs,
            ...(effectiveAction.button ? { button: effectiveAction.button } : {}),
            ...(effectiveAction.modifiers?.length ? { modifiers: effectiveAction.modifiers } : {}),
          }),
        );
        break;
      case "hover":
        await runAgentInput(() => handle.hover({ timeout: timeoutMs }));
        break;
      case "right_click":
        await runAgentInput(() => handle.click({ timeout: timeoutMs, button: "right" }));
        break;
      case "check":
        await runAgentInput(() => applyCheckState(handle, true, timeoutMs));
        break;
      case "uncheck":
        await runAgentInput(() => applyCheckState(handle, false, timeoutMs));
        break;
      case "drag": {
        const box = targetBox ?? (await handle.boundingBox().catch(() => null));
        if (!box) {
          throw new HansonError(
            "ELEMENT_NOT_INTERACTABLE",
            "Drag source element is not visible in the current viewport",
            { origin: currentOrigin, actionType: "drag", reasonCode: "ELEMENT_HIDDEN" },
          );
        }
        const startX = box.x + box.width / 2;
        const startY = box.y + box.height / 2;
        const btn = effectiveAction.button ?? "left";
        const destX = resolvedDragDest!.destX;
        const destY = resolvedDragDest!.destY;
        await runAgentInput(async () => {
          await targetPage.mouse.move(startX, startY);
          await targetPage.mouse.down({ button: btn });
          await targetPage.mouse.move(destX, destY, {
            steps: effectiveAction.steps ?? 12,
          });
          await targetPage.mouse.up({ button: btn });
        });
        break;
      }
      case "copy":
        break;
      case "paste":
        await runAgentInput(async () => {
          await handle.click({ timeout: timeoutMs });
          if (isBlindClipboardPaste) {
            await markSecretFieldRedacted(targetPage, handle);
            await pasteBlindClipboardViaKeyboard(targetPage);
            await markSecretFieldRedacted(targetPage, handle);
          } else {
            await insertTextViaCdp(targetPage, effectiveAction.value ?? "");
          }
        });
        break;
      case "fill":
        await runAgentInput(() => handle.fill(effectiveAction.value ?? "", { timeout: timeoutMs }));
        break;
      case "select":
        await runAgentInput(() => handle.selectOption(effectiveAction.value ?? "", { timeout: timeoutMs }));
        break;
      case "press": {
        const pressKey = combineKeyWithModifiers(
          effectiveAction.key ?? effectiveAction.value ?? "Enter",
          effectiveAction.modifiers,
        );
        await runAgentInputAllowingDialog(() => handle.press(pressKey, { timeout: timeoutMs }));
        break;
      }
      case "submit": {
        const submitted = await runAgentInput(() =>
          handle.evaluate((element) => {
            if (element instanceof HTMLFormElement) {
              element.requestSubmit();
              return true;
            }
            const closestForm = element.closest("form");
            if (closestForm) {
              closestForm.requestSubmit();
              return true;
            }
            return false;
          })
        );
        if (!submitted) {
          await runAgentInputAllowingDialog(() => handle.click({ timeout: timeoutMs }));
        }
        break;
      }
      case "upload_file": {
        uploadReceipt = await dispatchUploadAction({
          validationCtx: uploadValidationCtx,
          policy,
          targetPage,
          handle,
          currentOrigin,
          timeoutMs,
          approvedUploadByteCeiling,
          beforeDispatch,
          runAgentInput,
        });
        break;
      }
      case "capture_download": {
        const dlResult = await dispatchDownloadAction({
          tab,
          targetPage,
          policy,
          store,
          homeDir,
          handle,
          currentUrl,
          currentOrigin,
          effectiveAction,
          timeoutMs,
          destination,
          dashboardApprovalsUrl,
          approvalState: downloadApprovalState!,
          runAgentInput,
          complete,
        });
        if ("asyncDownloadId" in dlResult) {
          return {
            status: "executed",
            executed: true,
            url: currentUrl,
            origin: currentOrigin,
            message:
              "Async capture started on node disk. Poll read_staged_file(downloadId) until completed, then pass stagingPath to interact(type='upload_file').",
            downloadId: dlResult.asyncDownloadId,
            reasonCode,
          };
        }
        downloadReceipt = dlResult.downloadReceipt;
        break;
      }
      case "wait":
      case "scroll":
      case "wheel":
      case "dialog":
      case "print_to_pdf":
      case "fill_form":
      case "evaluate":
        break;
    }
  } catch (err) {
    if (isHansonError(err)) {
      if (err.code !== "UNKNOWN_OUTCOME") complete();
      else if (dispatch) recordInterruption(store, tab, dispatch, currentOrigin, effectiveAction.type, reasonCode, "post_dispatch_timeout", startedAt);
      throw err;
    }
    const blocked = interceptor.getLastBlocked();
    if (blocked) {
      complete();
      throw new HansonError("ORIGIN_NOT_ALLOWED", "Interaction triggered a blocked origin request", {
        origin: blocked.origin,
        reasonCode: blocked.reasonCode,
      });
    }
    if (targetPage.isClosed() || /disconnected|target closed|browser has been closed|timeout|intercepts? pointer events|not attached to the DOM/i.test(String(err))) {
      const errText = String(err);
      const isPreDispatchTimeout =
        !targetPage.isClosed() && !/disconnected|browser has been closed|click action done|waiting for .*navigation|navigating to/i.test(errText) &&
        (!dispatch || /waiting for (?:locator|selector|element)|intercepts? pointer events|element is not (?:visible|enabled|stable|attached)|retrying click action|outside of the viewport|not attached to the DOM/i.test(errText));
      const subcode = targetPage.isClosed()
        ? "target_closed"
        : /disconnected|browser has been closed/i.test(errText)
          ? "disconnected"
          : isPreDispatchTimeout
            ? "pre_dispatch_timeout"
            : "post_dispatch_timeout";
      const interruption = recordInterruption(store, tab, dispatch, currentOrigin, effectiveAction.type,
        largeFileApprovalConsumed || forceSecretPasteApproval ? "APPROVAL_CONSUMED" : reasonCode, subcode, startedAt);
      if (isPreDispatchTimeout) throw classifyPlaywrightInteractionError(err, currentOrigin, effectiveAction.type);
      throw new HansonError(
        "UNKNOWN_OUTCOME",
        "The prior write was interrupted before confirmation. Inspect the live page state before deciding whether to retry.",
        {
          operationId: dispatch ?? null,
          origin: currentOrigin,
          action: effectiveAction.type,
          ...interruption,
        },
      );
    }
    complete();
    throw classifyPlaywrightInteractionError(err, currentOrigin, effectiveAction.type);
  }

  complete();
  // Re-verify the active page origin after the interaction completes.
  const finalUrl = targetPage.url();
  const finalOrigin = safeCanonicalOrigin(finalUrl);
  const postNav = policy.evaluateNavigation(clientId, profileId, finalUrl);
  if (!finalOrigin || !postNav.allowed) {
    await targetPage.goto("about:blank").catch(() => {});
    if (effectiveAction.popupIndex === undefined) {
      tab.lastHttpStatus = null;
    }
    throw new HansonError("ORIGIN_NOT_ALLOWED", "Interaction navigated to a disallowed origin", {
      origin: postNav.origin ?? finalOrigin,
      reasonCode: postNav.reasonCode,
    });
  }

  const openedPendingDialog = openedPendingDialogRef.current;
  const openPopups = openedPendingDialog ? [] : await summarizeOpenPopups(tab);
  const dialogReceipt =
    tab.lastHandledDialog !== null
      ? {
          action: tab.lastHandledDialog.action,
          handled: true,
          armed: false,
          dialogType: tab.lastHandledDialog.dialogType,
          message: tab.lastHandledDialog.message,
        }
      : undefined;
  tab.lastHandledDialog = null;

  const rawResult: InteractResult = {
    executed: true,
    status: "executed",
    ...(effectiveAction.approvalId ? { approvalId: effectiveAction.approvalId } : {}),
    url: finalUrl,
    origin: finalOrigin,
    reasonCode,
    message: openedPendingDialog
      ? `Opened native ${openedPendingDialog.dialogType} dialog ("${openedPendingDialog.message}"). Call interact(type: "dialog", dialogAction: "accept" | "dismiss") to handle it.`
      : copiedTextResult !== undefined
        ? copiedTextResult
        : downloadReceipt
          ? `Captured download '${downloadReceipt.filename}' (${downloadReceipt.bytes} bytes)`
          : uploadReceipt
            ? (() => {
                const count = uploadReceipt.totalFiles ?? uploadReceipt.files.length;
                return `Uploaded ${count} staged ${count === 1 ? "file" : "files"} via ${uploadReceipt.method}`;
              })()
            : effectiveAction.redact
              ? "Redacted interaction executed successfully"
              : "Interaction executed successfully",
    ...(downloadReceipt ? { downloadReceipt } : {}),
    ...(uploadReceipt ? { uploadReceipt } : {}),
    ...(dialogReceipt ? { dialogReceipt } : {}),
    ...(openPopups.length > 0 ? { openPopups } : {}),
  };

  if (uploadReceipt || downloadReceipt) {
    // Enforce flat compact receipt ceiling even when the active page URL or openPopups are large.
    if (Buffer.byteLength(JSON.stringify(rawResult), "utf8") > 3072) {
      if (rawResult.url.length > 256) {
        rawResult.url = `${rawResult.url.slice(0, 253)}...`;
      }
      if (rawResult.openPopups && Buffer.byteLength(JSON.stringify(rawResult), "utf8") > 3072) {
        delete rawResult.openPopups;
      }
      if (rawResult.uploadReceipt) {
        while (
          rawResult.uploadReceipt.files.length > 1 &&
          Buffer.byteLength(JSON.stringify(rawResult), "utf8") > 3072
        ) {
          rawResult.uploadReceipt.files.pop();
          rawResult.uploadReceipt.truncated = true;
        }
      }
    }
  }

  return rawResult;
}

