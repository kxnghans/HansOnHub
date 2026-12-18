export { discoverBrowser, discoverInstalledBrowsers } from "./discovery";
export {
  cleanupStaleLocks,
  inspectStaleProfileLocks,
  isProcessAlive,
  probeCdpEndpoint,
  ProfileBrowserLauncher,
  readRuntimeState,
  type AttachedBrowserHandle,
  type StaleProfileLocksReport,
} from "./launcher";
export {
  BlockedOriginTracker,
  canonicalizeCompanionOrigin,
  ContextPolicyCoordinator,
  isSilentTrackerOrigin,
  mapCdpResourceType,
  mapPlaywrightResourceType,
  PagePolicyInterceptor,
  type BlockedRequestRecord,
} from "./interceptor";
export { ClientTabManager, type OwnedClientTab } from "./tab-manager";
export {
  checkSessionStatus,
  detectPageAuthStatus,
  executeInteraction,
  navigatePage,
  readPage,
  takeScreenshot,
} from "./page-ops";
export {
  DEFAULT_PACE_MIN_INTERVAL_MS,
  InteractionPacer,
  resolvePaceMinIntervalMs,
  type InteractionPacerOptions,
} from "./pacing";
export {
  PlaywrightBrowserRuntime,
  type PlaywrightBrowserRuntimeOptions,
} from "./runtime";
export {
  DEFAULT_MAX_STAGING_FILE_BYTES,
  listProfileStagedFiles,
  MAX_STAGED_CHUNK_BYTES,
  readProfileStagedFileChunk,
  resolveStagedUploadFile,
  sanitizeDownloadFilename,
  saveCapturedDownload,
  type ResolvedStagedUpload,
  type StagedFileChunk,
  type StagedFileEntry,
} from "./staging";
export {
  DEFAULT_KEEPALIVE_INTERVAL_MS,
  SessionKeepAlive,
  type KeepAliveRefreshResult,
  type SessionKeepAliveOptions,
} from "./session-keepalive";
export {
  VAULT_PRESETS,
  buildVaultPresetProvider,
  buildVaultTotpProvider,
  detectInstalledVaultProviders,
  mappedAccount,
  readCredential,
  readCredentialFromProviders,
  readTotpCode,
  readTotpFromProviders,
  type CredentialProvider,
  type DetectedVaultProvider,
  type VaultPresetId,
  type VaultPresetMetadata,
  type VaultPresetOptions,
} from "./credential-provider";
export {
  TakeoverInputEventSchema,
  TakeoverSessionManager,
  type TakeoverFrameSnapshot,
  type TakeoverInputEvent,
  type TakeoverStreamOptions,
} from "./takeover-session";
