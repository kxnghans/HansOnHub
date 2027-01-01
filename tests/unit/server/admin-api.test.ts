import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import packageJson from "../../../package.json";
import { PolicyEvaluator, SqliteStateStore } from "../../../src/core/index.ts";
import { DAEMON_VERSION, DaemonServer } from "../../../src/server/daemon.ts";
import { FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore } from "./fakes.ts";

describe("Admin REST API CRUD, approvals, privacy export, and telemetry toggle", () => {
  let homeDir: string;
  let store: FakeStateStore;
  let policy: FakePolicyEvaluator;
  let browser: FakeBrowserRuntime;
  let daemon: DaemonServer;
  let baseUrl: string;

  const adminHeaders = (extra?: Record<string, string>): Record<string, string> => ({
    "X-HansonHub-Admin-Token": daemon.adminToken,
    "Content-Type": "application/json",
    ...extra,
  });

  beforeEach(async () => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-admin-api-"));
    store = new FakeStateStore();
    policy = new FakePolicyEvaluator(store);
    browser = new FakeBrowserRuntime(store, policy);
    daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
    });
    await daemon.start();
    baseUrl = `http://127.0.0.1:${daemon.port}`;
  });

  afterEach(async () => {
    await daemon.stop();
    if (fs.existsSync(homeDir)) {
      fs.rmSync(homeDir, { recursive: true, force: true });
    }
  });

  it("restricts vault verification and Bitwarden changes to local administrators without echoing secrets", async () => {
    const post = (route: string, headers: Record<string, string>, body = "{}") =>
      fetch(baseUrl + "/api/vaults/" + route, { method: "POST", headers, body });
    for (const route of ["bitwarden", "verify"]) {
      expect((await post(route, { Origin: baseUrl, "Content-Type": "application/json" })).status).toBe(401);
      expect((await post(route, adminHeaders({ Origin: "https://example.org" }))).status).toBe(403);
    }
    expect((await post("verify", adminHeaders())).status).toBe(200);
    for (const input of [{ password: "fixture", email: "-invalid@example.org" }, { password: "fixture", prepare: true },
      { password: "fixture" }]) {
      const res = await post("bitwarden", adminHeaders(), JSON.stringify(input));
      expect(res.ok).toBe(false);
      expect(await res.text()).not.toContain("fixture");
    }
  });

  it("requires local authenticated admin and a nonprotected profile for vault binding", async () => {
    store.createProfile({ id: "protected", name: "protected", userDataDir: "protected", isProtected: true });
    const endpoint = `${baseUrl}/api/vaults/bindings`;
    const body = JSON.stringify({profileId:"protected", origin:"https://example.com", vault:"infisical", key:"EXAMPLE_KEY"});
    const request = (headers: Record<string, string>) => fetch(endpoint, {method:"POST",headers,body});
    expect((await request({"Content-Type":"application/json", Origin:baseUrl})).status).toBe(401);
    expect((await request(adminHeaders({Origin:"https://example.com"}))).status).toBe(403);
    expect((await request(adminHeaders())).status).toBe(403);
  });

  it("supports cookie session auth via POST /api/auth/session", async () => {
    const badRes = await fetch(`${baseUrl}/api/auth/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "incorrect" }),
    });
    expect(badRes.status).toBe(401);

    const okRes = await fetch(`${baseUrl}/api/auth/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: daemon.adminToken }),
    });
    expect(okRes.status).toBe(200);
    const cookie = (okRes.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    expect(cookie).toContain("hansonhub_admin=");

    const statusRes = await fetch(`${baseUrl}/api/status`, {
      headers: { Cookie: cookie },
    });
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      ok: boolean;
      rssBytes: number;
      onboarding: {
        mcpHttpUrl: string;
        guidance: { token: string; clientId: string };
        snippets: { streamableHttpJson: string };
      };
    };
    expect(statusBody.ok).toBe(true);
    expect(typeof statusBody.rssBytes).toBe("number");
    expect(statusBody.rssBytes).toBeGreaterThan(0);
    expect(statusBody.onboarding.mcpHttpUrl).toBe(`${baseUrl}/mcp`);
    expect(statusBody.onboarding.snippets.streamableHttpJson).toContain(`${baseUrl}/mcp`);
    expect(statusBody.onboarding.guidance.token).toContain("<YOUR_HANSONHUB_TOKEN>");
    expect(statusBody.onboarding.guidance.clientId).toContain("<YOUR_CLIENT_ID>");
  });

  it("manages profiles, clients, policies, and approvals end-to-end", async () => {
    // 1. Create & launch profile
    const createProfileRes = await fetch(`${baseUrl}/api/profiles`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ id: "work-main", name: "Work Main" }),
    });
    expect(createProfileRes.status).toBe(201);

    const launchRes = await fetch(`${baseUrl}/api/profiles/work-main/launch`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ headless: true }),
    });
    expect(launchRes.status).toBe(200);

    const profileStatusRes = await fetch(`${baseUrl}/api/profiles/work-main/status`, {
      headers: adminHeaders(),
    });
    expect(profileStatusRes.status).toBe(200);
    const profileStatus = (await profileStatusRes.json()) as { running: boolean; attached: boolean };
    expect(profileStatus.running).toBe(true);
    expect(profileStatus.attached).toBe(true);

    // 2. Create client — plaintext token returned ONCE
    const createClientRes = await fetch(`${baseUrl}/api/clients`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ name: "Codex Local" }),
    });
    expect(createClientRes.status).toBe(201);
    const createdClient = (await createClientRes.json()) as {
      client: { id: string; name: string };
      token: string;
    };
    expect(createdClient.token.length).toBeGreaterThan(10);

    const listClientsRes = await fetch(`${baseUrl}/api/clients`, {
      headers: adminHeaders(),
    });
    const listClientsBody = (await listClientsRes.json()) as {
      clients: Array<Record<string, unknown>>;
    };
    expect(listClientsBody.clients).toHaveLength(1);
    expect("token" in (listClientsBody.clients[0] ?? {})).toBe(false);

    // 3. Grant & revoke policy
    const grantRes = await fetch(`${baseUrl}/api/policies`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({
        clientId: createdClient.client.id,
        profileId: "work-main",
        origin: "https://portal.example.test/dashboard?secret=strip-me",
        readAllowed: true,
        interactMode: "approve",
      }),
    });
    expect(grantRes.status).toBe(201);
    const granted = (await grantRes.json()) as { policy: { id: string; origin: string } };
    expect(granted.policy.origin).toBe("https://portal.example.test");

    const listPoliciesRes = await fetch(`${baseUrl}/api/policies`, {
      headers: adminHeaders(),
    });
    const policiesBody = (await listPoliciesRes.json()) as { policies: Array<{ id: string }> };
    expect(policiesBody.policies).toHaveLength(1);

    // 4. Approve and deny write approvals
    const approvalA = store.createApproval({
      clientId: createdClient.client.id,
      profileId: "work-main",
      origin: "https://portal.example.test",
      actionType: "click",
      targetSummary: "click #save",
      targetHash: "hash-a",
    });
    const approvalB = store.createApproval({
      clientId: createdClient.client.id,
      profileId: "work-main",
      origin: "https://portal.example.test",
      actionType: "submit",
      targetSummary: "submit #delete-form",
      targetHash: "hash-b",
    });

    const listPendingRes = await fetch(`${baseUrl}/api/approvals?status=pending`, {
      headers: adminHeaders(),
    });
    const pendingBody = (await listPendingRes.json()) as { approvals: Array<{ id: string }> };
    expect(pendingBody.approvals).toHaveLength(2);

    const approveRes = await fetch(`${baseUrl}/api/approvals/${approvalA.id}/approve`, {
      method: "POST",
      headers: adminHeaders(),
    });
    expect(approveRes.status).toBe(200);
    expect(((await approveRes.json()) as { approval: { status: string } }).approval.status).toBe(
      "approved"
    );

    const denyRes = await fetch(`${baseUrl}/api/approvals/${approvalB.id}/deny`, {
      method: "POST",
      headers: adminHeaders(),
    });
    expect(denyRes.status).toBe(200);
    expect(((await denyRes.json()) as { approval: { status: string } }).approval.status).toBe(
      "denied"
    );

    // 5. Revoke policy, revoke client, stop & delete profile
    const revokePolicyRes = await fetch(`${baseUrl}/api/policies`, {
      method: "DELETE",
      headers: adminHeaders(),
      body: JSON.stringify({
        clientId: createdClient.client.id,
        profileId: "work-main",
        origin: "https://portal.example.test",
      }),
    });
    expect(revokePolicyRes.status).toBe(200);

    const revokeClientRes = await fetch(`${baseUrl}/api/clients/${createdClient.client.id}`, {
      method: "DELETE",
      headers: adminHeaders(),
    });
    expect(revokeClientRes.status).toBe(200);

    const stopProfileRes = await fetch(`${baseUrl}/api/profiles/work-main/stop`, {
      method: "POST",
      headers: adminHeaders(),
    });
    expect(stopProfileRes.status).toBe(200);

    const deleteProfileRes = await fetch(`${baseUrl}/api/profiles/work-main`, {
      method: "DELETE",
      headers: adminHeaders(),
    });
    expect(deleteProfileRes.status).toBe(200);
  });

  it("handles telemetry toggle, privacy JSON export, audit listing, and confirmed guest reset", async () => {
    const initialSettingsRes = await fetch(`${baseUrl}/api/privacy/settings`, {
      headers: adminHeaders(),
    });
    expect(initialSettingsRes.status).toBe(200);
    const initialSettings = (await initialSettingsRes.json()) as {
      settings: { telemetryEnabled: boolean };
    };
    expect(initialSettings.settings.telemetryEnabled).toBe(false);

    const patchSettingsRes = await fetch(`${baseUrl}/api/privacy/settings`, {
      method: "PATCH",
      headers: adminHeaders(),
      body: JSON.stringify({ telemetryEnabled: true }),
    });
    expect(patchSettingsRes.status).toBe(200);
    const updatedSettings = (await patchSettingsRes.json()) as {
      settings: { telemetryEnabled: boolean };
    };
    expect(updatedSettings.settings.telemetryEnabled).toBe(true);

    const exportRes = await fetch(`${baseUrl}/api/privacy/export`, {
      headers: adminHeaders(),
    });
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get("content-disposition")).toContain("attachment");
    const exportBody = (await exportRes.json()) as {
      settings: { telemetryEnabled: boolean };
      dataBoundaryNote: string;
    };
    expect(exportBody.settings.telemetryEnabled).toBe(true);
    expect(exportBody.dataBoundaryNote.length).toBeGreaterThan(0);

    const auditRes = await fetch(`${baseUrl}/api/privacy/audit?limit=10`, {
      headers: adminHeaders(),
    });
    expect(auditRes.status).toBe(200);
    const auditBody = (await auditRes.json()) as { auditLogs: Array<{ action: string }> };
    expect(auditBody.auditLogs.length).toBeGreaterThan(0);

    // Reset requires exact confirmation phrase
    const badReset = await fetch(`${baseUrl}/api/privacy/reset`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ confirm: "WRONG" }),
    });
    expect(badReset.status).toBe(400);

    const okReset = await fetch(`${baseUrl}/api/privacy/reset`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ confirm: "RESET_LOCAL_DATA" }),
    });
    expect(okReset.status).toBe(200);

    const postResetSettings = (await (
      await fetch(`${baseUrl}/api/privacy/settings`, { headers: adminHeaders() })
    ).json()) as { settings: { telemetryEnabled: boolean } };
    expect(postResetSettings.settings.telemetryEnabled).toBe(false);
  });

  it("triggers graceful daemon stop via POST /api/daemon/stop keeping browsers alive", async () => {
    store.createProfile({
      id: "keep-alive",
      name: "Keep Alive",
      userDataDir: path.join(homeDir, "profiles", "keep-alive"),
    });
    await browser.launchProfile("keep-alive");

    const stopRes = await fetch(`${baseUrl}/api/daemon/stop`, {
      method: "POST",
      headers: adminHeaders(),
    });
    expect(stopRes.status).toBe(200);
    expect(await stopRes.json()).toEqual({ stopping: true, browsersPreserved: true });

    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(browser.detachAllCalls).toBeGreaterThanOrEqual(1);
    expect(browser.stoppedProfiles).toEqual([]);
  });

  it("wipes profile disk directory on DELETE /api/profiles/:id and maps malformed % paths to 400", async () => {
    const createRes = await fetch(`${baseUrl}/api/profiles`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ id: "ephemeral-prof", name: "Ephemeral" }),
    });
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { profile: { id: string; userDataDir: string } };

    // Simulate Chromium session cookies stored inside the profile directory.
    fs.mkdirSync(created.profile.userDataDir, { recursive: true });
    const cookieFile = path.join(created.profile.userDataDir, "Cookies");
    fs.writeFileSync(cookieFile, "fake-session-cookie", "utf8");
    expect(fs.existsSync(cookieFile)).toBe(true);

    const delRes = await fetch(`${baseUrl}/api/profiles/ephemeral-prof`, {
      method: "DELETE",
      headers: adminHeaders(),
    });
    expect(delRes.status).toBe(200);
    expect(fs.existsSync(created.profile.userDataDir)).toBe(false);

    // Malformed percent-encoding must return 400 VALIDATION_ERROR instead of 500 URIError.
    const malformedRes = await fetch(`${baseUrl}/api/profiles/%E0%A4%A`, {
      method: "DELETE",
      headers: adminHeaders(),
    });
    expect(malformedRes.status).toBe(400);
    const malformedBody = (await malformedRes.json()) as { error: { code: string } };
    expect(malformedBody.error.code).toBe("VALIDATION_ERROR");
  });

  it("lists, filters, clears blocked companion origins and auto-clears on policy grant, profile delete, and reset", async () => {
    const profileA = store.createProfile({
      id: "prof-a",
      name: "Profile A",
      userDataDir: path.join(homeDir, "profiles", "prof-a"),
    });
    const profileB = store.createProfile({
      id: "prof-b",
      name: "Profile B",
      userDataDir: path.join(homeDir, "profiles", "prof-b"),
    });
    const clientA = store.createClient("Agent A").client;
    const clientB = store.createClient("Agent B").client;

    const nowIso = new Date().toISOString();
    browser.recordBlockedOrigin({
      clientId: clientA.id,
      profileId: profileA.id,
      origin: "https://api.vendor.test",
      resourceTypes: ["fetch", "xhr"],
      count: 3,
      lastSeenAt: nowIso,
    });
    browser.recordBlockedOrigin({
      clientId: clientA.id,
      profileId: profileA.id,
      origin: "https://cdn.vendor.test",
      resourceTypes: ["script"],
      count: 1,
      lastSeenAt: nowIso,
    });
    browser.recordBlockedOrigin({
      clientId: clientB.id,
      profileId: profileB.id,
      origin: "https://metrics.vendor.test",
      resourceTypes: ["fetch"],
      count: 2,
      lastSeenAt: nowIso,
    });

    // Unfiltered GET /api/blocked-origins returns all three entries.
    const allRes = await fetch(`${baseUrl}/api/blocked-origins`, { headers: adminHeaders() });
    expect(allRes.status).toBe(200);
    const allBody = (await allRes.json()) as {
      blockedOrigins: Array<{ clientId: string; profileId: string; origin: string; count: number }>;
    };
    expect(allBody.blockedOrigins).toHaveLength(3);

    // Filtered GET /api/blocked-origins narrows by clientId and profileId.
    const filteredRes = await fetch(
      `${baseUrl}/api/blocked-origins?clientId=${encodeURIComponent(clientA.id)}&profileId=${encodeURIComponent(profileA.id)}`,
      { headers: adminHeaders() }
    );
    expect(filteredRes.status).toBe(200);
    const filteredBody = (await filteredRes.json()) as {
      blockedOrigins: Array<{ origin: string }>;
    };
    expect(filteredBody.blockedOrigins).toHaveLength(2);

    // Granting a matching origin via POST /api/policies clears only that blocked entry.
    const grantRes = await fetch(`${baseUrl}/api/policies`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({
        clientId: clientA.id,
        profileId: profileA.id,
        origin: "https://api.vendor.test",
        readAllowed: true,
        interactMode: "deny",
      }),
    });
    expect(grantRes.status).toBe(201);

    const afterGrantRes = await fetch(`${baseUrl}/api/blocked-origins`, {
      headers: adminHeaders(),
    });
    const afterGrantBody = (await afterGrantRes.json()) as {
      blockedOrigins: Array<{ origin: string }>;
    };
    expect(afterGrantBody.blockedOrigins.map((item) => item.origin)).toEqual([
      "https://metrics.vendor.test",
      "https://cdn.vendor.test",
    ]);

    // Scoped DELETE /api/blocked-origins clears matching client/profile without touching others.
    const scopedDelRes = await fetch(
      `${baseUrl}/api/blocked-origins?clientId=${encodeURIComponent(clientA.id)}`,
      { method: "DELETE", headers: adminHeaders() }
    );
    expect(scopedDelRes.status).toBe(200);
    expect(await scopedDelRes.json()).toEqual({ cleared: true });

    const afterScopedDel = (await (
      await fetch(`${baseUrl}/api/blocked-origins`, { headers: adminHeaders() })
    ).json()) as { blockedOrigins: Array<{ origin: string }> };
    expect(afterScopedDel.blockedOrigins.map((item) => item.origin)).toEqual([
      "https://metrics.vendor.test",
    ]);

    // Deleting a profile clears its tracked blocked origins.
    const delProfileRes = await fetch(`${baseUrl}/api/profiles/${profileB.id}`, {
      method: "DELETE",
      headers: adminHeaders(),
    });
    expect(delProfileRes.status).toBe(200);
    const afterProfileDel = (await (
      await fetch(`${baseUrl}/api/blocked-origins`, { headers: adminHeaders() })
    ).json()) as { blockedOrigins: Array<{ origin: string }> };
    expect(afterProfileDel.blockedOrigins).toHaveLength(0);

    // Guest reset clears any remaining blocked origins.
    browser.recordBlockedOrigin({
      clientId: clientA.id,
      profileId: profileA.id,
      origin: "https://stale.vendor.test",
      resourceTypes: ["image"],
      count: 1,
      lastSeenAt: nowIso,
    });
    const resetRes = await fetch(`${baseUrl}/api/privacy/reset`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ confirm: "RESET_LOCAL_DATA" }),
    });
    expect(resetRes.status).toBe(200);
    const afterReset = (await (
      await fetch(`${baseUrl}/api/blocked-origins`, { headers: adminHeaders() })
    ).json()) as { blockedOrigins: Array<{ origin: string }> };
    expect(afterReset.blockedOrigins).toHaveLength(0);
  });

  it("preserves profile DB state on locked disk cleanup and succeeds on retry for DELETE and Guest Reset", async () => {
    const createA = await fetch(`${baseUrl}/api/profiles`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ id: "locked-prof", name: "Locked Profile" }),
    });
    expect(createA.status).toBe(201);
    const profA = ((await createA.json()) as { profile: { id: string; userDataDir: string } })
      .profile;

    fs.mkdirSync(profA.userDataDir, { recursive: true });
    fs.writeFileSync(path.join(profA.userDataDir, "Cookies"), "signed-in-session", "utf8");

    // Inject an OS file-lock error on DELETE /api/profiles/:id.
    const realRmSync = fs.rmSync.bind(fs);
    let lockedPath: string | null = path.resolve(profA.userDataDir);
    const rmSpy = spyOn(fs, "rmSync").mockImplementation((target, opts) => {
      if (lockedPath && path.resolve(String(target)) === lockedPath) {
        const err = new Error("EBUSY: resource busy or locked") as NodeJS.ErrnoException;
        err.code = "EBUSY";
        throw err;
      }
      return realRmSync(target, opts);
    });

    try {
      const failedDel = await fetch(`${baseUrl}/api/profiles/locked-prof`, {
        method: "DELETE",
        headers: adminHeaders(),
      });
      expect(failedDel.status).toBe(500);
      const failedDelBody = (await failedDel.json()) as { error: { code: string } };
      expect(failedDelBody.error.code).toBe("INTERNAL_ERROR");
      // Profile row and directory must remain intact so the operator can retry safely.
      expect(store.getProfile("locked-prof")).not.toBeNull();
      expect(fs.existsSync(profA.userDataDir)).toBe(true);

      // Clear the lock and retry DELETE -> succeeds and removes both disk and DB row.
      lockedPath = null;
      const retryDel = await fetch(`${baseUrl}/api/profiles/locked-prof`, {
        method: "DELETE",
        headers: adminHeaders(),
      });
      expect(retryDel.status).toBe(200);
      expect(store.getProfile("locked-prof")).toBeNull();
      expect(fs.existsSync(profA.userDataDir)).toBe(false);

      // Now verify the same guarantee for POST /api/privacy/reset with two profiles.
      const createB = await fetch(`${baseUrl}/api/profiles`, {
        method: "POST",
        headers: adminHeaders(),
        body: JSON.stringify({ id: "reset-prof-a", name: "Reset A" }),
      });
      const createC = await fetch(`${baseUrl}/api/profiles`, {
        method: "POST",
        headers: adminHeaders(),
        body: JSON.stringify({ id: "reset-prof-b", name: "Reset B" }),
      });
      expect(createB.status).toBe(201);
      expect(createC.status).toBe(201);
      const profB = ((await createB.json()) as { profile: { userDataDir: string } }).profile;
      const profC = ((await createC.json()) as { profile: { userDataDir: string } }).profile;
      fs.mkdirSync(profB.userDataDir, { recursive: true });
      fs.mkdirSync(profC.userDataDir, { recursive: true });
      fs.writeFileSync(path.join(profC.userDataDir, "Cookies"), "session-b", "utf8");
      await fetch(`${baseUrl}/api/privacy/settings`, {
        method: "PATCH",
        headers: adminHeaders(),
        body: JSON.stringify({ telemetryEnabled: true }),
      });

      lockedPath = path.resolve(profC.userDataDir);
      const failedReset = await fetch(`${baseUrl}/api/privacy/reset`, {
        method: "POST",
        headers: adminHeaders(),
        body: JSON.stringify({ confirm: "RESET_LOCAL_DATA" }),
      });
      expect(failedReset.status).toBe(500);
      // SQLite rows and settings must stay preserved until every profile directory is wiped.
      expect(store.getProfile("reset-prof-b")).not.toBeNull();
      expect(store.getSettings().telemetryEnabled).toBe(true);
      expect(fs.existsSync(profC.userDataDir)).toBe(true);

      lockedPath = null;
      const retryReset = await fetch(`${baseUrl}/api/privacy/reset`, {
        method: "POST",
        headers: adminHeaders(),
        body: JSON.stringify({ confirm: "RESET_LOCAL_DATA" }),
      });
      expect(retryReset.status).toBe(200);
      expect(store.listProfiles()).toHaveLength(0);
      expect(store.getSettings().telemetryEnabled).toBe(false);
      expect(fs.existsSync(profB.userDataDir)).toBe(false);
      expect(fs.existsSync(profC.userDataDir)).toBe(false);
    } finally {
      rmSpy.mockRestore();
    }
  });

  it("serializes concurrent profile launch against DELETE and Guest Reset", async () => {
    const createRes = await fetch(`${baseUrl}/api/profiles`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ id: "race-prof", name: "Race Profile" }),
    });
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as { profile: { id: string; userDataDir: string } })
      .profile;

    const events: string[] = [];
    let releaseLaunch!: () => void;
    const launchGate = new Promise<void>((resolve) => {
      releaseLaunch = resolve;
    });

    const originalLaunch = browser.launchProfile.bind(browser);
    const originalStop = browser.stopProfileBrowser.bind(browser);

    browser.launchProfile = async (profileId, opts) => {
      events.push(`launch:start:${profileId}`);
      await launchGate;
      fs.mkdirSync(created.userDataDir, { recursive: true });
      fs.writeFileSync(path.join(created.userDataDir, "Cookies"), "created-by-launch", "utf8");
      const state = await originalLaunch(profileId, opts);
      events.push(`launch:end:${profileId}`);
      return state;
    };

    browser.stopProfileBrowser = async (profileId) => {
      events.push(`stop:${profileId}`);
      return originalStop(profileId);
    };

    // Start launch and immediately issue DELETE for the same profile.
    const launchPromise = fetch(`${baseUrl}/api/profiles/race-prof/launch`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ headless: true }),
    });
    await Bun.sleep(15);
    const deletePromise = fetch(`${baseUrl}/api/profiles/race-prof`, {
      method: "DELETE",
      headers: adminHeaders(),
    });
    await Bun.sleep(15);

    // DELETE must wait for the in-flight launch to finish before stopping and removing files.
    expect(events).toEqual(["launch:start:race-prof"]);
    releaseLaunch();

    const [launchRes, deleteRes] = await Promise.all([launchPromise, deletePromise]);
    expect(launchRes.status).toBe(200);
    expect(deleteRes.status).toBe(200);
    expect(events).toEqual(["launch:start:race-prof", "launch:end:race-prof", "stop:race-prof"]);
    expect(store.getProfile("race-prof")).toBeNull();
    expect(fs.existsSync(created.userDataDir)).toBe(false);

    // Reverse race: DELETE starts first, concurrent launch waits and fails with 404 without recreating files.
    const createRes2 = await fetch(`${baseUrl}/api/profiles`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ id: "race-prof-2", name: "Race Profile 2" }),
    });
    expect(createRes2.status).toBe(201);
    const created2 = ((await createRes2.json()) as { profile: { id: string; userDataDir: string } })
      .profile;
    fs.mkdirSync(created2.userDataDir, { recursive: true });

    let releaseDeleteStop!: () => void;
    const deleteStopGate = new Promise<void>((resolve) => {
      releaseDeleteStop = resolve;
    });
    browser.launchProfile = async (profileId, opts) => {
      fs.mkdirSync(created2.userDataDir, { recursive: true });
      return originalLaunch(profileId, opts);
    };
    browser.stopProfileBrowser = async (profileId) => {
      await deleteStopGate;
      return originalStop(profileId);
    };

    const deletePromise2 = fetch(`${baseUrl}/api/profiles/race-prof-2`, {
      method: "DELETE",
      headers: adminHeaders(),
    });
    await Bun.sleep(15);
    const launchAfterDeletePromise = fetch(`${baseUrl}/api/profiles/race-prof-2/launch`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ headless: true }),
    });
    await Bun.sleep(15);
    releaseDeleteStop();

    const [deleteRes2, launchAfterDeleteRes] = await Promise.all([
      deletePromise2,
      launchAfterDeletePromise,
    ]);
    expect(deleteRes2.status).toBe(200);
    expect(launchAfterDeleteRes.status).toBe(404);
    expect(fs.existsSync(created2.userDataDir)).toBe(false);
  });

  it("DELETE /api/profiles/:id and Guest Reset abort with 500 if browser shutdown is unconfirmed", async () => {
    const createRes = await fetch(`${baseUrl}/api/profiles`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ id: "stubborn-prof", name: "Stubborn Profile" }),
    });
    expect(createRes.status).toBe(201);
    const created = ((await createRes.json()) as { profile: { id: string; userDataDir: string } })
      .profile;
    fs.mkdirSync(created.userDataDir, { recursive: true });
    fs.writeFileSync(path.join(created.userDataDir, "Cookies"), "live-session", "utf8");

    await browser.launchProfile("stubborn-prof", { headless: true });

    // Simulate a browser that remains running after stopProfileBrowser returns false.
    const originalStop = browser.stopProfileBrowser.bind(browser);
    browser.stopProfileBrowser = async () => false;

    const failedDelete = await fetch(`${baseUrl}/api/profiles/stubborn-prof`, {
      method: "DELETE",
      headers: adminHeaders(),
    });
    expect(failedDelete.status).toBe(500);
    expect(store.getProfile("stubborn-prof")).not.toBeNull();
    expect(fs.existsSync(created.userDataDir)).toBe(true);

    const failedReset = await fetch(`${baseUrl}/api/privacy/reset`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ confirm: "RESET_LOCAL_DATA" }),
    });
    expect(failedReset.status).toBe(500);
    expect(store.getProfile("stubborn-prof")).not.toBeNull();
    expect(fs.existsSync(created.userDataDir)).toBe(true);

    // Once shutdown succeeds, Guest Reset completes cleanly.
    browser.stopProfileBrowser = originalStop;
    const retryReset = await fetch(`${baseUrl}/api/privacy/reset`, {
      method: "POST",
      headers: adminHeaders(),
      body: JSON.stringify({ confirm: "RESET_LOCAL_DATA" }),
    });
    expect(retryReset.status).toBe(200);
    expect(store.listProfiles()).toHaveLength(0);
    expect(fs.existsSync(created.userDataDir)).toBe(false);
  });
});

describe("Admin REST extensions, pause kill-switch, token rotate, and unmanaged attach", () => {
  interface ToolEnvelope {
    isError?: boolean;
    content: Array<{ type: string; text?: string }>;
  }

  function parseToolPayload(result: ToolEnvelope): Record<string, unknown> {
    const text = result.content.find((item) => item.type === "text")?.text ?? "{}";
    return JSON.parse(text) as Record<string, unknown>;
  }

  const tempDirs: string[] = [];
  let daemon: DaemonServer | null = null;
  let store: SqliteStateStore | null = null;
  const openClients: Array<{ client: Client; transport: StreamableHTTPClientTransport }> = [];

  afterEach(async () => {
    while (openClients.length > 0) {
      const entry = openClients.pop();
      if (entry) {
        await entry.client.close().catch(() => {});
        await entry.transport.close().catch(() => {});
      }
    }
    if (daemon) {
      await daemon.stop({ stopBrowsers: false });
      daemon = null;
    }
    if (store) {
      store.close();
      store = null;
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  async function startTestDaemon(): Promise<{
    homeDir: string;
    baseUrl: string;
    adminHeaders: Record<string, string>;
    store: SqliteStateStore;
    browser: FakeBrowserRuntime;
  }> {
    const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-p12-api-"));
    tempDirs.push(homeDir);
    store = new SqliteStateStore(path.join(homeDir, "hansonhub.db"));
    const policy = new PolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
      relayConfig: null,
    });
    await daemon.start();
    const baseUrl = `http://127.0.0.1:${daemon.port}`;
    const adminHeaders = {
      "X-HansonHub-Admin-Token": daemon.adminToken,
      "Content-Type": "application/json",
    };
    return { homeDir, baseUrl, adminHeaders, store, browser };
  }

  async function connectMcp(baseUrl: string, token: string): Promise<Client> {
    const transport = new StreamableHTTPClientTransport(new URL(`${baseUrl}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer ${token}` } },
    });
    const client = new Client({ name: "p12-test", version: "1.0.0" });
    await client.connect(transport);
    openClients.push({ client, transport });
    return client;
  }

  it("only grants new HTTPS sites at Ask under a live operator opt-in", async () => {
    const { baseUrl, adminHeaders, store } = await startTestDaemon();
    const control = (body: unknown) => fetch(`${baseUrl}/api/hub-controls`, {
      method: "PATCH", headers: adminHeaders, body: JSON.stringify(body),
    });
    expect(await (await fetch(`${baseUrl}/api/hub-controls`, { headers: adminHeaders })).json())
      .toEqual({ agentAutoApprove: false, agentAutoApproveExpiresAt: null, headlessMode: true });
    expect((await control({ headlessMode: false })).status).toBe(200);
    expect(store.getSettings().headlessMode).toBe(false);
    expect((await control({ headlessMode: true })).status).toBe(200);
    expect(store.getSettings().headlessMode).toBe(true);
    expect((await control({ agentAutoApprove: "true" })).status).toBe(400);
    expect((await control({ agentAutoApproveExpiresAt: "never" })).status).toBe(400);
    const { client, token } = store.createClient("Scoped");
    const mcp = await connectMcp(baseUrl, token);
    for (const id of ["work", "vault", "hidden"]) {
      store.createProfile({ id, name: id, userDataDir: id, isProtected: id === "vault" });
    }
    const base = { clientId: client.id, profileId: "work" };
    const request = async (origin: string, more: Record<string, string> = {}) => parseToolPayload(
      await mcp.callTool({ name: "request_policy_change", arguments: {
        profileId: "work", origin, requestedTier: "auto", reason: "Inspect this site", ...more,
      } }) as ToolEnvelope
    );
    for (const profileId of ["work", "vault"]) {
      store.upsertPolicy({ ...base, profileId, origin: "https://known.test", readAllowed: true, interactMode: "approve" });
    }
    expect((await request("https://off.test")).code).toBe("FEATURE_DISABLED");
    const expiry = new Date(Date.now() + 60_000).toISOString();
    const config=store.controls.read();
    // Strict Mode makes unlisted profiles and sites invisible, which is what site proposals are for.
    store.controls.save(config.revision,{...config.controls,hub:{...config.controls.hub,strictMode:true},advanced:[client.id],grants:[{...base,until:expiry,remaining:1}]});
    expect((await request("https://new.test", { profileId: "hidden" })).code).toBe("ORIGIN_NOT_ALLOWED");
    expect((await request("https://new.test", { profileId: "vault" })).code).toBe("FORBIDDEN");
    for (const origin of ["http://unsafe.test", "https://*.wild.test", "https://known.test"]) {
      expect((await request(origin)).status).toBe("pending");
    }
    expect((await request("https://action.test", { actionCategory: "scroll" })).status).toBe("pending");
    store.upsertPolicy({ ...base, origin: "https://*.blocked.test", readAllowed: false, interactMode: "deny" });
    expect((await request("https://new.blocked.test")).status).toBe("pending");
    store.upsertPolicyCascadeRule({ scopeLevel: "origin", origin: "https://*.locked.test", tier: "block", locked: true });
    expect((await request("https://new.locked.test")).status).toBe("pending");
    store.upsertPolicyCascadeRule({ scopeLevel: "action", actionCategory: "click", tier: "auto" });
    expect(await request("https://new.test")).toMatchObject({
      status: "approved", grantedTier: "ask", grantedBy: "agent", expiresAt: expiry,
    });
    const grant = store.getActivePolicy(client.id, "work", "https://new.test")!;
    expect(grant).toMatchObject({ readAllowed: true, interactMode: "approve", actionRules: {}, grantedBy: "agent" });
    expect(new PolicyEvaluator(store).evaluateInteraction({
      ...base, currentUrl: grant.origin, actionType: "click", targetHash: "test",
    }).requiresApproval).toBe(true);
    expect(store.listAudit(20).some((entry) => entry.action === "policy.agent_auto_approved")).toBe(true);
    store.revokePolicyById(grant.id);
    expect((await request(grant.origin)).status).toBe("pending");
    await control({ agentAutoApproveExpiresAt: new Date(0).toISOString() });
    expect((await request("https://expired.test")).status).toBe("pending");
    await control({ agentAutoApproveExpiresAt: null });
    store.setPaused(true);
    expect((await request("https://paused.test")).code).toBe("FORBIDDEN");
    store.setPaused(false);
    expect(store.getSettings().agentAutoApprove).toBe(false);
  });

  it("lists unprotected profiles to a client with no grants under opt-out and hides them under Strict Mode", async () => {
    const { baseUrl, store } = await startTestDaemon();
    const { token } = store.createClient("Ungranted");
    store.createProfile({ id: "open", name: "open", userDataDir: "open" });
    store.createProfile({ id: "vault", name: "vault", userDataDir: "vault", isProtected: true });
    const mcp = await connectMcp(baseUrl, token);
    const visible = async () => {
      const payload = parseToolPayload(
        (await mcp.callTool({ name: "list_profiles", arguments: {} })) as ToolEnvelope
      ) as { profiles?: Array<{ profileId: string }> };
      return (payload.profiles ?? []).map((p) => p.profileId).sort();
    };
    // Opt-out default: the open profile is visible, the Protected one never is.
    expect(await visible()).toEqual(["open"]);

    const config = store.controls.read();
    store.controls.save(config.revision, {
      ...config.controls,
      hub: { ...config.controls.hub, strictMode: true },
    });
    expect(await visible()).toEqual([]);

    // Legacy all_non_protected client stays denied under Strict Mode too.
    const { token: broadToken } = store.createClient("LegacyBroad", "all_non_protected");
    const broadMcp = await connectMcp(baseUrl, broadToken);
    const broadPayload = parseToolPayload(
      (await broadMcp.callTool({ name: "list_profiles", arguments: {} })) as ToolEnvelope
    ) as { profiles?: Array<{ profileId: string }> };
    expect(broadPayload.profiles ?? []).toEqual([]);

    // Pause All blocks MCP access even after turning Strict Mode back off.
    store.controls.save(store.controls.read().revision, {
      ...store.controls.read().controls,
      hub: { ...store.controls.read().controls.hub, strictMode: false },
    });
    store.setPaused(true);
    const pausedRes = (await mcp.callTool({ name: "list_profiles", arguments: {} })) as ToolEnvelope;
    expect(pausedRes.isError).toBe(true);
    expect(JSON.stringify(pausedRes.content)).toContain("NODES_PAUSED");
    store.setPaused(false);
    expect(await visible()).toEqual(["open"]);
  });

  it("exposes detectedVaults and update status on /api/status without leaking host paths", async () => {
    const { baseUrl, adminHeaders } = await startTestDaemon();
    const res = await fetch(`${baseUrl}/api/status`, { headers: adminHeaders });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      detectedVaults?: Array<{ id: string; label: string; installed: boolean; executablePath?: string }>;
      update?: unknown;
    };
    const ids = body.detectedVaults?.map((v) => v.id) ?? [];
    expect([...ids].sort()).toEqual([
      "1password",
      "bitwarden",
      "infisical",
      "keepassxc",
    ]);
    // Installed vaults sort ahead of uninstalled ones; tie-breaks lead with 1password / bitwarden.
    const firstUninstalledIdx = (body.detectedVaults ?? []).findIndex((v) => !v.installed);
    if (firstUninstalledIdx !== -1) {
      expect((body.detectedVaults ?? []).slice(firstUninstalledIdx).every((v) => !v.installed)).toBe(true);
    }
    for (const v of body.detectedVaults ?? []) {
      expect(typeof v.installed).toBe("boolean");
      expect(v.executablePath).toBeUndefined();
    }
    expect("update" in body).toBe(true);
  });

  it("adds reviewed sites atomically and rechecks protection, overlaps and client status", async () => {
    const { baseUrl, adminHeaders, store } = await startTestDaemon();
    const clientId = store.createClient("Browser").client.id;
    for (const id of ["work", "other", "protected"]) {
      store.createProfile({ id, name: id, userDataDir: id, isProtected: id === "protected" });
    }
    const save = (ids: string[], origin = "https://app.example.org") =>
      fetch(baseUrl + "/api/policies/add-site", { method: "POST", headers: adminHeaders,
        body: JSON.stringify({ targets: ids.map((profileId) => ({ clientId, profileId })),
          origin, interactMode: "approve", actionRules: { submit: "block" } }) });
    expect((await save(["work", "protected"])).status).toBe(403);
    expect(store.listPolicies()).toHaveLength(0);
    expect((await save(["work", "other"])).status).toBe(201);
    expect(store.listPolicies()).toHaveLength(2);
    expect((await save(["work"], "https://*.example.org")).status).toBe(403);
    store.revokeClient(clientId);
    expect((await save(["other"], "https://new.example.org")).status).toBe(403);
  });

  it("rejects retired presets and keeps batch grants atomic", async () => {
    const { baseUrl, adminHeaders, store } = await startTestDaemon();
    const clientId = store.createClient("Preset").client.id;
    store.createProfile({ id: "work", name: "Work", userDataDir: "work" });
    const base = { clientId, profileId: "work" };
    const deny = store.upsertPolicy({ ...base, origin: "https://*.google.com", readAllowed: false,
      interactMode: "deny", actionRules: { screenshot: "block" }, expiresAt: new Date(0).toISOString() });
    const response = await fetch(`${baseUrl}/api/policies/apply-preset`, {
      method: "POST", headers: adminHeaders, body: JSON.stringify({ ...base, presetId: "google-apps" }),
    });
    expect(response.ok).toBe(false);
    expect(store.listPolicies()).toEqual([deny]);
    const row = { ...base, readAllowed: true, interactMode: "approve" as const };
    expect(() => store.applyPolicyPreset([{ ...row, origin: "https://first.test" }, { ...row, origin: "bad" }])).toThrow();
    expect(store.listPolicies()).toEqual([deny]);
  });

  it("sources DAEMON_VERSION from package.json, supports token rotation, and enforces global pause kill-switch on MCP", async () => {
    expect(DAEMON_VERSION).toBe(packageJson.version);
    const { baseUrl, adminHeaders, store: dbStore } = await startTestDaemon();

    const statusRes = await fetch(`${baseUrl}/api/status`, { headers: adminHeaders });
    expect(statusRes.status).toBe(200);
    const statusJson = (await statusRes.json()) as { version: string; paused: boolean };
    expect(statusJson.version).toBe(packageJson.version);
    expect(statusJson.paused).toBe(false);

    const createClientRes = await fetch(`${baseUrl}/api/clients`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "Blind Agent" }),
    });
    expect(createClientRes.status).toBe(201);
    const created = (await createClientRes.json()) as {
      client: { id: string; tokenPrefix: string };
      token: string;
    };

    const mcpBeforeRotate = await connectMcp(baseUrl, created.token);
    const emptyProfiles = parseToolPayload(
      (await mcpBeforeRotate.callTool({ name: "list_profiles", arguments: {} })) as ToolEnvelope
    );
    expect(emptyProfiles.profiles).toEqual([]);
    expect(String(emptyProfiles.hint)).toContain("hansonhub allow");
    expect(String(emptyProfiles.hint)).toContain("https://hansonhub.dev/portal/");
    expect(String(emptyProfiles.hint)).toContain(baseUrl);

    const profRes = await fetch(`${baseUrl}/api/profiles`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ id: "work", name: "Work" }),
    });
    expect(profRes.status).toBe(201);

    const grantRes = await fetch(`${baseUrl}/api/policies`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        clientId: created.client.id,
        profileId: "work",
        origin: "https://app.example.com",
        readAllowed: true,
        interactMode: "approve",
        actionRules: { submit: "ask", account_delete: "block" },
      }),
    });
    expect(grantRes.status).toBe(201);

    const rotateRes = await fetch(`${baseUrl}/api/clients/${created.client.id}/rotate`, {
      method: "POST",
      headers: adminHeaders,
    });
    expect(rotateRes.status).toBe(200);
    const rotated = (await rotateRes.json()) as {
      client: { id: string; tokenPrefix: string };
      token: string;
    };
    expect(rotated.client.id).toBe(created.client.id);
    expect(rotated.token).not.toBe(created.token);

    const oldTokenCheck = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${created.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
    });
    expect(oldTokenCheck.status).toBe(401);

    const mcpAfterRotate = await connectMcp(baseUrl, rotated.token);
    const visibleAfterRotate = parseToolPayload(
      (await mcpAfterRotate.callTool({ name: "list_profiles", arguments: {} })) as ToolEnvelope
    );
    expect((visibleAfterRotate.profiles as Array<{ profileId: string }>).length).toBe(1);

    const pauseRes = await fetch(`${baseUrl}/api/pause`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ paused: true }),
    });
    expect(pauseRes.status).toBe(200);
    expect(((await pauseRes.json()) as { paused: boolean }).paused).toBe(true);

    const statusPaused = (await (
      await fetch(`${baseUrl}/api/status`, { headers: adminHeaders })
    ).json()) as { paused: boolean };
    expect(statusPaused.paused).toBe(true);

    const pausedCall = (await mcpAfterRotate.callTool({
      name: "list_profiles",
      arguments: {},
    })) as ToolEnvelope;
    expect(pausedCall.isError).toBe(true);
    const pausedPayload = parseToolPayload(pausedCall);
    expect(pausedPayload.code).toBe("FORBIDDEN");
    expect(pausedPayload.reasonCode).toBe("NODES_PAUSED");

    await fetch(`${baseUrl}/api/pause`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ paused: false }),
    });
    const resumedCall = (await mcpAfterRotate.callTool({
      name: "list_profiles",
      arguments: {},
    })) as ToolEnvelope;
    expect(resumedCall.isError).not.toBe(true);
    expect(dbStore.listAudit(20).some((row) => row.reasonCode === "NODES_PAUSED")).toBe(true);
  });

  it("supports profile PATCH, client scope, companion presets, clear-cookies, and unlink-safe unmanaged attach", async () => {
    const { baseUrl, adminHeaders, browser } = await startTestDaemon();

    const presetsRes = await fetch(`${baseUrl}/api/companion-presets`, { headers: adminHeaders });
    expect(presetsRes.status).toBe(200);
    const presetsJson = (await presetsRes.json()) as { presets: Array<{ id: string }> };
    const presetIds = presetsJson.presets.map((p) => p.id);
    expect(presetIds).toContain("google-photos");


    await fetch(`${baseUrl}/api/profiles`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ id: "main", name: "Main" }),
    });

    const patchRes = await fetch(`${baseUrl}/api/profiles/main`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        autoLaunch: true,
        browseMode: "open_browsing",
        stagingEnabled: true,
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      profile: { autoLaunch: boolean; browseMode: string; stagingEnabled: boolean };
    };
    expect(patched.profile.autoLaunch).toBe(true);
    expect(patched.profile.browseMode).toBe("open_browsing");
    expect(patched.profile.stagingEnabled).toBe(true);

    const clientCreated = (await (
      await fetch(`${baseUrl}/api/clients`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ name: "Helper" }),
      })
    ).json()) as { client: { id: string } };

    const scopeRes = await fetch(`${baseUrl}/api/clients/${clientCreated.client.id}/scope`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ scopeMode: "all_non_protected" }),
    });
    expect(scopeRes.status).toBe(200);
    expect(
      ((await scopeRes.json()) as { client: { scopeMode: string } }).client.scopeMode
    ).toBe("all_non_protected");

    const applyPresetRes = await fetch(`${baseUrl}/api/policies/apply-preset`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        clientId: clientCreated.client.id,
        profileId: "main",
        presetId: "github",
        interactMode: "approve",
      }),
    });
    expect(applyPresetRes.ok).toBe(false);
    await browser.launchProfile("main");
    const clearCookiesRes = await fetch(`${baseUrl}/api/profiles/main/clear-cookies`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ origin: "https://github.com/settings" }),
    });
    expect(clearCookiesRes.status).toBe(200);
    expect(browser.clearedCookies).toEqual([{ profileId: "main", origin: "https://github.com" }]);

    const externalDir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-external-chrome-"));
    tempDirs.push(externalDir);
    const sentinelFile = path.join(externalDir, "Local State");
    fs.writeFileSync(sentinelFile, '{"important":"user-chrome-data"}', "utf8");

    const attachRes = await fetch(`${baseUrl}/api/profiles/attach`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        id: "my-chrome",
        name: "My External Chrome",
        userDataDir: externalDir,
        cdpUrl: "http://127.0.0.1:9222",
      }),
    });
    expect(attachRes.status).toBe(201);
    const attached = (await attachRes.json()) as {
      profile: { id: string; unmanaged: boolean; cdpUrl: string };
    };
    expect(attached.profile.unmanaged).toBe(true);
    expect(attached.profile.cdpUrl).toBe("http://127.0.0.1:9222");

    const deleteRes = await fetch(`${baseUrl}/api/profiles/my-chrome`, {
      method: "DELETE",
      headers: adminHeaders,
    });
    expect(deleteRes.status).toBe(200);
    expect(fs.existsSync(sentinelFile)).toBe(true);
    expect(browser.detachedProfiles).toContain("my-chrome");
    expect(browser.stoppedProfiles).not.toContain("my-chrome");
  });

  it("PATCH /api/policies and PATCH /api/policies/:id update base tier without dropping actionRules or expiresAt (HH-35)", async () => {
    const { baseUrl, adminHeaders } = await startTestDaemon();

    const profileRes = await fetch(`${baseUrl}/api/profiles`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ id: "work", name: "Work" }),
    });
    expect(profileRes.status).toBe(201);

    const clientRes = await fetch(`${baseUrl}/api/clients`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ name: "Claude" }),
    });
    expect(clientRes.status).toBe(201);
    const createdClient = (await clientRes.json()) as { client: { id: string } };
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const grantRes = await fetch(`${baseUrl}/api/policies`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        clientId: createdClient.client.id,
        profileId: "work",
        origin: "https://app.example.com",
        readAllowed: true,
        interactMode: "approve",
        actionRules: { click: "auto", submit: "block" },
        expiresAt,
      }),
    });
    expect(grantRes.status).toBe(201);
    const granted = (await grantRes.json()) as {
      policy: {
        id: string;
        interactMode: string;
        actionRules: Record<string, string>;
        expiresAt: string | null;
      };
    };

    // PATCH /api/policies updates base tier while preserving actionRules and expiresAt.
    const patchRes = await fetch(`${baseUrl}/api/policies`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({
        clientId: createdClient.client.id,
        profileId: "work",
        origin: "https://app.example.com",
        readAllowed: true,
        interactMode: "allow",
      }),
    });
    expect(patchRes.status).toBe(200);
    const patched = (await patchRes.json()) as {
      policy: {
        id: string;
        interactMode: string;
        actionRules: Record<string, string>;
        expiresAt: string | null;
      };
    };
    expect(patched.policy.id).toBe(granted.policy.id);
    expect(patched.policy.interactMode).toBe("allow");
    expect(patched.policy.actionRules).toEqual({ click: "auto", submit: "block" });
    expect(patched.policy.expiresAt).toBe(expiresAt);

    // PATCH /api/policies/:id also preserves actionRules and expiresAt.
    const patchByIdRes = await fetch(`${baseUrl}/api/policies/${granted.policy.id}`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ interactMode: "deny" }),
    });
    expect(patchByIdRes.status).toBe(200);
    const patchedById = (await patchByIdRes.json()) as {
      policy: {
        id: string;
        readAllowed: boolean;
        interactMode: string;
        actionRules: Record<string, string>;
        expiresAt: string | null;
      };
    };
    expect(patchedById.policy.readAllowed).toBe(true);
    expect(patchedById.policy.interactMode).toBe("deny");
    expect(patchedById.policy.actionRules).toEqual({ click: "auto", submit: "block" });
    expect(patchedById.policy.expiresAt).toBe(expiresAt);
  });
});
