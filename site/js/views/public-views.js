/*
 * Public route views for HansOnHub:
 * home, how, docs, recipes, security, pricing, releases, and roadmap.
 * Follows Signal Room visual restraint, Sandwich Rule surface discipline,
 * strict 'self' CSP (zero innerHTML, zero inline style= attributes), and
 * first-class Dark + Cool Mineral Light theme parity.
 */

import { mountAmbientShader } from "../ambient-shader.js";
import {
  buildSpatialSessionVault,
  cleanupSpatialVault,
  selectSpatialSession,
} from "../components/spatial-session-vault.js";
import { cleanupSignalScene } from "../components/signal-scene.js";
import {
  COMMANDS,
  GITHUB_RELEASES_URL,
  INSTALL_METHODS,
  MCP_TOOLS,
  PLANNED_TIERS,
  PRICING_DELTAS,
  PRICING_ROWS,
  RECIPES,
  RELAY_MCP_URL,
  RELEASES,
  REQUEST_TRACE_STEPS,
  ROADMAP_PHASES,
  SECURITY_BOUNDARY_MODES,
  SECURITY_SPECS,
  SECURITY_THREATS,
} from "../data/public-content.js";
import {
  actionLink,
  announce,
  badgeEl,
  copyText,
  el,
  factsEl,
  introEl,
  terminalEl,
  textLink,
} from "../dom.js";
import { brandLogoSvg, browserBadge, clientBadge, domainBadge, icon } from "../icons.js";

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
  toolFilter: "all",
  docsMode: "auto",
  installMethod: "npm",
  connectMode: "http",
  recipeKey: "vendor-export",
  securityMode: "guest",
  securityThreatKey: "wrong-origin",
  securitySpecTab: "sqlite",
  docsProgress: loadDocsProgress(),
  closeTab: "cli",
  shaderCleanup: null,
  bridgeCleanup: null,
  pipelineCleanup: null,
  lastOnRerender: null,
};

/* Supported ecosystem catalogs rotated smoothly across Act 2's 3-slot middleman bridge. */
const ECOSYSTEM_CLIENTS = Object.freeze([
  "Claude",
  "Cursor",
  "Codex",
  "Executor",
  "T3 Code",
  "Gemini",
  "Windsurf",
  "VS Code",
  "Cline",
  "Zed",
  "Any MCP client",
]);

const ECOSYSTEM_BROWSERS = Object.freeze([
  "Chrome",
  "Brave",
  "Edge",
  "Arc",
  "Vivaldi",
  "Chromium",
  "Opera",
]);

const ECOSYSTEM_SLOT_COUNT = 3;
const ECOSYSTEM_ROTATE_MS = 3200;
const ECOSYSTEM_FADE_MS = 220;
const PIPELINE_STEP_MS = 2400;

/* Switch active browser session stage (supports search and recipe deep-links). */
export function selectSignalScenario(scenarioKey) {
  selectSpatialSession(scenarioKey);
}

/* Clear active ambient shader, ecosystem timers, pipeline loop, and 3D vault hooks on unmount. */
export function cleanupPublicView() {
  cleanupSignalScene();
  cleanupSpatialVault();
  if (typeof viewState.shaderCleanup === "function") {
    viewState.shaderCleanup();
    viewState.shaderCleanup = null;
  }
  if (typeof viewState.bridgeCleanup === "function") {
    viewState.bridgeCleanup();
    viewState.bridgeCleanup = null;
  }
  if (typeof viewState.pipelineCleanup === "function") {
    viewState.pipelineCleanup();
    viewState.pipelineCleanup = null;
  }
  viewState.lastOnRerender = null;
}

/* Sheer 32px glass icon squircle bay shared across public stages. */
function iconBay(name, size = 16, tone = "") {
  const cls = tone ? `icon-bay ${tone}` : "icon-bay";
  return el("span", { className: cls, attrs: { "aria-hidden": "true" } }, icon(name, { size }));
}

/* Compact 1-click copyable agent onboarding prompt surface shared across Docs and external callers. */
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
      className: "agent-prompt-surface",
      attrs: { "aria-labelledby": "agent-prompt-heading" },
    },
    el(
      "div",
      { className: "agent-prompt-head" },
      el(
        "div",
        { className: "agent-prompt-copy" },
        el("h2", { id: "agent-prompt-heading", text: "1-click agent onboarding prompt" }),
        el("p", {
          className: "muted",
          text: "Paste into Claude, Cursor, Codex, T3 Code, or Gemini to initialize, verify health, and print your MCP config.",
        })
      ),
      copyBtn
    ),
    el("pre", { className: "agent-prompt-code" }, el("code", { text: COMMANDS.agentPrompt }))
  );
}

/* Reusable Universal OAuth 2.1 MCP endpoint surface for Docs Connect and Beta Console. */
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
          text: "OAuth 2.1 + PKCE clients (Executor, Claude, Cursor, Codex, T3 Code, Gemini) connect directly after hansonhub login.",
        })
      ),
      copyBtn
    ),
    el("pre", { className: "agent-prompt-code" }, el("code", { text: RELAY_MCP_URL }))
  );
}

/* Compact inline copyable CLI pill reused on Home, Docs, and Releases. */
function buildCopyCmdPill(command, ariaLabel) {
  const copyBtn = el(
    "button",
    {
      className: "button small hero-install-copy",
      attrs: { type: "button", "aria-label": ariaLabel },
      dataset: { copyLabel: "Copy" },
      on: {
        click: (event) => {
          const btn = event.currentTarget;
          if (btn instanceof HTMLButtonElement) {
            void copyText(command, btn);
          }
        },
      },
    },
    icon("copy", { size: 13 }),
    el("span", { text: "Copy" })
  );

  return el(
    "div",
    { className: "hero-install-pill", attrs: { role: "group", "aria-label": ariaLabel } },
    icon("terminal", { size: 15, className: "hero-install-icon" }),
    el("code", { className: "hero-install-code", text: command }),
    copyBtn
  );
}

/* -------------------------------------------------------------------------- */
/* #home: 4 unboxed acts (Winged-H Portal -> Ecosystem -> Trust Split -> CLI) */
/* -------------------------------------------------------------------------- */

function buildQuietPauseAct() {
  const clientSlots = [];
  const browserSlots = [];

  for (let i = 0; i < ECOSYSTEM_SLOT_COUNT; i += 1) {
    clientSlots.push(
      el(
        "div",
        { className: "ecosystem-slot", dataset: { swapping: "false" } },
        clientBadge(ECOSYSTEM_CLIENTS[i], { className: "ecosystem-badge" })
      )
    );
    browserSlots.push(
      el(
        "div",
        { className: "ecosystem-slot", dataset: { swapping: "false" } },
        browserBadge(ECOSYSTEM_BROWSERS[i], { className: "ecosystem-badge" })
      )
    );
  }

  const makeConnector = () =>
    el(
      "div",
      { className: "ecosystem-connector", attrs: { "aria-hidden": "true" } },
      el("span", { className: "ecosystem-connector-line" }),
      icon("arrowRight", { size: 14, className: "ecosystem-connector-arrow" })
    );

  const bridge = el(
    "div",
    {
      className: "ecosystem-bridge",
      dataset: { scIn: "true" },
      attrs: {
        role: "group",
        "aria-label": "Compatible MCP clients routed through HansOnHub to local Chromium browsers",
      },
    },
    el(
      "div",
      { className: "ecosystem-side ecosystem-clients" },
      el("span", { className: "ecosystem-side-label", text: "MCP clients" }),
      el("div", { className: "ecosystem-slots" }, clientSlots)
    ),
    makeConnector(),
    el(
      "div",
      { className: "ecosystem-hub" },
      el("span", { className: "ecosystem-side-label", text: "Local policy gate" }),
      el(
        "div",
        { className: "ecosystem-hub-pill" },
        brandLogoSvg({ size: 22 }),
        el("span", { className: "ecosystem-hub-name", text: "HansOnHub" })
      )
    ),
    makeConnector(),
    el(
      "div",
      { className: "ecosystem-side ecosystem-browsers" },
      el("span", { className: "ecosystem-side-label", text: "Local browsers" }),
      el("div", { className: "ecosystem-slots" }, browserSlots)
    )
  );

  /* Smoothly cross-fade client and browser badges every ~3.2s; pause on hover/focus or reduced motion. */
  const reducedMql =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : { matches: false, addEventListener: null, removeEventListener: null };

  let clientOffset = 0;
  let browserOffset = 0;
  let paused = false;
  let intervalId = 0;
  let disposed = false;
  const pendingTimeouts = new Set();

  function scheduleTimeout(fn, delayMs) {
    const id = window.setTimeout(() => {
      pendingTimeouts.delete(id);
      if (!disposed) {
        fn();
      }
    }, delayMs);
    pendingTimeouts.add(id);
  }

  function clearPendingSwaps() {
    for (const id of pendingTimeouts) {
      window.clearTimeout(id);
    }
    pendingTimeouts.clear();
  }

  function swapRow(slots, catalog, nextOffset, buildBadge) {
    slots.forEach((slot, idx) => {
      const staggerMs = idx * 55;
      scheduleTimeout(() => {
        slot.dataset.swapping = "true";
        scheduleTimeout(() => {
          const item = catalog[(nextOffset + idx) % catalog.length];
          slot.replaceChildren(buildBadge(item, { className: "ecosystem-badge" }));
          slot.dataset.swapping = "false";
        }, ECOSYSTEM_FADE_MS);
      }, staggerMs);
    });
  }

  function tickRotation() {
    if (disposed || paused || document.hidden || reducedMql.matches) {
      return;
    }
    clientOffset = (clientOffset + ECOSYSTEM_SLOT_COUNT) % ECOSYSTEM_CLIENTS.length;
    browserOffset = (browserOffset + ECOSYSTEM_SLOT_COUNT) % ECOSYSTEM_BROWSERS.length;
    swapRow(clientSlots, ECOSYSTEM_CLIENTS, clientOffset, clientBadge);
    swapRow(browserSlots, ECOSYSTEM_BROWSERS, browserOffset, browserBadge);
  }

  function syncRotationLoop() {
    if (intervalId) {
      window.clearInterval(intervalId);
      intervalId = 0;
    }
    if (!disposed && !reducedMql.matches) {
      intervalId = window.setInterval(tickRotation, ECOSYSTEM_ROTATE_MS);
    }
  }

  const handlePause = () => {
    paused = true;
  };
  const handleResume = () => {
    paused = false;
  };

  bridge.addEventListener("mouseenter", handlePause);
  bridge.addEventListener("mouseleave", handleResume);
  bridge.addEventListener("focusin", handlePause);
  bridge.addEventListener("focusout", handleResume);
  if (typeof reducedMql.addEventListener === "function") {
    reducedMql.addEventListener("change", syncRotationLoop);
  }
  syncRotationLoop();

  const cleanup = () => {
    disposed = true;
    if (intervalId) {
      window.clearInterval(intervalId);
      intervalId = 0;
    }
    clearPendingSwaps();
    bridge.removeEventListener("mouseenter", handlePause);
    bridge.removeEventListener("mouseleave", handleResume);
    bridge.removeEventListener("focusin", handlePause);
    bridge.removeEventListener("focusout", handleResume);
    if (typeof reducedMql.removeEventListener === "function") {
      reducedMql.removeEventListener("change", syncRotationLoop);
    }
  };

  const section = el(
    "section",
    { className: "home-pause-act", attrs: { "aria-labelledby": "pause-statement" } },
    el("p", {
      id: "pause-statement",
      className: "home-pause-statement",
      dataset: { scKinetic: "true" },
      text: "Your cookies never leave your machine.",
    }),
    bridge
  );

  return { section, cleanup };
}

function buildTrustSplitAct() {
  return el(
    "section",
    {
      className: "home-split-act",
      dataset: { scScene: "boundary", scSpan: "460", scState: "complete" },
      attrs: { "aria-labelledby": "boundary-heading" },
    },
    el(
      "div",
      { className: "split-act-head" },
      el("h2", {
        id: "boundary-heading",
        className: "split-act-title",
        dataset: { scKinetic: "true" },
        text: "Two sides of one local wall.",
      }),
      el(
        "a",
        { className: "split-act-link", attrs: { href: "#security" } },
        el("span", { text: "Read the security model" })
      )
    ),
    el(
      "div",
      { className: "split-act-grid", attrs: { role: "group", "aria-label": "Trust boundary split" } },
      el(
        "div",
        { className: "split-side split-side-remote" },
        el("h3", { className: "split-side-heading", text: "Crosses to your AI" }),
        el(
          "ul",
          { className: "split-list", dataset: { scIn: "true", scStagger: "70" } },
          el("li", { text: "Bounded visible text and accessibility tree" }),
          el("li", { text: "Viewport screenshots from granted origins only" }),
          el("li", { text: "6 lean MCP tools over loopback or zero-retention relay" }),
          el("li", { text: "Single-use write approvals before any state-changing click" })
        )
      ),
      el(
        "div",
        { className: "split-wall-axis", attrs: { "aria-hidden": "true" } },
        el("span", { className: "split-wall-track" }),
        el("span", { className: "split-wall-beam" }),
        el("code", { className: "split-wall-chip", text: "127.0.0.1" })
      ),
      el(
        "div",
        { className: "split-side split-side-local" },
        el("h3", { className: "split-side-heading", text: "Sealed on your workstation" }),
        el(
          "ul",
          { className: "split-list", dataset: { scIn: "true", scStagger: "70" } },
          el("li", { text: "Signed-in Chromium profiles under HANSONHUB_HOME" }),
          el("li", { text: "HttpOnly and hardware-bound session cookies" }),
          el("li", { text: "Exact canonical origin allowlists in local SQLite" }),
          el("li", { text: "Zero credentials, cookies, or page payloads stored in the relay" })
        )
      )
    )
  );
}

function buildResolvedCloseAct() {
  const codeEl = el("code", { className: "close-cmd-code", text: COMMANDS.npxUp });
  const copyBtn = el(
    "button",
    {
      className: "button primary small",
      attrs: { type: "button" },
      dataset: { copyLabel: "Copy command" },
      on: {
        click: (event) => {
          const btn = event.currentTarget;
          if (btn instanceof HTMLButtonElement) {
            const payload = viewState.closeTab === "prompt" ? COMMANDS.agentPrompt : COMMANDS.npxUp;
            void copyText(payload, btn);
          }
        },
      },
    },
    icon("copy", { size: 14 }),
    el("span", { text: "Copy command" })
  );

  const tabButtons = new Map();
  const syncCloseTab = () => {
    const isPrompt = viewState.closeTab === "prompt";
    codeEl.textContent = isPrompt ? COMMANDS.agentPrompt : COMMANDS.npxUp;
    codeEl.classList.toggle("is-wrapped", isPrompt);
    const label = isPrompt ? "Copy prompt" : "Copy command";
    copyBtn.dataset.copyLabel = label;
    const labelSpan = copyBtn.querySelector("span");
    if (labelSpan) {
      labelSpan.textContent = label;
    }
    for (const [k, b] of tabButtons.entries()) {
      b.setAttribute("aria-pressed", k === viewState.closeTab ? "true" : "false");
    }
  };

  const makeTab = (key, label) => {
    const btn = el(
      "button",
      {
        className: "close-tab-btn",
        attrs: { type: "button", "aria-pressed": viewState.closeTab === key ? "true" : "false" },
        on: {
          click: () => {
            viewState.closeTab = key;
            syncCloseTab();
          },
        },
      },
      el("span", { text: label })
    );
    tabButtons.set(key, btn);
    return btn;
  };

  const section = el(
    "section",
    { className: "home-close-act", attrs: { "aria-labelledby": "close-act-heading" } },
    el("h2", {
      id: "close-act-heading",
      className: "close-act-title",
      dataset: { scKinetic: "true" },
      text: "Start in one line.",
    }),
    el("p", {
      className: "close-act-sub",
      dataset: { scIn: "true" },
      text: "Run free and locally under the MIT core, or pair remotely through the Beta Console.",
    }),
    el(
      "div",
      { className: "close-cmd-surface", dataset: { scIn: "true" } },
      el(
        "div",
        { className: "close-cmd-bar" },
        el(
          "div",
          { className: "close-tab-group", attrs: { role: "group", "aria-label": "Setup command mode" } },
          makeTab("cli", "CLI"),
          makeTab("prompt", "Agent setup prompt")
        ),
        copyBtn
      ),
      el("pre", { className: "close-cmd-pre" }, codeEl)
    ),
    el(
      "div",
      { className: "close-act-links" },
      actionLink("docs", "Read quick start", "small"),
      actionLink("console", "Open Beta Console", "small")
    )
  );

  syncCloseTab();
  return section;
}

function buildHomeView({ onRerender } = {}) {
  viewState.lastOnRerender = onRerender || null;
  if (typeof viewState.shaderCleanup === "function") {
    viewState.shaderCleanup();
    viewState.shaderCleanup = null;
  }
  if (typeof viewState.bridgeCleanup === "function") {
    viewState.bridgeCleanup();
    viewState.bridgeCleanup = null;
  }

  const heroInstallBar = buildCopyCmdPill(COMMANDS.npxUp, "Copy npx @hansonhub/cli up");
  const primaryCta = actionLink("docs", "Quick start", "primary", { iconName: "terminal" });
  primaryCta.dataset.scMagnet = "0.18";

  const heroSection = el("section", {
    className: "portal-hero",
    attrs: { "aria-labelledby": "home-hero-heading" },
  });

  const vault = buildSpatialSessionVault({ heroElement: heroSection });

  heroSection.append(
    vault.stageElement,
    el("div", { className: "portal-readability-scrim", attrs: { "aria-hidden": "true" } }),
    el(
      "div",
      { className: "portal-hero-copy" },
      el("h1", {
        id: "home-hero-heading",
        text: "Give AI access to the sites you choose.",
      }),
      el("p", {
        className: "portal-hero-lede",
        text: "A local MCP gateway for your signed-in browser sessions. Allow reads per origin, seal private tabs, and approve writes one click at a time.",
      }),
      heroInstallBar,
      el(
        "div",
        { className: "home-hero-actions" },
        primaryCta,
        el("a", { className: "hero-quiet-link", attrs: { href: "#security" }, text: "Security model" })
      )
    ),
    vault.dockElement
  );

  /* Subtle sea-glass teal / pine-teal WebGL ambient backdrop behind the full-bleed hero. */
  viewState.shaderCleanup = mountAmbientShader(heroSection);

  const pauseAct = buildQuietPauseAct();
  viewState.bridgeCleanup = pauseAct.cleanup;

  return el(
    "div",
    { className: "public-view view-home" },
    heroSection,
    pauseAct.section,
    buildTrustSplitAct(),
    buildResolvedCloseAct()
  );
}

/* -------------------------------------------------------------------------- */
/* #how: Lit 5-Station Signal Pipeline + Filterable 6-Tool Scope Strip        */
/* -------------------------------------------------------------------------- */

function buildHowView() {
  if (typeof viewState.pipelineCleanup === "function") {
    viewState.pipelineCleanup();
    viewState.pipelineCleanup = null;
  }

  const reducedMotion = Boolean(
    typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );

  const stationButtons = new Map();
  const railEl = el("div", {
    className: "pipe-rail",
    dataset: { activeIndex: "1", playing: "false" },
    attrs: { role: "group", "aria-label": "Five-station MCP request pipeline" },
  });
  const inspectorHost = el("div", {
    className: "pipe-inspector",
    attrs: { "aria-live": "polite" },
  });

  let playTimer = 0;
  let isPlaying = false;

  const playBtn = el(
    "button",
    {
      className: "button small pipe-ctrl-btn",
      attrs: { type: "button", "aria-pressed": "false" },
      on: {
        click: () => {
          togglePlay();
        },
      },
    },
    icon("play", { size: 13 }),
    el("span", { text: "Play" })
  );

  const stepBtn = el(
    "button",
    {
      className: "button small pipe-ctrl-btn",
      attrs: { type: "button" },
      on: {
        click: () => {
          stopPlay();
          const idx = REQUEST_TRACE_STEPS.findIndex((s) => s.key === viewState.traceStepKey);
          const next = REQUEST_TRACE_STEPS[(idx + 1) % REQUEST_TRACE_STEPS.length];
          viewState.traceStepKey = next.key;
          renderPipeline();
          announce(`Station ${next.index}: ${next.label}`);
        },
      },
    },
    icon("chevronRight", { size: 14 }),
    el("span", { text: "Step" })
  );

  function stopPlay() {
    isPlaying = false;
    if (playTimer) {
      window.clearInterval(playTimer);
      playTimer = 0;
    }
    railEl.dataset.playing = "false";
    playBtn.setAttribute("aria-pressed", "false");
    playBtn.replaceChildren(icon("play", { size: 13 }), el("span", { text: "Play" }));
  }

  function startPlay() {
    stopPlay();
    isPlaying = true;
    railEl.dataset.playing = "true";
    playBtn.setAttribute("aria-pressed", "true");
    playBtn.replaceChildren(icon("stop", { size: 13 }), el("span", { text: "Pause" }));
    playTimer = window.setInterval(() => {
      if (document.hidden) {
        return;
      }
      const idx = REQUEST_TRACE_STEPS.findIndex((s) => s.key === viewState.traceStepKey);
      const next = REQUEST_TRACE_STEPS[(idx + 1) % REQUEST_TRACE_STEPS.length];
      viewState.traceStepKey = next.key;
      renderPipeline();
    }, PIPELINE_STEP_MS);
  }

  function togglePlay() {
    if (isPlaying) {
      stopPlay();
      announce("Pipeline playback paused.");
    } else {
      startPlay();
      announce("Pipeline playback started.");
    }
  }

  function renderPipeline() {
    const step =
      REQUEST_TRACE_STEPS.find((s) => s.key === viewState.traceStepKey) ||
      REQUEST_TRACE_STEPS[1];
    const currentIdx = REQUEST_TRACE_STEPS.indexOf(step);

    railEl.dataset.activeIndex = String(currentIdx);
    railEl.dataset.tone = step.tone || "good";

    for (const [key, btn] of stationButtons.entries()) {
      const idx = REQUEST_TRACE_STEPS.findIndex((s) => s.key === key);
      btn.setAttribute("aria-pressed", key === step.key ? "true" : "false");
      btn.dataset.passed = idx <= currentIdx ? "true" : "false";
      btn.dataset.active = key === step.key ? "true" : "false";
    }

    inspectorHost.dataset.tone = step.tone || "good";
    inspectorHost.replaceChildren(
      el(
        "div",
        { className: "pipe-inspector-left" },
        el(
          "div",
          { className: "pipe-inspector-meta" },
          iconBay(step.icon, 16, step.tone),
          el(
            "div",
            { className: "pipe-inspector-heading" },
            el("span", { className: "pipe-step-tag mono", text: `0${step.index} / ${step.actor}` }),
            el("h2", { text: step.label })
          ),
          badgeEl(step.badge, step.tone)
        ),
        el("p", { className: "pipe-inspector-rule", text: step.rule })
      ),
      el(
        "div",
        { className: "pipe-inspector-right" },
        el("span", { className: "pipe-wire-label mono", text: "Wire trace" }),
        el("pre", { className: "pipe-wire-pre" }, el("code", { text: step.sample }))
      )
    );
  }

  /* Lit continuous signal line + 5 clickable stations. */
  railEl.append(
    el(
      "div",
      { className: "pipe-track", attrs: { "aria-hidden": "true" } },
      el("span", { className: "pipe-track-fill" }),
      el("span", { className: "pipe-track-pulse" })
    ),
    el(
      "div",
      { className: "pipe-stations" },
      REQUEST_TRACE_STEPS.map((step) => {
        const btn = el(
          "button",
          {
            className: "pipe-station",
            attrs: { type: "button", "aria-pressed": "false" },
            dataset: { traceStep: step.key, tone: step.tone || "good" },
            on: {
              click: () => {
                stopPlay();
                viewState.traceStepKey = step.key;
                renderPipeline();
                announce(`Station ${step.index}: ${step.label}`);
              },
            },
          },
          el("span", { className: "pipe-node" }, el("span", { className: "pipe-node-core" })),
          el("span", { className: "pipe-station-num mono", text: `0${step.index}` }),
          el("span", { className: "pipe-station-label", text: step.label })
        );
        stationButtons.set(step.key, btn);
        return btn;
      })
    )
  );

  renderPipeline();
  if (!reducedMotion) {
    /* Subtle passive state: user clicks Play or any station; no intrusive auto-jumps on mount. */
    stopPlay();
  }

  viewState.pipelineCleanup = () => {
    stopPlay();
  };

  const pipelineStage = el(
    "section",
    { className: "pipe-stage glass-surface", attrs: { "aria-label": "Interactive request pipeline" } },
    el(
      "div",
      { className: "pipe-stage-bar" },
      el("span", { className: "pipe-stage-title mono", text: "Signal path: 5 enforced gates" }),
      el("div", { className: "pipe-stage-controls" }, playBtn, stepBtn)
    ),
    railEl,
    inspectorHost
  );

  /* Filterable 6-Tool Scope Strip (All / Session / Read / Write-gated). */
  const toolFilterButtons = new Map();
  const toolStripHost = el("div", { className: "tool-scope-strip", attrs: { role: "list" } });

  const renderTools = () => {
    const activeFilter = viewState.toolFilter;
    for (const [key, btn] of toolFilterButtons.entries()) {
      btn.setAttribute("aria-pressed", key === activeFilter ? "true" : "false");
    }
    const visible =
      activeFilter === "all"
        ? MCP_TOOLS
        : MCP_TOOLS.filter((tool) => tool.filterKey === activeFilter);

    toolStripHost.replaceChildren(
      ...visible.map((tool) =>
        el(
          "div",
          { className: "tool-scope-row", attrs: { role: "listitem" }, dataset: { tone: tool.tone || "neutral" } },
          iconBay(tool.icon, 15, tool.tone || "neutral"),
          el("code", { className: "tool-scope-name", text: tool.name }),
          el("span", { className: "tool-scope-caption muted", text: tool.summary }),
          badgeEl(tool.scope, tool.tone)
        )
      )
    );
  };

  const toolFilterBar = el(
    "div",
    { className: "segmented", attrs: { role: "group", "aria-label": "Filter MCP tools by scope" } },
    [
      ["all", "All (6)"],
      ["session", "Session"],
      ["read", "Read"],
      ["write", "Write-gated"],
    ].map(([key, label]) => {
      const btn = el("button", {
        text: label,
        attrs: { type: "button", "aria-pressed": "false" },
        dataset: { toolFilter: key },
        on: {
          click: () => {
            viewState.toolFilter = key;
            renderTools();
            announce(`Filtered tools: ${label}`);
          },
        },
      });
      toolFilterButtons.set(key, btn);
      return btn;
    })
  );
  renderTools();

  const toolSection = el(
    "section",
    { className: "tool-scope-section", attrs: { "aria-labelledby": "mcp-tools-heading" } },
    el(
      "div",
      { className: "section-header-row" },
      el("h2", { id: "mcp-tools-heading", className: "section-title", text: "MCP tool scope" }),
      toolFilterBar
    ),
    toolStripHost
  );

  return el(
    "div",
    { className: "public-view view-how" },
    introEl(
      "How it works",
      "Trace every hop an MCP request crosses between your assistant and your local browser."
    ),
    el(
      "div",
      { className: "page-stack" },
      pipelineStage,
      toolSection,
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
/* #docs: Top 2-Mode Toggle (Agent Auto-Setup vs Manual 3-Step)               */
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

  const resetProgressBtn = el("button", {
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
  });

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
    const btn = el("button", {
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
    });
    stepCheckButtons.set(key, btn);
    return btn;
  }

  /* Top 2-Mode Toggle: Agent Auto-Setup (fast-path) vs Manual 3-Step. */
  const modeButtons = new Map();
  const autoModePanel = el("div", { className: "docs-mode-panel docs-auto-panel" });
  const manualModePanel = el("div", { className: "docs-mode-panel docs-manual-panel" });

  const syncDocsMode = () => {
    const isAuto = viewState.docsMode === "auto";
    for (const [key, btn] of modeButtons.entries()) {
      btn.setAttribute("aria-pressed", key === viewState.docsMode ? "true" : "false");
    }
    autoModePanel.hidden = !isAuto;
    manualModePanel.hidden = isAuto;
  };

  const modeSwitch = el(
    "div",
    { className: "docs-mode-bar" },
    el(
      "div",
      { className: "segmented docs-mode-segmented", attrs: { role: "group", "aria-label": "Setup mode" } },
      [
        ["auto", "Agent Auto-Setup", "sparkles"],
        ["manual", "Manual 3-Step", "terminal"],
      ].map(([key, label, iconName]) => {
        const btn = el(
          "button",
          {
            attrs: { type: "button", "aria-pressed": "false" },
            dataset: { docsMode: key },
            on: {
              click: () => {
                viewState.docsMode = key;
                syncDocsMode();
                announce(`Switched setup guide to ${label}`);
              },
            },
          },
          icon(iconName, { size: 14 }),
          el("span", { text: label })
        );
        modeButtons.set(key, btn);
        return btn;
      })
    ),
    el("span", { className: "docs-mode-hint muted", text: "Recommended: paste once into your coding agent." })
  );

  /* Helper for visual 3-chip horizontal strips (used in both Auto-Setup and Manual Step 3). */
  function buildVisualChipStrip(chips, ariaLabel) {
    const nodes = [];
    chips.forEach((chip, idx) => {
      if (idx > 0) {
        nodes.push(icon("arrowRight", { size: 14, className: "docs-chip-arrow" }));
      }
      nodes.push(
        el(
          "div",
          { className: "docs-flow-chip", dataset: { tone: chip.tone || "neutral" } },
          icon(chip.icon, { size: 14, className: "docs-flow-chip-icon" }),
          el("span", { className: "docs-flow-chip-label", text: chip.label }),
          chip.code ? el("code", { className: "docs-flow-chip-code", text: chip.code }) : null
        )
      );
    });
    return el("div", { className: "docs-chip-strip", attrs: { role: "list", "aria-label": ariaLabel } }, nodes);
  }

  /* Mode A: Agent Auto-Setup fast-path surface. */
  autoModePanel.append(
    el(
      "div",
      { className: "docs-auto-stage glass-surface" },
      buildAgentPromptCard(),
      buildVisualChipStrip(
        [
          { label: "Initialize daemon", code: "init --auto", icon: "terminal", tone: "neutral" },
          { label: "Verify health", code: "doctor --fix", icon: "wrench", tone: "neutral" },
          { label: "Print MCP config", code: "ready", icon: "checkCircle", tone: "good" },
        ],
        "What Agent Auto-Setup executes"
      ),
      el(
        "div",
        { className: "docs-auto-foot" },
        el(
          "div",
          { className: "docs-auto-cli" },
          el("span", { className: "muted docs-auto-cli-label", text: "Or launch directly:" }),
          buildCopyCmdPill(COMMANDS.npxUp, "Copy npx @hansonhub/cli up")
        ),
        el(
          "div",
          { className: "docs-auto-actions" },
          actionLink("console", "Open Beta Console", "primary small", { iconName: "server" }),
          el("button", {
            className: "button ghost small",
            text: "Configure manually",
            attrs: { type: "button" },
            on: {
              click: () => {
                viewState.docsMode = "manual";
                syncDocsMode();
              },
            },
          })
        )
      )
    )
  );

  /* Mode B: Manual 3-Step sequence with Goal Gradient progress + visual Step 3 chips. */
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

  /* Step 1: Install method selector (npm / source / exe). */
  const installButtons = new Map();
  const installBody = el("div", { className: "docs-dynamic-slot" });

  const renderInstallBody = () => {
    const method = INSTALL_METHODS[viewState.installMethod] || INSTALL_METHODS.npm;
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
      const btn = el("button", {
        text: method.label,
        attrs: { type: "button", "aria-pressed": "false" },
        dataset: { installMethod: method.key },
        on: {
          click: () => {
            viewState.installMethod = method.key;
            renderInstallBody();
          },
        },
      });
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
          text: "Run hansonhub token list to inspect active client IDs and per-client origin grants.",
        })
      );
      return;
    }
    if (mode === "oauth") {
      connectBody.replaceChildren(
        terminalEl(COMMANDS.cliLogin, "Pair your workstation once via browser sign-in"),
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
        text: "hansonhub up prints a one-time token on first run. Mint another with hansonhub token create <name>.",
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
        badgeEl("Win", "good", "check"),
        badgeEl("macOS", "good", "check"),
        badgeEl("Linux", "good", "check")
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
      connectBody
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
      buildVisualChipStrip(
        [
          { label: "Sign in locally", icon: "user", tone: "neutral" },
          { label: "Allow origin", icon: "shield", tone: "neutral" },
          { label: "read_page", icon: "checkCircle", tone: "good" },
        ],
        "First approved read sequence"
      ),
      el(
        "div",
        { className: "docs-expected-pill" },
        el("span", { className: "docs-expected-label mono", text: "Expected response" }),
        el("code", { text: '{ "status": "ok", "text": "Export ready (10:42 AM)" }' })
      ),
      el(
        "div",
        { className: "actions" },
        actionLink("console", "Open Beta Console", "primary small", { iconName: "server" }),
        textLink("recipes", "Browse recipes")
      )
    )
  );

  stepItems.set("install", installStepEl);
  stepItems.set("connect", connectStepEl);
  stepItems.set("firstRead", firstReadStepEl);
  syncDocsProgress();

  manualModePanel.append(
    progressStrip,
    el("ol", { className: "docs-sequence" }, installStepEl, connectStepEl, firstReadStepEl)
  );
  syncDocsMode();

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
            text: "When session_status returns needs_reauth, reopen the local browser profile, sign in directly, and retry.",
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
          terminalEl(COMMANDS.pairCli, "Pair a node from CLI"),
          terminalEl(COMMANDS.cloudStatus, "Check cloud and relay configuration")
        )
      )
    )
  );

  return el(
    "div",
    { className: "public-view view-docs" },
    introEl(
      "Quick start",
      "Let your coding agent configure HansOnHub in one paste, or follow the 3-step local checklist."
    ),
    el("div", { className: "page-stack" }, modeSwitch, autoModePanel, manualModePanel, troubleshooting)
  );
}

/* -------------------------------------------------------------------------- */
/* #recipes: Side-by-side Prompt -> Gate -> Outcome showcase (no nested boxes)*/
/* -------------------------------------------------------------------------- */

function buildRecipesView({ onNavigate } = {}) {
  const listButtons = new Map();
  const showcasePane = el("section", {
    className: "recipe-stage glass-surface",
    attrs: { "aria-live": "polite" },
  });

  const renderShowcase = () => {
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
                selectSignalScenario(recipe.nextScenario);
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

    showcasePane.dataset.tone = recipe.tone;
    showcasePane.replaceChildren(
      el(
        "div",
        { className: "recipe-stage-head" },
        el(
          "div",
          { className: "recipe-stage-title" },
          iconBay(recipe.icon, 16, recipe.tone),
          el("h2", { text: recipe.title })
        ),
        el(
          "div",
          { className: "recipe-chip-row" },
          domainBadge(recipe.origin, { size: 13 }),
          el("code", { className: "recipe-tools-chip", text: recipe.tools }),
          badgeEl(recipe.shortPolicy, recipe.tone)
        )
      ),
      el(
        "div",
        { className: "recipe-flow" },
        el(
          "div",
          { className: "recipe-flow-stage" },
          el("span", { className: "recipe-stage-kicker mono", text: "1. Prompt" }),
          el("p", { className: "recipe-prompt-well", text: `"${recipe.prompt}"` })
        ),
        el(
          "div",
          { className: "recipe-flow-arrow", attrs: { "aria-hidden": "true" } },
          icon("arrowRight", { size: 15 })
        ),
        el(
          "div",
          { className: "recipe-flow-stage" },
          el("span", { className: "recipe-stage-kicker mono", text: "2. Policy gate" }),
          el(
            "div",
            { className: "recipe-gate-line", dataset: { tone: recipe.tone } },
            icon(recipe.icon, { size: 15 }),
            el("span", { text: recipe.gateRule })
          )
        ),
        el(
          "div",
          { className: "recipe-flow-arrow", attrs: { "aria-hidden": "true" } },
          icon("arrowRight", { size: 15 })
        ),
        el(
          "div",
          { className: "recipe-flow-stage" },
          el("span", { className: "recipe-stage-kicker mono", text: "3. Outcome" }),
          el(
            "div",
            { className: "recipe-verdict-line" },
            badgeEl(recipe.outcomeLabel, recipe.tone),
            el("strong", { text: recipe.outcomeTitle })
          ),
          el("p", { className: "muted recipe-outcome-note", text: recipe.outcomeDetail })
        )
      ),
      el(
        "details",
        { className: "recipe-json-drawer" },
        el("summary", null, icon("code", { size: 14 }), el("span", { text: "Inspect JSON payload" })),
        el("pre", { className: "recipe-payload" }, el("code", { text: JSON.stringify(recipe.payload, null, 2) }))
      ),
      el(
        "div",
        { className: "recipe-stage-foot" },
        recipe.isReadOnly
          ? el(
              "p",
              { className: "recipe-caveat-inline muted" },
              icon("alertTriangle", { size: 14 }),
              el("span", { text: "Note: GET page loads can still mutate sites that trigger writes on GET." })
            )
          : el("span", { className: "muted recipe-caveat-inline", text: "Example uses fictional *.example domain." }),
        nextAction
      )
    );
  };

  const recipeList = el(
    "div",
    {
      className: "recipe-rail",
      attrs: { role: "group", "aria-label": "Example recipes" },
    },
    RECIPES.map((recipe) => {
      const btn = el(
        "button",
        {
          className: "recipe-rail-item",
          attrs: { type: "button", "aria-pressed": "false" },
          dataset: { recipe: recipe.key, tone: recipe.tone },
          on: {
            click: () => {
              viewState.recipeKey = recipe.key;
              renderShowcase();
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

  renderShowcase();

  return el(
    "div",
    { className: "public-view view-recipes" },
    introEl(
      "Recipes",
      "Select a workflow to inspect its prompt, policy gate, and browser verdict."
    ),
    el("div", { className: "page-stack" }, el("div", { className: "recipe-workspace" }, recipeList, showcasePane))
  );
}

/* -------------------------------------------------------------------------- */
/* #security: Boundary Visualizer + 5-Threat Simulator + Tabbed Spec Drawer   */
/* -------------------------------------------------------------------------- */

function buildSecurityView() {
  /* 1. Interactive Boundary Visualizer (Guest Offline vs Paired Zero-Retention Relay). */
  const boundaryModeButtons = new Map();
  const boundaryCanvas = el("div", {
    className: "sec-boundary-canvas",
    attrs: { "aria-live": "polite" },
  });

  const renderBoundary = () => {
    const mode = SECURITY_BOUNDARY_MODES[viewState.securityMode] || SECURITY_BOUNDARY_MODES.guest;
    const isOffline = mode.key === "guest";

    for (const [key, btn] of boundaryModeButtons.entries()) {
      btn.setAttribute("aria-pressed", key === mode.key ? "true" : "false");
    }

    boundaryCanvas.dataset.mode = mode.key;
    boundaryCanvas.replaceChildren(
      el(
        "div",
        { className: "sec-zone-col sec-zone-local" },
        el(
          "div",
          { className: "sec-col-head" },
          iconBay("lock", 15),
          el("h3", { text: "Sealed on your workstation" }),
          badgeEl("Local only", "good")
        ),
        el(
          "ul",
          { className: "sec-artifact-list" },
          mode.localItems.map((item) =>
            el(
              "li",
              { className: "sec-artifact-row" },
              el("span", { className: "sec-artifact-name", text: item.label }),
              el("code", { className: "sec-artifact-detail", text: item.detail })
            )
          )
        )
      ),
      el(
        "div",
        { className: "sec-pipe-col", dataset: { mode: mode.key } },
        el("span", { className: "sec-pipe-line", attrs: { "aria-hidden": "true" } }),
        el(
          "div",
          { className: "sec-pipe-node" },
          icon(isOffline ? "shield" : "globe", { size: 15 }),
          el("span", { className: "sec-pipe-title", text: mode.pipeLabel }),
          el("code", { className: "sec-pipe-metric", text: mode.pipeMetric })
        ),
        el("span", { className: "sec-pipe-line", attrs: { "aria-hidden": "true" } })
      ),
      el(
        "div",
        { className: isOffline ? "sec-zone-col sec-zone-remote is-offline" : "sec-zone-col sec-zone-remote" },
        el(
          "div",
          { className: "sec-col-head" },
          iconBay(isOffline ? "eyeOff" : "server", 15, isOffline ? "neutral" : ""),
          el("h3", { text: mode.transitTitle }),
          badgeEl(mode.transitStatus, isOffline ? "" : "good")
        ),
        el(
          "ul",
          { className: "sec-artifact-list" },
          mode.transitItems.map((item) =>
            el(
              "li",
              { className: "sec-artifact-row" },
              el("span", { className: "sec-artifact-name", text: item.label }),
              el("span", { className: "sec-artifact-val mono", text: item.value })
            )
          )
        )
      )
    );
  };

  const boundaryToggle = el(
    "div",
    { className: "segmented", attrs: { role: "group", "aria-label": "Security deployment mode" } },
    Object.values(SECURITY_BOUNDARY_MODES).map((mode) => {
      const btn = el("button", {
        text: mode.label,
        attrs: { type: "button", "aria-pressed": "false" },
        dataset: { securityMode: mode.key },
        on: {
          click: () => {
            viewState.securityMode = mode.key;
            renderBoundary();
            announce(`Boundary visualizer set to ${mode.label}`);
          },
        },
      });
      boundaryModeButtons.set(mode.key, btn);
      return btn;
    })
  );
  renderBoundary();

  const boundarySection = el(
    "section",
    {
      className: "sec-stage glass-surface",
      id: "data-boundary",
      attrs: { "aria-labelledby": "sec-boundary-heading" },
    },
    el(
      "div",
      { className: "sec-stage-head" },
      el("h2", { id: "sec-boundary-heading", className: "section-title", text: "Data boundary visualizer" }),
      boundaryToggle
    ),
    boundaryCanvas
  );

  /* 2. Interactive 5-Threat Simulator (Attempt -> Gate check -> Verdict). */
  const threatButtons = new Map();
  const threatSchematic = el("div", {
    className: "sec-threat-schematic",
    attrs: { "aria-live": "polite" },
  });

  const renderThreat = () => {
    const threat =
      SECURITY_THREATS.find((t) => t.key === viewState.securityThreatKey) || SECURITY_THREATS[1];
    for (const [key, btn] of threatButtons.entries()) {
      btn.setAttribute("aria-pressed", key === threat.key ? "true" : "false");
    }

    threatSchematic.dataset.tone = threat.tone;
    threatSchematic.replaceChildren(
      el(
        "div",
        { className: "sec-threat-cell" },
        el("span", { className: "sec-cell-kicker mono", text: "Attempt" }),
        el("p", { className: "sec-cell-text", text: threat.attempt })
      ),
      el(
        "div",
        { className: "sec-threat-arrow", attrs: { "aria-hidden": "true" } },
        icon("arrowRight", { size: 15 })
      ),
      el(
        "div",
        { className: "sec-threat-cell" },
        el("span", { className: "sec-cell-kicker mono", text: "Gate check" }),
        el("p", { className: "sec-cell-text", text: threat.gateCheck })
      ),
      el(
        "div",
        { className: "sec-threat-arrow", attrs: { "aria-hidden": "true" } },
        icon("arrowRight", { size: 15 })
      ),
      el(
        "div",
        { className: "sec-threat-cell sec-threat-verdict" },
        el(
          "div",
          { className: "sec-verdict-head" },
          el("span", { className: "sec-cell-kicker mono", text: "Verdict" }),
          badgeEl(threat.verdictBadge, threat.tone)
        ),
        el("p", { className: "sec-cell-text", text: threat.verdict }),
        el("code", { className: "sec-verdict-code", text: threat.code })
      )
    );
  };

  const threatPills = el(
    "div",
    { className: "sec-threat-pills", attrs: { role: "group", "aria-label": "Simulate security threat" } },
    SECURITY_THREATS.map((threat) => {
      const btn = el(
        "button",
        {
          className: "sec-threat-pill",
          attrs: { type: "button", "aria-pressed": "false" },
          dataset: { threat: threat.key, tone: threat.tone },
          on: {
            click: () => {
              viewState.securityThreatKey = threat.key;
              renderThreat();
              announce(`Simulated ${threat.label}: ${threat.verdictBadge}`);
            },
          },
        },
        icon(threat.icon, { size: 14 }),
        el("span", { text: threat.label })
      );
      threatButtons.set(threat.key, btn);
      return btn;
    })
  );
  renderThreat();

  const threatSection = el(
    "section",
    { className: "sec-stage glass-surface", attrs: { "aria-labelledby": "sec-sim-heading" } },
    el(
      "div",
      { className: "sec-stage-head" },
      el("h2", { id: "sec-sim-heading", className: "section-title", text: "Threat simulator" }),
      el("span", { className: "muted sec-sim-sub", text: "Pick an attack vector to inspect enforcement" })
    ),
    threatPills,
    threatSchematic
  );

  /* 3. Compact 1-line amber workstation-trust bar. */
  const trustBar = el(
    "aside",
    { className: "sec-trust-bar", attrs: { "aria-label": "Workstation trust requirement" } },
    icon("alertTriangle", { size: 15, className: "sec-trust-icon" }),
    el(
      "p",
      { className: "sec-trust-text" },
      el("strong", { text: "Trusted single-user workstation: " }),
      "Detached Chromium binds a loopback debug port reachable by local user processes."
    )
  );

  /* 4. Single clean tabbed technical spec drawer (SQLite / Headers / CSP). */
  const specTabButtons = new Map();
  const specBody = el("div", { className: "sec-spec-body" });

  const renderSpecTab = () => {
    const spec = SECURITY_SPECS[viewState.securitySpecTab] || SECURITY_SPECS.sqlite;
    for (const [key, btn] of specTabButtons.entries()) {
      btn.setAttribute("aria-pressed", key === spec.key ? "true" : "false");
    }
    specBody.replaceChildren(factsEl(spec.rows, "sec-spec-facts"));
  };

  const specTabs = el(
    "div",
    { className: "segmented", attrs: { role: "group", "aria-label": "Technical specification category" } },
    Object.values(SECURITY_SPECS).map((spec) => {
      const btn = el("button", {
        text: spec.label,
        attrs: { type: "button", "aria-pressed": "false" },
        dataset: { specTab: spec.key },
        on: {
          click: () => {
            viewState.securitySpecTab = spec.key;
            renderSpecTab();
          },
        },
      });
      specTabButtons.set(spec.key, btn);
      return btn;
    })
  );
  renderSpecTab();

  const specDrawer = el(
    "details",
    { className: "disclosure sec-spec-drawer" },
    el(
      "summary",
      null,
      icon("layers", { size: 15 }),
      el("span", { text: "Technical specifications (SQLite, Headers, CSP)" })
    ),
    el("div", { className: "disclosure-body sec-spec-drawer-body" }, specTabs, specBody)
  );

  return el(
    "div",
    { className: "public-view view-security" },
    introEl(
      "Security and privacy",
      "Cookies and signed-in sessions stay sealed locally. Optional relay transit stores zero bytes."
    ),
    el("div", { className: "page-stack" }, boundarySection, threatSection, trustBar, specDrawer)
  );
}

/* -------------------------------------------------------------------------- */
/* #pricing: Unboxed 2-Column Split + Visual Metric Delta Bars                */
/* -------------------------------------------------------------------------- */

function buildPricingView() {
  const buildDeltaRow = (label, value, fillKey, isPro) =>
    el(
      "div",
      { className: "pricing-delta-row" },
      el(
        "div",
        { className: "pricing-delta-meta" },
        el("span", { className: "pricing-delta-label muted", text: label }),
        el("span", { className: isPro ? "pricing-delta-val is-pro mono" : "pricing-delta-val mono", text: value })
      ),
      el(
        "div",
        { className: "pricing-bar-track", attrs: { "aria-hidden": "true" } },
        el("span", {
          className: isPro ? "pricing-bar-fill is-pro" : "pricing-bar-fill",
          dataset: { fill: fillKey },
        })
      )
    );

  const heroSplit = el(
    "section",
    { className: "pricing-split glass-surface", attrs: { "aria-label": "Free versus Pro Connect plans" } },
    el(
      "div",
      { className: "pricing-col pricing-col-free" },
      el(
        "div",
        { className: "pricing-col-top" },
        el("div", { className: "pricing-col-title" }, el("h2", { text: "Free / MIT Core" }), badgeEl("Live", "good")),
        el("div", { className: "pricing-price-row" }, el("span", { className: "pricing-col-price", text: "$0" }), el("span", { className: "muted mono pricing-price-note", text: "forever local" })),
        actionLink("docs", "Quick start", "small", { iconName: "terminal" })
      ),
      el(
        "div",
        { className: "pricing-deltas" },
        PRICING_DELTAS.map((d) => buildDeltaRow(d.metric, d.freeValue, d.freeFill, false))
      ),
      el("p", {
        className: "pricing-core-note muted",
        text: "Unlimited local & Tailscale daemon, 6 MCP tools, exact origin allowlists, and SPA companion reads.",
      })
    ),
    el(
      "div",
      { className: "pricing-col pricing-col-pro" },
      el(
        "div",
        { className: "pricing-col-top" },
        el("div", { className: "pricing-col-title" }, el("h2", { text: "Pro Connect" }), badgeEl("Beta", "good")),
        el(
          "div",
          { className: "pricing-price-row" },
          el("span", { className: "pricing-col-price", text: "$15/mo" }),
          el("span", { className: "pricing-value-anchor mono", text: "$0.50/day multi-node" })
        ),
        actionLink("console", "Open Beta Console", "primary small", { iconName: "server" })
      ),
      el(
        "div",
        { className: "pricing-deltas" },
        PRICING_DELTAS.map((d) => buildDeltaRow(d.metric, d.proValue, d.proFill, true))
      ),
      el("p", {
        className: "pricing-core-note muted",
        text: "Includes 8 concurrent Pro requests, 30-day hosted metadata history, and zero lock-in.",
      })
    )
  );

  /* Collapsible full 9-row spec drawer. */
  const fullSpecDrawer = el(
    "details",
    { className: "disclosure pricing-spec-drawer" },
    el(
      "summary",
      null,
      icon("sliders", { size: 15 }),
      el("span", { text: "Full 9-row capability spec" })
    ),
    el(
      "div",
      { className: "disclosure-body pricing-spec-body" },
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
              el("th", { text: "Free / MIT Core", attrs: { scope: "col" } }),
              el("th", { className: "is-pro-col", text: "Pro Connect", attrs: { scope: "col" } })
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
    )
  );

  /* Crisp 1-line waitlist pills for Always-On Cloud and Teams. */
  const waitlistStrip = el(
    "section",
    { className: "pricing-waitlist-strip", attrs: { "aria-labelledby": "planned-heading" } },
    el(
      "div",
      { className: "pricing-waitlist-head" },
      el("h2", { id: "planned-heading", className: "section-title", text: "Planned managed tiers" }),
      textLink("roadmap", "View roadmap")
    ),
    el(
      "div",
      { className: "pricing-waitlist-pills" },
      PLANNED_TIERS.map((tier) =>
        el(
          "div",
          { className: "waitlist-pill-row" },
          el("strong", { text: tier.name }),
          el("span", { className: "mono waitlist-pill-price", text: tier.price }),
          el("span", { className: "muted waitlist-pill-spec", text: tier.shortSpec }),
          el(
            "a",
            { className: "button small waitlist-pill-cta", attrs: { href: tier.waitlistHref } },
            el("span", { text: tier.waitlistLabel })
          )
        )
      )
    )
  );

  const ownershipLine = el(
    "p",
    { className: "ownership-line" },
    icon("shield", { size: 15 }),
    el("span", {
      text: "Zero lock-in: profiles and SQLite stay local; export or purge hosted metadata any time.",
    })
  );

  return el(
    "div",
    { className: "public-view view-pricing" },
    introEl(
      "Pricing",
      "Free local MIT core on your machine today, with opt-in Pro Connect for multi-node relay."
    ),
    el("div", { className: "page-stack" }, heroSplit, fullSpecDrawer, waitlistStrip, ownershipLine)
  );
}

/* -------------------------------------------------------------------------- */
/* #releases: Clean Visual Release Rail                                       */
/* -------------------------------------------------------------------------- */

function buildReleasesView() {
  return el(
    "div",
    { className: "public-view view-releases" },
    introEl("Releases", "Shipped beta milestones and cross-platform verification."),
    el(
      "div",
      { className: "page-stack" },
      RELEASES.map((release) =>
        el(
          "article",
          { className: "release-rail-stage glass-surface" },
          el(
            "div",
            { className: "release-rail-top" },
            el(
              "div",
              { className: "release-rail-id" },
              el("h2", { className: "release-version", text: release.version }),
              badgeEl(release.status, "good")
            ),
            el(
              "div",
              { className: "release-os-chips", attrs: { "aria-label": "Verified platforms" } },
              release.platforms.map((platform) =>
                el(
                  "span",
                  {
                    className: "release-os-chip",
                    attrs: { title: `${platform.label}: ${platform.detail}` },
                  },
                  el("span", { text: platform.label }),
                  icon("check", { size: 13, className: "release-os-check" })
                )
              )
            ),
            buildCopyCmdPill(COMMANDS.npxUp, "Copy npx @hansonhub/cli up")
          ),
          el(
            "ul",
            { className: "release-highlights" },
            release.highlights.map((item) =>
              el(
                "li",
                { className: "release-highlight-row" },
                iconBay(item.icon, 15),
                el("strong", { className: "release-highlight-label", text: item.label }),
                el("span", { className: "release-highlight-summary muted", text: item.summary })
              )
            )
          ),
          el(
            "div",
            { className: "release-rail-foot" },
            actionLink("docs", "Quick start", "primary small", { iconName: "terminal" }),
            textLink(GITHUB_RELEASES_URL, "GitHub Releases"),
            textLink("roadmap", "Roadmap")
          )
        )
      )
    )
  );
}

/* -------------------------------------------------------------------------- */
/* #roadmap: Connected 4-Phase Horizontal/Rail Progress Track                 */
/* -------------------------------------------------------------------------- */

function buildRoadmapView() {
  return el(
    "div",
    { className: "public-view view-roadmap" },
    introEl("Roadmap", "Four connected phases from local core to team governance."),
    el(
      "div",
      { className: "page-stack" },
      el(
        "ol",
        { className: "roadmap-track", attrs: { "aria-label": "Four-phase roadmap track" } },
        ROADMAP_PHASES.map((item) =>
          el(
            "li",
            {
              className: "roadmap-phase",
              dataset: { active: item.active ? "true" : "false", tone: item.tone || "neutral" },
            },
            el(
              "div",
              { className: "roadmap-rail-node", attrs: { "aria-hidden": "true" } },
              el("span", { className: "roadmap-dot" }),
              el("span", { className: "roadmap-segment" })
            ),
            el(
              "div",
              { className: "roadmap-phase-body" },
              el(
                "div",
                { className: "roadmap-phase-meta" },
                el("span", { className: "roadmap-phase-tag mono", text: item.phase }),
                badgeEl(item.status, item.tone)
              ),
              el("h2", { className: "roadmap-phase-title", text: item.title }),
              el(
                "ul",
                { className: "roadmap-chip-list" },
                item.chips.map((chip) => el("li", { className: "roadmap-cap-chip", text: chip }))
              ),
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
