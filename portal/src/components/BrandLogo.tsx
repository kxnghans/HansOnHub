import { useState } from "react";
import type { CloudEnvKey, PortalMode } from "../types";
import { BrandMark } from "./BrandMark";

const ASSET_ORIGINS: Record<CloudEnvKey, string> = {
  prod: "https://apunsfabsndizoedcbuv.supabase.co/storage/v1/object/public/site-assets",
  qa: "https://mlsvewqfkhqfktwiaebn.supabase.co/storage/v1/object/public/site-assets",
};

/* Theme-adaptive sculpted 3D Winged-H Globe on cloud with automatic local SVG/vector fallback. */
export function BrandLogo({
  mode,
  env = "prod",
  resolvedTheme,
  size = 28,
}: {
  mode: PortalMode;
  env?: CloudEnvKey;
  resolvedTheme: "dark" | "light";
  size?: number;
}) {
  const [fallbackLevel, setFallbackLevel] = useState<0 | 1 | 2>(0);

  // Private previews can serve either environment. Keep the mark same-origin
  // before runtime configuration resolves and avoid cross-environment asset requests.
  const host = typeof window !== "undefined" ? window.location.hostname : "";
  const isLocalPreview =
    host === "localhost" || host.endsWith(".ts.net") || /^\d+(?:\.\d+){3}$/.test(host);
  if (mode === "local" || fallbackLevel === 2 || isLocalPreview) {
    return <BrandMark size={size} />;
  }

  const webpPath = resolvedTheme === "light" ? "brand/logo-light.webp" : "brand/logo-dark.webp";
  const src = fallbackLevel === 0 ? `${ASSET_ORIGINS[env]}/${webpPath}` : "/artwork/logo.svg";

  return (
    <img
      src={src}
      alt=""
      width={size}
      height={size}
      className="brand-logo-img"
      decoding="async"
      onError={() => setFallbackLevel((prev) => (prev === 0 ? 1 : 2))}
    />
  );
}
