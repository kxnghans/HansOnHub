-- Expand write_approvals.action_type CHECK constraint to accept every approval-bearing
-- InteractActionType while preserving all existing approval rows and lookup indexes.

CREATE TABLE write_approvals_v6 (
  id TEXT PRIMARY KEY,
  client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  origin TEXT NOT NULL,
  action_type TEXT NOT NULL CHECK (action_type IN (
    'click',
    'double_click',
    'right_click',
    'drag',
    'fill',
    'fill_form',
    'paste',
    'select',
    'check',
    'uncheck',
    'press',
    'submit',
    'wait',
    'dialog',
    'evaluate',
    'upload_file',
    'capture_download',
    'cleanup_staged_file',
    'print_to_pdf'
  )),
  target_summary TEXT NOT NULL,
  target_hash TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'consumed', 'expired')),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  decided_at TEXT,
  consumed_at TEXT
);

INSERT INTO write_approvals_v6
  (id, client_id, profile_id, origin, action_type, target_summary, target_hash,
   status, created_at, expires_at, decided_at, consumed_at)
SELECT id, client_id, profile_id, origin, action_type, target_summary, target_hash,
       status, created_at, expires_at, decided_at, consumed_at
FROM write_approvals;

DROP TABLE write_approvals;
ALTER TABLE write_approvals_v6 RENAME TO write_approvals;

CREATE INDEX IF NOT EXISTS idx_write_approvals_status_expiry
  ON write_approvals (status, expires_at);

CREATE INDEX IF NOT EXISTS idx_write_approvals_client_status
  ON write_approvals (client_id, status);

CREATE INDEX IF NOT EXISTS idx_write_approvals_origin_lookup
  ON write_approvals (client_id, profile_id, origin, status);
