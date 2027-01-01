import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import {
  matchSafeSameSiteVaultOrigin,
  parseCanonicalOrigin,
  type VaultAccountDescriptor,
} from "../../contracts";
import {
  applyInfisicalScopeToSource,
  buildVaultSubprocessEnv,
  config,
  detectPresetForSource,
  isInfisicalProvider,
  SAFE_VAULT_KEY_NAME,
  resolveEnabledSourcesForEntry,
  type CredentialProvider,
  infisicalScopeSchema,
  type RuntimeCredentialProvider,
} from "./schemas-and-presets";
import { listScopedInfisicalApiKeys } from "./readers";
import { runInfisicalCliPassive } from "./passive-guard";
import {
  computeBindingFingerprint,
  computeStableHandle,
  GOOGLE_IDP_ORIGIN,
  listResolvedVaultBindings,
  listTakeoverConfiguredEntries,
  listVaultAccounts,
  resolveIdpOriginsForOrigin,
  resolveVaultBindingByHandle,
  type OriginBoundLookupOptions,
  type ResolvedVaultBinding,
} from "./bindings";


/**
 * List ONLY non-secret key names from a configured HansOnHub-scoped Infisical folder.
 * Secret values returned by the CLI are discarded immediately in-process and never leave the host.
 */
export async function listScopedInfisicalFolderKeys(
  source: Extract<CredentialProvider, { kind: "cli" }>,
  scope: z.infer<typeof infisicalScopeSchema>,
): Promise<string[]> {
  try {
    const args = [
      "secrets",
      "--output=json",
      "--silent",
      "--projectId",
      scope.projectId,
      "--env",
      scope.environment,
      "--path",
      scope.folder,
    ];
    // Passive listing: never starts an interactive Infisical login (see passive-guard.ts).
    const stdout = await runInfisicalCliPassive(source, args, { timeout: 6_000, maxBuffer: 262_144 });
    const parsed = JSON.parse(stdout) as unknown;
    const rows = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === "object" && Array.isArray((parsed as { secrets?: unknown }).secrets)
        ? ((parsed as { secrets: unknown[] }).secrets)
        : [];
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const key = (row as Record<string, unknown>).secretKey ?? (row as Record<string, unknown>).key;
      if (typeof key === "string" && SAFE_VAULT_KEY_NAME.test(key) && !seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
    return keys;
  } catch {
    return [];
  }
}

/**
 * Load non-secret vault-folder bindings for a configured HansOnHub Infisical folder.
 * Every returned binding forces 1-tap destination confirmation (`requiresConfirmation: true`).
 */
async function loadScopedVaultFolderBindings(
  home: string,
  originInput: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
): Promise<ResolvedVaultBinding[]> {
  let canonicalOrigin: string;
  try {
    canonicalOrigin = parseCanonicalOrigin(originInput);
  } catch {
    return [];
  }
  // Scoped vault-folder secrets are restricted strictly to HTTPS destinations.
  if (!canonicalOrigin.startsWith("https://")) return [];
  let data: z.infer<typeof config>;
  try {
    data = config.parse(JSON.parse(readFileSync(path.join(home, "credential-providers.json"), "utf8")));
  } catch {
    return [];
  }
  const disabledVaultIds = new Set(
    (vaultControls ?? []).filter((v) => v.enabled === false).map((v) => v.id.toLowerCase()),
  );
  if (disabledVaultIds.has("infisical")) return [];

  const infisicalEntry = Object.entries(data.providers).find(
    ([providerName, src]) =>
      !disabledVaultIds.has(providerName.toLowerCase()) &&
      (src.kind === "cli" || src.kind === "infisical-api") &&
      isInfisicalProvider(providerName, src),
  );
  if (!infisicalEntry || (infisicalEntry[1].kind !== "cli" && infisicalEntry[1].kind !== "infisical-api")) return [];

  const [providerName, rawSource] = infisicalEntry;
  const effectiveScope =
    data.infisicalScope ??
    (rawSource.kind === "infisical-api"
      ? {
          projectId: rawSource.projectId,
          environment: rawSource.environment,
          folder: rawSource.folder,
        }
      : null);
  if (!effectiveScope) return [];

  const scopedSource = applyInfisicalScopeToSource(rawSource, effectiveScope, {}, home);
  const keys =
    rawSource.kind === "infisical-api"
      ? await listScopedInfisicalApiKeys(home, rawSource, effectiveScope)
      : await listScopedInfisicalFolderKeys(rawSource, effectiveScope);
  return keys.map((secretKey) => {
    const handle = computeStableHandle("secret", providerName, effectiveScope.folder, [
      "vault_folder",
      secretKey,
      effectiveScope.projectId,
      effectiveScope.environment,
    ]);
    const fingerprint = computeBindingFingerprint([
      "vault_folder",
      canonicalOrigin,
      providerName,
      handle,
      secretKey,
      effectiveScope.projectId,
      effectiveScope.environment,
      effectiveScope.folder,
      JSON.stringify([scopedSource]),
    ]);
    const descriptor: VaultAccountDescriptor = {
      account_handle: handle,
      vault: providerName,
      label: `${secretKey} (${effectiveScope.folder})`,
      username: null,
      origin: canonicalOrigin,
      kind: "secret",
      scope: "vault_folder",
      requires_confirmation: true,
    };
    return {
      descriptor,
      fingerprint,
      requiresConfirmation: true,
      kind: "secret",
      origin: canonicalOrigin,
      username: null,
      secretKey,
      sources: [scopedSource],
    };
  });
}

/**
 * List all non-secret descriptors for `(profile, origin)`: origin-bound accounts/secrets,
 * trusted first-party IdP accounts (e.g. photos.google.com -> accounts.google.com), and
 * non-secret key names from a configured HansOnHub vault folder (with mandatory 1-tap confirmation).
 */
const customListDescriptorSchema = z
  .object({
    account_handle: z.string().min(1).max(128),
    label: z.string().min(1).max(120),
    username: z.string().max(160).nullable().optional(),
    origin: z.string().min(1).max(320),
    kind: z.enum(["login", "secret"]),
  })
  .strict();

/** Invoke optional custom CLI `listArgs` under a strict descriptor allowlist (rejects/strips all extra fields). */
async function listCustomCliDescriptors(
  home: string,
  originInput: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
): Promise<VaultAccountDescriptor[]> {
  let canonicalOrigin: string;
  try {
    canonicalOrigin = parseCanonicalOrigin(originInput);
  } catch {
    return [];
  }
  let data: z.infer<typeof config>;
  try {
    data = config.parse(JSON.parse(readFileSync(path.join(home, "credential-providers.json"), "utf8")));
  } catch {
    return [];
  }
  const disabledVaultIds = new Set(
    (vaultControls ?? []).filter((v) => v.enabled === false).map((v) => v.id.toLowerCase()),
  );
  const out: VaultAccountDescriptor[] = [];
  for (const [providerName, src] of Object.entries(data.providers)) {
    if (disabledVaultIds.has(providerName.toLowerCase())) continue;
    if (src.kind !== "cli" || !src.listArgs || src.listArgs.length === 0) continue;
    try {
      const args = src.listArgs.map((arg) => (arg === "$origin" ? canonicalOrigin : arg));
      const { stdout } = await promisify(execFile)(src.executable, args, {
        env: buildVaultSubprocessEnv(src),
        timeout: 4_000,
        windowsHide: true,
        maxBuffer: 131_072,
        shell: false,
      });
      const raw = JSON.parse(stdout) as unknown;
      if (!Array.isArray(raw)) continue;
      for (const item of raw.slice(0, 64)) {
        const parsed = customListDescriptorSchema.safeParse(item);
        if (!parsed.success) continue;
        let itemOrigin: string;
        try {
          itemOrigin = parseCanonicalOrigin(parsed.data.origin);
        } catch {
          continue;
        }
        if (itemOrigin !== canonicalOrigin) continue;
        out.push({
          account_handle: parsed.data.account_handle,
          vault: providerName,
          label: parsed.data.label,
          username: parsed.data.username ?? null,
          origin: itemOrigin,
          kind: parsed.data.kind,
        });
      }
    } catch {
      // Fail-closed: malformed or failing custom list() yields zero descriptors.
    }
  }
  return out;
}

const BITWARDEN_ITEM_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BITWARDEN_DISCOVERED_ITEMS = 64;

function sanitizeDescriptorText(raw: unknown, maxLen: number): string {
  if (typeof raw !== "string") return "";
  let out = "";
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    out += code <= 0x1f || code === 0x7f ? " " : raw[i]!;
  }
  return out.replace(/\s+/g, " ").trim().slice(0, maxLen);
}

const SCHEMELESS_BITWARDEN_HOST_RE = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?(?:\/[^\s]*)?$/i;

function parseBitwardenHttpsOrigin(rawUri: string): string | null {
  const trimmed = rawUri.trim();
  if (!trimmed || /[\s@]/.test(trimmed)) return null;
  let candidate = trimmed;
  if (!trimmed.includes("://")) {
    // Bitwarden items commonly store bare hostnames or host/path entries (e.g. "cloudflare.com").
    if (trimmed.includes(":") || !trimmed.includes(".") || !SCHEMELESS_BITWARDEN_HOST_RE.test(trimmed)) {
      return null;
    }
    candidate = `https://${trimmed}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "https:" || parsed.port !== "" || parsed.username || parsed.password) {
      return null;
    }
    return parseCanonicalOrigin(parsed.origin);
  } catch {
    return null;
  }
}

function matchBitwardenItemOrigin(
  item: Record<string, unknown>,
  targetOrigin: string,
): "exact" | "same_site" | null {
  const login = item.login;
  if (!login || typeof login !== "object") return null;
  const uris = (login as Record<string, unknown>).uris;
  if (!Array.isArray(uris)) return null;
  let bestMatch: "exact" | "same_site" | null = null;
  for (const entry of uris) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    // Respect Bitwarden URI match detection "Never" (5).
    if (rec.match === 5) continue;
    if (typeof rec.uri !== "string" || rec.uri.length === 0) continue;
    const entryOrigin = parseBitwardenHttpsOrigin(rec.uri);
    if (!entryOrigin) continue;
    if (entryOrigin === targetOrigin) return "exact";
    // Bitwarden default URI match mode is Base Domain (0 / null / undefined).
    // Explicit Host (1), Starts With (2), Exact (3), and Regex (4) remain strict exact-origin only.
    const isBaseDomainMode = rec.match === undefined || rec.match === null || rec.match === 0;
    if (isBaseDomainMode && matchSafeSameSiteVaultOrigin(entryOrigin, targetOrigin) === "same_site") {
      bestMatch = "same_site";
    }
  }
  return bestMatch;
}

export type BitwardenListRunner = (
  source: Extract<RuntimeCredentialProvider, { kind: "cli" }>,
  args: readonly string[],
) => Promise<string>;

const defaultBitwardenListRunner: BitwardenListRunner = async (source, args) => {
  const { stdout } = await promisify(execFile)(source.executable, [...args], {
    env: buildVaultSubprocessEnv(source),
    timeout: 6_000,
    windowsHide: true,
    maxBuffer: 1_048_576,
    shell: false,
  });
  return stdout;
};

/**
 * Discover non-secret Bitwarden login descriptors for exact canonical HTTPS origin equality
 * (plus trusted first-party IdP origins when configured). Uses Bitwarden item UUIDs as
 * `secretKey`/`totpKey` so spaces and duplicate item names work unambiguously.
 * Password, TOTP seed, notes, and custom fields are discarded immediately in-process.
 */
export async function listBitwardenLoginBindings(
  home: string,
  originInput: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
  runBw: BitwardenListRunner = defaultBitwardenListRunner,
  exactOnly = false,
  observedIdpOrigins?: readonly string[],
): Promise<ResolvedVaultBinding[]> {
  let canonicalOrigin: string;
  try {
    canonicalOrigin = parseCanonicalOrigin(originInput);
  } catch {
    return [];
  }
  if (!canonicalOrigin.startsWith("https://")) return [];

  let data: z.infer<typeof config>;
  try {
    data = config.parse(JSON.parse(readFileSync(path.join(home, "credential-providers.json"), "utf8")));
  } catch {
    return [];
  }

  const disabledVaultIds = new Set(
    (vaultControls ?? []).filter((v) => v.enabled === false).map((v) => v.id.toLowerCase()),
  );
  if (disabledVaultIds.has("bitwarden")) return [];

  const bwEntries = Object.entries(data.providers).filter(
    ([providerName, src]) =>
      !disabledVaultIds.has(providerName.toLowerCase()) &&
      src.kind === "cli" &&
      detectPresetForSource(src) === "bitwarden",
  );
  if (bwEntries.length === 0) return [];

  const queryOrigins = exactOnly
    ? [canonicalOrigin]
    : [canonicalOrigin, ...resolveIdpOriginsForOrigin(canonicalOrigin, observedIdpOrigins)];
  const results: ResolvedVaultBinding[] = [];
  const exactBindings: ResolvedVaultBinding[] = [];
  const sameSiteBindings: ResolvedVaultBinding[] = [];
  const idpBindings: ResolvedVaultBinding[] = [];
  const seenItemKeys = new Set<string>();

  for (const [providerName, rawSource] of bwEntries) {
    if (rawSource.kind !== "cli") continue;
    const effectiveSource: Extract<RuntimeCredentialProvider, { kind: "cli" }> = {
      ...rawSource,
      _homeDir: home,
    };

    const settled = await Promise.all(
      queryOrigins.map(async (queryOrigin) => {
        try {
          const stdout = await runBw(effectiveSource, [
            "list",
            "items",
            "--url",
            queryOrigin,
            "--nointeraction",
          ]);
          const parsed = JSON.parse(stdout) as unknown;
          return { queryOrigin, rows: Array.isArray(parsed) ? parsed.slice(0, MAX_BITWARDEN_DISCOVERED_ITEMS) : [] };
        } catch {
          // Fail-closed: locked/missing/malformed Bitwarden output yields zero descriptors.
          return { queryOrigin, rows: [] as unknown[] };
        }
      }),
    );

    for (const { queryOrigin, rows } of settled) {
      const isIdpMatch = queryOrigin !== canonicalOrigin;
      for (const row of rows) {
        if (!row || typeof row !== "object" || Array.isArray(row)) continue;
        const item = row as Record<string, unknown>;
        // Login items only (Bitwarden type 1), excluding trashed items.
        if (item.type !== 1 || item.deletedDate) continue;
        const itemId = typeof item.id === "string" ? item.id.trim() : "";
        if (!BITWARDEN_ITEM_UUID_PATTERN.test(itemId)) continue;
        const matchTier = matchBitwardenItemOrigin(item, queryOrigin);
        if (!matchTier || (exactOnly && matchTier !== "exact")) continue;

        const loginObj = item.login as Record<string, unknown>;
        const username = sanitizeDescriptorText(loginObj.username, 160);
        if (!username) continue;
        const hasPassword = typeof loginObj.password === "string" && loginObj.password.length > 0;
        if (!hasPassword) continue;
        // Retain only boolean presence of TOTP; never retain or emit the seed.
        const hasTotp = typeof loginObj.totp === "string" && loginObj.totp.trim().length > 0;
        const safeName = sanitizeDescriptorText(item.name, 72);

        const itemKey = `${providerName}\0${itemId}`;
        if (seenItemKeys.has(itemKey)) continue;
        seenItemKeys.add(itemKey);

        const handle = computeStableHandle("login", providerName, queryOrigin, [
          "bitwarden",
          itemId,
          username,
        ]);
        const fingerprint = computeBindingFingerprint([
          "bitwarden_discovery",
          queryOrigin,
          providerName,
          handle,
          username,
          itemId,
          hasTotp ? "totp" : "",
          JSON.stringify([effectiveSource]),
        ]);
        const rawLabel = safeName ? `${safeName} (${username}, ${providerName})` : `${username} (${providerName})`;
        const descriptor: VaultAccountDescriptor = {
          account_handle: handle,
          vault: providerName,
          label: rawLabel.slice(0, 120),
          username,
          origin: queryOrigin,
          kind: "login",
          ...(isIdpMatch ? { scope: "idp_bound" as const } : {}),
        };
        const resolvedBinding: ResolvedVaultBinding = {
          descriptor,
          fingerprint,
          kind: "login",
          origin: queryOrigin,
          username,
          secretKey: itemId,
          ...(hasTotp ? { totpKey: itemId } : {}),
          sources: [effectiveSource],
        };
        if (isIdpMatch) {
          idpBindings.push(resolvedBinding);
        } else if (matchTier === "exact") {
          exactBindings.push(resolvedBinding);
        } else {
          sameSiteBindings.push(resolvedBinding);
        }
      }
    }
  }

  // Rank exact-origin matches first, then safe same-site base-domain matches, then IdP matches.
  results.push(...exactBindings, ...sameSiteBindings, ...idpBindings);
  return results;
}

function searchHosts(entries: unknown, field: "uri" | "href"): string[] {
  const hosts = new Set<string>();
  if (Array.isArray(entries)) {
    for (const entry of entries) {
      const raw = entry?.[field];
      const origin = typeof raw === "string" && parseBitwardenHttpsOrigin(raw);
      if (origin) hosts.add(new URL(origin).hostname);
    }
  }
  return [...hosts];
}

/**
 * Discover non-domain-bound Bitwarden items (Type 1 Logins regardless of URI + Type 2 Secure Notes)
 * as `scope: "vault_folder"` descriptors so users can select any Bitwarden item by name even when
 * its URI does not match or is absent. Secret values (passwords, TOTP seeds, notes, custom fields)
 * are discarded immediately in-process.
 */
export async function listBitwardenUnboundBindings(
  home: string,
  originInput: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
  runBw: BitwardenListRunner = defaultBitwardenListRunner,
  query?: string,
  options?: { includeUriLogins?: boolean; takeoverSearch?: boolean },
): Promise<ResolvedVaultBinding[]> {
  let canonicalOrigin: string;
  try {
    canonicalOrigin = parseCanonicalOrigin(originInput);
  } catch {
    return [];
  }
  if (!canonicalOrigin.startsWith("https://")) return [];

  let data: z.infer<typeof config>;
  try {
    data = config.parse(JSON.parse(readFileSync(path.join(home, "credential-providers.json"), "utf8")));
  } catch {
    return [];
  }

  const disabledVaultIds = new Set(
    (vaultControls ?? []).filter((v) => v.enabled === false).map((v) => v.id.toLowerCase()),
  );
  if (disabledVaultIds.has("bitwarden")) return [];

  const bwEntries = Object.entries(data.providers).filter(
    ([providerName, src]) =>
      !disabledVaultIds.has(providerName.toLowerCase()) &&
      src.kind === "cli" &&
      detectPresetForSource(src) === "bitwarden",
  );
  if (bwEntries.length === 0) return [];

  const searchTerm = query?.trim().slice(0, 120) || "";
  const results: ResolvedVaultBinding[] = [];
  const seenItemKeys = new Set<string>();
  const maxItems = options?.includeUriLogins ? 512 : searchTerm ? MAX_BITWARDEN_DISCOVERED_ITEMS : 32;

  for (const [providerName, rawSource] of bwEntries) {
    if (rawSource.kind !== "cli") continue;
    const effectiveSource: Extract<RuntimeCredentialProvider, { kind: "cli" }> = {
      ...rawSource,
      _homeDir: home,
    };
    let rows: unknown[] = [];
    try {
      const bwArgs = searchTerm
        ? ["list", "items", "--search", searchTerm, "--nointeraction"]
        : ["list", "items", "--nointeraction"];
      const stdout = await runBw(effectiveSource, bwArgs);
      const parsed = JSON.parse(stdout) as unknown;
      if (Array.isArray(parsed)) rows = parsed;
    } catch {
      continue;
    }

    for (const row of rows) {
      if (!options?.takeoverSearch && results.length >= maxItems) break;
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const item = row as Record<string, unknown>;
      if (item.deletedDate) continue;
      const itemId = typeof item.id === "string" ? item.id.trim() : "";
      if (!BITWARDEN_ITEM_UUID_PATTERN.test(itemId)) continue;
      const itemKey = `${providerName}\0${itemId}`;
      if (seenItemKeys.has(itemKey)) continue;

      const safeName = sanitizeDescriptorText(item.name, 72);

      if (item.type === 1 && item.login && typeof item.login === "object") {
        const loginObj = item.login as Record<string, unknown>;
        const uris = Array.isArray(loginObj.uris) ? loginObj.uris : [];
        const hasUri = uris.some(
          (u) => u && typeof u === "object" && typeof (u as Record<string, unknown>).uri === "string" && ((u as Record<string, unknown>).uri as string).trim().length > 0,
        );
        const hasPassword = typeof loginObj.password === "string" && loginObj.password.length > 0;
        const username = sanitizeDescriptorText(loginObj.username, 160) || null;
        const hasTotp = typeof loginObj.totp === "string" && loginObj.totp.trim().length > 0;
        // Wipe secret fields immediately in-process.
        loginObj.password = "";
        loginObj.totp = "";
        if (!hasPassword) continue;
        // Without an explicit search query (or handle resolution), only surface truly URI-less logins
        // so default listings stay lean and never dump unrelated domain-bound a..c logins.
        if (!searchTerm && !options?.includeUriLogins && hasUri) continue;
        seenItemKeys.add(itemKey);

        const handle = computeStableHandle("login", providerName, "vault_folder", [
          "bitwarden_unbound",
          itemId,
          username ?? "",
        ]);
        const fingerprint = computeBindingFingerprint([
          "bitwarden_unbound",
          canonicalOrigin,
          providerName,
          handle,
          username ?? "",
          itemId,
          hasTotp ? "totp" : "",
          JSON.stringify([effectiveSource]),
        ]);
        const label = safeName
          ? username
            ? `${safeName} (${username}, ${providerName})`
            : `${safeName} (${providerName})`
          : `${username ?? "Login"} (${providerName})`;
        results.push({
          descriptor: {
            account_handle: handle,
            vault: providerName,
            label: options?.takeoverSearch ? safeName || username || "Login" : label.slice(0, 120),
            username,
            origin: canonicalOrigin,
            kind: "login",
            scope: "vault_folder",
          },
          ...(options?.takeoverSearch ? { searchHosts: searchHosts(uris, "uri") } : {}),
          fingerprint,
          kind: "login",
          origin: canonicalOrigin,
          username,
          secretKey: itemId,
          ...(hasTotp ? { totpKey: itemId } : {}),
          sources: [effectiveSource],
        });
      } else if (item.type === 2) {
        const hasNotes = typeof item.notes === "string" && item.notes.trim().length > 0;
        item.notes = "";
        if (!hasNotes) continue;
        seenItemKeys.add(itemKey);

        const notesSource: Extract<RuntimeCredentialProvider, { kind: "cli" }> = {
          ...effectiveSource,
          args: ["get", "notes", "$key", "--nointeraction"],
        };
        const handle = computeStableHandle("secret", providerName, "vault_folder", [
          "bitwarden_note",
          itemId,
        ]);
        const fingerprint = computeBindingFingerprint([
          "bitwarden_note",
          canonicalOrigin,
          providerName,
          handle,
          itemId,
          JSON.stringify([notesSource]),
        ]);
        const label = safeName ? `${safeName} (Secure Note, ${providerName})` : `Secure Note (${providerName})`;
        results.push({
          descriptor: {
            account_handle: handle,
            vault: providerName,
            label: options?.takeoverSearch ? safeName || "Secure Note" : label.slice(0, 120),
            username: null,
            origin: canonicalOrigin,
            kind: "secret",
            scope: "vault_folder",
          },
          fingerprint,
          kind: "secret",
          origin: canonicalOrigin,
          username: null,
          secretKey: itemId,
          sources: [notesSource],
        });
      }
    }
  }

  return results;
}

const ONEPASSWORD_ITEM_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function matchOnePasswordItemOrigin(
  item: Record<string, unknown>,
  targetOrigin: string,
): "exact" | "same_site" | null {
  const urls = item.urls;
  if (!Array.isArray(urls)) return null;
  let best: "exact" | "same_site" | null = null;
  for (const entry of urls) {
    if (!entry || typeof entry !== "object") continue;
    const href = (entry as Record<string, unknown>).href;
    if (typeof href !== "string" || !href.trim()) continue;
    const entryOrigin = parseBitwardenHttpsOrigin(href);
    if (!entryOrigin) continue;
    if (entryOrigin === targetOrigin) return "exact";
    if (matchSafeSameSiteVaultOrigin(entryOrigin, targetOrigin) === "same_site") {
      best = "same_site";
    }
  }
  return best;
}

/**
 * Discover non-secret 1Password items via `op item list --format=json` (which never emits secret values).
 * Splits results cleanly into:
 * - `boundLogins`: LOGIN items whose URLs match `origin` or trusted first-party IdP origins.
 * - `unboundItems`: LOGIN items without a matching URL plus PASSWORD / API_CREDENTIAL / SECURE_NOTE items
 *   tagged `scope: "vault_folder"` so users can pick any item by name regardless of domain.
 */
export async function listOnePasswordBindings(
  home: string,
  originInput: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
  runOp: BitwardenListRunner = defaultBitwardenListRunner,
  exactOnly = false,
  takeoverSearch = false,
  observedIdpOrigins?: readonly string[],
): Promise<{ boundLogins: ResolvedVaultBinding[]; unboundItems: ResolvedVaultBinding[] }> {
  let canonicalOrigin: string;
  try {
    canonicalOrigin = parseCanonicalOrigin(originInput);
  } catch {
    return { boundLogins: [], unboundItems: [] };
  }
  if (!canonicalOrigin.startsWith("https://")) return { boundLogins: [], unboundItems: [] };

  let data: z.infer<typeof config>;
  try {
    data = config.parse(JSON.parse(readFileSync(path.join(home, "credential-providers.json"), "utf8")));
  } catch {
    return { boundLogins: [], unboundItems: [] };
  }

  const disabledVaultIds = new Set(
    (vaultControls ?? []).filter((v) => v.enabled === false).map((v) => v.id.toLowerCase()),
  );
  if (disabledVaultIds.has("1password")) return { boundLogins: [], unboundItems: [] };

  const opEntries = Object.entries(data.providers).filter(
    ([providerName, src]) =>
      !disabledVaultIds.has(providerName.toLowerCase()) &&
      src.kind === "cli" &&
      detectPresetForSource(src) === "1password",
  );
  if (opEntries.length === 0) return { boundLogins: [], unboundItems: [] };

  const queryOrigins = exactOnly
    ? [canonicalOrigin]
    : [canonicalOrigin, ...resolveIdpOriginsForOrigin(canonicalOrigin, observedIdpOrigins)];
  const boundExact: ResolvedVaultBinding[] = [];
  const boundSameSite: ResolvedVaultBinding[] = [];
  const boundIdp: ResolvedVaultBinding[] = [];
  const unboundItems: ResolvedVaultBinding[] = [];
  const seenItemKeys = new Set<string>();

  for (const [providerName, rawSource] of opEntries) {
    if (rawSource.kind !== "cli") continue;
    const itemJsonSource: Extract<RuntimeCredentialProvider, { kind: "cli" }> = {
      ...rawSource,
      args: ["item", "get", "$key", "--format=json"],
      valuePath: [],
    };
    let rows: unknown[] = [];
    try {
      const stdout = await runOp(rawSource, ["item", "list", "--format=json"]);
      const parsed = JSON.parse(stdout) as unknown;
      if (Array.isArray(parsed)) rows = takeoverSearch ? parsed : parsed.slice(0, MAX_BITWARDEN_DISCOVERED_ITEMS);
    } catch {
      continue;
    }

    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) continue;
      const item = row as Record<string, unknown>;
      const itemId = typeof item.id === "string" ? item.id.trim() : "";
      if (!ONEPASSWORD_ITEM_ID_PATTERN.test(itemId) || itemId.startsWith("-")) continue;
      const category = typeof item.category === "string" ? item.category.toUpperCase() : "";
      if (
        category !== "LOGIN" &&
        category !== "PASSWORD" &&
        category !== "API_CREDENTIAL" &&
        category !== "SECURE_NOTE"
      ) {
        continue;
      }

      const itemKey = `${providerName}\0${itemId}`;
      if (seenItemKeys.has(itemKey)) continue;
      seenItemKeys.add(itemKey);

      const safeTitle = sanitizeDescriptorText(item.title, 72) || "1Password item";
      const additionalInfo = sanitizeDescriptorText(item.additional_information, 120);
      const inferredUsername =
        category === "LOGIN" && additionalInfo && additionalInfo !== "—" ? additionalInfo : null;

      let matchedOrigin: string | null = null;
      let matchTier: "exact" | "same_site" | null = null;
      if (!takeoverSearch && category === "LOGIN") {
        for (const qOrigin of queryOrigins) {
          const tier = matchOnePasswordItemOrigin(item, qOrigin);
          if (tier === "exact") {
            matchedOrigin = qOrigin;
            matchTier = "exact";
            break;
          }
          if (!exactOnly && tier === "same_site" && !matchedOrigin) {
            matchedOrigin = qOrigin;
            matchTier = "same_site";
          }
        }
      }

      if (category === "LOGIN" && matchedOrigin && matchTier) {
        const isIdpMatch = matchedOrigin !== canonicalOrigin;
        const handle = computeStableHandle("login", providerName, matchedOrigin, ["1password", itemId]);
        const fingerprint = computeBindingFingerprint([
          "1password_discovery",
          matchedOrigin,
          providerName,
          handle,
          itemId,
          JSON.stringify([itemJsonSource]),
        ]);
        const label = inferredUsername
          ? `${safeTitle} (${inferredUsername}, ${providerName})`
          : `${safeTitle} (${providerName})`;
        const binding: ResolvedVaultBinding = {
          descriptor: {
            account_handle: handle,
            vault: providerName,
            label: label.slice(0, 120),
            username: inferredUsername,
            origin: matchedOrigin,
            kind: "login",
            ...(isIdpMatch ? { scope: "idp_bound" as const } : {}),
          },
          fingerprint,
          kind: "login",
          origin: matchedOrigin,
          username: inferredUsername,
          secretKey: itemId,
          totpKey: itemId,
          sources: [itemJsonSource],
        };
        if (isIdpMatch) boundIdp.push(binding);
        else if (matchTier === "exact") boundExact.push(binding);
        else boundSameSite.push(binding);
      } else if (!exactOnly) {
        const itemKind: "login" | "secret" = category === "LOGIN" ? "login" : "secret";
        const handle = computeStableHandle(itemKind, providerName, "vault_folder", [
          "1password_unbound",
          itemId,
        ]);
        const fingerprint = computeBindingFingerprint([
          "1password_unbound",
          canonicalOrigin,
          providerName,
          handle,
          itemId,
          JSON.stringify([itemJsonSource]),
        ]);
        const catSuffix =
          category === "API_CREDENTIAL"
            ? "API Credential"
            : category === "SECURE_NOTE"
              ? "Secure Note"
              : category === "PASSWORD"
                ? "Password"
                : inferredUsername ?? "Login";
        const label = `${safeTitle} (${catSuffix}, ${providerName})`;
        unboundItems.push({
          descriptor: {
            account_handle: handle,
            vault: providerName,
            label: takeoverSearch ? safeTitle : label.slice(0, 120),
            username: inferredUsername,
            origin: canonicalOrigin,
            kind: itemKind,
            scope: "vault_folder",
          },
          ...(takeoverSearch ? { searchHosts: searchHosts(item.urls, "href") } : {}),
          fingerprint,
          kind: itemKind,
          origin: canonicalOrigin,
          username: inferredUsername,
          secretKey: itemId,
          ...(category === "LOGIN" ? { totpKey: itemId } : {}),
          sources: [itemJsonSource],
        });
      }
    }
  }

  return {
    boundLogins: [...boundExact, ...boundSameSite, ...boundIdp],
    unboundItems,
  };
}

const listForTakeover: BitwardenListRunner = async (source, args) => {
  const { stdout } = await promisify(execFile)(source.executable, [...args], {
    env: buildVaultSubprocessEnv(source), timeout: 6_000, maxBuffer: 16 * 1024 * 1024,
    shell: false, windowsHide: true,
  });
  return stdout;
};

// Unlike agent listArgs, an operator's picker can also consume unbound descriptors.
// The bridge's handle is its literal read key. It is never sent to the Portal.
const takeoverCliDescriptor = customListDescriptorSchema.extend({
  account_handle: z.string().min(1).max(128).regex(/^[^-\s\0][^\r\n\0]*$/),
  origin: customListDescriptorSchema.shape.origin.nullish(),
});

async function listTakeoverProvider(
  providerName: string, source: RuntimeCredentialProvider, home: string, origin: string,
): Promise<ResolvedVaultBinding[]> {
  const entry = (key: string, label: string, kind: "login" | "secret" = "secret",
    username: string | null = null, hosts: string[] = []): ResolvedVaultBinding => ({
    descriptor: {
      account_handle: computeStableHandle(kind, providerName, "takeover", [key]),
      vault: providerName, label: sanitizeDescriptorText(label, 120), username, origin, kind,
    },
    searchHosts: hosts, kind, username, origin, secretKey: key, sources: [source],
  });
  if (source.kind === "infisical-api") {
    const keys = await listScopedInfisicalApiKeys(home, source);
    return keys.map(key => entry(key, key));
  }
  if (source.kind !== "cli") return [];
  if (isInfisicalProvider(providerName, source)) {
    const flag = (name: string) => {
      const index = source.args.indexOf(name);
      return index < 0 ? source.args.find(arg => arg.startsWith(name + "="))?.slice(name.length + 1)
        : source.args[index + 1];
    };
    const scope = infisicalScopeSchema.safeParse({
      projectId: flag("--projectId"), environment: flag("--env"), folder: flag("--path"),
    });
    if (!scope.success) return [];
    const keys = await listScopedInfisicalFolderKeys(source, scope.data);
    return keys.filter(key => !key.startsWith("-")).map(key => entry(key, key));
  }
  if (source.listArgs?.length) {
    if (!source.args.includes("$key")) return [];
    const args = source.listArgs.map(arg => arg === "$origin" ? origin : arg);
    const rows: unknown = JSON.parse(await listForTakeover(source, args));
    if (!Array.isArray(rows)) return [];
    const items: ResolvedVaultBinding[] = [];
    for (const row of rows) {
      const parsed = takeoverCliDescriptor.safeParse(row);
      if (!parsed.success) continue;
      const { account_handle, label, kind, username, origin: boundOrigin } = parsed.data;
      const hosts = boundOrigin ? searchHosts([{ href: boundOrigin }], "href") : [];
      if (boundOrigin && !hosts.length) continue;
      items.push(entry(account_handle, label, kind,
        kind === "login" ? sanitizeDescriptorText(username, 160) || null : null, hosts));
    }
    return items;
  }
  if (detectPresetForSource(source) === "keepassxc") {
    const db = source.args.find(arg => /\.kdbx$/i.test(arg));
    if (!db || !source.args.includes("$key")) return [];
    const keyIndex = source.args.findIndex(arg => arg === "-k" || arg === "--key-file");
    const unlock = keyIndex < 0 ? [] : source.args.slice(keyIndex, keyIndex + 2);
    if (source.args.includes("--no-password")) unlock.push("--no-password");
    const paths = await listForTakeover(source, ["ls", "-R", "-f", "--quiet", ...unlock, db]);
    return paths.split(/\r?\n/).filter(key => key && !key.endsWith("/") && !key.startsWith("-") &&
      !key.includes("\0") && key.length <= 512 && key !== "[empty]")
      .map(key => entry(key, key));
  }
  return [];
}

/** Operator only. Never feed these candidates into sign_in or insert_secret. */
export async function listTakeoverSearchBindings(
  home: string, profile: string, origin: string, controls?: ReadonlyArray<{ id: string; enabled: boolean }>,
): Promise<ResolvedVaultBinding[]> {
  if (!origin.startsWith("https://") || process.env.DEBUG || process.env.PWDEBUG) return [];
  let data: z.infer<typeof config>;
  try {
    data = config.parse(JSON.parse(readFileSync(path.join(home, "credential-providers.json"), "utf8")));
  } catch { return []; }
  const disabled = new Set(controls?.filter(v => !v.enabled).map(v => v.id.toLowerCase()));
  const effectiveControls = [...(controls ?? [])];
  if (disabled.has("infisical")) {
    for (const [id, source] of Object.entries(data.providers)) {
      if (isInfisicalProvider(id, source)) effectiveControls.push({ id, enabled: false });
    }
  }
  const configured = listTakeoverConfiguredEntries(home, profile, effectiveControls);
  for (const item of configured) item.searchHosts = [new URL(item.origin).hostname];
  const [bw, op, others] = await Promise.all([
    listBitwardenUnboundBindings(home, origin, effectiveControls, listForTakeover, undefined,
      { includeUriLogins: true, takeoverSearch: true }),
    listOnePasswordBindings(home, origin, effectiveControls, listForTakeover, false, true),
    Promise.all(Object.keys(data.providers).map(async id => {
      const { sources } = resolveEnabledSourcesForEntry(data, [id], effectiveControls, {}, home);
      if (!sources[0]) return [];
      return listTakeoverProvider(id, sources[0], home, origin).catch(() => []);
    })),
  ]);
  return [...configured, ...bw, ...op.unboundItems, ...others.flat()];
}

export interface ListResolvedVaultBindingsOptions extends OriginBoundLookupOptions {
  /** Surface user-identified unbound Bitwarden and 1Password login items (`scope: "vault_folder"`). */
  includeUnbound?: boolean;
  /** Optional search term forwarded to unbound Bitwarden discovery. */
  query?: string;
}

export async function listResolvedVaultBindingsAsync(
  home: string,
  profile: string,
  origin: string,
  kind: "login" | "secret",
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
  exactOnly = false,
  options?: ListResolvedVaultBindingsOptions,
): Promise<ResolvedVaultBinding[]> {
  const boundOptions: OriginBoundLookupOptions | undefined = exactOnly
    ? undefined
    : {
        ...(options?.includeSameSite ? { includeSameSite: true } : {}),
        ...(options?.observedIdpOrigins?.length ? { observedIdpOrigins: options.observedIdpOrigins } : {}),
      };
  const direct = listResolvedVaultBindings(home, profile, origin, kind, vaultControls, boundOptions)
    .filter(item => !exactOnly || (item.origin === origin && !item.descriptor.scope));
  if (kind === "secret") return direct;
  const observedIdpOrigins = exactOnly ? undefined : options?.observedIdpOrigins;
  const includeUnbound = !exactOnly && Boolean(options?.includeUnbound);
  const [bwDiscovered, opDiscovered, bwUnbound] = await Promise.all([
    listBitwardenLoginBindings(home, origin, vaultControls, undefined, exactOnly, observedIdpOrigins),
    listOnePasswordBindings(home, origin, vaultControls, undefined, exactOnly, false, observedIdpOrigins),
    includeUnbound
      ? listBitwardenUnboundBindings(home, origin, vaultControls, defaultBitwardenListRunner, options?.query)
      : Promise.resolve([]),
  ]);
  const discovered = [...bwDiscovered, ...opDiscovered.boundLogins];
  const matchedBwItemIds = new Set(bwDiscovered.map((item) => item.secretKey));
  // The picker keeps distinct provider accounts even if they share an email.
  const loginKey = (item: ResolvedVaultBinding) =>
    `${item.origin}\0${(item.username ?? "").toLowerCase()}\0${exactOnly ? item.descriptor.vault : ""}`;
  const explicitKeys = new Set(direct.map(loginKey));
  const seenHandles = new Set(direct.map((item) => item.descriptor.account_handle));
  const extraExact: ResolvedVaultBinding[] = [];
  const extraSameSiteOrIdp: ResolvedVaultBinding[] = [];
  for (const item of discovered) {
    const key = loginKey(item);
    if ((item.username && explicitKeys.has(key)) || seenHandles.has(item.descriptor.account_handle)) continue;
    seenHandles.add(item.descriptor.account_handle);
    if (item.origin === origin && item.descriptor.scope !== "idp_bound") {
      extraExact.push(item);
    } else {
      extraSameSiteOrIdp.push(item);
    }
  }
  const extraUnbound: ResolvedVaultBinding[] = [];
  if (includeUnbound) {
    // KeePassXC stays operator-only in listTakeoverSearchBindings; Infisical vault_folder keeps its
    // mandatory confirmation flow via listVaultAccountsAsync / resolveVaultBindingByHandleAsync.
    for (const item of [
      ...bwUnbound.filter((b) => b.kind === "login" && !matchedBwItemIds.has(b.secretKey)),
      ...opDiscovered.unboundItems.filter((b) => b.kind === "login"),
    ]) {
      if (seenHandles.has(item.descriptor.account_handle)) continue;
      seenHandles.add(item.descriptor.account_handle);
      extraUnbound.push(item);
    }
  }
  const directExact = direct.filter((item) => item.origin === origin && !item.sourceOrigin && item.descriptor.scope !== "idp_bound");
  const directCross = direct.filter((item) => item.origin !== origin || Boolean(item.sourceOrigin) || item.descriptor.scope === "idp_bound");
  return [...directExact, ...extraExact, ...directCross, ...extraSameSiteOrIdp, ...extraUnbound];
}

const inFlightVaultAccountLookups = new Map<string, Promise<VaultAccountDescriptor[]>>();

export async function listVaultAccountsAsync(
  home: string,
  profile: string,
  origin: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
  query?: string,
): Promise<VaultAccountDescriptor[]> {
  const controlsKey = vaultControls
    ? [...vaultControls]
        .map((entry) => `${entry.id.toLowerCase()}=${entry.enabled ? "1" : "0"}`)
        .sort()
        .join(",")
    : "";
  const dedupeKey = `${home}\0${profile.toLowerCase()}\0${origin}\0${query ?? ""}\0${controlsKey}`;
  const existing = inFlightVaultAccountLookups.get(dedupeKey);
  if (existing) {
    return existing.then((items) => items.map((item) => ({ ...item })));
  }
  const task = (async (): Promise<VaultAccountDescriptor[]> => {
    const bound = listVaultAccounts(home, profile, origin, vaultControls);
    const [bwLogins, bwUnbound, opResult, folderBindings, customListed] = await Promise.all([
      listBitwardenLoginBindings(home, origin, vaultControls),
      listBitwardenUnboundBindings(home, origin, vaultControls, defaultBitwardenListRunner, query),
      listOnePasswordBindings(home, origin, vaultControls),
      loadScopedVaultFolderBindings(home, origin, vaultControls),
      listCustomCliDescriptors(home, origin, vaultControls),
    ]);
    const explicitLoginKeys = new Set(
      bound
        .filter((item) => item.kind === "login")
        .map((item) => `${item.origin}\0${(item.username ?? "").toLowerCase()}`),
    );
    const matchedBwItemIds = new Set(bwLogins.map((b) => b.secretKey));
    const seenHandles = new Set(bound.map((item) => item.account_handle));
    const extra: VaultAccountDescriptor[] = [];

    for (const item of [...bwLogins, ...opResult.boundLogins].map((b) => b.descriptor)) {
      const loginKey = `${item.origin}\0${(item.username ?? "").toLowerCase()}`;
      if ((item.username && explicitLoginKeys.has(loginKey)) || seenHandles.has(item.account_handle)) continue;
      seenHandles.add(item.account_handle);
      extra.push(item);
    }

    const dedupedBwUnbound = bwUnbound
      .filter((b) => !matchedBwItemIds.has(b.secretKey))
      .map((b) => b.descriptor);

    for (const item of [
      ...folderBindings.map((b) => b.descriptor),
      ...dedupedBwUnbound,
      ...opResult.unboundItems.map((b) => b.descriptor),
      ...customListed,
    ]) {
      if (!seenHandles.has(item.account_handle)) {
        seenHandles.add(item.account_handle);
        extra.push(item);
      }
    }
    return [...bound, ...extra];
  })();
  inFlightVaultAccountLookups.set(dedupeKey, task);
  try {
    const items = await task;
    return items.map((item) => ({ ...item }));
  } finally {
    if (inFlightVaultAccountLookups.get(dedupeKey) === task) {
      inFlightVaultAccountLookups.delete(dedupeKey);
    }
  }
}

/**
 * Resolve a vault handle from origin-bound, IdP-bound, discovered Bitwarden/1Password logins,
 * or non-domain-bound `vault_folder` items (Infisical keys, Bitwarden logins/notes, 1Password items).
 */
export async function resolveVaultBindingByHandleAsync(
  home: string,
  profile: string,
  origin: string,
  handle: string,
  kind: "login" | "secret",
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
  options?: OriginBoundLookupOptions,
): Promise<ResolvedVaultBinding | null> {
  const direct = resolveVaultBindingByHandle(home, profile, origin, handle, kind, vaultControls, options);
  if (direct) return direct;

  const observedIdpOrigins = options?.observedIdpOrigins;
  const [bwLogins, bwUnbound, opResult, folderBindings] = await Promise.all([
    kind === "login"
      ? listBitwardenLoginBindings(home, origin, vaultControls, undefined, false, observedIdpOrigins)
      : Promise.resolve([]),
    listBitwardenUnboundBindings(home, origin, vaultControls, defaultBitwardenListRunner, undefined, {
      includeUriLogins: true,
    }),
    listOnePasswordBindings(home, origin, vaultControls, undefined, false, false, observedIdpOrigins),
    loadScopedVaultFolderBindings(home, origin, vaultControls),
  ]);

  const candidates: ResolvedVaultBinding[] =
    kind === "login"
      ? [...bwLogins, ...opResult.boundLogins, ...folderBindings, ...bwUnbound, ...opResult.unboundItems]
      : [...folderBindings, ...bwUnbound, ...opResult.unboundItems];

  return candidates.find((item) => item.descriptor.account_handle === handle) ?? null;
}

export interface PortalVaultKeyDescriptor {
  vault: string;
  key: string;
  folder?: string;
  boundOrigins: string[];
  canBind?: true;
}

/**
 * Return non-secret key names configured locally or inside the HansOnHub Infisical folder
 * for the Portal key-name picker UI. Never returns raw secret values.
 */
export async function listVaultKeyNamesForPortal(home: string): Promise<PortalVaultKeyDescriptor[]> {
  const result = new Map<string, PortalVaultKeyDescriptor>();
  let data: z.infer<typeof config>;
  try {
    data = config.parse(JSON.parse(readFileSync(path.join(home, "credential-providers.json"), "utf8")));
  } catch {
    return [];
  }

  const recordKey = (vault: string, key: string, origin?: string, folder?: string, canBind?: true) => {
    const id = `${vault}\0${key}`;
    const existing = result.get(id);
    if (existing) {
      if (origin && !existing.boundOrigins.includes(origin)) existing.boundOrigins.push(origin);
      if (canBind) existing.canBind = true;
      return;
    }
    result.set(id, {
      vault,
      key,
      ...(folder ? { folder } : {}),
      boundOrigins: origin ? [origin] : [],
      ...(canBind ? { canBind } : {}),
    });
  };

  for (const login of data.logins) {
    const vault = login.provider ?? login.providers?.[0] ?? data.providerOrder?.[0] ?? "vault";
    const origin =
      login.flow === "google"
        ? GOOGLE_IDP_ORIGIN
        : login.flow === "form"
          ? parseCanonicalOrigin(login.loginUrl)
          : parseCanonicalOrigin(login.origin);
    recordKey(vault, login.passwordKey, origin, login.folder ?? data.infisicalScope?.folder);
  }
  for (const secret of data.secrets ?? []) {
    const vault = secret.provider ?? secret.providers?.[0] ?? data.providerOrder?.[0] ?? "vault";
    recordKey(vault, secret.secretKey, parseCanonicalOrigin(secret.origin), secret.folder ?? data.infisicalScope?.folder);
  }

  if (data.infisicalScope) {
    const infisicalEntry = Object.entries(data.providers).find(
      ([providerName, src]) =>
        (src.kind === "cli" || src.kind === "infisical-api") && isInfisicalProvider(providerName, src),
    );
    if (infisicalEntry) {
      const folderKeys =
        infisicalEntry[1].kind === "infisical-api"
          ? await listScopedInfisicalApiKeys(home, infisicalEntry[1], data.infisicalScope)
          : infisicalEntry[1].kind === "cli"
            ? await listScopedInfisicalFolderKeys(infisicalEntry[1], data.infisicalScope)
            : [];
      for (const key of folderKeys) {
        if (!key.startsWith("-")) recordKey(infisicalEntry[0], key, undefined, data.infisicalScope.folder, true);
      }
    }
  }
  return Array.from(result.values());
}

/**
 * Operator-only local configuration for Direct Local-Daemon Infisical HTTPS API mode.
 * Stores non-secret project/env/folder metadata in `credential-providers.json` and writes
 * the token or Universal Auth credentials strictly to the local OS Keychain.
 */
