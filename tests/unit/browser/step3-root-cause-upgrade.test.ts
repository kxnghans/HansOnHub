import { describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Page } from "playwright-core";
import {
  MAX_LIVE_REGION_REFS_PER_LABEL,
  MAX_REFS_PER_LABEL,
  MAX_SNAPSHOT_REFS,
  selectPrioritizedRefCandidates,
  snapshotRefs,
} from "../../../src/browser/element-refs";
import { cleanAccessibilitySnapshotNoise } from "../../../src/browser/page/navigation-read";
import {
  executeInteraction,
} from "../../../src/browser/page/interaction";
import {
  resolveViewportSpec,
  setPageViewport,
  takeScreenshot,
} from "../../../src/browser/page/capture-and-status";
import {
  summarizeActionTarget,
  PAYMENT_SUBMIT_PATTERN,
} from "../../../src/browser/page/common";
import {
  readOnePasswordCardForApprovedFill,
} from "../../../src/browser/vault/payments";
import { SignInChallengeRegistry } from "../../../src/browser/login/challenge-registry";
import {
  runtimeListAuthChallenges,
} from "../../../src/browser/runtime/vault-challenges";
import { runtimeSignInWithVault as signInWithVault } from "../../../src/browser/runtime/vault-sign-in";
import type { IPolicyEvaluator } from "../../../src/contracts";
import type { OwnedClientTab } from "../../../src/browser/tab-manager";

function makeFakePolicy(overrides?: Partial<IPolicyEvaluator>): IPolicyEvaluator {
  return {
    normalizeOrigin(url) {
      try {
        const u = new URL(url);
        return u.protocol === "https:" || u.protocol === "http:" ? u.origin : null;
      } catch {
        return null;
      }
    },
    hashActionTarget(actionType, selector, value, key, ...rest: unknown[]) {
      const target = rest[0] as Record<string, unknown> | undefined;
      return JSON.stringify({ actionType, selector: selector.trim(), value: value ?? null, key: key ?? null, ...(target ?? {}) });
    },
    evaluateNavigation(_c, _p, url) {
      const origin = this.normalizeOrigin(url);
      return { allowed: Boolean(origin), requiresApproval: false, reasonCode: "OK", policyId: "pol1", origin };
    },
    evaluateInteraction(params) {
      const origin = this.normalizeOrigin(params.currentUrl);
      if (params.actionCategory === "submit") {
        return { allowed: false, requiresApproval: true, reasonCode: "SUBMIT_APPROVAL_REQUIRED", policyId: "pol1", origin };
      }
      return { allowed: true, requiresApproval: false, reasonCode: "OK", policyId: "pol1", origin };
    },
    ...overrides,
  } as IPolicyEvaluator;
}

describe("Step 3: element-refs prioritization & repetition cap", () => {
  test("prioritizes in-viewport main content before buttons, chrome, and offscreen with cap 100 and per-frame label cap 5", () => {
    const candidates = [
      // Repeated offscreen element
      { frameIndex: 0, role: "a", name: "Offscreen link", inMain: true, inViewport: false, isButtonLike: false },
      // Chrome header element
      { frameIndex: 0, role: "a", name: "Settings", inMain: false, inViewport: true, isButtonLike: false },
      // 30 repeated row action buttons inside main
      ...Array.from({ length: 30 }, (_, i) => ({
        frameIndex: 0,
        role: "button",
        name: "Mark as read",
        inMain: true,
        inViewport: true,
        isButtonLike: true,
        id: `mar-${i}`,
      })),
      // 15 repeated Delete buttons inside main
      ...Array.from({ length: 15 }, (_, i) => ({
        frameIndex: 0,
        role: "button",
        name: "Delete",
        inMain: true,
        inViewport: true,
        isButtonLike: true,
        id: `del-${i}`,
      })),
      // 120 unique main rows (should cap at 100 total)
      ...Array.from({ length: 120 }, (_, i) => ({
        frameIndex: 0,
        role: "row",
        name: `Message ${i}`,
        inMain: true,
        inViewport: true,
        isButtonLike: false,
        id: `row-${i}`,
      })),
    ];

    expect(MAX_SNAPSHOT_REFS).toBe(100);
    expect(MAX_REFS_PER_LABEL).toBe(5);

    const selected = selectPrioritizedRefCandidates(candidates);
    expect(selected).toHaveLength(100);
    expect(selected.every((c) => c.inMain && c.inViewport && c.role === "row")).toBe(true);

    // When fewer rows exist, repeated buttons are capped at 5 per label per frame.
    const mixed = [
      ...Array.from({ length: 12 }, () => ({
        frameIndex: 0,
        role: "button",
        name: "Mark as read",
        inMain: true,
        inViewport: true,
        isButtonLike: true,
      })),
      ...Array.from({ length: 3 }, () => ({
        frameIndex: 1,
        role: "button",
        name: "Mark as read",
        inMain: true,
        inViewport: true,
        isButtonLike: true,
      })),
      { frameIndex: 0, role: "row", name: "Invoice from Acme", inMain: true, inViewport: true, isButtonLike: false },
      { frameIndex: 0, role: "a", name: "Nav link", inMain: false, inViewport: true, isButtonLike: false },
      { frameIndex: 0, role: "a", name: "Footer link", inMain: true, inViewport: false, isButtonLike: false },
    ];
    const picked = selectPrioritizedRefCandidates(mixed);
    expect(picked[0]?.name).toBe("Invoice from Acme");
    expect(picked.filter((c) => c.frameIndex === 0 && c.name === "Mark as read")).toHaveLength(5);
    expect(picked.filter((c) => c.frameIndex === 1 && c.name === "Mark as read")).toHaveLength(3);
    expect(picked[picked.length - 2]?.name).toBe("Nav link");
    expect(picked[picked.length - 1]?.name).toBe("Footer link");
  });

  test("empty-label controls are not starved by repetition cap", () => {
    const blanks = Array.from({ length: 8 }, (_, i) => ({
      frameIndex: 0,
      role: "input",
      name: "",
      inMain: true,
      inViewport: true,
      isButtonLike: false,
      id: i,
    }));
    expect(selectPrioritizedRefCandidates(blanks)).toHaveLength(8);
  });

  test("deprioritizes inLiveRegion toast/alert candidates below main content, chrome, and offscreen with cap 2 per label while keeping dialogs high-priority", async () => {
    expect(MAX_LIVE_REGION_REFS_PER_LABEL).toBe(2);

    const candidates = [
      // Transient toast/alert candidates (even inside main + viewport)
      ...Array.from({ length: 5 }, (_, i) => ({
        frameIndex: 0,
        role: "button",
        name: "Undo",
        inMain: true,
        inViewport: true,
        isButtonLike: true,
        inLiveRegion: true,
        id: `toast-${i}`,
      })),
      ...Array.from({ length: 4 }, (_, i) => ({
        frameIndex: 0,
        role: "button",
        name: "Renew plan",
        inMain: false,
        inViewport: true,
        isButtonLike: true,
        inLiveRegion: true,
        id: `alert-${i}`,
      })),
      // Real dialog control stays high-priority (inLiveRegion: false)
      {
        frameIndex: 0,
        role: "button",
        name: "Confirm action",
        inMain: true,
        inViewport: true,
        isButtonLike: true,
        inLiveRegion: false,
        id: "dialog-confirm",
      },
      // Chrome nav control
      {
        frameIndex: 0,
        role: "a",
        name: "Settings",
        inMain: false,
        inViewport: true,
        isButtonLike: false,
        inLiveRegion: false,
        id: "chrome-nav",
      },
      // Offscreen content
      {
        frameIndex: 0,
        role: "a",
        name: "Footer help",
        inMain: true,
        inViewport: false,
        isButtonLike: false,
        inLiveRegion: false,
        id: "offscreen",
      },
      // Primary main content
      {
        frameIndex: 0,
        role: "row",
        name: "Invoice #108",
        inMain: true,
        inViewport: true,
        isButtonLike: false,
        inLiveRegion: false,
        id: "main-row",
      },
    ];

    const ordered = selectPrioritizedRefCandidates(candidates);
    expect(ordered.map((c) => c.id)).toEqual([
      "main-row",
      "dialog-confirm",
      "chrome-nav",
      "offscreen",
      "toast-0",
      "toast-1",
      "alert-0",
      "alert-1",
    ]);

    // When main content fills the budget, live-region candidates never crowd it out.
    const crowded = [
      ...Array.from({ length: 5 }, (_, i) => ({
        frameIndex: 0,
        role: "button",
        name: `Toast ${i}`,
        inMain: true,
        inViewport: true,
        isButtonLike: true,
        inLiveRegion: true,
      })),
      ...Array.from({ length: 100 }, (_, i) => ({
        frameIndex: 0,
        role: "row",
        name: `Row ${i}`,
        inMain: true,
        inViewport: true,
        isButtonLike: false,
        inLiveRegion: false,
      })),
    ];
    const capped = selectPrioritizedRefCandidates(crowded);
    expect(capped).toHaveLength(100);
    expect(capped.every((c) => !c.inLiveRegion)).toBe(true);

    // Verify snapshotRefs DOM detection flags live regions while exempting real dialogs/alertdialogs.
    type FakeLiveEl = {
      tagName: string;
      textContent: string;
      children: unknown[];
      attrs: Record<string, string>;
      inLive: boolean;
      inDialog: boolean;
      ownerDocument: { getElementById: () => null };
      getBoundingClientRect: () => { width: number; height: number; top: number; left: number; bottom: number; right: number };
      getAttribute: (name: string) => string | null;
      closest: (selector: string) => unknown;
      matches: () => boolean;
    };
    const makeLiveEl = (opts: { label: string; inLive: boolean; inDialog: boolean }): FakeLiveEl => ({
      tagName: "BUTTON",
      textContent: opts.label,
      children: [],
      attrs: {},
      inLive: opts.inLive,
      inDialog: opts.inDialog,
      ownerDocument: { getElementById: () => null },
      getBoundingClientRect: () => ({ width: 80, height: 24, top: 10, left: 10, bottom: 34, right: 90 }),
      getAttribute: () => null,
      closest: (selector: string) => {
        if (selector === 'main, [role="main"]') return {};
        if (selector.includes('[role="status"]') && opts.inLive) return {};
        if (selector.includes('[role="dialog"]') && opts.inDialog) return {};
        return null;
      },
      matches: () => false,
    });

    const elements: FakeLiveEl[] = [
      makeLiveEl({ label: "Undo delete", inLive: true, inDialog: false }),
      makeLiveEl({ label: "Confirm dialog", inLive: true, inDialog: true }),
      makeLiveEl({ label: "Open thread", inLive: false, inDialog: false }),
    ];

    const origWindow = (globalThis as Record<string, unknown>).window;
    const origDocument = (globalThis as Record<string, unknown>).document;
    const origGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
    (globalThis as Record<string, unknown>).window = { innerWidth: 1280, innerHeight: 800 };
    (globalThis as Record<string, unknown>).document = {
      documentElement: { clientWidth: 1280, clientHeight: 800 },
      getElementById: () => null,
    };
    (globalThis as Record<string, unknown>).getComputedStyle = () => ({
      visibility: "visible",
      display: "block",
      opacity: "1",
      cursor: "pointer",
    });
    try {
      const handles = elements.map((el) => ({
        evaluate: async <R,>(fn: (arg: FakeLiveEl, extra: boolean) => R, extra: boolean) => fn(el, extra),
        dispose: async () => {},
      }));
      const fakeFrame = {
        url: () => "https://app.example/list",
        isDetached: () => false,
        $$: async (selector: string) => (selector.includes("a[href]") ? handles : []),
      };
      const fakePage = { frames: () => [fakeFrame] } as unknown as Page;

      const refs = await snapshotRefs(fakePage, () => true);
      expect(refs.map((r) => r.name)).toEqual(["Confirm dialog", "Open thread", "Undo delete"]);
    } finally {
      if (origWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = origWindow;
      if (origDocument === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = origDocument;
      if (origGetComputedStyle === undefined) delete (globalThis as Record<string, unknown>).getComputedStyle;
      else (globalThis as Record<string, unknown>).getComputedStyle = origGetComputedStyle;
    }
  });

  test("cleanAccessibilitySnapshotNoise deduplicates repeated alert/status/button lines and empty headings while preserving dialogs, content, and auth cues", () => {
    const noisy = [
      "- banner:",
      "  - alert: Session expires in 5 minutes",
      "  - alert: Session expires in 5 minutes",
      "  - alert: Session expires in 5 minutes",
      '  - button "Renew"',
      '  - button "Renew"',
      "- main:",
      "  - heading [level=2]",
      '  - heading "" [level=3]',
      "  - heading [level=2]:",
      "    - heading [level=3]",
      '  - heading "Inbox" [level=1]',
      "  - heading [level=2]:",
      '    - link "Quarterly report"',
      "  - status: Item archived",
      "  - status: Item archived",
      '  - button "Undo"',
      '  - button "Undo"',
      '  - button "Undo"',
      '  - dialog "Confirm action":',
      "    - alert: Permanent change",
      "    - alert: Permanent change",
      '    - button "Confirm"',
      '    - button "Confirm"',
      "  - status: Sync complete",
      "  - status: Sync complete",
    ].join("\n");

    const cleaned = cleanAccessibilitySnapshotNoise(noisy);
    expect(cleaned).toBe(
      [
        "- banner:",
        "  - alert: Session expires in 5 minutes",
        '  - button "Renew"',
        "- main:",
        '  - heading "Inbox" [level=1]',
        "  - heading [level=2]:",
        '    - link "Quarterly report"',
        '  - button "Undo"',
        '  - dialog "Confirm action":',
        "    - alert: Permanent change",
        "    - alert: Permanent change",
        '    - button "Confirm"',
        '    - button "Confirm"',
      ].join("\n"),
    );

    // Auth wall cues and error messages remain intact.
    const authWall = [
      '- heading "Sign in" [level=1]',
      "- alert: Incorrect password. Try again.",
      '- textbox "Email"',
      '- button "Sign in"',
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(authWall)).toBe(authWall);
    expect(cleanAccessibilitySnapshotNoise("")).toBe("");
  });

  test("cleanAccessibilitySnapshotNoise collapses empty structural and live-region wrappers bottom-up", () => {
    const snapshot = [
      "- alert",
      "- alertdialog",
      "- status",
      "- status:",
      '  - paragraph: ""',
      "- log:",
      "- generic:",
      "- group [ref=e4]:",
      '- region ""',
      "- alert:",
      "  - generic:",
      "    - status:",
      "- main:",
      '  - heading "Dashboard" [level=1]',
      "  - region:",
      "    - alertdialog:",
      '      - generic ""',
      '  - group "Filters":',
      '    - button "All"',
      '  - region "Summary":',
      "    - generic: Active items",
    ].join("\n");

    expect(cleanAccessibilitySnapshotNoise(snapshot)).toBe(
      [
        "- main:",
        '  - heading "Dashboard" [level=1]',
        '  - group "Filters":',
        '    - button "All"',
        '  - region "Summary":',
        "    - generic: Active items",
      ].join("\n"),
    );
  });

  test("cleanAccessibilitySnapshotNoise prunes compact transient status/log/alert toasts when primary content exists", () => {
    const withMain = [
      "- main:",
      '  - heading "Inbox" [level=1]',
      '  - row "Weekly update"',
      "  - status:",
      "    - text: Message deleted.",
      '    - button "Undo"',
      '  - status "Saved"',
      "  - log:",
      "    - text: Background sync complete",
      "  - alert:",
      "    - generic: Conversation moved to Trash.",
      '    - button "Undo"',
      "  - region:",
      "    - alert:",
      "      - text: Changes saved.",
      '      - button "Dismiss"',
    ].join("\n");

    expect(cleanAccessibilitySnapshotNoise(withMain)).toBe(
      [
        "- main:",
        '  - heading "Inbox" [level=1]',
        '  - row "Weekly update"',
      ].join("\n"),
    );

    // Non-main pages with >= 2 content lines also prune transient confirmation toasts.
    const withoutMain = [
      '- heading "Items" [level=1]',
      '- listitem "Draft note"',
      "  - alert:",
      "    - generic: Item archived.",
      '    - button "Dismiss"',
    ].join("\n");

    expect(cleanAccessibilitySnapshotNoise(withoutMain)).toBe(
      ['- heading "Items" [level=1]', '- listitem "Draft note"'].join("\n"),
    );
  });

  test("cleanAccessibilitySnapshotNoise preserves payment failures, upload progress, offline/error alerts, sparse pages, and quoted+inline alerts (P1-1, P2-2, P2-3)", () => {
    // 1. Payment declined status with non-transient Retry payment button.
    const paymentDeclined = [
      "- main:",
      '  - heading "Checkout" [level=1]',
      '  - textbox "Card"',
      "  - status:",
      "    - paragraph: Payment declined. Please update your card.",
      '    - button "Retry payment"',
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(paymentDeclined)).toBe(paymentDeclined);

    // 2. Upload progress status with zero buttons.
    const uploadProgress = [
      "- main:",
      '  - heading "Drive" [level=1]',
      '  - textbox "Search"',
      "  - status: 3 files uploaded (1.2 GB of 1.2 GB)",
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(uploadProgress)).toBe(uploadProgress);

    // 3. Offline alert with OK button (standalone and with primary main content).
    const offlineAlert = [
      "- alert:",
      "  - paragraph: Connection lost. Offline mode.",
      '  - button "OK"',
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(offlineAlert)).toBe(offlineAlert);

    const offlineWithMain = [
      "- main:",
      '  - heading "Docs" [level=1]',
      '  - textbox "Search"',
      "  - alert:",
      "    - paragraph: Connection lost. Offline mode.",
      '    - button "OK"',
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(offlineWithMain)).toBe(offlineWithMain);

    // 4. Error / payment-failed alerts with Dismiss button.
    const paymentFailedAlert = [
      "- main:",
      '  - heading "Billing" [level=1]',
      '  - textbox "Search"',
      '  - alert "Alert: Payment Failed":',
      '    - button "Dismiss"',
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(paymentFailedAlert)).toBe(paymentFailedAlert);

    const error500Alert = [
      "- main:",
      '  - heading "Editor" [level=1]',
      '  - textbox "Title"',
      "  - alert:",
      "    - paragraph: Error 500 saving your document...",
      '    - button "Dismiss"',
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(error500Alert)).toBe(error500Alert);

    // 5. Sparse main page containing only a single heading plus status message.
    const sparseMainUnavailable = [
      "- main:",
      '  - heading "Error" [level=1]',
      "  - status: Service temporarily unavailable. Try again later.",
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(sparseMainUnavailable)).toBe(sparseMainUnavailable);

    // 6. Alert with BOTH quoted accessible name AND inline text (P2-2).
    const quotedAndInlineAlert = [
      "- main:",
      '  - heading "Settings" [level=1]',
      '  - textbox "Name"',
      '  - alert "Error": Could not complete request...',
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(quotedAndInlineAlert)).toBe(quotedAndInlineAlert);

    const quotedAndInlineWithDismiss = [
      "- main:",
      '  - heading "Settings" [level=1]',
      '  - textbox "Name"',
      '  - alert "Error": Could not complete request...',
      '    - button "Dismiss"',
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(quotedAndInlineWithDismiss)).toBe(quotedAndInlineWithDismiss);

    // Long quoted+inline alert exceeding 100 combined chars is preserved even without semantic keywords.
    const longCombinedAlert = [
      "- main:",
      '  - heading "Workspace" [level=1]',
      '  - textbox "Filter"',
      `  - alert "Account notice": ${"a".repeat(90)}`,
      '    - button "Dismiss"',
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(longCombinedAlert)).toBe(longCombinedAlert);

    // Non-matching button labels ("OK", "Got it", mixed buttons) and long buttonless status stay intact.
    const strictToastGuards = [
      "- main:",
      '  - heading "Inbox" [level=1]',
      '  - row "Weekly update"',
      "  - alert:",
      "    - text: Notice acknowledged.",
      '    - button "OK"',
      "  - alert:",
      "    - text: Notice acknowledged.",
      '    - button "Got it"',
      "  - status:",
      "    - text: Action applied.",
      '    - button "Dismiss"',
      '    - button "Retry payment"',
      `  - status: ${"b".repeat(85)}`,
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(strictToastGuards)).toBe(strictToastGuards);

    // Empty paragraph inside empty status collapses cleanly while transient Undo toast prunes.
    const emptyAndTransient = [
      "- alert",
      "- alertdialog",
      "- status:",
      '  - paragraph: ""',
      "- main:",
      '  - heading "Inbox" [level=1]',
      '  - row "Project update"',
      "  - status:",
      "    - text: Message deleted.",
      '    - button "Undo"',
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(emptyAndTransient)).toBe(
      ["- main:", '  - heading "Inbox" [level=1]', '  - row "Project update"'].join("\n"),
    );
  });

  test("cleanAccessibilitySnapshotNoise preserves dialogs, sparse error/auth pages, interactive alerts, and non-dismissal alerts", () => {
    // Non-empty dialog and alertdialog preserve nested status/alert/button lines verbatim.
    const withDialogs = [
      "- main:",
      '  - heading "Settings" [level=1]',
      '  - alertdialog "Delete workspace?":',
      "    - alert: This action cannot be undone.",
      "    - status: 12 items will be removed.",
      '    - button "Cancel"',
      '    - button "OK"',
      '  - dialog "Sync status":',
      "    - status: Waiting for server",
      '    - button "Close"',
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(withDialogs)).toBe(withDialogs);

    // Sparse error pages without real main content keep their status/alert message.
    const sparseError = ["- status: Service temporarily unavailable."].join("\n");
    expect(cleanAccessibilitySnapshotNoise(sparseError)).toBe(sparseError);

    const sparseMainError = [
      "- main:",
      "  - status: Session expired. Please reload.",
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(sparseMainError)).toBe(sparseMainError);

    const sparseHeadingAlert = [
      '- heading "Error" [level=1]',
      "- alert:",
      "  - text: Access denied.",
      '  - button "Dismiss"',
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(sparseHeadingAlert)).toBe(sparseHeadingAlert);

    // Interactive alerts/statuses with links or inputs stay intact even with primary content.
    const interactiveAlerts = [
      "- main:",
      '  - heading "Account" [level=1]',
      "  - alert:",
      "    - text: Payment method expired.",
      '    - link "Update billing"',
      '    - button "Dismiss"',
      "  - status:",
      "    - text: Enter verification code",
      '    - textbox "Code"',
      "  - alert:",
      "    - text: Account closure pending.",
      '    - button "Close account"',
    ].join("\n");
    expect(cleanAccessibilitySnapshotNoise(interactiveAlerts)).toBe(interactiveAlerts);
  });

  test("resolves accessible names via aria-label, multi-ID aria-labelledby, associated label, and title", async () => {
    type FakeEl = {
      tagName: string;
      textContent: string;
      children: unknown[];
      attrs: Record<string, string>;
      labels?: Array<{ textContent: string }>;
      closestLabel?: string;
      ownerDocument: { getElementById(id: string): { textContent: string } | null };
      getBoundingClientRect: () => { width: number; height: number; top: number; left: number; bottom: number; right: number };
      getAttribute: (name: string) => string | null;
      closest: (selector: string) => unknown;
      matches: () => boolean;
    };

    const byId: Record<string, { textContent: string }> = {
      sender: { textContent: "  Acme Billing " },
      subject: { textContent: "Invoice   #42" },
    };
    const ownerDocument = { getElementById: (id: string) => byId[id] ?? null };

    const makeEl = (spec: {
      tag: string;
      attrs?: Record<string, string>;
      text?: string;
      labels?: Array<{ textContent: string }>;
      closestLabel?: string;
    }): FakeEl => ({
      tagName: spec.tag.toUpperCase(),
      textContent: spec.text ?? "",
      children: [],
      attrs: spec.attrs ?? {},
      labels: spec.labels,
      closestLabel: spec.closestLabel,
      ownerDocument,
      getBoundingClientRect: () => ({ width: 20, height: 20, top: 10, left: 10, bottom: 30, right: 30 }),
      getAttribute: (name: string) => spec.attrs?.[name] ?? null,
      closest: (selector: string) => {
        if (selector === 'main, [role="main"]') return {};
        if (selector === "label" && spec.closestLabel) return { textContent: spec.closestLabel };
        return null;
      },
      matches: () => false,
    });

    const elements: FakeEl[] = [
      makeEl({ tag: "input", attrs: { type: "checkbox", "aria-labelledby": "sender   subject" } }),
      makeEl({ tag: "button", attrs: { "aria-labelledby": "sender missing" } }),
      makeEl({ tag: "input", attrs: { type: "checkbox", title: "Select message row" } }),
      makeEl({ tag: "div", attrs: { role: "checkbox" }, closestLabel: "Keep signed in" }),
      makeEl({ tag: "button", attrs: { title: "Archive message" } }),
      makeEl({ tag: "input", attrs: { type: "text", "aria-label": "Search mail", "aria-labelledby": "sender" } }),
    ];

    const origWindow = (globalThis as Record<string, unknown>).window;
    const origDocument = (globalThis as Record<string, unknown>).document;
    const origGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
    (globalThis as Record<string, unknown>).window = { innerWidth: 1280, innerHeight: 800 };
    (globalThis as Record<string, unknown>).document = {
      documentElement: { clientWidth: 1280, clientHeight: 800 },
      getElementById: ownerDocument.getElementById,
    };
    (globalThis as Record<string, unknown>).getComputedStyle = () => ({
      visibility: "visible",
      display: "block",
      opacity: "1",
      cursor: "pointer",
    });

    try {
      const handles = elements.map((el) => ({
        evaluate: async <R,>(fn: (arg: FakeEl, extra: boolean) => R, extra: boolean) => fn(el, extra),
        dispose: async () => {},
      }));
      const fakeFrame = {
        url: () => "https://mail.example/inbox",
        isDetached: () => false,
        $$: async (selector: string) => (selector.includes("a[href]") ? handles : []),
      };
      const fakePage = { frames: () => [fakeFrame] } as unknown as Page;

      const refs = await snapshotRefs(fakePage, () => true);
      expect(refs.map((r) => ({ role: r.role, name: r.name }))).toEqual([
        { role: "input", name: "Acme Billing Invoice #42" },
        { role: "input", name: "Select message row" },
        { role: "checkbox", name: "Keep signed in" },
        { role: "input", name: "Search mail" },
        { role: "button", name: "Acme Billing" },
        { role: "button", name: "Archive message" },
      ]);
    } finally {
      if (origWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = origWindow;
      if (origDocument === undefined) delete (globalThis as Record<string, unknown>).document;
      else (globalThis as Record<string, unknown>).document = origDocument;
      if (origGetComputedStyle === undefined) delete (globalThis as Record<string, unknown>).getComputedStyle;
      else (globalThis as Record<string, unknown>).getComputedStyle = origGetComputedStyle;
    }
  });
});

describe("Step 3: interaction summaries & payment regex", () => {
  test("summarizes paste without leaking value, plus coords/text/print_to_pdf", () => {
    expect(
      summarizeActionTarget({ type: "paste", selector: "", value: "super-secret-value" }),
    ).not.toContain("super-secret-value");
    expect(summarizeActionTarget({ type: "print_to_pdf", selector: "" })).toBe("Print page to PDF");
    expect(summarizeActionTarget({ type: "click", selector: "", x: 120, y: 240, button: "right" })).toBe(
      "click(120,240, right)",
    );
    expect(summarizeActionTarget({ type: "drag", selector: "", x: 10, y: 20, toX: 100, toY: 200 })).toBe(
      "drag(10,20 -> 100,200)",
    );
    expect(summarizeActionTarget({ type: "click", selector: "", text: "Compose" })).toBe(
      "click(text=Compose)",
    );
    expect(PAYMENT_SUBMIT_PATTERN.test("Pay now")).toBe(true);
    expect(PAYMENT_SUBMIT_PATTERN.test("Place your order")).toBe(true);
    expect(PAYMENT_SUBMIT_PATTERN.test("Compose email")).toBe(false);
  });
});

describe("Step 3: pointer actions, press, copy/paste, print_to_pdf", () => {
  function makeMockTab(page: Page, profileId = "prof1", clientId = "client1"): OwnedClientTab {
    return {
      profileId,
      clientId,
      tabId: "tab1",
      page,
      lastHttpStatus: 200,
      pendingDialog: null,
      armedDialog: null,
      lastHandledDialog: null,
      interceptor: {
        ensureAttached: async () => {},
        clearLastBlocked: () => {},
        getLastBlocked: () => null,
        getRecentBlocked: () => [],
        getAllowedPopups: () => [],
      } as unknown as OwnedClientTab["interceptor"],
    } as OwnedClientTab;
  }

  test("selector-optional press inspects activeElement and escalates Enter on form submit to APPROVAL_REQUIRED", async () => {
    let pressed = "";
    const page = {
      url: () => "https://example.com/form",
      isClosed: () => false,
      evaluate: async () => ({
        text: "",
        blockedSecret: false,
        isPaymentFrame: false,
        label: "pay-btn Pay now",
        implicitSubmit: true,
      }),
      keyboard: {
        press: async (k: string) => { pressed = k; },
      },
    } as unknown as Page;

    await expect(
      executeInteraction({
        tab: makeMockTab(page),
        policy: makeFakePolicy(),
        action: { type: "press", selector: "", key: "Enter" },
      }),
    ).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
    expect(pressed).toBe("");

    // Non-submit key executes directly via page.keyboard.press
    const res = await executeInteraction({
      tab: makeMockTab(page),
      policy: makeFakePolicy(),
      action: { type: "press", selector: "", key: "Escape" },
    });
    expect(res.executed).toBe(true);
    expect(pressed).toBe("Escape");
  });

  test("coordinate click enforces viewport bounds, secret/payment iframe refusal, and Pay escalation", async () => {
    const outOfBoundsPage = {
      url: () => "https://shop.example/checkout",
      isClosed: () => false,
      evaluate: async () => ({
        outOfBounds: true,
        viewportWidth: 800,
        viewportHeight: 600,
        blockedSecret: false,
        isPaymentFrame: false,
        label: "",
        tagName: "",
        role: "",
        implicitSubmit: false,
      }),
    } as unknown as Page;
    await expect(
      executeInteraction({
        tab: makeMockTab(outOfBoundsPage),
        policy: makeFakePolicy(),
        action: { type: "click", selector: "", x: 999, y: 10 },
      }),
    ).rejects.toMatchObject({
      code: "VALIDATION_ERROR",
      details: { reasonCode: "COORDINATES_OUT_OF_BOUNDS" },
    });

    const payFramePage = {
      url: () => "https://shop.example/checkout",
      isClosed: () => false,
      evaluate: async () => ({
        outOfBounds: false,
        viewportWidth: 800,
        viewportHeight: 600,
        blockedSecret: true,
        isPaymentFrame: true,
        label: "cardNumber",
        tagName: "iframe",
        role: "iframe",
        implicitSubmit: false,
      }),
    } as unknown as Page;
    await expect(
      executeInteraction({
        tab: makeMockTab(payFramePage),
        policy: makeFakePolicy(),
        action: { type: "click", selector: "", x: 200, y: 200 },
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      details: { reasonCode: "PAYMENT_FRAME_TARGET_BLOCKED" },
    });

    const payBtnPage = {
      url: () => "https://shop.example/checkout",
      isClosed: () => false,
      evaluate: async () => ({
        outOfBounds: false,
        viewportWidth: 800,
        viewportHeight: 600,
        blockedSecret: false,
        isPaymentFrame: false,
        label: "Pay now",
        tagName: "button",
        role: "button",
        implicitSubmit: false,
      }),
    } as unknown as Page;
    await expect(
      executeInteraction({
        tab: makeMockTab(payBtnPage),
        policy: makeFakePolicy(),
        action: { type: "click", selector: "", x: 200, y: 200 },
      }),
    ).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
  });

  test("copy refuses secrets and never calls navigator.clipboard; paste uses CDP Input.insertText", async () => {
    const cdpCalls: Array<{ method: string; params: unknown }> = [];
    const secretPage = {
      url: () => "https://example.com/login",
      isClosed: () => false,
      evaluate: async () => ({
        text: "",
        blockedSecret: true,
        isPaymentFrame: false,
        label: "password",
        implicitSubmit: false,
      }),
    } as unknown as Page;
    await expect(
      executeInteraction({
        tab: makeMockTab(secretPage),
        policy: makeFakePolicy(),
        action: { type: "copy", selector: "" },
      }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
      details: { reasonCode: "SECRET_FIELD_TARGET_BLOCKED" },
    });

    const normalPage = {
      url: () => "https://example.com/note",
      isClosed: () => false,
      evaluate: async () => ({
        text: "A".repeat(9000),
        blockedSecret: false,
        isPaymentFrame: false,
        label: "note",
        implicitSubmit: false,
      }),
      context: () => ({
        newCDPSession: async () => ({
          send: async (method: string, params: unknown) => {
            cdpCalls.push({ method, params });
            return {};
          },
          detach: async () => {},
        }),
      }),
    } as unknown as Page;

    const copyRes = await executeInteraction({
      tab: makeMockTab(normalPage),
      policy: makeFakePolicy(),
      action: { type: "copy", selector: "" },
    });
    expect(copyRes.executed).toBe(true);
    expect(copyRes.message.length).toBe(8192);

    const pasteRes = await executeInteraction({
      tab: makeMockTab(normalPage),
      policy: makeFakePolicy(),
      action: { type: "paste", selector: "", value: "hello world" },
    });
    expect(pasteRes.executed).toBe(true);
    expect(cdpCalls).toEqual([{ method: "Input.insertText", params: { text: "hello world" } }]);
  });

  test("print_to_pdf enforces Files gate and stages bounded PDF receipt", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "hh-pdf-test-"));
    try {
      const pdfBytes = Buffer.from("%PDF-1.4\nhello pdf\n%%EOF");
      const page = {
        url: () => "https://example.com/invoice",
        title: async () => "Invoice #42",
        isClosed: () => false,
        evaluate: async () => {},
        context: () => ({
          newCDPSession: async () => ({
            send: async (method: string) => {
              if (method === "Page.printToPDF") {
                return { data: pdfBytes.toString("base64") };
              }
              return {};
            },
            detach: async () => {},
          }),
        }),
      } as unknown as Page;

      // Without Files enabled -> STAGING_DISABLED
      await expect(
        executeInteraction({
          tab: makeMockTab(page),
          policy: makeFakePolicy(),
          homeDir: tmpHome,
          action: { type: "print_to_pdf", selector: "" },
        }),
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        details: { reasonCode: "STAGING_DISABLED" },
      });

      // With Files enabled via store mock -> stages PDF with receipt
      const fakeStore = {
        getProfile: () => ({ id: "prof1", stagingEnabled: true }),
      } as unknown as Parameters<typeof executeInteraction>[0]["store"];
      const res = await executeInteraction({
        tab: makeMockTab(page),
        policy: makeFakePolicy(),
        store: fakeStore,
        homeDir: tmpHome,
        action: { type: "print_to_pdf", selector: "" },
      });
      expect(res.executed).toBe(true);
      expect(res.downloadReceipt?.bytes).toBe(pdfBytes.byteLength);
      expect(res.downloadReceipt?.filename).toContain(".pdf");
      expect(res.downloadReceipt?.sha256).toMatch(/^[0-9a-f]{64}$/);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});

describe("Step 3: screenshot & set_viewport popupIndex and color_scheme", () => {
  test("targets popupIndex and applies emulateMedia colorScheme", async () => {
    const popupMedia: Array<unknown> = [];
    const mainMedia: Array<unknown> = [];
    const makePage = (url: string, mediaSink: Array<unknown>) => {
      let vp = { width: 800, height: 600, dpr: 1 };
      return {
        url: () => url,
        isClosed: () => false,
        setViewportSize: async (size: { width: number; height: number }) => {
          vp = { width: size.width, height: size.height, dpr: size.width === 390 ? 2 : 1 };
        },
        emulateMedia: async (opts: unknown) => {
          mediaSink.push(opts);
        },
        evaluate: async () => ({
          width: vp.width,
          height: vp.height,
          visualWidth: vp.width,
          visualHeight: vp.height,
          visualScale: 1,
          devicePixelRatio: vp.dpr,
          scrollableWidth: vp.width,
          scrollableHeight: vp.height,
        }),
        viewportSize: () => ({ width: vp.width, height: vp.height }),
        once: () => {},
        context: () => ({
          newCDPSession: async () => ({ send: async () => {}, detach: async () => {} }),
        }),
        locator: () => ({}),
        screenshot: async () => {
          const buf = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0, 0, 0, 0, 0x01, 0x01, 0x11, 0x00]);
          buf.writeUInt16BE(vp.height * vp.dpr, 7);
          buf.writeUInt16BE(vp.width * vp.dpr, 9);
          return buf;
        },
      } as unknown as Page;
    };

    const mainPage = makePage("https://main.example", mainMedia);
    const popupPage = makePage("https://popup.example", popupMedia);
    const tab = {
      profileId: "p1",
      clientId: "c1",
      tabId: "t1",
      page: mainPage,
      interceptor: { getAllowedPopups: () => [popupPage] },
    } as unknown as OwnedClientTab;

    const spec = resolveViewportSpec({ preset: "mobile", popupIndex: 0, color_scheme: "dark" });
    expect(spec.popupIndex).toBe(0);
    expect(spec.color_scheme).toBe("dark");

    const vpRes = await setPageViewport({
      tab,
      options: { preset: "mobile", popupIndex: 0, color_scheme: "dark" },
    });
    expect(vpRes.popupIndex).toBe(0);
    expect(vpRes.color_scheme).toBe("dark");
    expect(popupMedia).toEqual([{ colorScheme: "dark" }]);
    expect(mainMedia).toEqual([]);

    const shot = await takeScreenshot({
      tab,
      policy: makeFakePolicy(),
      options: { format: "jpeg", popupIndex: 0 },
    });
    expect(shot.origin).toBe("https://popup.example");
  });
});

describe("Step 3: 1Password card blind fill & challenge createdAt", () => {
  test("readOnePasswordCardForApprovedFill parses fields, handles YYYYMM and MM/YY, rejects bad ids, detects lock", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "hh-op-card-"));
    try {
      const fakeOpPath = path.join(tmpHome, "op");
      fs.writeFileSync(fakeOpPath, "#!/bin/sh\n", { mode: 0o755 });
      fs.writeFileSync(
        path.join(tmpHome, "credential-providers.json"),
        JSON.stringify({
          providers: {
            "1password": {
              kind: "cli",
              executable: fakeOpPath,
              args: ["item", "get", "$key", "--format", "json"],
              checks: [],
              valuePath: [],
            },
          },
          providerOrder: ["1password"],
          logins: [],
        }),
      );

      const badId = await readOnePasswordCardForApprovedFill(tmpHome, "--flag-inject");
      expect(badId.errorCode).toBe("VAULT_SECRET_NOT_FOUND");

      const okRes = await readOnePasswordCardForApprovedFill(
        tmpHome,
        "item_abc123",
        undefined,
        async (_src, args) => {
          expect(args).toEqual(["item", "get", "item_abc123", "--format", "json"]);
          return JSON.stringify({
            id: "item_abc123",
            category: "CREDIT_CARD",
            fields: [
              { id: "ccnum", label: "number", value: "4242 4242 4242 4242" },
              { id: "cvv", label: "verification number", value: "123" },
              { id: "expiry", label: "expiry date", value: 202908 },
              { id: "cardholder", label: "cardholder name", value: "Ada Lovelace" },
              { id: "zip", label: "postal code", value: "94107" },
            ],
          });
        },
      );
      expect(okRes.locked).toBe(false);
      expect(okRes.card).toEqual({
        number: "4242424242424242",
        code: "123",
        expMonth: "08",
        expYear: "2029",
        cardholderName: "Ada Lovelace",
        postalCode: "94107",
      });

      const lockedRes = await readOnePasswordCardForApprovedFill(
        tmpHome,
        "item_abc123",
        undefined,
        async () => {
          const err = new Error("account is locked — please sign in");
          throw err;
        },
      );
      expect(lockedRes.locked).toBe(true);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });

  test("runtimeListAuthChallenges emits ISO createdAt on every pending challenge", () => {
    const authChallenges = new SignInChallengeRegistry();
    authChallenges.create({
      clientId: "c1",
      profileId: "p1",
      origin: "https://example.com",
      kind: "otp",
      portalKind: "otp",
    });
    const list = runtimeListAuthChallenges({
      homeDir: os.tmpdir(),
      policy: makeFakePolicy(),
      authChallenges,
      signInBreaker: { reset() {}, tryReserve: () => true, recordFailure() {}, isTripped: () => false } as never,
      challengeE2ee: {} as never,
      challengeE2eePublicJwk: null,
      keepAlive: {} as never,
      buildTakeoverUrl: () => "https://hansonhub.dev/portal",
      enqueueClientOp: (_p, _c, fn) => fn(),
      requireExistingClientTab: async () => { throw new Error("unused"); },
      resolveBoundChallengePage: () => null,
      watchPageChallenges: () => {},
    });
    expect(list).toHaveLength(1);
    expect(typeof list[0]?.createdAt).toBe("string");
    expect(Number.isFinite(Date.parse(list[0]!.createdAt as string))).toBe(true);
  });

  test("IdP-bound OAuth popup preserves takeoverHandoffId and passes exact-origin popup to yieldForHumanActivity", async () => {
    const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "hh-oauth-edge-"));
    try {
      const fakeOpPath = path.join(tmpHome, "mock-vault");
      fs.writeFileSync(fakeOpPath, "#!/bin/sh\necho user@example.com\n", { mode: 0o755 });
      fs.writeFileSync(
        path.join(tmpHome, "credential-providers.json"),
        JSON.stringify({
          providers: {
            custom: {
              kind: "cli",
              executable: fakeOpPath,
              args: ["$key"],
              checks: [],
              valuePath: [],
            },
          },
          providerOrder: ["custom"],
          logins: [
            {
              profile: "p1",
              provider: "custom",
              flow: "form",
              username: "work@example.com",
              passwordKey: "google-login",
              loginUrl: "https://accounts.google.com/signin",
              usernameSelector: "#email",
              passwordSelector: "#password",
              accountSelector: "span",
            },
          ],
        }),
      );
      const mainPage = { url: () => "https://mail.google.com/mail/u/0/", isClosed: () => false } as unknown as Page;
      const idpPopup = { url: () => "https://accounts.google.com/signin", isClosed: () => false } as unknown as Page;
      const tab = {
        profileId: "p1",
        clientId: "c1",
        tabId: "t1",
        page: mainPage,
        interceptor: { getAllowedPopups: () => [idpPopup] },
      } as unknown as OwnedClientTab;

      const remembered: Array<Page> = [];
      let pendingNudges = 0;
      const authChallenges = new SignInChallengeRegistry();
      const res = await signInWithVault(
        {
          homeDir: tmpHome,
          policy: makeFakePolicy({
            evaluateAgentSecretsSignIn: (_c, _p, origin) => ({
              mode: "ask",
              allowed: false,
              requiresApproval: true,
              reasonCode: "ASK",
              origin,
            }),
          }),
          authChallenges,
          signInBreaker: { reset() {}, tryReserve: () => true, recordFailure() {}, isTripped: () => false } as never,
          keepAlive: { markSignedIn() {} } as never,
          tabs: { getExistingTab: () => tab } as never,
          buildTakeoverUrl: () => "https://hansonhub.dev/portal",
          clearPassiveAndResetBreakers: () => {},
          enqueueClientOp: (_p, _c, fn) => fn(),
          rememberTakeoverTarget: (_t, page) => {
            if (page) remembered.push(page);
            return "ho_popup_1";
          },
          requireExistingClientTab: async () => tab,
          surfacePageAuthChallenge: async () => null,
          tryAutoHeadedFallback: async () => null,
          watchPageChallenges: () => {},
          onPendingRequestCreated: () => { pendingNudges += 1; },
        },
        "c1",
        "p1",
        "https://mail.google.com",
      );
      expect(res.status).toBe("consent_required");
      expect(res.takeoverHandoffId).toBe("ho_popup_1");
      expect(remembered[0]).toBe(idpPopup);
      expect(pendingNudges).toBe(1);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  });
});
