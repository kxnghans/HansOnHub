import type { Database } from "bun:sqlite";
import type {
  AppendAuditParams,
  CreateApprovalParams,
  CreateProfileParams,
  GrantPolicyParams,
  IStateStore,
  UpdatePolicyTierParams,
  UpdateProfileParams,
} from "../contracts/interfaces";
import type {
  PolicyCascadeLevel,
  PolicyCascadeRule,
  PolicyChangeRequestRecord,
  PolicyChangeRequestStatus,
  SettingChangeRequestRecord,
  SettingChangeTarget,
} from "../contracts/policy-cascade";
import type {
  ActionCategory,
  ActionRuleMap,
  AuditLogRecord,
  BlockedOriginSummary,
  ClientRecord,
  ClientScopeMode,
  CreatedClientResult,
  InteractActionType,
  NodeSettings,
  OriginPolicyRecord,
  PermissionTier,
  PrivacyExport,
  ProfileRecord,
  WriteApprovalRecord,
} from "../contracts/types";
import { ControlStore } from "./controls";
import { openDatabase } from "./db";
import { Recovery } from "./recovery";
import {
  ApprovalsRepository,
  AuditAndRecoveryRepository,
  ClientsRepository,
  ControlsRepository,
  PoliciesRepository,
  ProfilesRepository,
} from "./repositories";

/**
 * SQLite-backed implementation of IStateStore for local control metadata.
 * Delegates persistence across modular domain repositories while preserving
 * hashed-only client credentials, atomic single-use approvals, and audit hygiene.
 */
export class SqliteStateStore implements IStateStore {
  readonly recovery: Recovery;
  readonly controls: ControlStore;
  private readonly db: Database;
  private readonly profilesRepo: ProfilesRepository;
  private readonly clientsRepo: ClientsRepository;
  private readonly policiesRepo: PoliciesRepository;
  private readonly approvalsRepo: ApprovalsRepository;
  private readonly controlsRepo: ControlsRepository;
  private readonly auditRepo: AuditAndRecoveryRepository;

  constructor(dbPath: string) {
    this.db = openDatabase(dbPath);
    this.recovery = new Recovery(this.db);
    this.controls = new ControlStore(this.db);

    this.profilesRepo = new ProfilesRepository(this.db, this.controls);
    this.clientsRepo = new ClientsRepository(this.db, this.controls);
    this.auditRepo = new AuditAndRecoveryRepository(this.db, this.controls, {
      getSettings: () => this.controlsRepo.getSettings(),
      listProfiles: () => this.profilesRepo.listProfiles(),
      listClients: () => this.clientsRepo.listClients(),
      listPolicies: () => this.policiesRepo.listPolicies(),
      listApprovals: () => this.approvalsRepo.listApprovals(),
    });
    this.controlsRepo = new ControlsRepository(
      this.db,
      this.controls,
      this.profilesRepo,
      this.clientsRepo,
      () => this.policiesRepo
    );
    this.policiesRepo = new PoliciesRepository(
      this.db,
      this.controls,
      this.profilesRepo,
      this.clientsRepo,
      () => this.controlsRepo.getSettings(),
      (params) => this.auditRepo.appendAudit(params)
    );
    this.approvalsRepo = new ApprovalsRepository(
      this.db,
      this.profilesRepo,
      this.clientsRepo,
      this.policiesRepo
    );
  }

  public close(): void {
    this.db.close();
  }

  // --- Blocked Origins & Companion Presets ---

  public loadBlocked(since: string): BlockedOriginSummary[] {
    return this.auditRepo.loadBlocked(since);
  }

  public saveBlocked(entry: BlockedOriginSummary, since: string, cap: number): void {
    this.auditRepo.saveBlocked(entry, since, cap);
  }

  public clearBlocked(filter?: { clientId?: string; profileId?: string; origin?: string }): void {
    this.auditRepo.clearBlocked(filter);
  }

  public hasCompanion(parent: OriginPolicyRecord, origin: string, resource: string): boolean {
    return this.policiesRepo.hasCompanion(parent, origin, resource);
  }

  // --- Profiles ---

  public pinBrowser(
    id: string,
    kind: NonNullable<ProfileRecord["browserKind"]>,
    browserPath?: string
  ): void {
    this.profilesRepo.pinBrowser(id, kind, browserPath);
  }

  public listProfiles(): ProfileRecord[] {
    return this.profilesRepo.listProfiles();
  }

  public getProfile(profileId: string): ProfileRecord | null {
    return this.profilesRepo.getProfile(profileId);
  }

  public createProfile(params: CreateProfileParams): ProfileRecord {
    return this.profilesRepo.createProfile(params);
  }

  public updateProfile(profileId: string, patch: UpdateProfileParams): ProfileRecord {
    return this.profilesRepo.updateProfile(profileId, patch);
  }

  public deleteProfile(profileId: string): boolean {
    return this.profilesRepo.deleteProfile(profileId);
  }

  // --- Clients & Hashed Bearer Tokens ---

  public listClients(): ClientRecord[] {
    return this.clientsRepo.listClients();
  }

  public getClient(clientId: string): ClientRecord | null {
    return this.clientsRepo.getClient(clientId);
  }

  public createClient(name: string, scopeMode: ClientScopeMode = "none"): CreatedClientResult {
    return this.clientsRepo.createClient(name, scopeMode);
  }

  public rotateClientToken(clientId: string): CreatedClientResult {
    return this.clientsRepo.rotateClientToken(clientId);
  }

  public setClientScope(clientId: string, scopeMode: ClientScopeMode): ClientRecord {
    return this.clientsRepo.setClientScope(clientId, scopeMode);
  }

  public ensureExternalClient(clientId: string, name: string): ClientRecord {
    return this.clientsRepo.ensureExternalClient(clientId, name);
  }

  public verifyClientToken(bearerToken: string): ClientRecord | null {
    return this.clientsRepo.verifyClientToken(bearerToken);
  }

  public revokeClient(clientId: string): boolean {
    return this.clientsRepo.revokeClient(clientId);
  }

  // --- Origin Policies ---

  public listPolicies(filter?: {
    clientId?: string;
    profileId?: string;
    activeOnly?: boolean;
  }): OriginPolicyRecord[] {
    return this.policiesRepo.listPolicies(filter);
  }

  public getActivePolicy(
    clientId: string,
    profileId: string,
    origin: string
  ): OriginPolicyRecord | null {
    return this.policiesRepo.getActivePolicy(clientId, profileId, origin);
  }

  public addReviewedSite(policies: GrantPolicyParams[]): void {
    this.policiesRepo.addReviewedSite(policies);
  }

  public applyPolicyPreset(policies: GrantPolicyParams[], presetId?: string): OriginPolicyRecord[] {
    return this.policiesRepo.applyPolicyPreset(policies, presetId);
  }

  public tryGrantAgentSite(
    clientId: string,
    profileId: string,
    origin: string
  ): OriginPolicyRecord | null {
    return this.policiesRepo.tryGrantAgentSite(clientId, profileId, origin);
  }

  public upsertPolicy(params: GrantPolicyParams): OriginPolicyRecord {
    return this.policiesRepo.upsertPolicy(params);
  }

  public updatePolicyTier(params: UpdatePolicyTierParams): OriginPolicyRecord {
    return this.policiesRepo.updatePolicyTier(params);
  }

  public convertPolicyScope(params: {
    profileId: string;
    fromOrigin: string;
    toOrigin: string;
    clientIds?: string[];
  }): OriginPolicyRecord[] {
    return this.policiesRepo.convertPolicyScope(params);
  }

  public revokePolicy(clientId: string, profileId: string, origin: string): boolean {
    return this.policiesRepo.revokePolicy(clientId, profileId, origin);
  }

  public revokePolicyById(policyId: string): boolean {
    return this.policiesRepo.revokePolicyById(policyId);
  }

  // --- Single-use Write Approvals & Workflows ---

  public listApprovals(filter?: {
    status?: WriteApprovalRecord["status"];
    clientId?: string;
  }): WriteApprovalRecord[] {
    return this.approvalsRepo.listApprovals(filter);
  }

  public getApproval(approvalId: string): WriteApprovalRecord | null {
    return this.approvalsRepo.getApproval(approvalId);
  }

  public createApproval(params: CreateApprovalParams): WriteApprovalRecord {
    return this.approvalsRepo.createApproval(params);
  }

  public remembers(policy: OriginPolicyRecord, origin: string, target: string): boolean {
    return this.approvalsRepo.remembers(policy, origin, target);
  }

  public rememberWorkflow(id: string): WriteApprovalRecord {
    return this.approvalsRepo.rememberWorkflow(id);
  }

  public decideApproval(approvalId: string, decision: "approved" | "denied"): WriteApprovalRecord {
    return this.approvalsRepo.decideApproval(approvalId, decision);
  }

  public consumeApproval(params: {
    approvalId: string;
    clientId: string;
    profileId: string;
    origin: string;
    actionType: InteractActionType;
    targetHash: string;
  }): WriteApprovalRecord | null {
    return this.approvalsRepo.consumeApproval(params);
  }

  // --- Audit, Node Settings & Privacy Controls ---

  public appendAudit(params: AppendAuditParams): AuditLogRecord {
    return this.auditRepo.appendAudit(params);
  }

  public listAudit(limit = 100): AuditLogRecord[] {
    return this.auditRepo.listAudit(limit);
  }

  public getSettings(): NodeSettings {
    return this.controlsRepo.getSettings();
  }

  public setAgentControls(enabled: boolean, expiresAt: string | null): NodeSettings {
    return this.controlsRepo.setAgentControls(enabled, expiresAt);
  }

  public setHeadlessMode(enabled: boolean): NodeSettings {
    return this.controlsRepo.setHeadlessMode(enabled);
  }

  public setTelemetryEnabled(enabled: boolean): NodeSettings {
    return this.controlsRepo.setTelemetryEnabled(enabled);
  }

  public getKeepAwake(): boolean {
    return this.controlsRepo.getKeepAwake();
  }

  public setKeepAwake(enabled: boolean): NodeSettings {
    return this.controlsRepo.setKeepAwake(enabled);
  }

  public getPaused(): boolean {
    return this.controlsRepo.getPaused();
  }

  public setPaused(paused: boolean): NodeSettings {
    return this.controlsRepo.setPaused(paused);
  }

  public setRemotePaused(paused: boolean): void {
    this.controlsRepo.setRemotePaused(paused);
  }

  public getDefaultActionRules(): ActionRuleMap {
    return this.controlsRepo.getDefaultActionRules();
  }

  public setDefaultActionRules(rules: ActionRuleMap): NodeSettings {
    return this.controlsRepo.setDefaultActionRules(rules);
  }

  public exportPrivacyData(homeDir: string): PrivacyExport {
    return this.auditRepo.exportPrivacyData(homeDir);
  }

  public resetGuestData(): void {
    this.auditRepo.resetGuestData();
  }

  // --- 5-Level Policy Cascade & Out-of-Band Proposals ---

  public listPolicyCascadeRules(filter?: { activeOnly?: boolean }): PolicyCascadeRule[] {
    return this.policiesRepo.listPolicyCascadeRules(filter);
  }

  public upsertPolicyCascadeRule(params: {
    id?: string;
    scopeLevel: PolicyCascadeLevel;
    nodeId?: string | null;
    profileId?: string | null;
    origin?: string | null;
    actionCategory?: ActionCategory | null;
    tier: PermissionTier;
    locked?: boolean;
    note?: string | null;
  }): PolicyCascadeRule {
    return this.policiesRepo.upsertPolicyCascadeRule(params);
  }

  public revokePolicyCascadeRule(ruleId: string): boolean {
    return this.policiesRepo.revokePolicyCascadeRule(ruleId);
  }

  public quarantineProposal(kind: "policy" | "setting", id: string, reason: string): void {
    this.controlsRepo.quarantineProposal(kind, id, reason);
  }

  public listPolicyChangeRequests(filter?: {
    status?: PolicyChangeRequestStatus;
    forUpload?: boolean;
  }): PolicyChangeRequestRecord[] {
    return this.controlsRepo.listPolicyChangeRequests(filter);
  }

  public createPolicyChangeRequest(params: {
    clientId: string;
    profileId: string;
    origin: string;
    actionCategory?: ActionCategory | null;
    requestedTier: PermissionTier;
    reason: string;
    ttlSeconds?: number;
    nodeId?: string | null;
  }): PolicyChangeRequestRecord {
    return this.controlsRepo.createPolicyChangeRequest(params);
  }

  public decidePolicyChangeRequest(
    requestId: string,
    decision: "approved" | "denied",
    grantedTier?: PermissionTier,
    source?: "elicitation"
  ): PolicyChangeRequestRecord {
    return this.controlsRepo.decidePolicyChangeRequest(requestId, decision, grantedTier, source);
  }

  public listSettingChangeRequests(filter?: {
    status?: PolicyChangeRequestStatus;
    forUpload?: boolean;
  }): SettingChangeRequestRecord[] {
    return this.controlsRepo.listSettingChangeRequests(filter);
  }

  public createSettingChangeRequest(params: {
    clientId: string;
    setting: SettingChangeTarget;
    profileId?: string | null;
    requestedValue: boolean;
    reason: string;
    ttlSeconds?: number;
  }): SettingChangeRequestRecord {
    return this.controlsRepo.createSettingChangeRequest(params);
  }

  public decideSettingChangeRequest(
    requestId: string,
    decision: "approved" | "denied"
  ): SettingChangeRequestRecord {
    return this.controlsRepo.decideSettingChangeRequest(requestId, decision);
  }

  public pruneExpiredRequests(retentionDays = 14): {
    expiredCount: number;
    prunedCount: number;
  } {
    return this.auditRepo.pruneExpiredRequests(retentionDays);
  }

  public checkpointWal(): void {
    this.auditRepo.checkpointWal();
  }
}
