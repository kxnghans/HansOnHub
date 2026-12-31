import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BrowserContext, Page, Route } from "playwright-core";
import {
  ContextPolicyCoordinator,
  DEFAULT_PACE_MIN_INTERVAL_MS,
  InteractionPacer,
  PagePolicyInterceptor,
  PlaywrightBrowserRuntime,
  resolvePaceMinIntervalMs,
} from "../../../src/browser";
import {
  HansonError,
  parseCanonicalOrigin,
  type InteractActionType,
  type InteractMode,
  type IPolicyEvaluator,
  type NetworkResourceType,
  type PolicyDecision,
} from "../../../src/contracts";

interface OriginGrant {
  readAllowed: boolean;
  interactMode: InteractMode;
}

/**
 * Minimal in-memory `IPolicyEvaluator` for testing browser opener tracking and pacing
 * without coupling to `src/core/`.
 */
class MockPolicyEvaluator implements IPolicyEvaluator {
  private readonly grants = new Map<string, OriginGrant>();

  public grant(
    clientId: string,
    profileId: string,
    origin: string,
    options: Partial<OriginGrant> = {}
  ): void {
    const canonical = parseCanonicalOrigin(origin);
    this.grants.set(`${clientId}:${profileId}:${canonical}`, {
      readAllowed: options.readAllowed ?? true,
      interactMode: options.interactMode ?? "deny",
    });
  }

  public normalizeOrigin(urlOrOrigin: string): string | null {
    try {
      return parseCanonicalOrigin(urlOrOrigin);
    } catch {
      return null;
    }
  }

  public hashActionTarget(
    actionType: InteractActionType,
    selector: string,
    value?: string,
    key?: string
  ): string {
    return crypto
      .createHash("sha256")
      .update(JSON.stringify({ actionType, selector, value: value ?? "", key: key ?? "" }))
      .digest("hex");
  }

  public evaluateNavigation(clientId: string, profileId: string, targetUrl: string): PolicyDecision {
    const origin = this.normalizeOrigin(targetUrl);
    if (!origin) {
      return {
        allowed: false,
        requiresApproval: false,
        reasonCode: "INVALID_ORIGIN",
        policyId: null,
        origin: null,
      };
    }

    const grant = this.grants.get(`${clientId}:${profileId}:${origin}`);
    if (!grant || !grant.readAllowed) {
      return {
        allowed: false,
        requiresApproval: false,
        reasonCode: "ORIGIN_NOT_GRANTED",
        policyId: null,
        origin,
      };
    }

    return {
      allowed: true,
      requiresApproval: false,
      reasonCode: "POLICY_ALLOW",
      policyId: "mock-policy",
      origin,
    };
  }

  public evaluateNetworkRequest(
    clientId: string,
    profileId: string,
    requestUrl: string,
    _resourceType: NetworkResourceType
  ): PolicyDecision {
    return this.evaluateNavigation(clientId, profileId, requestUrl);
  }

  public evaluateInteraction(params: {
    clientId: string;
    profileId: string;
    currentUrl: string;
    actionType: InteractActionType;
    targetHash: string;
    approvalId?: string;
  }): PolicyDecision {
    const nav = this.evaluateNavigation(params.clientId, params.profileId, params.currentUrl);
    if (!nav.allowed || !nav.origin) {
      return nav;
    }

    const grant = this.grants.get(`${params.clientId}:${params.profileId}:${nav.origin}`);
    if (!grant || grant.interactMode === "deny") {
      return {
        allowed: false,
        requiresApproval: false,
        reasonCode: "INTERACTION_DENIED",
        policyId: "mock-policy",
        origin: nav.origin,
      };
    }

    if (grant.interactMode === "allow") {
      return {
        allowed: true,
        requiresApproval: false,
        reasonCode: "INTERACTION_ALLOWED",
        policyId: "mock-policy",
        origin: nav.origin,
      };
    }

    return {
      allowed: false,
      requiresApproval: true,
      reasonCode: "APPROVAL_REQUIRED",
      policyId: "mock-policy",
      origin: nav.origin,
    };
  }
}

async function removeDirWithRetry(dir: string): Promise<void> {
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      await Bun.sleep(150);
    }
  }
}

describe("InteractionPacer unit invariants", () => {
  test("enforces min interval on same (profileId, origin) without delaying other origins or profiles", async () => {
    let clockMs = 1_000;
    const sleeps: number[] = [];
    const pacer = new InteractionPacer({
      minIntervalMs: 350,
      now: () => clockMs,
      sleep: async (ms) => {
        sleeps.push(ms);
        clockMs += ms;
      },
    });

    // First write on origin A does not wait.
    expect(await pacer.pace("prof-1", "https://a.example")).toBe(0);

    // Rapid second write 100ms later waits the remaining 250ms.
    clockMs += 100;
    expect(await pacer.pace("prof-1", "https://a.example")).toBe(250);
    expect(sleeps).toEqual([250]);

    // Different origin on the same profile does not wait.
    expect(await pacer.pace("prof-1", "https://b.example")).toBe(0);

    // Same origin on a different profile does not wait.
    expect(await pacer.pace("prof-2", "https://a.example")).toBe(0);

    // After the full interval elapses, no sleep is needed.
    clockMs += 400;
    expect(await pacer.pace("prof-1", "https://a.example")).toBe(0);
    expect(sleeps).toEqual([250]);

    // Clearing prof-1 resets only prof-1, leaving prof-2 intact.
    pacer.clear("prof-1");
    expect(await pacer.pace("prof-1", "https://a.example")).toBe(0);
    expect(await pacer.pace("prof-2", "https://a.example")).toBe(0);
  });

  test("respects 0 disable and parses HANSONHUB_PACE_MS safely", async () => {
    const sleeps: number[] = [];
    const disabled = new InteractionPacer({
      minIntervalMs: 0,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });

    expect(await disabled.pace("prof-1", "https://a.example")).toBe(0);
    expect(await disabled.pace("prof-1", "https://a.example")).toBe(0);
    expect(sleeps).toEqual([]);

    expect(resolvePaceMinIntervalMs({})).toBe(DEFAULT_PACE_MIN_INTERVAL_MS);
    expect(resolvePaceMinIntervalMs({ HANSONHUB_PACE_MS: "0" })).toBe(0);
    expect(resolvePaceMinIntervalMs({ HANSONHUB_PACE_MS: "600" })).toBe(600);
    expect(resolvePaceMinIntervalMs({ HANSONHUB_PACE_MS: "-10" })).toBe(
      DEFAULT_PACE_MIN_INTERVAL_MS
    );
    expect(resolvePaceMinIntervalMs({ HANSONHUB_PACE_MS: "999999" })).toBe(
      DEFAULT_PACE_MIN_INTERVAL_MS
    );
    expect(resolvePaceMinIntervalMs({ HANSONHUB_PACE_MS: "not-a-number" })).toBe(
      DEFAULT_PACE_MIN_INTERVAL_MS
    );
  });

  test("serializes concurrent callers on the same (profileId, origin)", async () => {
    let clockMs = 5_000;
    const sleeps: number[] = [];
    const pacer = new InteractionPacer({
      minIntervalMs: 200,
      now: () => clockMs,
      sleep: async (ms) => {
        sleeps.push(ms);
        await Promise.resolve();
        clockMs += ms;
      },
    });

    const [first, second, third] = await Promise.all([
      pacer.pace("prof-1", "https://same.example"),
      pacer.pace("prof-1", "https://same.example"),
      pacer.pace("prof-1", "https://same.example"),
    ]);

    expect(first).toBe(0);
    expect(second).toBe(200);
    expect(third).toBe(200);
    expect(sleeps).toEqual([200, 200]);
  });
});

describe("ContextPolicyCoordinator mock context fallback", () => {
  test("policy permission alone cannot expose a popup while Fetch guards are attaching", async () => {
    let arm!: () => void;
    const gate = new Promise<void>(resolve => { arm = resolve; });
    const session = Object.assign(new EventEmitter(), {
      send: async (name: string) => name === "Fetch.enable" ? gate : null, detach: async () => {},
    });
    const context = { newCDPSession: async () => session, pages: () => [] } as unknown as BrowserContext;
    const policy = new MockPolicyEvaluator();
    policy.grant("client", "work", "https://example.test");
    const page = Object.assign(new EventEmitter(), { isClosed: () => false }) as unknown as Page;
    const popup = Object.assign(new EventEmitter(), {
      isClosed: () => false, url: () => "https://example.test/oauth", addInitScript: async () => {},
      routeWebSocket: async () => {}, evaluate: async () => false,
    }) as unknown as Page;
    const owner = new PagePolicyInterceptor({ page, context, policy, clientId: "client", profileId: "work",
      coordinator: new ContextPolicyCoordinator(context, policy) });
    Object.assign(owner, { attached: true });
    const pending = owner.enforcePopupPage(popup);
    expect(owner.ownsPopupPage(popup)).toBe(true);
    expect(owner.getAllowedPopups()).toEqual([]);
    arm();
    await pending;
    expect(owner.getAllowedPopups()).toEqual([popup]);
    await owner.detach();
  });

  test("popup setup releases its session and frame owner on failure or close during discovery", async () => {
    for (const duringLookup of [true, false]) {
      let closed = false;
      let detached = 0;
      let removed = 0;
      const popup = Object.assign(new EventEmitter(), {
        isClosed: () => closed, url: () => "about:blank",
        close: async () => { closed = true; popup.emit("close"); },
      });
      const session = Object.assign(new EventEmitter(), {
        detach: async () => { detached++; },
        send: async (name: string) => {
          if (name === "Target.getTargetInfo") {
            if (duringLookup) await popup.close();
            return { targetInfo: { targetId: "target" } };
          }
          if (name === "Page.getFrameTree") return { frameTree: { frame: { id: "frame" } } };
          if (name === "Fetch.enable") throw Error("interrupted");
        },
      });
      const context = { pages: () => [], newCDPSession: async () => session } as unknown as BrowserContext;
      const policy = new MockPolicyEvaluator();
      const coordinator = new ContextPolicyCoordinator(context, policy);
      const page = Object.assign(new EventEmitter(), { isClosed: () => false }) as unknown as Page;
      const owner = new PagePolicyInterceptor({ profileId: "work", clientId: "client", page, context,
        policy, coordinator, onPopupClosed: () => { removed++; } });
      Object.assign(owner, { attached: true });
      const child = popup as unknown as Page;
      coordinator.registerPopupOwner(child, owner);
      await owner.enforcePopupPage(child);
      expect(closed).toBe(true);
      expect(detached).toBe(1);
      expect(removed).toBe(duringLookup ? 0 : 1);
      expect(popup.listenerCount("download")).toBe(0);
      expect((coordinator as unknown as { ownedFrameOwners: Map<string, unknown> }).ownedFrameOwners.size).toBe(0);
      await owner.detach();
      expect(detached).toBe(1);
    }
  });

  test("falls back safely to fail-closed enforcement when context.browser() is null", async () => {
    let installedRoute: ((route: Route) => Promise<void>) | null = null;
    const fakeContext = {
      pages: () => [],
      browser: () => null,
      route: async (_pattern: string, handler: (route: Route) => Promise<void>) => {
        installedRoute = handler;
      },
      unroute: async () => {},
      on: () => fakeContext,
      off: () => fakeContext,
    } as unknown as BrowserContext;

    const policy = new MockPolicyEvaluator();
    const coordinator = new ContextPolicyCoordinator(fakeContext, policy);
    await coordinator.ensureInstalled();
    expect(installedRoute).toBeNull();

    // Register one active strict-mode owned agent page so unattributed routes fail closed without CDP.
    const ownedPage = {
      url: () => "https://allowed.example/",
      isClosed: () => false,
    } as unknown as Page;
    const ownerInterceptor = new PagePolicyInterceptor({
      profileId: "mock-prof",
      clientId: "mock-client",
      page: ownedPage,
      context: fakeContext,
      policy,
      coordinator,
    });
    coordinator.registerOwnedPage(ownedPage, ownerInterceptor);
    await coordinator.syncContextRoute();
    expect(installedRoute).not.toBeNull();

    let aborted = false;
    let continued = false;
    let closed = false;
    const unknownPage = {
      url: () => "https://blocked.example/",
      isClosed: () => closed,
      opener: async () => null,
      close: async () => {
        closed = true;
      },
    } as unknown as Page;

    const fakeRoute = {
      request: () => ({
        url: () => "https://blocked.example/secret",
        resourceType: () => "document",
        headers: () => ({}),
        frame: () => ({
          parentFrame: () => null,
          page: () => unknownPage,
        }),
      }),
      abort: async () => {
        aborted = true;
      },
      continue: async () => {
        continued = true;
      },
    } as unknown as Route;

    await installedRoute!(fakeRoute);
    expect(aborted).toBe(true);
    expect(continued).toBe(false);
    expect(closed).toBe(true);

    await coordinator.uninstall();
  });
});

let siteA: ReturnType<typeof Bun.serve>;
let siteB: ReturnType<typeof Bun.serve>;
let originA = "";
let originB = "";
const siteBHits: Array<{ method: string; path: string }> = [];
let siteAClicks = 0;

async function waitUntil(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await Bun.sleep(10);
  }
  throw new Error("Timed out waiting for condition");
}

const SHARED_PROFILE_ID = "shared-opener-pacing-prof";
let sharedPolicy: MockPolicyEvaluator | null = null;
let sharedRuntime: PlaywrightBrowserRuntime | null = null;
let activePacerDelegate: InteractionPacer = new InteractionPacer({ minIntervalMs: 0 });
const delegatingPacer = new InteractionPacer({ minIntervalMs: 0 });
delegatingPacer.pace = (profileId, origin) => activePacerDelegate.pace(profileId, origin);
delegatingPacer.clear = (profileId) => activePacerDelegate.clear(profileId);

async function ensureSharedRuntime(): Promise<{
  profileId: string;
  policy: MockPolicyEvaluator;
  runtime: PlaywrightBrowserRuntime;
}> {
  if (!sharedRuntime || !sharedPolicy) {
    const homeDir = createTestHomeDir();
    sharedPolicy = new MockPolicyEvaluator();
    sharedRuntime = new PlaywrightBrowserRuntime({
      homeDir,
      policy: sharedPolicy,
      pacer: delegatingPacer,
    });
  }
  const status = await sharedRuntime.getProfileRuntimeStatus(SHARED_PROFILE_ID);
  if (!status.running) {
    await sharedRuntime.launchProfile(SHARED_PROFILE_ID, { headless: true });
  }
  return {
    profileId: SHARED_PROFILE_ID,
    policy: sharedPolicy,
    runtime: sharedRuntime,
  };
}

const tempHomeDirs: string[] = [];

function createTestHomeDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-opener-pacing-test-"));
  tempHomeDirs.push(dir);
  return dir;
}

let prevAllowLoopback: string | undefined;

beforeAll(() => {
  prevAllowLoopback = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
  process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = "1";
  siteB = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      siteBHits.push({ method: req.method, path: url.pathname });
      return new Response(
        `<!doctype html><html><head><title>Site B</title></head><body><h1>Site B Manual Destination</h1><p>${url.pathname}</p></body></html>`,
        { headers: { "content-type": "text/html; charset=utf-8" } }
      );
    },
  });
  originB = `http://127.0.0.1:${siteB.port}`;

  siteA = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/click-hit" && req.method === "POST") {
        siteAClicks += 1;
        return new Response("ok");
      }
      if (url.pathname === "/popup-host") {
        return new Response(
          `<!doctype html><html><head><title>Site A Host</title></head><body>
            <a id="noopener-link" href="${originB}/from-noopener" target="_blank" rel="noopener">Open Noopener Link</a>
            <a id="noreferrer-link" href="${originB}/from-noreferrer" target="_blank" rel="noopener noreferrer">Open Noreferrer Link</a>
            <button id="win-open-btn" type="button" onclick="window.open('${originB}/from-window-open', '_blank')">Open Popup</button>
            <button id="pace-btn" type="button" onclick="fetch('/click-hit',{method:'POST'})">Click Action</button>
          </body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }
      return new Response(
        `<!doctype html><html><head><title>Site A</title></head><body><h1>Site A</h1></body></html>`,
        { headers: { "content-type": "text/html; charset=utf-8" } }
      );
    },
  });
  originA = `http://127.0.0.1:${siteA.port}`;
});

afterEach(async () => {
  siteBHits.length = 0;
  siteAClicks = 0;
  activePacerDelegate = new InteractionPacer({ minIntervalMs: 0 });
});

afterAll(async () => {
  if (sharedRuntime) {
    await sharedRuntime.stopProfileBrowser(SHARED_PROFILE_ID).catch(() => {});
    await sharedRuntime.detachAll().catch(() => {});
    sharedRuntime = null;
    sharedPolicy = null;
  }
  if (prevAllowLoopback === undefined) {
    delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
  } else {
    process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = prevAllowLoopback;
  }
  siteA.stop(true);
  siteB.stop(true);

  while (tempHomeDirs.length > 0) {
    const dir = tempHomeDirs.pop();
    if (dir) {
      await removeDirWithRetry(dir);
    }
  }
});

describe("CDP opener tracking and runtime interaction pacing (real Chromium)", () => {
  test(
    "preserves manually opened operator tabs on ungranted origins while blocking rel=noopener agent popups with zero Site B hits",
    async () => {
      const { profileId, policy, runtime } = await ensureSharedRuntime();
      const clientId = "agent-client";
      policy.grant(clientId, profileId, originA, { readAllowed: true, interactMode: "allow" });

      await runtime.navigate(clientId, profileId, `${originA}/popup-host`);

      const agentTab = runtime.getClientTabManager().getExistingTab(profileId, clientId);
      expect(agentTab).not.toBeNull();
      const context = agentTab!.page.context();

      // (a) Simulate the human operator opening a new manual tab while the agent tab is active
      //     and navigating freely to Site B (which is NOT granted to the agent).
      const manualTab = await context.newPage();
      try {
        await manualTab.goto(`${originB}/manual-signin`, { waitUntil: "domcontentloaded" });
        expect(manualTab.isClosed()).toBe(false);
        expect(manualTab.url()).toBe(`${originB}/manual-signin`);
        const manualText = await manualTab.locator("body").innerText();
        expect(manualText).toContain("Site B Manual Destination");
        expect(siteBHits.some((hit) => hit.path === "/manual-signin")).toBe(true);

        // Reset Site B hit counter before testing agent-spawned popups.
        siteBHits.length = 0;

        const waitForPopupClosed = async (maxCount: number, timeoutMs = 2_000): Promise<void> => {
          await Bun.sleep(100);
          const deadline = Date.now() + timeoutMs;
          while (context.pages().length > maxCount && Date.now() < deadline) {
            await Bun.sleep(25);
          }
        };

        // (b) Clicking a `target="_blank" rel="noopener"` link inside the agent tab must block
        //     with 0 Site B hits and close the spawned popup while preserving the manual tab.
        const pagesBeforeNoopener = context.pages().length;
        await runtime.interact(clientId, profileId, {
          type: "click",
          selector: "#noopener-link",
        });
        await waitForPopupClosed(pagesBeforeNoopener);
        expect(siteBHits).toHaveLength(0);
        expect(manualTab.isClosed()).toBe(false);
        expect(context.pages().length).toBeLessThanOrEqual(pagesBeforeNoopener);

        // Even `rel="noopener noreferrer"` (no DOM opener AND no Referer header) is caught via
        // Chromium CDP openerId/openerFrameId and blocked with 0 Site B hits.
        await runtime.interact(clientId, profileId, {
          type: "click",
          selector: "#noreferrer-link",
        });
        await waitForPopupClosed(pagesBeforeNoopener);
        expect(siteBHits).toHaveLength(0);
        expect(manualTab.isClosed()).toBe(false);
        expect(context.pages().length).toBeLessThanOrEqual(pagesBeforeNoopener);

        // Standard `window.open` to Site B is also blocked with 0 Site B hits.
        await runtime.interact(clientId, profileId, {
          type: "click",
          selector: "#win-open-btn",
        });
        await waitForPopupClosed(pagesBeforeNoopener);
        expect(siteBHits).toHaveLength(0);
        expect(manualTab.isClosed()).toBe(false);
        expect(context.pages().length).toBeLessThanOrEqual(pagesBeforeNoopener);

        // Confirm the manual operator tab remains completely unrestricted afterward.
        await manualTab.goto(`${originB}/manual-after-blocks`, { waitUntil: "domcontentloaded" });
        expect(manualTab.isClosed()).toBe(false);
        expect(siteBHits.some((hit) => hit.path === "/manual-after-blocks")).toBe(true);
      } finally {
        await manualTab.close().catch(() => {});
      }
    },
    30_000
  );

  test(
    "paces allowed back-to-back writes, skips pacing on denied or approval_required calls, and clears on stopProfileBrowser",
    async () => {
      const { profileId, policy, runtime } = await ensureSharedRuntime();
      const allowClient = "allow-client";
      const denyClient = "deny-client";
      const approveClient = "approve-client";

      policy.grant(allowClient, profileId, originA, { readAllowed: true, interactMode: "allow" });
      policy.grant(denyClient, profileId, originA, { readAllowed: true, interactMode: "deny" });
      policy.grant(approveClient, profileId, originA, {
        readAllowed: true,
        interactMode: "approve",
      });

      const paceCalls: Array<{ profileId: string; origin: string; waitedMs: number }> = [];
      let fakeNow = 10_000;
      const pacer = new InteractionPacer({
        minIntervalMs: 300,
        now: () => fakeNow,
        sleep: async (ms) => {
          fakeNow += ms;
        },
      });
      const originalPace = pacer.pace.bind(pacer);
      pacer.pace = async (profId: string, origin: string): Promise<number> => {
        const waitedMs = await originalPace(profId, origin);
        paceCalls.push({ profileId: profId, origin, waitedMs });
        return waitedMs;
      };
      activePacerDelegate = pacer;

      await runtime.navigate(denyClient, profileId, `${originA}/popup-host`);
      await runtime.navigate(approveClient, profileId, `${originA}/popup-host`);
      await runtime.navigate(allowClient, profileId, `${originA}/popup-host`);

      // Denied write must NOT invoke the pacer.
      let denyErr: unknown = null;
      try {
        await runtime.interact(denyClient, profileId, { type: "click", selector: "#pace-btn" });
      } catch (err) {
        denyErr = err;
      }
      expect(denyErr).toBeInstanceOf(HansonError);
      expect((denyErr as HansonError).code).toBe("FORBIDDEN");
      expect(paceCalls).toHaveLength(0);

      // Approval-required write must NOT invoke the pacer.
      let approvalErr: unknown = null;
      try {
        await runtime.interact(approveClient, profileId, { type: "click", selector: "#pace-btn" });
      } catch (err) {
        approvalErr = err;
      }
      expect(approvalErr).toBeInstanceOf(HansonError);
      expect((approvalErr as HansonError).code).toBe("APPROVAL_REQUIRED");
      expect(paceCalls).toHaveLength(0);

      // Back-to-back allowed writes invoke the pacer and enforce minIntervalMs on the second call.
      await runtime.interact(allowClient, profileId, { type: "click", selector: "#pace-btn" });
      fakeNow += 50;
      await runtime.interact(allowClient, profileId, { type: "click", selector: "#pace-btn" });
      await waitUntil(() => siteAClicks === 2);

      expect(siteAClicks).toBe(2);
      expect(paceCalls).toEqual([
        { profileId, origin: originA, waitedMs: 0 },
        { profileId, origin: originA, waitedMs: 250 },
      ]);

      // Stopping the profile browser clears pacer state for that profile.
      await runtime.stopProfileBrowser(profileId);
      expect(await originalPace(profileId, originA)).toBe(0);
    },
    30_000
  );
});
