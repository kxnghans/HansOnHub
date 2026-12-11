-- HansOnHub Per-User OAuth 2.1, Universal Relay Auth, and Remote Grants Schema (Idempotent)
-- Builds on 0001_control_plane.sql and 0002_beta_hardening_and_pairing.sql to add:
-- 1. Dynamic OAuth 2.1 + PKCE client registration, authorization codes, and hashed access tokens.
-- 2. Bidirectional cloud origin grant provenance (`node_policies.source`, `updated_at`).
-- 3. Synced blocked companion origin telemetry (`node_blocked_origins`) with canonical origin checks.
-- 4. Least-privilege SECURITY DEFINER RPCs for relay verification and operator consent/revocation.
-- Data Boundary: stores only hashed OAuth credentials, canonical origins, and minimal metadata.

-- ---------------------------------------------------------------------------
-- 1. Extensions & Default Privilege Guard
-- ---------------------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON SEQUENCES FROM PUBLIC, anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  REVOKE ALL ON FUNCTIONS FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. OAuth 2.1 Dynamic Clients (service_role RPC Managed Only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.oauth_clients (
  client_id text PRIMARY KEY,
  client_name text NOT NULL,
  redirect_uris text[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.oauth_clients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_clients FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.oauth_clients FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. OAuth 2.1 Authorization Codes (One-Time, Hashed, 5-Minute TTL)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.oauth_authorization_codes (
  code_hash text PRIMARY KEY,
  owner_id uuid NOT NULL REFERENCES public.operator_accounts(id) ON DELETE CASCADE,
  node_id text NOT NULL REFERENCES public.nodes(id) ON DELETE CASCADE,
  oauth_client_id text NOT NULL REFERENCES public.oauth_clients(client_id) ON DELETE CASCADE,
  mcp_client_id text NOT NULL,
  client_name text NOT NULL,
  redirect_uri text NOT NULL,
  code_challenge text NOT NULL,
  scope text NOT NULL DEFAULT 'mcp',
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_oauth_auth_codes_owner_id
  ON public.oauth_authorization_codes (owner_id);
CREATE INDEX IF NOT EXISTS idx_oauth_auth_codes_node_id
  ON public.oauth_authorization_codes (node_id);
CREATE INDEX IF NOT EXISTS idx_oauth_auth_codes_expires_at
  ON public.oauth_authorization_codes (expires_at);

ALTER TABLE public.oauth_authorization_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_authorization_codes FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.oauth_authorization_codes FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. OAuth 2.1 Access Tokens (Hashed, Operator-Visible Metadata Only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.oauth_access_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  token_prefix text NOT NULL,
  owner_id uuid NOT NULL REFERENCES public.operator_accounts(id) ON DELETE CASCADE,
  node_id text NOT NULL REFERENCES public.nodes(id) ON DELETE CASCADE,
  oauth_client_id text NOT NULL REFERENCES public.oauth_clients(client_id) ON DELETE CASCADE,
  mcp_client_id text NOT NULL,
  client_name text NOT NULL,
  scope text NOT NULL DEFAULT 'mcp',
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_oauth_access_tokens_owner_created
  ON public.oauth_access_tokens (owner_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_oauth_access_tokens_node_id
  ON public.oauth_access_tokens (node_id);

ALTER TABLE public.oauth_access_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.oauth_access_tokens FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.oauth_access_tokens FROM PUBLIC, anon, authenticated;

-- Strictly expose only non-secret token metadata to authenticated operators (NEVER token_hash).
GRANT SELECT (
  id,
  token_prefix,
  owner_id,
  node_id,
  oauth_client_id,
  mcp_client_id,
  client_name,
  scope,
  expires_at,
  revoked_at,
  created_at
) ON TABLE public.oauth_access_tokens TO authenticated;

DROP POLICY IF EXISTS oauth_access_tokens_select_own ON public.oauth_access_tokens;
CREATE POLICY oauth_access_tokens_select_own ON public.oauth_access_tokens
  FOR SELECT TO authenticated
  USING (auth.uid() = owner_id);

-- ---------------------------------------------------------------------------
-- 5. Extend public.node_policies for Bidirectional Cloud Grants
-- ---------------------------------------------------------------------------
ALTER TABLE public.node_policies
  ADD COLUMN IF NOT EXISTS source text NOT NULL DEFAULT 'local';
ALTER TABLE public.node_policies
  DROP CONSTRAINT IF EXISTS node_policies_source_check;
ALTER TABLE public.node_policies
  ADD CONSTRAINT node_policies_source_check CHECK (source IN ('local', 'cloud'));
ALTER TABLE public.node_policies
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

CREATE INDEX IF NOT EXISTS idx_node_policies_node_source
  ON public.node_policies (node_id, source);

-- ---------------------------------------------------------------------------
-- 6. Synced Blocked Companion Origins (Canonical Origins Only)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.node_blocked_origins (
  node_id text NOT NULL REFERENCES public.nodes(id) ON DELETE CASCADE,
  client_id text NOT NULL,
  profile_id text NOT NULL,
  owner_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.operator_accounts(id) ON DELETE CASCADE,
  origin text NOT NULL,
  resource_types text[] NOT NULL DEFAULT '{}',
  hit_count integer NOT NULL DEFAULT 1 CHECK (hit_count >= 1),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (node_id, client_id, profile_id, origin)
);

-- Enforce the exact canonical origin constraint used on public.node_policies.
ALTER TABLE public.node_blocked_origins DROP CONSTRAINT IF EXISTS node_blocked_origins_origin_check;
ALTER TABLE public.node_blocked_origins ADD CONSTRAINT node_blocked_origins_origin_check CHECK (
  origin ~ '^https?://(\[[0-9a-fA-F:]+\]|[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*)(:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?$'
  AND NOT (origin LIKE 'http://%:80' OR origin LIKE 'https://%:443')
);

CREATE INDEX IF NOT EXISTS idx_node_blocked_origins_owner_seen
  ON public.node_blocked_origins (owner_id, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS idx_node_blocked_origins_node_id
  ON public.node_blocked_origins (node_id);

ALTER TABLE public.node_blocked_origins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.node_blocked_origins FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.node_blocked_origins FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.node_blocked_origins TO authenticated;

-- RLS policies enforce both row ownership and parent node ownership.
DROP POLICY IF EXISTS node_blocked_origins_select_own ON public.node_blocked_origins;
CREATE POLICY node_blocked_origins_select_own ON public.node_blocked_origins
  FOR SELECT TO authenticated
  USING (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = node_blocked_origins.node_id AND n.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS node_blocked_origins_insert_own ON public.node_blocked_origins;
CREATE POLICY node_blocked_origins_insert_own ON public.node_blocked_origins
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = node_blocked_origins.node_id AND n.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS node_blocked_origins_update_own ON public.node_blocked_origins;
CREATE POLICY node_blocked_origins_update_own ON public.node_blocked_origins
  FOR UPDATE TO authenticated
  USING (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = node_blocked_origins.node_id AND n.owner_id = auth.uid()
    )
  )
  WITH CHECK (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = node_blocked_origins.node_id AND n.owner_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS node_blocked_origins_delete_own ON public.node_blocked_origins;
CREATE POLICY node_blocked_origins_delete_own ON public.node_blocked_origins
  FOR DELETE TO authenticated
  USING (
    auth.uid() = owner_id
    AND EXISTS (
      SELECT 1 FROM public.nodes n
      WHERE n.id = node_blocked_origins.node_id AND n.owner_id = auth.uid()
    )
  );

-- ---------------------------------------------------------------------------
-- 7. OAuth 2.1 Dynamic Client Registration & Authorization RPCs
-- ---------------------------------------------------------------------------

-- Register a public OAuth 2.1 PKCE client for RFC 7591 dynamic client registration.
-- Callable strictly by service_role from the Cloudflare relay.
CREATE OR REPLACE FUNCTION public.register_oauth_client(
  p_client_name text,
  p_redirect_uris text[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_client_name text;
  v_uri_count integer;
  v_raw_uri text;
  v_uri text;
  v_clean_uris text[] := ARRAY[]::text[];
  v_client_id text;
BEGIN
  v_client_name := btrim(COALESCE(p_client_name, ''));
  IF char_length(v_client_name) < 1 OR char_length(v_client_name) > 80 THEN
    RAISE EXCEPTION 'client_name must be between 1 and 80 characters';
  END IF;

  IF p_redirect_uris IS NULL THEN
    RAISE EXCEPTION 'redirect_uris must contain between 1 and 10 URIs';
  END IF;

  v_uri_count := COALESCE(array_length(p_redirect_uris, 1), 0);
  IF v_uri_count < 1 OR v_uri_count > 10 THEN
    RAISE EXCEPTION 'redirect_uris must contain between 1 and 10 URIs';
  END IF;

  -- Validate every redirect URI allows only HTTPS or loopback HTTP without fragments or userinfo.
  FOREACH v_raw_uri IN ARRAY p_redirect_uris LOOP
    v_uri := btrim(COALESCE(v_raw_uri, ''));
    IF char_length(v_uri) < 1 OR char_length(v_uri) > 512 THEN
      RAISE EXCEPTION 'Invalid redirect_uri length';
    END IF;
    IF v_uri ~ '[[:space:]]' OR position('#' in v_uri) > 0 OR v_uri ~ '^https?://[^/?#]*@' THEN
      RAISE EXCEPTION 'Invalid redirect_uri format';
    END IF;
    IF NOT (
      v_uri ~ '^https://(\[[0-9a-fA-F:]+\]|[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)(:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?(/[^[:space:]#]*)?(\?[^[:space:]#]*)?$'
      OR v_uri ~ '^http://(127\.0\.0\.1|localhost|\[::1\])(:([1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?(/[^[:space:]#]*)?(\?[^[:space:]#]*)?$'
    ) THEN
      RAISE EXCEPTION 'redirect_uri must use https:// or loopback http://127.0.0.1 / http://localhost';
    END IF;

    IF NOT (v_uri = ANY(v_clean_uris)) THEN
      v_clean_uris := array_append(v_clean_uris, v_uri);
    END IF;
  END LOOP;

  v_client_id := 'hsn_oauth_cli_' || encode(extensions.gen_random_bytes(16), 'hex');

  INSERT INTO public.oauth_clients (client_id, client_name, redirect_uris)
  VALUES (v_client_id, v_client_name, v_clean_uris);

  RETURN jsonb_build_object(
    'client_id', v_client_id,
    'client_name', v_client_name,
    'redirect_uris', to_jsonb(v_clean_uris)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.register_oauth_client(text, text[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_oauth_client(text, text[]) TO service_role;

-- Issue a one-time, 5-minute PKCE authorization code bound to the authenticated operator's node.
-- Callable strictly by authenticated operators from the Hosted Beta Console `#oauth` view.
CREATE OR REPLACE FUNCTION public.create_oauth_authorization_code(
  p_node_id text,
  p_oauth_client_id text,
  p_client_name text,
  p_redirect_uri text,
  p_code_challenge text,
  p_scope text DEFAULT 'mcp'
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_registered_name text;
  v_registered_uris text[];
  v_client_name text;
  v_scope text;
  v_code text;
  v_code_hash text;
  v_mcp_client_id text;
  v_expires_at timestamptz := now() + interval '5 minutes';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to create OAuth authorization code';
  END IF;

  IF p_node_id IS NULL OR p_node_id !~ '^[a-z0-9][a-z0-9_-]{0,63}$' THEN
    RAISE EXCEPTION 'Invalid node_id format';
  END IF;

  -- Verify the caller owns the target node and it has not been revoked.
  PERFORM 1
  FROM public.nodes
  WHERE id = p_node_id
    AND owner_id = v_uid
    AND status <> 'revoked';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Active node not found for operator';
  END IF;

  -- Verify the OAuth client is registered and the redirect_uri matches its allowlist exactly.
  SELECT client_name, redirect_uris
  INTO v_registered_name, v_registered_uris
  FROM public.oauth_clients
  WHERE client_id = p_oauth_client_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Unknown OAuth client_id';
  END IF;

  IF p_redirect_uri IS NULL OR NOT (p_redirect_uri = ANY(v_registered_uris)) THEN
    RAISE EXCEPTION 'redirect_uri is not registered for this OAuth client';
  END IF;

  IF p_code_challenge IS NULL OR p_code_challenge !~ '^[A-Za-z0-9_-]{43,128}$' THEN
    RAISE EXCEPTION 'Invalid PKCE code_challenge';
  END IF;

  v_client_name := COALESCE(NULLIF(btrim(COALESCE(p_client_name, '')), ''), v_registered_name);
  IF char_length(v_client_name) < 1 OR char_length(v_client_name) > 80 THEN
    RAISE EXCEPTION 'client_name must be between 1 and 80 characters';
  END IF;

  v_scope := COALESCE(NULLIF(btrim(COALESCE(p_scope, '')), ''), 'mcp');
  IF v_scope !~ '^[A-Za-z0-9_.: -]{1,64}$' THEN
    RAISE EXCEPTION 'Invalid OAuth scope';
  END IF;

  v_code := 'hsn_code_' || encode(extensions.gen_random_bytes(32), 'hex');
  v_code_hash := encode(extensions.digest(convert_to(v_code, 'UTF8'), 'sha256'), 'hex');
  v_mcp_client_id := 'oauth_' || substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 16);

  INSERT INTO public.oauth_authorization_codes (
    code_hash,
    owner_id,
    node_id,
    oauth_client_id,
    mcp_client_id,
    client_name,
    redirect_uri,
    code_challenge,
    scope,
    expires_at
  )
  VALUES (
    v_code_hash,
    v_uid,
    p_node_id,
    p_oauth_client_id,
    v_mcp_client_id,
    v_client_name,
    p_redirect_uri,
    p_code_challenge,
    v_scope,
    v_expires_at
  );

  RETURN jsonb_build_object(
    'code', v_code,
    'mcp_client_id', v_mcp_client_id,
    'expires_at', v_expires_at
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_oauth_authorization_code(text, text, text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_oauth_authorization_code(text, text, text, text, text, text)
  TO authenticated;

-- Atomically consume an unexpired OAuth authorization code and mint a 30-day hashed Bearer token.
-- Callable strictly by service_role from the Cloudflare relay `/oauth/token` endpoint.
CREATE OR REPLACE FUNCTION public.exchange_oauth_code(
  p_code_hash text,
  p_oauth_client_id text,
  p_redirect_uri text,
  p_code_challenge text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_code_hash text;
  v_code_row public.oauth_authorization_codes%ROWTYPE;
  v_access_token text;
  v_token_hash text;
  v_token_prefix text;
  v_expires_at timestamptz := now() + interval '30 days';
BEGIN
  v_code_hash := lower(btrim(COALESCE(p_code_hash, '')));
  IF v_code_hash !~ '^[a-f0-9]{64}$'
     OR p_oauth_client_id IS NULL
     OR p_redirect_uri IS NULL
     OR p_code_challenge IS NULL
     OR p_code_challenge !~ '^[A-Za-z0-9_-]{43,128}$' THEN
    RETURN jsonb_build_object('authorized', false);
  END IF;

  -- Atomic single-use consumption prevents concurrent code replay races.
  UPDATE public.oauth_authorization_codes
  SET consumed_at = now()
  WHERE code_hash = v_code_hash
    AND oauth_client_id = p_oauth_client_id
    AND redirect_uri = p_redirect_uri
    AND code_challenge = p_code_challenge
    AND consumed_at IS NULL
    AND expires_at > now()
  RETURNING *
  INTO v_code_row;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('authorized', false);
  END IF;

  -- Reject token minting if the bound node was revoked after consent.
  PERFORM 1
  FROM public.nodes
  WHERE id = v_code_row.node_id
    AND owner_id = v_code_row.owner_id
    AND status <> 'revoked';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('authorized', false);
  END IF;

  v_access_token := 'hsn_oauth_' || encode(extensions.gen_random_bytes(32), 'hex');
  v_token_hash := encode(extensions.digest(convert_to(v_access_token, 'UTF8'), 'sha256'), 'hex');
  v_token_prefix := substr(v_access_token, 1, 18);

  INSERT INTO public.oauth_access_tokens (
    token_hash,
    token_prefix,
    owner_id,
    node_id,
    oauth_client_id,
    mcp_client_id,
    client_name,
    scope,
    expires_at
  )
  VALUES (
    v_token_hash,
    v_token_prefix,
    v_code_row.owner_id,
    v_code_row.node_id,
    v_code_row.oauth_client_id,
    v_code_row.mcp_client_id,
    v_code_row.client_name,
    v_code_row.scope,
    v_expires_at
  );

  RETURN jsonb_build_object(
    'authorized', true,
    'access_token', v_access_token,
    'token_type', 'Bearer',
    'expires_in', 2592000,
    'scope', v_code_row.scope,
    'node_id', v_code_row.node_id,
    'mcp_client_id', v_code_row.mcp_client_id,
    'client_name', v_code_row.client_name
  );
END;
$$;

REVOKE ALL ON FUNCTION public.exchange_oauth_code(text, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.exchange_oauth_code(text, text, text, text)
  TO service_role;

-- Verify an OAuth Bearer access token hash against active tokens and non-revoked nodes.
-- Callable strictly by service_role from the Cloudflare relay `/mcp` endpoint.
CREATE OR REPLACE FUNCTION public.verify_oauth_access_token(
  p_token_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_presented_norm text;
  v_stored_hash text;
  v_owner_id uuid;
  v_node_id text;
  v_mcp_client_id text;
  v_client_name text;
  v_relay_tier text;
  v_stored_digest bytea;
  v_presented_digest bytea;
  v_diff integer := 0;
  v_idx integer;
BEGIN
  v_presented_norm := lower(btrim(COALESCE(p_token_hash, '')));
  IF v_presented_norm !~ '^[a-f0-9]{64}$' THEN
    RETURN jsonb_build_object(
      'authorized', false,
      'owner_id', null,
      'node_id', null,
      'mcp_client_id', null,
      'client_name', null,
      'relay_tier', null
    );
  END IF;

  SELECT
    t.token_hash,
    t.owner_id,
    t.node_id,
    t.mcp_client_id,
    t.client_name,
    n.relay_tier
  INTO
    v_stored_hash,
    v_owner_id,
    v_node_id,
    v_mcp_client_id,
    v_client_name,
    v_relay_tier
  FROM public.oauth_access_tokens t
  INNER JOIN public.nodes n
    ON n.id = t.node_id
   AND n.owner_id = t.owner_id
  WHERE t.token_hash = v_presented_norm
    AND t.revoked_at IS NULL
    AND t.expires_at > now()
    AND n.status <> 'revoked';

  IF NOT FOUND OR v_stored_hash IS NULL THEN
    RETURN jsonb_build_object(
      'authorized', false,
      'owner_id', null,
      'node_id', null,
      'mcp_client_id', null,
      'client_name', null,
      'relay_tier', null
    );
  END IF;

  -- Constant-time 32-byte digest comparison reinforces equality check against timing leaks.
  v_stored_digest := extensions.digest(convert_to(lower(btrim(v_stored_hash)), 'UTF8'), 'sha256');
  v_presented_digest := extensions.digest(convert_to(v_presented_norm, 'UTF8'), 'sha256');

  FOR v_idx IN 0..31 LOOP
    v_diff := v_diff | (get_byte(v_stored_digest, v_idx) # get_byte(v_presented_digest, v_idx));
  END LOOP;

  IF v_diff = 0 AND encode(v_stored_digest, 'hex') = encode(v_presented_digest, 'hex') THEN
    RETURN jsonb_build_object(
      'authorized', true,
      'owner_id', v_owner_id,
      'node_id', v_node_id,
      'mcp_client_id', v_mcp_client_id,
      'client_name', v_client_name,
      'relay_tier', v_relay_tier
    );
  END IF;

  RETURN jsonb_build_object(
    'authorized', false,
    'owner_id', null,
    'node_id', null,
    'mcp_client_id', null,
    'client_name', null,
    'relay_tier', null
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_oauth_access_token(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_oauth_access_token(text) TO service_role;

-- Revoke an active OAuth access token owned by the authenticated operator.
CREATE OR REPLACE FUNCTION public.revoke_oauth_token(
  p_token_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid uuid := auth.uid();
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to revoke OAuth token';
  END IF;

  IF p_token_id IS NULL THEN
    RETURN jsonb_build_object('revoked', false);
  END IF;

  UPDATE public.oauth_access_tokens
  SET revoked_at = now()
  WHERE id = p_token_id
    AND owner_id = v_uid
    AND revoked_at IS NULL;

  RETURN jsonb_build_object('revoked', FOUND);
END;
$$;

REVOKE ALL ON FUNCTION public.revoke_oauth_token(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_oauth_token(uuid) TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. Update Privacy Export RPC (Includes OAuth Token Metadata & Blocked Origins)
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
      'Control-plane storage contains operator metadata, canonical origins, OAuth token metadata, and minimal audit logs only. Cookies, session tokens, credential hashes, vault credentials, private action digests, page payloads, and screenshots remain local or private.'
  );
$$;

REVOKE ALL ON FUNCTION public.export_operator_privacy_data() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.export_operator_privacy_data() TO authenticated;
