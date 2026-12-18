import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";
import { parseCanonicalOrigin, type VaultAccountDescriptor } from "../contracts";

const name = z.string().regex(/^[a-zA-Z0-9_-]+$/);
const lookup = z.array(z.union([z.string().min(1), z.number().int().nonnegative()])).max(24);
const executable = z.string().refine(value => path.isAbsolute(value) && !/\.(cmd|bat)$/i.test(value));
const transport = z.object({
  executable, args: z.array(z.string()).default([]),
  checks: z.array(z.object({ path: lookup, equals: z.union([z.boolean(), z.string()]) }).strict()).default([]),
  valuePath: lookup,
  envAllowlist: z.array(z.string().regex(/^[A-Z0-9_]+$/)).max(16).optional(),
});
const provider = z.discriminatedUnion("kind", [
  transport.extend({ kind: z.literal("cli") }).strict(),
  transport.extend({
    kind: z.literal("mcp"), tool: z.string().min(1), input: z.record(z.string(), z.unknown()),
    valuePath: lookup.min(1),
  }).strict(),
]);
export type CredentialProvider = z.infer<typeof provider>;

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
): CredentialProvider {
  const meta = VAULT_PRESETS[presetId];
  return provider.parse({
    kind: "cli",
    executable: path.resolve(executablePath),
    args: meta.defaultArgs(options),
    checks: [],
    valuePath: meta.valuePath,
  });
}

/** Build a TOTP-fetching `CredentialProvider` for built-in presets that support one-time codes (`op`, `bw`). */
export function buildVaultTotpProvider(
  presetId: VaultPresetId,
  executablePath: string,
  options?: VaultPresetOptions,
): CredentialProvider | null {
  const meta = VAULT_PRESETS[presetId];
  if (!meta.totpArgs) return null;
  return provider.parse({
    kind: "cli",
    executable: path.resolve(executablePath),
    args: meta.totpArgs(options),
    checks: [],
    valuePath: meta.valuePath,
  });
}

function resolveBinaryOnHost(binaryNames: readonly string[], extraPaths: readonly string[] = []): string | null {
  for (const bin of binaryNames) {
    try {
      const found = typeof Bun !== "undefined" && typeof Bun.which === "function" ? Bun.which(bin) : null;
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

// Only local configuration selects a process, tool, arguments, reference and target.
// Remote callers cannot override these or ask the provider to enumerate credentials.
export function mappedAccount(
  home: string,
  profile: string,
  origin?: string,
  vaultControls?: ReadonlyArray<{ id: string; enabled: boolean }>,
) {
  try {
    const data = config.parse(JSON.parse(readFileSync(path.join(home, "credential-providers.json"), "utf8")));
    const matches = data.logins.filter(entry => {
      if (entry.profile !== profile) return false;
      if (entry.flow === "google") return !origin;
      if (entry.flow === "form") return new URL(entry.loginUrl).origin === origin;
      return false;
    });
    const entry = matches[0];
    if (!entry || matches.length !== 1) return;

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
    const seen = new Set<string>();
    let primaryName: string | undefined;
    for (const providerName of requestedProviderNames) {
      if (seen.has(providerName)) continue;
      seen.add(providerName);
      if (disabledVaultIds.has(providerName.toLowerCase())) continue;
      if (Object.hasOwn(data.providers, providerName)) {
        const src = data.providers[providerName];
        if (!src) continue;
        // Local mappings may give a built-in CLI a custom name.
        const binary = path.basename(src.executable).toLowerCase();
        if (src.kind === "cli" && Object.values(VAULT_PRESETS).some(
          preset => disabledVaultIds.has(preset.id) && preset.binaryNames.includes(binary),
        )) continue;
        const effectiveSrc = isInfisicalProvider(providerName, src)
          ? applyInfisicalScopeToSource(src, data.infisicalScope, {
              projectId: entry.projectId,
              environment: entry.environment,
              folder: entry.folder,
            })
          : src;
        primaryName ??= providerName;
        sources.push(effectiveSrc);
      }
    }

    const primary = sources[0];
    if (!primary || !primaryName) return;
    return { ...entry, provider: primaryName, source: primary, sources };
  } catch {
    // Missing or invalid files disable brokered sign-in. Never print validation inputs.
  }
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
  const explicitAllow = new Set(source?.envAllowlist ?? []);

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
export function applyInfisicalScopeToSource(
  source: CredentialProvider,
  rootScope: z.infer<typeof infisicalScopeSchema> | undefined,
  entryScope: { projectId?: string; environment?: string; folder?: string },
): CredentialProvider {
  if (source.kind !== "cli") return source;
  const projectId = entryScope.projectId ?? rootScope?.projectId;
  const environment = entryScope.environment ?? rootScope?.environment;
  const folder = entryScope.folder ?? rootScope?.folder;
  if (!projectId && !environment && !folder) return source;
  const nextArgs = [...source.args];
  if (projectId) setOrAppendCliFlag(nextArgs, "--projectId", projectId);
  if (environment) setOrAppendCliFlag(nextArgs, "--env", environment);
  if (folder) setOrAppendCliFlag(nextArgs, "--path", folder);
  return { ...source, args: nextArgs };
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

export async function readCredential(source: CredentialProvider, key: string): Promise<string | undefined> {
  if (process.env.DEBUG || process.env.PWDEBUG) return;
  try {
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
  source: CredentialProvider,
  key: string,
): Promise<CredentialReadOutcome> {
  if (process.env.DEBUG || process.env.PWDEBUG) return { locked: false };
  try {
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
    const binary = path.basename(src.executable).toLowerCase();
    if (
      src.kind === "cli" &&
      Object.values(VAULT_PRESETS).some(
        (preset) => disabledVaultIds.has(preset.id) && preset.binaryNames.includes(binary),
      )
    ) {
      continue;
    }
    // Enforce strict HansOnHub project/folder scoping for flat Infisical keys.
    if (
      isInfisicalProvider(providerName, src) &&
      !hasScopedInfisicalBinding(src, data.infisicalScope, entryScope ?? {})
    ) {
      continue;
    }
    const effectiveSrc = isInfisicalProvider(providerName, src)
      ? applyInfisicalScopeToSource(src, data.infisicalScope, entryScope ?? {})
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

  const results: ResolvedVaultBinding[] = [];
  const seenHandles = new Set<string>();
  const duplicateHandles = new Set<string>();
  try {
    const raw = readFileSync(path.join(home, "credential-providers.json"), "utf8");
    const data = config.parse(JSON.parse(raw));

    for (const entry of data.logins) {
      if (entry.profile !== profile || entry.flow === "google") continue;
      const entryUrl = entry.flow === "form" ? entry.loginUrl : entry.origin;
      let entryOrigin: string;
      try {
        entryOrigin = parseCanonicalOrigin(entryUrl);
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
      });
      if (!primaryName || sources.length === 0) continue;

      const handle =
        entry.handle ??
        computeStableHandle("login", primaryName, canonicalOrigin, [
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
        canonicalOrigin,
        primaryName,
        handle,
        entry.username,
        entry.passwordKey,
        entry.totpKey,
        entry.loginUrl,
        entry.projectId,
        entry.environment,
        entry.folder,
        sources.map((s) => `${s.kind}:${s.executable}:${s.args.join(" ")}`).join("|"),
      ]);

      const descriptor: VaultAccountDescriptor = {
        account_handle: handle,
        vault: primaryName,
        label: entry.label ?? `${entry.username} (${primaryName})`,
        username: entry.username,
        origin: canonicalOrigin,
        kind: "login",
      };
      results.push({
        descriptor,
        fingerprint,
        kind: "login",
        origin: canonicalOrigin,
        username: entry.username,
        secretKey: entry.passwordKey,
        totpKey: entry.totpKey,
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
          : {
              loginUrl: entry.loginUrl,
            }),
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
      });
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
        sources.map((s) => `${s.kind}:${s.executable}:${s.args.join(" ")}`).join("|"),
      ]);

      const descriptor: VaultAccountDescriptor = {
        account_handle: handle,
        vault: primaryName,
        label: entry.label ?? `Secret #${secretDisplayIdx} (${primaryName})`,
        username: null,
        origin: canonicalOrigin,
        kind: "secret",
      };
      results.push({
        descriptor,
        fingerprint,
        kind: "secret",
        origin: canonicalOrigin,
        username: null,
        secretKey: entry.secretKey,
        selector: entry.selector,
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
  }));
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
