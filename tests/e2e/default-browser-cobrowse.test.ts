import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { discoverInstalledBrowsers } from "../../src/browser/discovery";
import { readDevToolsActivePort } from "../../src/browser/default-browser-attach";
import { PlaywrightBrowserRuntime } from "../../src/browser/runtime";
import { HansonError, type DiscoveredBrowser } from "../../src/contracts";
import { PolicyEvaluator } from "../../src/core/policy";
import { SqliteStateStore } from "../../src/core/store";

const previousLoopback = process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
const previousIdle = process.env.HANSONHUB_CO_BROWSE_IDLE_MS;
const previousWait = process.env.HANSONHUB_CO_BROWSE_WAIT_MS;

function startFixtureServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ server: http.Server; origin: string }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Failed to bind fixture server"));
        return;
      }
      resolve({ server, origin: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function waitForDevToolsActivePort(userDataDir: string, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const info = readDevToolsActivePort(userDataDir);
    if (info) return info;
    await Bun.sleep(100);
  }
  return null;
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("Multi-browser DevToolsActivePort attach & co-browsing E2E", () => {
  let allowedServer: http.Server;
  let allowedOrigin: string;
  let personalServer: http.Server;
  let personalOrigin: string;
  let personalHits = 0;

  beforeAll(async () => {
    process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = "1";
    process.env.HANSONHUB_CO_BROWSE_IDLE_MS = "350";
    process.env.HANSONHUB_CO_BROWSE_WAIT_MS = "900";

    const allowed = await startFixtureServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (url.pathname === "/step2") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><head><title>Step Two</title></head><body>
          <h1>Step Two Reached</h1>
          <div id="status">navigated-by-human</div>
        </body></html>`);
        return;
      }
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><title>Co-Browse Workspace</title></head><body>
        <h1>Co-Browse App</h1>
        <input id="note" aria-label="Note" type="text" value="" />
        <button id="inc" type="button" onclick="window.__clicks=(window.__clicks||0)+1;document.getElementById('count').textContent=String(window.__clicks)">Increment</button>
        <a id="next" href="/step2">Go Step 2</a>
        <div id="count">0</div>
      </body></html>`);
    });
    allowedServer = allowed.server;
    allowedOrigin = allowed.origin;

    const personal = await startFixtureServer((_req, res) => {
      personalHits += 1;
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<!doctype html><html><head><title>User Personal Bank</title></head><body>
        <h1>Personal Tab</h1>
        <div id="secret">operator-private-session</div>
      </body></html>`);
    });
    personalServer = personal.server;
    personalOrigin = personal.origin;
  });

  afterAll(async () => {
    if (previousLoopback === undefined) delete process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS;
    else process.env.HANSONHUB_ALLOW_LOOPBACK_ORIGINS = previousLoopback;
    if (previousIdle === undefined) delete process.env.HANSONHUB_CO_BROWSE_IDLE_MS;
    else process.env.HANSONHUB_CO_BROWSE_IDLE_MS = previousIdle;
    if (previousWait === undefined) delete process.env.HANSONHUB_CO_BROWSE_WAIT_MS;
    else process.env.HANSONHUB_CO_BROWSE_WAIT_MS = previousWait;

    await new Promise<void>((resolve) => allowedServer.close(() => resolve()));
    await new Promise<void>((resolve) => personalServer.close(() => resolve()));
  });

  // Select up to 2 distinct installed Chromium-family browsers (e.g. Chrome + Brave or Chromium)
  // so every test run validates cross-browser generalization automatically.
  const installed = discoverInstalledBrowsers();
  const browsersToTest: DiscoveredBrowser[] = [];
  const seenKinds = new Set<string>();
  for (const candidate of installed) {
    if (!seenKinds.has(candidate.kind)) {
      seenKinds.add(candidate.kind);
      browsersToTest.push(candidate);
      if (browsersToTest.length >= 2) break;
    }
  }

  for (const browserCandidate of browsersToTest) {
    it(
      `attaches via DevToolsActivePort, isolates user personal tab, preserves browser on stop, and co-browses seamlessly (${browserCandidate.kind})`,
      async () => {
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), `hh-e2e-${browserCandidate.kind}-`));
        const homeDir = path.join(workDir, "home");
        const externalUserDataDir = path.join(workDir, "everyday-browser");
        fs.mkdirSync(homeDir, { recursive: true });
        fs.mkdirSync(externalUserDataDir, { recursive: true });

        const isHeadlessHost =
          process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
        const launchArgs = [
          `--user-data-dir=${externalUserDataDir}`,
          "--remote-debugging-address=127.0.0.1",
          // Chromium writes <userDataDir>/DevToolsActivePort when using ephemeral port 0
          // (the exact mechanism used by Chrome 144+ chrome://inspect/#remote-debugging).
          "--remote-debugging-port=0",
          "--no-first-run",
          "--no-default-browser-check",
          "--window-size=1200,800",
          ...(isHeadlessHost ? ["--headless=new", "--no-sandbox"] : []),
          `${personalOrigin}/personal`,
        ];

        let child: ChildProcess | null = null;
        let runtime: PlaywrightBrowserRuntime | null = null;
        let store: SqliteStateStore | null = null;

        try {
          child = spawn(browserCandidate.executablePath, launchArgs, {
            detached: false,
            stdio: "ignore",
          });

          const dtap = await waitForDevToolsActivePort(externalUserDataDir, 15_000);
          expect(dtap).not.toBeNull();
          expect(dtap!.port).toBeGreaterThan(0);

          store = new SqliteStateStore(path.join(homeDir, "state.db"));
          const policy = new PolicyEvaluator(store);
          runtime = new PlaywrightBrowserRuntime({ homeDir, policy, store, paceMinIntervalMs: 0 });

          // Attach as unmanaged profile via userDataDir ONLY (dynamic DevToolsActivePort — no cdpUrl!).
          store.createProfile({
            id: "everyday",
            name: `Everyday ${browserCandidate.kind}`,
            userDataDir: externalUserDataDir,
            isProtected: true,
            unmanaged: true,
            cdpUrl: null,
          });
          const { client } = store.createClient("CoBrowse Agent");
          store.upsertPolicy({
            clientId: client.id,
            profileId: "everyday",
            origin: allowedOrigin,
            readAllowed: true,
            interactMode: "allow",
          });

          // 1. Runtime status & passive session_status see live DevToolsActivePort WITHOUT initiating a CDP attach!
          const preStatus = await runtime.getProfileRuntimeStatus("everyday");
          expect(preStatus.running).toBe(true);
          expect(preStatus.attached).toBe(false);
          expect(await runtime.listActiveProfileIds()).toContain("everyday");

          const passiveSession = await runtime.sessionStatus(client.id, "everyday");
          expect(passiveSession.browserRunning).toBe(true);
          expect(passiveSession.attached).toBe(false);
          expect((await runtime.getProfileRuntimeStatus("everyday")).attached).toBe(false);

          // 2. Agent navigates in its own isolated tab; personal origin stays blocked to agent.
          const nav = await runtime.navigate(client.id, "everyday", `${allowedOrigin}/`);
          expect(nav.origin).toBe(allowedOrigin);
          expect(nav.title).toBe("Co-Browse Workspace");

          const postStatus = await runtime.getProfileRuntimeStatus("everyday");
          expect(postStatus.running).toBe(true);
          expect(postStatus.attached).toBe(true);

          let blockedPersonal = false;
          try {
            await runtime.navigate(client.id, "everyday", `${personalOrigin}/personal`);
          } catch (err) {
            expect(err).toBeInstanceOf(HansonError);
            expect((err as HansonError).code).toBe("ORIGIN_NOT_ALLOWED");
            blockedPersonal = true;
          }
          expect(blockedPersonal).toBe(true);

          // 3. Operator's pre-existing personal tab AND a brand-new personal tab opened mid-agent
          //    session are completely untouched and never blocked or closed!
          const observerBrowser = await chromium.connectOverCDP(dtap!.wsEndpoint, {
            timeout: 5_000,
            noDefaults: true,
          });
          try {
            const pages = observerBrowser.contexts()[0]?.pages() ?? [];
            const personalPage = pages.find((p) => p.url().startsWith(personalOrigin));
            expect(personalPage).toBeDefined();
            const hitsBefore = personalHits;
            await personalPage!.reload({ waitUntil: "domcontentloaded" });
            expect(personalHits).toBeGreaterThan(hitsBefore);
            expect(await personalPage!.title()).toBe("User Personal Bank");

            const newPersonalTab = await observerBrowser.contexts()[0]!.newPage();
            await newPersonalTab.goto(`${personalOrigin}/personal`, { waitUntil: "domcontentloaded" });
            expect(newPersonalTab.isClosed()).toBe(false);
            expect(await newPersonalTab.title()).toBe("User Personal Bank");
            await newPersonalTab.close();

            // 4. Isolated-world anti-spoofing: page JS sees zero global bindings and untrusted events are ignored.
            const agentPageFromObserver = pages.find((p) => p.url().startsWith(allowedOrigin));
            expect(agentPageFromObserver).toBeDefined();
            const leakedGlobals = await agentPageFromObserver!.evaluate(() =>
              Object.getOwnPropertyNames(window).filter((k) => /hansonhub|hh_human/i.test(k)),
            );
            expect(leakedGlobals).toEqual([]);
            await agentPageFromObserver!.evaluate(() => {
              window.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
              window.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
            });
            await Bun.sleep(60);
            expect((await runtime.sessionStatus(client.id, "everyday")).humanActive).toBeUndefined();

            // 4b. Co-browsing: agent click does NOT self-trigger humanActive.
            const readBefore = await runtime.readPage(client.id, "everyday");
            expect(readBefore.humanActive).toBeUndefined();
            const incRef = readBefore.refs?.find((r) => r.name.includes("Increment"))?.ref;
            expect(incRef).toBeDefined();

            const firstClick = await runtime.interact(client.id, "everyday", {
              type: "click",
              selector: incRef!,
            });
            expect(firstClick.executed).toBe(true);

            // Wait past postAgentGraceMs (250ms), verify still NOT humanActive.
            await Bun.sleep(320);
            const afterAgentStatus = await runtime.sessionStatus(client.id, "everyday");
            expect(afterAgentStatus.humanActive).toBeUndefined();

            // 5. Simulate REAL trusted human hardware input on the agent's tab via independent CDP Input!
            const humanCdp = await observerBrowser.contexts()[0]!.newCDPSession(agentPageFromObserver!);
            try {
              await humanCdp.send("Input.dispatchMouseEvent", {
                type: "mousePressed",
                x: 20,
                y: 20,
                button: "left",
                clickCount: 1,
              });
              await humanCdp.send("Input.dispatchMouseEvent", {
                type: "mouseReleased",
                x: 20,
                y: 20,
                button: "left",
                clickCount: 1,
              });
              await Bun.sleep(80);

              // Both session_status and read_page report humanActive while human is interacting.
              const activeStatus = await runtime.sessionStatus(client.id, "everyday");
              expect(activeStatus.humanActive).toBe(true);

              const activeRead = await runtime.readPage(client.id, "everyday");
              expect(activeRead.humanActive).toBe(true);

              // 6. Seamless auto-yield & auto-resume: agent interact waits until 350ms idle expires, then clicks cleanly!
              const startMs = Date.now();
              const secondClick = await runtime.interact(client.id, "everyday", {
                type: "click",
                selector: "#inc",
              });
              const elapsedMs = Date.now() - startMs;
              expect(secondClick.executed).toBe(true);
              expect(elapsedMs).toBeGreaterThanOrEqual(80);

              const afterResume = await runtime.readPage(client.id, "everyday");
              expect(afterResume.text).toContain("2");

              // 7. Continuous human activity past wait budget yields HUMAN_ACTIVE cleanly (non-destructive).
              await Bun.sleep(300); // Ensure postAgentGraceMs from Step 6 has elapsed.
              let keepActive = true;
              const typingLoop = (async () => {
                while (keepActive) {
                  await humanCdp
                    .send("Input.dispatchMouseEvent", {
                      type: "mousePressed",
                      x: 24,
                      y: 24,
                      button: "left",
                      clickCount: 1,
                    })
                    .catch(() => {});
                  await humanCdp
                    .send("Input.dispatchMouseEvent", {
                      type: "mouseReleased",
                      x: 24,
                      y: 24,
                      button: "left",
                      clickCount: 1,
                    })
                    .catch(() => {});
                  await Bun.sleep(115);
                }
              })();
              await Bun.sleep(140);
              let sawHumanActive = false;
              try {
                await runtime.interact(client.id, "everyday", {
                  type: "click",
                  selector: "#inc",
                });
              } catch (err) {
                expect(err).toBeInstanceOf(HansonError);
                expect((err as HansonError).code).toBe("HUMAN_ACTIVE");
                sawHumanActive = true;
              } finally {
                keepActive = false;
                await typingLoop;
              }
              expect(sawHumanActive).toBe(true);

              // 7b. Human navigates the tab while agent waits on a @e... ref -> STALE_REF instead of clicking wrong page!
              await Bun.sleep(450); // Let prior humanActivity settle.
              const freshRead = await runtime.readPage(client.id, "everyday");
              const staleCandidateRef = freshRead.refs?.find((r) => r.name.includes("Increment"))?.ref;
              expect(staleCandidateRef).toBeDefined();

              await humanCdp.send("Input.dispatchMouseEvent", {
                type: "mousePressed",
                x: 20,
                y: 20,
                button: "left",
                clickCount: 1,
              });
              await humanCdp.send("Input.dispatchMouseEvent", {
                type: "mouseReleased",
                x: 20,
                y: 20,
                button: "left",
                clickCount: 1,
              });
              await Bun.sleep(60);

              // Start agent click while human is active; human clicks the "Go Step 2" link mid-wait!
              const pendingAgentClick = runtime.interact(client.id, "everyday", {
                type: "click",
                selector: staleCandidateRef!,
              });
              await agentPageFromObserver!.locator("#next").click();
              let sawStaleRef = false;
              try {
                await pendingAgentClick;
              } catch (err) {
                expect(err).toBeInstanceOf(HansonError);
                expect((err as HansonError).code).toBe("STALE_REF");
                sawStaleRef = true;
              }
              expect(sawStaleRef).toBe(true);
              const step2Read = await runtime.readPage(client.id, "everyday");
              expect(step2Read.text).toContain("Step Two Reached");
            } finally {
              await humanCdp.detach().catch(() => {});
            }
          } finally {
            await observerBrowser.close().catch(() => {});
          }

          // 8. Stopping an unmanaged profile MUST detach only — NEVER kill the user's running browser!
          await runtime.stopProfileBrowser("everyday");
          expect(child.pid).toBeDefined();
          expect(isProcessAlive(child.pid!)).toBe(true);
          const verifyStillRunning = await runtime.getProfileRuntimeStatus("everyday");
          expect(verifyStillRunning.running).toBe(true);
          expect(verifyStillRunning.attached).toBe(false);
        } finally {
          await runtime?.detachAll().catch(() => {});
          store?.close();
          if (child?.pid && isProcessAlive(child.pid)) {
            child.kill("SIGKILL");
          }
          fs.rmSync(workDir, { recursive: true, force: true });
        }
      },
      30_000,
    );
  }
});
