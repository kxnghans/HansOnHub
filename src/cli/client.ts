import fs from "node:fs";
import type { ProfileRuntimeState } from "../contracts";
import type { Controls } from "../contracts/controls";
import type { GrantPolicyParams } from "../contracts/interfaces";
import {
  HANSON_DEFAULT_HOST,
  HANSON_DEFAULT_PORT,
  getAdminTokenPath,
  resolveHansonHome,
} from "../contracts/paths";
import { HansonError } from "../contracts/schemas";
import type { HansonErrorCode } from "../contracts/schemas";
import type {
  AuditLogRecord,
  BlockedOriginSummary,
  BrowserRuntimeState,
  ClientRecord,
  CreatedClientResult,
  DaemonStatusResponse,
  LaunchProfileOptions,
  LocalProfileChoice,
  NodeSettings,
  OnboardingConfigResponse,
  OriginPolicyRecord,
  PrivacyExport,
  ProfileRecord,
  ScalarDetailValue,
  WriteApprovalRecord,
} from "../contracts/types";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000;

const KNOWN_ERROR_CODES = new Set<HansonErrorCode>([
  "OFFLINE_EMULATED",
  "BROWSER_NAV_ERROR",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "ORIGIN_NOT_ALLOWED",
  "APPROVAL_REQUIRED",
  "APPROVAL_INVALID",
  "TAB_OWNERSHIP_VIOLATION",
  "BLOCKED_BY_OVERLAY",
  "PROFILE_NOT_FOUND",
  "PROFILE_ALREADY_EXISTS",
  "CLIENT_NOT_FOUND",
  "POLICY_NOT_FOUND",
  "BROWSER_UNAVAILABLE",
  "SESSION_EXPIRED",
  "HUMAN_ACTIVE",
  "PROFILE_PAUSED",
  "UNKNOWN_OUTCOME",
  "STALE_REF",
  "FEATURE_DISABLED",
  "VALIDATION_ERROR",
  "INTERNAL_ERROR",
]);

export interface HealthResponse {
  ok: boolean;
  service: string;
  version?: string;
  instanceId?: string;
}

export interface DaemonStatusApiResponse extends DaemonStatusResponse {
  onboarding?: OnboardingConfigResponse;
}

export interface PauseStatusResponse {
  remotePaused?: boolean;
  paused: boolean;
  updatedAt?: string;
}

export interface ProfileSettingsPatch {
  name?: string;
  autoLaunch?: boolean;
  isProtected?: boolean;
  browseMode?: "locked" | "open";
  stagingEnabled?: boolean;
}

export type ClientScopeMode = "none" | "some" | "all_non_protected";

export interface AttachProfileInput {
  isProtected?: boolean;
  id?: string;
  name: string;
  cdpUrl?: string;
  userDataDir?: string;
  profileDirectory?: string;
  defaultBrowser?: string;
}

export interface AttachProfileResponse {
  profile: ProfileRecord;
  remoteDebuggingActive?: boolean;
  inspectUrl?: string;
}

export interface ClearProfileCookiesResponse {
  cleared: boolean;
  profileId: string;
  origin: string;
}

export interface CompanionPresetSummary {
  id: string;
  name: string;
  description?: string;
  primaryOrigin: string;
  companionOrigins: string[];
}

export interface ProfileRuntimeStatusResponse {
  runtimeState?: ProfileRuntimeState;
  running: boolean;
  attached: boolean;
  runtime: BrowserRuntimeState | null;
}

export interface HansonAdminClientOptions {
  baseUrl?: string;
  host?: string;
  port?: number;
  homeDir?: string;
  adminToken?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

/**
 * Validate that a target daemon base URL uses plain HTTP on a local loopback host.
 * Prevents admin tokens from ever being transmitted off-host.
 */
export function assertLoopbackBaseUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Invalid daemon base URL");
  }

  if (parsed.protocol !== "http:") {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Local admin client only supports http:// loopback endpoints"
    );
  }

  if (parsed.username || parsed.password) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Embedded credentials in daemon base URL are not permitted"
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  if (!LOOPBACK_HOSTS.has(hostname)) {
    throw new HansonError(
      "VALIDATION_ERROR",
      `Refusing non-loopback daemon host "${hostname}"; only 127.0.0.1, localhost, or ::1 are allowed`
    );
  }

  return parsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isKnownErrorCode(value: unknown): value is HansonErrorCode {
  return typeof value === "string" && KNOWN_ERROR_CODES.has(value as HansonErrorCode);
}

function mapHttpStatusToErrorCode(status: number): HansonErrorCode {
  switch (status) {
    case 400:
      return "VALIDATION_ERROR";
    case 401:
      return "UNAUTHORIZED";
    case 403:
      return "FORBIDDEN";
    case 409:
      return "APPROVAL_REQUIRED";
    case 503:
      return "BROWSER_UNAVAILABLE";
    default:
      return "INTERNAL_ERROR";
  }
}

function sanitizeDetails(raw: unknown): Record<string, ScalarDetailValue> | undefined {
  if (!isRecord(raw)) {
    return undefined;
  }
  const clean: Record<string, ScalarDetailValue> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean" ||
      value === null
    ) {
      clean[key] = value;
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

/**
 * Unwrap either a bare payload or a single-key envelope `{ [key]: payload }`
 * so CLI client calls stay resilient across REST response wrappers.
 */
function unwrapEnvelope<T>(payload: unknown, key: string): T {
  if (isRecord(payload) && key in payload) {
    return payload[key] as T;
  }
  return payload as T;
}

/**
 * Typed loopback HTTP client for the local HansOnHub daemon `/api/*` admin surface.
 * Reads the bootstrap admin token from disk lazily unless explicitly supplied.
 */
export class HansonAdminClient {
  public readonly baseUrl: string;
  private readonly homeDir: string;
  private readonly explicitToken?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: HansonAdminClientOptions = {}) {
    const rawBaseUrl =
      options.baseUrl ??
      `http://${options.host ?? HANSON_DEFAULT_HOST}:${options.port ?? HANSON_DEFAULT_PORT}`;
    const validated = assertLoopbackBaseUrl(rawBaseUrl);
    this.baseUrl = validated.origin;
    this.homeDir = options.homeDir ?? resolveHansonHome();
    this.explicitToken = options.adminToken?.trim() || undefined;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
  }

  private resolveAdminToken(): string {
    if (this.explicitToken) {
      return this.explicitToken;
    }

    const tokenPath = getAdminTokenPath(this.homeDir);
    if (!fs.existsSync(tokenPath)) {
      throw new HansonError(
        "UNAUTHORIZED",
        "Admin token file not found; start the local HansOnHub daemon first"
      );
    }

    const token = fs.readFileSync(tokenPath, "utf8").trim();
    if (token.length === 0) {
      throw new HansonError(
        "UNAUTHORIZED",
        "Admin token file is empty; restart the local HansOnHub daemon"
      );
    }
    return token;
  }

  /** Perform a typed loopback API request and map non-2xx responses to HansonError. */
  private async request<T>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    options: { body?: unknown; auth?: boolean; timeoutMs?: number } = {}
  ): Promise<T> {
    const headers: Record<string, string> = {
      Accept: "application/json",
    };

    if (options.auth !== false) {
      headers["X-HansonHub-Admin-Token"] = this.resolveAdminToken();
    }

    let serializedBody: string | undefined;
    if (options.body !== undefined) {
      headers["Content-Type"] = "application/json";
      serializedBody = JSON.stringify(options.body);
    }

    const effectiveTimeoutMs = options.timeoutMs ?? this.timeoutMs;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);

    let response: Response;
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: serializedBody,
        signal: controller.signal,
        // Never follow redirects: the admin header must not be replayed to another host.
        redirect: "error",
      });
    } catch (err) {
      const reason =
        err instanceof Error && err.name === "AbortError"
          ? `Daemon request timed out after ${effectiveTimeoutMs}ms`
          : `Failed to reach local HansOnHub daemon at ${this.baseUrl}`;
      throw new HansonError("INTERNAL_ERROR", reason);
    } finally {
      clearTimeout(timer);
    }

    const text = await response.text();
    let parsed: unknown = null;
    if (text.trim().length > 0) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    if (!response.ok) {
      throw this.buildErrorFromResponse(response.status, parsed);
    }

    return parsed as T;
  }

  private buildErrorFromResponse(status: number, body: unknown): HansonError {
    const container =
      isRecord(body) && isRecord(body.error)
        ? body.error
        : isRecord(body)
          ? body
          : undefined;

    const code =
      container && isKnownErrorCode(container.code)
        ? container.code
        : mapHttpStatusToErrorCode(status);

    const message =
      container && typeof container.message === "string" && container.message.trim().length > 0
        ? container.message
        : `Daemon API request failed with HTTP ${status}`;

    const details = container ? sanitizeDetails(container.details) : undefined;
    return new HansonError(code, message, details);
  }

  public async health(): Promise<HealthResponse> {
    return this.request<HealthResponse>("GET", "/api/health", { auth: false });
  }

  public async status(): Promise<DaemonStatusApiResponse> {
    return this.request<DaemonStatusApiResponse>("GET", "/api/status");
  }

  public async stopDaemon(options?: {
    stopBrowsers?: boolean;
  }): Promise<{ ok?: boolean; stopped?: boolean; stopping?: boolean; browsersPreserved?: boolean }> {
    return this.request<{
      ok?: boolean;
      stopped?: boolean;
      stopping?: boolean;
      browsersPreserved?: boolean;
    }>("POST", "/api/daemon/stop", {
      body: options ?? {},
    });
  }

  public async setPaused(paused: boolean): Promise<PauseStatusResponse> {
    return this.request<PauseStatusResponse>("POST", "/api/pause", {
      body: { paused },
    });
  }

  public async discoverProfiles() {
    return this.request<{profiles: LocalProfileChoice[]}>("GET", "/api/profiles/discover");
  }

  public async listProfiles(): Promise<ProfileRecord[]> {
    const data = await this.request<unknown>("GET", "/api/profiles");
    return unwrapEnvelope<ProfileRecord[]>(data, "profiles");
  }

  public async vaultControls() {
    const { controls } = await this.request<{ controls: Controls }>("GET", "/api/controls");
    return controls.vaults;
  }

  public async operatorSession(id: string, action: "takeover" | "resume") {
    return this.request<{ paused: boolean; targetId?: string }>(
      "POST", `/api/profiles/${encodeURIComponent(id)}/${action}`,
      { body: {}, timeoutMs: Math.max(this.timeoutMs, 35000) }
    );
  }

  public async resumeProfile(
    profileId: string,
    options?: { origin?: string; force?: boolean; pending?: string | null; ackPending?: string }
  ): Promise<{ profileId: string; paused: boolean }> {
    return this.request<{ profileId: string; paused: boolean }>(
      "POST",
      `/api/profiles/${encodeURIComponent(profileId)}/resume`,
      {
        body: {
          pending: options?.pending ?? null,
          ...(options?.ackPending ? { ackPending: options.ackPending } : {}),
          ...(options?.origin ? { origin: options.origin } : {}),
          ...(options?.force ? { force: true } : {}),
        },
        timeoutMs: Math.max(this.timeoutMs, 35_000),
      }
    );
  }

  public async createProfile(input: { id?: string; name: string }): Promise<ProfileRecord> {
    const data = await this.request<unknown>("POST", "/api/profiles", { body: input });
    return unwrapEnvelope<ProfileRecord>(data, "profile");
  }

  public async attachProfile(input: AttachProfileInput): Promise<ProfileRecord> {
    const data = await this.request<unknown>("POST", "/api/profiles/attach", { body: input });
    return unwrapEnvelope<ProfileRecord>(data, "profile");
  }

  public async attachProfileDetailed(input: AttachProfileInput): Promise<AttachProfileResponse> {
    const data = await this.request<Record<string, unknown>>("POST", "/api/profiles/attach", { body: input });
    return {
      profile: unwrapEnvelope<ProfileRecord>(data, "profile"),
      ...(typeof data?.remoteDebuggingActive === "boolean"
        ? { remoteDebuggingActive: data.remoteDebuggingActive }
        : {}),
      ...(typeof data?.inspectUrl === "string" ? { inspectUrl: data.inspectUrl } : {}),
    };
  }

  public async updateProfile(
    profileId: string,
    patch: ProfileSettingsPatch
  ): Promise<ProfileRecord> {
    const data = await this.request<unknown>(
      "PATCH",
      `/api/profiles/${encodeURIComponent(profileId)}`,
      { body: patch }
    );
    return unwrapEnvelope<ProfileRecord>(data, "profile");
  }

  public async clearProfileCookies(
    profileId: string,
    origin: string
  ): Promise<ClearProfileCookiesResponse> {
    return this.request<ClearProfileCookiesResponse>(
      "POST",
      `/api/profiles/${encodeURIComponent(profileId)}/clear-cookies`,
      { body: { origin } }
    );
  }

  public async deleteProfile(profileId: string): Promise<{ deleted: boolean }> {
    return this.request<{ deleted: boolean }>(
      "DELETE",
      `/api/profiles/${encodeURIComponent(profileId)}`
    );
  }

  public async launchProfile(
    profileId: string,
    options?: LaunchProfileOptions
  ): Promise<BrowserRuntimeState> {
    // Allow extra budget beyond the launcher's 25s CDP cold-start window on busy hosts/CI.
    const data = await this.request<unknown>(
      "POST",
      `/api/profiles/${encodeURIComponent(profileId)}/launch`,
      { body: options ?? {}, timeoutMs: Math.max(this.timeoutMs, 35_000) }
    );
    return unwrapEnvelope<BrowserRuntimeState>(data, "runtime");
  }

  public async stopProfile(profileId: string): Promise<{ stopped: boolean }> {
    return this.request<{ stopped: boolean }>(
      "POST",
      `/api/profiles/${encodeURIComponent(profileId)}/stop`,
      { timeoutMs: Math.max(this.timeoutMs, 20_000) }
    );
  }

  public async profileStatus(profileId: string): Promise<ProfileRuntimeStatusResponse> {
    return this.request<ProfileRuntimeStatusResponse>(
      "GET",
      `/api/profiles/${encodeURIComponent(profileId)}/status`
    );
  }

  public async listClients(): Promise<ClientRecord[]> {
    const data = await this.request<unknown>("GET", "/api/clients");
    return unwrapEnvelope<ClientRecord[]>(data, "clients");
  }

  public async createClient(name: string): Promise<CreatedClientResult> {
    return this.request<CreatedClientResult>("POST", "/api/clients", { body: { name } });
  }

  public async rotateClientToken(clientId: string): Promise<CreatedClientResult> {
    return this.request<CreatedClientResult>(
      "POST",
      `/api/clients/${encodeURIComponent(clientId)}/rotate`
    );
  }

  public async setClientScope(clientId: string, scopeMode: ClientScopeMode): Promise<ClientRecord> {
    const data = await this.request<unknown>(
      "POST",
      `/api/clients/${encodeURIComponent(clientId)}/scope`,
      { body: { scopeMode } }
    );
    return unwrapEnvelope<ClientRecord>(data, "client");
  }

  public async applyPolicyPreset(input: {
    clientId: string;
    profileId: string;
    presetId: string;
    interactMode?: "deny" | "approve" | "allow";
    companionInteractMode?: "deny" | "approve" | "allow";
  }): Promise<{ presetId: string; policies: OriginPolicyRecord[] }> {
    return this.request<{ presetId: string; policies: OriginPolicyRecord[] }>(
      "POST",
      "/api/policies/apply-preset",
      { body: input }
    );
  }

  public async deleteClient(clientId: string): Promise<{ revoked: boolean }> {
    return this.request<{ revoked: boolean }>(
      "DELETE",
      `/api/clients/${encodeURIComponent(clientId)}`
    );
  }

  public async listPolicies(filter?: {
    clientId?: string;
    profileId?: string;
    activeOnly?: boolean;
  }): Promise<OriginPolicyRecord[]> {
    const query = new URLSearchParams();
    if (filter?.clientId) {
      query.set("clientId", filter.clientId);
    }
    if (filter?.profileId) {
      query.set("profileId", filter.profileId);
    }
    if (filter?.activeOnly !== undefined) {
      query.set("activeOnly", String(filter.activeOnly));
    }
    const suffix = query.size > 0 ? `?${query.toString()}` : "";
    const data = await this.request<unknown>("GET", `/api/policies${suffix}`);
    return unwrapEnvelope<OriginPolicyRecord[]>(data, "policies");
  }

  public async grantPolicy(params: GrantPolicyParams): Promise<OriginPolicyRecord> {
    const data = await this.request<unknown>("POST", "/api/policies", { body: params });
    return unwrapEnvelope<OriginPolicyRecord>(data, "policy");
  }

  public async revokePolicy(params: {
    clientId: string;
    profileId: string;
    origin: string;
  }): Promise<{ revoked: boolean }> {
    return this.request<{ revoked: boolean }>("DELETE", "/api/policies", { body: params });
  }

  public async listBlockedOrigins(filter?: {
    clientId?: string;
    profileId?: string;
  }): Promise<BlockedOriginSummary[]> {
    const query = new URLSearchParams();
    if (filter?.clientId) {
      query.set("clientId", filter.clientId);
    }
    if (filter?.profileId) {
      query.set("profileId", filter.profileId);
    }
    const suffix = query.size > 0 ? `?${query.toString()}` : "";
    const data = await this.request<unknown>("GET", `/api/blocked-origins${suffix}`);
    return unwrapEnvelope<BlockedOriginSummary[]>(data, "blockedOrigins");
  }

  public async clearBlockedOrigins(filter?: {
    clientId?: string;
    profileId?: string;
    origin?: string;
  }): Promise<{ cleared: boolean }> {
    const query = new URLSearchParams();
    if (filter?.clientId) {
      query.set("clientId", filter.clientId);
    }
    if (filter?.profileId) {
      query.set("profileId", filter.profileId);
    }
    if (filter?.origin) {
      query.set("origin", filter.origin);
    }
    const suffix = query.size > 0 ? `?${query.toString()}` : "";
    return this.request<{ cleared: boolean }>("DELETE", `/api/blocked-origins${suffix}`);
  }

  public async listApprovals(filter?: {
    status?: WriteApprovalRecord["status"];
    clientId?: string;
  }): Promise<WriteApprovalRecord[]> {
    const query = new URLSearchParams();
    if (filter?.status) {
      query.set("status", filter.status);
    }
    if (filter?.clientId) {
      query.set("clientId", filter.clientId);
    }
    const suffix = query.size > 0 ? `?${query.toString()}` : "";
    const data = await this.request<unknown>("GET", `/api/approvals${suffix}`);
    return unwrapEnvelope<WriteApprovalRecord[]>(data, "approvals");
  }

  public async approveAction(approvalId: string): Promise<WriteApprovalRecord> {
    const data = await this.request<unknown>(
      "POST",
      `/api/approvals/${encodeURIComponent(approvalId)}/approve`
    );
    return unwrapEnvelope<WriteApprovalRecord>(data, "approval");
  }

  public async denyAction(approvalId: string): Promise<WriteApprovalRecord> {
    const data = await this.request<unknown>(
      "POST",
      `/api/approvals/${encodeURIComponent(approvalId)}/deny`
    );
    return unwrapEnvelope<WriteApprovalRecord>(data, "approval");
  }

  public async listAudit(limit?: number): Promise<AuditLogRecord[]> {
    const suffix = limit !== undefined ? `?limit=${encodeURIComponent(String(limit))}` : "";
    const data = await this.request<unknown>("GET", `/api/privacy/audit${suffix}`);
    return unwrapEnvelope<AuditLogRecord[]>(data, "auditLogs");
  }

  public async privacyExport(): Promise<PrivacyExport> {
    return this.request<PrivacyExport>("GET", "/api/privacy/export");
  }

  public async setTelemetry(telemetryEnabled: boolean): Promise<NodeSettings> {
    const data = await this.request<unknown>("PATCH", "/api/privacy/settings", {
      body: { telemetryEnabled },
    });
    return unwrapEnvelope<NodeSettings>(data, "settings");
  }

  public async resetGuestData(): Promise<{ ok: boolean }> {
    return this.request<{ ok: boolean }>("POST", "/api/privacy/reset", {
      body: { confirm: "RESET_LOCAL_DATA" },
    });
  }
}
