import { readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";

const MaxChoices = 128;
const entry = z.object({
  clientId: z.string().min(1).max(160),
  profileId: z.string().min(1).max(160),
  origin: z.string().url().max(320),
  handle: z.string().min(1).max(128),
  fingerprint: z.string().min(1).max(256),
}).strict();
const entries = z.array(entry).max(MaxChoices);
type Choice = z.infer<typeof entry>;
type Scope = Pick<Choice, "clientId" | "profileId" | "origin">;

const sameScope = (a: Scope, b: Scope) =>
  a.clientId === b.clientId && a.profileId === b.profileId && a.origin === b.origin;

const file = (home: string) => join(home, "remembered-vault-accounts.json");

function load(home: string): Choice[] {
  try {
    const raw = readFileSync(file(home), "utf8");
    return raw.length <= MaxChoices * 1024 ? entries.parse(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

export function findRememberedVaultAccount(home: string, scope: Scope): Choice | undefined {
  return load(home).find((item) => sameScope(item, scope));
}

/** Local preference, not an authorization grant. Only call after approved, verified sign-in. */
export function rememberVaultAccount(home: string, choice: Choice): void {
  const parsed = entry.safeParse(choice);
  if (!parsed.success || !choice.origin.startsWith("https://")) return;
  const next = [...load(home).filter((item) => !sameScope(item, choice)), parsed.data].slice(-MaxChoices);
  const temporary = join(home, `.remembered-vault-accounts-${randomUUID()}.tmp`);
  try {
    writeFileSync(temporary, JSON.stringify(next), { mode: 0o600, flag: "wx" });
    renameSync(temporary, file(home));
  } catch {
    // Failure to save a preference must not turn a completed sign-in into a retry.
  } finally {
    try { unlinkSync(temporary); } catch { /* renamed or unavailable */ }
  }
}

export function selectRememberedVaultAccount<T extends { descriptor: { account_handle: string }; fingerprint?: string | null }>(
  candidates: T[], choice: Choice | undefined,
): T | undefined {
  if (!choice) return undefined;
  return candidates.find((item) =>
    item.descriptor.account_handle === choice.handle && item.fingerprint === choice.fingerprint);
}
