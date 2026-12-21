import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  HANSON_DEFAULT_HOST,
  buildOnboardingConfig,
  resolveCliInvocation,
  getAdminTokenPath,
  type CliInvocation,
  type DetectedVaultSummary,
  type ClientRecord,
  type OnboardingConfigResponse,
  type OriginPolicyRecord,
} from "../contracts/index.ts";
import type { HansonAdminClient } from "./client.ts";
import {
  configureInfisicalCliScope,
  detectInstalledVaultProviders,
  ensureVaultProviderConfig,
  inspectVaultHealth,
  type VaultPresetId,
} from "../browser/credential-provider.ts";

const DEFAULT_PROFILE_ID = "default";
const DEFAULT_PROFILE_NAME = "Default Guest Profile";
const DEFAULT_CLIENT_NAME = "local-guest-client";

export type SupportedAiClientKind = "claude_code" | "cursor" | "codex";

export interface DetectedAiClient {
  id: SupportedAiClientKind;
  label: string;
  configPath: string;
  detected: boolean;
  action: "written" | "detected_only" | "skipped_invalid";
}

export interface InfisicalScopePromptResult {
  projectId: string;
  environment: string;
  folder: string;
}

export interface RunInitOptions {
  homeDir: string;
  port: number;
  auto: boolean;
  chooseProfile?: (choices:string[]) => Promise<number>;
  chooseVault?: (choices: readonly VaultSetupChoice[]) => Promise<number>;
  configureInfisicalScope?: () => Promise<InfisicalScopePromptResult | null>;
  origin?: string;
  openDashboard: boolean;
  env?: NodeJS.ProcessEnv;
  userHome?: string;
  client: HansonAdminClient;
  ensureDaemon: () => Promise<boolean>;
  openBrowser?: (url: string) => void;
  cliInvocation?: CliInvocation;
}

export interface VaultSetupChoice {
  id: VaultPresetId | "infisical-direct";
  label: string;
}

export function vaultSetupChoices(
  detected: readonly Pick<VaultSetupChoice, "id" | "label">[],
): VaultSetupChoice[] {
  return [
    ...detected.map(({ id, label }) => ({
      id,
      label: id === "keepassxc" ? label + " (requires local database setup)" : label + " (local CLI)",
    })),
    { id: "infisical-direct", label: "Infisical Direct API (no CLI required)" },
  ];
}

export interface InitResult {
  daemonStarted: boolean;
  startup?: string;
  port: number;
  profileId: string;
  client: ClientRecord;
  tokenCreated: boolean;
  oneTimeToken?: string;
  grantedPolicy: OriginPolicyRecord | null;
  dashboardBootstrapUrl: string;
  onboarding: OnboardingConfigResponse;
  aiClients: DetectedAiClient[];
  vaults?: DetectedVaultSummary[];
  vaultSetup?: { selected: VaultSetupChoice["id"] | null; url: string; scaffolded: boolean };
  checklist: string[];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readAdminTokenSafe(homeDir: string): string | null {
  const tokenPath = getAdminTokenPath(homeDir);
  if (!fs.existsSync(tokenPath)) {
    return null;
  }
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  return token.length > 0 ? token : null;
}

function quoteTomlString(value: string): string {
  return JSON.stringify(value);
}

/** Detect locally installed AI MCP clients (Claude Code, Cursor, Codex) under `userHome`. */
export function detectInstalledAiClients(userHome: string = os.homedir()): Array<{
  id: SupportedAiClientKind;
  label: string;
  configPath: string;
  detected: boolean;
}> {
  const claudeConfig = path.join(userHome, ".claude.json");
  const claudeDir = path.join(userHome, ".claude");

  const cursorConfig = path.join(userHome, ".cursor", "mcp.json");
  const cursorDir = path.join(userHome, ".cursor");

  const codexConfig = path.join(userHome, ".codex", "config.toml");
  const codexDir = path.join(userHome, ".codex");

  return [
    {
      id: "claude_code",
      label: "Claude Code",
      configPath: claudeConfig,
      detected: fs.existsSync(claudeConfig) || fs.existsSync(claudeDir),
    },
    {
      id: "cursor",
      label: "Cursor",
      configPath: cursorConfig,
      detected: fs.existsSync(cursorConfig) || fs.existsSync(cursorDir),
    },
    {
      id: "codex",
      label: "Codex",
      configPath: codexConfig,
      detected: fs.existsSync(codexConfig) || fs.existsSync(codexDir),
    },
  ];
}

/**
 * Safely merge the `hansonhub` stdio MCP server entry into a JSON client config file
 * (`~/.claude.json` or `~/.cursor/mcp.json`) without modifying other servers or keys.
 */
function writeJsonMcpEntry(
  filePath: string,
  command: string,
  args: readonly string[]
): "written" | "skipped_invalid" {
  let root: Record<string, unknown> = {};
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown;
      if (!isPlainRecord(parsed)) {
        return "skipped_invalid";
      }
      root = { ...parsed };
    } catch {
      return "skipped_invalid";
    }
  }

  const existingServers = root.mcpServers;
  if (existingServers !== undefined && !isPlainRecord(existingServers)) {
    return "skipped_invalid";
  }

  const nextServers: Record<string, unknown> = {
    ...(isPlainRecord(existingServers) ? existingServers : {}),
    hansonhub: {
      command,
      args: [...args],
    },
  };
  delete nextServers.hanson;

  root.mcpServers = nextServers;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(root, null, 2)}\n`, "utf8");
  return "written";
}

/**
 * Safely upsert the `[mcp_servers.hansonhub]` section in Codex `~/.codex/config.toml`
 * while preserving all other TOML tables and keys untouched.
 */
function writeCodexTomlEntry(
  filePath: string,
  command: string,
  args: readonly string[]
): "written" | "skipped_invalid" {
  const newSection = [
    "[mcp_servers.hansonhub]",
    `command = ${quoteTomlString(command)}`,
    `args = [${args.map(quoteTomlString).join(", ")}]`,
  ].join("\n");

  let existing = "";
  if (fs.existsSync(filePath)) {
    try {
      existing = fs.readFileSync(filePath, "utf8");
    } catch {
      return "skipped_invalid";
    }
  }

  const lines = existing.length > 0 ? existing.split(/\r?\n/) : [];
  const startIdx = lines.findIndex((line) => /^\s*\[mcp_servers\.hansonhub\]\s*$/.test(line));

  let nextContent: string;
  if (startIdx >= 0) {
    let endIdx = lines.length;
    for (let i = startIdx + 1; i < lines.length; i += 1) {
      if (/^\s*\[/.test(lines[i] ?? "")) {
        endIdx = i;
        break;
      }
    }
    const before = lines.slice(0, startIdx);
    const after = lines.slice(endIdx);
    const merged = [...before, ...newSection.split("\n"), ...after];
    nextContent = `${merged.join("\n").replace(/\n+$/, "")}\n`;
  } else if (existing.trim().length === 0) {
    nextContent = `${newSection}\n`;
  } else {
    nextContent = `${existing.trimEnd()}\n\n${newSection}\n`;
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, nextContent, "utf8");
  return "written";
}

/** Write the local `hansonhub` stdio MCP server entry into detected AI client config files. */
export function writeDetectedAiClientConfigs(
  userHome: string,
  command: string,
  args: readonly string[]
): DetectedAiClient[] {
  const detected = detectInstalledAiClients(userHome);
  const results: DetectedAiClient[] = [];
  for (const item of detected) {
    if (!item.detected) {
      continue;
    }
    const writeResult =
      item.id === "codex"
        ? writeCodexTomlEntry(item.configPath, command, args)
        : writeJsonMcpEntry(item.configPath, command, args);
    results.push({ ...item, action: writeResult });
  }
  return results;
}

/**
 * Orchestrate `hansonhub init [--auto] [--origin <url>] [--port <n>] [--no-open] [--json]`:
 * boots the daemon, ensures a default profile + active MCP client, optionally grants read-only
 * origin access, detects/writes AI client MCP configs, and prepares the 30-second checklist.
 */
export async function runInit(options: RunInitOptions): Promise<InitResult> {
  const env = options.env ?? process.env;
  const userHome = options.userHome ?? os.homedir();

  const daemonStarted = await options.ensureDaemon();

  const profiles = await options.client.listProfiles();
  let selected;
  if (!options.auto && options.chooseProfile) {
    const {profiles: choices} = await options.client.discoverProfiles();
    if (choices.length) {
      const index = await options.chooseProfile(choices.map(item => item.name));
      const choice = choices[index - 1];
      if (choice) selected = profiles.find(p => choice.cdpUrl ? p.cdpUrl === choice.cdpUrl :
        p.userDataDir === choice.userDataDir && p.profileDirectory === choice.profileDirectory)
        ?? await options.client.attachProfile({...choice, isProtected:true});
    }
  }
  const activeProfile =
    selected ?? profiles[0] ??
    (await options.client.createProfile({
      id: DEFAULT_PROFILE_ID,
      name: DEFAULT_PROFILE_NAME,
    }));

  const existingClients = (await options.client.listClients()).filter((c) => c.revokedAt === null);
  let activeClient: ClientRecord;
  let oneTimeToken: string | undefined;

  if (existingClients[0]) {
    activeClient = existingClients[0];
  } else {
    const created = await options.client.createClient(DEFAULT_CLIENT_NAME);
    activeClient = created.client;
    oneTimeToken = created.token;
  }

  let grantedPolicy: OriginPolicyRecord | null = null;
  if (options.origin) {
    grantedPolicy = await options.client.grantPolicy({
      clientId: activeClient.id,
      profileId: activeProfile.id,
      origin: options.origin,
      readAllowed: true,
      interactMode: "deny",
    });
  }

  const cliInvocation = options.cliInvocation ?? resolveCliInvocation();
  const onboarding = buildOnboardingConfig({
    port: options.port,
    clientId: activeClient.id,
    oneTimeToken,
    cliInvocation,
  });

  const detected = detectInstalledAiClients(userHome);
  const aiClients: DetectedAiClient[] = [];

  for (const item of detected) {
    if (!item.detected) {
      continue;
    }
    if (!options.auto) {
      aiClients.push({ ...item, action: "detected_only" });
      continue;
    }
    const writeResult =
      item.id === "codex"
        ? writeCodexTomlEntry(item.configPath, onboarding.stdioConfig.command, onboarding.stdioConfig.args)
        : writeJsonMcpEntry(item.configPath, onboarding.stdioConfig.command, onboarding.stdioConfig.args);
    aiClients.push({ ...item, action: writeResult });
  }

  // Discovery is read-only. Do not run provider commands or silently register a CLI on init --auto.
  const detectedVaults = detectInstalledVaultProviders();
  const choices = vaultSetupChoices(detectedVaults);
  const selectedVault = !options.auto && options.chooseVault
    ? choices[(await options.chooseVault(choices)) - 1]?.id ?? null
    : null;
  let scaffolded = false;
  if (selectedVault && selectedVault !== "infisical-direct" && selectedVault !== "keepassxc") {
    try {
      scaffolded = ensureVaultProviderConfig(options.homeDir, selectedVault).changed;
      if (selectedVault === "infisical" && options.configureInfisicalScope) {
        const scope = await options.configureInfisicalScope();
        if (scope) {
          configureInfisicalCliScope(options.homeDir, scope);
          scaffolded = true;
        }
      }
    } catch {
      // The local console remains available when configuration cannot be written.
    }
  }

  const adminToken = readAdminTokenSafe(options.homeDir);
  const dashboardUrl = new URL(`http://${HANSON_DEFAULT_HOST}:${options.port}/`);
  if (adminToken) dashboardUrl.searchParams.set("token", adminToken);
  const dashboardBootstrapUrl = dashboardUrl.toString();
  const vaultUrl = new URL(dashboardBootstrapUrl);
  if (selectedVault) {
    vaultUrl.searchParams.set("vaultSetup", selectedVault);
    vaultUrl.hash = "account";
  }
  const vaultLink = new URL(vaultUrl);
  vaultLink.searchParams.delete("token");

  const command = cliInvocation.displayCommand;
  const grantStep = grantedPolicy
    ? `Read-only access already granted for ${grantedPolicy.origin} on profile "${activeProfile.id}".`
    : `Grant read-only site access: ${command} allow ${activeClient.id} ${activeProfile.id} https://your-site.example.com`;

  const checklist = [
    `1. Launch your browser profile and sign into your target site: ${command} profile launch ${activeProfile.id}`,
    `2. ${grantStep}`,
    "3. Restart/reload your AI client and run list_profiles, navigate, and read_page.",
    `4. Open the local Dashboard (${onboarding.dashboardUrl}) to review policies, blocked origins, and approvals.`,
    cliInvocation.command === "npx"
      ? `5. To enable startup at login explicitly: ${command} service install`
      : `5. Optional: keep your node online across terminal closes and reboots: ${command} service install`,
  ];

  if (options.openDashboard && env.CI !== "true" && options.openBrowser) {
    options.openBrowser(selectedVault ? vaultUrl.toString() : dashboardBootstrapUrl);
  }

  return {
    daemonStarted,
    port: options.port,
    profileId: activeProfile.id,
    client: activeClient,
    tokenCreated: oneTimeToken !== undefined,
    ...(oneTimeToken !== undefined ? { oneTimeToken } : {}),
    grantedPolicy,
    dashboardBootstrapUrl,
    onboarding,
    aiClients,
    vaults: inspectVaultHealth(options.homeDir).map((vault) => ({ ...vault, verification: "unverified" })),
    vaultSetup: { selected: selectedVault, url: vaultLink.toString(), scaffolded },
    checklist,
  };
}

/** Render a concise human-readable `hansonhub init` summary and 30-second first-read checklist. */
export function formatInitHuman(result: InitResult): string {
  const lines: string[] = [
    "HansOnHub Init — Ready",
    `Daemon:     ${result.daemonStarted ? "started" : "already running"} on http://${HANSON_DEFAULT_HOST}:${result.port}`,
    `Profile:    ${result.profileId}`,
    `Client:     ${result.client.name} (${result.client.id})`,
    `Dashboard:  ${result.dashboardBootstrapUrl}`,
  ];

  if (result.startup) lines.push(`Startup:    ${result.startup}`);

  if (result.grantedPolicy) {
    lines.push(
      `Grant:      ${result.grantedPolicy.origin} (read=allow, interact=${result.grantedPolicy.interactMode})`
    );
  }

  if (result.aiClients.length > 0) {
    lines.push("", "Detected AI Clients:");
    for (const client of result.aiClients) {
      const statusNote =
        client.action === "written"
          ? "updated"
          : client.action === "skipped_invalid"
            ? "skipped (invalid config file)"
            : "detected (re-run with --auto to write)";
      lines.push(`  - ${client.label} (${client.configPath}): ${statusNote}`);
    }
  } else {
    lines.push("", "Detected AI Clients: none found in home directory (copy the MCP snippet below)");
  }

  lines.push(
    "",
    `Stdio MCP config (${result.onboarding.stdioConfig.mode}):`,
    result.onboarding.snippets.stdioJson,
    "",
    "Streamable HTTP MCP config:",
    result.onboarding.snippets.streamableHttpJson
  );

  if (result.tokenCreated) {
    lines.push("", "Notice: Save the new bearer token shown above. It is displayed ONCE.");
  } else {
    lines.push("", `Token help:  ${result.onboarding.guidance.token}`);
    lines.push(`Client help: ${result.onboarding.guidance.clientId}`);
  }

  const detectedVaults = (result.vaults ?? []).filter((vault) => vault.installed);
  lines.push("", "Local Password Vaults (optional):");
  for (const vault of detectedVaults) {
    const status = vault.verification === "verified" ? "session verified" :
      vault.verification === "locked" ? "locked" :
      vault.verification === "disconnected" ? "disconnected" : "detected; not verified";
    lines.push(`  - ${vault.label}: ${status}`);
  }
  if (result.vaultSetup?.selected) {
    if (result.vaultSetup.scaffolded) lines.push("  Local CLI setup created. It is not verified or bound to any site yet.");
    lines.push(`  Finish selected setup in the local Guest Console: ${result.vaultSetup.url}`);
  } else lines.push(result.onboarding?.dashboardUrl
    ? `  Connect or reconnect in the local Dashboard. Infisical also supports Direct API: ${result.onboarding.dashboardUrl}`
    : "  Connect or reconnect in the local Dashboard. Infisical also supports Direct API.");
  lines.push("", "30-Second First-Read Checklist:", ...result.checklist.map((step) => `  ${step}`));
  return lines.join("\n");
}
