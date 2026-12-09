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
      title: "A signed-in browser for your AI tools.",
      description:
        "Connect over MCP. Let your agent read a site you choose and ask before it changes anything under an approval policy.",
      image: "artwork/signal-room.png",
      alt: "A teal beam enters a dark optical switch and stops at an inset gate.",
      caption: "Origin policy decides where every agent request can go.",
    },
    atlas: {
      title: "Give your AI access to the sites you choose.",
      description:
        "Connect an MCP client to a dedicated signed-in browser profile. You choose the exact origin, read access, and which writes wait for approval.",
      image: "artwork/permission-atlas.png",
      alt: "A cream cardstock architectural model with a green path through a brick-red gate.",
      caption: "Each browser profile keeps its own isolated sign-in session.",
    },
    lab: {
      title: "See what your AI can do in a signed-in browser.",
      description:
        "Connect over MCP to local Chromium. Read an approved page, block an outside origin, or hold a write for operator review.",
      image: "artwork/session-lab.png",
      alt: "Blue light passes through two translucent acrylic apertures and stops at a closed third plate.",
      caption: "An ungranted origin stops cleanly at the policy boundary.",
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
      detail: "The MCP client reads the approved page inside the dedicated Vendor Portal profile.",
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
      result: "Navigation blocked",
      time: "",
      detail:
        "The active grant covers https://vendor.example only. Direct loads, redirects, iframes, popups, and WebSockets to billing.example are denied.",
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
      result: "Waiting for operator review",
      time: "",
      detail:
        "Writes pause for a single-use decision bound to the exact client, profile, origin, action, and target.",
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
      result: "Reopen the browser profile",
      time: "",
      detail:
        "Complete login directly in the dedicated local Chromium window, then retry the agent task without changing policy.",
      response: {
        status: "needs_reauth",
        profileId: "vendor-portal",
      },
    },
  };

  const MCP_TOOLS = [
    {
      name: "list_profiles",
      summary: "Lists configured browser profiles and runtime availability for the authenticated client.",
    },
    {
      name: "session_status",
      summary: "Checks whether the profile session is active or reports needs_reauth when a site expires login.",
    },
    {
      name: "navigate",
      summary: "Loads a URL in the client's isolated tab only when the canonical scheme, host, and port are granted.",
    },
    {
      name: "read_page",
      summary: "Returns bounded page text or an accessibility snapshot tagged as untrusted page content.",
    },
    {
      name: "screenshot",
      summary: "Captures a bounded visual screenshot of an approved origin inside the client's owned tab.",
    },
    {
      name: "interact",
      summary: "Executes clicks or form input only against authorized frames, gated by policy or single-use approval.",
    },
  ];

  const COMMANDS = {
    setup: "bun install\nbun run cli up",
    cliUp: "hanson up",
    doctor: "bun run cli doctor --json",
    cloudStatus: "bun run cli cloud status --json",
    http: JSON.stringify(
      {
        mcpServers: {
          hansonhub: {
            type: "http",
            url: "http://127.0.0.1:4321/mcp",
            headers: {
              Authorization: "Bearer <YOUR_HANSON_TOKEN>",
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
            command: "hanson",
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
      el("p", { className: "lede", text: description })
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
      }),
      el("figcaption", { text: art.caption })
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
        el("h2", { id: "access-heading", text: "Inside a browser request" }),
        el("span", { text: "Interactive sample" })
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
            scenarioKey === "approve" ? textLink("security", "Inspect single-use approval rules") : null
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
            el("summary", { text: "Example MCP response" }),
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
        el("h2", { className: "section-title", id: "boundary-heading", text: "The session stays with your browser." }),
        el("p", {
          className: "lede",
          text: "Use a dedicated Chromium profile on your computer. HansOnHub enforces the client, profile, and exact canonical origin before any page read or write runs.",
        }),
        el(
          "div",
          { className: "actions" },
          textLink("security", "See the data boundary"),
          textLink("how", "Trace all 6 MCP tools")
        )
      )
    );
  }

  /* Page builders for the 7 public routes. */
  function buildHomeView() {
    if (direction === "signal") {
      const heading = el("h1", null, "A browser ", el("br"), "for your agent.");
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
                text: "Give your AI access to sites you have signed in to locally. You choose the exact origin it can read and which writes wait for approval.",
              }),
              el(
                "div",
                { className: "actions" },
                actionLink("docs", "Get started", "primary"),
                textLink("how", "See how it works")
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
          el("p", { className: "eyebrow", text: "Open-source local browser gateway for MCP" }),
          el("h1", { text: art.title }),
          el("p", { className: "lede", text: art.description }),
          el(
            "div",
            { className: "actions" },
            actionLink("docs", "Connect an MCP client", "primary"),
            textLink("how", "See the request path")
          ),
          el("p", {
            className: "hero-support",
            text: "Streamable HTTP or stdio | v0.1.0 | Windows verified | Offline guest mode by default",
          })
        ),
        buildAccessProof()
      ),
      el("div", { className: "page-stack" }, buildBoundarySection()),
    ];
  }

  function buildHowView() {
    return [
      introEl(
        "Follow an agent request.",
        "Try a permitted read, a blocked outside origin, a gated write approval, or expired sign-in recovery.",
        "How it works"
      ),
      el(
        "div",
        { className: "page-stack" },
        el(
          "div",
          { className: "request-layout" },
          buildAccessProof(),
          panelEl("The request path", [
            flowEl(["MCP client", "Loopback gateway", "Dedicated Chromium profile", "Approved origin"]),
            el(
              "ol",
              { className: "request-steps" },
              el(
                "li",
                null,
                el("strong", { text: "Connect locally. " }),
                "Clients use Streamable HTTP (http://127.0.0.1:4321/mcp) with a bearer token or local stdio via hanson mcp."
              ),
              el(
                "li",
                null,
                el("strong", { text: "Check the grant. " }),
                "The default-deny policy engine validates the client, profile, and exact canonical origin (scheme, host, and port) on every tool call and network request."
              ),
              el(
                "li",
                null,
                el("strong", { text: "Isolate execution. " }),
                "Each client runs inside its own agent tab with Workers and downloads blocked. Gated writes wait for a single-use operator approval."
              )
            ),
            textLink("security", "See where browser and audit data live"),
          ])
        ),
        panelEl("Six lean MCP tools", [
          el("p", {
            className: "muted",
            text: "Agents never receive raw CDP access or admin endpoints. Every tool call is re-checked against active origin grants.",
          }),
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
          actionLink("docs", "Set up a local session", "primary"),
          textLink("recipes", "Browse sample recipes")
        )
      ),
    ];
  }

  function buildDocsView() {
    return [
      introEl(
        "Run HansOnHub locally.",
        "Start from the repository with Bun and a locally installed Chromium, Google Chrome, or Microsoft Edge browser. Guest Mode runs offline by default.",
        "Docs / Quick start"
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
            panelEl("Make your first approved read", [
              listEl("ol", [
                "Run bun run cli up (or hanson up when using the compiled binary) to start the loopback daemon on 127.0.0.1:4321.",
                "Open the printed local Guest Dashboard URL and authenticate with the bootstrap token.",
                "Launch a dedicated browser profile and sign in to your target site directly in Chromium.",
                "Grant read-only or approval-gated access to that exact origin for your MCP client.",
                "Copy the Streamable HTTP or stdio config snippet into your AI client and run a read_page check.",
              ]),
            ]),
            panelEl("MCP client configuration", [
              el("p", {
                className: "muted",
                text: "Choose Streamable HTTP for a loopback endpoint with bearer authentication or stdio for a local subprocess integration.",
              }),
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
                  : "Stdio (hanson mcp --client <YOUR_CLIENT_ID>)"
              ),
            ])
          ),
          el(
            "section",
            { className: "stack" },
            terminalEl("doctor", "Secret-free local diagnostics"),
            terminalEl("cloudStatus", "Check Guest vs opt-in Connected status"),
            cardEl(
              "Compiled CLI command",
              "When running the compiled Windows executable (dist/hanson.exe) or linked bin, use hanson up, hanson doctor --json, and hanson cloud status directly."
            ),
            cardEl(
              "Recover an expired session",
              "If a website signs you out, session_status returns needs_reauth. Reopen the same dedicated profile in Chromium, sign back in, and retry without changing policies.",
              textLink("security", "Review data boundaries")
            )
          )
        )
      ),
    ];
  }

  function buildRecipesView() {
    return [
      introEl(
        "Start with a small browser task.",
        "Permission-first workflow examples using fictional domains. Every recipe spells out the minimum origin grant it needs.",
        "Recipes"
      ),
      el(
        "div",
        { className: "page-stack" },
        el(
          "div",
          { className: "cards" },
          panelEl("Check a vendor export", [
            el("p", {
              className: "muted",
              text: "Ask whether a scheduled export is ready and return its status and timestamp from the portal.",
            }),
            factsEl([
              ["Site", el("code", { text: "https://vendor.example" })],
              ["Tools", el("code", { text: "navigate, read_page" })],
              ["Policy", badgeEl("Read only", "good")],
            ]),
            textLink("how", "Trace a read"),
          ]),
          panelEl("Read a monthly report total", [
            el("p", {
              className: "muted",
              text: "Pull a summary total from an authenticated reporting view inside a dedicated workspace profile.",
            }),
            factsEl([
              ["Site", el("code", { text: "https://reports.example" })],
              ["Tools", el("code", { text: "read_page, screenshot" })],
              ["Policy", badgeEl("Read only", "good")],
            ]),
            textLink("docs", "Set up a profile"),
          ]),
          panelEl("Confirm an export", [
            el("p", {
              className: "muted",
              text: "Hold the click action in the local Guest Dashboard queue until you approve the exact target once.",
            }),
            factsEl([
              ["Site", el("code", { text: "https://vendor.example" })],
              ["Tools", el("code", { text: "interact" })],
              ["Policy", badgeEl("Approval for writes", "warn")],
            ]),
            textLink("security", "See approval binding"),
          ])
        ),
        cardEl(
          "Use exact origins you control",
          "All example domains here (vendor.example, billing.example, reports.example) are fictional. Grant access only to the exact scheme, host, and port your workflow requires. Remember that even read-only navigation can trigger side effects if a target site mutates state on GET requests."
        )
      ),
    ];
  }

  function buildSecurityView() {
    return [
      introEl(
        "See where the session stays.",
        "Your local Chromium profile holds the signed-in session. HansOnHub stays on loopback by default and stores only the metadata needed to enforce policy.",
        "Security & Privacy"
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
            panelEl("Where data lives locally", [
              flowEl(["MCP client", "Loopback gateway (127.0.0.1)", "Dedicated Chromium profile"]),
              factsEl([
                [
                  "Browser profile disk",
                  "Site cookies and local storage stay inside HANSON_HOME/profiles/<id>/. Never copied into SQLite or exported.",
                ],
                [
                  "Local SQLite (hanson.db)",
                  "Profile metadata, SHA-256 hashed client bearer tokens, canonical origin grants, single-use approvals, and settings (telemetry off by default).",
                ],
                [
                  "Minimal audit log",
                  "Timestamps, IDs, action names, canonical origins (scheme, host, port), decisions, and reason codes only. Full URLs, query parameters, cookies, tokens, passwords, and page bodies are excluded.",
                ],
                [
                  "Opt-in cloud sync",
                  "Guest Mode makes zero outbound network calls. Optional Supabase control-plane sync is disabled unless HANSON_SUPABASE_URL and HANSON_SUPABASE_ANON_KEY are explicitly set.",
                ],
              ]),
            ]),
            panelEl("Default-deny origin enforcement", [
              el("p", {
                className: "muted",
                text: "Grants bind a client to a profile and an exact canonical origin (scheme + host + port). The interceptor enforces that scope across direct loads, HTTP and JS redirects, iframes, popups (including fail-closed rel=noopener attribution), and WebSocket upgrades.",
              }),
              el("p", {
                className: "muted",
                text: "Agent tabs block Worker, SharedWorker, and ServiceWorker registration and cancel agent downloads without affecting operator tabs. Single-use write approvals bind atomically to (clientId, profileId, origin, actionType, targetHash) and reject replay.",
              }),
            ])
          ),
          artworkFigureEl()
        ),
        el(
          "div",
          { className: "cards two" },
          cardEl(
            "Loopback and dashboard hardening",
            "The local server binds to 127.0.0.1, validates Host, exact Origin, and Sec-Fetch-Site headers against DNS rebinding and cross-port CSRF, serves the offline Guest Dashboard with strict CSP, and uses an HttpOnly SameSite=Strict session cookie."
          ),
          cardEl(
            "Single-user workstation scope",
            "Detached Chromium exposes a loopback debugging port so HansOnHub can reattach cleanly after daemon restarts without dropping your sign-in cookies. Run Phase 1 on a single-user workstation where local processes are trusted."
          )
        )
      ),
    ];
  }

  function buildReleasesView() {
    return [
      introEl(
        "Local MVP (v0.1.0).",
        "The Phase 1 local CLI, loopback daemon, MCP server, offline Guest Dashboard, and opt-in Phase 2 Supabase control-plane foundation are implemented.",
        "Releases"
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
            panelEl("v0.1.0", [
              badgeEl("Windows verified (source + dist/hanson.exe)", "good"),
              el("p", {
                className: "muted",
                text: "Verified on Windows from source and as a compiled standalone Bun executable across unit and real-Chromium E2E tests.",
              }),
              listEl("ul", [
                "Detached Chromium profiles with CDP reattachment across daemon restarts and needs_reauth detection.",
                "Exact canonical origin enforcement across loads, redirects, iframes, popups, WebSockets, Workers, and downloads.",
                "Streamable HTTP (/mcp) and stdio (hanson mcp) transports exposing 6 lean tools plus single-use write approvals.",
                "Offline loopback Guest Dashboard with Signal Room, Permission Atlas, and Session Lab themes, minimal audit log, and privacy JSON export.",
                "Opt-in Phase 2 Supabase schema (forced RLS, privacy RPCs) and sanitized sync adapter (hanson cloud status) while Guest Mode stays offline.",
              ]),
              el(
                "div",
                { className: "actions" },
                actionLink("docs", "Run from source", "primary"),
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
                )
              ),
            ]),
            cardEl(
              "Next verification milestones",
              "Clean macOS and Linux host verification, browser discovery checks across platforms, npm distribution (npx hanson up), and Executor dogfooding.",
              textLink("roadmap", "See the roadmap")
            )
          ),
          el(
            "section",
            { className: "stack" },
            terminalEl("setup", "Source quick start"),
            terminalEl("doctor", "Local environment check"),
            terminalEl("cloudStatus", "Cloud sync status check")
          )
        )
      ),
    ];
  }

  function buildRoadmapView() {
    return [
      introEl(
        "Local first. Connected relay next.",
        "Honest availability labels separating what is shipped today from planned remote connectivity and future research.",
        "Roadmap"
      ),
      el(
        "div",
        { className: "page-stack" },
        el(
          "div",
          { className: "cards" },
          panelEl("Phase 1: Local core", [
            badgeEl("Shipped | Windows verified", "good"),
            el("p", {
              className: "muted",
              text: "MIT-licensed loopback gateway, CLI, 6 MCP tools, offline Guest Dashboard, exact origin grants, single-use approvals, and privacy export. Next: macOS/Linux verification and npm packaging.",
            }),
            textLink("docs", "Run from source"),
          ]),
          panelEl("Phase 2: Control plane & relay", [
            badgeEl("Foundation shipped | Relay planned", "warn"),
            el("p", {
              className: "muted",
              text: "Opt-in Supabase Postgres schema with forced RLS, outbound sanitizer, and this public Cloudflare Pages site are live. Planned next: Cloudflare Workers + Durable Objects relay, paired node sync, hosted web dashboard, and approval notifications.",
            }),
            textLink("security", "Inspect the data boundary"),
          ]),
          panelEl("Phase 3+: Always-on & teams", [
            badgeEl("Planned & research"),
            el("p", {
              className: "muted",
              text: "OS service installers (LaunchAgent, systemd, Task Scheduler), background session-health polling, contributed recipes, hosted browser custody research, and team SSO and org policies.",
            }),
            textLink("releases", "See v0.1.0 release notes"),
          ])
        ),
        cardEl(
          "Current operating mode",
          "Your local workstation hosts the dedicated Chromium profile and enforces all origin and approval policies. Availability follows that machine and its network while Guest Mode stays strictly offline."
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
      feedbackRegion.textContent = "Copied command to clipboard.";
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
      feedbackRegion.textContent = "Command selected. Press Ctrl+C or Cmd+C to copy.";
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
    feedbackRegion.textContent = `Switched visual direction to ${directionSelect.selectedOptions[0]?.textContent || direction}.`;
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
