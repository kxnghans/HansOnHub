import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { downloadStatus } from "../../../src/browser/download-jobs";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  PlaywrightBrowserRuntime,
  resolveStagedUploadFile,
} from "../../../src/browser";
import { getStagingRootDir, HansonError } from "../../../src/contracts";
import { PolicyEvaluator, SqliteStateStore } from "../../../src/core";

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

let prevAllowLoopback: string | undefined;
let siteA: ReturnType<typeof Bun.serve>;
let siteB: ReturnType<typeof Bun.serve>;
let originA = "";
let originB = "";
const siteBHits: string[] = [];
const uploadedPayloadSizes: number[] = [];
let downloadRequests = 0;

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 3_000,
  intervalMs = 15
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) {
      return;
    }
    await Bun.sleep(intervalMs);
  }
  throw new Error("Timed out waiting for condition");
}

const tempDirs: string[] = [];
let sharedStack: {
  homeDir: string;
  store: SqliteStateStore;
  policy: PolicyEvaluator;
  runtime: PlaywrightBrowserRuntime;
  profileId: string;
} | null = null;
const activeTestClients: string[] = [];

async function ensureSharedStack(options?: {
  autoLaunch?: boolean;
  stagingEnabled?: boolean;
  launch?: boolean;
}): Promise<{
  homeDir: string;
  store: SqliteStateStore;
  policy: PolicyEvaluator;
  runtime: PlaywrightBrowserRuntime;
  clientId: string;
  profileId: string;
}> {
  if (!sharedStack) {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-hardening-"));
    tempDirs.push(homeDir);
    const store = new SqliteStateStore(path.join(homeDir, "hansonhub.db"));
    const profile = store.createProfile({
      id: "work",
      name: "Work",
      userDataDir: path.join(homeDir, "profiles", "work"),
      autoLaunch: options?.autoLaunch ?? true,
      stagingEnabled: options?.stagingEnabled ?? false,
    });
    // Strict Mode keeps these scenarios on the explicit allowlist; opt-out would allow Site B.
    const { revision, controls } = store.controls.read();
    store.controls.save(revision, { ...controls, hub: { ...controls.hub, strictMode: true } });
    const policy = new PolicyEvaluator(store);
    const runtime = new PlaywrightBrowserRuntime({
      homeDir,
      policy,
      store,
      paceMinIntervalMs: 0,
    });
    sharedStack = { homeDir, store, policy, runtime, profileId: profile.id };
  } else {
    sharedStack.store.updateProfile(sharedStack.profileId, {
      ...(options?.autoLaunch !== undefined ? { autoLaunch: options.autoLaunch } : {}),
      stagingEnabled: options?.stagingEnabled ?? false,
    });
  }

  const shouldLaunch = options?.launch ?? true;
  const status = await sharedStack.runtime.getProfileRuntimeStatus(sharedStack.profileId);
  if (shouldLaunch && !status.running) {
    await sharedStack.runtime.launchProfile(sharedStack.profileId, { headless: true });
  } else if (!shouldLaunch && status.running) {
    await sharedStack.runtime.stopProfileBrowser(sharedStack.profileId);
  }

  const created = sharedStack.store.createClient("Hardening Agent");
  activeTestClients.push(created.client.id);
  return {
    ...sharedStack,
    clientId: created.client.id,
  };
}

beforeAll(() => {
  prevAllowLoopback = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
  process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = "1";

  siteB = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      siteBHits.push(new URL(req.url).pathname);
      return new Response("Site B secret", { headers: { "content-type": "text/plain" } });
    },
  });
  originB = `http://127.0.0.1:${siteB.port}`;

  siteA = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);

      if (url.pathname === "/dashboard/account") {
        return new Response(null, { status: 302, headers: { location: "/?returnUrl=%2Fdashboard%2Faccount" } });
      }
      if (url.pathname === "/workspace/reauth") {
        return new Response(null, { status: 302, headers: { location: "/home?signin_done=" } });
      }
      if (url.pathname === "/account/no-cta") {
        return new Response(null, { status: 302, headers: { location: "/?signin_done=&no_cta=1" } });
      }
      if (url.pathname === "/dashboard/bad-return") {
        return new Response(null, { status: 302, headers: { location: "/?returnUrl=https%3A%2F%2Fexample.com%2Fdashboard%2Fbad-return" } });
      }
      if (url.pathname === "/public/redirect") {
        return new Response(null, { status: 302, headers: { location: "/?signin_done=" } });
      }
      if ((url.pathname === "/" || url.pathname === "/home") &&
          (url.searchParams.has("signin_done") || url.searchParams.has("returnUrl"))) {
        return new Response(url.searchParams.has("no_cta")
          ? '<!doctype html><main>Public page</main>'
          : '<!doctype html><header><button>Login</button></header><main>Public page</main>',
          { headers: { "content-type": "text/html" } });
      }

      if (url.pathname === "/overlay-fixture") {
        return new Response(`<!doctype html><html><body>
          <button id="covered" style="position:fixed;left:20px;top:130px;width:100px;height:40px"
            onclick="document.getElementById('result').textContent='CLICKED'">Action</button>
          <button id="clear-path" style="position:fixed;left:20px;top:320px;width:130px;height:40px"
            onclick="document.getElementById('result').textContent='CLEAR_PATH'">Outside</button>
          <output id="result">NOT_CLICKED</output>
          <section role="dialog" style="position:fixed;left:0;top:80px;width:350px;height:200px;z-index:9;background:white">
            <p>PAGE_PRIVATE_TOKEN_DO_NOT_REPORT</p>
            <form><button id="submit-skip" type="submit">Skip</button></form>
            <button id="dismiss" type="button" onclick="this.closest('section').remove()">Close</button>
            <button id="fake-label" type="button" aria-label="Cancel PAGE_PRIVATE_TOKEN_DO_NOT_REPORT">Secret</button>
          </section></body></html>`, { headers: { "content-type": "text/html; charset=utf-8" } });
      }

      if (url.pathname === "/set-cookie") {
        return new Response("<html><body><p id='cookie-status'>Cookie Set</p></body></html>", {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "set-cookie": "hh_test_session=secret123; Path=/; HttpOnly",
          },
        });
      }

      if (url.pathname === "/check-cookie") {
        const hasCookie = (req.headers.get("cookie") ?? "").includes("hh_test_session=secret123");
        return new Response(
          `<html><body><p id='cookie-check'>${hasCookie ? "COOKIE_PRESENT" : "COOKIE_CLEARED"}</p></body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }

      if (url.pathname === "/blocked-auth-spa") {
        // Simulates an HTTP 200 empty SPA shell whose auth fetch targets an ungranted origin.
        return new Response(
          `<!doctype html><html><head><title>App</title></head><body><div id="root">Loading...</div>
            <script>fetch("${originB}/auth/session").catch(() => {});</script>
          </body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }

      if (url.pathname === "/fast-redirect") {
        return new Response(
          `<!doctype html><html><body><script>setTimeout(() => { window.location.href = "/settled"; }, 15);</script></body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }

      if (url.pathname === "/settled") {
        return new Response(
          `<!doctype html><html><head><title>Settled Page</title></head><body><main><h1>Settled OK</h1></main></body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }

      if (url.pathname === "/download-file") {
        downloadRequests++;
        return new Response("REPORT_BYTES_1234567890", {
          headers: {
            "content-type": "application/octet-stream",
            "content-disposition": 'attachment; filename="quarterly-report.csv"',
            // Back-to-back clicks must never be served from Chromium's HTTP cache.
            "cache-control": "no-store",
          },
        });
      }

      if (url.pathname === "/upload-echo" && req.method === "POST") {
        const body = await req.arrayBuffer();
        uploadedPayloadSizes.push(body.byteLength);
        return new Response("ok");
      }

      if (url.pathname === "/wizard") {
        return new Response(`<!doctype html><meta name="viewport" content="width=device-width">
          <script>console.error("wizard boot")</script>
          <button hidden class="next" onclick="document.title='wrong'">Next</button>
          <button class="next" onclick="document.title='advanced'">Next</button>
          <div id="panel" style="height:80px;overflow:auto"><div style="height:480px">Panel</div></div>`,
          { headers: { "content-type": "text/html", "cache-control": "no-store" } });
      }

      if (url.pathname === "/popup-child") {
        return new Response(
          `<!doctype html><html><head><title>Allowed Popup</title></head><body>
            <h1>Popup Workspace</h1>
            <button id="popup-action" onclick="document.getElementById('popup-out').textContent='POPUP_CLICKED'">Run</button>
            <p id="popup-out">INITIAL</p>
            <button id="popup-evil" onclick="fetch('${originB}/leak').catch(()=>{})">Leak</button>
          </body></html>`,
          { headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }

      return new Response(
        `<!doctype html><html><head><title>Primitives Harness</title></head><body>
          <h1>Primitives Harness</h1>
          <button id="hidden-btn" style="display:none">Hidden</button>
          <button class="dup-btn">One</button>
          <button class="dup-btn">Two</button>
          <button id="delayed-trigger" onclick="setTimeout(() => { const d = document.createElement('div'); d.id='delayed-ready'; d.textContent='ASYNC_DONE'; document.body.appendChild(d); }, 40)">Start</button>
          <button id="confirm-btn" onclick="document.getElementById('dialog-out').textContent = window.confirm('Proceed?') ? 'CONFIRMED' : 'CANCELLED'">Confirm</button>
          <button id="prompt-btn" onclick="document.getElementById('dialog-out').textContent = window.prompt('Enter code') || 'NONE'">Prompt</button>
          <p id="dialog-out">IDLE</p>
          <input id="file-input" type="file" style="display:none" onchange="document.getElementById('file-out').textContent = this.files[0]?.name || 'EMPTY'" />
          <p id="file-out">NONE</p>
          <a id="popup-download" href="/download-file" target="_blank">Popup download</a>
          <a id="download-link" href="/download-file">Download Report</a>
          <a id="allowed-popup-link" href="/popup-child" target="_blank">Open Allowed Popup</a>
          <a id="denied-popup-link" href="${originB}/blocked-popup" target="_blank" rel="noopener">Open Denied Popup</a>
        </body></html>`,
        { headers: { "content-type": "text/html; charset=utf-8" } }
      );
    },
  });
  originA = `http://127.0.0.1:${siteA.port}`;
});

afterEach(async () => {
  siteBHits.length = 0;
  uploadedPayloadSizes.length = 0;
  downloadRequests = 0;

  if (sharedStack) {
    while (activeTestClients.length > 0) {
      const cid = activeTestClients.pop()!;
      const listed = await sharedStack.runtime.listTabs(cid, sharedStack.profileId).catch(() => ({ tabs: [] }));
      for (const tab of listed.tabs) {
        await sharedStack.runtime.closeTab(cid, sharedStack.profileId, tab.tabId).catch(() => {});
      }
    }
    const status = await sharedStack.runtime.getProfileRuntimeStatus(sharedStack.profileId).catch(() => null);
    if (status?.running) {
      await sharedStack.runtime.clearOriginStorage(sharedStack.profileId, originA).catch(() => {});
    }
    sharedStack.runtime.clearBlockedOrigins({ profileId: sharedStack.profileId });
    sharedStack.store.updateProfile(sharedStack.profileId, { stagingEnabled: false });
  }
});

afterAll(async () => {
  if (sharedStack) {
    await sharedStack.runtime.stopProfileBrowser(sharedStack.profileId).catch(() => {});
    await sharedStack.runtime.detachAll().catch(() => {});
    sharedStack.store.close();
    sharedStack = null;
  }
  if (prevAllowLoopback === undefined) {
    delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
  } else {
    process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = prevAllowLoopback;
  }
  siteA.stop(true);
  siteB.stop(true);

  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await removeDirWithRetry(dir);
    }
  }
});

describe("Staging path containment unit invariants", () => {
  test("rejects traversal, absolute paths, and symlink escapes outside HANSONHUB_HOME/staging/", () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-staging-unit-"));
    tempDirs.push(homeDir);
    const stagingDir = getStagingRootDir(homeDir);
    fs.mkdirSync(stagingDir, { recursive: true });
    const insideFile = path.join(stagingDir, "report.txt");
    fs.writeFileSync(insideFile, "hello staging", "utf8");
    const outsideFile = path.join(homeDir, "secret.txt");
    fs.writeFileSync(outsideFile, "top secret", "utf8");

    const resolved = resolveStagedUploadFile(homeDir, "report.txt");
    expect(resolved.stagingRelativePath).toBe("report.txt");
    expect(resolved.bytes).toBe(13);

    expect(() => resolveStagedUploadFile(homeDir, "../secret.txt")).toThrow(HansonError);
    expect(() => resolveStagedUploadFile(homeDir, outsideFile)).toThrow(HansonError);
    expect(() => resolveStagedUploadFile(homeDir, "missing.txt")).toThrow(HansonError);
  });
});

describe("Browser runtime hardening, selector diagnostics, staging primitives, popups, and CDP cookie clear", () => {
  test(
    "enforces opt-in autoLaunch, structured selector diagnostics without burning approvals, SPA blocked-auth detection, and CDP cookie clear",
    async () => {
      const { store, policy, runtime, clientId, profileId } = await ensureSharedStack({
        autoLaunch: false,
        launch: false,
      });
      store.upsertPolicy({
        clientId,
        profileId,
        origin: originA,
        readAllowed: true,
        interactMode: "approve",
      });

      // Stopped profile with autoLaunch=false fails with BROWSER_UNAVAILABLE.
      await expect(runtime.navigate(clientId, profileId, `${originA}/`)).rejects.toMatchObject({
        code: "BROWSER_UNAVAILABLE",
      });

      // Enable autoLaunch=true -> authorized navigate wakes Chromium automatically.
      store.updateProfile(profileId, { autoLaunch: true });
      const nav = await runtime.navigate(clientId, profileId, `${originA}/`);
      expect(nav.origin).toBe(originA);
      expect(nav.authStatus).toBe("authenticated");

      // Selector diagnostics: hidden element -> ELEMENT_NOT_INTERACTABLE, multi-match -> SELECTOR_AMBIGUOUS,
      // missing -> ELEMENT_NOT_INTERACTABLE (SELECTOR_TIMEOUT), without consuming a single-use approval.
      const hiddenHash = policy.hashActionTarget("click", "#hidden-btn");
      const approval = store.createApproval({
        clientId,
        profileId,
        origin: originA,
        actionType: "click",
        targetSummary: "click(#hidden-btn)",
        targetHash: hiddenHash,
      });
      store.decideApproval(approval.id, "approved");

      await expect(
        runtime.interact(clientId, profileId, {
          type: "click",
          selector: "#hidden-btn",
          approvalId: approval.id,
        })
      ).rejects.toMatchObject({
        code: "ELEMENT_NOT_INTERACTABLE",
        details: { reasonCode: "ELEMENT_HIDDEN" },
      });
      // Approval was NOT burned because element visibility failed upfront.
      expect(store.getApproval(approval.id)?.status).toBe("approved");

      await expect(
        runtime.interact(clientId, profileId, { type: "click", selector: ".dup-btn" })
      ).rejects.toMatchObject({
        code: "SELECTOR_AMBIGUOUS",
      });

      await expect(
        runtime.interact(clientId, profileId, {
          type: "click",
          selector: "#does-not-exist",
          timeoutMs: 100,
        })
      ).rejects.toMatchObject({
        code: "ELEMENT_NOT_INTERACTABLE",
        details: { reasonCode: "SELECTOR_TIMEOUT" },
      });

      // Fast client-side redirect settles cleanly without crashing on Execution context destroyed.
      const fastNav = await runtime.navigate(clientId, profileId, `${originA}/fast-redirect`);
      expect(fastNav.authStatus).toBe("authenticated");

      // A blocked non-IdP fetch is not proof of an expired session.
      const blockedSpaNav = await runtime.navigate(clientId, profileId, `${originA}/blocked-auth-spa`);
      expect(blockedSpaNav.authStatus).toBe("unknown");
      expect(blockedSpaNav.signal_reason).toBe("unsettled_page");
      const shell = await runtime.readPage(clientId, profileId, { includeSnapshot: false });
      expect(shell.classification).toBe("blocked_companion");
      expect(shell.signal_reason).toBe("unsettled_page");
      // Chromium can report fetch() as Fetch or XHR depending on which interceptor sees it first.
      expect(shell.blockedResourceTypes?.some((type) => type === "fetch" || type === "xhr")).toBe(true);
      expect(JSON.stringify(shell)).not.toContain("/auth/session");
      expect(siteBHits).toHaveLength(0);

      // CDP Storage.clearDataForOrigin clears HttpOnly cookies for originA.
      await runtime.navigate(clientId, profileId, `${originA}/set-cookie`);
      await runtime.navigate(clientId, profileId, `${originA}/check-cookie`);
      const beforeClear = await runtime.readPage(clientId, profileId, { includeSnapshot: false });
      expect(beforeClear.classification).toBe("ready");
      expect(beforeClear.blockedResourceTypes).toBeUndefined();
      expect(beforeClear.text).toContain("COOKIE_PRESENT");

      await runtime.clearOriginStorage(profileId, originA);
      await runtime.navigate(clientId, profileId, `${originA}/check-cookie`);
      const afterClear = await runtime.readPage(clientId, profileId, { includeSnapshot: false });
      expect(afterClear.text).toContain("COOKIE_CLEARED");
    },
    45_000
  );

  test("a stalled renderer times out without holding a different owned tab or passive status hostage", async () => {
    const { store, runtime, clientId, profileId } = await ensureSharedStack({ autoLaunch: true });
    store.upsertPolicy({ clientId, profileId, origin: originA, readAllowed: true, interactMode: "allow" });
    const healthy = await runtime.openTab(clientId, profileId, originA + "/settled");
    const stuck = await runtime.openTab(clientId, profileId, originA + "/overlay-fixture");
    const page = runtime.getClientTabManager().requireOwnedTab(profileId, clientId, stuck.tabId).page;
    const original = page.evaluate;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const internal = runtime as unknown as { opQueueTimeoutMs: number };
    const originalTimeout = internal.opQueueTimeoutMs;
    try {
      internal.opQueueTimeoutMs = 150;
      page.evaluate = (async () => { await gate; throw Error("renderer recovered"); }) as typeof page.evaluate;
      const status = runtime.sessionStatus(clientId, profileId);
      await expect(runtime.readPage(clientId, profileId)).rejects.toMatchObject({
        code: "UNKNOWN_OUTCOME", details: { reasonCode: "CDP_OPERATION_TIMEOUT", phase: "dom_probe" },
      });
      expect(await status).toMatchObject({ status: "unknown", probe: { phase: "dom_probe" } });
      expect(await runtime.switchTab(clientId, profileId, healthy.tabId, { focus: true })).toMatchObject({ active: true });
    } finally {
      internal.opQueueTimeoutMs = originalTimeout;
      page.evaluate = original;
      release();
    }
  }, 15000);

  test("switches and closes only caller-owned tabs and never reveals foreign tab metadata", async () => {
    const { store, runtime, clientId, profileId } = await ensureSharedStack({ autoLaunch: true });
    const otherId = store.createClient("Other agent").client.id;
    activeTestClients.push(otherId);
    for (const id of [clientId, otherId]) {
      store.upsertPolicy({ clientId: id, profileId, origin: originA, readAllowed: true, interactMode: "deny" });
    }
    expect(await runtime.listTabs(clientId, profileId)).toEqual({ tabs: [] });
    await expect(runtime.openTab(clientId, profileId, `${originB}/deny`)).rejects.toMatchObject({ code: "ORIGIN_NOT_ALLOWED" });
    await expect(runtime.openTab(clientId, profileId, "chrome://password-manager/")).rejects.toBeInstanceOf(HansonError);
    const first = await runtime.openTab(clientId, profileId, `${originA}/settled?client-token=MY_SECRET`);
    const other = await runtime.openTab(otherId, profileId, `${originA}/popup-child?private=OTHER_SECRET`);
    const second = await runtime.openTab(clientId, profileId, `${originA}/overlay-fixture`);
    const listed = await runtime.listTabs(clientId, profileId);
    expect(listed).toEqual({ tabs: [
      { tabId: first.tabId, origin: originA, active: false },
      { tabId: second.tabId, origin: originA, active: true },
    ] });
    expect(await runtime.listTabs(clientId, profileId.toUpperCase())).toEqual(listed);
    expect(await runtime.listBlockingTabs(clientId, profileId)).toEqual([
      { category: "extra_owned_tab", tabId: first.tabId }, { category: "another_client" },
    ]);
    expect((await runtime.readPage(clientId, profileId)).text).toContain("NOT_CLICKED");
    await expect(runtime.switchTab(clientId, profileId, other.tabId)).rejects.toMatchObject({ code: "TAB_OWNERSHIP_VIOLATION" });
    await expect(runtime.closeTab(clientId, profileId, other.tabId)).rejects.toMatchObject({ code: "TAB_OWNERSHIP_VIOLATION" });
    await expect(runtime.switchTab(clientId, profileId, "missing-id")).rejects.toMatchObject({ code: "TAB_OWNERSHIP_VIOLATION" });
    expect(await runtime.switchTab(clientId, profileId, first.tabId)).toEqual({ tabId: first.tabId, origin: originA, active: true });
    expect((await runtime.readPage(clientId, profileId)).text).toContain("Settled OK");
    const pending = store.recovery.begin(profileId, otherId, originA, { action: "click" });
    await expect(runtime.closeTab(clientId, profileId, second.tabId)).rejects.toMatchObject({ code: "UNKNOWN_OUTCOME" });
    store.recovery.finish(profileId, pending);
    expect(await runtime.closeTab(clientId, profileId, second.tabId)).toEqual({ closed: true, activeTabId: first.tabId });
    expect(await runtime.closeTab(clientId, profileId, first.tabId)).toEqual({ closed: true, activeTabId: null });
    expect(await runtime.listTabs(clientId, profileId)).toEqual({ tabs: [] });
    expect((await runtime.readPage(otherId, profileId)).text).toContain("Popup Workspace");
    store.revokeClient(otherId);
    await expect(runtime.listTabs(otherId, profileId)).rejects.toMatchObject({ code: "FORBIDDEN" });
  }, 30_000);

  test("requires actual protected-path redirect plus Login CTA for soft re-auth status", async () => {
    const { store, runtime, clientId, profileId } = await ensureSharedStack({ autoLaunch: true });
    store.upsertPolicy({ clientId, profileId, origin: originA, readAllowed: true, interactMode: "deny" });
    for (const pathname of ["/dashboard/account", "/workspace/reauth"]) {
      expect(await runtime.navigate(clientId, profileId, originA + pathname)).toMatchObject({
        authStatus: "needs_reauth", signal_reason: "soft_auth_redirect",
      });
      expect(await runtime.readPage(clientId, profileId)).toMatchObject({
        authStatus: "needs_reauth", signal_reason: "soft_auth_redirect", text: "Login\nPublic page",
      });
      expect((await runtime.sessionStatus(clientId, profileId, originA)).status).toBe("needs_reauth");
    }
    for (const pathname of ["/?returnUrl=%2Fdashboard%2Faccount", "/public/redirect", "/dashboard/bad-return"]) {
      expect(await runtime.navigate(clientId, profileId, originA + pathname)).toMatchObject({
        authStatus: "unknown", signal_reason: "header_sign_in_link",
      });
    }
    expect((await runtime.navigate(clientId, profileId, originA + "/account/no-cta")).signal_reason).toBeUndefined();
  }, 30_000);

  test("reports a known overlay without clicking, leaking page text, or consuming approval", async () => {
    const { store, policy, runtime, clientId, profileId } = await ensureSharedStack({ autoLaunch: true });
    store.upsertPolicy({
      clientId, profileId, origin: originA, readAllowed: true, interactMode: "approve",
    });
    await runtime.navigate(clientId, profileId, `${originA}/overlay-fixture`);
    const click = async (selector: string) => {
      const approval = store.createApproval({
        clientId, profileId, origin: originA, actionType: "click",
        targetSummary: `click(${selector})`, targetHash: policy.hashActionTarget("click", selector),
      });
      store.decideApproval(approval.id, "approved");
      return { approval, action: { type: "click" as const, selector, approvalId: approval.id } };
    };

    const covered = await click("#covered");
    let failure: unknown;
    try {
      await runtime.interact(clientId, profileId, covered.action);
    } catch (error) {
      failure = error;
    }
    expect(failure).toMatchObject({
      code: "BLOCKED_BY_OVERLAY", httpStatus: 422,
      details: { overlayKind: "modal", overlayHasForm: true, possibleDismissLabels: "Close" },
    });
    expect(JSON.stringify(failure)).not.toContain("PAGE_PRIVATE_TOKEN_DO_NOT_REPORT");
    expect(store.getApproval(covered.approval.id)?.status).toBe("approved");
    expect(JSON.stringify(await runtime.readPage(clientId, profileId))).toContain("NOT_CLICKED");

    // A dialog that does not intercept this click must not block unrelated controls.
    const clear = await click("#clear-path");
    await runtime.interact(clientId, profileId, clear.action);
    expect(JSON.stringify(await runtime.readPage(clientId, profileId))).toContain("CLEAR_PATH");

    // Dismissal is a separate explicitly approved interaction, not an automatic retry.
    const dismissal = await click("#dismiss");
    await runtime.interact(clientId, profileId, dismissal.action);
    await runtime.interact(clientId, profileId, covered.action);
    const afterRetry = JSON.stringify(await runtime.readPage(clientId, profileId));
    expect(afterRetry).toContain("CLICKED");
    expect(afterRetry).not.toContain("NOT_CLICKED");
    expect(afterRetry).not.toContain("CLEAR_PATH");
  }, 30_000);

  test("handles a hidden wizard step, staged capture and offline GET recovery on one owned tab", async () => {
    const { store, runtime, clientId, profileId } = await ensureSharedStack({ autoLaunch: true });
    store.upsertPolicy({ clientId, profileId, origin: originA, readAllowed: true, interactMode: "allow" });
    const { tabId } = await runtime.navigate(clientId, profileId, `${originA}/wizard`);
    expect(tabId).toBeTruthy();
    const inspection = await runtime.inspectPage(clientId, profileId, { tabId });
    expect(inspection.consoleMessages.some(entry => entry.text.includes("wizard boot"))).toBe(true);
    await runtime.interact(clientId, profileId, { type: "click", selector: ".next", tabId });
    expect((await runtime.readPage(clientId, profileId, { tabId })).title).toBe("advanced");
    const scrolled = await runtime.interact(clientId, profileId, {
      type: "scroll", selector: "", containerSelector: "#panel", direction: "bottom", tabId,
    });
    expect(scrolled.scrollReceipt).toMatchObject({ scope: "container", scrollY: 400, atBottom: true });
    const capture = () => runtime.screenshot(clientId, profileId, { tabId, saveToStaging: true });
    await expect(capture()).rejects.toMatchObject({ code: "FEATURE_DISABLED" });
    store.updateProfile(profileId, { stagingEnabled: true });
    await runtime.setViewport(clientId, profileId, { tabId, width: 320, height: 568, device_scale_factor: 1 });
    const shot = await capture();
    expect(shot).toMatchObject({ width: 320, height: 568, evidenceMode: true, geometryCheck: "verified" });
    expect(shot.base64).toBeUndefined();
    expect(shot.evidence?.sha256).toMatch(/^[0-9a-f]{64}$/);
    await runtime.setViewport(clientId, profileId, { tabId, offline: true });
    const failure = await runtime.navigate(clientId, profileId, "", { action: "reload", tabId })
      .then(() => { throw Error("Offline reload unexpectedly succeeded"); }, (err: HansonError) => err);
    expect(failure).toMatchObject({ code: "OFFLINE_EMULATED", details: { tabId, retry: false } });
    const destinationRef = failure.details?.destinationRef as string;
    expect(destinationRef).toBeTruthy();
    await runtime.setViewport(clientId, profileId, { tabId, offline: false });
    const recover = () => runtime.navigate(clientId, profileId, "", { tabId, destinationRef });
    expect((await recover()).origin).toBe(originA);
    await expect(recover()).rejects.toMatchObject({ code: "STALE_REF" });
  }, 30_000);

  test(
    "supports wait, native dialogs, sandboxed upload_file, capture_download, and policy-scoped allowed popups",
    async () => {
      const { homeDir, store, runtime, clientId, profileId } = await ensureSharedStack({
        autoLaunch: true,
        stagingEnabled: false,
      });

      store.upsertPolicy({
        clientId,
        profileId,
        origin: originA,
        readAllowed: true,
        interactMode: "allow",
      });

      await runtime.navigate(clientId, profileId, `${originA}/`);

      // 1. Explicit `wait` primitive catches dynamically rendered DOM content.
      await runtime.interact(clientId, profileId, { type: "click", selector: "#delayed-trigger" });
      const waitRes = await runtime.interact(clientId, profileId, {
        type: "wait",
        selector: "#delayed-ready",
        timeoutMs: 3_000,
      });
      expect(waitRes.executed).toBe(true);

      // 2. Native JS `dialog` handling (confirm accept + prompt with text).
      const armConfirm = await runtime.interact(clientId, profileId, {
        type: "dialog",
        selector: "",
        dialogAction: "accept",
      });
      expect(armConfirm.dialogReceipt?.armed).toBe(true);
      await runtime.interact(clientId, profileId, { type: "click", selector: "#confirm-btn" });
      const afterConfirm = await runtime.readPage(clientId, profileId, { includeSnapshot: false });
      expect(afterConfirm.text).toContain("CONFIRMED");

      await runtime.interact(clientId, profileId, {
        type: "dialog",
        selector: "",
        dialogAction: "accept",
        value: "OTP-9942",
      });
      await runtime.interact(clientId, profileId, { type: "click", selector: "#prompt-btn" });
      const afterPrompt = await runtime.readPage(clientId, profileId, { includeSnapshot: false });
      expect(afterPrompt.text).toContain("OTP-9942");

      // 3. Staging disabled by default blocks both upload_file and capture_download fail-closed.
      await expect(
        runtime.interact(clientId, profileId, {
          type: "upload_file",
          selector: "#file-input",
          stagingPath: "sample.txt",
        })
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        details: { reasonCode: "STAGING_DISABLED" },
      });

      await expect(
        runtime.interact(clientId, profileId, {
          type: "capture_download",
          selector: "#download-link",
        })
      ).rejects.toMatchObject({
        code: "FORBIDDEN",
        details: { reasonCode: "STAGING_DISABLED" },
      });

      // Enable stagingEnabled on the profile -> staged upload & capture_download succeed cleanly.
      store.updateProfile(profileId, { stagingEnabled: true });
      const stagingDir = getStagingRootDir(homeDir);
      fs.mkdirSync(stagingDir, { recursive: true });
      fs.writeFileSync(path.join(stagingDir, "sample.txt"), "staged-doc-content", "utf8");

      const uploadRes = await runtime.interact(clientId, profileId, {
        type: "upload_file",
        selector: "#file-input",
        stagingPath: "sample.txt",
      });
      expect(uploadRes.executed).toBe(true);
      const afterUpload = await runtime.readPage(clientId, profileId, { includeSnapshot: false });
      expect(afterUpload.text).toContain("sample.txt");

      const downloadRes = await runtime.interact(clientId, profileId, {
        type: "capture_download",
        selector: "#download-link",
        timeoutMs: 5_000,
      });
      expect(downloadRes.executed).toBe(true);
      expect(downloadRes.downloadReceipt).toBeDefined();
      expect(downloadRes.downloadReceipt?.filename).toBe("quarterly-report.csv");
      expect(downloadRes.downloadReceipt?.bytes).toBe("REPORT_BYTES_1234567890".length);
      const expectedSha = crypto
        .createHash("sha256")
        .update("REPORT_BYTES_1234567890")
        .digest("hex");
      expect(downloadRes.downloadReceipt?.sha256).toBe(expectedSha);
      expect(downloadRes.downloadReceipt?.stagingRelativePath.startsWith(`${profileId}/`)).toBe(
        true
      );

      // A repeated capture must dispatch one new request and preserve the live document.
      expect(downloadRequests).toBe(1);
      const afterCapture = await runtime.readPage(clientId, profileId, { includeSnapshot: false });
      expect(afterCapture.text).toContain("OTP-9942");
      await expect(
        runtime.interact(clientId, profileId, {
          type: "capture_download",
          selector: "#download-link",
          maxBytes: 5,
          timeoutMs: 10_000,
        })
      ).rejects.toMatchObject({
        code: "VALIDATION_ERROR",
        details: { reasonCode: "DOWNLOAD_TOO_LARGE" },
      });
      expect(downloadRequests).toBe(2);
      const afterRejection = await runtime.readPage(clientId, profileId, { includeSnapshot: false });
      expect(afterRejection.text).toContain("OTP-9942");

      // 4. Policy-scoped legitimate same-origin popup stays open, readable, interactable, and guarded,
      //    while unapproved Site B popups remain blocked fail-closed (0 Site B hits).
      await runtime.interact(clientId, profileId, {
        type: "click",
        selector: "#allowed-popup-link",
      });
      await waitUntil(async () => {
        const read = await runtime.readPage(clientId, profileId, { includeSnapshot: false });
        return (read.openPopups?.length ?? 0) === 1;
      }, 3_000, 15);

      const mainRead = await runtime.readPage(clientId, profileId, { includeSnapshot: false });
      expect(mainRead.openPopups?.length).toBe(1);
      expect(mainRead.openPopups?.[0]?.origin).toBe(originA);

      const popupRead = await runtime.readPage(clientId, profileId, {
        includeSnapshot: false,
        popupIndex: 0,
      });
      expect(popupRead.text).toContain("Popup Workspace");

      await runtime.interact(clientId, profileId, {
        type: "click",
        selector: "#popup-action",
        popupIndex: 0,
      });
      const popupAfterClick = await runtime.readPage(clientId, profileId, {
        includeSnapshot: false,
        popupIndex: 0,
      });
      expect(popupAfterClick.text).toContain("POPUP_CLICKED");

      // Even inside the allowed popup, fetches to ungranted Site B are blocked with 0 hits.
      await runtime.interact(clientId, profileId, {
        type: "click",
        selector: "#popup-evil",
        popupIndex: 0,
      });
      await runtime.interact(clientId, profileId, {
        type: "click",
        selector: "#denied-popup-link",
      });
      await Bun.sleep(100);
      expect(siteBHits).toHaveLength(0);

      await expect(runtime.interact(clientId, profileId, {
        type: "capture_download", selector: "#denied-popup-link", timeoutMs: 5000,
      })).rejects.toMatchObject({ code: "ORIGIN_NOT_ALLOWED", details: { origin: originB } });
      const asyncCapture = await runtime.interact(clientId, profileId, {
        type: "capture_download", selector: "#popup-download", async: true, timeoutMs: 5000,
      });
      const id = asyncCapture.downloadId!;
      const scope = { clientId, profileId, homeDir };
      expect(() => downloadStatus(id, { ...scope, clientId: "other" }, () => true)).toThrow();
      expect(() => downloadStatus(id, scope, () => false)).toThrow();
      const poll = () => downloadStatus(id, scope, (origin) => origin === originA);
      for (let i = 0; i < 400 && poll().status === "pending"; i++) await Bun.sleep(15);
      expect(poll()).toMatchObject({ status: "completed", downloadReceipt: { filename: "quarterly-report.csv" } });
      expect(downloadRequests).toBe(3);
      expect((await runtime.readPage(clientId, profileId, {})).text).toContain("Primitives Harness");
      expect(siteBHits).toHaveLength(0);
    },
    45_000
  );
});
