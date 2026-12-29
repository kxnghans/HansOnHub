import fs from "node:fs";

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Escalate from SIGTERM to SIGKILL for test-spawned browser/daemon processes so a
 * wedged Chromium child can never survive a timed-out or aborted E2E run.
 */
export async function forceKillPid(
  pid: number | null | undefined,
  gracefulMs = 1_500,
): Promise<void> {
  if (!pid || pid <= 1 || !isPidAlive(pid)) return;
  const softDeadline = Date.now() + Math.min(gracefulMs, 1_500);
  while (Date.now() < softDeadline && isPidAlive(pid)) {
    await Bun.sleep(50);
  }
  if (!isPidAlive(pid)) return;
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    return;
  }
  const termDeadline = Date.now() + Math.max(500, gracefulMs);
  while (Date.now() < termDeadline && isPidAlive(pid)) {
    await Bun.sleep(50);
  }
  if (!isPidAlive(pid)) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Process exited between liveness probe and SIGKILL.
  }
  const killDeadline = Date.now() + 1_000;
  while (Date.now() < killDeadline && isPidAlive(pid)) {
    await Bun.sleep(50);
  }
}

/** Remove a temporary hh-* test directory with retries for brief OS file-lock release. */
export async function removeTempDirWithRetry(dir: string, attempts = 8): Promise<void> {
  for (let i = 0; i < attempts; i += 1) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch {
      if (i < attempts - 1) await Bun.sleep(100);
    }
  }
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // Best-effort final attempt.
  }
}
