import type {
  ChallengeResponsePayload,
  PortalAdapter,
  PortalLiveChallenge,
  PortalVaultItemChoice,
} from "../../types";
import { formatHost } from "../../utils/workspace";

export interface VaultGroup {
  vaultId: string;
  vaultName: string;
  items: PortalVaultItemChoice[];
}

export interface ChallengeCardCommonProps {
  adapter: PortalAdapter;
  clientLabel: string;
  focusId: string;
  cardCls: (extra?: string) => string;
  busy: boolean;
  error: string;
  setError: (msg: string) => void;
  nowMs?: number;
  respond: (payload: ChallengeResponsePayload) => Promise<void>;
}

export function groupByVault(items: PortalVaultItemChoice[]): VaultGroup[] {
  const map = new Map<string, VaultGroup>();
  for (const item of items) {
    const key = item.vaultId || item.vaultName;
    const existing = map.get(key);
    if (existing) {
      existing.items.push(item);
    } else {
      map.set(key, {
        vaultId: key,
        vaultName: item.vaultName || "Local Vault",
        items: [item],
      });
    }
  }
  return Array.from(map.values());
}

export function extractUrlHost(rawUrl: string, fallbackHost?: string): string {
  if (fallbackHost) return fallbackHost;
  try {
    return new URL(rawUrl).host || rawUrl;
  } catch {
    return formatHost(rawUrl);
  }
}

export function resolveSourceVaultId(source?: string | null): string | null {
  const normalized = (source ?? "").trim().toLowerCase();
  if (!normalized) return null;
  if (normalized.includes("bitwarden")) return "bitwarden";
  if (normalized.includes("1password")) return "1password";
  if (normalized.includes("infisical")) return "infisical";
  if (normalized.includes("keepass")) return "keepassxc";
  return null;
}

export function formatExpiryClock(expiresAt?: string | null): string | null {
  if (!expiresAt) return null;
  const parsed = Date.parse(expiresAt);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function VerificationDetails({ challenge }: {
  challenge: Extract<PortalLiveChallenge, { kind: "otp" | "phone_push" }>;
}) {
  const parts: string[] = [];
  if (challenge.source) parts.push(challenge.source);
  if (challenge.account) parts.push(challenge.account);
  const expiry = formatExpiryClock(challenge.expiresAt);
  if (expiry) parts.push(`Expires ${expiry}`);
  if (!challenge.returnHost && parts.length === 0) return null;
  return (
    <div className="needs-you-detail">
      {challenge.returnHost && <div>{challenge.domain} → {challenge.returnHost}</div>}
      {parts.length > 0 && <span>{parts.join(" · ")}</span>}
    </div>
  );
}
