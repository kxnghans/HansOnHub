import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import type { Download, Page } from "playwright-core";
import {
  HansonError,
  getProfileStagingDir,
  getStagingRootDir,
  type DownloadReceipt,
  type ScreenshotEvidenceMetadata,
  type StagedScreenshotReceipt,
} from "../contracts";
import { readScreenshotDimensions, SCREENSHOT_HEADER_LIMIT } from "./screenshot-geometry";

/** Default local node auto-allow per-file threshold (5 GiB). Larger transfers trigger Portal approval; bulk bytes stay on node disk, never on Relay. */
export const DEFAULT_MAX_STAGING_FILE_BYTES = 5 * 1024 * 1024 * 1024;
/** Unlimited configurable ceiling (bounded strictly by physical disk space and `stagingDiskReserveBytes`). */
export const MAX_CONFIGURABLE_STAGING_FILE_BYTES = Number.MAX_SAFE_INTEGER;
/** Default free disk reserve required before and during large-file staging (2 GiB). */
export const DEFAULT_STAGING_DISK_RESERVE_BYTES = 2 * 1024 * 1024 * 1024;
/** Default staged file retention TTL (24 hours) before automatic pruning. */
export const DEFAULT_STAGING_RETENTION_MS = 24 * 60 * 60 * 1000;
/** Minimum age before pruning an orphaned `.capture-*.part` temp file (30 minutes). */
const ORPHAN_PART_MIN_AGE_MS = 30 * 60 * 1000;
/** Periodic disk-space recheck cadence during streaming downloads (4 MiB). */
const DISK_RESERVE_RECHECK_BYTES = 4 * 1024 * 1024;
// Sized so base64 + JSON-RPC MCP envelope stays comfortably under the 256 KiB Free Relay response cap (HH-44).
export const MAX_STAGED_CHUNK_BYTES = 160 * 1024;
const MAX_LISTED_STAGED_FILES = 100;
const MAX_DOWNLOAD_FILENAME_CHARS = 120;
const PROVENANCE_MANIFEST_FILENAME = ".hansonhub-provenance.json";
const GENERATED_PART_FILENAME_RE =
  /^\.capture-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.part$/i;
const GENERATED_CAPTURE_FILENAME_RE = /^\d{13}-[0-9a-f]{8}-/i;
const SCREENSHOT_STAGING_FILENAME_RE = /^\d{13}-[0-9a-f]{8}-hh-evidence-[0-9a-f-]{36}\.(jpg|png)$/i;

/**
 * Resolve effective expiration timestamp for a provenance manifest entry.
 * - Explicit managed captures (`managed === true` + valid `expiresAt`) use persisted `expiresAt`.
 * - Legacy pre-`expiresAt` HansOnHub generated captures (matching `GENERATED_CAPTURE_FILENAME_RE`,
 *   with `managed !== false`, `expiresAt === undefined`, non-empty `clientId` + `origin`, and valid
 *   `capturedAt`) expire at `capturedAt + DEFAULT_STAGING_RETENTION_MS` so upgrades reclaim stranded
 *   captures automatically without ever overriding an explicit `expiresAt`.
 * - Explicitly unmanaged (`managed === false`) or arbitrary filenames lacking `expiresAt` return `null`.
 */
function resolveManagedExpiryMs(filename: string, meta: StagedFileProvenance | undefined): number | null {
  if (!meta || meta.managed === false) {
    return null;
  }
  if (meta.managed === true && typeof meta.expiresAt === "string") {
    const persisted = Date.parse(meta.expiresAt);
    return Number.isFinite(persisted) ? persisted : null;
  }
  if (
    meta.expiresAt === undefined &&
    GENERATED_CAPTURE_FILENAME_RE.test(filename) &&
    typeof meta.clientId === "string" &&
    meta.clientId.trim().length > 0 &&
    typeof meta.origin === "string" &&
    meta.origin.trim().length > 0 &&
    typeof meta.capturedAt === "string"
  ) {
    const capturedMs = Date.parse(meta.capturedAt);
    return Number.isFinite(capturedMs) ? capturedMs + DEFAULT_STAGING_RETENTION_MS : null;
  }
  return null;
}

function isProvenanceExpired(
  filename: string,
  meta: StagedFileProvenance | undefined,
  nowMs: number = Date.now(),
): boolean {
  const effectiveExpiryMs = resolveManagedExpiryMs(filename, meta);
  return effectiveExpiryMs !== null && effectiveExpiryMs <= nowMs;
}

function isCanonicalHttpOrigin(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      !parsed.username &&
      !parsed.password &&
      parsed.origin === raw
    );
  } catch {
    return false;
  }
}

/** In-flight temporary capture files protected from orphan cleanup even on POSIX unlink. */
const activePartPaths = new Set<string>();
/** Concurrent byte reservations for in-flight captures so parallel downloads respect disk reserve. */
const activeDiskReservations = new Map<string, number>();

function totalActiveDiskReservations(excludeToken?: string): number {
  let total = 0;
  for (const [token, reserved] of activeDiskReservations.entries()) {
    if (token !== excludeToken) {
      total += reserved;
    }
  }
  return total;
}

export interface StagedFileProvenance {
  clientId?: string;
  origin?: string;
  capturedAt?: string;
  expiresAt?: string;
  managed?: boolean;
  status?: "pending" | "published";
  sizeBytes?: number;
  sha256?: string;
  screenshot?: ScreenshotEvidenceMetadata;
}

function isScreenshotEvidenceMetadata(value: unknown): value is ScreenshotEvidenceMetadata {
  if (!value || typeof value !== "object") return false;
  const meta = value as Partial<ScreenshotEvidenceMetadata>;
  return (meta.mimeType === "image/png" || meta.mimeType === "image/jpeg") &&
    typeof meta.width === "number" && Number.isSafeInteger(meta.width) && meta.width > 0 &&
    typeof meta.height === "number" && Number.isSafeInteger(meta.height) && meta.height > 0 &&
    (meta.captureMode === "viewport" || meta.captureMode === "fullPage" || meta.captureMode === "element") &&
    (meta.pathCategory === "root" || meta.pathCategory === "page" || meta.pathCategory === "sensitive");
}

const MAX_MANIFEST_CACHE_ENTRIES = 256;
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;
const MANIFEST_TMP_RE = /^\.hansonhub-provenance\.json\.tmp\.\d+\.[0-9a-f]+$/i;
const manifestCache = new Map<
  string,
  { mtimeMs: number; size: number; ino: number; res: ProvenanceReadResult }
>();

function cloneProvenanceEntries(
  source: Record<string, StagedFileProvenance>,
): Record<string, StagedFileProvenance> {
  const copy = Object.create(null) as Record<string, StagedFileProvenance>;
  for (const key of Object.keys(source)) {
    const val = source[key];
    if (val) {
      copy[key] = { ...val };
    }
  }
  return copy;
}

function setManifestCache(
  realProfileDir: string,
  stat: fs.Stats,
  res: ProvenanceReadResult,
): void {
  if (manifestCache.size >= MAX_MANIFEST_CACHE_ENTRIES) {
    const oldest = manifestCache.keys().next().value;
    if (oldest !== undefined) {
      manifestCache.delete(oldest);
    }
  }
  manifestCache.set(realProfileDir, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    ino: stat.ino,
    res,
  });
}

function invalidateManifestCache(realProfileDir: string): void {
  manifestCache.delete(realProfileDir);
}

function computeFileSha256Sync(filePath: string): string | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, "r");
    const hash = crypto.createHash("sha256");
    const buf = Buffer.allocUnsafe(64 * 1024);
    while (true) {
      const read = fs.readSync(fd, buf, 0, buf.length, null);
      if (read <= 0) break;
      hash.update(read === buf.length ? buf : buf.subarray(0, read));
    }
    return hash.digest("hex");
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error.
      }
    }
  }
}

function clampStagingLimit(raw: number | null | undefined, fallback: number): number {
  if (raw === null) {
    return MAX_CONFIGURABLE_STAGING_FILE_BYTES;
  }
  if (raw === undefined || !Number.isFinite(raw)) {
    return fallback;
  }
  return Math.max(1, Math.min(MAX_CONFIGURABLE_STAGING_FILE_BYTES, Math.floor(raw)));
}

export function resolveDiskReserveBytes(
  override?: number,
  env: NodeJS.ProcessEnv = process.env,
): number {
  if (override !== undefined && Number.isFinite(override)) {
    return Math.max(0, Math.floor(override));
  }
  const raw = env.HANSONHUB_STAGING_DISK_RESERVE_BYTES?.trim();
  if (raw) {
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= 0) {
      return Math.floor(parsed);
    }
  }
  return DEFAULT_STAGING_DISK_RESERVE_BYTES;
}

/**
 * Inspect available free disk space on the filesystem containing `targetDir` and fail closed
 * if writing `additionalBytes` (plus any concurrent reserved bytes) would breach `reserveBytes`.
 */
export function assertSufficientDiskSpace(
  targetDir: string,
  additionalBytes: number,
  reserveBytes: number = resolveDiskReserveBytes(),
  options?: { excludeReservationToken?: string },
): void {
  if (reserveBytes <= 0 && additionalBytes <= 0) {
    return;
  }
  if (typeof fs.statfsSync !== "function") {
    if (reserveBytes > 0) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Unable to verify free disk space on node for staging reserve",
        { reasonCode: "INSUFFICIENT_DISK_SPACE", reserveBytes: Math.floor(reserveBytes) },
      );
    }
    return;
  }
  let freeBytes: number;
  try {
    // Walk up to the nearest existing ancestor so fresh profiles whose staging directory
    // does not yet exist can still check physical free disk space without ENOENT.
    let probeDir = path.resolve(targetDir);
    while (!fs.existsSync(probeDir)) {
      const parent = path.dirname(probeDir);
      if (parent === probeDir) break;
      probeDir = parent;
    }
    const stats = fs.statfsSync(probeDir);
    const availBlocks = Number(stats.bavail ?? stats.bfree ?? 0);
    const blockSize = Number(stats.bsize ?? 0);
    if (!Number.isFinite(availBlocks) || !Number.isFinite(blockSize) || blockSize <= 0) {
      throw new Error("Invalid statfs result");
    }
    freeBytes = availBlocks * blockSize;
  } catch {
    if (reserveBytes > 0) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Unable to verify free disk space on node for staging reserve",
        { reasonCode: "INSUFFICIENT_DISK_SPACE", reserveBytes: Math.floor(reserveBytes) },
      );
    }
    return;
  }

  const concurrent = totalActiveDiskReservations(options?.excludeReservationToken);
  const required = Math.max(0, additionalBytes) + concurrent + Math.max(0, reserveBytes);
  if (freeBytes < required) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Insufficient free disk space on node to stage this file while preserving disk reserve",
      {
        reasonCode: "INSUFFICIENT_DISK_SPACE",
        freeBytes: Math.floor(freeBytes),
        reserveBytes: Math.floor(reserveBytes),
        requiredBytes: Math.floor(required),
      },
    );
  }
}

interface ProvenanceReadResult {
  ok: boolean;
  exists: boolean;
  entries: Record<string, StagedFileProvenance>;
}

function readProvenanceManifestStrict(realProfileDir: string): ProvenanceReadResult {
  const manifestPath = path.join(realProfileDir, PROVENANCE_MANIFEST_FILENAME);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(manifestPath);
  } catch {
    invalidateManifestCache(realProfileDir);
    return { ok: true, exists: false, entries: Object.create(null) as Record<string, StagedFileProvenance> };
  }
  const cached = manifestCache.get(realProfileDir);
  if (
    cached &&
    cached.mtimeMs === stat.mtimeMs &&
    cached.size === stat.size &&
    cached.ino === stat.ino
  ) {
    return cached.res;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      const bad: ProvenanceReadResult = {
        ok: false,
        exists: true,
        entries: Object.create(null) as Record<string, StagedFileProvenance>,
      };
      setManifestCache(realProfileDir, stat, bad);
      return bad;
    }
    const safe = Object.create(null) as Record<string, StagedFileProvenance>;
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      if (!v || typeof v !== "object" || Array.isArray(v)) {
        const bad: ProvenanceReadResult = {
          ok: false,
          exists: true,
          entries: Object.create(null) as Record<string, StagedFileProvenance>,
        };
        setManifestCache(realProfileDir, stat, bad);
        return bad;
      }
      const entry = v as Record<string, unknown>;
      if (entry.clientId !== undefined && (typeof entry.clientId !== "string" || entry.clientId.trim().length === 0)) {
        return { ok: false, exists: true, entries: Object.create(null) as Record<string, StagedFileProvenance> };
      }
      if (entry.origin !== undefined && (typeof entry.origin !== "string" || !isCanonicalHttpOrigin(entry.origin))) {
        return { ok: false, exists: true, entries: Object.create(null) as Record<string, StagedFileProvenance> };
      }
      if (entry.capturedAt !== undefined && typeof entry.capturedAt !== "string") {
        return { ok: false, exists: true, entries: Object.create(null) as Record<string, StagedFileProvenance> };
      }
      if (entry.expiresAt !== undefined && typeof entry.expiresAt !== "string") {
        return { ok: false, exists: true, entries: Object.create(null) as Record<string, StagedFileProvenance> };
      }
      if (entry.managed !== undefined && typeof entry.managed !== "boolean") {
        return { ok: false, exists: true, entries: Object.create(null) as Record<string, StagedFileProvenance> };
      }
      if (entry.status !== undefined && entry.status !== "pending" && entry.status !== "published") {
        return { ok: false, exists: true, entries: Object.create(null) as Record<string, StagedFileProvenance> };
      }
      if (
        entry.sizeBytes !== undefined &&
        (typeof entry.sizeBytes !== "number" || !Number.isSafeInteger(entry.sizeBytes) || entry.sizeBytes < 0)
      ) {
        return { ok: false, exists: true, entries: Object.create(null) as Record<string, StagedFileProvenance> };
      }
      if (entry.sha256 !== undefined && (typeof entry.sha256 !== "string" || !SHA256_HEX_RE.test(entry.sha256))) {
        return { ok: false, exists: true, entries: Object.create(null) as Record<string, StagedFileProvenance> };
      }
      const screenshot = entry.screenshot;
      if (screenshot !== undefined && !isScreenshotEvidenceMetadata(screenshot)) {
        return { ok: false, exists: true, entries: Object.create(null) as Record<string, StagedFileProvenance> };
      }
      safe[k] = {
        ...(typeof entry.clientId === "string" ? { clientId: entry.clientId } : {}),
        ...(typeof entry.origin === "string" ? { origin: entry.origin } : {}),
        ...(typeof entry.capturedAt === "string" ? { capturedAt: entry.capturedAt } : {}),
        ...(typeof entry.expiresAt === "string" ? { expiresAt: entry.expiresAt } : {}),
        ...(typeof entry.managed === "boolean" ? { managed: entry.managed } : {}),
        ...(entry.status === "pending" || entry.status === "published" ? { status: entry.status } : {}),
        ...(typeof entry.sizeBytes === "number" ? { sizeBytes: entry.sizeBytes } : {}),
        ...(typeof entry.sha256 === "string" ? { sha256: entry.sha256 } : {}),
        ...(screenshot ? { screenshot: {
          mimeType: screenshot.mimeType,
          width: screenshot.width,
          height: screenshot.height,
          captureMode: screenshot.captureMode,
          pathCategory: screenshot.pathCategory,
        } } : {}),
      };
    }
    const okRes: ProvenanceReadResult = { ok: true, exists: true, entries: safe };
    setManifestCache(realProfileDir, stat, okRes);
    return okRes;
  } catch {
    const bad: ProvenanceReadResult = {
      ok: false,
      exists: true,
      entries: Object.create(null) as Record<string, StagedFileProvenance>,
    };
    invalidateManifestCache(realProfileDir);
    return bad;
  }
}

/**
 * Atomically replace the profile's provenance manifest via temp file + fsync + rename
 * so a crash mid-write can never truncate or corrupt existing capture ownership records.
 */
function writeProvenanceManifest(
  realProfileDir: string,
  manifest: Record<string, StagedFileProvenance>,
): void {
  const manifestPath = path.join(realProfileDir, PROVENANCE_MANIFEST_FILENAME);
  const tmpPath = `${manifestPath}.tmp.${process.pid}.${crypto.randomBytes(6).toString("hex")}`;
  const data = Buffer.from(JSON.stringify(manifest, null, 2), "utf8");
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmpPath, "w", 0o600);
    let offset = 0;
    while (offset < data.byteLength) {
      const written = fs.writeSync(fd, data, offset, data.byteLength - offset);
      if (written <= 0) {
        throw new Error("Short write to provenance manifest temp file");
      }
      offset += written;
    }
    try {
      fs.fsyncSync(fd);
    } catch {
      // Some filesystems do not support fsync on regular files; rename remains atomic.
    }
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmpPath, manifestPath);
    invalidateManifestCache(realProfileDir);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error.
      }
    }
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // Ignore cleanup error.
    }
    throw err;
  }
}

/**
 * Reconcile any `"pending"` provenance entries written before a rename crash boundary.
 * - Finalized regular file exists with matching size (and SHA-256 when recorded): promote to `"published"`.
 * - Finalized file is missing on disk: remove the stale `"pending"` record.
 * - Never infers ownership from filenames alone!
 */
function reconcilePendingProvenance(
  realProfileDir: string,
  manifestRes: ProvenanceReadResult,
): ProvenanceReadResult {
  if (!manifestRes.ok || !manifestRes.exists) {
    return manifestRes;
  }
  const pendingKeys = Object.keys(manifestRes.entries).filter(
    (key) => manifestRes.entries[key]?.status === "pending",
  );
  if (pendingKeys.length === 0) {
    return manifestRes;
  }
  const next = cloneProvenanceEntries(manifestRes.entries);
  let dirty = false;
  for (const key of pendingKeys) {
    const entry = next[key];
    if (!entry) continue;
    const candidate = path.join(realProfileDir, key);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(candidate);
    } catch {
      // Finalized file missing — drop stale pending record safely.
      delete next[key];
      dirty = true;
      continue;
    }
    if (!stat.isFile() || stat.isSymbolicLink()) {
      continue;
    }
    const sizeMatches = entry.sizeBytes === undefined || stat.size === entry.sizeBytes;
    if (!sizeMatches) {
      continue;
    }
    if (entry.sha256) {
      const actualSha = computeFileSha256Sync(candidate);
      if (actualSha !== entry.sha256) {
        continue;
      }
    }
    next[key] = { ...entry, status: "published" };
    dirty = true;
  }
  if (dirty) {
    try {
      writeProvenanceManifest(realProfileDir, next);
      return { ok: true, exists: true, entries: next };
    } catch {
      return manifestRes;
    }
  }
  return manifestRes;
}

function recordFileProvenance(
  realProfileDir: string,
  filename: string,
  meta: StagedFileProvenance
): void {
  if (!meta.clientId && !meta.origin && !meta.managed) return;
  const current = readProvenanceManifestStrict(realProfileDir);
  if (!current.ok) {
    throw new HansonError("FORBIDDEN", "Staged file provenance metadata is unreadable", {
      reasonCode: "STAGING_PROVENANCE_INVALID",
    });
  }
  const manifest = cloneProvenanceEntries(current.entries);
  manifest[filename] = {
    ...meta,
    managed: true,
    status: meta.status ?? "published",
    capturedAt: meta.capturedAt ?? new Date().toISOString(),
  };
  // Prune only stale non-pending manifest entries whose files were removed from disk;
  // never drop metadata for existing files (HH-44) or in-flight pending entries (HH-56).
  for (const existingKey of Object.keys(manifest)) {
    if (
      existingKey !== filename &&
      manifest[existingKey]?.status !== "pending" &&
      !fs.existsSync(path.join(realProfileDir, existingKey))
    ) {
      delete manifest[existingKey];
    }
  }
  writeProvenanceManifest(realProfileDir, manifest);
}

function removeFileProvenanceEntry(realProfileDir: string, filename: string): void {
  try {
    const current = readProvenanceManifestStrict(realProfileDir);
    if (!current.ok || !Object.prototype.hasOwnProperty.call(current.entries, filename)) {
      return;
    }
    const manifest = cloneProvenanceEntries(current.entries);
    delete manifest[filename];
    writeProvenanceManifest(realProfileDir, manifest);
  } catch {
    // Best-effort cleanup after failed publication.
  }
}

/**
 * Remove ONLY expired managed captures (own-property provenance with `managed === true` and
 * explicit `expiresAt <= nowMs`, or legacy generated `<epochMs>-<8hex>-<name>` captures with
 * `capturedAt` past the default 24h retention window) and stale orphaned `.capture-*.part` temp
 * files NOT belonging to an active transfer.
 *
 * Guarantees:
 * - Never deletes manually staged operator files (even if named `constructor` or `toString`).
 * - Never deletes explicitly unmanaged (`managed === false`) or non-generated entries lacking `expiresAt`.
 * - Never lets one client's short retention TTL delete another client's longer-retained captures.
 * - Never unlinks active `.capture-*.part` files or symlinks.
 */
export function pruneExpiredStagedFiles(
  homeDir: string,
  profileId: string,
  options?: { nowMs?: number },
): { removedFiles: number; reclaimedBytes: number } {
  const stagingRoot = path.resolve(getStagingRootDir(homeDir));
  const profileDir = path.resolve(getProfileStagingDir(profileId, homeDir));
  if (!fs.existsSync(stagingRoot) || !fs.existsSync(profileDir)) {
    return { removedFiles: 0, reclaimedBytes: 0 };
  }

  let realRoot: string;
  let realProfileDir: string;
  try {
    realRoot = fs.realpathSync(stagingRoot);
    realProfileDir = fs.realpathSync(profileDir);
  } catch {
    return { removedFiles: 0, reclaimedBytes: 0 };
  }
  if (realProfileDir !== path.join(realRoot, profileId)) {
    return { removedFiles: 0, reclaimedBytes: 0 };
  }

  const nowMs = options?.nowMs ?? Date.now();
  let removedFiles = 0;
  let reclaimedBytes = 0;
  let manifestDirty = false;
  const rawManifestRes = readProvenanceManifestStrict(realProfileDir);
  const manifestRes = reconcilePendingProvenance(realProfileDir, rawManifestRes);
  const manifest = cloneProvenanceEntries(manifestRes.entries);

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(realProfileDir, { withFileTypes: true });
  } catch {
    return { removedFiles: 0, reclaimedBytes: 0 };
  }

  for (const dirent of entries) {
    if (dirent.name === PROVENANCE_MANIFEST_FILENAME) continue;
    const candidate = path.join(realProfileDir, dirent.name);
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(candidate);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.isSymbolicLink()) continue;

    const isOrphanPart =
      GENERATED_PART_FILENAME_RE.test(dirent.name) || MANIFEST_TMP_RE.test(dirent.name);
    if (isOrphanPart) {
      if (activePartPaths.has(candidate)) continue;
      // Fail closed when an existing manifest is corrupt: never unlink a file that may be marked unmanaged.
      if (manifestRes.exists && !manifestRes.ok) continue;
      // Preserve explicitly unmanaged entries even if their filename matches our generated temp pattern.
      if (
        manifestRes.ok &&
        Object.prototype.hasOwnProperty.call(manifest, dirent.name) &&
        manifest[dirent.name]?.managed === false
      ) {
        continue;
      }
      if (nowMs - stat.mtimeMs < ORPHAN_PART_MIN_AGE_MS) continue;
    } else {
      // Fail closed on corrupt manifest; only expire own-property managed (or legacy generated) captures.
      if (!manifestRes.ok || !Object.prototype.hasOwnProperty.call(manifest, dirent.name)) {
        continue;
      }
      const meta = manifest[dirent.name];
      if (!isProvenanceExpired(dirent.name, meta, nowMs)) {
        continue;
      }
    }

    try {
      fs.rmSync(candidate, { force: true });
      removedFiles += 1;
      reclaimedBytes += stat.size;
      if (manifestRes.ok && Object.prototype.hasOwnProperty.call(manifest, dirent.name)) {
        delete manifest[dirent.name];
        manifestDirty = true;
      }
    } catch {
      // Skip files locked by the OS.
    }
  }

  if (manifestDirty && manifestRes.ok) {
    try {
      writeProvenanceManifest(realProfileDir, manifest);
    } catch {
      // Best-effort manifest cleanup.
    }
  }

  return { removedFiles, reclaimedBytes };
}

let stagingSweepCursor = 0;

/**
 * Bounded startup/idle sweep across ALL known staging profile directories so expired
 * managed captures and orphaned `.part`/`.tmp` files on inactive profiles are reclaimed.
 * Rotates a cursor across sweeps so installations with >200 profiles scan every directory.
 * Never touches manually staged operator files or symlinks.
 */
export function sweepAllExpiredStagingProfiles(
  homeDir: string,
  options?: { nowMs?: number; maxProfiles?: number },
): { profilesScanned: number; removedFiles: number; reclaimedBytes: number } {
  const stagingRoot = path.resolve(getStagingRootDir(homeDir));
  if (!fs.existsSync(stagingRoot)) {
    return { profilesScanned: 0, removedFiles: 0, reclaimedBytes: 0 };
  }
  const maxProfiles = Math.max(1, Math.min(1_000, Math.floor(options?.maxProfiles ?? 200)));
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(stagingRoot, { withFileTypes: true });
  } catch {
    return { profilesScanned: 0, removedFiles: 0, reclaimedBytes: 0 };
  }

  const profileNames = entries
    .filter((dirent) => dirent.isDirectory() && !dirent.isSymbolicLink() && !dirent.name.startsWith("."))
    .map((dirent) => dirent.name)
    .sort();
  if (profileNames.length === 0) {
    stagingSweepCursor = 0;
    return { profilesScanned: 0, removedFiles: 0, reclaimedBytes: 0 };
  }

  const startOffset = stagingSweepCursor % profileNames.length;
  const scanCount = Math.min(maxProfiles, profileNames.length);
  let profilesScanned = 0;
  let removedFiles = 0;
  let reclaimedBytes = 0;
  for (let i = 0; i < scanCount; i += 1) {
    const profileName = profileNames[(startOffset + i) % profileNames.length]!;
    profilesScanned += 1;
    const report = pruneExpiredStagedFiles(homeDir, profileName, { nowMs: options?.nowMs });
    removedFiles += report.removedFiles;
    reclaimedBytes += report.reclaimedBytes;
  }
  stagingSweepCursor = (startOffset + profilesScanned) % profileNames.length;
  return { profilesScanned, removedFiles, reclaimedBytes };
}

export interface StagedFileEntry {
  filename: string;
  stagingRelativePath: string;
  bytes: number;
  modifiedAt: string;
}

export interface StagedFileChunk {
  filename: string;
  stagingRelativePath: string;
  mimeType: string;
  totalBytes: number;
  offsetBytes: number;
  chunkBytes: number;
  hasMore: boolean;
  nextOffsetBytes: number | null;
  base64: string;
}

type StagedFileReadResult = (StagedFileChunk & { evidence?: never }) | { evidence: StagedScreenshotReceipt };

function guessMimeTypeFromFilename(filename: string): string {
  const ext = path.extname(filename).toLowerCase();
  switch (ext) {
    case ".mp4":
      return "video/mp4";
    case ".webm":
      return "video/webm";
    case ".mov":
      return "video/quicktime";
    case ".png":
      return "image/png";
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    case ".pdf":
      return "application/pdf";
    case ".json":
      return "application/json";
    case ".csv":
      return "text/csv";
    case ".txt":
    case ".md":
      return "text/plain";
    case ".zip":
      return "application/zip";
    default:
      return "application/octet-stream";
  }
}

export interface ResolvedStagedUpload {
  absolutePath: string;
  stagingRelativePath: string;
  bytes: number;
}

function verifyStagedScreenshot(
  file: ResolvedStagedUpload,
  meta: StagedFileProvenance | undefined,
): StagedScreenshotReceipt | undefined {
  const name = path.basename(file.stagingRelativePath);
  if (!meta?.screenshot && !SCREENSHOT_STAGING_FILENAME_RE.test(name)) return;
  const invalid = () => new HansonError("FORBIDDEN", "Staged screenshot failed integrity verification", {
    reasonCode: "STAGING_EVIDENCE_INVALID",
  });
  if (!meta?.screenshot || meta.status !== "published" || meta.managed !== true ||
      !meta.origin || !meta.clientId || !meta.sha256 || meta.sizeBytes !== file.bytes ||
      !meta.capturedAt || !Number.isFinite(Date.parse(meta.capturedAt)) ||
      !meta.expiresAt || !Number.isFinite(Date.parse(meta.expiresAt)) ||
      meta.screenshot.mimeType !== guessMimeTypeFromFilename(name)) throw invalid();

  const hash = crypto.createHash("sha256");
  const buffer = Buffer.allocUnsafe(Math.min(file.bytes, SCREENSHOT_HEADER_LIMIT));
  let total = 0;
  let dimensions: ReturnType<typeof readScreenshotDimensions> = null;
  try {
    const fd = fs.openSync(file.absolutePath, "r");
    try {
      if (fs.fstatSync(fd).size !== file.bytes || !buffer.length) throw invalid();
      const headerBytes = fs.readSync(fd, buffer, 0, buffer.length, null);
      dimensions = readScreenshotDimensions(buffer.subarray(0, headerBytes), meta.screenshot.mimeType);
      total = headerBytes;
      hash.update(buffer.subarray(0, headerBytes));
      while (total < file.bytes) {
        const count = fs.readSync(fd, buffer, 0, Math.min(buffer.length, file.bytes - total), null);
        if (!count) break;
        total += count;
        hash.update(buffer.subarray(0, count));
      }
      if (fs.fstatSync(fd).size !== file.bytes) throw invalid();
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    throw invalid();
  }
  if (total !== file.bytes || hash.digest("hex") !== meta.sha256 ||
      dimensions?.width !== meta.screenshot.width || dimensions?.height !== meta.screenshot.height) throw invalid();

  return {
    ...meta.screenshot,
    stagingPath: file.stagingRelativePath,
    origin: meta.origin,
    byteLength: file.bytes,
    sha256: meta.sha256,
    capturedAt: meta.capturedAt,
    expiresAt: meta.expiresAt,
  };
}

export interface StagedUploadAuthScope {
  profileId?: string;
  clientId?: string;
  canUseSourceOrigin?: (origin: string) => boolean;
}

/**
 * Resolve a user-supplied relative staging path strictly inside `HANSONHUB_HOME/staging/`.
 * Defeats `..` path traversal, absolute paths, NUL bytes, symlink escapes, internal metadata/partial
 * files, and (when `authScope` is provided) enforces profile/client ownership and live source-origin
 * authorization for managed browser captures while still allowing operator-placed shared files.
 */
export function resolveStagedUploadFile(
  homeDir: string,
  rawRelativePath: string,
  maxBytes: number = DEFAULT_MAX_STAGING_FILE_BYTES,
  authScope?: StagedUploadAuthScope,
): ResolvedStagedUpload {
  const trimmed = rawRelativePath.trim();
  if (!trimmed || trimmed.includes("\0")) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "stagingPath must be a non-empty relative path inside staging/",
      { reasonCode: "INVALID_STAGING_PATH" }
    );
  }

  if (path.isAbsolute(trimmed) || /^[a-zA-Z]:/.test(trimmed)) {
    throw new HansonError(
      "FORBIDDEN",
      "Absolute paths are not permitted; provide a path relative to HANSONHUB_HOME/staging/",
      { reasonCode: "STAGING_PATH_ESCAPE" }
    );
  }

  const stagingRoot = path.resolve(getStagingRootDir(homeDir));
  if (!fs.existsSync(stagingRoot)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Staged file not found in local staging directory",
      { reasonCode: "STAGING_FILE_NOT_FOUND" }
    );
  }

  const realRoot = fs.realpathSync(stagingRoot);
  const candidatePath = path.resolve(realRoot, trimmed);
  const lexicalRelative = path.relative(realRoot, candidatePath);
  if (!lexicalRelative || lexicalRelative.startsWith("..") || path.isAbsolute(lexicalRelative)) {
    throw new HansonError(
      "FORBIDDEN",
      "Staged file path escapes HANSONHUB_HOME/staging/",
      { reasonCode: "STAGING_PATH_ESCAPE" }
    );
  }

  if (!fs.existsSync(candidatePath)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Staged file not found in local staging directory",
      { reasonCode: "STAGING_FILE_NOT_FOUND" }
    );
  }

  const realTarget = fs.realpathSync(candidatePath);
  const realRelative = path.relative(realRoot, realTarget);
  if (!realRelative || realRelative.startsWith("..") || path.isAbsolute(realRelative)) {
    throw new HansonError(
      "FORBIDDEN",
      "Staged file symlink escapes HANSONHUB_HOME/staging/",
      { reasonCode: "STAGING_PATH_ESCAPE" }
    );
  }

  const baseName = path.basename(realTarget);
  if (
    baseName === PROVENANCE_MANIFEST_FILENAME ||
    MANIFEST_TMP_RE.test(baseName) ||
    (baseName.startsWith(".capture-") && baseName.endsWith(".part"))
  ) {
    throw new HansonError(
      "FORBIDDEN",
      "Internal staging metadata and incomplete partial files cannot be uploaded or read",
      { reasonCode: "STAGING_PATH_ESCAPE" },
    );
  }

  const stat = fs.statSync(realTarget);
  if (!stat.isFile()) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Staged upload target must be a regular file",
      { reasonCode: "INVALID_STAGING_PATH" }
    );
  }

  const normalizedRel = realRelative.replace(/\\/g, "/");
  if (authScope?.profileId || authScope?.clientId || authScope?.canUseSourceOrigin) {
    const parentDir = path.dirname(realTarget);
    const manifestRes = readProvenanceManifestStrict(parentDir);
    if (!manifestRes.ok) {
      throw new HansonError(
        "FORBIDDEN",
        "Staged file provenance metadata is unreadable",
        { reasonCode: "STAGING_PROVENANCE_INVALID" },
      );
    }
    const hasMeta = Object.prototype.hasOwnProperty.call(manifestRes.entries, baseName);
    const meta = hasMeta ? manifestRes.entries[baseName] : undefined;
    const relSegments = normalizedRel.split("/");
    const topDirSegment = relSegments.length >= 2 ? relSegments[0] : null;

    if (authScope.profileId && topDirSegment && topDirSegment !== authScope.profileId) {
      // Never permit cross-profile uploads, even if the foreign profile's provenance manifest is missing.
      throw new HansonError(
        "FORBIDDEN",
        "Staged file belongs to another browser profile",
        { reasonCode: "STAGING_PROFILE_MISMATCH" },
      );
    }

    if (meta) {
      if (meta.status === "pending") {
        throw new HansonError(
          "FORBIDDEN",
          "Captured staged file publication is pending reconciliation",
          { reasonCode: "STAGING_PROVENANCE_MISSING" },
        );
      }
      if (isProvenanceExpired(baseName, meta)) {
        throw new HansonError(
          "FORBIDDEN",
          "Captured staged file has expired and is no longer available",
          { reasonCode: "STAGING_FILE_EXPIRED" },
        );
      }
      // Managed browser capture: strictly enforce client ownership and live source authorization.
      if (authScope.clientId && meta.clientId !== authScope.clientId) {
        throw new HansonError(
          "FORBIDDEN",
          "Captured staged file is not owned by this MCP client",
          { reasonCode: "STAGING_CLIENT_MISMATCH" },
        );
      }
      if (authScope.canUseSourceOrigin && (!meta.origin || !authScope.canUseSourceOrigin(meta.origin))) {
        throw new HansonError(
          "ORIGIN_NOT_ALLOWED",
          "Current policy no longer authorizes using files captured from this source origin",
          { reasonCode: "STAGING_ORIGIN_DENIED" },
        );
      }
      verifyStagedScreenshot({ absolutePath: realTarget, stagingRelativePath: normalizedRel, bytes: stat.size }, meta);
    } else if (GENERATED_CAPTURE_FILENAME_RE.test(baseName) || (manifestRes.exists && topDirSegment)) {
      // Generated browser captures ALWAYS require verified provenance even if the manifest is missing.
      // Managed profile directories with a manifest also fail closed for unlisted entries.
      throw new HansonError(
        "FORBIDDEN",
        "Staged file lacks verified ownership provenance in this profile directory",
        { reasonCode: "STAGING_PROVENANCE_MISSING" },
      );
    }
  }

  const boundedLimit = clampStagingLimit(maxBytes, DEFAULT_MAX_STAGING_FILE_BYTES);
  if (stat.size > boundedLimit) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Staged file exceeds maximum allowed upload size",
      { reasonCode: "STAGING_FILE_TOO_LARGE", bytes: stat.size, maxBytes: boundedLimit }
    );
  }

  return {
    absolutePath: realTarget,
    stagingRelativePath: normalizedRel,
    bytes: stat.size,
  };
}

/**
 * Sanitize a browser-suggested download filename into a safe single-segment basename.
 */
export function sanitizeDownloadFilename(suggestedFilename: string): string {
  const base = path.basename(suggestedFilename.replace(/\\/g, "/")).trim();
  const cleaned = base
    .replace(/[^a-zA-Z0-9._-]/g, "_")
    .replace(/^\.+/, "")
    .slice(0, MAX_DOWNLOAD_FILENAME_CHARS);
  return cleaned.length > 0 ? cleaned : "download.bin";
}

/**
 * Save a captured Playwright download strictly inside `HANSONHUB_HOME/staging/<profileId>/`,
 * enforce byte bounds and disk reserve, stream its SHA-256 digest, and return a compact receipt.
 */
export type CapturedDownload = Pick<
  Download,
  "suggestedFilename" | "createReadStream" | "cancel" | "delete"
> & {
  expectedBytes?: number;
  /** True when backed by CDP streaming (`Fetch.takeResponseBodyAsStream`), false for native Playwright fallback. */
  isStreamingCdp?: boolean;
  /** True when backed by a real native browser download whose temp file is written by Chromium before `createReadStream()`. */
  isNativeBrowserDownload?: boolean;
  /** Actual final HTTP(S) response URL for CDP-captured downloads. */
  sourceUrl?: string;
  /** Initiating page reference (used to verify cross-page/popup downloads). */
  sourcePage?: Page;
  /** URL of the initiating page when the download began. */
  sourcePageUrl?: string;
  /** Exact initiating frame URL resolved from CDP `Page.downloadWillBegin.frameId` (never falls back to page URL). */
  sourceFrameUrl?: string;
  /** Optional GUID-correlated progress subscription for native browser downloads before `createReadStream()` resolves. */
  subscribeProgress?: (
    listener: (progress: { receivedBytes: number; totalBytes: number | null }) => void,
  ) => () => void;
  /** Playwright Download.url() method on native browser downloads. */
  url?: () => string;
};

export interface DownloadProgressSnapshot {
  bytesTransferred: number;
  totalBytes: number | null;
}

interface StagingOptions {
  homeDir: string;
  profileId: string;
  signal?: AbortSignal;
  stillAuthorized?: () => boolean;
  maxBytes?: number | null;
  diskReserveBytes?: number;
  retentionMs?: number;
  onProgress?: (progress: DownloadProgressSnapshot) => void;
  clientId?: string;
  origin?: string;
}

type CaptureOptions = StagingOptions & { download: CapturedDownload };
type ScreenshotStagingOptions = StagingOptions & {
  clientId: string;
  origin: string;
  buffer: Buffer;
  screenshot: ScreenshotEvidenceMetadata;
  capturedAt: string;
};

export async function saveCapturedDownload(params: CaptureOptions): Promise<DownloadReceipt> {
  // Also release browser resources when staging validation fails before the stream opens.
  const cancel = () => { void params.download.cancel().catch(() => {}); };
  params.signal?.addEventListener("abort", cancel, { once: true });
  try {
    return (await stageCapture(params)).receipt;
  } catch (error) {
    cancel();
    throw error;
  } finally {
    params.signal?.removeEventListener("abort", cancel);
    await params.download.delete().catch(() => {});
  }
}

export async function saveStagedScreenshot(params: ScreenshotStagingOptions): Promise<StagedScreenshotReceipt> {
  const maxBytes = Math.min(DEFAULT_MAX_STAGING_FILE_BYTES, params.maxBytes ?? DEFAULT_MAX_STAGING_FILE_BYTES);
  if (params.buffer.length > maxBytes) {
    throw new HansonError("VALIDATION_ERROR", "Screenshot exceeds staging size limit", {
      reasonCode: "STAGING_FILE_TOO_LARGE", maxBytes, byteLength: params.buffer.length,
    });
  }
  const { receipt, expiresAt } = await stageCapture({ ...params, maxBytes });
  return {
    ...params.screenshot,
    stagingPath: receipt.stagingRelativePath,
    origin: params.origin,
    byteLength: receipt.bytes,
    sha256: receipt.sha256,
    capturedAt: params.capturedAt,
    expiresAt,
  };
}

async function stageCapture(params: CaptureOptions | ScreenshotStagingOptions): Promise<{
  receipt: DownloadReceipt;
  expiresAt: string;
}> {
  const { homeDir, profileId } = params;
  const download = "download" in params ? params.download : null;
  const evidence = "buffer" in params ? params : null;
  const maxBytes = clampStagingLimit(params.maxBytes, DEFAULT_MAX_STAGING_FILE_BYTES);
  const reserveBytes = resolveDiskReserveBytes(params.diskReserveBytes);
  const retentionMs = Math.max(60_000, Math.floor(params.retentionMs ?? DEFAULT_STAGING_RETENTION_MS));

  const profileStagingDir = path.resolve(getProfileStagingDir(profileId, homeDir));
  fs.mkdirSync(profileStagingDir, { recursive: true, mode: 0o700 });
  const realProfileDir = fs.realpathSync(profileStagingDir);
  const realStagingRoot = fs.realpathSync(path.resolve(getStagingRootDir(homeDir)));

  if (realProfileDir !== path.join(realStagingRoot, profileId)) {
    throw new HansonError("FORBIDDEN", "Profile staging directory is redirected", {
      reasonCode: "STAGING_PATH_ESCAPE",
    });
  }

  // Opportunistically reclaim expired managed captures before checking disk space.
  pruneExpiredStagedFiles(homeDir, profileId);

  const declaredTotal = evidence?.buffer.length ?? (
    typeof download?.expectedBytes === "number" &&
    Number.isSafeInteger(download.expectedBytes) &&
    download.expectedBytes > 0
      ? download.expectedBytes
      : null);

  if (declaredTotal !== null && declaredTotal > maxBytes) {
    throw new HansonError("VALIDATION_ERROR", "Captured download exceeds maximum allowed size", {
      reasonCode: "DOWNLOAD_TOO_LARGE",
      bytes: declaredTotal,
      maxBytes,
    });
  }

  const reservationToken = crypto.randomUUID();
  const initialReservation = declaredTotal ?? DISK_RESERVE_RECHECK_BYTES;
  assertSufficientDiskSpace(realProfileDir, initialReservation, reserveBytes);
  activeDiskReservations.set(reservationToken, initialReservation);

  const safeFilename = evidence
    ? `hh-evidence-${crypto.randomUUID()}.${evidence.screenshot.mimeType === "image/png" ? "png" : "jpg"}`
    : sanitizeDownloadFilename(download?.suggestedFilename() || "download.bin");
  const stamp = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const storedName = `${stamp}-${safeFilename}`;
  const targetPath = path.resolve(realProfileDir, storedName);

  const relativeToProfile = path.relative(realProfileDir, targetPath);
  if (!relativeToProfile || relativeToProfile.startsWith("..") || path.isAbsolute(relativeToProfile)) {
    activeDiskReservations.delete(reservationToken);
    throw new HansonError("FORBIDDEN", "Download target escapes profile staging directory", {
      reasonCode: "STAGING_PATH_ESCAPE",
    });
  }

  // Publish only a complete file. Track tempPath in activePartPaths so cleanup never unlinks it.
  const tempPath = path.join(realProfileDir, `.capture-${crypto.randomUUID()}.part`);
  activePartPaths.add(tempPath);
  const hash = crypto.createHash("sha256");
  let bytes = 0;
  let published = false;
  try {
    params.signal?.throwIfAborted();
    if (params.stillAuthorized && !params.stillAuthorized()) {
      throw new HansonError("FEATURE_DISABLED", "Download authorization revoked");
    }
    let nativeBytesObserved = 0;
    const openReadStream = async () => {
      if (!download) return Readable.from([evidence!.buffer]);
      if (download.isStreamingCdp) {
        return await download.createReadStream();
      }
      // Fail closed for real native Chromium downloads when per-GUID progress telemetry is unavailable:
      // without it, Chromium can write past maxBytes or diskReserveBytes before createReadStream() resolves.
      if (download.isNativeBrowserDownload && !download.subscribeProgress) {
        throw new HansonError(
          "BROWSER_UNAVAILABLE",
          "Cannot enforce native download size and disk reserve limits without browser download telemetry",
          { reasonCode: "DOWNLOAD_TELEMETRY_UNAVAILABLE" },
        );
      }
      // Native Playwright downloads write to Chromium's temp directory before createReadStream() resolves.
      // Actively enforce maxBytes, disk reserve (on both staging & tmpdir), and live authorization
      // while Chromium downloads so neither limit can be breached before staging starts.
      const dirsToGuard = [realProfileDir];
      try {
        const tmpReal = fs.realpathSync(os.tmpdir());
        if (tmpReal !== realProfileDir) {
          dirsToGuard.push(tmpReal);
        }
      } catch {
        // Ignore if os.tmpdir() cannot be resolved; realProfileDir is always checked.
      }
      const checkReserveOnAll = (additionalBytes: number) => {
        if (reserveBytes <= 0) return;
        for (const dir of dirsToGuard) {
          assertSufficientDiskSpace(dir, additionalBytes, reserveBytes, {
            excludeReservationToken: reservationToken,
          });
        }
      };
      checkReserveOnAll(declaredTotal ?? DISK_RESERVE_RECHECK_BYTES);

      let rejectMonitor!: (err: unknown) => void;
      let settled = false;
      const failMonitor = (err: unknown) => {
        if (settled) return;
        settled = true;
        void Promise.resolve(download.cancel()).catch(() => {});
        rejectMonitor(err);
      };
      const monitorPromise = new Promise<never>((_resolve, reject) => {
        rejectMonitor = reject;
      });
      void monitorPromise.catch(() => {});

      const unsubscribeProgress = download.subscribeProgress?.((prog) => {
        if (settled) return;
        const reportedTotal =
          prog.totalBytes !== null && Number.isSafeInteger(prog.totalBytes) && prog.totalBytes > 0
            ? prog.totalBytes
            : declaredTotal;
        const observedBytes = Math.max(0, Math.floor(prog.receivedBytes));
        nativeBytesObserved = Math.max(nativeBytesObserved, observedBytes);
        if (observedBytes > maxBytes || (reportedTotal !== null && reportedTotal > maxBytes)) {
          failMonitor(
            new HansonError("VALIDATION_ERROR", "Captured download exceeds maximum allowed size", {
              reasonCode: "DOWNLOAD_TOO_LARGE",
              bytes: Math.max(observedBytes, reportedTotal ?? 0),
              maxBytes,
              ...(reportedTotal === null ? { unknownTotal: true } : {}),
            }),
          );
          return;
        }
        try {
          const remaining =
            reportedTotal !== null && reportedTotal > observedBytes
              ? reportedTotal - observedBytes
              : DISK_RESERVE_RECHECK_BYTES;
          // Reserve space for both remaining native download bytes and subsequent staging copy.
          const needed = Math.max(remaining, observedBytes);
          checkReserveOnAll(needed);
          activeDiskReservations.set(reservationToken, needed);
        } catch (err) {
          failMonitor(err);
          return;
        }
        params.onProgress?.({ bytesTransferred: observedBytes, totalBytes: reportedTotal });
      });

      const pollTimer = setInterval(() => {
        if (settled) return;
        if (params.signal?.aborted || (params.stillAuthorized && !params.stillAuthorized())) {
          failMonitor(new HansonError("FEATURE_DISABLED", "Download authorization revoked"));
          return;
        }
        try {
          checkReserveOnAll(DISK_RESERVE_RECHECK_BYTES);
        } catch (err) {
          failMonitor(err);
        }
      }, 150);
      pollTimer.unref?.();

      const streamPromise = Promise.resolve().then(() => download.createReadStream());
      void streamPromise.catch(() => {});
      try {
        return await Promise.race([streamPromise, monitorPromise]);
      } finally {
        settled = true;
        clearInterval(pollTimer);
        unsubscribeProgress?.();
      }
    };

    const stream = await openReadStream();
    const file = await fs.promises.open(tempPath, "wx", 0o600);
    try {
      for await (const data of stream) {
        params.signal?.throwIfAborted();
        if (params.stillAuthorized && !params.stillAuthorized()) {
          throw new HansonError("FEATURE_DISABLED", "Download authorization revoked");
        }
        const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
        const nextBytes = bytes + chunk.byteLength;
        if (nextBytes > maxBytes) {
          throw new HansonError("VALIDATION_ERROR", "Captured download exceeds maximum allowed size", {
            reasonCode: "DOWNLOAD_TOO_LARGE",
            bytes: nextBytes,
            maxBytes,
            ...(declaredTotal === null ? { unknownTotal: true } : {}),
          });
        }
        // Check disk reserve BEFORE writing every chunk so unknown-length downloads can never
        // breach the configured disk reserve by even a single chunk.
        if (reserveBytes > 0) {
          const prospectiveNeed =
            declaredTotal !== null
              ? Math.max(chunk.byteLength, declaredTotal - bytes)
              : chunk.byteLength;
          assertSufficientDiskSpace(realProfileDir, prospectiveNeed, reserveBytes, {
            excludeReservationToken: reservationToken,
          });
          activeDiskReservations.set(reservationToken, prospectiveNeed);
        }
        bytes = nextBytes;
        hash.update(chunk);
        // Sequential streaming write on the open descriptor (constant RAM even for 1 GiB+ files).
        let offset = 0;
        while (offset < chunk.byteLength) {
          const { bytesWritten } = await file.write(chunk, offset, chunk.byteLength - offset);
          if (bytesWritten <= 0) {
            throw new HansonError("INTERNAL_ERROR", "Short write while staging download");
          }
          offset += bytesWritten;
        }
        params.onProgress?.({ bytesTransferred: bytes, totalBytes: declaredTotal });
      }
    } finally {
      await file.close();
    }
    if (bytes < nativeBytesObserved) {
      throw new HansonError("BROWSER_UNAVAILABLE", "Browser download stream ended before all received bytes were staged", {
        reasonCode: "DOWNLOAD_INCOMPLETE", bytes, receivedBytes: nativeBytesObserved,
      });
    }
    const expectedSha256 = hash.digest("hex");

    params.signal?.throwIfAborted();
    if (params.stillAuthorized && !params.stillAuthorized()) {
      throw new HansonError("FORBIDDEN", "Download authorization revoked");
    }
    const capturedAtMs = Date.now();
    const provenancePayload: StagedFileProvenance = {
      clientId: params.clientId,
      origin: params.origin,
      managed: true,
      capturedAt: evidence?.capturedAt ?? new Date(capturedAtMs).toISOString(),
      expiresAt: new Date(capturedAtMs + retentionMs).toISOString(),
      sizeBytes: bytes,
      sha256: expectedSha256,
      ...(evidence ? { screenshot: evidence.screenshot } : {}),
    };
    // HH-56: Write recoverable "pending" provenance BEFORE renaming into the final path so a crash
    // across the rename boundary never orphans a finalized file without ownership metadata.
    recordFileProvenance(realProfileDir, storedName, { ...provenancePayload, status: "pending" });
    fs.renameSync(tempPath, targetPath);
    published = true;
    recordFileProvenance(realProfileDir, storedName, { ...provenancePayload, status: "published" });
    return {
      receipt: {
        filename: safeFilename,
        bytes,
        sha256: expectedSha256,
        stagingRelativePath: path.relative(realStagingRoot, targetPath).replace(/\\/g, "/"),
      },
      expiresAt: provenancePayload.expiresAt!,
    };
  } catch (err) {
    fs.rmSync(published ? targetPath : tempPath, { force: true });
    removeFileProvenanceEntry(realProfileDir, storedName);
    throw err;
  } finally {
    activePartPaths.delete(tempPath);
    activeDiskReservations.delete(reservationToken);
  }
}

/**
 * Read-only listing of regular files inside `HANSONHUB_HOME/staging/<profileId>/` newest-first
 * without following symlinks or deleting files on disk.
 */
export function listProfileStagedFiles(
  homeDir: string,
  profileId: string,
  clientId?: string,
  canReadOrigin?: (origin: string) => boolean,
): StagedFileEntry[] {
  const stagingRoot = path.resolve(getStagingRootDir(homeDir));
  const profileDir = path.resolve(getProfileStagingDir(profileId, homeDir));
  if (!fs.existsSync(stagingRoot) || !fs.existsSync(profileDir)) {
    return [];
  }

  const realRoot = fs.realpathSync(stagingRoot);
  const realProfileDir = fs.realpathSync(profileDir);
  if (realProfileDir !== path.join(realRoot, profileId)) {
    throw new HansonError("FORBIDDEN", "Profile staging directory is redirected", {
      reasonCode: "STAGING_PATH_ESCAPE",
    });
  }

  const manifestRes = reconcilePendingProvenance(
    realProfileDir,
    readProvenanceManifestStrict(realProfileDir),
  );
  if (!manifestRes.ok) {
    return [];
  }
  const provenance = manifestRes.entries;
  const entries: StagedFileEntry[] = [];
  for (const dirent of fs.readdirSync(realProfileDir, { withFileTypes: true })) {
    if (
      dirent.name === PROVENANCE_MANIFEST_FILENAME ||
      MANIFEST_TMP_RE.test(dirent.name) ||
      dirent.name.startsWith(".capture-")
    ) {
      continue;
    }
    const meta = Object.prototype.hasOwnProperty.call(provenance, dirent.name)
      ? provenance[dirent.name]
      : undefined;
    if (meta?.status === "pending") {
      continue;
    }
    // Fail closed for MCP clients: require explicit matching client ownership and active origin authorization (HH-44).
    if (clientId && meta?.clientId !== clientId) {
      continue;
    }
    if (isProvenanceExpired(dirent.name, meta)) {
      continue;
    }
    if (canReadOrigin && (!meta?.origin || !canReadOrigin(meta.origin))) {
      continue;
    }
    const candidate = path.join(realProfileDir, dirent.name);
    let realTarget: string;
    try {
      realTarget = fs.realpathSync(candidate);
    } catch {
      continue;
    }
    const relToProfile = path.relative(realProfileDir, realTarget);
    if (!relToProfile || relToProfile.startsWith("..") || path.isAbsolute(relToProfile)) {
      continue;
    }
    let stat: fs.Stats;
    try {
      stat = fs.statSync(realTarget);
    } catch {
      continue;
    }
    if (!stat.isFile()) {
      continue;
    }
    entries.push({
      filename: dirent.name,
      stagingRelativePath: path.relative(realRoot, realTarget).replace(/\\/g, "/"),
      bytes: stat.size,
      modifiedAt: stat.mtime.toISOString(),
    });
  }

  entries.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  return entries.slice(0, MAX_LISTED_STAGED_FILES);
}

/**
 * Read a bounded byte slice from a staged file strictly inside `HANSONHUB_HOME/staging/<profileId>/`
 * so MCP clients can inspect small staged files without loading whole videos into memory.
 */
export function readProfileStagedFileChunk(params: {
  homeDir: string;
  profileId: string;
  stagingPath: string;
  clientId?: string;
  canReadOrigin?: (origin: string) => boolean;
  resolveMaxFileBytesForOrigin?: (origin: string) => number | null;
  offsetBytes?: number;
  maxBytes?: number;
  maxFileBytes?: number | null;
}): StagedFileChunk {
  const { homeDir, profileId, stagingPath, clientId, canReadOrigin } = params;
  const normalizedInput = stagingPath.trim().replace(/\\/g, "/");
  // Allow either `<profileId>/<file>` or bare `<file>` relative to the profile's own staging folder.
  const candidateRelative = normalizedInput.startsWith(`${profileId}/`)
    ? normalizedInput
    : `${profileId}/${normalizedInput}`;

  const resolved = resolveStagedUploadFile(
    homeDir,
    candidateRelative,
    MAX_CONFIGURABLE_STAGING_FILE_BYTES,
  );
  const expectedPrefix = `${profileId}/`;
  if (!resolved.stagingRelativePath.startsWith(expectedPrefix)) {
    throw new HansonError(
      "FORBIDDEN",
      "Staged file does not belong to the requested profile staging directory",
      { reasonCode: "STAGING_PROFILE_MISMATCH" }
    );
  }
  const baseName = path.basename(resolved.stagingRelativePath);
  let effectiveMaxFileBytes = clampStagingLimit(params.maxFileBytes, MAX_CONFIGURABLE_STAGING_FILE_BYTES);
  const manifestRes = readProvenanceManifestStrict(path.dirname(resolved.absolutePath));
  if (!manifestRes.ok) {
    throw new HansonError(
      "FORBIDDEN",
      "Staged file provenance metadata is unreadable",
      { reasonCode: "STAGING_PROVENANCE_INVALID" },
    );
  }
  const meta = Object.prototype.hasOwnProperty.call(manifestRes.entries, baseName)
    ? manifestRes.entries[baseName]
    : undefined;
  if (isProvenanceExpired(baseName, meta)) {
    throw new HansonError(
      "FORBIDDEN",
      "Captured staged file has expired and is no longer available",
      { reasonCode: "STAGING_FILE_EXPIRED" },
    );
  }
  if (clientId || canReadOrigin || params.resolveMaxFileBytesForOrigin) {
    if (clientId && meta?.clientId !== clientId) {
      throw new HansonError(
        "FORBIDDEN",
        "Staged file is not owned by this MCP client",
        { reasonCode: "STAGING_CLIENT_MISMATCH" }
      );
    }
    if (canReadOrigin && (!meta?.origin || !canReadOrigin(meta.origin))) {
      throw new HansonError(
        "ORIGIN_NOT_ALLOWED",
        "Current site policy does not allow reading files captured from this origin",
        { reasonCode: "STAGING_ORIGIN_DENIED" }
      );
    }
    // Use the capture origin's resolved allowance directly so site-specific larger/unlimited allowances
    // can legitimately override smaller profile defaults (per Global -> Device -> Profile -> Site inheritance).
    if (meta?.origin && params.resolveMaxFileBytesForOrigin) {
      effectiveMaxFileBytes = clampStagingLimit(
        params.resolveMaxFileBytesForOrigin(meta.origin),
        MAX_CONFIGURABLE_STAGING_FILE_BYTES,
      );
    }
  }

  if (resolved.bytes > effectiveMaxFileBytes) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Staged file exceeds maximum allowed file size for this scope",
      { reasonCode: "STAGING_FILE_TOO_LARGE", bytes: resolved.bytes, maxBytes: effectiveMaxFileBytes },
    );
  }

  if (meta?.screenshot || SCREENSHOT_STAGING_FILENAME_RE.test(baseName)) {
    throw new HansonError("FORBIDDEN", "Staged screenshots are available as evidence receipts", {
      reasonCode: "STAGING_EVIDENCE_RECEIPT_ONLY",
    });
  }

  const totalBytes = resolved.bytes;
  const offsetBytes = Math.max(0, Math.floor(params.offsetBytes ?? 0));
  if (offsetBytes > totalBytes) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "offsetBytes exceeds staged file length",
      { reasonCode: "INVALID_OFFSET", offsetBytes, totalBytes }
    );
  }

  const maxBytes = Math.max(
    1,
    Math.min(MAX_STAGED_CHUNK_BYTES, Math.floor(params.maxBytes ?? MAX_STAGED_CHUNK_BYTES))
  );
  const toRead = Math.max(0, Math.min(maxBytes, totalBytes - offsetBytes));
  const buffer = Buffer.alloc(toRead);

  if (toRead > 0) {
    const fd = fs.openSync(resolved.absolutePath, "r");
    try {
      let bytesReadTotal = 0;
      while (bytesReadTotal < toRead) {
        const readNow = fs.readSync(
          fd,
          buffer,
          bytesReadTotal,
          toRead - bytesReadTotal,
          offsetBytes + bytesReadTotal
        );
        if (readNow <= 0) {
          break;
        }
        bytesReadTotal += readNow;
      }
    } finally {
      fs.closeSync(fd);
    }
  }

  const nextOffset = offsetBytes + toRead;
  const hasMore = nextOffset < totalBytes;
  const filename = path.basename(resolved.stagingRelativePath);

  return {
    filename,
    stagingRelativePath: resolved.stagingRelativePath,
    mimeType: guessMimeTypeFromFilename(filename),
    totalBytes,
    offsetBytes,
    chunkBytes: toRead,
    hasMore,
    nextOffsetBytes: hasMore ? nextOffset : null,
    base64: buffer.toString("base64"),
  };
}

/**
 * Async chunk read variant using `fs.promises.open` + `handle.read` and cached manifest
 * reads so repeated MCP `read_staged_file` calls never block the event loop or re-parse JSON.
 */
export async function readProfileStagedFileChunkAsync(params: {
  homeDir: string;
  profileId: string;
  stagingPath: string;
  clientId?: string;
  canReadOrigin?: (origin: string) => boolean;
  canReadScreenshotOrigin?: (origin: string) => boolean;
  resolveMaxFileBytesForOrigin?: (origin: string) => number | null;
  offsetBytes?: number;
  maxBytes?: number;
  maxFileBytes?: number | null;
}): Promise<StagedFileReadResult> {
  const { homeDir, profileId, stagingPath, clientId, canReadOrigin } = params;
  const normalizedInput = stagingPath.trim().replace(/\\/g, "/");
  const candidateRelative = normalizedInput.startsWith(`${profileId}/`)
    ? normalizedInput
    : `${profileId}/${normalizedInput}`;

  const resolved = resolveStagedUploadFile(
    homeDir,
    candidateRelative,
    MAX_CONFIGURABLE_STAGING_FILE_BYTES,
  );
  const expectedPrefix = `${profileId}/`;
  if (!resolved.stagingRelativePath.startsWith(expectedPrefix)) {
    throw new HansonError(
      "FORBIDDEN",
      "Staged file does not belong to the requested profile staging directory",
      { reasonCode: "STAGING_PROFILE_MISMATCH" },
    );
  }
  const baseName = path.basename(resolved.stagingRelativePath);
  let effectiveMaxFileBytes = clampStagingLimit(params.maxFileBytes, MAX_CONFIGURABLE_STAGING_FILE_BYTES);
  const manifestRes = reconcilePendingProvenance(
    path.dirname(resolved.absolutePath),
    readProvenanceManifestStrict(path.dirname(resolved.absolutePath)),
  );
  if (!manifestRes.ok) {
    throw new HansonError(
      "FORBIDDEN",
      "Staged file provenance metadata is unreadable",
      { reasonCode: "STAGING_PROVENANCE_INVALID" },
    );
  }
  const meta = Object.prototype.hasOwnProperty.call(manifestRes.entries, baseName)
    ? manifestRes.entries[baseName]
    : undefined;
  if (meta?.status === "pending") {
    throw new HansonError(
      "FORBIDDEN",
      "Captured staged file publication is pending reconciliation",
      { reasonCode: "STAGING_PROVENANCE_MISSING" },
    );
  }
  if (isProvenanceExpired(baseName, meta)) {
    throw new HansonError(
      "FORBIDDEN",
      "Captured staged file has expired and is no longer available",
      { reasonCode: "STAGING_FILE_EXPIRED" },
    );
  }
  if (clientId || canReadOrigin || params.resolveMaxFileBytesForOrigin) {
    if (clientId && meta?.clientId !== clientId) {
      throw new HansonError(
        "FORBIDDEN",
        "Staged file is not owned by this MCP client",
        { reasonCode: "STAGING_CLIENT_MISMATCH" },
      );
    }
    if (canReadOrigin && (!meta?.origin || !canReadOrigin(meta.origin))) {
      throw new HansonError(
        "ORIGIN_NOT_ALLOWED",
        "Current site policy does not allow reading files captured from this origin",
        { reasonCode: "STAGING_ORIGIN_DENIED" },
      );
    }
    if (meta?.origin && params.resolveMaxFileBytesForOrigin) {
      effectiveMaxFileBytes = clampStagingLimit(
        params.resolveMaxFileBytesForOrigin(meta.origin),
        MAX_CONFIGURABLE_STAGING_FILE_BYTES,
      );
    }
  }

  if (resolved.bytes > effectiveMaxFileBytes) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Staged file exceeds maximum allowed file size for this scope",
      { reasonCode: "STAGING_FILE_TOO_LARGE", bytes: resolved.bytes, maxBytes: effectiveMaxFileBytes },
    );
  }

  if (meta?.screenshot || SCREENSHOT_STAGING_FILENAME_RE.test(baseName)) {
    if (!clientId || !meta?.origin || !params.canReadScreenshotOrigin?.(meta.origin)) {
      throw new HansonError("FORBIDDEN", "Current policy does not allow retrieving this screenshot receipt", {
        reasonCode: "STAGING_ORIGIN_DENIED",
      });
    }
    const evidence = verifyStagedScreenshot(resolved, meta);
    if (evidence) return { evidence };
  }

  const totalBytes = resolved.bytes;
  const offsetBytes = Math.max(0, Math.floor(params.offsetBytes ?? 0));
  if (offsetBytes > totalBytes) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "offsetBytes exceeds staged file length",
      { reasonCode: "INVALID_OFFSET", offsetBytes, totalBytes },
    );
  }

  const maxBytes = Math.max(
    1,
    Math.min(MAX_STAGED_CHUNK_BYTES, Math.floor(params.maxBytes ?? MAX_STAGED_CHUNK_BYTES)),
  );
  const toRead = Math.max(0, Math.min(maxBytes, totalBytes - offsetBytes));
  const buffer = Buffer.alloc(toRead);

  if (toRead > 0) {
    const handle = await fs.promises.open(resolved.absolutePath, "r");
    try {
      let bytesReadTotal = 0;
      while (bytesReadTotal < toRead) {
        const { bytesRead } = await handle.read(
          buffer,
          bytesReadTotal,
          toRead - bytesReadTotal,
          offsetBytes + bytesReadTotal,
        );
        if (bytesRead <= 0) {
          break;
        }
        bytesReadTotal += bytesRead;
      }
    } finally {
      await handle.close();
    }
  }

  const nextOffset = offsetBytes + toRead;
  const hasMore = nextOffset < totalBytes;
  const filename = path.basename(resolved.stagingRelativePath);

  return {
    filename,
    stagingRelativePath: resolved.stagingRelativePath,
    mimeType: guessMimeTypeFromFilename(filename),
    totalBytes,
    offsetBytes,
    chunkBytes: toRead,
    hasMore,
    nextOffsetBytes: hasMore ? nextOffset : null,
    base64: buffer.toString("base64"),
  };
}

/**
 * Explicitly remove one managed staged capture owned by `(profileId, clientId)` after
 * verified destination upload/delivery so multi-hundred-GB folder migrations stream cleanly
 * on smaller local SSDs without waiting for the 24h TTL.
 *
 * Guarantees:
 * - Never deletes manually staged operator files (`meta.managed !== true`).
 * - Never deletes another client's or another profile's captures.
 * - Never deletes symlinks, `.part` files, or `.hansonhub-provenance.json`.
 */
export function removeOwnedStagedFile(params: {
  homeDir: string;
  profileId: string;
  clientId: string;
  stagingPath: string;
  canUseSourceOrigin?: (origin: string) => boolean;
}): { removed: boolean; stagingRelativePath: string; freedBytes: number } {
  const { homeDir, profileId, clientId, stagingPath, canUseSourceOrigin } = params;
  const normalizedInput = stagingPath.trim().replace(/\\/g, "/");
  const candidateRelative = normalizedInput.startsWith(`${profileId}/`)
    ? normalizedInput
    : `${profileId}/${normalizedInput}`;

  const resolved = resolveStagedUploadFile(
    homeDir,
    candidateRelative,
    MAX_CONFIGURABLE_STAGING_FILE_BYTES,
    { profileId, clientId, canUseSourceOrigin },
  );
  const parentDir = path.dirname(resolved.absolutePath);
  const baseName = path.basename(resolved.absolutePath);
  const manifestRes = readProvenanceManifestStrict(parentDir);
  if (!manifestRes.ok) {
    throw new HansonError("FORBIDDEN", "Staged file provenance metadata is unreadable", {
      reasonCode: "STAGING_PROVENANCE_INVALID",
    });
  }
  const meta = Object.prototype.hasOwnProperty.call(manifestRes.entries, baseName)
    ? manifestRes.entries[baseName]
    : undefined;
  if (!meta || meta.managed !== true || meta.clientId !== clientId) {
    throw new HansonError(
      "FORBIDDEN",
      "Only managed captures owned by this client can be cleaned up via cleanup_staged_file",
      { reasonCode: "STAGING_CLIENT_MISMATCH" },
    );
  }
  if (fs.lstatSync(resolved.absolutePath).isSymbolicLink()) {
    throw new HansonError("FORBIDDEN", "Symlinks cannot be deleted via cleanup_staged_file", {
      reasonCode: "STAGING_PATH_ESCAPE",
    });
  }

  fs.rmSync(resolved.absolutePath, { force: true });
  const nextManifest = cloneProvenanceEntries(manifestRes.entries);
  delete nextManifest[baseName];
  try {
    writeProvenanceManifest(parentDir, nextManifest);
  } catch {
    // Non-fatal if manifest rewrite fails after unlink.
  }

  return {
    removed: true,
    stagingRelativePath: resolved.stagingRelativePath,
    freedBytes: resolved.bytes,
  };
}
