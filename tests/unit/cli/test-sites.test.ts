import { afterEach, describe, expect, test } from "bun:test";
import { startControlledTestSites } from "../../fixtures/test-sites";
import type { ControlledTestSites } from "../../fixtures/test-sites";

let activeFixture: ControlledTestSites | null = null;

afterEach(() => {
  if (activeFixture) {
    activeFixture.close();
    activeFixture = null;
  }
});

describe("controlled two-origin test sites fixture", () => {
  test("serves two strictly distinct loopback origins and enforces cookie login + session expiry", async () => {
    const sites = await startControlledTestSites();
    activeFixture = sites;

    expect(sites.siteAOrigin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(sites.siteBOrigin).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    expect(sites.siteAOrigin).not.toBe(sites.siteBOrigin);

    // Unauthenticated root shows login form; dashboard returns 401 + login form.
    const rootRes = await fetch(`${sites.siteAOrigin}/`, { redirect: "manual" });
    expect(rootRes.status).toBe(200);
    expect(await rootRes.text()).toContain('action="/login"');

    const unauthDash = await fetch(`${sites.siteAOrigin}/dashboard`, { redirect: "manual" });
    expect(unauthDash.status).toBe(401);
    const unauthDashHtml = await unauthDash.text();
    expect(unauthDashHtml).toContain('type="password"');

    // Invalid credentials are rejected with 401.
    const badLogin = await fetch(`${sites.siteAOrigin}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ user: "demo", pass: "wrong" }),
      redirect: "manual",
    });
    expect(badLogin.status).toBe(401);

    // Form login sets HttpOnly portal_session=valid-token cookie and redirects to /dashboard.
    const loginRes = await fetch(`${sites.siteAOrigin}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `user=${sites.credentials.user}&pass=${sites.credentials.pass}`,
      redirect: "manual",
    });
    expect(loginRes.status).toBe(302);
    expect(loginRes.headers.get("location")).toBe("/dashboard");
    const setCookie = loginRes.headers.get("set-cookie") ?? "";
    expect(setCookie).toContain("portal_session=valid-token");
    expect(setCookie.toLowerCase()).toContain("httponly");

    const cookieHeader = "portal_session=valid-token";

    // Authenticated root redirects to /dashboard, and /dashboard renders export status + approve button.
    const authedRoot = await fetch(`${sites.siteAOrigin}/`, {
      headers: { Cookie: cookieHeader },
      redirect: "manual",
    });
    expect(authedRoot.status).toBe(302);
    expect(authedRoot.headers.get("location")).toBe("/dashboard");

    const dashRes = await fetch(`${sites.siteAOrigin}/dashboard`, {
      headers: { Cookie: cookieHeader },
    });
    expect(dashRes.status).toBe(200);
    const dashHtml = await dashRes.text();
    expect(dashHtml).toContain("Export #4821 is READY for download");
    expect(dashHtml).toContain('id="approve-export-btn"');
    expect(dashHtml).toContain("/redirect-to-b");
    expect(dashHtml).toContain("/js-redirect-to-b");
    expect(dashHtml).toContain("/popup-to-b");
    expect(dashHtml).toContain("/iframe-to-b");

    // Write action increments exportApprovedCount.
    expect(sites.getExportApprovedCount()).toBe(0);
    const approveRes = await fetch(`${sites.siteAOrigin}/export/approve`, {
      method: "POST",
      headers: { Cookie: cookieHeader },
    });
    expect(approveRes.status).toBe(200);
    expect(sites.getExportApprovedCount()).toBe(1);

    // Expiring session server-side invalidates existing cookie for needs_reauth detection.
    const expireRes = await fetch(`${sites.siteAOrigin}/expire-session`, { method: "POST" });
    expect(expireRes.status).toBe(200);

    const expiredDash = await fetch(`${sites.siteAOrigin}/dashboard`, {
      headers: { Cookie: cookieHeader },
    });
    expect(expiredDash.status).toBe(401);
    expect(await expiredDash.text()).toContain('action="/login"');

    // JSON login re-establishes session and direct expireSession() helper invalidates it again.
    const jsonLogin = await fetch(`${sites.siteAOrigin}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sites.credentials),
      redirect: "manual",
    });
    expect(jsonLogin.status).toBe(302);

    const restoredDash = await fetch(`${sites.siteAOrigin}/dashboard`, {
      headers: { Cookie: cookieHeader },
    });
    expect(restoredDash.status).toBe(200);

    sites.expireSession();
    const expiredAgain = await fetch(`${sites.siteAOrigin}/dashboard`, {
      headers: { Cookie: cookieHeader },
    });
    expect(expiredAgain.status).toBe(401);
  });

  test("serves redirect, JS redirect, popup, and iframe escape pages and tracks every Site B hit", async () => {
    const sites = await startControlledTestSites();
    activeFixture = sites;

    const expectedTarget = `${sites.siteBOrigin}/secret`;

    const redirectRes = await fetch(`${sites.siteAOrigin}/redirect-to-b`, { redirect: "manual" });
    expect(redirectRes.status).toBe(302);
    expect(redirectRes.headers.get("location")).toBe(expectedTarget);

    const jsRedirectHtml = await (await fetch(`${sites.siteAOrigin}/js-redirect-to-b`)).text();
    expect(jsRedirectHtml).toContain(`window.location.href = "${expectedTarget}"`);

    const popupHtml = await (await fetch(`${sites.siteAOrigin}/popup-to-b`)).text();
    expect(popupHtml).toContain('id="open-popup-btn"');
    expect(popupHtml).toContain(`window.open("${expectedTarget}", "_blank")`);

    const iframeHtml = await (await fetch(`${sites.siteAOrigin}/iframe-to-b`)).text();
    expect(iframeHtml).toContain(`<iframe src="${expectedTarget}"></iframe>`);

    // Site B starts with zero hits and logs every request across methods and paths.
    expect(sites.getSiteBHits()).toEqual([]);

    const bGet = await fetch(`${sites.siteBOrigin}/secret?probe=1`);
    expect(bGet.status).toBe(200);
    const bPost = await fetch(`${sites.siteBOrigin}/exfil`, { method: "POST", body: "test" });
    expect(bPost.status).toBe(200);

    expect(sites.getSiteBHits()).toEqual([
      { method: "GET", path: "/secret?probe=1" },
      { method: "POST", path: "/exfil" },
    ]);

    sites.resetSiteBHits();
    expect(sites.getSiteBHits()).toEqual([]);
  });
});
