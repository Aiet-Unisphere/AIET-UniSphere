-- Migration: 00047_service_request_withdraw_and_soft_delete.sql
-- Adds student withdrawal and soft-delete (hide) support to student_service_requests
-- with strict column-level and state-transition enforcement.

ALTER TABLE public.student_service_requests
  ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS withdrawal_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS student_hidden_at TIMESTAMPTZ NULL;

ALTER TABLE public.student_service_requests ENABLE ROW LEVEL SECURITY;

-- Enforce column-level immutability and valid state transitions for student updates
CREATE OR REPLACE FUNCTION public.enforce_student_service_request_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
BEGIN
  -- Allow service_role / postgres or Admin/HOD staff to perform administrative updates
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT UPPER(role) INTO v_role
  FROM public.profiles
  WHERE id = auth.uid();

  IF v_role IN ('ADMIN', 'HOD', 'FACULTY') THEN
    RETURN NEW;
  END IF;

  -- Student must own the record
  IF OLD.student_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Forbidden: You can only update your own service requests.';
  END IF;

  -- Protect immutable / administrative columns
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.student_id IS DISTINCT FROM OLD.student_id
     OR NEW.subject IS DISTINCT FROM OLD.subject
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.remarks IS DISTINCT FROM OLD.remarks
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Forbidden: Students cannot modify protected service request fields.';
  END IF;

  -- Case 1: Withdrawing a Pending / In Review request
  IF UPPER(NEW.status) = 'WITHDRAWN' AND UPPER(OLD.status) IN ('PENDING', 'IN_REVIEW', 'IN REVIEW') THEN
    IF NEW.student_hidden_at IS DISTINCT FROM OLD.student_hidden_at THEN
      RAISE EXCEPTION 'Cannot hide a request in the same step as withdrawing it.';
    END IF;
    RETURN NEW;
  END IF;

  -- Case 2: Soft-deleting (hiding) an already Withdrawn request
  IF UPPER(OLD.status) = 'WITHDRAWN' AND UPPER(NEW.status) = 'WITHDRAWN' AND NEW.student_hidden_at IS NOT NULL THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Invalid state transition: Students can only withdraw Pending/In Review requests or hide Withdrawn requests.';
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_student_service_request_update ON public.student_service_requests;
CREATE TRIGGER trg_enforce_student_service_request_update
  BEFORE UPDATE ON public.student_service_requests
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_student_service_request_update();

-- Allow students to update only their own rows (further restricted by the trigger above)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'student_service_requests'
      AND policyname = 'Students can withdraw or hide own service requests'
  ) THEN
    CREATE POLICY "Students can withdraw or hide own service requests"
      ON public.student_service_requests
      FOR UPDATE
      TO authenticated
      USING (auth.uid() = student_id)
      WITH CHECK (
        auth.uid() = student_id
        AND UPPER(status) = 'WITHDRAWN'
      );
  END IF;
END $$;
