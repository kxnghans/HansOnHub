import { execFile, spawn } from "node:child_process";
import path from "node:path";
import type { DetectedVaultSummary } from "../../contracts";
import {
  buildVaultSubprocessEnv,
  detectPresetForSource,
  type RuntimeCredentialProvider,
} from "./schemas-and-presets";

/**
 * Passive vault lookups (account listing, folder discovery, bound reads) must never start an
 * interactive sign-in. The Infisical CLI re-runs its browser login when a user session expired, so
 * every passive call is gated on a categorical session probe (`profile list`), runs without stdin,
 * and is killed with its process tree if it tries to start a login. Owners unlock explicitly via
 * `startInfisicalCliBrowserLogin`. The cache only holds a category and a timestamp.
 */
export type VaultProbeResult = NonNullable<DetectedVaultSummary["verification"]>;
type CliSource = Extract<RuntimeCredentialProvider, { kind: "cli" }>;

export interface PassiveCliLimits {
  timeout: number;
  maxBuffer: number;
}

/** Passive lookups fail closed with this category; callers map it to locked/unavailable. */
export class PassiveVaultUnavailableError extends Error {
  constructor(readonly category: VaultProbeResult) {
    super(`Vault session is ${category}; passive lookup skipped.`);
    this.name = "PassiveVaultUnavailableError";
  }
}

export const PASSIVE_HEALTH_TTL_MS = 20_000;
export const PASSIVE_COOLDOWN_MS = 60_000;
const MAX_CACHE_ENTRIES = 16;
const PROBE_TIMEOUT_MS = 2_000;
const LOGIN_PROMPT = /session (?:has )?expired|re-?log ?in|please log ?in|login url|open(?:ing)? (?:the |your )?(?:browser|following (?:url|link))/i;

let now: () => number = Date.now;
const healthCache = new Map<string, { status: VaultProbeResult; at: number }>();
const inFlight = new Map<string, Promise<VaultProbeResult>>();
const cliCooldown = new Map<string, number>();

/** Test seam: reset state and optionally inject the clock. */
export function resetPassiveVaultGuard(clock: () => number = Date.now): void {
  healthCache.clear();
  inFlight.clear();
  cliCooldown.clear();
  now = clock;
}

export function isInfisicalCliSource(source: RuntimeCredentialProvider): boolean {
  return source.kind === "cli" && detectPresetForSource(source) === "infisical";
}

/** Parse categorical session state from `infisical profile list --silent` without leaking profile details. */
export function parseInfisicalProfileListStatus(stdout: string): VaultProbeResult {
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

/** The OS-specific command that ends a process tree; pure so every platform is unit-testable. */
export function processTreeKillCommand(platform: NodeJS.Platform, pid: number): { file: string; args: string[] } | null {
  if (platform === "win32") return { file: "taskkill", args: ["/pid", String(pid), "/T", "/F"] };
  return null;
}

function killTree(pid: number | undefined): void {
  if (!pid) return;
  const win = processTreeKillCommand(process.platform, pid);
  try {
    if (win) execFile(win.file, win.args, { windowsHide: true, shell: false }, () => {});
    else process.kill(-pid, "SIGKILL");
  } catch {
    try { process.kill(pid, "SIGKILL"); } catch { /* already exited */ }
  }
}

/** Run a CLI without stdin, update checks or login prompts; kill the tree on timeout or a login attempt. */
export function runNoninteractiveCli(
  source: CliSource,
  args: readonly string[],
  limits: PassiveCliLimits,
  watchForLogin = false,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(source.executable, [...args], {
      stdio: ["ignore", "pipe", "pipe"],
      env: buildVaultSubprocessEnv(source),
      windowsHide: true,
      shell: false,
      detached: process.platform !== "win32",
    });
    let stdout = "";
    let stderr = "";
    let done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (error) { killTree(child.pid); reject(error); } else resolve(stdout);
    };
    const timer = setTimeout(() => finish(new Error("Vault CLI timed out.")), limits.timeout);
    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
      if (stdout.length > limits.maxBuffer) finish(new Error("Vault CLI output too large."));
      else if (watchForLogin && LOGIN_PROMPT.test(stdout.slice(-2_048))) finish(new PassiveVaultUnavailableError("locked"));
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString("utf8")).slice(-2_048);
      if (watchForLogin && LOGIN_PROMPT.test(stderr)) finish(new PassiveVaultUnavailableError("locked"));
    });
    child.once("error", () => finish(new Error("Vault CLI could not start.")));
    child.once("close", (code) => {
      if (code === 0) finish();
      else finish(watchForLogin && (LOGIN_PROMPT.test(stderr) || LOGIN_PROMPT.test(stdout.slice(-2_048)))
        ? new PassiveVaultUnavailableError("locked")
        : new Error("Vault CLI failed."));
    });
  });
}

const healthKey = (source: CliSource): string => path.resolve(source.executable);

function remember(key: string, status: VaultProbeResult): void {
  if (!healthCache.has(key) && healthCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = healthCache.keys().next().value;
    if (oldest !== undefined) healthCache.delete(oldest);
  }
  healthCache.set(key, { status, at: now() });
}

/** Record a fresh categorical result (from `verifyVaultHealth` or an explicit unlock). */
export function noteInfisicalCliHealth(source: CliSource, status: VaultProbeResult): void {
  remember(healthKey(source), status);
}

export function invalidateInfisicalCliHealth(executable?: string): void {
  if (executable) healthCache.delete(path.resolve(executable));
  else healthCache.clear();
}

function rememberCliCooldown(key: string): void {
  if (!cliCooldown.has(key) && cliCooldown.size >= MAX_CACHE_ENTRIES) {
    const oldest = cliCooldown.keys().next().value;
    if (oldest !== undefined) cliCooldown.delete(oldest);
  }
  cliCooldown.set(key, now());
}

/** Update the passive discovery cooldown for non-Infisical CLI providers (e.g. Bitwarden, 1Password). */
export function notePassiveCliHealth(source: CliSource, status: VaultProbeResult): void {
  const key = healthKey(source);
  if (status === "verified") cliCooldown.delete(key);
  else if (status === "locked" || status === "disconnected") rememberCliCooldown(key);
}

/**
 * Run a non-interactive passive CLI discovery command with bounded negative-cache cooldown.
 * Prevents locked/signed-out CLIs (Bitwarden, 1Password, custom listArgs) from being respawned
 * on every origin lookup during `list_vault_accounts`.
 */
export async function runPassiveCliWithCooldown(
  source: CliSource,
  args: readonly string[],
  limits: PassiveCliLimits,
): Promise<string> {
  const key = healthKey(source);
  const failedAt = cliCooldown.get(key);
  if (failedAt !== undefined) {
    if (now() - failedAt < PASSIVE_COOLDOWN_MS) {
      throw new PassiveVaultUnavailableError("locked");
    }
    cliCooldown.delete(key);
  }
  try {
    const stdout = await runNoninteractiveCli(source, args, limits, false);
    cliCooldown.delete(key);
    return stdout;
  } catch (error) {
    rememberCliCooldown(key);
    throw error;
  }
}

export type InfisicalSessionProbe = (source: CliSource) => Promise<string>;
const defaultProbe: InfisicalSessionProbe = (source) =>
  runNoninteractiveCli(source, ["profile", "list", "--silent"], { timeout: PROBE_TIMEOUT_MS, maxBuffer: 8_192 });

/**
 * Categorical, cached, single-flight session state for the Infisical CLI. A token-only identity
 * (`INFISICAL_TOKEN`) never prompts, so it is treated as verified without a probe.
 */
export async function infisicalCliSessionState(
  source: CliSource,
  probe: InfisicalSessionProbe = defaultProbe,
): Promise<VaultProbeResult> {
  const key = healthKey(source);
  const cached = healthCache.get(key);
  if (cached) {
    const ttl = cached.status === "verified" ? PASSIVE_HEALTH_TTL_MS : PASSIVE_COOLDOWN_MS;
    if (now() - cached.at < ttl) return cached.status;
  }
  if (buildVaultSubprocessEnv(source).INFISICAL_TOKEN) return "verified";
  const pending = inFlight.get(key);
  if (pending) return pending;
  const task = (async (): Promise<VaultProbeResult> => {
    let status: VaultProbeResult;
    try {
      status = parseInfisicalProfileListStatus(await probe(source));
    } catch {
      status = "disconnected";
    }
    remember(key, status);
    return status;
  })().finally(() => { if (inFlight.get(key) === task) inFlight.delete(key); });
  inFlight.set(key, task);
  return task;
}

/**
 * Run a passive Infisical CLI lookup. Throws `PassiveVaultUnavailableError` (never starts a login)
 * when the session is not verified; a login attempt during the call is killed and cools down.
 */
export async function runInfisicalCliPassive(
  source: CliSource,
  args: readonly string[],
  limits: PassiveCliLimits,
  probe?: InfisicalSessionProbe,
): Promise<string> {
  const status = await infisicalCliSessionState(source, probe);
  if (status !== "verified") throw new PassiveVaultUnavailableError(status);
  try {
    return await runNoninteractiveCli(source, args, limits, true);
  } catch (error) {
    if (error instanceof PassiveVaultUnavailableError) remember(healthKey(source), error.category);
    throw error;
  }
}
