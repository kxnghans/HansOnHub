import { describe, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import {
  HansonError,
  type IPolicyEvaluator,
  type InteractAction,
  type InteractResult,
} from "../../../src/contracts";
import type { OwnedClientTab } from "../../../src/browser/tab-manager";
import type { TargetHandle } from "../../../src/browser/page/common";
import { preflightTargetInteraction } from "../../../src/browser/page/interaction/target-preflight";
import {
  applyNavigationReceipt,
  attachOpenPopupsToError,
} from "../../../src/browser/page/interaction/outcome";
import { authorizeAndDispatch } from "../../../src/browser/page/interaction/target-dispatch";
import {
  TOTP_ROLLOVER_WARNING_SECONDS,
  build2faGuidance,
  classifyBlindFillFailure,
  diagnoseMissingPassword,
} from "../../../src/browser/login/blind-fill-diagnostics";
import { detectAuthWallHeuristics } from "../../../src/browser/login/auth-wall-detection";
import {
  SignInChallengeRegistry,
  SignInCircuitBreaker,
  executeHeuristicSignIn,
} from "../../../src/browser/local-login";
import type { ResolvedVaultBinding } from "../../../src/browser/vault/bindings";
import type { UploadValidationContext } from "../../../src/browser/page/upload-dispatch";

interface FakeDomNode {
  nodeType: number;
  nodeValue?: string;
  tagName: string;
  hidden?: boolean;
  attrs: Record<string, string>;
  childNodes: FakeDomNode[];
  textContent: string;
  style?: { display?: string; visibility?: string };
  shadowRoot?: FakeRoot | null;
  id?: string;
  name?: string;
  title?: string;
  src?: string;
  form?: object | null;
  type?: string;
  ownerDocument?: { getElementById: (id: string) => FakeDomNode | null };
  getAttribute: (key: string) => string | null;
  hasAttribute: (key: string) => boolean;
  closest: (selector: string) => FakeDomNode | null;
  getClientRects: () => Array<{ width: number; height: number }>;
  querySelectorAll: (selector: string) => FakeDomNode[];
}

interface FakeRoot {
  querySelectorAll: (selector: string) => FakeDomNode[];
}

function makeTextNode(value: string): FakeDomNode {
  return {
    nodeType: 3,
    nodeValue: value,
    tagName: "#TEXT",
    attrs: {},
    childNodes: [],
    textContent: value,
    getAttribute: () => null,
    hasAttribute: () => false,
    closest: () => null,
    getClientRects: () => [],
    querySelectorAll: () => [],
  };
}

function makeElementNode(opts: {
  tagName: string;
  attrs?: Record<string, string>;
  children?: FakeDomNode[];
  textContent?: string;
  hidden?: boolean;
  style?: { display?: string; visibility?: string };
  shadowRoot?: FakeRoot | null;
  closestMatch?: FakeDomNode | null;
  ownerDocument?: { getElementById: (id: string) => FakeDomNode | null };
  rects?: Array<{ width: number; height: number }>;
}): FakeDomNode {
  const attrs = opts.attrs ?? {};
  const childNodes = opts.children ?? [];
  const node: FakeDomNode = {
    nodeType: 1,
    tagName: opts.tagName.toUpperCase(),
    hidden: opts.hidden ?? ("hidden" in attrs),
    attrs,
    childNodes,
    textContent:
      opts.textContent ??
      childNodes.map((child) => child.textContent).join(" "),
    style: opts.style,
    shadowRoot: opts.shadowRoot ?? null,
    id: attrs.id ?? "",
    name: attrs.name ?? "",
    title: attrs.title ?? "",
    src: attrs.src ?? "",
    type: attrs.type ?? "",
    form: null,
    ownerDocument: opts.ownerDocument,
    getAttribute: (key: string) => attrs[key] ?? null,
    hasAttribute: (key: string) => key in attrs,
    closest: (selector: string) => {
      if (opts.closestMatch !== undefined) return opts.closestMatch;
      const tag = node.tagName.toLowerCase();
      if (tag === "button" && selector.includes("button")) return node;
      if (tag === "a" && selector.includes("a")) return node;
      if (attrs.role === "button" && selector.includes('[role="button"]')) return node;
      if (
        tag === "input" &&
        attrs.type === "submit" &&
        selector.includes('input[type="submit"]')
      ) {
        return node;
      }
      return null;
    },
    getClientRects: () => opts.rects ?? [{ width: 80, height: 24 }],
    querySelectorAll: () => [],
  };
  return node;
}

function withFakeComputedStyle<T>(fn: () => T): T {
  const prevGetComputedStyle = (globalThis as Record<string, unknown>).getComputedStyle;
  (globalThis as Record<string, unknown>).getComputedStyle = (el: FakeDomNode) => ({
    display: el.style?.display ?? "block",
    visibility: el.style?.visibility ?? "visible",
    opacity: "1",
  });
  try {
    return fn();
  } finally {
    if (prevGetComputedStyle === undefined) {
      delete (globalThis as Record<string, unknown>).getComputedStyle;
    } else {
      (globalThis as Record<string, unknown>).getComputedStyle = prevGetComputedStyle;
    }
  }
}

function makeFakePolicy(overrides?: Partial<IPolicyEvaluator>): IPolicyEvaluator {
  return {
    normalizeOrigin(url) {
      try {
        const parsed = new URL(url);
        return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
      } catch {
        return null;
      }
    },
    hashActionTarget(actionType, selector, value, key) {
      return JSON.stringify({ actionType, selector: selector.trim(), value: value ?? null, key: key ?? null });
    },
    evaluateNavigation(_c, _p, url) {
      const origin = this.normalizeOrigin(url);
      const allowed = Boolean(origin) && !url.includes("evil.example");
      return {
        allowed,
        requiresApproval: false,
        reasonCode: allowed ? "OK" : "ORIGIN_DENIED",
        policyId: "pol_test",
        origin,
      };
    },
    evaluateInteraction(params) {
      const origin = this.normalizeOrigin(params.currentUrl);
      return {
        allowed: true,
        requiresApproval: false,
        reasonCode: "OK",
        policyId: "pol_test",
        origin,
      };
    },
    ...overrides,
  } as IPolicyEvaluator;
}

function makeMockPopup(url: string, title = "OAuth Sign in"): Page {
  return {
    url: () => url,
    title: async () => title,
    isClosed: () => false,
    evaluate: async () => [],
  } as unknown as Page;
}

function makeMockTab(params: {
  page: Page;
  popups?: Page[];
  lastBlocked?: { origin: string; reasonCode: string } | null;
  pendingDialog?: OwnedClientTab["pendingDialog"];
  tabId?: string;
}): OwnedClientTab {
  const popupList = params.popups ?? [];
  return {
    profileId: "prof_beta3",
    clientId: "cli_beta3",
    tabId: params.tabId ?? "tab_beta3",
    page: params.page,
    lastHttpStatus: 200,
    pendingDialog: params.pendingDialog ?? null,
    armedDialog: null,
    lastHandledDialog: null,
    interceptor: {
      ensureAttached: async () => {},
      clearLastBlocked: () => {},
      getLastBlocked: () => params.lastBlocked ?? null,
      getRecentBlocked: () => [],
      getAllowedPopups: () => popupList,
      getLastBlockedDocument: () => undefined,
    },
  } as unknown as OwnedClientTab;
}

function makeTargetHandle(
  el: FakeDomNode,
  overrides?: Partial<Record<"click" | "dblclick" | "hover" | "fill" | "selectOption" | "press" | "boundingBox" | "scrollIntoViewIfNeeded", unknown>>,
): TargetHandle {
  return {
    evaluate: async <R, Arg>(fn: (node: FakeDomNode, arg: Arg) => R, arg: Arg) =>
      withFakeComputedStyle(() => fn(el, arg)),
    click: (overrides?.click as TargetHandle["click"]) ?? (async () => {}),
    dblclick: (overrides?.dblclick as TargetHandle["dblclick"]) ?? (async () => {}),
    hover: (overrides?.hover as TargetHandle["hover"]) ?? (async () => {}),
    fill: (overrides?.fill as TargetHandle["fill"]) ?? (async () => {}),
    selectOption: (overrides?.selectOption as TargetHandle["selectOption"]) ?? (async () => []),
    press: (overrides?.press as TargetHandle["press"]) ?? (async () => {}),
    boundingBox:
      (overrides?.boundingBox as TargetHandle["boundingBox"]) ??
      (async () => ({ x: 10, y: 10, width: 100, height: 32 })),
    scrollIntoViewIfNeeded:
      (overrides?.scrollIntoViewIfNeeded as TargetHandle["scrollIntoViewIfNeeded"]) ??
      (async () => {}),
    dispose: async () => {},
  } as unknown as TargetHandle;
}

function makePreflightContext(params: {
  node: FakeDomNode;
  action: InteractAction;
  origin?: string;
  url?: string;
}) {
  const origin = params.origin ?? "https://app.example.com";
  const url = params.url ?? `${origin}/workspace`;
  const page = {
    url: () => url,
    isClosed: () => false,
    evaluate: async () => ({ blockedSecret: false, isPaymentFrame: false, text: "" }),
  } as unknown as Page;
  const tab = makeMockTab({ page });
  const handle = makeTargetHandle(params.node);
  const uploadValidationCtx: UploadValidationContext = {
    homeDir: undefined,
    store: undefined,
    profileId: tab.profileId,
    clientId: tab.clientId,
    action: params.action,
    rawUploadPaths: [],
    canUseSourceOrigin: () => false,
  };
  return {
    tab,
    targetPage: page,
    policy: makeFakePolicy(),
    action: params.action,
    handle,
    targetUrl: url,
    currentUrl: url,
    currentOrigin: origin,
    timeoutMs: 2_000,
    uploadValidationCtx,
  };
}

describe("Beta3: visible-label-only sensitive-action matching (target-preflight.ts)", () => {
  test("ignores hidden Delete/Pay/account_delete text in aria-hidden, hidden, display:none, visibility:hidden, template, script, and style descendants", async () => {
    const disguisedSaveButton = makeElementNode({
      tagName: "BUTTON",
      attrs: { id: "save-note" },
      children: [
        makeElementNode({ tagName: "SPAN", attrs: { hidden: "" }, children: [makeTextNode("Delete")] }),
        makeElementNode({ tagName: "SPAN", attrs: { "aria-hidden": "true" }, children: [makeTextNode("Delete")] }),
        makeElementNode({
          tagName: "SPAN",
          attrs: { style: "display: none" },
          children: [makeTextNode("Pay now")],
        }),
        makeElementNode({
          tagName: "SPAN",
          attrs: { style: "visibility: hidden" },
          children: [makeTextNode("delete-account")],
        }),
        makeElementNode({ tagName: "TEMPLATE", children: [makeTextNode("Delete account")] }),
        makeElementNode({ tagName: "SCRIPT", children: [makeTextNode("Delete")] }),
        makeElementNode({ tagName: "STYLE", children: [makeTextNode("/* Pay now */")] }),
        makeTextNode("Save note"),
      ],
    });

    const result = await preflightTargetInteraction(
      makePreflightContext({
        node: disguisedSaveButton,
        action: { type: "click", selector: "#save-note" },
      }),
    );

    expect(result.implicitSubmit).toBe(false);
    expect(result.sensitiveCategory).toBeUndefined();
  });

  test("ignores hidden aria-labelledby reference and keeps visible label", async () => {
    const hiddenDelete = makeElementNode({
      tagName: "SPAN",
      attrs: { id: "lbl-hidden", hidden: "" },
      children: [makeTextNode("Delete")],
    });
    const visibleArchive = makeElementNode({
      tagName: "SPAN",
      attrs: { id: "lbl-visible" },
      children: [makeTextNode("Archive")],
    });
    const ownerDocument = {
      getElementById: (id: string) =>
        id === "lbl-hidden" ? hiddenDelete : id === "lbl-visible" ? visibleArchive : null,
    };
    const btn = makeElementNode({
      tagName: "BUTTON",
      attrs: { id: "row-action", "aria-labelledby": "lbl-hidden lbl-visible" },
      ownerDocument,
      children: [makeTextNode("")],
    });

    const result = await preflightTargetInteraction(
      makePreflightContext({
        node: btn,
        action: { type: "click", selector: "#row-action" },
      }),
    );

    expect(result.implicitSubmit).toBe(false);
    expect(result.sensitiveCategory).toBeUndefined();
  });

  test("keeps visible Delete button, aria-label Delete, Pay now role=button, submit input, and account_delete IDs gated", async () => {
    const visibleDelete = makeElementNode({
      tagName: "BUTTON",
      attrs: { id: "row-del" },
      children: [
        makeElementNode({ tagName: "SPAN", attrs: { "aria-hidden": "true" }, children: [makeTextNode("×")] }),
        makeElementNode({ tagName: "SPAN", children: [makeTextNode("Delete")] }),
      ],
    });
    expect(
      (await preflightTargetInteraction(
        makePreflightContext({ node: visibleDelete, action: { type: "click", selector: "#row-del" } }),
      )).implicitSubmit,
    ).toBe(true);

    const ariaDelete = makeElementNode({
      tagName: "BUTTON",
      attrs: { id: "trash-icon", "aria-label": "Delete project" },
      children: [],
    });
    expect(
      (await preflightTargetInteraction(
        makePreflightContext({ node: ariaDelete, action: { type: "click", selector: "#trash-icon" } }),
      )).implicitSubmit,
    ).toBe(true);

    const payLink = makeElementNode({
      tagName: "A",
      attrs: { role: "button", id: "checkout-cta" },
      children: [makeTextNode("Pay now")],
    });
    expect(
      (await preflightTargetInteraction(
        makePreflightContext({ node: payLink, action: { type: "click", selector: "#checkout-cta" } }),
      )).implicitSubmit,
    ).toBe(true);

    const submitPayInput = makeElementNode({
      tagName: "INPUT",
      attrs: { type: "submit", value: "Pay now" },
      children: [],
    });
    expect(
      (await preflightTargetInteraction(
        makePreflightContext({ node: submitPayInput, action: { type: "click", selector: "input[type=submit]" } }),
      )).implicitSubmit,
    ).toBe(true);

    const accountDeleteBtn = makeElementNode({
      tagName: "BUTTON",
      attrs: { id: "delete-account" },
      children: [makeTextNode("Confirm")],
    });
    const accountDeletePreflight = await preflightTargetInteraction(
      makePreflightContext({
        node: accountDeleteBtn,
        action: { type: "click", selector: "#delete-account" },
      }),
    );
    expect(accountDeletePreflight.sensitiveCategory).toBe("account_delete");
  });
});

describe("Beta3: openPopups consistency on error paths (target-dispatch.ts, outcome.ts)", () => {
  test("surfaces newly opened popup metadata and navigationReceipt on UNKNOWN_OUTCOME", async () => {
    const popupList: Page[] = [];
    const mainPage = {
      url: () => "https://app.example.com/settings",
      isClosed: () => false,
      on: () => {},
      off: () => {},
      evaluate: async () => ({ blockedSecret: false, isPaymentFrame: false, text: "" }),
    } as unknown as Page;
    const tab = makeMockTab({ page: mainPage, popups: popupList });
    const btn = makeElementNode({ tagName: "BUTTON", attrs: { id: "sso" }, children: [makeTextNode("Connect")] });
    const handle = makeTargetHandle(btn, {
      click: async () => {
        popupList.push(makeMockPopup("https://accounts.google.com/o/oauth2/v2/auth", "Google"));
        throw new Error("Timeout 5000ms exceeded waiting for click action done");
      },
    });

    let thrown: unknown;
    try {
      await authorizeAndDispatch({
        tab,
        targetPage: mainPage,
        policy: makeFakePolicy(),
        action: { type: "click", selector: "#sso" },
        handle,
        targetUrl: "https://app.example.com/settings",
        timeoutMs: 1_000,
        rawUploadPaths: [],
        canUseSourceOrigin: () => false,
        emitVisual: async () => {},
      });
    } catch (err) {
      thrown = err;
    }

    expect(thrown).toBeInstanceOf(HansonError);
    const hErr = thrown as HansonError;
    expect(hErr.code).toBe("UNKNOWN_OUTCOME");
    expect(hErr.details?.openPopups).toEqual([{ index: 0, origin: "https://accounts.google.com" }]);
    expect(hErr.details?.navigationReceiptKind).toBe("popup_opened");
    expect(hErr.details?.popupTabId).toBe("tab_beta3");
    expect(hErr.details?.popupIndex).toBe(0);
    expect(hErr.details?.popupOrigin).toBe("https://accounts.google.com");
  });

  test("surfaces newly opened popup metadata on blocked origin request and post-nav ORIGIN_NOT_ALLOWED", async () => {
    const popupList: Page[] = [];
    let currentUrl = "https://app.example.com/settings";
    const mainPage = {
      url: () => currentUrl,
      isClosed: () => false,
      goto: async () => {},
      on: () => {},
      off: () => {},
      evaluate: async () => ({ blockedSecret: false, isPaymentFrame: false, text: "" }),
    } as unknown as Page;
    const tab = makeMockTab({
      page: mainPage,
      popups: popupList,
      lastBlocked: { origin: "https://evil.example.com", reasonCode: "ORIGIN_DENIED" },
    });
    const btn = makeElementNode({ tagName: "BUTTON", attrs: { id: "open-oauth" }, children: [makeTextNode("Sign in")] });
    const handle = makeTargetHandle(btn, {
      click: async () => {
        popupList.push(makeMockPopup("https://accounts.google.com/signin", "Google"));
        throw new Error("net::ERR_BLOCKED_BY_CLIENT");
      },
    });

    await expect(
      authorizeAndDispatch({
        tab,
        targetPage: mainPage,
        policy: makeFakePolicy(),
        action: { type: "click", selector: "#open-oauth" },
        handle,
        targetUrl: "https://app.example.com/settings",
        timeoutMs: 1_000,
        rawUploadPaths: [],
        canUseSourceOrigin: () => false,
        emitVisual: async () => {},
      }),
    ).rejects.toMatchObject({
      code: "ORIGIN_NOT_ALLOWED",
      details: {
        origin: "https://evil.example.com",
        openPopups: [{ index: 0, origin: "https://accounts.google.com" }],
        navigationReceiptKind: "popup_opened",
        popupTabId: "tab_beta3",
        popupIndex: 0,
        popupOrigin: "https://accounts.google.com",
      },
    });

    // Post-navigation disallowed origin error path.
    const postPopupList: Page[] = [];
    currentUrl = "https://app.example.com/settings";
    const postTab = makeMockTab({ page: mainPage, popups: postPopupList, lastBlocked: null });
    const postHandle = makeTargetHandle(btn, {
      click: async () => {
        postPopupList.push(makeMockPopup("https://accounts.google.com/oauth", "Google"));
        currentUrl = "https://evil.example/redirect";
      },
    });
    await expect(
      authorizeAndDispatch({
        tab: postTab,
        targetPage: mainPage,
        policy: makeFakePolicy(),
        action: { type: "click", selector: "#open-oauth" },
        handle: postHandle,
        targetUrl: "https://app.example.com/settings",
        timeoutMs: 1_000,
        rawUploadPaths: [],
        canUseSourceOrigin: () => false,
        emitVisual: async () => {},
      }),
    ).rejects.toMatchObject({
      code: "ORIGIN_NOT_ALLOWED",
      details: {
        openPopups: [{ index: 0, origin: "https://accounts.google.com" }],
      },
    });
  });

  test("surfaces openPopups on pre-dispatch ELEMENT_NOT_INTERACTABLE and explicit TIMEOUT errors, and skips when pendingDialog is set", async () => {
    const popup = makeMockPopup("https://login.microsoftonline.com/common/oauth2", "Microsoft");
    const mainPage = {
      url: () => "https://app.example.com/home",
      isClosed: () => false,
      on: () => {},
      off: () => {},
      evaluate: async () => ({ blockedSecret: false, isPaymentFrame: false, text: "" }),
    } as unknown as Page;
    const tab = makeMockTab({ page: mainPage, popups: [popup] });

    const enrichedTimeout = await attachOpenPopupsToError({
      error: new HansonError("BROWSER_NAV_ERROR", "Timed out waiting for auth popup"),
      tab,
      policy: makeFakePolicy(),
      targetPage: mainPage,
      previousPopups: new Set<Page>(),
    });
    expect(enrichedTimeout).toMatchObject({
      code: "BROWSER_NAV_ERROR",
      details: {
        openPopups: [{ index: 0, origin: "https://login.microsoftonline.com" }],
        navigationReceiptKind: "popup_opened",
        popupTabId: "tab_beta3",
        popupIndex: 0,
        popupOrigin: "https://login.microsoftonline.com",
      },
    });

    const preErr = await attachOpenPopupsToError({
      error: new HansonError("ELEMENT_NOT_INTERACTABLE", "Target obscured"),
      tab,
      policy: makeFakePolicy(),
      targetPage: mainPage,
      previousPopups: new Set<Page>(),
    });
    expect(preErr).toMatchObject({
      code: "ELEMENT_NOT_INTERACTABLE",
      details: { openPopups: [{ index: 0, origin: "https://login.microsoftonline.com" }] },
    });

    const dialogTab = makeMockTab({
      page: mainPage,
      popups: [popup],
      pendingDialog: { dialogType: "confirm", message: "Proceed?" } as unknown as OwnedClientTab["pendingDialog"],
    });
    const untouched = new HansonError("ELEMENT_NOT_INTERACTABLE", "Blocked by dialog");
    const skipped = await attachOpenPopupsToError({
      error: untouched,
      tab: dialogTab,
      policy: makeFakePolicy(),
      targetPage: mainPage,
      previousPopups: new Set<Page>(),
    });
    expect(skipped).toBe(untouched);
  });

  test("applyNavigationReceipt populates missing openPopups when a new allowed popup opened", () => {
    const popup = makeMockPopup("https://accounts.google.com/o/oauth2/auth", "Google");
    const mainPage = {
      url: () => "https://app.example.com/start",
      isClosed: () => false,
    } as unknown as Page;
    const tab = makeMockTab({ page: mainPage, popups: [popup] });
    const baseResult: InteractResult = {
      executed: true,
      status: "executed",
      url: "https://app.example.com/start",
      origin: "https://app.example.com",
      reasonCode: "OK",
      message: "ok",
    };

    const updated = applyNavigationReceipt({
      result: baseResult,
      tab,
      policy: makeFakePolicy(),
      action: { type: "click", selector: "#google-sso" },
      targetPage: mainPage,
      originalUrl: "https://app.example.com/start",
      previousPopups: new Set<Page>(),
      previousBlock: null,
    });

    expect(updated.navigationReceipt).toEqual({
      kind: "popup_opened",
      target: { tabId: "tab_beta3", popupIndex: 0, origin: "https://accounts.google.com" },
    });
    expect(updated.openPopups).toEqual([
      {
        index: 0,
        url: "https://accounts.google.com",
        origin: "https://accounts.google.com",
        title: "",
      },
    ]);
  });
});

describe("Beta3: bank login blind-fill reason codes, nested shadow DOM probe, and 2FA guidance", () => {
  test("classifies shadow_dom, cross_origin_iframe, late_render, nested_oauth_popup, and ready cleanly", () => {
    expect(
      classifyBlindFillFailure({
        hasVisibleTopLevelInput: false,
        hasShadowDomInput: true,
        hasCrossOriginAuthIframe: false,
        timedOutWaitingForRender: false,
      }),
    ).toMatchObject({
      reasonCode: "shadow_dom_input",
      category: "shadow_dom",
      retryable: true,
      recommendedAction: "retry_deep_shadow",
    });

    expect(
      classifyBlindFillFailure({
        hasVisibleTopLevelInput: false,
        hasShadowDomInput: false,
        hasCrossOriginAuthIframe: true,
        timedOutWaitingForRender: false,
      }),
    ).toMatchObject({
      reasonCode: "cross_origin_iframe",
      category: "cross_origin_iframe",
      retryable: false,
      recommendedAction: "escalate_takeover",
    });

    expect(
      classifyBlindFillFailure({
        hasVisibleTopLevelInput: false,
        hasShadowDomInput: false,
        hasCrossOriginAuthIframe: false,
        timedOutWaitingForRender: true,
      }),
    ).toMatchObject({
      reasonCode: "late_render_timeout",
      category: "late_render",
      retryable: true,
      recommendedAction: "wait_and_retry",
    });

    expect(
      classifyBlindFillFailure({
        hasVisibleTopLevelInput: false,
        hasShadowDomInput: false,
        hasCrossOriginAuthIframe: false,
        timedOutWaitingForRender: false,
        nestedOAuthPopupUnverified: true,
      }),
    ).toMatchObject({
      reasonCode: "nested_oauth_popup_unverified",
      category: "nested_oauth_popup",
      retryable: false,
      recommendedAction: "escalate_takeover",
    });

    expect(
      classifyBlindFillFailure({
        hasVisibleTopLevelInput: true,
        hasShadowDomInput: false,
        hasCrossOriginAuthIframe: false,
        timedOutWaitingForRender: false,
      }),
    ).toMatchObject({
      reasonCode: "visible_input_ready",
      category: "ready",
      retryable: true,
      recommendedAction: "proceed",
    });
  });

  test("diagnoseMissingPassword detects nested depth-2 Chase-style Shadow DOM password input without leaking values", async () => {
    const nestedPasswordInput = makeElementNode({
      tagName: "INPUT",
      attrs: { type: "password", value: "NEVER_LEAK_ME" },
    });
    const innerShadow: FakeRoot = {
      querySelectorAll: (sel: string) =>
        sel === 'input[type="password"]' ? [nestedPasswordInput] : [],
    };
    const innerHost = makeElementNode({ tagName: "MDS-PASSWORD", shadowRoot: innerShadow });
    const outerShadow: FakeRoot = {
      querySelectorAll: (sel: string) => (sel === "*" ? [innerHost] : []),
    };
    const outerHost = makeElementNode({ tagName: "CHASE-LOGIN-SHELL", shadowRoot: outerShadow });

    const page = {
      evaluate: async <R, Arg>(fn: (expected: Arg) => R, arg: Arg) => {
        const prevDoc = (globalThis as Record<string, unknown>).document;
        const prevLoc = (globalThis as Record<string, unknown>).location;
        (globalThis as Record<string, unknown>).location = { origin: "https://secure.chase.com" };
        (globalThis as Record<string, unknown>).document = {
          querySelectorAll: (sel: string) => (sel === "*" ? [outerHost] : []),
        };
        try {
          return withFakeComputedStyle(() => fn(arg));
        } finally {
          (globalThis as Record<string, unknown>).document = prevDoc;
          (globalThis as Record<string, unknown>).location = prevLoc;
        }
      },
    } as unknown as Page;

    const diag = await diagnoseMissingPassword(page, "https://secure.chase.com");
    expect(diag).toContain("[shadow_dom_input]");
    expect(diag).not.toContain("NEVER_LEAK_ME");
  });

  test("build2faGuidance enforces < 8s TOTP rollover warning, wrong-code recovery, layered order, and enrollment seed backup", () => {
    expect(TOTP_ROLLOVER_WARNING_SECONDS).toBe(8);

    const imminent = build2faGuidance({
      method: "totp",
      sourceLabel: "1Password",
      accountHint: "disposable@example.com",
      layeredOrder: ["Password", "Authenticator app"],
      rolloverSecondsRemaining: 7,
      previousCodeRejected: true,
      isEnrollmentScreen: true,
    });
    expect(imminent.waitForNextTotpWindow).toBe(true);
    expect(imminent.rolloverSecondsRemaining).toBe(7);
    expect(imminent.wrongCodeRecoveryHint).toContain("disposable@example.com");
    expect(imminent.suggestVaultSeedBackup).toBe(true);
    expect(imminent.vaultSeedBackupHint).toContain("enrollment TOTP seed");
    expect(imminent.steps.some((s) => /Layered verification order: Password -> Authenticator app/.test(s))).toBe(true);

    const comfortable = build2faGuidance({
      method: "totp",
      rolloverSecondsRemaining: 8,
      hasVaultSeedBackup: true,
      isEnrollmentScreen: true,
    });
    expect(comfortable.waitForNextTotpWindow).toBe(false);
    expect(comfortable.rolloverSecondsRemaining).toBe(8);
    expect(comfortable.suggestVaultSeedBackup).toBe(false);
    expect(comfortable.vaultSeedBackupHint).toBeNull();
  });

  test("detectAuthWallHeuristics surfaces enrollment seed backup and expired/rejected OTP guidance", async () => {
    const enrollPage = {
      url: () => "https://disposable.example.com/settings/2fa/enroll",
      frames: () => [],
      evaluate: async () => ({
        originMatches: true,
        blocker: "otp_required",
        qrRawPayload: null,
        qrDataUrl: null,
        qrPixels: null,
        bodyTextSample: "Set up your authenticator app and save your backup codes",
        pushNumber: null,
        hasUsername: false,
        hasPassword: false,
        hasOtp: true,
        otpMethod: "authenticator",
        hasNextOrSubmit: true,
        hasAccountChooser: false,
        ssoOptions: [],
        hasPasskeyFallback: false,
        availableAuthOptions: [],
        hasHeadlessRejection: false,
        hasChallengeRoute: true,
        isChallengeSelectionPage: false,
        authErrorCode: null,
        isTwoFactorEnrollment: true,
        otpCodeRejected: true,
      }),
    } as unknown as Page;

    const wall = await detectAuthWallHeuristics(enrollPage, "https://disposable.example.com");
    expect(wall.isTwoFactorEnrollment).toBe(true);
    expect(wall.otpCodeRejected).toBe(true);
    expect(wall.totpRolloverSecondsRemaining).toBeGreaterThanOrEqual(1);
    expect(wall.totpRolloverSecondsRemaining).toBeLessThanOrEqual(30);
    expect(wall.twoFactorGuidance?.suggestVaultSeedBackup).toBe(true);
    expect(wall.twoFactorGuidance?.wrongCodeRecoveryHint).toContain("Previous code was rejected");
  });
});

describe("Beta3: disposable-account sign-in flow E2E and all 4 recovery paths", () => {
  const origin = "https://disposable.example.com";
  const binding: ResolvedVaultBinding = {
    descriptor: {
      account_handle: "login:infisical:disposable01",
      vault: "infisical",
      label: "qa-disposable@example.com (infisical)",
      username: "qa-disposable@example.com",
      origin,
      kind: "login",
      scope: "origin_bound",
    },
    kind: "login",
    origin,
    username: "qa-disposable@example.com",
    secretKey: "DISPOSABLE_QA_PASSWORD",
    totpKey: "DISPOSABLE_QA_TOTP",
    sources: [],
    requiresConfirmation: false,
  };

  function makeFlowPage(state: {
    url: string;
    authenticated: boolean;
    signedInAccount: string | null;
    otpExpired?: boolean;
    otpRejectedOnce?: boolean;
  }): Page {
    let evalStep = 0;
    return {
      url: () => state.url,
      isClosed: () => false,
      frames: () => [],
      mainFrame: () => ({}),
      waitForURL: async () => undefined,
      evaluate: async () => {
        evalStep += 1;
        if (state.authenticated) {
          return {
            originMatches: true,
            blocker: null,
            qrRawPayload: null,
            hasUsername: false,
            hasPassword: false,
            hasOtp: false,
            hasNextOrSubmit: false,
            signedInAccount: state.signedInAccount,
          };
        }
        if (state.otpExpired) {
          return {
            originMatches: true,
            blocker: "otp_required",
            qrRawPayload: null,
            hasUsername: false,
            hasPassword: false,
            hasOtp: true,
            otpMethod: "authenticator",
            hasNextOrSubmit: true,
            otpCodeRejected: true,
          };
        }
        if (evalStep === 1) {
          return {
            originMatches: true,
            blocker: null,
            qrRawPayload: null,
            hasUsername: true,
            hasPassword: true,
            hasOtp: false,
            hasNextOrSubmit: true,
          };
        }
        if (evalStep === 2) {
          state.authenticated = true;
          state.signedInAccount = "qa-disposable@example.com";
          state.url = `${origin}/dashboard`;
          return "submitted_combined";
        }
        return {
          originMatches: true,
          blocker: null,
          qrRawPayload: null,
          hasUsername: false,
          hasPassword: false,
          hasOtp: false,
          hasNextOrSubmit: false,
        };
      },
    } as unknown as Page;
  }

  test("happy path: public read -> vault sign-in -> identity verified -> same-task resume", async () => {
    const state = { url: `${origin}/login`, authenticated: false, signedInAccount: null as string | null };
    const page = makeFlowPage(state);
    // 1. Public read sees login wall.
    const publicWall = await detectAuthWallHeuristics(page, origin);
    expect(publicWall.hasUsername).toBe(true);
    expect(publicWall.hasPassword).toBe(true);

    // 2. Vault sign-in submits credentials and reaches authenticated state.
    const freshState = { url: `${origin}/login`, authenticated: false, signedInAccount: null as string | null };
    const signInPage = makeFlowPage(freshState);
    const result = await executeHeuristicSignIn({
      page: signInPage,
      clientId: "cli_qa",
      profileId: "qa",
      expectedOrigin: origin,
      binding,
      takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:qa",
      challenges: new SignInChallengeRegistry(),
      circuitBreaker: new SignInCircuitBreaker(),
      vaultReader: { readSecret: async () => ({ value: "disp-pw-not-logged", locked: false }) },
    });

    // 3. Identity verified & 4. same-task resume proceeds on authenticated /dashboard.
    expect(result.status).toBe("signed_in");
    expect(freshState.authenticated).toBe(true);
    expect(freshState.signedInAccount).toBe(binding.username);
    expect(signInPage.url()).toBe(`${origin}/dashboard`);
    expect(JSON.stringify(result)).not.toContain("disp-pw-not-logged");
  });

  test("recovery path 1: locked vault returns vault_locked without tripping breaker, then recovers after unlock", async () => {
    const breaker = new SignInCircuitBreaker();
    let unlocked = false;
    const lockedRes = await executeHeuristicSignIn({
      page: makeFlowPage({ url: `${origin}/login`, authenticated: false, signedInAccount: null }),
      clientId: "cli_qa",
      profileId: "qa",
      expectedOrigin: origin,
      binding,
      takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:qa",
      challenges: new SignInChallengeRegistry(),
      circuitBreaker: breaker,
      vaultReader: {
        readSecret: async () =>
          unlocked ? { value: "unlocked-pw", locked: false } : { locked: true },
      },
    });
    expect(lockedRes.status).toBe("vault_locked");
    expect(breaker.isTripped("qa", origin)).toBe(false);

    unlocked = true;
    const resumed = await executeHeuristicSignIn({
      page: makeFlowPage({ url: `${origin}/login`, authenticated: false, signedInAccount: null }),
      clientId: "cli_qa",
      profileId: "qa",
      expectedOrigin: origin,
      binding,
      takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:qa",
      challenges: new SignInChallengeRegistry(),
      circuitBreaker: breaker,
      vaultReader: { readSecret: async () => ({ value: "unlocked-pw", locked: false }) },
    });
    expect(resumed.status).toBe("signed_in");
  });

  test("recovery path 2: offline device/provider surfaces VAULT_TIMEOUT without tripping breaker, then recovers", async () => {
    const breaker = new SignInCircuitBreaker();
    const offlineRes = await executeHeuristicSignIn({
      page: makeFlowPage({ url: `${origin}/login`, authenticated: false, signedInAccount: null }),
      clientId: "cli_qa",
      profileId: "qa",
      expectedOrigin: origin,
      binding,
      takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:qa",
      challenges: new SignInChallengeRegistry(),
      circuitBreaker: breaker,
      vaultReader: {
        readSecret: async () => ({ locked: false, errorCode: "VAULT_TIMEOUT" }),
      },
    });
    expect(offlineRes.status).toBe("blocked");
    expect(offlineRes.error_code).toBe("VAULT_TIMEOUT");
    expect(breaker.isTripped("qa", origin)).toBe(false);

    const recoveredRes = await executeHeuristicSignIn({
      page: makeFlowPage({ url: `${origin}/login`, authenticated: false, signedInAccount: null }),
      clientId: "cli_qa",
      profileId: "qa",
      expectedOrigin: origin,
      binding,
      takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:qa",
      challenges: new SignInChallengeRegistry(),
      circuitBreaker: breaker,
      vaultReader: { readSecret: async () => ({ value: "online-pw", locked: false }) },
    });
    expect(recoveredRes.status).toBe("signed_in");
  });

  test("recovery path 3: wrong-device / mismatched origin identity is blocked fail-closed", async () => {
    const wrongOriginPage = {
      url: () => "https://phishing-lookalike.example.net/login",
      isClosed: () => false,
      frames: () => [],
      mainFrame: () => ({}),
      evaluate: async () => ({
        originMatches: false,
        blocker: null,
        qrRawPayload: null,
        hasUsername: true,
        hasPassword: true,
        hasOtp: false,
        hasNextOrSubmit: true,
      }),
    } as unknown as Page;

    let secretReadCalled = false;
    const mismatchRes = await executeHeuristicSignIn({
      page: wrongOriginPage,
      clientId: "cli_qa",
      profileId: "qa",
      expectedOrigin: origin,
      binding,
      takeoverUrl: "https://hansonhub.dev/portal/?focus=takeover:qa",
      challenges: new SignInChallengeRegistry(),
      circuitBreaker: new SignInCircuitBreaker(),
      vaultReader: {
        readSecret: async () => {
          secretReadCalled = true;
          return { value: "should-never-read", locked: false };
        },
      },
    });
    expect(mismatchRes.status).toBe("blocked");
    expect(secretReadCalled).toBe(false);
  });

  test("recovery path 4: expired 2FA code surfaces wrong-code recovery and fresh-code retry guidance", async () => {
    const expiredPage = makeFlowPage({
      url: `${origin}/mfa`,
      authenticated: false,
      signedInAccount: null,
      otpExpired: true,
    });
    const expiredWall = await detectAuthWallHeuristics(expiredPage, origin);
    expect(expiredWall.blocker).toBe("otp_required");
    expect(expiredWall.otpCodeRejected).toBe(true);
    expect(expiredWall.twoFactorGuidance?.wrongCodeRecoveryHint).toContain("never loop stale codes");
    expect(expiredWall.totpRolloverSecondsRemaining).toBeGreaterThanOrEqual(1);

    // After switching to a fresh code window, guidance clears the rejection hint and proceeds cleanly.
    const freshGuidance = build2faGuidance({
      method: "totp",
      sourceLabel: "Authenticator app",
      accountHint: binding.username ?? undefined,
      rolloverSecondsRemaining: 24,
      previousCodeRejected: false,
      hasVaultSeedBackup: true,
    });
    expect(freshGuidance.waitForNextTotpWindow).toBe(false);
    expect(freshGuidance.wrongCodeRecoveryHint).toBeNull();
    expect(freshGuidance.suggestVaultSeedBackup).toBe(false);
  });
});
