import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { createReadStream, readFileSync, realpathSync } from "node:fs";
import { copyFile, link, rename, unlink, constants } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { getStagingRootDir, HansonError, type DownloadReceipt } from "../contracts";

const config = z.object({
  profile: z.string(),
  client: z.string(),
  origin: z.string().url(),
  provider: z.enum(["drive", "icloud", "s3"]),
  folder: z.string().min(1),
});
type Destination = z.infer<typeof config>;

export function hasConfiguredDestination(
  home: string,
  profile: string,
  client: string,
  origin?: string,
): boolean {
  try {
    const raw = JSON.parse(readFileSync(path.join(home, "destinations.json"), "utf8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    for (const value of Object.values(raw as Record<string, unknown>)) {
      const parsed = config.safeParse(value);
      if (!parsed.success) continue;
      if (parsed.data.profile !== profile || parsed.data.client !== client) continue;
      if (origin && parsed.data.origin !== origin) continue;
      return true;
    }
  } catch {
    // Missing or unreadable destinations.json simply means no destination is configured.
  }
  return false;
}

export function resolveDestination(
  home: string,
  name: string,
  profile: string,
  client: string,
  origin: string,
) {
  try {
    const row: unknown = JSON.parse(readFileSync(path.join(home, "destinations.json"), "utf8"))[name];
    const target = config.parse(row);
    if (
      target.profile === profile &&
      target.client === client &&
      target.origin === origin &&
      (target.provider === "s3"
        ? /^[a-z0-9.-]+([/][a-zA-Z0-9_-]+)*$/.test(target.folder)
        : path.isAbsolute(target.folder))
    )
      return target;
  } catch {
    /* Local paths and parser details stay private. */
  }
  throw new HansonError("FORBIDDEN", "No approved destination for this client, site and profile.");
}

export async function deliver(
  home: string,
  receipt: DownloadReceipt,
  target: Destination,
  signal: AbortSignal,
  allowed: () => boolean,
) {
  const source = path.join(getStagingRootDir(home), receipt.stagingRelativePath);
  const name = randomUUID() + "-" + path.basename(receipt.filename);
  if (!allowed() || signal.aborted) throw new HansonError("FEATURE_DISABLED", "Transfer revoked.");
  try {
    if (target.provider === "s3") {
      const [bucket, ...prefix] = target.folder.split("/");
      const checksum = Buffer.from(receipt.sha256, "hex").toString("base64");
      // Adaptive S3 timeout: at least 2 min, scaling cleanly up to 20 min for 637 MB–1 GiB+ objects.
      const s3TimeoutMs = Math.max(
        120_000,
        Math.min(20 * 60_000, Math.ceil(receipt.bytes / (256 * 1024)) * 1_000),
      );
      const { stdout } = await promisify(execFile)(
        "aws",
        [
          "s3api",
          "put-object",
          "--bucket",
          bucket!,
          "--key",
          [...prefix, name].join("/"),
          "--body",
          source,
          "--checksum-sha256",
          checksum,
          "--if-none-match",
          "*",
          "--output",
          "json",
          "--no-cli-pager",
        ],
        { signal, timeout: s3TimeoutMs, windowsHide: true },
      );
      if (JSON.parse(stdout).ChecksumSHA256 !== checksum) throw new Error();
      return { provider: target.provider, name, verified: "remote" as const };
    }
    // A synced directory proves a verified local handoff, never completion of an external sync.
    const folder = realpathSync(target.folder);
    const temp = path.join(folder, "." + randomUUID() + ".partial");
    try {
      await copyFile(source, temp, constants.COPYFILE_EXCL);
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(temp, { signal })) hash.update(chunk);
      if (hash.digest("hex") !== receipt.sha256 || !allowed() || signal.aborted) throw new Error();
      const destinationPath = path.join(folder, name);
      try {
        await link(temp, destinationPath);
      } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        // Virtual synced mounts (iCloud Drive / Google Drive FileProvider) often disallow hard links.
        if (code === "ENOTSUP" || code === "EPERM" || code === "EXDEV" || code === "EINVAL" || code === "EOPNOTSUPP") {
          await rename(temp, destinationPath);
        } else {
          throw err;
        }
      }
    } finally {
      await unlink(temp).catch(() => {});
    }
    return { provider: target.provider, name, verified: "local" as const };
  } catch {
    throw new HansonError("UNKNOWN_OUTCOME", "Check the destination before retrying.", {
      reasonCode: "DELIVERY_UNCONFIRMED",
    });
  }
}
