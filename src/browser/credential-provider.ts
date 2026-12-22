import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import { HansonError, parseCanonicalOrigin, type DetectedVaultSummary, type VaultAccountDescriptor } from "../contracts";
import { resolveKeychainBackend, type KeychainBackend, type VaultSecretKey } from "../core/config-store";

const name = z.string().regex(/^[a-zA-Z0-9_-]+$/);
const lookup = z.array(z.union([z.string().min(1), z.number().int().nonnegative()])).max(24);
const executable = z.string().refine(value => path.isAbsolute(value) && !/\.(cmd|bat)$/i.test(value));
const httpsApiUrl = z.string().url().refine((value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password &&
      !["localhost", "127.0.0.1", "::1"].includes(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}, "Infisical API URL must be a valid non-loopback HTTPS URL");
const transport = z.object({
  executable, args: z.array(z.string()).default([]),
  listArgs: z.array(z.string()).max(32).optional(),
  healthArgs: z.array(z.string().min(1).max(512)).min(1).max(16).optional(),
  checks: z.array(z.object({ path: lookup, equals: z.union([z.boolean(), z.string()]) }).strict()).default([]),
  valuePath: lookup,
  envAllowlist: z.array(z.string().regex(/^[A-Z0-9_]+$/)).max(16).optional(),
});
const infisicalApiProvider = z.object({
  kind: z.literal("infisical-api"),
  apiUrl: httpsApiUrl.default("https://app.infisical.com"),
  authMode: z.enum(["token", "universal_auth"]).default("token"),
  projectId: z.string().uuid(),
  environment: z.string().regex(/^[a-z0-9-]+$/),
  folder: z.string().startsWith("/").default("/browser"),
}).strict();
const provider = z.discriminatedUnion("kind", [
  transport.extend({ kind: z.literal("cli") }).strict(),
  transport.extend({
    kind: z.literal("mcp"), tool: z.string().min(1), input: z.record(z.string(), z.unknown()),
    valuePath: lookup.min(1),
  }).strict(),
  infisicalApiProvider,
]);
export { provider as LocalCredentialProviderSchema };
export type CredentialProvider = z.infer<typeof provider>;
type RuntimeCredentialProvider = CredentialProvider & { _homeDir?: string };

export type VaultPresetId = "infisical" | "1password" | "bitwarden" | "keepassxc";

export interface VaultPresetMetadata {
  id: VaultPresetId;
  label: string;
  binaryNames: readonly string[];
  defaultArgs: (options?: VaultPresetOptions) => string[];
  /** Optional CLI argument template that returns a 6-8 digit TOTP one-time code. */
  totpArgs?: (options?: VaultPresetOptions) => string[];
  valuePath: Array<string | number>;
}

export interface VaultPresetOptions {
  /** Infisical project ID (optional; falls back to CLI workspace context if omitted). */
  projectId?: string;
  /** Infisical environment slug (default: "prod"). */
  environment?: string;
  /** Infisical folder path (default: "/"). */
  folder?: string;
  /** KeePassXC .kdbx database path (required when building a KeePassXC preset). */
  databasePath?: string;
  /** KeePassXC optional keyfile path. */
  keyFilePath?: string;
}

export interface DetectedVaultProvider {
  id: VaultPresetId;
  label: string;
  executablePath: string;
  provider: CredentialProvider;
}

/**
 * Built-in local password manager presets.
 * All presets execute strictly on the local host machine with literal arguments (`shell: false`)
 * and never expose raw secrets to MCP clients, relays, or LLM prompts.
 */
export const VAULT_PRESETS: Readonly<Record<VaultPresetId, VaultPresetMetadata>> = {
  infisical: {
    id: "infisical",
    label: "Infisical",
    binaryNames: process.platform === "win32" ? ["infisical.exe", "infisical"] : ["infisical"],
    defaultArgs: (opts) => [
      "secrets",
      "get",
      "$key",
      "--plain",
      "--expand=false",
      "--silent",
      ...(opts?.projectId ? ["--projectId", opts.projectId] : []),
      ...(opts?.environment ? ["--env", opts.environment] : []),
      ...(opts?.folder ? ["--path", opts.folder] : []),
    ],
    valuePath: [],
  },
  "1password": {
    id: "1password",
    label: "1Password",
    binaryNames: process.platform === "win32" ? ["op.exe", "op"] : ["op"],
    defaultArgs: () => ["read", "$key", "--no-newline"],
    totpArgs: () => ["item", "get", "$key", "--otp"],
    valuePath: [],
  },
  bitwarden: {
    id: "bitwarden",
    label: "Bitwarden",
    binaryNames: process.platform === "win32" ? ["bw.exe", "bw"] : ["bw"],
    defaultArgs: () => ["get", "password", "$key"],
    totpArgs: () => ["get", "totp", "$key"],
    valuePath: [],
  },
  keepassxc: {
    id: "keepassxc",
    label: "KeePassXC",
    binaryNames:
      process.platform === "win32" ? ["keepassxc-cli.exe", "keepassxc-cli"] : ["keepassxc-cli"],
    defaultArgs: (opts) => [
      "show",
      "-a",
      "Password",
      "--quiet",
      ...(opts?.keyFilePath ? ["-k", opts.keyFilePath] : []),
      opts?.databasePath ?? "",
      "$key",
    ].filter((arg) => arg.length > 0),
    totpArgs: (opts) => [
      "show",
      "-t",
      "--quiet",
      ...(opts?.keyFilePath ? ["-k", opts.keyFilePath] : []),
      opts?.databasePath ?? "",
      "$key",
    ].filter((arg) => arg.length > 0),
    valuePath: [],
  },
};

/** Build a validated local CLI `CredentialProvider` from a built-in vault preset. */
export function buildVaultPresetProvider(
  presetId: VaultPresetId,
  executablePath: string,
  options?: VaultPresetOptions,
): Extract<CredentialProvider, { kind: "cli" }> {
  const meta = VAULT_PRESETS[presetId];
  return provider.parse({
    kind: "cli",
    executable: path.resolve(executablePath),
    args: meta.defaultArgs(options),
    checks: [],
    valuePath: meta.valuePath,
  }) as Extract<CredentialProvider, { kind: "cli" }>;
}

/** Build a TOTP-fetching `CredentialProvider` for built-in presets that support one-time codes (`op`, `bw`). */
export function buildVaultTotpProvider(
  presetId: VaultPresetId,
  executablePath: string,
  options?: VaultPresetOptions,
): Extract<CredentialProvider, { kind: "cli" }> | null {
  const meta = VAULT_PRESETS[presetId];
  if (!meta.totpArgs) return null;
  return provider.parse({
    kind: "cli",
    executable: path.resolve(executablePath),
    args: meta.totpArgs(options),
    checks: [],
    valuePath: meta.valuePath,
  }) as Extract<CredentialProvider, { kind: "cli" }>;
}

function resolveBinaryOnHost(binaryNames: readonly string[], extraPaths: readonly string[] = []): string | null {
  for (const bin of binaryNames) {
    try {
      const found = typeof Bun !== "undefined" && typeof Bun.which === "function" ? Bun.which(bin, { PATH: process.env.PATH }) : null;
      if (found && path.isAbsolute(found) && !/\.(cmd|bat)$/i.test(found) && existsSync(found)) {
        return path.resolve(found);
      }
    } catch {
      // Ignore PATH lookup errors.
    }
  }
  for (const candidate of extraPaths) {
    if (candidate && path.isAbsolute(candidate) && !/\.(cmd|bat)$/i.test(candidate) && existsSync(candidate)) {
      return path.resolve(candidate);
    }
  }
  return null;
}

/**
 * Auto-detect locally installed password manager CLIs (Infisical, 1Password, Bitwarden, KeePassXC).
 * Returns all detected providers so operators can bundle multiple vaults simultaneously.
 */
export function detectInstalledVaultProviders(
  options?: Partial<Record<VaultPresetId, VaultPresetOptions>>,
): DetectedVaultProvider[] {
  const detected: DetectedVaultProvider[] = [];
  const winExtras: Record<VaultPresetId, string[]> = {
    infisical: process.env.APPDATA
      ? [path.join(process.env.APPDATA, "npm", "node_modules", "@infisical", "cli", "bin", "infisical.exe")]
      : [],
    "1password": process.env.LOCALAPPDATA
      ? [path.join(process.env.LOCALAPPDATA, "Microsoft", "WinGet", "Links", "op.exe")]
      : [],
    bitwarden: [],
    keepassxc: ["C:\\Program Files\\KeePassXC\\keepassxc-cli.exe"],
  };
  const posixExtras: Record<VaultPresetId, string[]> = {
    infisical: ["/opt/homebrew/bin/infisical", "/usr/local/bin/infisical", "/usr/bin/infisical"],
    "1password": ["/opt/homebrew/bin/op", "/usr/local/bin/op", "/usr/bin/op"],
    bitwarden: ["/opt/homebrew/bin/bw", "/usr/local/bin/bw", "/usr/bin/bw"],
    keepassxc: [
      "/Applications/KeePassXC.app/Contents/MacOS/keepassxc-cli",
      "/opt/homebrew/bin/keepassxc-cli",
      "/usr/local/bin/keepassxc-cli",
      "/usr/bin/keepassxc-cli",
    ],
  };

  for (const presetId of ["1password", "bitwarden", "infisical", "keepassxc"] as const) {
    const meta = VAULT_PRESETS[presetId];
    const extras = process.platform === "win32" ? winExtras[presetId] : posixExtras[presetId];
    const resolved = resolveBinaryOnHost(meta.binaryNames, extras);
    if (!resolved) continue;
    try {
      detected.push({
        id: presetId,
        label: meta.label,
        executablePath: resolved,
        provider: buildVaultPresetProvider(presetId, resolved, options?.[presetId]),
      });
    } catch {
      // Skip invalid candidate paths safely.
    }
  }
  return detected;
}

const handleSchema = z.string().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/);

const bindingBase = z.object({
  profile: name,
  handle: handleSchema.optional(),
  label: z.string().min(1).max(120).optional(),
  provider: name.optional(),
  providers: z.array(name).min(1).max(8).optional(),
  username: z.string().min(1),
  passwordKey: z.string().min(1).max(512).regex(/^[^-\s\0][^\r\n\0]*$/),
  projectId: z.string().uuid().optional(),
  environment: z.string().regex(/^[a-z0-9-]+$/).optional(),
  folder: z.string().startsWith("/").optional(),
});

const googleLoginSchema = bindingBase
  .extend({ flow: z.literal("google"), username: z.string().email() })
  .strict();

const formLoginSchema = bindingBase
  .extend({
    flow: z.literal("form"),
    loginUrl: z.string().url().startsWith("https://"),
    usernameSelector: z.string().min(1),
    passwordSelector: z.string().min(1),
    accountSelector: z.string().min(1),
    nextSelector: z.string().min(1).optional(),
    submitSelector: z.string().min(1).optional(),
    totpKey: z.string().min(1).max(512).regex(/^[^-\s\0][^\r\n\0]*$/).optional(),
    totpSelector: z.string().min(1).optional(),
    unattended: z.boolean().default(false),
  })
  .strict();

const heuristicLoginSchema = bindingBase
  .extend({
    flow: z.literal("heuristic"),
    origin: z.string().url().startsWith("https://"),
    loginUrl: z.string().url().startsWith("https://").optional(),
    totpKey: z.string().min(1).max(512).regex(/^[^-\s\0][^\r\n\0]*$/).optional(),
    unattended: z.boolean().default(false),
  })
  .strict();

const secretBindingSchema = z
  .object({
    profile: name,
    origin: z.string().url().startsWith("https://"),
    handle: handleSchema.optional(),
    label: z.string().min(1).max(120).optional(),
    provider: name.optional(),
    providers: z.array(name).min(1).max(8).optional(),
    secretKey: z.string().min(1).max(512).regex(/^[^-\s\0][^\r\n\0]*$/),
    selector: z.string().min(1).optional(),
    requiresConfirmation: z.literal(true).optional(),
    projectId: z.string().uuid().optional(),
    environment: z.string().regex(/^[a-z0-9-]+$/).optional(),
    folder: z.string().startsWith("/").optional(),
  })
  .strict();

const infisicalScopeSchema = z
  .object({
    projectId: z.string().uuid(),
    environment: z.string().regex(/^[a-z0-9-]+$/).default("prod"),
    folder: z.string().startsWith("/").default("/hansonhub"),
  })
  .strict();

const config = z.object({
  providers: z.record(name, provider),
  /** Optional default fallback order across bundled local vault providers. */
  providerOrder: z.array(name).max(16).optional(),
  /** Optional HansOnHub Infisical project/folder scope for flat Infisical keys. */
  infisicalScope: infisicalScopeSchema.optional(),
  logins: z.array(z.discriminatedUnion("flow", [googleLoginSchema, formLoginSchema, heuristicLoginSchema])),
  secrets: z.array(secretBindingSchema).optional(),
}).strict();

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

  const matches = data.logins.filter((entry) => {
    if (entry.profile !== profile) return false;
    if (entry.flow === "google") return !origin;
    if (entry.flow === "form") return new URL(entry.loginUrl).origin === origin;
    return false;
  });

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
      const effectiveSrc = isInfisicalProvider(providerName, src)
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

function select(data: unknown, steps: (string | number)[]): unknown {
  for (const step of steps) {
    if (step === "$json" && typeof data === "string") data = JSON.parse(data);
    else if (data && typeof data === "object" && Object.hasOwn(data, step))
      data = (data as Record<string, unknown>)[step];
    else return undefined;
  }
  return data;
}

export function decodeCredential(source: CredentialProvider, data: unknown, key: string) {
  if (source.kind === "infisical-api") return;
  try {
    for (const check of source.checks) {
      if (select(data, check.path) !== (check.equals === "$key" ? key : check.equals)) return;
    }
    const value = select(data, source.valuePath);
    if (typeof value === "string" && value.length <= 8192 && /^[^\r\n\0]+$/.test(value)) return value;
  } catch {
    // Malformed JSON, messages and approval prompts are never fallback credentials.
  }
}

const DESKTOP_KEYRING_ENV_KEYS = new Set([
  "HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_RUNTIME_DIR",
  "DBUS_SESSION_BUS_ADDRESS",
  "SSH_AUTH_SOCK",
  "GNOME_KEYRING_CONTROL",
]);

function detectPresetForSource(source?: CredentialProvider): VaultPresetId | null {
  if (!source || source.kind !== "cli") return null;
  const base = path.basename(source.executable).toLowerCase();
  for (const preset of Object.values(VAULT_PRESETS)) {
    if (preset.binaryNames.includes(base)) return preset.id;
  }
  return null;
}

/**
 * Build a minimal, provider-isolated subprocess environment for local vault CLIs and MCP providers.
 * Never forwards Bitwarden, 1Password, or Infisical auth tokens to unrelated executables; custom CLI
 * and MCP providers only receive OS defaults plus any explicitly configured `envAllowlist` keys.
 */
export function buildVaultSubprocessEnv(
  source?: CredentialProvider,
  sourceEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
  const env: Record<string, string> = {
    ...getDefaultEnvironment(),
    NO_COLOR: "1",
  };
  const presetId = detectPresetForSource(source);
  const explicitAllow = new Set(source && source.kind !== "infisical-api" ? (source.envAllowlist ?? []) : []);

  if (presetId === "infisical") {
    env.INFISICAL_DISABLE_UPDATE_CHECK = "true";
  }

  for (const [k, v] of Object.entries(sourceEnv)) {
    if (typeof v !== "string" || v.length === 0) continue;
    if (explicitAllow.has(k)) {
      env[k] = v;
      continue;
    }
    if (presetId === "infisical" && (k.startsWith("INFISICAL_") || DESKTOP_KEYRING_ENV_KEYS.has(k))) {
      env[k] = v;
    } else if (presetId === "1password" && (k.startsWith("OP_") || DESKTOP_KEYRING_ENV_KEYS.has(k))) {
      env[k] = v;
    } else if (
      presetId === "bitwarden" &&
      (k === "BW_SESSION" || k === "BITWARDENCLI_APPDATA_DIR" || DESKTOP_KEYRING_ENV_KEYS.has(k))
    ) {
      env[k] = v;
    } else if (presetId === "keepassxc" && DESKTOP_KEYRING_ENV_KEYS.has(k)) {
      env[k] = v;
    }
  }
  return env;
}

function setOrAppendCliFlag(args: string[], flag: string, value: string): void {
  const eqPrefix = `${flag}=`;
  const idx = args.findIndex((a) => a === flag || a.startsWith(eqPrefix));
  if (idx >= 0) {
    if (args[idx]!.startsWith(eqPrefix)) {
      args[idx] = `${flag}=${value}`;
    } else if (idx + 1 < args.length) {
      args[idx + 1] = value;
    } else {
      args.push(value);
    }
    return;
  }
  args.push(flag, value);
}

/**
 * Inject effective Infisical `--projectId`, `--env`, and `--path` flags into a local CLI provider
 * so per-entry and root `infisicalScope` bindings actually scope `infisical secrets get`.
 */
export function applyInfisicalScopeToSource<T extends CredentialProvider>(
  source: T,
  rootScope: z.infer<typeof infisicalScopeSchema> | undefined,
  entryScope: { projectId?: string; environment?: string; folder?: string },
  homeDir?: string,
): T & { _homeDir?: string } {
  if (source.kind === "infisical-api") {
    return {
      ...source,
      projectId: entryScope.projectId ?? source.projectId ?? rootScope?.projectId ?? source.projectId,
      environment: entryScope.environment ?? source.environment ?? rootScope?.environment ?? source.environment,
      folder: entryScope.folder ?? source.folder ?? rootScope?.folder ?? source.folder,
      ...(homeDir ? { _homeDir: homeDir } : {}),
    } as T & { _homeDir?: string };
  }
  if (source.kind !== "cli") return source;
  const projectId = entryScope.projectId ?? rootScope?.projectId;
  const environment = entryScope.environment ?? rootScope?.environment;
  const folder = entryScope.folder ?? rootScope?.folder;
  if (!projectId && !environment && !folder) return source;
  const nextArgs = [...source.args];
  if (projectId) setOrAppendCliFlag(nextArgs, "--projectId", projectId);
  if (environment) setOrAppendCliFlag(nextArgs, "--env", environment);
  if (folder) setOrAppendCliFlag(nextArgs, "--path", folder);
  return { ...source, args: nextArgs } as T & { _homeDir?: string };
}

async function callProviderWithStatus(
  source: Extract<CredentialProvider, { kind: "mcp" }>,
  key: string,
): Promise<CredentialReadOutcome> {
  const client = new Client({ name: "hansonhub-local-login", version: "1.0.0" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: source.executable,
        args: source.args,
        env: buildVaultSubprocessEnv(source),
        stderr: "ignore",
      }),
      { timeout: 10000 },
    );
    // Replace complete scalar values only. No code evaluation, shell or string interpolation.
    const args = JSON.parse(JSON.stringify(source.input), (_, v: unknown) => (v === "$key" ? key : v));
    const result = await client.callTool({ name: source.tool, arguments: args }, undefined, { timeout: 15000 });
    if (result.isError) {
      const errText = JSON.stringify(result.content ?? "");
      return { locked: VAULT_LOCKED_PATTERN.test(errText) };
    }
    return { value: decodeCredential(source, result, key), locked: false };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    return { locked: VAULT_LOCKED_PATTERN.test(msg) };
  } finally {
    await client.close().catch(() => {});
  }
}

async function callProvider(source: Extract<CredentialProvider, { kind: "mcp" }>, key: string) {
  const outcome = await callProviderWithStatus(source, key);
  return outcome.value;
}

async function resolveInfisicalApiToken(
  homeDir: string | undefined,
  source: Extract<CredentialProvider, { kind: "infisical-api" }>,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<{ token?: string; locked: boolean }> {
  if (!homeDir) return { locked: true };
  const keychain = resolveKeychainBackend(homeDir);
  if (source.authMode === "token") {
    const token = keychain.getSecret("infisicalApiToken");
    return token ? { token, locked: false } : { locked: true };
  }
  const clientId = keychain.getSecret("infisicalClientId");
  const clientSecret = keychain.getSecret("infisicalClientSecret");
  if (!clientId || !clientSecret) return { locked: true };
  try {
    const res = await fetchImpl(new URL("/api/v1/auth/universal-auth/login", source.apiUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId, clientSecret }),
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status === 401 || res.status === 403) return { locked: true };
    if (!res.ok) return { locked: false };
    const body = (await res.json()) as { accessToken?: unknown };
    return typeof body.accessToken === "string" && body.accessToken.length > 0
      ? { token: body.accessToken, locked: false }
      : { locked: true };
  } catch {
    return { locked: false };
  }
}

async function readInfisicalApiSecret(
  source: Extract<RuntimeCredentialProvider, { kind: "infisical-api" }>,
  key: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<CredentialReadOutcome> {
  const auth = await resolveInfisicalApiToken(source._homeDir, source, fetchImpl);
  if (!auth.token) return { locked: auth.locked };
  try {
    const url = new URL(`/api/v3/secrets/raw/${encodeURIComponent(key)}`, source.apiUrl);
    url.searchParams.set("workspaceId", source.projectId);
    url.searchParams.set("environment", source.environment);
    url.searchParams.set("secretPath", source.folder);
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${auth.token}` },
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status === 401 || res.status === 403) return { locked: true };
    if (!res.ok) return { locked: false };
    const payload = (await res.json()) as { secret?: { secretValue?: unknown } };
    const value = payload?.secret?.secretValue;
    return typeof value === "string" && value.length > 0 ? { value, locked: false } : { locked: false };
  } catch {
    return { locked: false };
  }
}

async function listScopedInfisicalApiKeys(
  homeDir: string,
  source: Extract<CredentialProvider, { kind: "infisical-api" }>,
  scope?: z.infer<typeof infisicalScopeSchema>,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<string[]> {
  const auth = await resolveInfisicalApiToken(homeDir, source, fetchImpl);
  if (!auth.token) return [];
  try {
    const url = new URL("/api/v3/secrets/raw", source.apiUrl);
    url.searchParams.set("workspaceId", scope?.projectId ?? source.projectId);
    url.searchParams.set("environment", scope?.environment ?? source.environment);
    url.searchParams.set("secretPath", scope?.folder ?? source.folder);
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${auth.token}` },
      redirect: "error",
      signal: AbortSignal.timeout(6_000),
    });
    if (!res.ok) return [];
    const parsed = (await res.json()) as { secrets?: unknown[] };
    const rows = Array.isArray(parsed?.secrets) ? parsed.secrets : [];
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

export async function readCredential(source: RuntimeCredentialProvider, key: string): Promise<string | undefined> {
  if (process.env.DEBUG || process.env.PWDEBUG) return;
  try {
    if (source.kind === "infisical-api") {
      return (await readInfisicalApiSecret(source, key)).value;
    }
    if (source.kind === "mcp") return await callProvider(source, key);
    const args = source.args.map(arg => arg === "$key" ? key : arg);
    const { stdout } = await promisify(execFile)(source.executable, args, {
      env: buildVaultSubprocessEnv(source), timeout: 10000, windowsHide: true, maxBuffer: 65536, shell: false,
    });
    return decodeCredential(source, stdout.replace(/\r?\n$/, ""), key);
  } catch {
    // Subprocess errors can contain stdout, stderr and tool results.
    return undefined;
  }
}

/**
 * Query multiple bundled local credential providers in priority order, returning the first
 * valid secret without leaking errors or credentials outside the local host.
 */
export async function readCredentialFromProviders(
  sources: readonly CredentialProvider[],
  key: string,
): Promise<string | undefined> {
  for (const source of sources) {
    const value = await readCredential(source, key);
    if (value !== undefined) {
      return value;
    }
  }
  return undefined;
}

const TOTP_CODE_PATTERN = /^\d{6,8}$/;

function deriveTotpProvider(source: CredentialProvider): CredentialProvider | null {
  if (source.kind !== "cli") return null;
  // Respect an explicitly configured TOTP command (`--otp` / `get totp` / `show -t`) as-is.
  if (
    source.args.includes("--otp") ||
    (source.args.includes("get") && source.args.includes("totp")) ||
    (source.args.includes("show") && source.args.includes("-t"))
  ) {
    return source;
  }
  const base = path.basename(source.executable).toLowerCase();
  if (base === "op" || base === "op.exe") {
    return buildVaultTotpProvider("1password", source.executable);
  }
  if (base === "bw" || base === "bw.exe") {
    return buildVaultTotpProvider("bitwarden", source.executable);
  }
  if (base === "keepassxc-cli" || base === "keepassxc-cli.exe") {
    const keyFileIdx = source.args.indexOf("-k");
    const keyFilePath = keyFileIdx >= 0 ? source.args[keyFileIdx + 1] : undefined;
    const dbArg = source.args.find((a) => /\.kdbx$/i.test(a));
    return buildVaultTotpProvider("keepassxc", source.executable, {
      databasePath: dbArg,
      keyFilePath,
    });
  }
  return null;
}

/**
 * Fetch a 6-8 digit TOTP one-time code from a local CLI vault (`op item get <key> --otp`
 * or `bw get totp <key>`). Rejects any non-numeric output so prompts or errors are never filled.
 */
export async function readTotpCode(source: CredentialProvider, key: string): Promise<string | undefined> {
  const totpSource = deriveTotpProvider(source);
  if (!totpSource) return undefined;
  const raw = await readCredential(totpSource, key);
  const cleaned = raw?.trim();
  return cleaned && TOTP_CODE_PATTERN.test(cleaned) ? cleaned : undefined;
}

/** Query bundled local vault providers in order for a valid 6-8 digit TOTP code. */
export async function readTotpFromProviders(
  sources: readonly CredentialProvider[],
  key: string,
): Promise<string | undefined> {
  for (const source of sources) {
    const code = await readTotpCode(source, key);
    if (code !== undefined) {
      return code;
    }
  }
  return undefined;
}

const VAULT_LOCKED_PATTERN =
  /vault\s+is\s+locked|locked|not\s+(?:signed|logged)\s+in|account\s+is\s+not\s+signed\s+in|please\s+(?:sign\s+in|login)|login\s+required|unauthenticated|unauthorized|token\s+(?:expired|invalid|missing)|invalid\s+(?:token|credentials)|session\s+(?:expired|missing|invalid)|re-authenticate|bw\s+unlock|op\s+signin|infisical\s+login|master\s+password|enter\s+password\s+to\s+unlock|failed\s+to\s+read\s+password|unable\s+to\s+open\s+the\s+database|authentication\s+required/i;

export interface CredentialReadOutcome {
  value?: string;
  locked: boolean;
}

const INTERACTIVE_PROMPT_VAULT_BINARIES = new Set([
  "keepassxc-cli",
  "keepassxc-cli.exe",
  "bw",
  "bw.exe",
  "op",
  "op.exe",
]);

/**
 * Read a credential from a local provider while classifying vault-locked / unauthenticated
 * subprocess failures without ever leaking stderr, stdout, or secret values.
 */
export async function readCredentialWithStatus(
  source: RuntimeCredentialProvider,
  key: string,
): Promise<CredentialReadOutcome> {
  if (process.env.DEBUG || process.env.PWDEBUG) return { locked: false };
  try {
    if (source.kind === "infisical-api") {
      return await readInfisicalApiSecret(source, key);
    }
    if (source.kind === "mcp") {
      return await callProviderWithStatus(source, key);
    }
    const args = source.args.map((arg) => (arg === "$key" ? key : arg));
    const { stdout } = await promisify(execFile)(source.executable, args, {
      env: buildVaultSubprocessEnv(source),
      timeout: 10000,
      windowsHide: true,
      maxBuffer: 65536,
      shell: false,
    });
    const decoded = decodeCredential(source, stdout.replace(/\r?\n$/, ""), key);
    return { value: decoded, locked: false };
  } catch (err) {
    const errObj = err as { stderr?: unknown; stdout?: unknown; message?: unknown; killed?: boolean } | null;
    const diagnostic = `${typeof errObj?.stderr === "string" ? errObj.stderr : ""} ${
      typeof errObj?.message === "string" ? errObj.message : ""
    }`;
    if (VAULT_LOCKED_PATTERN.test(diagnostic)) {
      return { locked: true };
    }
    // Interactive CLIs (keepassxc-cli, bw, op) that hang waiting on a master-password prompt time out with killed=true.
    if (
      source.kind === "cli" &&
      errObj?.killed === true &&
      INTERACTIVE_PROMPT_VAULT_BINARIES.has(path.basename(source.executable).toLowerCase())
    ) {
      return { locked: true };
    }
    return { locked: false };
  }
}

/** Query bundled local credential providers in priority order, preserving `vault_locked` detection. */
export async function readCredentialFromProvidersWithStatus(
  sources: readonly CredentialProvider[],
  key: string,
): Promise<CredentialReadOutcome> {
  let sawLocked = false;
  for (const source of sources) {
    const res = await readCredentialWithStatus(source, key);
    if (res.value !== undefined) {
      return { value: res.value, locked: false };
    }
    if (res.locked) {
      sawLocked = true;
    }
  }
  return { locked: sawLocked };
}

function isInfisicalProvider(providerName: string, source: CredentialProvider): boolean {
  if (source.kind === "infisical-api") return true;
  if (providerName.toLowerCase().includes("infisical")) return true;
  if (source.kind === "cli") {
    const base = path.basename(source.executable).toLowerCase();
    return base === "infisical" || base === "infisical.exe";
  }
  return false;
}

function hasScopedInfisicalBinding(
  source: CredentialProvider,
  rootScope: z.infer<typeof infisicalScopeSchema> | undefined,
  entryScope: { projectId?: string; folder?: string },
): boolean {
  if (source.kind === "infisical-api") return Boolean(source.projectId && source.folder);
  if (entryScope.projectId && entryScope.folder) return true;
  if (rootScope?.projectId && rootScope.folder) return true;
  if (source.kind === "cli") {
    const hasProject = source.args.includes("--projectId");
    const hasPath = source.args.includes("--path");
    if (hasProject && hasPath) return true;
  }
  return false;
}

function resolveEnabledSourcesForEntry(
  data: z.infer<typeof config>,
  requestedProviderNames: readonly string[],
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
  entryScope?: { projectId?: string; environment?: string; folder?: string },
  home?: string,
): { primaryName?: string; sources: CredentialProvider[] } {
  const disabledVaultIds = new Set(
    (vaultControls ?? []).filter((v) => v.enabled === false).map((v) => v.id.toLowerCase()),
  );
  const sources: CredentialProvider[] = [];
  const seen = new Set<string>();
  let primaryName: string | undefined;

  for (const providerName of requestedProviderNames) {
    if (seen.has(providerName)) continue;
    seen.add(providerName);
    if (disabledVaultIds.has(providerName.toLowerCase())) continue;
    if (!Object.hasOwn(data.providers, providerName)) continue;
    const src = data.providers[providerName];
    if (!src) continue;
    if (src.kind === "cli") {
      const binary = path.basename(src.executable).toLowerCase();
      if (
        Object.values(VAULT_PRESETS).some(
          (preset) => disabledVaultIds.has(preset.id) && preset.binaryNames.includes(binary),
        )
      ) {
        continue;
      }
    }
    // Enforce strict HansOnHub project/folder scoping for flat Infisical keys.
    if (
      isInfisicalProvider(providerName, src) &&
      !hasScopedInfisicalBinding(src, data.infisicalScope, entryScope ?? {})
    ) {
      continue;
    }
    const effectiveSrc = isInfisicalProvider(providerName, src)
      ? applyInfisicalScopeToSource(src, data.infisicalScope, entryScope ?? {}, home)
      : src;
    primaryName ??= providerName;
    sources.push(effectiveSrc);
  }
  return { primaryName, sources };
}

export interface ResolvedVaultBinding {
  descriptor: VaultAccountDescriptor;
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

const GOOGLE_IDP_ORIGIN = "https://accounts.google.com";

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

export function resolveIdpOriginsForOrigin(canonicalOrigin: string): string[] {
  try {
    const parsed = new URL(canonicalOrigin);
    if (parsed.protocol !== "https:" || parsed.port !== "") return [];
    const host = parsed.hostname.toLowerCase();
    if (host === "google.com" || (host.endsWith(".google.com") && host !== "accounts.google.com")) {
      return [GOOGLE_IDP_ORIGIN];
    }
    if (
      host === "microsoft.com" ||
      host.endsWith(".microsoft.com") ||
      host.endsWith(".office.com") ||
      host.endsWith(".office365.com") ||
      (host.endsWith(".live.com") && host !== "login.live.com")
    ) {
      return ["https://login.microsoftonline.com", "https://login.live.com"];
    }
    if (host === "yahoo.com" || (host.endsWith(".yahoo.com") && host !== "login.yahoo.com")) {
      return ["https://login.yahoo.com"];
    }
    if (host === "icloud.com" || host.endsWith(".icloud.com") || host === "apple.com" || host.endsWith(".apple.com")) {
      return ["https://idmsa.apple.com", "https://appleid.apple.com"].filter(
        (origin) => origin !== canonicalOrigin,
      );
    }
  } catch {
    // Ignore malformed origins.
  }
  return [];
}

function computeStableHandle(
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

function computeBindingFingerprint(parts: readonly (string | undefined | null)[]): string {
  return createHash("sha256")
    .update(parts.map((p) => p ?? "").join("\0"))
    .digest("hex")
    .slice(0, 24);
}

function loadOriginBoundEntries(
  home: string,
  profile: string,
  originInput: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
): ResolvedVaultBinding[] {
  let canonicalOrigin: string;
  try {
    canonicalOrigin = parseCanonicalOrigin(originInput);
  } catch {
    return [];
  }
  // All origin-bound credential lookups require HTTPS destinations.
  if (!canonicalOrigin.startsWith("https://")) return [];

  const idpOrigins = resolveIdpOriginsForOrigin(canonicalOrigin);
  const results: ResolvedVaultBinding[] = [];
  const seenHandles = new Set<string>();
  const duplicateHandles = new Set<string>();
  const explicitGoogleUserKeys = new Set<string>();
  try {
    const raw = readFileSync(path.join(home, "credential-providers.json"), "utf8");
    const data = config.parse(JSON.parse(raw));

    // Track explicit heuristic/form Google bindings so legacy flow:"google" entries do not collide as duplicates.
    for (const entry of data.logins) {
      if (entry.profile !== profile || entry.flow === "google") continue;
      try {
        const entryOrigin = parseCanonicalOrigin(entry.flow === "form" ? entry.loginUrl : entry.origin);
        if (entryOrigin === GOOGLE_IDP_ORIGIN) {
          explicitGoogleUserKeys.add(`${entry.username.toLowerCase()}\0${entry.passwordKey}`);
        }
      } catch {
        // Ignore invalid origin.
      }
    }

    for (const entry of data.logins) {
      if (entry.profile !== profile) continue;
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
      const isDirectMatch = entryOrigin === canonicalOrigin;
      const isIdpMatch = !isDirectMatch && idpOrigins.includes(entryOrigin);
      if (!isDirectMatch && !isIdpMatch) continue;

      const requested =
        entry.providers && entry.providers.length > 0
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
      const handleKey = `login:${handle}`;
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
        origin: entryOrigin,
        kind: "login",
        ...(isIdpMatch ? { scope: "idp_bound" as const } : {}),
      };
      results.push({
        descriptor,
        fingerprint,
        kind: "login",
        origin: entryOrigin,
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
      });
    }

    let secretDisplayIdx = 0;
    for (const entry of data.secrets ?? []) {
      if (entry.profile !== profile) continue;
      let entryOrigin: string;
      try {
        entryOrigin = parseCanonicalOrigin(entry.origin);
      } catch {
        continue;
      }
      if (entryOrigin !== canonicalOrigin) continue;

      const requested =
        entry.providers && entry.providers.length > 0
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
        computeStableHandle("secret", primaryName, canonicalOrigin, [
          entry.secretKey,
          entry.selector,
          entry.projectId,
          entry.environment,
          entry.folder,
        ]);
      const handleKey = `secret:${handle}`;
      if (seenHandles.has(handleKey)) {
        duplicateHandles.add(handleKey);
        continue;
      }
      seenHandles.add(handleKey);

      const fingerprint = computeBindingFingerprint([
        "secret",
        canonicalOrigin,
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
        label: entry.label ?? `Secret #${secretDisplayIdx} (${primaryName})`,
        username: null,
        origin: canonicalOrigin,
        kind: "secret",
        ...(entry.requiresConfirmation ? { requires_confirmation: true } : {}),
      };
      results.push({
        descriptor,
        fingerprint,
        kind: "secret",
        origin: canonicalOrigin,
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

  // Drop any ambiguous duplicate handles fail-closed.
  return duplicateHandles.size > 0
    ? results.filter((item) => !duplicateHandles.has(`${item.kind}:${item.descriptor.account_handle}`))
    : results;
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

const SAFE_VAULT_KEY_NAME = /^[a-zA-Z0-9_.-]{1,128}$/;

/**
 * List ONLY non-secret key names from a configured HansOnHub-scoped Infisical folder.
 * Secret values returned by the CLI are discarded immediately in-process and never leave the host.
 */
async function listScopedInfisicalFolderKeys(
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
    const { stdout } = await promisify(execFile)(source.executable, args, {
      env: buildVaultSubprocessEnv(source),
      timeout: 6_000,
      windowsHide: true,
      maxBuffer: 262_144,
      shell: false,
    });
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
  if (!data.infisicalScope) return [];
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
  const scopedSource = applyInfisicalScopeToSource(rawSource, data.infisicalScope, {}, home);
  const keys =
    rawSource.kind === "infisical-api"
      ? await listScopedInfisicalApiKeys(home, rawSource, data.infisicalScope)
      : await listScopedInfisicalFolderKeys(rawSource, data.infisicalScope);
  return keys.map((secretKey) => {
    const handle = computeStableHandle("secret", providerName, data.infisicalScope!.folder, [
      "vault_folder",
      secretKey,
      data.infisicalScope!.projectId,
      data.infisicalScope!.environment,
    ]);
    const fingerprint = computeBindingFingerprint([
      "vault_folder",
      canonicalOrigin,
      providerName,
      handle,
      secretKey,
      data.infisicalScope!.projectId,
      data.infisicalScope!.environment,
      data.infisicalScope!.folder,
      JSON.stringify([scopedSource]),
    ]);
    const descriptor: VaultAccountDescriptor = {
      account_handle: handle,
      vault: providerName,
      label: `${secretKey} (${data.infisicalScope!.folder})`,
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

export async function listVaultAccountsAsync(
  home: string,
  profile: string,
  origin: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
): Promise<VaultAccountDescriptor[]> {
  const bound = listVaultAccounts(home, profile, origin, vaultControls);
  const [folderBindings, customListed] = await Promise.all([
    loadScopedVaultFolderBindings(home, origin, vaultControls),
    listCustomCliDescriptors(home, origin, vaultControls),
  ]);
  const seenHandles = new Set(bound.map((item) => item.account_handle));
  const extra: VaultAccountDescriptor[] = [];
  for (const item of [...folderBindings.map((b) => b.descriptor), ...customListed]) {
    if (!seenHandles.has(item.account_handle)) {
      seenHandles.add(item.account_handle);
      extra.push(item);
    }
  }
  return [...bound, ...extra];
}

/**
 * Resolve a vault handle from origin-bound, IdP-bound, or scoped vault-folder descriptors.
 */
export async function resolveVaultBindingByHandleAsync(
  home: string,
  profile: string,
  origin: string,
  handle: string,
  kind: "login" | "secret",
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
): Promise<ResolvedVaultBinding | null> {
  const direct = resolveVaultBindingByHandle(home, profile, origin, handle, kind, vaultControls);
  if (direct) return direct;
  if (kind === "secret") {
    const folderBindings = await loadScopedVaultFolderBindings(home, origin, vaultControls);
    return folderBindings.find((item) => item.descriptor.account_handle === handle) ?? null;
  }
  return null;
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
  } catch {
    throw new HansonError("INTERNAL_ERROR", "Could not save local Infisical CLI scope.");
  } finally {
    try { rmSync(temp, { force: true }); } catch { /* Best-effort cleanup. */ }
  }
  return { configured: true, folder: scope.folder };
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
): Promise<{ bound: true; created: boolean }> {
  const origin = parseCanonicalOrigin(input.origin);
  if (!origin.startsWith("https://") || origin.includes("*") || (input.origin !== origin && input.origin !== origin + "/")) {
    throw new HansonError("VALIDATION_ERROR", "Use the exact HTTPS origin (no path, credentials, or wildcard).");
  }
  if (!name.safeParse(input.profileId).success || !name.safeParse(input.vault).success ||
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
  const temp = path.join(home, ".credential-providers-" + randomUUID() + ".tmp");
  try {
    writeFileSync(temp, content, { flag: "wx", mode: 0o600 });
    renameSync(temp, configPath);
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

  if (!name.safeParse(input.profileId).success || !input.key.trim() || input.key.startsWith("-")) {
    throw new HansonError("VALIDATION_ERROR", "Provide a valid profile ID and non-empty vault key.");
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
  } catch {
    throw new HansonError("INTERNAL_ERROR", "Could not save the local vault binding.");
  } finally {
    try { rmSync(temp, { force: true }); } catch { /* Best-effort cleanup. */ }
  }
  return { bound: true, created: true, vault: vaultName, kind, origin };
}

/**
 * Inspect honest local readiness of built-in and custom vaults without blocking on network calls.
 * Distinguishes `not_installed`, `needs_setup`, and `ready` (with mapped account counts).
 */
export function inspectVaultHealth(home: string): DetectedVaultSummary[] {
  const detectedMap = new Map(detectInstalledVaultProviders().map((item) => [item.id, item]));
  let parsedConfig: z.infer<typeof config> | null = null;
  try {
    const filePath = path.join(home, "credential-providers.json");
    if (existsSync(filePath)) {
      parsedConfig = config.parse(JSON.parse(readFileSync(filePath, "utf8")));
    }
  } catch {
    parsedConfig = null;
  }

  const countMappingsForProvider = (providerNames: Set<string>): number => {
    if (!parsedConfig) return 0;
    let count = 0;
    for (const login of parsedConfig.logins) {
      const names = login.providers ?? (login.provider ? [login.provider] : (parsedConfig.providerOrder ?? []));
      if (names.some((n) => providerNames.has(n))) count += 1;
    }
    for (const secret of parsedConfig.secrets ?? []) {
      const names = secret.providers ?? (secret.provider ? [secret.provider] : (parsedConfig.providerOrder ?? []));
      if (names.some((n) => providerNames.has(n))) count += 1;
    }
    return count;
  };

  const presetSummaries: DetectedVaultSummary[] = [];
  const matchedConfigProviders = new Set<string>();

  for (const presetId of ["infisical", "1password", "bitwarden", "keepassxc"] as const) {
    const meta = VAULT_PRESETS[presetId];
    const detected = detectedMap.get(presetId);
    const matchingNames = new Set<string>();
    if (parsedConfig) {
      for (const [providerName, src] of Object.entries(parsedConfig.providers)) {
        const base = src.kind === "infisical-api" ? "" : path.basename(src.executable).toLowerCase();
        if (
          providerName.toLowerCase() === presetId ||
          (presetId === "infisical" && src.kind === "infisical-api") ||
          (src.kind === "cli" && meta.binaryNames.includes(base))
        ) {
          matchingNames.add(providerName);
          matchedConfigProviders.add(providerName);
        }
      }
    }

    const installed = Boolean(detected) || matchingNames.size > 0;
    const mappedCount = countMappingsForProvider(matchingNames);
    const hasInfisicalScope =
      presetId === "infisical"
        ? Boolean(
            parsedConfig?.infisicalScope ||
              Array.from(matchingNames).some((name) => {
                const src = parsedConfig?.providers[name];
                return src ? hasScopedInfisicalBinding(src, parsedConfig?.infisicalScope, {}) : false;
              }) ||
              mappedCount > 0,
          )
        : true;
    const configured = matchingNames.size > 0 && hasInfisicalScope;
    const state = !installed
      ? "not_installed"
      : configured && (mappedCount > 0 || (presetId === "infisical" && Boolean(parsedConfig?.infisicalScope)))
        ? "ready"
        : "needs_setup";
    const setupHint =
      state === "needs_setup"
        ? presetId === "infisical"
          ? "Run hansonhub doctor --fix and set infisicalScope in credential-providers.json"
          : "Run hansonhub doctor --fix or bind an account in credential-providers.json"
        : undefined;

    presetSummaries.push({
      id: presetId,
      label: meta.label,
      installed,
      state,
      configured,
      mappedCount,
      ...(setupHint ? { setupHint } : {}),
    });
  }

  // Surface configured custom CLI/MCP vaults (e.g. local-vault via Executor) honestly.
  if (parsedConfig) {
    for (const [providerName, src] of Object.entries(parsedConfig.providers)) {
      if (matchedConfigProviders.has(providerName)) continue;
      const installed = src.kind === "infisical-api" ? true : existsSync(src.executable);
      const mappedCount = countMappingsForProvider(new Set([providerName]));
      const state = !installed ? "not_installed" : mappedCount > 0 ? "ready" : "needs_setup";
      presetSummaries.push({
        id: providerName,
        label: providerName,
        installed,
        state,
        configured: true,
        mappedCount,
        custom: true,
      });
    }
  }

  return presetSummaries;
}

type VaultProbeResult = NonNullable<DetectedVaultSummary["verification"]>;
type VaultCliProbe = (
  source: Extract<CredentialProvider, { kind: "cli" }>, args: readonly string[],
) => Promise<string>;

const customVaultHealthSchema = z.object({
  status: z.enum(["verified", "locked", "disconnected"]),
}).strict();

const runVaultHealthCommand: VaultCliProbe = async (src, args) => {
  const { stdout } = await promisify(execFile)(src.executable, [...args], {
    env: buildVaultSubprocessEnv(src),
    timeout: 2_000,
    maxBuffer: 8_192,
    windowsHide: true,
    shell: false,
  });
  return stdout;
};

/** Parse categorical session state from `infisical profile list --silent` without leaking profile details. */
function parseInfisicalProfileListStatus(stdout: string): VaultProbeResult {
  const lines = stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^CURRENT\b/i.test(line));
  if (lines.length === 0) return "disconnected";
  const currentLine = lines.find((line) => line.startsWith("*")) ?? (lines.length === 1 ? lines[0] : undefined);
  if (!currentLine) return "disconnected";
  if (/\bactive\b/i.test(currentLine)) return "verified";
  if (/\bexpired\b/i.test(currentLine)) return "locked";
  return "disconnected";
}

/** Probe Infisical Direct API credentials without retaining or returning secret values. */
async function probeInfisicalApiHealth(
  home: string,
  source: Extract<CredentialProvider, { kind: "infisical-api" }>,
  fetchImpl: typeof fetch,
): Promise<VaultProbeResult> {
  const auth = await resolveInfisicalApiToken(home, source, fetchImpl);
  if (!auth.token) return auth.locked ? "locked" : "disconnected";
  try {
    const url = new URL("/api/v3/secrets/raw", source.apiUrl);
    url.searchParams.set("workspaceId", source.projectId);
    url.searchParams.set("environment", source.environment);
    url.searchParams.set("secretPath", source.folder);
    const res = await fetchImpl(url, {
      method: "GET",
      headers: { Authorization: `Bearer ${auth.token}` },
      redirect: "error",
      signal: AbortSignal.timeout(4_000),
    });
    if (res.status === 401 || res.status === 403) return "locked";
    return res.ok ? "verified" : "disconnected";
  } catch {
    return "disconnected";
  }
}

/**
 * Check only configured local vault providers. Built-in Bitwarden (`status`), Infisical CLI
 * (`profile list --silent`), and Infisical Direct API run non-secret probes; custom scripts enable
 * health checks via immutable operator-configured `healthArgs`. No secret values or raw diagnostic
 * output can enter this path. Other providers remain unverified, not authenticated.
 */
export async function verifyVaultHealth(
  home: string,
  summaries: readonly DetectedVaultSummary[],
  run: VaultCliProbe = runVaultHealthCommand,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<DetectedVaultSummary[]> {
  let settings: z.infer<typeof config> | null = null;
  try {
    const file = path.join(home, "credential-providers.json");
    const stat = lstatSync(file);
    if (stat.isFile() && stat.size <= 1_048_576) {
      settings = config.parse(JSON.parse(readFileSync(file, "utf8")));
    }
  } catch { /* Absent or invalid config is never authenticated. */ }

  let remaining = 4;
  return Promise.all(summaries.map(async (summary) => {
    const candidates = Object.entries(settings?.providers ?? {}).filter(([id, src]) =>
      summary.custom ? id === summary.id
        : id.toLowerCase() === summary.id || detectPresetForSource(src) === summary.id ||
          (src.kind === "infisical-api" && summary.id === "infisical"));
    const [, source] = candidates.length === 1 ? candidates[0] ?? [] : [];
    let verification: VaultProbeResult = "unverified";
    if (!source || !summary.configured) return { ...summary, verification };
    if (source.kind === "infisical-api" && summary.id === "infisical") {
      if (remaining === 0) return { ...summary, verification };
      remaining -= 1;
      verification = await probeInfisicalApiHealth(home, source, fetchImpl);
      return {
        ...summary,
        verification,
        ...(verification === "locked" || verification === "disconnected" ? {
          state: verification === "locked" ? "locked" : "needs_setup",
          setupHint: verification === "locked"
            ? "Check or rotate the Infisical Direct API credentials in the local Guest Console."
            : "Check network connectivity to the configured Infisical API host.",
        } : {}),
      };
    }
    if (source.kind !== "cli") return { ...summary, verification };
    const isBitwarden = detectPresetForSource(source) === "bitwarden" && summary.id === "bitwarden";
    const isInfisicalCli = detectPresetForSource(source) === "infisical" && summary.id === "infisical";
    const args = isBitwarden ? ["status"] : isInfisicalCli ? ["profile", "list", "--silent"] : source.healthArgs;
    if (!args?.length || remaining === 0) return { ...summary, verification };
    remaining -= 1;
    try {
      if (!existsSync(source.executable)) verification = "disconnected";
      else if (isInfisicalCli) {
        // Parse only active/expired session status; never surface emails, orgs, or domains.
        verification = parseInfisicalProfileListStatus(await run(source, args));
      } else {
        const json: unknown = JSON.parse(await run(source, args));
        if (isBitwarden) {
          // Return only the state, never server URL, email, user ID or raw output.
          const state = z.object({ status: z.enum(["unlocked", "locked", "unauthenticated"]) }).safeParse(json);
          if (state.success) verification = state.data.status === "unlocked" ? "verified"
            : state.data.status === "locked" ? "locked" : "disconnected";
        } else {
          const state = customVaultHealthSchema.safeParse(json);
          if (state.success) verification = state.data.status;
        }
      }
    } catch { verification = "disconnected"; }
    return {
      ...summary,
      verification,
      ...(verification === "locked" || verification === "disconnected" ? {
        state: verification === "locked" ? "locked" : "needs_setup",
        setupHint: isBitwarden
          ? "Reconnect or unlock Bitwarden on this device."
          : isInfisicalCli
            ? verification === "locked"
              ? "Run infisical login on this device to refresh your session."
              : "Run infisical login on this device."
            : "Check the registered vault provider on this device.",
      } : {}),
    };
  }));
}

export interface EnsureVaultConfigResult {
  changed: boolean;
  addedProviders: string[];
  existingProviders: string[];
  configPath: string;
}

/**
 * Non-destructively scaffold or add detected local vault CLI providers into `credential-providers.json`.
 * Never overwrites existing custom providers, `infisicalScope`, logins, or secrets.
 */
export function ensureVaultProviderConfig(home: string, onlyPreset?: VaultPresetId): EnsureVaultConfigResult {
  const configPath = path.join(home, "credential-providers.json");
  const detected = detectInstalledVaultProviders().filter((item) =>
    item.id !== "keepassxc" && (onlyPreset === undefined || item.id === onlyPreset),
  );

  let existing: z.infer<typeof config> | null = null;
  if (existsSync(configPath)) {
    try {
      existing = config.parse(JSON.parse(readFileSync(configPath, "utf8")));
    } catch {
      // Do not clobber a manually edited file that failed validation.
      return { changed: false, addedProviders: [], existingProviders: [], configPath };
    }
  }

  if (!existing && detected.length === 0) {
    return { changed: false, addedProviders: [], existingProviders: [], configPath };
  }

  const next: z.infer<typeof config> = existing
    ? {
        ...existing,
        providers: { ...existing.providers },
        logins: [...existing.logins],
        ...(existing.secrets ? { secrets: [...existing.secrets] } : {}),
      }
    : {
        providers: {},
        providerOrder: [],
        logins: [],
      };

  const existingProviders = Object.keys(next.providers);
  const addedProviders: string[] = [];

  for (const item of detected) {
    const alreadyConfigured = Object.entries(next.providers).some(
      ([providerName, src]) =>
        providerName.toLowerCase() === item.id ||
        (src.kind === "cli" &&
          VAULT_PRESETS[item.id].binaryNames.includes(path.basename(src.executable).toLowerCase())),
    );
    if (alreadyConfigured) continue;
    next.providers[item.id] = item.provider;
    addedProviders.push(item.id);
    if (next.providerOrder && !next.providerOrder.includes(item.id)) {
      next.providerOrder.push(item.id);
    }
  }

  if (addedProviders.length === 0) {
    return { changed: false, addedProviders: [], existingProviders, configPath };
  }

  mkdirSync(home, { recursive: true });
  writeFileSync(configPath, `${JSON.stringify(next, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  return { changed: true, addedProviders, existingProviders, configPath };
}

/**
 * Resolve one origin-bound vault entry by its non-secret handle (host-internal only).
 */
export function resolveVaultBindingByHandle(
  home: string,
  profile: string,
  origin: string,
  handle: string,
  kind: "login" | "secret",
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
): ResolvedVaultBinding | null {
  const entries = loadOriginBoundEntries(home, profile, origin, vaultControls);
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
): ResolvedVaultBinding[] {
  return loadOriginBoundEntries(home, profile, origin, vaultControls).filter(
    (item) => item.kind === kind,
  );
}
