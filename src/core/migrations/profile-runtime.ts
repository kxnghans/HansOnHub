import type { Database } from "bun:sqlite";
import { reconcileLegacyRecoveryTable } from "./legacy-upgrade";
import schema from "./0010_profile_runtime.sql" with { type: "text" };

export const profileRuntimeSql = schema;

// Runs inside the numbered migration. Draft installations may have only some
// of the auxiliary tables. A missing tier denotes a legacy advisory.
export function importRecovery(db: Database) {
  const exists = (name: string) => db.query("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  if (exists("recovery_runtime")) db.exec(`
    INSERT INTO profile_runtime_state(profile,revision,last_fact_json)
      SELECT profile,revision,last_fact FROM recovery_runtime;
    DROP TABLE recovery_runtime;`);
  if (exists("recovery_fenced_ops")) db.exec(`
    INSERT INTO profile_ops
      SELECT op_id,profile,client_id,tab_id,origin,action,'fenced',1,subcode,dispatch_outcome,recorded_at FROM recovery_fenced_ops;
    DROP TABLE recovery_fenced_ops;`);
  if (exists("recovery_dispatch")) db.exec(`
    INSERT OR IGNORE INTO profile_ops
      SELECT op_id,profile,client_id,tab_id,origin,action,'in_flight',ask,NULL,NULL,recorded_at FROM recovery_dispatch;
    DROP TABLE recovery_dispatch;`);
  if (exists("recovery")) {
    reconcileLegacyRecoveryTable(db);
    db.exec(`
      INSERT INTO profile_runtime_state(profile,control_json)
        SELECT profile,json_object('origin',origin,'pausedAt',paused_at) FROM recovery WHERE paused=1
        ON CONFLICT(profile) DO UPDATE SET control_json=excluded.control_json;
      INSERT OR IGNORE INTO profile_ops
        SELECT pending,profile,coalesce(owner,''),NULL,origin,action,'in_flight',NULL,NULL,NULL,
          coalesce(recorded_at,strftime('%Y-%m-%dT%H:%M:%fZ','now')) FROM recovery WHERE pending IS NOT NULL;
      DROP TABLE recovery;`);
  }
}
