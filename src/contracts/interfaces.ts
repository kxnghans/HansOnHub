import type {
  AuditDecision,
  AuditLogRecord,
  BlockedOriginSummary,
  BrowserRuntimeState,
  ClientRecord,
  CreatedClientResult,
  DiscoveredBrowser,
  InteractAction,
  InteractActionType,
  InteractMode,
  InteractResult,
  LaunchProfileOptions,
  NavigateResult,
  NetworkResourceType,
  NodeSettings,
  OriginPolicyRecord,
  PolicyDecision,
  PrivacyExport,
  ProfileRecord,
  ReadPageOptions,
  ReadPageResult,
  ScreenshotOptions,
  ScreenshotResult,
  SessionStatusResult,
  WriteApprovalRecord,
} from "./types";

export interface GrantPolicyParams {
  clientId: string;
  profileId: string;
  origin: string;
  readAllowed: boolean;
  interactMode: InteractMode;
  expiresAt?: string | null;
}

export interface CreateApprovalParams {
  clientId: string;
  profileId: string;
  origin: string;
  actionType: InteractActionType;
  targetSummary: string;
  targetHash: string;
  ttlSeconds?: number;
}

export interface AppendAuditParams {
  clientId?: string | null;
  profileId?: string | null;
  action: string;
  origin?: string | null;
  decision: AuditDecision;
  reasonCode: string;
}

/**
 * Persistence contract implemented by src/core/store.ts over bun:sqlite.
 * Keeps browser session cookies out of SQLite; stores only local control metadata.
 */
export interface IStateStore {
  close(): void;

  // Profiles
  listProfiles(): ProfileRecord[];
  getProfile(profileId: string): ProfileRecord | null;
  createProfile(params: { id?: string; name: string; userDataDir: string }): ProfileRecord;
  deleteProfile(profileId: string): boolean;

  // Clients & hashed bearer tokens
  listClients(): ClientRecord[];
  getClient(clientId: string): ClientRecord | null;
  createClient(name: string): CreatedClientResult;
  ensureExternalClient(clientId: string, name: string): ClientRecord;
  verifyClientToken(bearerToken: string): ClientRecord | null;
  revokeClient(clientId: string): boolean;

  // Origin policies
  listPolicies(filter?: { clientId?: string; profileId?: string; activeOnly?: boolean }): OriginPolicyRecord[];
  getActivePolicy(clientId: string, profileId: string, origin: string): OriginPolicyRecord | null;
  upsertPolicy(params: GrantPolicyParams): OriginPolicyRecord;
  revokePolicy(clientId: string, profileId: string, origin: string): boolean;
  revokePolicyById(policyId: string): boolean;

  // Single-use write approvals
  listApprovals(filter?: { status?: WriteApprovalRecord["status"]; clientId?: string }): WriteApprovalRecord[];
  getApproval(approvalId: string): WriteApprovalRecord | null;
  createApproval(params: CreateApprovalParams): WriteApprovalRecord;
  decideApproval(approvalId: string, decision: "approved" | "denied"): WriteApprovalRecord;
  consumeApproval(params: {
    approvalId: string;
    clientId: string;
    profileId: string;
    origin: string;
    actionType: InteractActionType;
    targetHash: string;
  }): WriteApprovalRecord | null;

  // Minimal audit metadata & privacy controls
  appendAudit(params: AppendAuditParams): AuditLogRecord;
  listAudit(limit?: number): AuditLogRecord[];
  getSettings(): NodeSettings;
  setTelemetryEnabled(enabled: boolean): NodeSettings;
  exportPrivacyData(homeDir: string): PrivacyExport;
  resetGuestData(): void;
}

/**
 * Policy evaluation contract implemented by src/core/policy.ts.
 * Enforces default-deny across navigations, redirects, subframes, popups, and writes.
 */
export interface IPolicyEvaluator {
  normalizeOrigin(urlOrOrigin: string): string | null;
  hashActionTarget(actionType: InteractActionType, selector: string, value?: string, key?: string): string;
  evaluateNavigation(clientId: string, profileId: string, targetUrl: string): PolicyDecision;
  evaluateNetworkRequest(
    clientId: string,
    profileId: string,
    requestUrl: string,
    resourceType: NetworkResourceType
  ): PolicyDecision;
  evaluateInteraction(params: {
    clientId: string;
    profileId: string;
    currentUrl: string;
    actionType: InteractActionType;
    targetHash: string;
    approvalId?: string;
  }): PolicyDecision;
}

/**
 * Browser lifecycle and tab-isolated page execution contract implemented by src/browser/runtime.ts.
 * Manages detached Chromium processes so daemon restarts can reattach without dropping sessions.
 */
export interface IBrowserRuntime {
  discoverBrowser(): Promise<DiscoveredBrowser | null>;
  launchProfile(profileId: string, options?: LaunchProfileOptions): Promise<BrowserRuntimeState>;
  attachProfile(profileId: string): Promise<BrowserRuntimeState | null>;
  getProfileRuntimeStatus(profileId: string): Promise<{
    running: boolean;
    attached: boolean;
    runtime: BrowserRuntimeState | null;
  }>;
  listActiveProfileIds(): Promise<string[]>;
  /** Disconnect CDP clients cleanly without terminating detached Chromium browsers. */
  detachAll(): Promise<void>;
  /** Explicitly terminate the Chromium process owned by a profile. */
  stopProfileBrowser(profileId: string): Promise<boolean>;
  /** Inspect and clean orphaned runtime files or stale browser lock indicators. */
  cleanupStaleLocks(): Promise<{ cleanedProfileIds: string[]; staleLockPaths: string[] }>;

  // Client-scoped, policy-enforced operations on per-client isolated tabs
  navigate(clientId: string, profileId: string, url: string): Promise<NavigateResult>;
  readPage(clientId: string, profileId: string, options?: ReadPageOptions): Promise<ReadPageResult>;
  screenshot(
    clientId: string,
    profileId: string,
    options?: ScreenshotOptions
  ): Promise<ScreenshotResult>;
  sessionStatus(
    clientId: string,
    profileId: string,
    targetOrigin?: string
  ): Promise<SessionStatusResult>;
  interact(
    clientId: string,
    profileId: string,
    action: InteractAction,
    dashboardBaseUrl?: string
  ): Promise<InteractResult>;

  /** Return recently blocked subresource/companion origins for operator visibility. */
  listBlockedOrigins?(filter?: { clientId?: string; profileId?: string }): BlockedOriginSummary[];
  /** Clear tracked blocked subresource/companion origins matching optional scope filters. */
  clearBlockedOrigins?(filter?: { clientId?: string; profileId?: string; origin?: string }): void;
}

/**
 * Running local loopback daemon handle implemented by src/server/daemon.ts.
 */
export interface IDaemonServer {
  readonly host: string;
  readonly port: number;
  readonly homeDir: string;
  readonly adminToken: string;
  start(): Promise<void>;
  stop(options?: { stopBrowsers?: boolean }): Promise<void>;
}
