import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { HansonError } from "../../contracts";
import {
  assertSafeOutboundOrigin,
  assertSourceInsideStaging,
  assertTransferAuthorized,
  ENV_VAR_NAME_REGEX,
  safeStorageTimeoutMs,
  type DeliveryResult,
  type DestinationConfig,
  type StorageAdapter,
  type StorageDeliveryContext,
  type StorageValidationOptions,
} from "./types";

function validateWebDavFolder(folder: string | undefined): string[] {
  if (!folder) return [];
  if (folder.includes("\\") || folder.includes("\0") || folder.includes("?") || folder.includes("#")) {
    throw new HansonError("VALIDATION_ERROR", "WebDAV folder contains invalid path characters.");
  }
  const segments = folder.split("/").filter((s) => s.length > 0);
  if (segments.some((s) => s === "." || s === "..")) {
    throw new HansonError("VALIDATION_ERROR", "WebDAV folder must not contain relative path segments.");
  }
  return segments;
}

function validateCredentialEnvRefs(target: DestinationConfig): void {
  const hasBearer = Boolean(target.bearerTokenEnvVar);
  const hasUser = Boolean(target.usernameEnvVar);
  const hasPass = Boolean(target.passwordEnvVar);

  if (hasBearer && (hasUser || hasPass)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "WebDAV destination cannot combine bearerTokenEnvVar with usernameEnvVar/passwordEnvVar.",
    );
  }
  if (hasUser !== hasPass) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "WebDAV basic auth requires both usernameEnvVar and passwordEnvVar.",
    );
  }
  for (const name of [target.bearerTokenEnvVar, target.usernameEnvVar, target.passwordEnvVar]) {
    if (name !== undefined && !ENV_VAR_NAME_REGEX.test(name)) {
      throw new HansonError("VALIDATION_ERROR", "Invalid credential environment variable name.");
    }
  }
}

function buildAuthorizationHeader(
  target: DestinationConfig,
  env: Record<string, string | undefined>,
): string | undefined {
  if (target.bearerTokenEnvVar) {
    const token = env[target.bearerTokenEnvVar]?.trim();
    if (!token) {
      throw new Error(`Missing WebDAV bearer token env var: ${target.bearerTokenEnvVar}`);
    }
    return `Bearer ${token}`;
  }
  if (target.usernameEnvVar && target.passwordEnvVar) {
    const username = env[target.usernameEnvVar];
    const password = env[target.passwordEnvVar];
    if (!username || !password) {
      throw new Error("Missing WebDAV basic auth environment variable");
    }
    const encoded = Buffer.from(`${username}:${password}`, "utf8").toString("base64");
    return `Basic ${encoded}`;
  }
  return undefined;
}

function buildTargetUrl(
  endpoint: string,
  folder: string | undefined,
  deliveryName: string,
  options?: StorageValidationOptions,
): string {
  const { origin, url } = assertSafeOutboundOrigin(endpoint, {
    allowLoopback: options?.allowLoopback,
    env: options?.env,
  });
  const baseSegments = url.pathname.split("/").filter((s) => s.length > 0);
  const folderSegments = validateWebDavFolder(folder).map((s) => encodeURIComponent(s));
  const finalUrl = new URL(
    `/${[...baseSegments, ...folderSegments, encodeURIComponent(deliveryName)].join("/")}`,
    origin,
  );
  if (finalUrl.origin !== origin) {
    throw new HansonError("VALIDATION_ERROR", "WebDAV destination URL escaped endpoint origin.");
  }
  return finalUrl.toString();
}

function verifyServerChecksumHeader(headers: Headers, expectedHex: string): void {
  const normalizedExpected = expectedHex.toLowerCase();
  const direct = headers.get("x-checksum-sha256")?.trim().toLowerCase();
  if (direct && direct !== normalizedExpected) {
    throw new Error("WebDAV X-Checksum-SHA256 header mismatch");
  }
  const ocChecksum = headers.get("oc-checksum")?.trim();
  if (ocChecksum) {
    const shaMatch = /(?:^|\s)sha256:([0-9a-f]{64})(?:\s|$)/i.exec(ocChecksum);
    if (shaMatch && shaMatch[1]!.toLowerCase() !== normalizedExpected) {
      throw new Error("WebDAV OC-Checksum SHA256 mismatch");
    }
  }
}

/**
 * Delivers staged files over HTTPS WebDAV (Nextcloud, OwnCloud, SFTP-WebDAV gateways)
 * with strict SSRF blocking, redirect refusal, streaming PUT, SHA-256 verification headers,
 * and environment-variable-only credential references.
 */
export const webdavAdapter: StorageAdapter = {
  family: "webdav",
  providers: ["webdav"],
  verification: "remote",
  description: "HTTPS WebDAV endpoint (Nextcloud, OwnCloud, SFTP-WebDAV) with env-var credentials and redirect blocking.",

  validate(target: DestinationConfig, options?: StorageValidationOptions): DestinationConfig {
    if (!target.endpoint) {
      throw new HansonError("VALIDATION_ERROR", 'Provider "webdav" requires an HTTPS endpoint.');
    }
    assertSafeOutboundOrigin(target.endpoint, {
      allowLoopback: options?.allowLoopback,
      env: options?.env,
    });
    validateWebDavFolder(target.folder);
    validateCredentialEnvRefs(target);
    return target;
  },

  async deliver(ctx: StorageDeliveryContext): Promise<DeliveryResult> {
    assertTransferAuthorized(ctx);
    if (!ctx.target.endpoint) {
      throw new HansonError("VALIDATION_ERROR", 'Provider "webdav" requires an HTTPS endpoint.');
    }
    validateCredentialEnvRefs(ctx.target);

    const source = assertSourceInsideStaging(ctx.home, ctx.receipt.stagingRelativePath);
    const targetUrl = buildTargetUrl(ctx.target.endpoint, ctx.target.folder, ctx.deliveryName, {
      allowLoopback: ctx.allowLoopback,
      env: ctx.env,
    });
    const authHeader = buildAuthorizationHeader(ctx.target, ctx.env);

    const timeoutMs = safeStorageTimeoutMs(ctx.receipt.bytes);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error("WebDAV upload timeout")), timeoutMs);
    timer.unref?.();
    const onParentAbort = () => controller.abort(ctx.signal.reason);
    ctx.signal.addEventListener("abort", onParentAbort, { once: true });

    const nodeStream = createReadStream(source, { signal: controller.signal });
    const webBody = Readable.toWeb(nodeStream) as unknown as BodyInit;

    const headers: Record<string, string> = {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(ctx.receipt.bytes),
      "X-Checksum-SHA256": ctx.receipt.sha256,
      Digest: `sha-256=${Buffer.from(ctx.receipt.sha256, "hex").toString("base64")}`,
    };
    if (authHeader) {
      headers.Authorization = authHeader;
    }

    try {
      const fetchFn = ctx.fetchImpl ?? fetch;
      const reqInit: RequestInit & { duplex: "half" } = {
        method: "PUT",
        headers,
        body: webBody,
        duplex: "half",
        redirect: "error",
        signal: controller.signal,
      };
      const response = await fetchFn(targetUrl, reqInit);

      if (!response.ok) {
        throw new Error(`WebDAV upload failed with HTTP ${response.status}`);
      }
      verifyServerChecksumHeader(response.headers, ctx.receipt.sha256);
      assertTransferAuthorized(ctx);
      return { provider: ctx.target.provider, name: ctx.deliveryName, verified: "remote" };
    } finally {
      clearTimeout(timer);
      ctx.signal.removeEventListener("abort", onParentAbort);
      nodeStream.destroy();
    }
  },
};
