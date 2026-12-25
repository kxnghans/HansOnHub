import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildImportSteps,
  buildSourceImportSteps,
  IMPORT_SOURCES,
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

  test("parameterizes all 4 steps dynamically for any selected vault including custom vaults", () => {
    for (const target of VAULT_IMPORT_TARGETS) {
      const steps = buildImportSteps(target);
      expect(steps).toHaveLength(4);
      expect(steps[2]?.title).toContain(target.name);
      expect(steps[3]?.title).toContain(target.name);
      expect(steps[3]?.description).toMatch(/HansOnHub never (?:sees|stores)/);
      for (const step of steps) {
        expect(step.title).not.toContain("{vaultName}");
        expect(step.description).not.toContain("{vaultName}");
        expect(step.description).not.toContain("{importPath}");
      }
    }

    const custom = resolveVaultImportEntry("vaultwarden-cli", "My Custom Vault");
    expect(custom.id).toBe("vaultwarden-cli");
    expect(custom.name).toBe("My Custom Vault");
    expect(custom.appleImportMode).toBe("csv_export");
    const customSteps = buildImportSteps(custom);
    expect(customSteps).toHaveLength(4);
    expect(customSteps[2]?.description).toContain("My Custom Vault");
    expect(customSteps[3]?.description).not.toContain("Bitwarden");

    // Any vault can dynamically switch between Direct (CXP) and Mac CSV without going obsolete.
    const onePassDirect = buildImportSteps(VAULT_IMPORT_CATALOG["1password"]!, "cxp_native");
    expect(onePassDirect).toHaveLength(4);
    expect(onePassDirect[2]?.description).toContain("Compatible Apps");
    expect(onePassDirect[2]?.description).toContain("1Password");

    const bitwardenCsv = buildImportSteps(VAULT_IMPORT_CATALOG.bitwarden!, "csv_export");
    expect(bitwardenCsv).toHaveLength(4);
    expect(bitwardenCsv[1]?.title).toContain("Export All Passwords");
    expect(bitwardenCsv[2]?.description).toContain("Bitwarden");

    // Source-first import flows (`Apple Passwords`, `Mac CSV`, `Browser / Other`) stay evergreen.
    expect(IMPORT_SOURCES.map((s) => s.id)).toEqual(["apple_direct", "mac_csv", "browser_other"]);
    for (const source of IMPORT_SOURCES) {
      const genericSteps = buildSourceImportSteps(source.id, null);
      expect(genericSteps).toHaveLength(4);
      for (const step of genericSteps) {
        expect(step.title).not.toContain("{vaultName}");
        expect(step.description).not.toContain("{vaultName}");
        expect(step.description).not.toContain("{importPath}");
      }
    }
  });

  test("declares ecosystem recommendations with Bitwarden featured for logins & cards and Infisical for secrets", () => {
    expect(VAULT_PROVIDER_RECOMMENDATIONS.bitwarden?.featured).toBe(true);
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
