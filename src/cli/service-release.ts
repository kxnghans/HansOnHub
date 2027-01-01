import fs from "node:fs";
import path from "node:path";
import { existingManagedNpmProgram, managedNpmServiceOptedOut } from "./managed-npm";

type Release = { current?: string; pending?: string; failed?: string };
const valid = (v: unknown): v is string => typeof v === "string" && /^\d+\.\d+\.\d+(?:-beta\.\d+)?$/.test(v);
const directory = (home: string) => path.join(home, "service", "releases");
const manifest = (home: string) => path.join(directory(home), "active.json");

export function releasePath(home: string, version: string) {
  if (!valid(version)) throw new Error("Invalid service version");
  return path.join(directory(home), version + (process.platform === "win32" ? ".exe" : ""));
}

export function readRelease(home: string): Release {
  try {
    const record = JSON.parse(fs.readFileSync(manifest(home), "utf8"));
    return Object.fromEntries(Object.entries(record).filter(([,v]) => valid(v)));
  } catch { return {}; }
}

export function writeRelease(home: string, record: Release) {
  fs.mkdirSync(directory(home), {recursive:true, mode:0o700});
  const tmp = manifest(home) + "." + crypto.randomUUID();
  fs.writeFileSync(tmp, JSON.stringify(record), {mode:0o600, flag:"wx"});
  fs.renameSync(tmp, manifest(home));
}

export function managedService(home: string, version: string) {
  if (process.env.HANSONHUB_SERVICE !== "1" || process.env.HANSONHUB_MANAGED_RUNTIME !== "1" ||
      !valid(version) || managedNpmServiceOptedOut(home)) return false;
  const program = existingManagedNpmProgram(home, {version, execPath:process.execPath, nodeModules:""});
  return !!(program && process.argv[1] === program.scriptPath) || process.execPath === releasePath(home, version);
}

// Consume a trial before starting it. If boot never reaches daemon readiness, the
// supervisor's next launch returns to the last healthy version.
export function nextServiceProgram(home: string, baseline: string) {
  if (!managedService(home,baseline)) return;
  const record = readRelease(home);
  const version = record.pending ?? record.current;
  if (!version) return;
  if (record.pending) writeRelease(home,{current:record.current, failed:version});
  const file = releasePath(home,version);
  const canonical = path.join(fs.realpathSync(home),path.relative(home,file));
  if (!fs.existsSync(file) || fs.realpathSync(file) !== canonical) return;
  return file;
}

export function confirmServiceBoot(home: string, version: string) {
  if (!managedService(home,version) || process.execPath !== releasePath(home,version)) return;
  const record = readRelease(home);
  if (record.failed !== version) return;
  writeRelease(home, {current:version});
  if (record.current && record.current !== version) {
    try { fs.unlinkSync(releasePath(home,record.current)); } catch { /* Windows may still hold the old process. */ }
  }
}
