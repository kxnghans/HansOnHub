import type { Database } from "bun:sqlite";
import { controlsSchema, resolveControls, type Controls, type Flags } from "../contracts/controls";
import { HansonError, type ProfileRecord } from "../contracts";

export class ControlStore {
  private readonly listeners = new Set<() => void>();
  constructor(private readonly db: Database) {
    db.exec(
      "CREATE TABLE IF NOT EXISTS controls(id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL)",
    );
    if (!db.query("SELECT 1 FROM controls").get()) {
      // Old booleans carried no provenance. Pin them rather than broadening legacy access.
      const settings = db
        .query<{ headless_mode: number; keep_awake: number }, []>(
          "SELECT headless_mode,keep_awake FROM node_settings",
        )
        .get();
      const profiles = db
        .query<{ id: string; auto_launch: number; staging_enabled: number }, []>(
          "SELECT id,auto_launch,staging_enabled FROM profiles",
        )
        .all();
      const initial: Controls = {
        hub: {
          headlessMode: settings?.headless_mode !== 0,
          ...(settings?.keep_awake ? { awake: "always" } : {}),
        },
        node: {},
        advanced: [],
        grants: [],
        profiles: Object.fromEntries(
          profiles.map((p) => [
            p.id,
            {
              autoLaunch: !!p.auto_launch,
              stagingEnabled: !!p.staging_enabled,
            },
          ]),
        ),
      };
      db.run("INSERT OR IGNORE INTO controls VALUES(1,0,?)", [JSON.stringify(initial)]);
    }
  }
  read() {
    const row = this.db
      .query<{ revision: number; body: string }, []>("SELECT revision,body FROM controls WHERE id=1")
      .get()!;
    return { revision: row.revision, controls: JSON.parse(row.body) as Controls };
  }
  subscribe(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  notify() {
    for (const fn of this.listeners) fn();
  }
  save(revision: number, input: Controls) {
    const controls = controlsSchema.parse(input);
    const updated = this.db
      .query("UPDATE controls SET revision=revision+1,body=? WHERE id=1 AND revision=?")
      .run(JSON.stringify(controls), revision);
    if (!updated.changes) throw new HansonError("VALIDATION_ERROR", "Controls changed. Refresh the preview.");
    this.notify();
    return this.read();
  }
  override(id: string, patch: Partial<Flags> | null) {
    const { controls, revision } = this.read();
    if (patch) controls.profiles[id] = { ...controls.profiles[id], ...patch };
    else {
      delete controls.profiles[id];
      controls.companions = controls.companions?.filter((c) => c.profileId !== id);
      controls.grants = controls.grants.filter((g) => g.profileId !== id);
    }
    this.save(revision, controls);
  }
  profile(p: ProfileRecord, controls = this.read().controls) {
    const flags = resolveControls(controls, p.id);
    return p.isProtected || p.unmanaged ? p : { ...p, ...flags };
  }
}
