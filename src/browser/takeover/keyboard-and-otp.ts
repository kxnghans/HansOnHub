import type { CDPSession, Page } from "playwright-core";

/**
 * CDP `Input.dispatchKeyEvent` modifier bitmasks (Alt=1, Ctrl=2, Meta=4, Shift=8).
 */
export const CDP_KEY_MODIFIERS = {
  Alt: 1,
  Control: 2,
  Meta: 4,
  Shift: 8,
} as const;

export interface VirtualKeyMapping {
  readonly code: string;
  readonly keyCode: number;
  readonly text?: string;
}

/**
 * Complete virtual key code mapping for navigation, editing, and control keys
 * required by React, Vue, Angular, and native browser shortcuts over CDP.
 */
export const VIRTUAL_KEY_MAP: Readonly<Record<string, VirtualKeyMapping>> = {
  Backspace: { code: "Backspace", keyCode: 8 },
  Tab: { code: "Tab", keyCode: 9 },
  Enter: { code: "Enter", keyCode: 13 },
  Escape: { code: "Escape", keyCode: 27 },
  Space: { code: "Space", keyCode: 32, text: " " },
  " ": { code: "Space", keyCode: 32, text: " " },
  PageUp: { code: "PageUp", keyCode: 33 },
  PageDown: { code: "PageDown", keyCode: 34 },
  End: { code: "End", keyCode: 35 },
  Home: { code: "Home", keyCode: 36 },
  ArrowLeft: { code: "ArrowLeft", keyCode: 37 },
  ArrowUp: { code: "ArrowUp", keyCode: 38 },
  ArrowRight: { code: "ArrowRight", keyCode: 39 },
  ArrowDown: { code: "ArrowDown", keyCode: 40 },
  Delete: { code: "Delete", keyCode: 46 },
};

export interface CdpKeyEventInput {
  key: string;
  code?: string;
  modifiers?: number;
}

export interface CdpKeyEventParams {
  key: string;
  code?: string;
  windowsVirtualKeyCode?: number;
  nativeVirtualKeyCode?: number;
  modifiers: number;
}

/**
 * Resolve CDP `code`, `windowsVirtualKeyCode`, `nativeVirtualKeyCode`, and `modifiers`
 * for a key event input.
 */
export function resolveCdpKeyEventParams(event: CdpKeyEventInput): CdpKeyEventParams {
  const modifiers = event.modifiers ?? 0;
  const mapped = VIRTUAL_KEY_MAP[event.key];
  if (mapped) {
    return {
      key: event.key,
      code: event.code ?? mapped.code,
      windowsVirtualKeyCode: mapped.keyCode,
      nativeVirtualKeyCode: mapped.keyCode,
      modifiers,
    };
  }

  if (event.key.length === 1) {
    const ch = event.key;
    const upper = ch.toUpperCase();
    const charCode = upper.charCodeAt(0);
    if (ch >= "a" && ch <= "z") {
      return {
        key: ch,
        code: event.code ?? `Key${upper}`,
        windowsVirtualKeyCode: charCode,
        nativeVirtualKeyCode: charCode,
        modifiers,
      };
    }
    if (ch >= "A" && ch <= "Z") {
      return {
        key: ch,
        code: event.code ?? `Key${ch}`,
        windowsVirtualKeyCode: charCode,
        nativeVirtualKeyCode: charCode,
        modifiers,
      };
    }
    if (ch >= "0" && ch <= "9") {
      return {
        key: ch,
        code: event.code ?? `Digit${ch}`,
        windowsVirtualKeyCode: charCode,
        nativeVirtualKeyCode: charCode,
        modifiers,
      };
    }
    return {
      key: ch,
      ...(event.code ? { code: event.code } : {}),
      windowsVirtualKeyCode: ch.charCodeAt(0),
      nativeVirtualKeyCode: ch.charCodeAt(0),
      modifiers,
    };
  }

  return {
    key: event.key,
    ...(event.code ? { code: event.code } : {}),
    modifiers,
  };
}

/**
 * Dispatch a key press sequentially (`await keyDown` followed by `await keyUp`)
 * with full virtual key codes and modifier bitmasks.
 */
export async function dispatchSequentialKey(
  cdp: Pick<CDPSession, "send">,
  event: CdpKeyEventInput,
): Promise<void> {
  const params = resolveCdpKeyEventParams(event);
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    ...params,
  });
  await cdp.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    ...params,
  });
}

export type SmartPasteProbeOutcome =
  | "not_otp"
  | "handled_paste"
  | "fallback_chars";

export interface SmartPasteResult {
  mode: "insert_text" | "synthetic_paste" | "sequential_chars";
  charCount: number;
}

/**
 * Check whether text resembles a multi-character OTP code that would be truncated
 * inside `maxlength="1"` split OTP boxes when inserted via plain `Input.insertText`.
 */
export function isOtpPasteCandidate(text: string): boolean {
  const trimmed = text.trim();
  return /^[A-Za-z0-9]{2,12}$/.test(trimmed);
}

/**
 * Browser-safe atomic multi-box OTP paste probe & synthetic `ClipboardEvent("paste")`
 * dispatcher. Shared by remote takeover paste (`input-dispatch.ts`) and login OTP fill
 * (`heuristic-otp.ts`).
 *
 * Note: keep this function completely self-contained so it can be serialized cleanly
 * into `page.evaluate(...)`.
 */
export function atomicOtpPasteInDocument(args: {
  text: string;
  splitOtpSel?: string;
  expectedOrigin?: string;
}): SmartPasteProbeOutcome {
  if (args.expectedOrigin && document.location.origin !== args.expectedOrigin) {
    return "not_otp";
  }

  const isVisibleEditableInput = (el: Element | null): el is HTMLInputElement => {
    if (!el || !(el instanceof HTMLInputElement) || el.disabled || el.readOnly) {
      return false;
    }
    if (typeof el.getClientRects === "function" && el.getClientRects().length === 0) {
      return false;
    }
    return true;
  };

  const active = document.activeElement;
  let boxes: HTMLInputElement[] = [];

  if (isVisibleEditableInput(active) && active.maxLength === 1) {
    const scope = active.form ?? active.parentElement?.parentElement ?? active.parentElement ?? document;
    boxes = Array.from(scope.querySelectorAll('input[maxlength="1"]')).filter(isVisibleEditableInput);
    if (boxes.length === 0) {
      boxes = [active];
    }
  } else if (args.splitOtpSel) {
    const matched = Array.from(document.querySelectorAll(args.splitOtpSel))
      .filter(isVisibleEditableInput)
      .filter((el) => el.maxLength === 1);
    if (matched.length >= 2) {
      boxes = matched;
    }
  }

  if (boxes.length === 0) {
    // Also detect generic adjacent single-character OTP box groups (e.g. Vue/React 6-box modals).
    const allSingleChar = Array.from(document.querySelectorAll('input[maxlength="1"]')).filter(
      isVisibleEditableInput,
    );
    if (allSingleChar.length >= 4 && allSingleChar.length <= 12) {
      boxes = allSingleChar;
    }
  }

  if (boxes.length === 0) {
    return "not_otp";
  }

  const target = boxes[0]!;
  target.focus?.();

  const text = args.text;
  let dispatchedPaste = false;
  let defaultPrevented = false;

  try {
    let clipboardData: DataTransfer | null = null;
    if (typeof DataTransfer === "function") {
      clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", text);
    }
    if (typeof ClipboardEvent === "function") {
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        ...(clipboardData ? { clipboardData } : {}),
      });
      if (!pasteEvent.clipboardData && clipboardData) {
        Object.defineProperty(pasteEvent, "clipboardData", { value: clipboardData });
      }
      target.dispatchEvent(pasteEvent);
      dispatchedPaste = true;
      defaultPrevented = pasteEvent.defaultPrevented;
    }
  } catch {
    dispatchedPaste = false;
  }

  if (dispatchedPaste) {
    const combined = boxes.map((b) => b.value ?? "").join("");
    if (combined === text || (defaultPrevented && combined.length >= Math.min(text.length, boxes.length))) {
      return "handled_paste";
    }
  }

  return "fallback_chars";
}

/**
 * Dispatch paste into the active takeover page:
 * - For normal inputs / multi-line text: preserves CDP `Input.insertText({ text })` directly
 *   with zero synthesized key events.
 * - For single-char / multi-box OTP inputs (`maxlength="1"`): dispatches an atomic synthetic
 *   `ClipboardEvent("paste")` first so Vue/React/Angular OTP modals accept the full code,
 *   falling back to sequential per-character `keyDown` -> `Input.insertText` -> `keyUp`
 *   without brittle ref invalidation between digits.
 */
export async function dispatchSmartPaste(
  page: Page,
  cdp: Pick<CDPSession, "send">,
  text: string,
): Promise<SmartPasteResult> {
  let probe: SmartPasteProbeOutcome = "not_otp";

  if (isOtpPasteCandidate(text) && !page.isClosed() && typeof page.evaluate === "function") {
    try {
      const evaluated = await page.evaluate(atomicOtpPasteInDocument, { text });
      if (evaluated === "handled_paste" || evaluated === "fallback_chars" || evaluated === "not_otp") {
        probe = evaluated;
      }
    } catch {
      probe = "not_otp";
    }
  }

  if (probe === "handled_paste") {
    return { mode: "synthetic_paste", charCount: text.length };
  }

  if (probe === "fallback_chars") {
    for (const ch of Array.from(text)) {
      const params = resolveCdpKeyEventParams({ key: ch });
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        ...params,
      });
      await cdp.send("Input.insertText", { text: ch });
      await cdp.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        ...params,
      });
    }
    return { mode: "sequential_chars", charCount: text.length };
  }

  await cdp.send("Input.insertText", { text });
  return { mode: "insert_text", charCount: text.length };
}

/**
 * Browser-safe atomic multi-box OTP filler for login flows (`heuristic-otp.ts`).
 * First attempts a synthetic `ClipboardEvent("paste")` on the first OTP box (handling
 * Vue/React paste-aware modals like Frontier); if the framework ignores `paste`, fills
 * each single-char box atomically via native value setter + `_valueTracker` reset +
 * sequential `keydown` -> `input` -> `change` -> `keyup` events.
 */
export function fillMultiBoxOtpInDocument(args: {
  origin: string;
  otp: string;
  boxes: HTMLInputElement[];
}): "synthetic_paste" | "sequential_boxes" {
  const { otp, boxes } = args;
  const first = boxes[0];
  if (!first) return "sequential_boxes";

  for (const box of boxes) {
    box.setAttribute("data-hansonhub-secret-field", "1");
  }

  first.focus?.();
  try {
    let clipboardData: DataTransfer | null = null;
    if (typeof DataTransfer === "function") {
      clipboardData = new DataTransfer();
      clipboardData.setData("text/plain", otp);
    }
    if (typeof ClipboardEvent === "function") {
      const pasteEvent = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        ...(clipboardData ? { clipboardData } : {}),
      });
      if (!pasteEvent.clipboardData && clipboardData) {
        Object.defineProperty(pasteEvent, "clipboardData", { value: clipboardData });
      }
      first.dispatchEvent(pasteEvent);
      const populated = boxes.map((b) => b.value ?? "").join("");
      if (populated === otp) {
        return "synthetic_paste";
      }
    }
  } catch {
    // Fall through to sequential per-box fill.
  }

  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  for (let i = 0; i < boxes.length && i < otp.length; i += 1) {
    const box = boxes[i]!;
    const ch = otp[i]!;
    box.focus?.();
    box.dispatchEvent(new KeyboardEvent("keydown", { key: ch, bubbles: true, cancelable: true }));
    if (setter) setter.call(box, ch);
    else box.value = ch;
    const tracker = (box as HTMLInputElement & { _valueTracker?: { setValue?: (v: string) => void } })._valueTracker;
    if (tracker && typeof tracker.setValue === "function") {
      tracker.setValue("");
    }
    box.dispatchEvent(new Event("input", { bubbles: true }));
    box.dispatchEvent(new Event("change", { bubbles: true }));
    box.dispatchEvent(new KeyboardEvent("keyup", { key: ch, bubbles: true, cancelable: true }));
  }
  return "sequential_boxes";
}

/**
 * Node-side helper that invokes `atomicOtpPasteInDocument` or fills a multi-box OTP
 * modal cleanly on a Playwright `Page` or `Frame`.
 */
export async function fillMultiBoxOtpAtomically(
  target: Pick<Page, "evaluate">,
  args: { origin: string; otp: string; splitOtpSel: string },
): Promise<{ matched: boolean; mode: "synthetic_paste" | "sequential_boxes" | "none" }> {
  const result = await target.evaluate(
    ({ origin, otp, splitOtpSel }: { origin: string; otp: string; splitOtpSel: string }) => {
      if (document.location.origin !== origin) {
        return { matched: false as const, mode: "none" as const };
      }
      const isVis = (el: Element): el is HTMLInputElement =>
        el instanceof HTMLInputElement &&
        !el.disabled &&
        !el.readOnly &&
        el.getClientRects().length > 0;

      let boxes = Array.from(document.querySelectorAll(splitOtpSel))
        .filter(isVis)
        .filter((el) => el.maxLength === 1);
      if (boxes.length < 4) {
        const generic = Array.from(document.querySelectorAll('input[maxlength="1"]')).filter(isVis);
        if (generic.length === otp.length && generic.length >= 4) {
          boxes = generic;
        }
      }
      if (boxes.length !== otp.length || boxes.length < 4) {
        return { matched: false as const, mode: "none" as const };
      }

      for (const box of boxes) {
        box.setAttribute("data-hansonhub-secret-field", "1");
      }
      const first = boxes[0]!;
      first.focus?.();
      try {
        let clipboardData: DataTransfer | null = null;
        if (typeof DataTransfer === "function") {
          clipboardData = new DataTransfer();
          clipboardData.setData("text/plain", otp);
        }
        if (typeof ClipboardEvent === "function") {
          const pasteEvent = new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            ...(clipboardData ? { clipboardData } : {}),
          });
          if (!pasteEvent.clipboardData && clipboardData) {
            Object.defineProperty(pasteEvent, "clipboardData", { value: clipboardData });
          }
          first.dispatchEvent(pasteEvent);
          if (boxes.map((b) => b.value ?? "").join("") === otp) {
            return { matched: true as const, mode: "synthetic_paste" as const };
          }
        }
      } catch {
        // Fall through to sequential box fill.
      }

      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      for (let i = 0; i < boxes.length; i += 1) {
        const box = boxes[i]!;
        const ch = otp[i]!;
        box.focus?.();
        box.dispatchEvent(new KeyboardEvent("keydown", { key: ch, bubbles: true, cancelable: true }));
        if (setter) setter.call(box, ch);
        else box.value = ch;
        const tracker = (box as HTMLInputElement & { _valueTracker?: { setValue?: (v: string) => void } })
          ._valueTracker;
        if (tracker && typeof tracker.setValue === "function") {
          tracker.setValue("");
        }
        box.dispatchEvent(new Event("input", { bubbles: true }));
        box.dispatchEvent(new Event("change", { bubbles: true }));
        box.dispatchEvent(new KeyboardEvent("keyup", { key: ch, bubbles: true, cancelable: true }));
      }
      return { matched: true as const, mode: "sequential_boxes" as const };
    },
    args,
  );
  return result;
}
