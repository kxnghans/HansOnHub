import fs from "node:fs";
import path from "node:path";
import type { UpdateChannel } from "@hansonhub/contracts/relay-protocol";

/**
 * Signed channel metadata rides inside the already Ed25519-signed SHA256SUMS.txt as a comment:
 *   # hansonhub-release: version=0.1.2-beta.5 channel=beta seq=12 expires=2027-02-01T00:00:00Z
 * `seq` only ever moves forward per home, and metadata past `expires` is rejected, so a replayed
 * or frozen (still validly signed) catalog cannot roll an installation back or pin it forever.
 */
const LINE = /^#\s*hansonhub-release:\s*(.+)$/m;
const stateFile = (home: string) => path.join(home, "service", "channel-metadata.json");

export interface ChannelMetadata { version: string; channel: UpdateChannel; seq: number; expires: number }

export function parseChannelMetadata(sums: string): ChannelMetadata | undefined {
  const fields = Object.fromEntries((LINE.exec(sums)?.[1] ?? "").trim().split(/\s+/).map((pair) => pair.split("=", 2)));
  const seq = Number(fields.seq);
  const expires = Date.parse(fields.expires ?? "");
  const channel = fields.channel;
  if (!fields.version || (channel !== "stable" && channel !== "beta") || !Number.isSafeInteger(seq) || seq < 1 || !Number.isFinite(expires)) return;
  return { version: fields.version, channel, seq, expires };
}

function lastSeq(home: string): number {
  try {
    const seq = JSON.parse(fs.readFileSync(stateFile(home), "utf8"))?.seq;
    return Number.isSafeInteger(seq) ? seq : 0;
  } catch { return 0; }
}

/** Returns a reason to reject, or null when the catalog is acceptable for this home, lane and target. */
export function checkChannelMetadata(home: string, sums: Buffer | Uint8Array, expected: { version: string; channel: UpdateChannel }, now = Date.now()): string | null {
  const meta = parseChannelMetadata(Buffer.from(sums).toString("utf8"));
  const seen = lastSeq(home);
  if (!meta) return seen > 0 ? "Release metadata is missing; this installation only accepts channel metadata now." : null;
  if (meta.channel !== expected.channel) return "Release metadata belongs to a different channel.";
  if (meta.version !== expected.version) return "Release metadata does not match the requested version.";
  if (meta.expires <= now) return "Release metadata has expired.";
  if (meta.seq < seen) return "Release metadata is older than one already accepted.";
  return null;
}

/** Call only after the swap succeeded, so a failed attempt does not burn a sequence number. */
export function commitChannelMetadata(home: string, sums: Buffer | Uint8Array) {
  const meta = parseChannelMetadata(Buffer.from(sums).toString("utf8"));
  if (!meta || meta.seq < lastSeq(home)) return;
  fs.mkdirSync(path.dirname(stateFile(home)), { recursive: true, mode: 0o700 });
  const tmp = stateFile(home) + "." + crypto.randomUUID();
  fs.writeFileSync(tmp, JSON.stringify({ seq: meta.seq, version: meta.version, channel: meta.channel }), { mode: 0o600, flag: "wx" });
  fs.renameSync(tmp, stateFile(home));
}
