import { createHash, randomUUID } from "node:crypto";
import { createReadStream, realpathSync } from "node:fs";
import { constants, copyFile, link, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { HansonError, isAbsoluteFilesystemPath } from "../../contracts";
import {
  assertSourceInsideStaging,
  assertTransferAuthorized,
  type DeliveryResult,
  type DestinationConfig,
  type StorageAdapter,
  type StorageDeliveryContext,
} from "./types";

const HARDLINK_FALLBACK_CODES = new Set([
  "ENOTSUP",
  "EPERM",
  "EXDEV",
  "EINVAL",
  "EOPNOTSUPP",
]);

/**
 * Delivers staged files into an operator-configured local or synced folder
 * (Google Drive, iCloud Drive, Dropbox, or local directory).
 * Proves a verified local handoff, never completion of an external cloud sync.
 */
export const localSyncedAdapter: StorageAdapter = {
  family: "local_synced",
  providers: ["drive", "icloud", "dropbox", "local"],
  verification: "local",
  description: "Verified atomic handoff into a local or synced directory (Drive, iCloud, Dropbox, Local).",

  validate(target: DestinationConfig): DestinationConfig {
    if (!target.folder || !isAbsoluteFilesystemPath(target.folder)) {
      throw new HansonError(
        "VALIDATION_ERROR",
        `Provider "${target.provider}" requires an absolute local folder path.`,
      );
    }
    return target;
  },

  async deliver(ctx: StorageDeliveryContext): Promise<DeliveryResult> {
    assertTransferAuthorized(ctx);
    const source = assertSourceInsideStaging(ctx.home, ctx.receipt.stagingRelativePath);
    const folder = realpathSync(ctx.target.folder!);
    const safeName = path.basename(ctx.deliveryName);
    if (!safeName || safeName !== ctx.deliveryName || safeName === "." || safeName === "..") {
      throw new HansonError("VALIDATION_ERROR", "Unsafe destination filename.");
    }
    const destinationPath = path.join(folder, safeName);
    if (path.dirname(destinationPath) !== folder) {
      throw new HansonError("FORBIDDEN", "Destination path escapes configured folder.");
    }

    const temp = path.join(folder, `.${randomUUID()}.partial`);
    try {
      await copyFile(source, temp, constants.COPYFILE_EXCL);
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(temp, { signal: ctx.signal })) {
        hash.update(chunk);
      }
      if (hash.digest("hex") !== ctx.receipt.sha256) {
        throw new Error("SHA-256 mismatch after local copy");
      }
      assertTransferAuthorized(ctx);
      try {
        await link(temp, destinationPath);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        // Virtual synced mounts (iCloud Drive / Google Drive FileProvider) often disallow hard links.
        if (code && HARDLINK_FALLBACK_CODES.has(code)) {
          await rename(temp, destinationPath);
        } else {
          throw err;
        }
      }
    } finally {
      await unlink(temp).catch(() => {});
    }

    return { provider: ctx.target.provider, name: safeName, verified: "local" };
  },
};
