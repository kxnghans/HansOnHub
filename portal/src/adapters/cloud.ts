import type {
  CascadeLevel,
  ClientScopeMode,
  CloudEnvKey,
  PermissionTier,
  PortalAdapter,
  PortalSnapshot,
} from "../types";

const CLOUD_ENVIRONMENTS: Record<CloudEnvKey, { url: string; publishableKey: string }> = {
  prod: {
    url: "https://apunsfabsndizoedcbuv.supabase.co",
    publishableKey: "sb_publishable_rbvVPVOsVbUpLjIfhznhhQ_uQ0EalDq",
  },
  qa: {
    url: "https://mlsvewqfkhqfktwiaebn.supabase.co",
    publishableKey: "sb_publishable_fKBS3o9pxugot8RflQRfZw_LeLlo4kq",
  },
};

const ENV_KEY = "hansonhub.portal.env";
const SESSION_PREFIX = "hansonhub.portal.session.";

interface StoredSession {
  access_token: string;
  refresh_token?: string;
  user?: { id?: string; email?: string };
}

function getEnvKey(): CloudEnvKey {
  try {
    const stored = window.sessionStorage.getItem(ENV_KEY);
    if (stored === "qa" || stored === "prod") {
      return stored;
    }
  } catch {
    // Ignore storage restriction.
  }
  const host = window.location.hostname.toLowerCase();
  if (host.startsWith("qa.") || host.includes("pages.dev")) {
    return "qa";
  }
  return "prod";
}

function loadStoredSession(env: CloudEnvKey): StoredSession | null {
  try {
    const raw = window.sessionStorage.getItem(`${SESSION_PREFIX}${env}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredSession;
    return parsed?.access_token ? parsed : null;
  } catch {
    return null;
  }
}

function saveStoredSession(env: CloudEnvKey, session: StoredSession | null): void {
  try {
    if (!session) {
      window.sessionStorage.removeItem(`${SESSION_PREFIX}${env}`);
    } else {
      window.sessionStorage.setItem(`${SESSION_PREFIX}${env}`, JSON.stringify(session));
    }
  } catch {
    // Ignore storage restriction.
  }
}

function emitPortalEvent(event: string, properties: Record<string, string | boolean>): void {
  const host = window.location.hostname.toLowerCase();
  if (host === "127.0.0.1" || host === "localhost" || host === "::1") return;
  try {
    if (window.localStorage.getItem("hansonhub.telemetry.opt_out") === "1") return;
  } catch {
    return;
  }
  void fetch("/api/t", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event, surface: "portal", properties }),
    keepalive: true,
  }).catch(() => undefined);
}

export class CloudSupabaseAdapter implements PortalAdapter {
  public readonly mode = "cloud" as const;
  private env: CloudEnvKey = getEnvKey();
  private session: StoredSession | null = loadStoredSession(this.env);

  private cfg() {
    return CLOUD_ENVIRONMENTS[this.env];
  }

  private async hydrateOAuthHashIfPresent(): Promise<void> {
    const hash = window.location.hash.replace(/^#/, "");
    if (!hash.includes("access_token=")) {
      return;
    }
    const params = new URLSearchParams(hash);
    const accessToken = params.get("access_token");
    if (!accessToken) {
      return;
    }
    const refreshToken = params.get("refresh_token") || undefined;
    const userRes = await fetch(`${this.cfg().url}/auth/v1/user`, {
      headers: {
        apikey: this.cfg().publishableKey,
        Authorization: `Bearer ${accessToken}`,
      },
    });
    if (userRes.ok) {
      const user = (await userRes.json()) as { id?: string; email?: string };
      this.session = { access_token: accessToken, refresh_token: refreshToken, user };
      saveStoredSession(this.env, this.session);
      window.history.replaceState(null, "", window.location.pathname);
    }
  }

  private async supa<T>(path: string, init?: RequestInit): Promise<T> {
    if (!this.session?.access_token) {
      throw new Error("Sign in required.");
    }
    const res = await fetch(`${this.cfg().url}${path}`, {
      ...init,
      headers: {
        apikey: this.cfg().publishableKey,
        Authorization: `Bearer ${this.session.access_token}`,
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
    const text = await res.text();
    const data = text ? (JSON.parse(text) as unknown) : null;
    if (!res.ok) {
      if (res.status === 401) {
        this.session = null;
        saveStoredSession(this.env, null);
      }
      const msg =
        data && typeof data === "object" && "message" in data
          ? String((data as { message: unknown }).message)
          : `Control plane request failed (${res.status})`;
      throw new Error(msg);
    }
    return data as T;
  }

  private async detectAuthProviders(): Promise<{ googleEnabled: boolean; githubEnabled: boolean }> {
    try {
      const res = await fetch(`${this.cfg().url}/auth/v1/settings`, {
        headers: { apikey: this.cfg().publishableKey },
      });
      if (!res.ok) return { googleEnabled: false, githubEnabled: false };
      const settings = (await res.json()) as { external?: { google?: boolean; github?: boolean } };
      return {
        googleEnabled: settings.external?.google === true,
        githubEnabled: settings.external?.github === true,
      };
    } catch {
      return { googleEnabled: false, githubEnabled: false };
    }
  }

  public switchEnv(env: CloudEnvKey): void {
    this.env = env;
    try {
      window.sessionStorage.setItem(ENV_KEY, env);
    } catch {
      // Ignore.
    }
    this.session = loadStoredSession(env);
  }

  public async signInWithPassword(email: string, password: string): Promise<void> {
    const res = await fetch(`${this.cfg().url}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        apikey: this.cfg().publishableKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email, password }),
    });
    const data = (await res.json()) as StoredSession & { error_description?: string; msg?: string };
    if (!res.ok || !data.access_token) {
      throw new Error(data.error_description || data.msg || "Sign-in failed.");
    }
    this.session = data;
    saveStoredSession(this.env, data);
    emitPortalEvent("portal_signed_in", { provider: "email" });
  }

  public startOAuth(provider: "google" | "github"): void {
    const redirectTo = `${window.location.origin}/portal/`;
    const url = new URL(`${this.cfg().url}/auth/v1/authorize`);
    url.searchParams.set("provider", provider);
    url.searchParams.set("redirect_to", redirectTo);
    window.location.assign(url.toString());
  }

  public async signOut(): Promise<void> {
    this.session = null;
    saveStoredSession(this.env, null);
  }

  public async loadSnapshot(): Promise<PortalSnapshot> {
    await this.hydrateOAuthHashIfPresent();
    const providers = await this.detectAuthProviders();

    if (!this.session?.access_token) {
      return {
        status: {
          connected: false,
          mode: "cloud",
          version: "0.1.0-beta.2",
          endpoint: "https://relay.hansonhub.dev/mcp",
          paused: false,
          telemetryEnabled: true,
        },
        auth: {
          requiresSignIn: true,
          email: null,
          env: this.env,
          googleEnabled: providers.googleEnabled,
          githubEnabled: providers.githubEnabled,
        },
        nodes: [],
        profiles: [],
        clients: [],
        policies: [],
        cascadeRules: [],
        approvals: [],
        proposals: [],
        blockedOrigins: [],
        audit: [],
      };
    }

    const [
      accounts,
      nodes,
      profiles,
      clients,
      policies,
      cascadeRules,
      approvals,
      proposals,
      blocked,
      audit,
    ] = await Promise.all([
      this.supa<Array<Record<string, unknown>>>(
        "/rest/v1/operator_accounts?select=plan_tier,monthly_relay_call_cap,monthly_relay_calls_used,nodes_paused,telemetry_enabled,stripe_subscription_status&limit=1"
      ).catch(() => []),
      this.supa<Array<Record<string, unknown>>>(
        "/rest/v1/nodes?select=id,name,platform,daemon_version,status,last_seen_at&order=created_at.desc"
      ).catch(() => []),
      this.supa<Array<Record<string, unknown>>>(
        "/rest/v1/node_profiles?select=node_id,profile_id,display_name,health_status&order=updated_at.desc"
      ).catch(() => []),
      this.supa<Array<Record<string, unknown>>>(
        "/rest/v1/node_clients?select=node_id,client_id,name,scope_mode,revoked_at&order=updated_at.desc"
      ).catch(() => []),
      this.supa<Array<Record<string, unknown>>>(
        "/rest/v1/node_policies?select=id,node_id,client_id,profile_id,origin,read_allowed,interact_mode,revoked_at&order=updated_at.desc&limit=200"
      ).catch(() => []),
      this.supa<Array<Record<string, unknown>>>(
        "/rest/v1/policy_cascade_rules?select=id,scope_level,node_id,profile_id,origin,action_category,tier,locked,note,revoked_at&revoked_at=is.null&order=updated_at.desc"
      ).catch(() => []),
      this.supa<Array<Record<string, unknown>>>(
        "/rest/v1/approval_requests?select=id,node_id,client_id,profile_id,origin,action_type,target_summary,status,expires_at&order=created_at.desc&limit=50"
      ).catch(() => []),
      this.supa<Array<Record<string, unknown>>>(
        "/rest/v1/policy_change_requests?select=id,node_id,client_id,profile_id,origin,action_category,requested_tier,reason,status,expires_at&order=created_at.desc&limit=50"
      ).catch(() => []),
      this.supa<Array<Record<string, unknown>>>(
        "/rest/v1/node_blocked_origins?select=node_id,client_id,profile_id,origin,hit_count,last_seen_at&order=last_seen_at.desc&limit=50"
      ).catch(() => []),
      this.supa<Array<Record<string, unknown>>>(
        "/rest/v1/audit_events?select=id,ts,action,origin,decision,reason_code&order=ts.desc&limit=40"
      ).catch(() => []),
    ]);

    const account = accounts[0] ?? {};
    const anyOnline = nodes.some((n) => n.status === "online");

    return {
      status: {
        connected: anyOnline,
        mode: "cloud",
        version: "0.1.0-beta.2",
        endpoint: "https://relay.hansonhub.dev/mcp",
        paused: account.nodes_paused === true,
        telemetryEnabled: account.telemetry_enabled !== false,
        planTier: String(account.plan_tier ?? "free"),
        monthlyCallsUsed: Number(account.monthly_relay_calls_used ?? 0),
        monthlyCallCap: Number(account.monthly_relay_call_cap ?? 1000),
        stripeStatus:
          typeof account.stripe_subscription_status === "string"
            ? account.stripe_subscription_status
            : null,
      },
      auth: {
        requiresSignIn: false,
        email: this.session.user?.email ?? "Operator",
        env: this.env,
        googleEnabled: providers.googleEnabled,
        githubEnabled: providers.githubEnabled,
      },
      nodes: nodes.map((n) => ({
        id: String(n.id),
        name: String(n.name || n.id),
        platform: String(n.platform || "unknown"),
        daemonVersion: String(n.daemon_version || ""),
        status: String(n.status || "offline"),
        transport: "HansOn Relay",
        lastSeenAt: typeof n.last_seen_at === "string" ? n.last_seen_at : null,
      })),
      profiles: profiles.map((p) => ({
        id: String(p.profile_id),
        nodeId: String(p.node_id),
        name: String(p.display_name || p.profile_id),
        healthStatus: String(p.health_status || "unknown"),
      })),
      clients: clients.map((c) => ({
        id: String(c.client_id),
        nodeId: String(c.node_id),
        name: String(c.name || c.client_id),
        scopeMode: (c.scope_mode as ClientScopeMode) || "some",
        revokedAt: typeof c.revoked_at === "string" ? c.revoked_at : null,
      })),
      policies: policies.map((p) => ({
        id: String(p.id),
        nodeId: String(p.node_id),
        clientId: String(p.client_id),
        profileId: String(p.profile_id),
        origin: String(p.origin),
        readAllowed: p.read_allowed !== false,
        interactMode: (p.interact_mode as "deny" | "approve" | "allow") || "approve",
        revokedAt: typeof p.revoked_at === "string" ? p.revoked_at : null,
      })),
      cascadeRules: cascadeRules.map((r) => ({
        id: String(r.id),
        scopeLevel: r.scope_level as CascadeLevel,
        nodeId: typeof r.node_id === "string" ? r.node_id : null,
        profileId: typeof r.profile_id === "string" ? r.profile_id : null,
        origin: typeof r.origin === "string" ? r.origin : null,
        actionCategory: typeof r.action_category === "string" ? r.action_category : null,
        tier: r.tier as PermissionTier,
        locked: r.locked === true,
        note: typeof r.note === "string" ? r.note : null,
      })),
      approvals: approvals.map((a) => ({
        id: String(a.id),
        nodeId: String(a.node_id),
        clientId: String(a.client_id),
        profileId: String(a.profile_id),
        origin: String(a.origin),
        actionType: String(a.action_type),
        targetSummary: String(a.target_summary),
        status: String(a.status),
        expiresAt: String(a.expires_at),
      })),
      proposals: proposals.map((pr) => ({
        id: String(pr.id),
        nodeId: String(pr.node_id),
        clientId: String(pr.client_id),
        profileId: String(pr.profile_id),
        origin: String(pr.origin),
        actionCategory: typeof pr.action_category === "string" ? pr.action_category : null,
        requestedTier: pr.requested_tier as PermissionTier,
        reason: String(pr.reason),
        status: String(pr.status),
        expiresAt: String(pr.expires_at),
      })),
      blockedOrigins: blocked.map((b) => ({
        nodeId: String(b.node_id),
        clientId: String(b.client_id),
        profileId: String(b.profile_id),
        origin: String(b.origin),
        count: Number(b.hit_count ?? 1),
        lastSeenAt: String(b.last_seen_at),
      })),
      audit: audit.map((e) => ({
        id: String(e.id),
        ts: String(e.ts),
        action: String(e.action),
        origin: typeof e.origin === "string" ? e.origin : null,
        decision: String(e.decision),
        reasonCode: String(e.reason_code),
      })),
    };
  }

  public async setPaused(paused: boolean): Promise<void> {
    await this.supa("/rest/v1/rpc/set_operator_nodes_paused", {
      method: "POST",
      body: JSON.stringify({ p_paused: paused }),
    });
    emitPortalEvent("portal_pause_toggled", { paused });
  }

  public async setTelemetryEnabled(enabled: boolean): Promise<void> {
    await this.supa("/rest/v1/rpc/set_operator_telemetry_enabled", {
      method: "POST",
      body: JSON.stringify({ p_enabled: enabled }),
    });
    try {
      if (!enabled) {
        window.localStorage.setItem("hansonhub.telemetry.opt_out", "1");
      } else {
        window.localStorage.removeItem("hansonhub.telemetry.opt_out");
      }
    } catch {
      // Ignore.
    }
  }

  public async setClientScope(
    clientId: string,
    scopeMode: ClientScopeMode,
    nodeId?: string
  ): Promise<void> {
    if (!nodeId) throw new Error("nodeId is required for cloud client scope updates.");
    await this.supa(
      `/rest/v1/node_clients?node_id=eq.${encodeURIComponent(nodeId)}&client_id=eq.${encodeURIComponent(clientId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ scope_mode: scopeMode, source: "cloud" }),
      }
    );
  }

  public async revokeClient(clientId: string, nodeId?: string): Promise<void> {
    if (!nodeId) return;
    await this.supa(
      `/rest/v1/node_clients?node_id=eq.${encodeURIComponent(nodeId)}&client_id=eq.${encodeURIComponent(clientId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ revoked_at: new Date().toISOString(), source: "cloud" }),
      }
    );
  }

  public async grantOrigin(params: {
    clientId: string;
    profileId: string;
    origin: string;
    interactMode: "deny" | "approve" | "allow";
    nodeId?: string;
  }): Promise<void> {
    if (!params.nodeId) throw new Error("Select a node before granting an origin.");
    const id = `cloud_${crypto.randomUUID().slice(0, 12)}`;
    await this.supa("/rest/v1/node_policies", {
      method: "POST",
      headers: { Prefer: "resolution=merge-duplicates" },
      body: JSON.stringify({
        id,
        node_id: params.nodeId,
        client_id: params.clientId,
        profile_id: params.profileId,
        origin: params.origin,
        read_allowed: true,
        interact_mode: params.interactMode,
        source: "cloud",
        revoked_at: null,
      }),
    });
    emitPortalEvent("portal_policy_saved", { scope_level: "origin", tier: params.interactMode });
  }

  public async revokePolicy(policyId: string): Promise<void> {
    await this.supa(`/rest/v1/node_policies?id=eq.${encodeURIComponent(policyId)}`, {
      method: "PATCH",
      body: JSON.stringify({ revoked_at: new Date().toISOString(), source: "cloud" }),
    });
  }

  public async upsertCascadeRule(input: {
    scopeLevel: CascadeLevel;
    nodeId?: string | null;
    profileId?: string | null;
    origin?: string | null;
    actionCategory?: string | null;
    tier: PermissionTier;
    locked: boolean;
    note?: string | null;
  }): Promise<void> {
    const id = `cas_${crypto.randomUUID().slice(0, 12)}`;
    await this.supa("/rest/v1/policy_cascade_rules", {
      method: "POST",
      body: JSON.stringify({
        id,
        scope_level: input.scopeLevel,
        node_id: input.nodeId || null,
        profile_id: input.profileId || null,
        origin: input.origin || null,
        action_category: input.actionCategory || null,
        tier: input.tier,
        locked: input.locked,
        note: input.note || null,
      }),
    });
    emitPortalEvent("portal_policy_saved", { scope_level: input.scopeLevel, tier: input.tier });
  }

  public async revokeCascadeRule(ruleId: string): Promise<void> {
    await this.supa(`/rest/v1/policy_cascade_rules?id=eq.${encodeURIComponent(ruleId)}`, {
      method: "PATCH",
      body: JSON.stringify({ revoked_at: new Date().toISOString() }),
    });
  }

  public async decideApproval(approvalId: string, decision: "approved" | "denied"): Promise<void> {
    await this.supa(`/rest/v1/approval_requests?id=eq.${encodeURIComponent(approvalId)}&status=eq.pending`, {
      method: "PATCH",
      body: JSON.stringify({ status: decision, decided_at: new Date().toISOString() }),
    });
    emitPortalEvent("portal_approval_decided", { decision });
  }

  public async decideProposal(proposalId: string, decision: "approved" | "denied"): Promise<void> {
    await this.supa("/rest/v1/rpc/decide_policy_change_request", {
      method: "POST",
      body: JSON.stringify({ p_request_id: proposalId, p_decision: decision }),
    });
    emitPortalEvent("portal_proposal_decided", { decision });
  }

  public async exportPrivacyData(): Promise<unknown> {
    const res = await this.supa("/rest/v1/rpc/export_operator_privacy_data", {
      method: "POST",
      body: JSON.stringify({}),
    });
    emitPortalEvent("portal_privacy_exported", {});
    return res;
  }

  public async purgeOrResetData(): Promise<void> {
    await this.supa("/rest/v1/rpc/purge_operator_control_data", {
      method: "POST",
      body: JSON.stringify({}),
    });
    emitPortalEvent("portal_privacy_purged", {});
  }

  public async openBillingCheckout(): Promise<string> {
    if (!this.session?.access_token) throw new Error("Sign in required.");
    const res = await fetch("/api/billing/checkout", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    const data = (await res.json()) as { url?: string; error?: string };
    if (!res.ok || !data.url) throw new Error(data.error || "Unable to open Stripe Checkout.");
    emitPortalEvent("portal_billing_started", { plan_tier: "relay" });
    return data.url;
  }

  public async openBillingPortal(): Promise<string> {
    if (!this.session?.access_token) throw new Error("Sign in required.");
    const res = await fetch("/api/billing/portal", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.session.access_token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({}),
    });
    const data = (await res.json()) as { url?: string; error?: string };
    if (!res.ok || !data.url) throw new Error(data.error || "Unable to open Billing Portal.");
    return data.url;
  }
}
