import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "bun:test";
import { defaults as defaultResolvedControls } from "../../../packages/contracts/src/resolve-controls";
import {
  resolveInitialHeadless,
} from "../../../src/browser/launcher";
import { runtimeRestartProfileForClient } from "../../../src/browser/runtime/headless-fallback";
import { runtimeSweepAutoStepDown } from "../../../src/browser/runtime/idle-maintenance";
import type { RuntimeContext } from "../../../src/browser/runtime/types";
import {
  isRemoteTakeoverSession,
  shouldBringPageToFront,
} from "../../../src/browser/takeover/session-lifecycle";
import {
  CDP_KEY_MODIFIERS,
  VIRTUAL_KEY_MAP,
  dispatchSequentialKey,
  dispatchSmartPaste,
  fillMultiBoxOtpAtomically,
  isOtpPasteCandidate,
  resolveCdpKeyEventParams,
} from "../../../src/browser/takeover/keyboard-and-otp";
import { TakeoverSessionManager } from "../../../src/browser/takeover-session";
import {
  AuthCooldownTracker,
  boundedCharDelayMs,
  buildAuthCooldownSummary,
  fillInputHumanPaced,
  moveAndClickHumanPaced,
} from "../../../src/browser/login/spa-pacing";
import { executeHeuristicSignIn } from "../../../src/browser/login/heuristic-sign-in";
import {
  SignInChallengeRegistry,
  SignInCircuitBreaker,
} from "../../../src/browser/login/challenge-registry";

describe("Beta.3 Item 1: headless-first default across all platforms", () => {
  it("defaults initialHeadless to true when caller omits headless across macOS, Linux, and Windows", () => {
    expect(resolveInitialHeadless(undefined, {})).toBe(true);
    expect(resolveInitialHeadless(undefined, { DISPLAY: ":0" })).toBe(true);
    expect(resolveInitialHeadless(undefined, { WAYLAND_DISPLAY: "wayland-0" })).toBe(true);
    expect(resolveInitialHeadless(undefined, { HANSONHUB_HEADLESS: "1" })).toBe(true);
  });

  it("respects explicit options.headless === false and HANSONHUB_HEADED=1 overrides", () => {
    expect(resolveInitialHeadless(false, {})).toBe(false);
    expect(resolveInitialHeadless(false, { HANSONHUB_HEADLESS: "1" })).toBe(false);
    expect(resolveInitialHeadless(true, { HANSONHUB_HEADED: "1" })).toBe(true);
    expect(resolveInitialHeadless(undefined, { HANSONHUB_HEADED: "1" })).toBe(false);
  });
});

describe("Beta.3 Item 2: idle step-down after agent-initiated restart_profile(mode: 'headed')", () => {
  it("marks agent-initiated headed restart under auto as eligible for step-down and clears on headless", async () => {
    const escalated = new Map<string, { escalatedAt: number; lastActivityAt: number; clientId: string }>();
    let currentHeadless = true;
    const fakePage = {
      isClosed: () => false,
      url: () => "https://app.example.com/dashboard",
    };
    const host = {
      store: {
        getPaused: () => false,
        getProfile: () => ({ id: "main", isProtected: false, unmanaged: false, autoLaunch: true }),
        controls: {
          read: () => ({
            controls: {
              global: {
                ...defaultResolvedControls,
                systemManagement: "allow" as const,
                autoLaunchBrowser: "allow" as const,
                internalPages: "allow" as const,
              },
              profiles: {},
              clients: {},
              sites: {},
            },
          }),
        },
        recovery: { state: () => ({ paused: false, pending: null }), isInFlight: () => false, releasePause: () => false },
        appendAudit: () => {},
      },
      launcher: {
        getAttachedHandle: () => ({
          state: { headless: currentHeadless },
          context: { pages: () => [fakePage] },
          startupPage: undefined,
        }),
      },
      tabs: {
        hasOtherActiveClients: () => false,
        getExistingTab: () => ({ tabId: "tab_1", page: fakePage }),
        ownedTabs: () => [{ tabId: "tab_1", page: fakePage }],
        getPageOwner: () => ({ clientId: "client-1" }),
        describeBlockingTabs: async () => [],
      },
      authChallenges: {
        findApproved: () => ({
          challengeId: "ch_approved",
          selectedHandle: "system:headed",
          accountHandle: "system:headed",
        }),
        create: () => ({ challengeId: "ch_1" }),
        consume: () => ({ ok: true }),
      },
      takeoverSessions: { isActive: () => false },
      profileRestarts: new Map(),
      opQueues: new Map(),
      canonicalTabProfileId: (id: string) => id,
      isContextReconciled: () => true,
      ensureContextReconciled: async () => true,
      enqueueClientOp: async <T>(_p: string, _c: string, op: () => Promise<T>) => op(),
      assertProfileIdleForManagement: () => {},
      resolveRunInBackgroundMode: () => "auto" as const,
      stopProfileBrowser: async () => true,
      launchProfile: async (_id: string, opts?: { headless?: boolean }) => {
        currentHeadless = Boolean(opts?.headless);
        return {
          profileId: "main",
          pid: 42,
          cdpPort: 9222,
          wsEndpoint: "ws://127.0.0.1:9222/devtools/browser/test",
          executablePath: "/usr/bin/chrome",
          headless: currentHeadless,
          startedAt: new Date().toISOString(),
        };
      },
      markAutoEscalated: (profileId: string, clientId: string) => {
        const now = Date.now();
        escalated.set(profileId, { escalatedAt: now, lastActivityAt: now, clientId });
      },
      clearAutoEscalated: (profileId: string) => {
        escalated.delete(profileId);
      },
      requireClientTab: async () => {
        throw new Error("unused");
      },
    };

    const prevEnv = process.env.HANSONHUB_HEADLESS;
    const prevDisplay = process.env.DISPLAY;
    delete process.env.HANSONHUB_HEADLESS;
    if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
      process.env.DISPLAY = ":99";
    }
    try {
      const resHeaded = await runtimeRestartProfileForClient(
        host as never,
        "client-1",
        "main",
        { mode: "headed" },
      );
      expect(resHeaded.mode).toBe("headed");
      expect(escalated.has("main")).toBe(true);

      // Step down back to headless once idle via runtimeSweepAutoStepDown.
      const entry = escalated.get("main")!;
      entry.lastActivityAt = Date.now() - 10_000;
      const audits: string[] = [];
      const ctx = {
        autoEscalatedProfiles: escalated,
        autoStepDownIdleMs: 5_000,
        profileRestarts: new Map(),
        reconciledCompleteContexts: new WeakSet(),
        unownedActivityTrackers: new WeakMap(),
        isProfileIdle: () => true,
        hasActiveBackgroundWork: () => false,
        takeoverSessions: { isActive: () => false },
        getDedicatedTakeoverPage: () => undefined,
        store: {
          getPaused: () => false,
          recovery: { state: () => ({ paused: false, pending: null }) },
          getProfile: () => ({ id: "main", isProtected: false, unmanaged: false }),
          controls: {
            read: () => ({
              controls: {
                global: {
                  ...defaultResolvedControls,
                  systemManagement: "allow" as const,
                  internalPages: "allow" as const,
                },
                profiles: {},
                clients: {},
                sites: {},
              },
            }),
          },
          appendAudit: (row: { reasonCode?: string }) => {
            if (row.reasonCode) audits.push(row.reasonCode);
          },
        },
        authChallenges: { listPending: () => [] },
        launcher: {
          getAttachedHandle: () => ({
            state: { headless: currentHeadless },
            context: { pages: () => [fakePage] },
            startupPage: undefined,
          }),
        },
        ensureContextReconciled: async () => true,
        tabs: {
          hasOtherActiveClients: () => false,
          isAnyHumanActiveOnProfile: () => false,
          ownedTabs: () => [{ tabId: "tab_1", page: fakePage }],
          getExistingTab: () => ({ tabId: "tab_1", page: fakePage }),
          getPageOwner: () => ({ clientId: "client-1" }),
          openTab: async () => ({ tabId: "tab_restored", page: { isClosed: () => false, url: () => "https://app.example.com/dashboard", goto: async () => ({ status: () => 200 }) } }),
          selectTab: () => {},
          closeOwnedTab: async () => {},
        },
        policy: { normalizeOrigin: () => null, evaluateNavigation: () => ({ allowed: true }) },
        stopProfileBrowserDetailed: async () => ({ exited: true, method: "cdp", flushCompleted: true }),
        launchProfile: host.launchProfile,
      } as unknown as RuntimeContext;
      ctx.reconciledCompleteContexts.add(ctx.launcher.getAttachedHandle("main")!.context);

      const stepped = await runtimeSweepAutoStepDown(ctx, Date.now());
      expect(stepped).toEqual(["main"]);
      expect(currentHeadless).toBe(true);
      expect(escalated.has("main")).toBe(false);
      expect(audits).toContain("AUTO_IDLE_STEPDOWN");
    } finally {
      if (prevEnv === undefined) delete process.env.HANSONHUB_HEADLESS;
      else process.env.HANSONHUB_HEADLESS = prevEnv;
      if (prevDisplay === undefined) delete process.env.DISPLAY;
      else process.env.DISPLAY = prevDisplay;
    }
  });
});

describe("Beta.3 Item 3: guard remote nextPage.bringToFront()", () => {
  it("skips OS window bringToFront on remote headed Control sessions while allowing headless and local desk", () => {
    expect(isRemoteTakeoverSession({ ownerSessionId: "viewer-abc", operatorId: "operator" })).toBe(true);
    expect(isRemoteTakeoverSession({ ownerSessionId: null, operatorId: "phone-1" })).toBe(true);
    expect(isRemoteTakeoverSession({ ownerSessionId: null, operatorId: "portal-user" })).toBe(true);
    expect(isRemoteTakeoverSession({ ownerSessionId: null, operatorId: "local" })).toBe(false);
    expect(isRemoteTakeoverSession({ ownerSessionId: null, operatorId: "operator" })).toBe(false);

    // Remote headed control -> do NOT yank macOS window focus!
    expect(
      shouldBringPageToFront({
        mode: "control",
        isHeadless: false,
        ownerSessionId: "viewer-123",
        operatorId: "phone-1",
      }),
    ).toBe(false);
    // Remote headless control -> safe to activate tab inside headless Chrome.
    expect(
      shouldBringPageToFront({
        mode: "control",
        isHeadless: true,
        ownerSessionId: "viewer-123",
        operatorId: "phone-1",
      }),
    ).toBe(true);
    // Local desk headed control -> allowed.
    expect(
      shouldBringPageToFront({
        mode: "control",
        isHeadless: false,
        ownerSessionId: null,
        operatorId: "local",
      }),
    ).toBe(true);
    // Passive Watch -> never brings to front.
    expect(
      shouldBringPageToFront({
        mode: "watch",
        isHeadless: true,
        ownerSessionId: null,
        operatorId: "local",
      }),
    ).toBe(false);
  });

  it("does not invoke popup.bringToFront() during remote headed Control popup switch", async () => {
    let popupBringToFrontCalls = 0;
    const emitPopup: { fn?: (popup: unknown) => void } = {};
    const makeCdp = () => ({
      on: () => {},
      detach: async () => {},
      send: async (method: string) =>
        method === "Page.captureScreenshot" ? { data: "img" } : {},
    });
    const popupPage = {
      isClosed: () => false,
      once: () => {},
      on: () => {},
      off: () => {},
      url: () => "https://accounts.example.com/oauth",
      title: async () => "OAuth",
      viewportSize: () => ({ width: 1280, height: 800 }),
      bringToFront: async () => {
        popupBringToFrontCalls += 1;
      },
      evaluate: async () => null,
      context: () => ({ newCDPSession: async () => makeCdp(), pages: () => [mainPage, popupPage] }),
    };
    const mainPage = {
      isClosed: () => false,
      once: () => {},
      on: (ev: string, cb: (p: unknown) => void) => {
        if (ev === "popup") emitPopup.fn = cb;
      },
      off: () => {},
      url: () => "https://app.example.com",
      title: async () => "App",
      viewportSize: () => ({ width: 1280, height: 800 }),
      bringToFront: async () => {},
      evaluate: async () => null,
      context: () => ({ newCDPSession: async () => makeCdp(), pages: () => [mainPage] }),
    };

    const manager = new TakeoverSessionManager();
    await manager.start("work", mainPage as never, {
      mode: "control",
      headless: false,
      sessionId: "remote-portal-session",
      operatorId: "phone-1",
    });
    emitPopup.fn?.(popupPage);
    await Bun.sleep(25);
    expect(popupBringToFrontCalls).toBe(0);
    await manager.stopAll();
  });
});

describe("Beta.3 Item 4: atomic multi-box OTP paste", () => {
  it("detects OTP paste candidates accurately", () => {
    expect(isOtpPasteCandidate("041117")).toBe(true);
    expect(isOtpPasteCandidate("AB12CD34")).toBe(true);
    expect(isOtpPasteCandidate("line1\nline2")).toBe(false);
    expect(isOtpPasteCandidate("a")).toBe(false);
  });

  it("uses synthetic paste when handled and falls back to sequential keyDown->insertText->keyUp otherwise", async () => {
    const calls: Array<{ method: string; params?: Record<string, unknown> }> = [];
    const cdp = {
      send: async (method: string, params?: Record<string, unknown>) => {
        calls.push({ method, params });
        return {};
      },
    };

    // Case A: paste-aware Vue/React OTP modal handles ClipboardEvent("paste") atomically.
    const handledPage = {
      isClosed: () => false,
      evaluate: async () => "handled_paste" as const,
    };
    const r1 = await dispatchSmartPaste(handledPage as never, cdp as never, "041117");
    expect(r1).toEqual({ mode: "synthetic_paste", charCount: 6 });
    expect(calls).toHaveLength(0);

    // Case B: modal ignores paste -> sequential per-char keyDown -> insertText -> keyUp without ref loss.
    const fallbackPage = {
      isClosed: () => false,
      evaluate: async () => "fallback_chars" as const,
    };
    const r2 = await dispatchSmartPaste(fallbackPage as never, cdp as never, "041117");
    expect(r2).toEqual({ mode: "sequential_chars", charCount: 6 });
    expect(calls).toHaveLength(18);
    expect(calls.slice(0, 3).map((c) => [c.method, c.params?.type ?? c.params?.text])).toEqual([
      ["Input.dispatchKeyEvent", "keyDown"],
      ["Input.insertText", "0"],
      ["Input.dispatchKeyEvent", "keyUp"],
    ]);
    expect(calls.slice(15, 18).map((c) => [c.method, c.params?.type ?? c.params?.text])).toEqual([
      ["Input.dispatchKeyEvent", "keyDown"],
      ["Input.insertText", "7"],
      ["Input.dispatchKeyEvent", "keyUp"],
    ]);

    // Case C: non-OTP input keeps direct Input.insertText with zero key events.
    calls.length = 0;
    const normalPage = {
      isClosed: () => false,
      evaluate: async () => "not_otp" as const,
    };
    const r3 = await dispatchSmartPaste(normalPage as never, cdp as never, "hello world");
    expect(r3).toEqual({ mode: "insert_text", charCount: 11 });
    expect(calls).toEqual([{ method: "Input.insertText", params: { text: "hello world" } }]);
  });

  it("fills 6-box OTP modals atomically via fillMultiBoxOtpAtomically", async () => {
    const target = {
      evaluate: async () => ({ matched: true as const, mode: "synthetic_paste" as const }),
    };
    const outcome = await fillMultiBoxOtpAtomically(target as never, {
      origin: "https://auth.frontier.com",
      otp: "041117",
      splitOtpSel: 'input[maxlength="1"]',
    });
    expect(outcome).toEqual({ matched: true, mode: "synthetic_paste" });
  });
});

describe("Beta.3 Item 5: sequential keyDown -> await -> keyUp with virtual key codes", () => {
  it("maps all required navigation/editing virtual key codes and modifier bitmasks", () => {
    expect(VIRTUAL_KEY_MAP.Backspace?.keyCode).toBe(8);
    expect(VIRTUAL_KEY_MAP.Tab?.keyCode).toBe(9);
    expect(VIRTUAL_KEY_MAP.Enter?.keyCode).toBe(13);
    expect(VIRTUAL_KEY_MAP.Escape?.keyCode).toBe(27);
    expect(VIRTUAL_KEY_MAP.Space?.keyCode).toBe(32);
    expect(VIRTUAL_KEY_MAP.PageUp?.keyCode).toBe(33);
    expect(VIRTUAL_KEY_MAP.PageDown?.keyCode).toBe(34);
    expect(VIRTUAL_KEY_MAP.End?.keyCode).toBe(35);
    expect(VIRTUAL_KEY_MAP.Home?.keyCode).toBe(36);
    expect(VIRTUAL_KEY_MAP.ArrowLeft?.keyCode).toBe(37);
    expect(VIRTUAL_KEY_MAP.ArrowUp?.keyCode).toBe(38);
    expect(VIRTUAL_KEY_MAP.ArrowRight?.keyCode).toBe(39);
    expect(VIRTUAL_KEY_MAP.ArrowDown?.keyCode).toBe(40);
    expect(VIRTUAL_KEY_MAP.Delete?.keyCode).toBe(46);

    expect(
      resolveCdpKeyEventParams({
        key: "Enter",
        modifiers: CDP_KEY_MODIFIERS.Control | CDP_KEY_MODIFIERS.Shift,
      }),
    ).toEqual({
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      nativeVirtualKeyCode: 13,
      modifiers: 10,
    });
  });

  it("strictly awaits keyDown before dispatching keyUp", async () => {
    const timeline: string[] = [];
    let resolveKeyDown!: () => void;
    const cdp = {
      send: async (method: string, params?: Record<string, unknown>) => {
        expect(method).toBe("Input.dispatchKeyEvent");
        const type = String(params?.type);
        timeline.push(`start:${type}`);
        if (type === "keyDown") {
          await new Promise<void>((resolve) => {
            resolveKeyDown = resolve;
          });
        }
        timeline.push(`end:${type}`);
        return {};
      },
    };

    const pending = dispatchSequentialKey(cdp as never, { key: "Backspace", modifiers: CDP_KEY_MODIFIERS.Alt });
    await Bun.sleep(5);
    // keyUp must NOT have started until keyDown resolves.
    expect(timeline).toEqual(["start:keyDown"]);
    resolveKeyDown();
    await pending;
    expect(timeline).toEqual(["start:keyDown", "end:keyDown", "start:keyUp", "end:keyUp"]);
  });
});

describe("Beta.3 Item 6: apple2faSel renamed to splitOtpSel", () => {
  it("contains zero occurrences of apple2faSel in login heuristics", () => {
    const signInSrc = fs.readFileSync(
      path.resolve("src/browser/login/heuristic-sign-in.ts"),
      "utf8",
    );
    const otpSrc = fs.readFileSync(
      path.resolve("src/browser/login/heuristic-otp.ts"),
      "utf8",
    );
    expect(signInSrc).not.toContain("apple2faSel");
    expect(signInSrc).toContain("splitOtpSel");
    expect(otpSrc).not.toContain("apple2faSel");
    expect(otpSrc).toContain("splitOtpSel");
  });
});

describe("Beta.3 Item 7: human-paced SPA sign-in, and auth cooldown", () => {
  it("supports bounded jitter, focus/input/change/blur typing, and smooth pointer move before click", async () => {
    expect(boundedCharDelayMs(0, { fastMode: true })).toBe(0);
    expect(boundedCharDelayMs(1, { minCharDelayMs: 5, maxCharDelayMs: 15, deterministicJitter: true })).toBeGreaterThanOrEqual(5);
    expect(boundedCharDelayMs(1, { minCharDelayMs: 5, maxCharDelayMs: 15, deterministicJitter: true })).toBeLessThanOrEqual(15);

    const events: string[] = [];
    const fakeLocator = {
      click: async () => {
        events.push("click");
      },
      fill: async (val: string) => {
        events.push(`fill:${val.length}`);
      },
      pressSequentially: async (val: string) => {
        events.push(`type:${val.length}`);
      },
      inputValue: async () => "user@example.com",
      dispatchEvent: async (ev: string) => {
        events.push(`event:${ev}`);
      },
      blur: async () => {
        events.push("blur");
      },
      boundingBox: async () => ({ x: 100, y: 200, width: 120, height: 40 }),
    };
    expect(await fillInputHumanPaced(fakeLocator as never, "user@example.com", { fastMode: true })).toBe(true);
    expect(events).toEqual(["click", "fill:0", "type:16", "event:change", "blur"]);

    const mouseMoves: Array<{ x: number; y: number; steps?: number }> = [];
    const fakePage = {
      mouse: {
        move: async (x: number, y: number, opts?: { steps?: number }) => {
          mouseMoves.push({ x, y, steps: opts?.steps });
        },
      },
    };
    events.length = 0;
    expect(await moveAndClickHumanPaced(fakePage as never, fakeLocator as never, { pointerSteps: 4 })).toBe(true);
    expect(mouseMoves).toEqual([{ x: 160, y: 220, steps: 4 }]);
    expect(events).toEqual(["click"]);
  });

  it("enforces origin-scoped auth cooldown after expired/abandoned OTP inside executeHeuristicSignIn", async () => {
    const tracker = new AuthCooldownTracker();
    const baseMs = 1_000_000;
    tracker.recordCooldown("work", "https://auth.example.com", "otp_expired", {
      durationMs: 60_000,
      nowMs: baseMs,
    });
    const active = tracker.getActiveCooldown("work", "https://auth.example.com", baseMs + 10_000);
    expect(active?.remainingMs).toBe(50_000);
    expect(buildAuthCooldownSummary(active!).summary).toContain("50s remaining");
    expect(buildAuthCooldownSummary(active!).next_action).toContain("Tier 1");
    expect(buildAuthCooldownSummary(active!).next_action).toContain("Tier 3");

    // Different origin is unaffected.
    expect(tracker.getActiveCooldown("work", "https://other.example.com", baseMs + 10_000)).toBeNull();
    // Expired entry clears automatically.
    expect(tracker.getActiveCooldown("work", "https://auth.example.com", baseMs + 61_000)).toBeNull();

    // Active cooldown short-circuits executeHeuristicSignIn without reading vault or submitting credentials.
    tracker.recordCooldown("work", "https://auth.example.com", "otp_abandoned", { durationMs: 60_000 });
    let vaultReads = 0;
    const outcome = await executeHeuristicSignIn({
      page: {
        isClosed: () => false,
        url: () => "https://auth.example.com/login",
        evaluate: async () => ({ originMatches: true, hasUsername: true, hasPassword: true, blocker: null }),
        once: () => {},
      } as never,
      binding: {
        origin: "https://auth.example.com",
        secretKey: "login_pw",
        sources: [],
        descriptor: { label: "Example", vault: "local", account_handle: "acct_1" },
      } as never,
      expectedOrigin: "https://auth.example.com",
      takeoverUrl: "http://127.0.0.1:4321/#takeover=work",
      clientId: "cli_1",
      profileId: "work",
      challenges: new SignInChallengeRegistry(),
      circuitBreaker: new SignInCircuitBreaker(),
      authCooldown: tracker,
      vaultReader: {
        readSecret: async () => {
          vaultReads += 1;
          return { locked: false, value: "secret" };
        },
      },
    });
    expect(outcome.status).toBe("blocked");
    expect(outcome.summary).toContain("cooldown active");
    expect(outcome.next_action).toContain("Tier 1");
    expect(outcome.next_action).toContain("Tier 3");
    expect(vaultReads).toBe(0);
  });
});

describe("Visibility recovery: idle step-down waits for handoffs and native passkey stages", () => {
  const sweepWith = async (opts: { category?: string | null; handoff?: boolean }) => {
    const fakePage = { isClosed: () => false, url: () => "https://accounts.example.com/v3/signin/challenge/pk" };
    const tab = { tabId: "tab_1", page: fakePage };
    const escalated = new Map([["main", { escalatedAt: 0, lastActivityAt: 0, clientId: "client-1" }]]);
    let headless = false;
    const ctx = {
      autoEscalatedProfiles: escalated,
      autoStepDownIdleMs: 5_000,
      profileRestarts: new Map(),
      reconciledCompleteContexts: new WeakSet(),
      unownedActivityTrackers: new WeakMap(),
      isProfileIdle: () => true,
      hasActiveBackgroundWork: () => false,
      takeoverSessions: {
        isActive: () => false,
        profiles: { targets: { entries: () => (opts.handoff ? [["h1", { target: { tab, dismissed: false } }]] : []) } },
      },
      getDedicatedTakeoverPage: () => undefined,
      classifyVisibility: async () => opts.category ?? null,
      store: {
        getPaused: () => false,
        recovery: { state: () => ({ paused: false, pending: null }) },
        getProfile: () => ({ id: "main", isProtected: false, unmanaged: false }),
        controls: { read: () => ({ controls: { global: { ...defaultResolvedControls, systemManagement: "allow" as const, internalPages: "allow" as const }, profiles: {}, clients: {}, sites: {} } }) },
        appendAudit: () => {},
      },
      authChallenges: { listPending: () => [] },
      launcher: { getAttachedHandle: () => ({ state: { headless }, context: { pages: () => [fakePage] }, startupPage: undefined }) },
      ensureContextReconciled: async () => true,
      tabs: {
        hasOtherActiveClients: () => false,
        isAnyHumanActiveOnProfile: () => false,
        ownedTabs: () => [tab],
        getExistingTab: () => tab,
        getPageOwner: () => ({ clientId: "client-1" }),
      },
      policy: { normalizeOrigin: () => null, evaluateNavigation: () => ({ allowed: true }) },
      stopProfileBrowserDetailed: async () => ({ exited: true, method: "cdp", flushCompleted: true }),
      launchProfile: async () => { headless = true; return { headless: true }; },
    } as unknown as RuntimeContext;
    ctx.reconciledCompleteContexts.add(ctx.launcher.getAttachedHandle("main")!.context);
    const now = 100_000;
    const stepped = await runtimeSweepAutoStepDown(ctx, now);
    return { stepped, escalated, now, headless: () => headless, tab };
  };

  it("keeps a visible profile while a native passkey, OTP, or human-verification stage is active, restarting the idle clock", async () => {
    for (const category of ["passkey_required", "otp_required", "human_verification"]) {
      const out = await sweepWith({ category });
      expect(out.stepped).toEqual([]);
      expect(out.escalated.get("main")?.lastActivityAt).toBe(out.now);
      expect(out.headless()).toBe(false);
    }
  });
  it("keeps a visible profile while its handoff is unresolved even when no challenge was detected", async () => {
    const out = await sweepWith({ category: null, handoff: true });
    expect(out.stepped).toEqual([]);
    expect(out.headless()).toBe(false);
  });
  it("steps down once the stage is handed back and the idle period has elapsed", async () => {
    const out = await sweepWith({ category: null });
    expect(out.stepped).toEqual(["main"]);
    expect(out.headless()).toBe(true);
  });
});
