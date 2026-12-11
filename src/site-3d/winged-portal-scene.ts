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
  Material,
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
  Texture,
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
const GATE_POS = new Vector3(-0.58, 0.0, 0.0);

const GATE_LABEL_ANCHOR = new Vector3(GATE_POS.x, GATE_POS.y - 0.94, GATE_POS.z);
const GATE_LABEL_ANCHOR_MOBILE = new Vector3(GATE_POS.x, GATE_POS.y - 1.12, GATE_POS.z);
const GATE_TOP_ANCHOR = new Vector3(GATE_POS.x, GATE_POS.y + 1.06, GATE_POS.z);
const GATE_BOTTOM_ANCHOR_MOBILE = new Vector3(GATE_POS.x, GATE_POS.y - 1.52, GATE_POS.z);

const AGENT_ANCHORS: Record<SessionKey, Vector3> = {
  read: new Vector3(-2.46, 0.9, 0.34),
  approve: new Vector3(-2.6, 0.0, 0.46),
  block: new Vector3(-2.42, -0.9, 0.28),
};

// Sanctuary sphere geometry centered cleanly behind the Winged-H Globe Portal with generous air gap.
const SPHERE_CENTER = new Vector3(1.68, 0.0, 0.0);
const SPHERE_RADIUS = 1.42;

const PANE_ANCHORS: Record<SessionKey, Vector3> = {
  read: new Vector3(1.66, 0.66, 0.14),
  approve: new Vector3(1.66, 0.0, -0.02),
  block: new Vector3(1.66, -0.66, 0.12),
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

// Rig-local silhouette hull covering outside agent halos, Winged-H gate (+ top callout & bottom tag),
// and the full R=1.42 sphere in all 3 axes + octants so the frustum solver guarantees zero clipping.
const RIG_HULL_POINTS: readonly Vector3[] = [
  new Vector3(-2.92, 0.0, 0.46),
  new Vector3(-2.78, 1.0, 0.34),
  new Vector3(-2.74, -1.0, 0.28),
  new Vector3(-2.74, 0.0, -0.35),
  new Vector3(-0.58, 1.54, 0.0),
  new Vector3(-0.58, -1.24, 0.0),
  new Vector3(1.68, 1.5, 0.0),
  new Vector3(1.68, -1.5, 0.0),
  new Vector3(1.68, 0.0, 1.48),
  new Vector3(1.68, 0.0, -1.48),
  new Vector3(3.16, 0.0, 0.0),
  new Vector3(2.72, 1.05, 0.0),
  new Vector3(2.72, -1.05, 0.0),
  new Vector3(1.68, 1.05, 1.05),
  new Vector3(1.68, -1.05, 1.05),
  new Vector3(1.68, 1.05, -1.05),
  new Vector3(1.68, -1.05, -1.05),
  new Vector3(2.54, 0.85, 0.85),
  new Vector3(2.54, -0.85, 0.85),
  new Vector3(2.54, 0.85, -0.85),
  new Vector3(2.54, -0.85, -0.85),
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

function shapeFromSvgPolygon(points: readonly [number, number][], scale = 0.025): Shape {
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

function createBackArcGeometry(points: Vector3[], tubeRadius: number): TubeGeometry {
  const curve = new CatmullRomCurve3(points, false);
  return new TubeGeometry(curve, 56, tubeRadius, 8, false);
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

function drawBrowserCardTexture(
  ctx: CanvasRenderingContext2D,
  key: SessionKey,
  palette: PaletteHex,
  decision: ApproveDecision,
  isActive: boolean
): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const isLight = palette.isLight;
  const spec = BROWSER_CARD_SPECS[key];

  // Resolve semantic accent tone (wallet.com shifts amber -> sea-glass on approve, crimson on deny).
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
  traceRoundedRect(ctx, 4, 4, w - 8, h - 8, 30);
  ctx.clip();

  // Frosted-glass surface backing: bright crisp glass when active, cool desaturated glass when inactive.
  if (isActive) {
    ctx.fillStyle = isLight ? "rgba(252, 254, 255, 0.94)" : "rgba(12, 23, 29, 0.86)";
  } else {
    ctx.fillStyle = isLight ? "rgba(224, 233, 238, 0.82)" : "rgba(15, 23, 28, 0.78)";
  }
  ctx.fillRect(0, 0, w, h);

  // Subtle diagonal optical glass sheen (+ soft semantic corner wash only on active cards).
  const sheenGrad = ctx.createLinearGradient(0, 0, w, h);
  if (isActive) {
    if (isLight) {
      sheenGrad.addColorStop(0, "rgba(255, 255, 255, 0.78)");
      sheenGrad.addColorStop(0.55, "rgba(232, 242, 245, 0.16)");
      sheenGrad.addColorStop(1, colorToRgba(toneColor, 0.12));
    } else {
      sheenGrad.addColorStop(0, "rgba(255, 255, 255, 0.1)");
      sheenGrad.addColorStop(0.55, "rgba(255, 255, 255, 0.02)");
      sheenGrad.addColorStop(1, colorToRgba(toneColor, 0.16));
    }
  } else if (isLight) {
    sheenGrad.addColorStop(0, "rgba(255, 255, 255, 0.34)");
    sheenGrad.addColorStop(1, "rgba(166, 184, 192, 0.12)");
  } else {
    sheenGrad.addColorStop(0, "rgba(210, 228, 236, 0.045)");
    sheenGrad.addColorStop(1, "rgba(90, 114, 124, 0.04)");
  }
  ctx.fillStyle = sheenGrad;
  ctx.fillRect(0, 0, w, h);

  // Crisp top micro-header: 3 tiny tasteful window dots top-left + ultra-faint hairline separator.
  const dotY = 26;
  const dotColors = isActive
    ? isLight
      ? ["rgba(225, 29, 72, 0.45)", "rgba(217, 119, 6, 0.45)", "rgba(13, 148, 136, 0.52)"]
      : ["rgba(255, 124, 124, 0.56)", "rgba(242, 185, 116, 0.56)", "rgba(123, 232, 204, 0.64)"]
    : isLight
      ? ["rgba(84, 102, 112, 0.24)", "rgba(84, 102, 112, 0.2)", "rgba(84, 102, 112, 0.16)"]
      : ["rgba(148, 168, 176, 0.24)", "rgba(148, 168, 176, 0.2)", "rgba(148, 168, 176, 0.16)"];
  for (let i = 0; i < 3; i += 1) {
    ctx.fillStyle = dotColors[i]!;
    ctx.beginPath();
    ctx.arc(30 + i * 16, dotY, 4.2, 0, Math.PI * 2);
    ctx.fill();
  }

  const sepGrad = ctx.createLinearGradient(20, 0, w - 20, 0);
  const sepPeak = isActive
    ? isLight
      ? "rgba(11, 24, 30, 0.11)"
      : "rgba(255, 255, 255, 0.12)"
    : isLight
      ? "rgba(11, 24, 30, 0.06)"
      : "rgba(255, 255, 255, 0.06)";
  sepGrad.addColorStop(0, "rgba(255, 255, 255, 0)");
  sepGrad.addColorStop(0.12, sepPeak);
  sepGrad.addColorStop(0.88, sepPeak);
  sepGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.strokeStyle = sepGrad;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(20, 44);
  ctx.lineTo(w - 20, 44);
  ctx.stroke();

  // Main row center positioned harmoniously between micro-header (y=44) and bottom accent sheen (y=164).
  const cy = 109;

  // Soft radial glow behind the right-side status indicator on active cards.
  if (isActive) {
    const rightGlow = ctx.createRadialGradient(w - 48, cy, 4, w - 48, cy, 140);
    rightGlow.addColorStop(0, colorToRgba(toneColor, isLight ? 0.16 : 0.26));
    rightGlow.addColorStop(1, colorToRgba(toneColor, 0));
    ctx.fillStyle = rightGlow;
    ctx.fillRect(0, 44, w, h - 44);
  }

  // Soft top specular highlight hairline across the inner top bevel.
  const topHighlight = ctx.createLinearGradient(28, 0, w - 28, 0);
  topHighlight.addColorStop(0, "rgba(255, 255, 255, 0)");
  topHighlight.addColorStop(
    0.5,
    isActive
      ? isLight
        ? "rgba(255, 255, 255, 0.9)"
        : "rgba(255, 255, 255, 0.28)"
      : isLight
        ? "rgba(255, 255, 255, 0.4)"
        : "rgba(255, 255, 255, 0.1)"
  );
  topHighlight.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.strokeStyle = topHighlight;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(28, 7);
  ctx.lineTo(w - 28, 7);
  ctx.stroke();

  // Main row: bold emoji + clean domain.
  const emojiFont = '38px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif';
  const domainFont = '700 40px "Inter", "Segoe UI", system-ui, -apple-system, sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";

  ctx.save();
  ctx.font = emojiFont;
  if (!isActive) {
    ctx.globalAlpha = 0.68;
    ctx.filter = "grayscale(72%)";
  } else if (isLight) {
    ctx.shadowColor = "rgba(11, 24, 30, 0.2)";
    ctx.shadowBlur = 2.5;
  }
  ctx.fillStyle = isLight ? "#0b161c" : "#f5fbfa";
  ctx.fillText(spec.emoji, 32, cy + 1);
  ctx.restore();

  ctx.font = domainFont;
  ctx.fillStyle = isActive
    ? isLight
      ? "#0b161c"
      : "#f5fbfa"
    : isLight
      ? "rgba(44, 64, 74, 0.78)"
      : "rgba(196, 212, 220, 0.82)";
  const maxDomainW = key === "approve" && decision !== "pending" ? w - 198 : w - 166;
  ctx.fillText(spec.domain, 88, cy + 1, maxDomainW);

  // Right: crisp ✓ / ✕ pill on wallet.com when approved/denied, otherwise glowing status dot (muted when inactive).
  if (key === "approve" && (decision === "approved" || decision === "denied")) {
    const pillW = 60;
    const pillH = 44;
    const pillX = w - 28 - pillW;
    const pillY = cy - pillH * 0.5;
    const iconCx = pillX + pillW * 0.5;

    traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 22);
    ctx.fillStyle = colorToRgba(toneColor, isActive ? (isLight ? 0.16 : 0.26) : 0.1);
    ctx.fill();
    ctx.strokeStyle = colorToRgba(toneColor, isActive ? (isLight ? 0.62 : 0.78) : 0.3);
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.strokeStyle = isActive
      ? isLight
        ? colorToRgba(toneColor, 1)
        : "#f5fbfa"
      : isLight
        ? "rgba(64, 82, 92, 0.55)"
        : "rgba(176, 194, 202, 0.55)";
    ctx.lineWidth = 3.5;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    if (decision === "approved") {
      ctx.beginPath();
      ctx.moveTo(iconCx - 8.5, cy + 0.5);
      ctx.lineTo(iconCx - 2, cy + 7);
      ctx.lineTo(iconCx + 9, cy - 6.5);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.moveTo(iconCx - 7, cy - 7);
      ctx.lineTo(iconCx + 7, cy + 7);
      ctx.moveTo(iconCx + 7, cy - 7);
      ctx.lineTo(iconCx - 7, cy + 7);
      ctx.stroke();
    }
  } else {
    const dotX = w - 42;
    if (isActive) {
      const dotGlow = ctx.createRadialGradient(dotX, cy, 2, dotX, cy, 26);
      dotGlow.addColorStop(0, colorToRgba(toneColor, isLight ? 0.54 : 0.78));
      dotGlow.addColorStop(1, colorToRgba(toneColor, 0));
      ctx.fillStyle = dotGlow;
      ctx.beginPath();
      ctx.arc(dotX, cy, 26, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = colorToRgba(toneColor, 1);
      ctx.beginPath();
      ctx.arc(dotX, cy, 8.8, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
      ctx.beginPath();
      ctx.arc(dotX - 2.4, cy - 2.4, 2.4, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = isLight ? "rgba(116, 136, 146, 0.42)" : "rgba(130, 150, 160, 0.36)";
      ctx.beginPath();
      ctx.arc(dotX, cy, 7.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // One whisper-subtle translucent accent line/sheen beneath the main row so the card feels crafted and tactile.
  const accentLineGrad = ctx.createLinearGradient(30, 0, w - 30, 0);
  if (isActive) {
    accentLineGrad.addColorStop(0, colorToRgba(toneColor, 0));
    accentLineGrad.addColorStop(0.18, colorToRgba(toneColor, isLight ? 0.34 : 0.46));
    accentLineGrad.addColorStop(0.55, colorToRgba(toneColor, isLight ? 0.42 : 0.56));
    accentLineGrad.addColorStop(1, colorToRgba(toneColor, 0));
  } else {
    const muteCol = isLight ? "rgba(96, 116, 126, 0.14)" : "rgba(156, 176, 184, 0.12)";
    accentLineGrad.addColorStop(0, "rgba(156, 176, 184, 0)");
    accentLineGrad.addColorStop(0.4, muteCol);
    accentLineGrad.addColorStop(1, "rgba(156, 176, 184, 0)");
  }
  ctx.strokeStyle = accentLineGrad;
  ctx.lineWidth = isActive ? 2.5 : 1.5;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(32, h - 22);
  ctx.lineTo(w - 32, h - 22);
  ctx.stroke();

  // Delicate inner specular hairline border with subtle semantic tint when active.
  traceRoundedRect(ctx, 5, 5, w - 10, h - 10, 29);
  ctx.strokeStyle = isActive
    ? isLight
      ? colorToRgba(toneColor, 0.24)
      : colorToRgba(toneColor, 0.32)
    : isLight
      ? "rgba(11, 24, 30, 0.09)"
      : "rgba(255, 255, 255, 0.08)";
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
    float radial = exp(-r * r * 3.3) * (1.0 - smoothstep(0.1, 1.0, r));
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
  uniform float uSharpness;
  varying float vAlpha;
  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float soft = 1.0 - smoothstep(uSharpness, 0.5, d);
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

  function createFallbackController(): PortalSceneController {
    container.dataset.webgl = "off";
    return {
      setState: () => {},
      setScrollProgress: () => {},
      setTheme: () => {},
      triggerApproveBurst: () => {},
      resize: () => {},
      destroy: () => {
        delete container.dataset.webgl;
      },
    };
  }

  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    delete container.dataset.webgl;
  } catch {
    // Graceful in-flow fallback when WebGL is unavailable in headless/restricted browsers.
    return createFallbackController();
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
  // Subtle 3/4 architectural angle so the extruded wings frame the open portal with clear separation.
  gatewayGroup.rotation.y = 0.44;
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
    depth: 0.088,
    bevelEnabled: true,
    bevelThickness: 0.019,
    bevelSize: 0.013,
    bevelSegments: 3,
  };

  const wingedHMeshGroup = new Group();
  for (const poly of WINGED_H_ACCENT_POLYGONS) {
    const geom = new ExtrudeGeometry(shapeFromSvgPolygon(poly), wingExtrudeOpts);
    geom.translate(0, 0, -0.044);
    wingedHMeshGroup.add(new Mesh(geom, wingAccentMat));
  }
  for (const poly of WINGED_H_CONTRAST_POLYGONS) {
    const geom = new ExtrudeGeometry(shapeFromSvgPolygon(poly), {
      ...wingExtrudeOpts,
      depth: 0.072,
      bevelThickness: 0.014,
      bevelSize: 0.009,
    });
    geom.translate(0, 0, -0.036);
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

  const globeCoreMesh = new Mesh(new SphereGeometry(0.33, 36, 28), globeFresnelMat);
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
  const equatorRing = new Mesh(new TorusGeometry(0.34, 0.013, 12, 56), meridianMat);
  equatorRing.rotation.x = Math.PI * 0.5;
  const primeMeridian = new Mesh(new TorusGeometry(0.34, 0.012, 12, 56), meridianMat);
  const crossMeridian = new Mesh(new TorusGeometry(0.34, 0.012, 12, 56), meridianMat);
  crossMeridian.rotation.y = Math.PI * 0.5;
  const upperLat = new Mesh(new TorusGeometry(0.26, 0.0095, 10, 44), meridianMat);
  upperLat.rotation.x = Math.PI * 0.5;
  upperLat.position.y = 0.2;
  const lowerLat = new Mesh(new TorusGeometry(0.26, 0.0095, 10, 44), meridianMat);
  lowerLat.rotation.x = Math.PI * 0.5;
  lowerLat.position.y = -0.2;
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
  const outerGimbal = new Mesh(new TorusGeometry(0.45, 0.012, 14, 72), outerGimbalMat);
  globePortalGroup.add(outerGimbal);

  const AMBER_ORBIT_TILT_X = 0.48;
  const AMBER_ORBIT_TILT_Y = 0.28;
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
  const amberOrbitRing = new Mesh(new TorusGeometry(0.52, 0.014, 12, 72), amberOrbitMat);
  amberOrbitGroup.add(amberOrbitRing);

  // Crisp pulsing red impact ripple rings on the front face of the crimson Globe shield on deflect/block.
  const blockImpactGroup = new Group();
  blockImpactGroup.position.set(GATE_POS.x - 0.31, GATE_POS.y, GATE_POS.z + 0.06);
  blockImpactGroup.rotation.y = 0.58;
  blockImpactGroup.visible = false;
  worldRig.add(blockImpactGroup);

  const rippleGeom = new TorusGeometry(0.28, 0.013, 10, 56);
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
    emissiveIntensity: isLight ? 0.12 : 0.24,
    metalness: 0.62,
    roughness: 0.24,
    clearcoat: 0.65,
    clearcoatRoughness: 0.2,
    transparent: true,
    opacity: isLight ? 0.28 : 0.38,
  });

  const latitudeMat = new MeshStandardMaterial({
    color: palette.accent,
    emissive: palette.accentDeep,
    emissiveIntensity: isLight ? 0.12 : 0.22,
    metalness: 0.6,
    roughness: 0.26,
    transparent: true,
    opacity: isLight ? 0.22 : 0.32,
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

  // Back-hemisphere architectural framing arcs strictly behind and flanking the browser cards
  // (z <= -0.10 everywhere, zero wires crossing in front of OR dead-center behind card text!).
  const backArcRadius = SPHERE_RADIUS - 0.005;
  for (const azimuth of [-1.14, 1.14] as const) {
    const pts: Vector3[] = [];
    const steps = 32;
    const latRange = 1.38;
    for (let s = 0; s <= steps; s += 1) {
      const lat = -latRange + (s / steps) * latRange * 2;
      const cosLat = Math.cos(lat);
      pts.push(
        new Vector3(
          backArcRadius * cosLat * Math.sin(azimuth),
          backArcRadius * Math.sin(lat),
          -backArcRadius * cosLat * Math.cos(azimuth)
        )
      );
    }
    const backMeridian = new Mesh(createBackArcGeometry(pts, 0.0085), ribMat);
    backMeridian.renderOrder = 1;
    sphereStructureGroup.add(backMeridian);
  }

  // Machined top & bottom polar cap rings + hub discs at y = +-1.42 (safely clear above/below all cards).
  const polarRingGeom = new TorusGeometry(0.14, 0.011, 10, 36);
  const polarDiscGeom = new CylinderGeometry(0.135, 0.145, 0.018, 32);
  const polarPinGeom = new CylinderGeometry(0.038, 0.044, 0.026, 24);
  for (const sign of [1, -1] as const) {
    const polarRing = new Mesh(polarRingGeom, apertureCollarMat);
    polarRing.rotation.x = Math.PI * 0.5;
    polarRing.position.y = sign * (SPHERE_RADIUS - 0.008);
    polarRing.renderOrder = 1;

    const polarDisc = new Mesh(polarDiscGeom, polarCapMat);
    polarDisc.position.y = sign * SPHERE_RADIUS;
    polarDisc.renderOrder = 1;

    const polarPin = new Mesh(polarPinGeom, ribMat);
    polarPin.position.y = sign * (SPHERE_RADIUS + 0.008);
    polarPin.renderOrder = 1;

    sphereStructureGroup.add(polarRing, polarDisc, polarPin);
  }

  // Subtle back-hemisphere upper & lower polar latitude arcs (y = +-1.08, strictly behind and clear of cards).
  const latY = 1.08;
  const latR = Math.sqrt(backArcRadius * backArcRadius - latY * latY);
  for (const sign of [1, -1] as const) {
    const latPts: Vector3[] = [];
    const latSteps = 28;
    const latMargin = 0.28;
    for (let s = 0; s <= latSteps; s += 1) {
      const theta = latMargin + (s / latSteps) * (Math.PI - latMargin * 2);
      latPts.push(
        new Vector3(latR * Math.cos(theta), sign * latY, -latR * Math.sin(theta))
      );
    }
    const backLatArc = new Mesh(createBackArcGeometry(latPts, 0.008), latitudeMat);
    backLatArc.renderOrder = 1;
    sphereStructureGroup.add(backLatArc);
  }

  // Sleek entrance aperture collar on the -X face of the sphere facing the Winged-H Globe Portal.
  const apertureCollarPrimary = new Mesh(
    new TorusGeometry(0.45, 0.017, 14, 64),
    apertureCollarMat
  );
  apertureCollarPrimary.rotation.y = Math.PI * 0.5;
  apertureCollarPrimary.position.set(-1.34, 0, 0);
  apertureCollarPrimary.renderOrder = 1;

  const apertureCollarBevel = new Mesh(
    new TorusGeometry(0.39, 0.0095, 12, 56),
    ribMat
  );
  apertureCollarBevel.rotation.y = Math.PI * 0.5;
  apertureCollarBevel.position.set(-1.375, 0, 0);
  apertureCollarBevel.renderOrder = 1;

  sphereStructureGroup.add(apertureCollarPrimary, apertureCollarBevel);

  // Crisp outer rim Fresnel glass shell (crystal-clear center, sculpted optical rim, zero front wires).
  const shellUniforms = {
    uColor: { value: palette.accent.clone() },
    uPower: { value: 3.6 },
    uOpacity: { value: isLight ? 0.21 : 0.25 },
    uSheenOpacity: { value: isLight ? 0.065 : 0.08 },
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
  cardCastLight.position.set(SPHERE_CENTER.x + 0.96, PANE_ANCHORS.read.y * 0.72, 0.08);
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
  // Curved spherical cap hugging the opposite inner wall at r = 1.38 inside R = 1.42.
  const castGlowPatch = new Mesh(
    new SphereGeometry(
      1.38,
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
    activeTexture: CanvasTexture;
    activeCtx: CanvasRenderingContext2D | null;
    mutedTexture: CanvasTexture;
    mutedCtx: CanvasRenderingContext2D | null;
    showingActive: boolean;
    basePos: Vector3;
    targetScale: number;
    currentScale: number;
    currentZOffset: number;
    activeMix: number;
  }

  const paneRigs: Record<SessionKey, PaneRig> = {} as Record<SessionKey, PaneRig>;
  const paneHitMeshes: Mesh[] = [];
  // Goldilocks card footprint: 1.24 x 0.46 (r = 0.08) with flush 1.20 x 0.44 front face.
  const paneGeom = new ExtrudeGeometry(roundedRectShape(1.24, 0.46, 0.08), {
    depth: 0.032,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.011,
    bevelSegments: 2,
  });
  paneGeom.translate(0, 0, -0.016);

  // Flush front plane matching 512x188 CanvasTexture aspect ratio (1.20 / 0.44 = 2.727).
  const paneFaceGeom = new PlaneGeometry(1.2, 0.44);
  const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  // Thin specular rim hugging the exact beveled edge of the glass pane.
  const paneEdgePoints = roundedRectShape(1.262, 0.482, 0.087).getPoints(28);
  const paneRimCurve = new CatmullRomCurve3(
    paneEdgePoints.map((p: Vector2) => new Vector3(p.x, p.y, 0.018)),
    true
  );
  const paneRimGeom = new TubeGeometry(paneRimCurve, 64, 0.0065, 8, true);

  const mutedGlassColor = new Color(isLight ? "#d6e2e7" : "#111b20");

  for (const key of ["read", "approve", "block"] as const) {
    const g = new Group();
    g.position.copy(PANE_ANCHORS[key]);
    g.rotation.y = -0.22;

    const isInitiallyActive = key === "read";
    const glassMat = new MeshPhysicalMaterial({
      color: isInitiallyActive ? palette.glass.clone() : mutedGlassColor.clone(),
      emissive: palette.accent.clone(),
      emissiveIntensity: isInitiallyActive ? (isLight ? 0.15 : 0.26) : 0.0,
      metalness: 0.12,
      roughness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.1,
      transparent: true,
      opacity: isInitiallyActive ? (isLight ? 0.86 : 0.62) : isLight ? 0.24 : 0.15,
    });

    const rimMat = new MeshStandardMaterial({
      color: palette.accent,
      emissive: palette.accent,
      emissiveIntensity: isInitiallyActive ? 0.45 : 0.04,
      metalness: 0.55,
      roughness: 0.22,
      transparent: true,
      opacity: isInitiallyActive ? 0.78 : 0.12,
    });

    // Dual High-DPI 512x188 CanvasTextures (crisp active vs cool desaturated muted/inactive).
    const activeCanvas = document.createElement("canvas");
    activeCanvas.width = 512;
    activeCanvas.height = 188;
    const activeCtx = activeCanvas.getContext("2d");
    if (activeCtx) {
      drawBrowserCardTexture(activeCtx, key, palette, "pending", true);
    }
    const activeTexture = new CanvasTexture(activeCanvas);
    activeTexture.colorSpace = SRGBColorSpace;
    activeTexture.anisotropy = maxAnisotropy;
    activeTexture.needsUpdate = true;

    const mutedCanvas = document.createElement("canvas");
    mutedCanvas.width = 512;
    mutedCanvas.height = 188;
    const mutedCtx = mutedCanvas.getContext("2d");
    if (mutedCtx) {
      drawBrowserCardTexture(mutedCtx, key, palette, "pending", false);
    }
    const mutedTexture = new CanvasTexture(mutedCanvas);
    mutedTexture.colorSpace = SRGBColorSpace;
    mutedTexture.anisotropy = maxAnisotropy;
    mutedTexture.needsUpdate = true;

    const faceMat = new MeshBasicMaterial({
      map: isInitiallyActive ? activeTexture : mutedTexture,
      transparent: true,
      opacity: isInitiallyActive ? 1.0 : 0.56,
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
    faceMesh.position.z = 0.0295;
    faceMesh.renderOrder = 2;

    g.add(paneMesh, rimMesh, faceMesh);
    sanctuaryGroup.add(g);

    paneRigs[key] = {
      group: g,
      glassMat,
      rimMat,
      faceMat,
      activeTexture,
      activeCtx,
      mutedTexture,
      mutedCtx,
      showingActive: isInitiallyActive,
      basePos: PANE_ANCHORS[key].clone(),
      targetScale: isInitiallyActive ? 1.12 : 0.83,
      currentScale: isInitiallyActive ? 1.12 : 0.83,
      currentZOffset: isInitiallyActive ? 0.26 : -0.26,
      activeMix: isInitiallyActive ? 1 : 0,
    };
  }

  function redrawCardTexture(key: SessionKey): void {
    const rig = paneRigs[key];
    if (rig.activeCtx) {
      drawBrowserCardTexture(rig.activeCtx, key, palette, approveDecision, true);
      rig.activeTexture.needsUpdate = true;
    }
    if (rig.mutedCtx) {
      drawBrowserCardTexture(rig.mutedCtx, key, palette, approveDecision, false);
      rig.mutedTexture.needsUpdate = true;
    }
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
    const rad = 0.4 + seeded(i * 3 + 3) * 0.88;
    const bx = SPHERE_CENTER.x + Math.sin(phi) * Math.cos(theta) * rad;
    const by = Math.cos(phi) * rad;
    const bz = Math.sin(phi) * Math.sin(theta) * rad;
    ambientBase[i * 3] = bx;
    ambientBase[i * 3 + 1] = by;
    ambientBase[i * 3 + 2] = bz;
    ambientPos[i * 3] = bx;
    ambientPos[i * 3 + 1] = by;
    ambientPos[i * 3 + 2] = bz;
    ambientSize[i] = 1.2 + seeded(i * 5 + 7) * 2.1;
    ambientAlpha[i] = (isLight ? 0.14 : 0.22) + seeded(i * 7 + 2) * (isLight ? 0.22 : 0.42);
    ambientPhase[i] = seeded(i * 11 + 4) * Math.PI * 2;
  }

  const ambientGeom = new BufferGeometry();
  ambientGeom.setAttribute("position", new BufferAttribute(ambientPos, 3));
  ambientGeom.setAttribute("aSize", new BufferAttribute(ambientSize, 1));
  ambientGeom.setAttribute("aAlpha", new BufferAttribute(ambientAlpha, 1));

  const ambientUniforms = {
    uColor: { value: palette.accent.clone() },
    uPixelRatio: { value: renderer.getPixelRatio() },
    uSharpness: { value: isLight ? 0.24 : 0.06 },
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

  // Active agent-to-portal-to-browser particle stream (84 orbs for lush 3-stage Approve flow).
  const streamCount = 84;
  const streamPos = new Float32Array(streamCount * 3);
  const streamSize = new Float32Array(streamCount);
  const streamAlpha = new Float32Array(streamCount);
  const streamMeta = Array.from({ length: streamCount }, (_, i) => ({
    t: i / streamCount,
    speed: 0.24 + seeded(i * 13 + 1) * 0.12,
    spreadY: (seeded(i * 17 + 2) - 0.5) * 0.22,
    spreadZ: (seeded(i * 19 + 3) - 0.5) * 0.24,
    orbitRadius: 0.48 + seeded(i * 23 + 5) * 0.08,
    deflectY: (seeded(i * 29 + 6) - 0.5) * 1.85,
    deflectZ: (seeded(i * 31 + 7) - 0.5) * 1.45,
    baseSize: 2.5 + seeded(i * 37 + 8) * 2.5,
  }));

  const streamGeom = new BufferGeometry();
  streamGeom.setAttribute("position", new BufferAttribute(streamPos, 3));
  streamGeom.setAttribute("aSize", new BufferAttribute(streamSize, 1));
  streamGeom.setAttribute("aAlpha", new BufferAttribute(streamAlpha, 1));

  const streamUniforms = {
    uColor: { value: palette.accent.clone() },
    uPixelRatio: { value: renderer.getPixelRatio() },
    uSharpness: { value: isLight ? 0.26 : 0.06 },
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
  const whiteColor = new Color(0xffffff);
  const lightAmberOrbColor = new Color("#d98c16");
  const raycaster = new Raycaster();
  const pointerNdc = new Vector2();
  let dragMoved = false;
  let pointerDownPane: SessionKey | null = null;
  let hoveredPane: SessionKey | null = null;

  // Match CSS `@media (max-width: 640px)` exactly so mobile downward approve flow and bottom callout dock stay in lockstep.
  function isCompactViewport(): boolean {
    if (typeof window.matchMedia === "function") {
      return window.matchMedia("(max-width: 640px)").matches;
    }
    return window.innerWidth <= 640;
  }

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
    const isMobileCompact = isCompactViewport();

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
      targetDragYaw = MathUtils.clamp(dragBaseYaw + dx * 0.0042, -0.38, 0.38);
      targetDragPitch = MathUtils.clamp(dragBasePitch + dy * 0.0032, -0.24, 0.24);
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

  function cleanupScene(clearWebglAttr: boolean): void {
    if (destroyed) {
      if (clearWebglAttr) {
        delete container.dataset.webgl;
      }
      return;
    }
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
    container.classList.remove("is-orbiting");
    container.style.cursor = "";
    window.removeEventListener("resize", resize);
    resizeObserver?.disconnect();

    // Dispose every geometry, material, and texture across the scene graph (tolerates partial init).
    const disposedGeometries = new Set<BufferGeometry>();
    const disposedMaterials = new Set<Material>();
    const disposedTextures = new Set<Texture>();

    const disposeMaterial = (mat: Material) => {
      if (disposedMaterials.has(mat)) return;
      disposedMaterials.add(mat);
      if ("map" in mat && mat.map instanceof Texture && !disposedTextures.has(mat.map)) {
        disposedTextures.add(mat.map);
        mat.map.dispose();
      }
      mat.dispose();
    };

    scene.traverse((obj) => {
      if (obj instanceof Mesh || obj instanceof Points) {
        if (obj.geometry instanceof BufferGeometry && !disposedGeometries.has(obj.geometry)) {
          disposedGeometries.add(obj.geometry);
          obj.geometry.dispose();
        }
        if (Array.isArray(obj.material)) {
          for (const m of obj.material) {
            if (m instanceof Material) disposeMaterial(m);
          }
        } else if (obj.material instanceof Material) {
          disposeMaterial(obj.material);
        }
      }
    });

    for (const key of ["read", "approve", "block"] as const) {
      const rig = paneRigs[key];
      if (!rig) continue;
      for (const tex of [rig.activeTexture, rig.mutedTexture]) {
        if (tex && !disposedTextures.has(tex)) {
          disposedTextures.add(tex);
          tex.dispose();
        }
      }
    }

    try {
      renderer.forceContextLoss();
    } catch {
      // Ignore context-loss errors if context was already dropped.
    }
    try {
      renderer.dispose();
    } catch {
      // Ignore dispose errors on partial WebGL state.
    }
    renderer.domElement.remove();
    if (clearWebglAttr) {
      delete container.dataset.webgl;
    }
  }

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
    const behavior = getBehavior();
    // Keep bokeh particles crisp and clean in Light mode (golden amber instead of muddy rust-brown).
    if (isLight) {
      if (behavior === "approve") {
        streamUniforms.uColor.value.copy(lightAmberOrbColor);
      } else {
        tempToneColor.copy(currentToneColor).lerp(whiteColor, 0.16);
        streamUniforms.uColor.value.copy(tempToneColor);
      }
    } else {
      streamUniforms.uColor.value.copy(currentToneColor);
    }

    const stateBlend = reducedMotion ? 1 : Math.min(1, dt * 7);
    const isMobileCompact = isCompactViewport();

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

    // Pronounced active grow (1.12) vs muted/disabled inactive shrink (0.83) + deeper Z recess (-0.26).
    for (const key of ["read", "approve", "block"] as const) {
      const rig = paneRigs[key];
      const isActive = key === activeKey;
      const isHovered = hoveredPane === key && !isActive;
      rig.activeMix += ((isActive ? 1 : 0) - rig.activeMix) * stateBlend;
      const m = rig.activeMix;

      // Swap crisp active texture vs desaturated muted/disabled texture cleanly.
      const wantActiveTex = isActive || isHovered;
      if (rig.showingActive !== wantActiveTex) {
        rig.showingActive = wantActiveTex;
        rig.faceMat.map = wantActiveTex ? rig.activeTexture : rig.mutedTexture;
        rig.faceMat.needsUpdate = true;
      }

      rig.targetScale = isActive ? 1.12 : isHovered ? 0.89 : 0.83;
      rig.currentScale += (rig.targetScale - rig.currentScale) * stateBlend;
      if (isMobileCompact) {
        // Gentle uniform scale + flatter angle on mobile so cards stay crisp inside the sphere with zero overlap.
        rig.group.scale.setScalar(rig.currentScale * 1.03);
        rig.group.rotation.y = MathUtils.lerp(-0.12, -0.04, m);
      } else {
        rig.group.scale.setScalar(rig.currentScale);
        rig.group.rotation.y = -0.22;
      }

      const targetZOffset = isActive ? 0.26 : -0.26;
      rig.currentZOffset += (targetZOffset - rig.currentZOffset) * stateBlend;
      const bob = reducedMotion ? 0 : Math.sin(elapsed * 0.9 + rig.basePos.y) * 0.02;
      rig.group.position.z = rig.basePos.z + rig.currentZOffset + bob;

      tempToneColor.copy(palette.accent).lerp(currentToneColor, m);

      // Active card glows with bright frosted glass; inactive cards recess into legible muted cool glass.
      rig.glassMat.color.copy(mutedGlassColor).lerp(palette.glass, m);
      rig.glassMat.emissive.copy(tempToneColor);
      rig.glassMat.emissiveIntensity = MathUtils.lerp(0.0, isLight ? 0.16 : 0.28, m);
      rig.glassMat.opacity = MathUtils.lerp(isLight ? 0.28 : 0.2, isLight ? 0.88 : 0.64, m);

      // Thin specular edge highlight brightens on active card and recedes softly on inactive cards.
      rig.rimMat.color.copy(mutedGlassColor).lerp(tempToneColor, m);
      rig.rimMat.emissive.copy(tempToneColor);
      rig.rimMat.emissiveIntensity = MathUtils.lerp(0.03, isLight ? 0.48 : 0.62, m);
      rig.rimMat.opacity = MathUtils.lerp(isHovered ? 0.36 : 0.16, isLight ? 0.78 : 0.84, m);

      // Active card texture renders at full razor-sharp opacity; inactive cards dim to legible 0.56 disabled state.
      rig.faceMat.opacity = MathUtils.lerp(isHovered ? 0.74 : 0.56, 1.0, m);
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
    cardCastLight.position.set(SPHERE_CENTER.x + 0.96, castGlowCurrentY, castGlowCurrentZ);
    // Pivot curved glow patch along the opposite inner wall (r = 1.38 inside R = 1.42).
    castGlowPivot.rotation.z = Math.atan2(castGlowCurrentY, 1.38);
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

    const orbScale = (isMobileCompact ? 0.68 : 1.0) * (isLight ? 0.76 : 1.0);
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
        // 3-Stage Amber Approval Flow:
        //   Stage 1 (0.00..0.32): Executor -> Winged-H Globe entry
        //   Stage 2 (0.32..0.64): Smooth orbit around glowing amber Globe (r = 0.48..0.56)
        //   Stage 3 (0.64..1.00): Desktop/tablet peels UP out of globe top into gateTop (y = +1.06);
        //     mobile (<=640px) peels DOWN out of globe bottom into the bottom-docked callout leader!
        const r = m.orbitRadius;
        const entryX = GATE_POS.x - r * AMBER_ORBIT_COS_Y;
        const entryY = GATE_POS.y;
        const entryZ = GATE_POS.z + r * AMBER_ORBIT_SIN_Y;

        const peelSign = isMobileCompact ? -1 : 1;
        const peelTarget = isMobileCompact ? GATE_BOTTOM_ANCHOR_MOBILE : GATE_TOP_ANCHOR;
        const peelY1 = peelSign * r * AMBER_ORBIT_COS_X;
        const peelZ1 = peelSign * r * AMBER_ORBIT_SIN_X;
        const peelX = GATE_POS.x + peelZ1 * AMBER_ORBIT_SIN_Y;
        const peelY = GATE_POS.y + peelY1;
        const peelZ = GATE_POS.z + peelZ1 * AMBER_ORBIT_COS_Y;

        if (m.t < 0.32) {
          const u = m.t / 0.32;
          const ease = u * u * (3 - 2 * u);
          x = MathUtils.lerp(aPos.x, entryX, u);
          y = MathUtils.lerp(aPos.y, entryY, ease) + m.spreadY * 0.7 * (1 - u);
          z = MathUtils.lerp(aPos.z, entryZ, ease) + m.spreadZ * 0.7 * (1 - u);
          alpha = 0.96;
          sizeMult = 1.24;
        } else if (m.t < 0.64) {
          const u = (m.t - 0.32) / 0.32;
          // Sweep 1.25 turns from left entry (PI) to top exit (+PI/2) or mobile bottom exit (-PI/2).
          const ang = Math.PI - peelSign * u * Math.PI * 2.5;
          const cx = Math.cos(ang) * r;
          const cy = Math.sin(ang) * r;
          const y1 = cy * AMBER_ORBIT_COS_X;
          const z1 = cy * AMBER_ORBIT_SIN_X;
          x = GATE_POS.x + cx * AMBER_ORBIT_COS_Y + z1 * AMBER_ORBIT_SIN_Y;
          y = GATE_POS.y + y1;
          z = GATE_POS.z - cx * AMBER_ORBIT_SIN_Y + z1 * AMBER_ORBIT_COS_Y;
          alpha = 1.0;
          sizeMult = 1.44;
        } else {
          const u = (m.t - 0.64) / 0.36;
          // Crisp peel out of the globe straight into the Approve / Deny callout leader!
          const peelEase = 1 - Math.pow(1 - u, 1.35);
          const arch = Math.sin(u * Math.PI);
          x = MathUtils.lerp(peelX, peelTarget.x, peelEase) + m.spreadY * arch * 0.28;
          y = MathUtils.lerp(peelY, peelTarget.y + peelSign * 0.04, peelEase);
          z = MathUtils.lerp(peelZ, peelTarget.z, peelEase) + m.spreadZ * arch * 0.22;
          alpha = u < 0.84 ? 1.0 : MathUtils.lerp(1.0, 0.2, (u - 0.84) / 0.16);
          sizeMult = MathUtils.lerp(1.48, 1.14, u);
        }
      } else {
        // High-contrast red stream striking the front shield face and ricocheting sharply back left.
        if (m.t < 0.4) {
          const u = m.t / 0.4;
          x = MathUtils.lerp(aPos.x, GATE_POS.x - 0.31, u);
          y = MathUtils.lerp(aPos.y, GATE_POS.y, u) + m.spreadY * 0.65 * (1 - u);
          z = MathUtils.lerp(aPos.z, GATE_POS.z, u) + m.spreadZ * 0.65 * (1 - u);
          alpha = 1.0;
          sizeMult = 1.38;
        } else {
          const u = (m.t - 0.4) / 0.6;
          const bounceEase = 1 - Math.pow(1 - u, 1.65);
          const dirY = m.deflectY >= 0 ? 1 : -1;
          x = GATE_POS.x - 0.31 - bounceEase * 1.92;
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
      sSizeAttr.setX(i, m.baseSize * sizeMult * orbScale * (burstTimer > 0 ? 1.25 : 1.0));
      sAlphaAttr.setX(i, isLight ? Math.min(0.82, alpha * 0.78) : alpha);
    }
    sPosAttr.needsUpdate = true;
    sSizeAttr.needsUpdate = true;
    sAlphaAttr.needsUpdate = true;

    worldRig.updateMatrixWorld(true);
    try {
      renderer.render(scene, camera);
    } catch {
      cleanupScene(false);
      container.dataset.webgl = "off";
      return;
    }

    if (onProject) {
      const projectSession = (key: SessionKey): ProjectedAnchor => {
        const rig = paneRigs[key];
        const pt = projectWorldPoint(rig.group.position);
        return {
          x: pt.x,
          y: pt.y,
          // Pass live pane scale so projected anchors stay locked to the 0.83..1.12 3D glass card range.
          scale: MathUtils.clamp(rig.currentScale, 0.82, 1.14),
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
        gate: projectWorldPoint(isMobileCompact ? GATE_LABEL_ANCHOR_MOBILE : GATE_LABEL_ANCHOR),
        gateTop: projectWorldPoint(GATE_TOP_ANCHOR),
      });
    }

    if (!reducedMotion) {
      rafId = window.requestAnimationFrame(animate);
    }
  }

  try {
    resize();
    updateTargetTone();
    hasStarted = true;
    animate(performance.now());
  } catch {
    cleanupScene(false);
    return createFallbackController();
  }
  if (destroyed) {
    return createFallbackController();
  }

  return {
    setState(nextKey: SessionKey, nextDecision: ApproveDecision) {
      if (destroyed) return;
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
      if (destroyed) return;
      scrollTarget = MathUtils.clamp(progress, 0, 1);
      if (reducedMotion) {
        scrollValue = scrollTarget;
        animate(performance.now());
      }
    },
    setTheme(nextLight: boolean) {
      if (destroyed) return;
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
      ribMat.emissiveIntensity = isLight ? 0.12 : 0.24;
      ribMat.opacity = isLight ? 0.28 : 0.38;
      latitudeMat.color.copy(palette.accent);
      latitudeMat.emissive.copy(palette.accentDeep);
      latitudeMat.emissiveIntensity = isLight ? 0.12 : 0.22;
      latitudeMat.opacity = isLight ? 0.22 : 0.32;
      const ambientAlphaAttr = ambientGeom.getAttribute("aAlpha") as BufferAttribute;
      for (let i = 0; i < ambientCount; i += 1) {
        ambientAlphaAttr.setX(
          i,
          (isLight ? 0.14 : 0.22) + seeded(i * 7 + 2) * (isLight ? 0.22 : 0.42)
        );
      }
      ambientAlphaAttr.needsUpdate = true;
      polarCapMat.color.copy(palette.obsidian);
      polarCapMat.emissive.copy(palette.accentDeep);
      polarCapMat.emissiveIntensity = isLight ? 0.1 : 0.22;
      apertureCollarMat.color.copy(palette.accent);
      apertureCollarMat.emissive.copy(palette.accent);
      apertureCollarMat.emissiveIntensity = isLight ? 0.22 : 0.42;
      apertureCollarMat.opacity = isLight ? 0.66 : 0.76;
      shellUniforms.uColor.value.copy(palette.accent);
      shellUniforms.uOpacity.value = isLight ? 0.21 : 0.25;
      shellUniforms.uSheenOpacity.value = isLight ? 0.065 : 0.08;
      castGlowMat.blending = isLight ? NormalBlending : AdditiveBlending;
      ambientUniforms.uColor.value.copy(palette.accent);
      ambientUniforms.uSharpness.value = isLight ? 0.24 : 0.06;
      ambientMat.blending = isLight ? NormalBlending : AdditiveBlending;
      streamUniforms.uSharpness.value = isLight ? 0.26 : 0.06;
      streamMat.blending = isLight ? NormalBlending : AdditiveBlending;
      mutedGlassColor.set(isLight ? "#d6e2e7" : "#111b20");
      for (const key of ["read", "approve", "block"] as const) {
        paneRigs[key].glassMat.color
          .copy(mutedGlassColor)
          .lerp(palette.glass, paneRigs[key].activeMix);
      }
      redrawAllCardTextures();
      if (reducedMotion) {
        animate(performance.now());
      }
    },
    triggerApproveBurst() {
      if (destroyed) return;
      burstTimer = 1.0;
      // Snap stream tone rapidly into sea-glass green so approved orbs fire immediately into wallet.com.
      currentToneColor.lerp(palette.accent, 0.65);
      for (let i = 0; i < streamCount; i += 1) {
        const m = streamMeta[i]!;
        // Repack particles onto the outgoing Globe -> wallet.com beam for an instant visual burst.
        if (m.t >= 0.46) {
          m.t = 0.46 + (m.t - 0.46) * 0.65;
        }
      }
    },
    resize() {
      if (destroyed) return;
      resize();
    },
    destroy() {
      cleanupScene(true);
    },
  };
}
