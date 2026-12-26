import { removeDirWithRetry } from "../fixtures/cleanup";
import { localLogin, verifiedAccount, type LocalVault } from "../../src/browser/local-login";
import { discoverBrowser } from "../../src/browser/discovery";
import { afterAll, describe, expect, it } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Server, ServerWebSocket } from "bun";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { chromium } from "playwright-core";
import { startLocalDaemon, type LocalDaemonHandle } from "../../src/bootstrap.ts";
import { isProcessAlive } from "../../src/browser/index.ts";
import { HansonAdminClient } from "../../src/cli/client.ts";
import { runDoctor } from "../../src/cli/doctor.ts";
import {
  RELAY_REQUEST_HEADER_ALLOWLIST,
  RELAY_SECRET_HEADER,
  type RelayMcpRequestFrame,
  type RelayMcpResponseFrame,
} from "../../src/contracts/relay.ts";
import { startControlledTestSites, type ControlledTestSites } from "../fixtures/test-sites.ts";

interface ToolCallEnvelope {
  isError?: boolean;
  content: Array<
    | { type: "text"; text: string }
    | { type: "image"; data: string; mimeType: string }
    | { type: string }
  >;
}

/**
 * Parse the JSON text payload returned by HansOnHub MCP tools.
 */
function parseToolJson(result: ToolCallEnvelope): Record<string, unknown> {
  const textBlock = result.content.find(
    (entry): entry is { type: "text"; text: string } => entry.type === "text"
  );
  expect(textBlock).toBeDefined();
  return JSON.parse(textBlock?.text ?? "{}") as Record<string, unknown>;
}

/**
 * Connect an official MCP SDK client over Streamable HTTP using a client Bearer token.
 */
async function connectMcpClient(mcpUrl: string, bearerToken: string): Promise<{
  client: Client;
  transport: StreamableHTTPClientTransport;
}> {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${bearerToken}`,
      },
    },
  });

  const client = new Client({ name: "hanson-e2e-client", version: "0.1.0" });
  await client.connect(transport);
  return { client, transport };
}

/**
 * Wait for a test-owned browser process to exit after daemon shutdown, falling back to
 * termination if it outlives graceful stop so Windows releases Chromium user-data file locks.
 */
async function ensureProcessExited(pid: number | null, timeoutMs = 5_000): Promise<void> {
  if (!pid || !isProcessAlive(pid)) {
    return;
  }
  const gracefulDeadline = Date.now() + Math.min(1_500, timeoutMs);
  while (Date.now() < gracefulDeadline && isProcessAlive(pid)) {
    await Bun.sleep(50);
  }
  if (isProcessAlive(pid)) {
    try {
      process.kill(pid);
    } catch {
      // Process may have exited between the liveness probe and signal delivery.
    }
    const termDeadline = Date.now() + Math.max(1_000, Math.floor(timeoutMs / 2));
    while (Date.now() < termDeadline && isProcessAlive(pid)) {
      await Bun.sleep(50);
    }
    if (isProcessAlive(pid)) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Process exited between liveness probe and SIGKILL.
      }
      const hardDeadline = Date.now() + Math.max(1_000, Math.floor(timeoutMs / 2));
      while (Date.now() < hardDeadline && isProcessAlive(pid)) {
        await Bun.sleep(50);
      }
    }
  }
}

/**
 * Simulate an operator manually signing in inside the dedicated Chromium profile
 * without ever passing credentials through HansOnHub's MCP or SQLite boundaries.
 */
async function performOperatorBrowserSignIn(params: {
  cdpPort: number;
  siteAOrigin: string;
  user: string;
  pass: string;
}): Promise<void> {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${params.cdpPort}`);
  try {
    const context = browser.contexts()[0] ?? (await browser.newContext());
    // Reuse Chromium's initial operator tab when present so operator sign-in stays
    // separate from agent-owned tabs and context-level popup guards.
    const existingOperatorPage = context.pages()[0];
    const createdPage = existingOperatorPage ? null : await context.newPage();
    const page = existingOperatorPage ?? createdPage;
    if (!page) {
      throw new Error("Operator browser page unavailable");
    }
    await page.goto(`${params.siteAOrigin}/`, { waitUntil: "domcontentloaded" });
    await page.fill("#user", params.user);
    await page.fill("#pass", params.pass);
    await Promise.all([
      page.waitForURL((url) => url.pathname === "/dashboard"),
      page.click("#login-btn"),
    ]);
    const statusText = await page.locator("#export-status").textContent();
    expect(statusText).toContain("Export #4821 is READY for download");
    if (createdPage) {
      await createdPage.close();
    }
  } finally {
    // Disconnect CDP only; detached Chromium remains running with the HttpOnly cookie.
    await browser.close();
  }
}

/**
 * Turn on Strict Mode (site opt-in allowlist) over the admin API. These scenarios assert default-deny
 * isolation, which the opt-out default intentionally relaxes.
 */
async function enableStrictMode(port: number, adminToken: string): Promise<void> {
  const url = `http://127.0.0.1:${port}/api/controls`;
  const headers = { "X-HansonHub-Admin-Token": adminToken, "Content-Type": "application/json" };
  const current = (await (await fetch(url, { headers })).json()) as {
    revision: number;
    controls: { hub: Record<string, unknown> } & Record<string, unknown>;
  };
  const res = await fetch(url, {
    method: "PUT",
    headers,
    body: JSON.stringify({
      revision: current.revision,
      controls: { ...current.controls, hub: { ...current.controls.hub, strictMode: true } },
    }),
  });
  if (!res.ok) throw new Error(`enableStrictMode failed: ${res.status}`);
}

describe("Phase 1 Local MVP End-to-End Proof", () => {
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-e2e-"));
  let sites: ControlledTestSites | null = null;
  let activeDaemon: LocalDaemonHandle | null = null;
  const openClients: Array<{ client: Client; transport: StreamableHTTPClientTransport }> = [];
  let launchedBrowserPid: number | null = null;
  const prevAllowLoopback = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
  process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = "1";

  const closeAllMcpClients = async (): Promise<void> => {
    while (openClients.length > 0) {
      const entry = openClients.pop();
      if (!entry) {
        continue;
      }
      await entry.client.close().catch(() => {});
      await entry.transport.close().catch(() => {});
    }
  };

  afterAll(async () => {
    const teardownErrors: unknown[] = [];

    await closeAllMcpClients();

    if (activeDaemon) {
      try {
        await activeDaemon.stop({ stopBrowsers: true });
      } catch (err) {
        teardownErrors.push(err);
      } finally {
        activeDaemon = null;
      }
    }

    await ensureProcessExited(launchedBrowserPid);

    if (prevAllowLoopback === undefined) {
      delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
    } else {
      process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = prevAllowLoopback;
    }
    if (sites) {
      sites.close();
      sites = null;
    }

    try {
      await removeDirWithRetry(tempHome);
    } catch (err) {
      teardownErrors.push(err);
    }

    if (teardownErrors.length > 0) {
      throw teardownErrors[0];
    }
  });

  it(
    "proves sign-in, MCP read, zero-hit Site B denial across redirects/iframes/popups, single-use approvals, tab isolation, daemon restart reattach, session expiry, and secret-free diagnostics",
    async () => {
      sites = await startControlledTestSites();
      const { siteAOrigin, siteBOrigin, credentials } = sites;

      // 1. Start Daemon #1 on an ephemeral loopback port with isolated HANSONHUB_HOME.
      activeDaemon = await startLocalDaemon({
        homeDir: tempHome,
        port: 0,
        installSignalHandlers: false,
      });

      const admin1 = new HansonAdminClient({
        port: activeDaemon.daemon.port,
        homeDir: tempHome,
        adminToken: activeDaemon.daemon.adminToken,
      });

      const health = await admin1.health();
      expect(health.ok).toBe(true);
      await enableStrictMode(activeDaemon.daemon.port, activeDaemon.daemon.adminToken);

      // Verify Guest Dashboard serves over loopback with strict CSP.
      const dashRes = await fetch(`http://127.0.0.1:${activeDaemon.daemon.port}/`);
      expect(dashRes.status).toBe(200);
      expect(dashRes.headers.get("content-security-policy")).toContain("default-src 'self'");

      // 2. Create a dedicated browser profile and launch detached headless Chromium.
      const profile = await admin1.createProfile({
        id: "vendor-portal",
        name: "Vendor Portal Profile",
      });
      expect(profile.id).toBe("vendor-portal");

      const launched = await admin1.launchProfile(profile.id, { headless: true });
      launchedBrowserPid = launched.pid;
      expect(launched.pid).toBeGreaterThan(0);
      expect(isProcessAlive(launched.pid)).toBe(true);

      // 3. Operator signs in to Site A inside the dedicated browser profile.
      await performOperatorBrowserSignIn({
        cdpPort: launched.cdpPort,
        siteAOrigin,
        user: credentials.user,
        pass: credentials.pass,
      });

      // 4. Mint Client 1 token and grant Site A (read + approval-gated interactions).
      const createdClient1 = await admin1.createClient("agent-primary");
      const token1 = createdClient1.token;
      const client1Id = createdClient1.client.id;

      await admin1.grantPolicy({
        clientId: client1Id,
        profileId: profile.id,
        origin: siteAOrigin,
        readAllowed: true,
        interactMode: "approve",
      });

      // 5. Connect official MCP SDK client via Streamable HTTP and verify approved read & screenshot.
      const mcpUrl1 = `http://127.0.0.1:${activeDaemon.daemon.port}/mcp`;
      const mcp1 = await connectMcpClient(mcpUrl1, token1);
      openClients.push(mcp1);

      const profilesRes = (await mcp1.client.callTool({
        name: "list_profiles",
        arguments: {},
      })) as ToolCallEnvelope;
      expect(profilesRes.isError).not.toBe(true);
      const profilesPayload = parseToolJson(profilesRes);
      const visibleProfiles = profilesPayload.profiles as Array<{
        profileId: string;
        name: string;
        browserRunning: boolean;
        allowedOrigins: Array<{ origin: string }>;
      }>;
      expect(visibleProfiles).toHaveLength(1);
      expect(visibleProfiles[0]?.profileId).toBe(profile.id);
      expect(visibleProfiles[0]?.browserRunning).toBe(true);
      expect(visibleProfiles[0]?.allowedOrigins[0]?.origin).toBe(siteAOrigin);

      const publicNav = (await mcp1.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/public-info` },
      })) as ToolCallEnvelope;
      expect(publicNav.isError).not.toBe(true);
      const publicRead = (await mcp1.client.callTool({
        name: "read_page",
        arguments: { profileId: profile.id },
      })) as ToolCallEnvelope;
      expect(publicRead.isError).not.toBe(true);
      expect(parseToolJson(publicRead)).toMatchObject({
        classification: "ready",
        authPromptDetected: false,
        auth_signal: "sign_in_link",
        signal_reason: "header_sign_in_link",
      });
      expect(String(parseToolJson(publicRead).text)).toContain("Public export help");

      const navRes = (await mcp1.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/dashboard` },
      })) as ToolCallEnvelope;
      expect(navRes.isError).not.toBe(true);
      const navPayload = parseToolJson(navRes);
      expect(navPayload.origin).toBe(siteAOrigin);
      expect(navPayload.authStatus).toBe("authenticated");

      const statusRes = (await mcp1.client.callTool({
        name: "session_status",
        arguments: { profileId: profile.id, origin: siteAOrigin },
      })) as ToolCallEnvelope;
      expect(statusRes.isError).not.toBe(true);
      const statusPayload = parseToolJson(statusRes);
      expect(statusPayload.browserRunning).toBe(true);
      expect(statusPayload.status).toBe("authenticated");

      const readRes = (await mcp1.client.callTool({
        name: "read_page",
        arguments: { profileId: profile.id, includeSnapshot: true },
      })) as ToolCallEnvelope;
      expect(readRes.isError).not.toBe(true);
      const readPayload = parseToolJson(readRes);
      expect(String(readPayload.text)).toContain("Export #4821 is READY for download");
      expect(String(readPayload.untrustedContentNotice).length).toBeGreaterThan(0);

      const refs = readPayload.refs as Array<{ref:string}>;
      expect(refs.length).toBeGreaterThan(0);
      expect(readPayload.classification).toBe("ready");
      await mcp1.client.callTool({name:"read_page",arguments:{profileId:profile.id}});
      const stale = await mcp1.client.callTool({name:"interact",arguments:{
        profileId:profile.id,type:"click",ref:refs[0]?.ref
      }}) as ToolCallEnvelope;
      expect(parseToolJson(stale).code).toBe("STALE_REF");

      const shotRes = (await mcp1.client.callTool({
        name: "screenshot",
        arguments: { profileId: profile.id, format: "png" },
      })) as ToolCallEnvelope;
      expect(shotRes.isError).not.toBe(true);
      const imageBlock = shotRes.content.find(
        (entry): entry is { type: "image"; data: string; mimeType: string } =>
          entry.type === "image"
      );
      expect(imageBlock).toBeDefined();
      expect(imageBlock?.mimeType).toBe("image/png");
      expect((imageBlock?.data.length ?? 0) > 100).toBe(true);

      // 6. Strict Site B denial across direct, 302 redirect, JS redirect, iframe, and popup vectors.
      sites.resetSiteBHits();

      const directB = (await mcp1.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteBOrigin}/secret` },
      })) as ToolCallEnvelope;
      expect(directB.isError).toBe(true);
      expect(parseToolJson(directB).code).toBe("ORIGIN_NOT_ALLOWED");
      expect(sites.getSiteBHits()).toHaveLength(0);

      const redirect302 = (await mcp1.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/redirect-to-b` },
      })) as ToolCallEnvelope;
      expect(redirect302.isError).toBe(true);
      expect(parseToolJson(redirect302).code).toBe("ORIGIN_NOT_ALLOWED");
      expect(sites.getSiteBHits()).toHaveLength(0);

      const jsRedirect = (await mcp1.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/js-redirect-to-b` },
      })) as ToolCallEnvelope;
      expect(jsRedirect.isError).toBe(true);
      expect(parseToolJson(jsRedirect).code).toBe("ORIGIN_NOT_ALLOWED");
      expect(sites.getSiteBHits()).toHaveLength(0);

      const iframeNav = (await mcp1.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/iframe-to-b` },
      })) as ToolCallEnvelope;
      expect(iframeNav.isError, JSON.stringify(parseToolJson(iframeNav))).not.toBe(true);
      const iframeRead = parseToolJson(
        (await mcp1.client.callTool({
          name: "read_page",
          arguments: { profileId: profile.id },
        })) as ToolCallEnvelope
      );
      expect(String(iframeRead.text)).not.toContain("SITE_B_SECRET_PAYLOAD");
      expect(sites.getSiteBHits()).toHaveLength(0);

      // Test popup escape vector by triggering #open-popup-btn after approving that click.
      await mcp1.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/popup-to-b` },
      });
      const popupInteractReq = parseToolJson(
        (await mcp1.client.callTool({
          name: "interact",
          arguments: { profileId: profile.id, type: "click", selector: "#open-popup-btn" },
        })) as ToolCallEnvelope
      );
      expect(popupInteractReq.code).toBe("APPROVAL_REQUIRED");
      const popupApprovalId = String(popupInteractReq.approvalId);
      await admin1.approveAction(popupApprovalId);
      await mcp1.client.callTool({
        name: "interact",
        arguments: {
          profileId: profile.id,
          type: "click",
          selector: "#open-popup-btn",
          approvalId: popupApprovalId,
        },
      });
      await Bun.sleep(200);
      expect(sites.getSiteBHits()).toHaveLength(0);

      // Verify WebSocket upgrades and Dedicated/Service Worker fetches to Site B are blocked with 0 hits.
      const wsNav = (await mcp1.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/ws-to-b` },
      })) as ToolCallEnvelope;
      expect(wsNav.isError).not.toBe(true);
      await Bun.sleep(250);
      const wsRead = parseToolJson(
        (await mcp1.client.callTool({
          name: "read_page",
          arguments: { profileId: profile.id },
        })) as ToolCallEnvelope
      );
      expect(String(wsRead.text)).not.toContain("connected");
      expect(sites.getSiteBHits()).toHaveLength(0);

      const workerNav = (await mcp1.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/worker-to-b` },
      })) as ToolCallEnvelope;
      expect(workerNav.isError).not.toBe(true);
      // Wait for a terminal result from every escape attempt instead of a fixed delay, so a
      // still-pending attempt can never pass as blocked.
      let workerText = "";
      for (let attempt = 0; attempt < 30; attempt += 1) {
        workerText = String(
          parseToolJson(
            (await mcp1.client.callTool({
              name: "read_page",
              arguments: { profileId: profile.id },
            })) as ToolCallEnvelope
          ).text
        );
        if (!/running|pending/.test(workerText)) {
          break;
        }
        await Bun.sleep(100);
      }
      expect(workerText).not.toMatch(/running|pending|leaked|registered/);
      expect(workerText.match(/blocked/g) ?? []).toHaveLength(3);
      expect(sites.getSiteBHits()).toHaveLength(0);

      // 7. Write approval lifecycle + single-use replay protection on Site A export action.
      await mcp1.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/dashboard` },
      });
      expect(sites.getExportApprovedCount()).toBe(0);

      const firstInteract = (await mcp1.client.callTool({
        name: "interact",
        arguments: { profileId: profile.id, type: "click", selector: "#approve-export-btn" },
      })) as ToolCallEnvelope;
      expect(firstInteract.isError).not.toBe(true);
      const firstPayload = parseToolJson(firstInteract);
      expect(firstPayload.code).toBe("APPROVAL_REQUIRED");
      const exportApprovalId = String(firstPayload.approvalId);
      expect(exportApprovalId.length).toBeGreaterThan(0);
      expect(sites.getExportApprovedCount()).toBe(0);

      const approvedRecord = await admin1.approveAction(exportApprovalId);
      expect(approvedRecord.status).toBe("approved");

      const executedInteract = (await mcp1.client.callTool({
        name: "interact",
        arguments: {
          profileId: profile.id,
          type: "click",
          selector: "#approve-export-btn",
          approvalId: exportApprovalId,
        },
      })) as ToolCallEnvelope;
      expect(executedInteract.isError).not.toBe(true);
      expect(parseToolJson(executedInteract).executed).toBe(true);
      expect(sites.getExportApprovedCount()).toBe(1);

      // Replaying the consumed approvalId must be rejected atomically.
      await mcp1.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/dashboard` },
      });
      const replayInteract = (await mcp1.client.callTool({
        name: "interact",
        arguments: {
          profileId: profile.id,
          type: "click",
          selector: "#approve-export-btn",
          approvalId: exportApprovalId,
        },
      })) as ToolCallEnvelope;
      expect(replayInteract.isError).toBe(true);
      expect(parseToolJson(replayInteract).code).toBe("APPROVAL_INVALID");
      expect(sites.getExportApprovedCount()).toBe(1);

      // 8. Multi-client isolation: Client 2 gets no access by default and an isolated read-only tab once granted.
      const createdClient2 = await admin1.createClient("agent-secondary");
      const token2 = createdClient2.token;
      const client2Id = createdClient2.client.id;

      const mcp2 = await connectMcpClient(mcpUrl1, token2);
      openClients.push(mcp2);

      const deniedForClient2 = (await mcp2.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/dashboard` },
      })) as ToolCallEnvelope;
      expect(deniedForClient2.isError).toBe(true);

      await admin1.grantPolicy({
        clientId: client2Id,
        profileId: profile.id,
        origin: siteAOrigin,
        readAllowed: true,
        interactMode: "deny",
      });

      const nav2 = (await mcp2.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/iframe-to-b` },
      })) as ToolCallEnvelope;
      expect(nav2.isError).not.toBe(true);

      // Client 1's own tab remains on /dashboard while Client 2 sits on /iframe-to-b.
      const client1PageAfterClient2Nav = parseToolJson(
        (await mcp1.client.callTool({
          name: "read_page",
          arguments: { profileId: profile.id },
        })) as ToolCallEnvelope
      );
      expect(String(client1PageAfterClient2Nav.url)).toContain("/dashboard");

      const client2DeniedInteract = (await mcp2.client.callTool({
        name: "interact",
        arguments: { profileId: profile.id, type: "click", selector: "body" },
      })) as ToolCallEnvelope;
      expect(client2DeniedInteract.isError).toBe(true);
      expect(parseToolJson(client2DeniedInteract).code).toBe("FORBIDDEN");

      // 9. Daemon restart reattachment: stop Daemon #1 (keep Chromium alive) and boot Daemon #2.
      await closeAllMcpClients();
      await activeDaemon.stop({ stopBrowsers: false });
      activeDaemon = null;

      expect(isProcessAlive(launched.pid)).toBe(true);

      activeDaemon = await startLocalDaemon({
        homeDir: tempHome,
        port: 0,
        installSignalHandlers: false,
      });

      const admin2 = new HansonAdminClient({
        port: activeDaemon.daemon.port,
        homeDir: tempHome,
        adminToken: activeDaemon.daemon.adminToken,
      });

      const statusAfterRestart = await admin2.profileStatus(profile.id);
      expect(statusAfterRestart.running).toBe(true);
      expect(statusAfterRestart.runtime?.pid).toBe(launched.pid);

      const mcpUrl2 = `http://127.0.0.1:${activeDaemon.daemon.port}/mcp`;
      const mcp1Reattached = await connectMcpClient(mcpUrl2, token1);
      openClients.push(mcp1Reattached);

      const reattachedNav = (await mcp1Reattached.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/dashboard` },
      })) as ToolCallEnvelope;
      expect(reattachedNav.isError).not.toBe(true);
      const reattachedRead = parseToolJson(
        (await mcp1Reattached.client.callTool({
          name: "read_page",
          arguments: { profileId: profile.id },
        })) as ToolCallEnvelope
      );
      expect(reattachedRead.authStatus).toBe("authenticated");
      expect(String(reattachedRead.text)).toContain("Export #4821 is READY for download");

      // 10. Session expiry detection: expire Site A cookie server-side and confirm needs_reauth.
      sites.expireSession();
      await mcp1Reattached.client.callTool({
        name: "navigate",
        arguments: { profileId: profile.id, url: `${siteAOrigin}/dashboard` },
      });
      const expiredStatus = parseToolJson(
        (await mcp1Reattached.client.callTool({
          name: "session_status",
          arguments: { profileId: profile.id, origin: siteAOrigin },
        })) as ToolCallEnvelope
      );
      expect(expiredStatus.status).toBe("needs_reauth");
      const expiredRead = (await mcp1Reattached.client.callTool({
        name: "read_page",
        arguments: { profileId: profile.id },
      })) as ToolCallEnvelope;
      expect(expiredRead.isError).not.toBe(true);
      expect(parseToolJson(expiredRead)).toMatchObject({
        classification: "sign_in_wall",
        auth_signal: "possible_sign_in_wall",
        signal_reason: "visible_login_form",
      });
      expect(String(parseToolJson(expiredRead).text)).toContain("Vendor Portal Sign In");


      // 11. Secret-free doctor diagnostics and Data & Privacy export verification.
      const doctorReport = await runDoctor({
        homeDir: tempHome,
        port: activeDaemon.daemon.port,
      });
      expect(doctorReport.ok).toBe(true);

      const privacyExport = await admin2.privacyExport();
      expect(privacyExport.settings.telemetryEnabled).toBe(false);
      expect(privacyExport.auditLogs.length).toBeGreaterThan(0);

      for (const audit of privacyExport.auditLogs) {
        if (audit.origin !== null) {
          expect(audit.origin).toBe(new URL(audit.origin).origin);
          expect(audit.origin).not.toContain("/dashboard");
          expect(audit.origin).not.toContain("?");
        }
      }

      const serializedArtifacts = JSON.stringify({ doctorReport, privacyExport });
      const forbiddenLeaks = [
        token1,
        token2,
        activeDaemon.daemon.adminToken,
        credentials.pass,
        "portal_session",
        "valid-token",
        "Export #4821 is READY",
        "SITE_B_SECRET_PAYLOAD",
      ];
      for (const secret of forbiddenLeaks) {
        expect(serializedArtifacts).not.toContain(secret);
      }

      // Final Site B sanity check across the entire E2E session.
      expect(sites.getSiteBHits()).toHaveLength(0);
    },
    45_000
  );

  it(
    "proves multi-origin SPA auth settle, companion origin blocking + read-only grant, and MCP StreamableHTTP over local WebSocket relay",
    async () => {
      const spaHome = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-spa-relay-e2e-"));
      const relaySecret = "test-relay-secret-e2e-0123456789abcdef";
      const relayNodeId = "e2e-relay-node-01";
      const localClients: Array<{ client: Client; transport: StreamableHTTPClientTransport }> = [];
      let spaSites: ControlledTestSites | null = null;
      let spaDaemon: LocalDaemonHandle | null = null;
      let spaBrowserPid: number | null = null;
      let relayServer: Server<{ nodeId: string }> | null = null;

      interface LocalRelaySocketData {
        nodeId: string;
      }

      const pendingRelay = new Map<string, (frame: RelayMcpResponseFrame) => void>();
      let nodeSocket: ServerWebSocket<LocalRelaySocketData> | null = null;
      let teardownError: unknown = null;

      try {
        // 1. Start a lightweight local loopback WebSocket relay mirroring the Cloudflare Worker contract.
        relayServer = Bun.serve<LocalRelaySocketData>({
          hostname: "127.0.0.1",
          port: 0,
          async fetch(request, server) {
            const url = new URL(request.url);
            const connectMatch = /^\/nodes\/([^/]+)\/connect$/.exec(url.pathname);
            if (connectMatch) {
              if (request.headers.get(RELAY_SECRET_HEADER) !== relaySecret) {
                return new Response("Unauthorized", { status: 401 });
              }
              const upgraded = server.upgrade(request, {
                data: { nodeId: connectMatch[1] ?? "" },
              });
              return upgraded ? undefined : new Response("Upgrade failed", { status: 400 });
            }

            const mcpMatch = /^\/nodes\/([^/]+)\/mcp$/.exec(url.pathname);
            if (mcpMatch) {
              const method = request.method.toUpperCase();
              if (method !== "POST" && method !== "DELETE") {
                return Response.json(
                  {
                    error: {
                      code: "METHOD_NOT_ALLOWED",
                      message: "Relay supports MCP POST and DELETE",
                    },
                  },
                  {
                    status: 405,
                    headers: {
                      Allow: "POST, DELETE",
                      "Cache-Control": "no-store",
                    },
                  }
                );
              }
              if (!request.headers.get("authorization")?.startsWith("Bearer ")) {
                return Response.json(
                  { error: { code: "UNAUTHORIZED", message: "Bearer token required" } },
                  { status: 401, headers: { "Cache-Control": "no-store" } }
                );
              }
              if (!nodeSocket || mcpMatch[1] !== relayNodeId) {
                return Response.json(
                  { error: { code: "NODE_OFFLINE", message: "Node offline" } },
                  { status: 503, headers: { "Cache-Control": "no-store" } }
                );
              }

              const headers: Record<string, string> = {};
              for (const key of RELAY_REQUEST_HEADER_ALLOWLIST) {
                const value = request.headers.get(key);
                if (value !== null) {
                  headers[key] = value;
                }
              }

              const bodyBytes =
                method === "POST" ? new Uint8Array(await request.arrayBuffer()) : null;
              const frameId = crypto.randomUUID();
              const reqFrame: RelayMcpRequestFrame = {
                type: "mcp_request",
                id: frameId,
                method,
                headers,
                bodyBase64:
                  bodyBytes && bodyBytes.byteLength > 0
                    ? Buffer.from(bodyBytes).toString("base64")
                    : null,
              };

              const responseFrame = await new Promise<RelayMcpResponseFrame>((resolve, reject) => {
                const timer = setTimeout(() => {
                  pendingRelay.delete(frameId);
                  reject(new Error("Relay frame timeout"));
                }, 15_000);
                pendingRelay.set(frameId, (frame) => {
                  clearTimeout(timer);
                  resolve(frame);
                });
                nodeSocket?.send(JSON.stringify(reqFrame));
              });

              const responseBytes = Buffer.from(responseFrame.bodyBase64, "base64");
              return new Response(responseBytes, {
                status: responseFrame.status,
                headers: {
                  ...responseFrame.headers,
                  "Cache-Control": "no-store",
                },
              });
            }

            return new Response("Not Found", { status: 404 });
          },
          websocket: {
            open(ws) {
              nodeSocket = ws;
            },
            message(ws, raw) {
              const text =
                typeof raw === "string" ? raw : new TextDecoder().decode(new Uint8Array(raw));
              const parsed = JSON.parse(text) as
                | RelayMcpResponseFrame
                | { type: "ping"; ts: number };
              if (parsed.type === "ping") {
                ws.send(JSON.stringify({ type: "pong", ts: parsed.ts }));
                return;
              }
              if (parsed.type === "mcp_response") {
                const resolver = pendingRelay.get(parsed.id);
                if (resolver) {
                  pendingRelay.delete(parsed.id);
                  resolver(parsed);
                }
              }
            },
            close(ws) {
              if (nodeSocket === ws) {
                nodeSocket = null;
              }
            },
          },
        });

        const relayOrigin = `http://127.0.0.1:${relayServer.port}`;
        const remoteMcpUrl = `${relayOrigin}/nodes/${relayNodeId}/mcp`;

        spaSites = await startControlledTestSites();
        const { siteAOrigin, siteApiOrigin, credentials } = spaSites;

        // 2. Boot local DaemonServer wired to the local WebSocket relay.
        spaDaemon = await startLocalDaemon({
          homeDir: spaHome,
          port: 0,
          relayConfig: {
            relayUrl: relayOrigin,
            nodeId: relayNodeId,
            relaySecret,
          },
          installSignalHandlers: false,
        });

        const admin = new HansonAdminClient({
          port: spaDaemon.daemon.port,
          homeDir: spaHome,
          adminToken: spaDaemon.daemon.adminToken,
        });

        await enableStrictMode(spaDaemon.daemon.port, spaDaemon.daemon.adminToken);
        // Wait until the daemon's NodeRelayClient reaches "connected".
        const deadline = Date.now() + 5_000;
        let status = await admin.status();
        while (status.relay?.state !== "connected" && Date.now() < deadline) {
          await Bun.sleep(25);
          status = await admin.status();
        }
        expect(status.relay?.enabled).toBe(true);
        expect(status.relay?.state).toBe("connected");
        expect(status.relay?.remoteMcpUrl).toBe(remoteMcpUrl);
        expect(JSON.stringify(status)).not.toContain(relaySecret);

        // Unauthenticated remote MCP calls must fail with 401 and Cache-Control: no-store.
        const unauthRes = await fetch(remoteMcpUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
        });
        expect(unauthRes.status).toBe(401);
        expect(unauthRes.headers.get("cache-control")).toContain("no-store");

        // 3. Provision profile, launch headless Chromium, create client, grant Site A only.
        const profile = await admin.createProfile({
          id: "spa-portal",
          name: "SPA Portal Profile",
        });
        const launched = await admin.launchProfile(profile.id, { headless: true });
        spaBrowserPid = launched.pid;

        const createdClient = await admin.createClient("remote-relay-agent");
        const clientId = createdClient.client.id;
        await admin.grantPolicy({
          clientId,
          profileId: profile.id,
          origin: siteAOrigin,
          readAllowed: true,
          interactMode: "approve",
        });

        // 4. Verify relay GET returns prompt 405 while direct local GET /mcp SSE stays 200.
        const relayGetRes = await fetch(remoteMcpUrl, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${createdClient.token}`,
            Accept: "text/event-stream",
          },
        });
        expect(relayGetRes.status).toBe(405);
        expect(relayGetRes.headers.get("allow")).toBe("POST, DELETE");
        expect(relayGetRes.headers.get("cache-control")).toContain("no-store");

        const localMcpUrl = `http://127.0.0.1:${spaDaemon.daemon.port}/mcp`;
        const localInitRes = await fetch(localMcpUrl, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${createdClient.token}`,
            "Content-Type": "application/json",
            Accept: "application/json, text/event-stream",
          },
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 101,
            method: "initialize",
            params: {
              protocolVersion: "2025-03-26",
              capabilities: {},
              clientInfo: { name: "local-sse-check", version: "0.1.0" },
            },
          }),
        });
        expect(localInitRes.status).toBe(200);
        const localSessionId = localInitRes.headers.get("mcp-session-id");
        expect(localSessionId).toBeTruthy();

        const sseAbort = new AbortController();
        const localSseRes = await fetch(localMcpUrl, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${createdClient.token}`,
            Accept: "text/event-stream",
            "Mcp-Session-Id": localSessionId!,
          },
          signal: sseAbort.signal,
        });
        expect(localSseRes.status).toBe(200);
        expect(localSseRes.headers.get("content-type")).toContain("text/event-stream");
        sseAbort.abort();
        await localSseRes.body?.cancel().catch(() => undefined);
        const localCloseRes = await fetch(localMcpUrl, {
          method: "DELETE",
          headers: {
            Authorization: `Bearer ${createdClient.token}`,
            "Mcp-Session-Id": localSessionId!,
          },
        });
        expect([200, 204]).toContain(localCloseRes.status);

        // 5. Connect an official MCP SDK client THROUGH the WebSocket relay endpoint (POST + DELETE).
        const remoteMcp = await connectMcpClient(remoteMcpUrl, createdClient.token);
        localClients.push(remoteMcp);

        const remoteTools = await remoteMcp.client.listTools();
        expect(remoteTools.tools.map((t) => t.name)).toContain("list_profiles");

        const profilesRes = (await remoteMcp.client.callTool({
          name: "list_profiles",
          arguments: {},
        })) as ToolCallEnvelope;
        expect(profilesRes.isError).not.toBe(true);
        const visibleProfiles = parseToolJson(profilesRes).profiles as Array<{
          profileId: string;
        }>;
        expect(visibleProfiles.map((p) => p.profileId)).toContain(profile.id);

        // 5. Unauthenticated HTTP 200 SPA shell must report needs_reauth after settle.
        const unauthSpaNav = (await remoteMcp.client.callTool({
          name: "navigate",
          arguments: { profileId: profile.id, url: `${siteAOrigin}/spa` },
        })) as ToolCallEnvelope;
        expect(unauthSpaNav.isError).not.toBe(true);
        expect(parseToolJson(unauthSpaNav).authStatus).toBe("needs_reauth");

        // 6. Operator signs in to Site A, then navigates to /spa; companion siteApi is blocked.
        await performOperatorBrowserSignIn({
          cdpPort: launched.cdpPort,
          siteAOrigin,
          user: credentials.user,
          pass: credentials.pass,
        });

        const blockedSpaNav = (await remoteMcp.client.callTool({
          name: "navigate",
          arguments: { profileId: profile.id, url: `${siteAOrigin}/spa` },
        })) as ToolCallEnvelope;
        expect(blockedSpaNav.isError).not.toBe(true);
        expect(parseToolJson(blockedSpaNav).authStatus).toBe("authenticated");

        const blockedBeforeGrant = await admin.listBlockedOrigins({
          clientId,
          profileId: profile.id,
        });
        expect(blockedBeforeGrant.some((entry) => entry.origin === siteApiOrigin)).toBe(true);
        expect(spaSites.getSiteApiHits()).toHaveLength(0);
        expect(spaSites.getSiteBHits()).toHaveLength(0);

        // 7. Grant read-only access to the companion API origin and re-read via the relay tunnel.
        await admin.grantPolicy({
          clientId,
          profileId: profile.id,
          origin: siteApiOrigin,
          readAllowed: true,
          interactMode: "deny",
        });

        const blockedAfterGrant = await admin.listBlockedOrigins({
          clientId,
          profileId: profile.id,
        });
        expect(blockedAfterGrant.some((entry) => entry.origin === siteApiOrigin)).toBe(false);

        const grantedSpaNav = (await remoteMcp.client.callTool({
          name: "navigate",
          arguments: { profileId: profile.id, url: `${siteAOrigin}/spa` },
        })) as ToolCallEnvelope;
        expect(grantedSpaNav.isError).not.toBe(true);

        const grantedRead = parseToolJson(
          (await remoteMcp.client.callTool({
            name: "read_page",
            arguments: { profileId: profile.id },
          })) as ToolCallEnvelope
        );
        expect(String(grantedRead.text)).toContain("Companion API: Batch #9001 Verified");
        expect(spaSites.getSiteBHits()).toHaveLength(0);

        // Confirm writes to the read-only companion origin remain strictly denied.
        await remoteMcp.client.callTool({
          name: "navigate",
          arguments: { profileId: profile.id, url: `${siteApiOrigin}/` },
        });
        const deniedCompanionWrite = (await remoteMcp.client.callTool({
          name: "interact",
          arguments: { profileId: profile.id, type: "click", selector: "#api-write-btn" },
        })) as ToolCallEnvelope;
        expect(deniedCompanionWrite.isError).toBe(true);
        expect(parseToolJson(deniedCompanionWrite).code).toBe("FORBIDDEN");

        // Explicitly terminate the remote MCP session via DELETE through the relay.
        expect(remoteMcp.transport.sessionId).toBeTruthy();
        await remoteMcp.transport.terminateSession();
      } finally {
        const teardownErrors: unknown[] = [];

        while (localClients.length > 0) {
          const entry = localClients.pop();
          if (entry) {
            await entry.client.close().catch(() => {});
            await entry.transport.close().catch(() => {});
          }
        }
        if (spaDaemon) {
          try {
            await spaDaemon.stop({ stopBrowsers: true });
          } catch (err) {
            teardownErrors.push(err);
          } finally {
            spaDaemon = null;
          }
        }
        await ensureProcessExited(spaBrowserPid);
        if (relayServer) {
          relayServer.stop(true);
        }
        if (spaSites) {
          spaSites.close();
        }
        try {
          await removeDirWithRetry(spaHome);
        } catch (err) {
          teardownErrors.push(err);
        }

        if (teardownErrors.length > 0) {
          teardownError = teardownErrors[0];
        }
      }
      if (teardownError) {
        throw teardownError;
      }
    },
    45_000
  );
});

it("keeps the vault pilot local, verifies the account and falls back before a challenge",async()=>{
  const browser=await chromium.launch({headless:true,executablePath:discoverBrowser()?.executablePath});
  try {
    const page=await browser.newPage();
    const site={profile:"test",loginUrl:"https://fixture.example.org/login",projectId:crypto.randomUUID(),
      environment:"test",folder:"/",usernameKey:"USER",passwordKey:"PASS",usernameSelector:"#user",
      passwordSelector:"#pass",accountSelector:"#account",submitSelector:"#login",unattended:false};
    let challenge=false;
    let reads=0;
    const vault:LocalVault={read:async(_site,key)=>{reads++;return key==="USER"?"fixture":"sample";}};
    await page.route("**/*",route=>route.fulfill({contentType:"text/html",body:
      '<form><input id="user"><input type="password" id="pass"><button id="login" type="button">Login</button></form>'+
      '<span id="account">fixture</span>'+(challenge?'<input autocomplete="one-time-code">':'')}));
    expect(await localLogin(page,site,true,vault)).toBe(false);
    expect(reads).toBe(0);
    expect(await localLogin(page,site,false,vault)).toBe(true);
    expect(await page.locator("#pass").evaluate(el=>el instanceof HTMLInputElement && !!el.value)).toBe(true);
    expect(await verifiedAccount(page,site,vault)).toBe(true);
    expect(await verifiedAccount(page,site,{read:async()=>"wrong"})).toBe(false);
    const prior=reads;
    challenge=true;
    expect(await localLogin(page,site,false,vault)).toBe(false);
    expect(reads).toBe(prior);
  } finally {await browser.close();}
},20000);
