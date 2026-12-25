export type AppleImportMode = "cxp_native" | "csv_export";
export type ImportSourceId = "apple_direct" | "mac_csv" | "browser_other";

export interface VaultImportStep {
  number: 1 | 2 | 3 | 4;
  title: string;
  description: string;
  illustration:
    | "open_more"
    | "export_data"
    | "select_and_choose"
    | "verify_done"
    | "open_mac_passwords"
    | "mac_export_csv"
    | "browser_settings"
    | "browser_export_csv"
    | "import_csv"
    | "delete_csv_done";
  tip?: string;
}

export interface ImportSourceEntry {
  id: ImportSourceId;
  label: string;
  badge: string;
  stepsTemplate: ReadonlyArray<VaultImportStep>;
}

export interface VaultImportCatalogEntry {
  id: string;
  name: string;
  bestFor: string;
  appleImportMode: AppleImportMode;
  modeBadge: string;
  platformHint: string;
  importPath: string;
  stepsTemplate: ReadonlyArray<{
    number: 1 | 2 | 3 | 4;
    title: string;
    description: string;
    illustration: VaultImportStep["illustration"];
    tip?: string;
  }>;
}

export interface VaultRecommendationMeta {
  id: string;
  bestFor: string;
  featured?: boolean;
  supportsAppleImport: boolean;
  bindCommand: string;
}

export const CXP_EXPORT_LABEL = "Export Data to Another App";
export const CSV_EXPORT_LABEL = "Export All Passwords…";

const CXP_NATIVE_STEPS: VaultImportCatalogEntry["stepsTemplate"] = [
  {
    number: 1,
    title: "Open Passwords, tap ⋯",
    description: "Open Apple Passwords on iPhone, iPad, or Mac and tap the ⋯ button at the top right.",
    illustration: "open_more",
  },
  {
    number: 2,
    title: CXP_EXPORT_LABEL,
    description: `Tap ${CXP_EXPORT_LABEL}, then Continue. Items stay in Apple Passwords too.`,
    illustration: "export_data",
    tip: "Encrypted app-to-app handoff — no CSV file is written to disk.",
  },
  {
    number: 3,
    title: "Select logins, choose {vaultName}",
    description: "Pick the logins to send, tap Continue, then select {vaultName} under Compatible Apps.",
    illustration: "select_and_choose",
  },
  {
    number: 4,
    title: "{vaultName} has your logins",
    description: "Imported locally into {vaultName}. HansOnHub never sees your passwords.",
    illustration: "verify_done",
  },
];

const CSV_EXPORT_STEPS: VaultImportCatalogEntry["stepsTemplate"] = [
  {
    number: 1,
    title: "Open Passwords on Mac",
    description: "Launch Apple Passwords on macOS (or System Settings → Passwords on older versions).",
    illustration: "open_mac_passwords",
  },
  {
    number: 2,
    title: `File → ${CSV_EXPORT_LABEL}`,
    description: "Confirm with Touch ID and save the temporary export file to a local folder.",
    illustration: "mac_export_csv",
    tip: "This CSV is unencrypted — delete it right after importing.",
  },
  {
    number: 3,
    title: "Import CSV into {vaultName}",
    description: "In {vaultName}, open {importPath} and select the exported CSV file.",
    illustration: "import_csv",
  },
  {
    number: 4,
    title: "Delete CSV & verify {vaultName}",
    description: "Remove the temporary CSV file from your Mac. HansOnHub never stores your logins.",
    illustration: "delete_csv_done",
  },
];

const BROWSER_OTHER_STEPS: ReadonlyArray<VaultImportStep> = [
  {
    number: 1,
    title: "Open Password Manager",
    description: "Open Chrome, Brave, Edge, Firefox, or your current password manager settings.",
    illustration: "browser_settings",
  },
  {
    number: 2,
    title: "Export passwords as CSV",
    description: "Select Export Passwords, confirm with your device password, and save the file.",
    illustration: "browser_export_csv",
    tip: "This CSV is unencrypted — delete it right after importing.",
  },
  {
    number: 3,
    title: "Import CSV into {vaultName}",
    description: "In {vaultName}, open {importPath} and select the exported CSV file.",
    illustration: "import_csv",
  },
  {
    number: 4,
    title: "Delete CSV & verify",
    description: "Permanently delete the temporary CSV file. HansOnHub never stores your logins.",
    illustration: "delete_csv_done",
  },
];

export const IMPORT_SOURCES: ReadonlyArray<ImportSourceEntry> = [
  {
    id: "apple_direct",
    label: "Apple Passwords",
    badge: "Direct transfer",
    stepsTemplate: CXP_NATIVE_STEPS,
  },
  {
    id: "mac_csv",
    label: "Mac CSV",
    badge: "macOS export",
    stepsTemplate: CSV_EXPORT_STEPS,
  },
  {
    id: "browser_other",
    label: "Browser / Other",
    badge: "Standard CSV",
    stepsTemplate: BROWSER_OTHER_STEPS,
  },
];

/**
 * Materializes 4 import steps for a chosen source (`Apple Passwords`, `Mac CSV`, or `Browser / Other`).
 * When a specific destination vault is known (e.g. opened from Bitwarden/1Password/KeePassXC),
 * its name and import path are interpolated; otherwise neutral "your vault" copy is used.
 */
export function buildSourceImportSteps(
  sourceId: ImportSourceId,
  targetVault?: VaultImportCatalogEntry | null,
): VaultImportStep[] {
  const source = IMPORT_SOURCES.find((item) => item.id === sourceId) ?? IMPORT_SOURCES[0]!;
  const vaultName = targetVault?.name ?? "your vault";
  const importPath = targetVault?.importPath ?? "Import → CSV";
  return source.stepsTemplate.map((step) => ({
    number: step.number,
    title: step.title.replaceAll("{vaultName}", vaultName).replaceAll("{importPath}", importPath),
    description: step.description
      .replaceAll("{vaultName}", vaultName)
      .replaceAll("{importPath}", importPath),
    illustration: step.illustration,
    tip: step.tip
      ? step.tip.replaceAll("{vaultName}", vaultName).replaceAll("{importPath}", importPath)
      : undefined,
  }));
}

export const VAULT_IMPORT_CATALOG: Readonly<Record<string, VaultImportCatalogEntry>> = {
  bitwarden: {
    id: "bitwarden",
    name: "Bitwarden",
    bestFor: "Best for website logins & cards",
    appleImportMode: "cxp_native",
    modeBadge: "Direct",
    platformHint: "iOS · macOS",
    importPath: "Import → Apple Passwords",
    stepsTemplate: CXP_NATIVE_STEPS,
  },
  "1password": {
    id: "1password",
    name: "1Password",
    bestFor: "Biometric logins, secrets & cards",
    appleImportMode: "csv_export",
    modeBadge: "CSV",
    platformHint: "macOS · Desktop",
    importPath: "Import → Apple Passwords / CSV",
    stepsTemplate: CSV_EXPORT_STEPS,
  },
  keepassxc: {
    id: "keepassxc",
    name: "KeePassXC",
    bestFor: "Offline local .kdbx database",
    appleImportMode: "csv_export",
    modeBadge: "CSV",
    platformHint: "macOS · Desktop",
    importPath: "Database → Import → CSV",
    stepsTemplate: CSV_EXPORT_STEPS,
  },
};

export const VAULT_IMPORT_TARGETS: ReadonlyArray<VaultImportCatalogEntry> = [
  VAULT_IMPORT_CATALOG.bitwarden!,
  VAULT_IMPORT_CATALOG["1password"]!,
  VAULT_IMPORT_CATALOG.keepassxc!,
];

export const VAULT_PROVIDER_RECOMMENDATIONS: Readonly<Record<string, VaultRecommendationMeta>> = {
  bitwarden: {
    id: "bitwarden",
    bestFor: "Best for website logins & cards",
    featured: true,
    supportsAppleImport: true,
    bindCommand: "hansonhub vault bind --vault bitwarden --origin https://example.com --key \"Item Name\" --kind login",
  },
  infisical: {
    id: "infisical",
    bestFor: "Best for developer & API secrets",
    supportsAppleImport: false,
    bindCommand: "hansonhub vault bind --vault infisical --origin https://example.com --key \"SECRET_KEY\" --kind secret",
  },
  "1password": {
    id: "1password",
    bestFor: "Biometric logins, secrets & cards",
    supportsAppleImport: true,
    bindCommand: "hansonhub vault bind --vault 1password --origin https://example.com --key \"Item Name\" --kind login",
  },
  keepassxc: {
    id: "keepassxc",
    bestFor: "Offline local .kdbx database",
    supportsAppleImport: true,
    bindCommand: "hansonhub vault bind --vault keepassxc --origin https://example.com --key \"Item Name\" --kind login",
  },
  stripe_link: {
    id: "stripe_link",
    bestFor: "Built-in wallet handoff",
    supportsAppleImport: false,
    bindCommand: "",
  },
};

/**
 * Resolves a vault import catalog entry by provider ID, falling back to a
 * generic CSV export guide for custom CLI/MCP vaults.
 */
export function resolveVaultImportEntry(
  vaultId?: string | null,
  customLabel?: string,
): VaultImportCatalogEntry {
  const key = (vaultId ?? "").trim().toLowerCase();
  if (key && VAULT_IMPORT_CATALOG[key]) {
    return VAULT_IMPORT_CATALOG[key]!;
  }
  if (!key) {
    return VAULT_IMPORT_CATALOG.bitwarden!;
  }
  const displayName = (customLabel ?? vaultId ?? "your vault").trim() || "your vault";
  return {
    id: key,
    name: displayName,
    bestFor: "Custom local password manager",
    appleImportMode: "csv_export",
    modeBadge: "CSV",
    platformHint: "macOS · Desktop",
    importPath: "Import → CSV",
    stepsTemplate: CSV_EXPORT_STEPS,
  };
}

function interpolateTemplate(text: string, entry: VaultImportCatalogEntry): string {
  return text
    .replaceAll("{vaultName}", entry.name)
    .replaceAll("{importPath}", entry.importPath);
}

/**
 * Materializes all 4 import guide steps parameterized for the selected vault,
 * optionally overriding the transfer method so any vault can switch between
 * Direct (FIDO Credential Exchange) and Mac CSV without going obsolete.
 */
export function buildImportSteps(
  entry: VaultImportCatalogEntry,
  modeOverride?: AppleImportMode,
): VaultImportStep[] {
  const template =
    modeOverride === "cxp_native"
      ? CXP_NATIVE_STEPS
      : modeOverride === "csv_export"
        ? CSV_EXPORT_STEPS
        : entry.stepsTemplate;
  return template.map((step) => ({
    number: step.number,
    title: interpolateTemplate(step.title, entry),
    description: interpolateTemplate(step.description, entry),
    illustration: step.illustration,
    tip: step.tip ? interpolateTemplate(step.tip, entry) : undefined,
  }));
}
