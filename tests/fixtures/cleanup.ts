import fs from "node:fs";

/**
 * Retry transient Windows file-lock errors (`EBUSY`, `EPERM`, `ENOTEMPTY`) within a short bound
 * while removing a test home directory after Chromium and SQLite handles close (`HH-40`).
 */
export async function removeDirWithRetry(
  targetDir: string,
  maxAttempts = 12,
  delayMs = 250
): Promise<void> {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      fs.rmSync(targetDir, { recursive: true, force: true });
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      const isTransientLock = code === "EBUSY" || code === "EPERM" || code === "ENOTEMPTY";
      if (attempt === maxAttempts - 1 || !isTransientLock) {
        throw err;
      }
      await Bun.sleep(delayMs);
    }
  }
}
