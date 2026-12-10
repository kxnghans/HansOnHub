(function initHansOnHubSite() {
  "use strict";

  /* Public control-plane endpoints; infra-deploy may populate publishableKey before Pages deploy. */
  const CLOUD_ENVIRONMENTS = {
    prod: {
      label: "Production",
      url: "https://apunsfabsndizoedcbuv.supabase.co",
      publishableKey: "sb_publishable_rbvVPVOsVbUpLjIfhznhhQ_uQ0EalDq",
    },
    qa: {
      label: "QA",
      url: "https://mlsvewqfkhqfktwiaebn.supabase.co",
      publishableKey: "sb_publishable_fKBS3o9pxugot8RflQRfZw_LeLlo4kq",
    },
  };

  const RELAY_BASE_URL = "https://hansonhub-relay.hansoncreation.workers.dev";
  const RELAY_HEALTH_URL = `${RELAY_BASE_URL}/health`;
  const RELAY_MCP_URL = `${RELAY_BASE_URL}/mcp`;

  /* Theme stays in localStorage; auth sessions and console keys stay strictly in sessionStorage. */
  const DIRECTION_STORAGE_KEY = "hansonhub.site.direction";
  const CONSOLE_ENV_SESSION_KEY = "hansonhub.beta.env";
  const CONSOLE_AUTH_SESSION_PREFIX = "hansonhub.beta.session.";
  const CONSOLE_PUBKEY_SESSION_PREFIX = "hansonhub.beta.pubkey.";
  const FETCH_TIMEOUT_MS = 10000;
  const NODE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
  const CLI_STATE_PATTERN = /^[A-Za-z0-9]{1,256}$/;
  const PKCE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43,128}$/;
  const SAFE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;
  const CANONICAL_ORIGIN_PATTERN =
    /^https?:\/\/(\[[0-9a-fA-F:]+\]|[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*)(:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$/;

  const PUBLIC_PAGES = {
    home: "Home",
    how: "How it works",
    docs: "Docs",
    recipes: "Recipes",
    security: "Security",
    pricing: "Pricing",
    releases: "Releases",
    roadmap: "Roadmap",
    console: "Beta Console",
  };

  const ROUTE_TITLES = {
    ...PUBLIC_PAGES,
    oauth: "Authorize MCP Client",
  };

  const DIRECTIONS = {
    signal: {
      image: "artwork/signal-room.png",
      alt: "A teal beam enters a dark optical switch and stops at an inset gate.",
    },
    atlas: {
      title: "Choose which sites your assistant can access.",
      description: "Grant an MCP client access to a site in your local browser profile.",
      image: "artwork/permission-atlas.png",
      alt: "A cream cardstock architectural model with a green path through a brick-red gate.",
    },
    lab: {
      title: "Try a browser request.",
      description: "Try a read, a blocked request, or a write that needs approval.",
      image: "artwork/session-lab.png",
      alt: "Blue light passes through two translucent acrylic apertures and stops at a closed third plate.",
    },
  };

  const DIRECTION_ALIASES = {
    signal: "signal",
    "signal-room": "signal",
    atlas: "atlas",
    "permission-atlas": "atlas",
    lab: "lab",
    "session-lab": "lab",
  };

  const SCENARIOS = {
    read: {
      label: "Read a page",
      state: "Read allowed",
      tone: "good",
      prompt: "Check if the vendor export is ready.",
      origin: "https://vendor.example",
      tool: "read_page",
      result: "Export ready",
      time: "10:42 AM",
      detail: "The client read the export page in the Vendor Portal profile.",
      response: {
        url: "https://vendor.example/exports",
        status: "ok",
        text: "Export ready (10:42 AM)",
      },
    },
    block: {
      label: "Block an origin",
      state: "Origin blocked",
      tone: "danger",
      prompt: "Open the linked billing console.",
      origin: "https://billing.example",
      tool: "navigate",
      result: "Billing console blocked",
      time: "",
      detail: "This client has access to https://vendor.example only.",
      response: {
        code: "ORIGIN_NOT_ALLOWED",
        origin: "https://billing.example",
      },
    },
    approve: {
      label: "Review a write",
      state: "Approval required",
      tone: "warn",
      prompt: "Confirm the export in the vendor portal.",
      origin: "https://vendor.example",
      tool: "interact",
      result: "Waiting for approval",
      time: "",
      detail: "Approve this specific write once before it runs.",
      response: {
        code: "APPROVAL_REQUIRED",
        approvalId: "apr_example_01",
      },
    },
    recover: {
      label: "Recover sign-in",
      state: "Sign-in needed",
      tone: "warn",
      prompt: "Check whether the vendor session is still signed in.",
      origin: "https://vendor.example",
      tool: "session_status",
      result: "Sign in again",
      time: "",
      detail: "Reopen the same browser profile, sign in, and retry.",
      response: {
        status: "needs_reauth",
        profileId: "vendor-portal",
      },
    },
  };

  const MCP_TOOLS = [
    {
      name: "list_profiles",
      summary: "Lists profiles this client can use.",
    },
    {
      name: "session_status",
      summary: "Checks sign-in and reports needs_reauth when a session expires.",
    },
    {
      name: "navigate",
      summary: "Opens a granted URL in the client's tab.",
    },
    {
      name: "read_page",
      summary: "Returns bounded page text and an optional accessibility snapshot.",
    },
    {
      name: "screenshot",
      summary: "Captures a screenshot of an approved page.",
    },
    {
      name: "interact",
      summary: "Performs a permitted action or requests approval.",
    },
  ];

  const PRICING_TIERS = [
    {
      name: "Free / MIT Core",
      price: "$0",
      badge: "Live now",
      tone: "good",
      featured: false,
      summary: "Everything you need to run HansOnHub locally or over Tailscale, plus fair-use beta relay access.",
      features: [
        "Unlimited local and Tailscale daemon",
        "6 MCP tools (list_profiles, session_status, navigate, read_page, screenshot, interact)",
        "Exact canonical origin allowlists and 1-click SPA companion-origin read grants",
        "Gentle anti-ban interaction pacing and hansonhub doctor --fix",
        "Fair-use Beta Relay: 1 node, 60 req/min, 8 MiB payload",
      ],
      ctaRoute: "docs",
      ctaLabel: "Quick start",
    },
    {
      name: "Pro Connect",
      price: "$15/mo",
      badge: "Beta",
      tone: "good",
      featured: true,
      summary: "For multi-device setups that need higher relay headroom, remote approvals, and hosted controls.",
      features: [
        "Everything in Free / MIT Core",
        "Multi-node managed relay: 240 req/min, 8 concurrent requests, 16 MiB payload",
        "Hosted cross-node Beta Console",
        "Remote single-use write approvals",
        "30-day control-plane audit history",
      ],
      ctaRoute: "console",
      ctaLabel: "Open Beta Console",
    },
    {
      name: "Always-On Cloud",
      price: "$29/mo",
      badge: "Not live yet | Phase 3",
      tone: "warn",
      featured: false,
      summary: "Hosted cloud browsers are not live yet. Planned for keeping signed-in sessions online when your laptop is closed.",
      features: [
        "24/7 hosted headed Chromium runtime",
        "1 dedicated static ISP IP",
        "Automated session health checks and reauth alerts",
        "Managed relay and hosted console included",
      ],
      ctaRoute: "roadmap",
      ctaLabel: "View Roadmap",
    },
    {
      name: "Team Governance",
      price: "$25/seat/mo",
      badge: "Planned Phase 4",
      tone: "",
      featured: false,
      summary: "Shared guardrails for organizations running AI browser assistants across teams.",
      features: [
        "Single Sign-On (SSO)",
        "Per-employee isolated browser vaults",
        "Organization-wide origin policies",
        "1-click employee offboarding",
      ],
      ctaRoute: "roadmap",
      ctaLabel: "View Roadmap",
    },
  ];

  const COMMANDS = {
    agentPrompt:
      "Run npx hansonhub init --auto (or from source: git clone https://github.com/kxnghans/HansOnHub.git && cd HansOnHub && bun install && bun run cli -- init --auto). Verify local health with hansonhub doctor --fix, print the Guest Console link, and show me the exact MCP server config for my assistant.",
    npxUp: "npx hansonhub up",
    npxInit: "npx hansonhub init --auto",
    setup:
      "git clone https://github.com/kxnghans/HansOnHub.git && cd HansOnHub && bun install && bun run cli -- up",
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
  };

  const SCENARIO_ORDER = Object.keys(SCENARIOS);

  const navRoot = document.getElementById("site-nav");
  const mainRoot = document.getElementById("main-content");
  const directionSelect = document.getElementById("direction-select");
  const feedbackRegion = document.getElementById("feedback");

  if (!navRoot || !mainRoot || !directionSelect || !feedbackRegion) {
    return;
  }

  let direction = resolveInitialDirection();
  let scenarioKey = "read";
  let transportKey = "http";
  let playing = false;
  let played = false;
  let walkthroughTimer = null;

  /* In-memory Beta Console state; one-time pairing tokens live only in closure memory until dismissed. */
  const consoleState = {
    env: loadConsoleEnv(),
    authMode: "signin",
    authBusy: false,
    authMessage: "",
    authTone: "",
    session: null,
    relayHealth: {
      status: "idle",
      label: "Not checked",
      detail: "",
      tone: "",
    },
    loadingData: false,
    dataError: "",
    notice: "",
    noticeTone: "",
    nodes: [],
    profiles: [],
    approvals: [],
    policies: [],
    blockedOrigins: [],
    oauthTokens: [],
    pairBusy: false,
    activePairingReveal: null,
    rotatingNodeId: null,
    confirmRevokeNodeId: null,
    revokingNodeId: null,
    decidingApprovalId: null,
    cliPairBusy: false,
    cliPairError: "",
    cliPairSuccess: null,
    oauthBusy: false,
    oauthError: "",
    grantBusy: false,
    grantNodeId: "",
    revokingPolicyId: null,
    allowingBlockedKey: null,
    revokingOAuthTokenId: null,
    exportBusy: false,
    exportSummary: "",
    confirmPurge: false,
    purgeBusy: false,
  };

  consoleState.session = loadStoredSession(consoleState.env);
  directionSelect.value = direction;

  /* Resolve direction from query string, persisted storage, or Signal Room default. */
  function resolveInitialDirection() {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get("direction");
    if (fromQuery && Object.hasOwn(DIRECTION_ALIASES, fromQuery)) {
      return DIRECTION_ALIASES[fromQuery];
    }
    try {
      const saved = window.localStorage.getItem(DIRECTION_STORAGE_KEY);
      if (saved && Object.hasOwn(DIRECTION_ALIASES, saved)) {
        return DIRECTION_ALIASES[saved];
      }
    } catch {
      // Ignore storage access restrictions in private browsing modes.
    }
    return "signal";
  }

  function persistDirection(value) {
    try {
      window.localStorage.setItem(DIRECTION_STORAGE_KEY, value);
    } catch {
      // Ignore storage write errors.
    }
  }

  /* SessionStorage helpers for Beta Console (strictly session-scoped, never localStorage). */
  function loadConsoleEnv() {
    try {
      const saved = window.sessionStorage.getItem(CONSOLE_ENV_SESSION_KEY);
      if (saved && Object.hasOwn(CLOUD_ENVIRONMENTS, saved)) {
        return saved;
      }
    } catch {
      // Ignore storage restrictions.
    }
    return "prod";
  }

  function saveConsoleEnv(envKey) {
    try {
      window.sessionStorage.setItem(CONSOLE_ENV_SESSION_KEY, envKey);
    } catch {
      // Ignore storage write errors.
    }
  }

  function loadStoredSession(envKey) {
    try {
      const raw = window.sessionStorage.getItem(`${CONSOLE_AUTH_SESSION_PREFIX}${envKey}`);
      if (!raw) {
        return null;
      }
      const parsed = JSON.parse(raw);
      if (
        parsed &&
        typeof parsed.access_token === "string" &&
        parsed.access_token.length > 0 &&
        parsed.user &&
        typeof parsed.user.email === "string"
      ) {
        return parsed;
      }
    } catch {
      // Ignore malformed session records.
    }
    return null;
  }

  function saveStoredSession(envKey, session) {
    try {
      const key = `${CONSOLE_AUTH_SESSION_PREFIX}${envKey}`;
      if (!session) {
        window.sessionStorage.removeItem(key);
        return;
      }
      window.sessionStorage.setItem(key, JSON.stringify(session));
    } catch {
      // Ignore storage write errors.
    }
  }

  function getConfiguredPublishableKey(envKey) {
    const builtIn = CLOUD_ENVIRONMENTS[envKey]?.publishableKey?.trim() || "";
    if (builtIn) {
      return builtIn;
    }
    try {
      return window.sessionStorage.getItem(`${CONSOLE_PUBKEY_SESSION_PREFIX}${envKey}`)?.trim() || "";
    } catch {
      return "";
    }
  }

  function saveSessionPublishableKey(envKey, value) {
    try {
      const key = `${CONSOLE_PUBKEY_SESSION_PREFIX}${envKey}`;
      if (!value) {
        window.sessionStorage.removeItem(key);
        return;
      }
      window.sessionStorage.setItem(key, value);
    } catch {
      // Ignore storage write errors.
    }
  }

  /* Reject Supabase secret or service_role keys before sending them from a browser tab. */
  function isForbiddenSecretKey(rawKey) {
    const trimmed = rawKey.trim();
    if (/^sb_secret_/i.test(trimmed)) {
      return true;
    }
    const parts = trimmed.split(".");
    if (parts.length === 3) {
      try {
        const padded = parts[1].replace(/-/g, "+").replace(/_/g, "/");
        const decoded = JSON.parse(window.atob(padded));
        if (decoded && decoded.role === "service_role") {
          return true;
        }
      } catch {
        // Non-JWT publishable keys (sb_publishable_...) are valid.
      }
    }
    return false;
  }

  /* Safe DOM builder helper using createElement and textContent only. */
  function el(tag, options, ...children) {
    const node = document.createElement(tag);
    if (options) {
      if (options.className) {
        node.className = options.className;
      }
      if (options.id) {
        node.id = options.id;
      }
      if (options.text !== undefined) {
        node.textContent = options.text;
      }
      if (options.attrs) {
        for (const [key, value] of Object.entries(options.attrs)) {
          if (value !== null && value !== undefined && value !== false) {
            node.setAttribute(key, value === true ? "" : String(value));
          }
        }
      }
      if (options.dataset) {
        for (const [key, value] of Object.entries(options.dataset)) {
          if (value !== null && value !== undefined) {
            node.dataset[key] = String(value);
          }
        }
      }
    }

    for (const child of children) {
      if (child === null || child === undefined || child === false) {
        continue;
      }
      if (Array.isArray(child)) {
        for (const nested of child) {
          if (nested !== null && nested !== undefined && nested !== false) {
            node.append(typeof nested === "string" ? document.createTextNode(nested) : nested);
          }
        }
      } else {
        node.append(typeof child === "string" ? document.createTextNode(child) : child);
      }
    }
    return node;
  }

  function actionLink(route, label, variant) {
    return el("a", {
      className: variant ? `button ${variant}` : "button",
      text: label,
      attrs: { href: `#${route}` },
    });
  }

  function textLink(route, label) {
    return el(
      "a",
      {
        className: "text-link",
        attrs: { href: `#${route}` },
      },
      label,
      " ",
      el("span", { text: "\u2197", attrs: { "aria-hidden": "true" } })
    );
  }

  function badgeEl(label, tone) {
    return el("span", {
      className: tone ? `badge ${tone}` : "badge",
      text: label,
    });
  }

  function panelEl(title, children, className) {
    return el(
      "section",
      { className: className ? `panel ${className}` : "panel" },
      el("h2", { text: title }),
      ...children
    );
  }

  function cardEl(title, body, footerLink) {
    return panelEl(title, [el("p", { className: "muted", text: body }), footerLink || null]);
  }

  function listEl(tag, items) {
    return el(
      tag,
      null,
      items.map((item) => {
        if (typeof item === "string") {
          return el("li", { text: item });
        }
        return el("li", null, item);
      })
    );
  }

  function factsEl(pairs) {
    return el(
      "dl",
      { className: "key-values" },
      pairs.map(([term, value]) =>
        el(
          "div",
          null,
          el("dt", { text: term }),
          el("dd", null, typeof value === "string" ? value : value)
        )
      )
    );
  }

  function flowEl(labels) {
    const children = [];
    labels.forEach((label, index) => {
      if (index > 0) {
        children.push(el("span", { text: "->", attrs: { "aria-hidden": "true" } }));
      }
      children.push(el("b", { text: label }));
    });
    return el("div", { className: "flow" }, children);
  }

  function introEl(title, description, category) {
    return el(
      "div",
      { className: "page-intro" },
      category ? el("p", { className: "eyebrow", text: category }) : null,
      el("h1", { text: title }),
      description ? el("p", { className: "lede", text: description }) : null
    );
  }

  function artworkFigureEl() {
    const art = DIRECTIONS[direction];
    return el(
      "figure",
      { className: "art-aside" },
      el("img", {
        attrs: {
          src: art.image,
          alt: art.alt,
          width: 1536,
          height: 1024,
        },
      })
    );
  }

  function segmentedEl(ariaLabel, items, activeKey, dataAttrName) {
    return el(
      "div",
      {
        className: "segmented",
        attrs: { role: "group", "aria-label": ariaLabel },
      },
      items.map(([key, label]) =>
        el("button", {
          text: label,
          attrs: {
            type: "button",
            "aria-pressed": activeKey === key ? "true" : "false",
          },
          dataset: { [dataAttrName]: key },
        })
      )
    );
  }

  function terminalEl(commandKey, label, wrap) {
    return el(
      "div",
      { className: wrap ? "panel terminal terminal-wrap" : "panel terminal" },
      el(
        "div",
        { className: "bar" },
        el("span", { text: label }),
        el("button", {
          className: "button small",
          text: "Copy",
          attrs: { type: "button" },
          dataset: { copy: commandKey },
        })
      ),
      el("pre", null, el("code", { text: COMMANDS[commandKey] }))
    );
  }

  /* Prominent 1-click copyable prompt card surfaced on Home and Docs. */
  function buildAgentPromptCard() {
    return el(
      "section",
      {
        className: "panel agent-prompt-card",
        attrs: { "aria-labelledby": "agent-prompt-heading" },
      },
      el(
        "div",
        { className: "agent-prompt-head" },
        el(
          "div",
          null,
          el("p", { className: "eyebrow", text: "1-click onboarding" }),
          el("h2", { id: "agent-prompt-heading", text: "Let your agent set it up" }),
          el("p", {
            className: "muted",
            text: "Paste this into Claude Code, Cursor, or Codex to bootstrap HansOnHub, verify health with hansonhub doctor --fix, and print your MCP config.",
          })
        ),
        el("button", {
          className: "button primary small",
          text: "Copy prompt",
          attrs: { type: "button" },
          dataset: { copy: "agentPrompt", copyLabel: "Copy prompt" },
        })
      ),
      el("pre", { className: "agent-prompt-code" }, el("code", { text: COMMANDS.agentPrompt }))
    );
  }

  /* Universal OAuth 2.1 MCP URL panel shared between Quick Start (#docs) and Beta Console (#console). */
  function buildUniversalMcpPanel() {
    return el(
      "section",
      {
        className: "panel oauth-url-card",
        attrs: { "aria-labelledby": "universal-mcp-heading" },
      },
      el(
        "div",
        { className: "agent-prompt-head" },
        el(
          "div",
          null,
          el("p", { className: "eyebrow", text: "OAuth 2.1 + PKCE" }),
          el("h2", { id: "universal-mcp-heading", text: "Universal MCP OAuth URL" }),
          el("p", {
            className: "muted",
            text: "OAuth-compatible MCP clients (Executor, Claude, Cursor, Codex) only need this one URL. Run hansonhub login once on your computer, add this URL in your client, pick your node during sign-in, and approve exact site origins.",
          })
        ),
        el("button", {
          className: "button primary small",
          text: "Copy URL",
          attrs: { type: "button" },
          dataset: { copy: "universalMcpUrl", copyLabel: "Copy URL" },
        })
      ),
      el("pre", { className: "agent-prompt-code" }, el("code", { text: RELAY_MCP_URL }))
    );
  }

  function formatTimestamp(isoString) {
    if (!isoString) {
      return "Never";
    }
    const parsed = new Date(isoString);
    if (Number.isNaN(parsed.getTime())) {
      return String(isoString);
    }
    return parsed.toLocaleString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  /* Interactive Signal Room scene for the default homepage. */
  function buildSignalScene() {
    const sample = SCENARIOS[scenarioKey];
    const reachesBrowser = scenarioKey === "read" || scenarioKey === "recover";
    const playbackLabel = playing ? "Stop demo" : played ? "Replay demo" : "Play demo";

    const scenarioButtons = el(
      "div",
      {
        className: "signal-scenario-pills",
        attrs: { role: "group", "aria-label": "Sample scenarios" },
      },
      SCENARIO_ORDER.map((key) =>
        el("button", {
          text: SCENARIOS[key].label,
          attrs: {
            type: "button",
            "aria-pressed": scenarioKey === key ? "true" : "false",
          },
          dataset: { scenario: key },
        })
      )
    );

    const playButton = el(
      "button",
      {
        className: "signal-play",
        attrs: { type: "button" },
        dataset: { playback: "toggle" },
      },
      el("span", { text: playing ? "\u25a0" : "\u25b6", attrs: { "aria-hidden": "true" } }),
      playbackLabel
    );

    return el(
      "figure",
      {
        className: "signal-scene",
        dataset: {
          tone: sample.tone,
          reachesBrowser: reachesBrowser ? "true" : "false",
        },
      },
      el(
        "div",
        { className: "signal-floor" },
        el(
          "div",
          { className: "signal-request" },
          el("span", { className: "signal-label", text: `Assistant (${sample.tool})` }),
          el("p", { text: sample.prompt })
        ),
        el(
          "div",
          { className: "signal-gate", attrs: { "aria-hidden": "true" } },
          el("i"),
          el("span", { text: "Policy" })
        ),
        el(
          "div",
          { className: "signal-browser" },
          el(
            "div",
            { className: "signal-chrome" },
            el(
              "span",
              { className: "signal-lights", attrs: { "aria-hidden": "true" } },
              el("i"),
              el("i"),
              el("i")
            ),
            el("code", { text: sample.origin.replace("https://", "") })
          ),
          el(
            "div",
            { className: "signal-window" },
            el("span", { className: "signal-label", text: sample.state }),
            el("strong", { text: sample.result }),
            sample.time ? el("span", { className: "signal-time", text: sample.time }) : null
          )
        )
      ),
      el("figcaption", { className: "signal-caption-bar" }, scenarioButtons, playButton)
    );
  }

  /* Detailed request trace widget used on How it works and alternate homepage themes. */
  function buildAccessProof() {
    const sample = SCENARIOS[scenarioKey];
    const stages = ["MCP client", "Origin policy", "Local browser"];
    const reached = scenarioKey === "block" || scenarioKey === "approve" ? 1 : 2;
    const playbackLabel = playing
      ? "Stop walkthrough"
      : played
        ? "Replay walkthrough"
        : "Play walkthrough";

    const traceList = el(
      "ol",
      {
        className: "request-signal",
        attrs: { "aria-label": "Request path" },
        dataset: { reach: String(reached), tone: sample.tone },
      },
      stages.map((label, index) =>
        el("li", {
          text: label,
          attrs: index === reached ? { "aria-current": "step" } : null,
          dataset: { reached: index <= reached ? "true" : "false" },
        })
      )
    );

    const outcomeText = sample.time ? `${sample.result} (${sample.time})` : sample.result;

    return el(
      "section",
      { className: "proof", attrs: { "aria-labelledby": "access-heading" } },
      el(
        "header",
        { className: "proof-bar" },
        el("h2", { id: "access-heading", text: "Example request" })
      ),
      el(
        "div",
        { className: "proof-inner" },
        segmentedEl(
          "Example requests",
          SCENARIO_ORDER.map((key) => [key, SCENARIOS[key].label]),
          scenarioKey,
          "scenario"
        ),
        el(
          "div",
          { className: "proof-trace", id: "example-result" },
          el(
            "p",
            { className: "proof-prompt" },
            el("span", { text: "Agent request" }),
            el("strong", { text: sample.prompt })
          ),
          traceList,
          el(
            "div",
            { className: "proof-call" },
            el("span", null, el("span", { text: "MCP tool" }), el("code", { text: sample.tool })),
            el(
              "span",
              null,
              el("span", { text: "Browser origin" }),
              el("code", { text: sample.origin })
            )
          ),
          el(
            "div",
            { className: "proof-outcome" },
            el(
              "div",
              { className: "proof-outcome-head" },
              badgeEl(sample.state, sample.tone),
              el("strong", { text: outcomeText })
            ),
            el("p", { text: sample.detail }),
            scenarioKey === "approve" ? textLink("security", "Approval rules") : null
          )
        ),
        el(
          "div",
          { className: "proof-controls" },
          el("button", {
            className: "button small proof-play",
            text: playbackLabel,
            attrs: { type: "button" },
            dataset: { playback: "toggle" },
          }),
          el(
            "details",
            { className: "proof-payload" },
            el("summary", { text: "Abbreviated MCP response" }),
            el("pre", null, el("code", { text: JSON.stringify(sample.response, null, 2) }))
          )
        )
      )
    );
  }

  function buildBoundarySection() {
    return el(
      "section",
      { className: "boundary-feature", attrs: { "aria-labelledby": "boundary-heading" } },
      artworkFigureEl(),
      el(
        "div",
        { className: "boundary-copy" },
        el("h2", {
          className: "section-title",
          id: "boundary-heading",
          text: "Your sign-in stays in your browser.",
        }),
        el("p", {
          className: "muted",
          text: "Built for your personal AI stack (HansOn.Hub). Cookies stay on your computer, companion origins are denied by default, and remote relay traffic passes through with zero storage.",
        }),
        el(
          "div",
          { className: "actions" },
          textLink("security", "Security and privacy"),
          textLink("pricing", "Pricing"),
          textLink("console", "Beta Console")
        )
      )
    );
  }

  /* Page builders for the public routes. */
  function buildHomeView() {
    if (direction === "signal") {
      const heading = el("h1", null, "Use your signed-in ", el("br"), "browser with AI.");
      return [
        el(
          "div",
          { className: "signal-home" },
          el(
            "div",
            { className: "signal-intro" },
            heading,
            el(
              "div",
              { className: "signal-intro-copy" },
              el("p", {
                className: "lede",
                text: "The self-hosted browser bridge for your personal AI stack. Run HansOnHub locally on your machine, connect your MCP harness or Executor, and approve writes one click at a time.",
              }),
              el(
                "div",
                { className: "actions" },
                actionLink("docs", "Quick start", "primary"),
                actionLink("console", "Beta Console"),
                textLink("how", "How it works")
              )
            )
          ),
          buildSignalScene(),
          buildAgentPromptCard(),
          buildBoundarySection()
        ),
      ];
    }

    const art = DIRECTIONS[direction];
    return [
      el(
        "div",
        { className: "hero" },
        el(
          "div",
          { className: "hero-copy" },
          el("h1", { text: art.title }),
          el("p", { className: "lede", text: art.description }),
          el(
            "div",
            { className: "actions" },
            actionLink("docs", "Quick start", "primary"),
            actionLink("console", "Beta Console"),
            textLink("how", "How it works")
          )
        ),
        buildAccessProof()
      ),
      el("div", { className: "page-stack" }, buildAgentPromptCard(), buildBoundarySection()),
    ];
  }

  function buildHowView() {
    return [
      introEl("How it works"),
      el(
        "div",
        { className: "page-stack" },
        el(
          "div",
          { className: "request-layout" },
          buildAccessProof(),
          panelEl("Request path", [
            flowEl(["MCP client", "Loopback gateway", "Chromium profile", "Approved origin"]),
            el("p", {
              className: "muted",
              text: "Clients connect locally over Streamable HTTP (127.0.0.1:4321/mcp) or stdio (hansonhub mcp), or remotely through the zero-retention Cloudflare Workers relay. Each client uses its own tab. Grants match the exact scheme, host, and port. Writes set to require approval wait for one decision.",
            }),
            textLink("security", "Security and privacy"),
          ])
        ),
        panelEl("MCP tools", [
          el(
            "div",
            { className: "tool-grid" },
            MCP_TOOLS.map((tool) =>
              el(
                "div",
                { className: "tool-card" },
                el("code", { text: tool.name }),
                el("p", { text: tool.summary })
              )
            )
          ),
        ]),
        el(
          "div",
          { className: "actions" },
          actionLink("docs", "Quick start", "primary"),
          textLink("recipes", "Recipes"),
          textLink("console", "Beta Console")
        )
      ),
    ];
  }

  function buildDocsView() {
    return [
      introEl(
        "Quick start",
        "Self-hosted beta: run HansOnHub on your own machine via clone, npx, or binary, and connect your MCP harness or Executor (with optional Tailscale or zero-retention relay). Windows is verified locally; macOS and Linux are CI-tested."
      ),
      el(
        "div",
        { className: "page-stack" },
        buildAgentPromptCard(),
        buildUniversalMcpPanel(),
        el(
          "div",
          { className: "page-columns" },
          el(
            "section",
            { className: "stack" },
            terminalEl("npxUp", "Run with npx (once published on npm)"),
            terminalEl("setup", "Install and start from source (beta testers)", true),
            terminalEl("cliLogin", "Pair your computer in one command (browser sign-in)"),
            panelEl("First approved read", [
              listEl("ol", [
                "Run hansonhub login (or hansonhub up for local-only Guest Console) to pair your machine.",
                "Launch a browser profile and sign in to your site normally.",
                "Connect your OAuth MCP client with the Universal MCP OAuth URL above (or use local HTTP/stdio config below).",
                "Grant your client read access to that exact origin (and 1-click allow any needed SPA companion origin).",
              ]),
            ]),
            panelEl("MCP client config", [
              segmentedEl(
                "MCP transport",
                [
                  ["http", "Streamable HTTP"],
                  ["stdio", "Stdio"],
                ],
                transportKey,
                "transport"
              ),
              terminalEl(
                transportKey,
                transportKey === "http"
                  ? "Streamable HTTP (http://127.0.0.1:4321/mcp)"
                  : "Stdio (hansonhub mcp --client <YOUR_CLIENT_ID>)"
              ),
              el("h3", { text: "Where your token and client ID come from" }),
              factsEl([
                [
                  "<YOUR_HANSONHUB_TOKEN>",
                  "hansonhub up prints your one-time bearer token on first run. Run hansonhub token create <name> any time to mint a fresh token.",
                ],
                [
                  "<YOUR_CLIENT_ID>",
                  "Run hansonhub token list to view every active client ID for stdio config and per-client origin grants.",
                ],
              ]),
            ])
          ),
          el(
            "section",
            { className: "stack" },
            panelEl("Platform status", [
              factsEl([
                ["Windows", badgeEl("Verified locally (source + exe)", "good")],
                ["macOS", badgeEl("CI-tested | Beta feedback welcome", "warn")],
                ["Linux", badgeEl("CI-tested | Beta feedback welcome", "warn")],
              ]),
            ]),
            terminalEl("doctor", "Health check and auto-fix"),
            terminalEl("pairCli", "Pair a node for remote relay access"),
            terminalEl("cloudStatus", "Check cloud and relay configuration"),
            cardEl(
              "Windows executable",
              "Build with bun run build:exe. Run dist/hansonhub.exe up, or place hansonhub on PATH. From a source checkout, replace hansonhub with bun run cli --."
            ),
            cardEl(
              "Expired sign-in",
              "If session_status reports needs_reauth, reopen the same browser profile, sign in again, and retry."
            )
          )
        )
      ),
    ];
  }

  function buildRecipesView() {
    return [
      introEl("Recipes", "These examples use fictional domains."),
      el(
        "div",
        { className: "page-stack" },
        el(
          "div",
          { className: "cards" },
          panelEl("Check a vendor export", [
            el("p", {
              className: "muted",
              text: "Return the export status and timestamp.",
            }),
            factsEl([
              ["Site", el("code", { text: "https://vendor.example" })],
              ["Tools", el("code", { text: "navigate, read_page" })],
              ["Policy", badgeEl("Read only", "good")],
            ]),
            textLink("how", "Trace a read"),
          ]),
          panelEl("Read a monthly report total", [
            factsEl([
              ["Site", el("code", { text: "https://reports.example" })],
              ["Tools", el("code", { text: "read_page, screenshot" })],
              ["Policy", badgeEl("Read only", "good")],
            ]),
            textLink("docs", "Quick start"),
          ]),
          panelEl("Confirm an export", [
            el("p", {
              className: "muted",
              text: "Approve the requested click once in the Guest Console or Beta Console.",
            }),
            factsEl([
              ["Site", el("code", { text: "https://vendor.example" })],
              ["Tools", el("code", { text: "interact" })],
              ["Policy", badgeEl("Approval for writes", "warn")],
            ]),
            textLink("security", "Approval rules"),
          ])
        ),
        cardEl(
          "Read-only access",
          "Loading a page can still change data on sites that write on GET requests."
        )
      ),
    ];
  }

  function buildSecurityView() {
    return [
      introEl(
        "Security and privacy",
        "Cookies and signed-in sessions stay on your machine. Remote transit is opt-in and zero-retention."
      ),
      el(
        "div",
        { className: "page-stack" },
        el(
          "div",
          { className: "page-columns" },
          el(
            "section",
            { className: "stack" },
            panelEl("Where data lives", [
              factsEl([
                [
                  "Browser profile",
                  "Cookies and site storage stay in the local profile under HANSONHUB_HOME/profiles/<id>/.",
                ],
                [
                  "SQLite",
                  "Stores profiles, SHA-256 client token hashes, grants, approvals, and local settings.",
                ],
                [
                  "Audit log",
                  "Records timestamp, IDs, canonical origin, action, decision, and reason code. Excludes full URLs, cookies, and page content.",
                ],
                [
                  "Optional control plane",
                  "Guest mode sends zero outbound requests. When paired, Supabase stores only operator metadata, canonical origins, bounded approval summaries, and minimal audits under forced RLS.",
                ],
              ]),
            ]),
            panelEl("Origin rules and SPA companion origins", [
              el("p", {
                className: "muted",
                text: "Grants apply to the exact client, profile, scheme, host, and port across loads, redirects, frames, popups, and WebSockets. Agent tabs block workers and downloads, and agents never get raw CDP or admin access.",
              }),
              el("p", {
                className: "muted",
                text: "Modern single-page apps often fetch data from companion API or asset origins. HansOnHub blocks unlisted companion origins by default, records bounded blocked-origin notices, and lets you grant 1-click read-only access in the Guest Console while keeping MCP write interactions denied.",
              }),
              el("p", {
                className: "muted",
                text: "Each write approval binds to the client, profile, origin, action, and target, and covers one matching retry before expiry.",
              }),
            ])
          ),
          artworkFigureEl()
        ),
        panelEl("Cloudflare Workers zero-retention relay transit", [
          factsEl([
            [
              "Zero storage",
              "The Cloudflare Workers relay writes zero cookies, bearer tokens, MCP requests, or responses to Durable Object storage, KV, D1, or logs.",
            ],
            [
              "No-store responses",
              "Every relay response sets Cache-Control: no-store, X-Content-Type-Options: nosniff, and X-Frame-Options: DENY.",
            ],
            [
              "Per-node authentication",
              "Each paired daemon authenticates its outbound tunnel with a per-node token (X-HansonHub-Relay-Secret) verified by SHA-256 hash against Supabase node records.",
            ],
            [
              "Fair-use quotas",
              "In-memory per-node rate and concurrency caps protect shared relay capacity (Free Beta Relay: 1 node, 60 req/min, 8 MiB; Pro Connect: 240 req/min, 8 concurrent, 16 MiB). Your local daemon still enforces all bearer auth, origin grants, and write approvals.",
            ],
          ]),
        ]),
        el(
          "div",
          { className: "cards two" },
          cardEl(
            "Local console",
            "The local Guest Console listens on 127.0.0.1, checks Host and Origin headers, serves same-origin assets under strict CSP, and uses a per-daemon HttpOnly SameSite=Strict cookie."
          ),
          cardEl(
            "Single-user workstation CDP scope",
            "Detached Chromium listens on a loopback debugging port so HansOnHub can reattach after restarts without dropping sign-in cookies. Other local processes running as your OS user can reach that loopback port, so run HansOnHub on a trusted single-user workstation."
          )
        )
      ),
    ];
  }

  function buildPricingView() {
    return [
      introEl(
        "Pricing",
        "The current beta is strictly self-hosted on your own machine (local, Tailscale, or zero-retention relay). Hosted Always-On Cloud browsers are not live yet."
      ),
      el(
        "div",
        { className: "page-stack" },
        el(
          "div",
          { className: "pricing-grid" },
          PRICING_TIERS.map((tier) =>
            el(
              "article",
              { className: tier.featured ? "panel pricing-card featured" : "panel pricing-card" },
              el(
                "div",
                { className: "pricing-card-head" },
                el("h2", { text: tier.name }),
                badgeEl(tier.badge, tier.tone)
              ),
              el("p", { className: "pricing-price", text: tier.price }),
              el("p", { className: "muted", text: tier.summary }),
              listEl("ul", tier.features),
              el(
                "div",
                { className: "actions pricing-cta" },
                actionLink(tier.ctaRoute, tier.ctaLabel, tier.featured ? "primary" : "")
              )
            )
          )
        ),
        cardEl(
          "Zero lock-in",
          "Your profiles, origin policies, and SQLite state stay local on your machine. You can export or purge control-plane metadata any time in the Hosted Beta Console.",
          textLink("console", "Open Beta Console")
        )
      ),
    ];
  }

  function buildReleasesView() {
    return [
      introEl("Releases", "Current beta status and verification record."),
      el(
        "div",
        { className: "page-stack" },
        panelEl("v0.1.0 Beta", [
          el("p", {
            className: "muted",
            text: "Windows source passed the real-Chromium E2E suite, and dist/hansonhub.exe was checked with --version, doctor --json, and cloud status --json. macOS and Linux are covered in cross-OS CI.",
          }),
          listEl("ul", [
            "Local CLI (hansonhub), offline Guest Console, detached Chromium profiles, and 6 MCP tools over Streamable HTTP or stdio.",
            "Exact canonical origin enforcement across loads, redirects, frames, popups, WebSockets, workers, and downloads, plus 1-click SPA companion-origin read grants.",
            "Live Cloudflare Workers zero-retention relay, Supabase forced-RLS control plane, multi-tenant node pairing, and embedded Hosted Beta Console.",
          ]),
          el(
            "div",
            { className: "actions" },
            actionLink("docs", "Quick start", "primary"),
            el(
              "a",
              {
                className: "text-link",
                attrs: {
                  href: "https://github.com/kxnghans/HansOnHub/releases",
                  target: "_blank",
                  rel: "noopener noreferrer",
                },
              },
              "GitHub Releases ",
              el("span", { text: "\u2197", attrs: { "aria-hidden": "true" } })
            ),
            textLink("roadmap", "Roadmap")
          ),
        ])
      ),
    ];
  }

  function buildRoadmapView() {
    return [
      introEl(
        "Roadmap",
        "HansOnHub is in self-hosted beta: run the local daemon on your machine with optional self-hosted tunnel or the live zero-retention Cloudflare Workers relay and Supabase control plane. Hosted Always-On Cloud browsers are not live yet."
      ),
      el(
        "div",
        { className: "page-stack" },
        el(
          "div",
          { className: "cards two" },
          panelEl("Phase 1: Local core and onboarding", [
            badgeEl("Live", "good"),
            el("p", {
              className: "muted",
              text: "Detached local Chromium profiles, 6 MCP tools, exact origin allowlists, SPA companion-origin controls, gentle anti-ban pacing, hansonhub init --auto, hansonhub doctor --fix, and OS keychain config. Windows verified locally; macOS and Linux CI-tested.",
            }),
            textLink("docs", "Quick start"),
          ]),
          panelEl("Phase 2: Relay, control plane, and Beta Console", [
            badgeEl("Live in beta", "good"),
            el("p", {
              className: "muted",
              text: "Cloudflare Workers zero-retention relay and Supabase forced-RLS control-plane schema are live. Multi-tenant per-node pairing (hansonhub pair), fair-use quotas, remote write approvals, and the Hosted Beta Console are live in beta.",
            }),
            textLink("console", "Open Beta Console"),
          ]),
          panelEl("Phase 3: Always-On Cloud", [
            badgeEl("Not live yet | Planned ($29/mo)", "warn"),
            el("p", {
              className: "muted",
              text: "Hosted cloud browsers are not live yet. Planned 24/7 hosted headed Chromium with 1 dedicated static ISP IP, background service installers, and proactive session health alerts.",
            }),
            textLink("pricing", "See pricing"),
          ]),
          panelEl("Phase 4: Team Governance", [
            badgeEl("Planned ($25/seat/mo)"),
            el("p", {
              className: "muted",
              text: "SSO, per-employee browser vaults, organization-wide origin policies, and 1-click employee offboarding.",
            }),
            textLink("pricing", "See pricing"),
          ])
        ),
        panelEl("Pricing overview", [
          el("p", {
            className: "muted",
            text: "Start free with the MIT local core and fair-use Beta Relay ($0), scale to Pro Connect ($15/mo) for multi-node managed relay and 30-day audit history, or plan ahead for Always-On Cloud ($29/mo) and Team Governance ($25/seat/mo).",
          }),
          el(
            "div",
            { className: "actions" },
            actionLink("pricing", "View full pricing", "primary"),
            actionLink("console", "Open Beta Console")
          ),
        ])
      ),
    ];
  }

  /* Hash + query parameter parsing and strict validation for CLI login, OAuth 2.1, and origin grants. */
  function parseLocationHash() {
    const raw = window.location.hash.replace(/^#/, "");
    const queryIndex = raw.indexOf("?");
    if (queryIndex === -1) {
      return { routeName: raw, hashParams: new URLSearchParams() };
    }
    return {
      routeName: raw.slice(0, queryIndex),
      hashParams: new URLSearchParams(raw.slice(queryIndex + 1)),
    };
  }

  function getMergedRouteParams() {
    const merged = new URLSearchParams(window.location.search);
    const { hashParams } = parseLocationHash();
    for (const [key, value] of hashParams.entries()) {
      merged.set(key, value);
    }
    return merged;
  }

  function detectBrowserPlatform() {
    const ua = String(navigator.userAgent || "").toLowerCase();
    if (ua.includes("windows")) {
      return "windows";
    }
    if (ua.includes("mac os") || ua.includes("macintosh")) {
      return "macos";
    }
    if (ua.includes("linux")) {
      return "linux";
    }
    return "unknown";
  }

  function sanitizeSuggestedNodeId(raw) {
    const cleaned = String(raw || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^[^a-z0-9]+/, "")
      .slice(0, 64);
    return NODE_ID_PATTERN.test(cleaned) ? cleaned : "workstation-main";
  }

  function parseCliPairingParams() {
    const params = getMergedRouteParams();
    const rawPort = params.get("cli_port");
    const rawState = params.get("cli_state");
    if (rawPort === null && rawState === null) {
      return null;
    }
    const portStr = String(rawPort || "").trim();
    const stateStr = String(rawState || "").trim();
    if (!/^\d{4,5}$/.test(portStr)) {
      return {
        valid: false,
        error: "CLI pairing link has an invalid cli_port (expected an integer between 1024 and 65535).",
      };
    }
    const port = Number.parseInt(portStr, 10);
    if (!Number.isInteger(port) || port < 1024 || port > 65535) {
      return {
        valid: false,
        error: "CLI pairing link port must be between 1024 and 65535.",
      };
    }
    if (!CLI_STATE_PATTERN.test(stateStr)) {
      return {
        valid: false,
        error: "CLI pairing link has an invalid or missing cli_state token.",
      };
    }
    return {
      valid: true,
      port,
      state: stateStr,
      suggestedNodeId: sanitizeSuggestedNodeId(params.get("node_id") || ""),
    };
  }

  function isValidOAuthRedirectUri(rawUri) {
    const trimmed = String(rawUri || "").trim();
    if (!trimmed) {
      return false;
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    if (parsed.protocol === "https:") {
      return Boolean(parsed.hostname);
    }
    if (parsed.protocol === "http:") {
      const host = parsed.hostname.toLowerCase();
      return host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1";
    }
    return false;
  }

  function inferOAuthClientLabel(clientNameParam, redirectUri) {
    const explicit = String(clientNameParam || "").trim().slice(0, 80);
    if (explicit) {
      return explicit;
    }
    try {
      const host = new URL(redirectUri).hostname.toLowerCase();
      if (host.includes("claude")) {
        return "Claude";
      }
      if (host.includes("cursor")) {
        return "Cursor";
      }
      if (host.includes("openai") || host.includes("chatgpt")) {
        return "Codex / ChatGPT";
      }
      if (host === "127.0.0.1" || host === "localhost" || host === "[::1]" || host === "::1") {
        return "Local MCP Client";
      }
      return host.slice(0, 80);
    } catch {
      return "MCP Client";
    }
  }

  function parseOAuthRequestParams() {
    const params = getMergedRouteParams();
    const responseType = (params.get("response_type") || "").trim();
    const clientId = (params.get("client_id") || "").trim();
    const redirectUri = (params.get("redirect_uri") || "").trim();
    const state = params.get("state") || "";
    const codeChallenge = (params.get("code_challenge") || "").trim();
    const codeChallengeMethod = (params.get("code_challenge_method") || "").trim();
    const scope = (params.get("scope") || "mcp").trim() || "mcp";

    if (responseType && responseType !== "code") {
      return { valid: false, error: 'Unsupported response_type. Only "code" is accepted.' };
    }
    if (!clientId || clientId.length > 128) {
      return { valid: false, error: "Missing or invalid client_id parameter." };
    }
    if (codeChallengeMethod !== "S256") {
      return { valid: false, error: "PKCE code_challenge_method must be S256." };
    }
    if (!PKCE_CHALLENGE_PATTERN.test(codeChallenge)) {
      return {
        valid: false,
        error: "Missing or invalid PKCE code_challenge (expected 43 to 128 base64url characters).",
      };
    }
    if (!isValidOAuthRedirectUri(redirectUri)) {
      return {
        valid: false,
        error: "Invalid redirect_uri. Only https:// or loopback http:// redirect URIs are allowed.",
      };
    }

    return {
      valid: true,
      clientId,
      redirectUri,
      state,
      codeChallenge,
      codeChallengeMethod: "S256",
      scope,
      suggestedClientName: inferOAuthClientLabel(params.get("client_name"), redirectUri),
    };
  }

  function parseCanonicalOrigin(rawInput) {
    const trimmed = String(rawInput || "").trim();
    if (!trimmed || !/^https?:\/\//i.test(trimmed)) {
      return null;
    }
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      return null;
    }
    if (parsed.pathname && parsed.pathname !== "/") {
      return null;
    }
    const canonical = parsed.origin.toLowerCase();
    if (!CANONICAL_ORIGIN_PATTERN.test(canonical)) {
      return null;
    }
    if (
      (parsed.protocol === "http:" && canonical.endsWith(":80")) ||
      (parsed.protocol === "https:" && canonical.endsWith(":443"))
    ) {
      return null;
    }
    return canonical;
  }

  function generateCloudPolicyId() {
    if (window.crypto && typeof window.crypto.randomUUID === "function") {
      return `pol_cloud_${window.crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
    }
    const bytes = new Uint8Array(8);
    if (window.crypto && typeof window.crypto.getRandomValues === "function") {
      window.crypto.getRandomValues(bytes);
    } else {
      for (let i = 0; i < bytes.length; i += 1) {
        bytes[i] = Math.floor(Math.random() * 256);
      }
    }
    return `pol_cloud_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
  }

  function isSchemaUnavailableError(error) {
    if (!(error instanceof Error)) {
      return false;
    }
    return /does not exist|schema cache|404|could not find the table/i.test(error.message);
  }

  /* Zero-dependency Supabase Auth / PostgREST / RPC client helpers for the Hosted Beta Console. */
  async function fetchWithTimeout(url, options) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      return await window.fetch(url, {
        ...options,
        signal: controller.signal,
      });
    } finally {
      window.clearTimeout(timer);
    }
  }

  function extractApiError(payload, status) {
    if (payload && typeof payload === "object") {
      if (typeof payload.error_description === "string" && payload.error_description) {
        return payload.error_description;
      }
      if (typeof payload.msg === "string" && payload.msg) {
        return payload.msg;
      }
      if (typeof payload.message === "string" && payload.message) {
        return payload.message;
      }
      if (typeof payload.hint === "string" && payload.hint) {
        return payload.hint;
      }
    }
    return `Request failed (HTTP ${status}).`;
  }

  async function parseJsonSafe(response) {
    const text = await response.text();
    if (!text) {
      return null;
    }
    try {
      return JSON.parse(text);
    } catch {
      return { message: text };
    }
  }

  function getActiveEnvConfig() {
    const envConfig = CLOUD_ENVIRONMENTS[consoleState.env] || CLOUD_ENVIRONMENTS.prod;
    return {
      env: consoleState.env,
      label: envConfig.label,
      url: envConfig.url,
      publishableKey: getConfiguredPublishableKey(consoleState.env),
      hasBuiltInKey: Boolean(envConfig.publishableKey && envConfig.publishableKey.trim()),
    };
  }

  async function ensureFreshSession() {
    const session = consoleState.session;
    if (!session) {
      return null;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    if (typeof session.expires_at === "number" && session.expires_at - nowSec > 60) {
      return session;
    }
    if (!session.refresh_token) {
      return session;
    }
    const cfg = getActiveEnvConfig();
    if (!cfg.publishableKey) {
      return session;
    }
    try {
      const response = await fetchWithTimeout(`${cfg.url}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: {
          apikey: cfg.publishableKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ refresh_token: session.refresh_token }),
      });
      const data = await parseJsonSafe(response);
      if (!response.ok || !data || typeof data.access_token !== "string") {
        clearConsoleSession("Your session expired. Sign in again.");
        return null;
      }
      const refreshed = {
        access_token: data.access_token,
        refresh_token: data.refresh_token || session.refresh_token,
        expires_at:
          typeof data.expires_at === "number"
            ? data.expires_at
            : Math.floor(Date.now() / 1000) + (Number(data.expires_in) || 3600),
        user: {
          id: data.user?.id || session.user.id,
          email: data.user?.email || session.user.email,
        },
      };
      consoleState.session = refreshed;
      saveStoredSession(consoleState.env, refreshed);
      return refreshed;
    } catch {
      return session;
    }
  }

  async function supabaseRequest(path, options) {
    const cfg = getActiveEnvConfig();
    if (!cfg.publishableKey) {
      throw new Error("Enter the Supabase publishable/anon key for this environment first.");
    }
    const session = await ensureFreshSession();
    if (!session) {
      throw new Error("Sign in to access the Beta Console.");
    }
    const headers = {
      apikey: cfg.publishableKey,
      Authorization: `Bearer ${session.access_token}`,
      ...(options?.headers || {}),
    };
    const response = await fetchWithTimeout(`${cfg.url}${path}`, {
      method: options?.method || "GET",
      headers,
      body: options?.body,
    });
    const payload = await parseJsonSafe(response);
    if (response.status === 401) {
      clearConsoleSession("Session rejected or expired. Sign in again.");
      throw new Error("Session expired. Sign in again.");
    }
    if (!response.ok) {
      throw new Error(extractApiError(payload, response.status));
    }
    return payload;
  }

  function clearConsoleSession(message) {
    consoleState.session = null;
    consoleState.activePairingReveal = null;
    consoleState.nodes = [];
    consoleState.profiles = [];
    consoleState.approvals = [];
    consoleState.policies = [];
    consoleState.blockedOrigins = [];
    consoleState.oauthTokens = [];
    consoleState.confirmRevokeNodeId = null;
    consoleState.confirmPurge = false;
    consoleState.cliPairError = "";
    consoleState.cliPairSuccess = null;
    consoleState.oauthError = "";
    consoleState.grantNodeId = "";
    consoleState.exportSummary = "";
    saveStoredSession(consoleState.env, null);
    if (message) {
      consoleState.authMessage = message;
      consoleState.authTone = "warn";
    }
  }

  function isControlPlaneRoute(route) {
    return route === "console" || route === "oauth";
  }

  /* Check live Cloudflare Workers relay health with graceful CORS fallback. */
  async function checkRelayHealth() {
    consoleState.relayHealth = {
      status: "checking",
      label: "Checking relay...",
      detail: RELAY_HEALTH_URL,
      tone: "",
    };
    if (isControlPlaneRoute(currentRoute())) {
      render();
    }
    const started = performance.now();
    try {
      const response = await fetchWithTimeout(RELAY_HEALTH_URL, {
        method: "GET",
        cache: "no-store",
      });
      const elapsedMs = Math.max(1, Math.round(performance.now() - started));
      if (response.ok) {
        const data = await parseJsonSafe(response);
        const service = data && typeof data.service === "string" ? data.service : "hansonhub-relay";
        consoleState.relayHealth = {
          status: "online",
          label: `Relay online (${elapsedMs} ms)`,
          detail: `${service} returned HTTP ${response.status}.`,
          tone: "good",
        };
      } else {
        consoleState.relayHealth = {
          status: "degraded",
          label: `Relay HTTP ${response.status}`,
          detail: "Relay responded with a non-200 status.",
          tone: "warn",
        };
      }
    } catch {
      try {
        await fetchWithTimeout(RELAY_HEALTH_URL, {
          method: "GET",
          mode: "no-cors",
          cache: "no-store",
        });
        const elapsedMs = Math.max(1, Math.round(performance.now() - started));
        consoleState.relayHealth = {
          status: "reachable",
          label: `Relay reachable (${elapsedMs} ms)`,
          detail: "HTTPS endpoint answered; browser CORS hides the JSON body.",
          tone: "good",
        };
      } catch {
        consoleState.relayHealth = {
          status: "offline",
          label: "Relay unreachable",
          detail: "Could not reach hansonhub-relay.hansoncreation.workers.dev.",
          tone: "danger",
        };
      }
    }
    if (isControlPlaneRoute(currentRoute())) {
      render();
    }
  }

  /* Fetch RLS-scoped nodes, profiles, approvals, remote policies, blocked origins, and OAuth tokens. */
  async function loadConsoleData() {
    if (!consoleState.session) {
      return;
    }
    consoleState.loadingData = true;
    consoleState.dataError = "";
    render();
    try {
      const fetchNodes = async () => {
        try {
          return await supabaseRequest(
            "/rest/v1/nodes?select=id,name,platform,daemon_version,status,relay_tier,last_seen_at,created_at,revoked_at,pairing_token_expires_at&order=created_at.desc"
          );
        } catch (err) {
          if (err instanceof Error && /relay_tier|pairing_token_expires_at/i.test(err.message)) {
            return await supabaseRequest(
              "/rest/v1/nodes?select=id,name,platform,daemon_version,status,last_seen_at,created_at,revoked_at&order=created_at.desc"
            );
          }
          throw err;
        }
      };

      const fetchPolicies = async () => {
        try {
          return await supabaseRequest(
            "/rest/v1/node_policies?select=id,node_id,client_id,profile_id,origin,read_allowed,interact_mode,source,expires_at,created_at,updated_at,revoked_at&order=created_at.desc"
          );
        } catch (err) {
          if (err instanceof Error && /source|updated_at/i.test(err.message)) {
            return await supabaseRequest(
              "/rest/v1/node_policies?select=id,node_id,client_id,profile_id,origin,read_allowed,interact_mode,expires_at,created_at,revoked_at&order=created_at.desc"
            );
          }
          throw err;
        }
      };

      const fetchBlockedOrigins = async () => {
        try {
          return await supabaseRequest(
            "/rest/v1/node_blocked_origins?select=node_id,client_id,profile_id,origin,resource_types,hit_count,last_seen_at&order=last_seen_at.desc"
          );
        } catch (err) {
          if (isSchemaUnavailableError(err)) {
            return [];
          }
          throw err;
        }
      };

      const fetchOAuthTokens = async () => {
        try {
          return await supabaseRequest(
            "/rest/v1/oauth_access_tokens?select=id,token_prefix,node_id,oauth_client_id,mcp_client_id,client_name,scope,expires_at,revoked_at,created_at&order=created_at.desc"
          );
        } catch (err) {
          if (isSchemaUnavailableError(err)) {
            return [];
          }
          throw err;
        }
      };

      const [nodes, profiles, approvals, policies, blockedOrigins, oauthTokens] = await Promise.all([
        fetchNodes(),
        supabaseRequest(
          "/rest/v1/node_profiles?select=node_id,profile_id,display_name,health_status,last_health_check_at,updated_at&order=updated_at.desc"
        ),
        supabaseRequest(
          "/rest/v1/approval_requests?status=eq.pending&select=id,node_id,client_id,profile_id,origin,action_type,target_summary,status,expires_at,created_at&order=created_at.desc"
        ),
        fetchPolicies(),
        fetchBlockedOrigins(),
        fetchOAuthTokens(),
      ]);
      consoleState.nodes = Array.isArray(nodes) ? nodes : [];
      consoleState.profiles = Array.isArray(profiles) ? profiles : [];
      consoleState.approvals = Array.isArray(approvals) ? approvals : [];
      consoleState.policies = Array.isArray(policies) ? policies : [];
      consoleState.blockedOrigins = Array.isArray(blockedOrigins) ? blockedOrigins : [];
      consoleState.oauthTokens = Array.isArray(oauthTokens) ? oauthTokens : [];

      const activeNodes = consoleState.nodes.filter((node) => node.status !== "revoked");
      if (
        !consoleState.grantNodeId ||
        !activeNodes.some((node) => node.id === consoleState.grantNodeId)
      ) {
        consoleState.grantNodeId = activeNodes[0]?.id || "";
      }
    } catch (error) {
      consoleState.dataError =
        error instanceof Error ? error.message : "Failed to load Beta Console data.";
    } finally {
      consoleState.loadingData = false;
      if (isControlPlaneRoute(currentRoute())) {
        render();
      }
    }
  }

  async function handleAuthSubmit(form) {
    const cfg = getActiveEnvConfig();
    const formData = new FormData(form);
    const email = String(formData.get("email") || "").trim();
    const password = String(formData.get("password") || "");
    let publishableKey = cfg.publishableKey;

    if (!cfg.hasBuiltInKey) {
      const enteredKey = String(formData.get("publishableKey") || "").trim();
      if (enteredKey) {
        if (isForbiddenSecretKey(enteredKey)) {
          consoleState.authMessage =
            "Rejected secret or service_role key. Use the public Supabase publishable/anon key only.";
          consoleState.authTone = "danger";
          render();
          return;
        }
        publishableKey = enteredKey;
        saveSessionPublishableKey(consoleState.env, enteredKey);
      }
    }

    if (!publishableKey) {
      consoleState.authMessage =
        "Provide the Supabase publishable/anon key for this environment before signing in.";
      consoleState.authTone = "warn";
      render();
      return;
    }
    if (!email || !password) {
      consoleState.authMessage = "Enter both email and password.";
      consoleState.authTone = "warn";
      render();
      return;
    }

    consoleState.authBusy = true;
    consoleState.authMessage = "";
    consoleState.authTone = "";
    render();

    const isSignUp = consoleState.authMode === "signup";
    const endpoint = isSignUp
      ? `${cfg.url}/auth/v1/signup`
      : `${cfg.url}/auth/v1/token?grant_type=password`;

    try {
      const response = await fetchWithTimeout(endpoint, {
        method: "POST",
        headers: {
          apikey: publishableKey,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email, password }),
      });
      const payload = await parseJsonSafe(response);
      if (!response.ok) {
        consoleState.authMessage = extractApiError(payload, response.status);
        consoleState.authTone = "danger";
        return;
      }
      if (payload && typeof payload.access_token === "string" && payload.access_token) {
        const nextSession = {
          access_token: payload.access_token,
          refresh_token: payload.refresh_token || "",
          expires_at:
            typeof payload.expires_at === "number"
              ? payload.expires_at
              : Math.floor(Date.now() / 1000) + (Number(payload.expires_in) || 3600),
          user: {
            id: payload.user?.id || "",
            email: payload.user?.email || email,
          },
        };
        consoleState.session = nextSession;
        saveStoredSession(consoleState.env, nextSession);
        consoleState.notice = isSignUp ? "Account created and signed in." : "Signed in.";
        consoleState.noticeTone = "good";
        feedbackRegion.textContent = "Signed in to Hosted Beta Console.";
        await loadConsoleData();
        return;
      }
      if (isSignUp) {
        consoleState.authMode = "signin";
        consoleState.authMessage =
          "Account created. Check your inbox to confirm your email, then sign in.";
        consoleState.authTone = "good";
      } else {
        consoleState.authMessage = "Sign-in response did not contain a session token.";
        consoleState.authTone = "danger";
      }
    } catch (error) {
      consoleState.authMessage =
        error instanceof Error ? error.message : "Authentication request failed.";
      consoleState.authTone = "danger";
    } finally {
      consoleState.authBusy = false;
      if (isControlPlaneRoute(currentRoute())) {
        render();
      }
    }
  }

  async function handleSignOut() {
    const cfg = getActiveEnvConfig();
    const token = consoleState.session?.access_token;
    if (token && cfg.publishableKey) {
      try {
        await fetchWithTimeout(`${cfg.url}/auth/v1/logout`, {
          method: "POST",
          headers: {
            apikey: cfg.publishableKey,
            Authorization: `Bearer ${token}`,
          },
        });
      } catch {
        // Proceed with local tab logout even if remote revoke fails.
      }
    }
    clearConsoleSession("Signed out. Session removed from this tab.");
    consoleState.authTone = "good";
    feedbackRegion.textContent = "Signed out.";
    render();
  }

  async function handlePairNodeSubmit(form) {
    const formData = new FormData(form);
    const nodeId = String(formData.get("nodeId") || "").trim().toLowerCase();
    const name = String(formData.get("name") || "").trim();
    const platform = String(formData.get("platform") || "windows").trim();
    const ttlRaw = Number(formData.get("ttlHours") || 720);
    const ttlHours = Number.isFinite(ttlRaw) ? Math.min(8760, Math.max(1, Math.round(ttlRaw))) : 720;

    if (!NODE_ID_PATTERN.test(nodeId)) {
      consoleState.notice =
        "Node ID must start with a lowercase letter or digit and use only a-z, 0-9, -, or _ (max 64 chars).";
      consoleState.noticeTone = "danger";
      render();
      return;
    }
    if (!name) {
      consoleState.notice = "Enter a display name for this node.";
      consoleState.noticeTone = "danger";
      render();
      return;
    }

    consoleState.pairBusy = true;
    consoleState.notice = "";
    render();
    try {
      const data = await supabaseRequest("/rest/v1/rpc/issue_node_pairing_token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_node_id: nodeId,
          p_name: name,
          p_platform: platform,
          p_daemon_version: "0.1.0",
          p_ttl_hours: ttlHours,
        }),
      });
      if (!data || typeof data.pairing_token !== "string") {
        throw new Error("Pairing RPC did not return a pairing token.");
      }
      consoleState.activePairingReveal = {
        nodeId: data.node_id || nodeId,
        name,
        token: data.pairing_token,
        expiresAt: data.expires_at || "",
        relayTier: data.relay_tier || "free",
        mode: "issued",
      };
      consoleState.notice = `Pairing token issued for ${data.node_id || nodeId}. Copy it before dismissing.`;
      consoleState.noticeTone = "good";
      feedbackRegion.textContent = `Pairing token issued for ${data.node_id || nodeId}.`;
      await loadConsoleData();
    } catch (error) {
      consoleState.notice =
        error instanceof Error ? error.message : "Could not issue node pairing token.";
      consoleState.noticeTone = "danger";
    } finally {
      consoleState.pairBusy = false;
      if (currentRoute() === "console") {
        render();
      }
    }
  }

  async function handleRotateNodeToken(nodeId, nodeName) {
    if (consoleState.rotatingNodeId) {
      return;
    }
    consoleState.rotatingNodeId = nodeId;
    consoleState.notice = "";
    render();
    try {
      const data = await supabaseRequest("/rest/v1/rpc/rotate_node_pairing_token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_node_id: nodeId,
          p_ttl_hours: 720,
        }),
      });
      if (!data || typeof data.pairing_token !== "string") {
        throw new Error("Rotate RPC did not return a new pairing token.");
      }
      consoleState.activePairingReveal = {
        nodeId: data.node_id || nodeId,
        name: nodeName || nodeId,
        token: data.pairing_token,
        expiresAt: data.expires_at || "",
        relayTier: data.relay_tier || "free",
        mode: "rotated",
      };
      consoleState.notice = `Rotated pairing token for ${nodeId}. Update your daemon before dismissing.`;
      consoleState.noticeTone = "good";
      feedbackRegion.textContent = `Rotated pairing token for ${nodeId}.`;
      await loadConsoleData();
    } catch (error) {
      consoleState.notice =
        error instanceof Error ? error.message : "Could not rotate node pairing token.";
      consoleState.noticeTone = "danger";
    } finally {
      consoleState.rotatingNodeId = null;
      if (currentRoute() === "console") {
        render();
      }
    }
  }

  async function handleRevokeNode(nodeId) {
    if (consoleState.revokingNodeId) {
      return;
    }
    consoleState.revokingNodeId = nodeId;
    consoleState.notice = "";
    render();
    try {
      await supabaseRequest(`/rest/v1/nodes?id=eq.${encodeURIComponent(nodeId)}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify({ status: "revoked" }),
      });
      if (consoleState.activePairingReveal?.nodeId === nodeId) {
        consoleState.activePairingReveal = null;
      }
      consoleState.confirmRevokeNodeId = null;
      consoleState.notice = `Node ${nodeId} revoked permanently.`;
      consoleState.noticeTone = "warn";
      feedbackRegion.textContent = `Node ${nodeId} revoked.`;
      await loadConsoleData();
    } catch (error) {
      consoleState.notice =
        error instanceof Error ? error.message : "Could not revoke node.";
      consoleState.noticeTone = "danger";
    } finally {
      consoleState.revokingNodeId = null;
      if (currentRoute() === "console") {
        render();
      }
    }
  }

  async function handleApprovalDecision(approvalId, decision) {
    if (consoleState.decidingApprovalId) {
      return;
    }
    consoleState.decidingApprovalId = approvalId;
    consoleState.notice = "";
    render();
    try {
      await supabaseRequest(
        `/rest/v1/approval_requests?id=eq.${encodeURIComponent(approvalId)}&status=eq.pending`,
        {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Prefer: "return=representation",
          },
          body: JSON.stringify({ status: decision }),
        }
      );
      consoleState.notice = `Approval ${approvalId} marked ${decision}.`;
      consoleState.noticeTone = decision === "approved" ? "good" : "warn";
      feedbackRegion.textContent = `Write request ${decision}.`;
      await loadConsoleData();
    } catch (error) {
      consoleState.notice =
        error instanceof Error ? error.message : "Could not update approval request.";
      consoleState.noticeTone = "danger";
    } finally {
      consoleState.decidingApprovalId = null;
      if (currentRoute() === "console") {
        render();
      }
    }
  }

  async function handlePrivacyExport() {
    if (consoleState.exportBusy) {
      return;
    }
    consoleState.exportBusy = true;
    consoleState.notice = "";
    render();
    try {
      const data = await supabaseRequest("/rest/v1/rpc/export_operator_privacy_data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const serialized = JSON.stringify(data, null, 2);
      const blob = new Blob([serialized], { type: "application/json;charset=utf-8" });
      const blobUrl = URL.createObjectURL(blob);
      const stamp = new Date().toISOString().slice(0, 10);
      const link = document.createElement("a");
      link.href = blobUrl;
      link.download = `hansonhub-privacy-export-${stamp}.json`;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 2000);

      const nodeCount = Array.isArray(data?.nodes) ? data.nodes.length : 0;
      const auditCount = Array.isArray(data?.audit_events) ? data.audit_events.length : 0;
      consoleState.exportSummary = `Downloaded JSON export (${nodeCount} nodes, ${auditCount} recent audit rows). Pairing token hashes are excluded.`;
      consoleState.notice = "Privacy export downloaded.";
      consoleState.noticeTone = "good";
      feedbackRegion.textContent = "Privacy export downloaded.";
    } catch (error) {
      consoleState.notice =
        error instanceof Error ? error.message : "Could not export operator privacy data.";
      consoleState.noticeTone = "danger";
    } finally {
      consoleState.exportBusy = false;
      if (currentRoute() === "console") {
        render();
      }
    }
  }

  async function handlePrivacyPurge() {
    if (consoleState.purgeBusy) {
      return;
    }
    consoleState.purgeBusy = true;
    consoleState.notice = "";
    render();
    try {
      const data = await supabaseRequest("/rest/v1/rpc/purge_operator_control_data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const purgedNodes = typeof data?.purged_nodes === "number" ? data.purged_nodes : 0;
      consoleState.activePairingReveal = null;
      consoleState.confirmPurge = false;
      consoleState.notice = `Purged ${purgedNodes} paired node record(s) and cascaded cloud metadata.`;
      consoleState.noticeTone = "warn";
      feedbackRegion.textContent = "Control-plane data purged.";
      await loadConsoleData();
    } catch (error) {
      consoleState.notice =
        error instanceof Error ? error.message : "Could not purge control-plane data.";
      consoleState.noticeTone = "danger";
    } finally {
      consoleState.purgeBusy = false;
      if (currentRoute() === "console") {
        render();
      }
    }
  }

  /* Authorize a local CLI login callback by issuing a node token and posting it to 127.0.0.1. */
  async function handleCliPairSubmit(form) {
    if (consoleState.cliPairBusy) {
      return;
    }
    const cliParams = parseCliPairingParams();
    if (!cliParams || !cliParams.valid) {
      consoleState.cliPairError = cliParams?.error || "CLI pairing parameters are missing.";
      render();
      return;
    }

    const formData = new FormData(form);
    const nodeId = String(formData.get("nodeId") || "").trim().toLowerCase();
    const rawName = String(formData.get("name") || "").trim();
    const name = rawName || nodeId;
    const platform = String(formData.get("platform") || detectBrowserPlatform()).trim() || "unknown";

    if (!NODE_ID_PATTERN.test(nodeId)) {
      consoleState.cliPairError =
        "Node ID must start with a lowercase letter or digit and use only a-z, 0-9, -, or _ (max 64 chars).";
      render();
      return;
    }

    consoleState.cliPairBusy = true;
    consoleState.cliPairError = "";
    render();

    let pairingToken = "";
    try {
      const cfg = getActiveEnvConfig();
      const freshSession = await ensureFreshSession();
      if (!freshSession) {
        throw new Error("Sign in to authorize this local computer.");
      }

      const data = await supabaseRequest("/rest/v1/rpc/issue_node_pairing_token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_node_id: nodeId,
          p_name: name,
          p_platform: platform,
          p_daemon_version: "0.1.0",
          p_ttl_hours: 720,
        }),
      });
      if (!data || typeof data.pairing_token !== "string" || !data.pairing_token) {
        throw new Error("Pairing RPC did not return a pairing token.");
      }
      const resolvedNodeId = data.node_id || nodeId;
      pairingToken = data.pairing_token;
      data.pairing_token = "";

      const callbackUrl = `http://127.0.0.1:${cliParams.port}/callback`;
      const callbackResponse = await fetchWithTimeout(callbackUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          state: cliParams.state,
          nodeId: resolvedNodeId,
          pairingToken,
          relayUrl: RELAY_BASE_URL,
          supabaseUrl: cfg.url,
          supabaseAnonKey: cfg.publishableKey,
          accessToken: freshSession.access_token,
        }),
      });
      if (!callbackResponse.ok) {
        const callbackBody = await parseJsonSafe(callbackResponse);
        throw new Error(
          extractApiError(callbackBody, callbackResponse.status) +
            " Re-run hansonhub login if the CLI listener expired."
        );
      }

      consoleState.cliPairSuccess = {
        state: cliParams.state,
        nodeId: resolvedNodeId,
      };
      consoleState.notice = `Local computer ${resolvedNodeId} paired via CLI callback.`;
      consoleState.noticeTone = "good";
      feedbackRegion.textContent = "Local computer paired. You can close this tab and run hansonhub up.";
      await loadConsoleData();
    } catch (error) {
      consoleState.cliPairError =
        error instanceof Error
          ? error.message
          : "Could not complete local CLI pairing. Confirm hansonhub login is still running.";
    } finally {
      pairingToken = "";
      consoleState.cliPairBusy = false;
      if (currentRoute() === "console") {
        render();
      }
    }
  }

  /* OAuth 2.1 consent approval: mint a short-lived PKCE code and redirect back to the client. */
  async function handleOAuthAuthorize(form) {
    if (consoleState.oauthBusy) {
      return;
    }
    const oauthParams = parseOAuthRequestParams();
    if (!oauthParams.valid) {
      consoleState.oauthError = oauthParams.error;
      render();
      return;
    }

    const formData = new FormData(form);
    const nodeId = String(formData.get("nodeId") || "").trim().toLowerCase();
    const clientName = String(formData.get("clientName") || "").trim();

    if (!NODE_ID_PATTERN.test(nodeId)) {
      consoleState.oauthError = "Select a valid paired node before authorizing.";
      render();
      return;
    }
    if (!clientName || clientName.length > 80) {
      consoleState.oauthError = "Enter a client label between 1 and 80 characters.";
      render();
      return;
    }

    consoleState.oauthBusy = true;
    consoleState.oauthError = "";
    render();
    try {
      const data = await supabaseRequest("/rest/v1/rpc/create_oauth_authorization_code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          p_node_id: nodeId,
          p_oauth_client_id: oauthParams.clientId,
          p_client_name: clientName,
          p_redirect_uri: oauthParams.redirectUri,
          p_code_challenge: oauthParams.codeChallenge,
          p_scope: oauthParams.scope,
        }),
      });
      if (!data || typeof data.code !== "string" || !data.code) {
        throw new Error("Authorization server did not return an authorization code.");
      }

      const redirectUrl = new URL(oauthParams.redirectUri);
      redirectUrl.searchParams.set("code", data.code);
      if (oauthParams.state) {
        redirectUrl.searchParams.set("state", oauthParams.state);
      }
      feedbackRegion.textContent = "Authorized. Redirecting back to your MCP client.";
      window.location.assign(redirectUrl.toString());
    } catch (error) {
      consoleState.oauthError =
        error instanceof Error ? error.message : "Could not authorize MCP client.";
      consoleState.oauthBusy = false;
      if (currentRoute() === "oauth") {
        render();
      }
    }
  }

  function handleOAuthCancel() {
    const oauthParams = parseOAuthRequestParams();
    if (!oauthParams.valid) {
      return;
    }
    const redirectUrl = new URL(oauthParams.redirectUri);
    redirectUrl.searchParams.set("error", "access_denied");
    if (oauthParams.state) {
      redirectUrl.searchParams.set("state", oauthParams.state);
    }
    window.location.assign(redirectUrl.toString());
  }

  /* Add a cloud-sourced canonical origin policy row synced back to the target daemon. */
  async function handleAddGrantSubmit(form) {
    if (consoleState.grantBusy) {
      return;
    }
    const formData = new FormData(form);
    const nodeId = String(formData.get("nodeId") || "").trim().toLowerCase();
    const profileId = String(formData.get("profileId") || "").trim();
    const clientId = String(formData.get("clientId") || "").trim();
    const canonicalOrigin = parseCanonicalOrigin(formData.get("origin"));
    const readAllowed = formData.get("readAllowed") === "on";
    const interactMode = String(formData.get("interactMode") || "deny").trim();

    if (!NODE_ID_PATTERN.test(nodeId)) {
      consoleState.notice = "Select a valid paired node for the origin grant.";
      consoleState.noticeTone = "danger";
      render();
      return;
    }
    if (!SAFE_ID_PATTERN.test(profileId)) {
      consoleState.notice =
        "Choose a synced browser profile ID (start your daemon with hansonhub up to sync profiles).";
      consoleState.noticeTone = "danger";
      render();
      return;
    }
    if (!SAFE_ID_PATTERN.test(clientId)) {
      consoleState.notice =
        "Enter a valid MCP client ID (letters, digits, dot, underscore, colon, or hyphen).";
      consoleState.noticeTone = "danger";
      render();
      return;
    }
    if (!canonicalOrigin) {
      consoleState.notice =
        "Enter a valid canonical origin only, such as https://vendor.example (no path, query, or default port).";
      consoleState.noticeTone = "danger";
      render();
      return;
    }
    if (interactMode !== "deny" && interactMode !== "approve" && interactMode !== "allow") {
      consoleState.notice = "Interact mode must be deny, approve, or allow.";
      consoleState.noticeTone = "danger";
      render();
      return;
    }

    consoleState.grantBusy = true;
    consoleState.notice = "";
    render();
    try {
      await supabaseRequest("/rest/v1/node_policies", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify({
          id: generateCloudPolicyId(),
          node_id: nodeId,
          client_id: clientId,
          profile_id: profileId,
          origin: canonicalOrigin,
          read_allowed: readAllowed,
          interact_mode: interactMode,
          source: "cloud",
          updated_at: new Date().toISOString(),
        }),
      });
      consoleState.grantNodeId = nodeId;
      consoleState.notice = `Added remote grant for ${canonicalOrigin} on ${nodeId}.`;
      consoleState.noticeTone = "good";
      feedbackRegion.textContent = `Origin grant added for ${canonicalOrigin}.`;
      await loadConsoleData();
    } catch (error) {
      consoleState.notice =
        error instanceof Error ? error.message : "Could not add remote origin grant.";
      consoleState.noticeTone = "danger";
    } finally {
      consoleState.grantBusy = false;
      if (currentRoute() === "console") {
        render();
      }
    }
  }

  /* Revoke a remote origin policy by stamping revoked_at and marking source=cloud for daemon sync. */
  async function handleRevokePolicy(policyId) {
    if (consoleState.revokingPolicyId) {
      return;
    }
    consoleState.revokingPolicyId = policyId;
    consoleState.notice = "";
    render();
    const nowIso = new Date().toISOString();
    try {
      try {
        await supabaseRequest(`/rest/v1/node_policies?id=eq.${encodeURIComponent(policyId)}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Prefer: "return=representation",
          },
          body: JSON.stringify({
            revoked_at: nowIso,
            source: "cloud",
            updated_at: nowIso,
          }),
        });
      } catch (err) {
        if (err instanceof Error && /source|updated_at/i.test(err.message)) {
          await supabaseRequest(`/rest/v1/node_policies?id=eq.${encodeURIComponent(policyId)}`, {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              Prefer: "return=representation",
            },
            body: JSON.stringify({ revoked_at: nowIso }),
          });
        } else {
          throw err;
        }
      }
      consoleState.notice = `Revoked origin grant ${policyId}.`;
      consoleState.noticeTone = "warn";
      feedbackRegion.textContent = "Origin grant revoked.";
      await loadConsoleData();
    } catch (error) {
      consoleState.notice =
        error instanceof Error ? error.message : "Could not revoke origin grant.";
      consoleState.noticeTone = "danger";
    } finally {
      consoleState.revokingPolicyId = null;
      if (currentRoute() === "console") {
        render();
      }
    }
  }

  /* 1-click allow read-only for a blocked SPA companion origin and delete the blocked notice row. */
  async function handleAllowBlockedOrigin(nodeId, clientId, profileId, origin) {
    const key = `${nodeId}|${clientId}|${profileId}|${origin}`;
    if (consoleState.allowingBlockedKey) {
      return;
    }
    const canonicalOrigin = parseCanonicalOrigin(origin);
    if (!canonicalOrigin) {
      consoleState.notice = "Blocked origin is not a valid canonical origin.";
      consoleState.noticeTone = "danger";
      render();
      return;
    }
    consoleState.allowingBlockedKey = key;
    consoleState.notice = "";
    render();
    try {
      await supabaseRequest("/rest/v1/node_policies", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Prefer: "return=representation",
        },
        body: JSON.stringify({
          id: generateCloudPolicyId(),
          node_id: nodeId,
          client_id: clientId,
          profile_id: profileId,
          origin: canonicalOrigin,
          read_allowed: true,
          interact_mode: "deny",
          source: "cloud",
          updated_at: new Date().toISOString(),
        }),
      });
      await supabaseRequest(
        `/rest/v1/node_blocked_origins?node_id=eq.${encodeURIComponent(nodeId)}&client_id=eq.${encodeURIComponent(clientId)}&profile_id=eq.${encodeURIComponent(profileId)}&origin=eq.${encodeURIComponent(canonicalOrigin)}`,
        { method: "DELETE" }
      );
      consoleState.notice = `Allowed read-only access for companion origin ${canonicalOrigin}.`;
      consoleState.noticeTone = "good";
      feedbackRegion.textContent = `Allowed read-only access for ${canonicalOrigin}.`;
      await loadConsoleData();
    } catch (error) {
      consoleState.notice =
        error instanceof Error ? error.message : "Could not allow blocked companion origin.";
      consoleState.noticeTone = "danger";
    } finally {
      consoleState.allowingBlockedKey = null;
      if (currentRoute() === "console") {
        render();
      }
    }
  }

  /* Revoke an OAuth 2.1 access token via the authenticated revoke_oauth_token RPC. */
  async function handleRevokeOAuthToken(tokenId, clientName) {
    if (consoleState.revokingOAuthTokenId) {
      return;
    }
    consoleState.revokingOAuthTokenId = tokenId;
    consoleState.notice = "";
    render();
    try {
      await supabaseRequest("/rest/v1/rpc/revoke_oauth_token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ p_token_id: tokenId }),
      });
      consoleState.notice = `Revoked OAuth client token for ${clientName || tokenId}.`;
      consoleState.noticeTone = "warn";
      feedbackRegion.textContent = "OAuth client token revoked.";
      await loadConsoleData();
    } catch (error) {
      consoleState.notice =
        error instanceof Error ? error.message : "Could not revoke OAuth client token.";
      consoleState.noticeTone = "danger";
    } finally {
      consoleState.revokingOAuthTokenId = null;
      if (currentRoute() === "console") {
        render();
      }
    }
  }

  /* Build copyable CLI setup snippets from the transient in-memory pairing reveal. */
  function buildPairingConfigSnippet(reveal) {
    return [
      `hansonhub config set relayUrl ${RELAY_BASE_URL}`,
      `hansonhub config set relayNodeId ${reveal.nodeId}`,
      `hansonhub config set relaySecret ${reveal.token}`,
      "hansonhub up",
    ].join("\n");
  }

  function buildPairingCliSnippet(reveal) {
    const safeName = reveal.name.replace(/"/g, '\\"');
    return `hansonhub pair --node-id ${reveal.nodeId} --name "${safeName}" --relay-url ${RELAY_BASE_URL}`;
  }

  function buildRelayHealthBar() {
    const rh = consoleState.relayHealth;
    return el(
      "div",
      { className: "panel console-toolbar" },
      el(
        "div",
        { className: "console-toolbar-group" },
        el("span", { className: "eyebrow", text: "Control plane" }),
        segmentedEl(
          "Supabase environment",
          [
            ["prod", "Production"],
            ["qa", "QA"],
          ],
          consoleState.env,
          "consoleEnv"
        )
      ),
      el(
        "div",
        { className: "console-toolbar-group" },
        badgeEl(rh.label, rh.tone),
        el("button", {
          className: "button small",
          text: rh.status === "checking" ? "Checking..." : "Check relay",
          attrs: { type: "button", disabled: rh.status === "checking" },
          dataset: { consoleAction: "check-relay" },
        }),
        el(
          "a",
          {
            className: "text-link",
            attrs: {
              href: RELAY_HEALTH_URL,
              target: "_blank",
              rel: "noopener noreferrer",
            },
          },
          "Relay /health ",
          el("span", { text: "\u2197", attrs: { "aria-hidden": "true" } })
        )
      )
    );
  }

  function buildConsoleAuthView() {
    const cfg = getActiveEnvConfig();
    const isSignUp = consoleState.authMode === "signup";
    return el(
      "div",
      { className: "page-columns" },
      panelEl(isSignUp ? "Create beta operator account" : "Sign in to Beta Console", [
        segmentedEl(
          "Authentication mode",
          [
            ["signin", "Sign in"],
            ["signup", "Sign up"],
          ],
          consoleState.authMode,
          "authMode"
        ),
        consoleState.authMessage
          ? el("p", {
              className: consoleState.authTone
                ? `console-notice ${consoleState.authTone}`
                : "console-notice",
              text: consoleState.authMessage,
              attrs: { role: "status" },
            })
          : null,
        el(
          "form",
          { className: "console-form", dataset: { consoleForm: "auth" } },
          !cfg.hasBuiltInKey
            ? el(
                "div",
                { className: "field" },
                el("label", {
                  text: `Supabase publishable / anon key (${cfg.label})`,
                  attrs: { for: "console-pubkey" },
                }),
                el("input", {
                  id: "console-pubkey",
                  attrs: {
                    name: "publishableKey",
                    type: "password",
                    autocomplete: "off",
                    placeholder: "sb_publishable_... or anon JWT",
                    value: cfg.publishableKey,
                    required: true,
                  },
                }),
                el("p", {
                  className: "field-hint",
                  text: "Stored in sessionStorage for this tab only. Public client key only; service_role keys are blocked.",
                })
              )
            : null,
          el(
            "div",
            { className: "field" },
            el("label", { text: "Email", attrs: { for: "console-email" } }),
            el("input", {
              id: "console-email",
              attrs: {
                name: "email",
                type: "email",
                autocomplete: "email",
                placeholder: "you@example.com",
                required: true,
              },
            })
          ),
          el(
            "div",
            { className: "field" },
            el("label", { text: "Password", attrs: { for: "console-password" } }),
            el("input", {
              id: "console-password",
              attrs: {
                name: "password",
                type: "password",
                autocomplete: isSignUp ? "new-password" : "current-password",
                minlength: 8,
                placeholder: "At least 8 characters",
                required: true,
              },
            })
          ),
          el(
            "div",
            { className: "actions" },
            el("button", {
              className: "button primary",
              text: consoleState.authBusy
                ? "Working..."
                : isSignUp
                  ? "Create account"
                  : "Sign in",
              attrs: { type: "submit", disabled: consoleState.authBusy },
            })
          )
        ),
      ]),
      panelEl("Session and data boundary", [
        factsEl([
          ["Project", el("code", { text: cfg.url })],
          ["Session storage", "sessionStorage only (cleared when you close this tab, never localStorage)."],
          [
            "What stays local",
            "Browser cookies, site storage, vault credentials, and full page bodies stay on your workstation.",
          ],
          [
            "Relay endpoint",
            el("code", { text: RELAY_BASE_URL }),
          ],
        ]),
      ])
    );
  }

  function buildOneTimeTokenReveal(reveal) {
    return el(
      "section",
      {
        className: "panel token-reveal",
        attrs: { "aria-labelledby": "token-reveal-heading", role: "region" },
      },
      el(
        "div",
        { className: "node-head" },
        el(
          "div",
          null,
          el("p", { className: "eyebrow", text: "Shown once only" }),
          el("h2", {
            id: "token-reveal-heading",
            text:
              reveal.mode === "rotated"
                ? `Rotated token for ${reveal.nodeId}`
                : `Pairing token for ${reveal.nodeId}`,
          })
        ),
        el("button", {
          className: "button small danger",
          text: "Dismiss token",
          attrs: { type: "button" },
          dataset: { consoleAction: "dismiss-token" },
        })
      ),
      el("p", {
        className: "muted",
        text: `Copy this one-time token now. Dismissing clears it immediately from memory and the page. Tier: ${reveal.relayTier}. Expires: ${formatTimestamp(reveal.expiresAt)}.`,
      }),
      el(
        "div",
        { className: "panel terminal terminal-wrap" },
        el(
          "div",
          { className: "bar" },
          el("span", { text: "One-time node pairing token" }),
          el("button", {
            className: "button small",
            text: "Copy token",
            attrs: { type: "button" },
            dataset: { consoleCopy: "token", copyLabel: "Copy token" },
          })
        ),
        el("pre", null, el("code", { text: reveal.token }))
      ),
      el(
        "div",
        { className: "panel terminal terminal-wrap" },
        el(
          "div",
          { className: "bar" },
          el("span", { text: "Configure local daemon (hansonhub config)" }),
          el("button", {
            className: "button small",
            text: "Copy commands",
            attrs: { type: "button" },
            dataset: { consoleCopy: "config", copyLabel: "Copy commands" },
          })
        ),
        el("pre", null, el("code", { text: buildPairingConfigSnippet(reveal) }))
      ),
      el(
        "div",
        { className: "panel terminal terminal-wrap" },
        el(
          "div",
          { className: "bar" },
          el("span", { text: "Or pair directly from CLI (when HANSONHUB_ACCESS_TOKEN is set)" }),
          el("button", {
            className: "button small",
            text: "Copy command",
            attrs: { type: "button" },
            dataset: { consoleCopy: "pair", copyLabel: "Copy command" },
          })
        ),
        el("pre", null, el("code", { text: buildPairingCliSnippet(reveal) }))
      )
    );
  }

  function buildPairedNodesPanel() {
    const profilesByNode = new Map();
    for (const profile of consoleState.profiles) {
      const existing = profilesByNode.get(profile.node_id) || [];
      existing.push(profile);
      profilesByNode.set(profile.node_id, existing);
    }

    const content = [];
    if (consoleState.loadingData && consoleState.nodes.length === 0) {
      content.push(el("p", { className: "muted", text: "Loading paired nodes and profiles..." }));
    } else if (consoleState.nodes.length === 0) {
      content.push(
        el("p", {
          className: "muted",
          text: "No paired nodes yet. Issue a one-time pairing token in the form to connect your first daemon.",
        })
      );
    } else {
      content.push(
        el(
          "div",
          { className: "node-list" },
          consoleState.nodes.map((node) => {
            const isRevoked = node.status === "revoked";
            const statusTone =
              node.status === "online" ? "good" : isRevoked ? "danger" : "warn";
            const tierLabel = node.relay_tier ? `tier: ${node.relay_tier}` : "tier: free";
            const nodeProfiles = profilesByNode.get(node.id) || [];
            const confirmingRevoke = consoleState.confirmRevokeNodeId === node.id;

            return el(
              "article",
              { className: "node-card" },
              el(
                "div",
                { className: "node-head" },
                el(
                  "div",
                  null,
                  el("h3", { text: node.name || node.id }),
                  el("code", { className: "muted", text: node.id })
                ),
                el(
                  "div",
                  { className: "actions" },
                  badgeEl(node.status || "offline", statusTone),
                  badgeEl(tierLabel, node.relay_tier && node.relay_tier !== "free" ? "good" : "")
                )
              ),
              el(
                "div",
                { className: "node-meta" },
                el("span", { text: `Platform: ${node.platform || "unknown"}` }),
                el("span", { text: `Daemon: ${node.daemon_version || "0.1.0"}` }),
                el("span", { text: `Last seen: ${formatTimestamp(node.last_seen_at)}` }),
                node.pairing_token_expires_at
                  ? el("span", {
                      text: `Token expires: ${formatTimestamp(node.pairing_token_expires_at)}`,
                    })
                  : null
              ),
              nodeProfiles.length > 0
                ? el(
                    "div",
                    { className: "profile-chip-list" },
                    nodeProfiles.map((prof) => {
                      const healthTone =
                        prof.health_status === "authenticated"
                          ? "good"
                          : prof.health_status === "needs_reauth"
                            ? "warn"
                            : prof.health_status === "browser_stopped"
                              ? "danger"
                              : "";
                      return el(
                        "div",
                        { className: "profile-chip" },
                        el("strong", { text: prof.display_name || prof.profile_id }),
                        badgeEl(prof.health_status || "unknown", healthTone)
                      );
                    })
                  )
                : el("p", {
                    className: "field-hint",
                    text: "No synced browser profiles reported for this node yet.",
                  }),
              !isRevoked
                ? el(
                    "div",
                    { className: "actions" },
                    el("button", {
                      className: "button small",
                      text:
                        consoleState.rotatingNodeId === node.id
                          ? "Rotating..."
                          : "Rotate token",
                      attrs: {
                        type: "button",
                        disabled: Boolean(consoleState.rotatingNodeId || consoleState.revokingNodeId),
                      },
                      dataset: {
                        consoleAction: "rotate-node",
                        nodeId: node.id,
                        nodeName: node.name || node.id,
                      },
                    }),
                    confirmingRevoke
                      ? [
                          el("button", {
                            className: "button small danger",
                            text:
                              consoleState.revokingNodeId === node.id
                                ? "Revoking..."
                                : "Confirm revoke",
                            attrs: {
                              type: "button",
                              disabled: Boolean(consoleState.revokingNodeId),
                            },
                            dataset: {
                              consoleAction: "confirm-revoke-node",
                              nodeId: node.id,
                            },
                          }),
                          el("button", {
                            className: "button small",
                            text: "Cancel",
                            attrs: { type: "button" },
                            dataset: { consoleAction: "cancel-revoke-node" },
                          }),
                        ]
                      : el("button", {
                          className: "button small danger",
                          text: "Revoke",
                          attrs: {
                            type: "button",
                            disabled: Boolean(consoleState.revokingNodeId),
                          },
                          dataset: {
                            consoleAction: "ask-revoke-node",
                            nodeId: node.id,
                          },
                        })
                  )
                : el("p", {
                    className: "field-hint",
                    text: `Revoked ${formatTimestamp(node.revoked_at)}. Revoked nodes cannot reconnect.`,
                  })
            );
          })
        )
      );
    }

    return panelEl("Paired nodes and profiles", content);
  }

  function buildApprovalsPanel() {
    const content = [];
    if (consoleState.approvals.length === 0) {
      content.push(
        el("p", {
          className: "muted",
          text: "No pending remote write approvals. When an agent hits an approval-gated interact call on a paired node, it appears here.",
        })
      );
    } else {
      content.push(
        el(
          "div",
          { className: "approval-list" },
          consoleState.approvals.map((req) => {
            const busy = consoleState.decidingApprovalId === req.id;
            return el(
              "article",
              { className: "approval-card" },
              el(
                "div",
                { className: "node-head" },
                el("strong", { text: `${req.action_type}: ${req.target_summary}` }),
                badgeEl("Pending", "warn")
              ),
              el(
                "div",
                { className: "node-meta" },
                el("span", null, "Origin: ", el("code", { text: req.origin })),
                el("span", { text: `Node: ${req.node_id}` }),
                el("span", { text: `Profile: ${req.profile_id}` }),
                el("span", { text: `Client: ${req.client_id}` }),
                el("span", { text: `Expires: ${formatTimestamp(req.expires_at)}` })
              ),
              el(
                "div",
                { className: "actions" },
                el("button", {
                  className: "button small primary",
                  text: busy ? "Saving..." : "Approve once",
                  attrs: { type: "button", disabled: Boolean(consoleState.decidingApprovalId) },
                  dataset: {
                    consoleAction: "decide-approval",
                    approvalId: req.id,
                    decision: "approved",
                  },
                }),
                el("button", {
                  className: "button small danger",
                  text: busy ? "Saving..." : "Deny",
                  attrs: { type: "button", disabled: Boolean(consoleState.decidingApprovalId) },
                  dataset: {
                    consoleAction: "decide-approval",
                    approvalId: req.id,
                    decision: "denied",
                  },
                })
              )
            );
          })
        )
      );
    }

    return panelEl("Remote write approvals", content);
  }

  function buildPrivacyPanel() {
    return panelEl("Data and privacy", [
      el("p", {
        className: "muted",
        text: "Control-plane rows contain operator metadata, canonical origins, bounded approvals, and minimal audits only. Pairing token hashes are never returned in exports.",
      }),
      consoleState.exportSummary
        ? el("p", { className: "console-notice good", text: consoleState.exportSummary })
        : null,
      el(
        "div",
        { className: "actions" },
        el("button", {
          className: "button small",
          text: consoleState.exportBusy ? "Exporting..." : "Export JSON",
          attrs: { type: "button", disabled: consoleState.exportBusy },
          dataset: { consoleAction: "privacy-export" },
        }),
        consoleState.confirmPurge
          ? [
              el("button", {
                className: "button small danger",
                text: consoleState.purgeBusy ? "Purging..." : "Confirm permanent purge",
                attrs: { type: "button", disabled: consoleState.purgeBusy },
                dataset: { consoleAction: "confirm-privacy-purge" },
              }),
              el("button", {
                className: "button small",
                text: "Cancel",
                attrs: { type: "button", disabled: consoleState.purgeBusy },
                dataset: { consoleAction: "cancel-privacy-purge" },
              }),
            ]
          : el("button", {
              className: "button small danger",
              text: "Purge control data",
              attrs: { type: "button" },
              dataset: { consoleAction: "ask-privacy-purge" },
            })
      ),
      consoleState.confirmPurge
        ? el("p", {
            className: "console-notice warn",
            text: "This permanently deletes all your paired nodes, synced profiles, cloud policies, pending approvals, and cloud audit rows. Local browser profiles on your computer are untouched.",
          })
        : null,
    ]);
  }

  /* Build a lookup map from MCP client ID to friendly OAuth client name for grants and blocked notices. */
  function buildClientLabelMap() {
    const map = new Map();
    for (const token of consoleState.oauthTokens) {
      if (token.mcp_client_id && token.client_name && !map.has(token.mcp_client_id)) {
        map.set(token.mcp_client_id, token.client_name);
      }
    }
    return map;
  }

  /* CLI browser pairing card rendered at the top of #console when cli_port & cli_state are present. */
  function buildCliPairingCard(cliParams) {
    if (!cliParams) {
      return null;
    }
    if (!cliParams.valid) {
      return el(
        "section",
        { className: "panel cli-pair-card", attrs: { role: "alert" } },
        el("p", { className: "eyebrow", text: "CLI pairing" }),
        el("h2", { text: "Invalid CLI pairing link" }),
        el("p", { className: "console-notice danger", text: cliParams.error })
      );
    }

    if (consoleState.cliPairSuccess && consoleState.cliPairSuccess.state === cliParams.state) {
      return el(
        "section",
        {
          className: "panel cli-pair-card cli-pair-done",
          attrs: { role: "status", "aria-labelledby": "cli-pair-success-heading" },
        },
        el(
          "div",
          { className: "node-head" },
          el(
            "div",
            null,
            el("p", { className: "eyebrow", text: "CLI pairing complete" }),
            el("h2", { id: "cli-pair-success-heading", text: "Authorize Local Computer" })
          ),
          badgeEl(`Node: ${consoleState.cliPairSuccess.nodeId}`, "good")
        ),
        el(
          "p",
          { className: "console-notice good" },
          "Local computer paired! You can close this tab and run ",
          el("code", { text: "hansonhub up" }),
          "."
        )
      );
    }

    const detectedPlatform = detectBrowserPlatform();
    const platformOptions = [
      ["windows", "Windows"],
      ["macos", "macOS"],
      ["linux", "Linux"],
      ["unknown", "Other"],
    ];

    return el(
      "section",
      {
        className: "panel cli-pair-card",
        attrs: { "aria-labelledby": "cli-pair-heading", role: "region" },
      },
      el(
        "div",
        { className: "node-head" },
        el(
          "div",
          null,
          el("p", { className: "eyebrow", text: "Local CLI login request" }),
          el("h2", { id: "cli-pair-heading", text: "Authorize Local Computer" })
        ),
        badgeEl(`127.0.0.1:${cliParams.port}`, "good")
      ),
      el("p", {
        className: "muted",
        text: "Confirm the Node ID below to mint a per-node pairing token and send it directly to your local hansonhub login listener on loopback.",
      }),
      consoleState.cliPairError
        ? el("p", {
            className: "console-notice danger",
            text: consoleState.cliPairError,
            attrs: { role: "alert" },
          })
        : null,
      el(
        "form",
        { className: "console-form", dataset: { consoleForm: "cli-pair" } },
        el(
          "div",
          { className: "field-row" },
          el(
            "div",
            { className: "field" },
            el("label", { text: "Node ID", attrs: { for: "cli-pair-node-id" } }),
            el("input", {
              id: "cli-pair-node-id",
              attrs: {
                name: "nodeId",
                type: "text",
                value: cliParams.suggestedNodeId,
                pattern: "^[a-z0-9][a-z0-9_\\-]{0,63}$",
                required: true,
              },
            })
          ),
          el(
            "div",
            { className: "field" },
            el("label", { text: "Display name", attrs: { for: "cli-pair-node-name" } }),
            el("input", {
              id: "cli-pair-node-name",
              attrs: {
                name: "name",
                type: "text",
                value: cliParams.suggestedNodeId,
                required: true,
              },
            })
          )
        ),
        el(
          "div",
          { className: "field-row" },
          el(
            "div",
            { className: "field" },
            el("label", { text: "Platform", attrs: { for: "cli-pair-platform" } }),
            el(
              "select",
              { id: "cli-pair-platform", attrs: { name: "platform" } },
              platformOptions.map(([val, label]) =>
                el("option", {
                  text: label,
                  attrs: { value: val, selected: val === detectedPlatform },
                })
              )
            )
          ),
          el(
            "div",
            { className: "field" },
            el("label", { text: "Loopback callback" }),
            el("p", {
              className: "field-hint mono",
              text: `http://127.0.0.1:${cliParams.port}/callback`,
            })
          )
        ),
        el(
          "div",
          { className: "actions" },
          el("button", {
            className: "button primary",
            text: consoleState.cliPairBusy ? "Authorizing..." : "Authorize & Connect Node",
            attrs: { type: "submit", disabled: consoleState.cliPairBusy },
          })
        )
      )
    );
  }

  /* Populate or refresh profile selector options for the selected node in Remote Origin Grants. */
  function buildGrantProfileField(nodeId) {
    const matchingProfiles = consoleState.profiles.filter((p) => p.node_id === nodeId);
    if (matchingProfiles.length > 0) {
      return el(
        "select",
        { id: "grant-profile-id", attrs: { name: "profileId", required: true } },
        matchingProfiles.map((prof) =>
          el("option", {
            text: prof.display_name ? `${prof.display_name} (${prof.profile_id})` : prof.profile_id,
            attrs: { value: prof.profile_id },
          })
        )
      );
    }
    return el("input", {
      id: "grant-profile-id",
      attrs: {
        name: "profileId",
        type: "text",
        placeholder: "default",
        required: true,
      },
    });
  }

  /* Remote Origin Grants panel: list node_policies, add cloud-sourced grants, or revoke grants. */
  function buildRemoteGrantsPanel() {
    const activeNodes = consoleState.nodes.filter((n) => n.status !== "revoked");
    const selectedNodeId =
      consoleState.grantNodeId && activeNodes.some((n) => n.id === consoleState.grantNodeId)
        ? consoleState.grantNodeId
        : activeNodes[0]?.id || "";
    const clientLabels = buildClientLabelMap();

    const knownClients = new Map();
    for (const token of consoleState.oauthTokens) {
      if (token.mcp_client_id && !token.revoked_at) {
        knownClients.set(token.mcp_client_id, token.client_name || token.mcp_client_id);
      }
    }
    for (const pol of consoleState.policies) {
      if (pol.client_id && !knownClients.has(pol.client_id)) {
        knownClients.set(pol.client_id, clientLabels.get(pol.client_id) || pol.client_id);
      }
    }
    for (const blk of consoleState.blockedOrigins) {
      if (blk.client_id && !knownClients.has(blk.client_id)) {
        knownClients.set(blk.client_id, clientLabels.get(blk.client_id) || blk.client_id);
      }
    }

    const sortedPolicies = [...consoleState.policies].sort((a, b) => {
      const aRevoked = a.revoked_at ? 1 : 0;
      const bRevoked = b.revoked_at ? 1 : 0;
      if (aRevoked !== bRevoked) {
        return aRevoked - bRevoked;
      }
      return String(b.created_at || "").localeCompare(String(a.created_at || ""));
    });

    const content = [
      el("p", {
        className: "muted",
        text: "Manage canonical origin grants across your paired nodes. Cloud grants sync back to your local daemon and enforce exact scheme, host, and port rules.",
      }),
    ];

    if (activeNodes.length > 0) {
      const hasSyncedProfiles = consoleState.profiles.some((p) => p.node_id === selectedNodeId);
      content.push(
        el(
          "form",
          { className: "console-form grant-form", dataset: { consoleForm: "add-grant" } },
          el(
            "div",
            { className: "field-row" },
            el(
              "div",
              { className: "field" },
              el("label", { text: "Node", attrs: { for: "grant-node-id" } }),
              el(
                "select",
                {
                  id: "grant-node-id",
                  attrs: { name: "nodeId", required: true },
                  dataset: { grantNodeSelect: "true" },
                },
                activeNodes.map((node) =>
                  el("option", {
                    text: `${node.name || node.id} (${node.id})`,
                    attrs: { value: node.id, selected: node.id === selectedNodeId },
                  })
                )
              )
            ),
            el(
              "div",
              { className: "field", id: "grant-profile-field" },
              el("label", { text: "Profile", attrs: { for: "grant-profile-id" } }),
              buildGrantProfileField(selectedNodeId),
              !hasSyncedProfiles
                ? el("p", {
                    className: "field-hint",
                    text: "No synced profiles for this node yet. Run hansonhub up so profiles sync before granting.",
                  })
                : null
            )
          ),
          el(
            "div",
            { className: "field-row" },
            el(
              "div",
              { className: "field" },
              el("label", { text: "MCP client ID", attrs: { for: "grant-client-id" } }),
              el("input", {
                id: "grant-client-id",
                attrs: {
                  name: "clientId",
                  type: "text",
                  list: "console-known-clients",
                  placeholder: "oauth_... or local client ID",
                  required: true,
                },
              }),
              el(
                "datalist",
                { id: "console-known-clients" },
                Array.from(knownClients.entries()).map(([cid, label]) =>
                  el("option", {
                    attrs: {
                      value: cid,
                      label: label !== cid ? `${label} (${cid})` : cid,
                    },
                  })
                )
              )
            ),
            el(
              "div",
              { className: "field" },
              el("label", { text: "Canonical origin", attrs: { for: "grant-origin" } }),
              el("input", {
                id: "grant-origin",
                attrs: {
                  name: "origin",
                  type: "url",
                  placeholder: "https://vendor.example",
                  required: true,
                },
              })
            )
          ),
          el(
            "div",
            { className: "field-row" },
            el(
              "div",
              { className: "field" },
              el("label", { text: "Write interaction mode", attrs: { for: "grant-interact-mode" } }),
              el(
                "select",
                { id: "grant-interact-mode", attrs: { name: "interactMode" } },
                el("option", { text: "Deny writes (read-only)", attrs: { value: "deny" } }),
                el("option", { text: "Require 1-click approval", attrs: { value: "approve" } }),
                el("option", { text: "Allow writes", attrs: { value: "allow" } })
              )
            ),
            el(
              "div",
              { className: "field field-checkbox" },
              el("label", {
                className: "checkbox-label",
                attrs: { for: "grant-read-allowed" },
              },
              el("input", {
                id: "grant-read-allowed",
                attrs: {
                  name: "readAllowed",
                  type: "checkbox",
                  checked: true,
                },
              }),
              "Allow reading pages on this origin")
            )
          ),
          el(
            "div",
            { className: "actions" },
            el("button", {
              className: "button primary small",
              text: consoleState.grantBusy ? "Saving grant..." : "Add origin grant",
              attrs: { type: "submit", disabled: consoleState.grantBusy },
            })
          )
        )
      );
    } else {
      content.push(
        el("p", {
          className: "field-hint",
          text: "Pair an active node first to add remote origin grants.",
        })
      );
    }

    if (sortedPolicies.length === 0) {
      content.push(
        el("p", {
          className: "muted",
          text: "No origin grants synced yet. New OAuth clients start with zero site grants until you approve exact origins.",
        })
      );
    } else {
      content.push(
        el(
          "div",
          { className: "policy-list" },
          sortedPolicies.map((pol) => {
            const isRevoked = Boolean(pol.revoked_at);
            const sourceLabel = pol.source === "cloud" ? "cloud" : "local";
            const clientLabel = clientLabels.get(pol.client_id);
            const interactTone =
              pol.interact_mode === "allow"
                ? "warn"
                : pol.interact_mode === "approve"
                  ? "good"
                  : "";
            return el(
              "article",
              { className: "approval-card" },
              el(
                "div",
                { className: "node-head" },
                el("code", { text: pol.origin }),
                el(
                  "div",
                  { className: "actions" },
                  badgeEl(isRevoked ? "Revoked" : "Active", isRevoked ? "danger" : "good"),
                  badgeEl(`source: ${sourceLabel}`, sourceLabel === "cloud" ? "good" : ""),
                  badgeEl(pol.read_allowed ? "read: allow" : "read: deny", pol.read_allowed ? "good" : "warn"),
                  badgeEl(`writes: ${pol.interact_mode || "deny"}`, interactTone)
                )
              ),
              el(
                "div",
                { className: "node-meta" },
                el("span", { text: `Node: ${pol.node_id}` }),
                el("span", { text: `Profile: ${pol.profile_id}` }),
                el(
                  "span",
                  null,
                  "Client: ",
                  el("code", {
                    text: clientLabel ? `${clientLabel} (${pol.client_id})` : pol.client_id,
                  })
                ),
                el("span", {
                  text: isRevoked
                    ? `Revoked: ${formatTimestamp(pol.revoked_at)}`
                    : `Updated: ${formatTimestamp(pol.updated_at || pol.created_at)}`,
                })
              ),
              !isRevoked
                ? el(
                    "div",
                    { className: "actions" },
                    el("button", {
                      className: "button small danger",
                      text: consoleState.revokingPolicyId === pol.id ? "Revoking..." : "Revoke",
                      attrs: {
                        type: "button",
                        disabled: Boolean(consoleState.revokingPolicyId),
                      },
                      dataset: {
                        consoleAction: "revoke-policy",
                        policyId: pol.id,
                      },
                    })
                  )
                : null
            );
          })
        )
      );
    }

    return panelEl("Remote origin grants", content);
  }

  /* Blocked Companion Origins panel: read node_blocked_origins with 1-click Allow read-only. */
  function buildBlockedOriginsPanel() {
    const clientLabels = buildClientLabelMap();
    const content = [];

    if (consoleState.blockedOrigins.length === 0) {
      content.push(
        el("p", {
          className: "muted",
          text: "No blocked companion origins reported. When a page tries to load data from an unlisted API or asset origin, it appears here for 1-click read-only approval.",
        })
      );
    } else {
      content.push(
        el(
          "div",
          { className: "approval-list" },
          consoleState.blockedOrigins.map((row) => {
            const key = `${row.node_id}|${row.client_id}|${row.profile_id}|${row.origin}`;
            const busy = consoleState.allowingBlockedKey === key;
            const resourceList = Array.isArray(row.resource_types) && row.resource_types.length > 0
              ? row.resource_types.join(", ")
              : "subresource";
            const clientLabel = clientLabels.get(row.client_id);
            return el(
              "article",
              { className: "approval-card" },
              el(
                "div",
                { className: "node-head" },
                el("code", { text: row.origin }),
                badgeEl(`${Number(row.hit_count) || 1} blocked`, "warn")
              ),
              el(
                "div",
                { className: "node-meta" },
                el("span", { text: `Node: ${row.node_id}` }),
                el("span", { text: `Profile: ${row.profile_id}` }),
                el(
                  "span",
                  null,
                  "Client: ",
                  el("code", {
                    text: clientLabel ? `${clientLabel} (${row.client_id})` : row.client_id,
                  })
                ),
                el("span", { text: `Resources: ${resourceList}` }),
                el("span", { text: `Last seen: ${formatTimestamp(row.last_seen_at)}` })
              ),
              el(
                "div",
                { className: "actions" },
                el("button", {
                  className: "button small primary",
                  text: busy ? "Allowing..." : "Allow read-only",
                  attrs: {
                    type: "button",
                    disabled: Boolean(consoleState.allowingBlockedKey),
                  },
                  dataset: {
                    consoleAction: "allow-blocked-origin",
                    nodeId: row.node_id,
                    clientId: row.client_id,
                    profileId: row.profile_id,
                    origin: row.origin,
                  },
                })
              )
            );
          })
        )
      );
    }

    return panelEl("Blocked companion origins", content);
  }

  /* Connected OAuth Clients panel: list safe oauth_access_tokens columns with 1-click Revoke. */
  function buildOAuthClientsPanel() {
    const content = [];
    if (consoleState.oauthTokens.length === 0) {
      content.push(
        el("p", {
          className: "muted",
          text: "No OAuth MCP clients connected yet. Point Executor, Claude, Cursor, or Codex at the Universal MCP OAuth URL above to connect.",
        })
      );
    } else {
      const nowMs = Date.now();
      content.push(
        el(
          "div",
          { className: "approval-list" },
          consoleState.oauthTokens.map((tok) => {
            const isRevoked = Boolean(tok.revoked_at);
            const expiresMs = tok.expires_at ? Date.parse(tok.expires_at) : Number.NaN;
            const isExpired = !isRevoked && Number.isFinite(expiresMs) && expiresMs <= nowMs;
            const statusLabel = isRevoked ? "Revoked" : isExpired ? "Expired" : "Active";
            const statusTone = isRevoked ? "danger" : isExpired ? "warn" : "good";
            const busy = consoleState.revokingOAuthTokenId === tok.id;

            return el(
              "article",
              { className: "approval-card" },
              el(
                "div",
                { className: "node-head" },
                el(
                  "div",
                  null,
                  el("strong", { text: tok.client_name || "MCP Client" }),
                  " ",
                  el("code", { className: "muted", text: tok.mcp_client_id || "" })
                ),
                badgeEl(statusLabel, statusTone)
              ),
              el(
                "div",
                { className: "node-meta" },
                el("span", { text: `Node: ${tok.node_id}` }),
                el("span", { text: `Prefix: ${tok.token_prefix || "hsn_oat_"}` }),
                el("span", { text: `Scope: ${tok.scope || "mcp"}` }),
                el("span", { text: `Connected: ${formatTimestamp(tok.created_at)}` }),
                el("span", {
                  text: isRevoked
                    ? `Revoked: ${formatTimestamp(tok.revoked_at)}`
                    : `Expires: ${formatTimestamp(tok.expires_at)}`,
                })
              ),
              !isRevoked
                ? el(
                    "div",
                    { className: "actions" },
                    el("button", {
                      className: "button small danger",
                      text: busy ? "Revoking..." : "Revoke",
                      attrs: {
                        type: "button",
                        disabled: Boolean(consoleState.revokingOAuthTokenId),
                      },
                      dataset: {
                        consoleAction: "revoke-oauth-token",
                        tokenId: tok.id,
                        clientName: tok.client_name || tok.mcp_client_id || "",
                      },
                    })
                  )
                : null
            );
          })
        )
      );
    }

    return panelEl("Connected OAuth clients", content);
  }

  /* MCP OAuth 2.1 + PKCE Consent Page (#oauth). */
  function buildOAuthView() {
    const oauthParams = parseOAuthRequestParams();
    const cfg = getActiveEnvConfig();
    const bodyChildren = [buildRelayHealthBar()];

    if (!oauthParams.valid) {
      bodyChildren.push(
        panelEl("Invalid OAuth authorization request", [
          el("p", {
            className: "console-notice danger",
            text: oauthParams.error,
            attrs: { role: "alert" },
          }),
          el("p", {
            className: "muted",
            text: "This page is opened automatically by OAuth 2.1 MCP clients after discovering the Universal MCP OAuth URL.",
          }),
          el(
            "div",
            { className: "actions" },
            actionLink("console", "Open Beta Console", "primary"),
            actionLink("docs", "Quick start")
          ),
        ])
      );
      return [
        introEl(
          "Authorize MCP Client",
          "Connect an OAuth 2.1 MCP client to one of your paired HansOnHub nodes using PKCE (S256).",
          "OAuth 2.1 consent"
        ),
        el("div", { className: "page-stack" }, bodyChildren),
      ];
    }

    if (!consoleState.session) {
      bodyChildren.push(
        panelEl("Pending authorization request", [
          el("p", {
            className: "muted",
            text: "Sign in to your HansOnHub account below to choose which paired computer this MCP client can reach. Your OAuth parameters are preserved.",
          }),
          factsEl([
            ["Client ID", el("code", { text: oauthParams.clientId })],
            ["Redirect URI", el("code", { text: oauthParams.redirectUri })],
            ["Scope", el("code", { text: oauthParams.scope })],
            ["PKCE", badgeEl("S256 verified", "good")],
          ]),
        ]),
        buildConsoleAuthView()
      );
      return [
        introEl(
          "Authorize MCP Client",
          "Sign in to choose a paired node and approve this OAuth 2.1 PKCE request.",
          "OAuth 2.1 consent"
        ),
        el("div", { className: "page-stack" }, bodyChildren),
      ];
    }

    const activeNodes = consoleState.nodes
      .filter((node) => node.status !== "revoked")
      .sort((a, b) => {
        if (a.status === "online" && b.status !== "online") {
          return -1;
        }
        if (b.status === "online" && a.status !== "online") {
          return 1;
        }
        return String(a.id).localeCompare(String(b.id));
      });

    bodyChildren.push(
      el(
        "div",
        { className: "panel console-toolbar" },
        el(
          "div",
          { className: "console-toolbar-group" },
          badgeEl(cfg.label, "good"),
          el("strong", { text: consoleState.session.user.email }),
          el("span", { className: "field-hint", text: "Signed in" })
        ),
        el(
          "div",
          { className: "actions" },
          el("button", {
            className: "button small",
            text: consoleState.loadingData ? "Refreshing..." : "Refresh nodes",
            attrs: { type: "button", disabled: consoleState.loadingData },
            dataset: { consoleAction: "refresh-console" },
          }),
          el("button", {
            className: "button small",
            text: "Sign out",
            attrs: { type: "button" },
            dataset: { consoleAction: "sign-out" },
          })
        )
      )
    );

    if (consoleState.loadingData && consoleState.nodes.length === 0) {
      bodyChildren.push(
        panelEl("Loading paired nodes", [
          el("p", { className: "muted", text: "Fetching your active paired nodes..." }),
        ])
      );
    } else if (consoleState.dataError) {
      bodyChildren.push(
        panelEl("Could not load nodes", [
          el("p", {
            className: "console-notice danger",
            text: consoleState.dataError,
            attrs: { role: "alert" },
          }),
          el(
            "div",
            { className: "actions" },
            el("button", {
              className: "button small primary",
              text: "Retry",
              attrs: { type: "button" },
              dataset: { consoleAction: "refresh-console" },
            }),
            el("button", {
              className: "button small",
              text: "Cancel",
              attrs: { type: "button" },
              dataset: { consoleAction: "oauth-cancel" },
            })
          ),
        ])
      );
    } else if (activeNodes.length === 0) {
      bodyChildren.push(
        panelEl("No paired nodes available", [
          el("p", {
            className: "muted",
            text: "Pair a local computer first by running hansonhub login in your terminal (or pairing in Beta Console), then click Refresh nodes.",
          }),
          terminalEl("cliLogin", "Pair your computer"),
          el(
            "div",
            { className: "actions" },
            el("button", {
              className: "button small primary",
              text: "Refresh nodes",
              attrs: { type: "button" },
              dataset: { consoleAction: "refresh-console" },
            }),
            actionLink("console", "Open Beta Console"),
            el("button", {
              className: "button small danger",
              text: "Cancel",
              attrs: { type: "button" },
              dataset: { consoleAction: "oauth-cancel" },
            })
          ),
        ])
      );
    } else {
      bodyChildren.push(
        panelEl("Connect MCP client to a node", [
          factsEl([
            ["Client ID", el("code", { text: oauthParams.clientId })],
            ["Redirect URI", el("code", { text: oauthParams.redirectUri })],
            ["Scope", el("code", { text: oauthParams.scope })],
            ["PKCE", badgeEl("S256", "good")],
          ]),
          el("p", {
            className: "console-notice warn",
            text: "Starts with zero site grants until you approve exact origins on your node or in Beta Console",
          }),
          consoleState.oauthError
            ? el("p", {
                className: "console-notice danger",
                text: consoleState.oauthError,
                attrs: { role: "alert" },
              })
            : null,
          el(
            "form",
            { className: "console-form", dataset: { consoleForm: "oauth-consent" } },
            el(
              "div",
              { className: "field-row" },
              el(
                "div",
                { className: "field" },
                el("label", { text: "Target node", attrs: { for: "oauth-node-id" } }),
                el(
                  "select",
                  { id: "oauth-node-id", attrs: { name: "nodeId", required: true } },
                  activeNodes.map((node) =>
                    el("option", {
                      text: `${node.name || node.id} (${node.id}) [${node.status || "offline"}]`,
                      attrs: { value: node.id },
                    })
                  )
                )
              ),
              el(
                "div",
                { className: "field" },
                el("label", { text: "Client label", attrs: { for: "oauth-client-name" } }),
                el("input", {
                  id: "oauth-client-name",
                  attrs: {
                    name: "clientName",
                    type: "text",
                    maxlength: 80,
                    value: oauthParams.suggestedClientName,
                    required: true,
                  },
                })
              )
            ),
            el(
              "div",
              { className: "actions" },
              el("button", {
                className: "button primary",
                text: consoleState.oauthBusy ? "Authorizing..." : "Authorize",
                attrs: { type: "submit", disabled: consoleState.oauthBusy },
              }),
              el("button", {
                className: "button danger",
                text: "Cancel",
                attrs: { type: "button", disabled: consoleState.oauthBusy },
                dataset: { consoleAction: "oauth-cancel" },
              })
            )
          ),
        ])
      );
    }

    return [
      introEl(
        "Authorize MCP Client",
        "Choose which paired HansOnHub node this MCP client can access. New clients always start with zero site grants.",
        "OAuth 2.1 consent"
      ),
      el("div", { className: "page-stack" }, bodyChildren),
    ];
  }

  function buildConsoleSignedInView(cliParams) {
    const cfg = getActiveEnvConfig();
    return el(
      "div",
      { className: "stack" },
      el(
        "div",
        { className: "panel console-toolbar" },
        el(
          "div",
          { className: "console-toolbar-group" },
          badgeEl(cfg.label, "good"),
          el("strong", { text: consoleState.session.user.email }),
          el("span", { className: "field-hint", text: "sessionStorage active" })
        ),
        el(
          "div",
          { className: "actions" },
          el("button", {
            className: "button small",
            text: consoleState.loadingData ? "Refreshing..." : "Refresh",
            attrs: { type: "button", disabled: consoleState.loadingData },
            dataset: { consoleAction: "refresh-console" },
          }),
          el("button", {
            className: "button small",
            text: "Sign out",
            attrs: { type: "button" },
            dataset: { consoleAction: "sign-out" },
          })
        )
      ),
      buildCliPairingCard(cliParams),
      consoleState.notice
        ? el("p", {
            className: consoleState.noticeTone
              ? `console-notice ${consoleState.noticeTone}`
              : "console-notice",
            text: consoleState.notice,
            attrs: { role: "status" },
          })
        : null,
      consoleState.dataError
        ? el("p", {
            className: "console-notice danger",
            text: consoleState.dataError,
            attrs: { role: "alert" },
          })
        : null,
      consoleState.activePairingReveal
        ? buildOneTimeTokenReveal(consoleState.activePairingReveal)
        : null,
      buildUniversalMcpPanel(),
      el(
        "div",
        { className: "console-grid" },
        panelEl("Pair a node", [
          el("p", {
            className: "muted",
            text: "Run hansonhub login for 1-command browser pairing, or issue a manual one-time hsn_node_ token below.",
          }),
          el(
            "form",
            { className: "console-form", dataset: { consoleForm: "pair-node" } },
            el(
              "div",
              { className: "field" },
              el("label", { text: "Node ID", attrs: { for: "pair-node-id" } }),
              el("input", {
                id: "pair-node-id",
                attrs: {
                  name: "nodeId",
                  type: "text",
                  placeholder: "workstation-main",
                  pattern: "^[a-z0-9][a-z0-9_\\-]{0,63}$",
                  required: true,
                },
              })
            ),
            el(
              "div",
              { className: "field" },
              el("label", { text: "Display name", attrs: { for: "pair-node-name" } }),
              el("input", {
                id: "pair-node-name",
                attrs: {
                  name: "name",
                  type: "text",
                  placeholder: "Work Laptop",
                  required: true,
                },
              })
            ),
            el(
              "div",
              { className: "field-row" },
              el(
                "div",
                { className: "field" },
                el("label", { text: "Platform", attrs: { for: "pair-node-platform" } }),
                el(
                  "select",
                  { id: "pair-node-platform", attrs: { name: "platform" } },
                  el("option", { text: "Windows", attrs: { value: "windows" } }),
                  el("option", { text: "macOS", attrs: { value: "macos" } }),
                  el("option", { text: "Linux", attrs: { value: "linux" } }),
                  el("option", { text: "Other", attrs: { value: "unknown" } })
                )
              ),
              el(
                "div",
                { className: "field" },
                el("label", { text: "TTL (hours)", attrs: { for: "pair-node-ttl" } }),
                el("input", {
                  id: "pair-node-ttl",
                  attrs: {
                    name: "ttlHours",
                    type: "number",
                    min: 1,
                    max: 8760,
                    value: 720,
                    required: true,
                  },
                })
              )
            ),
            el(
              "div",
              { className: "actions" },
              el("button", {
                className: "button primary",
                text: consoleState.pairBusy ? "Issuing token..." : "Issue pairing token",
                attrs: { type: "submit", disabled: consoleState.pairBusy },
              })
            )
          ),
        ]),
        buildApprovalsPanel()
      ),
      buildPairedNodesPanel(),
      buildRemoteGrantsPanel(),
      el(
        "div",
        { className: "console-grid" },
        buildBlockedOriginsPanel(),
        buildOAuthClientsPanel()
      ),
      buildPrivacyPanel()
    );
  }

  function buildConsoleView() {
    const cliParams = parseCliPairingParams();
    const signedOutBanner =
      !consoleState.session && cliParams
        ? cliParams.valid
          ? el("p", {
              className: "console-notice good",
              text: `Local CLI pairing requested (127.0.0.1:${cliParams.port}). Sign in below to authorize and connect your computer.`,
              attrs: { role: "status" },
            })
          : el("p", {
              className: "console-notice danger",
              text: cliParams.error,
              attrs: { role: "alert" },
            })
        : null;

    return [
      introEl(
        "Hosted Beta Console",
        "Companion control plane for your self-hosted HansOnHub daemons. Pair local nodes over the zero-retention relay, manage remote origin grants and OAuth MCP clients, review write approvals, and export or purge metadata. Hosted cloud browsers are not live yet.",
        "Self-hosted beta"
      ),
      el(
        "div",
        { className: "page-stack" },
        buildRelayHealthBar(),
        signedOutBanner,
        consoleState.session ? buildConsoleSignedInView(cliParams) : buildConsoleAuthView()
      ),
    ];
  }

  const VIEWS = {
    home: buildHomeView,
    how: buildHowView,
    docs: buildDocsView,
    recipes: buildRecipesView,
    security: buildSecurityView,
    pricing: buildPricingView,
    releases: buildReleasesView,
    roadmap: buildRoadmapView,
    console: buildConsoleView,
    oauth: buildOAuthView,
  };

  function currentRoute() {
    const { routeName } = parseLocationHash();
    return Object.hasOwn(VIEWS, routeName) ? routeName : "home";
  }

  function renderNav(activeRoute) {
    const links = Object.entries(PUBLIC_PAGES).map(([route, label]) =>
      el("a", {
        text: label,
        attrs: {
          href: `#${route}`,
          "aria-current": route === activeRoute ? "page" : null,
        },
      })
    );
    navRoot.replaceChildren(...links);
  }

  function render() {
    const route = currentRoute();
    document.body.dataset.direction = direction;
    document.title = `${ROUTE_TITLES[route] || "HansOnHub"} | HansOnHub`;
    renderNav(route);
    mainRoot.replaceChildren(...VIEWS[route]());
  }

  function onRouteEnter(route) {
    if (route !== "console") {
      consoleState.activePairingReveal = null;
    }
    if (!isControlPlaneRoute(route)) {
      return;
    }
    if (consoleState.relayHealth.status === "idle") {
      void checkRelayHealth();
    }
    if (consoleState.session && !consoleState.loadingData && consoleState.nodes.length === 0) {
      void loadConsoleData();
    }
  }

  function selectScenario(key) {
    if (!Object.hasOwn(SCENARIOS, key)) {
      return;
    }
    scenarioKey = key;
    const sample = SCENARIOS[scenarioKey];
    feedbackRegion.textContent = `${sample.state}. ${sample.result}.`;
  }

  /* Refresh only the interactive demo node so scroll position stays intact. */
  function refreshInteractiveDemo(focusSelector) {
    const current = mainRoot.querySelector(".signal-scene, .proof");
    if (!current) {
      return;
    }
    const playbackFocused = document.activeElement?.hasAttribute("data-playback");
    const replacement = current.classList.contains("signal-scene")
      ? buildSignalScene()
      : buildAccessProof();
    current.replaceWith(replacement);

    const targetSelector = focusSelector || (playbackFocused ? "[data-playback]" : "");
    if (targetSelector) {
      const target = mainRoot.querySelector(targetSelector);
      if (target instanceof HTMLElement) {
        target.focus({ preventScroll: true });
      }
    }
  }

  function stopWalkthrough() {
    if (walkthroughTimer !== null) {
      window.clearTimeout(walkthroughTimer);
      walkthroughTimer = null;
    }
    playing = false;
  }

  function showWalkthroughStep(index) {
    selectScenario(SCENARIO_ORDER[index]);
    refreshInteractiveDemo("");
    walkthroughTimer = window.setTimeout(
      () => {
        if (index + 1 < SCENARIO_ORDER.length) {
          showWalkthroughStep(index + 1);
          return;
        }
        stopWalkthrough();
        refreshInteractiveDemo("");
      },
      index === 2 ? 3800 : 3000
    );
  }

  function toggleWalkthrough() {
    if (playing) {
      stopWalkthrough();
      refreshInteractiveDemo("[data-playback]");
      return;
    }
    playing = true;
    played = true;
    showWalkthroughStep(0);
  }

  /* Copy text with keyboard-selection fallback when clipboard is unavailable. */
  async function copyText(text, button) {
    const restoreLabel = button.dataset.copyLabel || "Copy";
    try {
      await navigator.clipboard.writeText(text);
      feedbackRegion.textContent = "Copied.";
      button.textContent = "Copied";
      window.setTimeout(() => {
        if (button.isConnected) {
          button.textContent = restoreLabel;
        }
      }, 1400);
    } catch {
      const container = button.closest(".terminal, .agent-prompt-card, .oauth-url-card");
      const code = container?.querySelector("code");
      if (code) {
        const range = document.createRange();
        range.selectNodeContents(code);
        const selection = window.getSelection();
        if (selection) {
          selection.removeAllRanges();
          selection.addRange(range);
        }
      }
      feedbackRegion.textContent = "Selected. Press Ctrl+C or Cmd+C to copy.";
      button.textContent = "Selected";
    }
  }

  directionSelect.addEventListener("change", () => {
    const next = directionSelect.value;
    if (!Object.hasOwn(DIRECTIONS, next)) {
      return;
    }
    stopWalkthrough();
    direction = next;
    persistDirection(direction);
    render();
    feedbackRegion.textContent = `Theme set to ${directionSelect.selectedOptions[0]?.textContent || direction}.`;
  });

  window.addEventListener("hashchange", () => {
    stopWalkthrough();
    const route = currentRoute();
    render();
    onRouteEnter(route);
    window.scrollTo(0, 0);
    mainRoot.focus({ preventScroll: true });
  });

  document.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLSelectElement) || !target.dataset.grantNodeSelect) {
      return;
    }
    consoleState.grantNodeId = target.value;
    const profileField = document.getElementById("grant-profile-field");
    if (profileField) {
      const hasSynced = consoleState.profiles.some((p) => p.node_id === consoleState.grantNodeId);
      const nextChildren = [
        el("label", { text: "Profile", attrs: { for: "grant-profile-id" } }),
        buildGrantProfileField(consoleState.grantNodeId),
      ];
      if (!hasSynced) {
        nextChildren.push(
          el("p", {
            className: "field-hint",
            text: "No synced profiles for this node yet. Run hansonhub up so profiles sync before granting.",
          })
        );
      }
      profileField.replaceChildren(...nextChildren);
    }
  });

  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) {
      return;
    }
    if (form.dataset.consoleForm === "auth") {
      event.preventDefault();
      void handleAuthSubmit(form);
      return;
    }
    if (form.dataset.consoleForm === "pair-node") {
      event.preventDefault();
      void handlePairNodeSubmit(form);
      return;
    }
    if (form.dataset.consoleForm === "cli-pair") {
      event.preventDefault();
      void handleCliPairSubmit(form);
      return;
    }
    if (form.dataset.consoleForm === "oauth-consent") {
      event.preventDefault();
      void handleOAuthAuthorize(form);
      return;
    }
    if (form.dataset.consoleForm === "add-grant") {
      event.preventDefault();
      void handleAddGrantSubmit(form);
    }
  });

  document.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    if (target.closest(".skip")) {
      event.preventDefault();
      mainRoot.focus();
      return;
    }

    const button = target.closest("button");
    if (!button) {
      return;
    }

    if (button.dataset.copy && Object.hasOwn(COMMANDS, button.dataset.copy)) {
      void copyText(COMMANDS[button.dataset.copy], button);
      return;
    }

    if (button.dataset.consoleCopy && consoleState.activePairingReveal) {
      const reveal = consoleState.activePairingReveal;
      if (button.dataset.consoleCopy === "token") {
        void copyText(reveal.token, button);
      } else if (button.dataset.consoleCopy === "config") {
        void copyText(buildPairingConfigSnippet(reveal), button);
      } else if (button.dataset.consoleCopy === "pair") {
        void copyText(buildPairingCliSnippet(reveal), button);
      }
      return;
    }

    if (button.dataset.scenario) {
      stopWalkthrough();
      selectScenario(button.dataset.scenario);
      refreshInteractiveDemo(`[data-scenario="${button.dataset.scenario}"]`);
      return;
    }

    if (button.dataset.playback) {
      toggleWalkthrough();
      return;
    }

    if (
      button.dataset.transport &&
      (button.dataset.transport === "http" || button.dataset.transport === "stdio")
    ) {
      transportKey = button.dataset.transport;
      render();
      const activeButton = mainRoot.querySelector(`button[data-transport="${transportKey}"]`);
      if (activeButton instanceof HTMLElement) {
        activeButton.focus({ preventScroll: true });
      }
      return;
    }

    if (button.dataset.consoleEnv && Object.hasOwn(CLOUD_ENVIRONMENTS, button.dataset.consoleEnv)) {
      if (consoleState.env !== button.dataset.consoleEnv) {
        consoleState.env = button.dataset.consoleEnv;
        saveConsoleEnv(consoleState.env);
        consoleState.activePairingReveal = null;
        consoleState.authMessage = "";
        consoleState.notice = "";
        consoleState.dataError = "";
        consoleState.confirmRevokeNodeId = null;
        consoleState.confirmPurge = false;
        consoleState.cliPairError = "";
        consoleState.cliPairSuccess = null;
        consoleState.oauthError = "";
        consoleState.grantNodeId = "";
        consoleState.nodes = [];
        consoleState.profiles = [];
        consoleState.approvals = [];
        consoleState.policies = [];
        consoleState.blockedOrigins = [];
        consoleState.oauthTokens = [];
        consoleState.session = loadStoredSession(consoleState.env);
        render();
        if (consoleState.session) {
          void loadConsoleData();
        }
      }
      return;
    }

    if (button.dataset.authMode === "signin" || button.dataset.authMode === "signup") {
      consoleState.authMode = button.dataset.authMode;
      consoleState.authMessage = "";
      render();
      return;
    }

    const action = button.dataset.consoleAction;
    if (!action) {
      return;
    }

    if (action === "check-relay") {
      void checkRelayHealth();
    } else if (action === "refresh-console") {
      void loadConsoleData();
    } else if (action === "sign-out") {
      void handleSignOut();
    } else if (action === "dismiss-token") {
      consoleState.activePairingReveal = null;
      feedbackRegion.textContent = "One-time token dismissed.";
      render();
    } else if (action === "rotate-node" && button.dataset.nodeId) {
      void handleRotateNodeToken(button.dataset.nodeId, button.dataset.nodeName || "");
    } else if (action === "ask-revoke-node" && button.dataset.nodeId) {
      consoleState.confirmRevokeNodeId = button.dataset.nodeId;
      render();
    } else if (action === "cancel-revoke-node") {
      consoleState.confirmRevokeNodeId = null;
      render();
    } else if (action === "confirm-revoke-node" && button.dataset.nodeId) {
      void handleRevokeNode(button.dataset.nodeId);
    } else if (
      action === "decide-approval" &&
      button.dataset.approvalId &&
      (button.dataset.decision === "approved" || button.dataset.decision === "denied")
    ) {
      void handleApprovalDecision(button.dataset.approvalId, button.dataset.decision);
    } else if (action === "privacy-export") {
      void handlePrivacyExport();
    } else if (action === "ask-privacy-purge") {
      consoleState.confirmPurge = true;
      render();
    } else if (action === "cancel-privacy-purge") {
      consoleState.confirmPurge = false;
      render();
    } else if (action === "confirm-privacy-purge") {
      void handlePrivacyPurge();
    } else if (action === "oauth-cancel") {
      handleOAuthCancel();
    } else if (action === "revoke-policy" && button.dataset.policyId) {
      void handleRevokePolicy(button.dataset.policyId);
    } else if (
      action === "allow-blocked-origin" &&
      button.dataset.nodeId &&
      button.dataset.clientId &&
      button.dataset.profileId &&
      button.dataset.origin
    ) {
      void handleAllowBlockedOrigin(
        button.dataset.nodeId,
        button.dataset.clientId,
        button.dataset.profileId,
        button.dataset.origin
      );
    } else if (action === "revoke-oauth-token" && button.dataset.tokenId) {
      void handleRevokeOAuthToken(button.dataset.tokenId, button.dataset.clientName || "");
    }
  });

  const initialRoute = currentRoute();
  render();
  onRouteEnter(initialRoute);
})();
