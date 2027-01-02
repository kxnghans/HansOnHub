import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SaveToVaultAdapter, SaveToVaultProvider } from "../browser-permissions";
import { approvedVaultPluginWriteTarget, type VaultPluginScope } from "../vault-plugin-proposals";
import { sourceWriter, type WriterOptions } from "./save-writers";
import { config, isNoVaultConfigured, resolveEnabledSourcesForEntry } from "./schemas-and-presets";

export type LoginProvider = SaveToVaultProvider;

/**
 * Pick the writer for a future "Save to vault" handoff: a durable operator-approved custom vault for
 * this exact client/profile/origin first, then the configured vaults in order. When `matchTarget` is
 * supplied (fulfillment time), only returns the exact writer matching `targetId` (and callers verify
 * `configDigest`). Returns nothing if none match or none can save.
 */
export function loginWriter(
  home: string,
  controls?: ReadonlyArray<{ id: string; enabled: boolean }>,
  opts: WriterOptions & { scope?: VaultPluginScope; targetId?: string; configDigest?: string } = {},
): SaveToVaultAdapter | undefined {
  try {
    let data: ReturnType<typeof config.parse> | undefined;
    try { data = config.parse(JSON.parse(readFileSync(join(home, "credential-providers.json"), "utf8"))); } catch { /* custom approval may stand alone */ }
    if (isNoVaultConfigured(data)) return;

    const matchesTarget = (writer: SaveToVaultAdapter): boolean => {
      if (opts.targetId && writer.targetId !== opts.targetId) return false;
      if (opts.configDigest && writer.configDigest !== opts.configDigest) return false;
      return true;
    };

    if (opts.scope && controls?.find(item => item.id === "custom")?.enabled !== false) {
      const approved = approvedVaultPluginWriteTarget(home, opts.scope);
      const writer = approved && sourceWriter(approved.provider, {
        ...opts,
        adapterId: approved.adapterId,
        pluginDigest: approved.fingerprint,
      });
      if (writer && (!opts.targetId || writer.targetId === opts.targetId)) {
        return matchesTarget(writer) ? writer : undefined;
      }
    }
    if (!data) return;
    const names = data.selectedVault ? [data.selectedVault] : data.providerOrder ?? Object.keys(data.providers);
    for (const providerName of names) {
      const src = resolveEnabledSourcesForEntry(data, [providerName], controls, {}, home).sources[0];
      if (!src) continue;
      const writer = sourceWriter(src, { ...opts, providerName });
      if (!writer) continue;
      if (opts.targetId) {
        if (writer.targetId === opts.targetId) {
          return matchesTarget(writer) ? writer : undefined;
        }
        continue;
      }
      return matchesTarget(writer) ? writer : undefined;
    }
  } catch { return; }
}
