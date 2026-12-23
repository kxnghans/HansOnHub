import { describe, expect, test } from "bun:test";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import packageJson from "../../../package.json";
import { formatHelp } from "../../../src/cli/args.ts";
import {
  EMBEDDED_DASHBOARD_ASSETS,
  type EmbeddedDashboardAsset,
} from "../../../src/dashboard/embedded-assets.ts";
import { DASHBOARD_CSP, serveDashboardStatic } from "../../../src/server/http.ts";

const REPO_ROOT = path.resolve(import.meta.dir, "../../..");
const CLI_ENTRY = path.join(REPO_ROOT, "src/cli/index.ts");
const DASHBOARD_DIR = path.join(REPO_ROOT, "src/dashboard");
const MISSING_DIR = path.join(os.tmpdir(), "hansonhub-nonexistent-dashboard-dir-test");

function runCli(args: readonly string[], entry = CLI_ENTRY) {
  const result = Bun.spawnSync(["bun", entry, ...args], {
    cwd: REPO_ROOT,
    env: { ...process.env, HANSONHUB_KEYCHAIN_MODE: "file" },
  });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString("utf8"),
    stderr: result.stderr.toString("utf8"),
  };
}

describe("CLI fast path", () => {
  test("prints exact package.json version for --version, -v, and version", () => {
    for (const flag of ["--version", "-v", "version"]) {
      const res = runCli([flag]);
      expect(res.exitCode).toBe(0);
      expect(res.stdout.trim()).toBe(packageJson.version);
      expect(res.stderr).toBe("");
    }
  });

  test("prints exact formatHelp() for no args, help, --help, -h, and subcommand --help", () => {
    const expected = formatHelp();
    for (const args of [[], ["help"], ["--help"], ["-h"], ["profile", "--help"], ["status", "-h"]]) {
      const res = runCli(args);
      expect(res.exitCode).toBe(0);
      expect(res.stdout.trimEnd()).toBe(expected.trimEnd());
      expect(res.stderr).toBe("");
    }
  });

  test("formats validation errors cleanly and redacts bearer tokens", () => {
    const unknown = runCli(["definitely-not-a-command"]);
    expect(unknown.exitCode).toBe(1);
    expect(unknown.stderr).toContain("[VALIDATION_ERROR]");
    expect(unknown.stderr).toContain("definitely-not-a-command");

    const fakeToken = "hh_tok_supersecretvalue1234567890";
    const leaked = runCli([`Authorization: Bearer ${fakeToken}`]);
    expect(leaked.exitCode).toBe(1);
    expect(leaked.stderr).toContain("[VALIDATION_ERROR]");
    expect(leaked.stderr).not.toContain(fakeToken);
  });

  test("matches built dist/cli.js behavior when present", () => {
    const distCli = path.join(REPO_ROOT, "dist/cli.js");
    if (!fs.existsSync(distCli)) {
      return;
    }

    const ver = runCli(["--version"], distCli);
    expect(ver.exitCode).toBe(0);
    expect(ver.stdout.trim()).toBe(packageJson.version);

    const help = runCli(["--help"], distCli);
    expect(help.exitCode).toBe(0);
    expect(help.stdout.trimEnd()).toBe(formatHelp().trimEnd());

    const invalid = runCli(["definitely-not-a-command"], distCli);
    expect(invalid.exitCode).toBe(1);
    expect(invalid.stderr).toContain("[VALIDATION_ERROR]");
  });
});

function readNormalizedDashboardAsset(fileName: string): Buffer {
  return Buffer.from(
    fs.readFileSync(path.join(DASHBOARD_DIR, fileName), "utf8").replace(/\r\n/g, "\n"),
    "utf8",
  );
}

describe("embedded dashboard assets and static serving", () => {
  test("EMBEDDED_DASHBOARD_ASSETS matches on-disk files byte-for-byte", () => {
    for (const [name, entry] of Object.entries(EMBEDDED_DASHBOARD_ASSETS)) {
      const asset: EmbeddedDashboardAsset = entry;
      const diskBytes = readNormalizedDashboardAsset(name);
      const gzipped = Buffer.from(asset.gzipBase64, "base64");
      const inflated = zlib.gunzipSync(gzipped);

      expect(asset.fileName).toBe(name);
      expect(asset.rawBytes).toBe(diskBytes.byteLength);
      expect(asset.gzipBytes).toBe(gzipped.byteLength);
      expect(gzipped.byteLength).toBeLessThan(diskBytes.byteLength);
      expect(crypto.createHash("sha256").update(diskBytes).digest("hex")).toBe(asset.sha256);
      expect(inflated.equals(diskBytes)).toBe(true);
    }
  });

  test("serves exact raw bytes from embedded assets when gzip is not accepted", async () => {
    const cases: Array<[string, string, string]> = [
      ["/", "index.html", "text/html; charset=utf-8"],
      ["/index.html", "index.html", "text/html; charset=utf-8"],
      ["/styles.css", "styles.css", "text/css; charset=utf-8"],
      ["/app.js", "app.js", "application/javascript; charset=utf-8"],
      ["/artwork/logo.svg", "logo.svg", "image/svg+xml; charset=utf-8"],
      ["/favicon.ico", "logo.svg", "image/svg+xml; charset=utf-8"],
    ];

    for (const [route, fileName, contentType] of cases) {
      const expected = readNormalizedDashboardAsset(fileName);
      const res = serveDashboardStatic(route, MISSING_DIR, null);
      expect(res).not.toBeNull();
      expect(res!.status).toBe(200);
      expect(res!.headers.get("content-type")).toBe(contentType);
      expect(res!.headers.get("content-security-policy")).toBe(DASHBOARD_CSP);
      expect(res!.headers.get("cache-control")).toBe("no-store");
      expect(res!.headers.get("content-encoding")).toBeNull();
      expect(res!.headers.get("vary")).toBe("Accept-Encoding");
      const body = Buffer.from(await res!.arrayBuffer());
      expect(body.equals(expected)).toBe(true);
    }

    const qZero = serveDashboardStatic("/index.html", MISSING_DIR, "gzip;q=0, identity;q=1");
    expect(qZero?.headers.get("content-encoding")).toBeNull();
    const identity = serveDashboardStatic("/index.html", MISSING_DIR, "identity");
    expect(identity?.headers.get("content-encoding")).toBeNull();
    expect(serveDashboardStatic("/does-not-exist", MISSING_DIR, "gzip")).toBeNull();
  });

  test("serves pre-gzipped bytes directly when Accept-Encoding includes gzip", async () => {
    const routes: Array<[string, string, string]> = [
      ["/", "index.html", "text/html; charset=utf-8"],
      ["/styles.css", "styles.css", "text/css; charset=utf-8"],
      ["/app.js", "app.js", "application/javascript; charset=utf-8"],
      ["/artwork/logo.svg", "logo.svg", "image/svg+xml; charset=utf-8"],
    ];

    for (const [route, fileName, contentType] of routes) {
      const expectedRaw = readNormalizedDashboardAsset(fileName);
      const res = serveDashboardStatic(route, MISSING_DIR, "br, gzip, deflate");
      expect(res).not.toBeNull();
      expect(res!.status).toBe(200);
      expect(res!.headers.get("content-type")).toBe(contentType);
      expect(res!.headers.get("content-security-policy")).toBe(DASHBOARD_CSP);
      expect(res!.headers.get("cache-control")).toBe("no-store");
      expect(res!.headers.get("content-encoding")).toBe("gzip");
      expect(res!.headers.get("vary")).toBe("Accept-Encoding");
      const wireBytes = Buffer.from(await res!.arrayBuffer());
      expect(wireBytes.byteLength).toBeLessThan(expectedRaw.byteLength);
      expect(zlib.gunzipSync(wireBytes).equals(expectedRaw)).toBe(true);
    }
  });

  test("prefers dashboardDir filesystem override when present on disk", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "hansonhub-dash-override-"));
    try {
      const overrideHtml = "<!doctype html><html><body>override</body></html>";
      fs.writeFileSync(path.join(tempDir, "index.html"), overrideHtml, "utf8");

      const res = serveDashboardStatic("/", tempDir, "gzip");
      expect(res).not.toBeNull();
      expect(res!.status).toBe(200);
      expect(res!.headers.get("content-encoding")).toBeNull();
      expect(res!.headers.get("content-security-policy")).toBe(DASHBOARD_CSP);
      expect(await res!.text()).toBe(overrideHtml);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
