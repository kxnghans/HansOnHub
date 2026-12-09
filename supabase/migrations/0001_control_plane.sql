-- HansOnHub Phase 2 Control-Plane Schema (Idempotent)
-- Data Boundary: stores operator account metadata, node/profile metadata,
-- canonical origin policies, bounded approval requests, and minimal audit events ONLY.
-- Cookies, session tokens, vault credentials, private action digests, page payloads,
-- screenshots, and full URLs (paths, queries, fragments) MUST NEVER be stored here.

-- ---------------------------------------------------------------------------
-- 1. Operator Accounts (1:1 with Supabase auth.users)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.operator_accounts (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  display_name text,
  telemetry_enabled boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Automatically provision an operator_accounts row when a Supabase Auth user signs up.
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.operator_accounts (id, display_name)
  VALUES (
    NEW.id,
    NULLIF(btrim(COALESCE(NEW.raw_user_meta_data ->> 'display_name', '')), '')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();

-- ---------------------------------------------------------------------------
-- 2. Paired Local / Hybrid Nodes
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.nodes (
  id text PRIMARY KEY,
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.operator_accounts(id) ON DELETE CASCADE,
  name text NOT NULL,
  platform text NOT NULL,
  daemon_version text NOT NULL,
  pairing_token_hash text NOT NULL,
  status text NOT NULL DEFAULT 'offline' CHECK (status IN ('online', 'offline', 'revoked')),
  last_seen_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz
);

-- Enforce monotonic revocation and immutable ownership on node updates.
CREATE OR REPLACE FUNCTION public.enforce_node_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.owner_id IS DISTINCT FROM OLD.owner_id THEN
    RAISE EXCEPTION 'nodes.owner_id is immutable';
  END IF;

  IF OLD.status = 'revoked' THEN
    IF NEW.status IS DISTINCT FROM 'revoked' THEN
      RAISE EXCEPTION 'Revoked node cannot transition back to %', NEW.status;
    END IF;
    IF NEW.revoked_at IS NULL THEN
      NEW.revoked_at := COALESCE(OLD.revoked_at, now());
    END IF;
  ELSIF NEW.status = 'revoked' AND NEW.revoked_at IS NULL THEN
    NEW.revoked_at := now();
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_nodes_enforce_status_transition ON public.nodes;
CREATE TRIGGER trg_nodes_enforce_status_transition
  BEFORE UPDATE ON public.nodes
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_node_status_transition();

-- ---------------------------------------------------------------------------
-- 3. Node Browser Profiles (Metadata & Health State Only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.node_profiles (
  node_id text NOT NULL REFERENCES public.nodes(id) ON DELETE CASCADE,
  profile_id text NOT NULL,
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.operator_accounts(id) ON DELETE CASCADE,
  display_name text NOT NULL,
  health_status text NOT NULL DEFAULT 'unknown'
    CHECK (health_status IN ('authenticated', 'needs_reauth', 'browser_stopped', 'unknown')),
  last_health_check_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (node_id, profile_id)
);

-- ---------------------------------------------------------------------------
-- 4. Scoped Canonical Origin Policies
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.node_policies (
  id text PRIMARY KEY,
  node_id text NOT NULL REFERENCES public.nodes(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.operator_accounts(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  profile_id text NOT NULL,
  origin text NOT NULL,
  read_allowed boolean NOT NULL DEFAULT true,
  interact_mode text NOT NULL DEFAULT 'deny' CHECK (interact_mode IN ('deny', 'approve', 'allow')),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  FOREIGN KEY (node_id, profile_id) REFERENCES public.node_profiles(node_id, profile_id) ON DELETE CASCADE
);

-- Idempotent upgrades for existing databases.
ALTER TABLE public.node_policies ADD COLUMN IF NOT EXISTS expires_at timestamptz;
ALTER TABLE public.node_policies DROP CONSTRAINT IF EXISTS node_policies_origin_check;
ALTER TABLE public.node_policies ADD CONSTRAINT node_policies_origin_check CHECK (
  origin ~ '^https?://(\[[0-9a-fA-F:]+\]|[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*)(:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$'
  AND NOT (origin LIKE 'http://%:80' OR origin LIKE 'https://%:443')
);

-- ---------------------------------------------------------------------------
-- 5. Single-Use Write Approval Requests (Bounded, Fixed-Label Metadata Only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.approval_requests (
  id text PRIMARY KEY,
  node_id text NOT NULL REFERENCES public.nodes(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.operator_accounts(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  profile_id text NOT NULL,
  origin text NOT NULL,
  action_type text NOT NULL CHECK (action_type IN ('click', 'fill', 'type', 'press', 'select')),
  target_summary text NOT NULL CHECK (char_length(target_summary) <= 200),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'denied', 'consumed', 'expired')),
  expires_at timestamptz NOT NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Idempotent upgrades: remove local action digest column and tighten origin/timestamp checks.
ALTER TABLE public.approval_requests DROP COLUMN IF EXISTS target_hash;
ALTER TABLE public.approval_requests DROP CONSTRAINT IF EXISTS approval_requests_origin_check;
ALTER TABLE public.approval_requests ADD CONSTRAINT approval_requests_origin_check CHECK (
  origin ~ '^https?://(\[[0-9a-fA-F:]+\]|[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*)(:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$'
  AND NOT (origin LIKE 'http://%:80' OR origin LIKE 'https://%:443')
);
ALTER TABLE public.approval_requests DROP CONSTRAINT IF EXISTS approval_requests_decided_at_check;
ALTER TABLE public.approval_requests ADD CONSTRAINT approval_requests_decided_at_check CHECK (
  (status = 'pending' AND decided_at IS NULL)
  OR (status IN ('approved', 'denied', 'consumed') AND decided_at IS NOT NULL)
  OR (status = 'expired')
);

-- Enforce strictly monotonic, single-use approval state transitions.
CREATE OR REPLACE FUNCTION public.enforce_approval_request_transition()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.node_id IS DISTINCT FROM OLD.node_id
     OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
     OR NEW.client_id IS DISTINCT FROM OLD.client_id
     OR NEW.profile_id IS DISTINCT FROM OLD.profile_id
     OR NEW.origin IS DISTINCT FROM OLD.origin
     OR NEW.action_type IS DISTINCT FROM OLD.action_type
     OR NEW.target_summary IS DISTINCT FROM OLD.target_summary
     OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'approval_requests immutable fields cannot be modified';
  END IF;

  IF NEW.status = OLD.status THEN
    IF NEW.decided_at IS DISTINCT FROM OLD.decided_at THEN
      RAISE EXCEPTION 'approval_requests.decided_at cannot be modified without a valid status transition';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'pending' THEN
    IF NEW.status IN ('approved', 'denied') THEN
      IF OLD.expires_at <= now() THEN
        RAISE EXCEPTION 'Cannot decide an expired approval request';
      END IF;
      NEW.decided_at := COALESCE(NEW.decided_at, now());
      RETURN NEW;
    ELSIF NEW.status = 'expired' THEN
      RETURN NEW;
    END IF;
  ELSIF OLD.status = 'approved' THEN
    IF NEW.status = 'consumed' THEN
      IF OLD.expires_at <= now() THEN
        RAISE EXCEPTION 'Cannot consume an expired approval request';
      END IF;
      NEW.decided_at := OLD.decided_at;
      RETURN NEW;
    ELSIF NEW.status = 'expired' THEN
      NEW.decided_at := OLD.decided_at;
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'Invalid approval_requests status transition from % to %', OLD.status, NEW.status;
END;
$$;

DROP TRIGGER IF EXISTS trg_approval_requests_enforce_transition ON public.approval_requests;
CREATE TRIGGER trg_approval_requests_enforce_transition
  BEFORE UPDATE ON public.approval_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_approval_request_transition();

-- ---------------------------------------------------------------------------
-- 6. Minimal Audit Events (Canonical Origin + Decision + Reason Code Only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.audit_events (
  id bigserial PRIMARY KEY,
  ts timestamptz NOT NULL DEFAULT now(),
  node_id text NOT NULL REFERENCES public.nodes(id) ON DELETE CASCADE,
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.operator_accounts(id) ON DELETE CASCADE,
  local_event_id text,
  client_id text,
  profile_id text,
  action text NOT NULL,
  origin text,
  decision text NOT NULL CHECK (decision IN ('allow', 'deny', 'error')),
  reason_code text NOT NULL
);

-- Idempotent upgrades: add local_event_id for retry deduplication and tighten origin check.
ALTER TABLE public.audit_events ADD COLUMN IF NOT EXISTS local_event_id text;
ALTER TABLE public.audit_events DROP CONSTRAINT IF EXISTS audit_events_origin_check;
ALTER TABLE public.audit_events ADD CONSTRAINT audit_events_origin_check CHECK (
  origin IS NULL OR (
    origin ~ '^https?://(\[[0-9a-fA-F:]+\]|[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*)(:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$'
    AND NOT (origin LIKE 'http://%:80' OR origin LIKE 'https://%:443')
  )
);

-- ---------------------------------------------------------------------------
-- Indexes
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_nodes_owner_id ON public.nodes (owner_id);
CREATE INDEX IF NOT EXISTS idx_nodes_owner_status ON public.nodes (owner_id, status);
CREATE INDEX IF NOT EXISTS idx_node_profiles_owner_id ON public.node_profiles (owner_id);
CREATE INDEX IF NOT EXISTS idx_node_policies_owner_id ON public.node_policies (owner_id);
CREATE INDEX IF NOT EXISTS idx_node_policies_node_profile ON public.node_policies (node_id, profile_id);
CREATE INDEX IF NOT EXISTS idx_approval_requests_owner_id ON public.approval_requests (owner_id);
CREATE INDEX IF NOT EXISTS idx_approval_requests_node_status ON public.approval_requests (node_id, status);
CREATE INDEX IF NOT EXISTS idx_audit_events_owner_ts ON public.audit_events (owner_id, ts DESC);
CREATE INDEX IF NOT EXISTS idx_audit_events_node_ts ON public.audit_events (node_id, ts DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_audit_events_node_local_event ON public.audit_events (node_id, local_event_id);

-- ---------------------------------------------------------------------------
-- Row-Level Security (Enabled AND Forced on All 6 Control-Plane Tables)
-- ---------------------------------------------------------------------------
ALTER TABLE public.operator_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operator_accounts FORCE ROW LEVEL SECURITY;

ALTER TABLE public.nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.nodes FORCE ROW LEVEL SECURITY;

ALTER TABLE public.node_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.node_profiles FORCE ROW LEVEL SECURITY;

ALTER TABLE public.node_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.node_policies FORCE ROW LEVEL SECURITY;

ALTER TABLE public.approval_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.approval_requests FORCE ROW LEVEL SECURITY;

ALTER TABLE public.audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_events FORCE ROW LEVEL SECURITY;

-- operator_accounts policies (owner = auth.uid())
DROP POLICY IF EXISTS operator_accounts_select_own ON public.operator_accounts;
CREATE POLICY operator_accounts_select_own ON public.operator_accounts
  FOR SELECT USING (auth.uid() = id);

DROP POLICY IF EXISTS operator_accounts_insert_own ON public.operator_accounts;
CREATE POLICY operator_accounts_insert_own ON public.operator_accounts
  FOR INSERT WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS operator_accounts_update_own ON public.operator_accounts;
CREATE POLICY operator_accounts_update_own ON public.operator_accounts
  FOR UPDATE USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS operator_accounts_delete_own ON public.operator_accounts;
CREATE POLICY operator_accounts_delete_own ON public.operator_accounts
  FOR DELETE USING (auth.uid() = id);

-- nodes policies (owner_id = auth.uid())
DROP POLICY IF EXISTS nodes_select_own ON public.nodes;
CREATE POLICY nodes_select_own ON public.nodes
  FOR SELECT USING (auth.uid() = owner_id);

DROP POLICY IF EXISTS nodes_insert_own ON public.nodes;
CREATE POLICY nodes_insert_own ON public.nodes
  FOR INSERT WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS nodes_update_own ON public.nodes;
CREATE POLICY nodes_update_own ON public.nodes
  FOR UPDATE USING (auth.uid() = owner_id) WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS nodes_delete_own ON public.nodes;
CREATE POLICY nodes_delete_own ON public.nodes
  FOR DELETE USING (auth.uid() = owner_id);

-- node_profiles policies (verifies cross-table node ownership with qualified outer columns)
DROP POLICY IF EXISTS node_profiles_select_own ON public.node_profiles;
CREATE POLICY node_profiles_select_own ON public.node_profiles
  FOR SELECT USING (auth.uid() = owner_id);

DROP POLICY IF EXISTS node_profiles_insert_own ON public.node_profiles;
CREATE POLICY node_profiles_insert_own ON public.node_profiles
  FOR INSERT WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = node_profiles.node_id AND n.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS node_profiles_update_own ON public.node_profiles;
CREATE POLICY node_profiles_update_own ON public.node_profiles
  FOR UPDATE USING (auth.uid() = owner_id)
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = node_profiles.node_id AND n.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS node_profiles_delete_own ON public.node_profiles;
CREATE POLICY node_profiles_delete_own ON public.node_profiles
  FOR DELETE USING (auth.uid() = owner_id);

-- node_policies policies (verifies cross-table node_profile ownership with qualified outer columns)
DROP POLICY IF EXISTS node_policies_select_own ON public.node_policies;
CREATE POLICY node_policies_select_own ON public.node_policies
  FOR SELECT USING (auth.uid() = owner_id);

DROP POLICY IF EXISTS node_policies_insert_own ON public.node_policies;
CREATE POLICY node_policies_insert_own ON public.node_policies
  FOR INSERT WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.node_profiles np
      WHERE np.node_id = node_policies.node_id
        AND np.profile_id = node_policies.profile_id
        AND np.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS node_policies_update_own ON public.node_policies;
CREATE POLICY node_policies_update_own ON public.node_policies
  FOR UPDATE USING (auth.uid() = owner_id)
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.node_profiles np
      WHERE np.node_id = node_policies.node_id
        AND np.profile_id = node_policies.profile_id
        AND np.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS node_policies_delete_own ON public.node_policies;
CREATE POLICY node_policies_delete_own ON public.node_policies
  FOR DELETE USING (auth.uid() = owner_id);

-- approval_requests policies (verifies cross-table node ownership with qualified outer columns)
DROP POLICY IF EXISTS approval_requests_select_own ON public.approval_requests;
CREATE POLICY approval_requests_select_own ON public.approval_requests
  FOR SELECT USING (auth.uid() = owner_id);

DROP POLICY IF EXISTS approval_requests_insert_own ON public.approval_requests;
CREATE POLICY approval_requests_insert_own ON public.approval_requests
  FOR INSERT WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = approval_requests.node_id AND n.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS approval_requests_update_own ON public.approval_requests;
CREATE POLICY approval_requests_update_own ON public.approval_requests
  FOR UPDATE USING (auth.uid() = owner_id)
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = approval_requests.node_id AND n.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS approval_requests_delete_own ON public.approval_requests;
CREATE POLICY approval_requests_delete_own ON public.approval_requests
  FOR DELETE USING (auth.uid() = owner_id);

-- audit_events policies (verifies cross-table node ownership with qualified outer columns)
DROP POLICY IF EXISTS audit_events_select_own ON public.audit_events;
CREATE POLICY audit_events_select_own ON public.audit_events
  FOR SELECT USING (auth.uid() = owner_id);

DROP POLICY IF EXISTS audit_events_insert_own ON public.audit_events;
CREATE POLICY audit_events_insert_own ON public.audit_events
  FOR INSERT WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = audit_events.node_id AND n.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS audit_events_update_own ON public.audit_events;
CREATE POLICY audit_events_update_own ON public.audit_events
  FOR UPDATE USING (auth.uid() = owner_id)
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = audit_events.node_id AND n.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS audit_events_delete_own ON public.audit_events;
CREATE POLICY audit_events_delete_own ON public.audit_events
  FOR DELETE USING (auth.uid() = owner_id);

-- ---------------------------------------------------------------------------
-- Data & Privacy RPCs (SECURITY INVOKER: strictly inherits caller RLS)
-- ---------------------------------------------------------------------------

-- Export the authenticated operator's own control-plane metadata as JSONB.
-- Explicitly excludes pairing_token_hash so credential hashes never leave the DB.
CREATE OR REPLACE FUNCTION public.export_operator_privacy_data()
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'exported_at', now(),
    'account', (
      SELECT to_jsonb(a)
      FROM public.operator_accounts a
      WHERE a.id = auth.uid()
    ),
    'nodes', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', n.id,
          'owner_id', n.owner_id,
          'name', n.name,
          'platform', n.platform,
          'daemon_version', n.daemon_version,
          'status', n.status,
          'last_seen_at', n.last_seen_at,
          'created_at', n.created_at,
          'revoked_at', n.revoked_at
        )
        ORDER BY n.created_at DESC
      )
      FROM public.nodes n
      WHERE n.owner_id = auth.uid()
    ), '[]'::jsonb),
    'node_profiles', COALESCE((
      SELECT jsonb_agg(to_jsonb(np) ORDER BY np.updated_at DESC)
      FROM public.node_profiles np
      WHERE np.owner_id = auth.uid()
    ), '[]'::jsonb),
    'node_policies', COALESCE((
      SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC)
      FROM public.node_policies p
      WHERE p.owner_id = auth.uid()
    ), '[]'::jsonb),
    'approval_requests', COALESCE((
      SELECT jsonb_agg(to_jsonb(ar) ORDER BY ar.created_at DESC)
      FROM public.approval_requests ar
      WHERE ar.owner_id = auth.uid()
    ), '[]'::jsonb),
    'audit_events', COALESCE((
      SELECT jsonb_agg(to_jsonb(ae))
      FROM (
        SELECT id, ts, node_id, owner_id, local_event_id, client_id, profile_id, action, origin, decision, reason_code
        FROM public.audit_events
        WHERE owner_id = auth.uid()
        ORDER BY ts DESC
        LIMIT 500
      ) ae
    ), '[]'::jsonb),
    'data_boundary_note',
      'Control-plane storage contains operator metadata, canonical origins, and minimal audit logs only. Cookies, session tokens, vault credentials, private action digests, page payloads, and screenshots remain local.'
  );
$$;

-- Purge all control-plane node records (and cascaded profiles, policies, approvals, audit events)
-- owned by the authenticated caller while strictly enforcing RLS.
CREATE OR REPLACE FUNCTION public.purge_operator_control_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_deleted_nodes integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to purge operator control data';
  END IF;

  DELETE FROM public.nodes
  WHERE owner_id = v_uid;

  GET DIAGNOSTICS v_deleted_nodes = ROW_COUNT;

  RETURN jsonb_build_object(
    'purged_nodes', v_deleted_nodes,
    'purged_at', now()
  );
END;
$$;

-- ---------------------------------------------------------------------------
-- Explicit Least-Privilege Grants (No reliance on project-default privileges)
-- ---------------------------------------------------------------------------

-- Strip default privileges from PUBLIC, anon, and authenticated before re-granting explicitly.
REVOKE ALL ON TABLE
  public.operator_accounts,
  public.nodes,
  public.node_profiles,
  public.node_policies,
  public.approval_requests,
  public.audit_events
FROM PUBLIC, anon, authenticated;

REVOKE ALL ON SEQUENCE public.audit_events_id_seq FROM PUBLIC, anon, authenticated;

-- Trigger functions are internal and must never be directly callable via PostgREST RPC.
REVOKE ALL ON FUNCTION public.handle_new_auth_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_node_status_transition() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.enforce_approval_request_transition() FROM PUBLIC, anon, authenticated;

-- Privacy RPCs are callable strictly by authenticated operators (never anon).
REVOKE ALL ON FUNCTION public.export_operator_privacy_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.export_operator_privacy_data() TO authenticated;

REVOKE ALL ON FUNCTION public.purge_operator_control_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_operator_control_data() TO authenticated;

-- Operator-owned tables with full RLS enforcement.
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.operator_accounts,
  public.node_profiles,
  public.node_policies,
  public.approval_requests
TO authenticated;

-- Nodes table: strictly exclude pairing_token_hash from API-readable/updatable columns.
GRANT SELECT (id, owner_id, name, platform, daemon_version, status, last_seen_at, created_at, revoked_at)
  ON TABLE public.nodes TO authenticated;
GRANT INSERT ON TABLE public.nodes TO authenticated;
GRANT UPDATE (name, platform, daemon_version, status, last_seen_at, revoked_at)
  ON TABLE public.nodes TO authenticated;
GRANT DELETE ON TABLE public.nodes TO authenticated;

-- Audit events are append-only via Data API (deletable for privacy purge / cascade).
GRANT SELECT, INSERT, DELETE ON TABLE public.audit_events TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.audit_events_id_seq TO authenticated;
