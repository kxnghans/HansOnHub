/*
 * Canonical shared catalog for HansOnHub Control Portal:
 * launch commands, universal MCP setup, plan tiers, BYO tunnels, and preview samples.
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
    glyph: "G",
    defaultMode: "approve" as const,
    note: "Signed-in repo access, writes wait for tap",
  },
  {
    origin: "https://linear.app",
    host: "linear.app",
    glyph: "L",
    defaultMode: "allow" as const,
    note: "Read issues and update sprint status",
  },
  {
    origin: "https://mail.google.com",
    host: "mail.google.com",
    glyph: "M",
    defaultMode: "deny" as const,
    note: "Blocked until you explicitly enable access",
  },
] as const;

export const BYO_TUNNELS = [
  { id: "tailscale", name: "Tailscale", cmd: "hansonhub up --tunnel tailscale" },
  { id: "cloudflared", name: "Cloudflare Tunnel", cmd: "hansonhub up --tunnel cloudflared" },
  { id: "ngrok", name: "ngrok", cmd: "hansonhub up --tunnel ngrok" },
  { id: "custom", name: "Custom Public URL", cmd: "hansonhub up --public-url https://mcp.example.com" },
] as const;

export const RELAY_HIGHLIGHTS = [
  "Up to 10 paired machines and 20 browser profiles",
  "240 req/min fair-use hosted relay budget",
  "Mobile 1-tap write approvals and password vault autofill",
  "30-day hosted metadata audit history",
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

export const PLAN_COMPARISON_ROWS: ReadonlyArray<readonly [string, string, string]> = [
  ["Where Chrome runs", "Your machine (local)", "Your machines (local)"],
  ["Local daemon & 7 MCP tools", "Uncapped", "Uncapped"],
  ["BYO tunnels (tailscale, cloudflared, ngrok)", "Uncapped", "Uncapped"],
  ["5-level deny-wins policy cascade", "Included", "Included"],
  ["Hosted relay machines & profiles", "1 machine, 2 profiles", "Up to 10 nodes, 20 profiles"],
  ["Monthly hosted relay budget", "1,000 calls/mo", "Fair-use quota"],
  ["Rate limit & concurrency", "60 req/min, 4 concurrent", "240 req/min, 8 concurrent"],
  ["Mobile 1-tap approvals & vault autofill", "Starter remote", "Full mobile + autofill"],
  ["Control-plane audit history", "Local SQLite", "Local + 30-day hosted"],
];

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

export const EXIT_SURVEY_OPTIONS = [
  {
    key: "budget",
    label: "It doesn't fit my budget right now",
    saveTitle: "Switch back to Free Starter instead?",
    saveBody: "Your local daemon, 7 MCP tools, and BYO tunnels stay free forever. You keep 1,000 hosted relay calls per month.",
    saveKind: "downgrade" as const,
  },
  {
    key: "break",
    label: "I'm taking a break or have low usage",
    saveTitle: "Pause HansOn Relay for 1 month?",
    saveBody: "Pause billing for 30 days with zero charges. Your paired nodes and policy cascade stay ready and resume automatically.",
    saveKind: "pause" as const,
  },
  {
    key: "local_byo",
    label: "Using local mode or a BYO tunnel instead",
    saveTitle: "Keep your relay warm with a 1-month pause?",
    saveBody: "If you travel or switch machines later, pausing keeps your remote configuration ready without charging this month.",
    saveKind: "pause" as const,
  },
  {
    key: "missing_feature",
    label: "Missing a feature or hit a bug",
    saveTitle: "Pause while we fix it?",
    saveBody: "We log your feedback category and you can pause billing for 30 days so you aren't paying while waiting on a fix.",
    saveKind: "pause" as const,
  },
] as const;
