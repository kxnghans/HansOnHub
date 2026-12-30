import type { Database } from "bun:sqlite";
import {
  controlsSchema,
  resolveControls,
  type Controls,
  type ControlScopeTarget,
  type Flags,
} from "../contracts/controls";
import { HansonError, type ProfileRecord } from "../contracts";

export class ControlStore {
  private readonly listeners = new Set<() => void>();
  constructor(private readonly db: Database) {
    db.exec(
      "CREATE TABLE IF NOT EXISTS controls(id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL)",
    );
    if (!db.query("SELECT 1 FROM controls").get()) {
      // Migrate legacy node_settings/profiles booleans cleanly into the new opt-out defaults.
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
          runInBackground: settings?.headless_mode === 0 ? "off" : "auto",
          keepAwake: settings?.keep_awake ? "always" : "running",
        },
        node: {},
        sites: {},
        clients: {},
        advanced: [],
        grants: [],
        profiles: Object.fromEntries(
          profiles.flatMap((p) => {
            // Preserve non-default opt-ins (`staging_enabled = 1` -> `files: true`) and legacy
            // `auto_launch = 0` (`autoLaunchBrowser: "block"` so upgrade never silently widens auto-launch),
            // while NEVER stamping default `files: false` overrides that would shadow Global/Device `files: true`.
            const overrides: Flags = {};
            if (p.staging_enabled === 1) overrides.files = true;
            if (p.auto_launch === 0) overrides.autoLaunchBrowser = "block";
            return Object.keys(overrides).length > 0 ? [[p.id, overrides]] : [];
          }),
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
  resolve(target?: string | ControlScopeTarget) {
    return resolveControls(this.read().controls, target);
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
    if (patch) {
      const next: Partial<Flags> = { ...controls.profiles[id], ...patch };
      // Normalize canonical overrides and strip shadowed legacy aliases so one control = one key.
      if (
        patch.files !== undefined ||
        patch.stagingEnabled !== undefined ||
        patch.filesAndStaging !== undefined
      ) {
        next.files = patch.files ?? patch.stagingEnabled ?? patch.filesAndStaging;
        delete next.stagingEnabled;
        delete next.filesAndStaging;
      }
      if (patch.autoLaunchBrowser !== undefined || patch.autoLaunch !== undefined) {
        next.autoLaunchBrowser =
          patch.autoLaunchBrowser ?? (patch.autoLaunch ? "allow" : "block");
        delete next.autoLaunch;
      }
      controls.profiles[id] = next;
    } else {
      delete controls.profiles[id];
      controls.companions = controls.companions?.filter((c) => c.profileId !== id);
      controls.grants = controls.grants.filter((g) => g.clientId !== id && g.profileId !== id);
    }
    this.save(revision, controls);
  }
  overrideSite(origin: string, patch: Partial<Flags> | null) {
    const { controls, revision } = this.read();
    const sites = { ...(controls.sites ?? {}) };
    if (patch) sites[origin] = { ...sites[origin], ...patch };
    else delete sites[origin];
    controls.sites = sites;
    this.save(revision, controls);
  }
  overrideClient(clientId: string, patch: Partial<Flags> | null) {
    const { controls, revision } = this.read();
    const clients = { ...(controls.clients ?? {}) };
    if (patch) clients[clientId] = { ...clients[clientId], ...patch };
    else delete clients[clientId];
    controls.clients = clients;
    this.save(revision, controls);
  }
  profile(p: ProfileRecord, controls = this.read().controls) {
    const flags = resolveControls(controls, p.id);
    return p.isProtected || p.unmanaged ? p : { ...p, ...flags };
  }
}
