/*
 * Pre-indexed catalog, blank-state category-diverse recommendations,
 * weighted search scorer, and snippet extractor for HansOnHub site search.
 */

export const SEARCH_CATEGORIES = Object.freeze([
  "Pages",
  "MCP Tools",
  "Recipes & Guides",
  "Quick Actions",
]);

/* Raw site catalog spanning pages, MCP tools/CLI, recipes/guides, and instant actions. */
const RAW_CATALOG = [
  /* Pages */
  {
    id: "page-home",
    category: "Pages",
    title: "Home",
    subtitle: "Interactive optical gate and live access proof",
    description:
      "Self-hosted browser bridge for your personal AI stack with exact origin allowlists and per-write approvals.",
    keywords: ["overview", "signal", "demo", "bridge", "local", "browser", "start"],
    route: "home",
    icon: "compass",
    badge: "Page",
    recommended: true,
  },
  {
    id: "page-how",
    category: "Pages",
    title: "How it works",
    subtitle: "Request path, policy gate, and MCP architecture",
    description:
      "Trace how MCP clients route through the loopback gateway or zero-retention relay to a scoped Chromium tab.",
    keywords: ["architecture", "flow", "gateway", "loopback", "policy", "trace"],
    route: "how",
    icon: "layers",
    badge: "Page",
    recommended: true,
  },
  {
    id: "page-docs",
    category: "Pages",
    title: "Quick start",
    subtitle: "Install, pair, and connect Claude, Cursor, Codex, or Executor",
    description:
      "Run hansonhub up or hansonhub login, verify health with doctor --fix, and connect over HTTP, stdio, or OAuth 2.1.",
    keywords: ["docs", "install", "setup", "npx", "cli", "oauth", "http", "stdio", "config", "token"],
    route: "docs",
    section: "install",
    icon: "book",
    badge: "Page",
    recommended: true,
    pinnedRank: 1,
  },
  {
    id: "page-recipes",
    category: "Pages",
    title: "Recipes",
    subtitle: "Scoped read and approval-gated write workflows",
    description:
      "Practical examples for checking exports, reading monthly reports, and approving sensitive writes one click at a time.",
    keywords: ["examples", "workflows", "export", "report", "read only", "approval"],
    route: "recipes",
    icon: "sparkles",
    badge: "Page",
  },
  {
    id: "page-security",
    category: "Pages",
    title: "Security & Privacy",
    subtitle: "Local profiles, forced RLS, and zero-retention relay",
    description:
      "Cookies stay on your machine. Companion origins default to deny, and Cloudflare Workers relay stores zero payloads.",
    keywords: ["privacy", "cookies", "sqlite", "rls", "audit", "cdp", "companion", "relay"],
    route: "security",
    icon: "shield",
    badge: "Page",
    recommended: true,
  },
  {
    id: "page-pricing",
    category: "Pages",
    title: "Pricing",
    subtitle: "Free MIT Core, BYO Tunnels, and HansOn Relay",
    description:
      "Start free locally with 1-command BYO tunnels and Capped Free Relay ($0), or upgrade to HansOn Relay ($15/mo).",
    keywords: ["cost", "free", "mit", "relay", "tunnel", "cloud", "team", "plans", "quota"],
    route: "pricing",
    icon: "sliders",
    badge: "Page",
  },
  {
    id: "page-releases",
    category: "Pages",
    title: "Releases",
    subtitle: "Latest release verification record and changelog",
    description:
      "Windows real-Chromium E2E verification, standalone exe build, and macOS/Linux CI status.",
    keywords: ["changelog", "version", "windows", "macos", "linux", "exe"],
    route: "releases",
    icon: "activity",
    badge: "Page",
  },
  {
    id: "page-roadmap",
    category: "Pages",
    title: "Roadmap",
    subtitle: "Phases 1 to 4 from local core to team governance",
    description:
      "Track live local core and zero-retention relay features alongside Always-On Cloud and Team Governance.",
    keywords: ["phases", "future", "planned", "always-on", "sso", "governance"],
    route: "roadmap",
    icon: "globe",
    badge: "Page",
  },
  {
    id: "page-signin",
    category: "Pages",
    title: "Sign in",
    subtitle: "Sign in with Google or email to open your Control Portal",
    description:
      "Authenticate to manage connected browser profiles, paired nodes, AI clients, and write approvals.",
    keywords: ["signin", "login", "account", "google", "oauth", "auth"],
    route: "signin",
    icon: "logIn",
    badge: "Auth",
  },
  {
    id: "page-console",
    category: "Pages",
    title: "Control Portal",
    subtitle: "Manage sites, nodes, tunnels, AI clients, and write approvals",
    description:
      "Sign in to manage connected browser profiles, paired workstations, BYO tunnels, and single-use write approvals.",
    keywords: ["portal", "console", "nodes", "pairing", "approvals", "grants", "oauth", "tunnels"],
    route: "console",
    icon: "server",
    badge: "Portal",
    recommended: true,
  },

  /* MCP Tools & CLI Commands */
  {
    id: "tool-list-profiles",
    category: "MCP Tools",
    title: "list_profiles",
    subtitle: "MCP tool: list profiles this client can access",
    description:
      "Returns the local Chromium profiles granted to the authenticated MCP client without exposing raw cookies.",
    keywords: ["mcp", "profiles", "tool", "chromium", "list"],
    route: "how",
    icon: "cpu",
    badge: "MCP Tool",
  },
  {
    id: "tool-session-status",
    category: "MCP Tools",
    title: "session_status",
    subtitle: "MCP tool: verify sign-in and detect needs_reauth",
    description:
      "Checks whether a profile session is still signed in and reports needs_reauth when you need to log back in.",
    keywords: ["mcp", "auth", "reauth", "expired", "session", "login"],
    route: "how",
    icon: "activity",
    badge: "MCP Tool",
    recommended: true,
  },
  {
    id: "tool-navigate",
    category: "MCP Tools",
    title: "navigate",
    subtitle: "MCP tool: open an allowed canonical origin",
    description:
      "Opens a granted URL in the client's isolated tab while blocking unlisted schemes, hosts, or ports.",
    keywords: ["mcp", "url", "origin", "tab", "redirect", "allowlist"],
    route: "how",
    icon: "globe",
    badge: "MCP Tool",
  },
  {
    id: "tool-read-page",
    category: "MCP Tools",
    title: "read_page",
    subtitle: "MCP tool: bounded page text and accessibility tree",
    description:
      "Extracts bounded text and optional accessibility snapshots from an approved origin for safe agent reasoning.",
    keywords: ["mcp", "read", "snapshot", "accessibility", "extract", "text"],
    route: "how",
    icon: "code",
    badge: "MCP Tool",
    recommended: true,
  },
  {
    id: "tool-screenshot",
    category: "MCP Tools",
    title: "screenshot",
    subtitle: "MCP tool: capture an approved browser viewport",
    description:
      "Takes a screenshot of a granted origin tab so multimodal assistants can inspect charts, tables, or UI states.",
    keywords: ["mcp", "capture", "image", "visual", "viewport"],
    route: "how",
    icon: "eye",
    badge: "MCP Tool",
  },
  {
    id: "tool-interact",
    category: "MCP Tools",
    title: "interact",
    subtitle: "MCP tool: run permitted actions or request approval",
    description:
      "Executes scoped clicks or form inputs under gentle anti-ban pacing, pausing for single-use approval on writes.",
    keywords: ["mcp", "click", "write", "approval", "pacing", "form"],
    route: "how",
    icon: "lock",
    badge: "MCP Tool",
    recommended: true,
  },
  {
    id: "cli-login",
    category: "MCP Tools",
    title: "hansonhub login",
    subtitle: "CLI: 1-command browser pairing with Control Portal",
    description:
      "Pairs your workstation to HansOn Relay and the Control Portal via loopback callback.",
    keywords: ["cli", "pair", "workstation", "browser", "connect", "relay"],
    route: "docs",
    icon: "terminal",
    badge: "CLI",
  },
  {
    id: "cli-doctor",
    category: "MCP Tools",
    title: "hansonhub doctor --fix",
    subtitle: "CLI: diagnose and repair local daemon and browser setup",
    description:
      "Verifies Chromium attachment, local daemon health, keychain config, and MCP endpoints automatically.",
    keywords: ["cli", "health", "troubleshoot", "repair", "diagnostics"],
    route: "docs",
    icon: "wrench",
    badge: "CLI",
  },

  /* Recipes & Guides */
  {
    id: "guide-connect-mcp",
    category: "Recipes & Guides",
    title: "Connect an MCP client",
    subtitle: "Universal OAuth 2.1 URL, local HTTP, or stdio transport",
    description:
      "Point Executor, Claude, Cursor, or Codex to the relay /mcp endpoint or local 127.0.0.1:4321/mcp gateway.",
    keywords: ["connect", "mcp", "oauth", "pkce", "executor", "claude", "cursor", "codex", "http", "stdio"],
    route: "docs",
    section: "connect",
    icon: "key",
    badge: "Guide",
    recommended: true,
    pinnedRank: 2,
  },
  {
    id: "guide-try-write-approval",
    category: "Recipes & Guides",
    title: "Try write approval",
    subtitle: "Interactive demo: approve once or deny at the optical gate",
    description:
      "Jump straight to the live Review a write scenario where an agent action pauses for single-use approval.",
    keywords: ["demo", "approve", "write", "gate", "interact", "approval", "confirm", "try"],
    route: "home",
    scenario: "approve",
    icon: "lock",
    badge: "Demo",
    recommended: true,
    pinnedRank: 3,
  },
  {
    id: "guide-where-data-lives",
    category: "Recipes & Guides",
    title: "Where data lives",
    subtitle: "Local Chromium profiles, SQLite hashes, and zero-retention relay",
    description:
      "Cookies and storage stay on your workstation; optional relay transit stores zero payloads under no-store headers.",
    keywords: ["data", "privacy", "cookies", "sqlite", "local", "storage", "security", "boundary"],
    route: "security",
    section: "data-boundary",
    icon: "shield",
    badge: "Guide",
    recommended: true,
    pinnedRank: 4,
  },
  {
    id: "guide-vendor-export",
    category: "Recipes & Guides",
    title: "Check a vendor export",
    subtitle: "Read-only recipe using navigate and read_page",
    description:
      "Grant read-only access to a single portal origin so your assistant checks export readiness and timestamps.",
    keywords: ["recipe", "vendor", "export", "read only", "status"],
    route: "recipes",
    icon: "sparkles",
    badge: "Recipe",
    recommended: true,
  },
  {
    id: "guide-companion-origins",
    category: "Recipes & Guides",
    title: "SPA companion origins",
    subtitle: "1-click read-only grants for API and CDN subdomains",
    description:
      "Unlisted companion origins are blocked by default and surfaced for 1-click read-only approval without allowing writes.",
    keywords: ["spa", "api", "cors", "blocked", "companion", "origin", "subdomain"],
    route: "security",
    icon: "shield",
    badge: "Guide",
  },
  {
    id: "guide-write-approvals",
    category: "Recipes & Guides",
    title: "Single-use write approvals",
    subtitle: "Approve one exact action, origin, and target at a time",
    description:
      "Each write approval binds to client, profile, origin, action, and target, expiring after one matching retry.",
    keywords: ["approval", "write", "confirm", "single-use", "guardrail"],
    route: "security",
    icon: "lock",
    badge: "Guide",
  },
  {
    id: "guide-zero-retention-relay",
    category: "Recipes & Guides",
    title: "Zero-retention Cloudflare Workers relay",
    subtitle: "Opt-in remote MCP tunnel with no-store responses",
    description:
      "Authenticates nodes via SHA-256 token hashes and writes zero cookies, payloads, or requests to KV, D1, DO, or logs.",
    keywords: ["relay", "cloudflare", "workers", "remote", "no-store", "zero retention"],
    route: "security",
    icon: "globe",
    badge: "Guide",
  },
  {
    id: "guide-transports",
    category: "Recipes & Guides",
    title: "Streamable HTTP vs Stdio transport",
    subtitle: "Local 127.0.0.1:4321/mcp or hansonhub mcp stdio config",
    description:
      "Copy ready-to-paste JSON server blocks and mint per-client bearer tokens with hansonhub token create.",
    keywords: ["transport", "http", "stdio", "json", "bearer", "token", "localhost"],
    route: "docs",
    section: "connect",
    icon: "code",
    badge: "Guide",
  },

  /* Quick Actions */
  {
    id: "action-toggle-theme",
    category: "Quick Actions",
    title: "Switch Light / Dark Theme",
    subtitle: "Cycle appearance across System, Light, and Dark modes",
    description:
      "Immediately switches the Optical Gate interface between System preference, Light alabaster, and Dark obsidian.",
    keywords: ["theme", "dark", "light", "system", "appearance", "mode", "toggle"],
    action: "toggle-theme",
    icon: "sun",
    badge: "Action",
    recommended: true,
  },
  {
    id: "action-copy-quickstart",
    category: "Quick Actions",
    title: "Copy Quick Start Command",
    subtitle: "Copies npx @hansonhub/cli up to your clipboard",
    description:
      "Start the local HansOnHub daemon and Guest Console right away with a single terminal command.",
    keywords: ["copy", "npx", "quickstart", "command", "up", "terminal", "install"],
    action: "copy-quickstart",
    icon: "copy",
    badge: "Copy",
    recommended: true,
  },
  {
    id: "action-copy-agent-prompt",
    category: "Quick Actions",
    title: "Copy Agent Setup Prompt",
    subtitle: "Paste into Claude Code, Cursor, or Codex to auto-configure",
    description:
      "Copies the 1-click onboarding prompt that runs init --auto, doctor --fix, and prints your MCP config.",
    keywords: ["copy", "prompt", "agent", "auto", "onboarding", "claude", "cursor"],
    action: "copy-agent-prompt",
    icon: "sparkles",
    badge: "Copy",
  },
  {
    id: "action-copy-mcp-url",
    category: "Quick Actions",
    title: "Copy Universal MCP OAuth URL",
    subtitle: "Copies the Cloudflare Workers /mcp endpoint",
    description:
      "Copies https://relay.hansonhub.dev/mcp for OAuth 2.1 + PKCE MCP clients.",
    keywords: ["copy", "url", "mcp", "oauth", "relay", "endpoint"],
    action: "copy-mcp-url",
    icon: "key",
    badge: "Copy",
  },
  {
    id: "action-open-console",
    category: "Quick Actions",
    title: "Open Control Portal",
    subtitle: "Jump directly to sites, nodes, AI clients, and write approvals",
    description:
      "Navigate to #console to manage paired workstations, allow blocked companion origins, and review approvals.",
    keywords: ["open", "portal", "console", "pair", "approve", "dashboard"],
    route: "console",
    icon: "server",
    badge: "Jump",
    recommended: true,
    pinnedRank: 5,
  },
];

/* Precompute lowercase search fields once at module load for instant keystroke scoring. */
export const SEARCH_CATALOG = Object.freeze(
  RAW_CATALOG.map((item) =>
    Object.freeze({
      ...item,
      _titleLower: item.title.toLowerCase(),
      _subtitleLower: item.subtitle.toLowerCase(),
      _descLower: item.description.toLowerCase(),
      _keywordsLower: item.keywords.join(" ").toLowerCase(),
    })
  )
);

/* Single-pass grouping preserving canonical category order. */
export function groupByCategory(items) {
  const buckets = new Map();
  for (const category of SEARCH_CATEGORIES) {
    buckets.set(category, []);
  }
  for (const item of items) {
    const list = buckets.get(item.category);
    if (list) {
      list.push(item);
    } else {
      buckets.set(item.category, [item]);
    }
  }
  const groups = [];
  for (const [category, groupItems] of buckets.entries()) {
    if (groupItems.length > 0) {
      groups.push({ category, items: groupItems });
    }
  }
  return groups;
}

/*
 * Return a curated, category-diverse set of recommendations for blank-state focus.
 * Anchors the 5 high-intent destinations from the audit, then fills remaining slots
 * using a day-of-month rotation across underrepresented categories.
 */
export function getRecommendedItems(limit = 6) {
  const daySeed = new Date().getDate();
  const picked = [];
  const seenIds = new Set();

  /* Include core high-intent destinations first (Quick start, Connect MCP, Try write approval, Where data lives, Open Control Portal). */
  const pinned = SEARCH_CATALOG.filter((item) => typeof item.pinnedRank === "number").sort(
    (a, b) => a.pinnedRank - b.pinnedRank
  );
  for (const item of pinned) {
    if (picked.length >= limit) {
      break;
    }
    seenIds.add(item.id);
    picked.push(item);
  }

  /* Fill remaining slots from categories not yet represented (e.g. MCP Tools, Quick Actions), rotated by day. */
  const representedCategories = new Set(picked.map((item) => item.category));
  const orderedCategories = [
    ...SEARCH_CATEGORIES.filter((cat) => !representedCategories.has(cat)),
    ...SEARCH_CATEGORIES.filter((cat) => representedCategories.has(cat)),
  ];

  for (let round = 0; picked.length < limit && round < 4; round += 1) {
    for (const category of orderedCategories) {
      if (picked.length >= limit) {
        break;
      }
      const preferred = SEARCH_CATALOG.filter(
        (item) => item.category === category && item.recommended && !seenIds.has(item.id)
      );
      const pool =
        preferred.length > 0
          ? preferred
          : SEARCH_CATALOG.filter((item) => item.category === category && !seenIds.has(item.id));
      if (pool.length === 0) {
        continue;
      }
      const candidate = pool[(daySeed + round) % pool.length];
      if (candidate && !seenIds.has(candidate.id)) {
        seenIds.add(candidate.id);
        picked.push(candidate);
      }
    }
  }

  return picked;
}

/* Weighted multi-field search scoring (exact/prefix title > subtitle > keywords > description). */
function scoreEntry(entry, normalizedQuery, tokens) {
  let score = 0;

  if (entry._titleLower === normalizedQuery) {
    score += 90;
  } else if (entry._titleLower.startsWith(normalizedQuery)) {
    score += 65;
  } else if (entry._titleLower.includes(normalizedQuery)) {
    score += 50;
  }

  if (entry._subtitleLower.includes(normalizedQuery)) {
    score += 30;
  }
  if (entry._keywordsLower.includes(normalizedQuery)) {
    score += 20;
  }
  if (entry._descLower.includes(normalizedQuery)) {
    score += 10;
  }

  let matchedTokens = 0;
  for (const token of tokens) {
    let tokenHit = false;
    if (entry._titleLower.includes(token)) {
      score += 15;
      tokenHit = true;
    }
    if (entry._subtitleLower.includes(token)) {
      score += 10;
      tokenHit = true;
    }
    if (entry._keywordsLower.includes(token)) {
      score += 8;
      tokenHit = true;
    }
    if (entry._descLower.includes(token)) {
      score += 4;
      tokenHit = true;
    }
    if (tokenHit) {
      matchedTokens += 1;
    }
  }

  /* Require every token to match at least one field for crisp multi-word filtering. */
  if (tokens.length > 1 && matchedTokens < tokens.length) {
    return 0;
  }

  return score;
}

/* Search the pre-indexed catalog or return curated recommendations when empty. */
export function searchCatalog(rawQuery, limit = 10) {
  const query = String(rawQuery || "").trim();
  if (!query) {
    const items = getRecommendedItems(Math.min(limit, 6));
    return {
      query: "",
      isRecommended: true,
      items,
      grouped: groupByCategory(items),
    };
  }

  const normalized = query.toLowerCase();
  const tokens = normalized.split(/\s+/).filter(Boolean);

  const ranked = [];
  for (const entry of SEARCH_CATALOG) {
    const score = scoreEntry(entry, normalized, tokens);
    if (score > 0) {
      ranked.push({ entry, score });
    }
  }

  ranked.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    return a.entry.title.localeCompare(b.entry.title);
  });

  const items = ranked.slice(0, limit).map((row) => row.entry);
  return {
    query,
    isRecommended: false,
    items,
    grouped: groupByCategory(items),
  };
}

/* Trim a string strictly at a clean word boundary so snippets never cut mid-word. */
function trimAtWordBoundary(source, maxLength) {
  if (source.length <= maxLength) {
    return source;
  }
  const slice = source.slice(0, maxLength);
  const lastSpace = slice.lastIndexOf(" ");
  const clean = lastSpace >= Math.floor(maxLength * 0.55) ? slice.slice(0, lastSpace) : slice;
  return `${clean.replace(/[\s.,;:—-]+$/, "")}...`;
}

/* Trim long descriptions around the first query hit at clean word boundaries. */
export function smartSnippet(text, rawQuery, maxLength = 92) {
  const source = String(text || "").trim();
  if (source.length <= maxLength) {
    return source;
  }
  const tokens = String(rawQuery || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) {
    return trimAtWordBoundary(source, maxLength);
  }

  const lower = source.toLowerCase();
  let matchIndex = -1;
  for (const token of tokens) {
    const idx = lower.indexOf(token);
    if (idx !== -1 && (matchIndex === -1 || idx < matchIndex)) {
      matchIndex = idx;
    }
  }

  if (matchIndex <= Math.floor(maxLength * 0.45)) {
    return trimAtWordBoundary(source, maxLength);
  }

  /* Snap start index forward to the next word boundary so leading words stay intact. */
  let start = Math.max(0, matchIndex - 22);
  if (start > 0) {
    const nextSpace = source.indexOf(" ", start);
    if (nextSpace !== -1 && nextSpace < matchIndex) {
      start = nextSpace + 1;
    }
  }
  const windowText = source.slice(start);
  const trimmed = trimAtWordBoundary(windowText, maxLength - (start > 0 ? 3 : 0));
  return start > 0 ? `...${trimmed}` : trimmed;
}
