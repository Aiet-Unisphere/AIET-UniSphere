/**
 * Shared validation utilities for AIET-UniSphere.
 * Used across both frontend forms and backend/service layers.
 */

export interface ValidationResult {
  valid: boolean;
  errors: Record<string, string>;
}

/**
 * Returns today's calendar date as YYYY-MM-DD in the local timezone.
 * Avoids UTC conversion bugs (e.g. toISOString() shifting dates near midnight).
 */
export function getLocalTodayDateString(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Parses a YYYY-MM-DD string strictly in the local timezone.
 * Returns null if the format is invalid or the calendar date does not exist (e.g. 2026-02-30).
 */
export function parseLocalDate(dateStr: string): Date | null {
  if (typeof dateStr !== 'string') return null;
  const trimmed = dateStr.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const date = new Date(year, month - 1, day);
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return null;
  }

  return date;
}

/**
 * Returns true if dateStr (YYYY-MM-DD) is strictly before today's local calendar date.
 * Returns false if dateStr is invalid (caller should validate format separately with parseLocalDate).
 */
export function isPastDate(dateStr: string, now: Date = new Date()): boolean {
  const parsed = parseLocalDate(dateStr);
  if (!parsed) return false;
  const todayStr = getLocalTodayDateString(now);
  return dateStr.trim() < todayStr;
}

/**
 * Validates HH:MM (24-hour) time string.
 */
export function isValidTimeString(timeStr: string): boolean {
  if (typeof timeStr !== 'string') return false;
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(timeStr.trim());
}

/**
 * Returns true if dateStr + optional timeStr is in the past relative to `now`.
 */
export function isPastDateTime(
  dateStr: string,
  timeStr?: string,
  now: Date = new Date()
): boolean {
  const parsed = parseLocalDate(dateStr);
  if (!parsed) return false;

  const todayStr = getLocalTodayDateString(now);
  const trimmedDate = dateStr.trim();

  if (trimmedDate < todayStr) return true;
  if (trimmedDate > todayStr) return false;

  // Same day: check time if provided
  if (timeStr && isValidTimeString(timeStr)) {
    const [hours, minutes] = timeStr.trim().split(':').map(Number);
    const target = new Date(
      parsed.getFullYear(),
      parsed.getMonth(),
      parsed.getDate(),
      hours,
      minutes,
      0,
      0
    );
    return target.getTime() < now.getTime();
  }

  return false;
}

/**
 * Returns true if endDate >= startDate (both must be valid YYYY-MM-DD).
 */
export function isValidDateRange(startDate: string, endDate: string): boolean {
  if (!parseLocalDate(startDate) || !parseLocalDate(endDate)) return false;
  return endDate.trim() >= startDate.trim();
}

/**
 * Returns true if (endDate, endTime) is strictly after (startDate, startTime).
 */
export function isValidDateTimeRange(
  startDate: string,
  startTime: string,
  endDate: string,
  endTime: string
): boolean {
  if (!parseLocalDate(startDate) || !parseLocalDate(endDate)) return false;
  if (!isValidTimeString(startTime) || !isValidTimeString(endTime)) return false;

  const startKey = `${startDate.trim()}T${startTime.trim()}`;
  const endKey = `${endDate.trim()}T${endTime.trim()}`;
  return endKey > startKey;
}

/**
 * Checks that a value is a non-empty string after trimming, within [minLen, maxLen].
 */
export function isNonEmptyString(
  val: unknown,
  minLen = 1,
  maxLen = 2000
): boolean {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  return trimmed.length >= minLen && trimmed.length <= maxLen;
}

/**
 * Validates a person's name:
 * - 2 to 120 characters after trimming
 * - Unicode letters and combining marks (supports Indian/regional scripts)
 * - Spaces, hyphens, and apostrophes between name parts
 * - Rejects digits, special-character-only values, and whitespace-only values
 */
export function isValidPersonName(name: unknown): boolean {
  if (typeof name !== 'string') return false;
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 120) return false;
  return /^[\p{L}\p{M}]+(?:[ '\-][\p{L}\p{M}]+)*$/u.test(trimmed);
}

export const INSTITUTIONAL_EMAIL_DOMAIN = 'org.in';
export const INSTITUTIONAL_EMAIL_ERROR =
  'Please use your official institutional email address ending in org.in (e.g., name@aiet.org.in).';
export const INSTITUTIONAL_EMAIL_REGEX =
  /^[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)*org\.in$/;

/**
 * Normalizes an email address by trimming whitespace and converting to lowercase.
 */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Validates email format and length.
 */
export function isValidEmail(email: unknown): boolean {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (trimmed.length === 0 || trimmed.length > 254) return false;
  const parts = trimmed.split('@');
  if (parts.length !== 2) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

/**
 * Validates institutional email ending in org.in (including subdomains like aiet.org.in)
 * after syntax check and normalization.
 */
export function isValidInstitutionalEmail(email: unknown): boolean {
  if (!isValidEmail(email)) return false;
  const normalized = normalizeEmail(email as string);
  return INSTITUTIONAL_EMAIL_REGEX.test(normalized);
}

/**
 * Validates phone number (supports 10-digit Indian numbers with optional +91/0, or 7-15 digit international).
 */
export function isValidPhone(phone: unknown): boolean {
  if (typeof phone !== 'string') return false;
  const cleaned = phone.trim().replace(/[\s\-()]/g, '');
  if (!cleaned) return false;
  return /^\+?[0-9]{7,15}$/.test(cleaned);
}

export const USN_DUPLICATE_ERROR =
  'This USN is already registered. Please check the USN or contact your institution administrator.';

/**
 * Normalizes a student USN (or identifier) by trimming whitespace and converting to uppercase.
 */
export function normalizeUSN(usn: string): string {
  return usn.trim().toUpperCase();
}

/**
 * Validates student USN (alphanumeric, 6-20 chars, e.g., 4AI22CS001).
 */
export function isValidUSN(usn: unknown): boolean {
  if (typeof usn !== 'string') return false;
  const trimmed = normalizeUSN(usn);
  return /^[A-Z0-9]{6,20}$/.test(trimmed);
}

/**
 * Validates a finite positive number (> 0), optionally bounded by max.
 */
export function isValidPositiveNumber(val: unknown, max?: number): boolean {
  const num = typeof val === 'string' && val.trim() !== '' ? Number(val) : val;
  if (typeof num !== 'number' || !Number.isFinite(num) || num <= 0) {
    return false;
  }
  if (max !== undefined && num > max) return false;
  return true;
}

/**
 * Validates a finite non-negative number (>= 0), optionally bounded by max.
 */
export function isValidNonNegativeNumber(val: unknown, max?: number): boolean {
  const num = typeof val === 'string' && val.trim() !== '' ? Number(val) : val;
  if (typeof num !== 'number' || !Number.isFinite(num) || num < 0) {
    return false;
  }
  if (max !== undefined && num > max) return false;
  return true;
}

/**
 * Validates a finite integer within [min, max].
 */
export function isValidInteger(
  val: unknown,
  min?: number,
  max?: number
): boolean {
  const num = typeof val === 'string' && val.trim() !== '' ? Number(val) : val;
  if (typeof num !== 'number' || !Number.isInteger(num)) return false;
  if (min !== undefined && num < min) return false;
  if (max !== undefined && num > max) return false;
  return true;
}

export interface FileValidationOptions {
  maxSizeBytes: number;
  allowedExtensions?: string[];
  allowedMimeTypes?: string[];
}

/**
 * Validates a File object (non-empty, within maxSizeBytes, matching allowed extensions/MIME types).
 * Returns an error message string if invalid, or null if valid.
 */
export function validateFile(
  file: { name: string; size: number; type?: string } | null | undefined,
  options: FileValidationOptions
): string | null {
  if (!file) return 'Please select a file.';
  if (file.size <= 0) {
    return 'The selected file is empty and cannot be uploaded.';
  }
  if (file.size > options.maxSizeBytes) {
    const maxMB = (options.maxSizeBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '');
    return `File size exceeds the maximum limit of ${maxMB} MB.`;
  }

  if (options.allowedExtensions && options.allowedExtensions.length > 0) {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const normalizedAllowed = options.allowedExtensions.map((e) =>
      e.toLowerCase().replace(/^\./, '')
    );
    if (!normalizedAllowed.includes(ext)) {
      return `The selected file type is not supported. Allowed: ${normalizedAllowed.join(', ').toUpperCase()}.`;
    }
  }

  if (
    options.allowedMimeTypes &&
    options.allowedMimeTypes.length > 0 &&
    file.type
  ) {
    if (!options.allowedMimeTypes.includes(file.type)) {
      return 'The selected file type is not supported.';
    }
  }

  return null;
}

export interface PasswordContext {
  name?: string;
  usn?: string;
}

export interface PasswordChecklist {
  minLength: boolean;
  hasUppercase: boolean;
  hasLowercase: boolean;
  hasDigit: boolean;
  hasSpecial: boolean;
  noIdentitySimilarity: boolean;
}

const COMMON_WEAK_PASSWORDS = [
  'password',
  'welcome',
  'qwerty',
  'admin123',
  'letmein',
  'passw0rd',
  'unisphere',
  'aiet123',
  'changeme',
];

function hasIdentitySimilarity(password: string, context?: PasswordContext): boolean {
  const lowerPwd = password.toLowerCase();

  if (context?.name) {
    const cleanFull = context.name.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cleanFull.length >= 3 && lowerPwd.includes(cleanFull)) {
      return true;
    }
    const parts = context.name
      .toLowerCase()
      .split(/[\s'\-]+/)
      .map((p) => p.replace(/[^a-z0-9]/g, ''))
      .filter((p) => p.length >= 3);
    for (const part of parts) {
      if (lowerPwd.includes(part)) return true;
    }
  }

  if (context?.usn) {
    const cleanUsn = context.usn.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cleanUsn.length >= 3 && lowerPwd.includes(cleanUsn)) {
      return true;
    }
    // Check meaningful USN segments (e.g., 4AL23CD001 -> 23cd001, cd001)
    if (cleanUsn.length >= 6) {
      const tail = cleanUsn.slice(-5);
      if (tail.length >= 4 && lowerPwd.includes(tail)) return true;
    }
  }

  return false;
}

export function getPasswordChecklist(
  password: unknown,
  context?: PasswordContext
): PasswordChecklist {
  const pwd = typeof password === 'string' ? password : '';
  return {
    minLength: pwd.length >= 12,
    hasUppercase: /[A-Z]/.test(pwd),
    hasLowercase: /[a-z]/.test(pwd),
    hasDigit: /[0-9]/.test(pwd),
    hasSpecial: /[^A-Za-z0-9\s]/.test(pwd),
    noIdentitySimilarity: pwd.length > 0 && !hasIdentitySimilarity(pwd, context),
  };
}

/**
 * Validates a password against strict security requirements.
 * Never includes the password itself in error messages.
 */
export function validatePassword(
  password: unknown,
  contextOrMinLength: PasswordContext | number = {}
): string | null {
  if (typeof password !== 'string' || password.length === 0) {
    return 'Password is required.';
  }
  if (password !== password.trim()) {
    return 'Password must not contain leading or trailing whitespace.';
  }

  const context: PasswordContext =
    typeof contextOrMinLength === 'number' ? {} : contextOrMinLength;

  const checks = getPasswordChecklist(password, context);

  if (!checks.minLength) {
    return 'Password must be at least 12 characters long.';
  }
  if (!checks.hasUppercase) {
    return 'Password must include at least one uppercase letter.';
  }
  if (!checks.hasLowercase) {
    return 'Password must include at least one lowercase letter.';
  }
  if (!checks.hasDigit) {
    return 'Password must include at least one numeric digit.';
  }
  if (!checks.hasSpecial) {
    return 'Password must include at least one special character.';
  }

  const lowerPwd = password.toLowerCase();
  if (COMMON_WEAK_PASSWORDS.some((weak) => lowerPwd.includes(weak))) {
    return 'Password contains a common weak word or predictable pattern.';
  }

  if (!checks.noIdentitySimilarity) {
    return 'Password must not contain your name or USN.';
  }

  return null;
}

