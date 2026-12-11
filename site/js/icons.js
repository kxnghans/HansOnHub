/*
 * Centralized SVG icon registry built with createElementNS for strict CSP compliance.
 * Every icon inherits currentColor so Light and Dark modes require zero duplicate assets.
 */

const SVG_NS = "http://www.w3.org/2000/svg";
const GEMINI_SPARKLE_PATH =
  "M12 2C12 7.523 16.477 12 22 12C16.477 12 12 16.477 12 22C12 16.477 7.523 12 2 12C7.523 12 12 7.523 12 2Z";
let gradientCounter = 0;

/* Geometric shape definitions on a uniform 24x24 Lucide-compatible stroke grid. */
const ICON_SHAPES = {
  sun: [
    ["circle", { cx: "12", cy: "12", r: "4" }],
    ["path", { d: "M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41" }],
  ],
  moon: [
    ["path", { d: "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" }],
  ],
  monitor: [
    ["rect", { x: "2", y: "3", width: "20", height: "14", rx: "2" }],
    ["path", { d: "M8 21h8M12 17v4" }],
  ],
  search: [
    ["circle", { cx: "11", cy: "11", r: "7" }],
    ["path", { d: "m20 20-3.5-3.5" }],
  ],
  close: [
    ["path", { d: "M18 6 6 18M6 6l12 12" }],
  ],
  arrowUpRight: [
    ["path", { d: "M7 17 17 7M7 7h10v10" }],
  ],
  arrowRight: [
    ["path", { d: "M5 12h14M13 6l6 6-6 6" }],
  ],
  play: [
    ["polygon", { points: "6 4 20 12 6 20 6 4" }],
  ],
  stop: [
    ["rect", { x: "6", y: "6", width: "12", height: "12", rx: "1.5" }],
  ],
  copy: [
    ["rect", { x: "9", y: "9", width: "13", height: "13", rx: "2" }],
    ["path", { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" }],
  ],
  check: [
    ["path", { d: "M20 6 9 17l-5-5" }],
  ],
  shield: [
    ["path", { d: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" }],
  ],
  lock: [
    ["rect", { x: "4", y: "11", width: "16", height: "10", rx: "2" }],
    ["path", { d: "M8 11V7a4 4 0 0 1 8 0v4" }],
  ],
  terminal: [
    ["path", { d: "m4 17 6-6-6-6M12 19h8" }],
  ],
  globe: [
    ["circle", { cx: "12", cy: "12", r: "10" }],
    ["path", { d: "M2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10Z" }],
  ],
  cpu: [
    ["rect", { x: "6", y: "6", width: "12", height: "12", rx: "2" }],
    ["rect", { x: "10", y: "10", width: "4", height: "4" }],
    ["path", { d: "M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4" }],
  ],
  layers: [
    ["polygon", { points: "12 2 2 7 12 12 22 7 12 2" }],
    ["path", { d: "m2 12 10 5 10-5M2 17l10 5 10-5" }],
  ],
  sparkles: [
    ["path", { d: "M12 3 9.5 9.5 3 12l6.5 2.5L12 21l2.5-6.5L21 12l-6.5-2.5L12 3Z" }],
    ["path", { d: "M5 3v4M3 5h4M19 17v4M17 19h4" }],
  ],
  book: [
    ["path", { d: "M4 19.5A2.5 2.5 0 0 1 6.5 17H20" }],
    ["path", { d: "M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" }],
  ],
  code: [
    ["path", { d: "m16 18 6-6-6-6M8 6l-6 6 6 6" }],
  ],
  sliders: [
    ["path", { d: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4" }],
  ],
  zap: [
    ["polygon", { points: "13 2 3 14 12 14 11 22 21 10 12 10 13 2" }],
  ],
  key: [
    ["circle", { cx: "7.5", cy: "15.5", r: "4.5" }],
    ["path", { d: "m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3" }],
  ],
  refresh: [
    ["path", { d: "M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" }],
    ["path", { d: "M3 3v5h5M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" }],
    ["path", { d: "M16 16h5v5" }],
  ],
  alertTriangle: [
    ["path", { d: "M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" }],
    ["path", { d: "M12 9v4M12 17h.01" }],
  ],
  checkCircle: [
    ["circle", { cx: "12", cy: "12", r: "10" }],
    ["path", { d: "m9 12 2 2 4-4" }],
  ],
  trash: [
    ["path", { d: "M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" }],
    ["path", { d: "M10 11v6M14 11v6" }],
  ],
  download: [
    ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3" }],
  ],
  externalLink: [
    ["path", { d: "M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" }],
  ],
  menu: [
    ["path", { d: "M4 7h16M4 12h16M4 17h16" }],
  ],
  chevronRight: [
    ["path", { d: "m9 18 6-6-6-6" }],
  ],
  command: [
    ["path", { d: "M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3Z" }],
  ],
  eye: [
    ["path", { d: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" }],
    ["circle", { cx: "12", cy: "12", r: "3" }],
  ],
  eyeOff: [
    ["path", { d: "M10.73 5.08A10.43 10.43 0 0 1 12 5c6.5 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" }],
    ["path", { d: "M6.61 6.61A13.53 13.53 0 0 0 2 12s3.5 7 10 7a9.74 9.74 0 0 0 5.39-1.61" }],
    ["path", { d: "M2 2l20 20" }],
  ],
  activity: [
    ["path", { d: "M22 12h-4l-3 9-6-18-3 9H2" }],
  ],
  compass: [
    ["circle", { cx: "12", cy: "12", r: "10" }],
    ["polygon", { points: "16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" }],
  ],
  wrench: [
    ["path", { d: "M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z" }],
  ],
  server: [
    ["rect", { x: "2", y: "3", width: "20", height: "8", rx: "2" }],
    ["rect", { x: "2", y: "13", width: "20", height: "8", rx: "2" }],
    ["path", { d: "M6 7h.01M6 17h.01" }],
  ],
  user: [
    ["path", { d: "M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2" }],
    ["circle", { cx: "12", cy: "7", r: "4" }],
  ],
  /* Control Portal 5-pillar & auth semantic icons (uniform 24x24 Lucide stroke grid). */
  pause: [
    ["rect", { x: "6", y: "4", width: "4", height: "16", rx: "1" }],
    ["rect", { x: "14", y: "4", width: "4", height: "16", rx: "1" }],
  ],
  power: [
    ["path", { d: "M12 2v10M18.36 6.64a9 9 0 1 1-12.73 0" }],
  ],
  upload: [
    ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" }],
  ],
  cloud: [
    ["path", { d: "M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z" }],
  ],
  link: [
    ["path", { d: "M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" }],
    ["path", { d: "M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" }],
  ],
  radio: [
    ["circle", { cx: "12", cy: "12", r: "2" }],
    ["path", { d: "M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14" }],
  ],
  wifi: [
    ["path", { d: "M5 12.55a11 11 0 0 1 14.08 0M1.42 9a16 16 0 0 1 21.16 0M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01" }],
  ],
  creditCard: [
    ["rect", { x: "2", y: "5", width: "20", height: "14", rx: "2" }],
    ["path", { d: "M2 10h20" }],
  ],
  gauge: [
    ["path", { d: "m12 14 4-4M3.34 19a10 10 0 1 1 17.32 0" }],
  ],
  folder: [
    ["path", { d: "M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" }],
  ],
  folderLock: [
    ["path", { d: "M10 20H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H20a2 2 0 0 1 2 2v2.5" }],
    ["rect", { x: "14", y: "15", width: "8", height: "5", rx: "1" }],
    ["path", { d: "M16 15v-2a2 2 0 1 1 4 0v2" }],
  ],
  shieldCheck: [
    ["path", { d: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" }],
    ["path", { d: "m9 12 2 2 4-4" }],
  ],
  shieldAlert: [
    ["path", { d: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" }],
    ["path", { d: "M12 8v4M12 16h.01" }],
  ],
  shieldOff: [
    ["path", { d: "m2 2 20 20M5 5a1 1 0 0 0-1 1v7c0 5 3.5 7.5 7.67 8.94a1 1 0 0 0 .67.01c2.35-.82 4.48-1.97 5.9-3.71M9.3 3.74 12 3l8 3v7a10.5 10.5 0 0 1-.46 3.06" }],
  ],
  logIn: [
    ["path", { d: "M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M10 17l5-5-5-5M15 12H3" }],
  ],
  logOut: [
    ["path", { d: "M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" }],
  ],
  clock: [
    ["circle", { cx: "12", cy: "12", r: "10" }],
    ["path", { d: "M12 6v6l4 2" }],
  ],
  bell: [
    ["path", { d: "M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" }],
  ],
  ban: [
    ["circle", { cx: "12", cy: "12", r: "10" }],
    ["path", { d: "m4.9 4.9 14.2 14.2" }],
  ],
  plus: [
    ["path", { d: "M12 5v14M5 12h14" }],
  ],
  moreHorizontal: [
    ["circle", { cx: "12", cy: "12", r: "1", fill: "currentColor" }],
    ["circle", { cx: "19", cy: "12", r: "1", fill: "currentColor" }],
    ["circle", { cx: "5", cy: "12", r: "1", fill: "currentColor" }],
  ],
  /* Official 4-color Google identity mark for standalone Sign In OAuth button. */
  brandGoogle: [
    ["path", { d: "M21.8 12.23c0-.72-.06-1.41-.18-2.08H12v3.94h5.49a4.7 4.7 0 0 1-2.04 3.08v2.56h3.3c1.93-1.78 3.05-4.4 3.05-7.5Z", fill: "#4285F4", stroke: "none" }],
    ["path", { d: "M12 22c2.76 0 5.07-.91 6.76-2.47l-3.3-2.56c-.91.61-2.08.98-3.46.98-2.66 0-4.91-1.8-5.72-4.21H2.87v2.64A10.2 10.2 0 0 0 12 22Z", fill: "#34A853", stroke: "none" }],
    ["path", { d: "M6.28 13.74a6.12 6.12 0 0 1 0-3.48V7.62H2.87a10.2 10.2 0 0 0 0 8.76l3.41-2.64Z", fill: "#FBBC05", stroke: "none" }],
    ["path", { d: "M12 6.05c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.06 2.99 14.76 2 12 2A10.2 10.2 0 0 0 2.87 7.62l3.41 2.64c.81-2.41 3.06-4.21 5.72-4.21Z", fill: "#EA4335", stroke: "none" }],
  ],
  /* Authentic local multi-color browser marks (strictly inline SVG, zero external requests). */
  brandChrome: [
    ["path", { d: "M12 2.5A9.5 9.5 0 0 1 20.23 7.25H12A4.75 4.75 0 0 0 7.6 10.1L4.1 4.05A9.48 9.48 0 0 1 12 2.5Z", fill: "#EA4335", stroke: "none" }],
    ["path", { d: "M4.1 4.05 8.15 11.1A4.75 4.75 0 0 0 12 16.75L8.2 20.72A9.5 9.5 0 0 1 4.1 4.05Z", fill: "#34A853", stroke: "none" }],
    ["path", { d: "M12 7.25H20.23A9.5 9.5 0 0 1 8.2 20.72L12.1 14.2A4.75 4.75 0 0 0 12 7.25Z", fill: "#FBBC05", stroke: "none" }],
    ["circle", { cx: "12", cy: "12", r: "4.6", fill: "#FFFFFF", stroke: "none" }],
    ["circle", { cx: "12", cy: "12", r: "3.5", fill: "#4285F4", stroke: "none" }],
  ],
  brandBrave: [
    ["path", { d: "M12 2.4 19.6 5.6 18.2 14.9 12 21.6 5.8 14.9 4.4 5.6 12 2.4Z", fill: "#FB542B", stroke: "none" }],
    ["path", { d: "M12 5.2 16.4 7.5 15.2 13.6 12 17.6 8.8 13.6 7.6 7.5 12 5.2Z", fill: "#FFFFFF", "fill-opacity": "0.92", stroke: "none" }],
    ["path", { d: "M9.3 9.7 12 11.2 14.7 9.7 13.7 13.3 12 14.8 10.3 13.3 9.3 9.7Z", fill: "#FB542B", stroke: "none" }],
  ],
  brandEdge: [
    ["path", { d: "M19.8 14.4A8.6 8.6 0 1 1 12.6 3.5c4.7 0 8.1 3.2 8.1 6.7 0 2.7-2 4.4-4.7 4.4h-2.5a3.3 3.3 0 1 1 0-6.6c1.5 0 2.7.9 3 2.1", fill: "none", stroke: "#0EA5E9", "stroke-width": "2.6" }],
    ["path", { d: "M6.1 16.7A8.6 8.6 0 0 0 18.6 17.2", fill: "none", stroke: "#34D399", "stroke-width": "2.6" }],
    ["circle", { cx: "12.8", cy: "11.4", r: "2.3", fill: "#0284C7", stroke: "none" }],
  ],
  brandChromium: [
    ["circle", { cx: "12", cy: "12", r: "9.2", fill: "#3B82F6", "fill-opacity": "0.22", stroke: "#60A5FA", "stroke-width": "1.6" }],
    ["circle", { cx: "12", cy: "12", r: "4.1", fill: "#FFFFFF", stroke: "none" }],
    ["circle", { cx: "12", cy: "12", r: "2.9", fill: "#2563EB", stroke: "none" }],
    ["path", { d: "M12 7.9h8.2M8.4 14.1 4.4 7.1M15.6 14.1 11.6 20.9", stroke: "#60A5FA", "stroke-width": "1.5" }],
  ],
  brandArc: [
    ["path", { d: "M4.5 19.2A7.8 7.8 0 0 1 19.5 19.2", fill: "none", stroke: "#5B6CFF", "stroke-width": "2.5" }],
    ["path", { d: "M7.8 19.2A4.4 4.4 0 0 1 16.2 19.2", fill: "none", stroke: "#8FA0FF", "stroke-width": "2.1" }],
    ["circle", { cx: "12", cy: "6.4", r: "2.1", fill: "#5B6CFF", stroke: "none" }],
  ],
  brandVivaldi: [
    ["rect", { x: "2.8", y: "2.8", width: "18.4", height: "18.4", rx: "5.2", fill: "#EF3939", stroke: "none" }],
    ["path", { d: "M7.6 8.2 11.4 16a.7.7 0 0 0 1.24 0l3.76-7.8", fill: "none", stroke: "#FFFFFF", "stroke-width": "2.3" }],
    ["circle", { cx: "16.3", cy: "8.4", r: "1.35", fill: "#FFFFFF", stroke: "none" }],
  ],
  brandOpera: [
    ["ellipse", { cx: "12", cy: "12", rx: "8.2", ry: "9", fill: "none", stroke: "#FF1B2D", "stroke-width": "3.1" }],
    ["ellipse", { cx: "12.4", cy: "12", rx: "4.4", ry: "6", fill: "none", stroke: "#C8102E", "stroke-width": "1.2" }],
  ],
  /* Verified official local MCP client marks (Claude, Cursor, Codex, Executor, T3 Code, Gemini, Windsurf, VS Code, Cline, Zed, MCP). */
  brandClaude: [
    [
      "path",
      {
        transform: "translate(1 1) scale(0.0859)",
        d: "m50.228 170.321 50.357-28.257.843-2.463-.843-1.361h-2.462l-8.426-.518-28.775-.778-24.952-1.037-24.175-1.296-6.092-1.297L0 125.796l.583-3.759 5.12-3.434 7.324.648 16.202 1.101 24.304 1.685 17.629 1.037 26.118 2.722h4.148l.583-1.685-1.426-1.037-1.101-1.037-25.147-17.045-27.22-18.017-14.258-10.37-7.713-5.25-3.888-4.925-1.685-10.758 7-7.713 9.397.649 2.398.648 9.527 7.323 20.35 15.75L94.817 91.9l3.889 3.24 1.555-1.102.195-.777-1.75-2.917-14.453-26.118-15.425-26.572-6.87-11.018-1.814-6.61c-.648-2.723-1.102-4.991-1.102-7.778l7.972-10.823L71.42 0 82.05 1.426l4.472 3.888 6.61 15.101 10.694 23.786 16.591 32.34 4.861 9.592 2.592 8.879.973 2.722h1.685v-1.556l1.36-18.211 2.528-22.36 2.463-28.776.843-8.1 4.018-9.722 7.971-5.25 6.222 2.981 5.12 7.324-.713 4.73-3.046 19.768-5.962 30.98-3.889 20.739h2.268l2.593-2.593 10.499-13.934 17.628-22.036 7.778-8.749 9.073-9.657 5.833-4.601h11.018l8.1 12.055-3.628 12.443-11.342 14.388-9.398 12.184-13.48 18.147-8.426 14.518.778 1.166 2.01-.194 30.46-6.481 16.462-2.982 19.637-3.37 8.88 4.148.971 4.213-3.5 8.62-20.998 5.184-24.628 4.926-36.682 8.685-.454.324.519.648 16.526 1.555 7.065.389h17.304l32.21 2.398 8.426 5.574 5.055 6.805-.843 5.184-12.962 6.611-17.498-4.148-40.83-9.721-14-3.5h-1.944v1.167l11.666 11.406 21.387 19.314 26.767 24.887 1.36 6.157-3.434 4.86-3.63-.518-23.526-17.693-9.073-7.972-20.545-17.304h-1.36v1.814l4.73 6.935 25.017 37.59 1.296 11.536-1.814 3.76-6.481 2.268-7.13-1.297-14.647-20.544-15.1-23.138-12.185-20.739-1.49.843-7.194 77.448-3.37 3.953-7.778 2.981-6.48-4.925-3.436-7.972 3.435-15.749 4.148-20.544 3.37-16.333 3.046-20.285 1.815-6.74-.13-.454-1.49.194-15.295 20.999-23.267 31.433-18.406 19.702-4.407 1.75-7.648-3.954.713-7.064 4.277-6.286 25.47-32.405 15.36-20.092 9.917-11.6-.065-1.686h-.583L44.07 198.125l-12.055 1.555-5.185-4.86.648-7.972 2.463-2.593 20.35-13.999-.064.065Z",
        fill: "#D97757",
        stroke: "none",
      },
    ],
  ],
  brandCursor: [
    [
      "path",
      {
        transform: "translate(2.7 1.2) scale(0.0405)",
        d: "M457.43 125.94 244.42 2.96a22.13 22.13 0 0 0-22.12 0L9.3 125.94C3.55 129.26 0 135.4 0 142.05v247.99c0 6.65 3.55 12.79 9.3 16.11l213.01 122.98a22.13 22.13 0 0 0 22.12 0l213.01-122.98c5.75-3.32 9.3-9.46 9.3-16.11V142.05c0-6.65-3.55-12.79-9.3-16.11zm-13.38 26.05L238.42 508.15c-1.39 2.4-5.06 1.42-5.06-1.36V273.58c0-4.66-2.49-8.97-6.53-11.31L24.87 145.67c-2.4-1.39-1.42-5.06 1.36-5.06h411.26c5.84 0 9.49 6.33 6.57 11.39h-.01Z",
        fill: "currentColor",
        stroke: "none",
      },
    ],
  ],
  brandCodex: [
    [
      "path",
      {
        d: "M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z",
        fill: "currentColor",
        "fill-rule": "evenodd",
        "clip-rule": "evenodd",
        stroke: "none",
      },
    ],
  ],
  brandExecutor: [
    ["circle", { cx: "12", cy: "12", r: "10.2", fill: "#0A0A0A", stroke: "currentColor", "stroke-opacity": "0.2", "stroke-width": "0.75" }],
    [
      "path",
      {
        d: "M8.2 5.9c0-.25.2-.4.5-.4h5.6c.45 0 .75.25.8.75l.25 3.1c.02.3-.18.45-.42.45-.2 0-.35-.15-.4-.4-.25-1.7-1.15-2.75-2.95-2.75h-.75c-.55 0-.8.3-.8.85v1.6l4.05 3.95c.25.25.25.6 0 .85l-4.05 3.95v1.5c0 .6.3.9.9.9h.75c1.75 0 2.65-1.1 2.95-2.9.05-.25.2-.4.4-.4.24 0 .44.15.42.45l-.25 3.25c-.05.5-.35.75-.8.75H8.7c-.3 0-.5-.15-.5-.4 0-.2.15-.32.45-.38.65-.12.9-.35.9-1.05V7.33c0-.7-.25-.93-.9-1.05-.3-.06-.45-.18-.45-.38ZM10.05 10.65v3.7c0 .3.25.45.55.35.95-.3 1.9-1.05 2.7-2.2-.8-1.15-1.75-1.9-2.7-2.2-.3-.1-.55.05-.55.35Z",
        fill: "#F5F3EB",
        "fill-rule": "evenodd",
        stroke: "none",
      },
    ],
  ],
  brandT3Code: [
    ["rect", { x: "1.5", y: "1.5", width: "21", height: "21", rx: "3.2", fill: "#0B0B0C", stroke: "currentColor", "stroke-opacity": "0.2", "stroke-width": "0.75" }],
    [
      "path",
      {
        transform: "translate(1.5 1.5) scale(0.164)",
        fill: "#FFFFFF",
        stroke: "none",
        d: "M33.4509 93V47.56H15.5309V37H64.3309V47.56H46.4109V93H33.4509ZM86.7253 93.96C82.832 93.96 78.9653 93.4533 75.1253 92.44C71.2853 91.3733 68.032 89.88 65.3653 87.96L70.4053 78.04C72.5386 79.5867 75.0186 80.8133 77.8453 81.72C80.672 82.6267 83.5253 83.08 86.4053 83.08C89.6586 83.08 92.2186 82.44 94.0853 81.16C95.952 79.88 96.8853 78.12 96.8853 75.88C96.8853 73.7467 96.0586 72.0667 94.4053 70.84C92.752 69.6133 90.0853 69 86.4053 69H80.4853V60.44L96.0853 42.76L97.5253 47.4H68.1653V37H107.365V45.4L91.8453 63.08L85.2853 59.32H89.0453C95.9253 59.32 101.125 60.8667 104.645 63.96C108.165 67.0533 109.925 71.0267 109.925 75.88C109.925 79.0267 109.099 81.9867 107.445 84.76C105.792 87.48 103.259 89.6933 99.8453 91.4C96.432 93.1067 92.0586 93.96 86.7253 93.96Z",
      },
    ],
  ],
  brandGemini: [
    ["path", { d: GEMINI_SPARKLE_PATH, fill: "#4285F4", stroke: "none" }],
  ],
  brandWindsurf: [
    ["path", { d: "M3.4 9.2c2.2-2.6 4.4-2.6 6.6 0s4.4 2.6 6.6 0 2.6-1.8 4-1.2", fill: "none", stroke: "#06B6D4", "stroke-width": "2.3" }],
    ["path", { d: "M3.4 15.2c2.2-2.6 4.4-2.6 6.6 0s4.4 2.6 6.6 0 2.6-1.8 4-1.2", fill: "none", stroke: "#38BDF8", "stroke-width": "2.3" }],
  ],
  brandVscode: [
    ["path", { d: "M16.8 3.2 20.6 5v14l-3.8 1.8-9.2-8.8 9.2-8.8Z", fill: "#007ACC", "fill-opacity": "0.24", stroke: "#22A6F2", "stroke-width": "1.8" }],
    ["path", { d: "M16.8 3.2 4.2 15.2l2.2 1.8L20.6 5M16.8 20.8 4.2 8.8l2.2-1.8L20.6 19", fill: "none", stroke: "#22A6F2", "stroke-width": "1.9" }],
  ],
  brandCline: [
    ["rect", { x: "3.2", y: "5.2", width: "17.6", height: "13.6", rx: "4", fill: "currentColor", "fill-opacity": "0.1", stroke: "currentColor", "stroke-width": "1.7" }],
    ["circle", { cx: "9.2", cy: "12", r: "1.6", fill: "var(--accent)", stroke: "none" }],
    ["circle", { cx: "14.8", cy: "12", r: "1.6", fill: "var(--accent)", stroke: "none" }],
    ["path", { d: "M12 2.4v2.6", stroke: "currentColor", "stroke-width": "1.7" }],
  ],
  brandZed: [
    ["rect", { x: "3.2", y: "3.2", width: "17.6", height: "17.6", rx: "3.2", fill: "#3B82F6", "fill-opacity": "0.14", stroke: "#3B82F6", "stroke-width": "1.6" }],
    ["path", { d: "M7.6 8.2h8.8l-8.8 7.6h8.8", fill: "none", stroke: "#3B82F6", "stroke-width": "2.2" }],
  ],
  brandMcp: [
    ["path", { d: "M6.5 14.5 12 9a3.2 3.2 0 0 1 4.5 4.5L11 19", fill: "none", stroke: "var(--accent)", "stroke-width": "1.85" }],
    ["path", { d: "M9.5 17.5 15 12a3.2 3.2 0 0 1 4.5 4.5L16 20", fill: "none", stroke: "currentColor", "stroke-width": "1.65", "stroke-opacity": "0.75" }],
    ["circle", { cx: "6.2", cy: "6.8", r: "2.2", fill: "var(--accent)", stroke: "none" }],
  ],
  /* Authentic local site marks (strictly local SVG, zero third-party network calls). */
  siteGmail: [
    ["rect", { x: "2.6", y: "4.8", width: "18.8", height: "14.4", rx: "2.4", fill: "#FFFFFF", stroke: "#E2E8F0", "stroke-width": "0.8" }],
    ["path", { d: "M4.5 17.8V8.2l7.5 5.4 7.5-5.4v9.6", fill: "none", stroke: "#EA4335", "stroke-width": "2.4" }],
    ["path", { d: "M4.5 17.8V10.5", stroke: "#4285F4", "stroke-width": "2.4" }],
    ["path", { d: "M19.5 17.8V10.5", stroke: "#34A853", "stroke-width": "2.4" }],
  ],
  siteGithub: [
    ["path", { d: "M15 21v-3.5c0-1 .1-1.4-.5-2 2.8-.3 5.5-1.4 5.5-6a4.6 4.6 0 0 0-1.3-3.2 4.2 4.2 0 0 0-.1-3.2s-1.1-.3-3.5 1.3a12.3 12.3 0 0 0-6.2 0C6.5 2.8 5.4 3.1 5.4 3.1a4.2 4.2 0 0 0-.1 3.2A4.6 4.6 0 0 0 4 9.5c0 4.6 2.7 5.7 5.5 6-.6.6-.6 1.2-.5 2V21" }],
    ["path", { d: "M9 18c-4.5 2-5-2-7-2" }],
  ],
  siteInstagram: [
    ["rect", { x: "3", y: "3", width: "18", height: "18", rx: "5" }],
    ["circle", { cx: "12", cy: "12", r: "4" }],
    ["circle", { cx: "17.4", cy: "6.6", r: "1.1", fill: "currentColor", stroke: "none" }],
  ],
  siteLinear: [
    ["circle", { cx: "12", cy: "12", r: "9" }],
    ["path", { d: "M5.2 14.4 9.6 18.8M4 11 13 20M6.4 7.6 16.4 17.6" }],
  ],
  siteStripe: [
    ["rect", { x: "2.8", y: "2.8", width: "18.4", height: "18.4", rx: "4.2", fill: "#635BFF", stroke: "none" }],
    ["path", { d: "M15 9.1c-.85-.55-1.95-.85-3.15-.85-1.75 0-2.85.8-2.85 2 0 2.55 5.9 1.55 5.9 4.8 0 1.55-1.35 2.65-3.35 2.65-1.45 0-2.65-.42-3.55-1.02", fill: "none", stroke: "#FFFFFF", "stroke-width": "2.25" }],
  ],
  siteNotion: [
    ["path", { d: "M5 5.5 16.5 4.2 19 6.2v12.8l-11.5 1.2L5 18.2V5.5Z" }],
    ["path", { d: "M8.8 16.4V9.4l5.6 6.8V9.2" }],
  ],
  siteSlack: [
    ["rect", { x: "13", y: "3", width: "3", height: "7", rx: "1.5" }],
    ["rect", { x: "14", y: "13", width: "7", height: "3", rx: "1.5" }],
    ["rect", { x: "8", y: "14", width: "3", height: "7", rx: "1.5" }],
    ["rect", { x: "3", y: "8", width: "7", height: "3", rx: "1.5" }],
  ],
  siteVercel: [
    ["polygon", { points: "12 4.5 21 19.5 3 19.5", fill: "currentColor", stroke: "none" }],
  ],
  siteFigma: [
    ["path", { d: "M9 3.5h3V9H9a2.75 2.75 0 0 1 0-5.5Z" }],
    ["path", { d: "M12 3.5h3a2.75 2.75 0 0 1 0 5.5h-3V3.5Z" }],
    ["path", { d: "M9 9h3v5.5H9A2.75 2.75 0 0 1 9 9Z" }],
    ["circle", { cx: "14.75", cy: "11.75", r: "2.75" }],
    ["path", { d: "M9 14.5h3v2.75A2.75 2.75 0 1 1 9 14.5Z" }],
  ],
  siteX: [
    ["path", { d: "M4.5 4.5h3.8l11.2 15h-3.8L4.5 4.5Z" }],
    ["path", { d: "M19.5 4.5 13.4 11.4M10.6 12.6 4.5 19.5" }],
  ],
};

/* Bespoke 64x64 HansOnHub Winged-H Globe emblem (accent wings + contrast facets/globe grid). */
const BRAND_MARK_SHAPES = [
  /* Upper-left winged arm (accent underlaps contrast wedge by 0.4px to avoid diagonal AA seam). */
  ["path", { d: "M4 6.8H12.2L20.1 12.4V27.2L15.6 23.6V15L4 6.8Z", class: "hh-logo-accent" }],
  ["path", { d: "M15.6 23.2L20.1 26.8H24.17A9.4 9.4 0 0 0 22.68 30.8H15.6V23.2Z", class: "hh-logo-contrast" }],
  ["path", { d: "M10.35 13.4L13.8 15.85V30.8L10.35 27.35V13.4Z", class: "hh-logo-contrast" }],
  /* Lower-left winged arm (full accent channel + outer rail). */
  ["path", { d: "M15.6 33.2H22.68A9.4 9.4 0 0 0 24.17 37.2H20.1V51.6L12.2 57.2H4L15.6 49V33.2Z", class: "hh-logo-accent" }],
  ["path", { d: "M13.8 33.2V48.15L10.35 50.6V36.65L13.8 33.2Z", class: "hh-logo-accent" }],
  /* Upper-right winged arm (full accent channel + outer rail). */
  ["path", { d: "M48.4 30.8H41.32A9.4 9.4 0 0 0 39.83 26.8H43.9V12.4L51.8 6.8H60L48.4 15V30.8Z", class: "hh-logo-accent" }],
  ["path", { d: "M50.2 30.8V15.85L53.65 13.4V27.35L50.2 30.8Z", class: "hh-logo-accent" }],
  /* Lower-right winged arm (accent underlaps contrast wedge by 0.4px to avoid diagonal AA seam). */
  ["path", { d: "M60 57.2H51.8L43.9 51.6V36.8L48.4 40.4V49L60 57.2Z", class: "hh-logo-accent" }],
  ["path", { d: "M48.4 40.8L43.9 37.2H39.83A9.4 9.4 0 0 0 41.32 33.2H48.4V40.8Z", class: "hh-logo-contrast" }],
  ["path", { d: "M53.65 50.6L50.2 48.15V33.2L53.65 36.65V50.6Z", class: "hh-logo-contrast" }],
  /* Centered Web Globe: crisp optical cuts tuned for 28-30px navbar legibility. */
  ["circle", { cx: "32", cy: "32", r: "7.8", class: "hh-logo-accent" }],
  [
    "path",
    {
      d: "M32 24.2V39.8M24.2 32H39.8M32 24.2A3.95 7.8 0 0 0 32 39.8M32 24.2A3.95 7.8 0 0 1 32 39.8M25.4 28.1Q32 29.9 38.6 28.1M25.4 35.9Q32 34.1 38.6 35.9",
      "stroke-width": "1.8",
      "stroke-linecap": "butt",
      class: "hh-logo-globe-line",
    },
  ],
  ["circle", { cx: "32", cy: "32", r: "7.8", "stroke-width": "1.85", class: "hh-logo-globe-ring" }],
];

/* Frozen catalog of supported icon names for validation and discovery. */
export const ICON_NAMES = Object.freeze([...Object.keys(ICON_SHAPES), "brandMark", "logoMark"]);

/* Build the scalable HansOnHub Winged-H Globe logo using DOM SVG APIs (adapts live to data-theme). */
export function brandLogoSvg(options = {}) {
  const { size = 30, className = "", label = "" } = options;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 64 64");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("shape-rendering", "geometricPrecision");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("class", className ? `hh-icon hh-brand-logo ${className}` : "hh-icon hh-brand-logo");

  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  } else {
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
  }

  for (const [tag, attrs] of BRAND_MARK_SHAPES) {
    const child = document.createElementNS(SVG_NS, tag);
    for (const [attrKey, attrVal] of Object.entries(attrs)) {
      child.setAttribute(attrKey, attrVal);
    }
    svg.appendChild(child);
  }
  return svg;
}

/* Alias for consistent logoMark lookups across portal & navbar surfaces. */
export const logoMark = brandLogoSvg;

/* Build a crisp inline SVG node using DOM APIs only (never innerHTML). */
export function icon(name, options = {}) {
  if (name === "brandMark" || name === "logoMark") {
    return brandLogoSvg(options);
  }
  const { size = 18, className = "", label = "", strokeWidth = 1.75 } = options;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", String(strokeWidth));
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("class", className ? `hh-icon ${className}` : "hh-icon");

  /* Decorative icons hide from assistive tech; labeled icons expose role="img". */
  if (label) {
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", label);
  } else {
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
  }

  /* Build per-instance unique gradient IDs for Google Gemini so multiple marks never collide. */
  if (name === "brandGemini") {
    gradientCounter += 1;
    const gradId = `hh-gemini-grad-${gradientCounter}`;
    const defs = document.createElementNS(SVG_NS, "defs");
    const grad = document.createElementNS(SVG_NS, "linearGradient");
    grad.setAttribute("id", gradId);
    grad.setAttribute("x1", "0%");
    grad.setAttribute("y1", "0%");
    grad.setAttribute("x2", "100%");
    grad.setAttribute("y2", "100%");
    const stops = [
      ["0%", "#4285F4"],
      ["52%", "#9B72CB"],
      ["100%", "#D96570"],
    ];
    for (const [offset, stopColor] of stops) {
      const stop = document.createElementNS(SVG_NS, "stop");
      stop.setAttribute("offset", offset);
      stop.setAttribute("stop-color", stopColor);
      grad.appendChild(stop);
    }
    defs.appendChild(grad);
    svg.appendChild(defs);

    const sparkle = document.createElementNS(SVG_NS, "path");
    sparkle.setAttribute("d", GEMINI_SPARKLE_PATH);
    sparkle.setAttribute("fill", `url(#${gradId})`);
    sparkle.setAttribute("stroke", "none");
    svg.appendChild(sparkle);
    return svg;
  }

  const shapes = Object.hasOwn(ICON_SHAPES, name) ? ICON_SHAPES[name] : ICON_SHAPES.compass;
  for (const [tag, attrs] of shapes) {
    const child = document.createElementNS(SVG_NS, tag);
    for (const [attrKey, attrVal] of Object.entries(attrs)) {
      child.setAttribute(attrKey, attrVal);
    }
    svg.appendChild(child);
  }
  return svg;
}

/* Lookup tables mapping canonical browser, client, and popular domain names to local SVG marks. */
const BROWSER_PROFILES = {
  chrome: { icon: "brandChrome", label: "Chrome" },
  brave: { icon: "brandBrave", label: "Brave" },
  edge: { icon: "brandEdge", label: "Edge" },
  arc: { icon: "brandArc", label: "Arc" },
  vivaldi: { icon: "brandVivaldi", label: "Vivaldi" },
  chromium: { icon: "brandChromium", label: "Chromium" },
  opera: { icon: "brandOpera", label: "Opera" },
};

const CLIENT_PROFILES = {
  claude: { icon: "brandClaude", label: "Claude" },
  cursor: { icon: "brandCursor", label: "Cursor" },
  codex: { icon: "brandCodex", label: "Codex" },
  executor: { icon: "brandExecutor", label: "Executor" },
  t3code: { icon: "brandT3Code", label: "T3 Code" },
  gemini: { icon: "brandGemini", label: "Gemini" },
  windsurf: { icon: "brandWindsurf", label: "Windsurf" },
  vscode: { icon: "brandVscode", label: "VS Code" },
  cline: { icon: "brandCline", label: "Cline" },
  zed: { icon: "brandZed", label: "Zed" },
  mcp: { icon: "brandMcp", label: "Any MCP client" },
};

const SITE_DOMAIN_ICONS = [
  ["mail.google.com", "siteGmail"],
  ["gmail.com", "siteGmail"],
  ["mail.com", "siteGmail"],
  ["github.com", "siteGithub"],
  ["github.io", "siteGithub"],
  ["instagram.com", "siteInstagram"],
  ["linear.app", "siteLinear"],
  ["stripe.com", "siteStripe"],
  ["notion.so", "siteNotion"],
  ["notion.site", "siteNotion"],
  ["slack.com", "siteSlack"],
  ["vercel.com", "siteVercel"],
  ["vercel.app", "siteVercel"],
  ["figma.com", "siteFigma"],
  ["x.com", "siteX"],
  ["twitter.com", "siteX"],
];

/* Parse an origin or hostname safely without throwing or making network requests. */
function extractHostParts(originOrHost) {
  const raw = String(originOrHost || "").trim();
  if (!raw) {
    return { display: "local", hostname: "local" };
  }
  try {
    const candidate = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`;
    const parsed = new URL(candidate);
    const hostname = parsed.hostname.toLowerCase();
    const display = parsed.port ? `${hostname}:${parsed.port}` : hostname;
    return { display, hostname };
  } catch {
    const cleaned = raw.replace(/^https?:\/\//i, "").split("/")[0].toLowerCase();
    return { display: cleaned || raw, hostname: cleaned.split(":")[0] || raw.toLowerCase() };
  }
}

/* Deterministic local monogram initial + tonal bucket (0..3) for arbitrary/example domains. */
function domainMonogramMeta(hostname) {
  const stripped = hostname.replace(/^www\./, "");
  const primary = stripped.split(".")[0] || stripped || "H";
  const letter = (primary.match(/[a-z0-9]/i)?.[0] || "H").toUpperCase();
  let hash = 0;
  for (let i = 0; i < stripped.length; i += 1) {
    hash = (hash * 31 + stripped.charCodeAt(i)) % 997;
  }
  return { letter, tone: String(hash % 4) };
}

function resolveSiteIcon(hostname) {
  const normalized = hostname.replace(/^www\./, "");
  for (const [domain, iconName] of SITE_DOMAIN_ICONS) {
    if (normalized === domain || normalized.endsWith(`.${domain}`)) {
      return iconName;
    }
  }
  return "";
}

/* Compact 1px badge displaying a local browser silhouette (Chrome, Brave, Edge, Arc, Vivaldi, Chromium, Opera). */
export function browserBadge(name = "Chromium", options = {}) {
  const raw = String(name || "Chromium").trim();
  const lower = raw.toLowerCase();
  let key = "chromium";
  if (lower.includes("brave")) {
    key = "brave";
  } else if (lower.includes("edge")) {
    key = "edge";
  } else if (lower.includes("arc")) {
    key = "arc";
  } else if (lower.includes("vivaldi")) {
    key = "vivaldi";
  } else if (lower.includes("opera")) {
    key = "opera";
  } else if (lower.includes("chrome")) {
    key = "chrome";
  }
  const profile = BROWSER_PROFILES[key];
  const label = options.label || (raw && lower !== key ? raw : profile.label);

  const pill = document.createElement("span");
  pill.className = options.className ? `brand-pill browser-pill ${options.className}` : "brand-pill browser-pill";
  pill.dataset.browser = key;

  const iconSlot = document.createElement("span");
  iconSlot.className = "brand-pill-icon";
  iconSlot.appendChild(icon(profile.icon, { size: options.size || 14 }));

  const text = document.createElement("span");
  text.className = "brand-pill-label";
  text.textContent = label;

  pill.append(iconSlot, text);
  return pill;
}

/* Compact 1px badge displaying a local MCP client mark (Claude, Cursor, Codex, Executor, T3 Code, Gemini, Windsurf, VS Code, Cline, Zed). */
export function clientBadge(name = "Claude", options = {}) {
  const raw = String(name || "Claude").trim();
  const lower = raw.toLowerCase();
  let key = "";
  if (lower.includes("claude")) {
    key = "claude";
  } else if (lower.includes("cursor")) {
    key = "cursor";
  } else if (lower.includes("codex") || lower.includes("openai")) {
    key = "codex";
  } else if (lower.includes("executor")) {
    key = "executor";
  } else if (lower.includes("t3 code") || lower.includes("t3code") || lower === "t3") {
    key = "t3code";
  } else if (lower.includes("gemini")) {
    key = "gemini";
  } else if (lower.includes("windsurf")) {
    key = "windsurf";
  } else if (lower.includes("vs code") || lower.includes("vscode")) {
    key = "vscode";
  } else if (lower.includes("cline")) {
    key = "cline";
  } else if (lower === "zed" || lower.includes("zed ")) {
    key = "zed";
  } else if (lower.includes("mcp")) {
    key = "mcp";
  }
  const profile = key ? CLIENT_PROFILES[key] : null;
  const iconName = profile ? profile.icon : "cpu";
  const label = options.label || (raw || (profile ? profile.label : "MCP Client"));

  const pill = document.createElement("span");
  pill.className = options.className ? `brand-pill client-pill ${options.className}` : "brand-pill client-pill";
  if (key) {
    pill.dataset.client = key;
  }

  const iconSlot = document.createElement("span");
  iconSlot.className = "brand-pill-icon";
  iconSlot.appendChild(icon(iconName, { size: options.size || 14 }));

  const text = document.createElement("span");
  text.className = "brand-pill-label";
  text.textContent = label;

  pill.append(iconSlot, text);
  return pill;
}

/*
 * Privacy-preserving local domain badge: renders a built-in site SVG mark for known hosts
 * or a deterministic local monogram tile for arbitrary/example domains, paired with the host.
 */
export function domainBadge(originOrHost, options = {}) {
  const { display, hostname } = extractHostParts(originOrHost);
  const siteIconName = resolveSiteIcon(hostname);

  const pill = document.createElement("span");
  pill.className = options.className ? `brand-pill domain-pill ${options.className}` : "brand-pill domain-pill";
  pill.setAttribute("title", String(originOrHost || display));

  if (siteIconName) {
    const iconSlot = document.createElement("span");
    iconSlot.className = "brand-pill-icon";
    iconSlot.appendChild(icon(siteIconName, { size: options.size || 14 }));
    pill.appendChild(iconSlot);
  } else {
    const { letter, tone } = domainMonogramMeta(hostname);
    const monogram = document.createElement("span");
    monogram.className = "brand-pill-icon domain-monogram";
    monogram.dataset.tone = tone;
    monogram.setAttribute("aria-hidden", "true");
    monogram.textContent = letter;
    pill.appendChild(monogram);
  }

  const text = document.createElement("span");
  text.className = "brand-pill-label mono";
  text.textContent = options.label || display;
  pill.appendChild(text);

  return pill;
}
