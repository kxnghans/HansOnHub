-- HansOnHub Account Entitlements, Capped Free Relay Quotas, and Global Pause Kill Switch (Idempotent)
-- Builds on 0001_control_plane.sql, 0002_beta_hardening_and_pairing.sql, and 0003_oauth_and_remote_grants.sql:
-- 1. Adds server-managed account entitlement, cohort, monthly relay budget, and global pause columns on operator_accounts.
-- 2. Protects all entitlement/quota columns from direct authenticated INSERT/UPDATE via column-level grants.
-- 3. Adds authenticated RPC `set_operator_nodes_paused(p_paused boolean)` scoped strictly to auth.uid().
-- 4. Adds service_role-only RPC `record_and_check_relay_usage(p_node_id text)` with UTC month rollover.
-- 5. Updates `export_operator_privacy_data()` to include non-secret entitlement and usage fields.

-- ---------------------------------------------------------------------------
-- 1. Default Privilege Guard
-- ---------------------------------------------------------------------------
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Extend public.operator_accounts with Server-Managed Entitlements & Caps
-- ---------------------------------------------------------------------------
ALTER TABLE public.operator_accounts
  ADD COLUMN IF NOT EXISTS plan_tier text NOT NULL DEFAULT 'free';
ALTER TABLE public.operator_accounts
  ADD COLUMN IF NOT EXISTS access_cohort text NOT NULL DEFAULT 'public';
ALTER TABLE public.operator_accounts
  ADD COLUMN IF NOT EXISTS hosted_relay_enabled boolean NOT NULL DEFAULT true;
ALTER TABLE public.operator_accounts
  ADD COLUMN IF NOT EXISTS max_active_nodes integer NOT NULL DEFAULT 1;
ALTER TABLE public.operator_accounts
  ADD COLUMN IF NOT EXISTS max_profiles_per_node integer NOT NULL DEFAULT 2;
ALTER TABLE public.operator_accounts
  ADD COLUMN IF NOT EXISTS monthly_relay_call_cap integer NOT NULL DEFAULT 1000;
ALTER TABLE public.operator_accounts
  ADD COLUMN IF NOT EXISTS monthly_relay_calls_used integer NOT NULL DEFAULT 0;
ALTER TABLE public.operator_accounts
  ADD COLUMN IF NOT EXISTS relay_usage_period_start timestamptz NOT NULL DEFAULT now();
ALTER TABLE public.operator_accounts
  ADD COLUMN IF NOT EXISTS nodes_paused boolean NOT NULL DEFAULT false;

ALTER TABLE public.operator_accounts DROP CONSTRAINT IF EXISTS operator_accounts_plan_tier_check;
ALTER TABLE public.operator_accounts ADD CONSTRAINT operator_accounts_plan_tier_check
  CHECK (plan_tier IN ('free', 'relay', 'pro', 'cloud', 'team', 'enterprise'));

ALTER TABLE public.operator_accounts DROP CONSTRAINT IF EXISTS operator_accounts_access_cohort_check;
ALTER TABLE public.operator_accounts ADD CONSTRAINT operator_accounts_access_cohort_check
  CHECK (access_cohort IN ('developer', 'beta_tester', 'public'));

ALTER TABLE public.operator_accounts DROP CONSTRAINT IF EXISTS operator_accounts_max_active_nodes_check;
ALTER TABLE public.operator_accounts ADD CONSTRAINT operator_accounts_max_active_nodes_check
  CHECK (max_active_nodes >= 0);

ALTER TABLE public.operator_accounts DROP CONSTRAINT IF EXISTS operator_accounts_max_profiles_per_node_check;
ALTER TABLE public.operator_accounts ADD CONSTRAINT operator_accounts_max_profiles_per_node_check
  CHECK (max_profiles_per_node >= 1);

ALTER TABLE public.operator_accounts DROP CONSTRAINT IF EXISTS operator_accounts_monthly_relay_call_cap_check;
ALTER TABLE public.operator_accounts ADD CONSTRAINT operator_accounts_monthly_relay_call_cap_check
  CHECK (monthly_relay_call_cap >= 0);

ALTER TABLE public.operator_accounts DROP CONSTRAINT IF EXISTS operator_accounts_monthly_relay_calls_used_check;
ALTER TABLE public.operator_accounts ADD CONSTRAINT operator_accounts_monthly_relay_calls_used_check
  CHECK (monthly_relay_calls_used >= 0);

-- Align public.nodes.relay_tier allowed values with account plan_tier taxonomy.
ALTER TABLE public.nodes DROP CONSTRAINT IF EXISTS nodes_relay_tier_check;
ALTER TABLE public.nodes ADD CONSTRAINT nodes_relay_tier_check
  CHECK (relay_tier IN ('free', 'relay', 'pro', 'cloud', 'team', 'enterprise'));

-- ---------------------------------------------------------------------------
-- 3. Column-Level Write Protection on public.operator_accounts
-- ---------------------------------------------------------------------------
-- Mirror 0002's column-protection pattern: authenticated operators can read their
-- entitlements, quota usage, and pause flag, but cannot forge plan_tier, cohort,
-- caps, counters, or bypass set_operator_nodes_paused via direct INSERT/UPDATE.
REVOKE ALL ON TABLE public.operator_accounts FROM PUBLIC, anon, authenticated;

GRANT SELECT (
  id,
  display_name,
  telemetry_enabled,
  plan_tier,
  access_cohort,
  hosted_relay_enabled,
  max_active_nodes,
  max_profiles_per_node,
  monthly_relay_call_cap,
  monthly_relay_calls_used,
  relay_usage_period_start,
  nodes_paused,
  created_at,
  updated_at
) ON TABLE public.operator_accounts TO authenticated;

GRANT INSERT (
  id,
  display_name,
  telemetry_enabled
) ON TABLE public.operator_accounts TO authenticated;

GRANT UPDATE (
  display_name,
  telemetry_enabled,
  updated_at
) ON TABLE public.operator_accounts TO authenticated;

GRANT DELETE ON TABLE public.operator_accounts TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Authenticated Global Pause Kill Switch RPC
-- ---------------------------------------------------------------------------
-- Allow authenticated operators to toggle ONLY nodes_paused for their own account.
CREATE OR REPLACE FUNCTION public.set_operator_nodes_paused(
  p_paused boolean
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to update global pause state';
  END IF;

  IF p_paused IS NULL THEN
    RAISE EXCEPTION 'p_paused must be a boolean';
  END IF;

  INSERT INTO public.operator_accounts (id, nodes_paused, updated_at)
  VALUES (v_uid, p_paused, v_now)
  ON CONFLICT (id) DO UPDATE
    SET nodes_paused = EXCLUDED.nodes_paused,
        updated_at = EXCLUDED.updated_at;

  RETURN jsonb_build_object(
    'nodes_paused', p_paused,
    'updated_at', v_now
  );
END;
$$;

REVOKE ALL ON FUNCTION public.set_operator_nodes_paused(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_operator_nodes_paused(boolean) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. Service-Role Monthly Relay Budget & Global Pause Enforcement RPC
-- ---------------------------------------------------------------------------
-- Atomically rolls over UTC monthly counters, enforces nodes_paused and Free Relay
-- monthly call budgets, and increments usage for allowed requests.
-- Callable strictly by service_role from the Cloudflare relay Worker.
CREATE OR REPLACE FUNCTION public.record_and_check_relay_usage(
  p_node_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_now timestamptz := now();
  v_current_month_start timestamptz := (date_trunc('month', v_now AT TIME ZONE 'UTC') AT TIME ZONE 'UTC');
  v_next_month_start timestamptz := ((date_trunc('month', v_now AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC');
  v_owner_id uuid;
  v_node_tier text;
  v_account public.operator_accounts%ROWTYPE;
  v_effective_tier text;
  v_used integer;
  v_period_start timestamptz;
  v_cap integer;
  v_enforces_cap boolean;
BEGIN
  IF p_node_id IS NULL OR p_node_id !~ '^[a-z0-9][a-z0-9_-]{0,63}$' THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'tier', 'free',
      'used', 0,
      'cap', 0,
      'nodes_paused', false,
      'period_reset_at', v_next_month_start
    );
  END IF;

  SELECT n.owner_id, n.relay_tier
  INTO v_owner_id, v_node_tier
  FROM public.nodes n
  WHERE n.id = p_node_id
    AND n.status <> 'revoked';

  IF NOT FOUND OR v_owner_id IS NULL THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'tier', 'free',
      'used', 0,
      'cap', 0,
      'nodes_paused', false,
      'period_reset_at', v_next_month_start
    );
  END IF;

  -- Lock the operator_accounts row to prevent race conditions across concurrent relay calls.
  SELECT *
  INTO v_account
  FROM public.operator_accounts a
  WHERE a.id = v_owner_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'tier', COALESCE(v_node_tier, 'free'),
      'used', 0,
      'cap', 0,
      'nodes_paused', false,
      'period_reset_at', v_next_month_start
    );
  END IF;

  v_effective_tier := CASE
    WHEN v_account.plan_tier <> 'free' THEN v_account.plan_tier
    ELSE COALESCE(NULLIF(v_node_tier, ''), 'free')
  END;

  -- Reset the monthly counter automatically when entering a new UTC calendar month.
  IF (date_trunc('month', v_account.relay_usage_period_start AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') < v_current_month_start THEN
    v_used := 0;
    v_period_start := v_current_month_start;
  ELSE
    v_used := GREATEST(0, v_account.monthly_relay_calls_used);
    v_period_start := v_account.relay_usage_period_start;
  END IF;

  v_enforces_cap := (v_effective_tier = 'free') AND (v_account.access_cohort <> 'developer');
  v_cap := CASE
    WHEN NOT v_account.hosted_relay_enabled THEN 0
    WHEN v_enforces_cap THEN GREATEST(0, v_account.monthly_relay_call_cap)
    ELSE NULL
  END;

  IF v_account.nodes_paused THEN
    UPDATE public.operator_accounts
    SET
      monthly_relay_calls_used = v_used,
      relay_usage_period_start = v_period_start
    WHERE id = v_owner_id;

    RETURN jsonb_build_object(
      'allowed', false,
      'tier', v_effective_tier,
      'used', v_used,
      'cap', v_cap,
      'nodes_paused', true,
      'period_reset_at', v_next_month_start
    );
  END IF;

  IF (NOT v_account.hosted_relay_enabled) OR (v_enforces_cap AND v_used >= v_cap) THEN
    UPDATE public.operator_accounts
    SET
      monthly_relay_calls_used = v_used,
      relay_usage_period_start = v_period_start
    WHERE id = v_owner_id;

    RETURN jsonb_build_object(
      'allowed', false,
      'tier', v_effective_tier,
      'used', v_used,
      'cap', v_cap,
      'nodes_paused', false,
      'period_reset_at', v_next_month_start
    );
  END IF;

  v_used := v_used + 1;

  UPDATE public.operator_accounts
  SET
    monthly_relay_calls_used = v_used,
    relay_usage_period_start = v_period_start
  WHERE id = v_owner_id;

  RETURN jsonb_build_object(
    'allowed', true,
    'tier', v_effective_tier,
    'used', v_used,
    'cap', v_cap,
    'nodes_paused', false,
    'period_reset_at', v_next_month_start
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_and_check_relay_usage(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_and_check_relay_usage(text) TO service_role;

-- ---------------------------------------------------------------------------
-- 6. Update Privacy Export RPC to Expose Non-Secret Entitlement & Usage Fields
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.export_operator_privacy_data()
RETURNS jsonb
LANGUAGE sql
SECURITY INVOKER
SET search_path = public, extensions
AS $$
  SELECT jsonb_build_object(
    'exported_at', now(),
    'account', (
      SELECT jsonb_build_object(
        'id', a.id,
        'display_name', a.display_name,
        'telemetry_enabled', a.telemetry_enabled,
        'plan_tier', a.plan_tier,
        'access_cohort', a.access_cohort,
        'hosted_relay_enabled', a.hosted_relay_enabled,
        'max_active_nodes', a.max_active_nodes,
        'max_profiles_per_node', a.max_profiles_per_node,
        'monthly_relay_call_cap', a.monthly_relay_call_cap,
        'monthly_relay_calls_used', a.monthly_relay_calls_used,
        'relay_usage_period_start', a.relay_usage_period_start,
        'nodes_paused', a.nodes_paused,
        'created_at', a.created_at,
        'updated_at', a.updated_at
      )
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
    'node_blocked_origins', COALESCE((
      SELECT jsonb_agg(to_jsonb(bo) ORDER BY bo.last_seen_at DESC)
      FROM public.node_blocked_origins bo
      WHERE bo.owner_id = auth.uid()
    ), '[]'::jsonb),
    'oauth_tokens', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'id', t.id,
          'token_prefix', t.token_prefix,
          'owner_id', t.owner_id,
          'node_id', t.node_id,
          'oauth_client_id', t.oauth_client_id,
          'mcp_client_id', t.mcp_client_id,
          'client_name', t.client_name,
          'scope', t.scope,
          'expires_at', t.expires_at,
          'revoked_at', t.revoked_at,
          'created_at', t.created_at
        )
        ORDER BY t.created_at DESC
      )
      FROM public.oauth_access_tokens t
      WHERE t.owner_id = auth.uid()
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
      'Control-plane storage contains operator metadata, non-secret entitlement quotas, canonical origins, OAuth token metadata, and minimal audit logs only. Cookies, session tokens, credential hashes, vault credentials, private action digests, page payloads, and screenshots remain local or private.'
  );
$$;

REVOKE ALL ON FUNCTION public.export_operator_privacy_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.export_operator_privacy_data() TO authenticated;
