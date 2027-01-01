import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { getStagingRootDir, HansonError, isHansonError, type DownloadReceipt } from "../contracts";
import {
  defaultStorageAdapterRegistry,
  getStorageAdapter,
  listSupportedStorageProviders,
  registerStorageAdapter,
  StorageAdapterRegistry,
} from "./delivery-adapters/registry";
import {
  assertNoForbiddenSecretFields,
  destinationConfigSchema,
  type DeliverOptions,
  type DeliveryResult,
  type DestinationConfig,
  type StorageDeliveryContext,
  type StorageValidationOptions,
} from "./delivery-adapters/types";

export {
  assertSafeOutboundOrigin,
  assertNoForbiddenSecretFields,
  destinationConfigSchema,
  type BuiltInStorageProvider,
  type DeliverOptions,
  type DeliveryResult,
  type DestinationConfig,
  type ExecFileImpl,
  type ExecFileResult,
  type FetchImpl,
  type StorageAdapter,
  type StorageAdapterFamily,
  type StorageDeliveryContext,
  type StorageProviderInfo,
  type StorageValidationOptions,
} from "./delivery-adapters/types";

export {
  defaultStorageAdapterRegistry,
  getStorageAdapter,
  listSupportedStorageProviders,
  registerStorageAdapter,
  StorageAdapterRegistry,
};

/**
 * Validate a raw destination config entry against the base schema, secret-hygiene rules,
 * and its registered storage adapter validator.
 */
export function validateDestinationConfig(
  raw: unknown,
  options?: StorageValidationOptions,
): DestinationConfig {
  assertNoForbiddenSecretFields(raw);

  const parsed = destinationConfigSchema.safeParse(raw);
  if (!parsed.success) {
    throw new HansonError("VALIDATION_ERROR", "Invalid destination configuration.");
  }

  const normalized: DestinationConfig = {
    ...parsed.data,
    provider: parsed.data.provider.trim().toLowerCase(),
  };
  const adapter = defaultStorageAdapterRegistry.require(normalized.provider);
  return adapter.validate(normalized, options);
}

/**
 * Check whether at least one valid destination is configured in `<home>/destinations.json`
 * for the given profile, client, and optional origin.
 */
export function hasConfiguredDestination(
  home: string,
  profile: string,
  client: string,
  origin?: string,
  options?: StorageValidationOptions,
): boolean {
  try {
    const raw = JSON.parse(readFileSync(path.join(home, "destinations.json"), "utf8")) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
    for (const value of Object.values(raw as Record<string, unknown>)) {
      try {
        const target = validateDestinationConfig(value, options);
        if (target.profile !== profile || target.client !== client) continue;
        if (origin && target.origin !== origin) continue;
        return true;
      } catch {
        continue;
      }
    }
  } catch {
    // Missing or unreadable destinations.json simply means no destination is configured.
  }
  return false;
}

/**
 * Resolve and validate a named destination from `<home>/destinations.json`.
 * Local paths, credentials, and parser details are intentionally never exposed on failure.
 */
export function resolveDestination(
  home: string,
  name: string,
  profile: string,
  client: string,
  origin: string,
  options?: StorageValidationOptions,
): DestinationConfig {
  try {
    const rawMap = JSON.parse(readFileSync(path.join(home, "destinations.json"), "utf8")) as Record<
      string,
      unknown
    >;
    const row = rawMap?.[name];
    const target = validateDestinationConfig(row, options);
    if (
      target.profile === profile &&
      target.client === client &&
      target.origin === origin
    ) {
      return target;
    }
  } catch {
    /* Local paths and parser details stay private. */
  }
  throw new HansonError("FORBIDDEN", "No approved destination for this client, site and profile.");
}

/**
 * Deliver a verified staged file to the target BYO storage adapter.
 * Preserves backward compatibility with legacy 5-arg callers while supporting extensible adapters.
 */
export async function deliver(
  home: string,
  receipt: DownloadReceipt,
  target: DestinationConfig,
  signal: AbortSignal,
  allowed: () => boolean,
  options?: DeliverOptions,
): Promise<DeliveryResult> {
  if (!allowed() || signal.aborted) {
    throw new HansonError("FEATURE_DISABLED", "Transfer revoked.");
  }

  const effectiveEnv = options?.env ?? process.env;
  const validated = validateDestinationConfig(target, {
    allowLoopback: options?.allowLoopback,
    env: effectiveEnv,
    allowedExecutables: options?.allowedExecutables,
  });

  const adapter = defaultStorageAdapterRegistry.require(validated.provider);
  const sourcePath = path.join(getStagingRootDir(home), receipt.stagingRelativePath);
  const deliveryName = `${randomUUID()}-${path.basename(receipt.filename)}`;

  const context: StorageDeliveryContext = {
    home,
    sourcePath,
    deliveryName,
    receipt,
    target: validated,
    signal,
    allowed,
    allowLoopback: options?.allowLoopback,
    env: effectiveEnv,
    allowedExecutables: options?.allowedExecutables,
    fetchImpl: options?.fetchImpl,
    execFileImpl: options?.execFileImpl,
  };

  try {
    return await adapter.deliver(context);
  } catch (err) {
    if (isHansonError(err) && err.code === "FEATURE_DISABLED") {
      throw err;
    }
    throw new HansonError("UNKNOWN_OUTCOME", "Check the destination before retrying.", {
      reasonCode: "DELIVERY_UNCONFIRMED",
    });
  }
}
