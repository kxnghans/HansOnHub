import { randomUUID } from "node:crypto";

const TAKEOVER_TARGET_TTL_MS = 10 * 60_000;
const MAX_TARGETS = 64;

/** Process-local correlation only: IDs do not authorize Portal requests. */
export class TakeoverTargets<T> {
  private readonly targets = new Map<string, { target: T; createdAt: number; expiresAt: number }>();

  remember(target: T, now = Date.now(), equals?: (existing: T, next: T) => boolean): string {
    this.entries(now);
    if (equals) {
      for (const [id, ref] of this.targets) {
        if (equals(ref.target, target)) {
          ref.target = target;
          ref.expiresAt = now + TAKEOVER_TARGET_TTL_MS;
          return id;
        }
      }
    }
    if (this.targets.size >= MAX_TARGETS) {
      const oldest = this.targets.keys().next().value;
      if (oldest) this.targets.delete(oldest);
    }
    const id = randomUUID();
    this.targets.set(id, { target, createdAt: now, expiresAt: now + TAKEOVER_TARGET_TTL_MS });
    return id;
  }

  get(id: string, now = Date.now()): T | undefined {
    const ref = this.targets.get(id);
    if (!ref || ref.expiresAt <= now) {
      this.targets.delete(id);
      return undefined;
    }
    return ref.target;
  }

  entries(now = Date.now()) {
    for (const [id, ref] of this.targets) {
      if (ref.expiresAt <= now) this.targets.delete(id);
    }
    return [...this.targets];
  }

  deleteMatching(matches: (target: T) => boolean): boolean {
    let removed = false;
    for (const [id, ref] of this.targets) {
      if (matches(ref.target)) {
        this.targets.delete(id);
        removed = true;
      }
    }
    return removed;
  }
}
