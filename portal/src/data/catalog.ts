/*
 * Canonical shared catalog for HansOnHub Control Portal:
 * launch commands, universal MCP setup, plan tiers, Custom tunnels, and preview samples.
 */

export const LAUNCH_COMMAND = "hansonhub login; hansonhub up";
export const LAUNCH_COMMAND_LABEL = "Copy HansOnHub launch command";
export const QUICK_START_COMMAND = "npx @hansonhub/cli@beta up";

export const COMPATIBLE_MCP_CLIENTS = [
  "Claude",
  "Cursor",
  "Codex",
  "Antigravity",
  "Executor",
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
  return `Connect to my HansOnHub browser MCP gateway at ${endpoint}. Use navigate and read_page to inspect granted sites before calling interact, and pause whenever approval is required.`;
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

export const RELAY_MAX=10;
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
  },
  {
    tierKey: "team" as const,
    name: "HansOn Teams",
    price: "$25/seat/mo",
    badge: "Waitlist",
    summary: "SAML 2.0 SSO vaults, org-wide 5-level policies, and 1-click offboarding.",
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
