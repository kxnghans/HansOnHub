import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { DaemonServer } from "../../../src/server/index.ts";
import { FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore } from "./fakes.ts";

describe("Admin REST API CRUD, approvals, privacy export, and telemetry toggle", () => {
  let homeDir: string;
  let store: FakeStateStore;
  let policy: FakePolicyEvaluator;
  let browser: FakeBrowserRuntime;
  let daemon: DaemonServer;
  let baseUrl: string;

  const adminHeaders = (extra?: Record<string, string>): Record<string, string> => ({
    "X-Hanson-Admin-Token": daemon.adminToken,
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
    expect(cookie).toContain("hanson_admin=");

    const statusRes = await fetch(`${baseUrl}/api/status`, {
      headers: { Cookie: cookie },
    });
    expect(statusRes.status).toBe(200);
    const statusBody = (await statusRes.json()) as {
      ok: boolean;
      onboarding: { mcpHttpUrl: string; snippets: { streamableHttpJson: string } };
    };
    expect(statusBody.ok).toBe(true);
    expect(statusBody.onboarding.mcpHttpUrl).toBe(`${baseUrl}/mcp`);
    expect(statusBody.onboarding.snippets.streamableHttpJson).toContain(`${baseUrl}/mcp`);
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
});
