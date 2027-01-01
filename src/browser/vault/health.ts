import { execFile } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { isNoVaultSelection, NO_VAULT_SELECTION } from "@hansonhub/contracts/provider-issues";
import { z } from "zod";
import { type DetectedVaultSummary } from "../../contracts";
import {
  buildVaultSubprocessEnv,
  config,
  detectInstalledVaultProviders,
  detectPresetForSource,
  hasScopedInfisicalBinding,
  isNoVaultConfigured,
  VAULT_PRESET_ORDER,
  VAULT_PRESETS,
  type CredentialProvider,
  type RuntimeCredentialProvider,
  type VaultPresetId,
} from "./schemas-and-presets";
import { resolveInfisicalApiToken } from "./readers";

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

  const noVaultSelected = isNoVaultConfigured(parsedConfig);
  const presetSummaries: DetectedVaultSummary[] = [];
  const matchedConfigProviders = new Set<string>();

  for (const presetId of VAULT_PRESET_ORDER) {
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

  const hasReadyConfiguredPreset = presetSummaries.some(
    (entry) => entry.configured === true && entry.state === "ready",
  );
  const quietedPresets = presetSummaries.map((entry) => {
    if ((noVaultSelected || hasReadyConfiguredPreset) && !entry.configured && entry.setupHint) {
      const { setupHint: _quietHint, ...rest } = entry;
      return rest;
    }
    return entry;
  });

  // Sort ready/configured and installed presets ahead of missing ones while preserving VAULT_PRESET_ORDER.
  const presetRank = (entry: DetectedVaultSummary): number => {
    if (entry.configured && entry.state === "ready") return 0;
    if (entry.configured) return 1;
    if (entry.installed) return 2;
    return 3;
  };
  quietedPresets.sort((a, b) => presetRank(a) - presetRank(b));

  const out: DetectedVaultSummary[] = noVaultSelected
    ? [
        {
          id: NO_VAULT_SELECTION,
          label: "No vault (browser session only)",
          installed: true,
          state: "ready",
          configured: true,
          mappedCount: 0,
          verification: "verified",
        },
        ...quietedPresets,
      ]
    : quietedPresets;

  // Surface configured custom CLI/MCP vaults honestly.
  if (parsedConfig) {
    for (const [providerName, src] of Object.entries(parsedConfig.providers)) {
      if (matchedConfigProviders.has(providerName)) continue;
      const installed = src.kind === "infisical-api" ? true : existsSync(src.executable);
      const mappedCount = countMappingsForProvider(new Set([providerName]));
      const state = !installed ? "not_installed" : mappedCount > 0 ? "ready" : "needs_setup";
      out.push({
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

  return out;
}

export function isCliRuntimeFailure(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return ["ENOENT", "EACCES", "ENOEXEC", 126, 127].includes(code ?? "");
}

type VaultProbeResult = NonNullable<DetectedVaultSummary["verification"]>;
type VaultCliProbe = (
  source: Extract<RuntimeCredentialProvider, { kind: "cli" }>, args: readonly string[],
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
  // Session precedes the domain column, which newer CLIs may follow with trailing columns (e.g. "-").
  // Names and emails can contain "active" or "expired", so require whitespace boundaries before the URL or end-of-line.
  const status = currentLine.match(/(?:^|\s)(active|expired)(?=\s+https?:\/\/\S+(?:\s|$)|\s*$)/i)?.[1]?.toLowerCase();
  if (status === "active") return "verified";
  if (status === "expired") return "locked";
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

  const noVaultSelected =
    isNoVaultConfigured(settings) || summaries.some((summary) => isNoVaultSelection(summary.id));
  let remaining = 4;
  const probed: DetectedVaultSummary[] = await Promise.all(summaries.map(async (summary): Promise<DetectedVaultSummary> => {
    if (isNoVaultSelection(summary.id)) {
      const { diagnostic: _d, setupHint: _h, ...rest } = summary;
      return {
        ...rest,
        label: rest.label || "No vault (browser session only)",
        installed: true,
        state: "ready" as const,
        configured: true,
        mappedCount: 0,
        verification: "verified" as const,
      };
    }
    const candidates = Object.entries(settings?.providers ?? {}).filter(([id, src]) =>
      summary.custom ? id === summary.id
        : id.toLowerCase() === summary.id || detectPresetForSource(src) === summary.id ||
          (src.kind === "infisical-api" && summary.id === "infisical"));
    const [, source] = candidates.length === 1 ? candidates[0] ?? [] : [];
    let diagnostic: DetectedVaultSummary["diagnostic"];
    let verification: VaultProbeResult = "unverified";
    // When the operator opted into "no vault", do not run spurious CLI probes for unselected presets.
    if (noVaultSelected && !summary.configured) {
      const { setupHint: _quietHint, diagnostic: _quietDiag, ...rest } = summary;
      return { ...rest, verification: "unverified" as const };
    }
    // A registered CLI may already be signed in before a project has been selected.
    const unscopedCli = source?.kind === "cli" && summary.id === "infisical" && detectPresetForSource(source) === "infisical";
    if (!source || (!summary.configured && !unscopedCli)) return { ...summary, verification };
    if (source.kind === "infisical-api" && summary.id === "infisical") {
      if (remaining === 0) return { ...summary, verification };
      remaining -= 1;
      verification = await probeInfisicalApiHealth(home, source, fetchImpl);
      return {
        ...summary,
        verification,
        ...(verification === "locked" || verification === "disconnected" ? {
          state: verification === "locked" ? ("locked" as const) : ("needs_setup" as const),
          setupHint: verification === "locked"
            ? "Check or rotate the Infisical Direct API credentials in the local Guest Console."
            : "Check network connectivity to the configured Infisical API host.",
        } : {}),
      };
    }
    if (source.kind !== "cli") return { ...summary, verification };
    const isBitwarden = detectPresetForSource(source) === "bitwarden" && summary.id === "bitwarden";
    const isInfisicalCli = detectPresetForSource(source) === "infisical" && summary.id === "infisical";
    const isOnePassword = detectPresetForSource(source) === "1password" && summary.id === "1password";
    const isKeePassXc = detectPresetForSource(source) === "keepassxc" && summary.id === "keepassxc";
    if (isKeePassXc && !source.healthArgs?.length) {
      const dbArgs = source.args.filter((arg, index, list) =>
        arg.endsWith(".kdbx") || (index > 0 && list[index - 1] === "-k"));
      if (!existsSync(source.executable) || dbArgs.some((filePath) => !existsSync(filePath))) {
        return {
          ...summary,
          state: "needs_setup",
          verification: "disconnected",
          diagnostic: "runtime_error",
          setupHint: "Check the configured KeePassXC executable and database path on this device.",
        };
      }
      return { ...summary, verification: "unverified" };
    }
    const args = isBitwarden
      ? ["status"]
      : isInfisicalCli
        ? ["profile", "list", "--silent"]
        : isOnePassword
          ? ["whoami", "--format=json"]
          : source.healthArgs;
    if (!args?.length || remaining === 0) return { ...summary, verification };
    remaining -= 1;
    try {
      if (!existsSync(source.executable)) { verification = "disconnected"; diagnostic = "runtime_error"; }
      else if (isInfisicalCli) {
        // Parse only active/expired session status; never surface emails, orgs, or domains.
        verification = parseInfisicalProfileListStatus(await run(source, args));
        if (verification === "verified" && !summary.configured) {
          return { ...summary, state: "needs_setup" as const, verification,
            setupHint: "Signed in to Infisical. Choose a project, environment and folder." };
        }
      } else if (isOnePassword) {
        // `op whoami --format=json` succeeds only when authenticated/unlocked; discard all account details.
        const parsedOp: unknown = JSON.parse(await run(source, args));
        if (parsedOp && typeof parsedOp === "object" && !Array.isArray(parsedOp)) {
          verification = "verified";
        } else {
          verification = "disconnected";
        }
      } else {
        const probeSource: Extract<RuntimeCredentialProvider, { kind: "cli" }> = isBitwarden
          ? { ...source, _homeDir: home }
          : source;
        const json: unknown = JSON.parse(await run(probeSource, args));
        if (isBitwarden) {
          // Return only the state, never server URL, email, user ID or raw output.
          const state = z.object({ status: z.enum(["unlocked", "locked", "unauthenticated"]) }).safeParse(json);
          if (state.success && state.data.status === "unauthenticated") diagnostic = "unauthenticated";
          if (state.success) verification = state.data.status === "unlocked" ? "verified"
            : state.data.status === "locked" ? "locked" : "disconnected";
        } else {
          const state = customVaultHealthSchema.safeParse(json);
          if (state.success) verification = state.data.status;
        }
      }
    } catch (error) {
      if (isCliRuntimeFailure(error)) diagnostic = "runtime_error";
      verification = isOnePassword && !diagnostic ? "locked" : "disconnected";
    }
    if ((isBitwarden || isOnePassword) && verification === "verified") {
      const { setupHint: _ignoredHint, ...rest } = summary;
      return { ...rest, state: "ready" as const, verification };
    }
    return {
      ...summary,
      verification,
      ...(verification === "locked" || verification === "disconnected" ? {
        state: verification === "locked" ? ("locked" as const) : ("needs_setup" as const),
        ...(diagnostic ? { diagnostic } : {}),
        setupHint: diagnostic === "runtime_error" ? "Check the installed CLI and login service PATH."
          : diagnostic === "unauthenticated" ? "Sign in to Bitwarden on this device."
          : isBitwarden
          ? "Reconnect or unlock Bitwarden on this device."
          : isOnePassword
            ? "Sign in to 1Password CLI (op signin) or enable desktop app integration on this device."
            : isInfisicalCli
              ? verification === "locked"
                ? "Run infisical login on this device to refresh your session."
                : "Run infisical login on this device."
              : "Check the registered vault provider on this device.",
      } : {}),
    };
  }));

  // Quiet unconfigured/expired-CLI preset noise when another configured vault (e.g. Bitwarden/1Password)
  // is ready & unlocked, or when the operator explicitly selected "no vault".
  // Explicitly configured providers always retain their honest verification state and diagnostics.
  const hasReadyConfiguredVault = probed.some(
    (item) =>
      !isNoVaultSelection(item.id) &&
      item.configured === true &&
      item.state === "ready" &&
      item.verification === "verified",
  );
  const quieted = probed.map((item) => {
    if (isNoVaultSelection(item.id)) return item;
    if ((hasReadyConfiguredVault || noVaultSelected) && !item.configured) {
      const { setupHint: _quietHint, diagnostic: _quietDiag, ...rest } = item;
      const quietState: DetectedVaultSummary["state"] = item.installed ? "needs_setup" : "not_installed";
      return {
        ...rest,
        state: quietState,
        verification: "unverified" as const,
      };
    }
    return item;
  });

  const verifiedRank = (item: DetectedVaultSummary): number => {
    if (isNoVaultSelection(item.id)) return 0;
    if (item.configured && item.state === "ready" && item.verification === "verified") return 1;
    if (item.configured && item.state === "ready") return 2;
    if (item.configured) return 3;
    if (item.installed) return 4;
    return 5;
  };
  return [...quieted].sort((a, b) => verifiedRank(a) - verifiedRank(b));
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
  // Respect an explicit "no vault" selection unless the operator asked for a specific preset.
  if (isNoVaultConfigured(existing) && onlyPreset === undefined) {
    return { changed: false, addedProviders: [], existingProviders, configPath };
  }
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

