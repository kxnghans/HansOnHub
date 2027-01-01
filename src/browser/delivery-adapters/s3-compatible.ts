import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { HansonError } from "../../contracts";
import {
  assertSafeOutboundOrigin,
  assertSourceInsideStaging,
  assertTransferAuthorized,
  safeStorageTimeoutMs,
  type DeliveryResult,
  type DestinationConfig,
  type ExecFileImpl,
  type StorageAdapter,
  type StorageDeliveryContext,
  type StorageValidationOptions,
} from "./types";

const BUCKET_AND_PREFIX_REGEX = /^[a-z0-9][a-z0-9.-]*(?:\/[a-zA-Z0-9._-]+)*$/;
const REGION_REGEX = /^[a-z0-9-]+$/i;

const defaultExecFile: ExecFileImpl = (file, args, options) =>
  promisify(execFile)(file, [...args], {
    signal: options.signal,
    timeout: options.timeout,
    windowsHide: options.windowsHide,
    env: options.env,
    maxBuffer: options.maxBuffer,
  }) as Promise<{ stdout: string; stderr: string }>;

function normalizeEndpointUrl(
  rawEndpoint: string,
  options?: StorageValidationOptions,
): string {
  const { url } = assertSafeOutboundOrigin(rawEndpoint, {
    allowLoopback: options?.allowLoopback,
    env: options?.env,
  });
  return url.toString().replace(/\/+$/, "");
}

function validateBucketFolder(folder: string | undefined, provider: string): void {
  if (!folder || !BUCKET_AND_PREFIX_REGEX.test(folder)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Provider "${provider}" requires a valid bucket[/prefix] folder specification.`,
    );
  }
  const segments = folder.split("/");
  if (segments.some((seg) => seg === "." || seg === "..")) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Provider "${provider}" folder must not contain relative path segments.`,
    );
  }
}

/**
 * Delivers staged files to S3-compatible object storage (AWS S3, Cloudflare R2, MinIO, GCS S3)
 * using `aws s3api put-object` with mandatory SHA-256 checksum verification and adaptive timeout.
 */
export const s3CompatibleAdapter: StorageAdapter = {
  family: "s3_compatible",
  providers: ["s3", "r2", "minio", "gcs_s3"],
  verification: "remote",
  description: "S3-compatible object storage (AWS S3, Cloudflare R2, MinIO, GCS S3) with SHA-256 verification.",

  validate(target: DestinationConfig, options?: StorageValidationOptions): DestinationConfig {
    validateBucketFolder(target.folder, target.provider);

    if (target.endpoint !== undefined) {
      normalizeEndpointUrl(target.endpoint, options);
    }

    if (target.region !== undefined && !REGION_REGEX.test(target.region)) {
      throw new HansonError(
        "VALIDATION_ERROR",
        "S3 region must contain only alphanumeric characters and hyphens.",
      );
    }

    return target;
  },

  async deliver(ctx: StorageDeliveryContext): Promise<DeliveryResult> {
    assertTransferAuthorized(ctx);
    const source = assertSourceInsideStaging(ctx.home, ctx.receipt.stagingRelativePath);
    validateBucketFolder(ctx.target.folder, ctx.target.provider);

    const [bucket, ...prefix] = ctx.target.folder!.split("/");
    const checksum = Buffer.from(ctx.receipt.sha256, "hex").toString("base64");
    const endpointUrl = ctx.target.endpoint
      ? normalizeEndpointUrl(ctx.target.endpoint, {
          allowLoopback: ctx.allowLoopback,
          env: ctx.env,
        })
      : undefined;

    const args: string[] = ["s3api", "put-object"];
    if (endpointUrl) {
      args.push("--endpoint-url", endpointUrl);
    }
    if (ctx.target.region) {
      args.push("--region", ctx.target.region);
    }
    args.push(
      "--bucket",
      bucket!,
      "--key",
      [...prefix, ctx.deliveryName].join("/"),
      "--body",
      source,
      "--checksum-sha256",
      checksum,
      "--if-none-match",
      "*",
      "--output",
      "json",
      "--no-cli-pager",
    );

    const runExec = ctx.execFileImpl ?? defaultExecFile;
    const { stdout } = await runExec("aws", args, {
      signal: ctx.signal,
      timeout: safeStorageTimeoutMs(ctx.receipt.bytes),
      windowsHide: true,
    });

    const parsed = JSON.parse(stdout) as { ChecksumSHA256?: unknown };
    if (parsed.ChecksumSHA256 !== checksum) {
      throw new Error("Remote S3 ChecksumSHA256 mismatch");
    }

    assertTransferAuthorized(ctx);
    return { provider: ctx.target.provider, name: ctx.deliveryName, verified: "remote" };
  },
};
