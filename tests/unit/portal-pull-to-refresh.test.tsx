import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import { PullToRefresh } from "../../portal/src/components/PullToRefresh";
import {
  PTR_CONFIG,
  PTR_SHARDS,
  computeEmblemPose,
  computeGlobeMeridianPaths,
  computeRubberBandDistance,
  computeShardPose,
  createSnapBurstGeometry,
  stepDampedSpring,
} from "../../portal/src/utils/pull-to-refresh";

describe("pull-to-refresh Omni-Fluid physics & kinematics", () => {
  test("respects deadzone and increases monotonically toward maxPullPx", () => {
    expect(computeRubberBandDistance(0)).toBe(0);
    expect(computeRubberBandDistance(PTR_CONFIG.deadzonePx)).toBe(0);

    const d40 = computeRubberBandDistance(40);
    const d140 = computeRubberBandDistance(140);
    const d500 = computeRubberBandDistance(500);
    const d1500 = computeRubberBandDistance(1500);

    expect(d40).toBeGreaterThan(0);
    expect(d140).toBeGreaterThan(d40);
    expect(d500).toBeGreaterThan(d140);
    expect(d1500).toBeLessThanOrEqual(PTR_CONFIG.maxPullPx);
    expect(d1500).toBeGreaterThan(PTR_CONFIG.thresholdPx);
  });

  test("damped harmonic spring converges cleanly with bounded dt spike safety", () => {
    let state = { value: 168, velocity: -62 };
    let settled = false;

    for (let i = 0; i < 200; i += 1) {
      const step = stepDampedSpring(state, PTR_CONFIG.holdHeightPx, 1 / 60, 220, 19, 0.2);
      state = step.state;
      if (step.settled) {
        settled = true;
        break;
      }
    }

    expect(settled).toBe(true);
    expect(state.value).toBe(PTR_CONFIG.holdHeightPx);
    expect(state.velocity).toBe(0);

    const spike = stepDampedSpring({ value: 120, velocity: 0 }, 0, 5.0);
    expect(Number.isFinite(spike.state.value)).toBe(true);
    expect(Number.isFinite(spike.state.velocity)).toBe(true);
  });

  test("computes 10 modular shard poses across radial pull, 3D orbital swirl, and lock-in", () => {
    expect(PTR_SHARDS.length).toBe(10);

    const locked = computeShardPose(PTR_SHARDS[0]!, 0, 0, 0);
    expect(locked.svgTransform).toBe("");
    expect(locked.opacity).toBe(1);

    const fractured = computeShardPose(PTR_SHARDS[0]!, 1.0, 0, 0);
    expect(fractured.tx).toBeLessThan(-100);
    expect(fractured.ty).toBeLessThan(-80);
    expect(fractured.svgTransform).toContain("translate(");

    const orbiting = computeShardPose(PTR_SHARDS[2]!, 1.0, 1.0, 1.4);
    expect(orbiting.opacity).toBeGreaterThanOrEqual(0.55);
    expect(orbiting.opacity).toBeLessThanOrEqual(1.0);
  });

  test("emblem folds cleanly into Y-axis during y-collapse exit", () => {
    const idle = computeEmblemPose({
      phase: "idle",
      stageHeightPx: 0,
      fracture: 0,
      waveTime: 0,
      snapBurstT: 0,
      collapseT: 0,
    });
    expect(idle.opacity).toBe(0);

    const midCollapse = computeEmblemPose({
      phase: "y-collapse",
      stageHeightPx: PTR_CONFIG.holdHeightPx * 0.5,
      fracture: 0,
      waveTime: 1,
      snapBurstT: 1,
      collapseT: 0.5,
    });
    expect(midCollapse.scaleX).toBeLessThan(0.7);
    expect(midCollapse.scaleY).toBeGreaterThan(1.05);

    const endCollapse = computeEmblemPose({
      phase: "y-collapse",
      stageHeightPx: 4,
      fracture: 0,
      waveTime: 1,
      snapBurstT: 1,
      collapseT: 0.98,
    });
    expect(endCollapse.scaleX).toBeLessThan(0.06);
    expect(endCollapse.opacity).toBeLessThan(0.08);
  });

  test("generates animated globe meridians and deterministic snap-lock burst geometry", () => {
    const m0 = computeGlobeMeridianPaths(0, 1);
    const m1 = computeGlobeMeridianPaths(Math.PI / 2, 1);
    expect(m0.left).not.toBe(m1.left);
    expect(m0.right).not.toBe(m1.right);

    const b1 = createSnapBurstGeometry(42);
    const b2 = createSnapBurstGeometry(42);
    expect(b1.rays.length).toBe(40);
    expect(b1.sparks.length).toBe(32);
    expect(b1.rays[0]).toEqual(b2.rays[0]);
  });
});

describe("PullToRefresh component rendering and CSS token discipline", () => {
  test("renders dual back/front canvases and 10 sculpted modular shards", () => {
    const html = renderToStaticMarkup(
      createElement(PullToRefresh, {
        refreshing: false,
        onRefresh: () => {},
        initialPhase: "armed",
        forceReducedMotion: false,
      }),
    );
    expect(html).toContain('role="status"');
    expect(html).toContain("Release to refresh");
    expect(html).toContain("ptr-fx-back");
    expect(html).toContain("ptr-fx-front");
    expect(html).toContain("ptr-globe-wrap");
    expect((html.match(/class="ptr-shard"/g) ?? []).length).toBe(10);
  });

  test("renders calm reduced-motion fallback without canvas or shard layers", () => {
    const html = renderToStaticMarkup(
      createElement(PullToRefresh, {
        refreshing: true,
        onRefresh: () => {},
        initialPhase: "refreshing",
        forceReducedMotion: true,
      }),
    );
    expect(html).toContain("is-reduced");
    expect(html).toContain("Refreshing Control Portal");
    expect(html).not.toContain("ptr-fx-front");
  });

  test("pull-to-refresh.css uses zero raw color literals and scopes will-change to active state", () => {
    const cssPath = resolve(import.meta.dir, "../../portal/src/styles/pull-to-refresh.css");
    const css = readFileSync(cssPath, "utf8");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\s*\(/i);
    expect(css).toContain("var(--accent)");
    expect(css).toContain(".ptr-stage.is-active .ptr-emblem-wrap");
  });

  test("PullToRefresh handles touchcancel separately and guards promise rejections", () => {
    const compPath = resolve(import.meta.dir, "../../portal/src/components/PullToRefresh.tsx");
    const src = readFileSync(compPath, "utf8");
    expect(src).toContain('addEventListener("touchcancel", onTouchCancel');
    expect(src).toContain("isInsideScrolledContainer");
    expect(src).toContain("clearCompletionTimer");
    expect(src).toContain("Promise.resolve(maybePromise).then(");
  });
});
