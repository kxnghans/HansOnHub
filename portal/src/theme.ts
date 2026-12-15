import type { ThemeMode } from "./types";

const THEME_KEY = "hansonhub.theme";

export function readStoredThemeMode(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === "system" || saved === "light" || saved === "dark") {
      return saved;
    }
  } catch {
    // Ignore restricted storage environments.
  }
  return "system";
}

export function resolveTheme(mode: ThemeMode): "dark" | "light" {
  if (mode === "light" || mode === "dark") {
    return mode;
  }
  if (typeof window !== "undefined" && typeof window.matchMedia === "function") {
    return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  }
  return "dark";
}

export function applyThemeMode(mode: ThemeMode): "dark" | "light" {
  const resolved = resolveTheme(mode);
  document.documentElement.dataset.themeMode = mode;
  document.documentElement.dataset.theme = resolved;
  try {
    window.localStorage.setItem(THEME_KEY, mode);
  } catch {
    // Ignore storage write errors.
  }
  return resolved;
}
