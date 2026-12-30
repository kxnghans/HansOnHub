-- Preserve exact-id precedence and deterministic ties for legacy mixed-case IDs.
CREATE INDEX IF NOT EXISTS idx_profiles_folded_id ON profiles(lower(id), id);
