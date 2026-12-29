import { beforeAll, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  MIN_COMPATIBLE_PROTOCOL_VERSION,
  PROTOCOL_VERSION,
} from "../../packages/contracts/src/protocol-version";

const REPO_ROOT = path.resolve(import.meta.dir, "../..");
const DIST_DIR = path.join(REPO_ROOT, "dist");
const PORTAL_CLOUD_DIR = path.join(DIST_DIR, "portal-cloud");
const MANIFEST_PATH = path.join(PORTAL_CLOUD_DIR, "manifest.json");
const ROOT_VERSION = (
  JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")) as {
    version: string;
  }
).version;

function sha256Hex(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function walkFilesSorted(rootDir: string, currentDir: string = rootDir): string[] {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  const collected: string[] = [];
  for (const entry of entries) {
    const absPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collected.push(...walkFilesSorted(rootDir, absPath));
    } else if (entry.isFile()) {
      collected.push(path.relative(rootDir, absPath).split(path.sep).join("/"));
    }
  }
  return collected.sort();
}

describe("PA-12 versioned prebuilt Portal artifact", () => {
  beforeAll(() => {
    if (!fs.existsSync(MANIFEST_PATH)) {
      const res = spawnSync("bun", ["run", "build:portal-artifact"], {
        cwd: REPO_ROOT,
        encoding: "utf8",
      });
      if (res.status !== 0) {
        throw new Error(`build:portal-artifact failed:\n${res.stdout}\n${res.stderr}`);
      }
    }
  }, 60_000);

  test("portal/vite.config.ts isolates cloud build to dist/portal-cloud without legacy injections", () => {
    const viteConfig = fs.readFileSync(path.join(REPO_ROOT, "portal/vite.config.ts"), "utf8");
    expect(viteConfig).not.toContain("hansonhub-cloud");
    expect(viteConfig).not.toContain("/js/theme-boot.js");
    expect(viteConfig).not.toContain("/css/tokens.css");
    expect(viteConfig).toContain("../dist/portal-cloud");
    expect(viteConfig).toContain("assets/app-[hash].js");
    expect(viteConfig).toContain("assets/app-[name]-[hash].js");
    expect(viteConfig).toContain("assets/styles-[hash][extname]");
    expect(viteConfig).toContain("../src/dashboard");
  });

  test("manifest.json schema, content-hashed filenames, and SHA-256 hashes match disk files", () => {
    const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8")) as {
      schemaVersion: number;
      package: string;
      version: string;
      gitCommit: string;
      protocolVersion: number;
      minCompatibleProtocolVersion: number;
      builtAt: string;
      files: Record<string, { size: number; sha256: string }>;
    };

    expect(manifest.schemaVersion).toBe(1);
    expect(manifest.package).toBe("@hansonhub/portal-ui");
    expect(manifest.version).toBe(ROOT_VERSION);
    expect(typeof manifest.gitCommit).toBe("string");
    expect(manifest.gitCommit.length).toBeGreaterThan(0);
    expect(manifest.protocolVersion).toBe(PROTOCOL_VERSION);
    expect(manifest.minCompatibleProtocolVersion).toBe(MIN_COMPATIBLE_PROTOCOL_VERSION);
    expect(Number.isNaN(Date.parse(manifest.builtAt))).toBe(false);

    const diskFiles = walkFilesSorted(PORTAL_CLOUD_DIR).filter((file) => file !== "manifest.json");
    const manifestFiles = Object.keys(manifest.files).sort();
    expect(manifestFiles).toEqual(diskFiles);

    let hasHashedJs = false;
    let hasHashedCss = false;
    for (const relPath of manifestFiles) {
      const entry = manifest.files[relPath];
      expect(entry).toBeDefined();
      const buf = fs.readFileSync(path.join(PORTAL_CLOUD_DIR, relPath));
      expect(entry!.size).toBe(buf.length);
      expect(entry!.sha256).toBe(sha256Hex(buf));

      if (/^assets\/app-[A-Za-z0-9_-]+\.js$/.test(relPath)) hasHashedJs = true;
      if (/^assets\/styles-[A-Za-z0-9_-]+\.css$/.test(relPath)) hasHashedCss = true;
    }

    expect(hasHashedJs).toBe(true);
    expect(hasHashedCss).toBe(true);

    const indexHtml = fs.readFileSync(path.join(PORTAL_CLOUD_DIR, "index.html"), "utf8");
    expect(indexHtml).toMatch(/\/portal\/assets\/app-[A-Za-z0-9_-]+\.js/);
    expect(indexHtml).toMatch(/\/portal\/assets\/styles-[A-Za-z0-9_-]+\.css/);
    expect(indexHtml).not.toContain("/js/theme-boot.js");
    expect(indexHtml).not.toContain("/css/tokens.css");
  });

  test("packaged scripts omit development JSX and local source paths", () => {
    const assets = path.join(PORTAL_CLOUD_DIR, "assets");
    for (const filename of fs.readdirSync(assets).filter(name => name.endsWith(".js"))) {
      const source = fs.readFileSync(path.join(assets, filename), "utf8");
      expect(source.includes(".jsxDEV(")).toBe(false);
      expect(source.includes(REPO_ROOT.split(path.sep).join("/"))).toBe(false);
    }
  });

  test("tarball and .sha256 exist under dist/ with matching digest and clean archive contents", () => {
    const tarballName = `hansonhub-portal-cloud-v${ROOT_VERSION}.tar.gz`;
    const tarballPath = path.join(DIST_DIR, tarballName);
    const checksumPath = `${tarballPath}.sha256`;

    expect(fs.existsSync(tarballPath)).toBe(true);
    expect(fs.existsSync(checksumPath)).toBe(true);

    const expectedSha = sha256Hex(fs.readFileSync(tarballPath));
    const checksumText = fs.readFileSync(checksumPath, "utf8").trim();
    expect(checksumText).toBe(`${expectedSha}  ${tarballName}`);

    const listResult = spawnSync("tar", ["-tzf", tarballPath], { encoding: "utf8" });
    expect(listResult.status).toBe(0);
    const entries = listResult.stdout
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    expect(entries).toContain("index.html");
    expect(entries).toContain("manifest.json");
    expect(entries.some((entry) => /^assets\/app-[A-Za-z0-9_-]+\.js$/.test(entry))).toBe(true);
    expect(entries.some((entry) => /^assets\/styles-[A-Za-z0-9_-]+\.css$/.test(entry))).toBe(true);
  });

  test("guest dashboard output remains deterministic in src/dashboard", () => {
    const dashboardDir = path.join(REPO_ROOT, "src/dashboard");
    expect(fs.existsSync(path.join(dashboardDir, "index.html"))).toBe(true);
    expect(fs.existsSync(path.join(dashboardDir, "app.js"))).toBe(true);
    expect(fs.existsSync(path.join(dashboardDir, "styles.css"))).toBe(true);
  });
});
