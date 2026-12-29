-- UNIQUE (client_id, profile_id, origin) already provides this lookup index.
DROP INDEX IF EXISTS idx_origin_policies_lookup;

-- Older databases can contain obsolete versions and orphaned workflows.
DELETE FROM workflows
WHERE NOT EXISTS (
  SELECT 1 FROM origin_policies p
  WHERE p.id = workflows.policy AND p.updated_at = workflows.version AND p.revoked_at IS NULL
);

-- Keep pruning atomic with every policy writer, including client revocation
-- and profile deletion via ON DELETE CASCADE.
CREATE TRIGGER IF NOT EXISTS prune_workflows_on_policy_update
AFTER UPDATE OF updated_at, revoked_at ON origin_policies
BEGIN
  DELETE FROM workflows
  WHERE policy = OLD.id AND (NEW.revoked_at IS NOT NULL OR version IS NOT NEW.updated_at);
END;

CREATE TRIGGER IF NOT EXISTS prune_workflows_on_policy_delete
AFTER DELETE ON origin_policies
BEGIN
  DELETE FROM workflows WHERE policy = OLD.id;
END;
