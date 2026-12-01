import {
  isNonEmptyString,
  isValidUSN,
  normalizeUSN,
} from './validation.ts';
import type { AccountStatus, User, UserRole } from '../types/user';

export const DB_TO_UI_ACCOUNT_STATUS: Record<string, AccountStatus> = {
  ACTIVE: 'Active',
  INACTIVE: 'Inactive',
  LOCKED: 'Locked',
  PENDING: 'Pending',
};

export const UI_TO_DB_ACCOUNT_STATUS: Record<AccountStatus, string> = {
  Active: 'ACTIVE',
  Inactive: 'INACTIVE',
  Locked: 'LOCKED',
  Pending: 'PENDING',
};

/**
 * Maps a raw public.profiles row (with optional joined department) into the UI User model.
 * Explicitly preserves NULL / blank usn_or_employee_id as '' instead of substituting a UUID prefix.
 */
export function mapProfileRecordToUser(profile: any): User {
  const deptName = profile.role === 'ADMIN'
    ? 'Central Administration'
    : (profile.department?.name || (profile.department_id ? 'Loading Department...' : 'Department not assigned'));

  const rawIdentifier = typeof profile.usn_or_employee_id === 'string'
    ? profile.usn_or_employee_id.trim()
    : '';

  return {
    id: profile.id,
    userId: rawIdentifier ? normalizeUSN(rawIdentifier) : '',
    name: profile.full_name || (profile.email ? profile.email.split('@')[0] : ''),
    email: profile.email || '',
    ...(profile.phone ? { phone: profile.phone } : {}),
    role: profile.role,
    departmentId: profile.department_id || profile.department?.id || '',
    departmentName: deptName,
    designation: profile.designation || undefined,
    status: DB_TO_UI_ACCOUNT_STATUS[profile.account_status] || 'Pending',
    lastActivity: 'Not available',
    createdAt: profile.created_at ? String(profile.created_at).split('T')[0] : new Date().toISOString().split('T')[0],
  };
}

export interface IdentifierValidationInput {
  isEditMode: boolean;
  role: UserRole;
  userId: string | null | undefined;
  accountStatus: AccountStatus;
}

export interface IdentifierValidationResult {
  valid: boolean;
  normalizedIdentifier: string | null;
  error?: string;
}

/**
 * Validates USN / Employee ID for user creation and editing:
 * - On new user creation: identifier is always required and validated for the role.
 * - On edit:
 *   - If an identifier is supplied (non-empty after trim), validate it for the role.
 *   - If blank/NULL on an ACTIVE account, require it.
 *   - If blank/NULL on a non-ACTIVE (Inactive/Locked/Pending) account, allow NULL.
 */
export function validateIdentifierForUserMutation(
  input: IdentifierValidationInput
): IdentifierValidationResult {
  const trimmed = typeof input.userId === 'string' ? input.userId.trim() : '';

  if (!trimmed) {
    if (!input.isEditMode || input.accountStatus === 'Active') {
      return {
        valid: false,
        normalizedIdentifier: null,
        error: input.role === 'STUDENT'
          ? 'USN / Student ID is required.'
          : 'Employee ID is required.',
      };
    }

    return {
      valid: true,
      normalizedIdentifier: null,
    };
  }

  if (input.role === 'STUDENT') {
    if (!isValidUSN(trimmed)) {
      return {
        valid: false,
        normalizedIdentifier: null,
        error: 'Please enter a valid USN (6-20 alphanumeric characters).',
      };
    }
  } else if (!isNonEmptyString(trimmed, 2, 30)) {
    return {
      valid: false,
      normalizedIdentifier: null,
      error: 'Identifier must be between 2 and 30 characters.',
    };
  }

  return {
    valid: true,
    normalizedIdentifier: normalizeUSN(trimmed),
  };
}

