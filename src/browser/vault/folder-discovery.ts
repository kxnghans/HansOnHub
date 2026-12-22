import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { parseCanonicalOrigin, type VaultAccountDescriptor } from "../../contracts";
import {
  applyInfisicalScopeToSource,
  buildVaultSubprocessEnv,
  config,
  isInfisicalProvider,
  SAFE_VAULT_KEY_NAME,
  type CredentialProvider,
  type infisicalScopeSchema,
} from "./schemas-and-presets";
import { listScopedInfisicalApiKeys } from "./readers";
import {
  computeBindingFingerprint,
  computeStableHandle,
  GOOGLE_IDP_ORIGIN,
  listVaultAccounts,
  resolveVaultBindingByHandle,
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
