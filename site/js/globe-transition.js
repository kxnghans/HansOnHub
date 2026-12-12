import { WORLD_LAND } from "./world-land.js";

const locations = {
  home: [40, -105], how: [36, 140], docs: [51, 0], recipes: [-23, -46],
  security: [64, -22], pricing: [-34, 18], roadmap: [1, 104], releases: [-37, 175],
  signin: [19, 73], console: [38, -122], oauth: [60, 25],
};

const departure = 190;
const arrival = 430;
const duration = 620;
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
    const t = smooth((ms - departure) / (arrival - departure));
    const r = radius * (1 + 3 * (1 - smooth(ms / departure) + smooth((ms - arrival) / (duration - arrival))));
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
    // Roll around the projected pin so both zooms stay centered on their destinations.
    ctx.rotate((-12 + 6 * Math.sin(Math.PI * t)) * radians);
    const shade = ctx.createRadialGradient(-r * 0.24, -r * 0.3, r * 0.16, 0, 0, r);
    shade.addColorStop(0, surface);
    shade.addColorStop(0.76, surface);
    shade.addColorStop(0.98, line);
    shade.addColorStop(1, surface);
    circle(0, 0, r);
    ctx.fillStyle = shade;
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.globalAlpha = 0.35;
    ctx.stroke();
    trace(grid, 0.13, 0.7);
    trace(coast, 0.76, 1.05);
    ctx.strokeStyle = ctx.fillStyle = ctx.shadowColor = accent;
    ctx.shadowBlur = 7;
    trace([route], 0.92, 1.6, 80 * smooth((ms - 130) / 285));

    for (const index of [0, 80]) {
      const [x, y, z] = route[index];
      const depth = x * s + z * c;
      const front = smooth((depth * a + y * b) / 0.15);
      if (!front) continue;
      const px = r * (x * c - z * s);
      const py = r * (depth * b - y * a);
      const focus = index === 0 ? 1 - t : t;
      ctx.globalAlpha = front * (0.32 + 0.48 * focus);
      circle(px, py, 8 + 9 * focus);
      ctx.stroke();
      ctx.globalAlpha = front;
      circle(px, py, 3.5);
      ctx.fill();
    }
    ctx.restore();
  };
}

// Clip tall documents to the visible page before tilting. Each route has its own scroll offset.
function tiltPage(root, entering, width, height) {
  const rect = root.getBoundingClientRect();
  const mobile = width <= 640;
  const tablet = width <= 1024;
  const perspective = mobile ? 850 : tablet ? 1050 : 1200;
  const tilt = mobile ? 16 : tablet ? 20 : 22;
  const origin = `50% ${height / 2 - rect.top}px`;
  const top = Math.max(0, -rect.top);
  const bottom = Math.max(0, rect.bottom - height);
  const frame = (x, y, scale, opacity, radius) => ({
    transform: `perspective(${perspective}px) rotateX(${x}deg) rotateY(${y}deg) scale(${scale})`,
    transformOrigin: origin,
    clipPath: `inset(${top}px 0 ${bottom}px round ${radius}px)`,
    opacity,
    zIndex: 2,
  });
  const flat = frame(0, 0, 1, 1, 0);
  return root.animate(entering
    ? [frame(-tilt * 16 / 22, 3, 0.46, 0, 36), frame(-tilt * 0.42, 2, 0.72, 0.86, 24), flat]
    : [flat, frame(tilt * 0.65, -3, 0.68, 0.86, 24), frame(tilt, -4, 0.38, 0, 36)], {
    duration: entering ? duration - arrival : departure,
    easing: entering ? "cubic-bezier(.2,.65,.35,1)" : "cubic-bezier(.5,0,.75,.55)",
    fill: "both",
  });
}

export function transitionGlobe(root, from, to, signal, started) {
  if (signal.aborted || performance.now() - started >= departure ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
      !Object.hasOwn(locations, from) || !Object.hasOwn(locations, to)) return Promise.resolve();
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return Promise.resolve();
  const { innerWidth: width, innerHeight: height } = window;
  const dpr = Math.min(window.devicePixelRatio, 1.5);
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  canvas.className = "route-globe";
  canvas.style.zIndex = "1";
  canvas.setAttribute("aria-hidden", "true");
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.scale(dpr, dpr);
  const radius = Math.min(width, height) * (width <= 640 ? 0.46 : width <= 1024 ? 0.42 : 0.44);
  const paint = globePainter(ctx, from, to, radius);
  document.body.append(canvas);

  const flight = canvas.animate([
    { opacity: 0 }, { opacity: 1, offset: departure / duration },
    { opacity: 1, offset: arrival / duration }, { opacity: 0 },
  ], { duration, fill: "both" });
  let page = tiltPage(root, false, width, height);
  // The document timeline and performance.now() share an origin. Avoid a one-frame
  // startup delay between the compositor animations and the canvas camera.
  flight.startTime = page.startTime = started;

  return new Promise((resolve) => {
    let frame;
    let swapped = false;
    let entering = false;
    function finish() {
      cancelAnimationFrame(frame);
      window.clearTimeout(deadline);
      signal.removeEventListener("abort", finish);
      // Canceling removes all WAAPI overrides, including the fixed-position containing block.
      page.cancel();
      flight.cancel();
      canvas.remove();
      resolve();
    }
    function draw() {
      const ms = performance.now() - started;
      if (ms >= duration) return finish();
      if (!swapped && ms >= departure) {
        swapped = true;
        page.cancel();
        page = root.animate([{ opacity: 0 }, { opacity: 0 }], { duration, fill: "both" });
        resolve();
      } else if (swapped && !entering && ms >= arrival) {
        entering = true;
        page.cancel();
        page = tiltPage(root, true, width, height);
        page.startTime = started + arrival;
      }
      paint(ms);
      frame = requestAnimationFrame(draw);
    }
    const deadline = window.setTimeout(finish, started + duration - performance.now());
    signal.addEventListener("abort", finish, { once: true });
    draw();
  });
}
