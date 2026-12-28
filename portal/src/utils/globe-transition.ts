import type { PortalPage } from "../types";
import { WORLD_LAND } from "./world-land";

// Same orthographic projection and great-circle flight as the marketing site.
export const portalLocations: Record<PortalPage, [number, number]> = {
  workspace: [40, -105],
  account: [51, 0],
  billing: [-23, -46],
  privacy: [-34, 18],
  pair: [36, 140],
  oauth: [1, 104],
};

type Vector = [number, number, number];

const DEPARTURE_MS = 180;
const ARRIVAL_MS = 460;
const LANDING_MS = 220;
const DURATION_MS = ARRIVAL_MS + LANDING_MS;
const FLIGHT_START_MS = 90;
const RADIANS = Math.PI / 180;

function smootherstep(t: number) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * u * (u * (u * 6 - 15) + 10);
}

function sphere(lat: number, lon: number): Vector {
  const r = Math.cos(lat * RADIANS);
  return [r * Math.sin(lon * RADIANS), Math.sin(lat * RADIANS), r * Math.cos(lon * RADIANS)];
}

function dot3(a: Vector, b: Vector) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function normalize3(v: Vector): Vector {
  const len = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
}

function slerp3(a: Vector, b: Vector, t: number): Vector {
  const d = Math.max(-1, Math.min(1, dot3(a, b)));
  const omega = Math.acos(d);
  if (omega < 0.0005) return a;
  const sinO = Math.sin(omega);
  const w0 = Math.sin((1 - t) * omega) / sinO;
  const w1 = Math.sin(t * omega) / sinO;
  return [a[0] * w0 + b[0] * w1, a[1] * w0 + b[1] * w1, a[2] * w0 + b[2] * w1];
}

// Decode the hero's relative SVG coastline rings once so the frame loop stays allocation-light.
const coast = WORLD_LAND.split("Z")
  .filter(Boolean)
  .map((ring) => {
    const values = ring.match(/-?\d+/g)!.map(Number);
    let x = 0;
    let y = 0;
    const points: Vector[] = [];
    for (let i = 0; i < values.length; i += 2) {
      x += values[i]!;
      y += values[i + 1]!;
      points.push(sphere(90 - (y * 180) / 1024, (x * 360) / 2048 - 180));
    }
    points.push(points[0]!);
    return points;
  });

const grid: Vector[][] = [];
for (let lon = -180; lon < 180; lon += 24) {
  grid.push(Array.from({ length: 73 }, (_, i) => sphere(i * 2.5 - 90, lon)));
}
for (let lat = -60; lat <= 60; lat += 30) {
  grid.push(Array.from({ length: 145 }, (_, i) => sphere(lat, i * 2.5)));
}

function globePainter(ctx: CanvasRenderingContext2D, from: PortalPage, to: PortalPage, radius: number) {
  const styles = getComputedStyle(document.documentElement);
  const token = (name: string) => styles.getPropertyValue(name).trim();
  const isLight = document.documentElement.dataset.theme === "light";
  const ink = token("--ink");
  const accent = token("--accent");
  const surface = token("--surface");
  const surfaceAlt = token("--surface-alt") || surface;
  const line = token("--line");
  const specular = token("--specular-rim") || ink;

  const [latA, lonA] = portalLocations[from];
  const [latB, lonB] = portalLocations[to];
  const startVec = sphere(latA, lonA);
  const endVec = sphere(latB, lonB);
  const angularDist = Math.acos(Math.max(-1, Math.min(1, dot3(startVec, endVec))));
  const arcLift = 0.06 + Math.min(0.14, (angularDist / Math.PI) * 0.14);
  const zoomPull = 0.65 + Math.min(0.75, (angularDist / Math.PI) * 0.75);

  const routeSteps = 96;
  const route: Vector[] = Array.from({ length: routeSteps + 1 }, (_, i) => {
    const t = i / routeSteps;
    const pt = slerp3(startVec, endVec, t);
    const lift = 1 + arcLift * Math.sin(Math.PI * t);
    return [pt[0] * lift, pt[1] * lift, pt[2] * lift];
  });

  function circle(x: number, y: number, rad: number) {
    ctx.beginPath();
    ctx.arc(x, y, rad, 0, Math.PI * 2);
  }

  return (ms: number, arrivalMs: number) => {
    const totalMs = arrivalMs + LANDING_MS;
    const flightSpan = Math.max(240, arrivalMs + 120 - FLIGHT_START_MS);
    const flightT = smootherstep((ms - FLIGHT_START_MS) / flightSpan);

    const departPull = 1 - smootherstep(ms / (DEPARTURE_MS + 80));
    const arriveZoom = smootherstep((ms - (arrivalMs - 60)) / (LANDING_MS + 60));
    const r = radius * (1 + (1.2 + zoomPull) * (departPull * departPull + arriveZoom * arriveZoom));

    const camVec = normalize3(slerp3(startVec, endVec, flightT));
    const yaw = Math.atan2(camVec[0], camVec[2]);
    const pitch = Math.asin(Math.max(-1, Math.min(1, camVec[1])));
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const a = Math.cos(pitch);
    const b = Math.sin(pitch);

    function project(pt: Vector): Vector {
      const [x, y, z] = pt;
      const depth = x * s + z * c;
      const zCam = depth * a + y * b;
      return [r * (x * c - z * s), r * (depth * b - y * a), zCam];
    }

    function traceStroke(paths: Vector[][], opacity: number, width: number, startIdx = 0, endIdx = Infinity) {
      if (opacity <= 0.002) return;
      ctx.beginPath();
      for (const path of paths) {
        let visible = false;
        const fromIdx = Math.max(0, Math.floor(startIdx));
        const toIdx = Math.min(path.length - 1, Math.ceil(endIdx));
        for (let i = fromIdx; i <= toIdx; i += 1) {
          const [px, py, zCam] = project(path[i]!);
          const front = zCam > 0;
          if (front) {
            if (visible) ctx.lineTo(px, py);
            else ctx.moveTo(px, py);
          }
          visible = front;
        }
      }
      ctx.globalAlpha = opacity;
      ctx.lineWidth = width;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.stroke();
    }

    function fillContinents(opacity: number) {
      ctx.beginPath();
      for (const ring of coast) {
        let hasFront = false;
        for (let i = 0; i < ring.length; i += 1) {
          const [, , zCam] = project(ring[i]!);
          if (zCam > 0) {
            hasFront = true;
            break;
          }
        }
        if (!hasFront) continue;
        for (let i = 0; i < ring.length; i += 1) {
          const [rawX, rawY, zCam] = project(ring[i]!);
          let px = rawX;
          let py = rawY;
          if (zCam <= 0) {
            const len = Math.hypot(px, py) || 1;
            px = (px / len) * (r + 1.5);
            py = (py / len) * (r + 1.5);
          }
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
      }
      ctx.fillStyle = ink;
      ctx.globalAlpha = opacity;
      ctx.fill("evenodd");
    }

    ctx.save();
    ctx.clearRect(-ctx.canvas.width, -ctx.canvas.height, ctx.canvas.width * 2, ctx.canvas.height * 2);

    const rollDeg = -8 + 5 * Math.sin(Math.PI * flightT);
    ctx.rotate(rollDeg * RADIANS);

    ctx.save();
    circle(0, 0, r);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.6;
    ctx.shadowColor = accent;
    ctx.shadowBlur = isLight ? 14 : 26;
    ctx.globalAlpha = isLight ? 0.16 : 0.24;
    ctx.stroke();
    ctx.restore();

    const shade = ctx.createRadialGradient(-r * 0.28, -r * 0.32, r * 0.12, 0, 0, r);
    shade.addColorStop(0, surfaceAlt);
    shade.addColorStop(0.68, surface);
    shade.addColorStop(0.95, line);
    shade.addColorStop(1, surface);
    circle(0, 0, r);
    ctx.fillStyle = shade;
    ctx.globalAlpha = 1;
    ctx.fill();

    ctx.save();
    circle(0, 0, r);
    ctx.clip();

    ctx.strokeStyle = ink;
    traceStroke(grid, isLight ? 0.065 : 0.08, 0.65);
    fillContinents(isLight ? 0.08 : 0.095);
    ctx.strokeStyle = ink;
    traceStroke(coast, isLight ? 0.34 : 0.44, 0.95);

    const sheen = ctx.createRadialGradient(-r * 0.34, -r * 0.36, 0, -r * 0.34, -r * 0.36, r * 0.72);
    sheen.addColorStop(0, specular);
    sheen.addColorStop(1, surface);
    ctx.globalAlpha = isLight ? 0.12 : 0.08;
    ctx.fillStyle = sheen;
    circle(0, 0, r);
    ctx.fill();
    ctx.restore();

    circle(0, 0, r);
    ctx.strokeStyle = ink;
    ctx.lineWidth = 1;
    ctx.globalAlpha = isLight ? 0.22 : 0.28;
    ctx.stroke();

    const routePresence = Math.sin(Math.PI * Math.min(1, ms / totalMs));
    ctx.strokeStyle = accent;
    traceStroke([route], (isLight ? 0.18 : 0.22) * routePresence, 1.0);

    const cometHead = smootherstep((ms - (FLIGHT_START_MS - 30)) / (arrivalMs - FLIGHT_START_MS + 80));
    const cometTail = smootherstep((ms - (FLIGHT_START_MS + 100)) / (totalMs - FLIGHT_START_MS - 80));
    const headIdx = cometHead * routeSteps;
    const tailIdx = Math.min(headIdx, cometTail * routeSteps);
    if (headIdx - tailIdx > 0.2) {
      ctx.save();
      ctx.strokeStyle = accent;
      ctx.shadowColor = accent;
      ctx.shadowBlur = isLight ? 6 : 12;
      traceStroke([route], isLight ? 0.85 : 0.95, 2.0, tailIdx, headIdx);
      ctx.restore();
    }

    if (cometHead > 0.02 && cometHead < 0.995) {
      const idxF = cometHead * routeSteps;
      const i0 = Math.min(routeSteps - 1, Math.floor(idxF));
      const frac = idxF - i0;
      const p0 = route[i0]!;
      const p1 = route[i0 + 1]!;
      const headPt: Vector = [
        p0[0] + (p1[0] - p0[0]) * frac,
        p0[1] + (p1[1] - p0[1]) * frac,
        p0[2] + (p1[2] - p0[2]) * frac,
      ];
      const [hx, hy, hz] = project(headPt);
      if (hz > -0.05) {
        const cometVis = smootherstep((hz + 0.05) / 0.2) * Math.sin(Math.PI * cometHead);
        ctx.fillStyle = accent;
        ctx.globalAlpha = cometVis * (isLight ? 0.18 : 0.24);
        circle(hx, hy, 11);
        ctx.fill();
        ctx.globalAlpha = cometVis * (isLight ? 0.42 : 0.55);
        circle(hx, hy, 5.5);
        ctx.fill();
        ctx.fillStyle = ink;
        ctx.globalAlpha = cometVis * 0.95;
        circle(hx, hy, 2.3);
        ctx.fill();
      }
    }

    for (const index of [0, routeSteps]) {
      const [px, py, zCam] = project(route[index]!);
      const front = smootherstep(zCam / 0.16);
      if (!front) continue;
      const isDest = index === routeSteps;
      const focus = isDest ? flightT : 1 - flightT;

      ctx.strokeStyle = accent;
      ctx.fillStyle = accent;
      ctx.lineWidth = 1.3;
      ctx.globalAlpha = front * (0.24 + 0.54 * focus);
      circle(px, py, 6 + 7 * focus);
      ctx.stroke();

      if (isDest && cometHead > 0.78) {
        const rippleT = smootherstep((cometHead - 0.78) / 0.22);
        ctx.globalAlpha = front * (1 - rippleT) * 0.65;
        ctx.lineWidth = 1.2;
        circle(px, py, 7 + rippleT * 22);
        ctx.stroke();
      }

      ctx.globalAlpha = front * (0.55 + 0.45 * focus);
      circle(px, py, 3.2);
      ctx.fill();
    }

    ctx.restore();
  };
}

/** The caller owns cancellation. Only a completed departure may commit its route. */
export function transitionPage(
  root: HTMLElement | null,
  from: PortalPage,
  to: PortalPage,
  signal: AbortSignal,
  commit: () => void,
) {
  if (signal.aborted || from === to) return;
  if (!root?.animate || document.hidden || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
    commit();
    return;
  }

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx || !canvas.animate) {
    commit();
    return;
  }
  const { innerWidth: width, innerHeight: height } = window;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  canvas.className = "route-globe";
  canvas.setAttribute("aria-hidden", "true");
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(dpr, dpr);
  const radius = Math.min(width, height) * (width <= 640 ? 0.39 : width <= 1024 ? 0.36 : 0.38);
  const paint = globePainter(ctx, from, to, radius);
  const origin = performance.now();
  const flight = canvas.animate([
    { opacity: 0 },
    { opacity: 1, offset: DEPARTURE_MS / DURATION_MS },
    { opacity: 1, offset: ARRIVAL_MS / DURATION_MS },
    { opacity: 0 },
  ], { duration: DURATION_MS, fill: "both", easing: "cubic-bezier(0.33, 0, 0.67, 1)" });
  const retreat = { opacity: 0, transform: "translateY(12px) scale(0.985)" };
  const rest = { opacity: 1, transform: "none" };
  const page = root.animate([
    rest,
    { ...retreat, offset: DEPARTURE_MS / DURATION_MS },
    { ...retreat, offset: ARRIVAL_MS / DURATION_MS, easing: "ease-out" },
    rest,
  ], { duration: DURATION_MS, fill: "both" });
  document.body.append(canvas);
  let frame = 0;
  let swapped = false;

  function cleanup() {
    cancelAnimationFrame(frame);
    window.clearTimeout(deadline);
    signal.removeEventListener("abort", cleanup);
    document.removeEventListener("visibilitychange", finish);
    page.cancel();
    flight.cancel();
    canvas.remove();
  }

  function finish() {
    cleanup();
    if (!swapped && !signal.aborted) commit();
  }

  function draw(now: number) {
    const elapsed = now - origin;
    if (elapsed >= DURATION_MS || document.hidden) return finish();
    if (!swapped && elapsed >= DEPARTURE_MS) {
      swapped = true;
      commit();
    }
    if (signal.aborted) return;
    paint(elapsed, ARRIVAL_MS);
    frame = requestAnimationFrame(draw);
  }

  const deadline = window.setTimeout(finish, DURATION_MS + 100);
  document.addEventListener("visibilitychange", finish);
  signal.addEventListener("abort", cleanup, { once: true });
  frame = requestAnimationFrame(draw);
}
