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
  PlaywrightBrowserRuntime,
  type PlaywrightBrowserRuntimeOptions,
} from "./runtime";
