import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { parseCanonicalOrigin, SafeIdentifierSchema, type DetectedPaymentSummary } from "../../contracts";
import type { PaymentProviderEntry } from "../../contracts/controls";
import { readCredentialWithStatus } from "./readers";
import { detectPresetForSource, LocalCredentialProviderSchema } from "./schemas-and-presets";
import type { ApprovedCardReadResult } from "./payments";

export type PaymentBridgeScope = { clientId: string; profileId: string; origin: string };
export type PaymentControls = readonly (Pick<PaymentProviderEntry, "id" | "enabled"> & Partial<Pick<PaymentProviderEntry, "kind">>)[];

const reservedIds = new Set(["bitwarden", "1password", "stripe_link", "custom"]);
const bridgeSchema = z.object({
  controlId: z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/).refine(id => !reservedIds.has(id)),
  clientId: SafeIdentifierSchema,
  profileId: SafeIdentifierSchema,
  origin: z.string().max(320).refine((origin) => {
    try {
      return origin.startsWith("https://") && parseCanonicalOrigin(origin) === origin;
    } catch {
      return false;
    }
  }),
  provider: LocalCredentialProviderSchema.refine((source) =>
    source.kind !== "infisical-api" && !detectPresetForSource(source)),
  cards: z.array(z.object({
    id: z.string().regex(/^[A-Za-z0-9_][A-Za-z0-9_-]{0,127}$/),
    last4: z.string().regex(/^\d{4}$/),
  }).strict()).min(1).max(64).refine(cards => new Set(cards.map(card => card.id)).size === cards.length),
}).strict();

const cardSchema = z.object({
  id: z.string().max(128),
  number: z.string().regex(/^\d{12,19}$/),
  code: z.string().regex(/^\d{3,4}$/).optional(),
  expMonth: z.string().regex(/^(0[1-9]|1[0-2])$/),
  expYear: z.string().regex(/^\d{4}$/),
  cardholderName: z.string().max(120).optional(),
  postalCode: z.string().max(16).optional(),
}).strict();

type Bridge = z.infer<typeof bridgeSchema>;

function loadBridges(home: string): Bridge[] {
  try {
    const file = join(home, "payment-bridges.json");
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 64 * 1024) return [];
    const bridges = z.array(bridgeSchema).max(16).parse(JSON.parse(readFileSync(file, "utf8")));
    return bridges.filter(bridge => bridges.filter(other => other.controlId === bridge.controlId).length === 1);
  } catch {
    return [];
  }
}

function executablePath(bridge: Bridge): string | undefined {
  if (bridge.provider.kind === "infisical-api") return;
  try {
    const stat = lstatSync(bridge.provider.executable);
    if (stat.isFile() && stat.size <= 16 * 1024 * 1024) return bridge.provider.executable;
  } catch {
    return;
  }
}

function bridgeFingerprint(bridge: Bridge): string | undefined {
  const executable = executablePath(bridge);
  if (!executable) return;
  try {
    return createHash("sha256").update(JSON.stringify(bridge)).update(readFileSync(executable)).digest("hex");
  } catch {
    return;
  }
}

export function listCustomPaymentCards(home: string, scope: PaymentBridgeScope, controls?: PaymentControls) {
  return loadBridges(home).flatMap((bridge) => {
    if (bridge.clientId !== scope.clientId || bridge.profileId !== scope.profileId || bridge.origin !== scope.origin ||
        !controls?.some(row => row.id === bridge.controlId && row.kind === bridge.provider.kind && row.enabled)) {
      return [];
    }
    const version = bridgeFingerprint(bridge);
    if (!version) return [];
    return bridge.cards.map(card => ({ controlId: bridge.controlId, version, ...card }));
  });
}

export function inspectCustomPaymentHealth(home: string): DetectedPaymentSummary[] {
  const bridges = loadBridges(home);
  if (bridges.length === 0) return [];
  const installed = bridges.filter(bridge => executablePath(bridge));
  return [{
    id: "custom",
    label: "Custom payment bridges",
    installed: installed.length > 0,
    configured: true,
    state: installed.length > 0 ? "ready" : "not_installed",
    cardCount: installed.reduce((count, bridge) => count + bridge.cards.length, 0),
    verification: "unverified",
  }];
}

export async function readCustomPaymentCard(
  home: string,
  controlId: string,
  version: string,
  itemId: string,
  scope: PaymentBridgeScope,
  controls?: PaymentControls,
): Promise<ApprovedCardReadResult> {
  const unavailable = { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" } as const;
  const bridge = loadBridges(home).find(row => row.controlId === controlId);
  if (!bridge || bridge.clientId !== scope.clientId || bridge.profileId !== scope.profileId || bridge.origin !== scope.origin ||
      !controls?.some(row => row.id === controlId && row.kind === bridge.provider.kind && row.enabled)) return unavailable;
  const expected = bridge.cards.find(card => card.id === itemId);
  if (!expected || bridgeFingerprint(bridge) !== version) return unavailable;

  const result = await readCredentialWithStatus(bridge.provider, itemId);
  if (!result.value) return { locked: result.locked, errorCode: result.errorCode };
  const current = loadBridges(home).find(row => row.controlId === controlId);
  if (!current || bridgeFingerprint(current) !== version) return unavailable;
  try {
    const parsed = cardSchema.safeParse(JSON.parse(result.value));
    if (!parsed.success || parsed.data.id !== itemId || !parsed.data.number.endsWith(expected.last4)) return unavailable;
    const { id: _id, code = "", cardholderName = "", ...card } = parsed.data;
    return { locked: false, card: { ...card, code, cardholderName } };
  } catch {
    return { locked: false, errorCode: "VAULT_PROVIDER_ERROR" };
  }
}
