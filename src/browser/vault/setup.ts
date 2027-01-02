import type { ResolvedVaultBinding } from "./bindings";
import { spawn } from "node:child_process";
import { stripVTControlCharacters } from "node:util";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { z } from "zod";
import { HansonError, parseCanonicalOrigin } from "../../contracts";
import { resolveKeychainBackend, type KeychainBackend, type VaultSecretKey } from "../../core/config-store";
import {
  config,
  resolveEnabledSourcesForEntry,
  detectInstalledVaultProviders,
  infisicalApiProvider,
  httpsApiUrl,
  infisicalScopeSchema,
  isInfisicalProvider,
  name,
  profileScope,
  SAFE_VAULT_KEY_NAME,
  type DetectedVaultProvider,
} from "./schemas-and-presets";
import { clearInfisicalApiTokenCache, listScopedInfisicalApiKeys } from "./readers";
import {
  listScopedInfisicalFolderKeys,
} from "./folder-discovery";
import { infisicalCliSessionState, invalidateInfisicalCliHealth } from "./passive-guard";

export function configureInfisicalApiProvider(
  home: string,
  input: {
    apiUrl?: string;
    projectId: string;
    environment: string;
    folder?: string;
    authMode: "token" | "universal_auth";
    token?: string;
    clientId?: string;
    clientSecret?: string;
  },
  keychain: KeychainBackend = resolveKeychainBackend(home),
): { configured: true; authMode: "token" | "universal_auth"; folder: string } {
  const folder = input.folder && input.folder.startsWith("/") ? input.folder : "/browser";
  const validatedProvider = infisicalApiProvider.parse({
    kind: "infisical-api",
    apiUrl: input.apiUrl ?? "https://app.infisical.com",
    authMode: input.authMode,
    projectId: input.projectId,
    environment: input.environment,
    folder,
  });

  if (keychain.kind === "file_0600_fallback") {
    throw new HansonError("FORBIDDEN", "An OS Keychain is required for Infisical Direct API. Use an authenticated local vault CLI when it is unavailable.");
  }
  const updates: Array<[VaultSecretKey, string]> = [];
  if (input.authMode === "token") {
    const tok = input.token?.trim() ?? "";
    if (tok.length < 8) {
      throw new HansonError("VALIDATION_ERROR", "Infisical read-only token is required.");
    }
    updates.push(["infisicalApiToken", tok]);
  } else {
    const cid = input.clientId?.trim() ?? "";
    const csec = input.clientSecret?.trim() ?? "";
    if (cid.length < 8 || csec.length < 8) {
      throw new HansonError("VALIDATION_ERROR", "Infisical Universal Auth clientId and clientSecret are required.");
    }
    updates.push(["infisicalClientId", cid], ["infisicalClientSecret", csec]);
  }

  mkdirSync(home, { recursive: true, mode: 0o700 });
  const configPath = path.join(home, "credential-providers.json");
  let existing: z.infer<typeof config> = { providers: {}, providerOrder: [], logins: [] };
  if (existsSync(configPath)) {
    try {
      existing = config.parse(JSON.parse(readFileSync(configPath, "utf8")));
    } catch {
      throw new HansonError("VALIDATION_ERROR", "Existing credential-providers.json is invalid.");
    }
  }

  const next = config.parse({
    ...existing,
    providers: {
      ...existing.providers,
      infisical: validatedProvider,
    },
    providerOrder: existing.providerOrder?.includes("infisical")
      ? existing.providerOrder
      : ["infisical", ...(existing.providerOrder ?? [])],
    infisicalScope: {
      projectId: validatedProvider.projectId,
      environment: validatedProvider.environment,
      folder: validatedProvider.folder,
    },
  });

  const temp = path.join(home, ".credential-providers-" + randomUUID() + ".tmp");
  const rollback: Array<[VaultSecretKey, string | null]> = [];
  try {
    writeFileSync(temp, `${JSON.stringify(next, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    const before = updates.map(([key]) => [key, keychain.getSecret(key)] as const);
    for (let i = 0; i < updates.length; i += 1) {
      const [key, value] = updates[i]!;
      rollback.push([key, before[i]![1]]);
      keychain.setSecret(key, value);
    }
    renameSync(temp, configPath);
    clearInfisicalApiTokenCache();
  } catch {
    let rolledBack = true;
    for (const [key, prior] of rollback.reverse()) {
      try {
        if (prior === null) {
          if (!keychain.deleteSecret(key) && keychain.getSecret(key) !== null) rolledBack = false;
        } else {
          keychain.setSecret(key, prior);
        }
      } catch {
        rolledBack = false;
      }
    }
    // Provider and keychain errors are never printed or returned to the portal.
    throw new HansonError(rolledBack ? "VALIDATION_ERROR" : "FORBIDDEN", rolledBack
      ? "Infisical Direct API was not configured. Check local configuration and unlock the OS Keychain."
      : "Infisical Direct API setup was interrupted. Reconnect on this device before retrying.");
  } finally {
    try { rmSync(temp, { force: true }); } catch { /* Best-effort cleanup. */ }
  }
  return { configured: true, authMode: validatedProvider.authMode, folder: validatedProvider.folder };
}

/**
 * Operator-only local configuration for Infisical CLI mode (`infisical login` session).
 * Writes only non-secret `infisicalScope` metadata and ensures the detected `infisical` CLI
 * provider exists in `credential-providers.json` without touching other providers or logins.
 */
export function configureInfisicalCliScope(
  home: string,
  input: {
    projectId: string;
    environment: string;
    folder?: string;
  },
  detectInstalled: () => DetectedVaultProvider[] = detectInstalledVaultProviders,
): { configured: true; folder: string } {
  const scope = infisicalScopeSchema.parse({
    projectId: input.projectId.trim(),
    environment: input.environment.trim(),
    folder: input.folder?.trim() ? input.folder.trim() : "/browser",
  });

  mkdirSync(home, { recursive: true, mode: 0o700 });
  const configPath = path.join(home, "credential-providers.json");
  let existing: z.infer<typeof config> = { providers: {}, providerOrder: [], logins: [] };
  if (existsSync(configPath)) {
    try {
      existing = config.parse(JSON.parse(readFileSync(configPath, "utf8")));
    } catch {
      throw new HansonError("VALIDATION_ERROR", "Existing credential-providers.json is invalid.");
    }
  }

  const existingInfisicalCli = Object.entries(existing.providers).find(
    ([id, src]) => src.kind === "cli" && isInfisicalProvider(id, src),
  );
  const detectedInfisical = detectInstalled().find((item) => item.id === "infisical");
  const providerEntry = existingInfisicalCli?.[1] ?? detectedInfisical?.provider;
  if (!providerEntry) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Infisical CLI was not found on this device. Install @infisical/cli and run infisical login, or configure Direct API.",
    );
  }
  const providerKey = existingInfisicalCli?.[0] ?? "infisical";

  const next = config.parse({
    ...existing,
    providers: {
      ...existing.providers,
      [providerKey]: providerEntry,
    },
    providerOrder: existing.providerOrder?.includes(providerKey)
      ? existing.providerOrder
      : [providerKey, ...(existing.providerOrder ?? [])],
    infisicalScope: scope,
  });

  const content = `${JSON.stringify(next, null, 2)}\n`;
  if (Buffer.byteLength(content) > 1_048_576) {
    throw new HansonError("VALIDATION_ERROR", "Local vault configuration is too large to update.");
  }
  const temp = path.join(home, ".credential-providers-" + randomUUID() + ".tmp");
  try {
    writeFileSync(temp, content, { flag: "wx", mode: 0o600 });
    renameSync(temp, configPath);
    clearInfisicalApiTokenCache();
  } catch {
    throw new HansonError("INTERNAL_ERROR", "Could not save local Infisical CLI scope.");
  } finally {
    try { rmSync(temp, { force: true }); } catch { /* Best-effort cleanup. */ }
  }
  return { configured: true, folder: scope.folder };
}

export interface InfisicalScopeMetadata {
  configured: boolean;
  apiUrl: string;
  projectId: string;
  environment: string;
  folder: string;
  authMode: "universal_auth" | "token" | "cli";
  cliInstalled: boolean;
}

/**
 * Return only non-secret Infisical configuration metadata so the local setup form can auto-fill
 * region, project, environment, and folder without asking the operator to re-enter them.
 */
export function readInfisicalScopeMetadata(
  home: string,
  detectInstalled: () => DetectedVaultProvider[] = detectInstalledVaultProviders,
): InfisicalScopeMetadata {
  const cliInstalled = detectInstalled().some((item) => item.id === "infisical");
  const defaults: InfisicalScopeMetadata = {
    configured: false,
    apiUrl: "https://app.infisical.com",
    projectId: "",
    environment: "dev",
    folder: "/browser",
    authMode: "universal_auth",
    cliInstalled,
  };
  const configPath = path.join(home, "credential-providers.json");
  if (!existsSync(configPath)) return defaults;
  try {
    const parsed = config.parse(JSON.parse(readFileSync(configPath, "utf8")));
    const apiEntry = Object.entries(parsed.providers).find(
      ([, src]) => src.kind === "infisical-api",
    )?.[1];
    const cliEntry = Object.entries(parsed.providers).find(
      ([id, src]) => src.kind === "cli" && isInfisicalProvider(id, src),
    )?.[1];
    const scope = parsed.infisicalScope;
    if (apiEntry && apiEntry.kind === "infisical-api") {
      return {
        configured: true,
        apiUrl: apiEntry.apiUrl || "https://app.infisical.com",
        projectId: apiEntry.projectId || scope?.projectId || "",
        environment: apiEntry.environment || scope?.environment || "dev",
        folder: apiEntry.folder || scope?.folder || "/browser",
        authMode: apiEntry.authMode,
        cliInstalled,
      };
    }
    if (cliEntry || scope) {
      return {
        configured: Boolean(scope?.projectId),
        apiUrl: "https://app.infisical.com",
        projectId: scope?.projectId ?? "",
        environment: scope?.environment ?? "dev",
        folder: scope?.folder ?? "/browser",
        authMode: "cli",
        cliInstalled,
      };
    }
  } catch {
    // Ignore malformed local file and return safe defaults.
  }
  return defaults;
}

const defaultLoginLifetime = new AbortController();
const pendingCliLogins = new WeakMap<AbortSignal, Map<string, Promise<{ started: true; authUrl?: string }>>>();

/**
 * Launch the official `infisical login` browser OAuth handshake locally on this device.
 * Never passes shell strings; captures only an optional HTTPS login URL printed by the CLI.
 */
export async function startInfisicalCliBrowserLogin(
  input: { apiUrl?: string; signal?: AbortSignal } = {},
  detectInstalled: () => DetectedVaultProvider[] = detectInstalledVaultProviders,
): Promise<{ started: true; authUrl?: string }> {
  const rawUrl = input.apiUrl?.trim() || "https://app.infisical.com";
  if (!httpsApiUrl.safeParse(rawUrl).success) {
    throw new HansonError("VALIDATION_ERROR", "Use a public HTTPS Infisical URL without embedded credentials.");
  }
  const { origin } = new URL(rawUrl);
  const signal = input.signal ?? defaultLoginLifetime.signal;
  signal.throwIfAborted();
  const logins = pendingCliLogins.get(signal) ?? new Map<string, Promise<{ started: true; authUrl?: string }>>();
  pendingCliLogins.set(signal, logins);
  const pending = logins.get(origin);
  if (pending) return pending;
  const detected = detectInstalled().find((item) => item.id === "infisical");
  const executable = detected?.provider.kind === "cli" ? detected.provider.executable : undefined;
  if (!executable) {
    throw new HansonError(
      "VALIDATION_ERROR",
      "Infisical CLI is not installed on this device. Install @infisical/cli or use Universal Auth.",
    );
  }
  const args = ["login", "--method=user"];
  if (input.apiUrl?.trim()) args.push("--domain", origin + "/api");
  const login = new Promise<{ started: true; authUrl?: string }>((resolve, reject) => {
    let settled = false;
    let combined = "";
    const child = spawn(executable, args, {
      stdio: ["ignore", "pipe", "pipe"],
      signal,
      timeout: 5 * 60_000,
      env: { ...process.env, INFISICAL_DISABLE_UPDATE_CHECK: "true" },
    });
    const finish = (authUrl?: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdout?.off("data", scan).resume();
      child.stderr?.off("data", scan).resume();
      resolve(authUrl ? { started: true, authUrl } : { started: true });
    };
    const scan = (chunk: Buffer) => {
      combined = (combined + chunk.toString("utf8")).slice(-8192);
      for (const match of stripVTControlCharacters(combined).matchAll(/https:\/\/[^\s"'<>]+/gi)) {
        const url = match[0].replace(/[.,;)]+$/, "");
        if (!httpsApiUrl.safeParse(url).success) continue;
        const parsed = new URL(url);
        if (parsed.origin === origin && /(?:login|auth|cli)/i.test(parsed.pathname)) {
          finish(parsed.href);
          break;
        }
      }
    };
    child.once("close", code => {
      if (logins.get(origin) === login) logins.delete(origin);
      // Recovery: drop the cooldown and refresh passive health so the Portal card clears.
      if (code === 0 && detected?.provider.kind === "cli") {
        invalidateInfisicalCliHealth(executable);
        void infisicalCliSessionState(detected.provider).catch(() => {});
      }
      if (!settled && code !== 0) {
        settled = true;
        clearTimeout(timer);
        reject(new HansonError("INTERNAL_ERROR", "Infisical browser sign-in exited before it opened."));
      } else finish();
    });
    child.stdout?.on("data", scan);
    child.stderr?.on("data", scan);
    child.once("error", () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new HansonError("INTERNAL_ERROR", "Could not start Infisical browser sign-in."));
    });
    const timer = setTimeout(() => finish(), 1500);
  });
  logins.set(origin, login);
  void login.catch(() => { if (logins.get(origin) === login) logins.delete(origin); });
  return login;
}

/** Save an operator-picked Infisical reference (secret or site login), never a secret value or policy grant. */
export async function bindScopedInfisicalKey(
  home: string,
  input: {
    profileId: string;
    origin: string;
    vault: string;
    key: string;
    kind?: "secret" | "login";
    username?: string;
    label?: string;
  },
  listKeys = listScopedInfisicalFolderKeys,
  assertEligible: () => void = () => {},
  verifyLogin?: (candidate: ResolvedVaultBinding, current: () => boolean) => Promise<boolean>,
): Promise<{ bound: true; created: boolean }> {
  const origin = parseCanonicalOrigin(input.origin);
  if (!origin.startsWith("https://") || origin.includes("*") || (input.origin !== origin && input.origin !== origin + "/")) {
    throw new HansonError("VALIDATION_ERROR", "Use the exact HTTPS origin (no path, credentials, or wildcard).");
  }
  if (!profileScope.safeParse(input.profileId).success || !name.safeParse(input.vault).success ||
      !SAFE_VAULT_KEY_NAME.test(input.key) || input.key.startsWith("-")) {
    throw new HansonError("VALIDATION_ERROR", "Select an existing vault key name and profile.");
  }
  const kind = input.kind ?? "secret";
  const username = input.username?.trim();
  const label = input.label?.trim();
  if (kind === "login" && (!username || username.length > 160)) {
    throw new HansonError("VALIDATION_ERROR", "Username or email is required for a site login binding.");
  }
  if (label && label.length > 120) {
    throw new HansonError("VALIDATION_ERROR", "Label must be 120 characters or fewer.");
  }
  const configPath = path.join(home, "credential-providers.json");
  function readConfig(): string {
    try {
      const stat = lstatSync(configPath);
      if (stat.isFile() && stat.nlink === 1 && stat.size <= 1_048_576) return readFileSync(configPath, "utf8");
    } catch { /* Return one generic error, never provider output or local paths. */ }
    throw new HansonError("VALIDATION_ERROR", "Local vault configuration is missing or invalid.");
  }
  const original = readConfig();
  const current = () => {
    try { assertEligible(); return readConfig() === original; } catch { return false; }
  };
  let data: z.infer<typeof config>;
  try {
    data = config.parse(JSON.parse(original));
  } catch {
    throw new HansonError("VALIDATION_ERROR", "Local vault configuration is missing or invalid.");
  }
  const source = data.providers[input.vault];
  const scope = data.infisicalScope;
  if (!scope || !source || (source.kind !== "cli" && source.kind !== "infisical-api") || !isInfisicalProvider(input.vault, source)) {
    throw new HansonError("VALIDATION_ERROR", "Choose a configured local Infisical folder.");
  }
  const keys =
    source.kind === "infisical-api"
      ? await listScopedInfisicalApiKeys(home, source, scope)
      : await listKeys(source, scope);
  if (!keys.includes(input.key)) {
    throw new HansonError("VALIDATION_ERROR", "The key was not found in the configured folder. Check the device and refresh.");
  }
  assertEligible();
  if (readConfig() !== original) {
    throw new HansonError("VALIDATION_ERROR", "The vault configuration changed. Refresh before binding.");
  }

  let next: z.infer<typeof config>;
  if (kind === "login") {
    const loginMatches = data.logins.filter((entry) => {
      if (entry.flow !== "heuristic" || entry.profile !== input.profileId) return false;
      try {
        return parseCanonicalOrigin(entry.origin) === origin && entry.username.toLowerCase() === username!.toLowerCase();
      } catch {
        return false;
      }
    });
    if (
      loginMatches.length === 1 &&
      loginMatches.some(
        (entry) =>
          entry.passwordKey === input.key &&
          (entry.provider === input.vault || entry.providers?.includes(input.vault)),
      )
    ) {
      if (verifyLogin) throw new HansonError("VALIDATION_ERROR", "Use the existing login binding.");
      return { bound: true, created: false };
    }
    if (loginMatches.length > 0) {
      throw new HansonError("VALIDATION_ERROR", "A login binding already exists for this username and origin. Review the device configuration.");
    }
    next = config.parse({
      ...data,
      logins: [
        ...data.logins,
        {
          flow: "heuristic",
          profile: input.profileId,
          origin,
          provider: input.vault,
          username: username!,
          passwordKey: input.key,
          ...(label ? { label } : {}),
          projectId: scope.projectId,
          environment: scope.environment,
          folder: scope.folder,
        },
      ],
    });
  } else {
    const matches = (data.secrets ?? []).filter((entry) => {
      const providers = entry.providers ?? (entry.provider ? [entry.provider] : (data.providerOrder ?? []));
      if (entry.profile !== input.profileId || entry.secretKey !== input.key || !providers.includes(input.vault)) return false;
      try { return parseCanonicalOrigin(entry.origin) === origin; } catch { return false; }
    });
    if (matches.length === 1 && matches.some((entry) => entry.provider === input.vault && !entry.providers &&
      entry.projectId === scope.projectId && entry.environment === scope.environment &&
      entry.folder === scope.folder && entry.requiresConfirmation === true)) {
      return { bound: true, created: false };
    }
    if (matches.length > 0) {
      throw new HansonError("VALIDATION_ERROR", "A local binding already exists for this key and origin. Review the device configuration.");
    }
    next = config.parse({
      ...data,
      secrets: [...(data.secrets ?? []), {
        profile: input.profileId,
        origin,
        provider: input.vault,
        secretKey: input.key,
        ...(label ? { label } : {}),
        projectId: scope.projectId,
        environment: scope.environment,
        folder: scope.folder,
        requiresConfirmation: true,
      }],
    });
  }

  const content = JSON.stringify(next, null, 2) + "\n";
  if (Buffer.byteLength(content) > 1_048_576) {
    throw new HansonError("VALIDATION_ERROR", "Local vault configuration is too large to update.");
  }
  if (verifyLogin) {
    const { primaryName, sources } = resolveEnabledSourcesForEntry(data, [input.vault], undefined, scope, home);
    if (!username || kind !== "login" || primaryName !== input.vault || sources.length !== 1 || !current()) {
      throw new HansonError("FORBIDDEN", "Login is unavailable.");
    }
    const verified = await verifyLogin({
      kind: "login", username, origin, secretKey: input.key, sources,
      descriptor: { account_handle: randomUUID(), kind: "login", username, origin, vault: input.vault, label: username },
    }, current);
    if (!verified || !current()) throw new HansonError("FORBIDDEN", "Login was not verified. No binding saved.");
  }
  const temp = path.join(home, ".credential-providers-" + randomUUID() + ".tmp");
  try {
    writeFileSync(temp, content, { flag: "wx", mode: 0o600 });
    renameSync(temp, configPath);
    clearInfisicalApiTokenCache();
  } catch {
    throw new HansonError("INTERNAL_ERROR", "Could not save the local vault binding.");
  } finally {
    try { rmSync(temp, { force: true }); } catch { /* Best-effort cleanup. */ }
  }
  return { bound: true, created: true };
}

/**
 * CLI-oriented local vault binder supporting both scoped Infisical vaults (verifies key existence)
 * and any other configured local CLI/MCP vault provider (`1password`, `bitwarden`, custom bridges).
 */
export async function bindVaultEntryForCli(
  home: string,
  input: {
    profileId: string;
    origin: string;
    vault?: string;
    key: string;
    kind?: "secret" | "login";
    username?: string;
    label?: string;
  },
  assertEligible: () => void = () => {},
): Promise<{ bound: true; created: boolean; vault: string; kind: "secret" | "login"; origin: string }> {
  const origin = parseCanonicalOrigin(input.origin);
  if (!origin.startsWith("https://") || origin.includes("*") || (input.origin !== origin && input.origin !== origin + "/")) {
    throw new HansonError("VALIDATION_ERROR", "Use one exact HTTPS origin (no path, credentials, or wildcard).");
  }
  const configPath = path.join(home, "credential-providers.json");
  let data: z.infer<typeof config>;
  try {
    data = config.parse(JSON.parse(readFileSync(configPath, "utf8")));
  } catch {
    throw new HansonError("VALIDATION_ERROR", "No valid credential-providers.json found. Run hansonhub doctor --fix or hansonhub vault connect infisical first.");
  }
  const vaultName = input.vault?.trim() || data.providerOrder?.[0] || Object.keys(data.providers)[0];
  if (!vaultName || !data.providers[vaultName]) {
    throw new HansonError("VALIDATION_ERROR", `Vault provider "${vaultName ?? ""}" is not configured locally.`);
  }
  const source = data.providers[vaultName]!;
  const kind = input.kind ?? (input.username?.trim() ? "login" : "secret");

  // Reuse verified Infisical folder binding whenever the target provider is scoped Infisical.
  if ((source.kind === "cli" || source.kind === "infisical-api") && isInfisicalProvider(vaultName, source) && data.infisicalScope) {
    const res = await bindScopedInfisicalKey(
      home,
      {
        profileId: input.profileId,
        origin,
        vault: vaultName,
        key: input.key,
        kind,
        ...(input.username ? { username: input.username } : {}),
        ...(input.label ? { label: input.label } : {}),
      },
      undefined,
      assertEligible,
    );
    return { ...res, vault: vaultName, kind, origin };
  }

  if (!profileScope.safeParse(input.profileId).success || !input.key.trim() || input.key.startsWith("-")) {
    throw new HansonError("VALIDATION_ERROR", "Provide a valid profile ID (or *) and non-empty vault key.");
  }
  const username = input.username?.trim();
  const label = input.label?.trim();
  if (kind === "login" && (!username || username.length > 160)) {
    throw new HansonError("VALIDATION_ERROR", "Username or email (--username) is required for a login binding.");
  }
  assertEligible();

  let next: z.infer<typeof config>;
  if (kind === "login") {
    const exists = data.logins.some((entry) => {
      if (entry.flow !== "heuristic" || entry.profile !== input.profileId) return false;
      try {
        return parseCanonicalOrigin(entry.origin) === origin && entry.username.toLowerCase() === username!.toLowerCase();
      } catch {
        return false;
      }
    });
    if (exists) return { bound: true, created: false, vault: vaultName, kind, origin };
    next = config.parse({
      ...data,
      logins: [
        ...data.logins,
        {
          flow: "heuristic",
          profile: input.profileId,
          origin,
          provider: vaultName,
          username: username!,
          passwordKey: input.key.trim(),
          ...(label ? { label } : {}),
        },
      ],
    });
  } else {
    const exists = (data.secrets ?? []).some((entry) => {
      const providers = entry.providers ?? (entry.provider ? [entry.provider] : (data.providerOrder ?? []));
      if (entry.profile !== input.profileId || entry.secretKey !== input.key.trim() || !providers.includes(vaultName)) return false;
      try { return parseCanonicalOrigin(entry.origin) === origin; } catch { return false; }
    });
    if (exists) return { bound: true, created: false, vault: vaultName, kind, origin };
    next = config.parse({
      ...data,
      secrets: [
        ...(data.secrets ?? []),
        {
          profile: input.profileId,
          origin,
          provider: vaultName,
          secretKey: input.key.trim(),
          ...(label ? { label } : {}),
          requiresConfirmation: true,
        },
      ],
    });
  }

  const content = `${JSON.stringify(next, null, 2)}\n`;
  if (Buffer.byteLength(content) > 1_048_576) {
    throw new HansonError("VALIDATION_ERROR", "Local vault configuration is too large to update.");
  }
  const temp = path.join(home, ".credential-providers-" + randomUUID() + ".tmp");
  try {
    writeFileSync(temp, content, { flag: "wx", mode: 0o600 });
    renameSync(temp, configPath);
    clearInfisicalApiTokenCache();
  } catch {
    throw new HansonError("INTERNAL_ERROR", "Could not save the local vault binding.");
  } finally {
    try { rmSync(temp, { force: true }); } catch { /* Best-effort cleanup. */ }
  }
  return { bound: true, created: true, vault: vaultName, kind, origin };
}

export interface SyncedAccountVaultBindingRecord {
  id: string;
  profile_scope: string;
  origin: string;
  kind: "login" | "secret";
  flow: "heuristic" | "google";
  provider_hint?: string | null;
  username?: string | null;
  label?: string | null;
  secret_key: string;
  totp_key?: string | null;
  project_id?: string | null;
  environment?: string | null;
  folder?: string | null;
  requires_confirmation?: boolean;
  revoked_at?: string | null;
}

export interface SyncedAccountVaultCache {
  pairingIdentityHash: string | null;
  updatedAt: string | null;
  revokedIds: string[];
  bindings: SyncedAccountVaultBindingRecord[];
}

export interface WriteSyncedAccountVaultBindingsOptions {
  pairingIdentityHash?: string | null;
  updatedAt?: string;
  revokedIds?: readonly string[];
  /** When true, treat `records` as an authoritative snapshot from cloud (empty clears cache). */
  authoritative?: boolean;
}

/**
 * Compute the pre-v2 deterministic vault binding ID (omitting profile_scope and provider_hint)
 * so upgraded nodes can fence prior revocations and revoke superseded wildcard cloud rows.
 */
export function computeLegacyVaultBindingId(entry: {
  kind: "login" | "secret";
  origin: string;
  username?: string | null;
  secret_key: string;
  flow?: "heuristic" | "google";
}): string | null {
  let canonicalOrigin: string;
  try {
    canonicalOrigin = parseCanonicalOrigin(
      entry.kind === "login" && entry.flow === "google"
        ? "https://accounts.google.com"
        : entry.origin,
    );
  } catch {
    return null;
  }
  if (!canonicalOrigin.startsWith("https://")) return null;
  const parts =
    entry.kind === "login"
      ? ["login", canonicalOrigin, (entry.username ?? "").toLowerCase(), entry.secret_key]
      : ["secret", canonicalOrigin, entry.secret_key];
  return `avb_${createHash("sha256").update(parts.join("\0")).digest("hex").slice(0, 20)}`;
}

/**
 * Derive a secret-free SHA-256 hash identifying the current pairing (endpoint, nodeId, token digest).
 * Switching accounts or nodes changes this hash and invalidates stale cached vault bindings.
 */
export function computeVaultPairingIdentityHash(identity: {
  supabaseUrl?: string | null;
  nodeId: string;
  accessToken?: string | null;
}): string {
  const tokenDigest = identity.accessToken
    ? createHash("sha256").update(identity.accessToken).digest("hex")
    : "";
  return createHash("sha256")
    .update([identity.supabaseUrl ?? "", identity.nodeId, tokenDigest].join("\0"))
    .digest("hex")
    .slice(0, 32);
}

/**
 * Read the local synced account vault binding cache, normalizing both the current
 * `{ pairingIdentityHash, updatedAt, revokedIds, bindings }` envelope and legacy `{ logins, secrets }`.
 */
export function readSyncedAccountVaultCache(home: string): SyncedAccountVaultCache {
  const targetPath = path.join(home, "synced-account-vault-bindings.json");
  if (!existsSync(targetPath)) {
    return { pairingIdentityHash: null, updatedAt: null, revokedIds: [], bindings: [] };
  }
  try {
    const raw = JSON.parse(readFileSync(targetPath, "utf8")) as Record<string, unknown>;
    const pairingIdentityHash =
      typeof raw?.pairingIdentityHash === "string" && raw.pairingIdentityHash.length > 0
        ? raw.pairingIdentityHash
        : null;
    const updatedAt =
      typeof raw?.updatedAt === "string" && raw.updatedAt.length > 0 ? raw.updatedAt : null;
    const revokedIds = Array.isArray(raw?.revokedIds)
      ? raw.revokedIds.filter((id): id is string => typeof id === "string" && id.length > 0)
      : [];
    const bindings: SyncedAccountVaultBindingRecord[] = [];
    if (Array.isArray(raw?.bindings)) {
      for (const item of raw.bindings) {
        if (!item || typeof item !== "object") continue;
        const rec = item as SyncedAccountVaultBindingRecord;
        if (
          typeof rec.id !== "string" ||
          typeof rec.origin !== "string" ||
          !rec.origin.startsWith("https://") ||
          typeof rec.secret_key !== "string" ||
          !rec.secret_key ||
          !profileScope.safeParse(rec.profile_scope).success
        ) {
          continue;
        }
        bindings.push(rec);
      }
    }
    return { pairingIdentityHash, updatedAt, revokedIds, bindings };
  } catch {
    return { pairingIdentityHash: null, updatedAt: null, revokedIds: [], bindings: [] };
  }
}

/**
 * Extract ONLY non-secret vault binding metadata from local `credential-providers.json`
 * so paired nodes under the same HansOnHub account can share vault key mappings without
 * ever transmitting passwords, tokens, or TOTP seeds to the cloud.
 * Preserves explicit profile scopes and exports all rows (chunked into <=200 pages in sync.ts).
 */
export function readLocalVaultBindingsForCloudSync(home: string): SyncedAccountVaultBindingRecord[] {
  const configPath = path.join(home, "credential-providers.json");
  if (!existsSync(configPath)) return [];
  let data: z.infer<typeof config>;
  try {
    data = config.parse(JSON.parse(readFileSync(configPath, "utf8")));
  } catch {
    return [];
  }
  const rows: SyncedAccountVaultBindingRecord[] = [];
  const seen = new Set<string>();
  const scope = data.infisicalScope;
  const makeId = (parts: readonly (string | null | undefined)[]) =>
    `avb_${createHash("sha256").update(parts.map((p) => p ?? "").join("\0")).digest("hex").slice(0, 20)}`;

  for (const entry of data.logins) {
    if (entry.flow === "form") continue;
    if (!profileScope.safeParse(entry.profile).success) continue;
    let canonicalOrigin: string;
    try {
      canonicalOrigin = parseCanonicalOrigin(
        entry.flow === "google" ? "https://accounts.google.com" : entry.origin,
      );
    } catch {
      continue;
    }
    if (!canonicalOrigin.startsWith("https://")) continue;
    const providerHint = entry.provider ?? entry.providers?.[0] ?? data.providerOrder?.[0] ?? null;
    const id = makeId([
      "login",
      entry.profile,
      providerHint,
      canonicalOrigin,
      entry.username.toLowerCase(),
      entry.passwordKey,
    ]);
    if (seen.has(id)) continue;
    seen.add(id);
    rows.push({
      id,
      profile_scope: entry.profile,
      origin: canonicalOrigin,
      kind: "login",
      flow: entry.flow,
      provider_hint: providerHint,
      username: entry.username,
      label: entry.label ?? null,
      secret_key: entry.passwordKey,
      totp_key: entry.flow === "heuristic" ? (entry.totpKey ?? null) : null,
      project_id: entry.projectId ?? scope?.projectId ?? null,
      environment: entry.environment ?? scope?.environment ?? null,
      folder: entry.folder ?? scope?.folder ?? null,
      requires_confirmation: false,
    });
  }

  for (const entry of data.secrets ?? []) {
    if (!profileScope.safeParse(entry.profile).success) continue;
    let canonicalOrigin: string;
    try {
      canonicalOrigin = parseCanonicalOrigin(entry.origin);
    } catch {
      continue;
    }
    if (!canonicalOrigin.startsWith("https://")) continue;
    const providerHint = entry.provider ?? entry.providers?.[0] ?? data.providerOrder?.[0] ?? null;
    const id = makeId(["secret", entry.profile, providerHint, canonicalOrigin, entry.secretKey]);
    if (seen.has(id)) continue;
    seen.add(id);
    rows.push({
      id,
      profile_scope: entry.profile,
      origin: canonicalOrigin,
      kind: "secret",
      flow: "heuristic",
      provider_hint: providerHint,
      username: null,
      label: entry.label ?? null,
      secret_key: entry.secretKey,
      totp_key: null,
      project_id: entry.projectId ?? scope?.projectId ?? null,
      environment: entry.environment ?? scope?.environment ?? null,
      folder: entry.folder ?? scope?.folder ?? null,
      requires_confirmation: entry.requiresConfirmation === true,
    });
  }

  return rows;
}

/**
 * Atomically persist non-secret account-level vault bindings pulled from HansOnHub Cloud
 * into `synced-account-vault-bindings.json` (0600), leaving local `credential-providers.json` untouched.
 * Binds cached entries to `pairingIdentityHash`, records monotonic `revokedIds`, and clears
 * cached bindings when applying an authoritative empty snapshot.
 */
export function writeSyncedAccountVaultBindings(
  home: string,
  records: readonly SyncedAccountVaultBindingRecord[],
  options: WriteSyncedAccountVaultBindingsOptions = {},
): void {
  const revokedSet = new Set<string>(options.revokedIds ?? []);
  const bindings: SyncedAccountVaultBindingRecord[] = [];
  const logins: Array<Record<string, unknown>> = [];
  const secrets: Array<Record<string, unknown>> = [];

  for (const rec of records) {
    if (rec.revoked_at) {
      if (rec.id) revokedSet.add(rec.id);
      continue;
    }
    if (revokedSet.has(rec.id)) continue;
    if (!rec.origin.startsWith("https://") || !rec.secret_key) continue;
    // Fail closed: never widen an invalid or missing profile_scope to "*".
    if (!profileScope.safeParse(rec.profile_scope).success) continue;
    const scopeProfile = rec.profile_scope;
    const normalized: SyncedAccountVaultBindingRecord = {
      id: rec.id,
      profile_scope: scopeProfile,
      origin: rec.origin,
      kind: rec.kind,
      flow: rec.flow === "google" ? "google" : "heuristic",
      provider_hint: rec.provider_hint ?? null,
      username: rec.username ?? null,
      label: rec.label ?? null,
      secret_key: rec.secret_key,
      totp_key: rec.flow !== "google" ? (rec.totp_key ?? null) : null,
      project_id: rec.project_id ?? null,
      environment: rec.environment ?? null,
      folder: rec.folder ?? null,
      requires_confirmation: rec.requires_confirmation === true,
    };
    if (rec.kind === "login" && rec.username) {
      bindings.push(normalized);
      logins.push({
        flow: normalized.flow,
        profile: scopeProfile,
        ...(normalized.flow !== "google" ? { origin: rec.origin } : {}),
        ...(rec.provider_hint && name.safeParse(rec.provider_hint).success ? { provider: rec.provider_hint } : {}),
        username: rec.username,
        passwordKey: rec.secret_key,
        ...(rec.label ? { label: rec.label } : {}),
        ...(normalized.flow !== "google" && rec.totp_key ? { totpKey: rec.totp_key } : {}),
        ...(rec.project_id ? { projectId: rec.project_id } : {}),
        ...(rec.environment ? { environment: rec.environment } : {}),
        ...(rec.folder ? { folder: rec.folder } : {}),
      });
    } else if (rec.kind === "secret") {
      bindings.push(normalized);
      secrets.push({
        profile: scopeProfile,
        origin: rec.origin,
        ...(rec.provider_hint && name.safeParse(rec.provider_hint).success ? { provider: rec.provider_hint } : {}),
        secretKey: rec.secret_key,
        ...(rec.label ? { label: rec.label } : {}),
        ...(rec.project_id ? { projectId: rec.project_id } : {}),
        ...(rec.environment ? { environment: rec.environment } : {}),
        ...(rec.folder ? { folder: rec.folder } : {}),
        ...(rec.requires_confirmation ? { requiresConfirmation: true as const } : {}),
      });
    }
  }

  mkdirSync(home, { recursive: true, mode: 0o700 });
  const targetPath = path.join(home, "synced-account-vault-bindings.json");
  const sortedRevokedIds = [...revokedSet].sort();
  const nextPayloadObj = {
    pairingIdentityHash: options.pairingIdentityHash ?? null,
    updatedAt: options.updatedAt ?? null,
    revokedIds: sortedRevokedIds,
    bindings,
    logins,
    secrets,
  };
  const payload = `${JSON.stringify(nextPayloadObj, null, 2)}\n`;
  if (existsSync(targetPath)) {
    try {
      const existingRaw = JSON.parse(readFileSync(targetPath, "utf8")) as Record<string, unknown>;
      const sameContent =
        (existingRaw?.pairingIdentityHash ?? null) === nextPayloadObj.pairingIdentityHash &&
        JSON.stringify(existingRaw?.revokedIds ?? []) === JSON.stringify(sortedRevokedIds) &&
        JSON.stringify(existingRaw?.bindings ?? []) === JSON.stringify(bindings) &&
        JSON.stringify(existingRaw?.logins ?? []) === JSON.stringify(logins) &&
        JSON.stringify(existingRaw?.secrets ?? []) === JSON.stringify(secrets);
      if (sameContent) return;
    } catch {
      // Rewrite if unreadable.
    }
  }
  const temp = path.join(home, `.synced-vault-bindings-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, payload, { flag: "wx", mode: 0o600 });
    renameSync(temp, targetPath);
  } finally {
    try { rmSync(temp, { force: true }); } catch { /* Best-effort cleanup. */ }
  }
}

/**
 * Clear synced account vault bindings on disk (e.g., when switching accounts or nodes),
 * optionally keeping the new `pairingIdentityHash` and fresh `revokedIds`.
 */
export function clearSyncedAccountVaultBindings(
  home: string,
  options: { pairingIdentityHash?: string | null; updatedAt?: string; revokedIds?: readonly string[] } = {},
): void {
  writeSyncedAccountVaultBindings(home, [], {
    pairingIdentityHash: options.pairingIdentityHash ?? null,
    updatedAt: options.updatedAt,
    revokedIds: options.revokedIds ?? [],
    authoritative: true,
  });
}

