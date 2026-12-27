import { Database } from "bun:sqlite";
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { getDaemonStatePath, HansonError } from "../contracts";
import { getDaemonLogPath } from "./daemon-log";

// A separate SQLite lock is kernel-owned, works across ports and releases on crash.
// Never hold a transaction on the application database while serving requests.
export function lockDaemonHome(home: string): () => void {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const lock = new Database(path.join(home, "daemon.lock"));
  try {
    lock.exec("PRAGMA busy_timeout=0; BEGIN EXCLUSIVE");
  } catch {
    lock.close();
    throw new HansonError("BROWSER_UNAVAILABLE", "Another daemon already owns this HansOnHub home.");
  }
  return () => lock.close();
}

const exec = promisify(execFile);
async function probe(command: string, ...args: string[]) {
  return (await exec(command, args, { timeout: 1500, maxBuffer: 65536, encoding: "utf8" })).stdout;
}

const DAEMON_COMMAND_RE =
  /(?:^|[\s/\\])(?:HansOnHub[/\\]dist[/\\]cli\.js|@hansonhub[/\\]cli[/\\]dist[/\\]cli\.js|hansonhub[/\\]dist[/\\]cli\.js|bin[/\\]hansonhub\.cjs|hansonhub(?:\.exe)?)\s+start\s+--foreground\s+--port\s+\d+(?:\s+--(?:relay-url|node-id)\s+\S+)*$/;

/**
 * Verify a process command line belongs to a HansOnHub foreground daemon across source checkouts,
 * installed npm CLIs (`@hansonhub/cli`, `bin/hansonhub.cjs`), and standalone release binaries.
 */
export function isHansOnHubDaemonCommand(command: string): boolean {
  return DAEMON_COMMAND_RE.test(command.trim());
}

/**
 * Fallback writer discovery on Linux when `lsof` is not installed: match `/proc/<pid>/fd/{1,2}`
 * against the exact `(dev, ino)` of `daemon.log` owned by the current UID.
 */
function findLogWritersViaProc(logStat: fs.Stats, uid: number | undefined): number[] {
  if (process.platform !== "linux" || uid === undefined) return [];
  const pids: number[] = [];
  let entries: string[];
  try {
    entries = fs.readdirSync("/proc");
  } catch {
    return pids;
  }
  for (const entry of entries) {
    if (!/^\d+$/.test(entry)) continue;
    const pid = Number(entry);
    if (pid <= 1 || pid === process.pid || pid === process.ppid) continue;
    try {
      const procStat = fs.statSync(`/proc/${entry}`);
      if (procStat.uid !== uid) continue;
      for (const fd of ["1", "2"]) {
        try {
          const fdStat = fs.statSync(`/proc/${entry}/fd/${fd}`);
          if (fdStat.dev === logStat.dev && fdStat.ino === logStat.ino) {
            pids.push(pid);
            break;
          }
        } catch {
          // Unreadable or closed fd; skip safely.
        }
      }
    } catch {
      // Process exited or belongs to another user.
    }
  }
  return pids;
}

async function discoverLogWriterPids(log: string, logStat: fs.Stats, uid: number | undefined): Promise<number[]> {
  try {
    const writers = await probe("lsof", "-nP", "-a", "-d", "1,2", "-Fp", log);
    const pids: number[] = [];
    for (const [, raw] of writers.matchAll(/^p(\d+)$/gm)) {
      pids.push(Number(raw));
    }
    return pids;
  } catch {
    // Fall back to Linux `/proc` fd matching when `lsof` is missing; fail closed on other platforms.
    return findLogWritersViaProc(logStat, uid);
  }
}

async function proveStaleLoopbackOnlyProcess(pid: number): Promise<boolean> {
  const raw = String(pid);
  try {
    const sockets = await probe("lsof", "-nP", "-a", "-p", raw, "-iTCP", "-FntT");
    // Skip startup, shutdown, and incomplete observations. Require a live
    // outgoing loopback connection and proof the process is not serving.
    return (
      !sockets.includes("TST=LISTEN") &&
      sockets.includes("TST=ESTABLISHED") &&
      /^n127\.0\.0\.1:\d+->127\.0\.0\.1:\d+$/m.test(sockets)
    );
  } catch {
    if (process.platform !== "linux") return false;
    try {
      // Linux fallback when `lsof` is absent: inspect per-PID TCP sockets via `ss -tnap`.
      const ss = await probe("ss", "-tnap");
      const pidMarker = `pid=${raw},`;
      const ownedLines = ss.split("\n").filter((line) => line.includes(pidMarker));
      if (ownedLines.length === 0) return false;
      const hasListen = ownedLines.some((line) => line.startsWith("LISTEN"));
      const hasLoopbackEstablished = ownedLines.some(
        (line) =>
          line.startsWith("ESTAB") &&
          /\b127\.0\.0\.1:\d+\s+127\.0\.0\.1:\d+\b/.test(line),
      );
      return !hasListen && hasLoopbackEstablished;
    } catch {
      // Without socket proof, fail closed — never kill an unrelated or actively serving process.
      return false;
    }
  }
}

// Legacy standalone daemons inherited this home's log on stdout/stderr. Never
// infer ownership from a PID file, port number or an executable name alone.
async function staleDaemons(home: string): Promise<Map<number, string>> {
  const found = new Map<number, string>();
  const log = getDaemonLogPath(home);
  // Windows relies on the kernel-owned SQLite `lockDaemonHome` exclusive lock; skip PID-reaping
  // on win32 so we can never race PID reuse against unrelated Windows processes.
  if (process.platform === "win32" || !fs.existsSync(log)) return found;
  try {
    const stat = fs.lstatSync(log);
    const uid = process.getuid?.();
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== uid) return found;
    const statePath = getDaemonStatePath(home);
    const active = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")).pid : null;
    const writerPids = await discoverLogWriterPids(log, stat, uid);
    for (const pid of writerPids) {
      if (pid <= 1 || pid === process.pid || pid === process.ppid || pid === active) continue;
      try {
        const identity = (await probe("ps", "-p", String(pid), "-o", "uid=,lstart=,command=")).trim();
        if (Number(identity.split(/\s+/)[0]) !== uid || !isHansOnHubDaemonCommand(identity)) continue;
        if (await proveStaleLoopbackOnlyProcess(pid)) {
          found.set(pid, identity);
        }
      } catch {
        /* Process exited or ownership could not be proven. */
      }
    }
  } catch {
    /* Missing platform tools, state races, and unreadable logs fail closed. */
  }
  return found;
}

export async function inspectOrphans(home: string, repair = false): Promise<number> {
  const candidates = await staleDaemons(home);
  if (!repair || !candidates.size) return candidates.size;
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    await Bun.sleep(signal === "SIGTERM" ? 500 : 2000);
    const current = await staleDaemons(home);
    for (const [pid, identity] of candidates) {
      if (current.get(pid) !== identity) {
        candidates.delete(pid);
        continue;
      }
      try {
        process.kill(pid, signal);
      } catch {
        /* Never broaden the match. */
      }
    }
    if (!candidates.size) break;
  }
  return (await staleDaemons(home)).size;
}
