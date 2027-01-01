import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { UpdateChannel, UpdateEnvironment } from "@hansonhub/contracts/relay-protocol";

/**
 * Explicit update lane for one installation (home). The environment comes from the relay the
 * node is paired with, the channel from a value recorded once for this home. Neither is ever
 * derived from the current semver at update time.
 */
export interface UpdateLane {
  environment: UpdateEnvironment;
  channel?: UpdateChannel;
}

const RELAY_ENVIRONMENTS = new Map<string, UpdateEnvironment>([
  ["https://relay.hansonhub.dev", "stable"],
  ["https://beta-relay.hansonhub.dev", "beta"],
]);
const DEFAULT_CHANNEL: Partial<Record<UpdateEnvironment, UpdateChannel>> = { stable: "stable", beta: "beta" };
const laneFile = (home: string) => path.join(home, "service", "lane.json");
const isChannel = (value: unknown): value is UpdateChannel => value === "stable" || value === "beta";

export function environmentForRelay(relayUrl?: string): UpdateEnvironment {
  try { return RELAY_ENVIRONMENTS.get(new URL(relayUrl ?? "").origin) ?? "development"; } catch { return "development"; }
}

function readChannel(home: string): UpdateChannel | undefined {
  try {
    const value = JSON.parse(fs.readFileSync(laneFile(home), "utf8"))?.channel;
    return isChannel(value) ? value : undefined;
  } catch { return undefined; }
}

export function recordChannel(home: string, channel: UpdateChannel) {
  fs.mkdirSync(path.dirname(laneFile(home)), { recursive: true, mode: 0o700 });
  const tmp = laneFile(home) + "." + crypto.randomUUID();
  fs.writeFileSync(tmp, JSON.stringify({ channel }), { mode: 0o600, flag: "wx" });
  fs.renameSync(tmp, laneFile(home));
}

/**
 * Resolve the lane. An unrecorded channel is adopted once, only when the lane's default channel
 * agrees with the installed build. A production-connected install running a beta artifact stays
 * `undefined` so the Portal reports the mismatch for a separately reviewed migration.
 */
export function resolveUpdateLane(home: string, relayUrl: string | undefined, version: string): UpdateLane {
  const environment = environmentForRelay(relayUrl);
  const recorded = readChannel(home);
  if (recorded) return { environment, channel: recorded };
  const fallback = DEFAULT_CHANNEL[environment];
  const betaBuild = /-beta\.\d+$/.test(version);
  if (fallback && betaBuild === (fallback === "beta")) {
    try { recordChannel(home, fallback); } catch { /* read-only home: stay unverified */ return { environment }; }
    return { environment, channel: fallback };
  }
  return { environment };
}

/** Random, owner-user scoped id that lets one OS user's installs group together. Created only on request. */
export function deviceId(userHome = os.homedir(), create = false): string | undefined {
  const file = path.join(userHome, ".config", "hansonhub", "device-id");
  try {
    const value = fs.readFileSync(file, "utf8").trim();
    if (/^[0-9a-f-]{36}$/.test(value)) return value;
  } catch { /* fall through */ }
  if (!create) return;
  const id = crypto.randomUUID();
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, id + "\n", { mode: 0o600, flag: "wx" });
    return id;
  } catch { return deviceId(userHome); }
}
