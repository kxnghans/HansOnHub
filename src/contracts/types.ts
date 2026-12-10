import type { RelayStatusSummary } from "./relay";

/**
 * Shared domain contracts for HansOnHub Phase 1 local MVP.
 * Keep all types strictly UI-independent and free of sensitive browser payloads
 * (cookies, raw tokens, form secrets) unless explicitly scoped to a one-time return DTO.
 */

export type InteractMode = "deny" | "approve" | "allow";

export type ApprovalStatus = "pending" | "approved" | "denied" | "consumed" | "expired";

export type AuditDecision = "allow" | "deny" | "pending_approval" | "error";

export type SessionHealthStatus =
  | "authenticated"
  | "needs_reauth"
  | "browser_stopped"
  | "unknown";

export type InteractActionType = "click" | "fill" | "select" | "press" | "submit";

export type NetworkResourceType =
  | "document"
  | "sub_frame"
  | "stylesheet"
  | "script"
  | "image"
  | "font"
  | "xhr"
  | "fetch"
  | "websocket"
  | "eventsource"
  | "media"
  | "ping"
  | "other";

export type BrowserKind = "playwright-chromium" | "chrome" | "edge" | "chromium" | "custom";

export interface ProfileRecord {
  id: string;
  name: string;
  userDataDir: string;
  createdAt: string;
  updatedAt: string;
}

/** Public client metadata; token hashes and plaintext tokens are never included here. */
export interface ClientRecord {
  id: string;
  name: string;
  tokenPrefix: string;
  createdAt: string;
  revokedAt: string | null;
}

/** Returned once when creating a client token; callers must store the token securely. */
export interface CreatedClientResult {
  client: ClientRecord;
  token: string;
}

export interface OriginPolicyRecord {
  id: string;
  clientId: string;
  profileId: string;
  origin: string;
  readAllowed: boolean;
  interactMode: InteractMode;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
}

/**
 * Single-use write approval bound to one client, profile, origin, action, and target hash.
 * Prevents cross-client or cross-action replay once approved and consumed.
 */
export interface WriteApprovalRecord {
  id: string;
  clientId: string;
  profileId: string;
  origin: string;
  actionType: InteractActionType;
  targetSummary: string;
  targetHash: string;
  status: ApprovalStatus;
  createdAt: string;
  expiresAt: string;
  decidedAt: string | null;
  consumedAt: string | null;
}

/**
 * Minimal audit record honoring the data boundary:
 * origin is scheme+host+port only; paths, query strings, tokens, and page text are excluded.
 */
export interface AuditLogRecord {
  id: string;
  ts: string;
  clientId: string | null;
  profileId: string | null;
  action: string;
  origin: string | null;
  decision: AuditDecision;
  reasonCode: string;
}

export interface NodeSettings {
  telemetryEnabled: boolean;
  updatedAt: string;
}

export interface DaemonState {
  pid: number;
  host: string;
  port: number;
  startedAt: string;
  version: string;
  homeDir: string;
}

/** Persisted per-profile CDP endpoint metadata so daemon restarts can reattach to Chromium. */
export interface BrowserRuntimeState {
  profileId: string;
  pid: number;
  cdpPort: number;
  wsEndpoint: string;
  executablePath: string;
  headless: boolean;
  startedAt: string;
}

export interface DiscoveredBrowser {
  executablePath: string;
  kind: BrowserKind;
  version: string | null;
}

export interface PolicyDecision {
  allowed: boolean;
  requiresApproval: boolean;
  reasonCode: string;
  policyId: string | null;
  origin: string | null;
}

export interface LaunchProfileOptions {
  headless?: boolean;
  initialUrl?: string;
}

export interface NavigateResult {
  url: string;
  origin: string;
  title: string;
  httpStatus: number | null;
  authStatus: SessionHealthStatus;
}

export interface ReadPageOptions {
  maxTextChars?: number;
  maxSnapshotChars?: number;
  includeSnapshot?: boolean;
}

export interface ReadPageResult {
  url: string;
  origin: string;
  title: string;
  authStatus: SessionHealthStatus;
  text: string;
  accessibilitySnapshot: string | null;
  truncated: boolean;
  untrustedContentNotice: string;
}

export interface ScreenshotOptions {
  format?: "png" | "jpeg";
  quality?: number;
  maxBytes?: number;
}

export interface ScreenshotResult {
  url: string;
  origin: string;
  mimeType: "image/png" | "image/jpeg";
  base64: string;
  byteLength: number;
  width: number;
  height: number;
}

export interface SessionStatusResult {
  profileId: string;
  browserRunning: boolean;
  attached: boolean;
  activeUrl: string | null;
  activeOrigin: string | null;
  status: SessionHealthStatus;
  operatorMessage: string;
}

export interface InteractAction {
  type: InteractActionType;
  selector: string;
  value?: string;
  key?: string;
  approvalId?: string;
}

export interface InteractResult {
  executed: boolean;
  status: "executed" | "approval_required" | "denied";
  approvalId?: string;
  dashboardUrl?: string;
  url: string;
  origin: string;
  reasonCode: string;
  message: string;
}

export interface ProfileVisibilitySummary {
  profile: ProfileRecord;
  browserRunning: boolean;
  allowedOrigins: Array<{
    origin: string;
    readAllowed: boolean;
    interactMode: InteractMode;
  }>;
}

/** Bounded summary of a denied subresource or companion origin for operator review. */
export interface BlockedOriginSummary {
  clientId: string;
  profileId: string;
  origin: string;
  resourceTypes: NetworkResourceType[];
  count: number;
  lastSeenAt: string;
}

export type DoctorCheckStatus = "ok" | "warn" | "fail";

export type ScalarDetailValue = string | number | boolean | null;

export interface DoctorCheck {
  name: string;
  status: DoctorCheckStatus;
  summary: string;
  details?: Record<string, ScalarDetailValue>;
}

export interface DoctorReport {
  ok: boolean;
  checkedAt: string;
  runtime: {
    bunVersion: string;
    platform: string;
    homeDir: string;
  };
  checks: DoctorCheck[];
}

export interface PrivacyExport {
  exportedAt: string;
  homeDir: string;
  settings: NodeSettings;
  profiles: ProfileRecord[];
  clients: ClientRecord[];
  policies: OriginPolicyRecord[];
  approvals: WriteApprovalRecord[];
  auditLogs: AuditLogRecord[];
  dataBoundaryNote: string;
}

export interface DaemonStatusResponse {
  ok: boolean;
  version: string;
  pid: number;
  host: string;
  port: number;
  startedAt: string;
  uptimeSeconds: number;
  rssBytes: number;
  browserDiscovery: DiscoveredBrowser | null;
  profilesCount: number;
  activeBrowsersCount: number;
  clientsCount: number;
  activePoliciesCount: number;
  pendingApprovalsCount: number;
  relay?: RelayStatusSummary;
}

export type CliInvocationMode = "source_checkout" | "compiled_binary" | "installed_cli";

export interface CliInvocation {
  mode: CliInvocationMode;
  command: string;
  baseArgs: string[];
  displayCommand: string;
}

export interface OnboardingConfigResponse {
  mcpHttpUrl: string;
  dashboardUrl: string;
  stdioCommand: string;
  stdioConfig: {
    mode: CliInvocationMode;
    command: string;
    args: string[];
  };
  guidance: {
    token: string;
    clientId: string;
  };
  snippets: {
    streamableHttpJson: string;
    stdioJson: string;
  };
}
