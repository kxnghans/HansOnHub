import { describe, expect, it } from "bun:test";
import type { VisibilityNoticeStage, VisibilityRecovery } from "../../../src/contracts";
import { formatVisibilityNoticeMessage } from "../../../src/contracts";
import {
  runtimeIsHeadlessNavBlock,
  classifyVisibilityEvidence,
} from "../../../src/browser/runtime/headless-fallback/detection";
import { runtimeAutoPromoteVisible } from "../../../src/browser/runtime/headless-fallback";
import {
  assessAutoHeadedPromotion,
  buildVisibilityRecovery,
} from "../../../src/browser/runtime/headless-fallback/recovery";
import { isEphemeralAuthUrl } from "../../../src/browser/runtime/headless-fallback/tab-url-guards";
import { attachVisibilityRecovery } from "../../../src/browser/runtime/visibility-recovery";
import { retrySignInInHeadedMode } from "../../../src/browser/runtime/vault-sign-in/headed-retry";
import { finalizeSignInOutcome } from "../../../src/browser/runtime/vault-sign-in/outcome";
import { leadWithVisibilityRecovery, visibilityRecoverySteps } from "../../../src/server/mcp-recovery-guidance";
import { pickLatestVisibilityNotice } from "../../../portal/src/utils/notifications";

type Mode = "allow" | "ask" | "block";
function makeHost(overrides: Record<string, unknown> = {}, opts: { system?: Mode; bg?: "auto" | "on" | "off" } = {}) {
  let headless = true;
  const calls = { stop: 0, launch: [] as Array<{ headless?: boolean }> };
  const ownPage = { isClosed: () => false, url: () => "https://app.example.com/login" };
  const pages: unknown[] = [ownPage];
  const newTab = { tabId: "tab_new", page: { isClosed: () => false } };
  const host = {
    store: {
      getPaused: () => false,
      getProfile: () => ({ id: "main", isProtected: false, unmanaged: false }),
      controls: {
        read: () => ({
          controls: {
            hub: { systemManagement: opts.system ?? "allow" },
            node: {}, profiles: {}, clients: {}, sites: {},
          },
        }),
      },
      recovery: { state: () => ({ paused: false, pending: null }), isInFlight: () => false },
      appendAudit: () => {},
    },
    launcher: {
      getAttachedHandle: () => ({ state: { headless }, context: { pages: () => pages }, startupPage: undefined }),
    },
    tabs: {
      hasOtherActiveClients: () => false,
      isAnyHumanActiveOnProfile: () => false,
      getExistingTab: () => ({ tabId: "tab_old", page: ownPage }),
      getPageOwner: (page: unknown) => (page === ownPage ? { clientId: "c1" } : null),
    },
    authChallenges: {
      findApproved: () => null,
      listPending: () => [],
      create: () => ({ challengeId: "ch" }),
      consume: () => ({ ok: true }),
    },
    takeoverSessions: { isActive: () => false },
    profileRestarts: new Map<string, Promise<void>>(),
    opQueues: new Map<string, Promise<unknown>>(),
    isContextReconciled: () => true,
    ensureContextReconciled: async () => true,
    resolveRunInBackgroundMode: () => opts.bg ?? "auto",
    stopProfileBrowser: async () => { calls.stop += 1; return true; },
    launchProfile: async (_id: string, o?: { headless?: boolean }) => {
      calls.launch.push({ headless: o?.headless });
      headless = Boolean(o?.headless);
      return { headless };
    },
    requireClientTab: async () => newTab,
    markAutoEscalated: () => {},
    clearAutoEscalated: () => {},
    ...overrides,
  };
  return { host: host as never, pages, ownPage, calls, setHeadless: (v: boolean) => { headless = v; } };
}
const ctx = { origin: "https://app.example.com", blocked: true };
const withDisplay = async <T>(fn: () => Promise<T>): Promise<T> => {
  const prev = { d: process.env.DISPLAY, h: process.env.HANSONHUB_HEADLESS };
  process.env.DISPLAY = ":99";
  delete process.env.HANSONHUB_HEADLESS;
  try { return await fn(); } finally {
    if (prev.d === undefined) delete process.env.DISPLAY; else process.env.DISPLAY = prev.d;
    if (prev.h === undefined) delete process.env.HANSONHUB_HEADLESS; else process.env.HANSONHUB_HEADLESS = prev.h;
  }
};

describe("visibility evidence classification (browser compatibility vs rate-limit/security)", () => {
  it("never treats HTTP 429 as a visible-browser trigger, and reports it as rate_limited", async () => {
    expect(runtimeIsHeadlessNavBlock({ httpStatus: 429, url: "https://x.test/", title: "Too Many Requests" } as never)).toBe(false);
    const throwingPage = { evaluate: async () => { throw new Error("no dom"); } };
    expect(await classifyVisibilityEvidence(throwingPage as never, { httpStatus: 429 })).toBe("rate_limited");
  });
  it("keeps IdP rejection and anti-bot interstitials as visible-session triggers", () => {
    expect(runtimeIsHeadlessNavBlock({ httpStatus: 200, url: "https://accounts.google.com/v3/signin/rejected", title: "" } as never)).toBe(true);
    expect(runtimeIsHeadlessNavBlock({ httpStatus: 200, url: "https://x.test/", title: "Just a moment..." } as never)).toBe(true);
    expect(runtimeIsHeadlessNavBlock({ httpStatus: 200, url: "https://x.test/", title: "Dashboard" } as never)).toBe(false);
  });
  it("uses the DOM observation first", async () => {
    const page = { evaluate: async () => "passkey_required" };
    expect(await classifyVisibilityEvidence(page as never)).toBe("passkey_required");
  });
});

describe("single-use auth URLs", () => {
  it("flags IdP/OAuth flow URLs and allows stable relying-party entries", () => {
    expect(isEphemeralAuthUrl("https://accounts.google.com/v3/signin/rejected?dsh=S1")).toBe(true);
    expect(isEphemeralAuthUrl("https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=y")).toBe(true);
    expect(isEphemeralAuthUrl("https://app.example.com/cb?code=abc")).toBe(true);
    expect(isEphemeralAuthUrl("https://app.example.com/login")).toBe(false);
    expect(isEphemeralAuthUrl("about:blank")).toBe(true);
  });
});

describe("safe Auto promotion matrix", () => {
  const blocked = async (overrides: Record<string, unknown>, opts?: Parameters<typeof makeHost>[1], tweak?: (h: ReturnType<typeof makeHost>) => void) =>
    withDisplay(async () => {
      const h = makeHost(overrides, opts);
      tweak?.(h);
      return assessAutoHeadedPromotion(h.host, "c1", "main", { origin: ctx.origin });
    });

  it("allows a sole-owner managed Auto profile under default Ask and Allow presets", async () => {
    expect(await blocked({})).toEqual({ ok: true });
    expect(await blocked({}, { system: "ask" })).toEqual({ ok: true });
    expect(await blocked({}, { system: "allow" })).toEqual({ ok: true });
  });
  it("refuses each unsafe state with an exact blocker", async () => {
    expect(await blocked({}, { bg: "on" })).toEqual({ ok: false, blocker: "run_in_background_on" });
    expect(await blocked({}, { bg: "off" })).toEqual({ ok: false, blocker: "run_in_background_off" });
    expect(await blocked({}, { system: "block" })).toEqual({ ok: false, blocker: "system_management_blocked" });
    expect(await blocked({ store: { getPaused: () => false, getProfile: () => ({ isProtected: true }) } })).toEqual({ ok: false, blocker: "protected_profile" });
    expect(await blocked({ takeoverSessions: { isActive: () => true } })).toEqual({ ok: false, blocker: "human_control" });
    expect(await blocked({ tabs: { hasOtherActiveClients: () => true, getExistingTab: () => ({ tabId: "t", page: {} }), getPageOwner: () => null } })).toEqual({ ok: false, blocker: "other_clients" });
    expect(await blocked({ profileRestarts: new Map([["main", Promise.resolve()]]) })).toEqual({ ok: false, blocker: "restart_in_progress" });
    expect(await blocked({ opQueues: new Map([["main:other", Promise.resolve()]]) })).toEqual({ ok: false, blocker: "queued_operations" });
    expect(await blocked({}, undefined, (h) => { h.pages.push({ isClosed: () => false, url: () => "https://popup.test/" }); })).toEqual({ ok: false, blocker: "other_tabs_or_popup" });
    const pending = { state: () => ({ paused: true, pending: { id: "w" } }), isInFlight: () => false };
    const baseStore = makeHost().host as unknown as { store: Record<string, unknown> };
    expect(await blocked({ store: { ...baseStore.store, recovery: pending } })).toEqual({ ok: false, blocker: "pending_write" });
    expect(await blocked({}, undefined, (h) => h.setHeadless(false))).toEqual({ ok: false, blocker: "already_visible" });
    const prev = process.env.HANSONHUB_HEADLESS;
    process.env.HANSONHUB_HEADLESS = "1";
    expect(await assessAutoHeadedPromotion(makeHost().host, "c1", "main", { origin: ctx.origin })).toEqual({ ok: false, blocker: "no_display" });
    if (prev === undefined) delete process.env.HANSONHUB_HEADLESS; else process.env.HANSONHUB_HEADLESS = prev;
  });
});

describe("one bounded promotion with continuity", () => {
  it("promotes once under default Ask preset, coalesces concurrent callers, emits visibility notices, maps old->new tab, and blocks a loop", async () => {
    await withDisplay(async () => {
      const stages: VisibilityNoticeStage[] = [];
      const h = makeHost({ emitVisibilityNotice: (_profileId: string, stage: VisibilityNoticeStage) => stages.push(stage) }, { system: "ask" });
      const [a, b] = await Promise.all([
        runtimeAutoPromoteVisible(h.host, "c1", "main", ctx),
        runtimeAutoPromoteVisible(h.host, "c1", "main", ctx),
      ]);
      expect(a.tab).toBe(b.tab);
      expect(a.tabIdMap).toEqual({ tab_old: "tab_new" });
      expect(h.calls.stop).toBe(1);
      expect(h.calls.launch).toEqual([{ headless: false }]);
      expect(stages).toEqual(["opening", "ready"]);
      h.setHeadless(true); // simulate idle step-down back to background
      const again = await runtimeAutoPromoteVisible(h.host, "c1", "main", ctx);
      expect(again).toMatchObject({ tab: null, blocker: "cooldown" });
      expect(h.calls.stop).toBe(1);
    });
  });
  it("refuses promotion and emits no notice when systemManagement is block", async () => {
    await withDisplay(async () => {
      const stages: VisibilityNoticeStage[] = [];
      const h = makeHost({ emitVisibilityNotice: (_profileId: string, stage: VisibilityNoticeStage) => stages.push(stage) }, { system: "block" });
      const out = await runtimeAutoPromoteVisible(h.host, "c1", "main", ctx);
      expect(out).toEqual({ tab: null, blocker: "system_management_blocked" });
      expect(h.calls.stop).toBe(0);
      expect(stages).toEqual([]);
    });
  });
  it("restores background mode with an explicit reason when the visible launch fails, without retry loops", async () => {
    await withDisplay(async () => {
      const launches: boolean[] = [];
      let headless = true;
      const h = makeHost({
        launcher: { getAttachedHandle: () => (launches.length === 0 || launches.at(-1) ? { state: { headless }, context: { pages: () => [] }, startupPage: undefined } : null) },
        launchProfile: async (_id: string, o?: { headless?: boolean }) => {
          launches.push(Boolean(o?.headless));
          if (!o?.headless) throw new Error("display vanished");
          headless = true;
          return { headless: true };
        },
      });
      await expect(runtimeAutoPromoteVisible(h.host, "c1", "main", ctx)).rejects.toMatchObject({ details: { reasonCode: "VISIBILITY_RESTART_FAILED" } });
      expect(launches).toEqual([false, true]);
      const retry = await runtimeAutoPromoteVisible(h.host, "c1", "main", ctx);
      expect(retry.tab).toBeNull();
      expect(launches).toEqual([false, true]);
    });
  });
});

describe("visibilityRecovery contract", () => {
  it("reports eligibility, blocker and approval for a headless profile", async () => {
    await withDisplay(async () => {
      const ok = await buildVisibilityRecovery(makeHost().host, "c1", "main", { category: "browser_rejected", origin: ctx.origin, tab: { tabId: "tab_old" } });
      expect(ok).toMatchObject({ category: "browser_rejected", mode: "headless", runInBackground: "auto", eligible: true, transition: "available", nextAction: "restart_headed" });
      const on = await buildVisibilityRecovery(makeHost({}, { bg: "on" }).host, "c1", "main", { category: "browser_rejected", origin: ctx.origin });
      expect(on).toMatchObject({ eligible: false, nextAction: "operator_handoff", blocker: "run_in_background_on" });
      const ask = await buildVisibilityRecovery(makeHost({}, { system: "ask" }).host, "c1", "main", { category: "human_verification", origin: ctx.origin });
      expect(ask).toMatchObject({ eligible: true, approvalNeeded: false, nextAction: "restart_headed" });
      const blocked = await buildVisibilityRecovery(makeHost({}, { system: "block" }).host, "c1", "main", { category: "human_verification", origin: ctx.origin });
      expect(blocked).toMatchObject({ eligible: false, approvalNeeded: false, blocker: "system_management_blocked" });
    });
  });
  it("never offers a mode change for 429, OTP, passkey or account mismatch", async () => {
    const host = makeHost().host;
    for (const category of ["rate_limited", "otp_required", "passkey_required", "account_mismatch"] as const) {
      const vr = await buildVisibilityRecovery(host, "c1", "main", { category, origin: ctx.origin });
      expect(vr.eligible).toBe(false);
      expect(["wait_or_official_api", "operator_complete"]).toContain(vr.nextAction);
    }
  });
  it("contains no URL, text or secret-bearing fields", async () => {
    const vr = await buildVisibilityRecovery(makeHost().host, "c1", "main", { category: "browser_rejected", origin: "https://app.example.com/secret?token=1" });
    expect(JSON.stringify(vr)).not.toMatch(/token|secret|https?:/);
  });
  it("leads MCP guidance with visibilityRecovery and never suggests credential retries", () => {
    const vr: VisibilityRecovery = { category: "browser_rejected", mode: "headless", runInBackground: "on", eligible: false, approvalNeeded: false, transition: "available", nextAction: "operator_handoff", blocker: "run_in_background_on" };
    const led = leadWithVisibilityRecovery({ visibilityRecovery: vr, recommended_next_steps: ["list_vault_accounts then sign_in"] });
    expect(led.recommended_next_steps?.[0]).toContain("Run in background is On");
    expect(led.recommended_next_steps?.[0]).toContain("Do not resubmit credentials");
    expect(led.recommended_next_steps?.at(-1)).toBe("list_vault_accounts then sign_in");
    expect(visibilityRecoverySteps({ ...vr, category: "rate_limited", nextAction: "wait_or_official_api" })[0]).toContain("official API");
    expect(visibilityRecoverySteps({ ...vr, category: "passkey_required", mode: "headed", nextAction: "operator_complete" })[0]).toContain("stays visible");
    const opened = visibilityRecoverySteps({ ...vr, mode: "headed", nextAction: "visible_browser_opened", refsInvalidated: true, tabIdMap: { a: "b" }, resume: "restart_from_entry" })[0];
    expect(opened).toContain("not replayed");
    expect(opened).toContain("tabIdMap");
  });
});

describe("headed retry never replays rejected credentials or IdP URLs", () => {
  const binding = { origin: "https://app.example.com", loginUrl: undefined, descriptor: { account_handle: "h" } };
  const base = (rejected: Record<string, unknown>, navigated: string[]) => {
    const tab = { tabId: "tab_new", page: { isClosed: () => false, url: () => "about:blank", evaluate: async () => false } };
    const host = {
      autoPromoteVisible: async () => ({ tab, tabIdMap: { tab_old: "tab_new" } }),
      tryAutoHeadedFallback: async () => tab,
      signInBreaker: { reset: () => {} },
      policy: { normalizeOrigin: () => null, evaluateNavigation: () => ({ allowed: true }) },
    };
    navigated.length = 0;
    return retrySignInInHeadedMode({
      host: host as never, clientId: "c1", safeId: "main", origin: "https://app.example.com",
      initialSignInUrl: "https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=y",
      matchedBinding: binding as never, takeoverUrl: "https://hub/takeover", canSurfaceMfaOrigin: () => true,
      rejected: { status: "blocked", challenge_id: null, origin: "https://app.example.com", summary: "", next_action: "", takeover_url: "", headless_rejected: true, ...rejected },
    });
  };
  it("stops after promotion when credentials were already submitted", async () => {
    const out = await base({ credentials_submitted: true }, []);
    expect(out.tab).not.toBeNull();
    expect(out.tab && out.result).toMatchObject({ status: "blocked", credentials_submitted: true });
  });
  it("does not replay an ephemeral IdP URL when nothing was submitted", async () => {
    const out = await base({}, []);
    expect(out.tab && out.result.summary).toContain("not replayed");
    expect(out.tab && out.result.status).toBe("blocked");
  });
});

describe("truthful sign-in outcome", () => {
  const host = (observed: string | null) => ({
    classifyVisibility: async () => observed,
    visibilityRecovery: async (_c: string, _p: string, input: { category: string }) => ({ category: input.category }),
  });
  const page = {} as never;
  const tab = { tabId: "tab_1" } as never;
  const signedIn = { status: "signed_in", challenge_id: null, origin: "https://app.example.com", summary: "Sign-in form cleared", next_action: "", takeover_url: "" } as const;
  it("leaves a genuine success untouched", async () => {
    expect(await finalizeSignInOutcome(host(null) as never, "c1", "main", { ...signedIn }, { page, tab })).toEqual({ ...signedIn });
  });
  it("downgrades apparent success when the destination rejects the browser or the account differs", async () => {
    const rejected = await finalizeSignInOutcome(host("browser_rejected") as never, "c1", "main", { ...signedIn }, { page, tab });
    expect(rejected).toMatchObject({ status: "blocked", visibilityRecovery: { category: "browser_rejected" } });
    const mismatch = await finalizeSignInOutcome(host(null) as never, "c1", "main", { ...signedIn, identity_observation: "mismatch" }, { page, tab });
    expect(mismatch).toMatchObject({ status: "blocked", visibilityRecovery: { category: "account_mismatch" } });
  });
  it("classifies OTP and CAPTCHA blockers without changing their status", async () => {
    const otp = await finalizeSignInOutcome(host(null) as never, "c1", "main", { ...signedIn, status: "otp_required" }, { page, tab });
    expect(otp).toMatchObject({ status: "otp_required", visibilityRecovery: { category: "otp_required" } });
    const captcha = await finalizeSignInOutcome(host(null) as never, "c1", "main", { ...signedIn, status: "captcha_required" }, { page, tab });
    expect(captcha).toMatchObject({ status: "captcha_required", visibilityRecovery: { category: "human_verification" } });
  });
});

describe("non-sign_in account mismatch observation and Portal visibility notices", () => {
  it("attaches non-blocking account_mismatch when expectedAccount differs and stays clean when it matches", async () => {
    const stages: VisibilityNoticeStage[] = [];
    const runtimeCtx = {
      classifyVisibility: async () => null,
      emitVisibilityNotice: (_profileId: string, stage: VisibilityNoticeStage) => stages.push(stage),
      visibilityRecovery: async (_c: string, _p: string, input: { category: string }) => ({
        category: input.category,
        mode: "headless",
        runInBackground: "auto",
        eligible: false,
        approvalNeeded: false,
        transition: "none",
        nextAction: "operator_complete",
      }),
    };
    const makePage = (observed: "match" | "mismatch" | "unknown") => ({
      isClosed: () => false,
      evaluate: async () => observed,
    });
    const base: { authStatus: string; text: string; visibilityRecovery?: VisibilityRecovery } = { authStatus: "authenticated", text: "dashboard" };
    const mismatched = await attachVisibilityRecovery(runtimeCtx as never, "c1", "main", { ...base }, {
      page: makePage("mismatch") as never,
      origin: "https://app.example.com",
      tab: { tabId: "tab_1" },
      expectedAccount: "alice@example.com",
    });
    expect(mismatched.text).toBe("dashboard");
    expect(mismatched.visibilityRecovery).toMatchObject({ category: "account_mismatch", nextAction: "operator_complete" });
    expect(JSON.stringify(mismatched.visibilityRecovery)).not.toContain("alice@example.com");

    const matched = await attachVisibilityRecovery(runtimeCtx as never, "c1", "main", { ...base }, {
      page: makePage("match") as never,
      origin: "https://app.example.com",
      tab: { tabId: "tab_1" },
      expectedAccount: "alice@example.com",
    });
    expect(matched.visibilityRecovery).toBeUndefined();

    const holdCtx = { ...runtimeCtx, classifyVisibility: async () => "passkey_required" as const };
    await attachVisibilityRecovery(holdCtx as never, "c1", "main", { ...base }, {
      page: makePage("unknown") as never,
      origin: "https://app.example.com",
      tab: { tabId: "tab_2" },
      promotion: { tab: { tabId: "tab_2" } as never },
    });
    expect(stages).toEqual(["human_check"]);
  });

  it("formats bounded non-secret visibility toast notices and selects only unseen newest entries", () => {
    const opening = formatVisibilityNoticeMessage("Work https://secret.example.com/tok?x=1", "opening");
    expect(opening).toBe("Work: Opening visible browser");
    expect(opening).not.toMatch(/https?:|secret|tok/);
    expect(formatVisibilityNoticeMessage("Work", "ready")).toBe("Work: Visible browser ready");
    expect(formatVisibilityNoticeMessage("Work", "human_check")).toBe("Work: Passkey or human check needed");

    const notices = [
      { id: "n1", profileId: "work", profileLabel: "Work", stage: "opening" as const, message: opening, createdAt: "2027-01-01T00:00:01.000Z" },
      { id: "n2", profileId: "work", profileLabel: "Work", stage: "human_check" as const, message: "Work: Passkey or human check needed https://hidden.test/a", createdAt: "2027-01-01T00:00:03.000Z" },
    ];
    expect(pickLatestVisibilityNotice(notices, new Set(["n1"]))).toEqual({
      id: "n2",
      message: "Work: Passkey or human check needed",
      stage: "human_check",
    });
    expect(pickLatestVisibilityNotice(notices, new Set(["n1", "n2"]))).toBeNull();
  });
});
