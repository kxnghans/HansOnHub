import { describe, expect, test } from "bun:test";
import { createElement, act } from "../../portal/node_modules/react";
import { createRoot } from "../../portal/node_modules/react-dom/client";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import { compactDecrypt } from "jose";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { PortalIcon } from "../../packages/ui/src/icons";
import { saveControlsRpc, type MutationsHost } from "../../portal/src/adapters/cloud/mutations";
import {
  CompleteFormCard,
  encryptCompleteFormValues,
} from "../../portal/src/components/CompleteFormCard";
import { LiveChallengeBanner } from "../../portal/src/components/LiveChallengeBanner";
import { LiveSessions, SessionIcons } from "../../portal/src/components/LiveSessions";
import { ScopedControls } from "../../portal/src/components/ScopedControls";
import { SetupWizardModal } from "../../portal/src/components/SetupWizardModal";
import { SkillsPanel, type PortalSkillEntry } from "../../portal/src/components/SkillsPanel";
import {
  extractUnchangedMetadata,
  mergeUnchangedFrameMetadata,
  samePreviewMetadata,
} from "../../portal/src/components/recovery/protocol";
import { deriveHudPresentation } from "../../portal/src/components/recovery/recovery-model";
import { TakeoverOverlayHud } from "../../portal/src/components/recovery/TakeoverOverlayHud";
import type {
  ControlState,
  PortalAdapter,
  PortalLiveChallenge,
  PortalSnapshot,
  TakeoverFrameSnapshot,
} from "../../portal/src/types";

function makeBaseAdapter(overrides?: Partial<PortalAdapter>): PortalAdapter {
  return {
    mode: "cloud",
    loadSnapshot: async () => makeBaseSnapshot(),
    listPresets: async () => [],
    applyPreset: async () => {},
    setPaused: async () => {},
    setTelemetryEnabled: async () => {},
    revokedPolicy: undefined,
    grantOrigin: async () => {},
    updatePolicyTier: async () => {},
    revokePolicy: async () => {},
    revokeClient: async () => {},
    addReviewedSite: async () => {},
    convertPolicyScope: async () => {},
    decideApproval: async () => {},
    decideProposal: async () => {},
    decideSettingProposal: async () => {},
    setHubControls: async () => {},
    setProfileControls: async () => {},
    setNodeKeepAwake: async () => {},
    exportPrivacyData: async () => ({}),
    purgeOrResetData: async () => {},
    respondChallenge: async () => {},
    takeover: async () => ({ ok: true }),
    ...overrides,
  } as PortalAdapter;
}

function makeBaseSnapshot(overrides?: Partial<PortalSnapshot>): PortalSnapshot {
  return {
    status: {
      connected: true,
      mode: "cloud",
      version: "0.1.2-beta.3",
      endpoint: "https://relay.hansonhub.dev",
      paused: false,
      telemetryEnabled: false,
    },
    hubControls: {
      agentAutoApprove: false,
      agentAutoApproveExpiresAt: null,
      autoLaunch: true,
      headlessMode: true,
      fileStaging: false,
      keepAwake: true,
    },
    auth: {
      requiresSignIn: false,
      email: "op@example.com",
      env: "qa",
      googleEnabled: false,
      githubEnabled: false,
    },
    account: {
      id: "u1",
      email: "op@example.com",
      displayName: "Operator",
      username: "operator",
      providers: [],
      hasPassword: true,
      createdAt: null,
    },
    subscription: {
      active: true,
      status: "active",
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      pauseResumesAt: null,
    },
    waitlist: [],
    usageAnalytics: {
      days: 7,
      daily: [],
      decisions: { autoReads: 0, approvedWrites: 0, blocked: 0 },
      topClients: [],
      topOrigins: [],
    },
    nodes: [
      {
        id: "node-1",
        name: "Mac Studio",
        platform: "darwin",
        daemonVersion: "0.1.2-beta.3",
        status: "online",
        transport: "relay",
        lastSeenAt: new Date().toISOString(),
      },
    ],
    profiles: [
      {
        id: "work",
        nodeId: "node-1",
        name: "Work",
        healthStatus: "healthy",
        isProtected: false,
        browserRunning: true,
        runtimeState: {
          activePageId: "tab-42",
          watchers: [],
          fencedOps: [],
        } as never,
      },
    ],
    profileDomains: [],
    clients: [
      {
        id: "claude",
        nodeId: "node-1",
        name: "Claude Desktop",
        revokedAt: null,
      },
    ],
    policies: [],
    approvals: [],
    proposals: [],
    settingProposals: [],
    blockedOrigins: [],
    audit: [],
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

function readCss(relPath: string): string {
  return readFileSync(new URL(`../../${relPath}`, import.meta.url), "utf8");
}

describe("Beta.3 Portal UX & craft upgrades", () => {
  test("1. Paste icon renders Option 2 (Clipboard + Arrow) and paste CSS suppresses harsh cyan input ring", () => {
    const pasteSvg = renderToStaticMarkup(createElement(PortalIcon, { name: "clipboard", size: 17 }));
    expect(pasteSvg).toContain("M10.5 12.5h11");
    expect(pasteSvg).toContain("m18.5 9.5 3 3-3 3");
    // Ensure arrowLeft icon exists for the URL pill Back button
    const backSvg = renderToStaticMarkup(createElement(PortalIcon, { name: "arrowLeft", size: 14 }));
    expect(backSvg).toContain("M19 12H5");

    const takeoverCss = readCss("portal/src/styles/workspace-takeover.css");
    expect(takeoverCss).toContain(".takeover-paste-fallback:focus-within");
    expect(takeoverCss).toContain(".takeover-paste-input:focus-visible");
    expect(takeoverCss).toContain("outline: none;");
  });

  test("2. Bottom tray stays permanently visible even inside cross-origin iframes (activeInput editable=false)", () => {
    const frame: TakeoverFrameSnapshot = {
      profileId: "work",
      mimeType: "image/jpeg",
      base64: "eA==",
      width: 390,
      height: 844,
      url: "https://checkout.example.com/pay",
      origin: "https://checkout.example.com",
      title: "Checkout",
      timestamp: new Date().toISOString(),
      hasVaultEntry: false,
      activeInput: { editable: false, hasSelection: false, hasLoginForm: false },
    };

    const vm = deriveHudPresentation({
      profile: makeBaseSnapshot().profiles[0]!,
      client: undefined,
      device: makeBaseSnapshot().nodes[0],
      nodes: makeBaseSnapshot().nodes,
      origin: frame.origin ?? undefined,
      pending: null,
      optional: true,
      frame,
      connState: "connected",
      streamMode: "control",
      statusNote: "",
      bandwidthProfile: "auto",
      fullscreen: true,
      hudHidden: false,
      touchKeyboardOpen: false,
      pasteFallbackOpen: false,
      vaultKey: "",
      vaultOpen: false,
      takeover: true,
      canTakeover: true,
      trackpadMode: false,
      cursorPos: null,
      stageSize: { width: 390, height: 844 },
      visualHeight: 844,
      nowMs: Date.now(),
      onDismiss: undefined,
    });

    expect(vm.showCopyBtn).toBe(true);
    expect(vm.showPasteBtn).toBe(true);
    expect(vm.showKeyboardBtn).toBe(true);
    expect(vm.showVaultBtn).toBe(true);
  });

  test("3 & 4 & 5. CSS defines glassmorphic semantic toasts, visible reveal eye button, and smooth keyboard lift", () => {
    const takeoverCss = readCss("portal/src/styles/workspace-takeover.css");
    expect(takeoverCss).toContain(".takeover-toast.is-success");
    expect(takeoverCss).toContain("var(--good)");
    expect(takeoverCss).toContain(".takeover-toast.is-error");
    expect(takeoverCss).toContain("var(--danger)");
    expect(takeoverCss).toContain("z-index: 40;");
    expect(takeoverCss).toContain(".takeover-nav-actions");
    expect(takeoverCss).toContain(".takeover-hud-reveal");

    const kbdCss = readCss("portal/src/styles/workspace-takeover-keyboard.css");
    expect(kbdCss).toContain("220ms var(--ease-silk)");
    expect(kbdCss).toContain(".takeover-floating-bottom");
  });

  test("6. Active session icon context menu exposes Open session and Close session targeting only activePageId", async () => {
    await withDom(async (win, container) => {
      const takeoverCalls: Array<{ profileId: string; action: string; targetId?: string }> = [];
      const adapter = makeBaseAdapter({
        takeover: async (profileId, action, input) => {
          takeoverCalls.push({ profileId, action, targetId: input?.targetId });
          return { ok: true };
        },
      });
      const snapshot = makeBaseSnapshot();
      const root = createRoot(container);
      await act(async () => {
        root.render(
          createElement(
            LiveSessions,
            { snapshot, adapter, offline: false, refresh: () => {} },
            createElement(SessionIcons),
          ),
        );
      });

      const iconBtn = container.querySelector("button.session-icon") as HTMLButtonElement;
      expect(iconBtn).toBeTruthy();
      await act(async () => {
        iconBtn.dispatchEvent(new win.MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
      });

      const menuButtons = Array.from(win.document.querySelectorAll(".session-context-menu button"));
      expect(menuButtons.map((b) => b.textContent)).toEqual(["Open session", "Close session"]);

      const closeBtn = menuButtons[1] as HTMLButtonElement;
      await act(async () => {
        closeBtn.click();
      });

      expect(takeoverCalls).toEqual([
        { profileId: "work", action: "close_session", targetId: "tab-42" },
      ]);
      await act(async () => root.unmount());
    });
  });

  test("7. Challenge card CSS uses glassmorphism, amber warn-edge, non-wrapping View QR, custom accent rings, and normalized handoff header", () => {
    const parityCss = readCss("portal/src/styles/workspace-parity-surfaces.css");
    expect(parityCss).toContain("backdrop-filter: blur(18px)");
    expect(parityCss).toMatch(/\.needs-you-strip\.is-warn-edge\s*\{[\s\S]*var\(--warm\)/);
    expect(parityCss).toMatch(/\.needs-you-qr-link-row\s*>\s*button[\s\S]*flex-shrink:\s*0/);
    expect(parityCss).toMatch(/white-space:\s*nowrap/);
    expect(parityCss).toContain('.needs-you-choice-row input[type="radio"]');
    expect(parityCss).toContain('.needs-you-choice-row input[type="checkbox"]');
    expect(parityCss).toContain("var(--accent)");

    const nowMs = Date.parse("2027-01-01T00:05:00Z");
    const handoff: PortalLiveChallenge = {
      id: "ch-handoff",
      kind: "takeover_handoff",
      nodeId: "node-1",
      profileId: "work",
      profileName: "Work",
      clientId: "claude",
      origin: "https://example.com",
      createdAt: "2027-01-01T00:04:00Z",
    };
    const html = renderToStaticMarkup(
      createElement(LiveChallengeBanner, {
        challenges: [handoff],
        adapter: makeBaseAdapter(),
        formatClientName: () => "Claude Desktop",
        nowMs,
        onRefresh: () => {},
      }),
    );
    expect(html).toContain("needs-you-sep");
    expect(html).toContain("Sign in");
    expect(html).toContain("1m");
  });

  test("8. CompleteFormCard encrypts values as compact 5-part JWE, fails closed without key, clears state, and handles 404 self-clear", async () => {
    const pair = await crypto.subtle.generateKey(
      {
        name: "RSA-OAEP",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["encrypt", "decrypt"],
    );
    const pubJwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    const jwe = await encryptCompleteFormValues(pubJwk, { cvv: "412", phone: "5550100" });
    expect(jwe.split(".")).toHaveLength(5);

    const { plaintext, protectedHeader } = await compactDecrypt(jwe, pair.privateKey);
    expect(protectedHeader.alg).toBe("RSA-OAEP-256");
    expect(protectedHeader.enc).toBe("A256GCM");
    expect(JSON.parse(new TextDecoder().decode(plaintext))).toEqual({
      cvv: "412",
      phone: "5550100",
    });

    // Bound JWE envelope matches daemon decryptAndVerifyCompleteFormJwe contract verbatim
    const boundPubJwk = { ...pubJwk, kid: "kid-live-1" };
    const boundExpiresMs = Date.now() + 300_000;
    const boundJwe = await encryptCompleteFormValues(
      boundPubJwk,
      { cvv: "412" },
      {
        challengeId: "cf-bound",
        profileId: "work",
        origin: "https://bank.example.com",
        nonce: "nonce-1234567890abcdef",
        expiresAtMs: boundExpiresMs,
      },
    );
    const boundDec = await compactDecrypt(boundJwe, pair.privateKey);
    expect(boundDec.protectedHeader.typ).toBe("hansonhub-complete-form-v1");
    expect(boundDec.protectedHeader.kid).toBe("kid-live-1");
    expect(JSON.parse(new TextDecoder().decode(boundDec.plaintext))).toEqual({
      challengeId: "cf-bound",
      profileId: "work",
      origin: "https://bank.example.com",
      nonce: "nonce-1234567890abcdef",
      exp: boundExpiresMs,
      values: { cvv: "412" },
    });

    await expect(encryptCompleteFormValues(undefined, { cvv: "412" })).rejects.toThrow(/encryption key/i);

    await withDom(async (win, container) => {
      const submitted: Array<Record<string, unknown>> = [];
      const resolvedIds: string[] = [];
      const challenge: Extract<PortalLiveChallenge, { kind: "complete_form" }> = {
        id: "cf-1",
        profileId: "work",
        kind: "complete_form",
        nodeId: "node-1",
        domain: "bank.example.com",
        origin: "https://bank.example.com",
        createdAt: new Date().toISOString(),
        completeForm: {
          title: "Verify billing details",
          description: "Enter security code and phone",
          saveToVaultEligible: true,
          e2eePublicKey: boundPubJwk,
          nonce: "nonce-card-1234567890",
          expiresAt: new Date(Date.now() + 300_000).toISOString(),
          fields: [
            { fieldId: "cvv", label: "CVV", inputType: "cvv", maxLength: 4, required: true },
            { fieldId: "ssn", label: "Last 4 SSN", inputType: "ssn", maxLength: 4 },
            { fieldId: "phone", label: "Phone", inputType: "tel" },
            { fieldId: "state", label: "State", inputType: "select", options: ["CA", "NY"] },
          ],
        },
      };

      const adapter = makeBaseAdapter({
        respondChallenge: async (_id, payload) => {
          submitted.push(payload as unknown as Record<string, unknown>);
        },
      });
      const root = createRoot(container);
      await act(async () => {
        root.render(
          createElement(CompleteFormCard, {
            challenge,
            adapter,
            clientLabel: "Claude Desktop",
            onRefresh: () => {},
            onResolved: (id) => resolvedIds.push(id),
          }),
        );
      });

      const cvvInput = container.querySelector('input[id$="-cvv"]') as HTMLInputElement;
      const phoneInput = container.querySelector('input[id$="-phone"]') as HTMLInputElement;
      const saveCheckbox = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
      const revealBtn = container.querySelector('button[aria-label="Show CVV"]') as HTMLButtonElement;
      expect(cvvInput.inputMode).toBe("numeric");
      expect(cvvInput.type).toBe("password");
      expect(phoneInput.inputMode).toBe("tel");
      expect(saveCheckbox).toBeTruthy();

      await act(async () => {
        revealBtn.click();
      });
      expect(cvvInput.type).toBe("text");

      await act(async () => {
        cvvInput.value = "987";
        cvvInput.dispatchEvent(new win.InputEvent("input", { bubbles: true, inputType: "insertText" }));
        saveCheckbox.click();
      });

      const submitBtn = Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent === "Submit securely",
      ) as HTMLButtonElement;
      expect(submitBtn.disabled).toBe(false);
      await act(async () => {
        submitBtn.click();
        for (let i = 0; i < 20 && submitted.length === 0; i += 1) {
          await Bun.sleep(10);
        }
      });

      expect(submitted, container.textContent ?? "").toHaveLength(1);
      expect(typeof submitted[0]!.sealedFormValues).toBe("string");
      expect((submitted[0]!.sealedFormValues as string).split(".")).toHaveLength(5);
      const cardDec = await compactDecrypt(submitted[0]!.sealedFormValues as string, pair.privateKey);
      expect(cardDec.protectedHeader.typ).toBe("hansonhub-complete-form-v1");
      expect(cardDec.protectedHeader.kid).toBe("kid-live-1");
      const cardEnv = JSON.parse(new TextDecoder().decode(cardDec.plaintext)) as Record<string, unknown>;
      expect(cardEnv.challengeId).toBe("cf-1");
      expect(cardEnv.profileId).toBe("work");
      expect(cardEnv.origin).toBe("https://bank.example.com");
      expect(cardEnv.nonce).toBe("nonce-card-1234567890");
      expect(cardEnv.values).toEqual({ cvv: "987" });
      expect(submitted[0]!.saveToVault).toBe(true);
      expect(submitted[0]!.resolvedBySurface).toBe("portal");
      expect(cvvInput.value).toBe("");
      expect(resolvedIds).toEqual(["cf-1"]);

      // 404 self-clear handling
      const staleResolved: string[] = [];
      const staleAdapter = makeBaseAdapter({
        respondChallenge: async () => {
          throw new Error("HTTP 404 not found");
        },
      });
      await act(async () => {
        root.render(
          createElement(CompleteFormCard, {
            challenge: { ...challenge, id: "cf-404" },
            adapter: staleAdapter,
            clientLabel: "Claude Desktop",
            onRefresh: () => {},
            onResolved: (id) => staleResolved.push(id),
          }),
        );
      });
      const denyBtn = Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent === "Deny",
      ) as HTMLButtonElement;
      await act(async () => {
        denyBtn.click();
      });
      expect(staleResolved).toEqual(["cf-404"]);

      await act(async () => root.unmount());
    });
  });

  test("9. saveControlsRpc strips popups for legacy daemons (<=0.1.2-beta.2), ScopedControls renders Pop-ups, and HUD renders JS dialog & permission overlays", async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const nodeVersions = new Map<string, string>([
      ["old-node", "0.1.2-beta.2"],
      ["new-node", "0.1.2-beta.3"],
    ]);
    const host: MutationsHost = {
      supa: async <T,>(_path: string, init?: RequestInit) => {
        sentBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
        return {} as T;
      },
      emitEvent: () => {},
      invalidateSnapshotCaches: () => {},
      invalidateSlowCache: () => {},
      nodeVersions,
      getLastKnownNodeIds: () => ["old-node", "new-node"],
      getLastKnownProfiles: () => [],
      getSessionUser: () => ({ id: "u1" }),
    };

    const state: ControlState = {
      revision: 3,
      controls: {
        hub: { popups: "block", read: true },
        node: { popups: "ask" },
        profiles: { work: { popups: "allow" } },
        advanced: [],
        grants: [],
      },
    };

    await saveControlsRpc(host, "old-node", state);
    await saveControlsRpc(host, "new-node", state);

    const oldControls = sentBodies[0]!.p_controls as ControlState["controls"];
    const newControls = sentBodies[1]!.p_controls as ControlState["controls"];
    expect("popups" in oldControls.hub).toBe(false);
    expect("popups" in oldControls.node).toBe(false);
    expect("popups" in oldControls.profiles.work!).toBe(false);
    expect(newControls.hub.popups).toBe("block");
    expect(newControls.profiles.work!.popups).toBe("allow");

    // ScopedControls Pop-ups segmented control
    await withDom(async (_win, container) => {
      const snap = makeBaseSnapshot();
      const adapter = makeBaseAdapter({
        readControlsBatch: async () => new Map([["node-1", state]]),
      });
      const root = createRoot(container);
      await act(async () => {
        root.render(
          createElement(ScopedControls, {
            selection: { level: "hub", node: "node-1", profile: "work" },
            adapter,
            nodes: snap.nodes,
            profiles: snap.profiles,
            policies: snap.policies,
            clients: snap.clients,
            status: snap.status,
            refresh: () => {},
          }),
        );
      });
      await act(async () => {
        await Bun.sleep(10);
      });
      expect(container.textContent).toContain("Pop-ups");
      expect(container.querySelector('[aria-label="Pop-ups"]')).toBeTruthy();
      await act(async () => root.unmount());
    });

    // TakeoverOverlayHud dialog & permission overlays + Back/Refresh + reveal eye icon
    await withDom(async (win, container) => {
      let backClicked = 0;
      let reloadClicked = 0;
      let dialogResp: unknown = null;
      let permResp: unknown = null;
      const noopRef = { current: null };
      const root = createRoot(container);

      const baseHudProps = {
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
        hudHidden: true,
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
        pagesExpanded: true,
        hasMultiplePages: false,
        openPages: [],
        visibleOtherPages: [],
        overflowPageCount: 0,
        profileId: "work",
        profileName: "Work",
        nodeId: "node-1",
        profilePaused: false,
        adapter: makeBaseAdapter(),
        painter: { attach: () => {}, draw: () => {}, clear: () => {} } as never,
        origin: "https://example.com",
        displayHost: "example.com",
        statusDotClass: "takeover-pill-dot is-control",
        currentBwLabel: "Auto",
        connState: "connected" as const,
        error: "",
        statusNote: "Copied",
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
        vaultKey: "vk",
        vaultOrigin: "https://example.com",
        vaultOpen: false,
        viewerSessionId: "s1",
        keyboardTarget: null,
        onClose: () => {},
        onShowHud: () => {},
        onTuckHud: () => {},
        onToggleHud: () => {},
        onNavigateBack: () => {
          backClicked += 1;
        },
        onReloadPage: () => {
          reloadClicked += 1;
        },
        onRespondDialog: (payload: unknown) => {
          dialogResp = payload;
        },
        onRespondPermission: (payload: unknown) => {
          permResp = payload;
        },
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
      };

      const frameWithDialog: TakeoverFrameSnapshot = {
        profileId: "work",
        mimeType: "image/jpeg",
        base64: "eA==",
        width: 390,
        height: 844,
        url: "https://example.com",
        origin: "https://example.com",
        title: "Example",
        timestamp: new Date().toISOString(),
        hasVaultEntry: true,
        dialogPrompt: {
          dialogId: "dlg-1",
          dialogType: "confirm",
          origin: "https://example.com",
          message: "Leave this page?",
        },
      };

      await act(async () => {
        root.render(createElement(TakeoverOverlayHud, { ...baseHudProps, frame: frameWithDialog }));
      });

      const doc = win.document;
      expect(doc.querySelector(".takeover-hud-reveal svg")).toBeTruthy();
      expect(doc.querySelector(".takeover-toast.is-success")).toBeTruthy();
      await act(async () => {
        (doc.querySelector('button[aria-label="Go back"]') as HTMLButtonElement).click();
        (doc.querySelector('button[aria-label="Refresh page"]') as HTMLButtonElement).click();
      });
      expect(backClicked).toBe(1);
      expect(reloadClicked).toBe(1);

      expect(doc.querySelector(".takeover-prompt-layer")?.textContent).toContain("Leave this page?");
      const okBtn = Array.from(doc.querySelectorAll(".takeover-prompt-actions button")).find(
        (b) => b.textContent === "OK",
      ) as HTMLButtonElement;
      await act(async () => {
        okBtn.click();
      });
      expect(dialogResp).toEqual({ dialogId: "dlg-1", accept: true });

      const frameWithPerm: TakeoverFrameSnapshot = {
        ...frameWithDialog,
        dialogPrompt: null,
        permissionPrompt: {
          promptId: "perm-1",
          permission: "notifications",
          origin: "https://example.com",
          decisionMode: "ask",
        },
      };
      await act(async () => {
        root.render(createElement(TakeoverOverlayHud, { ...baseHudProps, frame: frameWithPerm }));
      });
      expect(doc.querySelector(".takeover-prompt-layer")?.textContent).toContain("notifications");
      const rememberBtn = Array.from(doc.querySelectorAll(".takeover-prompt-actions button")).find(
        (b) => b.textContent === "Remember for this site",
      ) as HTMLButtonElement;
      await act(async () => {
        rememberBtn.click();
      });
      expect(permResp).toEqual({ promptId: "perm-1", decision: "remember_site" });

      // Protocol unchanged-frame extraction & merge must preserve dialogPrompt and permissionPrompt transitions
      const baseFrame: TakeoverFrameSnapshot = { ...frameWithDialog, dialogPrompt: null, permissionPrompt: null };
      const unchangedMeta = extractUnchangedMetadata({
        unchanged: true,
        dialogPrompt: frameWithDialog.dialogPrompt,
        permissionPrompt: frameWithPerm.permissionPrompt,
      });
      expect(unchangedMeta?.dialogPrompt?.dialogId).toBe("dlg-1");
      expect(unchangedMeta?.permissionPrompt?.promptId).toBe("perm-1");
      const merged = mergeUnchangedFrameMetadata(baseFrame, unchangedMeta!);
      expect(merged.dialogPrompt?.dialogId).toBe("dlg-1");
      expect(merged.permissionPrompt?.promptId).toBe("perm-1");
      expect(samePreviewMetadata(baseFrame, merged)).toBe(false);
      const clearedMeta = extractUnchangedMetadata({
        unchanged: true,
        dialogPrompt: null,
        permissionPrompt: null,
      });
      const cleared = mergeUnchangedFrameMetadata(merged, clearedMeta!);
      expect(cleared.dialogPrompt).toBeNull();
      expect(cleared.permissionPrompt).toBeNull();

      await act(async () => root.unmount());
    });
  });

  test("10. SetupWizardModal uses runtime portalOrigin + exposes No vault option; SkillsPanel lists and previews scoped skills", async () => {
    await withDom(async (win, container) => {
      const root = createRoot(container);
      await act(async () => {
        root.render(
          createElement(SetupWizardModal, {
            adapter: makeBaseAdapter(),
            snapshot: makeBaseSnapshot(),
            close: () => {},
            connect: () => {},
            onCopy: () => {},
            refresh: async () => {},
          }),
        );
      });
      const doc = win.document;
      const hostInput = doc.querySelector('input[placeholder="example.com"]') as HTMLInputElement;
      expect(hostInput.value).toBe("beta.hansonhub.dev");
      const vaultSelect = doc.querySelector('select[aria-label="Password vault choice"]') as HTMLSelectElement;
      expect(vaultSelect.value).toBe("none");
      expect(vaultSelect.textContent).toContain("No vault (browser session only)");
      await act(async () => root.unmount());
    });

    const skills: PortalSkillEntry[] = [
      {
        name: "auth-vaults",
        description: "Built-in origin-bound sign-in playbook",
        scope: "global",
        version: "1.0.0",
        revision: "abcdef1234567890",
        trustLabel: "[TRUSTED HANSONHUB SKILL]",
        files: ["SKILL.md"],
        content: "# Auth Vaults\nUse origin-bound accounts only.",
      },
      {
        name: "billing-ops",
        description: "Custom billing review checklist",
        scope: "device",
        version: "0.1.0",
        revision: "123456abcdef",
        trustLabel: "[USER-AUTHORED PLAYBOOK]",
        files: ["SKILL.md", "checklist.md"],
        content: "# Billing Ops\nVerify invoice totals first.",
      },
    ];

    await withDom(async (_win, container) => {
      const root = createRoot(container);
      await act(async () => {
        root.render(createElement(SkillsPanel, { skills }));
      });
      expect(container.textContent).toContain("Skill text never grants tool permissions.");
      expect(container.textContent).toContain("auth-vaults");
      expect(container.textContent).toContain("billing-ops");

      const firstBtn = container.querySelector(".skills-row-btn") as HTMLButtonElement;
      await act(async () => {
        firstBtn.click();
      });
      expect(container.querySelector(".skills-preview-body")?.textContent).toContain(
        "Use origin-bound accounts only.",
      );
      expect(container.textContent).toContain("[TRUSTED HANSONHUB SKILL]");
      await act(async () => root.unmount());
    });
  });
});
