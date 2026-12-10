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

  /* Theme stays in localStorage; auth sessions and console keys stay strictly in sessionStorage. */
  const DIRECTION_STORAGE_KEY = "hansonhub.site.direction";
  const CONSOLE_ENV_SESSION_KEY = "hansonhub.beta.env";
  const CONSOLE_AUTH_SESSION_PREFIX = "hansonhub.beta.session.";
  const CONSOLE_PUBKEY_SESSION_PREFIX = "hansonhub.beta.pubkey.";
  const FETCH_TIMEOUT_MS = 10000;
  const NODE_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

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
    pairBusy: false,
    activePairingReveal: null,
    rotatingNodeId: null,
    confirmRevokeNodeId: null,
    revokingNodeId: null,
    decidingApprovalId: null,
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
        el(
          "div",
          { className: "page-columns" },
          el(
            "section",
            { className: "stack" },
            terminalEl("npxUp", "Run with npx (once published on npm)"),
            terminalEl("setup", "Install and start from source (beta testers)", true),
            panelEl("First approved read", [
              listEl("ol", [
                "Open the Guest Console link printed by hansonhub up (or run npx hansonhub init --auto).",
                "Launch a browser profile and sign in to your site normally.",
                "Grant your MCP client read access to that origin (and 1-click allow any needed SPA companion origin).",
                "Add the MCP config below to your assistant, then run navigate and read_page.",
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
    consoleState.confirmRevokeNodeId = null;
    consoleState.confirmPurge = false;
    consoleState.exportSummary = "";
    saveStoredSession(consoleState.env, null);
    if (message) {
      consoleState.authMessage = message;
      consoleState.authTone = "warn";
    }
  }

  /* Check live Cloudflare Workers relay health with graceful CORS fallback. */
  async function checkRelayHealth() {
    consoleState.relayHealth = {
      status: "checking",
      label: "Checking relay...",
      detail: RELAY_HEALTH_URL,
      tone: "",
    };
    if (currentRoute() === "console") {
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
    if (currentRoute() === "console") {
      render();
    }
  }

  /* Fetch RLS-scoped nodes, profiles, and pending write approvals. */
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

      const [nodes, profiles, approvals] = await Promise.all([
        fetchNodes(),
        supabaseRequest(
          "/rest/v1/node_profiles?select=node_id,profile_id,display_name,health_status,last_health_check_at,updated_at&order=updated_at.desc"
        ),
        supabaseRequest(
          "/rest/v1/approval_requests?status=eq.pending&select=id,node_id,client_id,profile_id,origin,action_type,target_summary,status,expires_at,created_at&order=created_at.desc"
        ),
      ]);
      consoleState.nodes = Array.isArray(nodes) ? nodes : [];
      consoleState.profiles = Array.isArray(profiles) ? profiles : [];
      consoleState.approvals = Array.isArray(approvals) ? approvals : [];
    } catch (error) {
      consoleState.dataError =
        error instanceof Error ? error.message : "Failed to load Beta Console data.";
    } finally {
      consoleState.loadingData = false;
      if (currentRoute() === "console") {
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
      if (currentRoute() === "console") {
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

  function buildConsoleSignedInView() {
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
      el(
        "div",
        { className: "console-grid" },
        panelEl("Pair a node", [
          el("p", {
            className: "muted",
            text: "Issue a one-time hsn_node_ token to connect a local HansOnHub daemon to the zero-retention relay.",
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
                  pattern: "^[a-z0-9][a-z0-9_-]{0,63}$",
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
      buildPrivacyPanel()
    );
  }

  function buildConsoleView() {
    return [
      introEl(
        "Hosted Beta Console",
        "Companion control plane for your self-hosted HansOnHub daemons. Pair local nodes over the zero-retention relay, review remote write approvals, check relay health, and export or purge metadata. Hosted cloud browsers are not live yet.",
        "Self-hosted beta"
      ),
      el(
        "div",
        { className: "page-stack" },
        buildRelayHealthBar(),
        consoleState.session ? buildConsoleSignedInView() : buildConsoleAuthView()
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
  };

  function currentRoute() {
    const hash = window.location.hash.replace(/^#/, "");
    return Object.hasOwn(VIEWS, hash) ? hash : "home";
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
    document.title = `${PUBLIC_PAGES[route]} | HansOnHub`;
    renderNav(route);
    mainRoot.replaceChildren(...VIEWS[route]());
  }

  function onRouteEnter(route) {
    if (route !== "console") {
      consoleState.activePairingReveal = null;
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
      const container = button.closest(".terminal, .agent-prompt-card");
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
        consoleState.nodes = [];
        consoleState.profiles = [];
        consoleState.approvals = [];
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
    }
  });

  const initialRoute = currentRoute();
  render();
  onRouteEnter(initialRoute);
})();
