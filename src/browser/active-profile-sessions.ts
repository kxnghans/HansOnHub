import type { Page } from "playwright-core";
import type { OwnedClientTab } from "./tab-manager";
import { TakeoverTargets } from "./takeover-targets";

type Target = { tab: OwnedClientTab; page: Page; url: string; dismissed?: boolean };
interface ActiveProfileSession<Stream> {
  page?: Page;
  borrowed?: boolean;
  stream?: Stream;
  expired?: boolean;
  targets?: TakeoverTargets<Target>;
}

/** Views into one per-profile record. Removing a stream must not discard a sign-in handoff. */
export class ActiveProfileSessions<Stream> {
  private readonly profiles = new Map<string, ActiveProfileSession<Stream>>();
  private ensure(id: string) {
    let row = this.profiles.get(id);
    if (!row) this.profiles.set(id, row = {});
    return row;
  }
  private prune(id: string) {
    const row = this.profiles.get(id);
    if (row && !row.page && !row.stream && !row.expired && !row.targets?.entries().length) this.profiles.delete(id);
  }
  readonly pages = {
    get: (id: string) => this.profiles.get(id)?.page,
    set: (id: string, page: Page, borrowed = false) => Object.assign(this.ensure(id), {page, borrowed}),
    borrowed: (id: string) => !!this.profiles.get(id)?.borrowed,
    delete: (id: string) => {
      const row = this.profiles.get(id);
      if (row) { delete row.page; delete row.borrowed; this.prune(id); }
    },
    clear: () => { for (const id of this.profiles.keys()) this.pages.delete(id); },
  };
  readonly streams = {
    get: (id: string) => this.profiles.get(id)?.stream,
    has: (id: string) => !!this.profiles.get(id)?.stream,
    set: (id: string, stream: Stream) => { this.ensure(id).stream = stream; },
    delete: (id: string) => {
      const row = this.profiles.get(id);
      if (row) { delete row.stream; this.prune(id); }
    },
    keys: () => [...this.profiles].filter(([, r]) => r.stream).map(([id]) => id),
    entries: () => [...this.profiles].flatMap(([id,r]) => r.stream ? [[id, r.stream] as const] : []),
  };
  readonly expired = {
    has: (id: string) => !!this.profiles.get(id)?.expired,
    add: (id: string) => { this.ensure(id).expired = true; },
    delete: (id: string) => {
      const row = this.profiles.get(id);
      if (row) { delete row.expired; this.prune(id); }
    },
  };
  readonly targets = {
    remember: (target: Target, now: number, equals: (target: Target) => boolean) =>
      (this.ensure(target.tab.profileId).targets ??= new TakeoverTargets<Target>()).remember(target, now, equals),
    entries: () => [...this.profiles.values()].flatMap(row => row.targets?.entries() ?? []),
    get: (id: string) => {
      for (const row of this.profiles.values()) {
        const match = row.targets?.get(id);
        if (match) return match;
      }
    },
    deleteMatching: (matches: (target: Target) => boolean) => {
      let changed = false;
      for (const [id,row] of this.profiles) {
        if (row.targets?.deleteMatching(matches)) changed = true;
        this.prune(id);
      }
      return changed;
    },
  };
}
