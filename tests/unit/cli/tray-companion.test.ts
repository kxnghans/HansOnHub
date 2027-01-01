import { afterEach, describe, expect, test } from "bun:test";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  ADMIN_TOKEN_HEADER,
  assertLoopbackBaseUrl,
  computeBackoffDelayMs,
  DaemonClientError,
  discoverDaemon,
  TrayDaemonClient,
} from "../../../apps/tray/src/daemon-client.ts";
import { buildTrayMenuModel } from "../../../apps/tray/src/menu-model.ts";
import { TrayStateStore, summarizeVaultHealth } from "../../../apps/tray/src/tray-state.ts";
import {
  createWiredTrayController,
  HeadlessJsonTrayAdapter,
  type NativeHostTrayAdapter,
} from "../../../apps/tray/src/tray-controller.ts";
import { runTrayCli } from "../../../apps/tray/src/cli-entry.ts";
import type { TrayMenuModel, TrayProfileSummary } from "../../../apps/tray/src/types.ts";

interface MockDaemonState {
  paused: boolean;
  pendingApprovalsCount: number;
  pendingChallengesCount: number;
  profiles: TrayProfileSummary[];
  relayEnabled: boolean;
  relayState: "disconnected" | "connecting" | "connected" | "error";
  vaults: Array<{
    id: string;
    label: string;
    installed: boolean;
    state: "not_installed" | "needs_setup" | "locked" | "ready";
    configured?: boolean;
  }>;
  receivedPaths: string[];
  failSseCount: number;
  sseConnections: number;
  stopDaemonCalls: number;
  stopProfileCalls: string[];
  launchProfileCalls: string[];
}

interface MockDaemonHandle {
  homeDir: string;
  port: number;
  token: string;
  state: MockDaemonState;
  pushSseEvent: (kind: string) => void;
  closeSseClients: () => void;
  close: () => Promise<void>;
}

const tempDirs: string[] = [];
const activeDaemons: MockDaemonHandle[] = [];

function createTempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hansonhub-tray-test-"));
  tempDirs.push(dir);
  return dir;
}

function writeDaemonFiles(
  homeDir: string,
  stateObj: Record<string, unknown>,
  token?: string,
): void {
  fs.mkdirSync(homeDir, { recursive: true });
  fs.writeFileSync(path.join(homeDir, "daemon.json"), JSON.stringify({ instanceId: "test-instance", ...stateObj }), "utf8");
  if (token !== undefined) {
    fs.writeFileSync(path.join(homeDir, "admin.token"), `${token}\n`, "utf8");
  }
}

async function startMockDaemon(overrides?: Partial<MockDaemonState>): Promise<MockDaemonHandle> {
  const homeDir = createTempHome();
  const token = "tray-secret-token-0123456789abcdef0123456789abcdef";
  const sseResponses = new Set<http.ServerResponse>();

  const state: MockDaemonState = {
    paused: false,
    pendingApprovalsCount: 0,
    pendingChallengesCount: 0,
    profiles: [
      {
        id: "work",
        name: "Work Chrome",
        browserRunning: true,
        attached: true,
        unmanaged: false,
        isProtected: false,
        tabCount: 4,
      },
      {
        id: "personal",
        name: "Personal",
        browserRunning: false,
        attached: false,
        unmanaged: false,
        isProtected: false,
      },
      {
        id: "external-chrome",
        name: "Daily Chrome",
        browserRunning: true,
        attached: true,
        unmanaged: true,
        isProtected: true,
      },
    ],
    relayEnabled: true,
    relayState: "connected",
    vaults: [
      { id: "bitwarden", label: "Bitwarden", installed: true, state: "ready", configured: true },
      { id: "infisical", label: "Infisical", installed: true, state: "locked", configured: true },
    ],
    receivedPaths: [],
    failSseCount: 0,
    sseConnections: 0,
    stopDaemonCalls: 0,
    stopProfileCalls: [],
    launchProfileCalls: [],
    ...overrides,
  };

  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;
    state.receivedPaths.push(`${req.method ?? "GET"} ${pathname}`);

    const authHeader = req.headers[ADMIN_TOKEN_HEADER];
    if (pathname === "/api/health") {
      expect(authHeader).toBeUndefined();
      res.end(JSON.stringify({ ok: true, service: "hansonhub", instanceId: "test-instance" }));
      return;
    }
    if (authHeader !== token) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { code: "UNAUTHORIZED", message: `bad token ${token}` } }));
      return;
    }

    if (pathname === "/api/status" && req.method === "GET") {
      const running = state.profiles.filter((profile) => profile.browserRunning).length;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          version: "0.9.0",
          pid: process.pid,
          host: "127.0.0.1",
          port: (server.address() as { port: number }).port,
          nodeName: "test-mac",
          paused: state.paused,
          profilesCount: state.profiles.length,
          activeBrowsersCount: running,
          pendingApprovalsCount: state.pendingApprovalsCount,
          relay: {
            enabled: state.relayEnabled,
            state: state.relayState,
            relayOrigin: "https://relay.example.com",
            nodeId: "test-mac",
            remoteMcpUrl: "https://relay.example.com/nodes/test-mac/mcp",
            lastConnectedAt: new Date().toISOString(),
            lastError: null,
          },
          detectedVaults: state.vaults,
        }),
      );
      return;
    }

    if (pathname === "/api/profiles" && req.method === "GET") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ profiles: state.profiles }));
      return;
    }

    if (pathname === "/api/challenges" && req.method === "GET") {
      const challenges = Array.from({ length: state.pendingChallengesCount }, (_, idx) => ({
        id: `chal-${idx}`,
      }));
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ challenges }));
      return;
    }

    if (pathname === "/api/pause" && req.method === "POST") {
      let body = "";
      req.on("data", (chunk: Buffer) => {
        body += chunk.toString("utf8");
      });
      req.on("end", () => {
        const parsed = JSON.parse(body) as { paused?: boolean };
        state.paused = parsed.paused === true;
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ paused: state.paused }));
      });
      return;
    }

    const launchMatch = /^\/api\/profiles\/([^/]+)\/launch$/.exec(pathname);
    if (launchMatch && req.method === "POST") {
      const id = decodeURIComponent(launchMatch[1] ?? "");
      state.launchProfileCalls.push(id);
      state.profiles = state.profiles.map((profile) =>
        profile.id === id ? { ...profile, browserRunning: true, attached: true } : profile,
      );
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ runtime: { profileId: id } }));
      return;
    }

    const stopMatch = /^\/api\/profiles\/([^/]+)\/stop$/.exec(pathname);
    if (stopMatch && req.method === "POST") {
      const id = decodeURIComponent(stopMatch[1] ?? "");
      state.stopProfileCalls.push(id);
      state.profiles = state.profiles.map((profile) =>
        profile.id === id ? { ...profile, browserRunning: false, attached: false } : profile,
      );
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ profileId: id, stopped: true }));
      return;
    }

    if (pathname === "/api/daemon/stop" && req.method === "POST") {
      state.stopDaemonCalls += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ stopping: true }));
      return;
    }

    if (pathname === "/api/events" && req.method === "GET") {
      state.sseConnections += 1;
      if (state.failSseCount > 0) {
        state.failSseCount -= 1;
        res.writeHead(503, { "Content-Type": "text/plain" });
        res.end("temporarily unavailable");
        return;
      }
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      res.write("retry: 250\n: connected\n\n");
      sseResponses.add(res);
      req.on("close", () => {
        sseResponses.delete(res);
      });
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: { code: "NOT_FOUND", message: "Not found" } }));
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as { port: number };
  writeDaemonFiles(
    homeDir,
    {
      pid: process.pid,
      host: "127.0.0.1",
      port: address.port,
      version: "0.9.0",
      homeDir,
      startedAt: new Date().toISOString(),
    },
    token,
  );

  const handle: MockDaemonHandle = {
    homeDir,
    port: address.port,
    token,
    state,
    pushSseEvent: (kind: string) => {
      const frame = `event: notification_update\ndata: ${JSON.stringify({ kind, ts: Date.now() })}\n\n`;
      for (const client of sseResponses) {
        client.write(frame);
      }
    },
    closeSseClients: () => {
      for (const client of sseResponses) {
        client.end();
      }
      sseResponses.clear();
    },
    close: async () => {
      handle.closeSseClients();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  activeDaemons.push(handle);
  return handle;
}

async function waitFor(predicate: () => boolean, timeoutMs: number = 3_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error("Timed out waiting for condition");
}

afterEach(async () => {
  while (activeDaemons.length > 0) {
    const daemon = activeDaemons.pop();
    if (daemon) {
      await daemon.close();
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("tray daemon loopback enforcement & secret hygiene", () => {
  test("rejects non-loopback hosts, non-http schemes, and embedded credentials", () => {
    expect(assertLoopbackBaseUrl("http://127.0.0.1:4321")).toBe("http://127.0.0.1:4321");
    expect(() => assertLoopbackBaseUrl("http://0.0.0.0:4321")).toThrow(DaemonClientError);
    expect(() => assertLoopbackBaseUrl("http://example.com:4321")).toThrow(DaemonClientError);
    expect(() => assertLoopbackBaseUrl("http://192.168.1.5:4321")).toThrow(DaemonClientError);
    expect(() => assertLoopbackBaseUrl("https://127.0.0.1:4321")).toThrow(DaemonClientError);
    expect(() => assertLoopbackBaseUrl("http://user:pass@127.0.0.1:4321")).toThrow(DaemonClientError);
    expect(() => assertLoopbackBaseUrl("http://localhost:4321")).toThrow(DaemonClientError);
    expect(() => assertLoopbackBaseUrl("http://127.0.0.1:4321/api")).toThrow(DaemonClientError);
  });

  test("discoverDaemon fails closed on non-loopback daemon.json host", () => {
    const homeDir = createTempHome();
    writeDaemonFiles(homeDir, { host: "0.0.0.0", port: 4321, pid: 123, version: "0.9.0" }, "tok");
    expect(() => discoverDaemon(homeDir)).toThrow(/non-loopback/i);
  });

  test("never sends credentials to a different loopback instance", async () => {
    const daemon = await startMockDaemon();
    writeDaemonFiles(daemon.homeDir, {
      host: "127.0.0.1", port: daemon.port, pid: process.pid, version: "0.9.0", instanceId: "stale",
    });
    await expect(new TrayDaemonClient({ homeDir: daemon.homeDir }).fetchSnapshot()).rejects.toThrow(/instance/);
    expect(daemon.state.receivedPaths).toEqual(["GET /api/health"]);
  });

  test("redacts admin token from daemon error messages and never puts it in portal URLs", async () => {
    const daemon = await startMockDaemon();
    writeDaemonFiles(
      daemon.homeDir,
      { host: "127.0.0.1", port: daemon.port, pid: process.pid, version: "0.9.0" },
      "wrong-token-should-not-leak-abcdef123456",
    );
    const client = new TrayDaemonClient({ homeDir: daemon.homeDir });
    let capturedError = "";
    try {
      await client.fetchSnapshot();
    } catch (err: unknown) {
      capturedError = err instanceof Error ? err.message : String(err);
    }
    expect(capturedError).toContain("401");
    expect(capturedError).not.toContain("wrong-token-should-not-leak-abcdef123456");

    const portalUrl = client.getPortalUrl({ view: "approvals", token: "should-strip" });
    expect(portalUrl).toBe(`http://127.0.0.1:${daemon.port}/?view=approvals`);
    expect(portalUrl).not.toContain("token");
  });

  test("computeBackoffDelayMs grows exponentially and respects max cap", () => {
    expect(computeBackoffDelayMs(0, 100, 500)).toBe(100);
    expect(computeBackoffDelayMs(1, 100, 500)).toBe(200);
    expect(computeBackoffDelayMs(2, 100, 500)).toBe(400);
    expect(computeBackoffDelayMs(3, 100, 500)).toBe(500);
    expect(computeBackoffDelayMs(20, 100, 500)).toBe(500);
  });
});

describe("tray state store & menu builder", () => {
  test("summarizes vault health accurately and maps badges", () => {
    const summary = summarizeVaultHealth([
      { id: "bw", label: "Bitwarden", installed: true, state: "ready" },
      { id: "inf", label: "Infisical", installed: true, state: "locked" },
      { id: "op", label: "1Password", installed: false, state: "not_installed" },
    ]);
    expect(summary).toEqual({
      total: 3,
      installed: 2,
      ready: 1,
      locked: 1,
      needsSetup: 0,
      summary: "1 ready, 1 locked",
    });

    const store = new TrayStateStore();
    expect(store.getState().badge).toBe("offline");

    const attention = store.applySnapshot({
      baseUrl: "http://127.0.0.1:4321",
      version: "0.9.0",
      nodeName: "local",
      pid: 1,
      paused: false,
      profilesCount: 1,
      activeBrowsersCount: 1,
      pendingApprovalsCount: 2,
      pendingChallengesCount: 1,
      profiles: [],
      relay: null,
      detectedVaults: [],
      fetchedAt: "2027-01-01T00:00:00.000Z",
    });
    expect(attention.reachability).toBe("attention");
    expect(attention.badge).toBe("attention");
    expect(attention.pendingCount).toBe(3);

    const menu = buildTrayMenuModel(attention);
    const pendingItem = menu.items.find((item) => item.id === "pending-notifications");
    expect(pendingItem?.kind).toBe("action");
    if (pendingItem?.kind === "action") {
      expect(pendingItem.label).toBe("3 items need attention — Open Portal");
    }
  });

  test("never offers destructive stop action for unmanaged external Chrome profiles", () => {
    const store = new TrayStateStore();
    const state = store.applySnapshot({
      baseUrl: "http://127.0.0.1:4321",
      version: "0.9.0",
      nodeName: "local",
      pid: 1,
      paused: false,
      profilesCount: 2,
      activeBrowsersCount: 2,
      pendingApprovalsCount: 0,
      pendingChallengesCount: 0,
      profiles: [
        {
          id: "managed-work",
          name: "Work",
          browserRunning: true,
          attached: true,
          unmanaged: false,
          isProtected: false,
        },
        {
          id: "ext-chrome",
          name: "Daily Chrome",
          browserRunning: true,
          attached: true,
          unmanaged: true,
          isProtected: true,
        },
      ],
      relay: null,
      detectedVaults: [],
      fetchedAt: "2027-01-01T00:00:00.000Z",
    });

    const menu = buildTrayMenuModel(state);
    const unmanagedSub = menu.items.find((item) => item.id === "profile:ext-chrome");
    expect(unmanagedSub?.kind).toBe("submenu");
    if (unmanagedSub?.kind === "submenu") {
      const stopAction = unmanagedSub.items.find(
        (child) => child.kind === "action" && child.action.type === "stop_profile",
      );
      expect(stopAction).toBeUndefined();
      const watchAction = unmanagedSub.items.find(
        (child) => child.kind === "action" && child.action.type === "watch_profile",
      );
      expect(watchAction).toBeDefined();
    }

    const managedSub = menu.items.find((item) => item.id === "profile:managed-work");
    expect(managedSub?.kind).toBe("submenu");
    if (managedSub?.kind === "submenu") {
      const stopAction = managedSub.items.find(
        (child) => child.kind === "action" && child.action.type === "stop_profile",
      );
      expect(stopAction).toBeDefined();
    }
  });
});

describe("tray controller integration with mock HTTP/SSE daemon", () => {
  test("fetches status, toggles pause/resume, launches/stops managed profile, blocks unmanaged stop", async () => {
    const daemon = await startMockDaemon({ pendingApprovalsCount: 1, pendingChallengesCount: 1 });
    const rendered: TrayMenuModel[] = [];
    const openedUrls: string[] = [];
    const errors: string[] = [];

    const adapter: NativeHostTrayAdapter = {
      render: (menu) => {
        rendered.push(menu);
      },
      dispose: () => {},
    };

    const { controller } = createWiredTrayController({
      homeDir: daemon.homeDir,
      adapter,
      openUrl: (url) => {
        openedUrls.push(url);
      },
      onError: (msg) => {
        errors.push(msg);
      },
    });

    const initial = await controller.start({ watch: false });
    expect(initial.reachability).toBe("attention");
    expect(initial.pendingCount).toBe(2);
    expect(initial.runningProfilesCount).toBe(2);
    expect(rendered.length).toBe(1);

    await controller.handleAction({ type: "pause_all" });
    expect(controller.getState().paused).toBe(true);
    expect(controller.getState().badge).toBe("paused");

    await controller.handleAction({ type: "resume_agents" });
    expect(controller.getState().paused).toBe(false);

    await controller.handleAction({ type: "launch_profile", profileId: "personal" });
    expect(daemon.state.launchProfileCalls).toEqual(["personal"]);

    await controller.handleAction({ type: "stop_profile", profileId: "work" });
    expect(daemon.state.stopProfileCalls).toEqual(["work"]);

    // Defense-in-depth: unmanaged external profile stop must be refused by controller.
    await controller.handleAction({ type: "stop_profile", profileId: "external-chrome" });
    expect(daemon.state.stopProfileCalls).toEqual(["work"]);
    expect(errors.some((msg) => msg.includes("unmanaged"))).toBe(true);

    // Portal link never contains the admin token.
    await controller.handleAction({
      type: "open_portal",
      url: `http://127.0.0.1:${daemon.port}/`,
    });
    expect(openedUrls).toEqual([`http://127.0.0.1:${daemon.port}/`]);
    expect(openedUrls[0]).not.toContain(daemon.token);

    // Quit Tray is strictly non-destructive: daemon and browsers are never stopped.
    let quitCalled = false;
    const quitAdapter = new HeadlessJsonTrayAdapter({ writeLine: () => {} });
    const wired2 = createWiredTrayController({
      homeDir: daemon.homeDir,
      adapter: quitAdapter,
      onQuit: () => {
        quitCalled = true;
      },
    });
    await wired2.controller.start({ watch: false });
    await wired2.controller.handleAction({ type: "quit_tray", leavesDaemonRunning: true });
    expect(quitCalled).toBe(true);
    expect(quitAdapter.isDisposed()).toBe(true);
    expect(daemon.state.stopDaemonCalls).toBe(0);

    await controller.stop();
  });

  test("receives live SSE updates and recovers with backoff + polling fallback after drop", async () => {
    const daemon = await startMockDaemon({ failSseCount: 1 });
    const sseStates: string[] = [];
    const adapter = new HeadlessJsonTrayAdapter({ writeLine: () => {} });
    const { controller, client } = createWiredTrayController({
      homeDir: daemon.homeDir,
      adapter,
      sseReconnectBaseMs: 60,
      sseReconnectMaxMs: 200,
      pollFallbackIntervalMs: 80,
    });

    await controller.start({ watch: true });
    const orig = client.getConnectionState.bind(client);

    // Wait for initial failure -> polling_fallback -> reconnect to connected.
    await waitFor(() => {
      const s = orig();
      if (sseStates[sseStates.length - 1] !== s) {
        sseStates.push(s);
      }
      return daemon.state.sseConnections >= 2 && s === "connected";
    });
    expect(daemon.state.sseConnections).toBeGreaterThanOrEqual(2);

    // Mutate daemon state and emit SSE notification_update; tray updates automatically.
    daemon.state.pendingApprovalsCount = 3;
    daemon.pushSseEvent("approval");

    await waitFor(() => controller.getState().pendingApprovalsCount === 3);
    expect(controller.getState().badge).toBe("attention");
    expect(controller.getState().pendingCount).toBe(3);

    await controller.stop();
    expect(client.getConnectionState()).toBe("stopped");
  });
});

describe("cli-entry --once --json snapshot", () => {
  test("prints valid JSON snapshot when online and never leaks admin token", async () => {
    const daemon = await startMockDaemon({ pendingApprovalsCount: 2 });
    const lines: string[] = [];
    const exitCode = await runTrayCli(["--home", daemon.homeDir, "--once", "--json"], {
      writeLine: (line) => lines.push(line),
    });

    expect(exitCode).toBe(0);
    expect(lines.length).toBe(1);
    const raw = lines[0] ?? "";
    expect(raw).not.toContain(daemon.token);

    const parsed = JSON.parse(raw) as TrayMenuModel & { schemaVersion: number };
    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.badge).toBe("attention");
    expect(parsed.pendingCount).toBe(2);
    expect(parsed.runningProfilesCount).toBe(2);
    expect(parsed.title).toBe("HansOnHub · Running (2 profiles)");
    expect(parsed.items.some((item) => item.id === "quit-tray")).toBe(true);
  });

  test("emits clean offline JSON snapshot with exit code 0 when daemon is stopped", async () => {
    const emptyHome = createTempHome();
    const lines: string[] = [];
    const exitCode = await runTrayCli(["--home", emptyHome, "--once", "--json"], {
      writeLine: (line) => lines.push(line),
    });

    expect(exitCode).toBe(0);
    expect(lines.length).toBe(1);
    const parsed = JSON.parse(lines[0] ?? "") as TrayMenuModel;
    expect(parsed.reachability).toBe("offline");
    expect(parsed.badge).toBe("offline");
    expect(parsed.title).toBe("HansOnHub · Offline");
  });
});
