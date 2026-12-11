/*
 * Centralized global brand & WebP asset registry for HansOnHub.
 * Resolves public Supabase Storage `site-assets` bucket URLs for Production and QA
 * with automatic local SVG fallbacks, lazy loading, and CSP-safe DOM preloading.
 */

export const ASSET_ORIGINS = Object.freeze({
  prod: "https://apunsfabsndizoedcbuv.supabase.co/storage/v1/object/public/site-assets",
  qa: "https://mlsvewqfkhqfktwiaebn.supabase.co/storage/v1/object/public/site-assets",
});

export const SITE_ASSETS = Object.freeze({
  brandLogoDark: Object.freeze({
    path: "brand/logo-dark.webp",
    fallback: "./artwork/logo.svg",
    width: 512,
    height: 512,
    mime: "image/webp",
    alt: "HansOnHub Winged-H Globe mark (Dark)",
  }),
  brandLogoLight: Object.freeze({
    path: "brand/logo-light.webp",
    fallback: "./artwork/logo.svg",
    width: 512,
    height: 512,
    mime: "image/webp",
    alt: "HansOnHub Winged-H Globe mark (Light)",
  }),
  brandLogoSvg: Object.freeze({
    path: "brand/logo.svg",
    fallback: "./artwork/logo.svg",
    width: 64,
    height: 64,
    mime: "image/svg+xml",
    alt: "HansOnHub Winged-H Globe mark",
  }),
});

const preloadedUrls = new Set();

/* Detect active Supabase Storage environment (prod on hansonhub.dev, qa on staging/localhost). */
export function resolveAssetEnv(explicitEnv) {
  if (explicitEnv === "prod" || explicitEnv === "qa") {
    return explicitEnv;
  }
  const host = typeof window !== "undefined" ? window.location.hostname.toLowerCase() : "";
  if (host === "hansonhub.dev" || host === "www.hansonhub.dev") {
    return "prod";
  }
  if (host.startsWith("qa.") || host.includes("pages.dev") || host === "localhost" || host === "127.0.0.1") {
    return "qa";
  }
  return "prod";
}

/* Return the canonical public Storage URL for a registered asset, or its local fallback. */
export function getAssetUrl(key, options = {}) {
  const entry = Object.hasOwn(SITE_ASSETS, key) ? SITE_ASSETS[key] : null;
  if (!entry) {
    return "./artwork/logo.svg";
  }
  if (options.fallbackOnly) {
    return entry.fallback;
  }
  const env = resolveAssetEnv(options.env);
  const origin = ASSET_ORIGINS[env] || ASSET_ORIGINS.prod;
  return `${origin}/${entry.path}`;
}

/* Convenience helper returning theme-matched WebP URL + local SVG fallback. */
export function getBrandLogoUrls(theme = "dark", options = {}) {
  const key = theme === "light" ? "brandLogoLight" : "brandLogoDark";
  return {
    src: getAssetUrl(key, options),
    fallback: SITE_ASSETS[key].fallback,
    svg: getAssetUrl("brandLogoSvg", options),
  };
}

/* Build a lazy-loaded, CSP-safe <img> element with one-shot automatic fallback to local artwork. */
export function createAssetImage(key, options = {}) {
  const entry = Object.hasOwn(SITE_ASSETS, key) ? SITE_ASSETS[key] : SITE_ASSETS.brandLogoSvg;
  const img = document.createElement("img");
  img.src = getAssetUrl(key, options);
  img.alt = typeof options.alt === "string" ? options.alt : entry.alt;
  img.width = options.width || entry.width;
  img.height = options.height || entry.height;
  img.loading = options.eager ? "eager" : "lazy";
  img.decoding = options.eager ? "sync" : "async";
  if (options.fetchPriority) {
    img.fetchPriority = options.fetchPriority;
  }
  if (options.className) {
    img.className = options.className;
  }

  let fellBack = false;
  img.addEventListener("error", () => {
    if (fellBack || img.src.endsWith(entry.fallback.replace(/^\.\//, ""))) {
      return;
    }
    fellBack = true;
    img.src = entry.fallback;
  });

  return img;
}

/* Inject a deduplicated <link rel="preload" as="image"> hint for high-priority visual assets. */
export function preloadAsset(key, options = {}) {
  if (typeof document === "undefined" || !document.head) {
    return "";
  }
  const url = getAssetUrl(key, options);
  if (preloadedUrls.has(url)) {
    return url;
  }
  preloadedUrls.add(url);
  const entry = Object.hasOwn(SITE_ASSETS, key) ? SITE_ASSETS[key] : null;
  const link = document.createElement("link");
  link.rel = "preload";
  link.as = "image";
  link.href = url;
  if (entry?.mime) {
    link.type = entry.mime;
  }
  link.crossOrigin = "anonymous";
  document.head.appendChild(link);
  return url;
}
