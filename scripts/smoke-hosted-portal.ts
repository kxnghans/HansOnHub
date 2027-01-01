import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { chromium, type Page } from "playwright-core";
import { discoverBrowser } from "../src/browser/discovery.ts";

export type SmokeMode = "local" | "hosted";
export interface SmokeOptions {
  mode?: SmokeMode; selfTest: boolean; portalUrl?: string; relayUrl?: string; mcpUrl?: string;
  mcpToken?: string; storageStatePath?: string; readUrl?: string; screenshotDir?: string;
  json: boolean; timeoutMs: number; help: boolean;
}
export interface SmokeConfig extends SmokeOptions { mode: SmokeMode; }
export interface SmokeCheckResult { name: string; status: "pass" | "fail" | "skip"; durationMs: number; detail?: string; error?: string; }
export interface SmokeReport {
  ok: boolean; mode: SmokeMode; startedAt: string; finishedAt: string; durationMs: number;
  checks: SmokeCheckResult[]; summary: { passed: number; failed: number; skipped: number };
}
interface ToolCallEnvelope { isError?: boolean; content: Array<{ type: string; text?: string }>; }

const DEFAULT_TIMEOUT_MS = 15_000;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const BEARER_PATTERN = /(Authorization\s*:\s*Bearer\s+|Bearer\s+)[^\s"'`,;]+/gi;
const STRING_FLAGS: Record<string, "portalUrl" | "relayUrl" | "mcpUrl" | "mcpToken" | "storageStatePath" | "readUrl" | "screenshotDir"> = {
  "--portal-url": "portalUrl", "--relay-url": "relayUrl", "--mcp-url": "mcpUrl", "--mcp-token": "mcpToken",
  "--storage-state": "storageStatePath", "--read-url": "readUrl", "--screenshot-dir": "screenshotDir",
};

export function formatSmokeHelp(): string {
  return [
    "Usage: bun run smoke:hosted -- [options]",
    "  --mode <local|hosted>       Smoke mode (defaults to local when no hosted URL/token is set)",
    "  --self-test                 Alias for --mode local",
    "  --portal-url <url>          Hosted Portal URL (HANSONHUB_SMOKE_PORTAL_URL)",
    "  --relay-url <url>           Hosted Relay origin/URL (HANSONHUB_SMOKE_RELAY_URL)",
    "  --mcp-url <url>             Hosted MCP endpoint URL (HANSONHUB_SMOKE_MCP_URL)",
    "  --mcp-token <token>         MCP Bearer token (HANSONHUB_SMOKE_MCP_TOKEN)",
    "  --storage-state <path>      Optional Playwright storageState JSON (HANSONHUB_SMOKE_PORTAL_STORAGE_STATE)",
    "  --read-url <url>            Optional safe public URL for MCP navigate + read_page",
    "  --screenshot-dir <dir>      Optional directory for failure/evidence screenshots",
    "  --timeout-ms <ms>           Per-check timeout in milliseconds (default: 15000)",
    "  --json                      Emit machine-readable JSON report to stdout",
    "  --help, -h                  Show this help text",
  ].join("\n");
}

function readFlagValue(argv: string[], index: number, flag: string, inline?: string): { value: string; next: number } {
  if (inline !== undefined) {
    if (!inline.trim()) throw new Error(`Missing value for ${flag}`);
    return { value: inline, next: index };
  }
  const value = argv[index + 1];
  if (value === undefined || value.startsWith("-")) throw new Error(`Missing value for ${flag}`);
  return { value, next: index + 1 };
}

export function parseSmokeArgs(argv: string[]): SmokeOptions {
  const options: SmokeOptions = { selfTest: false, json: false, timeoutMs: DEFAULT_TIMEOUT_MS, help: false };
  for (let i = 0; i < argv.length; i += 1) {
    const raw = argv[i];
    if (raw === undefined || raw === "--") continue;
    const eqIdx = raw.indexOf("=");
    const flag = eqIdx > 0 && raw.startsWith("--") ? raw.slice(0, eqIdx) : raw;
    const inline = eqIdx > 0 && raw.startsWith("--") ? raw.slice(eqIdx + 1) : undefined;
    const strKey = STRING_FLAGS[flag];
    if (strKey) {
      const res = readFlagValue(argv, i, flag, inline);
      i = res.next;
      options[strKey] = res.value.trim();
    } else if (flag === "--help" || flag === "-h") {
      options.help = true;
    } else if (flag === "--json") {
      options.json = true;
    } else if (flag === "--self-test") {
      options.selfTest = true;
      options.mode = "local";
    } else if (flag === "--mode") {
      const res = readFlagValue(argv, i, flag, inline);
      i = res.next;
      if (res.value !== "local" && res.value !== "hosted") throw new Error(`Invalid --mode "${res.value}". Expected "local" or "hosted".`);
      options.mode = res.value;
    } else if (flag === "--timeout-ms") {
      const res = readFlagValue(argv, i, flag, inline);
      i = res.next;
      const parsed = Number.parseInt(res.value, 10);
      if (!Number.isFinite(parsed) || parsed < 1_000 || parsed > 120_000) throw new Error(`Invalid --timeout-ms "${res.value}". Expected integer between 1000 and 120000.`);
      options.timeoutMs = parsed;
    } else {
      throw new Error(`Unknown flag: ${flag}`);
    }
  }
  return options;
}

export function resolveSmokeConfig(options: SmokeOptions, env: NodeJS.ProcessEnv = process.env): SmokeConfig {
  const portalUrl = options.portalUrl ?? (env.HANSONHUB_SMOKE_PORTAL_URL?.trim() || undefined);
  const relayUrl = options.relayUrl ?? (env.HANSONHUB_SMOKE_RELAY_URL?.trim() || undefined);
  const mcpUrl = options.mcpUrl ?? (env.HANSONHUB_SMOKE_MCP_URL?.trim() || undefined);
  const mcpToken = options.mcpToken ?? (env.HANSONHUB_SMOKE_MCP_TOKEN?.trim() || undefined);
  const storageStatePath = options.storageStatePath ?? (env.HANSONHUB_SMOKE_PORTAL_STORAGE_STATE?.trim() || undefined);
  const hasHostedInput = Boolean(portalUrl || relayUrl || mcpUrl || mcpToken);
  const mode: SmokeMode = options.selfTest ? "local" : (options.mode ?? (hasHostedInput ? "hosted" : "local"));
  return { ...options, mode, portalUrl, relayUrl, mcpUrl, mcpToken, storageStatePath };
}

function validateEndpointUrl(raw: string | undefined, label: string, requireHttpsOutsideLoopback: boolean): string | null {
  if (!raw) return `Missing required ${label}`;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return `Invalid ${label}: must be a valid URL`;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return `Invalid ${label}: protocol must be https: (or http: on loopback)`;
  if (requireHttpsOutsideLoopback && parsed.protocol === "http:" && !LOOPBACK_HOSTS.has(parsed.hostname)) return `Invalid ${label}: non-loopback hosted endpoints must use https:`;
  return null;
}

export function validateHostedConfig(config: SmokeConfig): string[] {
  const errors: string[] = [];
  for (const [value, label] of [
    [config.portalUrl, "portalUrl (--portal-url / HANSONHUB_SMOKE_PORTAL_URL)"],
    [config.relayUrl, "relayUrl (--relay-url / HANSONHUB_SMOKE_RELAY_URL)"],
    [config.mcpUrl, "mcpUrl (--mcp-url / HANSONHUB_SMOKE_MCP_URL)"],
  ] as const) {
    const err = validateEndpointUrl(value, label, true);
    if (err) errors.push(err);
  }
  if (!config.mcpToken) errors.push("Missing required mcpToken (--mcp-token / HANSONHUB_SMOKE_MCP_TOKEN)");
  if (config.readUrl) {
    const err = validateEndpointUrl(config.readUrl, "readUrl (--read-url)", false);
    if (err) errors.push(err);
  }
  if (config.storageStatePath && !fs.existsSync(config.storageStatePath)) errors.push(`Storage state file not found: ${config.storageStatePath}`);
  return errors;
}

export function redactSecrets(text: string, secrets: string[]): string {
  let out = text.replace(BEARER_PATTERN, "$1[REDACTED]");
  for (const secret of secrets) {
    if (secret && secret.length >= 4) out = out.split(secret).join("[REDACTED]");
  }
  return out;
}

function parseToolJson(result: ToolCallEnvelope): Record<string, unknown> {
  const textBlock = result.content.find((entry): entry is { type: "text"; text: string } => entry.type === "text" && typeof entry.text === "string");
  if (!textBlock) throw new Error("MCP tool response missing text payload");
  return JSON.parse(textBlock.text) as Record<string, unknown>;
}

async function connectMcpClient(mcpUrl: string, bearerToken: string): Promise<{ client: Client; transport: StreamableHTTPClientTransport }> {
  const transport = new StreamableHTTPClientTransport(new URL(mcpUrl), { requestInit: { headers: { Authorization: `Bearer ${bearerToken}` } } });
  const client = new Client({ name: "hansonhub-smoke-client", version: "0.1.0" });
  await client.connect(transport);
  return { client, transport };
}

async function runCheck(checks: SmokeCheckResult[], name: string, secrets: string[], fn: () => Promise<string>): Promise<boolean> {
  const started = Date.now();
  try {
    const detail = redactSecrets(await fn(), secrets);
    checks.push({ name, status: "pass", durationMs: Date.now() - started, detail });
    return true;
  } catch (err) {
    checks.push({ name, status: "fail", durationMs: Date.now() - started, error: redactSecrets(err instanceof Error ? err.message : String(err), secrets) });
    return false;
  }
}

async function saveFailureShot(page: Page | null, screenshotDir: string | undefined, filename: string): Promise<void> {
  if (!page || !screenshotDir) return;
  try {
    fs.mkdirSync(screenshotDir, { recursive: true });
    await page.screenshot({ path: path.join(screenshotDir, filename), fullPage: true });
  } catch { /* Best-effort capture only. */ }
}

function attachPageMonitors(page: Page, targetOrigin: string, errors: string[]): void {
  page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`console.error: ${msg.text().slice(0, 160)}`);
  });
  page.on("response", (res) => {
    if (res.status() < 400) return;
    try {
      const resUrl = new URL(res.url());
      const rt = res.request().resourceType();
      if (resUrl.origin === targetOrigin || rt === "script" || rt === "stylesheet") errors.push(`asset HTTP ${res.status()}: ${resUrl.pathname}`);
    } catch { /* Ignore unparseable URLs. */ }
  });
}

async function assertNoOverflow(page: Page, screenshotDir: string | undefined, filename: string, label: string): Promise<void> {
  if (await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth)) {
    await saveFailureShot(page, screenshotDir, filename);
    throw new Error(`${label} has horizontal overflow`);
  }
}

async function verifyWatchLiveCanvas(page: Page, mutateRemote: () => Promise<void>): Promise<void> {
  const icon = page.locator(".workspace-notifications .session-icon").first();
  await icon.waitFor();
  await icon.click();
  const canvas = page.locator(".takeover-overlay canvas[aria-label^='Remote browser view']");
  await canvas.waitFor();
  await page.waitForFunction(() => {
    const el = document.querySelector<HTMLCanvasElement>(".takeover-overlay canvas[aria-label^='Remote browser view']");
    return Boolean(el && el.width > 0 && el.height > 0);
  });
  const firstFrame = await canvas.evaluate((el) => (el as HTMLCanvasElement).toDataURL("image/png"));
  if (!firstFrame.startsWith("data:image/png")) throw new Error("Watch Live canvas did not produce a PNG frame");
  await mutateRemote();
  await page.waitForFunction((prev) => {
    const el = document.querySelector<HTMLCanvasElement>(".takeover-overlay canvas[aria-label^='Remote browser view']");
    return Boolean(el && el.width > 0 && el.height > 0 && el.toDataURL("image/png") !== prev);
  }, firstFrame);
  await page.getByRole("button", { name: "Close remote studio" }).click();
  await page.locator(".takeover-overlay").waitFor({ state: "hidden" });
}

async function runHostedChecks(config: SmokeConfig, checks: SmokeCheckResult[], secrets: string[]): Promise<void> {
  const validationErrors = validateHostedConfig(config);
  if (validationErrors.length > 0) {
    checks.push({ name: "config_validation", status: "fail", durationMs: 0, error: redactSecrets(validationErrors.join("; "), secrets) });
    return;
  }
  const portalUrl = config.portalUrl!;
  const relayOrigin = new URL(config.relayUrl!).origin;
  const mcpUrl = config.mcpUrl!;
  const mcpToken = config.mcpToken!;

  await runCheck(checks, "relay_health", secrets, async () => {
    const start = Date.now();
    const res = await fetch(`${relayOrigin}/health`, { method: "GET", redirect: "manual", signal: AbortSignal.timeout(config.timeoutMs) });
    if (res.status !== 200) throw new Error(`Expected HTTP 200 from ${relayOrigin}/health, got ${res.status}`);
    const body = (await res.json()) as { ok?: unknown; service?: unknown };
    if (body.ok !== true || body.service !== "hansonhub-relay") throw new Error(`Unexpected /health payload from ${relayOrigin}`);
    return `HTTP 200 in ${Date.now() - start}ms (${relayOrigin})`;
  });

  await runCheck(checks, "portal_ui", secrets, async () => {
    const browser = await chromium.launch({ executablePath: discoverBrowser()?.executablePath });
    try {
      const errors: string[] = [];
      const context = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        colorScheme: "dark",
        ...(config.storageStatePath ? { storageState: config.storageStatePath } : {}),
      });
      const page = await context.newPage();
      page.setDefaultTimeout(config.timeoutMs);
      attachPageMonitors(page, new URL(portalUrl).origin, errors);
      await page.goto(portalUrl, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle").catch(() => {});
      await assertNoOverflow(page, config.screenshotDir, "hosted-portal-mobile-overflow.png", "Mobile 390x844 Portal viewport");
      if (config.storageStatePath) {
        await page.locator(".workspace-notifications").waitFor({ state: "visible" });
        if ((await page.locator(".workspace-notifications .session-icon").count()) > 0) {
          await page.locator(".workspace-notifications .session-icon").first().click();
          await page.locator(".takeover-overlay canvas[aria-label^='Remote browser view']").waitFor();
          await page.getByRole("button", { name: "Close remote studio" }).click();
          await page.locator(".takeover-overlay").waitFor({ state: "hidden" });
        }
      } else {
        const signInVisible =
          (await page.getByRole("heading", { name: /Sign in/i }).isVisible().catch(() => false)) ||
          (await page.getByRole("button", { name: /Continue with (Google|GitHub)|Sign in/i }).first().isVisible().catch(() => false));
        if (!signInVisible) {
          await saveFailureShot(page, config.screenshotDir, "hosted-portal-mobile-signin-fail.png");
          throw new Error("Expected hosted Portal sign-in screen to render cleanly");
        }
      }
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
      await assertNoOverflow(page, config.screenshotDir, "hosted-portal-desktop-overflow.png", "Desktop 1280x800 Portal viewport");
      if (errors.length > 0) {
        await saveFailureShot(page, config.screenshotDir, "hosted-portal-errors.png");
        throw new Error(`Portal runtime errors: ${errors.slice(0, 5).join(" | ")}`);
      }
      return config.storageStatePath
        ? "Authenticated Portal workspace verified (390x844 dark + 1280x800 desktop)"
        : "Sign-in screen verified (390x844 dark + 1280x800 desktop)";
    } finally {
      await browser.close();
    }
  });

  await runCheck(checks, "mcp_tools", secrets, async () => {
    const { client, transport } = await connectMcpClient(mcpUrl, mcpToken);
    try {
      const toolNames = (await client.listTools()).tools.map((t) => t.name);
      if (!toolNames.includes("list_profiles")) throw new Error(`Expected list_profiles in tools/list, found: ${toolNames.join(", ")}`);
      const profilesRes = (await client.callTool({ name: "list_profiles", arguments: {} })) as ToolCallEnvelope;
      if (profilesRes.isError) throw new Error("MCP list_profiles returned isError=true");
      const profilesPayload = parseToolJson(profilesRes);
      if (JSON.stringify(profilesPayload).includes(mcpToken)) throw new Error("Secret leak detected in list_profiles payload");
      const profiles = Array.isArray(profilesPayload.profiles) ? (profilesPayload.profiles as Array<{ profileId?: string; browserRunning?: boolean }>) : [];
      const detailParts = [`tools=${toolNames.length}`, `profiles=${profiles.length}`];
      const running = profiles.find((p) => p.browserRunning && p.profileId);
      if (running?.profileId) {
        if (!((await client.callTool({ name: "session_status", arguments: { profileId: running.profileId } })) as ToolCallEnvelope).isError) detailParts.push("session_status=ok");
        if (config.readUrl) {
          if (((await client.callTool({ name: "navigate", arguments: { profileId: running.profileId, url: config.readUrl } })) as ToolCallEnvelope).isError) throw new Error("MCP navigate to --read-url failed");
          const readRes = (await client.callTool({ name: "read_page", arguments: { profileId: running.profileId } })) as ToolCallEnvelope;
          if (readRes.isError) throw new Error("MCP read_page on --read-url failed");
          if (JSON.stringify(parseToolJson(readRes)).includes(mcpToken)) throw new Error("Secret leak detected in read_page payload");
          detailParts.push("read_url=ok");
        }
      } else if (config.readUrl) {
        detailParts.push("read_url=skipped(no_running_profile)");
      }
      return detailParts.join(", ");
    } finally {
      await client.close().catch(() => {});
      await transport.close().catch(() => {});
    }
  });
}

async function runLocalChecks(config: SmokeConfig, checks: SmokeCheckResult[]): Promise<void> {
  const [{ startLocalDaemon }, { HansonAdminClient }, { removeDirWithRetry }, { startControlledTestSites }] = await Promise.all([
    import("../src/bootstrap.ts"),
    import("../src/cli/client.ts"),
    import("../tests/fixtures/cleanup.ts"),
    import("../tests/fixtures/test-sites.ts"),
  ]);
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-smoke-local-"));
  const prevAllowLoopback = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
  process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = "1";
  let sites: Awaited<ReturnType<typeof startControlledTestSites>> | null = null;
  let hub: Awaited<ReturnType<typeof startLocalDaemon>> | null = null;
  let mcpClient: { client: Client; transport: StreamableHTTPClientTransport } | null = null;
  const secrets: string[] = [];

  try {
    sites = await startControlledTestSites();
    const { siteAOrigin, siteBOrigin } = sites;
    hub = await startLocalDaemon({ homeDir: tempHome, port: 0, relayConfig: null, installSignalHandlers: false });
    const { port, adminToken } = hub.daemon;
    secrets.push(adminToken);

    const admin = new HansonAdminClient({ homeDir: tempHome, port, adminToken });
    const current = (await (await fetch(`http://127.0.0.1:${port}/api/controls`, { headers: { "X-HansonHub-Admin-Token": adminToken } })).json()) as {
      revision: number;
      controls: { hub: Record<string, unknown> };
    };
    const strictRes = await fetch(`http://127.0.0.1:${port}/api/controls`, {
      method: "PUT",
      headers: { "X-HansonHub-Admin-Token": adminToken, "Content-Type": "application/json" },
      body: JSON.stringify({ revision: current.revision, controls: { ...current.controls, hub: { ...current.controls.hub, strictMode: true } } }),
    });
    if (!strictRes.ok) throw new Error(`Failed to enable Strict Mode: HTTP ${strictRes.status}`);

    const profile = await admin.createProfile({ id: "smoke-studio", name: "Smoke Studio" });
    const launched = await admin.launchProfile(profile.id, { headless: true });
    const createdClient = await admin.createClient("smoke-mcp-client");
    secrets.push(createdClient.token);
    await admin.grantPolicy({ clientId: createdClient.client.id, profileId: profile.id, origin: siteAOrigin, readAllowed: true, interactMode: "approve" });

    await runCheck(checks, "local_mcp_and_policy", secrets, async () => {
      mcpClient = await connectMcpClient(`http://127.0.0.1:${port}/mcp`, createdClient.token);
      if (((await mcpClient.client.callTool({ name: "list_profiles", arguments: {} })) as ToolCallEnvelope).isError) throw new Error("list_profiles returned isError=true");
      if (((await mcpClient.client.callTool({ name: "navigate", arguments: { profileId: profile.id, url: `${siteAOrigin}/public-info` } })) as ToolCallEnvelope).isError) throw new Error("navigate to authorized Site A failed");
      const readRes = (await mcpClient.client.callTool({ name: "read_page", arguments: { profileId: profile.id } })) as ToolCallEnvelope;
      if (readRes.isError || !String(parseToolJson(readRes).text).includes("Public export help")) throw new Error("read_page did not return expected Site A content");
      const statusRes = (await mcpClient.client.callTool({ name: "session_status", arguments: { profileId: profile.id, origin: siteAOrigin } })) as ToolCallEnvelope;
      if (statusRes.isError || parseToolJson(statusRes).browserRunning !== true) throw new Error("session_status did not report browserRunning=true");
      sites!.resetSiteBHits();
      const blockedSiteB = (await mcpClient.client.callTool({ name: "navigate", arguments: { profileId: profile.id, url: `${siteBOrigin}/secret` } })) as ToolCallEnvelope;
      if (!blockedSiteB.isError || parseToolJson(blockedSiteB).code !== "ORIGIN_NOT_ALLOWED" || sites!.getSiteBHits().length !== 0) throw new Error("Unauthorized Site B navigation was not denied with 0 hits");
      const blockedSsrf = (await mcpClient.client.callTool({ name: "navigate", arguments: { profileId: profile.id, url: "http://169.254.169.254/latest/meta-data/" } })) as ToolCallEnvelope;
      if (!blockedSsrf.isError || parseToolJson(blockedSsrf).code !== "ORIGIN_NOT_ALLOWED") throw new Error("SSRF metadata navigation was not blocked");
      return "list_profiles, navigate, read_page, session_status, Site B denial (0 hits), SSRF block verified";
    });

    await runCheck(checks, "local_portal_watch_live", secrets, async () => {
      const cdpBrowser = await chromium.connectOverCDP(`http://127.0.0.1:${launched.cdpPort}`);
      const viewerBrowser = await chromium.launch({ executablePath: discoverBrowser()?.executablePath });
      try {
        const remotePage = cdpBrowser.contexts()[0]?.pages()[0] ?? (await cdpBrowser.contexts()[0]!.newPage());
        await remotePage.setContent(`<!doctype html><body style="margin:0;background:#102542;color:#f8fafc;font:6vw system-ui;display:grid;place-items:center;height:100vh"><main id="status">FRAME_ONE</main></body>`);
        const base = `http://127.0.0.1:${port}`;
        const viewer = await viewerBrowser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: "dark", hasTouch: true });
        viewer.setDefaultTimeout(config.timeoutMs);
        const errors: string[] = [];
        attachPageMonitors(viewer, base, errors);
        await viewer.request.get(`${base}/?token=${encodeURIComponent(adminToken)}`);
        await viewer.goto(`${base}/`, { waitUntil: "domcontentloaded" });
        await viewer.locator(".workspace-notifications").waitFor({ state: "visible" });
        await assertNoOverflow(viewer, config.screenshotDir, "local-portal-desktop-overflow.png", "Desktop 1280x800 local Portal");
        await viewer.setViewportSize({ width: 390, height: 844 });
        await assertNoOverflow(viewer, config.screenshotDir, "local-portal-mobile-overflow.png", "Mobile 390x844 local Portal");
        await verifyWatchLiveCanvas(viewer, () =>
          remotePage.evaluate(() => {
            document.body.style.background = "#065f46";
            const el = document.getElementById("status");
            if (el) el.textContent = "FRAME_TWO";
          })
        );
        if (errors.length > 0) {
          await saveFailureShot(viewer, config.screenshotDir, "local-portal-errors.png");
          throw new Error(`Portal errors: ${errors.slice(0, 5).join(" | ")}`);
        }
        return "Desktop 1280x800 + Mobile 390x844 dark verified; Watch Live canvas repainted with zero errors";
      } finally {
        await viewerBrowser.close();
        await cdpBrowser.close();
      }
    });
  } finally {
    const activeMcp = mcpClient as { client: Client; transport: StreamableHTTPClientTransport } | null;
    if (activeMcp) {
      await activeMcp.client.close().catch(() => {});
      await activeMcp.transport.close().catch(() => {});
    }
    if (hub) await hub.stop({ stopBrowsers: true });
    if (prevAllowLoopback === undefined) delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
    else process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = prevAllowLoopback;
    sites?.close();
    await removeDirWithRetry(tempHome);
  }
}

export async function runSmoke(config: SmokeConfig): Promise<SmokeReport> {
  const startedMs = Date.now();
  const checks: SmokeCheckResult[] = [];
  const secrets = config.mcpToken ? [config.mcpToken] : [];
  try {
    if (config.mode === "hosted") await runHostedChecks(config, checks, secrets);
    else await runLocalChecks(config, checks);
  } catch (err) {
    checks.push({ name: `${config.mode}_runner`, status: "fail", durationMs: Date.now() - startedMs, error: redactSecrets(err instanceof Error ? err.message : String(err), secrets) });
  }
  const finishedMs = Date.now();
  return {
    ok: checks.every((c) => c.status !== "fail") && checks.some((c) => c.status === "pass"),
    mode: config.mode, startedAt: new Date(startedMs).toISOString(), finishedAt: new Date(finishedMs).toISOString(),
    durationMs: finishedMs - startedMs, checks,
    summary: { passed: checks.filter((c) => c.status === "pass").length, failed: checks.filter((c) => c.status === "fail").length, skipped: checks.filter((c) => c.status === "skip").length },
  };
}

export function formatHumanReport(report: SmokeReport): string {
  const lines = [`HansOnHub smoke (${report.mode}): ${report.ok ? "PASS" : "FAIL"} (${report.durationMs}ms)`];
  for (const check of report.checks) {
    const extra = check.error ? ` — ${check.error}` : check.detail ? ` — ${check.detail}` : "";
    lines.push(`  [${check.status.toUpperCase()}] ${check.name} (${check.durationMs}ms)${extra}`);
  }
  return lines.join("\n");
}

if (import.meta.main) {
  let config: SmokeConfig;
  try {
    const parsed = parseSmokeArgs(process.argv.slice(2));
    if (parsed.help) {
      console.log(formatSmokeHelp());
      process.exit(0);
    }
    config = resolveSmokeConfig(parsed, process.env);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
  runSmoke(config)
    .then((report) => {
      console.log(config.json ? JSON.stringify(report, null, 2) : formatHumanReport(report));
      process.exit(report.ok ? 0 : 1);
    })
    .catch((err) => {
      console.error(redactSecrets(err instanceof Error ? err.message : String(err), config.mcpToken ? [config.mcpToken] : []));
      process.exit(1);
    });
}
