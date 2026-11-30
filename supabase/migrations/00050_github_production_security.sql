-- ============================================================
-- AIET-UNISPHERE — MIGRATION 00048: PRODUCTION GITHUB SECURITY & LIFECYCLE
-- ============================================================

-- 1. Enhance github_connections for lifecycle & encrypted token storage
ALTER TABLE public.github_connections
  ALTER COLUMN access_token DROP NOT NULL;

ALTER TABLE public.github_connections
  ADD COLUMN IF NOT EXISTS connection_status TEXT NOT NULL DEFAULT 'CONNECTED'
    CHECK (connection_status IN ('CONNECTED', 'DISCONNECTED', 'EXPIRED')),
  ADD COLUMN IF NOT EXISTS last_synced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS disconnected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS token_encrypted BOOLEAN NOT NULL DEFAULT FALSE;

-- Ensure access_token remains strictly inaccessible to authenticated/anon/PUBLIC
REVOKE SELECT ON TABLE public.github_connections FROM PUBLIC, anon, authenticated;
GRANT SELECT (
  id,
  user_id,
  github_user_id,
  github_username,
  avatar_url,
  token_type,
  scope,
  connection_status,
  last_synced_at,
  disconnected_at,
  created_at,
  updated_at
) ON TABLE public.github_connections TO authenticated;

-- Prevent authenticated users from directly inserting/updating access_token via PostgREST
REVOKE INSERT, UPDATE ON TABLE public.github_connections FROM authenticated;
GRANT DELETE ON TABLE public.github_connections TO authenticated;

-- 2. Backend-managed one-time OAuth state table (CSRF & replay protection)
CREATE TABLE IF NOT EXISTS public.github_oauth_states (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  state TEXT NOT NULL UNIQUE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  redirect_uri TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_github_oauth_states_state ON public.github_oauth_states(state);
CREATE INDEX IF NOT EXISTS idx_github_oauth_states_expires ON public.github_oauth_states(expires_at);

-- Enable RLS with no client policies: only service_role (Edge Functions) can access OAuth states
ALTER TABLE public.github_oauth_states ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.github_oauth_states FROM PUBLIC, anon, authenticated;

