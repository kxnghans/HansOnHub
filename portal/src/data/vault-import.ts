export type AppleImportMode = "cxp_native" | "csv_export";

export interface VaultImportStep {
  number: 1 | 2 | 3 | 4 | 5 | 6;
  title: string;
  description: string;
  illustration:
    | "open_passwords"
    | "tap_more"
    | "export_menu"
    | "select_logins"
    | "choose_vault"
    | "verify_local";
  tip?: string;
}

export interface VaultImportCatalogEntry {
  id: string;
  name: string;
  bestFor: string;
  appleImportMode: AppleImportMode;
  modeBadge: string;
  platformHint: string;
  stepsTemplate: ReadonlyArray<{
    number: 1 | 2 | 3 | 4 | 5 | 6;
    title: string;
    description: string;
    illustration: VaultImportStep["illustration"];
    tip?: string;
  }>;
}

export interface VaultRecommendationMeta {
  id: string;
  bestFor: string;
  badge?: string;
  supportsAppleImport: boolean;
  bindCommand: string;
}

const CXP_NATIVE_STEPS: VaultImportCatalogEntry["stepsTemplate"] = [
  {
    number: 1,
    title: "Open the Passwords app",
    description: "Launch Apple Passwords on your iPhone, iPad, or Mac running iOS 18.2+ or macOS Sequoia.",
    illustration: "open_passwords",
    tip: "Works directly on your device using Apple's Credential Exchange Protocol.",
  },
  {
    number: 2,
    title: "Tap More (⋯) at the top",
    description: "From the main Passwords list, tap the More button (⋯) in the upper corner.",
    illustration: "tap_more",
  },
  {
    number: 3,
    title: "Tap Export Data to Another App",
    description: "Choose Export Data to Another App from the menu to start a direct local transfer.",
    illustration: "export_menu",
    tip: "Avoids writing an unencrypted CSV file to disk.",
  },
  {
    number: 4,
    title: "Choose the logins to transfer",
    description: "Review which saved website logins and passkeys you want to share, then tap Continue.",
    illustration: "select_logins",
  },
  {
    number: 5,
    title: "Choose {vaultName}, then tap Continue",
    description: "Select {vaultName} from the list of compatible password managers, authenticate, and confirm.",
    illustration: "choose_vault",
  },
  {
    number: 6,
    title: "{vaultName} imports your passwords locally",
    description: "{vaultName} stores your logins inside its own encrypted vault — HansOnHub never stores them.",
    illustration: "verify_local",
  },
];

const CSV_EXPORT_STEPS: VaultImportCatalogEntry["stepsTemplate"] = [
  {
    number: 1,
    title: "Open the Passwords app",
    description: "Launch Apple Passwords on your Mac (or System Settings → Passwords on older macOS versions).",
    illustration: "open_passwords",
    tip: "On iPhone, you can also transfer via Mac using iCloud Keychain.",
  },
  {
    number: 2,
    title: "Open the menu bar (⋯ / File)",
    description: "Click File in the macOS menu bar or tap More (⋯) from the top of the Passwords window.",
    illustration: "tap_more",
  },
  {
    number: 3,
    title: "Choose File → Export All Passwords",
    description: "Confirm with Touch ID or your device password to save a temporary CSV export file.",
    illustration: "export_menu",
    tip: "Delete the temporary CSV file immediately after importing into {vaultName}.",
  },
  {
    number: 4,
    title: "Select the logins to keep",
    description: "Choose where to save the export and verify the file stays strictly in your local folder.",
    illustration: "select_logins",
  },
  {
    number: 5,
    title: "Import the CSV into {vaultName}",
    description: "Open {vaultName} on this device, choose Import → Apple Passwords / CSV, and select the file.",
    illustration: "choose_vault",
  },
  {
    number: 6,
    title: "{vaultName} imports your logins — then delete the CSV",
    description: "{vaultName} encrypts your logins locally and HansOnHub never stores them. Remove the CSV file once finished.",
    illustration: "verify_local",
  },
];

export const VAULT_IMPORT_CATALOG: Readonly<Record<string, VaultImportCatalogEntry>> = {
  bitwarden: {
    id: "bitwarden",
    name: "Bitwarden",
    bestFor: "Recommended for website logins & cards",
    appleImportMode: "cxp_native",
    modeBadge: "Direct transfer (CXP)",
    platformHint: "iOS 18.2+ · macOS",
    stepsTemplate: CXP_NATIVE_STEPS,
  },
  "1password": {
    id: "1password",
    name: "1Password",
    bestFor: "Biometric logins, secrets & cards",
    appleImportMode: "csv_export",
    modeBadge: "CSV import",
    platformHint: "macOS · Desktop app",
    stepsTemplate: CSV_EXPORT_STEPS,
  },
  keepassxc: {
    id: "keepassxc",
    name: "KeePassXC",
    bestFor: "Offline local .kdbx database",
    appleImportMode: "csv_export",
    modeBadge: "CSV import",
    platformHint: "macOS · Windows · Linux",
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
    bestFor: "Recommended for website logins & cards",
    badge: "Recommended",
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
    modeBadge: "CSV import",
    platformHint: "macOS · Desktop app",
    stepsTemplate: CSV_EXPORT_STEPS,
  };
}

function interpolateVaultName(text: string, vaultName: string): string {
  return text.replaceAll("{vaultName}", vaultName);
}

/**
 * Materializes all 6 import guide steps parameterized for the selected vault.
 */
export function buildImportSteps(entry: VaultImportCatalogEntry): VaultImportStep[] {
  return entry.stepsTemplate.map((step) => ({
    number: step.number,
    title: interpolateVaultName(step.title, entry.name),
    description: interpolateVaultName(step.description, entry.name),
    illustration: step.illustration,
    tip: step.tip ? interpolateVaultName(step.tip, entry.name) : undefined,
  }));
}
