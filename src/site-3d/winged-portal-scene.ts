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
  BackSide,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Color,
  CylinderGeometry,
  DirectionalLight,
  DoubleSide,
  ExtrudeGeometry,
  FrontSide,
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

import {
  getBrowserCardPalette,
  getWorldMapPalette,
  readPortalPalette,
  type PortalPalette,
} from "./tokens-bridge.ts";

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

// 3D anchor coordinates: left outside (agents), center (Winged-H Globe Portal), right inside (browser panes).
const GATE_POS = new Vector3(-0.58, 0.0, 0.0);

const GATE_LABEL_ANCHOR = new Vector3(GATE_POS.x, GATE_POS.y - 0.94, GATE_POS.z);
const GATE_LABEL_ANCHOR_MOBILE = new Vector3(GATE_POS.x - 0.54, GATE_POS.y - 1.04, GATE_POS.z);
const GATE_TOP_ANCHOR = new Vector3(GATE_POS.x, GATE_POS.y + 0.92, GATE_POS.z);
const GATE_BOTTOM_ANCHOR_MOBILE = new Vector3(GATE_POS.x + 0.2, GATE_POS.y - 1.34, GATE_POS.z);

const AGENT_ANCHORS: Record<SessionKey, Vector3> = {
  read: new Vector3(-2.46, 0.9, 0.34),
  approve: new Vector3(-2.6, 0.0, 0.46),
  block: new Vector3(-2.42, -0.9, 0.28),
};

// World-map glass globe docked right into the Winged-H portal entry via a translucent optical neck.
const SPHERE_CENTER = new Vector3(1.42, 0.0, 0.0);
const SPHERE_RADIUS = 1.42;

const PANE_ANCHORS: Record<SessionKey, Vector3> = {
  read: new Vector3(1.44, 0.66, 0.14),
  approve: new Vector3(1.44, 0.0, -0.02),
  block: new Vector3(1.44, -0.66, 0.12),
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
  new Vector3(1.42, 1.5, 0.0),
  new Vector3(1.42, -1.5, 0.0),
  new Vector3(1.42, 0.0, 1.48),
  new Vector3(1.42, 0.0, -1.48),
  new Vector3(2.9, 0.0, 0.0),
  new Vector3(2.46, 1.05, 0.0),
  new Vector3(2.46, -1.05, 0.0),
  new Vector3(1.42, 1.05, 1.05),
  new Vector3(1.42, -1.05, 1.05),
  new Vector3(1.42, 1.05, -1.05),
  new Vector3(1.42, -1.05, -1.05),
  new Vector3(2.28, 0.85, 0.85),
  new Vector3(2.28, -0.85, 0.85),
  new Vector3(2.28, 0.85, -0.85),
  new Vector3(2.28, -0.85, -0.85),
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

// Simplified geographic landmass polygons in [longitude, latitude] degrees for procedural Earth texture.
const WORLD_CONTINENT_POLYGONS: readonly (readonly [number, number][])[] = [
  // North & Central America
  [
    [-166, 66], [-156, 71], [-140, 70], [-126, 70], [-110, 68], [-94, 68], [-82, 64],
    [-76, 62], [-64, 60], [-55, 52], [-64, 45], [-70, 42], [-76, 35], [-81, 25],
    [-83, 30], [-90, 29], [-97, 26], [-96, 19], [-88, 21], [-83, 15], [-82, 9],
    [-78, 8], [-84, 9], [-92, 14], [-104, 19], [-110, 24], [-117, 32], [-124, 41],
    [-125, 49], [-136, 58], [-152, 60], [-162, 56], [-166, 60],
  ],
  // Greenland
  [
    [-52, 60], [-42, 60], [-32, 68], [-20, 76], [-26, 82], [-48, 82], [-62, 76], [-56, 68],
  ],
  // South America
  [
    [-78, 9], [-72, 12], [-61, 10], [-50, 2], [-35, -6], [-38, -14], [-41, -23],
    [-52, -33], [-58, -38], [-65, -43], [-68, -54], [-74, -52], [-73, -40], [-71, -18],
    [-81, -5], [-79, 2],
  ],
  // Europe (mainland + Iberia + Italy + Greece + Scandinavia)
  [
    [-9, 37], [-9, 43], [-2, 44], [-5, 48], [2, 51], [8, 54], [10, 57], [5, 61],
    [14, 68], [28, 71], [38, 67], [46, 66], [42, 56], [38, 46], [28, 41], [23, 37],
    [18, 40], [14, 45], [16, 41], [12, 42], [9, 44], [3, 43], [-5, 36],
  ],
  // Great Britain & Ireland
  [
    [-6, 50], [1, 51], [1, 55], [-3, 58], [-6, 56], [-5, 52],
  ],
  // Africa
  [
    [-17, 15], [-13, 28], [-6, 36], [10, 37], [20, 32], [32, 31], [39, 21], [43, 12],
    [51, 11], [41, -2], [40, -15], [35, -24], [28, -33], [18, -34], [14, -22], [12, -6],
    [9, 4], [-8, 5], [-16, 11],
  ],
  // Madagascar
  [
    [44, -25], [47, -25], [50, -13], [46, -16],
  ],
  // Asia (Arabia, India, Siberia, East & SE Asia)
  [
    [27, 41], [40, 41], [45, 50], [46, 66], [66, 70], [88, 73], [116, 73], [144, 71],
    [172, 66], [162, 58], [142, 54], [136, 44], [129, 36], [121, 39], [122, 31],
    [118, 24], [108, 21], [109, 12], [103, 2], [99, 8], [97, 16], [90, 22], [80, 14],
    [77, 8], [72, 20], [66, 25], [56, 26], [59, 22], [44, 13], [35, 29], [36, 37],
  ],
  // Japan
  [
    [130, 31], [136, 34], [141, 38], [145, 44], [140, 42], [134, 35],
  ],
  // Indonesia / Borneo / New Guinea
  [
    [96, 5], [105, -6], [116, -8], [119, -4], [110, -1], [103, 1],
  ],
  [
    [109, 1], [118, 5], [118, -3], [112, -3],
  ],
  [
    [131, -2], [141, -3], [150, -10], [143, -8], [133, -4],
  ],
  // Australia
  [
    [114, -22], [122, -17], [131, -12], [137, -15], [142, -11], [146, -18], [153, -27],
    [150, -37], [140, -38], [130, -32], [115, -34], [113, -26],
  ],
  // New Zealand
  [
    [167, -46], [174, -41], [178, -37], [173, -36], [170, -43],
  ],
];

function drawWorldMapTexture(ctx: CanvasRenderingContext2D, palette: PortalPalette): void {
  const w = ctx.canvas.width;
  const h = ctx.canvas.height;
  const mapPalette = getWorldMapPalette(palette);

  ctx.clearRect(0, 0, w, h);

  const traceLandmasses = () => {
    ctx.beginPath();
    for (const poly of WORLD_CONTINENT_POLYGONS) {
      poly.forEach(([lon, lat], idx) => {
        const x = ((lon + 180) / 360) * w;
        const y = ((90 - lat) / 180) * h;
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.closePath();
    }
  };

  // Soft frosted translucent landmass fill + delicate coastline hint.
  ctx.save();
  traceLandmasses();
  ctx.fillStyle = mapPalette.landFill;
  ctx.fill();
  ctx.strokeStyle = mapPalette.landEdge;
  ctx.lineWidth = 1.2;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Clip crisp cosine-compensated stippled dot grid strictly inside the continent silhouettes.
  ctx.clip();
  ctx.fillStyle = mapPalette.landDot;
  const latStep = 3.2;
  const baseLonStep = 3.2;
  const dotRadius = 1.45;
  for (let lat = -60; lat <= 82; lat += latStep) {
    const cosLat = Math.max(0.28, Math.cos((lat * Math.PI) / 180));
    const lonStep = baseLonStep / cosLat;
    const rowOffset = (Math.round(lat / latStep) % 2) * (lonStep * 0.5);
    const py = ((90 - lat) / 180) * h;
    for (let lon = -180 + rowOffset; lon < 180; lon += lonStep) {
      const px = ((lon + 180) / 360) * w;
      ctx.beginPath();
      ctx.arc(px, py, dotRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawBrowserCardTexture(
  ctx: CanvasRenderingContext2D,
  key: SessionKey,
  palette: PortalPalette,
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

  const cardPalette = getBrowserCardPalette(palette, toneColor, isActive);

  // Clean borderless frosted tonal strip: soft gradient backing + ambient corner tint, zero perimeter borders.
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  traceRoundedRect(ctx, 2, 2, w - 4, h - 4, 30);
  ctx.clip();

  ctx.fillStyle = cardPalette.surfaceFill;
  ctx.fillRect(0, 0, w, h);

  const sheenGrad = ctx.createLinearGradient(0, 0, w, h);
  sheenGrad.addColorStop(0, cardPalette.sheenStart);
  if (cardPalette.sheenMid) {
    sheenGrad.addColorStop(0.55, cardPalette.sheenMid);
  }
  sheenGrad.addColorStop(1, cardPalette.sheenEnd);
  ctx.fillStyle = sheenGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle top-left micro window dots without any harsh divider stroke.
  const dotY = 26;
  for (let i = 0; i < 3; i += 1) {
    ctx.fillStyle = cardPalette.windowDots[i]!;
    ctx.beginPath();
    ctx.arc(30 + i * 16, dotY, 3.8, 0, Math.PI * 2);
    ctx.fill();
  }

  // Main row center positioned harmoniously inside the borderless tonal strip.
  const cy = 104;

  // Soft radial ambient glow behind the right-side status indicator on active strips.
  if (isActive) {
    const rightGlow = ctx.createRadialGradient(w - 48, cy, 4, w - 48, cy, 150);
    rightGlow.addColorStop(0, cardPalette.rightGlowStart);
    rightGlow.addColorStop(1, cardPalette.rightGlowEnd);
    ctx.fillStyle = rightGlow;
    ctx.fillRect(0, 0, w, h);
  }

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
    ctx.shadowColor = cardPalette.emojiShadow;
    ctx.shadowBlur = 2.5;
  }
  ctx.fillStyle = cardPalette.emojiFill;
  ctx.fillText(spec.emoji, 32, cy + 1);
  ctx.restore();

  ctx.font = domainFont;
  ctx.fillStyle = cardPalette.domainFill;
  const maxDomainW = key === "approve" && decision !== "pending" ? w - 198 : w - 166;
  ctx.fillText(spec.domain, 88, cy + 1, maxDomainW);

  // Right: borderless ✓ / ✕ tonal pill on wallet.com when decided, otherwise soft glowing status dot.
  if (key === "approve" && (decision === "approved" || decision === "denied")) {
    const pillW = 60;
    const pillH = 44;
    const pillX = w - 28 - pillW;
    const pillY = cy - pillH * 0.5;
    const iconCx = pillX + pillW * 0.5;

    traceRoundedRect(ctx, pillX, pillY, pillW, pillH, 22);
    ctx.fillStyle = cardPalette.pillBg;
    ctx.fill();

    ctx.strokeStyle = cardPalette.pillIconStroke;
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
      dotGlow.addColorStop(0, cardPalette.dotGlowStart);
      dotGlow.addColorStop(1, cardPalette.dotGlowEnd);
      ctx.fillStyle = dotGlow;
      ctx.beginPath();
      ctx.arc(dotX, cy, 26, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = cardPalette.dotCore;
      ctx.beginPath();
      ctx.arc(dotX, cy, 8.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = cardPalette.dotSpecular;
      ctx.beginPath();
      ctx.arc(dotX - 2.2, cy - 2.2, 2.2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = cardPalette.inactiveDot;
      ctx.beginPath();
      ctx.arc(dotX, cy, 6.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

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
    float fresnel = pow(max(0.0001, 1.0 - clamp(ndotv, 0.0, 1.0)), uPower);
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
    float rim = pow(max(0.0001, 1.0 - clamp(ndotv, 0.0, 1.0)), uPower);
    // Subtle secondary studio sheen across the upper-left glass curvature.
    vec3 keyHalf = normalize(vec3(-0.42, 0.62, 0.66) + v);
    float primarySheen = pow(max(0.0001, dot(n, keyHalf)), 22.0) * uSheenOpacity;
    vec3 backHalf = normalize(vec3(0.55, -0.35, 0.58) + v);
    float secondarySheen = pow(max(0.0001, dot(n, backHalf)), 14.0) * (uSheenOpacity * 0.45);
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

// Custom GLSL refined circular optical particle shader (viewport-normalized pinpoint + subtle core).
const BOKEH_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  varying float vAlpha;
  uniform float uPixelRatio;
  uniform float uBaseScale;
  void main() {
    vAlpha = aAlpha;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uPixelRatio * (uBaseScale / max(1.5, -mvPos.z));
    gl_Position = projectionMatrix * mvPos;
  }
`;

const BOKEH_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uSharpness;
  uniform float uCoreGlow;
  varying float vAlpha;
  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    float soft = 1.0 - smoothstep(uSharpness, 0.5, d);
    float core = 1.0 - smoothstep(0.0, 0.24, d);
    vec3 col = mix(uColor, vec3(1.0), core * uCoreGlow);
    gl_FragColor = vec4(col, clamp(soft * vAlpha, 0.0, 1.0));
  }
`;

// Braided stream shader: per-particle harmonic shimmer (size + brightness) driven by uTime/aPhase, with an optional
// neutral tint for the idle-client trickle wisps so only the active client carries the state color.
const STREAM_VERT = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute float aPhase;
  attribute float aNeutral;
  varying float vAlpha;
  varying float vShim;
  varying float vNeutral;
  varying float vBig;
  uniform float uPixelRatio;
  uniform float uBaseScale;
  uniform float uTime;
  void main() {
    float freq = 2.2 + fract(aPhase * 0.6366) * 3.4;
    float shim = 0.5 + 0.5 * sin(uTime * freq + aPhase);
    vShim = shim;
    vNeutral = aNeutral;
    vBig = clamp((aSize - 2.0) * 0.8, 0.0, 1.0);
    vAlpha = aAlpha * (0.84 + 0.16 * shim);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * (0.9 + 0.2 * shim) * uPixelRatio * (uBaseScale / max(1.5, -mvPos.z));
    gl_Position = projectionMatrix * mvPos;
  }
`;

const STREAM_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uNeutral;
  uniform float uSharpness;
  uniform float uCoreGlow;
  varying float vAlpha;
  varying float vShim;
  varying float vNeutral;
  varying float vBig;
  void main() {
    vec2 uv = gl_PointCoord - vec2(0.5);
    float d = length(uv);
    if (d > 0.5) discard;
    // Packet nodes get a wider soft halo; micro-sparks stay crisp pinpoints.
    float soft = 1.0 - smoothstep(uSharpness * (1.0 - 0.55 * vBig), 0.5, d);
    float core = 1.0 - smoothstep(0.0, 0.24, d);
    vec3 base = mix(uColor, uNeutral, vNeutral);
    float glow = clamp(core * uCoreGlow * (0.65 + 0.7 * vShim) * (1.0 + 0.6 * vBig), 0.0, 1.0);
    gl_FragColor = vec4(mix(base, vec3(1.0), glow), clamp(soft * vAlpha, 0.0, 1.0));
  }
`;

const STREAM_TAU = Math.PI * 2;
// Index 4 marks ambient trickle wisps from the idle client orbs.
const WISP_STRAND = 4;

// Braided strands: 0 = fast dense core, 1-3 = harmonic flanks with distinct amplitude, frequency, spin and
// phase (flank 2 counter-rotates so strands visibly cross over). fan*/halo shape the post-gate branching.
interface StreamStrandSpec {
  amp: number;
  freq: number;
  rate: number;
  phase: number;
  spread: number;
  speed: number;
  fanY: number;
  fanZ: number;
  halo: number;
}
const STREAM_STRANDS: readonly StreamStrandSpec[] = [
  { amp: 0.014, freq: 1.2, rate: 2.6, phase: 0, spread: 0.012, speed: 0.4, fanY: 0, fanZ: 0, halo: 0 },
  { amp: 0.075, freq: 1.6, rate: 3.4, phase: 0, spread: 0.026, speed: 0.31, fanY: 0.1, fanZ: 0.07, halo: 0.034 },
  { amp: 0.058, freq: 2.1, rate: -3.0, phase: 2.09, spread: 0.022, speed: 0.34, fanY: -0.11, fanZ: -0.05, halo: -0.03 },
  { amp: 0.046, freq: 2.7, rate: 4.1, phase: 4.19, spread: 0.02, speed: 0.28, fanY: 0.0, fanZ: 0.12, halo: 0.05 },
];
// [strand, particle count] layout: ~268 active-stream particles + 2 x 26 idle wisps = 320 total.
const STREAM_LAYOUT: readonly (readonly [number, number])[] = [
  [0, 100],
  [1, 56],
  [2, 56],
  [3, 56],
  [WISP_STRAND, 26],
  [WISP_STRAND, 26],
];

interface StreamParticle {
  t: number;
  speed: number;
  phase: number;
  strand: number;
  wisp: number;
  jitY: number;
  jitZ: number;
  packet: boolean;
  spark: boolean;
  baseSize: number;
  branchToWallet: boolean;
  deflectLane: number;
  deflectPower: number;
  deflectZ: number;
  bounceFreq: number;
  launchPow: number;
  decay: number;
}

// Depth-modulated continuous thin orbital track shader (crisp foreground arc + translucent rear arc).
const ORBIT_DEPTH_VERT = /* glsl */ `
  varying float vLocalZ;
  void main() {
    vLocalZ = position.z;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const ORBIT_DEPTH_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uRearOpacity;
  varying float vLocalZ;
  void main() {
    float frontMix = smoothstep(-0.36, 0.36, vLocalZ);
    float alpha = mix(uRearOpacity, 1.0, frontMix) * uOpacity;
    gl_FragColor = vec4(uColor, clamp(alpha, 0.0, 0.98));
  }
`;

// Smooth borderless optical portal neck shader softly joining the Winged-H core to the glass Earth globe.
const PORTAL_NECK_VERT = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vNormal = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPos.xyz);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const PORTAL_NECK_FRAG = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  varying vec2 vUv;
  varying vec3 vNormal;
  varying vec3 vViewDir;
  void main() {
    float ndotv = abs(dot(normalize(vNormal), normalize(vViewDir)));
    float fresnel = pow(max(0.0001, 1.0 - clamp(ndotv, 0.0, 1.0)), 1.6);
    float endFade = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
    float alpha = clamp((0.28 + fresnel * 0.72) * endFade * uOpacity, 0.0, 0.46);
    vec3 col = mix(uColor, vec3(1.0), fresnel * 0.26);
    gl_FragColor = vec4(col, alpha);
  }
`;

export function createWingedPortalScene(options: PortalSceneOptions): PortalSceneController {
  const { container, onProject, onInteract, onSelectSession } = options;

  let isLight = document.documentElement.dataset.theme === "light";
  let palette = readPortalPalette(isLight);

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
      premultipliedAlpha: true,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    delete container.dataset.webgl;
  } catch {
    // Graceful in-flow fallback when WebGL is unavailable in headless/restricted browsers.
    return createFallbackController();
  }

  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(palette.clearHex, 0);
  renderer.domElement.className = "winged-portal-canvas";
  renderer.domElement.setAttribute("aria-hidden", "true");
  container.prepend(renderer.domElement);

  // Clean monochrome studio 3-point lighting (zero broad cyan/teal spotlight flood).
  const ambientLight = new AmbientLight(palette.neutralLightHex, isLight ? 1.24 : 0.84);
  const keyLight = new DirectionalLight(palette.neutralLight, isLight ? 1.25 : 1.75);
  keyLight.position.set(-3.2, 4.4, 5.2);
  const rimLight = new DirectionalLight(palette.neutralLightHex, isLight ? 0.76 : 1.32);
  rimLight.position.set(4.5, -2.0, 3.6);
  // Tightly scoped localized core glint inside the Winged-H (never washes the browser globe or stage).
  const portalPointLight = new PointLight(palette.accent, isLight ? 0.45 : 0.95, 3.8, 1.8);
  portalPointLight.position.copy(GATE_POS);
  scene.add(ambientLight, keyLight, rimLight, portalPointLight);

  // Master sculptural rig that responds smoothly to ScrollCraft spring + drag-to-orbit.
  const worldRig = new Group();
  scene.add(worldRig);

  /* ------------------------------------------------------------------------ */
  /* 1. Sculpted 3D HansOnHub Winged-H Logo + Clean Luminous Glass Core       */
  /* ------------------------------------------------------------------------ */
  const gatewayGroup = new Group();
  gatewayGroup.position.copy(GATE_POS);
  // Subtle 3/4 architectural angle so the extruded wings frame the open portal with clear separation.
  gatewayGroup.rotation.y = 0.44;
  worldRig.add(gatewayGroup);

  // Architectural neutral silver/graphite chassis with a delicate restrained surgical teal glint.
  const wingAccentMat = new MeshPhysicalMaterial({
    color: palette.chassisMetallic,
    metalness: isLight ? 0.24 : 0.56,
    roughness: isLight ? 0.34 : 0.22,
    clearcoat: isLight ? 0.36 : 0.92,
    clearcoatRoughness: isLight ? 0.26 : 0.14,
    emissive: palette.accentDeep,
    emissiveIntensity: isLight ? 0.08 : 0.16,
  });

  // High-contrast architectural facets: crisp silver-white in Dark Mode, deep obsidian in Light Mode.
  const wingContrastMat = new MeshPhysicalMaterial({
    color: palette.wingContrast,
    emissive: palette.wingContrastEmissive,
    emissiveIntensity: isLight ? 0.03 : 0.18,
    metalness: isLight ? 0.16 : 0.24,
    roughness: isLight ? 0.36 : 0.2,
    clearcoat: isLight ? 0.24 : 0.9,
    clearcoatRoughness: isLight ? 0.28 : 0.12,
  });

  const wingExtrudeOpts = {
    depth: 0.088,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.01,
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
      depth: 0.074,
      bevelThickness: 0.012,
      bevelSize: 0.008,
    });
    geom.translate(0, 0, -0.037);
    wingedHMeshGroup.add(new Mesh(geom, wingContrastMat));
  }
  gatewayGroup.add(wingedHMeshGroup);

  // Clean, sleek luminous glass core orb sitting inside the Winged-H (zero noisy wireframe rings).
  const globePortalGroup = new Group();
  gatewayGroup.add(globePortalGroup);

  const globeShellUniforms = {
    uColor: { value: palette.accent.clone() },
    uPower: { value: 2.35 },
    uOpacity: { value: isLight ? 0.54 : 0.74 },
    uSheenOpacity: { value: isLight ? 0.16 : 0.24 },
  };
  const globeShellMat = new ShaderMaterial({
    vertexShader: FRESNEL_VERT,
    fragmentShader: SHELL_FRESNEL_FRAG,
    uniforms: globeShellUniforms,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
  const globeShellMesh = new Mesh(new SphereGeometry(0.32, 40, 32), globeShellMat);
  globePortalGroup.add(globeShellMesh);

  const globeUniforms = {
    uColor: { value: palette.accent.clone() },
    uPower: { value: 1.75 },
    uOpacity: { value: isLight ? 0.44 : 0.62 },
    uCoreFill: { value: isLight ? 0.1 : 0.2 },
  };
  const globeFresnelMat = new ShaderMaterial({
    vertexShader: FRESNEL_VERT,
    fragmentShader: FRESNEL_FRAG,
    uniforms: globeUniforms,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
  const globeCoreMesh = new Mesh(new SphereGeometry(0.21, 32, 24), globeFresnelMat);
  globePortalGroup.add(globeCoreMesh);

  // Smooth, borderless neutral translucent glass portal neck docking the Winged-H into the world-map globe.
  const portalNeckUniforms = {
    uColor: { value: palette.neckGlass.clone() },
    uOpacity: { value: isLight ? 0.22 : 0.28 },
  };
  const portalNeckMat = new ShaderMaterial({
    vertexShader: PORTAL_NECK_VERT,
    fragmentShader: PORTAL_NECK_FRAG,
    uniforms: portalNeckUniforms,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
  });
  const portalNeckMesh = new Mesh(
    new CylinderGeometry(0.28, 0.42, 0.72, 36, 1, true),
    portalNeckMat
  );
  portalNeckMesh.rotation.z = Math.PI * 0.5;
  portalNeckMesh.position.set(MathUtils.lerp(GATE_POS.x + 0.12, SPHERE_CENTER.x - SPHERE_RADIUS + 0.16, 0.5), 0, 0);
  portalNeckMesh.renderOrder = 2;
  worldRig.add(portalNeckMesh);

  const AMBER_ORBIT_RADIUS = 0.54;
  const AMBER_ORBIT_TILT_X = 0.44;
  const AMBER_ORBIT_TILT_Y = 0.24;
  const AMBER_ORBIT_COS_X = Math.cos(AMBER_ORBIT_TILT_X);
  const AMBER_ORBIT_SIN_X = Math.sin(AMBER_ORBIT_TILT_X);
  const AMBER_ORBIT_COS_Y = Math.cos(AMBER_ORBIT_TILT_Y);
  const AMBER_ORBIT_SIN_Y = Math.sin(AMBER_ORBIT_TILT_Y);

  // Helper converting local tilted orbit angle -> worldRig coordinates around GATE_POS.
  function orbitPointAt(angle: number, radius = AMBER_ORBIT_RADIUS): Vector3 {
    const cx = Math.cos(angle) * radius;
    const cy = Math.sin(angle) * radius;
    const y1 = cy * AMBER_ORBIT_COS_X;
    const z1 = cy * AMBER_ORBIT_SIN_X;
    return new Vector3(
      GATE_POS.x + cx * AMBER_ORBIT_COS_Y + z1 * AMBER_ORBIT_SIN_Y,
      GATE_POS.y + y1,
      GATE_POS.z - cx * AMBER_ORBIT_SIN_Y + z1 * AMBER_ORBIT_COS_Y
    );
  }

  // ONE continuous crisp thin amber orbital track (with foreground + rear depth shading) + branch paths
  // connecting cleanly to BOTH the docked Approve/Deny anchor AND the highlighted wallet.com tab card.
  const amberOrbitGroup = new Group();
  amberOrbitGroup.position.copy(GATE_POS);
  amberOrbitGroup.rotation.set(AMBER_ORBIT_TILT_X, AMBER_ORBIT_TILT_Y, 0);
  amberOrbitGroup.visible = false;
  worldRig.add(amberOrbitGroup);

  const amberOrbitUniforms = {
    uColor: { value: palette.amberTrack.clone() },
    uOpacity: { value: 0.0 },
    uRearOpacity: { value: 0.34 },
  };
  const amberOrbitMat = new ShaderMaterial({
    vertexShader: ORBIT_DEPTH_VERT,
    fragmentShader: ORBIT_DEPTH_FRAG,
    uniforms: amberOrbitUniforms,
    transparent: true,
    depthWrite: false,
  });
  const amberOrbitRing = new Mesh(
    new TorusGeometry(AMBER_ORBIT_RADIUS, 0.0085, 14, 96),
    amberOrbitMat
  );
  amberOrbitRing.renderOrder = 3;
  amberOrbitGroup.add(amberOrbitRing);

  const amberBranchesGroup = new Group();
  amberBranchesGroup.visible = false;
  worldRig.add(amberBranchesGroup);

  const amberBranchMat = new MeshBasicMaterial({
    color: palette.amberTrack,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
  });

  // Branch 1A (desktop/tablet): continuous amber arc from top of orbit directly into docked Approve/Deny junction.
  const amberOrbitTopExit = orbitPointAt(Math.PI * 0.5);
  const amberTopBranchCurve = new CatmullRomCurve3([
    amberOrbitTopExit,
    new Vector3(
      GATE_POS.x + 0.02,
      MathUtils.lerp(amberOrbitTopExit.y, GATE_TOP_ANCHOR.y, 0.48),
      amberOrbitTopExit.z * 0.45
    ),
    GATE_TOP_ANCHOR.clone(),
  ]);
  const amberTopBranchMesh = new Mesh(
    new TubeGeometry(amberTopBranchCurve, 28, 0.0056, 8, false),
    amberBranchMat
  );
  amberTopBranchMesh.renderOrder = 3;

  // Branch 1B (compact mobile <=640px): continuous amber arc curving cleanly clear of 127.0.0.1
  // off the bottom-right of the orbit straight down to meet the docked Approve/Deny optical filament.
  const amberOrbitBottomExit = orbitPointAt(-Math.PI * 0.36);
  const amberMobileBranchCurve = new CatmullRomCurve3([
    amberOrbitBottomExit,
    new Vector3(
      MathUtils.lerp(amberOrbitBottomExit.x, GATE_BOTTOM_ANCHOR_MOBILE.x, 0.72),
      MathUtils.lerp(amberOrbitBottomExit.y, GATE_BOTTOM_ANCHOR_MOBILE.y, 0.45),
      amberOrbitBottomExit.z * 0.45
    ),
    new Vector3(
      GATE_BOTTOM_ANCHOR_MOBILE.x,
      MathUtils.lerp(amberOrbitBottomExit.y, GATE_BOTTOM_ANCHOR_MOBILE.y, 0.8),
      amberOrbitBottomExit.z * 0.12
    ),
    GATE_BOTTOM_ANCHOR_MOBILE.clone(),
  ]);
  const amberMobileBranchMesh = new Mesh(
    new TubeGeometry(amberMobileBranchCurve, 28, 0.0056, 8, false),
    amberBranchMat
  );
  amberMobileBranchMesh.renderOrder = 3;

  // Branch 2 (all viewports): continuous thin amber arc linking the orbit directly into wallet.com.
  const amberOrbitRightExit = orbitPointAt(0);
  const walletDockPoint = new Vector3(
    PANE_ANCHORS.approve.x - 0.65,
    PANE_ANCHORS.approve.y,
    PANE_ANCHORS.approve.z + 0.22
  );
  const amberWalletBranchCurve = new CatmullRomCurve3([
    amberOrbitRightExit,
    new Vector3(
      SPHERE_CENTER.x - 1.34,
      0.02,
      0.06
    ),
    new Vector3(
      MathUtils.lerp(SPHERE_CENTER.x - 1.34, walletDockPoint.x, 0.55),
      0.01,
      0.16
    ),
    walletDockPoint,
  ]);
  const amberWalletBranchMesh = new Mesh(
    new TubeGeometry(amberWalletBranchCurve, 36, 0.0054, 8, false),
    amberBranchMat
  );
  amberWalletBranchMesh.renderOrder = 3;

  // Subtle pinpoint docking bead on the left edge of wallet.com (no heavy ring clutter).
  const walletDockCore = new Mesh(new SphereGeometry(0.018, 14, 12), amberBranchMat);
  walletDockCore.position.copy(walletDockPoint);
  walletDockCore.renderOrder = 3;

  amberBranchesGroup.add(
    amberTopBranchMesh,
    amberMobileBranchMesh,
    amberWalletBranchMesh,
    walletDockCore
  );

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
  /* 2. Pure Borderless Atmospheric Glass Sanctuary Sphere                    */
  /* ------------------------------------------------------------------------ */
  const sanctuaryGroup = new Group();
  worldRig.add(sanctuaryGroup);

  const sphereStructureGroup = new Group();
  sphereStructureGroup.position.copy(SPHERE_CENTER);
  sanctuaryGroup.add(sphereStructureGroup);

  // Pure borderless atmospheric Fresnel glass sphere + subtle rotating frosted/stippled world-map continents.
  const worldMapCanvas = document.createElement("canvas");
  worldMapCanvas.width = 1024;
  worldMapCanvas.height = 512;
  const worldMapCtx = worldMapCanvas.getContext("2d");
  if (worldMapCtx) {
    drawWorldMapTexture(worldMapCtx, palette);
  }
  const worldMapTexture = new CanvasTexture(worldMapCanvas);
  worldMapTexture.colorSpace = SRGBColorSpace;
  worldMapTexture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  worldMapTexture.needsUpdate = true;

  const worldMapGroup = new Group();
  // Subtle axial tilt + initial longitude framing Americas, Atlantic, Europe, Africa, and Asia cleanly.
  worldMapGroup.rotation.set(0.14, -2.05, 0.12);
  sphereStructureGroup.add(worldMapGroup);

  const worldBackMat = new MeshBasicMaterial({
    map: worldMapTexture,
    transparent: true,
    opacity: isLight ? 0.2 : 0.22,
    depthWrite: false,
    side: BackSide,
    toneMapped: false,
  });
  const worldBackSphere = new Mesh(new SphereGeometry(SPHERE_RADIUS - 0.026, 48, 32), worldBackMat);
  worldBackSphere.renderOrder = 0;

  const worldFrontMat = new MeshBasicMaterial({
    map: worldMapTexture,
    transparent: true,
    opacity: isLight ? 0.34 : 0.36,
    depthWrite: false,
    side: FrontSide,
    toneMapped: false,
  });
  const worldFrontSphere = new Mesh(new SphereGeometry(SPHERE_RADIUS - 0.014, 48, 32), worldFrontMat);
  // Render strictly behind the 3 borderless browser cards (renderOrder=2) so card domain copy stays 100% crisp.
  worldFrontSphere.renderOrder = 1;
  worldMapGroup.add(worldBackSphere, worldFrontSphere);

  const shellUniforms = {
    uColor: { value: palette.shellGlass.clone() },
    uPower: { value: 3.25 },
    uOpacity: { value: isLight ? 0.2 : 0.26 },
    uSheenOpacity: { value: isLight ? 0.06 : 0.095 },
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

  // Subtle neutral studio depth glow on the opposite inner wall of the glass sphere (zero teal flood).
  const cardCastLight = new PointLight(palette.castGlowNeutral, isLight ? 0.32 : 0.62, 3.4, 1.8);
  cardCastLight.position.set(SPHERE_CENTER.x + 0.96, PANE_ANCHORS.read.y * 0.72, 0.08);
  sanctuaryGroup.add(cardCastLight);

  const castGlowPivot = new Group();
  castGlowPivot.position.copy(SPHERE_CENTER);
  sanctuaryGroup.add(castGlowPivot);

  const castGlowUniforms = {
    uColor: { value: palette.castGlowNeutral.clone() },
    uIntensity: { value: isLight ? 0.04 : 0.09 },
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
  /* 3. Three Borderless Frosted-Glass Browser Strips Inside the Sanctuary    */
  /* ------------------------------------------------------------------------ */
  interface PaneRig {
    group: Group;
    glassMat: MeshPhysicalMaterial;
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
  // Borderless frosted slab footprint: 1.24 x 0.46 (r = 0.08) with flush 1.20 x 0.44 front face.
  const paneGeom = new ExtrudeGeometry(roundedRectShape(1.24, 0.46, 0.08), {
    depth: 0.024,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.007,
    bevelSegments: 2,
  });
  paneGeom.translate(0, 0, -0.012);

  // Flush front plane matching 512x188 CanvasTexture aspect ratio (1.20 / 0.44 = 2.727).
  const paneFaceGeom = new PlaneGeometry(1.2, 0.44);
  const maxAnisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const mutedGlassColor = palette.mutedGlass.clone();

  for (const key of ["read", "approve", "block"] as const) {
    const g = new Group();
    g.position.copy(PANE_ANCHORS[key]);
    g.rotation.y = -0.22;

    const isInitiallyActive = key === "read";
    const glassMat = new MeshPhysicalMaterial({
      color: isInitiallyActive ? palette.glass.clone() : mutedGlassColor.clone(),
      emissive: palette.castGlowNeutral.clone(),
      emissiveIntensity: isInitiallyActive ? (isLight ? 0.03 : 0.07) : 0.0,
      metalness: 0.06,
      roughness: 0.24,
      clearcoat: isLight ? 0.35 : 0.65,
      clearcoatRoughness: 0.18,
      transparent: true,
      opacity: isInitiallyActive ? (isLight ? 0.74 : 0.56) : isLight ? 0.2 : 0.14,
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

    const faceMesh = new Mesh(paneFaceGeom, faceMat);
    faceMesh.position.z = 0.022;
    faceMesh.renderOrder = 2;

    g.add(paneMesh, faceMesh);
    sanctuaryGroup.add(g);

    paneRigs[key] = {
      group: g,
      glassMat,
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
    ambientSize[i] = 0.5 + seeded(i * 5 + 7) * 0.75;
    ambientAlpha[i] = (isLight ? 0.07 : 0.14) + seeded(i * 7 + 2) * (isLight ? 0.12 : 0.24);
    ambientPhase[i] = seeded(i * 11 + 4) * Math.PI * 2;
  }

  const ambientGeom = new BufferGeometry();
  ambientGeom.setAttribute("position", new BufferAttribute(ambientPos, 3));
  ambientGeom.setAttribute("aSize", new BufferAttribute(ambientSize, 1));
  ambientGeom.setAttribute("aAlpha", new BufferAttribute(ambientAlpha, 1));

  const ambientUniforms = {
    uColor: { value: palette.ambientDust.clone() },
    uPixelRatio: { value: renderer.getPixelRatio() },
    uBaseScale: { value: 11.2 },
    uSharpness: { value: isLight ? 0.3 : 0.2 },
    uCoreGlow: { value: isLight ? 0.12 : 0.24 },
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

  const idleAnchors: Vector3[] = [AGENT_ANCHORS.read, AGENT_ANCHORS.approve];
  const entryPtApprove = orbitPointAt(Math.PI);

  // Multi-strand braided particle streams: dense core + wavy flank filaments from the active client, plus faint
  // trickle wisps from the two idle clients. Mixed micro-sparks / mid particles / pulsing packet nodes.
  const streamMeta: StreamParticle[] = [];
  for (const [strand, count] of STREAM_LAYOUT) {
    const wisp = strand === WISP_STRAND ? streamMeta.filter((p) => p.strand === WISP_STRAND).length / count : 0;
    for (let k = 0; k < count; k += 1) {
      const i = streamMeta.length;
      const isWisp = strand === WISP_STRAND;
      const packet = !isWisp && k % 11 === 5;
      const spark = !packet && (isWisp || k % 3 === 1);
      const spec = STREAM_STRANDS[strand];
      streamMeta.push({
        t: (k + seeded(i * 13 + 1) * 0.8) / count,
        speed: (spec ? spec.speed : 0.16) * (0.94 + seeded(i * 7 + 4) * 0.12),
        phase: seeded(i * 17 + 3) * STREAM_TAU,
        strand,
        wisp: Math.floor(wisp),
        jitY: (seeded(i * 19 + 2) - 0.5) * 2,
        jitZ: (seeded(i * 23 + 5) - 0.5) * 2,
        packet,
        spark,
        baseSize: packet
          ? 2.6 + seeded(i * 37 + 8) * 0.7
          : spark
            ? 0.85 + seeded(i * 37 + 8) * 0.35
            : 1.35 + seeded(i * 37 + 8) * 0.5,
        branchToWallet: strand === 1 || strand === 3 || (strand === 0 && k % 2 === 0),
        deflectLane: strand === 1 ? 1 : strand === 2 ? -1 : k % 2 === 0 ? 1 : -1,
        deflectPower: 0.3 + seeded(i * 29 + 7) * 0.9,
        deflectZ: (seeded(i * 31 + 11) - 0.5) * 0.85,
        bounceFreq: 1.1 + seeded(i * 41 + 3) * 1.3,
        launchPow: 1.4 + seeded(i * 43 + 9) * 1.1,
        decay: 0.9 + seeded(i * 47 + 6) * 1.2,
      });
    }
  }
  const streamCount = streamMeta.length;
  const streamPos = new Float32Array(streamCount * 3);
  const streamSize = new Float32Array(streamCount);
  const streamAlpha = new Float32Array(streamCount);
  const streamPhase = Float32Array.from(streamMeta, (m) => m.phase);
  const streamNeutral = Float32Array.from(streamMeta, (m) => (m.strand === WISP_STRAND ? 1 : 0));

  const streamGeom = new BufferGeometry();
  streamGeom.setAttribute("position", new BufferAttribute(streamPos, 3));
  streamGeom.setAttribute("aSize", new BufferAttribute(streamSize, 1));
  streamGeom.setAttribute("aAlpha", new BufferAttribute(streamAlpha, 1));
  streamGeom.setAttribute("aPhase", new BufferAttribute(streamPhase, 1));
  streamGeom.setAttribute("aNeutral", new BufferAttribute(streamNeutral, 1));

  const streamUniforms = {
    uColor: { value: palette.accent.clone() },
    uNeutral: { value: palette.ambientDust.clone() },
    uPixelRatio: { value: renderer.getPixelRatio() },
    uBaseScale: { value: 11.2 },
    uTime: { value: 0 },
    uSharpness: { value: isLight ? 0.34 : 0.22 },
    uCoreGlow: { value: isLight ? 0.06 : 0.38 },
  };
  const streamMat = new ShaderMaterial({
    vertexShader: STREAM_VERT,
    fragmentShader: STREAM_FRAG,
    uniforms: streamUniforms,
    transparent: true,
    depthWrite: false,
    blending: isLight ? NormalBlending : AdditiveBlending,
  });
  const streamPoints = new Points(streamGeom, streamMat);
  // Particles roam far from the geometry origin; skip frustum culling on the bounding sphere.
  streamPoints.frustumCulled = false;
  worldRig.add(streamPoints);

  // Scratch outputs for the per-particle path samplers (no per-frame allocations).
  const streamOut = { x: 0, y: 0, z: 0, alpha: 1, size: 1 };
  let braidY = 0;
  let braidZ = 0;
  const impactX = GATE_POS.x - 0.32;

  // Harmonic braid offset around the straight path; `env` pins both ends (emit at orb, converge at aperture).
  function braid(m: StreamParticle, spec: StreamStrandSpec, u: number, env: number, e: number) {
    const breathe = 0.82 + 0.28 * Math.sin(e * 0.7 + m.strand * 1.9);
    const a = STREAM_TAU * spec.freq * u - e * spec.rate + spec.phase;
    braidY =
      spec.amp * breathe * env * Math.sin(a) +
      0.03 * env * Math.sin(STREAM_TAU * 0.8 * u - e * 1.3) +
      m.jitY * spec.spread * env;
    braidZ = spec.amp * 0.85 * breathe * env * Math.cos(a) + m.jitZ * spec.spread * env;
  }

  // Idle-client trickle: faint neutral wisps that drift partway toward the aperture and fade out.
  function sampleWisp(m: StreamParticle, e: number, src: Vector3) {
    const o = streamOut;
    const u = m.t;
    const p = u * 0.5;
    const env = Math.sin(Math.PI * u);
    const a = STREAM_TAU * 1.8 * u - e * 2.2 + m.phase;
    const vol = 0.5 + 0.5 * Math.sin(e * 0.8 + m.wisp * 2.4 + u * 3);
    o.x = MathUtils.lerp(src.x, GATE_POS.x - 0.18, p);
    o.y = MathUtils.lerp(src.y, GATE_POS.y, p) + 0.05 * env * Math.sin(a);
    o.z = MathUtils.lerp(src.z, GATE_POS.z, p) + 0.04 * env * Math.cos(a);
    o.alpha = 0.55 * env * (0.35 + 0.65 * vol);
    o.size = 0.9 + 0.3 * vol;
  }

  // Active-client stream path per state. Positions come from the braided approach, then a state-specific exit:
  // allow = neck compression + fan-out, approve = swirling halo + dual branches, block = ricochet scatter.
  function sampleStream(
    m: StreamParticle,
    e: number,
    behavior: "read" | "approve" | "approved" | "block",
    aPos: Vector3,
    pPos: Vector3,
    compact: boolean
  ) {
    const o = streamOut;
    const spec = STREAM_STRANDS[m.strand]!;
    const t = m.t;
    // Traveling density pulse: warps spacing so volume surges in clusters then thins out (ends stay pinned).
    const warp = t + 0.05 * Math.sin(Math.PI * t) * Math.sin(STREAM_TAU * 2 * t - e * 1.1 + m.strand * 0.7);
    const surge = 0.5 + 0.5 * Math.sin(STREAM_TAU * 1.5 * t - e * 2.8 + m.strand * 0.9);
    const vol = 0.72 + 0.28 * Math.sin(e * 0.9 + m.strand * 1.7);
    let alpha = 1;
    let size = 1;

    if (behavior === "read" || behavior === "approved") {
      if (warp < 0.42) {
        const u = warp / 0.42;
        const ease = u * u * (3 - 2 * u);
        braid(m, spec, u, Math.sin(Math.PI * u) * (1 - 0.4 * u), e);
        o.x = MathUtils.lerp(aPos.x, GATE_POS.x, u);
        o.y = MathUtils.lerp(aPos.y, GATE_POS.y, ease) + braidY;
        o.z = MathUtils.lerp(aPos.z, GATE_POS.z, ease) + braidZ;
        alpha = MathUtils.smoothstep(u, 0, 0.1);
        size = 1 - 0.22 * MathUtils.smoothstep(u, 0.6, 1);
      } else {
        // Compress through the optical neck, then fan into curved filaments toward the target pane.
        const u = (warp - 0.42) / 0.58;
        const pinch = MathUtils.smoothstep(u, 0, 0.22);
        const fan = pinch * (1 - 0.25 * MathUtils.smoothstep(u, 0.8, 1));
        const bow = Math.sin(Math.PI * u) * pinch;
        const wave = Math.sin(STREAM_TAU * 1.6 * u - e * spec.rate * 0.8 + spec.phase) * 0.02 * bow;
        o.x = MathUtils.lerp(GATE_POS.x, pPos.x, u);
        o.y = MathUtils.lerp(GATE_POS.y, pPos.y, u) + spec.fanY * fan + spec.fanY * 0.35 * bow + wave;
        o.z = MathUtils.lerp(GATE_POS.z, pPos.z, u) + spec.fanZ * fan + wave * 0.8;
        alpha = 1 - 0.3 * MathUtils.smoothstep(u, 0.78, 1);
        size = 0.78 + 0.3 * MathUtils.smoothstep(u, 0, 0.5);
      }
    } else if (behavior === "approve") {
      const peelSign = compact ? -1 : 1;
      if (warp < 0.28) {
        const u = warp / 0.28;
        const ease = u * u * (3 - 2 * u);
        braid(m, spec, u, Math.sin(Math.PI * u) * (1 - 0.4 * u), e);
        o.x = MathUtils.lerp(aPos.x, entryPtApprove.x, u);
        o.y = MathUtils.lerp(aPos.y, entryPtApprove.y, ease) + braidY;
        o.z = MathUtils.lerp(aPos.z, entryPtApprove.z, ease) + braidZ;
        alpha = MathUtils.smoothstep(u, 0, 0.1);
      } else if (warp < 0.64) {
        // Multi-filament halo: each strand rides its own radial lane around the tilted amber orbit.
        const u = (warp - 0.28) / 0.36;
        const sweepSpan = m.branchToWallet ? Math.PI * 3 : compact ? Math.PI * 2.64 : Math.PI * 2.5;
        const ang = Math.PI - peelSign * u * sweepSpan;
        const radius =
          AMBER_ORBIT_RADIUS +
          spec.halo * (1 - u * 0.4) +
          Math.sin(u * Math.PI * 4 + m.phase) * 0.02 * (1 - u * 0.5);
        const cx = Math.cos(ang) * radius;
        const cy = Math.sin(ang) * radius;
        const y1 = cy * AMBER_ORBIT_COS_X;
        const z1 = cy * AMBER_ORBIT_SIN_X;
        o.x = GATE_POS.x + cx * AMBER_ORBIT_COS_Y + z1 * AMBER_ORBIT_SIN_Y;
        o.y = GATE_POS.y + y1;
        o.z = GATE_POS.z - cx * AMBER_ORBIT_SIN_Y + z1 * AMBER_ORBIT_COS_Y;
        alpha = MathUtils.clamp((o.z - GATE_POS.z + 0.42) / 0.82, 0.42, 1.0);
        size = 1.08;
      } else {
        const u = MathUtils.clamp((warp - 0.64) / 0.36, 0, 1);
        const branchCurve = m.branchToWallet
          ? amberWalletBranchCurve
          : compact
            ? amberMobileBranchCurve
            : amberTopBranchCurve;
        branchCurve.getPoint(u, branchPt);
        const flutter = spec.amp * 0.4 * (1 - u) * Math.sin(u * Math.PI * 2.5 - e * 4.0 + m.phase);
        o.x = branchPt.x + flutter;
        o.y = branchPt.y + flutter * 0.7;
        o.z = branchPt.z + m.jitZ * spec.spread * (1 - u);
        alpha = u < 0.92 ? 1.0 : MathUtils.lerp(1.0, 0.74, (u - 0.92) / 0.08);
        size = MathUtils.lerp(1.06, 0.88, u);
      }
    } else if (warp < 0.34) {
      // Block: the braid tightens as it aims hard at the shield, compressing just before impact.
      const u = warp / 0.34;
      const accel = u * u * 0.35 + u * 0.65;
      braid(m, spec, u, Math.sin(Math.PI * u) * (1 - 0.55 * u) * (1 - 0.5 * u), e);
      o.x = MathUtils.lerp(aPos.x, impactX, accel);
      o.y = MathUtils.lerp(aPos.y, GATE_POS.y, accel) + braidY;
      o.z = MathUtils.lerp(aPos.z, GATE_POS.z, accel) + braidZ;
      alpha = MathUtils.smoothstep(u, 0, 0.1);
      size = 1 - 0.18 * MathUtils.smoothstep(u, 0.3, 0.9);
    } else {
      // Impact flare, then elastic ricochet: per-particle angle, speed, bounce count and fade; sparks scatter wider.
      const u = (warp - 0.34) / 0.66;
      const uu = m.spark ? Math.min(1, u * 1.55) : u;
      const launch = 1 - Math.pow(Math.max(0.0001, 1 - uu), m.launchPow);
      const bounce = Math.abs(Math.sin(uu * Math.PI * m.bounceFreq)) * Math.exp(-uu * m.decay);
      const reach = (0.9 + m.deflectPower * 0.8) * (m.spark ? 1.25 : 1);
      const lift = 0.16 + m.deflectPower * 0.62;
      const wobble = Math.sin(uu * STREAM_TAU * 1.5 + m.phase) * 0.02 * uu * (1 - uu);
      o.x = impactX - launch * reach;
      o.y = GATE_POS.y + m.deflectLane * (lift * launch + bounce * 0.3) - 0.24 * uu * uu + wobble;
      o.z = GATE_POS.z + m.deflectZ * launch + wobble;
      alpha = MathUtils.clamp((1 - uu) * (m.spark ? 1.2 : 1.45), 0, 1) * (m.spark ? 1 - uu : 1);
      size = MathUtils.lerp(1.0, 0.6, uu) * (1 + 1.3 * (1 - MathUtils.smoothstep(u, 0, 0.12))) * (m.spark ? 0.85 : 1);
    }

    // Kind-based pulsing: packets surge bright with the traveling wave, sparks shimmer, mid particles breathe.
    const kindAlpha = m.packet ? 0.72 + 0.28 * surge : m.spark ? 0.5 + 0.2 * surge : 0.78 + 0.22 * vol;
    const kindSize = m.packet ? 0.82 + 0.5 * surge : m.spark ? 0.85 + 0.25 * surge : (0.85 + 0.3 * vol) * (0.92 + 0.16 * surge);
    o.alpha = alpha * kindAlpha;
    o.size = size * kindSize;
  }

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
  const branchPt = new Vector3();
  const tempToneColor = new Color();
  const lightAmberOrbColor = palette.lightAmberParticle.clone();
  let isStageVisible = true;
  let isTabHidden = typeof document !== "undefined" && document.hidden;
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

  // Polite GPU lifecycle: pause WebGL animation loop when scrolled off-screen or when tab is hidden.
  function syncAnimationLoop(): void {
    if (destroyed || reducedMotion || !hasStarted) return;
    const shouldRun = isStageVisible && !isTabHidden;
    if (!shouldRun) {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      return;
    }
    if (!rafId) {
      lastTime = performance.now();
      rafId = window.requestAnimationFrame(animate);
    }
  }

  const onVisibilityChange = (): void => {
    isTabHidden = document.hidden;
    syncAnimationLoop();
  };
  document.addEventListener("visibilitychange", onVisibilityChange);

  const stageVisibilityObserver =
    typeof IntersectionObserver === "function"
      ? new IntersectionObserver(
          (entries) => {
            const entry = entries[0];
            if (!entry) return;
            isStageVisible = entry.isIntersecting;
            syncAnimationLoop();
          },
          { threshold: 0.01 }
        )
      : null;
  stageVisibilityObserver?.observe(container);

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
    document.removeEventListener("visibilitychange", onVisibilityChange);
    resizeObserver?.disconnect();
    stageVisibilityObserver?.disconnect();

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

    if (!disposedTextures.has(worldMapTexture)) {
      disposedTextures.add(worldMapTexture);
      worldMapTexture.dispose();
    }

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

    // Smooth color-state interpolation scoped strictly to the surgical inner core & traffic stream
    // while keeping the browser globe, neck, and stage purely neutral monochrome.
    currentToneColor.lerp(targetToneColor, reducedMotion ? 1 : Math.min(1, dt * 6.5));
    portalPointLight.color.copy(currentToneColor);
    cardCastLight.color.copy(palette.castGlowNeutral);
    castGlowUniforms.uColor.value.copy(palette.castGlowNeutral);
    globeUniforms.uColor.value.copy(currentToneColor);
    globeShellUniforms.uColor.value.copy(palette.shellGlass).lerp(currentToneColor, 0.36);
    portalNeckUniforms.uColor.value.copy(palette.neckGlass);
    const behavior = getBehavior();
    // Light mode: deepen the stream tone (no white lerp) so fine strands read crisply against white.
    if (isLight) {
      if (behavior === "approve") {
        streamUniforms.uColor.value.copy(lightAmberOrbColor);
      } else {
        streamUniforms.uColor.value.copy(currentToneColor).multiplyScalar(0.86);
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

    // Normalize point-sprite scale against camera distance so particles stay uniformly crisp across desktop, tablet, and mobile.
    const normalizedParticleScale = (currentCamZ / 8.2) * (isLight ? 10.6 : 11.4);
    ambientUniforms.uBaseScale.value = normalizedParticleScale;
    streamUniforms.uBaseScale.value = normalizedParticleScale;

    // Slow continuous rotation on the world-map glass globe.
    if (!reducedMotion) {
      worldMapGroup.rotation.y += dt * 0.06;
    }

    const targetCoreFill =
      behavior === "block"
        ? isLight
          ? 0.22
          : 0.4
        : behavior === "approve"
          ? isLight
            ? 0.08
            : 0.18
          : isLight
            ? 0.05
            : 0.1;
    globeUniforms.uCoreFill.value = MathUtils.lerp(
      globeUniforms.uCoreFill.value,
      targetCoreFill,
      stateBlend
    );
    const globePulse =
      1 +
      (behavior === "approve" ? Math.sin(elapsed * 3.8) * 0.036 : Math.sin(elapsed * 1.6) * 0.014) +
      burstTimer * 0.14;
    globePortalGroup.scale.setScalar(globePulse);

    // Continuous thin amber orbital track + branches to Approve/Deny AND wallet.com (visible in still shots too).
    approveOrbitMix += ((behavior === "approve" ? 1 : 0) - approveOrbitMix) * stateBlend;
    const showAmberTrack = approveOrbitMix > 0.01;
    amberOrbitGroup.visible = showAmberTrack;
    amberBranchesGroup.visible = showAmberTrack;
    if (showAmberTrack) {
      amberOrbitUniforms.uOpacity.value = approveOrbitMix * (isLight ? 0.92 : 0.88);
      amberOrbitUniforms.uRearOpacity.value = isLight ? 0.3 : 0.32;
      amberBranchMat.opacity = approveOrbitMix * (isLight ? 0.84 : 0.78);
      amberTopBranchMesh.visible = !isMobileCompact;
      amberMobileBranchMesh.visible = isMobileCompact;
      const orbitBreath = reducedMotion ? 1 : 1 + Math.sin(elapsed * 3.0) * 0.018;
      amberOrbitRing.scale.setScalar(orbitBreath);
      const dockPulse = reducedMotion ? 1 : 1 + Math.sin(elapsed * 4.2) * 0.14;
      walletDockCore.scale.setScalar(dockPulse);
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

      // Neutral frosted glass strip lifts subtly when active (zero teal/cyan surface wash).
      rig.glassMat.color.copy(mutedGlassColor).lerp(palette.glass, m);
      rig.glassMat.emissive.copy(palette.castGlowNeutral);
      rig.glassMat.emissiveIntensity = MathUtils.lerp(0.0, isLight ? 0.03 : 0.07, m);
      rig.glassMat.opacity = MathUtils.lerp(isLight ? 0.2 : 0.14, isLight ? 0.74 : 0.56, m);

      // Active strip typography renders at full razor-sharp opacity; inactive strips dim cleanly.
      rig.faceMat.opacity = MathUtils.lerp(isHovered ? 0.74 : 0.56, 1.0, m);
    }

    // Track the active browser pane smoothly with subtle neutral studio depth (zero color fog).
    const activePanePos = paneRigs[activeKey].group.position;
    const castBlend = reducedMotion ? 1 : Math.min(1, dt * 5.8);
    castGlowCurrentY = MathUtils.lerp(castGlowCurrentY, activePanePos.y * 0.72, castBlend);
    castGlowCurrentZ = MathUtils.lerp(castGlowCurrentZ, activePanePos.z * 0.32, castBlend);

    const castWallPulse = reducedMotion ? 0 : Math.sin(elapsed * 2.1) * 0.008;
    const basePatchIntensity = isLight ? 0.035 : 0.085;
    const targetPatchIntensity = basePatchIntensity + burstTimer * 0.03 + castWallPulse;
    castGlowUniforms.uIntensity.value = MathUtils.lerp(
      castGlowUniforms.uIntensity.value,
      targetPatchIntensity,
      stateBlend
    );

    const baseLightIntensity = isLight ? 0.28 : 0.58;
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

    // Update braided request streams: active client -> Winged-H -> live target pane, plus idle-client wisps.
    const aPos = AGENT_ANCHORS[activeKey];
    const pPos = paneRigs[activeKey].group.position;
    const sPosAttr = streamGeom.getAttribute("position") as BufferAttribute;
    const sSizeAttr = streamGeom.getAttribute("aSize") as BufferAttribute;
    const sAlphaAttr = streamGeom.getAttribute("aAlpha") as BufferAttribute;

    const orbScale = isLight ? 0.96 : 1.0;
    streamUniforms.uTime.value = elapsed;
    let idleSlot = 0;
    for (const key of ["read", "approve", "block"] as const) {
      if (key !== activeKey && idleSlot < idleAnchors.length) {
        idleAnchors[idleSlot] = AGENT_ANCHORS[key];
        idleSlot += 1;
      }
    }

    for (let i = 0; i < streamCount; i += 1) {
      const m = streamMeta[i]!;
      if (!reducedMotion) {
        m.t = (m.t + dt * m.speed * (burstTimer > 0 ? 1.95 : 1.0)) % 1;
      }
      if (m.strand === WISP_STRAND) {
        sampleWisp(m, elapsed, idleAnchors[m.wisp] ?? aPos);
      } else {
        sampleStream(m, elapsed, behavior, aPos, pPos, isMobileCompact);
      }
      sPosAttr.setXYZ(i, streamOut.x, streamOut.y, streamOut.z);
      sSizeAttr.setX(i, m.baseSize * streamOut.size * orbScale * (burstTimer > 0 ? 1.2 : 1.0));
      sAlphaAttr.setX(i, isLight ? Math.min(0.96, streamOut.alpha * 0.98) : streamOut.alpha);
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
        gateTop: projectWorldPoint(isMobileCompact ? GATE_BOTTOM_ANCHOR_MOBILE : GATE_TOP_ANCHOR),
      });
    }

    if (!reducedMotion && isStageVisible && !isTabHidden) {
      rafId = window.requestAnimationFrame(animate);
    } else {
      rafId = 0;
    }
  }

  try {
    resize();
    updateTargetTone();
    // Pre-compile all state shaders (approve orbit/branches + block impact ripples) up front so
    // switching into approve/block never stalls mid-frame or flashes during compositor layer promotion.
    amberOrbitGroup.visible = true;
    amberBranchesGroup.visible = true;
    blockImpactGroup.visible = true;
    renderer.compile(scene, camera);
    amberOrbitGroup.visible = false;
    amberBranchesGroup.visible = false;
    blockImpactGroup.visible = false;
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
      palette = readPortalPalette(isLight);
      lightAmberOrbColor.copy(palette.lightAmberParticle);
      updateTargetTone();
      ambientLight.intensity = isLight ? 1.24 : 0.84;
      keyLight.color.copy(palette.neutralLight);
      keyLight.intensity = isLight ? 1.25 : 1.75;
      rimLight.intensity = isLight ? 0.76 : 1.32;
      portalPointLight.intensity = isLight ? 0.45 : 0.95;
      wingAccentMat.color.copy(palette.chassisMetallic);
      wingAccentMat.emissive.copy(palette.accentDeep);
      wingAccentMat.emissiveIntensity = isLight ? 0.08 : 0.16;
      wingAccentMat.metalness = isLight ? 0.24 : 0.56;
      wingAccentMat.roughness = isLight ? 0.34 : 0.22;
      wingAccentMat.clearcoat = isLight ? 0.36 : 0.92;
      wingAccentMat.clearcoatRoughness = isLight ? 0.26 : 0.14;
      wingContrastMat.color.copy(palette.wingContrast);
      wingContrastMat.emissive.copy(palette.wingContrastEmissive);
      wingContrastMat.emissiveIntensity = isLight ? 0.03 : 0.18;
      wingContrastMat.metalness = isLight ? 0.16 : 0.24;
      wingContrastMat.roughness = isLight ? 0.36 : 0.2;
      wingContrastMat.clearcoat = isLight ? 0.24 : 0.9;
      wingContrastMat.clearcoatRoughness = isLight ? 0.28 : 0.12;
      amberOrbitUniforms.uColor.value.copy(palette.amberTrack);
      amberBranchMat.color.copy(palette.amberTrack);
      for (const ripple of blockRippleRings) {
        ripple.mat.color.copy(palette.danger);
        ripple.mat.emissive.copy(palette.danger);
      }
      const ambientAlphaAttr = ambientGeom.getAttribute("aAlpha") as BufferAttribute;
      for (let i = 0; i < ambientCount; i += 1) {
        ambientAlphaAttr.setX(
          i,
          (isLight ? 0.07 : 0.14) + seeded(i * 7 + 2) * (isLight ? 0.12 : 0.24)
        );
      }
      ambientAlphaAttr.needsUpdate = true;
      shellUniforms.uColor.value.copy(palette.shellGlass);
      shellUniforms.uOpacity.value = isLight ? 0.2 : 0.26;
      shellUniforms.uSheenOpacity.value = isLight ? 0.06 : 0.095;
      globeShellUniforms.uOpacity.value = isLight ? 0.54 : 0.74;
      globeShellUniforms.uSheenOpacity.value = isLight ? 0.16 : 0.24;
      globeUniforms.uOpacity.value = isLight ? 0.44 : 0.62;
      portalNeckUniforms.uColor.value.copy(palette.neckGlass);
      portalNeckUniforms.uOpacity.value = isLight ? 0.22 : 0.28;
      worldBackMat.opacity = isLight ? 0.2 : 0.22;
      worldFrontMat.opacity = isLight ? 0.34 : 0.36;
      if (worldMapCtx) {
        drawWorldMapTexture(worldMapCtx, palette);
        worldMapTexture.needsUpdate = true;
      }
      castGlowMat.blending = isLight ? NormalBlending : AdditiveBlending;
      ambientUniforms.uColor.value.copy(palette.ambientDust);
      ambientUniforms.uSharpness.value = isLight ? 0.3 : 0.2;
      ambientUniforms.uCoreGlow.value = isLight ? 0.12 : 0.24;
      ambientMat.blending = isLight ? NormalBlending : AdditiveBlending;
      streamUniforms.uNeutral.value.copy(palette.ambientDust);
      streamUniforms.uSharpness.value = isLight ? 0.34 : 0.22;
      streamUniforms.uCoreGlow.value = isLight ? 0.06 : 0.38;
      streamMat.blending = isLight ? NormalBlending : AdditiveBlending;
      mutedGlassColor.copy(palette.mutedGlass);
      for (const key of ["read", "approve", "block"] as const) {
        paneRigs[key].glassMat.color
          .copy(mutedGlassColor)
          .lerp(palette.glass, paneRigs[key].activeMix);
      }
      redrawAllCardTextures();
      if (reducedMotion || !isStageVisible || isTabHidden) {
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
        if (m.strand < WISP_STRAND && m.t >= 0.46) {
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
