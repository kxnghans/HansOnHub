export {
  LocalCredentialProviderSchema,
  VAULT_PRESETS,
  applyInfisicalScopeToSource,
  buildVaultPresetProvider,
  buildVaultSubprocessEnv,
  buildVaultTotpProvider,
  decodeCredential,
  detectInstalledVaultProviders,
  type CredentialProvider,
  type DetectedVaultProvider,
  type VaultPresetId,
  type VaultPresetMetadata,
  type VaultPresetOptions,
} from "./vault/schemas-and-presets";
export {
  readCredential,
  readCredentialFromProviders,
  readCredentialFromProvidersWithStatus,
  readCredentialWithStatus,
  readTotpCode,
  readTotpFromProviders,
  type CredentialReadOutcome,
} from "./vault/readers";
export {
  diagnoseMappedAccount,
  extractUnboundVaultKeyName,
  inferVaultFolderLoginSuggestion,
  listResolvedVaultBindings,
  listVaultAccounts,
  mappedAccount,
  parseLoginSecretValue,
  resolveIdpOriginsForOrigin,
  resolveVaultBindingByHandle,
  type MappedAccountDiagnostic,
  type ResolvedVaultBinding,
  type VaultFolderBindingSuggestion,
} from "./vault/bindings";
export {
  listVaultAccountsAsync,
  listVaultKeyNamesForPortal,
  resolveVaultBindingByHandleAsync,
  type PortalVaultKeyDescriptor,
} from "./vault/folder-discovery";
export {
  bindScopedInfisicalKey,
  bindVaultEntryForCli,
  configureInfisicalApiProvider,
  configureInfisicalCliScope,
  readLocalVaultBindingsForCloudSync,
  writeSyncedAccountVaultBindings,
  type SyncedAccountVaultBindingRecord,
} from "./vault/setup";
export {
  ensureVaultProviderConfig,
  inspectVaultHealth,
  verifyVaultHealth,
  type EnsureVaultConfigResult,
} from "./vault/health";
