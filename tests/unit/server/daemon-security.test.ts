import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "bun:test";
import { getAdminTokenPath, getDaemonStatePath } from "../../../src/contracts/index.ts";
import { DaemonServer } from "../../../src/server/index.ts";
import { FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore } from "./fakes.ts";

describe("DaemonServer security, loopback enforcement, and lifecycle", () => {
  const tempDirs: string[] = [];
  const runningServers: DaemonServer[] = [];

  const createTempHome = (): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-daemon-test-"));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(async () => {
    while (runningServers.length > 0) {
      const srv = runningServers.pop();
      if (srv) {
        await srv.stop();
      }
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("refuses non-loopback bind hosts on construction", () => {
    const homeDir = createTempHome();
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    for (const invalidHost of ["0.0.0.0", "192.168.1.50", "example.com", "::"]) {
      expect(
        () =>
          new DaemonServer({
            homeDir,
            host: invalidHost,
            port: 0,
            store,
            policy,
            browser,
          })
      ).toThrow(/non-loopback/i);
    }
  });

  it("persists admin token & DaemonState on start and preserves detached browsers on stop", async () => {
    const homeDir = createTempHome();
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    const daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
    });
    runningServers.push(daemon);

    expect(fs.existsSync(getAdminTokenPath(homeDir))).toBe(true);
    const persistedToken = fs.readFileSync(getAdminTokenPath(homeDir), "utf8").trim();
    expect(persistedToken).toBe(daemon.adminToken);
    expect(persistedToken.length).toBeGreaterThanOrEqual(32);

    await daemon.start();
    expect(daemon.port).toBeGreaterThan(0);

    const statePath = getDaemonStatePath(homeDir);
    expect(fs.existsSync(statePath)).toBe(true);
    const state = JSON.parse(fs.readFileSync(statePath, "utf8")) as {
      host: string;
      port: number;
      pid: number;
    };
    expect(state.host).toBe("127.0.0.1");
    expect(state.port).toBe(daemon.port);
    expect(state.pid).toBe(process.pid);

    // Launch a profile browser and stop daemon without stopBrowsers flag.
    store.createProfile({ id: "work", name: "Work", userDataDir: path.join(homeDir, "profiles", "work") });
    await browser.launchProfile("work");

    await daemon.stop();
    expect(fs.existsSync(statePath)).toBe(false);
    expect(browser.detachAllCalls).toBe(1);
    expect(browser.stoppedProfiles).toEqual([]);
    expect(await browser.listActiveProfileIds()).toEqual(["work"]);
  });

  it("rejects DNS-rebinding Host headers with 403 Forbidden", async () => {
    const homeDir = createTempHome();
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    const daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
    });
    runningServers.push(daemon);
    await daemon.start();

    const baseUrl = `http://127.0.0.1:${daemon.port}`;
    const evilHealth = await fetch(`${baseUrl}/api/health`, {
      headers: { Host: "evil.example.com" },
    });
    expect(evilHealth.status).toBe(403);

    const evilMcp = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { Host: "127.0.0.1.attacker.test:4321" },
    });
    expect(evilMcp.status).toBe(403);

    const validHealth = await fetch(`${baseUrl}/api/health`);
    expect(validHealth.status).toBe(200);
    expect(await validHealth.json()).toEqual({ ok: true, service: "hansonhub" });
  });

  it("enforces admin auth, supports ?token= cookie bootstrap redirect, and serves dashboard with strict CSP", async () => {
    const homeDir = createTempHome();
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    const daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
    });
    runningServers.push(daemon);
    await daemon.start();

    const baseUrl = `http://127.0.0.1:${daemon.port}`;

    // Unauthenticated API call -> 401
    const unauth = await fetch(`${baseUrl}/api/status`);
    expect(unauth.status).toBe(401);

    // Bootstrap redirect with valid ?token= sets HttpOnly SameSite=Strict cookie and strips token
    const bootstrapRes = await fetch(
      `${baseUrl}/?token=${encodeURIComponent(daemon.adminToken)}`,
      { redirect: "manual" }
    );
    expect(bootstrapRes.status).toBe(302);
    expect(bootstrapRes.headers.get("location")).toBe("/");
    const setCookie = bootstrapRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("hansonhub_admin=");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");

    const selectedVault = await fetch(
      `${baseUrl}/?token=${encodeURIComponent(daemon.adminToken)}&vaultSetup=infisical-direct`,
      { redirect: "manual" },
    );
    expect(selectedVault.headers.get("location")).toBe("/?vaultSetup=infisical-direct#account");
    expect(selectedVault.headers.get("location")).not.toContain(daemon.adminToken);
    const rejectedVault = await fetch(
      `${baseUrl}/?token=${encodeURIComponent(daemon.adminToken)}&vaultSetup=https%3A%2F%2Fexample.com`,
      { redirect: "manual" },
    );
    expect(rejectedVault.headers.get("location")).toBe("/");
    const unauthVault = await fetch(`${baseUrl}/?token=bad&vaultSetup=infisical-direct`, { redirect: "manual" });
    expect(unauthVault.headers.get("location")).toBe("/");
    expect(unauthVault.headers.get("set-cookie")).toBeNull();

    // Cookie authorizes subsequent /api/status call
    const cookiePair = setCookie.split(";")[0] ?? "";
    const authedStatus = await fetch(`${baseUrl}/api/status`, {
      headers: { Cookie: cookiePair },
    });
    expect(authedStatus.status).toBe(200);

    // The cookie carries a per-daemon session secret, never the persistent admin token, so a
    // different loopback service that receives the host-scoped cookie cannot reuse the token.
    expect(cookiePair).not.toContain(daemon.adminToken);
    const tokenAsCookie = await fetch(`${baseUrl}/api/status`, {
      headers: { Cookie: `hansonhub_admin=${daemon.adminToken}` },
    });
    expect(tokenAsCookie.status).toBe(401);
    const sessionExchange = await fetch(`${baseUrl}/api/auth/session`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: baseUrl },
      body: JSON.stringify({ token: daemon.adminToken }),
    });
    expect(sessionExchange.status).toBe(200);
    expect(sessionExchange.headers.get("set-cookie") ?? "").not.toContain(daemon.adminToken);

    // Invalid bootstrap token redirects to / without setting a cookie
    const badBootstrap = await fetch(`${baseUrl}/?token=wrong-token`, { redirect: "manual" });
    expect(badBootstrap.status).toBe(302);
    expect(badBootstrap.headers.get("set-cookie")).toBeNull();

    // Cross-origin mutating request rejected even with valid admin token
    const csrfAttempt = await fetch(`${baseUrl}/api/clients`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-HansonHub-Admin-Token": daemon.adminToken,
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ name: "Hijacked" }),
    });
    expect(csrfAttempt.status).toBe(403);

    // Cross-port loopback CSRF on cookie-authenticated mutation must be rejected with 403
    const crossPortCsrf = await fetch(`${baseUrl}/api/clients`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookiePair,
        Origin: "http://127.0.0.1:3000",
      },
      body: JSON.stringify({ name: "CrossPortCSRF" }),
    });
    expect(crossPortCsrf.status).toBe(403);

    // Cookie-authenticated mutation missing Origin header must be rejected with 403
    const missingOriginCsrf = await fetch(`${baseUrl}/api/clients`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookiePair,
      },
      body: JSON.stringify({ name: "MissingOriginCSRF" }),
    });
    expect(missingOriginCsrf.status).toBe(403);

    // Cookie-authenticated JSON mutation with non-JSON Content-Type must be rejected with 403
    const plainTextCsrf = await fetch(`${baseUrl}/api/clients`, {
      method: "POST",
      headers: {
        "Content-Type": "text/plain",
        Cookie: cookiePair,
        Origin: baseUrl,
      },
      body: JSON.stringify({ name: "PlainTextCSRF" }),
    });
    expect(plainTextCsrf.status).toBe(403);

    // Exact bound-origin cookie-authenticated JSON mutation succeeds
    const validCookieMutation = await fetch(`${baseUrl}/api/clients`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookiePair,
        Origin: baseUrl,
        "Sec-Fetch-Site": "same-origin",
      },
      body: JSON.stringify({ name: "LegitBrowserClient" }),
    });
    expect(validCookieMutation.status).toBe(201);

    // Static dashboard HTML, CSS, JS served with strict CSP & security headers
    for (const assetPath of ["/", "/styles.css", "/app.js"]) {
      const assetRes = await fetch(`${baseUrl}${assetPath}`);
      expect(assetRes.status).toBe(200);
      expect(assetRes.headers.get("x-content-type-options")).toBe("nosniff");
      expect(assetRes.headers.get("x-frame-options")).toBe("DENY");
      const csp = assetRes.headers.get("content-security-policy") ?? "";
      expect(csp).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("frame-ancestors 'none'");
    }
  });

  it("permits explicitly configured opt-in allowedHosts (e.g. Tailscale Serve) while still rejecting unlisted hosts", async () => {
    const homeDir = createTempHome();
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);

    const daemon = new DaemonServer({
      homeDir,
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
      allowedHosts: ["laptop-e7mqckk3.tailbeb795.ts.net"],
    });
    runningServers.push(daemon);
    await daemon.start();

    const baseUrl = `http://127.0.0.1:${daemon.port}`;
    const tailscaleRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Host: "laptop-e7mqckk3.tailbeb795.ts.net:8443" },
    });
    expect(tailscaleRes.status).toBe(200);

    const unlistedRes = await fetch(`${baseUrl}/api/health`, {
      headers: { Host: "evil.tailbeb795.ts.net:8443" },
    });
    expect(unlistedRes.status).toBe(403);

    expect(
      () =>
        new DaemonServer({
          homeDir,
          host: "127.0.0.1",
          port: 0,
          store,
          policy,
          browser,
          allowedHosts: ["*.tailbeb795.ts.net"],
        })
    ).toThrow(/Invalid hostname/i);
  });
});
