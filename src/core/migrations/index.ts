import { profileRuntimeSql, importRecovery } from "./profile-runtime";
import type { Database } from "bun:sqlite";
import initialSchemaSql from "./0001_initial_schema.sql" with { type: "text" };
import controlsAndPoliciesSql from "./0002_controls_and_policies.sql" with { type: "text" };
import recoveryAndWorkflowsSql from "./0003_recovery_and_workflows.sql" with { type: "text" };
import pausedAtAndIndexesSql from "./0004_paused_at_and_indexes.sql" with { type: "text" };
import agentTabsSql from "./0005_agent_tabs.sql" with { type: "text" };
import expandApprovalActionTypesSql from "./0006_expand_approval_action_types.sql" with { type: "text" };
import dropDuplicateOriginIndexSql from "./0007_drop_duplicate_origin_index.sql" with { type: "text" };
import profileLookupSql from "./0008_profile_lookup.sql" with { type: "text" };
import auditKeysetIndexSql from "./0009_audit_keyset_index.sql" with { type: "text" };
import {
  ensureWriteApprovalsCleanupCheck,
  reconcileLegacyCoreTables,
  reconcileLegacyPolicyTables,
  reconcileLegacyRecoveryTable,
} from "./legacy-upgrade";

export interface SqlMigration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
  /** Optional upgrade hook run before `sql` inside the same transaction for legacy pre-migration DBs. */
  readonly beforeApply?: (db: Database, previousVersion: number) => void;
  /** Optional upgrade hook run after `sql` inside the same transaction for legacy pre-migration DBs. */
  readonly afterApply?: (db: Database, previousVersion: number) => void;
}

/**
 * Ordered, statically embedded SQLite schema migrations.
 * Text imports bundle cleanly into `bun build --compile` binaries with zero filesystem reads.
 */
export const SCHEMA_MIGRATIONS: readonly SqlMigration[] = [
  {
    version: 1,
    name: "0001_initial_schema",
    sql: initialSchemaSql,
    afterApply: reconcileLegacyCoreTables,
  },
  {
    version: 2,
    name: "0002_controls_and_policies",
    sql: controlsAndPoliciesSql,
    beforeApply: (db, previousVersion) => {
      if (previousVersion > 0 && previousVersion < 2) {
        db.exec(initialSchemaSql);
        reconcileLegacyCoreTables(db);
      }
    },
    afterApply: reconcileLegacyPolicyTables,
  },
  {
    version: 3,
    name: "0003_recovery_and_workflows",
    sql: recoveryAndWorkflowsSql,
    beforeApply: (db, previousVersion) => {
      if (previousVersion > 0 && previousVersion < 3) {
        db.exec(initialSchemaSql);
        reconcileLegacyCoreTables(db);
        db.exec(controlsAndPoliciesSql);
        reconcileLegacyPolicyTables(db);
      }
    },
    afterApply: reconcileLegacyRecoveryTable,
  },
  {
    version: 4,
    name: "0004_paused_at_and_indexes",
    sql: pausedAtAndIndexesSql,
    beforeApply: (db, previousVersion) => {
      // Legacy pre-migration DBs stamped user_version = 3 before controls/recovery/blocked_origins
      // moved into numbered migrations; ensure tables and columns exist before creating indexes.
      if (previousVersion > 0 && previousVersion < 4) {
        db.exec(initialSchemaSql);
        reconcileLegacyCoreTables(db);
        db.exec(controlsAndPoliciesSql);
        reconcileLegacyPolicyTables(db);
        db.exec(recoveryAndWorkflowsSql);
        reconcileLegacyRecoveryTable(db);
      }
    },
    afterApply: reconcileLegacyRecoveryTable,
  },
  {
    version: 5,
    name: "0005_agent_tabs",
    sql: agentTabsSql,
    afterApply: ensureWriteApprovalsCleanupCheck,
  },
  {
    version: 6,
    name: "0006_expand_approval_action_types",
    sql: expandApprovalActionTypesSql,
  },
  {
    version: 7,
    name: "0007_drop_duplicate_origin_index",
    sql: dropDuplicateOriginIndexSql,
  },
  {
    version: 8,
    name: "0008_profile_lookup",
    sql: profileLookupSql,
  },
  {
    version: 9,
    name: "0009_audit_keyset_index",
    sql: auditKeysetIndexSql,
  },
  {
    version: 10,
    name: "0010_profile_runtime",
    sql: profileRuntimeSql,
    afterApply: importRecovery,
  },
];

export const SCHEMA_VERSION = SCHEMA_MIGRATIONS[SCHEMA_MIGRATIONS.length - 1]!.version;
