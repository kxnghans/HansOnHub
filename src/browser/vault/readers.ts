import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { z } from "zod";
import { resolveKeychainBackend } from "../../core/config-store";
import type { VaultReadErrorCode } from "../../contracts";
import {
  buildVaultSubprocessEnv,
  httpsApiUrl,
  buildVaultTotpProvider,
  decodeCredential,
  detectPresetForSource,
  SAFE_VAULT_KEY_NAME,
  VAULT_LOCKED_PATTERN,
  type CredentialProvider,
  type infisicalScopeSchema,
  type RuntimeCredentialProvider,
} from "./schemas-and-presets";
import { isInfisicalCliSource, PASSIVE_COOLDOWN_MS, PassiveVaultUnavailableError, runInfisicalCliPassive } from "./passive-guard";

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
      if (VAULT_LOCKED_PATTERN.test(errText)) return { locked: true };
      return {
        locked: false,
        errorCode: /not\s+found|no\s+secret|doesn['’]?t\s+exist|404/i.test(errText)
          ? "VAULT_SECRET_NOT_FOUND"
          : "VAULT_PROVIDER_ERROR",
      };
    }
    const decoded = decodeCredential(source, result, key);
    return decoded !== undefined
      ? { value: decoded, locked: false }
      : { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" };
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (VAULT_LOCKED_PATTERN.test(msg)) return { locked: true };
    const code = (err as { code?: unknown } | null)?.code;
    return {
      locked: false,
      errorCode: code === "ENOENT"
        ? "VAULT_EXECUTABLE_MISSING"
        : /timed?\s*out/i.test(msg)
          ? "VAULT_TIMEOUT"
          : "VAULT_PROVIDER_ERROR",
    };
  } finally {
    await client.close().catch(() => {});
  }
}

async function callProvider(source: Extract<CredentialProvider, { kind: "mcp" }>, key: string) {
  const outcome = await callProviderWithStatus(source, key);
  return outcome.value;
}

const universalAuthTokenCache = new Map<string, { token?: string; locked?: true; expiresAt: number }>();

function universalAuthCacheKey(homeDir: string, apiUrl: string, clientId: string): string {
  return createHash("sha256").update(`${homeDir}\0${apiUrl}\0${clientId}`).digest("hex").slice(0, 24);
}

/** Clear cached Universal Auth tokens (exported for tests and credential rotation). */
export function clearInfisicalApiTokenCache(): void {
  universalAuthTokenCache.clear();
}

export async function resolveInfisicalApiToken(
  homeDir: string | undefined,
  source: Extract<CredentialProvider, { kind: "infisical-api" }>,
  fetchImpl: typeof fetch = globalThis.fetch,
  options?: { forceRefresh?: boolean },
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

  const cacheKey = universalAuthCacheKey(homeDir, source.apiUrl, clientId);
  const now = Date.now();
  if (!options?.forceRefresh && fetchImpl === globalThis.fetch) {
    const cached = universalAuthTokenCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      if (cached.token) return { token: cached.token, locked: false };
      if (cached.locked) return { locked: true };
    }
  } else {
    universalAuthTokenCache.delete(cacheKey);
  }

  try {
    const res = await fetchImpl(new URL("/api/v1/auth/universal-auth/login", source.apiUrl), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ clientId, clientSecret }),
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
    if (res.status === 401 || res.status === 403) {
      if (fetchImpl === globalThis.fetch) {
        if (!universalAuthTokenCache.has(cacheKey) && universalAuthTokenCache.size >= 32) {
          const oldest = universalAuthTokenCache.keys().next().value;
          if (oldest) universalAuthTokenCache.delete(oldest);
        }
        universalAuthTokenCache.set(cacheKey, { locked: true, expiresAt: now + PASSIVE_COOLDOWN_MS });
      } else {
        universalAuthTokenCache.delete(cacheKey);
      }
      return { locked: true };
    }
    if (!res.ok) return { locked: false };
    const body = (await res.json()) as { accessToken?: unknown; expiresIn?: unknown };
    if (typeof body.accessToken === "string" && body.accessToken.length > 0) {
      if (fetchImpl === globalThis.fetch) {
        const rawExpSec = typeof body.expiresIn === "number" && Number.isFinite(body.expiresIn) ? body.expiresIn : 300;
        const ttlMs = Math.max(15_000, Math.min(rawExpSec * 1000 - 30_000, 15 * 60_000));
        if (universalAuthTokenCache.size >= 32) {
          const oldest = universalAuthTokenCache.keys().next().value;
          if (oldest) universalAuthTokenCache.delete(oldest);
        }
        universalAuthTokenCache.set(cacheKey, { token: body.accessToken, expiresAt: now + ttlMs });
      }
      return { token: body.accessToken, locked: false };
    }
    return { locked: true };
  } catch {
    return { locked: false };
  }
}

export async function readInfisicalApiSecret(
  source: Extract<RuntimeCredentialProvider, { kind: "infisical-api" }>,
  key: string,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<CredentialReadOutcome> {
  const attempt = async (forceRefresh: boolean): Promise<{ retryAuth?: true; outcome?: CredentialReadOutcome }> => {
    const auth = await resolveInfisicalApiToken(source._homeDir, source, fetchImpl, { forceRefresh });
    if (!auth.token) return { outcome: { locked: auth.locked } };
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
      if ((res.status === 401 || res.status === 403) && !forceRefresh && source.authMode === "universal_auth") {
        return { retryAuth: true };
      }
      if (res.status === 401 || res.status === 403) return { outcome: { locked: true } };
      if (res.status === 404) return { outcome: { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" } };
      if (!res.ok) return { outcome: { locked: false, errorCode: "VAULT_PROVIDER_ERROR" } };
      const payload = (await res.json()) as { secret?: { secretValue?: unknown } };
      const value = payload?.secret?.secretValue;
      return {
        outcome:
          typeof value === "string" && value.length > 0
            ? { value, locked: false }
            : { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" },
      };
    } catch (err) {
      const isTimeout = err instanceof Error && (err.name === "TimeoutError" || /timed?\s*out/i.test(err.message));
      return { outcome: { locked: false, errorCode: isTimeout ? "VAULT_TIMEOUT" : "VAULT_PROVIDER_ERROR" } };
    }
  };

  const first = await attempt(false);
  if (first.retryAuth) {
    const second = await attempt(true);
    return second.outcome ?? { locked: true };
  }
  return first.outcome ?? { locked: false, errorCode: "VAULT_PROVIDER_ERROR" };
}

export async function listScopedInfisicalApiKeys(
  homeDir: string,
  source: Extract<CredentialProvider, { kind: "infisical-api" }>,
  scope?: z.infer<typeof infisicalScopeSchema>,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<string[]> {
  const fetchList = async (forceRefresh: boolean): Promise<{ retryAuth?: true; keys?: string[] }> => {
    const auth = await resolveInfisicalApiToken(homeDir, source, fetchImpl, { forceRefresh });
    if (!auth.token) return { keys: [] };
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
      if ((res.status === 401 || res.status === 403) && !forceRefresh && source.authMode === "universal_auth") {
        return { retryAuth: true };
      }
      if (!res.ok) return { keys: [] };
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
      return { keys };
    } catch {
      return { keys: [] };
    }
  };

  const first = await fetchList(false);
  if (first.retryAuth) {
    return (await fetchList(true)).keys ?? [];
  }
  return first.keys ?? [];
}

export interface InfisicalDiscoveredProject {
  id: string;
  name: string;
  environments: Array<{ slug: string; name: string }>;
}

/**
 * Exchange operator-supplied Infisical credentials strictly in memory to discover non-secret
 * projects and environments so the UI can populate dropdowns instead of asking for raw UUIDs.
 * Never persists, logs, or echoes credentials.
 */
export async function discoverInfisicalProjects(
  input: {
    apiUrl?: string;
    authMode: "token" | "universal_auth";
    token?: string;
    clientId?: string;
    clientSecret?: string;
  },
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<{ projects: InfisicalDiscoveredProject[] }> {
  const apiUrl = input.apiUrl?.trim() || "https://app.infisical.com";
  if (!httpsApiUrl.safeParse(apiUrl).success) return { projects: [] };
  const parsedBase = new URL(apiUrl);

  let accessToken = "";
  if (input.authMode === "token") {
    accessToken = input.token?.trim() ?? "";
  } else {
    const clientId = input.clientId?.trim() ?? "";
    const clientSecret = input.clientSecret?.trim() ?? "";
    if (!clientId || !clientSecret) return { projects: [] };
    try {
      const loginRes = await fetchImpl(new URL("/api/v1/auth/universal-auth/login", parsedBase.origin), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, clientSecret }),
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
      });
      if (!loginRes.ok) return { projects: [] };
      const loginBody = (await loginRes.json()) as { accessToken?: unknown };
      if (typeof loginBody.accessToken === "string") {
        accessToken = loginBody.accessToken;
      }
    } catch {
      return { projects: [] };
    }
  }
  if (!accessToken) return { projects: [] };

  for (const endpoint of ["/api/v1/workspace", "/api/v2/workspace"]) {
    try {
      const res = await fetchImpl(new URL(endpoint, parsedBase.origin), {
        method: "GET",
        headers: { Authorization: `Bearer ${accessToken}` },
        redirect: "error",
        signal: AbortSignal.timeout(8_000),
      });
      if (res.status === 404 || res.status === 405) continue;
      if (!res.ok) return { projects: [] };
      const body = (await res.json()) as { workspaces?: unknown[]; projects?: unknown[] };
      const rows = Array.isArray(body.workspaces)
        ? body.workspaces
        : Array.isArray(body.projects)
          ? body.projects
          : [];
      const projects: InfisicalDiscoveredProject[] = [];
      for (const row of rows) {
        if (!row || typeof row !== "object") continue;
        const rec = row as Record<string, unknown>;
        const id = typeof rec.id === "string" ? rec.id.trim() : typeof rec._id === "string" ? rec._id.trim() : "";
        const name = typeof rec.name === "string" && rec.name.trim() ? rec.name.trim().slice(0, 120) : id;
        if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) continue;
        const rawEnvs = Array.isArray(rec.environments) ? rec.environments : [];
        const environments: Array<{ slug: string; name: string }> = [];
        for (const envRow of rawEnvs) {
          if (!envRow || typeof envRow !== "object") continue;
          const envRec = envRow as Record<string, unknown>;
          const slug = typeof envRec.slug === "string" ? envRec.slug.trim() : "";
          const envName = typeof envRec.name === "string" && envRec.name.trim() ? envRec.name.trim().slice(0, 64) : slug;
          if (/^[a-z0-9-]+$/i.test(slug) && !environments.some((item) => item.slug === slug)) {
            environments.push({ slug, name: envName });
          }
        }
        if (environments.length === 0) {
          environments.push({ slug: "dev", name: "Development" });
        }
        if (!projects.some((item) => item.id === id)) {
          projects.push({ id, name, environments });
        }
        if (projects.length >= 50) break;
      }
      return { projects };
    } catch {
      return { projects: [] };
    }
  }
  return { projects: [] };
}

function buildCliReadArgs(source: RuntimeCredentialProvider, key: string): string[] {
  if (source.kind !== "cli") return [];
  const args = source.args.map((arg) => (arg === "$key" ? key : arg));
  if (detectPresetForSource(source) === "bitwarden" && !args.includes("--nointeraction")) {
    args.push("--nointeraction");
  }
  return args;
}

/**
 * Extract a credential value from `op item get <id> --format=json` output in-process.
 * - For LOGIN items: returns JSON `{"username":"...","password":"..."}` (or plain password) so
 *   `parseLoginSecretValue` populates both username and password without exposing secrets.
 * - For PASSWORD / API_CREDENTIAL / SECURE_NOTE items: returns the primary concealed credential,
 *   password, or notesPlain value.
 */
function extractOnePasswordItemJsonCredential(rawStdout: string): string | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawStdout);
  } catch {
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
  const item = parsed as Record<string, unknown>;
  const category = typeof item.category === "string" ? item.category.toUpperCase() : "";
  const fields = Array.isArray(item.fields) ? item.fields : [];

  let username = "";
  let password = "";
  let credential = "";
  let notesPlain = "";

  for (const rawField of fields) {
    if (!rawField || typeof rawField !== "object") continue;
    const field = rawField as Record<string, unknown>;
    const val = typeof field.value === "string" ? field.value : "";
    const purpose = typeof field.purpose === "string" ? field.purpose.toUpperCase() : "";
    const id = typeof field.id === "string" ? field.id.toLowerCase() : "";
    const type = typeof field.type === "string" ? field.type.toUpperCase() : "";
    const label = typeof field.label === "string" ? field.label.toLowerCase() : "";

    if (!username && (purpose === "USERNAME" || id === "username")) {
      username = val.trim();
    } else if (!password && (purpose === "PASSWORD" || id === "password")) {
      password = val;
    } else if (!notesPlain && (purpose === "NOTES" || id === "notesplain")) {
      notesPlain = val;
    } else if (
      !credential &&
      val.length > 0 &&
      (type === "CONCEALED" || id === "credential" || label === "credential" || label === "api key" || label === "token")
    ) {
      credential = val;
    }
    field.value = "";
  }

  if (category === "LOGIN") {
    if (!password) return undefined;
    return username ? JSON.stringify({ username, password }) : password;
  }
  const secretVal = password || credential || notesPlain;
  return secretVal.length > 0 ? secretVal : undefined;
}

function isOnePasswordItemJsonSource(source: RuntimeCredentialProvider): boolean {
  return (
    source.kind === "cli" &&
    detectPresetForSource(source) === "1password" &&
    source.args.includes("item") &&
    source.args.includes("get") &&
    source.args.some((arg) => arg === "--format=json" || arg === "json")
  );
}

/** A discovered 1Password item ID is only a candidate for --otp. Check field types locally
 * before advertising it. Never request a code or return any field values to the picker. */
export async function hasLoginTotp(sources: readonly CredentialProvider[], key?: string): Promise<boolean> {
  if (!key) return false;
  const source = sources[0];
  if (!source || source.kind !== "cli" || !isOnePasswordItemJsonSource(source)) return true;
  if (process.env.DEBUG || process.env.PWDEBUG) return false;
  try {
    const { stdout } = await promisify(execFile)(source.executable, buildCliReadArgs(source, key), {
      env: buildVaultSubprocessEnv(source), timeout: 4_000, maxBuffer: 262_144, windowsHide: true, shell: false,
    });
    const item = JSON.parse(stdout) as { fields?: { type?: string }[] };
    return Array.isArray(item.fields) && item.fields.some(field => field?.type === "OTP");
  } catch {
    return false;
  }
}

/** KeePassXC's flat listing only contains entry paths. Probe the username for visible hits only. */
export async function keepassSearchUsername(source: CredentialProvider, key: string) {
  if (source.kind !== "cli" || detectPresetForSource(source) !== "keepassxc") return null;
  const index = source.args.indexOf("-a");
  if (index < 0 || source.args[index + 1]?.toLowerCase() !== "password") return null;
  const args = [...source.args];
  args[index + 1] = "UserName";
  const username = await readCredential({ ...source, args }, key);
  return username?.trim().slice(0, 160) || null;
}

/** Infisical CLI reads are gated so an expired session reports locked instead of opening a login. */
async function runCliRead(source: Extract<RuntimeCredentialProvider, { kind: "cli" }>, args: readonly string[]): Promise<string> {
  const limits = { timeout: 10_000, maxBuffer: 262_144 };
  if (isInfisicalCliSource(source)) return runInfisicalCliPassive(source, args, limits);
  const { stdout } = await promisify(execFile)(source.executable, [...args], {
    env: buildVaultSubprocessEnv(source), ...limits, windowsHide: true, shell: false,
  });
  return stdout;
}

export async function readCredential(source: RuntimeCredentialProvider, key: string, operatorSecret = false): Promise<string | undefined> {
  if (process.env.DEBUG || process.env.PWDEBUG) return;
  try {
    if (source.kind === "infisical-api") {
      return (await readInfisicalApiSecret(source, key)).value;
    }
    if (source.kind === "mcp") return await callProvider(source, key);
    const args = buildCliReadArgs(source, key);
    const stdout = await runCliRead(source, args);
    if (isOnePasswordItemJsonSource(source)) {
      return extractOnePasswordItemJsonCredential(stdout);
    }
    const value = stdout.replace(/\r?\n$/, "");
    // Secure notes can contain newlines. Keep normal login and autonomous readers single-line.
    if (operatorSecret && !source.checks.length && !source.valuePath.length && value.length <= 8192 &&
        !value.includes("\0") && value.length > 0) return value;
    return decodeCredential(source, value, key);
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

export async function readTakeoverSecret(sources: readonly CredentialProvider[], key: string) {
  for (const source of sources) {
    const value = await readCredential(source, key, true);
    if (value) return value;
  }
  return undefined;
}

const TOTP_CODE_PATTERN = /^\d{6,8}$/;

function deriveTotpProvider(source: RuntimeCredentialProvider): RuntimeCredentialProvider | null {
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
    const bwTotp = buildVaultTotpProvider("bitwarden", source.executable);
    return bwTotp && source._homeDir ? { ...bwTotp, _homeDir: source._homeDir } : bwTotp;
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


export interface CredentialReadOutcome {
  value?: string;
  locked: boolean;
  errorCode?: VaultReadErrorCode;
}

const VAULT_NOT_FOUND_PATTERN =
  /\b(?:secret\s+not\s+found|not\s+found|no\s+secret|doesn['’]?t\s+exist|could\s+not\s+find|404)\b/i;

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
    const args = buildCliReadArgs(source, key);
    const stdout = await runCliRead(source, args);
    const decoded = isOnePasswordItemJsonSource(source)
      ? extractOnePasswordItemJsonCredential(stdout)
      : decodeCredential(source, stdout.replace(/\r?\n$/, ""), key);
    return decoded !== undefined
      ? { value: decoded, locked: false }
      : { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" };
  } catch (err) {
    if (err instanceof PassiveVaultUnavailableError) return { locked: true };
    const errObj = err as {
      stderr?: unknown;
      stdout?: unknown;
      message?: unknown;
      code?: unknown;
      killed?: boolean;
    } | null;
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
    if (errObj?.code === "ENOENT") {
      return { locked: false, errorCode: "VAULT_EXECUTABLE_MISSING" };
    }
    if (errObj?.killed === true || /timed?\s*out/i.test(diagnostic)) {
      return { locked: false, errorCode: "VAULT_TIMEOUT" };
    }
    if (VAULT_NOT_FOUND_PATTERN.test(diagnostic)) {
      return { locked: false, errorCode: "VAULT_SECRET_NOT_FOUND" };
    }
    return { locked: false, errorCode: "VAULT_PROVIDER_ERROR" };
  }
}

/** Query bundled local credential providers in priority order, preserving `vault_locked` detection. */
export async function readCredentialFromProvidersWithStatus(
  sources: readonly CredentialProvider[],
  key: string,
): Promise<CredentialReadOutcome> {
  let sawLocked = false;
  let lastErrorCode: VaultReadErrorCode | undefined;
  for (const source of sources) {
    const res = await readCredentialWithStatus(source, key);
    if (res.value !== undefined) {
      return { value: res.value, locked: false };
    }
    if (res.locked) {
      sawLocked = true;
    } else if (res.errorCode) {
      lastErrorCode = res.errorCode;
    }
  }
  return { locked: sawLocked, ...(!sawLocked && lastErrorCode ? { errorCode: lastErrorCode } : {}) };
}

