import { execFile } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport, getDefaultEnvironment } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";

const name = z.string().regex(/^[a-zA-Z0-9_-]+$/);
const lookup = z.array(z.union([z.string().min(1), z.number().int().nonnegative()])).max(24);
const executable = z.string().refine(value => path.isAbsolute(value) && !/\.(cmd|bat)$/i.test(value));
const transport = z.object({
  executable, args: z.array(z.string()).default([]),
  checks: z.array(z.object({ path: lookup, equals: z.union([z.boolean(), z.string()]) }).strict()).default([]),
  valuePath: lookup,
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

const bindingBase = z.object({
  profile: name,
  provider: name.optional(),
  providers: z.array(name).min(1).max(8).optional(),
  username: z.string().min(1),
  passwordKey: z.string().min(1).max(512).regex(/^[^-\s\0][^\r\n\0]*$/),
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

const config = z.object({
  providers: z.record(name, provider),
  /** Optional default fallback order across bundled local vault providers. */
  providerOrder: z.array(name).max(16).optional(),
  logins: z.array(z.discriminatedUnion("flow", [googleLoginSchema, formLoginSchema])),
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
    const matches = data.logins.filter(entry => entry.profile === profile &&
      (entry.flow === "google" ? !origin : new URL(entry.loginUrl).origin === origin));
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
        primaryName ??= providerName;
        sources.push(src);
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

async function callProvider(source: Extract<CredentialProvider, { kind: "mcp" }>, key: string) {
  const client = new Client({ name: "hansonhub-local-login", version: "1.0.0" });
  try {
    await client.connect(new StdioClientTransport({
      command: source.executable, args: source.args, stderr: "ignore",
    }), { timeout: 10000 });
    // Replace complete scalar values only. No code evaluation, shell or string interpolation.
    const args = JSON.parse(JSON.stringify(source.input), (_, v: unknown) => v === "$key" ? key : v);
    const result = await client.callTool({ name: source.tool, arguments: args }, undefined, { timeout: 15000 });
    if (!result.isError) return decodeCredential(source, result, key);
  } finally {
    await client.close().catch(() => {});
  }
}

export async function readCredential(source: CredentialProvider, key: string): Promise<string | undefined> {
  if (process.env.DEBUG || process.env.PWDEBUG) return;
  try {
    if (source.kind === "mcp") return await callProvider(source, key);
    const args = source.args.map(arg => arg === "$key" ? key : arg);
    const { stdout } = await promisify(execFile)(source.executable, args, {
      env: getDefaultEnvironment(), timeout: 10000, windowsHide: true, maxBuffer: 65536, shell: false,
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
  // Respect an explicitly configured TOTP command (`--otp` / `get totp`) as-is.
  if (source.args.includes("--otp") || (source.args.includes("get") && source.args.includes("totp"))) {
    return source;
  }
  const base = path.basename(source.executable).toLowerCase();
  if (base === "op" || base === "op.exe") {
    return buildVaultTotpProvider("1password", source.executable);
  }
  if (base === "bw" || base === "bw.exe") {
    return buildVaultTotpProvider("bitwarden", source.executable);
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
