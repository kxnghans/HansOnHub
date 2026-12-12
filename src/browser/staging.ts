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
const MAX_DOWNLOAD_FILENAME_CHARS = 120;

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
 * Stream-hash a local file with SHA-256 without loading large media/PDF payloads into memory.
 */
async function sha256File(filePath: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const hash = crypto.createHash("sha256");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

/**
 * Save a captured Playwright download strictly inside `HANSONHUB_HOME/staging/<profileId>/`,
 * enforce byte bounds, compute its SHA-256 digest, and return a compact secret-free receipt.
 */
export async function saveCapturedDownload(params: {
  homeDir: string;
  profileId: string;
  download: Pick<Download, "suggestedFilename" | "saveAs">;
  maxBytes?: number;
}): Promise<DownloadReceipt> {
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

  await download.saveAs(targetPath);

  const stat = fs.statSync(targetPath);
  if (stat.size > maxBytes) {
    fs.rmSync(targetPath, { force: true });
    throw new HansonError(
      "VALIDATION_ERROR",
      "Captured download exceeds maximum allowed size",
      {
        reasonCode: "DOWNLOAD_TOO_LARGE",
        bytes: stat.size,
        maxBytes,
      }
    );
  }

  const sha256 = await sha256File(targetPath);
  const stagingRelativePath = path.relative(realStagingRoot, targetPath).replace(/\\/g, "/");

  return {
    filename: safeFilename,
    bytes: stat.size,
    sha256,
    stagingRelativePath,
  };
}
