/*
 * Stateful orchestration and async control-plane handlers for the Hosted Beta
 * Console (#console) and OAuth 2.1 + PKCE consent flow (#oauth).
 * One-time pairing tokens exist strictly in closure memory until dismissed.
 */

import { announce } from "../dom.js";
import {
  CLOUD_ENVIRONMENTS,
  NODE_ID_PATTERN,
  RELAY_BASE_URL,
  RELAY_HEALTH_URL,
  SAFE_ID_PATTERN,
  detectBrowserPlatform,
  extractApiError,
  fetchWithTimeout,
  generateCloudPolicyId,
  getEnvConfig,
  isForbiddenSecretKey,
  isSchemaUnavailableError,
  loadConsoleEnv,
  loadStoredSession,
  parseCanonicalOrigin,
  parseCliPairingParams,
  parseJsonSafe,
  parseOAuthRequestParams,
  probeRelayHealth,
  saveConsoleEnv,
  saveSessionPublishableKey,
  saveStoredSession,
} from "./api.js";

let renderCallback = () => {};
let routeGetter = () => "home";

/* Register host router hooks so state mutations re-render control-plane views cleanly. */
export function bindConsoleHost({ onRender, getRoute }) {
  if (typeof onRender === "function") {
    renderCallback = onRender;
  }
  if (typeof getRoute === "function") {
    routeGetter = getRoute;
  }
}

export function isControlPlaneRoute(route) {
  return route === "console" || route === "oauth";
}

function requestRender() {
  renderCallback();
}

function requestRenderIfActive(targetRoute = "") {
  const active = routeGetter();
  if (targetRoute ? active === targetRoute : isControlPlaneRoute(active)) {
    renderCallback();
  }
}

/* Central in-memory console state; cleared on tab close or sign-out. */
export const consoleState = {
  env: loadConsoleEnv(),
  authMode: "signin",
  authBusy: false,
  authMessage: "",
  authTone: "",
  session: null,
  relayHealth: {
    status: "idle",
    label: "Not checked",
    detail: "",
    tone: "",
  },
  loadingData: false,
  dataError: "",
  notice: "",
  noticeTone: "",
  nodes: [],
  profiles: [],
  approvals: [],
  policies: [],
  blockedOrigins: [],
  oauthTokens: [],
  pairBusy: false,
  activePairingReveal: null,
  rotatingNodeId: null,
  confirmRevokeNodeId: null,
  revokingNodeId: null,
  decidingApprovalId: null,
  cliPairBusy: false,
  cliPairError: "",
  cliPairSuccess: null,
  oauthBusy: false,
  oauthError: "",
  grantBusy: false,
  grantNodeId: "",
  revokingPolicyId: null,
  allowingBlockedKey: null,
  revokingOAuthTokenId: null,
  exportBusy: false,
  exportSummary: "",
  confirmPurge: false,
  purgeBusy: false,
  diagnosticsMessage: "",
  diagnosticsTone: "",
};

consoleState.session = loadStoredSession(consoleState.env);

export function getActiveEnvConfig() {
  return getEnvConfig(consoleState.env);
}

/* Reset all tab session and control-plane state when signing out or expiring. */
export function clearConsoleSession(message) {
  consoleState.session = null;
  consoleState.activePairingReveal = null;
  consoleState.nodes = [];
  consoleState.profiles = [];
  consoleState.approvals = [];
  consoleState.policies = [];
  consoleState.blockedOrigins = [];
  consoleState.oauthTokens = [];
  consoleState.confirmRevokeNodeId = null;
  consoleState.confirmPurge = false;
  consoleState.cliPairError = "";
  consoleState.cliPairSuccess = null;
  consoleState.oauthError = "";
  consoleState.grantNodeId = "";
  consoleState.exportSummary = "";
  saveStoredSession(consoleState.env, null);
  if (message) {
    consoleState.authMessage = message;
    consoleState.authTone = "warn";
  }
}

/* Refresh Supabase access token transparently when within 60 seconds of expiry. */
export async function ensureFreshSession() {
  const session = consoleState.session;
  if (!session) {
    return null;
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof session.expires_at === "number" && session.expires_at - nowSec > 60) {
    return session;
  }
  if (!session.refresh_token) {
    return session;
  }
  const cfg = getActiveEnvConfig();
  if (!cfg.publishableKey) {
    return session;
  }
  try {
    const response = await fetchWithTimeout(`${cfg.url}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST",
      headers: {
        apikey: cfg.publishableKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ refresh_token: session.refresh_token }),
    });
    const data = await parseJsonSafe(response);
    if (!response.ok || !data || typeof data.access_token !== "string") {
      clearConsoleSession("Your session expired. Sign in again.");
      return null;
    }
    const refreshed = {
      access_token: data.access_token,
      refresh_token: data.refresh_token || session.refresh_token,
      expires_at:
        typeof data.expires_at === "number"
          ? data.expires_at
          : Math.floor(Date.now() / 1000) + (Number(data.expires_in) || 3600),
      user: {
        id: data.user?.id || session.user.id,
        email: data.user?.email || session.user.email,
      },
    };
    consoleState.session = refreshed;
    saveStoredSession(consoleState.env, refreshed);
    return refreshed;
  } catch {
    return session;
  }
}

/* Authenticated Supabase PostgREST / RPC request wrapper with automatic 401 handling. */
async function supabaseRequest(path, options) {
  const cfg = getActiveEnvConfig();
  if (!cfg.publishableKey) {
    throw new Error("Enter the Supabase publishable/anon key for this environment first.");
  }
  const session = await ensureFreshSession();
  if (!session) {
    throw new Error("Sign in to access the Beta Console.");
  }
  const headers = {
    apikey: cfg.publishableKey,
    Authorization: `Bearer ${session.access_token}`,
    ...(options?.headers || {}),
  };
  const response = await fetchWithTimeout(`${cfg.url}${path}`, {
    method: options?.method || "GET",
    headers,
    body: options?.body,
  });
  const payload = await parseJsonSafe(response);
  if (response.status === 401) {
    clearConsoleSession("Session rejected or expired. Sign in again.");
    throw new Error("Session expired. Sign in again.");
  }
  if (!response.ok) {
    throw new Error(extractApiError(payload, response.status));
  }
  return payload;
}

/* Live relay health probe rendered in the slim operational status row. */
export async function checkRelayHealth() {
  consoleState.relayHealth = {
    status: "checking",
    label: "Checking relay...",
    detail: RELAY_HEALTH_URL,
    tone: "",
  };
  requestRenderIfActive();
  consoleState.relayHealth = await probeRelayHealth();
  requestRenderIfActive();
}

/* Load RLS-scoped nodes, profiles, approvals, remote grants, blocked origins, and OAuth clients. */
export async function loadConsoleData() {
  if (!consoleState.session) {
    return;
  }
  consoleState.loadingData = true;
  consoleState.dataError = "";
  requestRender();
  try {
    const fetchNodes = async () => {
      try {
        return await supabaseRequest(
          "/rest/v1/nodes?select=id,name,platform,daemon_version,status,relay_tier,last_seen_at,created_at,revoked_at,pairing_token_expires_at&order=created_at.desc"
        );
      } catch (err) {
        if (err instanceof Error && /relay_tier|pairing_token_expires_at/i.test(err.message)) {
          return await supabaseRequest(
            "/rest/v1/nodes?select=id,name,platform,daemon_version,status,last_seen_at,created_at,revoked_at&order=created_at.desc"
          );
        }
        throw err;
      }
    };

    const fetchPolicies = async () => {
      try {
        return await supabaseRequest(
          "/rest/v1/node_policies?select=id,node_id,client_id,profile_id,origin,read_allowed,interact_mode,source,expires_at,created_at,updated_at,revoked_at&order=created_at.desc"
        );
      } catch (err) {
        if (err instanceof Error && /source|updated_at/i.test(err.message)) {
          return await supabaseRequest(
            "/rest/v1/node_policies?select=id,node_id,client_id,profile_id,origin,read_allowed,interact_mode,expires_at,created_at,revoked_at&order=created_at.desc"
          );
        }
        throw err;
      }
    };

    const fetchBlockedOrigins = async () => {
      try {
        return await supabaseRequest(
          "/rest/v1/node_blocked_origins?select=node_id,client_id,profile_id,origin,resource_types,hit_count,last_seen_at&order=last_seen_at.desc"
        );
      } catch (err) {
        if (isSchemaUnavailableError(err)) {
          return [];
        }
        throw err;
      }
    };

    const fetchOAuthTokens = async () => {
      try {
        return await supabaseRequest(
          "/rest/v1/oauth_access_tokens?select=id,token_prefix,node_id,oauth_client_id,mcp_client_id,client_name,scope,expires_at,revoked_at,created_at&order=created_at.desc"
        );
      } catch (err) {
        if (isSchemaUnavailableError(err)) {
          return [];
        }
        throw err;
      }
    };

    const [nodes, profiles, approvals, policies, blockedOrigins, oauthTokens] = await Promise.all([
      fetchNodes(),
      supabaseRequest(
        "/rest/v1/node_profiles?select=node_id,profile_id,display_name,health_status,last_health_check_at,updated_at&order=updated_at.desc"
      ),
      supabaseRequest(
        "/rest/v1/approval_requests?status=eq.pending&select=id,node_id,client_id,profile_id,origin,action_type,target_summary,status,expires_at,created_at&order=created_at.desc"
      ),
      fetchPolicies(),
      fetchBlockedOrigins(),
      fetchOAuthTokens(),
    ]);

    consoleState.nodes = Array.isArray(nodes) ? nodes : [];
    consoleState.profiles = Array.isArray(profiles) ? profiles : [];
    consoleState.approvals = Array.isArray(approvals) ? approvals : [];
    consoleState.policies = Array.isArray(policies) ? policies : [];
    consoleState.blockedOrigins = Array.isArray(blockedOrigins) ? blockedOrigins : [];
    consoleState.oauthTokens = Array.isArray(oauthTokens) ? oauthTokens : [];

    const activeNodes = consoleState.nodes.filter((node) => node.status !== "revoked");
    if (
      !consoleState.grantNodeId ||
      !activeNodes.some((node) => node.id === consoleState.grantNodeId)
    ) {
      consoleState.grantNodeId = activeNodes[0]?.id || "";
    }
  } catch (error) {
    consoleState.dataError =
      error instanceof Error ? error.message : "Failed to load Beta Console data.";
  } finally {
    consoleState.loadingData = false;
    requestRenderIfActive();
  }
}

/* Route lifecycle hook: discard transient pairing tokens when leaving #console and hydrate on enter. */
export function onControlPlaneRouteEnter(route) {
  if (route !== "console") {
    consoleState.activePairingReveal = null;
  }
  if (!isControlPlaneRoute(route)) {
    return;
  }
  if (consoleState.relayHealth.status === "idle") {
    void checkRelayHealth();
  }
  if (consoleState.session && !consoleState.loadingData && consoleState.nodes.length === 0) {
    void loadConsoleData();
  }
}

/* Switch between Production and QA Supabase environments, preserving per-env sessionStorage tokens. */
export function switchConsoleEnv(envKey) {
  if (!Object.hasOwn(CLOUD_ENVIRONMENTS, envKey) || consoleState.env === envKey) {
    return;
  }
  consoleState.env = envKey;
  saveConsoleEnv(consoleState.env);
  consoleState.activePairingReveal = null;
  consoleState.authMessage = "";
  consoleState.notice = "";
  consoleState.dataError = "";
  consoleState.diagnosticsMessage = "";
  consoleState.diagnosticsTone = "";
  consoleState.confirmRevokeNodeId = null;
  consoleState.confirmPurge = false;
  consoleState.cliPairError = "";
  consoleState.cliPairSuccess = null;
  consoleState.oauthError = "";
  consoleState.grantNodeId = "";
  consoleState.nodes = [];
  consoleState.profiles = [];
  consoleState.approvals = [];
  consoleState.policies = [];
  consoleState.blockedOrigins = [];
  consoleState.oauthTokens = [];
  consoleState.session = loadStoredSession(consoleState.env);
  requestRender();
  if (consoleState.session) {
    void loadConsoleData();
  }
}

export function setAuthMode(mode) {
  if (mode !== "signin" && mode !== "signup") {
    return;
  }
  consoleState.authMode = mode;
  consoleState.authMessage = "";
  requestRender();
}

/* Store a custom tab-scoped publishable key from Diagnostics, blocking service_role / secret keys. */
export function handlePubkeyOverrideSubmit(form) {
  const formData = new FormData(form);
  const enteredKey = String(formData.get("publishableKey") || "").trim();
  if (!enteredKey) {
    saveSessionPublishableKey(consoleState.env, "");
    consoleState.diagnosticsMessage = "Cleared custom publishable key override.";
    consoleState.diagnosticsTone = "good";
    requestRender();
    return;
  }
  if (isForbiddenSecretKey(enteredKey)) {
    consoleState.diagnosticsMessage =
      "Rejected secret or service_role key. Use a public Supabase publishable/anon key only.";
    consoleState.diagnosticsTone = "danger";
    requestRender();
    return;
  }
  saveSessionPublishableKey(consoleState.env, enteredKey);
  consoleState.diagnosticsMessage = "Saved custom publishable key in sessionStorage for this tab.";
  consoleState.diagnosticsTone = "good";
  announce("Saved custom publishable key for this tab.");
  requestRender();
}

export function clearPubkeyOverride() {
  saveSessionPublishableKey(consoleState.env, "");
  consoleState.diagnosticsMessage = "Reverted to the built-in publishable key.";
  consoleState.diagnosticsTone = "good";
  requestRender();
}

/* Sign in or create an operator account with strict service_role key rejection. */
export async function handleAuthSubmit(form) {
  const cfg = getActiveEnvConfig();
  const formData = new FormData(form);
  const email = String(formData.get("email") || "").trim();
  const password = String(formData.get("password") || "");
  let publishableKey = cfg.publishableKey;

  if (!cfg.hasBuiltInKey) {
    const enteredKey = String(formData.get("publishableKey") || "").trim();
    if (enteredKey) {
      if (isForbiddenSecretKey(enteredKey)) {
        consoleState.authMessage =
          "Rejected secret or service_role key. Use the public Supabase publishable/anon key only.";
        consoleState.authTone = "danger";
        requestRender();
        return;
      }
      publishableKey = enteredKey;
      saveSessionPublishableKey(consoleState.env, enteredKey);
    }
  }

  if (!publishableKey) {
    consoleState.authMessage =
      "Provide the Supabase publishable/anon key for this environment before signing in.";
    consoleState.authTone = "warn";
    requestRender();
    return;
  }
  if (!email || !password) {
    consoleState.authMessage = "Enter both email and password.";
    consoleState.authTone = "warn";
    requestRender();
    return;
  }

  consoleState.authBusy = true;
  consoleState.authMessage = "";
  consoleState.authTone = "";
  requestRender();

  const isSignUp = consoleState.authMode === "signup";
  const endpoint = isSignUp
    ? `${cfg.url}/auth/v1/signup`
    : `${cfg.url}/auth/v1/token?grant_type=password`;

  try {
    const response = await fetchWithTimeout(endpoint, {
      method: "POST",
      headers: {
        apikey: publishableKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email, password }),
    });
    const payload = await parseJsonSafe(response);
    if (!response.ok) {
      consoleState.authMessage = extractApiError(payload, response.status);
      consoleState.authTone = "danger";
      return;
    }
    if (payload && typeof payload.access_token === "string" && payload.access_token) {
      const nextSession = {
        access_token: payload.access_token,
        refresh_token: payload.refresh_token || "",
        expires_at:
          typeof payload.expires_at === "number"
            ? payload.expires_at
            : Math.floor(Date.now() / 1000) + (Number(payload.expires_in) || 3600),
        user: {
          id: payload.user?.id || "",
          email: payload.user?.email || email,
        },
      };
      consoleState.session = nextSession;
      saveStoredSession(consoleState.env, nextSession);
      consoleState.notice = isSignUp ? "Account created and signed in." : "Signed in.";
      consoleState.noticeTone = "good";
      announce("Signed in to Beta Console.");
      await loadConsoleData();
      return;
    }
    if (isSignUp) {
      consoleState.authMode = "signin";
      consoleState.authMessage =
        "Account created. Check your inbox to confirm your email, then sign in.";
      consoleState.authTone = "good";
    } else {
      consoleState.authMessage = "Sign-in response did not contain a session token.";
      consoleState.authTone = "danger";
    }
  } catch (error) {
    consoleState.authMessage =
      error instanceof Error ? error.message : "Authentication request failed.";
    consoleState.authTone = "danger";
  } finally {
    consoleState.authBusy = false;
    requestRenderIfActive();
  }
}

export async function handleSignOut() {
  const cfg = getActiveEnvConfig();
  const token = consoleState.session?.access_token;
  if (token && cfg.publishableKey) {
    try {
      await fetchWithTimeout(`${cfg.url}/auth/v1/logout`, {
        method: "POST",
        headers: {
          apikey: cfg.publishableKey,
          Authorization: `Bearer ${token}`,
        },
      });
    } catch {
      // Proceed with local tab logout even if remote revoke fails.
    }
  }
  clearConsoleSession("Signed out. Session removed from this tab.");
  consoleState.authTone = "good";
  announce("Signed out.");
  requestRender();
}

/* Issue a one-time node pairing token held strictly in memory until dismissed. */
export async function handlePairNodeSubmit(form) {
  const formData = new FormData(form);
  const nodeId = String(formData.get("nodeId") || "").trim().toLowerCase();
  const name = String(formData.get("name") || "").trim();
  const platform = String(formData.get("platform") || "windows").trim();
  const ttlRaw = Number(formData.get("ttlHours") || 720);
  const ttlHours = Number.isFinite(ttlRaw) ? Math.min(8760, Math.max(1, Math.round(ttlRaw))) : 720;

  if (!NODE_ID_PATTERN.test(nodeId)) {
    consoleState.notice =
      "Node ID must start with a lowercase letter or digit and use only a-z, 0-9, -, or _ (max 64 chars).";
    consoleState.noticeTone = "danger";
    requestRender();
    return;
  }
  if (!name) {
    consoleState.notice = "Enter a display name for this node.";
    consoleState.noticeTone = "danger";
    requestRender();
    return;
  }

  consoleState.pairBusy = true;
  consoleState.notice = "";
  requestRender();
  try {
    const data = await supabaseRequest("/rest/v1/rpc/issue_node_pairing_token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_node_id: nodeId,
        p_name: name,
        p_platform: platform,
        p_daemon_version: "0.1.0",
        p_ttl_hours: ttlHours,
      }),
    });
    if (!data || typeof data.pairing_token !== "string") {
      throw new Error("Pairing RPC did not return a pairing token.");
    }
    consoleState.activePairingReveal = {
      nodeId: data.node_id || nodeId,
      name,
      token: data.pairing_token,
      expiresAt: data.expires_at || "",
      relayTier: data.relay_tier || "free",
      mode: "issued",
    };
    consoleState.notice = `Pairing token issued for ${data.node_id || nodeId}. Copy it before dismissing.`;
    consoleState.noticeTone = "good";
    announce(`Pairing token issued for ${data.node_id || nodeId}.`);
    await loadConsoleData();
  } catch (error) {
    consoleState.notice =
      error instanceof Error ? error.message : "Could not issue node pairing token.";
    consoleState.noticeTone = "danger";
  } finally {
    consoleState.pairBusy = false;
    requestRenderIfActive("console");
  }
}

export async function handleRotateNodeToken(nodeId, nodeName) {
  if (consoleState.rotatingNodeId) {
    return;
  }
  consoleState.rotatingNodeId = nodeId;
  consoleState.notice = "";
  requestRender();
  try {
    const data = await supabaseRequest("/rest/v1/rpc/rotate_node_pairing_token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_node_id: nodeId,
        p_ttl_hours: 720,
      }),
    });
    if (!data || typeof data.pairing_token !== "string") {
      throw new Error("Rotate RPC did not return a new pairing token.");
    }
    consoleState.activePairingReveal = {
      nodeId: data.node_id || nodeId,
      name: nodeName || nodeId,
      token: data.pairing_token,
      expiresAt: data.expires_at || "",
      relayTier: data.relay_tier || "free",
      mode: "rotated",
    };
    consoleState.notice = `Rotated pairing token for ${nodeId}. Update your daemon before dismissing.`;
    consoleState.noticeTone = "good";
    announce(`Rotated pairing token for ${nodeId}.`);
    await loadConsoleData();
  } catch (error) {
    consoleState.notice =
      error instanceof Error ? error.message : "Could not rotate node pairing token.";
    consoleState.noticeTone = "danger";
  } finally {
    consoleState.rotatingNodeId = null;
    requestRenderIfActive("console");
  }
}

export async function handleRevokeNode(nodeId) {
  if (consoleState.revokingNodeId) {
    return;
  }
  consoleState.revokingNodeId = nodeId;
  consoleState.notice = "";
  requestRender();
  try {
    await supabaseRequest(`/rest/v1/nodes?id=eq.${encodeURIComponent(nodeId)}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify({ status: "revoked" }),
    });
    if (consoleState.activePairingReveal?.nodeId === nodeId) {
      consoleState.activePairingReveal = null;
    }
    consoleState.confirmRevokeNodeId = null;
    consoleState.notice = `Node ${nodeId} revoked permanently.`;
    consoleState.noticeTone = "warn";
    announce(`Node ${nodeId} revoked.`);
    await loadConsoleData();
  } catch (error) {
    consoleState.notice = error instanceof Error ? error.message : "Could not revoke node.";
    consoleState.noticeTone = "danger";
  } finally {
    consoleState.revokingNodeId = null;
    requestRenderIfActive("console");
  }
}

/* Approve once or deny a pending remote write request. */
export async function handleApprovalDecision(approvalId, decision) {
  if (consoleState.decidingApprovalId) {
    return;
  }
  consoleState.decidingApprovalId = approvalId;
  consoleState.notice = "";
  requestRender();
  try {
    await supabaseRequest(
      `/rest/v1/approval_requests?id=eq.${encodeURIComponent(approvalId)}&status=eq.pending`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify({ status: decision }),
      }
    );
    consoleState.notice = `Approval ${approvalId} marked ${decision}.`;
    consoleState.noticeTone = decision === "approved" ? "good" : "warn";
    announce(`Write request ${decision}.`);
    await loadConsoleData();
  } catch (error) {
    consoleState.notice =
      error instanceof Error ? error.message : "Could not update approval request.";
    consoleState.noticeTone = "danger";
  } finally {
    consoleState.decidingApprovalId = null;
    requestRenderIfActive("console");
  }
}

/* Download operator metadata JSON export (token hashes excluded by RPC). */
export async function handlePrivacyExport() {
  if (consoleState.exportBusy) {
    return;
  }
  consoleState.exportBusy = true;
  consoleState.notice = "";
  requestRender();
  try {
    const data = await supabaseRequest("/rest/v1/rpc/export_operator_privacy_data", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const serialized = JSON.stringify(data, null, 2);
    const blob = new Blob([serialized], { type: "application/json;charset=utf-8" });
    const blobUrl = URL.createObjectURL(blob);
    const stamp = new Date().toISOString().slice(0, 10);
    const link = document.createElement("a");
    link.href = blobUrl;
    link.download = `hansonhub-privacy-export-${stamp}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);

    const nodeCount = Array.isArray(data?.nodes) ? data.nodes.length : 0;
    const auditCount = Array.isArray(data?.audit_events) ? data.audit_events.length : 0;
    consoleState.exportSummary = `Downloaded JSON export (${nodeCount} nodes, ${auditCount} recent audit rows). Pairing token hashes are excluded.`;
    consoleState.notice = "Privacy export downloaded.";
    consoleState.noticeTone = "good";
    announce("Privacy export downloaded.");
  } catch (error) {
    consoleState.notice =
      error instanceof Error ? error.message : "Could not export operator privacy data.";
    consoleState.noticeTone = "danger";
  } finally {
    consoleState.exportBusy = false;
    requestRenderIfActive("console");
  }
}

/* Permanently delete control-plane nodes and cascaded cloud metadata while leaving local profiles untouched. */
export async function handlePrivacyPurge() {
  if (consoleState.purgeBusy) {
    return;
  }
  consoleState.purgeBusy = true;
  consoleState.notice = "";
  requestRender();
  try {
    const data = await supabaseRequest("/rest/v1/rpc/purge_operator_control_data", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const purgedNodes = typeof data?.purged_nodes === "number" ? data.purged_nodes : 0;
    consoleState.activePairingReveal = null;
    consoleState.confirmPurge = false;
    consoleState.notice = `Purged ${purgedNodes} paired node record(s) and cascaded cloud metadata.`;
    consoleState.noticeTone = "warn";
    announce("Control-plane data purged.");
    await loadConsoleData();
  } catch (error) {
    consoleState.notice =
      error instanceof Error ? error.message : "Could not purge control-plane data.";
    consoleState.noticeTone = "danger";
  } finally {
    consoleState.purgeBusy = false;
    requestRenderIfActive("console");
  }
}

/* Authorize a local hansonhub login callback by minting a node token and posting it to 127.0.0.1. */
export async function handleCliPairSubmit(form) {
  if (consoleState.cliPairBusy) {
    return;
  }
  const cliParams = parseCliPairingParams();
  if (!cliParams || !cliParams.valid) {
    consoleState.cliPairError = cliParams?.error || "CLI pairing parameters are missing.";
    requestRender();
    return;
  }

  const formData = new FormData(form);
  const nodeId = String(formData.get("nodeId") || "").trim().toLowerCase();
  const rawName = String(formData.get("name") || "").trim();
  const name = rawName || nodeId;
  const platform = String(formData.get("platform") || detectBrowserPlatform()).trim() || "unknown";

  if (!NODE_ID_PATTERN.test(nodeId)) {
    consoleState.cliPairError =
      "Node ID must start with a lowercase letter or digit and use only a-z, 0-9, -, or _ (max 64 chars).";
    requestRender();
    return;
  }

  consoleState.cliPairBusy = true;
  consoleState.cliPairError = "";
  requestRender();

  let pairingToken = "";
  try {
    const cfg = getActiveEnvConfig();
    const freshSession = await ensureFreshSession();
    if (!freshSession) {
      throw new Error("Sign in to authorize this local computer.");
    }

    const data = await supabaseRequest("/rest/v1/rpc/issue_node_pairing_token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_node_id: nodeId,
        p_name: name,
        p_platform: platform,
        p_daemon_version: "0.1.0",
        p_ttl_hours: 720,
      }),
    });
    if (!data || typeof data.pairing_token !== "string" || !data.pairing_token) {
      throw new Error("Pairing RPC did not return a pairing token.");
    }
    const resolvedNodeId = data.node_id || nodeId;
    pairingToken = data.pairing_token;
    data.pairing_token = "";

    const callbackUrl = `http://127.0.0.1:${cliParams.port}/callback`;
    const callbackResponse = await fetchWithTimeout(callbackUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        state: cliParams.state,
        nodeId: resolvedNodeId,
        pairingToken,
        relayUrl: RELAY_BASE_URL,
        supabaseUrl: cfg.url,
        supabaseAnonKey: cfg.publishableKey,
        accessToken: freshSession.access_token,
        cloudEnv: cfg.env === "qa" ? "qa" : "production",
      }),
    });
    if (!callbackResponse.ok) {
      const callbackBody = await parseJsonSafe(callbackResponse);
      throw new Error(
        `${extractApiError(callbackBody, callbackResponse.status)} Re-run hansonhub login if the CLI listener expired.`
      );
    }

    consoleState.cliPairSuccess = {
      state: cliParams.state,
      nodeId: resolvedNodeId,
    };
    consoleState.notice = `Local computer ${resolvedNodeId} paired via CLI callback.`;
    consoleState.noticeTone = "good";
    announce("Local computer paired. You can close this tab and run hansonhub up.");
    await loadConsoleData();
  } catch (error) {
    consoleState.cliPairError =
      error instanceof Error
        ? error.message
        : "Could not complete local CLI pairing. Confirm hansonhub login is still running.";
  } finally {
    pairingToken = "";
    consoleState.cliPairBusy = false;
    requestRenderIfActive("console");
  }
}

/* OAuth 2.1 consent approval: mint a short-lived PKCE code and redirect back to the MCP client. */
export async function handleOAuthAuthorize(form) {
  if (consoleState.oauthBusy) {
    return;
  }
  const oauthParams = parseOAuthRequestParams();
  if (!oauthParams.valid) {
    consoleState.oauthError = oauthParams.error;
    requestRender();
    return;
  }

  const formData = new FormData(form);
  const nodeId = String(formData.get("nodeId") || "").trim().toLowerCase();
  const clientName = String(formData.get("clientName") || "").trim();

  if (!NODE_ID_PATTERN.test(nodeId)) {
    consoleState.oauthError = "Select a valid paired node before authorizing.";
    requestRender();
    return;
  }
  if (!clientName || clientName.length > 80) {
    consoleState.oauthError = "Enter a client label between 1 and 80 characters.";
    requestRender();
    return;
  }

  consoleState.oauthBusy = true;
  consoleState.oauthError = "";
  requestRender();
  try {
    const data = await supabaseRequest("/rest/v1/rpc/create_oauth_authorization_code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        p_node_id: nodeId,
        p_oauth_client_id: oauthParams.clientId,
        p_client_name: clientName,
        p_redirect_uri: oauthParams.redirectUri,
        p_code_challenge: oauthParams.codeChallenge,
        p_scope: oauthParams.scope,
      }),
    });
    if (!data || typeof data.code !== "string" || !data.code) {
      throw new Error("Authorization server did not return an authorization code.");
    }

    const redirectUrl = new URL(oauthParams.redirectUri);
    redirectUrl.searchParams.set("code", data.code);
    if (oauthParams.state) {
      redirectUrl.searchParams.set("state", oauthParams.state);
    }
    announce("Authorized. Redirecting back to your MCP client.");
    window.location.assign(redirectUrl.toString());
  } catch (error) {
    consoleState.oauthError =
      error instanceof Error ? error.message : "Could not authorize MCP client.";
    consoleState.oauthBusy = false;
    requestRenderIfActive("oauth");
  }
}

export function handleOAuthCancel() {
  const oauthParams = parseOAuthRequestParams();
  if (!oauthParams.valid) {
    return;
  }
  const redirectUrl = new URL(oauthParams.redirectUri);
  redirectUrl.searchParams.set("error", "access_denied");
  if (oauthParams.state) {
    redirectUrl.searchParams.set("state", oauthParams.state);
  }
  window.location.assign(redirectUrl.toString());
}

/* Add a cloud-sourced canonical origin grant synced back to the target local daemon. */
export async function handleAddGrantSubmit(form) {
  if (consoleState.grantBusy) {
    return;
  }
  const formData = new FormData(form);
  const nodeId = String(formData.get("nodeId") || "").trim().toLowerCase();
  const profileId = String(formData.get("profileId") || "").trim();
  const clientId = String(formData.get("clientId") || "").trim();
  const canonicalOrigin = parseCanonicalOrigin(formData.get("origin"));
  const readAllowed = formData.get("readAllowed") === "on";
  const interactMode = String(formData.get("interactMode") || "deny").trim();

  if (!NODE_ID_PATTERN.test(nodeId)) {
    consoleState.notice = "Select a valid paired node for the origin grant.";
    consoleState.noticeTone = "danger";
    requestRender();
    return;
  }
  if (!SAFE_ID_PATTERN.test(profileId)) {
    consoleState.notice =
      "Choose a synced browser profile ID (start your daemon with hansonhub up to sync profiles).";
    consoleState.noticeTone = "danger";
    requestRender();
    return;
  }
  if (!SAFE_ID_PATTERN.test(clientId)) {
    consoleState.notice =
      "Enter a valid MCP client ID (letters, digits, dot, underscore, colon, or hyphen).";
    consoleState.noticeTone = "danger";
    requestRender();
    return;
  }
  if (!canonicalOrigin) {
    consoleState.notice =
      "Enter a valid canonical origin only, such as https://vendor.example (no path, query, or default port).";
    consoleState.noticeTone = "danger";
    requestRender();
    return;
  }
  if (interactMode !== "deny" && interactMode !== "approve" && interactMode !== "allow") {
    consoleState.notice = "Interact mode must be deny, approve, or allow.";
    consoleState.noticeTone = "danger";
    requestRender();
    return;
  }

  consoleState.grantBusy = true;
  consoleState.notice = "";
  requestRender();
  try {
    await supabaseRequest("/rest/v1/node_policies", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify({
        id: generateCloudPolicyId(),
        node_id: nodeId,
        client_id: clientId,
        profile_id: profileId,
        origin: canonicalOrigin,
        read_allowed: readAllowed,
        interact_mode: interactMode,
        source: "cloud",
        updated_at: new Date().toISOString(),
      }),
    });
    consoleState.grantNodeId = nodeId;
    consoleState.notice = `Added remote grant for ${canonicalOrigin} on ${nodeId}.`;
    consoleState.noticeTone = "good";
    announce(`Origin grant added for ${canonicalOrigin}.`);
    await loadConsoleData();
  } catch (error) {
    consoleState.notice =
      error instanceof Error ? error.message : "Could not add remote origin grant.";
    consoleState.noticeTone = "danger";
  } finally {
    consoleState.grantBusy = false;
    requestRenderIfActive("console");
  }
}

/* Revoke a remote origin policy by stamping revoked_at for daemon sync. */
export async function handleRevokePolicy(policyId) {
  if (consoleState.revokingPolicyId) {
    return;
  }
  consoleState.revokingPolicyId = policyId;
  consoleState.notice = "";
  requestRender();
  const nowIso = new Date().toISOString();
  try {
    try {
      await supabaseRequest(`/rest/v1/node_policies?id=eq.${encodeURIComponent(policyId)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify({
          revoked_at: nowIso,
          source: "cloud",
          updated_at: nowIso,
        }),
      });
    } catch (err) {
      if (err instanceof Error && /source|updated_at/i.test(err.message)) {
        await supabaseRequest(`/rest/v1/node_policies?id=eq.${encodeURIComponent(policyId)}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Prefer: "return=representation",
          },
          body: JSON.stringify({ revoked_at: nowIso }),
        });
      } else {
        throw err;
      }
    }
    consoleState.notice = `Revoked origin grant ${policyId}.`;
    consoleState.noticeTone = "warn";
    announce("Origin grant revoked.");
    await loadConsoleData();
  } catch (error) {
    consoleState.notice =
      error instanceof Error ? error.message : "Could not revoke origin grant.";
    consoleState.noticeTone = "danger";
  } finally {
    consoleState.revokingPolicyId = null;
    requestRenderIfActive("console");
  }
}

/* 1-click read-only grant for a blocked SPA companion origin. */
export async function handleAllowBlockedOrigin(nodeId, clientId, profileId, origin) {
  const key = `${nodeId}|${clientId}|${profileId}|${origin}`;
  if (consoleState.allowingBlockedKey) {
    return;
  }
  const canonicalOrigin = parseCanonicalOrigin(origin);
  if (!canonicalOrigin) {
    consoleState.notice = "Blocked origin is not a valid canonical origin.";
    consoleState.noticeTone = "danger";
    requestRender();
    return;
  }
  consoleState.allowingBlockedKey = key;
  consoleState.notice = "";
  requestRender();
  try {
    await supabaseRequest("/rest/v1/node_policies", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Prefer: "return=representation",
      },
      body: JSON.stringify({
        id: generateCloudPolicyId(),
        node_id: nodeId,
        client_id: clientId,
        profile_id: profileId,
        origin: canonicalOrigin,
        read_allowed: true,
        interact_mode: "deny",
        source: "cloud",
        updated_at: new Date().toISOString(),
      }),
    });
    await supabaseRequest(
      `/rest/v1/node_blocked_origins?node_id=eq.${encodeURIComponent(nodeId)}&client_id=eq.${encodeURIComponent(clientId)}&profile_id=eq.${encodeURIComponent(profileId)}&origin=eq.${encodeURIComponent(canonicalOrigin)}`,
      { method: "DELETE" }
    );
    consoleState.notice = `Allowed read-only access for companion origin ${canonicalOrigin}.`;
    consoleState.noticeTone = "good";
    announce(`Allowed read-only access for ${canonicalOrigin}.`);
    await loadConsoleData();
  } catch (error) {
    consoleState.notice =
      error instanceof Error ? error.message : "Could not allow blocked companion origin.";
    consoleState.noticeTone = "danger";
  } finally {
    consoleState.allowingBlockedKey = null;
    requestRenderIfActive("console");
  }
}

/* Revoke an OAuth 2.1 access token via the authenticated revoke_oauth_token RPC. */
export async function handleRevokeOAuthToken(tokenId, clientName) {
  if (consoleState.revokingOAuthTokenId) {
    return;
  }
  consoleState.revokingOAuthTokenId = tokenId;
  consoleState.notice = "";
  requestRender();
  try {
    await supabaseRequest("/rest/v1/rpc/revoke_oauth_token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ p_token_id: tokenId }),
    });
    consoleState.notice = `Revoked OAuth client token for ${clientName || tokenId}.`;
    consoleState.noticeTone = "warn";
    announce("OAuth client token revoked.");
    await loadConsoleData();
  } catch (error) {
    consoleState.notice =
      error instanceof Error ? error.message : "Could not revoke OAuth client token.";
    consoleState.noticeTone = "danger";
  } finally {
    consoleState.revokingOAuthTokenId = null;
    requestRenderIfActive("console");
  }
}

/* Lightweight synchronous UI confirmation toggles. */
export function dismissPairingToken() {
  consoleState.activePairingReveal = null;
  announce("One-time token dismissed.");
  requestRender();
}

export function askRevokeNode(nodeId) {
  consoleState.confirmRevokeNodeId = nodeId;
  requestRender();
}

export function cancelRevokeNode() {
  consoleState.confirmRevokeNodeId = null;
  requestRender();
}

export function askPrivacyPurge() {
  consoleState.confirmPurge = true;
  requestRender();
}

export function cancelPrivacyPurge() {
  consoleState.confirmPurge = false;
  requestRender();
}
