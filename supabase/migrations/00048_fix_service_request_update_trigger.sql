-- Migration: 00048_fix_service_request_update_trigger.sql
-- Fixes enforce_student_service_request_update() to reference actual table columns
-- (admin_notes instead of non-existent remarks).

CREATE OR REPLACE FUNCTION public.enforce_student_service_request_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT;
BEGIN
  -- Allow service_role / postgres or Admin/HOD/Faculty staff to perform administrative updates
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

  -- Protect immutable / administrative columns (using actual schema columns)
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.student_id IS DISTINCT FROM OLD.student_id
     OR NEW.department_id IS DISTINCT FROM OLD.department_id
     OR NEW.service_type_id IS DISTINCT FROM OLD.service_type_id
     OR NEW.request_type IS DISTINCT FROM OLD.request_type
     OR NEW.subject IS DISTINCT FROM OLD.subject
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.admin_notes IS DISTINCT FROM OLD.admin_notes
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

