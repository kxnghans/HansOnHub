/*
 * Single-source 3D & CanvasTexture design-token bridge for HansOnHub's Winged-H Portal.
 * Enforces a clean monochrome neutral aesthetic (obsidian/charcoal + brushed silver glass in Dark Mode;
 * crisp alabaster + smoked-graphite glass in Light Mode), reserving teal strictly for surgical accents
 * and live semantic read telemetry.
 */

import { Color } from "three";

export interface PortalPalette {
  isLight: boolean;
  accent: Color;
  accentDeep: Color;
  neutralLight: Color;
  chassisMetallic: Color;
  chassisEmissive: Color;
  wingContrast: Color;
  wingContrastEmissive: Color;
  shellGlass: Color;
  neckGlass: Color;
  ambientDust: Color;
  castGlowNeutral: Color;
  warm: Color;
  amberTrack: Color;
  lightAmberParticle: Color;
  danger: Color;
  obsidian: Color;
  glass: Color;
  mutedGlass: Color;
  pureWhite: Color;
  clearHex: number;
  neutralLightHex: number;
}

export interface WorldMapCanvasPalette {
  landFill: string;
  landDot: string;
  landEdge: string;
}

export interface BrowserCardCanvasPalette {
  surfaceFill: string;
  sheenStart: string;
  sheenMid: string | null;
  sheenEnd: string;
  windowDots: readonly [string, string, string];
  sepZero: string;
  sepPeak: string;
  rightGlowStart: string;
  rightGlowEnd: string;
  topHighlightZero: string;
  topHighlightPeak: string;
  emojiShadow: string;
  emojiFill: string;
  domainFill: string;
  pillBg: string;
  pillBorder: string;
  pillIconStroke: string;
  dotGlowStart: string;
  dotGlowEnd: string;
  dotCore: string;
  dotSpecular: string;
  inactiveDot: string;
  accentLineZero: string;
  accentLineStart: string;
  accentLinePeak: string;
  inactiveLineZero: string;
  inactiveLinePeak: string;
  borderStroke: string;
}

const DARK_FALLBACKS = {
  accent: "#7be8cc",
  accentDeep: "#156e5c",
  neutralLight: "#e4e4e7",
  chassisMetallic: "#b4b4be",
  chassisEmissive: "#18181b",
  wingContrast: "#f4f4f5",
  wingContrastEmissive: "#3f3f46",
  shellGlass: "#d4d4d8",
  neckGlass: "#a1a1aa",
  ambientDust: "#a1a1aa",
  castGlowNeutral: "#d4d4d8",
  warm: "#f2b974",
  amberTrack: "#f6c478",
  lightAmberParticle: "#d97706",
  danger: "#ff7c7c",
  obsidian: "#0e0e11",
  glass: "#18181b",
  mutedGlass: "#121215",
  pureWhite: "#ffffff",
} as const;

const LIGHT_FALLBACKS = {
  accent: "#0b756b",
  accentDeep: "#095c54",
  neutralLight: "#ffffff",
  chassisMetallic: "#52525b",
  chassisEmissive: "#18181b",
  wingContrast: "#09090b",
  wingContrastEmissive: "#09090b",
  shellGlass: "#71717a",
  neckGlass: "#a1a1aa",
  ambientDust: "#71717a",
  castGlowNeutral: "#a1a1aa",
  warm: "#c25e00",
  amberTrack: "#b45309",
  lightAmberParticle: "#c25e00",
  danger: "#c4143b",
  obsidian: "#18181b",
  glass: "#fafafa",
  mutedGlass: "#e4e4e7",
  pureWhite: "#ffffff",
} as const;

export const CLEAR_CANVAS_HEX = 0x000000;
export const NEUTRAL_LIGHT_HEX = 0xffffff;

/* Convert a Three.js Color into an rgba() CSS string for 2D canvas drawing. */
export function colorToRgba(color: Color, alpha: number): string {
  const hex = color.getHex();
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/* Read active theme tokens from `:root` with pure neutral monochrome fallbacks + surgical teal accent. */
export function readPortalPalette(isLight: boolean): PortalPalette {
  const fb = isLight ? LIGHT_FALLBACKS : DARK_FALLBACKS;
  const styles = getComputedStyle(document.documentElement);
  const pick = (prop: string, fallback: string): Color => {
    const raw = styles.getPropertyValue(prop).trim();
    try {
      return new Color(raw || fallback);
    } catch {
      return new Color(fallback);
    }
  };

  return {
    isLight,
    accent: pick("--accent", fb.accent),
    accentDeep: new Color(fb.accentDeep),
    neutralLight: new Color(fb.neutralLight),
    chassisMetallic: new Color(fb.chassisMetallic),
    chassisEmissive: new Color(fb.chassisEmissive),
    wingContrast: pick("--ink", fb.wingContrast),
    wingContrastEmissive: new Color(fb.wingContrastEmissive),
    shellGlass: new Color(fb.shellGlass),
    neckGlass: new Color(fb.neckGlass),
    ambientDust: new Color(fb.ambientDust),
    castGlowNeutral: new Color(fb.castGlowNeutral),
    warm: isLight ? new Color(fb.warm) : pick("--warm", fb.warm),
    amberTrack: new Color(fb.amberTrack),
    lightAmberParticle: new Color(fb.lightAmberParticle),
    danger: pick("--danger", fb.danger),
    obsidian: new Color(fb.obsidian),
    glass: new Color(fb.glass),
    mutedGlass: new Color(fb.mutedGlass),
    pureWhite: new Color(fb.pureWhite),
    clearHex: CLEAR_CANVAS_HEX,
    neutralLightHex: NEUTRAL_LIGHT_HEX,
  };
}

/* Resolve neutral monochrome frosted landmass + crisp stippled dots for the glass Earth globe. */
export function getWorldMapPalette(palette: PortalPalette): WorldMapCanvasPalette {
  if (palette.isLight) {
    return {
      landFill: "rgba(63, 63, 70, 0.14)",
      landDot: "rgba(39, 39, 42, 0.44)",
      landEdge: "rgba(82, 82, 91, 0.2)",
    };
  }
  return {
    landFill: "rgba(228, 228, 231, 0.13)",
    landDot: "rgba(244, 244, 245, 0.48)",
    landEdge: "rgba(212, 212, 216, 0.2)",
  };
}

/* Resolve all 2D canvas glass-strip strokes, fills, and semantic highlights for the active theme. */
export function getBrowserCardPalette(
  palette: PortalPalette,
  toneColor: Color,
  isActive: boolean
): BrowserCardCanvasPalette {
  const isLight = palette.isLight;

  const surfaceFill = isActive
    ? isLight
      ? "rgba(255, 255, 255, 0.96)"
      : "rgba(20, 20, 23, 0.9)"
    : isLight
      ? "rgba(244, 244, 245, 0.88)"
      : "rgba(16, 16, 19, 0.78)";

  const sheenStart = isActive
    ? isLight
      ? "rgba(255, 255, 255, 0.78)"
      : "rgba(255, 255, 255, 0.08)"
    : isLight
      ? "rgba(255, 255, 255, 0.36)"
      : "rgba(255, 255, 255, 0.03)";

  const sheenMid = isActive
    ? isLight
      ? "rgba(244, 244, 245, 0.16)"
      : "rgba(255, 255, 255, 0.02)"
    : null;

  // Keep glass strip wash strictly neutral monochrome — reserve semantic color solely for the status dot/verdict.
  const sheenEnd = isActive
    ? isLight
      ? "rgba(228, 228, 231, 0.24)"
      : "rgba(255, 255, 255, 0.03)"
    : isLight
      ? "rgba(212, 212, 216, 0.14)"
      : "rgba(113, 113, 122, 0.03)";

  const windowDots: readonly [string, string, string] = isActive
    ? isLight
      ? ["rgba(113, 113, 122, 0.34)", "rgba(113, 113, 122, 0.28)", "rgba(113, 113, 122, 0.22)"]
      : ["rgba(161, 161, 170, 0.34)", "rgba(161, 161, 170, 0.28)", "rgba(161, 161, 170, 0.22)"]
    : isLight
      ? ["rgba(113, 113, 122, 0.2)", "rgba(113, 113, 122, 0.16)", "rgba(113, 113, 122, 0.12)"]
      : ["rgba(161, 161, 170, 0.2)", "rgba(161, 161, 170, 0.16)", "rgba(161, 161, 170, 0.12)"];

  const sepPeak = isActive
    ? isLight
      ? "rgba(9, 9, 11, 0.1)"
      : "rgba(255, 255, 255, 0.1)"
    : isLight
      ? "rgba(9, 9, 11, 0.05)"
      : "rgba(255, 255, 255, 0.05)";

  const topHighlightPeak = isActive
    ? isLight
      ? "rgba(255, 255, 255, 0.9)"
      : "rgba(255, 255, 255, 0.22)"
    : isLight
      ? "rgba(255, 255, 255, 0.4)"
      : "rgba(255, 255, 255, 0.08)";

  const domainFill = isActive
    ? isLight
      ? "#09090b"
      : "#fafafa"
    : isLight
      ? "rgba(63, 63, 70, 0.78)"
      : "rgba(212, 212, 216, 0.76)";

  const pillIconStroke = isActive
    ? isLight
      ? colorToRgba(toneColor, 1)
      : "#fafafa"
    : isLight
      ? "rgba(82, 82, 91, 0.55)"
      : "rgba(161, 161, 170, 0.55)";

  return {
    surfaceFill,
    sheenStart,
    sheenMid,
    sheenEnd,
    windowDots,
    sepZero: "rgba(255, 255, 255, 0)",
    sepPeak,
    rightGlowStart: colorToRgba(toneColor, isLight ? 0.12 : 0.18),
    rightGlowEnd: colorToRgba(toneColor, 0),
    topHighlightZero: "rgba(255, 255, 255, 0)",
    topHighlightPeak,
    emojiShadow: "rgba(9, 9, 11, 0.18)",
    emojiFill: isLight ? "#09090b" : "#fafafa",
    domainFill,
    pillBg: colorToRgba(toneColor, isActive ? (isLight ? 0.16 : 0.24) : 0.1),
    pillBorder: colorToRgba(toneColor, isActive ? (isLight ? 0.64 : 0.72) : 0.28),
    pillIconStroke,
    dotGlowStart: colorToRgba(toneColor, isLight ? 0.48 : 0.68),
    dotGlowEnd: colorToRgba(toneColor, 0),
    dotCore: colorToRgba(toneColor, 1),
    dotSpecular: "rgba(255, 255, 255, 0.78)",
    inactiveDot: isLight ? "rgba(113, 113, 122, 0.42)" : "rgba(161, 161, 170, 0.34)",
    accentLineZero: colorToRgba(toneColor, 0),
    accentLineStart: colorToRgba(toneColor, isLight ? 0.36 : 0.42),
    accentLinePeak: colorToRgba(toneColor, isLight ? 0.46 : 0.52),
    inactiveLineZero: "rgba(161, 161, 170, 0)",
    inactiveLinePeak: isLight ? "rgba(113, 113, 122, 0.14)" : "rgba(161, 161, 170, 0.12)",
    borderStroke: isActive
      ? isLight
        ? "rgba(9, 9, 11, 0.1)"
        : "rgba(255, 255, 255, 0.1)"
      : isLight
        ? "rgba(9, 9, 11, 0.06)"
        : "rgba(255, 255, 255, 0.06)",
  };
}
