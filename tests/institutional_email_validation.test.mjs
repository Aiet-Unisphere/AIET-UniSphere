import test from 'node:test';
import assert from 'node:assert/strict';
import {
  INSTITUTIONAL_EMAIL_DOMAIN,
  INSTITUTIONAL_EMAIL_ERROR,
  isValidInstitutionalEmail,
  normalizeEmail,
} from '../src/shared/utils/validation.ts';

test('INSTITUTIONAL_EMAIL_DOMAIN and INSTITUTIONAL_EMAIL_ERROR constants', () => {
  assert.equal(INSTITUTIONAL_EMAIL_DOMAIN, 'org.in');
  assert.equal(
    INSTITUTIONAL_EMAIL_ERROR,
    'Please use your official institutional email address ending in org.in (e.g., name@aiet.org.in).'
  );
});

test('normalizeEmail trims whitespace and converts to lowercase', () => {
  assert.equal(normalizeEmail('  STUDENT@ORG.IN  '), 'student@org.in');
  assert.equal(normalizeEmail('\tDSHOD@AIET.ORG.IN\n'), 'dshod@aiet.org.in');
  assert.equal(normalizeEmail('4al23cd035@aiet.org.in'), '4al23cd035@aiet.org.in');
});

test('isValidInstitutionalEmail accepts valid org.in and subdomain addresses', () => {
  assert.equal(isValidInstitutionalEmail('dshod@aiet.org.in'), true);
  assert.equal(isValidInstitutionalEmail('4al23cd035@aiet.org.in'), true);
  assert.equal(isValidInstitutionalEmail('student@org.in'), true);
  assert.equal(isValidInstitutionalEmail('faculty@org.in'), true);
  assert.equal(isValidInstitutionalEmail('hod@cs.aiet.org.in'), true);
  assert.equal(isValidInstitutionalEmail('first.last+2026@aiet.org.in'), true);
});

test('isValidInstitutionalEmail accepts uppercase and leading/trailing spaces', () => {
  assert.equal(isValidInstitutionalEmail('DSHOD@AIET.ORG.IN'), true);
  assert.equal(isValidInstitutionalEmail('  4AL23CD035@Aiet.Org.In  '), true);
  assert.equal(isValidInstitutionalEmail('\thod@ORG.IN\n'), true);
});

test('isValidInstitutionalEmail rejects unauthorized domains', () => {
  assert.equal(isValidInstitutionalEmail('student@gmail.com'), false);
  assert.equal(isValidInstitutionalEmail('student@org.com'), false);
  assert.equal(isValidInstitutionalEmail('student@yahoo.com'), false);
  assert.equal(isValidInstitutionalEmail('student@org.in.com'), false);
  assert.equal(isValidInstitutionalEmail('student@myorg.in'), false);
});

test('isValidInstitutionalEmail rejects empty values and malformed emails', () => {
  assert.equal(isValidInstitutionalEmail(''), false);
  assert.equal(isValidInstitutionalEmail('   '), false);
  assert.equal(isValidInstitutionalEmail(null), false);
  assert.equal(isValidInstitutionalEmail(undefined), false);
  assert.equal(isValidInstitutionalEmail('student'), false);
  assert.equal(isValidInstitutionalEmail('@aiet.org.in'), false);
  assert.equal(isValidInstitutionalEmail('student@@aiet.org.in'), false);
  assert.equal(isValidInstitutionalEmail('student @aiet.org.in'), false);
  assert.equal(isValidInstitutionalEmail('student@org'), false);
});
