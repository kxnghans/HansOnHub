/*
 * Interactive Optical Gate Signal Scene for #home.
 * Defaults to "approve" (Review a write) with live Approve once / Deny / Reset controls
 * that animate the machined optical gate aperture and outgoing signal beam in-place.
 */

import { SCENARIO_ORDER, SCENARIOS } from "../data/public-content.js";
import { announce, badgeEl, el } from "../dom.js";
import { browserBadge, domainBadge, icon } from "../icons.js";

const SVG_NS = "http://www.w3.org/2000/svg";
const WALKTHROUGH_INTERVAL_MS = 2600;

/* Module-scoped state persists smoothly across minor updates and resets cleanly on demand. */
const sceneState = {
  scenarioKey: "approve",
  approveDecision: "pending",
  playing: false,
  played: false,
  payloadOpen: false,
  timerId: null,
  mountedSync: null,
};

/* Build the machined concentric optical gate aperture SVG using pure DOM APIs. */
function buildApertureSvg() {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 120 120");
  svg.setAttribute("width", "92");
  svg.setAttribute("height", "92");
  svg.setAttribute("class", "aperture-svg");
  svg.setAttribute("aria-hidden", "true");

  const create = (tag, attrs) => {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, v);
    }
    return node;
  };

  /* Outer machined housing ring with subtle cardinal calibration ticks. */
  svg.append(
    create("circle", { cx: "60", cy: "60", r: "54", class: "aperture-housing" }),
    create("circle", { cx: "60", cy: "60", r: "45", class: "aperture-track" }),
    create("path", {
      d: "M60 4v8M60 108v8M4 60h8M108 60h8",
      class: "aperture-ticks",
    })
  );

  /* Rotating iris ring and shutter blades controlled via CSS transform on [data-gate]. */
  const irisGroup = create("g", { class: "aperture-iris" });
  irisGroup.append(
    create("circle", { cx: "60", cy: "60", r: "34", class: "aperture-ring-inner" }),
    create("line", { x1: "36", y1: "46", x2: "84", y2: "46", class: "aperture-blade blade-top" }),
    create("line", { x1: "36", y1: "74", x2: "84", y2: "74", class: "aperture-blade blade-bottom" })
  );
  svg.append(irisGroup);

  /* Center optical core indicator (expands on open, contracts on hold/blocked). */
  svg.append(
    create("circle", { cx: "60", cy: "60", r: "14", class: "aperture-core-halo" }),
    create("circle", { cx: "60", cy: "60", r: "6", class: "aperture-core-dot" })
  );

  return svg;
}

/* Resolve the effective visual snapshot for the active scenario + write decision. */
function resolveSnapshot() {
  const base = SCENARIOS[sceneState.scenarioKey] || SCENARIOS.approve;
  if (sceneState.scenarioKey === "approve" && sceneState.approveDecision === "approved") {
    return {
      ...base,
      ...base.approvedOutcome,
      reachesBrowser: true,
    };
  }
  if (sceneState.scenarioKey === "approve" && sceneState.approveDecision === "denied") {
    return {
      ...base,
      ...base.deniedOutcome,
      reachesBrowser: false,
    };
  }
  return {
    ...base,
    reachesBrowser: base.key === "read" || base.key === "recover",
  };
}

function stopWalkthroughInternal() {
  if (sceneState.timerId !== null) {
    window.clearInterval(sceneState.timerId);
    sceneState.timerId = null;
  }
  sceneState.playing = false;
}

export function cleanupSignalScene() {
  stopWalkthroughInternal();
  sceneState.mountedSync = null;
}

export function getSignalState() {
  return {
    scenarioKey: sceneState.scenarioKey,
    approveDecision: sceneState.approveDecision,
    playing: sceneState.playing,
  };
}

/* Switch scenario programmatically (used by Search deep-links and external triggers). */
export function selectSignalScenario(scenarioKey) {
  if (!Object.hasOwn(SCENARIOS, scenarioKey)) {
    return;
  }
  stopWalkthroughInternal();
  sceneState.scenarioKey = scenarioKey;
  if (scenarioKey === "approve") {
    sceneState.approveDecision = "pending";
  }
  if (typeof sceneState.mountedSync === "function") {
    sceneState.mountedSync();
  }
}

/* Build the complete interactive Signal Scene instrument and wire in-place transitions. */
export function buildSignalScene({ onRerender } = {}) {
  const statusPillHost = el("span", { className: "signal-meta-chip" });
  const playButton = el("button", {
    className: "button ghost small signal-play",
    attrs: { type: "button" },
  });

  /* Top 4-scenario selector bar (2x2 with >=44px touch targets on mobile). */
  const scenarioButtons = new Map();
  const scenarioBar = el(
    "div",
    {
      className: "signal-scenarios",
      attrs: { role: "group", "aria-label": "Demo scenarios" },
    },
    SCENARIO_ORDER.map((key) => {
      const item = SCENARIOS[key];
      const btn = el(
        "button",
        {
          className: "signal-scenario-btn",
          attrs: { type: "button", "aria-pressed": "false" },
          dataset: { scenario: key },
          on: {
            click: () => {
              stopWalkthroughInternal();
              sceneState.scenarioKey = key;
              if (key === "approve") {
                sceneState.approveDecision = "pending";
              }
              syncScene();
              announce(`Demo scenario: ${item.label}.`);
            },
          },
        },
        icon(item.icon, { size: 14 }),
        el("span", { text: item.label })
      );
      scenarioButtons.set(key, btn);
      return btn;
    })
  );

  /* Stage elements updated in-place so aperture and beam CSS transitions run smoothly. */
  const agentToolEl = el("code", { className: "signal-tool-tag" });
  const agentPromptEl = el("p", { className: "signal-prompt-text" });

  const gateStateBadgeHost = el("div", { className: "signal-gate-status" });
  const apertureVisual = el("div", { className: "signal-aperture-ring" }, buildApertureSvg());

  const browserDomainHost = el("div", { className: "signal-browser-domain" });
  const browserBadgeHost = el("div", { className: "signal-browser-badge" });
  const browserResultEl = el("strong", { className: "signal-browser-result" });
  const browserTimeEl = el("span", { className: "signal-browser-time" });
  const browserHandoffEl = el("span", { className: "signal-handoff-note" });

  const decisionBar = el("div", { className: "signal-decision-bar" });
  const detailTextEl = el("p", { className: "signal-detail muted" });
  const payloadCodeEl = el("code");
  const payloadDetails = el(
    "details",
    {
      className: "signal-payload",
      attrs: { open: sceneState.payloadOpen ? true : false },
      on: {
        toggle: (event) => {
          const target = event.currentTarget;
          if (target instanceof HTMLDetailsElement) {
            sceneState.payloadOpen = target.open;
          }
        },
      },
    },
    el("summary", null, icon("code", { size: 14 }), el("span", { text: "MCP payload" })),
    el("pre", null, payloadCodeEl)
  );

  const root = el(
    "figure",
    {
      className: "signal-scene",
      id: "signal-demo",
      attrs: { "aria-label": "Interactive optical policy gate demo" },
    },
    el(
      "div",
      { className: "signal-head" },
      el(
        "div",
        { className: "signal-head-left" },
        badgeEl("Demo", "", "sparkles"),
        statusPillHost
      ),
      playButton
    ),
    scenarioBar,
    el(
      "div",
      { className: "signal-stage" },
      el(
        "div",
        { className: "signal-node signal-agent" },
        el(
          "div",
          { className: "signal-node-head" },
          icon("cpu", { size: 14 }),
          el("span", { text: "MCP client" }),
          agentToolEl
        ),
        agentPromptEl
      ),
      el(
        "div",
        { className: "signal-beam signal-beam-in", attrs: { "aria-hidden": "true" } },
        el("span", { className: "signal-beam-fill" })
      ),
      apertureVisual,
      el(
        "div",
        { className: "signal-beam signal-beam-out", attrs: { "aria-hidden": "true" } },
        el("span", { className: "signal-beam-fill" })
      ),
      el(
        "div",
        { className: "signal-node signal-browser" },
        el(
          "div",
          { className: "signal-browser-bar" },
          browserDomainHost,
          browserBadge("Chrome", { size: 12, className: "signal-browser-chip" })
        ),
        el(
          "div",
          { className: "signal-browser-body" },
          browserBadgeHost,
          browserResultEl,
          browserTimeEl,
          browserHandoffEl
        )
      ),
      el(
        "div",
        { className: "signal-gate-meta" },
        el("span", { className: "signal-gate-label", text: "Optical gate" }),
        gateStateBadgeHost
      ),
      el("div", { className: "signal-gate-controls" }, decisionBar, detailTextEl)
    ),
    el("figcaption", { className: "signal-foot" }, payloadDetails)
  );

  /* Toggle automated walkthrough stepping through all four scenarios. */
  playButton.addEventListener("click", () => {
    if (sceneState.playing) {
      stopWalkthroughInternal();
      syncScene();
      announce("Stopped demo walkthrough.");
      return;
    }
    sceneState.playing = true;
    sceneState.played = true;
    let stepIdx = SCENARIO_ORDER.indexOf(sceneState.scenarioKey);
    if (stepIdx < 0) {
      stepIdx = 0;
    }
    syncScene();
    announce("Started demo walkthrough.");
    sceneState.timerId = window.setInterval(() => {
      if (!root.isConnected) {
        stopWalkthroughInternal();
        return;
      }
      stepIdx = (stepIdx + 1) % SCENARIO_ORDER.length;
      const nextKey = SCENARIO_ORDER[stepIdx];
      sceneState.scenarioKey = nextKey;
      if (nextKey === "approve") {
        sceneState.approveDecision = "pending";
      }
      syncScene();
    }, WALKTHROUGH_INTERVAL_MS);
  });

  /* Synchronize DOM attributes, labels, gate aperture, and interactive decision buttons. */
  function syncScene(triggerApprovalSweep = false) {
    const snap = resolveSnapshot();
    root.dataset.scenario = sceneState.scenarioKey;
    root.dataset.tone = snap.tone;
    root.dataset.gate = snap.gateState;
    root.dataset.reaches = snap.reachesBrowser ? "true" : "false";

    /* Trigger a crisp 300ms optical beam sweep only on explicit Approve once transitions. */
    if (triggerApprovalSweep) {
      root.dataset.sweep = "idle";
      void root.offsetWidth;
      root.dataset.sweep = "approved";
    } else if (sceneState.scenarioKey !== "approve" || sceneState.approveDecision !== "approved") {
      root.dataset.sweep = "idle";
    }

    for (const [key, btn] of scenarioButtons.entries()) {
      btn.setAttribute("aria-pressed", key === sceneState.scenarioKey ? "true" : "false");
    }

    statusPillHost.textContent = `${snap.tool} on ${snap.host}`;

    const playLabel = sceneState.playing
      ? "Stop"
      : sceneState.played
        ? "Replay"
        : "Play";
    playButton.replaceChildren(
      icon(sceneState.playing ? "stop" : "play", { size: 13 }),
      el("span", { text: playLabel })
    );
    playButton.setAttribute("aria-pressed", sceneState.playing ? "true" : "false");

    agentToolEl.textContent = snap.tool;
    agentPromptEl.textContent = snap.prompt;

    const gateIcon =
      snap.gateState === "open"
        ? "checkCircle"
        : snap.gateState === "blocked"
          ? "shield"
          : snap.gateState === "handoff"
            ? "refresh"
            : "lock";
    gateStateBadgeHost.replaceChildren(badgeEl(snap.state, snap.tone, gateIcon));

    browserDomainHost.replaceChildren(domainBadge(snap.host, { size: 13 }));
    browserBadgeHost.replaceChildren(badgeEl(snap.state, snap.tone));
    browserResultEl.textContent = snap.result;
    browserTimeEl.textContent = snap.time || "";
    browserTimeEl.hidden = !snap.time;
    browserHandoffEl.textContent =
      snap.gateState === "handoff" ? "Returned to your browser window" : "";
    browserHandoffEl.hidden = snap.gateState !== "handoff";

    detailTextEl.textContent = snap.detail;
    payloadCodeEl.textContent = JSON.stringify(snap.response, null, 2);

    /* Render interactive Approve once / Deny / Reset controls when on Review a write. */
    if (sceneState.scenarioKey === "approve") {
      decisionBar.hidden = false;
      if (sceneState.approveDecision === "pending") {
        decisionBar.replaceChildren(
          el(
            "button",
            {
              className: "button primary small",
              attrs: { type: "button" },
              dataset: { signalAction: "approve-once" },
              on: {
                click: () => {
                  stopWalkthroughInternal();
                  sceneState.approveDecision = "approved";
                  syncScene(true);
                  announce("Approved once. Export confirmed on vendor.example.");
                },
              },
            },
            icon("check", { size: 14 }),
            el("span", { text: "Approve once" })
          ),
          el(
            "button",
            {
              className: "button danger small",
              attrs: { type: "button" },
              dataset: { signalAction: "deny-write" },
              on: {
                click: () => {
                  stopWalkthroughInternal();
                  sceneState.approveDecision = "denied";
                  syncScene();
                  announce("Write denied. Blocked by user at the optical gate.");
                },
              },
            },
            icon("close", { size: 14 }),
            el("span", { text: "Deny" })
          )
        );
      } else {
        const isApproved = sceneState.approveDecision === "approved";
        decisionBar.replaceChildren(
          badgeEl(
            isApproved ? "Executed once" : "Action blocked",
            isApproved ? "good" : "danger",
            isApproved ? "checkCircle" : "shield"
          ),
          el(
            "button",
            {
              className: "button small",
              attrs: { type: "button" },
              dataset: { signalAction: "reset-gate" },
              on: {
                click: () => {
                  stopWalkthroughInternal();
                  sceneState.approveDecision = "pending";
                  syncScene();
                  announce("Reset write approval demo to pending.");
                },
              },
            },
            icon("refresh", { size: 14 }),
            el("span", { text: "Reset gate" })
          )
        );
      }
    } else {
      decisionBar.hidden = true;
      decisionBar.replaceChildren();
    }
  }

  /* Register mounted sync hook so search deep-links update the live instrument immediately. */
  sceneState.mountedSync = () => {
    if (root.isConnected) {
      syncScene();
    } else if (typeof onRerender === "function") {
      onRerender();
    }
  };

  syncScene();
  return root;
}
