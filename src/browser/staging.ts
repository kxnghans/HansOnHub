import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Download } from "playwright-core";
import {
  HansonError,
  getProfileStagingDir,
  getStagingRootDir,
  type DownloadReceipt,
} from "../contracts";

export const DEFAULT_MAX_STAGING_FILE_BYTES = 100 * 1024 * 1024;
// Sized so base64 + JSON-RPC MCP envelope stays comfortably under the 256 KiB Free Relay response cap (HH-44).
export const MAX_STAGED_CHUNK_BYTES = 160 * 1024;
const MAX_LISTED_STAGED_FILES = 100;
const MAX_DOWNLOAD_FILENAME_CHARS = 120;
const PROVENANCE_MANIFEST_FILENAME = ".hansonhub-provenance.json";

interface StagedFileProvenance {
  clientId?: string;
  origin?: string;
  capturedAt?: string;
}

function readProvenanceManifest(realProfileDir: string): Record<string, StagedFileProvenance> {
  const manifestPath = path.join(realProfileDir, PROVENANCE_MANIFEST_FILENAME);
  if (!fs.existsSync(manifestPath)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, StagedFileProvenance>)
      : {};
  } catch {
    return {};
  }
}

function recordFileProvenance(
  realProfileDir: string,
  filename: string,
  meta: StagedFileProvenance
): void {
  if (!meta.clientId && !meta.origin) return;
  const manifest = readProvenanceManifest(realProfileDir);
  manifest[filename] = {
    ...meta,
    capturedAt: meta.capturedAt ?? new Date().toISOString(),
  };
  // Prune only stale manifest entries whose files were removed from disk; never drop metadata for existing files (HH-44).
  for (const existingKey of Object.keys(manifest)) {
    if (existingKey !== filename && !fs.existsSync(path.join(realProfileDir, existingKey))) {
      delete manifest[existingKey];
    }
  }
  const manifestPath = path.join(realProfileDir, PROVENANCE_MANIFEST_FILENAME);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2), { mode: 0o600 });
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

/**
 * Resolve a user-supplied relative staging path strictly inside `HANSONHUB_HOME/staging/`.
 * Defeats `..` path traversal, absolute paths, NUL bytes, and symlink escapes via `realpathSync`.
 */
export function resolveStagedUploadFile(
  homeDir: string,
  rawRelativePath: string,
  maxBytes: number = DEFAULT_MAX_STAGING_FILE_BYTES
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

  const stat = fs.statSync(realTarget);
  if (!stat.isFile()) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Staged upload target must be a regular file",
      { reasonCode: "INVALID_STAGING_PATH" }
    );
  }

  const boundedLimit = Math.max(1, Math.min(DEFAULT_MAX_STAGING_FILE_BYTES, Math.floor(maxBytes)));
  if (stat.size > boundedLimit) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Staged file exceeds maximum allowed upload size",
      { reasonCode: "STAGING_FILE_TOO_LARGE", bytes: stat.size, maxBytes: boundedLimit }
    );
  }

  return {
    absolutePath: realTarget,
    stagingRelativePath: realRelative.replace(/\\/g, "/"),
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
 * enforce byte bounds, compute its SHA-256 digest, and return a compact secret-free receipt.
 */
export type CapturedDownload = Pick<Download, "suggestedFilename" | "createReadStream" | "cancel" | "delete">;

interface CaptureOptions {
  homeDir: string;
  profileId: string;
  download: CapturedDownload;
  signal?: AbortSignal;
  stillAuthorized?: () => boolean;
  maxBytes?: number;
  clientId?: string;
  origin?: string;
}

export async function saveCapturedDownload(params: CaptureOptions): Promise<DownloadReceipt> {
  // Also release browser resources when staging validation fails before the stream opens.
  const cancel = () => { void params.download.cancel().catch(() => {}); };
  params.signal?.addEventListener("abort", cancel, { once: true });
  try {
    return await stageDownload(params);
  } catch (error) {
    cancel();
    throw error;
  } finally {
    params.signal?.removeEventListener("abort", cancel);
    await params.download.delete().catch(() => {});
  }
}

async function stageDownload(params: CaptureOptions): Promise<DownloadReceipt> {
  const { homeDir, profileId, download } = params;
  const maxBytes = Math.max(
    1,
    Math.min(
      DEFAULT_MAX_STAGING_FILE_BYTES,
      Math.floor(params.maxBytes ?? DEFAULT_MAX_STAGING_FILE_BYTES)
    )
  );

  const profileStagingDir = path.resolve(getProfileStagingDir(profileId, homeDir));
  fs.mkdirSync(profileStagingDir, { recursive: true, mode: 0o700 });
  const realProfileDir = fs.realpathSync(profileStagingDir);
  const realStagingRoot = fs.realpathSync(path.resolve(getStagingRootDir(homeDir)));

  if (realProfileDir !== path.join(realStagingRoot, profileId)) {
    throw new HansonError("FORBIDDEN", "Profile staging directory is redirected", {
      reasonCode: "STAGING_PATH_ESCAPE",
    });
  }

  const safeFilename = sanitizeDownloadFilename(download.suggestedFilename() || "download.bin");
  const stamp = `${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
  const storedName = `${stamp}-${safeFilename}`;
  const targetPath = path.resolve(realProfileDir, storedName);

  const relativeToProfile = path.relative(realProfileDir, targetPath);
  if (!relativeToProfile || relativeToProfile.startsWith("..") || path.isAbsolute(relativeToProfile)) {
    throw new HansonError("FORBIDDEN", "Download target escapes profile staging directory", {
      reasonCode: "STAGING_PATH_ESCAPE",
    });
  }

  // Publish only a complete file. The temporary name has no client provenance.
  const tempPath = path.join(realProfileDir, `.capture-${crypto.randomUUID()}.part`);
  const hash = crypto.createHash("sha256");
  let bytes = 0;
  let published = false;
  try {
    params.signal?.throwIfAborted();
    const stream = await download.createReadStream();
    const file = await fs.promises.open(tempPath, "wx", 0o600);
    try {
      for await (const data of stream) {
        params.signal?.throwIfAborted();
        const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
        bytes += chunk.byteLength;
        if (bytes > maxBytes) {
          throw new HansonError("VALIDATION_ERROR", "Captured download exceeds maximum allowed size",
            { reasonCode: "DOWNLOAD_TOO_LARGE", bytes, maxBytes });
        }
        hash.update(chunk);
        await file.writeFile(chunk);
      }
    } finally {
      await file.close();
    }
    params.signal?.throwIfAborted();
    if (params.stillAuthorized && !params.stillAuthorized()) {
      throw new HansonError("FORBIDDEN", "Download authorization revoked");
    }
    fs.renameSync(tempPath, targetPath);
    published = true;
    recordFileProvenance(realProfileDir, storedName, { clientId: params.clientId, origin: params.origin });
    return {
      filename: safeFilename, bytes, sha256: hash.digest("hex"),
      stagingRelativePath: path.relative(realStagingRoot, targetPath).replace(/\\/g, "/"),
    };
  } catch (err) {
    fs.rmSync(published ? targetPath : tempPath, { force: true });
    throw err;
  }
}

/**
 * List regular files inside `HANSONHUB_HOME/staging/<profileId>/` newest-first without
 * following symlinks outside the profile staging directory.
 */
export function listProfileStagedFiles(
  homeDir: string,
  profileId: string,
  clientId?: string,
  canReadOrigin?: (origin: string) => boolean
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

  const provenance = readProvenanceManifest(realProfileDir);
  const entries: StagedFileEntry[] = [];
  for (const dirent of fs.readdirSync(realProfileDir, { withFileTypes: true })) {
    if (dirent.name === PROVENANCE_MANIFEST_FILENAME || dirent.name.startsWith(".capture-")) {
      continue;
    }
    const meta = provenance[dirent.name];
    // Fail closed for MCP clients: require explicit matching client ownership and active origin read authorization (HH-44).
    if (clientId && meta?.clientId !== clientId) {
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
 * so MCP clients can stream captured downloads to external APIs without loading whole videos into memory.
 */
export function readProfileStagedFileChunk(params: {
  homeDir: string;
  profileId: string;
  stagingPath: string;
  clientId?: string;
  canReadOrigin?: (origin: string) => boolean;
  offsetBytes?: number;
  maxBytes?: number;
}): StagedFileChunk {
  const { homeDir, profileId, stagingPath, clientId, canReadOrigin } = params;
  const normalizedInput = stagingPath.trim().replace(/\\/g, "/");
  // Allow either `<profileId>/<file>` or bare `<file>` relative to the profile's own staging folder.
  const candidateRelative = normalizedInput.startsWith(`${profileId}/`)
    ? normalizedInput
    : `${profileId}/${normalizedInput}`;

  const resolved = resolveStagedUploadFile(homeDir, candidateRelative, DEFAULT_MAX_STAGING_FILE_BYTES);
  const expectedPrefix = `${profileId}/`;
  if (!resolved.stagingRelativePath.startsWith(expectedPrefix)) {
    throw new HansonError(
      "FORBIDDEN",
      "Staged file does not belong to the requested profile staging directory",
      { reasonCode: "STAGING_PROFILE_MISMATCH" }
    );
  }
  const baseName = path.basename(resolved.stagingRelativePath);
  if (baseName === PROVENANCE_MANIFEST_FILENAME) {
    throw new HansonError("FORBIDDEN", "Internal staging metadata cannot be read directly", {
      reasonCode: "STAGING_PATH_ESCAPE",
    });
  }
  if (clientId || canReadOrigin) {
    const provenance = readProvenanceManifest(path.dirname(resolved.absolutePath));
    const meta = provenance[baseName];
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
