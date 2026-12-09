import {
  REDACTED_TOKEN_PLACEHOLDER,
  buildOnboardingConfig,
} from "../contracts/onboarding";
import type { CloudSyncStatus } from "../contracts/cloud";
import type {
  ClientRecord,
  CreatedClientResult,
  DaemonStatusResponse,
  OriginPolicyRecord,
  ProfileRecord,
  WriteApprovalRecord,
} from "../contracts/types";
import type { ProfileRuntimeStatusResponse } from "./client";

export { REDACTED_TOKEN_PLACEHOLDER, buildOnboardingConfig };

/** Serialize any CLI result consistently as pretty-printed JSON. */
export function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

/** Format uptime seconds into a compact human-readable duration. */
function formatUptime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  if (hours > 0) {
    return `${hours}h ${minutes}m ${secs}s`;
  }
  if (minutes > 0) {
    return `${minutes}m ${secs}s`;
  }
  return `${secs}s`;
}

/** Format daemon status cleanly for terminal display or `--json` output. */
export function formatStatus(status: DaemonStatusResponse, json = false): string {
  if (json) {
    return formatJson(status);
  }

  const browserLine = status.browserDiscovery
    ? `${status.browserDiscovery.kind} (${status.browserDiscovery.executablePath})`
    : "none detected";

  return [
    `HansOn Daemon v${status.version} — ${status.ok ? "RUNNING" : "DEGRADED"}`,
    `Endpoint:  http://${status.host}:${status.port} (PID ${status.pid}, uptime ${formatUptime(status.uptimeSeconds)})`,
    `Browser:   ${browserLine}`,
    `Profiles:  ${status.profilesCount} total (${status.activeBrowsersCount} browser(s) active)`,
    `Clients:   ${status.clientsCount} | Active policies: ${status.activePoliciesCount} | Pending approvals: ${status.pendingApprovalsCount}`,
  ].join("\n");
}

/** Format the list of local browser profiles without exposing internal cookies or session files. */
export function formatProfiles(profiles: readonly ProfileRecord[], json = false): string {
  if (json) {
    return formatJson(profiles);
  }
  if (profiles.length === 0) {
    return "No profiles configured. Create one with: hanson profile create <id>";
  }
  const lines = ["Profiles:"];
  for (const profile of profiles) {
    lines.push(`  - ${profile.id} (${profile.name}) | dir: ${profile.userDataDir}`);
  }
  return lines.join("\n");
}

/** Format single profile browser runtime status cleanly. */
export function formatProfileStatus(
  profileId: string,
  status: ProfileRuntimeStatusResponse,
  json = false
): string {
  if (json) {
    return formatJson({ profileId, ...status });
  }
  if (!status.running || !status.runtime) {
    return `Profile "${profileId}": stopped`;
  }
  return [
    `Profile "${profileId}": running (attached: ${status.attached ? "yes" : "no"})`,
    `  PID: ${status.runtime.pid} | CDP port: ${status.runtime.cdpPort} | Headless: ${status.runtime.headless ? "yes" : "no"}`,
    `  Started: ${status.runtime.startedAt}`,
  ].join("\n");
}

/**
 * Format configured MCP clients without ever printing raw tokens or token hashes.
 * Only the non-secret prefix and lifecycle timestamps are displayed.
 */
export function formatClients(clients: readonly ClientRecord[], json = false): string {
  if (json) {
    return formatJson(clients);
  }
  if (clients.length === 0) {
    return "No MCP clients configured. Create one with: hanson token create <name>";
  }
  const lines = ["MCP Clients:"];
  for (const client of clients) {
    const state = client.revokedAt ? `revoked (${client.revokedAt})` : "active";
    lines.push(`  - ${client.id} | ${client.name} | prefix: ${client.tokenPrefix}... | ${state}`);
  }
  return lines.join("\n");
}

/**
 * Format one-time output for `hanson token create`.
 * This is the sole client formatter permitted to render a newly minted plaintext bearer token.
 */
export function formatCreatedClient(created: CreatedClientResult, json = false): string {
  if (json) {
    return formatJson(created);
  }
  return [
    `Created MCP client "${created.client.name}" (${created.client.id})`,
    `Bearer token (shown ONCE — store securely now):`,
    `  ${created.token}`,
  ].join("\n");
}

/** Format granted origin policies cleanly for operator review. */
export function formatPolicies(policies: readonly OriginPolicyRecord[], json = false): string {
  if (json) {
    return formatJson(policies);
  }
  if (policies.length === 0) {
    return "No origin policies configured (default-deny active).";
  }
  const lines = ["Origin Policies:"];
  for (const policy of policies) {
    const state = policy.revokedAt ? "revoked" : "active";
    const expiry = policy.expiresAt ? ` | expires: ${policy.expiresAt}` : "";
    lines.push(
      `  - ${policy.clientId} -> ${policy.profileId} @ ${policy.origin} [read=${policy.readAllowed ? "allow" : "deny"}, interact=${policy.interactMode}, ${state}${expiry}]`
    );
  }
  return lines.join("\n");
}

/** Format write approval queue entries with clear context for approve/deny decisions. */
export function formatApprovals(approvals: readonly WriteApprovalRecord[], json = false): string {
  if (json) {
    return formatJson(approvals);
  }
  if (approvals.length === 0) {
    return "No write approvals found.";
  }
  const lines = ["Write Approvals:"];
  for (const approval of approvals) {
    lines.push(formatApprovalLine(approval));
  }
  return lines.join("\n");
}

/** Format a single write approval record (used after approve/deny commands). */
export function formatApproval(approval: WriteApprovalRecord, json = false): string {
  if (json) {
    return formatJson(approval);
  }
  return formatApprovalLine(approval).trimStart();
}

function formatApprovalLine(approval: WriteApprovalRecord): string {
  return `  - ${approval.id} [${approval.status}] ${approval.clientId} -> ${approval.profileId} @ ${approval.origin} | ${approval.actionType}: ${approval.targetSummary} (expires ${approval.expiresAt})`;
}

/** Format `hanson up` bootstrap summary with dashboard URL and copyable MCP config snippet. */
export function formatUpSummary(params: {
  port: number;
  profileId: string;
  client: ClientRecord;
  oneTimeToken?: string;
}): string {
  const onboarding = buildOnboardingConfig({
    port: params.port,
    clientId: params.client.id,
    oneTimeToken: params.oneTimeToken,
  });

  const lines = [
    "HansOn local gateway is ready.",
    `Dashboard:  ${onboarding.dashboardUrl}`,
    `MCP HTTP:   ${onboarding.mcpHttpUrl}`,
    `Profile:    ${params.profileId}`,
    `Client:     ${params.client.name} (${params.client.id})`,
  ];

  if (params.oneTimeToken) {
    lines.push("Notice:     New client bearer token included below (shown once — save it now).");
  } else {
    lines.push(
      `Notice:     Replace ${REDACTED_TOKEN_PLACEHOLDER} with your existing client token or run "hanson token create <name>".`
    );
  }

  lines.push("", "Streamable HTTP MCP config:", onboarding.snippets.streamableHttpJson);
  lines.push("", `Stdio MCP command: ${onboarding.stdioCommand}`);

  return lines.join("\n");
}

/**
 * Format Phase 2 opt-in cloud control-plane status without ever printing API keys or tokens.
 * Guest Mode renders cleanly offline with zero network assumptions.
 */
export function formatCloudStatus(status: CloudSyncStatus, json = false): string {
  if (json) {
    return formatJson(status);
  }

  if (status.mode === "guest") {
    return [
      "HansOn Cloud Control Plane: GUEST MODE (local-only)",
      "Configured:  no (zero outbound cloud calls)",
      "Tip:         Set HANSON_SUPABASE_URL and HANSON_SUPABASE_ANON_KEY to opt into cloud sync.",
    ].join("\n");
  }

  const lines = [
    "HansOn Cloud Control Plane: CONNECTED",
    `Supabase:    ${status.supabaseOrigin ?? "unconfigured"}`,
    `Anon key:    ${status.anonKeyConfigured ? "configured" : "missing"}`,
    `Node ID:     ${status.nodeId ?? "unpaired (set HANSON_CLOUD_NODE_ID)"}`,
    `Environment: ${status.environment ?? "development"}`,
  ];

  if (status.reachable === true) {
    const latency = status.latencyMs !== null ? ` (${status.latencyMs}ms)` : "";
    lines.push(`Reachable:   yes${latency}`);
  } else if (status.reachable === false) {
    const detail = status.lastError ? ` (${status.lastError})` : "";
    lines.push(`Reachable:   no${detail}`);
  } else {
    lines.push("Reachable:   not checked (run with --check to probe endpoint)");
  }

  return lines.join("\n");
}
