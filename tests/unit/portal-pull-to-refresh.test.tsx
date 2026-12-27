import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import { PullToRefreshIndicator } from "../../portal/src/components/PullToRefresh";
import {
  PTR_CONFIG,
  computePullVisuals,
  computeRubberBandDistance,
  stepDampedSpring,
} from "../../portal/src/utils/pull-to-refresh";

describe("pull-to-refresh physics", () => {
  test("respects deadzone and increases monotonically toward maxPullPx", () => {
    expect(computeRubberBandDistance(0)).toBe(0);
    expect(computeRubberBandDistance(PTR_CONFIG.deadzonePx)).toBe(0);

    const d40 = computeRubberBandDistance(40);
    const d120 = computeRubberBandDistance(120);
    const d400 = computeRubberBandDistance(400);
    const d1200 = computeRubberBandDistance(1200);

    expect(d40).toBeGreaterThan(0);
    expect(d120).toBeGreaterThan(d40);
    expect(d400).toBeGreaterThan(d120);
    expect(d1200).toBeLessThanOrEqual(PTR_CONFIG.maxPullPx);
    expect(d1200).toBeGreaterThan(PTR_CONFIG.thresholdPx);
  });

  test("damped harmonic spring converges to target with bounded dt stability", () => {
    let state = { value: 96, velocity: -5 };
    let settled = false;
    let undershot = false;

    for (let i = 0; i < 180; i += 1) {
      const step = stepDampedSpring(state, PTR_CONFIG.holdHeightPx, 1 / 60, 270, 21, 0.25);
      state = step.state;
      if (state.value < PTR_CONFIG.holdHeightPx) undershot = true;
      if (step.settled) {
        settled = true;
        break;
      }
    }

    expect(settled).toBe(true);
    expect(state.value).toBe(PTR_CONFIG.holdHeightPx);
    expect(state.velocity).toBe(0);
    expect(undershot).toBe(true);

    const spike = stepDampedSpring({ value: 80, velocity: 0 }, 0, 5.0);
    expect(Number.isFinite(spike.state.value)).toBe(true);
    expect(Number.isFinite(spike.state.velocity)).toBe(true);
  });

  test("computes elastic stretch on pull, poise on refresh, and upward lift-off on complete", () => {
    const idle = computePullVisuals({ pullPx: 0, phase: "idle" });
    expect(idle.stageHeightPx).toBe(0);
    expect(idle.markOpacity).toBe(0);
    expect(idle.horizonOpacity).toBe(0);

    const armed = computePullVisuals({
      pullPx: PTR_CONFIG.thresholdPx + 24,
      phase: "armed",
    });
    expect(armed.progress).toBe(1);
    expect(armed.overpull).toBeGreaterThan(0);
    expect(armed.markScaleY).toBeGreaterThan(1.15);
    expect(armed.markScaleX).toBeLessThan(0.95);
    expect(armed.wingSpreadUnits).toBeGreaterThan(16);
    expect(armed.horizonOpacity).toBeGreaterThan(0.8);
    expect(armed.orbitOpacity).toBeGreaterThan(0.5);

    const refreshing = computePullVisuals({
      pullPx: PTR_CONFIG.holdHeightPx,
      phase: "refreshing",
    });
    expect(refreshing.markScaleX).toBe(1);
    expect(refreshing.markScaleY).toBe(1);
    expect(refreshing.orbitOpacity).toBe(1);
    expect(refreshing.horizonOpacity).toBe(0);

    const completingMid = computePullVisuals({
      pullPx: PTR_CONFIG.holdHeightPx,
      phase: "completing",
      completeProgress: 0.45,
    });
    expect(completingMid.markTranslateYPx).toBeLessThan(0);
    expect(completingMid.globeGlowOpacity).toBeGreaterThan(0.5);

    const completingEnd = computePullVisuals({
      pullPx: PTR_CONFIG.holdHeightPx,
      phase: "completing",
      completeProgress: 1,
    });
    expect(completingEnd.stageHeightPx).toBeCloseTo(0, 4);
    expect(completingEnd.markOpacity).toBeCloseTo(0, 4);
    expect(completingEnd.wingSpreadUnits).toBeCloseTo(0, 4);
  });
});

describe("PullToRefreshIndicator rendering and token discipline", () => {
  test("renders accessible modular SVG emblem and horizon curve when armed", () => {
    const visuals = computePullVisuals({
      pullPx: PTR_CONFIG.thresholdPx + 10,
      phase: "armed",
    });
    const html = renderToStaticMarkup(
      createElement(PullToRefreshIndicator, { phase: "armed", visuals }),
    );
    expect(html).toContain('role="status"');
    expect(html).toContain("Release to refresh");
    expect(html).toContain("ptr-horizon");
    expect(html).toContain("ptr-wing-left");
    expect(html).toContain("ptr-wing-right");
    expect(html).toContain("ptr-globe");
    expect(html).toContain("ptr-orbit-arc");
  });

  test("renders calm reduced-motion fallback without SVG motion layers", () => {
    const visuals = computePullVisuals({
      pullPx: PTR_CONFIG.holdHeightPx,
      phase: "refreshing",
    });
    const html = renderToStaticMarkup(
      createElement(PullToRefreshIndicator, {
        phase: "refreshing",
        visuals,
        reducedMotion: true,
      }),
    );
    expect(html).toContain("is-reduced");
    expect(html).toContain("Refreshing Control Portal");
    expect(html).not.toContain("ptr-orbit-arc");
  });

  test("pull-to-refresh.css uses zero raw hex or rgb color literals", () => {
    const cssPath = resolve(import.meta.dir, "../../portal/src/styles/pull-to-refresh.css");
    const css = readFileSync(cssPath, "utf8");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\s*\(/i);
    expect(css).toContain("var(--accent)");
  });
});
