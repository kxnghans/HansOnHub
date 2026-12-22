import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const DEFAULT_BOOT_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 150;

function pickEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close(() => reject(new Error("Failed to allocate ephemeral loopback port")));
        return;
      }
      const port = addr.port;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

function buildHermeticEnv(homeDir: string): NodeJS.ProcessEnv {
  const minimalPath =
    process.platform === "win32"
      ? [
          path.join(process.env.SystemRoot || "C:\\Windows", "System32"),
          process.env.SystemRoot || "C:\\Windows",
        ].join(path.delimiter)
      : "/usr/bin:/bin";

  return {
    PATH: minimalPath,
    HANSONHUB_HOME: homeDir,
    HANSONHUB_KEYCHAIN_MODE: "file",
    HOME: homeDir,
    USERPROFILE: homeDir,
    TMPDIR: homeDir,
    TEMP: homeDir,
    TMP: homeDir,
    ...(process.platform === "win32" && process.env.SystemRoot
      ? { SystemRoot: process.env.SystemRoot }
      : {}),
  };
}

function assert(condition: unknown, message: string): void {
  if (!condition) {
    throw new Error(`Smoke test assertion failed: ${message}`);
  }
}

async function waitForHealth(baseUrl: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) {
        const body = (await res.json()) as { ok?: unknown; service?: unknown };
        if (body.ok === true && body.service === "hansonhub") {
          return;
        }
      }
    } catch {
      // Daemon still booting.
    }
    await new Promise((r) => setTimeout(r, POLL_INTERVAL_MS));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health after ${timeoutMs}ms`);
}

async function waitForExit(proc: ReturnType<typeof spawn>, timeoutMs: number): Promise<number | null> {
  if (proc.exitCode !== null) {
    return proc.exitCode;
  }
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch {
        // Ignore.
      }
      resolve(proc.exitCode);
    }, timeoutMs);
    proc.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

export async function runSmokeTest(binaryPath: string): Promise<void> {
  const resolvedBin = path.resolve(binaryPath);
  assert(fs.existsSync(resolvedBin), `Binary not found: ${resolvedBin}`);

  const repoRoot = path.resolve(import.meta.dir, "..");
  const expectedVersion = (
    JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")) as { version: string }
  ).version;

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "hansonhub-smoke-"));
  const homeDir = path.join(tempRoot, "home");
  const cwd = path.join(tempRoot, "cwd");
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(cwd, { recursive: true });

  const env = buildHermeticEnv(homeDir);
  let daemonProc: ReturnType<typeof spawn> | null = null;
  const stderrChunks: string[] = [];

  try {
    // 1. --version check (hermetic: no Bun, no node_modules, isolated HOME/cwd)
    const versionRes = spawnSync(resolvedBin, ["--version"], {
      cwd,
      env,
      encoding: "utf8",
      timeout: 10_000,
    });
    assert(versionRes.status === 0, `--version exited ${versionRes.status}: ${versionRes.stderr}`);
    assert(
      versionRes.stdout.trim() === expectedVersion,
      `Expected version "${expectedVersion}", got "${versionRes.stdout.trim()}"`
    );

    // 2. --help check
    const helpRes = spawnSync(resolvedBin, ["--help"], {
      cwd,
      env,
      encoding: "utf8",
      timeout: 10_000,
    });
    assert(helpRes.status === 0, `--help exited ${helpRes.status}: ${helpRes.stderr}`);
    assert(helpRes.stdout.toLowerCase().includes("hansonhub"), "--help output missing 'hansonhub'");

    // 3. doctor --json check
    const doctorRes = spawnSync(resolvedBin, ["doctor", "--json"], {
      cwd,
      env,
      encoding: "utf8",
      timeout: 15_000,
    });
    assert(doctorRes.status === 0, `doctor --json exited ${doctorRes.status}: ${doctorRes.stderr}`);
    const doctorJson = JSON.parse(doctorRes.stdout) as Record<string, unknown>;
    assert(typeof doctorJson === "object" && doctorJson !== null, "doctor --json did not return object");

    // 4. Start daemon on an ephemeral loopback port & verify health + embedded Guest Portal assets
    const port = await pickEphemeralPort();
    const baseUrl = `http://127.0.0.1:${port}`;
    daemonProc = spawn(resolvedBin, ["start", "--foreground", "--port", String(port)], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    daemonProc.stderr?.on("data", (chunk) => {
      stderrChunks.push(String(chunk));
    });

    await waitForHealth(baseUrl, DEFAULT_BOOT_TIMEOUT_MS);

    // Verify embedded Guest Portal HTML
    const htmlRes = await fetch(`${baseUrl}/`);
    assert(htmlRes.status === 200, `GET / returned HTTP ${htmlRes.status}`);
    const htmlContentType = htmlRes.headers.get("content-type") ?? "";
    assert(htmlContentType.includes("text/html"), `GET / unexpected content-type: ${htmlContentType}`);
    const htmlBody = await htmlRes.text();
    assert(
      htmlBody.toLowerCase().includes("<!doctype html") || htmlBody.includes("<html"),
      "GET / did not return HTML document"
    );

    // Verify embedded Guest Portal JS bundle
    const jsRes = await fetch(`${baseUrl}/app.js`);
    assert(jsRes.status === 200, `GET /app.js returned HTTP ${jsRes.status}`);
    const jsContentType = jsRes.headers.get("content-type") ?? "";
    assert(
      jsContentType.includes("javascript"),
      `GET /app.js unexpected content-type: ${jsContentType}`
    );
    const jsBody = await jsRes.text();
    assert(jsBody.trim().length > 100, "GET /app.js returned empty or truncated payload");

    // Verify embedded Guest Portal CSS stylesheet
    const cssRes = await fetch(`${baseUrl}/styles.css`);
    assert(cssRes.status === 200, `GET /styles.css returned HTTP ${cssRes.status}`);
    const cssContentType = cssRes.headers.get("content-type") ?? "";
    assert(cssContentType.includes("text/css"), `GET /styles.css unexpected content-type: ${cssContentType}`);
    const cssBody = await cssRes.text();
    assert(cssBody.trim().length > 100, "GET /styles.css returned empty or truncated payload");

    // 5. Clean shutdown verification
    if (process.platform === "win32") {
      spawnSync(resolvedBin, ["stop", "--port", String(port)], {
        cwd,
        env,
        timeout: 10_000,
      });
      await waitForExit(daemonProc, 5_000);
    } else {
      daemonProc.kill("SIGTERM");
      const exitCode = await waitForExit(daemonProc, 5_000);
      assert(exitCode === 0 || exitCode === null, `Daemon exited unexpectedly on SIGTERM: ${exitCode}`);
    }
    daemonProc = null;

    console.log(
      `Hermetic smoke test PASSED for ${path.basename(resolvedBin)} v${expectedVersion} (port ${port})`
    );
  } catch (err) {
    if (stderrChunks.length > 0) {
      console.error("Daemon stderr:\n" + stderrChunks.join(""));
    }
    throw err;
  } finally {
    if (daemonProc && daemonProc.exitCode === null) {
      try {
        daemonProc.kill("SIGKILL");
      } catch {
        // Ignore.
      }
      await waitForExit(daemonProc, 2_000);
    }
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const binaryPath = process.argv[2];
  if (!binaryPath) {
    console.error("Usage: bun scripts/smoke-test-binary.ts <path-to-compiled-binary>");
    process.exit(1);
  }
  runSmokeTest(binaryPath).catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
}
