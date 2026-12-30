/*
 * Canonical shared catalog for HansOnHub Control Portal:
 * launch commands, universal MCP setup, MCP client identities, plan tiers, Custom tunnels, and preview samples.
 */

import type { CloudEnvKey } from "../types";
import { getFallbackRuntimeConfig } from "../utils/runtime-config";

export function loginCommand(env: CloudEnvKey, npx = false) {
  const cli = npx ? (env === "qa" ? "npx @hansonhub/cli@beta" : "npx @hansonhub/cli") : "hansonhub";
  const target = env === "qa" ? ` --console-url ${getFallbackRuntimeConfig(env).portalOrigin}` : "";
  return `${cli} login${target}`;
}

export type McpClientGlyph =
  | "claude"
  | "claude-code"
  | "cursor"
  | "codex"
  | "executor"
  | "t3-code"
  | "muse"
  | "antigravity"
  | "windsurf"
  | "vs-code"
  | "copilot"
  | "cline"
  | "gemini-cli"
  | "zed"
  | "roo-code"
  | "continue"
  | "goose"
  | "opencode"
  | "raycast"
  | "kiro"
  | "chatgpt"
  | "perplexity"
  | "amp"
  | "jetbrains"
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
    aliases: ["cursor", "cursor-ide", "cursor ide", "cursor-editor", "cursor-vscode"],
    accent: "var(--client-cursor)",
    accentLight: "var(--client-cursor-light)",
  },
  {
    id: "codex",
    name: "Codex",
    shortName: "Codex",
    aliases: ["codex", "openai-codex", "codex-cli", "codex cli", "codex-mcp-client"],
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
    aliases: ["muse", "muse-ai", "muse ai", "muse-code", "muse code"],
    accent: "var(--client-muse)",
    accentLight: "var(--client-muse-light)",
  },
  {
    id: "antigravity",
    name: "Antigravity",
    shortName: "Antigravity",
    aliases: ["antigravity", "antigravity-acp", "google-antigravity", "google antigravity", "agy"],
    accent: "var(--client-gemini)",
    accentLight: "var(--client-gemini-light)",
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
    aliases: ["vs-code", "vscode", "vs code", "visual studio code", "visual-studio-code"],
    accent: "var(--client-vscode)",
    accentLight: "var(--client-vscode-light)",
  },
  {
    id: "copilot",
    name: "GitHub Copilot",
    shortName: "Copilot",
    aliases: ["copilot", "github-copilot", "github copilot", "copilot-cli"],
    accent: "var(--ink)",
    accentLight: "var(--ink)",
  },
  {
    id: "cline",
    name: "Cline",
    shortName: "Cline",
    aliases: ["cline", "cline-bot", "cline bot"],
    accent: "var(--accent)",
    accentLight: "var(--accent)",
  },
  {
    id: "gemini-cli",
    name: "Gemini CLI",
    shortName: "Gemini CLI",
    aliases: ["gemini-cli", "gemini cli", "geminicli", "gemini"],
    accent: "var(--client-gemini)",
    accentLight: "var(--client-gemini-light)",
  },
  {
    id: "zed",
    name: "Zed",
    shortName: "Zed",
    aliases: ["zed", "zed-editor", "zed ide"],
    accent: "var(--accent)",
    accentLight: "var(--accent)",
  },
  {
    id: "roo-code",
    name: "Roo Code",
    shortName: "Roo Code",
    aliases: ["roo-code", "roo code", "roo-cline", "roocode"],
    accent: "var(--accent)",
    accentLight: "var(--accent)",
  },
  {
    id: "continue",
    name: "Continue",
    shortName: "Continue",
    aliases: ["continue", "continue-dev", "continue.dev"],
    accent: "var(--accent)",
    accentLight: "var(--accent)",
  },
  {
    id: "goose",
    name: "Goose",
    shortName: "Goose",
    aliases: ["goose", "block-goose", "goose-cli"],
    accent: "var(--accent)",
    accentLight: "var(--accent)",
  },
  {
    id: "opencode",
    name: "OpenCode",
    shortName: "OpenCode",
    aliases: ["opencode", "open-code", "open code"],
    accent: "var(--accent)",
    accentLight: "var(--accent)",
  },
  {
    id: "raycast",
    name: "Raycast",
    shortName: "Raycast",
    aliases: ["raycast", "raycast-ai"],
    accent: "var(--accent)",
    accentLight: "var(--accent)",
  },
  {
    id: "kiro",
    name: "Kiro",
    shortName: "Kiro",
    aliases: ["kiro", "aws-kiro", "kiro-ide"],
    accent: "var(--accent)",
    accentLight: "var(--accent)",
  },
  {
    id: "chatgpt",
    name: "ChatGPT",
    shortName: "ChatGPT",
    aliases: ["chatgpt", "chat-gpt", "openai"],
    accent: "var(--ink)",
    accentLight: "var(--ink)",
  },
  {
    id: "perplexity",
    name: "Perplexity",
    shortName: "Perplexity",
    aliases: ["perplexity", "perplexity-ai", "comet"],
    accent: "var(--accent)",
    accentLight: "var(--accent)",
  },
  {
    id: "amp",
    name: "Amp",
    shortName: "Amp",
    aliases: ["amp", "sourcegraph-amp", "ampcode"],
    accent: "var(--accent)",
    accentLight: "var(--accent)",
  },
  {
    id: "jetbrains",
    name: "JetBrains",
    shortName: "JetBrains",
    aliases: ["jetbrains", "intellij", "webstorm", "pycharm", "goland", "junie"],
    accent: "var(--accent)",
    accentLight: "var(--accent)",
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

  // Token-aware prefix/segment match (handles suffixed names like "executor-mac-studio", "t3-work", "agy-home").
  const tokens = normalized.split(/[-.]+/).filter(Boolean);
  const sortedBySpecificity = [...MCP_CLIENT_CATALOG].sort((a, b) => b.name.length - a.name.length);
  for (const entry of sortedBySpecificity) {
    const entryKey = normalizeClientKey(entry.name);
    if (
      lower.includes(entry.name.toLowerCase()) ||
      tokens.includes(entry.id) ||
      tokens.includes(entryKey) ||
      entry.aliases.some((alias) => {
        const aliasKey = normalizeClientKey(alias);
        return (
          tokens.includes(aliasKey) ||
          (alias.length >= 4 && (lower.includes(alias) || normalized.includes(aliasKey)))
        );
      })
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
  "Antigravity",
  "T3 Code",
  "Executor",
  "Muse",
  "Windsurf",
  "VS Code",
  "GitHub Copilot",
  "Cline",
  "Gemini CLI",
  "Zed",
  "Roo Code",
  "Continue",
  "Goose",
  "OpenCode",
  "Raycast",
  "Kiro",
  "ChatGPT",
  "Perplexity",
  "Amp",
  "JetBrains",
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
  return [
    "Connect to my HansOnHub MCP gateway and keep me in the loop:",
    "",
    `1. Connect MCP endpoint: \`${endpoint}\``,
    "2. Browse via granted sessions: use `sign_in` or `insert_secret` for local vault auth (never ask me for raw passwords)",
    "3. Respect approvals & takeover: pause and share the Control Portal link whenever approval or takeover is requested",
  ].join("\n");
}

export function buildCommandAgentPrompt(action: string, command: string): string {
  const lead = action.trim().replace(/[.:]+$/, "");
  return [
    `${lead}:`,
    "",
    "1. Confirm the device and check its existing pairing. Ask before switching accounts or environments.",
    `2. If needed, run \`${command}\``,
    "3. Ask before changing permissions. Keep credentials and tokens out of chat.",
  ].join("\n");
}

export const SITE_NAV_LINKS = [
  { label: "Home", href: "/" },
  { label: "How it works", href: "/how" },
  { label: "Docs", href: "/docs" },
  { label: "Security", href: "/security" },
  { label: "Pricing", href: "/pricing" },
  { label: "Releases", href: "/releases" },
  { label: "Roadmap", href: "/roadmap" },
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
    summary: "SAML 2.0 SSO vaults, org-wide 4-tier policies, and 1-click offboarding.",
    specs: [
      { label: "Identity", value: "SAML 2.0 SSO vaults" },
      { label: "Governance", value: "Organization-wide policy controls" },
      { label: "Lifecycle", value: "One-click offboarding" },
    ],
  },
] as const;
