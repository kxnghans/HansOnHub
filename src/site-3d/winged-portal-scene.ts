/*
 * Sculpted Three.js Hero Scene for HansOnHub:
 *   - Extruded 3D HansOnHub Winged-H emblem framing a live rotating Globe Portal (127.0.0.1)
 *   - Curved, ribbed architectural sanctuary dome behind the portal (replacing plain cubes)
 *   - 3 beveled translucent 3D glass browser panes hovering in depth inside the sanctuary
 *   - Custom GLSL Fresnel portal shader + soft bokeh particle streams (allow / hold / deflect)
 *   - Frame-rate-independent critically damped spring for ScrollCraft scroll choreography + drag-to-orbit
 *
 * Bundled locally via `bun run build:site-3d` into `site/js/vendor/vault-3d.js` for strict 'self' CSP.
 */

import {
  AdditiveBlending,
  AmbientLight,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NormalBlending,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Points,
  Raycaster,
  SRGBColorSpace,
  Scene,
  ShaderMaterial,
  Shape,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";

export type SessionKey = "read" | "approve" | "block";
export type ApproveDecision = "pending" | "approved" | "denied";

export interface ProjectedAnchor {
  x: number;
  y: number;
  scale: number;
}

export interface ProjectedFrame {
  agents: Record<SessionKey, ProjectedAnchor>;
  sessions: Record<SessionKey, ProjectedAnchor>;
  gate: ProjectedAnchor;
  gateTop: ProjectedAnchor;
}

export interface PortalSceneOptions {
  container: HTMLElement;
  onProject?: (frame: ProjectedFrame) => void;
  onInteract?: () => void;
  onSelectSession?: (key: SessionKey) => void;
}

export interface PortalSceneController {
  setState: (activeKey: SessionKey, decision: ApproveDecision) => void;
  setScrollProgress: (progress: number) => void;
  setTheme: (isLight: boolean) => void;
  triggerApproveBurst: () => void;
  resize: () => void;
  destroy: () => void;
}

interface PaletteHex {
  isLight: boolean;
  accent: Color;
  accentDeep: Color;
  warm: Color;
  danger: Color;
  obsidian: Color;
  glass: Color;
}

// 3D anchor coordinates: left outside (agents), center (Winged-H Globe Portal), right inside (browser panes).
const GATE_POS = new Vector3(-0.32, 0.0, 0.0);

const GATE_LABEL_ANCHOR = new Vector3(GATE_POS.x, GATE_POS.y - 0.86, GATE_POS.z);
const GATE_TOP_ANCHOR = new Vector3(GATE_POS.x, GATE_POS.y + 0.92, GATE_POS.z);

const AGENT_ANCHORS: Record<SessionKey, Vector3> = {
  read: new Vector3(-2.32, 0.92, 0.34),
  approve: new Vector3(-2.46, 0.0, 0.48),
  block: new Vector3(-2.26, -0.92, 0.28),
};

// Sanctuary sphere geometry centered cleanly behind the Winged-H Globe Portal.
const SPHERE_CENTER = new Vector3(1.52, 0.0, 0.0);
const SPHERE_RADIUS = 1.48;

const PANE_ANCHORS: Record<SessionKey, Vector3> = {
  read: new Vector3(1.46, 0.82, 0.14),
  approve: new Vector3(1.58, 0.0, -0.04),
  block: new Vector3(1.46, -0.82, 0.12),
};

interface BrowserCardSpec {
  emoji: string;
  domain: string;
}

const BROWSER_CARD_SPECS: Record<SessionKey, BrowserCardSpec> = {
  read: { emoji: "🌐", domain: "example.com" },
  approve: { emoji: "💳", domain: "wallet.com" },
  block: { emoji: "✉️", domain: "mail.com" },
};

// Rig-local silhouette hull covering outside agent halos, Winged-H gate, and the full R=1.48 sphere
// in all 3 axes + octants so the frustum solver guarantees zero edge clipping at rest and during orbit.
const RIG_HULL_POINTS: readonly Vector3[] = [
  new Vector3(-2.79, 0.0, 0.48),
  new Vector3(-2.65, 1.02, 0.34),
  new Vector3(-2.6, -1.02, 0.28),
  new Vector3(-2.6, 0.0, -0.35),
  new Vector3(-0.32, -1.16, 0.0),
  new Vector3(1.52, 1.56, 0.0),
  new Vector3(1.52, -1.56, 0.0),
  new Vector3(1.52, 0.0, 1.54),
  new Vector3(1.52, 0.0, -1.54),
  new Vector3(3.06, 0.0, 0.0),
  new Vector3(2.61, 1.09, 0.0),
  new Vector3(2.61, -1.09, 0.0),
  new Vector3(1.52, 1.09, 1.09),
  new Vector3(1.52, -1.09, 1.09),
  new Vector3(1.52, 1.09, -1.09),
  new Vector3(1.52, -1.09, -1.09),
  new Vector3(2.41, 0.89, 0.89),
  new Vector3(2.41, -0.89, 0.89),
  new Vector3(2.41, 0.89, -0.89),
  new Vector3(2.41, -0.89, -0.89),
];

// Exact Winged-H arm polygons from HansOnHub's 64x64 brand emblem, mapped to centered 3D units.
const WINGED_H_ACCENT_POLYGONS: readonly (readonly [number, number][])[] = [
  // Upper-left wing
  [
    [4, 6.8],
    [12.2, 6.8],
    [20.1, 12.4],
    [20.1, 27.2],
    [15.6, 23.6],
    [15.6, 15],
  ],
  // Lower-left wing
  [
    [15.6, 33.2],
    [22.68, 33.2],
    [24.17, 37.2],
    [20.1, 37.2],
    [20.1, 51.6],
    [12.2, 57.2],
    [4, 57.2],
    [15.6, 49],
  ],
  // Upper-right wing
  [
    [48.4, 30.8],
    [41.32, 30.8],
    [39.83, 26.8],
    [43.9, 26.8],
    [43.9, 12.4],
    [51.8, 6.8],
    [60, 6.8],
    [48.4, 15],
  ],
  // Lower-right wing
  [
    [60, 57.2],
    [51.8, 57.2],
    [43.9, 51.6],
    [43.9, 36.8],
    [48.4, 40.4],
    [48.4, 49],
  ],
];

const WINGED_H_CONTRAST_POLYGONS: readonly (readonly [number, number][])[] = [
  // Upper-left rail & wedge
  [
    [10.35, 13.4],
    [13.8, 15.85],
    [13.8, 30.8],
    [10.35, 27.35],
  ],
  [
    [15.6, 23.2],
    [20.1, 26.8],
    [24.17, 26.8],
    [22.68, 30.8],
    [15.6, 30.8],
  ],
  // Lower-right rail & wedge
  [
    [53.65, 50.6],
    [50.2, 48.15],
    [50.2, 33.2],
    [53.65, 36.65],
  ],
  [
    [48.4, 40.8],
    [43.9, 37.2],
    [39.83, 37.2],
    [41.32, 33.2],
    [48.4, 33.2],
  ],
];

function seeded(i: number): number {
  const s = Math.sin(i * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function shapeFromSvgPolygon(points: readonly [number, number][], scale = 0.032): Shape {
  const shape = new Shape();
  points.forEach(([sx, sy], idx) => {
    const x = (sx - 32) * scale;
    const y = -(sy - 32) * scale;
    if (idx === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  });
  shape.closePath();
  return shape;
}

function roundedRectShape(width: number, height: number, radius: number): Shape {
  const s = new Shape();
  const hw = width * 0.5;
  const hh = height * 0.5;
  const r = Math.min(radius, hw, hh);
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

function readThemePalette(isLight: boolean): PaletteHex {
  const styles = getComputedStyle(document.documentElement);
  const pick = (prop: string, fallback: string) => {
    const raw = styles.getPropertyValue(prop).trim();
    try {
      return new Color(raw || fallback);
    } catch {
      return new Color(fallback);
    }
  };
  return {
    isLight,
    accent: pick("--accent", isLight ? "#0d9488" : "#7be8cc"),
    accentDeep: new Color(isLight ? "#0f766e" : "#1ea889"),
    warm: pick("--warm", isLight ? "#d97706" : "#f2b974"),
    danger: pick("--danger", isLight ? "#e11d48" : "#ff7c7c"),
    obsidian: new Color(isLight ? "#102027" : "#121a1e"),
    glass: new Color(isLight ? "#f4f9fb" : "#162428"),
  };
}

function colorToRgba(color: Color, alpha: number): string {
  const hex = color.getHex();
  const r = (hex >> 16) & 255;
  const g = (hex >> 8) & 255;
  const b = hex & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawReadCardBody(
  ctx: CanvasRenderingContext2D,
  toneColor: Color,
  isLight: boolean
): void {
  const panelFill = isLight ? "rgba(255, 255, 255, 0.72)" : "rgba(255, 255, 255, 0.055)";
  const panelStroke = isLight ? "rgba(11, 24, 30, 0.11)" : "rgba(255, 255, 255, 0.12)";
  const barStrong = isLight ? "rgba(11, 24, 30, 0.22)" : "rgba(232, 246, 244, 0.26)";
  const barSoft = isLight ? "rgba(11, 24, 30, 0.11)" : "rgba(232, 246, 244, 0.13)";

  // Left panel: luminous sea-glass sparkline chart card.
  const lx = 18;
  const ly = 84;
  const lw = 242;
  const lh = 162;
  traceRoundedRect(ctx, lx, ly, lw, lh, 15);
  ctx.fillStyle = panelFill;
  ctx.fill();
  ctx.strokeStyle = panelStroke;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Mini panel header bar + live upward trend pill.
  traceRoundedRect(ctx, lx + 16, ly + 18, 76, 9, 4.5);
  ctx.fillStyle = barStrong;
  ctx.fill();
  traceRoundedRect(ctx, lx + 16, ly + 33, 46, 6.5, 3.25);
  ctx.fillStyle = barSoft;
  ctx.fill();

  traceRoundedRect(ctx, lx + lw - 62, ly + 15, 46, 20, 10);
  ctx.fillStyle = colorToRgba(toneColor, isLight ? 0.16 : 0.22);
  ctx.fill();
  ctx.strokeStyle = colorToRgba(toneColor, isLight ? 0.45 : 0.55);
  ctx.lineWidth = 1.25;
  ctx.stroke();
  ctx.fillStyle = colorToRgba(toneColor, 1);
  ctx.beginPath();
  ctx.arc(lx + lw - 49, ly + 25, 3.5, 0, Math.PI * 2);
  ctx.fill();
  traceRoundedRect(ctx, lx + lw - 41, ly + 22.5, 17, 5, 2.5);
  ctx.fillStyle = colorToRgba(toneColor, isLight ? 0.85 : 0.92);
  ctx.fill();

  // Subtle horizontal guide lines inside sparkline area.
  ctx.strokeStyle = isLight ? "rgba(11, 24, 30, 0.06)" : "rgba(255, 255, 255, 0.07)";
  ctx.lineWidth = 1;
  for (const gy of [ly + 82, ly + 116]) {
    ctx.beginPath();
    ctx.moveTo(lx + 16, gy);
    ctx.lineTo(lx + lw - 16, gy);
    ctx.stroke();
  }

  // Smooth rising sparkline curve + luminous area gradient underneath.
  const pts: readonly [number, number][] = [
    [lx + 18, ly + 132],
    [lx + 58, ly + 118],
    [lx + 96, ly + 124],
    [lx + 138, ly + 90],
    [lx + 180, ly + 98],
    [lx + 222, ly + 62],
  ];

  const traceSparkline = () => {
    const first = pts[0]!;
    ctx.moveTo(first[0], first[1]);
    for (let i = 1; i < pts.length; i += 1) {
      const prev = pts[i - 1]!;
      const curr = pts[i]!;
      const midX = (prev[0] + curr[0]) * 0.5;
      ctx.bezierCurveTo(midX, prev[1], midX, curr[1], curr[0], curr[1]);
    }
  };

  ctx.save();
  ctx.beginPath();
  traceSparkline();
  const lastPt = pts[pts.length - 1]!;
  const firstPt = pts[0]!;
  ctx.lineTo(lastPt[0], ly + lh - 12);
  ctx.lineTo(firstPt[0], ly + lh - 12);
  ctx.closePath();
  const areaGrad = ctx.createLinearGradient(0, ly + 56, 0, ly + lh - 12);
  areaGrad.addColorStop(0, colorToRgba(toneColor, isLight ? 0.3 : 0.36));
  areaGrad.addColorStop(1, colorToRgba(toneColor, 0.01));
  ctx.fillStyle = areaGrad;
  ctx.fill();
  ctx.restore();

  ctx.save();
  ctx.beginPath();
  traceSparkline();
  ctx.strokeStyle = colorToRgba(toneColor, 1);
  ctx.lineWidth = 3.5;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.shadowColor = colorToRgba(toneColor, isLight ? 0.35 : 0.72);
  ctx.shadowBlur = 10;
  ctx.stroke();
  ctx.restore();

  // Glowing endpoint node on the sparkline peak.
  ctx.fillStyle = colorToRgba(toneColor, isLight ? 0.26 : 0.34);
  ctx.beginPath();
  ctx.arc(lastPt[0], lastPt[1], 10, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = isLight ? colorToRgba(toneColor, 1) : "#effffb";
  ctx.beginPath();
  ctx.arc(lastPt[0], lastPt[1], 4.5, 0, Math.PI * 2);
  ctx.fill();

  // Right column: 2 tidy floating row cards with tiny status pills.
  const rx = 272;
  const rw = 222;
  const rowH = 75;
  const rows: readonly { y: number; bar1: number; bar2: number; pillW: number }[] = [
    { y: 84, bar1: 88, bar2: 58, pillW: 44 },
    { y: 171, bar1: 76, bar2: 66, pillW: 44 },
  ];

  for (const row of rows) {
    traceRoundedRect(ctx, rx, row.y, rw, rowH, 14);
    ctx.fillStyle = panelFill;
    ctx.fill();
    ctx.strokeStyle = panelStroke;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Left circular sea-glass icon dot.
    const iconX = rx + 26;
    const iconY = row.y + rowH * 0.5;
    ctx.fillStyle = colorToRgba(toneColor, isLight ? 0.16 : 0.22);
    ctx.beginPath();
    ctx.arc(iconX, iconY, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = colorToRgba(toneColor, 1);
    ctx.beginPath();
    ctx.arc(iconX, iconY, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Two crisp row bars.
    traceRoundedRect(ctx, rx + 50, row.y + 23, row.bar1, 10, 5);
    ctx.fillStyle = barStrong;
    ctx.fill();
    traceRoundedRect(ctx, rx + 50, row.y + 41, row.bar2, 7.5, 3.75);
    ctx.fillStyle = barSoft;
    ctx.fill();

    // Tiny luminous status pill on right.
    const px = rx + rw - row.pillW - 14;
    const py = row.y + (rowH - 22) * 0.5;
    traceRoundedRect(ctx, px, py, row.pillW, 22, 11);
    ctx.fillStyle = colorToRgba(toneColor, isLight ? 0.18 : 0.24);
    ctx.fill();
    ctx.strokeStyle = colorToRgba(toneColor, isLight ? 0.48 : 0.58);
    ctx.lineWidth = 1.25;
    ctx.stroke();
    traceRoundedRect(ctx, px + 11, py + 8.5, row.pillW - 22, 5, 2.5);
    ctx.fillStyle = colorToRgba(toneColor, 1);
    ctx.fill();
  }
}

function drawWalletCardBody(
  ctx: CanvasRenderingContext2D,
  toneColor: Color,
  isLight: boolean,
  decision: ApproveDecision
): void {
  const panelFill = isLight ? "rgba(255, 255, 255, 0.72)" : "rgba(255, 255, 255, 0.055)";
  const panelStroke = isLight ? "rgba(11, 24, 30, 0.11)" : "rgba(255, 255, 255, 0.12)";
  const barStrong = isLight ? "rgba(11, 24, 30, 0.22)" : "rgba(232, 246, 244, 0.28)";
  const barSoft = isLight ? "rgba(11, 24, 30, 0.11)" : "rgba(232, 246, 244, 0.14)";

  // Left panel: sleek miniature payment card with metallic EMV chip block.
  const cx = 18;
  const cy = 84;
  const cw = 256;
  const ch = 162;

  ctx.save();
  traceRoundedRect(ctx, cx, cy, cw, ch, 16);
  ctx.clip();

  const cardGrad = ctx.createLinearGradient(cx, cy, cx + cw, cy + ch);
  if (isLight) {
    cardGrad.addColorStop(0, colorToRgba(toneColor, 0.22));
    cardGrad.addColorStop(0.55, "rgba(255, 255, 255, 0.85)");
    cardGrad.addColorStop(1, colorToRgba(toneColor, 0.14));
  } else {
    cardGrad.addColorStop(0, colorToRgba(toneColor, 0.28));
    cardGrad.addColorStop(0.55, "rgba(20, 32, 38, 0.72)");
    cardGrad.addColorStop(1, colorToRgba(toneColor, 0.14));
  }
  ctx.fillStyle = cardGrad;
  ctx.fillRect(cx, cy, cw, ch);

  // Subtle diagonal optical card sheen.
  const glint = ctx.createLinearGradient(cx, cy, cx + cw * 0.75, cy + ch * 0.6);
  glint.addColorStop(0, isLight ? "rgba(255, 255, 255, 0.55)" : "rgba(255, 255, 255, 0.11)");
  glint.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = glint;
  ctx.fillRect(cx, cy, cw, ch);
  ctx.restore();

  traceRoundedRect(ctx, cx, cy, cw, ch, 16);
  ctx.strokeStyle = colorToRgba(toneColor, isLight ? 0.42 : 0.48);
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // Metallic EMV chip block top-left with inner trace lines.
  const chipX = cx + 22;
  const chipY = cy + 22;
  const chipW = 46;
  const chipH = 34;
  const chipGrad = ctx.createLinearGradient(chipX, chipY, chipX + chipW, chipY + chipH);
  chipGrad.addColorStop(0, colorToRgba(toneColor, isLight ? 0.55 : 0.72));
  chipGrad.addColorStop(1, colorToRgba(toneColor, isLight ? 0.28 : 0.38));
  traceRoundedRect(ctx, chipX, chipY, chipW, chipH, 7);
  ctx.fillStyle = chipGrad;
  ctx.fill();
  ctx.strokeStyle = isLight ? "rgba(11, 24, 30, 0.24)" : "rgba(255, 255, 255, 0.34)";
  ctx.lineWidth = 1.2;
  ctx.stroke();

  ctx.strokeStyle = isLight ? "rgba(11, 24, 30, 0.24)" : "rgba(10, 18, 22, 0.45)";
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(chipX + 15, chipY + 2);
  ctx.lineTo(chipX + 15, chipY + chipH - 2);
  ctx.moveTo(chipX + 31, chipY + 2);
  ctx.lineTo(chipX + 31, chipY + chipH - 2);
  ctx.moveTo(chipX + 2, chipY + chipH * 0.5);
  ctx.lineTo(chipX + chipW - 2, chipY + chipH * 0.5);
  ctx.stroke();

  // Minimalist contactless wave arcs top-right of mini card.
  const waveX = cx + cw - 34;
  const waveY = cy + 39;
  ctx.strokeStyle = colorToRgba(toneColor, isLight ? 0.72 : 0.82);
  ctx.lineWidth = 2.2;
  ctx.lineCap = "round";
  for (const r of [7, 13, 19]) {
    ctx.beginPath();
    ctx.arc(waveX, waveY, r, -Math.PI * 0.32, Math.PI * 0.32);
    ctx.stroke();
  }

  // Card digits silhouette (masked dots + crisp bar groups) + cardholder bar.
  ctx.fillStyle = isLight ? "rgba(11, 24, 30, 0.42)" : "rgba(244, 250, 249, 0.62)";
  for (let d = 0; d < 4; d += 1) {
    ctx.beginPath();
    ctx.arc(cx + 27 + d * 11, cy + 96, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
  traceRoundedRect(ctx, cx + 80, cy + 91.5, 48, 9, 4.5);
  ctx.fillStyle = barStrong;
  ctx.fill();
  traceRoundedRect(ctx, cx + 140, cy + 91.5, 48, 9, 4.5);
  ctx.fillStyle = barSoft;
  ctx.fill();

  traceRoundedRect(ctx, cx + 22, cy + 124, 108, 8, 4);
  ctx.fillStyle = barSoft;
  ctx.fill();
  traceRoundedRect(ctx, cx + cw - 58, cy + 122, 36, 12, 6);
  ctx.fillStyle = colorToRgba(toneColor, isLight ? 0.34 : 0.42);
  ctx.fill();

  // Right panel: summary metric bars + crisp glowing action button silhouette.
  const rx = 286;
  const ry = 84;
  const rw = 208;
  const rh = 162;
  traceRoundedRect(ctx, rx, ry, rw, rh, 16);
  ctx.fillStyle = panelFill;
  ctx.fill();
  ctx.strokeStyle = panelStroke;
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Amount / transfer summary silhouette.
  traceRoundedRect(ctx, rx + 18, ry + 22, 114, 15, 7.5);
  ctx.fillStyle = isLight ? "rgba(11, 24, 30, 0.28)" : "rgba(244, 250, 249, 0.36)";
  ctx.fill();
  traceRoundedRect(ctx, rx + 18, ry + 48, 84, 8.5, 4.25);
  ctx.fillStyle = barSoft;
  ctx.fill();
  traceRoundedRect(ctx, rx + 18, ry + 64, 58, 7, 3.5);
  ctx.fillStyle = barSoft;
  ctx.fill();

  // Tone indicator dot top-right of right panel.
  ctx.fillStyle = colorToRgba(toneColor, isLight ? 0.24 : 0.3);
  ctx.beginPath();
  ctx.arc(rx + rw - 28, ry + 30, 11, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = colorToRgba(toneColor, 1);
  ctx.beginPath();
  ctx.arc(rx + rw - 28, ry + 30, 4.5, 0, Math.PI * 2);
  ctx.fill();

  // Glowing action button (amber pending -> sea-glass ✓ on approved -> crimson ✕ on denied).
  const bx = rx + 16;
  const by = ry + 94;
  const bw = rw - 32;
  const bh = 50;

  ctx.save();
  ctx.shadowColor = colorToRgba(toneColor, isLight ? 0.32 : 0.65);
  ctx.shadowBlur = 16;
  traceRoundedRect(ctx, bx, by, bw, bh, 14);
  const btnGrad = ctx.createLinearGradient(bx, by, bx + bw, by + bh);
  btnGrad.addColorStop(0, colorToRgba(toneColor, isLight ? 0.94 : 0.92));
  btnGrad.addColorStop(1, colorToRgba(toneColor, isLight ? 0.78 : 0.68));
  ctx.fillStyle = btnGrad;
  ctx.fill();
  ctx.restore();

  // Smooth top-down optical highlight inside the action button (seamless, zero hard seam).
  ctx.save();
  traceRoundedRect(ctx, bx + 1.5, by + 1.5, bw - 3, bh - 3, 13);
  ctx.clip();
  const btnSheen = ctx.createLinearGradient(0, by, 0, by + bh * 0.58);
  btnSheen.addColorStop(0, "rgba(255, 255, 255, 0.28)");
  btnSheen.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = btnSheen;
  ctx.fillRect(bx, by, bw, bh * 0.58);
  ctx.restore();

  const iconCx = bx + 32;
  const iconCy = by + bh * 0.5;
  const fgInk = isLight ? "#ffffff" : "#071316";

  // Crisp icon badge inside button matching pending / approved / denied state.
  ctx.fillStyle = isLight ? "rgba(255, 255, 255, 0.26)" : "rgba(7, 19, 22, 0.22)";
  ctx.beginPath();
  ctx.arc(iconCx, iconCy, 14, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = fgInk;
  ctx.lineWidth = 3;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (decision === "approved") {
    // Crisp checkmark ✓ badge.
    ctx.beginPath();
    ctx.moveTo(iconCx - 6, iconCy + 0.5);
    ctx.lineTo(iconCx - 1.5, iconCy + 5.5);
    ctx.lineTo(iconCx + 7, iconCy - 5);
    ctx.stroke();
  } else if (decision === "denied") {
    // Crisp cross ✕ badge.
    ctx.beginPath();
    ctx.moveTo(iconCx - 5.5, iconCy - 5.5);
    ctx.lineTo(iconCx + 5.5, iconCy + 5.5);
    ctx.moveTo(iconCx + 5.5, iconCy - 5.5);
    ctx.lineTo(iconCx - 5.5, iconCy + 5.5);
    ctx.stroke();
  } else {
    // Crisp pending hold / confirm ring + dot.
    ctx.beginPath();
    ctx.arc(iconCx, iconCy, 6.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = fgInk;
    ctx.beginPath();
    ctx.arc(iconCx, iconCy, 2.2, 0, Math.PI * 2);
    ctx.fill();
  }

  // Sleek button label silhouette bar beside the icon badge.
  traceRoundedRect(ctx, bx + 58, iconCy - 5, bw - 78, 10, 5);
  ctx.fillStyle = isLight ? "rgba(255, 255, 255, 0.9)" : "rgba(7, 19, 22, 0.78)";
  ctx.fill();
}

function drawMailCardBody(
  ctx: CanvasRenderingContext2D,
  toneColor: Color,
  isLight: boolean
): void {
  const rowFill = isLight ? "rgba(255, 255, 255, 0.7)" : "rgba(255, 255, 255, 0.055)";
  const rowStroke = isLight ? "rgba(11, 24, 30, 0.10)" : "rgba(255, 255, 255, 0.11)";
  const barStrong = isLight ? "rgba(11, 24, 30, 0.22)" : "rgba(232, 246, 244, 0.26)";
  const barSoft = isLight ? "rgba(11, 24, 30, 0.11)" : "rgba(232, 246, 244, 0.14)";

  // 3 clean miniature inbox rows with avatar dots.
  const rows: readonly { senderW: number; subjectW: number; avatarAlpha: number }[] = [
    { senderW: 112, subjectW: 214, avatarAlpha: 0.42 },
    { senderW: 94, subjectW: 190, avatarAlpha: 0.3 },
    { senderW: 124, subjectW: 176, avatarAlpha: 0.24 },
  ];

  const startX = 18;
  const rowW = 476;
  const rowH = 46;
  const rowGap = 12;

  rows.forEach((row, idx) => {
    const ry = 84 + idx * (rowH + rowGap);
    traceRoundedRect(ctx, startX, ry, rowW, rowH, 12);
    ctx.fillStyle = rowFill;
    ctx.fill();
    ctx.strokeStyle = rowStroke;
    ctx.lineWidth = 1.3;
    ctx.stroke();

    // Circular inbox avatar dot.
    const ax = startX + 25;
    const ay = ry + rowH * 0.5;
    ctx.fillStyle = colorToRgba(toneColor, isLight ? row.avatarAlpha : row.avatarAlpha + 0.08);
    ctx.beginPath();
    ctx.arc(ax, ay, 11.5, 0, Math.PI * 2);
    ctx.fill();

    // Sender & subject preview bars.
    traceRoundedRect(ctx, startX + 48, ry + 12, row.senderW, 8.5, 4.25);
    ctx.fillStyle = barStrong;
    ctx.fill();
    traceRoundedRect(ctx, startX + 48, ry + 26.5, row.subjectW, 7, 3.5);
    ctx.fillStyle = barSoft;
    ctx.fill();
  });

  // Subtle translucent crimson frosted glass veil over the inbox rows.
  const vx = 14;
  const vy = 80;
  const vw = 484;
  const vh = 170;
  ctx.save();
  traceRoundedRect(ctx, vx, vy, vw, vh, 16);
  ctx.clip();

  const veilGrad = ctx.createLinearGradient(vx, vy, vx + vw, vy + vh);
  if (isLight) {
    veilGrad.addColorStop(0, colorToRgba(toneColor, 0.05));
    veilGrad.addColorStop(0.55, colorToRgba(toneColor, 0.12));
    veilGrad.addColorStop(1, colorToRgba(toneColor, 0.2));
  } else {
    veilGrad.addColorStop(0, colorToRgba(toneColor, 0.08));
    veilGrad.addColorStop(0.55, colorToRgba(toneColor, 0.16));
    veilGrad.addColorStop(1, colorToRgba(toneColor, 0.28));
  }
  ctx.fillStyle = veilGrad;
  ctx.fillRect(vx, vy, vw, vh);

  // Diagonal frosted glass sheen line across the sealed veil.
  const frostSheen = ctx.createLinearGradient(vx + 60, vy, vx + 320, vy + vh);
  frostSheen.addColorStop(0, "rgba(255, 255, 255, 0)");
  frostSheen.addColorStop(0.5, isLight ? "rgba(255, 255, 255, 0.24)" : "rgba(255, 255, 255, 0.06)");
  frostSheen.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = frostSheen;
  ctx.fillRect(vx, vy, vw, vh);
  ctx.restore();

  traceRoundedRect(ctx, vx, vy, vw, vh, 16);
  ctx.strokeStyle = colorToRgba(toneColor, isLight ? 0.3 : 0.36);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Crisp minimalist padlock medallion on the right signaling sealed access.
  const lockCx = 426;
  const lockCy = 165;
  const lockGlow = ctx.createRadialGradient(lockCx, lockCy, 8, lockCx, lockCy, 56);
  lockGlow.addColorStop(0, colorToRgba(toneColor, isLight ? 0.32 : 0.45));
  lockGlow.addColorStop(1, colorToRgba(toneColor, 0));
  ctx.fillStyle = lockGlow;
  ctx.beginPath();
  ctx.arc(lockCx, lockCy, 56, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = isLight ? "rgba(255, 248, 250, 0.92)" : "rgba(24, 12, 18, 0.86)";
  ctx.beginPath();
  ctx.arc(lockCx, lockCy, 38, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = colorToRgba(toneColor, isLight ? 0.78 : 0.86);
  ctx.lineWidth = 2.2;
  ctx.stroke();

  // Padlock shackle arch.
  ctx.strokeStyle = colorToRgba(toneColor, 1);
  ctx.lineWidth = 4.4;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(lockCx, lockCy - 6, 11.5, Math.PI, 0, false);
  ctx.lineTo(lockCx + 11.5, lockCy + 1);
  ctx.moveTo(lockCx - 11.5, lockCy - 6);
  ctx.lineTo(lockCx - 11.5, lockCy + 1);
  ctx.stroke();

  // Padlock rounded body.
  traceRoundedRect(ctx, lockCx - 17, lockCy - 1, 34, 24, 6);
  ctx.fillStyle = colorToRgba(toneColor, 1);
  ctx.fill();

  // Crisp minimalist keyhole dot + short stem.
  const keyholeInk = isLight ? "#ffffff" : "#180c12";
  ctx.fillStyle = keyholeInk;
  ctx.beginPath();
  ctx.arc(lockCx, lockCy + 9, 3.3, 0, Math.PI * 2);
  ctx.fill();
  traceRoundedRect(ctx, lockCx - 1.6, lockCy + 10.5, 3.2, 6.5, 1.5);
  ctx.fill();
}

function drawBrowserCardTexture(
  ctx: CanvasRenderingContext2D,
  key: SessionKey,
  palette: PaletteHex,
  decision: ApproveDecision
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const isLight = palette.isLight;
  const spec = BROWSER_CARD_SPECS[key];

  // Resolve card accent tone (wallet.com shifts amber -> sea-glass on approve, crimson on deny).
  let toneColor = palette.accent;
  if (key === "approve") {
    if (decision === "approved") toneColor = palette.accent;
    else if (decision === "denied") toneColor = palette.danger;
    else toneColor = palette.warm;
  } else if (key === "block") {
    toneColor = palette.danger;
  }

  ctx.clearRect(0, 0, w, h);
  ctx.save();
  traceRoundedRect(ctx, 4, 4, w - 8, h - 8, 28);
  ctx.clip();

  // Rich frosted glass surface backing for crisp readability over 3D sphere & light/dark backgrounds.
  ctx.fillStyle = isLight ? "rgba(250, 253, 254, 0.92)" : "rgba(10, 18, 23, 0.84)";
  ctx.fillRect(0, 0, w, h);

  // Subtle diagonal optical sheen + tone wash.
  const sheenGrad = ctx.createLinearGradient(0, 0, w * 0.88, h);
  if (isLight) {
    sheenGrad.addColorStop(0, "rgba(255, 255, 255, 0.65)");
    sheenGrad.addColorStop(0.55, "rgba(232, 241, 244, 0.14)");
    sheenGrad.addColorStop(1, colorToRgba(toneColor, 0.09));
  } else {
    sheenGrad.addColorStop(0, "rgba(255, 255, 255, 0.07)");
    sheenGrad.addColorStop(0.55, "rgba(255, 255, 255, 0.015)");
    sheenGrad.addColorStop(1, colorToRgba(toneColor, 0.14));
  }
  ctx.fillStyle = sheenGrad;
  ctx.fillRect(0, 0, w, h);

  const cornerGlow = ctx.createRadialGradient(w - 36, 36, 4, w - 36, 36, 200);
  cornerGlow.addColorStop(0, colorToRgba(toneColor, isLight ? 0.14 : 0.24));
  cornerGlow.addColorStop(1, colorToRgba(toneColor, 0));
  ctx.fillStyle = cornerGlow;
  ctx.fillRect(0, 0, w, h);

  // Compact browser header strip (zero wasted top gap): window dots + URL address pill + status pip.
  const headerH = 72;
  ctx.fillStyle = isLight ? "rgba(11, 24, 30, 0.04)" : "rgba(255, 255, 255, 0.045)";
  ctx.fillRect(0, 0, w, headerH);

  // 3 clean window dots top-left.
  ctx.fillStyle = isLight ? "rgba(11, 24, 30, 0.32)" : "rgba(232, 246, 244, 0.46)";
  for (let d = 0; d < 3; d += 1) {
    ctx.beginPath();
    ctx.arc(26 + d * 17, 38, 5.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Sleek recessed browser URL address pill containing bold emoji + domain.
  const pillX = 78;
  const pillY = 13;
  const pillW = 376;
  const pillH = 50;
  traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 15);
  ctx.fillStyle = isLight ? "rgba(11, 24, 30, 0.07)" : "rgba(4, 9, 13, 0.64)";
  ctx.fill();
  ctx.strokeStyle = colorToRgba(toneColor, isLight ? 0.38 : 0.38);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  const emojiFont = '29px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
  const domainFont = '700 31px "Inter", "Segoe UI", system-ui, -apple-system, sans-serif';
  const gap = 10;

  ctx.font = emojiFont;
  const emojiW = Math.min(36, ctx.measureText(spec.emoji).width);
  ctx.font = domainFont;
  const domainW = Math.min(pillW - emojiW - gap - 26, ctx.measureText(spec.domain).width);
  const startTextX = pillX + (pillW - (emojiW + gap + domainW)) * 0.5;
  const textCy = pillY + pillH * 0.5 + 1;

  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = isLight ? "#0b161c" : "#f5fbfa";
  ctx.save();
  ctx.font = emojiFont;
  if (isLight) {
    ctx.shadowColor = "rgba(11, 24, 30, 0.24)";
    ctx.shadowBlur = 2.5;
  }
  ctx.fillText(spec.emoji, startTextX, textCy);
  ctx.restore();

  ctx.font = domainFont;
  ctx.fillText(spec.domain, startTextX + emojiW + gap, textCy, pillW - emojiW - gap - 22);

  // Glowing tone status pip top-right.
  const dotX = w - 30;
  const dotY = 38;
  const dotGlow = ctx.createRadialGradient(dotX, dotY, 2, dotX, dotY, 17);
  dotGlow.addColorStop(0, colorToRgba(toneColor, isLight ? 0.5 : 0.72));
  dotGlow.addColorStop(1, colorToRgba(toneColor, 0));
  ctx.fillStyle = dotGlow;
  ctx.beginPath();
  ctx.arc(dotX, dotY, 17, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = colorToRgba(toneColor, 1);
  ctx.beginPath();
  ctx.arc(dotX, dotY, 6.2, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "rgba(255, 255, 255, 0.72)";
  ctx.beginPath();
  ctx.arc(dotX - 1.8, dotY - 1.8, 1.8, 0, Math.PI * 2);
  ctx.fill();

  // Crisp hairline header divider.
  ctx.strokeStyle = isLight ? "rgba(11, 24, 30, 0.11)" : "rgba(255, 255, 255, 0.12)";
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(14, headerH);
  ctx.lineTo(w - 14, headerH);
  ctx.stroke();

  // Mini visual page body filling the card cleanly beneath the header.
  if (key === "read") {
    drawReadCardBody(ctx, toneColor, isLight);
  } else if (key === "approve") {
    drawWalletCardBody(ctx, toneColor, isLight, decision);
  } else {
    drawMailCardBody(ctx, toneColor, isLight);
  }

  // Delicate inner specular hairline border.
  traceRoundedRect(ctx, 5, 5, w - 10, h - 10, 27);
  ctx.strokeStyle = isLight ? "rgba(11, 24, 30, 0.11)" : "rgba(255, 255, 255, 0.15)";
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.restore();
}

// Custom GLSL Fresnel shader for the glowing Globe Portal sphere & protective canopy.
const FRESNEL_VERT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRESNEL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uPower;
  uniform float uOpacity;
  uniform float uCoreFill;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float ndotv = abs(dot(normalize(vNormal), normalize(vViewDir)));
    float fresnel = pow(1.0 - clamp(ndotv, 0.0, 1.0), uPower);
    float alpha = clamp(fresnel * uOpacity + uCoreFill, 0.0, 0.92);
    gl_FragColor = vec4(uColor, alpha);
  }
`;

// Custom GLSL double-sheen optical Fresnel glass shader for the spherical sanctuary shell.
const SHELL_FRESNEL_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uPower;
  uniform float uOpacity;
  uniform float uSheenOpacity;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vViewDir);
    float ndotv = abs(dot(n, v));
    float rim = pow(1.0 - clamp(ndotv, 0.0, 1.0), uPower);
    // Subtle secondary studio sheen across the upper-left glass curvature.
    vec3 keyHalf = normalize(vec3(-0.42, 0.62, 0.66) + v);
    float primarySheen = pow(max(dot(n, keyHalf), 0.0), 22.0) * uSheenOpacity;
    vec3 backHalf = normalize(vec3(0.55, -0.35, 0.58) + v);
    float secondarySheen = pow(max(dot(n, backHalf), 0.0), 14.0) * (uSheenOpacity * 0.45);
    float alpha = clamp(rim * uOpacity + primarySheen + secondarySheen, 0.0, 0.68);
    vec3 tint = mix(uColor, vec3(1.0), clamp((primarySheen + secondarySheen) * 2.2, 0.0, 0.42));
    gl_FragColor = vec4(tint, alpha);
  }
`;

// Custom GLSL soft radial glow shader for the interior cast-light patch on the far sphere wall.
const CAST_GLOW_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CAST_GLOW_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uIntensity;
  varying vec2 vUv;
  void main() {
    vec2 centered = (vUv - vec2(0.5)) * 2.0;
    float r = length(centered);
    float radial = exp(-r * r * 3.3) * smoothstep(1.0, 0.1, r);
    float alpha = clamp(radial * uIntensity, 0.0, 0.48);
    gl_FragColor = vec4(uColor, alpha);
  }
`;

// Custom GLSL soft circular bokeh particle shader (no square WebGL points).
const BOKEH_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  varying float vAlpha;
  uniform float uPixelRatio;
  void main() {
    vAlpha = aAlpha;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uPixelRatio * (22.0 / max(1.5, -mvPos.z));
    gl_Position = projectionMatrix * mvPos;
  }
`;

const BOKEH_FRAG = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float soft = smoothstep(0.5, 0.06, d);
    gl_FragColor = vec4(uColor, soft * vAlpha);
  }
`;

export function createWingedPortalScene(options: PortalSceneOptions): PortalSceneController {
  const { container, onProject, onInteract, onSelectSession } = options;

  let isLight = document.documentElement.dataset.theme === "light";
  let palette = readThemePalette(isLight);

  const scene = new Scene();
  const camera = new PerspectiveCamera(36, 1.6, 0.1, 40);
  camera.position.set(0.0, 0.12, 8.2);

  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
  } catch {
    // Graceful no-op controller when WebGL is unavailable in headless/restricted browsers.
    return {
      setState: () => {},
      setScrollProgress: () => {},
      setTheme: () => {},
      triggerApproveBurst: () => {},
      resize: () => {},
      destroy: () => {},
    };
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.domElement.className = "winged-portal-canvas";
  renderer.domElement.setAttribute("aria-hidden", "true");
  container.prepend(renderer.domElement);

  // Studio 3-point lighting tailored for brushed sea-glass metal and frosted glass panes.
  const ambientLight = new AmbientLight(0xffffff, isLight ? 1.28 : 0.72);
  const keyLight = new DirectionalLight(palette.accent, isLight ? 1.55 : 1.85);
  keyLight.position.set(-3.2, 4.4, 5.2);
  const rimLight = new DirectionalLight(0xffffff, isLight ? 1.0 : 1.15);
  rimLight.position.set(4.5, -2.0, 3.6);
  const portalPointLight = new PointLight(palette.accent, 2.2, 9.5, 1.4);
  portalPointLight.position.copy(GATE_POS);
  scene.add(ambientLight, keyLight, rimLight, portalPointLight);

  // Master sculptural rig that responds smoothly to ScrollCraft spring + drag-to-orbit.
  const worldRig = new Group();
  scene.add(worldRig);

  /* ------------------------------------------------------------------------ */
  /* 1. Sculpted 3D HansOnHub Winged-H Logo + Central Rotating Globe Portal   */
  /* ------------------------------------------------------------------------ */
  const gatewayGroup = new Group();
  gatewayGroup.position.copy(GATE_POS);
  // Subtle 3/4 architectural angle so the extruded wings frame the open portal into the sanctuary.
  gatewayGroup.rotation.y = 0.42;
  worldRig.add(gatewayGroup);

  const wingAccentMat = new MeshPhysicalMaterial({
    color: palette.accent,
    metalness: 0.48,
    roughness: 0.24,
    clearcoat: 0.85,
    clearcoatRoughness: 0.16,
    emissive: palette.accentDeep,
    emissiveIntensity: isLight ? 0.16 : 0.34,
  });

  const wingContrastMat = new MeshPhysicalMaterial({
    color: palette.obsidian,
    metalness: 0.65,
    roughness: 0.3,
    clearcoat: 0.6,
    clearcoatRoughness: 0.22,
  });

  const wingExtrudeOpts = {
    depth: 0.1,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.015,
    bevelSegments: 3,
  };

  const wingedHMeshGroup = new Group();
  for (const poly of WINGED_H_ACCENT_POLYGONS) {
    const geom = new ExtrudeGeometry(shapeFromSvgPolygon(poly), wingExtrudeOpts);
    geom.translate(0, 0, -0.05);
    wingedHMeshGroup.add(new Mesh(geom, wingAccentMat));
  }
  for (const poly of WINGED_H_CONTRAST_POLYGONS) {
    const geom = new ExtrudeGeometry(shapeFromSvgPolygon(poly), {
      ...wingExtrudeOpts,
      depth: 0.08,
      bevelThickness: 0.015,
      bevelSize: 0.01,
    });
    geom.translate(0, 0, -0.04);
    wingedHMeshGroup.add(new Mesh(geom, wingContrastMat));
  }
  gatewayGroup.add(wingedHMeshGroup);

  // Central Rotating 3D Globe Portal sitting right inside the center of the Winged-H!
  const globePortalGroup = new Group();
  gatewayGroup.add(globePortalGroup);

  const globeUniforms = {
    uColor: { value: palette.accent.clone() },
    uPower: { value: 2.1 },
    uOpacity: { value: 0.86 },
    uCoreFill: { value: 0.12 },
  };
  const globeFresnelMat = new ShaderMaterial({
    vertexShader: FRESNEL_VERT,
    fragmentShader: FRESNEL_FRAG,
    uniforms: globeUniforms,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });

  const globeCoreMesh = new Mesh(new SphereGeometry(0.41, 36, 28), globeFresnelMat);
  globePortalGroup.add(globeCoreMesh);

  // Machined 3D meridian & latitude globe rings matching the Winged-H globe icon.
  const meridianMat = new MeshStandardMaterial({
    color: palette.accent,
    emissive: palette.accent,
    emissiveIntensity: isLight ? 0.35 : 0.72,
    metalness: 0.55,
    roughness: 0.22,
  });

  const globeRingGroup = new Group();
  const equatorRing = new Mesh(new TorusGeometry(0.42, 0.016, 12, 56), meridianMat);
  equatorRing.rotation.x = Math.PI * 0.5;
  const primeMeridian = new Mesh(new TorusGeometry(0.42, 0.015, 12, 56), meridianMat);
  const crossMeridian = new Mesh(new TorusGeometry(0.42, 0.015, 12, 56), meridianMat);
  crossMeridian.rotation.y = Math.PI * 0.5;
  const upperLat = new Mesh(new TorusGeometry(0.32, 0.011, 10, 44), meridianMat);
  upperLat.rotation.x = Math.PI * 0.5;
  upperLat.position.y = 0.25;
  const lowerLat = new Mesh(new TorusGeometry(0.32, 0.011, 10, 44), meridianMat);
  lowerLat.rotation.x = Math.PI * 0.5;
  lowerLat.position.y = -0.25;
  globeRingGroup.add(equatorRing, primeMeridian, crossMeridian, upperLat, lowerLat);
  globePortalGroup.add(globeRingGroup);

  // Sculpted outer gimbal halo wrapping the central portal.
  const outerGimbalMat = new MeshStandardMaterial({
    color: palette.accent,
    emissive: palette.accent,
    emissiveIntensity: 0.45,
    metalness: 0.7,
    roughness: 0.2,
    transparent: true,
    opacity: 0.65,
  });
  const outerGimbal = new Mesh(new TorusGeometry(0.57, 0.014, 14, 72), outerGimbalMat);
  globePortalGroup.add(outerGimbal);

  const AMBER_ORBIT_TILT_X = 0.62;
  const AMBER_ORBIT_TILT_Y = 0.35;
  const AMBER_ORBIT_COS_X = Math.cos(AMBER_ORBIT_TILT_X);
  const AMBER_ORBIT_SIN_X = Math.sin(AMBER_ORBIT_TILT_X);
  const AMBER_ORBIT_COS_Y = Math.cos(AMBER_ORBIT_TILT_Y);
  const AMBER_ORBIT_SIN_Y = Math.sin(AMBER_ORBIT_TILT_Y);

  // Prominent glowing amber orbital halo shown exclusively when a write is held for approval.
  const amberOrbitGroup = new Group();
  amberOrbitGroup.position.copy(GATE_POS);
  amberOrbitGroup.rotation.set(AMBER_ORBIT_TILT_X, AMBER_ORBIT_TILT_Y, 0);
  amberOrbitGroup.visible = false;
  worldRig.add(amberOrbitGroup);

  const amberOrbitMat = new MeshStandardMaterial({
    color: palette.warm,
    emissive: palette.warm,
    emissiveIntensity: isLight ? 0.65 : 1.05,
    metalness: 0.35,
    roughness: 0.18,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });
  const amberOrbitRing = new Mesh(new TorusGeometry(0.57, 0.016, 12, 72), amberOrbitMat);
  amberOrbitGroup.add(amberOrbitRing);

  // Crisp pulsing red impact ripple rings on the front face of the crimson Globe shield on deflect/block.
  const blockImpactGroup = new Group();
  blockImpactGroup.position.set(GATE_POS.x - 0.36, GATE_POS.y, GATE_POS.z + 0.06);
  blockImpactGroup.rotation.y = 0.58;
  blockImpactGroup.visible = false;
  worldRig.add(blockImpactGroup);

  const rippleGeom = new TorusGeometry(0.32, 0.015, 10, 56);
  const blockRippleRings = [0, 0.5].map((phaseOffset) => {
    const mat = new MeshStandardMaterial({
      color: palette.danger,
      emissive: palette.danger,
      emissiveIntensity: isLight ? 0.72 : 1.2,
      metalness: 0.25,
      roughness: 0.2,
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });
    const mesh = new Mesh(rippleGeom, mat);
    blockImpactGroup.add(mesh);
    return { mesh, mat, phaseOffset };
  });

  /* ------------------------------------------------------------------------ */
  /* 2. Clean Architectural Meridian Sphere Sanctuary & Aperture Collar       */
  /* ------------------------------------------------------------------------ */
  const sanctuaryGroup = new Group();
  worldRig.add(sanctuaryGroup);

  const sphereStructureGroup = new Group();
  sphereStructureGroup.position.copy(SPHERE_CENTER);
  sanctuaryGroup.add(sphereStructureGroup);

  const ribMat = new MeshPhysicalMaterial({
    color: palette.accent,
    emissive: palette.accentDeep,
    emissiveIntensity: isLight ? 0.14 : 0.26,
    metalness: 0.62,
    roughness: 0.24,
    clearcoat: 0.65,
    clearcoatRoughness: 0.2,
    transparent: true,
    opacity: isLight ? 0.42 : 0.5,
  });

  const latitudeMat = new MeshStandardMaterial({
    color: palette.accent,
    emissive: palette.accentDeep,
    emissiveIntensity: isLight ? 0.14 : 0.26,
    metalness: 0.6,
    roughness: 0.26,
    transparent: true,
    opacity: isLight ? 0.34 : 0.42,
  });

  const polarCapMat = new MeshPhysicalMaterial({
    color: palette.obsidian,
    emissive: palette.accentDeep,
    emissiveIntensity: isLight ? 0.1 : 0.22,
    metalness: 0.74,
    roughness: 0.24,
    clearcoat: 0.75,
    clearcoatRoughness: 0.18,
  });

  const apertureCollarMat = new MeshPhysicalMaterial({
    color: palette.accent,
    emissive: palette.accent,
    emissiveIntensity: isLight ? 0.22 : 0.42,
    metalness: 0.68,
    roughness: 0.2,
    clearcoat: 0.8,
    clearcoatRoughness: 0.15,
    transparent: true,
    opacity: isLight ? 0.66 : 0.76,
  });

  // 2 clean symmetrical meridian rings meeting at machined polar caps (uncluttered architectural cage).
  const meridianRingGeom = new TorusGeometry(SPHERE_RADIUS, 0.011, 10, 72);
  for (const angle of [Math.PI * 0.25, -Math.PI * 0.25] as const) {
    const meridian = new Mesh(meridianRingGeom, ribMat);
    meridian.rotation.y = angle;
    sphereStructureGroup.add(meridian);
  }

  // Machined top & bottom polar cap rings + hub discs at y = +-1.48 terminating the meridian rings.
  const polarRingGeom = new TorusGeometry(0.15, 0.012, 10, 36);
  const polarDiscGeom = new CylinderGeometry(0.145, 0.155, 0.02, 32);
  const polarPinGeom = new CylinderGeometry(0.042, 0.048, 0.028, 24);
  for (const sign of [1, -1] as const) {
    const polarRing = new Mesh(polarRingGeom, apertureCollarMat);
    polarRing.rotation.x = Math.PI * 0.5;
    polarRing.position.y = sign * 1.472;

    const polarDisc = new Mesh(polarDiscGeom, polarCapMat);
    polarDisc.position.y = sign * SPHERE_RADIUS;

    const polarPin = new Mesh(polarPinGeom, ribMat);
    polarPin.position.y = sign * (SPHERE_RADIUS + 0.008);

    sphereStructureGroup.add(polarRing, polarDisc, polarPin);
  }

  // Single crisp horizontal equator ring (y = 0, r = 1.48).
  const sphereEquatorRing = new Mesh(new TorusGeometry(SPHERE_RADIUS, 0.011, 10, 72), latitudeMat);
  sphereEquatorRing.rotation.x = Math.PI * 0.5;
  sphereStructureGroup.add(sphereEquatorRing);

  // Sculpted front aperture collar facing the Winged-H Globe Portal (-X face of the sphere).
  const apertureCollarPrimary = new Mesh(
    new TorusGeometry(0.56, 0.021, 14, 64),
    apertureCollarMat
  );
  apertureCollarPrimary.rotation.y = Math.PI * 0.5;
  apertureCollarPrimary.position.set(-1.37, 0, 0);

  const apertureCollarBevel = new Mesh(
    new TorusGeometry(0.49, 0.011, 12, 56),
    ribMat
  );
  apertureCollarBevel.rotation.y = Math.PI * 0.5;
  apertureCollarBevel.position.set(-1.412, 0, 0);

  sphereStructureGroup.add(apertureCollarPrimary, apertureCollarBevel);

  // Refined double-sheen Fresnel glass shell (true sphere scale(1, 1, 1)) cradling local browser sessions.
  const shellUniforms = {
    uColor: { value: palette.accent.clone() },
    uPower: { value: 3.4 },
    uOpacity: { value: isLight ? 0.17 : 0.2 },
    uSheenOpacity: { value: isLight ? 0.08 : 0.095 },
  };
  const shellFresnelMat = new ShaderMaterial({
    vertexShader: FRESNEL_VERT,
    fragmentShader: SHELL_FRESNEL_FRAG,
    uniforms: shellUniforms,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
  const shellDome = new Mesh(new SphereGeometry(SPHERE_RADIUS, 48, 36), shellFresnelMat);
  shellDome.scale.set(1, 1, 1);
  shellDome.renderOrder = 3;
  sphereStructureGroup.add(shellDome);

  // Subtle cast glow on the opposite far inner wall of the sphere (tracks active pane Y smoothly).
  const cardCastLight = new PointLight(palette.accent, isLight ? 0.85 : 1.28, 3.8, 1.6);
  cardCastLight.position.set(SPHERE_CENTER.x + 1.0, PANE_ANCHORS.read.y * 0.72, 0.08);
  sanctuaryGroup.add(cardCastLight);

  const castGlowPivot = new Group();
  castGlowPivot.position.copy(SPHERE_CENTER);
  sanctuaryGroup.add(castGlowPivot);

  const castGlowUniforms = {
    uColor: { value: palette.accent.clone() },
    uIntensity: { value: isLight ? 0.16 : 0.24 },
  };
  const castGlowMat = new ShaderMaterial({
    vertexShader: CAST_GLOW_VERT,
    fragmentShader: CAST_GLOW_FRAG,
    uniforms: castGlowUniforms,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    blending: isLight ? NormalBlending : AdditiveBlending,
  });
  // Curved spherical cap hugging the opposite inner wall at r = 1.435 (world x ~ 2.94 near equator).
  const castGlowPatch = new Mesh(
    new SphereGeometry(
      1.435,
      28,
      22,
      Math.PI - 0.62,
      1.24,
      Math.PI * 0.5 - 0.56,
      1.12
    ),
    castGlowMat
  );
  castGlowPatch.renderOrder = 1;
  castGlowPivot.add(castGlowPatch);
  let castGlowCurrentY = PANE_ANCHORS.read.y * 0.72;
  let castGlowCurrentZ = PANE_ANCHORS.read.z * 0.35;
  let approveOrbitMix = 0;
  let blockImpactMix = 0;

  /* ------------------------------------------------------------------------ */
  /* 3. Three Beveled Canvas-Textured Frosted-Glass Browser Cards             */
  /* ------------------------------------------------------------------------ */
  interface PaneRig {
    group: Group;
    glassMat: MeshPhysicalMaterial;
    rimMat: MeshStandardMaterial;
    faceMat: MeshBasicMaterial;
    faceTexture: CanvasTexture;
    faceCtx: CanvasRenderingContext2D | null;
    basePos: Vector3;
    targetScale: number;
    currentScale: number;
    currentZOffset: number;
    activeMix: number;
  }

  const paneRigs: Record<SessionKey, PaneRig> = {} as Record<SessionKey, PaneRig>;
  const paneHitMeshes: Mesh[] = [];
  const paneGeom = new ExtrudeGeometry(roundedRectShape(1.24, 0.64, 0.088), {
    depth: 0.034,
    bevelEnabled: true,
    bevelThickness: 0.013,
    bevelSize: 0.012,
    bevelSegments: 2,
  });
  paneGeom.translate(0, 0, -0.017);

  // Flush front plane matching 512x264 CanvasTexture aspect ratio (1.20 / 0.62 = 1.9355).
  const paneFaceGeom = new PlaneGeometry(1.2, 0.62);
  const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // Thin specular rim hugging the exact beveled edge of the glass pane (avoids double-box outline clash).
  const paneEdgePoints = roundedRectShape(1.264, 0.664, 0.094).getPoints(28);
  const paneRimCurve = new CatmullRomCurve3(
    paneEdgePoints.map((p: Vector2) => new Vector3(p.x, p.y, 0.019)),
    true
  );
  const paneRimGeom = new TubeGeometry(paneRimCurve, 64, 0.007, 8, true);

  for (const key of ["read", "approve", "block"] as const) {
    const g = new Group();
    g.position.copy(PANE_ANCHORS[key]);
    g.rotation.y = -0.22;

    const isInitiallyActive = key === "read";
    const glassMat = new MeshPhysicalMaterial({
      color: palette.glass,
      emissive: palette.accent.clone(),
      emissiveIntensity: isInitiallyActive ? (isLight ? 0.14 : 0.22) : 0.012,
      metalness: 0.12,
      roughness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.1,
      transparent: true,
      opacity: isInitiallyActive ? (isLight ? 0.84 : 0.58) : isLight ? 0.32 : 0.2,
    });

    const rimMat = new MeshStandardMaterial({
      color: palette.accent,
      emissive: palette.accent,
      emissiveIntensity: 0.25,
      metalness: 0.55,
      roughness: 0.22,
      transparent: true,
      opacity: 0.35,
    });

    // High-DPI 512x264 CanvasTexture rendering compact browser chrome + miniature visual UI.
    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 264;
    const faceCtx = canvas.getContext("2d");
    if (faceCtx) {
      drawBrowserCardTexture(faceCtx, key, palette, "pending");
    }
    const faceTexture = new CanvasTexture(canvas);
    faceTexture.colorSpace = SRGBColorSpace;
    faceTexture.anisotropy = maxAnisotropy;
    faceTexture.needsUpdate = true;

    const faceMat = new MeshBasicMaterial({
      map: faceTexture,
      transparent: true,
      opacity: isInitiallyActive ? 1.0 : 0.68,
      depthWrite: false,
      toneMapped: false,
    });

    const paneMesh = new Mesh(paneGeom, glassMat);
    paneMesh.userData.sessionKey = key;
    paneMesh.renderOrder = 2;
    paneHitMeshes.push(paneMesh);

    const rimMesh = new Mesh(paneRimGeom, rimMat);
    rimMesh.renderOrder = 2;

    const faceMesh = new Mesh(paneFaceGeom, faceMat);
    faceMesh.position.z = 0.0315;
    faceMesh.renderOrder = 2;

    g.add(paneMesh, rimMesh, faceMesh);
    sanctuaryGroup.add(g);

    paneRigs[key] = {
      group: g,
      glassMat,
      rimMat,
      faceMat,
      faceTexture,
      faceCtx,
      basePos: PANE_ANCHORS[key].clone(),
      targetScale: isInitiallyActive ? 1.08 : 0.87,
      currentScale: isInitiallyActive ? 1.08 : 0.87,
      currentZOffset: isInitiallyActive ? 0.24 : -0.18,
      activeMix: isInitiallyActive ? 1 : 0,
    };
  }

  function redrawCardTexture(key: SessionKey): void {
    const rig = paneRigs[key];
    if (!rig.faceCtx) return;
    drawBrowserCardTexture(rig.faceCtx, key, palette, approveDecision);
    rig.faceTexture.needsUpdate = true;
  }

  function redrawAllCardTextures(): void {
    redrawCardTexture("read");
    redrawCardTexture("approve");
    redrawCardTexture("block");
  }

  /* ------------------------------------------------------------------------ */
  /* 4. Custom GLSL Soft Bokeh Particles (Ambient Sanctuary + Request Stream) */
  /* ------------------------------------------------------------------------ */
  const ambientCount = 150;
  const ambientBase = new Float32Array(ambientCount * 3);
  const ambientPos = new Float32Array(ambientCount * 3);
  const ambientSize = new Float32Array(ambientCount);
  const ambientAlpha = new Float32Array(ambientCount);
  const ambientPhase = new Float32Array(ambientCount);

  for (let i = 0; i < ambientCount; i += 1) {
    const theta = seeded(i * 3 + 1) * Math.PI * 2;
    const phi = Math.acos(2 * seeded(i * 3 + 2) - 1);
    const rad = 0.44 + seeded(i * 3 + 3) * 0.92;
    const bx = SPHERE_CENTER.x + Math.sin(phi) * Math.cos(theta) * rad;
    const by = Math.cos(phi) * rad;
    const bz = Math.sin(phi) * Math.sin(theta) * rad;
    ambientBase[i * 3] = bx;
    ambientBase[i * 3 + 1] = by;
    ambientBase[i * 3 + 2] = bz;
    ambientPos[i * 3] = bx;
    ambientPos[i * 3 + 1] = by;
    ambientPos[i * 3 + 2] = bz;
    ambientSize[i] = 1.3 + seeded(i * 5 + 7) * 2.4;
    ambientAlpha[i] = 0.22 + seeded(i * 7 + 2) * 0.44;
    ambientPhase[i] = seeded(i * 11 + 4) * Math.PI * 2;
  }

  const ambientGeom = new BufferGeometry();
  ambientGeom.setAttribute("position", new BufferAttribute(ambientPos, 3));
  ambientGeom.setAttribute("aSize", new BufferAttribute(ambientSize, 1));
  ambientGeom.setAttribute("aAlpha", new BufferAttribute(ambientAlpha, 1));

  const ambientUniforms = {
    uColor: { value: palette.accent.clone() },
    uPixelRatio: { value: renderer.getPixelRatio() },
  };
  const ambientMat = new ShaderMaterial({
    vertexShader: BOKEH_VERT,
    fragmentShader: BOKEH_FRAG,
    uniforms: ambientUniforms,
    transparent: true,
    depthWrite: false,
    blending: isLight ? NormalBlending : AdditiveBlending,
  });
  worldRig.add(new Points(ambientGeom, ambientMat));

  // Active agent-to-portal-to-browser particle stream.
  const streamCount = 68;
  const streamPos = new Float32Array(streamCount * 3);
  const streamSize = new Float32Array(streamCount);
  const streamAlpha = new Float32Array(streamCount);
  const streamMeta = Array.from({ length: streamCount }, (_, i) => ({
    t: i / streamCount,
    speed: 0.26 + seeded(i * 13 + 1) * 0.14,
    spreadY: (seeded(i * 17 + 2) - 0.5) * 0.22,
    spreadZ: (seeded(i * 19 + 3) - 0.5) * 0.24,
    orbitOffset: seeded(i * 23 + 5) * Math.PI * 2,
    deflectY: (seeded(i * 29 + 6) - 0.5) * 1.85,
    deflectZ: (seeded(i * 31 + 7) - 0.5) * 1.45,
    baseSize: 2.4 + seeded(i * 37 + 8) * 2.6,
  }));

  const streamGeom = new BufferGeometry();
  streamGeom.setAttribute("position", new BufferAttribute(streamPos, 3));
  streamGeom.setAttribute("aSize", new BufferAttribute(streamSize, 1));
  streamGeom.setAttribute("aAlpha", new BufferAttribute(streamAlpha, 1));

  const streamUniforms = {
    uColor: { value: palette.accent.clone() },
    uPixelRatio: { value: renderer.getPixelRatio() },
  };
  const streamMat = new ShaderMaterial({
    vertexShader: BOKEH_VERT,
    fragmentShader: BOKEH_FRAG,
    uniforms: streamUniforms,
    transparent: true,
    depthWrite: false,
    blending: isLight ? NormalBlending : AdditiveBlending,
  });
  worldRig.add(new Points(streamGeom, streamMat));

  /* ------------------------------------------------------------------------ */
  /* 5. State, Critically Damped Scroll Spring, Drag-to-Orbit, & Projection   */
  /* ------------------------------------------------------------------------ */
  let activeKey: SessionKey = "read";
  let approveDecision: ApproveDecision = "pending";
  let scrollTarget = 0;
  let scrollValue = 0;
  let scrollVel = 0;
  let burstTimer = 0;

  let dragYaw = 0;
  let dragPitch = 0;
  let targetDragYaw = 0;
  let targetDragPitch = 0;
  let dragging = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragBaseYaw = 0;
  let dragBasePitch = 0;

  const currentToneColor = palette.accent.clone();
  const targetToneColor = palette.accent.clone();

  const reducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let width = 960;
  let height = 560;
  let rafId = 0;
  let lastTime = performance.now();
  let elapsed = 0;
  let destroyed = false;
  let hasStarted = false;
  let cameraInitialized = false;
  let currentCamZ = 8.8;
  let currentRigOffsetX = 0.0;

  const tempVec = new Vector3();
  const tempToneColor = new Color();
  const raycaster = new Raycaster();
  const pointerNdc = new Vector2();
  let dragMoved = false;
  let pointerDownPane: SessionKey | null = null;
  let hoveredPane: SessionKey | null = null;

  function computeFrustumFraming(
    rotX: number,
    rotY: number,
    rigOffsetY: number,
    orbitMag: number
  ): { rigOffsetX: number; camZ: number } {
    const aspect = width / Math.max(1, height);
    const tanHalfV = Math.tan(MathUtils.degToRad(camera.fov * 0.5));
    const tanHalfH = tanHalfV * aspect;
    const isDesktopSplit = width >= 980;
    const isMobileCompact = width <= 640;

    // On full-bleed 100vw desktop, anchor the 3D rig comfortably in the right ~60% beside the
    // 1200px-aligned hero copy column so outer agent discs sit cleanly around 42%..48% of viewport
    // width and the right edge of the sphere preserves generous breathing room inside 100vw.
    let minNdcX = isMobileCompact ? -0.92 : -0.88;
    let maxNdcX = isMobileCompact ? 0.91 : 0.88;
    const maxNdcY = isDesktopSplit ? 0.8 : isMobileCompact ? 0.86 : 0.82;

    if (isDesktopSplit) {
      const frameLeft = Math.max(24, (width - 1200) * 0.5 + 24);
      // Dynamically balance from viewport width & aspect so copy never clashes with outer agent discs.
      const aspectPad = MathUtils.clamp((aspect - 1.65) * 0.018, -0.015, 0.015);
      const copyRightFrac = MathUtils.clamp((frameLeft + 448) / width - aspectPad, 0.405, 0.465);
      minNdcX = copyRightFrac * 2 - 1;
      // Keep right edge comfortably inside the 100vw canvas mask with breathing room during orbit.
      maxNdcX = 0.85 - orbitMag * 0.03;
    }

    const midNdcX = (minNdcX + maxNdcX) * 0.5;
    const halfNdcX = Math.max(0.24, (maxNdcX - minNdcX) * 0.5);
    const localCenterX = 0.135;

    const cosX = Math.cos(rotX);
    const sinX = Math.sin(rotX);
    const cosY = Math.cos(rotY);
    const sinY = Math.sin(rotY);

    let requiredZ = isDesktopSplit ? 7.8 : isMobileCompact ? 6.2 : 6.5;
    for (const pt of RIG_HULL_POINTS) {
      // Three.js default XYZ Euler with rz = 0 applies Rx(rotX) then Ry(rotY).
      const y1 = pt.y * cosX - pt.z * sinX;
      const z1 = pt.y * sinX + pt.z * cosX;
      const rx = pt.x * cosY + z1 * sinY;
      const ry = y1;
      const rz = -pt.x * sinY + z1 * cosY;

      // Exact centering bound: rigOffsetX = midNdcX * camZ * tanHalfH - localCenterX keeps every
      // rotated hull vertex strictly inside [minNdcX, maxNdcX] without any zero-crossing singularity.
      const dx = rx - localCenterX + midNdcX * rz * tanHalfH;
      const wy = ry + rigOffsetY - camera.position.y;

      requiredZ = Math.max(requiredZ, rz + Math.abs(dx) / (halfNdcX * tanHalfH));
      requiredZ = Math.max(requiredZ, rz + Math.abs(wy) / (maxNdcY * tanHalfV));
    }

    // Smooth camera pullback proportional to drag-orbit magnitude for breathing room at extreme angles.
    const camZ = requiredZ + orbitMag * 0.42;
    const rigOffsetX = midNdcX * camZ * tanHalfH - localCenterX;
    return { rigOffsetX, camZ };
  }

  function getBehavior(): "read" | "approve" | "approved" | "block" {
    if (activeKey === "approve") {
      if (approveDecision === "approved") return "approved";
      if (approveDecision === "denied") return "block";
      return "approve";
    }
    return activeKey;
  }

  function updateTargetTone() {
    const behavior = getBehavior();
    if (behavior === "approve") targetToneColor.copy(palette.warm);
    else if (behavior === "block") targetToneColor.copy(palette.danger);
    else targetToneColor.copy(palette.accent);
  }

  function resize() {
    const rect = container.getBoundingClientRect();
    width = Math.max(280, Math.round(rect.width));
    height = Math.max(240, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    ambientUniforms.uPixelRatio.value = dpr;
    streamUniforms.uPixelRatio.value = dpr;
    cameraInitialized = false;
    if (reducedMotion && hasStarted && !destroyed) {
      animate(performance.now());
    }
  }

  function projectWorldPoint(localPos: Vector3): ProjectedAnchor {
    tempVec.copy(localPos).applyMatrix4(worldRig.matrixWorld).project(camera);
    const sx = (tempVec.x * 0.5 + 0.5) * width;
    const sy = (-tempVec.y * 0.5 + 0.5) * height;
    const scale = MathUtils.clamp(1.12 - (tempVec.z - 0.72) * 0.45, 0.86, 1.06);
    return { x: sx, y: sy, scale };
  }

  function pickPaneAtClient(clientX: number, clientY: number): SessionKey | null {
    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    pointerNdc.set(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1
    );
    raycaster.setFromCamera(pointerNdc, camera);
    const hits = raycaster.intersectObjects(paneHitMeshes, false);
    const key = hits[0]?.object.userData.sessionKey;
    return key === "read" || key === "approve" || key === "block" ? key : null;
  }

  function setHoveredPane(nextKey: SessionKey | null) {
    if (hoveredPane === nextKey) return;
    hoveredPane = nextKey;
    container.style.cursor = nextKey ? "pointer" : "";
  }

  function onPointerDown(e: PointerEvent) {
    if (e.target instanceof Element && e.target.closest("button, a, input")) {
      return;
    }
    dragging = true;
    dragMoved = false;
    dragStartX = e.clientX;
    dragStartY = e.clientY;
    dragBaseYaw = targetDragYaw;
    dragBasePitch = targetDragPitch;
    pointerDownPane = pickPaneAtClient(e.clientX, e.clientY);
    onInteract?.();
    if (typeof container.setPointerCapture === "function") {
      try {
        container.setPointerCapture(e.pointerId);
      } catch {
        // Ignore synthetic pointer capture errors.
      }
    }
  }

  function onPointerMove(e: PointerEvent) {
    if (!dragging) {
      if (e.target instanceof Element && e.target.closest("button, a, input")) {
        setHoveredPane(null);
      } else {
        setHoveredPane(pickPaneAtClient(e.clientX, e.clientY));
      }
      return;
    }
    const dx = e.clientX - dragStartX;
    const dy = e.clientY - dragStartY;
    if (!dragMoved && Math.hypot(dx, dy) >= 6) {
      dragMoved = true;
      setHoveredPane(null);
      container.classList.add("is-orbiting");
    }
    if (dragMoved) {
      targetDragYaw = MathUtils.clamp(dragBaseYaw + dx * 0.0044, -0.48, 0.45);
      targetDragPitch = MathUtils.clamp(dragBasePitch + dy * 0.0034, -0.26, 0.26);
    }
  }

  function onPointerUp(e: PointerEvent) {
    if (!dragging) return;
    const dist = Math.hypot(e.clientX - dragStartX, e.clientY - dragStartY);
    const wasClick = e.type !== "pointercancel" && !dragMoved && dist < 6;
    const hitKey = wasClick ? (pickPaneAtClient(e.clientX, e.clientY) ?? pointerDownPane) : null;

    dragging = false;
    dragMoved = false;
    pointerDownPane = null;
    container.classList.remove("is-orbiting");
    if (typeof container.releasePointerCapture === "function") {
      try {
        container.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore release errors.
      }
    }
    if (hitKey) {
      onSelectSession?.(hitKey);
    }
  }

  function onPointerLeave() {
    if (!dragging) {
      setHoveredPane(null);
    }
  }

  container.addEventListener("pointerdown", onPointerDown);
  container.addEventListener("pointermove", onPointerMove);
  container.addEventListener("pointerup", onPointerUp);
  container.addEventListener("pointercancel", onPointerUp);
  container.addEventListener("pointerleave", onPointerLeave);

  const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;
  resizeObserver?.observe(container);
  window.addEventListener("resize", resize);

  function animate(now: number) {
    if (destroyed) return;
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;

    if (!reducedMotion) {
      elapsed += dt;
      if (burstTimer > 0) {
        burstTimer = Math.max(0, burstTimer - dt * 1.25);
      }
    }

    // Critically damped spring for ScrollCraft scroll progress (matches HansOnDeck tuning).
    const stiffness = 28;
    const damping = 10.6;
    const acc = stiffness * (scrollTarget - scrollValue) - damping * scrollVel;
    scrollVel += acc * dt;
    scrollValue += scrollVel * dt;

    // Smooth orbit damping.
    dragYaw += (targetDragYaw - dragYaw) * Math.min(1, dt * 8.5);
    dragPitch += (targetDragPitch - dragPitch) * Math.min(1, dt * 8.5);

    // Smooth color-state interpolation across all emissive & shader materials.
    currentToneColor.lerp(targetToneColor, reducedMotion ? 1 : Math.min(1, dt * 6.5));
    portalPointLight.color.copy(currentToneColor);
    cardCastLight.color.copy(currentToneColor);
    castGlowUniforms.uColor.value.copy(currentToneColor);
    apertureCollarMat.emissive.copy(palette.accent).lerp(currentToneColor, 0.32);
    globeUniforms.uColor.value.copy(currentToneColor);
    meridianMat.color.copy(currentToneColor);
    meridianMat.emissive.copy(currentToneColor);
    outerGimbalMat.color.copy(currentToneColor);
    outerGimbalMat.emissive.copy(currentToneColor);
    streamUniforms.uColor.value.copy(currentToneColor);

    const behavior = getBehavior();
    const stateBlend = reducedMotion ? 1 : Math.min(1, dt * 7);
    const isMobileCompact = width <= 640 || window.innerWidth <= 640;

    // Compute live rig orientation first, then solve exact frustum-safe camera distance & X offset.
    const rigOffsetY = -scrollValue * 0.28;
    const baseRotY = isMobileCompact ? -0.04 : -0.14;
    const rotY =
      baseRotY +
      dragYaw +
      scrollValue * 0.34 +
      (reducedMotion || dragging ? 0 : Math.sin(elapsed * 0.36) * 0.05);
    const rotX =
      0.08 +
      dragPitch +
      scrollValue * 0.14 +
      (reducedMotion || dragging ? 0 : Math.cos(elapsed * 0.28) * 0.025);

    const orbitMag = Math.hypot(dragYaw, dragPitch);
    const framing = computeFrustumFraming(rotX, rotY, rigOffsetY, orbitMag);
    const camBlend = reducedMotion || !cameraInitialized ? 1 : Math.min(1, dt * 8.5);
    currentRigOffsetX += (framing.rigOffsetX - currentRigOffsetX) * camBlend;
    currentCamZ += (framing.camZ - currentCamZ) * camBlend;
    cameraInitialized = true;

    worldRig.position.x = currentRigOffsetX;
    worldRig.position.y = rigOffsetY;
    worldRig.rotation.y = rotY;
    worldRig.rotation.x = rotX;

    camera.position.z = currentCamZ;
    camera.lookAt(0, 0, 0);

    // Animate the Winged-H Central Globe Portal according to policy state.
    const spinRate = behavior === "block" ? 0.14 : behavior === "approve" ? 0.55 : 0.92;
    if (!reducedMotion) {
      globeRingGroup.rotation.y += dt * (spinRate + burstTimer * 3.2);
      globeRingGroup.rotation.x = Math.sin(elapsed * 0.55) * 0.16;
      outerGimbal.rotation.z -= dt * (behavior === "approve" ? 1.15 : 0.38);
    }

    const targetCoreFill = behavior === "block" ? 0.42 : behavior === "approve" ? 0.2 : 0.1;
    globeUniforms.uCoreFill.value = MathUtils.lerp(
      globeUniforms.uCoreFill.value,
      targetCoreFill,
      stateBlend
    );
    const globePulse =
      1 +
      (behavior === "approve" ? Math.sin(elapsed * 3.8) * 0.045 : Math.sin(elapsed * 1.6) * 0.015) +
      burstTimer * 0.14;
    globePortalGroup.scale.setScalar(globePulse);

    // Subtle glowing amber orbital halo ring shown only during pending approval hold.
    approveOrbitMix += ((behavior === "approve" ? 1 : 0) - approveOrbitMix) * stateBlend;
    amberOrbitGroup.visible = approveOrbitMix > 0.01;
    if (amberOrbitGroup.visible) {
      amberOrbitMat.opacity = approveOrbitMix * (isLight ? 0.56 : 0.68);
      amberOrbitMat.emissiveIntensity = (isLight ? 0.65 : 1.1) * approveOrbitMix;
      const orbitBreath = reducedMotion ? 1 : 1 + Math.sin(elapsed * 3.2) * 0.04;
      amberOrbitRing.scale.setScalar(orbitBreath);
      if (!reducedMotion) {
        amberOrbitRing.rotation.z = elapsed * 0.9;
      }
    }

    // Crisp pulsing red impact ripple rings on the crimson Globe shield front face when deflecting.
    blockImpactMix += ((behavior === "block" ? 1 : 0) - blockImpactMix) * stateBlend;
    blockImpactGroup.visible = blockImpactMix > 0.01;
    if (blockImpactGroup.visible) {
      for (const ripple of blockRippleRings) {
        const phase = reducedMotion ? 0.35 : (elapsed * 1.45 + ripple.phaseOffset) % 1;
        const ringScale = 0.42 + phase * 1.05;
        ripple.mesh.scale.setScalar(ringScale);
        const wave = Math.sin(phase * Math.PI);
        ripple.mat.opacity = blockImpactMix * wave * (isLight ? 0.68 : 0.82);
        ripple.mat.emissiveIntensity = (isLight ? 0.72 : 1.25) * blockImpactMix;
      }
    }

    // Pronounced active grow / inactive shrink + emissive wash on the 3 frosted-glass browser cards.
    for (const key of ["read", "approve", "block"] as const) {
      const rig = paneRigs[key];
      const isActive = key === activeKey;
      const isHovered = hoveredPane === key && !isActive;
      rig.activeMix += ((isActive ? 1 : 0) - rig.activeMix) * stateBlend;
      const m = rig.activeMix;

      rig.targetScale = isActive ? 1.08 : isHovered ? 0.92 : 0.87;
      rig.currentScale += (rig.targetScale - rig.currentScale) * stateBlend;
      if (isMobileCompact) {
        // Uniform slightly generous scale + flatter angle on mobile so textured domains stay sharp & undistorted.
        rig.group.scale.setScalar(rig.currentScale * 1.12);
        rig.group.rotation.y = MathUtils.lerp(-0.16, -0.05, m);
      } else {
        rig.group.scale.setScalar(rig.currentScale);
        rig.group.rotation.y = -0.22;
      }

      const targetZOffset = isActive ? 0.24 : -0.18;
      rig.currentZOffset += (targetZOffset - rig.currentZOffset) * stateBlend;
      const bob = reducedMotion ? 0 : Math.sin(elapsed * 0.9 + rig.basePos.y) * 0.022;
      rig.group.position.z = rig.basePos.z + rig.currentZOffset + bob;

      tempToneColor.copy(palette.accent).lerp(currentToneColor, m);

      // Soft internal emissive wash on the active frosted glass; dim & recede inactive cards cleanly.
      rig.glassMat.emissive.copy(tempToneColor);
      rig.glassMat.emissiveIntensity = MathUtils.lerp(0.01, isLight ? 0.14 : 0.24, m);
      rig.glassMat.opacity = MathUtils.lerp(isLight ? 0.36 : 0.22, isLight ? 0.84 : 0.58, m);

      // Refined thin specular edge highlight instead of a thick neon border.
      rig.rimMat.color.copy(tempToneColor);
      rig.rimMat.emissive.copy(tempToneColor);
      rig.rimMat.emissiveIntensity = MathUtils.lerp(0.08, isLight ? 0.44 : 0.56, m);
      rig.rimMat.opacity = MathUtils.lerp(isHovered ? 0.38 : 0.18, isLight ? 0.72 : 0.76, m);

      // Keep active 3D textured face razor-sharp at full opacity while inactive cards remain softly legible.
      rig.faceMat.opacity = MathUtils.lerp(isHovered ? 0.82 : 0.68, 1.0, m);
    }

    // Track the active browser pane smoothly so the opposite far inner wall receives a subtle cast glow.
    const activePanePos = paneRigs[activeKey].group.position;
    const castBlend = reducedMotion ? 1 : Math.min(1, dt * 5.8);
    castGlowCurrentY = MathUtils.lerp(castGlowCurrentY, activePanePos.y * 0.72, castBlend);
    castGlowCurrentZ = MathUtils.lerp(castGlowCurrentZ, activePanePos.z * 0.32, castBlend);

    const castWallPulse = reducedMotion ? 0 : Math.sin(elapsed * 2.1) * 0.015;
    const basePatchIntensity =
      behavior === "block"
        ? isLight
          ? 0.11
          : 0.16
        : behavior === "approve"
          ? isLight
            ? 0.14
            : 0.21
          : isLight
            ? 0.16
            : 0.24;
    const targetPatchIntensity = basePatchIntensity + burstTimer * 0.08 + castWallPulse;
    castGlowUniforms.uIntensity.value = MathUtils.lerp(
      castGlowUniforms.uIntensity.value,
      targetPatchIntensity,
      stateBlend
    );

    const baseLightIntensity =
      behavior === "block"
        ? isLight
          ? 0.58
          : 0.82
        : behavior === "approve"
          ? isLight
            ? 0.78
            : 1.12
          : isLight
            ? 0.88
            : 1.3;
    cardCastLight.intensity = MathUtils.lerp(
      cardCastLight.intensity,
      baseLightIntensity + burstTimer * 0.45,
      stateBlend
    );
    cardCastLight.position.set(SPHERE_CENTER.x + 1.0, castGlowCurrentY, castGlowCurrentZ);
    // Pivot curved glow patch along the opposite inner wall (world x ~ 2.94 near equator).
    castGlowPivot.rotation.z = Math.atan2(castGlowCurrentY, 1.435);
    castGlowPivot.rotation.y = MathUtils.clamp(-castGlowCurrentZ * 0.18, -0.18, 0.18);

    // Drift calm ambient sea-glass bokeh particles inside the sanctuary shell.
    if (!reducedMotion) {
      const posAttr = ambientGeom.getAttribute("position") as BufferAttribute;
      for (let i = 0; i < ambientCount; i += 1) {
        const ph = ambientPhase[i] ?? 0;
        const bx = ambientBase[i * 3] ?? 1.4;
        const by = ambientBase[i * 3 + 1] ?? 0;
        const bz = ambientBase[i * 3 + 2] ?? 0;
        posAttr.setXYZ(
          i,
          bx + Math.sin(elapsed * 0.48 + ph) * 0.06,
          by + Math.cos(elapsed * 0.42 + ph) * 0.06,
          bz + Math.sin(elapsed * 0.36 + ph * 1.3) * 0.05
        );
      }
      posAttr.needsUpdate = true;
    }

    // Update curved request stream particles flowing from active outside agent -> Winged-H Globe -> live target pane.
    const aPos = AGENT_ANCHORS[activeKey];
    const pPos = paneRigs[activeKey].group.position;
    const sPosAttr = streamGeom.getAttribute("position") as BufferAttribute;
    const sSizeAttr = streamGeom.getAttribute("aSize") as BufferAttribute;
    const sAlphaAttr = streamGeom.getAttribute("aAlpha") as BufferAttribute;

    for (let i = 0; i < streamCount; i += 1) {
      const m = streamMeta[i]!;
      if (!reducedMotion) {
        m.t = (m.t + dt * m.speed * (burstTimer > 0 ? 1.95 : 1.0)) % 1;
      }

      let x: number;
      let y: number;
      let z: number;
      let alpha = 0.92;
      let sizeMult = 1.0;

      if (behavior === "read" || behavior === "approved") {
        if (m.t < 0.46) {
          const u = m.t / 0.46;
          const ease = u * u * (3 - 2 * u);
          x = MathUtils.lerp(aPos.x, GATE_POS.x, u);
          y = MathUtils.lerp(aPos.y, GATE_POS.y, ease) + m.spreadY * (1 - u);
          z = MathUtils.lerp(aPos.z, GATE_POS.z, ease) + m.spreadZ * (1 - u);
        } else {
          const u = (m.t - 0.46) / 0.54;
          const arc = Math.sin(u * Math.PI);
          x = MathUtils.lerp(GATE_POS.x, pPos.x, u);
          y = MathUtils.lerp(GATE_POS.y, pPos.y, u) + m.spreadY * arc * 0.7;
          z = MathUtils.lerp(GATE_POS.z, pPos.z, u) + m.spreadZ * arc * 0.7;
          alpha = 1.0 - u * 0.36;
        }
      } else if (behavior === "approve") {
        // Prominent luminous amber halo orbiting tightly around the Winged-H Globe (r = 0.50..0.64)
        // in the exact same tilted 3D orbital plane as `amberOrbitRing`.
        if (m.t < 0.3) {
          const u = m.t / 0.3;
          x = MathUtils.lerp(aPos.x, GATE_POS.x - 0.14, u);
          y = MathUtils.lerp(aPos.y, GATE_POS.y, u) + m.spreadY * (1 - u);
          z = MathUtils.lerp(aPos.z, GATE_POS.z, u) + m.spreadZ * (1 - u);
          alpha = 0.96;
          sizeMult = 1.25;
        } else {
          const u = (m.t - 0.3) / 0.7;
          const ang = m.orbitOffset + elapsed * 2.95;
          const r = 0.5 + u * 0.14;
          const cx = Math.cos(ang) * r;
          const cy = Math.sin(ang) * r;
          const y1 = cy * AMBER_ORBIT_COS_X;
          const z1 = cy * AMBER_ORBIT_SIN_X;
          x = GATE_POS.x + cx * AMBER_ORBIT_COS_Y + z1 * AMBER_ORBIT_SIN_Y;
          y = GATE_POS.y + y1;
          z = GATE_POS.z - cx * AMBER_ORBIT_SIN_Y + z1 * AMBER_ORBIT_COS_Y;
          alpha = 1.0;
          sizeMult = 1.45;
        }
      } else {
        // High-contrast red stream striking the front shield face and ricocheting sharply back left.
        if (m.t < 0.4) {
          const u = m.t / 0.4;
          x = MathUtils.lerp(aPos.x, GATE_POS.x - 0.36, u);
          y = MathUtils.lerp(aPos.y, GATE_POS.y, u) + m.spreadY * 0.65 * (1 - u);
          z = MathUtils.lerp(aPos.z, GATE_POS.z, u) + m.spreadZ * 0.65 * (1 - u);
          alpha = 1.0;
          sizeMult = 1.38;
        } else {
          const u = (m.t - 0.4) / 0.6;
          const bounceEase = 1 - Math.pow(1 - u, 1.65);
          const dirY = m.deflectY >= 0 ? 1 : -1;
          x = GATE_POS.x - 0.36 - bounceEase * 1.98;
          y =
            GATE_POS.y +
            dirY * (0.36 + Math.abs(m.deflectY) * 1.12) * bounceEase -
            0.2 * u * u;
          z = GATE_POS.z + m.deflectZ * 1.22 * bounceEase;
          alpha = Math.min(1.0, Math.max(0, (1 - u) * 1.55));
          sizeMult = MathUtils.lerp(1.36, 0.95, u);
        }
      }

      sPosAttr.setXYZ(i, x, y, z);
      sSizeAttr.setX(i, m.baseSize * sizeMult * (burstTimer > 0 ? 1.25 : 1.0));
      sAlphaAttr.setX(i, isLight ? Math.min(1.0, alpha * 0.94) : alpha);
    }
    sPosAttr.needsUpdate = true;
    sSizeAttr.needsUpdate = true;
    sAlphaAttr.needsUpdate = true;

    worldRig.updateMatrixWorld(true);
    renderer.render(scene, camera);

    if (onProject) {
      const projectSession = (key: SessionKey): ProjectedAnchor => {
        const rig = paneRigs[key];
        const pt = projectWorldPoint(rig.group.position);
        return {
          x: pt.x,
          y: pt.y,
          // Pass live pane scale so HTML site emblems grow and shrink in exact lockstep with 3D glass cards.
          scale: MathUtils.clamp(rig.currentScale, 0.85, 1.1),
        };
      };

      onProject({
        agents: {
          read: projectWorldPoint(AGENT_ANCHORS.read),
          approve: projectWorldPoint(AGENT_ANCHORS.approve),
          block: projectWorldPoint(AGENT_ANCHORS.block),
        },
        sessions: {
          read: projectSession("read"),
          approve: projectSession("approve"),
          block: projectSession("block"),
        },
        gate: projectWorldPoint(GATE_LABEL_ANCHOR),
        gateTop: projectWorldPoint(GATE_TOP_ANCHOR),
      });
    }

    if (!reducedMotion) {
      rafId = window.requestAnimationFrame(animate);
    }
  }

  resize();
  updateTargetTone();
  hasStarted = true;
  animate(performance.now());

  return {
    setState(nextKey: SessionKey, nextDecision: ApproveDecision) {
      const decisionChanged = approveDecision !== nextDecision;
      activeKey = nextKey;
      approveDecision = nextDecision;
      if (decisionChanged) {
        redrawCardTexture("approve");
      }
      updateTargetTone();
      if (reducedMotion) {
        animate(performance.now());
      }
    },
    setScrollProgress(progress: number) {
      scrollTarget = MathUtils.clamp(progress, 0, 1);
      if (reducedMotion) {
        scrollValue = scrollTarget;
        animate(performance.now());
      }
    },
    setTheme(nextLight: boolean) {
      isLight = nextLight;
      palette = readThemePalette(isLight);
      updateTargetTone();
      ambientLight.intensity = isLight ? 1.28 : 0.72;
      keyLight.color.copy(palette.accent);
      keyLight.intensity = isLight ? 1.55 : 1.85;
      wingAccentMat.color.copy(palette.accent);
      wingAccentMat.emissive.copy(palette.accentDeep);
      wingAccentMat.emissiveIntensity = isLight ? 0.16 : 0.34;
      wingContrastMat.color.copy(palette.obsidian);
      amberOrbitMat.color.copy(palette.warm);
      amberOrbitMat.emissive.copy(palette.warm);
      for (const ripple of blockRippleRings) {
        ripple.mat.color.copy(palette.danger);
        ripple.mat.emissive.copy(palette.danger);
      }
      ribMat.color.copy(palette.accent);
      ribMat.emissive.copy(palette.accentDeep);
      ribMat.emissiveIntensity = isLight ? 0.14 : 0.26;
      ribMat.opacity = isLight ? 0.42 : 0.5;
      latitudeMat.color.copy(palette.accent);
      latitudeMat.emissive.copy(palette.accentDeep);
      latitudeMat.emissiveIntensity = isLight ? 0.14 : 0.26;
      latitudeMat.opacity = isLight ? 0.34 : 0.42;
      polarCapMat.color.copy(palette.obsidian);
      polarCapMat.emissive.copy(palette.accentDeep);
      polarCapMat.emissiveIntensity = isLight ? 0.1 : 0.22;
      apertureCollarMat.color.copy(palette.accent);
      apertureCollarMat.emissive.copy(palette.accent);
      apertureCollarMat.emissiveIntensity = isLight ? 0.22 : 0.42;
      apertureCollarMat.opacity = isLight ? 0.66 : 0.76;
      shellUniforms.uColor.value.copy(palette.accent);
      shellUniforms.uOpacity.value = isLight ? 0.17 : 0.2;
      shellUniforms.uSheenOpacity.value = isLight ? 0.08 : 0.095;
      castGlowMat.blending = isLight ? NormalBlending : AdditiveBlending;
      ambientUniforms.uColor.value.copy(palette.accent);
      ambientMat.blending = isLight ? NormalBlending : AdditiveBlending;
      streamMat.blending = isLight ? NormalBlending : AdditiveBlending;
      for (const key of ["read", "approve", "block"] as const) {
        paneRigs[key].glassMat.color.copy(palette.glass);
      }
      redrawAllCardTextures();
      if (reducedMotion) {
        animate(performance.now());
      }
    },
    triggerApproveBurst() {
      burstTimer = 1.0;
    },
    resize,
    destroy() {
      destroyed = true;
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      container.removeEventListener("pointerdown", onPointerDown);
      container.removeEventListener("pointermove", onPointerMove);
      container.removeEventListener("pointerup", onPointerUp);
      container.removeEventListener("pointercancel", onPointerUp);
      container.removeEventListener("pointerleave", onPointerLeave);
      container.style.cursor = "";
      window.removeEventListener("resize", resize);
      resizeObserver?.disconnect();
      for (const key of ["read", "approve", "block"] as const) {
        paneRigs[key].faceTexture.dispose();
      }
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
