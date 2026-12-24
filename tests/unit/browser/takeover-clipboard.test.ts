import { CompactEncrypt, importSPKI } from "jose";
import { describe, expect, test } from "bun:test";
import {
  TakeoverInputEventSchema,
  TakeoverSessionManager,
} from "../../../src/browser/takeover-session";

function createClipboardMockPage(options?: {
  url?: string;
  evaluateHandler?: (fn: unknown, arg: unknown) => unknown;
}) {
  const cdpCalls: Array<{ method: string; params?: Record<string, unknown> }> = [];
  let screenshots = 0;
  const makeCdp = () => ({
    on: () => {},
    detach: async () => {},
    send: async (method: string, params?: Record<string, unknown>) => {
      cdpCalls.push({ method, params });
      if (method === "Page.captureScreenshot") {
        screenshots += 1;
        return { data: `img-${screenshots}` };
      }
      return {};
    },
  });

  const page = {
    isClosed: () => false,
    once: () => {},
    off: () => {},
    url: () => options?.url ?? "https://app.example.com/form",
    title: async () => "Form",
    viewportSize: () => ({ width: 1280, height: 800 }),
    evaluate: async (fn: unknown, arg?: unknown) => {
      if (options?.evaluateHandler) {
        return options.evaluateHandler(fn, arg);
      }
      return { text: "", url: options?.url ?? "https://app.example.com/form", hasWebAuthnInput: false };
    },
    context: () => ({ newCDPSession: async () => makeCdp() }),
  };

  return { page, cdpCalls };
}

/**
 * Evaluate the actual browser-side `readRemoteClipboardSafe` callback against a minimal DOM stub
 * so secret-field refusal rules are tested against the real implementation, not mocked away.
 */
async function runRealClipboardEval(
  cb: (maxChars: number) => Promise<{ text: string; redacted: boolean }>,
  dom: {
    activeElement: Record<string, unknown> | null;
    selection?: {
      text: string;
      anchorNode?: Record<string, unknown> | null;
      focusNode?: Record<string, unknown> | null;
      commonAncestor?: Record<string, unknown> | null;
    } | null;
    clipboardReadText?: () => Promise<string>;
  },
  maxChars = 16_384,
) {
  const prevDocument = (globalThis as { document?: unknown }).document;
  const prevWindow = (globalThis as { window?: unknown }).window;
  const prevNavigator = (globalThis as { navigator?: unknown }).navigator;
  const prevHtmlInput = (globalThis as { HTMLInputElement?: unknown }).HTMLInputElement;

  const winMock = {
    getSelection: () =>
      dom.selection
        ? {
            rangeCount: 1,
            anchorNode: dom.selection.anchorNode ?? null,
            focusNode: dom.selection.focusNode ?? null,
            toString: () => dom.selection!.text,
            getRangeAt: () => ({ commonAncestorContainer: dom.selection!.commonAncestor ?? null }),
          }
        : { rangeCount: 0, toString: () => "" },
    navigator: {
      clipboard: dom.clipboardReadText ? { readText: dom.clipboardReadText } : undefined,
    },
  };
  const docMock = {
    activeElement: dom.activeElement,
    defaultView: winMock,
  };

  class FakeInput {}
  (globalThis as { document?: unknown }).document = docMock;
  (globalThis as { window?: unknown }).window = winMock;
  (globalThis as { navigator?: unknown }).navigator = winMock.navigator;
  (globalThis as { HTMLInputElement?: unknown }).HTMLInputElement = FakeInput;
  try {
    return await cb(maxChars);
  } finally {
    (globalThis as { document?: unknown }).document = prevDocument;
    (globalThis as { window?: unknown }).window = prevWindow;
    (globalThis as { navigator?: unknown }).navigator = prevNavigator;
    (globalThis as { HTMLInputElement?: unknown }).HTMLInputElement = prevHtmlInput;
  }
}

describe("Takeover quick-action paste & clipboard_read", () => {
  test("validates paste, clipboard_read, and large sealed_input schemas strictly", () => {
    expect(TakeoverInputEventSchema.safeParse({ type: "paste", text: "hello" }).success).toBe(true);
    expect(TakeoverInputEventSchema.safeParse({ type: "paste", text: "a".repeat(16_384) }).success).toBe(true);
    expect(TakeoverInputEventSchema.safeParse({ type: "paste", text: "" }).success).toBe(false);
    expect(TakeoverInputEventSchema.safeParse({ type: "paste", text: "a".repeat(16_385) }).success).toBe(false);
    expect(TakeoverInputEventSchema.safeParse({ type: "clipboard_read" }).success).toBe(true);
    expect(TakeoverInputEventSchema.safeParse({ type: "clipboard_read", extra: true }).success).toBe(false);
    expect(TakeoverInputEventSchema.safeParse({ type: "sealed_input", ciphertext: "x".repeat(40_000) }).success).toBe(true);
  });

  test("dispatches paste via CDP Input.insertText without synthesizing Enter", async () => {
    const mock = createClipboardMockPage();
    const manager = new TakeoverSessionManager();
    await manager.start("work", mock.page as never);
    mock.cdpCalls.length = 0;

    await manager.dispatchInput("work", { type: "paste", text: "line1\nline2" }, { settleMs: 0 });
    expect(mock.cdpCalls.some((c) => c.method === "Input.insertText" && c.params?.text === "line1\nline2")).toBe(true);
    expect(mock.cdpCalls.some((c) => c.method === "Input.dispatchKeyEvent")).toBe(false);

    await manager.stopAll();
  });

  test("decrypts large E2EE sealed_input JSON paste payloads (> 1024 chars) via compact JWE", async () => {
    const mock = createClipboardMockPage();
    const manager = new TakeoverSessionManager();
    const started = await manager.start("work", mock.page as never);
    const largeText = "P".repeat(4_096);

    const key = await importSPKI(started.publicKeyPem!, "RSA-OAEP-256");
    const envelope = JSON.stringify({
      payload: JSON.stringify({ type: "paste", text: largeText }),
      profileId: "work",
      sessionId: started.lockId,
      exp: Date.now() + 60_000,
    });
    const jwe = await new CompactEncrypt(new TextEncoder().encode(envelope))
      .setProtectedHeader({
        alg: "RSA-OAEP-256",
        enc: "A256GCM",
        typ: "hansonhub-takeover-input-v1",
      })
      .encrypt(key);

    mock.cdpCalls.length = 0;
    await manager.dispatchSealedInput("work", jwe, { settleMs: 0 });
    expect(mock.cdpCalls.some((c) => c.method === "Input.insertText" && c.params?.text === largeText)).toBe(true);

    // Raw non-JSON sealed text above 1024 chars remains rejected.
    const rawTooLongEnvelope = JSON.stringify({
      payload: "R".repeat(1_200),
      profileId: "work",
      sessionId: started.lockId,
      exp: Date.now() + 60_000,
    });
    const rawTooLongJwe = await new CompactEncrypt(new TextEncoder().encode(rawTooLongEnvelope))
      .setProtectedHeader({
        alg: "RSA-OAEP-256",
        enc: "A256GCM",
        typ: "hansonhub-takeover-input-v1",
      })
      .encrypt(key);
    await expect(manager.dispatchSealedInput("work", rawTooLongJwe, { settleMs: 0 })).rejects.toThrow(/out of bounds/i);

    await manager.stopAll();
  });

  test("clipboard_read refuses password inputs, secret-tagged elements, and sensitive autocomplete without fallback", async () => {
    let clipboardFallbackCalled = 0;
    const cases: Array<{ label: string; activeElement: Record<string, unknown> }> = [
      {
        label: "password input",
        activeElement: {
          tagName: "INPUT",
          type: "password",
          value: "hunter2",
          getAttribute: () => null,
          closest: () => null,
        },
      },
      {
        label: "secret-field tagged input",
        activeElement: {
          tagName: "INPUT",
          type: "text",
          value: "4111111111111111",
          getAttribute: (name: string) => (name === "data-hansonhub-secret-field" ? "1" : null),
          closest: () => null,
        },
      },
      {
        label: "inside secret-tagged ancestor",
        activeElement: {
          tagName: "INPUT",
          type: "text",
          value: "secret-val",
          getAttribute: () => null,
          closest: (sel: string) => (sel.includes("data-hansonhub-secret-field") ? {} : null),
        },
      },
      {
        label: "cc-number autocomplete",
        activeElement: {
          tagName: "INPUT",
          type: "text",
          value: "4242424242424242",
          getAttribute: (name: string) => (name === "autocomplete" ? "cc-number" : null),
          closest: () => null,
        },
      },
      {
        label: "cross-origin Stripe iframe",
        activeElement: {
          tagName: "IFRAME",
          contentDocument: null,
          contentWindow: null,
          getAttribute: (name: string) => (name === "name" ? "__privateStripeFrame123" : null),
          closest: () => null,
        },
      },
    ];

    for (const tc of cases) {
      const mock = createClipboardMockPage({
        evaluateHandler: (fn, arg) => {
          if (typeof arg === "number") {
            return runRealClipboardEval(fn as (m: number) => Promise<{ text: string; redacted: boolean }>, {
              activeElement: tc.activeElement,
              clipboardReadText: async () => {
                clipboardFallbackCalled += 1;
                return "SHOULD_NOT_READ_FALLBACK";
              },
            }, arg);
          }
          return { text: "", url: "https://app.example.com", hasWebAuthnInput: false };
        },
      });
      const manager = new TakeoverSessionManager();
      await manager.start("work", mock.page as never);
      const res = await manager.dispatchInput("work", { type: "clipboard_read" }, { settleMs: 0 });
      expect(res?.copiedText, tc.label).toBe("");
      expect(res?.redacted, tc.label).toBe(true);
      await manager.stopAll();
    }
    expect(clipboardFallbackCalled).toBe(0);
  });

  test("clipboard_read returns non-secret selection/input capped at 16,384 chars and never caches on latestFrame", async () => {
    const hugeValue = "A".repeat(20_000);
    const mock = createClipboardMockPage({
      evaluateHandler: (fn, arg) => {
        if (typeof arg === "number") {
          return runRealClipboardEval(fn as (m: number) => Promise<{ text: string; redacted: boolean }>, {
            activeElement: {
              tagName: "TEXTAREA",
              value: hugeValue,
              selectionStart: null,
              selectionEnd: null,
              getAttribute: () => null,
              closest: () => null,
            },
          }, arg);
        }
        return { text: "", url: "https://app.example.com", hasWebAuthnInput: false };
      },
    });
    const manager = new TakeoverSessionManager();
    await manager.start("work", mock.page as never);

    const readRes = await manager.dispatchInput("work", { type: "clipboard_read" }, { settleMs: 0 });
    expect(readRes?.redacted).toBeUndefined();
    expect(readRes?.copiedText?.length).toBe(16_384);

    // Subsequent frame polls must NEVER retain transient copiedText.
    const polled = await manager.getLatestFrame("work");
    expect(polled?.copiedText).toBeUndefined();
    expect(polled?.redacted).toBeUndefined();

    await manager.stopAll();
  });
});
