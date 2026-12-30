import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  BlockedOriginTracker,
  canonicalizeCompanionOrigin,
  PlaywrightBrowserRuntime,
} from "../../../src/browser";
import { HansonError } from "../../../src/contracts";
import { PolicyEvaluator, SqliteStateStore } from "../../../src/core";
import {
  startControlledTestSites,
  type ControlledTestSites,
} from "../../fixtures/test-sites";

/**
 * Remove a temporary Chromium home directory with brief Windows handle retries.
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

let sites: ControlledTestSites;
const tempHomeDirs: string[] = [];

// Shared Chromium stack across the real-Chromium SPA tests; each test allocates
// a distinct clientId (isolated tab + fresh policies) and clears cookies/state in afterEach.
const SHARED_SPA_PROFILE = "spa-shared-prof";
let sharedStore: SqliteStateStore | null = null;
let sharedRuntime: PlaywrightBrowserRuntime | null = null;

async function ensureSharedSpaStack(): Promise<{
  store: SqliteStateStore;
  runtime: PlaywrightBrowserRuntime;
  profileId: string;
  clientId: string;
}> {
  if (!sharedStore || !sharedRuntime) {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-spa-test-"));
    tempHomeDirs.push(homeDir);
    sharedStore = new SqliteStateStore(path.join(homeDir, "hansonhub.db"));
    sharedStore.createProfile({
      id: SHARED_SPA_PROFILE,
      name: "SPA Profile",
      userDataDir: path.join(homeDir, "profiles", SHARED_SPA_PROFILE),
    });
    // These scenarios exercise the site opt-in allowlist; the opt-out default would allow Site B.
    const { revision, controls } = sharedStore.controls.read();
    sharedStore.controls.save(revision, { ...controls, hub: { ...controls.hub, strictMode: true } });
    const policy = new PolicyEvaluator(sharedStore);
    sharedRuntime = new PlaywrightBrowserRuntime({
      homeDir,
      policy,
      store: sharedStore,
      paceMinIntervalMs: 0,
    });
    await sharedRuntime.launchProfile(SHARED_SPA_PROFILE, { headless: true });
  }
  const createdClient = sharedStore.createClient("SPA Agent");
  return {
    store: sharedStore,
    runtime: sharedRuntime,
    profileId: SHARED_SPA_PROFILE,
    clientId: createdClient.client.id,
  };
}

let prevAllowLoopback: string | undefined;

beforeAll(async () => {
  prevAllowLoopback = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
  process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = "1";
  sites = await startControlledTestSites();
});

afterEach(async () => {
  sites.resetSiteBHits();
  sites.resetSiteApiHits();
  sites.expireSession();

  if (sharedRuntime) {
    sharedRuntime.clearBlockedOrigins({ profileId: SHARED_SPA_PROFILE });
    await sharedRuntime.clearOriginStorage(SHARED_SPA_PROFILE, sites.siteAOrigin).catch(() => {});
  }
});

afterAll(async () => {
  if (sharedRuntime) {
    await sharedRuntime.stopProfileBrowser(SHARED_SPA_PROFILE).catch(() => {});
    await sharedRuntime.detachAll().catch(() => {});
    sharedRuntime = null;
  }
  if (sharedStore) {
    sharedStore.close();
    sharedStore = null;
  }
  if (prevAllowLoopback === undefined) {
    delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
  } else {
    process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = prevAllowLoopback;
  }
  sites.close();

  while (tempHomeDirs.length > 0) {
    const dir = tempHomeDirs.pop();
    if (dir) {
      await removeDirWithRetry(dir);
    }
  }
});

describe("BlockedOriginTracker unit invariants", () => {
  test("canonicalizes http/https/ws/wss, skips non-HTTP schemes, enforces 200 max, and rate-limits audits", () => {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-tracker-test-"));
    tempHomeDirs.push(homeDir);
    const store = new SqliteStateStore(path.join(homeDir, "hansonhub.db"));

    try {
      const tracker = new BlockedOriginTracker({
        clock: () => 45000,
        store,
        maxEntries: 200,
        auditCooldownMs: 30_000,
      });

      expect(canonicalizeCompanionOrigin("wss://api.example.test:8443/stream?token=secret")).toBe(
        "https://api.example.test:8443"
      );
      expect(canonicalizeCompanionOrigin("ws://127.0.0.1:9001/ws")).toBe("http://127.0.0.1:9001");
      expect(canonicalizeCompanionOrigin("data:text/plain;base64,SGVsbG8=")).toBeNull();
      expect(canonicalizeCompanionOrigin("blob:https://app.example.test/123")).toBeNull();
      expect(canonicalizeCompanionOrigin("javascript:alert(1)")).toBeNull();

      // Non-HTTP schemes are ignored completely.
      expect(
        tracker.record({
          clientId: "cli_1",
          profileId: "prof_1",
          requestUrl: "data:image/png;base64,abc",
          resourceType: "image",
          nowMs: 1_000,
        })
      ).toBeNull();
      expect(tracker.list()).toHaveLength(0);

      // WebSocket and HTTP subresources on the same companion origin aggregate under one canonical key.
      tracker.record({
        clientId: "cli_1",
        profileId: "prof_1",
        requestUrl: "https://api.example.test/v1/export?secret=1",
        resourceType: "fetch",
        nowMs: 1_000,
      });
      tracker.record({
        clientId: "cli_1",
        profileId: "prof_1",
        requestUrl: "wss://api.example.test/socket?token=2",
        resourceType: "websocket",
        nowMs: 5_000,
      });

      const listAfterTwo = tracker.list({ clientId: "cli_1", profileId: "prof_1" });
      expect(listAfterTwo).toHaveLength(1);
      expect(listAfterTwo[0]?.origin).toBe("https://api.example.test");
      expect(listAfterTwo[0]?.count).toBe(2);
      expect(listAfterTwo[0]?.resourceTypes).toEqual(["fetch", "websocket"]);

      // Rate-limited audit emits once within the 30s cooldown, with strictly canonical origin.
      const auditsWithinCooldown = store.listAudit(50);
      expect(auditsWithinCooldown).toHaveLength(1);
      expect(auditsWithinCooldown[0]?.action).toBe("network.subresource");
      expect(auditsWithinCooldown[0]?.origin).toBe("https://api.example.test");
      expect(auditsWithinCooldown[0]?.decision).toBe("deny");
      expect(auditsWithinCooldown[0]?.reasonCode).toBe("ORIGIN_NOT_ALLOWED");

      // After 30s cooldown elapses, another blocked hit records a second audit row.
      tracker.record({
        clientId: "cli_1",
        profileId: "prof_1",
        requestUrl: "https://api.example.test/v1/export?secret=3",
        resourceType: "xhr",
        nowMs: 32_000,
      });
      expect(store.listAudit(50)).toHaveLength(2);

      // Bounded to 200 entries: inserting 210 distinct origins retains the newest 200.
      for (let i = 0; i < 210; i += 1) {
        tracker.record({
          clientId: "cli_2",
          profileId: "prof_2",
          requestUrl: `https://svc-${i}.example.test/data`,
          resourceType: "fetch",
          nowMs: 40_000 + i,
        });
      }
      expect(tracker.list()).toHaveLength(200);

      // Scoped clear removes only matching client/profile/origin.
      tracker.clear({ clientId: "cli_2", profileId: "prof_2", origin: "https://svc-209.example.test" });
      expect(tracker.list()).toHaveLength(199);
      tracker.clear({ clientId: "cli_2" });
      expect(tracker.list()).toHaveLength(0);
    } finally {
      store.close();
    }
  });
});

describe("Multi-origin SPA auth detection and companion origin tracking (real Chromium)", () => {
  test(
    "detects needs_reauth on HTTP 200 SPA shell immediately on navigate when unauthenticated",
    async () => {
      const { store, runtime, profileId, clientId } = await ensureSharedSpaStack();
      store.upsertPolicy({
        clientId,
        profileId,
        origin: sites.siteAOrigin,
        readAllowed: true,
        interactMode: "deny",
      });

      const nav = await runtime.navigate(clientId, profileId, `${sites.siteAOrigin}/spa`);
      expect(nav.httpStatus).toBe(200);
      expect(nav.authStatus).toBe("needs_reauth");
      expect(nav.url).toBe(`${sites.siteAOrigin}/spa-login`);

      const status = await runtime.sessionStatus(clientId, profileId, sites.siteAOrigin);
      expect(status.status).toBe("needs_reauth");
      expect(sites.getSiteApiHits()).toHaveLength(0);
      expect(sites.getSiteBHits()).toHaveLength(0);
    },
    30_000
  );

  test(
    "tracks blocked companion origin, emits canonical rate-limited audit, and succeeds after read-only grant while keeping writes denied",
    async () => {
      const { store, runtime, profileId, clientId } = await ensureSharedSpaStack();
      store.upsertPolicy({
        clientId,
        profileId,
        origin: sites.siteAOrigin,
        readAllowed: true,
        interactMode: "allow",
        actionRules: { submit: "auto" },
      });

      // Authenticate inside the dedicated profile via Site A's login form.
      await runtime.navigate(clientId, profileId, `${sites.siteAOrigin}/`);
      await runtime.interact(clientId, profileId, {
        type: "fill",
        selector: "#user",
        value: sites.credentials.user,
      });
      await runtime.interact(clientId, profileId, {
        type: "fill",
        selector: "#pass",
        value: sites.credentials.pass,
      });
      await runtime.interact(clientId, profileId, {
        type: "submit",
        selector: "#login-form",
      });

      // Wait deterministically for the login POST and session redirect to settle
      // instead of using a fixed sleep that can race under slow CI runner load.
      const loginDeadline = Date.now() + 8_000;
      let authenticated = false;
      while (Date.now() < loginDeadline) {
        const status = await runtime.sessionStatus(clientId, profileId, sites.siteAOrigin);
        if (status.status === "authenticated") {
          authenticated = true;
          break;
        }
        await Bun.sleep(15);
      }
      expect(authenticated).toBe(true);

      // Navigate to Site A /spa with only Site A granted -> companion Site API fetch is blocked.
      const navBeforeGrant = await runtime.navigate(
        clientId,
        profileId,
        `${sites.siteAOrigin}/spa`
      );
      expect(navBeforeGrant.httpStatus).toBe(200);
      expect(navBeforeGrant.authStatus).toBe("authenticated");
      expect(sites.getSiteApiHits()).toHaveLength(0);
      expect(sites.getSiteBHits()).toHaveLength(0);

      const blocked = runtime.listBlockedOrigins({ clientId, profileId });
      expect(blocked).toHaveLength(1);
      expect(blocked[0]?.origin).toBe(sites.siteApiOrigin);
      expect(blocked[0]?.count).toBeGreaterThanOrEqual(1);
      expect(
        blocked[0]?.resourceTypes.some((type) => type === "fetch" || type === "xhr")
      ).toBe(true);
      expect(Date.parse(blocked[0]?.lastSeenAt ?? "")).toBeGreaterThan(0);

      const subresourceAudits = store
        .listAudit(50)
        .filter((row) => row.action === "network.subresource" && row.clientId === clientId);
      expect(subresourceAudits).toHaveLength(1);
      expect(subresourceAudits[0]?.clientId).toBe(clientId);
      expect(subresourceAudits[0]?.profileId).toBe(profileId);
      expect(subresourceAudits[0]?.origin).toBe(sites.siteApiOrigin);
      expect(subresourceAudits[0]?.decision).toBe("deny");
      expect(subresourceAudits[0]?.reasonCode).toBe("ORIGIN_NOT_ALLOWED");
      expect(JSON.stringify(subresourceAudits[0])).not.toContain("/v1/export-summary");

      // Navigating again within 30s increments the blocked counter without flooding audit_logs.
      await runtime.navigate(clientId, profileId, `${sites.siteAOrigin}/spa`);
      const blockedTwice = runtime.listBlockedOrigins({ clientId, profileId });
      expect(blockedTwice[0]?.count).toBeGreaterThan(blocked[0]?.count ?? 0);
      const subresourceAuditsAfterRetry = store
        .listAudit(50)
        .filter((row) => row.action === "network.subresource" && row.clientId === clientId);
      expect(subresourceAuditsAfterRetry).toHaveLength(1);

      // Grant Site API read-only (interactMode: "deny") and clear its blocked entry.
      store.upsertPolicy({
        clientId,
        profileId,
        origin: sites.siteApiOrigin,
        readAllowed: true,
        interactMode: "deny",
      });
      runtime.clearBlockedOrigins({
        clientId,
        profileId,
        origin: sites.siteApiOrigin,
      });
      expect(runtime.listBlockedOrigins({ clientId, profileId })).toHaveLength(0);

      // Reload /spa -> companion API data renders cleanly with zero Site B hits.
      await runtime.navigate(clientId, profileId, `${sites.siteAOrigin}/spa`);
      const spaRead = await runtime.readPage(clientId, profileId);
      expect(spaRead.text).toContain("Companion API: Batch #9001 Verified");
      expect(sites.getSiteApiHits().length).toBeGreaterThanOrEqual(1);
      expect(sites.getSiteBHits()).toHaveLength(0);

      // Writes to Site API remain strictly denied under read-only grant.
      await runtime.navigate(clientId, profileId, `${sites.siteApiOrigin}/`);
      let writeErr: unknown = null;
      try {
        await runtime.interact(clientId, profileId, {
          type: "click",
          selector: "#api-write-btn",
        });
      } catch (err) {
        writeErr = err;
      }
      expect(writeErr).toBeInstanceOf(HansonError);
      expect((writeErr as HansonError).code).toBe("FORBIDDEN");
      expect((writeErr as HansonError).details?.reasonCode).toBe("INTERACTION_DENIED");
      expect(sites.getSiteApiHits().some((hit) => hit.method === "POST")).toBe(false);
    },
    30_000
  );

  test(
    "blocks delayed SPA client-side redirect to denied origin, resets to about:blank, and leaks zero Site B hits",
    async () => {
      const { store, runtime, profileId, clientId } = await ensureSharedSpaStack();
      store.upsertPolicy({
        clientId,
        profileId,
        origin: sites.siteAOrigin,
        readAllowed: true,
        interactMode: "deny",
      });

      let redirectErr: unknown = null;
      try {
        await runtime.navigate(clientId, profileId, `${sites.siteAOrigin}/spa-redirect-to-b`);
      } catch (err) {
        redirectErr = err;
      }

      expect(redirectErr).toBeInstanceOf(HansonError);
      expect((redirectErr as HansonError).code).toBe("ORIGIN_NOT_ALLOWED");
      expect(sites.getSiteBHits()).toHaveLength(0);

      const tab = runtime.getClientTabManager().getExistingTab(profileId, clientId);
      expect(tab?.page.url()).toBe("about:blank");
    },
    30_000
  );

  test(
    "updates httpStatus and authStatus when a 200 SPA shell redirects to an allowed 401 document",
    async () => {
      const { store, runtime, profileId, clientId } = await ensureSharedSpaStack();

      // Host a deterministic SPA shell that hydrates via an in-flight /api/session check before
      // redirecting to /restricted-401. This avoids the 40ms blind setTimeout race where cold
      // Chromium startup can fire window.location.assign during page-ops.ts mayHydrate evaluation.
      const spaServer = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(request) {
          const pathname = new URL(request.url).pathname;
          if (pathname === "/ready") {
            return new Response(
              '<!doctype html><html lang="en"><head><meta charset="utf-8" /><title>Warmup</title></head><body><main>Ready</main></body></html>',
              { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
            );
          }
          if (pathname === "/api/session") {
            await Bun.sleep(50);
            return Response.json(
              { authenticated: false },
              { status: 401, headers: { "Cache-Control": "no-store" } }
            );
          }
          if (pathname === "/spa-redirect-401") {
            return new Response(
              [
                "<!doctype html>",
                '<html lang="en">',
                '<head><meta charset="utf-8" /><title>SPA Shell</title></head>',
                "<body>",
                '  <main id="app">Loading...</main>',
                "  <script>",
                '    fetch("/api/session", { credentials: "same-origin" }).finally(() => {',
                '      window.location.assign("/restricted-401");',
                "    });",
                "  </script>",
                "</body>",
                "</html>",
              ].join("\n"),
              { status: 200, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
            );
          }
          if (pathname === "/restricted-401") {
            return new Response(
              [
                "<!doctype html>",
                '<html lang="en">',
                '<head><meta charset="utf-8" /><title>Restricted Workspace</title></head>',
                "<body><main><h1>Session Required</h1><p>Access denied.</p></main></body>",
                "</html>",
              ].join("\n"),
              { status: 401, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } }
            );
          }
          return new Response("Not Found", { status: 404 });
        },
      });

      const spaOrigin = `http://127.0.0.1:${spaServer.port}`;
      try {
        store.upsertPolicy({
          clientId,
          profileId,
          origin: spaOrigin,
          readAllowed: true,
          interactMode: "deny",
        });

        // Warm the tab renderer once so initial CDP/V8 startup cannot skew hydration timing.
        await runtime.navigate(clientId, profileId, `${spaOrigin}/ready`);

        const nav = await runtime.navigate(clientId, profileId, `${spaOrigin}/spa-redirect-401`);
        expect(nav.url).toBe(`${spaOrigin}/restricted-401`);
        expect(nav.httpStatus).toBe(401);
        expect(nav.authStatus).toBe("needs_reauth");

        const status = await runtime.sessionStatus(clientId, profileId);
        expect(status.status).toBe("needs_reauth");
      } finally {
        spaServer.stop(true);
      }
    },
    30_000
  );
});

test("50 navigate, read and capture cycles keep one owned tab and bounded resident memory", async () => {
  const { store, runtime, profileId, clientId } = await ensureSharedSpaStack();
  store.upsertPolicy({ clientId, profileId, origin: sites.siteAOrigin, readAllowed: true, interactMode: "deny" });
  const samples: NodeJS.MemoryUsage[] = [];
  for (let i = 0; i < 55; i++) {
    const nav = await runtime.navigate(clientId, profileId, sites.siteAOrigin + "/public-info");
    expect(nav.httpStatus).toBe(200);
    await runtime.readPage(clientId, profileId, { includeSnapshot: true });
    await runtime.screenshot(clientId, profileId);
    if ((i + 1) % 5 === 0) samples.push(process.memoryUsage());
  }
  const tabs = await runtime.listTabs(clientId, profileId);
  expect(tabs.tabs).toHaveLength(1);
  const delta = (key: "rss" | "heapUsed" | "external") => (samples.at(-1)![key] - samples[0]![key]) / 1048576;
  console.info("Hub growth after warmup (MiB)", { rss: delta("rss"), heapUsed: delta("heapUsed"), external: delta("external") });
  expect(delta("rss")).toBeLessThan(128);
}, 120_000);
