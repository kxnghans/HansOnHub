import type { Page } from "playwright-core";
import { HansonError } from "../../contracts";
import {
  MAX_CLIPBOARD_CHARS,
  type TakeoverActiveInputInfo,
  type TakeoverBarrierClassification,
} from "./types";

export interface ClipboardReadOutcome {
  text: string;
  redacted: boolean;
}

// Only probe editability, selection presence, login-form presence, and keyboard layout. Never read field values.
export async function inspectActiveInput(page: Page): Promise<TakeoverActiveInputInfo | null> {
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

/**
 * Inspect the remote page for non-secret selected text or focused editable input value,
 * refusing to read password inputs, `[data-hansonhub-secret-field="1"]` elements, or
 * sensitive payment/credential fields. Never logs or persists text.
 */
export async function readRemoteClipboardSafe(page: Page): Promise<ClipboardReadOutcome> {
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
