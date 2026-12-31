import {
  REDACTED_TOKEN_PLACEHOLDER,
  buildOnboardingConfig,
} from "../contracts/onboarding";
import type { CloudSyncStatus } from "../contracts/cloud";
import { relayDiagnostics, type RelayStatusSummary } from "../contracts/relay";
import type {
  BlockedOriginSummary,
  ClientRecord,
  CreatedClientResult,
  DaemonStatusResponse,
  OriginPolicyRecord,
  ProfileRecord,
  WriteApprovalRecord,
} from "../contracts/types";
import type {
  AllConfigKey,
  KeychainBackendKind,
  LocalConfig,
  SecretConfigKey,
} from "../core/config-store";
import type { ProfileRuntimeStatusResponse } from "./client";
import type { RelayHealthProbeResult } from "./doctor";
import type { ServicePlan } from "./service";
import type { TunnelPlan } from "./tunnel";

export interface StatusDiagnostics {
  readonly loginService?: string;
  readonly relayOrigin?: string | null;
  readonly relayHealth?: RelayHealthProbeResult | null;
  readonly legacyRelayUrl?: boolean;
  readonly syncGap?: boolean;
  readonly warnings: readonly string[];
}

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

/** Format byte count into a human-readable MiB string for daemon RSS status display. */
function formatRssBytes(bytes: number): string {
  const safeBytes = Number.isFinite(bytes) && bytes >= 0 ? bytes : 0;
  const mb = safeBytes / (1024 * 1024);
  return `${mb.toFixed(1)} MB RSS`;
}

export function formatConnection(info: ReturnType<typeof relayDiagnostics>) {
  return [
    "Daemon " + info.daemonVersion, info.lane + (info.relayHost ? " (" + info.relayHost + ")" : ""),
    info.portalOrigin && "Portal " + info.portalOrigin,
    info.capabilitySkew ?? (info.negotiatedRelayCapabilities?.join(", ") || info.relayCompatibility),
  ].filter(Boolean).join(" · ");
}

/** Format daemon status cleanly for terminal display or `--json` output. */
export function formatStatus(
  status: DaemonStatusResponse & { paused?: boolean },
  json = false,
  diagnostics?: StatusDiagnostics
): string {
  const connection = status.relay ? relayDiagnostics(status.relay, status.version) : undefined;
  if (json) {
    if (diagnostics && (diagnostics.warnings.length > 0 || diagnostics.relayHealth)) {
      return formatJson({ ...status, connection, diagnostics });
    }
    return formatJson({ ...status, connection });
  }

  const browserLine = status.browserDiscovery
    ? `${status.browserDiscovery.kind} (${status.browserDiscovery.executablePath})`
    : "not found";
  const stateLabel = status.paused
    ? status.remotePaused ? (status.localPaused ? "PAUSED locally and remotely" : "PAUSED remotely") : "PAUSED"
    : status.ok
      ? "RUNNING"
      : "DEGRADED";

  const lines = [
    `HansOnHub v${status.version} (${stateLabel})`,
    `Endpoint:  http://${status.host}:${status.port} (PID ${status.pid}, uptime ${formatUptime(status.uptimeSeconds)}, ${formatRssBytes(status.rssBytes)})`,
    `Browser:   ${browserLine}`,
    `Profiles:  ${status.profilesCount} (${status.activeBrowsersCount} running)`,
    `Clients:   ${status.clientsCount} | Active grants: ${status.activePoliciesCount} | Pending approvals: ${status.pendingApprovalsCount}`,
  ];

  if (connection) lines.push(formatConnection(connection));
  if (diagnostics?.loginService) lines.push(`Login service: ${diagnostics.loginService}`);
  if (diagnostics?.relayOrigin && diagnostics.relayHealth) {
    const healthLabel = diagnostics.relayHealth.ok
      ? `ok (${diagnostics.relayHealth.latencyMs}ms)`
      : `failed (${diagnostics.relayHealth.error ?? "unreachable"})`;
    lines.push(`Relay:     ${diagnostics.relayOrigin}/health -> ${healthLabel}`);
  }

  if (diagnostics && diagnostics.warnings.length > 0) {
    for (const warning of diagnostics.warnings) {
      lines.push(`Warning:   ${warning}`);
    }
  }

  return lines.join("\n");
}

/** Format local browser profiles without exposing cookies or session files. */
export function formatProfiles(profiles: readonly ProfileRecord[], json = false): string {
  if (json) {
    return formatJson(profiles);
  }
  if (profiles.length === 0) {
    return "No profiles configured. Run hansonhub profile create <id>.";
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
  const state = status.runtimeState;
  const activity = state ? [
    `  Control ${state.control ? "active" : "idle"} | Watchers ${state.watchers.length} | Reviews ${state.fencedOps.length}`,
    ...state.fencedOps.map(op => `  Review ${op.opId} · ${op.action ?? "write"} · ${op.recordedAt}`),
  ] : [];
  if (!status.running || !status.runtime) {
    return [`Profile "${profileId}": stopped`, ...activity].join("\n");
  }
  return [
    `Profile "${profileId}": running (attached: ${status.attached ? "yes" : "no"})`,
    `  PID: ${status.runtime.pid} | CDP port: ${status.runtime.cdpPort} | Headless: ${status.runtime.headless ? "yes" : "no"}`,
    `  Started: ${status.runtime.startedAt}`,
    ...activity,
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
    return "No MCP clients. Run hansonhub token create <name>.";
  }
  const lines = ["MCP Clients:"];
  for (const client of clients) {
    const state = client.revokedAt ? `revoked (${client.revokedAt})` : "active";
    lines.push(`  - ${client.id} | ${client.name} | prefix: ${client.tokenPrefix}... | ${state}`);
  }
  return lines.join("\n");
}

/** Format one-time output for `hansonhub token create`. */
export function formatCreatedClient(created: CreatedClientResult, json = false): string {
  if (json) {
    return formatJson(created);
  }
  return [
    `Created MCP client "${created.client.name}" (${created.client.id})`,
    "Bearer token (shown ONCE):",
    `  ${created.token}`,
  ].join("\n");
}

/** Format one-time output and copyable MCP snippet for `hansonhub token rotate`. */
export function formatRotatedClient(
  rotated: CreatedClientResult,
  port: number,
  json = false
): string {
  const onboarding = buildOnboardingConfig({
    port,
    clientId: rotated.client.id,
    oneTimeToken: rotated.token,
  });

  if (json) {
    return formatJson({
      ...rotated,
      onboarding,
    });
  }

  return [
    `Rotated MCP token for "${rotated.client.name}" (${rotated.client.id})`,
    "Existing origin grants and policies were preserved.",
    "Bearer token (shown ONCE):",
    `  ${rotated.token}`,
    "",
    "Streamable HTTP config:",
    onboarding.snippets.streamableHttpJson,
  ].join("\n");
}

/** Format granted origin policies for operator review. */
export function formatPolicies(policies: readonly OriginPolicyRecord[], json = false): string {
  if (json) {
    return formatJson(policies);
  }
  if (policies.length === 0) {
    return "No origin grants (default-deny).";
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

/** Format write approval queue entries for approve/deny decisions. */
export function formatApprovals(approvals: readonly WriteApprovalRecord[], json = false): string {
  if (json) {
    return formatJson(approvals);
  }
  if (approvals.length === 0) {
    return "No write approvals.";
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

/** Format `hansonhub up` bootstrap summary with dashboard URL, optional BYO tunnel plan, and copyable MCP config snippet. */
export function formatUpSummary(params: {
  port: number;
  profileId: string;
  client: ClientRecord;
  oneTimeToken?: string;
  tunnelPlan?: TunnelPlan;
}): string {
  const onboarding = buildOnboardingConfig({
    port: params.port,
    clientId: params.client.id,
    oneTimeToken: params.oneTimeToken,
  });

  const lines = [
    `Dashboard:  ${onboarding.dashboardUrl}`,
    `MCP HTTP:   ${onboarding.mcpHttpUrl}`,
    `Profile:    ${params.profileId}`,
    `Client:     ${params.client.name} (${params.client.id})`,
  ];

  if (params.tunnelPlan) {
    lines.push(`BYO Tunnel: ${params.tunnelPlan.provider}`);
    if (params.tunnelPlan.remoteMcpUrl) {
      lines.push(`Remote MCP: ${params.tunnelPlan.remoteMcpUrl}`);
    }
    if (params.tunnelPlan.allowedHostsRegistered && params.tunnelPlan.hostname) {
      lines.push(`AllowedHost: ${params.tunnelPlan.hostname} (saved to config.json allowedHosts)`);
    }
    if (params.tunnelPlan.command) {
      lines.push(`Tunnel Cmd: ${params.tunnelPlan.command}`);
    } else if (!params.tunnelPlan.remoteMcpUrl) {
      lines.push(
        "Tunnel Tip: Point your HTTPS reverse proxy at the local MCP HTTP URL above and pass --public-url <https://host>."
      );
    }
  }

  if (params.oneTimeToken) {
    lines.push("Notice:     Save the new client token below. It is shown once.");
  } else {
    lines.push(`Notice:     ${onboarding.guidance.token}`);
  }
  lines.push(`Client ID:  ${onboarding.guidance.clientId}`);

  lines.push("", "Streamable HTTP config:", onboarding.snippets.streamableHttpJson);
  lines.push("", `Stdio command: ${onboarding.stdioCommand}`);
  lines.push("", "Stdio JSON config:", onboarding.snippets.stdioJson);

  return lines.join("\n");
}

/** Format optional cloud control-plane configuration status without exposing keys. */
export function formatCloudStatus(status: CloudSyncStatus, json = false): string {
  if (json) {
    return formatJson(status);
  }

  if (status.mode === "guest") {
    return [
      "Cloud setup: Guest mode",
      "Supabase:    not configured",
      "Config:      See .env.example for optional Supabase settings.",
    ].join("\n");
  }

  const lines = [
    "Cloud setup: Configured",
    `Supabase:    ${status.supabaseOrigin ?? "unconfigured"}`,
    `Anon key:    ${status.anonKeyConfigured ? "configured" : "missing"}`,
    `Node ID:     ${status.nodeId ?? "unpaired"}`,
    `Environment: ${status.environment ?? "development"}`,
  ];

  if (status.reachable === true) {
    const latency = status.latencyMs !== null ? ` (${status.latencyMs}ms)` : "";
    lines.push(`Reachable:   yes${latency}`);
  } else if (status.reachable === false) {
    const detail = status.lastError ? ` (${status.lastError})` : "";
    lines.push(`Reachable:   no${detail}`);
  } else {
    lines.push("Reachable:   run with --check");
  }

  return lines.join("\n");
}

/** Format blocked companion origins recorded by the browser network interceptor. */
export function formatBlockedOrigins(
  entries: readonly BlockedOriginSummary[],
  json = false
): string {
  if (json) {
    return formatJson(entries);
  }
  if (entries.length === 0) {
    return "No blocked companion origins.";
  }
  const lines = ["Blocked Companion Origins:"];
  for (const entry of entries) {
    const types = entry.resourceTypes.join(", ") || "other";
    lines.push(
      `  - ${entry.clientId} -> ${entry.profileId} @ ${entry.origin} [${types}, blocked ${entry.count}x, last seen ${entry.lastSeenAt}]`
    );
  }
  return lines.join("\n");
}

/** Format secret-free relay status and remote MCP endpoint details. */
export function formatRelayStatus(status: RelayStatusSummary, json = false): string {
  if (json) {
    return formatJson(status);
  }
  if (!status.enabled) {
    return [
      "Relay:      Off (local loopback)",
      "Config:     Set HANSONHUB_RELAY_URL, HANSONHUB_RELAY_NODE_ID (or HANSONHUB_CLOUD_NODE_ID), and HANSONHUB_RELAY_SECRET to enable Relay.",
    ].join("\n");
  }

  const lines = [
    `Relay:      ${status.state}`,
    `Origin:     ${status.relayOrigin ?? "unconfigured"}`,
    `Node ID:    ${status.nodeId ?? "unconfigured"}`,
    `Remote MCP: ${status.remoteMcpUrl ?? "unconfigured"}`,
  ];
  if (status.lastConnectedAt) {
    lines.push(`Connected:  ${status.lastConnectedAt}`);
  }
  if (status.lastError) {
    lines.push(`Last error: ${status.lastError}`);
  }
  return lines.join("\n");
}

/** Format secret-free local config and OS Keychain summary for `hansonhub config list`. */
export function formatConfigList(
  summary: {
    configPath: string;
    keychainBackend: KeychainBackendKind;
    values: LocalConfig;
    secrets: Record<SecretConfigKey, boolean>;
  },
  json = false
): string {
  if (json) {
    return formatJson(summary);
  }

  const lines = [
    `Config file:      ${summary.configPath}`,
    `Keychain backend: ${summary.keychainBackend}`,
    "",
    "Config values (config.json):",
  ];

  const entries = Object.entries(summary.values);
  if (entries.length === 0) {
    lines.push("  (none configured — Guest Mode)");
  } else {
    for (const [key, value] of entries) {
      lines.push(`  - ${key}: ${String(value)}`);
    }
  }

  lines.push("", "Keychain secrets (raw values never displayed):");
  lines.push(`  - relaySecret: ${summary.secrets.relaySecret ? "configured" : "not configured"}`);
  lines.push(
    `  - cloudAccessToken: ${summary.secrets.cloudAccessToken ? "configured" : "not configured"}`
  );
  return lines.join("\n");
}

/** Format a single `hansonhub config get <key>` result without ever displaying raw secrets. */
export function formatConfigGet(
  entry: {
    key: AllConfigKey;
    secret: boolean;
    configured: boolean;
    value?: string | number | null;
    keychainBackend?: KeychainBackendKind;
  },
  json = false
): string {
  if (json) {
    return formatJson(entry);
  }
  if (entry.secret) {
    const state = entry.configured ? "configured" : "not configured";
    return `${entry.key}: ${state} (secret in ${entry.keychainBackend ?? "keychain"})`;
  }
  if (!entry.configured) {
    return `${entry.key}: not configured`;
  }
  return `${entry.key}: ${String(entry.value)}`;
}

/** Format `hansonhub service install|uninstall` results cleanly. */
export function formatServiceMutation(
  result: {
    plan: ServicePlan;
    dryRun: boolean;
    message: string;
    installed?: boolean;
    removed?: boolean;
  },
  json = false
): string {
  if (json) {
    return formatJson(result);
  }
  const lines = [
    `Service:   ${result.plan.serviceName} (${result.plan.manager})`,
    `Path:      ${result.plan.definitionPath}`,
    `Result:    ${result.message}`,
  ];
  if (result.dryRun) {
    lines.push("", "Planned definition:", result.plan.content.trimEnd());
  }
  return lines.join("\n");
}

/** Format `hansonhub service status` inspection output cleanly. */
export function formatServiceStatus(
  status: {
    plan: ServicePlan;
    definitionExists: boolean;
  },
  json = false
): string {
  if (json) {
    return formatJson(status);
  }
  return [
    `Service:   ${status.plan.serviceName} (${status.plan.manager})`,
    `Installed: ${status.definitionExists ? "yes" : "no"}`,
    `Path:      ${status.plan.definitionPath}`,
  ].join("\n");
}
