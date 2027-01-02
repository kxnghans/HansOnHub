import type { PopupPolicyDecision } from "@hansonhub/policy";
import type { ProfileRuntimeState } from "../../packages/contracts/src/profile-runtime-state";
import type { TakeoverVaultRequest, TakeoverVaultResult } from "../browser/takeover-vault";
import type { ResolvedVaultBinding } from "../browser/vault/bindings";
import type { ControlStore } from "../core/controls";
import type {
  AgentAuthBlockerPayload,
  AgentSecretsPolicyDecision,
  ApprovalReviewScreenshotResult,
  SetViewportOptions,
  SetViewportResult,
} from "./agent-secrets";
import type { Recovery } from "../core/recovery";
import type {
  TakeoverBandwidthProfile,
  TakeoverFrameQueryOptions,
  TakeoverFrameSnapshot,
  TakeoverInputEvent,
  TakeoverMode,
  TakeoverStreamOptions,
  TakeoverUnchangedFrame,
} from "../browser/takeover-session";
import type {
  PolicyCascadeLevel,
  PolicyCascadeRule,
  PolicyChangeRequestRecord,
  PolicyChangeRequestStatus,
  SettingChangeRequestRecord,
  SettingChangeTarget,
} from "./policy-cascade";
import type {
  ActionCategory,
  ActionRuleMap,
  AuditDecision,
  AuditLogRecord,
  BlockedOriginSummary,
  BrowserKind,
  BrowserRuntimeState,
  ClientRecord,
  ClientScopeMode,
  CreatedClientResult,
  DiscoveredBrowser,
  InteractAction,
  InteractActionType,
  InteractMode,
  InteractResult,
  InspectPageOptions,
  InspectPageResult,
  LaunchProfileOptions,
  NavigateOptions,
  NavigateResult,
  NetworkResourceType,
  NodeSettings,
  OpenTabOptions,
  OpenTabResult,
  OriginPolicyRecord,
  PermissionTier,
  PolicyDecision,
  PrivacyExport,
  ProfileBrowseMode,
  ProfileRecord,
  ReadPageOptions,
  ReadPageResult,
  ScreenshotOptions,
  ScreenshotResult,
  SessionStatusResult,
  WriteApprovalRecord,
} from "./types";

export interface CreateProfileParams {
  profileDirectory?: string;
  id?: string;
  name: string;
  userDataDir: string;
  autoLaunch?: boolean;
  isProtected?: boolean;
  browseMode?: ProfileBrowseMode;
  stagingEnabled?: boolean;
  unmanaged?: boolean;
  cdpUrl?: string | null;
}

export interface UpdateProfileParams {
  name?: string;
  autoLaunch?: boolean;
  isProtected?: boolean;
  browseMode?: ProfileBrowseMode;
  stagingEnabled?: boolean;
}

export interface GrantPolicyParams {
  grantedBy?: "agent" | "operator";
  preserveLocalRules?: boolean;
  preserveActionRules?: boolean;
  preserveExpiresAt?: boolean;
  clientId: string;
  profileId: string;
  origin: string;
  readAllowed: boolean;
  interactMode: InteractMode;
  actionRules?: ActionRuleMap;
  expiresAt?: string | null;
}

export interface UpdatePolicyTierParams {
  clientId: string;
  profileId: string;
  origin: string;
  readAllowed: boolean;
  interactMode: InteractMode;
  actionRules?: ActionRuleMap;
}

export interface ConvertPolicyScopeParams {
  profileId: string;
  fromOrigin: string;
  toOrigin: string;
  clientIds?: string[];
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

export type AuditDecisionFilter = "all" | "allowed" | "pending" | "blocked";

export interface AuditCursor {
  ts: string;
  id: string;
}

export interface AuditPageOptions {
  limit?: number;
  beforeTs?: string;
  beforeId?: string;
  decision?: AuditDecisionFilter;
}

export interface AuditPageResult {
  auditLogs: AuditLogRecord[];
  nextCursor: AuditCursor | null;
  hasMore: boolean;
}

export interface AuditCounts {
  all: number;
  allowed: number;
  pending: number;
  blocked: number;
}

/**
 * Persistence contract implemented by src/core/store.ts over bun:sqlite.
 * Keeps browser session cookies out of SQLite; stores only local control metadata.
 */
export interface AgentTabRecord {
  tabId: string;
  profileId: string;
  clientId: string;
  targetId: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface IStateStore {
  controls?: ControlStore;
  recovery?: Recovery;
  pinBrowser?(id:string, kind:BrowserKind, browserPath?:string): void;
  loadBlocked?(since: string): BlockedOriginSummary[];
  saveBlocked?(entry: BlockedOriginSummary, since: string, cap: number): void;
  clearBlocked?(filter?: {clientId?: string; profileId?: string; origin?: string}): void;
  hasCompanion?(parent: OriginPolicyRecord, origin: string, resource: string): boolean;
  close(): void;

  // Profiles
  listProfiles(): ProfileRecord[];
  getProfile(profileId: string): ProfileRecord | null;
  createProfile(params: CreateProfileParams): ProfileRecord;
  updateProfile(profileId: string, patch: UpdateProfileParams): ProfileRecord;
  deleteProfile(profileId: string): boolean;

  // Clients & hashed bearer tokens
  listClients(): ClientRecord[];
  getClient(clientId: string): ClientRecord | null;
  createClient(name: string, scopeMode?: ClientScopeMode): CreatedClientResult;
  rotateClientToken(clientId: string): CreatedClientResult;
  setClientScope(clientId: string, scopeMode: ClientScopeMode): ClientRecord;
  renameClient?(clientId: string, name: string): ClientRecord | null;
  ensureExternalClient(clientId: string, name: string): ClientRecord;
  verifyClientToken(bearerToken: string): ClientRecord | null;
  revokeClient(clientId: string): boolean;

  // Origin policies
  listPolicies(filter?: { clientId?: string; profileId?: string; activeOnly?: boolean }): OriginPolicyRecord[];
  getActivePolicy(clientId: string, profileId: string, origin: string): OriginPolicyRecord | null;
  upsertPolicy(params: GrantPolicyParams): OriginPolicyRecord;
  updatePolicyTier(params: UpdatePolicyTierParams): OriginPolicyRecord;
  convertPolicyScope?(params: ConvertPolicyScopeParams): OriginPolicyRecord[];
  revokePolicy(clientId: string, profileId: string, origin: string): boolean;
  revokePolicyById(policyId: string): boolean;

  // Single-use write approvals
  listApprovals(filter?: { status?: WriteApprovalRecord["status"]; clientId?: string }): WriteApprovalRecord[];
  getApproval(approvalId: string): WriteApprovalRecord | null;
  createApproval(params: CreateApprovalParams): WriteApprovalRecord;
  remembers?(policy:OriginPolicyRecord,origin:string,target:string):boolean;
  rememberWorkflow?(id:string):WriteApprovalRecord;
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
  runtimeCounts?(): { watchdogRestartsLastHour: number; cdpTimeoutsLast15m: number; lastRestart: string | null };
  listAudit(limit?: number): AuditLogRecord[];
  listAuditPage?(options?: AuditPageOptions): AuditPageResult;
  countAuditByDecision?(): AuditCounts;
  getSettings(): NodeSettings;
  setAgentControls?(enabled: boolean, expiresAt: string | null): NodeSettings;
  setHeadlessMode?(enabled: boolean): NodeSettings;
  addReviewedSite(policies: GrantPolicyParams[]): void;
  applyPolicyPreset(policies: GrantPolicyParams[], presetId?: string): OriginPolicyRecord[];
  tryGrantAgentSite?(clientId: string, profileId: string, origin: string): OriginPolicyRecord | null;
  quarantineProposal?(kind: "policy" | "setting", id: string, reason: string): void;
  setTelemetryEnabled(enabled: boolean): NodeSettings;
  getKeepAwake(): boolean;
  setKeepAwake(enabled: boolean): NodeSettings;
  getPaused(): boolean;
  setPaused(paused: boolean): NodeSettings;
  setRemotePaused(paused: boolean): void;
  getDefaultActionRules(): ActionRuleMap;
  setDefaultActionRules(rules: ActionRuleMap): NodeSettings;
  exportPrivacyData(homeDir: string): PrivacyExport;
  resetGuestData(): void;
  pruneExpiredRequests?(retentionDays?: number): { expiredCount: number; prunedCount: number };
  checkpointWal?(): void;

  // 5-level deny-wins policy cascade & out-of-band proposals
  listPolicyCascadeRules?(filter?: { activeOnly?: boolean }): PolicyCascadeRule[];
  upsertPolicyCascadeRule?(params: {
    id?: string;
    scopeLevel: PolicyCascadeLevel;
    nodeId?: string | null;
    profileId?: string | null;
    origin?: string | null;
    actionCategory?: ActionCategory | null;
    tier: "auto" | "ask" | "block";
    locked?: boolean;
    note?: string | null;
  }): PolicyCascadeRule;
  revokePolicyCascadeRule?(ruleId: string): boolean;
  listPolicyChangeRequests?(filter?: { status?: PolicyChangeRequestStatus; forUpload?: boolean }): PolicyChangeRequestRecord[];
  createPolicyChangeRequest?(params: {
    clientId: string;
    profileId: string;
    origin: string;
    actionCategory?: ActionCategory | null;
    requestedTier: "auto" | "ask" | "block";
    reason: string;
    ttlSeconds?: number;
    nodeId?: string | null;
  }): PolicyChangeRequestRecord;
  decidePolicyChangeRequest?(
    requestId: string,
    decision: "approved" | "denied",
    grantedTier?: PermissionTier,
    source?: "elicitation"
  ): PolicyChangeRequestRecord;
  listSettingChangeRequests?(filter?: { status?: PolicyChangeRequestStatus; forUpload?: boolean }): SettingChangeRequestRecord[];
  createSettingChangeRequest?(params: {
    clientId: string;
    setting: SettingChangeTarget;
    profileId?: string | null;
    requestedValue: boolean;
    reason: string;
    ttlSeconds?: number;
  }): SettingChangeRequestRecord;
  decideSettingChangeRequest?(
    requestId: string,
    decision: "approved" | "denied"
  ): SettingChangeRequestRecord;

  // Durable agent tab ownership across daemon restarts (Principle #7)
  listAgentTabs?(filter?: { profileId?: string; clientId?: string }): AgentTabRecord[];
  upsertAgentTab?(params: {
    tabId: string;
    profileId: string;
    clientId: string;
    targetId: string;
    isActive?: boolean;
  }): void;
  setActiveAgentTab?(profileId: string, clientId: string, tabId: string): void;
  deleteAgentTab?(tabId: string): void;
}

/**
 * Policy evaluation contract implemented by src/core/policy.ts.
 * Enforces default-deny across navigations, redirects, subframes, popups, and writes.
 */
export interface IPolicyEvaluator {
  evaluatePopups?(clientId: string, profileId: string, origin: string): PopupPolicyDecision;
  normalizeOrigin(urlOrOrigin: string): string | null;
  hashActionTarget(
    actionType: InteractActionType,
    selector: string,
    value?: string,
    key?: string,
    target?: {
      x?: number;
      y?: number;
      toX?: number;
      toY?: number;
      toRef?: string;
      toSelector?: string;
      toText?: string;
      text?: string;
      button?: "left" | "right" | "middle";
      modifiers?: readonly string[];
      fields?: readonly unknown[];
      expression?: string;
      promptText?: string;
    }
  ): string;
  evaluateNavigation(clientId: string, profileId: string, targetUrl: string): PolicyDecision;
  evaluateScreenshot?(clientId: string, profileId: string, currentUrl: string): PolicyDecision;
  evaluateAgentSecretsSignIn?(
    clientId: string,
    profileId: string,
    origin: string
  ): AgentSecretsPolicyDecision;
  evaluateAgentPayments?(
    clientId: string,
    profileId: string,
    origin: string
  ): AgentSecretsPolicyDecision;
  evaluateNetworkRequest(
    clientId: string,
    profileId: string,
    requestUrl: string,
    resourceType: NetworkResourceType,
    parentUrl?: string
  ): PolicyDecision;
  /**
   * Return true when the client/profile requires Strict-Mode allowlist isolation (full subresource
   * `Fetch.enable`, worker/OOPIF target guards, ServiceWorker isolation, and WebSocket routing).
   * When false (normal Opt-Out browsing on non-protected profiles), agent tabs keep Chrome's
   * native JS runtime, workers, ServiceWorkers, WebSockets, and subresources untouched while still
   * enforcing Document-level SSRF / explicit-Block navigation guards and tool-layer Hub Controls.
   */
  requiresStrictIsolation?(clientId: string, profileId: string, origin?: string | null): boolean;
  evaluateInteraction(params: {
    clientId: string;
    profileId: string;
    currentUrl: string;
    actionType: InteractActionType;
    targetHash: string;
    approvalId?: string;
    actionCategory?: ActionCategory;
  }): PolicyDecision;
}

/**
 * Browser lifecycle and tab-isolated page execution contract implemented by src/browser/runtime.ts.
 * Manages detached Chromium processes so daemon restarts can reattach without dropping sessions.
 */
export interface IBrowserRuntime {
  onActivity?: (active:boolean)=>void;
  setPendingRequestHandler?(handler: (() => void) | undefined): void;
  takeoverVault?(id: string, request: TakeoverVaultRequest): Promise<TakeoverVaultResult>;
  autofill?(id:string,origin:string):Promise<void>;
  takeOver?(
    profileId: string,
    confirm: boolean,
    origin?: string,
    options?: {
      remote?: boolean;
      mode?: TakeoverMode;
      bandwidthProfile?: TakeoverBandwidthProfile;
      handoffId?: string;
      lockId?: string;
      sessionId?: string;
      force?: boolean;
      viewport?: { width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean };
    },
  ): Promise<TakeoverFrameSnapshot | undefined | void>;
  getTakeoverTargetId?(profileId: string): Promise<string | undefined>;
  authorizeDiagnostics?(clientId: string, profileId: string, binding: string): void;
  acknowledgeInterruption?(clientId: string, profileId: string, opId: string): void;
  getProfileRuntimeState?(profileId: string): ProfileRuntimeState | undefined;
  closeActiveSession?(profileId: string, pageId: string): Promise<void>;
  getWatchStatus?(profileId: string): { host?: string; headless: boolean; tabCount: number } | undefined;
  getAttachedBrowserKind?(profileId: string): BrowserKind | undefined;
  getTakeoverStreamMode?(profileId: string): TakeoverMode | null;
  getTakeoverSessionGeneration?(profileId: string): number | null;
  startTakeoverStream?(profileId: string, options?: TakeoverStreamOptions): Promise<TakeoverFrameSnapshot>;
  getTakeoverFrame?(
    profileId: string,
    options?: TakeoverFrameQueryOptions
  ): Promise<TakeoverFrameSnapshot | TakeoverUnchangedFrame | null>;
  setTakeoverMode?(
    profileId: string,
    mode: TakeoverMode,
    options?: {
      operatorId?: string;
      lockId?: string;
      sessionId?: string;
      force?: boolean;
      bandwidthProfile?: TakeoverBandwidthProfile;
      viewport?: { width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean };
    }
  ): Promise<{
    profileId: string;
    mode: TakeoverMode;
    paused?: boolean;
    pending?: string | null;
    origin?: string;
    suspendedAgents: boolean;
    lockId?: string;
    lockExpiresAt?: string;
    frame?: TakeoverFrameSnapshot | null;
  }>;
  setTakeoverBandwidth?(
    profileId: string,
    profile: TakeoverBandwidthProfile,
    options?: { lockId?: string; sessionId?: string; operatorId?: string; force?: boolean }
  ): Promise<{
    bandwidthProfile?: TakeoverBandwidthProfile;
    quality: number;
    maxWidth: number;
    maxHeight: number;
    everyNthFrame?: number;
    minFrameIntervalMs?: number;
  }>;
  sendTakeoverInput?(
    profileId: string,
    event: TakeoverInputEvent,
    options?: { lockId?: string; sessionId?: string; operatorId?: string; force?: boolean }
  ): Promise<TakeoverFrameSnapshot | null | void>;
  stopTakeoverStream?(
    profileId: string,
    options?: {
      lockId?: string;
      sessionId?: string;
      operatorId?: string;
      force?: boolean;
      releasePause?: boolean;
    }
  ): Promise<void>;
  hasActiveTakeover?(): boolean;
  hasActiveBackgroundWork?(): boolean;
  resumeProfile?(profileId: string, pending: string|null, origin?: string, options?: { force?: boolean; lockId?: string; sessionId?: string; ackPending?: string }): Promise<void>;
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
  detachAll(options?: { preserveTabs?: boolean }): Promise<void>;
  /** Explicitly terminate the Chromium process owned by a profile. */
  stopProfileBrowser(profileId: string): Promise<boolean>;
  /** Inspect and clean orphaned runtime files or stale browser lock indicators. */
  cleanupStaleLocks(): Promise<{ cleanedProfileIds: string[]; staleLockPaths: string[] }>;

  // Client-scoped, policy-enforced operations on per-client isolated tabs
  navigate(clientId: string, profileId: string, url: string, options?: NavigateOptions): Promise<NavigateResult>;
  readPage(clientId: string, profileId: string, options?: ReadPageOptions): Promise<ReadPageResult>;
  inspectPage?(clientId: string, profileId: string, options?: InspectPageOptions): Promise<InspectPageResult>;
  screenshot(
    clientId: string,
    profileId: string,
    options?: ScreenshotOptions
  ): Promise<ScreenshotResult>;
  sessionStatus(
    clientId: string,
    profileId: string,
    targetOrigin?: string,
    target?: Pick<ReadPageOptions, "tabId" | "popupIndex">
  ): Promise<SessionStatusResult>;
  interact(
    clientId: string,
    profileId: string,
    action: InteractAction,
    dashboardBaseUrl?: string
  ): Promise<InteractResult>;

  /** Return recently blocked subresource/companion origins for operator visibility. */
  localErrors?(profileId: string): {consoleErrors:number; networkErrors:number};
  listBlockedOrigins?(filter?: { clientId?: string; profileId?: string; includeTrackers?: boolean }): BlockedOriginSummary[];
  /** Clear tracked blocked subresource/companion origins matching optional scope filters. */
  clearBlockedOrigins?(filter?: { clientId?: string; profileId?: string; origin?: string }): void;
  /** Clear cookies and site storage for one canonical origin via CDP `Storage.clearDataForOrigin`. */
  clearOriginStorage?(profileId: string, origin: string): Promise<void>;
  /** Detach CDP connection for one profile without terminating an unmanaged browser process. */
  detachProfile?(profileId: string): Promise<void>;
  /** Built-in viewport resize (always allowed, no permission toggle). */
  setViewport?(
    clientId: string,
    profileId: string,
    options: SetViewportOptions
  ): Promise<SetViewportResult>;
  /** Safe structured diagnostics; foreign tabs never expose identifiers, origins or titles. */
  listBlockingTabs?(
    clientId: string,
    profileId: string
  ): Promise<
    Array<{
      category: "another_client" | "extra_owned_tab" | "operator_tab_or_popup";
      isPopup?: boolean;
      tabId?: string;
    }>
  >;
  listTabs?(clientId: string, profileId: string): Promise<{
    tabs: Array<{ tabId: string; origin: string; active: boolean }>;
    unownedTabs?: Array<{ tabId: string; origin: string | null; idle: boolean }>;
  }>;
  openTab?(
    clientId: string,
    profileId: string,
    url: string,
    options?: OpenTabOptions,
  ): Promise<OpenTabResult>;
  switchTab?(
    clientId: string,
    profileId: string,
    tabId: string,
    options?: { focus?: boolean }
  ): Promise<{
    tabId: string; origin: string; active: true; focused?: boolean;
  }>;
  closeTab?(
    clientId: string,
    profileId: string,
    tabId: string,
    options?: { confirmUnowned?: boolean; expectedOrigin?: string }
  ): Promise<{
    closed: true;
    activeTabId: string | null;
    unowned?: boolean;
  }>;
  /** Policy-guarded profile browser restart, visibility switch, or non-destructive self-heal (`mode: "recover"`). */
  restartProfileForClient?(
    clientId: string,
    profileId: string,
    options?: { mode?: "headed" | "headless" | "restart" | "stop" | "recover" }
  ): Promise<{
    profileId: string;
    mode: "headed" | "headless" | "stopped" | "recovered";
    headless: boolean | null;
    restarted: boolean;
    message: string;
    healed?: string[];
    flushCompleted?: boolean;
    restoredTabCount?: number;
    skippedTabCount?: number;
    failedTabCount?: number;
    tabIdMap?: Record<string, string>;
  }>;
  /** Lazy on-demand screenshot captured ONLY when operator taps Review on a pending Ask approval. */
  captureApprovalReviewScreenshot?(
    clientId: string,
    profileId: string,
    expectedOrigin: string,
    approvalId: string
  ): Promise<ApprovalReviewScreenshotResult>;
  /** Operator-approved first login on an already owned tab. No binding is persisted by the runtime. */
  verifyVaultLogin?(
    clientId: string, profileId: string, binding: ResolvedVaultBinding,
    current: () => boolean,
  ): Promise<boolean>;
  /** Origin-bound agent sign-in using local vault descriptors & smart heuristic detector. */
  signInWithVault?(
    clientId: string,
    profileId: string,
    origin: string,
    options?: { tabId?: string; accountHandle?: string; username?: string; challengeId?: string; dashboardBaseUrl?: string }
  ): Promise<AgentAuthBlockerPayload>;
  /** Origin-bound secret insertion into a matched input without returning raw secret values. */
  insertVaultSecret?(
    clientId: string,
    profileId: string,
    origin: string,
    secretHandle: string,
    options?: { tabId?: string; ref?: string; selector?: string; challengeId?: string; dashboardBaseUrl?: string }
  ): Promise<AgentAuthBlockerPayload>;
  /** Blind payment card/wallet fill — governed by Payments control (`Ask` confirms in Portal; `Allow` fills directly; never clicks Pay). */
  fillPaymentMethod?(
    clientId: string,
    profileId: string,
    origin: string,
    paymentHandle: string,
    options?: { tabId?: string; challengeId?: string; amountHint?: string; merchantHint?: string; dashboardBaseUrl?: string }
  ): Promise<{
    status: "payment_filled" | "consent_required" | "handoff_required" | "vault_locked" | "blocked";
    challenge_id: string | null;
    origin: string;
    summary: string;
    next_action: string;
    takeover_url: string;
    tabId?: string;
    filled_fields?: string[];
  }>;
  /** Submit a one-time code for an active, origin-bound sign-in challenge. */
  submitAuthOtp?(
    clientId: string,
    challengeId: string,
    code: string,
    options?: { dashboardBaseUrl?: string }
  ): Promise<AgentAuthBlockerPayload>;
  /** Hard-terminate a live sign-in/secret challenge so it can never be resumed or replayed. */
  nextVerificationWait?(clientId: string, profileId: string, id: string): number | undefined;
  waitForVerification?(clientId: string, profileId: string, id: string, signal: AbortSignal): Promise<"check" | "stopped">;
  listAuthChallenges?(): ReadonlyArray<Record<string, unknown>>;
  respondAuthChallenge?(
    challengeId: string,
    payload: { action?: string; code?: string; encryptedCode?: string; viaRelay?: boolean; expectedClientId?: string; accountHandle?: string; accountHandles?: string[]; secretHandle?: string; rememberAccount?: boolean; resolvedBySurface?: "chat" | "portal" }
  ): Promise<{ ok: boolean; status: string; challengeId: string; alreadyResolved?: boolean; resolvedBySurface?: "chat" | "portal" }>;
  /** Terminal or approved outcome of a dual-surface challenge (`null` while still pending). */
  getAuthChallengeResolution?(challengeId: string): { state: string; resolvedBySurface?: "chat" | "portal" } | null;
  cancelAuthChallenge?(challengeId: string): boolean;
  clearTakeoverHandoff?(handoffId: string, scope: { clientId: string; profileId: string }): boolean;
  /** Hard-terminate all active auth challenges for a revoked or disabled client. */
  revokeClientAuthChallenges?(clientId: string): number;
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
  stop(options?: { stopBrowsers?: boolean; reason?: "operator" | "watchdog" }): Promise<void>;
}
