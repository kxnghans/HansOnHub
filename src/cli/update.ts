import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { getDaemonStatePath, resolveHansonHome } from "../contracts/index.ts";
import { CLI_VERSION } from "./args.ts";

const DEFAULT_UPDATE_TIMEOUT_MS = 4_000;
const DEFAULT_DOWNLOAD_TIMEOUT_MS = 60_000;
const NPM_PACKAGE_URL = "https://registry.npmjs.org/@hansonhub%2fcli";
const GITHUB_RELEASES_URL = "https://api.github.com/repos/kxnghans/HansOnHub/releases";
const DEFAULT_GITHUB_RELEASES_DOWNLOAD_BASE =
  "https://github.com/kxnghans/HansOnHub/releases/download";

/**
 * Pinned Ed25519 release signing public key (SPKI PEM).
 * Corresponds to `RELEASE_SIGNING_PRIVATE_KEY_PEM` in GitHub Actions release signing.
 * Verification fails closed when empty or invalid.
 */
export const RELEASE_VERIFY_PUBLIC_KEY_PEM = [
  "-----BEGIN PUBLIC KEY-----",
  "MCowBQYDK2VwAyEALuk8galolwNqhkv3Ktcm3Ur3PZ0AZla2vMuEY4of6q4=",
  "-----END PUBLIC KEY-----",
].join("\n");

function isBeta(prerelease?: string | null) {
  return /^beta(?:\.|$)/.test(prerelease ?? "");
}

function npmChannel(version: string) {
  return isBeta(parseSemver(version)?.prerelease) ? "beta" : "latest";
}

function upgradeCommands(version: string) {
  const pkg = `@hansonhub/cli@${npmChannel(version)}`;
  return [`npm i -g ${pkg}`, `npx ${pkg} up`] as const;
}

export type InstallSource = "npm" | "homebrew" | "standalone" | "source";

export interface DetectInstallSourceOptions {
  execPath?: string;
  argv1?: string;
}

export interface UpdateCheckOptions {
  currentVersion?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  npmRegistryUrl?: string;
  githubReleasesUrl?: string;
  installSource?: InstallSource;
  /** Explicit release channel for managed lanes; when unset, the installed version decides (CLI default). */
  channel?: "stable" | "beta";
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  source: "npm" | "github" | null;
  status: "up_to_date" | "update_available" | "offline";
  releaseUrl: string | null;
  upgradeCommands: readonly string[];
  installSource?: InstallSource;
  updateCommand?: string;
  error: string | null;
}

export interface VerifyReleaseSignatureOptions {
  sumsBytes: Buffer | Uint8Array;
  signature: Buffer | Uint8Array | string | null | undefined;
  publicKeyPem?: string;
}

export interface SignatureVerificationResult {
  valid: boolean;
  reason: string;
}

export interface VerifySignedArtifactOptions {
  artifactBytes: Buffer | Uint8Array;
  assetName: string;
  sumsBytes: Buffer | Uint8Array;
  signature: Buffer | Uint8Array | string | null | undefined;
  publicKeyPem?: string;
}

export interface SignedArtifactVerificationResult {
  valid: boolean;
  expectedSha256: string | null;
  actualSha256: string | null;
  reason: string;
}

export interface AtomicReplaceBinaryOptions {
  targetPath: string;
  newBinaryBytes: Buffer | Uint8Array;
  platform?: NodeJS.Platform;
  healthCheck?: (file: string) => void;
  writeFileSyncImpl?: typeof fs.writeFileSync;
  renameSyncImpl?: typeof fs.renameSync;
  chmodSyncImpl?: typeof fs.chmodSync;
  unlinkSyncImpl?: typeof fs.unlinkSync;
  existsSyncImpl?: typeof fs.existsSync;
}

export interface AtomicReplaceBinaryResult {
  replaced: boolean;
  backupPath: string | null;
  rolledBack: boolean;
  error: string | null;
}

export interface DaemonIdleCheckOptions {
  homeDir?: string;
  isDaemonRunning?: () => boolean;
  activeBrowsersCount?: () => Promise<number> | number;
}

export interface DaemonIdleCheckResult {
  safeToRestart: boolean;
  daemonRunning: boolean;
  activeBrowsers: number;
  reason: string;
}

export interface StandaloneUpdateOptions {
  checkedRelease?: UpdateCheckResult;
  currentVersion?: string;
  targetPath?: string;
  assetName?: string;
  platform?: NodeJS.Platform;
  fetchImpl?: typeof fetch;
  githubReleasesUrl?: string;
  downloadBaseUrl?: string;
  publicKeyPem?: string;
  homeDir?: string;
  isDaemonRunning?: () => boolean;
  activeBrowsersCount?: () => Promise<number> | number;
  installSource?: InstallSource;
  checkTimeoutMs?: number;
  downloadTimeoutMs?: number;
  readInstalledVersion?: (file: string) => string;
  /** Extra policy over the already signature-verified SHA256SUMS.txt; return a reason to reject. */
  acceptSums?: (sums: Uint8Array) => string | null;
  /** Runs once after the verified binary is in place. */
  onReplaced?: (sums: Uint8Array) => void;
}

export interface PerformUpdateResult {
  status:
    | "up_to_date"
    | "updated"
    | "managed_externally"
    | "offline"
    | "verification_failed"
    | "busy"
    | "replace_failed";
  installSource: InstallSource;
  currentVersion: string;
  latestVersion: string | null;
  updateCommand: string;
  assetName: string | null;
  releaseUrl: string | null;
  verified: boolean;
  replaced: boolean;
  backupPath: string | null;
  rolledBack: boolean;
  message: string;
  error: string | null;
}

function normalizePosix(value: string): string {
  return value.replaceAll("\\", "/").toLowerCase();
}

function isRuntimeBinary(execPath: string): boolean {
  const base = path.basename(execPath).toLowerCase();
  return base === "bun" || base === "bun.exe" || base === "node" || base === "node.exe";
}

/**
 * Detect how the current HansOnHub CLI was installed so `hansonhub update` never
 * overwrites package-manager-owned files.
 */
export function detectInstallSource(options: DetectInstallSourceOptions = {}): InstallSource {
  const execPath = options.execPath ?? process.execPath;
  const argv1 = options.argv1 ?? process.argv[1] ?? "";
  const normExec = normalizePosix(execPath);
  const normArgv = normalizePosix(argv1);
  const combined = [normExec, normArgv].filter(Boolean);

  // 1. Homebrew managed installs (Apple Silicon, Intel macOS, Linuxbrew).
  for (const p of combined) {
    if (
      p.includes("/cellar/hansonhub/") ||
      p.includes("/opt/homebrew/bin/hansonhub") ||
      p.includes("/homebrew/bin/hansonhub") ||
      p.includes("/linuxbrew/") && p.includes("hansonhub")
    ) {
      return "homebrew";
    }
  }

  // 2. npm / pnpm / npx managed installs (including platform optional dependency packages).
  for (const p of combined) {
    if (
      p.includes("/node_modules/@hansonhub/cli") ||
      p.includes("/node_modules/.pnpm/@hansonhub+cli") ||
      p.includes("/_npx/")
    ) {
      return "npm";
    }
  }

  // 3. Standalone compiled binary (non-Bun / non-Node executable).
  if (!isRuntimeBinary(execPath)) {
    return "standalone";
  }

  // 4. Local source checkout / dev run via Bun or Node.
  return "source";
}

/** Return the exact operator upgrade command for a given install source. */
export function getUpgradeCommandForSource(source: InstallSource, version = CLI_VERSION): string {
  switch (source) {
    case "homebrew":
      return "brew upgrade hansonhub";
    case "npm":
      return upgradeCommands(version)[0];
    case "standalone":
      return "hansonhub update";
    case "source":
      return "git pull && bun install && bun run build";
  }
}

/** Detect whether the current Linux host uses musl libc (Alpine, etc.). */
export function detectLinuxMusl(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  existsSyncFn: (p: string) => boolean = fs.existsSync
): boolean {
  if (platform !== "linux") {
    return false;
  }
  try {
    const report =
      typeof process.report?.getReport === "function"
        ? (process.report.getReport() as { header?: { glibcVersionRuntime?: string } } | null)
        : null;
    const header = report?.header;
    if (header) {
      if (typeof header.glibcVersionRuntime === "string" && header.glibcVersionRuntime.length > 0) {
        return false;
      }
      if ("glibcVersionRuntime" in header && !header.glibcVersionRuntime) {
        return true;
      }
    }
  } catch {
    // Fall through to dynamic loader inspection.
  }
  const loader = arch === "arm64" ? "/lib/ld-musl-aarch64.so.1" : "/lib/ld-musl-x86_64.so.1";
  return existsSyncFn(loader);
}

/** Map platform, architecture, and libc flavor to the signed release asset name. */
export function resolvePlatformReleaseAsset(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
  isMusl = false
): string | null {
  if (platform === "darwin") {
    if (arch === "arm64") return "hansonhub-macos-arm64";
    if (arch === "x64") return "hansonhub-macos-x64";
    return null;
  }
  if (platform === "linux") {
    if (arch === "x64") return isMusl ? "hansonhub-linux-x64-musl" : "hansonhub-linux-x64";
    if (arch === "arm64") return isMusl ? "hansonhub-linux-arm64-musl" : "hansonhub-linux-arm64";
    return null;
  }
  if (platform === "win32") {
    if (arch === "x64") return "hansonhub-windows-x64.exe";
    return null;
  }
  return null;
}

function parseSemver(raw: string): { core: [number, number, number]; prerelease: string | null } | null {
  const cleaned = raw.trim().replace(/^v/i, "");
  const hyphenIndex = cleaned.indexOf("-");
  const coreStr = hyphenIndex >= 0 ? cleaned.slice(0, hyphenIndex) : cleaned;
  const prerelease = hyphenIndex >= 0 ? cleaned.slice(hyphenIndex + 1) || null : null;
  const parts = coreStr.split(".");
  if (parts.length !== 3) {
    return null;
  }
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : Number.NaN));
  if (nums.some((n) => !Number.isInteger(n) || n < 0)) {
    return null;
  }
  return { core: [nums[0] ?? 0, nums[1] ?? 0, nums[2] ?? 0], prerelease };
}

/**
 * Compare two semver strings (`major.minor.patch` with optional `-prerelease`).
 * Returns 1 if `a > b`, -1 if `a < b`, 0 if equal or unparseable.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) {
    return 0;
  }
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa.core[i] ?? 0) - (pb.core[i] ?? 0);
    if (diff > 0) {
      return 1;
    }
    if (diff < 0) {
      return -1;
    }
  }
  if (pa.prerelease === pb.prerelease) {
    return 0;
  }
  if (pa.prerelease === null) {
    return 1;
  }
  if (pb.prerelease === null) {
    return -1;
  }
  return pa.prerelease.localeCompare(pb.prerelease, undefined, { numeric: true }) > 0 ? 1 : -1;
}

/**
 * Parse a `SHA256SUMS.txt` file into a map of safe filename -> lowercase 64-hex digest.
 */
export function parseSha256Sums(content: string): Map<string, string> {
  const sums = new Map<string, string>();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (!match) {
      continue;
    }
    const digest = (match[1] ?? "").toLowerCase();
    let fileName = (match[2] ?? "").trim();
    if (fileName.startsWith("./")) {
      fileName = fileName.slice(2);
    }
    if (!fileName || fileName.includes("..") || fileName.includes("/") || fileName.includes("\\")) {
      continue;
    }
    sums.set(fileName, digest);
  }
  return sums;
}

function decodeSignatureBytes(input: Buffer | Uint8Array | string | null | undefined): Buffer | null {
  if (input === null || input === undefined) {
    return null;
  }
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) {
      return null;
    }
    // Accept raw base64 signatures (standard Ed25519 signature is 64 bytes -> 88 chars base64).
    const compact = trimmed.replace(/\s+/g, "");
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact)) {
      return null;
    }
    const decoded = Buffer.from(compact, "base64");
    return decoded.length === 64 ? decoded : null;
  }
  const buf = Buffer.from(input);
  if (buf.length === 0) {
    return null;
  }
  // If a UTF-8 base64 `.sig` file was read as raw bytes, decode it when not already 64 bytes.
  if (buf.length === 64) {
    return buf;
  }
  return decodeSignatureBytes(buf.toString("utf8"));
}

/**
 * Verify a detached Ed25519 signature over `SHA256SUMS.txt` bytes.
 * Fails closed if the public key is unset/invalid, not Ed25519, or if the signature is missing/invalid.
 */
export function verifyReleaseSignature(
  options: VerifyReleaseSignatureOptions
): SignatureVerificationResult {
  const publicKeyPem = (options.publicKeyPem ?? RELEASE_VERIFY_PUBLIC_KEY_PEM).trim();
  if (!publicKeyPem) {
    return {
      valid: false,
      reason: "Release signing public key is not configured (fail closed).",
    };
  }

  const sigBytes = decodeSignatureBytes(options.signature);
  if (!sigBytes) {
    return {
      valid: false,
      reason: "Release signature (SHA256SUMS.txt.sig) is missing or malformed.",
    };
  }

  try {
    const keyObject = crypto.createPublicKey(publicKeyPem);
    if (keyObject.asymmetricKeyType !== "ed25519") {
      return {
        valid: false,
        reason: `Unsupported release signing key type: ${keyObject.asymmetricKeyType ?? "unknown"} (expected ed25519).`,
      };
    }

    const ok = crypto.verify(null, Buffer.from(options.sumsBytes), keyObject, sigBytes);
    if (!ok) {
      return { valid: false, reason: "Ed25519 signature verification failed for SHA256SUMS.txt." };
    }
    return { valid: true, reason: "Ed25519 signature verified." };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown crypto error";
    return { valid: false, reason: `Signature verification error: ${msg}` };
  }
}

/**
 * Verify both the detached Ed25519 signature over `SHA256SUMS.txt` AND the artifact SHA-256 digest.
 * Checksums alone without a valid signature are ALWAYS rejected.
 */
export function verifySignedArtifact(
  options: VerifySignedArtifactOptions
): SignedArtifactVerificationResult {
  const sigCheck = verifyReleaseSignature({
    sumsBytes: options.sumsBytes,
    signature: options.signature,
    publicKeyPem: options.publicKeyPem,
  });
  if (!sigCheck.valid) {
    return {
      valid: false,
      expectedSha256: null,
      actualSha256: null,
      reason: sigCheck.reason,
    };
  }

  const sumsText = Buffer.from(options.sumsBytes).toString("utf8");
  const sums = parseSha256Sums(sumsText);
  const expectedSha256 = sums.get(options.assetName) ?? null;
  if (!expectedSha256) {
    return {
      valid: false,
      expectedSha256: null,
      actualSha256: null,
      reason: `Asset "${options.assetName}" is not listed in signed SHA256SUMS.txt.`,
    };
  }

  const actualSha256 = crypto
    .createHash("sha256")
    .update(Buffer.from(options.artifactBytes))
    .digest("hex")
    .toLowerCase();

  const matches = crypto.timingSafeEqual(
    Buffer.from(actualSha256, "utf8"),
    Buffer.from(expectedSha256, "utf8")
  );
  if (!matches) {
    return {
      valid: false,
      expectedSha256,
      actualSha256,
      reason: `SHA-256 mismatch for "${options.assetName}" (expected ${expectedSha256}, got ${actualSha256}).`,
    };
  }

  return {
    valid: true,
    expectedSha256,
    actualSha256,
    reason: "Signature and SHA-256 checksum verified.",
  };
}

/**
 * Atomically replace a standalone binary on disk.
 * On Windows, renames the active executable aside to `.old` before moving the new binary into place
 * and automatically rolls back if the swap fails.
 */
export function atomicReplaceBinary(
  options: AtomicReplaceBinaryOptions
): AtomicReplaceBinaryResult {
  const platform = options.platform ?? process.platform;
  const writeFileSyncImpl = options.writeFileSyncImpl ?? fs.writeFileSync;
  const renameSyncImpl = options.renameSyncImpl ?? fs.renameSync;
  const chmodSyncImpl = options.chmodSyncImpl ?? fs.chmodSync;
  const unlinkSyncImpl = options.unlinkSyncImpl ?? fs.unlinkSync;
  const existsSyncImpl = options.existsSyncImpl ?? fs.existsSync;

  const targetPath = path.resolve(options.targetPath);
  const tempPath = `${targetPath}.new.${process.pid}.${crypto.randomUUID()}`;
  const windows = platform === "win32";
  const backupPath = windows ? `${targetPath}.old` : `${tempPath}.old`;
  const cleanup = (file: string) => {
    try { unlinkSyncImpl(file); } catch { /* A running Windows executable can stay locked. */ }
  };

  let backedUp = false;
  let installed = false;
  try {
    writeFileSyncImpl(tempPath, Buffer.from(options.newBinaryBytes), { flag: "wx" });
    if (!windows) chmodSyncImpl(tempPath, 0o755);
    if (existsSyncImpl(targetPath)) {
      if (windows) {
        cleanup(backupPath);
        renameSyncImpl(targetPath, backupPath);
      } else {
        // Preserve the original inode without a gap in availability.
        fs.linkSync(targetPath, backupPath);
      }
      backedUp = true;
    }
    renameSyncImpl(tempPath, targetPath);
    installed = true;
    options.healthCheck?.(targetPath);
    if (backedUp) cleanup(backupPath);
    return { replaced: true, backupPath: null, rolledBack: false, error: null };
  } catch (err) {
    cleanup(tempPath);
    let rolledBack = false;
    if (backedUp && (windows || installed)) {
      try {
        renameSyncImpl(backupPath, targetPath);
        rolledBack = true;
      } catch { /* Keep the backup for manual recovery. */ }
    } else if (backedUp) {
      cleanup(backupPath);
    } else if (installed) {
      cleanup(targetPath);
    }
    return {
      replaced: false, rolledBack,
      backupPath: backedUp && existsSyncImpl(backupPath) ? backupPath : null,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function readInstalledVersion(file: string): string {
  return execFileSync(file, ["--version"], {
    timeout: 5_000, maxBuffer: 4096, encoding: "utf8", windowsHide: true,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === "EPERM";
  }
}

function isDaemonRunningFromState(homeDir: string): boolean {
  const statePath = getDaemonStatePath(homeDir);
  if (!fs.existsSync(statePath)) {
    return false;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(statePath, "utf8")) as { pid?: unknown };
    return typeof parsed.pid === "number" && isPidAlive(parsed.pid);
  } catch {
    return false;
  }
}

/**
 * Verify that the daemon and managed Chromium sessions are idle/stopped before replacing and
 * restarting a standalone binary.
 */
export async function checkDaemonIdleForUpdate(
  options: DaemonIdleCheckOptions = {}
): Promise<DaemonIdleCheckResult> {
  const homeDir = path.resolve(options.homeDir ?? resolveHansonHome(process.env));
  const daemonRunning = options.isDaemonRunning
    ? options.isDaemonRunning()
    : isDaemonRunningFromState(homeDir);
  const activeBrowsers = options.activeBrowsersCount
    ? await options.activeBrowsersCount()
    : 0;

  if (activeBrowsers > 0) {
    return {
      safeToRestart: false,
      daemonRunning,
      activeBrowsers,
      reason: `Cannot restart while ${activeBrowsers} Chromium session(s) are active. Close them or run \`hansonhub stop\` first.`,
    };
  }
  if (daemonRunning) {
    return {
      safeToRestart: false,
      daemonRunning: true,
      activeBrowsers: 0,
      reason: "HansOnHub daemon is currently running. Stop it gracefully with `hansonhub stop` before updating.",
    };
  }
  return {
    safeToRestart: true,
    daemonRunning: false,
    activeBrowsers: 0,
    reason: "Daemon and browser sessions are stopped; safe to replace binary.",
  };
}

async function fetchJsonWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; data: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": `hansonhub-cli/${CLI_VERSION}`,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, status: response.status, data: null };
    }
    const data: unknown = await response.json();
    return { ok: true, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchBytesWithTimeout(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<{ ok: boolean; status: number; bytes: Buffer | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers: {
        "User-Agent": `hansonhub-cli/${CLI_VERSION}`,
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, status: response.status, bytes: null };
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    return { ok: true, status: response.status, bytes };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Check for the latest HansOnHub release via npm registry (with GitHub Releases fallback).
 * Enforces a bounded 4s timeout and degrades gracefully when offline.
 */
export async function checkForUpdates(
  options: UpdateCheckOptions = {}
): Promise<UpdateCheckResult> {
  const currentVersion = options.currentVersion ?? CLI_VERSION;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = Math.min(Math.max(100, options.timeoutMs ?? DEFAULT_UPDATE_TIMEOUT_MS), 4_000);
  const track = options.channel ? (options.channel === "beta" ? "beta" : "latest") : npmChannel(currentVersion);
  const npmUrl = options.npmRegistryUrl ?? `${NPM_PACKAGE_URL}/${track}`;
  const beta = track === "beta";
  const githubUrl = options.githubReleasesUrl ?? (beta ? `${GITHUB_RELEASES_URL}?per_page=100` : `${GITHUB_RELEASES_URL}/latest`);
  const installSource = options.installSource ?? detectInstallSource();
  const updateCommand = getUpgradeCommandForSource(installSource, currentVersion);

  const errors: string[] = [];

  // 1. Follow the installed channel. The latest tag can lag behind beta.
  try {
    const npmRes = await fetchJsonWithTimeout(npmUrl, fetchImpl, timeoutMs);
    if (npmRes.ok && typeof npmRes.data === "object" && npmRes.data !== null) {
      const versionRaw = (npmRes.data as { version?: unknown }).version;
      if (typeof versionRaw === "string" && parseSemver(versionRaw) !== null) {
        const latestVersion = versionRaw.trim().replace(/^v/i, "");
        const updateAvailable = compareSemver(latestVersion, currentVersion) > 0;
        return {
          currentVersion,
          latestVersion,
          updateAvailable,
          source: "npm",
          status: updateAvailable ? "update_available" : "up_to_date",
          releaseUrl: `https://www.npmjs.com/package/@hansonhub/cli/v/${latestVersion}`,
          upgradeCommands: upgradeCommands(currentVersion),
          installSource,
          updateCommand,
          error: null,
        };
      }
    } else if (!npmRes.ok) {
      errors.push(`npm HTTP ${npmRes.status}`);
    }
  } catch (err) {
    const reason = err instanceof Error && err.name === "AbortError" ? "npm timeout" : "npm unreachable";
    errors.push(reason);
  }

  // GitHub /latest omits prereleases. Use the newest published beta on this channel.
  try {
    const ghRes = await fetchJsonWithTimeout(githubUrl, fetchImpl, timeoutMs);
    if (ghRes.ok && typeof ghRes.data === "object" && ghRes.data !== null) {
      const releases = Array.isArray(ghRes.data) ? ghRes.data : [ghRes.data];
      const release = releases
        .filter(release => {
          if (release?.draft || typeof release?.tag_name !== "string") return false;
          const version = parseSemver(release.tag_name);
          return version && (beta ? isBeta(version.prerelease) : !version.prerelease);
        })
        .sort((a, b) => compareSemver(b.tag_name, a.tag_name))[0];
      const tagRaw = release?.tag_name;
      const htmlUrl = release?.html_url;
      if (typeof tagRaw === "string") {
        const latestVersion = tagRaw.trim().replace(/^v/i, "");
        const updateAvailable = compareSemver(latestVersion, currentVersion) > 0;
        return {
          currentVersion,
          latestVersion,
          updateAvailable,
          source: "github",
          status: updateAvailable ? "update_available" : "up_to_date",
          releaseUrl: typeof htmlUrl === "string" ? htmlUrl : null,
          upgradeCommands: upgradeCommands(currentVersion),
          installSource,
          updateCommand,
          error: null,
        };
      }
    } else if (!ghRes.ok) {
      errors.push(`GitHub HTTP ${ghRes.status}`);
    }
  } catch (err) {
    const reason =
      err instanceof Error && err.name === "AbortError" ? "GitHub timeout" : "GitHub unreachable";
    errors.push(reason);
  }

  return {
    currentVersion,
    latestVersion: null,
    updateAvailable: false,
    source: null,
    status: "offline",
    releaseUrl: null,
    upgradeCommands: upgradeCommands(currentVersion),
    installSource,
    updateCommand,
    error: errors.length > 0 ? errors.join("; ") : "Unable to reach release endpoints",
  };
}

/**
 * Explicitly update HansOnHub CLI:
 * - For `npm`, `homebrew`, or `source` installs, prints the exact managed command without touching files.
 * - For `standalone` binaries, downloads `SHA256SUMS.txt` + `SHA256SUMS.txt.sig` + platform binary,
 *   verifies the Ed25519 signature and SHA-256 checksum (failing closed), verifies daemon/Chromium
 *   shutdown safety, and performs an atomic binary swap (with Windows `.old` rename-aside rollback).
 */
export async function performUpdate(
  options: StandaloneUpdateOptions = {}
): Promise<PerformUpdateResult> {
  const currentVersion = options.currentVersion ?? CLI_VERSION;
  const installSource = options.installSource ?? detectInstallSource();
  const updateCommand = getUpgradeCommandForSource(installSource, currentVersion);
  const fetchImpl = options.fetchImpl ?? fetch;
  const platform = options.platform ?? process.platform;

  const check = options.checkedRelease ?? await checkForUpdates({
    currentVersion,
    fetchImpl,
    timeoutMs: options.checkTimeoutMs,
    githubReleasesUrl: options.githubReleasesUrl,
    installSource,
  });

  if (installSource !== "standalone") {
    return {
      status: "managed_externally",
      installSource,
      currentVersion,
      latestVersion: check.latestVersion,
      updateCommand,
      assetName: null,
      releaseUrl: check.releaseUrl,
      verified: false,
      replaced: false,
      backupPath: null,
      rolledBack: false,
      message:
        installSource === "homebrew"
          ? `HansOnHub is managed by Homebrew. Upgrade with: ${updateCommand}`
          : installSource === "npm"
            ? `HansOnHub is managed by npm. Upgrade with: ${updateCommand}`
            : `Running from source checkout. Update with: ${updateCommand}`,
      error: null,
    };
  }

  if (check.status === "offline" || !check.latestVersion) {
    return {
      status: "offline",
      installSource,
      currentVersion,
      latestVersion: null,
      updateCommand,
      assetName: null,
      releaseUrl: null,
      verified: false,
      replaced: false,
      backupPath: null,
      rolledBack: false,
      message: `Unable to check for updates (${check.error ?? "offline"}).`,
      error: check.error,
    };
  }

  if (!check.updateAvailable) {
    return {
      status: "up_to_date",
      installSource,
      currentVersion,
      latestVersion: check.latestVersion,
      updateCommand,
      assetName: null,
      releaseUrl: check.releaseUrl,
      verified: false,
      replaced: false,
      backupPath: null,
      rolledBack: false,
      message: `HansOnHub v${currentVersion} is already up to date.`,
      error: null,
    };
  }

  const assetName =
    options.assetName ??
    resolvePlatformReleaseAsset(platform, process.arch, detectLinuxMusl(platform, process.arch));
  if (!assetName) {
    return {
      status: "verification_failed",
      installSource,
      currentVersion,
      latestVersion: check.latestVersion,
      updateCommand,
      assetName: null,
      releaseUrl: check.releaseUrl,
      verified: false,
      replaced: false,
      backupPath: null,
      rolledBack: false,
      message: `No standalone release binary mapped for ${platform}-${process.arch}.`,
      error: "unsupported_platform",
    };
  }

  const busyResult = (idleCheck: DaemonIdleCheckResult): PerformUpdateResult => ({
    status: "busy",
    installSource,
    currentVersion,
    latestVersion: check.latestVersion,
    updateCommand,
    assetName,
    releaseUrl: check.releaseUrl,
    verified: false,
    replaced: false,
    backupPath: null,
    rolledBack: false,
    message: idleCheck.reason,
    error: "daemon_busy",
  });
  const idleCheck = await checkDaemonIdleForUpdate(options);
  if (!idleCheck.safeToRestart) return busyResult(idleCheck);

  const downloadBase = (
    options.downloadBaseUrl ?? DEFAULT_GITHUB_RELEASES_DOWNLOAD_BASE
  ).replace(/\/+$/, "");
  const tag = `v${check.latestVersion}`;
  const downloadTimeoutMs = options.downloadTimeoutMs ?? DEFAULT_DOWNLOAD_TIMEOUT_MS;

  const [sumsRes, sigRes, binRes] = await Promise.all([
    fetchBytesWithTimeout(`${downloadBase}/${tag}/SHA256SUMS.txt`, fetchImpl, downloadTimeoutMs),
    fetchBytesWithTimeout(
      `${downloadBase}/${tag}/SHA256SUMS.txt.sig`,
      fetchImpl,
      downloadTimeoutMs
    ),
    fetchBytesWithTimeout(`${downloadBase}/${tag}/${assetName}`, fetchImpl, downloadTimeoutMs),
  ]);

  if (!sumsRes.ok || !sumsRes.bytes) {
    return {
      status: "verification_failed",
      installSource,
      currentVersion,
      latestVersion: check.latestVersion,
      updateCommand,
      assetName,
      releaseUrl: check.releaseUrl,
      verified: false,
      replaced: false,
      backupPath: null,
      rolledBack: false,
      message: `Failed to download SHA256SUMS.txt (HTTP ${sumsRes.status}). Update aborted.`,
      error: "missing_checksums",
    };
  }
  if (!sigRes.ok || !sigRes.bytes) {
    return {
      status: "verification_failed",
      installSource,
      currentVersion,
      latestVersion: check.latestVersion,
      updateCommand,
      assetName,
      releaseUrl: check.releaseUrl,
      verified: false,
      replaced: false,
      backupPath: null,
      rolledBack: false,
      message: `Failed to download SHA256SUMS.txt.sig (HTTP ${sigRes.status}). Unsigned updates are rejected.`,
      error: "missing_signature",
    };
  }
  if (!binRes.ok || !binRes.bytes) {
    return {
      status: "verification_failed",
      installSource,
      currentVersion,
      latestVersion: check.latestVersion,
      updateCommand,
      assetName,
      releaseUrl: check.releaseUrl,
      verified: false,
      replaced: false,
      backupPath: null,
      rolledBack: false,
      message: `Failed to download ${assetName} (HTTP ${binRes.status}). Update aborted.`,
      error: "missing_binary",
    };
  }

  const verification = verifySignedArtifact({
    artifactBytes: binRes.bytes,
    assetName,
    sumsBytes: sumsRes.bytes,
    signature: sigRes.bytes,
    publicKeyPem: options.publicKeyPem,
  });
  if (!verification.valid) {
    return {
      status: "verification_failed",
      installSource,
      currentVersion,
      latestVersion: check.latestVersion,
      updateCommand,
      assetName,
      releaseUrl: check.releaseUrl,
      verified: false,
      replaced: false,
      backupPath: null,
      rolledBack: false,
      message: `Update rejected: ${verification.reason}`,
      error: verification.reason,
    };
  }

  const rejected = options.acceptSums?.(sumsRes.bytes) ?? null;
  if (rejected) {
    return {
      status: "verification_failed",
      installSource,
      currentVersion,
      latestVersion: check.latestVersion,
      updateCommand,
      assetName,
      releaseUrl: check.releaseUrl,
      verified: false,
      replaced: false,
      backupPath: null,
      rolledBack: false,
      message: `Update rejected: ${rejected}`,
      error: rejected,
    };
  }

  // A long download can outlive the original idle check.
  const beforeSwap = await checkDaemonIdleForUpdate(options);
  if (!beforeSwap.safeToRestart) return busyResult(beforeSwap);
  const targetPath = options.targetPath ?? process.execPath;
  const swap = atomicReplaceBinary({
    targetPath,
    newBinaryBytes: binRes.bytes,
    platform,
    healthCheck(file) {
      if ((options.readInstalledVersion ?? readInstalledVersion)(file) !== check.latestVersion) {
        throw new Error("Installed binary reported an unexpected version");
      }
    },
  });
  if (!swap.replaced) {
    return {
      status: "replace_failed",
      installSource,
      currentVersion,
      latestVersion: check.latestVersion,
      updateCommand,
      assetName,
      releaseUrl: check.releaseUrl,
      verified: true,
      replaced: false,
      backupPath: swap.backupPath,
      rolledBack: swap.rolledBack,
      message: `Failed to replace binary${swap.rolledBack ? " (rolled back cleanly)" : ""}: ${swap.error ?? "unknown error"}`,
      error: swap.error,
    };
  }

  options.onReplaced?.(sumsRes.bytes);
  return {
    status: "updated",
    installSource,
    currentVersion,
    latestVersion: check.latestVersion,
    updateCommand,
    assetName,
    releaseUrl: check.releaseUrl,
    verified: true,
    replaced: true,
    backupPath: swap.backupPath,
    rolledBack: false,
    message: `Updated HansOnHub v${currentVersion} -> v${check.latestVersion} (Ed25519 signature + SHA-256 verified).`,
    error: null,
  };
}

/** Format update check results cleanly for terminal or `--json` output. */
export function formatUpdateResult(result: UpdateCheckResult, json = false): string {
  if (json) {
    return JSON.stringify(result, null, 2);
  }

  if (result.status === "offline") {
    return [
      `HansOnHub v${result.currentVersion} (offline check skipped: ${result.error ?? "unreachable"})`,
      "Upgrade commands when online:",
      `  ${result.upgradeCommands[0]}`,
      `  ${result.upgradeCommands[1]}`,
    ].join("\n");
  }

  if (result.status === "update_available") {
    const lines = [
      `Update available: v${result.currentVersion} -> v${result.latestVersion} (via ${result.source})`,
      "Upgrade with:",
      ...(result.updateCommand ? [`  ${result.updateCommand}`] : []),
      ...result.upgradeCommands
        .filter((cmd) => cmd !== result.updateCommand)
        .map((cmd) => `  ${cmd}`),
    ];
    if (result.releaseUrl) {
      lines.push(`Release: ${result.releaseUrl}`);
    }
    return lines.join("\n");
  }

  return [
    `HansOnHub v${result.currentVersion} is up to date (v${result.latestVersion} via ${result.source}).`,
    `Install or run this channel: ${result.upgradeCommands[0]} or ${result.upgradeCommands[1]}`,
  ].join("\n");
}

/** Format an explicit `hansonhub update` execution result. */
export function formatPerformUpdateResult(result: PerformUpdateResult, json = false): string {
  if (json) {
    return JSON.stringify(result, null, 2);
  }
  const lines = [result.message];
  if (result.backupPath && !result.rolledBack) lines.push(`Previous binary saved at ${result.backupPath}`);
  if (result.status === "managed_externally" && result.latestVersion) {
    lines.push(`Latest available: v${result.latestVersion} (current: v${result.currentVersion})`);
  }
  if (result.releaseUrl) {
    lines.push(`Release: ${result.releaseUrl}`);
  }
  return lines.join("\n");
}
