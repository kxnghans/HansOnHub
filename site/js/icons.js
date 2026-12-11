/*
 * Centralized SVG icon registry built with createElementNS for strict CSP compliance.
 * Every icon inherits currentColor so Light and Dark modes require zero duplicate assets.
 */

const SVG_NS = "http://www.w3.org/2000/svg";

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
  /* Local privacy-preserving browser silhouettes (zero external favicon fetches). */
  brandChrome: [
    ["circle", { cx: "12", cy: "12", r: "9.25" }],
    ["circle", { cx: "12", cy: "12", r: "3.6" }],
    ["path", { d: "M12 8.4h8.6M8.9 13.8 4.6 6.4M15.1 13.8 10.8 21.1" }],
  ],
  brandBrave: [
    ["path", { d: "M12 2.5 19.5 6l-1.3 8.8L12 21.5 5.8 14.8 4.5 6 12 2.5Z" }],
    ["path", { d: "M8.2 9.5 12 11.2l3.8-1.7M9.2 14.2 12 16.5l2.8-2.3M12 11.2v5.3" }],
  ],
  brandEdge: [
    ["path", { d: "M20.2 11.2A8.5 8.5 0 1 0 12 20.5a8.8 8.8 0 0 0 5.4-1.8" }],
    ["path", { d: "M5.2 12.2c.8-3.2 3.8-5.2 7.1-4.8 3 .3 5.2 2.4 5.2 4.8 0 1.8-1.4 2.8-3.3 2.8h-2.4a3.2 3.2 0 1 1 0-6.4" }],
  ],
  brandChromium: [
    ["circle", { cx: "12", cy: "12", r: "9.25" }],
    ["circle", { cx: "12", cy: "12", r: "4.1" }],
    ["circle", { cx: "12", cy: "12", r: "1.4", fill: "currentColor", stroke: "none" }],
    ["path", { d: "M12 7.9h8.4M8.4 14.1 4.2 6.8M15.6 14.1 11.4 21.2" }],
  ],
  /* Local MCP client marks (Claude, Cursor, Codex, Executor). */
  brandClaude: [
    ["path", { d: "M12 3.2v17.6M4.4 7.6l15.2 8.8M19.6 7.6 4.4 16.4M7.2 4.4l9.6 15.2M16.8 4.4 7.2 19.6" }],
  ],
  brandCursor: [
    ["path", { d: "M12 2.5 20.5 7.3v9.4L12 21.5 3.5 16.7V7.3L12 2.5Z" }],
    ["path", { d: "M12 2.5v19M20.5 7.3 12 12 3.5 7.3" }],
    ["polygon", { points: "12 12 20.5 7.3 12 2.5", fill: "currentColor", "fill-opacity": "0.24", stroke: "none" }],
  ],
  brandCodex: [
    ["path", { d: "M12 2.5 19.8 7v10L12 21.5 4.2 17V7L12 2.5Z" }],
    ["path", { d: "M9.6 9.6 7.2 12l2.4 2.4M14.4 9.6 16.8 12l-2.4 2.4M12.7 8.8l-1.4 6.4" }],
  ],
  brandExecutor: [
    ["rect", { x: "3", y: "4", width: "18", height: "16", rx: "3" }],
    ["path", { d: "m7.5 9.5 3 2.5-3 2.5M12.5 14.5h4" }],
    ["circle", { cx: "16.5", cy: "9.5", r: "1.4", fill: "currentColor", stroke: "none" }],
  ],
  /* Local popular site marks (rendered locally with zero third-party network calls). */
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
    ["rect", { x: "3.5", y: "3.5", width: "17", height: "17", rx: "4" }],
    ["path", { d: "M15.2 9.1c-.9-.6-2-.9-3.2-.9-1.7 0-2.8.8-2.8 2 0 2.6 5.8 1.5 5.8 4.8 0 1.5-1.3 2.6-3.3 2.6-1.4 0-2.6-.4-3.5-1" }],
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
  /* Centered Web Globe: bg-colored cuts in Dark Mode; obsidian ring + grid in Light Mode. */
  ["circle", { cx: "32", cy: "32", r: "7.4", class: "hh-logo-accent" }],
  [
    "path",
    {
      d: "M32 24.6V39.4M24.6 32H39.4M32 24.6A3.65 7.4 0 0 0 32 39.4M32 24.6A3.65 7.4 0 0 1 32 39.4M25.78 28Q32 30.05 38.22 28M25.78 36Q32 33.95 38.22 36",
      "stroke-width": "1.45",
      "stroke-linecap": "butt",
      class: "hh-logo-globe-line",
    },
  ],
  ["circle", { cx: "32", cy: "32", r: "7.4", "stroke-width": "1.65", class: "hh-logo-globe-ring" }],
];

/* Frozen catalog of supported icon names for validation and discovery. */
export const ICON_NAMES = Object.freeze([...Object.keys(ICON_SHAPES), "brandMark"]);

/* Build the scalable HansOnHub Winged-H Globe logo using DOM SVG APIs (adapts live to data-theme). */
export function brandLogoSvg(options = {}) {
  const { size = 30, className = "", label = "" } = options;
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 64 64");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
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

/* Build a crisp inline SVG node using DOM APIs only (never innerHTML). */
export function icon(name, options = {}) {
  if (name === "brandMark") {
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
  chromium: { icon: "brandChromium", label: "Chromium" },
};

const CLIENT_PROFILES = {
  claude: { icon: "brandClaude", label: "Claude" },
  cursor: { icon: "brandCursor", label: "Cursor" },
  codex: { icon: "brandCodex", label: "Codex" },
  executor: { icon: "brandExecutor", label: "Executor" },
};

const SITE_DOMAIN_ICONS = [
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

/* Compact 1px badge displaying a local browser silhouette (Chrome, Brave, Edge, Chromium). */
export function browserBadge(name = "Chromium", options = {}) {
  const raw = String(name || "Chromium").trim();
  const lower = raw.toLowerCase();
  let key = "chromium";
  if (lower.includes("brave")) {
    key = "brave";
  } else if (lower.includes("edge")) {
    key = "edge";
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

/* Compact 1px badge displaying a local MCP client mark (Claude, Cursor, Codex, Executor). */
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
