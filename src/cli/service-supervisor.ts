import { nextServiceProgram } from "./service-release";
import { version } from "../../package.json";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { windowsServiceStopPath } from "./service";
import { rotateDaemonLogIfNeeded } from "../server/daemon-log";

const WINDOW_MS = 60_000;
const MAX_RESTARTS = 5;
const MAX_DELAY_MS = 10_000;

interface RestartLoopOptions {
  runChild(): Promise<number>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  report?: (line: string) => void;
  shouldStop?: () => boolean;
}

/** A Windows Task Scheduler job owns one supervisor; it starts only one child at a time. */
export async function superviseServiceChild({
  runChild,
  now = () => performance.now(),
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  report = () => {},
  shouldStop = () => false,
}: RestartLoopOptions): Promise<number> {
  let failures: number[] = [];
  while (!shouldStop()) {
    const code = await runChild();
    if (code === 0 || shouldStop()) return 0; // An intentional daemon stop does not respawn.
    const at = now();
    failures = failures.filter((failedAt) => at - failedAt < WINDOW_MS);
    if (failures.length >= MAX_RESTARTS) {
      report(`Windows daemon recovery paused after ${MAX_RESTARTS} retries within 60 seconds (last exit ${code}).`);
      return code;
    }
    failures.push(at);
    const delay = Math.min(MAX_DELAY_MS, 1000 * 2 ** (failures.length - 1));
    report(`Windows daemon exited with ${code}; restarting in ${delay / 1000}s.`);
    await sleep(delay);
  }
  return 0;
}

/** Internal startup path for the Windows logon task, not a public CLI/API operation. */
export async function runWindowsService(port: number, homeDir: string): Promise<number> {
  const executable = process.execPath;
  const isRuntime = /^bun(?:\.exe)?$/i.test(path.basename(executable));
  const entry = isRuntime ? [process.argv[1]!] : [];
  const env = { ...process.env };
  delete env.HANSONHUB_SERVICE_COMMAND;

  const logPath = path.join(homeDir, "logs", "daemon.log");
  const report = (line: string) => {
    try {
      fs.appendFileSync(logPath, `[${new Date().toISOString()}] ${line}\n`, "utf8");
    } catch {
      // Recovery is independent of optional local logs.
    }
  };

  return superviseServiceChild({
    report,
    shouldStop: () => fs.existsSync(windowsServiceStopPath(homeDir, port)),
    runChild: () => new Promise<number>((resolve) => {
      let stderr: number | "ignore" = "ignore";
      try {
        fs.mkdirSync(path.dirname(logPath), { recursive: true, mode: 0o700 });
        rotateDaemonLogIfNeeded(homeDir);
        stderr = fs.openSync(logPath, "a", 0o600);
      } catch {
        // The daemon can still start if log storage is unavailable.
      }

      try {
        const release = nextServiceProgram(homeDir,version);
        const child = spawn(release ?? executable, [...(release ? [] : entry), "start", "--foreground", "--port", String(port)], {
          windowsHide: true,
          stdio: ["ignore", "ignore", stderr],
          env,
        });
        child.once("error", () => resolve(1));
        // close, not exit: no overlap with the outgoing child's inherited log handles.
        child.once("close", (code) => resolve(code ?? 1));
      } catch {
        resolve(1);
      } finally {
        if (typeof stderr === "number") fs.closeSync(stderr);
      }
    }),
  });
}
