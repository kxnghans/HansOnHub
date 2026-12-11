/*
 * Unified Light / Dark / System theme controller for HansOnHub.
 * Persists preference in localStorage ("hansonhub.theme"), syncs live OS
 * prefers-color-scheme changes when in "system" mode, and silently maps
 * legacy ?direction=atlas|signal|lab query links for backwards compatibility.
 */

import { announce, el } from "./dom.js";
import { icon } from "./icons.js";

const THEME_STORAGE_KEY = "hansonhub.theme";
const LEGACY_DIRECTION_STORAGE_KEY = "hansonhub.site.direction";
const THEME_CYCLE = ["system", "light", "dark"];

const LEGACY_DIRECTION_TO_THEME = {
  atlas: "light",
  "permission-atlas": "light",
  signal: "dark",
  "signal-room": "dark",
  lab: "dark",
  "session-lab": "dark",
};

let currentMode = "system";
let currentResolved = "dark";
let mediaQuery = null;
let initialized = false;
const toggleButtons = new Set();

/* Resolve OS dark-mode preference safely across environments. */
function prefersDarkMedia() {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return true;
  }
  if (!mediaQuery) {
    mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
  }
  return mediaQuery.matches;
}

function resolveModeToTheme(mode) {
  if (mode === "light" || mode === "dark") {
    return mode;
  }
  return prefersDarkMedia() ? "dark" : "light";
}

function isValidThemeMode(value) {
  return value === "system" || value === "light" || value === "dark";
}

/* Read explicit ?theme= or legacy ?direction= overrides from location.hash query or location.search. */
function readUrlThemeOverride() {
  const sources = [];
  const rawHash = String(window.location.hash || "");
  const hashQueryIdx = rawHash.indexOf("?");
  if (hashQueryIdx !== -1) {
    sources.push(rawHash.slice(hashQueryIdx + 1));
  }
  if (window.location.search) {
    sources.push(window.location.search.replace(/^\?/, ""));
  }

  for (const query of sources) {
    if (!query) {
      continue;
    }
    try {
      const params = new URLSearchParams(query);
      const queryTheme = (params.get("theme") || "").trim().toLowerCase();
      if (isValidThemeMode(queryTheme)) {
        return queryTheme;
      }
      const legacyDirection = (params.get("direction") || "").trim().toLowerCase();
      if (legacyDirection && Object.hasOwn(LEGACY_DIRECTION_TO_THEME, legacyDirection)) {
        return LEGACY_DIRECTION_TO_THEME[legacyDirection];
      }
    } catch {
      // Ignore malformed query strings.
    }
  }
  return null;
}

/* Check URL overrides first (including hash ?theme= and legacy ?direction=), then localStorage. */
function readInitialMode() {
  const urlOverride = readUrlThemeOverride();
  if (urlOverride) {
    return urlOverride;
  }

  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved && isValidThemeMode(saved)) {
      return saved;
    }
    const legacySaved = window.localStorage.getItem(LEGACY_DIRECTION_STORAGE_KEY);
    if (legacySaved && Object.hasOwn(LEGACY_DIRECTION_TO_THEME, legacySaved)) {
      return LEGACY_DIRECTION_TO_THEME[legacySaved];
    }
  } catch {
    // Ignore private-browsing storage restrictions.
  }

  return "system";
}

function persistMode(mode) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Ignore storage write restrictions.
  }
}

/* Compute next mode in system -> light -> dark cycle. */
function nextModeInCycle(mode) {
  const index = THEME_CYCLE.indexOf(mode);
  return THEME_CYCLE[(index + 1) % THEME_CYCLE.length];
}

function iconForMode(mode) {
  if (mode === "light") {
    return "sun";
  }
  if (mode === "dark") {
    return "moon";
  }
  return "monitor";
}

function labelForMode(mode) {
  if (mode === "light") {
    return "Light";
  }
  if (mode === "dark") {
    return "Dark";
  }
  return "System";
}

/* Keep every mounted theme toggle button synchronized with the active mode. */
function syncToggleButton(button) {
  const next = nextModeInCycle(currentMode);
  const modeLabel = labelForMode(currentMode);
  const resolvedLabel = currentResolved === "dark" ? "Dark" : "Light";
  const nextLabel = labelForMode(next);
  const detail = currentMode === "system" ? `System (${resolvedLabel})` : modeLabel;
  const ariaLabel = `Theme: ${detail}. Switch to ${nextLabel}`;

  button.setAttribute("aria-label", ariaLabel);
  button.setAttribute("title", ariaLabel);
  button.dataset.themeMode = currentMode;
  button.dataset.themeResolved = currentResolved;
  button.replaceChildren(
    icon(iconForMode(currentMode), { size: 15 }),
    el("span", { className: "theme-toggle-label", text: modeLabel })
  );
}

/* Apply dataset attributes on <html>; tokens.css sets color-scheme with zero inline styles. */
function applyTheme(mode, notifyEvent = true) {
  currentMode = isValidThemeMode(mode) ? mode : "system";
  currentResolved = resolveModeToTheme(currentMode);

  const root = document.documentElement;
  root.dataset.theme = currentResolved;
  root.dataset.themeMode = currentMode;

  for (const button of toggleButtons) {
    if (!button.isConnected) {
      toggleButtons.delete(button);
      continue;
    }
    syncToggleButton(button);
  }

  if (notifyEvent) {
    window.dispatchEvent(
      new CustomEvent("hansonhub:themechange", {
        detail: getThemeState(),
      })
    );
  }
}

/* Initialize theme state once and listen for live OS appearance changes in system mode. */
export function initTheme() {
  const initialMode = readInitialMode();
  applyTheme(initialMode, false);

  if (!initialized && typeof window !== "undefined" && typeof window.matchMedia === "function") {
    initialized = true;
    mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleOsChange = () => {
      if (currentMode === "system") {
        applyTheme("system", true);
      }
    };
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", handleOsChange);
    } else if (typeof mediaQuery.addListener === "function") {
      mediaQuery.addListener(handleOsChange);
    }
  }

  return getThemeState();
}

export function syncThemeFromUrl() {
  const urlOverride = readUrlThemeOverride();
  if (urlOverride && urlOverride !== currentMode) {
    applyTheme(urlOverride, true);
  }
  return getThemeState();
}

export function getThemeState() {
  return {
    mode: currentMode,
    resolved: currentResolved,
  };
}

export function setThemeMode(mode) {
  if (!isValidThemeMode(mode)) {
    return getThemeState();
  }
  persistMode(mode);
  applyTheme(mode, true);
  const summary =
    currentMode === "system"
      ? `Theme set to System (${currentResolved}).`
      : `Theme set to ${labelForMode(currentMode)}.`;
  announce(summary);
  return getThemeState();
}

export function cycleTheme() {
  return setThemeMode(nextModeInCycle(currentMode));
}

/* Build a header-ready theme toggle button synced to global theme state. */
export function buildThemeToggle() {
  const button = el("button", {
    className: "theme-toggle",
    attrs: { type: "button" },
    on: {
      click: () => {
        cycleTheme();
      },
    },
  });
  toggleButtons.add(button);
  syncToggleButton(button);
  return button;
}
