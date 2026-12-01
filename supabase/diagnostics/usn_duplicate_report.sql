-- Run in the Supabase SQL editor with a read-only database role.
-- These queries report current USN/identifier data only; they do not modify any records.

-- 1. Duplicate USNs / identifiers after case-insensitive + whitespace normalization
SELECT
  UPPER(BTRIM(p.usn_or_employee_id)) AS normalized_usn,
  COUNT(*) AS duplicate_count,
  ARRAY_AGG(p.id ORDER BY p.created_at ASC, p.id ASC) AS profile_ids,
  ARRAY_AGG(p.role ORDER BY p.created_at ASC, p.id ASC) AS roles,
  ARRAY_AGG(p.account_status ORDER BY p.created_at ASC, p.id ASC) AS statuses,
  ARRAY_AGG(p.usn_or_employee_id ORDER BY p.created_at ASC, p.id ASC) AS raw_values
FROM public.profiles p
WHERE p.usn_or_employee_id IS NOT NULL
  AND BTRIM(p.usn_or_employee_id) <> ''
GROUP BY UPPER(BTRIM(p.usn_or_employee_id))
HAVING COUNT(*) > 1
ORDER BY duplicate_count DESC, normalized_usn ASC;

-- 2. Existing profiles whose raw USN/identifier differs from UPPER(BTRIM(...))
SELECT
  p.id,
  p.role,
  p.account_status,
  p.usn_or_employee_id AS raw_usn,
  UPPER(BTRIM(p.usn_or_employee_id)) AS normalized_usn,
  p.created_at
FROM public.profiles p
WHERE p.usn_or_employee_id IS NOT NULL
  AND BTRIM(p.usn_or_employee_id) <> ''
  AND p.usn_or_employee_id IS DISTINCT FROM UPPER(BTRIM(p.usn_or_employee_id))
ORDER BY p.created_at ASC;

