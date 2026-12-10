-- HansOnHub Beta Hardening, Per-Node Pairing Tokens, and Relay Tier Schema (Idempotent)
-- Builds on 0001_control_plane.sql to lock down default privileges, scope all RLS policies
-- strictly to `authenticated`, make `audit_events` append-only over PostgREST, add per-node
-- hashed pairing/rotation/verification RPCs, and support tier-aware fair-use relay quotas.

-- ---------------------------------------------------------------------------
-- 1. Extensions & Default Privilege Lockdown
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- Strip default privileges on future objects created in public so new tables,
-- sequences, or functions are never implicitly exposed via PostgREST.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Extend public.nodes for Pairing Token Lifecycle & Relay Tiers
-- ---------------------------------------------------------------------------
ALTER TABLE public.nodes ADD COLUMN IF NOT EXISTS pairing_token_expires_at timestamptz;
ALTER TABLE public.nodes ADD COLUMN IF NOT EXISTS pairing_token_rotated_at timestamptz;
ALTER TABLE public.nodes ADD COLUMN IF NOT EXISTS relay_tier text NOT NULL DEFAULT 'free';

ALTER TABLE public.nodes DROP CONSTRAINT IF EXISTS nodes_relay_tier_check;
ALTER TABLE public.nodes ADD CONSTRAINT nodes_relay_tier_check
  CHECK (relay_tier IN ('free', 'pro', 'cloud', 'team'));

-- ---------------------------------------------------------------------------
-- 3. Re-scope ALL RLS Policies Strictly TO authenticated (Never TO public)
-- ---------------------------------------------------------------------------

-- operator_accounts policies
DROP POLICY IF EXISTS operator_accounts_select_own ON public.operator_accounts;
CREATE POLICY operator_accounts_select_own ON public.operator_accounts
  FOR SELECT TO authenticated
  USING (auth.uid() = id);

DROP POLICY IF EXISTS operator_accounts_insert_own ON public.operator_accounts;
CREATE POLICY operator_accounts_insert_own ON public.operator_accounts
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS operator_accounts_update_own ON public.operator_accounts;
CREATE POLICY operator_accounts_update_own ON public.operator_accounts
  FOR UPDATE TO authenticated
  USING (auth.uid() = id)
  WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS operator_accounts_delete_own ON public.operator_accounts;
CREATE POLICY operator_accounts_delete_own ON public.operator_accounts
  FOR DELETE TO authenticated
  USING (auth.uid() = id);

-- nodes policies
DROP POLICY IF EXISTS nodes_select_own ON public.nodes;
CREATE POLICY nodes_select_own ON public.nodes
  FOR SELECT TO authenticated
  USING (auth.uid() = owner_id);

DROP POLICY IF EXISTS nodes_insert_own ON public.nodes;
CREATE POLICY nodes_insert_own ON public.nodes
  FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS nodes_update_own ON public.nodes;
CREATE POLICY nodes_update_own ON public.nodes
  FOR UPDATE TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (auth.uid() = owner_id);

DROP POLICY IF EXISTS nodes_delete_own ON public.nodes;
CREATE POLICY nodes_delete_own ON public.nodes
  FOR DELETE TO authenticated
  USING (auth.uid() = owner_id);

-- node_profiles policies (qualified outer columns prevent tenant confusion)
DROP POLICY IF EXISTS node_profiles_select_own ON public.node_profiles;
CREATE POLICY node_profiles_select_own ON public.node_profiles
  FOR SELECT TO authenticated
  USING (auth.uid() = owner_id);

DROP POLICY IF EXISTS node_profiles_insert_own ON public.node_profiles;
CREATE POLICY node_profiles_insert_own ON public.node_profiles
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = node_profiles.node_id AND n.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS node_profiles_update_own ON public.node_profiles;
CREATE POLICY node_profiles_update_own ON public.node_profiles
  FOR UPDATE TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = node_profiles.node_id AND n.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS node_profiles_delete_own ON public.node_profiles;
CREATE POLICY node_profiles_delete_own ON public.node_profiles
  FOR DELETE TO authenticated
  USING (auth.uid() = owner_id);

-- node_policies policies (verifies cross-table node_profile ownership)
DROP POLICY IF EXISTS node_policies_select_own ON public.node_policies;
CREATE POLICY node_policies_select_own ON public.node_policies
  FOR SELECT TO authenticated
  USING (auth.uid() = owner_id);

DROP POLICY IF EXISTS node_policies_insert_own ON public.node_policies;
CREATE POLICY node_policies_insert_own ON public.node_policies
  FOR INSERT TO authenticated
  WITH CHECK (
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
  FOR UPDATE TO authenticated
  USING (auth.uid() = owner_id)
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
  FOR DELETE TO authenticated
  USING (auth.uid() = owner_id);

-- approval_requests policies (verifies cross-table node ownership)
DROP POLICY IF EXISTS approval_requests_select_own ON public.approval_requests;
CREATE POLICY approval_requests_select_own ON public.approval_requests
  FOR SELECT TO authenticated
  USING (auth.uid() = owner_id);

DROP POLICY IF EXISTS approval_requests_insert_own ON public.approval_requests;
CREATE POLICY approval_requests_insert_own ON public.approval_requests
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = approval_requests.node_id AND n.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS approval_requests_update_own ON public.approval_requests;
CREATE POLICY approval_requests_update_own ON public.approval_requests
  FOR UPDATE TO authenticated
  USING (auth.uid() = owner_id)
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = approval_requests.node_id AND n.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS approval_requests_delete_own ON public.approval_requests;
CREATE POLICY approval_requests_delete_own ON public.approval_requests
  FOR DELETE TO authenticated
  USING (auth.uid() = owner_id);

-- audit_events policies: append-only via PostgREST (SELECT + INSERT only)
DROP POLICY IF EXISTS audit_events_select_own ON public.audit_events;
CREATE POLICY audit_events_select_own ON public.audit_events
  FOR SELECT TO authenticated
  USING (auth.uid() = owner_id);

DROP POLICY IF EXISTS audit_events_insert_own ON public.audit_events;
CREATE POLICY audit_events_insert_own ON public.audit_events
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = audit_events.node_id AND n.owner_id = auth.uid()
    )
  );

-- Remove mutation/deletion policies and revoke DELETE so operators cannot selectively tamper with audit history.
DROP POLICY IF EXISTS audit_events_update_own ON public.audit_events;
DROP POLICY IF EXISTS audit_events_delete_own ON public.audit_events;
REVOKE UPDATE, DELETE ON TABLE public.audit_events FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.audit_events TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Update Column-Level Grants on public.nodes (Still Excluding pairing_token_hash)
-- ---------------------------------------------------------------------------
REVOKE ALL ON TABLE public.nodes FROM PUBLIC, anon, authenticated;

GRANT SELECT (
  id,
  owner_id,
  name,
  platform,
  daemon_version,
  status,
  last_seen_at,
  created_at,
  revoked_at,
  pairing_token_expires_at,
  pairing_token_rotated_at,
  relay_tier
) ON TABLE public.nodes TO authenticated;

-- Restrict direct INSERT/UPDATE columns so authenticated callers cannot forge relay_tier
-- or directly manipulate token hashes/expiry outside the pairing RPCs.
GRANT INSERT (
  id,
  owner_id,
  name,
  platform,
  daemon_version,
  pairing_token_hash,
  status,
  last_seen_at,
  created_at,
  revoked_at
) ON TABLE public.nodes TO authenticated;

GRANT UPDATE (
  name,
  platform,
  daemon_version,
  status,
  last_seen_at,
  revoked_at
) ON TABLE public.nodes TO authenticated;

GRANT DELETE ON TABLE public.nodes TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Privacy Export & Cascade-Safe Purge RPCs
-- ---------------------------------------------------------------------------

-- Export the authenticated operator's control-plane metadata including relay_tier and
-- pairing_token_expires_at while strictly excluding pairing_token_hash.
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
          'relay_tier', n.relay_tier,
          'pairing_token_expires_at', n.pairing_token_expires_at,
          'pairing_token_rotated_at', n.pairing_token_rotated_at,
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

REVOKE ALL ON FUNCTION public.export_operator_privacy_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.export_operator_privacy_data() TO authenticated;

-- Upgrade purge_operator_control_data() to SECURITY DEFINER so full privacy deletion
-- cascades through append-only audit_events while strictly scoping deletes to auth.uid().
CREATE OR REPLACE FUNCTION public.purge_operator_control_data()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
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

REVOKE ALL ON FUNCTION public.purge_operator_control_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_operator_control_data() TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Per-Node Pairing Token Issuance, Rotation, Verification & Health RPCs
-- ---------------------------------------------------------------------------

-- Issue a 32-byte random pairing token (`hsn_node_<hex>`) for a new or caller-owned
-- non-revoked node, persisting only its SHA-256 hex digest and expiry timestamp.
CREATE OR REPLACE FUNCTION public.issue_node_pairing_token(
  p_node_id text,
  p_name text,
  p_platform text DEFAULT 'unknown',
  p_daemon_version text DEFAULT '0.1.0',
  p_ttl_hours integer DEFAULT 720
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_name text;
  v_platform text;
  v_daemon_version text;
  v_token text;
  v_token_hash text;
  v_now timestamptz := now();
  v_expires_at timestamptz;
  v_existing_owner uuid;
  v_existing_status text;
  v_relay_tier text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to issue node pairing token';
  END IF;

  IF p_node_id IS NULL OR p_node_id !~ '^[a-z0-9][a-z0-9_-]{0,63}$' THEN
    RAISE EXCEPTION 'Invalid node_id format';
  END IF;

  v_name := btrim(COALESCE(p_name, ''));
  IF char_length(v_name) < 1 OR char_length(v_name) > 128 THEN
    RAISE EXCEPTION 'Node name must be between 1 and 128 characters';
  END IF;

  IF p_ttl_hours IS NULL OR p_ttl_hours < 1 OR p_ttl_hours > 8760 THEN
    RAISE EXCEPTION 'p_ttl_hours must be between 1 and 8760';
  END IF;

  v_platform := COALESCE(NULLIF(btrim(COALESCE(p_platform, '')), ''), 'unknown');
  v_daemon_version := COALESCE(NULLIF(btrim(COALESCE(p_daemon_version, '')), ''), '0.1.0');

  -- Ensure operator_accounts exists even if a user predated the auth signup trigger.
  INSERT INTO public.operator_accounts (id)
  VALUES (v_uid)
  ON CONFLICT (id) DO NOTHING;

  v_token := 'hsn_node_' || encode(extensions.gen_random_bytes(32), 'hex');
  v_token_hash := encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex');
  v_expires_at := v_now + make_interval(hours => p_ttl_hours);

  -- Lock any existing row to enforce ownership and reject claiming another operator's node ID.
  SELECT owner_id, status, relay_tier
  INTO v_existing_owner, v_existing_status, v_relay_tier
  FROM public.nodes
  WHERE id = p_node_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing_owner IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'Node ID is already registered to another operator';
    END IF;
    IF v_existing_status = 'revoked' THEN
      RAISE EXCEPTION 'Cannot issue pairing token for a revoked node';
    END IF;

    UPDATE public.nodes
    SET
      name = v_name,
      platform = v_platform,
      daemon_version = v_daemon_version,
      pairing_token_hash = v_token_hash,
      pairing_token_expires_at = v_expires_at,
      pairing_token_rotated_at = v_now
    WHERE id = p_node_id
      AND owner_id = v_uid
      AND status <> 'revoked'
    RETURNING relay_tier INTO v_relay_tier;
  ELSE
    INSERT INTO public.nodes (
      id,
      owner_id,
      name,
      platform,
      daemon_version,
      pairing_token_hash,
      pairing_token_expires_at,
      pairing_token_rotated_at,
      status
    )
    VALUES (
      p_node_id,
      v_uid,
      v_name,
      v_platform,
      v_daemon_version,
      v_token_hash,
      v_expires_at,
      v_now,
      'offline'
    )
    RETURNING relay_tier INTO v_relay_tier;
  END IF;

  RETURN jsonb_build_object(
    'node_id', p_node_id,
    'pairing_token', v_token,
    'expires_at', v_expires_at,
    'relay_tier', v_relay_tier
  );
END;
$$;

REVOKE ALL ON FUNCTION public.issue_node_pairing_token(text, text, text, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_node_pairing_token(text, text, text, text, integer) TO authenticated;

-- Rotate the pairing token hash and expiry for an active node owned by the authenticated caller.
CREATE OR REPLACE FUNCTION public.rotate_node_pairing_token(
  p_node_id text,
  p_ttl_hours integer DEFAULT 720
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_token text;
  v_token_hash text;
  v_now timestamptz := now();
  v_expires_at timestamptz;
  v_relay_tier text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to rotate node pairing token';
  END IF;

  IF p_node_id IS NULL OR p_node_id !~ '^[a-z0-9][a-z0-9_-]{0,63}$' THEN
    RAISE EXCEPTION 'Invalid node_id format';
  END IF;

  IF p_ttl_hours IS NULL OR p_ttl_hours < 1 OR p_ttl_hours > 8760 THEN
    RAISE EXCEPTION 'p_ttl_hours must be between 1 and 8760';
  END IF;

  v_token := 'hsn_node_' || encode(extensions.gen_random_bytes(32), 'hex');
  v_token_hash := encode(extensions.digest(convert_to(v_token, 'UTF8'), 'sha256'), 'hex');
  v_expires_at := v_now + make_interval(hours => p_ttl_hours);

  UPDATE public.nodes
  SET
    pairing_token_hash = v_token_hash,
    pairing_token_expires_at = v_expires_at,
    pairing_token_rotated_at = v_now
  WHERE id = p_node_id
    AND owner_id = v_uid
    AND status <> 'revoked'
  RETURNING relay_tier INTO v_relay_tier;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active node not found for operator';
  END IF;

  RETURN jsonb_build_object(
    'node_id', p_node_id,
    'pairing_token', v_token,
    'expires_at', v_expires_at,
    'rotated_at', v_now,
    'relay_tier', v_relay_tier
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rotate_node_pairing_token(text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_node_pairing_token(text, integer) TO authenticated;

-- Verify a node's presented SHA-256 relay token hash in constant time for the Cloudflare relay.
-- Callable strictly by service_role; never exposed to anon or authenticated users.
CREATE OR REPLACE FUNCTION public.verify_node_relay_token(
  p_node_id text,
  p_token_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_stored_hash text;
  v_relay_tier text;
  v_presented_norm text;
  v_stored_norm text;
  v_stored_digest bytea;
  v_presented_digest bytea;
  v_diff integer := 0;
  v_idx integer;
  v_authorized boolean := false;
BEGIN
  IF p_node_id IS NULL OR p_node_id !~ '^[a-z0-9][a-z0-9_-]{0,63}$' THEN
    RETURN jsonb_build_object('authorized', false, 'relay_tier', null);
  END IF;

  v_presented_norm := lower(btrim(COALESCE(p_token_hash, '')));
  IF v_presented_norm !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('authorized', false, 'relay_tier', null);
  END IF;

  SELECT pairing_token_hash, relay_tier
  INTO v_stored_hash, v_relay_tier
  FROM public.nodes
  WHERE id = p_node_id
    AND status <> 'revoked'
    AND (pairing_token_expires_at IS NULL OR pairing_token_expires_at > now());

  IF NOT FOUND OR v_stored_hash IS NULL THEN
    RETURN jsonb_build_object('authorized', false, 'relay_tier', null);
  END IF;

  v_stored_norm := lower(btrim(v_stored_hash));
  IF v_stored_norm !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object('authorized', false, 'relay_tier', null);
  END IF;

  -- Constant-time 32-byte digest comparison avoids early-exit timing leaks.
  v_stored_digest := extensions.digest(convert_to(v_stored_norm, 'UTF8'), 'sha256');
  v_presented_digest := extensions.digest(convert_to(v_presented_norm, 'UTF8'), 'sha256');

  FOR v_idx IN 0..31 LOOP
    v_diff := v_diff | (get_byte(v_stored_digest, v_idx) # get_byte(v_presented_digest, v_idx));
  END LOOP;

  v_authorized := (v_diff = 0) AND (encode(v_stored_digest, 'hex') = encode(v_presented_digest, 'hex'));

  IF v_authorized THEN
    RETURN jsonb_build_object('authorized', true, 'relay_tier', v_relay_tier);
  END IF;

  RETURN jsonb_build_object('authorized', false, 'relay_tier', null);
END;
$$;

REVOKE ALL ON FUNCTION public.verify_node_relay_token(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_node_relay_token(text, text) TO service_role;

-- Lightweight authenticated control-plane health probe inheriting caller RLS.
CREATE OR REPLACE FUNCTION public.check_control_plane_health()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_account_exists boolean := false;
  v_node_count integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to check control-plane health';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.operator_accounts
    WHERE id = v_uid
  )
  INTO v_account_exists;

  SELECT count(*)::integer
  INTO v_node_count
  FROM public.nodes
  WHERE owner_id = v_uid;

  RETURN jsonb_build_object(
    'ok', true,
    'schema_version', '0002',
    'checked_at', now(),
    'account_provisioned', v_account_exists,
    'node_count', v_node_count
  );
END;
$$;

REVOKE ALL ON FUNCTION public.check_control_plane_health() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_control_plane_health() TO authenticated;
