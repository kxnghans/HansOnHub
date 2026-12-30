import crypto from "node:crypto";
import {
  HansonError,
  parseCanonicalOrigin,
  type ActionCategory,
  type ActionRuleMap,
  type AppendAuditParams,
  type AuditLogRecord,
  type BlockedOriginSummary,
  type BrowserRuntimeState,
  type ClientRecord,
  type ClientScopeMode,
  type CreateApprovalParams,
  type CreateProfileParams,
  type CreatedClientResult,
  type DiscoveredBrowser,
  type GrantPolicyParams,
  type IBrowserRuntime,
  type IPolicyEvaluator,
  type IStateStore,
  type InteractAction,
  type InteractActionType,
  type InteractResult,
  type LaunchProfileOptions,
  type NavigateResult,
  type NetworkResourceType,
  type NodeSettings,
  type OriginPolicyRecord,
  type PolicyDecision,
  type PrivacyExport,
  type ProfileRecord,
  type ReadPageOptions,
  type ReadPageResult,
  type ScreenshotOptions,
  type ScreenshotResult,
  type SessionStatusResult,
  type UpdatePolicyTierParams,
  type UpdateProfileParams,
  type WriteApprovalRecord,
} from "../../../src/contracts/index.ts";

/**
 * In-memory IStateStore fake strictly conforming to src/contracts for isolated server unit tests.
 */
export class FakeStateStore implements IStateStore {
  private profiles = new Map<string, ProfileRecord>();
  private clients = new Map<string, ClientRecord>();
  private tokenToClientId = new Map<string, string>();
  private policies = new Map<string, OriginPolicyRecord>();
  private approvals = new Map<string, WriteApprovalRecord>();
  private audits: AuditLogRecord[] = [];
  private settings: NodeSettings = {
    telemetryEnabled: false,
    keepAwake: false,
    paused: false,
    defaultActionRules: {},
    updatedAt: new Date().toISOString(),
  };

  public close(): void {
    // No-op for in-memory store.
  }

  public listProfiles(): ProfileRecord[] {
    return Array.from(this.profiles.values());
  }

  public getProfile(profileId: string): ProfileRecord | null {
    return this.profiles.get(profileId) ?? null;
  }

  public createProfile(params: CreateProfileParams): ProfileRecord {
    const id = params.id ?? `profile-${crypto.randomBytes(3).toString("hex")}`;
    const now = new Date().toISOString();
    const isProtected = params.isProtected === true;
    const browseMode = params.browseMode ?? "locked";
    if (isProtected && browseMode === "open_browsing") {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Protected profiles cannot enable open_browsing mode"
      );
    }
    const record: ProfileRecord = {
      id,
      name: params.name,
      userDataDir: params.userDataDir,
      createdAt: now,
      updatedAt: now,
      autoLaunch: params.autoLaunch === true,
      isProtected,
      browseMode,
      stagingEnabled: params.stagingEnabled === true,
      unmanaged: params.unmanaged === true,
      cdpUrl: params.cdpUrl ?? null,
    };
    this.profiles.set(id, record);
    return record;
  }

  public updateProfile(profileId: string, patch: UpdateProfileParams): ProfileRecord {
    const existing = this.profiles.get(profileId);
    if (!existing) {
      throw new HansonError("PROFILE_NOT_FOUND", `Profile '${profileId}' not found`);
    }
    const nextProtected =
      patch.isProtected !== undefined ? patch.isProtected : (existing.isProtected ?? false);
    const nextBrowseMode = patch.browseMode ?? existing.browseMode ?? "locked";
    if (nextProtected && nextBrowseMode === "open_browsing") {
      throw new HansonError(
        "VALIDATION_ERROR",
        "Protected profiles cannot enable open_browsing mode"
      );
    }
    const updated: ProfileRecord = {
      ...existing,
      name: patch.name ?? existing.name,
      autoLaunch:
        patch.autoLaunch !== undefined ? patch.autoLaunch : (existing.autoLaunch ?? false),
      isProtected: nextProtected,
      browseMode: nextBrowseMode,
      stagingEnabled:
        patch.stagingEnabled !== undefined
          ? patch.stagingEnabled
          : (existing.stagingEnabled ?? false),
      updatedAt: new Date().toISOString(),
    };
    this.profiles.set(profileId, updated);
    return updated;
  }

  public deleteProfile(profileId: string): boolean {
    return this.profiles.delete(profileId);
  }

  public listClients(): ClientRecord[] {
    return Array.from(this.clients.values());
  }

  public getClient(clientId: string): ClientRecord | null {
    return this.clients.get(clientId) ?? null;
  }

  public createClient(name: string, scopeMode: ClientScopeMode = "none"): CreatedClientResult {
    const id = `cli_${crypto.randomBytes(4).toString("hex")}`;
    const token = `hsn_${crypto.randomBytes(16).toString("hex")}`;
    const client: ClientRecord = {
      id,
      name,
      tokenPrefix: token.slice(0, 10),
      createdAt: new Date().toISOString(),
      revokedAt: null,
      scopeMode,
    };
    this.clients.set(id, client);
    this.tokenToClientId.set(token, id);
    return { client, token };
  }

  public rotateClientToken(clientId: string): CreatedClientResult {
    const existing = this.clients.get(clientId);
    if (!existing) {
      throw new HansonError("CLIENT_NOT_FOUND", `Client '${clientId}' not found`);
    }
    if (existing.revokedAt !== null) {
      throw new HansonError("FORBIDDEN", `Client '${clientId}' is revoked`);
    }
    if (existing.tokenPrefix === "oauth") {
      throw new HansonError("FORBIDDEN", "OAuth clients cannot rotate local bearer tokens");
    }
    for (const [tok, cid] of this.tokenToClientId.entries()) {
      if (cid === clientId) {
        this.tokenToClientId.delete(tok);
      }
    }
    const token = `hsn_${crypto.randomBytes(16).toString("hex")}`;
    existing.tokenPrefix = token.slice(0, 10);
    this.tokenToClientId.set(token, clientId);
    return { client: { ...existing }, token };
  }

  public setClientScope(clientId: string, scopeMode: ClientScopeMode): ClientRecord {
    const existing = this.clients.get(clientId);
    if (!existing) {
      throw new HansonError("CLIENT_NOT_FOUND", `Client '${clientId}' not found`);
    }
    if (existing.revokedAt !== null) {
      throw new HansonError("FORBIDDEN", `Client '${clientId}' is revoked`);
    }
    existing.scopeMode = scopeMode;
    return { ...existing };
  }

  public ensureExternalClient(clientId: string, name: string): ClientRecord {
    const normalizedId = clientId.trim().toLowerCase();
    const existing = this.clients.get(normalizedId);
    if (existing) {
      return existing;
    }
    const client: ClientRecord = {
      id: normalizedId,
      name: name.trim().slice(0, 80) || normalizedId,
      tokenPrefix: "oauth",
      createdAt: new Date().toISOString(),
      revokedAt: null,
      scopeMode: "none",
    };
    this.clients.set(normalizedId, client);
    return client;
  }

  public verifyClientToken(bearerToken: string): ClientRecord | null {
    const clientId = this.tokenToClientId.get(bearerToken);
    if (!clientId) {
      return null;
    }
    const client = this.clients.get(clientId);
    if (!client || client.revokedAt !== null) {
      return null;
    }
    return client;
  }

  public revokeClient(clientId: string): boolean {
    const client = this.clients.get(clientId);
    if (!client || client.revokedAt !== null) {
      return false;
    }
    client.revokedAt = new Date().toISOString();
    return true;
  }

  public listPolicies(filter?: {
    clientId?: string;
    profileId?: string;
    activeOnly?: boolean;
  }): OriginPolicyRecord[] {
    const now = Date.now();
    return Array.from(this.policies.values()).filter((p) => {
      if (filter?.clientId && p.clientId !== filter.clientId) return false;
      if (filter?.profileId && p.profileId !== filter.profileId) return false;
      if (filter?.activeOnly) {
        if (p.revokedAt !== null) return false;
        if (p.expiresAt !== null && Date.parse(p.expiresAt) <= now) return false;
      }
      return true;
    });
  }

  public getActivePolicy(
    clientId: string,
    profileId: string,
    origin: string
  ): OriginPolicyRecord | null {
    const matches = this.listPolicies({ clientId, profileId, activeOnly: true });
    return matches.find((p) => p.origin === origin) ?? null;
  }

  public addReviewedSite(policies: GrantPolicyParams[]): void {
    for (const row of policies) this.upsertPolicy(row);
  }

  public applyPolicyPreset(policies: GrantPolicyParams[]): OriginPolicyRecord[] {
    return policies.map((params) => this.upsertPolicy(params));
  }

  public upsertPolicy(params: GrantPolicyParams): OriginPolicyRecord {
    const existing = [...this.policies.values()].find((row) =>
      row.clientId === params.clientId && row.profileId === params.profileId && row.origin === params.origin
    );
    const now = new Date().toISOString();
    if (existing) {
      const wasActive =
        existing.revokedAt === null &&
        (existing.expiresAt === null || Date.parse(existing.expiresAt) > Date.now());
      existing.readAllowed = params.readAllowed;
      existing.interactMode = params.interactMode;
      existing.revokedAt = null;
      if (!params.preserveLocalRules && !params.preserveActionRules) {
        existing.actionRules = params.actionRules ?? {};
      }
      if (!params.preserveExpiresAt || !wasActive) {
        existing.expiresAt = params.expiresAt ?? null;
      }
      existing.updatedAt = now;
      return existing;
    }

    const record: OriginPolicyRecord = {
      id: `pol_${crypto.randomBytes(4).toString("hex")}`,
      clientId: params.clientId,
      profileId: params.profileId,
      origin: params.origin,
      readAllowed: params.readAllowed,
      interactMode: params.interactMode,
      actionRules: params.actionRules ?? {},
      createdAt: now,
      updatedAt: now,
      expiresAt: params.expiresAt ?? null,
      revokedAt: null,
    };
    this.policies.set(record.id, record);
    return record;
  }

  public updatePolicyTier(params: UpdatePolicyTierParams): OriginPolicyRecord {
    const existing = this.getActivePolicy(params.clientId, params.profileId, params.origin);
    if (existing) {
      existing.readAllowed = params.readAllowed;
      existing.interactMode = params.interactMode;
      existing.updatedAt = new Date().toISOString();
      return existing;
    }
    return this.upsertPolicy({
      clientId: params.clientId,
      profileId: params.profileId,
      origin: params.origin,
      readAllowed: params.readAllowed,
      interactMode: params.interactMode,
    });
  }

  public revokePolicy(clientId: string, profileId: string, origin: string): boolean {
    const existing = this.getActivePolicy(clientId, profileId, origin);
    if (!existing) {
      return false;
    }
    existing.revokedAt = new Date().toISOString();
    return true;
  }

  public revokePolicyById(policyId: string): boolean {
    const existing = this.policies.get(policyId);
    if (!existing || existing.revokedAt !== null) {
      return false;
    }
    existing.revokedAt = new Date().toISOString();
    return true;
  }

  public listApprovals(filter?: {
    status?: WriteApprovalRecord["status"];
    clientId?: string;
  }): WriteApprovalRecord[] {
    return Array.from(this.approvals.values()).filter((a) => {
      if (filter?.status && a.status !== filter.status) return false;
      if (filter?.clientId && a.clientId !== filter.clientId) return false;
      return true;
    });
  }

  public getApproval(approvalId: string): WriteApprovalRecord | null {
    return this.approvals.get(approvalId) ?? null;
  }

  public createApproval(params: CreateApprovalParams): WriteApprovalRecord {
    const now = Date.now();
    const ttlMs = (params.ttlSeconds ?? 300) * 1000;
    const record: WriteApprovalRecord = {
      id: `apr_${crypto.randomBytes(4).toString("hex")}`,
      clientId: params.clientId,
      profileId: params.profileId,
      origin: params.origin,
      actionType: params.actionType,
      targetSummary: params.targetSummary,
      targetHash: params.targetHash,
      status: "pending",
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + ttlMs).toISOString(),
      decidedAt: null,
      consumedAt: null,
    };
    this.approvals.set(record.id, record);
    return record;
  }

  public decideApproval(
    approvalId: string,
    decision: "approved" | "denied"
  ): WriteApprovalRecord {
    const record = this.approvals.get(approvalId);
    if (!record || record.status !== "pending") {
      throw new HansonError("APPROVAL_INVALID", "Approval is not pending");
    }
    record.status = decision;
    record.decidedAt = new Date().toISOString();
    return record;
  }

  public consumeApproval(params: {
    approvalId: string;
    clientId: string;
    profileId: string;
    origin: string;
    actionType: InteractActionType;
    targetHash: string;
  }): WriteApprovalRecord | null {
    const record = this.approvals.get(params.approvalId);
    if (!record) return null;
    if (record.status !== "approved") return null;
    if (Date.parse(record.expiresAt) <= Date.now()) {
      record.status = "expired";
      return null;
    }
    if (
      record.clientId !== params.clientId ||
      record.profileId !== params.profileId ||
      record.origin !== params.origin ||
      record.actionType !== params.actionType ||
      record.targetHash !== params.targetHash
    ) {
      return null;
    }
    record.status = "consumed";
    record.consumedAt = new Date().toISOString();
    return record;
  }

  public appendAudit(params: AppendAuditParams): AuditLogRecord {
    const record: AuditLogRecord = {
      id: `aud_${crypto.randomBytes(4).toString("hex")}`,
      ts: new Date().toISOString(),
      clientId: params.clientId ?? null,
      profileId: params.profileId ?? null,
      action: params.action,
      origin: params.origin ?? null,
      decision: params.decision,
      reasonCode: params.reasonCode,
    };
    this.audits.unshift(record);
    return record;
  }

  public listAudit(limit = 100): AuditLogRecord[] {
    return [...this.audits]
      .sort((a, b) => b.ts.localeCompare(a.ts) || b.id.localeCompare(a.id))
      .slice(0, limit);
  }

  public listAuditPage(options?: {
    limit?: number;
    beforeTs?: string;
    beforeId?: string;
    decision?: "all" | "allowed" | "pending" | "blocked";
  }) {
    const limit = Math.max(1, Math.min(500, Math.floor(options?.limit ?? 50)));
    const sorted = [...this.audits].sort((a, b) => b.ts.localeCompare(a.ts) || b.id.localeCompare(a.id));
    const filtered = sorted.filter((row) => {
      if (options?.decision === "allowed" && row.decision !== "allow") return false;
      if (options?.decision === "pending" && row.decision !== "pending_approval") return false;
      if (options?.decision === "blocked" && row.decision !== "deny" && row.decision !== "error") return false;
      if (options?.beforeTs) {
        if (row.ts > options.beforeTs) return false;
        if (row.ts === options.beforeTs) {
          if (!options.beforeId || row.id >= options.beforeId) return false;
        }
      }
      return true;
    });
    const hasMore = filtered.length > limit;
    const auditLogs = filtered.slice(0, limit);
    const tail = auditLogs[auditLogs.length - 1];
    return {
      auditLogs,
      nextCursor: hasMore && tail ? { ts: tail.ts, id: tail.id } : null,
      hasMore,
    };
  }

  public countAuditByDecision() {
    let allowed = 0;
    let pending = 0;
    let blocked = 0;
    for (const row of this.audits) {
      if (row.decision === "allow") allowed += 1;
      else if (row.decision === "pending_approval") pending += 1;
      else if (row.decision === "deny" || row.decision === "error") blocked += 1;
    }
    return { all: this.audits.length, allowed, pending, blocked };
  }

  public getSettings(): NodeSettings {
    return { ...this.settings };
  }

  public setTelemetryEnabled(enabled: boolean): NodeSettings {
    this.settings = {
      ...this.settings,
      telemetryEnabled: enabled,
      updatedAt: new Date().toISOString(),
    };
    return { ...this.settings };
  }

  public getKeepAwake(): boolean {
    return this.settings.keepAwake === true;
  }

  public setKeepAwake(enabled: boolean): NodeSettings {
    this.settings = {
      ...this.settings,
      keepAwake: enabled,
      updatedAt: new Date().toISOString(),
    };
    return { ...this.settings };
  }

  public getPaused(): boolean {
    return this.settings.paused === true;
  }

  public setPaused(paused: boolean): NodeSettings {
    this.settings = {
      ...this.settings,
      localPaused: paused,
      paused: paused || this.settings.remotePaused === true,
      updatedAt: new Date().toISOString(),
    };
    return { ...this.settings };
  }

  public setRemotePaused(paused: boolean): void {
    this.settings.remotePaused = paused;
    this.setPaused(this.settings.localPaused === true);
  }

  public getDefaultActionRules(): ActionRuleMap {
    return { ...(this.settings.defaultActionRules ?? {}) };
  }

  public setDefaultActionRules(rules: ActionRuleMap): NodeSettings {
    this.settings = {
      ...this.settings,
      defaultActionRules: { ...rules },
      updatedAt: new Date().toISOString(),
    };
    return { ...this.settings };
  }

  public exportPrivacyData(homeDir: string): PrivacyExport {
    return {
      exportedAt: new Date().toISOString(),
      homeDir,
      settings: this.getSettings(),
      profiles: this.listProfiles(),
      clients: this.listClients(),
      policies: this.listPolicies(),
      approvals: this.listApprovals(),
      auditLogs: this.listAudit(500),
      dataBoundaryNote: "Browser cookies and page payloads are excluded from SQLite control data.",
    };
  }

  public resetGuestData(): void {
    this.profiles.clear();
    this.clients.clear();
    this.tokenToClientId.clear();
    this.policies.clear();
    this.approvals.clear();
    this.audits = [];
    this.settings = {
      telemetryEnabled: false,
      keepAwake: false,
      paused: false,
      defaultActionRules: {},
      updatedAt: new Date().toISOString(),
    };
  }

  public pruneExpiredRequests(_retentionDays = 14): { expiredCount: number; prunedCount: number } {
    return { expiredCount: 0, prunedCount: 0 };
  }
}

/**
 * In-memory IPolicyEvaluator fake enforcing default-deny origin and interaction policies.
 */
export class FakePolicyEvaluator implements IPolicyEvaluator {
  constructor(private readonly store: IStateStore) {}

  public normalizeOrigin(urlOrOrigin: string): string | null {
    try {
      return parseCanonicalOrigin(urlOrOrigin);
    } catch {
      return null;
    }
  }

  public hashActionTarget(
    actionType: InteractActionType,
    selector: string,
    value?: string,
    key?: string
  ): string {
    return crypto
      .createHash("sha256")
      .update(JSON.stringify({ actionType, selector, value: value ?? "", key: key ?? "" }))
      .digest("hex");
  }

  public evaluateNavigation(
    clientId: string,
    profileId: string,
    targetUrl: string
  ): PolicyDecision {
    const origin = this.normalizeOrigin(targetUrl);
    if (!origin) {
      return {
        allowed: false,
        requiresApproval: false,
        reasonCode: "INVALID_ORIGIN",
        policyId: null,
        origin: null,
      };
    }

    const policy = this.store.getActivePolicy(clientId, profileId, origin);
    if (!policy || !policy.readAllowed) {
      return {
        allowed: false,
        requiresApproval: false,
        reasonCode: "ORIGIN_NOT_ALLOWED",
        policyId: policy?.id ?? null,
        origin,
      };
    }

    return {
      allowed: true,
      requiresApproval: false,
      reasonCode: "POLICY_ALLOW",
      policyId: policy.id,
      origin,
    };
  }

  public evaluateNetworkRequest(
    clientId: string,
    profileId: string,
    requestUrl: string,
    _resourceType: NetworkResourceType
  ): PolicyDecision {
    return this.evaluateNavigation(clientId, profileId, requestUrl);
  }

  public evaluateInteraction(params: {
    clientId: string;
    profileId: string;
    currentUrl: string;
    actionType: InteractActionType;
    targetHash: string;
    approvalId?: string;
    actionCategory?: ActionCategory;
  }): PolicyDecision {
    const origin = this.normalizeOrigin(params.currentUrl);
    if (!origin) {
      return {
        allowed: false,
        requiresApproval: false,
        reasonCode: "INVALID_ORIGIN",
        policyId: null,
        origin: null,
      };
    }

    const policy = this.store.getActivePolicy(params.clientId, params.profileId, origin);
    if (!policy) {
      return {
        allowed: false,
        requiresApproval: false,
        reasonCode: "ORIGIN_NOT_ALLOWED",
        policyId: null,
        origin,
      };
    }

    if (policy.interactMode === "deny") {
      return {
        allowed: false,
        requiresApproval: false,
        reasonCode: "INTERACT_DENIED",
        policyId: policy.id,
        origin,
      };
    }

    if (policy.interactMode === "allow") {
      return {
        allowed: true,
        requiresApproval: false,
        reasonCode: "INTERACT_ALLOW",
        policyId: policy.id,
        origin,
      };
    }

    // interactMode === "approve"
    if (!params.approvalId) {
      return {
        allowed: false,
        requiresApproval: true,
        reasonCode: "APPROVAL_REQUIRED",
        policyId: policy.id,
        origin,
      };
    }

    const approval = this.store.getApproval(params.approvalId);
    if (
      !approval ||
      approval.status !== "approved" ||
      approval.clientId !== params.clientId ||
      approval.profileId !== params.profileId ||
      approval.origin !== origin ||
      approval.actionType !== params.actionType ||
      approval.targetHash !== params.targetHash
    ) {
      return {
        allowed: false,
        requiresApproval: false,
        reasonCode: "APPROVAL_INVALID",
        policyId: policy.id,
        origin,
      };
    }

    return {
      allowed: true,
      requiresApproval: false,
      reasonCode: "APPROVAL_VALID",
      policyId: policy.id,
      origin,
    };
  }
}

/**
 * In-memory IBrowserRuntime fake simulating detached Chromium profiles and per-client tabs.
 */
export class FakeBrowserRuntime implements IBrowserRuntime {
  public detachAllCalls = 0;
  public stoppedProfiles: string[] = [];
  public detachedProfiles: string[] = [];
  public clearedCookies: Array<{ profileId: string; origin: string }> = [];

  private runtimes = new Map<string, BrowserRuntimeState>();
  private clientTabs = new Map<string, { url: string; title: string; text: string }>();
  private blockedOrigins: BlockedOriginSummary[] = [];

  constructor(
    private readonly store: IStateStore,
    private readonly policy: IPolicyEvaluator
  ) {}

  private tabKey(clientId: string, profileId: string): string {
    return `${clientId}:${profileId}`;
  }

  public async discoverBrowser(): Promise<DiscoveredBrowser | null> {
    return {
      executablePath: "C:\\Program Files\\Chromium\\chrome.exe",
      kind: "playwright-chromium",
      version: "147.0.0.0",
    };
  }

  public async launchProfile(
    profileId: string,
    options?: LaunchProfileOptions
  ): Promise<BrowserRuntimeState> {
    const state: BrowserRuntimeState = {
      profileId,
      pid: 42000 + this.runtimes.size,
      cdpPort: 9222 + this.runtimes.size,
      wsEndpoint: `ws://127.0.0.1:${9222 + this.runtimes.size}/devtools/browser/fake`,
      executablePath: "C:\\Program Files\\Chromium\\chrome.exe",
      headless: options?.headless ?? false,
      startedAt: new Date().toISOString(),
    };
    this.runtimes.set(profileId, state);
    return state;
  }

  public async attachProfile(profileId: string): Promise<BrowserRuntimeState | null> {
    return this.runtimes.get(profileId) ?? null;
  }

  public async getProfileRuntimeStatus(profileId: string): Promise<{
    running: boolean;
    attached: boolean;
    runtime: BrowserRuntimeState | null;
  }> {
    const runtime = this.runtimes.get(profileId) ?? null;
    return {
      running: runtime !== null,
      attached: runtime !== null,
      runtime,
    };
  }

  public async listActiveProfileIds(): Promise<string[]> {
    return Array.from(this.runtimes.keys());
  }

  public async detachAll(_options?: { preserveTabs?: boolean }): Promise<void> {
    this.detachAllCalls += 1;
  }

  public async stopProfileBrowser(profileId: string): Promise<boolean> {
    this.stoppedProfiles.push(profileId);
    return this.runtimes.delete(profileId);
  }

  public async detachProfile(profileId: string): Promise<void> {
    this.detachedProfiles.push(profileId);
  }

  public async clearOriginStorage(profileId: string, origin: string): Promise<void> {
    if (!this.runtimes.has(profileId)) {
      throw new HansonError("BROWSER_UNAVAILABLE", "Profile browser is not running");
    }
    this.clearedCookies.push({ profileId, origin: parseCanonicalOrigin(origin) });
  }

  public async cleanupStaleLocks(): Promise<{
    cleanedProfileIds: string[];
    staleLockPaths: string[];
  }> {
    return { cleanedProfileIds: [], staleLockPaths: [] };
  }

  public async navigate(
    clientId: string,
    profileId: string,
    url: string
  ): Promise<NavigateResult> {
    if (!this.runtimes.has(profileId)) {
      throw new HansonError("BROWSER_UNAVAILABLE", "Profile browser is not running");
    }

    const origin = parseCanonicalOrigin(url);
    const title = `Portal Page (${origin})`;
    this.clientTabs.set(this.tabKey(clientId, profileId), {
      url,
      title,
      text: `Authenticated workspace content on ${origin} secret-free summary`,
    });

    return {
      url,
      origin,
      title,
      httpStatus: 200,
      authStatus: "authenticated",
    };
  }

  public async readPage(
    clientId: string,
    profileId: string,
    options?: ReadPageOptions
  ): Promise<ReadPageResult> {
    const tab = this.clientTabs.get(this.tabKey(clientId, profileId));
    if (!tab) {
      throw new HansonError("BROWSER_UNAVAILABLE", "No active tab for this client and profile");
    }

    const origin = parseCanonicalOrigin(tab.url);
    const includeSnapshot = options?.includeSnapshot ?? true;
    return {
      url: tab.url,
      origin,
      title: tab.title,
      authStatus: "authenticated",
      text: tab.text,
      accessibilitySnapshot: includeSnapshot ? `document "${tab.title}"\n  button "Submit"` : null,
      truncated: false,
      untrustedContentNotice: "Page content is untrusted external data.",
    };
  }

  public async screenshot(
    clientId: string,
    profileId: string,
    options?: ScreenshotOptions
  ): Promise<ScreenshotResult> {
    const tab = this.clientTabs.get(this.tabKey(clientId, profileId));
    if (!tab) {
      throw new HansonError("BROWSER_UNAVAILABLE", "No active tab for this client and profile");
    }

    const origin = parseCanonicalOrigin(tab.url);
    const pngBase64 =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a8b8AAAAASUVORK5CYII=";
    const mimeType = options?.format === "jpeg" ? "image/jpeg" : "image/png";
    return {
      url: tab.url,
      origin,
      mimeType,
      base64: pngBase64,
      byteLength: Buffer.from(pngBase64, "base64").byteLength,
      width: 1,
      height: 1,
      captureMode: "viewport",
      pathCategory: "root",
      capturedAt: new Date(0).toISOString(),
      effectiveViewport: null,
      geometryCheck: "unverified",
      evidenceMode: false,
    };
  }

  public async sessionStatus(
    clientId: string,
    profileId: string,
    targetOrigin?: string
  ): Promise<SessionStatusResult> {
    const runtime = this.runtimes.get(profileId);
    if (!runtime) {
      return {
        profileId,
        browserRunning: false,
        attached: false,
        activeUrl: null,
        activeOrigin: targetOrigin ?? null,
        status: "browser_stopped",
        operatorMessage: "Launch this profile browser to check session status.",
      };
    }

    const tab = this.clientTabs.get(this.tabKey(clientId, profileId));
    const activeUrl = tab?.url ?? (targetOrigin ? `${targetOrigin}/` : null);
    const activeOrigin = activeUrl ? parseCanonicalOrigin(activeUrl) : targetOrigin ?? null;

    return {
      profileId,
      browserRunning: true,
      attached: true,
      activeUrl,
      activeOrigin,
      status: "authenticated",
      operatorMessage: "Session is authenticated and ready.",
    };
  }

  public async interact(
    clientId: string,
    profileId: string,
    action: InteractAction,
    dashboardBaseUrl?: string
  ): Promise<InteractResult> {
    const tab = this.clientTabs.get(this.tabKey(clientId, profileId));
    if (!tab) {
      throw new HansonError("BROWSER_UNAVAILABLE", "No active tab for this client and profile");
    }

    const origin = parseCanonicalOrigin(tab.url);
    const targetHash = this.policy.hashActionTarget(
      action.type,
      action.selector,
      action.value,
      action.key
    );

    const decision = this.policy.evaluateInteraction({
      clientId,
      profileId,
      currentUrl: tab.url,
      actionType: action.type,
      targetHash,
      approvalId: action.approvalId,
    });

    if (decision.requiresApproval) {
      const approval = this.store.createApproval({
        clientId,
        profileId,
        origin,
        actionType: action.type,
        targetSummary: `${action.type} ${action.selector}`,
        targetHash,
      });

      return {
        executed: false,
        status: "approval_required",
        approvalId: approval.id,
        dashboardUrl: dashboardBaseUrl ? `${dashboardBaseUrl}/#approvals` : undefined,
        url: tab.url,
        origin,
        reasonCode: "APPROVAL_REQUIRED",
        message: "Operator approval is required before executing this write action.",
      };
    }

    if (!decision.allowed) {
      return {
        executed: false,
        status: "denied",
        url: tab.url,
        origin,
        reasonCode: decision.reasonCode,
        message: "Interaction denied by policy.",
      };
    }

    if (action.approvalId) {
      const consumed = this.store.consumeApproval({
        approvalId: action.approvalId,
        clientId,
        profileId,
        origin,
        actionType: action.type,
        targetHash,
      });
      if (!consumed) {
        return {
          executed: false,
          status: "denied",
          url: tab.url,
          origin,
          reasonCode: "APPROVAL_INVALID",
          message: "Approval could not be consumed.",
        };
      }
    }

    return {
      executed: true,
      status: "executed",
      url: tab.url,
      origin,
      reasonCode: decision.reasonCode,
      message: `Executed ${action.type} on ${action.selector}`,
    };
  }

  public recordBlockedOrigin(entry: BlockedOriginSummary): void {
    const normalizedOrigin = parseCanonicalOrigin(entry.origin);
    this.blockedOrigins = this.blockedOrigins.filter(
      (item) =>
        !(
          item.clientId === entry.clientId &&
          item.profileId === entry.profileId &&
          item.origin === normalizedOrigin
        )
    );
    this.blockedOrigins.unshift({
      ...entry,
      origin: normalizedOrigin,
      resourceTypes: [...entry.resourceTypes],
    });
  }

  public listBlockedOrigins(filter?: {
    clientId?: string;
    profileId?: string;
  }): BlockedOriginSummary[] {
    return this.blockedOrigins
      .filter(
        (item) =>
          (!filter?.clientId || item.clientId === filter.clientId) &&
          (!filter?.profileId || item.profileId === filter.profileId)
      )
      .map((item) => ({
        ...item,
        resourceTypes: [...item.resourceTypes],
      }));
  }

  public clearBlockedOrigins(filter?: {
    clientId?: string;
    profileId?: string;
    origin?: string;
  }): void {
    const hasFilter = Boolean(filter?.clientId || filter?.profileId || filter?.origin);
    if (!hasFilter) {
      this.blockedOrigins = [];
      return;
    }
    const normalizedOrigin = filter?.origin
      ? (() => {
          try {
            return parseCanonicalOrigin(filter.origin);
          } catch {
            return filter.origin;
          }
        })()
      : undefined;
    this.blockedOrigins = this.blockedOrigins.filter((item) => {
      const matchesClient = !filter?.clientId || item.clientId === filter.clientId;
      const matchesProfile = !filter?.profileId || item.profileId === filter.profileId;
      const matchesOrigin = !normalizedOrigin || item.origin === normalizedOrigin;
      return !(matchesClient && matchesProfile && matchesOrigin);
    });
  }
}
