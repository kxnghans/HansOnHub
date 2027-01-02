import type { SupabaseClient } from "@supabase/supabase-js";
import { getFallbackRuntimeConfig } from "../utils/runtime-config";
import type {
  ApprovalReviewScreenshot,
  ChallengeResponsePayload,
  CloudEnvKey,
  ControlState,
  DevicePairingDecisionResult,
  DevicePairingDetails,
  OAuthAuthorizeInput,
  PermissionTier,
  PortalAdapter,
  PortalAuditFilter,
  PortalAuditPageOptions,
  PortalAuditPageResult,
  PortalHubControls,
  PortalNodeUpdateResult,
  PortalUpdateDispatch,
  PortalSkillItem,
  PortalSnapshot,
  PortalSubscriptionInfo,
  PresetSelection,
  ReviewedSite,
  TakeoverAction,
  TakeoverCallResult,
} from "../types";
import {
  consumeAccountSwitchQueryParams,
  ensureCloudRuntimeConfig,
  getOrCreateSupabaseClient,
  hydratePkceSessionFromUrl,
  refreshCloudSessionOnce,
  startCloudOAuth,
  supaRequest,
  type AuthClientState,
} from "./cloud/auth-client";
import type { TakeoverE2eeMeta } from "./cloud/e2ee";
import {
  addReviewedSiteRpc,
  applyPresetRpc,
  decideApprovalRpc,
  grantOriginRpc,
  readControlsBatchRpc,
  saveControlsRpc,
  saveHubControlsRpc,
  setHubControlsRpc,
  setProfileControlsRpc,
  updateAccountProfileRpc,
  type MutationsHost,
} from "./cloud/mutations";
import {
  countCloudAuditFilter,
  createOAuthAuthorizationCodeRpc,
  decideDevicePairApi,
  loadCloudAuditPage,
  lookupDevicePairApi,
  postBillingUrl,
  postManageSubscription,
} from "./cloud/pairing-billing";
import {
  buildCloudEndpointConfig,
  emitPortalEvent,
  ENV_KEY,
  getEnvKey,
  loadStoredSession,
  saveStoredSession,
  StaleSessionError,
  toStoredSession,
  writeCachedWaitlist,
  type PortalTelemetryEvent,
  type StoredSession,
} from "./cloud/session";
import type {
  HistoryCacheEntry,
  SlowCacheEntry,
  SnapshotCompatFlags,
  SnapshotRpcCacheEntry,
} from "./cloud/snapshot-fetch";
import { loadCloudSnapshot } from "./cloud/snapshot-loader";
import { projectSignedOutSnapshot } from "./cloud/snapshot-project";
import {
  executeTakeoverAction,
  fetchApprovalReviewScreenshot,
  fetchNodeSkills,
  postChallengeResponse,
  postNodeUpdate,
  postVaultPluginDecision,
  postVaultSetupEnvelope,
  resolveTakeoverStreamUrl,
  type ExtendedTakeoverInput,
  type TakeoverRelayContext,
} from "./cloud/takeover-relay";

export { nodePresence } from "./cloud/health-projection";
export { StaleSessionError } from "./cloud/session";
export {
  buildAnalyticsFromAudit,
  buildCloudAuditPagePath,
  classifyAuditEventOutcome,
  mapCloudAuditRow,
} from "./cloud/audit";

declare const __HANSONHUB_VERSION__: string | undefined;

export class CloudSupabaseAdapter implements PortalAdapter {
  public readonly mode = "cloud" as const;

  private readonly nodeVersions = new Map<string, string>();
  private readonly takeoverE2eeKeys = new Map<string, TakeoverE2eeMeta>();
  private readonly compat: SnapshotCompatFlags = {
    accountHubColumnsUnsupported: false,
    profileStreamColumnsUnsupported: false,
    nodePriorityColumnUnsupported: false,
    nodeExpiryColumnUnsupported: false,
    ownedPairingsRpcUnsupported: false,
    snapshotRpcUnsupported: false,
  };
  private billingUnavailableUntil = 0;
  private readonly authState: AuthClientState;
  private lastKnownNodeIds: string[] = [];
  private lastKnownProfiles: Array<{ nodeId: string; profileId: string }> = [];
  private slowCache: SlowCacheEntry | null = null;
  private snapshotRpcCache: SnapshotRpcCacheEntry | null = null;
  private historyCache: HistoryCacheEntry | null = null;
  private auditFilterCountCache = new Map<
    string,
    { gen: number; fetchedAt: number; count: number | null }
  >();

  public constructor() {
    const initialEnv = getEnvKey();
    this.authState = {
      env: initialEnv,
      explicitEnvOverride: false,
      runtimeConfig: getFallbackRuntimeConfig(initialEnv),
      runtimeConfigLoaded: false,
      supabaseClients: new Map<string, SupabaseClient>(),
      session: loadStoredSession(initialEnv),
      sessionGeneration: 0,
      refreshPromises: new Map<number, Promise<StoredSession | null>>(),
      accountTelemetryEnabled: null,
      prefillEmail: null,
    };
    consumeAccountSwitchQueryParams(this.authState, () => this.resetSessionState());
  }

  public getPrefillEmail(): string | null {
    return this.authState.prefillEmail;
  }

  private relayContext(): TakeoverRelayContext {
    return {
      getAccessToken: () => this.authState.session?.access_token,
      getRelayUrl: () => this.cfg().relayUrl,
      takeoverE2eeKeys: this.takeoverE2eeKeys,
    };
  }

  private mutationsHost(): MutationsHost {
    return {
      supa: <T>(p: string, init?: RequestInit) => this.supa<T>(p, init),
      emitEvent: (event, props) => this.emitEvent(event, props),
      invalidateSnapshotCaches: () => {
        this.historyCache = null;
        this.snapshotRpcCache = null;
      },
      invalidateSlowCache: () => {
        this.slowCache = null;
      },
      nodeVersions: this.nodeVersions,
      getLastKnownNodeIds: () => this.lastKnownNodeIds,
      getLastKnownProfiles: () => this.lastKnownProfiles,
      getSessionUser: () => this.authState.session?.user,
    };
  }

  private async supaFallback<T>(
    paths: readonly string[],
    onUnsupported?: { match: RegExp; mark: () => void },
    fallback?: () => T
  ): Promise<T> {
    let lastErr: unknown;
    for (let i = 0; i < paths.length; i += 1) {
      try {
        return await this.supa<T>(paths[i]!);
      } catch (err) {
        lastErr = err;
        if (i === 0 && onUnsupported && onUnsupported.match.test(String(err))) {
          onUnsupported.mark();
        }
      }
    }
    if (fallback) return fallback();
    throw lastErr;
  }

  private getSupabaseClient(env: CloudEnvKey = this.authState.env): SupabaseClient {
    return getOrCreateSupabaseClient(this.authState, this.cfg(env), env);
  }

  private cfg(env: CloudEnvKey = this.authState.env) {
    return buildCloudEndpointConfig(env, this.authState.runtimeConfig);
  }

  private resetSessionState(clearTakeoverKeys = false): void {
    this.authState.sessionGeneration += 1;
    this.authState.refreshPromises.clear();
    if (clearTakeoverKeys) this.takeoverE2eeKeys.clear();
    this.slowCache = null;
    this.historyCache = null;
    this.snapshotRpcCache = null;
    this.authState.accountTelemetryEnabled = null;
  }

  private emitEvent(event: PortalTelemetryEvent, props: Record<string, string | boolean>): void {
    emitPortalEvent(event, props, this.authState.accountTelemetryEnabled);
  }

  private refreshSessionOnce(
    env: CloudEnvKey,
    gen: number,
    refreshToken: string
  ): Promise<StoredSession | null> {
    return refreshCloudSessionOnce(
      this.authState,
      (targetEnv) => this.getSupabaseClient(targetEnv),
      env,
      gen,
      refreshToken
    );
  }

  private supa<T>(
    path: string,
    init?: RequestInit,
    hasRetried = false,
    overrideSession?: StoredSession
  ): Promise<T> {
    return supaRequest<T>(
      this.authState,
      (env) => this.cfg(env),
      (env, gen, rt) => this.refreshSessionOnce(env, gen, rt),
      path,
      init,
      hasRetried,
      overrideSession
    );
  }

  async readControls(node: string) {
    return (await this.readControlsBatch([node])).get(node) ?? null;
  }

  async readControlsBatch(nodes: string[]) {
    return readControlsBatchRpc(this.mutationsHost(), nodes);
  }

  async saveControls(node: string, state: ControlState) {
    return saveControlsRpc(this.mutationsHost(), node, state);
  }

  async saveHubControls(hub: ControlState["controls"]["hub"], expectedRevision?: number | null) {
    return saveHubControlsRpc(this.mutationsHost(), hub, expectedRevision);
  }

  async listSkills(nodeId?: string): Promise<PortalSkillItem[]> { return fetchNodeSkills(this.relayContext(), nodeId); }
  async triggerNodeUpdate(nodeId?: string, targetVersion?: string, dispatch?: PortalUpdateDispatch): Promise<PortalNodeUpdateResult> {
    return postNodeUpdate(this.relayContext(), nodeId, targetVersion, dispatch);
  }

  async sendVaultSetupEnvelope(nodeId: string, sealed: string): Promise<Record<string, unknown>> {
    return postVaultSetupEnvelope(this.relayContext(), nodeId, sealed);
  }

  resolveTakeoverStreamUrl(streamPath: string, streamTicket: string): string | null {
    return resolveTakeoverStreamUrl(this.cfg().relayUrl, streamPath, streamTicket);
  }

  async takeover(
    id: string,
    action: TakeoverAction,
    input: ExtendedTakeoverInput = {}
  ): Promise<TakeoverCallResult> {
    return executeTakeoverAction(this.relayContext(), id, action, input);
  }

  public async getApprovalReviewScreenshot(
    approvalId: string,
    nodeId?: string
  ): Promise<ApprovalReviewScreenshot | null> {
    return fetchApprovalReviewScreenshot(this.relayContext(), approvalId, nodeId);
  }

  public async decideVaultPluginProposal(id: string, decision: "approve" | "deny", nodeId?: string) {
    return postVaultPluginDecision(this.relayContext(), id, decision, nodeId);
  }

  public async respondChallenge(
    challengeId: string,
    payload: ChallengeResponsePayload,
    nodeId?: string
  ): Promise<void | "stale" | "saved" | "unsaved"> {
    return postChallengeResponse(this.relayContext(), challengeId, payload, nodeId);
  }

  public async createOAuthAuthorizationCode(input: OAuthAuthorizeInput) {
    return createOAuthAuthorizationCodeRpc(
      <T>(p: string, init?: RequestInit) => this.supa<T>(p, init),
      input
    );
  }

  public async lookupDevicePair(userCode: string): Promise<DevicePairingDetails> {
    return lookupDevicePairApi(this.authState.session?.access_token, userCode);
  }

  public async approveDevicePair(userCode: string): Promise<DevicePairingDecisionResult> {
    return decideDevicePairApi(this.authState.session?.access_token, "approve", userCode);
  }

  public async denyDevicePair(userCode: string): Promise<DevicePairingDecisionResult> {
    return decideDevicePairApi(this.authState.session?.access_token, "deny", userCode);
  }

  public async denyOwnedDevicePairing(pairingId: string): Promise<{ status: string }> {
    if (!this.authState.session?.access_token) {
      throw new Error("Sign in to deny this device pairing request.");
    }
    const res = await this.supa<{ status?: string }>(
      "/rest/v1/rpc/deny_owned_device_pairing_request",
      { method: "POST", body: JSON.stringify({ p_pairing_id: pairingId }) }
    );
    this.snapshotRpcCache = null;
    return { status: typeof res?.status === "string" ? res.status : "denied" };
  }

  public switchEnv(env: CloudEnvKey): void {
    this.resetSessionState(true);
    this.authState.explicitEnvOverride = true;
    this.authState.env = env;
    this.authState.runtimeConfig = getFallbackRuntimeConfig(env);
    this.authState.runtimeConfigLoaded = false;
    try {
      window.sessionStorage.setItem(ENV_KEY, env);
    } catch {
      // Ignore.
    }
    this.authState.session = loadStoredSession(env);
  }

  public async signInWithPassword(email: string, password: string): Promise<void> {
    await ensureCloudRuntimeConfig(this.authState);
    const env = this.authState.env;
    const gen = this.authState.sessionGeneration;
    const { data, error } = await this.getSupabaseClient(env).auth.signInWithPassword({
      email,
      password,
    });
    if (this.authState.sessionGeneration !== gen) throw new StaleSessionError();
    const stored = toStoredSession(data.session);
    if (error || !stored?.access_token) throw new Error(error?.message || "Sign-in failed.");
    this.authState.sessionGeneration += 1;
    this.authState.refreshPromises.clear();
    this.authState.accountTelemetryEnabled = null;
    this.authState.prefillEmail = null;
    this.authState.session = stored;
    saveStoredSession(env, stored);
  }

  public startOAuth(provider: "google" | "github"): void {
    startCloudOAuth(
      this.authState.env,
      (targetEnv) => this.getSupabaseClient(targetEnv),
      provider
    );
  }

  public async signOut(): Promise<void> {
    const env = this.authState.env;
    this.resetSessionState(true);
    this.authState.prefillEmail = null;
    this.authState.session = null;
    saveStoredSession(env, null);
    try {
      await this.getSupabaseClient(env).auth.signOut({ scope: "local" });
    } catch {
      // Local sign-out already cleared stored state.
    }
  }

  public async loadSnapshot(options?: { force?: boolean }): Promise<PortalSnapshot> {
    await ensureCloudRuntimeConfig(this.authState);
    await hydratePkceSessionFromUrl(this.authState, (e) => this.getSupabaseClient(e));
    const env = this.authState.env;
    const gen = this.authState.sessionGeneration;
    const version = typeof __HANSONHUB_VERSION__ === "string" ? __HANSONHUB_VERSION__ : "0.1.0";
    return loadCloudSnapshot(
      {
        env,
        gen,
        version,
        cfg: this.cfg(env),
        billingUnavailableUntil: this.billingUnavailableUntil,
        setBillingUnavailableUntil: (until) => {
          this.billingUnavailableUntil = until;
        },
        nodeVersions: this.nodeVersions,
        compat: this.compat,
        historyCache: this.historyCache,
        snapshotRpcCache: this.snapshotRpcCache,
        slowCache: this.slowCache,
        supa: <T>(p: string, init?: RequestInit) => this.supa<T>(p, init),
        supaFallback: <T>(
          paths: readonly string[],
          onUnsupported?: { match: RegExp; mark: () => void },
          fallback?: () => T
        ) => this.supaFallback<T>(paths, onUnsupported, fallback),
        getSession: () => this.authState.session,
        getSessionUser: () => this.authState.session?.user,
        isCurrentGen: () => this.authState.sessionGeneration === gen,
        signedOutSnapshot: (targetEnv, providers) =>
          projectSignedOutSnapshot({
            env: targetEnv,
            relayUrl: this.cfg(targetEnv).relayUrl,
            version,
            prefillEmail: this.authState.prefillEmail,
            providers,
          }),
        refreshSessionOnce: (rt) => this.refreshSessionOnce(env, gen, rt),
        countAllAudit: () => this.countAuditFilter("all"),
        setSlowCache: (entry) => {
          this.slowCache = entry;
        },
        setHistoryCache: (entry) => {
          this.historyCache = entry;
        },
        setSnapshotRpcCache: (entry) => {
          this.snapshotRpcCache = entry;
        },
        setAccountTelemetryEnabled: (enabled) => {
          this.authState.accountTelemetryEnabled = enabled;
        },
        setLastKnownInventory: (nodeIds, profiles) => {
          this.lastKnownNodeIds = nodeIds;
          this.lastKnownProfiles = profiles;
        },
      },
      options
    );
  }

  public async setPaused(paused: boolean): Promise<void> {
    await this.supa("/rest/v1/rpc/set_operator_nodes_paused", {
      method: "POST",
      body: JSON.stringify({ p_paused: paused }),
    });
    this.snapshotRpcCache = null;
    this.emitEvent("portal_pause_toggled", { paused });
  }

  public async setTelemetryEnabled(enabled: boolean): Promise<void> {
    const gen = this.authState.sessionGeneration;
    await this.supa("/rest/v1/rpc/set_operator_telemetry_enabled", {
      method: "POST",
      body: JSON.stringify({ p_enabled: enabled }),
    });
    if (this.authState.sessionGeneration === gen) this.authState.accountTelemetryEnabled = enabled;
    try {
      if (!enabled) window.localStorage.setItem("hansonhub.telemetry.opt_out", "1");
      else window.localStorage.removeItem("hansonhub.telemetry.opt_out");
    } catch {
      // Ignore.
    }
  }

  public async updateAccountProfile(input: { displayName: string; username: string }): Promise<void> {
    return updateAccountProfileRpc(this.mutationsHost(), input);
  }

  public async updatePassword(newPassword: string): Promise<void> {
    if (newPassword.length < 8) throw new Error("Password must be at least 8 characters.");
    const { error } = await this.getSupabaseClient(this.authState.env).auth.updateUser({
      password: newPassword,
    });
    if (error) throw new Error(error.message || "Could not update password.");
    this.slowCache = null;
  }

  public async joinWaitlist(planTier: "cloud" | "team", note?: string): Promise<void> {
    const email = this.authState.session?.user?.email;
    if (!email) throw new Error("Sign in required.");
    await this.supa("/rest/v1/rpc/join_waitlist", {
      method: "POST",
      body: JSON.stringify({ p_email: email, p_plan_tier: planTier, p_note: note ?? null }),
    });
    writeCachedWaitlist(email, planTier, "join");
    this.slowCache = null;
    this.emitEvent("site_waitlist_submitted", { plan_tier: planTier });
  }

  public async leaveWaitlist(planTier: "cloud" | "team"): Promise<void> {
    await this.supa("/rest/v1/rpc/leave_waitlist", {
      method: "POST",
      body: JSON.stringify({ p_plan_tier: planTier }),
    }).catch(() => undefined);
    writeCachedWaitlist(this.authState.session?.user?.email ?? null, planTier, "leave");
    this.slowCache = null;
  }

  public async revokeClient(clientId: string, nodeId?: string): Promise<void> {
    if (!nodeId) return;
    await this.supa(
      `/rest/v1/node_clients?node_id=eq.${encodeURIComponent(nodeId)}&client_id=eq.${encodeURIComponent(clientId)}`,
      { method: "PATCH", body: JSON.stringify({ revoked_at: new Date().toISOString(), source: "cloud" }) }
    );
  }

  public async listPresets() {
    return [];
  }

  public async applyPreset(selection: PresetSelection) {
    return applyPresetRpc(this.mutationsHost(), selection);
  }

  public async addReviewedSite(input: ReviewedSite) {
    return addReviewedSiteRpc(this.mutationsHost(), input);
  }

  public async grantOrigin(params: {
    clientId: string;
    profileId: string;
    origin: string;
    interactMode: "deny" | "approve" | "allow";
    actionRules?: Record<string, PermissionTier>;
    nodeId?: string;
  }): Promise<void> {
    return grantOriginRpc(this.mutationsHost(), params);
  }

  public async updatePolicyTier(params: {
    clientId: string;
    profileId: string;
    origin: string;
    interactMode: "deny" | "approve" | "allow";
    actionRules?: Record<string, PermissionTier>;
    nodeId?: string;
    existingPolicyId?: string;
  }): Promise<void> {
    await this.grantOrigin(params);
  }

  public async revokePolicy(policyId: string): Promise<void> {
    await this.supa(`/rest/v1/node_policies?id=eq.${encodeURIComponent(policyId)}`, {
      method: "PATCH",
      body: JSON.stringify({ revoked_at: new Date().toISOString(), source: "cloud" }),
    });
  }

  public async convertPolicyScope(params: {
    nodeId?: string;
    profileId: string;
    fromOrigin: string;
    toOrigin: string;
    clientIds?: string[];
  }): Promise<void> {
    if (!params.nodeId) throw new Error("Select a paired device before converting site scope.");
    await this.supa("/rest/v1/rpc/convert_node_policy_scope", {
      method: "POST",
      body: JSON.stringify({
        p_node_id: params.nodeId,
        p_profile_id: params.profileId,
        p_from_origin: params.fromOrigin,
        p_to_origin: params.toOrigin,
        ...(params.clientIds ? { p_client_ids: params.clientIds } : {}),
      }),
    });
    this.emitEvent("portal_policy_saved", { scope_level: "origin", tier: "scope_convert" });
  }

  public async decideApproval(approvalId: string, decision: "approved" | "denied"): Promise<void> {
    return decideApprovalRpc(this.mutationsHost(), approvalId, decision);
  }

  public async decideProposal(
    proposalId: string,
    decision: "approved" | "denied",
    grantedTier?: PermissionTier
  ): Promise<void> {
    await this.supa("/rest/v1/rpc/decide_policy_change_request", {
      method: "POST",
      body: JSON.stringify({
        p_request_id: proposalId,
        p_decision: decision,
        p_granted_tier: grantedTier ?? null,
      }),
    });
    this.historyCache = null;
    this.snapshotRpcCache = null;
    this.emitEvent("portal_proposal_decided", { decision });
  }

  public async decideSettingProposal(proposalId: string, decision: "approved" | "denied"): Promise<void> {
    await this.supa("/rest/v1/rpc/decide_setting_change_request", {
      method: "POST",
      body: JSON.stringify({ p_request_id: proposalId, p_decision: decision }),
    });
    this.historyCache = null;
    this.snapshotRpcCache = null;
    this.emitEvent("portal_proposal_decided", { decision });
  }

  public async setHubControls(patch: Partial<PortalHubControls>): Promise<void> {
    return setHubControlsRpc(this.mutationsHost(), patch);
  }

  public async setProfileControls(
    nodeId: string | undefined,
    profileId: string,
    patch: { autoLaunch?: boolean; stagingEnabled?: boolean; name?: string }
  ): Promise<void> {
    return setProfileControlsRpc(this.mutationsHost(), nodeId, profileId, patch);
  }

  public async setNodeKeepAwake(nodeId: string, keepAwake: boolean): Promise<void> {
    await this.supa("/rest/v1/rpc/set_node_keep_awake", {
      method: "POST",
      body: JSON.stringify({ p_node_id: nodeId, p_keep_awake: keepAwake }),
    });
  }

  public async setNodePriorities(nodeIds: string[]): Promise<void> {
    await this.supa("/rest/v1/rpc/set_node_priorities", {
      method: "POST",
      body: JSON.stringify({ p_node_ids: nodeIds }),
    });
    this.snapshotRpcCache = null;
  }

  public async countAuditFilter(filter: PortalAuditFilter = "all"): Promise<number | null> {
    return countCloudAuditFilter({
      filter,
      gen: this.authState.sessionGeneration,
      getCurrentGen: () => this.authState.sessionGeneration,
      accessToken: this.authState.session?.access_token,
      cfg: this.cfg(this.authState.env),
      cache: this.auditFilterCountCache,
    });
  }

  public async loadAuditPage(options: PortalAuditPageOptions = {}): Promise<PortalAuditPageResult> {
    return loadCloudAuditPage(<T>(p: string, init?: RequestInit) => this.supa<T>(p, init), options);
  }

  public async exportPrivacyData(): Promise<unknown> {
    const res = await this.supa("/rest/v1/rpc/export_operator_privacy_data", {
      method: "POST",
      body: JSON.stringify({}),
    });
    this.emitEvent("portal_privacy_exported", {});
    return res;
  }

  public async purgeOrResetData(): Promise<void> {
    await this.supa("/rest/v1/rpc/purge_operator_control_data", {
      method: "POST",
      body: JSON.stringify({}),
    });
    this.emitEvent("portal_privacy_purged", {});
  }

  public async openBillingCheckout(): Promise<string> {
    return postBillingUrl(
      this.authState.session?.access_token,
      "/api/billing/checkout",
      "Unable to open Stripe Checkout.",
      (event, props) => this.emitEvent(event, props)
    );
  }

  public async openBillingPortal(): Promise<string> {
    return postBillingUrl(
      this.authState.session?.access_token,
      "/api/billing/portal",
      "Unable to open Billing Portal."
    );
  }

  public async manageSubscription(input: {
    action: "pause" | "cancel" | "resume";
    reason?: string;
    pauseDays?: number;
  }): Promise<PortalSubscriptionInfo> {
    return postManageSubscription(this.authState.session?.access_token, input);
  }
}
