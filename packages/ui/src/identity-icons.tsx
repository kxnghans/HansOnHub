import { PortalIcon, type IconName } from "./icons";

export type OsIdentityId = "macos" | "windows" | "linux" | "unknown";
export type BrowserIdentityId = "chrome" | "chromium" | "edge" | "brave" | "arc" | "vivaldi" | "opera" | "unknown";

export interface OsIdentity {
  id: OsIdentityId;
  label: string;
  icon: IconName;
}

export interface BrowserIdentity {
  id: BrowserIdentityId;
  label: string;
  icon: IconName;
}

const OS_IDENTITIES: Readonly<Record<OsIdentityId, OsIdentity>> = {
  macos: { id: "macos", label: "macOS", icon: "osMacos" },
  windows: { id: "windows", label: "Windows", icon: "osWindows" },
  linux: { id: "linux", label: "Linux", icon: "osLinux" },
  unknown: { id: "unknown", label: "Unknown OS", icon: "laptop" },
};

const BROWSER_IDENTITIES: Readonly<Record<BrowserIdentityId, BrowserIdentity>> = {
  chrome: { id: "chrome", label: "Chrome", icon: "browserChrome" },
  chromium: { id: "chromium", label: "Chromium", icon: "browserChromium" },
  edge: { id: "edge", label: "Edge", icon: "browserEdge" },
  brave: { id: "brave", label: "Brave", icon: "browserBrave" },
  arc: { id: "arc", label: "Arc", icon: "browserArc" },
  vivaldi: { id: "vivaldi", label: "Vivaldi", icon: "browserVivaldi" },
  opera: { id: "opera", label: "Opera", icon: "browserOpera" },
  unknown: { id: "unknown", label: "Browser", icon: "globe" },
};

/**
 * Resolves an OS identity strictly from reported platform metadata.
 * Never infers hardware or OS from a device hostname.
 */
export function resolveOsIdentity(platform?: string | null): OsIdentity {
  const normalized = (platform ?? "").trim().toLowerCase();
  if (!normalized) return OS_IDENTITIES.unknown;
  if (
    normalized === "darwin" ||
    normalized === "macos" ||
    normalized === "mac os" ||
    normalized === "mac" ||
    normalized === "osx"
  ) {
    return OS_IDENTITIES.macos;
  }
  if (
    normalized === "win32" ||
    normalized === "windows" ||
    normalized === "win64" ||
    normalized === "win"
  ) {
    return OS_IDENTITIES.windows;
  }
  if (
    normalized === "linux" ||
    normalized === "ubuntu" ||
    normalized === "debian" ||
    normalized === "fedora" ||
    normalized === "arch" ||
    normalized === "alpine" ||
    normalized === "centos" ||
    normalized === "nixos"
  ) {
    return OS_IDENTITIES.linux;
  }
  return OS_IDENTITIES.unknown;
}

/**
 * Resolves a browser identity strictly from reported browserKind metadata.
 */
export function resolveBrowserIdentity(browserKind?: string | null): BrowserIdentity {
  const normalized = (browserKind ?? "").trim().toLowerCase();
  if (!normalized) return BROWSER_IDENTITIES.unknown;
  if (normalized === "chrome" || normalized === "google chrome" || normalized === "google-chrome") {
    return BROWSER_IDENTITIES.chrome;
  }
  if (normalized === "chromium") {
    return BROWSER_IDENTITIES.chromium;
  }
  if (
    normalized === "edge" ||
    normalized === "msedge" ||
    normalized === "microsoft edge" ||
    normalized === "microsoft-edge"
  ) {
    return BROWSER_IDENTITIES.edge;
  }
  if (normalized === "brave" || normalized === "brave browser") {
    return BROWSER_IDENTITIES.brave;
  }
  if (normalized === "arc" || normalized === "arc browser") {
    return BROWSER_IDENTITIES.arc;
  }
  if (normalized === "vivaldi" || normalized === "vivaldi browser") {
    return BROWSER_IDENTITIES.vivaldi;
  }
  if (normalized === "opera" || normalized === "opera gx" || normalized === "opera browser") {
    return BROWSER_IDENTITIES.opera;
  }
  return BROWSER_IDENTITIES.unknown;
}

export function OsIdentityIcon({
  platform,
  size = 15,
  className,
  decorative = false,
}: {
  platform?: string | null;
  size?: number;
  className?: string;
  decorative?: boolean;
}) {
  const identity = resolveOsIdentity(platform);
  return (
    <PortalIcon
      name={identity.icon}
      size={size}
      className={className}
      ariaLabel={decorative ? undefined : identity.label}
    />
  );
}

export function BrowserIdentityIcon({
  browserKind,
  size = 14,
  className,
  decorative = false,
}: {
  browserKind?: string | null;
  size?: number;
  className?: string;
  decorative?: boolean;
}) {
  const identity = resolveBrowserIdentity(browserKind);
  return (
    <PortalIcon
      name={identity.icon}
      size={size}
      className={className}
      ariaLabel={decorative ? undefined : identity.label}
    />
  );
}
