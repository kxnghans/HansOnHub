import { isCliRuntimeFailure } from "./health";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { Frame, Page } from "playwright-core";
import { z } from "zod";
import {
  parseCanonicalOrigin,
  type DetectedPaymentSummary,
  type PaymentMethodDescriptor,
  type VaultReadErrorCode,
} from "../../contracts";
import type { PaymentProviderEntry } from "../../contracts/controls";
import {
  inspectCustomPaymentHealth,
  listCustomPaymentCards,
  readCustomPaymentCard,
  type PaymentBridgeScope,
  type PaymentControls,
} from "./custom-payment-bridges";
import {
  buildVaultSubprocessEnv,
  config as vaultConfigSchema,
  detectInstalledVaultProviders,
  detectPresetForSource,
  VAULT_LOCKED_PATTERN,
  type RuntimeCredentialProvider,
} from "./schemas-and-presets";

const BITWARDEN_ITEM_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PAYMENT_ITEMS = 64;
const STRIPE_LINK_HANDLE = "pm_stripe_link";

export type PaymentCliRunner = (
  source: Extract<RuntimeCredentialProvider, { kind: "cli" }>,
  args: readonly string[],
) => Promise<string>;

/**
 * Ephemeral in-memory card payload created only after Payments authorizes the read
 * inside `fill_payment_method`. Zeroed immediately in a `finally` block; never persisted,
 * logged, returned over MCP, or transmitted through Cloud/Relay.
 */
export interface EphemeralCardPayload {
  cardholderName: string;
  number: string;
  expMonth: string;
  expYear: string;
  code: string;
  postalCode?: string;
}

/**
 * Internal resolved payment record kept strictly inside the local host daemon.
 * `itemId` is NEVER exposed on `descriptor` or sent to MCP clients / Cloud / Relay.
 */
export interface ResolvedPaymentMethod {
  descriptor: PaymentMethodDescriptor;
  fingerprint: string;
  provider: "bitwarden" | "1password" | "stripe_link" | "custom";
  itemId?: string;
  source?: Extract<RuntimeCredentialProvider, { kind: "cli" }>;
  onePasswordIdentity?: { vaultId?: string; version?: number };
  customBridge?: { controlId: string; version: string };
}

const defaultPaymentCliRunner: PaymentCliRunner = async (source, args) => {
  const { stdout } = await promisify(execFile)(source.executable, [...args], {
    env: buildVaultSubprocessEnv(source),
    timeout: 6_000,
    windowsHide: true,
    maxBuffer: 1_048_576,
    shell: false,
  });
  return stdout;
};

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    out += code <= 0x1f || code === 0x7f ? " " : raw[i]!;
  }
  return out.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

function digitsOnly(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  return raw.replace(/\D+/g, "").slice(0, maxLen);
}

/** Infer non-secret card network brand purely in-process from raw leading digits or metadata. */
export function inferCardBrand(rawBrand: unknown, rawNumber: unknown): string {
  const explicit = sanitizeText(rawBrand, 32).toLowerCase();
  if (explicit) {
    if (explicit.includes("visa")) return "Visa";
    if (explicit.includes("master")) return "Mastercard";
    if (explicit.includes("amex") || explicit.includes("american express")) return "Amex";
    if (explicit.includes("discover")) return "Discover";
    if (explicit.includes("jcb")) return "JCB";
    if (explicit.includes("diners")) return "Diners";
    if (explicit.includes("unionpay")) return "UnionPay";
    if (explicit.includes("link")) return "Link";
  }
  const num = digitsOnly(rawNumber, 19);
  if (/^4/.test(num)) return "Visa";
  if (/^(?:5[1-5]|222[1-9]|22[3-9]\d|2[3-6]\d\d|27[01]\d|2720)/.test(num)) return "Mastercard";
  if (/^3[47]/.test(num)) return "Amex";
  if (/^(?:6011|65|64[4-9])/.test(num)) return "Discover";
  if (/^35(?:2[89]|[3-8]\d)/.test(num)) return "JCB";
  if (/^3(?:0[0-5]|[68])/.test(num)) return "Diners";
  return "Card";
}

function computeStablePaymentHandle(provider: string, itemId: string): string {
  const digest = createHash("sha256")
    .update(`hansonhub:pm:v1\0${provider}\0${itemId}`)
    .digest("hex")
    .slice(0, 16);
  const prefix = provider === "bitwarden" ? "bw" : provider === "1password" ? "op" : "ext";
  return `pm_${prefix}_${digest}`;
}

function computePaymentFingerprint(descriptor: PaymentMethodDescriptor, itemId: string): string {
  return createHash("sha256")
    .update(
      JSON.stringify([
        "payment_v1",
        descriptor.provider,
        descriptor.handle,
        itemId,
        descriptor.brand,
        descriptor.last4,
        descriptor.expMonth,
        descriptor.expYear,
      ]),
    )
    .digest("hex")
    .slice(0, 24);
}

function normalizeExpMonth(raw: unknown): string {
  const d = digitsOnly(raw, 2);
  if (!d) return "";
  const n = Number(d);
  if (!Number.isFinite(n) || n < 1 || n > 12) return "";
  return String(n).padStart(2, "0");
}

function normalizeExpYear(raw: unknown): string {
  const d = digitsOnly(raw, 4);
  if (d.length === 2) return `20${d}`;
  if (d.length === 4) return d;
  return "";
}

function isProviderEnabled(
  providerId: string,
  paymentControls?: ReadonlyArray<Pick<PaymentProviderEntry, "id" | "enabled">>,
): boolean {
  if (!paymentControls) return true;
  const entry = paymentControls.find((p) => p.id.toLowerCase() === providerId.toLowerCase());
  return entry ? entry.enabled !== false : true;
}

function resolveConfiguredCliSource(
  home: string,
  presetId: "bitwarden" | "1password",
): Extract<RuntimeCredentialProvider, { kind: "cli" }> | null {
  try {
    const filePath = path.join(home, "credential-providers.json");
    if (existsSync(filePath)) {
      const parsed = vaultConfigSchema.parse(JSON.parse(readFileSync(filePath, "utf8")));
      for (const [providerName, src] of Object.entries(parsed.providers)) {
        if (
          src.kind === "cli" &&
          (providerName.toLowerCase() === presetId || detectPresetForSource(src) === presetId)
        ) {
          return { ...src, _homeDir: home };
        }
      }
    }
  } catch {
    // Fall back to direct PATH detection below.
  }

  const detected = detectInstalledVaultProviders().find((item) => item.id === presetId);
  if (detected && detected.provider.kind === "cli") {
    return { ...detected.provider, _homeDir: home };
  }
  return null;
}

/** Zero all sensitive string properties on an ephemeral card payload after blind fill or failure. */
export function wipeEphemeralCard(card: EphemeralCardPayload): void {
  card.number = "";
  card.code = "";
  card.expMonth = "";
  card.expYear = "";
  card.cardholderName = "";
  if (card.postalCode !== undefined) card.postalCode = "";
}

/**
 * Extract ONLY non-secret descriptor metadata from a Bitwarden Type 3 card object.
 * Full PAN (`number`) and CVV (`code`) are inspected solely to compute `brand` and `last4`,
 * then discarded immediately inside this function without escaping.
 */
function extractBitwardenCardDescriptor(
  providerSource: Extract<RuntimeCredentialProvider, { kind: "cli" }>,
  item: Record<string, unknown>,
): ResolvedPaymentMethod | null {
  if (item.type !== 3 || item.deletedDate) return null;
  const itemId = typeof item.id === "string" ? item.id.trim() : "";
  if (!BITWARDEN_ITEM_UUID_PATTERN.test(itemId)) return null;
  const cardRaw = item.card;
  if (!cardRaw || typeof cardRaw !== "object" || Array.isArray(cardRaw)) return null;
  const card = cardRaw as Record<string, unknown>;

  const rawNum = typeof card.number === "string" ? card.number : "";
  const numDigits = digitsOnly(rawNum, 19);
  const last4 = numDigits.length >= 4 ? numDigits.slice(-4) : "";
  const brand = inferCardBrand(card.brand, rawNum);
  const expMonth = normalizeExpMonth(card.expMonth);
  const expYear = normalizeExpYear(card.expYear);
  const cardholderName = sanitizeText(card.cardholderName, 120);
  const rawName = sanitizeText(item.name, 80);

  // Immediately clear local references to raw secret fields on the parsed object.
  card.number = "";
  card.code = "";

  const label = rawName || (last4 ? `${brand} •••• ${last4}` : `${brand} card`);
  const handle = computeStablePaymentHandle("bitwarden", itemId);
  const descriptor: PaymentMethodDescriptor = {
    handle,
    provider: "bitwarden",
    label,
    brand,
    last4,
    expMonth,
    expYear,
    ...(cardholderName ? { cardholderName } : {}),
  };

  return {
    descriptor,
    fingerprint: computePaymentFingerprint(descriptor, itemId),
    provider: "bitwarden",
    itemId,
    source: providerSource,
  };
}

/**
 * Discover non-secret Bitwarden Type 3 card descriptors via `bw list items --nointeraction`.
 * Works on Bitwarden Free. Discards full PANs, CVVs, notes, and custom fields immediately in-process.
 */
export async function listBitwardenPaymentMethods(
  home: string,
  paymentControls?: ReadonlyArray<Pick<PaymentProviderEntry, "id" | "enabled">>,
  runBw: PaymentCliRunner = defaultPaymentCliRunner,
): Promise<ResolvedPaymentMethod[]> {
  if (!isProviderEnabled("bitwarden", paymentControls)) return [];
  const bwSource = resolveConfiguredCliSource(home, "bitwarden");
  if (!bwSource) return [];

  try {
    const stdout = await runBw(bwSource, ["list", "items", "--nointeraction"]);
    const parsed = JSON.parse(stdout) as unknown;
    if (!Array.isArray(parsed)) return [];
    const results: ResolvedPaymentMethod[] = [];
    const seenIds = new Set<string>();
    for (const row of parsed) {
      if (results.length >= MAX_PAYMENT_ITEMS) break;
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const item = row as Record<string, unknown>;
      const resolved = extractBitwardenCardDescriptor(bwSource, item);
      if (!resolved || !resolved.itemId || seenIds.has(resolved.itemId)) continue;
      seenIds.add(resolved.itemId);
      results.push(resolved);
    }
    return results;
  } catch {
    // Fail-closed: locked, missing, or malformed Bitwarden output yields zero descriptors.
    return [];
  }
}

export interface ApprovedCardReadResult {
  card?: EphemeralCardPayload;
  locked: boolean;
  errorCode?: VaultReadErrorCode;
}

/**
 * Resolve one Bitwarden Type 3 card item by UUID strictly AFTER explicit operator approval.
 * Caller MUST call `wipeEphemeralCard(card)` inside a `finally` block right after filling.
 */
export async function readBitwardenCardForApprovedFill(
  home: string,
  itemId: string,
  paymentControls?: ReadonlyArray<Pick<PaymentProviderEntry, "id" | "enabled">>,
  runBw: PaymentCliRunner = defaultPaymentCliRunner,
): Promise<ApprovedCardReadResult> {
  if (!isProviderEnabled("bitwarden", paymentControls)) {
    return { locked: false, errorCode: "VAULT_PROVIDER_ERROR" };
  }
  if (!BITWARDEN_ITEM_UUID_PATTERN.test(itemId)) {
    return { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" };
  }
  const bwSource = resolveConfiguredCliSource(home, "bitwarden");
  if (!bwSource) {
    return { locked: false, errorCode: "VAULT_EXECUTABLE_MISSING" };
  }

  try {
    const stdout = await runBw(bwSource, ["get", "item", itemId, "--nointeraction"]);
    const item = JSON.parse(stdout) as Record<string, unknown>;
    if (!item || typeof item !== "object" || item.type !== 3 || item.deletedDate) {
      return { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" };
    }
    const cardRaw = item.card as Record<string, unknown> | undefined;
    if (!cardRaw || typeof cardRaw !== "object") {
      return { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" };
    }
    const number = digitsOnly(cardRaw.number, 19);
    const code = digitsOnly(cardRaw.code, 4);
    const expMonth = normalizeExpMonth(cardRaw.expMonth);
    const expYear = normalizeExpYear(cardRaw.expYear);
    const cardholderName = sanitizeText(cardRaw.cardholderName, 120);
    // Optional postal code may live in custom field named postal/zip.
    let postalCode = "";
    if (Array.isArray(item.fields)) {
      for (const f of item.fields) {
        if (!f || typeof f !== "object") continue;
        const field = f as Record<string, unknown>;
        const fname = typeof field.name === "string" ? field.name.trim().toLowerCase() : "";
        if ((fname === "postal" || fname === "postal code" || fname === "zip" || fname === "zip code") && typeof field.value === "string") {
          postalCode = sanitizeText(field.value, 16);
          break;
        }
      }
    }
    cardRaw.number = "";
    cardRaw.code = "";
    if (!number) {
      return { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" };
    }
    return {
      locked: false,
      card: {
        cardholderName,
        number,
        expMonth,
        expYear,
        code,
        ...(postalCode ? { postalCode } : {}),
      },
    };
  } catch (err) {
    const errObj = err as { stderr?: unknown; message?: unknown; code?: unknown; killed?: boolean } | null;
    const diag = `${typeof errObj?.stderr === "string" ? errObj.stderr : ""} ${typeof errObj?.message === "string" ? errObj.message : ""}`;
    if (VAULT_LOCKED_PATTERN.test(diag) || errObj?.killed === true) {
      return { locked: true };
    }
    if (errObj?.code === "ENOENT") {
      return { locked: false, errorCode: "VAULT_EXECUTABLE_MISSING" };
    }
    return { locked: false, errorCode: "VAULT_PROVIDER_ERROR" };
  }
}

const ONEPASSWORD_ITEM_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function isOnePasswordId(id: unknown): id is string {
  return typeof id === "string" && ONEPASSWORD_ITEM_ID_PATTERN.test(id) && !id.startsWith("-");
}

function isOnePasswordCard(category: unknown): boolean {
  return typeof category === "string" && /^credit[ _]card$/i.test(category);
}

function parseOnePasswordExpiry(raw: unknown): { expMonth: string; expYear: string } {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const str = String(Math.trunc(raw));
    if (/^\d{6}$/.test(str)) {
      return {
        expYear: normalizeExpYear(str.slice(0, 4)),
        expMonth: normalizeExpMonth(str.slice(4, 6)),
      };
    }
  }
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) return { expMonth: "", expYear: "" };
  const slashMatch = /^(\d{1,2})\s*[/-]\s*(\d{2,4})$/.exec(s);
  if (slashMatch) {
    return {
      expMonth: normalizeExpMonth(slashMatch[1]),
      expYear: normalizeExpYear(slashMatch[2]),
    };
  }
  const isoMatch = /^(\d{4})\s*[/-]\s*(\d{1,2})$/.exec(s);
  if (isoMatch) {
    return {
      expYear: normalizeExpYear(isoMatch[1]),
      expMonth: normalizeExpMonth(isoMatch[2]),
    };
  }
  const d = digitsOnly(s, 6);
  if (d.length === 6) {
    const first4 = Number(d.slice(0, 4));
    if (first4 >= 2000 && first4 <= 2199) {
      return {
        expYear: normalizeExpYear(d.slice(0, 4)),
        expMonth: normalizeExpMonth(d.slice(4, 6)),
      };
    }
    return {
      expMonth: normalizeExpMonth(d.slice(0, 2)),
      expYear: normalizeExpYear(d.slice(2, 6)),
    };
  }
  return { expMonth: "", expYear: "" };
}

/**
 * Resolve one 1Password Credit Card item by id strictly AFTER single-use `payment_fill` approval.
 * Runs `op item get <id> --format json` with `shell: false`. Caller MUST wipe `card` in `finally`
 * (handled automatically by `executeBlindPaymentFill`).
 */
export async function readOnePasswordCardForApprovedFill(
  home: string,
  itemId: string,
  paymentControls?: ReadonlyArray<Pick<PaymentProviderEntry, "id" | "enabled">>,
  runOp: PaymentCliRunner = defaultPaymentCliRunner,
  expected?: ResolvedPaymentMethod["onePasswordIdentity"],
  expectedSource?: ResolvedPaymentMethod["source"],
): Promise<ApprovedCardReadResult> {
  if (!isProviderEnabled("1password", paymentControls)) {
    return { locked: false, errorCode: "VAULT_PROVIDER_ERROR" };
  }
  const trimmedId = itemId.trim();
  if (!isOnePasswordId(trimmedId)) {
    return { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" };
  }
  const opSource = resolveConfiguredCliSource(home, "1password");
  if (!opSource) {
    return { locked: false, errorCode: "VAULT_EXECUTABLE_MISSING" };
  }
  if (expectedSource && JSON.stringify(opSource) !== JSON.stringify(expectedSource)) {
    return { locked: false, errorCode: "VAULT_PROVIDER_ERROR" };
  }

  try {
    const stdout = await runOp(opSource, [
      "item", "get", trimmedId, "--format", "json",
      ...(expected?.vaultId ? ["--vault", expected.vaultId] : []),
    ]);
    const item = JSON.parse(stdout) as Record<string, unknown>;
    const vault = item?.vault as { id?: unknown } | undefined;
    if (item?.id !== trimmedId || !isOnePasswordCard(item.category) || !Array.isArray(item.fields) ||
        (expected?.vaultId !== undefined && vault?.id !== expected.vaultId) ||
        (expected?.version !== undefined && item.version !== expected.version)) {
      return { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" };
    }

    let number = "";
    let code = "";
    let expMonth = "";
    let expYear = "";
    let cardholderName = "";
    let postalCode = "";

    for (const rawField of item.fields) {
      if (!rawField || typeof rawField !== "object") continue;
      const field = rawField as Record<string, unknown>;
      const fid = typeof field.id === "string" ? field.id.trim().toLowerCase() : "";
      const flabel = typeof field.label === "string" ? field.label.trim().toLowerCase() : "";
      const rawVal = field.value;
      const strVal = typeof rawVal === "string" ? rawVal : typeof rawVal === "number" ? String(rawVal) : "";

      if (fid === "ccnum" || flabel === "card number" || flabel === "number") {
        if (!number && typeof rawVal === "string") number = rawVal.replace(/[ -]/g, "");
      } else if (
        fid === "cvv" ||
        fid === "cvc" ||
        flabel === "verification number" ||
        flabel === "security code" ||
        flabel === "cvv" ||
        flabel === "cvc"
      ) {
        if (!code) code = digitsOnly(strVal, 4);
      } else if (fid === "expiry" || flabel === "expiry date" || flabel === "expiration" || flabel === "valid thru") {
        if (!expMonth && !expYear) {
          const parsedExp = parseOnePasswordExpiry(rawVal);
          expMonth = parsedExp.expMonth;
          expYear = parsedExp.expYear;
        }
      } else if (fid === "cardholder" || flabel === "cardholder name" || flabel === "name on card") {
        if (!cardholderName) cardholderName = sanitizeText(strVal, 120);
      } else if (
        fid === "zip" ||
        fid === "postal" ||
        flabel === "postal code" ||
        flabel === "zip code" ||
        flabel === "zip"
      ) {
        if (!postalCode) postalCode = sanitizeText(strVal, 16);
      }
      // Wipe raw secret field value immediately on the parsed object.
      field.value = "";
    }

    if (!/^\d{12,19}$/.test(number)) {
      return { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" };
    }
    return {
      locked: false,
      card: {
        cardholderName,
        number,
        expMonth,
        expYear,
        code,
        ...(postalCode ? { postalCode } : {}),
      },
    };
  } catch (err) {
    const errObj = err as { stderr?: unknown; message?: unknown; code?: unknown; killed?: boolean } | null;
    const diag = `${typeof errObj?.stderr === "string" ? errObj.stderr : ""} ${typeof errObj?.message === "string" ? errObj.message : ""}`;
    if (VAULT_LOCKED_PATTERN.test(diag) || errObj?.killed === true) {
      return { locked: true };
    }
    if (errObj?.code === "ENOENT") {
      return { locked: false, errorCode: "VAULT_EXECUTABLE_MISSING" };
    }
    return { locked: false, errorCode: "VAULT_PROVIDER_ERROR" };
  }
}

/**
 * Lightweight 1Password Credit Card CLI detection & non-secret descriptor metadata.
 * Returns `[]` gracefully when `op` is absent, locked, or unconfigured.
 */
async function discoverOnePasswordCards(
  opSource: NonNullable<ResolvedPaymentMethod["source"]>,
  runOp: PaymentCliRunner,
): Promise<{ cards: ResolvedPaymentMethod[]; state: "ready" | "locked" | "needs_setup" }> {
  try {
    const stdout = await runOp(opSource, ["item", "list", "--categories", "Credit Card", "--format=json"]);
    const parsed = JSON.parse(stdout) as unknown;
    if (!Array.isArray(parsed)) return { cards: [], state: "needs_setup" };
    const results: ResolvedPaymentMethod[] = [];
    const seenIds = new Set<string>();
    for (const row of parsed.slice(0, MAX_PAYMENT_ITEMS)) {
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const item = row as Record<string, unknown>;
      const id = item.id;
      if (!isOnePasswordId(id) || !isOnePasswordCard(item.category) || seenIds.has(id)) continue;
      const vaultId = (item.vault as { id?: unknown } | undefined)?.id;
      if (vaultId !== undefined && !isOnePasswordId(vaultId)) continue;
      const identity = {
        ...(vaultId !== undefined ? { vaultId } : {}),
        ...(typeof item.version === "number" && Number.isSafeInteger(item.version) ? { version: item.version } : {}),
      };
      seenIds.add(id);
      const additionalInfo = sanitizeText(item.additional_information, 80);
      const last4 = /^(\d{4})$/.exec(additionalInfo)?.[1] ??
        /(?:[*•…]{2,}|ending in)\s*(\d{4})$/i.exec(additionalInfo)?.[1] ?? "";
      const brand = inferCardBrand(additionalInfo, "");
      const descriptor: PaymentMethodDescriptor = {
        handle: computeStablePaymentHandle("1password", id),
        provider: "1password",
        label: last4 ? `${brand} •••• ${last4}` : `1Password Card ${results.length + 1}`,
        brand,
        last4,
        expMonth: "",
        expYear: "",
      };
      results.push({
        descriptor,
        fingerprint: computePaymentFingerprint(descriptor, JSON.stringify([id, identity, opSource])),
        provider: "1password",
        itemId: id,
        source: opSource,
        onePasswordIdentity: identity,
      });
    }
    return { cards: results, state: "ready" };
  } catch (error) {
    const err = error as { stderr?: unknown; message?: unknown; killed?: boolean } | null;
    const diagnostic = [err?.stderr, err?.message].filter(value => typeof value === "string").join(" ");
    return { cards: [], state: err?.killed || VAULT_LOCKED_PATTERN.test(diagnostic) ? "locked" : "needs_setup" };
  }
}

export async function listOnePasswordPaymentMethods(
  home: string,
  paymentControls?: ReadonlyArray<Pick<PaymentProviderEntry, "id" | "enabled">>,
  runOp: PaymentCliRunner = defaultPaymentCliRunner,
): Promise<ResolvedPaymentMethod[]> {
  if (!isProviderEnabled("1password", paymentControls)) return [];
  const source = resolveConfiguredCliSource(home, "1password");
  return source ? (await discoverOnePasswordCards(source, runOp)).cards : [];
}

function buildStripeLinkMethod(): ResolvedPaymentMethod {
  const descriptor: PaymentMethodDescriptor = {
    handle: STRIPE_LINK_HANDLE,
    provider: "stripe_link",
    label: "Stripe Link (browser wallet)",
    brand: "Link",
    last4: "",
    expMonth: "",
    expYear: "",
  };
  return {
    descriptor,
    fingerprint: computePaymentFingerprint(descriptor, "stripe_link"),
    provider: "stripe_link",
  };
}

/** Resolve all enabled local payment bridges internally (including hidden itemId references). */
export async function resolvePaymentMethods(
  home: string,
  paymentControls?: PaymentControls,
  runners?: { runBw?: PaymentCliRunner; runOp?: PaymentCliRunner },
  scope?: PaymentBridgeScope,
): Promise<ResolvedPaymentMethod[]> {
  const [bwCards, opCards] = await Promise.all([
    listBitwardenPaymentMethods(home, paymentControls, runners?.runBw),
    listOnePasswordPaymentMethods(home, paymentControls, runners?.runOp),
  ]);
  const out: ResolvedPaymentMethod[] = [...bwCards, ...opCards];
  if (scope) {
    for (const { id, last4, controlId, version } of listCustomPaymentCards(home, scope, paymentControls)) {
      const identity = JSON.stringify([scope.clientId, scope.profileId, scope.origin, controlId, id]);
      const descriptor = {
        handle: computeStablePaymentHandle("custom", identity),
        provider: "custom",
        label: `Custom Card •••• ${last4}`,
        brand: "Card",
        last4,
        expMonth: "",
        expYear: "",
      };
      out.push({
        descriptor,
        provider: "custom",
        fingerprint: computePaymentFingerprint(descriptor, JSON.stringify([identity, version])),
        itemId: id,
        customBridge: { controlId, version },
      });
    }
  }
  if (isProviderEnabled("stripe_link", paymentControls)) {
    out.push(buildStripeLinkMethod());
  }
  return out;
}

/** Return strictly non-secret masked payment descriptors safe for MCP `list_payment_methods`. */
export async function listPaymentMethods(
  home: string,
  paymentControls?: PaymentControls,
  runners?: { runBw?: PaymentCliRunner; runOp?: PaymentCliRunner },
  scope?: PaymentBridgeScope,
): Promise<PaymentMethodDescriptor[]> {
  const methods = await resolvePaymentMethods(home, paymentControls, runners, scope);
  return methods.map((m) => ({ ...m.descriptor }));
}

export async function resolvePaymentMethodByHandle(
  home: string,
  handle: string,
  paymentControls?: PaymentControls,
  runners?: { runBw?: PaymentCliRunner; runOp?: PaymentCliRunner },
  scope?: PaymentBridgeScope,
): Promise<ResolvedPaymentMethod | null> {
  const trimmed = handle.trim();
  if (!trimmed) return null;
  const methods = await resolvePaymentMethods(home, paymentControls, runners, scope);
  return methods.find((m) => m.descriptor.handle === trimmed) ?? null;
}

export async function readPaymentCardForFill(
  home: string,
  method: ResolvedPaymentMethod,
  scope: PaymentBridgeScope,
  paymentControls?: PaymentControls,
): Promise<ApprovedCardReadResult> {
  if (!method.itemId) return { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" };
  if (method.provider === "custom" && method.customBridge) {
    return readCustomPaymentCard(home, method.customBridge.controlId, method.customBridge.version, method.itemId, scope, paymentControls);
  }
  if (method.provider === "1password") {
    return readOnePasswordCardForApprovedFill(home, method.itemId, paymentControls, undefined, method.onePasswordIdentity, method.source);
  }
  if (method.provider === "bitwarden") return readBitwardenCardForApprovedFill(home, method.itemId, paymentControls);
  return { locked: false, errorCode: "VAULT_PROVIDER_ERROR" };
}

function hasConfiguredCliProvider(home: string, presetId: "bitwarden" | "1password"): boolean {
  try {
    const filePath = path.join(home, "credential-providers.json");
    if (!existsSync(filePath)) return false;
    const parsed = vaultConfigSchema.parse(JSON.parse(readFileSync(filePath, "utf8")));
    for (const [providerName, src] of Object.entries(parsed.providers)) {
      if (
        src.kind === "cli" &&
        (providerName.toLowerCase() === presetId || detectPresetForSource(src) === presetId)
      ) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

/**
 * Inspect local payment bridge readiness without running network probes or touching secrets.
 * Exposed strictly as non-secret `detectedPayments` on `/api/status`.
 */
export function inspectPaymentHealth(home: string): DetectedPaymentSummary[] {
  const bwSource = resolveConfiguredCliSource(home, "bitwarden");
  const opSource = resolveConfiguredCliSource(home, "1password");

  const bwInstalled = Boolean(bwSource && existsSync(bwSource.executable));
  const opInstalled = Boolean(opSource && existsSync(opSource.executable));
  const bwConfigured = hasConfiguredCliProvider(home, "bitwarden");
  const opConfigured = hasConfiguredCliProvider(home, "1password");

  return [
    {
      id: "bitwarden",
      label: "Bitwarden Cards",
      installed: bwInstalled,
      state: bwInstalled ? "needs_setup" : "not_installed",
      configured: bwConfigured,
      verification: "unverified",
      ...(!bwInstalled ? { setupHint: "Install the Bitwarden CLI (bw) to use local Type 3 card fills." } : {}),
    },
    {
      id: "1password",
      label: "1Password Cards",
      installed: opInstalled,
      state: opInstalled ? "needs_setup" : "not_installed",
      configured: opConfigured,
      verification: "unverified",
      ...(!opInstalled ? { setupHint: "Install the 1Password CLI (op) to detect Credit Card items." } : {}),
    },
    {
      id: "stripe_link",
      label: "Stripe Link",
      installed: true,
      state: "ready",
      configured: true,
      verification: "verified",
    },
    ...inspectCustomPaymentHealth(home),
  ];
}

/**
 * Non-interactively enrich payment health with categorical status and non-secret card counts.
 * Full PANs/CVVs/item names are discarded immediately in-process.
 * Only probes providers explicitly configured in credential-providers.json (matching verifyVaultHealth).
 */
export async function verifyPaymentHealth(
  home: string,
  summaries: readonly DetectedPaymentSummary[],
  runners?: { runBw?: PaymentCliRunner; runOp?: PaymentCliRunner },
): Promise<DetectedPaymentSummary[]> {
  const runBw = runners?.runBw ?? defaultPaymentCliRunner;
  const runOp = runners?.runOp ?? defaultPaymentCliRunner;

  return Promise.all(
    summaries.map(async (summary) => {
      if (summary.id === "stripe_link") {
        return { ...summary, state: "ready" as const, configured: true, verification: "verified" as const };
      }
      if (!summary.installed) {
        return { ...summary, state: "not_installed" as const, verification: "unverified" as const };
      }
      if (!summary.configured) {
        return { ...summary, verification: "unverified" as const };
      }
      if (summary.id === "bitwarden") {
        const bwSource = resolveConfiguredCliSource(home, "bitwarden");
        if (!bwSource) return { ...summary, verification: "unverified" as const };
        try {
          const rawStatus = await runBw(bwSource, ["status"]);
          const parsedStatus = z
            .object({ status: z.enum(["unlocked", "locked", "unauthenticated"]) })
            .safeParse(JSON.parse(rawStatus));
          if (!parsedStatus.success) {
            return { ...summary, state: "needs_setup" as const, verification: "disconnected" as const };
          }
          if (parsedStatus.data.status === "locked") {
            return {
              ...summary,
              state: "locked" as const,
              verification: "locked" as const,
              setupHint: "Unlock Bitwarden on this device to list card descriptors.",
            };
          }
          if (parsedStatus.data.status !== "unlocked") {
            return {
              ...summary,
              state: "needs_setup" as const,
              verification: "disconnected" as const,
              diagnostic: "unauthenticated" as const,
              setupHint: "Sign in to Bitwarden CLI (bw login) on this device.",
            };
          }
          const cards = await listBitwardenPaymentMethods(home, undefined, runBw);
          const { setupHint: _ignored, ...rest } = summary;
          return {
            ...rest,
            state: "ready" as const,
            configured: true,
            cardCount: cards.length,
            verification: "verified" as const,
          };
        } catch (error) {
          return { ...summary, state: "needs_setup" as const, verification: "disconnected" as const,
            ...(isCliRuntimeFailure(error) ? { diagnostic: "runtime_error" as const } : {}) };
        }
      }
      if (summary.id === "1password") {
        const source = resolveConfiguredCliSource(home, "1password");
        if (!source) return { ...summary, verification: "unverified" as const };
        const { cards, state } = await discoverOnePasswordCards(source, runOp);
        const { setupHint: _hint, cardCount: _count, ...rest } = summary;
        if (state === "ready") return { ...rest, state, cardCount: cards.length, verification: "verified" as const };
        return { ...rest, state, verification: state === "locked" ? "locked" as const : "disconnected" as const };
      }
      return summary;
    }),
  );
}

export interface BlindPaymentFillOutcome {
  ok: boolean;
  filledFields: string[];
  reason?: string;
}

const PAYMENT_FIELD_CANDIDATES: ReadonlyArray<{
  field: "number" | "exp" | "expMonth" | "expYear" | "code" | "name" | "postal";
  selector: string;
  maskText: boolean;
}> = [
  {
    field: "number",
    maskText: true,
    selector:
      'input[autocomplete="cc-number" i], input[name*="cardnumber" i], input[name*="card_number" i], input[name*="card-number" i], input[name="ccnumber" i], input[data-elements-stable-field-name="cardNumber"], input[id*="card-number" i], input[id*="cardnumber" i]',
  },
  {
    field: "exp",
    maskText: false,
    selector:
      'input[autocomplete="cc-exp" i], input[name="exp-date" i], input[name*="cardexpiry" i], input[name*="card_expiry" i], input[name*="card-expiry" i], input[data-elements-stable-field-name="cardExpiry"]',
  },
  {
    field: "expMonth",
    maskText: false,
    selector:
      'input[autocomplete="cc-exp-month" i], select[autocomplete="cc-exp-month" i], input[name*="expmonth" i], select[name*="expmonth" i], input[name*="exp_month" i], select[name*="exp_month" i], input[name*="exp-month" i], select[name*="exp-month" i], select[id*="exp-month" i], select[id*="expmonth" i]',
  },
  {
    field: "expYear",
    maskText: false,
    selector:
      'input[autocomplete="cc-exp-year" i], select[autocomplete="cc-exp-year" i], input[name*="expyear" i], select[name*="expyear" i], input[name*="exp_year" i], select[name*="exp_year" i], input[name*="exp-year" i], select[name*="exp-year" i], select[id*="exp-year" i], select[id*="expyear" i]',
  },
  {
    field: "code",
    maskText: true,
    selector:
      'input[autocomplete="cc-csc" i], input[name="cvc" i], input[name="cvv" i], input[name*="csc" i], input[data-elements-stable-field-name="cardCvc"], input[id*="cvc" i], input[id*="cvv" i]',
  },
  {
    field: "name",
    maskText: false,
    selector:
      'input[autocomplete="cc-name" i], input[name*="cardholder" i], input[name*="ccname" i], input[name*="name_on_card" i], input[id*="cardholder" i]',
  },
  {
    field: "postal",
    maskText: false,
    selector:
      'input[autocomplete="postal-code" i], input[name="postal" i], input[name*="postalcode" i], input[name*="postal_code" i], input[name="zip" i], input[data-elements-stable-field-name="postalCode"]',
  },
];

function valueForField(
  field: (typeof PAYMENT_FIELD_CANDIDATES)[number]["field"],
  card: EphemeralCardPayload,
): string {
  switch (field) {
    case "number":
      return card.number;
    case "exp":
      return card.expMonth && card.expYear ? `${card.expMonth}/${card.expYear.slice(-2)}` : "";
    case "expMonth":
      return card.expMonth;
    case "expYear":
      return card.expYear;
    case "code":
      return card.code;
    case "name":
      return card.cardholderName;
    case "postal":
      return card.postalCode ?? "";
  }
}

/**
 * Strict allowlist of HTTPS payment-processor hosted-fields frame origins permitted during
 * blind payment fill alongside the checkout page's exact `expectedOrigin`.
 * Any unlisted third-party iframe (ads, analytics, injected widgets) is strictly refused.
 */
const TRUSTED_PAYMENT_FRAME_HOST_PATTERNS: readonly RegExp[] = [
  /^(?:js|elements|checkout)\.stripe\.com$/i,
  /^(?:[a-z0-9-]+\.)?braintreegateway\.com$/i,
  /^(?:[a-z0-9-]+\.)?adyen\.com$/i,
  /^js\.squareup\.com$/i,
  /^(?:[a-z0-9-]+\.)?squarecdn\.com$/i,
  /^(?:[a-z0-9-]+\.)?paypal\.com$/i,
  /^(?:[a-z0-9-]+\.)?paypalobjects\.com$/i,
  /^(?:[a-z0-9-]+\.)?checkout\.com$/i,
  /^(?:[a-z0-9-]+\.)?authorize\.net$/i,
  /^(?:[a-z0-9-]+\.)?recurly\.com$/i,
  /^(?:[a-z0-9-]+\.)?chargebee\.com$/i,
  /^(?:[a-z0-9-]+\.)?paddle\.com$/i,
  /^(?:[a-z0-9-]+\.)?lemon-squeezy\.com$/i,
  /^(?:[a-z0-9-]+\.)?shopifycs\.com$/i,
  /^(?:[a-z0-9-]+\.)?spreedly\.com$/i,
  /^(?:[a-z0-9-]+\.)?worldpay\.com$/i,
  /^(?:[a-z0-9-]+\.)?cybersource\.com$/i,
  /^(?:[a-z0-9-]+\.)?klarna\.com$/i,
  /^(?:[a-z0-9-]+\.)?affirm\.com$/i,
];

export function isTrustedPaymentFrameOrigin(frameUrl: string, expectedOrigin: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(frameUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== "https:") return false;
  if (parsed.origin === expectedOrigin) return true;
  return TRUSTED_PAYMENT_FRAME_HOST_PATTERNS.some((pattern) => pattern.test(parsed.hostname));
}

/**
 * Verify that `frame` has a trusted payment origin AND every ancestor frame up to the
 * top-level checkout document is the main frame or exact `expectedOrigin`. This blocks
 * hostile third-party ad/widget iframes from embedding attacker-owned Stripe/Braintree/Adyen
 * Elements iframes to harvest card fields.
 */
export function isTrustedPaymentFrame(
  frame: Pick<Frame, "url"> & { parentFrame?: () => (Pick<Frame, "url"> & { parentFrame?: () => unknown }) | null },
  mainFrame: Pick<Frame, "url"> | null,
  expectedOrigin: string,
): boolean {
  const frameUrl = typeof frame.url === "function" ? frame.url() : "";
  if (!isTrustedPaymentFrameOrigin(frameUrl, expectedOrigin)) return false;
  if (mainFrame !== null && frame === mainFrame) return true;
  if (typeof frame.parentFrame !== "function") {
    try {
      const parsed = new URL(frameUrl);
      return parsed.protocol === "https:" && parsed.origin === expectedOrigin;
    } catch {
      return false;
    }
  }
  const visited = new Set<unknown>([frame]);
  let ancestor = frame.parentFrame();
  while (ancestor !== null && ancestor !== undefined) {
    if (visited.has(ancestor)) return false;
    visited.add(ancestor);
    if (mainFrame !== null && ancestor === mainFrame) return true;
    const ancestorUrl = typeof ancestor.url === "function" ? ancestor.url() : "";
    try {
      const parsed = new URL(ancestorUrl);
      if (parsed.protocol !== "https:" || parsed.origin !== expectedOrigin) return false;
    } catch {
      return false;
    }
    ancestor =
      typeof ancestor.parentFrame === "function"
        ? (ancestor.parentFrame() as typeof ancestor)
        : null;
  }
  return true;
}

/**
 * Blindly inject an approved ephemeral card payload into active checkout inputs across
 * the main frame AND explicitly allowlisted HTTPS payment-processor iframes (e.g. Stripe Elements /
 * Braintree / Adyen) whose parent chain stays within the checkout origin. Rejects all unlisted
 * cross-origin iframes (ads/widgets) and nested third-party payment iframes, tags every filled
 * input (and payment iframe host) with `data-hansonhub-secret-field="1"`, NEVER clicks Pay / Place
 * order, and ALWAYS wipes `card` fields before returning.
 */
export async function executeBlindPaymentFill(params: {
  page: Page;
  expectedOrigin: string;
  card: EphemeralCardPayload;
}): Promise<BlindPaymentFillOutcome> {
  const { page, expectedOrigin, card } = params;
  try {
    let pageOrigin: string;
    try {
      pageOrigin = parseCanonicalOrigin(page.url());
    } catch {
      return { ok: false, filledFields: [], reason: "INVALID_PAGE_ORIGIN" };
    }
    if (!expectedOrigin.startsWith("https://") || pageOrigin !== expectedOrigin) {
      return { ok: false, filledFields: [], reason: "ORIGIN_MISMATCH" };
    }

    const filledFields = new Set<string>();
    const mainFrame: Frame | null = typeof page.mainFrame === "function" ? page.mainFrame() : null;
    const frames: Frame[] = typeof page.frames === "function" ? page.frames() : mainFrame ? [mainFrame] : [];

    // Tag cross-origin payment iframe host elements in the main document so screenshots/clipboard redact them.
    if (typeof page.evaluate === "function") {
      await page
        .evaluate(() => {
          const iframes = document.querySelectorAll("iframe");
          for (const frameEl of Array.from(iframes)) {
            const hint = [
              frameEl.getAttribute("name") || "",
              frameEl.getAttribute("title") || "",
              frameEl.getAttribute("src") || "",
              frameEl.getAttribute("id") || "",
            ].join(" ");
            if (/(?:stripe|elements|payment|braintree|adyen|checkout|\bcard\b)/i.test(hint)) {
              frameEl.setAttribute("data-hansonhub-secret-field", "1");
            }
          }
        })
        .catch(() => {});
    }

    for (const frame of frames) {
      if (frame.isDetached?.()) continue;
      if (!isTrustedPaymentFrame(frame, mainFrame, expectedOrigin)) continue;
      for (const candidate of PAYMENT_FIELD_CANDIDATES) {
        if (filledFields.has(candidate.field)) continue;
        // Skip split expMonth/expYear when combined cc-exp already filled.
        if ((candidate.field === "expMonth" || candidate.field === "expYear") && filledFields.has("exp")) {
          continue;
        }
        const val = valueForField(candidate.field, card);
        if (!val) continue;

        try {
          const evalResult = await frame.evaluate(
            ({
              sel,
              nextVal,
              mask,
              fieldKind,
            }: {
              sel: string;
              nextVal: string;
              mask: boolean;
              fieldKind: string;
            }) => {
              const el = Array.from(document.querySelectorAll(sel)).find(
                (node): node is HTMLInputElement | HTMLSelectElement =>
                  (node instanceof HTMLInputElement || node instanceof HTMLSelectElement) &&
                  !node.disabled &&
                  !(node instanceof HTMLInputElement && node.readOnly) &&
                  node.getClientRects().length > 0,
              );
              if (!el) return { matched: false, kind: "none" as const };
              el.setAttribute("data-hansonhub-secret-field", "1");

              if (el instanceof HTMLSelectElement) {
                const digits = nextVal.replace(/\D+/g, "");
                const padded2 = digits.padStart(2, "0");
                const unpadded = String(Number(digits));
                const shortYear = digits.length === 4 ? digits.slice(-2) : digits;
                const monthNames = [
                  "january", "february", "march", "april", "may", "june",
                  "july", "august", "september", "october", "november", "december",
                ];
                const monthIdx = fieldKind === "expMonth" ? Number(digits) - 1 : -1;
                const monthFull = monthIdx >= 0 && monthIdx < 12 ? monthNames[monthIdx]! : "";
                const monthShort = monthFull ? monthFull.slice(0, 3) : "";

                const matchOption = Array.from(el.options).find((opt) => {
                  const v = opt.value.trim().toLowerCase();
                  const t = (opt.textContent ?? "").trim().toLowerCase();
                  if (!v && !t) return false;
                  if (fieldKind === "expYear") {
                    return v === digits || v === shortYear || t === digits || t === shortYear;
                  }
                  if (fieldKind === "expMonth") {
                    return (
                      v === padded2 ||
                      v === unpadded ||
                      t === padded2 ||
                      t === unpadded ||
                      (monthFull && (v === monthFull || v === monthShort || t.startsWith(monthShort))) ||
                      t.startsWith(`${padded2} `) ||
                      t.startsWith(`${padded2}-`)
                    );
                  }
                  return v === nextVal.toLowerCase() || t === nextVal.toLowerCase();
                });
                if (!matchOption) return { matched: false, kind: "none" as const };
                el.value = matchOption.value;
                el.dispatchEvent(new Event("input", { bubbles: true }));
                el.dispatchEvent(new Event("change", { bubbles: true }));
                el.dispatchEvent(new Event("blur", { bubbles: true }));
                return { matched: true, kind: "select" as const };
              }

              if (mask && el.type !== "password") {
                (el.style as CSSStyleDeclaration & { webkitTextSecurity?: string }).webkitTextSecurity = "disc";
              }
              const formattedVal =
                fieldKind === "expYear" && el.maxLength === 2 && nextVal.length === 4
                  ? nextVal.slice(-2)
                  : nextVal;
              el.setAttribute("data-hansonhub-pay-target", fieldKind);
              const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
              if (setter) setter.call(el, formattedVal);
              else el.value = formattedVal;
              const tracker = (el as HTMLInputElement & { _valueTracker?: { setValue?: (v: string) => void } })._valueTracker;
              if (tracker && typeof tracker.setValue === "function") tracker.setValue("");
              el.dispatchEvent(new Event("input", { bubbles: true }));
              el.dispatchEvent(new Event("change", { bubbles: true }));
              el.dispatchEvent(new Event("blur", { bubbles: true }));
              return { matched: true, kind: "input" as const, formattedVal };
            },
            { sel: candidate.selector, nextVal: val, mask: candidate.maskText, fieldKind: candidate.field },
          );
          const matched = typeof evalResult === "boolean" ? evalResult : Boolean(evalResult?.matched);
          if (matched) {
            // Upgrade <input> fills to genuine trusted Playwright events when locator is available.
            if (
              typeof evalResult === "object" &&
              evalResult !== null &&
              evalResult.kind === "input" &&
              typeof frame.locator === "function"
            ) {
              const targetLoc = frame.locator(`[data-hansonhub-pay-target="${candidate.field}"]`).first();
              if ((await targetLoc.count().catch(() => 0)) > 0) {
                const fillVal = evalResult.formattedVal ?? val;
                await targetLoc.fill(fillVal, { timeout: 2_000 }).catch(() => {});
              }
              await frame
                .evaluate((fieldKind: string) => {
                  for (const node of Array.from(document.querySelectorAll(`[data-hansonhub-pay-target="${fieldKind}"]`))) {
                    node.removeAttribute("data-hansonhub-pay-target");
                  }
                }, candidate.field)
                .catch(() => {});
            }
            filledFields.add(candidate.field);
          }
        } catch {
          // Cross-origin frame evaluation may fail in restricted contexts; fall back to Playwright locator.
          try {
            const locator = frame.locator(candidate.selector).first();
            if ((await locator.count()) > 0 && (await locator.isVisible().catch(() => false))) {
              await locator.evaluate((el) => {
                el.setAttribute("data-hansonhub-secret-field", "1");
              }).catch(() => {});
              await locator.fill(val, { timeout: 2_000 });
              filledFields.add(candidate.field);
            }
          } catch {
            // Skip inaccessible frames cleanly.
          }
        }
      }
    }

    const filled = Array.from(filledFields);
    if (!filled.includes("number") && filled.length === 0) {
      return { ok: false, filledFields: [], reason: "NO_PAYMENT_FIELDS_MATCHED" };
    }
    return { ok: true, filledFields: filled };
  } finally {
    // Always wipe PAN/CVV/expiry from memory before returning.
    wipeEphemeralCard(card);
  }
}
