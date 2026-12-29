import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PlaywrightBrowserRuntime } from "../../src/browser/runtime";
import { isSafeRestorableTabUrl } from "../../src/browser/runtime/headless-fallback";
import { CloudSyncCoordinator } from "../../src/cloud/coordinator";
import { MCP_RECOVERY_INSTRUCTIONS } from "../../packages/contracts/src/mcp-guidance";
import { PolicyEvaluator } from "../../src/core/policy";
import { SqliteStateStore } from "../../src/core/store";
import { upsertLocalPeerNode, peerAdminTokenKey, type KeychainBackend } from "../../src/core/config-store";
import { createAdminApiHandler } from "../../src/server/admin-api";
import { frictionSteps } from "../../src/server/mcp-recovery-guidance";
import { invalidatePeerProbeCache, PEER_PROBE_HEADER, probeLocalPeerNodes } from "../../src/server/peer-probe";
import { FakeBrowserRuntime } from "./server/fakes";
import { forceKillPid, removeTempDirWithRetry } from "../helpers/test-cleanup";

function makeMemoryKeychain(initial: Record<string, string> = {}): KeychainBackend {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    kind: "file_0600_fallback",
    getSecret: (k) => map.get(k) ?? null,
    setSecret: (k, v) => {
      map.set(k, v);
    },
    deleteSecret: (k) => map.delete(k),
  };
}

describe("System optimizations, peer bounds, snapshot parity & lean guidance (E01-E06, G01-G02)", () => {
  it("E02: bounds peer probes to 1 hop (?includePeers=0 + header) and coalesces concurrent in-flight probes", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-peer-e02-"));
    try {
      const { peer } = upsertLocalPeerNode(dir, {
        id: "peer-b",
        name: "Office PC",
        url: "http://127.0.0.1:59999",
        transport: "lan",
      });
      const keychain = makeMemoryKeychain({ [peerAdminTokenKey(peer.id, peer.url)]: "tok_peer_b" });
      const requestedUrls: string[] = [];
      const peerHeaders: Array<string | null> = [];

      const store = new SqliteStateStore(path.join(dir, "state.db"));
      const browser = new FakeBrowserRuntime(store, new PolicyEvaluator(store));
      try {
        const handler = createAdminApiHandler({
          store,
          browser,
          homeDir: dir,
          getAdminToken: () => "tok_peer_b",
          getDashboardSessionSecret: () => "sess_peer_b",
          onRequestStop: async () => {},
          version: "0.1.0-test",
          getHost: () => "127.0.0.1",
          getPort: () => 59999,
          getStartedAt: () => new Date().toISOString(),
        });

        // Feed probeSinglePeer directly into Peer B's real admin handler:
        // even though Peer B has peers configured in `dir`, `?includePeers=0` + header must prevent recursion.
        const fakeFetch: typeof fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
          const urlStr = String(input);
          requestedUrls.push(urlStr);
          const headers = new Headers(init?.headers);
          peerHeaders.push(headers.get(PEER_PROBE_HEADER));
          const req = new Request(urlStr, { method: init?.method ?? "GET", headers });
          return handler.handleRequest(req, new URL(urlStr));
        }) as typeof fetch;

        invalidatePeerProbeCache(dir);
        const probed = await probeLocalPeerNodes(dir, {
          force: true,
          fetchImpl: fakeFetch,
          keychain,
        });

        expect(probed).toHaveLength(1);
        expect(probed[0]?.status).toBe("online");
        expect(requestedUrls).toEqual(["http://127.0.0.1:59999/api/status?includePeers=0"]);
        expect(peerHeaders).toEqual(["1"]);

        // True concurrent in-flight probe coalescing (without force/custom fetch):
        // intercept globalThis.fetch temporarily so overlapping non-forced probes share 1 request.
        invalidatePeerProbeCache(dir);
        const origGlobalFetch = globalThis.fetch;
        const origKeychainMode = process.env.HANSONHUB_KEYCHAIN_MODE;
        process.env.HANSONHUB_KEYCHAIN_MODE = "file";
        let coalescedFetchCount = 0;
        try {
          globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
            coalescedFetchCount += 1;
            await new Promise((r) => setTimeout(r, 25));
            return fakeFetch(input, init);
          }) as typeof fetch;
          const [p1, p2] = await Promise.all([
            probeLocalPeerNodes(dir),
            probeLocalPeerNodes(dir),
          ]);
          expect(coalescedFetchCount).toBe(1);
          expect(p1).toEqual(p2);
        } finally {
          globalThis.fetch = origGlobalFetch;
          if (origKeychainMode === undefined) delete process.env.HANSONHUB_KEYCHAIN_MODE;
          else process.env.HANSONHUB_KEYCHAIN_MODE = origKeychainMode;
        }
      } finally {
        store.close();
      }
    } finally {
      invalidatePeerProbeCache(dir);
      await removeTempDirWithRetry(dir);
    }
  });

  it("E06: GET /api/snapshot matches individual local endpoints 1:1 while calling profile runtime probes once", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-snap-e06-"));
    const store = new SqliteStateStore(path.join(dir, "state.db"));
    const browser = new FakeBrowserRuntime(store, new PolicyEvaluator(store));
    let runtimeStatusCalls = 0;
    let listActiveCalls = 0;
    const origStatus = browser.getProfileRuntimeStatus.bind(browser);
    browser.getProfileRuntimeStatus = async (pid) => {
      runtimeStatusCalls += 1;
      return origStatus(pid);
    };
    const origListActive = browser.listActiveProfileIds.bind(browser);
    browser.listActiveProfileIds = async () => {
      listActiveCalls += 1;
      return origListActive();
    };

    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: path.join(dir, "profiles", "work") });
      store.createClient("Local Agent");
      await browser.launchProfile("work", { headless: true });

      const handler = createAdminApiHandler({
        store,
        browser,
        homeDir: dir,
        getAdminToken: () => "tok_admin_snap",
        getDashboardSessionSecret: () => "sess_admin_snap",
        onRequestStop: async () => {},
        version: "0.1.0-test",
        getHost: () => "127.0.0.1",
        getPort: () => 4321,
        getStartedAt: () => new Date().toISOString(),
      });
      const callGet = async (p: string) => {
        const u = new URL(`http://127.0.0.1:4321${p}`);
        const res = await handler.handleRequest(
          new Request(u, { method: "GET", headers: { "x-hansonhub-admin-token": "tok_admin_snap" } }),
          u,
        );
        expect(res.status).toBe(200);
        return (await res.json()) as Record<string, unknown>;
      };

      runtimeStatusCalls = 0;
      listActiveCalls = 0;
      const snap = await callGet("/api/snapshot");
      // Snapshot must compute profile runtime ONCE and avoid the redundant listActiveProfileIds pass!
      expect(runtimeStatusCalls).toBe(1);
      expect(listActiveCalls).toBe(0);

      const individualStatus = await callGet("/api/status");
      const individualProfiles = await callGet("/api/profiles");
      const individualClients = await callGet("/api/clients");
      const individualHubControls = await callGet("/api/hub-controls");

      expect((snap.status as Record<string, unknown>).activeBrowsersCount).toBe(
        individualStatus.activeBrowsersCount,
      );
      expect((snap.status as Record<string, unknown>).profilesCount).toBe(individualStatus.profilesCount);
      expect((snap.status as Record<string, unknown>).clientsCount).toBe(individualStatus.clientsCount);
      expect(snap.profiles).toEqual(individualProfiles.profiles);
      expect(snap.clients).toEqual(individualClients.clients);
      expect(snap.hubControls).toEqual(individualHubControls);
    } finally {
      store.close();
      await removeTempDirWithRetry(dir);
    }
  });

  it("E03: CloudSync skips idle approval/proposal decision RPCs when local pending queues are empty, and pulls immediately when pending exists", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-sync-e03-"));
    const store = new SqliteStateStore(path.join(dir, "state.db"));
    const browser = new FakeBrowserRuntime(store, new PolicyEvaluator(store));
    const ops: string[] = [];

    const fakeFetch: typeof fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body ?? "{}")) as { p_operation?: string };
      if (parsed.p_operation) ops.push(parsed.p_operation);
      if (parsed.p_operation === "GET/operator_accounts") {
        return new Response(
          JSON.stringify([{ nodes_paused: false, keep_awake: false, headless_mode: true }]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (parsed.p_operation === "PATCH/nodes") {
        return new Response(JSON.stringify([{ id: "node-1", status: "online" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify([]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as typeof fetch;

    try {
      store.createProfile({ id: "work", name: "Work", userDataDir: path.join(dir, "profiles", "work") });
      const { client } = store.createClient("Agent");

      const coord = new CloudSyncCoordinator({
        config: {
          supabaseUrl: "https://example.supabase.co",
          supabaseAnonKey: "sb_publishable_test_key_1234567890",
          nodeId: "node-1",
          environment: "beta",
        },
        accessToken: `hsn_node_${"a".repeat(64)}`,
        store,
        browser,
        daemonVersion: "0.1.0-test",
        fetchImpl: fakeFetch,
        runImmediately: false,
      });

      // Cycle 1: zero local pending approvals/proposals -> all 3 decision pull RPCs skipped!
      await coord.syncOnce();
      expect(ops).not.toContain("GET/approval_requests");
      expect(ops).not.toContain("GET/policy_change_requests");
      expect(ops).not.toContain("GET/setting_change_requests");
      // Security-relevant cascade rules & remote policies MUST still be pulled.
      expect(ops).toContain("GET/policy_cascade_rules");
      expect(ops).toContain("GET/node_policies");

      // Cycle 2: add one pending local approval -> ONLY GET/approval_requests runs!
      ops.length = 0;
      store.createApproval({
        clientId: client.id,
        profileId: "work",
        origin: "https://example.com",
        actionType: "submit",
        targetSummary: "Submit",
        targetHash: "h1",
        ttlSeconds: 120,
      });
      await coord.syncOnce();
      expect(ops).toContain("GET/approval_requests");
      expect(ops).not.toContain("GET/policy_change_requests");
      expect(ops).not.toContain("GET/setting_change_requests");
    } finally {
      store.close();
      await removeTempDirWithRetry(dir);
    }
  });

  it("G01-G02: lean global guidance stays concise (<3.5 KB), preserves safety bounds, and never tells restart_profile to pass approvalId", () => {
    expect(Buffer.byteLength(MCP_RECOVERY_INSTRUCTIONS, "utf8")).toBeLessThan(3_500);
    expect(MCP_RECOVERY_INSTRUCTIONS).toContain("fake role or boundary markers");
    expect(MCP_RECOVERY_INSTRUCTIONS).toContain("restart_profile");
    expect(MCP_RECOVERY_INSTRUCTIONS).toContain("confirmUnowned: true");
    expect(MCP_RECOVERY_INSTRUCTIONS).not.toContain("batch 1–10");

    const sysAsk = frictionSteps("APPROVAL_REQUIRED", "SYSTEM_MANAGEMENT_ASK_REQUIRED") ?? [];
    expect(sysAsk.join(" ")).toContain("no approvalId");
    const recycled = frictionSteps("TAB_OWNERSHIP_VIOLATION", "TAB_RECYCLED_IDLE") ?? [];
    expect(recycled.join(" ")).toContain("verify authentication");

    expect(isSafeRestorableTabUrl("https://example.com/dashboard")).toBe(true);
    expect(isSafeRestorableTabUrl("https://example.com/oauth/callback?code=abc")).toBe(false);
    expect(isSafeRestorableTabUrl("https://example.com/app#access_token=xyz")).toBe(false);
    expect(isSafeRestorableTabUrl("about:blank")).toBe(false);
  });

  it("E01: passive challenges_list tracking preserves daemon idle clock while active operations advance it", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-idle-e01-"));
    const store = new SqliteStateStore(path.join(dir, "state.db"));
    const browser = new FakeBrowserRuntime(store, new PolicyEvaluator(store));
    const { DaemonServer } = await import("../../src/server/daemon");
    const daemon = new DaemonServer({
      store,
      policy: new PolicyEvaluator(store),
      browser,
      homeDir: dir,
      port: 0,
      adminToken: "tok_e01",
      enableRssWatchdog: false,
    });
    try {
      const internal = daemon as unknown as {
        lastActivityAt: number;
        trackInFlight: <T>(fn: () => Promise<T>, opts?: { countsAsActivity?: boolean }) => Promise<T>;
      };
      internal.lastActivityAt = 1_000;
      await internal.trackInFlight(async () => "passive", { countsAsActivity: false });
      expect(internal.lastActivityAt).toBe(1_000);
      await internal.trackInFlight(async () => "active", { countsAsActivity: true });
      expect(internal.lastActivityAt).toBeGreaterThan(1_000);
    } finally {
      await daemon.stop().catch(() => {});
      store.close();
      await removeTempDirWithRetry(dir);
    }
  });

  it("C01: closes an idle background unowned tab even while operator is active in an unrelated tab, and rejects mismatched expectedOrigin", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-collab-c01-"));
    const store = new SqliteStateStore(path.join(dir, "state.db"));
    const policy = new PolicyEvaluator(store);
    const runtime = new PlaywrightBrowserRuntime({ homeDir: dir, policy, store, paceMinIntervalMs: 0 });
    const trackedPids = new Set<number>();
    const srv = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const u = new URL(req.url);
        return new Response(`<!doctype html><html><body>${u.pathname}</body></html>`, {
          headers: { "content-type": "text/html" },
        });
      },
    });
    const prevLoopback = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
    process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = "1";
    const srvOrigin = `http://127.0.0.1:${srv.port}`;
    try {
      store.createProfile({ id: "collab", name: "Collab", userDataDir: path.join(dir, "profiles", "collab") });
      const { client } = store.createClient("Collab Agent");
      const launched = await runtime.launchProfile("collab", { headless: true });
      trackedPids.add(launched.pid);

      // Open an owned agent tab AND simulate human activity on that owned tab.
      const owned = await runtime.openTab(client.id, "collab", `${srvOrigin}/work`);
      const internal = runtime as unknown as {
        launcher: { getAttachedHandle: (id: string) => { context: { newPage: () => Promise<{ goto: (u: string) => Promise<void>; isClosed: () => boolean }> } } | null };
        tabs: { getExistingTab: (p: string, c: string) => { page: unknown; humanActivity?: { recordHumanSignal: (k: "input" | "blur", page?: unknown) => void } } | null };
      };
      const ctx = internal.launcher.getAttachedHandle("collab")!.context;
      // Open an idle unowned tab (simulating e.g. a leftover Yahoo tab).
      const unownedPage = await ctx.newPage();
      await unownedPage.goto(`${srvOrigin}/yahoo`);

      const listed = await runtime.listTabs(client.id, "collab");
      expect(listed.tabs).toHaveLength(1);
      expect(listed.unownedTabs).toHaveLength(1);
      const unownedId = listed.unownedTabs![0]!.tabId;

      // Simulate operator actively interacting in the UNRELATED owned tab!
      const { TabHumanActivityTracker } = await import("../../src/browser/human-activity");
      const ownedTab = internal.tabs.getExistingTab("collab", client.id)!;
      const tracker = new TabHumanActivityTracker();
      tracker.recordHumanSignal("input", ownedTab.page as never);
      (ownedTab as { humanActivity?: unknown }).humanActivity = tracker;

      // Mismatched expectedOrigin MUST fail closed before closing.
      await expect(
        runtime.closeTab(client.id, "collab", unownedId, {
          confirmUnowned: true,
          expectedOrigin: "https://other.example.com",
        }),
      ).rejects.toMatchObject({ code: "TAB_OWNERSHIP_VIOLATION" });
      expect(unownedPage.isClosed()).toBe(false);

      // Exact expectedOrigin + confirmUnowned closes the idle unowned tab cleanly despite activity in the unrelated tab!
      const closed = await runtime.closeTab(client.id, "collab", unownedId, {
        confirmUnowned: true,
        expectedOrigin: srvOrigin,
      });
      expect(closed.closed).toBe(true);
      expect(closed.unowned).toBe(true);
      expect(unownedPage.isClosed()).toBe(true);
      expect(owned.tabId).toBeTruthy();
    } finally {
      await runtime.stopProfileBrowser("collab").catch(() => {});
      await runtime.detachAll().catch(() => {});
      for (const pid of trackedPids) await forceKillPid(pid, 1_000);
      store.close();
      srv.stop();
      if (prevLoopback === undefined) delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
      else process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = prevLoopback;
      await removeTempDirWithRetry(dir);
    }
  }, 30_000);
});

describe("Real Chromium cross-mode persistence, multi-tab restoration & target-scoped collaboration (B01-B06, C01-C02)", () => {
  let prevAllowLoopback: string | undefined;
  let server: ReturnType<typeof Bun.serve>;
  let origin = "";

  beforeAll(() => {
    prevAllowLoopback = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
    process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = "1";
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch(req) {
        const u = new URL(req.url);
        if (u.pathname === "/login") {
          const headers = new Headers({ "content-type": "text/html; charset=utf-8" });
          headers.append("set-cookie", "hh_persist=persist_ok; Path=/; HttpOnly; Max-Age=86400");
          headers.append("set-cookie", "hh_sess=sess_ok; Path=/; HttpOnly");
          return new Response(
            `<!doctype html><html><head><title>Signed In</title></head><body><h1>LOGGED_IN</h1><script>localStorage.setItem("hh_ls", "ls_ok");</script></body></html>`,
            { headers },
          );
        }
        if (u.pathname === "/check") {
          const cookie = req.headers.get("cookie") ?? "";
          return new Response(
            `<!doctype html><html><head><title>Check</title></head><body><main id="out">COOKIE=${cookie}</main><div id="ls"></div><script>document.getElementById("ls").textContent="LS="+localStorage.getItem("hh_ls");</script></body></html>`,
            { headers: { "content-type": "text/html; charset=utf-8" } },
          );
        }
        if (u.pathname === "/research") {
          return new Response(
            `<!doctype html><html><head><title>Research</title></head><body><h1>RESEARCH_TAB</h1></body></html>`,
            { headers: { "content-type": "text/html; charset=utf-8" } },
          );
        }
        return new Response(`<!doctype html><html><body>OK</body></html>`, {
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      },
    });
    origin = `http://127.0.0.1:${server.port}`;
  });

  afterAll(() => {
    server.stop();
    if (prevAllowLoopback === undefined) delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
    else process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = prevAllowLoopback;
  });

  const canRunHeaded =
    process.env.HANSONHUB_HEADLESS !== "1" &&
    (process.platform !== "linux" || Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY));

  it(
    "preserves persistent cookies, localStorage, and 2 caller-owned tabs across headless -> headed -> headless while leaving a sibling profile untouched",
    async () => {
      if (!canRunHeaded) return;
      const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "hh-mode-rt-"));
      const store = new SqliteStateStore(path.join(workDir, "state.db"));
      const runtime = new PlaywrightBrowserRuntime({
        homeDir: workDir,
        policy: new PolicyEvaluator(store),
        store,
        paceMinIntervalMs: 0,
        autoStepDownIdleMs: 1_500,
      });
      const trackedPids = new Set<number>();

      try {
        store.createProfile({
          id: "main",
          name: "Main",
          userDataDir: path.join(workDir, "profiles", "main"),
        });
        store.createProfile({
          id: "bg-sibling",
          name: "Background Sibling",
          userDataDir: path.join(workDir, "profiles", "bg-sibling"),
        });
        // Allow systemManagement so explicit mode switching runs directly in this test.
        const snap = store.controls.read();
        store.controls.save(snap.revision, {
          ...snap.controls,
          hub: { ...snap.controls.hub, systemManagement: "allow", runInBackground: "auto" },
        });
        const { client } = store.createClient("Mode Agent");

        // Start sibling profile in background headless and verify its PID stays unchanged throughout.
        const siblingStart = await runtime.launchProfile("bg-sibling", { headless: true });
        trackedPids.add(siblingStart.pid);

        // Start main profile headless with 2 owned tabs (research + check).
        const startHeadless = await runtime.launchProfile("main", { headless: true });
        trackedPids.add(startHeadless.pid);
        const tabResearch = await runtime.openTab(client.id, "main", `${origin}/research`, {
          taskId: "t-research",
        });
        const tabCheck = await runtime.openTab(client.id, "main", `${origin}/check`, {
          activate: true,
        });
        expect((await runtime.listTabs(client.id, "main")).tabs).toHaveLength(2);

        // 1. Switch headless -> headed even with 2 caller-owned tabs open (B02 + B04)!
        const toHeaded = await runtime.restartProfileForClient(client.id, "main", { mode: "headed" });
        expect(toHeaded.restarted).toBe(true);
        expect(toHeaded.mode).toBe("headed");
        expect(toHeaded.flushCompleted).toBe(true);
        expect(toHeaded.restoredTabCount).toBe(2);
        const headedStatus = await runtime.getProfileRuntimeStatus("main");
        expect(headedStatus.runtime?.headless).toBe(false);
        expect(headedStatus.runtime?.pid).not.toBe(startHeadless.pid);
        if (headedStatus.runtime?.pid) trackedPids.add(headedStatus.runtime.pid);

        // Verify both owned tabs were restored and task-prefix survived!
        const tabsInHeaded = (await runtime.listTabs(client.id, "main")).tabs;
        expect(tabsInHeaded).toHaveLength(2);
        const restoredResearchTabId = toHeaded.tabIdMap?.[tabResearch.tabId];
        const restoredCheckTabId = toHeaded.tabIdMap?.[tabCheck.tabId];
        expect(restoredResearchTabId).toBeDefined();
        expect(restoredCheckTabId).toBeDefined();
        expect(restoredResearchTabId?.startsWith(tabResearch.tabId.slice(0, 26))).toBe(true);
        expect(tabsInHeaded.find((t) => t.tabId === restoredCheckTabId)?.active).toBe(true);

        // Sign in while HEADED (sets persistent cookie + session cookie + localStorage).
        await runtime.navigate(client.id, "main", `${origin}/login`, { tabId: restoredCheckTabId });
        await runtime.navigate(client.id, "main", `${origin}/check`, { tabId: restoredCheckTabId });
        const headedCheck = await runtime.readPage(client.id, "main", { tabId: restoredCheckTabId });
        expect(headedCheck.text).toContain("hh_persist=persist_ok");
        expect(headedCheck.text).toContain("hh_sess=sess_ok");
        expect(headedCheck.text).toContain("LS=ls_ok");

        // Switch tabs with focus: true while headed (C02)
        const switched = await runtime.switchTab(client.id, "main", restoredResearchTabId!, { focus: true });
        expect(switched.active).toBe(true);
        expect(switched.focused).toBe(true);
        expect((await runtime.readPage(client.id, "main")).text).toContain("RESEARCH_TAB");
        await runtime.switchTab(client.id, "main", restoredCheckTabId!);

        // 2. Switch headed -> headless (B02 + B03): persistent cookie + localStorage + both tabs survive!
        const backToHeadless = await runtime.restartProfileForClient(client.id, "main", { mode: "headless" });
        expect(backToHeadless.restarted).toBe(true);
        expect(backToHeadless.mode).toBe("headless");
        expect(backToHeadless.flushCompleted).toBe(true);
        expect(backToHeadless.restoredTabCount).toBe(2);

        const headless2Status = await runtime.getProfileRuntimeStatus("main");
        expect(headless2Status.runtime?.headless).toBe(true);
        expect(headless2Status.runtime?.pid).not.toBe(headedStatus.runtime?.pid);
        if (headless2Status.runtime?.pid) trackedPids.add(headless2Status.runtime.pid);

        const headless2Page = await runtime.readPage(client.id, "main");
        expect(headless2Page.text).toContain("hh_persist=persist_ok");
        expect(headless2Page.text).toContain("LS=ls_ok");

        // Verify sibling background profile remained completely untouched (same PID, still headless)!
        const siblingAfter = await runtime.getProfileRuntimeStatus("bg-sibling");
        expect(siblingAfter.running).toBe(true);
        expect(siblingAfter.runtime?.headless).toBe(true);
        expect(siblingAfter.runtime?.pid).toBe(siblingStart.pid);

        // 3. Test Principle #6 Auto Idle Step-Down: mark auto-escalated on headed, then sweepAutoStepDown!
        await runtime.restartProfileForClient(client.id, "main", { mode: "headed" });
        const headed3Status = await runtime.getProfileRuntimeStatus("main");
        if (headed3Status.runtime?.pid) trackedPids.add(headed3Status.runtime.pid);
        // Simulate auto-escalation metadata and advance clock past autoStepDownIdleMs.
        const internal = runtime as unknown as {
          autoEscalatedProfiles: Map<string, { escalatedAt: number; lastActivityAt: number; clientId: string }>;
        };
        const past = Date.now() - 10_000;
        internal.autoEscalatedProfiles.set("main", {
          escalatedAt: past,
          lastActivityAt: past,
          clientId: client.id,
        });
        const stepped = await runtime.sweepAutoStepDown(Date.now());
        expect(stepped).toEqual(["main"]);
        const afterStepDown = await runtime.getProfileRuntimeStatus("main");
        expect(afterStepDown.runtime?.headless).toBe(true);
        if (afterStepDown.runtime?.pid) trackedPids.add(afterStepDown.runtime.pid);
        expect((await runtime.readPage(client.id, "main")).text).toContain("hh_persist=persist_ok");
        expect(store.listAudit(15).some((a) => a.reasonCode === "AUTO_IDLE_STEPDOWN")).toBe(true);

        // 4. Test Two-Tier Idle Hygiene: prunes stray unowned about:blank tabs and hibernates idle managed browser.
        const mainHandle = (runtime as unknown as {
          launcher: { getAttachedHandle: (id: string) => { context: { newPage: () => Promise<unknown> } } | null };
          profileLastActivityAt: Map<string, number>;
        });
        await mainHandle.launcher.getAttachedHandle("main")?.context.newPage();
        mainHandle.profileLastActivityAt.set("main", Date.now() - 31 * 60_000);
        mainHandle.profileLastActivityAt.set("bg-sibling", Date.now());
        const hygiene = await runtime.sweepIdleBrowsers(Date.now());
        expect(hygiene.prunedBlankTabs).toBeGreaterThanOrEqual(1);
        expect(hygiene.hibernated).toContain("main");
        expect(hygiene.hibernated).not.toContain("bg-sibling");
        expect((await runtime.getProfileRuntimeStatus("main")).running).toBe(false);
        expect((await runtime.getProfileRuntimeStatus("bg-sibling")).running).toBe(true);
        expect(store.listAudit(15).some((a) => a.reasonCode === "AUTO_IDLE_HIBERNATE")).toBe(true);
      } finally {
        await runtime.stopProfileBrowser("main").catch(() => {});
        await runtime.stopProfileBrowser("bg-sibling").catch(() => {});
        await runtime.detachAll().catch(() => {});
        for (const pid of trackedPids) await forceKillPid(pid, 1_000);
        store.close();
        await removeTempDirWithRetry(workDir);
      }
    },
    60_000,
  );
});
