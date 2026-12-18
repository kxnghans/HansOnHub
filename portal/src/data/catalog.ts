/*
 * Canonical shared catalog for HansOnHub Control Portal:
 * launch commands, universal MCP setup, MCP client identities, plan tiers, Custom tunnels, and preview samples.
 */

export const LAUNCH_COMMAND = "hansonhub login; hansonhub up";
export const LAUNCH_COMMAND_LABEL = "Copy HansOnHub launch command";
export const QUICK_START_COMMAND = "npx @hansonhub/cli@beta up";

export type McpClientGlyph =
  | "claude"
  | "claude-code"
  | "cursor"
  | "codex"
  | "executor"
  | "t3-code"
  | "muse"
  | "windsurf"
  | "vs-code"
  | "gemini-cli"
  | "mcp";

export interface McpClientCatalogEntry {
  id: McpClientGlyph;
  name: string;
  shortName: string;
  aliases: readonly string[];
  accent: string;
  accentLight: string;
}

export const MCP_CLIENT_CATALOG: readonly McpClientCatalogEntry[] = [
  {
    id: "claude",
    name: "Claude",
    shortName: "Claude",
    aliases: ["claude", "claude-desktop", "claude desktop", "claude.ai", "anthropic"],
    accent: "var(--client-claude)",
    accentLight: "var(--client-claude-light)",
  },
  {
    id: "claude-code",
    name: "Claude Code",
    shortName: "Claude Code",
    aliases: ["claude-code", "claude code", "claudecode", "claude-cli"],
    accent: "var(--client-claude)",
    accentLight: "var(--client-claude-light)",
  },
  {
    id: "cursor",
    name: "Cursor",
    shortName: "Cursor",
    aliases: ["cursor", "cursor-ide", "cursor ide", "cursor-editor"],
    accent: "var(--client-cursor)",
    accentLight: "var(--client-cursor-light)",
  },
  {
    id: "codex",
    name: "Codex",
    shortName: "Codex",
    aliases: ["codex", "openai-codex", "codex-cli", "codex cli", "openai"],
    accent: "var(--accent)",
    accentLight: "var(--accent)",
  },
  {
    id: "executor",
    name: "Executor",
    shortName: "Executor",
    aliases: ["executor", "executor-mcp", "executor mcp"],
    accent: "var(--accent)",
    accentLight: "var(--accent)",
  },
  {
    id: "t3-code",
    name: "T3 Code",
    shortName: "T3 Code",
    aliases: ["t3-code", "t3 code", "t3code", "t3"],
    accent: "var(--client-t3)",
    accentLight: "var(--client-t3-light)",
  },
  {
    id: "muse",
    name: "Muse",
    shortName: "Muse",
    aliases: ["muse", "muse-ai", "muse ai"],
    accent: "var(--client-muse)",
    accentLight: "var(--client-muse-light)",
  },
  {
    id: "windsurf",
    name: "Windsurf",
    shortName: "Windsurf",
    aliases: ["windsurf", "codeium", "codeium-windsurf"],
    accent: "var(--client-windsurf)",
    accentLight: "var(--client-windsurf-light)",
  },
  {
    id: "vs-code",
    name: "VS Code",
    shortName: "VS Code",
    aliases: ["vs-code", "vscode", "vs code", "visual studio code", "github copilot", "copilot"],
    accent: "var(--client-vscode)",
    accentLight: "var(--client-vscode-light)",
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    shortName: "Gemini CLI",
    aliases: ["gemini-cli", "gemini cli", "geminicli", "gemini"],
    accent: "var(--muted)",
    accentLight: "var(--muted)",
  },
] as const;

const GENERIC_MCP_CLIENT: McpClientCatalogEntry = {
  id: "mcp",
  name: "MCP Client",
  shortName: "MCP",
  aliases: [],
  accent: "var(--accent)",
  accentLight: "var(--accent)",
};

function normalizeClientKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[_\s]+/g, "-")
    .replace(/[^a-z0-9.-]/g, "");
}

export function resolveMcpClient(nameOrId?: string | null): McpClientCatalogEntry & { displayLabel: string } {
  const raw = (nameOrId ?? "").trim();
  if (!raw) {
    return { ...GENERIC_MCP_CLIENT, displayLabel: GENERIC_MCP_CLIENT.name };
  }
  const normalized = normalizeClientKey(raw);
  const lower = raw.toLowerCase();

  // Exact alias match first (so "claude-code" wins over "claude").
  for (const entry of MCP_CLIENT_CATALOG) {
    if (
      entry.id === normalized ||
      entry.name.toLowerCase() === lower ||
      entry.aliases.some((alias) => normalizeClientKey(alias) === normalized || alias === lower)
    ) {
      return { ...entry, displayLabel: entry.name };
    }
  }

  // Substring match, checking longer aliases first (e.g. "claude code" before "claude").
  const sortedBySpecificity = [...MCP_CLIENT_CATALOG].sort((a, b) => b.name.length - a.name.length);
  for (const entry of sortedBySpecificity) {
    if (
      lower.includes(entry.name.toLowerCase()) ||
      entry.aliases.some((alias) => alias.length >= 4 && (lower.includes(alias) || normalized.includes(normalizeClientKey(alias))))
    ) {
      return { ...entry, displayLabel: raw };
    }
  }

  return { ...GENERIC_MCP_CLIENT, displayLabel: raw };
}

export const COMPATIBLE_MCP_CLIENTS = [
  "Claude",
  "Claude Code",
  "Cursor",
  "Codex",
  "Executor",
  "T3 Code",
  "Muse",
  "Windsurf",
  "VS Code",
  "Gemini CLI",
] as const;

export function buildMcpJsonConfig(endpoint: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        hansonhub: {
          url: endpoint,
        },
      },
    },
    null,
    2
  );
}

export function buildMcpAgentPrompt(endpoint: string): string {
  return `Connect to my HansOnHub MCP gateway at ${endpoint}. Read granted sites first, use sign_in or insert_secret for vault auth, and pause on approvals.`;
}

export const SITE_NAV_LINKS = [
  { label: "Home", href: "/#home" },
  { label: "How it works", href: "/#how" },
  { label: "Docs", href: "/#docs" },
  { label: "Security", href: "/#security" },
  { label: "Pricing", href: "/#pricing" },
  { label: "Releases", href: "/#releases" },
  { label: "Roadmap", href: "/#roadmap" },
] as const;

export const SAMPLE_PREVIEW_SITES = [
  {
    origin: "https://github.com",
    host: "github.com",
    defaultMode: "approve" as const,
  },
  {
    origin: "https://linear.app",
    host: "linear.app",
    defaultMode: "allow" as const,
  },
  {
    origin: "https://mail.google.com",
    host: "mail.google.com",
    defaultMode: "deny" as const,
  },
] as const;

export const BYO_TUNNELS = [
  { id: "tailscale", name: "Tailscale", shortLabel: "Tailscale", cmd: "hansonhub up --tunnel tailscale" },
  { id: "cloudflared", name: "Cloudflare Tunnel", shortLabel: "Cloudflare", cmd: "hansonhub up --tunnel cloudflared" },
  { id: "ngrok", name: "ngrok", shortLabel: "ngrok", cmd: "hansonhub up --tunnel ngrok" },
  { id: "custom", name: "Custom Public URL", shortLabel: "Custom URL", cmd: "hansonhub up --public-url https://mcp.example.com" },
] as const;

export const RELAY_LIST_PRICE = "$15/mo";
export const RELAY_MAX=10;
export const RELAY_PLAN_SPECS = [
  { label: "Devices & profiles", value: `Up to ${RELAY_MAX} devices · 20 profiles per device` },
  { label: "Hosted relay budget", value: "240 req/min fair use" },
  { label: "Session recovery", value: "Remote takeover and local vault" },
  { label: "Activity", value: "Synced metadata audit and usage charts" },
] as const;
export const RELAY_HIGHLIGHTS = [
  `Up to ${RELAY_MAX} paired devices and 20 browser profiles`,
  "240 req/min fair-use hosted relay budget",
  "Remote takeover & vault · Zero-tap + Remote view",
  "Synced metadata audit & usage charts",
] as const;

export const WAITLIST_TIERS = [
  {
    tierKey: "cloud" as const,
    name: "HansOn Cloud",
    price: "$29/mo",
    badge: "Waitlist",
    summary: "Always-on 24/7 cloud Chromium with a dedicated static ISP IP and 1-time 2FA view.",
    specs: [
      { label: "Browser hosting", value: "24/7 cloud Chromium" },
      { label: "Network", value: "Dedicated static ISP IP" },
      { label: "Sign-in", value: "One-time 2FA view" },
    ],
  },
  {
    tierKey: "team" as const,
    name: "HansOn Teams",
    price: "$25/seat/mo",
    badge: "Waitlist",
    summary: "SAML 2.0 SSO vaults, org-wide 5-level policies, and 1-click offboarding.",
    specs: [
      { label: "Identity", value: "SAML 2.0 SSO vaults" },
      { label: "Governance", value: "Organization-wide policy controls" },
      { label: "Lifecycle", value: "One-click offboarding" },
    ],
  },
] as const;

export const BUILTIN_CASCADE_GUARDRAILS = [
  {
    id: "builtin-password-change",
    scopeLevel: "global_org" as const,
    origin: "All origins",
    actionCategory: "password_change",
    tier: "block" as const,
    locked: true,
    note: "Built-in hard block",
  },
  {
    id: "builtin-account-delete",
    scopeLevel: "global_org" as const,
    origin: "All origins",
    actionCategory: "account_delete",
    tier: "block" as const,
    locked: true,
    note: "Built-in hard block",
  },
] as const;
