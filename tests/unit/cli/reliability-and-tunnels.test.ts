import { afterEach, describe, expect, test } from "bun:test";
import type { SpawnSyncReturns, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseCliArgs } from "../../../src/cli/args";
import { runCliCommand } from "../../../src/cli/commands";
import { prepareByoTunnelPlan } from "../../../src/cli/tunnel";
import { buildServicePlan, installOsService, runMatchingWindowsTask, encodeServiceDefinition } from "../../../src/cli/service";
import { getAdminTokenPath } from "../../../src/contracts/paths";
import { DaemonServer, type DaemonStopReason } from "../../../src/server/daemon";
import { FakeBrowserRuntime, FakePolicyEvaluator, FakeStateStore } from "../server/fakes";

const tempDirs: string[] = [];

function createTempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hanson-cli-reliability-"));
  tempDirs.push(dir);
  fs.writeFileSync(getAdminTokenPath(dir), "adm_test_token_1234567890", "utf8");
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe("CLI reliability, token rotate, BYO tunnels, profile attach/clear-cookies, and pause", () => {
  test("prepareByoTunnelPlan validates URL, auto-registers allowedHosts, and generates safe tunnel commands", () => {
    const homeDir = createTempHome();

    const tsPlan = prepareByoTunnelPlan({
      homeDir,
      port: 4321,
      provider: "tailscale",
      detectTailscaleHostFn: () => "laptop.tailbeb795.ts.net",
    });
    expect(tsPlan.hostname).toBe("laptop.tailbeb795.ts.net");
    expect(tsPlan.remoteMcpUrl).toBe("https://laptop.tailbeb795.ts.net:8443/mcp");
    expect(tsPlan.command).toBe("tailscale serve --bg --https=8443 http://127.0.0.1:4321");
    expect(tsPlan.allowedHostsRegistered).toBe(true);

    // Adding a second BYO host preserves existing allowedHosts entries cleanly.
    const cfPlan = prepareByoTunnelPlan({
      homeDir,
      port: 4321,
      provider: "cloudflared",
      publicUrl: "https://mcp.example.org",
    });
    expect(cfPlan.remoteMcpUrl).toBe("https://mcp.example.org/mcp");
    expect(cfPlan.command).toBe("cloudflared tunnel --url http://127.0.0.1:4321");
    expect(cfPlan.allowedHostsValue).toBe("laptop.tailbeb795.ts.net,mcp.example.org");

    const ngrokPlan = prepareByoTunnelPlan({
      homeDir,
      port: 4321,
      provider: "ngrok",
      publicUrl: "https://demo.ngrok.app",
    });
    expect(ngrokPlan.command).toBe("ngrok http --url=https://demo.ngrok.app http://127.0.0.1:4321");

    const persisted = JSON.parse(
      fs.readFileSync(path.join(homeDir, "config.json"), "utf8")
    ) as { allowedHosts?: string };
    expect(persisted.allowedHosts).toBe("laptop.tailbeb795.ts.net,mcp.example.org,demo.ngrok.app");
  });

  test("executes token rotate, pause, profile attach, profile clear-cookies, and status diagnostics against daemon HTTP API", async () => {
    const homeDir = createTempHome();
    const observed: Array<{ method: string; url: string; body: unknown }> = [];

    const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const parsedBody =
        typeof init?.body === "string" && init.body.length > 0
          ? (JSON.parse(init.body) as unknown)
          : null;
      observed.push({ method, url, body: parsedBody });

      if (url.endsWith("/api/clients/cli_1/rotate")) {
        return Response.json({
          client: {
            id: "cli_1",
            name: "Claude Desktop",
            tokenPrefix: "hsn_newprefix",
            createdAt: "2026-12-11T00:00:00.000Z",
            revokedAt: null,
          },
          token: "hsn_newprefix_secret_rotated_value",
        });
      }
      if (url.endsWith("/api/pause")) {
        const paused = Boolean((parsedBody as { paused?: boolean } | null)?.paused);
        return Response.json({ paused, updatedAt: "2026-12-11T00:00:00.000Z" });
      }
      if (url.endsWith("/api/profiles/attach")) {
        return Response.json({
          profile: {
            id: "ext-chrome",
            name: "Work Chrome",
            userDataDir: "/tmp/work",
            createdAt: "2026-12-11T00:00:00.000Z",
            updatedAt: "2026-12-11T00:00:00.000Z",
          },
        });
      }
      if (url.endsWith("/api/profiles/default/clear-cookies")) {
        return Response.json({
          cleared: true,
          profileId: "default",
          origin: "https://drive.google.com",
        });
      }
      if (url.endsWith("/api/status")) {
        return Response.json({
          ok: true,
          version: "0.1.0-beta.2",
          pid: 1234,
          host: "127.0.0.1",
          port: 4321,
          uptimeSeconds: 42,
          rssBytes: 64 * 1024 * 1024,
          browserDiscovery: null,
          profilesCount: 1,
          activeBrowsersCount: 1,
          clientsCount: 1,
          activePoliciesCount: 2,
          pendingApprovalsCount: 0,
          paused: false,
        });
      }
      if (url.endsWith("/health")) {
        return Response.json({ ok: true, service: "hansonhub-relay" });
      }
      return new Response("Not Found", { status: 404 });
    }) as unknown as typeof fetch;

    // 1. token rotate
    const rotateOut: string[] = [];
    expect(
      await runCliCommand(parseCliArgs(["token", "rotate", "cli_1"]), {
        homeDir,
        env: { HANSONHUB_KEYCHAIN_MODE: "file" },
        fetchImpl: fakeFetch,
        stdout: (line) => rotateOut.push(line),
      })
    ).toBe(0);
    expect(rotateOut.join("\n")).toContain("hsn_newprefix_secret_rotated_value");
    expect(rotateOut.join("\n")).toContain("Streamable HTTP config:");

    // 2. pause and pause --resume
    const pauseOut: string[] = [];
    expect(
      await runCliCommand(parseCliArgs(["pause"]), {
        homeDir,
        env: { HANSONHUB_KEYCHAIN_MODE: "file" },
        fetchImpl: fakeFetch,
        stdout: (line) => pauseOut.push(line),
      })
    ).toBe(0);
    expect(pauseOut.join("\n")).toContain("PAUSED");

    const resumeOut: string[] = [];
    expect(
      await runCliCommand(parseCliArgs(["pause", "--resume"]), {
        homeDir,
        env: { HANSONHUB_KEYCHAIN_MODE: "file" },
        fetchImpl: fakeFetch,
        stdout: (line) => resumeOut.push(line),
      })
    ).toBe(0);
    expect(resumeOut.join("\n")).toContain("RESUMED");

    // 3. profile attach & clear-cookies
    const attachOut: string[] = [];
    expect(
      await runCliCommand(
        parseCliArgs([
          "profile",
          "attach",
          "ext-chrome",
          "--name",
          "Work Chrome",
          "--cdp",
          "http://127.0.0.1:9222",
        ]),
        {
          homeDir,
          env: { HANSONHUB_KEYCHAIN_MODE: "file" },
          fetchImpl: fakeFetch,
          stdout: (line) => attachOut.push(line),
        }
      )
    ).toBe(0);
    expect(attachOut.join("\n")).toContain('Attached unmanaged profile "ext-chrome"');

    const clearOut: string[] = [];
    expect(
      await runCliCommand(
        parseCliArgs([
          "profile",
          "clear-cookies",
          "default",
          "--origin",
          "https://drive.google.com",
        ]),
        {
          homeDir,
          env: { HANSONHUB_KEYCHAIN_MODE: "file" },
          fetchImpl: fakeFetch,
          stdout: (line) => clearOut.push(line),
        }
      )
    ).toBe(0);
    expect(clearOut.join("\n")).toContain("Cleared cookies and site storage for https://drive.google.com");

    // 4. status probes relay /health and surfaces sync-gap & legacy workers.dev warnings
    const statusOut: string[] = [];
    expect(
      await runCliCommand(parseCliArgs(["status"]), {
        homeDir,
        env: {
          HANSONHUB_KEYCHAIN_MODE: "file",
          HANSONHUB_RELAY_URL: "https://hansonhub-relay.hansoncreation.workers.dev",
          HANSONHUB_RELAY_SECRET: "relay_secret_value_1234567890",
        },
        fetchImpl: fakeFetch,
        stdout: (line) => statusOut.push(line),
      })
    ).toBe(0);
    const statusText = statusOut.join("\n");
    expect(statusText).toContain("Legacy relay URL");
    expect(statusText).toContain("hansonhub doctor --fix");
    expect(statusText).toContain("Cloud sync gap");
    expect(statusText).toContain("hansonhub login");
    expect(statusText).toContain("/health -> ok");

    expect(observed.some((req) => req.url.endsWith("/api/clients/cli_1/rotate"))).toBe(true);
    expect(observed.some((req) => req.url.endsWith("/api/pause"))).toBe(true);
    expect(observed.some((req) => req.url.endsWith("/api/profiles/attach"))).toBe(true);
    expect(observed.some((req) => req.url.endsWith("/api/profiles/default/clear-cookies"))).toBe(true);
  });

  test("Local Console HTML and React Portal source stay CSP-clean and expose pause, scope, cascade, proposal, and privacy controls", () => {
    const repoRoot = path.resolve(import.meta.dir, "../../..");
    const html = fs.readFileSync(path.join(repoRoot, "src", "dashboard", "index.html"), "utf8");
    const portalSrcDir = path.join(repoRoot, "portal", "src");
    const readTree = (dir: string): string => {
      const chunks: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          chunks.push(readTree(full));
        } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
          chunks.push(fs.readFileSync(full, "utf8"));
        }
      }
      return chunks.join("\n");
    };
    const portalSrc = readTree(portalSrcDir);
    const localAdapterSrc = fs.readFileSync(
      path.join(portalSrcDir, "adapters", "local.ts"),
      "utf8"
    );

    // Strict CSP compliance: no inline event handlers, no inline script bodies, no raw HTML injection.
    expect(html).not.toMatch(/\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)/i);
    expect(portalSrc).not.toContain("dangerouslySetInnerHTML");
    expect(portalSrc).not.toContain("innerHTML");

    // Local adapter wiring to required Control Portal endpoints.
    expect(localAdapterSrc).toContain("/api/pause");
    expect(localAdapterSrc).toContain("/api/controls");
    expect(localAdapterSrc).toContain("/api/policy-proposals");
    expect(localAdapterSrc).toContain("/api/privacy/export");
    // Retired controls must stay out of the portal (opt-out + Strict Mode replace them).
    expect(portalSrc).not.toContain("all_non_protected");
  });

  test("buildServicePlan includes explicit <UserId> in Windows LogonTrigger XML for non-elevated schtasks registration", () => {
    const homeDir = createTempHome();
    const plan = buildServicePlan({
      platform: "win32",
      homeDir,
      port: 4321,
      execPath: "C:\\Program Files\\nodejs\\node.exe",
      scriptPath: "C:\\snapshot\\cli.js",
      windowsUserId: "LAPTOP\\kobby&test",
    });

    expect(plan.manager).toBe("windows_task_scheduler");
    expect(plan.serviceName).toBe("HansOnHubDaemon");
    expect(plan.content).toContain("<LogonTrigger>");
    expect(plan.content).toContain("<UserId>LAPTOP\\kobby&amp;test</UserId>");
    expect(plan.content).toContain("<Hidden>true</Hidden>");
    expect(plan.content).toContain("<LogonType>InteractiveToken</LogonType>");
    expect(plan.content).toContain("<RunLevel>LeastPrivilege</RunLevel>");
    expect(plan.content).not.toContain("<RestartOnFailure>");
    expect(plan.launcherContent).toContain("__service-supervise");
    expect(plan.content).toContain("<Command>wscript.exe</Command>");
    expect(plan.content).toContain("//B //Nologo");
    expect(plan.launcherPath).toBe(path.join(homeDir, "service", "HansOnHubDaemon.vbs"));
    expect(plan.launcherContent).toContain("sh.Run(cmd, 0, True)");
    expect(plan.launcherContent).toContain('env("HANSONHUB_PORT") = "4321"');
    expect(plan.launcherContent).toContain('env("HANSONHUB_SERVICE") = "1"');

    // Verify HANSONHUB_SERVICE=1 is injected across macOS launchd and Linux systemd too (HH-36).
    const macPlan = buildServicePlan({
      platform: "darwin",
      homeDir,
      port: 4321,
      userHome: "/Users/operator",
    });
    expect(macPlan.content).toContain("<key>HANSONHUB_SERVICE</key>");
    expect(macPlan.content).toContain("<string>1</string>");
    expect(macPlan.content).toContain("<key>ThrottleInterval</key>");

    const linuxPlan = buildServicePlan({
      platform: "linux",
      homeDir,
      port: 4321,
      userHome: "/home/operator",
    });
    expect(linuxPlan.content).toContain("Environment=HANSONHUB_SERVICE=1");
    expect(linuxPlan.content).toContain("StartLimitIntervalSec=60");
    expect(linuxPlan.content).toContain("Restart=on-failure");
    expect(linuxPlan.reloadCommand).toEqual(["systemctl", "--user", "daemon-reload"]);
  });

  test("installOsService writes UTF-16LE BOM for Windows HansOnHubDaemon.vbs and preserves Unicode paths (HH-37)", () => {
    const baseTemp = createTempHome();
    const unicodeHome = path.join(baseTemp, "Users", "José", "hansonhub");
    const unicodeExec = "C:\\Users\\José\\bin\\hansonhub.exe";

    const fakeSpawn = (() =>
      ({
        pid: 1,
        output: [null, "", ""],
        stdout: "",
        stderr: "",
        status: 0,
        signal: null,
      }) as SpawnSyncReturns<string>) as unknown as typeof spawnSync;

    const result = installOsService({
      platform: "win32",
      homeDir: unicodeHome,
      port: 4321,
      execPath: unicodeExec,
      scriptPath: null,
      windowsUserId: "LAPTOP\\José",
      spawnImpl: fakeSpawn,
    });

    expect(result.installed).toBe(true);
    expect(result.plan.launcherPath).toBeDefined();

    const vbsBytes = fs.readFileSync(result.plan.launcherPath!);
    expect(vbsBytes[0]).toBe(0xff);
    expect(vbsBytes[1]).toBe(0xfe);

    const decodedVbs = vbsBytes.subarray(2).toString("utf16le");
    expect(decodedVbs).toContain(`env("HANSONHUB_HOME") = "${unicodeHome}"`);
    expect(decodedVbs).toContain('env("HANSONHUB_SERVICE") = "1"');
    expect(decodedVbs).toContain(unicodeExec);
  });

  test("RSS watchdog passes reason 'watchdog', exits 75 under HANSONHUB_SERVICE=1, respawns standalone, and operator stop exits 0 (HH-36)", async () => {
    // 1. DaemonServer passes distinct stop reasons for watchdog vs operator shutdown.
    const observedReasons: Array<DaemonStopReason | undefined> = [];
    const store = new FakeStateStore();
    const policy = new FakePolicyEvaluator(store);
    const browser = new FakeBrowserRuntime(store, policy);
    const daemon = new DaemonServer({
      homeDir: createTempHome(),
      host: "127.0.0.1",
      port: 0,
      store,
      policy,
      browser,
      enableRssWatchdog: true,
      rssWatchdogThresholdBytes: 1024 * 1024,
      rssWatchdogMinIdleDurationMs: 0,
      rssWatchdogIntervalMs: 50,
      getRssBytes: () => 2 * 1024 * 1024,
      onRequestStop: async (opts) => {
        observedReasons.push(opts?.reason);
        await daemon.stop({ stopBrowsers: opts?.stopBrowsers ?? false, reason: opts?.reason });
      },
    });
    await daemon.start();
    const deadline = Date.now() + 2_000;
    while (observedReasons.length === 0 && Date.now() < deadline) {
      await Bun.sleep(10);
    }
    await daemon.stop();
    expect(observedReasons).toEqual(["watchdog"]);

    // Allocate an ephemeral loopback port for each foreground CLI run so parseCliArgs stays strict (1..65535).
    const reserveFreePort = (): number => {
      const probe = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response("ok") });
      const port = probe.port ?? 0;
      probe.stop(true);
      return port;
    };

    // 2. Foreground CLI in service mode (HANSONHUB_SERVICE=1) exits with code 75 on watchdog trigger.
    const serviceHome = createTempHome();
    let respawnCalledInServiceMode = false;
    const servicePort = reserveFreePort();
    const serviceExitCode = await runCliCommand(
      parseCliArgs(["start", "--foreground", "--port", String(servicePort)]),
      {
        homeDir: serviceHome,
        env: { HANSONHUB_SERVICE: "1", HANSONHUB_KEYCHAIN_MODE: "file" },
        stdout: () => {},
        daemonOptions: {
          enableRssWatchdog: true,
          rssWatchdogThresholdBytes: 1024 * 1024,
          rssWatchdogMinIdleDurationMs: 0,
          rssWatchdogIntervalMs: 50,
          getRssBytes: () => 2 * 1024 * 1024,
        },
        onWatchdogRespawn: async () => {
          respawnCalledInServiceMode = true;
        },
      }
    );
    expect(serviceExitCode).toBe(75);
    expect(respawnCalledInServiceMode).toBe(false);

    // 3. Standalone unsupervised mode respawns after port release and returns 0.
    const standaloneHome = createTempHome();
    let respawnedPort: number | null = null;
    const standalonePort = reserveFreePort();
    const standaloneExitCode = await runCliCommand(
      parseCliArgs(["start", "--foreground", "--port", String(standalonePort)]),
      {
        homeDir: standaloneHome,
        env: { HANSONHUB_KEYCHAIN_MODE: "file" },
        stdout: () => {},
        daemonOptions: {
          enableRssWatchdog: true,
          rssWatchdogThresholdBytes: 1024 * 1024,
          rssWatchdogMinIdleDurationMs: 0,
          rssWatchdogIntervalMs: 50,
          getRssBytes: () => 2 * 1024 * 1024,
        },
        onWatchdogRespawn: async ({ port }) => {
          respawnedPort = port;
        },
      }
    );
    expect(standaloneExitCode).toBe(0);
    expect(respawnedPort).not.toBeNull();
    expect(respawnedPort!).toBe(standalonePort);

    // 4. Normal operator stop via /api/daemon/stop returns exit code 0 without restarting.
    const operatorHome = createTempHome();
    let respawnCalledOnOperatorStop = false;
    let boundPort = 0;
    const operatorPort = reserveFreePort();
    const operatorPromise = runCliCommand(
      parseCliArgs(["start", "--foreground", "--port", String(operatorPort)]),
      {
        homeDir: operatorHome,
        env: { HANSONHUB_SERVICE: "1", HANSONHUB_KEYCHAIN_MODE: "file" },
        stdout: (line) => {
          const match = /listening on http:\/\/127\.0\.0\.1:(\d+)/.exec(line);
          if (match?.[1]) {
            boundPort = Number(match[1]);
          }
        },
        daemonOptions: {
          enableRssWatchdog: false,
        },
        onWatchdogRespawn: async () => {
          respawnCalledOnOperatorStop = true;
        },
      }
    );

    const waitPortDeadline = Date.now() + 3_000;
    while (boundPort === 0 && Date.now() < waitPortDeadline) {
      await Bun.sleep(10);
    }
    expect(boundPort).toBeGreaterThan(0);

    const adminToken = fs.readFileSync(getAdminTokenPath(operatorHome), "utf8").trim();
    const stopRes = await fetch(`http://127.0.0.1:${boundPort}/api/daemon/stop`, {
      method: "POST",
      headers: {
        "X-HansonHub-Admin-Token": adminToken,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ stopBrowsers: false }),
    });
    expect(stopRes.status).toBe(200);
    expect(await operatorPromise).toBe(0);
    expect(respawnCalledOnOperatorStop).toBe(false);
  });
});

test("Windows start uses only a registered matching launcher and never creates a task", () => {
  const homeDir = createTempHome();
  const calls: string[] = [];
  const options = { platform: "win32" as const, homeDir, port: 4321, execPath: "hansonhub.exe" };
  const plan = buildServicePlan(options);
  let xml = plan.content;
  const spawnImpl = ((_cmd: string, args: string[]) => {
    calls.push(args[0]!);
    return { status: 0, stdout: Buffer.from(xml, "utf16le") };
  }) as unknown as typeof spawnSync;
  expect(runMatchingWindowsTask({ ...options, spawnImpl })).toBe(false);
  fs.mkdirSync(path.dirname(plan.launcherPath!), { recursive: true });
  fs.writeFileSync(plan.launcherPath!, encodeServiceDefinition({ platform: "win32", content: plan.launcherContent! }));
  expect(runMatchingWindowsTask({ ...options, port: 4322, spawnImpl })).toBe(false);
  expect(runMatchingWindowsTask({ ...options, spawnImpl })).toBe(true);
  xml = xml.replace("wscript.exe", "wrong.exe");
  expect(runMatchingWindowsTask({ ...options, spawnImpl })).toBe(false);
  expect(calls).toEqual(["/Query", "/Run", "/Query"]);
});
