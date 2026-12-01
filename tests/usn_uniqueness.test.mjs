import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { newDb } from 'pg-mem';
import {
  isValidUSN,
  normalizeUSN,
  USN_DUPLICATE_ERROR,
} from '../src/shared/utils/validation.ts';

function sqlLit(val) {
  if (val === null || val === undefined) return 'NULL';
  return `'${String(val).replace(/'/g, "''")}'`;
}

function createPostgresTestHarness() {
  const db = newDb();

  db.public.registerFunction({
    name: 'btrim',
    args: [db.public.getType('text')],
    returns: db.public.getType('text'),
    implementation: (val) => (typeof val === 'string' ? val.trim() : val),
  });

  db.public.registerFunction({
    name: 'nullif',
    args: [db.public.getType('text'), db.public.getType('text')],
    returns: db.public.getType('text'),
    implementation: (a, b) => (a === b ? null : a),
  });

  db.public.none(`
    CREATE TABLE departments (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE'
    );

    CREATE TABLE profiles (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      full_name TEXT,
      usn_or_employee_id TEXT,
      role TEXT NOT NULL DEFAULT 'STUDENT',
      department_id TEXT REFERENCES departments(id),
      account_status TEXT NOT NULL DEFAULT 'ACTIVE',
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMP NOT NULL DEFAULT NOW()
    );

    CREATE TABLE student_profiles (
      id TEXT PRIMARY KEY,
      profile_id TEXT UNIQUE NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      semester INT,
      cgpa NUMERIC
    );

    CREATE TABLE academic_attendance_records (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      status TEXT NOT NULL
    );

    INSERT INTO departments (id, name, status) VALUES
      ('dept-cs', 'Computer Science', 'ACTIVE'),
      ('dept-ec', 'Electronics', 'ACTIVE');
  `);

  // Simulate PostgreSQL normalize_profile_usn() trigger + idx_profiles_usn_unique
  function insertProfile({ id, email, fullName, usn, role = 'STUDENT', departmentId = 'dept-cs' }) {
    const normalized =
      usn === null || usn === undefined ? null : usn.trim().toUpperCase() || null;

    if (normalized !== null) {
      const existing = db.public.many(
        `SELECT id FROM profiles
         WHERE usn_or_employee_id IS NOT NULL
           AND BTRIM(usn_or_employee_id) <> ''
           AND UPPER(BTRIM(usn_or_employee_id)) = ${sqlLit(normalized)}`
      );
      if (existing.length > 0) {
        const err = new Error(
          'duplicate key value violates unique constraint "idx_profiles_usn_unique"'
        );
        err.code = '23505';
        throw err;
      }
    }

    db.public.none(
      `INSERT INTO profiles (id, email, full_name, usn_or_employee_id, role, department_id)
       VALUES (${sqlLit(id)}, ${sqlLit(email)}, ${sqlLit(fullName)}, ${sqlLit(normalized)}, ${sqlLit(role)}, ${sqlLit(departmentId)})`
    );
  }

  function isUsnRegistered(pUsn) {
    if (typeof pUsn !== 'string' || pUsn.trim() === '') return false;
    const rows = db.public.many(
      `SELECT 1 AS found FROM profiles
       WHERE usn_or_employee_id IS NOT NULL
         AND BTRIM(usn_or_employee_id) <> ''
         AND UPPER(BTRIM(usn_or_employee_id)) = ${sqlLit(pUsn.trim().toUpperCase())}
       LIMIT 1`
    );
    return rows.length > 0;
  }

  function findDuplicateUsnGroups() {
    const rows = db.public.many(`
      SELECT UPPER(BTRIM(usn_or_employee_id)) AS normalized_usn, id
      FROM profiles
      WHERE usn_or_employee_id IS NOT NULL
        AND BTRIM(usn_or_employee_id) <> ''
    `);
    const counts = new Map();
    for (const row of rows) {
      counts.set(row.normalized_usn, (counts.get(row.normalized_usn) || 0) + 1);
    }
    return Array.from(counts.entries())
      .filter(([, count]) => count > 1)
      .map(([normalized_usn, dup_count]) => ({ normalized_usn, dup_count }));
  }

  return { db, insertProfile, isUsnRegistered, findDuplicateUsnGroups };
}

test('normalizeUSN and isValidUSN handle whitespace and casing consistently', () => {
  assert.equal(normalizeUSN('4al23cd035'), '4AL23CD035');
  assert.equal(normalizeUSN('  4Al23Cd035  '), '4AL23CD035');
  assert.equal(isValidUSN(' 4al23cd035 '), true);
  assert.equal(isValidUSN('4AL23CD035'), true);
  assert.equal(isValidUSN(''), false);
  assert.equal(
    USN_DUPLICATE_ERROR,
    'This USN is already registered. Please check the USN or contact your institution administrator.'
  );
});

test('First registration succeeds and case/whitespace variants are rejected globally', () => {
  const { db, insertProfile, isUsnRegistered } = createPostgresTestHarness();

  insertProfile({
    id: 'stu-1',
    email: '4al23cd035@aiet.org.in',
    fullName: 'Student One',
    usn: '4AL23CD035',
    departmentId: 'dept-cs',
  });

  assert.equal(isUsnRegistered('4AL23CD035'), true);
  assert.equal(isUsnRegistered('4al23cd035'), true);
  assert.equal(isUsnRegistered(' 4Al23Cd035 '), true);

  // Reject exact uppercase, lowercase, mixed case, and surrounding spaces — even in another department
  for (const variant of ['4AL23CD035', '4al23cd035', '4Al23Cd035', ' 4al23cd035 ']) {
    assert.throws(
      () =>
        insertProfile({
          id: `dup-${Math.random()}`,
          email: 'other@aiet.org.in',
          fullName: 'Duplicate Student',
          usn: variant,
          departmentId: 'dept-ec',
        }),
      (err) => err.code === '23505'
    );
  }

  const rows = db.public.many('SELECT id, usn_or_employee_id FROM profiles');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].usn_or_employee_id, '4AL23CD035');
});

test('Two simultaneous registrations with different capitalization cannot both succeed', async () => {
  const { db, insertProfile, isUsnRegistered } = createPostgresTestHarness();

  // Both pass pre-check simultaneously before either inserts
  const preCheckA = isUsnRegistered('4AL23CD099');
  const preCheckB = isUsnRegistered(' 4al23cd099 ');
  assert.equal(preCheckA, false);
  assert.equal(preCheckB, false);

  async function attemptRegister(id, email, usn) {
    await Promise.resolve();
    try {
      insertProfile({ id, email, fullName: 'Concurrent Student', usn });
      return { ok: true, id };
    } catch (err) {
      if (err.code === '23505') {
        return { ok: false, error: USN_DUPLICATE_ERROR };
      }
      throw err;
    }
  }

  const [resA, resB] = await Promise.all([
    attemptRegister('stu-a', 'a@aiet.org.in', '4AL23CD099'),
    attemptRegister('stu-b', 'b@aiet.org.in', ' 4al23cd099 '),
  ]);

  const successes = [resA, resB].filter((r) => r.ok);
  const failures = [resA, resB].filter((r) => !r.ok);

  assert.equal(successes.length, 1);
  assert.equal(failures.length, 1);
  assert.equal(failures[0].error, USN_DUPLICATE_ERROR);

  const count = db.public.many('SELECT COUNT(*) AS c FROM profiles')[0].c;
  assert.equal(count, 1);
});

test('Different valid USNs and NULL/empty identifiers work independently', () => {
  const { db, insertProfile, isUsnRegistered } = createPostgresTestHarness();

  insertProfile({
    id: 'stu-1',
    email: 's1@aiet.org.in',
    fullName: 'Student One',
    usn: '4AL23CD035',
  });
  insertProfile({
    id: 'stu-2',
    email: 's2@aiet.org.in',
    fullName: 'Student Two',
    usn: '4al23cd036',
  });
  insertProfile({
    id: 'staff-null-1',
    email: 'staff1@aiet.org.in',
    fullName: 'Staff One',
    usn: null,
    role: 'FACULTY',
  });
  insertProfile({
    id: 'staff-empty-2',
    email: 'staff2@aiet.org.in',
    fullName: 'Staff Two',
    usn: '   ',
    role: 'HOD',
  });

  assert.equal(isUsnRegistered('4AL23CD035'), true);
  assert.equal(isUsnRegistered('4AL23CD036'), true);
  assert.equal(isUsnRegistered('4AL23CD037'), false);
  assert.equal(isUsnRegistered(''), false);

  const rows = db.public.many('SELECT id, usn_or_employee_id FROM profiles ORDER BY id');
  assert.equal(rows.length, 4);
  assert.equal(rows.find((r) => r.id === 'stu-2').usn_or_employee_id, '4AL23CD036');
  assert.equal(rows.find((r) => r.id === 'staff-empty-2').usn_or_employee_id, null);
});

test('Existing student login lookup and academic records remain intact', () => {
  const { db, insertProfile } = createPostgresTestHarness();

  insertProfile({
    id: 'stu-existing',
    email: '4al23cd035@aiet.org.in',
    fullName: 'Existing Student',
    usn: '4AL23CD035',
  });
  db.public.none(
    `INSERT INTO student_profiles (id, profile_id, semester, cgpa) VALUES ('sp-1', 'stu-existing', 5, 8.75)`
  );
  db.public.none(
    `INSERT INTO academic_attendance_records (id, student_id, status) VALUES ('att-1', 'stu-existing', 'PRESENT')`
  );

  // Case-insensitive identifier login lookup
  const loginLookup = db.public.many(
    `SELECT email, account_status FROM profiles
     WHERE UPPER(BTRIM(usn_or_employee_id)) = ${sqlLit(' 4al23cd035 '.trim().toUpperCase())}`
  );
  assert.equal(loginLookup.length, 1);
  assert.equal(loginLookup[0].email, '4al23cd035@aiet.org.in');

  // Academic records linked to existing profile ID are untouched
  const academic = db.public.many(
    `SELECT sp.semester, sp.cgpa, a.status
     FROM student_profiles sp
     JOIN academic_attendance_records a ON a.student_id = sp.profile_id
     WHERE sp.profile_id = 'stu-existing'`
  );
  assert.equal(academic.length, 1);
  assert.equal(academic[0].semester, 5);
  assert.equal(academic[0].status, 'PRESENT');
});

test('Pre-migration duplicate detection identifies case/whitespace conflicts without mutating data', () => {
  const { db, findDuplicateUsnGroups } = createPostgresTestHarness();

  // Seed legacy pre-migration rows directly (bypassing unique check)
  db.public.none(`
    INSERT INTO profiles (id, email, full_name, usn_or_employee_id, role) VALUES
      ('leg-1', 'a@aiet.org.in', 'Legacy A', '4AL23CD035', 'STUDENT'),
      ('leg-2', 'b@aiet.org.in', 'Legacy B', ' 4al23cd035 ', 'STUDENT'),
      ('leg-3', 'c@aiet.org.in', 'Legacy C', '4AL23CD040', 'STUDENT');
  `);

  const conflicts = findDuplicateUsnGroups();
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].normalized_usn, '4AL23CD035');
  assert.equal(conflicts[0].dup_count, 2);

  // Verify existing rows remain untouched
  const total = db.public.many('SELECT COUNT(*) AS c FROM profiles')[0].c;
  assert.equal(total, 3);
});

test('Migration 00051 SQL contains required conflict check, unique expression index, trigger, and RPC without altering RLS', () => {
  const sql = readFileSync(
    new URL('../supabase/migrations/00051_enforce_case_insensitive_usn_uniqueness.sql', import.meta.url),
    'utf8'
  );

  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS idx_profiles_usn_unique/i);
  assert.match(sql, /ON public\.profiles \(UPPER\(BTRIM\(usn_or_employee_id\)\)\)/i);
  assert.match(sql, /WHERE usn_or_employee_id IS NOT NULL\s+AND BTRIM\(usn_or_employee_id\) <> ''/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.normalize_profile_usn\(\)/i);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.is_usn_registered\(p_usn TEXT\)/i);
  assert.match(sql, /RAISE EXCEPTION[\s\S]*Duplicate USNs\/identifiers exist/i);
  assert.doesNotMatch(sql, /DROP POLICY/i);
  assert.doesNotMatch(sql, /DELETE FROM public\.profiles/i);
});
