import type {
  DevicePairingDecisionResult,
  DevicePairingDetails,
  OAuthAuthorizeInput,
  PortalAuditFilter,
  PortalAuditPageOptions,
  PortalAuditPageResult,
  PortalSubscriptionInfo,
} from "../../types";
import { buildCloudAuditPagePath, mapCloudAuditRow } from "./audit";
import type { CloudEndpointConfig, PortalTelemetryEvent } from "./session";

export interface SupaInvoker {
  <T>(path: string, init?: RequestInit): Promise<T>;
}

export async function createOAuthAuthorizationCodeRpc(
  supa: SupaInvoker,
  input: OAuthAuthorizeInput
): Promise<{ code: string; mcpClientId?: string; expiresAt?: string }> {
  const operation = input.previousToken
    ? "reconnect_oauth_client"
    : "create_oauth_authorization_code";
  const data = await supa<{
    code?: string;
    mcp_client_id?: string;
    expires_at?: string;
  }>(`/rest/v1/rpc/${operation}`, {
    method: "POST",
    body: JSON.stringify({
      p_node_id: input.nodeId,
      ...(input.previousToken ? { p_previous_token: input.previousToken } : {}),
      p_oauth_client_id: input.oauthClientId,
      p_client_name: input.clientName,
      p_redirect_uri: input.redirectUri,
      p_code_challenge: input.codeChallenge,
      p_scope: input.scope,
    }),
  });
  if (!data?.code || typeof data.code !== "string") {
    throw new Error("Authorization server did not return an authorization code.");
  }
  return {
    code: data.code,
    mcpClientId: typeof data.mcp_client_id === "string" ? data.mcp_client_id : undefined,
    expiresAt: typeof data.expires_at === "string" ? data.expires_at : undefined,
  };
}

export async function lookupDevicePairApi(
  accessToken: string | undefined,
  userCode: string
): Promise<DevicePairingDetails> {
  if (!accessToken) throw new Error("Sign in to verify this device pairing code.");
  const res = await fetch(
    `/api/device-auth/lookup?user_code=${encodeURIComponent(userCode.trim().toUpperCase())}`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
      cache: "no-store",
    }
  );
  const data = (await res.json().catch(() => null)) as
    | (DevicePairingDetails & { error?: string; message?: string; ok?: boolean })
    | null;
  if (!res.ok || !data || data.ok === false || !data.user_code) {
    throw new Error(data?.message || data?.error || "Device pairing code not found or expired.");
  }
  return data;
}

export async function decideDevicePairApi(
  accessToken: string | undefined,
  action: "approve" | "deny",
  userCode: string
): Promise<DevicePairingDecisionResult> {
  if (!accessToken) throw new Error(`Sign in to ${action} this device.`);
  const res = await fetch(`/api/device-auth/${action}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ user_code: userCode.trim().toUpperCase() }),
  });
  const data = (await res.json().catch(() => null)) as
    | (DevicePairingDecisionResult & { error?: string; message?: string; ok?: boolean })
    | null;
  if (!res.ok || !data || data.ok === false) {
    throw new Error(data?.message || data?.error || `Unable to ${action} device pairing code.`);
  }
  return data;
}

export async function countCloudAuditFilter(params: {
  filter: PortalAuditFilter;
  gen: number;
  getCurrentGen: () => number;
  accessToken: string | undefined;
  cfg: CloudEndpointConfig;
  cache: Map<string, { gen: number; fetchedAt: number; count: number | null }>;
}): Promise<number | null> {
  const cached = params.cache.get(params.filter);
  if (cached && cached.gen === params.gen && Date.now() - cached.fetchedAt < 30_000) {
    return cached.count;
  }
  if (!params.accessToken) return null;
  const parts: string[] = ["select=id"];
  if (params.filter === "allowed") {
    parts.push("decision=eq.allow");
  } else if (params.filter === "pending") {
    parts.push(
      "or=(decision.eq.pending_approval,and(decision.eq.deny,reason_code.in.(APPROVAL_REQUIRED,POLICY_PROPOSAL_CREATED)))"
    );
  } else if (params.filter === "blocked") {
    parts.push(
      "or=(decision.eq.error,and(decision.eq.deny,reason_code.not.in.(APPROVAL_REQUIRED,POLICY_PROPOSAL_CREATED)))"
    );
  }
  try {
    const res = await fetch(`${params.cfg.url}/rest/v1/audit_events?${parts.join("&")}`, {
      method: "HEAD",
      signal: AbortSignal.timeout(6_000),
      headers: {
        apikey: params.cfg.publishableKey,
        Authorization: `Bearer ${params.accessToken}`,
        Prefer: "count=exact",
      },
    });
    if (!res.ok) return null;
    const match = /\/(\d+)$/.exec((res.headers.get("content-range") ?? "").trim());
    const count = match ? Number(match[1]) : null;
    const valid = typeof count === "number" && Number.isFinite(count) ? count : null;
    if (params.getCurrentGen() === params.gen) {
      params.cache.set(params.filter, { gen: params.gen, fetchedAt: Date.now(), count: valid });
    }
    return valid;
  } catch {
    return null;
  }
}

export async function loadCloudAuditPage(
  supa: SupaInvoker,
  options: PortalAuditPageOptions = {}
): Promise<PortalAuditPageResult> {
  const { path, limit } = buildCloudAuditPagePath(options);
  const rows = await supa<Array<Record<string, unknown>>>(path, {
    method: "GET",
    ...(options.signal ? { signal: options.signal } : {}),
  });
  const list = Array.isArray(rows) ? rows : [];
  const hasMore = list.length > limit;
  const entries = (hasMore ? list.slice(0, limit) : list).map(mapCloudAuditRow);
  const tail = entries.length > 0 ? entries[entries.length - 1] : undefined;
  return {
    entries,
    nextCursor: hasMore && tail ? { ts: tail.ts, id: tail.id } : null,
    hasMore,
  };
}

export async function postBillingUrl(
  accessToken: string | undefined,
  endpoint: "/api/billing/checkout" | "/api/billing/portal",
  errorFallback: string,
  onStarted?: (event: PortalTelemetryEvent, props: Record<string, string | boolean>) => void
): Promise<string> {
  if (!accessToken) throw new Error("Sign in required.");
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  const data = (await res.json()) as { url?: string; error?: string };
  if (!res.ok || !data.url) throw new Error(data.error || errorFallback);
  if (onStarted && endpoint === "/api/billing/checkout") {
    onStarted("portal_billing_started", { plan_tier: "relay" });
  }
  return data.url;
}

export async function postManageSubscription(
  accessToken: string | undefined,
  input: { action: "pause" | "cancel" | "resume"; reason?: string; pauseDays?: number }
): Promise<PortalSubscriptionInfo> {
  if (!accessToken) throw new Error("Sign in required.");
  const res = await fetch("/api/billing/subscription", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const data = (await res.json()) as PortalSubscriptionInfo & { error?: string };
  if (!res.ok) throw new Error(data.error || "Unable to update subscription.");
  return data;
}
