import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { isNoVaultSelection } from "@hansonhub/contracts/provider-issues";
import type { z } from "zod";
import { inspectCloudEnv, pairedSyncToken } from "../../cloud/config";
import {
  matchSafeSameSiteVaultOrigin,
  parseCanonicalOrigin,
  type VaultAccountDescriptor,
} from "../../contracts";
import { mergeConfigIntoEnv } from "../../core/config-store";
import { computeVaultPairingIdentityHash } from "./setup";
import {
  applyInfisicalScopeToSource,
  config,
  detectPresetForSource,
  isInfisicalProvider,
  name,
  resolveEnabledSourcesForEntry,
  SAFE_VAULT_KEY_NAME,
  VAULT_PRESETS,
  type CredentialProvider,
  type formLoginSchema,
  type googleLoginSchema,
  type heuristicLoginSchema,
  type RuntimeCredentialProvider,
} from "./schemas-and-presets";

export type MappedAccountDiagnostic =
  | {
      ok: true;
      binding: (z.infer<typeof googleLoginSchema> | z.infer<typeof formLoginSchema> | z.infer<typeof heuristicLoginSchema>) & {
        provider: string;
        source: CredentialProvider;
        sources: CredentialProvider[];
      };
    }
  | {
      ok: false;
      reason: "missing-binding" | "ambiguous-binding" | "provider-disabled" | "invalid-config";
      matchedCount: number;
      matchedAccounts: string[];
      disabledProviders?: string[];
    };

/**
 * Diagnose why a local credential mapping succeeded or failed without leaking secrets.
 * Distinguishes `missing-binding`, `ambiguous-binding` (with matched count/accounts),
 * `provider-disabled`, and `invalid-config`.
 */
export function diagnoseMappedAccount(
  home: string,
  profile: string,
  origin?: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
  googleAccount?: string,
): MappedAccountDiagnostic {
  let data: z.infer<typeof config>;
  const filePath = path.join(home, "credential-providers.json");
  if (!existsSync(filePath)) {
    return { ok: false, reason: "missing-binding", matchedCount: 0, matchedAccounts: [] };
  }
  try {
    data = config.parse(JSON.parse(readFileSync(filePath, "utf8")));
  } catch {
    return { ok: false, reason: "invalid-config", matchedCount: 0, matchedAccounts: [] };
  }

  const normalizedQueryOrigin = (() => {
    if (!origin) return null;
    try {
      const parsed = new URL(parseCanonicalOrigin(origin));
      if (parsed.protocol !== "https:" || parsed.port !== "") return undefined;
      return parsed.origin;
    } catch {
      return undefined;
    }
  })();

  const profileMatches = data.logins.filter((entry) => {
    if (entry.profile !== profile && entry.profile !== "*") return false;
    if (entry.flow === "google") {
      return !origin || (typeof normalizedQueryOrigin === "string" && isGoogleIdpOrigin(normalizedQueryOrigin));
    }
    if (entry.flow === "form") {
      try {
        return new URL(entry.loginUrl).origin === origin;
      } catch {
        return false;
      }
    }
    return false;
  });
  const exactMatches = profileMatches.filter((entry) => entry.profile === profile);
  const scopedMatches = exactMatches.length > 0 ? exactMatches : profileMatches;
  const account = googleAccount?.trim().toLowerCase();
  const matches = account === undefined
    ? scopedMatches
    : scopedMatches.filter((entry) => entry.flow === "google" && entry.username.toLowerCase() === account);

  if (matches.length === 0) {
    return { ok: false, reason: "missing-binding", matchedCount: 0, matchedAccounts: [] };
  }
  if (matches.length > 1) {
    return {
      ok: false,
      reason: "ambiguous-binding",
      matchedCount: matches.length,
      matchedAccounts: matches.map((m) => m.username),
    };
  }

  const entry = matches[0]!;
  const requestedProviderNames: string[] = [];
  if (entry.providers && entry.providers.length > 0) {
    requestedProviderNames.push(...entry.providers);
  } else if (entry.provider) {
    requestedProviderNames.push(entry.provider);
  } else if (data.providerOrder && data.providerOrder.length > 0) {
    requestedProviderNames.push(...data.providerOrder);
  }

  const disabledVaultIds = new Set(
    (vaultControls ?? []).filter((v) => v.enabled === false).map((v) => v.id.toLowerCase()),
  );

  const sources: CredentialProvider[] = [];
  const disabledProviders: string[] = [];
  const seen = new Set<string>();
  let primaryName: string | undefined;
  for (const providerName of requestedProviderNames) {
    if (isNoVaultSelection(providerName)) continue;
    if (seen.has(providerName)) continue;
    seen.add(providerName);
    if (disabledVaultIds.has(providerName.toLowerCase())) {
      disabledProviders.push(providerName);
      continue;
    }
    if (Object.hasOwn(data.providers, providerName)) {
      const src = data.providers[providerName];
      if (!src) continue;
      // Local mappings may give a built-in CLI a custom name.
      if (src.kind === "cli") {
        const binary = path.basename(src.executable).toLowerCase();
        if (
          Object.values(VAULT_PRESETS).some(
            (preset) => disabledVaultIds.has(preset.id) && preset.binaryNames.includes(binary),
          )
        ) {
          disabledProviders.push(providerName);
          continue;
        }
      }
      const effectiveSrc: RuntimeCredentialProvider = isInfisicalProvider(providerName, src)
        ? applyInfisicalScopeToSource(
            src,
            data.infisicalScope,
            {
              projectId: entry.projectId,
              environment: entry.environment,
              folder: entry.folder,
            },
            home,
          )
        : detectPresetForSource(src) === "bitwarden"
          ? { ...src, _homeDir: home }
          : src;
      primaryName ??= providerName;
      sources.push(effectiveSrc);
    }
  }

  const primary = sources[0];
  if (!primary || !primaryName) {
    return {
      ok: false,
      reason: "provider-disabled",
      matchedCount: 1,
      matchedAccounts: [entry.username],
      ...(disabledProviders.length > 0 ? { disabledProviders } : {}),
    };
  }
  return { ok: true, binding: { ...entry, provider: primaryName, source: primary, sources } };
}

// Only local configuration selects a process, tool, arguments, reference and target.
// Remote callers cannot override these or ask the provider to enumerate credentials.
export function mappedAccount(
  home: string,
  profile: string,
  origin?: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
) {
  const result = diagnoseMappedAccount(home, profile, origin, vaultControls);
  return result.ok ? result.binding : undefined;
}


export interface ResolvedVaultBinding {
  descriptor: VaultAccountDescriptor;
  /** Original vault entry origin when matched via safe same-site (`eTLD+1`); host-internal policy check only. */
  sourceOrigin?: string;
  /** Hostnames only, for operator search. Never used for origin authorization. */
  searchHosts?: string[];
  /** Content-derived fingerprint binding operator consent to this exact credential definition. */
  fingerprint?: string;
  /** True when the operator must explicitly confirm destination in 1 tap before filling (even under Allow). */
  requiresConfirmation?: boolean;
  kind: "login" | "secret";
  origin: string;
  username: string | null;
  secretKey: string;
  totpKey?: string;
  selector?: string;
  usernameSelector?: string;
  passwordSelector?: string;
  nextSelector?: string;
  submitSelector?: string;
  totpSelector?: string;
  accountSelector?: string;
  loginUrl?: string;
  sources: CredentialProvider[];
}

export interface OriginBoundLookupOptions {
  /** Include safe same-site (`eTLD+1`) login bindings, ranked after exact-origin matches. */
  includeSameSite?: boolean;
  /** Live redirect/popup HTTPS origins observed from the active tab context for generalized SSO/IdP matching. */
  observedIdpOrigins?: readonly string[];
}

export const GOOGLE_IDP_ORIGIN = "https://accounts.google.com";

const GOOGLE_IDP_ORIGINS = new Set<string>([
  GOOGLE_IDP_ORIGIN,
  "https://myaccount.google.com",
  "https://accounts.youtube.com",
]);

/** Return true when `origin` is a canonical HTTPS default-port Google identity origin. */
export function isGoogleIdpOrigin(origin: string): boolean {
  try {
    const canonical = parseCanonicalOrigin(origin);
    const parsed = new URL(canonical);
    if (parsed.protocol !== "https:" || parsed.port !== "" || parsed.username || parsed.password) {
      return false;
    }
    return GOOGLE_IDP_ORIGINS.has(parsed.origin);
  } catch {
    return false;
  }
}

const KNOWN_IDP_EXACT_ORIGINS = new Set<string>([
  GOOGLE_IDP_ORIGIN,
  "https://myaccount.google.com",
  "https://accounts.youtube.com",
  "https://idmsa.apple.com",
  "https://appleid.apple.com",
  "https://login.microsoftonline.com",
  "https://login.live.com",
  "https://login.yahoo.com",
]);

const KNOWN_IDP_HOST_SUFFIXES: readonly string[] = [
  "okta.com",
  "oktapreview.com",
  "okta-emea.com",
  "auth0.com",
  "clerk.accounts.dev",
  "workos.com",
  "onelogin.com",
  "pingidentity.com",
  "duosecurity.com",
  "stytch.com",
  "amazoncognito.com",
];

const GENERAL_IDP_SUBDOMAIN_RE = /^(?:login|signin|sign-in|auth|sso|accounts|id|idp|identity|oauth|oidc)\./i;

/**
 * Return true when `origin` is a valid canonical HTTPS default-port Identity Provider / SSO origin
 * (Google, Apple, Microsoft, Yahoo, Okta, Auth0, Cognito, Clerk, WorkOS, or dedicated auth subdomain).
 */
export function isRecognizedIdpOrigin(origin: string): boolean {
  try {
    const canonical = parseCanonicalOrigin(origin);
    const parsed = new URL(canonical);
    if (parsed.protocol !== "https:" || parsed.port !== "" || parsed.username || parsed.password) {
      return false;
    }
    if (KNOWN_IDP_EXACT_ORIGINS.has(parsed.origin)) return true;
    const host = parsed.hostname.toLowerCase();
    if (!host || host === "localhost" || host.endsWith(".localhost") || /^[\d.]+$/.test(host) || host.includes(":")) {
      return false;
    }
    if (KNOWN_IDP_HOST_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) {
      return true;
    }
    const labels = host.split(".").filter(Boolean);
    return labels.length >= 3 && GENERAL_IDP_SUBDOMAIN_RE.test(host);
  } catch {
    return false;
  }
}

/**
 * Resolve trusted first-party Identity Provider origins for well-known multi-host app suites
 * (e.g. photos.google.com -> accounts.google.com). Returned bindings always retain their real
 * IdP origin so sign-in execution still enforces exact document.location.origin equality.
 */
export interface VaultFolderBindingSuggestion {
  service: string;
  origin: string;
  kind: "login";
  key: string;
  /** Optional vault provider ID (Infisical, 1Password, Bitwarden, KeePassXC, or plugin ID). */
  vault?: string;
  cliHint: string;
}

/**
 * Extract the non-secret item/key name from a normalized `vault_folder` descriptor label
 * across any vault provider (Infisical `/browser`, Bitwarden folders, 1Password vaults, plugins).
 */
export function extractUnboundVaultKeyName(descriptor: VaultAccountDescriptor): string | null {
  if (descriptor.kind !== "secret" || descriptor.scope !== "vault_folder") return null;
  const cleaned = descriptor.label.replace(/\s+\([^()]+\)$/, "").trim();
  return cleaned && SAFE_VAULT_KEY_NAME.test(cleaned) ? cleaned : null;
}

const KNOWN_SERVICE_HOST_RULES: ReadonlyArray<{
  service: string;
  keyTokens: readonly string[];
  hostSuffixes: readonly string[];
}> = [
  {
    service: "apple",
    keyTokens: ["apple", "appstoreconnect", "itunes", "icloud"],
    hostSuffixes: ["apple.com", "icloud.com"],
  },
  { service: "google", keyTokens: ["google", "gmail", "gdrive", "gcp"], hostSuffixes: ["google.com"] },
  { service: "yahoo", keyTokens: ["yahoo"], hostSuffixes: ["yahoo.com"] },
  {
    service: "microsoft",
    keyTokens: ["microsoft", "azure", "office", "outlook", "entra"],
    hostSuffixes: ["microsoft.com", "microsoftonline.com", "office.com", "office365.com", "live.com"],
  },
  { service: "github", keyTokens: ["github"], hostSuffixes: ["github.com"] },
  { service: "cloudflare", keyTokens: ["cloudflare"], hostSuffixes: ["cloudflare.com"] },
  { service: "dynadot", keyTokens: ["dynadot"], hostSuffixes: ["dynadot.com"] },
  { service: "expo", keyTokens: ["expo"], hostSuffixes: ["expo.dev"] },
  { service: "supabase", keyTokens: ["supabase"], hostSuffixes: ["supabase.com", "supabase.co"] },
  { service: "vercel", keyTokens: ["vercel"], hostSuffixes: ["vercel.com"] },
  { service: "stripe", keyTokens: ["stripe"], hostSuffixes: ["stripe.com"] },
  { service: "slack", keyTokens: ["slack"], hostSuffixes: ["slack.com"] },
  { service: "notion", keyTokens: ["notion"], hostSuffixes: ["notion.so", "notion.com"] },
  { service: "linear", keyTokens: ["linear"], hostSuffixes: ["linear.app"] },
  { service: "netlify", keyTokens: ["netlify"], hostSuffixes: ["netlify.com"] },
  { service: "aws", keyTokens: ["aws", "amazon"], hostSuffixes: ["aws.amazon.com", "amazon.com"] },
];

/**
 * Infer a non-secret login-binding suggestion when an unbound vault folder/item key
 * (from any vault provider: Infisical, 1Password, Bitwarden, KeePassXC, or plugin)
 * matches the active HTTPS origin (e.g. `BROWSER_APPLE_HANSONCREATION` on `appstoreconnect.apple.com`).
 * Never reads or returns secret values.
 */
export function inferVaultFolderLoginSuggestion(
  keyName: string,
  currentOrigin: string,
  profileId?: string,
  vault?: string,
): VaultFolderBindingSuggestion | null {
  const cleanedKey = keyName.trim();
  if (!cleanedKey || !SAFE_VAULT_KEY_NAME.test(cleanedKey)) return null;
  let canonicalOrigin: string;
  let host: string;
  try {
    canonicalOrigin = parseCanonicalOrigin(currentOrigin);
    const parsed = new URL(canonicalOrigin);
    if (parsed.protocol !== "https:" || parsed.port !== "") return null;
    host = parsed.hostname.toLowerCase();
  } catch {
    return null;
  }

  const tokens = cleanedKey
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 2 && tok !== "browser" && tok !== "login" && tok !== "pass" && tok !== "password");
  if (tokens.length === 0) return null;

  for (const rule of KNOWN_SERVICE_HOST_RULES) {
    const hostMatches = rule.hostSuffixes.some(
      (suffix) => host === suffix || host.endsWith(`.${suffix}`),
    );
    if (!hostMatches) continue;
    if (tokens.some((tok) => rule.keyTokens.includes(tok))) {
      const targetProfile = profileId?.trim() || "<profile>";
      const cleanVault = vault?.trim() && name.safeParse(vault.trim()).success ? vault.trim() : undefined;
      const vaultFlag = cleanVault ? ` --vault ${cleanVault}` : "";
      return {
        service: rule.service,
        origin: canonicalOrigin,
        kind: "login",
        key: cleanedKey,
        ...(cleanVault ? { vault: cleanVault } : {}),
        cliHint: `hansonhub vault bind --profile ${targetProfile} --origin ${canonicalOrigin} --key ${cleanedKey} --kind login --username <email>${vaultFlag}`,
      };
    }
  }
  return null;
}

/**
 * Parse a `kind: "login"` credential payload retrieved from a local vault.
 * Supports both plain password strings (paired with `entry.username`) and single-line JSON
 * objects shaped like `{"username": "...", "password": "..."}` (or `email` / `password`).
 * Never throws and leaves non-matching values completely unchanged.
 */
export function parseLoginSecretValue(
  raw: string,
  fallbackUsername: string | null,
): { username: string | null; password: string } {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        const pwd = typeof parsed.password === "string" ? parsed.password : "";
        if (pwd && /^[^\r\n\0]+$/.test(pwd)) {
          const jsonUser =
            typeof parsed.username === "string" && parsed.username.trim()
              ? parsed.username.trim()
              : typeof parsed.email === "string" && parsed.email.trim()
                ? parsed.email.trim()
                : null;
          return {
            username: fallbackUsername?.trim() ? fallbackUsername.trim() : jsonUser,
            password: pwd,
          };
        }
      }
    } catch {
      // Not valid JSON; treat raw value as a plain password string.
    }
  }
  return {
    username: fallbackUsername,
    password: raw,
  };
}

export function resolveIdpOriginsForOrigin(
  canonicalOrigin: string,
  observedOrigins?: readonly string[],
): string[] {
  const results: string[] = [];
  const add = (candidate: string) => {
    try {
      const normalized = parseCanonicalOrigin(candidate);
      const parsed = new URL(normalized);
      if (parsed.protocol !== "https:" || parsed.port !== "" || parsed.username || parsed.password) return;
      if (normalized === canonicalOrigin || results.includes(normalized)) return;
      results.push(normalized);
    } catch {
      // Ignore malformed candidate origins.
    }
  };
  try {
    const parsed = new URL(canonicalOrigin);
    if (parsed.protocol !== "https:" || parsed.port !== "") return [];
    const host = parsed.hostname.toLowerCase();
    if (host === "google.com" || (host.endsWith(".google.com") && host !== "accounts.google.com")) {
      add(GOOGLE_IDP_ORIGIN);
    } else if (
      host === "microsoft.com" ||
      host.endsWith(".microsoft.com") ||
      host === "microsoftonline.com" ||
      host.endsWith(".microsoftonline.com") ||
      host.endsWith(".office.com") ||
      host.endsWith(".office365.com") ||
      host.endsWith(".live.com")
    ) {
      if (host === "login.microsoftonline.com") {
        add("https://login.live.com");
      } else if (host === "login.live.com") {
        add("https://login.microsoftonline.com");
      } else {
        add("https://login.microsoftonline.com");
        add("https://login.live.com");
      }
    } else if (host === "login.yahoo.com") {
      // Reverse lookup so mail.yahoo.com / yahoo.com credentials match while on login.yahoo.com.
      add("https://mail.yahoo.com");
      add("https://yahoo.com");
    } else if (host === "yahoo.com" || host.endsWith(".yahoo.com")) {
      add("https://login.yahoo.com");
    } else if (host === "icloud.com" || host.endsWith(".icloud.com") || host === "apple.com" || host.endsWith(".apple.com")) {
      add("https://idmsa.apple.com");
      add("https://appleid.apple.com");
    }

    // Generalized SSO/IdP matching from live observed redirect/popup HTTPS origins.
    if (observedOrigins && observedOrigins.length > 0) {
      for (const observed of observedOrigins) {
        let norm: string;
        try {
          norm = parseCanonicalOrigin(observed);
          const obsUrl = new URL(norm);
          if (obsUrl.protocol !== "https:" || obsUrl.port !== "" || obsUrl.username || obsUrl.password) continue;
        } catch {
          continue;
        }
        if (norm === canonicalOrigin) continue;
        if (
          isRecognizedIdpOrigin(norm) ||
          matchSafeSameSiteVaultOrigin(norm, canonicalOrigin) === "same_site"
        ) {
          add(norm);
        }
      }
    }
  } catch {
    // Ignore malformed origins.
  }
  return results;
}

export function computeStableHandle(
  kind: "login" | "secret",
  primaryName: string,
  origin: string,
  identityParts: readonly (string | undefined | null)[],
): string {
  const hash = createHash("sha256")
    .update([kind, primaryName, origin, ...identityParts.map((p) => p ?? "")].join("\0"))
    .digest("hex")
    .slice(0, 12);
  return `${kind}:${primaryName}:${hash}`;
}

export function computeBindingFingerprint(parts: readonly (string | undefined | null)[]): string {
  return createHash("sha256")
    .update(parts.map((p) => p ?? "").join("\0"))
    .digest("hex")
    .slice(0, 24);
}

export function loadOriginBoundEntries(
  home: string,
  profile: string,
  originInput: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
  options?: OriginBoundLookupOptions,
): ResolvedVaultBinding[] {
  let canonicalOrigin: string;
  try {
    canonicalOrigin = parseCanonicalOrigin(originInput);
  } catch {
    return [];
  }
  // All origin-bound credential lookups require HTTPS destinations.
  if (!canonicalOrigin.startsWith("https://")) return [];

  return configuredEntries(home, profile, canonicalOrigin, vaultControls, options);
}

/** Only the authenticated Take Over picker may enumerate this profile across origins. */
export function listTakeoverConfiguredEntries(
  home: string, profile: string, vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
): ResolvedVaultBinding[] {
  return configuredEntries(home, profile, null, vaultControls);
}

function configuredEntries(
  home: string, profile: string, canonicalOrigin: string | null,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
  options?: OriginBoundLookupOptions,
): ResolvedVaultBinding[] {
  const includeSameSite = Boolean(canonicalOrigin && options?.includeSameSite);
  const idpOrigins = canonicalOrigin
    ? resolveIdpOriginsForOrigin(canonicalOrigin, options?.observedIdpOrigins)
    : [];
  const exactResults: ResolvedVaultBinding[] = [];
  const sameSiteResults: ResolvedVaultBinding[] = [];
  const idpResults: ResolvedVaultBinding[] = [];
  const secretResults: ResolvedVaultBinding[] = [];
  const seenHandles = new Set<string>();
  const duplicateHandles = new Set<string>();
  const handleKeyFor = (kind: string, origin: string, handle: string) =>
    canonicalOrigin ? `${kind}:${handle}` : `${kind}:${origin}:${handle}`;
  const explicitGoogleUserKeys = new Set<string>();
  try {
    const raw = readFileSync(path.join(home, "credential-providers.json"), "utf8");
    const data = config.parse(JSON.parse(raw));

    // Merge optional non-secret account-level vault bindings synced from HansOnHub Cloud.
    // Local credential-providers.json entries always take precedence on matching (origin, username) or (origin, secretKey).
    // Strictly honors profile_scope (exact match to active profile, or literal "*" only when explicitly synced as "*")
    // and filters out any entries listed in `revokedIds`.
    let syncedLogins: z.infer<typeof config>["logins"] = [];
    let syncedSecrets: NonNullable<z.infer<typeof config>["secrets"]> = [];
    const syncedPath = path.join(home, "synced-account-vault-bindings.json");
    if (existsSync(syncedPath)) {
      try {
        const syncedRaw = JSON.parse(readFileSync(syncedPath, "utf8")) as {
          pairingIdentityHash?: unknown;
          revokedIds?: unknown;
          bindings?: unknown;
          logins?: unknown;
          secrets?: unknown;
        };
        // Verify pairingIdentityHash against local config/env pairing credentials when present.
        // Ignore stale cached bindings on pairing mismatch or when the node config is unpaired.
        let pairingValid = true;
        const hasConfigFile = existsSync(path.join(home, "config.json"));
        const envNodeId = (process.env.HANSONHUB_CLOUD_NODE_ID ?? "").trim();
        if (hasConfigFile || envNodeId.length > 0) {
          const mergedEnv = mergeConfigIntoEnv(home, process.env);
          const inspection = inspectCloudEnv(mergedEnv);
          const accessToken = (
            pairedSyncToken(mergedEnv) ??
            mergedEnv.HANSONHUB_ACCESS_TOKEN ??
            mergedEnv.HANSONHUB_CLOUD_ACCESS_TOKEN ??
            ""
          ).trim();
          if (
            inspection.state !== "configured" ||
            inspection.config.nodeId === null ||
            accessToken.length === 0
          ) {
            pairingValid = false;
          } else {
            const expectedPairingHash = computeVaultPairingIdentityHash({
              supabaseUrl: inspection.config.supabaseUrl,
              nodeId: inspection.config.nodeId,
              accessToken,
            });
            pairingValid =
              typeof syncedRaw?.pairingIdentityHash === "string" &&
              syncedRaw.pairingIdentityHash === expectedPairingHash;
          }
        }
        const revokedIds = new Set<string>(
          Array.isArray(syncedRaw?.revokedIds)
            ? syncedRaw.revokedIds.filter((id): id is string => typeof id === "string" && id.length > 0)
            : [],
        );
        let rawLogins: unknown[] = [];
        let rawSecrets: unknown[] = [];
        if (!pairingValid) {
          rawLogins = [];
          rawSecrets = [];
        } else if (Array.isArray(syncedRaw?.bindings)) {
          for (const item of syncedRaw.bindings) {
            if (!item || typeof item !== "object") continue;
            const rec = item as Record<string, unknown>;
            if (typeof rec.id === "string" && revokedIds.has(rec.id)) continue;
            if (rec.revoked_at) continue;
            if (typeof rec.profile_scope !== "string" || !rec.profile_scope) continue;
            if (typeof rec.origin !== "string" || !rec.origin.startsWith("https://")) continue;
            if (typeof rec.secret_key !== "string" || !rec.secret_key) continue;
            if (rec.kind === "login" && typeof rec.username === "string" && rec.username) {
              rawLogins.push({
                flow: rec.flow === "google" ? "google" : "heuristic",
                profile: rec.profile_scope,
                ...(rec.flow !== "google" ? { origin: rec.origin } : {}),
                ...(typeof rec.provider_hint === "string" && name.safeParse(rec.provider_hint).success
                  ? { provider: rec.provider_hint }
                  : {}),
                username: rec.username,
                passwordKey: rec.secret_key,
                ...(typeof rec.label === "string" && rec.label ? { label: rec.label } : {}),
                ...(rec.flow !== "google" && typeof rec.totp_key === "string" && rec.totp_key
                  ? { totpKey: rec.totp_key }
                  : {}),
                ...(typeof rec.project_id === "string" && rec.project_id ? { projectId: rec.project_id } : {}),
                ...(typeof rec.environment === "string" && rec.environment ? { environment: rec.environment } : {}),
                ...(typeof rec.folder === "string" && rec.folder ? { folder: rec.folder } : {}),
              });
            } else if (rec.kind === "secret") {
              rawSecrets.push({
                profile: rec.profile_scope,
                origin: rec.origin,
                ...(typeof rec.provider_hint === "string" && name.safeParse(rec.provider_hint).success
                  ? { provider: rec.provider_hint }
                  : {}),
                secretKey: rec.secret_key,
                ...(typeof rec.label === "string" && rec.label ? { label: rec.label } : {}),
                ...(typeof rec.project_id === "string" && rec.project_id ? { projectId: rec.project_id } : {}),
                ...(typeof rec.environment === "string" && rec.environment ? { environment: rec.environment } : {}),
                ...(typeof rec.folder === "string" && rec.folder ? { folder: rec.folder } : {}),
                ...(rec.requires_confirmation === true ? { requiresConfirmation: true as const } : {}),
              });
            }
          }
        } else {
          rawLogins = Array.isArray(syncedRaw?.logins) ? syncedRaw.logins : [];
          rawSecrets = Array.isArray(syncedRaw?.secrets) ? syncedRaw.secrets : [];
        }
        const syncedParsed = config.safeParse({
          providers: {},
          logins: rawLogins,
          secrets: rawSecrets,
        });
        if (syncedParsed.success) {
          syncedLogins = syncedParsed.data.logins;
          syncedSecrets = syncedParsed.data.secrets ?? [];
        }
      } catch {
        // Ignore corrupt or missing synced cache cleanly.
      }
    }

    const allLogins = [...data.logins, ...syncedLogins];
    const allSecrets = [...(data.secrets ?? []), ...syncedSecrets];

    // Prefer profile-specific bindings over wildcard "*" (and local over synced) when the same
    // (origin, username) or (origin, secretKey) exists, so wildcard bindings never create duplicate collisions.
    const exactProfileLoginKeys = new Set<string>();
    const localLoginKeys = new Set<string>();
    for (const entry of data.logins) {
      if (entry.profile !== profile && entry.profile !== "*") continue;
      const entryUrl =
        entry.flow === "google"
          ? GOOGLE_IDP_ORIGIN
          : entry.flow === "form"
            ? entry.loginUrl
            : entry.origin;
      try {
        const key = `${parseCanonicalOrigin(entryUrl)}\0${entry.username.toLowerCase()}`;
        localLoginKeys.add(key);
        if (entry.profile === profile) exactProfileLoginKeys.add(key);
      } catch {
        // Ignore invalid origin.
      }
    }

    // Track explicit heuristic/form Google bindings so legacy flow:"google" entries do not collide as duplicates.
    for (const entry of allLogins) {
      if ((entry.profile !== profile && entry.profile !== "*") || entry.flow === "google") continue;
      try {
        const entryOrigin = parseCanonicalOrigin(entry.flow === "form" ? entry.loginUrl : entry.origin);
        if (entryOrigin === GOOGLE_IDP_ORIGIN) {
          explicitGoogleUserKeys.add(`${entry.username.toLowerCase()}\0${entry.passwordKey}`);
        }
      } catch {
        // Ignore invalid origin.
      }
    }

    const seenSyncedLoginKeys = new Set<string>();
    for (let idx = 0; idx < allLogins.length; idx += 1) {
      const entry = allLogins[idx]!;
      const isSyncedEntry = idx >= data.logins.length;
      if (entry.profile !== profile && entry.profile !== "*") continue;
      if (
        entry.flow === "google" &&
        explicitGoogleUserKeys.has(`${entry.username.toLowerCase()}\0${entry.passwordKey}`)
      ) {
        continue;
      }
      const entryUrl =
        entry.flow === "google"
          ? GOOGLE_IDP_ORIGIN
          : entry.flow === "form"
            ? entry.loginUrl
            : entry.origin;
      let entryOrigin: string;
      try {
        entryOrigin = parseCanonicalOrigin(entryUrl);
      } catch {
        continue;
      }
      const dedupeKey = `${entryOrigin}\0${entry.username.toLowerCase()}`;
      if (entry.profile === "*" && exactProfileLoginKeys.has(dedupeKey)) continue;
      if (isSyncedEntry) {
        if (localLoginKeys.has(dedupeKey) || seenSyncedLoginKeys.has(dedupeKey)) continue;
        seenSyncedLoginKeys.add(dedupeKey);
      }
      const isDirectMatch = !canonicalOrigin || entryOrigin === canonicalOrigin;
      const isIdpMatch = !isDirectMatch && idpOrigins.includes(entryOrigin);
      const isSameSiteMatch =
        !isDirectMatch &&
        !isIdpMatch &&
        includeSameSite &&
        canonicalOrigin !== null &&
        matchSafeSameSiteVaultOrigin(entryOrigin, canonicalOrigin) === "same_site";
      if (!isDirectMatch && !isIdpMatch && !isSameSiteMatch) continue;
      // For safe same-site matches, target origin is the live page origin (so document.location.origin
      // equality remains strict) while sourceOrigin retains the binding origin for policy evaluation.
      const resolvedOrigin = isSameSiteMatch && canonicalOrigin ? canonicalOrigin : entryOrigin;

      const requested = isSyncedEntry
        ? [
            ...(entry.providers ?? []),
            ...(entry.provider ? [entry.provider] : []),
            ...(data.providerOrder ?? []),
            ...Object.keys(data.providers),
          ]
        : entry.providers && entry.providers.length > 0
          ? entry.providers
          : entry.provider
            ? [entry.provider]
            : (data.providerOrder ?? []);
      const { primaryName, sources } = resolveEnabledSourcesForEntry(data, requested, vaultControls, {
        projectId: entry.projectId,
        environment: entry.environment,
        folder: entry.folder,
      }, home);
      if (!primaryName || sources.length === 0) continue;

      const handle =
        entry.handle ??
        computeStableHandle("login", primaryName, entryOrigin, [
          entry.username,
          entry.passwordKey,
          entry.projectId,
          entry.environment,
          entry.folder,
        ]);
      const handleKey = handleKeyFor("login", entryOrigin, handle);
      if (seenHandles.has(handleKey)) {
        duplicateHandles.add(handleKey);
        continue;
      }
      seenHandles.add(handleKey);

      const fingerprint = computeBindingFingerprint([
        "login",
        entryOrigin,
        primaryName,
        handle,
        entry.username,
        entry.passwordKey,
        entry.flow === "google" ? undefined : entry.totpKey,
        entry.flow === "google" ? undefined : entry.loginUrl,
        entry.projectId,
        entry.environment,
        entry.folder,
        JSON.stringify(sources),
      ]);

      const descriptor: VaultAccountDescriptor = {
        account_handle: handle,
        vault: primaryName,
        label: entry.label ?? `${entry.username} (${primaryName})`,
        username: entry.username,
        origin: resolvedOrigin,
        kind: "login",
        ...(isIdpMatch ? { scope: "idp_bound" as const } : {}),
      };
      const resolvedEntry: ResolvedVaultBinding = {
        descriptor,
        ...(isSameSiteMatch ? { sourceOrigin: entryOrigin } : {}),
        fingerprint,
        kind: "login",
        origin: resolvedOrigin,
        username: entry.username,
        secretKey: entry.passwordKey,
        totpKey: entry.flow === "google" ? undefined : entry.totpKey,
        ...(entry.flow === "form"
          ? {
              usernameSelector: entry.usernameSelector,
              passwordSelector: entry.passwordSelector,
              nextSelector: entry.nextSelector,
              submitSelector: entry.submitSelector,
              totpSelector: entry.totpSelector,
              accountSelector: entry.accountSelector,
              loginUrl: entry.loginUrl,
            }
          : entry.flow === "heuristic"
            ? {
                loginUrl: entry.loginUrl,
              }
            : {}),
        sources,
      };
      if (isDirectMatch) exactResults.push(resolvedEntry);
      else if (isSameSiteMatch) sameSiteResults.push(resolvedEntry);
      else idpResults.push(resolvedEntry);
    }

    const exactProfileSecretKeys = new Set<string>();
    const localSecretKeys = new Set<string>();
    for (const entry of data.secrets ?? []) {
      if (entry.profile !== profile && entry.profile !== "*") continue;
      try {
        const key = `${parseCanonicalOrigin(entry.origin)}\0${entry.secretKey}`;
        localSecretKeys.add(key);
        if (entry.profile === profile) exactProfileSecretKeys.add(key);
      } catch {
        // Ignore invalid origin.
      }
    }
    const seenSyncedSecretKeys = new Set<string>();
    let secretDisplayIdx = 0;
    for (let idx = 0; idx < allSecrets.length; idx += 1) {
      const entry = allSecrets[idx]!;
      const isSyncedEntry = idx >= (data.secrets?.length ?? 0);
      if (entry.profile !== profile && entry.profile !== "*") continue;
      let entryOrigin: string;
      try {
        entryOrigin = parseCanonicalOrigin(entry.origin);
      } catch {
        continue;
      }
      if (canonicalOrigin && entryOrigin !== canonicalOrigin) continue;
      const secretDedupeKey = `${entryOrigin}\0${entry.secretKey}`;
      if (entry.profile === "*" && exactProfileSecretKeys.has(secretDedupeKey)) continue;
      if (isSyncedEntry) {
        if (localSecretKeys.has(secretDedupeKey) || seenSyncedSecretKeys.has(secretDedupeKey)) continue;
        seenSyncedSecretKeys.add(secretDedupeKey);
      }

      const requested = isSyncedEntry
        ? [
            ...(entry.providers ?? []),
            ...(entry.provider ? [entry.provider] : []),
            ...(data.providerOrder ?? []),
            ...Object.keys(data.providers),
          ]
        : entry.providers && entry.providers.length > 0
          ? entry.providers
          : entry.provider
            ? [entry.provider]
            : (data.providerOrder ?? []);
      const { primaryName, sources } = resolveEnabledSourcesForEntry(data, requested, vaultControls, {
        projectId: entry.projectId,
        environment: entry.environment,
        folder: entry.folder,
      }, home);
      if (!primaryName || sources.length === 0) continue;

      secretDisplayIdx += 1;
      const handle =
        entry.handle ??
        computeStableHandle("secret", primaryName, entryOrigin, [
          entry.secretKey,
          entry.selector,
          entry.projectId,
          entry.environment,
          entry.folder,
        ]);
      const handleKey = handleKeyFor("secret", entryOrigin, handle);
      if (seenHandles.has(handleKey)) {
        duplicateHandles.add(handleKey);
        continue;
      }
      seenHandles.add(handleKey);

      const fingerprint = computeBindingFingerprint([
        "secret",
        entryOrigin,
        primaryName,
        handle,
        entry.secretKey,
        entry.selector,
        entry.projectId,
        entry.environment,
        entry.folder,
        JSON.stringify(sources),
        ...(entry.requiresConfirmation ? ["require_confirmation"] : []),
      ]);

      const descriptor: VaultAccountDescriptor = {
        account_handle: handle,
        vault: primaryName,
        label: entry.label ?? (canonicalOrigin ? `Secret #${secretDisplayIdx} (${primaryName})` : entry.secretKey),
        username: null,
        origin: entryOrigin,
        kind: "secret",
        ...(entry.requiresConfirmation ? { requires_confirmation: true } : {}),
      };
      secretResults.push({
        descriptor,
        fingerprint,
        kind: "secret",
        origin: entryOrigin,
        username: null,
        secretKey: entry.secretKey,
        selector: entry.selector,
        ...(entry.requiresConfirmation ? { requiresConfirmation: true } : {}),
        sources,
      });
    }
  } catch {
    // Missing or invalid credential-providers.json yields no descriptors (never leaks parse errors).
  }

  // Exact-origin matches always precede safe same-site and IdP matches.
  const combined = [...exactResults, ...sameSiteResults, ...idpResults, ...secretResults];
  // Drop any ambiguous duplicate handles fail-closed.
  return duplicateHandles.size > 0
    ? combined.filter(
        (item) => !duplicateHandles.has(handleKeyFor(item.kind, item.sourceOrigin ?? item.origin, item.descriptor.account_handle)),
      )
    : combined;
}

/**
 * List ONLY non-secret vault account/secret descriptors bound to `(profile, origin)`.
 * Never returns passwords, TOTP seeds, or secret values.
 */
export function listVaultAccounts(
  home: string,
  profile: string,
  origin: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
): VaultAccountDescriptor[] {
  return loadOriginBoundEntries(home, profile, origin, vaultControls).map((item) => ({
    account_handle: item.descriptor.account_handle,
    vault: item.descriptor.vault,
    label: item.descriptor.label,
    username: item.descriptor.username,
    origin: item.descriptor.origin,
    kind: item.descriptor.kind,
    ...(item.descriptor.scope ? { scope: item.descriptor.scope } : {}),
    ...(item.descriptor.requires_confirmation ? { requires_confirmation: true } : {}),
  }));
}

export function resolveVaultBindingByHandle(
  home: string,
  profile: string,
  origin: string,
  handle: string,
  kind: "login" | "secret",
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
  options?: OriginBoundLookupOptions,
): ResolvedVaultBinding | null {
  const entries = loadOriginBoundEntries(home, profile, origin, vaultControls, options);
  return (
    entries.find(
      (item) => item.kind === kind && item.descriptor.account_handle === handle,
    ) ?? null
  );
}

/**
 * List all origin-bound vault entries of a specific kind (`login` or `secret`) for host-internal execution.
 */
export function listResolvedVaultBindings(
  home: string,
  profile: string,
  origin: string,
  kind: "login" | "secret",
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
  options?: OriginBoundLookupOptions,
): ResolvedVaultBinding[] {
  return loadOriginBoundEntries(home, profile, origin, vaultControls, options).filter(
    (item) => item.kind === kind,
  );
}
