/*
 * Public route views for HansOnHub:
 * home, how, docs, recipes, security, pricing, releases, and roadmap.
 * Each route uses a distinct layout grammar tailored to its content instead of
 * repeating identical card grids, and preserves exact CLI commands and limits.
 */

import { mountAmbientShader } from "../ambient-shader.js";
import {
  buildSignalScene,
  cleanupSignalScene,
  selectSignalScenario as selectSceneScenario,
} from "../components/signal-scene.js";
import {
  COMMANDS,
  GITHUB_RELEASES_URL,
  INSTALL_METHODS,
  MCP_TOOLS,
  PLANNED_TIERS,
  PRICING_ROWS,
  RECIPES,
  RELAY_MCP_URL,
  RELEASES,
  REQUEST_TRACE_STEPS,
  ROADMAP_PHASES,
  SECURITY_MATRIX,
} from "../data/public-content.js";
import {
  actionLink,
  announce,
  badgeEl,
  copyText,
  el,
  factsEl,
  introEl,
  listEl,
  terminalEl,
  textLink,
} from "../dom.js";
import { browserBadge, clientBadge, domainBadge, icon } from "../icons.js";

const DOCS_PROGRESS_KEY = "hansonhub.docs.progress";
const DOCS_STEP_KEYS = Object.freeze(["install", "connect", "firstRead"]);

/* Load session-scoped setup step progress safely for the #docs Goal Gradient strip. */
function loadDocsProgress() {
  const defaults = { install: false, connect: false, firstRead: false };
  try {
    const raw = window.sessionStorage.getItem(DOCS_PROGRESS_KEY);
    if (!raw) {
      return defaults;
    }
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return {
        install: Boolean(parsed.install),
        connect: Boolean(parsed.connect),
        firstRead: Boolean(parsed.firstRead),
      };
    }
  } catch {
    // Ignore storage restrictions in private browsing modes.
  }
  return defaults;
}

function saveDocsProgress(progress) {
  try {
    window.sessionStorage.setItem(DOCS_PROGRESS_KEY, JSON.stringify(progress));
  } catch {
    // Ignore storage write errors.
  }
}

/* Persistent lightweight UI selections for interactive public widgets. */
const viewState = {
  traceStepKey: "policy",
  installMethod: "npm",
  connectMode: "http",
  recipeKey: "vendor-export",
  docsProgress: loadDocsProgress(),
  shaderCleanup: null,
  lastOnRerender: null,
};

/* Switch active Signal Scene scenario and trigger rerender fallback if unmounted. */
export function selectSignalScenario(scenarioKey) {
  selectSceneScenario(scenarioKey);
}

/* Clear active walkthrough intervals, WebGL shader, and mounted references on unmount. */
export function cleanupPublicView() {
  cleanupSignalScene();
  if (typeof viewState.shaderCleanup === "function") {
    viewState.shaderCleanup();
    viewState.shaderCleanup = null;
  }
  viewState.lastOnRerender = null;
}

/* Sheer 32px glass icon squircle bay shared by Security zones and Recipe preview header. */
function iconBay(name, size = 16) {
  return el("span", { className: "icon-bay", attrs: { "aria-hidden": "true" } }, icon(name, { size }));
}

/* Compact 1-click copyable agent onboarding prompt card shared across Docs and external callers. */
export function buildAgentPromptCard() {
  const copyBtn = el(
    "button",
    {
      className: "button primary small",
      attrs: { type: "button" },
      dataset: { copyLabel: "Copy prompt" },
      on: {
        click: (event) => {
          const btn = event.currentTarget;
          if (btn instanceof HTMLButtonElement) {
            void copyText(COMMANDS.agentPrompt, btn);
          }
        },
      },
    },
    icon("copy", { size: 14 }),
    el("span", { text: "Copy prompt" })
  );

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
        { className: "agent-prompt-copy" },
        el("h3", { id: "agent-prompt-heading", text: "Let your coding agent set it up" }),
        el("p", {
          className: "muted",
          text: "Paste into Claude Code, Cursor, or Codex to initialize HansOnHub, run doctor --fix, and print your MCP config.",
        })
      ),
      copyBtn
    ),
    el("pre", { className: "agent-prompt-code" }, el("code", { text: COMMANDS.agentPrompt }))
  );
}

/* Reusable Universal OAuth 2.1 MCP endpoint card for Docs Connect and Beta Console. */
export function buildUniversalMcpPanel() {
  const copyBtn = el(
    "button",
    {
      className: "button primary small",
      attrs: { type: "button" },
      dataset: { copyLabel: "Copy URL" },
      on: {
        click: (event) => {
          const btn = event.currentTarget;
          if (btn instanceof HTMLButtonElement) {
            void copyText(RELAY_MCP_URL, btn);
          }
        },
      },
    },
    icon("copy", { size: 14 }),
    el("span", { text: "Copy URL" })
  );

  return el(
    "div",
    { className: "oauth-url-card" },
    el(
      "div",
      { className: "agent-prompt-head" },
      el(
        "div",
        { className: "agent-prompt-copy" },
        el("h3", { text: "Universal MCP OAuth URL" }),
        el("p", {
          className: "muted",
          text: "OAuth 2.1 + PKCE clients (Executor, Claude, Cursor, Codex) only need this URL after you run hansonhub login.",
        })
      ),
      copyBtn
    ),
    el("pre", { className: "agent-prompt-code" }, el("code", { text: RELAY_MCP_URL }))
  );
}

/* -------------------------------------------------------------------------- */
/* #home: Split optical-gate hero -> Workstation Boundary -> Setup prompt row */
/* -------------------------------------------------------------------------- */

function buildWorkstationBoundaryDiagram() {
  return el(
    "section",
    {
      className: "boundary-scene",
      dataset: { scScene: "boundary", scState: "complete" },
      attrs: { "aria-labelledby": "boundary-heading" },
    },
    el(
      "div",
      { className: "boundary-head" },
      el("h2", {
        id: "boundary-heading",
        className: "section-title",
        text: "Your sign-in stays on your machine.",
      }),
      textLink("security", "Security model")
    ),
    el(
      "div",
      { className: "boundary-diagram", attrs: { role: "group", "aria-label": "Workstation trust boundary diagram" } },
      el(
        "div",
        { className: "boundary-node boundary-client" },
        el("div", { className: "boundary-node-title" }, icon("cpu", { size: 16 }), el("span", { text: "MCP client" })),
        el("p", { className: "muted", text: "Claude, Cursor, Codex, or Executor" })
      ),
      el(
        "div",
        { className: "boundary-trace", attrs: { "aria-hidden": "true" } },
        el("span", { className: "boundary-trace-track" }),
        el("span", { className: "boundary-trace-fill" })
      ),
      el(
        "div",
        { className: "boundary-node boundary-gate" },
        el("div", { className: "boundary-node-title" }, icon("shield", { size: 16 }), el("span", { text: "Optical gate" })),
        el("code", { className: "boundary-mono", text: "127.0.0.1" }),
        el("p", { className: "muted", text: "Exact origin allowlist + per-write check" })
      ),
      el(
        "div",
        { className: "boundary-wall", attrs: { "aria-hidden": "true" } },
        el("span", { className: "boundary-wall-line" }),
        el("span", { className: "boundary-wall-tag", text: "Local wall" })
      ),
      el(
        "div",
        { className: "boundary-workstation" },
        el(
          "div",
          { className: "boundary-workstation-head" },
          el("span", { className: "boundary-workstation-label", text: "Your workstation" }),
          el(
            "span",
            { className: "boundary-cookie-pill" },
            icon("lock", { size: 13 }),
            el("span", { text: "Cookies stay here" })
          )
        ),
        el(
          "div",
          { className: "boundary-profile-reveal" },
          el(
            "div",
            { className: "boundary-profile-box" },
            el("div", { className: "boundary-node-title" }, icon("globe", { size: 16 }), el("span", { text: "Signed-in Chromium profile" })),
            el("code", { className: "boundary-mono", text: "HANSONHUB_HOME/profiles/<id>/" })
          )
        )
      )
    )
  );
}

function buildHomePromptStrip() {
  const copyBtn = el(
    "button",
    {
      className: "button small",
      attrs: { type: "button" },
      dataset: { copyLabel: "Copy setup prompt" },
      on: {
        click: (event) => {
          const btn = event.currentTarget;
          if (btn instanceof HTMLButtonElement) {
            void copyText(COMMANDS.agentPrompt, btn);
          }
        },
      },
    },
    icon("copy", { size: 14 }),
    el("span", { text: "Copy setup prompt" })
  );

  return el(
    "section",
    { className: "home-prompt-strip", attrs: { "aria-label": "Agent setup prompt" } },
    el(
      "div",
      { className: "home-prompt-info" },
      icon("terminal", { size: 16, className: "home-prompt-icon" }),
      el("strong", { text: "Let your agent configure it" }),
      el("code", { className: "home-prompt-cmd", text: COMMANDS.npxInit })
    ),
    el(
      "div",
      { className: "home-prompt-actions" },
      copyBtn,
      textLink("docs", "View Docs")
    )
  );
}

function buildWorksWithStrip() {
  return el(
    "section",
    { className: "home-compat-strip", attrs: { "aria-label": "Compatible MCP clients and browsers" } },
    el(
      "div",
      { className: "brand-strip" },
      el("span", { className: "brand-strip-label", text: "Works with" }),
      clientBadge("Claude"),
      clientBadge("Cursor"),
      clientBadge("Codex"),
      clientBadge("Executor")
    ),
    el(
      "div",
      { className: "brand-strip" },
      el("span", { className: "brand-strip-label", text: "Browsers" }),
      browserBadge("Chrome"),
      browserBadge("Brave"),
      browserBadge("Edge")
    )
  );
}

function buildHomeView({ onRerender } = {}) {
  viewState.lastOnRerender = onRerender || null;
  if (typeof viewState.shaderCleanup === "function") {
    viewState.shaderCleanup();
    viewState.shaderCleanup = null;
  }

  const heroInstallCopyBtn = el(
    "button",
    {
      className: "button small hero-install-copy",
      attrs: { type: "button", "aria-label": "Copy npx @hansonhub/cli up" },
      dataset: { copyLabel: "Copy" },
      on: {
        click: (event) => {
          const btn = event.currentTarget;
          if (btn instanceof HTMLButtonElement) {
            void copyText(COMMANDS.npxUp, btn);
          }
        },
      },
    },
    icon("copy", { size: 13 }),
    el("span", { text: "Copy" })
  );

  const heroInstallBar = el(
    "div",
    { className: "hero-install-pill", attrs: { role: "group", "aria-label": "One-line install command" } },
    icon("terminal", { size: 15, className: "hero-install-icon" }),
    el("code", { className: "hero-install-code", text: COMMANDS.npxUp }),
    heroInstallCopyBtn
  );

  const heroSection = el(
    "section",
    { className: "home-hero", attrs: { "aria-labelledby": "home-hero-heading" } },
    el(
      "div",
      { className: "home-hero-copy" },
      el("h1", {
        id: "home-hero-heading",
        text: "Give AI access to the sites you choose.",
      }),
      el("p", {
        className: "lede",
        text: "A local MCP gateway for your signed-in browser. Approve sensitive actions one at a time.",
      }),
      heroInstallBar,
      el(
        "div",
        { className: "home-hero-actions" },
        actionLink("docs", "Quick start", "primary", { iconName: "terminal" }),
        actionLink("console", "Open Beta Console", "small"),
        textLink("security", "Security model")
      )
    ),
    buildSignalScene({ onRerender })
  );

  /* Mount polite-GPU WebGL2 optical caustic shader behind hero; cleaned up on route unmount. */
  viewState.shaderCleanup = mountAmbientShader(heroSection);

  return el(
    "div",
    { className: "public-view view-home" },
    heroSection,
    buildWorksWithStrip(),
    buildWorkstationBoundaryDiagram(),
    buildHomePromptStrip()
  );
}

/* -------------------------------------------------------------------------- */
/* #how: Selectable interactive request trace + 6-row MCP tool command index  */
/* -------------------------------------------------------------------------- */

function buildHowView() {
  const stepButtons = new Map();
  const detailHost = el("div", { className: "trace-detail-panel" });

  const renderDetail = () => {
    const step =
      REQUEST_TRACE_STEPS.find((s) => s.key === viewState.traceStepKey) ||
      REQUEST_TRACE_STEPS[1];
    const currentIdx = REQUEST_TRACE_STEPS.indexOf(step);

    for (const [key, btn] of stepButtons.entries()) {
      const idx = REQUEST_TRACE_STEPS.findIndex((s) => s.key === key);
      btn.setAttribute("aria-pressed", key === step.key ? "true" : "false");
      btn.dataset.passed = idx <= currentIdx ? "true" : "false";
    }

    const prevStep = REQUEST_TRACE_STEPS[Math.max(0, currentIdx - 1)];
    const nextStep = REQUEST_TRACE_STEPS[Math.min(REQUEST_TRACE_STEPS.length - 1, currentIdx + 1)];

    detailHost.replaceChildren(
      el(
        "div",
        { className: "trace-detail-head" },
        el(
          "div",
          { className: "trace-detail-title" },
          el("span", { className: "trace-step-num", text: `Step ${step.index} of ${REQUEST_TRACE_STEPS.length}` }),
          el("h2", { text: `${step.label}: ${step.actor}` })
        ),
        badgeEl(step.badge, step.tone)
      ),
      el("p", { className: "trace-detail-summary", text: step.summary }),
      el(
        "div",
        { className: "trace-detail-grid" },
        el(
          "div",
          { className: "trace-check-box" },
          el("span", { className: "trace-meta-label", text: "Enforced check" }),
          el("p", { className: "muted", text: step.check })
        ),
        el(
          "div",
          { className: "trace-sample-box" },
          el("span", { className: "trace-meta-label", text: "Observed wire trace" }),
          el("pre", null, el("code", { text: step.sample }))
        )
      ),
      el(
        "div",
        { className: "trace-nav-row" },
        el(
          "button",
          {
            className: "button small",
            text: "Previous stage",
            attrs: { type: "button", disabled: currentIdx === 0 },
            on: {
              click: () => {
                viewState.traceStepKey = prevStep.key;
                renderDetail();
              },
            },
          }
        ),
        el(
          "button",
          {
            className: "button small",
            text: "Next stage",
            attrs: { type: "button", disabled: currentIdx === REQUEST_TRACE_STEPS.length - 1 },
            on: {
              click: () => {
                viewState.traceStepKey = nextStep.key;
                renderDetail();
              },
            },
          }
        )
      )
    );
  };

  const trackBar = el(
    "div",
    {
      className: "trace-steps",
      attrs: { role: "group", "aria-label": "Request path stages" },
    },
    REQUEST_TRACE_STEPS.map((step) => {
      const btn = el(
        "button",
        {
          className: "trace-step-btn",
          attrs: { type: "button", "aria-pressed": "false" },
          dataset: { traceStep: step.key },
          on: {
            click: () => {
              viewState.traceStepKey = step.key;
              renderDetail();
              announce(`Stage ${step.index}: ${step.label}`);
            },
          },
        },
        el("span", { className: "trace-step-index", text: step.index }),
        el("span", { className: "trace-step-name", text: step.label })
      );
      stepButtons.set(step.key, btn);
      return btn;
    })
  );

  renderDetail();

  /* Compact 6-row MCP tool command index (ruled list instead of equal cards). */
  const toolIndex = el(
    "section",
    { className: "tool-index-section", attrs: { "aria-labelledby": "mcp-tools-heading" } },
    el(
      "div",
      { className: "section-header-row" },
      el("h2", { id: "mcp-tools-heading", className: "section-title", text: "MCP tool index" }),
      el("span", { className: "muted", text: "6 scoped browser primitives" })
    ),
    el(
      "div",
      { className: "tool-index-list", attrs: { role: "list" } },
      MCP_TOOLS.map((tool) =>
        el(
          "div",
          { className: "tool-index-row", attrs: { role: "listitem" } },
          el("code", { className: "tool-index-name", text: tool.name }),
          el("span", { className: "tool-index-desc muted", text: tool.summary }),
          badgeEl(tool.scope, tool.tone)
        )
      )
    )
  );

  return el(
    "div",
    { className: "public-view view-how" },
    introEl(
      "How it works",
      "Inspect each stage an MCP request crosses between your assistant and your local browser."
    ),
    el(
      "div",
      { className: "page-stack" },
      el("section", { className: "trace-workbench", attrs: { "aria-label": "Interactive request trace" } }, trackBar, detailHost),
      toolIndex,
      el(
        "div",
        { className: "actions" },
        actionLink("docs", "Quick start", "primary", { iconName: "terminal" }),
        textLink("recipes", "See recipes"),
        textLink("security", "Security rules")
      )
    )
  );
}

/* -------------------------------------------------------------------------- */
/* #docs: Numbered sequence 1. Install -> 2. Connect -> 3. First approved read */
/* -------------------------------------------------------------------------- */

function buildDocsView() {
  /* Goal Gradient setup progress strip starting at 20% banked (never 0%). */
  const progressTitleEl = el("strong", { className: "docs-progress-title" });
  const progressPctEl = el("span", { className: "docs-progress-pct mono" });
  const progressFillEl = el("span", { className: "docs-progress-fill" });
  const progressTrackEl = el(
    "div",
    {
      className: "docs-progress-track",
      attrs: {
        role: "progressbar",
        "aria-label": "Setup progress",
        "aria-valuemin": "0",
        "aria-valuemax": "100",
        "aria-valuenow": "20",
      },
    },
    progressFillEl
  );
  const stepCheckButtons = new Map();
  const stepItems = new Map();

  const resetProgressBtn = el(
    "button",
    {
      className: "button ghost small docs-progress-reset",
      text: "Reset",
      attrs: { type: "button", hidden: true },
      on: {
        click: () => {
          viewState.docsProgress = { install: false, connect: false, firstRead: false };
          saveDocsProgress(viewState.docsProgress);
          syncDocsProgress();
          announce("Setup progress reset.");
        },
      },
    }
  );

  function syncDocsProgress() {
    const doneCount = DOCS_STEP_KEYS.filter((k) => viewState.docsProgress[k]).length;
    const pct = doneCount === 0 ? 20 : doneCount === 1 ? 47 : doneCount === 2 ? 74 : 100;
    const label =
      doneCount === 0
        ? "Step 1 ready (20% banked)"
        : doneCount === 1
          ? "1 of 3 setup steps done"
          : doneCount === 2
            ? "2 of 3 setup steps done"
            : "All 3 setup steps complete";

    progressTitleEl.textContent = label;
    progressPctEl.textContent = `${pct}%`;
    progressTrackEl.setAttribute("aria-valuenow", String(pct));
    progressFillEl.dataset.progressStep = String(doneCount);
    resetProgressBtn.hidden = doneCount === 0;

    for (const key of DOCS_STEP_KEYS) {
      const isDone = Boolean(viewState.docsProgress[key]);
      const checkBtn = stepCheckButtons.get(key);
      if (checkBtn) {
        checkBtn.setAttribute("aria-pressed", isDone ? "true" : "false");
        checkBtn.replaceChildren(
          icon(isDone ? "checkCircle" : "check", { size: 13 }),
          el("span", { text: isDone ? "Done" : "Mark done" })
        );
      }
      const stepLi = stepItems.get(key);
      if (stepLi) {
        stepLi.dataset.done = isDone ? "true" : "false";
      }
    }
  }

  function markStepComplete(key) {
    if (!viewState.docsProgress[key]) {
      viewState.docsProgress = { ...viewState.docsProgress, [key]: true };
      saveDocsProgress(viewState.docsProgress);
      syncDocsProgress();
    }
  }

  function buildStepToggle(key, stepLabel) {
    const btn = el(
      "button",
      {
        className: "docs-step-check",
        attrs: { type: "button", "aria-pressed": "false", "aria-label": `Mark ${stepLabel} done` },
        dataset: { docsStepToggle: key },
        on: {
          click: () => {
            const next = !viewState.docsProgress[key];
            viewState.docsProgress = { ...viewState.docsProgress, [key]: next };
            saveDocsProgress(viewState.docsProgress);
            syncDocsProgress();
            announce(next ? `${stepLabel} marked done.` : `${stepLabel} marked pending.`);
          },
        },
      }
    );
    stepCheckButtons.set(key, btn);
    return btn;
  }

  const progressStrip = el(
    "section",
    { className: "docs-progress-strip", attrs: { "aria-label": "Setup progress" } },
    el(
      "div",
      { className: "docs-progress-head" },
      el("div", { className: "docs-progress-meta" }, progressTitleEl, progressPctEl),
      resetProgressBtn
    ),
    progressTrackEl
  );

  /* Step 1: Install method selector (source / exe / npm) with explicit availability. */
  const installButtons = new Map();
  const installBody = el("div", { className: "docs-dynamic-slot" });

  const renderInstallBody = () => {
    const method = INSTALL_METHODS[viewState.installMethod] || INSTALL_METHODS.source;
    for (const [key, btn] of installButtons.entries()) {
      btn.setAttribute("aria-pressed", key === method.key ? "true" : "false");
    }
    installBody.replaceChildren(
      el(
        "div",
        { className: "docs-method-meta" },
        badgeEl(method.badge, method.tone),
        el("p", { className: "muted", text: method.note })
      ),
      terminalEl(method.command, method.commandLabel, { wrap: method.wrap })
    );
  };

  const installTabs = el(
    "div",
    { className: "segmented", attrs: { role: "group", "aria-label": "Install method" } },
    Object.values(INSTALL_METHODS).map((method) => {
      const btn = el(
        "button",
        {
          text: method.label,
          attrs: { type: "button", "aria-pressed": "false" },
          dataset: { installMethod: method.key },
          on: {
            click: () => {
              viewState.installMethod = method.key;
              renderInstallBody();
            },
          },
        }
      );
      installButtons.set(method.key, btn);
      return btn;
    })
  );
  renderInstallBody();

  /* Step 2: Connect transport selector (Local HTTP / Stdio / OAuth 2.1 MCP). */
  const connectButtons = new Map();
  const connectBody = el("div", { className: "docs-dynamic-slot" });

  const renderConnectBody = () => {
    const mode = viewState.connectMode;
    for (const [key, btn] of connectButtons.entries()) {
      btn.setAttribute("aria-pressed", key === mode ? "true" : "false");
    }
    if (mode === "stdio") {
      connectBody.replaceChildren(
        terminalEl(COMMANDS.stdio, "Stdio (hansonhub mcp --client <YOUR_CLIENT_ID>)", {
          iconName: "code",
        }),
        el("p", {
          className: "muted docs-inline-hint",
          text: "Run hansonhub token list to inspect active client IDs for stdio config and per-client origin grants.",
        })
      );
      return;
    }
    if (mode === "oauth") {
      connectBody.replaceChildren(
        terminalEl(COMMANDS.cliLogin, "1. Pair your workstation once via browser sign-in"),
        buildUniversalMcpPanel()
      );
      return;
    }
    connectBody.replaceChildren(
      terminalEl(COMMANDS.http, "Streamable HTTP (http://127.0.0.1:4321/mcp)", {
        iconName: "code",
      }),
      el("p", {
        className: "muted docs-inline-hint",
        text: "hansonhub up prints a one-time bearer token on first run. Mint another any time with hansonhub token create <name>.",
      })
    );
  };

  const connectTabs = el(
    "div",
    { className: "segmented", attrs: { role: "group", "aria-label": "MCP client transport" } },
    [
      ["http", "Local HTTP"],
      ["stdio", "Stdio"],
      ["oauth", "OAuth MCP"],
    ].map(([key, label]) => {
      const btn = el("button", {
        text: label,
        attrs: { type: "button", "aria-pressed": "false" },
        dataset: { connectMode: key },
        on: {
          click: () => {
            viewState.connectMode = key;
            renderConnectBody();
          },
        },
      });
      connectButtons.set(key, btn);
      return btn;
    })
  );
  renderConnectBody();

  /* Native <details> disclosures for troubleshooting, health repair, and manual pairing. */
  const troubleshooting = el(
    "section",
    { className: "docs-troubleshooting", id: "troubleshooting", attrs: { "aria-labelledby": "trouble-heading" } },
    el("h2", { id: "trouble-heading", className: "section-title", text: "Troubleshooting" }),
    el(
      "div",
      { className: "disclosure-list" },
      el(
        "details",
        { className: "disclosure" },
        el("summary", null, icon("wrench", { size: 15 }), el("span", { text: "Health check and auto-fix" })),
        el(
          "div",
          { className: "disclosure-body" },
          el("p", {
            className: "muted",
            text: "Verify Chromium attachment, daemon health, keychain storage, and local MCP endpoints in one command.",
          }),
          terminalEl(COMMANDS.doctor, "Run local diagnostics")
        )
      ),
      el(
        "details",
        { className: "disclosure" },
        el("summary", null, icon("refresh", { size: 15 }), el("span", { text: "Expired sign-in (needs_reauth)" })),
        el(
          "div",
          { className: "disclosure-body" },
          el("p", {
            className: "muted",
            text: "When session_status returns needs_reauth, reopen the same browser profile on your workstation, sign in directly, and retry your MCP call.",
          })
        )
      ),
      el(
        "details",
        { className: "disclosure" },
        el("summary", null, icon("server", { size: 15 }), el("span", { text: "Manual node pairing and relay status" })),
        el(
          "div",
          { className: "disclosure-body" },
          el("p", {
            className: "muted",
            text: "Pair a named workstation manually or check active relay and control-plane configuration.",
          }),
          terminalEl(COMMANDS.pairCli, "Pair a node from CLI"),
          terminalEl(COMMANDS.cloudStatus, "Check cloud and relay configuration")
        )
      )
    )
  );

  /* Advance progress automatically whenever a user copies a command inside Step 1 or Step 2. */
  const handleCopyProgress = (stepKey) => (event) => {
    const target = event.target;
    if (target instanceof Element && target.closest("button[data-copy-label]")) {
      markStepComplete(stepKey);
    }
  };

  const installStepEl = el(
    "li",
    { className: "docs-step", id: "install", on: { click: handleCopyProgress("install") } },
    el("span", { className: "docs-step-num", text: "1" }),
    el(
      "div",
      { className: "docs-step-body" },
      el(
        "div",
        { className: "docs-step-head" },
        el("h2", { text: "Install and start the local daemon" }),
        buildStepToggle("install", "Step 1")
      ),
      installTabs,
      installBody,
      el(
        "div",
        { className: "platform-strip", attrs: { "aria-label": "Platform verification status" } },
        badgeEl("Windows: Verified locally", "good"),
        badgeEl("macOS: CI-tested", "warn"),
        badgeEl("Linux: CI-tested", "warn")
      )
    )
  );

  const connectStepEl = el(
    "li",
    { className: "docs-step", id: "connect", on: { click: handleCopyProgress("connect") } },
    el("span", { className: "docs-step-num", text: "2" }),
    el(
      "div",
      { className: "docs-step-body" },
      el(
        "div",
        { className: "docs-step-head" },
        el("h2", { text: "Connect your MCP client" }),
        buildStepToggle("connect", "Step 2")
      ),
      connectTabs,
      connectBody,
      buildAgentPromptCard()
    )
  );

  const firstReadStepEl = el(
    "li",
    { className: "docs-step", id: "first-read" },
    el("span", { className: "docs-step-num", text: "3" }),
    el(
      "div",
      { className: "docs-step-body" },
      el(
        "div",
        { className: "docs-step-head" },
        el("h2", { text: "Run your first approved read" }),
        buildStepToggle("firstRead", "Step 3")
      ),
      listEl("ol", [
        "Launch a local Chromium profile and sign in to your site normally.",
        "Grant your client read access to that exact canonical origin in the Guest Console or Beta Console.",
        "Ask your assistant to check the page with read_page, and 1-click allow any companion read origin if prompted.",
      ]),
      el(
        "div",
        { className: "actions" },
        actionLink("console", "Open Beta Console", "primary", { iconName: "server" }),
        textLink("recipes", "Browse recipes")
      )
    )
  );

  stepItems.set("install", installStepEl);
  stepItems.set("connect", connectStepEl);
  stepItems.set("firstRead", firstReadStepEl);
  syncDocsProgress();

  return el(
    "div",
    { className: "public-view view-docs" },
    introEl(
      "Quick start",
      "Run HansOnHub locally on your workstation and connect your MCP client in three steps."
    ),
    el(
      "div",
      { className: "page-stack" },
      progressStrip,
      el("ol", { className: "docs-sequence" }, installStepEl, connectStepEl, firstReadStepEl),
      troubleshooting
    )
  );
}

/* -------------------------------------------------------------------------- */
/* #recipes: Split selectable recipe list beside ONE live preview pane        */
/* -------------------------------------------------------------------------- */

function buildRecipesView({ onNavigate } = {}) {
  const listButtons = new Map();
  const previewPane = el("section", {
    className: "panel recipe-preview",
    attrs: { "aria-live": "polite" },
  });

  const renderPreview = () => {
    const recipe = RECIPES.find((r) => r.key === viewState.recipeKey) || RECIPES[0];
    for (const [key, btn] of listButtons.entries()) {
      btn.setAttribute("aria-pressed", key === recipe.key ? "true" : "false");
    }

    const nextAction = recipe.nextScenario
      ? el(
          "button",
          {
            className: "button primary small",
            attrs: { type: "button" },
            on: {
              click: () => {
                selectSceneScenario(recipe.nextScenario);
                if (typeof onNavigate === "function") {
                  onNavigate(recipe.nextRoute, { scenario: recipe.nextScenario });
                } else {
                  window.location.hash = `#${recipe.nextRoute}`;
                }
              },
            },
          },
          icon("lock", { size: 14 }),
          el("span", { text: recipe.nextLabel })
        )
      : textLink(recipe.nextRoute, recipe.nextLabel);

    previewPane.replaceChildren(
      el(
        "div",
        { className: "recipe-preview-head" },
        el("div", { className: "recipe-preview-title" }, iconBay(recipe.icon, 16), el("h2", { text: recipe.title })),
        el(
          "div",
          { className: "recipe-preview-badges" },
          browserBadge("Chrome"),
          badgeEl("Fictional *.example domain"),
          badgeEl(recipe.shortPolicy, recipe.tone, recipe.icon)
        )
      ),
      factsEl([
        ["Site origin", domainBadge(recipe.origin)],
        ["Allowed tools", el("code", { text: recipe.tools })],
        ["Policy mode", recipe.policyMode],
        ["Agent prompt", recipe.prompt],
      ]),
      el(
        "div",
        { className: "recipe-outcome-box", dataset: { tone: recipe.tone } },
        el(
          "div",
          { className: "recipe-outcome-head" },
          badgeEl(recipe.outcomeLabel, recipe.tone),
          el("strong", { text: recipe.outcomeTitle })
        ),
        el("p", { className: "muted", text: recipe.outcomeDetail }),
        el("pre", { className: "recipe-payload" }, el("code", { text: JSON.stringify(recipe.payload, null, 2) }))
      ),
      recipe.isReadOnly
        ? el(
            "aside",
            { className: "recipe-caveat" },
            icon("alertTriangle", { size: 15 }),
            el("p", {
              text: "Read-only caveat: loading a page can still change data on sites that trigger writes on GET requests.",
            })
          )
        : null,
      el("div", { className: "actions" }, nextAction)
    );
  };

  const recipeList = el(
    "div",
    {
      className: "recipe-list",
      attrs: { role: "group", "aria-label": "Example recipes" },
    },
    RECIPES.map((recipe) => {
      const btn = el(
        "button",
        {
          className: "recipe-item",
          attrs: { type: "button", "aria-pressed": "false" },
          dataset: { recipe: recipe.key },
          on: {
            click: () => {
              viewState.recipeKey = recipe.key;
              renderPreview();
              announce(`Selected recipe: ${recipe.title}`);
            },
          },
        },
        el("span", { className: "recipe-item-title", text: recipe.title }),
        el(
          "span",
          { className: "recipe-item-meta" },
          domainBadge(recipe.origin, { size: 13 }),
          badgeEl(recipe.shortPolicy, recipe.tone)
        )
      );
      listButtons.set(recipe.key, btn);
      return btn;
    })
  );

  renderPreview();

  return el(
    "div",
    { className: "public-view view-recipes" },
    introEl(
      "Recipes",
      "Pick a workflow to inspect its exact origin grant, tool scope, and policy outcome. All examples use fictional *.example domains."
    ),
    el("div", { className: "page-stack" }, el("div", { className: "recipe-workspace" }, recipeList, previewPane))
  );
}

/* -------------------------------------------------------------------------- */
/* #security: Architecture diagram + Decision matrix + Workstation notice     */
/* -------------------------------------------------------------------------- */

function buildSecurityView() {
  const architectureDiagram = el(
    "section",
    {
      className: "sec-architecture",
      id: "data-boundary",
      attrs: { "aria-labelledby": "sec-arch-heading" },
    },
    el("h2", { id: "sec-arch-heading", className: "section-title", text: "Where data lives and transits" }),
    el(
      "div",
      { className: "sec-zones" },
      el(
        "article",
        { className: "sec-zone is-local" },
        el("div", { className: "sec-zone-head" }, iconBay("lock", 16), el("h3", { text: "Your workstation" }), badgeEl("Local only", "good")),
        el("p", {
          className: "muted",
          text: "Cookies, site storage, detached Chromium profiles, SHA-256 token hashes, and policy enforcement remain on your machine.",
        }),
        el("code", { className: "sec-zone-path", text: "HANSONHUB_HOME/profiles/<id>/" })
      ),
      el(
        "div",
        { className: "sec-zone-arrow", attrs: { "aria-hidden": "true" } },
        icon("chevronRight", { size: 18 })
      ),
      el(
        "article",
        { className: "sec-zone is-relay" },
        el("div", { className: "sec-zone-head" }, iconBay("globe", 16), el("h3", { text: "Relay transit" }), badgeEl("Zero retention", "good")),
        el("p", {
          className: "muted",
          text: "Opt-in Cloudflare Workers tunnel authenticates nodes by SHA-256 hash and writes zero payloads to KV, D1, DO, or logs.",
        }),
        el("code", { className: "sec-zone-path", text: "Cache-Control: no-store" })
      ),
      el(
        "div",
        { className: "sec-zone-arrow", attrs: { "aria-hidden": "true" } },
        icon("chevronRight", { size: 18 })
      ),
      el(
        "article",
        { className: "sec-zone is-plane" },
        el("div", { className: "sec-zone-head" }, iconBay("server", 16), el("h3", { text: "Paired control plane" }), badgeEl("Opt-in")),
        el("p", {
          className: "muted",
          text: "Guest mode makes zero outbound calls. When paired, Supabase stores only operator metadata, canonical origins, and bounded approvals under forced RLS.",
        }),
        el("code", { className: "sec-zone-path", text: "Export or purge any time" })
      )
    )
  );

  const matrixTable = el(
    "section",
    { className: "sec-matrix-section", attrs: { "aria-labelledby": "sec-matrix-heading" } },
    el("h2", { id: "sec-matrix-heading", className: "section-title", text: "Origin and approval decision matrix" }),
    el(
      "div",
      { className: "table-scroll" },
      el(
        "table",
        { className: "spec-table" },
        el(
          "thead",
          null,
          el(
            "tr",
            null,
            el("th", { text: "Surface", attrs: { scope: "col" } }),
            el("th", { text: "Default rule", attrs: { scope: "col" } }),
            el("th", { text: "Enforced at", attrs: { scope: "col" } }),
            el("th", { text: "Audit record", attrs: { scope: "col" } })
          )
        ),
        el(
          "tbody",
          null,
          SECURITY_MATRIX.map((row) =>
            el(
              "tr",
              null,
              el("th", { text: row.surface, attrs: { scope: "row" } }),
              el("td", { text: row.rule }),
              el("td", { text: row.enforcement }),
              el("td", { className: "mono-cell", text: row.audit })
            )
          )
        )
      )
    )
  );

  const workstationNotice = el(
    "aside",
    { className: "sec-notice", attrs: { "aria-labelledby": "workstation-scope-heading" } },
    icon("alertTriangle", { size: 18, className: "sec-notice-icon" }),
    el(
      "div",
      { className: "sec-notice-copy" },
      el("h3", { id: "workstation-scope-heading", text: "Trusted single-user workstation requirement" }),
      el("p", {
        className: "muted",
        text: "Detached Chromium listens on a loopback debugging port so HansOnHub can reattach after restarts without dropping sign-in cookies. Other local processes running as your OS user can reach that loopback port, so run HansOnHub on a trusted single-user workstation.",
      })
    )
  );

  const disclosures = el(
    "section",
    { className: "sec-disclosures", attrs: { "aria-label": "Storage and relay technical details" } },
    el(
      "div",
      { className: "disclosure-list" },
      el(
        "details",
        { className: "disclosure" },
        el("summary", null, icon("layers", { size: 15 }), el("span", { text: "Local SQLite and audit log schema" })),
        el(
          "div",
          { className: "disclosure-body" },
          factsEl([
            ["SQLite", "Stores profiles, SHA-256 client token hashes, origin grants, single-use approvals, and local settings."],
            ["Audit log", "Records timestamp, IDs, canonical origin, action, decision, and reason code. Excludes full URLs, cookies, and page content."],
          ])
        )
      ),
      el(
        "details",
        { className: "disclosure" },
        el("summary", null, icon("globe", { size: 15 }), el("span", { text: "Cloudflare Workers relay headers and auth" })),
        el(
          "div",
          { className: "disclosure-body" },
          factsEl([
            ["Response headers", "Every relay response sets Cache-Control: no-store, X-Content-Type-Options: nosniff, and X-Frame-Options: DENY."],
            ["Node auth", "Paired daemons authenticate outbound tunnels with X-HansonHub-Relay-Secret verified by SHA-256 hash against Supabase node records."],
            ["Fair-use caps", "Free Beta Relay: 1 node, 60 req/min, 8 MiB. Pro Connect: 240 req/min, 8 concurrent Pro requests, 16 MiB. Your local daemon still enforces all bearer auth, origin grants, and write approvals."],
          ])
        )
      ),
      el(
        "details",
        { className: "disclosure" },
        el("summary", null, icon("shield", { size: 15 }), el("span", { text: "Local Guest Console hardening" })),
        el(
          "div",
          { className: "disclosure-body" },
          el("p", {
            className: "muted",
            text: "The local Guest Console listens on 127.0.0.1, validates Host and Origin headers, serves same-origin assets under strict CSP, and authenticates sessions with a per-daemon HttpOnly SameSite=Strict cookie.",
          })
        )
      )
    )
  );

  return el(
    "div",
    { className: "public-view view-security" },
    introEl(
      "Security and privacy",
      "Cookies and signed-in sessions stay on your workstation. Remote relay transit is opt-in and zero-retention."
    ),
    el("div", { className: "page-stack" }, architectureDiagram, matrixTable, workstationNotice, disclosures)
  );
}

/* -------------------------------------------------------------------------- */
/* #pricing: Free vs Pro comparison matrix + Planned strip + Ownership line   */
/* -------------------------------------------------------------------------- */

function buildPricingView() {
  const comparisonTable = el(
    "section",
    { className: "pricing-matrix-section", attrs: { "aria-label": "Free versus Pro comparison" } },
    el(
      "div",
      { className: "table-scroll" },
      el(
        "table",
        { className: "spec-table pricing-table" },
        el(
          "thead",
          null,
          el(
            "tr",
            null,
            el("th", { text: "Capability", attrs: { scope: "col" } }),
            el(
              "th",
              { attrs: { scope: "col" } },
              el(
                "div",
                { className: "pricing-col-head" },
                el("div", { className: "pricing-col-title" }, el("strong", { text: "Free / MIT Core" }), badgeEl("Live", "good")),
                el("span", { className: "pricing-col-price", text: "$0" }),
                actionLink("docs", "Quick start", "small")
              )
            ),
            el(
              "th",
              { className: "is-pro-col", attrs: { scope: "col" } },
              el(
                "div",
                { className: "pricing-col-head" },
                el("div", { className: "pricing-col-title" }, el("strong", { text: "Pro Connect" }), badgeEl("Beta", "good")),
                el(
                  "div",
                  { className: "pricing-price-block" },
                  el("span", { className: "pricing-col-price", text: "$15/mo" }),
                  el("span", { className: "pricing-value-anchor", text: "$0.50/day for multi-node relay" })
                ),
                actionLink("console", "Open Beta Console", "primary small"),
                el("span", { className: "pricing-reassurance", text: "No lock-in. Local core stays free forever." })
              )
            )
          )
        ),
        el(
          "tbody",
          null,
          PRICING_ROWS.map(([feature, freeVal, proVal]) =>
            el(
              "tr",
              null,
              el("th", { text: feature, attrs: { scope: "row" } }),
              el("td", { text: freeVal }),
              el("td", { className: "is-pro-col", text: proVal })
            )
          )
        )
      )
    )
  );

  const plannedStrip = el(
    "section",
    { className: "planned-strip", attrs: { "aria-labelledby": "planned-heading" } },
    el(
      "div",
      { className: "planned-strip-head" },
      el("h2", { id: "planned-heading", text: "Planned cloud and team tiers" }),
      textLink("roadmap", "View roadmap")
    ),
    el(
      "div",
      { className: "planned-strip-items" },
      PLANNED_TIERS.map((tier) =>
        el(
          "div",
          { className: "planned-tier-row" },
          el(
            "div",
            { className: "planned-tier-main" },
            el("strong", { text: tier.name }),
            el("span", { className: "mono planned-tier-price", text: tier.price }),
            badgeEl(tier.badge, tier.tone),
            tier.waitlistHref
              ? el(
                  "a",
                  {
                    className: "button small planned-tier-waitlist",
                    attrs: { href: tier.waitlistHref },
                  },
                  el("span", { text: tier.waitlistLabel || "Join waitlist" })
                )
              : null
          ),
          el("p", { className: "muted", text: tier.summary })
        )
      )
    )
  );

  const ownershipLine = el(
    "p",
    { className: "ownership-line" },
    icon("shield", { size: 15 }),
    el("span", {
      text: "Zero lock-in: profiles, origin policies, and SQLite state stay local on your machine, and hosted metadata can be exported or purged any time in the Beta Console.",
    })
  );

  return el(
    "div",
    { className: "public-view view-pricing" },
    introEl(
      "Pricing",
      "Self-hosted on your own machine today with free local MIT core and opt-in Pro Connect relay. Join the waitlist below for managed cloud and team plans."
    ),
    el("div", { className: "page-stack" }, comparisonTable, plannedStrip, ownershipLine)
  );
}

/* -------------------------------------------------------------------------- */
/* #releases: Chronological changelog with platform verification badges       */
/* -------------------------------------------------------------------------- */

function buildReleasesView() {
  return el(
    "div",
    { className: "public-view view-releases" },
    introEl("Releases", "Shipped beta milestones and cross-platform verification record."),
    el(
      "div",
      { className: "page-stack" },
      RELEASES.map((release) =>
        el(
          "article",
          { className: "release-entry" },
          el(
            "div",
            { className: "release-rail" },
            el("h2", { className: "release-version", text: release.version }),
            badgeEl(release.status, "good"),
            el(
              "div",
              { className: "release-platforms" },
              release.platforms.map((platform) => badgeEl(platform.label, platform.tone))
            )
          ),
          el(
            "div",
            { className: "release-body" },
            el("p", { className: "muted", text: release.verification }),
            listEl("ul", release.changes, "release-changes"),
            el(
              "div",
              { className: "actions" },
              actionLink("docs", "Quick start", "primary", { iconName: "terminal" }),
              textLink(GITHUB_RELEASES_URL, "GitHub Releases"),
              textLink("roadmap", "Roadmap")
            )
          )
        )
      )
    )
  );
}

/* -------------------------------------------------------------------------- */
/* #roadmap: Vertical milestone timeline with explicit status pills           */
/* -------------------------------------------------------------------------- */

function buildRoadmapView() {
  return el(
    "div",
    { className: "public-view view-roadmap" },
    introEl("Roadmap", "Four sequential phases from local core to organization governance."),
    el(
      "div",
      { className: "page-stack" },
      el(
        "ol",
        { className: "roadmap-timeline" },
        ROADMAP_PHASES.map((item) =>
          el(
            "li",
            { className: "roadmap-item", dataset: { tone: item.tone || "neutral" } },
            el("span", { className: "roadmap-marker", attrs: { "aria-hidden": "true" } }),
            el(
              "div",
              { className: "roadmap-content" },
              el(
                "div",
                { className: "roadmap-item-head" },
                el("span", { className: "roadmap-phase-tag", text: item.phase }),
                el("h2", { text: item.title }),
                badgeEl(item.status, item.tone)
              ),
              el("p", { className: "muted", text: item.outcome }),
              textLink(item.linkRoute, item.linkLabel)
            )
          )
        )
      )
    )
  );
}

/* Canonical route builder registry imported by site/js/main.js. */
export const PUBLIC_VIEW_BUILDERS = {
  home: buildHomeView,
  how: buildHowView,
  docs: buildDocsView,
  recipes: buildRecipesView,
  security: buildSecurityView,
  pricing: buildPricingView,
  releases: buildReleasesView,
  roadmap: buildRoadmapView,
};
