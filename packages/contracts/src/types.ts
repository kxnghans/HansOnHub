import type { ServiceUpdateSnapshot } from "./relay-protocol";
import type { ApprovalStatus, PermissionTier, VaultHealthState } from "./schemas";
import type { ProviderIssue } from "./provider-issues";
import type { InteractMode } from "./presets";
import type { ObservedViewport, RequestFormInputField } from "./agent-secrets";
import type { RelayStatusSummary } from "./relay";
import type { VisibilityRecovery } from "./visibility-recovery";

/**
 * Shared domain contracts for HansOnHub Phase 1 local MVP.
 * Keep all types strictly UI-independent and free of sensitive browser payloads
 * (cookies, raw tokens, form secrets) unless explicitly scoped to a one-time return DTO.
 */

export type { ApprovalDecision, ApprovalStatus, PermissionTier, ProposalStatus, VaultHealthState } from "./schemas";
export type { InteractMode } from "./presets";

export type ProfileBrowseMode = "locked" | "open_browsing";

export type ClientScopeMode = "none" | "some" | "all_non_protected";

export type ActionCategory =
  | "read"
  | "scroll"
  | "screenshot"
  | "click"
  | "fill"
  | "select"
  | "press"
  | "submit"
  | "wait"
  | "dialog"
  | "evaluate"
  | "upload"
  | "download"
  | "password_change"
  | "account_delete";

export type ActionRuleMap = Partial<Record<ActionCategory, PermissionTier>>;

export type AuditDecision = "allow" | "deny" | "pending_approval" | "error";

export type SessionHealthStatus =
  | "authenticated"
  | "needs_reauth"
  | "browser_stopped"
  | "unknown";

export type InteractActionType =
  | "click"
  | "double_click"
  | "hover"
  | "right_click"
  | "drag"
  | "wheel"
  | "copy"
  | "paste"
  | "print_to_pdf"
  | "fill"
  | "fill_form"
  | "check"
  | "uncheck"
  | "select"
  | "press"
  | "submit"
  | "wait"
  | "scroll"
  | "dialog"
  | "evaluate"
  | "upload_file"
  | "capture_download"
  | "cleanup_staged_file"
  | "request_form_input";

export type KeyModifier = "Alt" | "Control" | "Meta" | "Shift";

export type NavigateAction = "goto" | "back" | "forward" | "reload";

export interface FormFieldInput {
  ref?: string;
  selector?: string;
  value?: string;
  type?: "fill" | "select" | "check" | "uncheck";
}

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

export const browserKinds = ["custom", "chrome", "edge", "brave", "arc", "opera", "vivaldi", "chromium", "playwright-chromium"] as const;
export type BrowserKind = typeof browserKinds[number];

export interface LocalProfileChoice {
  name: string;
  userDataDir?: string;
  profileDirectory?: string;
  cdpUrl?: string;
  browserKind?: BrowserKind;
  attachMode?: "devtools_active_port" | "cdp_url" | "profile_directory";
  remoteDebuggingActive?: boolean;
  inspectUrl?: string;
}

export interface ProfileRecord {
  profileDirectory?: string;
  browserKind?: BrowserKind;
  browserPath?: string;
  id: string;
  name: string;
  userDataDir: string;
  createdAt: string;
  updatedAt: string;
  headlessMode?: boolean;
  groupSubdomains?: boolean;
  autoLaunch?: boolean;
  isProtected?: boolean;
  browseMode?: ProfileBrowseMode;
  stagingEnabled?: boolean;
  unmanaged?: boolean;
  cdpUrl?: string | null;
}

/** Public client metadata; token hashes and plaintext tokens are never included here. */
export interface ClientRecord {
  id: string;
  name: string;
  tokenPrefix: string;
  createdAt: string;
  revokedAt: string | null;
  scopeMode?: ClientScopeMode;
}

/** Returned once when creating or rotating a client token; callers must store the token securely. */
export interface CreatedClientResult {
  client: ClientRecord;
  token: string;
}

export interface OriginPolicyRecord {
  grantedBy?: "agent" | "operator";
  id: string;
  clientId: string;
  profileId: string;
  origin: string;
  readAllowed: boolean;
  interactMode: InteractMode;
  actionRules?: ActionRuleMap;
  createdAt: string;
  updatedAt: string;
  expiresAt: string | null;
  revokedAt: string | null;
}

export type { CompanionPreset } from "./presets";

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
  agentAutoApprove?: boolean;
  agentAutoApproveExpiresAt?: string | null;
  headlessMode?: boolean;
  telemetryEnabled: boolean;
  keepAwake: boolean;
  paused?: boolean;
  localPaused?: boolean;
  remotePaused?: boolean;
  defaultActionRules?: ActionRuleMap;
  updatedAt: string;
}

export interface KeepAwakeStatusSummary {
  enabled: boolean;
  active: boolean;
  backend: "windows_execution_state" | "macos_caffeinate" | "linux_systemd_inhibit" | "unsupported";
}

export interface DaemonState {
  pid: number;
  host: string;
  port: number;
  startedAt: string;
  version: string;
  homeDir: string;
  /** Per-boot non-secret identifier echoed by /api/health so CLI verifies ownership before sending admin tokens. */
  instanceId?: string;
}

/** Persisted per-profile CDP endpoint metadata so daemon restarts can reattach to Chromium. */
export interface BrowserRuntimeState {
  browserKind?: BrowserKind;
  signInNotice?: boolean;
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
  browserPath?: string;
  pinnedKind?: BrowserKind;
  profileDirectory?: string;
  headless?: boolean;
  initialUrl?: string;
}

export interface NavigateOptions {
  destinationRef?: string;
  tabId?: string;
  action?: NavigateAction;
  expectedAccount?: string;
}

export interface OpenTabOptions {
  taskId?: string;
  activate?: boolean;
}

export type ManageTabsAction = "list" | "open" | "switch" | "close";

export interface TabManagementInput {
  taskId?: string;
  profileId: string;
  action: ManageTabsAction;
  url?: string;
  tabId?: string;
  confirmUnowned?: boolean;
  activate?: boolean;
}

export interface NavigateResult extends Partial<ReadPageAuthAdvisory> {
  tabId?: string;
  takeoverHandoffId?: string;
  challengeDetected?: boolean;
  activeChallenge?: ActiveChallengeHint;
  untrustedContentNotice?: string;
  visibilityRecovery?: VisibilityRecovery;
  url: string;
  origin: string;
  title: string;
  httpStatus: number | null;
  authStatus: SessionHealthStatus;
}

export interface OpenTabResult extends NavigateResult {
  tabId: string;
  active?: boolean;
  activeTabId?: string;
}

export interface PopupTabSummary {
  index: number;
  url: string;
  origin: string;
  title: string;
}

export interface ElementRefSummary {
  ref: string;
  role: string;
  name: string;
  context?: string;
}

export interface DownloadReceipt {
  delivery?: {provider:string;name:string;verified:"local"|"remote"};
  filename: string;
  bytes: number;
  sha256: string;
  stagingRelativePath: string;
}

export interface DialogReceipt {
  action: "accept" | "dismiss";
  handled: boolean;
  armed: boolean;
  dialogType?: string;
  message?: string;
}

export interface ReadPageOptions {
  tabId?: string;
  maxTextChars?: number;
  maxSnapshotChars?: number;
  includeSnapshot?: boolean;
  popupIndex?: number;
  query?: string;
  selector?: string;
  expectedAccount?: string;
}

export interface ReadPageQueryMatch {
  ref?: string;
  role: string;
  name: string;
  snippet: string;
}

export interface ActiveDialogSummary {
  type: string;
  message: string;
}

export interface InspectPageOptions {
  tabId?: string;
  popupIndex?: number;
  includeConsole?: boolean;
  includeNetwork?: boolean;
  consoleLevels?: Array<"error" | "warning" | "info" | "log" | "debug">;
  onlyFailedNetwork?: boolean;
  limit?: number;
  clear?: boolean;
  /** Optional declarative element inspection target (CSS selector or `@e...` ref) — zero JS execution. */
  selector?: string;
  ref?: string;
}

export interface InspectElementSummary {
  tag: string;
  role: string;
  accessibleName: string;
  visible: boolean;
  disabled: boolean;
  checked?: boolean;
  redactedValue?: boolean;
  rect: { x: number; y: number; width: number; height: number } | null;
  computedStyle: {
    display: string;
    visibility: string;
    opacity: string;
    color: string;
    backgroundColor: string;
    fontSize: string;
    position: string;
    zIndex: string;
    overflow: string;
    pointerEvents: string;
  };
  attributes: Record<string, string>;
}

export interface InspectConsoleEntry {
  level: "error" | "warning" | "info" | "log" | "debug";
  text: string;
  ts: string;
  source?: string;
}

export interface InspectNetworkEntry {
  phase?: "response" | "failed";
  /** Page-local ordinal of the operation during which this request started. */
  actionId?: number;
  method: string;
  origin: string;
  pathname: string;
  status: number | null;
  resourceType: string;
  durationMs: number | null;
  failed: boolean;
  failureText?: string;
  ts: string;
}

export interface InspectPageResult {
  tabId?: string;
  url: string;
  origin: string;
  consoleMessages: InspectConsoleEntry[];
  networkRequests: InspectNetworkEntry[];
  counts: {
    consoleTotal: number;
    consoleErrors: number;
    consoleWarnings: number;
    networkTotal: number;
    networkFailed: number;
  };
  truncated: boolean;
  element?: InspectElementSummary | null;
}

/** Fixed, advisory metadata; never carries raw DOM, credentials, or redirect details. */
export interface ReadPageAuthAdvisory {
  auth_signal: "sign_in_link" | "possible_sign_in_wall";
  signal_reason: "header_sign_in_link" | "visible_login_form" | "http_auth_status" |
    "http_forbidden" | "soft_auth_redirect" | "sign_in_route" | "login_controls" | "blocked_auth_companion" | "unsettled_page" | "auth_challenge_detected" | "auth_method_selector";
}

/** Non-secret summary of a live challenge surfaced during navigate / read_page / interact. */
export interface ActiveChallengeHint {
  id: string;
  kind: "otp" | "phone_push" | "qr_link" | "qr_opaque";
  status: "otp_required" | "push_approval_required" | "qr_required";
  createdAt?: string;
}

export interface ReadPageResult extends Partial<ReadPageAuthAdvisory> {
  tabId?: string;
  takeoverHandoffId?: string;
  challengeDetected?: boolean;
  activeChallenge?: ActiveChallengeHint;
  humanActive?: boolean;
  humanIdleInMs?: number;
  activeDialog?: ActiveDialogSummary | null;
  recentConsoleErrors?: number;
  queryMatches?: ReadPageQueryMatch[];
  refs?: ElementRefSummary[];
  blockedResourceTypes?: NetworkResourceType[];
  classification?: "blocked_companion" | "sign_in_wall" | "empty_dom" | "unavailable" | "ready";
  visibilityRecovery?: VisibilityRecovery;
  url: string;
  origin: string;
  title: string;
  authStatus: SessionHealthStatus;
  text: string;
  accessibilitySnapshot: string | null;
  truncated: boolean;
  untrustedContentNotice: string;
  openPopups?: PopupTabSummary[];
}

export interface ScreenshotOptions {
  tabId?: string;
  format?: "png" | "jpeg";
  quality?: number;
  maxBytes?: number;
  popupIndex?: number;
  fullPage?: boolean;
  ref?: string;
  selector?: string;
  saveToStaging?: boolean;
  evidenceMode?: boolean;
  destination?: string;
}

export type ScreenshotMode = "viewport" | "fullPage" | "element";
export type ScreenshotPathCategory = "root" | "page" | "sensitive";

export interface ScreenshotEvidenceMetadata {
  mimeType: "image/png" | "image/jpeg";
  width: number;
  height: number;
  captureMode: ScreenshotMode;
  pathCategory: ScreenshotPathCategory;
}

export interface StagedScreenshotReceipt extends ScreenshotEvidenceMetadata {
  stagingPath: string;
  origin: string;
  byteLength: number;
  sha256: string;
  capturedAt: string;
  expiresAt: string;
  delivery?: DownloadReceipt["delivery"];
}

export type ScreenshotResult = ScreenshotEvidenceMetadata & {
  tabId?: string;
  url: string;
  origin: string;
  byteLength: number;
  capturedAt: string;
  effectiveViewport: ObservedViewport | null;
  geometryCheck: "verified" | "mismatch" | "unverified";
  evidenceMode: boolean;
} & ({ base64: string; evidence?: never } | { evidence: StagedScreenshotReceipt; base64?: never });

export interface SessionStatusResult extends Partial<ReadPageAuthAdvisory> {
  probe?: { phase: "dom_probe"; elapsedMs: number };
  profileId: string;
  browserRunning: boolean;
  attached: boolean;
  activeUrl: string | null;
  activeOrigin: string | null;
  status: SessionHealthStatus;
  operatorMessage: string;
  takeoverHandoffId?: string;
  challengeDetected?: boolean;
  activeChallenge?: ActiveChallengeHint;
  humanActive?: boolean;
  humanIdleInMs?: number;
  visibilityRecovery?: VisibilityRecovery;
}

export interface ScrollReceipt {
  scope?: "viewport" | "container";
  scrollX: number;
  scrollY: number;
  scrollWidth?: number;
  scrollHeight: number;
  viewportWidth?: number;
  viewportHeight: number;
  atTop: boolean;
  atBottom: boolean;
}

export interface PopupActionTarget {
  tabId: string;
  popupIndex: number;
  origin: string;
}

export type ActionNavigationReceipt =
  | { kind: "popup_opened"; target: PopupActionTarget; sameTabChanged?: true }
  | { kind: "same_tab"; origin: string }
  | { kind: "blocked"; reasonCode: string };

export interface UploadReceipt {
  files: Array<{
    stagingRelativePath: string;
    bytes: number;
  }>;
  /** Total number of files bound to the upload target (may exceed `files.length` when bounded). */
  totalFiles?: number;
  /** Combined byte count across all uploaded files. */
  totalBytes?: number;
  /** True when receipt file entries or paths were truncated to stay within the compact MCP payload ceiling. */
  truncated?: boolean;
  method: "input_files" | "file_chooser";
}

export interface InteractAction {
  tabId?: string;
  destination?:string;
  destinationBinding?:string;
  async?: boolean;
  type: InteractActionType;
  selector: string;
  x?: number;
  y?: number;
  toX?: number;
  toY?: number;
  toRef?: string;
  toSelector?: string;
  toText?: string;
  text?: string;
  textGone?: string;
  url?: string;
  timeMs?: number;
  waitState?: "visible" | "hidden" | "attached" | "detached";
  fields?: FormFieldInput[];
  formFields?: RequestFormInputField[];
  title?: string;
  description?: string;
  saveToVaultEligible?: boolean;
  modifiers?: KeyModifier[];
  promptText?: string;
  expression?: string;
  button?: "left" | "right" | "middle";
  steps?: number;
  value?: string;
  key?: string;
  approvalId?: string;
  timeoutMs?: number;
  waitUntil?: "load" | "domcontentloaded" | "networkidle";
  dialogAction?: "accept" | "dismiss";
  stagingPath?: string;
  stagingPaths?: string[];
  maxBytes?: number;
  popupIndex?: number;
  containerRef?: string;
  containerSelector?: string;
  direction?: "down" | "up" | "top" | "bottom";
  deltaY?: number;
  deltaX?: number;
  redact?: boolean;
  /** Optional post-action settle delay in milliseconds (0..10000) before finishing or snapshotting. */
  settleMs?: number;
  /** When true on an executed action, attach a compact post-action `snapshot` to avoid a follow-up `read_page` call. */
  returnSnapshot?: boolean;
}

export interface InteractSnapshotSummary {
  url: string;
  origin: string;
  title: string;
  authStatus: SessionHealthStatus;
  classification?: ReadPageResult["classification"];
  refs?: ElementRefSummary[];
  openPopups?: PopupActionTarget[];
  text: string;
  truncated: boolean;
  activeDialog?: { type: string; message: string };
  recentConsoleErrors?: number;
  challengeDetected?: boolean;
  untrustedContentNotice?: string;
  visibilityRecovery?: VisibilityRecovery;
}

export interface InteractResult {
  tabId?: string;
  executed: boolean;
  status: "executed" | "approval_required" | "denied";
  approvalId?: string;
  dashboardUrl?: string;
  takeoverHandoffId?: string;
  challengeDetected?: boolean;
  activeChallenge?: ActiveChallengeHint;
  url: string;
  origin: string;
  reasonCode: string;
  message: string;
  filledFields?: number;
  evaluateResult?: unknown;
  evaluateTruncated?: boolean;
  downloadReceipt?: DownloadReceipt;
  downloadId?: string;
  dialogReceipt?: DialogReceipt;
  scrollReceipt?: ScrollReceipt;
  uploadReceipt?: UploadReceipt;
  cleanupReceipt?: {
    removed: boolean;
    stagingRelativePath: string;
    freedBytes: number;
  };
  openPopups?: PopupTabSummary[];
  navigationReceipt?: ActionNavigationReceipt;
  /** Compact post-action page snapshot when `returnSnapshot: true` was requested. */
  snapshot?: InteractSnapshotSummary;
  /** Mirrors `snapshot.visibilityRecovery`; dispatch `executed` never implies the destination accepted the browser. */
  visibilityRecovery?: VisibilityRecovery;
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
  /** True when matched by silent ad/analytics tracker heuristics (hidden by default in Portal). */
  isTracker?: boolean;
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

export interface DetectedVaultSummary {
  diagnostic?: "runtime_error" | "unauthenticated";
  id: string;
  label: string;
  installed: boolean;
  /** Honest local readiness state (distinct from binary presence alone). */
  state?: VaultHealthState;
  configured?: boolean;
  mappedCount?: number;
  /** Non-interactive verification of the local provider, not browser sign-in. */
  verification?: "verified" | "locked" | "disconnected" | "unverified";
  custom?: boolean;
  setupHint?: string;
}

/** Non-secret payment method descriptor returned by `list_payment_methods`. Never carries PAN or CVV. */
export interface PaymentMethodDescriptor {
  handle: string;
  provider: string;
  label: string;
  brand: string;
  last4: string;
  expMonth: string;
  expYear: string;
  cardholderName?: string;
}

/** Strictly non-secret local payment bridge readiness summary exposed on `/api/status`. */
/** Strictly non-secret local vault readiness summary for cross-stack health sync (zero secrets/UUIDs). */
export interface DetectedVaultHealthSummary {
  id: string;
  state: VaultHealthState;
  configured: boolean;
  mappedCount?: number;
}

/** Strictly non-secret local payment bridge readiness summary for cross-stack health sync (zero secrets/UUIDs). */
export interface DetectedPaymentHealthSummary {
  id: string;
  state: VaultHealthState;
  configured: boolean;
  cardCount?: number;
  verification?: "verified" | "locked" | "disconnected" | "unverified";
}

export interface DetectedPaymentSummary {
  diagnostic?: "runtime_error" | "unauthenticated";
  id: string;
  label: string;
  installed: boolean;
  state?: VaultHealthState;
  configured?: boolean;
  cardCount?: number;
  verification?: "verified" | "locked" | "disconnected" | "unverified";
  custom?: boolean;
  setupHint?: string;
}

export interface DaemonUpdateStatus {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  autoInstallEnabled: boolean;
  checkedAt: string | null;
  releaseUrl: string | null;
  installedVersion: string | null;
  updateCommand?: string | null;
}

export type LocalPeerTransport = "tailscale" | "tunnel" | "lan";

export interface LocalPeerNodeConfig {
  id: string;
  name: string;
  url: string;
  transport: LocalPeerTransport;
  lastSeenAt?: string;
  lastPlatform?: string;
  lastVersion?: string;
  lastProfilesCount?: number;
  lastClientsCount?: number;
  lastVaultStates?: Array<{ id: string; state: string }>;
}

export interface LocalPeerNodeStatus {
  id: string;
  name: string;
  url: string;
  transport: LocalPeerTransport;
  status: "online" | "offline" | "paused";
  platform: string;
  version: string;
  lastSeenAt: string | null;
  hasAdminToken: boolean;
  profilesCount?: number;
  clientsCount?: number;
  vaultStates?: Array<{ id: string; state: string }>;
}

export interface DaemonStatusResponse {
  ok: boolean;
  version: string;
  pid: number;
  host: string;
  port: number;
  nodeName?: string;
  platform?: string;
  transport?: "local" | "tailscale" | "custom_tunnel";
  allowedHosts?: string[];
  startedAt: string;
  uptimeSeconds: number;
  rssBytes: number;
  runtimeWarning?: string;
  browserDiscovery: DiscoveredBrowser | null;
  profilesCount: number;
  activeBrowsersCount: number;
  clientsCount: number;
  activePoliciesCount: number;
  pendingApprovalsCount: number;
  paused?: boolean;
  localPaused?: boolean;
  remotePaused?: boolean;
  keepAwake?: boolean;
  settings?: {
    paused: boolean;
    telemetryEnabled: boolean;
    keepAwake: boolean;
  };
  keepAwakeStatus?: KeepAwakeStatusSummary;
  cloudSync?: { syncGap: boolean; syncGapHint: string | null } | null;
  relay?: RelayStatusSummary;
  issues?: ProviderIssue[];
  detectedVaults?: DetectedVaultSummary[];
  detectedPayments?: DetectedPaymentSummary[];
  peers?: LocalPeerNodeStatus[];
  nodeOrder?: string[];
  loginService?: "installed" | "missing" | "opted_out";
  serviceUpdate?: ServiceUpdateSnapshot;
  update?: DaemonUpdateStatus | null;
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
