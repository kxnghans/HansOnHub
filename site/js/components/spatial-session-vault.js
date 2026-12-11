/*
 * Full-bleed Three.js Winged-H Globe Portal Hero Controller.
 * Mounts the local CSP-safe Three.js bundle (`site/js/vendor/vault-3d.js`)
 * with clean frosted-glass agent discs, direct 3D raycast selection on the
 * canvas-textured glass browser cards, a dotted-leader Approve/Deny callout
 * anchored to the central Globe Portal, an ultra-minimal 3-dot state indicator,
 * snappy 2.8s auto-cycling (holding indefinitely on Approve/Deny until Reset),
 * and ScrollCraft camera springs.
 *
 * Strictly zero innerHTML, zero third-party network calls, first-class Light & Dark modes.
 */

import { announce, el } from "../dom.js";
import { icon } from "../icons.js";
import { createWingedPortalScene } from "../vendor/vault-3d.js";

export const VAULT_SESSIONS = Object.freeze([
  {
    key: "read",
    domain: "example.com",
    emoji: "🌐",
    shortLabel: "example.com",
    agent: "Claude",
    agentIcon: "brandClaude",
    tone: "good",
    ariaDesc: "Claude allowed to read example.com through 127.0.0.1",
  },
  {
    key: "approve",
    domain: "wallet.com",
    emoji: "💳",
    shortLabel: "wallet.com",
    agent: "Executor",
    agentIcon: "brandExecutor",
    tone: "warn",
    ariaDesc: "Executor write to wallet.com held at 127.0.0.1 for one-click approval",
  },
  {
    key: "block",
    domain: "mail.com",
    emoji: "✉️",
    shortLabel: "mail.com",
    agent: "Cursor",
    agentIcon: "brandCursor",
    tone: "danger",
    ariaDesc: "Cursor blocked from mail.com with ORIGIN_NOT_ALLOWED",
  },
]);

const AUTO_CYCLE_MS = 2800;
const INTERACTION_PAUSE_MS = 12000;
const EDGE_PAD_PX = 20;
const AGENT_CAPTION_PAD_PX = 24;

const vaultState = {
  activeKey: "read",
  approveDecision: "pending", // "pending" | "approved" | "denied"
  syncFn: null,
  pauseFn: null,
  destroyFn: null,
};

/* Select a session externally (supports Cmd/Ctrl+K search and Recipes deep links). */
export function selectSpatialSession(key) {
  const mapped =
    key === "allow" || key === "read"
      ? "read"
      : key === "block"
        ? "block"
        : key === "approve"
          ? "approve"
          : "read";
  vaultState.activeKey = mapped;
  vaultState.approveDecision = "pending";
  if (typeof vaultState.pauseFn === "function") {
    vaultState.pauseFn();
  }
  if (typeof vaultState.syncFn === "function") {
    vaultState.syncFn();
  }
}

export function cleanupSpatialVault() {
  if (typeof vaultState.destroyFn === "function") {
    vaultState.destroyFn();
    vaultState.destroyFn = null;
  }
  vaultState.syncFn = null;
  vaultState.pauseFn = null;
}

/**
 * Mount the full-bleed Three.js Winged-H Globe Portal inside `heroSection`.
 * Returns `{ stageElement, dockElement, sync }`.
 */
export function buildSpatialSessionVault({ heroElement, onStateChange } = {}) {
  cleanupSpatialVault();

  const overlay = el("div", { className: "portal-overlay" });
  const stageElement = el(
    "div",
    {
      className: "portal-stage",
      dataset: { tone: "good" },
      attrs: { role: "region", "aria-label": "Interactive 3D Winged-H Globe Portal" },
    },
    overlay,
    el("span", { className: "portal-orbit-hint", text: "Drag to orbit" })
  );

  const agentNodes = new Map();
  const dotButtons = new Map();
  const order = ["read", "approve", "block"];
  const reducedMotion = Boolean(
    window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );

  let sceneCtrl = null;
  let cycleTimer = 0;
  let resumeTimer = 0;
  let stageHasFocus = false;
  let interactionResumeAt = 0;

  function isDecisionHeld() {
    return vaultState.activeKey === "approve" && vaultState.approveDecision !== "pending";
  }

  function clearCycleTimers() {
    if (cycleTimer) {
      window.clearInterval(cycleTimer);
      cycleTimer = 0;
    }
    if (resumeTimer) {
      window.clearTimeout(resumeTimer);
      resumeTimer = 0;
    }
  }

  function advanceAutoCycle() {
    if (document.hidden || isDecisionHeld() || stageHasFocus) return;
    const idx = order.indexOf(vaultState.activeKey);
    const next = order[(idx + 1) % order.length];
    selectSession(next, false);
  }

  function startAutoCycle() {
    if (reducedMotion || stageHasFocus || isDecisionHeld()) return;
    clearCycleTimers();
    cycleTimer = window.setInterval(advanceAutoCycle, AUTO_CYCLE_MS);
  }

  // Resume cycling at max(interactionResumeAt, now + AUTO_CYCLE_MS) so focusout honors the 12s click pause.
  function scheduleAutoCycle() {
    if (reducedMotion || isDecisionHeld() || stageHasFocus) return;
    clearCycleTimers();
    const remaining = interactionResumeAt - Date.now();
    if (remaining > AUTO_CYCLE_MS) {
      resumeTimer = window.setTimeout(() => {
        resumeTimer = 0;
        interactionResumeAt = 0;
        if (stageHasFocus || isDecisionHeld()) return;
        advanceAutoCycle();
        startAutoCycle();
      }, remaining);
      return;
    }
    interactionResumeAt = 0;
    startAutoCycle();
  }

  // Pause auto-loop for 12s on click or drag, or indefinitely while Approve/Deny is held or focused.
  function pauseAutoCycle() {
    if (reducedMotion) return;
    interactionResumeAt = Math.max(interactionResumeAt, Date.now() + INTERACTION_PAUSE_MS);
    clearCycleTimers();
    if (isDecisionHeld() || stageHasFocus) {
      return;
    }
    scheduleAutoCycle();
  }

  function selectSession(key, fromUser = true) {
    vaultState.activeKey = key;
    vaultState.approveDecision = "pending";
    if (fromUser) {
      pauseAutoCycle();
    }
    sync();
    if (fromUser) {
      const item = VAULT_SESSIONS.find((s) => s.key === key) || VAULT_SESSIONS[0];
      announce(item.ariaDesc);
    }
  }

  // Frosted-glass Agent jewel discs (outside left); inside browser cards render as true 3D textures.
  for (const item of VAULT_SESSIONS) {
    const agentBtn = el(
      "button",
      {
        className: "portal-medallion portal-agent-medallion",
        dataset: { sessionKey: item.key, tone: item.tone, active: "false" },
        attrs: { type: "button", title: item.agent, "aria-label": `${item.agent} requesting ${item.domain}` },
        on: { click: () => selectSession(item.key, true) },
      },
      icon(item.agentIcon, { size: 19 }),
      el("span", {
        className: "portal-agent-caption",
        text: item.agent,
        attrs: { "aria-hidden": "true" },
      })
    );
    agentNodes.set(item.key, agentBtn);
    overlay.append(agentBtn);
  }

  // Single minimal 127.0.0.1 label etched below the Winged-H Globe Portal.
  const gateTag = el(
    "div",
    { className: "portal-gate-tag", dataset: { tone: "good" }, attrs: { "aria-hidden": "true" } },
    el("span", { className: "portal-tone-dot" }),
    el("code", { text: "127.0.0.1" })
  );
  overlay.append(gateTag);

  // Dotted-leader Approve / Deny callout anchored straight off the central Winged-H Globe Portal.
  const calloutStatusText = el("span", { className: "portal-callout-status", text: "Approved" });
  const calloutStatusPill = el(
    "span",
    { className: "portal-callout-meta", attrs: { hidden: true } },
    el("span", { className: "portal-tone-dot", attrs: { "aria-hidden": "true" } }),
    calloutStatusText
  );

  const approveBtn = el(
    "button",
    {
      className: "button primary small portal-inline-btn",
      attrs: { type: "button" },
      on: {
        click: () => {
          vaultState.activeKey = "approve";
          vaultState.approveDecision = "approved";
          clearCycleTimers();
          sceneCtrl?.triggerApproveBurst();
          sync();
          resetBtn.focus({ preventScroll: true });
          announce("Write approved on wallet.com. Auto-cycle paused until reset.");
        },
      },
    },
    icon("check", { size: 13 }),
    el("span", { text: "Approve" })
  );

  const denyBtn = el(
    "button",
    {
      className: "button small stage-deny-btn portal-inline-btn",
      attrs: { type: "button" },
      on: {
        click: () => {
          vaultState.activeKey = "approve";
          vaultState.approveDecision = "denied";
          clearCycleTimers();
          sync();
          resetBtn.focus({ preventScroll: true });
          announce("Write denied at 127.0.0.1. Auto-cycle paused until reset.");
        },
      },
    },
    icon("close", { size: 13 }),
    el("span", { text: "Deny" })
  );

  const resetBtn = el(
    "button",
    {
      className: "button small portal-inline-btn",
      attrs: { type: "button" },
      on: {
        click: () => {
          vaultState.approveDecision = "pending";
          interactionResumeAt = Math.max(interactionResumeAt, Date.now() + INTERACTION_PAUSE_MS);
          sync();
          approveBtn.focus({ preventScroll: true });
          scheduleAutoCycle();
          announce("Approval gate reset.");
        },
      },
    },
    icon("refresh", { size: 13 }),
    el("span", { text: "Reset" })
  );

  const calloutCard = el(
    "div",
    { className: "portal-callout-card" },
    calloutStatusPill,
    el("div", { className: "portal-callout-actions" }, approveBtn, denyBtn, resetBtn)
  );

  const calloutLeader = el(
    "div",
    { className: "portal-callout-leader", attrs: { "aria-hidden": "true" } },
    el("span", { className: "portal-callout-line" }),
    el("span", { className: "portal-callout-anchor" })
  );

  const approvalCallout = el(
    "div",
    {
      className: "portal-approval-callout",
      dataset: { tone: "warn", visible: "false" },
      attrs: { role: "region", "aria-label": "Write approval gate", "aria-hidden": "true" },
    },
    calloutCard,
    calloutLeader
  );
  approvalCallout.inert = true;
  overlay.append(approvalCallout);

  // Ultra-minimal 3-dot state indicator replacing the heavy bottom legend bar.
  const dotStateLabel = (key) =>
    key === "read" ? "Read allowed" : key === "approve" ? "Approval required" : "Blocked";

  const dockElement = el(
    "div",
    {
      className: "portal-dots-nav",
      dataset: { tone: "good" },
      attrs: { role: "group", "aria-label": "Select browser session state" },
    },
    VAULT_SESSIONS.map((item) => {
      const btn = el(
        "button",
        {
          className: "portal-dot-btn",
          dataset: { sessionKey: item.key, tone: item.tone },
          attrs: {
            type: "button",
            title: item.domain,
            "aria-label": `${item.domain}: ${dotStateLabel(item.key)}`,
            "aria-pressed": "false",
          },
          on: { click: () => selectSession(item.key, true) },
        },
        el("span", { className: "portal-dot-pip", attrs: { "aria-hidden": "true" } })
      );
      dotButtons.set(item.key, btn);
      return btn;
    })
  );

  function resolveEffectiveTone() {
    const item = VAULT_SESSIONS.find((s) => s.key === vaultState.activeKey) || VAULT_SESSIONS[0];
    let tone = item.tone;
    if (item.key === "approve") {
      if (vaultState.approveDecision === "approved") tone = "good";
      else if (vaultState.approveDecision === "denied") tone = "danger";
    }
    return { item, tone };
  }

  function sync() {
    const { item, tone } = resolveEffectiveTone();
    stageElement.dataset.tone = tone;
    dockElement.dataset.tone = tone;
    gateTag.dataset.tone = tone;

    for (const s of VAULT_SESSIONS) {
      const active = s.key === item.key;
      const aNode = agentNodes.get(s.key);
      if (aNode) {
        aNode.dataset.active = active ? "true" : "false";
        if (s.key === "approve") aNode.dataset.tone = active ? tone : s.tone;
      }
      const dBtn = dotButtons.get(s.key);
      if (dBtn) {
        dBtn.setAttribute("aria-pressed", active ? "true" : "false");
        if (s.key === "approve") dBtn.dataset.tone = active ? tone : s.tone;
      }
    }

    const isApprove = item.key === "approve";
    const isPending = vaultState.approveDecision === "pending";
    approvalCallout.dataset.visible = isApprove ? "true" : "false";
    approvalCallout.dataset.tone = isApprove ? tone : "warn";
    approvalCallout.setAttribute("aria-hidden", isApprove ? "false" : "true");
    approvalCallout.inert = !isApprove;
    calloutStatusPill.hidden = isPending;
    calloutStatusText.textContent = vaultState.approveDecision === "approved" ? "Approved" : "Denied";
    approveBtn.hidden = !isPending;
    denyBtn.hidden = !isPending;
    resetBtn.hidden = isPending;

    sceneCtrl?.setState(item.key, vaultState.approveDecision);

    if (typeof onStateChange === "function") {
      onStateChange({ activeKey: item.key, tone });
    }
  }

  function applyProjectedFrame(frame) {
    const stageW = stageElement.clientWidth || 640;
    const stageH = stageElement.clientHeight || 420;
    const edgePad = stageW <= 640 ? 14 : EDGE_PAD_PX;

    // Clamp projected medallions with inner padding while honoring live --vs scale from the 3D rig.
    const place = (node, pt, extraBottom = 0) => {
      const rawScale = Number.isFinite(pt.scale) ? pt.scale : 1;
      const boundScale = Math.max(0.55, rawScale);
      const hw = (node.offsetWidth || 44) * 0.5 * boundScale + edgePad;
      const hh = (node.offsetHeight || 44) * 0.5 * boundScale + edgePad;
      const minX = Math.min(stageW * 0.5, hw);
      const maxX = Math.max(stageW * 0.5, stageW - hw);
      const minY = Math.min(stageH * 0.5, hh);
      const maxY = Math.max(stageH * 0.5, stageH - hh - extraBottom);
      const cx = Math.max(minX, Math.min(maxX, pt.x));
      const cy = Math.max(minY, Math.min(maxY, pt.y));
      node.style.setProperty("--vx", `${cx.toFixed(1)}px`);
      node.style.setProperty("--vy", `${cy.toFixed(1)}px`);
      node.style.setProperty("--vs", rawScale.toFixed(3));
    };

    for (const s of VAULT_SESSIONS) {
      const aNode = agentNodes.get(s.key);
      if (aNode) place(aNode, frame.agents[s.key], AGENT_CAPTION_PAD_PX);
    }
    place(gateTag, frame.gate);

    // Anchor the dotted-leader Approve/Deny callout cleanly where rising amber orbs arrive at frame.gateTop.
    const gateTop = frame.gateTop || {
      x: frame.gate.x,
      y: Math.max(84, frame.gate.y - 180),
      scale: frame.gate.scale,
    };
    const calloutW = approvalCallout.offsetWidth || 196;
    const calloutH = approvalCallout.offsetHeight || 66;
    const minCalloutX = Math.min(stageW * 0.5, calloutW * 0.5 + 16);
    const maxCalloutX = Math.max(stageW * 0.5, stageW - calloutW * 0.5 - 16);
    const cx = Math.max(minCalloutX, Math.min(maxCalloutX, gateTop.x));
    const cy = Math.max(calloutH + 10, Math.min(stageH - 16, gateTop.y));
    // Track exact horizontal globe position so the mobile bottom-docked leader aligns straight under the H.
    const cardW = calloutCard.offsetWidth || 204;
    const leaderMinX = Math.max(24, (stageW - cardW) * 0.5 + 22);
    const leaderMaxX = Math.min(stageW - 24, (stageW + cardW) * 0.5 - 22);
    const gx = Math.max(leaderMinX, Math.min(leaderMaxX, frame.gate.x));
    approvalCallout.style.setProperty("--vx", `${cx.toFixed(1)}px`);
    approvalCallout.style.setProperty("--vy", `${cy.toFixed(1)}px`);
    approvalCallout.style.setProperty("--gx", `${gx.toFixed(1)}px`);
  }

  sceneCtrl = createWingedPortalScene({
    container: stageElement,
    onProject: applyProjectedFrame,
    onInteract: pauseAutoCycle,
    onSelectSession: (key) => selectSession(key, true),
  });

  // Feed ScrollCraft scroll progress (0..1 across hero travel) directly into the Three.js spring camera!
  let scrollRaf = 0;
  const updateScroll = () => {
    scrollRaf = 0;
    const host = heroElement || stageElement;
    const rect = host.getBoundingClientRect();
    const travel = Math.max(260, rect.height);
    const raw = -rect.top / travel;
    const clamped = raw < 0 ? 0 : raw > 1 ? 1 : raw;
    sceneCtrl?.setScrollProgress(clamped);
  };
  const onScroll = () => {
    if (!scrollRaf) {
      scrollRaf = window.requestAnimationFrame(updateScroll);
    }
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  updateScroll();

  // Live theme parity on Dark / Light toggle.
  const themeObserver = new MutationObserver(() => {
    sceneCtrl?.setTheme(document.documentElement.dataset.theme === "light");
  });
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

  // Pause auto-cycling while keyboard focus is inside the 3D stage so focused controls never vanish.
  const onStageFocusIn = () => {
    stageHasFocus = true;
    clearCycleTimers();
  };
  const onStageFocusOut = (event) => {
    const nextTarget = event.relatedTarget;
    if (nextTarget instanceof Node && stageElement.contains(nextTarget)) {
      return;
    }
    stageHasFocus = false;
    scheduleAutoCycle();
  };
  stageElement.addEventListener("focusin", onStageFocusIn);
  stageElement.addEventListener("focusout", onStageFocusOut);

  // Continuous 2.8s auto-loop cycling Claude (Read) -> Executor (Approve) -> Cursor (Blocked).
  vaultState.syncFn = sync;
  vaultState.pauseFn = pauseAutoCycle;
  sync();
  startAutoCycle();

  vaultState.destroyFn = () => {
    clearCycleTimers();
    if (scrollRaf) {
      window.cancelAnimationFrame(scrollRaf);
      scrollRaf = 0;
    }
    stageElement.removeEventListener("focusin", onStageFocusIn);
    stageElement.removeEventListener("focusout", onStageFocusOut);
    window.removeEventListener("scroll", onScroll);
    themeObserver.disconnect();
    sceneCtrl?.destroy();
    sceneCtrl = null;
  };

  return { stageElement, dockElement, sync };
}
