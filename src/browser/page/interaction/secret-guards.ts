import type { Page } from "playwright-core";
import { assertRequestNotAborted } from "../../../core/recovery";
import {
  HansonError,
  type InteractAction,
  type IPolicyEvaluator,
} from "../../../contracts";
import { PAYMENT_IFRAME_HINT_SOURCE, type TargetHandle } from "../common";

export function buildSecretTargetError(
  isPaymentFrame: boolean,
  origin: string,
  actionType: InteractAction["type"],
): HansonError {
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
export function isSafeSecretFieldNavKey(rawKey: string, modifiers?: readonly string[]): boolean {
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

export function isEnterSubmitKey(rawKey: string): boolean {
  const parts = rawKey
    .trim()
    .split("+")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  const base = parts[parts.length - 1] ?? "";
  return base === "enter" || base === "numpadenter";
}

export function isActivationKey(key: string): boolean {
  return isEnterSubmitKey(key) || /(?:^|\+)(?:Space| )$/i.test(key);
}

export function resolveBlindSecretPasteGate(
  policy: IPolicyEvaluator,
  clientId: string,
  profileId: string,
  origin: string,
): "block" | "ask" | "allow" {
  const decision = policy.evaluateAgentSecretsSignIn?.(clientId, profileId, origin);
  return decision?.mode ?? "ask";
}

export async function pasteBlindClipboardViaKeyboard(page: Page): Promise<void> {
  const pasteShortcut = process.platform === "darwin" ? "Meta+v" : "Control+v";
  assertRequestNotAborted("paste");
  await page.keyboard.press(pasteShortcut);
}

export async function markSecretFieldRedacted(page: Page, handle?: TargetHandle): Promise<void> {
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

export async function insertTextViaCdp(page: Page, text: string): Promise<void> {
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

export async function inspectInPageCopyOrActive(
  page: Page,
  mode: "copy" | "check_active",
  maxChars: number,
  targetHandle?: TargetHandle,
): Promise<{
  text: string;
  blockedSecret: boolean;
  isPaymentFrame: boolean;
  label: string;
  activationLabel?: string;
  implicitSubmit: boolean;
}> {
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
