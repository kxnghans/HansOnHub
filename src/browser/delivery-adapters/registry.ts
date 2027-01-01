import { HansonError } from "../../contracts";
import { customCliAdapter } from "./custom-cli";
import { localSyncedAdapter } from "./local-synced";
import { s3CompatibleAdapter } from "./s3-compatible";
import type { StorageAdapter, StorageProviderInfo } from "./types";
import { webdavAdapter } from "./webdav";

/**
 * Extensible registry mapping storage provider identifiers to their delivery adapter.
 */
export class StorageAdapterRegistry {
  private readonly adaptersByProvider = new Map<string, StorageAdapter>();

  register(adapter: StorageAdapter, options?: { replace?: boolean }): void {
    if (!adapter.providers || adapter.providers.length === 0) {
      throw new HansonError("VALIDATION_ERROR", "Storage adapter must declare at least one provider.");
    }
    const normalizedProviders = adapter.providers.map((p) => p.trim().toLowerCase());
    if (normalizedProviders.some((p) => p.length === 0)) {
      throw new HansonError("VALIDATION_ERROR", "Storage adapter provider name cannot be empty.");
    }
    if (!options?.replace) {
      for (const provider of normalizedProviders) {
        if (this.adaptersByProvider.has(provider)) {
          throw new HansonError(
            "VALIDATION_ERROR",
            `Storage adapter provider "${provider}" is already registered.`,
          );
        }
      }
    }
    for (const provider of normalizedProviders) {
      this.adaptersByProvider.set(provider, adapter);
    }
  }

  get(provider: string): StorageAdapter | undefined {
    return this.adaptersByProvider.get(provider.trim().toLowerCase());
  }

  require(provider: string): StorageAdapter {
    const adapter = this.get(provider);
    if (!adapter) {
      throw new HansonError("VALIDATION_ERROR", `Unsupported storage provider "${provider}".`);
    }
    return adapter;
  }

  listProviders(): StorageProviderInfo[] {
    const entries: StorageProviderInfo[] = [];
    for (const [provider, adapter] of this.adaptersByProvider.entries()) {
      entries.push({
        provider,
        family: adapter.family,
        verification: adapter.verification,
        description: adapter.description,
      });
    }
    return entries;
  }
}

export const defaultStorageAdapterRegistry = new StorageAdapterRegistry();

defaultStorageAdapterRegistry.register(localSyncedAdapter);
defaultStorageAdapterRegistry.register(s3CompatibleAdapter);
defaultStorageAdapterRegistry.register(webdavAdapter);
defaultStorageAdapterRegistry.register(customCliAdapter);

export function registerStorageAdapter(
  adapter: StorageAdapter,
  options?: { replace?: boolean },
): void {
  defaultStorageAdapterRegistry.register(adapter, options);
}

export function getStorageAdapter(provider: string): StorageAdapter | undefined {
  return defaultStorageAdapterRegistry.get(provider);
}

export function listSupportedStorageProviders(): StorageProviderInfo[] {
  return defaultStorageAdapterRegistry.listProviders();
}
