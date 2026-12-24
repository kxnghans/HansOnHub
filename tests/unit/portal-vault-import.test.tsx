import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildImportSteps,
  resolveVaultImportEntry,
  VAULT_IMPORT_CATALOG,
  VAULT_IMPORT_TARGETS,
  VAULT_PROVIDER_RECOMMENDATIONS,
} from "../../portal/src/data/vault-import";

describe("provider-agnostic Apple Passwords vault import catalog", () => {
  test("declares CXP native mode for Bitwarden and CSV export mode for 1Password and KeePassXC", () => {
    expect(VAULT_IMPORT_CATALOG.bitwarden?.appleImportMode).toBe("cxp_native");
    expect(VAULT_IMPORT_CATALOG["1password"]?.appleImportMode).toBe("csv_export");
    expect(VAULT_IMPORT_CATALOG.keepassxc?.appleImportMode).toBe("csv_export");
    expect(VAULT_IMPORT_TARGETS.map((entry) => entry.id)).toEqual([
      "bitwarden",
      "1password",
      "keepassxc",
    ]);
  });

  test("parameterizes all 6 steps dynamically for any selected vault including custom vaults", () => {
    for (const target of VAULT_IMPORT_TARGETS) {
      const steps = buildImportSteps(target);
      expect(steps).toHaveLength(6);
      expect(steps[4]?.title).toContain(target.name);
      expect(steps[5]?.title).toContain(target.name);
      expect(steps[5]?.description).toContain("HansOnHub never stores them");
      for (const step of steps) {
        expect(step.title).not.toContain("{vaultName}");
        expect(step.description).not.toContain("{vaultName}");
      }
    }

    const custom = resolveVaultImportEntry("vaultwarden-cli", "My Custom Vault");
    expect(custom.id).toBe("vaultwarden-cli");
    expect(custom.name).toBe("My Custom Vault");
    expect(custom.appleImportMode).toBe("csv_export");
    const customSteps = buildImportSteps(custom);
    expect(customSteps).toHaveLength(6);
    expect(customSteps[4]?.description).toContain("My Custom Vault");
    expect(customSteps[5]?.description).not.toContain("Bitwarden");
  });

  test("declares ecosystem recommendations with Bitwarden recommended for logins & cards and Infisical for secrets", () => {
    expect(VAULT_PROVIDER_RECOMMENDATIONS.bitwarden?.badge).toBe("Recommended");
    expect(VAULT_PROVIDER_RECOMMENDATIONS.bitwarden?.supportsAppleImport).toBe(true);
    expect(VAULT_PROVIDER_RECOMMENDATIONS.bitwarden?.bindCommand).toContain("--key");
    expect(VAULT_PROVIDER_RECOMMENDATIONS.bitwarden?.bindCommand).not.toContain("--item");
    expect(VAULT_PROVIDER_RECOMMENDATIONS.infisical?.bestFor).toContain("secrets");
    expect(VAULT_PROVIDER_RECOMMENDATIONS.infisical?.supportsAppleImport).toBe(false);
    expect(VAULT_PROVIDER_RECOMMENDATIONS.infisical?.bindCommand).toContain("--key");
    expect(VAULT_PROVIDER_RECOMMENDATIONS["1password"]?.supportsAppleImport).toBe(true);
    expect(VAULT_PROVIDER_RECOMMENDATIONS.keepassxc?.supportsAppleImport).toBe(true);
  });

  test("ImportPasswordsModal SVG illustrations contain zero raw hex, rgb/rgba, hsl, or named colors", () => {
    const source = readFileSync(
      path.resolve(process.cwd(), "portal/src/components/ImportPasswordsModal.tsx"),
      "utf8",
    );
    expect(source).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(source).not.toMatch(/\brgba?\s*\(/i);
    expect(source).not.toMatch(/\bhsla?\s*\(/i);
    expect(source).not.toMatch(/(?:fill|stroke)="(?:black|white|red|blue|green|yellow|transparent)"/i);
    expect(source).toContain("var(--accent)");
    expect(source).toContain("var(--surface)");
    expect(source).toContain("var(--surface-elevated)");
    expect(source).toContain("var(--line-strong)");
    expect(source).toContain("var(--ink)");
    expect(source).toContain("var(--ink-muted)");
  });
});
