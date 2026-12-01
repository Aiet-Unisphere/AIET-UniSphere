-- ============================================================
-- AIET-UNISPHERE — MIGRATION 00052: COLLABORATIVE NOTES SHARING
-- ============================================================
-- Purpose:
--   Extends the existing My Notes (public.student_notes) feature with:
--   1. CRDT persistence metadata (yjs_state, version, last_edited_by)
--   2. Student-to-student sharing table (public.student_note_shares)
--   3. Strict RLS policies & triggers preventing ownership tampering,
--      self-sharing, duplicate active shares, and cross-student leaks
--   4. Privacy-preserving USN lookup & sharing RPCs (no directory leak)
--   5. Realtime publication & private channel authorization policies
--
-- Safety:
--   - Preserves all existing public.student_notes rows and 00046 policies.
--   - Does not weaken existing RLS policies on profiles or student_notes.
--
-- Reversible Rollback Reference (do not execute automatically):
--   DROP POLICY IF EXISTS "Authorized note collaborators can read realtime" ON realtime.messages;
--   DROP POLICY IF EXISTS "Authorized note collaborators can send realtime" ON realtime.messages;
--   DROP FUNCTION IF EXISTS public.save_collaborative_note(UUID, TEXT, TEXT, TEXT, BIGINT);
--   DROP FUNCTION IF EXISTS public.get_note_collaborators(UUID);
--   DROP FUNCTION IF EXISTS public.get_shared_by_me_notes();
--   DROP FUNCTION IF EXISTS public.get_shared_with_me_notes();
--   DROP FUNCTION IF EXISTS public.revoke_note_share(UUID);
--   DROP FUNCTION IF EXISTS public.share_note_with_student(UUID, TEXT, TEXT);
--   DROP FUNCTION IF EXISTS public.find_student_by_usn(TEXT);
--   DROP POLICY IF EXISTS "Collaborators can read shared notes" ON public.student_notes;
--   DROP POLICY IF EXISTS "Collaborators can edit shared notes" ON public.student_notes;
--   DROP TABLE IF EXISTS public.student_note_shares;
--   DROP FUNCTION IF EXISTS public.can_access_note(UUID);
--   DROP FUNCTION IF EXISTS public.has_active_note_share(UUID, TEXT);
--   DROP FUNCTION IF EXISTS public.is_note_owner(UUID);
--   DROP FUNCTION IF EXISTS public.is_active_note_user();
--   DROP FUNCTION IF EXISTS public.is_active_student(UUID);
--   DROP TRIGGER IF EXISTS trg_student_notes_guard_and_version ON public.student_notes;
--   DROP FUNCTION IF EXISTS public.guard_student_notes_update();
--   ALTER TABLE public.student_notes DROP COLUMN IF EXISTS last_edited_by, DROP COLUMN IF EXISTS version, DROP COLUMN IF EXISTS yjs_state;
-- ============================================================

-- 1. EXTEND EXISTING public.student_notes TABLE SAFELY
ALTER TABLE public.student_notes
  ADD COLUMN IF NOT EXISTS yjs_state TEXT,
  ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS last_edited_by UUID REFERENCES auth.users(id) ON DELETE SET NULL;

-- 2. CREATE SHARING TABLE: public.student_note_shares
CREATE TABLE IF NOT EXISTS public.student_note_shares (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  note_id UUID NOT NULL REFERENCES public.student_notes(id) ON DELETE CASCADE,
  owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  shared_with_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL DEFAULT 'EDIT' CHECK (permission IN ('VIEW', 'EDIT')),
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  CONSTRAINT chk_student_note_shares_no_self_share CHECK (owner_id <> shared_with_id),
  CONSTRAINT chk_student_note_shares_revoked_consistency CHECK (
    (status = 'ACTIVE' AND revoked_at IS NULL)
    OR (status = 'REVOKED' AND revoked_at IS NOT NULL)
  )
);

-- Prevent duplicate active sharing records for the same (note_id, shared_with_id)
CREATE UNIQUE INDEX IF NOT EXISTS idx_student_note_shares_unique_active
  ON public.student_note_shares (note_id, shared_with_id)
  WHERE status = 'ACTIVE';

-- Performance indexes
CREATE INDEX IF NOT EXISTS idx_student_note_shares_note_id
  ON public.student_note_shares (note_id);
CREATE INDEX IF NOT EXISTS idx_student_note_shares_owner_status
  ON public.student_note_shares (owner_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_student_note_shares_recipient_status
  ON public.student_note_shares (shared_with_id, status, created_at DESC);

ALTER TABLE public.student_note_shares ENABLE ROW LEVEL SECURITY;

-- 3. IMMUTABILITY, VERSIONING & INTEGRITY TRIGGERS

CREATE OR REPLACE FUNCTION public.guard_student_notes_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'Note ID cannot be modified.';
  END IF;

  IF NEW.student_id IS DISTINCT FROM OLD.student_id THEN
    RAISE EXCEPTION 'Note ownership cannot be transferred.';
  END IF;

  IF NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    NEW.created_at := OLD.created_at;
  END IF;

  NEW.version := COALESCE(OLD.version, 1) + 1;
  NEW.last_edited_by := COALESCE(auth.uid(), NEW.last_edited_by, OLD.last_edited_by);
  NEW.updated_at := pg_catalog.now();

  -- If plain text changed without updating yjs_state, clear stale yjs_state
  -- so clients re-seed deterministically from title/content.
  IF NEW.yjs_state IS NOT DISTINCT FROM OLD.yjs_state
     AND (NEW.title IS DISTINCT FROM OLD.title OR NEW.content IS DISTINCT FROM OLD.content) THEN
    NEW.yjs_state := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_student_notes_guard_and_version ON public.student_notes;
CREATE TRIGGER trg_student_notes_guard_and_version
  BEFORE UPDATE ON public.student_notes
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_student_notes_update();

CREATE OR REPLACE FUNCTION public.guard_student_note_shares_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_note_owner UUID;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT student_id INTO v_note_owner
    FROM public.student_notes
    WHERE id = NEW.note_id;

    IF v_note_owner IS NULL THEN
      RAISE EXCEPTION 'Target note does not exist.';
    END IF;

    IF NEW.owner_id IS DISTINCT FROM v_note_owner THEN
      RAISE EXCEPTION 'Share owner_id must match the note owner.';
    END IF;

    IF NEW.status = 'REVOKED' AND NEW.revoked_at IS NULL THEN
      NEW.revoked_at := pg_catalog.now();
    ELSIF NEW.status = 'ACTIVE' THEN
      NEW.revoked_at := NULL;
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.note_id IS DISTINCT FROM OLD.note_id
     OR NEW.owner_id IS DISTINCT FROM OLD.owner_id
     OR NEW.shared_with_id IS DISTINCT FROM OLD.shared_with_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Immutable share identifiers cannot be modified.';
  END IF;

  IF NEW.status = 'REVOKED' AND OLD.status <> 'REVOKED' THEN
    NEW.revoked_at := COALESCE(NEW.revoked_at, pg_catalog.now());
  ELSIF NEW.status = 'ACTIVE' THEN
    NEW.revoked_at := NULL;
  END IF;

  NEW.updated_at := pg_catalog.now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_student_note_shares_mutation ON public.student_note_shares;
CREATE TRIGGER trg_student_note_shares_mutation
  BEFORE INSERT OR UPDATE ON public.student_note_shares
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_student_note_shares_mutation();

-- 4. SECURITY DEFINER AUTHORIZATION HELPERS (PREVENTS RLS RECURSION)

CREATE OR REPLACE FUNCTION public.is_active_student(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = p_user_id
      AND p.role = 'STUDENT'
      AND p.account_status = 'ACTIVE'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_active_note_user()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role IN ('STUDENT', 'ADMIN')
      AND p.account_status = 'ACTIVE'
  );
$$;

CREATE OR REPLACE FUNCTION public.is_note_owner(p_note_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_active_note_user() AND EXISTS (
    SELECT 1
    FROM public.student_notes n
    WHERE n.id = p_note_id
      AND n.student_id = auth.uid()
  );
$$;

CREATE OR REPLACE FUNCTION public.has_active_note_share(
  p_note_id UUID,
  p_required_permission TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_active_note_user() AND EXISTS (
    SELECT 1
    FROM public.student_note_shares s
    WHERE s.note_id = p_note_id
      AND s.shared_with_id = auth.uid()
      AND s.status = 'ACTIVE'
      AND s.revoked_at IS NULL
      AND (p_required_permission IS NULL OR s.permission = p_required_permission)
  );
$$;

CREATE OR REPLACE FUNCTION public.can_access_note(p_note_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT public.is_note_owner(p_note_id) OR public.has_active_note_share(p_note_id, NULL);
$$;

REVOKE ALL ON FUNCTION public.is_active_student(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_active_note_user() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_note_owner(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_active_note_share(UUID, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_access_note(UUID) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.is_active_student(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_active_note_user() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_note_owner(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_active_note_share(UUID, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_access_note(UUID) TO authenticated, service_role;

-- 5. RLS POLICIES ON public.student_notes (ADDITIVE TO 00046 PRIVATE POLICIES)

DROP POLICY IF EXISTS "Collaborators can read shared notes" ON public.student_notes;
CREATE POLICY "Collaborators can read shared notes"
  ON public.student_notes
  FOR SELECT
  TO authenticated
  USING (public.has_active_note_share(id, NULL));

DROP POLICY IF EXISTS "Collaborators can edit shared notes" ON public.student_notes;
CREATE POLICY "Collaborators can edit shared notes"
  ON public.student_notes
  FOR UPDATE
  TO authenticated
  USING (public.has_active_note_share(id, 'EDIT'))
  WITH CHECK (public.has_active_note_share(id, 'EDIT'));

-- 6. RLS POLICIES ON public.student_note_shares

DROP POLICY IF EXISTS "Owners and recipients can view share records" ON public.student_note_shares;
CREATE POLICY "Owners and recipients can view share records"
  ON public.student_note_shares
  FOR SELECT
  TO authenticated
  USING (
    public.is_active_note_user()
    AND (owner_id = auth.uid() OR shared_with_id = auth.uid())
  );

DROP POLICY IF EXISTS "Only note owners can create shares" ON public.student_note_shares;
CREATE POLICY "Only note owners can create shares"
  ON public.student_note_shares
  FOR INSERT
  TO authenticated
  WITH CHECK (
    owner_id = auth.uid()
    AND public.is_note_owner(note_id)
    AND shared_with_id <> auth.uid()
    AND public.is_active_student(shared_with_id)
  );

DROP POLICY IF EXISTS "Only note owners can update or revoke shares" ON public.student_note_shares;
CREATE POLICY "Only note owners can update or revoke shares"
  ON public.student_note_shares
  FOR UPDATE
  TO authenticated
  USING (
    owner_id = auth.uid()
    AND public.is_note_owner(note_id)
  )
  WITH CHECK (
    owner_id = auth.uid()
    AND public.is_note_owner(note_id)
    AND shared_with_id <> auth.uid()
  );

DROP POLICY IF EXISTS "Only note owners can delete shares" ON public.student_note_shares;
CREATE POLICY "Only note owners can delete shares"
  ON public.student_note_shares
  FOR DELETE
  TO authenticated
  USING (
    owner_id = auth.uid()
    AND public.is_note_owner(note_id)
  );

-- 7. PRIVACY-PRESERVING USN LOOKUP & COLLABORATION RPCs

-- Exact normalized USN lookup: never exposes directory, lists, or sensitive PII
CREATE OR REPLACE FUNCTION public.find_student_by_usn(p_usn TEXT)
RETURNS TABLE (
  id UUID,
  full_name TEXT,
  usn TEXT,
  department_name TEXT,
  department_code TEXT,
  is_self BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clean_usn TEXT;
BEGIN
  IF NOT public.is_active_note_user() THEN
    RAISE EXCEPTION 'Authentication required to search students.';
  END IF;

  v_clean_usn := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_usn, ''))), '');
  IF v_clean_usn IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    p.id,
    COALESCE(NULLIF(pg_catalog.btrim(p.full_name), ''), 'Student') AS full_name,
    pg_catalog.upper(pg_catalog.btrim(p.usn_or_employee_id)) AS usn,
    d.name AS department_name,
    d.code AS department_code,
    (p.id = auth.uid()) AS is_self
  FROM public.profiles p
  LEFT JOIN public.departments d ON d.id = p.department_id
  WHERE p.role = 'STUDENT'
    AND p.account_status = 'ACTIVE'
    AND p.usn_or_employee_id IS NOT NULL
    AND pg_catalog.btrim(p.usn_or_employee_id) <> ''
    AND pg_catalog.upper(pg_catalog.btrim(p.usn_or_employee_id)) = v_clean_usn
  LIMIT 1;
END;
$$;

-- Share an owned note with another registered active student by normalized USN
CREATE OR REPLACE FUNCTION public.share_note_with_student(
  p_note_id UUID,
  p_recipient_usn TEXT,
  p_permission TEXT DEFAULT 'EDIT'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_clean_usn TEXT;
  v_perm TEXT;
  v_note RECORD;
  v_recipient RECORD;
  v_share RECORD;
BEGIN
  IF NOT public.is_active_note_user() THEN
    RAISE EXCEPTION 'Authentication required to share notes.';
  END IF;

  v_perm := pg_catalog.upper(pg_catalog.btrim(COALESCE(p_permission, 'EDIT')));
  IF v_perm NOT IN ('VIEW', 'EDIT') THEN
    RAISE EXCEPTION 'Invalid permission level: %', p_permission;
  END IF;

  SELECT n.id, n.student_id, n.title
  INTO v_note
  FROM public.student_notes n
  WHERE n.id = p_note_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Note not found.';
  END IF;

  IF v_note.student_id <> auth.uid() THEN
    RAISE EXCEPTION 'Only the note owner can share this note.';
  END IF;

  v_clean_usn := NULLIF(pg_catalog.upper(pg_catalog.btrim(COALESCE(p_recipient_usn, ''))), '');
  IF v_clean_usn IS NULL THEN
    RAISE EXCEPTION 'Please enter a valid student USN.';
  END IF;

  SELECT
    p.id,
    COALESCE(NULLIF(pg_catalog.btrim(p.full_name), ''), 'Student') AS full_name,
    pg_catalog.upper(pg_catalog.btrim(p.usn_or_employee_id)) AS usn,
    d.code AS department_code
  INTO v_recipient
  FROM public.profiles p
  LEFT JOIN public.departments d ON d.id = p.department_id
  WHERE p.role = 'STUDENT'
    AND p.account_status = 'ACTIVE'
    AND p.usn_or_employee_id IS NOT NULL
    AND pg_catalog.upper(pg_catalog.btrim(p.usn_or_employee_id)) = v_clean_usn
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No active student found with USN %.', v_clean_usn;
  END IF;

  IF v_recipient.id = auth.uid() THEN
    RAISE EXCEPTION 'You cannot share a note with yourself.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.student_note_shares s
    WHERE s.note_id = p_note_id
      AND s.shared_with_id = v_recipient.id
      AND s.status = 'ACTIVE'
  ) THEN
    RAISE EXCEPTION 'This note is already shared with % (%).', v_recipient.full_name, v_recipient.usn;
  END IF;

  INSERT INTO public.student_note_shares (
    note_id,
    owner_id,
    shared_with_id,
    permission,
    status
  )
  VALUES (
    p_note_id,
    auth.uid(),
    v_recipient.id,
    v_perm,
    'ACTIVE'
  )
  RETURNING * INTO v_share;

  RETURN pg_catalog.jsonb_build_object(
    'share_id', v_share.id,
    'note_id', v_share.note_id,
    'owner_id', v_share.owner_id,
    'shared_with_id', v_share.shared_with_id,
    'permission', v_share.permission,
    'status', v_share.status,
    'created_at', v_share.created_at,
    'revoked_at', v_share.revoked_at,
    'recipient_name', v_recipient.full_name,
    'recipient_usn', v_recipient.usn,
    'recipient_department', v_recipient.department_code
  );
END;
$$;

-- Revoke an active share (owner only)
CREATE OR REPLACE FUNCTION public.revoke_note_share(p_share_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_share RECORD;
BEGIN
  IF NOT public.is_active_note_user() THEN
    RAISE EXCEPTION 'Authentication required to revoke access.';
  END IF;

  SELECT *
  INTO v_share
  FROM public.student_note_shares s
  WHERE s.id = p_share_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Share record not found.';
  END IF;

  IF v_share.owner_id <> auth.uid() OR NOT public.is_note_owner(v_share.note_id) THEN
    RAISE EXCEPTION 'Only the note owner can revoke collaborator access.';
  END IF;

  IF v_share.status = 'REVOKED' THEN
    RETURN pg_catalog.jsonb_build_object(
      'share_id', v_share.id,
      'note_id', v_share.note_id,
      'shared_with_id', v_share.shared_with_id,
      'status', v_share.status,
      'revoked_at', v_share.revoked_at
    );
  END IF;

  UPDATE public.student_note_shares
  SET status = 'REVOKED',
      revoked_at = pg_catalog.now()
  WHERE id = p_share_id
  RETURNING * INTO v_share;

  RETURN pg_catalog.jsonb_build_object(
    'share_id', v_share.id,
    'note_id', v_share.note_id,
    'shared_with_id', v_share.shared_with_id,
    'status', v_share.status,
    'revoked_at', v_share.revoked_at
  );
END;
$$;

-- Fetch notes shared WITH the logged-in student
CREATE OR REPLACE FUNCTION public.get_shared_with_me_notes()
RETURNS TABLE (
  id UUID,
  student_id UUID,
  title TEXT,
  content TEXT,
  yjs_state TEXT,
  version BIGINT,
  last_edited_by UUID,
  created_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  share_id UUID,
  permission TEXT,
  shared_at TIMESTAMPTZ,
  owner_name TEXT,
  owner_usn TEXT,
  owner_department TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_active_note_user() THEN
    RAISE EXCEPTION 'Authentication required to view shared notes.';
  END IF;

  RETURN QUERY
  SELECT
    n.id,
    n.student_id,
    n.title,
    n.content,
    n.yjs_state,
    n.version,
    n.last_edited_by,
    n.created_at,
    n.updated_at,
    s.id AS share_id,
    s.permission,
    s.created_at AS shared_at,
    COALESCE(NULLIF(pg_catalog.btrim(p.full_name), ''), 'Student') AS owner_name,
    COALESCE(pg_catalog.upper(pg_catalog.btrim(p.usn_or_employee_id)), '') AS owner_usn,
    d.code AS owner_department
  FROM public.student_note_shares s
  JOIN public.student_notes n ON n.id = s.note_id
  JOIN public.profiles p ON p.id = s.owner_id
  LEFT JOIN public.departments d ON d.id = p.department_id
  WHERE s.shared_with_id = auth.uid()
    AND s.status = 'ACTIVE'
    AND s.revoked_at IS NULL
  ORDER BY n.updated_at DESC;
END;
$$;

-- Fetch active shares created BY the logged-in student
CREATE OR REPLACE FUNCTION public.get_shared_by_me_notes()
RETURNS TABLE (
  share_id UUID,
  note_id UUID,
  owner_id UUID,
  shared_with_id UUID,
  permission TEXT,
  status TEXT,
  created_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  note_title TEXT,
  note_content TEXT,
  note_updated_at TIMESTAMPTZ,
  recipient_name TEXT,
  recipient_usn TEXT,
  recipient_department TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_active_note_user() THEN
    RAISE EXCEPTION 'Authentication required to view shared notes.';
  END IF;

  RETURN QUERY
  SELECT
    s.id AS share_id,
    s.note_id,
    s.owner_id,
    s.shared_with_id,
    s.permission,
    s.status,
    s.created_at,
    s.revoked_at,
    n.title AS note_title,
    n.content AS note_content,
    n.updated_at AS note_updated_at,
    COALESCE(NULLIF(pg_catalog.btrim(p.full_name), ''), 'Student') AS recipient_name,
    COALESCE(pg_catalog.upper(pg_catalog.btrim(p.usn_or_employee_id)), '') AS recipient_usn,
    d.code AS recipient_department
  FROM public.student_note_shares s
  JOIN public.student_notes n ON n.id = s.note_id
  JOIN public.profiles p ON p.id = s.shared_with_id
  LEFT JOIN public.departments d ON d.id = p.department_id
  WHERE s.owner_id = auth.uid()
    AND s.status = 'ACTIVE'
    AND s.revoked_at IS NULL
  ORDER BY s.created_at DESC;
END;
$$;

-- Fetch authorized collaborators for a specific note (authorized users only)
CREATE OR REPLACE FUNCTION public.get_note_collaborators(p_note_id UUID)
RETURNS TABLE (
  user_id UUID,
  full_name TEXT,
  usn TEXT,
  collaborator_role TEXT,
  permission TEXT,
  share_id UUID,
  is_self BOOLEAN
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.can_access_note(p_note_id) THEN
    RAISE EXCEPTION 'Access denied: you are not authorized to view collaborators for this note.';
  END IF;

  RETURN QUERY
  SELECT
    p.id AS user_id,
    COALESCE(NULLIF(pg_catalog.btrim(p.full_name), ''), 'Student') AS full_name,
    COALESCE(pg_catalog.upper(pg_catalog.btrim(p.usn_or_employee_id)), '') AS usn,
    'OWNER'::TEXT AS collaborator_role,
    'EDIT'::TEXT AS permission,
    NULL::UUID AS share_id,
    (p.id = auth.uid()) AS is_self
  FROM public.student_notes n
  JOIN public.profiles p ON p.id = n.student_id
  WHERE n.id = p_note_id

  UNION ALL

  SELECT
    p.id AS user_id,
    COALESCE(NULLIF(pg_catalog.btrim(p.full_name), ''), 'Student') AS full_name,
    COALESCE(pg_catalog.upper(pg_catalog.btrim(p.usn_or_employee_id)), '') AS usn,
    'COLLABORATOR'::TEXT AS collaborator_role,
    s.permission,
    s.id AS share_id,
    (p.id = auth.uid()) AS is_self
  FROM public.student_note_shares s
  JOIN public.profiles p ON p.id = s.shared_with_id
  WHERE s.note_id = p_note_id
    AND s.status = 'ACTIVE'
    AND s.revoked_at IS NULL;
END;
$$;

-- Persist collaborative Yjs state + derived plain text with optimistic version check
CREATE OR REPLACE FUNCTION public.save_collaborative_note(
  p_note_id UUID,
  p_title TEXT,
  p_content TEXT,
  p_yjs_state TEXT,
  p_expected_version BIGINT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_existing public.student_notes%ROWTYPE;
  v_updated public.student_notes%ROWTYPE;
BEGIN
  IF NOT (public.is_note_owner(p_note_id) OR public.has_active_note_share(p_note_id, 'EDIT')) THEN
    RAISE EXCEPTION 'Access denied: you do not have edit permission for this note.';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.student_notes n
  WHERE n.id = p_note_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Note not found.';
  END IF;

  IF p_expected_version IS NOT NULL AND v_existing.version <> p_expected_version THEN
    RETURN pg_catalog.jsonb_build_object(
      'conflict', TRUE,
      'note', pg_catalog.to_jsonb(v_existing)
    );
  END IF;

  UPDATE public.student_notes
  SET title = COALESCE(p_title, ''),
      content = COALESCE(p_content, ''),
      yjs_state = p_yjs_state,
      last_edited_by = auth.uid()
  WHERE id = p_note_id
  RETURNING * INTO v_updated;

  RETURN pg_catalog.jsonb_build_object(
    'conflict', FALSE,
    'note', pg_catalog.to_jsonb(v_updated)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.find_student_by_usn(TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.share_note_with_student(UUID, TEXT, TEXT) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_note_share(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_shared_with_me_notes() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_shared_by_me_notes() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_note_collaborators(UUID) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.save_collaborative_note(UUID, TEXT, TEXT, TEXT, BIGINT) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.find_student_by_usn(TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.share_note_with_student(UUID, TEXT, TEXT) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.revoke_note_share(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_shared_with_me_notes() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_shared_by_me_notes() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_note_collaborators(UUID) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.save_collaborative_note(UUID, TEXT, TEXT, TEXT, BIGINT) TO authenticated, service_role;

-- 8. REALTIME PUBLICATION & PRIVATE CHANNEL AUTHORIZATION

ALTER TABLE public.student_note_shares REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'student_notes'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.student_notes;
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'student_note_shares'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.student_note_shares;
    END IF;
  END IF;
END $$;

-- Scope private Realtime Broadcast & Presence channels ("note:<uuid>") to authorized collaborators
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'realtime'
      AND table_name = 'messages'
  ) AND EXISTS (
    SELECT 1
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'realtime'
      AND p.proname = 'topic'
  ) THEN
    EXECUTE 'DROP POLICY IF EXISTS "Authorized note collaborators can read realtime" ON realtime.messages';
    EXECUTE '
      CREATE POLICY "Authorized note collaborators can read realtime"
        ON realtime.messages
        FOR SELECT
        TO authenticated
        USING (
          CASE
            WHEN pg_catalog.regexp_replace(realtime.topic(), ''^realtime:'', '''') ~ ''^note:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$''
              THEN public.can_access_note(
                pg_catalog.split_part(
                  pg_catalog.regexp_replace(realtime.topic(), ''^realtime:'', ''''),
                  '':'',
                  2
                )::uuid
              )
            ELSE FALSE
          END
        )
    ';

    EXECUTE 'DROP POLICY IF EXISTS "Authorized note collaborators can send realtime" ON realtime.messages';
    EXECUTE '
      CREATE POLICY "Authorized note collaborators can send realtime"
        ON realtime.messages
        FOR INSERT
        TO authenticated
        WITH CHECK (
          CASE
            WHEN pg_catalog.regexp_replace(realtime.topic(), ''^realtime:'', '''') ~ ''^note:[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$''
              THEN public.can_access_note(
                pg_catalog.split_part(
                  pg_catalog.regexp_replace(realtime.topic(), ''^realtime:'', ''''),
                  '':'',
                  2
                )::uuid
              )
            ELSE FALSE
          END
        )
    ';
  END IF;
END $$;

