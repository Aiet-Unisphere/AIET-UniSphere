-- ============================================================
-- AIET-UNISPHERE — MIGRATION 00051: CASE-INSENSITIVE USN UNIQUENESS
-- ============================================================
-- Purpose:
--   Enforces globally unique, case-insensitive and whitespace-trimmed
--   USN / identifier values at the PostgreSQL database level.
--
-- Safety Controls:
--   1. Pre-flight conflict check aborts safely without modifying, merging,
--      or deleting any existing student records if duplicates exist.
--   2. Partial unique expression index on UPPER(BTRIM(usn_or_employee_id))
--      ignores NULL and empty/whitespace-only values.
--   3. Trigger normalizes new/updated usn_or_employee_id values to
--      NULLIF(UPPER(BTRIM(...)), '').
--   4. Hardened handle_new_user() preserves all security controls from
--      Migration 00034 (hardcoded 'STUDENT' role, empty search_path,
--      restricted execution grants) while normalizing incoming USNs.
--   5. Privacy-preserving is_usn_registered(TEXT) RPC returns only a
--      boolean without exposing any student PII.
-- ============================================================

-- 1. Pre-flight check: detect existing duplicates without mutating data
DO $$
DECLARE
  v_conflict_summary TEXT;
BEGIN
  SELECT STRING_AGG(
    FORMAT('%s (count=%s, ids=%s)', normalized_usn, dup_count, profile_ids),
    '; '
  )
  INTO v_conflict_summary
  FROM (
    SELECT
      UPPER(BTRIM(usn_or_employee_id)) AS normalized_usn,
      COUNT(*) AS dup_count,
      ARRAY_TO_STRING(ARRAY_AGG(id::TEXT ORDER BY created_at ASC, id ASC), ',') AS profile_ids
    FROM public.profiles
    WHERE usn_or_employee_id IS NOT NULL
      AND BTRIM(usn_or_employee_id) <> ''
    GROUP BY UPPER(BTRIM(usn_or_employee_id))
    HAVING COUNT(*) > 1
  ) conflicts;

  IF v_conflict_summary IS NOT NULL THEN
    RAISE EXCEPTION
      'Migration 00051 aborted: Duplicate USNs/identifiers exist after case-insensitive normalization. Resolve conflicts manually before applying: %',
      v_conflict_summary;
  END IF;
END $$;

-- 2. Global unique expression index (case-insensitive, trimmed, non-empty)
CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_usn_unique
  ON public.profiles (UPPER(BTRIM(usn_or_employee_id)))
  WHERE usn_or_employee_id IS NOT NULL
    AND BTRIM(usn_or_employee_id) <> '';

-- 3. Trigger to normalize usn_or_employee_id on INSERT / UPDATE
CREATE OR REPLACE FUNCTION public.normalize_profile_usn()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.usn_or_employee_id IS NOT NULL THEN
    NEW.usn_or_employee_id := NULLIF(UPPER(BTRIM(NEW.usn_or_employee_id)), '');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_profiles_normalize_usn ON public.profiles;
CREATE TRIGGER trg_profiles_normalize_usn
  BEFORE INSERT OR UPDATE OF usn_or_employee_id ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.normalize_profile_usn();

-- 4. Update handle_new_user() to normalize USN while preserving 00034 security
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_normalized_usn TEXT;
BEGIN
  v_normalized_usn := NULLIF(
    UPPER(
      BTRIM(
        COALESCE(
          NEW.raw_user_meta_data->>'usn_or_employee_id',
          NEW.raw_user_meta_data->>'usn',
          ''
        )
      )
    ),
    ''
  );

  INSERT INTO public.profiles (
    id,
    email,
    full_name,
    usn_or_employee_id,
    role,
    account_status,
    created_at,
    updated_at
  )
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', ''),
    v_normalized_usn,
    'STUDENT',
    'ACTIVE',
    pg_catalog.now(),
    pg_catalog.now()
  )
  ON CONFLICT (id) DO UPDATE SET
    email = EXCLUDED.email,
    full_name = COALESCE(
      NULLIF(EXCLUDED.full_name, ''),
      public.profiles.full_name
    ),
    usn_or_employee_id = COALESCE(
      public.profiles.usn_or_employee_id,
      EXCLUDED.usn_or_employee_id
    ),
    updated_at = pg_catalog.now();

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM anon;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.handle_new_user() TO postgres, service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.handle_new_user() TO supabase_auth_admin';
  END IF;
END $$;

-- 5. Privacy-preserving pre-registration USN existence check (returns boolean only)
CREATE OR REPLACE FUNCTION public.is_usn_registered(p_usn TEXT)
RETURNS BOOLEAN
LANGUAGE sql
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_usn IS NULL OR BTRIM(p_usn) = '' THEN FALSE
    ELSE EXISTS (
      SELECT 1
      FROM public.profiles
      WHERE usn_or_employee_id IS NOT NULL
        AND BTRIM(usn_or_employee_id) <> ''
        AND UPPER(BTRIM(usn_or_employee_id)) = UPPER(BTRIM(p_usn))
    )
  END;
$$;

REVOKE ALL ON FUNCTION public.is_usn_registered(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_usn_registered(TEXT) TO anon, authenticated, service_role;

