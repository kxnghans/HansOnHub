import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, type Download } from "playwright-core";
import {
  isProcessAlive,
  PlaywrightBrowserRuntime,
  probeCdpEndpoint,
} from "../../../src/browser";
import {
  HansonError,
  parseCanonicalOrigin,
  type InteractActionType,
  type InteractMode,
  type IPolicyEvaluator,
  type IStateStore,
  type NetworkResourceType,
  type PolicyDecision,
  type WriteApprovalRecord,
} from "../../../src/contracts";

interface OriginGrant {
  readAllowed: boolean;
  interactMode: InteractMode;
}

/**
 * Minimal in-memory `IPolicyEvaluator` used by unit tests to exercise
 * strict default-deny enforcement without depending on `src/core/`.
 */
class MockPolicyEvaluator implements IPolicyEvaluator {
  private readonly grants = new Map<string, OriginGrant>();
  private readonly approvedIds = new Set<string>();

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

  public clearGrants(): void {
    this.grants.clear();
    this.approvedIds.clear();
  }

  public approveId(approvalId: string): void {
    this.approvedIds.add(approvalId);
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

    if (params.approvalId && this.approvedIds.has(params.approvalId)) {
      this.approvedIds.delete(params.approvalId);
      return {
        allowed: true,
        requiresApproval: false,
        reasonCode: "APPROVAL_CONSUMED",
        policyId: "mock-policy",
        origin: nav.origin,
      };
    }

    if (params.approvalId) {
      return {
        allowed: false,
        requiresApproval: false,
        reasonCode: "APPROVAL_INVALID",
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

/**
 * Minimal approval-capable stub of `IStateStore` so `interact()` approval creation
 * can be verified in isolation without touching `src/core/`.
 */
function createApprovalStoreStub(): {
  store: IStateStore;
  approvals: WriteApprovalRecord[];
} {
  const approvals: WriteApprovalRecord[] = [];
  let seq = 0;

  const partial: Pick<IStateStore, "getProfile" | "listApprovals" | "createApproval"> = {
    getProfile: () => null,
    listApprovals: (filter) =>
      approvals.filter(
        (rec) =>
          (!filter?.status || rec.status === filter.status) &&
          (!filter?.clientId || rec.clientId === filter.clientId)
      ),
    createApproval: (params) => {
      seq += 1;
      const now = new Date();
      const record: WriteApprovalRecord = {
        id: `apr_mock_${seq}`,
        clientId: params.clientId,
        profileId: params.profileId,
        origin: params.origin,
        actionType: params.actionType,
        targetSummary: params.targetSummary,
        targetHash: params.targetHash,
        status: "pending",
        createdAt: now.toISOString(),
        expiresAt: new Date(now.getTime() + (params.ttlSeconds ?? 300) * 1000).toISOString(),
        decidedAt: null,
        consumedAt: null,
      };
      approvals.push(record);
      return record;
    },
  };

  return {
    store: partial as IStateStore,
    approvals,
  };
}

/**
 * Remove a temporary Chromium profile directory, retrying briefly on Windows
 * when OS file handles take a moment to release after browser shutdown.
 */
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

let siteA: ReturnType<typeof Bun.serve>;
let siteB: ReturnType<typeof Bun.serve>;
let originA = "";
let originB = "";
const siteBHits: Array<{ method: string; path: string }> = [];
let siteAClickCount = 0;
let siteBFrameWriteCount = 0;

const activeRuntimes: Array<{ runtime: PlaywrightBrowserRuntime; profileIds: string[] }> = [];
const tempHomeDirs: string[] = [];

// Shared Chromium stack across isolated-client browser enforcement tests.
const SHARED_RUNTIME_PROFILE = "shared-runtime-profile";
let sharedPolicy: MockPolicyEvaluator | null = null;
let sharedRuntime: PlaywrightBrowserRuntime | null = null;
let sharedApprovalStub: ReturnType<typeof createApprovalStoreStub> | null = null;

async function ensureSharedRuntime(): Promise<{
  profileId: string;
  policy: MockPolicyEvaluator;
  runtime: PlaywrightBrowserRuntime;
}> {
  if (!sharedRuntime || !sharedPolicy) {
    const homeDir = createTestHomeDir();
    sharedPolicy = new MockPolicyEvaluator();
    sharedApprovalStub = createApprovalStoreStub();
    sharedRuntime = new PlaywrightBrowserRuntime({
      homeDir,
      policy: sharedPolicy,
      store: sharedApprovalStub.store,
      paceMinIntervalMs: 0,
    });
    await sharedRuntime.launchProfile(SHARED_RUNTIME_PROFILE, { headless: true });
  }
  return {
    profileId: SHARED_RUNTIME_PROFILE,
    policy: sharedPolicy,
    runtime: sharedRuntime,
  };
}

function createTestHomeDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-browser-test-"));
  tempHomeDirs.push(dir);
  return dir;
}

function registerRuntime(
  runtime: PlaywrightBrowserRuntime,
  profileId: string
): PlaywrightBrowserRuntime {
  activeRuntimes.push({ runtime, profileIds: [profileId] });
  return runtime;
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
      if (url.pathname === "/frame-inner") {
        return new Response(
          `<!doctype html><html><head><title>Frame Inner</title></head><body><button id="inner-btn" type="button" onclick="fetch('/frame-hit',{method:'POST'})">Inner Write</button></body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }
      if (url.pathname === "/frame-hit" && req.method === "POST") {
        siteBFrameWriteCount += 1;
        return new Response("ok");
      }
      siteBHits.push({ method: req.method, path: url.pathname });
      return new Response(
        `<!doctype html><html><head><title>Site B Private</title></head><body><h1>Site B Secret Page</h1><p>Path: ${url.pathname}</p></body></html>`,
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
      const cookie = req.headers.get("cookie") ?? "";
      const hasSession = cookie.includes("demo_session=valid-token");

      if (url.pathname === "/set-cookie") {
        return new Response(
          "<!doctype html><html><head><title>Signed In</title></head><body><h1>Signed In</h1><p>Cookie issued.</p></body></html>",
          {
            headers: {
              "content-type": "text/html; charset=utf-8",
              "set-cookie": "demo_session=valid-token; HttpOnly; Path=/; SameSite=Lax",
            },
          }
        );
      }

      if (url.pathname === "/dashboard") {
        if (!hasSession) {
          return new Response(
            '<!doctype html><html><head><title>Sign In Required</title></head><body><form action="/login" method="post"><input type="password" name="pw" /></form></body></html>',
            { status: 401, headers: { "content-type": "text/html; charset=utf-8" } }
          );
        }
        return new Response(
          `<!doctype html><html><head><title>Portal Dashboard</title></head><body>
            <main>
              <h1>Vendor Portal Dashboard</h1>
              <p>Session Cookie Active — Export #4821 READY</p>
              <p>${"bounded-content-marker ".repeat(40)}</p>
              <input id="note-input" type="text" value="" />
              <button id="approve-btn" type="button" onclick="fetch('/action-hit',{method:'POST'}).then(()=>{document.getElementById('status-out').textContent='APPROVED';})">Approve Export</button>
              <span id="status-out">PENDING</span>
            </main>
          </body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }

      if (url.pathname === "/action-hit" && req.method === "POST") {
        siteAClickCount += 1;
        return new Response("ok");
      }

      if (url.pathname === "/oauth-start") {
        return new Response(null, { status: 302, headers: {
          location: "/oauth-return?state=" + encodeURIComponent(url.searchParams.get("state")!),
          "set-cookie": "oauth_fixture=yes; HttpOnly; SameSite=Lax; Path=/",
        } });
      }
      if (url.pathname === "/oauth-return") {
        return new Response(cookie.includes("oauth_fixture=yes") && url.searchParams.get("state") === "a+b&c"
          ? "State preserved" : "Missing state", { headers: { "content-type": "text/html" } });
      }

      if (url.pathname === "/302-to-b") {
        return new Response(null, {
          status: 302,
          headers: { location: `${originB}/from-302` },
        });
      }

      if (url.pathname === "/js-redirect-to-b") {
        return new Response(
          `<!doctype html><html><head><title>JS Redirect</title></head><body><script>window.location.href="${originB}/from-js";</script></body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }

      if (url.pathname === "/iframe-to-b") {
        return new Response(
          `<!doctype html><html><head><title>Iframe Host</title></head><body><h1>Iframe Test</h1><iframe src="${originB}/from-iframe"></iframe></body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }

      if (url.pathname === "/popup-to-b") {
        return new Response(
          `<!doctype html><html><head><title>Popup Host</title></head><body>
            <button id="open-popup-btn" onclick="window.open('${originB}/from-popup', '_blank')">Open Popup</button>
            <button id="open-redir-popup-btn" onclick="window.open('${originA}/302-to-b', '_blank')">Open Redirect Popup</button>
            <a id="open-link-btn" href="${originB}/from-link" target="_blank" rel="noopener">Open External Link</a>
          </body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }

      if (url.pathname === "/frame-host") {
        return new Response(
          `<!doctype html><html><head><title>Frame Host</title></head><body><h1>Frame Host</h1><iframe src="${originB}/frame-inner"></iframe></body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }

      if (url.pathname === "/redir-to-worker") {
        return new Response(null, { status: 302, headers: { location: `${originA}/worker-check` } });
      }

      if (url.pathname === "/worker-check") {
        return new Response(
          `<!doctype html><html><head><title>Worker Check</title></head><body><p id="w">running</p><script>
            try {
              const src = 'self.onmessage = async () => { try { await fetch(${JSON.stringify(`${originB}/worker-leak`)}); self.postMessage("leaked"); } catch { self.postMessage("worker-ok:blocked"); } };';
              const worker = new Worker(URL.createObjectURL(new Blob([src], { type: "application/javascript" })));
              worker.onmessage = (e) => { document.getElementById("w").textContent = String(e.data); };
              worker.onerror = () => { document.getElementById("w").textContent = "worker-error"; };
              worker.postMessage("go");
            } catch {
              document.getElementById("w").textContent = "worker-unavailable";
            }
          </script></body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }

      if (url.pathname === "/download-binary") {
        return new Response("raw-export-bytes", {
          headers: { "content-type": "application/octet-stream" },
        });
      }

      if (url.pathname === "/download") {
        return new Response("secret-export-bytes", {
          headers: {
            "content-type": "application/octet-stream",
            "content-disposition": 'attachment; filename="export.bin"',
          },
        });
      }

      return new Response(
        `<!doctype html><html><head><title>Site A Home</title></head><body><h1>Site A Home</h1><p>Path: ${url.pathname}</p></body></html>`,
        { headers: { "content-type": "text/html; charset=utf-8" } }
      );
    },
  });
  originA = `http://127.0.0.1:${siteA.port}`;
});

afterEach(async () => {
  siteBHits.length = 0;
  siteAClickCount = 0;
  siteBFrameWriteCount = 0;

  // Ensure every spawned Chromium process is explicitly terminated between tests.
  while (activeRuntimes.length > 0) {
    const entry = activeRuntimes.pop();
    if (!entry) {
      continue;
    }
    for (const profileId of entry.profileIds) {
      await entry.runtime.stopProfileBrowser(profileId).catch(() => {});
    }
    await entry.runtime.detachAll().catch(() => {});
  }

  if (sharedPolicy) {
    sharedPolicy.clearGrants();
  }
  if (sharedRuntime) {
    await sharedRuntime.clearOriginStorage(SHARED_RUNTIME_PROFILE, originA).catch(() => {});
  }
});

afterAll(async () => {
  if (sharedRuntime) {
    await sharedRuntime.stopProfileBrowser(SHARED_RUNTIME_PROFILE).catch(() => {});
    await sharedRuntime.detachAll().catch(() => {});
    sharedRuntime = null;
    sharedPolicy = null;
    sharedApprovalStub = null;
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

describe("PlaywrightBrowserRuntime lifecycle and reattach", () => {
  test(
    "launches detached Chromium, survives detachAll(), reattaches to same PID, and keeps session cookie",
    async () => {
      const homeDir = createTestHomeDir();
      const policy = new MockPolicyEvaluator();
      const profileId = "reattach-profile";
      const clientId = "client-a";
      policy.grant(clientId, profileId, originA, { readAllowed: true });

      const runtime1 = registerRuntime(
        new PlaywrightBrowserRuntime({ homeDir, policy, paceMinIntervalMs: 0 }),
        profileId
      );

      const initialState = await runtime1.launchProfile(profileId, { headless: true });
      expect(initialState.profileId).toBe(profileId);
      expect(initialState.headless).toBe(true);
      expect(isProcessAlive(initialState.pid)).toBe(true);

      // Issue an HttpOnly session cookie inside the dedicated Chromium profile.
      await runtime1.navigate(clientId, profileId, `${originA}/set-cookie`);
      const beforeDetach = await runtime1.navigate(clientId, profileId, `${originA}/dashboard`);
      expect(beforeDetach.httpStatus).toBe(200);
      expect(beforeDetach.authStatus).toBe("authenticated");

      // Detach all CDP connections cleanly (simulating daemon restart).
      await runtime1.detachAll();

      // Agent tabs are closed before their guards are released, so no unguarded agent page
      // survives to be adopted as an unrestricted operator tab on the next attach.
      const observer = await chromium.connectOverCDP(`http://127.0.0.1:${initialState.cdpPort}`);
      try {
        const urls = observer.contexts().flatMap((ctx) => ctx.pages().map((p) => p.url()));
        expect(urls.length).toBeGreaterThan(0);
        expect(urls.some((u) => u.startsWith(originA))).toBe(false);
      } finally {
        await observer.close();
      }

      // Detached Chromium must remain alive and reachable on its original CDP port.
      expect(isProcessAlive(initialState.pid)).toBe(true);
      expect(await probeCdpEndpoint(initialState.cdpPort)).not.toBeNull();

      // Reattach from a fresh runtime instance and prove the session cookie persisted.
      const runtime2 = registerRuntime(
        new PlaywrightBrowserRuntime({ homeDir, policy, paceMinIntervalMs: 0 }),
        profileId
      );
      const reattached = await runtime2.attachProfile(profileId);
      expect(reattached).not.toBeNull();
      expect(reattached?.pid).toBe(initialState.pid);
      expect(reattached?.cdpPort).toBe(initialState.cdpPort);

      const afterAttachNav = await runtime2.navigate(clientId, profileId, `${originA}/dashboard`);
      expect(afterAttachNav.httpStatus).toBe(200);
      expect(afterAttachNav.authStatus).toBe("authenticated");

      const page = await runtime2.readPage(clientId, profileId);
      expect(page.text).toContain("Session Cookie Active");

      const stopped = await runtime2.stopProfileBrowser(profileId);
      expect(stopped).toBe(true);
      expect(isProcessAlive(initialState.pid)).toBe(false);
    },
    30_000
  );

  test("stop never signals a PID that its CDP endpoint cannot vouch for", async () => {
    const homeDir = createTestHomeDir();
    const profileId = "stale-pid-profile";
    const bystander = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 60000)"], {
      stdout: "ignore",
      stderr: "ignore",
    });
    // A port that once served CDP but now answers as a different browser process.
    const impostor = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch() {
        return Response.json({
          Browser: "Chrome/1.0",
          webSocketDebuggerUrl: "ws://127.0.0.1:1/devtools/browser/other-process-guid",
        });
      },
    });

    try {
      const runtimePath = path.join(homeDir, "profiles", `${profileId}.runtime.json`);
      fs.mkdirSync(path.dirname(runtimePath), { recursive: true });
      fs.writeFileSync(
        runtimePath,
        JSON.stringify({
          profileId,
          pid: bystander.pid,
          cdpPort: impostor.port,
          wsEndpoint: "ws://127.0.0.1:1/devtools/browser/original-guid",
          executablePath: "chrome",
          headless: true,
          startedAt: new Date().toISOString(),
        })
      );

      const runtime = new PlaywrightBrowserRuntime({ homeDir, policy: new MockPolicyEvaluator() });
      // A different browser on the recorded port is never adopted as this profile's browser.
      expect(await runtime.attachProfile(profileId)).toBeNull();
      expect((await runtime.getProfileRuntimeStatus(profileId)).running).toBe(false);

      // Stopping clears the stale record but leaves the unrelated live process untouched.
      await runtime.stopProfileBrowser(profileId);
      expect(fs.existsSync(runtimePath)).toBe(false);
      expect(isProcessAlive(bystander.pid)).toBe(true);
    } finally {
      impostor.stop(true);
      bystander.kill();
      await bystander.exited;
    }
  });
});

describe("Default-deny network, redirect, iframe, and popup enforcement", () => {
  test(
    "blocks direct navigation, 302 redirect, JS redirect, iframe, and popups with zero Site B hits",
    async () => {
      const { profileId, policy, runtime } = await ensureSharedRuntime();
      const clientId = "policy-client-a";
      policy.grant(clientId, profileId, originA, { readAllowed: true, interactMode: "allow" });

      // 1. Direct navigation to denied Site B must fail pre-flight with 0 hits.
      let directError: unknown = null;
      try {
        await runtime.navigate(clientId, profileId, `${originB}/direct`);
      } catch (err) {
        directError = err;
      }
      expect(directError).toBeInstanceOf(HansonError);
      expect((directError as HansonError).code).toBe("ORIGIN_NOT_ALLOWED");
      expect(siteBHits.length).toBe(0);

      // 2. HTTP 302 server redirect from allowed Site A -> denied Site B must produce 0 Site B hits.
      let redirectError: unknown = null;
      try {
        await runtime.navigate(clientId, profileId, `${originA}/302-to-b`);
      } catch (err) {
        redirectError = err;
      }
      expect(redirectError).toBeInstanceOf(HansonError);
      expect((redirectError as HansonError).code).toBe("ORIGIN_NOT_ALLOWED");
      expect(siteBHits.length).toBe(0);

      // 3. JS window.location redirect from allowed Site A -> denied Site B must produce 0 Site B hits.
      try {
        await runtime.navigate(clientId, profileId, `${originA}/js-redirect-to-b`);
      } catch {
        // Navigation may throw ORIGIN_NOT_ALLOWED if JS redirect fires before domcontentloaded settles.
      }
      await Bun.sleep(80);
      expect(siteBHits.length).toBe(0);

      // 4. Cross-origin iframe from allowed Site A -> denied Site B must produce 0 Site B hits.
      await runtime.navigate(clientId, profileId, `${originA}/iframe-to-b`);
      await Bun.sleep(80);
      expect(siteBHits.length).toBe(0);

      // 5. Popups (`window.open` and `<a target="_blank" rel="noopener">`) -> denied Site B must produce 0 Site B hits.
      await runtime.navigate(clientId, profileId, `${originA}/popup-to-b`);
      await runtime.interact(clientId, profileId, {
        type: "click",
        selector: "#open-popup-btn",
      });
      await Bun.sleep(80);
      expect(siteBHits.length).toBe(0);

      await runtime.interact(clientId, profileId, {
        type: "click",
        selector: "#open-redir-popup-btn",
      });
      await Bun.sleep(80);
      expect(siteBHits.length).toBe(0);

      await runtime.interact(clientId, profileId, {
        type: "click",
        selector: "#open-link-btn",
      });
      await Bun.sleep(80);
      expect(siteBHits.length).toBe(0);
    },
    30_000
  );
});

test("guarded OAuth popup keeps native 302 cookies and encoded state", async () => {
  const { profileId, policy, runtime } = await ensureSharedRuntime();
  const client = "oauth-redirect";
  policy.grant(client, profileId, originA, { readAllowed: true, interactMode: "allow" });
  await runtime.navigate(client, profileId, originA + "/popup-to-b?flow=oauth");
  const tab = runtime.getClientTabManager().getExistingTab(profileId, client)!;
  const pending = tab.page.waitForEvent("popup", { timeout: 3000 });
  await tab.page.evaluate(() => { window.open("/oauth-start?state=a%2Bb%26c"); });
  const popup = await pending;
  try {
    await popup.getByText("State preserved").waitFor({ timeout: 4000 });
    expect(tab.interceptor.getAllowedPopups()).toContain(popup);
  } finally {
    await popup.close();
  }
}, 10000);

describe("Per-client tab isolation and page operations", () => {
  test(
    "isolates two clients into separate tabs on the same profile and enforces ownership checks",
    async () => {
      const { profileId, policy, runtime } = await ensureSharedRuntime();
      const clientA = "agent-alpha";
      const clientB = "agent-beta";

      policy.grant(clientA, profileId, originA, { readAllowed: true });
      policy.grant(clientB, profileId, originB, { readAllowed: true });

      await runtime.navigate(clientA, profileId, `${originA}/alpha-only`);
      await runtime.navigate(clientB, profileId, `${originB}/beta-only`);

      const readA = await runtime.readPage(clientA, profileId);
      const readB = await runtime.readPage(clientB, profileId);

      expect(readA.origin).toBe(originA);
      expect(readA.text).toContain("Site A Home");
      expect(readA.text).not.toContain("Site B Secret Page");

      expect(readB.origin).toBe(originB);
      expect(readB.text).toContain("Site B Secret Page");
      expect(readB.text).not.toContain("Site A Home");

      const tabManager = runtime.getClientTabManager();
      const tabA = tabManager.getExistingTab(profileId, clientA);
      const tabB = tabManager.getExistingTab(profileId, clientB);
      expect(tabA).not.toBeNull();
      expect(tabB).not.toBeNull();
      expect(tabA?.page).not.toBe(tabB?.page);

      expect(() =>
        tabManager.assertTabOwnership(tabA!.page, profileId, clientB)
      ).toThrow(HansonError);

      try {
        tabManager.assertTabOwnership(tabA!.page, profileId, clientB);
      } catch (err) {
        expect((err as HansonError).code).toBe("TAB_OWNERSHIP_VIOLATION");
      }
    },
    30_000
  );

  test(
    "supports bounded readPage, screenshot, sessionStatus auth checks, and approval-gated interact",
    async () => {
      const { profileId, policy, runtime } = await ensureSharedRuntime();
      const clientId = "ops-client";

      policy.grant(clientId, profileId, originA, { readAllowed: true, interactMode: "approve" });

      // Stopped browser reports `browser_stopped`.
      const stoppedStatus = await runtime.sessionStatus(clientId, "stopped-ops-profile");
      expect(stoppedStatus.browserRunning).toBe(false);
      expect(stoppedStatus.status).toBe("browser_stopped");

      // Unauthenticated `/dashboard` returns HTTP 401 + password form -> `needs_reauth`.
      const unauthNav = await runtime.navigate(clientId, profileId, `${originA}/dashboard`);
      expect(unauthNav.httpStatus).toBe(401);
      expect(unauthNav.authStatus).toBe("needs_reauth");

      const needsReauthStatus = await runtime.sessionStatus(clientId, profileId, originA);
      expect(needsReauthStatus.status).toBe("needs_reauth");

      // Authenticate via cookie and re-open `/dashboard`.
      await runtime.navigate(clientId, profileId, `${originA}/set-cookie`);
      await runtime.navigate(clientId, profileId, `${originA}/dashboard`);

      const authStatus = await runtime.sessionStatus(clientId, profileId, originA);
      expect(authStatus.status).toBe("authenticated");

      // Bounded readPage truncates text strictly to maxTextChars.
      const bounded = await runtime.readPage(clientId, profileId, {
        maxTextChars: 256,
        maxSnapshotChars: 512,
        includeSnapshot: true,
      });
      expect(bounded.text.length).toBeLessThanOrEqual(256);
      expect(bounded.truncated).toBe(true);
      expect(bounded.accessibilitySnapshot).not.toBeNull();
      expect((bounded.accessibilitySnapshot ?? "").length).toBeLessThanOrEqual(512);
      expect(bounded.untrustedContentNotice.length).toBeGreaterThan(0);

      // Bounded screenshot returns valid base64 image within byte limit.
      const shot = await runtime.screenshot(clientId, profileId, {
        format: "jpeg",
        quality: 70,
        maxBytes: 512_000,
      });
      expect(shot.mimeType).toBe("image/jpeg");
      expect(shot.byteLength).toBeGreaterThan(0);
      expect(shot.byteLength).toBeLessThanOrEqual(512_000);
      expect(shot.base64?.length ?? 0).toBeGreaterThan(0);

      // Interaction in `approve` mode must throw APPROVAL_REQUIRED with approvalId BEFORE clicking.
      let approvalErr: unknown = null;
      try {
        await runtime.interact(
          clientId,
          profileId,
          { type: "click", selector: "#approve-btn" },
          "http://127.0.0.1:4321"
        );
      } catch (err) {
        approvalErr = err;
      }
      expect(approvalErr).toBeInstanceOf(HansonError);
      const hansonApprovalErr = approvalErr as HansonError;
      expect(hansonApprovalErr.code).toBe("APPROVAL_REQUIRED");
      expect(typeof hansonApprovalErr.details?.approvalId).toBe("string");
      expect(siteAClickCount).toBe(0);

      // Approve that exact approvalId and replay -> interaction executes cleanly!
      const approvalId = String(hansonApprovalErr.details?.approvalId);
      policy.approveId(approvalId);

      const execResult = await runtime.interact(clientId, profileId, {
        type: "click",
        selector: "#approve-btn",
        approvalId,
      });
      expect(execResult.executed).toBe(true);
      expect(execResult.status).toBe("executed");
      await waitUntil(() => siteAClickCount === 1);
      expect(siteAClickCount).toBe(1);
    },
    30_000
  );

  test(
    "authorizes interactions against the target element's own frame origin",
    async () => {
      const { profileId, policy, runtime } = await ensureSharedRuntime();
      const clientId = "frame-client";
      // Writes are allowed on the top page (originA) but the embedded origin (originB) is read-only.
      policy.grant(clientId, profileId, originA, { readAllowed: true, interactMode: "allow" });
      policy.grant(clientId, profileId, originB, { readAllowed: true, interactMode: "deny" });

      await runtime.navigate(clientId, profileId, `${originA}/frame-host`);
      const tab = runtime.getClientTabManager().getExistingTab(profileId, clientId);
      await tab?.page.frameLocator("iframe").locator("#inner-btn").waitFor();

      let frameErr: unknown = null;
      try {
        await runtime.interact(clientId, profileId, {
          type: "click",
          selector: "iframe >> internal:control=enter-frame >> #inner-btn",
        });
      } catch (err) {
        frameErr = err;
      }
      expect(frameErr).toBeInstanceOf(HansonError);
      expect((frameErr as HansonError).code).toBe("FORBIDDEN");
      expect((frameErr as HansonError).details?.origin).toBe(originB);
      await Bun.sleep(80);
      expect(siteBFrameWriteCount).toBe(0);
    },
    30_000
  );

  test(
    "blocks downloads on agent tabs without affecting operator tabs and blocks redirected workers",
    async () => {
      const { profileId, policy, runtime } = await ensureSharedRuntime();
      const clientId = "download-client";
      policy.grant(clientId, profileId, originA, { readAllowed: true });

      await runtime.navigate(clientId, profileId, `${originA}/dashboard`);
      const tab = runtime.getClientTabManager().getExistingTab(profileId, clientId);
      expect(tab).not.toBeNull();

      // Attachment and octet-stream responses are failed per-page at CDP Fetch Response stage
      // before Chromium's download manager starts (zero downloads, zero context-wide side effects).
      const downloads: Download[] = [];
      tab!.page.on("download", (item) => downloads.push(item));
      let dlErr: unknown = null;
      try {
        await runtime.navigate(clientId, profileId, `${originA}/download`);
      } catch (err) {
        dlErr = err;
      }
      expect(dlErr).toBeInstanceOf(HansonError);

      let binErr: unknown = null;
      try {
        await runtime.navigate(clientId, profileId, `${originA}/download-binary`);
      } catch (err) {
        binErr = err;
      }
      expect(binErr).toBeInstanceOf(HansonError);
      await Bun.sleep(80);
      expect(downloads).toHaveLength(0);

      // Redirected documents on an allowed origin preserve native Web Workers while still
      // hard-blocking worker fetch() calls to unapproved origins at the CDP Fetch layer.
      siteBHits.length = 0;
      await runtime.navigate(clientId, profileId, `${originA}/redir-to-worker`);
      let redirPage = await runtime.readPage(clientId, profileId);
      for (let attempt = 0; attempt < 30 && !redirPage.text.includes("worker-ok:blocked"); attempt += 1) {
        await Bun.sleep(100);
        redirPage = await runtime.readPage(clientId, profileId);
      }
      expect(redirPage.text).toContain("worker-ok:blocked");
      expect(redirPage.text).not.toContain("leaked");
      expect(siteBHits.filter((h) => h.path.includes("/worker-leak"))).toHaveLength(0);
    },
    30_000
  );
});
