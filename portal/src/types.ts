import type {
  ChallengeDeliverySurface,
  ChallengeResolvedSurface,
  CompleteFormPayload,
  VerificationGuidance,
} from "@hansonhub/contracts/agent-secrets";
import type {
  BrowserPermissionPrompt,
  TakeoverDialogPrompt,
} from "@hansonhub/contracts/relay";
import type { VaultSetupPurpose } from "../../src/contracts/vault-setup";
import type { Controls, TriStateControlMode } from "../../src/contracts/controls";
import type { CompanionPreset } from "../../src/contracts/presets";
import type { PermissionTier as SharedPermissionTier, VaultHealthState } from "../../src/contracts/types";

export type PortalMode = "local" | "cloud";
export type CloudEnvKey = "prod" | "qa";
export type Navigate=(page:PortalPage,section?:string,device?:string,client?:string)=>void;
export type PortalPage = "workspace" | "billing" | "privacy" | "account" | "oauth" | "pair";
export type ThemeMode = "system" | "light" | "dark";
export type PermissionTier = SharedPermissionTier;
export type PermissionsPreset = "block" | "custom" | "ask" | "allow";
export type TriStatePermission = TriStateControlMode;
export type DomainAuthState = "signed_in" | "signed_out" | "unknown";
export type PortalSettingKey = "autoLaunch" | "stagingEnabled" | "keepAwake" | "telemetry_enabled";

export interface PresetSelection {
  clientIds: string[];
  profileId: string;
  nodeId?: string;
  preset: CompanionPreset;
  interactMode: PortalOriginPolicy["interactMode"];
}

export interface PortalHubControls {
  agentAutoApprove: boolean;
  agentAutoApproveExpiresAt: string | null;
  autoLaunch: boolean;
  headlessMode: boolean;
  fileStaging: boolean;
  keepAwake: boolean;
}

export type PortalVaultHealthState = VaultHealthState;

export interface PortalDetectedVault {
  diagnostic?: "runtime_error" | "unauthenticated";
  id: string;
  label: string;
  installed: boolean;
  state?: PortalVaultHealthState;
  configured?: boolean;
  mappedCount?: number;
  verification?: "verified" | "locked" | "disconnected" | "unverified";
  custom?: boolean;
  setupHint?: string;
}

export interface PortalVaultKeySummary {
  vault: string;
  key: string;
  folder?: string;
  boundOrigins: string[];
  canBind?: true;
}

export interface PortalSkillItem {
  name: string;
  description: string;
  scope: string;
  version: string;
  revision: string;
  trustLabel: "[TRUSTED HANSONHUB SKILL]" | "[USER-AUTHORED PLAYBOOK]";
  files: string[];
  content?: string;
}

export interface PortalUpdateSummary {
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
}

export interface PortalDetectedPayment {
  diagnostic?: "runtime_error" | "unauthenticated";
  id: string;
  label: string;
  installed: boolean;
  state?: PortalVaultHealthState;
  configured?: boolean;
  cardCount?: number;
  verification?: "verified" | "locked" | "disconnected" | "unverified";
  custom?: boolean;
  setupHint?: string;
}

export interface PortalStatusSummary {
  connected: boolean;
  mode: PortalMode;
  version: string;
  endpoint: string;
  paused: boolean;
  telemetryEnabled: boolean;
  rssMb?: number;
  planTier?: string;
  maxActiveNodes?: number;
  maxProfilesPerNode?: number;
  monthlyCallsUsed?: number;
  monthlyCallCap?: number;
  relayPeriodStart?: string | null;
  stripeStatus?: string | null;
  detectedVaults?: PortalDetectedVault[];
  detectedPayments?: PortalDetectedPayment[];
  /** Canonical account-level Global Hub controls from migration 0030 (`operator_accounts.hub_controls`). */
  accountHubControls?: ControlState["controls"]["hub"] | null;
  accountHubControlsRevision?: number | null;
  runtimeWarning?: string;
  notificationSyncWarning?: string | null;
  update?: PortalUpdateSummary | null;
}

export interface PortalAccountInfo {
  id: string | null;
  email: string | null;
  displayName: string;
  username: string;
  providers: string[];
  hasPassword: boolean;
  createdAt: string | null;
}

export interface PortalSubscriptionInfo {
  active: boolean;
  /** False when the adapter could not establish subscription state. */
  stateKnown?: boolean;
  status: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
  pauseResumesAt: string | null;
}

export interface PortalWaitlistEntry {
  planTier: string;
  createdAt: string;
}

export interface UsageDayBucket {
  dayIndex: number;
  date: string;
  prevDate: string;
  currentCalls: number;
  prevCalls: number;
}

export interface PortalUsageAnalytics {
  days: number;
  daily: UsageDayBucket[];
  decisions: {
    autoReads: number;
    approvedWrites: number;
    blocked: number;
  };
  topClients: Array<{ clientId: string; calls: number }>;
  topOrigins: Array<{ origin: string; calls: number }>;
}

export interface PortalNode {
  liveStatusUnavailable?: boolean;
  vaultStates?: import("@hansonhub/contracts/provider-issues").LiveVault[];
  vaults?: PortalDetectedVault[];
  issues?: import("@hansonhub/contracts/provider-issues").ProviderIssue[];
  serviceUpdate?: import("@hansonhub/contracts/relay-protocol").ServiceUpdateSnapshot;
  loginService?: "installed" | "missing" | "opted_out";
  id: string;
  name: string;
  platform: string;
  daemonVersion: string;
  status: string;
  transport: string;
  /** Operator-defined device routing priority (1 = highest). */
  priority?: number;
  lastSeenAt: string | null;
  pairingTokenExpiresAt?: string | null;
  keepAwake?: boolean;
  /** True when this device is an off-the-grid peer monitored by the local daemon. */
  isPeer?: boolean;
  /** Reachable local, Tailscale, or custom tunnel URL for an off-the-grid peer. */
  peerUrl?: string;
  profilesCount?: number;
  clientsCount?: number;
  hasAdminToken?: boolean;
}

export interface PortalProfile {
  runtimeState?: import("@hansonhub/contracts/profile-runtime-state").ProfileRuntimeState;
  local?: { unmanaged: boolean; browserKind?: string; fallback?: boolean; consoleErrors: number; networkErrors:number };
  groupSubdomains?:boolean;
  loginOrigin?:string;
  recovery?: { paused: boolean; pending: string | null; origin?: string | null; pausedAt?: string | null; recordedAt?: string | null };
  browserRunning?: boolean;
  lastReportedRunning?: boolean;
  watchHost?: string;
  headless?: boolean;
  tabCount?: number;
  browserKind?: string;
  streamMode?: TakeoverMode | null;
  updatedAt?: string | null;
  id: string;
  nodeId?: string;
  name: string;
  healthStatus: string;
  isProtected?: boolean;
  browseMode?: string;
  autoLaunch?: boolean;
  stagingEnabled?: boolean;
}

export interface PortalProfileDomain {
  nodeId?: string;
  profileId: string;
  origin: string;
  authState: DomainAuthState;
  lastSeenAt: string | null;
}

export interface PortalClient {
  id: string;
  nodeId?: string;
  name: string;
  tokenPrefix?: string;
  revokedAt: string | null;
}

export interface PortalOriginPolicy {
  grantedBy?: "operator" | "agent";
  id: string;
  nodeId?: string;
  clientId: string;
  profileId: string;
  origin: string;
  readAllowed: boolean;
  interactMode: "deny" | "approve" | "allow";
  actionRules?: Record<string, PermissionTier>;
  expiresAt?: string | null;
  revokedAt: string | null;
}

export interface PortalApproval {
  id: string;
  nodeId?: string;
  clientId: string;
  profileId: string;
  origin: string;
  actionType: string;
  challengeKind?: string | null;
  targetSummary: string;
  status: string;
  createdAt?: string | null;
  expiresAt: string;
}

export interface ApprovalReviewScreenshot {
  approvalId?: string;
  mimeType: string;
  base64: string;
  width?: number;
  height?: number;
  url?: string;
  capturedAt?: string;
}

export interface PortalVaultItemChoice {
  id: string;
  label: string;
  username?: string;
  origin?: string;
  vaultId: string;
  vaultName: string;
  maskedPreview?: string;
}

export interface PortalLiveChallengeBase {
  id: string;
  nodeId?: string;
  profileId?: string;
  profileName?: string;
  clientId?: string;
  clientName?: string;
  origin?: string;
  createdAt?: string | null;
  expiresAt?: string;
  status?: "pending" | "resolved" | "canceled" | "cancelled" | "expired";
  /** Ephemeral RSA-OAEP public key advertised by the local node for E2EE portal-typed secrets. */
  e2eePublicKey?: JsonWebKey;
  deliverySurface?: ChallengeDeliverySurface;
  resolvedBySurface?: ChallengeResolvedSurface;
}

export type PortalLiveChallenge =
  | (PortalLiveChallengeBase & {
      kind: "takeover_handoff";
      profileId: string;
      origin: string;
    })
  | (PortalLiveChallengeBase & Partial<VerificationGuidance> & {
      kind: "otp";
      domain: string;
      hint?: string;
      digits?: number;
    })
  | (PortalLiveChallengeBase & {
      kind: "account_select";
      domain: string;
      accounts: PortalVaultItemChoice[];
      multiSelect?: boolean;
      rememberOrigin?: string;
    })
  | (PortalLiveChallengeBase & {
      kind: "secret_insert";
      domain: string;
      secretId: string;
      secretLabel: string;
      vaultName?: string;
      maskedPreview?: string;
    })
  | (PortalLiveChallengeBase & {
      kind: "secret_select";
      domain: string;
      secrets: PortalVaultItemChoice[];
    })
  | (PortalLiveChallengeBase & {
      kind: "qr_link";
      vetted: boolean;
      actionLabel?: string;
      url: string;
      host?: string;
      qrDataUrl?: string;
    })
  | (PortalLiveChallengeBase & {
      kind: "qr_opaque";
      title?: string;
      host: string;
      qrDataUrl?: string;
    })
  | (PortalLiveChallengeBase & Partial<VerificationGuidance> & {
      kind: "phone_push";
      domain?: string;
      promptText: string;
      challengeNumber?: string;
      appName?: string;
    })
  | (PortalLiveChallengeBase & {
      kind: "auto_launch";
      nodeName: string;
      browserName: string;
      profileName: string;
      promptText?: string;
      operation?: string;
    })
  | (PortalLiveChallengeBase & {
      kind: "payment_fill";
      domain: string;
      paymentHandle: string;
      provider: string;
      brand: string;
      last4: string;
      expMonth: string;
      expYear: string;
      label: string;
      amountHint?: string;
      merchantHint?: string;
    })
  | (PortalLiveChallengeBase & {
      kind: "complete_form";
      domain: string;
      completeForm: CompleteFormPayload;
    });

export interface ChallengeResponsePayload {
  decision: "approve" | "deny" | "submit" | "cancel";
  code?: string;
  /** Optional WebCrypto RSA-OAEP encrypted payload (base64url) so relays never see typed codes/passwords. */
  encryptedCode?: string;
  /** Compact 5-part JWE (`RSA-OAEP-256` + `A256GCM`) carrying E2EE `complete_form` values. */
  sealedFormValues?: string;
  saveToVault?: boolean;
  resolvedBySurface?: ChallengeResolvedSurface;
  selectedIds?: string[];
  selectedId?: string;
  rememberAccount?: boolean;
}

export interface PortalPolicyProposal {
  id: string;
  nodeId?: string | null;
  clientId: string;
  profileId: string;
  origin: string;
  actionCategory: string | null;
  requestedTier: PermissionTier;
  decidedTier?: PermissionTier | null;
  reason: string;
  status: string;
  createdAt?: string | null;
  expiresAt: string;
}

export interface PortalSettingProposal {
  id: string;
  nodeId?: string | null;
  clientId: string;
  setting: PortalSettingKey;
  profileId: string | null;
  requestedValue: boolean;
  reason: string;
  status: string;
  createdAt?: string | null;
  expiresAt: string;
}

export interface PortalBlockedOrigin {
  nodeId?: string;
  clientId: string;
  profileId: string;
  origin: string;
  resourceTypes?: string[];
  isTracker?: boolean;
  count: number;
  lastSeenAt: string;
}

export interface PortalAuditEvent {
  nodeId?:string;
  profileId?:string|null;
  id: string;
  ts: string;
  action: string;
  origin: string | null;
  decision: string;
  reasonCode: string;
  clientId?: string | null;
}

export type PortalAuditFilter = "all" | "allowed" | "pending" | "blocked";

export interface PortalAuditCursor {
  ts: string;
  id: string;
}

export interface PortalAuditPageOptions {
  limit?: number;
  cursor?: PortalAuditCursor | null;
  filter?: PortalAuditFilter;
  signal?: AbortSignal;
}

export interface PortalAuditPageResult {
  entries: PortalAuditEvent[];
  nextCursor: PortalAuditCursor | null;
  hasMore: boolean;
}

export interface PortalAuditCounts {
  all: number;
  allowed?: number;
  pending?: number;
  blocked?: number;
}

export interface PortalAuthState {
  requiresSignIn: boolean;
  email: string | null;
  prefillEmail?: string | null;
  env: CloudEnvKey;
  googleEnabled: boolean;
  githubEnabled: boolean;
}

export interface PortalOwnedDevicePairing {
  id: string;
  nodeId: string;
  nodeName: string;
  requestedNodeName?: string;
  platform: string;
  daemonVersion: string;
  clientIp: string | null;
  clientGeo: string | null;
  codeHint: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface PortalSnapshot {
  status: PortalStatusSummary;
  hubControls: PortalHubControls;
  auth: PortalAuthState;
  account: PortalAccountInfo;
  subscription: PortalSubscriptionInfo;
  waitlist: PortalWaitlistEntry[];
  usageAnalytics: PortalUsageAnalytics;
  nodes: PortalNode[];
  profiles: PortalProfile[];
  profileDomains: PortalProfileDomain[];
  clients: PortalClient[];
  policies: PortalOriginPolicy[];
  approvals: PortalApproval[];
  challenges?: PortalLiveChallenge[];
  vaultPluginProposals?: PortalVaultPluginProposal[];
  ownedDevicePairings?: PortalOwnedDevicePairing[];
  proposals: PortalPolicyProposal[];
  settingProposals: PortalSettingProposal[];
  blockedOrigins: PortalBlockedOrigin[];
  audit: PortalAuditEvent[];
  auditCounts?: PortalAuditCounts;
}

export interface ControlState {controls:Controls; revision:number; applied?:number}
export interface LocalProfileChoice {
  name: string;
  userDataDir?: string;
  profileDirectory?: string;
  cdpUrl?: string;
  browserKind?: string;
  attachMode?: "devtools_active_port" | "cdp_url" | "profile_directory";
  remoteDebuggingActive?: boolean;
  inspectUrl?: string;
}

export type TakeoverMode = "watch" | "control";
export type TakeoverBandwidthProfile = "high" | "balanced" | "low" | "cellular";

export type TakeoverAction =
  | "close_session"
  | "ack_fence"
  | "start"
  | "frame"
  | "input"
  | "autofill"
  | "list_vault_accounts"
  | "reveal_vault_secret"
  | "resume"
  | "stop"
  | "set_mode"
  | "take_control"
  | "release_control"
  | "set_bandwidth";

export interface TakeoverOpenPageSummary {
  index: number;
  origin: string | null;
  title: string;
  active: boolean;
  isPopup: boolean;
}

export interface TakeoverAgentAction {
  type: string;
  label: string;
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  ts: number;
  tabUrl?: string;
}

export interface TakeoverBarrierClassification {
  barrierKind: "hardware_key" | "passkey" | "os_biometric" | "os_native_dialog" | "human_check";
  title: string;
  message: string;
  remoteCompletable: boolean;
  guidance: string[];
}

export interface TakeoverVaultAccount {
  id: string;
  provider: string;
  username: string | null;
  label?: string;
  kind?: "login" | "secret";
  host?: string;
  scope?: "origin" | "search";
  hasTotp: boolean;
}

export interface TakeoverFrameSnapshot {
  controlGeneration?: number;
  profileId: string;
  mimeType: "image/jpeg" | "image/webp";
  base64: string;
  width: number;
  height: number;
  url: string;
  origin: string | null;
  title: string;
  timestamp: string;
  hasVaultEntry: boolean;
  frameHash?: string;
  frameRevision?: number;
  mode?: TakeoverMode;
  suspendedAgents?: boolean;
  bandwidthProfile?: TakeoverBandwidthProfile;
  lockId?: string;
  lockExpiresAt?: string;
  agentAction?: TakeoverAgentAction | null;
  barrier?: TakeoverBarrierClassification | null;
  activeInput?: {
    editable: boolean;
    inputType?: string;
    rect?: { x: number; y: number; width: number; height: number };
    hasSelection?: boolean;
    hasLoginForm?: boolean;
  } | null;
  openPages?: TakeoverOpenPageSummary[];
  dialogPrompt?: TakeoverDialogPrompt | null;
  permissionPrompt?: BrowserPermissionPrompt | null;
  copiedText?: string;
  redacted?: boolean;
}

export interface TakeoverViewportSpec {
  width: number;
  height: number;
  deviceScaleFactor?: number;
  isMobile?: boolean;
}

export type TakeoverInputEvent =
  | { type: "click"; x: number; y: number; button?: "left" | "right" | "middle"; clickCount?: number }
  | { type: "move"; x: number; y: number; buttons?: number }
  | { type: "mouse_down"; x: number; y: number; button?: "left" | "right" | "middle" }
  | { type: "mouse_up"; x: number; y: number; button?: "left" | "right" | "middle" }
  | { type: "scroll"; x: number; y: number; deltaX: number; deltaY: number }
  | { type: "type"; text: string }
  | { type: "paste"; text: string }
  | { type: "clipboard_read" }
  | { type: "key"; key: string; code?: string; modifiers?: number }
  | { type: "resize"; width: number; height: number; deviceScaleFactor?: number; isMobile?: boolean }
  | { type: "reset_viewport" }
  | { type: "switch_page"; pageIndex: number }
  | { type: "set_bandwidth"; bandwidthProfile: TakeoverBandwidthProfile }
  | { type: "resolve_dialog"; dialogId: string; action: "accept" | "dismiss"; promptText?: string }
  | { type: "resolve_permission"; promptId: string; origin: string; permission: string; decision: "allow_once" | "remember" | "deny" };

export interface TakeoverCallInput {
  targetId?: string;
  accountId?: string;
  fillMode?: "login" | "totp" | "secret";
  publicKeyJwk?: JsonWebKey;
  query?: string;
  scope?: "origin" | "search";
  handoffId?: string;
  nodeId?: string;
  origin?: string;
  pending?: string | null;
  confirm?: boolean;
  remote?: boolean;
  force?: boolean;
  mode?: TakeoverMode;
  bandwidthProfile?: TakeoverBandwidthProfile;
  lockId?: string;
  sessionId?: string;
  ifNoneMatch?: string;
  renewStream?: boolean;
  signal?: AbortSignal;
  viewport?: TakeoverViewportSpec;
  event?: TakeoverInputEvent;
}

export type TakeoverCallResult =
  | TakeoverFrameSnapshot
  | {
      accounts?: TakeoverVaultAccount[];
      truncated?: boolean;
      sealed?: string;
      profileId?: string;
      paused?: boolean;
      controlGeneration?: number;
      pending?: string | null;
      origin?: string;
      mode?: TakeoverMode;
      suspendedAgents?: boolean;
      bandwidthProfile?: TakeoverBandwidthProfile;
      lockId?: string;
      lockExpiresAt?: string;
      sessionId?: string;
      agentAction?: TakeoverAgentAction | null;
      openPages?: TakeoverOpenPageSummary[];
      frame?: TakeoverFrameSnapshot | null;
      data?:
        | TakeoverFrameSnapshot
        | {
            frame?: TakeoverFrameSnapshot | null;
            copiedText?: string;
            redacted?: boolean;
            mode?: TakeoverMode;
            suspendedAgents?: boolean;
            bandwidthProfile?: TakeoverBandwidthProfile;
            lockId?: string;
            lockExpiresAt?: string;
            sessionId?: string;
            agentAction?: TakeoverAgentAction | null;
            openPages?: TakeoverOpenPageSummary[];
          }
        | null;
      copiedText?: string;
      redacted?: boolean;
      streamTicket?: string;
      streamPath?: string;
      wsInput?: boolean;
      wsProbe?: boolean;
      ok?: boolean;
    }
  | void;

export interface PortalVaultPluginProposal {
  nodeId?: string;
  id: string;
  clientId: string;
  profileId: string;
  origin: string;
  adapterId: string;
  createdAt?: string | null;
  expiresAt: string;
}

export interface OAuthAuthorizeInput {
  nodeId: string;
  oauthClientId: string;
  clientName: string;
  redirectUri: string;
  codeChallenge: string;
  scope: string;
  previousToken?: string;
}

export interface DevicePairingDetails {
  user_code: string;
  node_id: string;
  node_name: string;
  platform: string;
  daemon_version: string;
  client_ip: string | null;
  client_geo: string | null;
  expires_at: string;
  status: string;
}

export interface DevicePairingDecisionResult {
  user_code: string;
  node_id?: string;
  node_name?: string;
  status: string;
  expires_at?: string;
}

export interface PortalAdapter {
  createOAuthAuthorizationCode?(
    input: OAuthAuthorizeInput
  ): Promise<{ code: string; mcpClientId?: string; expiresAt?: string }>;
  lookupDevicePair?(userCode: string): Promise<DevicePairingDetails>;
  approveDevicePair?(userCode: string): Promise<DevicePairingDecisionResult>;
  denyDevicePair?(userCode: string): Promise<DevicePairingDecisionResult>;
  denyOwnedDevicePairing?(pairingId: string): Promise<{ status: string }>;
  listVaultPluginProposals?(): Promise<PortalVaultPluginProposal[]>;
  decideVaultPluginProposal?(id: string, decision: "approve" | "deny", nodeId?: string): Promise<void>;
  readControls?(node:string):Promise<ControlState | null>;
  readControlsBatch?(nodes: string[]): Promise<Map<string, ControlState>>;
  saveControls?(node:string,state:ControlState):Promise<unknown>;
  saveHubControls?(
    hub: ControlState["controls"]["hub"],
    expectedRevision?: number | null,
  ): Promise<{ hubRevision?: number; updatedNodes?: number } | null>;
  takeover?(
    id: string,
    action: TakeoverAction,
    input?: TakeoverCallInput,
  ): Promise<TakeoverCallResult>;
  getApprovalReviewScreenshot?(
    approvalId: string,
    nodeId?: string,
  ): Promise<ApprovalReviewScreenshot | null>;
  respondChallenge?(
    challengeId: string,
    payload: ChallengeResponsePayload,
    nodeId?: string,
  ): Promise<void | "stale" | "saved" | "unsaved">;
  verifyVaultHealth?(): Promise<void>;
  connectBitwarden?(input: { prepare: true } | { email?: string; password: string }): Promise<void>;
  createVaultSetupTicket?(purpose: VaultSetupPurpose): Promise<unknown>;
  sendVaultSetupEnvelope?(nodeId: string, sealed: string): Promise<Record<string, unknown>>;
  listVaultKeys?(): Promise<PortalVaultKeySummary[]>;
  listSkills?(nodeId?: string): Promise<PortalSkillItem[]>;
  bindVaultKey?(input: {
    profileId: string;
    origin: string;
    vault: string;
    key: string;
    kind?: "secret" | "login";
    username?: string;
    label?: string;
  }): Promise<{ bound: true; created: boolean }>;
  getInfisicalScope?(): Promise<PortalInfisicalScopeMetadata>;
  discoverInfisicalProjects?(input: {
    apiUrl?: string;
    authMode: "token" | "universal_auth";
    token?: string;
    clientId?: string;
    clientSecret?: string;
  }): Promise<{ projects: PortalInfisicalDiscoveredProject[] }>;
  startInfisicalCliLogin?(input?: { apiUrl?: string }): Promise<{ started: true; authUrl?: string }>;
  configureInfisicalCli?(input: {
    projectId: string;
    environment: string;
    folder?: string;
  }): Promise<{ configured: true; folder: string }>;
  configureInfisicalApi?(input: {
    apiUrl?: string;
    projectId: string;
    environment: string;
    folder?: string;
    authMode: "token" | "universal_auth";
    token?: string;
    clientId?: string;
    clientSecret?: string;
  }): Promise<{ configured: true; authMode: "token" | "universal_auth"; folder: string }>;
  readonly mode: PortalMode;
  loadSnapshot(options?: { force?: boolean }): Promise<PortalSnapshot>;
  loadAuditPage?(options?: PortalAuditPageOptions): Promise<PortalAuditPageResult>;
  countAuditFilter?(filter: PortalAuditFilter): Promise<number | null>;
  triggerNodeUpdate?(nodeId?: string, targetVersion?: string, dispatch?: PortalUpdateDispatch): Promise<PortalNodeUpdateResult>;
  listPresets(): Promise<readonly CompanionPreset[]>;
  applyPreset(input: PresetSelection): Promise<void>;
  setPaused(paused: boolean): Promise<void>;
  setTelemetryEnabled(enabled: boolean): Promise<void>;
  discoverProfiles?(): Promise<LocalProfileChoice[]>;
  attachProfile?(choice: LocalProfileChoice): Promise<void>;
  renameProfile?(id:string, name:string): Promise<void>;
  deleteProfile?(id:string): Promise<void>;
  createProfile?(name: string): Promise<void>;
  addLocalPeer?(input: {
    name: string;
    url: string;
    transport?: "tailscale" | "tunnel" | "lan";
    adminToken?: string;
  }): Promise<void>;
  removeLocalPeer?(peerId: string): Promise<void>;
  createClient?(name: string): Promise<{ token?: string }>;
  revokeClient(clientId: string, nodeId?: string): Promise<void>;
  addReviewedSite(input: ReviewedSite): Promise<void>;
  grantOrigin(params: {
    clientId: string;
    profileId: string;
    origin: string;
    interactMode: "deny" | "approve" | "allow";
    actionRules?: Record<string, PermissionTier>;
    nodeId?: string;
  }): Promise<void>;
  updatePolicyTier(params: {
    clientId: string;
    profileId: string;
    origin: string;
    interactMode: "deny" | "approve" | "allow";
    actionRules?: Record<string, PermissionTier>;
    nodeId?: string;
    existingPolicyId?: string;
  }): Promise<void>;
  revokePolicy(policyId: string): Promise<void>;
  convertPolicyScope(params: {
    nodeId?: string;
    profileId: string;
    fromOrigin: string;
    toOrigin: string;
    clientIds?: string[];
  }): Promise<void>;
  decideApproval(approvalId: string, decision: "approved" | "denied", remember?: boolean): Promise<void>;
  decideProposal(
    proposalId: string,
    decision: "approved" | "denied",
    grantedTier?: PermissionTier
  ): Promise<void>;
  decideSettingProposal(proposalId: string, decision: "approved" | "denied"): Promise<void>;
  setHubControls(patch: Partial<PortalHubControls>): Promise<void>;
  setProfileControls(
    nodeId: string | undefined,
    profileId: string,
    patch: { autoLaunch?: boolean; stagingEnabled?: boolean }
  ): Promise<void>;
  setNodeKeepAwake(nodeId: string, keepAwake: boolean): Promise<void>;
  setNodePriorities?(nodeIds: string[]): Promise<void>;
  resolveTakeoverStreamUrl?(streamPath: string, streamTicket: string): string | null;
  exportPrivacyData(): Promise<unknown>;
  purgeOrResetData(): Promise<void>;
  // Cloud-only account, waitlist, auth, and billing hooks
  signInWithPassword?(email: string, password: string): Promise<void>;
  startOAuth?(provider: "google" | "github"): void;
  signOut?(): Promise<void>;
  switchEnv?(env: CloudEnvKey): void;
  updateAccountProfile?(input: { displayName: string; username: string }): Promise<void>;
  updatePassword?(newPassword: string): Promise<void>;
  joinWaitlist?(planTier: "cloud" | "team", note?: string): Promise<void>;
  leaveWaitlist?(planTier: "cloud" | "team"): Promise<void>;
  openBillingCheckout?(): Promise<string>;
  openBillingPortal?(): Promise<string>;
  manageSubscription?(input: {
    action: "pause" | "cancel" | "resume";
    reason?: string;
    pauseDays?: number;
  }): Promise<PortalSubscriptionInfo>;
}

/** Exact, owner-reviewed identity of one installation update; the node revalidates every field. */
export interface PortalUpdateDispatch {
  updateId: string;
  installationId?: string;
  environment?: import("@hansonhub/contracts/relay-protocol").UpdateEnvironment;
  channel?: import("@hansonhub/contracts/relay-protocol").UpdateChannel;
  expectedVersion?: string;
  enableManaged?: boolean;
}

export interface PortalNodeUpdateResult {
  ok: boolean;
  status: string;
  currentVersion?: string;
  latestVersion?: string | null;
  installSource?: string;
  updateCommand?: string;
  message: string;
  restarting?: boolean;
}

export interface PortalInfisicalScopeMetadata {
  configured: boolean;
  apiUrl: string;
  projectId: string;
  environment: string;
  folder: string;
  authMode: "universal_auth" | "token" | "cli";
  cliInstalled: boolean;
}

export interface PortalInfisicalDiscoveredProject {
  id: string;
  name: string;
  environments: Array<{ slug: string; name: string }>;
}

export interface ReviewedSite {
  origin: string;
  interactMode: "deny" | "approve";
  actionRules: Record<string, PermissionTier>;
  targets: { nodeId: string; profileId: string; clientId: string }[];
}
