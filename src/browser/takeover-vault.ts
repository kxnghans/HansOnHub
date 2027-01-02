import { isSmartSiteSuggestion, rankVaultSearchItems } from "@hansonhub/contracts/vault-search";
import { CompactEncrypt } from "jose";
import type { Page } from "playwright-core";
import { z } from "zod";
import { HansonError, parseCanonicalOrigin } from "../contracts";
import {
  AUTH_PASSWORD_INPUT_SELECTOR,
  AUTH_USERNAME_INPUT_SELECTOR,
  isTrustedAuthFrameOrigin,
  OTP_INPUT_SELECTOR,
  SPLIT_OTP_INPUT_SELECTOR,
} from "./login/trusted-frames";
import {
  parseLoginSecretValue,
  resolveIdpOriginsForOrigin,
  type ResolvedVaultBinding,
} from "./vault/bindings";
import { listResolvedVaultBindingsAsync, listTakeoverSearchBindings } from "./vault/folder-discovery";
import {
  hasLoginTotp,
  keepassSearchUsername,
  readCredentialFromProviders,
  readTakeoverSecret,
  readTotpFromProviders,
} from "./vault/readers";
import { handleSchema } from "./vault/schemas-and-presets";

const MAX_SEARCH_RESULTS = 30;
const MAX_CATALOG_ITEMS = 500;
const SEARCH_CACHE_TTL_MS = 30_000;
const MAX_SEARCH_CACHE_ENTRIES = 16;

interface SearchCatalogCacheEntry {
  expiresAt: number;
  bindings: ResolvedVaultBinding[];
}

const searchCatalogCache = new Map<string, SearchCatalogCacheEntry>();
const searchCatalogInFlight = new Map<string, Promise<ResolvedVaultBinding[]>>();

export function clearTakeoverVaultSearchCache(): void {
  searchCatalogCache.clear();
  searchCatalogInFlight.clear();
}

function searchCacheKey(
  home: string,
  profileId: string,
  origin: string,
  vaults?: ReadonlyArray<{ id: string; enabled: boolean }>,
): string {
  const vaultSig = (vaults ?? [])
    .map((v) => `${v.id.toLowerCase()}:${v.enabled ? 1 : 0}`)
    .sort()
    .join(",");
  return `${home}\0${profileId}\0${origin}\0${vaultSig}`;
}

async function getCachedSearchBindings(
  home: string,
  profileId: string,
  origin: string,
  vaults?: ReadonlyArray<{ id: string; enabled: boolean }>,
): Promise<ResolvedVaultBinding[]> {
  const key = searchCacheKey(home, profileId, origin, vaults);
  const now = Date.now();
  const cached = searchCatalogCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.bindings;
  }
  const existing = searchCatalogInFlight.get(key);
  if (existing) {
    return existing;
  }
  const promise = listTakeoverSearchBindings(home, profileId, origin, vaults)
    .then((bindings) => {
      if (bindings.length > 0) {
        while (searchCatalogCache.size >= MAX_SEARCH_CACHE_ENTRIES) {
          const oldest = searchCatalogCache.keys().next().value;
          if (oldest === undefined) break;
          searchCatalogCache.delete(oldest);
        }
        searchCatalogCache.set(key, { expiresAt: Date.now() + SEARCH_CACHE_TTL_MS, bindings });
      }
      return bindings;
    })
    .finally(() => {
      if (searchCatalogInFlight.get(key) === promise) {
        searchCatalogInFlight.delete(key);
      }
    });
  searchCatalogInFlight.set(key, promise);
  return promise;
}

const owner = {
  lockId: z.string().min(1).max(128),
  sessionId: z.string().min(1).max(128),
  origin: z.string().optional(),
};
const scopeSchema = z.enum(["origin", "search"]).optional();
const publicKey = z.strictObject({
  kty: z.literal("RSA"),
  alg: z.literal("RSA-OAEP-256").optional(),
  e: z.literal("AQAB"),
  n: z.string().regex(/^[A-Za-z0-9_-]{342}$/),
  key_ops: z.tuple([z.literal("encrypt")]).optional(),
  ext: z.boolean().optional(),
  use: z.literal("enc").optional(),
});
const requestSchema = z.discriminatedUnion("action", [
  z.strictObject({ ...owner, action: z.literal("list_vault_accounts"), query: z.string().max(120).optional() }),
  z.strictObject({
    ...owner,
    action: z.literal("reveal_vault_secret"),
    accountId: handleSchema,
    publicKeyJwk: publicKey,
    scope: scopeSchema,
  }),
  z.strictObject({
    ...owner,
    action: z.literal("autofill"),
    accountId: handleSchema,
    fillMode: z.enum(["login", "totp", "secret"]).optional(),
    scope: scopeSchema,
  }),
]);
export type TakeoverVaultRequest = z.infer<typeof requestSchema>;
export type TakeoverVaultResult =
  | {
      accounts: {
        id: string;
        provider: string;
        username: string | null;
        label?: string;
        kind?: "login" | "secret";
        host?: string;
        scope?: "origin" | "search";
        hasTotp: boolean;
      }[];
      truncated?: boolean;
    }
  | { sealed: string }
  | { ok: true };

export function parseVaultRequest(action: string, payload: Record<string, unknown>): TakeoverVaultRequest {
  const parsed = requestSchema.safeParse({ ...payload, action });
  if (!parsed.success) throw new HansonError("VALIDATION_ERROR", "Invalid Take Over vault request.");
  return parsed.data;
}

async function importPreviewKey(jwk: z.infer<typeof publicKey>) {
  try {
    const modulus = Buffer.from(jwk.n, "base64url");
    if (modulus.toString("base64url") === jwk.n && modulus[0]! >= 128 && modulus[255]! % 2 === 1) {
      return await crypto.subtle.importKey("jwk", jwk, { name: "RSA-OAEP", hash: "SHA-256" }, false, ["encrypt"]);
    }
  } catch { /* Never echo key material. */ }
  throw new HansonError("VALIDATION_ERROR", "Invalid preview public key.");
}

function bindingToSearchCandidate(b: ResolvedVaultBinding) {
  return {
    id: b.descriptor.account_handle,
    provider: b.descriptor.vault,
    username: b.descriptor.username,
    label: b.descriptor.label,
    kind: b.kind,
    host: b.searchHosts?.[0],
    hosts: b.searchHosts,
    binding: b,
  };
}

// Check the document again inside the same synchronous operation that writes the values.
// Never submit forms, follow redirects, or send raw Playwright errors back to the operator.
async function fillFieldsInTarget(
  target: { evaluate: Page["evaluate"] },
  expectedOrigin: string,
  binding: ResolvedVaultBinding,
  values: { username: string | null; password: string } | { code: string } | { secret: string },
): Promise<boolean> {
  return target.evaluate(({ origin, values, userSelector, passwordSelector, otpSelector }) => {
    if (location.origin !== origin) return false;
    const isVisible = (el: HTMLElement) =>
      el.getClientRects().length > 0 && getComputedStyle(el).visibility === "visible";
    const fields = (selector: string) => Array.from(document.querySelectorAll(selector))
      .filter((el): el is HTMLInputElement => el instanceof HTMLInputElement && !el.disabled && !el.readOnly &&
        el.type !== "hidden" && isVisible(el));
    const safeDestination = (el: HTMLElement) => {
      const form = el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement ? el.form : el.closest("form");
      if (!form) return true;
      const rawAction = form.getAttribute("action");
      if (rawAction && new URL(rawAction, document.baseURI).origin !== origin) return false;
      return Array.from(form.elements).every(control => !control.hasAttribute("formaction") ||
        new URL(control.getAttribute("formaction")!, document.baseURI).origin === origin);
    };
    const writeInput = (el: HTMLInputElement | HTMLTextAreaElement, text: string, secret: boolean) => {
      if (!el.isConnected || location.origin !== origin || !safeDestination(el)) return false;
      if (secret) {
        el.setAttribute("data-hansonhub-secret-field", "1");
        if (el instanceof HTMLInputElement && el.type !== "password") {
          el.style.setProperty("-webkit-text-security", "disc", "important");
        }
      }
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, text);
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return true;
    };
    if ("secret" in values) {
      const active = document.activeElement;
      if (active instanceof HTMLInputElement && !active.disabled && !active.readOnly && active.type !== "hidden" && isVisible(active)) {
        return writeInput(active, values.secret, true);
      }
      if (active instanceof HTMLTextAreaElement && !active.disabled && !active.readOnly && isVisible(active)) {
        return writeInput(active, values.secret, true);
      }
      if (active instanceof HTMLElement && active.isContentEditable && isVisible(active)) {
        if (!active.isConnected || location.origin !== origin || !safeDestination(active)) return false;
        active.setAttribute("data-hansonhub-secret-field", "1");
        active.style.setProperty("-webkit-text-security", "disc", "important");
        active.textContent = values.secret;
        active.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      }
      const fallback = fields('input[type="password"],input[type="text"],input[type="search"],input[type="email"],input:not([type])');
      if (fallback.length === 1) return writeInput(fallback[0]!, values.secret, true);
      return false;
    }
    if ("code" in values) {
      const inputs = fields(otpSelector);
      const target = inputs.find(el => el === document.activeElement) ?? inputs[0];
      if (!target) return false;
      if (target.maxLength !== 1) return writeInput(target, values.code, true);
      const split = inputs.filter(el => el.form === target.form && el.maxLength === 1);
      return split.length === values.code.length && split.every((el, i) => writeInput(el, values.code[i]!, true));
    }
    const passwords = fields(passwordSelector).filter(el => el.type === "password" && el.autocomplete !== "new-password");
    const password = passwords.find(el => el === document.activeElement) ?? passwords[0];
    const users = fields(userSelector).filter(el => ["text", "email", "tel"].includes(el.type) &&
      (!password || el.form === password.form));
    const user = users.find(el => el === document.activeElement) ?? users[0];
    if ((password && !safeDestination(password)) || (user && !safeDestination(user))) return false;
    const wroteUser = !!(user && values.username && writeInput(user, values.username, false));
    if (password) return writeInput(password, values.password, true);
    if (wroteUser) return true;
    // If operator explicitly searched a login while focused inside a generic input, fill cleanly.
    const active = document.activeElement;
    if (active instanceof HTMLInputElement && !active.disabled && !active.readOnly && active.type !== "hidden" && isVisible(active)) {
      const isPw = active.type === "password";
      const val = isPw ? values.password : (values.username || values.password);
      return writeInput(active, val, isPw || !values.username);
    }
    return false;
  }, {
    origin: expectedOrigin, values,
    userSelector: binding.usernameSelector ?? AUTH_USERNAME_INPUT_SELECTOR,
    passwordSelector: binding.passwordSelector ?? AUTH_PASSWORD_INPUT_SELECTOR,
    otpSelector: binding.totpSelector ?? `${OTP_INPUT_SELECTOR},${SPLIT_OTP_INPUT_SELECTOR}`,
  }).catch(() => false);
}

async function fillFields(
  page: Page,
  origin: string,
  binding: ResolvedVaultBinding,
  values: { username: string | null; password: string } | { code: string } | { secret: string },
) {
  let filled = await fillFieldsInTarget(page, origin, binding, values);
  if (!filled && typeof page.frames === "function") {
    const mainFrame = typeof page.mainFrame === "function" ? page.mainFrame() : null;
    for (const frame of page.frames()) {
      if (!frame || frame === mainFrame || frame.isDetached?.()) continue;
      // Re-verify top-level page origin before touching any child frame.
      let topOrigin: string | null = null;
      try {
        topOrigin = parseCanonicalOrigin(page.url());
      } catch {
        topOrigin = null;
      }
      if (topOrigin !== origin) break;
      let frameOrigin: string | null = null;
      try {
        frameOrigin = parseCanonicalOrigin(frame.url());
      } catch {
        frameOrigin = null;
      }
      if (!frameOrigin || !frameOrigin.startsWith("https://")) continue;
      const frameAllowed =
        frameOrigin === origin ||
        frameOrigin === binding.origin ||
        isTrustedAuthFrameOrigin(origin, frameOrigin);
      if (!frameAllowed) continue;
      // Verify the entire ancestor frame chain up to mainFrame stays attached and trusted,
      // preventing an untrusted third-party iframe from nesting a matching-origin child frame.
      let ancestorTrusted = true;
      let parent = typeof frame.parentFrame === "function" ? frame.parentFrame() : mainFrame;
      let depth = 0;
      while (parent && parent !== mainFrame) {
        depth += 1;
        if (depth > 16 || parent.isDetached?.()) {
          ancestorTrusted = false;
          break;
        }
        let parentOrigin: string | null = null;
        try {
          parentOrigin = parseCanonicalOrigin(parent.url());
        } catch {
          parentOrigin = null;
        }
        if (
          !parentOrigin ||
          !parentOrigin.startsWith("https://") ||
          (parentOrigin !== origin && !isTrustedAuthFrameOrigin(origin, parentOrigin))
        ) {
          ancestorTrusted = false;
          break;
        }
        parent = typeof parent.parentFrame === "function" ? parent.parentFrame() : mainFrame;
      }
      if (!ancestorTrusted) continue;
      filled = await fillFieldsInTarget(frame as unknown as { evaluate: Page["evaluate"] }, frameOrigin, binding, values);
      if (filled) break;
    }
  }
  if (!filled) throw new HansonError("FORBIDDEN", "No matching field to fill.");
}

export async function runTakeoverVault(
  home: string, profileId: string, request: TakeoverVaultRequest,
  authorize: () => Page,
  vaults?: ReadonlyArray<{ id: string; enabled: boolean }>,
): Promise<TakeoverVaultResult> {
  const page = authorize();
  const origin = parseCanonicalOrigin(page.url());
  const currentHost = new URL(origin).hostname.toLowerCase();
  const recheck = () => {
    if (authorize() !== page || !origin.startsWith("https://") || parseCanonicalOrigin(page.url()) !== origin ||
        (request.origin !== undefined && request.origin !== origin)) {
      throw new HansonError("FORBIDDEN", "Vault destination changed.");
    }
  };
  recheck();
  const key = request.action === "reveal_vault_secret" ? await importPreviewKey(request.publicKeyJwk) : null;
  recheck();

  const isSearch =
    (request.action === "list_vault_accounts" && request.query !== undefined) ||
    (request.action !== "list_vault_accounts" && request.scope === "search");

  if (request.action === "list_vault_accounts") {
    if (isSearch) {
      const allBindings = await getCachedSearchBindings(home, profileId, origin, vaults);
      recheck();
      const rawQuery = request.query ?? "";
      const candidates = allBindings.map(bindingToSearchCandidate);
      const limit = rawQuery.trim() === "" ? MAX_CATALOG_ITEMS : MAX_SEARCH_RESULTS;
      const ranked = rankVaultSearchItems(candidates, rawQuery, currentHost, limit);
      const truncated = rawQuery.trim() === "" && candidates.length > MAX_CATALOG_ITEMS;
      const accounts = [];
      // Probe TOTP / KeePassXC usernames only for compact result sets (skip slow per-item probes on bulk catalogs).
      const probeMetadata = ranked.length <= MAX_SEARCH_RESULTS;
      for (let start = 0; start < ranked.length; start += 4) {
        accounts.push(...await Promise.all(ranked.slice(start, start + 4).map(async ({ binding }) => {
          let username = binding.descriptor.username;
          if (probeMetadata && !username && binding.sources[0]) {
            username = await keepassSearchUsername(binding.sources[0], binding.secretKey).catch(() => null);
          }
          const hasTotp = probeMetadata
            ? await hasLoginTotp(binding.sources, binding.totpKey, binding.secretKey)
            : Boolean(binding.totpKey);
          return {
            id: binding.descriptor.account_handle,
            provider: binding.descriptor.vault,
            username,
            label: binding.descriptor.label,
            kind: binding.kind,
            ...(binding.searchHosts?.[0] ? { host: binding.searchHosts[0] } : {}),
            scope: "search" as const,
            hasTotp,
          };
        })));
        recheck();
      }
      return truncated ? { accounts, truncated: true } : { accounts };
    }

    // Default open: show exact-origin logins first, followed cleanly by valid same-site and IdP matches.
    const originBindings = await listResolvedVaultBindingsAsync(home, profileId, origin, "login", vaults, false);
    recheck();
    const accounts = [];
    for (let start = 0; start < originBindings.length; start += 4) {
      accounts.push(...await Promise.all(originBindings.slice(start, start + 4).map(async ({ descriptor, sources, totpKey, secretKey }) => ({
        id: descriptor.account_handle,
        provider: descriptor.vault,
        username: descriptor.username,
        label: descriptor.label,
        hasTotp: await hasLoginTotp(sources, totpKey, secretKey),
      }))));
      recheck();
    }
    if (accounts.length === 0) {
      const searchBindings = await getCachedSearchBindings(home, profileId, origin, vaults);
      recheck();
      const suggested = rankVaultSearchItems(
        searchBindings.map(bindingToSearchCandidate).filter((c) => isSmartSiteSuggestion(c, currentHost)),
        "",
        currentHost,
        8,
      );
      for (let start = 0; start < suggested.length; start += 4) {
        accounts.push(...await Promise.all(suggested.slice(start, start + 4).map(async ({ binding }) => ({
          id: binding.descriptor.account_handle,
          provider: binding.descriptor.vault,
          username: binding.descriptor.username,
          label: binding.descriptor.label,
          kind: binding.kind,
          ...(binding.searchHosts?.[0] ? { host: binding.searchHosts[0] } : {}),
          scope: "search" as const,
          hasTotp: await hasLoginTotp(binding.sources, binding.totpKey, binding.secretKey),
        }))));
        recheck();
      }
    }
    return { accounts };
  }

  const bindings = isSearch
    ? await getCachedSearchBindings(home, profileId, origin, vaults)
    : await listResolvedVaultBindingsAsync(home, profileId, origin, "login", vaults, false);
  recheck();

  const allowedIdpOrigins = isSearch ? [] : resolveIdpOriginsForOrigin(origin);
  const binding = isSearch
    ? bindings.find(b => b.descriptor.account_handle === request.accountId)
    : bindings.find(
        b =>
          b.descriptor.account_handle === request.accountId &&
          (b.origin === origin ||
            (b.descriptor.scope === "idp_bound" && allowedIdpOrigins.includes(b.origin))),
      );
  if (!binding) throw new HansonError("FORBIDDEN", "No matching vault item.");

  if (request.action === "autofill" && request.fillMode === "totp") {
    const code =
      binding.totpKey &&
      (await readTotpFromProviders(binding.sources, binding.totpKey, binding.secretKey));
    recheck();
    if (!code) throw new HansonError("FORBIDDEN", "2FA unavailable.");
    await fillFields(page, origin, binding, { code });
    return { ok: true };
  }

  if (binding.kind === "secret") {
    const raw = await readTakeoverSecret(binding.sources, binding.secretKey);
    recheck();
    if (!raw) throw new HansonError("FORBIDDEN", "Vault locked or secret unavailable.");
    if (key) {
      const bytes = new TextEncoder().encode(JSON.stringify({ password: raw }));
      try {
        const sealed = await new CompactEncrypt(bytes)
          .setProtectedHeader({ alg: "RSA-OAEP-256", enc: "A256GCM" }).encrypt(key);
        recheck();
        return { sealed };
      } finally {
        bytes.fill(0);
      }
    }
    await fillFields(page, origin, binding, { secret: raw });
    return { ok: true };
  }

  const raw = await readCredentialFromProviders(binding.sources, binding.secretKey);
  recheck();
  if (!raw) throw new HansonError("FORBIDDEN", "Vault locked or login unavailable.");
  const login = parseLoginSecretValue(raw, binding.username);
  // A malformed structured provider response must never become a password (it may contain seeds).
  if (login.password === raw && /^\s*\{\s*"/.test(raw)) {
    throw new HansonError("FORBIDDEN", "Invalid login entry.");
  }
  if (key) {
    const bytes = new TextEncoder().encode(JSON.stringify({ password: login.password }));
    try {
      const sealed = await new CompactEncrypt(bytes)
        .setProtectedHeader({ alg: "RSA-OAEP-256", enc: "A256GCM" }).encrypt(key);
      recheck();
      return { sealed };
    } finally {
      bytes.fill(0);
    }
  }
  if (request.action === "autofill" && request.fillMode === "secret") {
    await fillFields(page, origin, binding, { secret: login.password });
    return { ok: true };
  }
  await fillFields(page, origin, binding, login);
  return { ok: true };
}
