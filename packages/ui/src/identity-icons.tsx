import { IdentityGlyph, PortalIcon, type IdentityMarkName } from "./icons";

export type IdentityIconSize = 12 | 13 | 14 | 15 | 16 | 18 | 22 | 24;

type IdentityIconProps = {
  size?: IdentityIconSize;
  className?: string;
  decorative?: boolean;
};

export type OsIdentityId = "macos" | "windows" | "linux" | "unknown";
export type BrowserIdentityId = "chrome" | "chromium" | "edge" | "brave" | "arc" | "vivaldi" | "opera" | "unknown";

export interface OsIdentity {
  id: OsIdentityId;
  label: string;
  icon: IdentityMarkName | "laptop";
}

export interface BrowserIdentity {
  id: BrowserIdentityId;
  label: string;
  icon: IdentityMarkName | "globe";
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
  if (normalized === "chromium" || normalized === "playwright-chromium") {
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
}: IdentityIconProps & { platform?: string | null }) {
  const identity = resolveOsIdentity(platform);
  const iconProps = { size, className, ariaLabel: decorative ? undefined : identity.label };
  return identity.icon === "laptop"
    ? <PortalIcon name={identity.icon} {...iconProps} />
    : <IdentityGlyph name={identity.icon} {...iconProps} />;
}

export function BrowserIdentityIcon({
  browserKind,
  size = 14,
  className,
  decorative = false,
}: IdentityIconProps & { browserKind?: string | null }) {
  const identity = resolveBrowserIdentity(browserKind);
  const iconProps = { size, className, ariaLabel: decorative ? undefined : identity.label };
  return identity.icon === "globe"
    ? <PortalIcon name={identity.icon} {...iconProps} />
    : <IdentityGlyph name={identity.icon} {...iconProps} />;
}

const VAULT_IDENTITIES = new Map<string, { label: string; icon: IdentityMarkName }>([
  ["bitwarden", { label: "Bitwarden", icon: "vaultBitwarden" }],
  ["infisical", { label: "Infisical", icon: "vaultInfisical" }],
  ["1password", { label: "1Password", icon: "vault1Password" }],
  ["keepassxc", { label: "KeePassXC", icon: "vaultKeePassXC" }],
  ["stripe_link", { label: "Stripe Link", icon: "vaultStripeLink" }],
]);

export function VaultIdentityIcon({
  vaultId,
  size = 16,
  className,
  decorative = false,
}: IdentityIconProps & { vaultId?: string | null }) {
  const identity = VAULT_IDENTITIES.get(vaultId ?? "");
  const iconProps = { size, className, ariaLabel: decorative ? undefined : identity?.label ?? "Vault" };
  return identity
    ? <IdentityGlyph name={identity.icon} {...iconProps} />
    : <PortalIcon name="vault" {...iconProps} />;
}
