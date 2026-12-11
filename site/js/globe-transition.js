import { WORLD_LAND } from "./world-land.js";

const locations = {
  home: [40, -105], how: [36, 140], docs: [51, 0], recipes: [-23, -46],
  security: [64, -22], pricing: [-34, 18], roadmap: [1, 104], releases: [-37, 175],
  signin: [19, 73], console: [38, -122], oauth: [60, 25],
};

const radians = Math.PI / 180;
const smooth = (t) => {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
};

function sphere(lat, lon) {
  const r = Math.cos(lat * radians);
  return [r * Math.sin(lon * radians), Math.sin(lat * radians), r * Math.cos(lon * radians)];
}

// Decode the hero's relative SVG rings once, keeping trigonometry out of the frame loop.
const coast = WORLD_LAND.split("Z").filter(Boolean).map((ring) => {
  const values = ring.match(/-?\d+/g).map(Number);
  let x = 0;
  let y = 0;
  const points = [];
  for (let i = 0; i < values.length; i += 2) {
    x += values[i];
    y += values[i + 1];
    points.push(sphere(90 - y * 180 / 1024, x * 360 / 2048 - 180));
  }
  points.push(points[0]);
  return points;
});

const grid = [];
for (let lon = -180; lon < 180; lon += 20) {
  grid.push(Array.from({ length: 91 }, (_, i) => sphere(i * 2 - 90, lon)));
}
for (let lat = -80; lat <= 80; lat += 20) {
  grid.push(Array.from({ length: 181 }, (_, i) => sphere(lat, i * 2)));
}

function globePainter(ctx, from, to, radius) {
  const styles = getComputedStyle(document.documentElement);
  const token = (name) => styles.getPropertyValue(name).trim();
  const ink = token("--ink");
  const accent = token("--accent");
  const surface = token("--surface");
  const line = token("--line");
  const [lat, lon] = locations[from];
  const [endLat, endLon] = locations[to];
  const delta = ((endLon - lon + 540) % 360) - 180;
  const route = Array.from({ length: 81 }, (_, i) => {
    const t = i / 80;
    const lift = 1 + 0.12 * Math.sin(Math.PI * t);
    return sphere(lat + (endLat - lat) * t, lon + delta * t).map((v) => v * lift);
  });

  function circle(x, y, r) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
  }

  return (ms) => {
    const t = smooth((ms - 140) / 220);
    const r = radius * (1 + 1.8 * (1 - smooth(ms / 140)) + 3 * smooth((ms - 360) / 160));
    const yaw = (lon + delta * t) * radians;
    const pitch = (lat + (endLat - lat) * t) * radians;
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const a = Math.cos(pitch), b = Math.sin(pitch);

    // Break paths on the far hemisphere to avoid chords across the visible disk.
    function trace(paths, opacity, width, limit = Infinity) {
      ctx.beginPath();
      for (const path of paths) {
        let visible = false;
        for (let i = 0; i < path.length && i <= limit; i++) {
          const [x, y, z] = path[i];
          const depth = x * s + z * c;
          const front = depth * a + y * b > 0;
          if (front) {
            const px = r * (x * c - z * s);
            const py = r * (depth * b - y * a);
            if (visible) ctx.lineTo(px, py);
            else ctx.moveTo(px, py);
          }
          visible = front;
        }
      }
      ctx.globalAlpha = opacity;
      ctx.lineWidth = width;
      ctx.stroke();
    }

    ctx.save();
    ctx.clearRect(-ctx.canvas.width, -ctx.canvas.height, ctx.canvas.width * 2, ctx.canvas.height * 2);
    const shade = ctx.createRadialGradient(0, 0, r * 0.65, 0, 0, r);
    shade.addColorStop(0, surface);
    shade.addColorStop(1, line);
    circle(0, 0, r);
    ctx.fillStyle = shade;
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.35;
    ctx.stroke();
    trace(grid, 0.13, 0.7);
    trace(coast, 0.67, 1);
    trace([route], 0.95, 1.4, 80 * smooth((ms - 115) / 210));

    const [x, y, z] = route[80];
    const depth = x * s + z * c;
    if (depth * a + y * b > 0) {
      ctx.translate(r * (x * c - z * s), r * (depth * b - y * a));
      ctx.strokeStyle = ctx.fillStyle = ctx.shadowColor = accent;
      ctx.shadowBlur = 12;
      ctx.globalAlpha = 0.7;
      circle(0, 0, 10 + 16 * (1 - t));
      ctx.stroke();
      ctx.globalAlpha = 1;
      circle(0, 0, 3.5);
      ctx.fill();
    }
    ctx.restore();
  };
}

export function transitionGlobe(root, from, to, signal, started) {
  // A cold module load consumes part of the flight budget. Skip a missed departure.
  if (performance.now() - started >= 140) return Promise.resolve();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx || signal.aborted) return Promise.resolve();
  const dpr = Math.min(window.devicePixelRatio, 1.5);
  canvas.width = window.innerWidth * dpr;
  canvas.height = window.innerHeight * dpr;
  canvas.className = "route-globe";
  canvas.setAttribute("aria-hidden", "true");
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(dpr, dpr);
  const paint = globePainter(ctx, from, to, Math.min(window.innerWidth, window.innerHeight) * 0.41);
  document.body.append(canvas);

  // Swap the DOM under the opaque globe. Both animations share the same clock.
  const flight = canvas.animate([
    { opacity: 0 }, { opacity: 1, offset: 140 / 520 },
    { opacity: 1, offset: 360 / 520 }, { opacity: 0 },
  ], 520);
  const page = root.animate([
    { transform: "scale(1)", opacity: 1 },
    { transform: "scale(.92)", opacity: 0.45, offset: 140 / 520 },
    { transform: "scale(1.05)", opacity: 0.5, offset: 360 / 520 },
    { transform: "scale(1)", opacity: 1 },
  ], 520);
  flight.currentTime = page.currentTime = performance.now() - started;
  let frame;
  function draw() {
    paint(performance.now() - started);
    frame = requestAnimationFrame(draw);
  }
  draw();

  return new Promise((resolve) => {
    const swap = window.setTimeout(resolve, started + 140 - performance.now());
    function finish() {
      window.clearTimeout(swap);
      window.clearTimeout(deadline);
      cancelAnimationFrame(frame);
      signal.removeEventListener("abort", finish);
      flight.cancel();
      page.cancel();
      canvas.remove();
      resolve();
    }
    const deadline = window.setTimeout(finish, started + 520 - performance.now());
    signal.addEventListener("abort", finish);
  });
}
