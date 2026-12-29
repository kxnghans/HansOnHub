import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import {
  MIN_COMPATIBLE_PROTOCOL_VERSION,
  PROTOCOL_VERSION,
} from "../packages/contracts/src/protocol-version.ts";

export interface PortalArtifactFileEntry {
  size: number;
  sha256: string;
}

export interface PortalArtifactManifest {
  schemaVersion: 1;
  package: "@hansonhub/portal-ui";
  version: string;
  commit: string;
  gitCommit: string;
  protocolVersion: number;
  minCompatibleProtocolVersion: number;
  builtAt: string;
  files: Record<string, PortalArtifactFileEntry>;
}

const REPO_ROOT = path.resolve(import.meta.dir, "..");
const DIST_DIR = path.join(REPO_ROOT, "dist");
const PORTAL_CLOUD_DIR = path.join(DIST_DIR, "portal-cloud");
const MANIFEST_FILENAME = "manifest.json";

function sha256Hex(buffer: Buffer): string {
  return crypto.createHash("sha256").update(buffer).digest("hex");
}

function readPackageVersion(): string {
  const pkgRaw = fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8");
  const pkg = JSON.parse(pkgRaw) as { version?: unknown };
  if (typeof pkg.version !== "string" || !pkg.version.trim()) {
    throw new Error("Missing valid version in HansOnHub/package.json");
  }
  return pkg.version.trim();
}

function readFullGitCommit(): string {
  const result = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  if (result.status === 0 && typeof result.stdout === "string" && /^[a-f0-9]{40}$/i.test(result.stdout.trim())) {
    return result.stdout.trim();
  }
  return "0".repeat(40);
}

function readGitCommit(): string {
  const result = spawnSync("git", ["rev-parse", "--short=12", "HEAD"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  if (result.status === 0 && typeof result.stdout === "string" && result.stdout.trim()) {
    return result.stdout.trim();
  }
  return "unknown";
}

function walkFilesSorted(rootDir: string, currentDir: string = rootDir): string[] {
  const entries = fs.readdirSync(currentDir, { withFileTypes: true });
  const collected: string[] = [];
  for (const entry of entries) {
    const absPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      collected.push(...walkFilesSorted(rootDir, absPath));
    } else if (entry.isFile()) {
      const relPosix = path.relative(rootDir, absPath).split(path.sep).join("/");
      collected.push(relPosix);
    }
  }
  return collected.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function writeTarString(header: Buffer, offset: number, length: number, value: string): void {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.length > length) {
    throw new Error(`Tar header field exceeds ${length} bytes: ${value}`);
  }
  bytes.copy(header, offset);
}

function writeTarOctal(header: Buffer, offset: number, length: number, value: number): void {
  const str = value.toString(8).padStart(length - 1, "0") + "\0";
  writeTarString(header, offset, length, str);
}

/**
 * Create a deterministic POSIX ustar `.tar.gz` archive containing the listed files
 * (sorted order, fixed mtime/uid/gid/mode, zero OS-specific extended attributes).
 */
function buildDeterministicTarGz(baseDir: string, relPaths: readonly string[]): Buffer {
  const chunks: Buffer[] = [];
  const sortedPaths = [...relPaths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  for (const relPath of sortedPaths) {
    const content = fs.readFileSync(path.join(baseDir, relPath));
    const header = Buffer.alloc(512, 0);

    let name = relPath;
    let prefix = "";
    if (Buffer.byteLength(relPath, "utf8") > 100) {
      const slashIdx = relPath.lastIndexOf("/");
      if (slashIdx <= 0) {
        throw new Error(`Tar entry name exceeds 100 bytes: ${relPath}`);
      }
      prefix = relPath.slice(0, slashIdx);
      name = relPath.slice(slashIdx + 1);
    }

    writeTarString(header, 0, 100, name);
    writeTarOctal(header, 100, 8, 0o644); // mode
    writeTarOctal(header, 108, 8, 0); // uid
    writeTarOctal(header, 116, 8, 0); // gid
    writeTarOctal(header, 124, 12, content.length); // size
    writeTarOctal(header, 136, 12, 0); // deterministic mtime (epoch)
    header.fill(0x20, 148, 156); // checksum placeholder spaces
    header[156] = "0".charCodeAt(0); // regular file
    writeTarString(header, 257, 6, "ustar\0");
    writeTarString(header, 263, 2, "00");
    if (prefix) {
      writeTarString(header, 345, 155, prefix);
    }

    let checksum = 0;
    for (let i = 0; i < 512; i += 1) {
      checksum += header[i] ?? 0;
    }
    const chksumStr = checksum.toString(8).padStart(6, "0") + "\0 ";
    writeTarString(header, 148, 8, chksumStr);

    chunks.push(header);
    chunks.push(content);
    const remainder = content.length % 512;
    if (remainder !== 0) {
      chunks.push(Buffer.alloc(512 - remainder, 0));
    }
  }

  // Standard end-of-archive marker (two 512-byte zero blocks).
  chunks.push(Buffer.alloc(1024, 0));

  const tarBuffer = Buffer.concat(chunks);
  const gzBuffer = zlib.gzipSync(tarBuffer, { level: 9 });
  // Zero the gzip header MTIME bytes (offsets 4..7) for reproducible builds.
  if (gzBuffer.length >= 8) {
    gzBuffer.writeUInt32LE(0, 4);
  }
  return gzBuffer;
}

function main(): void {
  const version = readPackageVersion();
  const commit = readFullGitCommit();
  const gitCommit = readGitCommit();

  const buildResult = spawnSync("bun", ["run", "build:portal-cloud"], {
    cwd: REPO_ROOT,
    // A packaged artifact must never inherit development JSX or absolute source
    // paths from the invoking shell (including NODE_ENV=test under bun test).
    env: { ...process.env, NODE_ENV: "production" },
    stdio: "inherit",
  });
  if (buildResult.status !== 0) {
    process.exit(buildResult.status ?? 1);
  }

  if (!fs.existsSync(PORTAL_CLOUD_DIR)) {
    throw new Error(`Expected cloud Portal build output at ${PORTAL_CLOUD_DIR}`);
  }

  // Remove any stale manifest before hashing so it never hashes itself.
  const manifestPath = path.join(PORTAL_CLOUD_DIR, MANIFEST_FILENAME);
  if (fs.existsSync(manifestPath)) {
    fs.unlinkSync(manifestPath);
  }

  const assetRelPaths = walkFilesSorted(PORTAL_CLOUD_DIR);
  const files: Record<string, PortalArtifactFileEntry> = {};
  for (const relPath of assetRelPaths) {
    const content = fs.readFileSync(path.join(PORTAL_CLOUD_DIR, relPath));
    files[relPath] = {
      size: content.length,
      sha256: sha256Hex(content),
    };
  }

  const manifest: PortalArtifactManifest = {
    schemaVersion: 1,
    package: "@hansonhub/portal-ui",
    version,
    commit,
    gitCommit,
    protocolVersion: PROTOCOL_VERSION,
    minCompatibleProtocolVersion: MIN_COMPATIBLE_PROTOCOL_VERSION,
    builtAt: new Date().toISOString(),
    files,
  };

  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");

  const allArchiveFiles = walkFilesSorted(PORTAL_CLOUD_DIR);
  const tarballName = `hansonhub-portal-cloud-v${version}.tar.gz`;
  const tarballPath = path.join(DIST_DIR, tarballName);
  const checksumPath = `${tarballPath}.sha256`;

  const gzBuffer = buildDeterministicTarGz(PORTAL_CLOUD_DIR, allArchiveFiles);
  fs.writeFileSync(tarballPath, gzBuffer);

  const tarballSha256 = sha256Hex(gzBuffer);
  fs.writeFileSync(checksumPath, `${tarballSha256}  ${tarballName}\n`, "utf8");

  console.log(
    `Built portal artifact v${version} (${allArchiveFiles.length} files, protocol v${PROTOCOL_VERSION})`
  );
  console.log(`Manifest: ${manifestPath}`);
  console.log(`Archive:  ${tarballPath}`);
  console.log(`SHA-256:  ${tarballSha256}`);
}

main();
