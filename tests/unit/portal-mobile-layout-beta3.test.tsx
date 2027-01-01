import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { createElement, act } from "../../portal/node_modules/react";
import { createRoot } from "../../portal/node_modules/react-dom/client";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import { AgentPromptPreview } from "../../portal/src/components/AgentPromptPreview";
import { SegmentedControl } from "../../portal/src/components/SegmentedControl";
import {
  TakeoverOverlayHud,
  type TakeoverOverlayHudProps,
} from "../../portal/src/components/recovery/TakeoverOverlayHud";
import type { PortalAdapter, TakeoverFrameSnapshot } from "../../portal/src/types";

function readRepoFile(relPath: string): string {
  return readFileSync(new URL(`../../${relPath}`, import.meta.url), "utf8");
}

function makeCssBlock(css: string, selectorStart: string): string {
  const idx = css.indexOf(selectorStart);
  if (idx === -1) return "";
  const open = css.indexOf("{", idx);
  if (open === -1) return "";
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return css.slice(idx, i + 1);
    }
  }
  return "";
}

function makeNum(block: string, prop: string): number {
  const m = block.match(new RegExp(`${prop}:\\s*([0-9.]+)px`));
  return m ? Number(m[1]) : NaN;
}

function makeStubAdapter(): PortalAdapter {
  return {
    mode: "local",
    loadSnapshot: async () => {
      throw new Error("unused");
    },
  } as unknown as PortalAdapter;
}

function makeHudProps(overrides?: Partial<TakeoverOverlayHudProps>): TakeoverOverlayHudProps {
  const noopRef = { current: null };
  const frame: TakeoverFrameSnapshot = {
    profileId: "studio",
    mimeType: "image/jpeg",
    base64: "eA==",
    width: 390,
    height: 844,
    url: "https://example.com",
    origin: "https://example.com",
    title: "Example",
    timestamp: "2027-01-01T00:00:00Z",
    hasVaultEntry: true,
    activeInput: { editable: false, hasSelection: false, hasLoginForm: false },
  };
  return {
    open: true,
    overlayRef: noopRef,
    closeBtnRef: noopRef,
    stageRef: noopRef,
    cursorRef: noopRef,
    kbdProxyRef: noopRef,
    pasteFallbackRef: noopRef,
    overlayClass: "takeover-overlay is-fullscreen",
    overlayStyle: {},
    fullscreen: true,
    isWatchMode: false,
    hudHidden: false,
    hudPinned: false,
    takeover: true,
    studioOnly: true,
    busy: false,
    switchingMode: false,
    stageTransitioning: false,
    magnified: false,
    fitViewport: true,
    trackpadMode: false,
    cursorDragging: false,
    touchKeyboardOpen: false,
    pasteFallbackOpen: false,
    pasteFallbackText: "",
    pagesExpanded: false,
    hasMultiplePages: false,
    openPages: [],
    visibleOtherPages: [],
    overflowPageCount: 0,
    profileId: "studio",
    profileName: "Studio",
    nodeId: "node-1",
    profilePaused: false,
    adapter: makeStubAdapter(),
    painter: { attach: () => {}, draw: () => {}, clear: () => {} } as unknown as TakeoverOverlayHudProps["painter"],
    frame,
    origin: "https://example.com",
    displayHost: "example.com",
    statusDotClass: "takeover-pill-dot is-control",
    currentBwLabel: "Auto",
    connState: "connected",
    error: "",
    statusNote: "",
    takeoverConflict: false,
    canTakeover: true,
    canImmediateStart: true,
    pending: null,
    needsHost: false,
    sites: [],
    destination: "",
    invalidSite: false,
    activeAgentAction: null,
    visibleBarrier: null,
    barrierKey: null,
    tapRipple: null,
    virtualCursorPx: null,
    showCopyBtn: true,
    showPasteBtn: true,
    showKeyboardBtn: true,
    showVaultBtn: true,
    vaultKey: "vk-1",
    vaultOrigin: "https://example.com",
    vaultOpen: false,
    viewerSessionId: "sess-1",
    keyboardTarget: null,
    onClose: () => {},
    onShowHud: () => {},
    onTuckHud: () => {},
    onTogglePagesExpanded: () => {},
    onClosePagesExpanded: () => {},
    onBeginTabChipHold: () => {},
    onEndTabChipHold: () => {},
    onTabChipClick: () => {},
    onSwitchPage: () => {},
    onCycleBandwidth: () => {},
    onToggleMagnified: () => {},
    onToggleFitViewport: () => {},
    onToggleFullscreen: () => {},
    onDestinationChange: () => {},
    onStart: () => {},
    onResume: () => {},
    onSwitchMode: () => {},
    onViewportClick: () => {},
    onViewportTouchStart: () => {},
    onViewportTouchMove: () => {},
    onViewportTouchEnd: () => {},
    onViewportTouchCancel: () => {},
    onViewportWheel: () => {},
    onViewportKeyDown: () => {},
    onDismissBarrier: () => {},
    onKbdFocus: () => {},
    onKbdBlur: () => {},
    onKbdCompositionStart: () => {},
    onKbdCompositionEnd: () => {},
    onKbdInput: () => {},
    onKbdPaste: () => {},
    onKbdKeyDown: () => {},
    onDismissToast: () => {},
    onPasteFallbackTextChange: () => {},
    onSubmitPasteFallback: () => {},
    onClosePasteFallback: () => {},
    onQuickCopy: () => {},
    onQuickPaste: () => {},
    onToggleKeyboard: () => {},
    onSetTrackpadEnabled: () => {},
    onShowVault: () => {},
    onCloseVault: () => {},
    onVaultFill: () => {},
    onVaultDone: () => {},
    ...overrides,
  };
}

async function withDom(fn: (win: Window, container: HTMLDivElement) => Promise<void>) {
  const win = new Window({ url: "https://beta.hansonhub.dev/portal/" });
  const globals = {
    window: win,
    document: win.document,
    navigator: win.navigator,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    ResizeObserver: win.ResizeObserver,
    MutationObserver: win.MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const original = Object.keys(globals).map(
    (key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)] as const,
  );
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true });
  }
  const container = win.document.createElement("div");
  win.document.body.appendChild(container);
  try {
    await fn(win, container);
  } finally {
    for (const [key, descriptor] of original) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    }
    await win.happyDOM.close();
  }
}

describe("Beta.3 mobile layout & 320px dock invariants", () => {
  test("1. Control dock keeps all buttons permanently visible in studioOnly and non-studioOnly modes", async () => {
    await withDom(async (win, container) => {
      const root = createRoot(container);

      await act(async () => {
        root.render(createElement(TakeoverOverlayHud, makeHudProps({ studioOnly: true, pending: null })));
      });

      const studioDock = win.document.querySelector(".is-control-dock");
      expect(studioDock).toBeTruthy();
      const studioBtns = Array.from(studioDock!.querySelectorAll("button"));
      // Copy, Paste, Keyboard, Direct touch, Trackpad cursor, Vault, Hand back
      expect(studioBtns).toHaveLength(7);
      expect(studioBtns.map((b) => b.getAttribute("aria-label"))).toEqual([
        "Copy from remote browser",
        "Paste to remote browser",
        "Show keyboard",
        "Direct touch mode",
        "Trackpad cursor mode",
        "Open vaults",
        "Hand back control to agent",
      ]);
      expect(studioBtns.every((b) => !b.hasAttribute("style"))).toBe(true);

      await act(async () => {
        root.render(
          createElement(TakeoverOverlayHud, makeHudProps({ studioOnly: false, profilePaused: true, pending: null })),
        );
      });
      const pausedBtns = Array.from(win.document.querySelectorAll(".is-control-dock button"));
      // Copy, Paste, Keyboard, Direct touch, Trackpad cursor, Vault, Hand back icon, Done
      expect(pausedBtns).toHaveLength(8);
      expect(pausedBtns[6]?.getAttribute("aria-label")).toBe("Hand back control to agent");
      expect(pausedBtns[7]?.textContent).toBe("Done");

      await act(async () => root.unmount());
    });
  });

  test("2. workspace-takeover.css keeps .is-control-dock inside 320px and 390px single-row budgets", () => {
    const css = readRepoFile("portal/src/styles/workspace-takeover.css");
    const media480 = makeCssBlock(css, "@media (max-width: 480px)");
    const media360 = makeCssBlock(css, "@media (max-width: 360px)");

    expect(media480).toContain("flex-wrap: nowrap;");
    expect(media360).toContain(".takeover-dock-pill.is-control-dock");
    expect(media360).toContain("max-width: calc(100vw - 8px);");
    expect(media360).toContain("transform: translate3d(28px, 0, 0);");
    expect(media480).toContain("transform: translate3d(34px, 0, 0);");

    // Verify exact pixel math for 320px viewport (studioOnly Hand back layout)
    const icon320 = makeNum(makeCssBlock(media360, ".is-control-dock .takeover-dock-icon-btn"), "width");
    const toggleOpt320 = makeNum(makeCssBlock(media360, ".is-control-dock .takeover-input-opt"), "width");
    const dock320 = makeCssBlock(media360, ".takeover-dock-pill.is-control-dock");
    const gap320 = makeNum(dock320, "gap");
    const padMatch320 = dock320.match(/padding:\s*[0-9.]+px\s+([0-9.]+)px/);
    const padX320 = padMatch320 ? Number(padMatch320[1]) : NaN;
    const outerMatch320 = makeCssBlock(media360, ".takeover-floating-bottom:has(.is-control-dock)").match(
      /padding-inline:\s*([0-9.]+)px/,
    );
    const outerX320 = outerMatch320 ? Number(outerMatch320[1]) : NaN;
    const primary320 = makeCssBlock(media360, ".is-control-dock .takeover-dock-primary");
    const primaryPadMatch320 = primary320.match(/padding:\s*0\s+([0-9.]+)px/);
    const primaryPadX320 = primaryPadMatch320 ? Number(primaryPadMatch320[1]) : NaN;
    const primaryGap320 = makeNum(primary320, "gap");
    const primaryIcon320 = makeNum(makeCssBlock(media360, ".is-control-dock .takeover-dock-primary svg"), "width");

    const toggleOuter320 = toggleOpt320 * 2 + 4 + 2;
    const handBackMaxWidth320 = primaryPadX320 * 2 + primaryIcon320 + primaryGap320 + 2 + 64;
    const studioTotal320 =
      outerX320 * 2 + padX320 * 2 + gap320 * 5 + icon320 * 4 + toggleOuter320 + handBackMaxWidth320;
    expect(studioTotal320).toBeLessThanOrEqual(320);

    // Verify 320px non-studioOnly layout (5 icon buttons + toggle + "Done")
    const doneMaxWidth320 = primaryPadX320 * 2 + primaryIcon320 + primaryGap320 + 2 + 32;
    const pausedTotal320 =
      outerX320 * 2 + padX320 * 2 + gap320 * 6 + icon320 * 5 + toggleOuter320 + doneMaxWidth320;
    expect(pausedTotal320).toBeLessThanOrEqual(320);

    // Verify 390px viewport (media480 rules)
    const icon390 = makeNum(makeCssBlock(media480, ".is-control-dock .takeover-dock-icon-btn"), "width");
    const toggleOpt390 = makeNum(makeCssBlock(media480, ".is-control-dock .takeover-input-opt"), "width");
    const dock390 = makeCssBlock(media480, ".takeover-dock-pill.is-control-dock");
    const gap390 = makeNum(dock390, "gap");
    const padMatch390 = dock390.match(/padding:\s*[0-9.]+px\s+([0-9.]+)px/);
    const padX390 = padMatch390 ? Number(padMatch390[1]) : NaN;
    const primary390 = makeCssBlock(media480, ".is-control-dock .takeover-dock-primary");
    const primaryPadMatch390 = primary390.match(/padding:\s*0\s+([0-9.]+)px/);
    const primaryPadX390 = primaryPadMatch390 ? Number(primaryPadMatch390[1]) : NaN;
    const primaryGap390 = makeNum(primary390, "gap");

    const toggleOuter390 = toggleOpt390 * 2 + 4 + 2;
    const handBackMaxWidth390 = primaryPadX390 * 2 + 15 + primaryGap390 + 2 + 68;
    const studioTotal390 = 12 + padX390 * 2 + gap390 * 5 + icon390 * 4 + toggleOuter390 + handBackMaxWidth390;
    expect(studioTotal390).toBeLessThanOrEqual(390);
  });

  test("3. modals.css enforces nested-scroll containment and sticky footers without clipping impact sheet", () => {
    const modalsCss = readRepoFile("portal/src/styles/modals.css");
    const modalCard = makeCssBlock(modalsCss, ".modal-card {");
    const modalBody = makeCssBlock(modalsCss, ".modal-body {");
    const modalFooter = makeCssBlock(modalsCss, ".modal-footer-actions {");
    const impactInspector = makeCssBlock(modalsCss, ".impact-inspector {");
    const codeWell = makeCssBlock(modalsCss, ".code-well {");

    expect(modalCard).toContain("min-height: 0;");
    expect(modalCard).toContain("overflow-y: auto;");
    expect(modalCard).toContain("overscroll-behavior: contain;");
    expect(modalCard).toContain("-webkit-overflow-scrolling: touch;");

    expect(modalBody).toContain("min-width: 0;");
    expect(modalBody).toContain("min-height: 0;");
    expect(modalBody).toContain("overflow-y: auto;");
    expect(modalBody).toContain("overscroll-behavior: contain;");
    expect(modalBody).toContain("-webkit-overflow-scrolling: touch;");

    expect(modalFooter).toContain("position: sticky;");
    expect(modalFooter).toContain("bottom: 0;");
    expect(impactInspector).toContain("overflow: visible;");
    expect(codeWell).toContain("min-width: 0;");
    expect(codeWell).toContain("max-width: 100%;");
  });

  test("4. base.css contains equalWidth SegmentedControl and AgentPromptPreview on 320px/390px", () => {
    const baseCss = readRepoFile("portal/src/styles/base.css");
    const equalTrack = makeCssBlock(baseCss, ".seg-pill-track.is-equal {");
    const promptView = makeCssBlock(baseCss, ".prompt-human-view {");
    const media380 = makeCssBlock(baseCss, "@media (max-width: 380px)");

    expect(equalTrack).toContain("min-width: 0;");
    expect(equalTrack).toContain("max-width: 100%;");
    expect(equalTrack).toContain("overflow-x: auto;");
    expect(equalTrack).toContain("scrollbar-width: none;");

    expect(promptView).toContain("min-width: 0;");
    expect(promptView).toContain("max-width: 100%;");
    expect(promptView).toContain("overflow-wrap: anywhere;");

    expect(media380).toContain(".seg-pill-track.is-equal .seg-pill-btn");
  });

  test("5. AgentPromptPreview and SegmentedControl(equalWidth) render cleanly without inline styles or raw colors", () => {
    const html = renderToStaticMarkup(
      createElement(
        "div",
        null,
        createElement(SegmentedControl, {
          ariaLabel: "Access tier",
          role: "radiogroup",
          size: "sm",
          equalWidth: true,
          value: "read",
          onChange: () => {},
          options: [
            { value: "read", label: "Read", tone: "allow" },
            { value: "ask", label: "Ask first", tone: "approve" },
            { value: "block", label: "Block", tone: "deny" },
          ],
        }),
        createElement(AgentPromptPreview, {
          lead: "Review this site policy:",
          steps: [
            { title: "Check host", body: "Confirm the origin matches your workspace." },
            { title: "Apply rule", body: "Save without exposing credentials." },
          ],
        }),
      ),
    );

    expect(html).toContain("seg-pill-track is-size-sm is-display-text-only is-equal");
    expect(html).toContain("prompt-human-view");
    expect(html).not.toContain('style="');
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(html).not.toMatch(/\brgba?\(|\bhsla?\(/i);
  });

  test("6. TakeoverOverlayHud and AgentPromptPreview obey strict UI lint invariants", () => {
    for (const relPath of [
      "portal/src/components/recovery/TakeoverOverlayHud.tsx",
      "portal/src/components/AgentPromptPreview.tsx",
    ]) {
      const src = readRepoFile(relPath);
      expect(src).not.toContain("<svg");
      expect(src).not.toContain("eslint-disable");
      expect(src).not.toContain("127.0.0.1");
      expect(src).not.toMatch(/\b(Os|Browser|Vault)IdentityIcon[^>]*(className|style|width|height|fill|stroke|color)=/);
      expect(src).not.toMatch(/["']#[0-9a-fA-F]{3,8}["']/);
    }
  });
});
