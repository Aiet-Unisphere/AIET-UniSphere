-- Migration: 00049_add_withdrawn_service_request_status.sql
-- Safely updates student_service_requests_status_check to allow WITHDRAWN / Withdrawn
-- while preserving all existing permitted status values.

ALTER TABLE public.student_service_requests
  DROP CONSTRAINT IF EXISTS student_service_requests_status_check;

ALTER TABLE public.student_service_requests
  ADD CONSTRAINT student_service_requests_status_check
  CHECK (
    status IN (
      'Pending',
      'In Review',
      'Resolved',
      'Rejected',
      'Withdrawn',
      'PENDING',
      'IN_REVIEW',
      'RESOLVED',
      'REJECTED',
      'WITHDRAWN'
    )
  );

