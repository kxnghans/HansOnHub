import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "../../portal/node_modules/react";
import { renderToStaticMarkup } from "../../portal/node_modules/react-dom/server";
import { BrandMark } from "../../portal/src/components/BrandMark";
import { PullToRefresh } from "../../portal/src/components/PullToRefresh";
import { HANSONHUB_SHARD_PATHS } from "../../portal/src/utils/brand-mark-paths";
import {
  PTR_CONFIG,
  PTR_SHARDS,
  computeEmblemPose,
  computeGlobeMeridianPaths,
  computeRubberBandDistance,
  computeShardPose,
  createSnapBurstGeometry,
  smootherstep,
  stepDampedSpring,
} from "../../portal/src/utils/pull-to-refresh";

describe("pull-to-refresh Omni-Fluid + diamond-fold kinematics", () => {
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

  test("quintic smootherstep has smooth C2 endpoints and monotonic progression", () => {
    expect(smootherstep(0, 1, 0)).toBe(0);
    expect(smootherstep(0, 1, 0.5)).toBe(0.5);
    expect(smootherstep(0, 1, 1)).toBe(1);
    expect(smootherstep(0, 1, 0.05)).toBeLessThan(0.01);
    expect(smootherstep(0, 1, 0.95)).toBeGreaterThan(0.99);
    expect(smootherstep(0.46, 1.0, 0.46)).toBe(0);
    expect(smootherstep(0.46, 1.0, 1.0)).toBe(1);
  });

  test("damped harmonic spring converges cleanly with bounded dt spike safety", () => {
    let state = { value: PTR_CONFIG.maxPullPx, velocity: -48 };
    let settled = false;

    for (let i = 0; i < 200; i += 1) {
      const step = stepDampedSpring(state, PTR_CONFIG.holdHeightPx, 1 / 60, 190, 25, 0.2);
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

  test("computes 10 modular shard poses matching official HansOnHub paths across orbit and diamond fold", () => {
    expect(PTR_SHARDS.length).toBe(10);
    expect(HANSONHUB_SHARD_PATHS.length).toBe(10);

    const locked = computeShardPose(PTR_SHARDS[0]!, 0, 0, 0, 0);
    expect(locked.svgTransform).toBe("");
    expect(locked.opacity).toBe(1);

    const fractured = computeShardPose(PTR_SHARDS[0]!, 1.0, 0, 0, 0);
    expect(fractured.tx).toBeLessThan(-100);
    expect(fractured.ty).toBeLessThan(-80);
    expect(fractured.svgTransform).toContain("translate(");

    const orbiting = computeShardPose(PTR_SHARDS[2]!, 1.0, 1.0, 1.4, 0);
    expect(orbiting.opacity).toBeGreaterThanOrEqual(0.55);
    expect(orbiting.opacity).toBeLessThanOrEqual(1.0);

    const foldedTL = computeShardPose(PTR_SHARDS[0]!, 0, 0, 0, 1);
    const foldedTR = computeShardPose(PTR_SHARDS[1]!, 0, 0, 0, 1);
    expect(foldedTL.tx).toBeGreaterThan(100);
    expect(foldedTR.tx).toBeLessThan(-100);
    expect(foldedTL.rotDeg).toBeGreaterThan(0);
    expect(foldedTR.rotDeg).toBeLessThan(0);
    expect(foldedTL.scaleX).toBeLessThan(0.75);
  });

  test("orbits shards along a true 3D elliptical perspective path with front/back depthZ and diamond fold", () => {
    const poses = PTR_SHARDS.map((shard) => computeShardPose(shard, 1, 1, 0).svgTransform);
    expect(new Set(poses).size).toBe(10);

    // Every shard completes a smooth 3D elliptical revolution (ry/rx = 0.54) passing
    // both in front of (depthZ > 0, brighter/larger) and behind (depthZ < 0, dimmer/smaller) the globe.
    for (const shard of PTR_SHARDS) {
      let minZ = Infinity;
      let maxZ = -Infinity;
      let frontScale = 0;
      let backScale = 0;
      let frontOpacity = 0;
      let backOpacity = 1;
      for (let step = 0; step <= 32; step++) {
        const spin = (step / 32) * Math.PI * 2;
        const pose = computeShardPose(shard, 1, 1, spin, 0);
        if (pose.depthZ > maxZ) {
          maxZ = pose.depthZ;
          frontScale = pose.scaleX;
          frontOpacity = pose.opacity;
        }
        if (pose.depthZ < minZ) {
          minZ = pose.depthZ;
          backScale = pose.scaleX;
          backOpacity = pose.opacity;
        }
      }
      expect(maxZ).toBeGreaterThan(0.95);
      expect(minZ).toBeLessThan(-0.95);
      expect(frontScale).toBeGreaterThan(backScale + 0.2);
      expect(frontOpacity).toBeGreaterThan(backOpacity + 0.3);
    }

    // Diamond fold cradles the globe symmetrically with depthZ collapsed back to 0.
    const foldTL = computeShardPose(PTR_SHARDS[0]!, 0, 0, 0, 1);
    const foldBR = computeShardPose(PTR_SHARDS[5]!, 0, 0, 0, 1);
    expect(foldTL.depthZ).toBe(0);
    expect(foldBR.depthZ).toBe(0);
    expect(foldTL.tx).toBeCloseTo(-foldBR.tx, 5);
    expect(foldTL.ty).toBeCloseTo(-foldBR.ty, 5);
  });

  test("maintains C2 phase boundary continuity across programmatic entrance, orbit, snap-lock, and diamond fold", () => {
    const enterStart = computeEmblemPose({
      phase: "refreshing",
      stageHeightPx: 1,
      fracture: 0,
      waveTime: 0,
      snapBurstT: 0,
      foldT: 0,
      orbitBlend: 0,
      enterT: 0,
    });
    expect(enterStart.opacity).toBe(0);
    expect(enterStart.diamondFold).toBe(1);

    const enterMid = computeEmblemPose({
      phase: "refreshing",
      stageHeightPx: 76,
      fracture: 0.3,
      waveTime: 0.2,
      snapBurstT: 0,
      foldT: 0,
      orbitBlend: 0.2,
      enterT: 0.5,
    });
    expect(enterMid.opacity).toBe(1);
    expect(enterMid.diamondFold).toBeGreaterThan(0);
    expect(enterMid.diamondFold).toBeLessThan(1);

    // Seamless refreshing -> snap-lock handoff (identical scale & globeScale when orbitBlend is continuous)
    const refreshEnd = computeEmblemPose({
      phase: "refreshing",
      stageHeightPx: PTR_CONFIG.holdHeightPx,
      fracture: 1,
      waveTime: 1.2,
      snapBurstT: 0,
      foldT: 0,
      orbitBlend: 1,
      enterT: 1,
    });
    const snapStart = computeEmblemPose({
      phase: "snap-lock",
      stageHeightPx: PTR_CONFIG.holdHeightPx,
      fracture: 1,
      waveTime: 1.2,
      snapBurstT: 0,
      foldT: 0,
      orbitBlend: 1,
    });
    expect(snapStart.scaleX).toBeCloseTo(refreshEnd.scaleX, 5);
    expect(snapStart.globeScale).toBeCloseTo(refreshEnd.globeScale, 5);

    // Seamless snap-lock -> diamond-fold handoff
    const snapEnd = computeEmblemPose({
      phase: "snap-lock",
      stageHeightPx: PTR_CONFIG.holdHeightPx,
      fracture: 0,
      waveTime: 1.6,
      snapBurstT: 1,
      foldT: 0,
      orbitBlend: 0,
    });
    const foldStart = computeEmblemPose({
      phase: "diamond-fold",
      stageHeightPx: PTR_CONFIG.holdHeightPx,
      fracture: 0,
      waveTime: 1.6,
      snapBurstT: 1,
      foldT: 0,
      orbitBlend: 0,
    });
    expect(foldStart.scaleX).toBeCloseTo(snapEnd.scaleX, 5);
    expect(foldStart.globeScale).toBeCloseTo(snapEnd.globeScale, 5);

    const midDiamond = computeEmblemPose({
      phase: "diamond-fold",
      stageHeightPx: PTR_CONFIG.holdHeightPx,
      fracture: 0,
      waveTime: 1.9,
      snapBurstT: 1,
      foldT: 0.46,
    });
    expect(midDiamond.diamondFold).toBe(1);
    expect(midDiamond.opacity).toBeGreaterThan(0.95);
    expect(midDiamond.scaleY).toBeGreaterThan(midDiamond.scaleX);

    const midCollapse = computeEmblemPose({
      phase: "diamond-fold",
      stageHeightPx: PTR_CONFIG.holdHeightPx * 0.5,
      fracture: 0,
      waveTime: 2.1,
      snapBurstT: 1,
      foldT: 0.74,
    });
    expect(midCollapse.scaleX).toBeLessThan(0.65);
    expect(midCollapse.scaleY).toBeGreaterThan(1.0);

    const endCollapse = computeEmblemPose({
      phase: "diamond-fold",
      stageHeightPx: 2,
      fracture: 0,
      waveTime: 2.3,
      snapBurstT: 1,
      foldT: 0.99,
    });
    expect(endCollapse.scaleX).toBeLessThan(0.05);
    expect(endCollapse.opacity).toBeLessThan(0.05);
  });

  test("preserves the globe at release and holds the folded silhouette before tapering", () => {
    const pose = (phase: Parameters<typeof computeEmblemPose>[0]["phase"], h: number, blend = 0, foldT = 0) =>
      computeEmblemPose({ phase, stageHeightPx: h, fracture: 0.7, waveTime: 3, snapBurstT: 0, foldT, orbitBlend: blend });
    expect(pose("idle", 0).opacity).toBe(0);
    expect(pose("returning", 44)).toEqual(pose("pulling", 44));
    expect(pose("pulling", 88).globeScale).toBe(pose("armed", 88).globeScale);
    for (const blend of [0, 0.38, 1]) {
      expect(pose("armed", 95, blend).globeScale).toBeCloseTo(pose("refreshing", 95, blend).globeScale, 8);
    }
    const diamond = (t: number) => pose("diamond-fold", 152, 0, t);
    expect(diamond(0.46)).toEqual(diamond(0.52));
    expect(diamond(0.52).collapseT).toBe(0);
    expect(diamond(0.521).collapseT).toBeLessThan(0.000001);
    expect(diamond(0.76).collapseT).toBeCloseTo(0.5, 8);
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

describe("PullToRefresh & BrandMark rendering and sculpted token discipline", () => {
  test("renders dual back/front canvases, sculpted bevel shards, and 16-tile translucent-core globe", () => {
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
    expect(html).toContain("<mask");
    expect(html).toContain('mask="url(#hh-tiles-');
    expect(html).toContain('opacity="var(--hh-mark-core-opacity)"');
    expect(html).toContain('data-meridian="left"');
    expect(html).toContain('data-meridian="right"');
    expect(html).not.toContain("translate(9 12)");
    expect(html).not.toContain('stroke-width="14"');
    expect(html).toContain("var(--hh-mark-teal-hi)");
    expect(html).toContain("var(--hh-mark-globe-core)");
    expect((html.match(/class="ptr-shard"/g) ?? []).length).toBe(10);

    const brandHtml = renderToStaticMarkup(createElement(BrandMark, { size: 28 }));
    expect(brandHtml).toContain('viewBox="0 0 1024 1024"');
    expect(brandHtml).toContain("<mask");
    expect(brandHtml).toContain("var(--hh-mark-teal-bevel)");
    expect(brandHtml).toContain("var(--hh-mark-globe-core)");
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

  test("pull-to-refresh.css, PullToRefresh.tsx, and BrandMark.tsx use zero raw hex color literals", () => {
    const cssPath = resolve(import.meta.dir, "../../portal/src/styles/pull-to-refresh.css");
    const css = readFileSync(cssPath, "utf8");
    expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(css).not.toMatch(/\brgba?\s*\(/i);
    expect(css).toContain(".ptr-stage.is-pinned");
    expect(css).toContain(".ptr-stage.is-active .ptr-emblem-wrap");

    const compPath = resolve(import.meta.dir, "../../portal/src/components/PullToRefresh.tsx");
    const src = readFileSync(compPath, "utf8");
    expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(src).toContain('addEventListener("touchcancel", onTouchCancel');
    expect(src).toContain("isInsideScrolledContainer");
    expect(src).toContain("resolveStickyPinTop");
    expect(src).toContain("startProgrammaticRefresh");
    expect(src).toContain("Promise.resolve(maybePromise).then(");

    const brandPath = resolve(import.meta.dir, "../../portal/src/components/BrandMark.tsx");
    const brandSrc = readFileSync(brandPath, "utf8");
    expect(brandSrc).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
  });
});
