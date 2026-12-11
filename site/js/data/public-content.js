/*
 * Structured content, commands, interactive scenarios, recipes, security specs,
 * pricing matrix, release record, and roadmap milestones for public HansOnHub views.
 * All copy avoids em dashes and preserves verified CLI commands, MCP tool names,
 * and reconciled beta relay limits.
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

/* Selectable five-stage request trace powering the #how workbench. */
export const REQUEST_TRACE_STEPS = Object.freeze([
  {
    key: "request",
    index: "1",
    label: "Request",
    actor: "MCP client",
    badge: "Bearer or OAuth 2.1",
    tone: "",
    summary:
      "Your assistant calls an MCP tool over local HTTP (127.0.0.1:4321/mcp), stdio, or the zero-retention relay.",
    check: "Daemon validates the per-client token hash (SHA-256) before inspecting parameters.",
    sample: 'interact({ profileId: "vendor-portal", target: "Confirm export" })',
  },
  {
    key: "policy",
    index: "2",
    label: "Policy gate",
    actor: "Loopback daemon",
    badge: "Exact origin + approval",
    tone: "warn",
    summary:
      "Every request is checked against exact scheme, host, and port allowlists for that client and profile.",
    check:
      "Unlisted origins return ORIGIN_NOT_ALLOWED. Writes marked for review pause until you approve one matching retry.",
    sample: 'allowlist("https://vendor.example") -> APPROVAL_REQUIRED',
  },
  {
    key: "isolation",
    index: "3",
    label: "Tab isolation",
    actor: "Scoped Chromium tab",
    badge: "Per-client tab",
    tone: "good",
    summary:
      "Each MCP client operates inside its own dedicated tab while sharing your signed-in local profile.",
    check:
      "Loads, redirects, frames, popups, and WebSockets obey the same origin rules. Workers and downloads stay blocked.",
    sample: "tab[client_claude] -> workers: blocked, downloads: blocked",
  },
  {
    key: "action",
    index: "4",
    label: "Browser action",
    actor: "Local Chromium profile",
    badge: "Gentle pacing",
    tone: "good",
    summary:
      "Once allowed or approved, the daemon runs the scoped read, screenshot, or click inside your workstation browser.",
    check:
      "Agents never receive raw CDP access, admin controls, or raw cookies. Gentle anti-ban pacing spaces interactions.",
    sample: 'click("Confirm export") -> HTTP 200 on vendor.example',
  },
  {
    key: "response",
    index: "5",
    label: "Response",
    actor: "Bounded return + audit",
    badge: "Cookies stay local",
    tone: "good",
    summary:
      "Only bounded text, accessibility snapshots, or status output returns to the assistant.",
    check:
      "Local SQLite logs timestamp, IDs, canonical origin, action, decision, and reason code with zero cookies or page bodies.",
    sample: '{ "status": "ok", "text": "Export confirmed (10:43 AM)" }',
  },
]);

/* Exact six MCP tools exposed by the HansOnHub local daemon. */
export const MCP_TOOLS = Object.freeze([
  {
    name: "list_profiles",
    scope: "Session",
    tone: "",
    summary: "Lists local Chromium profiles this client is allowed to use.",
  },
  {
    name: "session_status",
    scope: "Session",
    tone: "",
    summary: "Checks sign-in health and reports needs_reauth when a session expires.",
  },
  {
    name: "navigate",
    scope: "Read",
    tone: "good",
    summary: "Opens a granted canonical origin inside the client's isolated tab.",
  },
  {
    name: "read_page",
    scope: "Read",
    tone: "good",
    summary: "Returns bounded page text and an optional accessibility snapshot.",
  },
  {
    name: "screenshot",
    scope: "Read",
    tone: "good",
    summary: "Captures a viewport screenshot of an approved page.",
  },
  {
    name: "interact",
    scope: "Write-gated",
    tone: "warn",
    summary: "Runs a permitted click or input, or pauses for single-use write approval.",
  },
]);

/* Install options inside Step 1 of #docs with explicit current availability. */
export const INSTALL_METHODS = Object.freeze({
  source: Object.freeze({
    key: "source",
    label: "From source",
    badge: "Available now",
    tone: "good",
    note: "Recommended during beta. Requires Bun and a local Chromium or Chrome install.",
    commandLabel: "Clone, install, and start daemon",
    command: COMMANDS.setup,
    wrap: true,
  }),
  exe: Object.freeze({
    key: "exe",
    label: "Windows executable",
    badge: "Verified locally",
    tone: "good",
    note: "Build a standalone dist/hansonhub.exe binary, or put hansonhub on PATH.",
    commandLabel: "Build and run Windows binary",
    command: COMMANDS.buildExe,
    wrap: false,
  }),
  npm: Object.freeze({
    key: "npm",
    label: "npx / npm",
    badge: "Live on npm",
    tone: "good",
    note: "Single-command launch via npm (@hansonhub/cli). Requires Bun >=1.2.0 and Chromium, Chrome, or Edge.",
    commandLabel: "Run with npx",
    command: COMMANDS.npxUp,
    wrap: false,
  }),
});

/* Interactive recipe catalog for the split workspace on #recipes. */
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
    prompt: "Check if today's vendor export is ready and report the timestamp.",
    outcomeLabel: "Read allowed",
    outcomeTitle: "Export ready (10:42 AM)",
    outcomeDetail:
      "The client navigates to https://vendor.example/exports and returns bounded status text without touching write controls.",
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
    prompt: "Summarize the Q1 invoice total from the monthly dashboard.",
    outcomeLabel: "Read allowed",
    outcomeTitle: "Summary extracted from approved tab",
    outcomeDetail:
      "Combines bounded DOM text with a viewport screenshot so multimodal assistants verify chart totals accurately.",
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
    prompt: "Click Confirm export once the batch shows ready.",
    outcomeLabel: "Approval required",
    outcomeTitle: "Waiting for 1-click decision",
    outcomeDetail:
      "Execution pauses before clicking. Approve once in the local Guest Console or Hosted Beta Console to release this exact target.",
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
    prompt: "Load the dashboard that fetches JSON from api.vendor.example.",
    outcomeLabel: "Companion origin allowed (read)",
    outcomeTitle: "Dashboard hydrated, writes stay blocked",
    outcomeDetail:
      "Unlisted companion origins block by default and surface in your console for a 1-click read-only grant while keeping MCP writes denied.",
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

/* Compact decision matrix for #security. */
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
    enforcement: "Local or Beta Console",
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
    rule: "Free Beta Relay: 1 node, 60 req/min, 8 MiB. Pro Connect: 240 req/min, 8 concurrent Pro requests, 16 MiB.",
    enforcement: "Workers edge + daemon",
    audit: "Zero payload storage",
  },
]);

/* Free vs Pro comparison rows on #pricing (reconciled with #security). */
export const PRICING_ROWS = Object.freeze([
  ["Local and Tailscale daemon", "Unlimited", "Unlimited"],
  ["6 MCP tools and origin allowlists", "Included", "Included"],
  ["SPA companion read-only grants", "Included", "Included"],
  ["Managed relay nodes", "1 node (fair-use beta)", "Multi-node managed relay"],
  ["Relay throughput", "60 req/min", "240 req/min"],
  ["Concurrent relay requests", "Fair-use single node", "8 concurrent Pro requests"],
  ["Maximum payload size", "8 MiB", "16 MiB"],
  ["Write approvals", "Local Guest Console", "Local + remote approvals"],
  ["Control-plane audit history", "Local SQLite audit log", "Local + 30-day hosted history"],
]);

/* Quieter planned cloud tiers linked from #pricing to #roadmap. */
export const PLANNED_TIERS = Object.freeze([
  {
    name: "Always-On Cloud",
    price: "$29/mo",
    badge: "Waitlist open",
    tone: "warn",
    summary: "24/7 hosted headed Chromium with 1 dedicated static ISP IP and automated session health alerts.",
    waitlistLabel: "Join waitlist",
    waitlistHref:
      "mailto:support@hansonhub.dev?subject=HansOnHub%20Always-On%20Cloud%20Waitlist&body=Hi%20HansOnHub%2C%0A%0APlease%20add%20me%20to%20the%20Always-On%20Cloud%20(%2429%2Fmo)%20waitlist.%0A%0APrimary%20workflow%3A%20",
  },
  {
    name: "Team Governance",
    price: "$25/seat/mo",
    badge: "Waitlist open",
    tone: "",
    summary: "SSO, per-employee isolated browser vaults, organization-wide origin policies, and 1-click offboarding.",
    waitlistLabel: "Join waitlist",
    waitlistHref:
      "mailto:support@hansonhub.dev?subject=HansOnHub%20Team%20Governance%20Waitlist&body=Hi%20HansOnHub%2C%0A%0APlease%20add%20our%20team%20to%20the%20Team%20Governance%20(%2425%2Fseat%2Fmo)%20waitlist.%0A%0ATeam%20size%20%26%20use%20case%3A%20",
  },
]);

/* Chronological release entries for #releases. */
export const RELEASES = Object.freeze([
  {
    version: "v0.1.0-beta.2",
    status: "Current beta",
    verification:
      "Published on npm as @hansonhub/cli, live at hansonhub.dev and relay.hansonhub.dev, and verified across Ubuntu, macOS, and Windows CI plus real-Chromium E2E tests.",
    platforms: [
      { label: "Windows: Verified locally + CI", tone: "good" },
      { label: "macOS: CI-verified", tone: "good" },
      { label: "Linux: CI-verified + E2E", tone: "good" },
    ],
    changes: [
      "Published @hansonhub/cli on npm (npx @hansonhub/cli up) with cross-platform Node-to-Bun launcher, standalone binaries, and hansonhub.dev / relay.hansonhub.dev custom domains.",
      "Universal per-user MCP OAuth 2.1 + PKCE endpoint (https://relay.hansonhub.dev/mcp), 1-command hansonhub login pairing, and bidirectional remote origin grants.",
      "Exact canonical origin enforcement across loads, redirects, frames, popups, WebSockets, workers, and downloads, plus 1-click SPA companion read grants and gentle anti-ban pacing.",
    ],
  },
]);

/* Vertical milestone phases for #roadmap. */
export const ROADMAP_PHASES = Object.freeze([
  {
    phase: "Phase 1",
    title: "Local core and onboarding",
    status: "Live",
    tone: "good",
    outcome:
      "Detached Chromium profiles, 6 MCP tools, exact origin allowlists, gentle anti-ban pacing, and hansonhub doctor --fix.",
    linkRoute: "docs",
    linkLabel: "Quick start",
  },
  {
    phase: "Phase 2",
    title: "Zero-retention relay and Beta Console",
    status: "Beta",
    tone: "good",
    outcome:
      "Cloudflare Workers zero-retention tunnel, Supabase forced-RLS metadata plane, hansonhub login pairing, and remote write approvals.",
    linkRoute: "console",
    linkLabel: "Open Beta Console",
  },
  {
    phase: "Phase 3",
    title: "Always-On Cloud",
    status: "Planned",
    tone: "warn",
    outcome:
      "Hosted 24/7 headed Chromium with 1 dedicated static ISP IP and automated session reauth alerts. Join the waitlist on Pricing.",
    linkRoute: "pricing",
    linkLabel: "Compare plans",
  },
  {
    phase: "Phase 4",
    title: "Team Governance",
    status: "Planned",
    tone: "",
    outcome:
      "SSO, per-employee browser vaults, organization-wide origin policies, and 1-click employee offboarding.",
    linkRoute: "pricing",
    linkLabel: "Compare plans",
  },
]);
