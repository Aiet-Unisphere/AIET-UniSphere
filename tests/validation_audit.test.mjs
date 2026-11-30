import test from 'node:test';
import assert from 'node:assert/strict';

import {
  getLocalTodayDateString,
  parseLocalDate,
  isPastDate,
  isValidTimeString,
  isPastDateTime,
  isValidDateRange,
  isValidDateTimeRange,
  isNonEmptyString,
  isValidPersonName,
  isValidEmail,
  isValidInstitutionalEmail,
  normalizeEmail,
  isValidPhone,
  isValidUSN,
  isValidPositiveNumber,
  isValidNonNegativeNumber,
  isValidInteger,
  validateFile,
  validatePassword,
} from '../src/shared/utils/validation.ts';

test('Date & Time Validation', async (t) => {
  const fixedNow = new Date(2026, 10, 30, 10, 0, 0); // 2026-11-30 10:00 local

  await t.test('getLocalTodayDateString returns local YYYY-MM-DD', () => {
    assert.equal(getLocalTodayDateString(fixedNow), '2026-11-30');
  });

  await t.test('parseLocalDate accepts valid dates and rejects impossible dates', () => {
    assert.ok(parseLocalDate('2026-11-30') instanceof Date);
    assert.equal(parseLocalDate('2026-02-30'), null);
    assert.equal(parseLocalDate('2026-13-01'), null);
    assert.equal(parseLocalDate('not-a-date'), null);
  });

  await t.test('isPastDate rejects past dates and accepts today/future dates', () => {
    assert.equal(isPastDate('2026-11-10', fixedNow), true);
    assert.equal(isPastDate('2026-11-30', fixedNow), false);
    assert.equal(isPastDate('2026-12-05', fixedNow), false);
  });

  await t.test('isPastDateTime handles same-day deadlines by time', () => {
    assert.equal(isPastDateTime('2026-11-30', '09:30', fixedNow), true);
    assert.equal(isPastDateTime('2026-11-30', '14:00', fixedNow), false);
    assert.equal(isPastDateTime('2026-11-29', '23:59', fixedNow), true);
    assert.equal(isPastDateTime('2026-12-01', '00:01', fixedNow), false);
  });

  await t.test('isValidDateRange rejects end date before start date', () => {
    assert.equal(isValidDateRange('2026-12-01', '2026-12-05'), true);
    assert.equal(isValidDateRange('2026-12-05', '2026-12-05'), true);
    assert.equal(isValidDateRange('2026-12-05', '2026-12-01'), false);
  });

  await t.test('isValidDateTimeRange enforces end > start', () => {
    assert.equal(isValidDateTimeRange('2026-12-01', '09:00', '2026-12-01', '10:00'), true);
    assert.equal(isValidDateTimeRange('2026-12-01', '10:00', '2026-12-01', '10:00'), false);
    assert.equal(isValidDateTimeRange('2026-12-01', '11:00', '2026-12-01', '10:00'), false);
  });

  await t.test('isValidTimeString validates HH:MM 24h format', () => {
    assert.equal(isValidTimeString('09:30'), true);
    assert.equal(isValidTimeString('23:59'), true);
    assert.equal(isValidTimeString('24:00'), false);
    assert.equal(isValidTimeString('9:30'), false);
  });
});

test('Account & General Input Validation', async (t) => {
  await t.test('isNonEmptyString rejects empty and whitespace-only', () => {
    assert.equal(isNonEmptyString(''), false);
    assert.equal(isNonEmptyString('   '), false);
    assert.equal(isNonEmptyString('  Alice  ', 2, 50), true);
  });

  await t.test('isValidPersonName accepts valid Unicode/hyphenated/apostrophe names and rejects digits/symbols', () => {
    // Valid
    assert.equal(isValidPersonName('Rakesh'), true);
    assert.equal(isValidPersonName('Rakesh G R'), true);
    assert.equal(isValidPersonName('Anne-Marie'), true);
    assert.equal(isValidPersonName("O'Connor"), true);
    assert.equal(isValidPersonName('José'), true);
    assert.equal(isValidPersonName('ರಾಕೇಶ್'), true);

    // Invalid
    assert.equal(isValidPersonName('123456'), false);
    assert.equal(isValidPersonName('99999'), false);
    assert.equal(isValidPersonName('111111'), false);
    assert.equal(isValidPersonName('123 Rakesh'), false);
    assert.equal(isValidPersonName('456 John'), false);
    assert.equal(isValidPersonName('!!!'), false);
    assert.equal(isValidPersonName('@#$%'), false);
    assert.equal(isValidPersonName(''), false);
    assert.equal(isValidPersonName('   '), false);
  });

  await t.test('isValidEmail validates format', () => {
    assert.equal(isValidEmail('student@aiet.edu.in'), true);
    assert.equal(isValidEmail('invalid-email'), false);
    assert.equal(isValidEmail('   '), false);
  });

  await t.test('isValidInstitutionalEmail enforces @org.in and rejects personal domains', () => {
    assert.equal(isValidInstitutionalEmail('rakesh@org.in'), true);
    assert.equal(isValidInstitutionalEmail('  rakesh@ORG.IN  '), true);
    assert.equal(normalizeEmail('  Rakesh@ORG.IN  '), 'Rakesh@org.in');
    assert.equal(isValidInstitutionalEmail('rakesh@gmail.com'), false);
    assert.equal(isValidInstitutionalEmail('rakesh@yahoo.com'), false);
    assert.equal(isValidInstitutionalEmail('rakesh@outlook.com'), false);
    assert.equal(isValidInstitutionalEmail('a@b@org.in'), false);
    assert.equal(isValidInstitutionalEmail('invalid-email'), false);
  });

  await t.test('isValidUSN validates alphanumeric 6-20 chars and rejects symbols/spaces', () => {
    assert.equal(isValidUSN('4AL23CD001'), true);
    assert.equal(isValidUSN('4AL23CD999'), true);
    assert.equal(isValidUSN('  4AL23CD001  '), true);
    assert.equal(isValidUSN('4AL23CD@01'), false);
    assert.equal(isValidUSN('4AL23CD-01'), false);
    assert.equal(isValidUSN('4AL23CD_01'), false);
    assert.equal(isValidUSN('4AL 23CD001'), false);
    assert.equal(isValidUSN('4AL23CD001!'), false);
    assert.equal(isValidUSN(''), false);
  });

  await t.test('validatePassword enforces 12+ chars, complexity, weak words, and name/USN similarity', () => {
    const ctx = { name: "Rakesh G R", usn: "4AL23CD001" };

    // Rejected cases
    assert.ok(validatePassword('Rakesh123!', ctx) !== null);
    assert.ok(validatePassword('rakeshgr123!', ctx) !== null);
    assert.ok(validatePassword('RAKESH123456!', ctx) !== null);
    assert.ok(validatePassword('Welcome@12345', ctx) !== null);
    assert.ok(validatePassword('  Strong#Pass2026', ctx) !== null);
    assert.ok(validatePassword('My4AL23CD001#Pass', ctx) !== null);
    assert.ok(validatePassword('Strong#23cd001', ctx) !== null);
    assert.ok(validatePassword('Anne#2026Strong', { name: 'Anne-Marie' }) !== null);
    assert.ok(validatePassword('Connor#2026Strong', { name: "O'Connor" }) !== null);

    // Accepted strong unrelated passwords
    assert.equal(validatePassword('Strong#Pass2026', ctx), null);
    assert.equal(validatePassword('Abc@12345678', ctx), null);
  });
});

test('Numeric & File Validation', async (t) => {
  await t.test('isValidPositiveNumber rejects 0, negative, NaN, Infinity', () => {
    assert.equal(isValidPositiveNumber(20, 1000), true);
    assert.equal(isValidPositiveNumber(0, 1000), false);
    assert.equal(isValidPositiveNumber(-5, 1000), false);
    assert.equal(isValidPositiveNumber(NaN, 1000), false);
    assert.equal(isValidPositiveNumber(Infinity, 1000), false);
    assert.equal(isValidPositiveNumber(1500, 1000), false);
  });

  await t.test('isValidNonNegativeNumber and isValidInteger', () => {
    assert.equal(isValidNonNegativeNumber(0, 100), true);
    assert.equal(isValidNonNegativeNumber(-1, 100), false);
    assert.equal(isValidInteger(10, 1, 100), true);
    assert.equal(isValidInteger(10.5, 1, 100), false);
  });

  await t.test('validateFile rejects empty, oversized, and unsupported files', () => {
    const opts = { maxSizeBytes: 5 * 1024 * 1024, allowedExtensions: ['pdf', 'png'] };
    assert.ok(validateFile({ name: 'empty.pdf', size: 0 }, opts) !== null);
    assert.ok(validateFile({ name: 'big.pdf', size: 10 * 1024 * 1024 }, opts) !== null);
    assert.ok(validateFile({ name: 'script.exe', size: 1024 }, opts) !== null);
    assert.equal(validateFile({ name: 'doc.pdf', size: 1024 }, opts), null);
  });
});

