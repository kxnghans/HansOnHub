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

// Legacy standalone daemons inherited this home's log on stdout/stderr. Never
// infer ownership from a PID file, port number or an executable name alone.
async function staleDaemons(home: string): Promise<Map<number, string>> {
  const found = new Map<number, string>();
  const log = getDaemonLogPath(home);
  if (process.platform === "win32" || !fs.existsSync(log)) return found;
  try {
    const stat = fs.lstatSync(log);
    if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid?.()) return found;
    const statePath = getDaemonStatePath(home);
    const active = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, "utf8")).pid : null;
    const writers = await probe("lsof", "-nP", "-a", "-d", "1,2", "-Fp", log);
    for (const [, raw] of writers.matchAll(/^p(\d+)$/gm)) {
      const pid = Number(raw);
      if (pid <= 1 || pid === process.pid || pid === process.ppid || pid === active) continue;
      try {
        const identity = (await probe("ps", "-p", raw!, "-o", "uid=,lstart=,command=")).trim();
        if (Number(identity.split(/\s+/)[0]) !== process.getuid?.() ||
            !/\/HansOnHub\/dist\/cli\.js start --foreground --port \d+$/.test(identity)) continue;
        const sockets = await probe("lsof", "-nP", "-a", "-p", raw!, "-iTCP", "-FntT");
        // Skip startup, shutdown, and incomplete observations. Require a live
        // outgoing loopback connection and proof the process is not serving.
        if (!sockets.includes("TST=LISTEN") && sockets.includes("TST=ESTABLISHED") &&
            /^n127\.0\.0\.1:\d+->127\.0\.0\.1:\d+$/m.test(sockets)) found.set(pid, identity);
      } catch { /* Process exited or ownership could not be proven. */ }
    }
  } catch { /* Missing platform tools, state races, and unreadable logs fail closed. */ }
  return found;
}

export async function inspectOrphans(home: string, repair = false): Promise<number> {
  const candidates = await staleDaemons(home);
  if (!repair || !candidates.size) return candidates.size;
  for (const signal of ["SIGTERM", "SIGKILL"] as const) {
    await Bun.sleep(signal === "SIGTERM" ? 500 : 2000);
    const current = await staleDaemons(home);
    for (const [pid, identity] of candidates) {
      if (current.get(pid) !== identity) { candidates.delete(pid); continue; }
      try { process.kill(pid, signal); } catch { /* Never broaden the match. */ }
    }
    if (!candidates.size) break;
  }
  return (await staleDaemons(home)).size;
}
