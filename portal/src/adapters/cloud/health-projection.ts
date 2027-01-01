import type { PortalNode, PortalSnapshot } from "../../types";

// A fresh sync alone does not mean the relay is connected.
export function nodePresence(status: unknown, seen: unknown, paused: boolean, now: number) {
  if (status === "revoked") return "revoked";
  if (paused || status === "paused") return "paused";
  const age = typeof seen === "string" ? now - Date.parse(seen) : NaN;
  return status === "online" && age >= -45_000 && age <= 45_000 ? "online" : "offline";
}

const PAYMENT_PROVIDER_IDS = new Set(["bitwarden", "1password", "stripe_link", "custom"]);
const VAULT_HEALTH_STATES = new Set(["not_installed", "needs_setup", "locked", "ready"]);
const PAYMENT_VERIFICATIONS = new Set(["verified", "locked", "disconnected", "unverified"]);
const PAYMENT_ALLOWED_KEYS = new Set(["id", "state", "configured", "cardCount", "verification"]);

const HEALTH_LABEL_MAP: Record<string, string> = {
  infisical: "Infisical",
  "1password": "1Password",
  bitwarden: "Bitwarden",
  keepassxc: "KeePassXC",
  stripe_link: "Stripe Link",
  custom: "Custom payment bridges",
};

const VAULT_STATE_RANK: Record<"not_installed" | "needs_setup" | "locked" | "ready", number> = {
  not_installed: 0,
  needs_setup: 1,
  locked: 2,
  ready: 3,
};

function normalizeHealthState(raw: unknown): "not_installed" | "needs_setup" | "locked" | "ready" {
  return raw === "not_installed" || raw === "needs_setup" || raw === "locked" || raw === "ready"
    ? raw
    : "needs_setup";
}

function parseDetectedPaymentHealthSummary(entry: unknown): {
  id: "bitwarden" | "1password" | "stripe_link" | "custom";
  state: "not_installed" | "needs_setup" | "locked" | "ready";
  configured: boolean;
  cardCount?: number;
  verification?: "verified" | "locked" | "disconnected" | "unverified";
} | null {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const rec = entry as Record<string, unknown>;
  for (const key of Object.keys(rec)) {
    if (!PAYMENT_ALLOWED_KEYS.has(key)) return null;
  }
  if (
    typeof rec.id !== "string" ||
    !PAYMENT_PROVIDER_IDS.has(rec.id) ||
    typeof rec.state !== "string" ||
    !VAULT_HEALTH_STATES.has(rec.state) ||
    typeof rec.configured !== "boolean"
  ) {
    return null;
  }
  if (
    rec.cardCount !== undefined &&
    (typeof rec.cardCount !== "number" || !Number.isInteger(rec.cardCount) || rec.cardCount < 0 || rec.cardCount > 10_000)
  ) {
    return null;
  }
  if (
    rec.verification !== undefined &&
    (typeof rec.verification !== "string" || !PAYMENT_VERIFICATIONS.has(rec.verification))
  ) {
    return null;
  }
  return {
    id: rec.id as "bitwarden" | "1password" | "stripe_link" | "custom",
    state: rec.state as "not_installed" | "needs_setup" | "locked" | "ready",
    configured: rec.configured,
    ...(rec.cardCount !== undefined ? { cardCount: rec.cardCount } : {}),
    ...(rec.verification !== undefined
      ? { verification: rec.verification as "verified" | "locked" | "disconnected" | "unverified" }
      : {}),
  };
}

/**
 * Hydrate non-secret vault & payment readiness badges across paired nodes (`0028`),
 * preferring online nodes and taking the highest readiness state per provider so a secondary
 * device with no vaults configured never masks a ready Bitwarden/Infisical node.
 */
export function mergeNodeVaultAndPaymentHealth(
  pairedNodes: Array<Record<string, unknown>>,
  portalNodes: PortalNode[]
): {
  detectedVaults: PortalSnapshot["status"]["detectedVaults"];
  detectedPayments: PortalSnapshot["status"]["detectedPayments"];
} {
  const nodesWithHealth = pairedNodes
    .map((n, idx) => ({ node: n, device: portalNodes[idx], online: portalNodes[idx]?.status === "online" }))
    .filter(({ node }) => node.vault_health && typeof node.vault_health === "object")
    .sort((a, b) => Number(b.online) - Number(a.online));

  const mergedVaults = new Map<
    string,
    {
      id: string;
      label: string;
      installed: boolean;
      state: "not_installed" | "needs_setup" | "locked" | "ready";
      configured: boolean;
      mappedCount?: number;
      custom?: boolean;
      online: boolean;
    }
  >();
  const mergedPayments = new Map<
    string,
    {
      id: string;
      label: string;
      installed: boolean;
      state: "not_installed" | "needs_setup" | "locked" | "ready";
      configured: boolean;
      cardCount?: number;
      verification?: "verified" | "locked" | "disconnected" | "unverified";
      online: boolean;
    }
  >();

  for (const { node, device, online } of nodesWithHealth) {
    const rawVaultHealth = node.vault_health as Record<string, unknown>;
    if (Array.isArray(rawVaultHealth.detected_vaults)) {
      for (const entry of rawVaultHealth.detected_vaults) {
        if (!entry || typeof entry !== "object" || typeof (entry as Record<string, unknown>).id !== "string") continue;
        const rec = entry as Record<string, unknown>;
        const id = String(rec.id);
        const state = normalizeHealthState(rec.state);
        const configured = rec.configured === true;
        const mappedCount = typeof rec.mappedCount === "number" ? rec.mappedCount : undefined;
        const custom = rec.custom === true || (!Object.hasOwn(HEALTH_LABEL_MAP, id) && id !== "stripe_link");
        const label =
          typeof rec.label === "string" && rec.label.trim()
            ? rec.label.trim()
            : (HEALTH_LABEL_MAP[id] ?? id);
        // Never use another device's cached success for an offline or locked vault.
        if (!online || !device) continue;
        const issue = device.issues?.find(item => item.id === id);
        const effective: typeof state = issue ? (issue.reason === "locked" ? "locked" : "needs_setup") : state;
        const row = {
          id, label, installed: state !== "not_installed",
          state: effective, configured,
          ...(mappedCount !== undefined ? { mappedCount } : {}),
          ...(custom ? { custom: true } : {}),
        };
        (device.vaults ??= []).push(row);
        const prev = mergedVaults.get(id);
        if (!prev || VAULT_STATE_RANK[effective] > VAULT_STATE_RANK[prev.state]) {
          mergedVaults.set(id, { ...row, online });
        }
      }
    }
    if (online && Array.isArray(rawVaultHealth.detected_payments)) {
      for (const entry of rawVaultHealth.detected_payments) {
        const parsed = parseDetectedPaymentHealthSummary(entry);
        if (!parsed) continue;
        const { id, state, configured } = parsed;
        const cardCount = state === "ready" ? parsed.cardCount : undefined;
        // Backward-compatible honesty guard: custom bridges from older nodes without verification stay unverified.
        const verification = id === "custom" ? "unverified" : parsed.verification;
        const prev = mergedPayments.get(id);
        if (!prev) {
          mergedPayments.set(id, {
            id,
            label: HEALTH_LABEL_MAP[id] ?? id,
            installed: state !== "not_installed",
            state,
            configured,
            ...(cardCount !== undefined ? { cardCount } : {}),
            ...(verification !== undefined ? { verification } : {}),
            online,
          });
        } else {
          const betterState = online === prev.online
            ? VAULT_STATE_RANK[state] > VAULT_STATE_RANK[prev.state]
            : online;
          const best = betterState ? { state, cardCount, verification, online } : prev;
          const comparable = online === prev.online && state === prev.state;
          const nextCards = comparable && cardCount !== undefined
            ? Math.max(prev.cardCount ?? 0, cardCount)
            : best.cardCount;
          mergedPayments.set(id, {
            id,
            label: prev.label,
            installed: best.state !== "not_installed",
            state: best.state,
            configured: prev.configured || configured,
            ...(nextCards !== undefined ? { cardCount: nextCards } : {}),
            ...(best.verification !== undefined ? { verification: best.verification } : {}),
            online: best.online,
          });
        }
      }
    }
  }

  const detectedVaults =
    mergedVaults.size > 0
      ? Array.from(mergedVaults.values()).map((entry) => ({
          id: entry.id,
          label: entry.label,
          installed: entry.installed,
          state: entry.state,
          configured: entry.configured,
          ...(entry.mappedCount !== undefined ? { mappedCount: entry.mappedCount } : {}),
          ...(entry.custom ? { custom: true } : {}),
        }))
      : undefined;
  const detectedPayments =
    mergedPayments.size > 0
      ? Array.from(mergedPayments.values()).map((entry) => ({
          id: entry.id,
          label: entry.label,
          installed: entry.installed,
          state: entry.state,
          configured: entry.configured,
          ...(entry.cardCount !== undefined ? { cardCount: entry.cardCount } : {}),
          ...(entry.verification !== undefined ? { verification: entry.verification } : {}),
        }))
      : undefined;

  return { detectedVaults, detectedPayments };
}
