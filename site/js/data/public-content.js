/*
 * Structured content, commands, interactive scenarios, recipes, security specs,
 * pricing deltas, release highlights, and roadmap phases for public HansOnHub views.
 * All copy avoids em/en dashes and preserves verified CLI commands, MCP tool names,
 * and reconciled Capped Free Relay + HansOn Relay limits.
 */

export const RELAY_BASE_URL = "https://relay.hansonhub.dev";
export const RELAY_MCP_URL = `${RELAY_BASE_URL}/mcp`;
export const GITHUB_REPO_URL = "https://github.com/kxnghans/HansOnHub";
export const GITHUB_RELEASES_URL = `${GITHUB_REPO_URL}/releases`;

/* Canonical CLI commands and client configuration snippets referenced across Home and Docs. */
export const COMMANDS = Object.freeze({
  agentPrompt:
    "Run npx @hansonhub/cli init --auto (or from source: git clone https://github.com/kxnghans/HansOnHub.git && cd HansOnHub && bun install && bun run cli -- init --auto). Verify local health with hansonhub doctor --fix, print the Guest Console link, and show me the exact MCP server config for my assistant.",
  npxUp: "npx @hansonhub/cli up",
  npxInit: "npx @hansonhub/cli init --auto",
  setup:
    "git clone https://github.com/kxnghans/HansOnHub.git && cd HansOnHub && bun install && bun run cli -- up",
  buildExe: "bun run build:exe\ndist\\hansonhub.exe up",
  doctor: "hansonhub doctor --fix",
  cliLogin: "hansonhub login",
  universalMcpUrl: RELAY_MCP_URL,
  cloudStatus: "hansonhub cloud status",
  pairCli: 'hansonhub pair --node-id my-workstation --name "My Workstation"',
  byoTunnels: [
    "hansonhub up --tunnel tailscale",
    "hansonhub up --tunnel cloudflared",
    "hansonhub up --tunnel ngrok",
    "hansonhub up --public-url https://mcp.example.com",
  ].join("\n"),
  http: JSON.stringify(
    {
      mcpServers: {
        hansonhub: {
          type: "http",
          url: "http://127.0.0.1:4321/mcp",
          headers: {
            Authorization: "Bearer <YOUR_HANSONHUB_TOKEN>",
          },
        },
      },
    },
    null,
    2
  ),
  stdio: JSON.stringify(
    {
      mcpServers: {
        hansonhub: {
          command: "hansonhub",
          args: ["mcp", "--client", "<YOUR_CLIENT_ID>"],
        },
      },
    },
    null,
    2
  ),
});

/* Order of scenarios shown along the top of the Optical Gate Signal Scene. */
export const SCENARIO_ORDER = Object.freeze(["approve", "read", "block", "recover"]);

/* Interactive scenarios demonstrating the local optical policy gate on #home. */
export const SCENARIOS = Object.freeze({
  approve: Object.freeze({
    key: "approve",
    label: "Review a write",
    icon: "lock",
    state: "Approval required",
    tone: "warn",
    gateState: "hold",
    prompt: "Confirm export",
    fullPrompt: "Confirm the export in the vendor portal.",
    origin: "https://vendor.example",
    host: "vendor.example",
    tool: "interact",
    result: "Waiting for approval",
    time: "",
    detail: "This write is paused at localhost.",
    response: {
      code: "APPROVAL_REQUIRED",
      approvalId: "apr_example_01",
      origin: "https://vendor.example",
      action: "click",
      target: "Confirm export",
    },
    approvedOutcome: Object.freeze({
      state: "Approved once",
      tone: "good",
      gateState: "open",
      result: "Export confirmed",
      time: "10:43 AM",
      detail: "Single-use approval consumed. Export confirmed on vendor.example; gate closed again.",
      response: {
        status: "ok",
        approvalId: "apr_example_01",
        origin: "https://vendor.example",
        result: "Export confirmed (10:43 AM)",
      },
    }),
    deniedOutcome: Object.freeze({
      state: "Blocked by user",
      tone: "danger",
      gateState: "blocked",
      result: "Blocked by user",
      time: "",
      detail: "Write denied at the optical gate. No click was dispatched to vendor.example.",
      response: {
        code: "APPROVAL_DENIED",
        approvalId: "apr_example_01",
        origin: "https://vendor.example",
      },
    }),
  }),
  read: Object.freeze({
    key: "read",
    label: "Approved read",
    icon: "checkCircle",
    state: "Read allowed",
    tone: "good",
    gateState: "open",
    prompt: "Check if the vendor export is ready.",
    fullPrompt: "Check if the vendor export is ready.",
    origin: "https://vendor.example",
    host: "vendor.example",
    tool: "read_page",
    result: "Export ready",
    time: "10:42 AM",
    detail: "Origin matched the allowlist. Bounded page text returned from your Vendor Portal profile.",
    response: {
      url: "https://vendor.example/exports",
      status: "ok",
      text: "Export ready (10:42 AM)",
    },
  }),
  block: Object.freeze({
    key: "block",
    label: "Blocked site",
    icon: "shield",
    state: "Origin blocked",
    tone: "danger",
    gateState: "blocked",
    prompt: "Open the linked billing console.",
    fullPrompt: "Open the linked billing console.",
    origin: "https://billing.example",
    host: "billing.example",
    tool: "navigate",
    result: "Billing console blocked",
    time: "",
    detail: "This client is granted https://vendor.example only. Unlisted origins stop at the gate.",
    response: {
      code: "ORIGIN_NOT_ALLOWED",
      origin: "https://billing.example",
    },
  }),
  recover: Object.freeze({
    key: "recover",
    label: "Expired sign-in",
    icon: "refresh",
    state: "Sign-in needed",
    tone: "warn",
    gateState: "handoff",
    prompt: "Check whether the vendor session is still signed in.",
    fullPrompt: "Check whether the vendor session is still signed in.",
    origin: "https://vendor.example",
    host: "vendor.example",
    tool: "session_status",
    result: "Sign in again",
    time: "",
    detail: "Session expired. Control returns to your local browser profile so you sign in directly.",
    response: {
      status: "needs_reauth",
      profileId: "vendor-portal",
    },
  }),
});

/* Five-station lit signal pipeline powering the #how workbench (concise <=12-word rules). */
export const REQUEST_TRACE_STEPS = Object.freeze([
  {
    key: "request",
    index: "1",
    label: "Client",
    actor: "MCP client",
    icon: "terminal",
    badge: "Bearer or OAuth 2.1",
    tone: "",
    rule: "Validates per-client SHA-256 token hash over local HTTP, stdio, or relay.",
    sample: 'interact({ profileId: "vendor-portal", target: "Confirm export" })',
  },
  {
    key: "policy",
    index: "2",
    label: "Policy Gate",
    actor: "Loopback daemon",
    icon: "shield",
    badge: "Exact origin + approval",
    tone: "warn",
    rule: "Matches exact scheme, host, and port; pauses writes for 1-click approval.",
    sample: 'allowlist("https://vendor.example") -> APPROVAL_REQUIRED',
  },
  {
    key: "isolation",
    index: "3",
    label: "Tab Sandbox",
    actor: "Scoped Chromium tab",
    icon: "layers",
    badge: "Per-client tab",
    tone: "good",
    rule: "Isolates each client in its own tab; workers and downloads stay blocked.",
    sample: "tab[client_claude] -> workers: blocked, downloads: blocked",
  },
  {
    key: "action",
    index: "4",
    label: "Browser",
    actor: "Local Chromium profile",
    icon: "globe",
    badge: "Gentle pacing",
    tone: "good",
    rule: "Runs scoped action with anti-ban pacing; zero raw CDP or cookie access.",
    sample: 'click("Confirm export") -> HTTP 200 on vendor.example',
  },
  {
    key: "response",
    index: "5",
    label: "Audit",
    actor: "Bounded return + SQLite",
    icon: "activity",
    badge: "Cookies stay local",
    tone: "good",
    rule: "Returns bounded text only; SQLite logs decisions with zero cookies or bodies.",
    sample: '{ "status": "ok", "text": "Export confirmed (10:43 AM)" }',
  },
]);

/* Exact six MCP tools exposed by the HansOnHub local daemon (concise <=7-word captions). */
export const MCP_TOOLS = Object.freeze([
  {
    name: "list_profiles",
    scope: "Session",
    filterKey: "session",
    icon: "layers",
    tone: "",
    summary: "List granted local Chromium profiles.",
  },
  {
    name: "session_status",
    scope: "Session",
    filterKey: "session",
    icon: "activity",
    tone: "",
    summary: "Check sign-in health or needs_reauth.",
  },
  {
    name: "navigate",
    scope: "Read",
    filterKey: "read",
    icon: "globe",
    tone: "good",
    summary: "Open a granted canonical origin.",
  },
  {
    name: "read_page",
    scope: "Read",
    filterKey: "read",
    icon: "code",
    tone: "good",
    summary: "Extract bounded text and accessibility tree.",
  },
  {
    name: "screenshot",
    scope: "Read",
    filterKey: "read",
    icon: "eye",
    tone: "good",
    summary: "Capture an approved page viewport.",
  },
  {
    name: "interact",
    scope: "Write-gated",
    filterKey: "write",
    icon: "lock",
    tone: "warn",
    summary: "Run click or pause for approval.",
  },
]);

/* Install options inside Step 1 of #docs with explicit current availability. */
export const INSTALL_METHODS = Object.freeze({
  npm: Object.freeze({
    key: "npm",
    label: "npx / npm",
    badge: "Live on npm",
    tone: "good",
    note: "Single-command launch via @hansonhub/cli. Requires Bun >=1.2.0 and Chromium, Chrome, or Edge.",
    commandLabel: "Run with npx",
    command: COMMANDS.npxUp,
    wrap: false,
  }),
  source: Object.freeze({
    key: "source",
    label: "From source",
    badge: "Available now",
    tone: "good",
    note: "Clone and run directly with Bun and a local Chromium or Chrome install.",
    commandLabel: "Clone, install, and start daemon",
    command: COMMANDS.setup,
    wrap: true,
  }),
  exe: Object.freeze({
    key: "exe",
    label: "Windows exe",
    badge: "Verified locally",
    tone: "good",
    note: "Compile a standalone dist/hansonhub.exe binary, or put hansonhub on PATH.",
    commandLabel: "Build and run Windows binary",
    command: COMMANDS.buildExe,
    wrap: false,
  }),
});

/* Interactive recipe catalog for the Prompt -> Gate -> Outcome showcase on #recipes. */
export const RECIPES = Object.freeze([
  {
    key: "vendor-export",
    title: "Check a vendor export",
    shortPolicy: "Read only",
    tone: "good",
    icon: "checkCircle",
    origin: "https://vendor.example",
    tools: "navigate, read_page",
    policyMode: "Exact origin read grant",
    gateRule: "Origin matched allowlist; write tools denied",
    prompt: "Check if today's vendor export is ready and report the timestamp.",
    outcomeLabel: "Read allowed",
    outcomeTitle: "Export ready (10:42 AM)",
    outcomeDetail: "Returns bounded status text from vendor.example without touching write controls.",
    payload: {
      origin: "https://vendor.example",
      tool: "read_page",
      status: "ok",
      text: "Export ready (10:42 AM)",
    },
    isReadOnly: true,
    nextRoute: "how",
    nextLabel: "Trace a request",
  },
  {
    key: "monthly-report",
    title: "Read a monthly report total",
    shortPolicy: "Read only",
    tone: "good",
    icon: "eye",
    origin: "https://reports.example",
    tools: "read_page, screenshot",
    policyMode: "Exact origin read grant",
    gateRule: "Read + viewport screenshot allowed on origin",
    prompt: "Summarize the Q1 invoice total from the monthly dashboard.",
    outcomeLabel: "Read allowed",
    outcomeTitle: "Summary extracted from approved tab",
    outcomeDetail: "Combines bounded DOM text with a viewport capture for accurate chart totals.",
    payload: {
      origin: "https://reports.example",
      tool: "screenshot",
      status: "ok",
      viewport: "1280x720",
    },
    isReadOnly: true,
    nextRoute: "docs",
    nextLabel: "Quick start",
  },
  {
    key: "confirm-export",
    title: "Confirm an export",
    shortPolicy: "Approval for writes",
    tone: "warn",
    icon: "lock",
    origin: "https://vendor.example",
    tools: "interact",
    policyMode: "Single-use write approval",
    gateRule: "Click paused at 127.0.0.1 for 1-click sign-off",
    prompt: "Click Confirm export once the batch shows ready.",
    outcomeLabel: "Approval required",
    outcomeTitle: "Waiting for 1-click decision",
    outcomeDetail: "Approve once in the local Guest Console or Control Portal to release this exact click.",
    payload: {
      code: "APPROVAL_REQUIRED",
      approvalId: "apr_example_01",
      origin: "https://vendor.example",
      target: "Confirm export",
    },
    isReadOnly: false,
    nextRoute: "home",
    nextLabel: "Try live write gate",
    nextScenario: "approve",
  },
  {
    key: "spa-companion",
    title: "Allow a read-only SPA data API",
    shortPolicy: "Companion read",
    tone: "good",
    icon: "shield",
    origin: "https://api.vendor.example",
    tools: "read_page",
    policyMode: "1-click companion read grant",
    gateRule: "Companion origin allowed for GET; writes denied",
    prompt: "Load the dashboard that fetches JSON from api.vendor.example.",
    outcomeLabel: "Companion read allowed",
    outcomeTitle: "Dashboard hydrated, writes stay blocked",
    outcomeDetail: "Unlisted API origins block first, then unlock with a 1-click read-only grant.",
    payload: {
      origin: "https://api.vendor.example",
      read_allowed: true,
      interact_mode: "deny",
    },
    isReadOnly: true,
    nextRoute: "security",
    nextLabel: "Security rules",
  },
]);

/* Interactive boundary mode specs for #security visualizer. */
export const SECURITY_BOUNDARY_MODES = Object.freeze({
  guest: Object.freeze({
    key: "guest",
    label: "Guest (100% Offline)",
    badge: "0 outbound calls",
    tone: "good",
    pipeLabel: "127.0.0.1 loopback only",
    pipeMetric: "0 bytes leave machine",
    localItems: [
      { label: "Chrome profiles", detail: "HANSONHUB_HOME/profiles/" },
      { label: "HttpOnly cookies", detail: "Sealed in OS browser profile" },
      { label: "SQLite policy + audit", detail: "SHA-256 hashes, zero bodies" },
    ],
    transitTitle: "Remote relay and cloud plane",
    transitStatus: "Off in Guest mode",
    transitItems: [
      { label: "Cloudflare Workers relay", value: "Disconnected" },
      { label: "Hosted metadata plane", value: "0 outbound calls" },
      { label: "Write approvals", value: "Local Guest Console" },
    ],
  }),
  relay: Object.freeze({
    key: "relay",
    label: "Paired Relay (Zero-Retention)",
    badge: "0 bytes stored",
    tone: "good",
    pipeLabel: "Zero-retention Workers pipe",
    pipeMetric: "Cache-Control: no-store",
    localItems: [
      { label: "Chrome profiles", detail: "HANSONHUB_HOME/profiles/" },
      { label: "HttpOnly cookies", detail: "Never traverse the relay" },
      { label: "SQLite policy + audit", detail: "Local daemon enforces every rule" },
    ],
    transitTitle: "Opt-in relay + metadata plane",
    transitStatus: "0 bytes stored",
    transitItems: [
      { label: "Workers edge tunnel", value: "0 KV, D1, DO, or payload logs" },
      { label: "Supabase forced RLS", value: "Origins and approval metadata only" },
      { label: "Data control", value: "Export or purge any time" },
    ],
  }),
});

/* Interactive 5-threat simulator powering #security (<=10 words per cell). */
export const SECURITY_THREATS = Object.freeze([
  {
    key: "cookie-theft",
    label: "Cookie theft",
    icon: "key",
    tone: "danger",
    verdictBadge: "Blocked",
    attempt: "Agent requests raw cookies or CDP socket",
    gateCheck: "6 MCP tools only; raw CDP unexposed",
    verdict: "Cookies stay sealed in local browser profile",
    code: "CDP_UNEXPOSED",
  },
  {
    key: "wrong-origin",
    label: "Wrong origin",
    icon: "shield",
    tone: "danger",
    verdictBadge: "Blocked",
    attempt: 'navigate("https://billing.example")',
    gateCheck: "Exact scheme, host, port allowlist check",
    verdict: "Stopped before request leaves isolated tab",
    code: "ORIGIN_NOT_ALLOWED",
  },
  {
    key: "spa-redirect",
    label: "SPA redirect",
    icon: "globe",
    tone: "good",
    verdictBadge: "Companion read",
    attempt: "Dashboard fetches JSON from api.vendor.example",
    gateCheck: "Unlisted companion origins block by default",
    verdict: "1-click read grant; MCP writes stay denied",
    code: 'interact_mode: "deny"',
  },
  {
    key: "silent-write",
    label: "Silent write",
    icon: "lock",
    tone: "warn",
    verdictBadge: "Paused",
    attempt: 'interact("Confirm export")',
    gateCheck: "Single-use approval bound to exact target",
    verdict: "Execution pauses until 1-click user approval",
    code: "APPROVAL_REQUIRED",
  },
  {
    key: "relay-snooping",
    label: "Relay snooping",
    icon: "server",
    tone: "good",
    verdictBadge: "Zero retention",
    attempt: "Inspect remote traffic on relay.hansonhub.dev",
    gateCheck: "SHA-256 node auth; zero KV/D1/DO writes",
    verdict: "0 bytes stored; Cache-Control: no-store",
    code: "NO_STORE_TRANSIT",
  },
]);

/* Tabbed technical specs inside the single #security spec drawer. */
export const SECURITY_SPECS = Object.freeze({
  sqlite: Object.freeze({
    key: "sqlite",
    label: "SQLite",
    rows: [
      ["Local database", "Profiles, SHA-256 client token hashes, origin grants, single-use approvals, and local settings."],
      ["Audit log", "Timestamp, IDs, canonical origin, action, decision, and reason code. Zero cookies, full URLs, or bodies."],
      ["Tab sandbox", "Dedicated Chromium tab per client. Workers and downloads stay blocked; zero raw CDP access."],
    ],
  }),
  headers: Object.freeze({
    key: "headers",
    label: "Headers",
    rows: [
      ["Response headers", "Cache-Control: no-store, X-Content-Type-Options: nosniff, and X-Frame-Options: DENY."],
      ["Node auth", "Outbound tunnels verify X-HansonHub-Relay-Secret by SHA-256 hash against Supabase node records."],
      ["Relay quotas", "Free Relay: 1 active node, 1-2 profiles, 1,000 calls/mo, 2 MiB, 30s timeout. HansOn Relay: multi-node, 240 req/min, 16 MiB."],
    ],
  }),
  csp: Object.freeze({
    key: "csp",
    label: "CSP",
    rows: [
      ["Guest Console bind", "Listens strictly on 127.0.0.1 and validates Host and Origin headers on every request."],
      ["Content Security Policy", "Serves same-origin assets under strict 'self' CSP with zero inline scripts or styles."],
      ["Session cookie", "Authenticates local console sessions with a per-daemon HttpOnly SameSite=Strict cookie."],
    ],
  }),
});

/* Compact decision matrix preserved for external compatibility. */
export const SECURITY_MATRIX = Object.freeze([
  {
    surface: "Exact canonical origins",
    rule: "Allowlist matches scheme, host, and port across loads, redirects, frames, popups, and WebSockets.",
    enforcement: "Local daemon",
    audit: "Origin + decision",
  },
  {
    surface: "SPA companion origins",
    rule: "Denied by default. Bounded blocked notices support 1-click read-only grants while keeping MCP writes blocked.",
    enforcement: "Local daemon + Console",
    audit: "Origin + hit count",
  },
  {
    surface: "Write interactions",
    rule: "Single-use approval binds to client, profile, origin, action, and target for one matching retry before expiry.",
    enforcement: "Local or Control Portal",
    audit: "Approval ID + outcome",
  },
  {
    surface: "Agent tab boundaries",
    rule: "Dedicated tab per client. Workers and downloads stay blocked; agents never get raw CDP or admin access.",
    enforcement: "Chromium session",
    audit: "Reason code only",
  },
  {
    surface: "Opt-in relay quotas",
    rule: "Capped Free Relay: 1 node, 1-2 profiles, 1,000 calls/mo, 2 MiB, 30s timeout. HansOn Relay: multi-node, 240 req/min, 16 MiB.",
    enforcement: "Workers edge + daemon",
    audit: "Zero payload storage",
  },
]);

/* Visual metric delta bars powering the 2-column architectural split on #pricing. */
export const PRICING_DELTAS = Object.freeze([
  {
    metric: "Active relay nodes & profiles",
    freeValue: "1 node · 1-2 profiles",
    freeFill: "q1",
    proValue: "Multi-node · Unlimited",
    proFill: "q4",
  },
  {
    metric: "Monthly relay calls",
    freeValue: "1,000 calls/mo",
    freeFill: "q1",
    proValue: "High-throughput",
    proFill: "q4",
  },
  {
    metric: "Payload & timeout",
    freeValue: "2 MiB · 30s",
    freeFill: "q1",
    proValue: "16 MiB · Extended",
    proFill: "q4",
  },
  {
    metric: "Local & 1-command BYO tunnels",
    freeValue: "Unlimited",
    freeFill: "q4",
    proValue: "Unlimited + Managed",
    proFill: "q4",
  },
]);

/* Full Free vs HansOn Relay comparison rows inside the collapsible spec drawer on #pricing. */
export const PRICING_ROWS = Object.freeze([
  ["Local daemon & 6 MCP tools", "Unlimited", "Unlimited"],
  ["1-command BYO tunnels (tailscale, cloudflared, ngrok, --public-url)", "Unlimited", "Unlimited"],
  ["Exact origin allowlists & SPA companion reads", "Included", "Included"],
  ["Hosted relay nodes", "1 active node", "Multi-node managed relay"],
  ["Synced browser profiles", "1-2 profiles", "Unlimited profiles"],
  ["Monthly hosted relay budget", "1,000 calls/mo", "High-throughput (240 req/min)"],
  ["Control-plane payload & timeout", "2 MiB · 30s timeout", "16 MiB · Extended"],
  ["Write approvals", "Local + Capped remote", "Local + multi-node remote"],
  ["Control-plane audit history", "Local SQLite audit log", "Local + 30-day hosted history"],
]);

/* Compact planned waitlist tiers for #pricing. */
export const PLANNED_TIERS = Object.freeze([
  {
    name: "Always-On Cloud",
    price: "$29/mo",
    badge: "Waitlist",
    tone: "warn",
    shortSpec: "24/7 headed Chromium + static ISP IP",
    summary: "24/7 hosted headed Chromium with 1 dedicated static ISP IP and automated session health alerts.",
    waitlistLabel: "Join waitlist",
    waitlistHref:
      "mailto:support@hansonhub.dev?subject=HansOnHub%20Always-On%20Cloud%20Waitlist&body=Hi%20HansOnHub%2C%0A%0APlease%20add%20me%20to%20the%20Always-On%20Cloud%20(%2429%2Fmo)%20waitlist.%0A%0APrimary%20workflow%3A%20",
  },
  {
    name: "Teams",
    price: "$25/seat/mo",
    badge: "Waitlist",
    tone: "",
    shortSpec: "SSO vaults + org policies + 1-click offboard",
    summary: "SSO, per-employee isolated browser vaults, organization-wide origin policies, and 1-click offboarding.",
    waitlistLabel: "Join waitlist",
    waitlistHref:
      "mailto:support@hansonhub.dev?subject=HansOnHub%20Team%20Governance%20Waitlist&body=Hi%20HansOnHub%2C%0A%0APlease%20add%20our%20team%20to%20the%20Team%20Governance%20(%2425%2Fseat%2Fmo)%20waitlist.%0A%0ATeam%20size%20%26%20use%20case%3A%20",
  },
]);

/* Visual release entries for #releases. */
export const RELEASES = Object.freeze([
  {
    version: "v0.1.0",
    status: "Current release",
    platforms: [
      { label: "Win", detail: "Verified locally + CI", tone: "good" },
      { label: "macOS", detail: "CI-verified", tone: "good" },
      { label: "Linux", detail: "CI-verified + E2E", tone: "good" },
    ],
    highlights: [
      {
        label: "npm CLI",
        icon: "terminal",
        summary: "Launch via npx @hansonhub/cli up or standalone binaries on hansonhub.dev.",
      },
      {
        label: "OAuth 2.1 MCP",
        icon: "key",
        summary: "Connect relay.hansonhub.dev/mcp with 1-command hansonhub login and remote grants.",
      },
      {
        label: "Origin Guard",
        icon: "shield",
        summary: "Enforce exact origins, 1-click SPA companion reads, and gentle anti-ban pacing.",
      },
    ],
  },
]);

/* Connected 4-phase progress track for #roadmap (concise capability chips). */
export const ROADMAP_PHASES = Object.freeze([
  {
    phase: "Phase 1",
    title: "Local core",
    status: "Live",
    tone: "good",
    active: true,
    chips: ["Detached Chromium", "6 MCP tools", "Exact allowlists", "doctor --fix"],
    linkRoute: "docs",
    linkLabel: "Quick start",
  },
  {
    phase: "Phase 2",
    title: "HansOn Relay",
    status: "Live",
    tone: "good",
    active: true,
    chips: ["Workers tunnel", "BYO tunnels", "hansonhub login", "Remote approvals"],
    linkRoute: "console",
    linkLabel: "Control Portal",
  },
  {
    phase: "Phase 3",
    title: "Always-On Cloud",
    status: "Planned",
    tone: "warn",
    active: false,
    chips: ["24/7 Chromium", "Static ISP IP", "Reauth alerts"],
    linkRoute: "pricing",
    linkLabel: "Join waitlist",
  },
  {
    phase: "Phase 4",
    title: "Team Governance",
    status: "Planned",
    tone: "",
    active: false,
    chips: ["SSO vaults", "Org policies", "1-click offboard"],
    linkRoute: "pricing",
    linkLabel: "Join waitlist",
  },
]);
