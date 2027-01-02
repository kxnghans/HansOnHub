import { ReviewedHttpProvider, readReviewedHttp } from "./vault/reviewed-http";
import type { HeuristicVaultReader } from "./login/heuristic-sign-in";
import { createHash, randomUUID } from "node:crypto";
import { basename, join } from "node:path";
import { chmodSync, closeSync, lstatSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { HansonError, parseCanonicalOrigin, SafeIdentifierSchema, type IPolicyEvaluator, type IStateStore } from "../contracts";
import { LocalCredentialProviderSchema, type ResolvedVaultBinding } from "./credential-provider";
import { cliWriteContract, mcpWriteContract, type CredentialProvider } from "./vault/schemas-and-presets";

export const VaultPluginIdSchema = z.string().uuid();
const pluginSchema = z.object({
  id: VaultPluginIdSchema,
  clientId: SafeIdentifierSchema,
  profileId: SafeIdentifierSchema,
  origin: z.string().max(320).refine((v) => {
    try { return v.startsWith("https://") && parseCanonicalOrigin(v) === v; } catch { return false; }
  }),
  provider: z.union([LocalCredentialProviderSchema.refine((v) => v.kind !== "infisical-api"), ReviewedHttpProvider]),
  secretKey: z.string().min(1).max(256).regex(/^[A-Za-z0-9_][A-Za-z0-9_./:-]*$/),
  selector: z.string().min(1).max(160),
}).strict();

/** Optional "Save to vault" contract an agent may propose on top of a reviewed read adapter. */
export const VaultPluginWriteSchema = z.union([cliWriteContract, mcpWriteContract]);
export type VaultPluginWrite = z.infer<typeof VaultPluginWriteSchema>;
type Plugin = z.infer<typeof pluginSchema>;
type Scope = Pick<Plugin, "clientId" | "profileId" | "origin">;
export type VaultPluginScope = Scope;
type Proposal = Scope & { id: string; adapterId: string; expiresAt: string; save?: string };
type SavedProposal = Proposal & { home: string; fingerprint: string; write?: VaultPluginWrite };

const approvedRecordSchema = z.object({
  id: VaultPluginIdSchema,
  clientId: SafeIdentifierSchema,
  profileId: SafeIdentifierSchema,
  origin: z.string().max(320).refine((v) => {
    try { return v.startsWith("https://") && parseCanonicalOrigin(v) === v; } catch { return false; }
  }),
  adapterId: VaultPluginIdSchema,
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  approvedAt: z.string().datetime({ offset: true }),
  save: z.string().max(200).optional(),
  write: VaultPluginWriteSchema.optional(),
}).strict();
type ApprovedRecord = z.infer<typeof approvedRecordSchema>;

export interface ApprovedVaultPluginWriteTarget {
  adapterId: string;
  fingerprint: string;
  provider: CredentialProvider;
}

const pending: SavedProposal[] = [];
const MAX_LIFETIME = 10 * 60_000;
const CATALOG_FILE = "reviewed-vault-adapters.json";
const APPROVED_FILE = "approved-vault-adapters.json";
const APPROVED_LOCK_FILE = "approved-vault-adapters.lock";
const STALE_LOCK_MS = 10_000;
const LOCK_WAIT_TIMEOUT_MS = 2_000;
const MAX_APPROVED_RECORDS = 64;
const MAX_APPROVED_FILE_BYTES = 256 * 1024;
const LOCK_SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

function withApprovedLock<T>(home: string, fn: () => T): T {
  const lockPath = join(home, APPROVED_LOCK_FILE);
  const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;
  let fd: number | undefined;
  while (fd === undefined) {
    try {
      fd = openSync(lockPath, "wx", 0o600);
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      if (code !== "EEXIST") throw err;
      try {
        const stat = lstatSync(lockPath);
        if (Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
          rmSync(lockPath, { force: true });
          continue;
        }
      } catch {
        continue;
      }
      if (Date.now() >= deadline) {
        throw new HansonError("INTERNAL_ERROR", "Concurrent vault approval update in progress; retry.");
      }
      Atomics.wait(LOCK_SLEEP_BUF, 0, 0, 10);
    }
  }
  try {
    return fn();
  } finally {
    try { closeSync(fd); } catch { /* ignore */ }
    try { rmSync(lockPath, { force: true }); } catch { /* ignore */ }
  }
}

function sameScope(a: Scope, b: Scope): boolean {
  return a.clientId === b.clientId && a.profileId === b.profileId && a.origin === b.origin;
}

export function allowedVaultPluginScope(store: IStateStore, policy: IPolicyEvaluator, scope: Scope): boolean {
  const { clientId, profileId, origin } = scope;
  const controls = store.controls?.read().controls;
  const signInMode = policy.evaluateAgentSecretsSignIn?.(clientId, profileId, origin)?.mode;
  return origin.startsWith("https://") &&
    store.getClient(clientId)?.revokedAt === null &&
    Boolean(controls?.advanced.includes(clientId)) &&
    controls?.clients?.[clientId]?.disabled !== true &&
    controls?.vaults?.find((item) => item.id === "custom")?.enabled !== false &&
    !store.getPaused() &&
    store.getProfile(profileId)?.isProtected === false &&
    policy.evaluateNavigation(clientId, profileId, origin).allowed &&
    (signInMode === "allow" || signInMode === "ask");
}

function loadCatalog(home: string): Plugin[] {
  try {
    const file = join(home, CATALOG_FILE);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > 64 * 1024) return [];
    const data = z.array(pluginSchema).max(32).parse(JSON.parse(readFileSync(file, "utf8")));
    return data.filter((entry) => data.filter((other) => other.id === entry.id).length === 1);
  } catch {
    return [];
  }
}

function loadApproved(home: string): ApprovedRecord[] {
  try {
    const file = join(home, APPROVED_FILE);
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_APPROVED_FILE_BYTES) return [];
    const parsed = z.array(approvedRecordSchema).max(MAX_APPROVED_RECORDS).safeParse(JSON.parse(readFileSync(file, "utf8")));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function saveApproved(home: string, records: readonly ApprovedRecord[]): void {
  const file = join(home, APPROVED_FILE);
  if (records.length === 0) {
    try { rmSync(file, { force: true }); } catch { /* ignore */ }
    return;
  }
  const tmp = join(home, `.${APPROVED_FILE}.${process.pid}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, JSON.stringify(records, null, 2), { encoding: "utf8", mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
  } catch (error) {
    try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw error;
  }
}

/** Overlay an agent-proposed write contract on the reviewed entry; it then counts in the digest and the review. */
function withWrite(entry: Plugin, write?: VaultPluginWrite): Plugin | null {
  if (!write) return entry;
  const kind = entry.provider.kind;
  if (kind !== ("writeArgs" in write ? "cli" : "mcp")) return null;
  const merged = pluginSchema.safeParse({ ...entry, provider: { ...entry.provider, ...write } });
  return merged.success ? merged.data : null;
}

function saveSummary({ provider }: Plugin): string | undefined {
  if (provider.kind === "cli" && provider.writeArgs) return `${basename(provider.executable)} ${provider.writeArgs.join(" ")}`.trim().slice(0, 200);
  if (provider.kind === "mcp" && provider.writeTool && provider.writeInput) return `tool ${provider.writeTool}`.slice(0, 200);
  return undefined;
}

function resolvedEntry(home: string, item: { adapterId: string; clientId: string; profileId: string; origin: string; fingerprint: string; write?: VaultPluginWrite }): Plugin | undefined {
  const entry = loadCatalog(home).find((candidate) => candidate.id === item.adapterId && sameScope(candidate, item));
  const merged = entry && withWrite(entry, item.write);
  return merged && fingerprint(merged) === item.fingerprint ? merged : undefined;
}

function fingerprint(plugin: Plugin): string | null {
  try {
    if (plugin.provider.kind === "http") return createHash("sha256").update(JSON.stringify(plugin)).digest("hex");
    const stat = lstatSync(plugin.provider.executable);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return null;
    return createHash("sha256").update(JSON.stringify(plugin))
      .update(readFileSync(plugin.provider.executable)).digest("hex");
  } catch {
    return null;
  }
}

function prune(records: SavedProposal[]): void {
  for (let i = records.length - 1; i >= 0; i--) {
    if (Date.parse(records[i]!.expiresAt) <= Date.now()) records.splice(i, 1);
  }
}

function publicProposal({ id, clientId, profileId, origin, adapterId, expiresAt, save }: Proposal): Proposal {
  return { id, clientId, profileId, origin, adapterId, expiresAt, ...(save ? { save } : {}) };
}

export function listReviewedVaultAdapters(home: string, scope: Scope): { adapterId: string; transport: "stdio" | "cli" | "http" }[] {
  return loadCatalog(home).filter((entry) => sameScope(entry, scope)).map((entry) => ({
    adapterId: entry.id, transport: entry.provider.kind === "mcp" ? "stdio" : entry.provider.kind === "http" ? "http" : "cli",
  }));
}

export function proposeVaultPlugin(home: string, scope: Scope, adapterId: string, write?: VaultPluginWrite): Proposal {
  prune(pending);
  const reviewed = loadCatalog(home).find((item) => item.id === adapterId && sameScope(item, scope));
  const entry = reviewed && withWrite(reviewed, write);
  const digest = entry ? fingerprint(entry) : null;
  if (!digest) throw new HansonError("FORBIDDEN", "No reviewed local adapter is available for this exact scope.");
  const already = pending.find((item) => item.home === home && sameScope(item, scope));
  if (already) {
    if (already.adapterId === adapterId && already.fingerprint === digest) return publicProposal(already);
    throw new HansonError("FORBIDDEN", "A local adapter request is already pending for this scope.");
  }
  if (pending.length >= 64 || pending.filter((item) => item.home === home && item.clientId === scope.clientId).length >= 4) {
    throw new HansonError("FORBIDDEN", "Too many pending local adapter requests.");
  }
  const existingApproved = loadApproved(home);
  if (existingApproved.some((item) =>
    sameScope(item, scope) && item.adapterId === adapterId && Boolean(resolvedEntry(home, item))
  )) {
    throw new HansonError("FORBIDDEN", "This local adapter already has a live approval.");
  }
  const saved = {
    ...scope, home, adapterId, fingerprint: digest, id: randomUUID(),
    ...(write ? { write } : {}), ...(saveSummary(entry!) ? { save: saveSummary(entry!) } : {}),
    expiresAt: new Date(Date.now() + MAX_LIFETIME).toISOString(),
  };
  pending.push(saved);
  return publicProposal(saved);
}

export function listVaultPluginProposals(home: string, allowed: (scope: Scope) => boolean): Proposal[] {
  prune(pending);
  return pending.filter((item) => item.home === home && allowed(item)).map(publicProposal);
}

export function decideVaultPluginProposal(home: string, id: string, approve: boolean, allowed: (scope: Scope) => boolean): Proposal {
  prune(pending);
  const index = pending.findIndex((item) => item.home === home && item.id === id);
  if (index < 0) throw new HansonError("FORBIDDEN", "This adapter request expired or was already handled.");
  const [item] = pending.splice(index, 1);
  if (!item) throw new HansonError("FORBIDDEN", "Adapter request is no longer pending.");
  if (approve) {
    withApprovedLock(home, () => {
      if (!allowed(item) || !resolvedEntry(home, item)) {
        throw new HansonError("FORBIDDEN", "Adapter or permission changed; request fresh review.");
      }
      const existing = loadApproved(home).filter(
        (record) => !(sameScope(record, item) && record.adapterId === item.adapterId),
      );
      if (existing.length >= MAX_APPROVED_RECORDS) {
        throw new HansonError("FORBIDDEN", "Too many approved local adapters.");
      }
      const approved: ApprovedRecord = {
        id: item.id,
        clientId: item.clientId,
        profileId: item.profileId,
        origin: item.origin,
        adapterId: item.adapterId,
        fingerprint: item.fingerprint,
        approvedAt: new Date().toISOString(),
        ...(item.save ? { save: item.save } : {}),
        ...(item.write ? { write: item.write } : {}),
      };
      saveApproved(home, [...existing, approved]);
    });
  }
  return publicProposal(item);
}

/** Explicitly revoke a durable custom-vault approval by approval ID or `(adapterId, optional scope)`. */
export function revokeVaultPluginApproval(
  home: string,
  target: string | { adapterId: string; scope?: Scope },
): boolean {
  return withApprovedLock(home, () => {
    const records = loadApproved(home);
    const next = records.filter((item) => {
      if (typeof target === "string") return item.id !== target;
      if (item.adapterId !== target.adapterId) return true;
      return target.scope ? !sameScope(item, target.scope) : false;
    });
    if (next.length === records.length) return false;
    saveApproved(home, next);
    return true;
  });
}

export function listVaultPluginBindings(
  home: string,
  scope: Scope,
  handle?: string,
  allowed?: (scope: Scope) => boolean,
): (ResolvedVaultBinding & { vaultReader?: HeuristicVaultReader })[] {
  if (allowed && !allowed(scope)) return [];
  const rows = loadApproved(home).filter((item) => sameScope(item, scope) &&
    (!handle || handle === "plugin:" + item.id));
  if (rows.length === 0) return [];
  return rows.flatMap((item) => {
    const entry = resolvedEntry(home, item);
    if (!entry) return [];
    const provider = entry.provider;
    return [{
      descriptor: {
        account_handle: "plugin:" + item.id,
        vault: "local adapter",
        label: "Approved local adapter " + item.adapterId.slice(0, 8),
        username: null,
        origin: scope.origin,
        kind: "secret",
        requires_confirmation: true,
      },
      fingerprint: item.fingerprint,
      kind: "secret",
      origin: scope.origin,
      username: null,
      secretKey: entry.secretKey,
      selector: entry.selector,
      ...(provider.kind === "http" ? {
        sources: [], vaultReader: { readSecret: () => readReviewedHttp(provider, entry.id) },
      } : { sources: [provider] }),
      requiresConfirmation: true,
    }];
  });
}

/** The durable approved adapter target for this exact scope that declares a save contract, re-verified against live catalog + digest. */
export function approvedVaultPluginWriteTarget(
  home: string,
  scope: Scope,
  allowed?: (scope: Scope) => boolean,
): ApprovedVaultPluginWriteTarget | undefined {
  if (allowed && !allowed(scope)) return undefined;
  for (const item of loadApproved(home)) {
    if (!sameScope(item, scope)) continue;
    const provider = resolvedEntry(home, item)?.provider;
    if (!provider) continue;
    if ((provider.kind === "cli" && provider.writeArgs) ||
        (provider.kind === "mcp" && provider.writeTool && provider.writeInput)) {
      return { adapterId: item.adapterId, fingerprint: item.fingerprint, provider };
    }
  }
  return undefined;
}

/** The durable approved adapter for this exact scope that declares a save contract, re-verified against its digest. */
export function approvedVaultPluginWriteSource(
  home: string,
  scope: Scope,
  allowed?: (scope: Scope) => boolean,
): CredentialProvider | undefined {
  return approvedVaultPluginWriteTarget(home, scope, allowed)?.provider;
}

export function clearVaultPluginRequests(home: string): void {
  for (let index = pending.length - 1; index >= 0; index--) {
    if (pending[index]?.home === home) pending.splice(index, 1);
  }
  try { rmSync(join(home, APPROVED_FILE), { force: true }); } catch { /* ignore */ }
  try { rmSync(join(home, APPROVED_LOCK_FILE), { force: true }); } catch { /* ignore */ }
}
