import type { Controls } from "../../src/contracts/controls";
import type { CompanionPreset } from "../../src/contracts/presets";

export type PortalMode = "local" | "cloud";
export type CloudEnvKey = "prod" | "qa";
export type Navigate=(page:PortalPage,section?:string,device?:string,client?:string)=>void;
export type PortalPage = "workspace" | "billing" | "privacy" | "account";
export type ThemeMode = "system" | "light" | "dark";
export type PermissionTier = "auto" | "ask" | "block";
export type CascadeLevel = "global_org" | "node" | "profile" | "origin" | "action";
export type ClientScopeMode = "none" | "some" | "all_non_protected";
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
  id: string;
  name: string;
  platform: string;
  daemonVersion: string;
  status: string;
  transport: string;
  lastSeenAt: string | null;
  keepAwake?: boolean;
}

export interface PortalProfile {
  local?: { unmanaged: boolean; browserKind?: string; fallback?: boolean; consoleErrors: number; networkErrors:number };
  groupSubdomains?:boolean;
  loginOrigin?:string;
  recovery?: { paused: boolean; pending: string | null; origin?: string | null };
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

export interface PortalCascadeRule {
  id: string;
  scopeLevel: CascadeLevel;
  nodeId: string | null;
  profileId: string | null;
  origin: string | null;
  actionCategory: string | null;
  tier: PermissionTier;
  locked: boolean;
  note: string | null;
}

export interface PortalApproval {
  id: string;
  nodeId?: string;
  clientId: string;
  profileId: string;
  origin: string;
  actionType: string;
  targetSummary: string;
  status: string;
  expiresAt: string;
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

export interface PortalAuthState {
  requiresSignIn: boolean;
  email: string | null;
  prefillEmail?: string | null;
  env: CloudEnvKey;
  googleEnabled: boolean;
  githubEnabled: boolean;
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
  cascadeRules: PortalCascadeRule[];
  approvals: PortalApproval[];
  proposals: PortalPolicyProposal[];
  settingProposals: PortalSettingProposal[];
  blockedOrigins: PortalBlockedOrigin[];
  audit: PortalAuditEvent[];
}

export interface ControlState {controls:Controls; revision:number; applied?:number}
export interface LocalProfileChoice {
  name: string;
  userDataDir?: string;
  profileDirectory?: string;
  cdpUrl?: string;
}

export type TakeoverAction = "start" | "frame" | "input" | "autofill" | "resume" | "stop";

export interface TakeoverFrameSnapshot {
  profileId: string;
  mimeType: "image/jpeg";
  base64: string;
  width: number;
  height: number;
  url: string;
  origin: string | null;
  title: string;
  timestamp: string;
  hasVaultEntry: boolean;
}

export type TakeoverInputEvent =
  | { type: "click"; x: number; y: number; button?: "left" | "right" | "middle"; clickCount?: number }
  | { type: "move"; x: number; y: number }
  | { type: "scroll"; x: number; y: number; deltaX: number; deltaY: number }
  | { type: "type"; text: string }
  | { type: "key"; key: string; code?: string; modifiers?: number };

export interface TakeoverCallInput {
  nodeId?: string;
  origin?: string;
  pending?: string | null;
  confirm?: boolean;
  remote?: boolean;
  event?: TakeoverInputEvent;
}

export type TakeoverCallResult =
  | TakeoverFrameSnapshot
  | {
      profileId?: string;
      paused?: boolean;
      frame?: TakeoverFrameSnapshot | null;
      data?: TakeoverFrameSnapshot | { frame?: TakeoverFrameSnapshot | null } | null;
      ok?: boolean;
    }
  | void;

export interface PortalAdapter {
  readControls?(node:string):Promise<ControlState | null>;
  saveControls?(node:string,state:ControlState):Promise<unknown>;
  takeover?(
    id: string,
    action: TakeoverAction,
    input?: TakeoverCallInput,
  ): Promise<TakeoverCallResult>;
  readonly mode: PortalMode;
  loadSnapshot(options?: { force?: boolean }): Promise<PortalSnapshot>;
  listPresets(): Promise<readonly CompanionPreset[]>;
  applyPreset(input: PresetSelection): Promise<void>;
  setPaused(paused: boolean): Promise<void>;
  setTelemetryEnabled(enabled: boolean): Promise<void>;
  discoverProfiles?(): Promise<LocalProfileChoice[]>;
  attachProfile?(choice: LocalProfileChoice): Promise<void>;
  renameProfile?(id:string, name:string): Promise<void>;
  deleteProfile?(id:string): Promise<void>;
  createProfile?(name: string): Promise<void>;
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
  upsertCascadeRule(input: {
    scopeLevel: CascadeLevel;
    nodeId?: string | null;
    profileId?: string | null;
    origin?: string | null;
    actionCategory?: string | null;
    tier: PermissionTier;
    locked: boolean;
    note?: string | null;
  }): Promise<void>;
  revokeCascadeRule(ruleId: string): Promise<void>;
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

export interface ReviewedSite {
  origin: string;
  interactMode: "deny" | "approve";
  actionRules: Record<string, PermissionTier>;
  targets: { nodeId: string; profileId: string; clientId: string }[];
}
