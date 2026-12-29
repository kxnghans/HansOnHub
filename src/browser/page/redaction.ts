import type { Page } from "playwright-core";
import type { ScreenshotPathCategory } from "../../contracts";
import { redactSensitiveValue } from "../../core/redaction";
import {
  PUSH_CHALLENGE_PATH_SOURCE,
  PUSH_CHALLENGE_SELECTOR,
  PUSH_CHALLENGE_TEXT_SOURCE,
  PUSH_NUMBER_ELEMENT_SELECTOR,
  QR_CHALLENGE_SELECTOR,
  isTrustedAuthFrameOrigin,
} from "../local-login";
import { retryOnContextDestroyed, safeCanonicalOrigin } from "./common";

const EVIDENCE_MARKER = "data-hansonhub-evidence-redact";
export const EVIDENCE_MASK_SELECTOR = `[${EVIDENCE_MARKER}],iframe,frame,object,embed`;
const EVIDENCE_STATE = "hansonhub.screenshotEvidence";
const EVIDENCE_PATTERNS = {
  sensitivePath: String.raw`(?:^|/)(?:invites?|invitations?|access[-_]?links?|magic[-_]?links?|reset[-_]?(?:password)?|verify[-_]?email|personal[-_]?access(?:[-_]?tokens?)?)/[^/?#]+`,
  sensitiveParam: String.raw`(?:[?&#]|^)(?:[a-z0-9_-]*(?:token|secret|password|credential|signature|invite)[a-z0-9_-]*|code|key|auth|otp|sig|ticket)=`,
  token: String.raw`(?:^|[^a-z0-9_~-])(?:hsn_[a-z0-9_-]{8,}|[a-f0-9]{24,}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|eyJ[a-z0-9_.-]{16,}|(?=[a-z0-9_~-]{24,}(?:$|[^a-z0-9_~-]))(?=[a-z0-9_~-]*[0-9])[a-z0-9_~-]{24,})(?=$|[^a-z0-9_~-])`,
};

export function screenshotLocation(url: string, origin: string): { url: string; pathCategory: ScreenshotPathCategory } {
  try {
    const parsed = new URL(url);
    const decoded = decodeURIComponent(parsed.pathname);
    // Encoded route values may include characters that look like query or fragment
    // separators after decoding. Only the original, safe pathname is ever returned.
    const sensitive = parsed.username || parsed.password || /[?#\s\\]/.test(decoded) ||
      new RegExp(EVIDENCE_PATTERNS.sensitivePath, "i").test(decoded) ||
      new RegExp(EVIDENCE_PATTERNS.token, "i").test(decoded) ||
      new RegExp(EVIDENCE_PATTERNS.sensitiveParam, "i").test(decodeURIComponent(parsed.search + parsed.hash)) ||
      redactSensitiveValue(decoded) !== decoded || decoded.length > 160;
    if (sensitive) return { url: origin, pathCategory: "sensitive" };
    return { url: origin + parsed.pathname, pathCategory: decoded === "/" ? "root" : "page" };
  } catch {
    return { url: origin, pathCategory: "sensitive" };
  }
}

export async function installScreenshotEvidenceMasks(page: Page): Promise<void> {
  await page.evaluate(({ marker, stateKey, patterns }) => {
    const key = Symbol.for(stateKey);
    const scope = globalThis as Record<symbol, { finish: () => boolean } | undefined>;
    scope[key]?.finish();
    const sensitivePath = new RegExp(patterns.sensitivePath, "i");
    const sensitiveParam = new RegExp(patterns.sensitiveParam, "i");
    const token = new RegExp(patterns.token, "i");
    const sensitiveField = /password|passwd|passcode|secret|token|otp|api[-_\s]?key|credential|one-time-code|cc-(?:number|csc|exp)|security[-_\s]?code/i;
    const sensitiveUrl = (raw: string): boolean => {
      try {
        const url = new URL(raw, document.baseURI);
        if (!["http:", "https:"].includes(url.protocol)) return false;
        const path = decodeURIComponent(url.pathname);
        const params = decodeURIComponent(url.search + url.hash);
        return Boolean(url.username || url.password) || sensitivePath.test(path) ||
          sensitiveParam.test(params) || token.test(path) || token.test(params);
      } catch {
        return true;
      }
    };
    const marked = new Set<Element>();
    const observedRoots = new WeakSet<Document | ShadowRoot>();
    let failed = false;
    const mark = (element: Element) => {
      if (marked.has(element)) return;
      element.setAttribute(marker, "1");
      marked.add(element);
    };
    const isIgnoredTextParent = (el: Element | null) => {
      if (!el) return true;
      const tag = el.tagName.toUpperCase();
      return tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT" || tag === "TEMPLATE";
    };
    const checkText = (node: Text) => {
      const parent = node.parentElement;
      if (isIgnoredTextParent(parent) || marked.has(parent!)) return;
      const text = node.nodeValue ?? "";
      if (text.length < 8) return;
      if (token.test(text) || (text.includes("://") && (text.match(/https?:\/\/[^\s"'<>]+/gi) ?? []).some(sensitiveUrl))) {
        mark(parent!);
      }
    };
    const checkElementAttrs = (element: Element) => {
      if (marked.has(element)) return;
      if (element.hasAttribute("data-sensitive")) return mark(element);
      const tag = element.tagName.toUpperCase();
      if (tag === "A" || tag === "AREA") {
        const href =
          element.getAttribute("href") ??
          element.getAttributeNS("http://www.w3.org/1999/xlink", "href");
        if (href && sensitiveUrl(href)) return mark(element);
      }
      if (tag === "INPUT" || tag === "TEXTAREA" || element.hasAttribute("contenteditable")) {
        for (const attr of ["type", "name", "id", "autocomplete", "aria-label", "placeholder"]) {
          const val = element.getAttribute(attr);
          if (val && sensitiveField.test(val)) return mark(element);
        }
      }
    };
    const scanSubtree = (root: Document | ShadowRoot | Element) => {
      if (root instanceof Element) {
        checkElementAttrs(root);
        if (root.shadowRoot) observe(root.shadowRoot);
      }
      const candidates = root.querySelectorAll(
        "a,area,input,textarea,[contenteditable],[data-sensitive]",
      );
      for (let i = 0; i < candidates.length; i += 1) {
        checkElementAttrs(candidates[i]!);
      }
      const textWalker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let t = textWalker.nextNode(); t; t = textWalker.nextNode()) {
        checkText(t as Text);
      }
      const elWalker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
      for (let n = elWalker.nextNode(); n; n = elWalker.nextNode()) {
        const el = n as Element;
        if (el.shadowRoot) observe(el.shadowRoot);
      }
    };
    const observe = (root: Document | ShadowRoot) => {
      if (observedRoots.has(root)) return;
      observedRoots.add(root);
      observer.observe(root, { subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ["href", "xlink:href", "type", "name", "id", "autocomplete", "aria-label", "placeholder",
          "contenteditable", "data-sensitive"] });
      scanSubtree(root);
    };
    const observer = new MutationObserver((records) => {
      try {
        for (const record of records) {
          if (record.type === "characterData") {
            if (record.target.nodeType === Node.TEXT_NODE) checkText(record.target as Text);
          } else if (record.type === "attributes" && record.target instanceof Element) {
            checkElementAttrs(record.target);
          } else {
            for (let i = 0; i < record.addedNodes.length; i += 1) {
              const node = record.addedNodes[i]!;
              if (node instanceof Element) scanSubtree(node);
              else if (node.nodeType === Node.TEXT_NODE) checkText(node as Text);
            }
          }
        }
      } catch {
        failed = true;
      }
    });
    scope[key] = {
      finish: () => {
        observer.disconnect();
        for (const element of marked) element.removeAttribute(marker);
        delete scope[key];
        return !failed;
      },
    };
    try {
      observe(document);
    } catch (error) {
      scope[key]?.finish();
      throw error;
    }
  }, { marker: EVIDENCE_MARKER, stateKey: EVIDENCE_STATE, patterns: EVIDENCE_PATTERNS });
}

export async function finishScreenshotEvidenceMasks(page: Page): Promise<boolean> {
  return page.evaluate((stateKey) => {
    const scope = globalThis as Record<symbol, { finish: () => boolean } | undefined>;
    return scope[Symbol.for(stateKey)]?.finish() === true;
  }, EVIDENCE_STATE).catch(() => false);
}

export interface PageRedactionScan {
  secrets: string[];
  qrPayloads: string[];
  pushNumbers: string[];
  hasPush: boolean;
}

const EMPTY_REDACTION_SCAN: PageRedactionScan = {
  secrets: [],
  qrPayloads: [],
  pushNumbers: [],
  hasPush: false,
};

export function mergeRedactionScans(a: PageRedactionScan, b: PageRedactionScan): PageRedactionScan {
  return {
    secrets: [...new Set([...a.secrets, ...b.secrets])],
    qrPayloads: [...new Set([...a.qrPayloads, ...b.qrPayloads])],
    pushNumbers: [...new Set([...a.pushNumbers, ...b.pushNumbers])],
    hasPush: a.hasPush || b.hasPush,
  };
}

export function scanDocumentInContext({
  qrSel,
  pushSel,
  pushTextSource,
  pushNumberSel,
  pushPathSource,
}: {
  qrSel: string;
  pushSel: string;
  pushTextSource: string;
  pushNumberSel: string;
  pushPathSource: string;
}): PageRedactionScan {
  const isVisibleEl = (el: Element | null): el is HTMLElement => {
    if (!(el instanceof HTMLElement)) return false;
    if (!el.getClientRects().length) return false;
    const style = getComputedStyle(el);
    return style.visibility !== "hidden" && style.display !== "none";
  };
  const secrets = Array.from(document.querySelectorAll('[data-hansonhub-secret-field="1"]'))
    .map((el) =>
      el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
        ? el.value
        : el instanceof HTMLElement && el.isContentEditable
          ? (el.innerText || el.textContent || "").trim()
          : ""
    )
    .filter((v) => v.length >= 3);

  const qrPayloads: string[] = [];
  for (const el of Array.from(document.querySelectorAll(qrSel))) {
    if (!isVisibleEl(el)) continue;
    el.setAttribute("data-hansonhub-challenge-redact", "1");
    const raw =
      el.getAttribute("data-qr-url") ||
      el.getAttribute("data-qr-payload") ||
      el.closest("a")?.getAttribute("href") ||
      "";
    if (raw && raw.length >= 4) qrPayloads.push(raw);
  }

  const bodyText = (document.body?.innerText ?? "").slice(0, 4000);
  const pushEls = Array.from(document.querySelectorAll(pushSel)).filter(isVisibleEl);
  const hasPush =
    pushEls.length > 0 ||
    new RegExp(pushPathSource, "i").test(document.location.pathname) ||
    new RegExp(pushTextSource, "i").test(bodyText);
  const pushNumbers: string[] = [];
  if (hasPush) {
    for (const pushEl of pushEls) {
      pushEl.setAttribute("data-hansonhub-challenge-redact", "1");
      const attrNum =
        pushEl.getAttribute("data-push-number") ?? pushEl.getAttribute("data-challenge-number");
      if (attrNum && /^\d{1,4}$/.test(attrNum.trim())) pushNumbers.push(attrNum.trim());
      const pushElText = (pushEl.textContent ?? "").trim();
      const pushElBracketed = /^[[\](){}<>"']?(\d{1,3})[[\](){}<>"']?$/.exec(pushElText);
      if (pushElBracketed?.[1]) pushNumbers.push(pushElBracketed[1]);
    }
    for (const el of Array.from(document.querySelectorAll(pushNumberSel))) {
      if (!isVisibleEl(el)) continue;
      const t = (el.textContent ?? "").trim();
      const bracketed = /^[[\](){}<>"']?(\d{1,3})[[\](){}<>"']?$/.exec(t);
      if (bracketed?.[1]) {
        el.setAttribute("data-hansonhub-challenge-redact", "1");
        pushNumbers.push(bracketed[1]);
      }
    }
    const matchNum =
      /(?:tap|enter|match|number)\s+(?:the\s+number\s+)?[[\](){}<>"']?(\d{1,3})\b/i.exec(bodyText) ??
      /\n[[\](){}<>"']?(\d{1,3})[[\](){}<>"']?\n\s*check\s+your\s+(?:device|phone)/i.exec(bodyText);
    if (matchNum?.[1]) pushNumbers.push(matchNum[1]);
  }

  return {
    secrets,
    qrPayloads: [...new Set(qrPayloads)],
    pushNumbers: [...new Set(pushNumbers)],
    hasPush,
  };
}

export function listScannableChildFrames(page: Page, allowed?: (url: string) => boolean) {
  const frames = typeof page.frames === "function" ? page.frames().slice(0, 12) : [];
  const mainFrame = typeof page.mainFrame === "function" ? page.mainFrame() : frames[0];
  const pageOrigin = safeCanonicalOrigin(page.url());
  return frames.filter((frame) => {
    if (!frame || frame === mainFrame) return false;
    if (typeof frame.isDetached === "function" && frame.isDetached()) return false;
    if (typeof frame.evaluate !== "function") return false;
    const frameUrl = typeof frame.url === "function" ? frame.url() : "";
    const frameOrigin = safeCanonicalOrigin(frameUrl);
    if (pageOrigin && frameOrigin && isTrustedAuthFrameOrigin(pageOrigin, frameOrigin)) {
      return true;
    }
    if (allowed) return allowed(frameUrl);
    return Boolean(pageOrigin && frameOrigin && frameOrigin === pageOrigin);
  });
}

export function listTrustedAuthChildFrames(page: Page, parentOrigin: string) {
  const frames = typeof page.frames === "function" ? page.frames().slice(0, 12) : [];
  const mainFrame = typeof page.mainFrame === "function" ? page.mainFrame() : frames[0];
  return frames
    .filter((frame) => {
      if (!frame || frame === mainFrame) return false;
      if (typeof frame.isDetached === "function" && frame.isDetached()) return false;
      if (typeof frame.evaluate !== "function") return false;
      const frameUrl = typeof frame.url === "function" ? frame.url() : "";
      const frameOrigin = safeCanonicalOrigin(frameUrl);
      return Boolean(frameOrigin && isTrustedAuthFrameOrigin(parentOrigin, frameOrigin));
    })
    .map((frame) => ({
      frame,
      origin: safeCanonicalOrigin(typeof frame.url === "function" ? frame.url() : "")!,
    }));
}

export async function scanPageRedactions(
  page: Page,
  allowed?: (url: string) => boolean,
): Promise<PageRedactionScan> {
  const scanArg = {
    qrSel: QR_CHALLENGE_SELECTOR,
    pushSel: PUSH_CHALLENGE_SELECTOR,
    pushTextSource: PUSH_CHALLENGE_TEXT_SOURCE,
    pushNumberSel: PUSH_NUMBER_ELEMENT_SELECTOR,
    pushPathSource: PUSH_CHALLENGE_PATH_SOURCE,
  };
  let combined = await retryOnContextDestroyed(page, () =>
    page.evaluate(scanDocumentInContext, scanArg),
  );
  const childFrames = listScannableChildFrames(page, allowed);
  if (childFrames.length > 0) {
    const childScans = await Promise.all(
      childFrames.map((frame) =>
        frame.evaluate(scanDocumentInContext, scanArg).catch(() => EMPTY_REDACTION_SCAN),
      ),
    );
    for (const childScan of childScans) {
      combined = mergeRedactionScans(combined, childScan);
    }
  }
  return combined;
}

/**
 * Install a temporary MutationObserver across the main document and accessible frames so
 * challenges or marked secret fields that appear during ARIA/ref capture and disappear
 * before the post-capture scan are still recorded and redacted.
 */
export async function installTransientRedactionObserver(
  page: Page,
  allowed?: (url: string) => boolean,
): Promise<void> {
  const observerArg = {
    qrSel: QR_CHALLENGE_SELECTOR,
    pushSel: PUSH_CHALLENGE_SELECTOR,
    pushTextSource: PUSH_CHALLENGE_TEXT_SOURCE,
    pushNumberSel: PUSH_NUMBER_ELEMENT_SELECTOR,
    pushPathSource: PUSH_CHALLENGE_PATH_SOURCE,
  };
  const installFn = ({
    qrSel,
    pushSel,
    pushTextSource,
    pushNumberSel,
    pushPathSource,
  }: {
    qrSel: string;
    pushSel: string;
    pushTextSource: string;
    pushNumberSel: string;
    pushPathSource: string;
  }) => {
    const sym = Symbol.for("__hansonhubTransientRedaction");
    const g = globalThis as Record<symbol, {
      secrets: Set<string>;
      qrPayloads: Set<string>;
      pushNumbers: Set<string>;
      hasPush: boolean;
      observer?: MutationObserver;
      onInput?: () => void;
      restoreValueProps?: () => void;
    }>;
    const prior = g[sym];
    if (prior?.observer) {
      try { prior.observer.disconnect(); } catch { /* ignore */ }
    }
    if (prior?.onInput) {
      try { document.removeEventListener("input", prior.onInput, true); } catch { /* ignore */ }
    }
    if (prior?.restoreValueProps) {
      try { prior.restoreValueProps(); } catch { /* ignore */ }
    }
    const bag = {
      secrets: new Set<string>(),
      qrPayloads: new Set<string>(),
      pushNumbers: new Set<string>(),
      hasPush: false,
      observer: undefined as MutationObserver | undefined,
      onInput: undefined as (() => void) | undefined,
      restoreValueProps: undefined as (() => void) | undefined,
    };
    const pushTextRe = new RegExp(pushTextSource, "i");
    const captureNow = () => {
      for (const el of Array.from(document.querySelectorAll('[data-hansonhub-secret-field="1"]'))) {
        const val =
          el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement
            ? el.value
            : el instanceof HTMLElement && el.isContentEditable
              ? (el.innerText || el.textContent || "").trim()
              : "";
        if (val.length >= 3) bag.secrets.add(val);
      }
      for (const el of Array.from(document.querySelectorAll(qrSel))) {
        const raw =
          el.getAttribute("data-qr-url") ||
          el.getAttribute("data-qr-payload") ||
          el.closest("a")?.getAttribute("href") ||
          "";
        if (raw && raw.length >= 4) bag.qrPayloads.add(raw);
      }
      const bodyText = (document.body?.innerText ?? "").slice(0, 4000);
      const pushEls = Array.from(document.querySelectorAll(pushSel));
      const hasPush =
        pushEls.length > 0 ||
        new RegExp(pushPathSource, "i").test(document.location.pathname) ||
        pushTextRe.test(bodyText);
      if (hasPush) {
        bag.hasPush = true;
        for (const pushEl of pushEls) {
          const attrNum =
            pushEl.getAttribute("data-push-number") ?? pushEl.getAttribute("data-challenge-number");
          if (attrNum && /^\d{1,4}$/.test(attrNum.trim())) bag.pushNumbers.add(attrNum.trim());
          const pushElText = (pushEl.textContent ?? "").trim();
          const pushElBracketed = /^[[\](){}<>"']?(\d{1,3})[[\](){}<>"']?$/.exec(pushElText);
          if (pushElBracketed?.[1]) bag.pushNumbers.add(pushElBracketed[1]);
        }
        for (const el of Array.from(document.querySelectorAll(pushNumberSel))) {
          const t = (el.textContent ?? "").trim();
          const bracketed = /^[[\](){}<>"']?(\d{1,3})[[\](){}<>"']?$/.exec(t);
          if (bracketed?.[1]) bag.pushNumbers.add(bracketed[1]);
        }
        const matchNum =
          /(?:tap|enter|match|number)\s+(?:the\s+number\s+)?[[\](){}<>"']?(\d{1,3})\b/i.exec(bodyText) ??
          /\n[[\](){}<>"']?(\d{1,3})[[\](){}<>"']?\n\s*check\s+your\s+(?:device|phone)/i.exec(bodyText);
        if (matchNum?.[1]) bag.pushNumbers.add(matchNum[1]);
      }
    };
    captureNow();
    // Intercept programmatic .value writes on marked secret fields (which emit neither DOM mutations nor input events).
    const restorers: Array<() => void> = [];
    for (const proto of [HTMLInputElement?.prototype, HTMLTextAreaElement?.prototype]) {
      if (!proto) continue;
      const desc = Object.getOwnPropertyDescriptor(proto, "value");
      if (!desc?.configurable || !desc.set || !desc.get) continue;
      const origGet = desc.get;
      const origSet = desc.set;
      Object.defineProperty(proto, "value", {
        configurable: true,
        enumerable: desc.enumerable,
        get(this: HTMLInputElement | HTMLTextAreaElement) {
          return origGet.call(this);
        },
        set(this: HTMLInputElement | HTMLTextAreaElement, nextVal: string) {
          if (this.getAttribute("data-hansonhub-secret-field") === "1") {
            const prev = String(origGet.call(this) ?? "");
            if (prev.length >= 3) bag.secrets.add(prev);
            const nextStr = String(nextVal ?? "");
            if (nextStr.length >= 3) bag.secrets.add(nextStr);
          }
          origSet.call(this, nextVal);
        },
      });
      restorers.push(() => {
        try { Object.defineProperty(proto, "value", desc); } catch { /* ignore */ }
      });
    }
    bag.restoreValueProps = () => {
      for (const restore of restorers) restore();
    };
    if (typeof MutationObserver === "function" && document.documentElement) {
      const observer = new MutationObserver(() => {
        try { captureNow(); } catch { /* ignore */ }
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
        attributeFilter: [
          "data-hansonhub-secret-field",
          "data-qr-url",
          "data-qr-payload",
          "data-push-number",
          "data-challenge-number",
          "href",
          "value",
        ],
      });
      bag.observer = observer;
    }
    const onInput = () => {
      try { captureNow(); } catch { /* ignore */ }
    };
    document.addEventListener("input", onInput, true);
    bag.onInput = onInput;
    g[sym] = bag;
  };
  await page.evaluate(installFn, observerArg).catch(() => {});
  const childFrames = listScannableChildFrames(page, allowed);
  if (childFrames.length > 0) {
    await Promise.all(
      childFrames.map((frame) => frame.evaluate(installFn, observerArg).catch(() => {})),
    );
  }
}

export async function drainTransientRedactionObserver(
  page: Page,
  allowed?: (url: string) => boolean,
): Promise<PageRedactionScan> {
  const drainFn = (): PageRedactionScan => {
    const sym = Symbol.for("__hansonhubTransientRedaction");
    const g = globalThis as Record<symbol, {
      secrets: Set<string>;
      qrPayloads: Set<string>;
      pushNumbers: Set<string>;
      hasPush: boolean;
      observer?: MutationObserver;
      onInput?: () => void;
      restoreValueProps?: () => void;
    } | undefined>;
    const bag = g[sym];
    if (!bag) {
      return { secrets: [], qrPayloads: [], pushNumbers: [], hasPush: false };
    }
    if (bag.observer) {
      try { bag.observer.disconnect(); } catch { /* ignore */ }
    }
    if (bag.onInput) {
      try { document.removeEventListener("input", bag.onInput, true); } catch { /* ignore */ }
    }
    if (bag.restoreValueProps) {
      try { bag.restoreValueProps(); } catch { /* ignore */ }
    }
    delete g[sym];
    return {
      secrets: [...bag.secrets],
      qrPayloads: [...bag.qrPayloads],
      pushNumbers: [...bag.pushNumbers],
      hasPush: bag.hasPush,
    };
  };
  let combined = await page.evaluate(drainFn).catch(() => EMPTY_REDACTION_SCAN);
  const childFrames = listScannableChildFrames(page, allowed);
  if (childFrames.length > 0) {
    const childScans = await Promise.all(
      childFrames.map((frame) => frame.evaluate(drainFn).catch(() => EMPTY_REDACTION_SCAN)),
    );
    for (const childScan of childScans) {
      combined = mergeRedactionScans(combined, childScan);
    }
  }
  return combined;
}

/** Extract push-challenge indicators directly from captured text/ARIA snapshot as a defense-in-depth fallback. */
export function scanCapturedTextForChallenges(text: string): PageRedactionScan {
  if (!text) return EMPTY_REDACTION_SCAN;
  const pushNumbers: string[] = [];
  const hasPush = new RegExp(PUSH_CHALLENGE_TEXT_SOURCE, "i").test(text);
  if (hasPush) {
    const re = /(?:tap|enter|match|number)\s+(?:the\s+number\s+)?[[\](){}<>"']?(\d{1,3})\b/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      if (m[1]) pushNumbers.push(m[1]);
    }
  }
  return {
    secrets: [],
    qrPayloads: [],
    pushNumbers: [...new Set(pushNumbers)],
    hasPush,
  };
}

export function applyPageRedactions(text: string, scan: PageRedactionScan): string {
  if (!text) return text;
  let out = text;
  for (const secret of scan.secrets) {
    if (secret && out.includes(secret)) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  for (const payload of scan.qrPayloads) {
    if (payload && out.includes(payload)) {
      out = out.split(payload).join("[REDACTED_CHALLENGE]");
    }
  }
  out = out.replace(/\botpauth:\/\/[^\s"'<>]+/gi, "[REDACTED_CHALLENGE]");
  if (scan.hasPush && scan.pushNumbers.length > 0) {
    for (const num of scan.pushNumbers) {
      const escaped = num.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(new RegExp(`(^|[^0-9A-Za-z_])${escaped}(?=$|[^0-9A-Za-z_])`, "gm"), "$1[REDACTED_CHALLENGE]");
    }
  }
  return out;
}

/** Summarize open policy-allowed popup tabs owned by this client without leaking paths/secrets. */
