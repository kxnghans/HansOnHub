(function initHansOnHubSite() {
  "use strict";

  const STORAGE_KEY = "hansonhub.site.direction";

  const PUBLIC_PAGES = {
    home: "Home",
    how: "How it works",
    docs: "Docs",
    recipes: "Recipes",
    security: "Security",
    releases: "Releases",
    roadmap: "Roadmap",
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

  const COMMANDS = {
    setup: "bun install\nbun run cli -- up",
    doctor: "hansonhub doctor --json",
    cloudStatus: "hansonhub cloud status",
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

  directionSelect.value = direction;

  /* Resolve direction from query string, persisted storage, or Signal Room default. */
  function resolveInitialDirection() {
    const params = new URLSearchParams(window.location.search);
    const fromQuery = params.get("direction");
    if (fromQuery && Object.hasOwn(DIRECTION_ALIASES, fromQuery)) {
      return DIRECTION_ALIASES[fromQuery];
    }
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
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
      window.localStorage.setItem(STORAGE_KEY, value);
    } catch {
      // Ignore storage write errors.
    }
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
          if (value !== null && value !== undefined) {
            node.setAttribute(key, String(value));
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

  function terminalEl(commandKey, label) {
    return el(
      "div",
      { className: "panel terminal" },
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
        el("h2", { className: "section-title", id: "boundary-heading", text: "Your sign-in stays in your browser." }),
        el(
          "div",
          { className: "actions" },
          textLink("security", "Security and privacy"),
          textLink("how", "MCP tools")
        )
      )
    );
  }

  /* Page builders for the 7 public routes. */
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
                text: "Sign in on your computer. Choose the sites your assistant can read and which writes need approval.",
              }),
              el(
                "div",
                { className: "actions" },
                actionLink("docs", "Quick start", "primary"),
                textLink("how", "How it works")
              )
            )
          ),
          buildSignalScene(),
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
            textLink("how", "How it works")
          )
        ),
        buildAccessProof()
      ),
      el("div", { className: "page-stack" }, buildBoundarySection()),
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
              text: "Clients connect over Streamable HTTP (127.0.0.1:4321/mcp) or stdio (hansonhub mcp). Each client uses its own tab. Grants match the scheme, host, and port. Writes set to require approval wait for one decision.",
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
          textLink("recipes", "Recipes")
        )
      ),
    ];
  }

  function buildDocsView() {
    return [
      introEl(
        "Quick start",
        "Install Bun and a local copy of Chromium, Chrome, or Edge."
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
            terminalEl("setup", "Install and start from source"),
            panelEl("First approved read", [
              listEl("ol", [
                "Open the Guest Console link printed by the CLI.",
                "Launch a profile and sign in to the site.",
                "Grant your MCP client read access to that site.",
                "Add the MCP config to your assistant, then run navigate and read_page.",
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
            ])
          ),
          el(
            "section",
            { className: "stack" },
            terminalEl("doctor", "Local diagnostics"),
            terminalEl("cloudStatus", "Cloud configuration"),
            cardEl(
              "Windows executable",
              "Build with bun run build:exe. Run dist/hansonhub.exe up, or use hanson on PATH. From source, replace hanson with bun run cli --."
            ),
            cardEl(
              "Expired sign-in",
              "If session_status reports needs_reauth, sign in again using the same profile and retry."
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
              text: "Approve the requested click once in the Guest Console.",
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
      introEl("Security and privacy"),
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
                  "Stores profiles, SHA-256 client token hashes, grants, approvals, and settings.",
                ],
                [
                  "Audit log",
                  "Records time, IDs, origin, action, decision, and reason. It excludes full URLs and page content.",
                ],
                [
                  "Cloud configuration",
                  "Guest mode sends no control-plane requests. Optional Supabase settings enable status and reachability checks.",
                ],
              ]),
            ]),
            panelEl("Origin rules", [
              el("p", {
                className: "muted",
                text: "Grants apply to the client, profile, scheme, host, and port across loads, redirects, frames, popups, and WebSockets. Agent tabs block workers and downloads. Agents have no raw CDP or admin access.",
              }),
              el("p", {
                className: "muted",
                text: "Each write approval binds to the client, profile, origin, action, and target, and covers one matching retry before expiry.",
              }),
            ])
          ),
          artworkFigureEl()
        ),
        el(
          "div",
          { className: "cards two" },
          cardEl(
            "Local console",
            "The console listens on 127.0.0.1, checks Host and Origin headers, serves same-origin assets under strict CSP, and uses a per-daemon HttpOnly SameSite=Strict cookie."
          ),
          cardEl(
            "Use a single-user workstation",
            "Detached Chromium listens on a loopback debugging port so HansOnHub can reattach after restarts. Other local processes on the machine can reach that port and control the profile."
          )
        )
      ),
    ];
  }

  function buildReleasesView() {
    return [
      introEl("v0.1.0"),
      el(
        "div",
        { className: "page-stack" },
        panelEl("Windows verification", [
          el("p", {
            className: "muted",
            text: "Windows source passed the real-Chromium E2E suite. The compiled Windows executable (dist/hansonhub.exe) was checked with --version, doctor --json, and cloud status --json.",
          }),
          listEl("ul", [
            "Local CLI, offline Guest Console, detached Chromium profiles, and 6 MCP tools over HTTP or stdio.",
            "Exact canonical origin enforcement across loads, redirects, frames, popups, WebSockets, workers, and downloads.",
            "Optional Supabase schema (forced RLS, privacy RPCs) and status/probe client (hansonhub cloud status). Automatic daemon sync is planned.",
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
      introEl("Roadmap"),
      el(
        "div",
        { className: "page-stack" },
        el(
          "div",
          { className: "cards" },
          panelEl("Phase 1: Local core", [
            badgeEl("Windows source verified", "good"),
            el("p", {
              className: "muted",
              text: "Verify clean macOS, Linux, and Windows installs. Confirm npm packaging and test Executor.",
            }),
            textLink("docs", "Quick start"),
          ]),
          panelEl("Phase 2: Control plane and relay", [
            badgeEl("Schema shipped | Relay planned", "warn"),
            el("p", {
              className: "muted",
              text: "Build node pairing, automatic daemon sync, the Cloudflare relay, hosted console, and approval notifications.",
            }),
            textLink("security", "Security and privacy"),
          ]),
          panelEl("Phase 3+: Always-on and teams", [
            badgeEl("Planned"),
            el("p", {
              className: "muted",
              text: "Add service installers and session health checks. Evaluate hosted browsers and team controls.",
            }),
            textLink("releases", "v0.1.0"),
          ])
        )
      ),
    ];
  }

  const VIEWS = {
    home: buildHomeView,
    how: buildHowView,
    docs: buildDocsView,
    recipes: buildRecipesView,
    security: buildSecurityView,
    releases: buildReleasesView,
    roadmap: buildRoadmapView,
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

  /* Copy command snippet with keyboard-selection fallback when clipboard is unavailable. */
  async function copyCommand(button) {
    const key = button.dataset.copy;
    if (!key || !Object.hasOwn(COMMANDS, key)) {
      return;
    }
    try {
      await navigator.clipboard.writeText(COMMANDS[key]);
      feedbackRegion.textContent = "Copied.";
      button.textContent = "Copied";
      window.setTimeout(() => {
        if (button.isConnected) {
          button.textContent = "Copy";
        }
      }, 1400);
    } catch {
      const terminal = button.closest(".terminal");
      const code = terminal?.querySelector("code");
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
    render();
    window.scrollTo(0, 0);
    mainRoot.focus({ preventScroll: true });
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

    if (button.dataset.copy) {
      void copyCommand(button);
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

    if (button.dataset.transport && (button.dataset.transport === "http" || button.dataset.transport === "stdio")) {
      transportKey = button.dataset.transport;
      render();
      const activeButton = mainRoot.querySelector(`button[data-transport="${transportKey}"]`);
      if (activeButton instanceof HTMLElement) {
        activeButton.focus({ preventScroll: true });
      }
    }
  });

  render();
})();
