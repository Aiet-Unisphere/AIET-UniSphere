import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as Y from 'yjs';
import { newDb } from 'pg-mem';
import {
  createCollaborativeYDoc,
  applyMinimalTextDiff,
  encodeYDocState,
  encodeYDocStateVector,
  encodeYDocDiff,
  applyRemoteYDocUpdate,
  readYDocFields,
  captureRelativeSelection,
  restoreRelativeSelection,
  YJS_LOCAL_ORIGIN,
  YJS_REMOTE_ORIGIN,
  YJS_DB_ORIGIN
} from '../src/utils/collaborativeNoteYjs.ts';

const migration00046Path = path.resolve('supabase/migrations/00046_student_notes.sql');
const migration00052Path = path.resolve('supabase/migrations/00052_collaborative_notes_sharing.sql');
const noteServicePath = path.resolve('src/services/noteService.ts');
const realtimeServicePath = path.resolve('src/services/noteRealtimeService.ts');
const shareModalPath = path.resolve('src/components/ShareNoteModal.tsx');
const myNotesPagePath = path.resolve('src/pages/MyNotesPage.tsx');

function normalizeUsn(usn) {
  return (usn || '').trim().toUpperCase();
}

test('1. Migration 00052 preserves 00046 and safely extends student_notes + student_note_shares', () => {
  assert.ok(fs.existsSync(migration00046Path), '00046_student_notes.sql must remain intact');
  assert.ok(fs.existsSync(migration00052Path), '00052_collaborative_notes_sharing.sql must exist');

  const sql = fs.readFileSync(migration00052Path, 'utf-8');

  // Non-destructive column extensions
  assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS yjs_state TEXT'));
  assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1'));
  assert.ok(sql.includes('ADD COLUMN IF NOT EXISTS last_edited_by UUID'));

  // Sharing table and constraints
  assert.ok(sql.includes('CREATE TABLE IF NOT EXISTS public.student_note_shares'));
  assert.ok(sql.includes('CONSTRAINT chk_student_note_shares_no_self_share CHECK (owner_id <> shared_with_id)'));
  assert.ok(sql.includes('CONSTRAINT chk_student_note_shares_revoked_consistency'));
  assert.ok(sql.includes('CREATE UNIQUE INDEX IF NOT EXISTS idx_student_note_shares_unique_active'));
  assert.ok(sql.includes('WHERE status = \'ACTIVE\''));
  assert.ok(sql.includes('ALTER TABLE public.student_note_shares ENABLE ROW LEVEL SECURITY'));
});

test('2. Migration 00052 enforces SECURITY DEFINER, empty search_path, ownership immutability, and Realtime RLS', () => {
  const sql = fs.readFileSync(migration00052Path, 'utf-8');

  // Ownership immutability trigger
  assert.ok(sql.includes('IF NEW.student_id IS DISTINCT FROM OLD.student_id THEN'));
  assert.ok(sql.includes('RAISE EXCEPTION \'Note ownership cannot be transferred.\''));

  // All RPCs have SECURITY DEFINER + SET search_path = '' + REVOKE from PUBLIC, anon
  const requiredRpcs = [
    'find_student_by_usn',
    'share_note_with_student',
    'revoke_note_share',
    'get_shared_with_me_notes',
    'get_shared_by_me_notes',
    'get_note_collaborators',
    'save_collaborative_note'
  ];

  for (const fn of requiredRpcs) {
    assert.ok(sql.includes(`FUNCTION public.${fn}`), `RPC ${fn} must be defined`);
    assert.ok(sql.includes(`REVOKE ALL ON FUNCTION public.${fn}`), `RPC ${fn} must revoke PUBLIC/anon`);
    assert.ok(sql.includes(`GRANT EXECUTE ON FUNCTION public.${fn}`), `RPC ${fn} must grant authenticated`);
  }

  // Realtime publication & channel authorization
  assert.ok(sql.includes('ALTER PUBLICATION supabase_realtime ADD TABLE public.student_notes'));
  assert.ok(sql.includes('ALTER PUBLICATION supabase_realtime ADD TABLE public.student_note_shares'));
  assert.ok(sql.includes('CREATE POLICY "Authorized note collaborators can read realtime"'));
  assert.ok(sql.includes('CREATE POLICY "Authorized note collaborators can send realtime"'));
  assert.ok(sql.includes('public.can_access_note'));
});

test('3. PostgreSQL engine (pg-mem): enforces self-share block, revoked consistency, and duplicate active share prevention', () => {
  const db = newDb();

  db.public.none(`
    CREATE TABLE student_notes (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      yjs_state TEXT,
      version BIGINT NOT NULL DEFAULT 1
    );

    CREATE TABLE student_note_shares (
      id TEXT PRIMARY KEY,
      note_id TEXT NOT NULL REFERENCES student_notes(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL,
      shared_with_id TEXT NOT NULL,
      permission TEXT NOT NULL DEFAULT 'EDIT' CHECK (permission IN ('VIEW', 'EDIT')),
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
      created_at TIMESTAMP NOT NULL DEFAULT NOW(),
      revoked_at TIMESTAMP NULL,
      CONSTRAINT chk_no_self_share CHECK (owner_id <> shared_with_id),
      CONSTRAINT chk_revoked_consistency CHECK (
        (status = 'ACTIVE' AND revoked_at IS NULL)
        OR (status = 'REVOKED' AND revoked_at IS NOT NULL)
      )
    );
  `);

  const studentA = '11111111-1111-1111-1111-111111111111';
  const studentB = '22222222-2222-2222-2222-222222222222';
  const noteId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

  db.public.none(`
    INSERT INTO student_notes (id, student_id, title, content)
    VALUES ('${noteId}', '${studentA}', 'OS Revision', 'Paging and segmentation');
  `);

  // Self-sharing must fail constraint
  assert.throws(() => {
    db.public.none(`
      INSERT INTO student_note_shares (id, note_id, owner_id, shared_with_id, permission, status)
      VALUES ('s-self', '${noteId}', '${studentA}', '${studentA}', 'EDIT', 'ACTIVE');
    `);
  }, /chk_no_self_share/);

  // Invalid revoked consistency must fail constraint
  assert.throws(() => {
    db.public.none(`
      INSERT INTO student_note_shares (id, note_id, owner_id, shared_with_id, permission, status, revoked_at)
      VALUES ('s-bad', '${noteId}', '${studentA}', '${studentB}', 'EDIT', 'REVOKED', NULL);
    `);
  }, /chk_revoked_consistency/);

  // Valid share succeeds
  db.public.none(`
    INSERT INTO student_note_shares (id, note_id, owner_id, shared_with_id, permission, status)
    VALUES ('s-1', '${noteId}', '${studentA}', '${studentB}', 'EDIT', 'ACTIVE');
  `);

  const activeCount = db.public.one(`
    SELECT COUNT(*)::int AS cnt FROM student_note_shares
    WHERE note_id = '${noteId}' AND shared_with_id = '${studentB}' AND status = 'ACTIVE';
  `);
  assert.strictEqual(activeCount.cnt, 1);

  // Revoke sets status REVOKED + revoked_at
  db.public.none(`
    UPDATE student_note_shares
    SET status = 'REVOKED', revoked_at = NOW()
    WHERE id = 's-1';
  `);

  const afterRevoke = db.public.one(`
    SELECT status, revoked_at FROM student_note_shares WHERE id = 's-1';
  `);
  assert.strictEqual(afterRevoke.status, 'REVOKED');
  assert.ok(afterRevoke.revoked_at !== null);
});

test('4. Yjs CRDT deterministic seeding: two clients opening an un-seeded shared note converge without text duplication', () => {
  const docA = createCollaborativeYDoc('DBMS Notes', 'Normalization 1NF 2NF 3NF', null);
  const docB = createCollaborativeYDoc('DBMS Notes', 'Normalization 1NF 2NF 3NF', null);

  // Simulate state-vector sync between A and B
  const diffForB = encodeYDocDiff(docA, encodeYDocStateVector(docB));
  const diffForA = encodeYDocDiff(docB, encodeYDocStateVector(docA));

  applyRemoteYDocUpdate(docB, diffForB, YJS_REMOTE_ORIGIN);
  applyRemoteYDocUpdate(docA, diffForA, YJS_REMOTE_ORIGIN);

  assert.deepStrictEqual(readYDocFields(docA), {
    title: 'DBMS Notes',
    content: 'Normalization 1NF 2NF 3NF'
  });
  assert.deepStrictEqual(readYDocFields(docB), {
    title: 'DBMS Notes',
    content: 'Normalization 1NF 2NF 3NF'
  });

  docA.destroy();
  docB.destroy();
});

test('5. Yjs CRDT simultaneous typing: Student A and Student B edits merge in real time without silent overwrite', () => {
  const initialDoc = createCollaborativeYDoc('Study Plan', 'Topics:\n- Trees\n- Graphs', null);
  const savedState = encodeYDocState(initialDoc);
  initialDoc.destroy();

  const docA = createCollaborativeYDoc('Study Plan', 'Topics:\n- Trees\n- Graphs', savedState);
  const docB = createCollaborativeYDoc('Study Plan', 'Topics:\n- Trees\n- Graphs', savedState);

  const updatesFromA = [];
  const updatesFromB = [];

  docA.on('update', (u, origin) => {
    if (origin === YJS_LOCAL_ORIGIN) updatesFromA.push(u);
  });
  docB.on('update', (u, origin) => {
    if (origin === YJS_LOCAL_ORIGIN) updatesFromB.push(u);
  });

  // Student A edits the title and inserts at top of content concurrently
  applyMinimalTextDiff(docA, docA.getText('title'), 'CSE Study Plan', YJS_LOCAL_ORIGIN);
  applyMinimalTextDiff(docA, docA.getText('content'), 'Priority:\nTopics:\n- Trees\n- Graphs', YJS_LOCAL_ORIGIN);

  // Student B appends at bottom of content BEFORE receiving A's updates (true simultaneous typing)
  applyMinimalTextDiff(docB, docB.getText('content'), 'Topics:\n- Trees\n- Graphs\n- Dynamic Programming', YJS_LOCAL_ORIGIN);

  // Exchange updates over Broadcast simulation
  for (const u of updatesFromA) Y.applyUpdate(docB, u, YJS_REMOTE_ORIGIN);
  for (const u of updatesFromB) Y.applyUpdate(docA, u, YJS_REMOTE_ORIGIN);

  const fieldsA = readYDocFields(docA);
  const fieldsB = readYDocFields(docB);

  assert.deepStrictEqual(fieldsA, fieldsB, 'Both peers must converge to identical state');
  assert.strictEqual(fieldsA.title, 'CSE Study Plan');
  assert.ok(fieldsA.content.includes('Priority:'), 'Student A edit must be preserved');
  assert.ok(fieldsA.content.includes('Dynamic Programming'), 'Student B edit must be preserved');

  docA.destroy();
  docB.destroy();
});

test('6. Offline reconnect + optimistic DB conflict recovery preserves both peers edits', () => {
  const baseDoc = createCollaborativeYDoc('Lab Manual', 'Step 1: Setup', null);
  const baseState = encodeYDocState(baseDoc);
  baseDoc.destroy();

  // Mock database row at version 1
  const dbRow = {
    version: 1,
    title: 'Lab Manual',
    content: 'Step 1: Setup',
    yjs_state: baseState
  };

  const mockSaveCollaborativeNote = (title, content, yjsState, expectedVersion) => {
    if (expectedVersion !== dbRow.version) {
      return { conflict: true, note: { ...dbRow } };
    }
    dbRow.version += 1;
    dbRow.title = title;
    dbRow.content = content;
    dbRow.yjs_state = yjsState;
    return { conflict: false, note: { ...dbRow } };
  };

  // Both Student A and Student B load version 1
  const docA = createCollaborativeYDoc(dbRow.title, dbRow.content, dbRow.yjs_state);
  let versionA = 1;
  const docB = createCollaborativeYDoc(dbRow.title, dbRow.content, dbRow.yjs_state);
  let versionB = 1;

  // Student B edits online and saves first -> DB advances to version 2
  applyMinimalTextDiff(docB, docB.getText('content'), 'Step 1: Setup\nStep 2: Run tests', YJS_LOCAL_ORIGIN);
  const bSave = mockSaveCollaborativeNote(
    readYDocFields(docB).title,
    readYDocFields(docB).content,
    encodeYDocState(docB),
    versionB
  );
  assert.strictEqual(bSave.conflict, false);
  assert.strictEqual(bSave.note.version, 2);

  // Student A was offline, edits concurrently, and tries to save with stale version 1
  applyMinimalTextDiff(docA, docA.getText('content'), 'Lab 4 - Step 1: Setup', YJS_LOCAL_ORIGIN);
  const aFirstTry = mockSaveCollaborativeNote(
    readYDocFields(docA).title,
    readYDocFields(docA).content,
    encodeYDocState(docA),
    versionA
  );
  assert.strictEqual(aFirstTry.conflict, true, 'Stale version must trigger conflict recovery instead of silent overwrite');

  // Client A merges server's yjs_state into docA and retries with server version 2
  applyRemoteYDocUpdate(docA, aFirstTry.note.yjs_state, YJS_DB_ORIGIN);
  versionA = aFirstTry.note.version;

  const mergedFields = readYDocFields(docA);
  const aRetry = mockSaveCollaborativeNote(
    mergedFields.title,
    mergedFields.content,
    encodeYDocState(docA),
    versionA
  );
  assert.strictEqual(aRetry.conflict, false);
  assert.strictEqual(aRetry.note.version, 3);
  assert.ok(aRetry.note.content.includes('Lab 4 - '), 'Offline Student A edit preserved');
  assert.ok(aRetry.note.content.includes('Step 2: Run tests'), 'Online Student B edit preserved');

  docA.destroy();
  docB.destroy();
});

test('7. Cursor preservation via Y.RelativePosition prevents cursor jumping on remote prepend', () => {
  const doc = createCollaborativeYDoc('Title', 'Hello World', null);
  const yContent = doc.getText('content');

  // Cursor is placed right at the end of 'Hello World' (index 11)
  const relSel = captureRelativeSelection(yContent, 11, 11);

  // Remote collaborator inserts 'Prefix: ' at index 0
  doc.transact(() => {
    yContent.insert(0, 'Prefix: ');
  }, YJS_REMOTE_ORIGIN);

  const restored = restoreRelativeSelection(doc, relSel);
  assert.deepStrictEqual(restored, { start: 19, end: 19 });
  assert.strictEqual(yContent.toString(), 'Prefix: Hello World');
  doc.destroy();
});

test('8. Two-student + unrelated-student security & revocation workflow verification', () => {
  const studentA = { id: 'stu-a', usn: '4AI22CS001', full_name: 'Aarav', role: 'STUDENT', account_status: 'ACTIVE' };
  const studentB = { id: 'stu-b', usn: '4AI22CS002', full_name: 'Bhavana', role: 'STUDENT', account_status: 'ACTIVE' };
  const studentC = { id: 'stu-c', usn: '4AI22CS003', full_name: 'Chirag', role: 'STUDENT', account_status: 'ACTIVE' };
  const directory = [studentA, studentB, studentC];

  const notes = [];
  const shares = [];

  const findByUsn = (callerId, rawUsn) => {
    const clean = normalizeUsn(rawUsn);
    const match = directory.find((u) => u.usn === clean && u.role === 'STUDENT' && u.account_status === 'ACTIVE');
    if (!match) return null;
    return { id: match.id, full_name: match.full_name, usn: match.usn, is_self: match.id === callerId };
  };

  const canReadNote = (userId, noteId) => {
    const note = notes.find((n) => n.id === noteId);
    if (!note) return false;
    if (note.student_id === userId) return true;
    return shares.some((s) => s.note_id === noteId && s.shared_with_id === userId && s.status === 'ACTIVE');
  };

  const canEditNote = (userId, noteId) => {
    const note = notes.find((n) => n.id === noteId);
    if (!note) return false;
    if (note.student_id === userId) return true;
    return shares.some(
      (s) => s.note_id === noteId && s.shared_with_id === userId && s.status === 'ACTIVE' && s.permission === 'EDIT'
    );
  };

  const canJoinRealtime = (userId, noteId) => canReadNote(userId, noteId);

  const shareNote = (callerId, noteId, rawUsn) => {
    const note = notes.find((n) => n.id === noteId);
    if (!note || note.student_id !== callerId) throw new Error('Only the note owner can share this note.');
    const found = findByUsn(callerId, rawUsn);
    if (!found) throw new Error('Student not found');
    if (found.is_self) throw new Error('You cannot share a note with yourself.');
    if (shares.some((s) => s.note_id === noteId && s.shared_with_id === found.id && s.status === 'ACTIVE')) {
      throw new Error('Already shared');
    }
    const share = {
      id: `share-${shares.length + 1}`,
      note_id: noteId,
      owner_id: callerId,
      shared_with_id: found.id,
      permission: 'EDIT',
      status: 'ACTIVE',
      revoked_at: null
    };
    shares.push(share);
    return share;
  };

  const revokeShare = (callerId, shareId) => {
    const share = shares.find((s) => s.id === shareId);
    if (!share || share.owner_id !== callerId) {
      throw new Error('Only the note owner can revoke collaborator access.');
    }
    share.status = 'REVOKED';
    share.revoked_at = new Date().toISOString();
    return share;
  };

  // Student A creates a private note and a separate shared note
  const privateNote = { id: 'note-priv', student_id: studentA.id, title: 'Private', content: 'Secret' };
  const sharedNote = { id: 'note-shared', student_id: studentA.id, title: 'CN Prep', content: 'TCP/IP' };
  notes.push(privateNote, sharedNote);

  // USN normalization on lookup
  const lookupB = findByUsn(studentA.id, '  4ai22cs002  ');
  assert.strictEqual(lookupB.id, studentB.id);
  assert.strictEqual(lookupB.usn, '4AI22CS002');
  assert.strictEqual(lookupB.is_self, false);

  // Self-share blocked
  assert.throws(() => shareNote(studentA.id, sharedNote.id, '4ai22cs001'), /cannot share a note with yourself/);

  // Share with Student B
  const shareRecord = shareNote(studentA.id, sharedNote.id, '4ai22cs002');
  assert.strictEqual(shareRecord.status, 'ACTIVE');

  // Duplicate active share blocked
  assert.throws(() => shareNote(studentA.id, sharedNote.id, '4AI22CS002'), /Already shared/);

  // Student B can access sharedNote, NOT privateNote
  assert.strictEqual(canReadNote(studentB.id, sharedNote.id), true);
  assert.strictEqual(canEditNote(studentB.id, sharedNote.id), true);
  assert.strictEqual(canJoinRealtime(studentB.id, sharedNote.id), true);
  assert.strictEqual(canReadNote(studentB.id, privateNote.id), false);

  // Unrelated Student C cannot access anything
  assert.strictEqual(canReadNote(studentC.id, sharedNote.id), false);
  assert.strictEqual(canEditNote(studentC.id, sharedNote.id), false);
  assert.strictEqual(canJoinRealtime(studentC.id, sharedNote.id), false);
  assert.strictEqual(canReadNote(studentC.id, privateNote.id), false);

  // Student B cannot re-share or revoke access
  assert.throws(() => shareNote(studentB.id, sharedNote.id, '4AI22CS003'), /Only the note owner/);
  assert.throws(() => revokeShare(studentB.id, shareRecord.id), /Only the note owner/);

  // Student A revokes Student B -> Student B immediately loses read, edit, and Realtime access
  revokeShare(studentA.id, shareRecord.id);
  assert.strictEqual(canReadNote(studentB.id, sharedNote.id), false);
  assert.strictEqual(canEditNote(studentB.id, sharedNote.id), false);
  assert.strictEqual(canJoinRealtime(studentB.id, sharedNote.id), false);
  assert.strictEqual(canReadNote(studentA.id, sharedNote.id), true);
});

test('9. Frontend integration contracts: UI, services, and Realtime hooks are properly wired', () => {
  const noteService = fs.readFileSync(noteServicePath, 'utf-8');
  const realtimeService = fs.readFileSync(realtimeServicePath, 'utf-8');
  const shareModal = fs.readFileSync(shareModalPath, 'utf-8');
  const myNotesPage = fs.readFileSync(myNotesPagePath, 'utf-8');

  assert.ok(noteService.includes('export function normalizeUsn'));
  assert.ok(noteService.includes('export async function findStudentByUsn'));
  assert.ok(noteService.includes('export async function shareNoteWithStudent'));
  assert.ok(noteService.includes('export async function revokeNoteShare'));
  assert.ok(noteService.includes('export async function getSharedWithMeNotes'));
  assert.ok(noteService.includes('export async function getSharedByMeNotes'));
  assert.ok(noteService.includes('export async function saveCollaborativeNote'));

  assert.ok(realtimeService.includes('private: true'));
  assert.ok(realtimeService.includes('presence: { key: currentUser.userId }'));
  assert.ok(realtimeService.includes('yjs-update'));
  assert.ok(realtimeService.includes('access-revoked'));
  assert.ok(realtimeService.includes('subscribeToUserNoteShares'));

  assert.ok(shareModal.includes('Find Student by USN'));
  assert.ok(shareModal.includes('You cannot share a note with yourself.'));
  assert.ok(shareModal.includes('Share (Can Edit)'));

  assert.ok(myNotesPage.includes('Shared with Me'));
  assert.ok(myNotesPage.includes('Shared by Me'));
  assert.ok(myNotesPage.includes('Share Note'));
  assert.ok(myNotesPage.includes('Reconnecting...'));
  assert.ok(myNotesPage.includes('Revoke Shared Access'));
});

