import { afterEach, describe, expect, it } from "bun:test";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import type { Page } from "playwright-core";
import {
  buildRemoteDebuggingRequiredError,
  discoverDefaultBrowserTargets,
  getRemoteDebuggingInspectUrl,
  inferBrowserKindFromUserDataDir,
  isLoopbackTcpPortListening,
  listDefaultBrowserSpecs,
  matchDefaultBrowserSpec,
  probeDevToolsActivePort,
  readDevToolsActivePort,
  resolveDefaultBrowserTarget,
} from "../../../src/browser/default-browser-attach";
import { TabHumanActivityTracker } from "../../../src/browser/human-activity";
import { parseCliArgs } from "../../../src/cli/args";
import { AttachProfileInputSchema } from "../../../src/contracts";
import { frictionSteps } from "../../../src/server/mcp-recovery-guidance";

const tempDirs: string[] = [];
const openServers: net.Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startTcpListener(): Promise<{ port: number; server: net.Server }> {
  const server = net.createServer();
  openServers.push(server);
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    throw new Error("Failed to bind loopback TCP listener");
  }
  return { port: addr.port, server };
}

afterEach(async () => {
  while (openServers.length > 0) {
    const srv = openServers.pop()!;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("default-browser DevToolsActivePort attach", () => {
  it("parses valid DevToolsActivePort files (LF and CRLF) into loopback ws:// URLs", () => {
    const dir = makeTempDir("hh-dtap-");
    fs.writeFileSync(
      path.join(dir, "DevToolsActivePort"),
      "9222\r\n/devtools/browser/7f2b5a90-1234-4abc-9def-0123456789ab\r\n",
      "utf8",
    );

    const parsed = readDevToolsActivePort(dir);
    expect(parsed).not.toBeNull();
    expect(parsed?.port).toBe(9222);
    expect(parsed?.wsPath).toBe("/devtools/browser/7f2b5a90-1234-4abc-9def-0123456789ab");
    expect(parsed?.wsEndpoint).toBe(
      "ws://127.0.0.1:9222/devtools/browser/7f2b5a90-1234-4abc-9def-0123456789ab",
    );
  });

  it("rejects malformed, out-of-range, traversal, query-injected, oversized, and symlinked DevToolsActivePort files", () => {
    const cases = [
      "0\n/devtools/browser/abc\n",
      "70000\n/devtools/browser/abc\n",
      "notaport\n/devtools/browser/abc\n",
      "9222\n/devtools/browser/.\n",
      "9222\n/devtools/browser/..\n",
      "9222\n/devtools/browser/abc..def\n",
      "9222\n/devtools/browser/abc\nextra-line\n",
      "9222\n/devtools/page/abc\n",
      "9222\n/devtools/browser/abc?token=evil\n",
      "9222\n/devtools/browser/../../etc/passwd\n",
      "9222\nhttp://evil.example/devtools/browser/abc\n",
      "9222\n",
      "",
    ];

    for (const content of cases) {
      const dir = makeTempDir("hh-dtap-bad-");
      fs.writeFileSync(path.join(dir, "DevToolsActivePort"), content, "utf8");
      expect(readDevToolsActivePort(dir)).toBeNull();
    }

    // Oversized file rejected
    const bigDir = makeTempDir("hh-dtap-big-");
    fs.writeFileSync(
      path.join(bigDir, "DevToolsActivePort"),
      `9222\n/devtools/browser/${"a".repeat(5000)}\n`,
      "utf8",
    );
    expect(readDevToolsActivePort(bigDir)).toBeNull();

    // Symlink rejected
    const symDir = makeTempDir("hh-dtap-sym-");
    const targetFile = path.join(symDir, "target.txt");
    fs.writeFileSync(targetFile, "9222\n/devtools/browser/abc-123\n", "utf8");
    fs.symlinkSync(targetFile, path.join(symDir, "DevToolsActivePort"));
    expect(readDevToolsActivePort(symDir)).toBeNull();
  });

  it("detects live WebSocket-only DevToolsActivePort servers without requiring /json/version", async () => {
    const { port } = await startTcpListener();
    const dir = makeTempDir("hh-dtap-live-");
    fs.writeFileSync(
      path.join(dir, "DevToolsActivePort"),
      `${port}\n/devtools/browser/chrome-159-ws-only\n`,
      "utf8",
    );

    expect(await isLoopbackTcpPortListening(port)).toBe(true);
    const probe = await probeDevToolsActivePort(dir);
    expect(probe.live).toBe(true);
    expect(probe.activePort?.port).toBe(port);
    expect(probe.activePort?.wsEndpoint).toBe(
      `ws://127.0.0.1:${port}/devtools/browser/chrome-159-ws-only`,
    );
  });

  it("lists cross-OS everyday browser paths and inspect URLs for Chrome, Brave, Edge, Chromium, Vivaldi", () => {
    const macSpecs = listDefaultBrowserSpecs({ platform: "darwin", homeDir: "/Users/alice" });
    expect(macSpecs.find((s) => s.id === "chrome")?.userDataDir).toBe(
      "/Users/alice/Library/Application Support/Google/Chrome",
    );
    expect(macSpecs.find((s) => s.id === "brave")?.inspectUrl).toBe(
      "brave://inspect/#remote-debugging",
    );
    expect(macSpecs.find((s) => s.id === "edge")?.inspectUrl).toBe(
      "edge://inspect/#remote-debugging",
    );

    const winSpecs = listDefaultBrowserSpecs({
      platform: "win32",
      homeDir: "C:\\Users\\Alice",
      env: { LOCALAPPDATA: "C:\\Users\\Alice\\AppData\\Local" },
    });
    expect(winSpecs.find((s) => s.id === "chrome")?.userDataDir).toBe(
      "C:\\Users\\Alice\\AppData\\Local\\Google\\Chrome\\User Data",
    );
    expect(winSpecs.find((s) => s.id === "chrome-dev")?.userDataDir).toBe(
      "C:\\Users\\Alice\\AppData\\Local\\Google\\Chrome Dev\\User Data",
    );
    expect(winSpecs.find((s) => s.id === "brave")?.userDataDir).toBe(
      "C:\\Users\\Alice\\AppData\\Local\\BraveSoftware\\Brave-Browser\\User Data",
    );

    const linuxSpecs = listDefaultBrowserSpecs({
      platform: "linux",
      homeDir: "/home/alice",
      env: { XDG_CONFIG_HOME: "/home/alice/.config", CHROME_CONFIG_HOME: "/home/alice/.chrome-cfg" },
    });
    expect(linuxSpecs.find((s) => s.id === "chrome")?.userDataDir).toBe(
      "/home/alice/.chrome-cfg/google-chrome",
    );
    expect(linuxSpecs.find((s) => s.id === "chrome-canary")?.userDataDir).toBe(
      "/home/alice/.chrome-cfg/google-chrome-canary",
    );
    expect(linuxSpecs.find((s) => s.id === "chromium")?.userDataDir).toBe(
      "/home/alice/.config/chromium",
    );
    expect(matchDefaultBrowserSpec("/home/alice/.config/BraveSoftware/Brave-Browser", {
      platform: "linux",
      homeDir: "/home/alice",
      env: { XDG_CONFIG_HOME: "/home/alice/.config" },
    })?.id).toBe("brave");

    expect(inferBrowserKindFromUserDataDir("/Applications/BraveSoftware/Brave-Browser")).toBe("brave");
    expect(getRemoteDebuggingInspectUrl("brave")).toBe("brave://inspect/#remote-debugging");
    expect(getRemoteDebuggingInspectUrl("edge")).toBe("edge://inspect/#remote-debugging");
    expect(getRemoteDebuggingInspectUrl("chrome")).toBe("chrome://inspect/#remote-debugging");
  });

  it("prioritizes live remote-debugging browsers under auto discovery and resolves explicit browser selectors", async () => {
    const fakeHome = makeTempDir("hh-fake-home-");
    const appSupport =
      process.platform === "darwin"
        ? path.join(fakeHome, "Library", "Application Support")
        : process.platform === "win32"
          ? path.join(fakeHome, "AppData", "Local")
          : path.join(fakeHome, ".config");

    const chromeDir =
      process.platform === "darwin"
        ? path.join(appSupport, "Google", "Chrome")
        : process.platform === "win32"
          ? path.join(appSupport, "Google", "Chrome", "User Data")
          : path.join(appSupport, "google-chrome");
    const braveDir =
      process.platform === "darwin"
        ? path.join(appSupport, "BraveSoftware", "Brave-Browser")
        : process.platform === "win32"
          ? path.join(appSupport, "BraveSoftware", "Brave-Browser", "User Data")
          : path.join(appSupport, "BraveSoftware", "Brave-Browser");

    fs.mkdirSync(chromeDir, { recursive: true });
    fs.mkdirSync(braveDir, { recursive: true });

    const { port } = await startTcpListener();
    fs.writeFileSync(
      path.join(braveDir, "DevToolsActivePort"),
      `${port}\n/devtools/browser/brave-live-uuid\n`,
      "utf8",
    );

    const env =
      process.platform === "win32"
        ? { LOCALAPPDATA: appSupport }
        : process.platform === "linux"
          ? { XDG_CONFIG_HOME: appSupport }
          : {};

    const discovered = await discoverDefaultBrowserTargets({ homeDir: fakeHome, env });
    expect(discovered.length).toBe(2);
    expect(discovered[0]?.id).toBe("brave");
    expect(discovered[0]?.remoteDebuggingActive).toBe(true);
    expect(discovered[1]?.id).toBe("chrome");
    expect(discovered[1]?.remoteDebuggingActive).toBe(false);

    const autoTarget = await resolveDefaultBrowserTarget("auto", { homeDir: fakeHome, env });
    expect(autoTarget.id).toBe("brave");

    const chromeTarget = await resolveDefaultBrowserTarget("chrome", { homeDir: fakeHome, env });
    expect(chromeTarget.id).toBe("chrome");
    expect(chromeTarget.remoteDebuggingActive).toBe(false);

    const err = buildRemoteDebuggingRequiredError("everyday", braveDir, "brave");
    expect(err.code).toBe("BROWSER_UNAVAILABLE");
    expect(err.details?.reasonCode).toBe("REMOTE_DEBUGGING_NOT_ENABLED");
    expect(err.details?.inspectUrl).toBe("brave://inspect/#remote-debugging");
    expect(err.message).toContain("brave://inspect/#remote-debugging");
  });

  it("parses CLI --default-browser attach flags and validates schema exclusivity", () => {
    const parsed = parseCliArgs([
      "profile",
      "attach",
      "everyday",
      "--name",
      "My Chrome",
      "--default-browser",
      "brave",
    ]);
    expect(parsed.command).toBe("profile");
    if (parsed.command === "profile" && parsed.subcommand === "attach") {
      expect(parsed.defaultBrowser).toBe("brave");
      expect(parsed.cdpUrl).toBeUndefined();
      expect(parsed.userDataDir).toBeUndefined();
    }

    expect(() =>
      parseCliArgs([
        "profile",
        "attach",
        "everyday",
        "--name",
        "Conflict",
        "--default-browser",
        "chrome",
        "--cdp",
        "http://127.0.0.1:9222",
      ]),
    ).toThrow();

    expect(
      AttachProfileInputSchema.safeParse({ name: "My Chrome", defaultBrowser: "auto" }).success,
    ).toBe(true);
    expect(
      AttachProfileInputSchema.safeParse({
        name: "Both",
        defaultBrowser: "chrome",
        cdpUrl: "http://127.0.0.1:9222",
      }).success,
    ).toBe(false);
  });
});

describe("TabHumanActivityTracker co-browsing yield & auto-resume", () => {
  it("ignores trusted signals during runAsAgent() and post-action cooldown, then yields on human input and auto-resumes on idle", async () => {
    let now = 1_000;
    const tracker = new TabHumanActivityTracker({
      idleDebounceMs: 400,
      waitBudgetMs: 1_000,
      postAgentGraceMs: 150,
      blurResumeDelayMs: 50,
      clock: () => now,
    });

    // Agent action must never self-trigger human_active.
    await tracker.runAsAgent(async () => {
      tracker.recordHumanSignal("input");
      expect(tracker.isHumanActive()).toBe(false);
    });
    // Still inside 150ms post-agent grace window.
    now += 100;
    tracker.recordHumanSignal("input");
    expect(tracker.isHumanActive()).toBe(false);

    // After grace window, real human input activates yield.
    now += 100;
    tracker.recordHumanSignal("input");
    expect(tracker.isHumanActive()).toBe(true);
    expect(tracker.getState().idleInMs).toBe(400);

    // Tab blur / switch shortens remaining yield to blurResumeDelayMs.
    now += 50;
    tracker.recordHumanSignal("blur");
    expect(tracker.isHumanActive()).toBe(true);
    expect(tracker.getState().idleInMs).toBe(50);

    now += 60;
    expect(tracker.isHumanActive()).toBe(false);
  });

  it("waits gracefully and resumes when human stops, or returns resumed=false when human stays active past budget", async () => {
    const tracker = new TabHumanActivityTracker({
      idleDebounceMs: 180,
      waitBudgetMs: 600,
      postAgentGraceMs: 50,
      blurResumeDelayMs: 30,
    });

    // Case 1: Human stops -> auto-resumes cleanly.
    tracker.recordHumanSignal("input");
    const resumed = await tracker.waitForHumanIdle();
    expect(resumed.waited).toBe(true);
    expect(resumed.resumed).toBe(true);

    // Case 2: Human keeps interacting past wait budget -> non-destructive yield.
    tracker.recordHumanSignal("input");
    const keepTyping = setInterval(() => {
      tracker.recordHumanSignal("input");
    }, 60);
    try {
      const yielded = await tracker.waitForHumanIdle({ budgetMs: 220, pollMs: 40 });
      expect(yielded.waited).toBe(true);
      expect(yielded.resumed).toBe(false);
      expect(yielded.remainingMs).toBeGreaterThan(0);
    } finally {
      clearInterval(keepTyping);
    }

    // Case 3: Per-page isolation — blur on page B never shortens active human input on page A.
    let now = 5_000;
    const pageTracker = new TabHumanActivityTracker({
      idleDebounceMs: 4_000,
      blurResumeDelayMs: 100,
      clock: () => now,
    });
    const fakePageA = { isClosed: () => false } as unknown as Page;
    const fakePageB = { isClosed: () => false } as unknown as Page;
    pageTracker.recordHumanSignal("input", fakePageA);
    pageTracker.recordHumanSignal("input", fakePageB);
    now += 100;
    pageTracker.recordHumanSignal("blur", fakePageB);
    expect(pageTracker.getState(fakePageB).idleInMs).toBe(100);
    expect(pageTracker.getState(fakePageA).idleInMs).toBe(3_900);

    // Case 4: MCP friction guidance exists for HUMAN_ACTIVE.
    const steps = frictionSteps("HUMAN_ACTIVE");
    expect(steps?.length).toBeGreaterThan(0);
  });
});
