import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  mapProfileRecordToUser,
  validateIdentifierForUserMutation
} from '../src/shared/utils/userAccountHelpers.ts';

test('1. mapProfileRecordToUser preserves NULL/blank usn_or_employee_id as empty string without UUID prefix', () => {
  const nullUsnProfile = {
    id: '2c2b4c0f-b588-4105-91c5-3b2ab5231de2',
    email: 'student@aiet.org.in',
    full_name: 'Sannidhi Shetty',
    usn_or_employee_id: null,
    role: 'STUDENT',
    account_status: 'INACTIVE',
    department_id: 'dept-1',
    created_at: '2026-10-11T15:14:34.728Z'
  };

  const mapped = mapProfileRecordToUser(nullUsnProfile);
  assert.strictEqual(mapped.userId, '');
  assert.strictEqual(mapped.status, 'Inactive');
  assert.strictEqual(mapped.userId.includes('2c2b4c0f'), false);

  const blankUsnProfile = { ...nullUsnProfile, usn_or_employee_id: '   ' };
  assert.strictEqual(mapProfileRecordToUser(blankUsnProfile).userId, '');
});

test('2. mapProfileRecordToUser normalizes non-empty usn_or_employee_id cleanly', () => {
  const mapped = mapProfileRecordToUser({
    id: 'c0818bc1-ebde-4bdc-a58d-eb4b72e59987',
    email: 'student@aiet.org.in',
    full_name: 'Sannidhi Shetty',
    usn_or_employee_id: '  4al23cd042 ',
    role: 'STUDENT',
    account_status: 'INACTIVE',
    created_at: '2026-09-10T06:37:08.332Z'
  });

  assert.strictEqual(mapped.userId, '4AL23CD042');
  assert.strictEqual(mapped.status, 'Inactive');
});

test('3. Edit mode allows NULL/empty USN on INACTIVE/LOCKED/PENDING student accounts', () => {
  for (const status of ['Inactive', 'Locked', 'Pending']) {
    const res = validateIdentifierForUserMutation({
      isEditMode: true,
      role: 'STUDENT',
      userId: '',
      accountStatus: status
    });
    assert.strictEqual(res.valid, true, `Expected ${status} edit with empty USN to be valid`);
    assert.strictEqual(res.normalizedIdentifier, null);
  }
});

test('4. Edit mode still validates non-empty USN when supplied on INACTIVE student account', () => {
  const bad = validateIdentifierForUserMutation({
    isEditMode: true,
    role: 'STUDENT',
    userId: 'abc',
    accountStatus: 'Inactive'
  });
  assert.strictEqual(bad.valid, false);

  const good = validateIdentifierForUserMutation({
    isEditMode: true,
    role: 'STUDENT',
    userId: ' 4al23cd042 ',
    accountStatus: 'Inactive'
  });
  assert.strictEqual(good.valid, true);
  assert.strictEqual(good.normalizedIdentifier, '4AL23CD042');
});

test('5. Active student edit and new user creation strictly require valid USN', () => {
  const createMissing = validateIdentifierForUserMutation({
    isEditMode: false,
    role: 'STUDENT',
    userId: '',
    accountStatus: 'Active'
  });
  assert.strictEqual(createMissing.valid, false);

  const activeEditMissing = validateIdentifierForUserMutation({
    isEditMode: true,
    role: 'STUDENT',
    userId: '',
    accountStatus: 'Active'
  });
  assert.strictEqual(activeEditMissing.valid, false);

  const createValid = validateIdentifierForUserMutation({
    isEditMode: false,
    role: 'STUDENT',
    userId: '4al23cd035',
    accountStatus: 'Active'
  });
  assert.strictEqual(createValid.valid, true);
  assert.strictEqual(createValid.normalizedIdentifier, '4AL23CD035');
});

test('6. UserForm.tsx preserves existingStatus in edit mode and never hardcodes Active on edit', () => {
  const userForm = fs.readFileSync(path.resolve('src/admin/pages/UserForm.tsx'), 'utf-8');
  assert.ok(userForm.includes('const [existingStatus, setExistingStatus]'));
  assert.ok(userForm.includes('setExistingStatus(u.status)'));
  assert.ok(userForm.includes('status: existingStatus'));
  assert.ok(userForm.includes('validateIdentifierForUserMutation'));
});

test('7. userService.ts never substitutes UUID prefix for missing USN', () => {
  const userService = fs.readFileSync(path.resolve('src/services/userService.ts'), 'utf-8');
  assert.strictEqual(userService.includes('profile.id.substring(0, 8)'), false);
  assert.ok(userService.includes('mapProfileRecordToUser'));
  assert.ok(userService.includes('validateIdentifierForUserMutation'));
});

