import { existsSync } from "node:fs";
import path from "node:path";
import { BlockList, isIP } from "node:net";
import {
  isNoVaultSelection,
  VAULT_SELECTIONS,
} from "@hansonhub/contracts/provider-issues";
import { getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import { resolveKeychainBackend } from "../../core/config-store";

export const SAFE_VAULT_KEY_NAME = /^[a-zA-Z0-9_.-]{1,128}$/;
export const VAULT_LOCKED_PATTERN =
  /\b(?:locked|sign\s+in|log\s+in|not\s+logged\s+in|unauthenticated|unauthorized|expired|session\s+key|master\s+password|bw_session)\b/i;

export const name = z.string().regex(/^[a-zA-Z0-9_-]+$/);
export const profileScope = z.union([z.literal("*"), name]);
export const lookup = z.array(z.union([z.string().min(1), z.number().int().nonnegative()])).max(24);
export const executable = z.string().refine(value => path.isAbsolute(value) && !/\.(cmd|bat)$/i.test(value));
// URL canonicalization handles alternate IPv4 spellings. BlockList also recognizes
// IPv4-mapped IPv6 addresses. Apply this to configuration, discovery and CLI login.
const localAddresses = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16], ["224.0.0.0", 3],
] as const) localAddresses.addSubnet(network, prefix);
for (const [network, prefix] of [
  ["::", 96], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const) localAddresses.addSubnet(network, prefix, "ipv6");

export const httpsApiUrl = z.string().url().refine((value) => {
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$|\.$/g, "");
    if (host === "localhost" || host.endsWith(".localhost")) return false;
    const family = isIP(host);
    return !family || !localAddresses.check(host, family === 6 ? "ipv6" : "ipv4");
  } catch {
    return false;
  }
}, "Use a public HTTPS Infisical API URL without embedded credentials.");
export const transport = z.object({
  executable, args: z.array(z.string()).default([]),
  listArgs: z.array(z.string()).max(32).optional(),
  healthArgs: z.array(z.string().min(1).max(512)).min(1).max(16).optional(),
  checks: z.array(z.object({ path: lookup, equals: z.union([z.boolean(), z.string()]) }).strict()).default([]),
  valuePath: lookup,
  envAllowlist: z.array(z.string().regex(/^[A-Z0-9_]+$/)).max(16).optional(),
});
export const infisicalApiProvider = z.object({
  kind: z.literal("infisical-api"),
  apiUrl: httpsApiUrl.default("https://app.infisical.com"),
  authMode: z.enum(["token", "universal_auth"]).default("token"),
  projectId: z.string().uuid(),
  environment: z.string().regex(/^[a-z0-9-]+$/),
  folder: z.string().startsWith("/").default("/browser"),
}).strict();
/** Optional "Save to vault" write contract. The secret only ever travels on stdin (CLI) or in the MCP
 * tool input after host-side substitution; literal args may not reference it. */
const writeArg = z.string().max(512).refine(value => !/[\0\r\n]|\$secret/.test(value));
export const cliWriteContract = z.object({
  writeArgs: z.array(writeArg).max(32),
  writeStdinMode: z.enum(["json", "password_line"]).optional(),
}).strict();
export const mcpWriteContract = z.object({
  writeTool: z.string().min(1).max(128),
  writeInput: z.record(z.string(), z.unknown()).refine(value => JSON.stringify(value).includes('"$secret"')),
}).strict();
export const provider = z.discriminatedUnion("kind", [
  transport.extend({
    kind: z.literal("cli"), writeArgs: cliWriteContract.shape.writeArgs.optional(),
    writeStdinMode: cliWriteContract.shape.writeStdinMode,
  }).strict(),
  transport.extend({
    kind: z.literal("mcp"), tool: z.string().min(1), input: z.record(z.string(), z.unknown()),
    valuePath: lookup.min(1), writeTool: mcpWriteContract.shape.writeTool.optional(),
    writeInput: mcpWriteContract.shape.writeInput.optional(),
  }).strict(),
  infisicalApiProvider,
]);
export { provider as LocalCredentialProviderSchema };
export type CredentialProvider = z.infer<typeof provider>;
export type RuntimeCredentialProvider = CredentialProvider & { _homeDir?: string };

export type VaultPresetId = "1password" | "bitwarden" | "infisical" | "keepassxc";

/** Default display and probe ordering for built-in vault presets (consumer managers first). */
export const VAULT_PRESET_ORDER: readonly VaultPresetId[] = [
  "1password",
  "bitwarden",
  "infisical",
  "keepassxc",
];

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

  for (const presetId of VAULT_PRESET_ORDER) {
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


export const handleSchema = z.string().min(1).max(128).regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]*$/);

export const bindingBase = z.object({
  profile: profileScope,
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

export const googleLoginSchema = bindingBase
  .extend({ flow: z.literal("google"), username: z.string().email() })
  .strict();

export const formLoginSchema = bindingBase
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

export const heuristicLoginSchema = bindingBase
  .extend({
    flow: z.literal("heuristic"),
    origin: z.string().url().startsWith("https://"),
    loginUrl: z.string().url().startsWith("https://").optional(),
    totpKey: z.string().min(1).max(512).regex(/^[^-\s\0][^\r\n\0]*$/).optional(),
    unattended: z.boolean().default(false),
  })
  .strict();

export const secretBindingSchema = z
  .object({
    profile: profileScope,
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

export const infisicalScopeSchema = z
  .object({
    projectId: z.string().uuid(),
    environment: z.string().regex(/^[a-z0-9-]+$/).default("prod"),
    folder: z.string().startsWith("/").default("/hansonhub"),
  })
  .strict();

export const config = z.object({
  providers: z.record(name, provider),
  /** Optional explicit vault selection, including `"none"` for browser-session-only mode. */
  selectedVault: z.enum(VAULT_SELECTIONS).optional(),
  /** Optional default fallback order across bundled local vault providers. */
  providerOrder: z.array(name).max(16).optional(),
  /** Optional HansOnHub Infisical project/folder scope for flat Infisical keys. */
  infisicalScope: infisicalScopeSchema.optional(),
  logins: z.array(z.discriminatedUnion("flow", [googleLoginSchema, formLoginSchema, heuristicLoginSchema])),
  secrets: z.array(secretBindingSchema).optional(),
}).strict();

/** Return true when the operator explicitly opted into `"none"` (browser session only, no vault). */
export function isNoVaultConfigured(data: z.infer<typeof config> | null | undefined): boolean {
  if (!data) return false;
  if (isNoVaultSelection(data.selectedVault)) return true;
  if (data.providerOrder && data.providerOrder.length > 0 && data.providerOrder.every(isNoVaultSelection)) {
    return true;
  }
  return false;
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

export function detectPresetForSource(source?: CredentialProvider): VaultPresetId | null {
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
  source?: RuntimeCredentialProvider,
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

  if (presetId === "bitwarden" && !env.BW_SESSION && source?._homeDir) {
    try {
      const keychain = resolveKeychainBackend(source._homeDir);
      if (keychain.kind !== "file_0600_fallback") {
        const session = keychain.getSecret("bitwardenSession")?.trim();
        if (session) {
          env.BW_SESSION = session;
        }
      }
    } catch {
      // Never surface keychain errors in subprocess env setup.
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


export function isInfisicalProvider(providerName: string, source: CredentialProvider): boolean {
  if (source.kind === "infisical-api") return true;
  if (providerName.toLowerCase().includes("infisical")) return true;
  if (source.kind === "cli") {
    const base = path.basename(source.executable).toLowerCase();
    return base === "infisical" || base === "infisical.exe";
  }
  return false;
}

export function hasScopedInfisicalBinding(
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

export function resolveEnabledSourcesForEntry(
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
    if (isNoVaultSelection(providerName)) continue;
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
    const effectiveSrc: RuntimeCredentialProvider = isInfisicalProvider(providerName, src)
      ? applyInfisicalScopeToSource(src, data.infisicalScope, entryScope ?? {}, home)
      : detectPresetForSource(src) === "bitwarden" && home
        ? { ...src, _homeDir: home }
        : src;
    primaryName ??= providerName;
    sources.push(effectiveSrc);
  }
  return { primaryName, sources };
}
