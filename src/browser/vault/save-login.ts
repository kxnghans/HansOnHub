import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SaveToVaultAdapter, SaveToVaultProvider } from "../browser-permissions";
import { approvedVaultPluginWriteSource, type VaultPluginScope } from "../vault-plugin-proposals";
import { sourceWriter, type WriterOptions } from "./save-writers";
import { config, isNoVaultConfigured, resolveEnabledSourcesForEntry } from "./schemas-and-presets";

export type LoginProvider = SaveToVaultProvider;

/**
 * Pick the writer for a future "Save to vault" handoff: a live operator-approved custom vault for this
 * exact client/profile/origin first, then the configured vaults in order. Returns nothing if none can save.
 */
export function loginWriter(
  home: string,
  controls?: ReadonlyArray<{id: string; enabled: boolean}>,
  opts: WriterOptions & { scope?: VaultPluginScope } = {},
): SaveToVaultAdapter | undefined {
  try {
    let data: ReturnType<typeof config.parse> | undefined;
    try { data = config.parse(JSON.parse(readFileSync(join(home, "credential-providers.json"), "utf8"))); } catch { /* custom approval may stand alone */ }
    if (isNoVaultConfigured(data)) return;
    if (opts.scope && controls?.find(item => item.id === "custom")?.enabled !== false) {
      const approved = approvedVaultPluginWriteSource(home, opts.scope);
      const writer = approved && sourceWriter(approved, opts);
      if (writer) return writer;
    }
    if (!data) return;
    const names = data.selectedVault ? [data.selectedVault] : data.providerOrder ?? Object.keys(data.providers);
    for (const src of resolveEnabledSourcesForEntry(data, names, controls, {}, home).sources) {
      const writer = sourceWriter(src, opts);
      if (writer) return writer;
    }
  } catch { return; }
}
